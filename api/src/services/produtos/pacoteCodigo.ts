/**
 * PACOTE DE FERRAMENTAS: o código do Pix que pagou a cobrança, guardado na mesma chave `pix_e2e:` da mensalidade e do anual. Com
 * ele guardado, o mesmo comprovante mandado por outra conta cai em "código já usado" e não credita mês lá.
 *
 *   pix_e2e:<codigo>:<valor>   { user_id, valor, at, pacote: <cobranca> }
 *
 * Nada aqui lança: guardar o código nunca impede a liberação, os outros efeitos nem a resposta ao cliente.
 */

import { logger } from '../../utils/logger';
import { asaasFetch } from '../asaas/asaasClient';
import { inserir, lerChaves } from './pacoteEscada';
import type { CobrancaProduto } from './produtoPix';

/** O código do Pix que pagou esta cobrança, segundo o Asaas. null = não deu para saber. */
async function codigoDoPagamento(c: CobrancaProduto): Promise<string | null> {
  try {
    const p = await asaasFetch<{ pixTransaction?: string | null }>(`/payments/${c.asaas_payment_id}`);
    if (!p?.pixTransaction) return null;
    const t = await asaasFetch<{ endToEndIdentifier?: string }>(`/pix/transactions/${encodeURIComponent(p.pixTransaction)}`);
    const { chaveE2e } = await import('../agents/whatsapp/pixComprovanteService');
    return chaveE2e(t?.endToEndIdentifier, Number(c.valor));
  } catch (err) {
    logger.warn('pacote', `codigo do Pix da cobranca ${c.id}`, err);
    return null;
  }
}

/** Repetir não muda nada: a chave é única. Só para cobrança com pagamento confirmado. */
export async function reservarCodigo(c: CobrancaProduto, e2eKey: string | null): Promise<void> {
  if (!e2eKey) return;
  try {
    await inserir(e2eKey, { user_id: c.user_id, valor: Number(c.valor), at: new Date().toISOString(), pacote: c.id });
  } catch (err) {
    logger.error('pacote', `cobranca ${c.id}: guardar o codigo do Pix`, err);
  }
}

/** Na liberação: quem pagou pode nunca mandar o comprovante. */
export async function reservarCodigoDoPagamento(c: CobrancaProduto): Promise<void> {
  await reservarCodigo(c, await codigoDoPagamento(c));
}

/** A cobrança do pacote desta conta que guardou este código, ou null. */
export async function cobrancaDoCodigo(e2eKey: string | null, userId: string): Promise<string | null> {
  if (!e2eKey) return null;
  try {
    const r = (await lerChaves([e2eKey])).get(e2eKey) as { user_id?: string; pacote?: string } | undefined;
    return r?.user_id === userId ? r.pacote ?? null : null;
  } catch (err) {
    logger.error('pacote', 'comprovante: ler o codigo do Pix', err);
    return null;
  }
}

/** O comprovante com este código é do Pix que pagou esta cobrança? null = não deu para saber. */
export async function mesmoPix(c: CobrancaProduto, e2eKey: string | null): Promise<boolean | null> {
  if (!e2eKey) return null;
  if (await cobrancaDoCodigo(e2eKey, String(c.user_id)) === c.id) return true;
  const codigo = await codigoDoPagamento(c);
  return codigo ? codigo === e2eKey : null;
}
