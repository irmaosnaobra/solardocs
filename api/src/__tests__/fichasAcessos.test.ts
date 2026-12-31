import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { banco, consultaFalsa, reiniciar, hotmart, FRONT, INGLES, LEITURA, type OpcoesHotmart } from './_fichasBancoFalso';

// GET /admin/fichas/acessos: quem comprou, quem já entrou no app e o que fez lá. A função do app é um fetch falso.

const h = vi.hoisted(() => ({ logado: true, admin: true }));

vi.mock('../middleware/auth', () => ({
  authMiddleware: (_q: unknown, r: { status: (n: number) => { json: (o: unknown) => void } }, n: () => void) => (h.logado ? n() : r.status(401).json({ error: 'sem login' })),
}));
vi.mock('../middleware/adminAuth', () => ({
  adminMiddleware: (_q: unknown, r: { status: (n: number) => { json: (o: unknown) => void } }, n: () => void) => (h.admin ? n() : r.status(403).json({ error: 'sem admin' })),
}));
vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', () => ({ supabase: { from: (t: 'fichas_hotmart_eventos' | 'fichas_funil_eventos') => consultaFalsa(t) } }));
vi.mock('../utils/supabaseGerador', () => ({ supabaseGerador: { from: () => consultaFalsa('fichas_funil_eventos') } }));

import adminRouter from '../routes/admin';
import { logger } from '../utils/logger';
import { limparCacheFichas } from '../services/fichas/fichasPainel';
import { lerAcessosFichas } from '../services/fichas/fichasAcessos';

const app = express();
app.use('/admin', adminRouter);

const AGORA = new Date('2026-12-15T18:00:00.000Z');
const HOJE = (hora: string) => `2026-12-15T${hora}:00.000Z`;
const ANTES = (hora: string) => `2026-12-10T${hora}:00.000Z`;
const SEGREDO = 'segredo-de-teste-dos-acessos-com-32-carac';
const MARCA_A = 'marca-da-pessoa-aaaaaaaa';
const MARCA_B = 'marca-da-pessoa-bbbbbbbb';

type Acesso = { transacao: string; contaCriadaEm?: string | null; ultimoUsoEm?: string | null; ofertasVistas?: { oferta: string; vistaEm: string }[] };
const registro = (a: Acesso) => ({
  transacao: a.transacao, emailEstado: 'enviado', emailEm: ANTES('10:00'),
  contaCriadaEm: a.contaCriadaEm ?? null, ultimoUsoEm: a.ultimoUsoEm ?? null, ofertasVistas: a.ofertasVistas ?? [],
});
let chamada: ReturnType<typeof vi.fn>;
function funcaoDoApp(...acessos: Acesso[]) {
  chamada = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ geradoEm: AGORA.toISOString(), compras: acessos.map(registro) }) }));
  vi.stubGlobal('fetch', chamada);
}
const compra = (transacao: string, comprador: string | null, quando: string, extra: OpcoesHotmart = {}) =>
  hotmart({ transacao, comprador, quando, ...extra });
const primeiroAcesso = (quando: string, eventoId: string, produtoId: string | null = '9173465') =>
  hotmart({ evento: 'CLUB_FIRST_ACCESS', transacao: null, comprador: null, quando, eventoId, produtoId });

beforeEach(() => {
  reiniciar(); limparCacheFichas(); vi.clearAllMocks();
  h.logado = true; h.admin = true;
  vi.stubEnv('FICHAS_ACESSOS_URL', 'https://app.exemplo/functions/v1/fichas-acessos');
  vi.stubEnv('FICHAS_ACESSOS_SEGREDO', SEGREDO);
  funcaoDoApp();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('rota GET /admin/fichas/acessos', () => {
  const rota = '/admin/fichas/acessos';

  it('sem login 401, sem admin 403, e a função do app nem é chamada', async () => {
    h.logado = false; h.admin = false;
    expect((await request(app).get(rota)).status).toBe(401);
    h.logado = true;
    expect((await request(app).get(rota)).status).toBe(403);
    expect(chamada).not.toHaveBeenCalled();
  });

  it('com admin responde 200, sem cache, no período padrão, e chama a função por POST com o segredo', async () => {
    const r = await request(app).get(rota);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).toMatchObject({ periodo: '7dias', disponivel: true, linhas: [] });
    expect(chamada).toHaveBeenCalledWith('https://app.exemplo/functions/v1/fichas-acessos', expect.objectContaining({
      method: 'POST', redirect: 'error', headers: { 'x-fichas-segredo': SEGREDO }, signal: expect.any(AbortSignal),
    }));
    expect((await request(app).get(`${rota}?period=maximo`)).body.periodo).toBe('maximo');
  });

  it('banco de vendas fora: 500 genérico', async () => {
    banco.erro = true;
    const r = await request(app).get(`${rota}?period=maximo`);
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ error: 'fichas_indisponivel' });
    expect(logger.error).toHaveBeenCalledWith('admin-fichas', expect.stringContaining('/admin/fichas/acessos'), expect.anything());
  });
});

describe('função do app indisponível: nunca se diz que não entrou', () => {
  beforeEach(() => { banco.hotmart = [compra('T1', MARCA_A, HOJE('10:00')), primeiroAcesso(HOJE('11:00'), 'club-1')]; });

  const conferir = async () => {
    const r = await lerAcessosFichas('hoje', AGORA);
    expect(r.disponivel).toBe(false);
    expect(r.linhas).toEqual([]);
    expect(r.totais).toEqual({
      compradores: 1, entraram: null, pctEntraram: null, naoEntraram: null, semRegistro: null, viramOferta: null, compraramUpsell: null,
    });
    expect(r.primeirosAcessosHotmart).toBe(1);
    expect(JSON.stringify(r)).not.toContain('nao_entrou');
  };

  it.each(['FICHAS_ACESSOS_URL', 'FICHAS_ACESSOS_SEGREDO'])('sem %s não há chamada', async (nome) => {
    vi.stubEnv(nome, '');
    await conferir();
    expect(chamada).not.toHaveBeenCalled();
  });

  it('erro de rede ou tempo esgotado, e o segredo não vai para o log', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException(`tempo esgotado ${SEGREDO}`, 'TimeoutError'); }));
    await conferir();
    expect(logger.warn).toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(SEGREDO);
  });

  it.each([401, 500, 503])('resposta %i', async (status) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status, json: async () => ({ erro: 'x' }) })));
    await conferir();
  });

  it('resposta 200 sem a lista de compras', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ outra: 'coisa' }) })));
    await conferir();
  });
});

describe('uma linha por comprador', () => {
  it('entrou, não entrou e sem registro, com os totais', async () => {
    banco.hotmart = [
      compra('T1', MARCA_A, HOJE('10:00')), compra('T1B', MARCA_A, HOJE('10:00'), { produto: INGLES, bump: true, pai: 'T1', eur: 3.9 }),
      compra('T2', MARCA_B, HOJE('11:00')),
      compra('T3', 'marca-c', HOJE('12:00')),
    ];
    funcaoDoApp(
      { transacao: 'T1', contaCriadaEm: HOJE('10:30'), ultimoUsoEm: HOJE('17:00'), ofertasVistas: [{ oferta: 'testes', vistaEm: HOJE('10:35') }] },
      { transacao: 'T2' },
    );
    const r = await lerAcessosFichas('hoje', AGORA);
    expect(r.totais).toEqual({ compradores: 3, entraram: 1, pctEntraram: 0.5, naoEntraram: 1, semRegistro: 1, viramOferta: 1, compraramUpsell: 0 });
    expect(r.linhas.map((l) => [l.id, l.estado])).toEqual([['T3', 'sem_registro'], ['T2', 'nao_entrou'], ['T1', 'entrou']]);
    expect(r.linhas[2]).toEqual({
      id: 'T1', quando: HOJE('10:00'), compras: [{ rotulo: 'Produto Front', produto: FRONT }, { rotulo: 'OB 1', produto: INGLES }], eur: 11.8,
      estado: 'entrou', contaCriadaEm: HOJE('10:30'), minutosAteConta: 30, ultimoUsoEm: HOJE('17:00'),
      ofertasVistas: [{ oferta: 'testes', vistaEm: HOJE('10:35') }], upsells: [],
    });
    expect(JSON.stringify(r)).not.toContain('marca-');
  });

  it('convite e compra nova da mesma pessoa: uma linha, conta antiga, e a compra nova conta como upsell', async () => {
    banco.hotmart = [
      compra('VELHA', MARCA_A, ANTES('10:00')),
      compra('NOVA', MARCA_A, HOJE('10:00'), { produto: LEITURA, eur: 14.9 }),
    ];
    // O convite é da compra velha; a nova ainda não está na resposta.
    funcaoDoApp({ transacao: 'VELHA', contaCriadaEm: ANTES('12:00'), ultimoUsoEm: HOJE('09:00') });
    const r = await lerAcessosFichas('hoje', AGORA);
    expect(r.totais).toMatchObject({ compradores: 1, entraram: 1, naoEntraram: 0, semRegistro: 0, compraramUpsell: 1 });
    expect(r.linhas[0]).toMatchObject({
      id: 'NOVA', estado: 'entrou', eur: 14.9, contaCriadaEm: ANTES('12:00'), minutosAteConta: 120,
      compras: [{ rotulo: 'US 1', produto: LEITURA }],
      upsells: [{ rotulo: 'US 1', produto: LEITURA, quando: HOJE('10:00'), eur: 14.9 }],
    });
  });

  it('bump do mesmo pedido que chega depois da conta não é upsell', async () => {
    banco.hotmart = [
      compra('P', MARCA_A, HOJE('10:00')),
      compra('P-BUMP', MARCA_A, HOJE('10:05'), { produto: INGLES, bump: true, pai: 'P' }),
    ];
    funcaoDoApp({ transacao: 'P', contaCriadaEm: HOJE('10:02') });
    const r = await lerAcessosFichas('hoje', AGORA);
    expect(r.totais.compraramUpsell).toBe(0);
  });

  it('compra depois da conta conta como upsell mesmo sem compra paga anterior, sem tempo até à conta', async () => {
    banco.hotmart = [compra('T1', MARCA_A, HOJE('10:00'))];
    funcaoDoApp({ transacao: 'T1', contaCriadaEm: HOJE('09:00') });
    const r = await lerAcessosFichas('hoje', AGORA);
    expect(r.linhas[0]).toMatchObject({ estado: 'entrou', minutosAteConta: null, upsells: [{ quando: HOJE('10:00') }] });
    expect(r.totais.compraramUpsell).toBe(1);
  });

  it('depois da conta, a compra reembolsada não é upsell, nem com a anterior reembolsada', async () => {
    banco.hotmart = [
      compra('V', MARCA_A, ANTES('10:00')), compra('V', MARCA_A, ANTES('20:00'), { evento: 'PURCHASE_REFUNDED' }),
      compra('N', MARCA_A, HOJE('10:00'), { produto: LEITURA }),
      compra('X', MARCA_A, HOJE('11:00'), { produto: INGLES }), compra('X', MARCA_A, HOJE('12:00'), { evento: 'PURCHASE_REFUNDED', produto: INGLES }),
    ];
    funcaoDoApp({ transacao: 'V', contaCriadaEm: ANTES('12:00') });
    const r = await lerAcessosFichas('hoje', AGORA);
    expect(r.linhas[0].upsells.map((u) => u.produto)).toEqual([LEITURA]);
  });

  it('o reembolso que chega com o nome novo do produto cai na mesma venda', async () => {
    const velho = 'Fichas na Mão · Premium', novo = 'Fichas na Mão · Premium (1709 fichas em PDF A4)';
    banco.hotmart = [
      compra('P', MARCA_A, HOJE('10:00'), { produto: velho, produtoId: '9173543' }),
      compra('P', MARCA_A, HOJE('11:00'), { evento: 'PURCHASE_REFUNDED', produto: novo, produtoId: '9173543' }),
    ];
    funcaoDoApp({ transacao: 'P' });
    expect((await lerAcessosFichas('hoje', AGORA)).linhas).toEqual([]);
  });

  it('venda de teste do Testes sem Stress continua fora', async () => {
    const produto = 'Testes sem Stress · revisões e minitestes';
    banco.hotmart = [
      compra('T', MARCA_A, HOJE('10:00'), { produto, produtoId: '9173877', eventoId: 'TESTE-1' }),
      compra('R', MARCA_B, HOJE('11:00'), { produto, produtoId: '9173877' }),
    ];
    funcaoDoApp({ transacao: 'R' }, { transacao: 'T' });
    expect((await lerAcessosFichas('hoje', AGORA)).linhas).toHaveLength(1);
  });

  it('upsell só conta se a compra foi até ao fim do período escolhido', async () => {
    banco.hotmart = [compra('T1', MARCA_A, ANTES('10:00')), compra('T2', MARCA_A, HOJE('10:00'), { produto: LEITURA })];
    funcaoDoApp({ transacao: 'T1', contaCriadaEm: ANTES('10:00') });
    const DIA_10 = new Date('2026-12-10T18:00:00.000Z');
    const la = await lerAcessosFichas('hoje', DIA_10);
    expect(la.linhas[0].upsells).toEqual([]);
    expect(la.totais.compraramUpsell).toBe(0);
    expect((await lerAcessosFichas('maximo', AGORA)).totais.compraramUpsell).toBe(1);
  });

  it('reembolsado, pedido de reembolso e não pago não são compradores; fora do período também não', async () => {
    banco.hotmart = [
      compra('R', MARCA_A, HOJE('10:00')), compra('R', MARCA_A, HOJE('11:00'), { evento: 'PURCHASE_REFUNDED' }),
      compra('PR', 'marca-p', HOJE('10:00')), compra('PR', 'marca-p', HOJE('11:00'), { evento: 'PURCHASE_PROTEST' }),
      compra('MB', 'marca-m', HOJE('10:00'), { evento: 'PURCHASE_BILLET_PRINTED' }),
      compra('ONTEM', MARCA_B, ANTES('10:00')),
    ];
    funcaoDoApp({ transacao: 'R', contaCriadaEm: HOJE('10:10') });
    const r = await lerAcessosFichas('hoje', AGORA);
    expect(r.totais).toMatchObject({ compradores: 0, entraram: 0, pctEntraram: null });
    expect(r.linhas).toEqual([]);
  });

  it('primeiros acessos na Hotmart: só a contagem do período, sem repetir o mesmo aviso nem ligar a pessoa', async () => {
    banco.hotmart = [
      compra('T1', MARCA_A, HOJE('10:00')),
      primeiroAcesso(HOJE('11:00'), 'club-1'), primeiroAcesso(HOJE('11:01'), 'club-1'), primeiroAcesso(HOJE('12:00'), 'club-2', '9214385'),
      primeiroAcesso(HOJE('14:00'), 'club-outro', '111'), primeiroAcesso(HOJE('14:01'), 'club-sem-id', null),
      primeiroAcesso(ANTES('12:00'), 'club-3'), primeiroAcesso(HOJE('13:00'), 'TESTE-club'),
    ];
    const r = await lerAcessosFichas('hoje', AGORA);
    expect(r.primeirosAcessosHotmart).toBe(2);
    expect(r.totais.compradores).toBe(1);
    expect(r.linhas).toHaveLength(1);
  });
});
