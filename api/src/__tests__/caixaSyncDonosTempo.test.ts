import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// (1) `donos_dica`: nomes dos cards não cancelados, em minúsculas, sem repetição e em ordem.
// (2) Teto de tempo: a sincronização lenta não segura o cron; a reidratação para quando o
//     orçamento acaba e renova o arrendamento a cada card. Banco simulado, dados inventados.

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./caixaSyncFake')).bancoPrincipal }));
vi.mock('../utils/supabaseGerador', async () => ({
  geradorComServiceKey: false,
  supabaseGerador: (await import('./caixaSyncFake')).bancoGerador,
}));
vi.mock('../routes/geradorCaixa', () => ({ instanciaIO: () => 'INST-TESTE' }));

import { bancoPrincipal as banco, bancoGerador as gerador } from './caixaSyncFake';
import { comTeto } from '../services/caixa/comTempo';
import { rodarSyncCaixa } from '../services/caixa/sync';
import { reidratarCardsNovos } from '../services/caixa/reidratar';
import { aplicarLinhas, donosDosCards, type CardCaixa, type LinhaSync } from '../services/caixa/conversaDaLinha';

const INST = 'INST-TESTE';
const T0 = Date.parse('2026-12-20T15:00:00.000Z');
const iso = (ms: number): string => new Date(T0 + ms).toISOString();
const MIN = 60_000;

const card = (id: number, vendedor: string | null, extra: Partial<CardCaixa> = {}): CardCaixa => ({
  id, vendedor_nome: vendedor, cliente_nome: 'Contato Teste', cliente_telefone: '34900000001', status: 'agendado',
  created_at: iso(-60 * MIN), created_by: 'lp_solar', ...extra,
});
const linha = (id: number, min: number): LinhaSync => ({
  id, telefone: '5534900000001', is_group: false, from_me: false, from_api: null, chat_name: 'Contato Teste',
  sender_name: 'Contato Teste', tipo: 'texto', texto: `m${id}`, momment: iso(-min * MIN),
});
const ctx = (cards: CardCaixa[], agoraIso = iso(0)) => ({ chave: '3400000001', instancia: INST, telefone: '5534900000001', cards, agoraIso });

beforeEach(() => { banco.zerar(); gerador.zerar(); process.env.CAIXA_SYNC_ON = '1'; });
afterEach(() => { delete process.env.CAIXA_SYNC_ON; vi.useRealTimers(); vi.restoreAllMocks(); });

describe('donos_dica', () => {
  it('Nilce vira "nilce" e " Diego " vira "diego" (a rota compara em minúsculas)', () => {
    expect(aplicarLinhas(null, [linha(1, 5)], ctx([card(1, 'Nilce')]))!.donos_dica).toEqual(['nilce']);
    expect(aplicarLinhas(null, [linha(1, 5)], ctx([card(1, ' Diego ')]))!.donos_dica).toEqual(['diego']);
  });

  it('número com dois cards (Thiago e Diego) aparece para os dois, em ordem', () => {
    const r = aplicarLinhas(null, [linha(1, 5)], ctx([card(1, 'Thiago'), card(2, 'diego', { created_at: iso(-30 * MIN) })]))!;
    expect(r.donos_dica).toEqual(['diego', 'thiago']);
  });

  it('card cancelado não entra; status nulo entra; vazio e repetido saem', () => {
    const cards = [
      card(1, 'Giovanna', { status: 'cancelado' }),
      card(2, 'Nilce', { status: null }),
      card(3, 'nilce'),
      card(4, '   '),
      card(5, null),
    ];
    expect(donosDosCards(cards)).toEqual(['nilce']);
    expect(donosDosCards([card(1, 'Giovanna', { status: 'Cancelado' })])).toEqual([]);
  });

  it('dono_dica_em só muda quando o conjunto muda (mesma lista em outra ordem não conta)', () => {
    const a = aplicarLinhas(null, [linha(1, 30)], ctx([card(1, 'Thiago'), card(2, 'Diego')], iso(0)))!;
    expect(a).toMatchObject({ donos_dica: ['diego', 'thiago'], dono_dica_em: iso(0) });
    const b = aplicarLinhas(a, [linha(2, 5)], ctx([card(2, 'Diego'), card(1, 'Thiago')], iso(5 * MIN)))!;
    expect(b.dono_dica_em).toBe(iso(0));
    const c = aplicarLinhas(b, [linha(3, 1)], ctx([card(2, 'Diego')], iso(9 * MIN)))!;
    expect(c).toMatchObject({ donos_dica: ['diego'], dono_dica_em: iso(9 * MIN) });
  });

  it('sem card, mantém o que já existe', () => {
    const a = aplicarLinhas(null, [linha(1, 30)], ctx([card(1, 'Diego')]))!;
    const b = aplicarLinhas(a, [linha(2, 5)], ctx([]))!;
    expect(b.donos_dica).toEqual(['diego']);
  });

  it('a sincronização grava donos_dica como lista no banco', async () => {
    banco.tabelas.wa_mensagens = [{
      id: 1, telefone: '5534900000001', is_group: false, from_me: false, from_api: null, chat_name: 'Contato Teste',
      sender_name: 'Contato Teste', tipo: 'texto', texto: 'oi', momment: iso(-10 * MIN), criado_em: iso(-10 * MIN), instancia: INST,
    }];
    gerador.tabelas.agendamentos = [card(1, 'Nilce'), card(2, 'Thiago', { created_at: iso(-30 * MIN) })];
    await rodarSyncCaixa({ agora: T0 });
    expect(banco.tabela('caixa_conversa')[0]!.donos_dica).toEqual(['nilce', 'thiago']);
  });
});

describe('teto de tempo', () => {
  it('comTeto: trabalho que não termina estoura no teto e não lança', async () => {
    vi.useFakeTimers();
    let sinalVisto: AbortSignal | null = null;
    const p = comTeto((sinal) => { sinalVisto = sinal; return new Promise<string>(() => undefined); }, 8000);
    await vi.advanceTimersByTimeAsync(7999);
    let acabou = false;
    void p.then(() => { acabou = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(acabou).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await p).toEqual({ estourou: true });
    expect(sinalVisto!.aborted).toBe(true);
  });

  it('comTeto: trabalho que falha vira erro genérico (sem mensagem); o que termina devolve o valor', async () => {
    const r1 = await comTeto(async () => { throw new Error('falha 5511900000001 texto de cliente'); }, 1000);
    expect(r1).toEqual({ estourou: false, erro: 'interno' });
    expect(JSON.stringify(r1)).not.toContain('5511900000001');
    expect(await comTeto(async () => 42, 1000)).toEqual({ estourou: false, valor: 42 });
  });

  it('sincronização lenta não segura o cron além do teto', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    banco.atrasoMs = 5000;                       // cada consulta demora 5 s
    banco.tabelas.wa_mensagens = [];
    const comeco = Date.now();
    const p = comTeto((sinal) => rodarSyncCaixa({ sinal }), 8000);
    await vi.advanceTimersByTimeAsync(8000);
    const r = await p;
    expect(r.estourou).toBe(true);
    expect(Date.now() - comeco).toBeLessThanOrEqual(8000);
    banco.atrasoMs = 0;
    await vi.advanceTimersByTimeAsync(60_000);   // o que sobrou termina sozinho, sem erro solto
  });

  it('orçamento esgotado antes do lote: não lê, não avança o cursor e solta o arrendamento', async () => {
    banco.tabelas.wa_mensagens = [{
      id: 1, telefone: '5534900000001', is_group: false, from_me: false, from_api: null, chat_name: 'Contato Teste',
      sender_name: 'Contato Teste', tipo: 'texto', texto: 'oi', momment: iso(-10 * MIN), criado_em: iso(-10 * MIN), instancia: INST,
    }];
    gerador.tabelas.agendamentos = [card(1, 'Diego')];
    const r = await rodarSyncCaixa({ agora: T0, orcamentoMs: 0 });
    expect(r.lidas).toBe(0);
    expect(banco.tabela('caixa_conversa')).toHaveLength(0);
    expect(banco.tabela('caixa_cursor')[0]).toMatchObject({ ultimo_id: 0, arrendado_por: null });
  });
});

describe('reidratar com orçamento', () => {
  const mensagem = (id: number, telefone: string): Record<string, unknown> => ({
    id, telefone, is_group: false, from_me: false, from_api: null, chat_name: 'Contato Teste', sender_name: 'Contato Teste',
    tipo: 'texto', texto: `m${id}`, momment: iso(-120 * MIN), criado_em: iso(-120 * MIN), instancia: INST,
  });

  function cenario(): void {
    // quatro telefones, quatro cards criados em minutos diferentes, todos na janela (visto_ate = -3 h)
    const tels = ['34900000011', '34900000012', '34900000013', '34900000014'];
    banco.tabelas.wa_mensagens = tels.map((t, i) => mensagem(200 + i, `55${t}`));
    gerador.tabelas.agendamentos = tels.map((t, i) => card(50 + i, 'Diego', {
      cliente_telefone: t, created_at: iso(-(40 - i * 10) * MIN),
    }));
  }

  it('para quando o orçamento acaba, anda cards_visto_ate só até o último card feito e renova a cada card', async () => {
    cenario();
    let consultas = 0;
    const renovar = vi.fn(async () => true);
    // orçamento para depois de dois cards: a 3ª pergunta já diz "esgotado"
    const esgotado = (): boolean => ++consultas > 3;   // 1ª chamada é a da entrada
    const r = await reidratarCardsNovos(INST, { ate: iso(-3 * 60 * MIN), id: null }, T0, 30_000, iso(0), { esgotado, renovar });
    expect(r.incompleta).toBe(true);
    expect(r.conversasGravadas).toBe(2);
    expect(banco.tabela('caixa_conversa')).toHaveLength(2);
    expect(renovar).toHaveBeenCalledTimes(2);
    expect(r.cardsVistoAte).toBe(iso(-30 * MIN));    // o 2º card (criado -30 min); os outros voltam na próxima

    // a rodada seguinte, sem limite, termina o resto sem refazer os dois primeiros
    const r2 = await reidratarCardsNovos(INST, { ate: r.cardsVistoAte, id: r.cardsVistoId }, T0 + MIN, 30_000, iso(MIN));
    expect(r2.incompleta).toBe(false);
    expect(r2.conversasGravadas).toBe(2);
    expect(banco.tabela('caixa_conversa')).toHaveLength(4);
  });

  it('arrendamento perdido no meio (renovar devolve false): para na hora', async () => {
    cenario();
    const renovar = vi.fn(async () => false);
    const r = await reidratarCardsNovos(INST, { ate: iso(-3 * 60 * MIN), id: null }, T0, 30_000, iso(0), { esgotado: () => false, renovar });
    expect(r.incompleta).toBe(true);
    expect(r.conversasGravadas).toBe(1);
    expect(renovar).toHaveBeenCalledTimes(1);
    expect(r.cardsVistoAte).toBe(iso(-40 * MIN));
  });

  it('dentro da sincronização a reidratação renova o arrendamento a cada card', async () => {
    cenario();
    banco.tabelas.caixa_cursor = [{ instancia: INST, ultimo_id: 1000, cards_visto_ate: iso(-3 * 60 * MIN), arrendado_ate: null, arrendado_por: null, sem_card_contagem: 0 }];
    await rodarSyncCaixa({ agora: T0 });
    const renovacoes = banco.escritas.filter((e) => e.tabela === 'caixa_cursor' && e.tipo === 'update'
      && e.payload && e.payload.arrendado_ate !== null && e.payload.arrendado_ate !== undefined);
    // 1 do arrendamento inicial + 4 cards renovados
    expect(renovacoes.length).toBeGreaterThanOrEqual(5);
    expect(banco.tabela('caixa_conversa')).toHaveLength(4);
    expect(banco.tabela('caixa_cursor')[0]!.arrendado_por).toBeNull();
  });
});
