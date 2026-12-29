/**
 * UPSELL DO PLANO ANUAL: o mensal no cartão troca para o anual em um clique, pagando só a diferença.
 *
 * A troca é NA MESMA assinatura (nunca checkout novo: seria segunda assinatura sob outro Customer). Como a Stripe não emite
 * `checkout.session.completed` aqui, o registro da venda, o aviso e as ferramentas são feitos em `upsellAnualRegistro.ts`.
 * `error_if_incomplete` faz a Stripe recusar o update inteiro quando o cartão não passa: nada muda.
 *
 * O cliente Stripe chega por parâmetro. O upsell NÃO dispara Purchase no Meta.
 */

import { createHash } from 'crypto';
import { supabase } from '../utils/supabase';
import { resolverPrecoAnual, precoAnualConhecido, ANUAL_LOOKUP_KEY, ANUAL_VALOR, ANUAL_EQUIV_MES, FERRAMENTAS_DO_ANUAL } from './precoAnual';
import { PRICE_TO_PLAN } from './stripeSyncService';
import { assinaturaSoDeAdicional, itemDoPlano } from './produtos/adicionaisStripe';
import { produtosDaLookup } from './produtos/adicionais';
import { ErroDeBanco } from './produtos/acessos';
import { registrarUpsell, consertarRegistro, lerConta, type ContaDoUpsell } from './upsellAnualRegistro';
import { upsellLigado, idDe, resumoDoErro } from './upsellAnualRegras';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Motivo =
  | 'desligado' | 'sem_assinatura_cartao' | 'ja_anual' | 'assinatura_irregular' | 'mais_de_uma_assinatura'
  | 'cancelamento_agendado' | 'adicional_incompativel' | 'sem_economia' | 'conta_nao_fecha' | 'indisponivel' | 'compra_em_processamento';

type ItemDaTroca = { id: string; price: string } | { id: string; deleted: true };
export type Elegibilidade =
  { ok: true; sub: any; troca: ItemDaTroca[]; valorMensal: number; economiaAno: number } | { ok: false; motivo: Motivo; sub?: any };

const VIVAS = new Set(['active', 'trialing', 'past_due', 'unpaid', 'paused']);
// Só arredondamento. A Stripe recusa proration_date junto com a âncora em 'now', então o aceite pede outra prévia antes de trocar.
const TOLERANCIA_CENTAVOS = 1;
const VALIDADE_DA_OFERTA_S = 30 * 60;
// Tempo em que se espera o webhook da compra. Depois disso a falta da linha não diz nada: cliente antigo pode não ter.
const COMPRA_RECENTE_S = 60 * 60;
// Gerado pela página a cada tentativa: entra na chave de idempotência, então recusa antiga não se repete depois de trocar o cartão.
const TENTATIVA_VALIDA = /^[A-Za-z0-9_-]{8,64}$/;

const MENSAGEM_CARTAO = 'Não consegui cobrar no seu cartão. Nada mudou: você continua no mensal.';
const MENSAGEM_INDISPONIVEL = 'O plano anual está indisponível agora. Tente de novo em instantes.';
const MENSAGEM_EM_ANDAMENTO = 'Sua troca está sendo processada. Aguarde um instante e atualize a página.';
const MENSAGEM_SEM_CONFIRMACAO = 'Não consegui confirmar a troca. Atualize a página antes de tentar de novo.';

/** Trava de lançamento: com UPSELL_ANUAL_SO_EMAILS preenchida, só esses e-mails passam. Vazia ou ausente: todos. */
function foraDoLancamento(email: string | undefined): boolean {
  const bruto = (process.env.UPSELL_ANUAL_SO_EMAILS || '').trim();
  if (!bruto) return false;
  return !email || !bruto.split(',').some((e) => e.trim().toLowerCase() === email);
}

/** A conta da Stripe é compartilhada com outros produtos: só price de plano do SolarDoc pode ser trocado. */
function ehPlanoSolarDoc(price: any, precoAnual: string): boolean {
  const id = String(price?.id ?? '');
  if (!id) return false;
  return !!PRICE_TO_PLAN[id] || id === precoAnual || id === precoAnualConhecido() || price?.lookup_key === ANUAL_LOOKUP_KEY;
}

/** Adicional que o anual já inclui: tudo o que ele libera está nas ferramentas do anual. */
function incluidoNoAnual(item: any): boolean {
  const produtos = produtosDaLookup(item?.price?.lookup_key);
  return !!produtos && produtos.every((p) => FERRAMENTAS_DO_ANUAL.includes(p));
}

/** Regra pura de quem pode trocar, e o que sai e entra na assinatura. */
export function avaliarElegibilidade(e: { desligado: boolean; assinaturas: any[]; precoAnual: string }): Elegibilidade {
  const nao = (motivo: Motivo): Elegibilidade => ({ ok: false, motivo });
  if (e.desligado) return nao('desligado');
  const vivas = e.assinaturas.filter((s) => VIVAS.has(s.status) && !assinaturaSoDeAdicional(s));
  const doSolarDoc = vivas.filter((s) => (s.items?.data ?? []).some((i: any) => ehPlanoSolarDoc(i.price, e.precoAnual)));
  if (!doSolarDoc.length) return nao('sem_assinatura_cartao');
  // Qualquer outra assinatura de plano viva no mesmo e-mail trava: nunca adivinhar qual cobrar.
  if (vivas.length > 1) return nao('mais_de_uma_assinatura');

  const sub = doSolarDoc[0];
  const itens: any[] = sub.items.data;
  const plano: any = itemDoPlano(itens.filter((i) => ehPlanoSolarDoc(i.price, e.precoAnual)));
  if (plano.price.recurring?.interval === 'year') return { ok: false, motivo: 'ja_anual', sub };
  if (sub.status !== 'active' || sub.pause_collection) return nao('assinatura_irregular');
  if (sub.cancel_at_period_end === true || sub.cancel_at) return nao('cancelamento_agendado');

  const outros = itens.filter((i) => i.id !== plano.id);
  if (!outros.every(incluidoNoAnual)) return nao('adicional_incompativel');
  // Quem paga pouco por mês (PRO, promoção antiga) não economiza nada indo para o anual.
  const mensalCentavos = (plano.price.unit_amount ?? 0) * (plano.quantity ?? 1);
  const economiaCentavos = mensalCentavos * 12 - ANUAL_VALOR * 100;
  if (economiaCentavos <= 0) return nao('sem_economia');
  if (!e.precoAnual) return nao('indisponivel');
  return {
    ok: true, sub, valorMensal: mensalCentavos / 100, economiaAno: economiaCentavos / 100,
    troca: [{ id: plano.id, price: e.precoAnual }, ...outros.map((i) => ({ id: i.id as string, deleted: true as const }))],
  };
}

const agoraEmSegundos = (): number => Math.floor(Date.now() / 1000);

/** O `prorataEm` que a página devolve vale só como validade da oferta: inteiro, não futuro, de até 30 min. */
function ofertaNaValidade(valor: unknown): boolean {
  const agora = agoraEmSegundos();
  return typeof valor === 'number' && Number.isInteger(valor) && valor <= agora && agora - valor <= VALIDADE_DA_OFERTA_S;
}

/**
 * A compra que criou a assinatura ainda não chegou ao ledger? Trocar antes disso faria o webhook atrasado ler o preço anual e
 * gravar a venda original (e o Purchase dela) com o valor errado. O checkout grava o id da assinatura na linha.
 */
async function compraEmProcessamento(sub: any): Promise<boolean> {
  if (typeof sub.created !== 'number' || agoraEmSegundos() - sub.created >= COMPRA_RECENTE_S) return false;
  const { data, error } = await supabase.from('sales').select('id').eq('subscription_id', sub.id).limit(1);
  if (error) throw new ErroDeBanco('sales', error);
  return !data?.length;
}

/** Todas as assinaturas dos Customers da conta: pelo e-mail na Stripe e pelos ids que o ledger conhece (Apple Pay, Link). */
async function assinaturasDaConta(stripe: any, email: string): Promise<any[]> {
  const clientes = await stripe.customers.list({ email, limit: 100 });
  // `.eq` e não `ilike` (customerIdsDaConta): no ilike o `_` do e-mail casa qualquer letra, e aqui se cobra dinheiro.
  const { data, error } = await supabase.from('sales').select('customer_id').eq('email', email).not('customer_id', 'is', null);
  if (error) throw new ErroDeBanco('sales', error);
  const ids = new Set<string>([
    ...(clientes.data ?? []).map((c: any) => c.id as string),
    ...((data ?? []) as Array<{ customer_id: string }>).map((v) => v.customer_id),
  ]);

  const subs = new Map<string, any>();
  for (const customer of ids) {
    try {
      const r = await stripe.subscriptions.list({ customer, status: 'all', limit: 100, expand: ['data.default_payment_method'] });
      for (const s of r.data ?? []) subs.set(s.id, s);
    } catch (err) {
      // Customer apagado/inexistente não cobra nada. Qualquer outra falha: sem a lista completa não dá para decidir.
      if ((err as { code?: string }).code !== 'resource_missing') throw err;
    }
  }
  return [...subs.values()];
}

export async function situacao(stripe: any, userId: string): Promise<{ conta: ContaDoUpsell | null; precoAnual: string; el: Elegibilidade }> {
  const conta = await lerConta(userId);
  // Antes de qualquer chamada à Stripe.
  if (foraDoLancamento(conta?.email)) return { conta, precoAnual: '', el: { ok: false, motivo: 'desligado' } };
  const assinaturas = conta ? await assinaturasDaConta(stripe, conta.email) : [];
  let precoAnual = '';
  if (assinaturas.length) {
    try { precoAnual = await resolverPrecoAnual(stripe); } catch (err) {
      console.error('[upsell-anual] price anual nao resolveu:', resumoDoErro(err));
    }
  }
  const el = avaliarElegibilidade({ desligado: false, assinaturas, precoAnual });
  if (el.ok && await compraEmProcessamento(el.sub)) return { conta, precoAnual, el: { ok: false, motivo: 'compra_em_processamento' } };
  return { conta, precoAnual, el };
}

const diaEmBrasilia = (d: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);

/** A página promete 12 meses a partir de hoje com o crédito abatido: extrato que não fecha (cupom, imposto, saldo) não aparece. */
function contaFecha(p: { valorAgora: number; credito: number }): boolean {
  const fecha = Math.abs(ANUAL_VALOR * 100 - Math.round(p.credito * 100) - Math.round(p.valorAgora * 100)) <= 1;
  if (!fecha) console.error(`[upsell-anual] CONTA_NAO_FECHA valorAnual=${ANUAL_VALOR} credito=${p.credito} valorAgora=${p.valorAgora}`);
  return fecha;
}

/** Quanto a troca cobra agora, segundo a própria Stripe. */
export async function previaDaTroca(stripe: any, sub: any, troca: ItemDaTroca[]): Promise<{ valorAgora: number; credito: number; renovaEm: string }> {
  const fatura = await stripe.invoices.createPreview({
    customer: idDe(sub.customer), subscription: sub.id,
    // billing_cycle_anchor 'now': o ano começa hoje. Sem isso a Stripe mantém a âncora e cobra um ano pela metade.
    subscription_details: { items: troca, proration_behavior: 'always_invoice', billing_cycle_anchor: 'now' },
  });
  const linhas: any[] = fatura.lines?.data ?? [];
  const credito = linhas.reduce((soma, l) => (l.amount < 0 ? soma - l.amount : soma), 0);
  const fim = Math.max(0, ...linhas.filter((l) => l.amount > 0).map((l) => Number(l.period?.end) || 0));
  const emUmAno = new Date();
  emUmAno.setFullYear(emUmAno.getFullYear() + 1);
  return {
    valorAgora: fatura.amount_due / 100,
    credito: credito / 100,
    renovaEm: diaEmBrasilia(fim ? new Date(fim * 1000) : emUmAno),
  };
}

/** Bandeira e final do cartão que será cobrado. Só informativo: falha vira null. */
async function cartaoDaAssinatura(stripe: any, sub: any): Promise<{ bandeira: string; final: string } | null> {
  try {
    let pm = sub.default_payment_method;
    if (!pm?.card) {
      const c = await stripe.customers.retrieve(idDe(sub.customer), { expand: ['invoice_settings.default_payment_method'] });
      pm = c?.invoice_settings?.default_payment_method;
    }
    return pm?.card ? { bandeira: pm.card.brand, final: pm.card.last4 } : null;
  } catch (err) {
    console.error('[upsell-anual] nao li o cartao:', resumoDoErro(err));
    return null;
  }
}

export type Oferta =
  | { elegivel: false; motivo: Motivo }
  | {
    elegivel: true; valorAgora: number; credito: number; valorAnual: number; equivMes: number; renovaEm: string;
    valorMensal: number; economiaAno: number; prorataEm: number;
    cartao: { bandeira: string; final: string } | null;
  };

export async function ofertaAnual(stripe: any, userId: string): Promise<Oferta> {
  if (!upsellLigado()) return { elegivel: false, motivo: 'desligado' };
  try {
    const { el } = await situacao(stripe, userId);
    if (!el.ok) return { elegivel: false, motivo: el.motivo };
    const prorataEm = agoraEmSegundos();
    const previa = await previaDaTroca(stripe, el.sub, el.troca);
    if (!contaFecha(previa)) return { elegivel: false, motivo: 'conta_nao_fecha' };
    return {
      elegivel: true, ...previa, valorAnual: ANUAL_VALOR, equivMes: ANUAL_EQUIV_MES,
      valorMensal: el.valorMensal, economiaAno: el.economiaAno, prorataEm,
      cartao: await cartaoDaAssinatura(stripe, el.sub),
    };
  } catch (err) {
    console.error('[upsell-anual] oferta falhou:', resumoDoErro(err));
    return { elegivel: false, motivo: 'indisponivel' };
  }
}

export type Resposta = { status: number; body: Record<string, unknown> };
const resposta = (status: number, body: Record<string, unknown>): Resposta => ({ status, body });
// Para tudo o que falha depois de a cobrança poder ter saído: nunca prometer que nada foi cobrado.
const semConfirmacao = (): Resposta => resposta(503, { error: 'nao_confirmado', message: MENSAGEM_SEM_CONFIRMACAO });

/** Já está anual. Se foi um upsell nosso que ficou sem registro (resposta perdida), registra agora. */
async function jaAnual(stripe: any, conta: ContaDoUpsell, sub: any): Promise<Resposta> {
  try {
    const valorPago = await consertarRegistro(stripe, sub, conta);
    return resposta(200, valorPago === null ? { ok: true, jaAnual: true } : { ok: true, valorPago });
  } catch (err) {
    console.error('[upsell-anual] conta ja anual e nao conferi o registro:', resumoDoErro(err));
    return semConfirmacao();
  }
}

export async function aceitarAnual(
  stripe: any, userId: string, valorVisto: unknown, tentativa: unknown, prorataEm: unknown,
): Promise<Resposta> {
  // Sem número válido a comparação com a prévia daria falso e cobraria um valor que ninguém viu.
  if (typeof valorVisto !== 'number' || !Number.isFinite(valorVisto) || valorVisto <= 0) {
    return resposta(400, { error: 'valor_invalido' });
  }
  if (typeof tentativa !== 'string' || !TENTATIVA_VALIDA.test(tentativa)) return resposta(400, { error: 'tentativa_invalida' });
  if (!upsellLigado()) return resposta(409, { error: 'nao_elegivel', motivo: 'desligado' });

  const indisponivel = () => resposta(503, { error: 'indisponivel', message: MENSAGEM_INDISPONIVEL });
  let dados: Awaited<ReturnType<typeof situacao>>;
  let previa: Awaited<ReturnType<typeof previaDaTroca>>;
  try {
    dados = await situacao(stripe, userId);
    const { el } = dados;
    if (!el.ok) {
      if (el.motivo === 'ja_anual' && dados.conta) return await jaAnual(stripe, dados.conta, el.sub);
      if (el.motivo === 'indisponivel') return indisponivel();
      return resposta(409, { error: 'nao_elegivel', motivo: el.motivo });
    }
    previa = await previaDaTroca(stripe, el.sub, el.troca);
  } catch (err) {
    console.error('[upsell-anual] nao consegui preparar a troca:', resumoDoErro(err));
    return indisponivel();
  }
  const { conta, el, precoAnual } = dados;
  if (!el.ok || !conta) return indisponivel();
  if (!contaFecha(previa)) return resposta(409, { error: 'nao_elegivel', motivo: 'conta_nao_fecha' });
  if (!ofertaNaValidade(prorataEm) || Math.abs(Math.round(previa.valorAgora * 100) - Math.round(valorVisto * 100)) > TOLERANCIA_CENTAVOS) {
    return resposta(409, { error: 'valor_mudou', ...previa, prorataEm: agoraEmSegundos() });
  }

  let atualizada: any;
  // Nada aqui muda com o relógio: o clique duplo repete o MESMO pedido e a Stripe cobra uma vez.
  const pedido = {
    items: el.troca,
    proration_behavior: 'always_invoice' as const,
    billing_cycle_anchor: 'now' as const,
    payment_behavior: 'error_if_incomplete',
    metadata: { userId, upsell: 'anual', upsell_anual_tentativa: tentativa },
    expand: ['latest_invoice'],
  };
  // A chave leva o resumo do pedido: a mesma chave nunca vai à Stripe com parâmetros diferentes.
  const resumo = createHash('sha256').update(JSON.stringify(pedido)).digest('hex').slice(0, 16);
  try {
    atualizada = await stripe.subscriptions.update(el.sub.id, pedido, { idempotencyKey: `upsell-anual:${el.sub.id}:${tentativa}:${resumo}` });
  } catch (err) {
    const e = err as { type?: string; code?: string; statusCode?: number };
    const emUso = e.type === 'StripeIdempotencyError' || e.code === 'idempotency_key_in_use' || e.statusCode === 409;
    const recusa = !emUso && e.type === 'StripeCardError';
    // Erro nosso ou de configuração, não do cartão. A mensagem da Stripe nunca vai para o log: ela traz id e e-mail.
    const pedidoInvalido = !emUso && e.type === 'StripeInvalidRequestError';
    if (pedidoInvalido) console.error(`[upsell-anual] PEDIDO_INVALIDO codigo=${e.code ?? 'sem_codigo'}`);
    else console.error(`[upsell-anual] update falhou assinatura=${el.sub.id} usuario=${userId}:`, resumoDoErro(err));
    // Outra aba (com outra tentativa) pode já ter trocado: não dá para dizer "nada mudou" sem olhar a assinatura.
    let agora: any = null;
    try { agora = await stripe.subscriptions.retrieve(el.sub.id, { expand: ['latest_invoice'] }); } catch (leitura) {
      console.error('[upsell-anual] nao reli a assinatura:', resumoDoErro(leitura));
    }
    const virouAnual = (agora?.items?.data ?? []).some((i: any) => i.price?.id === precoAnual);
    if (!agora && !emUso && !recusa && !pedidoInvalido) {
      console.error(`[upsell-anual] COBRADO_SEM_REGISTRO assinatura=${el.sub.id} (sem resposta e sem releitura: conferir a cobrança na Stripe)`);
    }
    if (virouAnual && (emUso || recusa || pedidoInvalido)) return jaAnual(stripe, conta, agora);
    if (emUso) return resposta(503, { error: 'em_andamento', message: MENSAGEM_EM_ANDAMENTO });
    // Só dá para dizer que nada mudou se a releitura confirmou que a assinatura segue no mensal (outra aba pode ter trocado).
    if (recusa && agora) return resposta(402, { error: 'cartao_recusado', message: MENSAGEM_CARTAO });
    if (pedidoInvalido && agora) return indisponivel();
    if (!virouAnual) return semConfirmacao();
    atualizada = agora;
  }

  const { valorPago } = await registrarUpsell(stripe, { conta, sub: atualizada, valorPrevisto: previa.valorAgora });
  return resposta(200, valorPago > 0 ? { ok: true, valorPago } : { ok: true, jaAnual: true });
}
