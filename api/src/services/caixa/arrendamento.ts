import { supabase } from '../../utils/supabase';
import { ErroBanco } from '../gerador/caixaWhatsapp';
import { ARRENDAMENTO_MS, type CursorCaixa } from './tipos';

// ─────────────────────────────────────────────────────────────────────────────
// ARRENDAMENTO da sincronização da caixa (Fase 1.1).
//
// Uma linha por instância em `caixa_cursor`. Quem quer sincronizar faz UM update
// condicional ("só se ninguém arrendou ou o arrendamento venceu") e lê de volta o
// que gravou: o banco decide quem ganhou, em uma instrução, sem advisory lock de
// sessão (que não sobrevive ao pooler das funções serverless). Sem arrendamento
// a rodada sai sem erro.
//
// O relógio é o do servidor da API nos dois lados da comparação (grava `agora + 60 s`
// e compara com `agora`), então o arrendamento não depende de o relógio do banco
// estar certo com o da API.
// ─────────────────────────────────────────────────────────────────────────────

const COLUNAS = 'instancia, ultimo_id, cards_visto_ate, cards_visto_id, arrendado_ate, arrendado_por, sem_card_contagem';

const codigoDe = (e: { code?: string } | null | undefined): string => String(e?.code ?? 'desconhecido');
const iso = (ms: number): string => new Date(ms).toISOString();

function paraCursor(r: Record<string, unknown>): CursorCaixa {
  return {
    instancia: String(r.instancia),
    ultimo_id: Number(r.ultimo_id ?? 0),
    cards_visto_ate: (r.cards_visto_ate as string | null) ?? null,
    cards_visto_id: r.cards_visto_id === null || r.cards_visto_id === undefined ? null : Number(r.cards_visto_id),
    arrendado_ate: (r.arrendado_ate as string | null) ?? null,
    arrendado_por: (r.arrendado_por as string | null) ?? null,
    sem_card_contagem: Number(r.sem_card_contagem ?? 0),
  };
}

/**
 * Tenta arrendar. Devolve o cursor (com `arrendado_por = dono`) se ganhou, ou null se outra
 * rodada está com o arrendamento. Erro de banco vira `ErroBanco` com o código e nada mais.
 */
export async function arrendar(
  instancia: string, dono: string, agora: number = Date.now(), validadeMs: number = ARRENDAMENTO_MS,
): Promise<CursorCaixa | null> {
  // A linha precisa existir. `ignoreDuplicates` = ON CONFLICT DO NOTHING: nunca zera o cursor de quem já existe.
  const nasce = await supabase.from('caixa_cursor').upsert({ instancia }, { onConflict: 'instancia', ignoreDuplicates: true });
  if (nasce.error) throw new ErroBanco(codigoDe(nasce.error));

  const { data, error } = await supabase.from('caixa_cursor')
    .update({ arrendado_ate: iso(agora + validadeMs), arrendado_por: dono, atualizado_em: iso(agora) })
    .eq('instancia', instancia)
    .or(`arrendado_ate.is.null,arrendado_ate.lt.${iso(agora)}`)
    .select(COLUNAS);
  if (error) throw new ErroBanco(codigoDe(error));
  const linha = ((data ?? []) as Array<Record<string, unknown>>)[0];
  return linha ? paraCursor(linha) : null;
}

export interface ProgressoCursor {
  ultimo_id?: number;
  sem_card_contagem?: number;
  cards_visto_ate?: string | null;
  cards_visto_id?: number | null;
}

/**
 * Grava o progresso SÓ se o arrendamento ainda é de `dono` (`arrendado_por`). Com `soltar` o
 * arrendamento é liberado na mesma instrução; sem ele, é renovado por mais `validadeMs`.
 * Devolve false se o arrendamento já não era dele (venceu e outra rodada assumiu): quem chama para.
 */
export async function gravarProgresso(
  instancia: string, dono: string, progresso: ProgressoCursor,
  opcoes: { soltar?: boolean; agora?: number; validadeMs?: number } = {},
): Promise<boolean> {
  const agora = opcoes.agora ?? Date.now();
  const patch: Record<string, unknown> = { ...progresso, atualizado_em: iso(agora) };
  if (opcoes.soltar) { patch.arrendado_ate = null; patch.arrendado_por = null; }
  else patch.arrendado_ate = iso(agora + (opcoes.validadeMs ?? ARRENDAMENTO_MS));
  const { data, error } = await supabase.from('caixa_cursor')
    .update(patch).eq('instancia', instancia).eq('arrendado_por', dono).select('instancia');
  if (error) throw new ErroBanco(codigoDe(error));
  return ((data ?? []) as unknown[]).length > 0;
}
