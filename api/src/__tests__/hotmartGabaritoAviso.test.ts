import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// Aviso curto de venda do Gabarito (Hotmart): só o produto principal, só na primeira passagem para paid,
// sem dado do comprador, sem mudar a resposta do webhook. Banco em memória; o envio de WhatsApp é falso.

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
import { sendWhatsApp } from '../services/agents/zapiClient';
import { telefonesDoAviso } from '../services/avisoVendaCurto';
import { textoAvisoGabarito } from '../services/avisoVendaGabarito';
import { banco } from './_bancoFalso';

const app = express();
app.use('/webhook', express.text({ type: '*/*' }));
app.use('/webhook', router);

const CHAVE = 'chave-de-teste-do-gabarito';
const TEXTO_1 = '💰 Venda do Gabarito Solar (Hotmart)\nValor: R$ 37,00\nHoje: 1 venda do Gabarito';

const corpo = (over: { event?: string; produto?: number; transacao?: string; valor?: number | null; bump?: boolean } = {}) => JSON.stringify({
  event: over.event ?? 'PURCHASE_APPROVED',
  hottok: 'HT',
  data: {
    product: { id: over.produto ?? 9201524 },
    buyer: { email: 'a@b.com', name: 'Fulano de Tal', checkout_phone: '5534999990000', phone: '34999990000' },
    purchase: {
      transaction: over.transacao ?? 'HP42',
      ...(over.valor === null ? {} : { price: { value: over.valor ?? 37 } }),
      origin: { sck: 'FB|Camp|111|Conj|222|AD8|333|Feed' },
      order_bump: { is_order_bump: over.bump === true },
    },
  },
});
const postar = (b: string) =>
  request(app).post(`/webhook/hotmart-gabarito?k=${CHAVE}`).set('content-type', 'application/json').send(b);

const enviar = vi.mocked(sendWhatsApp);
const textos = () => enviar.mock.calls.map((c) => c[1]);
const NUM_DESTINOS = () => telefonesDoAviso().length;
// O aviso sai depois da resposta: espera ele terminar (ou prova que nada saiu, dando uma folga ao envio).
const esperaAviso = () => vi.waitFor(() => expect(enviar).toHaveBeenCalledTimes(NUM_DESTINOS()));
const folga = () => new Promise((ok) => setTimeout(ok, 80));

beforeEach(() => {
  banco.reset();
  enviar.mockReset();
  enviar.mockResolvedValue(undefined as never);
  process.env.GABARITO_HOTMART_WEBHOOK_KEY = CHAVE;
  process.env.VENDA_AVISO_INTERVALO_MS = '0';
  delete process.env.VENDA_AVISO_PHONES;
  delete process.env.AVISO_VENDA_GABARITO_DESLIGADO;
  delete process.env.HOTMART_HOTTOK;
});
afterEach(() => {
  delete process.env.GABARITO_HOTMART_WEBHOOK_KEY;
  delete process.env.VENDA_AVISO_INTERVALO_MS;
  delete process.env.AVISO_VENDA_GABARITO_DESLIGADO;
});

describe('aviso de venda do Gabarito (Hotmart)', () => {
  it('avisa na primeira passagem para paid (linha nova já paid), com o texto curto, para os mesmos telefones do SolarDoc', async () => {
    const r = await postar(corpo());
    expect(r.status).toBe(200);
    await esperaAviso();
    expect(NUM_DESTINOS()).toBe(2);
    expect(enviar.mock.calls.map((c) => c[0])).toEqual(telefonesDoAviso());
    expect(textos()).toEqual([TEXTO_1, TEXTO_1]);
    expect(enviar.mock.calls.every((c) => c[2] === 'solardoc')).toBe(true);
  });

  it('avisa quando waiting_payment vira paid', async () => {
    await postar(corpo({ event: 'PURCHASE_DELAYED' }));
    await folga();
    expect(enviar).not.toHaveBeenCalled();
    await postar(corpo());
    await esperaAviso();
    expect(textos()[0]).toBe(TEXTO_1);
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('paid');
  });

  it('avisa quando canceled vira paid', async () => {
    await postar(corpo({ event: 'PURCHASE_DELAYED' }));
    await postar(corpo({ event: 'PURCHASE_CANCELED' }));
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('canceled');
    await postar(corpo());
    await esperaAviso();
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('paid');
  });

  it('avisa quando o status gravado é nulo e vira paid', async () => {
    banco.poe('limpapro_events', { order_id: 'HP42', event_type: 'purchase', product_name: 'Gabarito Solar (Hotmart)', status: null, created_at: new Date().toISOString() });
    await postar(corpo());
    await esperaAviso();
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('paid');
  });

  it('NÃO avisa no paid repetido (reentrega do mesmo APPROVED)', async () => {
    await postar(corpo());
    await esperaAviso();
    await postar(corpo());
    await postar(corpo());
    await folga();
    expect(enviar).toHaveBeenCalledTimes(NUM_DESTINOS());   // só o da primeira vez
  });

  it('dois APPROVED simultâneos geram um aviso só', async () => {
    const [a, b] = await Promise.all([postar(corpo()), postar(corpo())]);
    expect([a.status, b.status]).toEqual([200, 200]);
    await esperaAviso();
    await folga();
    expect(enviar).toHaveBeenCalledTimes(NUM_DESTINOS());
  });

  it('NÃO avisa quando um paid volta depois de reembolso ou chargeback', async () => {
    await postar(corpo());
    await esperaAviso();
    enviar.mockClear();
    await postar(corpo({ event: 'PURCHASE_REFUNDED' }));
    await postar(corpo());   // APPROVED reenviado: a linha continua refunded
    await folga();
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('refunded');
    expect(enviar).not.toHaveBeenCalled();
  });

  it('NÃO avisa em bump (9203725, 9202086) nem em compra do principal marcada como bump', async () => {
    await postar(corpo({ produto: 9203725, transacao: 'B1' }));
    await postar(corpo({ produto: 9202086, transacao: 'B2' }));
    await postar(corpo({ produto: 9201524, transacao: 'B3', bump: true }));
    await folga();
    expect(banco.linhas('limpapro_events').map((l) => l.status)).toEqual(['paid', 'paid', 'paid']);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('NÃO avisa em waiting_payment, refunded nem chargeback (linhas novas)', async () => {
    await postar(corpo({ event: 'PURCHASE_DELAYED', transacao: 'W1' }));
    await postar(corpo({ event: 'PURCHASE_BILLET_PRINTED', transacao: 'W2' }));
    await postar(corpo({ event: 'PURCHASE_REFUNDED', transacao: 'R1' }));
    await postar(corpo({ event: 'PURCHASE_CHARGEBACK', transacao: 'C1' }));
    await folga();
    expect(banco.linhas('limpapro_events')).toHaveLength(4);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('produto de fora e evento que não é de compra não avisam', async () => {
    await postar(corpo({ produto: 555 }));
    await postar(corpo({ event: 'PURCHASE_OUT_OF_SHOPPING_CART' }));
    await folga();
    expect(enviar).not.toHaveBeenCalled();
  });

  it('a contagem do dia soma só o principal pago hoje (bump, ontem e não pago ficam de fora)', async () => {
    const hoje = new Date().toISOString();
    const antes = new Date(Date.now() - 48 * 3600_000).toISOString();
    const base = { event_type: 'purchase', product_name: 'Gabarito Solar (Hotmart)', status: 'paid' };
    banco.poe('limpapro_events',
      { ...base, order_id: 'A', created_at: hoje },
      { ...base, order_id: 'B', created_at: hoje },
      { ...base, order_id: 'ONTEM', created_at: antes },
      { ...base, order_id: 'ESPERA', status: 'waiting_payment', created_at: hoje },
      { ...base, order_id: 'BUMP', event_type: 'purchase_bump', product_name: 'Copia e Cola (Hotmart)', created_at: hoje });
    await postar(corpo());
    await esperaAviso();
    expect(textos()[0]).toBe('💰 Venda do Gabarito Solar (Hotmart)\nValor: R$ 37,00\nHoje: 3 vendas do Gabarito');
  });

  it('se a contagem falhar, manda sem a linha "Hoje"', async () => {
    banco.falhas['limpapro_events.select'] = { erro: { message: 'banco fora' } };
    const r = await postar(corpo());
    expect(r.status).toBe(200);
    await esperaAviso();
    expect(textos()[0]).toBe('💰 Venda do Gabarito Solar (Hotmart)\nValor: R$ 37,00');
  });

  it('sem valor no payload, o aviso sai sem a linha "Valor"', async () => {
    await postar(corpo({ valor: null }));
    await esperaAviso();
    expect(textos()[0]).toBe('💰 Venda do Gabarito Solar (Hotmart)\nHoje: 1 venda do Gabarito');
  });

  it('falha no envio não muda a resposta 200 nem a gravação', async () => {
    enviar.mockRejectedValue(new Error('z-api fora'));
    const r = await postar(corpo());
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    await vi.waitFor(() => expect(enviar).toHaveBeenCalledTimes(NUM_DESTINOS()));   // tentou os dois, mesmo com o primeiro falhando
    expect(banco.linhas('limpapro_events')[0]).toMatchObject({ order_id: 'HP42', status: 'paid', amount_cents: 3700 });
  });

  it('o texto não leva nome, e-mail nem telefone do comprador (nem UTM)', async () => {
    await postar(corpo());
    await esperaAviso();
    const t = textos().join('\n');
    for (const proibido of ['Fulano', 'a@b.com', '5534999990000', '34999990000', 'AD8', 'FB|', 'Camp']) {
      expect(t).not.toContain(proibido);
    }
    expect(textoAvisoGabarito(3700, 1)).toBe(TEXTO_1);
  });

  it('AVISO_VENDA_GABARITO_DESLIGADO=1 desliga o envio, e a venda grava igual', async () => {
    process.env.AVISO_VENDA_GABARITO_DESLIGADO = '1';
    const r = await postar(corpo());
    expect(r.status).toBe(200);
    await folga();
    expect(enviar).not.toHaveBeenCalled();
    expect(banco.linhas('limpapro_events')[0]!.status).toBe('paid');
  });

  it('erro do banco na gravação responde 500 e não avisa', async () => {
    banco.falhas['limpapro_events.upsert'] = { erro: { message: 'banco fora' }, uma: true };
    expect((await postar(corpo())).status).toBe(500);
    await folga();
    expect(enviar).not.toHaveBeenCalled();
  });
});
