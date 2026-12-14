import { describe, it, expect } from 'vitest';
import { montarTextoVenda, fechoDe, FECHOS, type VendaItem } from '../services/gerador/vendaAvisoTexto';

// Texto puro do aviso de venda (14/12/2026): sem banco, sem envio.
const base = (o: Partial<VendaItem> = {}): VendaItem => ({
  id: 'p:V-1', fonte: 'proposta', tipo: 'solar', consultor: 'Diego', cliente: 'Carlos Andrade', cidade: 'Uberlândia',
  valor: 48900, kwp: 12.3, pagamento: 'pix', codigo: 'V-1', ...o,
});
const linhas = (o: Partial<VendaItem> = {}): string[] => montarTextoVenda(base(o)).split('\n');

describe('texto do aviso de venda', () => {
  it('solar completo: o molde exato, com o fecho da venda na última linha', () => {
    expect(montarTextoVenda(base())).toBe([
      '🎉 Diego fechou uma venda de energia solar!', 'Carlos Andrade, Uberlândia', 'Valor: *R$ 48.900*', 'Sistema de 12,3 kWp',
      'Pagamento: Pix', 'Código: V-1', fechoDe('p:V-1'),
    ].join('\n'));
  });

  it('o tipo vira o rótulo certo; eletroposto e equipamento não levam a linha do kWp', () => {
    expect(linhas({ tipo: 'eletroposto', kwp: 10 })[0]).toBe('🎉 Diego fechou uma venda de eletroposto!');
    expect(linhas({ tipo: 'equipamento', kwp: 10 })[0]).toBe('🎉 Diego fechou uma venda de equipamento!');
    expect(montarTextoVenda(base({ tipo: 'eletroposto', kwp: 10 }))).not.toMatch(/kWp/);
  });

  it('sem consultor (vazio ou só espaço): "Saiu uma venda", nunca "Alguém"', () => {
    expect(linhas({ consultor: '' })[0]).toBe('🎉 Saiu uma venda de energia solar!');
    expect(linhas({ consultor: '   ' })[0]).toBe('🎉 Saiu uma venda de energia solar!');
    expect(montarTextoVenda(base({ consultor: '' }))).not.toMatch(/Alguém/);
  });

  it('tipo desconhecido: título neutro, com e sem consultor, e sem kWp', () => {
    expect(linhas({ tipo: null })[0]).toBe('🎉 Diego fechou uma venda!');
    expect(linhas({ tipo: null, consultor: '' })[0]).toBe('🎉 Saiu uma venda!');
    expect(montarTextoVenda(base({ tipo: null }))).not.toMatch(/kWp/);
  });

  it('cliente e cidade: só um dos dois vira só ele; nenhum some a linha; nunca vírgula solta', () => {
    expect(linhas({ cidade: '' })[1]).toBe('Carlos Andrade');
    expect(linhas({ cliente: '' })[1]).toBe('Uberlândia');
    const sem = linhas({ cliente: '', cidade: '' });
    expect(sem[1]).toBe('Valor: *R$ 48.900*');
    for (const o of [{ cliente: undefined as any }, { cidade: 'null' }, { cliente: 'undefined', cidade: 'x' }, { cliente: '', cidade: '' }]) {
      const t = montarTextoVenda(base(o));
      expect(t).not.toMatch(/undefined|null|NaN/);
      expect(t).not.toMatch(/,\s*$|,\s*\n|^\s*,/m);
    }
  });

  it('cada campo que falta tira a linha inteira, sem linha em branco no lugar', () => {
    expect(montarTextoVenda(base({ valor: null }))).not.toMatch(/Valor/);
    expect(montarTextoVenda(base({ valor: 0 }))).not.toMatch(/Valor/);
    expect(montarTextoVenda(base({ valor: Number.NaN }))).not.toMatch(/Valor/);
    expect(montarTextoVenda(base({ kwp: null }))).not.toMatch(/Sistema/);
    expect(montarTextoVenda(base({ kwp: 0 }))).not.toMatch(/Sistema/);
    expect(montarTextoVenda(base({ pagamento: '' }))).not.toMatch(/Pagamento/);
    expect(montarTextoVenda(base({ codigo: '' }))).not.toMatch(/Código/);
    const minimo = montarTextoVenda(base({ cliente: '', cidade: '', valor: null, kwp: null, pagamento: '', codigo: '' }));
    expect(minimo).toBe(`🎉 Diego fechou uma venda de energia solar!\n${fechoDe('p:V-1')}`);
    for (const o of [{}, { valor: null }, { pagamento: '' }, { codigo: '' }, { kwp: null }, { cliente: '' }]) expect(montarTextoVenda(base(o))).not.toMatch(/\n\n|^\n|\n$/);
  });

  it('valor em negrito só no valor; kWp com vírgula decimal pt-BR; pagamento só com a 1ª letra maiúscula', () => {
    expect(linhas({ valor: 65490.5 })[2]).toBe('Valor: *R$ 65.490,50*');
    expect(linhas({ kwp: '8.25' })[3]).toBe('Sistema de 8,25 kWp');
    expect(linhas({ kwp: 8 })[3]).toBe('Sistema de 8 kWp');
    expect(linhas({ pagamento: 'à vista no cartão 12x' })[4]).toBe('Pagamento: À vista no cartão 12x');
    expect(linhas({ pagamento: 'PIX' })[4]).toBe('Pagamento: PIX');
  });

  it('só a 1ª linha tem emoji; sem travessão; sem pedir resposta nem compartilhamento', () => {
    const t = montarTextoVenda(base());
    expect(t.split('\n').slice(1).join('\n')).not.toMatch(/\p{Extended_Pictographic}/u);
    for (const f of FECHOS) { expect(f).not.toMatch(/[—–]/); expect(f).not.toMatch(/\?|comente|compartilh|responda|me conta/i); }
    expect(t).not.toMatch(/[—–]/);
    expect(t).not.toMatch(/https?:|www\./);
  });

  it('os 6 fechos existem, na ordem do molde, e a escolha é determinística (nunca aleatória)', () => {
    expect([...FECHOS]).toEqual([
      'Mais uma pra conta do time.', 'Bora pra próxima!', 'Isso é obra saindo do papel.', 'Quem corre atrás, vende.',
      'Boa, time. Segue o ritmo.', 'Venda boa dá gosto de ver.',
    ]);
    for (let i = 0; i < 20; i++) expect(fechoDe('p:ABC')).toBe(fechoDe('p:ABC'));
    const usados = new Set(Array.from({ length: 300 }, (_, i) => fechoDe(`a:${i}`)));
    expect(usados.size).toBe(6);                              // todos os 6 aparecem
    expect(montarTextoVenda(base()).endsWith(fechoDe('p:V-1'))).toBe(true);
  });
});
