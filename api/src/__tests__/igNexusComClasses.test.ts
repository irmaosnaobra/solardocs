import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// R6 (04/12/2026): as 5 classes valem SÓ para a conta da IO. A NEXUS tem de dar exatamente o mesmo resultado com
// IG_CLASSES_ON ligada e desligada, com IG_OCULTAR_HOSTIL nos dois valores. Aqui roda um roteiro de comentários e DMs da
// NEXUS (as regras aprovadas em 04/12: palavra_pergunta com filtro de palpite, DM só de confirmação sem card, IA com
// 4+ palavras ou "?" e 2+, crítica visível, spam oculto sem WhatsApp, sempreOcultar) e compara os efeitos.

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
vi.mock('../services/instagram/igClasse', async () => {
  const real = await vi.importActual<any>('../services/instagram/igClasse');
  return { ...real, classificarClasse: vi.fn(async () => ({ classe: 'pergunta', confianca: 0.95, motivo: 'x' })) };
});
vi.mock('../services/instagram/igClient', async () => {
  const real = await vi.importActual<any>('../services/instagram/igClient');
  return {
    ...real,
    igEnv: () => ({ enabled: true, appId: 'a', appSecret: 's', redirectUri: '', verifyToken: '' }),
    getIgConfig: vi.fn(async () => ({ id: 1, access_token: 'tk-io', ig_user_id: IO })),
    sendPrivateReply: vi.fn(async () => ({ message_id: 'm-1' })),
    sendDM: vi.fn(async () => ({ message_id: 'm-1' })),
    replyToComment: vi.fn(async () => ({ id: 'r1' })),
    pessoaSegue: vi.fn(async () => null),
  };
});

import { banco } from './redesBancoFalso';
import { handleMessage, handleComment } from '../services/instagram/igEngine';
import { classificarInteresse } from '../services/instagram/igInteresse';
import { classificarClasse } from '../services/instagram/igClasse';
import { rodadaPendentesIg } from '../services/instagram/igAvisos';
import { sendWhatsApp } from '../services/agents/zapiClient';
import type { IgConta } from '../services/instagram/igClient';

const contaNX: IgConta = { id: 2, ig_user_id: NX, token: 'tk-nx', padrao: false, pausa_humano_horas: null, marca: 'nexus' };
const base = {
  nome: 'x', ativo: true, gatilhos: { comment: true, dm: true }, palavras_chave: [] as string[], match_tipo: 'qualquer', post_id: null,
  respostas_publicas: [], dm_boas_vindas: 'Valeu! Aqui está.', botao_rotulo: 'Ver agora', link_url: 'https://nexus.example/carros',
  lembrete_texto: null, lembrete_horas: 24, prioridade: 100, midias: [], fallback: false, produto: null, gate_off: true,
};
const linha = (id: string, extra: Record<string, any> = {}) => ({ ...base, id, conta_ig_id: NX, ...extra });

const com = (texto: string, id: string, de = 'P' + id) => ({ id, text: texto, from: { id: de, username: 'u' + de }, media: { id: 'M1' } });
const dm = (texto: string, id: string) => ({ sender: { id }, message: { mid: 'm-' + id, text: texto } });

/** O roteiro da NEXUS. Devolve só o que importa (sem horários nem ids gerados). */
async function roteiro(classes: boolean, ocultar: boolean) {
  banco.reiniciar();
  vi.mocked(sendWhatsApp).mockClear(); vi.mocked(classificarInteresse).mockClear(); vi.mocked(classificarClasse).mockClear();
  if (classes) process.env.IG_CLASSES_ON = 'true'; else delete process.env.IG_CLASSES_ON;
  if (ocultar) process.env.IG_OCULTAR_HOSTIL = 'true'; else delete process.env.IG_OCULTAR_HOSTIL;
  process.env.IG_PERGUNTA_IA_ON = 'true';
  banco.tabelas.ig_config = [
    { id: 1, ig_user_id: IO, access_token: 'tk-io', ativo: true },
    { id: 2, ig_user_id: NX, access_token: 'tk-nx', ativo: true },
  ];
  h.automacoes = [
    linha('pergunta', { match_tipo: 'palavra_pergunta', palavras_chave: ['valor', 'preco'] }),
    linha('interesse', { match_tipo: 'interesse', palavras_chave: ['quero'], ia_contexto: 'Minicarros.', prioridade: 50 }),
  ];
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
  try {
    const comentarios: Array<[string, string]> = [
      ['Quem compra é trouxa', 'c1'],                                   // xingamento: oculta (sempreOcultar) + WhatsApp
      ['esses carros são vendidos a preço lixo lá fora', 'c2'],         // crítica: visível + WhatsApp
      ['Привет, как дела', 'c3'],                                       // spam: oculta, sem WhatsApp
      ['Qual o valor?', 'c4'],                                          // palavra_pergunta casa
      ['pago 500 reais nele', 'c5'],                                    // palpite: não casa
      ['top demais', 'c6'],                                             // sem IA (menos de 4 palavras)
      ['achei muito interessante esse carrinho elétrico', 'c7'],        // IA (4+ palavras)
      ['vocês atendem em Uberaba?', 'c8'],                              // pergunta: nada de FAQ pública na NEXUS
      ['quero meu dinheiro de volta', 'c9'],
    ];
    for (const [t, id] of comentarios) await handleComment(com(t, id), contaNX);
    await handleMessage(dm('Já fiz', 'D1'), contaNX);
    await handleMessage(dm('tem em Uberlândia?', 'D2'), contaNX);
    if (classes) await rodadaPendentesIg();                              // varredura e cartão não podem achar nada da NEXUS
    return {
      fila: (banco.tabelas.ig_queue ?? []).map(r => ({ tipo: r.tipo, recipient: r.recipient, conta: r.conta_ig_id ?? null, texto: r.payload?.text ?? null, pub_ok: r.payload?.pub_ok ?? null })),
      zaps: vi.mocked(sendWhatsApp).mock.calls.map(c => String(c[1])),
      ocultou: f.mock.calls.map(c => String(c[0])).filter(u => u.includes('hide=true')).map(u => u.replace(/^.*\/(\w+)\?.*access_token=(\w[\w-]*).*$/, '$1:$2')),
      iaInteresse: vi.mocked(classificarInteresse).mock.calls.length,
      iaClasses: vi.mocked(classificarClasse).mock.calls.length,
      haters: banco.tabelas.ig_haters ?? [],
      classes: (banco.tabelas.ig_events ?? []).filter(e => e.tipo === 'comment_classe'),
      ledgers: (banco.tabelas.system_state ?? []).map(r => String(r.key)).filter(k => k.startsWith('ig_') && !k.startsWith('ig_classes_') && k !== 'ig_varre').sort(),   // ig_varre é a marca da própria varredura
      tiposEventos: (banco.tabelas.ig_events ?? []).map(e => e.tipo).sort(),
      rawComentarios: (banco.tabelas.ig_events ?? []).filter(e => e.tipo === 'comment').map(e => Object.keys(e.raw || {}).sort().join(',')),
    };
  } finally { f.mockRestore(); }
}

afterEach(() => { delete process.env.IG_CLASSES_ON; delete process.env.IG_OCULTAR_HOSTIL; delete process.env.IG_PERGUNTA_IA_ON; });
beforeEach(() => { process.env.IG_SPACING_MIN_MS = '0'; process.env.IG_SPACING_MAX_MS = '0'; });

describe('NEXUS: mesmo resultado com IG_CLASSES_ON ligada e desligada (IG_OCULTAR_HOSTIL nos dois valores)', () => {
  for (const ocultar of [false, true]) {
    it(`IG_OCULTAR_HOSTIL=${ocultar}`, async () => {
      const desligada = await roteiro(false, ocultar);
      const ligada = await roteiro(true, ocultar);
      expect(ligada).toEqual(desligada);
      // o roteiro não é vazio: as regras da NEXUS aparecem
      expect(desligada.ocultou.length).toBe(2);                           // xingamento e spam, mesmo sem a variável (sempreOcultar)
      expect(desligada.ocultou.every(o => o.endsWith(':tk-nx'))).toBe(true);
      expect(desligada.zaps.filter(z => z.includes('COMENTÁRIO HOSTIL'))).toHaveLength(2);   // xingamento e crítica; spam não avisa
      expect(desligada.zaps.some(z => z.includes('Crítica ao produto'))).toBe(true);
      expect(desligada.fila.length).toBeGreaterThan(0);
      expect(ligada.iaClasses).toBe(0);
      expect(ligada.haters).toHaveLength(0);
      expect(ligada.classes).toHaveLength(0);
      expect(ligada.ledgers.filter(k => /^ig_(classe:|faq_ia|perg_|pend_aviso|hater_aviso|aviso_|ocultar|cartao)/.test(k))).toEqual([]);   // nenhum livro novo
    });
  }
});
