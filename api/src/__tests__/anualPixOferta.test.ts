import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Quem vê a oferta do anual por Pix, e o que ela diz. Regra pura (ref, valor, datas) no começo.

vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_anualPixFake')).supabaseDoAnual }));
vi.mock('../services/asaas/asaasClient', async () => {
  const { asaas, AsaasErrorFalso } = await import('./_anualPixFake');
  return { asaasFetch: asaas.fetch, asaasHabilitado: () => true, AsaasError: AsaasErrorFalso };
});
vi.mock('../services/agents/zapiClient', () => ({ sendWhatsApp: vi.fn(async () => {}), sendHuman: vi.fn(async () => {}), sendImage: vi.fn(), sendDocument: vi.fn() }));
vi.mock('../utils/mailer', () => ({ sendOpsAlert: vi.fn(async () => {}), sendPixAutomaticoAcessoEmail: vi.fn(async () => {}) }));
vi.mock('../utils/metaPixel', () => ({ sendMetaEvent: vi.fn(async () => ({ ok: true, status: 200 })) }));
vi.mock('../services/avisoVendaCurto', () => ({ enviarAvisoVendaCurto: vi.fn(async () => ({ primeiroEnviou: true })), brl: String }));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn(async () => true) }));
vi.mock('../services/precoAnual', async (importOriginal) => {
  const m = await importOriginal<typeof import('../services/precoAnual')>();
  const { PRICE_ANUAL } = await import('./_upsellAnualFake');
  return { ...m, resolverPrecoAnual: vi.fn(async () => PRICE_ANUAL) };
});

import { banco } from './_bancoFalso';
import { FakeStripe, h, zerar, assinatura, itemPlano, PRICE_ANUAL } from './_upsellAnualFake';
import { AGORA, C1, CPF, DIA, EMAIL, PRAZO, U1, asaas, cenario, cobranca, contrato, iso, relogio, semAmbiente, usuario } from './_anualPixFake';
import { ofertaPix } from '../services/anualPixOferta';
import { baseDoAnual, lerRef, refDaCobranca, somar12Meses, valorEhDoAnual } from '../services/anualPixRegras';

const stripe = new FakeStripe();
const oferta = () => ofertaPix(stripe, U1) as Promise<any>;
const motivo = async () => { const o = await oferta(); return o.elegivel ? 'elegivel' : o.motivo; };
const troca = (tabela: string, ...linhas: Record<string, any>[]) => { banco.tabelas[tabela] = []; banco.poe(tabela, ...linhas); };

beforeEach(() => {
  relogio();
  cenario();
  zerar();
  h.subs = [];
  h.customers = [];
  troca('produto_cobrancas');
  process.env.UPSELL_ANUAL_PIX_LIGADO = '1';
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); semAmbiente(); });

describe('regras', () => {
  it('a referência vai e volta, e referência estranha não é lida', () => {
    expect(lerRef(refDaCobranca(C1, U1))).toEqual({ cobrancaId: C1, userId: U1 });
    for (const r of ['', null, 'anual:', `anual:${C1}`, `anual:${C1}:${U1}:x`, `prod:offgrid:${C1}:${U1}`, 'SD-VIP-1']) expect(lerRef(r)).toBeNull();
  });
  it('só R$ 564 exatos são do anual', () => {
    expect([564, '564.00', 564.0].map(valorEhDoAnual)).toEqual([true, true, true]);
    expect([563.99, 564.01, 67, 19, 0, null, undefined, '', NaN].some(valorEhDoAnual)).toBe(false);
  });
  it('doze meses: 29/02 vira 28/02, e o fim do mês não escorrega', () => {
    expect(iso(somar12Meses(Date.parse('2028-02-29T10:00:00Z')).getTime())).toBe('2029-02-28T10:00:00.000Z');
    expect(iso(somar12Meses(Date.parse('2027-02-28T10:00:00Z')).getTime())).toBe('2028-02-28T10:00:00.000Z');
    expect(iso(somar12Meses(Date.parse('2026-12-31T23:00:00Z')).getTime())).toBe('2027-12-31T23:00:00.000Z');
  });
  it('a base é o fim do prazo, ou agora quando ele passou ou não existe', () => {
    expect(baseDoAnual(PRAZO, AGORA)).toBe(Date.parse(PRAZO));
    expect(baseDoAnual(iso(AGORA - DIA), AGORA)).toBe(AGORA);
    expect(baseDoAnual(null, AGORA)).toBe(AGORA);
  });
});

describe('oferta', () => {
  it('Pix mensal em dia: os números, sem campo de cartão e sem o documento', async () => {
    const o = await oferta();
    expect(o).toEqual({
      elegivel: true, meio: 'pix', valorAnual: 564, equivMes: 47, valorMensal: 67, economiaAno: 240, acessoAte: '2028-01-17',
      precisaCpf: false, mensalidadeViva: true, pendente: null,
    });
    expect(JSON.stringify(o)).not.toContain(CPF);
  });
  it('chave desligada', async () => {
    delete process.env.UPSELL_ANUAL_PIX_LIGADO;
    expect(await motivo()).toBe('desligado');
    expect(h.chamadas).toBe(0);
  });
  it('fora da lista do Pix: desligado, sem chamar a Stripe; dentro dela passa', async () => {
    process.env.UPSELL_ANUAL_PIX_SO_EMAILS = 'outro@teste.com';
    expect(await motivo()).toBe('desligado');
    expect(h.chamadas).toBe(0);
    process.env.UPSELL_ANUAL_PIX_SO_EMAILS = `outro@teste.com, ${EMAIL.toUpperCase()}`;
    expect(await motivo()).toBe('elegivel');
  });
  it('fora da lista geral (a do cartão): desligado também no Pix', async () => {
    process.env.UPSELL_ANUAL_SO_EMAILS = 'outro@teste.com';
    expect(await motivo()).toBe('desligado');
  });
  it('assinatura no cartão viva, atrasada ou anual: nunca oferece o Pix', async () => {
    h.customers = [{ id: 'cus_1', email: EMAIL }];
    h.subs = [assinatura()];
    expect(await motivo()).toBe('desligado');
    h.subs = [assinatura({ status: 'past_due' })];
    expect(await motivo()).toBe('assinatura_irregular');
    h.subs = [assinatura({ items: { data: [itemPlano(PRICE_ANUAL, 'year')] } })];
    expect(await motivo()).toBe('ja_anual');
  });
  it.each([
    ['PRO', { plano: 'pro' }, 'sem_economia'],
    ['grátis', { plano: 'free' }, 'pix_nao_em_dia'],
    ['sem prazo', { plano_expira_em: null }, 'pix_nao_em_dia'],
    ['vencido', { plano_expira_em: iso(AGORA - 1000) }, 'pix_nao_em_dia'],
    ['em atraso', { billing_status: 'past_due' }, 'pix_nao_em_dia'],
    ['prazo de vários meses', { plano_expira_em: iso(AGORA + 61 * DIA) }, 'ja_anual'],
  ])('%s', async (_n, campos, esperado) => {
    troca('users', usuario(campos));
    expect(await motivo()).toBe(esperado);
  });
  it('sem prova de mensalidade por Pix: cortesia e entrada de R$ 19 não contam', async () => {
    troca('asaas_pix_assinaturas', contrato({ status: 'pendente', ultimo_pagamento_em: null }));
    expect(await motivo()).toBe('sem_pagamento_pix');
    banco.poe('sales', { checkout_session_id: 'pix:x', email: EMAIL, valor: 19 }, { checkout_session_id: 'admin_pix:x', email: EMAIL, valor: 0 }, { checkout_session_id: 'cs_1', email: EMAIL, valor: 67 });
    expect(await motivo()).toBe('sem_pagamento_pix');
  });
  it.each(['asaas_avulso:1', 'pix:1', 'admin_pix:1'])('pagou avulso (%s), sem contrato: vê a oferta, sem mensalidade viva e com pedido de documento', async (id) => {
    troca('asaas_pix_assinaturas');
    banco.poe('sales', { checkout_session_id: id, email: EMAIL, valor: 67 });
    expect(await oferta()).toMatchObject({ elegivel: true, valorMensal: 67, mensalidadeViva: false, precisaCpf: true });
  });
  it('contrato cancelado, mas ainda no mês pago: oferta sem mensalidade viva', async () => {
    troca('asaas_pix_assinaturas', contrato({ status: 'cancelado' }));
    expect(await oferta()).toMatchObject({ elegivel: true, mensalidadeViva: false, precisaCpf: false });
  });
  it.each(['pendente', 'ativo', 'inadimplente'])('contrato %s conta como mensalidade viva, também o que só tem o e-mail', async (status) => {
    troca('asaas_pix_assinaturas', contrato({ status: 'cancelado' }), contrato({ id: 'ct2', contract_id: 'SD-2', user_id: null, status }));
    expect(await oferta()).toMatchObject({ mensalidadeViva: true });
  });
  it('contrato do mesmo e-mail em outra conta não é lido', async () => {
    troca('asaas_pix_assinaturas', contrato({ user_id: 'outro' }));
    expect(await motivo()).toBe('sem_pagamento_pix');
  });
  it('adicional: estoque entra no anual, off-grid e pacote não', async () => {
    banco.poe('system_state', { key: 'pix_auto_adic:SD-VIP-1', value: { itens: ['inventario'] } });
    expect(await motivo()).toBe('elegivel');
    for (const itens of [['offgrid'], ['pacote'], ['inventario', 'curso-limpapro']]) {
      troca('system_state', { key: 'pix_auto_adic:SD-VIP-1', value: { itens } });
      expect(await motivo()).toBe('adicional_incompativel');
    }
  });
  it('mensalidade barata não economiza; o 1º mês com cupom não engana a conta', async () => {
    troca('asaas_pix_assinaturas', contrato({ valor: 47 }));
    expect(await motivo()).toBe('sem_economia');
    troca('asaas_pix_assinaturas', contrato({ valor: 67, primeiro_mes: 9 }));
    expect(await oferta()).toMatchObject({ valorMensal: 67, economiaAno: 240 });
  });
  it('já comprou o anual por Pix, mesmo que tenha sido devolvido', async () => {
    troca('produto_cobrancas', cobranca({ status: 'pago' }));
    expect(await motivo()).toBe('ja_anual');
    troca('produto_cobrancas', cobranca({ status: 'reembolsado' }));
    banco.poe('system_state', { key: `anual_pix_dono:${U1}`, value: { cobranca_id: C1 } });
    expect(await motivo()).toBe('ja_anual');
  });
  it('devolve o código que ainda dá para pagar, e só ele', async () => {
    troca('produto_cobrancas', cobranca());
    expect((await oferta()).pendente).toEqual({ cobrancaId: C1, valor: 564, qrPayload: '000201PIX-a1', qrImagemBase64: 'PNG64', expiraEm: iso(AGORA + DIA) });
    troca('produto_cobrancas', cobranca({ expira_em: iso(AGORA - 1) }), cobranca({ id: 'x', produto: 'offgrid' }));
    expect((await oferta()).pendente).toBeNull();
  });
  it('Stripe fora ou qualquer leitura que falha: indisponível, nunca elegível', async () => {
    vi.spyOn(stripe.customers, 'list').mockRejectedValueOnce(new Error('stripe fora'));
    expect(await motivo()).toBe('indisponivel');
    for (const t of ['users', 'asaas_pix_assinaturas', 'produto_cobrancas', 'system_state']) {
      banco.falhas[`${t}.select`] = { erro: { message: 'banco fora' } };
      expect(await motivo(), t).toBe('indisponivel');
      delete banco.falhas[`${t}.select`];
    }
    troca('asaas_pix_assinaturas');
    banco.falhas['sales.select'] = { erro: { message: 'banco fora' } };
    expect(await motivo()).toBe('indisponivel');
  });
  it('a oferta só lê: nada gravado e nenhuma chamada ao Asaas', async () => {
    await oferta();
    expect(banco.escritas).toEqual([]);
    expect(asaas.chamadas).toEqual([]);
  });
});
