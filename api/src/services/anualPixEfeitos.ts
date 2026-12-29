/**
 * O que vem DEPOIS de o anual por Pix liberar o acesso: ferramentas, fim da mensalidade, linha em `sales`, aviso ao dono e UTMify.
 *
 * O dinheiro já entrou e o acesso já saiu: cada passo tem o próprio try, marca o que terminou em `anual_pix_passos:<cobranca>` e nunca
 * desfaz nada. O que falhou alerta o dono uma vez e é refeito na próxima consulta da tela ou no próximo evento do Asaas.
 * Sem Purchase no Meta: a linha de `sales` já nasce como `upsell` e `meta_response_ok = true`.
 */

import { supabase } from '../utils/supabase';
import { emSegundoPlano } from '../utils/waitUntil';
import { ANUAL_VALOR, FERRAMENTAS_DO_ANUAL } from './precoAnual';
import { ErroDeBanco, concederOuEstender } from './produtos/acessos';
import { lerConta, type ContaDoUpsell } from './upsellAnualRegistro';
import { encerrarAdicionaisInclusos } from './anualPixAdicionais';
import { avisarDonoUmaVez, comTrava, gravarPorCima, lerEstado, logDoAnualPix } from './anualPixEstado';
import { encerrarMensalidade, type FimDaMensalidade } from './anualPixMensalidade';
import { PRODUTO_VENDA_ANUAL_PIX, chavePassos, chaveTravaDosPassos, corteDoPagamento, idDaVenda, type CobrancaAnual } from './anualPixRegras';

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUNAS_DE_ORIGEM = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'attribution_session_id', 'fbc', 'fbp', 'origem', 'origem_detalhe',
] as const;

export interface PassosDoAnual {
  e2e?: boolean;
  /** A chave do Pix que liberou (a mesma do comprovante). Ausente: o pagamento veio sem código. */
  e2eChave?: string;
  /** Contrato mensal criado até aqui é "de antes do anual". Vem do dia do pagamento no Asaas; ausente: vale `pago_em`. */
  pagoAte?: string;
  adicional?: boolean;
  /** Adicionais cuja cobrança no cartão ainda não foi cancelada. */
  cartaoPendente?: string[];
  ferramentas?: boolean;
  /** `ok`: não sobrou contrato vivo. `encerrou`: algum contrato foi cancelado por causa do anual, nesta ou em outra tentativa. */
  mensalidade?: { ok: boolean; encerrou: boolean };
  venda?: boolean;
  /** Última vez que rodou e ainda faltou algo: a rotina começa pelo mais antigo. */
  tentadoEm?: string;
}

export interface DadosDoPagamento { pixTransaction?: string | null; dataPaga?: string | null }

export const lerPassos = async (cobrancaId: string): Promise<PassosDoAnual> => (await lerEstado<PassosDoAnual>(chavePassos(cobrancaId))) ?? {};

/** Só `true` quando havia mensalidade, ela foi cancelada e não sobrou nenhuma. */
export const mensalidadeEncerrada = (p: PassosDoAnual): boolean => p.mensalidade?.ok === true && p.mensalidade.encerrou === true;

export const passosTerminados = (p: PassosDoAnual): boolean => !!(p.e2e && p.adicional && p.ferramentas && p.mensalidade?.ok && p.venda);

/**
 * Guarda o código E2E do Pix para o comprovante deste mesmo pagamento não creditar um mês pelo WhatsApp, e o devolve para comparar com
 * comprovante de outro Pix. Evento sem a transação (e a nova tentativa, que não a tem): pergunta ao Asaas. null = o pagamento não tem código.
 */
async function reservarE2e(c: CobrancaAnual, userId: string, doEvento: string | null | undefined): Promise<string | null> {
  const { asaasFetch } = await import('./asaas/asaasClient');
  const transacao = doEvento || (await asaasFetch<{ pixTransaction?: string | null }>(`/payments/${c.asaas_payment_id}`))?.pixTransaction;
  if (!transacao) return null;
  const t = await asaasFetch<{ endToEndIdentifier?: string }>(`/pix/transactions/${encodeURIComponent(transacao)}`);
  const { chaveE2e, e2eJaUsado } = await import('./agents/whatsapp/pixComprovanteService');
  const chave = chaveE2e(t?.endToEndIdentifier, ANUAL_VALOR);
  await e2eJaUsado(chave, ANUAL_VALOR, userId);
  return chave;
}

async function estenderFerramentas(userId: string, ate: Date, orderId: string, produtos: string[]): Promise<void> {
  for (const produto of produtos) {
    const pedido = { userId, produto, ate, orderId, obs: 'incluso no plano anual' };
    try {
      await concederOuEstender(pedido);
    } catch (err) {
      // Chave repetida: outro caminho criou a linha no meio. Na segunda vez ela já existe e é só estendida.
      if ((err as { code?: string }).code !== '23505') throw err;
      await concederOuEstender(pedido);
    }
  }
}

/** A pessoa assinou no cartão com o QR do anual aberto: as duas cobranças seguiriam. Não cancelamos a Stripe sozinhos. */
async function virouCartao(email: string, desde: string): Promise<boolean> {
  const { data, error } = await supabase.from('sales').select('subscription_id, created_at, meta_skip_motivo').eq('email', email);
  if (error) throw new ErroDeBanco('sales', error);
  return ((data ?? []) as Array<{ subscription_id?: string | null; created_at?: string | null }>)
    .some((v) => !!v.subscription_id && Date.parse(String(v.created_at ?? '')) >= Date.parse(desde));
}

/** Grava a linha da venda. Só quem a CRIOU avisa e manda o pedido à UTMify. */
async function registrarVenda(c: CobrancaAnual, conta: ContaDoUpsell, alertas: string[]): Promise<void> {
  const id = idDaVenda(c.id);
  const { data: linhas, error: erroLeitura } = await supabase.from('sales').select('*').eq('email', conta.email);
  if (erroLeitura) logDoAnualPix('ler a venda anterior (segue sem UTM)', erroLeitura);
  // No JavaScript, e não com `.neq`: no Postgres ele descarta a linha com o motivo nulo, que é a venda normal.
  const anterior = ((linhas ?? []) as Array<Record<string, any>>)
    .filter((v) => v.meta_skip_motivo !== 'upsell' && v.checkout_session_id !== id)
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0];
  const origem: Record<string, any> = {};
  for (const coluna of COLUNAS_DE_ORIGEM) if (anterior?.[coluna]) origem[coluna] = anterior[coluna];
  if (!origem.origem) Object.assign(origem, { origem: 'direto', origem_detalhe: 'sem UTM' });
  const nome = conta.nome ?? anterior?.nome ?? null;
  const phone = String(anterior?.phone ?? conta.phone ?? '').replace(/\D/g, '') || null;
  const pagoEm = c.pago_em ?? new Date().toISOString();

  // meta_response_ok = true na MESMA gravação: a coluna nasce false, e o reenvio automático mandaria um Purchase.
  const { data, error } = await supabase.from('sales').upsert({
    ...origem,
    checkout_session_id: id, email: conta.email, nome, phone,
    plano: 'ilimitado', produto: PRODUTO_VENDA_ANUAL_PIX, valor: ANUAL_VALOR, status: 'paid',
    card_passed_at: pagoEm, updated_at: new Date().toISOString(),
    meta_response_ok: true, meta_skip_motivo: 'upsell',
  }, { onConflict: 'checkout_session_id', ignoreDuplicates: true }).select('id');
  if (error) throw new ErroDeBanco('sales', error);
  if (!data?.length) return;

  // O aviso curto vai também para o Diego: nenhum dado do cliente nos alertas.
  const aviso = import('./avisoVendaCurto')
    .then((m) => m.enviarAvisoVendaCurto({ tipo: 'nova', plano: 'VIP ANUAL', valor: ANUAL_VALOR, meio: 'pix', alertas }))
    .catch((err) => logDoAnualPix('aviso da venda (venda intacta)', err));
  if (!emSegundoPlano(aviso, 'anual-pix')) await aviso;

  // Mesma chave do cartão: sem confirmar que o painel da UTMify não tem pixel do Meta, este pedido poderia virar um Purchase.
  if (process.env.UPSELL_ANUAL_UTMIFY !== '1') return;
  const pedido = import('./utmifyOrders').then((m) => m.sendUtmifyOrder({
    orderId: id, status: 'paid', createdAt: pagoEm, approvedDate: pagoEm, email: conta.email, name: nome, phone,
    productId: 'ilimitado', productName: PRODUTO_VENDA_ANUAL_PIX, priceInReais: ANUAL_VALOR, paymentMethod: 'pix',
    utm_source: origem.utm_source ?? null, utm_medium: origem.utm_medium ?? null, utm_campaign: origem.utm_campaign ?? null,
    utm_content: origem.utm_content ?? null, utm_term: origem.utm_term ?? null,
  })).catch((err) => logDoAnualPix('utmify', err));
  if (!emSegundoPlano(pedido, 'utmify')) await pedido;
}

async function rodarPassos(c: CobrancaAnual, conta: ContaDoUpsell, ate: Date, o: DadosDoPagamento): Promise<void> {
  const passos = await lerPassos(c.id);
  if (passosTerminados(passos)) return;
  if (!passos.pagoAte && c.pago_em && o.dataPaga) {
    // Antes de qualquer passo: se esta execução morrer, a nova tentativa não tem mais a data do Asaas.
    passos.pagoAte = corteDoPagamento(o.dataPaga, c.pago_em);
    await gravarPorCima(chavePassos(c.id), passos).catch((err) => logDoAnualPix('gravar a data do pagamento', err));
  }
  const quem = `${conta.email}, cobrança ${c.asaas_payment_id}`;

  const passo = async (nome: 'e2e' | 'ferramentas' | 'venda', fn: () => Promise<void | 'falta'>, alerta: string): Promise<void> => {
    if (passos[nome]) return;
    try {
      if (await fn() === 'falta') return;
      passos[nome] = true;
      await gravarPorCima(chavePassos(c.id), passos);
    } catch (err) {
      logDoAnualPix(`PAGO E LIBERADO, passo ${nome} falhou, cobranca ${c.id}`, err);
      await avisarDonoUmaVez(c.id, nome, `⚠️ *Anual por Pix* (${quem})\n${alerta}`);
    }
  };

  // O adicional antes das ferramentas: ele acha a própria cobrança pela posse, que o passo seguinte reescreve.
  let presos: string[] = [];
  if (!passos.adicional) {
    const r = await encerrarAdicionaisInclusos(conta.userId, c.id, quem);
    presos = r.presos;
    if (presos.length) passos.cartaoPendente = presos;
    else delete passos.cartaoPendente;
    if (r.ok) {
      passos.adicional = true;
      await gravarPorCima(chavePassos(c.id), passos).catch((err) => logDoAnualPix('gravar os passos', err));
    }
  }
  await passo('ferramentas', async () => {
    await estenderFerramentas(conta.userId, ate, c.id, FERRAMENTAS_DO_ANUAL.filter((p) => !presos.includes(p)));
    // Quem ficou preso segue com o acesso do próprio adicional, que ainda é cobrado, até o cancelamento dar certo.
    return presos.length ? 'falta' : undefined;
  }, 'O acesso saiu, mas a Precificação e o Estoque NÃO foram liberados. Confira a conta.');

  if (!passos.mensalidade?.ok) {
    const r = await encerrarMensalidade(conta, passos.pagoAte ?? c.pago_em);
    await guardarFimDaMensalidade(c.id, passos, r);
    if (!r.ok) {
      await avisarDonoUmaVez(c.id, 'mensalidade', `⚠️ *Anual por Pix* (${quem})\nA mensalidade por Pix NÃO foi encerrada. Cancele no Asaas à mão: ${r.sobraram.join(', ')}.`);
    }
  }

  await passo('e2e', async () => {
    const chave = await reservarE2e(c, conta.userId, o.pixTransaction);
    if (chave) passos.e2eChave = chave;
  }, 'Não guardei o código deste Pix. Se o cliente mandar o comprovante, confira antes de liberar.');

  const alertas: string[] = [];
  if (passos.mensalidade?.encerrou) alertas.push('Cliente do Pix mensal: a mensalidade foi cancelada por causa do anual (não é para reativar)');
  if (!passos.mensalidade?.ok) alertas.push('A mensalidade por Pix NÃO foi encerrada: cancelar no Asaas');
  await passo('venda', () => registrarVenda(c, conta, alertas), 'PAGO SEM REGISTRO: a venda não entrou na lista de vendas.');

  try {
    if (await virouCartao(conta.email, c.criado_em)) {
      await avisarDonoUmaVez(c.id, 'cartao', `⚠️ *Anual por Pix* (${quem})\nEsta pessoa também assinou no cartão depois de gerar o Pix do anual. Não cancelei nada na Stripe: confira a cobrança dupla.`);
    }
  } catch (err) {
    logDoAnualPix('conferir se virou cartao', err);
  }

  if (passosTerminados(passos)) return;
  passos.tentadoEm = new Date().toISOString();
  await gravarPorCima(chavePassos(c.id), passos).catch((err) => logDoAnualPix('gravar os passos', err));
}

/** Junta o resultado ao que já estava gravado: `encerrou` acumula entre as tentativas. */
export async function guardarFimDaMensalidade(cobrancaId: string, passos: PassosDoAnual, r: FimDaMensalidade): Promise<void> {
  passos.mensalidade = { ok: r.ok, encerrou: r.encerrou || !!passos.mensalidade?.encerrou };
  try {
    await gravarPorCima(chavePassos(cobrancaId), passos);
  } catch (err) {
    logDoAnualPix('gravar o fim da mensalidade', err);
  }
}

/** Idempotente e uma execução por vez: quem chega junto sai, e o que faltar é refeito depois. Nunca lança. */
export async function aplicarEfeitos(c: CobrancaAnual, ate: Date, o: DadosDoPagamento = {}): Promise<void> {
  try {
    if (!c.user_id || passosTerminados(await lerPassos(c.id))) return;
    const conta = await lerConta(c.user_id);
    if (!conta) {
      await avisarDonoUmaVez(c.id, 'conta', `⚠️ *Anual por Pix pago* (cobrança ${c.asaas_payment_id})\nA conta está sem e-mail: liberei o acesso, mas não registrei a venda nem encerrei a mensalidade.`);
      await gravarPorCima(chavePassos(c.id), { ...(await lerPassos(c.id)), tentadoEm: new Date().toISOString() }); // vai para o fim da fila da rotina
      return;
    }
    await comTrava(chaveTravaDosPassos(c.id), () => rodarPassos(c, conta, ate, o));
  } catch (err) {
    logDoAnualPix(`PAGO E LIBERADO, efeitos falharam, cobranca ${c.id}`, err);
    await avisarDonoUmaVez(c.id, 'efeitos', `⚠️ *Anual por Pix* (cobrança ${c.asaas_payment_id})\nO acesso saiu, mas não terminei o resto (ferramentas, mensalidade e venda). Vou tentar de novo no próximo evento; confira a conta.`);
  }
}
