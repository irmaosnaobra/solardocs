/**
 * A cobrança Pix de R$ 564: criar e consultar. O valor sai sempre de `precoAnual.ts`; o que vier no corpo do pedido é ignorado.
 *
 * Regra que manda em tudo: nunca dois códigos pagáveis ao mesmo tempo. Um POST por vez por conta, o código válido é devolvido de novo, e
 * o antigo só dá lugar a outro depois de o Asaas confirmar que não foi pago e apagá-lo. Na dúvida, 503 e nenhum código novo.
 */

import { randomUUID } from 'crypto';
import { supabase } from '../utils/supabase';
import { documentoSoDigitos } from '../utils/documento';
import { asaasFetch, asaasHabilitado, AsaasError } from './asaas/asaasClient';
import { garantirClienteAsaas } from './asaas/pixRecorrenteService';
import { ANUAL_VALOR } from './precoAnual';
import { ErroDeBanco } from './produtos/acessos';
import { lerPassos, mensalidadeEncerrada } from './anualPixEfeitos';
import { cobrancasDaConta, comTrava, lerCobranca, lerEstado, logDoAnualPix, mudarStatus } from './anualPixEstado';
import { confirmarPagamentoAnual, manterAnual, type Confirmacao } from './anualPixLiberar';
import { avaliarAnualPix, cobrancaPendente } from './anualPixOferta';
import {
  CONSULTA_INTERVALO_MS, PRODUTO_ANUAL_PIX, REUSO_MIN_VALIDADE_MS, RE_UUID, STATUS_ASAAS_PAGO, anualPixLigado, chaveAte, chaveCriando, chaveDono,
  codigoDaCobranca, dataDoPagamento, diaEmBrasilia, refDaCobranca, type CobrancaAnual, type PixPendente, type StatusAnualPix,
} from './anualPixRegras';

export { cobrancaPendente };

export type ResultadoCriar =
  | ({ tipo: 'pendente' } & PixPendente)
  | { tipo: 'pago'; cobrancaId: string; acessoAte: string }
  | { tipo: 'documento_invalido' }
  | { tipo: 'nao_elegivel'; motivo: string }
  | { tipo: 'em_andamento' }
  | { tipo: 'pix_indisponivel' };

type PagamentoAsaas = { status?: string; deleted?: boolean; value?: number; pixTransaction?: string | null; clientPaymentDate?: string | null; paymentDate?: string | null; confirmedDate?: string | null };

type OrigemDaConsulta = 'tela' | 'troca' | 'comprovante' | 'rotina';

const lerNoAsaas = (paymentId: string) => asaasFetch<PagamentoAsaas>(`/payments/${paymentId}`);
const naoExiste = (err: unknown): boolean => err instanceof AsaasError && err.status === 404;
const pago = (r: PagamentoAsaas | null): boolean => STATUS_ASAAS_PAGO.has(String(r?.status ?? '').toUpperCase());

const confirmar = (c: CobrancaAnual, r: PagamentoAsaas, origem: OrigemDaConsulta): Promise<Confirmacao> => confirmarPagamentoAnual({
  cobrancaId: c.id, paymentId: c.asaas_payment_id, valor: r.value, pagoEm: new Date().toISOString(), pixTransaction: r.pixTransaction, dataPaga: dataDoPagamento(r), origem,
});

/** Pergunta ao Asaas se esta cobrança foi paga e, se foi, libera. null = não foi paga. Asaas ou banco fora: lança. */
export async function confirmarSePaga(c: CobrancaAnual, origem: OrigemDaConsulta): Promise<Confirmacao | null> {
  const r = await lerNoAsaas(c.asaas_payment_id);
  return pago(r) ? confirmar(c, r, origem) : null;
}

/** Tira do ar um código antigo. 'pago' = ele já tinha sido pago, e o acesso saiu. Se não der para ter certeza, lança. */
async function encerrarAntiga(c: CobrancaAnual): Promise<{ pago: false } | { pago: true; ate: string }> {
  let r: PagamentoAsaas | null = null;
  try { r = await lerNoAsaas(c.asaas_payment_id); } catch (err) { if (!naoExiste(err)) throw err; }
  if (r && pago(r)) {
    const { ate } = await confirmar(c, r, 'troca');
    if (!ate) throw new Error('cobrança antiga paga e não liberada');
    return { pago: true, ate };
  }
  if (r && !r.deleted) await asaasFetch(`/payments/${c.asaas_payment_id}`, { method: 'DELETE' });
  await mudarStatus(c.id, ['pendente', 'expirado'], { status: 'cancelado' });
  return { pago: false };
}

const reaproveitavel = (c: CobrancaAnual): boolean => c.status === 'pendente' && !!c.qr_payload && !!c.qr_imagem
  && Date.parse(String(c.expira_em ?? '')) - Date.now() > REUSO_MIN_VALIDADE_MS;

/** Hoje (+dias) em Brasília, AAAA-MM-DD: o Asaas conta o vencimento pelo dia de lá. */
const diaBR = (mais: number): string => diaEmBrasilia(new Date(Date.now() + mais * 86_400_000));

/** O `expirationDate` do Asaas vem sem fuso, no horário de Brasília. */
function instanteDoAsaas(texto: string | null | undefined, reserva: string): Date {
  const iso = String(texto ?? '').trim().replace(' ', 'T');
  const ms = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}-03:00`);
  return new Date(Number.isFinite(ms) ? ms : Date.parse(reserva));
}

async function apagarNaoMostrada(paymentId: string): Promise<void> {
  await asaasFetch(`/payments/${paymentId}`, { method: 'DELETE' })
    .catch((err) => logDoAnualPix(`cobranca ${paymentId} ficou aberta no Asaas sem ter sido mostrada`, err));
}

async function criarNova(
  userId: string, conta: { email: string; nome: string | null; phone: string | null }, documento: string,
): Promise<ResultadoCriar> {
  let customerId: string;
  try {
    customerId = await garantirClienteAsaas({ nome: (conta.nome || conta.email).trim(), email: conta.email, cpfCnpj: documento, whatsapp: conta.phone, userId });
  } catch (err) {
    // 400 aqui é o cadastro do pagador: a pessoa corrige o documento. O resto é falha nossa ou do Asaas.
    if (err instanceof AsaasError && err.status === 400) return { tipo: 'documento_invalido' };
    throw err;
  }
  const id = randomUUID();
  const vencimento = diaBR(1);
  const pag = await asaasFetch<{ id?: string }>('/payments', {
    method: 'POST',
    body: {
      customer: customerId, billingType: 'PIX', value: ANUAL_VALOR, dueDate: vencimento,
      description: 'SolarDoc VIP anual, 12 meses', externalReference: refDaCobranca(id, userId),
    },
  });
  if (!pag?.id) throw new Error('Asaas não devolveu a cobrança');
  try {
    const qr = await asaasFetch<{ encodedImage?: string | null; payload?: string | null; expirationDate?: string }>(`/payments/${pag.id}/pixQrCode`);
    if (!qr?.payload || !qr.encodedImage) throw new Error('Asaas não devolveu o código');
    const linha = {
      id, user_id: userId, produto: PRODUTO_ANUAL_PIX, valor: ANUAL_VALOR, cpf: documento, asaas_payment_id: pag.id, asaas_customer_id: customerId,
      status: 'pendente' as const, qr_payload: qr.payload, qr_imagem: qr.encodedImage, criado_em: new Date().toISOString(),
      expira_em: instanteDoAsaas(qr.expirationDate, `${vencimento}T23:59:59-03:00`).toISOString(),
    };
    const { error } = await supabase.from('produto_cobrancas').insert(linha);
    if (error) throw new ErroDeBanco('produto_cobrancas', error);
    console.info(`[anual-pix] cobranca criada id=${id}`);
    return { tipo: 'pendente', ...codigoDaCobranca(linha as unknown as CobrancaAnual) };
  } catch (err) {
    // Sem a linha gravada o pagamento não acharia dono: o código não chega a ser mostrado.
    await apagarNaoMostrada(pag.id);
    throw err;
  }
}

async function criarComTrava(stripe: unknown, userId: string, cpfCnpj: unknown): Promise<ResultadoCriar> {
  // Aberta = ainda pode ser paga no Asaas. A que venceu no nosso relógio também conta.
  const abertas = (await cobrancasDaConta(userId)).filter((c) => c.status === 'pendente' || c.status === 'expirado');
  const atual = abertas.find(reaproveitavel);
  if (!atual) {
    // Antes da elegibilidade: quem já pagou recebe o acesso, mesmo que a regra tenha mudado.
    for (const c of abertas) {
      const r = await encerrarAntiga(c);
      if (r.pago) return { tipo: 'pago', cobrancaId: c.id, acessoAte: diaEmBrasilia(new Date(r.ate)) };
    }
  }
  const a = await avaliarAnualPix(stripe, userId);
  if (!a.ok) return { tipo: 'nao_elegivel', motivo: a.motivo };
  // O MESMO código, ainda que venha outro documento: nunca dois pagáveis.
  if (atual) return { tipo: 'pendente', ...codigoDaCobranca(atual) };

  const informado = typeof cpfCnpj === 'string' ? cpfCnpj.trim() : '';
  const documento = informado ? documentoSoDigitos(informado) : a.documento;
  if (!documento) return { tipo: 'documento_invalido' };
  return criarNova(userId, a.conta, documento);
}

/** Nunca lança: na dúvida responde `pix_indisponivel`, e nesse caso nenhum código novo foi mostrado. */
export async function criarAnualPix(stripe: unknown, userId: string, cpfCnpj?: unknown): Promise<ResultadoCriar> {
  if (!anualPixLigado()) return { tipo: 'nao_elegivel', motivo: 'desligado' };
  if (!asaasHabilitado()) return { tipo: 'pix_indisponivel' };
  try {
    const r = await comTrava(chaveCriando(userId), () => criarComTrava(stripe, userId, cpfCnpj));
    return r.ocupada ? { tipo: 'em_andamento' } : r.valor;
  } catch (err) {
    logDoAnualPix('criar a cobranca', err);
    return { tipo: 'pix_indisponivel' };
  }
}

/** Uma consulta ao Asaas a cada 5 s por cobrança, mesmo com várias abas ou instâncias. */
export async function possoConsultar(c: CobrancaAnual): Promise<boolean> {
  const ultima = Date.parse(String(c.consultado_em ?? ''));
  if (Number.isFinite(ultima) && Date.now() - ultima < CONSULTA_INTERVALO_MS) return false;
  const q = supabase.from('produto_cobrancas').update({ consultado_em: new Date().toISOString() }).eq('id', c.id);
  const { data, error } = await (c.consultado_em ? q.eq('consultado_em', c.consultado_em) : q.is('consultado_em', null)).select('id');
  if (error) throw new ErroDeBanco('produto_cobrancas', error);
  return Array.isArray(data) && data.length > 0;
}

/** Atualiza a linha pelo que o Asaas diz. */
async function sincronizar(c: CobrancaAnual): Promise<void> {
  if (c.liberado_em) { await manterAnual(c); return; }
  let r: PagamentoAsaas;
  try { r = await lerNoAsaas(c.asaas_payment_id); } catch (err) {
    if (naoExiste(err) && c.status !== 'pago') { await mudarStatus(c.id, ['pendente', 'expirado'], { status: 'cancelado' }); return; }
    throw err;
  }
  if (pago(r)) { await confirmar(c, r, 'tela'); return; }
  if (r.deleted) await mudarStatus(c.id, ['pendente', 'expirado'], { status: 'cancelado' });
  // Só diz que venceu depois de o Asaas responder que não foi paga.
  else if (Date.parse(String(c.expira_em ?? '')) < Date.now()) await mudarStatus(c.id, ['pendente'], { status: 'expirado' });
}

async function montarStatus(userId: string, c: CobrancaAnual): Promise<StatusAnualPix> {
  if (c.status === 'pendente') return { status: 'pendente', liberado: false, expiraEm: c.expira_em ? new Date(Date.parse(c.expira_em)).toISOString() : null };
  if (c.status !== 'pago') return { status: c.status, liberado: false };
  // Segundo pagamento da mesma conta: o acesso é o da cobrança que ganhou.
  const dono = c.liberado_em ? c.id : (await lerEstado<{ cobranca_id?: string }>(chaveDono(userId)))?.cobranca_id;
  const valendo = !dono ? null : dono === c.id ? c : await lerCobranca('id', dono);
  if (!valendo?.liberado_em) return { status: 'pago', liberado: false };
  const ate = Date.parse(String((await lerEstado<{ ate?: string }>(chaveAte(valendo.id)))?.ate ?? ''));
  return Number.isFinite(ate)
    ? { status: 'pago', liberado: true, acessoAte: diaEmBrasilia(new Date(ate)), mensalidadeEncerrada: mensalidadeEncerrada(await lerPassos(valendo.id)) }
    : { status: 'pago', liberado: false };
}

/** null = não existe ou é de outra pessoa (a rota responde 404 nos dois). Banco fora: lança. */
export async function statusAnualPix(userId: string, cobrancaId: string): Promise<StatusAnualPix | null> {
  if (!RE_UUID.test(cobrancaId)) return null;
  const c = await lerCobranca('id', cobrancaId);
  if (!c || c.user_id !== userId) return null;
  if (c.status === 'pendente' || c.status === 'pago' || c.status === 'expirado') {
    try {
      if (await possoConsultar(c)) await sincronizar(c);
    } catch (err) {
      // Asaas ou liberação falhou: a tela recebe o último status conhecido e pergunta de novo.
      logDoAnualPix(`consulta da cobranca ${c.id}`, err);
    }
  }
  return montarStatus(userId, (await lerCobranca('id', c.id)) ?? c);
}
