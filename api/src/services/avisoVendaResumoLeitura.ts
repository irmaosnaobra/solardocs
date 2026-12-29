// ─────────────────────────────────────────────────────────────────────────────
// LEITURA DO BANCO DO RESUMO FINANCEIRO (09/12/2026)
//
// Separada de `avisoVendaResumo.ts` (que tem a regra) só para os dois arquivos ficarem abaixo do limite de linhas.
// Lê o que `somarPix` precisa; lança em qualquer falha de leitura (nunca devolve número parcial que pareça certo).
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../utils/supabase';
import type { ContratoPix, EstadoPix, EventoPagamentoAsaas } from './avisoVendaResumo';

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const PAGINA = 1000;

async function lerPaginado<T>(consulta: (de: number, ate: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[]> {
  const tudo: T[] = [];
  for (let de = 0; de < 100_000; de += PAGINA) {
    const { data, error } = await consulta(de, de + PAGINA - 1);
    if (error) throw new Error(`leitura do resumo falhou: ${(error as { message?: string })?.message ?? String(error)}`);
    const linhas = (data ?? []) as T[];
    tudo.push(...linhas);
    if (linhas.length < PAGINA) break;
  }
  return tudo;
}

type LinhaEstado = { key: string; value: Record<string, any> | null };

const estadoPor = (prefixo: string) => lerPaginado<LinhaEstado>((de, ate) =>
  supabase.from('system_state').select('key, value').like('key', `${prefixo}%`).order('key').range(de, ate));

// Só os campos de `payment` que `somarPix` usa, extraídos no próprio banco (PostgREST `payload->payment->>campo`): o payload
// inteiro do webhook (cliente, endereço, links...) não sai do banco. O filtro de evento também é feito no banco.
const CAMPOS_DO_PAGAMENTO = [
  'p_id:payload->payment->>id', 'p_customer:payload->payment->>customer', 'p_subscription:payload->payment->>subscription',
  'p_value:payload->payment->>value', 'p_ref:payload->payment->>externalReference', 'p_link:payload->payment->>paymentLink',
  'p_qr:payload->payment->>pixQrCodeId',
].join(', ');

type LinhaEvento = {
  event: string; recebido_em: string;
  p_id: string | null; p_customer: string | null; p_subscription: string | null; p_value: string | null;
  p_ref: string | null; p_link: string | null; p_qr: string | null;
};

export function eventoDaLinha(l: LinhaEvento): EventoPagamentoAsaas {
  return {
    event: l.event, recebido_em: l.recebido_em,
    payload: {
      payment: {
        id: l.p_id ?? undefined, customer: l.p_customer ?? undefined, subscription: l.p_subscription ?? undefined,
        value: l.p_value ?? undefined, externalReference: l.p_ref, paymentLink: l.p_link, pixQrCodeId: l.p_qr,
      },
    },
  };
}

async function lerEventosDePagamento(): Promise<EventoPagamentoAsaas[]> {
  const linhas = await lerPaginado<LinhaEvento>((de, ate) =>
    supabase.from('asaas_webhook_events').select(`event, recebido_em, ${CAMPOS_DO_PAGAMENTO}`)
      .in('event', ['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED']).order('recebido_em').range(de, ate));
  return linhas.map(eventoDaLinha);
}

/** Lê tudo o que `somarPix` precisa. Lança em qualquer falha de leitura. */
export async function lerEstadoDoPix(): Promise<{ eventos: EventoPagamentoAsaas[]; contratos: ContratoPix[]; estado: EstadoPix }> {
  const [eventos, contratos, qr, pag, adQr, adPag, adesoes, avulsos, avulsoQr, e2e] = await Promise.all([
    lerEventosDePagamento(),
    lerPaginado<ContratoPix>((de, ate) =>
      supabase.from('asaas_pix_assinaturas')
        .select('user_id, email, authorization_id, subscription_id, contract_id, asaas_customer_id, valor, status, ultimo_pagamento_em, proximo_vencimento')
        .order('contract_id').range(de, ate)),
    estadoPor('pix_auto_qr:'),
    estadoPor('pix_auto_pag:'),
    estadoPor('adicional_qr:'),
    estadoPor('adicional_pag:'),
    estadoPor('asaas_adesao:'),
    estadoPor('pix_avulso:'),
    estadoPor('pix_avulso_qr:'),
    estadoPor('pix_e2e:'),
  ]);

  const depois = (k: string, p: string) => k.slice(p.length);
  const estado: EstadoPix = {
    qrParaContrato: new Map(),
    pagParaAutorizacao: new Map(),
    qrsAlheios: new Set(),
    pagamentosAlheios: new Set(),
    adesoes: new Set(),
    avulsos: [],
    manuais: [],
  };
  for (const r of qr) if (r.value?.contract_id) estado.qrParaContrato.set(depois(r.key, 'pix_auto_qr:'), String(r.value.contract_id));
  for (const r of pag) if (r.value?.authorization_id) estado.pagParaAutorizacao.set(depois(r.key, 'pix_auto_pag:'), String(r.value.authorization_id));
  for (const r of adQr) estado.qrsAlheios.add(depois(r.key, 'adicional_qr:'));
  for (const r of avulsoQr) estado.qrsAlheios.add(depois(r.key, 'pix_avulso_qr:'));
  for (const r of adPag) estado.pagamentosAlheios.add(depois(r.key, 'adicional_pag:'));
  for (const r of adesoes) if (r.value?.payment_id) estado.adesoes.add(String(r.value.payment_id));
  for (const r of avulsos) {
    if (r.value?.status !== 'pago') continue;
    const valor = num(r.value.valor_pago);
    const pagoEm = String(r.value.pago_em ?? '');
    if (!(valor > 0) || !pagoEm) continue;
    estado.avulsos.push({
      paymentId: r.value.payment_id ? String(r.value.payment_id) : null,
      pagoEm, valor, via: r.value.via ? String(r.value.via) : null,
    });
  }
  for (const r of e2e) {
    // Código guardado pelo pacote de ferramentas: é compra da loja (prod:), que este resumo não conta como mensalidade.
    if (r.value?.pacote) continue;
    estado.manuais.push({
      userId: r.value?.user_id ? String(r.value.user_id) : null,
      valor: num(r.value?.valor), at: String(r.value?.at ?? ''),
    });
  }
  return { eventos, contratos, estado };
}
