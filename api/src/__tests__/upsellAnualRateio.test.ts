import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Upsell do anual: validade da oferta, conta que fecha, "nada foi cobrado" só quando é certo, e pedido x cartão.

vi.mock('stripe', async () => {
  const { FakeStripe } = await import('./_upsellAnualFake');
  return { default: FakeStripe, Stripe: FakeStripe };
});
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('../services/precoAnual', async (importOriginal) => {
  const m = await importOriginal<typeof import('../services/precoAnual')>();
  const { PRICE_ANUAL } = await import('./_upsellAnualFake');
  return { ...m, resolverPrecoAnual: vi.fn(async () => PRICE_ANUAL) };
});
vi.mock('../services/vendaAviso', () => ({ avisarVendaAoDono: vi.fn(async () => 'enviado'), avisarRenovacaoAoDono: vi.fn(), historicoDoCliente: vi.fn() }));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn(async () => true) }));

import { banco } from './_bancoFalso';
import { h, zerar, assinatura, itemPlano, itemAdicional, erroStripe, FakeStripe, PRICE_ANUAL, PAGO_EM } from './_upsellAnualFake';
import { aceitarAnual, ofertaAnual } from '../services/upsellAnual';
import { avisarVendaAoDono } from '../services/vendaAviso';

const stripe = new FakeStripe();
const aceitar = (valor = 520, tentativa = 'tentativa-1', prorataEm: unknown = PAGO_EM) =>
  aceitarAnual(stripe, 'u1', valor, tentativa, prorataEm);
const upsell = () => banco.linhas('sales').filter((v) => v.checkout_session_id === 'in_upsell');
const logs = () => vi.mocked(console.error).mock.calls.map((c) => c.join(' '));
const chaves = () => h.updates.map((u) => u.opts.idempotencyKey as string);
const semConfirmacao = {
  status: 503,
  body: { error: 'nao_confirmado', message: 'Não consegui confirmar a troca. Atualize a página antes de tentar de novo.' },
};

beforeEach(() => {
  process.env.UPSELL_ANUAL_LIGADO = '1';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(PAGO_EM * 1000);
  zerar();
  banco.reset();
  banco.poe('users', { id: 'u1', email: 'c@x.com', nome: 'Cliente', plano: 'ilimitado' });
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); delete process.env.UPSELL_ANUAL_LIGADO; });

describe('validade da oferta e valor cobrado', () => {
  it('antes de trocar pede uma prévia nova: se o valor andou, 409 com os valores novos, e aí cobra', async () => {
    h.centavosPorSegundo = 1;
    await expect(ofertaAnual(stripe, 'u1')).resolves.toMatchObject({ valorAgora: 520, prorataEm: PAGO_EM });
    vi.setSystemTime((PAGO_EM + 600) * 1000);
    await expect(aceitar()).resolves.toEqual({
      status: 409, body: { error: 'valor_mudou', valorAgora: 526, credito: 38, renovaEm: '2027-12-28', prorataEm: PAGO_EM + 600 },
    });
    expect(h.updates).toHaveLength(0);
    await expect(aceitar(526, 'tentativa-2', PAGO_EM + 600)).resolves.toMatchObject({ status: 200 });
  });

  it.each([
    ['com 31 minutos', PAGO_EM - 31 * 60],
    ['no futuro', PAGO_EM + 1],
    ['ausente', undefined],
    ['texto', String(PAGO_EM)],
    ['quebrada', PAGO_EM - 0.5],
  ])('data %s: 409 com os valores e a data novos, sem cobrar', async (_n, prorataEm) => {
    await expect(aceitarAnual(stripe, 'u1', 520, 'tentativa-1', prorataEm)).resolves.toEqual({
      status: 409, body: { error: 'valor_mudou', valorAgora: 520, credito: 44, renovaEm: '2027-12-28', prorataEm: PAGO_EM },
    });
    expect(h.updates).toHaveLength(0);
  });

  it('data com exatos 30 minutos: passa', async () => {
    await expect(aceitar(520, 'tentativa-1', PAGO_EM - 30 * 60)).resolves.toMatchObject({ status: 200 });
  });

  it('tolerância de 1 centavo: 2 centavos de diferença não cobra, 1 centavo cobra', async () => {
    for (const valor of [519.98, 520.02]) {
      await expect(aceitar(valor)).resolves.toMatchObject({ status: 409, body: { error: 'valor_mudou', valorAgora: 520, prorataEm: PAGO_EM } });
    }
    expect(h.updates).toHaveLength(0);
    await expect(aceitar(519.99)).resolves.toMatchObject({ status: 200 });
  });

  it('a chave se repete no mesmo pedido (mesmo com outra data de oferta) e muda quando o pedido muda', async () => {
    h.erroUpdate = erroStripe('StripeConnectionError');
    await aceitar();
    await aceitar();
    await aceitar(520, 'tentativa-1', PAGO_EM - 60);
    h.subs = [assinatura({ items: { data: [itemPlano(), itemAdicional('ad_inventario_mensal')] } })];
    await aceitar();
    const [a, igual, outraData, outrosItens] = chaves();
    expect([igual, outraData]).toEqual([a, a]);
    expect(outrosItens).not.toBe(a);
  });

  it('duas abas ao mesmo tempo: uma cobrança, uma linha, um aviso, nenhuma recusa', async () => {
    const [x, y] = await Promise.all([aceitar(520, 'tentativa-1', PAGO_EM), aceitar(520, 'tentativa-2', PAGO_EM - 5)]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(h.cobrancas).toBe(1);
    expect(banco.linhas('sales')).toHaveLength(1);
    expect(upsell()).toHaveLength(1);
    expect(avisarVendaAoDono).toHaveBeenCalledTimes(1);
    expect([x.body, y.body]).toContainEqual({ ok: true, jaAnual: true });
  });

  it('erro de idempotência da Stripe nunca vira cartao_recusado', async () => {
    h.erroUpdate = erroStripe('StripeIdempotencyError', { statusCode: 400 });
    await expect(aceitar()).resolves.toMatchObject({ status: 503, body: { error: 'em_andamento' } });
  });
});

describe('"nada foi cobrado" só quando é certo', () => {
  const anualDoUpsell = () => assinatura({
    metadata: { userId: 'u1', upsell_anual_tentativa: 'tentativa-1' },
    latest_invoice: 'in_upsell', items: { data: [itemPlano(PRICE_ANUAL, 'year', 56_400)] },
  });

  it('conta já anual e o ledger não responde: nao_confirmado', async () => {
    h.subs = [anualDoUpsell()];
    banco.falhas['sales.select'] = { erro: { message: 'fora' }, pular: 1 };
    await expect(aceitar()).resolves.toEqual(semConfirmacao);
  });

  it('conta já anual e as faturas não leem: nao_confirmado', async () => {
    h.subs = [anualDoUpsell()];
    h.erroLista = new Error('fora');
    await expect(aceitar()).resolves.toEqual(semConfirmacao);
  });

  it('outra aba trocou, a Stripe recusa este pedido e o conserto falha: nao_confirmado', async () => {
    h.erroUpdate = erroStripe('StripeCardError', { statusCode: 402 });
    h.aplicaAntesDoErro = true;
    banco.falhas['sales.select'] = { erro: { message: 'fora' }, pular: 1 };
    await expect(aceitar()).resolves.toEqual(semConfirmacao);
  });
});

describe('cartão recusado', () => {
  it('sem conseguir reler a assinatura: nao_confirmado, nunca "nada mudou"', async () => {
    h.erroUpdate = erroStripe('StripeCardError', { code: 'card_declined', statusCode: 402 });
    h.erroRetrieve = erroStripe('StripeConnectionError');
    await expect(aceitar()).resolves.toEqual(semConfirmacao);
  });
  it('com a releitura dizendo que segue no mensal: 402', async () => {
    h.erroUpdate = erroStripe('StripeCardError', { code: 'card_declined', statusCode: 402 });
    await expect(aceitar()).resolves.toMatchObject({ status: 402, body: { error: 'cartao_recusado' } });
  });
});

describe('o log nunca leva a mensagem da Stripe nem a do banco', () => {
  const comEmail = (type = 'StripeAPIError') => erroStripe(type, { code: 'x', message: 'falhou para c@x.com (Cliente, 4242)' });
  const tudo = () => (['error', 'warn', 'info', 'log'] as const)
    .flatMap((m) => vi.mocked(console[m]).mock.calls).map((c) => c.map((p) => (p instanceof Error ? p.stack : typeof p === 'object' ? JSON.stringify(p) : String(p))).join(' ')).join('\n');
  const anual = () => assinatura({ metadata: { userId: 'u1', upsell_anual_tentativa: 't' }, latest_invoice: 'in_upsell', items: { data: [itemPlano(PRICE_ANUAL, 'year', 56_400)] } });
  beforeEach(() => { for (const m of ['warn', 'info', 'log'] as const) vi.spyOn(console, m).mockImplementation(() => {}); });

  it.each<[string, () => Promise<unknown>]>([
    ['lista de clientes, na oferta', async () => { vi.spyOn(stripe.customers, 'list').mockRejectedValueOnce(comEmail()); return ofertaAnual(stripe, 'u1'); }],
    ['lista de clientes, no aceite', async () => { vi.spyOn(stripe.customers, 'list').mockRejectedValueOnce(comEmail()); return aceitar(); }],
    ['leitura do cartão', async () => {
      h.subs = [assinatura({ default_payment_method: null })];
      vi.spyOn(stripe.customers, 'retrieve').mockRejectedValueOnce(comEmail());
      return ofertaAnual(stripe, 'u1');
    }],
    ['preço anual', async () => { vi.mocked((await import('../services/precoAnual')).resolverPrecoAnual).mockRejectedValueOnce(comEmail()); return ofertaAnual(stripe, 'u1'); }],
    ['troca recusada', async () => { h.erroUpdate = comEmail('StripeCardError'); return aceitar(); }],
    ['troca e releitura', async () => { h.erroUpdate = comEmail(); h.erroRetrieve = comEmail(); return aceitar(); }],
    ['lista de faturas no conserto', async () => { h.subs = [anual()]; h.erroLista = comEmail(); return aceitar(); }],
    ['banco no registro', async () => {
      for (const op of ['users.update', 'entitlements.insert', 'sales.upsert']) banco.falhas[op] = { erro: { message: 'chave c@x.com' } };
      return aceitar();
    }],
  ])('%s', async (_n, provocar) => {
    await provocar();
    expect(tudo()).toContain('[upsell-anual]');
    expect(tudo()).toMatch(/tipo=\w+ codigo=\w+/);
    expect(tudo()).not.toMatch(/c@x\.com|Cliente|4242/);
  });
});

describe('erro de pedido não é cartão recusado', () => {
  const pedidoInvalido = () => erroStripe('StripeInvalidRequestError', {
    code: 'parameter_invalid_integer', statusCode: 400, message: 'No such customer: cus_1 (c@x.com)',
  });

  it('pedido inválido: 503 indisponivel, etiqueta com o código e nenhum dado do cliente no log', async () => {
    h.erroUpdate = pedidoInvalido();
    await expect(aceitar()).resolves.toMatchObject({ status: 503, body: { error: 'indisponivel' } });
    expect(logs()).toEqual(['[upsell-anual] PEDIDO_INVALIDO codigo=parameter_invalid_integer']);
  });

  it('pedido inválido sem conseguir reler a assinatura: nao_confirmado', async () => {
    h.erroUpdate = pedidoInvalido();
    h.erroRetrieve = erroStripe('StripeConnectionError');
    await expect(aceitar()).resolves.toEqual(semConfirmacao);
  });
});

describe('a conta da oferta tem de fechar: anual menos crédito é o que se cobra hoje', () => {
  const cobrando = (amountDue: number, credito = 4_400) => {
    h.previa = { ...h.previa, amount_due: amountDue, lines: { data: [{ ...h.previa.lines.data[0], amount: -credito }, h.previa.lines.data[1]] } };
  };

  it('a prévia e a troca reiniciam o ciclo hoje, sem data de rateio (a Stripe recusa as duas juntas)', async () => {
    await ofertaAnual(stripe, 'u1');
    await aceitar();
    expect(h.previas.map((p) => p.subscription_details.billing_cycle_anchor)).toEqual(['now', 'now']);
    expect(h.updates[0]!.params.billing_cycle_anchor).toBe('now');
    for (const pedido of [h.updates[0]!.params, ...h.previas.map((p) => p.subscription_details)]) expect(pedido).not.toHaveProperty('proration_date');
  });

  it.each([52_000, 52_001, 51_999])('diferença de até 1 centavo (cobrando %i): elegível', async (centavos) => {
    cobrando(centavos);
    await expect(ofertaAnual(stripe, 'u1')).resolves.toMatchObject({ elegivel: true, valorAgora: centavos / 100 });
  });

  it.each([
    ['2 centavos a mais', 52_002, 4_400],
    ['2 centavos a menos', 51_998, 4_400],
    ['ano proporcional até a âncora antiga', 50_143, 5_147],
  ])('%s: a oferta não aparece e o log só leva os três valores', async (_n, cobra, credito) => {
    cobrando(cobra, credito);
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'conta_nao_fecha' });
    expect(logs()).toEqual([`[upsell-anual] CONTA_NAO_FECHA valorAnual=564 credito=${credito / 100} valorAgora=${cobra / 100}`]);
  });

  it('no aceite: 409 nao_elegivel, sem cobrar', async () => {
    cobrando(52_002);
    await expect(aceitar(520.02)).resolves.toEqual({ status: 409, body: { error: 'nao_elegivel', motivo: 'conta_nao_fecha' } });
    expect(h.updates).toHaveLength(0);
    expect(banco.escritas).toHaveLength(0);
  });
});
