import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { banco, consultaFalsa, reiniciar } from './_fichasBancoFalso';
import { limparCacheFichas } from '../services/fichas/fichasPainel';
import { limparCachePublico } from '../services/fichas/fichasPublico';

// As rotas do Fichas na Mão moram no router do admin (montadas em /fichas), atrás do auth e do admin que ele já aplica.

const h = vi.hoisted(() => ({ logado: false, admin: false }));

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

const app = express();
app.use(express.json());
app.use('/admin', adminRouter);

const ROTAS = ['/admin/fichas/resumo', '/admin/fichas/funil', '/admin/fichas/vendas'];

beforeEach(() => { reiniciar(); limparCacheFichas(); limparCachePublico(); });

describe('rotas do Fichas na Mão no admin', () => {
  it.each(ROTAS)('%s sem login volta 401 e sem admin volta 403', async (rota) => {
    h.logado = false; h.admin = false;
    expect((await request(app).get(rota)).status).toBe(401);
    h.logado = true;
    expect((await request(app).get(rota)).status).toBe(403);
  });

  it.each(ROTAS)('%s com login e admin responde 200, sem cache e no período padrão', async (rota) => {
    h.logado = true; h.admin = true;
    const r = await request(app).get(rota);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.periodo).toBe('7dias');
    expect(r.body.truncado).toBe(false);
  });

  it('período inválido vira 7dias e o aceito passa', async () => {
    h.logado = true; h.admin = true;
    expect((await request(app).get('/admin/fichas/resumo?period=semana-que-vem')).body.periodo).toBe('7dias');
    expect((await request(app).get('/admin/fichas/resumo?period=maximo')).body.periodo).toBe('maximo');
    expect((await request(app).get('/admin/fichas/funil?period=hoje')).body.periodo).toBe('hoje');
  });

  it('vendas: limite padrão 100, teto 300 e lixo volta ao padrão', async () => {
    h.logado = true; h.admin = true;
    expect((await request(app).get('/admin/fichas/vendas')).body.limite).toBe(100);
    expect((await request(app).get('/admin/fichas/vendas?limite=9999')).body.limite).toBe(300);
    expect((await request(app).get('/admin/fichas/vendas?limite=25')).body.limite).toBe(25);
    expect((await request(app).get('/admin/fichas/vendas?limite=abc')).body.limite).toBe(100);
    expect((await request(app).get('/admin/fichas/vendas?limite=0')).body.limite).toBe(100);
  });

  it('erro do banco volta 500 com a mensagem, sem derrubar a API', async () => {
    h.logado = true; h.admin = true;
    banco.erro = true;
    const r = await request(app).get('/admin/fichas/resumo?period=maximo');
    expect(r.status).toBe(500);
    // o cliente recebe só uma mensagem genérica; o detalhe vai para o log
    expect(r.body).toEqual({ error: 'fichas_indisponivel' });
    expect(JSON.stringify(r.body)).not.toMatch(/banco fora/);
    expect(logger.error).toHaveBeenCalledWith('admin-fichas', expect.stringContaining('/admin/fichas/resumo'), expect.objectContaining({ message: 'banco fora' }));
  });

  it('as rotas só leem: POST não existe', async () => {
    h.logado = true; h.admin = true;
    expect((await request(app).post('/admin/fichas/resumo')).status).toBe(404);
  });
});

describe('GET /admin/fichas/publico (Meta)', () => {
  const rota = '/admin/fichas/publico';

  it('sem login 401, sem admin 403', async () => {
    h.logado = false; h.admin = false;
    expect((await request(app).get(rota)).status).toBe(401);
    h.logado = true;
    expect((await request(app).get(rota)).status).toBe(403);
  });

  it('com admin responde 200, sem cache de navegador, com as quatro aberturas', async () => {
    h.logado = true; h.admin = true;
    vi.stubEnv('META_SYSTEM_USER_TOKEN', 'tok-de-teste');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [{ gender: 'female', impressions: '10', spend: '1', inline_link_clicks: '1', actions: [] }] }) })));
    try {
      const r = await request(app).get(`${rota}?period=semana-que-vem`);
      expect(r.status).toBe(200);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.body.periodo).toBe('7dias');
      expect(Object.keys(r.body)).toEqual(expect.arrayContaining(['total', 'genero', 'idade', 'regiao', 'posicionamento']));
    } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
  });

  it('token sem acesso ou Meta com erro: 500 publico_indisponivel, detalhe só no log, sem vazar o token', async () => {
    h.logado = true; h.admin = true;
    vi.stubEnv('META_SYSTEM_USER_TOKEN', 'tok-de-teste-secreto');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: { message: '(#200) sem acesso a esta conta', code: 200 } }) })));
    try {
      const r = await request(app).get(rota);
      expect(r.status).toBe(500);
      expect(r.body).toEqual({ error: 'publico_indisponivel' });
      expect(logger.error).toHaveBeenCalledWith('admin-fichas', expect.stringContaining('/admin/fichas/publico'), expect.objectContaining({ message: expect.stringContaining('código 200') }));
      expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain('tok-de-teste-secreto');
    } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
  });

  it('sem token configurado: 500 publico_indisponivel, a rota não cai', async () => {
    h.logado = true; h.admin = true;
    vi.stubEnv('META_SYSTEM_USER_TOKEN', '');
    try {
      const r = await request(app).get(rota);
      expect(r.status).toBe(500);
      expect(r.body).toEqual({ error: 'publico_indisponivel' });
    } finally { vi.unstubAllEnvs(); }
  });
});

