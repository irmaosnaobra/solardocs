import { describe, it, expect } from 'vitest';
import { atravessouANoite, seguraDeMadrugada, ATE_QUANDO_SAI_A_QUALQUER_HORA_MS, JANELA_NOTURNA } from '../services/io/solarEsperaNoturna';

const em = (iso: string): number => Date.parse(`${iso}-03:00`);

describe('seguraDeMadrugada: 7h às 21h de Brasília, depois de 30 min da última ação do lead', () => {
  it('até 30 min depois da ação sai a qualquer hora', () => {
    const acao = em('2026-12-16T02:00:00');
    expect(seguraDeMadrugada(acao, acao + 5 * 60_000)).toBe(false);
    expect(seguraDeMadrugada(acao, acao + ATE_QUANDO_SAI_A_QUALQUER_HORA_MS)).toBe(false);
    expect(seguraDeMadrugada(acao, acao + ATE_QUANDO_SAI_A_QUALQUER_HORA_MS + 1)).toBe(true);
  });
  it('depois dos 30 min, de dia sai; de noite espera', () => {
    const acao = em('2026-12-16T10:00:00');
    expect(seguraDeMadrugada(acao, em('2026-12-16T10:31:00'))).toBe(false);
    for (const h of ['21:00:00', '23:30:00', '00:15:00', '02:30:00', '06:59:59']) {
      expect(seguraDeMadrugada(acao, em(`2026-12-17T${h}`)), h).toBe(true);
    }
    for (const h of ['07:00:00', '12:00:00', '20:59:59']) {
      expect(seguraDeMadrugada(acao, em(`2026-12-17T${h}`)), h).toBe(false);
    }
    expect(JANELA_NOTURNA).toEqual({ de: 7, ate: 21 });
  });
  it('instante inválido não segura ninguém', () => {
    expect(seguraDeMadrugada(NaN, Date.now())).toBe(false);
    expect(seguraDeMadrugada(Date.now(), NaN)).toBe(false);
  });
});

describe('atravessouANoite: a ficha que se acumulou na noite', () => {
  it('ação de noite, ou antes do último 21h, com mais de 30 min: atravessou', () => {
    expect(atravessouANoite(em('2026-12-16T23:00:00'), em('2026-12-17T07:00:00'))).toBe(true);
    expect(atravessouANoite(em('2026-12-16T20:50:00'), em('2026-12-17T07:00:00'))).toBe(true);
    expect(atravessouANoite(em('2026-12-16T21:30:00'), em('2026-12-17T07:00:00'))).toBe(true);
  });
  it('ação de dia e sem noite no meio, ou até 30 min: não atravessou', () => {
    expect(atravessouANoite(em('2026-12-17T07:10:00'), em('2026-12-17T09:00:00'))).toBe(false);
    expect(atravessouANoite(em('2026-12-16T10:00:00'), em('2026-12-16T20:00:00'))).toBe(false);
    expect(atravessouANoite(em('2026-12-17T06:50:00'), em('2026-12-17T07:10:00'))).toBe(false);   // 20 min: resposta imediata
    expect(atravessouANoite(NaN, Date.now())).toBe(false);
  });
});
