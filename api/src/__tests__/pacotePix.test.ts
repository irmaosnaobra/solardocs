import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Express } from 'express';

// O Pix do pacote pelas rotas reais: preço do servidor, um código vivo só, degrau encerrado não cobra, e o pagamento libera
// uma vez, sem erro devolvido ao Asaas.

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

import { db, falhas, semear } from './helpers/dbFalso';
import { CPF, CPF2, DIA, app, assinante, cliente, eventos, iso, ligar, ligarMensais, desligar, mensal, pacotePago, posse, zerar } from './_pacoteBase';
import { sendOpsAlert } from '../utils/mailer';
import { acessos } from '../services/produtos/acessos';
import { refDaCobranca, tratarWebhookProduto } from '../services/produtos/produtoPix';

let a: Express;
const cobrancas = () => db.produto_cobrancas;
const vivas = () => cobrancas().filter((c) => c.status === 'pendente');
const nova = (over: Record<string, any> = {}) => assinante({ created_at: '2026-12-01T12:00:00Z', ...over });
const pix = (id: string, grau: string, corpo: Record<string, unknown> = {}) => cliente(a, id).post('/pacote/pix', { grau, cpf: CPF, ...corpo });
const visto = (id: string) => cliente(a, id).post('/pacote/visto', { grau: 'up', origem: 'cadeado' });
const recusar = (id: string, grau: string) => cliente(a, id).post('/pacote/recusar', { grau, origem: 'cadeado' });
const alertas = () => vi.mocked(sendOpsAlert).mock.calls.map((c) => c[0]);

const avisar = (c: Record<string, any>, evento = 'PAYMENT_RECEIVED', over: Record<string, any> = {}) =>
  tratarWebhookProduto(evento, { id: c.asaas_payment_id, value: Number(c.valor), externalReference: refDaCobranca(c.produto, c.id, c.user_id), ...over });

beforeEach(async () => {
  zerar(); ligar(); ligarMensais();
  Object.assign(H.asaas, { criados: [], apagados: [], pagos: new Set<string>(), deleteFalha: false, juntar: null });
  H.cancelarCartao.mockReset().mockResolvedValue(true);
  vi.mocked(sendOpsAlert).mockReset().mockResolvedValue(undefined);
  a = await app();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('POST /produtos/pacote/pix: preço e degrau', () => {
  it('ignora preço, soma e produto do corpo: cobra o up do servidor e grava uma linha', async () => {
    const u = nova();
    const r = await pix(u.id, 'up', { valor: 1, preco: 1, soma: 9, produto: 'offgrid' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ grau: 'up', valor: 97, produto: 'pacote-ferramentas' });
    expect(Object.keys(r.body).sort()).toEqual(['cobrancaId', 'expiraEm', 'grau', 'produto', 'qrImagemBase64', 'qrPayload', 'valor']);
    expect(H.asaas.criados).toMatchObject([{ valor: 97, descricao: 'SolarDoc Pacote de ferramentas' }]);
    expect(cobrancas()).toMatchObject([{ user_id: u.id, produto: 'pacote-ferramentas', valor: 97, status: 'pendente' }]);
    expect(eventos('pix_gerado').map((e) => e.event_data)).toMatchObject([{ grau: 'up', preco: 97, soma: 305 }]);
  });

  it('grau e CPF inválidos dão 400; CPF salvo serve', async () => {
    const u = nova();
    for (const g of ['pacote', '', undefined, 'UP']) expect((await pix(u.id, g as any)).status).toBe(400);
    expect((await pix(u.id, 'up', { cpf: '123' })).status).toBe(400);
    expect((await pix(u.id, 'up', { cpf: undefined, usarCpfSalvo: true })).status).toBe(400);
    await pix(u.id, 'up');
    expect((await pix(u.id, 'up', { cpf: undefined, usarCpfSalvo: true })).status).toBe(200);
    expect(H.asaas.criados).toHaveLength(1);
  });

  it('down só cobra se foi mostrado, não recusado e dentro dos 30 minutos', async () => {
    const u = nova();
    expect((await pix(u.id, 'down2')).body).toEqual({ error: 'degrau_encerrado' });
    await visto(u.id);
    for (const g of ['down1', 'down2']) expect((await pix(u.id, g)).status).toBe(409);
    await recusar(u.id, 'up');
    expect((await pix(u.id, 'down1')).body).toMatchObject({ grau: 'down1', valor: 77 });
  });

  it('chamada direta com os dois downs recusados: 409, e o up segue a 97', async () => {
    const u = nova();
    await visto(u.id);
    for (const g of ['up', 'down1', 'down2']) await recusar(u.id, g);
    for (const g of ['down1', 'down2']) expect((await pix(u.id, g)).status).toBe(409);
    expect(H.asaas.criados).toHaveLength(0);
    expect((await pix(u.id, 'up')).body.valor).toBe(97);
  });

  it('down mostrado há mais de 30 minutos não gera cobrança', async () => {
    const u = nova();
    await visto(u.id);
    await recusar(u.id, 'up');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 31 * 60_000 });
    expect((await pix(u.id, 'down1')).status).toBe(409);
  });

  it('degrau pulado não existe', async () => {
    const u = nova();
    for (const p of ['offgrid', 'precificacao', 'curso-fechamento']) posse(u.id, p);
    await visto(u.id);
    await recusar(u.id, 'up');
    expect((await pix(u.id, 'down1')).status).toBe(409);
    expect((await pix(u.id, 'down2')).body.valor).toBe(17);
  });
});

describe('quem não pode comprar', () => {
  it('chave desligada ou fora da lista: 404 em tudo, e o estado diz ligado: false', async () => {
    const u = nova();
    for (const prep of [desligar, () => ligar('outra@x.com')]) {
      prep();
      expect((await cliente(a, u.id).get('/pacote')).body).toEqual({ ligado: false });
      expect([(await pix(u.id, 'up')).status, (await visto(u.id)).status, (await recusar(u.id, 'up')).status]).toEqual([404, 404, 404]);
    }
    expect([db.system_state, cobrancas()]).toEqual([[], []]);
  });

  it('sem assinatura paga, adicional no Pix do plano e falta pouco: 409 com o motivo', async () => {
    const trial = nova({ billing_status: 'trialing' });
    const bump = nova();
    mensal(bump.id, 'offgrid', { obs: 'adicional:pix:pacote', order_id: 'SDPLANO' });
    const pouco = nova();
    for (const p of ['offgrid', 'precificacao', 'inventario']) posse(pouco.id, p);
    for (const [u, motivo] of [[trial, 'nao_assinante'], [bump, 'adicional_no_pix_do_plano'], [pouco, 'falta_pouco']] as const) {
      const r = await pix(u.id, 'up');
      expect([r.status, r.body]).toEqual([409, { error: 'sem_oferta', motivo }]);
    }
    expect(H.asaas.criados).toHaveLength(0);
  });

  it('já comprou: jaTem, mesmo com a assinatura vencida; pago sem liberar: pagoAguardando', async () => {
    const u = nova({ billing_status: 'suspended' });
    pacotePago(u.id);
    const r = await pix(u.id, 'up');
    expect([r.status, r.body.jaTem]).toEqual([409, true]);
    const v = nova();
    pacotePago(v.id, { liberado_em: null });
    const r2 = await pix(v.id, 'up');
    expect([r2.status, r2.body.pagoAguardando]).toEqual([409, true]);
  });

  it('banco fora do ar: 503 e nenhuma cobrança', async () => {
    const u = nova();
    for (const t of ['produto_cobrancas', 'entitlements', 'system_state']) {
      falhas.tabelaInstavel.clear();
      falhas.tabelaInstavel.add(t);
      expect((await pix(u.id, 'up')).status).toBe(503);
    }
    expect(H.asaas.criados).toHaveLength(0);
  });

  it('POST /produtos/pix continua recusando o pacote com 400', async () => {
    const r = await cliente(a, nova().id).post('/pix', { produto: 'pacote-ferramentas', cpf: CPF });
    expect(r.status).toBe(400);
  });
});

describe('nunca dois códigos vivos', () => {
  it('reabrir devolve o mesmo código', async () => {
    const u = nova();
    const um = await pix(u.id, 'up');
    const dois = await pix(u.id, 'up');
    expect(dois.body.cobrancaId).toBe(um.body.cobrancaId);
    expect(H.asaas.criados).toHaveLength(1);
  });

  it('degrau mais barato: cria o novo e apaga o mais caro', async () => {
    const u = nova();
    await visto(u.id);
    const caro = await pix(u.id, 'up');
    await recusar(u.id, 'up');
    const barato = await pix(u.id, 'down1');
    expect(barato.body.valor).toBe(77);
    expect(vivas().map((c) => c.id)).toEqual([barato.body.cobrancaId]);
    expect(H.asaas.apagados).toEqual(['pay_1']);
    expect(cobrancas().find((c) => c.id === caro.body.cobrancaId)!.status).toBe('cancelado');
  });

  it('com um mais barato vivo, pedir o up devolve o barato (e diz de que degrau é), enquanto o degrau dele está aberto', async () => {
    const u = nova();
    await visto(u.id);
    await recusar(u.id, 'up');
    const barato = await pix(u.id, 'down1');
    for (const corpo of [{}, { cpf: CPF2 }]) {
      expect((await pix(u.id, 'up', corpo)).body).toMatchObject({ cobrancaId: barato.body.cobrancaId, valor: 77, grau: 'down1' });
    }
    expect(H.asaas.criados).toHaveLength(1);
  });

  it('outro CPF no mesmo preço: código novo, e o anterior sai do ar', async () => {
    const u = nova();
    await pix(u.id, 'up');
    const r = await pix(u.id, 'up', { cpf: CPF2 });
    expect(vivas().map((c) => c.id)).toEqual([r.body.cobrancaId]);
  });

  it('dois toques ao mesmo tempo: os dois recebem o MESMO código, e só ele fica vivo', async () => {
    const u = nova();
    let soltar = () => {};
    H.asaas.juntar = { quantos: 2, todos: new Promise<void>((ok) => { soltar = ok; }), soltar: () => soltar() };
    const [r1, r2] = await Promise.all([pix(u.id, 'up'), pix(u.id, 'up')]);
    expect(H.asaas.criados).toHaveLength(2);
    expect(r1.body.cobrancaId).toBe(r2.body.cobrancaId);
    expect(vivas().map((c) => c.id)).toEqual([r1.body.cobrancaId]);
  });

  it('o antigo já tinha sido pago: o novo sai do ar, o pago libera e a resposta é jaTem', async () => {
    const u = nova();
    await visto(u.id);
    await pix(u.id, 'up');
    H.asaas.pagos.add('pay_1');
    H.asaas.deleteFalha = true;
    const r = await pix(u.id, 'up', { cpf: CPF2 });
    expect([r.status, r.body.jaTem]).toEqual([409, true]);
    expect(vivas()).toHaveLength(0);
    expect(cobrancas().filter((c) => c.liberado_em)).toMatchObject([{ valor: 97 }]);
  });
});

describe('pagamento', () => {
  async function gerar(over: Record<string, any> = {}) {
    const u = nova(over);
    await pix(u.id, 'up');
    return { u, c: cobrancas().find((x) => x.user_id === u.id)! };
  }

  it('libera as 5 ferramentas; CONFIRMED depois de RECEIVED não repete nada', async () => {
    const { u, c } = await gerar();
    expect(await avisar(c)).toEqual({ tratado: true, motivo: 'produto liberado' });
    expect((await acessos(u.id)).produtos.size).toBe(5);
    expect(await avisar(c, 'PAYMENT_CONFIRMED')).toEqual({ tratado: true, motivo: 'produto ja liberado' });
    expect(eventos('pago').map((e) => e.event_data)).toMatchObject([{ grau: 'up', preco: 97, soma: 305 }]);
    expect(alertas()).toEqual([]);
    for (const t of ['entitlements', 'kit_pedidos', 'limpapro_membros', 'limpapro_entitlements', 'sales']) expect(db[t]).toHaveLength(0);
    expect(u).toMatchObject({ offgrid_desde: null, offgrid_credito: 0 });
  });

  it.each([
    ['assinatura vencida', { billing_status: 'suspended' }],
    ['conta sem e-mail', { email: '' }],
  ])('pago com %s: libera, não devolve erro ao Asaas e não repete', async (_n, depois) => {
    const { u, c } = await gerar();
    Object.assign(u, depois);
    await expect(avisar(c)).resolves.toEqual({ tratado: true, motivo: 'produto liberado' });
    expect(c.liberado_em).toBeTruthy();
    await expect(avisar(c)).resolves.toEqual({ tratado: true, motivo: 'produto ja liberado' });
  });

  it('chave desligada depois de gerar: o webhook libera e a tela consulta', async () => {
    const { u, c } = await gerar();
    desligar();
    H.asaas.pagos.add(c.asaas_payment_id);
    const r = await cliente(a, u.id).get(`/pix/${c.id}`);
    expect(r.body).toMatchObject({ status: 'pago', liberado: true, produto: 'pacote-ferramentas' });
    expect(r.body.proximo).toBeUndefined();
    expect((await acessos(u.id)).produtos.size).toBe(5);
  });

  it('Pix de um down recusado que o Asaas não apagou ainda paga e libera', async () => {
    const u = nova();
    await visto(u.id);
    await recusar(u.id, 'up');
    await pix(u.id, 'down1');
    H.asaas.deleteFalha = true;
    await recusar(u.id, 'down1');
    await avisar(vivas()[0]);
    expect((await acessos(u.id)).produtos.size).toBe(5);
    expect(eventos('pago')[0].event_data).toMatchObject({ grau: 'down1', preco: 77 });
  });

  it('valor menor que o cobrado não libera', async () => {
    const { u, c } = await gerar();
    expect((await avisar(c, 'PAYMENT_RECEIVED', { value: 17 })).tratado).toBe(false);
    expect((await acessos(u.id)).produtos.size).toBe(0);
  });

  it('pagamento em dobro: libera e avisa a operação', async () => {
    const { u, c } = await gerar();
    pacotePago(u.id);
    expect((await avisar(c)).motivo).toBe('produto liberado');
    expect(alertas()).toEqual(['Pacote de ferramentas pago em dobro']);
  });
});

describe('adicional mensal de quem comprou o pacote', () => {
  const contratoPix = (userId: string, item: string, status = 'ativo') => {
    semear('system_state', { key: `adicional_pix_u:${userId}:${item}`, value: { contract_id: `SDAD-${item}` } });
    semear('system_state', { key: `adicional_pix:SDAD-${item}`, value: { user_id: userId, item, status, authorization_id: `auth_${item}`, expira_em: iso(Date.now() + 3600_000) } });
  };
  const pagar = async (u: Record<string, any>) => { await pix(u.id, 'up'); return avisar(vivas().find((c) => c.user_id === u.id)!); };

  it('encerra a renovação no cartão e no Pix (inclusive código ainda não pago), sem alerta', async () => {
    const u = nova();
    mensal(u.id, 'offgrid');
    mensal(u.id, 'inventario', { obs: 'adicional:pix:inventario', order_id: 'SDAD-inventario' });
    contratoPix(u.id, 'inventario');
    contratoPix(u.id, 'curso-limpapro', 'pendente');
    expect((await pagar(u)).motivo).toBe('produto liberado');
    expect(H.cancelarCartao.mock.calls.map((c) => c[1])).toEqual([{ userId: u.id, item: 'offgrid' }]);
    expect(H.asaas.apagados.sort()).toEqual(['auth_curso-limpapro', 'auth_inventario']);
    expect(alertas()).toEqual([]);
  });

  it('quem já cancelou não é cancelado de novo', async () => {
    const u = nova();
    mensal(u.id, 'offgrid', { obs: 'adicional:cartao:offgrid:cancelando' });
    contratoPix(u.id, 'inventario', 'cancelado');
    await pagar(u);
    expect(H.cancelarCartao).not.toHaveBeenCalled();
    expect([H.asaas.apagados, alertas()]).toEqual([[], []]);
  });

  it.each([
    ['a Stripe recusa', () => H.cancelarCartao.mockRejectedValue(new Error('stripe fora'))],
    ['não acha o que cancelar', () => H.cancelarCartao.mockResolvedValue(false)],
    ['a leitura das posses falha', () => { falhas.tabelaInstavel.add('entitlements'); }],
    ['nem o alerta sai', () => { H.cancelarCartao.mockRejectedValue(new Error('x')); vi.mocked(sendOpsAlert).mockRejectedValue(new Error('resend')); }],
  ])('%s: o pacote é liberado do mesmo jeito e a operação é avisada', async (_n, quebrar) => {
    const u = nova();
    mensal(u.id, 'offgrid');
    await pix(u.id, 'up');
    quebrar();
    const c = vivas()[0];
    await expect(avisar(c)).resolves.toEqual({ tratado: true, motivo: 'produto liberado' });
    expect(c.liberado_em).toBeTruthy();
    expect(alertas()).toEqual(['Pacote pago: não encerrei a renovação do adicional mensal']);
  });
});

describe('próximo produto depois do Pix avulso', () => {
  const comprarAvulso = async (u: Record<string, any>) => {
    const r = await cliente(a, u.id).post('/pix', { produto: 'inventario', cpf: CPF });
    H.asaas.pagos.add(cobrancas().find((c) => c.id === r.body.cobrancaId)!.asaas_payment_id);
    return (await cliente(a, u.id).get(`/pix/${r.body.cobrancaId}`)).body;
  };

  it('assinante com a chave valendo não recebe sugestão; não assinante e chave desligada recebem como hoje', async () => {
    expect((await comprarAvulso(nova())).proximo).toBeUndefined();
    expect((await comprarAvulso(nova({ plano: 'free' }))).proximo).toMatchObject({ produto: 'offgrid' });
    desligar();
    expect((await comprarAvulso(nova())).proximo).toMatchObject({ produto: 'offgrid', preco: 97 });
  });
});
