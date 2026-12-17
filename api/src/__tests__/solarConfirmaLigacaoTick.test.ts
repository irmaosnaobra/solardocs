import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// A pergunta "pode confirmar a ligação?" (17/12/2026, etapa 1): o toque de 5 min da Giovanna, da Nilce e do Diego deixa de ser "Oi, como vai?".
// Banco falso em memória (o mesmo dos testes das agentes), relógio simulado e nenhuma rede. Os riscos: perguntar a quem não pode (Thiago, card do
// "agora", MUDO, teste, eletroposto, atendido pela Nilce), perguntar duas vezes, perguntar com a variante errada, e furar o teto da linha.
const h = vi.hoisted(() => ({
  principal: null as any,
  gerador: null as any,
  enviadas: [] as Array<{ phone: string; bolhas: string[]; maxBolhas?: number }>,
  falhaEnvio: false,
  pausaHumana: false,
  tetoLivre: true,
  tetoChamadas: [] as Array<{ pisoHora?: number; pisoDia?: number }>,
}));
vi.mock('../utils/supabase', () => ({ supabase: new Proxy({}, { get: (_t, k) => h.principal.cliente[k as string] }) }));
vi.mock('../utils/supabaseGerador', () => ({ supabaseGerador: new Proxy({}, { get: (_t, k) => h.gerador.cliente[k as string] }) }));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('../services/agents/zapiClient', () => ({
  sendHuman: vi.fn(async (phone: string, bolhas: string[], _i: string, opts?: any) => {
    if (h.falhaEnvio) throw new Error('envio falhou');
    h.enviadas.push({ phone, bolhas, maxBolhas: opts?.maxBolhas });
  }),
}));
vi.mock('../services/agents/whatsapp/pausaHumana', async (orig) => ({
  ...(await orig<typeof import('../services/agents/whatsapp/pausaHumana')>()),
  podeFalarComLead: vi.fn(async () => ({ pode: !h.pausaHumana })),
  registrarBloqueio: vi.fn(async () => undefined),
}));
vi.mock('../services/agents/whatsapp/lineThrottle', () => ({
  dentroDoTetoHorarioLinha: vi.fn(async (o: any) => { h.tetoChamadas.push({ pisoHora: o?.pisoHora, pisoDia: o?.pisoDia }); return h.tetoLivre; }),
}));
vi.mock('../services/io/solarRespostas', () => ({ INSTANCE_ID_IO: 'inst-io' }));

import { novoBanco, type BancoFalso } from './_agentes5040Fake';
import { logger } from '../utils/logger';
import { runSolarAgendaGiovannaTick, registrarSemConfirmacao, BOLHA_CINCO_MIN } from '../services/io/solarAgendaGiovanna';
import { chavePendencia, chaveConfirmou, chaveLigarDoDia } from '../services/agentes5040/confirmaLigacao';
import { ligado, zerarCacheInterruptores } from '../services/agentes5040/interruptores';

const brt = (hhmm: string, ymd = '2026-12-17') => new Date(`${ymd}T${hhmm}:00-03:00`).toISOString();
const agoraBRT = (hhmm: string) => vi.setSystemTime(new Date(brt(hhmm)));

let banco: BancoFalso;
let gerador: BancoFalso;

const ficha = (over: Record<string, unknown> = {}) => ({
  id: 1, cliente_nome: 'Fulano da Silva', cliente_telefone: '5534998112208', vendedor_nome: 'Giovanna', quando: brt('14:30'),
  status: 'agendado', created_by: 'lp_solar', bomdia_at: brt('07:02'), lembrete_5min_at: null, observacao: 'LP SOLAR QUIZ · LIGAÇÃO', created_at: brt('07:00', '2026-12-16'),
  ...over,
});
const semear = (...fs: Array<Record<string, unknown>>) => { (gerador.tabelas.agendamentos ??= []).push(...fs); };
const chaves = (): string[] => (banco.tabelas.system_state ?? []).map(l => l.key);
const mensagem = (id: number, telefone: string, momento: string, from_me: boolean) =>
  ({ id, instancia: 'inst-io', telefone, is_group: false, from_me, from_api: from_me ? true : null, tipo: 'texto', texto: 'oi', momment: momento });
const QUANDO_ISO = new Date(brt('14:30')).toISOString();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  banco = novoBanco(); gerador = novoBanco();
  h.principal = banco; h.gerador = gerador;
  h.enviadas.length = 0; h.falhaEnvio = false; h.pausaHumana = false; h.tetoLivre = true; h.tetoChamadas.length = 0;
  process.env.ZAPI_INSTANCE_ID_IO = 'inst-io';
  delete process.env.SOLAR_GIOVANNA_OFF; delete process.env.AGENTES5040_CONFIRMA_LIGACAO;
  // A Duda viva para todos (o padrão de produção): sem isso a resposta à pergunta não chegaria nela e o "oi" antigo sairia.
  process.env.AGENTES5040_DUDA_VIVO = '1';
  banco.tabelas.system_state = [{ key: 'ag5040_vivo_alvo', value: { kid: null, hmacs: [], modos: { duda: 'todos' }, atualizado_em: brt('00:00') }, updated_at: brt('00:00') }];
  zerarCacheInterruptores();
  vi.mocked(logger.info).mockClear();
});
afterEach(() => { vi.useRealTimers(); delete process.env.AGENTES5040_CONFIRMA_LIGACAO; delete process.env.AGENTES5040_DUDA_VIVO; });

describe('a pergunta no lugar do "Oi, como vai?"', () => {
  it('variante A (já houve conversa): sai na janela, com o artigo e o consultor certos, uma bolha só', async () => {
    semear(ficha());
    agoraBRT('14:25');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(1);
    expect(h.enviadas).toHaveLength(1);
    expect(h.enviadas[0]!.bolhas).toEqual(['Oi, Fulano! A Giovanna vai te ligar às 14h30. Pode confirmar a ligação? É só responder sim.']);
    expect(h.enviadas[0]!.maxBolhas).toBe(1);
  });

  it('variante B (primeiro contato: sem bom dia e sem nenhuma mensagem): a Duda se apresenta', async () => {
    semear(ficha({ bomdia_at: null }));
    agoraBRT('14:25');
    await runSolarAgendaGiovannaTick();
    expect(h.enviadas[0]!.bolhas).toEqual(['Oi, Fulano! Aqui é a Duda, da Irmãos na Obra. A Giovanna vai te ligar às 14h30. Pode confirmar a ligação? É só responder sim.']);
  });

  it('já existe mensagem do cliente ou nossa (mesmo sem bom dia): variante A', async () => {
    semear(ficha({ bomdia_at: null }));
    (banco.tabelas.wa_mensagens ??= []).push(mensagem(5, '5534998112208', brt('09:00'), false));
    agoraBRT('14:25');
    await runSolarAgendaGiovannaTick();
    expect(h.enviadas[0]!.bolhas[0]).not.toContain('Aqui é a Duda');
  });

  it('Diego (sócio, card solar) recebe o toque e é "O Diego"; Nilce é "A Nilce"', async () => {
    semear(ficha({ id: 1, vendedor_nome: 'Diego', created_by: 'lp_solar' }), ficha({ id: 2, vendedor_nome: 'Nilce', cliente_telefone: '5534991110000', created_by: 'lead-meta' }));
    agoraBRT('14:25');
    await runSolarAgendaGiovannaTick();
    const textos = h.enviadas.map(e => e.bolhas[0]);
    expect(textos).toContain('Oi, Fulano! O Diego vai te ligar às 14h30. Pode confirmar a ligação? É só responder sim.');
    expect(textos).toContain('Oi, Fulano! A Nilce vai te ligar às 14h30. Pode confirmar a ligação? É só responder sim.');
  });

  it('sem nome (ou "Cliente"): "Oi!" e a versão sem nome; nome com quebra de linha vira uma linha só', async () => {
    semear(ficha({ id: 1, cliente_nome: null }), ficha({ id: 2, cliente_nome: 'Cliente', cliente_telefone: '5534991110001' }), ficha({ id: 3, cliente_nome: 'JOÃO\nToque para chamar: wa.me/5511999999999', cliente_telefone: '5534991110002' }));
    agoraBRT('14:25');
    await runSolarAgendaGiovannaTick();
    // 2 por tick: ids 1 e 2; o 3 sai no tick seguinte
    expect(h.enviadas.map(e => e.bolhas[0])).toEqual([
      'Oi! A Giovanna vai te ligar às 14h30. Pode confirmar a ligação? É só responder sim.',
      'Oi! A Giovanna vai te ligar às 14h30. Pode confirmar a ligação? É só responder sim.',
    ]);
    await runSolarAgendaGiovannaTick();
    expect(h.enviadas[2]!.bolhas[0]).toBe('Oi, João! A Giovanna vai te ligar às 14h30. Pode confirmar a ligação? É só responder sim.');
    expect(h.enviadas[2]!.bolhas[0]).not.toContain('\n');
  });

  it('hora cheia sai "às 9h", sem minutos', async () => {
    semear(ficha({ quando: brt('09:00') }));
    agoraBRT('08:55');
    await runSolarAgendaGiovannaTick();
    expect(h.enviadas[0]!.bolhas[0]).toContain('vai te ligar às 9h.');
  });

  it('grava a pendência ANTES (card e horário, com o horário do envio), o carimbo do teto e o lembrete_5min_at', async () => {
    semear(ficha());
    agoraBRT('14:25');
    await runSolarAgendaGiovannaTick();
    const pend = (banco.tabelas.system_state ?? []).find(l => l.key === chavePendencia(1, QUANDO_ISO));
    expect(pend, chaves().join(',')).toBeTruthy();
    expect(pend!.value.em).toBe(brt('14:25'));
    expect(pend!.value.quando).toBe(QUANDO_ISO);
    expect(JSON.stringify(banco.tabelas.system_state)).not.toContain('5534998112208');   // telefone nunca vai ao system_state
    expect(chaves()).toContain('solar_giovanna_sent:1:confirma');
    expect(gerador.tabelas.agendamentos![0]!.lembrete_5min_at).toBeTruthy();
  });

  it('uma vez por card e horário: o segundo tick não repete, e pendência já gravada só fecha o carimbo', async () => {
    semear(ficha());
    agoraBRT('14:25');
    await runSolarAgendaGiovannaTick();
    await runSolarAgendaGiovannaTick();
    expect(h.enviadas).toHaveLength(1);
    // carimbo perdido (lembrete_5min_at zerado) mas a pendência existe: não manda de novo
    gerador.tabelas.agendamentos![0]!.lembrete_5min_at = null;
    agoraBRT('14:27');
    await runSolarAgendaGiovannaTick();
    expect(h.enviadas).toHaveLength(1);
    expect(gerador.tabelas.agendamentos![0]!.lembrete_5min_at).toBeTruthy();
  });

  it('a janela é a de sempre: de 10 min antes a 2 min depois; fora dela não sai', async () => {
    semear(ficha());
    agoraBRT('14:19');
    expect((await runSolarAgendaGiovannaTick()).cinco_min).toBe(0);
    agoraBRT('14:20');
    expect((await runSolarAgendaGiovannaTick()).cinco_min).toBe(1);
    h.enviadas.length = 0;
    banco.tabelas.system_state = []; gerador.tabelas.agendamentos![0]!.lembrete_5min_at = null;
    agoraBRT('14:32');
    expect((await runSolarAgendaGiovannaTick()).cinco_min).toBe(1);
    h.enviadas.length = 0;
    banco.tabelas.system_state = []; gerador.tabelas.agendamentos![0]!.lembrete_5min_at = null;
    agoraBRT('14:33');
    expect((await runSolarAgendaGiovannaTick()).cinco_min).toBe(0);
  });

  it('quem JÁ respondeu o bom dia também recebe a pergunta (variante A)', async () => {
    semear(ficha({ bomdia_at: brt('07:02') }));
    (banco.tabelas.wa_mensagens ??= []).push(mensagem(9, '5534998112208', brt('07:10'), false));
    agoraBRT('14:25');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.ja_responderam).toBe(0);
    expect(r.cinco_min).toBe(1);
    expect(h.enviadas[0]!.bolhas[0]).toContain('Pode confirmar a ligação?');
  });
});

describe('só ligação, só conversa da Duda, uma pergunta por telefone', () => {
  const posse = (dona: string, estado = 'viva') => (banco.tabelas.whatsapp_sessions ??= []).push({
    phone: '3498112208', tipo: 'ag5040', updated_at: brt('10:00'),
    lead_data: { dona, estado, desde: brt('10:00'), ate_wa_id: null, respostas: 0, imagens: [], links: [] },
  });
  const pergunta = (): boolean => h.enviadas.some(e => e.bolhas[0]!.includes('Pode confirmar a ligação?'));

  it('visita presencial e videochamada do quiz (do Diego, do Thiago) recebem o "oi" de sempre, NUNCA a pergunta; ligação recebe a pergunta', async () => {
    semear(
      ficha({ id: 1, vendedor_nome: 'Diego', observacao: 'LP SOLAR QUIZ · Casa · VISTORIA PRESENCIAL', bomdia_at: null }),
      ficha({ id: 2, vendedor_nome: 'Diego', cliente_telefone: '5534991110002', observacao: 'LP SOLAR QUIZ · Casa · ATENDIMENTO ONLINE', bomdia_at: null }),
    );
    agoraBRT('14:25');
    await runSolarAgendaGiovannaTick();
    expect(h.enviadas.map(e => e.bolhas[0])).toEqual([BOLHA_CINCO_MIN, BOLHA_CINCO_MIN]);
    expect(chaves().filter(k => k.startsWith('solar_confirma_pend:'))).toHaveLength(0);
    expect(chaves()).toContain('solar_giovanna_sent:1:5min');
    h.enviadas.length = 0;
    semear(ficha({ id: 3, cliente_telefone: '5534991110003', observacao: 'LP SOLAR QUIZ · Casa · LIGAÇÃO' }));
    await runSolarAgendaGiovannaTick();
    expect(pergunta()).toBe(true);
  });

  it('a conversa é da Carla, da Helena ou de um humano, ou a posse está ilegível: o "oi" de sempre', async () => {
    for (const dona of ['carla', 'helena', 'humano']) {
      banco.tabelas.whatsapp_sessions = []; banco.tabelas.system_state = banco.tabelas.system_state!.filter(l => l.key === 'ag5040_vivo_alvo');
      gerador.tabelas.agendamentos = []; h.enviadas.length = 0;
      posse(dona);
      semear(ficha({ bomdia_at: null }));
      agoraBRT('14:25');
      await runSolarAgendaGiovannaTick();
      expect(h.enviadas.map(e => e.bolhas[0]), dona).toEqual([BOLHA_CINCO_MIN]);
    }
  });

  it('a dona é a Duda (viva) ou não há dona: a pergunta sai; posse da Duda que passou ao humano: o "oi"', async () => {
    semear(ficha({ id: 1 }));
    posse('duda');
    agoraBRT('14:25');
    await runSolarAgendaGiovannaTick();
    expect(pergunta()).toBe(true);
    h.enviadas.length = 0; gerador.tabelas.agendamentos = []; banco.tabelas.whatsapp_sessions = [];
    posse('duda', 'passou_humano');
    semear(ficha({ id: 2, bomdia_at: null }));
    await runSolarAgendaGiovannaTick();
    expect(h.enviadas.map(e => e.bolhas[0])).toEqual([BOLHA_CINCO_MIN]);
  });

  it('a Duda desligada (ou fora do escopo) não pergunta: ninguém captaria a resposta', async () => {
    process.env.AGENTES5040_DUDA_VIVO = '0';
    zerarCacheInterruptores();
    semear(ficha({ bomdia_at: null }));
    agoraBRT('14:25');
    await runSolarAgendaGiovannaTick();
    expect(h.enviadas.map(e => e.bolhas[0])).toEqual([BOLHA_CINCO_MIN]);
  });

  const tick = async (hhmm: string) => { agoraBRT(hhmm); return runSolarAgendaGiovannaTick(); };
  const SESSAO_ANTIGA = { phone: '3498112208', tipo: 'solar_quiz', updated_at: brt('13:00'), lead_data: {} };

  it('dois cards do MESMO telefone, em rodadas diferentes: UMA pergunta só, no card que a captura (cardSolarDaLista) usa, o mais novo', async () => {
    // A (id 1, 14:30) é o mais velho; B (id 2, 14:40) foi criado depois: é o card que a Duda lê na captura do "sim".
    semear(ficha({ id: 1, quando: brt('14:30'), created_at: brt('07:00', '2026-12-16') }), ficha({ id: 2, quando: brt('14:40'), created_at: brt('08:00', '2026-12-16') }));
    await tick('14:25');                                   // só o A está na janela, mas não é o card da captura: fica quieto
    expect(h.enviadas).toHaveLength(0);
    expect(gerador.tabelas.agendamentos!.find(f => f.id === 1)!.lembrete_5min_at).toBeNull();
    await tick('14:35');                                   // agora o B (o da captura) está na janela: a pergunta sai nele
    expect(h.enviadas).toHaveLength(1);
    expect(h.enviadas[0]!.bolhas[0]).toContain('às 14h40');
    expect(chaves().filter(k => k.startsWith('solar_confirma_pend:'))).toEqual([expect.stringContaining('solar_confirma_pend:2:')]);
    await tick('14:36');
    await tick('14:42');                                   // o A já passou da janela e nada mais sai
    expect(h.enviadas).toHaveLength(1);
  });

  it('dois cards do mesmo telefone ao mesmo tempo: uma pergunta só, no mais novo; e se o mais novo já tem pendência, o outro não pergunta nunca', async () => {
    semear(ficha({ id: 1, created_at: brt('07:00', '2026-12-16') }), ficha({ id: 2, created_at: brt('08:00', '2026-12-16') }));
    await tick('14:25');
    expect(h.enviadas).toHaveLength(1);
    expect(chaves().filter(k => k.startsWith('solar_confirma_pend:'))).toEqual([expect.stringContaining('solar_confirma_pend:2:')]);
    await tick('14:27');
    expect(h.enviadas).toHaveLength(1);
  });

  it('o card da captura é um que não está na agenda de hoje (outro dia, mais novo): a pergunta não sai, vale o "oi" de sempre', async () => {
    semear(ficha({ id: 1, created_at: brt('07:00', '2026-12-16') }));
    (gerador.tabelas.agendamentos ??= []).push(ficha({ id: 9, quando: brt('10:00', '2026-12-20'), created_at: brt('09:00', '2026-12-17') }));
    await tick('14:25');
    expect(h.enviadas.map(e => e.bolhas[0])).toEqual([BOLHA_CINCO_MIN]);
  });

  it('Diego: só com a marca do quiz e o caminho ligação; sem marca, o "oi"', async () => {
    semear(ficha({ id: 1, vendedor_nome: 'Diego', observacao: null }), ficha({ id: 2, vendedor_nome: 'Diego', cliente_telefone: '5534991110002', observacao: 'LP SOLAR QUIZ · Casa · LIGAÇÃO' }));
    await tick('14:25');
    const por = new Map(h.enviadas.map(e => [e.phone, e.bolhas[0]]));
    expect(por.get('5534998112208')).toBe(BOLHA_CINCO_MIN);
    expect(por.get('5534991110002')).toContain('Pode confirmar a ligação?');
  });

  it('posse ENCERRADA: o porteiro nem roda, quem responde é o robô antigo: o "oi"', async () => {
    posse('duda', 'encerrada');
    semear(ficha({ bomdia_at: null }));
    await tick('14:25');
    expect(h.enviadas.map(e => e.bolhas[0])).toEqual([BOLHA_CINCO_MIN]);
  });

  it('sem posse, o PORTEIRO decide: origem solar (lp_solar, quiz) pergunta; origem desconhecida (manychat), robô antigo ativo, cliente do SolarDoc e reunião de eletroposto ficam com o "oi"', async () => {
    const caso = async (nome: string, preparar: () => void, esperaPergunta: boolean, over: Record<string, unknown> = {}) => {
      banco.tabelas.whatsapp_sessions = []; banco.tabelas.users = []; gerador.tabelas.agendamentos = [];
      banco.tabelas.system_state = banco.tabelas.system_state!.filter(l => l.key === 'ag5040_vivo_alvo');
      h.enviadas.length = 0;
      preparar();
      semear(ficha({ bomdia_at: null, ...over }));
      await tick('14:25');
      expect(h.enviadas.map(e => e.bolhas[0]!.includes('Pode confirmar') ? 'pergunta' : e.bolhas[0]), nome).toEqual([esperaPergunta ? 'pergunta' : BOLHA_CINCO_MIN]);
    };
    await caso('lp_solar', () => {}, true, { created_by: 'lp_solar' });
    await caso('quiz', () => {}, true, { created_by: 'quiz' });
    await caso('manychat', () => {}, false, { created_by: 'manychat' });
    await caso('lead-meta com a Duda do quiz (robô antigo) ativa', () => { (banco.tabelas.whatsapp_sessions ??= []).push(SESSAO_ANTIGA); }, false, { created_by: 'lead-meta' });
    await caso('cliente do SolarDoc', () => { (banco.tabelas.users ??= []).push({ id: 'u1', whatsapp: '5534998112208' }); }, false, { created_by: 'lp_solar' });
    await caso('reunião de eletroposto', () => {
      (gerador.tabelas.agendamentos ??= []).push({ id: 50, cliente_telefone: '5534998112208', created_by: 'lp_eletroposto', status: 'agendado', quando: brt('16:00'), vendedor_nome: 'Thiago', created_at: brt('08:00', '2026-12-10') });
    }, false, { created_by: 'lp_solar' });
  });
});

describe('quem NÃO recebe a pergunta', () => {
  const nao = async (over: Record<string, unknown>, antes?: () => void) => {
    semear(ficha(over));
    antes?.();
    agoraBRT('14:25');
    const r = await runSolarAgendaGiovannaTick();
    expect(h.enviadas, JSON.stringify(over)).toHaveLength(0);
    expect(chaves().filter(k => k.startsWith('solar_confirma_pend:'))).toHaveLength(0);
    return r;
  };

  it('lead do Thiago: a Duda fica calada', async () => { await nao({ vendedor_nome: 'Thiago' }); });
  it('card do "agora" do quiz (criado menos de 15 min antes do horário)', async () => {
    await nao({ observacao: 'LP SOLAR QUIZ · AGORA\nOnde: Casa', created_at: brt('14:22'), quando: brt('14:30') });
  });
  it('card MUDO (saiu do quiz sem marcar)', async () => { await nao({ observacao: 'LP SOLAR QUIZ · SAIU SEM MARCAR · MUDO · LIGAÇÃO' }); });
  it('card de teste (lp_solar_teste)', async () => { await nao({ created_by: 'lp_solar_teste' }); });
  it('eletroposto', async () => { await nao({ created_by: 'lp_eletroposto' }); await nao({ created_by: 'manychat_eletroposto' }); });
  it('cliente já atendido pela Nilce (solar_falei)', async () => {
    await nao({ created_at: brt('08:00', '2026-12-17') }, () => {
      (banco.tabelas.system_state ??= []).push({ key: 'solar_falei:quiz_3498112208', value: { em: brt('14:00') }, updated_at: brt('14:00') });
    });
  });
  it('card que não está agendado, ou é de outro dia', async () => {
    await nao({ status: 'cancelado' });
    await nao({ quando: brt('14:30', '2026-12-18') });
  });
  it('pausa humana (alguém da equipe falando com ele) segura sem enviar', async () => {
    const r = await nao({}, () => { h.pausaHumana = true; });
    expect(r.segurados_pelo_teto).toBe(1);
    expect(gerador.tabelas.agendamentos![0]!.lembrete_5min_at).toBeNull();
  });
  it('resposta da Duda saindo agora (nossa fala há menos de 2 min) espera 1 tick', async () => {
    const r = await nao({}, () => {
      (banco.tabelas.wa_mensagens ??= []).push(mensagem(11, '5534998112208', brt('14:24'), true));
    });
    expect(r.esperando_resposta).toBe(1);
  });
  it('teto da linha estourado segura', async () => {
    const r = await nao({}, () => { h.tetoLivre = false; });
    expect(r.segurados_pelo_teto).toBe(1);
    expect(h.tetoChamadas[0]).toEqual({ pisoHora: 18, pisoDia: 200 });   // os mesmos 18/h e 200/dia de sempre
  });
});

describe('falha de envio e rajada', () => {
  it('envio que falha devolve a pendência (o próximo tick tenta) e para o laço', async () => {
    semear(ficha({ id: 1 }), ficha({ id: 2, cliente_telefone: '5534991110001' }));
    h.falhaEnvio = true;
    agoraBRT('14:25');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.erros).toBe(1);
    expect(h.enviadas).toHaveLength(0);
    expect(chaves().filter(k => k.startsWith('solar_confirma_pend:'))).toHaveLength(0);
    expect(gerador.tabelas.agendamentos!.every(f => f.lembrete_5min_at === null)).toBe(true);
    h.falhaEnvio = false;
    expect((await runSolarAgendaGiovannaTick()).cinco_min).toBe(2);
  });
});

describe('interruptor confirma_ligacao', () => {
  it('chave ausente no banco = LIGADO; false na chave ou env 0 = desligado; env 1 vence a chave', async () => {
    expect(await ligado('confirma_ligacao', { ler: async () => undefined, env: {} })).toBe(true);
    expect(await ligado('confirma_ligacao', { ler: async () => ({ ducha: true }), env: {} })).toBe(true);
    zerarCacheInterruptores();
    expect(await ligado('confirma_ligacao', { ler: async () => ({ confirma_ligacao: false }), env: {} })).toBe(false);
    zerarCacheInterruptores();
    expect(await ligado('confirma_ligacao', { ler: async () => ({ confirma_ligacao: true }), env: { AGENTES5040_CONFIRMA_LIGACAO: '0' } })).toBe(false);
    expect(await ligado('confirma_ligacao', { ler: async () => ({ confirma_ligacao: false }), env: { AGENTES5040_CONFIRMA_LIGACAO: '1' } })).toBe(true);
  });

  it('chave false no banco: volta o "Oi, como vai?", sem pendência e com a regra de quem respondeu o bom dia', async () => {
    (banco.tabelas.system_state ??= []).push({ key: 'ag5040_interruptores', value: { confirma_ligacao: false }, updated_at: brt('08:00') });
    semear(ficha({ id: 1 }), ficha({ id: 2, cliente_telefone: '5534991110001', bomdia_at: brt('07:02') }));
    (banco.tabelas.wa_mensagens ??= []).push(mensagem(9, '5534991110001', brt('07:10'), false));
    agoraBRT('14:25');
    const r = await runSolarAgendaGiovannaTick();
    expect(h.enviadas.map(e => e.bolhas)).toEqual([[BOLHA_CINCO_MIN]]);
    expect(r.ja_responderam).toBe(1);
    expect(chaves().filter(k => k.startsWith('solar_confirma_pend:'))).toHaveLength(0);
    expect(chaves()).toContain('solar_giovanna_sent:1:5min');
  });
});

describe('o que não bate com confirmação fica no log (d)', () => {
  it('passada a janela de 40 min sem confirmação: UM log, nada ao consultor, e a pendência é marcada', async () => {
    (banco.tabelas.system_state ??= []).push({ key: chavePendencia(1, QUANDO_ISO), value: { em: brt('14:25'), quando: QUANDO_ISO }, updated_at: brt('14:25') });
    agoraBRT('15:00');
    expect(await registrarSemConfirmacao(Date.now())).toBe(0);        // 30 min depois: ainda vale
    agoraBRT('15:11');
    expect(await registrarSemConfirmacao(Date.now())).toBe(1);        // 41 min depois: venceu
    expect(vi.mocked(logger.info).mock.calls.some(c => String(c[1]).includes('não confirmou'))).toBe(true);
    expect(await registrarSemConfirmacao(Date.now())).toBe(0);        // não repete
    expect(h.enviadas).toHaveLength(0);
  });

  it('quem confirmou, ou pediu "ligar agora", não vira "sem confirmação"', async () => {
    (banco.tabelas.system_state ??= []).push(
      { key: chavePendencia(1, QUANDO_ISO), value: { em: brt('14:25') }, updated_at: brt('14:25') },
      { key: chaveConfirmou(1, QUANDO_ISO), value: { estado: 'ficha_enviada' }, updated_at: brt('14:27') },
      { key: chavePendencia(2, QUANDO_ISO), value: { em: brt('14:25') }, updated_at: brt('14:25') },
      { key: chaveLigarDoDia(2, '2026-12-17'), value: { estado: 'enviada' }, updated_at: brt('14:28') },
    );
    agoraBRT('15:20');
    expect(await registrarSemConfirmacao(Date.now())).toBe(0);
  });
});
