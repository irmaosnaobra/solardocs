import { describe, it, expect, vi, afterEach } from 'vitest';

// `emSegundoPlano` entrega a promessa ao waitUntil da Vercel (mesmo contrato do @vercel/functions) e diz se conseguiu.
// Quem chama só pode deixar de aguardar quando o retorno é true.

const logger = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
vi.mock('../utils/logger', () => ({ logger }));

import { emSegundoPlano } from '../utils/waitUntil';

const SIMBOLO = Symbol.for('@vercel/request-context');
const g = globalThis as unknown as Record<symbol, unknown>;

afterEach(() => { delete g[SIMBOLO]; logger.error.mockClear(); });

describe('emSegundoPlano', () => {
  it('sem contexto da Vercel (local, testes): devolve false e não mexe na promessa', async () => {
    delete g[SIMBOLO];
    const p = Promise.resolve('ok');
    expect(emSegundoPlano(p)).toBe(false);
    await expect(p).resolves.toBe('ok');
  });

  it('contexto sem waitUntil, ou sem requisição ativa: devolve false', () => {
    g[SIMBOLO] = { get: () => ({}) };
    expect(emSegundoPlano(Promise.resolve())).toBe(false);
    g[SIMBOLO] = { get: () => undefined };
    expect(emSegundoPlano(Promise.resolve())).toBe(false);
    g[SIMBOLO] = {};
    expect(emSegundoPlano(Promise.resolve())).toBe(false);
  });

  it('com contexto: entrega a promessa ao waitUntil e devolve true', async () => {
    const recebidas: Array<Promise<unknown>> = [];
    g[SIMBOLO] = { get: () => ({ waitUntil: (p: Promise<unknown>) => { recebidas.push(p); } }) };
    expect(emSegundoPlano(Promise.resolve('feito'))).toBe(true);
    expect(recebidas).toHaveLength(1);
    await expect(recebidas[0]).resolves.toBe('feito');
  });

  it('promessa que falha em segundo plano só vira log: nada de rejeição solta', async () => {
    const recebidas: Array<Promise<unknown>> = [];
    g[SIMBOLO] = { get: () => ({ waitUntil: (p: Promise<unknown>) => { recebidas.push(p); } }) };
    expect(emSegundoPlano(Promise.reject(new Error('z-api fora')), 'teste')).toBe(true);
    await expect(recebidas[0]).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith('teste', expect.any(String), expect.any(Error));
  });

  it('contexto que lança: devolve false (quem chama aguarda) e não lança', () => {
    g[SIMBOLO] = { get: () => { throw new Error('contexto quebrado'); } };
    expect(emSegundoPlano(Promise.resolve())).toBe(false);
  });
});
