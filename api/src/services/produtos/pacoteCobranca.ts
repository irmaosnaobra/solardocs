/**
 * PACOTE DE FERRAMENTAS: as cobranças Pix pendentes da conta, usadas ao cobrar (./pacotePix) e ao recusar (./pacoteFluxo).
 */

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import {
  COLUNAS, JaTemProdutoError, REUSO_MIN_VALIDADE_MS, cancelarSubstituida, type CobrancaProduto,
} from './produtoPix';
import { degrauVivo, type EstadoDaEscada } from './pacoteEscada';
import { PACOTE_ID, grauDoValor, type Escada, type Grau } from './pacoteRegras';

const vence = (c: CobrancaProduto): number => Date.parse(String(c.expira_em ?? ''));
/** Dá tempo de pagar e tem o código completo. */
const inteira = (c: CobrancaProduto): boolean => vence(c) - Date.now() > REUSO_MIN_VALIDADE_MS && !!c.qr_payload && !!c.qr_imagem;
/** Do mais barato ao mais caro; no empate, o mais antigo. É a mesma ordem para duas chamadas ao mesmo tempo. */
const ordem = (a: CobrancaProduto, b: CobrancaProduto): number =>
  Number(a.valor) - Number(b.valor) || String(a.criado_em).localeCompare(String(b.criado_em)) || a.id.localeCompare(b.id);

/** As cobranças do pacote ainda pendentes, da mais nova para a mais velha. Erro de leitura lança: sem saber, não cobra. */
export async function pendentes(userId: string): Promise<CobrancaProduto[]> {
  const { data, error } = await supabase.from('produto_cobrancas').select(COLUNAS)
    .eq('user_id', userId).eq('produto', PACOTE_ID).eq('status', 'pendente').order('criado_em', { ascending: false });
  if (error) throw new Error(`produto_cobrancas: ${error.message ?? 'erro'}`);
  return (data ?? []) as unknown as CobrancaProduto[];
}

/**
 * O código vivo que pode voltar à tela. Só de degrau ainda aberto: down recusado ou fora da janela não volta, mesmo que o Pix
 * dele siga pagável no Asaas (o `up` é a prateleira, sempre aberto).
 */
export function reaproveitavel(lista: CobrancaProduto[], escada: Escada, degraus: EstadoDaEscada['degraus']): CobrancaProduto | undefined {
  const aberto = (c: CobrancaProduto): boolean => {
    const grau = grauDoValor(escada, Number(c.valor));
    return grau === 'up' || (grau !== null && degrauVivo(degraus[grau]));
  };
  return lista.filter((c) => inteira(c) && aberto(c)).sort(ordem)[0];
}

/**
 * Recusou o degrau: o Pix pendente dele sai do ar. Nunca lança (a recusa já está gravada). Se o DELETE falhar porque o código
 * acabou de ser pago, a compra é liberada; se falhar por outro motivo, a cobrança segue pendente e ainda libera se for paga.
 */
export async function cancelarPixDoDegrau(userId: string, escada: Escada, grau: Grau): Promise<void> {
  try {
    for (const c of await pendentes(userId)) {
      if (grauDoValor(escada, Number(c.valor)) === grau) await cancelarSubstituida(c, null);
    }
  } catch (err) {
    if (!(err instanceof JaTemProdutoError)) logger.warn('pacote', `recusa do ${grau}: nao tirei o Pix dele do ar`, err);
  }
}
