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
let linhasGerador: any[] = [];
const consultasGerador: Array<{ coluna: string; valores: string[] }> = [];
vi.mock('../utils/supabaseGerador', () => ({
  supabaseGerador: {
    from: () => ({
      select: () => ({
        in: (coluna: string, valores: string[]) => { consultasGerador.push({ coluna, valores }); return { limit: async () => ({ data: linhasGerador, error: null }) }; },
      }),
    }),
  },
}));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('../services/agents/zapiClient', () => ({ sendFrio: vi.fn(async () => true) }));
vi.mock('../services/agents/whatsapp/pausaHumana', () => ({
  podeFalarComLead: vi.fn(async () => ({ pode: true })), registrarBloqueio: vi.fn(async () => undefined),
}));

import {
  runSolarCadenciaTick, dentroDaJanelaDaCadencia, depsReais, type DepsCadencia, type Msg,
} from '../services/io/solarCadenciaParados';
import { COTA_POR_DIA, cardTiraOTelefone, type CardParado, type ToqueEnviado } from '../services/io/solarCadenciaRegras';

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
  outros: Record<string, Array<Pick<CardParado, 'status' | 'vendedor_nome' | 'created_by'>>>; outrosIlegiveis: boolean;
  cards: CardParado[]; toques: Record<string, ToqueEnviado[]>; mudos: string[]; mudosIlegiveis: boolean; erroDeEnvio: Error | null; reagenda: number[]; conversas: Record<string, Msg[]>; suprimidos: string[];
  cota: number | null; teto: boolean; espaco: boolean; pausa: boolean; claim: 'ok' | 'ja' | 'erro'; envio: 'ok' | 'calado' | 'falha'; whats: Record<string, string>;
}
const novo = (): Cenario => ({
  outros: {}, outrosIlegiveis: false, cards: [], toques: {}, mudos: [], mudosIlegiveis: false, erroDeEnvio: null, reagenda: [], conversas: {}, suprimidos: [], cota: 0, teto: true, espaco: true, pausa: true, claim: 'ok', envio: 'ok',
  whats: { giovanna: '5534988887777', nilce: '5534977776666', diego: '5534966665555' },
});
const enviados: Array<{ tel: string; mensagem: string }> = [];
const claims: string[] = [];
const apagados: string[] = [];
const conversasLidas: string[] = [];

function deps(c: Cenario): DepsCadencia {
  return {
    cards: async () => c.cards,
    vetados: async (chaves) => (c.outrosIlegiveis ? null : new Set(chaves.filter(k => (c.outros[k] ?? []).some(cardTiraOTelefone)))),
    toques: async () => new Map(Object.entries(c.toques)),
    mudos: async () => (c.mudosIlegiveis ? null : (tel: string) => c.mudos.includes(tel)),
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
      if (c.erroDeEnvio) throw c.erroDeEnvio;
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
    expect(claims).toEqual(['solar_cadencia_sent:3499001010:0']);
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
    const c = novo(); c.cards = [card(5, 4)]; c.toques = { '3499001005': [{ n: 0, em: TARDE.getTime() - 3 * DIA }] };
    await rodar(c);
    expect(claims).toEqual(['solar_cadencia_sent:3499001005:1']);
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
  it('Thiago, eletroposto (do Diego também), mudo e status que encerra não recebem; a rodada diz o que sobrou', async () => {
    const c = novo();
    c.cards = [
      card(1, 5, { vendedor_nome: 'Thiago' }), card(2, 5, { vendedor_nome: 'Diego', created_by: 'lp_eletroposto' }), card(3, 5, { created_by: 'lp_eletroposto' }),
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
    expect(claims[0]).toMatch(/^solar_cadencia_sent:3499001002:/);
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
      const chave = claims[claims.length - 1]!.split(':')[1]!;
      c.toques[chave] = [{ n: 0, em: TARDE.getTime() }];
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
  it('claim já existente (23505: outra rodada pegou): não envia e PARA a rodada, sem tentar o próximo card', async () => {
    const c = novo(); c.cards = [card(1, 5), card(2, 8)]; c.claim = 'ja';
    const r = await rodar(c);
    expect(r).toMatchObject({ enviou: false, puladas: { ja_reivindicado: 1 } });
    expect(enviados).toEqual([]);
  });

  it('falha no claim para a rodada sem enviar', async () => {
    const c = novo(); c.cards = [card(1, 5), card(2, 8)]; c.claim = 'erro';
    expect(await rodar(c)).toMatchObject({ ok: false, enviou: false, erros: 1 });
    expect(enviados).toEqual([]);
  });

  it('se o envio falha COM CERTEZA (linha em cooldown), o claim é apagado (o toque volta para a fila) e a rodada para', async () => {
    const c = novo(); c.cards = [card(1, 5), card(2, 8)]; c.erroDeEnvio = new Error('linha em cooldown por 15 min');
    const r = await rodar(c);
    expect(r).toMatchObject({ ok: false, enviou: false, erros: 1 });
    expect(apagados).toEqual(['solar_cadencia_sent:3499001001:0']);
  });

  it('falha CERTA (linha em cooldown, credencial ausente, 4xx do destino) apaga o claim; timeout, rede ou resposta desconhecida MANTÊM o claim e contam como enviado', async () => {
    for (const msg of ['linha em cooldown por 15 min', 'credenciais Z-API ausentes', 'Z-API HTTP 400: phone invalid']) {
      apagados.length = 0;
      const c = novo(); c.cards = [card(1, 5)]; c.erroDeEnvio = new Error(msg);
      const r = await rodar(c);
      expect(r, msg).toMatchObject({ enviou: false, erros: 1 });
      expect(apagados, msg).toEqual(['solar_cadencia_sent:3499001001:0']);
    }
    for (const msg of ['timeout de 8s', 'fetch failed', 'Z-API HTTP 502', 'resposta estranha']) {
      apagados.length = 0; claims.length = 0;
      const c = novo(); c.cards = [card(1, 5), card(2, 8)]; c.erroDeEnvio = new Error(msg);
      const r = await rodar(c);
      expect(r, msg).toMatchObject({ enviou: true, erros: 1, motivo: 'envio_incerto' });
      expect(apagados, msg).toEqual([]);
      expect(claims, msg).toHaveLength(1);   // a rodada para: não tenta outro card depois de um envio incerto
    }
  });

  it('se o envio sai calado (pausa humana dentro do sendFrio), o claim é apagado e nada conta', async () => {
    const c = novo(); c.cards = [card(1, 5)]; c.envio = 'calado';
    expect(await rodar(c)).toMatchObject({ enviou: false, puladas: { envio_calado: 1 } });
    expect(apagados).toEqual(['solar_cadencia_sent:3499001001:0']);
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

describe('mudo: espera e sai quando libera', () => {
  it('telefone mudo (3 toques em 60 dias sem sinal de vida) NÃO sai, não reserva nada e NÃO é descartado da cadência', async () => {
    const c = novo(); c.cards = [card(1, 5)]; c.mudos = ['34999001001'];
    expect(await rodar(c)).toMatchObject({ enviou: false, vencidos: 1, puladas: { mudo_espera: 1 } });
    expect(claims).toEqual([]);
    // a janela de 60 dias liberou: o mesmo card, no mesmo toque, sai
    c.mudos = [];
    expect((await rodar(c)).enviou).toBe(true);
    expect(claims).toEqual(['solar_cadencia_sent:3499001001:0']);
  });

  it('o mudo não leva o card ao fim: o próximo da fila que não é mudo sai', async () => {
    const c = novo(); c.cards = [card(1, 5), card(2, 9)]; c.mudos = ['34999001001'];
    await rodar(c);
    expect(claims[0]).toMatch(/^solar_cadencia_sent:3499001002:/);
  });

  it('mudos que não deu para ler (falha fechada): ninguém é tocado', async () => {
    const c = novo(); c.cards = [card(1, 5)]; c.mudosIlegiveis = true;
    expect(await rodar(c)).toMatchObject({ enviou: false, puladas: { mudo_ilegivel: 1 } });
  });
});

describe('o mesmo telefone em vários cards', () => {
  const dupla = (): CardParado[] => [card(1, 8, { cliente_telefone: '34999001001' }), card(2, 3, { cliente_telefone: '(34) 99900-1001' })];

  it('um card por telefone (o mais recente): a lista não duplica e o T1 com PARAR sai UMA vez', async () => {
    const c = novo(); c.cards = dupla();
    const r = await rodar(c);
    expect(r).toMatchObject({ candidatos: 2, vencidos: 1, enviou: true, puladas: { card_duplicado: 1 } });
    expect(enviados).toHaveLength(1);
    expect(claims).toEqual(['solar_cadencia_sent:3499001001:0']);
    expect(conversasLidas).toEqual(['3499001001']);
  });

  it('o toque é contado por telefone: depois do T1, o próximo é o T2 mesmo com 2 cards, e nunca volta ao T1', async () => {
    const c = novo(); c.cards = dupla();
    c.toques = { '3499001001': [{ n: 0, em: TARDE.getTime() - 3 * DIA }] };
    await rodar(c);
    expect(claims).toEqual(['solar_cadencia_sent:3499001001:1']);
    expect(enviados[0]!.mensagem).toContain('Com a sua conta de luz');
    expect(enviados[0]!.mensagem).not.toContain('PARAR');
  });

  it('se o card da vez muda (o mais recente é outro), a sequência continua do toque em que estava, sem voltar ao T1', async () => {
    const c = novo();
    c.toques = { '3499001001': [{ n: 0, em: TARDE.getTime() - 9 * DIA }, { n: 1, em: TARDE.getTime() - 5 * DIA }] };
    c.cards = [card(1, 20, { cliente_telefone: '34999001001' })];   // até aqui o card 1 era o da vez: T1 e T2 já saíram por ele
    c.cards = [...c.cards, card(2, 8, { cliente_telefone: '34999001001' })];   // aparece um card mais novo do mesmo número e passa a ser o da vez
    await rodar(c);
    expect(claims).toEqual(['solar_cadencia_sent:3499001001:2']);
    expect(enviados[0]!.mensagem).toContain('fotos de obras que a gente já entregou');
    expect(enviados[0]!.mensagem).not.toContain('PARAR');
  });

  it('o card da vez leva o próprio id no valor do carimbo (o aviso de resposta à consultora usa o card)', async () => {
    const c = novo(); c.cards = dupla();
    let valor: any = null;
    await runSolarCadenciaTick({ agora: TARDE }, { ...deps(c), claim: async (_k, v) => { valor = v; return 'ok'; } });
    expect(valor).toMatchObject({ card: 2, n: 0, tk: '3499001001' });
  });
});

describe('o telefone com outro card que o tira da cadência', () => {
  const um = (): Cenario => { const c = novo(); c.cards = [card(1, 8, { cliente_telefone: '34999001001' })]; return c; };

  it('(a) outro card em status que andou ou encerrou (fez_orcamento, fechou, perdido...) tira o telefone', async () => {
    for (const status of ['fez_orcamento', 'proposta_apresentada', 'fechou', 'fechou_concorrente', 'sem_interesse', 'cancelado', 'perdido']) {
      const c = um(); c.outros['3499001001'] = [{ status: 'nao_atendeu', vendedor_nome: 'Giovanna', created_by: 'lp_solar' }, { status, vendedor_nome: 'Giovanna', created_by: 'lp_solar' }];
      const r = await rodar(c);
      expect(r.enviou, status).toBe(false);
      expect(r.puladas.telefone_com_outro_card, status).toBe(1);
    }
    expect(enviados).toHaveLength(0); expect(claims).toHaveLength(0);
  });

  it('(b) outro card com dono Thiago tira o telefone; o do Diego não (desde 24/12/2026); eletroposto do Diego tira', async () => {
    const c = um(); c.outros['3499001001'] = [{ status: 'agendado', vendedor_nome: 'Thiago', created_by: 'lp_solar' }];
    const r = await rodar(c);
    expect(r.enviou).toBe(false);
    expect(r.puladas.telefone_com_outro_card).toBe(1);
    expect(enviados).toHaveLength(0);
    const ep = um(); ep.outros['3499001001'] = [{ status: 'agendado', vendedor_nome: 'Diego', created_by: 'lp_eletroposto' }];
    const r2 = await rodar(ep);
    expect(r2.enviou).toBe(false);
    expect(r2.puladas.telefone_com_outro_card).toBe(1);
    const dg = um(); dg.outros['3499001001'] = [{ status: 'agendado', vendedor_nome: 'Diego', created_by: 'lp_solar' }];
    expect((await rodar(dg)).enviou).toBe(true);
  });

  it('o card do Diego recebe a cadência com o WhatsApp dele e o texto masculino; o do Diego sem WhatsApp não sai', async () => {
    const c = novo(); c.cards = [card(1, 8, { vendedor_nome: 'Diego', cliente_telefone: '34999001001' })];
    const r = await rodar(c);
    expect(r.enviou).toBe(true);
    expect(enviados[0]!.mensagem).toContain('Quem faz o seu estudo é o Diego, (34) 96666-5555. Ele te chama');
    expect(claims).toEqual(['solar_cadencia_sent:3499001001:0']);
    const sem = novo(); sem.whats = { giovanna: '5534988887777', nilce: '5534977776666' };
    sem.cards = [card(2, 8, { vendedor_nome: 'Diego', cliente_telefone: '34999002002' })];
    const r2 = await rodar(sem);
    expect(r2.enviou).toBe(false);
    expect(r2.puladas.sem_whats_da_consultora).toBe(1);
  });

  it('(c) outro card de eletroposto (qualquer origem da família) tira o telefone', async () => {
    for (const origem of ['lp_eletroposto', 'manychat_eletroposto', 'prosp_eletroposto']) {
      const c = um(); c.outros['3499001001'] = [{ status: 'nao_atendeu', vendedor_nome: 'Giovanna', created_by: origem }];
      const r = await rodar(c);
      expect(r.enviou, origem).toBe(false);
      expect(r.puladas.telefone_com_outro_card, origem).toBe(1);
    }
    expect(enviados).toHaveLength(0);
  });

  it('só duplicata parada das duas consultoras (nao_atendeu/agendado, solar) não tira: o telefone segue na cadência', async () => {
    const c = um(); c.outros['3499001001'] = [{ status: 'agendado', vendedor_nome: 'Nilce', created_by: 'manychat' }];
    const r = await rodar(c);
    expect(r.enviou).toBe(true);
  });

  it('um telefone vetado não impede os outros da rodada', async () => {
    const c = novo(); c.cards = [card(1, 8, { cliente_telefone: '34999001001' }), card(2, 8, { cliente_telefone: '34999002002' })];
    c.outros['3499001001'] = [{ status: 'fechou', vendedor_nome: 'Giovanna', created_by: 'lp_solar' }];
    const r = await rodar(c);
    expect(r).toMatchObject({ enviou: true, puladas: { telefone_com_outro_card: 1 } });
    expect(claims).toEqual(['solar_cadencia_sent:3499002002:0']);
  });

  it('leitura dos outros cards falhou (falha fechada): nada sai, nada é reivindicado', async () => {
    const c = um(); c.outrosIlegiveis = true;
    const r = await rodar(c);
    expect(r).toMatchObject({ ok: false, enviou: false, motivo: 'erro_vetos' });
    expect(enviados).toHaveLength(0); expect(claims).toHaveLength(0);
  });
});

describe('o veto lê pelo telefone normalizado', () => {
  it('um outro card gravado com hífen, parêntese e DDI é achado pela coluna telefone_norm, numa consulta por lote de 25', async () => {
    consultasGerador.length = 0;
    linhasGerador = [
      { id: 9, status: 'fechou', vendedor_nome: 'Giovanna', created_by: 'lp_solar', cliente_telefone: '+55 (34) 99900-1001', telefone_norm: '3499001001' },
      { id: 8, status: 'agendado', vendedor_nome: 'Nilce', created_by: 'manychat', cliente_telefone: '34 9 9900 2002', telefone_norm: '3499002002' },
    ];
    const chaves = ['3499001001', '3499002002', ...Array.from({ length: 28 }, (_, i) => `34${String(10000000 + i)}`)];
    const vet = await depsReais().vetados(chaves);
    expect([...vet!]).toEqual(['3499001001']);
    expect(consultasGerador.map(q => [q.coluna, q.valores.length])).toEqual([['telefone_norm', 25], ['telefone_norm', 5]]);
    linhasGerador = [];
  });
});

describe('a fila não trava', () => {
  it('20 cards mudos mais novos e 1 card livre mais antigo: o livre sai', async () => {
    const c = novo();
    c.cards = [...Array.from({ length: 20 }, (_, i) => card(100 + i, 3, { cliente_telefone: `3499800${String(1000 + i)}` })), card(1, 20, { cliente_telefone: '34999001001' })];
    c.mudos = c.cards.slice(0, 20).map(x => String(x.cliente_telefone));
    const r = await rodar(c);
    expect(r).toMatchObject({ enviou: true, vencidos: 21, puladas: { mudo_espera: 20 } });
    expect(claims).toEqual(['solar_cadencia_sent:3499001001:0']);
  });

  it('20 cards seguros pela conversa de 48 h no topo não prendem o livre mais antigo', async () => {
    const c = novo();
    c.cards = [...Array.from({ length: 20 }, (_, i) => card(100 + i, 3, { cliente_telefone: `3499800${String(1000 + i)}` })), card(1, 20, { cliente_telefone: '34999001001' })];
    for (const x of c.cards.slice(0, 20)) c.conversas[`34${String(x.cliente_telefone).slice(-8)}`] = [{ from_me: true, autor: 'robo', momment: new Date(TARDE.getTime() - 3_600_000).toISOString() }];
    const r = await rodar(c);
    expect(r.enviou).toBe(true);
    expect(claims).toEqual(['solar_cadencia_sent:3499001001:0']);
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
