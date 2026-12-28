/** O upsell anual dentro dos webhooks da Stripe. Tudo aqui só age em assinatura que passou pelo upsell. */

import { supabase } from '../utils/supabase';
import { lerConta, registrarUpsell } from './upsellAnualRegistro';
import { PRODUTO_ANUAL, assinaturaDe, ehFaturaDaTroca, ehRenovacaoAnual, fezUpsell, resumoDoErro, avisarForaDaRegra, foraDaRegraSuspeita } from './upsellAnualRegras';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A assinatura da fatura, se ela passou pelo upsell. Leitura que falha vira null: a fatura segue como sempre seguiu. */
async function assinaturaDoUpsell(stripe: any, fatura: any): Promise<any | null> {
  const id = assinaturaDe(fatura);
  if (!id) return null;
  try {
    const sub = await stripe.subscriptions.retrieve(id);
    return fezUpsell(sub) ? sub : null;
  } catch (err) {
    console.error(`[upsell-anual] webhook: nao li a assinatura ${id} da fatura ${fatura.id}:`, resumoDoErro(err));
    return null;
  }
}

/**
 * `invoice.payment_succeeded` da troca: registra a venda se o aceite não registrou (função que morreu, banco fora, aba fechada).
 * false = cobrado e o ledger não gravou: o webhook responde 500 e a Stripe reenvia.
 */
export async function registrarUpsellDaFatura(stripe: any, fatura: any): Promise<boolean> {
  if (!ehFaturaDaTroca(fatura)) {
    // A assinatura só é lida para a fatura suspeita, e só para o aviso: a resposta ao webhook não muda.
    if (foraDaRegraSuspeita(fatura) && await assinaturaDoUpsell(stripe, fatura)) avisarForaDaRegra(fatura);
    return true;
  }
  const sub = await assinaturaDoUpsell(stripe, fatura);
  if (!sub) return true;
  try {
    const conta = await lerConta(sub.metadata.userId);
    if (!conta) {
      console.error(`[upsell-anual] COBRADO SEM REGISTRO (conta nao existe) assinatura=${sub.id} fatura=${fatura.id}`);
      return true;
    }
    const r = await registrarUpsell(stripe, { conta, sub: { ...sub, latest_invoice: fatura }, valorPrevisto: fatura.amount_paid / 100 });
    return r.ledger !== 'falhou';
  } catch (err) {
    console.error(`[upsell-anual] COBRADO SEM REGISTRO (webhook) assinatura=${sub.id} fatura=${fatura.id}:`, resumoDoErro(err));
    return false;
  }
}

/** Renovação do anual de quem fez o upsell: a linha da assinatura em `sales` é a da mensal, então produto e valor vêm da fatura. */
export async function renovacaoDoUpsell(stripe: any, fatura: any): Promise<{ produto: string; valor: number } | null> {
  if (!ehRenovacaoAnual(fatura) || !(await assinaturaDoUpsell(stripe, fatura))) return null;
  return { produto: PRODUTO_ANUAL, valor: fatura.amount_paid / 100 };
}

/** O Purchase desta venda já foi aceito pelo Meta? Na dúvida, não: a reentrega manda com o mesmo event_id e o Meta deduplica. */
export async function purchaseJaSaiu(saleId: string): Promise<boolean> {
  const { data } = await supabase.from('sales').select('meta_response_ok').eq('id', saleId).maybeSingle();
  return (data as { meta_response_ok?: boolean } | null)?.meta_response_ok === true;
}
