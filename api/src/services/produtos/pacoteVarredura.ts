/**
 * PACOTE DE FERRAMENTAS: o acerto de hora em hora, no /cron/master. A cobrança é liberada antes dos efeitos (encerrar o
 * adicional mensal, conferir pagamento em dobro, medir): se a função morreu no meio, ninguém mais volta nela, porque a
 * reentrega do Asaas para em "evento repetido" e a tela para de perguntar. Aqui o que ficou pela metade é refeito.
 *
 * Roda com a chave desligada: é dinheiro que já entrou. Sem pacote vendido, é uma consulta ao banco e mais nada.
 */

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { chaveDosEfeitos, retomarEfeitos } from './pacoteEfeitos';
import { lerChaves } from './pacoteEscada';
import { PACOTE_ID } from './pacoteRegras';
import { COLUNAS, type CobrancaProduto } from './produtoPix';

const DIA_MS = 86_400_000;
const JANELA_MS = 40 * DIA_MS;
/** Antes disso a própria liberação ainda pode estar terminando. */
const CARENCIA_MS = 10 * 60_000;
const MAX_POR_RODADA = 10;
/** Depois disso nenhuma cobrança nova começa. */
const TEMPO_MAX_MS = 45_000;
/** O filtro `in` vai na URL: lista longa demais é recusada. */
const LOTE_DE_CHAVES = 100;

export interface RodadaDoPacote { pendentes: number; refeitos: number; esgotados: number; erros: number }

async function semMarcador(ids: string[]): Promise<Set<string>> {
  const faltam = new Set<string>();
  for (let i = 0; i < ids.length; i += LOTE_DE_CHAVES) {
    const lote = ids.slice(i, i + LOTE_DE_CHAVES);
    const feitos = await lerChaves(lote.map(chaveDosEfeitos));
    for (const id of lote) if (!feitos.has(chaveDosEfeitos(id))) faltam.add(id);
  }
  return faltam;
}

/** Nunca lança. Só `pago`: compra devolvida não mexe mais em mensalidade. */
export async function refazerEfeitosDoPacote(): Promise<RodadaDoPacote> {
  const r: RodadaDoPacote = { pendentes: 0, refeitos: 0, esgotados: 0, erros: 0 };
  const inicio = Date.now();
  try {
    const { data, error } = await supabase.from('produto_cobrancas').select(COLUNAS).eq('produto', PACOTE_ID).eq('status', 'pago')
      .gt('liberado_em', new Date(inicio - JANELA_MS).toISOString()).order('liberado_em', { ascending: false }).limit(1000);
    if (error) throw new Error(`produto_cobrancas: ${error.message ?? 'erro'}`);
    const pagas = ((data ?? []) as unknown as CobrancaProduto[]).filter((c) => Date.parse(String(c.liberado_em)) < inicio - CARENCIA_MS);
    if (!pagas.length) return r;

    const faltam = await semMarcador(pagas.map((c) => c.id));
    const pendentes = pagas.filter((c) => faltam.has(c.id)).reverse(); // a que espera há mais tempo primeiro
    r.pendentes = pendentes.length;
    for (const c of pendentes.slice(0, MAX_POR_RODADA)) {
      if (Date.now() - inicio > TEMPO_MAX_MS) break;
      try {
        const vez = await retomarEfeitos(c);
        if (vez === 'refeito') r.refeitos++;
        if (vez === 'esgotou') r.esgotados++;
      } catch (err) {
        r.erros++;
        logger.error('pacote', `varredura: cobranca ${c.id}`, err);
      }
    }
  } catch (err) {
    r.erros++;
    logger.error('pacote', 'varredura dos efeitos do pacote', err);
  }
  return r;
}
