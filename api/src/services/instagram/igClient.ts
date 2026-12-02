// ─────────────────────────────────────────────────────────────────────────────
// Cliente da "Instagram API com Login do Instagram" (base graph.instagram.com).
// NÃO precisa de Página do Facebook. Token da conta guardado no MAIN (ig_config),
// nunca exposto ao navegador.
//
// Gate: tudo depende de IG_APP_ID / IG_APP_SECRET / IG_REDIRECT_URI / IG_VERIFY_TOKEN
// no ambiente. Sem isso, as funções falham explícito (o motor fica desligado).
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'crypto';
import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';

const GRAPH = 'https://graph.instagram.com/v25.0';
const GRAPH_ROOT = 'https://graph.instagram.com';           // token exchange/refresh
const OAUTH_TOKEN = 'https://api.instagram.com/oauth/access_token';

export const IG_SCOPES = 'instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments,instagram_business_manage_insights';

export interface IgConfig {
  ig_user_id?: string; username?: string; name?: string;
  profile_picture_url?: string; access_token?: string; token_expires_at?: string;
  // Várias contas (02/12/2026). Linhas antigas (e bancos sem a migration) não trazem
  // estas colunas: `ativo` ausente conta como ligado, `pausa_humano_horas` ausente = nunca pausa.
  id?: number; marca?: string | null; ativo?: boolean | null; pausa_humano_horas?: number | null;
}

/** A conta que um evento ou um item da fila pertence. `padrao` = a @irmaosnaobra__ (ig_config id 1). */
export interface IgConta {
  id: number | null; ig_user_id: string; token?: string;
  padrao: boolean; pausa_humano_horas: number | null; marca?: string | null;
}

/** Monta o objeto de conta a partir da linha do ig_config. */
export function contaDeConfig(cfg: IgConfig, padrao: boolean): IgConta {
  const h = Number(cfg.pausa_humano_horas);
  // Conta que NÃO é a padrão sem prazo na linha: pausa de 24 h. A padrão (IO) sem prazo continua sem pausa (como hoje).
  const pausa = Number.isFinite(h) && h > 0 ? h : (padrao ? null : 24);
  return {
    id: cfg.id ?? null, ig_user_id: String(cfg.ig_user_id || ''), token: cfg.access_token,
    padrao, pausa_humano_horas: pausa, marca: cfg.marca ?? null,
  };
}

export function igEnv() {
  return {
    appId: (process.env.IG_APP_ID || '').trim(),
    appSecret: (process.env.IG_APP_SECRET || '').trim(),
    redirectUri: (process.env.IG_REDIRECT_URI || '').trim(),
    verifyToken: (process.env.IG_VERIFY_TOKEN || '').trim(),
    enabled: (process.env.IG_AUTOMACAO_ENABLED || '').trim() === 'true',
  };
}

/** Config da conta PADRÃO (@irmaosnaobra__, id 1), com token. Só servidor. */
export async function getIgConfig(): Promise<IgConfig | null> {
  const { data } = await supabase.from('ig_config').select('*').eq('id', 1).maybeSingle();
  return (data as IgConfig) || null;
}
/** Mesmo que getIgConfig, com o nome do plano multiconta. */
export const getIgConfigPadrao = getIgConfig;

/** Config de uma conta pelo ig_user_id (o `entry.id` do webhook). Não filtra por `ativo`: quem chama decide. */
export async function getIgConfigPorIgUserId(igUserId: string): Promise<IgConfig | null> {
  if (!igUserId) return null;
  const { data } = await supabase.from('ig_config').select('*').eq('ig_user_id', String(igUserId)).maybeSingle();
  return (data as IgConfig) || null;
}

/** Todas as contas ligadas (ativo != false), a padrão primeiro. */
export async function listarContasAtivas(): Promise<IgConfig[]> {
  const { data } = await supabase.from('ig_config').select('*').order('id', { ascending: true });
  return ((data as IgConfig[]) || []).filter(c => c && c.ativo !== false);
}

/** Todas as contas com token, ligadas ou não (renovar o token de uma conta desligada não custa nada e evita perder o login). */
export async function listarContasComToken(): Promise<IgConfig[]> {
  const { data } = await supabase.from('ig_config').select('*').order('id', { ascending: true });
  return ((data as IgConfig[]) || []).filter(c => c && c.access_token);
}

/**
 * `entry.id` que não é de nenhuma conta conhecida: o evento segue pra conta padrão (como sempre foi) e o id fica
 * registrado em ig_events, no máximo UMA vez por id por hora (o webhook não pode encher a tabela).
 */
export async function registrarEntryDesconhecido(id: string, onde: string): Promise<void> {
  try {
    const chave = `ig_entry_desc:${id}`;
    const { data } = await supabase.from('system_state').select('updated_at').eq('key', chave).maybeSingle();
    const quando = data?.updated_at ? new Date(data.updated_at).getTime() : NaN;
    if (Number.isFinite(quando) && Date.now() - quando < 3600 * 1000) return;
    const agora = new Date().toISOString();
    await supabase.from('system_state').upsert({ key: chave, value: agora, updated_at: agora }, { onConflict: 'key' });
    await supabase.from('ig_events').insert({ tipo: 'entry_id_desconhecido', ref: null, raw: { id, onde } });
  } catch (err) { logger.error('ig', 'registrar entry desconhecido falhou', err); }
}

/** Webhook de uma conta que a gente não atende (desconhecida ou desligada): fica registrado, nada é respondido. */
export async function registrarContaDesconhecida(entryId: string, motivo: string): Promise<void> {
  try { await supabase.from('ig_events').insert({ tipo: 'conta_desconhecida', ref: null, raw: { entry_id: entryId, motivo } }); }
  catch (err) { logger.error('ig', 'registrar conta desconhecida falhou', err); }
}

// ── HMAC do webhook (X-Hub-Signature-256) ───────────────────────────────────
export function verifyHmac(rawBody: Buffer | string, signatureHeader: string | undefined): boolean {
  const { appSecret } = igEnv();
  if (!appSecret || !signatureHeader) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHeader));
  } catch { return false; }
}

// ── OAuth ────────────────────────────────────────────────────────────────────
export function authorizeUrl(): string {
  const { appId, redirectUri } = igEnv();
  const p = new URLSearchParams({
    client_id: appId, redirect_uri: redirectUri,
    response_type: 'code', scope: IG_SCOPES,
  });
  return `https://www.instagram.com/oauth/authorize?${p.toString()}`;
}

export async function exchangeCode(code: string): Promise<{ token: string; userId: string }> {
  const { appId, appSecret, redirectUri } = igEnv();
  const form = new URLSearchParams({
    client_id: appId, client_secret: appSecret, grant_type: 'authorization_code',
    redirect_uri: redirectUri, code,
  });
  const r = await fetch(OAUTH_TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  const j = await r.json() as any;
  if (!r.ok || !j.access_token) throw new Error('exchangeCode falhou: ' + JSON.stringify(j).slice(0, 200));
  // pode vir array de user_id ou string
  const userId = Array.isArray(j.user_id) ? String(j.user_id[0]) : String(j.user_id || '');
  return { token: j.access_token, userId };
}

export async function exchangeLongToken(shortToken: string): Promise<{ token: string; expiresIn: number }> {
  const { appSecret } = igEnv();
  const p = new URLSearchParams({ grant_type: 'ig_exchange_token', client_secret: appSecret, access_token: shortToken });
  const r = await fetch(`${GRAPH_ROOT}/access_token?${p.toString()}`);
  const j = await r.json() as any;
  if (!r.ok || !j.access_token) throw new Error('exchangeLongToken falhou: ' + JSON.stringify(j).slice(0, 200));
  return { token: j.access_token, expiresIn: Number(j.expires_in || 5184000) };
}

export async function refreshLongToken(longToken: string): Promise<{ token: string; expiresIn: number }> {
  const p = new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: longToken });
  const r = await fetch(`${GRAPH_ROOT}/refresh_access_token?${p.toString()}`);
  const j = await r.json() as any;
  if (!r.ok || !j.access_token) throw new Error('refreshLongToken falhou: ' + JSON.stringify(j).slice(0, 200));
  return { token: j.access_token, expiresIn: Number(j.expires_in || 5184000) };
}

export async function getMe(token: string): Promise<{ user_id: string; username: string; name?: string; profile_picture_url?: string }> {
  const p = new URLSearchParams({ fields: 'user_id,username,name,profile_picture_url', access_token: token });
  const r = await fetch(`${GRAPH}/me?${p.toString()}`);
  const j = await r.json() as any;
  if (!r.ok) throw new Error('getMe falhou: ' + JSON.stringify(j).slice(0, 200));
  return j;
}

/** Assina os webhooks (comments, messages) na conta após conectar. */
export async function subscribeApps(igUserId: string, token: string): Promise<void> {
  const p = new URLSearchParams({ subscribed_fields: 'comments,messages', access_token: token });
  const r = await fetch(`${GRAPH}/${igUserId}/subscribed_apps?${p.toString()}`, { method: 'POST' });
  const j = await r.json() as any;
  if (!r.ok) logger.error('ig', 'subscribeApps falhou', j);
}

/** Salva/atualiza a config da conta PADRÃO (id 1). Quem conecta pelo OAuth usa registrarContaOAuth. */
export async function saveIgConfig(cfg: IgConfig): Promise<void> {
  await supabase.from('ig_config').upsert({ id: 1, ...cfg, updated_at: new Date().toISOString() }, { onConflict: 'id' });
}

/**
 * Callback do OAuth: grava a conta conectada SEM nunca sobrescrever outra.
 *   • ig_user_id já existe → atualiza token/validade/@ dessa linha (reconectar a IO continua funcionando);
 *   • nada gravado ainda na conta padrão → primeira conexão, vira o id 1 (como sempre foi);
 *   • ig_user_id novo → linha nova com ativo=false (alguém liga à mão depois de conferir o @).
 * O id 1 só muda se o ig_user_id for o dele (ou se ele ainda estiver vazio).
 */
export async function registrarContaOAuth(cfg: IgConfig & { ig_user_id: string }): Promise<{ criada: boolean; ativo: boolean }> {
  const agora = new Date().toISOString();
  const { data: existente } = await supabase.from('ig_config').select('id, ig_user_id, ativo').eq('ig_user_id', cfg.ig_user_id).maybeSingle();
  if (existente) {
    await supabase.from('ig_config').update({ ...cfg, updated_at: agora }).eq('id', existente.id);
    return { criada: false, ativo: existente.ativo !== false };
  }
  const padrao = await getIgConfig();
  if (!padrao || !padrao.ig_user_id) { await saveIgConfig(cfg); return { criada: false, ativo: true }; }
  await supabase.from('ig_config').insert({ ...cfg, ativo: false, updated_at: agora });
  return { criada: true, ativo: false };
}

/** Grava o token renovado de uma conta (pela linha, não pelo id fixo 1). */
export async function atualizarTokenConta(id: number, token: string, expiraEm: string): Promise<void> {
  await supabase.from('ig_config').update({ access_token: token, token_expires_at: expiraEm, updated_at: new Date().toISOString() }).eq('id', id);
}

/** Métricas da conta: perfil (seguidores/posts) + alcance (precisa scope insights). */
export async function getInsights(igUserId: string, token: string): Promise<any> {
  const pf = new URLSearchParams({ fields: 'followers_count,media_count,username', access_token: token });
  let profile: any = null;
  try { profile = await (await fetch(`${GRAPH}/me?${pf.toString()}`)).json(); }
  catch (err) { logger.error('ig', 'getInsights perfil falhou', err); }
  let alcance: any = null;
  try {
    const ip = new URLSearchParams({ metric: 'reach', period: 'day', metric_type: 'total_value', access_token: token });
    alcance = await (await fetch(`${GRAPH}/${igUserId}/insights?${ip.toString()}`)).json();
  } catch (err) { logger.error('ig', 'getInsights alcance falhou (falta reconectar com scope insights?)', err); }
  return { profile, alcance };
}

/** Posts recentes pro seletor visual do painel. */
export async function getMedia(igUserId: string, token: string): Promise<any[]> {
  const p = new URLSearchParams({ fields: 'id,media_type,media_url,thumbnail_url,caption,permalink', access_token: token, limit: '24' });
  const r = await fetch(`${GRAPH}/${igUserId}/media?${p.toString()}`);
  const j = await r.json() as any;
  if (!r.ok) throw new Error('getMedia falhou: ' + JSON.stringify(j).slice(0, 200));
  return j.data || [];
}

// ── Envio de mensagens ───────────────────────────────────────────────────────
type QuickReply = { title: string; payload?: string };
type Botao = { url: string; title: string };
/** Um cartão do carrossel: título, subtítulo e até 3 botões próprios. */
type Cartao = { title: string; subtitle?: string; buttons: Botao[] };
type MsgPayload = { text?: string; image?: { url: string };
  button?: Botao; buttons?: Botao[]; cards?: Cartao[]; quick_replies?: QuickReply[] };

/** Monta o corpo `message` da Meta. Exportada pra teste — é aqui que o card
 *  errado (template do Messenger) derrubava o envio. */
export function buildMessage(p: MsgPayload): any {
  // IMAGEM. É o que transforma "te envio o material" em material entregue —
  // sem isto a agente promete prova e manda link, que não é a mesma coisa.
  //
  // A URL tem que ser pública e a Meta busca o arquivo ELA MESMA, do servidor
  // dela. Por isso não adianta o arquivo abrir aqui: se a Meta não alcançar,
  // volta erro genérico. JPG ou PNG; webp não é garantido.
  //
  // Imagem vai SOZINHA no envio: a Meta ignora `text` quando há attachment, e
  // legenda junto some calada. Quem manda texto+imagem manda duas mensagens.
  if (p.image) {
    return { attachment: { type: 'image', payload: { url: p.image.url, is_reusable: true } } };
  }
  // CARROSSEL. Três botões é o teto de UM cartão, não da mensagem: o generic
  // aceita vários cartões lado a lado, cada um com os seus. É o que deixa o menu
  // cobrir os seis produtos em vez de três, separados por público.
  if (p.cards?.length) {
    const elementos = p.cards
      .map(c => ({ ...c, buttons: (c.buttons || []).filter(b => b && b.url && b.title).slice(0, 3) }))
      .filter(c => c.title && c.buttons.length)
      .slice(0, 10)                                   // teto da Meta por mensagem
      .map(c => ({
        title: c.title.slice(0, 80),
        ...(c.subtitle ? { subtitle: c.subtitle.slice(0, 80) } : {}),
        // Sem `default_action` de propósito, igual ao card de vários botões:
        // tocar no cartão escolheria um produto pela pessoa.
        buttons: c.buttons.map(b => ({ type: 'web_url', url: b.url, title: b.title.slice(0, 20) })),
      }));
    if (elementos.length) {
      return { attachment: { type: 'template', payload: { template_type: 'generic', elements: elementos } } };
    }
  }

  // `buttons` (lista) atende a automação que serve MAIS DE UM produto: o Menu
  // não tem um destino, tem três. `button` (singular) continua valendo e vira
  // uma lista de um, então nenhuma automação precisou mudar por causa disto.
  const botoes: Botao[] = (p.buttons?.length ? p.buttons : (p.button ? [p.button] : []))
    .filter(b => b && b.url && b.title).slice(0, 3);
  if (botoes.length) {
    // Card com botão que ABRE LINK. Tem que ser o template `generic`: o
    // `button` é do Messenger e o Instagram devolve erro genérico nele — foi o
    // que fez a gente achar, em julho, que "template não funciona aqui".
    // Limites do IG: título 80, subtítulo 80, rótulo do botão 20, até 3 botões.
    const [titulo, ...resto] = (p.text || '').split('\n').filter(Boolean);
    return {
      attachment: {
        type: 'template',
        payload: {
          template_type: 'generic',
          elements: [{
            title: (titulo || '').slice(0, 80),
            ...(resto.length ? { subtitle: resto.join(' ').slice(0, 80) } : {}),
            // Tocar no card inteiro abre o link do PRIMEIRO botão. Com vários
            // destinos isso seria um chute, então só vale quando o botão é um só:
            // card de três produtos aberto no toque levaria a pessoa ao produto
            // errado sem ela ter escolhido nada.
            ...(botoes.length === 1 ? { default_action: { type: 'web_url', url: botoes[0].url } } : {}),
            buttons: botoes.map(b => ({ type: 'web_url', url: b.url, title: b.title.slice(0, 20) })),
          }],
        },
      },
    };
  }
  const msg: any = { text: p.text || '' };
  // Quick reply (e não botão de template/postback): o toque volta como mensagem
  // NORMAL com message.text = rótulo, então cai no handleMessage que já existe.
  // Limites da Meta: 13 opções, título de 20 caracteres.
  if (p.quick_replies?.length) {
    msg.quick_replies = p.quick_replies.slice(0, 13).map(q => ({
      content_type: 'text',
      title: String(q.title || '').slice(0, 20),
      payload: q.payload || q.title,
    }));
  }
  return msg;
}

/**
 * A pessoa já segue a conta? `is_user_follow_business` do perfil dela (pelo IGSID, com o token da conta).
 * null = não deu pra saber (erro, timeout, sem permissão): quem chama trata como "não sei" e ENVIA.
 */
export async function pessoaSegue(igsid: string, token: string): Promise<boolean | null> {
  try {
    const p = new URLSearchParams({ fields: 'is_user_follow_business', access_token: token });
    const r = await fetch(`${GRAPH}/${igsid}?${p.toString()}`, { signal: AbortSignal.timeout(8000) });
    const j = await r.json() as any;
    if (!r.ok || typeof j?.is_user_follow_business !== 'boolean') return null;
    return j.is_user_follow_business;
  } catch { return null; }
}

/** Resposta da Meta a um envio. message_id só vem quando ela ACEITOU e criou a mensagem. */
export interface EnvioResposta { message_id?: string; recipient_id?: string; id?: string; [k: string]: any }

/** DM privada em resposta a um comentário (fura a janela de 24h). recipient=comment_id. */
export async function sendPrivateReply(igUserId: string, commentId: string, payload: MsgPayload, token: string): Promise<EnvioResposta> {
  return sendMessageRaw(igUserId, { comment_id: commentId }, buildMessage(payload), token);
}

/** DM normal (conversa já aberta). recipient=ig_user_id da pessoa. */
export async function sendDM(igUserId: string, recipientIgsid: string, payload: MsgPayload, token: string): Promise<EnvioResposta> {
  return sendMessageRaw(igUserId, { id: recipientIgsid }, buildMessage(payload), token);
}

// Devolve o corpo da resposta (message_id/recipient_id). Sem isso, "enviado" seria
// só "o HTTP deu 200" — que não prova que a mensagem existe do lado da Meta.
async function sendMessageRaw(igUserId: string, recipient: Record<string, string>, message: any, token: string): Promise<EnvioResposta> {
  let r: Response;
  let t: string;
  try {
    r = await fetch(`${GRAPH}/${igUserId}/messages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient, message, access_token: token }),
      signal: AbortSignal.timeout(15000),                 // sem isso a rodada inteira pendura numa chamada muda
    });
    t = await r.text();
  } catch (err: any) {
    // Aborto por tempo: falha comum do envio (sem status HTTP, sem code da Meta, então nunca é "limite").
    // A palavra "timeout" faz o classificarFalha tratar como incerto: pode ter chegado, não reenvia.
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') throw new Error('sendMessage timeout após 15s');
    throw err;
  }
  if (!r.ok) throw new Error(`sendMessage ${r.status}: ${t.slice(0, 200)}`);
  let resp: EnvioResposta = {};
  try { resp = JSON.parse(t) as EnvioResposta; } catch { /* corpo sem JSON: segue sem message_id */ }
  await registrarMidDoRobo(resp.message_id, igUserId);
  return resp;
}

/**
 * Livro curto de mensagens que o ROBÔ mandou (`ig_bot_mid:<message_id>`, vale 1 h). TODO envio passa por
 * sendMessageRaw (fila, prospecção, resposta direta), então o eco de qualquer um deles é reconhecido como do robô
 * e nunca vira "a equipe respondeu" (pausa humana). Só grava quando a conta tem pausa humana efetiva; a drenagem apaga os de mais de 2 h. Falha ao gravar não derruba o envio.
 */
export const chaveMidRobo = (mid: string): string => `ig_bot_mid:${mid}`;
async function registrarMidDoRobo(mid: string | undefined, igUserId: string): Promise<void> {
  if (!mid) return;
  try {
    // Só serve a quem tem pausa humana: sem prazo efetivo na conta (a IO de hoje), o eco nunca é lido e nada é gravado.
    const { data: cfg } = await supabase.from('ig_config').select('id, ig_user_id, pausa_humano_horas').eq('ig_user_id', String(igUserId)).maybeSingle();
    if (!cfg || !contaDeConfig(cfg as IgConfig, (cfg as IgConfig).id === 1).pausa_humano_horas) return;
    const agora = new Date().toISOString();
    await supabase.from('system_state').upsert({ key: chaveMidRobo(mid), value: '1', updated_at: agora }, { onConflict: 'key' });
  } catch (err) { logger.error('ig', 'registrar mid do robô falhou', err); }
}

/**
 * Oculta um comentário (some pra todo mundo menos pro autor). É reversível —
 * `hide=false` traz de volta. Usado no filtro de hostilidade: xingamento na
 * vitrine de um anúncio pago é a primeira coisa que o próximo lead lê.
 */
export async function ocultarComentario(commentId: string, token: string): Promise<void> {
  const form = new URLSearchParams({ hide: 'true', access_token: token });
  const r = await fetch(`${GRAPH}/${commentId}?${form.toString()}`, { method: 'POST' });
  if (!r.ok) throw new Error(`ocultarComentario ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

/** Resposta pública ao comentário. */
export async function replyToComment(commentId: string, message: string, token: string): Promise<EnvioResposta> {
  const form = new URLSearchParams({ message, access_token: token });
  const r = await fetch(`${GRAPH}/${commentId}/replies`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  const t = await r.text();
  if (!r.ok) throw new Error(`replyToComment ${r.status}: ${t.slice(0, 200)}`);
  try { return JSON.parse(t) as EnvioResposta; } catch { return {}; }
}
