import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { signToken } from '../utils/jwt';

// Criar e consultar o Pix de R$ 564, pelas rotas de verdade: nunca dois códigos pagáveis, nunca valor vindo do corpo.

vi.mock('stripe', async () => {
  const { FakeStripe } = await import('./_upsellAnualFake');
  return { default: FakeStripe, Stripe: FakeStripe };
});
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

import { banco } from './_bancoFalso';
import { h, zerar, assinatura } from './_upsellAnualFake';
import {
  AGORA, AsaasErrorFalso, C1, C2, CPF, DIA, EMAIL, U1, U2, asaas, cenario, cobranca, contrato, eu, iso, linha, pagar, relogio, semAmbiente, estado,
} from './_anualPixFake';
import paymentsRoutes from '../routes/payments';

const app = express();
app.use(express.json());
app.use('/payments', paymentsRoutes);
const comoU = (id = U1) => `Bearer ${signToken(id)}`;
const criar = (corpo: Record<string, unknown> = {}) => request(app).post('/payments/anual/pix').set('Authorization', comoU()).send(corpo);
const ver = (id = C1, quem = U1) => request(app).get(`/payments/anual/pix/${id}`).set('Authorization', comoU(quem));
const troca = (tabela: string, ...linhas: Record<string, any>[]) => { banco.tabelas[tabela] = []; banco.poe(tabela, ...linhas); };
const cobrancas = () => banco.linhas('produto_cobrancas');
const fora = new AsaasErrorFalso(503, 'fora');

beforeEach(() => {
  relogio();
  cenario();
  zerar();
  h.subs = [];
  h.customers = [];
  troca('produto_cobrancas');
  asaas.pagamentos.clear();
  process.env.UPSELL_ANUAL_PIX_LIGADO = '1';
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); semAmbiente(); });

/** Um Pix antigo já no banco e no Asaas. */
const comAntiga = (o: Record<string, any> = {}, noAsaas: Record<string, any> = {}) => {
  troca('produto_cobrancas', cobranca(o));
  asaas.pagamentos.set('pay_a1', { id: 'pay_a1', status: 'PENDING', value: 564, ...noAsaas });
};

describe('POST /payments/anual/pix', () => {
  it('sem login: 401', async () => {
    expect((await request(app).post('/payments/anual/pix').send({})).status).toBe(401);
    expect((await request(app).get(`/payments/anual/pix/${C1}`)).status).toBe(401);
  });
  it('cria: R$ 564 fixos, referência própria e a linha gravada; o valor do corpo é ignorado', async () => {
    const r = await criar({ valor: 1, value: 1, valorAnual: 1 });
    expect(r.status).toBe(200);
    const c = cobrancas()[0]!;
    expect(r.body).toEqual({ status: 'pendente', cobrancaId: c.id, valor: 564, qrPayload: '000201PIX-pay_1', qrImagemBase64: 'PNG64', expiraEm: '2026-12-30T02:59:59.000Z' });
    expect(asaas.corpos).toEqual([expect.objectContaining({ billingType: 'PIX', value: 564, customer: 'cus_1', dueDate: '2026-12-29', externalReference: `anual:${c.id}:${U1}` })]);
    expect(c).toMatchObject({ user_id: U1, produto: 'plano-anual', valor: 564, cpf: CPF, asaas_payment_id: 'pay_1', status: 'pendente' });
    expect(JSON.stringify(r.body)).not.toContain(CPF);
  });
  it('dois pedidos juntos: uma cobrança só; o segundo ouve "em andamento" ou recebe o mesmo código', async () => {
    const rs = await Promise.all([criar(), criar(), criar()]);
    expect(asaas.vezes('POST /payments')).toBe(1);
    expect(cobrancas()).toHaveLength(1);
    for (const r of rs) {
      if (r.status === 200) expect(r.body.cobrancaId).toBe(cobrancas()[0]!.id);
      else expect([r.status, r.body.error]).toEqual([409, 'em_andamento']);
    }
    expect((await criar()).body.cobrancaId).toBe(cobrancas()[0]!.id);
    expect(estado(`anual_pix_criando:${U1}`)).toBeUndefined();
  });
  it('trava recente segura; trava de execução que morreu é tomada', async () => {
    banco.poe('system_state', { key: `anual_pix_criando:${U1}`, value: { em: iso(AGORA - 170_000), token: 't' } });
    expect((await criar()).body).toEqual({ error: 'em_andamento' });
    troca('system_state', { key: `anual_pix_criando:${U1}`, value: { em: iso(AGORA - 181_000), token: 't' } });
    expect((await criar()).status).toBe(200);
  });
  it('código com mais de 15 min: devolve o MESMO, ainda que venha outro documento', async () => {
    comAntiga();
    const r = await criar({ cpfCnpj: '111.444.777-35' });
    expect(r.body).toMatchObject({ status: 'pendente', cobrancaId: C1 });
    expect(asaas.vezes('POST /payments')).toBe(0);
  });
  it.each([['perto de vencer', { expira_em: iso(AGORA + 5 * 60_000) }], ['vencido', { expira_em: iso(AGORA - DIA) }], ['marcado expirado', { status: 'expirado', expira_em: iso(AGORA - DIA) }]])(
    'código %s e não pago: apaga no Asaas ANTES de criar o outro', async (_n, o) => {
      comAntiga(o);
      const r = await criar();
      expect(r.status).toBe(200);
      expect(r.body.cobrancaId).not.toBe(C1);
      expect(linha().status).toBe('cancelado');
      expect(asaas.chamadas.indexOf('DELETE /payments/pay_a1')).toBeLessThan(asaas.chamadas.indexOf('POST /payments'));
      expect(asaas.chamadas).toContain('DELETE /payments/pay_a1');
    });
  it('o antigo já tinha sido pago: libera e responde pago, sem código novo', async () => {
    comAntiga({ expira_em: iso(AGORA - DIA) }, { status: 'RECEIVED' });
    const r = await criar();
    expect(r.body).toEqual({ status: 'pago', cobrancaId: C1, acessoAte: '2028-01-17' });
    expect(asaas.vezes('POST /payments')).toBe(0);
    expect(linha().liberado_em).toBeTruthy();
  });
  it('o antigo pago com valor menor: não libera e também não cobra de novo', async () => {
    comAntiga({ expira_em: iso(AGORA - DIA) }, { status: 'RECEIVED', value: 5 });
    expect((await criar()).status).toBe(503);
    expect(asaas.vezes('POST /payments')).toBe(0);
  });
  it.each(['GET /payments/pay_a1', 'DELETE /payments/pay_a1'])('o antigo não pôde ser conferido ou apagado (%s falha): 503 e nenhum código novo', async (inicio) => {
    comAntiga({ expira_em: iso(AGORA - DIA) });
    asaas.falhas = [{ inicio, erro: fora }];
    const r = await criar();
    expect([r.status, r.body]).toEqual([503, { error: 'pix_indisponivel' }]);
    expect(asaas.vezes('POST /payments')).toBe(0);
    expect(linha().status).toBe('pendente');
  });
  it('o antigo não existe mais no Asaas: segue e cria', async () => {
    comAntiga({ expira_em: iso(AGORA - DIA) });
    asaas.pagamentos.clear();
    expect((await criar()).status).toBe(200);
    expect(linha().status).toBe('cancelado');
  });
  it('a gravação falha: a cobrança é apagada e o código não aparece', async () => {
    banco.falhas['produto_cobrancas.insert'] = { erro: { message: 'banco fora' }, uma: true };
    const r = await criar();
    expect([r.status, r.body]).toEqual([503, { error: 'pix_indisponivel' }]);
    expect(asaas.pagamentos.get('pay_1').deleted).toBe(true);
  });
  it('sem o QR: a cobrança é apagada e responde 503', async () => {
    asaas.falhas = [{ inicio: 'GET /payments/pay_1/pixQrCode', erro: fora }];
    expect((await criar()).status).toBe(503);
    expect(asaas.pagamentos.get('pay_1').deleted).toBe(true);
    expect(cobrancas()).toHaveLength(0);
  });
  it('sem banco para travar: não cria', async () => {
    banco.falhas['system_state.insert'] = { erro: { message: 'banco fora' } };
    expect((await criar()).status).toBe(503);
    expect(asaas.chamadas).toEqual([]);
  });
  it('documento: pede quando a conta não tem, recusa o inválido, aceita CPF e CNPJ', async () => {
    troca('asaas_pix_assinaturas', contrato({ cpf_cnpj: null }));
    for (const corpo of [{}, { cpfCnpj: '123' }, { cpfCnpj: '111.111.111-11' }, { cpfCnpj: 52998224725 }, { cpfCnpj: { a: 1 } }]) {
      const r = await criar(corpo);
      expect([r.status, r.body]).toEqual([400, { error: 'documento_invalido' }]);
    }
    expect(asaas.vezes('POST /payments')).toBe(0);
    expect((await criar({ cpfCnpj: '11.222.333/0001-81' })).status).toBe(200);
    expect(cobrancas()[0]!.cpf).toBe('11222333000181');
  });
  it('o Asaas recusa o documento no cadastro: documento inválido, não "fora do ar"', async () => {
    asaas.falhas = [{ inicio: 'GET /customers', erro: new AsaasErrorFalso(400, 'cpf') }];
    expect((await criar()).body).toEqual({ error: 'documento_invalido' });
  });
  it('a regra mudou desde a oferta, ou a chave desligou: 409 com o motivo e nenhuma cobrança', async () => {
    h.customers = [{ id: 'cus_1', email: EMAIL }];
    h.subs = [assinatura({ status: 'past_due' })];
    expect((await criar()).body).toEqual({ error: 'nao_elegivel', motivo: 'assinatura_irregular' });
    delete process.env.UPSELL_ANUAL_PIX_LIGADO;
    const r = await criar();
    expect([r.status, r.body]).toEqual([409, { error: 'nao_elegivel', motivo: 'desligado' }]);
    expect(asaas.vezes('POST /payments')).toBe(0);
  });
  it('chave desligada: o código antigo fica como está, sem nenhuma chamada ao Asaas', async () => {
    delete process.env.UPSELL_ANUAL_PIX_LIGADO;
    comAntiga({ expira_em: iso(AGORA - DIA) });
    expect((await criar()).status).toBe(409);
    expect(asaas.chamadas).toEqual([]);
    expect(linha().status).toBe('pendente');
  });
  it('fora da lista de teste do Pix: a criação também fecha', async () => {
    process.env.UPSELL_ANUAL_PIX_SO_EMAILS = 'outro@teste.com';
    expect((await criar()).body).toEqual({ error: 'nao_elegivel', motivo: 'desligado' });
  });
});

describe('GET /payments/anual/pix/:id', () => {
  beforeEach(() => comAntiga());
  it('id de outra pessoa, inexistente, malformado ou de produto da loja: o mesmo 404', async () => {
    banco.poe('users', { id: U2, email: 'b@x.com' });
    banco.poe('produto_cobrancas', cobranca({ id: C2, produto: 'offgrid', asaas_payment_id: 'pay_loja' }));
    const rs = [await ver(C1, U2), await ver('cccccccc-cccc-4ccc-8ccc-cccccccccccc'), await ver('nada'), await ver(C2)];
    for (const r of rs) expect([r.status, r.body]).toEqual([404, { error: 'nao_encontrada' }]);
    expect(asaas.chamadas).toEqual([]);
  });
  it('pendente; e só uma consulta ao Asaas a cada 5 s', async () => {
    const r = await ver();
    expect(r.body).toEqual({ status: 'pendente', liberado: false, expiraEm: iso(AGORA + DIA) });
    await ver(); await ver();
    expect(asaas.vezes('GET /payments/pay_a1')).toBe(1);
    vi.setSystemTime(AGORA + 5_001);
    await ver();
    expect(asaas.vezes('GET /payments/pay_a1')).toBe(2);
  });
  it('pago sem webhook: a consulta libera e mostra o confirmado', async () => {
    pagar();
    const r = await ver();
    expect(r.body).toEqual({ status: 'pago', liberado: true, acessoAte: '2028-01-17', mensalidadeEncerrada: true });
    expect(eu().plano_expira_em).toBe('2028-01-17T15:00:00.000Z');
  });
  it('pago e a liberação falhou: "pago, liberando"; a consulta seguinte conclui', async () => {
    pagar();
    banco.falhas['users.update'] = { erro: { message: 'banco fora' }, uma: true };
    expect((await ver()).body).toEqual({ status: 'pago', liberado: false });
    vi.setSystemTime(AGORA + 6_000);
    expect((await ver()).body).toMatchObject({ status: 'pago', liberado: true });
  });
  it('Asaas fora: último status conhecido, nunca expirado, mesmo com o prazo vencido', async () => {
    troca('produto_cobrancas', cobranca({ expira_em: iso(AGORA - 1000) }));
    asaas.falhas = [{ inicio: 'GET /payments/pay_a1', erro: fora, uma: true }];
    expect((await ver()).body.status).toBe('pendente');
    vi.setSystemTime(AGORA + 6_000);
    expect((await ver()).body).toEqual({ status: 'expirado', liberado: false });
  });
  it('vencido no nosso relógio, mas pago: libera', async () => {
    troca('produto_cobrancas', cobranca({ status: 'expirado', expira_em: iso(AGORA - 1000) }));
    pagar();
    expect((await ver()).body).toMatchObject({ status: 'pago', liberado: true });
  });
  it('apagado no Asaas: cancelado. Devolvido: reembolsado', async () => {
    asaas.pagamentos.get('pay_a1').deleted = true;
    expect((await ver()).body).toEqual({ status: 'cancelado', liberado: false });
    troca('produto_cobrancas', cobranca({ status: 'reembolsado', liberado_em: iso(AGORA) }));
    expect((await ver()).body).toEqual({ status: 'reembolsado', liberado: false });
  });
  it('chave desligada com o Pix já gerado: a consulta continua e libera', async () => {
    delete process.env.UPSELL_ANUAL_PIX_LIGADO;
    pagar();
    expect((await ver()).body).toMatchObject({ status: 'pago', liberado: true });
  });
  it('banco fora: 503, não 404', async () => {
    banco.falhas['produto_cobrancas.select'] = { erro: { message: 'banco fora' } };
    expect((await ver()).status).toBe(503);
  });
});
