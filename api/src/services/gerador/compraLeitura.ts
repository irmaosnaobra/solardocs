// ─────────────────────────────────────────────────────────────────────────────
// A COMPRA LIDA SOZINHA (19/11/2026): PURO. Recebe o que a leitura achou num arquivo (orçamento, pedido ou nota fiscal) e devolve o `obra.json` novo.
// Regras:
//   - item que já existe (mesmo tipo e modelo parecido, como o kit que veio da proposta) recebe SÓ os campos vazios; nunca sobrescreve;
//   - item novo entra com origem 'arquivo' e `lido_de` = o nome do arquivo;
//   - NOTA FISCAL ou PEDIDO marcam os itens como COMPRADOS, ligam o documento ao item e criam a compra (fornecedor, data, nota); o valor da linha
//     vai para `valor_centavos`. Se os itens que o documento casa já estão numa compra (o pedido que chega com a nota), a nota PENDURA nessa compra: não nasce outra;
//     o item já comprado em outra compra (a 2ª nota do mesmo modelo) não é somado nem preenchido: a linha da nota entra à parte, com a sua quantidade;
//   - ORÇAMENTO só preenche fornecedor e o valor "orçado" (`orcado_centavos`): não marca comprado, não cria compra;
//   - a linha do KIT inteiro ("GERADOR FOTOVOLTAICO 3,10 kWp") sem par na obra, quando há um ORÇAMENTO do mesmo fornecedor com itens sem compra (total igual ao da nota, ou o único), CONFIRMA esse
//     orçamento: os itens dele entram nesta compra (`absorverLinhaKit`) e a linha não vira item. Sem orçamento do fornecedor, entra como item 'outro' (não é placa);
//   - o mesmo arquivo (sha256) nunca é aplicado duas vezes.
// Sem banco e sem relógio (o `agora` e o gerador de id entram por parâmetro).
// ─────────────────────────────────────────────────────────────────────────────
import { UNIDADES_ITEM, itensIniciais, type CompraObra, type DocumentoCompra, type ItemCompra, type ObraPrivada } from './jornadaObra';
import { ehKit } from './compraKit';
import { repartirCentavos } from './repartirCentavos';
import { ehLinhaKit, itemParecidoCom, marcaDaDescricao, potenciaDaDescricao, tipoDaDescricao } from './compraTexto';

export type TipoDocumento = DocumentoCompra['tipo'];
export interface ItemLido {
  descricao: string; quantidade: number | null; unidade: string; valor_unitario_centavos: number | null; valor_total_centavos: number | null;
}
export interface DocLido {
  tipo: TipoDocumento; fornecedor: string; numero: string; chave: string | null; data: string | null; total_centavos: number | null;
  itens: ItemLido[]; origem: 'xml' | 'ia';
}
export interface ArquivoLido { nome: string; sha256: string; path: string }
type EquipDaProposta = Parameters<typeof itensIniciais>[0];
export interface ContextoMescla {
  por: string; agora: string; novoId: (prefixo: string) => string; nfId?: string; /** o id da compra, quando o registro da nota já o usou */ compraId?: string;
  /** O kit da proposta (módulo e inversor): com a lista de itens VAZIA, a 1ª leitura parte dele (o kit previsto recebe os campos vazios e vira comprado), não de itens "novos". */
  equip?: EquipDaProposta;
}
export interface ResumoMescla {
  documento_id: string; tipo: TipoDocumento; compra_id: string | null;
  /** Itens que já existiam e ganharam campos vazios. */
  atualizados: number; novos: number; marcados_comprados: number; descartados: number;
}

const MAX_ITENS = 80;
const MAX_COMPRAS = 20;
const MAX_DOCUMENTOS = 40;
/** Os anexos sem leitura (itens 0) têm teto próprio: não expulsam documento lido e a lista não cresce sem limite. */
const MAX_ANEXOS_SEM_LEITURA = 40;
function limitarDocumentos(docs: DocumentoCompra[]): DocumentoCompra[] {
  const lidos = new Set(docs.filter((d) => d.itens !== 0).slice(-MAX_DOCUMENTOS));
  const anexos = new Set(docs.filter((d) => d.itens === 0).slice(-MAX_ANEXOS_SEM_LEITURA));
  return docs.filter((d) => lidos.has(d) || anexos.has(d));
}

/** O tipo do documento a partir do que a leitura disse: XML é sempre nota; a IA diz nota_fiscal, cupom, pedido, orcamento ou outro (outro vale como orçamento: não marca comprado). */
export function tipoDoDocumento(lida: { tipo?: string; origem?: string }): TipoDocumento {
  if (lida.origem === 'xml') return 'nota_fiscal';
  const t = String(lida.tipo ?? '').toLowerCase();
  if (t === 'nota_fiscal' || t === 'cupom') return 'nota_fiscal';
  if (t === 'pedido') return 'pedido';
  return 'orcamento';
}

const valorDaLinha = (i: ItemLido): number | null => {
  if (i.valor_total_centavos !== null && i.valor_total_centavos > 0) return i.valor_total_centavos;
  if (i.valor_unitario_centavos && i.quantidade) return Math.round(i.valor_unitario_centavos * i.quantidade);
  return null;
};
const unidadeDe = (u: string): ItemCompra['unidade'] => UNIDADES_ITEM.find((x) => x === u.trim().toLowerCase()) ?? 'un';

/** Os campos vazios do item que o item lido preenche. Devolve o item novo e se algo mudou. */
function preencher(ex: ItemCompra, l: ItemLido, doc: DocLido, arq: ArquivoLido, docId: string, compraId: string | null, docs: readonly DocumentoCompra[]): { item: ItemCompra; mudou: boolean; marcou: boolean } {
  const tipo = tipoDaDescricao(l.descricao);
  const pot = potenciaDaDescricao(l.descricao);
  const valor = valorDaLinha(l);
  const compra = doc.tipo !== 'orcamento';
  const novo: ItemCompra = { ...ex };
  if (novo.quantidade === null && l.quantidade) novo.quantidade = l.quantidade;
  if (!novo.marca) novo.marca = marcaDaDescricao(l.descricao);
  if (!novo.modelo && ehKit({ tipo })) novo.modelo = l.descricao.slice(0, 80);
  if (novo.potencia_w === null && tipo === 'modulo' && pot.w) novo.potencia_w = pot.w;
  if (novo.potencia_kw === null && tipo === 'inversor' && pot.kw) novo.potencia_kw = pot.kw;
  if (!novo.fornecedor) novo.fornecedor = doc.fornecedor.slice(0, 80);
  if (!novo.lido_de) novo.lido_de = arq.nome.slice(0, 120);
  if (compra) {
    if (novo.valor_centavos === null && valor !== null) novo.valor_centavos = valor;
    if (!novo.data && doc.data) novo.data = doc.data;
    if (!novo.compra_id && compraId) novo.compra_id = compraId;
    if (!novo.documento_id || docs.find((d) => d.id === ex.documento_id)?.tipo === 'orcamento') novo.documento_id = docId;
  } else {
    if (novo.orcado_centavos === null && valor !== null) novo.orcado_centavos = valor;
    if (!novo.documento_id) novo.documento_id = docId;
  }
  const marcou = compra && !novo.comprado;
  if (marcou) novo.comprado = true;
  return { item: novo, mudou: JSON.stringify(novo) !== JSON.stringify(ex), marcou };
}

function itemNovo(l: ItemLido, doc: DocLido, arq: ArquivoLido, docId: string, compraId: string | null, ctx: ContextoMescla): ItemCompra {
  const tipo = tipoDaDescricao(l.descricao);
  const pot = potenciaDaDescricao(l.descricao);
  const valor = valorDaLinha(l);
  const compra = doc.tipo !== 'orcamento';
  return {
    id: ctx.novoId('i'), origem: 'arquivo', tipo, descricao: l.descricao.slice(0, 120), quantidade: l.quantidade && l.quantidade > 0 ? l.quantidade : null,
    unidade: unidadeDe(l.unidade), marca: marcaDaDescricao(l.descricao), modelo: ehKit({ tipo }) ? l.descricao.slice(0, 80) : '',
    potencia_w: tipo === 'modulo' ? pot.w : null, potencia_kw: tipo === 'inversor' ? pot.kw : null,
    garantia_fabricacao_anos: null, garantia_desempenho_anos: null, garantia_anos: null,
    compra_id: compra ? compraId : null, fornecedor: doc.fornecedor.slice(0, 80), valor_centavos: compra ? valor : null, data: compra ? doc.data : null, etapa: 4,
    criado_por: ctx.por, criado_em: ctx.agora, comprado: compra, orcado_centavos: compra ? null : valor, lido_de: arq.nome.slice(0, 120), documento_id: docId, serie: '',
  };
}

/** O sha já foi lido nesta obra? (a decisão de não ler de novo vale antes de gastar a IA) */
export const jaLido = (p: ObraPrivada, sha256: string): boolean => p.compra.documentos.some((d) => d.sha256 === sha256 && !ehAnexoSemLeitura(d));

/**
 * O arquivo anexado cuja leitura falhou (foto ruim, IA fora do ar, sem itens): fica guardado como documento da compra, SEM itens (`itens: 0`), para o
 * portão da Compra contar "documento ligado" sem travar quem não pode digitar. O tipo é o mais neutro da união (`orcamento`); a tela e o relatório o
 * chamam de "documento anexado". Um anexo destes vale para a obra toda (não está preso a um item), e uma leitura boa do mesmo arquivo o substitui.
 */
export const ehAnexoSemLeitura = (d: Pick<DocumentoCompra, 'itens'>): boolean => d.itens === 0;
export function anexarSemLeitura(p: ObraPrivada, arq: ArquivoLido, ctx: Pick<ContextoMescla, 'por' | 'agora' | 'novoId'>): ObraPrivada {
  if (p.compra.documentos.some((d) => d.sha256 === arq.sha256)) return p;
  const documento: DocumentoCompra = {
    id: ctx.novoId('d'), tipo: 'orcamento', nome: arq.nome.slice(0, 120), sha256: arq.sha256, path: arq.path, fornecedor: '', numero: '', data: null,
    total_centavos: null, itens: 0, origem: 'ia', compra_id: null, em: ctx.agora, por: ctx.por,
  };
  return { ...p, compra: { ...p.compra, documentos: limitarDocumentos([...p.compra.documentos, documento]) } };
}

// ── A nota que vem como UMA linha de kit e confirma o orçamento do mesmo fornecedor ─────────────────────────────────────────────────────────────────
const semAcentoTxt = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const RE_CNPJ = /\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/;
const cnpjDe = (t: string): string => { const m = RE_CNPJ.exec(t); return m ? m[0].replace(/\D/g, '') : ''; };
/** As palavras que não distinguem uma empresa da outra (forma jurídica, ramo, artigos). */
const GENERICAS = new Set(['ltda', 'me', 'epp', 'eireli', 'sa', 'cia', 'comercio', 'importacao', 'exportacao', 'distribuicao', 'distribuidora', 'industria', 'equipamentos',
  'solar', 'energia', 'energias', 'eletrica', 'materiais', 'de', 'da', 'do', 'das', 'dos', 'e']);
const distintivas = (t: string): string[] =>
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
    const ds = c.documentos.filter((d) => d.compra_id === compraId && d.tipo !== 'orcamento' && (d.total_centavos ?? 0) > 0);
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

const alvoDe = (itens: readonly ItemCompra[], usados: ReadonlySet<string>, l: ItemLido): number => {
  const tipo = tipoDaDescricao(l.descricao);
  return itens.findIndex((i) => !usados.has(i.id) && i.tipo === tipo && itemParecidoCom(i, l.descricao));
};

/** A compra ainda aceita este documento? Nota: só a que não tem nota. Pedido: só a que não tem outro pedido. */
const cabeNaCompra = (p: ObraPrivada, c: CompraObra, doc: DocLido): boolean =>
  doc.tipo === 'nota_fiscal' ? !c.nota : !p.compra.documentos.some((d) => d.compra_id === c.id && d.tipo === 'pedido');

/**
 * A compra que já existe e a que este documento pertence: a dos itens que ele casa (o pedido que criou a compra e agora chega a nota da MESMA compra).
 * Orçamento não tem compra. Compra que já tem nota (ou pedido) fica de fora: é outra compra.
 */
export function compraExistenteDoDocumento(p: ObraPrivada, doc: DocLido): string | null {
  if (doc.tipo === 'orcamento') return null;
  const usados = new Set<string>();
  for (const l of doc.itens.slice(0, 60)) {
    if (!l.descricao.trim()) continue;
    const k = alvoDe(p.compra.itens, usados, l);
    if (k < 0) continue;
    const it = p.compra.itens[k];
    usados.add(it.id);
    const c = it.comprado && it.compra_id ? p.compra.compras.find((x) => x.id === it.compra_id) : undefined;
    if (c && cabeNaCompra(p, c, doc)) return c.id;
  }
  return null;
}

/** A compra vazia com o kit da proposta já semeado (origem 'proposta', não comprado). Com itens, ou sem proposta, devolve a mesma obra. */
export function semearKitDaProposta(p: ObraPrivada, ctx: Pick<ContextoMescla, 'por' | 'agora' | 'novoId' | 'equip'>): ObraPrivada {
  if (p.compra.itens.length > 0 || !ctx.equip) return p;
  const kit = itensIniciais(ctx.equip).map((i): ItemCompra => ({ ...i, id: ctx.novoId('i'), criado_por: ctx.por, criado_em: ctx.agora }));
  return kit.length ? { ...p, compra: { ...p.compra, itens: kit } } : p;
}

export function aplicarDocumentoNaCompra(p0: ObraPrivada, doc: DocLido, arq: ArquivoLido, ctx: ContextoMescla): { privada: ObraPrivada; resumo: ResumoMescla } | { repetido: true } {
  if (jaLido(p0, arq.sha256)) return { repetido: true };
  const p = semearKitDaProposta(p0, ctx);
  const docId = ctx.novoId('d');
  const compra = doc.tipo !== 'orcamento';
  let compras: CompraObra[] = [...p.compra.compras];
  let compraId: string | null = null;
  if (compra) {
    // A compra que já existe (a dos itens que o documento casa; ou a que a rota já registrou) recebe a nota: nunca nascem duas compras para a mesma compra.
    const reusada = ctx.compraId ? (compras.some((c) => c.id === ctx.compraId) ? ctx.compraId : null) : compraExistenteDoDocumento(p, doc);
    if (reusada) {
      compraId = reusada;
      compras = compras.map((c) => (c.id !== reusada ? c : {
        ...c, fornecedor: c.fornecedor || doc.fornecedor.slice(0, 80), data: c.data ?? doc.data,
        ...(doc.tipo === 'nota_fiscal' && !c.nota ? { nota_chega: 'anexada' as const, nota: { path: arq.path, sha256: arq.sha256, numero: doc.numero.slice(0, 40), chave: doc.chave ?? '', nf_id: ctx.nfId ?? '' } } : {}),
      }));
    } else if (compras.length < MAX_COMPRAS) {
      compraId = ctx.compraId ?? ctx.novoId('c');
      compras.push({
        id: compraId, fornecedor: doc.fornecedor.slice(0, 80), cidade: '', data: doc.data, forma: '', nota_chega: 'anexada',
        nota: doc.tipo === 'nota_fiscal' ? { path: arq.path, sha256: arq.sha256, numero: doc.numero.slice(0, 40), chave: doc.chave ?? '', nf_id: ctx.nfId ?? '' } : null,
      });
    }
  }
  const itens: ItemCompra[] = p.compra.itens.map((i) => ({ ...i }));
  const usados = new Set<string>();
  const linhasKit: ItemLido[] = [];
  const resumo: ResumoMescla = { documento_id: docId, tipo: doc.tipo, compra_id: compraId, atualizados: 0, novos: 0, marcados_comprados: 0, descartados: 0 };
  for (const l of doc.itens.slice(0, 60)) {
    if (!l.descricao.trim()) continue;
    const alvo = alvoDe(itens, usados, l);
    // O item que já foi comprado em OUTRA compra (a segunda nota do mesmo modelo) não é preenchido nem somado: a linha desta nota entra à parte, com a sua quantidade.
    const deOutraCompra = alvo >= 0 && compraId !== null && itens[alvo].comprado && !!itens[alvo].compra_id && itens[alvo].compra_id !== compraId;
    if (alvo >= 0 && !deOutraCompra) {
      const r = preencher(itens[alvo], l, doc, arq, docId, compraId, p.compra.documentos);
      usados.add(r.item.id);
      itens[alvo] = r.item;
      if (r.mudou) resumo.atualizados++;
      if (r.marcou) resumo.marcados_comprados++;
    } else if (compra && compraId && ehLinhaKit(l.descricao)) {
      linhasKit.push(l);   // decidida depois do laço: confirma o orçamento do fornecedor ou entra como item
    } else if (itens.length >= MAX_ITENS) {
      resumo.descartados++;
    } else {
      const novo = itemNovo(l, doc, arq, docId, compraId, ctx);
      usados.add(novo.id);
      itens.push(novo);
      resumo.novos++;
      if (novo.comprado) resumo.marcados_comprados++;
    }
  }
  if (linhasKit.length && compraId) {
    // Nota-kit confirma o orçamento do mesmo fornecedor: o total do documento (menos as outras linhas dele) reparte-se entre os itens orçados.
    const valorKit = linhasKit.reduce((s, l) => s + (valorDaLinha(l) ?? 0), 0);
    const outras = doc.itens.slice(0, 60).filter((l) => l.descricao.trim() && !linhasKit.includes(l)).reduce((s, l) => s + (valorDaLinha(l) ?? 0), 0);
    const ab = absorverLinhaKit(itens, p.compra.documentos, {
      fornecedor: doc.fornecedor, compraId, documentoId: docId, data: doc.data, totalCentavos: doc.total_centavos, outrasCentavos: outras, valorLinhaKitCentavos: valorKit > 0 ? valorKit : null,
    });
    if (ab.absorvidos > 0) {
      itens.splice(0, itens.length, ...ab.itens);
      resumo.atualizados += ab.absorvidos;
      resumo.marcados_comprados += ab.absorvidos;
    } else {
      for (const l of linhasKit) {
        if (itens.length >= MAX_ITENS) { resumo.descartados++; continue; }
        const novo = itemNovo(l, doc, arq, docId, compraId, ctx);
        itens.push(novo);
        resumo.novos++;
        if (novo.comprado) resumo.marcados_comprados++;
      }
    }
  }
  const documento: DocumentoCompra = {
    id: docId, tipo: doc.tipo, nome: arq.nome.slice(0, 120), sha256: arq.sha256, path: arq.path, fornecedor: doc.fornecedor.slice(0, 80), numero: doc.numero.slice(0, 40),
    data: doc.data, total_centavos: doc.total_centavos, itens: Math.min(doc.itens.length, 200), origem: doc.origem, compra_id: compraId, em: ctx.agora, por: ctx.por,
  };
  return { privada: { ...p, compra: { itens, compras, documentos: limitarDocumentos([...p.compra.documentos.filter((d) => !(ehAnexoSemLeitura(d) && d.sha256 === arq.sha256)), documento]) } }, resumo };
}
