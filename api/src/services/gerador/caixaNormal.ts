// ─────────────────────────────────────────────────────────────────────────────
// CAIXA NORMAL NA SAÍDA (03/12/2026): a CNH e a conta de luz trazem nome, endereço e cidade TODOS em maiúsculas. Quando o dado
// vem assim, o que SAI (planilha, título do cartão do Trello, nome da pasta) sai em caixa normal; o armazenado fica como veio.
//
// Módulo puro. Só para PONTOS DE SAÍDA: nunca usar em função que compara, identifica, casa ou sincroniza registros.
// Regras: valor que já tem alguma minúscula foi digitado de propósito e NÃO muda; nunca inventa acento.
// ─────────────────────────────────────────────────────────────────────────────
import { nomeComparavel } from './nomesComparaveis';
import { grafiaDaCidade } from './cidadesComAcento';

/** Quantas palavras (fora as preposições) do titular entram no título do cartão e na pasta: "Daiana Rodrigues". */
export const PALAVRAS_DO_TITULAR_NO_TITULO = 2;

const PREPOSICOES = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
/** Siglas de equipamento que ficam em maiúsculas. */
const SIGLAS_DE_EQUIPAMENTO = new Set(['MI', 'AC', 'CC', 'DC', 'TCL', 'SAJ', 'JA', 'LG', 'BYD', 'WEG', 'PV', 'MPPT']);

const temMinuscula = (s: string): boolean => /\p{Ll}/u.test(s);
const temLetra = (s: string): boolean => /\p{L}/u.test(s);
const capitalizar = (p: string): string => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
const ehPreposicao = (p: string): boolean => PREPOSICOES.has(p.toLowerCase());

/** "D'AVILA" -> "D'Avila": a primeira letra de cada pedaço separado por apóstrofo. */
const capitalizarComApostrofo = (p: string): string =>
  p.split(/(['’])/).map((parte) => (/['’]/.test(parte) ? parte : capitalizar(parte))).join('');

/**
 * Texto TODO em maiúsculas (sem nenhuma minúscula, acento incluído, e com pelo menos uma letra) vira caixa normal; qualquer outro
 * texto sai igual. Palavra com dígito fica como está; preposição fica minúscula (menos a primeira palavra); o resto vira Capitalizada
 * (nome de pessoa e cidade: "JOSE DE SA" -> "Jose de Sa"). Com `siglasCurtas` (SÓ endereço e local), palavra de até 2 letras que não seja
 * preposição fica em maiúsculas ("CS", "AV"). Com `equipamento`, só as siglas conhecidas (MI, SAJ, TCL...) ficam em maiúsculas.
 */
export function caixaNormal(texto: string, opc: { equipamento?: boolean; siglasCurtas?: boolean } = {}): string {
  const t = String(texto ?? '');
  if (!temLetra(t) || temMinuscula(t)) return t;
  let primeira = true;
  return t.split(/([\s,\-/.()]+)/).map((parte, i) => {
    if (i % 2 === 1 || !parte) return parte;   // separador (ou pedaço vazio) fica como está
    const ePrimeira = primeira;
    primeira = false;
    if (/\d/.test(parte)) return parte;
    if (!ePrimeira && ehPreposicao(parte)) return parte.toLowerCase();
    if (opc.equipamento) return SIGLAS_DE_EQUIPAMENTO.has(parte.toUpperCase()) ? parte.toUpperCase() : capitalizarComApostrofo(parte);
    if (opc.siglasCurtas && !ehPreposicao(parte) && parte.length <= 2) return parte.toUpperCase();
    return capitalizarComApostrofo(parte);
  }).join('');
}

/**
 * O nome do titular como vai no título e na pasta: a primeira palavra e a próxima que não seja preposição (as preposições do meio
 * ficam). Nome com até 2 palavras que não sejam preposição fica igual.
 */
export function nomeNoTitulo(nome: string): string {
  const palavras = String(nome ?? '').trim().split(/\s+/).filter(Boolean);
  const saida: string[] = [];
  let contadas = 0;
  for (const p of palavras) {
    saida.push(p);
    if (saida.length === 1 || !ehPreposicao(p)) contadas++;
    if (contadas >= PALAVRAS_DO_TITULAR_NO_TITULO) break;
  }
  return saida.join(' ');
}

const temAcento = (s: string): boolean => /[\u0300-\u036f]/.test(s.normalize('NFD'));

/** Sem pontuação nem espaço nas PONTAS (o miolo fica: "D'Avila", "Sao-Paulo"): "Uberlândia -" vira "Uberlândia". */
const semPontas = (t: string): string => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/**
 * Entre `principal` e as `outras` que são o MESMO texto (por `nomeComparavel`, sem acento nem caixa), a grafia melhor: a que tem
 * letra acentuada; se nenhuma tem, a que tem minúscula; senão `principal`. Só escolhe entre grafias que já existem: não inventa acento.
 * A escolhida sai sem pontuação nas pontas (o card pode trazer "Uberlândia -" ou "Uberlândia,").
 */
export function melhorGrafia(principal: string, ...outras: Array<string | null | undefined>): string {
  const chave = nomeComparavel(principal);
  const limpas = [principal, ...outras.filter((o): o is string => typeof o === 'string' && !!o.trim() && nomeComparavel(o) === chave)].map(semPontas);
  return limpas.find(temAcento) ?? limpas.find(temMinuscula) ?? semPontas(principal);
}

/**
 * `melhorGrafia` para CIDADE: se a grafia escolhida entre as fontes AINDA não tem letra acentuada nem minúscula (veio toda em maiúsculas
 * da conta de luz, "UBERLANDIA"), consulta o dicionário de cidades que levam acento (`grafiaDaCidade`) e usa "Uberlândia". Cidade que
 * já veio com acento ou com minúsculas fica como está, e cidade fora do dicionário também (não inventa acento).
 */
export function melhorGrafiaDaCidade(principal: string, ...outras: Array<string | null | undefined>): string {
  const g = melhorGrafia(principal, ...outras);
  if (temAcento(g) || temMinuscula(g)) return g;
  return grafiaDaCidade(g) ?? g;
}
