import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// GET /cron/orcamento-aviso: a varredura de VENDA roda ANTES da de orçamento, na mesma chamada, e ?seco=1 vale para as duas.
// Os dois serviços são de mentira: nada é enviado.
const h = vi.hoisted(() => ({ ordem: [] as string[], vendaEstoura: false }));
vi.mock('../utils/supabase', () => ({ supabase: { from: vi.fn() } }));
vi.mock('../utils/supabaseGerador', () => ({ supabaseGerador: { from: vi.fn() } }));
vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../services/gerador/vendaGrupo', () => ({
  varrerVendasNovas: vi.fn(async (o: { dry?: boolean }) => {
    h.ordem.push(`venda:${o.dry ? 'seco' : 'real'}`);
    if (h.vendaEstoura) throw new Error('boom');
    return { motivo: o.dry ? undefined : 'semente', candidatos: 1, enviados: o.dry ? 0 : 1, falhas: 0, pendentes: 0, semeados: 3,
      itens: o.dry ? [{ codigo: 'p:V-1', tipo: 'solar', texto: 'NOME DO CLIENTE' }] : undefined };
  }),
}));
vi.mock('../services/gerador/orcamentoGrupo', () => ({
  varrerOrcamentosNovos: vi.fn(async (o: { dry?: boolean }) => {
    h.ordem.push(`orcamento:${o.dry ? 'seco' : 'real'}`);
    return { candidatos: 2, enviados: o.dry ? 0 : 1, falhas: 0, pendentes: 1, itens: o.dry ? [{ codigo: 'SOL-1', tipo: 'solar', texto: 'NOME DO CLIENTE' }] : undefined };
  }),
}));

import cronRouter from '../routes/cron';

const app = express();
app.use('/cron', cronRouter);
const SEGREDO = 'falso-cron-secret-aaaaaaaa';
const chamar = (qs = '') => request(app).get(`/cron/orcamento-aviso${qs}`).set('Authorization', `Bearer ${SEGREDO}`);

describe('GET /cron/orcamento-aviso com o aviso de venda', () => {
  beforeEach(() => { h.ordem.length = 0; h.vendaEstoura = false; process.env.CRON_SECRET = SEGREDO; });

  it('sem o segredo: 401 e nenhuma das duas varreduras roda', async () => {
    expect((await request(app).get('/cron/orcamento-aviso')).status).toBe(401);
    expect(h.ordem).toEqual([]);
  });

  it('chama venda ANTES de orçamento, e a resposta leva os dois resultados', async () => {
    const res = await chamar();
    expect(res.status).toBe(200);
    expect(h.ordem).toEqual(['venda:real', 'orcamento:real']);
    expect(res.body).toMatchObject({ ok: true, dry: false, enviados: 1, venda: { motivo: 'semente', enviados: 1, semeados: 3 } });
  });

  it('?seco=1 vale para as duas, e a resposta não leva texto nem nome de cliente', async () => {
    const res = await chamar('?seco=1');
    expect(h.ordem).toEqual(['venda:seco', 'orcamento:seco']);
    expect(res.body.dry).toBe(true);
    expect(res.body.venda.itens).toEqual([{ codigo: 'p:V-1', tipo: 'solar' }]);
    expect(res.body.itens).toEqual([{ codigo: 'SOL-1', tipo: 'solar' }]);
    expect(JSON.stringify(res.body)).not.toContain('NOME DO CLIENTE');
  });

  it('se a varredura de venda estoura, a de orçamento roda assim mesmo', async () => {
    h.vendaEstoura = true;
    const res = await chamar();
    expect(res.status).toBe(200);
    expect(h.ordem).toEqual(['venda:real', 'orcamento:real']);
    expect(res.body.venda).toEqual({ motivo: 'erro' });
    expect(res.body.enviados).toBe(1);
  });
});
