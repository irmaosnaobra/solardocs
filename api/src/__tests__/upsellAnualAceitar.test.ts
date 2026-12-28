import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Upsell do plano anual: o aceite (cobrança, registro) e o webhook da fatura dele.

vi.mock('stripe', async () => {
  const { FakeStripe } = await import('./_upsellAnualFake');
  return { default: FakeStripe, Stripe: FakeStripe };
});
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('../services/precoAnual', async (importOriginal) => {
  const m = await importOriginal<typeof import('../services/precoAnual')>();
  const { h, PRICE_ANUAL } = await import('./_upsellAnualFake');
  return { ...m, resolverPrecoAnual: vi.fn(async () => { if (h.semPreco) throw new Error('stripe fora'); return PRICE_ANUAL; }) };
});
// O aviso NUNCA resolve: se a rota esperasse por ele, os testes estourariam o tempo.
vi.mock('../services/vendaAviso', () => ({
  avisarVendaAoDono: vi.fn(() => new Promise(() => {})),
  avisarRenovacaoAoDono: vi.fn(),
  historicoDoCliente: vi.fn(),
}));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn(async () => true) }));
vi.mock('../utils/metaPixel', () => ({ sendMetaEvent: vi.fn() }));

import { banco } from './_bancoFalso';
import { h, zerar, assinatura, itemPlano, itemAdicional, erroStripe, FakeStripe, PRICE_ANUAL, PAGO_EM } from './_upsellAnualFake';
import { aceitarAnual } from '../services/upsellAnual';
import { avisarVendaAoDono } from '../services/vendaAviso';
import { sendUtmifyOrder } from '../services/utmifyOrders';
import { sendMetaEvent } from '../utils/metaPixel';

const stripe = new FakeStripe();
const aceitar = (valor: unknown = 520, tentativa: unknown = 'tentativa-1') => aceitarAnual(stripe, 'u1', valor, tentativa, PAGO_EM);
const vendas = () => banco.linhas('sales');
const upsell = () => vendas().filter((v) => v.checkout_session_id === 'in_upsell');
const logs = () => vi.mocked(console.error).mock.calls.map((c) => String(c[0]));
const ORIGINAL = {
  id: 's1', checkout_session_id: 'cs_mensal', subscription_id: 'sub_1', customer_id: 'cus_1', email: 'c@x.com',
  plano: 'ilimitado', produto: 'VIP', valor: 67, phone: '5534999990000',
  utm_source: 'fb', utm_campaign: '120257826', utm_content: 'muse02', fbc: 'fb.1.2.3',
  origem: 'followup', origem_detalhe: 'cupom ACESSO19',
  card_passed_at: '2026-11-28T12:00:00.000Z', created_at: '2026-11-28T12:00:00.000Z', updated_at: '2026-11-28T12:00:00.000Z',
};

beforeEach(() => {
  process.env.UPSELL_ANUAL_LIGADO = '1';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(PAGO_EM * 1000);
  zerar();
  banco.reset();
  banco.poe('users', { id: 'u1', email: 'c@x.com', nome: 'Cliente', plano: 'ilimitado', documentos_usados: 9 });
  banco.poe('sales', ORIGINAL);
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.UPSELL_ANUAL_LIGADO;
  delete process.env.UPSELL_ANUAL_SO_EMAILS;
  delete process.env.UPSELL_ANUAL_UTMIFY;
});

describe('aceite', () => {
  it('feliz: cobra uma vez, grava ledger, ferramentas e users, avisa sem esperar e não manda Purchase', async () => {
    await expect(aceitar()).resolves.toEqual({ status: 200, body: { ok: true, valorPago: 520 } });
    expect(h.updates).toEqual([{
      id: 'sub_1',
      params: {
        items: [{ id: 'si_plano', price: PRICE_ANUAL }], proration_behavior: 'always_invoice', billing_cycle_anchor: 'now',
        payment_behavior: 'error_if_incomplete',
        metadata: { userId: 'u1', upsell: 'anual', upsell_anual_tentativa: 'tentativa-1' }, expand: ['latest_invoice'],
      },
      opts: { idempotencyKey: expect.stringMatching(/^upsell-anual:sub_1:tentativa-1:[0-9a-f]{16}$/) },
    }]);
    expect(upsell()).toHaveLength(1);
    expect(upsell()[0]).toMatchObject({
      valor: 520, produto: 'VIP ANUAL (upsell)', plano: 'ilimitado', status: 'paid', email: 'c@x.com', customer_id: 'cus_1',
      utm_source: 'fb', utm_campaign: '120257826', utm_content: 'muse02', fbc: 'fb.1.2.3',
      origem: 'followup', origem_detalhe: 'cupom ACESSO19', card_passed_at: new Date(PAGO_EM * 1000).toISOString(),
      meta_response_ok: true, meta_skip_motivo: 'upsell',
    });
    expect(upsell()[0].subscription_id).toBeUndefined();
    expect(banco.linhas('users')[0]).toMatchObject({ plano: 'ilimitado', limite_documentos: 999999, documentos_usados: 0 });
    expect(banco.linhas('entitlements').map((e) => e.produto).sort()).toEqual(['inventario', 'precificacao']);
    expect(avisarVendaAoDono).toHaveBeenCalledTimes(1);
    expect(vi.mocked(avisarVendaAoDono).mock.calls[0]![1]).toMatchObject({ produto: 'VIP ANUAL (upsell)', valor: 520, cobrado: 520, cobrouAgora: true });
    expect(sendMetaEvent).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '0', 'true'])('UTMify desligada por padrão (UPSELL_ANUAL_UTMIFY=%s): não chama', async (v) => {
    if (v !== undefined) process.env.UPSELL_ANUAL_UTMIFY = v;
    await aceitar();
    expect(sendUtmifyOrder).not.toHaveBeenCalled();
  });

  it("UTMify com UPSELL_ANUAL_UTMIFY=1: um pedido com orderId = id da fatura", async () => {
    process.env.UPSELL_ANUAL_UTMIFY = '1';
    await aceitar();
    expect(sendUtmifyOrder).toHaveBeenCalledTimes(1);
    expect(sendUtmifyOrder).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'in_upsell', status: 'paid', priceInReais: 520, utm_campaign: '120257826' }));
  });

  it('cancelamento agendado: 409 e nada cobrado', async () => {
    h.subs = [assinatura({ cancel_at: 2_000_000_000 })];
    await expect(aceitar()).resolves.toEqual({ status: 409, body: { error: 'nao_elegivel', motivo: 'cancelamento_agendado' } });
    expect(h.updates).toHaveLength(0);
  });

  it('fora da lista de lançamento: 409 sem chamar a Stripe', async () => {
    process.env.UPSELL_ANUAL_SO_EMAILS = 'outro@x.com';
    await expect(aceitar()).resolves.toEqual({ status: 409, body: { error: 'nao_elegivel', motivo: 'desligado' } });
    expect(h.chamadas).toBe(0);
  });

  it('na lista de lançamento: cobra normalmente', async () => {
    process.env.UPSELL_ANUAL_SO_EMAILS = ' C@X.com ';
    await expect(aceitar()).resolves.toMatchObject({ status: 200, body: { ok: true, valorPago: 520 } });
  });

  it.each(['como id', 'como objeto'])('resposta e releitura perdidas, depois clique de novo (fatura %s): conserta o ledger uma vez só', async (forma) => {
    h.erroUpdate = erroStripe('StripeConnectionError');
    h.aplicaAntesDoErro = true;
    h.erroRetrieve = erroStripe('StripeConnectionError');
    await expect(aceitar(520, 'tentativa-1')).resolves.toMatchObject({ status: 503, body: { error: 'nao_confirmado' } });
    expect(upsell()).toHaveLength(0);
    const etiqueta = logs().find((l) => l.startsWith('[upsell-anual] COBRADO_SEM_REGISTRO'));
    expect(etiqueta).toContain('sub_1');
    expect(etiqueta).not.toMatch(/c@x\.com|u1|Cliente/);

    h.erroUpdate = null;
    h.erroRetrieve = null;
    if (forma === 'como objeto') h.subs[0].latest_invoice = h.fatura;
    await expect(aceitar(520, 'tentativa-2')).resolves.toEqual({ status: 200, body: { ok: true, valorPago: 520 } });
    expect(upsell()).toHaveLength(1);
    await expect(aceitar(520, 'tentativa-3')).resolves.toEqual({ status: 200, body: { ok: true, jaAnual: true } });
    expect(upsell()).toHaveLength(1);
    expect(vendas()).toHaveLength(2);
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0]!.params.billing_cycle_anchor).toBe('now'); // o conserto vale com a âncora reiniciada
    expect(avisarVendaAoDono).toHaveBeenCalledTimes(1);
  });

  const anualCom = (metadata: Record<string, string>) =>
    assinatura({ metadata, latest_invoice: 'in_upsell', items: { data: [itemPlano(PRICE_ANUAL, 'year', 56_400)] } });

  it('conta anual sem a metadata do upsell (comprado direto ou trocado pelo suporte): jaAnual e nenhuma linha', async () => {
    h.subs = [anualCom({ userId: 'u1' })];
    await expect(aceitar()).resolves.toEqual({ status: 200, body: { ok: true, jaAnual: true } });
    expect(banco.escritas).toHaveLength(0);
  });

  it.each([
    ['renovação do ano seguinte', { billing_reason: 'subscription_cycle' }],
    ['fatura em aberto', { status: 'open' }],
    ['de valor zero (segunda troca simultânea)', { amount_paid: 0 }],
  ])('a última fatura é %s: nada é registrado', async (_n, campos) => {
    h.subs = [anualCom({ userId: 'u1', upsell_anual_tentativa: 'tentativa-1' })];
    h.fatura = { ...h.fatura, ...campos };
    await expect(aceitar()).resolves.toEqual({ status: 200, body: { ok: true, jaAnual: true } });
    expect(banco.escritas).toHaveLength(0);
  });

  it('compra que ainda não chegou ao ledger: 409 e nada cobrado', async () => {
    h.subs = [assinatura({ created: PAGO_EM - 120 })];
    banco.reset();
    banco.poe('users', { id: 'u1', email: 'c@x.com' });
    await expect(aceitar()).resolves.toEqual({ status: 409, body: { error: 'nao_elegivel', motivo: 'compra_em_processamento' } });
    expect(h.updates).toHaveLength(0);
  });

  it('aba A cobrou e perdeu a resposta, aba B gerou a fatura zerada: o aceite seguinte registra a da aba A, uma vez', async () => {
    h.subs = [anualCom({ userId: 'u1', upsell_anual_tentativa: 'aba-b-000' })];
    h.subs[0].latest_invoice = 'in_zero';
    await expect(aceitar(520, 'tentativa-3')).resolves.toEqual({ status: 200, body: { ok: true, valorPago: 520 } });
    expect(upsell()).toHaveLength(1);
    await expect(aceitar(520, 'tentativa-4')).resolves.toEqual({ status: 200, body: { ok: true, jaAnual: true } });
    expect(vendas()).toHaveLength(2);
    expect(avisarVendaAoDono).toHaveBeenCalledTimes(1);
  });

  it('adicional pago no meio do mês (também subscription_update) não é troca: nada é registrado por ele', async () => {
    h.subs = [anualCom({ userId: 'u1', upsell_anual_tentativa: 'tentativa-1' })];
    banco.poe('sales', { id: 's2', checkout_session_id: 'in_upsell', email: 'c@x.com' });
    h.outrasFaturas = [{ id: 'in_adicional', status: 'paid', billing_reason: 'subscription_update', amount_paid: 1_900,
      lines: { data: [{ amount: 1_900, period: { start: PAGO_EM - 86_400 * 20, end: PAGO_EM + 86_400 * 10 } }] } }];
    await expect(aceitar()).resolves.toEqual({ status: 200, body: { ok: true, jaAnual: true } });
    expect(banco.escritas).toHaveLength(0);
  });

  it('o ledger não responde na hora do conserto: 503 para tentar de novo, sem gravar', async () => {
    h.subs = [anualCom({ userId: 'u1', upsell_anual_tentativa: 'tentativa-1' })];
    banco.falhas['sales.select'] = { erro: { message: 'fora' }, pular: 1 }; // a 1ª leitura acha os Customers
    await expect(aceitar()).resolves.toMatchObject({ status: 503, body: { error: 'nao_confirmado' } });
    expect(banco.escritas).toHaveLength(0);
  });

  it('o ledger usa o valor da fatura, não o da prévia', async () => {
    h.fatura = { ...h.fatura, amount_paid: 51_950 };
    await expect(aceitar()).resolves.toMatchObject({ body: { valorPago: 519.5 } });
    expect(upsell()[0].valor).toBe(519.5);
  });

  it('inventário que vinha do adicional com data vira posse para sempre', async () => {
    h.subs = [assinatura({ items: { data: [itemPlano(), itemAdicional('ad_inventario_mensal')] } })];
    banco.poe('entitlements', { id: 'e1', user_id: 'u1', produto: 'inventario', expira_em: '2027-01-15T00:00:00Z', obs: 'adicional:cartao:inventario' });
    await aceitar();
    expect(h.updates[0]!.params.items).toContainEqual({ id: 'si_ad_inventario_mensal', deleted: true });
    const inv = banco.linhas('entitlements').find((e) => e.produto === 'inventario')!;
    expect(inv.expira_em).toBeNull();
    expect(inv.obs).toBe('incluso no plano anual');
  });

  it('adicional não incluído: 409 e nada cobrado', async () => {
    h.subs = [assinatura({ items: { data: [itemPlano(), itemAdicional('ad_pacote_checkout_mensal')] } })];
    await expect(aceitar()).resolves.toEqual({ status: 409, body: { error: 'nao_elegivel', motivo: 'adicional_incompativel' } });
    expect(h.updates).toHaveLength(0);
  });

  it('cartão recusado ou pedindo autenticação: 402 e nada gravado', async () => {
    h.erroUpdate = erroStripe('StripeCardError', { code: 'subscription_payment_intent_requires_action', statusCode: 402 });
    await expect(aceitar()).resolves.toEqual({ status: 402, body: {
      error: 'cartao_recusado', message: 'Não consegui cobrar no seu cartão. Nada mudou: você continua no mensal.',
    } });
    expect(vendas()).toHaveLength(1);
    expect(banco.escritas).toHaveLength(0);
    expect(avisarVendaAoDono).not.toHaveBeenCalled();
    expect(sendUtmifyOrder).not.toHaveBeenCalled();
  });

  it('clique duplo: a segunda devolve jaAnual sem novo update', async () => {
    await aceitar();
    await expect(aceitar()).resolves.toEqual({ status: 200, body: { ok: true, jaAnual: true } });
    expect(h.updates).toHaveLength(1);
    expect(upsell()).toHaveLength(1);
  });

  it('clique duplo simultâneo com a mesma tentativa: a Stripe executa uma vez e sai uma linha só', async () => {
    const [a, b] = await Promise.all([aceitar(), aceitar()]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(new Set(h.updates.map((u) => u.opts.idempotencyKey)).size).toBe(1);
    expect(h.execucoes).toBe(1);
    expect(upsell()).toHaveLength(1);
    expect(avisarVendaAoDono).toHaveBeenCalledTimes(1);
  });

  it('recusa e depois nova tentativa: a antiga repete a recusa, a nova cobra de verdade', async () => {
    h.erroUpdate = erroStripe('StripeCardError', { statusCode: 402 });
    await expect(aceitar(520, 'tentativa-1')).resolves.toMatchObject({ status: 402 });
    h.erroUpdate = null; // o cliente trocou o cartão
    await expect(aceitar(520, 'tentativa-1')).resolves.toMatchObject({ status: 402 });
    await expect(aceitar(520, 'tentativa-2')).resolves.toEqual({ status: 200, body: { ok: true, valorPago: 520 } });
    expect(h.execucoes).toBe(2);
    expect(upsell()).toHaveLength(1);
  });

  it('outra aba já trocou e registrou, a Stripe recusa o segundo pedido: jaAnual, nunca "nada mudou"', async () => {
    banco.poe('sales', { id: 's2', checkout_session_id: 'in_upsell', email: 'c@x.com' });
    h.erroUpdate = erroStripe('StripeInvalidRequestError', { code: 'resource_missing', statusCode: 400 });
    h.aplicaAntesDoErro = true;
    await expect(aceitar(520, 'tentativa-2')).resolves.toEqual({ status: 200, body: { ok: true, jaAnual: true } });
    expect(banco.escritas).toHaveLength(0);
  });

  it.each([undefined, null, 12345678, 'curta', 'a'.repeat(65), 'com espaco', 'sub:1:abcdef'])('tentativa fora do formato (%s): 400 sem tocar na Stripe', async (t) => {
    await expect(aceitarAnual(stripe, 'u1', 520, t, PAGO_EM)).resolves.toEqual({ status: 400, body: { error: 'tentativa_invalida' } });
    expect(h.chamadas).toBe(0);
  });

  it('sem economia (PRO de R$ 27): 409 e nada cobrado', async () => {
    h.subs = [assinatura({ items: { data: [itemPlano('price_1TKNtbCkkgzQ4IHeCr0mYSXn', 'month', 2_700)] } })];
    await expect(aceitar()).resolves.toEqual({ status: 409, body: { error: 'nao_elegivel', motivo: 'sem_economia' } });
    expect(h.updates).toHaveLength(0);
  });

  it('chave de idempotência em uso (outra aba cobrando): nunca diz que nada mudou', async () => {
    h.erroUpdate = erroStripe('StripeInvalidRequestError', { code: 'idempotency_key_in_use', statusCode: 409 });
    await expect(aceitar()).resolves.toMatchObject({ status: 503, body: { error: 'em_andamento' } });
    expect(banco.escritas).toHaveLength(0);
  });

  it('resposta da Stripe perdida depois de cobrar: registra mesmo assim', async () => {
    h.erroUpdate = erroStripe('StripeConnectionError');
    h.aplicaAntesDoErro = true;
    await expect(aceitar()).resolves.toEqual({ status: 200, body: { ok: true, valorPago: 520 } });
    expect(upsell()).toHaveLength(1);
  });

  it('Stripe fora no update e assinatura intacta: 503, sem prometer nada', async () => {
    h.erroUpdate = erroStripe('StripeConnectionError');
    await expect(aceitar()).resolves.toMatchObject({ status: 503, body: { error: 'nao_confirmado' } });
    expect(banco.escritas).toHaveLength(0);
  });

  it.each([undefined, null, '520', NaN, -1])('valorVisto inválido (%s) nunca cobra', async (v) => {
    await expect(aceitarAnual(stripe, 'u1', v, 'tentativa-1', PAGO_EM)).resolves.toMatchObject({ status: 400 });
    expect(h.updates).toHaveLength(0);
  });

  it('usuário de Pix: 409', async () => {
    h.subs = []; h.customers = [];
    await expect(aceitar()).resolves.toEqual({ status: 409, body: { error: 'nao_elegivel', motivo: 'sem_assinatura_cartao' } });
  });

  it('sem a chave UPSELL_ANUAL_LIGADO: 409 sem chamar a Stripe', async () => {
    delete process.env.UPSELL_ANUAL_LIGADO;
    await expect(aceitar()).resolves.toEqual({ status: 409, body: { error: 'nao_elegivel', motivo: 'desligado' } });
    expect(h.chamadas).toBe(0);
  });

  it('price anual não resolve: 503', async () => {
    h.semPreco = true;
    await expect(aceitar()).resolves.toMatchObject({ status: 503, body: { error: 'indisponivel' } });
    expect(h.updates).toHaveLength(0);
  });

  it.each(['users.update', 'entitlements.insert', 'sales.upsert'])('banco falha em %s depois de cobrar: ok + etiqueta, o resto segue', async (op) => {
    banco.falhas[op] = { erro: { message: 'fora' } };
    await expect(aceitar()).resolves.toEqual({ status: 200, body: { ok: true, valorPago: 520 } });
    expect(logs().some((l) => l.includes('[upsell-anual] COBRADO SEM REGISTRO') && l.includes('sub_1') && l.includes('in_upsell') && l.includes('u1'))).toBe(true);
    // Sem a linha não há aviso: quem conseguir gravar (webhook, sincronização) avisa, e o dono recebe um só.
    expect(avisarVendaAoDono).toHaveBeenCalledTimes(op === 'sales.upsert' ? 0 : 1);
    if (op !== 'sales.upsert') expect(upsell()).toHaveLength(1);
    if (op !== 'entitlements.insert') expect(banco.linhas('entitlements')).toHaveLength(2);
  });
});
