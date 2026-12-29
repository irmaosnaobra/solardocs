/**
 * Por onde o dinheiro do anual por Pix chega: o webhook do Asaas e o comprovante no WhatsApp. E o que fazer quando uma mensalidade
 * ainda cai depois do anual.
 *
 * R$ 564 nunca pode seguir para o trilho da mensalidade: lá ele viraria 1 mês (o Asaas acha o contrato pelo mesmo cliente).
 */

import { createHash } from 'crypto';
import { supabase } from '../utils/supabase';
import { sendHuman, type ZapiInstance } from './agents/zapiClient';
import { lerConta } from './upsellAnualRegistro';
import { guardarFimDaMensalidade, lerPassos } from './anualPixEfeitos';
import { avisarDonoUmaVez, cobrancasDaConta, contratosDaConta, gravarUmaVez, lerCobranca, lerEstado, logDoAnualPix, mudarStatus } from './anualPixEstado';
import { confirmarPagamentoAnual, manterAnual } from './anualPixLiberar';
import { encerrarMensalidade, nasceuDepois } from './anualPixMensalidade';
import { DIA_MS, anualPixLigado, chaveAte, chaveResposta, dataDoPagamento, ehRefDoAnual, lerRef, valorEhDoAnual, type CobrancaAnual } from './anualPixRegras';

export interface PagamentoDoEvento {
  id?: string; value?: number; externalReference?: string | null; pixTransaction?: string | null;
  clientPaymentDate?: string | null; paymentDate?: string | null; confirmedDate?: string | null;
}
type Tratado = { tratado: boolean; motivo: string };

const EVENTOS_DE_PAGAMENTO = new Set(['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED', 'PAYMENT_RECEIVED_IN_CASH']);
const EVENTOS_DE_DEVOLUCAO = new Set([
  'PAYMENT_REFUNDED', 'PAYMENT_PARTIALLY_REFUNDED', 'PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_CHARGEBACK_DISPUTE',
]);

async function marcarDevolucao(evento: string, c: CobrancaAnual): Promise<Tratado> {
  const parcial = evento === 'PAYMENT_PARTIALLY_REFUNDED';
  if (!parcial) await mudarStatus(c.id, ['pendente', 'pago', 'expirado', 'cancelado'], { status: 'reembolsado' });
  await avisarDonoUmaVez(c.id, parcial ? 'devolucao_parcial' : 'devolucao',
    `↩️ *Anual por Pix ${parcial ? 'devolvido em parte' : 'devolvido ou contestado'}*\nPagamento ${c.asaas_payment_id} (${evento}). O acesso NÃO foi tirado: decida se tira. A mensalidade antiga não volta sozinha.`);
  return { tratado: true, motivo: 'anual por Pix: devolução' };
}

/**
 * Evento de pagamento do Asaas. null = não é do anual por Pix, segue o trilho de hoje. A chave UPSELL_ANUAL_PIX_LIGADO não é olhada aqui:
 * quem já tem o código e paga recebe. Erro de banco LANÇA (o Asaas reenvia).
 */
export async function tratarWebhookAnualPix(evento: string, payment: PagamentoDoEvento | null | undefined): Promise<Tratado | null> {
  const paymentId = String(payment?.id ?? '');
  const comRef = ehRefDoAnual(payment?.externalReference);
  if (!comRef && !valorEhDoAnual(payment?.value)) return null;

  const ref = comRef ? lerRef(payment?.externalReference) : null;
  const c = comRef
    ? (ref ? await lerCobranca('id', ref.cobrancaId) : null)
    : (paymentId ? await lerCobranca('asaas_payment_id', paymentId) : null);
  if (!comRef && !c) return null;

  const temDinheiro = EVENTOS_DE_PAGAMENTO.has(evento) || EVENTOS_DE_DEVOLUCAO.has(evento);
  if (!c || !paymentId || c.asaas_payment_id !== paymentId || (ref && c.user_id !== ref.userId)) {
    // O PAYMENT_CREATED chega antes de a linha ser gravada: só avisa quando há dinheiro no evento.
    if (temDinheiro) {
      await avisarDonoUmaVez(paymentId || 'sem_id', 'ref', `🚨 *Anual por Pix sem dono certo*\nPagamento ${paymentId || 'sem id'} (${evento}, R$ ${Number(payment?.value ?? 0)}). A referência não bate com nenhuma cobrança do banco. NÃO liberei nada. Confira no Asaas.`);
    }
    return { tratado: true, motivo: 'anual por Pix: referência não confere' };
  }

  if (EVENTOS_DE_PAGAMENTO.has(evento)) {
    const r = await confirmarPagamentoAnual({
      cobrancaId: c.id, paymentId, valor: payment?.value, pagoEm: new Date().toISOString(), pixTransaction: payment?.pixTransaction, dataPaga: dataDoPagamento(payment), origem: 'webhook',
    });
    return { tratado: true, motivo: `anual por Pix: ${r.resultado}` };
  }
  if (EVENTOS_DE_DEVOLUCAO.has(evento)) return marcarDevolucao(evento, c);
  if (evento === 'PAYMENT_OVERDUE') await mudarStatus(c.id, ['pendente'], { status: 'expirado' });
  if (evento === 'PAYMENT_DELETED') await mudarStatus(c.id, ['pendente', 'expirado'], { status: 'cancelado' });
  return { tratado: true, motivo: `anual por Pix: ${evento}` };
}

// Textos do redator (28/12). O segundo também sai para conta sem cobrança do anual: por isso não promete liberação automática.
const TEXTO_CONFIRMADO = 'Recebi seu comprovante do plano anual. O banco já confirmou o pagamento e o seu acesso está liberado por 12 meses.';
const TEXTO_CONFERINDO = 'Recebi seu comprovante do plano anual, mas ainda não tenho a confirmação do banco sobre esse pagamento. Já avisei a equipe para conferir.';

/** `semCodigo`: o anual já estava liberado e este comprovante não traz código para dizer se é o mesmo Pix ou outro. */
async function comprovantePago(cobrancas: CobrancaAnual[], e2eKey: string | null): Promise<{ pago: boolean; tem: boolean; semCodigo: boolean }> {
  const desde = Date.now() - 30 * DIA_MS;
  const recentes = cobrancas.filter((c) => Date.parse(String(c.criado_em ?? '')) >= desde);
  const { confirmarSePaga } = await import('./anualPixCobranca');
  let pago = false;
  let semCodigo = false;
  for (const c of recentes) {
    if (c.status === 'reembolsado') continue;
    if (c.liberado_em) {
      await manterAnual(c);
      // Outro Pix de R$ 564, com código diferente do que liberou: pode ter pago duas vezes, por fora. Sem o código guardado não dá para
      // dizer que é outro: vale como o que liberou.
      const { e2eChave } = await lerPassos(c.id);
      if (e2eKey && e2eChave && e2eChave !== e2eKey) continue;
      if (e2eChave && !e2eKey) semCodigo = true;
      pago = true;
      continue;
    }
    try {
      const r = await confirmarSePaga(c, 'comprovante');
      if (r?.ate) pago = true;
    } catch (err) {
      logDoAnualPix(`conferir o comprovante na cobranca ${c.id}`, err);
    }
  }
  return { pago, tem: recentes.length > 0, semCodigo };
}

/** Uma resposta por comprovante e por estado: a foto reenviada não gera outra bolha, mas quem ouviu "conferindo" ainda pode ouvir "confirmado". */
async function responderUmaVez(chave: string, a: { cleanPhone: string; originInstance: ZapiInstance }, texto: string): Promise<void> {
  try {
    if (!(await gravarUmaVez(chave, { em: new Date().toISOString() }))) return;
  } catch (err) {
    // Sem a marca a resposta ainda sai: quem pagou não fica no vácuo.
    logDoAnualPix('marca da resposta ao comprovante', err);
  }
  try {
    await sendHuman(a.cleanPhone, [texto], a.originInstance, { maxBolhas: 1 });
  } catch (err) {
    logDoAnualPix('responder o comprovante', err);
    await supabase.from('system_state').delete().eq('key', chave);
  }
}

/**
 * Comprovante de R$ 564 no WhatsApp. null = o valor não é o do anual, e tudo segue como sempre foi. Com esse valor a imagem nunca libera
 * nem credita mês sozinha: só o Asaas confirma. Com a chave desligada e nenhuma cobrança do anual na conta (ou sem conseguir ler),
 * também devolve null: aí R$ 564 é um Pix qualquer. Nunca lança; com a chave ligada e o banco fora, não credita e avisa.
 */
export async function interceptarComprovanteAnual(a: {
  user: { id: string; email: string }; valor: number; e2eKey: string | null; dedupKey: string; cleanPhone: string; originInstance: ZapiInstance;
}): Promise<{ tratado: true } | null> {
  if (!valorEhDoAnual(a.valor)) return null;
  let r = { pago: false, tem: false, semCodigo: false };
  let cobrancas: CobrancaAnual[] = [];
  try {
    cobrancas = await cobrancasDaConta(a.user.id);
  } catch (err) {
    logDoAnualPix('ler as cobranças do anual', err);
  }
  if (!cobrancas.length && !anualPixLigado()) return null;
  try {
    r = await comprovantePago(cobrancas, a.e2eKey);
  } catch (err) {
    logDoAnualPix('conferir o comprovante', err);
  }
  // Sem código legível, a identidade é a do próprio comprovante (telefone, valor e data impressa). Em resumo: a chave aparece em log.
  const id = a.e2eKey ?? createHash('sha256').update(a.dedupKey).digest('hex').slice(0, 24);
  const comprovante = `${r.pago ? 'confirmado' : 'conferindo'}:${id}`;
  if (!r.pago) {
    const situacaoDaConta = r.tem
      ? 'A conta tem cobrança do anual, mas o Asaas não confirma este pagamento (ou não respondeu, ou é outro Pix).'
      : 'A conta não tem cobrança do anual: pode ser outro e-mail ou um Pix feito à mão.';
    await avisarDonoUmaVez(a.user.id, `comprovante:${comprovante}`,
      `⚠️ *Comprovante de R$ 564*\n${a.user.email} (${a.cleanPhone})\n${situacaoDaConta} NÃO creditei nada. Confira se o dinheiro entrou.`);
    // Este comprovante já ouviu "confirmado": uma falha de agora não desdiz isso. Sem conseguir ler a marca, responde.
    const jaConfirmado = await lerEstado(chaveResposta(a.user.id, `confirmado:${id}`)).catch((err) => { logDoAnualPix('ler a resposta anterior', err); return null; });
    if (jaConfirmado) return { tratado: true };
  } else if (r.semCodigo) {
    await avisarDonoUmaVez(a.user.id, `comprovante:sem_codigo:${id}`,
      `⚠️ *Comprovante de R$ 564 sem código legível*\n${a.user.email} (${a.cleanPhone})\nA conta já tem o anual pago e liberado. Pode ser a mesma foto de novo ou um SEGUNDO Pix. Confira no Asaas e no extrato se entraram dois. NÃO somei nada.`);
  }
  await responderUmaVez(chaveResposta(a.user.id, comprovante), a, r.pago ? TEXTO_CONFIRMADO : TEXTO_CONFERINDO);
  return { tratado: true };
}

/**
 * Uma mensalidade por Pix acabou de ser creditada. Se a conta tem o anual por Pix pago ANTES dela, encerra a mensalidade de novo (o crédito
 * reativa o contrato no nosso banco), confere o prazo do anual e avisa o dono, uma vez por pagamento. Conta sem anual, ou com o anual já
 * vencido: não faz nada. Contrato assinado DEPOIS do anual: não cancela, só avisa.
 * Nunca lança: a mensalidade já foi creditada e o webhook não pode cair por causa disto.
 */
export async function depoisDaMensalidade(
  payment: { id?: string; value?: number } | null | undefined, contrato: { contract_id: string; user_id: string | null; email: string },
): Promise<void> {
  try {
    if (!payment?.id) return;
    let userId = contrato.user_id;
    if (!userId) {
      const { data, error } = await supabase.from('users').select('id').eq('email', contrato.email).maybeSingle();
      if (error) throw error;
      userId = (data as { id?: string } | null)?.id ?? null;
    }
    if (!userId) return;
    const anual = (await cobrancasDaConta(userId)).find((c) => c.status === 'pago' && !!c.liberado_em);
    if (!anual) return;
    const conta = await lerConta(userId);
    if (!conta) return;
    // Acabou o ano: a mensalidade é a cobrança certa de novo.
    if (Date.parse(String((await lerEstado<{ ate?: string }>(chaveAte(anual.id)))?.ate ?? '')) < Date.now()) return;

    // CONFIRMED e RECEIVED são dois eventos do mesmo pagamento: o segundo de uma mensalidade antiga pode chegar depois do anual.
    const atual = (await contratosDaConta(userId, conta.email)).find((c) => c.contract_id === contrato.contract_id);
    if (atual?.ultimo_pagamento_id === payment.id
      && Date.parse(String(atual.ultimo_pagamento_em ?? '')) < Date.parse(String(anual.pago_em ?? ''))) return;

    const passos = await lerPassos(anual.id);
    const pagoAte = passos.pagoAte ?? anual.pago_em;
    if (atual && nasceuDepois(atual, pagoAte)) {
      await avisarDonoUmaVez(anual.id, `mensal_nova:${contrato.contract_id}`,
        `⚠️ *Mensalidade por Pix assinada DEPOIS do anual*\n${conta.email}\nContrato ${contrato.contract_id}, pagamento ${payment.id}. A conta tem o anual em dia. Não cancelei: confirme com o cliente se ele quer as duas cobranças.`);
      return;
    }

    const fim = await encerrarMensalidade(conta, pagoAte);
    await guardarFimDaMensalidade(anual.id, passos, fim);
    await manterAnual(anual);
    await avisarDonoUmaVez(anual.id, `mensal:${payment.id}`,
      `⚠️ *Mensalidade por Pix caiu depois do anual*\n${conta.email}\nR$ ${Number(payment.value ?? 0).toFixed(2)}, pagamento ${payment.id} (contrato ${contrato.contract_id}). O cliente ganhou mais 1 mês. Confira e devolva se for o caso.\n${fim.ok ? 'A mensalidade está encerrada.' : `A mensalidade NÃO foi encerrada, cancele no Asaas à mão: ${fim.sobraram.join(', ')}.`}`);
  } catch (err) {
    logDoAnualPix('mensalidade depois do anual', err);
  }
}
