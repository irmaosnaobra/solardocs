// ─────────────────────────────────────────────────────────────────────────────
// A LINHA DO KIT INTEIRO NA COMPRA (19/11/2026). PURO. A nota que vem com UMA linha de kit ("GERADOR FOTOVOLTAICO 3,10 kWp") confirma o orçamento do mesmo fornecedor
// (`absorverLinhaKit`), e a obra já gravada com essa linha lida como placa é curada ao normalizar (`curarObraGravada`). Só tipos de `jornadaObra`: sem ciclo com `compraLeitura`.
// ─────────────────────────────────────────────────────────────────────────────
import type { DocumentoCompra, ItemCompra, ObraPrivada } from './jornadaObra';
import { repartirCentavos } from './repartirCentavos';
import { ehLinhaKit } from './compraTexto';

const semAcentoTxt = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const RE_CNPJ = /\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/;
const cnpjDe = (t: string): string => { const m = RE_CNPJ.exec(t); return m ? m[0].replace(/\D/g, '') : ''; };
/** As palavras que não distinguem uma empresa da outra (forma jurídica, ramo, artigos). */
const GENERICAS = new Set(['ltda', 'me', 'epp', 'eireli', 'sa', 'cia', 'comercio', 'importacao', 'exportacao', 'distribuicao', 'distribuidora', 'industria', 'equipamentos',
  'solar', 'energia', 'energias', 'eletrica', 'materiais', 'de', 'da', 'do', 'das', 'dos', 'e']);
export const distintivas = (t: string): string[] =>
  semAcentoTxt(t).replace(new RegExp(RE_CNPJ.source, 'g'), ' ').replace(/\bs[./]a\b/g, ' sa ').split(/[^a-z0-9]+/).filter((w) => !!w && !GENERICAS.has(w));
/**
 * O mesmo fornecedor. Os dois com CNPJ: decide só pelo CNPJ. Senão, pelas palavras DISTINTIVAS do nome (sem acento, pontuação nem palavras genéricas): casa se os conjuntos
 * são iguais e não vazios, ou se juntas dão o mesmo texto ("SHAKTISUN" = "SHAKTI SUN"). Nome só de palavras genéricas nunca casa.
 */
export function mesmoFornecedor(a: string, b: string): boolean {
  const ca = cnpjDe(a); const cb = cnpjDe(b);
  if (ca && cb) return ca === cb;
  const da = distintivas(a); const db = distintivas(b);
  if (!da.length || !db.length) return false;
  if ([...new Set(da)].sort().join(' ') === [...new Set(db)].sort().join(' ')) return true;
  return da.join('') === db.join('');
}

/** O item "pendente" de um orçamento: veio de um orçamento (o documento dele, ou o sinal do próprio item quando o documento saiu da lista) e NÃO tem compra. O tique de comprado à mão não tira
 *  o item daqui (a equipe marca antes de a nota chegar). Item que já tem `compra_id` nunca é tocado. */
function pendenteDeOrcamento(i: ItemCompra, docs: readonly DocumentoCompra[]): boolean {
  if (i.compra_id || !i.documento_id) return false;
  const d = docs.find((x) => x.id === i.documento_id);
  return d ? d.tipo === 'orcamento' : i.origem === 'arquivo';
}

export interface AlvoDaLinhaKit {
  /** O fornecedor do documento (o nome, com o CNPJ se vier no texto). */
  fornecedor: string; compraId: string; documentoId: string; data: string | null;
  /** O total do documento inteiro (`null` = não leu), o que as OUTRAS linhas dele somam e o valor da(s) linha(s)-kit. */
  totalCentavos: number | null; outrasCentavos: number; valorLinhaKitCentavos: number | null;
}
/**
 * PURO. A nota (ou pedido) veio com UMA linha de kit sem par. Escolhe UM orçamento do mesmo fornecedor com itens pendentes (sem compra): o de total igual ao da nota (±1%, o mais
 * perto); sem nenhum igual, o único orçamento do fornecedor com pendentes; senão não absorve. Os itens pendentes dele viram comprados por esta compra (comprado, `compra_id`, o documento
 * religado à nota) e o `valor_centavos` é a base repartida (o total do documento menos as outras linhas; se der zero ou não houver total, o valor da linha-kit), na proporção do orçado
 * (se todos têm) ou da quantidade, fechando no centavo. Devolve os itens novos e quantos foram absorvidos (0 = a linha-kit deve entrar como item). Idempotente: o item que ganhou
 * compra não é mais pendente. Também serve para corrigir uma obra já gravada.
 */
export function absorverLinhaKit(itens: readonly ItemCompra[], docs: readonly DocumentoCompra[], alvo: AlvoDaLinhaKit): { itens: ItemCompra[]; absorvidos: number } {
  const grupos = new Map<string, ItemCompra[]>();
  for (const i of itens) if (pendenteDeOrcamento(i, docs)) grupos.set(i.documento_id, [...(grupos.get(i.documento_id) ?? []), i]);
  const doFornecedor = [...grupos].filter(([id, its]) => mesmoFornecedor(docs.find((d) => d.id === id)?.fornecedor ?? '', alvo.fornecedor) || its.some((i) => !!i.fornecedor && mesmoFornecedor(i.fornecedor, alvo.fornecedor)));
  const ref = alvo.totalCentavos !== null && alvo.totalCentavos > 0 ? alvo.totalCentavos : alvo.valorLinhaKitCentavos !== null && alvo.valorLinhaKitCentavos > 0 ? alvo.valorLinhaKitCentavos : null;
  const totalDoOrc = ([id, its]: [string, ItemCompra[]]): number => docs.find((d) => d.id === id)?.total_centavos ?? its.reduce((s, i) => s + (i.orcado_centavos ?? 0), 0);
  let escolhido: [string, ItemCompra[]] | null = null;
  if (ref !== null) {
    let melhor = Infinity;
    for (const g of doFornecedor) {
      const dif = Math.abs(totalDoOrc(g) - ref);
      if (dif <= ref * 0.01 && dif < melhor) { melhor = dif; escolhido = g; }
    }
  }
  if (!escolhido && doFornecedor.length === 1) escolhido = doFornecedor[0];
  if (!escolhido) return { itens: itens.map((i) => ({ ...i })), absorvidos: 0 };
  const quais = escolhido[1];
  const liquido = alvo.totalCentavos !== null ? alvo.totalCentavos - alvo.outrasCentavos : 0;
  const base = liquido > 0 ? liquido : alvo.valorLinhaKitCentavos !== null && alvo.valorLinhaKitCentavos > 0 ? alvo.valorLinhaKitCentavos : null;
  const pesos = quais.every((i) => (i.orcado_centavos ?? 0) > 0) ? quais.map((i) => i.orcado_centavos as number) : quais.map((i) => i.quantidade ?? 0);
  const valores = base !== null ? repartirCentavos(base, pesos) : quais.map((i) => i.valor_centavos ?? i.orcado_centavos);
  const novos = new Map(quais.map((i, k) => [i.id, valores[k]]));
  return {
    itens: itens.map((i) => (novos.has(i.id)
      ? { ...i, comprado: true, compra_id: alvo.compraId, documento_id: alvo.documentoId, valor_centavos: novos.get(i.id) ?? null, data: i.data ?? alvo.data }
      : { ...i })),
    absorvidos: quais.length,
  };
}

/**
 * A CURA da obra já gravada (roda ao normalizar a obra, de novo e de novo: idempotente e determinística). O item `modulo` com `compra_id`, lido de documento (`origem` 'arquivo'),
 * de quantidade 1 e cuja descrição é linha-kit ("GERADOR FOTOVOLTAICO 3,10 kWp") foi lido como placa. Absorve no orçamento do mesmo fornecedor pelas mesmas regras da leitura nova (o
 * "total da nota" é o do documento ligado àquela compra) e some como item; sem orçamento para absorver, só troca o tipo para 'outro'. Devolve também, para cada linha-kit removida, os ids
 * dos itens que a substituíram (a Logística guarda ids de itens nas cargas).
 */
export function curarLinhaKitGravada(c: ObraPrivada['compra']): { compra: ObraPrivada['compra']; trocas: Map<string, string[]> } {
  const ehKitLido = (i: ItemCompra): boolean => i.tipo === 'modulo' && !!i.compra_id && i.origem === 'arquivo' && i.quantidade === 1 && ehLinhaKit(i.descricao);
  const ids = c.itens.filter(ehKitLido).map((i) => i.id);
  const trocas = new Map<string, string[]>();
  if (!ids.length) return { compra: c, trocas };
  let itens = c.itens.map((i) => ({ ...i }));
  for (const id of ids) {
    const kit = itens.find((i) => i.id === id)!;
    const compraId = kit.compra_id as string;
    const ds = c.documentos.filter((d) => d.compra_id === compraId && d.tipo !== 'orcamento' && d.tipo !== 'comprovante' && (d.total_centavos ?? 0) > 0);
    const d = [...ds].reverse().find((x) => x.tipo === 'nota_fiscal') ?? ds[ds.length - 1];
    const r = absorverLinhaKit(itens, c.documentos, {
      fornecedor: c.compras.find((x) => x.id === compraId)?.fornecedor || kit.fornecedor || d?.fornecedor || '', compraId, documentoId: d?.id ?? kit.documento_id, data: kit.data,
      totalCentavos: d?.total_centavos ?? null, valorLinhaKitCentavos: kit.valor_centavos,
      outrasCentavos: itens.filter((i) => i.compra_id === compraId && i.id !== id).reduce((s, i) => s + (i.valor_centavos ?? 0), 0),
    });
    if (r.absorvidos > 0) {
      trocas.set(id, r.itens.filter((x, k) => x.id !== id && itens[k].compra_id !== x.compra_id).map((x) => x.id));
      itens = r.itens.filter((i) => i.id !== id);
    } else {
      itens = itens.map((i) => (i.id === id ? { ...i, tipo: 'outro' as const } : i));
    }
  }
  return { compra: { ...c, itens }, trocas };
}

/** A cura com a obra inteira à vista: além da Compra, troca o id da linha-kit removida pelos ids dos itens que a substituíram em cada carga da Logística (sem duplicar), para o kit continuar nas cargas. */
export function curarObraGravada(p: ObraPrivada): ObraPrivada {
  const { compra, trocas } = curarLinhaKitGravada(p.compra);
  if (compra === p.compra) return p;
  if (!trocas.size) return { ...p, compra };
  const trocar = (ids: readonly string[]): string[] => {
    const out: string[] = [];
    for (const id of ids) for (const novo of trocas.get(id) ?? [id]) if (!out.includes(novo)) out.push(novo);
    return out;
  };
  const cargas = p.logistica.cargas.map((cg) => (cg.itens.some((id) => trocas.has(id)) || cg.conferencia.itens_ok.some((id) => trocas.has(id))
    ? { ...cg, itens: trocar(cg.itens), conferencia: { ...cg.conferencia, itens_ok: trocar(cg.conferencia.itens_ok) } } : cg));
  return { ...p, compra, logistica: { ...p.logistica, cargas } };
}
