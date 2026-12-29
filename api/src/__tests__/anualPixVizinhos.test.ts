import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { signToken } from '../utils/jwt';

// O que o anual por Pix NÃO pode mudar: a resposta do cartão, os links de acesso com a chave desligada, a Loja e quem só lê `sales`.

vi.mock('stripe', async () => {
  const { FakeStripe, h } = await import('./_upsellAnualFake');
  class ComVarredura extends FakeStripe {
    constructor() {
      super();
      const doCliente = this.subscriptions.list;
      // A sincronização diária lista tudo, sem dizer o cliente, e com o Customer aberto.
      this.subscriptions.list = async (p: any) => (p.customer
        ? doCliente(p)
        : { data: h.subs.map((s) => ({ ...s, customer: h.customers.find((c) => c.id === s.customer) })), has_more: false } as any);
    }
  }
  return { default: ComVarredura, Stripe: ComVarredura };
});
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_anualPixFake')).supabaseDoAnual }));
vi.mock('../utils/supabaseGerador', async () => ({ supabaseGerador: (await import('./_bancoFalso')).supabase }));
vi.mock('../services/asaas/asaasClient', async () => {
  const { asaas, AsaasErrorFalso } = await import('./_anualPixFake');
  return { asaasFetch: asaas.fetch, asaasHabilitado: () => true, AsaasError: AsaasErrorFalso };
});
vi.mock('../services/agents/zapiClient', () => ({ sendWhatsApp: vi.fn(async () => ({ sent: true })), sendHuman: vi.fn(async () => {}), sendImage: vi.fn(), sendDocument: vi.fn() }));
vi.mock('../utils/mailer', () => ({
  sendOpsAlert: vi.fn(async () => {}), sendPixAutomaticoAcessoEmail: vi.fn(async () => {}), sendCheckoutCompletionEmail: vi.fn(async () => {}),
}));
vi.mock('../utils/metaPixel', () => ({ sendMetaEvent: vi.fn(async () => ({ ok: true, status: 200 })) }));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn(async () => true) }));
vi.mock('../services/dunningService', () => ({ sendDunningDay0: vi.fn(async () => {}), sendDunningRecovered: vi.fn() }));
vi.mock('../services/metaAdsFullService', () => ({
  fetchMetaEntities: vi.fn(async () => []), fetchStatuses: vi.fn(async () => ({})), gerarOrdens: vi.fn(() => []), fetchBudgets: vi.fn(async () => new Map()),
}));
vi.mock('../services/metaSignalsService', () => ({ computeAllSignals: vi.fn(async () => new Map()) }));
vi.mock('../services/plugcashService', () => ({ processarEventoPlugcash: vi.fn(async () => ({ acao: 'ignorado' })) }));
vi.mock('../services/asaas/asaasPlugcashLink', () => ({
  acharOfertaDoPagamento: vi.fn(async () => null), clienteDoAsaas: vi.fn(async () => ({ email: null, nome: null, telefone: null })), logLink: vi.fn(),
}));
vi.mock('../services/solardoc/avisoGrupoSolardoc', () => ({ avisarCompra: vi.fn(async () => {}), idDeVenda: vi.fn(() => null) }));
vi.mock('../services/precoAnual', async (importOriginal) => {
  const m = await importOriginal<typeof import('../services/precoAnual')>();
  const { PRICE_ANUAL } = await import('./_upsellAnualFake');
  return { ...m, resolverPrecoAnual: vi.fn(async () => PRICE_ANUAL) };
});

import { banco } from './_bancoFalso';
import { h, zerar, assinatura, itemPlano, PRICE_ANUAL } from './_upsellAnualFake';
import {
  AGORA, C1, EMAIL, U1, asaas, cenario, cobranca, contrato, iso, pagamento, pagar, relogio, semAmbiente, textos, vendasDoAnual,
} from './_anualPixFake';
import paymentsRoutes from '../routes/payments';
import { confirmarPagamentoAnual } from '../services/anualPixLiberar';
import { processarWebhookAsaas } from '../services/asaas/asaasWebhookService';
import { resumoLojaPix } from '../services/produtos/lojaPixAdmin';
import { reDrivePendingPurchases, sendPurchaseForSale } from '../services/salesLedger';
import { historicoDoCliente } from '../services/vendaAviso';
import { getMetaAds } from '../controllers/metaAdsController';
import { syncStripePlans } from '../services/stripeSyncService';
import { rodarAvisosProspeccao } from '../services/io/prospeccaoAviso';
import { sendHuman, sendWhatsApp } from '../services/agents/zapiClient';
import { sendPixAutomaticoAcessoEmail } from '../utils/mailer';
import { sendMetaEvent } from '../utils/metaPixel';

const app = express().use(express.json()).use('/payments', paymentsRoutes);
const troca = (tabela: string, ...linhas: Record<string, any>[]) => { banco.tabelas[tabela] = []; banco.poe(tabela, ...linhas); };
const HORA = 3_600_000;

function preparar(): void {
  cenario();
  zerar();
  h.customers = [{ id: 'cus_1', email: EMAIL }];
  h.subs = [];
  troca('produto_cobrancas');
}
beforeEach(() => {
  relogio();
  vi.clearAllMocks();
  preparar();
  process.env.UPSELL_ANUAL_LIGADO = '1';
  process.env.VENDA_AVISO_RESUMO = 'off';
  process.env.VENDA_AVISO_INTERVALO_MS = '0';
});
afterEach(() => {
  vi.useRealTimers(); vi.restoreAllMocks(); semAmbiente();
  for (const k of ['VENDA_AVISO_RESUMO', 'VENDA_AVISO_INTERVALO_MS', 'META_SYSTEM_USER_TOKEN', 'STRIPE_PRICE_VIP_ANUAL']) delete process.env[k];
});

describe('a resposta do cartão não muda um byte com a chave do Pix', () => {
  const chamar = (metodo: 'get' | 'post', rota: string, corpo?: object) => {
    const r = request(app)[metodo](`/payments/anual/${rota}`).set('Authorization', `Bearer ${signToken(U1)}`);
    return corpo ? r.send(corpo) : r;
  };
  /** A mesma chamada, do mesmo ponto de partida, com a chave desligada e ligada. */
  async function dosDoisJeitos(cenarioDoCaso: () => void, metodo: 'get' | 'post', rota: string, corpo?: object) {
    const saidas: Array<{ status: number; texto: string }> = [];
    for (const chave of [undefined, '1']) {
      preparar();
      if (chave) process.env.UPSELL_ANUAL_PIX_LIGADO = chave; else delete process.env.UPSELL_ANUAL_PIX_LIGADO;
      cenarioDoCaso();
      const r = await chamar(metodo, rota, corpo);
      saidas.push({ status: r.status, texto: r.text });
    }
    return saidas as [{ status: number; texto: string }, { status: number; texto: string }];
  }

  it.each<[string, () => void, string]>([
    ['elegível', () => { h.subs = [assinatura()]; }, '"elegivel":true'],
    ['já é anual', () => { h.subs = [assinatura({ items: { data: [itemPlano(PRICE_ANUAL, 'year', 56_400)] } })]; }, '"elegivel":false'],
    ['PRO', () => { h.subs = [assinatura({ items: { data: [itemPlano('price_1TKNtbCkkgzQ4IHeCr0mYSXn', 'month', 2_700)] } })]; }, 'sem_economia'],
    ['assina no cartão, com o cartão desligado', () => { h.subs = [assinatura()]; delete process.env.UPSELL_ANUAL_LIGADO; }, '"motivo":"desligado"'],
    ['sem assinatura e fora da lista do Pix', () => { process.env.UPSELL_ANUAL_PIX_SO_EMAILS = 'outra@teste.com'; }, '"motivo":"sem_assinatura_cartao"'],
  ])('GET /anual/oferta: %s', async (_n, monta, contem) => {
    const [desligada, ligada] = await dosDoisJeitos(monta, 'get', 'oferta');
    expect(ligada).toEqual(desligada);
    expect(ligada.status).toBe(200);
    expect(ligada.texto).toContain(contem);
    for (const campo of ['meio', 'mensalidadeViva', 'mensalidadeEncerrada', 'precisaCpf']) expect(ligada.texto).not.toContain(campo);
  });
  it('contraprova: sem assinatura e na lista, quem responde é o Pix', async () => {
    const [desligada, ligada] = await dosDoisJeitos(() => {}, 'get', 'oferta');
    expect(JSON.parse(desligada.texto)).toEqual({ elegivel: false, motivo: 'sem_assinatura_cartao' });
    expect(JSON.parse(ligada.texto)).toMatchObject({ elegivel: true, meio: 'pix', mensalidadeViva: true });
  });
  it.each<[string, () => void, object, number]>([
    ['troca cobrada', () => { h.subs = [assinatura()]; }, { valorVisto: 520, tentativa: 'tentativa-1', prorataEm: AGORA / 1000 }, 200],
    ['corpo incompleto', () => { h.subs = [assinatura()]; }, {}, 400],
    ['sem assinatura no cartão', () => {}, { valorVisto: 520, tentativa: 'tentativa-1', prorataEm: AGORA / 1000 }, 409],
  ])('POST /anual/aceitar: %s', async (_n, monta, corpo, status) => {
    const [desligada, ligada] = await dosDoisJeitos(monta, 'post', 'aceitar', corpo);
    expect(ligada).toEqual(desligada);
    expect(ligada.status).toBe(status);
    expect(ligada.texto).not.toMatch(/meio|mensalidade(Viva|Encerrada)/);
    expect(asaas.chamadas).toEqual([]);
  });
});

describe('links de acesso do Pix', () => {
  const NOVO = 'novo@teste.com';
  const mensal = { id: 'pay_mes', value: 67, externalReference: 'SD-VIP-9', customer: 'cus_9', dueDate: '2026-12-28' };
  const ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const linkDoEmail = () => String((vi.mocked(sendPixAutomaticoAcessoEmail).mock.calls[0]?.[0] as any)?.acessoUrl);
  const linkDoWhats = () => /https:\/\/\S+/.exec(vi.mocked(sendHuman).mock.calls.map((c) => String(c[1])).join(' '))?.[0] ?? '';
  const adesao = async (email: string) => {
    troca('asaas_pix_assinaturas', contrato({ id: 'ct9', user_id: null, email, contract_id: 'SD-VIP-9', status: 'pendente', ultimo_pagamento_em: null, ultimo_pagamento_id: '' }));
    troca('sales');
    banco.poe('system_state', { key: 'pix_auto_atrib:SD-VIP-9', value: { nome: 'Cliente Novo', whatsapp: '34988887777' } });
    await processarWebhookAsaas({ id: 'ev_l', event: 'PAYMENT_CONFIRMED', payment: mensal } as never);
  };
  const avulso = async () => {
    banco.poe('system_state', { key: `pix_avulso:${ID}`, value: { id: ID, email: NOVO, nome: 'Cliente Novo', whatsapp: '34988887777', status: 'pendente', valor: 67, qr_id: 'qr9' } });
    banco.poe('system_state', { key: 'pix_avulso_qr:qr9', value: { id: ID } });
    await processarWebhookAsaas({ id: 'ev_a', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_av', value: 67, pixQrCodeId: 'qr9', customer: 'cus_9' } } as never);
  };
  const SENHA = /^https:\/\/solardoc\.app\/auth\?mode=redefinir&token=[0-9a-f]{64}$/;
  const NEXT_SENHA = `&next=${encodeURIComponent(`/oferta-anual?depois=${encodeURIComponent('/empresa?reset=ok')}`)}`;

  it('chave desligada: definir senha e entrar iguais aos de sempre', async () => {
    await adesao(NOVO);
    expect(linkDoEmail()).toMatch(SENHA);
    expect(linkDoWhats()).toMatch(SENHA);
    vi.mocked(sendHuman).mockClear();
    preparar();
    await adesao(EMAIL);
    expect(linkDoWhats()).toBe('https://solardoc.app/auth');
  });
  it('chave ligada: o mesmo link, com o next da oferta no fim', async () => {
    process.env.UPSELL_ANUAL_PIX_LIGADO = '1';
    await adesao(NOVO);
    for (const link of [linkDoEmail(), linkDoWhats()]) {
      expect(link.endsWith(NEXT_SENHA)).toBe(true);
      expect(link.slice(0, -NEXT_SENHA.length)).toMatch(SENHA);
    }
    vi.mocked(sendHuman).mockClear();
    preparar();
    await adesao(EMAIL);
    expect(linkDoWhats()).toBe(`https://solardoc.app/auth?next=${encodeURIComponent('/oferta-anual?depois=%2Fauth')}`);
  });
  it('Pix por código: desligada igual a hoje, ligada com o next', async () => {
    await avulso();
    expect(linkDoEmail()).toMatch(SENHA);
    vi.mocked(sendPixAutomaticoAcessoEmail).mockClear();
    preparar();
    process.env.UPSELL_ANUAL_PIX_LIGADO = '1';
    await avulso();
    expect(linkDoEmail().endsWith(NEXT_SENHA)).toBe(true);
  });
});

describe('painel da Loja', () => {
  const daLoja = { ...cobranca(), id: 'l1', produto: 'offgrid', valor: 97, status: 'pago', criado_em: iso(AGORA - 2 * HORA) };
  it('o plano anual não entra na conta, nas últimas nem no total', async () => {
    banco.poe('produto_cobrancas', cobranca({ status: 'pago' }), daLoja);
    const r = await resumoLojaPix('7d', AGORA) as any;
    expect(r.total).toEqual({ geradas: 1, pagas: 1, valor_pago: 97 });
    expect(r.ultimas).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain('plano-anual');
  });
  it('uma página inteira só de plano anual não encerra a leitura', async () => {
    banco.poe('produto_cobrancas', ...Array.from({ length: 1000 }, (_, i) => cobranca({ id: `a${i}` })), daLoja);
    expect((await resumoLojaPix('7d', AGORA) as any).total.geradas).toBe(1);
  });
});

describe('quem lê `sales` com a linha do anual por Pix no banco', () => {
  /** A linha de verdade, gravada pela liberação. */
  async function pagarAnual() {
    troca('produto_cobrancas', cobranca());
    pagar();
    const r = await confirmarPagamentoAnual({ cobrancaId: C1, paymentId: 'pay_a1', valor: pagamento().value, pagoEm: iso(AGORA), pixTransaction: 'tx_1', origem: 'webhook' });
    vi.mocked(sendWhatsApp).mockClear();
    return r;
  }
  beforeEach(async () => {
    banco.projeta = true; // como o PostgREST: coluna que o select não pediu não vem
    await pagarAnual();
    expect(vendasDoAnual()).toHaveLength(1);
    vi.setSystemTime(AGORA + HORA);
  });
  const nova = (o: Record<string, unknown> = {}) => ({
    id: 'cs_1', checkout_session_id: 'cs_1', email: EMAIL, nome: 'Cliente Teste', plano: 'ilimitado', produto: 'VIP', valor: 67, utm_source: 'FB', utm_medium: 'paid',
    meta_skip_motivo: null, meta_response_ok: false, meta_attempts: 0, card_passed_at: iso(AGORA + HORA), created_at: iso(AGORA + HORA), ...o,
  });

  it('nem a liberação nem a repescagem mandam Purchase do anual', async () => {
    expect(await reDrivePendingPurchases()).toEqual({ tried: 0, ok: 0 });
    expect(sendMetaEvent).not.toHaveBeenCalled();
  });
  it('contraprova: a repescagem manda a venda comum que falhou', async () => {
    banco.poe('sales', nova({ email: 'outro@teste.com' }));
    expect((await reDrivePendingPurchases()).tried).toBe(1);
    expect(sendMetaEvent).toHaveBeenCalledTimes(1);
  });
  it('o anual não faz uma compra comum virar "duplicada" no Meta', async () => {
    troca('sales', ...vendasDoAnual(), nova());
    await sendPurchaseForSale('cs_1');
    expect(sendMetaEvent).toHaveBeenCalledTimes(1);
    expect(banco.linhas('sales').find((v) => v.id === 'cs_1')!.meta_skip_motivo).toBeNull();
  });
  it('não conta como compra anterior: sem "cobrança dobrada"', async () => {
    troca('sales', ...vendasDoAnual(), nova({ subscription_id: 'sub_1' }));
    expect(await historicoDoCliente({
      email: EMAIL, checkoutSessionIdAtual: 'cs_1', subscriptionIdAtual: 'sub_1', vendaEm: iso(AGORA + HORA), assinaturaViva: async () => true,
    })).toMatchObject({ tipo: 'novo', comprasAnteriores: 0, assinaturaAtiva: false });
  });
  it('painel de anúncios: soma os R$ 564 na receita e não conta venda nova', async () => {
    process.env.META_SYSTEM_USER_TOKEN = 'ensaio';
    troca('sales', ...vendasDoAnual(), nova());
    let corpo: any = null;
    const res = { json: (b: unknown) => { corpo = b; }, status: () => res } as any;
    await getMetaAds({ query: {} } as never, res);
    expect(corpo.faturamento.vendas).toBe(1);
    expect(corpo.faturamento.solardoc).toMatchObject({ hoje: 1, receitaHoje: 631 });
    expect(corpo.mapaOrigem.totalVendas).toBe(1);
  });
  it('aviso de venda pela prospecção: o anual fica calado', async () => {
    Object.assign(vendasDoAnual()[0]!, { utm_source: 'prospeccao' });
    vi.setSystemTime(AGORA + 60_000);
    await rodarAvisosProspeccao();
    expect(textos(sendWhatsApp)).toEqual([]);
  });
  it('sync diário com assinatura no cartão: o produto e o valor do anual por Pix não são carimbados', async () => {
    process.env.STRIPE_PRICE_VIP_ANUAL = PRICE_ANUAL;
    h.subs = [assinatura()];
    banco.poe('sales', nova({ produto: 'VIP PROMO', valor: 49 }));
    await syncStripePlans();
    expect(vendasDoAnual()[0]).toMatchObject({ produto: 'VIP ANUAL (upsell Pix)', valor: 564 });
    expect(banco.linhas('sales').find((v) => v.id === 'cs_1')).toMatchObject({ produto: 'VIP', valor: 67 });
  });
  it('sync diário sem cartão: o prazo do anual segura o plano', async () => {
    await syncStripePlans();
    expect(banco.linhas('users')[0]).toMatchObject({ plano: 'ilimitado', billing_status: 'active' });
  });
});
