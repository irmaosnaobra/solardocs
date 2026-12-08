import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Webhook da Stripe, fatura paga de ciclo (invoice.payment_succeeded):
//  1) a primeira cobrança depois do teste grátis também vem como 'subscription_cycle'; se não há outra fatura paga
//     (amount_paid > 0) da assinatura, o aviso sai como NOVA (`primeiraFaturaPaga`); com outra fatura paga, é renovação;
//  2) o aviso vai para segundo plano (waitUntil) e o webhook não espera por ele; sem contexto da Vercel, espera como antes.

const h = vi.hoisted(() => ({
  evento: null as null | Record<string, any>,
  faturas: [] as Array<Record<string, any>>,
  listaFalha: false,
  avisos: [] as Array<Record<string, any>>,
  liberar: null as null | (() => void),
  avisoTerminou: false,
  consultasDeFaturas: 0,
}));

vi.mock('stripe', () => {
  class FakeStripe {
    webhooks = { constructEvent: () => h.evento };
    webhookEndpoints = { list: async () => ({ data: [] }), update: async () => ({}) };
    subscriptions = { retrieve: async () => ({
      id: 'sub_1', status: 'active', metadata: { userId: 'u1' }, customer: 'cus_1', current_period_end: 2_000_000_000,
      items: { data: [{ id: 'si_1', price: { id: 'p', lookup_key: 'solardoc_vip' }, current_period_end: 2_000_000_000 }] },
    }) };
    customers = { retrieve: async () => ({ id: 'cus_1', email: 'c@x.com', name: 'Cliente' }) };
    invoices = { list: async () => { h.consultasDeFaturas++; if (h.listaFalha) throw new Error('stripe fora'); return { data: h.faturas }; } };
  }
  return { default: FakeStripe, Stripe: FakeStripe };
});
vi.mock('../utils/supabase', () => ({
  supabase: {
    from: () => {
      const q: any = {
        select: () => q, eq: () => q, in: () => q, is: () => q, or: () => q, limit: () => q, order: () => q,
        update: () => q, insert: () => q, upsert: () => q,
        maybeSingle: async () => ({ data: null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok),
      };
      return q;
    },
  },
}));
vi.mock('../services/dunningService', () => ({ sendDunningDay0: vi.fn(), sendDunningRecovered: vi.fn() }));
vi.mock('../utils/mailer', () => ({ sendCheckoutCompletionEmail: vi.fn(), sendOpsAlert: vi.fn() }));
vi.mock('../services/agents/whatsapp/whatsappAgentService', () => ({ sendActivationWhatsApp: vi.fn() }));
vi.mock('../services/salesLedger', () => ({ upsertSale: vi.fn(), sendPurchaseForSale: vi.fn(), classificarOrigem: vi.fn() }));
vi.mock('../services/vendaAviso', () => ({
  avisarVendaAoDono: vi.fn(),
  historicoDoCliente: vi.fn(),
  // Imita o real: o aviso demora (resumo + 3 s entre números) e, DEPOIS da trava da fatura, apura a primeira fatura paga.
  avisarRenovacaoAoDono: vi.fn(async (_id: string, v: Record<string, any>) => {
    if (h.liberar !== null) await new Promise<void>((ok) => { h.liberar = ok; });
    const primeira = v.apurarPrimeiraFaturaPaga ? await v.apurarPrimeiraFaturaPaga().catch(() => false) : false;
    h.avisos.push({ ...v, primeiraFaturaPaga: primeira });
    h.avisoTerminou = true;
    return 'enviado';
  }),
}));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn(async () => {}) }));
vi.mock('../services/kitIntegradorService', () => ({ concederCursoPorAssinatura: vi.fn() }));
vi.mock('../services/stripeContaLink', () => ({ emailsDaConta: vi.fn(async () => ['c@x.com']) }));
vi.mock('../services/produtos/adicionaisStripe', async (importOriginal) => {
  const m = await importOriginal<typeof import('../services/produtos/adicionaisStripe')>();
  return { ...m, processarFaturaDeAdicionais: vi.fn(async () => ({ soAdicional: false, liberados: [] })) };
});

import { stripeWebhook } from '../controllers/paymentsController';

const SIMBOLO = Symbol.for('@vercel/request-context');
const g = globalThis as unknown as Record<symbol, unknown>;

async function chama(fatura: Record<string, any>) {
  h.evento = { type: 'invoice.payment_succeeded', data: { object: fatura } };
  const out: { status: number; body: any } = { status: 200, body: null };
  const res: any = {
    status(c: number) { out.status = c; return res; },
    json(b: any) { out.body = b; return res; },
    send(b: any) { out.body = b; return res; },
  };
  await stripeWebhook({ headers: { 'stripe-signature': 'x' }, body: Buffer.from('{}') } as any, res);
  return out;
}
const CICLO = { id: 'in_atual', customer: 'cus_1', subscription: 'sub_1', billing_reason: 'subscription_cycle', amount_paid: 6700 };

beforeEach(() => {
  h.faturas = []; h.listaFalha = false; h.avisos = []; h.liberar = null; h.avisoTerminou = false; h.consultasDeFaturas = 0; delete g[SIMBOLO];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => { delete g[SIMBOLO]; });

describe('webhook da Stripe: primeira fatura paga depois do teste grátis', () => {
  it('só a fatura atual paga (a de criação do trial foi de R$ 0): vira assinatura NOVA', async () => {
    h.faturas = [{ id: 'in_atual', amount_paid: 6700 }, { id: 'in_trial', amount_paid: 0 }];
    const r = await chama(CICLO);
    expect(r.status).toBe(200);
    expect(h.avisos).toHaveLength(1);
    expect(h.avisos[0].primeiraFaturaPaga).toBe(true);
  });

  it('já existe outra fatura paga da assinatura: segue como renovação', async () => {
    h.faturas = [{ id: 'in_atual', amount_paid: 6700 }, { id: 'in_mes1', amount_paid: 6700 }];
    await chama(CICLO);
    expect(h.avisos[0].primeiraFaturaPaga).toBe(false);
  });

  it('a Stripe não respondeu na lista de faturas: segue como renovação e o webhook responde 200', async () => {
    h.listaFalha = true;
    const r = await chama(CICLO);
    expect(r.status).toBe(200);
    expect(h.avisos[0].primeiraFaturaPaga).toBe(false);
  });
});

describe('webhook da Stripe: aviso em segundo plano', () => {
  it('com contexto da Vercel: o aviso vai para o waitUntil e o webhook responde sem esperar por ele', async () => {
    const entregues: Array<Promise<unknown>> = [];
    g[SIMBOLO] = { get: () => ({ waitUntil: (p: Promise<unknown>) => { entregues.push(p); } }) };
    h.liberar = () => {};            // marca "aviso demorado" (o mock substitui por ok() quando chamado)
    const r = await chama(CICLO);    // se o webhook esperasse o aviso, isto nunca voltaria
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ received: true });
    expect(entregues).toHaveLength(1);
    expect(h.avisoTerminou).toBe(false);
    expect(h.consultasDeFaturas).toBe(0);     // a consulta à Stripe também ficou para o segundo plano, depois da trava
    h.liberar!();
    await entregues[0];
    expect(h.avisoTerminou).toBe(true);
    expect(h.consultasDeFaturas).toBe(1);
  });

  it('sem contexto (local, testes): o webhook espera o aviso terminar, como antes', async () => {
    await chama(CICLO);
    expect(h.avisoTerminou).toBe(true);
  });
});
