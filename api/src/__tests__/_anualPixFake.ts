// Asaas falso e cenário dos testes do plano anual por Pix. Não é arquivo de teste.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { vi } from 'vitest';
import { banco, supabase } from './_bancoFalso';
import { comPadroesDeSales } from './_upsellAnualFake';

export const U1 = '11111111-1111-4111-8111-111111111111';
export const U2 = '22222222-2222-4222-8222-222222222222';
export const C1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const C2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const EMAIL = 'cliente@teste.com';
/** Número de teste, com dígito verificador válido. */
export const CPF = '52998224725';
export const AGORA = Date.parse('2026-12-28T15:00:00Z');
export const DIA = 86_400_000;
export const iso = (ms: number): string => new Date(ms).toISOString();
/** O plano do cliente do cenário vence em 20 dias; pagando o anual, vale até um ano depois disso. */
export const PRAZO = iso(AGORA + 20 * DIA);
export const ATE = '2028-01-17T15:00:00.000Z';

export class AsaasErrorFalso extends Error {
  constructor(public status: number, m: string) { super(m); this.name = 'AsaasError'; }
}

export const asaas = {
  /** id -> como o Asaas responde. */
  pagamentos: new Map<string, any>(),
  chamadas: [] as string[],
  corpos: [] as any[],
  /** 'MÉTODO /caminho' (começo) -> erro. */
  falhas: [] as Array<{ inicio: string; erro: Error; uma?: boolean }>,
  e2e: 'E12345678202612281500abcdefghijk',
  validade: '2026-12-29 23:59:59',
  zerar() {
    this.pagamentos.clear(); this.chamadas = []; this.corpos = []; this.falhas = [];
    this.e2e = 'E12345678202612281500abcdefghijk'; this.validade = '2026-12-29 23:59:59';
  },
  vezes(inicio: string) { return this.chamadas.filter((c) => c.startsWith(inicio)).length; },
  async fetch(path: string, init: { method?: string; body?: any } = {}): Promise<any> {
    const chamada = `${init.method ?? 'GET'} ${path}`;
    asaas.chamadas.push(chamada);
    await Promise.resolve();
    const i = asaas.falhas.findIndex((f) => chamada.startsWith(f.inicio));
    if (i >= 0) { const f = asaas.falhas[i]!; if (f.uma) asaas.falhas.splice(i, 1); throw f.erro; }
    if (chamada.startsWith('GET /customers')) return { data: [{ id: 'cus_1' }] };
    if (chamada === 'POST /payments') {
      asaas.corpos.push(init.body);
      const id = `pay_${asaas.pagamentos.size + 1}`;
      asaas.pagamentos.set(id, { id, status: 'PENDING', value: init.body.value, ref: init.body.externalReference });
      return { id };
    }
    if (path.endsWith('/pixQrCode')) return { encodedImage: 'PNG64', payload: `000201PIX-${path.split('/')[2]}`, expirationDate: asaas.validade };
    if (path.startsWith('/pix/transactions/')) return { endToEndIdentifier: asaas.e2e };
    if (path.startsWith('/payments/')) {
      const p = asaas.pagamentos.get(path.slice('/payments/'.length));
      if (!p) throw new AsaasErrorFalso(404, 'não existe');
      if (init.method === 'DELETE') { p.deleted = true; return { deleted: true }; }
      return { ...p };
    }
    return {};
  },
};

/** O que o Postgres garante e o banco falso não: chave única destas tabelas, e os padrões de `sales`. */
const UNICAS: Record<string, string[]> = {
  asaas_webhook_events: ['event_id'], entitlements: ['user_id', 'produto'], produto_cobrancas: ['asaas_payment_id'], users: ['email'],
};
const comSales = comPadroesDeSales(supabase, banco);
export const supabaseDoAnual = {
  ...comSales,
  from: (t: string) => {
    const q = comSales.from(t);
    if (t === 'sales') {
      const ou = q.or.bind(q);
      // O banco falso não entende `lt` dentro de `or`: é o filtro da repescagem do Purchase.
      q.or = (expr: string) => {
        if (expr !== 'meta_attempts.is.null,meta_attempts.lt.6') return ou(expr);
        q.filtros.push((r: any) => r.meta_attempts == null || r.meta_attempts < 6);
        return q;
      };
    }
    const chave = UNICAS[t];
    if (!chave) return q;
    const inserir = q.insert.bind(q);
    q.insert = (linha: any) => {
      if (banco.linhas(t).some((r) => chave.every((k) => r[k] === linha[k]))) {
        banco.falhas[`${t}.insert`] = { erro: { code: '23505', message: 'duplicate key' }, uma: true };
      }
      return inserir({ id: `id_${t}_${banco.linhas(t).length + 1}`, ...linha });
    };
    return q;
  },
};

export const usuario = (o: Record<string, any> = {}) => ({
  id: U1, email: EMAIL, nome: 'Cliente Teste', whatsapp: '34999990000', plano: 'ilimitado', limite_documentos: 999999, documentos_usados: 7,
  billing_status: 'active', plano_expira_em: PRAZO, past_due_since: null, dunning_last_day_sent: null, ...o,
});
export const contrato = (o: Record<string, any> = {}) => ({
  id: 'ct1', user_id: U1, email: EMAIL, modo: 'automatico', authorization_id: 'auth_1', subscription_id: null, contract_id: 'SD-VIP-1', plano: 'ilimitado',
  valor: 67, primeiro_mes: 67, cupom: null, status: 'ativo', cpf_cnpj: CPF, asaas_customer_id: 'cus_1', ultimo_pagamento_em: iso(AGORA - 10 * DIA),
  ultimo_pagamento_id: 'pay_mensal_velho', created_at: iso(AGORA - 40 * DIA), ...o,
});
export const cobranca = (o: Record<string, any> = {}) => ({
  id: C1, user_id: U1, produto: 'plano-anual', valor: 564, cpf: CPF, asaas_payment_id: 'pay_a1', asaas_customer_id: 'cus_1', status: 'pendente',
  qr_payload: '000201PIX-a1', qr_imagem: 'PNG64', expira_em: iso(AGORA + DIA), criado_em: iso(AGORA - 60_000), pago_em: null, liberado_em: null,
  consultado_em: null, alertado_em: null, ...o,
});
export const pagamento = (o: Record<string, any> = {}) =>
  ({ id: 'pay_a1', value: 564, externalReference: `anual:${C1}:${U1}`, customer: 'cus_1', pixTransaction: 'tx_1', ...o });

/** Cliente do Pix mensal em dia, com o Pix do anual gerado e ainda não pago. */
export function cenario(): void {
  banco.reset();
  asaas.zerar();
  banco.poe('users', usuario());
  banco.poe('asaas_pix_assinaturas', contrato());
  banco.poe('produto_cobrancas', cobranca());
  banco.poe('sales', {
    id: 'v0', checkout_session_id: 'asaas:SD-VIP-1', email: EMAIL, nome: 'Cliente Teste', phone: '5534999990000', plano: 'ilimitado', produto: 'VIP', valor: 67,
    utm_source: 'FB', utm_campaign: 'camp|1', utm_content: 'ad|2', origem: 'anuncio', origem_detalhe: 'camp', meta_skip_motivo: null, created_at: iso(AGORA - 40 * DIA),
  });
  asaas.pagamentos.set('pay_a1', { id: 'pay_a1', status: 'PENDING', value: 564, pixTransaction: 'tx_1' });
}
export const pagar = (id = 'pay_a1', value = 564): void => { Object.assign(asaas.pagamentos.get(id), { status: 'RECEIVED', value }); };

export const eu = () => banco.linhas('users')[0]!;
export const estado = (key: string) => banco.linhas('system_state').find((r) => r.key === key)?.value;
export const linha = (id = C1) => banco.linhas('produto_cobrancas').find((r) => r.id === id)!;
export const vendasDoAnual = () => banco.linhas('sales').filter((v) => String(v.checkout_session_id).startsWith('asaas_anual:'));
export const acesso = (produto: string) => banco.linhas('entitlements').find((e) => e.produto === produto && e.user_id === U1);
export const textos = (fn: unknown): string[] => vi.mocked(fn as (...a: any[]) => any).mock.calls.map((c) => String(c[1]));

export function relogio(): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AGORA);
  for (const m of ['error', 'warn', 'info', 'log'] as const) vi.spyOn(console, m).mockImplementation(() => {});
}
export function semAmbiente(): void {
  for (const k of ['UPSELL_ANUAL_PIX_LIGADO', 'UPSELL_ANUAL_PIX_SO_EMAILS', 'UPSELL_ANUAL_SO_EMAILS', 'UPSELL_ANUAL_LIGADO', 'UPSELL_ANUAL_UTMIFY']) delete process.env[k];
}
