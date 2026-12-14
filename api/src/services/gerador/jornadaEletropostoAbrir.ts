// ─────────────────────────────────────────────────────────────────────────────
// ABRIR a jornada do eletroposto (etapa 1) a partir do card vendido. Só a rota AUTENTICADA `POST /jornada-ep/:card/vendido` usa (o `/pos-venda` é público e não abre).
// Idempotente: jornada que já existe não é tocada (e linha com assinatura inválida nunca é recriada). Só abre se o card é de eletroposto E o
// `pos_venda:<card>` já existe com o modelo `chave_na_mao`. Não grava status, não envia nada.
// Serviço: NÃO importa rota.
// ─────────────────────────────────────────────────────────────────────────────
import { supabase } from '../../utils/supabase';
import { lerCardsPorIds } from './vendaSolarHub';
import { ehOrigemEletroposto } from '../agenda/origemEtiqueta';
import { ErroJornadaEp, mudarEstadoEp, ehRecusaEp } from './jornadaEletropostoBanco';
import { estadoNovo } from './jornadaEletropostoTipos';
import { chavePosVenda } from '../agenda/posVendaEletroposto';

export type AberturaEp =
  | { ok: true; chave: string; criada: boolean }
  | { ok: false; motivo: 'nao_achou' | 'nao_eletroposto' | 'sem_pos_venda' | 'estado_invalido' | 'recusada' };

/** O `pos_venda:<card>` existe com o modelo `chave_na_mao`? Só esse modelo tem a jornada nova. */
async function posVendaEhChaveNaMao(id: number): Promise<boolean> {
  const { data, error } = await supabase.from('system_state').select('value').eq('key', chavePosVenda(id)).maybeSingle();
  if (error) throw new ErroJornadaEp(String((error as { code?: unknown }).code ?? 'desconhecido'));
  return (data as { value?: { modelo?: unknown } } | null)?.value?.modelo === 'chave_na_mao';
}

export async function abrirJornadaDoCard(id: number, por: string, agora: string = new Date().toISOString()): Promise<AberturaEp> {
  if (!Number.isInteger(id) || id <= 0) return { ok: false, motivo: 'nao_achou' };
  const card = (await lerCardsPorIds([id])).get(id);
  if (!card) return { ok: false, motivo: 'nao_achou' };
  if (!ehOrigemEletroposto(card.created_by)) return { ok: false, motivo: 'nao_eletroposto' };
  if (!(await posVendaEhChaveNaMao(id))) return { ok: false, motivo: 'sem_pos_venda' };
  const chave = String(id);
  const r = await mudarEstadoEp(chave, () => estadoNovo(chave, 'vendido', por, agora), () => null);
  if (ehRecusaEp(r)) return { ok: false, motivo: r.recusa === 'estado_invalido' ? 'estado_invalido' : 'recusada' };
  return { ok: true, chave, criada: r.gravou };
}
