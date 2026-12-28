/**
 * O que a sincronização com a Stripe precisa saber sobre o upsell anual.
 *
 * O sync carimba `produto` e `valor` do plano atual nas linhas `sales` do e-mail, o que depois de um upsell escreveria
 * "VIP ANUAL" e R$ 564 por cima do que de fato foi pago. Por isso o e-mail que já passou pelo upsell não é carimbado, e a
 * linha do upsell nunca é, nem quando nasce no meio da rodada: as linhas são lidas na hora e a gravação vai por id.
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

/**
 * As linhas deste e-mail que podem receber o produto e o valor do plano atual. Lidas na hora de gravar: a troca para o anual
 * pode acontecer no meio da rodada, e a linha do upsell guarda o que foi pago. null = não deu para ler.
 */
export async function linhasCarimbaveis(email: string): Promise<string[] | null> {
  const { data, error } = await supabase.from('sales').select('id, meta_skip_motivo').eq('email', email);
  if (error) {
    console.error('[upsell-anual] sync nao leu as linhas de venda (produto e valor nao gravados):', resumoDoErro(error));
    return null;
  }
  // Filtro em JS: `.neq()` descartaria as linhas com o motivo nulo, que são quase todas.
  return ((data ?? []) as Array<{ id: string; meta_skip_motivo?: string | null }>)
    .filter((l) => l.meta_skip_motivo !== 'upsell').map((l) => l.id);
}

/** Grava produto e valor só nas linhas escolhidas. Nunca lança: a falha vai para o log e a próxima rodada tenta de novo. */
export async function carimbarPlano(ids: string[], plano: Record<string, unknown>): Promise<void> {
  const falhou = (err: unknown) => console.error('[upsell-anual] sync nao gravou produto e valor:', resumoDoErro(err));
  await supabase.from('sales').update(plano).in('id', ids).then((r) => { if (r?.error) falhou(r.error); }, falhou);
}
