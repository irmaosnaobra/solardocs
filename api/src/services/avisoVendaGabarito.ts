// ─────────────────────────────────────────────────────────────────────────────
// AVISO CURTO DE VENDA DO GABARITO SOLAR (Hotmart, 09/12/2026)
//
// Quando a venda do produto principal (9201524) PASSA a paid pela primeira vez, o dono e o Diego recebem 3 linhas no
// WhatsApp, pelo mesmo caminho do aviso do SolarDoc (`enviarTextoAosAvisados`: mesma lista de telefones, mesma linha,
// mesmo intervalo). Quem decide "primeira vez" é o webhook (hotmartGabaritoController); aqui só se monta e se envia.
//
// SEM nome, e-mail, WhatsApp nem UTM do comprador: o único dado que entra no texto é o valor da venda e a contagem do dia.
// Nunca lança (o webhook já respondeu à Hotmart). `AVISO_VENDA_GABARITO_DESLIGADO=1` desliga o envio sem deploy.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../utils/supabase';
import { logger } from '../utils/logger';
import { brl, enviarTextoAosAvisados } from './avisoVendaCurto';

export const NOME_PRODUTO_GABARITO = 'Gabarito Solar (Hotmart)';

/** `AVISO_VENDA_GABARITO_DESLIGADO` com 1, on, true, sim ou s desliga o envio. */
export function avisoGabaritoDesligado(): boolean {
  return /^(1|on|true|sim|s|yes)$/i.test((process.env.AVISO_VENDA_GABARITO_DESLIGADO ?? '').trim());
}

/** Início do dia em Brasília (ISO), o mesmo padrão do metaAdsController. */
function inicioDiaBRT(): string {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return `${ymd}T00:00:00-03:00`;
}

/** Vendas do produto principal em paid, criadas hoje (Brasília). Null se a contagem falhar. */
async function vendasDeHoje(): Promise<number | null> {
  try {
    const { count, error } = await supabase.from('limpapro_events')
      .select('order_id', { count: 'exact', head: true })
      .eq('event_type', 'purchase').eq('status', 'paid').eq('product_name', NOME_PRODUTO_GABARITO)
      .gte('created_at', inicioDiaBRT());
    if (error || count == null) return null;
    return count;
  } catch {
    return null;
  }
}

/** O texto do aviso. `amountCents` nulo omite a linha do valor; `hoje` nulo omite a linha do dia. */
export function textoAvisoGabarito(amountCents: number | null, hoje: number | null): string {
  const linhas = ['💰 Venda do Gabarito Solar (Hotmart)'];
  if (amountCents != null) linhas.push(`Valor: ${brl(amountCents / 100)}`);
  if (hoje != null) linhas.push(`Hoje: ${hoje} ${hoje === 1 ? 'venda' : 'vendas'} do Gabarito`);
  return linhas.join('\n');
}

/** Conta, monta e envia. Nunca lança. */
export async function avisarVendaGabarito(amountCents: number | null): Promise<void> {
  try {
    if (avisoGabaritoDesligado()) return;
    const texto = textoAvisoGabarito(amountCents, await vendasDeHoje());
    await enviarTextoAosAvisados(texto);
  } catch (err) {
    logger.error('aviso-venda-gabarito', 'aviso de venda do Gabarito falhou (a venda já está gravada)', err);
  }
}
