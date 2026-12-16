import { describe, it, expect } from 'vitest';
import { seguraDeMadrugada, ATE_QUANDO_SAI_A_QUALQUER_HORA_MS, JANELA_NOTURNA } from '../services/io/solarEsperaNoturna';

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
