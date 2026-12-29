/**
 * O pagamento do anual por Pix vira 12 meses de acesso, uma vez só. É a única função deste fluxo que escreve em `users`.
 *
 * Webhook, consulta da tela e comprovante chegam juntos e em qualquer ordem. A data final é ABSOLUTA e gravada uma vez
 * (`anual_pix_ate:<cobranca>`): todos aplicam a mesma, então repetir não soma mais 12 meses.
 * Erro de banco antes de liberar LANÇA: o webhook responde 500 e o Asaas reenvia.
 */

import { supabase } from '../utils/supabase';
import { ErroDeBanco } from './produtos/acessos';
import { ANUAL_CENTAVOS } from './precoAnual';
import { aplicarEfeitos, type DadosDoPagamento } from './anualPixEfeitos';
import { avisarDonoUmaVez, gravarUmaVez, lerCobranca, lerEstado, mudarStatus } from './anualPixEstado';
import { JANELA_DO_PRAZO_MS, baseDoAnual, centavosDe, chaveAte, chaveDono, somar12Meses, type CobrancaAnual } from './anualPixRegras';

export interface PagamentoDoAnual {
  cobrancaId: string;
  paymentId: string;
  valor: unknown;
  /** ISO do pagamento; vale na primeira confirmação. */
  pagoEm: string;
  /** id da transação Pix no Asaas, por onde se chega ao código E2E. */
  pixTransaction?: string | null;
  /** O dia do pagamento segundo o Asaas: o aviso pode chegar dias depois. */
  dataPaga?: string | null;
  origem: 'webhook' | 'tela' | 'comprovante' | 'troca' | 'rotina';
}
export type ResultadoDoAnual = 'liberado' | 'ja_liberado' | 'segundo_pagamento' | 'valor_divergente' | 'sem_conta';
export interface Confirmacao { resultado: ResultadoDoAnual; ate: string | null }

const NOVO_ACESSO = { plano: 'ilimitado', limite_documentos: 999999, billing_status: 'active', past_due_since: null, dunning_last_day_sent: null };

type Prazo = { plano: string | null; plano_expira_em: string | null };

async function lerPrazo(userId: string): Promise<Prazo | null> {
  const { data, error } = await supabase.from('users').select('plano, plano_expira_em').eq('id', userId).maybeSingle();
  if (error) throw new ErroDeBanco('users', error);
  return (data as Prazo | null) ?? null;
}

const prazoCobre = (u: Prazo | null, ate: Date): boolean => Date.parse(String(u?.plano_expira_em ?? '')) >= ate.getTime();

/** Põe o prazo em `ate`. Nunca encurta: só escreve onde está vazio ou é menor. */
async function aplicarPrazo(userId: string, ate: Date): Promise<void> {
  const campos = { ...NOVO_ACESSO, plano_expira_em: ate.toISOString() };
  const semPrazo = await supabase.from('users').update(campos).eq('id', userId).is('plano_expira_em', null);
  if (semPrazo.error) throw new ErroDeBanco('users', semPrazo.error);
  const prazoMenor = await supabase.from('users').update(campos).eq('id', userId).lt('plano_expira_em', ate.toISOString());
  if (prazoMenor.error) throw new ErroDeBanco('users', prazoMenor.error);

  let u = await lerPrazo(userId);
  if (prazoCobre(u, ate) && u?.plano !== 'ilimitado') {
    // O prazo já era maior por outro caminho, mas o plano não.
    const { error } = await supabase.from('users').update(NOVO_ACESSO).eq('id', userId);
    if (error) throw new ErroDeBanco('users', error);
    u = await lerPrazo(userId);
  }
  if (!prazoCobre(u, ate) || u?.plano !== 'ilimitado') throw new Error('anual por Pix: o acesso não ficou gravado');
}

/** A data final desta cobrança. Quem chega primeiro calcula e grava; os outros usam a mesma. */
async function dataFinal(cobrancaId: string, u: Prazo): Promise<Date> {
  const base = baseDoAnual(u.plano_expira_em, Date.now());
  const ate = somar12Meses(base);
  if (await gravarUmaVez(chaveAte(cobrancaId), { base: new Date(base).toISOString(), ate: ate.toISOString() })) return ate;
  return lerDataFinal(cobrancaId);
}

async function lerDataFinal(cobrancaId: string): Promise<Date> {
  const ms = Date.parse(String((await lerEstado<{ ate?: string }>(chaveAte(cobrancaId)))?.ate ?? ''));
  if (!Number.isFinite(ms)) throw new Error('anual por Pix: data final ilegível');
  return new Date(ms);
}

/**
 * Cobrança já liberada: até 24 h depois do pagamento, repõe o prazo se um débito mensal simultâneo gravou uma data menor por cima. Depois
 * disso não mexe, para não desfazer ajuste manual. Refaz os efeitos que ficaram faltando.
 */
export async function manterAnual(c: CobrancaAnual, o: DadosDoPagamento = {}): Promise<Date> {
  const ate = await lerDataFinal(c.id);
  if (!c.user_id || c.status !== 'pago') return ate;
  if (Date.now() - Date.parse(String(c.pago_em ?? '')) < JANELA_DO_PRAZO_MS && !prazoCobre(await lerPrazo(c.user_id), ate)) {
    await aplicarPrazo(c.user_id, ate);
    await avisarDonoUmaVez(c.id, 'prazo', `⚠️ *Anual por Pix* (cobrança ${c.asaas_payment_id})\nO prazo da conta ficou menor que o do anual logo depois do pagamento (provável débito mensal junto). Já repus até ${ate.toISOString().slice(0, 10)}.`);
  }
  await aplicarEfeitos(c, ate, o);
  return ate;
}

export async function confirmarPagamentoAnual(p: PagamentoDoAnual): Promise<Confirmacao> {
  let c = await lerCobranca('id', p.cobrancaId);
  if (!c || !c.user_id) {
    await avisarDonoUmaVez(p.cobrancaId, 'sem_conta', `🚨 *Anual por Pix pago SEM CONTA*\nPagamento ${p.paymentId}. A cobrança ou a conta não existe mais no banco. Confira no Asaas e libere ou devolva.`);
    return { resultado: 'sem_conta', ate: null };
  }
  const userId = c.user_id;
  const centavos = centavosDe(p.valor);
  if (c.asaas_payment_id !== p.paymentId || !(centavos >= ANUAL_CENTAVOS)) {
    await avisarDonoUmaVez(c.id, 'valor', `🚨 *Anual por Pix com pagamento diferente*\nPagamento ${p.paymentId}, valor ${Number.isFinite(centavos) ? `R$ ${(centavos / 100).toFixed(2)}` : 'ausente'} (a cobrança é a ${c.asaas_payment_id}, de R$ 564). NÃO liberei. Confira no Asaas.`);
    return { resultado: 'valor_divergente', ate: null };
  }
  // Dinheiro devolvido: evento atrasado não religa nada.
  if (c.status === 'reembolsado') return { resultado: 'ja_liberado', ate: null };
  if (c.liberado_em) return { resultado: 'ja_liberado', ate: (await manterAnual(c, p)).toISOString() };

  if (centavos > ANUAL_CENTAVOS) {
    await avisarDonoUmaVez(c.id, 'valor_maior', `⚠️ *Anual por Pix com valor MAIOR*\nPagamento ${p.paymentId}: R$ ${(centavos / 100).toFixed(2)} em vez de R$ 564. Liberei os 12 meses. Confira a diferença.`);
  }

  // Também expirada ou cancelada: o dinheiro entrou.
  await mudarStatus(c.id, ['pendente', 'expirado', 'cancelado'], { status: 'pago', pago_em: p.pagoEm });
  c = (await lerCobranca('id', c.id)) ?? c;

  if (!(await gravarUmaVez(chaveDono(userId), { cobranca_id: c.id, em: new Date().toISOString() }))) {
    const dono = (await lerEstado<{ cobranca_id?: string }>(chaveDono(userId)))?.cobranca_id;
    if (dono !== c.id) {
      await avisarDonoUmaVez(c.id, 'segundo', `🚨 *Anual por Pix pago DUAS VEZES pela mesma conta*\nPagamento ${p.paymentId}, R$ ${(centavos / 100).toFixed(2)}. NÃO somei mais 12 meses. Devolva no Asaas ou combine com o cliente.`);
      const ate = dono ? await lerEstado<{ ate?: string }>(chaveAte(dono)) : null;
      return { resultado: 'segundo_pagamento', ate: ate?.ate ?? null };
    }
  }

  const u = await lerPrazo(userId);
  if (!u) {
    await avisarDonoUmaVez(c.id, 'sem_conta', `🚨 *Anual por Pix pago SEM CONTA*\nPagamento ${p.paymentId}. A conta não existe mais. Confira no Asaas e libere ou devolva.`);
    return { resultado: 'sem_conta', ate: null };
  }
  const ate = await dataFinal(c.id, u);
  await aplicarPrazo(userId, ate);

  const { data, error } = await supabase.from('produto_cobrancas').update({ liberado_em: new Date().toISOString() })
    .eq('id', c.id).is('liberado_em', null).select('id');
  if (error) throw new ErroDeBanco('produto_cobrancas', error);
  const fuiEu = Array.isArray(data) && data.length > 0;
  if (fuiEu) console.info(`[anual-pix] liberado cobranca=${c.id} por=${p.origem} ate=${ate.toISOString().slice(0, 10)}`);

  await aplicarEfeitos(c, ate, p);
  return { resultado: fuiEu ? 'liberado' : 'ja_liberado', ate: ate.toISOString() };
}
