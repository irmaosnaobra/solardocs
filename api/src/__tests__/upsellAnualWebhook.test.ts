import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// O upsell anual dentro dos webhooks da Stripe: registro da troca, reentrega da compra original e renovação. O ledger é o real.

vi.mock('stripe', async () => {
  const { FakeStripe } = await import('./_upsellAnualFake');
  return { default: FakeStripe, Stripe: FakeStripe };
});
vi.mock('../utils/supabase', async () => {
  const { banco, supabase } = await import('./_bancoFalso');
  return { supabase: (await import('./_upsellAnualFake')).comPadroesDeSales(supabase, banco) };
});
vi.mock('../services/precoAnual', async (importOriginal) => {
  const m = await importOriginal<typeof import('../services/precoAnual')>();
  const { PRICE_ANUAL } = await import('./_upsellAnualFake');
  return { ...m, resolverPrecoAnual: vi.fn(async () => PRICE_ANUAL), precoAnualConhecido: () => PRICE_ANUAL };
});
vi.mock('../services/vendaAviso', () => ({
  avisarVendaAoDono: vi.fn(async () => 'enviado'), avisarRenovacaoAoDono: vi.fn(async () => 'enviado'), historicoDoCliente: vi.fn(async () => null),
}));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn(async () => true) }));
vi.mock('../utils/metaPixel', () => ({ sendMetaEvent: vi.fn(async () => ({ ok: true, status: 200 })) }));
vi.mock('../services/dunningService', () => ({ sendDunningDay0: vi.fn(), sendDunningRecovered: vi.fn() }));
vi.mock('../services/agentes5040/planilhaBonus', () => ({ tentarBonusPosPagamento: vi.fn(async () => true) }));
vi.mock('../utils/mailer', () => ({ sendCheckoutCompletionEmail: vi.fn(), sendOpsAlert: vi.fn() }));

import { banco } from './_bancoFalso';
import { h, zerar, assinatura, itemPlano, itemAdicional, erroStripe, FakeStripe, PRICE_ANUAL, FIM_ANUAL, PAGO_EM } from './_upsellAnualFake';
import { aceitarAnual } from '../services/upsellAnual';
import { registrarUpsellDaFatura } from '../services/upsellAnualWebhook';
import { avisarRenovacaoAoDono, avisarVendaAoDono } from '../services/vendaAviso';
import { sendUtmifyOrder } from '../services/utmifyOrders';
import { sendMetaEvent } from '../utils/metaPixel';
import { createCheckout, stripeWebhook } from '../controllers/paymentsController';

const stripe = new FakeStripe();
const aceitar = (tentativa = 'tentativa-1') => aceitarAnual(stripe, 'u1', 520, tentativa, PAGO_EM);
const vendas = () => banco.linhas('sales');
const upsells = () => vendas().filter((v) => v.meta_skip_motivo === 'upsell');
const original = () => vendas().find((v) => v.checkout_session_id === 'cs_mensal')!;
const avisos = () => vi.mocked(avisarVendaAoDono).mock.calls.length;
const purchases = () => vi.mocked(sendMetaEvent).mock.calls.filter(([e]) => e === 'Purchase').map(([, d]) => (d as any).customData.value);
const pedidos = () => vi.mocked(sendUtmifyOrder).mock.calls.map(([p]) => p);

async function entregar(type: string, objeto: Record<string, unknown>): Promise<number> {
  h.evento = { type, data: { object: objeto } };
  let status = 200;
  const res: any = { status: (c: number) => { status = c; return res; }, json: () => res, send: () => res };
  await stripeWebhook({ headers: { 'stripe-signature': 'x' }, body: Buffer.from('{}') } as any, res);
  return status;
}
const faturaPaga = (o: Record<string, unknown> = {}) => entregar('invoice.payment_succeeded', { ...h.fatura, ...o });
const compra = (o: Record<string, unknown> = {}) => entregar('checkout.session.completed', {
  id: 'cs_mensal', metadata: { userId: 'u1', plan: 'ilimitado', utm_source: 'fb', utm_campaign: '120257826' }, customer: 'cus_1', customer_email: 'c@x.com',
  customer_details: { name: 'Cliente', phone: '+5534999990000' }, subscription: 'sub_1', payment_status: 'paid',
  amount_subtotal: 6_700, amount_total: 6_700, total_details: { amount_discount: 0 }, ...o,
});
const passar = (segundos: number) => vi.setSystemTime((PAGO_EM + segundos) * 1000);

beforeEach(() => {
  process.env.UPSELL_ANUAL_LIGADO = '1';
  vi.useFakeTimers({ toFake: ['Date'] });
  passar(0);
  zerar();
  banco.reset();
  banco.poe('users', { id: 'u1', email: 'c@x.com', nome: 'Cliente', plano: 'ilimitado', billing_status: 'active' });
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); delete process.env.UPSELL_ANUAL_LIGADO; delete process.env.UPSELL_ANUAL_UTMIFY; });

describe('invoice.payment_succeeded da troca', () => {
  beforeEach(() => banco.poe('sales', {
    id: 's1', checkout_session_id: 'cs_mensal', subscription_id: 'sub_1', customer_id: 'cus_1', email: 'c@x.com', plano: 'ilimitado',
    produto: 'VIP', valor: 67, utm_source: 'fb', created_at: '2026-12-28T14:00:00.000Z', updated_at: '2026-12-28T14:00:00.000Z',
  }));

  it('o aceite não conseguiu gravar: 200 para a página e nenhuma linha; o webhook registra e avisa, uma vez', async () => {
    banco.falhas['sales.upsert'] = { erro: { message: 'fora' }, uma: true };
    await expect(aceitar()).resolves.toEqual({ status: 200, body: { ok: true, valorPago: 520 } });
    expect([upsells().length, avisos()]).toEqual([0, 0]);
    expect(await faturaPaga()).toBe(200);
    expect(upsells()).toHaveLength(1);
    expect(upsells()[0]).toMatchObject({
      checkout_session_id: 'in_upsell', produto: 'VIP ANUAL (upsell)', valor: 520, status: 'paid', email: 'c@x.com', customer_id: 'cus_1',
      utm_source: 'fb', meta_response_ok: true, card_passed_at: new Date(PAGO_EM * 1000).toISOString(),
    });
    expect(upsells()[0].subscription_id).toBeUndefined();
    expect(avisos()).toBe(1);
    expect(await faturaPaga()).toBe(200);
    expect([upsells().length, avisos(), purchases().length]).toEqual([1, 1, 0]);
  });

  it('a função morreu depois de cobrar: o webhook sozinho grava users, ferramentas, venda e aviso', async () => {
    h.erroUpdate = erroStripe('StripeConnectionError');
    h.erroRetrieve = erroStripe('StripeConnectionError');
    h.aplicaAntesDoErro = true;
    await aceitar();
    expect(banco.escritas).toHaveLength(0);
    h.erroRetrieve = null;
    delete process.env.UPSELL_ANUAL_LIGADO; // venda cobrada é registrada mesmo com o upsell desligado depois
    expect(await faturaPaga()).toBe(200);
    expect(banco.linhas('users')[0]).toMatchObject({ plano: 'ilimitado', limite_documentos: 999999 });
    expect(banco.linhas('entitlements').map((e) => e.produto).sort()).toEqual(['inventario', 'precificacao']);
    expect([upsells().length, avisos()]).toEqual([1, 1]);
  });

  it('aceite e webhook ao mesmo tempo: uma linha, um aviso e um pedido à UTMify', async () => {
    process.env.UPSELL_ANUAL_UTMIFY = '1';
    const troca = stripe.subscriptions.update;
    const espiao = vi.spyOn(stripe.subscriptions, 'update');
    let webhook: Promise<number> | undefined;
    // O evento chega assim que a Stripe cobra, antes de o aceite gravar qualquer coisa.
    espiao.mockImplementation(async (...a) => { const r = await troca(...a); webhook = faturaPaga(); return r; });
    const r = await aceitar();
    espiao.mockRestore();
    expect(r).toEqual({ status: 200, body: { ok: true, valorPago: 520 } });
    expect(await webhook).toBe(200);
    expect([upsells().length, avisos()]).toEqual([1, 1]);
    expect(pedidos().filter((p) => p.orderId === 'in_upsell')).toHaveLength(1);
  });

  it('webhook inteiro antes de o aceite gravar: o aceite responde o valor e não repete', async () => {
    const troca = stripe.subscriptions.update;
    const espiao = vi.spyOn(stripe.subscriptions, 'update').mockImplementation(async (...a) => { const r = await troca(...a); await faturaPaga(); return r; });
    await expect(aceitar()).resolves.toEqual({ status: 200, body: { ok: true, valorPago: 520 } });
    espiao.mockRestore();
    expect([upsells().length, avisos()]).toEqual([1, 1]);
  });

  it('aceite, webhook e conserto em qualquer ordem: uma linha e um aviso', async () => {
    await aceitar();
    await Promise.all([faturaPaga(), aceitar('tentativa-2'), faturaPaga()]);
    await aceitar('tentativa-3');
    expect([upsells().length, avisos(), h.cobrancas]).toEqual([1, 1, 1]);
  });

  it('o pedido original na UTMify segue com o valor da mensal', async () => {
    process.env.UPSELL_ANUAL_UTMIFY = '1';
    await aceitar();
    await faturaPaga();
    const doOriginal = pedidos().filter((p) => p.orderId === 'sub_1');
    expect(doOriginal).toHaveLength(1);
    expect(doOriginal[0]).toMatchObject({ priceInReais: 67, productName: 'VIP' });
  });

  it('banco fora também no webhook: 500 para a Stripe reenviar, e o reenvio registra', async () => {
    banco.falhas['sales.upsert'] = { erro: { message: 'fora' } };
    await aceitar();
    expect(await faturaPaga()).toBe(500);
    delete banco.falhas['sales.upsert'];
    expect(await faturaPaga()).toBe(200);
    expect([upsells().length, avisos()]).toEqual([1, 1]);
  });

  const nada = () => expect([upsells().length, avisos(), purchases().length]).toEqual([0, 0, 0]);
  const comMarca = () => { h.subs = [assinatura({ metadata: { userId: 'u1', upsell_anual_tentativa: 't' }, items: { data: [itemPlano(PRICE_ANUAL, 'year')] } })]; };

  it('fatura zerada nunca gera linha nem aviso', async () => {
    comMarca();
    expect(await faturaPaga({ id: 'in_zero', amount_paid: 0 })).toBe(200);
    nada();
  });

  it('assinatura sem a marca (troca feita pelo suporte): nada', async () => {
    h.subs = [assinatura({ items: { data: [itemPlano(PRICE_ANUAL, 'year')] } })];
    expect(await faturaPaga()).toBe(200);
    nada();
  });

  it('cartão recusado não deixa a marca: as faturas seguintes seguem como hoje', async () => {
    h.erroUpdate = erroStripe('StripeCardError', { statusCode: 402 });
    await expect(aceitar()).resolves.toMatchObject({ status: 402 });
    expect(h.subs[0].metadata).toEqual({ userId: 'u1' });
    expect(await faturaPaga()).toBe(200);
    nada();
  });

  it('adicional pago no meio do mês em assinatura com a marca: não é a troca', async () => {
    comMarca();
    expect(await faturaPaga({ id: 'in_adicional', amount_paid: 1_900, lines: { data: [{ amount: 1_900, period: { start: PAGO_EM, end: PAGO_EM + 86_400 * 10 } }] } })).toBe(200);
    nada();
  });

  it('assinatura que já acabou: a venda é registrada, o plano não volta', async () => {
    comMarca();
    h.subs[0].status = 'canceled';
    banco.linhas('users')[0].plano = 'free';
    await registrarUpsellDaFatura(stripe, h.fatura);
    expect(upsells()).toHaveLength(1);
    expect(banco.linhas('users')[0].plano).toBe('free');
  });

  it.each([
    ['id', () => ({ subscription: 'sub_1' })],
    ['objeto', () => ({ subscription: { id: 'sub_1' } })],
    ['formato novo, com id', () => ({ subscription: undefined, parent: { subscription_details: { subscription: 'sub_1' } } })],
    ['formato novo, com objeto', () => ({ subscription: undefined, parent: { subscription_details: { subscription: { id: 'sub_1' } } } })],
  ])('assinatura na fatura como %s: registra', async (_n, forma) => {
    comMarca();
    await expect(registrarUpsellDaFatura(stripe, { ...h.fatura, ...forma() })).resolves.toBe(true);
    expect(upsells()).toHaveLength(1);
  });

  it('a conta foi apagada: não grava, não trava o webhook e deixa a etiqueta', async () => {
    comMarca();
    banco.tabelas.users = [];
    expect(await faturaPaga()).toBe(200);
    nada();
    expect(vi.mocked(console.error).mock.calls.join(' ')).toContain('COBRADO SEM REGISTRO (conta nao existe)');
  });

  it('cancelou, comprou de novo o mensal: a assinatura nova não herda nada do upsell antigo', async () => {
    await aceitar();
    h.subs[0].status = 'canceled';
    h.subs.push(assinatura({ id: 'sub_nova' }));
    passar(86_400 * 40);
    await compra({ id: 'cs_nova', subscription: 'sub_nova' });
    await faturaPaga({ id: 'in_nova', subscription: 'sub_nova', billing_reason: 'subscription_create', amount_paid: 6_700, lines: { data: [] } });
    expect(vendas().find((v) => v.checkout_session_id === 'cs_nova')).toMatchObject({ produto: 'VIP', valor: 67, subscription_id: 'sub_nova' });
    expect(purchases()).toEqual([67]);
    expect(upsells()).toHaveLength(1);
    expect(pedidos().filter((p) => p.orderId === 'sub_nova').map((p) => p.priceInReais)).toEqual([67, 67]);
  });
});

describe('checkout.session.completed reentregue depois do upsell', () => {
  it('a venda original continua com produto e valor da mensal, sem Purchase novo', async () => {
    await compra();
    expect(original()).toMatchObject({ produto: 'VIP', valor: 67 });
    expect(purchases()).toEqual([67]);
    passar(60);
    await aceitar();
    vi.mocked(sendUtmifyOrder).mockClear();
    passar(120);
    expect(await compra()).toBe(200);
    expect(original()).toMatchObject({ produto: 'VIP', valor: 67, plano: 'ilimitado', subscription_id: 'sub_1' });
    expect(purchases()).toEqual([67]);
    expect(pedidos()).toHaveLength(1);
    expect(pedidos()[0]).toMatchObject({ orderId: 'sub_1', priceInReais: 67, productName: 'VIP' });
    expect(upsells()).toHaveLength(1);
    expect(upsells()[0].valor).toBe(520);
  });

  it('primeira entrega muito atrasada, depois do upsell: grava a mensal e manda o Purchase de 67', async () => {
    h.subs = [assinatura({ created: PAGO_EM - 7_200 })];
    await aceitar();
    passar(600);
    await compra();
    expect(original()).toMatchObject({ produto: 'VIP', valor: 67, meta_response_ok: true });
    expect(purchases()).toEqual([67]);
  });

  it('o Purchase original falhou no Meta: a reentrega manda, com o valor original', async () => {
    vi.mocked(sendMetaEvent).mockResolvedValueOnce({ ok: false, status: 500 } as never);
    await compra();
    await aceitar();
    passar(120);
    await compra();
    expect(purchases()).toEqual([67, 67]);
    expect(original().meta_response_ok).toBe(true);
  });

  it.each([
    ['com cupom de primeiro mês', { amount_total: 1_900, total_details: { amount_discount: 4_800 }, metadata: { userId: 'u1', plan: 'ilimitado', cupom: 'ACESSO19' } }, 'VIP', 19],
    ['promoção de R$ 49', { amount_subtotal: 4_900, amount_total: 4_900 }, 'VIP PROMO', 49],
    ['com adicional no checkout', { amount_subtotal: 8_600, amount_total: 8_600, metadata: { userId: 'u1', plan: 'ilimitado', adicionais: 'inventario' } }, 'VIP', 86],
  ])('%s: vale o que a sessão vendeu', async (_n, sessao, produto, valor) => {
    h.subs = [assinatura({ metadata: { userId: 'u1', upsell_anual_tentativa: 't' }, items: { data: [itemPlano(PRICE_ANUAL, 'year', 56_400)] } })];
    await compra(sessao);
    expect(original()).toMatchObject({ produto, valor });
    expect(purchases()).toEqual([valor]);
  });

  it('controle, sem upsell: a reentrega manda o mesmo Purchase e o mesmo pedido de hoje', async () => {
    await compra();
    await compra();
    expect(original()).toMatchObject({ produto: 'VIP', valor: 67 });
    expect(purchases()).toEqual([67, 67]);
    expect(new Set(vi.mocked(sendMetaEvent).mock.calls.map(([, d]) => (d as any).eventId))).toEqual(new Set(['cs_mensal']));
    expect(pedidos().map((p) => p.priceInReais)).toEqual([67, 67]);
  });

  it('controle, anual comprado direto no checkout: segue como VIP ANUAL de 564', async () => {
    h.subs = [assinatura({ items: { data: [itemPlano(PRICE_ANUAL, 'year', 56_400)] } })];
    await compra({ amount_subtotal: 56_400, amount_total: 56_400, metadata: { userId: 'u1', plan: 'ilimitado', oferta: 'vip_anual' } });
    expect(original()).toMatchObject({ produto: 'VIP ANUAL', valor: 564 });
    expect(purchases()).toEqual([564]);
  });
});

describe('volta do checkout de quem já tem conta', () => {
  it.each([
    ['vip', 'https://solardoc.app/oferta-anual?plan=ilimitado'],
    ['pro', 'https://solardoc.app/oferta-anual?plan=pro'],
    ['anual', 'https://solardoc.app/documentos?welcome=1&plan=ilimitado'],
  ])('plano %s volta para %s', async (plan, destino) => {
    h.customers = []; h.subs = [];
    banco.linhas('users')[0].plano = 'free';
    const res: any = { status: () => res, json: () => res };
    await createCheckout({ userId: 'u1', headers: {}, query: {}, body: { plan } } as any, res);
    expect(h.sessoes.map((s) => s.success_url)).toEqual([destino]);
  });
});

describe('renovação (subscription_cycle)', () => {
  const mensal = { id: 's1', checkout_session_id: 'cs_mensal', subscription_id: 'sub_1', email: 'c@x.com', plano: 'ilimitado', produto: 'VIP', valor: 67, card_passed_at: '2025-12-28T12:00:00.000Z' };
  const renova = (centavos: number, dias: number) => faturaPaga({
    id: 'in_ciclo', billing_reason: 'subscription_cycle', amount_paid: centavos,
    lines: { data: [{ amount: centavos, period: { start: PAGO_EM, end: dias > 300 ? FIM_ANUAL : PAGO_EM + 86_400 * dias } }] },
  });
  const pedido = () => pedidos().find((p) => p.orderId === 'sub_1');
  const aviso = () => vi.mocked(avisarRenovacaoAoDono).mock.calls[0]![1];
  beforeEach(() => banco.poe('sales', mensal));

  it('de quem fez o upsell: valor da fatura e produto anual, na UTMify e no aviso, sem linha nova', async () => {
    h.subs = [assinatura({ metadata: { userId: 'u1', upsell_anual_tentativa: 't' }, items: { data: [itemPlano(PRICE_ANUAL, 'year', 56_400)] } })];
    expect(await renova(56_400, 365)).toBe(200);
    expect(pedido()).toMatchObject({ priceInReais: 564, productName: 'VIP ANUAL' });
    expect(aviso()).toMatchObject({ produto: 'VIP ANUAL', valor: 564 });
    expect(vendas()).toHaveLength(1);
    expect(purchases()).toEqual([]);
  });

  it('mensal sem upsell: igual a hoje', async () => {
    expect(await renova(6_700, 30)).toBe(200);
    expect(pedido()).toMatchObject({ priceInReais: 67, productName: 'VIP' });
    expect(aviso()).toMatchObject({ produto: 'VIP', valor: 67 });
    expect(upsells()).toHaveLength(0);
  });

  it('anual comprado direto, sem a marca: valor e produto da linha de `sales`, como hoje', async () => {
    Object.assign(vendas()[0], { produto: 'VIP ANUAL', valor: 500 });
    h.subs = [assinatura({ items: { data: [itemPlano(PRICE_ANUAL, 'year', 56_400), itemAdicional('ad_inventario_mensal')] } })];
    await renova(56_400, 365);
    expect(pedido()).toMatchObject({ priceInReais: 500, productName: 'VIP ANUAL' });
  });
});
