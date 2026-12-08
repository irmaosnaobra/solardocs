// ─────────────────────────────────────────────────────────────────────────────
// JORNADA DA OBRA SOLAR, 08/12/2026: a comissão POR PESSOA. Regras puras (sem banco, sem rota, sem relógio).
//
// A regra das taxas não muda (venda 5%, Giovanna 3%, sócios Thiago e Diego 2% cada). Muda a FORMA: quem vende e também é sócio tem duas partes
// (venda + sócio) e recebe UM Pix, então a tela e o livro mostram UMA linha por pessoa, com as partes dentro. Nada aqui grava, estorna nem mexe
// na assinatura de linha nenhuma: é agrupamento, a regra do mesmo comprovante em mais de um lançamento da mesma pessoa e a conferência pela soma.
// ─────────────────────────────────────────────────────────────────────────────
import type { LancamentoObra } from './jornadaDinheiro';
import type { LinhaComissao } from './jornadaSolar';

export interface ParteComissaoLivro {
  papel: 'venda' | 'socio';
  pb: number;
  /** A devida desta parte, pelo valor ATUAL da venda. */
  devido: number;
  /** Líquido pago nesta parte (o estorno subtrai). */
  pago_centavos: number;
  /** Devida menos paga (negativa = paga a mais). */
  diferenca_centavos: number;
  /** A última linha viva e não estornada desta parte. */
  pago: { id: string; data: string } | null;
}

/**
 * Uma linha por PESSOA. `papel`, `pb`, `valor_centavos` e `onde` são os da pessoa (com as duas partes: papel 'venda', pb e valor somados, onde 'misto').
 * Pessoa com um papel só fica igual ao que sempre foi, mais `rotulo`, `partes` e `falta_centavos`.
 */
export interface LinhaComissaoLivro extends Omit<LinhaComissao, 'onde'> {
  onde: 'custo' | 'retirada' | 'misto';
  rotulo: string;
  partes: ParteComissaoLivro[];
  pago: { id: string; data: string } | null;
  pago_centavos: number;
  /** Devida total menos paga total (pode ser negativa: paga a mais). */
  diferenca_centavos: number;
  /** O que falta pagar HOJE: a soma, parte por parte, do que ainda falta (nunca negativo). É o que o botão Pagar manda. */
  falta_centavos: number;
}

const pbTexto = (pb: number): string => `${String(pb / 100).replace('.', ',')}%`;
const nomeBonito = (n: string): string => (n ? n.charAt(0).toUpperCase() + n.slice(1) : n);
const PAPEL_TXT = { venda: 'venda', socio: 'sócio' } as const;

/** "Thiago 7% (venda 5% + sócio 2%)" ou, com um papel só, "Diego 2% (sócio)". */
export function rotuloDaLinha(nome: string, partes: readonly Pick<ParteComissaoLivro, 'papel' | 'pb'>[]): string {
  const total = partes.reduce((s, p) => s + p.pb, 0);
  const dentro = partes.length > 1
    ? partes.map((p) => `${PAPEL_TXT[p.papel]} ${pbTexto(p.pb)}`).join(' + ')
    : (partes[0] ? PAPEL_TXT[partes[0].papel] : '');
  return `${nomeBonito(nome)} ${pbTexto(total)} (${dentro})`;
}

/** A linha da pessoa montada a partir de um conjunto de partes (também usada para recortar a parte de sócio de quem não a vê). */
export function linhaDaPessoa(nome: string, partes: readonly ParteComissaoLivro[]): LinhaComissaoLivro {
  const ordem = [...partes].sort((a, b) => (a.papel === b.papel ? 0 : a.papel === 'venda' ? -1 : 1));
  const pago = ordem.reduce((s, p) => s + p.pago_centavos, 0);
  const devido = ordem.reduce((s, p) => s + p.devido, 0);
  const ultimo = ordem.map((p) => p.pago).filter((x): x is { id: string; data: string } => !!x).sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0)).pop() ?? null;
  const unico = ordem.length === 1 ? ordem[0] : null;
  return {
    nome, papel: ordem[0]?.papel ?? 'venda', pb: ordem.reduce((s, p) => s + p.pb, 0), valor_centavos: devido,
    onde: unico ? (unico.papel === 'venda' ? 'custo' : 'retirada') : 'misto',
    rotulo: rotuloDaLinha(nome, ordem), partes: ordem,
    pago: pago > 0 ? ultimo : null, pago_centavos: pago, diferenca_centavos: devido - pago,
    falta_centavos: ordem.reduce((s, p) => s + Math.max(0, p.diferenca_centavos), 0),
  };
}

/** Agrupa as linhas da regra (já em centavos) por pessoa, na ordem em que cada pessoa aparece primeiro. */
export function agruparPorPessoa(
  regra: readonly LinhaComissao[],
  pagoDe: (nome: string, papel: 'venda' | 'socio') => { liquido: number; ultimo: { id: string; data: string } | null },
): LinhaComissaoLivro[] {
  const porNome = new Map<string, ParteComissaoLivro[]>();
  for (const r of regra) {
    const { liquido, ultimo } = pagoDe(r.nome, r.papel);
    const lista = porNome.get(r.nome) ?? [];
    lista.push({ papel: r.papel, pb: r.pb, devido: r.valor_centavos, pago_centavos: liquido, diferenca_centavos: r.valor_centavos - liquido, pago: liquido > 0 ? ultimo : null });
    porNome.set(r.nome, lista);
  }
  return [...porNome].map(([nome, partes]) => linhaDaPessoa(nome, partes));
}

/**
 * O que a pessoa SEM acesso à retirada dos sócios enxerga: só as partes de venda. A linha que só tinha parte de sócio some; a mista vira a de venda
 * (pb, valor, pago e falta só da venda), sem rastro do que é sócio.
 */
export function semParteDeSocio(linhas: readonly LinhaComissaoLivro[]): LinhaComissaoLivro[] {
  const saida: LinhaComissaoLivro[] = [];
  for (const l of linhas) {
    const venda = l.partes.filter((p) => p.papel === 'venda');
    if (venda.length) saida.push(linhaDaPessoa(l.nome, venda));
  }
  return saida;
}

// ── Mesmo comprovante em mais de um lançamento (só da MESMA pessoa) ─────────────────────────────────────────────

const CATEGORIAS_DE_PESSOA: ReadonlySet<string> = new Set(['comissao_venda', 'retirada_socio']);

/** Uma linha viva do financeiro com o mesmo sha256 (sem arquivo de leitura: só o que a conta precisa). */
export interface LinhaDoSha { card: number; id: string; valor: number; categoria: string; nome: string; estorno: boolean }

/**
 * O mesmo comprovante pode servir a mais de um lançamento SÓ quando todos (os que já existem e os novos) são comissão ou retirada da MESMA pessoa,
 * na MESMA obra, e a soma deles (estornados e apagados já ficam de fora de `achados`) não passa do valor que a IA leu no comprovante mais 1 centavo.
 * Sem valor lido (ou lido sem confiança), não cabe: sem como provar que o Pix cobre os dois.
 */
export function shaCabeNaPessoa(a: { achados: readonly LinhaDoSha[]; card: number; nome: string; novos: readonly number[]; lidoCentavos: number | null }): boolean {
  if (!a.nome || a.lidoCentavos === null || a.lidoCentavos <= 0) return false;
  const nome = a.nome.trim().toLowerCase();
  for (const x of a.achados) {
    if (x.card !== a.card || x.estorno || !CATEGORIAS_DE_PESSOA.has(x.categoria) || x.nome.trim().toLowerCase() !== nome) return false;
  }
  if (a.novos.some((v) => !Number.isInteger(v) || v < 1)) return false;
  const soma = a.achados.reduce((s, x) => s + x.valor, 0) + a.novos.reduce((s, v) => s + v, 0);
  return soma <= a.lidoCentavos + 1;
}

/**
 * Os ids das linhas `divergente` que a SOMA do mesmo comprovante desfaz: duas ou mais linhas vivas da mesma pessoa com o mesmo sha256 cuja soma é o
 * valor que a IA leu (a diferença de até 1 centavo é arredondamento). Calculado na leitura: nenhuma linha assinada é reescrita, e estornar uma delas
 * traz a divergência de volta sozinha. Linha com comprovante só dela segue como está.
 */
export function divergentesPelaSoma(vivas: readonly LancamentoObra[], estornada: (l: LancamentoObra) => boolean): Set<string> {
  const porSha = new Map<string, LancamentoObra[]>();
  for (const l of vivas) {
    const sha = l.arquivo?.sha256;
    if (!sha || l.obra.estorno_de || estornada(l)) continue;
    const g = porSha.get(sha) ?? [];
    g.push(l);
    porSha.set(sha, g);
  }
  const ok = new Set<string>();
  for (const grupo of porSha.values()) {
    if (grupo.length < 2) continue;
    const nome = grupo[0].obra.comissao?.nome ?? '';
    if (!nome || grupo.some((l) => l.obra.comissao?.nome !== nome || !CATEGORIAS_DE_PESSOA.has(l.categoria))) continue;
    const soma = grupo.reduce((s, l) => s + l.valor_centavos, 0);
    for (const l of grupo) {
      if (l.obra.conferencia !== 'divergente') continue;
      const lido = l.obra.divergencia?.lido_centavos ?? l.lido_pela_ia?.valor_centavos ?? null;
      if (lido !== null && Math.abs(soma - lido) <= 1) ok.add(l.id);
    }
  }
  return ok;
}

// ── O que pagar numa linha de pessoa ──────────────────────────────────────────────────────────────────────────────

export type PlanoDoPagamento =
  | { ok: true; itens: Array<{ parte: ParteComissaoLivro; valor_centavos: number }> }
  | { ok: false; erro: 'linha_invalida' | 'ja_paga' | 'sem_valor' };

/**
 * As partes a pagar AGORA numa linha de pessoa. Sem `papel`, todas as partes que ainda faltam (o servidor calcula; o navegador só manda a pessoa);
 * com `papel`, só aquela parte (o pedido antigo, de uma linha por papel). O valor de cada parte é a devida menos o que já foi pago NAQUELA parte,
 * nunca negativo: parte já paga ou paga a mais fica de fora (a devolução segue como pendência, como sempre foi). Pura: não grava nada.
 */
export function planoDoPagamento(linha: LinhaComissaoLivro, papel: 'venda' | 'socio' | undefined, temVenda: boolean): PlanoDoPagamento {
  const alvo = papel === undefined ? linha.partes : linha.partes.filter((p) => p.papel === papel);
  if (!alvo.length) return { ok: false, erro: 'linha_invalida' };
  // A venda corrigida muda a devida: a parte já paga recebe só a DIFERENÇA que falta; paga a mais ou igual, ja_paga.
  if (alvo.every((p) => p.pago_centavos > 0 && p.diferenca_centavos <= 0)) return { ok: false, erro: 'ja_paga' };
  if (!temVenda || alvo.every((p) => p.devido <= 0)) return { ok: false, erro: 'sem_valor' };
  const itens = alvo
    .map((parte) => ({ parte, valor_centavos: parte.pago_centavos > 0 ? parte.diferenca_centavos : parte.devido }))
    .filter((x) => x.valor_centavos > 0 && x.parte.devido > 0);
  return itens.length ? { ok: true, itens } : { ok: false, erro: alvo.some((p) => p.pago_centavos > 0) ? 'ja_paga' : 'sem_valor' };
}
