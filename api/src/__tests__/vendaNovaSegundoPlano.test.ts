import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Webhook da Stripe, checkout.session.completed (venda nova no cartão): o aviso de venda (12 a 20 s com o resumo e os 3 s entre
// números) vai para segundo plano (waitUntil) e o webhook responde sem esperar por ele. O Purchase e o resto seguem normalmente.
// Sem contexto da Vercel (local, testes), o webhook espera o aviso como antes.

const PRICE_VIP = vi.hoisted(() => {
  process.env.STRIPE_PRICE_VIP = 'price_vip_teste';
  return 'price_vip_teste';
});

const h = vi.hoisted(() => ({
  ordem: [] as string[],
  segurar: false,                          // true = o aviso fica pendurado até `liberar()`
  liberar: (() => {}) as () => void,
  avisoTerminou: false,
}));
let eventoAtual: any = null;

vi.mock('stripe', () => ({
  default: class {
    webhooks = { constructEvent: () => eventoAtual };
    webhookEndpoints = { list: async () => ({ data: [] }), update: async () => ({}) };
    subscriptions = { retrieve: async () => ({ items: { data: [{ price: { id: PRICE_VIP } }] }, status: 'active' }) };
    prices = { list: async () => ({ data: [] }) };
    customers = { retrieve: async () => ({}) };
    checkout = { sessions: { listLineItems: async () => ({ data: [] }) } };
  },
}));
vi.mock('../utils/supabase', () => {
  const cadeia = () => {
    const q: any = new Proxy(() => {}, {
      get(_t, prop) {
        if (prop === 'then') return (res: (v: any) => void) => res({ data: null, error: null });
        if (prop === 'maybeSingle' || prop === 'single') return async () => ({ data: null, error: null });
        return () => q;
      },
    });
    return q;
  };
  return { supabase: { from: () => cadeia() } };
});
vi.mock('../services/agentes5040/planilhaBonus', () => ({ tentarBonusPosPagamento: vi.fn(async () => true) }));
vi.mock('../services/dunningService', () => ({ sendDunningDay0: vi.fn(), sendDunningRecovered: vi.fn() }));
vi.mock('../utils/mailer', () => ({ sendCheckoutCompletionEmail: vi.fn(), sendOpsAlert: vi.fn() }));
vi.mock('../services/agents/whatsapp/whatsappAgentService', () => ({ sendActivationWhatsApp: vi.fn() }));
vi.mock('../services/salesLedger', () => ({
  upsertSale: vi.fn(async () => 'sale1'),
  sendPurchaseForSale: vi.fn(async () => { h.ordem.push('purchase'); }),
  classificarOrigem: vi.fn(() => ({ origem: 'organico', detalhe: '' })),
}));
vi.mock('../services/vendaAviso', () => ({
  historicoDoCliente: vi.fn(async () => null),
  avisarRenovacaoAoDono: vi.fn(),
  avisarVendaAoDono: vi.fn(async () => {
    h.ordem.push('aviso:comecou');
    if (h.segurar) await new Promise<void>((ok) => { h.liberar = ok; });
    h.avisoTerminou = true;
    h.ordem.push('aviso:terminou');
    return 'enviado';
  }),
}));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn(async () => {}) }));
vi.mock('../services/kitIntegradorService', () => ({ concederCursoPorAssinatura: vi.fn() }));

import { stripeWebhook } from '../controllers/paymentsController';

const SIMBOLO = Symbol.for('@vercel/request-context');
const g = globalThis as unknown as Record<symbol, unknown>;

const sessao = () => ({
  type: 'checkout.session.completed',
  data: { object: {
    id: 'cs_test_1', metadata: { userId: 'u-1' }, customer_email: 'cliente@teste.com',
    customer_details: { phone: '+55 34 99111-2222', name: 'Cliente' }, subscription: 'sub_1',
    payment_status: 'paid', amount_total: 6700, total_details: { amount_discount: 0 },
  } },
});

async function chamar() {
  const out: { code: number; body: any } = { code: 200, body: undefined };
  const res: any = {
    status(c: number) { out.code = c; return res; },
    json(b: any) { out.body = b; return res; },
    send(b: any) { out.body = b; return res; },
  };
  await stripeWebhook({ headers: { 'stripe-signature': 'x' }, body: Buffer.from('{}') } as any, res);
  return out;
}

beforeEach(() => {
  h.ordem.length = 0; h.segurar = false; h.avisoTerminou = false; h.liberar = () => {}; delete g[SIMBOLO];
  eventoAtual = sessao();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => { delete g[SIMBOLO]; vi.restoreAllMocks(); });

describe('webhook da Stripe, venda nova: aviso em segundo plano', () => {
  it('com contexto da Vercel: o aviso vai para o waitUntil, o webhook responde sem esperar e o Purchase sai', async () => {
    const entregues: Array<Promise<unknown>> = [];
    g[SIMBOLO] = { get: () => ({ waitUntil: (p: Promise<unknown>) => { entregues.push(p); } }) };
    h.segurar = true;
    const r = await chamar();                  // se o webhook esperasse o aviso, isto nunca voltaria
    expect(r.code).toBe(200);
    expect(r.body).toEqual({ received: true });
    expect(entregues).toHaveLength(1);
    expect(h.avisoTerminou).toBe(false);
    expect(h.ordem).toContain('purchase');     // o resto do webhook não ficou preso ao aviso
    h.liberar();
    await entregues[0];
    expect(h.avisoTerminou).toBe(true);
  });

  it('aviso que falha em segundo plano não vira rejeição solta nem muda a resposta', async () => {
    const { avisarVendaAoDono } = await import('../services/vendaAviso');
    vi.mocked(avisarVendaAoDono).mockRejectedValueOnce(new Error('z-api fora'));
    const entregues: Array<Promise<unknown>> = [];
    g[SIMBOLO] = { get: () => ({ waitUntil: (p: Promise<unknown>) => { entregues.push(p); } }) };
    const r = await chamar();
    expect(r.body).toEqual({ received: true });
    await expect(entregues[0]).resolves.toBeUndefined();
  });

  it('sem contexto (local, testes): o webhook espera o aviso terminar, como antes', async () => {
    const r = await chamar();
    expect(r.body).toEqual({ received: true });
    expect(h.avisoTerminou).toBe(true);
    expect(h.ordem.indexOf('aviso:terminou')).toBeLessThan(h.ordem.indexOf('purchase'));
  });
});
