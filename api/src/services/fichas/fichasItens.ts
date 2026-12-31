// ───────────────────────────────────────────────────────────────────────────
// ITENS DE VENDA DO FICHAS NA MÃO (08/12/2026): transforma os avisos da Hotmart (vários por transação) em UM item por
// transação + produto, com o estado final. Aqui moram a exclusão dos testes, a deduplicação e os valores em euro e real.
// Os caminhos do `bruto` (full_price, price, commissions PRODUCER) são os mesmos da função hotmart-fichas (index.ts, `cols()`).
// ───────────────────────────────────────────────────────────────────────────
import type { EventoHotmart } from './fichasLeitura';
import { TRANSACOES_DE_TESTE, ehProdutoFichas, etapa, r2, sckDeTeste, type RotuloFichas } from './fichasCatalogo';
import type { StatusItemFichas } from './fichasTipos';

const EV_PAGO = new Set(['PURCHASE_APPROVED', 'PURCHASE_COMPLETE']);
const EV_AGUARDA = new Set(['PURCHASE_BILLET_PRINTED', 'PURCHASE_WAITING_PAYMENT']);
const EV_CANCELA = new Set(['PURCHASE_CANCELED', 'PURCHASE_EXPIRED', 'PURCHASE_DELAYED']);
const EV_REEMBOLSO = new Set(['PURCHASE_REFUNDED', 'PURCHASE_CHARGEBACK']);
const EV_PEDIDO_REEMBOLSO = 'PURCHASE_PROTEST';
export const EV_CARRINHO = 'PURCHASE_OUT_OF_SHOPPING_CART';

export interface ItemVenda {
  chave: string;
  transacao: string | null;
  transacaoPai: string | null;
  comprador: string | null;
  produto: string;
  rotulo: RotuloFichas;
  status: StatusItemFichas;
  /** Último evento recebido. */
  evento: string;
  pagamento: string | null;
  pais: string | null;
  /** Aprovação (ms) ou, se não foi paga, o primeiro aviso. */
  quando: number;
  eur: number | null;
  eurSemIva: number | null;
  brl: number | null;
  sck: string | null;
  /** Primeiro reembolso ou chargeback (ms) e primeiro pedido de reembolso (ms), se houve. */
  reembolsoEm: number | null;
  protestoEm: number | null;
}

const num = (v: unknown): number | null => {
  const x = typeof v === 'number' ? v : v === null || v === undefined || v === '' ? NaN : Number(v);
  return Number.isFinite(x) ? x : null;
};
const ms = (e: EventoHotmart): number => Date.parse(e.recebido_em);
const nomeEvento = (e: EventoHotmart): string => (e.evento ?? '').toUpperCase();
/** O sck da venda; '[removido]' é o que a limpeza do webhook põe no lugar de texto com cara de e-mail. */
const sckDoEvento = (e: EventoHotmart): string | null => {
  const s = (e.sck_origem ?? '').trim();
  return s && s !== '[removido]' ? s : null;
};

/** «Testes sem Stress» é produto de verdade, não é teste.
 *  Aviso de teste: evento_id TESTE-, produto de teste, sck TESTE-/teste- ou a encomenda HP1860152461. */
export function ehEventoDeTeste(e: EventoHotmart): boolean {
  const produto = (e.produto ?? '').toLowerCase();
  return (e.evento_id ?? '').startsWith('TESTE-') || produto.startsWith('produto test') || (produto.startsWith('teste') && !produto.startsWith('testes sem stress'))
    || sckDeTeste(e.sck_origem) || (e.transacao !== null && TRANSACOES_DE_TESTE.has(e.transacao));
}

/** Tira os avisos de teste. Um teste leva junto os outros avisos da mesma transação e os bumps ligados a ela (transacao_pai). */
export function semTestes(eventos: EventoHotmart[]): EventoHotmart[] {
  const testes = new Set<string>(TRANSACOES_DE_TESTE);
  for (const e of eventos) if (ehEventoDeTeste(e) && e.transacao) testes.add(e.transacao);
  return eventos.filter((e) => !ehEventoDeTeste(e) && !(e.transacao && testes.has(e.transacao)) && !(e.transacao_pai && testes.has(e.transacao_pai)));
}

/** Dinheiro de um aviso: euros com IVA (full_price), euros sem IVA (price) e o líquido em reais (comissão PRODUCER convertida). */
export function dinheiroDoEvento(e: EventoHotmart): { eur: number | null; eurSemIva: number | null; brl: number | null } {
  // Só vale euro lido do `bruto` (full_price e price). Sem ele, nunca se usa outro campo como se fosse euro.
  const euro = (e.moeda_cheia ?? e.moeda) === 'EUR';
  const cs = Array.isArray(e.comissoes) ? (e.comissoes as Record<string, unknown>[]) : [];
  const produtor = cs.find((c) => c && c.source === 'PRODUCER');
  const conv = produtor?.currency_conversion as Record<string, unknown> | undefined;
  const brl = num(conv?.converted_value);
  const eur = euro ? num(e.eur) : null;
  const sem = euro ? num(e.eur_sem_iva) : null;
  return { eur: eur === null ? null : r2(eur), eurSemIva: sem === null ? null : r2(sem), brl: brl === null ? null : r2(brl) };
}

/** Sem PURCHASE_APPROVED não há venda: o COMPLETE sozinho (fim da garantia, dias depois) e o reembolso de venda anterior à largada ficam de fora. */
function statusFinal(grupo: EventoHotmart[]): StatusItemFichas | null {
  const nomes = grupo.map(nomeEvento);
  if (!nomes.includes('PURCHASE_APPROVED') && nomes.some((n) => n === 'PURCHASE_COMPLETE' || EV_REEMBOLSO.has(n) || n === EV_PEDIDO_REEMBOLSO)) return null;
  if (nomes.some((n) => EV_REEMBOLSO.has(n))) return 'reembolsado';
  if (nomes.includes(EV_PEDIDO_REEMBOLSO)) return 'reembolso_pedido';
  const ultimo = [...grupo].reverse().map(nomeEvento).find((n) => EV_PAGO.has(n) || EV_AGUARDA.has(n) || EV_CANCELA.has(n));
  if (!ultimo) return null;
  return EV_PAGO.has(ultimo) ? 'aprovado' : EV_AGUARDA.has(ultimo) ? 'aguardando' : 'cancelado';
}

/** Instante do primeiro aviso do grupo cujo evento passa no teste. */
const tempoDe = (g: EventoHotmart[], f: (n: string) => boolean): number | null => {
  const e = g.find((x) => f(nomeEvento(x)));
  return e ? ms(e) : null;
};

/** Um item por transação + produto (sem transação, um por aviso). Os avisos de carrinho abandonado não entram. */
export function agruparItens(eventos: EventoHotmart[]): ItemVenda[] {
  const grupos = new Map<string, EventoHotmart[]>();
  const ordenados = [...semTestes(eventos)].sort((a, b) => ms(a) - ms(b) || a.id - b.id);
  for (const e of ordenados) {
    if (nomeEvento(e) === EV_CARRINHO || !e.produto || etapa(e.produto, e.order_bump === true, e.produto_id) === null) continue;
    // Pelo id: o nome do produto muda na Hotmart, e o reembolso com o nome novo tem de cair na mesma venda.
    const chave = e.transacao ? `${e.transacao}|${ehProdutoFichas(e.produto_id) ? e.produto_id : e.produto}` : `aviso:${e.evento_id ?? e.id}`;
    const g = grupos.get(chave);
    if (g) g.push(e); else grupos.set(chave, [e]);
  }
  const itens: ItemVenda[] = [];
  for (const [chave, g] of grupos) {
    const status = statusFinal(g);
    if (!status) continue;
    // A venda nasce na APROVAÇÃO (o primeiro PURCHASE_APPROVED); o COMPLETE depois nunca cria nem move a venda.
    const pago = g.find((e) => nomeEvento(e) === 'PURCHASE_APPROVED');
    const base = pago ?? [...g].reverse().find((e) => EV_AGUARDA.has(nomeEvento(e)) || EV_CANCELA.has(nomeEvento(e))) ?? g[0];
    const bump = g.some((e) => e.order_bump === true);
    const rotulo = etapa(base.produto ?? '', bump, base.produto_id ?? g.find((e) => e.produto_id)?.produto_id);
    if (!rotulo) continue;
    const din = dinheiroDoEvento(base);
    itens.push({
      chave, transacao: base.transacao, transacaoPai: g.find((e) => e.transacao_pai)?.transacao_pai ?? null,
      comprador: g.find((e) => e.comprador)?.comprador ?? null, produto: base.produto ?? '', rotulo, status,
      evento: nomeEvento(g[g.length - 1]), pagamento: base.pagamento ?? g.find((e) => e.pagamento)?.pagamento ?? null,
      pais: g.find((e) => e.pais)?.pais ?? null, quando: ms(pago ?? g[0]), ...din, sck: g.map(sckDoEvento).find((s) => s) ?? null,
      reembolsoEm: tempoDe(g, (n) => EV_REEMBOLSO.has(n)), protestoEm: tempoDe(g, (n) => n === EV_PEDIDO_REEMBOLSO),
    });
  }
  // Bump e upsell nem sempre levam o sck: herdam o do pedido (transacao_pai) ou o do front do mesmo comprador.
  const porTransacao = new Map(itens.filter((i) => i.transacao).map((i) => [i.transacao as string, i]));
  const frontDe = new Map<string, ItemVenda>();
  for (const i of itens) if (i.rotulo === 'Produto Front' && i.comprador && i.sck) frontDe.set(i.comprador, i);
  for (const i of itens) {
    if (i.sck) continue;
    const pai = i.transacaoPai ? porTransacao.get(i.transacaoPai) : undefined;
    i.sck = pai?.sck ?? (i.comprador ? frontDe.get(i.comprador)?.sck ?? null : null);
  }
  return itens;
}

/** Quem abriu o checkout do front e não pagou: um por comprador (ou por aviso, quando a Hotmart não manda o hash).
 *  Sai quem tem front aprovado depois do abandono (mesmo comprador ou mesma transação). */
export function abandonosDoCheckout(eventos: EventoHotmart[]): EventoHotmart[] {
  const fronts = agruparItens(eventos).filter((i) => i.rotulo === 'Produto Front' && i.status !== 'aguardando' && i.status !== 'cancelado');
  const vistos = new Set<string>();
  const saida: EventoHotmart[] = [];
  const ordenados = [...semTestes(eventos)].sort((a, b) => ms(a) - ms(b) || a.id - b.id);
  for (const e of ordenados) {
    if (nomeEvento(e) !== EV_CARRINHO || etapa(e.produto ?? '', false, e.produto_id) !== 'Produto Front') continue;
    const k = e.comprador ? `${e.comprador}|${e.produto}` : `aviso:${e.evento_id ?? e.id}`;
    if (vistos.has(k)) continue; // vale o primeiro abandono de cada comprador
    vistos.add(k);
    const pagouDepois = fronts.some((i) => i.quando >= ms(e) && ((e.comprador && i.comprador === e.comprador) || (e.transacao && i.transacao === e.transacao)));
    if (!pagouDepois) saida.push(e);
  }
  return saida;
}
