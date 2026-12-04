import { describe, it, expect, vi, beforeEach } from 'vitest';

// Eventos de messaging SEM `message` (aviso de leitura, reação, mensagem apagada) não abrem a janela de 24 h na Meta.
// Em 04/12/2026 a NEXUS (automação de DM 'qualquer') tentou card em cima de "visualizou" e a Meta recusou com
// "outside of allowed window". Aqui se prova que o motor ignora esses eventos e que a mensagem de verdade segue abrindo.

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
import { handleMessage } from '../services/instagram/igEngine';
import type { IgConta } from '../services/instagram/igClient';

const contaIO: IgConta = { id: 1, ig_user_id: IO, token: 'tk-io', padrao: true, pausa_humano_horas: null };
const contaNX: IgConta = { id: 2, ig_user_id: NX, token: 'tk-nx', padrao: false, pausa_humano_horas: 12, marca: 'nexus' };

const dmQualquer = {
  id: 'dm-qualquer', nome: 'x', ativo: true, gatilhos: { dm: true }, palavras_chave: [], match_tipo: 'qualquer', post_id: null,
  respostas_publicas: [], dm_boas_vindas: 'Valeu! Aqui está.', botao_rotulo: 'Ver agora', link_url: 'https://nexus.example/carros',
  lembrete_texto: null, lembrete_horas: 24, prioridade: 100, midias: [], fallback: false, produto: null, gate_off: true,
  conta_ig_id: NX,
};

const leitura = (conta: string) => ({ sender: { id: 'p1' }, recipient: { id: conta }, timestamp: Date.now(), read: { mid: 'x' } });
const reacao = (conta: string) => ({ sender: { id: 'p1' }, recipient: { id: conta }, timestamp: Date.now(), reaction: { mid: 'x', action: 'react', reaction: 'love' } });
const apagada = (conta: string) => ({ sender: { id: 'p1' }, recipient: { id: conta }, message: { mid: 'del-1', is_deleted: true } });
const texto = (conta: string) => ({ sender: { id: 'p1' }, recipient: { id: conta }, message: { mid: 'm-texto', text: 'oi' } });
const anexo = (conta: string) => ({ sender: { id: 'p1' }, recipient: { id: conta }, message: { mid: 'm-foto', attachments: [{ type: 'image' }] } });

const janelas = () => (banco.tabelas.system_state ?? []).filter(r => String(r.key).startsWith('ig_janela:'));
const fila = () => banco.tabelas.ig_queue ?? [];
const contatos = () => banco.tabelas.ig_contacts ?? [];

beforeEach(() => {
  banco.reiniciar();
  h.automacoes = [dmQualquer];
  process.env.IG_SPACING_MIN_MS = '0';
  process.env.IG_SPACING_MAX_MS = '0';
  banco.tabelas.ig_config = [
    { id: 1, ig_user_id: IO, access_token: 'tk-io', ativo: true },
    { id: 2, ig_user_id: NX, access_token: 'tk-nx', ativo: true },
  ];
});

describe('evento sem message na conta NÃO padrão (NEXUS)', () => {
  it('aviso de leitura: não grava janela e não enfileira nada', async () => {
    await handleMessage(leitura(NX), contaNX);
    expect(janelas()).toHaveLength(0);
    expect(fila()).toHaveLength(0);
  });

  it('reação: não grava janela e não enfileira nada', async () => {
    await handleMessage(reacao(NX), contaNX);
    expect(janelas()).toHaveLength(0);
    expect(fila()).toHaveLength(0);
  });

  it('mensagem apagada (message.is_deleted): não grava janela e não enfileira nada', async () => {
    await handleMessage(apagada(NX), contaNX);
    expect(janelas()).toHaveLength(0);
    expect(fila()).toHaveLength(0);
  });

  it('controle positivo: mensagem com texto abre a janela e dispara a automação', async () => {
    await handleMessage(texto(NX), contaNX);
    expect(janelas().some(r => r.key === `ig_janela:${NX}:p1`)).toBe(true);
    expect(fila().some(r => r.tipo === 'dm')).toBe(true);
  });

  it('controle positivo: anexo sem texto (foto) TEM message e continua abrindo a janela', async () => {
    await handleMessage(anexo(NX), contaNX);
    expect(janelas().some(r => r.key === `ig_janela:${NX}:p1`)).toBe(true);
  });
});

describe('evento sem message na conta padrão (IO)', () => {
  it('aviso de leitura não chama o upsert de contato que abre a janela', async () => {
    await handleMessage(leitura(IO), contaIO);
    expect(contatos()).toHaveLength(0);
    expect(fila()).toHaveLength(0);
  });

  it('reação também não', async () => {
    await handleMessage(reacao(IO), contaIO);
    expect(contatos()).toHaveLength(0);
  });

  it('controle positivo: mensagem com texto grava o contato com last_reply_at', async () => {
    await handleMessage(texto(IO), contaIO);
    expect(contatos().some(c => c.ig_user_id === 'p1' && c.last_reply_at)).toBe(true);
  });
});
