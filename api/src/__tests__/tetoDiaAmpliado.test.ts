import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { maxPorDia, tetoDiaPadrao } from '../services/agents/whatsapp/tetoDiaAmpliado';

describe('tetoDiaAmpliado: 60 por dia até 25/12/2026 (Brasília), depois 40', () => {
  let envOriginal: string | undefined;
  beforeEach(() => {
    envOriginal = process.env.LINHA_MAX_DIA;
    delete process.env.LINHA_MAX_DIA;
  });
  afterEach(() => {
    if (envOriginal === undefined) delete process.env.LINHA_MAX_DIA;
    else process.env.LINHA_MAX_DIA = envOriginal;
  });

  it('22/12/2026 vale 60', () => {
    expect(maxPorDia(new Date('2026-12-22T12:00:00-03:00'))).toBe(60);
  });

  it('25/12/2026 ao meio-dia vale 60', () => {
    expect(maxPorDia(new Date('2026-12-25T12:00:00-03:00'))).toBe(60);
  });

  it('25/12/2026 às 23:59 de Brasília (26/12 02:59Z) ainda vale 60', () => {
    expect(maxPorDia(new Date('2026-12-26T02:59:00Z'))).toBe(60);
  });

  it('26/12/2026 às 00:00 de Brasília (03:00Z) volta a 40', () => {
    expect(maxPorDia(new Date('2026-12-26T03:00:00Z'))).toBe(40);
  });

  it('26/12/2026 às 00:30 de Brasília volta a 40', () => {
    expect(maxPorDia(new Date('2026-12-26T00:30:00-03:00'))).toBe(40);
  });

  it('meses depois vale 40', () => {
    expect(maxPorDia(new Date('2027-03-10T12:00:00-03:00'))).toBe(40);
  });

  it('LINHA_MAX_DIA=45 manda em qualquer data', () => {
    process.env.LINHA_MAX_DIA = '45';
    expect(maxPorDia(new Date('2026-12-22T12:00:00-03:00'))).toBe(45);
    expect(maxPorDia(new Date('2027-03-10T12:00:00-03:00'))).toBe(45);
  });

  it.each(['', 'abc'])('LINHA_MAX_DIA=%j (vazia ou não numérica) cai na regra de data', (v) => {
    process.env.LINHA_MAX_DIA = v;
    expect(maxPorDia(new Date('2026-12-22T12:00:00-03:00'))).toBe(60);
    expect(maxPorDia(new Date('2026-12-26T12:00:00-03:00'))).toBe(40);
  });

  it('LINHA_MAX_DIA=0 trava o dia e negativa vale como antes, em qualquer data', () => {
    process.env.LINHA_MAX_DIA = '0';
    expect(maxPorDia(new Date('2026-12-22T12:00:00-03:00'))).toBe(0);
    process.env.LINHA_MAX_DIA = '-5';
    expect(maxPorDia(new Date('2026-12-22T12:00:00-03:00'))).toBe(-5);
    expect(maxPorDia(new Date('2027-03-10T12:00:00-03:00'))).toBe(-5);
  });

  it('sem argumento usa o relógio (falso) de hoje: 60 em 24/12/2026 e 40 em 27/12/2026', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-24T09:00:00-03:00'));
      expect(maxPorDia()).toBe(60);
      vi.setSystemTime(new Date('2026-12-27T09:00:00-03:00'));
      expect(maxPorDia()).toBe(40);
    } finally { vi.useRealTimers(); }
  });

  it('tetoDiaPadrao não olha a env: 200 na env, 60 na janela e 40 depois', () => {
    process.env.LINHA_MAX_DIA = '200';
    expect(tetoDiaPadrao(new Date('2026-12-25T23:59:00-03:00'))).toBe(60);
    expect(tetoDiaPadrao(new Date('2026-12-26T00:00:00-03:00'))).toBe(40);
  });
});
