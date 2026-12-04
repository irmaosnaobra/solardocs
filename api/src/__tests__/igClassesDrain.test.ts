import { describe, it, expect, vi, beforeEach } from 'vitest';

// Motor de classes na DRENAGEM da fila (04/12/2026): A3 (pub_ok com teto por hora) e A7 (limpeza dos livros novos).
// Mesmo desenho do igBlindagem.test.ts: banco falso, envio espião, sem rede.

const h = vi.hoisted(() => {
  process.env.META_SYSTEM_USER_TOKEN = 'tk';
  process.env.IG_AUTOMACAO_ENABLED = 'true';
  return { erro: null as null | ((alvo: string) => Error | null), automacoes: [] as any[] };
});

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./redesBancoFalso')).supabaseFalso }));
vi.mock('../utils/supabaseGerador', () => ({
  supabaseGerador: { from: () => ({ select: () => ({ eq: async () => ({ data: h.automacoes }) }) }) },
  geradorComServiceKey: false,
}));
vi.mock('../services/agenda/manychatLeadService', () => ({ ingestManychatLead: vi.fn(async () => ({ ok: true })) }));
vi.mock('../services/agents/zapiClient', () => ({ sendWhatsApp: vi.fn(), solardocViaIo: () => false }));
vi.mock('../services/io/prospeccaoConversaIg', () => ({ tratarRespostaProspeccao: vi.fn() }));
vi.mock('../services/instagram/igIa', () => ({ responderComIa: vi.fn(), conversaAtiva: vi.fn(async () => false) }));
vi.mock('../services/instagram/igClient', async () => {
  const real = await vi.importActual<any>('../services/instagram/igClient');
  const envia = async (alvo: string) => {
    const e = h.erro?.(alvo);
    if (e) throw e;
    return { message_id: 'm-' + alvo };
  };
  return {
    ...real,
    igEnv: () => ({ enabled: true, appId: 'a', appSecret: 's', redirectUri: '', verifyToken: '' }),
    getIgConfig: vi.fn(async () => ({ access_token: 'igtk', ig_user_id: '17841400000001' })),
    sendPrivateReply: vi.fn(async (_ig: string, comentario: string) => envia(comentario)),
    sendDM: vi.fn(async (_ig: string, pessoa: string) => envia(pessoa)),
    replyToComment: vi.fn(async (comentario: string) => envia(comentario)),
  };
});

import { banco } from './redesBancoFalso';
import { drainIgQueue } from '../services/instagram/igEngine';
import { limparCacheTetos } from '../services/instagram/igAvisos';

const agora = () => new Date().toISOString();
const publicas = () => (banco.tabelas.ig_queue ?? []).filter(r => r.tipo === 'public_reply' && r.status === 'pending');

function privada(id: string, extra: { pubOk?: string; pubFail?: string } = {}): void {
  (banco.tabelas.ig_queue ??= []).push({
    id, tipo: 'private_reply', automation_id: 'a1', recipient: id, status: 'pending', needs_window: false,
    payload: { text: 'oi', origem: 'organico', ...(extra.pubOk ? { pub_ok: extra.pubOk } : {}), ...(extra.pubFail ? { pub_fail: extra.pubFail } : {}) },
    enviar_apos: '2000-01-01T00:00:00.000Z', criado_em: '2026-12-04T10:00:00.000Z', tentativas: 0,
  });
}
const jaEnviadas = (n: number, minutosAtras = 5) => {
  for (let i = 0; i < n; i++) (banco.tabelas.ig_queue ??= []).push({
    id: 'env' + i, tipo: 'public_reply', status: 'sent', recipient: 'x' + i, payload: { text: 'ok' },
    claimed_at: new Date(Date.now() - minutosAtras * 60_000).toISOString(), enviar_apos: '2000-01-01T00:00:00.000Z', criado_em: agora(),
  });
};

beforeEach(() => {
  banco.reiniciar(); limparCacheTetos();
  h.erro = null; h.automacoes = [];
  process.env.IG_SPACING_MIN_MS = '0'; process.env.IG_SPACING_MAX_MS = '0';
  delete process.env.IG_MAX_POR_HORA; delete process.env.IG_CLASSES_ON; delete process.env.IG_PUB_OK_TETO_HORA;
});

describe('A3: pub_ok com teto de 20 por hora', () => {
  it('com 20 public_reply enviadas na última hora, o pub_ok NÃO é enfileirado (a DM já saiu)', async () => {
    process.env.IG_CLASSES_ON = 'true';
    jaEnviadas(20);
    privada('c1', { pubOk: 'Te chamei no direct' });
    const r = await drainIgQueue();
    expect(r.enviados).toBe(1);
    expect(banco.tabelas.ig_queue!.find(x => x.id === 'c1')!.status).toBe('sent');
    expect(publicas()).toHaveLength(0);
  });

  it('com 19 enviadas, o pub_ok é enfileirado; as de mais de 1 h não contam', async () => {
    process.env.IG_CLASSES_ON = 'true';
    jaEnviadas(19);
    jaEnviadas(0);
    (banco.tabelas.ig_queue ??= []).push({ id: 'velha', tipo: 'public_reply', status: 'sent', recipient: 'v', payload: {}, claimed_at: new Date(Date.now() - 90 * 60_000).toISOString(), enviar_apos: '2000-01-01T00:00:00.000Z' });
    privada('c1', { pubOk: 'Te chamei no direct' });
    await drainIgQueue();
    expect(publicas()).toHaveLength(1);
    expect(publicas()[0].payload.text).toBe('Te chamei no direct');
  });

  it('o pub_fail continua mesmo com o teto estourado (DM não saiu, a pessoa precisa saber)', async () => {
    process.env.IG_CLASSES_ON = 'true';
    jaEnviadas(25);
    h.erro = () => new Error('sendPrivateReply 400: {"error":{"code":100,"message":"x"}}');
    privada('c1', { pubOk: 'Te chamei no direct', pubFail: '@ana me chama no direct' });
    await drainIgQueue();
    expect(publicas().map(p => p.payload.text)).toEqual(['@ana me chama no direct']);
  });

  it('com as classes desligadas não há teto (como hoje)', async () => {
    jaEnviadas(30);
    privada('c1', { pubOk: 'Te chamei no direct' });
    await drainIgQueue();
    expect(publicas()).toHaveLength(1);
  });
});

describe('A7: limpeza de 3 dias dos livros do motor de classes', () => {
  const PREFIXOS = ['ig_classe:', 'ig_faq_ia:', 'ig_perg_pessoa:', 'ig_perg_faq:', 'ig_perg_vaga:', 'ig_pend_aviso:', 'ig_hater_aviso:',
    'ig_haters_resumo:', 'ig_haters_resumo_t:', 'ig_aviso_vaga:', 'ig_aviso_gap', 'ig_aviso_pausa', 'ig_ocultar:', 'ig_ocultar_pausa:', 'ig_cartao', 'ig_varre'];
  const semear = () => {
    const livro = (banco.tabelas.system_state ??= []);
    for (const p of PREFIXOS) {
      livro.push({ key: p + 'velha', value: '1', updated_at: new Date(Date.now() - 4 * 24 * 3600_000).toISOString() });
      livro.push({ key: p + 'nova', value: '1', updated_at: new Date(Date.now() - 2 * 24 * 3600_000).toISOString() });
    }
    livro.push({ key: 'ig_classes_desde', value: '1', updated_at: new Date(Date.now() - 9 * 24 * 3600_000).toISOString() });   // marca permanente
  };

  it('apaga o que tem mais de 3 dias e guarda o resto (e a marca permanente de início)', async () => {
    process.env.IG_CLASSES_ON = 'true';
    semear();
    await drainIgQueue();
    const chaves = (banco.tabelas.system_state ?? []).map(r => r.key);
    for (const p of PREFIXOS) {
      expect(chaves).not.toContain(p + 'velha');
      expect(chaves).toContain(p + 'nova');
    }
    expect(chaves).toContain('ig_classes_desde');
  });

  it('com as classes desligadas não mexe nesses livros', async () => {
    semear();
    await drainIgQueue();
    expect((banco.tabelas.system_state ?? []).map(r => r.key)).toContain('ig_classe:velha');
  });
});

const perguntaNaFila = (id: string, faqId: number | null = 7) => (banco.tabelas.ig_queue ??= []).push({
  id, tipo: 'public_reply', automation_id: null, recipient: id, status: 'pending', needs_window: false,
  payload: { text: 'Atendemos sim.', origem: 'organico', faq_id: faqId },
  enviar_apos: '2000-01-01T00:00:00.000Z', criado_em: '2026-12-04T10:00:0' + id.length + '.000Z', tentativas: 0,
});
const status = (id: string) => banco.tabelas.ig_queue!.find(x => x.id === id)!.status;
const classeDe = (ref: string) => (banco.tabelas.ig_events ?? []).filter(e => e.tipo === 'comment_classe' && e.ref === ref);

describe('R4-3: no máximo 3 respostas de pergunta por rodada da drenagem', () => {
  it('5 public_reply com faq_id na fila: saem 3, 2 ficam pending para a próxima rodada', async () => {
    for (const id of ['q1', 'q22', 'q333', 'q4444', 'q55555']) perguntaNaFila(id);
    const r1 = await drainIgQueue();
    expect(r1.enviados).toBe(3);
    expect(['q1', 'q22', 'q333', 'q4444', 'q55555'].filter(id => status(id) === 'pending')).toHaveLength(2);
    const r2 = await drainIgQueue();
    expect(r2.enviados).toBe(2);
    expect(['q1', 'q22', 'q333', 'q4444', 'q55555'].every(id => status(id) === 'sent')).toBe(true);
  });

  it('o public_reply sem faq_id (o "olha no direct") não entra nessa conta de 3', async () => {
    for (const id of ['q1', 'q22', 'q333']) perguntaNaFila(id);
    for (const id of ['d1', 'd22', 'd333']) perguntaNaFila(id, null);
    const r = await drainIgQueue();
    expect(r.enviados).toBe(6);
  });
});

describe('R4-7: resposta de pergunta que falha de vez volta a ser pendente', () => {
  const ERRO_DEFINITIVO = new Error('replyToComment 400: {"error":{"code":100,"message":"Unsupported post request. Object with ID does not exist"}}');

  it('comentário apagado: a linha de classe vira pendente_manual (e sobe no tempo para o cartão contá-la)', async () => {
    const antes = '2026-12-04T09:00:00.000Z';
    (banco.tabelas.ig_events ??= []).push({ id: 'k', tipo: 'comment_classe', ref: 'c9', classe: 'pergunta', pendente_manual: false, raw: { ramo: 'pergunta' }, criado_em: antes });
    perguntaNaFila('c9');
    h.erro = a => (a === 'c9' ? ERRO_DEFINITIVO : null);
    await drainIgQueue();
    expect(status('c9')).toBe('failed');
    const [ev] = classeDe('c9');
    expect(ev.pendente_manual).toBe(true);
    expect(Date.parse(ev.criado_em)).toBeGreaterThan(Date.parse(antes));
  });

  it('sem linha de classe, grava uma pendente', async () => {
    perguntaNaFila('c8');
    h.erro = () => ERRO_DEFINITIVO;
    await drainIgQueue();
    const evs = classeDe('c8');
    expect(evs).toHaveLength(1);
    expect(evs[0].pendente_manual).toBe(true);
  });

  it('o public_reply do "olha no direct" (sem faq_id) que falha NÃO vira pendente, e o que deu certo também não', async () => {
    perguntaNaFila('d1', null);
    perguntaNaFila('ok1');
    (banco.tabelas.ig_events ??= []).push({ id: 'k2', tipo: 'comment_classe', ref: 'ok1', classe: 'pergunta', pendente_manual: false, raw: {}, criado_em: agora() });
    h.erro = a => (a === 'd1' ? ERRO_DEFINITIVO : null);
    await drainIgQueue();
    expect(status('d1')).toBe('failed');
    expect(classeDe('d1')).toHaveLength(0);
    expect(classeDe('ok1')[0].pendente_manual).toBe(false);
  });

  it('erro de limite da Meta só adia (não vira pendente)', async () => {
    perguntaNaFila('c7');
    h.erro = () => new Error('replyToComment 400: {"error":{"code":4,"message":"Application request limit reached"}}');
    const r = await drainIgQueue();
    expect(r.adiados).toBe(1);
    expect(status('c7')).toBe('pending');
    expect(classeDe('c7')).toHaveLength(0);
  });
});
