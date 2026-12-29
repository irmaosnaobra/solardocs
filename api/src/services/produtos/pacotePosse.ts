/**
 * Esta conta comprou o pacote de ferramentas? A posse É a cobrança paga: linha em `produto_cobrancas` com `liberado_em`
 * (revogar na mão = limpar `liberado_em`). Não vira linha em `entitlements` de propósito: lá ela poria a conta em
 * `comprouAlgumProduto`, que a tira dos bloqueios do layout.
 *
 * Ter a posse não basta para usar: quem chama confere a assinatura paga. Não importa `acessos` (seria um ciclo) e não olha a
 * chave de venda (compra paga é sempre honrada). Erro de leitura LANÇA.
 */

import { supabase } from '../../utils/supabase';
import { PACOTE_ID } from './pacoteRegras';

/** Desde quando a conta tem o pacote (a liberação mais antiga), ou null. */
export async function pacoteDesde(userId: string): Promise<string | null> {
  const { data, error } = await supabase.from('produto_cobrancas').select('liberado_em')
    .eq('user_id', userId).eq('produto', PACOTE_ID).not('liberado_em', 'is', null)
    .order('liberado_em', { ascending: true }).limit(1).maybeSingle();
  if (error) throw new Error(`produto_cobrancas: ${error.message ?? 'erro'}`);
  return (data as { liberado_em?: string | null } | null)?.liberado_em ?? null;
}

export async function temPacote(userId: string): Promise<boolean> {
  return (await pacoteDesde(userId)) !== null;
}
