// ─────────────────────────────────────────────────────────────────────────────
// Contas do Instagram (tabela ig_config no MAIN): tipos, leitura e gravação da config
// e do token de cada conta. igClient.ts re-exporta tudo daqui, então os imports
// existentes seguem iguais. Este arquivo não importa valores de igClient.ts.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';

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
