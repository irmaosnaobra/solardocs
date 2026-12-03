// Comparação de nomes de pessoa (sem acento, caixa ou pontuação). Módulo pequeno e sem dependências, para o cadastro da venda e
// os documentos usarem a MESMA régua sem importar um ao outro. Só para COMPARAR e SUGERIR: nunca para vincular registros.

const semAcento = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Nome comparável: sem acento, minúsculo, só letras e dígitos separados por 1 espaço. */
export const nomeComparavel = (s: string): string =>
  semAcento(String(s ?? '')).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const PREPOSICOES = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
/** Marcadores que separam pessoas de nome quase igual (pai e filho, espólio): se um nome tem e o outro não, são pessoas diferentes. */
const MARCADORES = new Set(['filho', 'filha', 'junior', 'jr', 'neto', 'neta', 'sobrinho', 'sobrinha', 'espolio']);

/**
 * Os dois nomes são provavelmente da MESMA pessoa? Só para SUGERIR ou exibir: nunca para vincular registros. Na dúvida, diz que
 * NÃO (o dano é só deixar de sugerir). Normaliza como `nomeComparavel` e ignora preposições (de, da, do, das, dos, e). Nomes iguais
 * em acento, caixa e espaços são a mesma pessoa. Fora isso, é a mesma pessoa quando:
 *  - nenhum dos dois tem um marcador (filho, junior, neto, espólio...) que o outro não tenha;
 *  - o nome mais curto tem pelo menos 2 palavras inteiras (mais de 1 letra): "Silva", "Ana" e "J. S." não bastam;
 *  - o primeiro nome (primeira palavra inteira) é igual nos dois;
 *  - TODOS os tokens do mais curto aparecem no mais longo; uma inicial (1 letra, com ou sem ponto) casa com uma palavra do longo
 *    que comece por ela, mas não conta como palavra inteira. Cada token do longo casa uma vez só. Empate no tamanho: vale nos dois sentidos.
 * Aceito: "José da Silva" x "José Carlos da Silva" dá true (nome do meio omitido). Sobrenome igual não basta.
 */
export function mesmaPessoaProvavel(a: string, b: string): boolean {
  const tokens = (s: string): string[] => nomeComparavel(s).split(' ').filter((t) => t && !PREPOSICOES.has(t));
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.length || !tb.length) return false;
  if (ta.join(' ') === tb.join(' ')) return true;
  const ma = ta.filter((t) => MARCADORES.has(t));
  const mb = tb.filter((t) => MARCADORES.has(t));
  if (ma.some((m) => !mb.includes(m)) || mb.some((m) => !ma.includes(m))) return false;
  const casa = (curto: string[], longo: string[]): boolean => {
    const inteiras = curto.filter((x) => x.length > 1);
    if (inteiras.length < 2) return false;
    const primeiroLongo = longo.find((x) => x.length > 1);
    if (inteiras[0] !== primeiroLongo) return false;
    const livres = [...longo];
    // Primeiro os tokens inteiros; depois as iniciais ficam com o que sobrou.
    for (const t of inteiras) {
      const i = livres.indexOf(t);
      if (i < 0) return false;
      livres.splice(i, 1);
    }
    for (const t of curto.filter((x) => x.length === 1)) {
      const i = livres.findIndex((l) => l.startsWith(t));
      if (i < 0) return false;
      livres.splice(i, 1);
    }
    return true;
  };
  if (ta.length === tb.length) return casa(ta, tb) || casa(tb, ta);
  return ta.length < tb.length ? casa(ta, tb) : casa(tb, ta);
}
