/**
 * O adicional mensal que o anual já inclui (hoje, o Estoque) tem cobrança própria, no Pix ou no cartão. Pago o anual, ela para.
 * Vale para todos os produtos de FERRAMENTAS_DO_ANUAL. O pacote com as 4 ferramentas não é tocado: ele cobre outras que o anual não dá.
 */

import { supabase } from '../utils/supabase';
import { FERRAMENTAS_DO_ANUAL } from './precoAnual';
import { ErroDeBanco } from './produtos/acessos';
import { lerObsDoAdicional, nomeDoItem } from './produtos/adicionais';
import { avisarDonoUmaVez, lerEstado, logDoAnualPix } from './anualPixEstado';

async function cancelarNoPix(userId: string, produto: string): Promise<void> {
  // `cancelarAdicionalPix` engole erro de leitura e responde "não há o que cancelar": aqui, com contrato gravado, isso é falha.
  const ref = await lerEstado<{ contract_id?: string }>(`adicional_pix_u:${userId}:${produto}`);
  // Recusado ou vencido sem pagar: nunca cobrou, e o Asaas responderia erro ao cancelar.
  const contrato = ref?.contract_id ? await lerEstado<{ status?: string }>(`adicional_pix:${ref.contract_id}`) : null;
  if (contrato?.status === 'recusado' || contrato?.status === 'expirado') return;
  const { cancelarAdicionalPix } = await import('./produtos/adicionaisPix');
  try {
    if (!(await cancelarAdicionalPix(userId, produto)) && ref?.contract_id) throw new Error('contrato do adicional ilegível');
  } catch (err) {
    // 409: cobrado junto com o plano. Acaba quando a mensalidade é encerrada, no passo seguinte.
    if ((err as { statusCode?: number }).statusCode !== 409) throw err;
  }
}

async function cancelarNoCartao(userId: string, produto: string): Promise<void> {
  const { data, error } = await supabase.from('entitlements').select('obs').eq('user_id', userId).eq('produto', produto);
  if (error) throw new ErroDeBanco('entitlements', error);
  const noCartao = ((data ?? []) as Array<{ obs: string | null }>).some((l) => {
    const obs = lerObsDoAdicional(l.obs);
    return obs?.meio === 'cartao' && obs.item === produto;
  });
  if (!noCartao) return;
  const [{ default: Stripe }, { cancelarAdicionalCartao }] = await Promise.all([import('stripe'), import('./produtos/adicionaisCartaoApp')]);
  // Tira só o item do adicional: se a assinatura também tiver o plano, o plano fica.
  const cancelou = await cancelarAdicionalCartao(new Stripe((process.env.STRIPE_SECRET_KEY || '').trim()), { userId, item: produto });
  if (!cancelou) throw new Error('assinatura do adicional não encontrada');
}

/**
 * `presos`: produtos cuja cobrança no cartão não foi cancelada. A posse deles guarda a assinatura da Stripe; estender a posse agora
 * apagaria essa ligação, e a nova tentativa não teria o que cancelar. Nunca lança; cada falha avisa o dono uma vez.
 */
export async function encerrarAdicionaisInclusos(userId: string, cobrancaId: string, quem: string): Promise<{ ok: boolean; presos: string[] }> {
  const presos: string[] = [];
  let ok = true;
  for (const produto of FERRAMENTAS_DO_ANUAL) {
    for (const [meio, onde, cancelar] of [['pix', 'Pix (Asaas)', cancelarNoPix], ['cartao', 'cartão (Stripe)', cancelarNoCartao]] as const) {
      try {
        await cancelar(userId, produto);
      } catch (err) {
        ok = false;
        if (meio === 'cartao') presos.push(produto);
        logDoAnualPix(`PAGO E LIBERADO, adicional ${produto} no ${meio} segue cobrando, cobranca ${cobrancaId}`, err);
        await avisarDonoUmaVez(cobrancaId, `adicional_${meio}:${produto}`,
          `⚠️ *Anual por Pix* (${quem})\nNÃO consegui cancelar a cobrança mensal do adicional ${nomeDoItem(produto)} no ${onde}, que o anual já inclui. Tento de novo sozinho; se continuar, cancele à mão.`);
      }
    }
  }
  return { ok, presos };
}
