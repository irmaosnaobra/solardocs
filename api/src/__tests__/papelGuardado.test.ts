import { describe, expect, it } from 'vitest';
import { caminhoPapel, estaDesatualizado, hashDaEntrada, LIMITE_PAPEL_BYTES, normalizarPapel, papelGrande } from '../services/gerador/papelGuardado';

describe('papelGuardado (puro)', () => {
  it('o caminho fica na pasta da venda solar, um arquivo por tipo', () => {
    expect(caminhoPapel(304, 'contrato')).toBe('vendasolar/304.papel-contrato.json');
    expect(caminhoPapel(304, 'procuracao')).toBe('vendasolar/304.papel-procuracao.json');
  });

  it('a impressão digital não depende da ordem das chaves nem de espaço nas pontas, e muda com qualquer dado', () => {
    const a = hashDaEntrada({ cliente: { nome: 'Marcos', cep: '38400' }, campos: { valor: '1,00', n: 2 } });
    expect(hashDaEntrada({ campos: { n: 2, valor: '1,00' }, cliente: { cep: ' 38400', nome: 'Marcos ' } })).toBe(a);
    expect(hashDaEntrada({ cliente: { nome: 'Marcos', cep: '38400' }, campos: { valor: '1,01', n: 2 } })).not.toBe(a);
    expect(hashDaEntrada({ cliente: { nome: 'Marcos', cep: '38400' }, campos: { valor: '1,00', n: 3 } })).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });

  it('desatualizado só com base guardada E dado de agora diferente; sem base ou sem dado, não', () => {
    const entrada = { x: 1 };
    const base = hashDaEntrada(entrada);
    expect(estaDesatualizado(base, { x: 1 })).toBe(false);
    expect(estaDesatualizado(base, { x: 2 })).toBe(true);
    expect(estaDesatualizado(null, { x: 2 })).toBe(false);
    expect(estaDesatualizado(undefined, { x: 2 })).toBe(false);
    expect(estaDesatualizado(base, null)).toBe(false);
    expect(estaDesatualizado('', { x: 2 })).toBe(false);
  });

  it('normalizarPapel descarta o que não é papel e aceita o papel antigo sem base', () => {
    expect(normalizarPapel(null)).toBeNull();
    expect(normalizarPapel([])).toBeNull();
    expect(normalizarPapel({ conteudo: '', gerado_em: '2026-12-04T10:00:00.000Z' })).toBeNull();
    expect(normalizarPapel({ conteudo: 'oi', gerado_em: 'ontem' })).toBeNull();
    expect(normalizarPapel({ conteudo: '<p>oi</p>', formato: 'html', titulo: 'Contrato · A', gerado_em: '2026-12-04T10:00:00.000Z', por: 'nilce' }))
      .toEqual({ conteudo: '<p>oi</p>', formato: 'html', titulo: 'Contrato · A', gerado_em: '2026-12-04T10:00:00.000Z', por: 'nilce', base: null });
    expect(normalizarPapel({ conteudo: 'oi', formato: 'xyz', gerado_em: '2026-12-04T10:00:00.000Z', base: 'não é hash' })).toMatchObject({ formato: 'texto', base: null });
  });

  it('o teto conta bytes (acento pesa 2) e fica abaixo do limite de 256 KB do bucket', () => {
    expect(LIMITE_PAPEL_BYTES).toBeLessThan(256 * 1024);
    expect(papelGrande('a'.repeat(LIMITE_PAPEL_BYTES))).toBe(false);
    expect(papelGrande('a'.repeat(LIMITE_PAPEL_BYTES + 1))).toBe(true);
    expect(papelGrande('é'.repeat(LIMITE_PAPEL_BYTES / 2 + 1))).toBe(true);
  });
});
