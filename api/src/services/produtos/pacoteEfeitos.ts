/**
 * PACOTE DE FERRAMENTAS: o que acontece depois de pago. A posse já está gravada (`liberado_em` na própria cobrança); aqui
 * só entram os efeitos em volta, e NENHUM derruba a liberação: um erro devolvido ao Asaas repetiria sem parar e pausaria a
 * fila inteira. O que falha vira alerta para a operação.
 */

import Stripe from 'stripe';
import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { sendOpsAlert } from '../../utils/mailer';
import { lerObsDoAdicional } from './adicionais';
import { cancelarAdicionalCartao } from './adicionaisCartaoApp';
import { cancelarAdicionalPix, itensPixComContratoVivo } from './adicionaisPix';
import { bumpsDeContratoVivo } from './adicionaisPlanoPix';
import { reservarCodigoDoPagamento } from './pacoteCodigo';
import { inserir, lerChaves, lerEstado, registrarEvento } from './pacoteEscada';
import { PACOTE_ID, grauDoValor } from './pacoteRegras';
import type { CobrancaProduto } from './produtoPix';

const esc = (t: unknown): string => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const mensagem = (err: unknown): string => (err as Error)?.message ?? 'erro';

/** Nunca lança. Devolve se saiu. */
async function alertar(assunto: string, corpo: string): Promise<boolean> {
  try { await sendOpsAlert(assunto, corpo); return true; } catch (err) {
    logger.error('pacote', `alerta nao saiu: ${assunto}`, err);
    return false;
  }
}

async function avisarPagamentoEmDobro(c: CobrancaProduto, userId: string): Promise<void> {
  const { data, error } = await supabase.from('produto_cobrancas').select('id, asaas_payment_id')
    .eq('user_id', userId).eq('produto', PACOTE_ID).neq('id', c.id).not('liberado_em', 'is', null).limit(1);
  if (error) throw new Error(`produto_cobrancas: ${error.message ?? 'erro'}`);
  const outra = (data as Array<{ id: string; asaas_payment_id: string }> | null)?.[0];
  if (!outra) return;
  await alertar(
    'Pacote de ferramentas pago em dobro',
    `<p>A cobrança <strong>${esc(c.id)}</strong> (R$ ${Number(c.valor).toFixed(2)}, pagamento ${esc(c.asaas_payment_id)}) foi paga, mas a conta já tinha o pacote pela cobrança ${esc(outra.id)} (pagamento ${esc(outra.asaas_payment_id)}).</p>
     <p>Confira e, se for o caso, devolva o valor pelo Asaas.</p>`,
  );
}

async function emailDaConta(userId: string): Promise<string | null> {
  const { data, error } = await supabase.from('users').select('email').eq('id', userId).maybeSingle();
  if (error) throw new Error(`users: ${error.message ?? 'erro'}`);
  return (data as { email?: string | null } | null)?.email ?? null;
}

/** Encerra a renovação de todo adicional mensal da conta. O mês já pago segue valendo e não é devolvido. */
async function encerrarMensais(userId: string): Promise<string[]> {
  const falhas: string[] = [];
  const cartao = new Set<string>();
  const pix = new Set<string>();

  const { data, error } = await supabase.from('entitlements').select('obs, expira_em').eq('user_id', userId);
  if (error) falhas.push(`adicionais da conta (${error.message ?? 'erro de leitura'})`);
  for (const p of (data ?? []) as Array<{ obs: string | null; expira_em: string | null }>) {
    const a = lerObsDoAdicional(p.obs);
    // Sem data é para sempre: o carimbo é de um mensal antigo, e não há o que encerrar.
    if (a && p.expira_em && !a.cancelando && a.meio === 'cartao') cartao.add(a.item);
  }
  // No Pix a verdade é o contrato, não a posse: um código gerado e ainda não pago também precisa sair do ar.
  try { for (const i of await itensPixComContratoVivo(userId)) pix.add(i); } catch (err) {
    falhas.push(`contratos de adicional no Pix (${mensagem(err)})`);
  }
  // Bump dentro do Pix do plano: a autorização tem valor fixo, não dá para tirar só ele pelo Asaas. Vai para o alerta.
  try {
    for (const i of await bumpsDeContratoVivo(userId, await emailDaConta(userId))) {
      falhas.push(`${i} no Pix do plano (o contrato debita plano + adicional num valor só: cancele e refaça sem o adicional)`);
    }
  } catch (err) {
    falhas.push(`adicional no Pix do plano (${mensagem(err)})`);
  }

  const tentar = async (rotulo: string, cancelar: () => Promise<boolean>): Promise<void> => {
    try { if (!(await cancelar())) falhas.push(`${rotulo} (não achei o que cancelar)`); } catch (err) {
      falhas.push(`${rotulo} (${mensagem(err)})`);
    }
  };
  for (const item of cartao) {
    await tentar(`${item} no cartão`, () => cancelarAdicionalCartao(new Stripe((process.env.STRIPE_SECRET_KEY || '').trim()), { userId, item }));
  }
  for (const item of pix) await tentar(`${item} no Pix`, () => cancelarAdicionalPix(userId, item));
  return falhas;
}

async function registrarPago(c: CobrancaProduto, userId: string): Promise<void> {
  const { escada, degraus } = await lerEstado(userId);
  const grau = grauDoValor(escada, Number(c.valor));
  await registrarEvento(userId, 'pago', {
    grau, preco: Number(c.valor), soma: escada?.soma ?? null, faixa: escada?.faixa ?? null, origem: (grau && degraus[grau]?.origem) || null,
  });
}

/** Nunca lança. Repetir não encerra de novo o que já foi encerrado. O que demora (Stripe e Asaas) vem antes dos avisos. */
async function aposPagarPacote(c: CobrancaProduto): Promise<void> {
  const userId = c.user_id;
  if (!userId) return;
  let falhas: string[];
  try { falhas = await encerrarMensais(userId); } catch (err) { falhas = [mensagem(err)]; }
  await reservarCodigoDoPagamento(c);
  if (falhas.length) {
    logger.error('pacote', `cobranca ${c.id}: renovacao mensal nao encerrada: ${falhas.join('; ')}`);
    await alertar(
      'Pacote pago: não encerrei a renovação do adicional mensal',
      `<p>A cobrança <strong>${esc(c.id)}</strong> do pacote de ferramentas foi paga e liberada, mas a mensalidade abaixo pode continuar cobrando. Encerre na mão:</p>
       <ul>${falhas.map((f) => `<li>${esc(f)}</li>`).join('')}</ul><p>Conta: ${esc(userId)}</p>`,
    );
  }

  try { await avisarPagamentoEmDobro(c, userId); } catch (err) { logger.error('pacote', `cobranca ${c.id}: nao conferi pagamento em dobro`, err); }
  try { await registrarPago(c, userId); } catch (err) { logger.warn('pacote', `cobranca ${c.id}: evento pago nao gravado`, err); }
}

// ── terminou mesmo? ──────────────────────────────────────────────────────────
// `liberado_em` é gravado antes dos efeitos: se a função morrer no meio, ninguém encerraria o mensal. Em `system_state`:
//   pacote_efeitos:<cobranca>            { em }   terminou
//   pacote_efeitos_vez:<cobranca>:<n>    { em }   a tentativa n começou (o insert na chave única decide quem faz)

const TENTATIVAS = 5;
/** Mais que o tempo máximo de uma função (300 s): depois disso, quem pegou a vez morreu. */
const VEZ_MS = 6 * 60_000;
export const chaveDosEfeitos = (id: string): string => `pacote_efeitos:${id}`;
const kVez = (id: string, n: number): string => `pacote_efeitos_vez:${id}:${n}`;

async function pegarVez(id: string): Promise<'minha' | 'feito' | 'de_outra' | 'esgotou'> {
  const m = await lerChaves([chaveDosEfeitos(id), ...Array.from({ length: TENTATIVAS }, (_, n) => kVez(id, n))]);
  if (m.has(chaveDosEfeitos(id))) return 'feito';
  let n = 0;
  while (n < TENTATIVAS && m.has(kVez(id, n))) n++;
  const ultima = n ? Date.parse((m.get(kVez(id, n - 1)) as { em: string }).em) : 0;
  if (Date.now() - ultima < VEZ_MS) return 'de_outra';
  if (n === TENTATIVAS) return 'esgotou';
  return await inserir(kVez(id, n), { em: new Date().toISOString() }) ? 'minha' : 'de_outra';
}

async function fazer(c: CobrancaProduto): Promise<void> {
  await aposPagarPacote(c);
  await inserir(chaveDosEfeitos(c.id), { em: new Date().toISOString() });
}

/** Na liberação. Nunca lança: o que não terminar aqui é refeito por `retomarEfeitos`. */
export async function efeitosDoPacote(c: CobrancaProduto): Promise<void> {
  try {
    if (await pegarVez(c.id) === 'minha') await fazer(c);
  } catch (err) {
    logger.error('pacote', `cobranca ${c.id}: efeitos do pagamento sem o marcador de termino`, err);
  }
}

/**
 * Consulta da tela e varredura, com a cobrança já liberada: refaz se não terminou. O webhook não passa por aqui, para nunca
 * devolver erro ao Asaas. Depois da última tentativa, um alerta só e a cobrança sai da fila. LANÇA se o banco falhou.
 */
export async function retomarEfeitos(c: CobrancaProduto): Promise<'feito' | 'refeito' | 'de_outra' | 'esgotou'> {
  const vez = await pegarVez(c.id);
  if (vez === 'minha') { await fazer(c); return 'refeito'; }
  if (vez !== 'esgotou') return vez;
  // A marca vem antes: duas chamadas juntas dão um alerta só. Se o alerta não sair, ela sai e a próxima rodada tenta de novo.
  if (!(await inserir(chaveDosEfeitos(c.id), { em: new Date().toISOString(), esgotou: true }))) return 'feito';
  logger.error('pacote', `cobranca ${c.id}: efeitos do pagamento nao terminaram em ${TENTATIVAS} tentativas`);
  const saiu = await alertar(
    'Pacote pago: confira a renovação do adicional mensal',
    `<p>A cobrança <strong>${esc(c.id)}</strong> foi paga e liberada, mas não consegui terminar de conferir as mensalidades. Confira se a conta ${esc(c.user_id)} ainda paga adicional.</p>`,
  );
  if (!saiu) await supabase.from('system_state').delete().eq('key', chaveDosEfeitos(c.id));
  return 'esgotou';
}
