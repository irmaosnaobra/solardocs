import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Sincronização wa_mensagens → caixa_conversa (Fase 1.1), com banco simulado em memória.
// Tudo inventado: telefones 5534900000001 e parecidos, textos de brincadeira.
// Prova: lista branca (sem card não grava texto, só conta), idempotência, sobreposição com
// id fora de ordem e atraso mínimo, reidratar por telefone, e que só se escreve em `caixa_*`.

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./caixaSyncFake')).bancoPrincipal }));
vi.mock('../utils/supabaseGerador', async () => ({
  geradorComServiceKey: false,
  supabaseGerador: (await import('./caixaSyncFake')).bancoGerador,
}));
vi.mock('../routes/geradorCaixa', () => ({ instanciaIO: () => 'INST-TESTE' }));

import { bancoPrincipal as banco, bancoGerador as gerador } from './caixaSyncFake';
import { rodarSyncCaixa } from '../services/caixa/sync';

const INST = 'INST-TESTE';
const T0 = Date.parse('2026-12-20T15:00:00.000Z');
const iso = (offsetMs: number): string => new Date(T0 + offsetMs).toISOString();
const MIN = 60_000;

let seq = 0;
function msg(id: number, telefone: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  // `quando` (em ms antes de T0) vale para o momento da mensagem e para a entrada no banco.
  const quando = Number(extra.quando ?? 10 * MIN);
  const { quando: _q, ...resto } = extra;
  seq++;
  return {
    id, telefone, is_group: false, from_me: false, from_api: null, chat_name: 'Contato Teste', sender_name: 'Contato Teste',
    tipo: 'texto', texto: `mensagem ${id}`, media_url: null, momment: iso(-quando), criado_em: iso(-quando + 1000), instancia: INST,
    ...resto,
  };
}

function card(id: number, telefone: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, vendedor_nome: 'diego', cliente_nome: 'Contato Teste', cliente_telefone: telefone, status: 'agendado',
    created_at: iso(-3 * 60 * MIN), created_by: 'lp_solar', ...extra,
  };
}

const conversas = (): Array<Record<string, any>> => banco.tabela('caixa_conversa');
const cursor = (): Record<string, any> => banco.tabela('caixa_cursor')[0]!;

beforeEach(() => {
  banco.zerar(); gerador.zerar(); seq = 0;
  process.env.CAIXA_SYNC_ON = '1';
  delete process.env.CAIXA_SYNC_ATRASO_MS;
});
afterEach(() => { delete process.env.CAIXA_SYNC_ON; vi.restoreAllMocks(); });

describe('sincronização da caixa', () => {
  it('sem CAIXA_SYNC_ON nada roda e nada é escrito', async () => {
    delete process.env.CAIXA_SYNC_ON;
    banco.tabelas.wa_mensagens = [msg(1, '5534900000001')];
    gerador.tabelas.agendamentos = [card(1, '34900000001')];
    const r = await rodarSyncCaixa({ agora: T0 });
    expect(r).toMatchObject({ rodou: false, motivo: 'desligada' });
    expect(banco.escritas).toHaveLength(0);
  });

  it('lista branca: número sem card não grava texto, só conta; só escreve em caixa_*', async () => {
    banco.tabelas.wa_mensagens = [
      msg(1, '5534900000001', { texto: 'quero orcamento' }),
      msg(2, '5534900000002', { texto: 'segredo do sem card' }),
      msg(3, '5534900000002', { texto: 'outra do sem card' }),
    ];
    gerador.tabelas.agendamentos = [card(10, '34900000001', { created_by: 'eletroposto_lp' })];
    const r = await rodarSyncCaixa({ agora: T0 });
    expect(r.rodou).toBe(true);
    expect(conversas()).toHaveLength(1);
    expect(conversas()[0]).toMatchObject({
      chave: '3400000001', instancia: INST, vertical: 'eletroposto', card_id: '10', donos_dica: ['diego'],
      ultima_msg_autor: 'cliente', ultima_msg_trecho: 'quero orcamento', ultima_msg_id: 1,
    });
    // nada do número sem card chega a tabela nenhuma de caixa
    const tudo = JSON.stringify([banco.tabela('caixa_conversa'), banco.tabela('caixa_cursor')]);
    expect(tudo).not.toContain('segredo');
    expect(tudo).not.toContain('900000002');
    expect(cursor().sem_card_contagem).toBe(2);
    expect(cursor().ultimo_id).toBe(3);
    expect(cursor().arrendado_por).toBeNull();   // soltou o arrendamento
    expect(banco.escritas.every((e) => e.tabela.startsWith('caixa_'))).toBe(true);
    expect(gerador.escritas).toHaveLength(0);
  });

  it('ignora grupo e reação', async () => {
    banco.tabelas.wa_mensagens = [
      msg(1, '120363410228854732', { is_group: true }),
      msg(2, '5534900000001', { tipo: 'reacao', texto: '👍' }),
      msg(3, '5534900000001', { texto: 'oi' }),
    ];
    gerador.tabelas.agendamentos = [card(10, '34900000001')];
    await rodarSyncCaixa({ agora: T0 });
    expect(conversas()).toHaveLength(1);
    expect(conversas()[0]).toMatchObject({ ultima_msg_id: 3, ultima_msg_trecho: 'oi' });
    expect(cursor().sem_card_contagem).toBe(0);
  });

  it('idempotente: rodar de novo (e rebobinar o cursor) não muda a conversa', async () => {
    banco.tabelas.wa_mensagens = [
      msg(1, '5534900000001', { quando: 30 * MIN }),
      msg(2, '5534900000001', { quando: 29 * MIN, from_me: true, from_api: true, texto: 'resposta do robo' }),
      msg(3, '5534900000001', { quando: 20 * MIN, texto: 'e o preco?' }),
    ];
    gerador.tabelas.agendamentos = [card(10, '34900000001')];
    await rodarSyncCaixa({ agora: T0 });
    const antes = JSON.stringify(conversas());
    expect(conversas()[0]).toMatchObject({ ultima_msg_id: 3, ultima_msg_autor: 'cliente', sem_resposta_desde: iso(-20 * MIN) });

    // segunda rodada normal: nenhuma escrita em caixa_conversa
    banco.escritas = [];
    await rodarSyncCaixa({ agora: T0 + 5 * MIN });
    expect(banco.escritas.filter((e) => e.tabela === 'caixa_conversa')).toHaveLength(0);
    expect(JSON.stringify(conversas())).toBe(antes);

    // o mesmo lote de novo, do zero: mesma conversa
    cursor().ultimo_id = 0;
    await rodarSyncCaixa({ agora: T0 + 10 * MIN });
    expect(JSON.stringify(conversas())).toBe(antes);
  });

  it('sem_resposta_desde e janela_ate: resposta do robô zera a espera, janela é a última do cliente + 24 h', async () => {
    banco.tabelas.wa_mensagens = [
      msg(1, '5534900000001', { quando: 40 * MIN }),
      msg(2, '5534900000001', { quando: 35 * MIN, from_me: true, from_api: false, texto: 'respondi no celular' }),
    ];
    gerador.tabelas.agendamentos = [card(10, '34900000001')];
    await rodarSyncCaixa({ agora: T0 });
    expect(conversas()[0]).toMatchObject({
      ultima_msg_autor: 'humano', sem_resposta_desde: null,
      ultima_do_cliente_em: iso(-40 * MIN), janela_ate: iso(-40 * MIN + 24 * 60 * MIN),
    });
  });

  it('sobreposição: linha com id menor que confirma depois entra na rodada seguinte; linha nova demais espera', async () => {
    banco.tabelas.wa_mensagens = [
      msg(10, '5534900000001', { quando: 20 * MIN }),
      msg(12, '5534900000001', { quando: 19 * MIN }),
      msg(13, '5534900000001', { quando: 5000, criado_em: iso(-5000) }),   // entrou há 5 s: ainda não assentou
    ];
    gerador.tabelas.agendamentos = [card(10, '34900000001'), card(11, '34900000002', { cliente_nome: 'Outro Teste' })];
    await rodarSyncCaixa({ agora: T0 });
    expect(cursor().ultimo_id).toBe(12);            // não passou da linha 13
    expect(conversas()[0]!.ultima_msg_id).toBe(12);

    // o id 11 (outro contato) só confirmou depois; o 13 já assentou
    banco.tabelas.wa_mensagens.push(msg(11, '5534900000002', { quando: 19 * MIN, criado_em: iso(1000) }));
    await rodarSyncCaixa({ agora: T0 + MIN });
    expect(cursor().ultimo_id).toBe(13);
    const porChave = Object.fromEntries(conversas().map((c) => [c.chave, c]));
    expect(porChave['3400000002']).toBeTruthy();    // a linha 11 não se perdeu
    expect(porChave['3400000001']!.ultima_msg_id).toBe(13);
  });

  it('contagem de "sem card" não dobra com a sobreposição', async () => {
    banco.tabelas.wa_mensagens = [msg(1, '5534900000009'), msg(2, '5534900000009')];
    await rodarSyncCaixa({ agora: T0 });
    await rodarSyncCaixa({ agora: T0 + 3 * MIN });
    expect(cursor().sem_card_contagem).toBe(2);
  });

  it('LID mapeado entra na conversa do telefone; LID sem mapa não entra', async () => {
    banco.tabelas.wa_mensagens = [
      msg(1, '5534900000001', { quando: 30 * MIN }),
      msg(2, '123456789012345', { quando: 20 * MIN, from_me: true, from_api: false, texto: 'digitado no celular' }),
      msg(3, '987654321098765', { quando: 19 * MIN }),
    ];
    banco.tabelas.wa_lid_telefone = [{ lid: '123456789012345', telefone: '5534900000001', chave: '3400000001' }];
    gerador.tabelas.agendamentos = [card(10, '34900000001')];
    await rodarSyncCaixa({ agora: T0 });
    expect(conversas()).toHaveLength(1);
    expect(conversas()[0]).toMatchObject({ ultima_msg_id: 2, ultima_msg_autor: 'humano', sem_resposta_desde: null });
    expect(cursor().sem_card_contagem).toBe(1);     // o LID sem mapa não tem card
  });

  it('sem a coluna criado_em no banco, mede o atraso pelo momment', async () => {
    banco.semCriadoEm = true;
    banco.tabelas.wa_mensagens = [msg(1, '5534900000001')];
    gerador.tabelas.agendamentos = [card(10, '34900000001')];
    const r = await rodarSyncCaixa({ agora: T0 });
    expect(r.rodou).toBe(true);
    expect(conversas()).toHaveLength(1);
  });

  it('reidratar por telefone: card que nasce depois da mensagem puxa o histórico', async () => {
    banco.tabelas.caixa_cursor = [{ instancia: INST, ultimo_id: 100, cards_visto_ate: iso(-3 * 60 * MIN), arrendado_ate: null, arrendado_por: null, sem_card_contagem: 0 }];
    banco.tabelas.wa_mensagens = [
      msg(20, '5534900000003', { quando: 120 * MIN, texto: 'oi, quero saber' }),
      msg(21, '5534900000003', { quando: 119 * MIN, texto: 'alguem ai?' }),
    ];
    // card criado depois das mensagens, antes do atraso mínimo
    gerador.tabelas.agendamentos = [card(30, '34900000003', { created_at: iso(-10 * MIN), vendedor_nome: 'nilce' })];
    const r = await rodarSyncCaixa({ agora: T0 });
    expect(r.reidratadas).toBe(1);
    expect(conversas()).toHaveLength(1);
    expect(conversas()[0]).toMatchObject({
      chave: '3400000003', ultima_msg_id: 21, ultima_msg_trecho: 'alguem ai?', donos_dica: ['nilce'],
      sem_resposta_desde: iso(-120 * MIN), card_id: '30',
    });
    expect(cursor().cards_visto_ate).toBe(iso(-30_000));

    // rodar de novo: nada a reidratar, nada muda
    const antes = JSON.stringify(conversas());
    const r2 = await rodarSyncCaixa({ agora: T0 + 2 * MIN });
    expect(r2.reidratadas).toBe(0);
    expect(JSON.stringify(conversas())).toBe(antes);
  });

  it('primeira rodada só marca a hora de partida dos cards, sem reidratar nada', async () => {
    gerador.tabelas.agendamentos = [card(30, '34900000003', { created_at: iso(-10 * MIN) })];
    banco.tabelas.wa_mensagens = [];
    const r = await rodarSyncCaixa({ agora: T0 });
    expect(r.reidratadas).toBe(0);
    expect(cursor().cards_visto_ate).toBe(iso(-30_000));
  });

  it('erro de banco vira só o código, solta o arrendamento e não vaza telefone nem texto', async () => {
    const espiao = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    banco.tabelas.wa_mensagens = [msg(1, '5534900000001')];
    banco.falhar = 'wa_mensagens';
    const r = await rodarSyncCaixa({ agora: T0 });
    expect(r).toMatchObject({ rodou: false, motivo: 'erro', codigoErro: '08006' });
    expect(cursor().arrendado_por).toBeNull();
    const saida = JSON.stringify(espiao.mock.calls) + JSON.stringify(r);
    expect(saida).not.toContain('5511900000001');
    expect(saida).not.toContain('texto de cliente');
  });
});
