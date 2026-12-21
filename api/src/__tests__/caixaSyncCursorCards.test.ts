import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Cursor de cards por par (created_at, id): carga em lote grava vários cards com o MESMO horário.
// Também: rodada cortada pelo teto (sinal abortado) não grava depois do corte. Banco simulado, dados inventados.

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./caixaSyncFake')).bancoPrincipal }));
vi.mock('../utils/supabaseGerador', async () => ({
  geradorComServiceKey: false,
  supabaseGerador: (await import('./caixaSyncFake')).bancoGerador,
}));
vi.mock('../routes/geradorCaixa', () => ({ instanciaIO: () => 'INST-TESTE' }));

import { bancoPrincipal as banco, bancoGerador as gerador } from './caixaSyncFake';
import { rodarSyncCaixa } from '../services/caixa/sync';
import { reidratarCardsNovos, CARDS_POR_RODADA } from '../services/caixa/reidratar';

const INST = 'INST-TESTE';
const T0 = Date.parse('2026-12-20T15:00:00.000Z');
const iso = (ms: number): string => new Date(T0 + ms).toISOString();
const MIN = 60_000;
const MESMO_HORARIO = iso(-10 * MIN);

const telefone = (i: number): string => `349${String(10000000 + i)}`;   // 11 dígitos, tudo inventado

function cenario(n: number, horario: (i: number) => string): void {
  banco.tabelas.wa_mensagens = Array.from({ length: n }, (_, i) => ({
    id: 1000 + i, telefone: `55${telefone(i)}`, is_group: false, from_me: false, from_api: null, chat_name: 'Contato Teste',
    sender_name: 'Contato Teste', tipo: 'texto', texto: `m${i}`, momment: iso(-120 * MIN), criado_em: iso(-120 * MIN), instancia: INST,
  }));
  gerador.tabelas.agendamentos = Array.from({ length: n }, (_, i) => ({
    id: i + 1, vendedor_nome: 'diego', cliente_nome: 'Contato Teste', cliente_telefone: telefone(i), status: 'agendado',
    created_at: horario(i), created_by: 'lp_solar',
  }));
}

/** Chaves gravadas em caixa_conversa, uma entrada por escrita (para provar "exatamente uma vez"). */
const gravacoes = (): string[] => banco.escritas
  .filter((e) => e.tabela === 'caixa_conversa' && e.tipo === 'upsert')
  .flatMap((e) => ([] as Array<{ chave: string }>).concat(e.payload).map((r) => r.chave));

beforeEach(() => { banco.zerar(); gerador.zerar(); process.env.CAIXA_SYNC_ON = '1'; });
afterEach(() => { delete process.env.CAIXA_SYNC_ON; vi.restoreAllMocks(); });

describe('cursor de cards por (created_at, id)', () => {
  it('101 cards no mesmo horário e lote de 100: a segunda rodada lê o 101º e nenhum fica sem reidratar', async () => {
    expect(CARDS_POR_RODADA).toBe(100);
    cenario(101, () => MESMO_HORARIO);
    banco.tabelas.caixa_cursor = [{ instancia: INST, ultimo_id: 100000, cards_visto_ate: iso(-3 * 60 * MIN), cards_visto_id: null, arrendado_ate: null, arrendado_por: null, sem_card_contagem: 0 }];

    await rodarSyncCaixa({ agora: T0 });
    expect(banco.tabela('caixa_conversa')).toHaveLength(100);
    expect(banco.tabela('caixa_cursor')[0]).toMatchObject({ cards_visto_ate: MESMO_HORARIO, cards_visto_id: 100 });

    await rodarSyncCaixa({ agora: T0 + MIN });
    expect(banco.tabela('caixa_conversa')).toHaveLength(101);
    const chaves = gravacoes();
    expect(chaves).toHaveLength(101);
    expect(new Set(chaves).size).toBe(101);                       // cada um exatamente uma vez
    expect(banco.tabela('caixa_cursor')[0]).toMatchObject({ cards_visto_id: null });   // janela inteira lida
  });

  it('rodada interrompida com todos no mesmo horário: a seguinte anda e, no fim, todos foram feitos uma vez só', async () => {
    cenario(5, () => MESMO_HORARIO);
    let cursor = { ate: iso(-3 * 60 * MIN), id: null as number | null };
    const idsDoCursor: Array<number | null> = [];
    for (let rodada = 0; rodada < 6; rodada++) {
      let chamadas = 0;
      const r = await reidratarCardsNovos(INST, cursor, T0, 30_000, iso(0), {
        esgotado: () => ++chamadas > 3,           // entrada + 2 cards, e na 3ª volta o orçamento acaba
        renovar: async () => true,
      });
      cursor = { ate: r.cardsVistoAte, id: r.cardsVistoId };
      idsDoCursor.push(r.cardsVistoId);
      if (!r.incompleta) break;
    }
    expect(banco.tabela('caixa_conversa')).toHaveLength(5);
    const chaves = gravacoes();
    expect(chaves).toHaveLength(5);
    expect(new Set(chaves).size).toBe(5);
    // o cursor andou a cada rodada interrompida (2, 4 e depois a janela inteira)
    expect(idsDoCursor).toEqual([2, 4, null]);
  });

  it('horários diferentes continuam passando: interrompe no meio e a seguinte termina o resto', async () => {
    cenario(4, (i) => iso(-(40 - i * 10) * MIN));
    let chamadas = 0;
    const r = await reidratarCardsNovos(INST, { ate: iso(-3 * 60 * MIN), id: null }, T0, 30_000, iso(0), {
      esgotado: () => ++chamadas > 3, renovar: async () => true,
    });
    expect(r).toMatchObject({ incompleta: true, conversasGravadas: 2, cardsVistoAte: iso(-30 * MIN), cardsVistoId: 2 });
    const r2 = await reidratarCardsNovos(INST, { ate: r.cardsVistoAte, id: r.cardsVistoId }, T0 + MIN, 30_000, iso(MIN));
    expect(r2.incompleta).toBe(false);
    expect(banco.tabela('caixa_conversa')).toHaveLength(4);
    expect(new Set(gravacoes()).size).toBe(4);
  });
});

describe('rodada cortada pelo teto não grava', () => {
  it('sinal já abortado: nenhuma escrita, nem o arrendamento', async () => {
    cenario(1, () => iso(-10 * MIN));
    const ctrl = new AbortController();
    ctrl.abort();
    const r = await rodarSyncCaixa({ agora: T0, sinal: ctrl.signal });
    expect(r.motivo).toBe('tempo_esgotado');
    expect(banco.escritas).toHaveLength(0);
  });

  it('abortado depois de ler e antes de gravar o lote: nada em caixa_conversa e o arrendamento é solto', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    cenario(1, () => iso(-10 * MIN));
    const ctrl = new AbortController();
    banco.aoSelecionar = (tabela) => { if (tabela === 'caixa_conversa') ctrl.abort(); };
    const r = await rodarSyncCaixa({ agora: T0, sinal: ctrl.signal });
    expect(r.motivo).toBe('tempo_esgotado');
    expect(gravacoes()).toHaveLength(0);
    expect(banco.tabela('caixa_conversa')).toHaveLength(0);
    expect(banco.tabela('caixa_cursor')[0]).toMatchObject({ ultimo_id: 0, arrendado_por: null });
  });

  it('reidratação com sinal abortado antes de gravar: não grava e o cursor não anda', async () => {
    cenario(3, () => iso(-10 * MIN));
    const ctrl = new AbortController();
    banco.aoSelecionar = (tabela) => { if (tabela === 'wa_mensagens') ctrl.abort(); };   // aborta depois de ler o histórico do 1º card
    const inicio = { ate: iso(-3 * 60 * MIN), id: null as number | null };
    const r = await reidratarCardsNovos(INST, inicio, T0, 30_000, iso(0), { esgotado: () => false, renovar: async () => true, sinal: ctrl.signal });
    expect(r.incompleta).toBe(true);
    expect(r.conversasGravadas).toBe(0);
    expect(gravacoes()).toHaveLength(0);
    expect(r).toMatchObject({ cardsVistoAte: inicio.ate, cardsVistoId: null });
  });
});
