import { describe, it, expect, afterEach } from 'vitest';
import type { Request } from 'express';
import { temChaveDeBootstrap } from '../utils/bootstrapKey';

// A chave de bootstrap é conferida com crypto.timingSafeEqual (tamanho primeiro). Quais chaves valem não mudou:
// a literal herdada do /zapi-admin e a BOOTSTRAP_KEY do ambiente.

const req = (key?: unknown, header?: string) => ({
  query: key === undefined ? {} : { key },
  get: (n: string) => (n.toLowerCase() === 'x-bootstrap-key' ? header : undefined),
}) as unknown as Request;

afterEach(() => { delete process.env.BOOTSTRAP_KEY; });

describe('temChaveDeBootstrap', () => {
  it('aceita a chave literal (query ou cabeçalho)', () => {
    expect(temChaveDeBootstrap(req('ZAPI_IO_2026_BOOTSTRAP'))).toBe(true);
    expect(temChaveDeBootstrap(req(undefined, 'ZAPI_IO_2026_BOOTSTRAP'))).toBe(true);
  });

  it('aceita a do ambiente quando definida', () => {
    process.env.BOOTSTRAP_KEY = ' segredo-novo ';
    expect(temChaveDeBootstrap(req('segredo-novo'))).toBe(true);
  });

  it('recusa vazia, errada, de outro tamanho, prefixo e a do ambiente quando ela não existe', () => {
    expect(temChaveDeBootstrap(req())).toBe(false);
    expect(temChaveDeBootstrap(req(''))).toBe(false);
    expect(temChaveDeBootstrap(req('ZAPI_IO_2026_BOOTSTRAPX'))).toBe(false);
    expect(temChaveDeBootstrap(req('ZAPI_IO_2026_BOOTSTRA'))).toBe(false);
    expect(temChaveDeBootstrap(req('ZAPI_IO_2026_BOOTSTRAQ'))).toBe(false);
    expect(temChaveDeBootstrap(req('undefined'))).toBe(false);
    process.env.BOOTSTRAP_KEY = 'abc';
    expect(temChaveDeBootstrap(req('abd'))).toBe(false);
  });
});
