import { describe, it, expect, vi, beforeEach } from 'vitest';

// A cadência dos cards solares parados: o tick inteiro, com as dependências trocadas (nada toca banco nem linha).
const inserts: Array<{ key: string; value: any }> = [];
const deletes: string[] = [];
let erroNoClaim: { code?: string } | null = null;
vi.mock('../utils/supabase', () => ({
  supabase: {
    from: () => ({
      insert: async (r: any) => { if (erroNoClaim) return { error: erroNoClaim }; inserts.push({ key: r.key, value: r.value }); return { error: null }; },
      delete: () => ({ eq: async (_c: string, k: string) => { deletes.push(k); return { error: null }; } }),
    }),
  },
}));
vi.mock('../utils/supabaseGerador', () => ({ supabaseGerador: { from: () => ({}) } }));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('../services/agents/zapiClient', () => ({ sendFrio: vi.fn(async () => true) }));
vi.mock('../services/agents/whatsapp/pausaHumana', () => ({
  podeFalarComLead: vi.fn(async () => ({ pode: true })), registrarBloqueio: vi.fn(async () => undefined),
}));

import {
  runSolarCadenciaTick, dentroDaJanelaDaCadencia, depsReais, type DepsCadencia, type Msg,
} from '../services/io/solarCadenciaParados';
import { COTA_POR_DIA, type CardParado, type ToqueEnviado } from '../services/io/solarCadenciaRegras';

const DIA = 24 * 3_600_000;
// quarta-feira 16/12/2026, 12:00 de Brasília (tarde) e 10:00 (manhã)
const TARDE = new Date('2026-12-16T15:00:00Z');
const MANHA = new Date('2026-12-16T13:00:00Z');
const parado = (dias: number, base = TARDE): string => new Date(base.getTime() - dias * DIA).toISOString();

const card = (id: number, diasParado: number, extra: Partial<CardParado> = {}): CardParado => ({
  id, status: 'nao_atendeu', quando: parado(diasParado), created_at: parado(diasParado + 1), vendedor_nome: 'Giovanna', created_by: 'lp_solar',
  observacao: null, cliente_nome: 'Maria Silva', cliente_telefone: `3499900${String(1000 + id)}`, ...extra,
});

interface Cenario {
  cards: CardParado[]; toques: Record<number, ToqueEnviado[]>; reagenda: number[]; conversas: Record<string, Msg[]>; suprimidos: string[];
  cota: number | null; teto: boolean; espaco: boolean; pausa: boolean; claim: 'ok' | 'ja' | 'erro'; envio: 'ok' | 'calado' | 'falha'; whats: Record<string, string>;
}
const novo = (): Cenario => ({
  cards: [], toques: {}, reagenda: [], conversas: {}, suprimidos: [], cota: 0, teto: true, espaco: true, pausa: true, claim: 'ok', envio: 'ok',
  whats: { giovanna: '5534988887777', nilce: '5534977776666' },
});
const enviados: Array<{ tel: string; mensagem: string }> = [];
const claims: string[] = [];
const apagados: string[] = [];
const conversasLidas: string[] = [];

function deps(c: Cenario): DepsCadencia {
  return {
    cards: async () => c.cards,
    toques: async () => new Map(Object.entries(c.toques).map(([id, t]) => [Number(id), t])),
    reagenda: async () => new Set(c.reagenda),
    whats: async () => new Map(Object.entries(c.whats)),
    cotaDoDia: async () => c.cota,
    teto: async () => c.teto,
    espacamento: async () => c.espaco,
    suprimido: async (tel) => c.suprimidos.includes(tel),
    conversa: async (chave) => { conversasLidas.push(chave); return { msgs: c.conversas[chave] ?? [], completa: true }; },
    podeFalar: async () => c.pausa,
    claim: async (chave) => { if (c.claim === 'ok') claims.push(chave); return c.claim; },
    apagarClaim: async (chave) => { apagados.push(chave); },
    enviar: async (tel, mensagem) => {
      if (c.envio === 'falha') throw new Error('z-api fora');
      if (c.envio === 'calado') return false;
      enviados.push({ tel, mensagem }); return true;
    },
  };
}
const rodar = (c: Cenario, extra: { dry?: boolean; agora?: Date } = {}) => runSolarCadenciaTick({ agora: TARDE, ...extra }, deps(c));

beforeEach(() => { enviados.length = 0; claims.length = 0; apagados.length = 0; conversasLidas.length = 0; inserts.length = 0; deletes.length = 0; erroNoClaim = null; delete process.env.SOLAR_CADENCIA_OFF; });

describe('o que sai e como sai', () => {
  it('manda o toque 1 de um card parado há 2 dias, com o nome do cliente, a consultora e o WhatsApp dela, numa mensagem só', async () => {
    const c = novo(); c.cards = [card(10, 2)];
    const r = await rodar(c);
    expect(r).toMatchObject({ ok: true, enviou: true, vencidos: 1, candidatos: 1 });
    expect(enviados).toHaveLength(1);
    expect(enviados[0]!.mensagem).toBe('Boa tarde, Maria!\n\nSou a Duda, assistente virtual da Irmãos na Obra. Vi sua simulação de energia solar. Quem faz o seu estudo é a Giovanna, (34) 98888-7777. Ela te chama de manhã ou de tarde? Se não quiser receber estas mensagens, é só responder PARAR.');
    expect(claims).toEqual(['solar_cadencia_sent:10:0']);
  });

  it('antes do meio-dia a saudação é Bom dia, e o card da Nilce sai com o número da Nilce', async () => {
    const c = novo(); c.cards = [card(11, 2, { vendedor_nome: 'Nilce' })];
    await rodar(c, { agora: MANHA });
    expect(enviados[0]!.mensagem.startsWith('Bom dia, Maria!')).toBe(true);
    expect(enviados[0]!.mensagem).toContain('Nilce, (34) 97777-6666');
  });

  it('o card com um dia cravado de parado já vence; o de menos de 1 dia não', async () => {
    const c = novo(); c.cards = [card(1, 0.5)];
    expect(await rodar(c)).toMatchObject({ enviou: false, motivo: 'nada_vencido', puladas: { ainda_nao_venceu: 1 } });
    c.cards = [card(1, 1)];
    expect((await rodar(c)).enviou).toBe(true);
  });

  it('o 2º toque (dia 3) sai com o texto 2 e o carimbo n=1', async () => {
    const c = novo(); c.cards = [card(5, 4)]; c.toques = { 5: [{ n: 0, em: TARDE.getTime() - 3 * DIA }] };
    await rodar(c);
    expect(claims).toEqual(['solar_cadencia_sent:5:1']);
    expect(enviados[0]!.mensagem).toContain('Com a sua conta de luz, o estudo sai do tamanho do seu consumo');
  });

  it('card com mais de 365 dias parado não recebe nada', async () => {
    const c = novo(); c.cards = [card(7, 400)];
    expect(await rodar(c)).toMatchObject({ enviou: false, puladas: { mais_de_365_dias: 1 } });
  });

  it('card com mais de 30 dias no primeiro toque salta: T1 agora e o carimbo marca o salto', async () => {
    const c = novo(); c.cards = [card(8, 90)];
    let valor: any = null;
    await runSolarCadenciaTick({ agora: TARDE }, { ...deps(c), claim: async (_k, v) => { valor = v; return 'ok'; } });
    expect(enviados[0]!.mensagem).toContain('Sou a Duda');
    expect(valor).toMatchObject({ card: 8, n: 0, texto: 'T1', salto: true });
  });
});

describe('quem fica de fora', () => {
  it('Thiago, Diego, eletroposto, mudo e status que encerra não recebem; a rodada diz o que sobrou', async () => {
    const c = novo();
    c.cards = [
      card(1, 5, { vendedor_nome: 'Thiago' }), card(2, 5, { vendedor_nome: 'Diego' }), card(3, 5, { created_by: 'lp_eletroposto' }),
      card(4, 5, { observacao: 'LP SOLAR QUIZ · SAIU SEM MARCAR · MUDO' }), card(5, 5, { status: 'fez_orcamento' }), card(6, 5, { status: 'sem_interesse' }),
      card(7, 5, { status: 'cancelado' }), card(8, 5, { status: 'perdido' }), card(9, 5, { status: 'fechou' }),
    ];
    const r = await rodar(c);
    expect(r).toMatchObject({ candidatos: 0, enviou: false, motivo: 'nenhum_card' });
    expect(enviados).toEqual([]);
  });

  it('telefone em whatsapp_suppression (PARAR) fica fora; supressão que não dá para ler também (falha fechada)', async () => {
    const c = novo(); c.cards = [card(1, 5)]; c.suprimidos = ['34999001001'];
    expect(await rodar(c)).toMatchObject({ enviou: false, puladas: { suprimido: 1 } });
    const base = novo(); base.cards = [card(1, 5)];
    const r = await runSolarCadenciaTick({ agora: TARDE }, { ...deps(base), suprimido: async () => 'erro' });
    expect(r).toMatchObject({ enviou: false, puladas: { supressao_ilegivel: 1 } });
  });

  it('pausa humana (a consultora está na conversa) segura o toque e não reserva nada', async () => {
    const c = novo(); c.cards = [card(1, 5)]; c.pausa = false;
    expect(await rodar(c)).toMatchObject({ enviou: false, puladas: { pausa_humana: 1 } });
    expect(claims).toEqual([]);
  });

  it('card que a reagenda ainda trabalha fica fora; fora da janela de 21 dias dela, a cadência assume', async () => {
    const c = novo(); c.cards = [card(1, 5)]; c.reagenda = [1];
    expect(await rodar(c)).toMatchObject({ enviou: false, puladas: { reagenda_trabalhando: 1 } });
    c.cards = [card(1, 40)];
    expect((await rodar(c)).enviou).toBe(true);
  });

  it('o cliente que respondeu depois que o card parou nunca mais recebe', async () => {
    const c = novo(); c.cards = [card(1, 5)];
    c.conversas['3499001001'] = [{ from_me: false, autor: 'lead', momment: parado(2) }];
    expect(await rodar(c)).toMatchObject({ enviou: false, puladas: { cliente_respondeu: 1 } });
  });

  it('resposta ANTES de o card parar não conta', async () => {
    const c = novo(); c.cards = [card(1, 5)];
    c.conversas['3499001001'] = [{ from_me: false, autor: 'lead', momment: parado(9) }];
    expect((await rodar(c)).enviou).toBe(true);
  });

  it('a linha falou com o telefone nas últimas 48 h (qualquer robô ou pessoa): o toque espera; passadas as 48 h, sai', async () => {
    const c = novo(); c.cards = [card(1, 5)];
    c.conversas['3499001001'] = [{ from_me: true, autor: 'robo', momment: new Date(TARDE.getTime() - 47 * 3_600_000).toISOString() }];
    expect(await rodar(c)).toMatchObject({ enviou: false, puladas: { linha_falou_em_48h: 1 } });
    c.conversas['3499001001'] = [{ from_me: true, autor: 'equipe', momment: new Date(TARDE.getTime() - 49 * 3_600_000).toISOString() }];
    expect((await rodar(c)).enviou).toBe(true);
  });

  it('conversa que não deu para ler por inteiro: ninguém é tocado (falha fechada)', async () => {
    const c = novo(); c.cards = [card(1, 5)];
    const r = await runSolarCadenciaTick({ agora: TARDE }, { ...deps(c), conversa: async () => ({ msgs: [], completa: false }) });
    expect(r).toMatchObject({ enviou: false, puladas: { conversa_ilegivel: 1 } });
  });

  it('sem o WhatsApp da consultora o toque não sai (a mensagem depende dele)', async () => {
    const c = novo(); c.cards = [card(1, 5)]; c.whats = {};
    expect(await rodar(c)).toMatchObject({ enviou: false, puladas: { sem_whats_da_consultora: 1 } });
  });
});

describe('o ritmo', () => {
  it('só sai de segunda a sábado, das 9h às 18h de Brasília, sem feriado', async () => {
    const c = novo(); c.cards = [card(1, 5)];
    const casos: Array<[string, boolean]> = [
      ['2026-12-16T11:59:00Z', false],   // 08:59 de quarta
      ['2026-12-16T12:00:00Z', true],    // 09:00
      ['2026-12-16T20:59:00Z', true],    // 17:59
      ['2026-12-16T21:00:00Z', false],   // 18:00 (a janela da Base vai até 20h, o corte da cadência é 18h)
      ['2026-12-19T15:00:00Z', true],    // sábado
      ['2026-12-20T15:00:00Z', false],   // domingo
      ['2026-12-25T15:00:00Z', false],   // Natal
    ];
    for (const [iso, esperado] of casos) {
      expect(dentroDaJanelaDaCadencia(new Date(iso)), iso).toBe(esperado);
    }
    const r = await runSolarCadenciaTick({ agora: new Date('2026-12-16T11:00:00Z') }, deps(c));
    expect(r).toMatchObject({ enviou: false, motivo: 'fora_da_janela' });
    expect(claims).toEqual([]);
  });

  it('1 envio por rodada, o card mais recente primeiro', async () => {
    const c = novo(); c.cards = [card(1, 20), card(2, 3), card(3, 10)];
    const r = await rodar(c);
    expect(r).toMatchObject({ vencidos: 3, enviou: true });
    expect(enviados).toHaveLength(1);
    expect(claims[0]).toMatch(/^solar_cadencia_sent:2:/);
  });

  it('cota própria de 10 por dia: com 10 já enviados hoje não sai; com 9 sai', async () => {
    const c = novo(); c.cards = [card(1, 5)];
    expect(COTA_POR_DIA).toBe(10);
    c.cota = 10;
    expect(await rodar(c)).toMatchObject({ enviou: false, motivo: 'cota_do_dia' });
    c.cota = 9;
    expect((await rodar(c)).enviou).toBe(true);
    c.cota = null;
    expect(await rodar(c)).toMatchObject({ enviou: false, motivo: 'cota_ilegivel' });
  });

  it('respeita o teto do frio e o espaçamento da linha', async () => {
    const c = novo(); c.cards = [card(1, 5)];
    c.teto = false; expect(await rodar(c)).toMatchObject({ enviou: false, motivo: 'teto_da_linha' });
    c.teto = true; c.espaco = false; expect(await rodar(c)).toMatchObject({ enviou: false, motivo: 'espacamento' });
    expect(enviados).toEqual([]);
  });

  it('o estoque antigo drena sozinho: uma rodada manda um e deixa o resto para as próximas, sem rajada', async () => {
    const c = novo(); c.cards = Array.from({ length: 35 }, (_, i) => card(100 + i, 2 + i % 25));
    let enviadosNoTotal = 0;
    for (let rodada = 0; rodada < 3; rodada++) {
      const antes = enviados.length;
      await rodar(c);
      expect(enviados.length - antes).toBe(1);
      enviadosNoTotal++;
      // o card que saiu ganha o carimbo, como o banco faria
      const id = Number(claims[claims.length - 1]!.split(':')[1]);
      c.toques[id] = [{ n: 0, em: TARDE.getTime() }];
    }
    expect(new Set(claims).size).toBe(enviadosNoTotal);
  });

  it('o kill-switch SOLAR_CADENCIA_OFF=1 desliga tudo, mas o dry ainda mostra a lista', async () => {
    const c = novo(); c.cards = [card(1, 5)];
    process.env.SOLAR_CADENCIA_OFF = '1';
    expect(await rodar(c)).toMatchObject({ enviou: false, motivo: 'desligado' });
    expect((await rodar(c, { dry: true })).previa).toHaveLength(1);
  });
});

describe('o claim e o envio', () => {
  it('claim já existente (23505: outro tick pegou): não envia e passa para o próximo card', async () => {
    const c = novo(); c.cards = [card(1, 5), card(2, 8)]; c.claim = 'ja';
    const r = await rodar(c);
    expect(r).toMatchObject({ enviou: false, puladas: { ja_reivindicado: 2 } });
    expect(enviados).toEqual([]);
  });

  it('falha no claim para a rodada sem enviar', async () => {
    const c = novo(); c.cards = [card(1, 5), card(2, 8)]; c.claim = 'erro';
    expect(await rodar(c)).toMatchObject({ ok: false, enviou: false, erros: 1 });
    expect(enviados).toEqual([]);
  });

  it('se o envio falha, o claim é apagado (o toque volta para a fila) e a rodada para', async () => {
    const c = novo(); c.cards = [card(1, 5), card(2, 8)]; c.envio = 'falha';
    const r = await rodar(c);
    expect(r).toMatchObject({ ok: false, enviou: false, erros: 1 });
    expect(apagados).toEqual(['solar_cadencia_sent:1:0']);
  });

  it('se o envio sai calado (pausa humana dentro do sendFrio), o claim é apagado e nada conta', async () => {
    const c = novo(); c.cards = [card(1, 5)]; c.envio = 'calado';
    expect(await rodar(c)).toMatchObject({ enviou: false, puladas: { envio_calado: 1 } });
    expect(apagados).toEqual(['solar_cadencia_sent:1:0']);
  });

  it('o claim real é um INSERT em system_state: 23505 vira "ja", outro erro vira "erro", e o salto fica gravado no valor', async () => {
    const real = depsReais();
    expect(await real.claim('solar_cadencia_sent:9:0', { card: 9, n: 0, salto: true })).toBe('ok');
    expect(inserts[0]).toMatchObject({ key: 'solar_cadencia_sent:9:0', value: { card: 9, n: 0, salto: true } });
    erroNoClaim = { code: '23505' };
    expect(await real.claim('solar_cadencia_sent:9:0', {})).toBe('ja');
    erroNoClaim = { code: '08006' };
    expect(await real.claim('solar_cadencia_sent:9:0', {})).toBe('erro');
    await real.apagarClaim('solar_cadencia_sent:9:0');
    expect(deletes).toEqual(['solar_cadencia_sent:9:0']);
  });

  it('o telefone cru nunca vai para o carimbo: só a chave de contato (DDD + 8 dígitos)', async () => {
    const c = novo(); c.cards = [card(1, 5)];
    let valor: any = null;
    await runSolarCadenciaTick({ agora: TARDE }, { ...deps(c), claim: async (_k, v) => { valor = v; return 'ok'; } });
    expect(valor.tk).toBe('3499001001');
    expect(JSON.stringify(valor)).not.toContain('34999001001');
  });
});

describe('o dry', () => {
  it('devolve a lista do que sairia, com a mensagem pronta, sem claim e sem envio, mesmo fora da janela e com a cota cheia', async () => {
    const c = novo(); c.cards = [card(1, 5), card(2, 12, { vendedor_nome: 'Nilce' })]; c.cota = 10;
    const r = await runSolarCadenciaTick({ dry: true, agora: new Date('2026-12-20T03:00:00Z') }, deps(c));
    expect(r.ok).toBe(true);
    expect(r.previa).toHaveLength(2);
    expect(r.previa![0]).toMatchObject({ card: 1, dona: 'Giovanna', n: 0, texto: 'T1' });
    expect(r.previa![0]!.mensagem).toContain('(34) 98888-7777');
    expect(r.travas).toEqual({ janela: false, cotaDoDia: 10 });
    expect(enviados).toEqual([]);
    expect(claims).toEqual([]);
  });
});
