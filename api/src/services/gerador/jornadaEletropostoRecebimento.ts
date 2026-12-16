// ─────────────────────────────────────────────────────────────────────────────
// JORNADA DO ELETROPOSTO: o RECEBIMENTO das parcelas (contabilidade de vendas, só o ADM marca e desfaz). Funções puras sobre a venda: nada de banco, rota nem relógio.
// O recebimento mora na parcela da venda (JSON privado), nunca no estado assinado (que não leva dinheiro): o estado só ganha a linha do histórico.
// ─────────────────────────────────────────────────────────────────────────────
import { MAX_CENTAVOS } from './jornadaEletropostoVenda';
import type { ParcelaEp, VendaEp } from './jornadaEletropostoTipos';

export interface TotaisEp { total_centavos: number; recebido_centavos: number; a_receber_centavos: number }

/** Recebido = o que foi marcado como recebido (valor próprio ou o da parcela). A receber = o total menos o recebido, nunca abaixo de zero (recebimento parcial não faz a diferença sumir). Obra cancelada: a receber = 0 (o vendido e o recebido seguem reais). */
export function totaisDaVenda(venda: VendaEp, cancelada = false): TotaisEp {
  const recebido = venda.parcelas.reduce((a, p) => a + (p.recebida_em ? (p.valor_recebido_centavos ?? p.valor_centavos) : 0), 0);
  const total = venda.valores.total_centavos;
  return { total_centavos: total, recebido_centavos: recebido, a_receber_centavos: cancelada ? 0 : Math.max(0, total - recebido) };
}

export type ResultadoRecebimento = { ok: true; venda: VendaEp } | { ok: false; recusa: 'parcela_nao_existe' | 'ja_recebida' | 'nao_recebida' | 'valor_invalido' };

/** Marca a parcela `i` como recebida em `data`. `valorCentavos` ausente = o valor da parcela. O valor recebido precisa ser maior que zero (R$ 0,00 não é recebimento). */
export function receberParcela(venda: VendaEp, i: number, data: string, valorCentavos: number | null): ResultadoRecebimento {
  const p = venda.parcelas[i];
  if (!p) return { ok: false, recusa: 'parcela_nao_existe' };
  if (p.recebida_em) return { ok: false, recusa: 'ja_recebida' };
  if (valorCentavos !== null && (!Number.isInteger(valorCentavos) || valorCentavos <= 0 || valorCentavos > MAX_CENTAVOS)) return { ok: false, recusa: 'valor_invalido' };
  if (valorCentavos === null && !(p.valor_centavos > 0)) return { ok: false, recusa: 'valor_invalido' };
  const nova: ParcelaEp = { ...p, recebida_em: data, valor_recebido_centavos: valorCentavos ?? p.valor_centavos };
  return { ok: true, venda: { ...venda, parcelas: venda.parcelas.map((x, k) => (k === i ? nova : x)) } };
}

/** Desfaz o recebimento da parcela `i`. */
export function desfazerRecebimento(venda: VendaEp, i: number): ResultadoRecebimento {
  const p = venda.parcelas[i];
  if (!p) return { ok: false, recusa: 'parcela_nao_existe' };
  if (!p.recebida_em) return { ok: false, recusa: 'nao_recebida' };
  const { recebida_em: _r, valor_recebido_centavos: _v, ...resto } = p;
  return { ok: true, venda: { ...venda, parcelas: venda.parcelas.map((x, k) => (k === i ? resto : x)) } };
}

/** Quem não é ADM não vê quando nem quanto foi recebido: a venda sai sem esses dois campos (o status "recebida" continua no resumo das parcelas). */
export function semRecebimento(venda: VendaEp): VendaEp {
  return { ...venda, parcelas: venda.parcelas.map(({ recebida_em: _r, valor_recebido_centavos: _v, ...resto }) => resto) };
}
