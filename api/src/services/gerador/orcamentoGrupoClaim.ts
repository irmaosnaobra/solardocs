// Claim, janela e expiração do aviso de orçamento (extraído de orcamentoGrupo.ts para respeitar max-lines; sem mudança de comportamento).
// Módulo-folha: não importa orcamentoGrupo.ts nem orcamentoGrupoEnvio.ts.

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { PREFIXO_CARIMBO_AVISO } from '../solardoc/avisoGrupoSolardoc';

export const PREFIXO_CLAIM_ORCAMENTO = 'orcamento_aviso:';
export const CHAVE_JANELA_ORCAMENTO = 'orcamento_aviso:desde';
/** A trava de 4xx do grupo de orçamentos: própria, para não parar os avisos de compra do SolarDoc (`quiz_aviso_trava`). */
export const CHAVE_TRAVA_ORCAMENTO = 'orcamento_aviso_trava';
export const PRIMEIRA_JANELA_MS = 60 * 60_000;
export const ABANDONADO_MS = 10 * 60_000;

export const iso = (ms: number): string => new Date(ms).toISOString();

/** `previo` (aviso de venda): venda que já existia na hora da semente; terminal, sem envio e sem reservar o cliente. */
/** `aguardando` (aviso de venda, fonte B): vista pela 1ª vez, esperando o `pos_venda` ou 10 min; NÃO terminal, sem envio e sem reservar o cliente. */
export type EstadoClaim = 'enviando' | 'enviado' | 'pendente' | 'falhou' | 'expirado' | 'duplicado_cliente' | 'previo' | 'aguardando';
export interface ValorClaim { tipo?: string | null; estado?: EstadoClaim; tentativas?: number; em?: string; erro?: string; visto?: string }
export interface LinhaClaim { key: string; value?: ValorClaim | null; updated_at?: string }

// ── janela ───────────────────────────────────────────────────────────────────

/** O início da janela (ms). 1ª execução: agora - 60 min, gravado por insert (23505 = outro gravou antes: lê). dry não grava. */
export async function lerJanela(agora: number, dry: boolean): Promise<number | null> {
  const padrao = agora - PRIMEIRA_JANELA_MS;
  const ler = async (): Promise<number | null | undefined> => {
    const { data, error } = await supabase.from('system_state').select('value').eq('key', CHAVE_JANELA_ORCAMENTO).maybeSingle();
    if (error) return null;
    if (!data) return undefined;
    const t = Date.parse(String((data as { value?: { desde?: string } }).value?.desde ?? ''));
    return Number.isFinite(t) ? t : undefined;
  };
  const atual = await ler();
  if (atual === null) return null;                       // leitura falhou: não varre às cegas
  if (atual !== undefined) return atual;
  if (dry) return padrao;
  const em = iso(Date.now());
  const { error } = await supabase.from('system_state').insert({ key: CHAVE_JANELA_ORCAMENTO, value: { desde: iso(padrao) }, updated_at: em });
  if (!error) return padrao;
  if ((error as { code?: string }).code === '23505') {
    const de = await ler();
    return typeof de === 'number' ? de : padrao;
  }
  logger.warn('orcamento-aviso', 'gravar o início da janela falhou (usa a janela padrão desta vez)', { erro: error.message });
  return padrao;
}

export async function avancarJanela(desdeAtual: number, para: number): Promise<void> {
  if (para <= desdeAtual) return;
  const em = iso(Date.now());
  const { error } = await supabase.from('system_state').update({ value: { desde: iso(para) }, updated_at: em }).eq('key', CHAVE_JANELA_ORCAMENTO);
  if (error) logger.warn('orcamento-aviso', 'avançar o início da janela falhou (sem prejuízo: o claim evita duplicar)', { erro: error.message });
}

// ── claim ────────────────────────────────────────────────────────────────────

export const chaveDe = (codigo: string): string => `${PREFIXO_CLAIM_ORCAMENTO}${codigo}`;

export async function gravarEstado(chave: string, estado: EstadoClaim, tipo: string | null, tentativas: number, extra: Record<string, unknown> = {}): Promise<void> {
  const em = iso(Date.now());
  const { error } = await supabase.from('system_state').update({ value: { tipo, estado, tentativas, em, ...extra }, updated_at: em }).eq('key', chave);
  if (error) logger.warn('orcamento-aviso', 'gravar o estado do aviso falhou', { estado, erro: error.message });
}

/**
 * O carimbo do envio físico leva a chave do claim: se existe, o aviso JÁ foi tentado (e pode ter saído). Só vale carimbo POSTERIOR à hora em que
 * o claim foi tomada (`tomadaMs`, o `em` do claim `enviando`): o carimbo de uma tentativa ANTIGA que falhou de forma provada fica para trás
 * e não pode fazer o claim retomado virar `enviado`.
 */
export async function temCarimbo(chave: string, tomadaMs: number): Promise<boolean | null> {
  const { data, error } = await supabase.from('system_state').select('value')
    .like('key', `${PREFIXO_CARIMBO_AVISO}%`).gte('updated_at', iso(tomadaMs)).limit(2000);
  if (error) return null;
  return ((data ?? []) as Array<{ value?: { chaves?: unknown } }>).some(r => Array.isArray(r.value?.chaves) && (r.value!.chaves as unknown[]).includes(chave));
}

export type Tomada = { ok: true; tentativas: number } | { ok: false; motivo: 'duplicado' | 'terminal' | 'erro' };

/**
 * Toma a vez de enviar este orçamento. `claim` é o que a leitura viu (undefined = ainda não existe).
 * Nunca lança. Duas chamadas ao mesmo tempo: o insert (23505) e o update condicional deixam passar uma só.
 */
export async function tomar(chave: string, tipo: string | null, claim: LinhaClaim | undefined): Promise<Tomada> {
  const em = iso(Date.now());
  const v = claim?.value ?? {};
  if (!claim) {
    const { error } = await supabase.from('system_state').insert({ key: chave, value: { tipo, estado: 'enviando', tentativas: 0, em }, updated_at: em });
    if (!error) return { ok: true, tentativas: 0 };
    if ((error as { code?: string }).code === '23505') return { ok: false, motivo: 'duplicado' };
    logger.error('orcamento-aviso', 'claim do aviso não gravou: nada será enviado', { erro: error.message });
    return { ok: false, motivo: 'erro' };
  }
  if (v.estado === 'enviado' || v.estado === 'falhou' || v.estado === 'duplicado_cliente' || v.estado === 'previo') return { ok: false, motivo: 'terminal' };
  const tentativas = Number(v.tentativas) > 0 ? Math.floor(Number(v.tentativas)) : 0;
  let consulta = supabase.from('system_state')
    .update({ value: { tipo, estado: 'enviando', tentativas, em }, updated_at: em })
    .eq('key', chave).eq('value->>estado', String(v.estado));
  if (v.estado === 'enviando') {
    // Em voo há menos de 10 min: é de outra execução. Mais que isso: abandonado; se há carimbo do envio, vale enviado.
    const parado = Date.parse(String(claim.updated_at ?? v.em ?? ''));
    if (!Number.isFinite(parado) || Date.now() - parado < ABANDONADO_MS) return { ok: false, motivo: 'duplicado' };
    const tomadaEm = Date.parse(String(v.em ?? claim.updated_at ?? ''));   // `em` do claim `enviando` = a hora em que foi tomado
    const carimbo = await temCarimbo(chave, Number.isFinite(tomadaEm) ? tomadaEm : parado);
    if (carimbo === null) return { ok: false, motivo: 'erro' };
    if (carimbo) { await gravarEstado(chave, 'enviado', tipo, tentativas, { motivo: 'carimbo' }); return { ok: false, motivo: 'terminal' }; }
    consulta = consulta.lt('updated_at', iso(Date.now() - ABANDONADO_MS));
  }
  const { data, error } = await consulta.select('key');
  if (error) { logger.warn('orcamento-aviso', 'retomar o claim falhou', { erro: error.message }); return { ok: false, motivo: 'erro' }; }
  return data?.length ? { ok: true, tentativas } : { ok: false, motivo: 'duplicado' };
}

/** Passou de 24 h sem aviso: o claim vira `expirado` (não repete). true = este processo expirou. Nunca lança. */
export async function expirar(chave: string, tipo: string | null, claim: LinhaClaim | undefined): Promise<boolean> {
  const em = iso(Date.now());
  const novo = { tipo, estado: 'expirado', tentativas: Number(claim?.value?.tentativas) || 0, em };
  if (!claim) {
    const { error } = await supabase.from('system_state').insert({ key: chave, value: novo, updated_at: em });
    return !error;
  }
  const estado = claim.value?.estado;
  if (estado !== 'pendente' && estado !== 'enviando') return false;
  if (estado === 'enviando') {
    const parado = Date.parse(String(claim.updated_at ?? claim.value?.em ?? ''));
    if (!Number.isFinite(parado) || Date.now() - parado < ABANDONADO_MS) return false;
    const tomadaEm = Date.parse(String(claim.value?.em ?? claim.updated_at ?? ''));
    const carimbo = await temCarimbo(chave, Number.isFinite(tomadaEm) ? tomadaEm : parado);
    if (carimbo === null) return false;
    if (carimbo) { await gravarEstado(chave, 'enviado', tipo, Number(claim.value?.tentativas) || 0, { motivo: 'carimbo' }); return false; }
  }
  const { data, error } = await supabase.from('system_state').update({ value: novo, updated_at: em })
    .eq('key', chave).eq('value->>estado', String(estado)).select('key');
  return !error && !!data?.length;
}
