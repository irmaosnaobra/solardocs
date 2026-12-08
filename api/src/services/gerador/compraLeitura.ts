// ─────────────────────────────────────────────────────────────────────────────
// A COMPRA LIDA SOZINHA (19/11/2026): PURO. Recebe o que a leitura achou num arquivo (orçamento, pedido ou nota fiscal) e devolve o `obra.json` novo.
// Regras:
//   - item que já existe (mesmo tipo e modelo parecido, como o kit que veio da proposta): o DOCUMENTO MANDA na identidade (descricao, modelo, marca, potência: `compraIdentidade.ts`;
//     o equipamento final é o comprado) e o resto (quantidade, valores, fornecedor, compra, documento) recebe SÓ os campos vazios. Quem manda: identidade da proposta, qualquer documento
//     troca; identidade que já veio de outro documento, só nota ou pedido troca (orçamento não); a linha-kit nunca troca;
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
import { absorverLinhaKit } from './compraLinhaKit';
import { aplicarIdentidade } from './compraIdentidade';
import { ehKitDaLinha, itemParecidoCom, marcaDaLinha, modeloDaLinha, potenciaDaLinha, tipoDaLinha, type IdentidadeLida } from './compraTexto';

export type TipoDocumento = DocumentoCompra['tipo'];
/** A linha lida. Os campos de `IdentidadeLida` (tipo, marca, modelo, potência) vêm da IA e valem primeiro; sem eles, vale a reserva (lista de marcas e regex da descrição). */
export interface ItemLido extends IdentidadeLida {
  descricao: string; quantidade: number | null; unidade: string; valor_unitario_centavos: number | null; valor_total_centavos: number | null;
}
export interface DocLido {
  tipo: TipoDocumento; fornecedor: string; numero: string; chave: string | null; data: string | null; total_centavos: number | null;
  itens: ItemLido[]; origem: 'xml' | 'ia';
  /** O quanto o documento estava legível (a IA diz; o XML é sempre alta). 'baixa' fica gravada no documento ("Leitura duvidosa"). */
  confianca?: 'alta' | 'media' | 'baixa';
  /** Quantas linhas a leitura deixou de fora antes de chegar aqui (o teto de 60 por leitura). */
  cortados?: number;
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
/** Os anexos sem leitura (itens 0) e os comprovantes de pagamento têm teto próprio: não expulsam documento lido (orçamento, pedido, nota) e a lista não cresce sem limite. */
const MAX_ANEXOS_SEM_LEITURA = 40;
const MAX_COMPROVANTES = 40;
function limitarDocumentos(docs: DocumentoCompra[]): DocumentoCompra[] {
  const grupo = (d: DocumentoCompra): 'comprovante' | 'anexo' | 'lido' => (d.tipo === 'comprovante' ? 'comprovante' : ehAnexoSemLeitura(d) ? 'anexo' : 'lido');
  const fica = new Set([
    ...docs.filter((d) => grupo(d) === 'lido').slice(-MAX_DOCUMENTOS),
    ...docs.filter((d) => grupo(d) === 'anexo').slice(-MAX_ANEXOS_SEM_LEITURA),
    ...docs.filter((d) => grupo(d) === 'comprovante').slice(-MAX_COMPROVANTES),
  ]);
  return docs.filter((d) => fica.has(d));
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
  const tipo = tipoDaLinha(l);
  const pot = potenciaDaLinha(l);
  const valor = valorDaLinha(l);
  const compra = doc.tipo !== 'orcamento';
  const novo: ItemCompra = { ...ex };
  if (novo.quantidade === null && l.quantidade) novo.quantidade = l.quantidade;
  if (!novo.marca) novo.marca = marcaDaLinha(l);
  if (!novo.modelo && ehKit({ tipo })) novo.modelo = modeloDaLinha(l) || l.descricao.slice(0, 80);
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
  const tipo = tipoDaLinha(l);
  const pot = potenciaDaLinha(l);
  const valor = valorDaLinha(l);
  const compra = doc.tipo !== 'orcamento';
  return {
    id: ctx.novoId('i'), origem: 'arquivo', tipo, descricao: l.descricao.slice(0, 120), quantidade: l.quantidade && l.quantidade > 0 ? l.quantidade : null,
    unidade: unidadeDe(l.unidade), marca: marcaDaLinha(l), modelo: ehKit({ tipo }) ? (modeloDaLinha(l) || l.descricao.slice(0, 80)) : modeloDaLinha(l),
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
/** O comprovante de pagamento também tem `itens` 0 (não tem linhas), mas não é anexo sem leitura: foi lido, e não destrava o portão da Compra. */
export const ehAnexoSemLeitura = (d: Pick<DocumentoCompra, 'itens' | 'tipo'>): boolean => d.itens === 0 && d.tipo !== 'comprovante';
export function anexarSemLeitura(p: ObraPrivada, arq: ArquivoLido, ctx: Pick<ContextoMescla, 'por' | 'agora' | 'novoId'>): ObraPrivada {
  if (p.compra.documentos.some((d) => d.sha256 === arq.sha256)) return p;
  const documento: DocumentoCompra = {
    id: ctx.novoId('d'), tipo: 'orcamento', nome: arq.nome.slice(0, 120), sha256: arq.sha256, path: arq.path, fornecedor: '', numero: '', data: null,
    total_centavos: null, itens: 0, origem: 'ia', compra_id: null, em: ctx.agora, por: ctx.por,
  };
  return { ...p, compra: { ...p.compra, documentos: limitarDocumentos([...p.compra.documentos, documento]) } };
}

/**
 * O COMPROVANTE DE PAGAMENTO anexado na Compra (08/12/2026): fica na lista como documento `comprovante` (lido, sem linhas), com o recebedor no fornecedor, o ID da transação no número
 * e o valor pago no total. Não cria item, não marca comprado e não abre portão. O mesmo arquivo (sha256) não entra duas vezes.
 */
export function anexarComprovante(
  p: ObraPrivada, arq: ArquivoLido, c: { recebedor: string; idTransacao: string; data: string | null; valorCentavos: number | null; compraId: string | null; confianca: DocLido['confianca'] },
  ctx: Pick<ContextoMescla, 'por' | 'agora' | 'novoId'>,
): ObraPrivada {
  if (p.compra.documentos.some((d) => d.sha256 === arq.sha256 && d.tipo === 'comprovante')) return p;
  const documento: DocumentoCompra = {
    id: ctx.novoId('d'), tipo: 'comprovante', nome: arq.nome.slice(0, 120), sha256: arq.sha256, path: arq.path, fornecedor: c.recebedor.slice(0, 80), numero: c.idTransacao.slice(0, 40), data: c.data,
    total_centavos: c.valorCentavos, itens: 0, origem: 'ia', compra_id: c.compraId, em: ctx.agora, por: ctx.por, identidade_v2: true, ...(c.confianca === 'baixa' ? { confianca: 'baixa' as const } : {}),
  };
  return { ...p, compra: { ...p.compra, documentos: limitarDocumentos([...p.compra.documentos.filter((d) => !(ehAnexoSemLeitura(d) && d.sha256 === arq.sha256)), documento]) } };
}

const alvoDe = (itens: readonly ItemCompra[], usados: ReadonlySet<string>, l: ItemLido): number => {
  const tipo = tipoDaLinha(l);
  const comMarca = `${l.marca ?? ''} ${l.modelo ?? ''} ${l.descricao}`;
  return itens.findIndex((i) => !usados.has(i.id) && i.tipo === tipo && (itemParecidoCom(i, l.descricao) || itemParecidoCom(i, comMarca)));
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
  const resumo: ResumoMescla = { documento_id: docId, tipo: doc.tipo, compra_id: compraId, atualizados: 0, novos: 0, marcados_comprados: 0, descartados: (doc.cortados ?? 0) + Math.max(0, doc.itens.length - 60) };
  for (const l of doc.itens.slice(0, 60)) {
    if (!l.descricao.trim()) continue;
    const alvo = alvoDe(itens, usados, l);
    // O item que já foi comprado em OUTRA compra (a segunda nota do mesmo modelo) não é preenchido nem somado: a linha desta nota entra à parte, com a sua quantidade.
    const deOutraCompra = alvo >= 0 && compraId !== null && itens[alvo].comprado && !!itens[alvo].compra_id && itens[alvo].compra_id !== compraId;
    if (alvo >= 0 && !deOutraCompra) {
      const antes = itens[alvo];
      const comIdentidade = aplicarIdentidade(antes, l, docId, doc.tipo);
      const r = preencher(comIdentidade, l, doc, arq, docId, compraId, p.compra.documentos);
      usados.add(r.item.id);
      itens[alvo] = r.item;
      if (r.mudou || comIdentidade !== antes) resumo.atualizados++;
      if (r.marcou) resumo.marcados_comprados++;
    } else if (compra && compraId && ehKitDaLinha(l)) {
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
    identidade_v2: true, ...(doc.confianca === 'baixa' ? { confianca: 'baixa' as const } : {}), ...(resumo.descartados > 0 ? { descartados: resumo.descartados } : {}),
  };
  return { privada: { ...p, compra: { itens, compras, documentos: limitarDocumentos([...p.compra.documentos.filter((d) => !(ehAnexoSemLeitura(d) && d.sha256 === arq.sha256)), documento]) } }, resumo };
}
