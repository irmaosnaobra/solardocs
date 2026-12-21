import { describe, it, expect } from 'vitest';
import { podeVerConversa, podeVerTodos, lerSocios, verTodosAberto, ehSocio } from '../services/caixa/autorizacaoCaixa';
import { donoDosCards } from '../services/caixa/donoAoVivo';
import { respostasDoQuiz } from '../services/caixa/fichaLead';
import { lerCursorLista, lerVisao, lerVertical, lerLimiteLista } from '../services/caixa/visoes';
import { lerAntes, lerLimiteHistorico } from '../services/caixa/historico';

// Partes puras da caixa v2. Dados inventados.

describe('podeVerConversa', () => {
  const socios = ['thiago'];
  const base = { socios, verTodos: false };
  it('1 dono: só ele vê', () => {
    expect(podeVerConversa({ ...base, usuario: 'giovanna', donos: ['giovanna'] })).toBe(true);
    expect(podeVerConversa({ ...base, usuario: 'giovanna', donos: ['nilce'] })).toBe(false);
  });
  it('conflito (2 ou mais donos): só esses donos e o sócio; terceiro leva não', () => {
    expect(podeVerConversa({ ...base, usuario: 'diego', donos: ['diego', 'nilce'] })).toBe(true);
    expect(podeVerConversa({ ...base, usuario: 'nilce', donos: ['diego', 'nilce'] })).toBe(true);
    expect(podeVerConversa({ ...base, usuario: 'giovanna', donos: ['diego', 'nilce'] })).toBe(false);
    expect(podeVerConversa({ ...base, usuario: 'thiago', donos: ['diego', 'nilce'] })).toBe(true);
  });
  it('sócio vê tudo; verTodos abre para a equipe', () => {
    expect(podeVerConversa({ ...base, usuario: 'thiago', donos: ['nilce'] })).toBe(true);
    expect(podeVerConversa({ socios, verTodos: true, usuario: 'giovanna', donos: ['nilce'] })).toBe(true);
  });
  it('sem donos: fila comum da equipe', () => {
    expect(podeVerConversa({ ...base, usuario: 'giovanna', donos: [] })).toBe(true);
  });
  it('usuário vazio nunca passa, nem em conversa sem dono', () => {
    expect(podeVerConversa({ ...base, usuario: '', donos: [] })).toBe(false);
    expect(podeVerConversa({ socios, verTodos: true, usuario: undefined, donos: ['x'] })).toBe(false);
  });
  it('maiúsculas e espaços do usuário não enganam', () => {
    expect(podeVerConversa({ ...base, usuario: ' Giovanna ', donos: ['giovanna'] })).toBe(true);
    expect(podeVerConversa({ ...base, usuario: 'Giovanna', donos: ['nilce'] })).toBe(false);
  });
});

describe('sócios e "todos"', () => {
  it('padrão: só o thiago; env troca; vazio volta ao padrão', () => {
    expect(lerSocios(undefined)).toEqual(['thiago']);
    expect(lerSocios(' Thiago , Diego ')).toEqual(['thiago', 'diego']);
    expect(lerSocios('  ')).toEqual(['thiago']);
  });
  it('CAIXA_VER_TODOS só vale "equipe"', () => {
    expect(verTodosAberto('equipe')).toBe(true);
    expect(verTodosAberto(' EQUIPE ')).toBe(true);
    expect(verTodosAberto('sim')).toBe(false);
    expect(verTodosAberto(undefined)).toBe(false);
  });
  it('podeVerTodos', () => {
    expect(podeVerTodos('thiago', ['thiago'], false)).toBe(true);
    expect(podeVerTodos('giovanna', ['thiago'], false)).toBe(false);
    expect(podeVerTodos('giovanna', ['thiago'], true)).toBe(true);
    expect(podeVerTodos('', ['thiago'], true)).toBe(false);
    expect(ehSocio('Thiago', ['thiago'])).toBe(true);
  });
});

describe('donoDosCards', () => {
  const c = (id: number, vendedor: string | null, criado: string) => ({ id, vendedor_nome: vendedor, cliente_telefone: '5511988880001', created_at: criado });
  it('vale o card mais recente', () => {
    const v = donoDosCards([c(1, 'giovanna', '2026-12-01T00:00:00Z')], undefined);
    expect(v).toEqual({ donos: ['giovanna'], dono: 'giovanna', cardId: '1', conflito: false });
  });
  it('dois donos da equipe = conflito, sem dono', () => {
    const v = donoDosCards([c(1, 'giovanna', '2026-12-01T00:00:00Z'), c(2, 'nilce', '2026-12-02T00:00:00Z')], undefined);
    expect(v).toEqual({ donos: ['giovanna', 'nilce'], dono: null, cardId: '2', conflito: true });
  });
  it('dono fora da equipe vale como sem dono; sem cards, também', () => {
    expect(donoDosCards([c(1, 'ex-funcionario', '2026-12-01T00:00:00Z')], undefined).dono).toBeNull();
    expect(donoDosCards([c(1, null, '2026-12-01T00:00:00Z')], undefined).dono).toBeNull();
    expect(donoDosCards([], undefined)).toEqual({ donos: [], dono: null, cardId: null, conflito: false });
  });
  it('normaliza caixa e espaço num ponto só; dono que saiu da equipe não conta ao lado de um da equipe', () => {
    const v = donoDosCards([c(1, ' Diego ', '2026-12-01T00:00:00Z'), c(2, 'ex-funcionario', '2026-12-02T00:00:00Z')], undefined);
    expect(v).toMatchObject({ donos: ['diego'], dono: 'diego', conflito: false, cardId: '2' });
  });
  it('a equipe vem do CAIXA_EQUIPE quando definida', () => {
    expect(donoDosCards([c(1, 'beltrano', '2026-12-01T00:00:00Z')], 'beltrano,thiago').dono).toBe('beltrano');
  });
});

describe('respostasDoQuiz', () => {
  it('aceita o jsonb como texto e tolera lixo', () => {
    expect(respostasDoQuiz(JSON.stringify([{ name: 'Pontos', values: ['70'] }]))).toEqual([{ campo: 'Pontos', valor: '70' }]);
    expect(respostasDoQuiz('nao e json')).toEqual([]);
    expect(respostasDoQuiz(null)).toEqual([]);
    expect(respostasDoQuiz([null, 3, { name: '', values: ['a'] }, { name: 'Sem valor', values: [] }])).toEqual([]);
  });
  it('tira CPF, endereço, contato e conta de luz, por nome e por forma do valor', () => {
    const r = respostasDoQuiz([
      { name: 'CPF', values: ['111'] }, { name: 'email', values: ['a@b.test'] }, { name: 'Endereço', values: ['Rua X'] },
      { name: 'Conta de luz', values: ['sim'] }, { name: 'Código da instalação', values: ['12'] },
      { name: 'Observacao', values: ['12345678901'] },            // valor com cara de documento
      { name: 'Link', values: ['https://exemplo.test/x'] },
      { name: 'Perfil', values: ['Casa própria'] },
    ]);
    expect(r).toEqual([{ campo: 'Perfil', valor: 'Casa própria' }]);
  });
  it('no máximo 20 respostas', () => {
    const fd = Array.from({ length: 40 }, (_, i) => ({ name: `Campo ${i}`, values: ['ok'] }));
    expect(respostasDoQuiz(fd)).toHaveLength(20);
  });
});

describe('parâmetros', () => {
  it('visão, vertical e limite', () => {
    expect(lerVisao(undefined)).toBe('meus');
    expect(lerVisao('todos')).toBe('todos');
    expect(lerVisao('x')).toBeNull();
    expect(lerVertical(undefined)).toBe('todas');
    expect(lerVertical('outro')).toBeNull();
    expect(lerLimiteLista(undefined)).toBe(50);
    expect(lerLimiteLista('9999')).toBe(100);
    expect(lerLimiteLista('0')).toBe(50);
    expect(lerLimiteHistorico('3')).toBe(3);
  });
  it('cursor da lista: vazio é null, formato ruim é undefined, e "+" virado espaço volta', () => {
    expect(lerCursorLista('')).toBeNull();
    expect(lerCursorLista('2026-12-20T10:00:00.000Z|1188880001')).toEqual({ em: '2026-12-20T10:00:00.000Z', chave: '1188880001' });
    expect(lerCursorLista('2026-12-20T10:00:00.123456 00:00|1188880001')).toEqual({ em: '2026-12-20T10:00:00.123456+00:00', chave: '1188880001' });
    expect(lerCursorLista('2026-12-20')).toBeUndefined();
    expect(lerCursorLista('2026-12-20T10:00:00Z|abc')).toBeUndefined();
    expect(lerCursorLista("2026-12-20T10:00:00Z,x|1188880001")).toBeUndefined();
  });
  it('antes do histórico', () => {
    expect(lerAntes(undefined)).toBeNull();
    expect(lerAntes('12')).toBe(12);
    expect(lerAntes('-1')).toBeUndefined();
    expect(lerAntes('1;drop')).toBeUndefined();
  });
});
