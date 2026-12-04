// ─────────────────────────────────────────────────────────────────────────────
// Ramos do comentário por CLASSE (04/12/2026). Chamado pelo handleComment SÓ com IG_CLASSES_ON=true.
//
//   hater       → o igEngine usa o tratarHostil (esconde só com IG_OCULTAR_HOSTIL) e aqui se registra em ig_haters.
//   reclamacao  → NÃO esconde e NÃO responde em público. Avisa por WhatsApp e fica pendente.
//   pergunta    → só com IG_PERGUNTA_IA_ON=true: responde em público a linha escolhida da base ig_faq, palavra por
//                 palavra; no resto, pendente + aviso.
//   interesse   → o fluxo de sempre (o igEngine segue).
//   conversa    → SILÊNCIO (nem DM, nem resposta). Idem a IA que falhou, salvo a palavra de interesse (igEngine).
//
// ANTIBAN (chefe-antiban): resposta pública a pergunta = no máx. 10 por conta por hora, PELA FILA (IG_PERGUNTA_TETO_HORA
// só aperta; vaga gravada ANTES de enfileirar; 2 a 15 min de espera; até 3 por rodada de drenagem) e 1 por pessoa por
// dia; aviso de WhatsApp por pendente = 1 por pessoa por dia, solto se o envio falhar. Claim por INSERT em system_state
// (23505 = já tem). Nada aqui lança: o webhook não pode cair por aviso.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { getIgConfig, permalinkDaMidia, type IgConta } from './igClient';
import { carregarFaq, responderPorFaq } from './igFaq';
import type { ResultadoClasse } from './igClasse';
import {
  HORA_MS, diaBR, reivindicar, soltar, tomarVagaRolante, vagasRolantes, enviarAviso, inserirEventoComentario, tetoPerguntaHora, contaIo,
} from './igAvisos';

export type Ramo = 'hater' | 'reclamacao' | 'pergunta' | 'pergunta_pendente' | 'interesse' | 'interesse_incerto' | 'conversa' | 'falha' | 'pendente_hostil';
/** O que o ramo deixou: `pendente` = a equipe precisa olhar; `avisado` = já saiu aviso solto (fora do cartão). */
export interface Desfecho { pendente: boolean; avisado: boolean }

export interface ComentarioCtx {
  conta: IgConta; commentId: string; fromId: string; username: string | null; mediaId: string | null; texto: string;
}

/** Com as classes ligadas, estes termos entram na exclusão padrão: "quero meu dinheiro de volta" não ganha DM de venda. */
export const EXCLUSAO_PADRAO_RECLAMACAO = ['dinheiro de volta', 'reembolso', 'problema', 'golpe', 'não funciona', 'nao funciona', 'parou'];

const dia = diaBR;                                                                                   // dia de Brasília
const canalDe = (c: IgConta): string => (c.padrao ? 'Instagram' : `Instagram (${c.marca || c.ig_user_id})`);
const quemDe = (u: string | null): string => (u ? '@' + u : 'sem @');

export const confHater = (): number => 0.8;
/** Confiança mínima de reclamação e pergunta (e de hater quando a lista fixa já bateu). Abaixo disso, silêncio. */
export const confMinima = (): number => {
  const n = Number(process.env.IG_CLASSE_CONF_MIN);
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : 0.6;
};
export const perguntaIaLigada = (): boolean => (process.env.IG_PERGUNTA_IA_ON || '').trim() === 'true';
const FAQ_POST_MS = 10 * 60 * 1000;                                       // a mesma linha da FAQ no mesmo post: 1 vez a cada 10 min

/**
 * Classe + confiança → ramo. Pura. `listaHostil`: a lista fixa do igHostil já bateu; aí a IA decide se é reclamação
 * (avisa, não esconde), hater (tratarHostil) ou, na falha/dúvida, `pendente_hostil` (NUNCA esconde).
 */
export function decidirRamo(r: ResultadoClasse, listaHostil = false): Ramo {
  if (listaHostil) {
    if (r.falhou) return 'pendente_hostil';
    if (r.classe === 'hater' && r.confianca >= confMinima()) return 'hater';
    if (r.classe === 'reclamacao' && r.confianca >= confMinima()) return 'reclamacao';
    return 'pendente_hostil';
  }
  if (r.falhou) return 'falha';
  const firme = r.confianca >= confMinima();
  switch (r.classe) {
    case 'hater': return r.confianca >= confHater() ? 'hater' : 'conversa';
    case 'reclamacao': return firme ? 'reclamacao' : 'conversa';
    // Pergunta firme nunca some: com a FAQ desligada vai para pendente + aviso (sem chamar a FAQ).
    case 'pergunta': return firme ? (perguntaIaLigada() ? 'pergunta' : 'pergunta_pendente') : 'conversa';
    // Interesse sem confiança: sem DM, pendente (entra no cartão, sem aviso solto).
    case 'interesse': return firme ? 'interesse' : 'interesse_incerto';
    default: return 'conversa';
  }
}

/** Grava a classe, a confiança e a marca de pendente no ig_events (sem o texto). `avisado`: já saiu aviso solto. */
export async function registrarClasse(c: ComentarioCtx, r: ResultadoClasse, ramo: Ramo, pendente: boolean, avisado = false): Promise<void> {
  await inserirEventoComentario({
    ref: c.commentId, classe: r.classe, confianca: r.confianca, pendente,
    raw: { conta: c.conta.ig_user_id, classe: r.classe, confianca: r.confianca, motivo: r.motivo, ramo, avisado, ...(r.falhou ? { falhou: r.falhou } : {}) },
  });
}

/** Quando a equipe responde pelo painel, a marca de pendente do comentário sai. */
export async function limparPendente(commentId: string): Promise<void> {
  try {
    const { error } = await supabase.from('ig_events').update({ pendente_manual: false }).eq('ref', commentId).eq('pendente_manual', true);
    if (error && !['PGRST204', '42703'].includes(String((error as any).code))) logger.error('ig', 'limpar pendente do comentário recusado', { code: (error as any).code });
  } catch (err) { logger.error('ig', 'limpar pendente do comentário falhou', err); }
}

/**
 * A resposta pública da pergunta falhou de vez na fila (comentário apagado, token recusado, erro definitivo): a pergunta
 * volta a ser pendente. `criado_em` sobe para o cartão "N pendentes" contá-la. Sem linha de classe, grava uma. Nunca lança.
 */
export async function marcarPendenteFalha(commentId: string): Promise<void> {
  try {
    const { data, error } = await supabase.from('ig_events').update({ pendente_manual: true, criado_em: new Date().toISOString() })
      .eq('ref', commentId).eq('tipo', 'comment_classe').select('ref');
    if (!error && data?.length) return;
    await inserirEventoComentario({ ref: commentId, raw: { ramo: 'pergunta_falhou', avisado: false }, classe: 'pergunta', confianca: null, pendente: true });
  } catch (err) { logger.error('ig', 'marcar pergunta como pendente falhou', err); }
}

/** Registra o hater (a lista fixa e a IA caem aqui) para o resumo das 20h e o bloqueio à mão. Erro vai para o log. */
export async function registrarHater(c: ComentarioCtx, motivo: string, escondido: boolean): Promise<void> {
  try {
    const { error } = await supabase.from('ig_haters').insert({
      conta: c.conta.ig_user_id, ig_user_id: c.fromId, username: c.username, comment_id: c.commentId, media_id: c.mediaId,
      texto: c.texto.slice(0, 1000), motivo: String(motivo || '').slice(0, 200), escondido,
    });
    if (error) logger.error('ig', 'registrar hater recusado (migração aplicada?)', { code: (error as any).code });
  } catch (err) { logger.error('ig', 'registrar hater falhou', err); }
}

/** Token DA CONTA do comentário: a padrão cai na config da IO; outra conta sem token fica sem (nunca usa o da IO). */
async function tokenDaConta(c: IgConta): Promise<string | null> {
  if (c.token) return c.token;
  return c.padrao ? ((await getIgConfig().catch(() => null))?.access_token || null) : null;
}

/**
 * Aviso de pendente por WhatsApp (1 por pessoa por dia, 12/h corridos, 90 s entre dois, linha fora = não manda; ver
 * igAvisos). Devolve true se saiu; senão o pendente fica só no banco e o cartão de 10 min o carrega.
 */
async function avisarPendente(titulo: string, rotulo: string, c: ComentarioCtx): Promise<boolean> {
  try {
    const token = await tokenDaConta(c.conta);
    const link = c.mediaId && token ? await permalinkDaMidia(c.mediaId, token) : null;
    const texto =
      `*${titulo}* (${canalDe(c.conta)})\n\n*De:* ${quemDe(c.username)}\n*${rotulo}:* ${c.texto.slice(0, 300)}\n` +
      `*Post:* ${link || (c.mediaId ? `(sem link; mídia ${c.mediaId})` : '(sem link)')}\n\n` +
      '_Fica pendente: ninguém respondeu em público. Responder pelo Instagram._';
    return (await enviarAviso({ chavePessoa: `ig_pend_aviso:${c.conta.ig_user_id}:${c.fromId}:${dia()}`, texto })) === 'enviado';
  } catch (err) { logger.error('ig', 'aviso de comentário pendente falhou', err); return false; }
}

/** Reclamação de cliente: sem esconder, sem responder em público. Sempre pendente. */
export async function tratarReclamacao(c: ComentarioCtx): Promise<Desfecho> {
  return { pendente: true, avisado: await avisarPendente('Reclamação de cliente no Instagram', 'Disse', c) };
}

/** A lista fixa bateu e a IA não decidiu (falha ou dúvida): NÃO esconde, fica pendente e avisa. */
export async function tratarOfensivoOuReclamacao(c: ComentarioCtx): Promise<Desfecho> {
  return { pendente: true, avisado: await avisarPendente('Comentário ofensivo ou reclamação, conferir à mão', 'Disse', c) };
}

/** Pergunta firme com a FAQ desligada: pendente + aviso (sujeito aos tetos), sem chamar a FAQ. */
export async function tratarPerguntaPendente(c: ComentarioCtx): Promise<Desfecho> {
  return { pendente: true, avisado: await avisarPendente('Pergunta sem resposta no Instagram', 'Perguntou', c) };
}

/** Interesse sem confiança: sem DM, só pendente (entra no cartão; sem aviso solto). */
export const tratarInteresseIncerto = async (): Promise<Desfecho> => ({ pendente: true, avisado: false });

/** Resposta pública entra na ig_queue (herda espaçamento, carimbo ig_sent: e parada por limite da Meta), 2 a 15 min adiante (sorteado). */
async function enfileirarPublica(c: ComentarioCtx, texto: string, faqId: number | undefined): Promise<boolean> {
  const espera = 2 * 60_000 + Math.floor(Math.random() * (13 * 60_000 + 1));
  const { error } = await supabase.from('ig_queue').insert({
    tipo: 'public_reply', automation_id: null, recipient: c.commentId, needs_window: false,
    payload: { text: texto, origem: 'organico', faq_id: faqId ?? null },
    enviar_apos: new Date(Date.now() + espera).toISOString(),
    ...(c.conta.padrao ? {} : { conta_ig_id: c.conta.ig_user_id }),
  });
  if (error) logger.error('ig', 'enfileirar resposta à pergunta recusado', { code: (error as any).code });
  return !error;
}

/**
 * Pergunta: ENFILEIRA a resposta escolhida da base (≤300 caracteres) — nada sai do webhook. Trava: 1 por pessoa por dia,
 * a mesma linha da FAQ no mesmo post 1 vez a cada 10 min e 10 por conta por hora corrida (vagas rolantes). Qualquer
 * outro caso (inclusive conta de fora sem token) = pendente + aviso. Devolve o desfecho.
 */
export async function tratarPergunta(c: ComentarioCtx, contexto?: string | null): Promise<Desfecho> {
  const conta = c.conta.ig_user_id;
  const presos: string[] = [];
  try {
    if (await tokenDaConta(c.conta)) {
      const r = await responderPorFaq({ texto: c.texto, conta, faq: await carregarFaq(conta), contexto });
      if (r.responder) {
        const pessoa = `ig_perg_pessoa:${conta}:${c.fromId}:${dia()}`;
        if (await reivindicar(pessoa)) {
          presos.push(pessoa);
          const faqPost = `ig_perg_faq:${conta}:${c.mediaId || 'sem_midia'}:${r.faq_id}`;
          if (await tomarVagaRolante(faqPost, FAQ_POST_MS)) {
            presos.push(faqPost);
            const vaga = await vagasRolantes(`ig_perg_vaga:${conta}:`, tetoPerguntaHora(), HORA_MS);
            if (vaga) {
              presos.push(vaga);
              if (await enfileirarPublica(c, r.texto, r.faq_id)) return { pendente: false, avisado: false };
            }
          }
        }
      }
    }
  } catch (err) { logger.error('ig', 'tratar pergunta falhou', err); }
  for (const k of presos) await soltar(k);                                  // nada foi enfileirado: a pessoa, a linha e a vaga voltam
  return tratarPerguntaPendente(c);
}

// ── lista diária de haters (20h de Brasília) ────────────────────────────────────────────────────────
const horaBR = (d: Date): number => new Date(d.getTime() - 3 * 3600 * 1000).getUTCHours();

/** 20h de Brasília, com IG_HATERS_RESUMO_ON=true: manda a lista dos haters do dia (@ e link). Lista vazia não manda. */
export async function resumoDiarioHaters(agora: Date = new Date()): Promise<{ ok: boolean; pulou?: string; enviados?: number }> {
  if ((process.env.IG_HATERS_RESUMO_ON || '').trim() !== 'true') return { ok: true, pulou: 'desligado' };
  if (horaBR(agora) !== 20) return { ok: true, pulou: 'fora_da_hora' };
  const hoje = new Date(agora.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    const io = await contaIo();                                               // a lista é só da IO (a NEXUS nunca entra)
    const q = supabase.from('ig_haters').select('conta,ig_user_id,username,bloqueado_manual').gte('criado_em', `${hoje}T03:00:00.000Z`);
    const { data } = await (io ? q.eq('conta', io) : q).limit(500);
    const vistos = new Set<string>();
    const linhas: string[] = [];
    for (const h of (data || []) as any[]) {
      if (h.bloqueado_manual) continue;
      const k = `${h.conta}:${h.ig_user_id}`;
      if (vistos.has(k)) continue;
      vistos.add(k);
      linhas.push(h.username ? `• @${h.username} https://www.instagram.com/${h.username}/` : `• sem @ (id ${h.ig_user_id})`);
    }
    if (!linhas.length) return { ok: true, pulou: 'lista_vazia' };
    // No máximo 2 tentativas por dia (o master roda duas vezes na hora 20, GitHub e Vercel; falha de envio gasta uma).
    const { data: tent } = await supabase.from('system_state').select('key').like('key', `ig_haters_resumo_t:${hoje}:%`).limit(3);
    if ((tent?.length || 0) >= 2) return { ok: false, pulou: 'tentativas_esgotadas' };
    // Um resumo por dia: o claim fica antes do envio (duas chamadas ao mesmo tempo, só uma manda).
    if (!(await reivindicar(`ig_haters_resumo:${hoje}`))) return { ok: true, pulou: 'ja_enviado' };
    const corpo = linhas.slice(0, 25).join('\n') + (linhas.length > 25 ? `\n… e mais ${linhas.length - 25}` : '');
    // Pelo mesmo funil dos outros avisos (pausa de 15 min, linha da Z-API, 90 s entre dois, 12 por hora).
    const r = await enviarAviso({ chavePessoa: null, texto: `*Haters do dia no Instagram* (${linhas.length})\n\n${corpo}\n\n_Para bloquear à mão no app._` });
    if (r !== 'enviado') {
      await soltar(`ig_haters_resumo:${hoje}`);
      // Só a falha real de envio gasta uma das 2 tentativas do dia; pausa, 90 s, teto e linha fora só adiam (nada saiu).
      if (r === 'falhou') await reivindicar(`ig_haters_resumo_t:${hoje}:${(tent?.length || 0) + 1}`);
      return { ok: false, pulou: r };
    }
    return { ok: true, enviados: linhas.length };
  } catch (err) {
    logger.error('ig', 'resumo diário de haters falhou', err);
    return { ok: false, pulou: 'erro' };
  }
}
