// ─────────────────────────────────────────────────────────────────────────────
// A LINHA DA PLANILHA "CONTRATOS FECHADOS" POR CLIENTE e o ESTÁGIO NO TRELLO (02/12/2026). Só leitura: a planilha NÃO é lida nem
// escrita aqui (o robô local faz o cruzamento com a planilha viva), e o Trello só recebe GET.
//
// `linha_planilha`: letra da coluna -> texto, só das letras que o /gerador sabe preencher; valor vazio não entra. Não há número de linha:
// quem acha a linha na planilha é o robô local. Vem de
// `montarDerivada` (a mesma derivação do /gerador), com `socio: true` (F e G saem: o backup é do dono), mais as regras do Trello
// abaixo. D (consultor) e E (origem) são só INFORMAÇÃO do /gerador: quem decide gravar ou pular é o robô local que consome, não esta rota.
// Formatos: data `dd/mm/aaaa` e valor `R$ 12.232,50` (como estão na planilha); o resto, como o /gerador já produz.
//
// Regras do Trello (skill `contratos-fechados`). Nomes de lista comparados SEM acento, em MAIÚSCULAS, espaços aparados e repetidos
// juntos (`norm`). `de`/`para` são os nomes das listas nas ações `updateCard:idList`, em ordem cronológica.
//   J  sistema liberado ... (dropdown: "Liberado" | "Não liberado") card lido e lista ATUAL começa por "VISTORIA LIBERADA" -> "Liberado";
//                           qualquer outra lista -> "Não liberado". Sem card, `trello_erro` ou lista atual desconhecida: J NÃO sai
//   D  consultor ........... o vendedor do card (a mesma derivação do /gerador)
//   E  origem do lead ...... `etiquetaDeLead(created_by, src)` do card: só "Solar Tráfego" -> "Tráfego" (o único texto da planilha que o
//                           /gerador mapeia sem dúvida); Organic, Prospec, Indicado, Manual e Import ficam SEM fonte
//   AH cadastro Trello ..... criação do card (a data que o id do card carrega; não precisa da API)
//   AI pagto ART ........... a ÚLTIMA vez que o card SAIU da lista "PAGAR ART" (nome igual)
//   AJ valor ART ........... "R$ 108,39" quando o card já passou do ART: tem AI, ou AK, ou AM, ou a lista ATUAL é uma lista documentada como
//                           posterior ao ART (prefixo "PROJETO APROVADO" ou "VISTORIA LIBERADA"). Os outros nomes que a skill cita ("Montagem",
//                           "Análise", "Vistoria") não estão documentados como nomes de lista e NÃO são usados
//   AK parecer de acesso ... a data do anexo mais recente cujo nome contém "COMUNICADO DE PARECER DE ACESSO"; sem ele, a última
//                           ENTRADA do card na lista "PROJETO APROVADO" (nome igual)
//   AM liberação vistoria .. a PRIMEIRA entrada do card em lista cujo nome começa por "VISTORIA LIBERADA" ("- [mês]")
//   AO excedentes .......... etiqueta EXCEDENTES ou EXDEDENTES (grafia do quadro) -> "Tem Excedente"; com o Trello lido e sem a
//                           etiqueta, vazio; sem o Trello, o cadastro (`temBeneficiaria`) como reserva
//   AL pedido de vistoria .. SEM FONTE no Trello (a skill diz que é preenchida por automação da planilha): nunca sai daqui
// ─────────────────────────────────────────────────────────────────────────────
import { diaDeBrasilia } from '../agenda/viradaDoDia';
import { isoParaBR } from './gestaoClientes';
import { letraDaChave } from './colunasPlanilha';
import { montarDerivada, type EquipDaCompra, type PropostaDaLinha } from './linhasGerador';
import { criadoEmDoCartao } from './trelloVendaSolar';
import type { Cadastro } from './cadastroVenda';
import type { CardVendido } from './fichaEletroposto';

export const VALOR_ART_PADRAO = 'R$ 108,39';

export interface MovimentoTrello { de: string | null; para: string | null; em: string }
export interface AnexoTrello { nome: string; em: string | null }
/** O que o Trello diz de um card (sem nada pessoal além do nome dos anexos). */
export interface TrelloLido { lista: string | null; etiquetas: string[]; movimentos: MovimentoTrello[]; anexos: AnexoTrello[] }
export interface TrelloManifesto extends TrelloLido { card_id: string; criado_em: string | null; trello_erro?: true }

/** As leituras do Trello (só GET). Cada uma LANÇA se não conseguir; `quadro` é o mapa idList -> nome, lido UMA vez por manifesto. */
export interface DepsTrello {
  ativo(): boolean;
  /** O id do card guardado no registro `trello_venda_solar:<card>` (2ª via; o id já vem validado), ou null. */
  cartaoDoRegistro(card: number): Promise<string | null>;
  quadro(): Promise<ReadonlyMap<string, string>>;
  cartao(id: string): Promise<{ idList: string | null; etiquetas: string[] }>;
  acoes(id: string): Promise<MovimentoTrello[]>;
  anexos(id: string): Promise<AnexoTrello[]>;
}

/** Maiúsculas, sem acento, espaços aparados e juntos. */
export const norm = (s: unknown): string =>
  String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/\s+/g, ' ').trim();

const LISTA_ART = 'PAGAR ART';
const LISTA_APROVADO = 'PROJETO APROVADO';
const PREFIXO_LIBERADA = 'VISTORIA LIBERADA';
const ANEXO_PARECER = 'COMUNICADO DE PARECER DE ACESSO';
/** Listas que o quadro documenta como posteriores ao ART (a skill e a memória do quadro). Por prefixo normalizado. */
const PREFIXOS_POSTERIORES_AO_ART: readonly string[] = [LISTA_APROVADO, PREFIXO_LIBERADA];
const ETIQUETAS_EXCEDENTES: readonly string[] = ['EXCEDENTES', 'EXDEDENTES'];

const ms = (s: string | null): number => (s ? Date.parse(s) : NaN);
/** Instante ISO -> `dd/mm/aaaa` (dia de Brasília); inválido -> null. */
export function dataBR(iso: string | null | undefined): string | null {
  const t = ms(iso ?? null);
  return Number.isFinite(t) ? isoParaBR(diaDeBrasilia(t)) : null;
}
/** O mais cedo (`primeiro`) ou o mais tarde dos instantes válidos. */
const extremo = (xs: Array<string | null>, primeiro: boolean): string | null => {
  const v = xs.filter((x): x is string => Number.isFinite(ms(x))).sort((a, b) => ms(a) - ms(b));
  return v.length ? (primeiro ? v[0] : v[v.length - 1]) : null;
};

/** As colunas que o Trello decide, por CHAVE do catálogo (`sistema_liberado`...). Pura; sem `pedido_vistoria` (sem fonte). */
export function regrasDoTrello(t: TrelloLido): Record<string, string> {
  const v: Record<string, string> = {};
  const lista = t.lista === null ? null : norm(t.lista);
  const liberado = lista !== null && lista.startsWith(PREFIXO_LIBERADA);
  if (lista !== null) v.sistema_liberado = liberado ? 'Liberado' : 'Não liberado';

  const ai = dataBR(extremo(t.movimentos.filter((m) => norm(m.de) === LISTA_ART).map((m) => m.em), false));
  if (ai) v.pagto_art = ai;
  const doAnexo = extremo(t.anexos.filter((a) => norm(a.nome).includes(ANEXO_PARECER)).map((a) => a.em), false);
  const ak = dataBR(doAnexo ?? extremo(t.movimentos.filter((m) => norm(m.para) === LISTA_APROVADO).map((m) => m.em), false));
  if (ak) v.parecer_acesso = ak;
  const am = dataBR(extremo(t.movimentos.filter((m) => norm(m.para).startsWith(PREFIXO_LIBERADA)).map((m) => m.em), true));
  if (am) v.liberacao_vistoria = am;
  const posterior = lista !== null && PREFIXOS_POSTERIORES_AO_ART.some((p) => lista.startsWith(p));
  if (ai || ak || am || posterior) v.valor_art = VALOR_ART_PADRAO;
  if (t.etiquetas.some((e) => ETIQUETAS_EXCEDENTES.includes(norm(e)))) v.excedentes = 'Tem Excedente';
  return v;
}

/** "14500.00" -> "R$ 14.500,00" (o texto da planilha); o que não for número fica como veio. */
export function valorBR(bruto: string): string {
  const n = Number(bruto);
  if (!Number.isFinite(n)) return bruto;
  const [inteiro, cent] = Math.abs(n).toFixed(2).split('.');
  return `${n < 0 ? '-' : ''}R$ ${inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${cent}`;
}

/** O texto da coluna E (ORIGEM DO LEAD) que o /gerador sabe dar sem dúvida: só tráfego pago do solar vira "Tráfego". */
export const origemDaPlanilha = (etiqueta: string | null | undefined): string | null => (etiqueta === 'Solar Tráfego' ? 'Tráfego' : null);

/** As chaves do catálogo que entram na linha, e os formatos de saída. A letra de cada uma vem de `letraDaChave`. */
const CHAVES_DE_DADOS = [
  'cliente', 'consultor', 'homologacao', 'valor_venda', 'forma_pagto', 'contato', 'endereco', 'cidade', 'uf', 'qtd_placa', 'modelo_placa', 'pot_placa',
  'qtd_inversor', 'modelo_voltagem_inversor', 'modelo_inversor', 'contrato_coop', 'tempo_contrato_coop', 'engenheiro', 'concessionaria',
] as const;
const CHAVES_DO_TRELLO = ['sistema_liberado', 'cadastro_trello', 'pagto_art', 'valor_art', 'parecer_acesso', 'liberacao_vistoria', 'excedentes'] as const;

/** Letras que dependem do Trello (J, AH, AI, AJ, AK, AL, AM, AO); as outras saem mesmo sem ele. AL nunca é preenchida. */
export const CHAVES_QUE_DEPENDEM_DO_TRELLO: readonly string[] = [...CHAVES_DO_TRELLO, 'pedido_vistoria'];

export interface EntradaLinha {
  codigo: string; card: CardVendido; cad: Cadastro | null; proposta: PropostaDaLinha | null;
  /** O id do card do Trello, SÓ quando confiável (o `trelloCard` de `montarDerivada`). */
  cartaoId: string | null;
  /** O que o Trello disse; null = não leu (sem card, sem credencial ou erro). */
  trello: TrelloLido | null;
  /** A etiqueta de origem do card (`etiquetaDeLead`), ou null se não veio. */
  origem?: string | null;
  /** O equipamento comprado da Compra da obra (T, U, V, X e Z usam o comprado); ausente = proposta e dossiê. */
  compra?: EquipDaCompra | null;
}

/** letra -> texto. Sem valor vazio. */
export function montarLinhaPlanilha(e: EntradaLinha): Record<string, string> {
  const d = montarDerivada({ card: e.card, cad: e.cad, proposta: e.proposta, trelloCard: e.cartaoId, socio: true, equipCompra: e.compra });
  const porChave: Record<string, string> = { codigo: e.codigo };
  for (const k of CHAVES_DE_DADOS) if (d[k]) porChave[k] = k === 'valor_venda' ? valorBR(d[k]) : d[k];
  const origem = origemDaPlanilha(e.origem);
  if (origem) porChave.origem = origem;
  if (d.cadastro_trello) porChave.cadastro_trello = isoParaBR(d.cadastro_trello);
  // Excedentes: com o Trello lido vale a etiqueta; sem ele, o cadastro é a reserva.
  if (!e.trello && d.excedentes) porChave.excedentes = d.excedentes;
  if (e.trello) Object.assign(porChave, regrasDoTrello(e.trello));
  const linha: Record<string, string> = {};
  for (const [k, valor] of Object.entries(porChave)) {
    const letra = letraDaChave(k);
    if (letra && String(valor).trim()) linha[letra] = String(valor).trim();
  }
  return linha;
}

/** A data de criação do card (ISO), pelo id: não precisa da API. */
export const criadoEmISO = (id: string): string | null => {
  const t = criadoEmDoCartao(id);
  return t === null ? null : new Date(t).toISOString();
};

/** Ordena os movimentos do mais antigo ao mais novo (a API devolve o contrário). */
export const emOrdem = (m: MovimentoTrello[]): MovimentoTrello[] => [...m].sort((a, b) => ms(a.em) - ms(b.em));

const trelloComErro = (id: string): TrelloManifesto =>
  ({ card_id: id, criado_em: criadoEmISO(id), lista: null, etiquetas: [], movimentos: [], anexos: [], trello_erro: true });

/**
 * Lê o Trello de UM card: o card, as ações de troca de lista e os anexos, em paralelo, mais o mapa de listas do quadro (já lido uma vez).
 * Qualquer falha (sem credencial, rede, 401, 404) vira `trello_erro: true` com os campos vazios, sem detalhe: o cliente NÃO fica parcial.
 */
export async function lerTrello(
  t: DepsTrello, quadro: () => Promise<ReadonlyMap<string, string>>, id: string,
): Promise<TrelloManifesto> {
  if (!t.ativo()) return trelloComErro(id);
  try {
    const [listas, card, acoes, anexos] = await Promise.all([quadro(), t.cartao(id), t.acoes(id), t.anexos(id)]);
    return {
      card_id: id, criado_em: criadoEmISO(id), lista: card.idList ? listas.get(card.idList) ?? null : null,
      etiquetas: card.etiquetas, movimentos: emOrdem(acoes), anexos,
    };
  } catch { return trelloComErro(id); }
}

/**
 * `lerTrello` com o PRAZO TOTAL da parte do Trello do manifesto (`prazoFinal`, em ms desde 1970). Passado o prazo, ou se o prazo acabar no meio
 * da leitura, o card sai com `trello_erro: true`; as chamadas que ficaram no ar morrem sozinhas pelo tempo limite de cada uma.
 */
export async function lerTrelloComPrazo(
  t: DepsTrello, quadro: () => Promise<ReadonlyMap<string, string>>, id: string, prazoFinal: number,
): Promise<TrelloManifesto> {
  const restante = prazoFinal - Date.now();
  if (restante <= 0) return trelloComErro(id);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const estouro = new Promise<TrelloManifesto>((ok) => { timer = setTimeout(() => ok(trelloComErro(id)), restante); });
  try { return await Promise.race([lerTrello(t, quadro, id), estouro]); } finally { clearTimeout(timer); }
}
