/**
 * O que a sincronização com a Stripe precisa saber sobre o upsell anual.
 *
 * O sync carimba `produto` e `valor` do plano atual em TODAS as linhas `sales` do e-mail. Depois de um upsell isso
 * escreveria "VIP ANUAL" e R$ 564 na mensal antiga e na linha do upsell (que guarda o que de fato foi pago).
 */

import { supabase } from '../utils/supabase';
import { lerPaginado } from '../utils/lerPaginado';
import { PRODUTO_UPSELL, fezUpsell, resumoDoErro } from './upsellAnualRegras';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Assinatura que passou pelo upsell, com os e-mails por onde a conta pode ser achada. */
export type AssinaturaDeUpsell = { sub: any; emails: string[] };

export function anotarUpsell(lista: AssinaturaDeUpsell[], sub: any, emails: string[]): void {
  if (fezUpsell(sub)) lista.push({ sub, emails });
}

const POR_VEZ = 5;

/** Registra a troca cobrada que não chegou ao ledger. Nunca lança: a falha de um fica para a próxima rodada. */
async function consertarPerdidos(stripe: any, comUpsell: AssinaturaDeUpsell[]): Promise<void> {
  if (!comUpsell.length) return;
  // Importado só quando há upsell: o sync não carrega o aviso de venda nem a UTMify à toa.
  const { consertarRegistro } = await import('./upsellAnualRegistro');
  for (let i = 0; i < comUpsell.length; i += POR_VEZ) {
    await Promise.all(comUpsell.slice(i, i + POR_VEZ).map(async ({ sub }) => {
      try { await consertarRegistro(stripe, sub); } catch (err) {
        console.error(`[upsell-anual] sync nao conferiu o registro da assinatura ${sub.id}:`, resumoDoErro(err));
      }
    }));
  }
}

/**
 * Conserta os registros perdidos e devolve "posso carimbar produto e valor neste e-mail?".
 * Se a lista não vier, ninguém é carimbado nesta rodada: o status segue, e o valor pago não se perde.
 */
export async function prepararCarimbo(stripe: any, comUpsell: AssinaturaDeUpsell[]): Promise<(email: string) => boolean> {
  await consertarPerdidos(stripe, comUpsell);
  try {
    const linhas = await lerPaginado<{ email: string | null }>('upsell no ledger', (de, ate) =>
      supabase.from('sales').select('email').eq('produto', PRODUTO_UPSELL).order('id', { ascending: true }).range(de, ate));
    const bloqueados = new Set([...linhas.map((l) => String(l.email ?? '')), ...comUpsell.flatMap((u) => u.emails)]
      .map((e) => e.trim().toLowerCase()));
    return (email) => !bloqueados.has(email.toLowerCase());
  } catch (err) {
    console.error('[upsell-anual] sync sem lista de upsell: nesta rodada só o status é gravado:', resumoDoErro(err));
    return () => false;
  }
}
