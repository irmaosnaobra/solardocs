import { describe, it, expect, afterEach } from 'vitest';
import { PRODUTOS } from '../services/produtos/catalogo';
import {
  calcularEscada, grauDoValor, pacoteAbertoATodos, pacoteLigado, pacoteLigadoPara, type Escada,
} from '../services/produtos/pacoteRegras';

const LETRA: Record<string, string> = {
  O: 'offgrid', P: 'precificacao', E: 'inventario', F: 'curso-fechamento', L: 'curso-limpapro',
};
const somaDe = (falta: string): number =>
  [...falta].reduce((s, l) => s + PRODUTOS.find((p) => p.id === LETRA[l])!.preco, 0);
const escada = (up: number, down1: number | null, down2: number | null): Escada => ({ up, down1, down2 });

afterEach(() => {
  delete process.env.PACOTE_FERRAMENTAS_LIGADO;
  delete process.env.PACOTE_FERRAMENTAS_SO_EMAILS;
});

describe('escada padrão', () => {
  it.each([[305, 'OPEFL'], [278, 'OPEL']])('soma %i (falta %s): 97 / 77 / 57', (soma, falta) => {
    expect(somaDe(falta)).toBe(soma);
    expect(calcularEscada('padrao', soma)).toEqual(escada(97, 77, 57));
  });

  it('degrau acima de 60% da soma não aparece; sem o up não há pacote', () => {
    expect(calcularEscada('padrao', 162)).toEqual(escada(97, 77, 57));
    expect(calcularEscada('padrao', 161)).toBeNull();
  });
});

describe('escada super especial: todos os casos do catálogo de hoje', () => {
  const casos: Array<[number, string[], number, number | null, number | null]> = [
    [278, ['OPEL'], 77, 57, 47],
    [258, ['OPEF'], 77, 57, 37],
    [238, ['OPFL', 'OEFL'], 67, 57, 37],
    [231, ['OPE'], 67, 47, 37],
    [211, ['OPL', 'OEL'], 57, 47, 37],
    [208, ['PEFL'], 57, 47, 37],
    [191, ['OPF', 'OEF'], 57, 37, 27],
    [181, ['PEL'], 47, 37, 27],
    [171, ['OFL'], 47, 37, 27],
    [164, ['OP', 'OE'], 47, 37, 27],
    [161, ['PEF'], 47, 37, 27],
    [144, ['OL'], 37, 27, 17],
    [141, ['PFL', 'EFL'], 37, 27, 17],
    [134, ['PE'], 37, 27, 17],
    [124, ['OF'], 37, 27, 17],
    [114, ['PL', 'EL'], 27, null, 17],
    [97, ['O'], 27, 17, null],
    [94, ['PF', 'EF'], 27, 17, null],
  ];
  it.each(casos)('soma %i (falta %j): %s / %s / %s', (soma, faltas, up, down1, down2) => {
    for (const f of faltas) expect(somaDe(f)).toBe(soma);
    expect(calcularEscada('especial', soma)).toEqual(escada(up, down1, down2));
  });

  it.each([[74, 'FL'], [67, 'P'], [67, 'E'], [47, 'L'], [27, 'F'], [0, '']])('soma %i (falta %s): sem pacote', (soma, falta) => {
    expect(somaDe(falta)).toBe(soma);
    expect(calcularEscada('especial', soma)).toBeNull();
  });

  it('as 31 combinações do catálogo estão nas tabelas: nenhum caso novo passa sem escada conferida', () => {
    const conhecidas = new Set([...casos.map((c) => c[0]), 305, 74, 67, 47, 27]);
    for (let m = 1; m < 32; m++) {
      const soma = PRODUTOS.filter((_, i) => m & (1 << i)).reduce((s, p) => s + p.preco, 0);
      expect(conhecidas.has(soma)).toBe(true);
    }
  });

  it('nunca abaixo do piso de R$ 17', () => {
    for (let soma = 90; soma <= 400; soma++) {
      const e = calcularEscada('especial', soma)!;
      for (const p of [e.up, e.down1, e.down2]) if (p !== null) { expect(p).toBeGreaterThanOrEqual(17); expect(p % 10).toBe(7); }
    }
  });

  it('acha o degrau pelo valor pago', () => {
    const e = escada(27, null, 17);
    expect([27, 17, 57].map((v) => grauDoValor(e, v))).toEqual(['up', 'down2', null]);
  });
});

describe('chaves', () => {
  it("só '1' liga", () => {
    expect(pacoteLigado()).toBe(false);
    for (const [v, esperado] of [['1', true], [' 1 ', true], ['true', false], ['', false], ['0', false], ['sim', false]] as const) {
      process.env.PACOTE_FERRAMENTAS_LIGADO = v;
      expect(pacoteLigado()).toBe(esperado);
      expect(pacoteAbertoATodos()).toBe(esperado);
      expect(pacoteLigadoPara('a@x.com')).toBe(esperado);
    }
  });

  it('lista com espaço e maiúscula: só quem está nela, e não está aberto a todos', () => {
    process.env.PACOTE_FERRAMENTAS_LIGADO = '1';
    process.env.PACOTE_FERRAMENTAS_SO_EMAILS = ' Ana@X.com , bia@x.com ';
    expect(pacoteAbertoATodos()).toBe(false);
    expect(['ana@x.com', ' BIA@x.com', 'caio@x.com', '', null, undefined].map((e) => pacoteLigadoPara(e)))
      .toEqual([true, true, false, false, false, false]);
  });

  it('lista vazia ou só com espaços: vale para todos', () => {
    process.env.PACOTE_FERRAMENTAS_LIGADO = '1';
    process.env.PACOTE_FERRAMENTAS_SO_EMAILS = '  ';
    expect(pacoteAbertoATodos()).toBe(true);
    expect(pacoteLigadoPara('qualquer@x.com')).toBe(true);
  });
});
