import { describe, it, expect, vi, beforeEach } from 'vitest';

// NEXUS (outra conta), 14/12/2026: o post de PRODUTO (kit de mergulho) responde só pelas linhas fixadas nele, e quem
// veio dele fica 7 dias sem as linhas de DM de outro produto (o card dos carros). Na IO nada muda.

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
const com = (id = 'c1', text = 'eu quero', media = 'MERG') => ({ id, text, from: { id: 'P9', username: 'ana' }, media: { id: media } });
const dm = (id = 'm1', text = 'quero saber mais') => ({ sender: { id: 'P9' }, message: { mid: id, text } });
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

const INTERESSE = ['quero', 'eu quero', 'catalogo', 'preco', 'valor', 'quanto custa'];
// As linhas de hoje da NEXUS: carros (comentário e DM, sem mídia) e preço do carro (prioridade 15).
const carrosComentario = () => linha('carros-com', {
  conta_ig_id: NX, gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: INTERESSE, prioridade: 20, link_url: 'https://solardoc.app/nexus/interesse',
});
const carrosPreco = () => linha('carros-preco', {
  conta_ig_id: NX, gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['preco', 'valor', 'quanto custa'], prioridade: 15,
  dm_boas_vindas: 'O preço depende da liberação 100% no Brasil.', link_url: 'https://solardoc.app/nexus/interesse',
});
const carrosDm = () => linha('carros-dm', {
  conta_ig_id: NX, gatilhos: { dm: true, story: true }, match_tipo: 'qualquer', prioridade: 30, intervalo_dm_horas: 72, link_url: 'https://solardoc.app/nexus/interesse',
});
// As linhas novas, fixadas no Reels do mergulho.
const mergEuQuero = () => linha('merg-a', {
  conta_ig_id: NX, gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['eu quero', 'quero'], prioridade: 5, midias: ['MERG'],
  produto: 'nexus_mergulho', ignora_trava_card: true, link_url: 'https://solardoc.app/nexus/interesse?p=mergulho',
});
const mergPreco = () => linha('merg-b', {
  conta_ig_id: NX, gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['preco', 'valor', 'quanto custa'], prioridade: 6, midias: ['MERG'],
  produto: 'nexus_mergulho', ignora_trava_card: true, link_url: 'https://solardoc.app/nexus/interesse?p=mergulho',
});
const todas = () => [carrosComentario(), carrosPreco(), carrosDm(), mergEuQuero(), mergPreco()];
const filaDe = (tipo: string) => fila().filter(r => r.tipo === tipo).map(r => r.automation_id);

describe('NEXUS, comentário no Reels do mergulho', () => {
  it('"EU QUERO" sai pela linha do mergulho', async () => {
    h.automacoes = todas();
    await handleComment(com('c1', 'EU QUERO'), contaNX);
    expect(filaDe('private_reply')).toEqual(['merg-a']);
  });

  it('pergunta de preço sai pela linha (b) do mergulho, nunca pela resposta de preço dos carros', async () => {
    h.automacoes = todas();
    await handleComment(com('c1', 'qual o valor?'), contaNX);
    expect(filaDe('private_reply')).toEqual(['merg-b']);
  });

  it('comentário que só casaria a linha geral dos carros ("manda o catalogo") fica sem resposta no post do mergulho', async () => {
    h.automacoes = todas();
    await handleComment(com('c1', 'manda o catalogo'), contaNX);
    expect(fila()).toHaveLength(0);
  });

  it('em outro post (sem linha fixada) os carros respondem como antes', async () => {
    h.automacoes = todas();
    await handleComment(com('c1', 'eu quero', 'CARRO1'), contaNX);
    expect(filaDe('private_reply')).toEqual(['carros-com']);
  });

  it('quem já recebeu o card dos carros nas últimas 72 h ainda recebe o do mergulho (fura a trava)', async () => {
    h.automacoes = todas();
    travarCard(NX);
    await handleComment(com('c1', 'eu quero'), contaNX);
    expect(filaDe('private_reply')).toEqual(['merg-a']);
  });
});

describe('NEXUS, DM de quem veio do Reels do mergulho', () => {
  it('a resposta na DM não recebe o card dos carros (silêncio, a equipe responde)', async () => {
    h.automacoes = todas();
    await handleComment(com('c1', 'eu quero'), contaNX);
    banco.tabelas.ig_queue = [];
    await handleMessage({ ...dm('m1', 'quanto custa o scooter?'), recipient: { id: NX } }, contaNX);
    expect(fila()).toHaveLength(0);
  });

  it('com uma linha de DM do mesmo produto, é ela que responde', async () => {
    h.automacoes = [...todas(), linha('merg-dm', {
      conta_ig_id: NX, gatilhos: { dm: true }, match_tipo: 'qualquer', prioridade: 40, produto: 'nexus_mergulho', ignora_trava_card: true,
    })];
    await handleComment(com('c1', 'eu quero'), contaNX);
    banco.tabelas.ig_queue = [];
    await handleMessage({ ...dm('m1', 'quanto custa?'), recipient: { id: NX } }, contaNX);
    expect(filaDe('dm')).toEqual(['merg-dm']);
  });

  it('quem nunca comentou no mergulho segue recebendo o card dos carros na DM', async () => {
    h.automacoes = todas();
    await handleMessage({ ...dm('m1', 'quero saber mais'), recipient: { id: NX } }, contaNX);
    expect(filaDe('dm')).toEqual(['carros-dm']);
  });

  it('depois de 7 dias da resposta do mergulho, a DM volta ao normal', async () => {
    h.automacoes = todas();
    const velho = new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString();
    (banco.tabelas.system_state ??= []).push({ key: 'ig_auto:merg-a:P9', value: velho, updated_at: velho });
    await handleMessage({ ...dm('m1', 'quero saber mais'), recipient: { id: NX } }, contaNX);
    expect(filaDe('dm')).toEqual(['carros-dm']);
  });
});

describe('IO (conta padrão): nada muda', () => {
  it('linha fixada num post não cala as outras linhas da IO naquele post', async () => {
    h.automacoes = [
      linha('io-geral', { gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['quero'], prioridade: 20 }),
      linha('io-fixa', { gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['orcamento'], prioridade: 5, midias: ['MERG'], produto: 'solar' }),
    ];
    await handleComment(com('c1', 'eu quero'), contaIO);
    expect(filaDe('private_reply')).toEqual(['io-geral']);
  });
});
