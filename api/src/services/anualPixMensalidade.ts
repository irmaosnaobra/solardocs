/**
 * O fim da mensalidade por Pix de quem pagou o anual. Só mexe nos contratos que já existiam quando o anual foi pago: quem voltou a assinar
 * a mensalidade depois fez isso por vontade própria, e esse contrato nunca é cancelado daqui.
 */

import { supabase } from '../utils/supabase';
import { ErroDeBanco } from './produtos/acessos';
import type { ContaDoUpsell } from './upsellAnualRegistro';
import { contratosDaConta, contratosVivos, logDoAnualPix, type ContratoMensal } from './anualPixEstado';
import { CONTRATO_VIVO } from './anualPixRegras';

export interface FimDaMensalidade { ok: boolean; encerrou: boolean; sobraram: string[] }

/** O contrato nasceu depois do pagamento do anual? Sem data em um dos lados, conta como de antes. */
export const nasceuDepois = (c: Pick<ContratoMensal, 'created_at'>, pagoEm: string | null): boolean =>
  Date.parse(String(c.created_at ?? '')) > Date.parse(String(pagoEm ?? ''));

/** Cancela no Asaas e só então marca no banco: marcar antes esconderia uma cobrança viva. */
async function cancelarContrato(c: ContratoMensal): Promise<void> {
  const { asaasFetch } = await import('./asaas/asaasClient');
  if (c.modo === 'automatico' && c.authorization_id) await asaasFetch(`/pix/automatic/authorizations/${c.authorization_id}`, { method: 'DELETE' });
  else if (c.subscription_id) await asaasFetch(`/subscriptions/${c.subscription_id}`, { method: 'DELETE' });
  // Sem código do Asaas não há o que cancelar lá. Num contrato que já cobra, isso é falha: o dono confere.
  else if (c.status !== 'pendente') throw new Error('contrato sem código do Asaas');
  const { error } = await supabase.from('asaas_pix_assinaturas')
    .update({ status: 'cancelado', updated_at: new Date().toISOString() }).eq('id', c.id).in('status', CONTRATO_VIVO);
  if (error) throw new ErroDeBanco('asaas_pix_assinaturas', error);
}

/**
 * Tenta cancelar TODAS as mensalidades vivas de antes do anual: a que falha não impede as outras. `ok` só quando a releitura não acha
 * nenhuma. Contrato só com o e-mail, sem usuário, não é cancelado sozinho: fica em `sobraram` e o dono confere. Nunca lança.
 */
export async function encerrarMensalidade(conta: ContaDoUpsell, pagoEm: string | null): Promise<FimDaMensalidade> {
  const doAnual = async () => contratosVivos(await contratosDaConta(conta.userId, conta.email)).filter((c) => !nasceuDepois(c, pagoEm));
  let encerrou = false;
  try {
    for (const c of (await doAnual()).filter((x) => x.user_id)) {
      try {
        await cancelarContrato(c);
        encerrou = true;
      } catch (err) {
        logDoAnualPix(`cancelar a mensalidade ${c.contract_id}`, err);
      }
    }
    const sobraram = (await doAnual()).map((c) => c.contract_id);
    return { ok: sobraram.length === 0, encerrou, sobraram };
  } catch (err) {
    logDoAnualPix('conferir a mensalidade', err);
    return { ok: false, encerrou, sobraram: ['não consegui ler os contratos no banco'] };
  }
}
