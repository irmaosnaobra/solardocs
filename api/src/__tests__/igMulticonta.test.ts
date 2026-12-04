import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Motor do Instagram com várias contas (02/12/2026). Sem rede, sem banco real: o banco é o falso em memória e o
// envio é espião. Cobre o que é novo (conta NEXUS, intervalo de DM, palavras_excluir, pausa humana, sequência,
// quick reply) e roda o que é de "qualquer conta" TAMBÉM com a conta padrão (IO), que vai trocar as linhas dela
// no banco depois do deploy. Os testes antigos (igBlindagem, igRoteamento…) seguem como estavam.

const IO = '17841475845665007';
const NX = '17841400099999999';
const OFF = '17841400011111111';

const h = vi.hoisted(() => {
  process.env.META_SYSTEM_USER_TOKEN = 'tk';
  process.env.IG_AUTOMACAO_ENABLED = 'true';
  return {
    envios: [] as { via: string; igId: string; alvo: string; token: string; payload: any }[],
    automacoes: [] as any[],
    segue: null as boolean | null,
    chamouSegue: 0,
  };
});

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./redesBancoFalso')).supabaseFalso }));
vi.mock('../utils/supabaseGerador', () => ({
  supabaseGerador: { from: () => ({ select: () => ({ eq: async () => ({ data: h.automacoes }) }) }) },
  geradorComServiceKey: false,
}));
vi.mock('../services/agenda/manychatLeadService', () => ({ ingestManychatLead: vi.fn(async () => ({ ok: true })) }));
vi.mock('../services/agents/zapiClient', () => ({ sendWhatsApp: vi.fn(), solardocViaIo: () => false }));
vi.mock('../services/io/prospeccaoConversaIg', () => ({ tratarRespostaProspeccao: vi.fn(async () => false) }));
vi.mock('../services/instagram/igIa', () => ({ responderComIa: vi.fn(async () => false), conversaAtiva: vi.fn(async () => false) }));
vi.mock('../services/instagram/igInteresse', () => ({ classificarInteresse: vi.fn(async () => false) }));
vi.mock('../services/instagram/igClient', async () => {
  const real = await vi.importActual<any>('../services/instagram/igClient');
  return {
    ...real,
    igEnv: () => ({ enabled: true, appId: 'a', appSecret: 's', redirectUri: '', verifyToken: '' }),
    getIgConfig: vi.fn(async () => ({ id: 1, access_token: 'tk-io', ig_user_id: '17841475845665007' })),
    sendPrivateReply: vi.fn(async (igId: string, alvo: string, payload: any, token: string) => {
      h.envios.push({ via: 'private_reply', igId, alvo, token, payload }); return { message_id: 'm-' + alvo };
    }),
    sendDM: vi.fn(async (igId: string, alvo: string, payload: any, token: string) => {
      h.envios.push({ via: 'dm', igId, alvo, token, payload }); return { message_id: 'm-' + alvo };
    }),
    replyToComment: vi.fn(async () => ({ id: 'r1' })),
    pessoaSegue: vi.fn(async () => { h.chamouSegue++; return h.segue; }),
  };
});

import { banco } from './redesBancoFalso';
import { handleComment, handleMessage, drainIgQueue, loadAutomations } from '../services/instagram/igEngine';
import { responderComIa } from '../services/instagram/igIa';
import { classificarInteresse } from '../services/instagram/igInteresse';
import { tratarRespostaProspeccao } from '../services/io/prospeccaoConversaIg';
import { sendWhatsApp } from '../services/agents/zapiClient';
import type { IgConta } from '../services/instagram/igClient';

const contaIO = (pausa: number | null = null): IgConta => ({ id: 1, ig_user_id: IO, token: 'tk-io', padrao: true, pausa_humano_horas: pausa });
const contaNX = (pausa: number | null = 12): IgConta => ({ id: 2, ig_user_id: NX, token: 'tk-nx', padrao: false, pausa_humano_horas: pausa, marca: 'nexus' });

const base = {
  nome: 'x', ativo: true, gatilhos: { dm: true }, palavras_chave: [], match_tipo: 'qualquer', post_id: null,
  respostas_publicas: [], dm_boas_vindas: 'Valeu! Aqui está.', botao_rotulo: 'Ver agora', link_url: 'https://nexus.example/carros',
  lembrete_texto: null, lembrete_horas: 24, prioridade: 100, midias: [], fallback: false, produto: null,
  gate_off: true,                                            // IO: sem porteiro, pra o teste olhar só a DM
};
const auto = (id: string, extra: Record<string, any> = {}) => ({ ...base, id, ...extra });

const fila = () => banco.tabelas.ig_queue ?? [];
const dms = () => fila().filter(r => r.tipo === 'dm');
const dm = (de = 'P1', mid = 'mid-' + Math.random()) => ({ sender: { id: de }, recipient: { id: 'x' }, message: { mid, text: 'oi' } });
const eco = (para: string, mid: string, dono: string) => ({ sender: { id: dono }, recipient: { id: para }, message: { mid, text: 'resposta da equipe', is_echo: true } });
const comentario = (id: string, texto = 'quero', de = 'P1') => ({ id, text: texto, from: { id: de, username: 'ana' }, media: { id: 'M1' } });
const aberta = (p: string) => ({ ig_user_id: p, last_reply_at: new Date().toISOString() });
const passado = '2000-01-01T00:00:00.000Z';

beforeEach(() => {
  banco.reiniciar();
  h.envios.length = 0; h.automacoes = []; h.segue = null; h.chamouSegue = 0;
  vi.mocked(responderComIa).mockClear(); vi.mocked(classificarInteresse).mockReset(); vi.mocked(classificarInteresse).mockResolvedValue(false); vi.mocked(tratarRespostaProspeccao).mockClear(); vi.mocked(sendWhatsApp).mockClear();
  process.env.IG_SPACING_MIN_MS = '0';
  process.env.IG_SPACING_MAX_MS = '0';
  delete process.env.IG_MAX_POR_HORA;
  delete process.env.IG_DM_MENU_ON;
  banco.tabelas.ig_config = [
    { id: 1, ig_user_id: IO, access_token: 'tk-io', ativo: true },
    { id: 2, ig_user_id: NX, access_token: 'tk-nx', ativo: true },
    { id: 3, ig_user_id: OFF, access_token: 'tk-off', ativo: false },
  ];
});
afterEach(() => { vi.useRealTimers(); });

// ── 2) loadAutomations separa as linhas por conta ────────────────────────────────────────────────────
describe('loadAutomations: cada conta vê só as linhas dela', () => {
  beforeEach(() => {
    h.automacoes = [auto('io-sem-dono'), auto('io-com-dono', { conta_ig_id: IO }), auto('nx', { conta_ig_id: NX }), auto('off', { conta_ig_id: OFF })];
  });
  it('conta padrão: sem dono ou do ig_user_id dela; nunca a da NEXUS', async () => {
    expect((await loadAutomations(contaIO())).map(a => a.id).sort()).toEqual(['io-com-dono', 'io-sem-dono']);
  });
  it('NEXUS: só as linhas dela; nunca a da IO nem a sem dono', async () => {
    expect((await loadAutomations(contaNX())).map(a => a.id)).toEqual(['nx']);
  });
  it('sem conta (Facebook): vale como a conta padrão (C13)', async () => {
    expect((await loadAutomations()).map(a => a.id).sort()).toEqual(['io-com-dono', 'io-sem-dono']);
  });
  it('evento da IO nunca dispara linha da NEXUS, e o da NEXUS nunca dispara a da IO', async () => {
    h.automacoes = [auto('nx', { conta_ig_id: NX }), auto('io-sem-dono', { gatilhos: { dm: false } })];
    await handleMessage(dm('P1'), contaIO());
    expect(dms()).toHaveLength(0);
    h.automacoes = [auto('io-sem-dono')];
    await handleMessage(dm('P2'), contaNX());
    expect(dms()).toHaveLength(0);
  });
});

// ── 4) intervalo_dm_horas: duas mensagens seguidas, um envio só (as duas contas) ─────────────────────
describe.each([['conta padrão (IO)', contaIO], ['NEXUS', contaNX]] as const)('intervalo_dm_horas — %s', (_nome, mk) => {
  const dono = (id: string, extra: Record<string, any> = {}) => auto(id, { ...(mk === contaNX ? { conta_ig_id: NX } : {}), ...extra });

  it('duas DMs seguidas da mesma pessoa viram UM envio', async () => {
    h.automacoes = [dono('a1', { intervalo_dm_horas: 24 })];
    await handleMessage(dm('P1'), mk());
    await handleMessage(dm('P1'), mk());
    expect(dms()).toHaveLength(1);
    expect((banco.tabelas.ig_events ?? []).some(e => e.tipo === 'dedup_pessoa')).toBe(true);
  });

  it('pessoa diferente recebe a dela; sem intervalo na linha o comportamento é o de sempre (as duas saem)', async () => {
    h.automacoes = [dono('a1', { intervalo_dm_horas: 24 })];
    await handleMessage(dm('P1'), mk());
    await handleMessage(dm('P2'), mk());
    expect(dms()).toHaveLength(2);
    banco.reiniciar(); h.automacoes = [dono('a2', { link_url: null, botao_rotulo: null })];     // texto puro: sem card, sem trava de 72 h
    await handleMessage(dm('P1'), mk());
    await handleMessage(dm('P1'), mk());
    expect(dms()).toHaveLength(2);
  });

  it('linha segurada pelo intervalo: o fluxo PARA — nem Luma, nem menu frio, nem outra linha, nem aviso', async () => {
    process.env.IG_DM_MENU_ON = 'true';
    h.automacoes = [
      dono('a1', { intervalo_dm_horas: 24, prioridade: 10 }),
      dono('outra', { prioridade: 50 }),
      dono('menu', { fallback: true, gatilhos: { comment: true, dm: true } }),
    ];
    await handleMessage(dm('P1'), mk());
    expect(dms()).toHaveLength(1);
    expect(dms()[0].automation_id).toBe('a1');
    await handleMessage(dm('P1'), mk());
    expect(dms()).toHaveLength(1);                                  // a 2ª foi segurada e NADA mais saiu
    expect(responderComIa).not.toHaveBeenCalled();
    expect(sendWhatsApp).not.toHaveBeenCalled();
  });

  it('falha definitiva do envio solta a reserva (a pessoa pode tentar de novo)', async () => {
    h.automacoes = [dono('a1', { intervalo_dm_horas: 24 })];
    await handleMessage(dm('P1'), mk());
    expect(banco.tabelas.system_state!.some(r => r.key === 'ig_auto:a1:P1')).toBe(true);
    const { sendDM } = await import('../services/instagram/igClient');
    const recusa = () => new Error('sendMessage 400: {"error":{"message":"(#100) invalid","code":100}}');
    vi.mocked(sendDM).mockRejectedValueOnce(recusa()).mockRejectedValueOnce(recusa());   // o card recusado ainda tenta o texto com o link
    await drainIgQueue();
    expect(banco.tabelas.system_state!.some(r => r.key === 'ig_auto:a1:P1')).toBe(false);
  });
});

// ── 5) palavras_excluir (as duas contas) ─────────────────────────────────────────────────────────────
describe.each([['conta padrão (IO)', contaIO], ['NEXUS', contaNX]] as const)('palavras_excluir — %s', (_nome, mk) => {
  const dono = (extra: Record<string, any>) => auto('q1', { ...(mk === contaNX ? { conta_ig_id: NX } : {}), ...extra });
  const msg = (texto: string, de: string) => ({ sender: { id: de }, message: { mid: 'm-' + de, text: texto } });

  it('"não quero" não casa; "quero" casa', async () => {
    h.automacoes = [dono({ match_tipo: 'contem', palavras_chave: ['quero'], palavras_excluir: ['nao quero', 'sem interesse'] })];
    await handleMessage(msg('Não quero, obrigado', 'P1'), mk());
    expect(dms()).toHaveLength(0);
    await handleMessage(msg('quero sim', 'P2'), mk());
    expect(dms()).toHaveLength(1);
    expect(dms()[0].recipient).toBe('P2');
  });

  it('coluna nula = como hoje (casa por trecho, "preco" dentro de "precoso")', async () => {
    h.automacoes = [dono({ match_tipo: 'contem', palavras_chave: ['preco'] })];
    await handleMessage(msg('esse carro e precoso', 'P1'), mk());
    expect(dms()).toHaveLength(1);
  });

  it('vale também no comentário', async () => {
    h.automacoes = [dono({ gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['quero'], palavras_excluir: ['nao quero'], respostas_publicas: ['Te chamei!'] })];
    await handleComment(comentario('c1', 'nao quero'), mk());
    expect(fila()).toHaveLength(0);
    await handleComment(comentario('c2', 'quero o carro', 'P2'), mk());
    expect(fila().filter(r => r.tipo === 'private_reply')).toHaveLength(1);
  });
});

// ── 6) pausa quando a equipe responde à mão (as duas contas) ─────────────────────────────────────────
describe.each([['conta padrão (IO)', contaIO, IO], ['NEXUS', contaNX, NX]] as const)('pausa humana — %s', (_nome, mk, dono) => {
  const linhaDono = (extra: Record<string, any> = {}) => auto('a1', { ...(mk === contaNX ? { conta_ig_id: NX } : {}), ...extra });
  const humanos = () => (banco.tabelas.system_state ?? []).filter(r => String(r.key).startsWith('ig_humano:'));

  it('eco que NÃO é do robô pausa; a próxima DM da pessoa não é respondida', async () => {
    h.automacoes = [linhaDono()];
    await handleMessage(eco('P1', 'mid-humano', dono), mk(12));
    expect(humanos()).toHaveLength(1);
    expect(humanos()[0].key).toBe(`ig_humano:${dono}:P1`);
    await handleMessage(dm('P1'), mk(12));
    expect(dms()).toHaveLength(0);
    expect(responderComIa).not.toHaveBeenCalled();                  // parou ali: nem Luma
    expect(sendWhatsApp).not.toHaveBeenCalled();                    // nem aviso de DM fria
    await handleMessage(dm('P2'), mk(12));                          // outra pessoa segue normal
    expect(dms()).toHaveLength(1);
  });

  it('eco de mensagem do ROBÔ (message_id conhecido) não pausa', async () => {
    h.automacoes = [linhaDono()];
    (banco.tabelas.ig_queue ??= []).push({ id: 'q1', tipo: 'dm', recipient: 'P1', status: 'sent', message_id: 'mid-robo', ...(mk === contaNX ? { conta_ig_id: NX } : {}) });
    await handleMessage(eco('P1', 'mid-robo', dono), mk(12));
    expect(humanos()).toHaveLength(0);
    await handleMessage(dm('P1'), mk(12));
    expect(dms()).toHaveLength(2);                                  // o item seed + a resposta nova
  });

  it('corrida: eco chega antes de o message_id ser gravado, mas há envio recente a essa pessoa → não pausa', async () => {
    (banco.tabelas.ig_queue ??= []).push({ id: 'q1', tipo: 'dm', recipient: 'P1', status: 'sending', message_id: null, claimed_at: new Date().toISOString(), ...(mk === contaNX ? { conta_ig_id: NX } : {}) });
    await handleMessage(eco('P1', 'mid-ainda-nao-gravado', dono), mk(12));
    expect(humanos()).toHaveLength(0);
  });

  it('corrida da DM em resposta a comentário (destino na fila é o comment_id; a pessoa vai em payload.pessoa)', async () => {
    (banco.tabelas.ig_queue ??= []).push({
      id: 'q1', tipo: 'private_reply', recipient: 'comment-123', status: 'sent', message_id: null, claimed_at: new Date().toISOString(),
      payload: { pessoa: 'P1' }, ...(mk === contaNX ? { conta_ig_id: NX } : {}),
    });
    await handleMessage(eco('P1', 'mid-x', dono), mk(12));
    expect(humanos()).toHaveLength(0);
  });

  it('conta SEM pausa_humano_horas ignora o eco (a IO de hoje não muda) e responde normalmente', async () => {
    h.automacoes = [linhaDono()];
    await handleMessage(eco('P1', 'mid-humano', dono), mk(null));
    expect(humanos()).toHaveLength(0);
    await handleMessage(dm('P1'), mk(null));
    expect(dms()).toHaveLength(1);
  });

  it('a pausa vale pelo prazo da conta: passou do prazo, volta a responder', async () => {
    h.automacoes = [linhaDono()];
    (banco.tabelas.system_state ??= []).push({ key: `ig_humano:${dono}:P1`, value: passado, updated_at: new Date(Date.now() - 13 * 3600 * 1000).toISOString() });
    await handleMessage(dm('P1'), mk(12));
    expect(dms()).toHaveLength(1);
  });

  it('pausa NÃO afeta comentário: o comentário continua respondendo', async () => {
    h.automacoes = [linhaDono({ gatilhos: { comment: true } })];
    (banco.tabelas.system_state ??= []).push({ key: `ig_humano:${dono}:P1`, value: 'x', updated_at: new Date().toISOString() });
    await handleComment(comentario('c1', 'quero', 'P1'), mk(12));
    expect(fila().filter(r => r.tipo === 'private_reply')).toHaveLength(1);
  });
});

// ── 7) o que é só da IO não roda para outra conta ────────────────────────────────────────────────────
describe('recursos só da IO não rodam na NEXUS', () => {
  it('DM sem linha que case: nada acontece (sem Luma, prospecção, menu frio, aviso nem CRM)', async () => {
    process.env.IG_DM_MENU_ON = 'true';
    h.automacoes = [auto('nx', { conta_ig_id: NX, match_tipo: 'contem', palavras_chave: ['carro'] })];
    await handleMessage({ sender: { id: 'P1' }, message: { mid: 'm1', text: 'me passa o zap 34 99999-1234' } }, contaNX());
    expect(fila()).toHaveLength(0);
    expect(responderComIa).not.toHaveBeenCalled();
    expect(tratarRespostaProspeccao).not.toHaveBeenCalled();
    expect(sendWhatsApp).not.toHaveBeenCalled();
    const { ingestManychatLead } = await import('../services/agenda/manychatLeadService');
    expect(ingestManychatLead).not.toHaveBeenCalled();
  });

  it('a IO continua passando pela prospecção e pela Luma (a mesma DM, na conta padrão)', async () => {
    h.automacoes = [];
    await handleMessage({ sender: { id: 'P1' }, message: { mid: 'm1', text: 'oi, tudo bem?' } }, contaIO());
    expect(tratarRespostaProspeccao).toHaveBeenCalledTimes(1);
    expect(responderComIa).toHaveBeenCalledTimes(1);
  });

  it('comentário: sem porteiro (sai o botão direto) e sem lembrete de 1h; o telefone não vira lead da IO', async () => {
    h.automacoes = [auto('nx', { conta_ig_id: NX, gatilhos: { comment: true }, gate_off: false, respostas_publicas: ['Te chamei!'] })];
    await handleComment(comentario('c1', 'quero 34 99999-1234'), contaNX());
    const pr = fila().find(r => r.tipo === 'private_reply')!;
    expect(pr.conta_ig_id).toBe(NX);
    expect(pr.payload.button).toEqual({ url: 'https://nexus.example/carros', title: 'Ver agora' });
    expect(pr.payload.l1h).toBeNull();
    expect(pr.payload.pub_ok).toBe('Te chamei!');
    expect(banco.tabelas.ig_contacts?.[0]?.gate_etapa).toBeUndefined();
    const { ingestManychatLead } = await import('../services/agenda/manychatLeadService');
    expect(ingestManychatLead).not.toHaveBeenCalled();
  });

  it('comentário sem linha que case NÃO cai na rede de segurança (fallback é só da IO)', async () => {
    h.automacoes = [auto('rede', { conta_ig_id: NX, gatilhos: { comment: true }, fallback: true }), auto('so-carro', { conta_ig_id: NX, gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['carro'] })];
    await handleComment(comentario('c1', 'tenho interesse, quanto custa?'), contaNX());
    expect(fila()).toHaveLength(0);
  });

  it('a conta padrão continua com a rede de segurança (mesmo comentário)', async () => {
    h.automacoes = [auto('rede', { gatilhos: { comment: true }, fallback: true }), auto('so-carro', { gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['carro'] })];
    await handleComment(comentario('c1', 'tenho interesse, quanto custa?'), contaIO());
    expect(fila().filter(r => r.tipo === 'private_reply')).toHaveLength(1);
    expect(fila()[0].conta_ig_id).toBeUndefined();                  // a IO não grava a coluna nova
  });

  it('comentário hostil na NEXUS oculta com o token DELA (quando ligado)', async () => {
    process.env.IG_OCULTAR_HOSTIL = 'true';
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    h.automacoes = [auto('nx', { conta_ig_id: NX, gatilhos: { comment: true } })];
    await handleComment(comentario('c1', 'vocês são picaretas, golpe'), contaNX());
    delete process.env.IG_OCULTAR_HOSTIL;
    const usadas = f.mock.calls.map(c => String(c[0]));
    f.mockRestore();
    if (usadas.length) expect(usadas.every(u => u.includes('tk-nx') && !u.includes('tk-io'))).toBe(true);
    expect(fila()).toHaveLength(0);
  });
});

// ── 8) a drenagem usa o token e o ig_user_id da conta do item ────────────────────────────────────────
describe('drainIgQueue com várias contas', () => {
  const item = (id: string, extra: Record<string, any> = {}) => (banco.tabelas.ig_queue ??= []).push({
    id, tipo: 'dm', automation_id: 'a1', recipient: id, status: 'pending', needs_window: false, payload: { text: 'oi' },
    enviar_apos: passado, criado_em: `2026-12-02T10:00:${id.length < 3 ? '0' : ''}0.000Z`, tentativas: 0, ...extra,
  });
  const linha = (id: string) => banco.tabelas.ig_queue!.find(r => r.id === id)!;

  it('item da NEXUS sai com o token e o id da NEXUS; item sem conta sai com os da IO', async () => {
    item('pIO'); item('pNX', { conta_ig_id: NX });
    const r = await drainIgQueue();
    expect(r.enviados).toBe(2);
    const io = h.envios.find(e => e.alvo === 'pIO')!, nx = h.envios.find(e => e.alvo === 'pNX')!;
    expect(io).toMatchObject({ igId: IO, token: 'tk-io' });
    expect(nx).toMatchObject({ igId: NX, token: 'tk-nx' });
  });

  it('item de conta DESLIGADA ou inexistente vira erro e nada é enviado', async () => {
    item('pOFF', { conta_ig_id: OFF }); item('pNADA', { conta_ig_id: '000' });
    const r = await drainIgQueue();
    expect(h.envios).toHaveLength(0);
    expect(r.enviados).toBe(0);
    expect(linha('pOFF')).toMatchObject({ status: 'failed', erro: 'conta_inativa_ou_inexistente' });
    expect(linha('pNADA')).toMatchObject({ status: 'failed', erro: 'conta_inativa_ou_inexistente' });
  });

  it('teto por hora é por conta: a IO cheia não trava a NEXUS, e o carimbo da NEXUS vai pro livro dela', async () => {
    process.env.IG_MAX_POR_HORA = '1';
    (banco.tabelas.system_state ??= []).push({ key: 'ig_sent:velho', value: '1', updated_at: new Date().toISOString() });
    item('pIO'); item('pNX', { conta_ig_id: NX });
    const r = await drainIgQueue();
    expect(h.envios.map(e => e.alvo)).toEqual(['pNX']);
    expect(r).toMatchObject({ enviados: 1, reason: 'teto_hora' });
    expect(linha('pIO').status).toBe('pending');
    expect(banco.tabelas.system_state!.some(k => String(k.key).startsWith(`ig_sent_c:${NX}:`))).toBe(true);
    // e o inverso: a NEXUS cheia (livro dela) não conta no da IO
    banco.reiniciar(); banco.tabelas.ig_config = [{ id: 1, ig_user_id: IO, access_token: 'tk-io', ativo: true }, { id: 2, ig_user_id: NX, access_token: 'tk-nx', ativo: true }];
    h.envios.length = 0;
    (banco.tabelas.system_state ??= []).push({ key: `ig_sent_c:${NX}:velho`, value: '1', updated_at: new Date().toISOString() });
    item('pIO'); item('pNX', { conta_ig_id: NX });
    await drainIgQueue();
    expect(h.envios.map(e => e.alvo)).toEqual(['pIO']);
  });

  it('a DM pública que segue a private reply herda a conta do item', async () => {
    item('c1', { tipo: 'private_reply', conta_ig_id: NX, payload: { text: 'oi', pub_ok: 'Te chamei!' } });
    await drainIgQueue();
    const pub = fila().find(r => r.tipo === 'public_reply')!;
    expect(pub.conta_ig_id).toBe(NX);
    expect(h.envios[0]).toMatchObject({ via: 'private_reply', igId: NX, token: 'tk-nx' });
  });
});

// ── 9 e 11) sequência: enfileira os passos; linha sem sequência não enfileira nada a mais ─────────────
describe.each([['conta padrão (IO)', contaIO], ['NEXUS', contaNX]] as const)('sequência — enfileiramento — %s', (_nome, mk) => {
  const dono = (extra: Record<string, any> = {}) => auto('s1', { ...(mk === contaNX ? { conta_ig_id: NX } : {}), ...extra });
  const passos = [
    { apos_min: 5, texto: 'Já se cadastrou?\nSe ainda não, é por aqui.', botao_rotulo: 'Cadastrar', link_url: 'https://nexus.example/cadastro' },
    { apos_min: 30, texto: 'E já está seguindo a gente?', botao_rotulo: 'Ver perfil', link_url: 'https://instagram.com/nexusimportacoes_', pular_se_segue: true },
  ];
  const seq = () => fila().filter(r => r.tipo === 'followup' && r.payload?.seq);

  it('DM: a 1ª DM leva os passos no payload; quando ela SAI, entram +5 e +30 min (needs_window, conta, destinatário)', async () => {
    h.automacoes = [dono({ sequencia: passos })];
    await handleMessage(dm('P1'), mk());
    expect(fila()).toHaveLength(1);                                  // na hora do evento só a DM está na fila
    expect(dms()[0].payload.seq_agendar).toMatchObject({ para: 'P1' });
    expect(seq()).toHaveLength(0);
    const t0 = Date.now();
    await drainIgQueue();                                            // a DM sai → o relógio dos passos começa
    expect(h.envios).toHaveLength(1);
    expect(seq()).toHaveLength(2);
    const [a, b] = seq();
    expect(Math.abs(Date.parse(a.enviar_apos) - (t0 + 5 * 60_000))).toBeLessThan(5000);
    expect(Math.abs(Date.parse(b.enviar_apos) - (t0 + 30 * 60_000))).toBeLessThan(5000);
    expect(a).toMatchObject({ needs_window: true, recipient: 'P1', automation_id: 's1', status: 'pending' });
    expect(a.payload).toMatchObject({ text: passos[0].texto, button: { url: passos[0].link_url, title: 'Cadastrar' }, seq: { passo: 0, pular_se_segue: false } });
    expect(b.payload.seq).toEqual({ passo: 1, pular_se_segue: true });
    if (mk === contaNX) expect(a.conta_ig_id).toBe(NX); else expect(a.conta_ig_id).toBeUndefined();
  });

  it('DM que NÃO saiu (falha) não agenda passo nenhum', async () => {
    h.automacoes = [dono({ sequencia: passos })];
    await handleMessage(dm('P1'), mk());
    const { sendDM } = await import('../services/instagram/igClient');
    const recusa = () => new Error('sendMessage 400: {"error":{"message":"(#100) invalid","code":100}}');
    vi.mocked(sendDM).mockRejectedValueOnce(recusa()).mockRejectedValueOnce(recusa());   // o card recusado ainda tenta o texto com o link
    await drainIgQueue();
    expect(seq()).toHaveLength(0);
  });

  it('comentário: a private reply leva os passos; os passos vão para o autor do comentário (não o comment_id)', async () => {
    h.automacoes = [dono({ gatilhos: { comment: true }, sequencia: passos })];
    await handleComment(comentario('c1', 'quero', 'P7'), mk());
    expect(fila().find(r => r.tipo === 'private_reply')!.payload.seq_agendar).toMatchObject({ para: 'P7' });
    await drainIgQueue();
    expect(seq()).toHaveLength(2);
    expect(seq().every(r => r.recipient === 'P7')).toBe(true);
  });

  it('linha SEM sequência não enfileira nada a mais (só a DM), nem depois do envio', async () => {
    h.automacoes = [dono()];
    await handleMessage(dm('P1'), mk());
    expect(fila()).toHaveLength(1);
    expect(fila()[0].tipo).toBe('dm');
    expect(fila()[0].payload.seq_agendar).toBeUndefined();
    await drainIgQueue();
    expect(seq()).toHaveLength(0);                                   // (a IO ainda agenda o lembrete de 1h dela, que é outro mecanismo)
    expect(fila().filter(r => r.payload?.seq_agendar)).toHaveLength(0);
  });

  it('passo inválido (sem texto ou prazo negativo) é ignorado, sem derrubar o resto', async () => {
    h.automacoes = [dono({ sequencia: [{ apos_min: 5, texto: '' }, { apos_min: -1, texto: 'x' }, passos[1]] })];
    await handleMessage(dm('P1'), mk());
    await drainIgQueue();
    expect(seq()).toHaveLength(1);
  });
});

// ── quick reply: a private reply sai com o botão; o toque dispara a automação e agenda a sequência ────
describe.each([['conta padrão (IO)', contaIO], ['NEXUS', contaNX]] as const)('quick reply "Quero o link" — %s', (_nome, mk) => {
  const dono = (extra: Record<string, any>) => ({ ...(mk === contaNX ? { conta_ig_id: NX } : {}), ...extra });
  const passos = [{ apos_min: 5, texto: 'Já se cadastrou?', botao_rotulo: 'Cadastrar', link_url: 'https://nexus.example/cadastro' }];

  beforeEach(() => {
    h.automacoes = [
      auto('comentario', dono({ gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['quero'], dm_boas_vindas: 'Obrigado pelo interesse!', link_url: null, botao_rotulo: null, respostas_publicas: ['Te chamei!'], quick_reply: { rotulo: 'Quero o link', automacao_id: 'toque' }, sequencia: passos })),
      auto('toque', dono({ gatilhos: { dm: true }, match_tipo: 'exato', palavras_chave: ['nada-que-case-por-texto'], dm_boas_vindas: 'Aqui está o link!', sequencia: passos })),
    ];
  });

  it('o comentário manda texto + quick reply (sem o link ainda) e NÃO agenda a sequência', async () => {
    await handleComment(comentario('c1', 'quero'), mk());
    const pr = fila().find(r => r.tipo === 'private_reply')!;
    expect(pr.payload.quick_replies).toEqual([{ title: 'Quero o link', payload: 'IG_AUTO:toque' }]);
    expect(pr.payload.button).toBeUndefined();
    expect(fila().filter(r => r.payload?.seq_agendar)).toHaveLength(0);
  });

  it('o TOQUE (message.quick_reply.payload) dispara a automação certa: card com link + sequência', async () => {
    await handleMessage({ sender: { id: 'P1' }, message: { mid: 'm1', text: 'Quero o link', quick_reply: { payload: 'IG_AUTO:toque' } } }, mk());
    expect(dms()).toHaveLength(1);
    expect(dms()[0]).toMatchObject({ automation_id: 'toque' });
    expect(dms()[0].payload.button).toEqual({ url: 'https://nexus.example/carros', title: 'Ver agora' });
    expect(dms()[0].payload.seq_agendar.passos).toHaveLength(1);                // a sequência vai junto da DM do toque
  });

  it('o toque abre a janela de 24h (ig_contacts.last_reply_at), que é o que deixa a sequência sair', async () => {
    await handleMessage({ sender: { id: 'P1' }, message: { mid: 'm1', text: 'Quero o link', quick_reply: { payload: 'IG_AUTO:toque' } } }, mk());
    if (mk === contaNX) expect(banco.tabelas.system_state!.some(r => r.key === `ig_janela:${NX}:P1`)).toBe(true);
    else expect(banco.tabelas.ig_contacts?.[0]?.last_reply_at).toBeTruthy();
  });
});

// ── 10) drenagem de passo de sequência: janela, pausa humana, já segue ────────────────────────────────
describe.each([['conta padrão (IO)', null, IO, 'tk-io'], ['NEXUS', NX, NX, 'tk-nx']] as const)('sequência — drenagem — %s', (_nome, contaId, ig, tok) => {
  const passo = (id: string, seq: Record<string, any> = { passo: 0, pular_se_segue: false }) => (banco.tabelas.ig_queue ??= []).push({
    id, tipo: 'followup', automation_id: 's1', recipient: id, status: 'pending', needs_window: true,
    payload: { text: 'Já se cadastrou?', seq }, enviar_apos: passado, criado_em: '2026-12-02T10:00:00.000Z', tentativas: 0,
    ...(contaId ? { conta_ig_id: contaId } : {}),
  });
  const linha = (id: string) => banco.tabelas.ig_queue!.find(r => r.id === id)!;
  const janela = (p: string) => (contaId
    ? (banco.tabelas.system_state ??= []).push({ key: `ig_janela:${contaId}:${p}`, value: 'x', updated_at: new Date().toISOString() })
    : (banco.tabelas.ig_contacts ??= []).push(aberta(p)));

  it('janela aberta e sem impedimento: envia pela conta certa', async () => {
    passo('P1'); janela('P1');
    await drainIgQueue();
    expect(h.envios).toHaveLength(1);
    expect(h.envios[0]).toMatchObject({ igId: ig, token: tok, alvo: 'P1' });
  });

  it('sem janela de 24h: pulado, nada enviado', async () => {
    passo('P1');
    await drainIgQueue();
    expect(h.envios).toHaveLength(0);
    expect(linha('P1')).toMatchObject({ status: 'skipped', erro: 'janela_24h_fechada' });
  });

  it('com pausa humana (conta/pessoa): pulado', async () => {
    passo('P1'); janela('P1');
    (banco.tabelas.system_state ??= []).push({ key: `ig_humano:${ig}:P1`, value: 'x', updated_at: new Date().toISOString() });
    // a pausa só vale em conta que tem prazo: o motor lê o prazo da config da conta
    banco.tabelas.ig_config!.forEach(c => { c.pausa_humano_horas = 12; });
    const { getIgConfig } = await import('../services/instagram/igClient');
    vi.mocked(getIgConfig).mockResolvedValueOnce({ id: 1, access_token: 'tk-io', ig_user_id: IO, pausa_humano_horas: 12 });
    await drainIgQueue();
    expect(h.envios).toHaveLength(0);
    expect(linha('P1')).toMatchObject({ status: 'skipped', erro: 'pausa_humana' });
  });

  it('pular_se_segue e a pessoa já segue: pulado', async () => {
    passo('P1', { passo: 1, pular_se_segue: true }); janela('P1');
    h.segue = true;
    await drainIgQueue();
    expect(h.envios).toHaveLength(0);
    expect(linha('P1')).toMatchObject({ status: 'skipped', erro: 'ja_segue' });
  });

  it('pular_se_segue e a pessoa NÃO segue: envia', async () => {
    passo('P1', { passo: 1, pular_se_segue: true }); janela('P1');
    h.segue = false;
    await drainIgQueue();
    expect(h.envios).toHaveLength(1);
  });

  it('a checagem de "segue" falhou (null): envia, o drain não quebra', async () => {
    passo('P1', { passo: 1, pular_se_segue: true }); janela('P1');
    h.segue = null;
    const r = await drainIgQueue();
    expect(r.enviados).toBe(1);
  });

  it('passo sem pular_se_segue nem consulta a API de "segue"', async () => {
    passo('P1'); janela('P1');
    await drainIgQueue();
    expect(h.chamouSegue).toBe(0);
  });
});

// ── 12 a 16) match_tipo 'interesse': palavras são o atalho, a IA decide o resto (as duas contas) ───────
describe.each([['conta padrão (IO)', contaIO, null], ['NEXUS', contaNX, NX]] as const)("match_tipo 'interesse' — %s", (_nome, mk, contaId) => {
  const dono = (extra: Record<string, any> = {}) => auto('i1', {
    ...(contaId ? { conta_ig_id: contaId } : {}), gatilhos: { dm: true, comment: true }, match_tipo: 'interesse',
    palavras_chave: ['preco', 'quero'], palavras_excluir: ['nao quero', 'suporte'], ia_contexto: 'Importadora de minicarros elétricos.',
    respostas_publicas: ['Te chamei no direct!'], ...extra,
  });
  const msg = (texto: string, de = 'P1') => ({ sender: { id: de }, message: { mid: 'm-' + de + texto.length, text: texto } });
  const privadas = () => fila().filter(r => r.tipo === 'private_reply');

  it('12) palavra da lista casa SEM chamar a IA (DM e comentário)', async () => {
    h.automacoes = [dono()];
    await handleMessage(msg('qual o preco do carrinho?'), mk());
    await handleComment(comentario('c1', 'Quero saber', 'P2'), mk());
    expect(dms()).toHaveLength(1);
    expect(privadas()).toHaveLength(1);
    expect(classificarInteresse).not.toHaveBeenCalled();
  });

  it('13) exclusão vence a IA: texto com palavra de exclusão não casa e a IA nem é chamada', async () => {
    h.automacoes = [dono()];
    vi.mocked(classificarInteresse).mockResolvedValue(true);
    await handleMessage(msg('nao quero, obrigado'), mk());
    await handleComment(comentario('c1', 'preciso de suporte, meu carro quebrou', 'P2'), mk());
    expect(dms()).toHaveLength(0);
    expect(privadas()).toHaveLength(0);
    expect(classificarInteresse).not.toHaveBeenCalled();
  });

  it('14) IA true casa (DM e comentário); IA false não casa; chamada UMA vez por evento, com o contexto da linha', async () => {
    h.automacoes = [dono()];
    vi.mocked(classificarInteresse).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    await handleMessage(msg('meu sonho ter um desses'), mk());
    await handleComment(comentario('c1', 'meu sonho ter um desses', 'P2'), mk());
    expect(classificarInteresse).toHaveBeenCalledTimes(2);
    expect(vi.mocked(classificarInteresse).mock.calls[0][0]).toMatchObject({ origem: 'dm', contexto: 'Importadora de minicarros elétricos.', conta: mk().ig_user_id });
    expect(vi.mocked(classificarInteresse).mock.calls[1][0]).toMatchObject({ origem: 'comentario' });
    expect(dms()).toHaveLength(1);
    expect(privadas()).toHaveLength(1);
    expect(privadas()[0].payload.pub_ok).toBe('Te chamei no direct!');
    // IA diz que não
    banco.reiniciar(); banco.tabelas.ig_config = [{ id: 1, ig_user_id: IO, access_token: 'tk-io', ativo: true }];
    vi.mocked(classificarInteresse).mockClear(); vi.mocked(classificarInteresse).mockResolvedValue(false);
    await handleMessage(msg('que lindo carro, parabéns', 'P3'), mk());
    await handleComment(comentario('c9', 'que lindo carro, parabéns', 'P4'), mk());
    expect(classificarInteresse).toHaveBeenCalledTimes(2);
    expect(fila().filter(r => r.tipo === 'dm' || r.tipo === 'private_reply')).toHaveLength(0);
  });

  it('15) falha da IA = não casa e não quebra o evento (o classificador real devolve false nas falhas)', async () => {
    h.automacoes = [dono()];
    vi.mocked(classificarInteresse).mockResolvedValue(false);
    await expect(handleMessage(msg('quem faz a manutenção?'), mk())).resolves.toBeUndefined();
    await expect(handleComment(comentario('c1', 'quem faz a manutenção?', 'P2'), mk())).resolves.toBeUndefined();
    expect(fila().filter(r => r.tipo === 'dm' || r.tipo === 'private_reply')).toHaveLength(0);
  });

  it('16) IA NÃO é chamada quando a pessoa está segurada: intervalo da DM, 7 dias do comentário, pausa humana, eco, mid repetido', async () => {
    vi.mocked(classificarInteresse).mockResolvedValue(true);
    // intervalo de DM vivo
    h.automacoes = [dono({ intervalo_dm_horas: 24 })];
    (banco.tabelas.system_state ??= []).push({ key: 'ig_auto:i1:P1', value: 'x', updated_at: new Date().toISOString() });
    await handleMessage(msg('meu sonho ter um desses', 'P1'), mk());
    expect(classificarInteresse).not.toHaveBeenCalled();
    expect(dms()).toHaveLength(0);
    // 7 dias do comentário vivos
    (banco.tabelas.system_state ??= []).push({ key: 'ig_auto:i1:P2', value: 'x', updated_at: new Date().toISOString() });
    await handleComment(comentario('c1', 'meu sonho ter um desses', 'P2'), mk());
    expect(classificarInteresse).not.toHaveBeenCalled();
    expect(privadas()).toHaveLength(0);
    // pausa humana
    (banco.tabelas.system_state ??= []).push({ key: `ig_humano:${mk().ig_user_id}:P3`, value: 'x', updated_at: new Date().toISOString() });
    await handleMessage(msg('meu sonho ter um desses', 'P3'), mk(12));
    expect(classificarInteresse).not.toHaveBeenCalled();
    // eco
    await handleMessage({ sender: { id: mk().ig_user_id }, recipient: { id: 'P4' }, message: { mid: 'e1', text: 'meu sonho', is_echo: true } }, mk(null));
    expect(classificarInteresse).not.toHaveBeenCalled();
    // mid repetido: a 1ª passa pela IA, a 2ª (mesmo mid) não
    h.automacoes = [dono()];
    await handleMessage(msg('meu sonho ter um desses', 'P5'), mk());
    const antes = vi.mocked(classificarInteresse).mock.calls.length;
    expect(antes).toBe(1);
    await handleMessage(msg('meu sonho ter um desses', 'P5'), mk());
    expect(vi.mocked(classificarInteresse).mock.calls.length).toBe(antes);
  });

  it('sem linha de interesse na conta, a IA nunca é chamada', async () => {
    h.automacoes = [auto('so-palavra', { ...(contaId ? { conta_ig_id: contaId } : {}), match_tipo: 'contem', palavras_chave: ['preco'] })];
    await handleMessage(msg('meu sonho ter um desses'), mk());
    expect(classificarInteresse).not.toHaveBeenCalled();
  });

  it('linha de interesse da OUTRA conta não faz a IA rodar', async () => {
    h.automacoes = [dono({ conta_ig_id: mk === contaIO ? NX : IO })];
    await handleMessage(msg('meu sonho ter um desses'), mk());
    expect(classificarInteresse).not.toHaveBeenCalled();
  });
});

describe("match_tipo 'interesse' na conta padrão: Luma e rede de segurança", () => {
  it('conversa viva com a Luma ganha da palavra-chave: a IA de interesse nem é chamada', async () => {
    const { conversaAtiva } = await import('../services/instagram/igIa');
    vi.mocked(conversaAtiva).mockResolvedValueOnce(true);
    h.automacoes = [auto('i1', { gatilhos: { dm: true }, match_tipo: 'interesse', palavras_chave: ['preco'] })];
    await handleMessage({ sender: { id: 'P1' }, message: { mid: 'm1', text: 'meu sonho ter um desses' } }, contaIO());
    expect(classificarInteresse).not.toHaveBeenCalled();
    expect(responderComIa).toHaveBeenCalledTimes(1);
  });

  it('comentário: a linha de interesse (IA sim) ganha da rede de segurança', async () => {
    vi.mocked(classificarInteresse).mockResolvedValue(true);
    h.automacoes = [
      auto('rede', { gatilhos: { comment: true }, fallback: true, dm_boas_vindas: 'menu' }),
      auto('i1', { gatilhos: { comment: true }, match_tipo: 'interesse', palavras_chave: ['preco'], dm_boas_vindas: 'fluxo novo' }),
    ];
    await handleComment(comentario('c1', 'meu sonho ter um desses'), contaIO());
    expect(fila().find(r => r.tipo === 'private_reply')!.automation_id).toBe('i1');
  });

  it('comentário: IA não → cai na rede de segurança como sempre (sinal forte no texto)', async () => {
    vi.mocked(classificarInteresse).mockResolvedValue(false);
    h.automacoes = [
      auto('rede', { gatilhos: { comment: true }, fallback: true }),
      auto('i1', { gatilhos: { comment: true }, match_tipo: 'interesse', palavras_chave: ['preco'] }),
    ];
    await handleComment(comentario('c1', 'tenho interesse'), contaIO());
    expect(fila().find(r => r.tipo === 'private_reply')!.automation_id).toBe('rede');
  });
});

// ══ RODADA DE CORREÇÕES (C3 a C13) ═══════════════════════════════════════════════════════════════════

describe('C3 — um card (ou sequência) por pessoa e conta a cada 72 h', () => {
  const passos = [{ apos_min: 5, texto: 'Já se cadastrou?', botao_rotulo: 'Cadastrar', link_url: 'https://nexus.example/cadastro' }];
  const privadas = () => fila().filter(r => r.tipo === 'private_reply');

  it('comentário → toque → card + sequência; depois "obrigado" na DM (linha "qualquer") não manda nada novo', async () => {
    h.automacoes = [
      auto('comentario', { conta_ig_id: NX, gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['quero'], dm_boas_vindas: 'Obrigado pelo interesse!', link_url: null, botao_rotulo: null, quick_reply: { rotulo: 'Quero o link', automacao_id: 'toque' } }),
      auto('toque', { conta_ig_id: NX, gatilhos: { dm: true }, match_tipo: 'exato', palavras_chave: ['xyz'], dm_boas_vindas: 'Aqui está o link!', sequencia: passos }),
      auto('qualquer', { conta_ig_id: NX, gatilhos: { dm: true }, match_tipo: 'qualquer', prioridade: 200, dm_boas_vindas: 'De nada! Veja os modelos.' }),
    ];
    await handleComment(comentario('c1', 'quero'), contaNX());
    await drainIgQueue();                                           // private reply com o botão sai
    await handleMessage({ sender: { id: 'P1' }, message: { mid: 'm1', text: 'Quero o link', quick_reply: { payload: 'IG_AUTO:toque' } } }, contaNX());
    await drainIgQueue();                                           // card + agenda a sequência
    expect(dms().filter(r => r.automation_id === 'toque')).toHaveLength(1);
    const antes = fila().length;
    await handleMessage({ sender: { id: 'P1' }, message: { mid: 'm2', text: 'tem na cor azul?' } }, contaNX());
    expect(fila()).toHaveLength(antes);                              // a linha "qualquer" tem card: travado
    expect((banco.tabelas.ig_events ?? []).some(e => e.tipo === 'dedup_card')).toBe(true);
  });

  it('o comentário depois do card também não manda segundo card; e a falha de envio solta a trava', async () => {
    h.automacoes = [auto('c', { conta_ig_id: NX, gatilhos: { comment: true, dm: true } })];
    await handleMessage(dm('P1'), contaNX());
    await handleComment(comentario('c1', 'quero', 'P1'), contaNX());
    expect(privadas()).toHaveLength(0);
    expect(banco.tabelas.system_state!.some(r => r.key === `ig_card:${NX}:P1`)).toBe(true);
    // falha definitiva do 1º card: a trava cai
    const { sendDM } = await import('../services/instagram/igClient');
    const recusa = () => new Error('sendMessage 400: {"error":{"message":"(#100) invalid","code":100}}');
    vi.mocked(sendDM).mockRejectedValueOnce(recusa()).mockRejectedValueOnce(recusa());
    await drainIgQueue();
    expect(banco.tabelas.system_state!.some(r => r.key === `ig_card:${NX}:P1`)).toBe(false);
  });

  it('a trava é por conta: o mesmo id de pessoa na outra conta não é travado', async () => {
    h.automacoes = [auto('io', { sequencia: passos }), auto('nx', { conta_ig_id: NX })];
    await handleMessage(dm('P1'), contaNX());
    await handleMessage(dm('P1'), contaIO());
    expect(dms()).toHaveLength(2);
  });

  it('não agenda sequência se já há passo pendente ou reserva de 7 dias', async () => {
    h.automacoes = [auto('s', { conta_ig_id: NX, intervalo_dm_horas: 0, sequencia: passos })];
    await handleMessage(dm('P1'), contaNX());
    await drainIgQueue();
    const seqs = () => fila().filter(r => r.tipo === 'followup' && r.payload?.seq);
    expect(seqs()).toHaveLength(1);
    // outra DM-card pro mesmo P1 liberada à força (trava de card apagada) não duplica a sequência
    banco.tabelas.system_state = banco.tabelas.system_state!.filter(r => !String(r.key).startsWith('ig_card:'));
    await handleMessage(dm('P1'), contaNX());
    await drainIgQueue();
    expect(seqs()).toHaveLength(1);
  });
});

describe('C4 — saída (opt-out) e hostil na DM', () => {
  const optouts = () => (banco.tabelas.system_state ?? []).filter(r => String(r.key).startsWith('ig_optout:'));
  const msg = (texto: string, de = 'P1') => ({ sender: { id: de }, message: { mid: 'm-' + de + texto, text: texto } });

  it.each(['para', 'Pare', 'Pare!', 'não quero', 'não quero 🙏', 'sair', 'chega', 'STOP', 'nao tenho interesse', 'cancelar', 'pare de me mandar mensagem', 'para de me mandar mensagem', 'não me mande mais nada'])('"%s" grava o opt-out e fica quieto', async (t) => {
    h.automacoes = [auto('a', { conta_ig_id: NX })];
    await handleMessage(msg(t), contaNX());
    expect(optouts()).toHaveLength(1);
    expect(optouts()[0].key).toBe(`ig_optout:${NX}:P1`);
    expect(fila()).toHaveLength(0);
  });

  it.each(['Para quando chega?', 'Para Uberlândia?', 'Chega quando?', 'qual o preço para o carrinho vermelho de 2 lugares?', 'não quero o vermelho, tem azul?'])('"%s" é pergunta normal: NÃO grava opt-out e é atendida', async (t) => {
    h.automacoes = [auto('a', { conta_ig_id: NX })];
    await handleMessage(msg(t), contaNX());
    expect(optouts()).toHaveLength(0);
    expect(dms()).toHaveLength(1);
  });

  it('palavra de palavras_excluir NÃO grava opt-out: só impede aquela linha de casar', async () => {
    h.automacoes = [auto('a', { conta_ig_id: NX, match_tipo: 'contem', palavras_chave: ['carro'], palavras_excluir: ['suporte'] })];
    await handleMessage(msg('preciso de suporte do meu carro'), contaNX());
    expect(optouts()).toHaveLength(0);
    expect(dms()).toHaveLength(0);
    await handleMessage(msg('quero um carro', 'P2'), contaNX());
    expect(dms()).toHaveLength(1);
  });

  it('com opt-out vivo, o card e os passos de sequência na fila são pulados na drenagem (texto puro segue)', async () => {
    (banco.tabelas.system_state ??= []).push({ key: `ig_optout:${NX}:P1`, value: 'x', updated_at: new Date().toISOString() });
    banco.tabelas.system_state.push({ key: `ig_janela:${NX}:P1`, value: 'x', updated_at: new Date().toISOString() });
    const base = { automation_id: 'a', recipient: 'P1', status: 'pending', needs_window: true, enviar_apos: passado, tentativas: 0, conta_ig_id: NX };
    (banco.tabelas.ig_queue ??= []).push(
      { ...base, id: 'seq', tipo: 'followup', criado_em: '2026-12-02T10:00:01.000Z', payload: { text: 'passo', seq: { passo: 0 } } },
      { ...base, id: 'card', tipo: 'dm', criado_em: '2026-12-02T10:00:02.000Z', payload: { text: 'olha', button: { url: 'https://x', title: 'Ver' } } },
      { ...base, id: 'texto', tipo: 'dm', criado_em: '2026-12-02T10:00:03.000Z', payload: { text: 'só texto' } },
    );
    await drainIgQueue();
    const st = (id: string) => banco.tabelas.ig_queue!.find(r => r.id === id)!;
    expect(st('seq')).toMatchObject({ status: 'skipped', erro: 'optout' });
    expect(st('card')).toMatchObject({ status: 'skipped', erro: 'optout' });
    expect(st('texto').status).toBe('sent');
  });

  it('DM hostil em conta de fora não recebe card (e nada é enfileirado)', async () => {
    h.automacoes = [auto('a', { conta_ig_id: NX })];
    await handleMessage(msg('vocês são picaretas, isso é golpe'), contaNX());
    expect(fila()).toHaveLength(0);
  });
});

describe('C5 — pausa humana de conta de fora sem prazo na linha = 24 h', () => {
  it('contaDeConfig: NEXUS sem pausa_humano_horas vira 24; a padrão continua sem pausa; prazo da linha manda', async () => {
    const { contaDeConfig } = await import('../services/instagram/igClient');
    expect(contaDeConfig({ id: 2, ig_user_id: NX }, false).pausa_humano_horas).toBe(24);
    expect(contaDeConfig({ id: 2, ig_user_id: NX, pausa_humano_horas: 6 }, false).pausa_humano_horas).toBe(6);
    expect(contaDeConfig({ id: 1, ig_user_id: IO }, true).pausa_humano_horas).toBeNull();
    expect(contaDeConfig({ id: 1, ig_user_id: IO, pausa_humano_horas: 12 }, true).pausa_humano_horas).toBe(12);
  });
});

describe('C6 — eco de envio direto do robô não vira "humano respondeu"', () => {
  it('mid gravado no livro do robô (ig_bot_mid) → eco não pausa', async () => {
    (banco.tabelas.system_state ??= []).push({ key: 'ig_bot_mid:mid-direto', value: '1', updated_at: new Date().toISOString() });
    await handleMessage(eco('P1', 'mid-direto', NX), contaNX(12));
    expect((banco.tabelas.system_state ?? []).filter(r => String(r.key).startsWith('ig_humano:'))).toHaveLength(0);
  });
  it('mid fora do livro (ou do livro vencido de 1 h) → pausa', async () => {
    (banco.tabelas.system_state ??= []).push({ key: 'ig_bot_mid:velho', value: '1', updated_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString() });
    await handleMessage(eco('P1', 'velho', NX), contaNX(12));
    expect((banco.tabelas.system_state ?? []).filter(r => String(r.key).startsWith('ig_humano:'))).toHaveLength(1);
  });
});

describe('C7 — quick reply recusado reenvia com texto próprio', () => {
  it('manda texto_sem_botao (nunca "toque no botão"), e o padrão quando a linha não tem', async () => {
    const { sendPrivateReply } = await import('../services/instagram/igClient');
    const recusa = () => new Error('sendMessage 400: {"error":{"message":"(#100) quick_replies not supported","code":100}}');
    h.automacoes = [auto('c', { conta_ig_id: NX, gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['quero'], dm_boas_vindas: 'Toque no botão abaixo!', link_url: null, botao_rotulo: null, quick_reply: { rotulo: 'Quero o link', texto_sem_botao: 'Responda QUERO aqui que eu mando o link' } })];
    await handleComment(comentario('c1', 'quero'), contaNX());
    vi.mocked(sendPrivateReply).mockRejectedValueOnce(recusa());
    await drainIgQueue();
    expect(h.envios[h.envios.length - 1].payload).toEqual({ text: 'Responda QUERO aqui que eu mando o link' });
    // sem texto_sem_botao na linha: o texto padrão
    banco.reiniciar(); banco.tabelas.ig_config = [{ id: 1, ig_user_id: IO, access_token: 'tk-io', ativo: true }, { id: 2, ig_user_id: NX, access_token: 'tk-nx', ativo: true }];
    h.automacoes = [auto('c', { conta_ig_id: NX, gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['quero'], link_url: null, botao_rotulo: null, quick_reply: { rotulo: 'Quero o link' } })];
    await handleComment(comentario('c2', 'quero', 'P2'), contaNX());
    vi.mocked(sendPrivateReply).mockRejectedValueOnce(recusa());
    await drainIgQueue();
    expect(String(h.envios[h.envios.length - 1].payload.text)).toMatch(/^Responda QUERO/);
    expect(JSON.stringify(h.envios[h.envios.length - 1].payload)).not.toMatch(/toque/i);
  });
});

describe('C9 — palavra inteira nas linhas interesse e em palavras_excluir', () => {
  const dono = (extra: Record<string, any>) => auto('i', { conta_ig_id: NX, gatilhos: { dm: true }, match_tipo: 'interesse', palavras_chave: ['valor', 'quero'], ...extra });
  const msg = (texto: string, de = 'P1') => ({ sender: { id: de }, message: { mid: 'm-' + de, text: texto } });

  it('"valor" casa "qual o valor?" mas não "valorizar"; a IA decide o que a lista não pegou', async () => {
    h.automacoes = [dono({})];
    await handleMessage(msg('qual o valor?', 'P1'), contaNX());
    expect(dms()).toHaveLength(1);
    expect(classificarInteresse).not.toHaveBeenCalled();
    await handleMessage(msg('isso vai valorizar bastante', 'P2'), contaNX());
    expect(classificarInteresse).toHaveBeenCalledTimes(1);             // não casou pela lista: foi pra IA (que diz false)
    expect(dms()).toHaveLength(1);
  });

  it('palavras_excluir por palavra inteira ("cancelar" bloqueia, "cancelamento" não)', async () => {
    h.automacoes = [dono({ palavras_excluir: ['cancelar'] })];
    await handleMessage(msg('quero saber se dá pra cancelar depois', 'P1'), contaNX());
    expect(dms()).toHaveLength(0);                                    // exclusão por palavra inteira venceu
    await handleMessage(msg('quero o cancelamento? não, quero o carro', 'P2'), contaNX());
    expect(dms()).toHaveLength(1);                                    // "cancelamento" não é "cancelar"
  });
});

describe('C10 — janela de 24h por conta e pessoa', () => {
  it('a janela da NEXUS não vale para a IO (e vice-versa), mesmo com o mesmo id de pessoa', async () => {
    (banco.tabelas.system_state ??= []).push({ key: `ig_janela:${NX}:P1`, value: 'x', updated_at: new Date().toISOString() });
    const base = { automation_id: 'a', recipient: 'P1', status: 'pending', needs_window: true, enviar_apos: passado, tentativas: 0, payload: { text: 'oi' } };
    (banco.tabelas.ig_queue ??= []).push(
      { ...base, id: 'nx', conta_ig_id: NX, tipo: 'followup', criado_em: '2026-12-02T10:00:01.000Z' },
      { ...base, id: 'io', tipo: 'followup', criado_em: '2026-12-02T10:00:02.000Z' },
    );
    banco.tabelas.ig_contacts = [];                                   // a IO não tem janela aberta com P1
    await drainIgQueue();
    const st = (id: string) => banco.tabelas.ig_queue!.find(r => r.id === id)!;
    expect(st('nx').status).toBe('sent');
    expect(st('io')).toMatchObject({ status: 'skipped', erro: 'janela_24h_fechada' });
  });

  it('DM na NEXUS grava a janela dela e NÃO mexe no ig_contacts da IO', async () => {
    h.automacoes = [auto('a', { conta_ig_id: NX })];
    await handleMessage(dm('P1'), contaNX());
    expect(banco.tabelas.system_state!.some(r => r.key === `ig_janela:${NX}:P1`)).toBe(true);
    expect(banco.tabelas.ig_contacts ?? []).toHaveLength(0);
  });
});

describe('C11 — teto por hora conferido já no 1º item das contas de fora', () => {
  it('NEXUS cheia: o 1º item não sai', async () => {
    process.env.IG_MAX_POR_HORA = '1';
    (banco.tabelas.system_state ??= []).push({ key: `ig_sent_c:${NX}:velho`, value: '1', updated_at: new Date().toISOString() });
    (banco.tabelas.ig_queue ??= []).push({ id: 'n1', tipo: 'dm', automation_id: 'a', recipient: 'P1', status: 'pending', needs_window: false, payload: { text: 'oi' }, enviar_apos: passado, criado_em: '2026-12-02T10:00:00.000Z', tentativas: 0, conta_ig_id: NX });
    const r = await drainIgQueue();
    expect(h.envios).toHaveLength(0);
    expect(r).toMatchObject({ enviados: 0, reason: 'teto_hora' });
  });
});

describe('C12 — renovação do token em todas as contas com token', () => {
  it('renova também a conta desligada; a falha de uma não impede a outra', async () => {
    const igc = await import('../services/instagram/igClient');
    const exp = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();            // vence em 3 dias
    banco.tabelas.ig_config = [
      { id: 1, ig_user_id: IO, access_token: 'tk-io', token_expires_at: exp, ativo: true },
      { id: 2, ig_user_id: NX, access_token: 'tk-nx', token_expires_at: exp, ativo: true },
      { id: 3, ig_user_id: OFF, access_token: 'tk-off', token_expires_at: exp, ativo: false },
    ];
    const { refreshIgToken } = await import('../services/instagram/igEngine');
    const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async (u: any) => {
      const url = String(u);
      if (url.includes('tk-nx')) return new Response('{"error":"x"}', { status: 400 });          // a NEXUS falha
      const tk = url.includes('tk-off') ? 'novo-off' : 'novo-io';
      return new Response(JSON.stringify({ access_token: tk, expires_in: 5184000 }), { status: 200 });
    });
    const r = await refreshIgToken();
    f.mockRestore();
    expect(r.ok).toBe(false);
    const tk = (id: number) => banco.tabelas.ig_config!.find(c => c.id === id)!.access_token;
    expect(tk(1)).toBe('novo-io');
    expect(tk(3)).toBe('novo-off');                                   // desligada, renovada mesmo assim
    expect(tk(2)).toBe('tk-nx');                                      // a que falhou ficou como estava
    void igc;
  });
});

describe('C13 — loadAutomations() sem conta vale como a conta padrão', () => {
  it('Facebook / menu frio enxergam as linhas sem dono E as com o ig_user_id da IO; nunca as da NEXUS', async () => {
    h.automacoes = [auto('sem-dono'), auto('dono-io', { conta_ig_id: IO }), auto('nx', { conta_ig_id: NX })];
    expect((await loadAutomations()).map(a => a.id).sort()).toEqual(['dono-io', 'sem-dono']);
  });
});

describe('limpeza dos livros curtos na rodada de drenagem', () => {
  const velho = (h: number) => new Date(Date.now() - h * 3600 * 1000).toISOString();
  const chaves = () => (banco.tabelas.system_state ?? []).map(r => r.key).sort();
  const semear = () => { banco.tabelas.system_state = [
    { key: 'ig_bot_mid:velho', value: '1', updated_at: velho(3) }, { key: 'ig_bot_mid:novo', value: '1', updated_at: velho(1) },
    { key: 'ig_ia:1:2026-11-28:a', value: '1', updated_at: velho(24 * 4) }, { key: 'ig_ia:1:2026-12-02:b', value: '1', updated_at: velho(2) },
    { key: 'ig_sent:x', value: '1', updated_at: velho(24 * 9) },
  ]; };

  it('apaga ig_bot_mid com mais de 2 h e ig_ia com mais de 3 dias; o resto fica', async () => {
    semear();
    await drainIgQueue();
    expect(chaves()).toEqual(['ig_bot_mid:novo', 'ig_ia:1:2026-12-02:b', 'ig_sent:x']);
  });

  it('se a limpeza falhar, a drenagem segue e envia', async () => {
    semear();
    banco.falha = (tabela, op) => (tabela === 'system_state' && op === 'delete' ? '57P01' : null);
    (banco.tabelas.ig_queue ??= []).push({ id: 'p1', tipo: 'dm', automation_id: 'a', recipient: 'P1', status: 'pending', needs_window: false, payload: { text: 'oi' }, enviar_apos: passado, criado_em: '2026-12-02T10:00:00.000Z', tentativas: 0 });
    const r = await drainIgQueue();
    expect(r.enviados).toBe(1);
  });
});
