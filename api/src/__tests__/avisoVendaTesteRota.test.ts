import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// POST /admin/aviso-venda/teste: prova do aviso curto. A resposta não leva valor nenhum (nem `resumo`), aceita `?fundo=1`
// (envio em segundo plano) e tem limite de 5 testes por hora. Só o primeiro número (o dono) recebe.

const h = vi.hoisted(() => ({
  chamadas: [] as Array<{ aviso: any; opcoes: any }>,
  resultado: { texto: 'x', enviados: 1, primeiroEnviou: true, total: 1, destinos: ['0223'], resumo: { recebidoMes: 4120, acumulado: 48300 } } as any,
}));

vi.mock('../middleware/auth', () => ({ authMiddleware: (_q: unknown, _r: unknown, n: () => void) => n() }));
vi.mock('../middleware/adminAuth', () => ({ adminMiddleware: (_q: unknown, _r: unknown, n: () => void) => n() }));
vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', () => ({ supabase: { from: () => ({}) } }));
vi.mock('../utils/supabaseGerador', () => ({ supabaseGerador: { from: () => ({}) } }));
vi.mock('../services/avisoVendaCurto', () => ({
  enviarAvisoVendaCurto: vi.fn(async (aviso: any, opcoes: any) => { h.chamadas.push({ aviso, opcoes }); return h.resultado; }),
  telefonesDoAviso: () => ['5534991360223', '5534991360172'],
}));

const SIMBOLO = Symbol.for('@vercel/request-context');
const g = globalThis as unknown as Record<symbol, unknown>;
const CHAVE = 'ZAPI_IO_2026_BOOTSTRAP';

type App = ReturnType<typeof express>;
let app: App;

beforeEach(async () => {
  h.chamadas.length = 0; delete g[SIMBOLO];
  vi.resetModules();   // o contador de testes por hora é do módulo da rota: cada teste começa com ele zerado
  const adminRouter = (await import('../routes/admin')).default;
  app = express();
  app.use(express.json());
  app.use('/admin', adminRouter);
});
afterEach(() => { delete g[SIMBOLO]; });

const post = (qs = '') => request(app).post(`/admin/aviso-venda/teste?key=${CHAVE}${qs}`);

describe('POST /admin/aviso-venda/teste', () => {
  it('sem a chave volta 403 e não envia nada', async () => {
    expect((await request(app).post('/admin/aviso-venda/teste')).status).toBe(403);
    expect((await request(app).post('/admin/aviso-venda/teste?key=errada')).status).toBe(403);
    expect(h.chamadas).toHaveLength(0);
  });

  it('a resposta traz só ok, o final do número e em_segundo_plano: sem `resumo` nem valor nenhum', async () => {
    const r = await post();
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, enviado_para_final: '0223', em_segundo_plano: false });
    expect(JSON.stringify(r.body)).not.toMatch(/resumo|4120|48300|R\$/);
    expect(h.chamadas[0].opcoes).toEqual({ soPrimeiro: true });          // só o dono
    expect(h.chamadas[0].aviso.prefixo).toContain('TESTE');
  });

  it('?fundo=1 na Vercel: responde na hora e entrega o envio ao waitUntil', async () => {
    const entregues: Array<Promise<unknown>> = [];
    g[SIMBOLO] = { get: () => ({ waitUntil: (p: Promise<unknown>) => { entregues.push(p); } }) };
    const r = await post('&fundo=1');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, enviado_para_final: '0223', em_segundo_plano: true });
    expect(entregues).toHaveLength(1);
    await entregues[0];
    expect(h.chamadas).toHaveLength(1);
  });

  it('?fundo=1 sem contexto da Vercel: aguarda o envio e diz que não foi em segundo plano', async () => {
    const r = await post('&fundo=1');
    expect(r.body).toEqual({ ok: true, enviado_para_final: '0223', em_segundo_plano: false });
  });

  it('envio que não chegou em ninguém: ok falso e sem final de número', async () => {
    h.resultado = { ...h.resultado, enviados: 0, destinos: [] };
    const r = await post();
    expect(r.body).toEqual({ ok: false, enviado_para_final: null, em_segundo_plano: false });
    h.resultado = { ...h.resultado, enviados: 1, destinos: ['0223'] };
  });

  it('limite de 5 testes por hora: o 6º volta 429 e não envia', async () => {
    for (let i = 0; i < 5; i++) expect((await post()).status).toBe(200);
    const r = await post();
    expect(r.status).toBe(429);
    expect(r.body.ok).toBe(false);
    expect(h.chamadas).toHaveLength(5);
  });
});
