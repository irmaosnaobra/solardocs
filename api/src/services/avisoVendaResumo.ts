// ─────────────────────────────────────────────────────────────────────────────
// RESUMO FINANCEIRO DO AVISO CURTO DE VENDA (09/12/2026)
//
// As 5 linhas do aviso: hoje, recebido no mês, previsto no mês, acumulado e assinantes ativos.
//
// CARTÃO: sai do mesmo cálculo de GET /admin/billing (`obterBilling`), que varre a Stripe. O aviso pede `forcar: true` (a venda
//   que acabou de entrar precisa aparecer em Hoje e Recebido), mas divide com o painel o cálculo que já estiver em andamento.
// ASSINANTES ATIVOS: o mesmo número que o painel mostra com esse nome (MembrosPanel): `assinantes_ativos` (pessoas com
//   assinatura de cartão ativa ou em trial, sem repetir por e-mail) + `assinantes_pix` (usuários com `plano_expira_em`
//   vigente, o que cobre Pix automático, Pix por código e Pix manual). Não é recontado aqui.
// PIX: três fontes, somadas aqui, porque a Stripe não enxerga nenhuma delas.
//   A) Pix recorrente do Asaas: eventos PAYMENT_RECEIVED / PAYMENT_CONFIRMED ligados a um contrato de
//      `asaas_pix_assinaturas`. CONFIRMED e RECEIVED são dois eventos do MESMO pagamento: conta uma vez, por payment.id.
//   B) Pix por código (avulso do funil): `system_state` `pix_avulso:<uuid>` com status 'pago'.
//   C) Pix manual por comprovante: `system_state` `pix_e2e:*` ({user_id, valor, at}). O Asaas também grava essa chave
//      (é a trava que os dois trilhos dividem), então a entrada que casa com um pagamento de A ou B já está contada lá.
//
// O resumo é uma conta de apoio: quem chama dá 20 s para ele e, se falhar ou demorar, manda o aviso sem as 5 linhas.
// Por isso aqui TUDO que falha lança (nunca devolve um número parcial que pareça certo).
// ─────────────────────────────────────────────────────────────────────────────

import { lerEstadoDoPix } from './avisoVendaResumoLeitura';

// A leitura do banco mora em avisoVendaResumoLeitura.ts; reexportada aqui para quem já importava daqui.
export { lerEstadoDoPix };

export type ResumoFinanceiro = {
  hojeNovas: number;
  hojeRenovacoes: number;
  hojeValor: number;
  recebidoMes: number;
  previstoMes: number;
  acumulado: number;
  assinantesAtivos: number;
};

export type ContratoPix = {
  user_id: string | null;
  email: string | null;
  authorization_id: string | null;
  subscription_id: string | null;
  contract_id: string;
  asaas_customer_id: string | null;
  valor: number | string;
  status: string;
  ultimo_pagamento_em: string | null;
  proximo_vencimento: string | null;
};

/** O que `somarPix` usa de cada evento de pagamento. `lerEstadoDoPix` extrai só estes campos no banco, não o payload inteiro. */
export type EventoPagamentoAsaas = {
  event: string;
  recebido_em: string;
  payload: {
    payment?: {
      id?: string; customer?: string; subscription?: string; value?: number | string;
      externalReference?: string | null; paymentLink?: string | null; pixQrCodeId?: string | null;
    } | null;
  } | null;
};

export type EstadoPix = {
  /** pix_auto_qr: qrId -> contract_id (1º mês do Pix Automático). */
  qrParaContrato: Map<string, string>;
  /** pix_auto_pag: payment id -> authorization_id (débito mensal). */
  pagParaAutorizacao: Map<string, string>;
  /** QRs e pagamentos que NÃO são do plano (adicional do app, Pix por código): fora de A. */
  qrsAlheios: Set<string>;
  pagamentosAlheios: Set<string>;
  /** asaas_adesao: payment ids que foram a ADESÃO do contrato (o resto é renovação). */
  adesoes: Set<string>;
  /** B: Pix por código pago. */
  avulsos: Array<{ paymentId: string | null; pagoEm: string; valor: number; via: string | null }>;
  /** C: pix_e2e:*. */
  manuais: Array<{ userId: string | null; valor: number; at: string }>;
};

export type JanelaDeTempo = {
  inicioHoje: Date;
  inicioMes: Date;
  fimMes: Date;       // 1º dia do mês seguinte, 00:00 de Brasília
  agora: Date;
};

export type PixSomado = {
  recebidoMes: number;
  acumulado: number;
  hojeNovas: number;
  hojeRenovacoes: number;
  hojeValor: number;
  /** O que ainda vence até o fim do mês e não foi pago (Pix recorrente ativo). NÃO inclui o recebido. */
  pendenteMes: number;
};

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const centavos = (v: number) => Math.round(v * 100);
const reais = (c: number) => c / 100;

/** Janela do dia e do mês de Brasília (UTC-3 fixo: o Brasil não tem horário de verão desde 2019). */
export function janelaDeTempo(agora: Date = new Date()): JanelaDeTempo {
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(agora);
  const [a, m] = ymd.split('-').map(Number);
  const inicioMes = new Date(`${ymd.slice(0, 7)}-01T00:00:00-03:00`);
  const proxAno = m === 12 ? a + 1 : a;
  const proxMes = m === 12 ? 1 : m + 1;
  const fimMes = new Date(`${proxAno}-${String(proxMes).padStart(2, '0')}-01T00:00:00-03:00`);
  return { inicioHoje: new Date(`${ymd}T00:00:00-03:00`), inicioMes, fimMes, agora };
}

/** 'YYYY-MM-DD' + 1 mês, sem estourar o dia (31/01 -> 28/02). */
function maisUmMes(ymd: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd ?? ''));
  if (!m) return null;
  const a = Number(m[1]); const mes = Number(m[2]); const d = Number(m[3]);
  const ultimoDia = new Date(Date.UTC(a, mes + 1, 0)).getUTCDate(); // último dia do mês seguinte
  const nd = new Date(Date.UTC(a, mes, Math.min(d, ultimoDia)));
  return nd.toISOString().slice(0, 10);
}

const dentro = (iso: string | Date, de: Date, ate?: Date): boolean => {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && t >= de.getTime() && (!ate || t < ate.getTime());
};

/**
 * Soma o Pix. Função pura: recebe o que foi lido do banco e devolve os números (é onde mora a regra e o que os testes cobrem).
 */
export function somarPix(a: {
  eventos: EventoPagamentoAsaas[];
  contratos: ContratoPix[];
  estado: EstadoPix;
  janela: JanelaDeTempo;
}): PixSomado {
  const { eventos, contratos, estado, janela } = a;

  const porAutorizacao = new Map<string, ContratoPix>();
  const porSubscription = new Map<string, ContratoPix>();
  const porContrato = new Map<string, ContratoPix>();
  const porCliente = new Map<string, ContratoPix>();
  for (const c of contratos) {
    if (c.authorization_id) porAutorizacao.set(c.authorization_id, c);
    if (c.subscription_id) porSubscription.set(c.subscription_id, c);
    if (c.contract_id) porContrato.set(c.contract_id, c);
    if (c.asaas_customer_id) porCliente.set(c.asaas_customer_id, c);
  }

  // O Pix por código também aparece nos eventos (com o payment id gravado em `pix_avulso`): fora de A, entra por B.
  const pagamentosDeAvulso = new Set(estado.avulsos.map((v) => v.paymentId).filter((x): x is string => !!x));

  const contratoDoPagamento = (p: NonNullable<EventoPagamentoAsaas['payload']>['payment']): ContratoPix | null => {
    if (!p?.id) return null;
    const ref = String(p.externalReference ?? '');
    // Loja de produtos (prod:), adicional do app (SDAD-), QR do Pix por código (sdav:) e venda do PlugCash (link de pagamento).
    if (ref.startsWith('prod:') || ref.startsWith('SDAD-') || ref.startsWith('sdav:')) return null;
    if (p.paymentLink) return null;
    if (estado.pagamentosAlheios.has(p.id) || pagamentosDeAvulso.has(p.id)) return null;
    if (p.pixQrCodeId && estado.qrsAlheios.has(p.pixQrCodeId)) return null;
    // Mesma ordem de confiança do webhook: instrução do débito, QR do 1º mês, depois subscription, referência e customer.
    const auth = estado.pagParaAutorizacao.get(p.id);
    if (auth && porAutorizacao.has(auth)) return porAutorizacao.get(auth)!;
    const viaQr = p.pixQrCodeId ? estado.qrParaContrato.get(p.pixQrCodeId) : undefined;
    if (viaQr && porContrato.has(viaQr)) return porContrato.get(viaQr)!;
    if (p.subscription && porSubscription.has(p.subscription)) return porSubscription.get(p.subscription)!;
    if (ref && porContrato.has(ref)) return porContrato.get(ref)!;
    if (p.customer && porCliente.has(p.customer)) return porCliente.get(p.customer)!;
    return null;
  };

  // A) Deduplicado por payment.id: vale o primeiro evento (CONFIRMED costuma chegar antes de RECEIVED).
  type Pago = { id: string; quando: string; valor: number; userId: string | null; contrato: ContratoPix };
  const pagamentos = new Map<string, Pago>();
  const ordenados = [...eventos].sort((x, y) => String(x.recebido_em).localeCompare(String(y.recebido_em)));
  for (const e of ordenados) {
    const ev = String(e.event ?? '').toUpperCase();
    if (ev !== 'PAYMENT_RECEIVED' && ev !== 'PAYMENT_CONFIRMED') continue;
    const p = e.payload?.payment;
    if (!p?.id || pagamentos.has(p.id)) continue;
    const contrato = contratoDoPagamento(p);
    if (!contrato) continue;
    pagamentos.set(p.id, { id: p.id, quando: e.recebido_em, valor: num(p.value), userId: contrato.user_id, contrato });
  }

  let acumC = 0; let mesC = 0; let hojeC = 0; let hojeNovas = 0; let hojeRenov = 0;
  const contratosPagosNoMes = new Set<string>();
  const vistos: Array<{ quando: string; valor: number; userId: string | null }> = [];

  const somar = (quando: string, valor: number, novo: boolean | null) => {
    const c = centavos(valor);
    acumC += c;
    if (dentro(quando, janela.inicioMes, janela.fimMes)) mesC += c;
    if (dentro(quando, janela.inicioHoje)) {
      hojeC += c;
      if (novo === true) hojeNovas++;
      else if (novo === false) hojeRenov++;
    }
  };

  for (const pg of pagamentos.values()) {
    somar(pg.quando, pg.valor, estado.adesoes.has(pg.id));
    vistos.push({ quando: pg.quando, valor: pg.valor, userId: pg.userId });
    if (dentro(pg.quando, janela.inicioMes, janela.fimMes)) contratosPagosNoMes.add(pg.contrato.contract_id);
  }

  // B) Pix por código: cada pagamento é uma assinatura NOVA (1 mês, sem débito). Quem pagou pelo comprovante já está em C.
  for (const v of estado.avulsos) {
    if (v.via === 'comprovante') continue;
    somar(v.pagoEm, v.valor, true);
    vistos.push({ quando: v.pagoEm, valor: v.valor, userId: null });
  }

  // C) Pix manual, menos o que já foi contado em A ou B (mesmo valor e a mesma pessoa ou o mesmo instante).
  const DEZ_MIN = 10 * 60 * 1000;
  const DOIS_DIAS = 48 * 3600 * 1000;
  for (const m of estado.manuais) {
    if (!(m.valor > 0) || !m.at) continue;
    const t = new Date(m.at).getTime();
    if (!Number.isFinite(t)) continue;
    const repetido = vistos.some((v) => {
      if (Math.round(v.valor) !== Math.round(m.valor)) return false;
      const dt = Math.abs(new Date(v.quando).getTime() - t);
      if (!Number.isFinite(dt) || dt > DOIS_DIAS) return false;
      return dt <= DEZ_MIN || (!!v.userId && !!m.userId && v.userId === m.userId);
    });
    if (repetido) continue;
    somar(m.at, m.valor, null);
  }

  // Previsto: contratos ativos cuja PRÓXIMA cobrança (último vencimento pago + 1 mês) cai até o fim do mês e ainda não pagaram.
  const ultimoDia = new Date(janela.fimMes.getTime() - 24 * 3600 * 1000);
  const ultimoDiaYmd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(ultimoDia);
  let pendenteC = 0;
  for (const c of contratos) {
    if (c.status !== 'ativo') continue;
    const prox = c.proximo_vencimento ? maisUmMes(c.proximo_vencimento) : null;
    const pagouNoMes = contratosPagosNoMes.has(c.contract_id)
      || (!!c.ultimo_pagamento_em && dentro(c.ultimo_pagamento_em, janela.inicioMes));
    if (prox && prox <= ultimoDiaYmd && !pagouNoMes) pendenteC += centavos(num(c.valor));
  }

  return {
    recebidoMes: reais(mesC),
    acumulado: reais(acumC),
    hojeNovas,
    hojeRenovacoes: hojeRenov,
    hojeValor: reais(hojeC),
    pendenteMes: reais(pendenteC),
  };
}

/** As 5 linhas do aviso. Lança se qualquer leitura falhar (quem chama manda o aviso sem o resumo). */
export async function calcularResumoFinanceiro(agora: Date = new Date()): Promise<ResumoFinanceiro> {
  // Import dinâmico: o controller do painel é pesado e o aviso de venda não precisa dele carregado no boot.
  const { obterBilling } = await import('../controllers/adminController');
  // `forcar`: a venda que acabou de entrar tem que aparecer em Hoje e Recebido (sem esperar o cache de 60 s).
  const [billing, lido] = await Promise.all([obterBilling({ forcar: true }), lerEstadoDoPix()]);
  const janela = janelaDeTempo(agora);
  const pix = somarPix({ ...lido, janela });

  const c = billing.payload;
  const soma = (x: number, y: number) => reais(centavos(x) + centavos(y));
  return {
    hojeNovas: billing.hojeCartao.novas + pix.hojeNovas,
    hojeRenovacoes: billing.hojeCartao.renovacoes + pix.hojeRenovacoes,
    hojeValor: soma(billing.hojeCartao.valor, pix.hojeValor),
    recebidoMes: soma(c.recebido_mes, pix.recebidoMes),
    previstoMes: reais(centavos(c.previsao_mes) + centavos(pix.recebidoMes) + centavos(pix.pendenteMes)),
    acumulado: soma(c.recebido_total, pix.acumulado),
    // O mesmo número do painel (ver o cabeçalho): cartão por pessoa + quem tem plano_expira_em vigente (Pix de qualquer tipo).
    assinantesAtivos: c.assinantes_ativos + c.assinantes_pix,
  };
}
