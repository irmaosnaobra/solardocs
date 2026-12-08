// ─────────────────────────────────────────────────────────────────────────────
// A IDENTIDADE DO ITEM VEM DO DOCUMENTO (07/12/2026). PURO. O equipamento final é o COMPRADO: quando uma linha de orçamento, pedido ou nota casa com um item que já
// existe, o documento troca os campos de IDENTIDADE do item (descricao, modelo, marca, potencia_w, potencia_kw). Valores, quantidade, compra, orçado e documento NÃO
// são daqui: continuam "só preenche o que está vazio" (`compraLeitura.ts`). Sem banco e sem relógio.
// Precedência (quem manda na identidade):
//   - identidade ainda da PROPOSTA (origem 'proposta', sem `identidade_de`): qualquer documento troca;
//   - identidade que já veio de OUTRO documento: só nota ou pedido (compra) troca; orçamento não;
//   - linha do kit inteiro ("GERADOR FOTOVOLTAICO 3,10 kWp") nunca troca identidade de nada;
//   - item digitado à mão ou de lista (origem manual, lista, nota) não é tocado.
// `identidade_de` guarda o id do documento que deu a identidade ('' = nunca trocada).
// ─────────────────────────────────────────────────────────────────────────────
import type { DocumentoCompra, ItemCompra, ObraPrivada } from './jornadaObra';
import { ehKit } from './compraKit';
import { ehKitDaLinha, itemParecidoCom, marcaDaLinha, modeloDaLinha, potenciaDaLinha, tipoDaLinha, type LinhaTexto } from './compraTexto';

/** O que a reaplicação precisa de uma linha lida: a descrição e, quando a IA leu, tipo, marca, modelo e potência (os .ia.json antigos só têm a descrição). */
export type LinhaDeDocumento = LinhaTexto;

/** O documento que deu a identidade do item: o gravado, ou (item lido de arquivo, de antes do campo) o documento ligado a ele. '' = identidade da proposta ou digitada. */
export const documentoDaIdentidade = (i: Pick<ItemCompra, 'identidade_de' | 'origem' | 'documento_id'>): string =>
  i.identidade_de || (i.origem === 'arquivo' ? i.documento_id : '');

const limpo = (t: string): string => t.replace(/\s+/g, ' ').trim();

/**
 * O item com a identidade da linha, ou o MESMO objeto quando a precedência não deixa trocar (ou nada mudaria). `docTipo` é o tipo do documento da linha.
 * Marca: a da linha; se a linha não tem marca reconhecível, mantém a que o item já tinha (marca preenchida nunca é trocada por vazia, em nenhum caso).
 * Potência: a da linha quando houver (placa em W, inversor em kW), senão a que já estava.
 */
export function aplicarIdentidade(ex: ItemCompra, l: LinhaDeDocumento, docId: string, docTipo: DocumentoCompra['tipo']): ItemCompra {
  if (!l.descricao.trim() || ehKitDaLinha(l)) return ex;
  const fonte = documentoDaIdentidade(ex);
  if (fonte === docId) return ex;
  if (fonte === '' ? ex.origem !== 'proposta' : docTipo === 'orcamento') return ex;
  const tipo = tipoDaLinha(l);
  const pot = potenciaDaLinha(l);
  const texto = limpo(l.descricao);
  const modelo = modeloDaLinha(l);
  const novo: ItemCompra = {
    ...ex, identidade_de: docId, descricao: texto.slice(0, 120), modelo: ehKit({ tipo }) ? (modelo || texto.slice(0, 80)) : (modelo || ex.modelo),
    marca: marcaDaLinha(l) || ex.marca,
    potencia_w: tipo === 'modulo' && pot.w ? pot.w : ex.potencia_w, potencia_kw: tipo === 'inversor' && pot.kw ? pot.kw : ex.potencia_kw,
  };
  return JSON.stringify(novo) === JSON.stringify(ex) ? ex : novo;
}

/** O item está ligado a este documento? Pelo `documento_id`, pelo nome do arquivo lido ou (nota e pedido) pela compra do documento. */
const ligadoAoDocumento = (i: ItemCompra, d: DocumentoCompra): boolean =>
  i.documento_id === d.id || (!!i.lido_de && i.lido_de === d.nome) || (d.tipo !== 'orcamento' && !!d.compra_id && i.compra_id === d.compra_id);

/**
 * A cura da obra já gravada, para UM documento (o chamador marca `identidade_v2` e grava). Cada linha do documento (menos a linha-kit) casa com UM item ligado a ele, do mesmo
 * tipo e de modelo parecido, e troca a identidade pela precedência de `aplicarIdentidade`. Nunca cria nem remove item e nunca mexe em valor, quantidade, compra, orçado ou
 * documento. Idempotente: rodar de novo com as mesmas linhas devolve a mesma obra (o mesmo objeto, se nada mudou).
 */
export function reaplicarIdentidade(compra: ObraPrivada['compra'], doc: DocumentoCompra, linhas: readonly LinhaDeDocumento[]): ObraPrivada['compra'] {
  const itens = [...compra.itens];
  const usados = new Set<string>();
  let mudou = false;
  for (const l of linhas.slice(0, 60)) {
    if (!l.descricao.trim() || ehKitDaLinha(l)) continue;
    const tipo = tipoDaLinha(l);
    const comMarca = `${l.marca ?? ''} ${l.modelo ?? ''} ${l.descricao}`;
    const k = itens.findIndex((i) => !usados.has(i.id) && i.tipo === tipo && ligadoAoDocumento(i, doc) && (itemParecidoCom(i, l.descricao) || itemParecidoCom(i, comMarca)));
    if (k < 0) continue;
    usados.add(itens[k].id);
    const novo = aplicarIdentidade(itens[k], l, doc.id, doc.tipo);
    if (novo !== itens[k]) { itens[k] = novo; mudou = true; }
  }
  return mudou ? { ...compra, itens } : compra;
}

/** As linhas do `.ia.json` (`nota.itens`, o que a leitura guardou) no formato que a reaplicação usa. Sem itens = lista vazia. */
export function linhasDaLeitura(leitura: Record<string, unknown> | null): LinhaDeDocumento[] {
  const nota = leitura && typeof leitura.nota === 'object' && leitura.nota ? leitura.nota as Record<string, unknown> : null;
  const itens = nota && Array.isArray(nota.itens) ? nota.itens as Array<Record<string, unknown>> : [];
  const txt = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return itens.map((i) => ({
    descricao: String(i?.descricao ?? '').trim(), tipo: txt(i?.tipo), marca: txt(i?.marca), modelo: txt(i?.modelo), potencia_w: num(i?.potencia_w), potencia_kw: num(i?.potencia_kw),
  })).filter((l) => l.descricao);
}

/** A ordem da cura: orçamento, depois pedido, depois nota (a nota manda por último); dentro do tipo, a ordem em que foram anexados. */
export const ordemDaCura = (docs: readonly DocumentoCompra[]): DocumentoCompra[] => {
  const peso = (d: DocumentoCompra): number => (d.tipo === 'orcamento' ? 0 : d.tipo === 'pedido' ? 1 : 2);
  return docs.map((d, k) => ({ d, k })).sort((a, b) => peso(a.d) - peso(b.d) || a.k - b.k).map((x) => x.d);
};
