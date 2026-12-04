// ─────────────────────────────────────────────────────────────────────────────
// Comentário no FACEBOOK → resposta privada (05/08/2026).
//
// Por que existe: as três regras "Comentar para enviar mensagem" da Meta, que o
// Thiago desligou hoje, valiam pra Messenger E Instagram. O nosso motor só
// falava Instagram — então o Facebook ficou mudo, e é lá que estão comentários
// como "Fechamento." (duas vezes, no anúncio do Kit), "Gostaria de saber mais
// informações e fazer um orçamento" e "Tenho interesse, entra em contato".
//
// Mesmas automações, mesmo roteamento (`decidirComentario`), mesmo depósito de
// lead no CRM. O que muda é só o transporte:
//   • descoberta por VARREDURA, não por webhook — o app do Instagram tem
//     webhook próprio, e ligar webhook de Página exigiria mexer no painel da
//     Meta. A varredura roda no cron que já existe (5 em 5 minutos).
//   • envio pelo /{page-id}/messages com recipient.comment_id, token de PÁGINA.
//     (era /{comment-id}/private_replies até 17/09/2026, quando ficou provado
//     que aquele endpoint devolve 400 subcode 33 SEMPRE nesta Página — foi o
//     que manteve o robô mudo desde 05/08, com 209.637 falhas e zero entrega.)
//   • sem porteiro: no Facebook não existe "me segue" — o destino vai direto,
//     e desde 17/09 vai como CARTÃO DE BOTÃO, igual ao Instagram.
//
// A Meta só aceita UMA resposta privada por comentário, e só até 7 dias depois
// dele. O dedup por `ig_events.ref` é o que garante a regra do "uma".
//
// Kill-switch: FB_COMENTARIOS_OFF='true'.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { loadAutomations, decidirComentario, depositarOuAvisar, tratarHostil, welcomePayload } from './igEngine';
import { buildMessage } from './igClient';
import { classificarHostil } from './igHostil';

const GRAPH = 'https://graph.facebook.com/v21.0';
const PAGE_ID = process.env.META_LEADS_PAGE_ID || '704395102766155';        // Irmãos Na Obra
const SU_TOKEN = process.env.META_SYSTEM_USER_TOKEN || '';

const MAX_POR_RODADA = 10;          // teto anti-ban por varredura
const SPACING_MS = 800;
const JANELA_DIAS = 7;              // private reply expira em 7 dias
const CHAVE_ESTADO = 'fb_coment_varredura';

const desligado = (): boolean => (process.env.FB_COMENTARIOS_OFF || '').trim() === 'true';

export interface Comentario {
  id: string; message: string; created_time: string;
  fromId: string | null; fromName: string | null;
  postId: string; ehAnuncio: boolean;
}

async function graph(path: string, token: string): Promise<any> {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${GRAPH}/${path}${sep}access_token=${token}`);
  const t = await r.text();
  if (!r.ok) throw new Error(`graph ${path.split('?')[0]} ${r.status}: ${t.slice(0, 200)}`);
  try { return JSON.parse(t); } catch { return {}; }
}

/** Token da PÁGINA (o de sistema não posta resposta privada sozinho). */
async function pageToken(): Promise<string | null> {
  const j = await graph('me/accounts?fields=id,access_token&limit=50', SU_TOKEN);
  const pg = (j.data || []).find((p: any) => String(p.id) === String(PAGE_ID));
  return pg?.access_token || null;
}

/** A Página e o token dela, para o publicador de Reels e a caixa de comentários (14/10/2026). Mesma fonte do motor. */
export const PAGINA_FB = PAGE_ID;
export const tokenDaPaginaFb = pageToken;

/** Carimbo de que GENTE respondeu este comentário (1 por comentário, por insert). Mora no livro da conta. */
export const chaveRespostaGenteFb = (commentId: string): string => `fb_gente:${commentId}`;

/**
 * Posts que valem varredura: os publicados na Página + os posts dos anúncios
 * ATIVOS. O segundo é o que importa de verdade — anúncio é dark post, não
 * aparece no feed da Página (`/posts` devolve zero comentário nesses), e é ali
 * que o comentário caro acontece.
 *
 * As contas de anúncio vêm de `/me/adaccounts` em vez de env fixa: a casa roda
 * em duas (Ekent Pré-Paga e a "1"), e as duas têm anúncio ativo. O prefixo
 * `act_` é obrigatório no Graph — sem ele a chamada devolve lista vazia em
 * silêncio, que foi o que quase me fez concluir "não tem anúncio ativo".
 */
interface Alvo { id: string; ehAnuncio: boolean; destino: string }

// Destinos que não dizem nada sobre o produto (anúncio de clique-pra-Messenger).
const DESTINO_VAZIO = ['fb.me', 'm.me', 'facebook.com', 'instagram.com'];

/** host + caminho, sem query — é assim que o link do anúncio casa com o da automação. */
function chaveUrl(u: string | null | undefined): string {
  const s = String(u || '').trim();
  if (!s) return '';
  try {
    const x = new URL(s.startsWith('http') ? s : 'https://' + s);
    if (DESTINO_VAZIO.some(d => x.hostname.endsWith(d))) return '';
    return (x.hostname + x.pathname).replace(/\/+$/, '').toLowerCase();
  } catch { return ''; }
}

async function postsParaVarrer(token: string): Promise<Alvo[]> {
  const alvos = new Map<string, Alvo>();
  try {
    const feed = await graph(`${PAGE_ID}/published_posts?fields=id&limit=25`, token);
    for (const p of feed.data || []) alvos.set(p.id, { id: p.id, ehAnuncio: false, destino: '' });
  } catch (err) { logger.error('fb', 'feed da página falhou', err); }
  try {
    const contas = await graph('me/adaccounts?fields=id&limit=10', SU_TOKEN);
    for (const c of contas.data || []) {
      const act = String(c.id).startsWith('act_') ? String(c.id) : 'act_' + c.id;
      try {
        const ads = await graph(
          `${act}/ads?fields=effective_status,updated_time,creative{effective_object_story_id,object_story_spec}&limit=200`,
          SU_TOKEN,
        );
        for (const a of ads.data || []) {
          // Pausado recente entra também: o anúncio do Kit foi pausado há 6
          // dias e tem dois "Fechamento." de 4 dias esperando resposta — dentro
          // da janela de 7 dias da Meta. Pausado antigo fica de fora (a janela
          // já venceu e varrer 167 posts a cada 5 min estouraria o rate limit).
          const mexidoHa = a.updated_time ? Date.now() - new Date(a.updated_time).getTime() : Infinity;
          if (a.effective_status !== 'ACTIVE' && mexidoHa > JANELA_DIAS * 24 * 3600 * 1000) continue;
          const sid: string = a?.creative?.effective_object_story_id || '';
          // O id do post é "{pagina}_{post}". Anúncio de OUTRA página (a casa
          // tem mais de uma) não é nosso assunto e nem temos token dele.
          if (!sid || !sid.startsWith(PAGE_ID + '_')) continue;
          const spec = a?.creative?.object_story_spec || {};
          const destino = spec?.link_data?.link
            || spec?.video_data?.call_to_action?.value?.link
            || spec?.link_data?.call_to_action?.value?.link || '';
          alvos.set(sid, { id: sid, ehAnuncio: true, destino });   // anúncio ganha do orgânico
        }
      } catch (err) { logger.error('fb', `anúncios de ${act} falharam`, err); }
    }
  } catch (err) { logger.error('fb', 'lista de contas de anúncio falhou', err); }
  return [...alvos.values()];
}

/**
 * Anúncio manda no produto. Metade dos anúncios ativos da Página é LimpaPro
 * (limpapro.solardoc.app), que NÃO tem automação aqui — responder aqueles
 * comentários com o menu "SOLAR / ELETROPOSTO / BIKE" seria falar de outro
 * produto com quem perguntou de limpeza.
 *
 * Devolve: a automação do destino, `null` quando o destino não diz nada (o
 * roteamento por palavra-chave decide), ou 'pular' quando o destino é de um
 * produto que não é atendido aqui.
 */
export function automacaoDoDestino(destino: string, autos: any[]): any | null | 'pular' {
  const alvo = chaveUrl(destino);
  if (!alvo) return null;                                  // fb.me, vazio: sem pista
  // Igual ganha de prefixo; depois o prefixo mais específico. Antes valia a
  // primeira que casasse: o destino solardoc.app casava com a simulação solar
  // (solardoc.app/io/solar) só porque ela vinha antes no banco que a SolarDoc.
  const ls = autos.map(a => ({ a, l: chaveUrl(a.link_url) })).filter(x => x.l);
  const igual = ls.find(x => alvo === x.l);
  if (igual) return igual.a;
  let melhor: { a: any; l: string } | null = null;
  for (const x of ls) {                                    // link da automação é prefixo do alvo: o mais longo
    if (alvo.startsWith(x.l) && (!melhor || x.l.length > melhor.l.length)) melhor = x;
  }
  if (melhor) return melhor.a;
  for (const x of ls) {                                    // alvo é prefixo do link da automação: o mais curto
    if (x.l.startsWith(alvo) && (!melhor || x.l.length < melhor.l.length)) melhor = x;
  }
  if (melhor) return melhor.a;
  return 'pular';                                        // produto sem automação (LimpaPro)
}

async function comentariosDoPost(postId: string, ehAnuncio: boolean, token: string): Promise<Comentario[]> {
  const j = await graph(
    `${postId}/comments?fields=id,message,created_time,from&filter=stream&order=reverse_chronological&limit=25`,
    token,
  );
  return (j.data || []).map((c: any) => ({
    id: c.id, message: c.message || '', created_time: c.created_time,
    fromId: c.from?.id || null, fromName: c.from?.name || null,
    postId, ehAnuncio,
  }));
}

async function jaRespondido(commentId: string): Promise<boolean> {
  const { data } = await supabase.from('ig_events').select('id').eq('ref', commentId).limit(1);
  return !!(data && data.length);
}

/**
 * Este erro tem conserto na próxima varredura, ou é pra sempre?
 *
 * A Meta devolve 400 com esta frase quando o comentário foi apagado, quando a
 * pessoa bloqueou, ou quando o app perdeu a permissão sobre aquele objeto.
 * Nenhum dos três melhora esperando. Rate limit e 5xx, sim.
 */
function erroDefinitivo(msg: string): boolean {
  // 10900 = "Activity already replied to": a Meta só aceita UMA resposta por
  // comentário. Tentar de novo nunca vai dar certo.
  return /does not exist|missing permissions|does not support this operation|Unsupported post request|10900|already replied/i.test(msg);
}

/** Quantas vezes já tentamos e falhamos neste mesmo comentário. */
async function falhasDe(commentId: string): Promise<number> {
  const { data } = await supabase.from('ig_events')
    .select('id').eq('tipo', 'fb_falha').eq('raw->>comentario', commentId).limit(20);
  return data?.length ?? 0;
}

const TETO_TENTATIVAS = 3;

const RE_TELEFONE = /(?:\+?55)?\s*\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4}/;
function telefoneDe(texto: string): string | null {
  const m = (texto || '').match(RE_TELEFONE);
  if (!m) return null;
  const d = m[0].replace(/\D/g, '');
  return d.length >= 10 ? d : null;
}

/**
 * Resposta privada a um comentário. MEDIDO em 17/09/2026:
 *
 *   POST /{comment-id}/private_replies  -> 400, code 100, subcode 33, sempre,
 *        em post de anúncio E em post normal do feed, com o token de Página
 *        certo (tem `pages_messaging`, task MESSAGING, e o GET no mesmo
 *        comentário responde 200). Esse endpoint está morto pra esta Página.
 *   POST /{page-id}/messages  com recipient.comment_id  -> 200 + message_id.
 *
 * Foi por isso que o robô do Facebook nunca entregou UMA mensagem: 209.637
 * linhas de `fb_falha` e zero `fb_private_reply` desde 05/08. O motivo não era
 * roteamento nem palavra-chave, era o transporte.
 *
 * Este caminho aceita `attachment`, então a mensagem do Facebook passa a sair
 * com os mesmos CARTÕES DE BOTÃO do Instagram em vez de link cru — foi assim
 * que o menu de seis produtos chegou no primeiro lead recuperado.
 *
 * Continua valendo UMA por comentário: a segunda volta code 10900 ("Activity
 * already replied to"), e o PSID sozinho volta 551 porque a janela não abre.
 */
async function responderPrivado(commentId: string, msg: any, token: string): Promise<any> {
  const r = await fetch(`${GRAPH}/${PAGE_ID}/messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { comment_id: commentId },
      message: msg,
      messaging_type: 'RESPONSE',
      access_token: token,
    }),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`messages ${r.status}: ${t.slice(0, 200)}`);
  try { return JSON.parse(t); } catch { return {}; }
}

/** Oculta o comentário no Facebook (reversível pelo painel da Página). */
async function ocultarComentarioFb(commentId: string, token: string): Promise<void> {
  const r = await fetch(`${GRAPH}/${commentId}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_hidden: true, access_token: token }),
  });
  if (!r.ok) throw new Error(`ocultar ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

async function responderPublico(commentId: string, texto: string, token: string): Promise<void> {
  try {
    await fetch(`${GRAPH}/${commentId}/comments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: texto, access_token: token }),
    });
  } catch (err) { logger.error('fb', 'resposta pública falhou', err); }
}

/**
 * Resposta PÚBLICA de gente a um comentário do Facebook (caixa de comentários do /gerador, 14/10/2026).
 * Diferente do `responderPublico` do motor, aqui a resposta HTTP é conferida: quem chama precisa saber se
 * saiu. Devolve `ok: true` com o id da resposta, ou `ok: false` com o status e o corpo cru (a tela decide:
 * 4xx é "não saiu", queda de rede e 5xx são "incerto"). Usa o mesmo token de Página do motor.
 */
export type RespostaFb =
  | { ok: true; id: string | null }
  | { ok: false; http: number; corpo: string; rede: boolean };

export async function responderComentarioFb(commentId: string, texto: string): Promise<RespostaFb> {
  let token: string | null = null;
  try { token = await pageToken(); } catch { token = null; }
  if (!token) return { ok: false, http: 0, corpo: 'sem_token_de_pagina', rede: false };
  let r: Response;
  try {
    r = await fetch(`${GRAPH}/${commentId}/comments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: texto, access_token: token }),
      signal: AbortSignal.timeout(25_000),
    });
  } catch (err) {
    return { ok: false, http: 0, corpo: String((err as Error)?.message || err).slice(0, 200), rede: true };
  }
  const t = await r.text().catch(() => '');
  if (!r.ok) return { ok: false, http: r.status, corpo: t.slice(0, 300), rede: false };
  let id: string | null = null;
  try { id = String(JSON.parse(t)?.id ?? '') || null; } catch { id = null; }
  return { ok: true, id };
}

/**
 * Comentários recentes dos posts da PÁGINA (sem os anúncios), para a caixa do /gerador. Poucas chamadas de
 * propósito (a leitura gasta a cota da mesma Página que o motor usa): os `maxPosts` últimos posts, e quem
 * chama guarda o resultado por 1 minuto. Lança o erro cru do Graph; quem chama decide o que fazer com ele.
 */
export async function lerComentariosRecentesFb(maxPosts = 8): Promise<Comentario[]> {
  const token = await pageToken();
  if (!token) throw new Error('sem_token_de_pagina');
  const feed = await graph(`${PAGE_ID}/published_posts?fields=id&limit=${Math.max(1, Math.min(15, maxPosts))}`, token);
  const out: Comentario[] = [];
  let ultimoErro: unknown = null;
  for (const p of feed.data || []) {
    try { out.push(...(await comentariosDoPost(String(p.id), false, token))); } catch (err) { ultimoErro = err; }
  }
  if (!out.length && ultimoErro) throw ultimoErro;   // um post falhar não esconde os outros; todos falharem, sim
  return out;
}

/** Já existe resposta de GENTE neste comentário? Erro de leitura conta como "não": o motor segue como antes. */
async function temRespostaDeGente(commentId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.from('system_state').select('key').eq('key', chaveRespostaGenteFb(commentId)).limit(1);
    return !error && Array.isArray(data) && data.length > 0;
  } catch { return false; }
}

const pick = <T,>(arr: T[]): T | null => (arr && arr.length ? arr[Math.floor(Math.random() * arr.length)] : null);

/**
 * O que a private reply do Facebook leva. Linha com `quick_reply` (o fluxo novo do Instagram: DM de toque + botão
 * "Quero o link") NÃO pede toque aqui: manda direto o card da linha apontada por `quick_reply.automacao_id` (o card
 * com o botão de link), porque no Facebook não existe o toque que abre a janela. Sem sequência no Facebook. Linha sem
 * `quick_reply` segue exatamente como era (welcomePayload da própria linha); se a linha apontada sumiu, também.
 * No Facebook vale só a lista de palavras (a IA de interesse não é chamada).
 */
export function payloadPrivadoFacebook(a: any, autos: any[]): any {
  const alvoId = a?.quick_reply?.rotulo ? a.quick_reply.automacao_id : null;
  const alvo = alvoId ? (autos || []).find(x => x?.id === alvoId) : null;
  return welcomePayload(alvo || a);
}

/** Aviso público de que a mensagem saiu. No Facebook a DM cai em Solicitações. */
const PUBLICAS_FB = [
  'Prontinho, te mandei tudo no privado. Confere agora sua caixa de mensagens (se não achar, olha em Solicitações).',
  'Respondido no privado. Confere agora sua caixa de mensagens, e se não achar, olha na aba Solicitações.',
  'Te chamei no privado agora. Confere sua caixa de mensagens (pode ter caído em Solicitações).',
];

/** Varredura completa. Chamada pelo cron; devolve o que fez pro painel/log. */
export async function varrerComentariosFacebook(): Promise<{ respondidos: number; vistos: number; posts_pulados?: number; reason?: string }> {
  if (desligado()) return { respondidos: 0, vistos: 0, reason: 'desligado' };
  if (!SU_TOKEN) return { respondidos: 0, vistos: 0, reason: 'sem_token' };

  const token = await pageToken();
  if (!token) return { respondidos: 0, vistos: 0, reason: 'sem_token_de_pagina' };

  const autos = await loadAutomations();
  const posts = await postsParaVarrer(token);
  const limite = Date.now() - JANELA_DIAS * 24 * 3600 * 1000;

  let vistos = 0, respondidos = 0, pulados = 0;
  for (const post of posts) {
    if (respondidos >= MAX_POR_RODADA) break;

    // Produto do anúncio antes de tudo: se o destino é de um produto que não
    // tem automação aqui, o post inteiro fica de fora.
    const doDestino = automacaoDoDestino(post.destino, autos);
    if (doDestino === 'pular') { pulados++; continue; }

    let comentarios: Comentario[] = [];
    try { comentarios = await comentariosDoPost(post.id, post.ehAnuncio, token); }
    catch (err) { logger.error('fb', `comentários de ${post.id} falharam`, err); continue; }

    for (const c of comentarios) {
      if (respondidos >= MAX_POR_RODADA) break;
      if (!c.message.trim()) continue;
      if (c.fromId && String(c.fromId) === String(PAGE_ID)) continue;        // eco da própria Página
      if (new Date(c.created_time).getTime() < limite) continue;             // fora da janela de 7 dias
      vistos++;
      if (await jaRespondido(c.id)) continue;

      // Hostil não recebe DM de venda — e no anúncio, onde o destino manda,
      // seria justamente o xingamento ganhando a copy de vendas inteira.
      const h = classificarHostil(c.message);
      if (h.hostil) {
        await tratarHostil({
          canal: 'Facebook', commentId: c.id, quem: c.fromName || 'sem nome', texto: c.message, h,
          ocultar: (id) => ocultarComentarioFb(id, token),
          // Mesmas travas do Instagram (só valem com IG_CLASSES_ON): 1 aviso por pessoa por dia, 12/h, teto de ocultar.
          pessoa: String(c.fromId || c.id), contaId: `fb:${PAGE_ID}`,
        });
        continue;
      }

      // Destino do anúncio ganha do texto (é a mesma regra do Instagram, onde
      // automação fixada na mídia ganha do roteamento por palavra-chave).
      const a = doDestino || decidirComentario(autos, { texto: c.message, mediaId: post.id, ehAnuncio: post.ehAnuncio });
      if (!a) continue;

      // Mesma mensagem do Instagram: cartão com BOTÃO, carrossel quando a
      // automação tem vários destinos. O /{page}/messages aceita attachment, e
      // é o que troca o link cru por "toque no que você procura".
      //
      // Sem porteiro: no Facebook não existe "me segue" que valha o toque a
      // mais, então o destino vai junto da primeira mensagem.
      const msg = buildMessage(payloadPrivadoFacebook(a, autos));

      try {
        const resp = await responderPrivado(c.id, msg, token);
        await supabase.from('ig_events').insert({
          tipo: 'fb_private_reply', ref: c.id,
          raw: { post: post.id, ehAnuncio: post.ehAnuncio, de: c.fromName, texto: c.message, automacao: a.id, resposta: resp },
        });
        respondidos++;
        // A resposta pública é o que FAZ a pessoa achar a DM: no Facebook ela
        // cai em Solicitações e não toca o celular de ninguém. Vai em TODO
        // comentário respondido (decisão do dono, 17/09) — sem ela, a mensagem
        // sai e ninguém abre.
        //
        // Texto próprio do Facebook: as respostas cadastradas na automação
        // falam "direct", que é palavra do Instagram.
        //
        // Se GENTE já respondeu este comentário (caixa do /gerador), o motor não
        // responde em cima: o aviso público é só dele. A DM acima segue igual.
        if (!(await temRespostaDeGente(c.id))) await responderPublico(c.id, pick<string>(PUBLICAS_FB)!, token);
      } catch (err: any) {
        // Erro passageiro (janela vencida, pessoa sem Messenger, 5xx) NÃO marca
        // como respondido: na próxima varredura a gente tenta de novo.
        //
        // Erro DEFINITIVO marca, e é por isso que a linha vai com `ref`: o
        // jaRespondido() procura justamente por ref, então gravar com ref=null
        // fazia a varredura reencontrar o mesmo comentário pra sempre. Entre
        // 04/09 e 11/09 isso virou 25.846 chamadas à Meta em cima de NOVE
        // comentários — 2.872 tentativas em cada um, todas condenadas. Bater
        // desse jeito na API é como se perde o acesso ao app inteiro, que é o
        // mesmo app de onde a agente responde.
        const msg = String(err?.message || err);
        const definitivo = erroDefinitivo(msg);
        const tentativas = definitivo ? TETO_TENTATIVAS : (await falhasDe(c.id)) + 1;
        const desisto = definitivo || tentativas >= TETO_TENTATIVAS;

        logger.error('fb', `resposta privada em ${c.id} falhou`
          + (desisto ? ' — desisto deste comentário' : ` (tentativa ${tentativas})`), err);
        await supabase.from('ig_events').insert({
          tipo: 'fb_falha',
          ref: desisto ? c.id : null,
          raw: { comentario: c.id, erro: msg.slice(0, 300), tentativa: tentativas, desisti: desisto },
        });
      }

      const tel = telefoneDe(c.message);
      if (tel) {
        await depositarOuAvisar({
          produto: a.produto || (String(a.link_url || '').includes('/io/eletroposto') ? 'eletroposto' : 'solar'),
          nome: c.fromName || 'Lead Facebook',
          whatsapp: tel,
          // A Meta NÃO devolve `from` em comentário de usuário comum (só quando
          // o autor é a própria Página). Cair no id do COMENTÁRIO aqui era
          // fabricar uma chave nova a cada comentário: o CRM monta o leadId com
          // `contact_id` na frente do telefone, então a mesma pessoa comentando
          // duas vezes viraria dois cards, e quem já está no CRM viraria um
          // terceiro. Sem `from`, o telefone é a única chave que identifica
          // gente de verdade — e é o que o CRM usa quando `contact_id` vem vazio.
          contact_id: c.fromId ? 'fb_' + c.fromId : '',
          origem: 'comentário no Facebook',
        });
      }

      await new Promise(r => setTimeout(r, SPACING_MS));
    }
  }

  await supabase.from('system_state').upsert(
    { key: CHAVE_ESTADO, value: new Date().toISOString(), updated_at: new Date().toISOString() },
    { onConflict: 'key' },
  );
  return { respondidos, vistos, posts_pulados: pulados };
}
