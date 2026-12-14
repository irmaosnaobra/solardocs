// ─────────────────────────────────────────────────────────────────────────────
// ABRIR a jornada do eletroposto (etapa 1) a partir do card vendido. Usado pela rota `POST /jornada-ep/:card/vendido` e pelo gancho do
// `POST /gerador/pos-venda` (modelo `chave_na_mao`). Idempotente: jornada que já existe não é tocada. Não grava status, não envia nada.
// Serviço: NÃO importa rota.
// ─────────────────────────────────────────────────────────────────────────────
import { lerCardsPorIds } from './vendaSolarHub';
import { ehOrigemEletroposto } from '../agenda/origemEtiqueta';
import { mudarEstadoEp, ehRecusaEp } from './jornadaEletropostoBanco';
import { estadoNovo } from './jornadaEletropostoTipos';

export type AberturaEp =
  | { ok: true; chave: string; criada: boolean }
  | { ok: false; motivo: 'nao_achou' | 'nao_eletroposto' | 'recusada' };

export async function abrirJornadaDoCard(id: number, por: string, agora: string = new Date().toISOString()): Promise<AberturaEp> {
  if (!Number.isInteger(id) || id <= 0) return { ok: false, motivo: 'nao_achou' };
  const card = (await lerCardsPorIds([id])).get(id);
  if (!card) return { ok: false, motivo: 'nao_achou' };
  if (!ehOrigemEletroposto(card.created_by)) return { ok: false, motivo: 'nao_eletroposto' };
  const chave = String(id);
  const r = await mudarEstadoEp(chave, () => estadoNovo(chave, 'vendido', por, agora), () => null);
  if (ehRecusaEp(r)) return { ok: false, motivo: 'recusada' };
  return { ok: true, chave, criada: r.gravou };
}
