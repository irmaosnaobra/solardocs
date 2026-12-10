/**
 * Token opaco que liga o link da DM ao contato do Instagram (09/12/2026).
 *
 * O motor só conhece o `ig_user_id`; ninguém liga telefone a ele. Então a 1ª DM da sequência leva `?r=<token>` em
 * todo link para solardoc.app/io/, o quiz (Eletroposto ou Solar) devolve esse token ao concluir, e aqui os toques
 * de cadastro que ainda estão pendentes daquela pessoa são cancelados. O token não revela o ig_user_id: quem o
 * resolve é a linha `ig_ref:<token>` em system_state, que vale 7 dias.
 */
import { randomBytes } from 'crypto';
import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';

export const REF_RE = /^[A-Za-z0-9_-]{8,32}$/;
const REF_VALIDADE_MS = 7 * 24 * 3600 * 1000;
export const chaveRef = (token: string): string => `ig_ref:${token}`;

const HOSTS_IO = new Set(['solardoc.app', 'www.solardoc.app']);

/** PURA. Acrescenta (ou troca) `r=<token>` na URL se ela for solardoc.app/io/...; qualquer outra coisa volta igual. */
export function comRefNaUrl(url: string, token: string): string {
  if (typeof url !== 'string' || !url || !REF_RE.test(token)) return url;
  try {
    const u = new URL(url);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !HOSTS_IO.has(u.hostname.toLowerCase()) || !u.pathname.startsWith('/io/')) return url;
    u.searchParams.set('r', token);
    return u.toString();
  } catch { return url; }
}

/** PURA. Mesma regra para os links crus dentro de um texto (só a URL muda, o resto do texto fica como está). */
export function comRefNoTexto(texto: string, token: string): string {
  if (typeof texto !== 'string' || !texto) return texto;
  return texto.replace(/https?:\/\/(?:www\.)?solardoc\.app\/io\/[^\s<>"')]*/gi, m => comRefNaUrl(m, token));
}

/** PURA. Devolve uma cópia do payload da DM com o token em todo botão, cartão e link cru que aponte para /io/. */
export function payloadComRef(payload: any, token: string): any {
  if (!payload || typeof payload !== 'object') return payload;
  const botao = (b: any): any => (b && typeof b.url === 'string' ? { ...b, url: comRefNaUrl(b.url, token) } : b);
  const out: any = { ...payload };
  if (typeof out.text === 'string') out.text = comRefNoTexto(out.text, token);
  if (out.button) out.button = botao(out.button);
  if (Array.isArray(out.buttons)) out.buttons = out.buttons.map(botao);
  if (Array.isArray(out.cards)) out.cards = out.cards.map((c: any) => (c && Array.isArray(c.buttons) ? { ...c, buttons: c.buttons.map(botao) } : c));
  return out;
}

/** Cria o token e grava `ig_ref:<token>`. null = não gravou (a DM sai igual, sem o r). */
export async function criarRef(igUserId: string, contaIgId: string | null): Promise<string | null> {
  try {
    const token = randomBytes(9).toString('base64url');
    const agora = new Date().toISOString();
    const { error } = await supabase.from('system_state').upsert(
      { key: chaveRef(token), value: { ig_user_id: String(igUserId), conta_ig_id: contaIgId || null, em: agora }, updated_at: agora },
      { onConflict: 'key' },
    );
    if (error) throw error;
    return token;
  } catch (err) { logger.error('ig', 'ig_ref: não gravou o token (a DM sai sem ele)', err); return null; }
}

let ultimaFaxinaRef = 0;
/** Só para teste: zera a trava de 1 h da faxina. */
export function _zerarFaxinaRef(): void { ultimaFaxinaRef = 0; }

/**
 * Faxina das `ig_ref:` que ninguém usou (a pessoa não concluiu, ou o envio falhou e foi refeito): apaga as com mais de
 * 7 dias, pela `updated_at` da system_state (gravada na criação). No máximo 1 vez por hora por instância (trava em
 * memória, tomada antes da consulta). Nunca lança erro: se falhar, só loga e a próxima hora tenta de novo.
 * Devolve true se rodou a consulta.
 */
export async function limparRefsVelhas(agoraMs: number = Date.now()): Promise<boolean> {
  if (agoraMs - ultimaFaxinaRef < 3600 * 1000) return false;
  ultimaFaxinaRef = agoraMs;
  try {
    const { error } = await supabase.from('system_state').delete().like('key', 'ig_ref:%')
      .lte('updated_at', new Date(agoraMs - REF_VALIDADE_MS).toISOString());
    if (error) logger.error('ig', 'ig_ref: faxina falhou', error);
  } catch (err) { logger.error('ig', 'ig_ref: faxina falhou', err); }
  return true;
}

/**
 * A pessoa terminou o quiz: cancela os toques de cadastro que ainda estão pendentes (followup com botão para /io/).
 * Passo sem botão para /io/ continua. Nunca lança erro e nunca devolve o ig_user_id: só quantos toques cancelou.
 */
export async function cancelarToquesPorRef(token: unknown): Promise<number> {
  try {
    if (typeof token !== 'string' || !REF_RE.test(token)) return 0;
    const { data: linha } = await supabase.from('system_state').select('value, updated_at').eq('key', chaveRef(token)).maybeSingle();
    if (!linha) return 0;
    let v: any = linha.value;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = null; } }
    const igUserId = String(v?.ig_user_id || '');
    const contaIgId: string | null = v?.conta_ig_id ? String(v.conta_ig_id) : null;
    const quando = new Date(String(v?.em || linha.updated_at || '')).getTime();
    if (!igUserId || !Number.isFinite(quando) || Date.now() - quando > REF_VALIDADE_MS) return 0;

    const { data: pend } = await supabase.from('ig_queue').select('id, conta_ig_id, payload')
      .eq('tipo', 'followup').eq('status', 'pending').eq('recipient', igUserId);
    const ids = ((pend as any[] | null) || [])
      .filter(r => (r?.conta_ig_id || null) === contaIgId && String(r?.payload?.button?.url || '').includes('/io/'))
      .map(r => r.id);
    let cancelados = 0;
    if (ids.length) {
      const { data: feitos } = await supabase.from('ig_queue').update({ status: 'skipped', erro: 'ja_marcou' })
        .in('id', ids).eq('status', 'pending').select('id');
      cancelados = (feitos as any[] | null)?.length || 0;
    }
    await supabase.from('system_state').delete().eq('key', chaveRef(token));
    return cancelados;
  } catch (err) { logger.error('ig', 'ig_ref: cancelar toques falhou (segue sem cancelar)', err); return 0; }
}
