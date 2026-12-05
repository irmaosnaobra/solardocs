import { describe, it, expect, vi, beforeEach } from 'vitest';

// Linha com `ignora_trava_card` fura a trava de 1 card por pessoa e conta a cada 72 h, só em outra conta (NEXUS), 05/12/2026.
// A reserva por pessoa da própria linha (7 dias no comentário, intervalo_dm_horas na DM) continua valendo. Na IO nada muda.

const IO = '17841475845665007';
const NX = '17841400099999999';

const h = vi.hoisted(() => {
  process.env.META_SYSTEM_USER_TOKEN = 'tk';
  process.env.IG_AUTOMACAO_ENABLED = 'true';
  return { automacoes: [] as any[] };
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
    sendPrivateReply: vi.fn(async () => ({ message_id: 'm-1' })),
    sendDM: vi.fn(async () => ({ message_id: 'm-1' })),
    replyToComment: vi.fn(async () => ({ id: 'r1' })),
    pessoaSegue: vi.fn(async () => null),
  };
});

import { banco } from './redesBancoFalso';
import { handleMessage, handleComment } from '../services/instagram/igEngine';
import { classificarInteresse } from '../services/instagram/igInteresse';
import type { IgConta } from '../services/instagram/igClient';

const contaIO: IgConta = { id: 1, ig_user_id: IO, token: 'tk-io', padrao: true, pausa_humano_horas: null };
const contaNX: IgConta = { id: 2, ig_user_id: NX, token: 'tk-nx', padrao: false, pausa_humano_horas: null, marca: 'nexus' };

const base = {
  nome: 'x', ativo: true, gatilhos: { comment: true, dm: true }, palavras_chave: [] as string[], match_tipo: 'qualquer', post_id: null,
  respostas_publicas: [], dm_boas_vindas: 'Valeu! Aqui está.', botao_rotulo: 'Ver agora', link_url: 'https://nexus.example/carros',
  lembrete_texto: null, lembrete_horas: 24, prioridade: 100, midias: [], fallback: false, produto: null, gate_off: true,
};
const linha = (id: string, extra: Record<string, any> = {}) => ({ ...base, id, ...extra });

const fila = () => banco.tabelas.ig_queue ?? [];
const eventos = (tipo: string) => (banco.tabelas.ig_events ?? []).filter(e => e.tipo === tipo);
const com = (id = 'c1') => ({ id, text: 'pode andar na rua?', from: { id: 'P9', username: 'ana' }, media: { id: 'M1' } });
const dm = (id = 'm1') => ({ sender: { id: 'P9' }, message: { mid: id, text: 'pode andar na rua?' } });
const travarCard = (conta: string) =>
  (banco.tabelas.system_state ??= []).push({ key: `ig_card:${conta}:P9`, value: new Date().toISOString(), updated_at: new Date().toISOString() });

beforeEach(() => {
  banco.reiniciar();
  h.automacoes = [];
  vi.mocked(classificarInteresse).mockReset(); vi.mocked(classificarInteresse).mockResolvedValue(false);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  process.env.IG_SPACING_MIN_MS = '0';
  process.env.IG_SPACING_MAX_MS = '0';
  banco.tabelas.ig_config = [
    { id: 1, ig_user_id: IO, access_token: 'tk-io', ativo: true },
    { id: 2, ig_user_id: NX, access_token: 'tk-nx', ativo: true },
  ];
});

describe('NEXUS, comentário, com o card genérico já reservado', () => {
  it('linha com ignora_trava_card enfileira o private_reply', async () => {
    h.automacoes = [linha('p', { conta_ig_id: NX, ignora_trava_card: true })];
    travarCard(NX);
    await handleComment(com(), contaNX);
    expect(fila().filter(r => r.tipo === 'private_reply')).toHaveLength(1);
    expect(eventos('dedup_card')).toHaveLength(0);
  });

  it('linha sem a flag grava dedup_card e não enfileira nada', async () => {
    h.automacoes = [linha('p', { conta_ig_id: NX })];
    travarCard(NX);
    await handleComment(com(), contaNX);
    expect(fila()).toHaveLength(0);
    expect(eventos('dedup_card')).toHaveLength(1);
  });

  it('a reserva por pessoa da linha vale: o mesmo comentário de novo (7 dias) não enfileira outra vez', async () => {
    h.automacoes = [linha('p', { conta_ig_id: NX, ignora_trava_card: true })];
    travarCard(NX);
    await handleComment(com('c1'), contaNX);
    await handleComment(com('c2'), contaNX);
    expect(fila().filter(r => r.tipo === 'private_reply')).toHaveLength(1);
    expect(eventos('dedup_pessoa')).toHaveLength(1);
  });
});

describe('NEXUS, DM, com o card genérico já reservado', () => {
  it('linha com ignora_trava_card enfileira a DM', async () => {
    h.automacoes = [linha('p', { conta_ig_id: NX, gatilhos: { dm: true }, ignora_trava_card: true })];
    travarCard(NX);
    await handleMessage({ ...dm(), recipient: { id: NX } }, contaNX);
    expect(fila().filter(r => r.tipo === 'dm')).toHaveLength(1);
    expect(eventos('dedup_card')).toHaveLength(0);
  });

  it('linha sem a flag grava dedup_card e não enfileira nada', async () => {
    h.automacoes = [linha('p', { conta_ig_id: NX, gatilhos: { dm: true } })];
    travarCard(NX);
    await handleMessage({ ...dm(), recipient: { id: NX } }, contaNX);
    expect(fila()).toHaveLength(0);
    expect(eventos('dedup_card')).toHaveLength(1);
  });

  it('a reserva por intervalo da linha vale: a mesma pergunta de novo dentro do prazo não enfileira outra vez', async () => {
    h.automacoes = [linha('p', { conta_ig_id: NX, gatilhos: { dm: true }, ignora_trava_card: true, intervalo_dm_horas: 24 })];
    travarCard(NX);
    await handleMessage({ ...dm('m1'), recipient: { id: NX } }, contaNX);
    await handleMessage({ ...dm('m2'), recipient: { id: NX } }, contaNX);
    expect(fila().filter(r => r.tipo === 'dm')).toHaveLength(1);
    expect(eventos('dedup_pessoa')).toHaveLength(1);
  });
});

describe('IO (conta padrão): a flag é ignorada', () => {
  it('comentário: a flag não muda nada (sem trava de card no comentário da IO, o private_reply sai)', async () => {
    h.automacoes = [linha('p', { ignora_trava_card: true })];
    await handleComment(com('c1'), contaIO);
    const chaves = (banco.tabelas.system_state ?? []).map(r => r.key);
    expect(chaves.some(k => k.startsWith('ig_card:'))).toBe(false); // IO: caminho antigo não usa a trava no comentário
    expect(fila().filter(r => r.tipo === 'private_reply')).toHaveLength(1);
  });

  it('DM: com ou sem a flag o resultado é o mesmo', async () => {
    const rodar = async (flag: boolean) => {
      banco.reiniciar();
      banco.tabelas.ig_config = [{ id: 1, ig_user_id: IO, access_token: 'tk-io', ativo: true }];
      h.automacoes = [linha('p', { gatilhos: { dm: true }, ...(flag ? { ignora_trava_card: true } : {}) })];
      await handleMessage({ ...dm(), recipient: { id: IO } }, contaIO);
      return { fila: fila().map(r => r.tipo), cards: eventos('dedup_card').length };
    };
    expect(await rodar(true)).toEqual(await rodar(false));
  });
});
