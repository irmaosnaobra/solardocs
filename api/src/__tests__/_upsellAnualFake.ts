// Stripe falsa e cenário dos testes do upsell anual. Não é arquivo de teste.
/* eslint-disable @typescript-eslint/no-explicit-any */

export const PRICE_VIP = 'price_1TUh2yCkkgzQ4IHeZqy52Zu2';
export const PRICE_ANUAL = 'price_anual_teste';
export const FIM_ANUAL = Math.floor(new Date('2027-12-28T15:00:00Z').getTime() / 1000);
export const PAGO_EM = Math.floor(new Date('2026-12-28T15:00:00Z').getTime() / 1000);

export const h = {
  subs: [] as any[],
  customers: [] as any[],
  previa: null as any,
  fatura: null as any,
  /** Erro que o próximo subscriptions.update lança. */
  erroUpdate: null as any,
  /** O erro acima acontece DEPOIS de a Stripe ter aplicado a troca (resposta perdida, outra aba). */
  aplicaAntesDoErro: false,
  semPreco: false,
  /** subscriptions.retrieve falha (resposta perdida e releitura fora). */
  erroRetrieve: null as any,
  updates: [] as Array<{ id: string; params: any; opts: any }>,
  previas: [] as any[],
  chamadas: 0,
  /** Updates que a Stripe EXECUTOU (repetição pela mesma chave não conta). */
  execucoes: 0,
  /** Como a Stripe: a resposta (sucesso ou recusa) fica presa à chave de idempotência. */
  porChave: new Map<string, { pedido: string; erro?: any; ok?: any }>(),
  /** Trocas que mudaram a assinatura de fato: repetir a mesma troca não cobra de novo. */
  cobrancas: 0,
  /** Faz a prévia andar com o relógio, como o rateio de verdade. */
  centavosPorSegundo: 0,
  evento: null as any,
  /** Faturas pagas da assinatura além da troca (adicional no meio do mês, mensalidade). */
  outrasFaturas: [] as any[],
  erroLista: null as any,
  /** Quantas vezes as faturas foram listadas. */
  listas: 0,
  /** Sessões de checkout criadas. */
  sessoes: [] as any[],
};

export const erroStripe = (type: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(`falha ${type}`), { type, ...extra });

export const itemPlano = (price = PRICE_VIP, interval = 'month', centavos = 6_700) =>
  ({ id: 'si_plano', price: { id: price, lookup_key: null, unit_amount: centavos, recurring: { interval } } });
export const itemAdicional = (lookup: string) =>
  ({ id: `si_${lookup}`, price: { id: `price_${lookup}`, lookup_key: lookup, recurring: { interval: 'month' } } });

export const assinatura = (o: Record<string, any> = {}) => ({
  id: 'sub_1', customer: 'cus_1', status: 'active', metadata: { userId: 'u1' },
  items: { data: [itemPlano()] },
  default_payment_method: { card: { brand: 'visa', last4: '4242' } },
  ...o,
});

export function zerar(): void {
  h.subs = [assinatura()];
  h.customers = [{ id: 'cus_1', email: 'c@x.com' }];
  h.previa = {
    amount_due: 52_000,
    lines: { data: [
      { amount: -4_400, period: { end: PAGO_EM + 86_400 } },
      { amount: 56_400, period: { end: FIM_ANUAL } },
    ] },
  };
  h.fatura = {
    id: 'in_upsell', customer: 'cus_1', subscription: 'sub_1', amount_paid: 52_000, status: 'paid', billing_reason: 'subscription_update',
    status_transitions: { paid_at: PAGO_EM },
    lines: { data: [
      { amount: -4_400, period: { start: PAGO_EM, end: PAGO_EM + 86_400 } },
      { amount: 56_400, period: { start: PAGO_EM, end: FIM_ANUAL } },
    ] },
  };
  h.erroUpdate = null;
  h.erroRetrieve = null;
  h.aplicaAntesDoErro = false;
  h.semPreco = false;
  h.updates = [];
  h.previas = [];
  h.chamadas = 0;
  h.execucoes = 0;
  h.cobrancas = 0;
  h.centavosPorSegundo = 0;
  h.porChave.clear();
  h.evento = null;
  h.outrasFaturas = [];
  h.erroLista = null;
  h.listas = 0;
  h.sessoes = [];
}

// Reiniciar o ciclo de quem acabou de pagar o ano: o crédito cobre tudo e a fatura sai zerada.
const faturaZerada = () => ({ ...h.fatura, id: 'in_zero', amount_paid: 0 });
const faturaDe = (sub: any) => (sub.latest_invoice === 'in_zero' ? faturaZerada() : h.fatura);

function aplicar(sub: any, params: any): any {
  const mudou = params.items.some((p: any) => sub.items.data.some((i: any) => i.id === p.id && (p.deleted || i.price.id !== p.price)));
  sub.items = { data: sub.items.data
    .filter((i: any) => !params.items.some((p: any) => p.id === i.id && p.deleted))
    .map((i: any) => {
      const troca = params.items.find((p: any) => p.id === i.id && p.price);
      return troca ? { ...i, price: { id: troca.price, lookup_key: null, recurring: { interval: 'year' } } } : i;
    }) };
  sub.metadata = { ...sub.metadata, ...params.metadata };
  if (mudou) h.cobrancas++;
  else if (params.billing_cycle_anchor !== 'now') return faturaDe(sub);
  // Como a listagem da Stripe: a fatura vem só como id.
  sub.latest_invoice = mudou ? h.fatura.id : 'in_zero';
  return faturaDe(sub);
}

export class FakeStripe {
  webhooks = { constructEvent: () => h.evento };
  webhookEndpoints = { list: async () => ({ data: [] }), update: async () => ({}) };
  checkout = { sessions: { create: async (p: any) => { h.sessoes.push(p); return { url: 'https://checkout.teste' }; } } };
  customers = {
    list: async (p: any) => { h.chamadas++; return { data: h.customers.filter((c) => c.email === p.email) }; },
    retrieve: async (id: string) => h.customers.find((c) => c.id === id) ?? { id, email: 'c@x.com' },
  };
  subscriptions = {
    list: async (p: any) => { h.chamadas++; return { data: h.subs.filter((s) => s.customer === p.customer).map((s) => ({ ...s })) }; },
    retrieve: async (id: string) => {
      if (h.erroRetrieve) throw h.erroRetrieve;
      const sub = h.subs.find((s) => s.id === id);
      return { ...sub, latest_invoice: faturaDe(sub) };
    },
    update: async (id: string, params: any, opts: any) => {
      h.chamadas++;
      h.updates.push({ id, params, opts });
      const chave: string = opts?.idempotencyKey;
      const pedido = JSON.stringify(params);
      const guardada = h.porChave.get(chave);
      if (guardada && guardada.pedido !== pedido) throw erroStripe('StripeIdempotencyError', { statusCode: 400 });
      if (guardada?.erro) throw guardada.erro;
      if (guardada) return guardada.ok;
      h.execucoes++;
      const sub = h.subs.find((s) => s.id === id);
      if (h.erroUpdate) {
        if (h.aplicaAntesDoErro) aplicar(sub, params);
        if (h.erroUpdate.type === 'StripeCardError') h.porChave.set(chave, { pedido, erro: h.erroUpdate });
        throw h.erroUpdate;
      }
      const fatura = aplicar(sub, params);
      const ok = { ...sub, latest_invoice: fatura };
      h.porChave.set(chave, { pedido, ok });
      return ok;
    },
  };
  invoices = {
    createPreview: async (p: any) => {
      h.chamadas++;
      h.previas.push(p);
      const sub = h.subs.find((s) => s.id === p.subscription);
      if (sub?.items.data.some((i: any) => i.price.id === PRICE_ANUAL)) {
        const [, ano] = h.previa.lines.data;
        return { amount_due: 0, lines: { data: [{ ...ano, amount: -ano.amount }, ano] } };
      }
      if (!h.centavosPorSegundo) return h.previa;
      const passou = (Math.floor(Date.now() / 1000) - PAGO_EM) * h.centavosPorSegundo;
      const [credito, ano] = h.previa.lines.data;
      return { ...h.previa, amount_due: h.previa.amount_due + passou, lines: { data: [{ ...credito, amount: credito.amount + passou }, ano] } };
    },
    retrieve: async () => h.fatura,
    list: async (p: any) => {
      h.listas++;
      if (h.erroLista) throw h.erroLista;
      const ultima = h.subs.find((s) => s.id === p.subscription)?.latest_invoice;
      const daTroca = !ultima ? [] : ultima === 'in_zero' ? [faturaZerada(), h.fatura] : [h.fatura];
      return { data: [...daTroca, ...h.outrasFaturas].filter((f) => f.status === p.status) };
    },
  };
}

/** O banco falso com o que o Postgres põe sozinho numa linha nova de `sales`: id, created_at e meta_response_ok = false. */
export function comPadroesDeSales(supabase: any, banco: any): any {
  return {
    ...supabase,
    from: (tabela: string) => {
      const q = supabase.from(tabela);
      if (tabela !== 'sales') return q;
      const upsert = q.upsert.bind(q);
      q.upsert = (linha: any, opts: any) => {
        const existe = banco.linhas('sales').find((v: any) => v.checkout_session_id === linha.checkout_session_id);
        const padroes = existe ? { id: existe.id } : { id: `id_${linha.checkout_session_id}`, created_at: new Date().toISOString(), meta_response_ok: false };
        return upsert({ ...padroes, ...linha }, opts);
      };
      return q;
    },
  };
}
