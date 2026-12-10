import { describe, it, expect, vi, beforeEach } from 'vitest';

// Toque de cadastro que sabe quem terminou o quiz (09/12/2026). O link da 1ª DM leva `r=<token>`, o quiz devolve o
// token e `cancelarToquesPorRef` apaga os toques de cadastro pendentes daquela pessoa. Banco falso em memória.

const IO = '17841475845665007';
const NX = '17841400099999999';

const h = vi.hoisted(() => {
  process.env.META_SYSTEM_USER_TOKEN = 'tk';
  process.env.IG_AUTOMACAO_ENABLED = 'true';
  return { envios: [] as { alvo: string; payload: any }[] };
});

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./redesBancoFalso')).supabaseFalso }));
vi.mock('../utils/supabaseGerador', () => ({
  supabaseGerador: { from: () => ({ select: () => ({ eq: async () => ({ data: [] }) }) }) },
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
    sendPrivateReply: vi.fn(async (_i: string, alvo: string, payload: any) => { h.envios.push({ alvo, payload }); return { message_id: 'm-' + alvo }; }),
    sendDM: vi.fn(async (_i: string, alvo: string, payload: any) => { h.envios.push({ alvo, payload }); return { message_id: 'm-' + alvo }; }),
    replyToComment: vi.fn(async () => ({ id: 'r1' })),
    pessoaSegue: vi.fn(async () => null),
  };
});

import { banco } from './redesBancoFalso';
import { comRefNaUrl, comRefNoTexto, payloadComRef, cancelarToquesPorRef, chaveRef, limparRefsVelhas, _zerarFaxinaRef } from '../services/instagram/igRef';
import { drainIgQueue } from '../services/instagram/igEngine';

const T = 'AbCd-_12xyz9';

describe('comRefNaUrl (pura)', () => {
  it('URL de /io/ sem query ganha ?r=', () => {
    expect(comRefNaUrl('https://solardoc.app/io/interesse', T)).toBe(`https://solardoc.app/io/interesse?r=${T}`);
  });
  it('com query: mantém o que já existe e acrescenta r', () => {
    const u = new URL(comRefNaUrl('https://solardoc.app/io/eletroposto?src=ig&utm_medium=dm', T));
    expect(u.searchParams.get('src')).toBe('ig');
    expect(u.searchParams.get('utm_medium')).toBe('dm');
    expect(u.searchParams.get('r')).toBe(T);
  });
  it('r repetido é substituído, não duplicado', () => {
    const u = new URL(comRefNaUrl('https://solardoc.app/io/solar?r=velho&r=outro&src=ig', T));
    expect(u.searchParams.getAll('r')).toEqual([T]);
    expect(u.searchParams.get('src')).toBe('ig');
  });
  it('URL que não é solardoc.app/io/ fica igual', () => {
    for (const u of ['https://solardoc.app/simular', 'https://instagram.com/io/x', 'https://nexus.example/cadastro', 'https://solardoc.app.evil.com/io/x', 'nao é url', '']) {
      expect(comRefNaUrl(u, T)).toBe(u);
    }
  });
  it('token fora do formato não mexe na URL', () => {
    expect(comRefNaUrl('https://solardoc.app/io/solar', 'a b')).toBe('https://solardoc.app/io/solar');
  });
  it('texto: só a URL muda; payloadComRef cobre botão, botões e cartões', () => {
    expect(comRefNoTexto('Oi!\n\nhttps://solardoc.app/io/solar?src=ig e pronto', T)).toBe(`Oi!\n\nhttps://solardoc.app/io/solar?src=ig&r=${T} e pronto`);
    const p = payloadComRef({
      text: 'x', button: { url: 'https://solardoc.app/io/a', title: 'A' },
      buttons: [{ url: 'https://solardoc.app/io/b', title: 'B' }, { url: 'https://outro.com/c', title: 'C' }],
      cards: [{ title: 't', buttons: [{ url: 'https://solardoc.app/io/d', title: 'D' }] }],
    }, T);
    expect(p.button.url).toContain(`r=${T}`);
    expect(p.buttons[0].url).toContain(`r=${T}`);
    expect(p.buttons[1].url).toBe('https://outro.com/c');
    expect(p.cards[0].buttons[0].url).toContain(`r=${T}`);
  });
});

const fila = () => banco.tabelas.ig_queue ?? [];
const toque = (id: string, extra: Record<string, any> = {}) => (banco.tabelas.ig_queue ??= []).push({
  id, tipo: 'followup', recipient: 'P1', status: 'pending', needs_window: true, enviar_apos: '2999-01-01T00:00:00.000Z',
  payload: { text: 'Conseguiu fazer seu cadastro?', button: { url: 'https://solardoc.app/io/interesse?r=' + T, title: 'Cadastrar' }, seq: { passo: 0 } }, ...extra,
});
const guardar = (valor: any, token = T) => (banco.tabelas.system_state ??= []).push({ key: chaveRef(token), value: valor, updated_at: new Date().toISOString() });

beforeEach(() => {
  banco.reiniciar(); h.envios.length = 0;
  process.env.IG_SPACING_MIN_MS = '0'; process.env.IG_SPACING_MAX_MS = '0';
  banco.tabelas.ig_config = [{ id: 1, ig_user_id: IO, access_token: 'tk-io', ativo: true }, { id: 2, ig_user_id: NX, access_token: 'tk-nx', ativo: true }];
});

describe('cancelarToquesPorRef', () => {
  it('token fora do formato (ou que não é texto): não toca em nada', async () => {
    guardar({ ig_user_id: 'P1', conta_ig_id: null, em: new Date().toISOString() }); toque('q1');
    for (const t of ['', 'curto', 'tem espaço aqui', 'x'.repeat(33), undefined, null, 42, { a: 1 }]) expect(await cancelarToquesPorRef(t)).toBe(0);
    expect(fila()[0].status).toBe('pending');
    expect(banco.tabelas.system_state).toHaveLength(1);
  });

  it('token que não existe: não faz nada', async () => {
    toque('q1');
    expect(await cancelarToquesPorRef(T)).toBe(0);
    expect(fila()[0].status).toBe('pending');
  });

  it('token com mais de 7 dias: não cancela', async () => {
    guardar({ ig_user_id: 'P1', conta_ig_id: null, em: new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString() }); toque('q1');
    expect(await cancelarToquesPorRef(T)).toBe(0);
    expect(fila()[0].status).toBe('pending');
  });

  it('caminho feliz: cancela só o toque pendente da pessoa e da conta com botão para /io/, e apaga a chave', async () => {
    guardar({ ig_user_id: 'P1', conta_ig_id: null, em: new Date().toISOString() });
    toque('cadastro');
    toque('semBotao', { payload: { text: 'Já segue a gente?', seq: { passo: 1 } } });
    toque('botaoOutroSite', { payload: { text: 'x', button: { url: 'https://instagram.com/irmaosnaobra__', title: 'Perfil' }, seq: { passo: 2 } } });
    toque('outraPessoa', { recipient: 'P2' });
    toque('outraConta', { conta_ig_id: NX });
    toque('jaSaiu', { status: 'sent' });
    toque('lembrete1h', { tipo: 'followup_1h' });
    expect(await cancelarToquesPorRef(T)).toBe(1);
    const st = (id: string) => fila().find(r => r.id === id)!;
    expect(st('cadastro')).toMatchObject({ status: 'skipped', erro: 'ja_marcou' });
    for (const id of ['semBotao', 'botaoOutroSite', 'outraPessoa', 'outraConta', 'lembrete1h']) expect(st(id).status).toBe('pending');
    expect(st('jaSaiu').status).toBe('sent');
    expect(banco.tabelas.system_state).toHaveLength(0);
  });

  it('conta da NEXUS: só cancela item da conta gravada no token', async () => {
    guardar({ ig_user_id: 'P1', conta_ig_id: NX, em: new Date().toISOString() });
    toque('daIO'); toque('daNX', { conta_ig_id: NX });
    expect(await cancelarToquesPorRef(T)).toBe(1);
    expect(fila().find(r => r.id === 'daNX')!.status).toBe('skipped');
    expect(fila().find(r => r.id === 'daIO')!.status).toBe('pending');
  });

  it('erro do banco não sobe para quem chamou', async () => {
    banco.falha = () => '500';
    await expect(cancelarToquesPorRef(T)).resolves.toBe(0);
  });
});

describe('drenagem: a 1ª DM da sequência leva o token', () => {
  const passos = [
    { apos_min: 5, texto: 'Conseguiu fazer seu cadastro?', botao_rotulo: 'Cadastrar', link_url: 'https://solardoc.app/io/interesse?src=ig' },
    { apos_min: 30, texto: 'Já segue a gente?', botao_rotulo: 'Ver perfil', link_url: 'https://instagram.com/irmaosnaobra__', pular_se_segue: true },
  ];
  const primeira = (payload: any) => (banco.tabelas.ig_queue ??= []).push({
    id: 'dm1', tipo: 'dm', automation_id: 'a1', recipient: 'P1', status: 'pending', needs_window: false, tentativas: 0,
    enviar_apos: '2000-01-01T00:00:00.000Z', criado_em: '2026-12-09T10:00:00.000Z',
    payload: { ...payload, seq_agendar: { para: 'P1', passos } },
  });

  it('o r entra no botão da 1ª DM e no botão do passo de cadastro; o passo de outro site fica igual; a chave liga ao contato', async () => {
    primeira({ text: 'Aqui está!', button: { url: 'https://solardoc.app/io/eletroposto?src=ig', title: 'Abrir' } });
    await drainIgQueue();
    const url = new URL(h.envios[0].payload.button.url);
    const token = url.searchParams.get('r')!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{8,32}$/);
    expect(url.searchParams.get('src')).toBe('ig');
    const seq = fila().filter(r => r.tipo === 'followup');
    expect(seq).toHaveLength(2);
    expect(new URL(seq[0].payload.button.url).searchParams.get('r')).toBe(token);
    expect(new URL(seq[0].payload.button.url).searchParams.get('src')).toBe('ig');
    expect(seq[1].payload.button.url).toBe('https://instagram.com/irmaosnaobra__');
    expect(banco.tabelas.system_state!.find(r => r.key === chaveRef(token))!.value).toMatchObject({ ig_user_id: 'P1', conta_ig_id: null });
    // e o ciclo fecha: o quiz devolve o token e só o toque de cadastro some
    expect(await cancelarToquesPorRef(token)).toBe(1);
    expect(fila().filter(r => r.tipo === 'followup').map(r => r.status)).toEqual(['skipped', 'pending']);
  });

  it('1ª DM em texto puro com o link cru também leva o r', async () => {
    primeira({ text: 'Aqui está!\n\nhttps://solardoc.app/io/solar?src=ig' });
    await drainIgQueue();
    expect(h.envios[0].payload.text).toMatch(/^Aqui está!\n\nhttps:\/\/solardoc\.app\/io\/solar\?src=ig&r=[A-Za-z0-9_-]{12}$/);
  });

  it('DM sem sequência sai exatamente como era e não grava token', async () => {
    (banco.tabelas.ig_queue ??= []).push({
      id: 'dm2', tipo: 'dm', automation_id: 'a1', recipient: 'P3', status: 'pending', needs_window: false, tentativas: 0,
      enviar_apos: '2000-01-01T00:00:00.000Z', criado_em: '2026-12-09T10:00:00.000Z',
      payload: { text: 'Oi', button: { url: 'https://solardoc.app/io/solar', title: 'Abrir' } },
    });
    await drainIgQueue();
    expect(h.envios[0].payload.button.url).toBe('https://solardoc.app/io/solar');
    expect((banco.tabelas.system_state ?? []).some(r => String(r.key).startsWith('ig_ref:'))).toBe(false);
  });
});

describe('limparRefsVelhas', () => {
  const DIA = 24 * 3600 * 1000;
  const linha = (key: string, idadeMs: number) => (banco.tabelas.system_state ??= []).push({ key, value: {}, updated_at: new Date(Date.now() - idadeMs).toISOString() });
  const chaves = () => (banco.tabelas.system_state ?? []).map(r => r.key).sort();

  beforeEach(() => { _zerarFaxinaRef(); });

  it('apaga só ig_ref: com mais de 7 dias; as novas e as outras chaves ficam', async () => {
    linha('ig_ref:velha0001', 8 * DIA); linha('ig_ref:nova00001', 1 * DIA); linha('ig_ref:seisdias1', 6 * DIA);
    linha('ig_seq:x:y', 30 * DIA); linha('outra:chave', 30 * DIA);
    expect(await limparRefsVelhas()).toBe(true);
    expect(chaves()).toEqual(['ig_ref:nova00001', 'ig_ref:seisdias1', 'ig_seq:x:y', 'outra:chave']);
  });

  it('roda no máximo 1 vez por hora; passada a hora, roda de novo', async () => {
    const t0 = Date.now();
    expect(await limparRefsVelhas(t0)).toBe(true);
    linha('ig_ref:velha0001', 8 * DIA);
    expect(await limparRefsVelhas(t0 + 30 * 60_000)).toBe(false);
    expect(chaves()).toEqual(['ig_ref:velha0001']);
    expect(await limparRefsVelhas(t0 + 61 * 60_000)).toBe(true);
    expect(chaves()).toEqual([]);
  });

  it('erro do banco não sobe', async () => {
    banco.falha = () => '500';
    await expect(limparRefsVelhas()).resolves.toBe(true);
  });

  it('a drenagem dispara a faxina (uma vez) e a DM sai do mesmo jeito', async () => {
    linha('ig_ref:velha0001', 8 * DIA);
    (banco.tabelas.ig_queue ??= []).push({
      id: 'dmF', tipo: 'dm', automation_id: 'a1', recipient: 'P9', status: 'pending', needs_window: false, tentativas: 0,
      enviar_apos: '2000-01-01T00:00:00.000Z', criado_em: '2026-12-09T10:00:00.000Z', payload: { text: 'Oi' },
    });
    const r = await drainIgQueue();
    expect(r.enviados).toBe(1);
    expect(chaves().filter(k => k.startsWith('ig_ref:'))).toEqual([]);
  });
});
