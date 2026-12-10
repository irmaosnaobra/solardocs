import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// Rota /webhook/hotmart-gabarito: autenticação, produto de fora e gravação, sobre o banco em memória.
// Tudo que o roteador /webhook importa para outras rotas (agentes, Z-API) é falso: aqui só vale a rota nova.

vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('../utils/supabaseGerador', async () => ({ supabaseGerador: (await import('./_bancoFalso')).supabase }));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('../services/agents/whatsapp/whatsappAgentService', () => ({
  handleIncomingWhatsApp: vi.fn(), ehGatilhoSolarDoc: () => false, vendedoraJaAtende: async () => false,
}));
vi.mock('../services/agents/sdr/sdrAgentService', () => ({ tryClaimMessage: async () => true }));
vi.mock('../services/agents/sdr/sdrGroupAgent', () => ({ handleGroupMessage: vi.fn() }));
vi.mock('../services/agents/whatsapp/biaInboundService', () => ({
  handleBiaInbound: vi.fn(), ehLeadRecuperacao: async () => false, marcarTakeoverBia: vi.fn(),
}));
vi.mock('../services/io/recepcaoIo', () => ({ recepcaoJaAtende: async () => false }));
vi.mock('../services/agents/whatsapp/pixSolicitado', () => ({ acharEmail: () => null, temComprovantePendente: async () => false }));
vi.mock('../services/agents/whatsapp/comprovanteHandoff', () => ({ HANDOFF_CEDE_MIN: 5, temHandoffComprovante: async () => false }));
vi.mock('../services/io/encaminharMidiaConsultor', () => ({ encaminharMidiaAoConsultor: vi.fn() }));
vi.mock('../utils/mediaProcessor', () => ({ transcribeAudio: vi.fn(), downloadImageAsAnthropicSource: vi.fn() }));
vi.mock('../services/agents/zapiClient', () => ({ sendWhatsApp: vi.fn() }));
vi.mock('../controllers/limpaproController', () => ({ kiwifyWebhook: vi.fn() }));
vi.mock('../routes/ioEletroposto', () => ({ EQUIPE: [] }));
vi.mock('../services/agentes5040/entrada', () => ({ assumirNaEntrada: vi.fn() }));

import router from '../routes/webhook';
import { banco, supabase as bancoSupabase } from './_bancoFalso';

const app = express();
app.use('/webhook', express.text({ type: '*/*' }));   // como no app.ts
app.use('/webhook', router);

const CHAVE = 'chave-de-teste-do-gabarito';
const SCK = 'FB|Camp|111|Conj|222|AD8|333|Feed';
const corpo = (over: { event?: string; produto?: number } = {}) => JSON.stringify({
  event: over.event ?? 'PURCHASE_APPROVED',
  hottok: 'HT',
  data: {
    product: { id: over.produto ?? 9201524 },
    buyer: { email: 'a@b.com', name: 'Fulano' },
    purchase: { transaction: 'HP42', price: { value: 37 }, origin: { sck: SCK }, order_bump: { is_order_bump: false } },
  },
});
const postar = (b: string, q = `?k=${CHAVE}`, headers: Record<string, string> = {}) =>
  request(app).post(`/webhook/hotmart-gabarito${q}`).set('content-type', 'application/json').set(headers).send(b);

// Grava cada consulta feita (tabela, método, argumentos), para provar quais filtros o update levou.
type Chamada = { tabela: string; metodos: Array<[string, unknown[]]> };
const consultas: Chamada[] = [];
const doEventos = () => consultas.filter((c) => c.tabela === 'limpapro_events');
const updates = () => doEventos().filter((c) => c.metodos.some(([m]) => m === 'update'));

beforeEach(() => {
  banco.reset();
  consultas.length = 0;
  const original = (bancoSupabase as any).from.bind(bancoSupabase);
  vi.spyOn(bancoSupabase as any, 'from').mockImplementation(((tabela: string) => {
    const reg: Chamada = { tabela, metodos: [] };
    consultas.push(reg);
    const q = original(tabela);
    const proxy: any = new Proxy(q, {
      get(alvo, prop) {
        const v = Reflect.get(alvo, prop, alvo);
        if (typeof v !== 'function') return v;
        if (prop === 'then') return v.bind(alvo);
        return (...args: unknown[]) => {
          reg.metodos.push([String(prop), args]);
          const r = v.apply(alvo, args);
          return r === alvo ? proxy : r;
        };
      },
    });
    return proxy;
  }) as any);
  process.env.GABARITO_HOTMART_WEBHOOK_KEY = CHAVE;
  process.env.AVISO_VENDA_GABARITO_DESLIGADO = '1';   // o aviso tem teste próprio (hotmartGabaritoAviso.test.ts)
  delete process.env.HOTMART_HOTTOK;
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.GABARITO_HOTMART_WEBHOOK_KEY;
  delete process.env.AVISO_VENDA_GABARITO_DESLIGADO;
  delete process.env.HOTMART_HOTTOK;
});

describe('POST /webhook/hotmart-gabarito', () => {
  it('sem ?k responde 401 e não grava nada', async () => {
    const r = await postar(corpo(), '');
    expect(r.status).toBe(401);
    expect(banco.escritas).toHaveLength(0);
  });

  it('chave errada responde 401', async () => {
    expect((await postar(corpo(), '?k=errada')).status).toBe(401);
    expect(banco.escritas).toHaveLength(0);
  });

  it('sem a variável de ambiente responde 503', async () => {
    delete process.env.GABARITO_HOTMART_WEBHOOK_KEY;
    const r = await postar(corpo());
    expect(r.status).toBe(503);
    expect(banco.escritas).toHaveLength(0);
  });

  it('com HOTMART_HOTTOK definido exige o header certo', async () => {
    process.env.HOTMART_HOTTOK = 'hottok-certo';
    expect((await postar(corpo())).status).toBe(401);
    expect((await postar(corpo(), undefined, { 'x-hotmart-hottok': 'outro' })).status).toBe(401);
    expect((await postar(corpo(), undefined, { 'x-hotmart-hottok': 'hottok-certo' })).status).toBe(200);
  });

  it('produto de fora responde 200 ignorado e não grava', async () => {
    const r = await postar(corpo({ produto: 555 }));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ignorado: true });
    expect(banco.escritas).toHaveLength(0);
  });

  it('produto 9999999 continua ignorado e não grava', async () => {
    const r = await postar(corpo({ produto: 9999999 }));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ignorado: true });
    expect(banco.escritas).toHaveLength(0);
  });

  it('bump novo aprovado (9203725) grava como purchase_bump, sem comprador', async () => {
    const r = await postar(corpo({ produto: 9203725 }));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    const linha = banco.linhas('limpapro_events')[0]!;
    expect(linha).toMatchObject({ order_id: 'HP42', event_type: 'purchase_bump', product_name: 'Simulador do Tá Caro (Hotmart)', status: 'paid', buyer_email: null, buyer_name: null, utm_content: 'AD8|333' });
    expect(JSON.stringify(banco.escritas)).not.toContain('a@b.com');
  });

  it('venda do Gabarito grava a linha sem comprador e o debug sem dados pessoais', async () => {
    const r = await postar(corpo());
    expect(r.status).toBe(200);
    const linha = banco.linhas('limpapro_events')[0]!;
    expect(linha).toMatchObject({ order_id: 'HP42', event_type: 'purchase', status: 'paid', amount_cents: 3700, buyer_email: null, buyer_name: null, utm_content: 'AD8|333' });
    const tudo = JSON.stringify(banco.escritas);
    expect(tudo).not.toContain('a@b.com');
    expect(tudo).not.toContain('Fulano');
    expect(tudo).not.toContain(CHAVE);
    expect(banco.linhas('webhook_debug')).toHaveLength(1);
    expect(banco.linhas('webhook_debug')[0]!.payload.type).toBeUndefined();
  });

  it('WAITING depois de APPROVED não rebaixa: nenhum update e nenhuma leitura antes de escrever', async () => {
    await postar(corpo());
    consultas.length = 0;
    const r = await postar(corpo({ event: 'PURCHASE_DELAYED' }));
    expect(r.status).toBe(200);
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('paid');
    expect(updates()).toHaveLength(0);
    expect(doEventos().some((c) => c.metodos.some(([m]) => m === 'select'))).toBe(false);
    const insert = doEventos().find((c) => c.metodos.some(([m]) => m === 'upsert'))!;
    expect(insert.metodos).toContainEqual(['upsert', [expect.objectContaining({ status: 'waiting_payment' }), { onConflict: 'order_id', ignoreDuplicates: true }]]);
  });

  it('APPROVED depois de REFUNDED não volta a paid; o update de paid leva o filtro de status', async () => {
    await postar(corpo());
    const semSck = JSON.parse(corpo({ event: 'PURCHASE_REFUNDED' }));
    delete semSck.data.purchase.origin;
    await postar(JSON.stringify(semSck));
    expect(banco.linhas('limpapro_events')[0]).toMatchObject({ status: 'refunded', utm_content: 'AD8|333' });
    consultas.length = 0;
    await postar(corpo());   // APPROVED reenviado
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('refunded');
    const ups = updates();
    expect(ups).toHaveLength(2);   // a transição para paid (não pegou) e o refresh de paid para paid (também não pegou)
    expect(ups[0]!.metodos).toContainEqual(['or', ['status.is.null,status.in.(waiting_payment,canceled)']]);
    const up = ups[1];
    expect(up!.metodos).toContainEqual(['or', ['status.is.null,status.in.(waiting_payment,canceled,paid)']]);
    expect(up!.metodos).toContainEqual(['eq', ['order_id', 'HP42']]);
  });

  it('reentrega do mesmo APPROVED não duplica a linha', async () => {
    await postar(corpo());
    await postar(corpo());
    expect(banco.linhas('limpapro_events')).toHaveLength(1);
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('paid');
  });

  it('CANCELED só atualiza de waiting_payment; CHARGEBACK atualiza de qualquer status', async () => {
    await postar(corpo());
    await postar(corpo({ event: 'PURCHASE_CANCELED' }));
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('paid');
    await postar(corpo({ event: 'PURCHASE_CHARGEBACK' }));
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('chargeback');
    banco.reset();
    await postar(corpo({ event: 'PURCHASE_DELAYED' }));
    await postar(corpo({ event: 'PURCHASE_CANCELED' }));
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('canceled');
  });

  it('erro do Supabase no insert ou no update responde 500', async () => {
    banco.falhas['limpapro_events.upsert'] = { erro: { message: 'banco fora' }, uma: true };
    expect((await postar(corpo())).status).toBe(500);
    banco.reset();
    await postar(corpo({ event: 'PURCHASE_DELAYED' }));   // linha já existe em waiting_payment: o APPROVED passa pelo update
    banco.falhas['limpapro_events.update'] = { erro: { message: 'banco fora' }, uma: true };
    expect((await postar(corpo())).status).toBe(500);
  });

  it('evento que não é de compra vai só para o debug', async () => {
    const r = await postar(corpo({ event: 'PURCHASE_OUT_OF_SHOPPING_CART' }));
    expect(r.status).toBe(200);
    expect(banco.linhas('limpapro_events')).toHaveLength(0);
    expect(banco.linhas('webhook_debug')).toHaveLength(1);
  });
});
