import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Comprovante no WhatsApp: R$ 564 só vale com o Asaas confirmando; R$ 67 e R$ 19 seguem como sempre.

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
vi.mock('../services/plugcashService', () => ({ processarEventoPlugcash: vi.fn(async () => ({ acao: 'ignorado' })) }));
vi.mock('../services/agentes5040/planilhaBonus', () => ({ tentarBonusPosPagamento: vi.fn(async () => {}) }));

vi.mock('../utils/ofertaCupom', () => ({ ofertaCupomAtiva: async () => null, bolhasOferta: () => [], resumoOfertaParaPrompt: () => '', LINK_ASSINATURA: '' }));
const ia = vi.hoisted(() => ({ criar: vi.fn(async () => ({ content: [{ type: 'text', text: 'resposta da IA' }] })) }));
vi.mock('../utils/anthropicClient', () => ({ novoAnthropic: () => ({ messages: { create: ia.criar } }) }));

import { banco } from './_bancoFalso';
import {
  AGORA, ATE, AsaasErrorFalso, C1, DIA, EMAIL, PRAZO, U1, asaas, cenario, cobranca, estado, eu, iso, linha, pagamento, pagar, relogio, semAmbiente, textos,
  usuario, vendasDoAnual,
} from './_anualPixFake';
import { aplicarComprovantePendente, aplicarPagamentoPix, chaveE2e } from '../services/agents/whatsapp/pixComprovanteService';
import { handleRecoveryReply } from '../services/agents/whatsapp/pixRecoveryAgentService';
import { guardarComprovantePendente } from '../services/agents/whatsapp/pixSolicitado';
import '../services/anualPixCobranca'; // o código a carrega sob demanda: aqui ela entra antes, fora do tempo do primeiro teste
import { interceptarComprovanteAnual, tratarWebhookAnualPix } from '../services/anualPixEntrada';
import { sendHuman, sendWhatsApp } from '../services/agents/zapiClient';
import { sendOpsAlert } from '../utils/mailer';
import { sendMetaEvent } from '../utils/metaPixel';

const confirmarAoCliente = vi.fn(async () => {});
const mandar = (valor: number, o: Record<string, any> = {}) => {
  const e2eKey = chaveE2e('e2e' in o ? o.e2e : asaas.e2e, valor);
  return aplicarPagamentoPix({
    user: usuario() as never, cleanPhone: '5534999990000', originInstance: 'solardoc', via: 'teste', confirmar: confirmarAoCliente, statusThiago: () => 'ok',
    pag: { valor, data: '2026-12-28', e2eKey, dedupKey: `pix_dedup:${valor}:${o.dedup ?? 1}`, txid: null, modo: o.modo ?? 'cheio' } as never,
  });
};
const troca = (tabela: string, ...linhas: Record<string, any>[]) => { banco.tabelas[tabela] = []; banco.poe(tabela, ...linhas); };
const doDono = () => textos(sendWhatsApp);
const aoCliente = () => vi.mocked(sendHuman).mock.calls.map((c) => c[1].join(' '));
const semCredito = () => {
  expect(eu().plano_expira_em).toBe(PRAZO);
  expect(estado(`pix_credito:${U1}`)).toBeUndefined();
  expect(banco.linhas('system_state').some((r) => String(r.key).startsWith('pix_dedup'))).toBe(false);
};

beforeEach(() => { relogio(); vi.clearAllMocks(); cenario(); process.env.UPSELL_ANUAL_PIX_LIGADO = '1'; });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); semAmbiente(); });

describe('R$ 564', () => {
  it('pago no Asaas: libera os 12 meses, responde uma bolha pela mesma linha e devolve duplicado', async () => {
    pagar();
    expect(await mandar(564)).toMatchObject({ resultado: 'duplicado', venc: null });
    expect(eu().plano_expira_em).toBe(ATE);
    expect(vendasDoAnual()).toHaveLength(1);
    expect(confirmarAoCliente).not.toHaveBeenCalled();
    expect(vi.mocked(sendHuman).mock.calls[0]).toEqual(['5534999990000', [expect.stringContaining('12 meses')], 'solardoc', { maxBolhas: 1 }]);
    expect(sendMetaEvent).not.toHaveBeenCalled();
  });
  it('comprovante antes, webhook depois, e o contrário: um anual só', async () => {
    pagar();
    await mandar(564);
    await tratarWebhookAnualPix('PAYMENT_RECEIVED', pagamento());
    await mandar(564);
    expect(eu().plano_expira_em).toBe(ATE);
    expect(vendasDoAnual()).toHaveLength(1);
    expect(doDono()).toEqual([]);
  });
  it('não pago: a imagem não libera; o dono é avisado uma vez, mesmo com dois envios', async () => {
    await mandar(564); await mandar(564);
    semCredito();
    expect(linha().liberado_em).toBeNull();
    expect(doDono()).toHaveLength(1);
    expect(aoCliente()).toEqual([expect.stringContaining('ainda não tenho a confirmação do banco')]);
  });
  it('Asaas fora: não credita e avisa', async () => {
    pagar();
    asaas.falhas = [{ inicio: 'GET /payments', erro: new AsaasErrorFalso(503, 'fora') }];
    expect((await mandar(564)).resultado).toBe('duplicado');
    semCredito();
    expect(doDono()).toHaveLength(1);
  });
  it('banco fora ao procurar a cobrança: também não vira mensalidade', async () => {
    banco.falhas['produto_cobrancas.select'] = { erro: { message: 'fora' } };
    expect((await mandar(564)).resultado).toBe('duplicado');
    semCredito();
    expect(doDono()).toHaveLength(1);
  });
  it('conta sem cobrança do anual (ou só com uma antiga): não credita e avisa', async () => {
    troca('produto_cobrancas');
    await mandar(564);
    semCredito();
    expect(doDono()[0]).toContain('não tem cobrança do anual');
    troca('produto_cobrancas', cobranca({ criado_em: iso(AGORA - 31 * DIA) }));
    pagar();
    await mandar(564, { e2e: 'E99999999202612281500abcdefghijk' });
    semCredito();
    expect(doDono()).toHaveLength(2);
  });
  it('já liberado e chega OUTRO Pix de R$ 564: avisa o dono, não soma', async () => {
    pagar();
    await mandar(564);
    await mandar(564, { e2e: 'E99999999202612281500abcdefghijk' });
    expect(eu().plano_expira_em).toBe(ATE);
    expect(doDono()).toHaveLength(1);
    expect(doDono()[0]).toContain(EMAIL);
  });
  it('a resposta ao cliente falha: segue tratado', async () => {
    vi.mocked(sendHuman).mockRejectedValueOnce(new Error('linha fora'));
    expect((await mandar(564)).resultado).toBe('duplicado');
    await mandar(564);
    expect(sendHuman).toHaveBeenCalledTimes(2); // a que falhou não conta como respondida
  });
  it('o mesmo comprovante duas vezes: uma resposta, com ou sem código legível', async () => {
    pagar();
    await mandar(564); await mandar(564);
    expect(aoCliente()).toHaveLength(1);
    await mandar(564, { e2e: null }); await mandar(564, { e2e: null });
    vi.setSystemTime(AGORA + DIA);
    await mandar(564, { e2e: null });
    expect(aoCliente()).toHaveLength(2);
  });
  it('dois Pix do mesmo telefone e dia, sem código: a chave do comprovante é a mesma, então sai uma resposta e um alerta (aceito)', async () => {
    await mandar(564, { e2e: null }); await mandar(564, { e2e: null });
    expect(aoCliente()).toHaveLength(1);
    expect(doDono()).toHaveLength(1);
  });
  it('já liberado e chega comprovante SEM código: "confirmado" ao cliente e um alerta de possível segundo Pix, uma vez', async () => {
    pagar();
    await tratarWebhookAnualPix('PAYMENT_RECEIVED', pagamento());
    await mandar(564, { e2e: null }); await mandar(564, { e2e: null });
    expect(aoCliente()).toEqual([expect.stringContaining('já confirmou o pagamento')]);
    expect(doDono()).toEqual([expect.stringContaining('SEGUNDO Pix')]);
    expect(eu().plano_expira_em).toBe(ATE);
  });
  it('quem já ouviu "confirmado" não ouve "conferindo" numa falha depois; outro comprovante ouve', async () => {
    pagar();
    await mandar(564);
    banco.falhas['produto_cobrancas.select'] = { erro: { message: 'fora' } };
    expect(await mandar(564)).toMatchObject({ resultado: 'duplicado', anual: true });
    expect(aoCliente()).toEqual([expect.stringContaining('já confirmou o pagamento')]);
    await mandar(564, { e2e: 'E99999999202612281500abcdefghijk' });
    expect(aoCliente()[1]).toContain('ainda não tenho a confirmação do banco');
  });
  it('o telefone do comprovante não aparece em log nem em chave quando o banco e o aviso falham', async () => {
    vi.mocked(sendWhatsApp).mockRejectedValueOnce(new Error('fora'));
    vi.mocked(sendOpsAlert).mockRejectedValueOnce(new Error('fora'));
    await mandar(564, { e2e: null, dedup: '5534999990000' });
    const log = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(log).toContain('AVISO NAO SAIU');
    expect(log).not.toContain('34999990000');
    expect(banco.linhas('system_state').some((r) => String(r.key).includes('34999990000'))).toBe(false);
  });
  it.each([['com código', {}, 1], ['sem código', { e2e: null }, 2]])('foto antes da confirmação e de novo depois, %s: "conferindo" e depois "confirmado", uma vez cada', async (_n, o, avisos) => {
    await mandar(564, o); await mandar(564, o);
    pagar();
    await tratarWebhookAnualPix('PAYMENT_RECEIVED', pagamento());
    await mandar(564, o);
    await tratarWebhookAnualPix('PAYMENT_CONFIRMED', pagamento());
    await mandar(564, o);
    expect(aoCliente()).toEqual([expect.stringContaining('ainda não tenho a confirmação do banco'), expect.stringContaining('já confirmou o pagamento')]);
    expect(doDono()).toHaveLength(avisos); // sem código, a foto depois de liberado também pode ser um segundo Pix
  });
  it('banco fora ao marcar a resposta: responde do mesmo jeito', async () => {
    pagar();
    await tratarWebhookAnualPix('PAYMENT_RECEIVED', pagamento());
    banco.falhas['system_state.insert'] = { erro: { message: 'fora' } };
    await mandar(564);
    expect(aoCliente()).toEqual([expect.stringContaining('12 meses')]);
  });
  it('liberado sem código do Pix: o comprovante conta como o pagamento que liberou, sem alerta', async () => {
    pagar();
    asaas.pagamentos.get('pay_a1').pixTransaction = null;
    await tratarWebhookAnualPix('PAYMENT_RECEIVED', pagamento({ pixTransaction: null }));
    expect(estado(`anual_pix_passos:${C1}`).e2eChave).toBeUndefined();
    await mandar(564, { e2e: 'E99999999202612281500abcdefghijk' });
    expect(aoCliente()).toEqual([expect.stringContaining('já confirmou o pagamento')]);
    expect(doDono()).toEqual([]);
  });
  it('evento sem a transação, mas o Asaas informa: o código é guardado e outro Pix alerta', async () => {
    pagar();
    await tratarWebhookAnualPix('PAYMENT_RECEIVED', pagamento({ pixTransaction: null }));
    expect(estado(`anual_pix_passos:${C1}`).e2eChave).toBe(chaveE2e(asaas.e2e, 564));
    await mandar(564, { e2e: 'E99999999202612281500abcdefghijk' });
    expect(aoCliente()).toEqual([expect.stringContaining('ainda não tenho a confirmação do banco')]);
    expect(doDono()).toHaveLength(1);
  });
});

describe('chave desligada', () => {
  beforeEach(() => { delete process.env.UPSELL_ANUAL_PIX_LIGADO; });
  it('conta sem cobrança do anual: R$ 564 segue o caminho antigo, sem texto nem aviso do anual', async () => {
    troca('produto_cobrancas');
    const r = await mandar(564);
    expect(r).toMatchObject({ resultado: 'liberou' });
    expect(r).not.toHaveProperty('anual');
    expect(eu().plano_expira_em).toBe('2027-02-17T15:00:00.000Z');
    expect(confirmarAoCliente).toHaveBeenCalledTimes(1);
    expect(sendHuman).not.toHaveBeenCalled();
    expect(doDono().some((t) => t.includes('Comprovante de R$ 564'))).toBe(false);
    expect(asaas.chamadas).toEqual([]);
  });
  it('banco fora ao ler as cobranças: devolve null, e o comprovante credita o mês como sempre', async () => {
    troca('produto_cobrancas');
    banco.falhas['produto_cobrancas.select'] = { erro: { message: 'fora' } };
    expect(await interceptarComprovanteAnual({
      user: { id: U1, email: EMAIL }, valor: 564, e2eKey: null, dedupKey: 'x', cleanPhone: '5534999990000', originInstance: 'solardoc',
    })).toBeNull();
    expect((await mandar(564)).resultado).toBe('liberou');
    expect(sendHuman).not.toHaveBeenCalled();
    expect(doDono().some((t) => t.includes('Comprovante de R$ 564'))).toBe(false);
  });
  it('conta com cobrança do anual paga: honra os 12 meses', async () => {
    pagar();
    expect(await mandar(564)).toMatchObject({ resultado: 'duplicado', anual: true });
    expect(eu().plano_expira_em).toBe(ATE);
  });
  it('conta com cobrança do anual sem pagamento: não credita mês', async () => {
    await mandar(564);
    semCredito();
    expect(doDono()).toHaveLength(1);
  });
});

describe('o e-mail chega depois do comprovante', () => {
  const TEL = '5534999990000';
  const guardar = (valor: number) => guardarComprovantePendente(TEL, {
    valor, dedupKey: `pix_dedup:${valor}:p`, e2eKey: chaveE2e(asaas.e2e, valor), txid: null, modo: 'cheio', data: '2026-12-28', passou: true, em: iso(AGORA - 60_000),
  } as never);
  it('R$ 564: uma resposta só, e quem chamou recebe a marca', async () => {
    pagar();
    await guardar(564);
    expect(await aplicarComprovantePendente(TEL, EMAIL, null)).toEqual({ tratado: true, venc: null, anual: true });
    expect(aoCliente()).toHaveLength(1);
  });
  it('R$ 564 na recuperação: a IA não responde por cima', async () => {
    pagar();
    await guardar(564);
    banco.poe('whatsapp_sessions', { id: 's1', phone: TEL, tipo: 'recovery', messages: [{ role: 'assistant', content: 'oi' }], nome: 'Cliente' });
    expect(await handleRecoveryReply(TEL, `meu e-mail é ${EMAIL}`, null)).toBe(true);
    expect(ia.criar).not.toHaveBeenCalled();
    expect(aoCliente()).toHaveLength(1);
  });
  it('outro valor já processado: continua sem marca e segue o fluxo normal', async () => {
    await mandar(67, { dedup: 'p' });
    await guardar(67);
    expect(await aplicarComprovantePendente(TEL, EMAIL, null)).toEqual({ tratado: false, venc: null });
  });
});

describe('os outros valores não mudam, mesmo com o Pix do anual aberto', () => {
  it('R$ 67: 1 mês', async () => {
    expect((await mandar(67)).resultado).toBe('liberou');
    expect(eu().plano_expira_em).toBe('2027-02-17T15:00:00.000Z');
    expect(asaas.chamadas).toEqual([]);
  });
  it('R$ 19 de entrada: 1 mês', async () => {
    expect((await mandar(19, { modo: 'entrada' })).resultado).toBe('liberou');
    expect(asaas.chamadas).toEqual([]);
  });
  it.each([563, 565, 563.99])('R$ %s: o caminho de sempre', async (valor) => {
    expect((await mandar(valor)).resultado).toBe('liberou');
    expect(linha(C1).liberado_em).toBeNull();
  });
});
