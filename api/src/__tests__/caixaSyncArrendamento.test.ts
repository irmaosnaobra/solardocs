import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Arrendamento da sincronização da caixa (duas rodadas simultâneas: só uma processa) e o ponto único
// de "quem escreveu". Banco simulado em memória, dados inventados.

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./caixaSyncFake')).bancoPrincipal }));
vi.mock('../utils/supabaseGerador', async () => ({
  geradorComServiceKey: false,
  supabaseGerador: (await import('./caixaSyncFake')).bancoGerador,
}));
vi.mock('../routes/geradorCaixa', () => ({ instanciaIO: () => 'INST-TESTE' }));

import { bancoPrincipal as banco, bancoGerador as gerador } from './caixaSyncFake';
import { arrendar, gravarProgresso } from '../services/caixa/arrendamento';
import { rodarSyncCaixa, tentarSyncCurta, zerarIntervaloCurta } from '../services/caixa/sync';
import { aplicarLinhas, autorDaLinha, type CardCaixa, type LinhaSync } from '../services/caixa/conversaDaLinha';

const INST = 'INST-TESTE';
const T0 = Date.parse('2026-12-20T15:00:00.000Z');
const iso = (ms: number): string => new Date(T0 + ms).toISOString();
const MIN = 60_000;

beforeEach(() => { banco.zerar(); gerador.zerar(); zerarIntervaloCurta(); process.env.CAIXA_SYNC_ON = '1'; });
afterEach(() => { delete process.env.CAIXA_SYNC_ON; vi.restoreAllMocks(); });

describe('arrendamento', () => {
  it('duas rodadas simultâneas: só uma processa', async () => {
    banco.tabelas.wa_mensagens = [{
      id: 1, telefone: '5534900000001', is_group: false, from_me: false, from_api: null, chat_name: 'Contato Teste',
      sender_name: 'Contato Teste', tipo: 'texto', texto: 'oi', momment: iso(-10 * MIN), criado_em: iso(-10 * MIN), instancia: INST,
    }];
    gerador.tabelas.agendamentos = [{
      id: 1, vendedor_nome: 'diego', cliente_nome: 'Contato Teste', cliente_telefone: '34900000001', status: 'agendado',
      created_at: iso(-180 * MIN), created_by: 'lp_solar',
    }];
    const [a, b] = await Promise.all([rodarSyncCaixa({ agora: T0 }), rodarSyncCaixa({ agora: T0 })]);
    const rodaram = [a, b].filter((r) => r.rodou);
    const ocupadas = [a, b].filter((r) => r.motivo === 'arrendamento_ocupado');
    expect(rodaram).toHaveLength(1);
    expect(ocupadas).toHaveLength(1);
    expect(banco.tabela('caixa_conversa')).toHaveLength(1);
    expect(banco.tabela('caixa_cursor')[0]!.arrendado_por).toBeNull();
  });

  it('arrendamento vencido é retomado; vigente de outro dono bloqueia', async () => {
    banco.tabelas.caixa_cursor = [{ instancia: INST, ultimo_id: 5, cards_visto_ate: null, arrendado_ate: iso(30_000), arrendado_por: 'outro', sem_card_contagem: 0 }];
    expect(await arrendar(INST, 'eu', T0)).toBeNull();                 // vale até T0 + 30 s
    const c = await arrendar(INST, 'eu', T0 + 31_000);                 // venceu
    expect(c).toMatchObject({ ultimo_id: 5, arrendado_por: 'eu' });
    expect(await arrendar(INST, 'terceiro', T0 + 32_000)).toBeNull();  // agora é do "eu"
  });

  it('só quem tem o arrendamento grava o progresso', async () => {
    banco.tabelas.caixa_cursor = [{ instancia: INST, ultimo_id: 5, cards_visto_ate: null, arrendado_ate: iso(30_000), arrendado_por: 'eu', sem_card_contagem: 0 }];
    expect(await gravarProgresso(INST, 'intruso', { ultimo_id: 99 }, { agora: T0 })).toBe(false);
    expect(banco.tabela('caixa_cursor')[0]!.ultimo_id).toBe(5);
    expect(await gravarProgresso(INST, 'eu', { ultimo_id: 9 }, { agora: T0, soltar: true })).toBe(true);
    expect(banco.tabela('caixa_cursor')[0]).toMatchObject({ ultimo_id: 9, arrendado_por: null, arrendado_ate: null });
  });

  it('criar o cursor nunca zera um cursor que já existe', async () => {
    banco.tabelas.caixa_cursor = [{ instancia: INST, ultimo_id: 777, cards_visto_ate: null, arrendado_ate: null, arrendado_por: null, sem_card_contagem: 4 }];
    await arrendar(INST, 'eu', T0);
    expect(banco.tabela('caixa_cursor')).toHaveLength(1);
    expect(banco.tabela('caixa_cursor')[0]).toMatchObject({ ultimo_id: 777, sem_card_contagem: 4 });
  });

  it('tentarSyncCurta nunca lança: ocupado, desligada ou banco fora', async () => {
    banco.tabelas.caixa_cursor = [{ instancia: INST, ultimo_id: 0, cards_visto_ate: null, arrendado_ate: new Date(Date.now() + 60_000).toISOString(), arrendado_por: 'outro', sem_card_contagem: 0 }];
    await expect(tentarSyncCurta()).resolves.toBeUndefined();          // arrendamento ocupado: volta quieta
    expect(banco.tabela('caixa_cursor')[0]!.arrendado_por).toBe('outro');
    zerarIntervaloCurta();
    banco.falhar = 'caixa_cursor';
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(tentarSyncCurta()).resolves.toBeUndefined();
    delete process.env.CAIXA_SYNC_ON;
    zerarIntervaloCurta();
    await expect(tentarSyncCurta()).resolves.toBeUndefined();
  });
});

describe('aplicarLinhas (parte pura)', () => {
  const card: CardCaixa = { id: 7, vendedor_nome: ' Diego ', cliente_nome: 'Contato Teste', cliente_telefone: '34900000001', status: 'agendado', created_at: iso(-60 * MIN), created_by: 'lp_solar' };
  const ctx = { chave: '3400000001', instancia: INST, telefone: '5534900000001', cards: [card], agoraIso: iso(0) };
  const linha = (id: number, min: number, extra: Partial<LinhaSync> = {}): LinhaSync => ({
    id, telefone: '5534900000001', is_group: false, from_me: false, from_api: null, chat_name: 'Contato Teste', sender_name: 'Contato Teste',
    tipo: 'texto', texto: `m${id}`, momment: iso(-min * MIN), ...extra,
  });

  it('autorDaLinha: cliente, robô e humano (celular, inclusive com from_api nulo)', () => {
    expect(autorDaLinha({ from_me: false, from_api: null })).toBe('cliente');
    expect(autorDaLinha({ from_me: true, from_api: true })).toBe('robo');
    expect(autorDaLinha({ from_me: true, from_api: false })).toBe('humano');
    expect(autorDaLinha({ from_me: true, from_api: null })).toBe('humano');
  });

  it('o estado só avança: linha mais velha que a última gravada não o altera', () => {
    const r1 = aplicarLinhas(null, [linha(1, 30), linha(3, 10)], ctx)!;
    expect(r1).toMatchObject({ ultima_msg_id: 3, sem_resposta_desde: iso(-30 * MIN), donos_dica: ['diego'], vertical: 'solar' });
    const velha = linha(2, 20, { from_me: true, from_api: true });
    expect(aplicarLinhas(r1, [velha], ctx)).toBeNull();
  });

  it('conversa nova só com reação não vira linha', () => {
    expect(aplicarLinhas(null, [linha(1, 5, { tipo: 'reacao' })], ctx)).toBeNull();
  });

  it('o card cancelado mais novo não esconde o agendado mais velho', () => {
    const cancelado: CardCaixa = { ...card, id: 9, status: 'cancelado', vendedor_nome: 'giovanna', created_at: iso(-10 * MIN), created_by: 'eletroposto_lp' };
    const r = aplicarLinhas(null, [linha(1, 5)], { ...ctx, cards: [card, cancelado] })!;
    expect(r).toMatchObject({ card_id: '7', vertical: 'solar' });
  });

  it('dono_dica_em só muda quando o conjunto de donos muda', () => {
    const r1 = aplicarLinhas(null, [linha(1, 30)], { ...ctx, agoraIso: iso(0) })!;
    const r2 = aplicarLinhas(r1, [linha(2, 5, { from_me: true, from_api: true })], { ...ctx, agoraIso: iso(5 * MIN) })!;
    expect(r2.dono_dica_em).toBe(iso(0));
    const outro = { ...card, vendedor_nome: 'nilce', created_at: iso(-1 * MIN) };
    const r3 = aplicarLinhas(r2, [linha(3, 2)], { ...ctx, cards: [card, outro], agoraIso: iso(8 * MIN) })!;
    expect(r3).toMatchObject({ donos_dica: ['diego', 'nilce'], dono_dica_em: iso(8 * MIN) });
  });
});
