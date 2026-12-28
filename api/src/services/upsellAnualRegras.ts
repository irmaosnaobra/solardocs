/** Regras puras do upsell anual, sem banco nem Stripe: servem à rota, ao webhook, à sincronização e ao registro. */

/* eslint-disable @typescript-eslint/no-explicit-any */

export const PRODUTO_UPSELL = 'VIP ANUAL (upsell)';
/** O nome do plano nas renovações de quem fez o upsell (o mesmo de quem compra o anual no checkout). */
export const PRODUTO_ANUAL = 'VIP ANUAL';

/** Falha para o lado seguro: sem a variável o upsell não existe. Só vale para vender; venda já cobrada é registrada sempre. */
export const upsellLigado = (): boolean => (process.env.UPSELL_ANUAL_LIGADO || '').trim() === '1';

export const idDe = (v: any): string => (typeof v === 'string' ? v : v?.id ?? '');

/** A marca vai na MESMA chamada que troca o preço: se a troca falha, ela não fica. */
export const fezUpsell = (sub: any): boolean => !!sub?.metadata?.upsell_anual_tentativa;

/** A assinatura da fatura, venha como id, como objeto ou no formato novo da Stripe (`parent`). */
export const assinaturaDe = (fatura: any): string =>
  idDe(fatura?.subscription ?? fatura?.parent?.subscription_details?.subscription);

const TREZENTOS_DIAS_S = 300 * 86_400;

/** Cobra um ano inteiro? Separa a troca de um adicional somado à mesma assinatura no meio do mês (também `subscription_update`). */
export const cobraUmAno = (fatura: any): boolean => (fatura?.lines?.data ?? [])
  .some((l: any) => l.amount > 0 && Number(l.period?.end) - Number(l.period?.start) > TREZENTOS_DIAS_S);

const pagaDeUmAno = (fatura: any, motivo: string): boolean =>
  fatura?.billing_reason === motivo && fatura.amount_paid > 0 && (fatura.status ?? 'paid') === 'paid' && cobraUmAno(fatura);

export const ehFaturaDaTroca = (fatura: any): boolean => pagaDeUmAno(fatura, 'subscription_update');
export const ehRenovacaoAnual = (fatura: any): boolean => pagaDeUmAno(fatura, 'subscription_cycle');

/** Fatura paga que não é renovação nem compra nova e não casa a regra da troca: pode ser a Stripe mandando outro formato. */
export const foraDaRegraSuspeita = (fatura: any): boolean =>
  (fatura?.status ?? 'paid') === 'paid' && fatura?.amount_paid > 0
  && fatura.billing_reason !== 'subscription_cycle' && fatura.billing_reason !== 'subscription_create' && !ehFaturaDaTroca(fatura);

/** Só observabilidade, para assinatura que TEM a marca do upsell. Sem id, e-mail nem valor. */
export function avisarForaDaRegra(fatura: any): void {
  if (!foraDaRegraSuspeita(fatura)) return;
  const linhas: any[] = fatura.lines?.data ?? [];
  const dias = linhas.map((l) => Math.round((Number(l.period?.end) - Number(l.period?.start)) / 86_400) || 0);
  console.warn(`[upsell-anual] fatura paga fora da regra da troca billing_reason=${fatura.billing_reason ?? 'sem_motivo'} linhas=${linhas.length} maior_periodo_dias=${Math.max(0, ...dias)}`);
}

/** Para o log: só tipo e código. A mensagem da Stripe e a do banco podem trazer o e-mail do cliente. */
export function resumoDoErro(err: unknown): string {
  const e = (err ?? {}) as { type?: string; name?: string; code?: string };
  return `tipo=${e.type ?? e.name ?? 'erro'} codigo=${e.code ?? 'sem_codigo'}`;
}

/** Para onde a Stripe devolve quem pagou: o anual vai direto para o sistema, os outros passam pela oferta. */
export function urlDepoisDoCheckout(dashboardUrl: string, plano: string, ehAnual: boolean): string {
  return `${dashboardUrl}/${ehAnual ? 'documentos?welcome=1&' : 'oferta-anual?'}plan=${encodeURIComponent(plano)}`;
}

/**
 * O preço que a sessão do checkout vendeu, quando a assinatura dela já passou pelo upsell (o preço atual é o anual).
 * null = não passou: vale o preço da assinatura, como sempre.
 */
export function precoDaCompraOriginal(
  sub: any, session: any, planos: Record<string, { priceId: string; valor: number }>,
): string | null {
  if (!fezUpsell(sub)) return null;
  if (session.metadata?.plan === 'pro') return planos.pro!.priceId;
  // O VIP e o VIP PROMO gravam o mesmo plano na sessão: o que separa é o preço antes do desconto.
  const promo = session.amount_subtotal === planos.vip_promo!.valor * 100;
  return (promo ? planos.vip_promo! : planos.ilimitado!).priceId;
}
