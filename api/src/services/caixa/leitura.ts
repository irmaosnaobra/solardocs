import { supabase } from '../../utils/supabase';
import {
  ErroBanco, variantesDaChave, type MapaLid,
} from '../gerador/caixaWhatsapp';
import type { ConversaExistente, LinhaSync, RegistroConversa } from './conversaDaLinha';

// ─────────────────────────────────────────────────────────────────────────────
// Acesso a banco da sincronização (solardoc-pro). LÊ `wa_mensagens` e `wa_lid_telefone`;
// ESCREVE só em `caixa_conversa`. Erro de banco vira `ErroBanco` com o código e nada
// mais: a mensagem do driver pode carregar filtro, telefone ou texto.
// ─────────────────────────────────────────────────────────────────────────────

const COLUNAS_BASE = 'id, telefone, is_group, from_me, from_api, chat_name, sender_name, tipo, texto, momment';
const COLUNAS_EXISTENTE = 'chave, nome, telefone, ultima_msg_id, ultima_msg_em, ultima_msg_autor, ultima_msg_trecho, '
  + 'ultima_do_cliente_em, sem_resposta_desde, janela_ate, vertical, card_id, donos_dica, dono_dica_em';
const LOTE_IN = 100;
const LOTE_UPSERT = 200;
const COLUNA_INEXISTENTE = '42703';

const codigoDe = (e: { code?: string } | null | undefined): string => String(e?.code ?? 'desconhecido');
/** Consulta que obedece ao sinal de tempo da rodada (sem sinal, segue como veio). */
const comSinal = <Q extends { abortSignal(s: AbortSignal): Q }>(q: Q, sinal?: AbortSignal): Q => (sinal ? q.abortSignal(sinal) : q);
const em = <T>(lista: readonly T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < lista.length; i += n) out.push(lista.slice(i, i + n));
  return out;
};

/**
 * Linhas da instância com `id > depoisDoId`, em ordem de id. `criado_em` (hora em que a linha entrou
 * em `wa_mensagens`, MIGRATION_wa_mensagens.sql) é o que mede o atraso mínimo; se a coluna não existir
 * no banco real (42703), lê sem ela e o atraso passa a medir pelo `momment`.
 */
export async function lerLote(instancia: string, depoisDoId: number, limite: number, sinal?: AbortSignal): Promise<LinhaSync[]> {
  const ler = (colunas: string) => comSinal(supabase.from('wa_mensagens').select(colunas)
    .eq('instancia', instancia).gt('id', depoisDoId).order('id', { ascending: true }).limit(limite), sinal);
  let r = await ler(`${COLUNAS_BASE}, criado_em`);
  if (r.error && codigoDe(r.error) === COLUNA_INEXISTENTE) r = await ler(COLUNAS_BASE);
  if (r.error) throw new ErroBanco(codigoDe(r.error));
  return (r.data ?? []) as unknown as LinhaSync[];
}

/** lid (só dígitos) → contato real, de `wa_lid_telefone`. */
export async function lerMapaLid(lids: readonly string[], sinal?: AbortSignal): Promise<MapaLid> {
  const mapa: MapaLid = new Map();
  for (const lote of em(lids, LOTE_IN)) {
    const { data, error } = await comSinal(supabase.from('wa_lid_telefone').select('lid, telefone, chave').in('lid', lote), sinal);
    if (error) throw new ErroBanco(codigoDe(error));
    for (const r of (data ?? []) as Array<{ lid: string; telefone: string | null; chave: string | null }>) {
      const lid = String(r.lid ?? '').replace(/\D/g, '');
      const tel = String(r.telefone ?? '').replace(/\D/g, '');
      if (lid && r.chave && tel) mapa.set(lid, { chave: r.chave, telefone: tel });
    }
  }
  return mapa;
}

/** O estado já gravado de cada conversa. */
export async function lerExistentes(chaves: readonly string[], sinal?: AbortSignal): Promise<Map<string, ConversaExistente>> {
  const mapa = new Map<string, ConversaExistente>();
  for (const lote of em(chaves, LOTE_IN)) {
    const { data, error } = await comSinal(supabase.from('caixa_conversa').select(COLUNAS_EXISTENTE).in('chave', lote), sinal);
    if (error) throw new ErroBanco(codigoDe(error));
    for (const r of (data ?? []) as unknown as ConversaExistente[]) mapa.set(r.chave, r);
  }
  return mapa;
}

/**
 * Upsert por `chave`. Todas as linhas de uma chamada têm as MESMAS colunas (o PostgREST completa a
 * que falta com o padrão do banco, e isso zeraria o que a linha já tinha). As colunas de fases
 * futuras não vão no registro, então o upsert não as toca.
 */
export async function gravarConversas(registros: readonly RegistroConversa[]): Promise<void> {
  for (const lote of em(registros, LOTE_UPSERT)) {
    const { error } = await supabase.from('caixa_conversa').upsert(lote as RegistroConversa[], { onConflict: 'chave' });
    if (error) throw new ErroBanco(codigoDe(error));
  }
}

/**
 * Histórico (até `limite` mais recentes) de UM contato na instância: por telefone e por LID.
 * O chamador confere a chave de cada linha (o `ilike` do número pode pegar vizinho de outro DDD).
 */
export async function lerHistoricoDaChave(instancia: string, chave: string, limite: number, sinal?: AbortSignal): Promise<LinhaSync[]> {
  const { data: lidsBanco, error: erroLid } = await comSinal(supabase.from('wa_lid_telefone').select('lid').eq('chave', chave).limit(50), sinal);
  if (erroLid) throw new ErroBanco(codigoDe(erroLid));
  const lids = ((lidsBanco ?? []) as Array<{ lid: string }>).map((r) => String(r.lid ?? '').replace(/\D/g, '')).filter(Boolean);
  const alvos = [...variantesDaChave(chave), ...lids];
  if (!alvos.length) return [];
  const ler = (colunas: string) => comSinal(supabase.from('wa_mensagens').select(colunas)
    .eq('instancia', instancia).eq('is_group', false).in('telefone', alvos)
    .order('momment', { ascending: false }).order('id', { ascending: false }).limit(limite), sinal);
  let r = await ler(`${COLUNAS_BASE}, criado_em`);
  if (r.error && codigoDe(r.error) === COLUNA_INEXISTENTE) r = await ler(COLUNAS_BASE);
  if (r.error) throw new ErroBanco(codigoDe(r.error));
  return (r.data ?? []) as unknown as LinhaSync[];
}
