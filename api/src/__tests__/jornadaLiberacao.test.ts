import { describe, it, expect } from 'vitest';
import { gravarComRetentativa, liberacoesDe, motivoDoTermo, rotulosPendentes, ultimaLiberacao } from '../services/gerador/jornadaLiberacao';
import { normalizarPrivado } from '../services/gerador/jornadaSolarBanco';
import { normalizarObraPrivada, obraPrivadaVazia } from '../services/gerador/jornadaObraBanco';

// "Liberar a próxima etapa por minha conta" (03/12/2026): as partes puras do termo e os normalizadores dos dois JSONs privados.
const AGORA = '2026-12-03T15:00:00.000Z';

describe('o termo: motivo e pendências', () => {
  it('motivo: aparado, de 10 a 300 caracteres, sem corte silencioso, e só texto', () => {
    expect(motivoDoTermo('  Cliente com urgência  ')).toBe('Cliente com urgência');
    expect(motivoDoTermo('1234567890')).toBe('1234567890');
    expect(motivoDoTermo('123456789')).toBeNull();
    expect(motivoDoTermo('x'.repeat(300))).toHaveLength(300);
    expect(motivoDoTermo('x'.repeat(301))).toBeNull();
    expect(motivoDoTermo('   \n\t   ')).toBeNull();
    expect(motivoDoTermo('abc\u0007def ghij')).toBe('abc def ghij');   // controle vira espaço
    for (const v of [undefined, null, 5, true, {}, ['x'.repeat(20)]]) expect(motivoDoTermo(v)).toBeNull();
  });
  it('pendências: até 12 rótulos de até 100 caracteres, sem vazios', () => {
    const muitos = Array.from({ length: 20 }, (_, i) => `Item ${i}`);
    expect(rotulosPendentes(muitos)).toHaveLength(12);
    const longo = rotulosPendentes(['a'.repeat(250), '  ', 'Foto   do  medidor']);
    expect(longo).toHaveLength(2);
    expect(longo[0]).toHaveLength(100);
    expect(longo[0].endsWith('…')).toBe(true);
    expect(longo[1]).toBe('Foto do medidor');
  });
});

describe('os normalizadores guardam a liberação sem mexer no formato antigo', () => {
  it('Fase 1: `liberacoes` só aparece quando existe; entrada ruim cai fora; só as últimas 20; pendências limitadas', () => {
    const vazio = normalizarPrivado({ v: 1, venda: null, cancelamento: null, descancelamentos: [], trazidas: [] });
    expect('liberacoes' in vazio).toBe(false);   // o JSON antigo sai exatamente como antes
    expect(Object.keys(vazio).sort()).toEqual(['cancelamento', 'descancelamentos', 'trazidas', 'v', 'venda']);
    const n = normalizarPrivado({
      v: 1, liberacoes: [
        { etapa: 1, em: AGORA, por: 'Nilce', motivo: 'Cliente com urgência', pendentes: ['a', '', 'b'.repeat(300), 5, ...Array.from({ length: 20 }, (_, i) => `p${i}`)] },
        { etapa: 4, em: AGORA, por: 'x', motivo: 'etapa fora de 1 a 3', pendentes: [] },
        { etapa: 2, em: 'ontem', por: 'x', motivo: 'data ruim aqui', pendentes: [] },
        { etapa: 2, em: AGORA, por: 'x', motivo: 'ok', pendentes: [] },
        'lixo', null,
      ],
    });
    expect(n.liberacoes).toHaveLength(1);
    expect(n.liberacoes![0]).toMatchObject({ etapa: 1, por: 'nilce', motivo: 'Cliente com urgência' });
    expect(n.liberacoes![0].pendentes).toHaveLength(12);
    expect(n.liberacoes![0].pendentes[1]).toHaveLength(100);
    const vinte = normalizarPrivado({ v: 1, liberacoes: Array.from({ length: 30 }, (_, i) => ({ etapa: 3, em: AGORA, por: 'thiago', motivo: `motivo número ${i}`, pendentes: [] })) });
    expect(vinte.liberacoes).toHaveLength(20);
    expect(vinte.liberacoes![0].motivo).toBe('motivo número 10');
    expect(normalizarPrivado(normalizarPrivado(vinte))).toEqual(vinte);   // idempotente
  });

  it('Obra: `forcadas` antigas ficam iguais; `pendentes` e `aceite` entram como opcionais e só `aceite: true` vale', () => {
    const base = obraPrivadaVazia();
    const antiga = { em: AGORA, por: 'thiago', etapa: 5, motivo: 'Kit numa linha só' };
    expect(normalizarObraPrivada({ ...base, forcadas: [antiga] }).forcadas).toEqual([antiga]);
    const nova = normalizarObraPrivada({
      ...base, forcadas: [
        { ...antiga, pendentes: ['Kit em carga', '', 'x'.repeat(200), ...Array.from({ length: 20 }, (_, i) => `p${i}`)], aceite: true },
        { ...antiga, etapa: 6, aceite: 'sim', pendentes: [] },
        { ...antiga, etapa: 3 },   // fora de 4 a 7
      ],
    }).forcadas;
    expect(nova).toHaveLength(2);
    expect(nova[0].aceite).toBe(true);
    expect(nova[0].pendentes).toHaveLength(12);
    expect(nova[0].pendentes![1]).toHaveLength(100);
    expect(nova[1]).toEqual({ ...antiga, etapa: 6, pendentes: [] });   // aceite que não é `true` não entra
  });
});

describe('a leitura junta as liberações de 1 a 3 e as forçadas de 4 a 7 no mesmo formato', () => {
  it('ordena por data, copia as listas e acha a mais recente da etapa', () => {
    const venda = normalizarPrivado({ v: 1, liberacoes: [{ etapa: 2, em: '2026-12-01T10:00:00.000Z', por: 'diego', motivo: 'Urgência do cliente', pendentes: ['Vistoria'] }] });
    const obra = normalizarObraPrivada({ ...obraPrivadaVazia(), forcadas: [
      { em: '2026-12-02T10:00:00.000Z', por: 'thiago', etapa: 4, motivo: 'Kit numa linha só' },
      { em: '2026-12-03T10:00:00.000Z', por: 'diego', etapa: 5, motivo: 'Kit já está na obra', pendentes: ['Kit em carga'], aceite: true },
      { em: '2026-12-03T11:00:00.000Z', por: 'diego', etapa: 5, motivo: 'Segunda liberação aqui', pendentes: [], aceite: true },
    ] });
    expect(liberacoesDe(venda, obra).map((x) => [x.etapa, x.por])).toEqual([[2, 'diego'], [5, 'diego'], [5, 'diego']]);   // sem `aceite` (ADM antigo) não sai para quem não é ADM
    const l = liberacoesDe(venda, obra, true);
    expect(l.map((x) => [x.etapa, x.por])).toEqual([[2, 'diego'], [4, 'thiago'], [5, 'diego'], [5, 'diego']]);
    expect(l[1]).toEqual({ etapa: 4, em: '2026-12-02T10:00:00.000Z', por: 'thiago', motivo: 'Kit numa linha só', pendentes: [] });   // a abertura antiga do ADM, sem termo
    expect(l[2]).toMatchObject({ aceite: true, pendentes: ['Kit em carga'] });
    expect(ultimaLiberacao(l, 5)!.motivo).toBe('Segunda liberação aqui');
    expect(ultimaLiberacao(l, 3)).toBeNull();
    expect(liberacoesDe(null, null)).toEqual([]);
    expect(liberacoesDe(undefined, undefined)).toEqual([]);
  });
});

describe('gravar com uma segunda tentativa', () => {
  it('dá certo na primeira, na segunda, ou devolve o erro da última depois de só duas tentativas', async () => {
    let n = 0;
    expect(await gravarComRetentativa(async () => { n++; })).toEqual({ ok: true });
    expect(n).toBe(1);
    n = 0;
    expect(await gravarComRetentativa(async () => { n++; if (n === 1) throw new Error('uma'); })).toEqual({ ok: true });
    expect(n).toBe(2);
    n = 0;
    const r = await gravarComRetentativa(async () => { n++; throw new Error(`falha ${n}`); });
    expect(n).toBe(2);
    expect(r.ok).toBe(false);
    expect((r as { erro: Error }).erro.message).toBe('falha 2');
  });
});
