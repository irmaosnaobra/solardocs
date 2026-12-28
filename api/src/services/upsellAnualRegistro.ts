/**
 * O que acontece DEPOIS de o upsell anual ser cobrado: users, ferramentas, ledger `sales`, aviso ao dono e UTMify.
 *
 * A mesma fatura chega por três caminhos, em qualquer ordem e ao mesmo tempo: o aceite, o webhook e a sincronização. O que
 * decide é o banco: só quem INSERIU a linha manda o aviso e o pedido à UTMify. O resto pode repetir sem efeito.
 * O dinheiro já saiu: cada passo tem o próprio try, a falha é logada com `COBRADO SEM REGISTRO` e não derruba os outros.
 * Sem Purchase no Meta.
 */

import { supabase } from '../utils/supabase';
import { emSegundoPlano } from '../utils/waitUntil';
import { FERRAMENTAS_DO_ANUAL } from './precoAnual';
import { concederAcesso, ErroDeBanco } from './produtos/acessos';
import { avisarVendaAoDono } from './vendaAviso';
import { sendUtmifyOrder } from './utmifyOrders';
import { PRODUTO_UPSELL, ehFaturaDaTroca, fezUpsell, idDe, resumoDoErro, avisarForaDaRegra } from './upsellAnualRegras';
import type { OrigemVenda } from './salesLedger';

/* eslint-disable @typescript-eslint/no-explicit-any */

const OBS_DO_ANUAL = 'incluso no plano anual';
// O mesmo que o webhook grava em `users` quando o anual é comprado pelo checkout.
const USERS_DO_ANUAL = { plano: 'ilimitado', limite_documentos: 999999, documentos_usados: 0 };
const VIVAS = ['active', 'trialing', 'past_due'];
const COLUNAS_DE_ORIGEM = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'attribution_session_id', 'fbc', 'fbp', 'origem', 'origem_detalhe',
] as const;

export type ContaDoUpsell = { userId: string; email: string; nome: string | null; phone: string | null };
/** `falhou` = o banco não gravou: outro caminho (webhook, sincronização) registra depois, com o aviso. */
export type Registro = { valorPago: number; ledger: 'criou' | 'existia' | 'falhou' | 'sem_venda' };

export async function lerConta(userId: string): Promise<ContaDoUpsell | null> {
  const { data, error } = await supabase.from('users').select('email, nome, whatsapp').eq('id', userId).maybeSingle();
  if (error) throw new ErroDeBanco('users', error);
  const u = data as { email?: string | null; nome?: string | null; whatsapp?: string | null } | null;
  if (!u?.email) return null;
  return { userId, email: u.email.toLowerCase().trim(), nome: u.nome ?? null, phone: u.whatsapp ?? null };
}

async function vendaMaisRecente(email: string, faturaId: string): Promise<Record<string, any> | null> {
  const { data, error } = await supabase.from('sales').select('*')
    .eq('email', email).neq('checkout_session_id', faturaId)
    .order('created_at', { ascending: false }).limit(1);
  if (error) throw new ErroDeBanco('sales', error);
  return (data?.[0] as Record<string, any> | undefined) ?? null;
}

async function concederFerramenta(userId: string, produto: string, orderId: string): Promise<void> {
  try {
    if (await concederAcesso({ userId, produto, origem: 'compra', orderId, obs: OBS_DO_ANUAL, lancarErro: true })) return;
  } catch (err) {
    // Chave repetida: outro caminho acabou de conceder a mesma ferramenta.
    if ((err as { code?: string }).code !== '23505') throw err;
  }
  // Já existia: quem vinha do adicional mensal tem a posse COM data, que venceria depois de o item sair da assinatura.
  const { error } = await supabase.from('entitlements')
    .update({ expira_em: null, origem: 'compra', order_id: orderId, obs: OBS_DO_ANUAL })
    .eq('user_id', userId).eq('produto', produto).not('expira_em', 'is', null);
  if (error) throw new ErroDeBanco('entitlements', error);
}

/** Idempotente por fatura. `sub.latest_invoice` é a fatura a registrar (id ou objeto). Nunca lança. */
export async function registrarUpsell(
  stripe: any, o: { conta: ContaDoUpsell; sub: any; valorPrevisto: number },
): Promise<Registro> {
  const { conta, sub } = o;
  let fatura: any = sub.latest_invoice;
  if (typeof fatura === 'string') {
    try { fatura = await stripe.invoices.retrieve(fatura); } catch (err) {
      console.error('[upsell-anual] nao li a fatura:', resumoDoErro(err));
      fatura = null;
    }
  }
  const faturaId: string = fatura?.id ?? '';
  const valor: number = typeof fatura?.amount_paid === 'number' ? fatura.amount_paid / 100 : o.valorPrevisto;
  const pagoEm = new Date(fatura?.status_transitions?.paid_at ? fatura.status_transitions.paid_at * 1000 : Date.now()).toISOString();

  const falhou = (passo: string, err: unknown) => console.error(
    `[upsell-anual] COBRADO SEM REGISTRO (${passo}) assinatura=${sub.id} fatura=${faturaId || 'desconhecida'} usuario=${conta.userId}:`,
    resumoDoErro(err),
  );

  // Conserto tardio de assinatura que já acabou: registra a venda, mas não devolve o plano.
  if (VIVAS.includes(sub.status)) {
    try {
      const { error } = await supabase.from('users').update(USERS_DO_ANUAL).eq('id', conta.userId);
      if (error) throw new ErroDeBanco('users', error);
    } catch (err) {
      falhou('users', err);
    }
  }
  for (const produto of FERRAMENTAS_DO_ANUAL) {
    try { await concederFerramenta(conta.userId, produto, faturaId || sub.id); } catch (err) { falhou(`ferramenta ${produto}`, err); }
  }

  // Fatura zerada: segunda troca quase simultânea, que só reiniciou o ciclo de quem acabou de pagar. Não é venda.
  if (valor <= 0) return { valorPago: 0, ledger: 'sem_venda' };

  let anterior: Record<string, any> | null = null;
  try {
    anterior = await vendaMaisRecente(conta.email, faturaId);
  } catch (err) {
    console.error('[upsell-anual] nao li a venda anterior (segue sem UTM):', resumoDoErro(err));
  }
  const origem: Record<string, any> = {};
  for (const coluna of COLUNAS_DE_ORIGEM) if (anterior?.[coluna]) origem[coluna] = anterior[coluna];
  if (!origem.origem) Object.assign(origem, { origem: 'direto', origem_detalhe: 'sem UTM' });
  const nome = conta.nome ?? anterior?.nome ?? null;
  const phone = String(anterior?.phone ?? conta.phone ?? '').replace(/\D/g, '') || null;

  let saleId: string;
  try {
    if (!faturaId) throw new Error('sem id da fatura');
    // Sem subscription_id de propósito: o invoice.payment_succeeded pega a linha mais recente da assinatura e reenvia à
    // UTMify com orderId = assinatura; com esta linha ele sobrescreveria o pedido original com o valor do upsell.
    // meta_response_ok = true na MESMA gravação: a coluna nasce false, e o re-drive mandaria um Purchase.
    // ignoreDuplicates: o banco só devolve a linha para quem a criou, mesmo com dois caminhos ao mesmo tempo.
    const { data, error } = await supabase.from('sales').upsert({
      ...origem,
      checkout_session_id: faturaId,
      customer_id: idDe(sub.customer) || null,
      email: conta.email, nome, phone,
      plano: 'ilimitado', produto: PRODUTO_UPSELL, valor, status: 'paid',
      card_passed_at: pagoEm, updated_at: new Date().toISOString(),
      meta_response_ok: true, meta_skip_motivo: 'upsell',
    }, { onConflict: 'checkout_session_id', ignoreDuplicates: true }).select('id');
    if (error) throw new ErroDeBanco('sales', error);
    if (!data?.length) return { valorPago: valor, ledger: 'existia' };
    saleId = (data[0] as { id: string }).id;
  } catch (err) {
    falhou('ledger', err);
    return { valorPago: valor, ledger: 'falhou' };
  }

  const utm = {
    utm_source: origem.utm_source ?? null, utm_medium: origem.utm_medium ?? null, utm_campaign: origem.utm_campaign ?? null,
    utm_content: origem.utm_content ?? null, utm_term: origem.utm_term ?? null,
  };

  // Nunca se espera pelo aviso (leva de 12 a 20 s).
  const aviso = avisarVendaAoDono(saleId, {
    produto: PRODUTO_UPSELL, valor, cobrado: valor, cobrouAgora: true, email: conta.email, nome, phone, vendaEm: pagoEm,
    utmSource: utm.utm_source, utmMedium: utm.utm_medium, utmCampaign: utm.utm_campaign, utmContent: utm.utm_content,
    origem: origem.origem as OrigemVenda, origemDetalhe: origem.origem_detalhe ?? null,
  }).catch((err) => console.error('[upsell-anual] aviso do dono falhou (venda intacta):', resumoDoErro(err)));
  emSegundoPlano(aviso, 'venda-aviso');

  // Desligada por padrão: sem confirmar que o painel da UTMify não tem pixel do Meta, este pedido poderia virar um 2º Purchase.
  if (process.env.UPSELL_ANUAL_UTMIFY === '1') {
    // Pedido próprio na UTMify (orderId = fatura): soma a receita na mesma campanha sem tocar no pedido original.
    const pedido = sendUtmifyOrder({
      orderId: faturaId, status: 'paid', createdAt: pagoEm, approvedDate: pagoEm, email: conta.email, name: nome, phone,
      productId: 'ilimitado', productName: PRODUTO_UPSELL, priceInReais: valor, ...utm,
    }).catch((err) => console.error('[upsell-anual] utmify falhou:', resumoDoErro(err)));
    if (!emSegundoPlano(pedido, 'utmify')) await pedido;
  }

  return { valorPago: valor, ledger: 'criou' };
}

/**
 * Registra as trocas cobradas desta assinatura que não têm linha em `sales`. Olha todas as faturas pagas, não só a última:
 * uma segunda aba gera uma fatura zerada depois da que cobrou. Devolve o valor registrado; null = nada a consertar.
 * Lança se não der para ler as faturas, a conta ou o ledger (quem chama tenta de novo).
 */
export async function consertarRegistro(stripe: any, sub: any, contaLida?: ContaDoUpsell): Promise<number | null> {
  // Sem a marca é anual comprado direto no checkout ou trocado pelo suporte: não é nosso para registrar.
  if (!fezUpsell(sub)) return null;
  const { data: pagas } = await stripe.invoices.list({ subscription: sub.id, status: 'paid', limit: 100 });
  const trocas: any[] = (pagas ?? []).filter(ehFaturaDaTroca);
  if (!trocas.length) {
    // Só avisa quando nada foi reconhecido: com a troca achada, um adicional no meio do mês repetiria o aviso a cada hora.
    for (const fatura of pagas ?? []) avisarForaDaRegra(fatura);
    return null;
  }
  const { data, error } = await supabase.from('sales').select('checkout_session_id').in('checkout_session_id', trocas.map((f) => f.id));
  if (error) throw new ErroDeBanco('sales', error);
  const registradas = new Set(((data ?? []) as Array<{ checkout_session_id: string }>).map((v) => v.checkout_session_id));

  let consertado: number | null = null;
  for (const fatura of trocas.filter((f) => !registradas.has(f.id))) {
    const conta = contaLida ?? await lerConta(sub.metadata.userId);
    if (!conta) { console.error(`[upsell-anual] COBRADO SEM REGISTRO (conta nao existe) assinatura=${sub.id} fatura=${fatura.id}`); return null; }
    const r = await registrarUpsell(stripe, { conta, sub: { ...sub, latest_invoice: fatura }, valorPrevisto: fatura.amount_paid / 100 });
    if (r.ledger !== 'existia') consertado = r.valorPago;
  }
  return consertado;
}
