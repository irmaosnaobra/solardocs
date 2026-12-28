import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { signToken } from '../utils/jwt';

// Upsell do plano anual: elegibilidade (cada motivo), prévia da oferta e as duas rotas atrás do login.

vi.mock('stripe', async () => {
  const { FakeStripe } = await import('./_upsellAnualFake');
  return { default: FakeStripe, Stripe: FakeStripe };
});
vi.mock('../services/vendaAviso', () => ({ avisarVendaAoDono: vi.fn(async () => 'enviado'), avisarRenovacaoAoDono: vi.fn(), historicoDoCliente: vi.fn() }));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn(async () => true) }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('../services/precoAnual', async (importOriginal) => {
  const m = await importOriginal<typeof import('../services/precoAnual')>();
  const { h, PRICE_ANUAL } = await import('./_upsellAnualFake');
  return { ...m, resolverPrecoAnual: vi.fn(async () => { if (h.semPreco) throw new Error('stripe fora'); return PRICE_ANUAL; }) };
});

import { banco } from './_bancoFalso';
import { h, zerar, assinatura, itemPlano, itemAdicional, PRICE_ANUAL, PRICE_VIP, PAGO_EM } from './_upsellAnualFake';
import { avaliarElegibilidade, ofertaAnual } from '../services/upsellAnual';
import { FakeStripe } from './_upsellAnualFake';
import paymentsRoutes from '../routes/payments';

const stripe = new FakeStripe();
const avaliar = (assinaturas: unknown[], o: Record<string, unknown> = {}) =>
  avaliarElegibilidade({ desligado: false, assinaturas: assinaturas as never[], precoAnual: PRICE_ANUAL, ...o });
const motivo = (r: ReturnType<typeof avaliarElegibilidade>) => (r.ok ? 'elegivel' : r.motivo);
const comItens = (...itens: unknown[]) => assinatura({ items: { data: itens } });

beforeEach(() => {
  process.env.UPSELL_ANUAL_LIGADO = '1';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(PAGO_EM * 1000);
  zerar();
  banco.reset();
  banco.poe('users', { id: 'u1', email: 'c@x.com', nome: 'Cliente', plano: 'ilimitado' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); delete process.env.UPSELL_ANUAL_LIGADO; delete process.env.UPSELL_ANUAL_SO_EMAILS; });

describe('elegibilidade', () => {
  it('mensal ativo: elegível, troca só o item do plano', () => {
    const r = avaliar([assinatura()]);
    expect(r.ok && r.troca).toEqual([{ id: 'si_plano', price: PRICE_ANUAL }]);
  });
  it('desligado', () => expect(motivo(avaliar([assinatura()], { desligado: true }))).toBe('desligado'));
  it('sem assinatura', () => expect(motivo(avaliar([]))).toBe('sem_assinatura_cartao'));
  it('cancelada ou incompleta não conta', () => {
    expect(motivo(avaliar([assinatura({ status: 'canceled' }), assinatura({ status: 'incomplete_expired' })]))).toBe('sem_assinatura_cartao');
  });
  it('assinatura só de adicional não é plano', () => {
    expect(motivo(avaliar([comItens(itemAdicional('ad_inventario_mensal'))]))).toBe('sem_assinatura_cartao');
  });
  it('assinatura de outro produto na conta compartilhada nunca é trocada', () => {
    expect(motivo(avaliar([comItens(itemPlano('price_pack_solar'))]))).toBe('sem_assinatura_cartao');
  });
  it('já é anual', () => expect(motivo(avaliar([comItens(itemPlano(PRICE_ANUAL, 'year'))]))).toBe('ja_anual'));
  it.each(['past_due', 'trialing', 'unpaid', 'paused'])('status %s: irregular', (status) => {
    expect(motivo(avaliar([assinatura({ status })]))).toBe('assinatura_irregular');
  });
  it('cobrança pausada: irregular', () => {
    expect(motivo(avaliar([assinatura({ pause_collection: { behavior: 'void' } })]))).toBe('assinatura_irregular');
  });
  it('duas assinaturas vivas de plano: não adivinha', () => {
    expect(motivo(avaliar([assinatura(), assinatura({ id: 'sub_2', status: 'past_due' })]))).toBe('mais_de_uma_assinatura');
  });
  it('plano + assinatura separada só de adicional: continua elegível', () => {
    const extra = assinatura({ id: 'sub_2', items: { data: [itemAdicional('ad_offgrid_mensal')] } });
    expect(motivo(avaliar([assinatura(), extra]))).toBe('elegivel');
  });
  it('adicional de ferramenta que o anual libera (inventário) sai na troca', () => {
    const r = avaliar([comItens(itemPlano(), itemAdicional('ad_inventario_mensal'))]);
    expect(r.ok && r.troca).toEqual([{ id: 'si_plano', price: PRICE_ANUAL }, { id: 'si_ad_inventario_mensal', deleted: true }]);
  });
  it.each(['ad_offgrid_mensal', 'ad_fechavendas_mensal', 'ad_limpapro_mensal', 'ad_pacote_checkout_mensal', 'ad_pacote_app_mensal'])(
    'adicional que o anual não inclui (%s): inelegível', (lookup) => {
      expect(motivo(avaliar([comItens(itemPlano(), itemAdicional(lookup))]))).toBe('adicional_incompativel');
    });
  it('item que o sistema não conhece junto do plano: inelegível', () => {
    const estranho = { id: 'si_x', price: { id: 'price_x', lookup_key: null, recurring: { interval: 'month' } } };
    expect(motivo(avaliar([comItens(itemPlano(), estranho)]))).toBe('adicional_incompativel');
  });
  it('mensal de R$ 67: economia de R$ 240; de R$ 49: R$ 24', () => {
    expect(avaliar([assinatura()])).toMatchObject({ ok: true, valorMensal: 67, economiaAno: 240 });
    expect(avaliar([comItens(itemPlano(PRICE_VIP, 'month', 4_900))])).toMatchObject({ ok: true, valorMensal: 49, economiaAno: 24 });
  });
  it.each([4_700, 2_700])('mensal de %i centavos não economiza: sem_economia', (centavos) => {
    expect(motivo(avaliar([comItens(itemPlano(PRICE_VIP, 'month', centavos))]))).toBe('sem_economia');
  });
  it.each([
    ['ao fim do período', { cancel_at_period_end: true }],
    ['em data futura', { cancel_at: 2_000_000_000 }],
    ['em data passada', { cancel_at: 1_000_000_000 }],
  ])('cancelamento agendado %s: não recebe a oferta', (_n, campos) => {
    expect(motivo(avaliar([assinatura(campos)]))).toBe('cancelamento_agendado');
  });
  it('sem cancelamento (false e null): elegível', () => {
    expect(motivo(avaliar([assinatura({ cancel_at_period_end: false, cancel_at: null })]))).toBe('elegivel');
  });
  it('price anual não resolveu', () => expect(motivo(avaliar([assinatura()], { precoAnual: '' }))).toBe('indisponivel'));
});

describe('oferta (GET)', () => {
  it('prévia com crédito: valor, crédito, renovação e cartão, sem cobrar nada', async () => {
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({
      elegivel: true, valorAgora: 520, credito: 44, valorAnual: 564, equivMes: 47, renovaEm: '2027-12-28',
      valorMensal: 67, economiaAno: 240, prorataEm: PAGO_EM,
      cartao: { bandeira: 'visa', final: '4242' },
    });
    expect(h.previas[0]).toEqual({
      customer: 'cus_1', subscription: 'sub_1',
      subscription_details: { items: [{ id: 'si_plano', price: PRICE_ANUAL }], proration_behavior: 'always_invoice', billing_cycle_anchor: 'now' },
    });
    expect(h.updates).toHaveLength(0);
  });
  it('acha a assinatura pelo Customer do ledger (e-mail de carteira)', async () => {
    h.customers = [];
    banco.poe('sales', { email: 'c@x.com', customer_id: 'cus_1' });
    await expect(ofertaAnual(stripe, 'u1')).resolves.toMatchObject({ elegivel: true });
  });
  it('e-mail parecido no ledger (sublinhado) não empresta a assinatura de outro', async () => {
    banco.reset();
    banco.poe('users', { id: 'u1', email: 'a_b@x.com' });
    banco.poe('sales', { email: 'axb@x.com', customer_id: 'cus_1' });
    h.customers = [];
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'sem_assinatura_cartao' });
  });
  it('PRO de R$ 27: a oferta não aparece', async () => {
    h.subs = [comItens(itemPlano('price_1TKNtbCkkgzQ4IHeCr0mYSXn', 'month', 2_700))];
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'sem_economia' });
    expect(h.previas).toHaveLength(0);
  });
  it('cancelamento agendado: a oferta responde o motivo e não pede prévia', async () => {
    h.subs = [assinatura({ cancel_at_period_end: true })];
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'cancelamento_agendado' });
    expect(h.previas).toHaveLength(0);
  });
  it.each([
    ['com o e-mail da conta', 'c@x.com'],
    ['com maiúsculas e espaços', ' outro@x.com ,  C@X.COM  '],
    ['vazia', ''],
  ])('lista de lançamento %s: segue o fluxo normal', async (_n, lista) => {
    process.env.UPSELL_ANUAL_SO_EMAILS = lista;
    await expect(ofertaAnual(stripe, 'u1')).resolves.toMatchObject({ elegivel: true });
  });
  it('lista de lançamento sem o e-mail: desligado e nenhuma chamada à Stripe, sem e-mail no log', async () => {
    process.env.UPSELL_ANUAL_SO_EMAILS = 'outro@x.com';
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'desligado' });
    expect(h.chamadas).toBe(0);
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).not.toContain('@x.com');
  });
  it('lista preenchida só com vírgulas: trava todo mundo em vez de liberar', async () => {
    process.env.UPSELL_ANUAL_SO_EMAILS = ' , ';
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'desligado' });
  });
  it('sem a chave ligada, a lista não libera ninguém', async () => {
    process.env.UPSELL_ANUAL_SO_EMAILS = 'c@x.com';
    delete process.env.UPSELL_ANUAL_LIGADO;
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'desligado' });
    expect(h.chamadas).toBe(0);
  });
  it('quem paga por Pix', async () => {
    h.customers = []; h.subs = [];
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'sem_assinatura_cartao' });
  });
  it('duas assinaturas em dois Customers do mesmo e-mail', async () => {
    h.customers.push({ id: 'cus_2', email: 'c@x.com' });
    h.subs.push(assinatura({ id: 'sub_2', customer: 'cus_2' }));
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'mais_de_uma_assinatura' });
  });
  it.each([undefined, '', '0', 'true', 'sim'])('desligado por padrão (UPSELL_ANUAL_LIGADO=%s): nem chama a Stripe', async (v) => {
    if (v === undefined) delete process.env.UPSELL_ANUAL_LIGADO; else process.env.UPSELL_ANUAL_LIGADO = v;
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'desligado' });
    expect(h.chamadas).toBe(0);
  });
  it('price anual fora do ar: indisponivel', async () => {
    h.semPreco = true;
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'indisponivel' });
  });
  it('prévia que falha não vira erro 500', async () => {
    h.previa = null;
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'indisponivel' });
  });
});

describe('compra que ainda não chegou ao ledger', () => {
  const criadaHa = (segundos: number) => { h.subs = [assinatura({ created: PAGO_EM - segundos })]; };
  const compra = (o: Record<string, unknown> = {}) => ({ id: 's1', checkout_session_id: 'cs_1', subscription_id: 'sub_1', email: 'c@x.com', ...o });

  it('assinatura de 2 minutos sem a linha da compra: compra_em_processamento, sem prévia', async () => {
    criadaHa(120);
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'compra_em_processamento' });
    expect(h.previas).toHaveLength(0);
  });
  it('a linha de outra assinatura do mesmo cliente não serve', async () => {
    criadaHa(120);
    banco.poe('sales', compra({ subscription_id: 'sub_antiga' }));
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'compra_em_processamento' });
  });
  it('assinatura de 2 minutos com a linha: elegível', async () => {
    criadaHa(120);
    banco.poe('sales', compra());
    await expect(ofertaAnual(stripe, 'u1')).resolves.toMatchObject({ elegivel: true });
  });
  it.each([['60 minutos', 3_600], ['2 horas', 7_200]])('assinatura de %s sem a linha: elegível', async (_n, s) => {
    criadaHa(s);
    await expect(ofertaAnual(stripe, 'u1')).resolves.toMatchObject({ elegivel: true });
  });
  it('o ledger não responde: indisponivel, nunca a oferta', async () => {
    criadaHa(120);
    banco.falhas['sales.select'] = { erro: { message: 'fora' }, pular: 1 }; // a 1ª leitura acha os Customers
    await expect(ofertaAnual(stripe, 'u1')).resolves.toEqual({ elegivel: false, motivo: 'indisponivel' });
  });
});

describe('rotas', () => {
  const app = express().use(express.json()).use('/payments', paymentsRoutes);
  const bearer = () => `Bearer ${signToken('u1')}`;

  it('sem login: 401 nas duas, sem tocar na Stripe', async () => {
    expect((await request(app).get('/payments/anual/oferta')).status).toBe(401);
    expect((await request(app).post('/payments/anual/aceitar').send({ valorVisto: 520 })).status).toBe(401);
    expect(h.chamadas).toBe(0);
  });
  it('logado: oferta 200', async () => {
    const r = await request(app).get('/payments/anual/oferta').set('Authorization', bearer());
    expect(r.status).toBe(200);
    expect(r.body.valorAgora).toBe(520);
    expect(PRICE_VIP).toBe(h.subs[0].items.data[0].price.id);
  });
  it.each([{}, { valorVisto: 520 }, { tentativa: 'tentativa-1' }])('logado com corpo incompleto (%o): 400 e nada cobrado', async (corpo) => {
    const r = await request(app).post('/payments/anual/aceitar').set('Authorization', bearer()).send(corpo);
    expect(r.status).toBe(400);
    expect(h.updates).toHaveLength(0);
  });
  it('logado com valorVisto, tentativa e prorataEm: a rota repassa os três e cobra', async () => {
    const r = await request(app).post('/payments/anual/aceitar').set('Authorization', bearer())
      .send({ valorVisto: 520, tentativa: 'tentativa-1', prorataEm: PAGO_EM });
    expect(r.status).toBe(200);
    expect(h.updates[0]!.opts.idempotencyKey).toContain('upsell-anual:sub_1:tentativa-1:');
  });
  it('erro inesperado no aceite: 503 nao_confirmado, nunca uma resposta que prometa que nada foi cobrado', async () => {
    const servico = await import('../services/upsellAnual');
    const espiao = vi.spyOn(servico, 'aceitarAnual').mockRejectedValueOnce(new Error('inesperado'));
    const r = await request(app).post('/payments/anual/aceitar').set('Authorization', bearer()).send({});
    espiao.mockRestore();
    expect(r.status).toBe(503);
    expect(r.body.error).toBe('nao_confirmado');
  });
});
