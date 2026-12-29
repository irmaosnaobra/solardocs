import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Express } from 'express';

// Onde o pacote pode cobrar duas vezes ou vender barato demais: mensalidade que segue depois do pacote, efeito que ficou pela
// metade, degrau recusado que volta pelo Pix, e conta suspensa que pagou.

const H = vi.hoisted(() => ({
  asaas: { criados: [] as any[], apagados: [] as string[], pagos: new Set<string>(), deleteFalha: false, juntar: null as any },
  cancelarCartao: vi.fn(),
}));

vi.mock('../utils/supabase', async () => ({ supabase: (await import('./helpers/dbFalso')).supabaseFalso }));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('../utils/mailer', () => ({ sendOpsAlert: vi.fn(async () => {}) }));
vi.mock('../middleware/auth', () => ({ authMiddleware: (req: any, _res: any, next: any) => { req.userId = String(req.headers['x-user'] || ''); next(); } }));
vi.mock('../services/asaas/asaasClient', () => ({
  asaasHabilitado: () => true,
  AsaasError: class extends Error { constructor(public status: number, m: string) { super(m); } },
  asaasFetch: async (path: string, init?: any) => (await import('./_pacoteBase')).asaasFalso(H.asaas)(path, init),
}));
vi.mock('../services/asaas/pixRecorrenteService', () => ({
  garantirClienteAsaas: vi.fn(async () => 'cus_teste'), criarAutorizacaoComFallback: vi.fn(),
  soDigitos: (v: unknown) => String(v ?? '').replace(/\D/g, ''),
}));
vi.mock('../services/produtos/adicionaisCartaoApp', async (original) => ({
  ...(await original<object>()), cancelarAdicionalCartao: (...a: unknown[]) => H.cancelarCartao(...a),
}));

import { db, semear } from './helpers/dbFalso';
import { CPF, DIA, app, assinante, cliente, estadoGravado, iso, ligar, ligarMensais, mensal, pacotePago, posse, zerar } from './_pacoteBase';
import { sendOpsAlert } from '../utils/mailer';
import { acessos } from '../services/produtos/acessos';
import { chaveAdicionaisDoPlano } from '../services/produtos/adicionaisPlanoPix';
import { refDaCobranca, tratarWebhookProduto } from '../services/produtos/produtoPix';
import { PRODUTO_ANUAL_PIX } from '../services/anualPixRegras';
import { contaSemPlano } from '../utils/contaSemPlano';

let a: Express;
const cobrancas = () => db.produto_cobrancas;
const vivas = () => cobrancas().filter((c) => c.status === 'pendente');
const nova = (over: Record<string, any> = {}) => assinante({ created_at: '2026-12-01T12:00:00Z', ...over });
const pix = (id: string, grau: string) => cliente(a, id).post('/pacote/pix', { grau, cpf: CPF });
const estado = async (id: string) => (await cliente(a, id).get('/pacote')).body;
const visto = (id: string) => cliente(a, id).post('/pacote/visto', { grau: 'up', origem: 'cadeado' });
const recusar = (id: string, grau: string) => cliente(a, id).post('/pacote/recusar', { grau, origem: 'cadeado' });
const alertas = () => vi.mocked(sendOpsAlert).mock.calls.map((c) => c[0]);
const avisar = (c: Record<string, any>) =>
  tratarWebhookProduto('PAYMENT_RECEIVED', { id: c.asaas_payment_id, value: Number(c.valor), externalReference: refDaCobranca(c.produto, c.id, c.user_id) });
const marcador = (c: Record<string, any>) => estadoGravado(`pacote_efeitos:${c.id}`);

beforeEach(async () => {
  zerar(); ligar(); ligarMensais();
  Object.assign(H.asaas, { criados: [], apagados: [], pagos: new Set<string>(), deleteFalha: false, juntar: null });
  H.cancelarCartao.mockReset().mockResolvedValue(true);
  vi.mocked(sendOpsAlert).mockReset().mockResolvedValue(undefined);
  a = await app();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('bump dentro do Pix do plano: vale o contrato, não a data da posse', () => {
  /** O débito atrasou: a posse do bump venceu, o plano ainda vale e o contrato segue cobrando os dois. */
  const comBump = (u: Record<string, any>, status: string, dono: 'user_id' | 'email' = 'user_id') => {
    mensal(u.id, 'offgrid', { obs: 'adicional:pix:offgrid', order_id: 'SDPLANO-1', expira_em: iso(Date.now() - DIA) });
    semear('asaas_pix_assinaturas', { contract_id: 'SDPLANO-1', user_id: null, email: 'outro@x.com', [dono]: u[dono === 'email' ? 'email' : 'id'], status, criado_em: iso(0) });
    semear('system_state', { key: chaveAdicionaisDoPlano('SDPLANO-1'), value: { itens: ['offgrid'], valor: 17 } });
  };

  it.each([['ativo', 'user_id'], ['inadimplente', 'user_id'], ['ativo', 'email']] as const)('contrato %s, achado por %s: sem oferta e sem cobrança', async (status, dono) => {
    const u = nova();
    comBump(u, status, dono);
    expect(await estado(u.id)).toMatchObject({ oferta: null, motivo: 'adicional_no_pix_do_plano' });
    expect((await pix(u.id, 'up')).body).toEqual({ error: 'sem_oferta', motivo: 'adicional_no_pix_do_plano' });
    expect(H.asaas.criados).toHaveLength(0);
  });

  it('contrato cancelado não trava a oferta', async () => {
    const u = nova();
    comBump(u, 'cancelado');
    expect((await estado(u.id)).oferta).toMatchObject({ preco: 97, soma: 305 });
  });

  it('pagou um código que já existia: libera e a operação é avisada do débito que continua', async () => {
    const u = nova();
    await pix(u.id, 'up');
    comBump(u, 'ativo');
    expect((await avisar(vivas()[0])).motivo).toBe('produto liberado');
    expect(alertas()).toEqual(['Pacote pago: não encerrei a renovação do adicional mensal']);
    expect(vi.mocked(sendOpsAlert).mock.calls[0][1]).toContain('offgrid no Pix do plano');
  });
});

describe('o que conta como próprio e como mensal', () => {
  const pedido = (u: Record<string, any>, over: Record<string, any>) =>
    semear('kit_pedidos', { order_id: `k-${Object.values(over).join('-')}`, user_id: u.id, email: u.email, status: 'paid', itens: ['kit'], criado_em: iso(0), ...over });

  it('Fecha Vendas dado pela assinatura: sai da falta sem virar compra (R$ 278, 97/77/57)', async () => {
    const u = nova();
    pedido(u, { segmento: 'assinatura', valor: 0 });
    const { oferta } = await estado(u.id);
    expect(oferta).toMatchObject({ preco: 97, soma: 278, faixa: 'padrao' });
    expect(oferta.falta.map((f: any) => f.id)).not.toContain('curso-fechamento');
    await visto(u.id);
    expect((await recusar(u.id, 'up')).body.proxima.preco).toBe(77);
    expect((await recusar(u.id, 'down1')).body.proxima.preco).toBe(57);
  });

  it('Fecha Vendas comprado, com ou sem a linha da assinatura: faixa própria', async () => {
    const u = nova();
    pedido(u, { segmento: 'solar', valor: 27 });
    pedido(u, { segmento: 'assinatura', valor: 0 });
    expect((await estado(u.id)).oferta).toMatchObject({ soma: 278, faixa: 'especial' });
  });

  it('mensal já cancelado, dentro do mês pago: falta, mas não aparece como pago por mês', async () => {
    const u = nova();
    mensal(u.id, 'offgrid', { obs: 'adicional:cartao:offgrid:cancelando' });
    mensal(u.id, 'inventario');
    const { oferta } = await estado(u.id);
    expect(oferta.soma).toBe(305);
    expect(oferta.falta.filter((f: any) => f.porMes).map((f: any) => f.id)).toEqual(['inventario']);
  });

  it('avulso para sempre com carimbo de mensal antigo: nada a encerrar, nenhum alerta', async () => {
    const u = nova();
    posse(u.id, 'offgrid', { obs: 'adicional:cartao:offgrid', order_id: 'pix:abc' });
    H.cancelarCartao.mockResolvedValue(false);
    await pix(u.id, 'up');
    await avisar(vivas()[0]);
    expect(H.cancelarCartao).not.toHaveBeenCalled();
    expect(alertas()).toEqual([]);
  });
});

describe('a função caiu depois de liberar e antes de encerrar o mensal', () => {
  async function caiu() {
    const u = nova();
    mensal(u.id, 'offgrid');
    await pix(u.id, 'up');
    const c = vivas()[0];
    Object.assign(c, { status: 'pago', pago_em: iso(Date.now()), liberado_em: iso(Date.now()) });
    return { u, c };
  }

  it('outro evento do webhook responde certo e não refaz: quem termina é a varredura (pacoteVarredura.test)', async () => {
    const { c } = await caiu();
    for (let i = 0; i < 3; i++) expect((await avisar(c)).motivo).toBe('produto ja liberado');
    expect(H.cancelarCartao).not.toHaveBeenCalled();
    expect(marcador(c)).toBeUndefined();
  });

  it('a consulta da tela também encerra, uma vez só', async () => {
    const { u, c } = await caiu();
    for (let i = 0; i < 3; i++) expect((await cliente(a, u.id).get(`/pix/${c.id}`)).body).toMatchObject({ status: 'pago', liberado: true });
    expect(H.cancelarCartao).toHaveBeenCalledTimes(1);
  });

  it('outra chamada fazendo: o webhook e a tela respondem normal; se ela morreu, a próxima consulta da tela refaz', async () => {
    const { u, c } = await caiu();
    semear('system_state', { key: `pacote_efeitos_vez:${c.id}:0`, value: { em: iso(Date.now()) } });
    expect(await avisar(c)).toEqual({ tratado: true, motivo: 'produto ja liberado' });
    expect((await cliente(a, u.id).get(`/pix/${c.id}`)).status).toBe(200);
    expect(H.cancelarCartao).not.toHaveBeenCalled();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 7 * 60_000 });
    await cliente(a, u.id).get(`/pix/${c.id}`);
    expect(H.cancelarCartao).toHaveBeenCalledTimes(1);
  });

  it('sem queda: o marcador já fica gravado na liberação e a reentrega não repete', async () => {
    const u = nova();
    mensal(u.id, 'offgrid');
    await pix(u.id, 'up');
    const c = vivas()[0];
    await avisar(c);
    expect(marcador(c)).toBeTruthy();
    await avisar(c);
    expect(H.cancelarCartao).toHaveBeenCalledTimes(1);
  });
});

describe('degrau recusado não volta pelo Pix', () => {
  async function comDown1() {
    const u = nova();
    await visto(u.id);
    await recusar(u.id, 'up');
    const r = await pix(u.id, 'down1');
    return { u, c: cobrancas().find((x) => x.id === r.body.cobrancaId)! };
  }

  it('recusar tira do Asaas o Pix pendente daquele degrau', async () => {
    const { u, c } = await comDown1();
    expect((await recusar(u.id, 'down1')).body.proxima).toMatchObject({ grau: 'down2' });
    expect(H.asaas.apagados).toEqual([c.asaas_payment_id]);
    expect(c.status).toBe('cancelado');
  });

  it('o DELETE falhou: a recusa vale e o código vivo nunca volta à tela', async () => {
    const { u, c } = await comDown1();
    H.asaas.deleteFalha = true;
    const r = await recusar(u.id, 'down1');
    expect([r.status, r.body.proxima.grau]).toEqual([200, 'down2']);
    expect(c.status).toBe('pendente');
    expect((await pix(u.id, 'down1')).body).toEqual({ error: 'degrau_encerrado' });
    const up = await pix(u.id, 'up');
    expect(up.body).toMatchObject({ grau: 'up', valor: 97 });
    expect(up.body.cobrancaId).not.toBe(c.id);
  });

  it('down gasto (passou dos 30 minutos) também não volta quando a pessoa pede o up', async () => {
    const { u } = await comDown1();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 31 * 60_000 });
    expect((await pix(u.id, 'up')).body).toMatchObject({ grau: 'up', valor: 97 });
  });

  it('recusou enquanto o Pix era criado: 409 e o código sai do ar', async () => {
    const u = nova();
    await visto(u.id);
    await recusar(u.id, 'up');
    let soltar = () => {};
    let chegou = () => {};
    const noAsaas = new Promise<void>((ok) => { chegou = ok; });
    H.asaas.juntar = { quantos: 1, soltar: () => chegou(), todos: new Promise<void>((ok) => { soltar = ok; }) };
    const pedido = pix(u.id, 'down1').then((r) => r);
    await noAsaas;
    await recusar(u.id, 'down1');
    soltar();
    const r = await pedido;
    expect([r.status, r.body]).toEqual([409, { error: 'degrau_encerrado' }]);
    expect(H.asaas.apagados).toEqual(['pay_1']);
    expect(vivas()).toHaveLength(0);
  });

  it('dois pendentes que o Asaas não apagou, os dois pagos: um alerta e o acesso liberado uma vez', async () => {
    const u = nova();
    mensal(u.id, 'offgrid');
    H.asaas.deleteFalha = true;
    await visto(u.id);
    await pix(u.id, 'up');
    await recusar(u.id, 'up');
    await pix(u.id, 'down1');
    expect(vivas().map((c) => Number(c.valor)).sort()).toEqual([77, 97]);
    for (const c of [...vivas()]) expect((await avisar(c)).motivo).toBe('produto liberado');
    for (const c of cobrancas()) expect((await avisar(c)).motivo).toBe('produto ja liberado');
    expect(alertas()).toEqual(['Pacote de ferramentas pago em dobro']);
    expect((await acessos(u.id)).produtos.size).toBe(5);
  });
});

describe('assinaturaAtiva: quem pagou está com a assinatura em dia?', () => {
  it.each([['active', true], ['suspended', false]])('conta %s: %s no estado e no status do Pix', async (billing_status, ativa) => {
    const u = nova({ billing_status });
    const c = pacotePago(u.id);
    expect(await estado(u.id)).toMatchObject({ jaTem: true, assinaturaAtiva: ativa });
    expect((await cliente(a, u.id).get(`/pix/${c.id}`)).body).toMatchObject({ liberado: true, assinaturaAtiva: ativa });
  });

  it('quem não comprou não recebe o campo no estado', async () => {
    expect(await estado(nova().id)).not.toHaveProperty('assinaturaAtiva');
  });
});

describe('encontro com o anual por Pix e com a entrada só pagando', () => {
  const anual = (userId: string, over: Record<string, any> = {}) => pacotePago(userId, { produto: PRODUTO_ANUAL_PIX, valor: 564, ...over });

  it('cobrança do anual na mesma tabela não é posse de ferramenta, não é "já comprou" e não segura o Pix do pacote', async () => {
    const u = nova();
    anual(u.id);
    anual(u.id, { liberado_em: null });
    expect((await acessos(u.id)).produtos.size).toBe(0);
    expect(await estado(u.id)).toMatchObject({ jaTem: false, motivo: null, oferta: { preco: 97 } });
    expect((await pix(u.id, 'up')).status).toBe(200);
  });

  it('pagou o anual e depois o pacote: nenhum alerta de pacote em dobro, e o QR do anual pendente segue intacto', async () => {
    const u = nova();
    anual(u.id);
    const pendente = anual(u.id, { status: 'pendente', liberado_em: null, pago_em: null });
    await visto(u.id);
    await pix(u.id, 'up');
    await avisar(vivas().find((c) => c.produto === 'pacote-ferramentas')!);
    expect(alertas()).toEqual([]);
    expect([pendente.status, H.asaas.apagados]).toEqual(['pendente', []]);
    expect((await acessos(u.id)).produtos.size).toBe(5);
  });

  it('as duas ferramentas que o anual por Pix concede (com prazo de 12 meses) saem da falta', async () => {
    const u = nova({ plano_expira_em: iso(Date.now() + 365 * DIA) });
    for (const p of ['precificacao', 'inventario']) posse(u.id, p, { expira_em: iso(Date.now() + 365 * DIA), obs: 'incluso no plano anual', order_id: 'c1' });
    expect((await estado(u.id)).oferta).toMatchObject({ soma: 171, faixa: 'especial' });
  });

  it('conta que nasceu sem documento (free, limite 0): sem oferta, nada congelado, nenhuma cobrança', async () => {
    const u = nova({ plano: 'free', limite_documentos: 0, billing_status: null });
    expect(contaSemPlano(u as any)).toBe(true);
    expect(await estado(u.id)).toEqual({ ligado: true, jaTem: false, oferta: null, motivo: 'nao_assinante', card: { mostrar: false } });
    for (const r of [await visto(u.id), await pix(u.id, 'up')]) expect([r.status, r.body]).toEqual([409, { error: 'sem_oferta', motivo: 'nao_assinante' }]);
    expect((await recusar(u.id, 'up')).body).toEqual({ error: 'degrau_nao_mostrado' });
    expect([db.system_state, cobrancas(), H.asaas.criados]).toEqual([[], [], []]);
  });
});
