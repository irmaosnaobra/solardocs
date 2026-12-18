// ─────────────────────────────────────────────────────────────────────────────
// COMO A DUDA CHAMA AS PESSOAS NA BOLHA (puro, sem banco e sem envio).
//  · primeiroNomeParaCliente: o primeiro nome do CLIENTE, capitalizado e limpo, ou '' quando não parece nome de gente.
//  · consultoraComArtigo: quem atende, com o artigo certo ("a Nilce", "o Thiago"), ou "a consultora" quando não há nome.
// Só serve ao TEXTO dito ao cliente. Chave, dado que vai ao Gerador e ficha da consultora seguem com o nome cru.
// ─────────────────────────────────────────────────────────────────────────────

const semAcento = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Palavras que marcam nome de empresa, loja ou página (comparadas sem acento, minúsculas, palavra inteira). */
export const PALAVRAS_DE_EMPRESA: ReadonlySet<string> = new Set([
  'ltda', 'eireli', 'me', 'mei', 'solar', 'energia', 'engenharia', 'eletrica', 'construtora', 'comercial', 'loja', 'store', 'oficial',
  'servicos', 'distribuidora', 'materiais', 'grupo', 'empresa', 'instalacoes',
]);
/** Tratamento que vem ANTES do nome ("Dona Maria", "Seu João", "Prof Ana"): a palavra escolhida é a seguinte. */
export const TITULOS_DE_TRATAMENTO: ReadonlySet<string> = new Set([
  'dona', 'seu', 'sr', 'sra', 'dr', 'dra', 'prof', 'profa', 'professor', 'professora', 'pastor', 'pastora',
]);
/** Apelido, título ou palavra que não é nome de gente (a palavra escolhida não pode ser uma destas). */
export const APELIDOS: ReadonlySet<string> = new Set([
  'eng', 'deus', 'jesus', 'cliente', 'amor', 'mae', 'pai', 'tio', 'tia', 'vo', 'irmao', 'irma',
  'vovo', 'vova', 'familia', 'gratidao', 'gracas', 'eletricista',
  // o que o sistema ou o próprio cliente escreve quando não há nome
  'nao', 'sei', 'sem', 'nome', 'teste', 'anonimo', 'ola', 'oi', 'sim', 'null', 'undefined', 'whatsapp', 'usuario', 'contato', 'lead',
]);

/**
 * O primeiro nome do cliente para a bolha: com a primeira letra maiúscula e o resto minúsculo ("MAURO SILVA" vira "Mauro"), sem
 * emoji, dígito, símbolo nem formatação do WhatsApp ("💎pedro" vira "Pedro"). Se a 1ª palavra é tratamento (Dona, Seu, Sr...), vale a
 * seguinte. Devolve '' (a bolha começa com "Oi!") para empresa, apelido, "Cliente", "não sei", tratamento sozinho, número, uma letra só
 * e o que não tem vogal.
 */
export function primeiroNomeParaCliente(bruto: unknown): string {
  // Formatação do WhatsApp no MEIO da palavra (* _ ~ ` ^) some sem cortar o nome ("Ma*ria" vira "Maria"). O resto do que não é letra,
  // acento, espaço, apóstrofo ou hífen (emoji, dígito, |, /, vírgula, ponto) separa palavras: vira espaço ("💎pedro" vira "pedro").
  const limpo = String(bruto ?? '').normalize('NFC')
    .replace(/(?<=\p{L})[*_~`^]+(?=\p{L})/gu, '')
    .replace(/[^\p{L}\p{M}\s'’-]/gu, ' ').trim();
  if (!limpo) return '';
  const palavras = limpo.split(/\s+/).map(p => p.replace(/^['’-]+|['’-]+$/g, '')).filter(Boolean);
  if (!palavras.length) return '';
  for (const p of palavras) if (PALAVRAS_DE_EMPRESA.has(semAcento(p.replace(/['’-]/g, '')))) return '';
  const escolhida = TITULOS_DE_TRATAMENTO.has(semAcento(palavras[0]!)) ? palavras[1] : palavras[0];
  if (!escolhida) return '';
  const nome = escolhida.split(/['’-]/)[0] ?? '';          // "Ana-Clara" vira "Ana"
  if (!/^\p{L}{2,20}$/u.test(nome)) return '';
  const chave = semAcento(nome);
  if (APELIDOS.has(chave) || TITULOS_DE_TRATAMENTO.has(chave) || !/[aeiou]/.test(chave)) return '';
  return nome.charAt(0).toLocaleUpperCase('pt-BR') + nome.slice(1).toLocaleLowerCase('pt-BR');
}

/** O "Oi, Mauro!" (ou "Oi!" quando o nome é recusado). Nunca "Oi, !". */
export const saudacaoComNome = (bruto: unknown): string => {
  const n = primeiroNomeParaCliente(bruto);
  return n ? `Oi, ${n}!` : 'Oi!';
};

const ARTIGO_DA_CONSULTORA: Readonly<Record<string, 'a' | 'o'>> = { nilce: 'a', giovanna: 'a', thiago: 'o', diego: 'o' };

const tiraFormatacao = (s: unknown): string => String(s ?? '').replace(/[*_~`|]/g, '').trim().split(/\s+/)[0] ?? '';

/** O nome de quem atende, na grafia certa ("nilce" vira "Nilce", "fernanda" vira "Fernanda"), mesmo fora dos quatro conhecidos. Vazio quando não há nome. */
export function nomeDaConsultora(bruto: unknown): string {
  const n = tiraFormatacao(bruto);
  if (!n) return '';
  // Tudo minúsculo ou tudo maiúsculo ("fernanda", "FERNANDA") ganha a grafia de nome; grafia mista ("Ana-Clara") só abre com maiúscula.
  const misto = n !== n.toLocaleLowerCase('pt-BR') && n !== n.toLocaleUpperCase('pt-BR');
  return n.charAt(0).toLocaleUpperCase('pt-BR') + (misto ? n.slice(1) : n.slice(1).toLocaleLowerCase('pt-BR'));
}

/** 'a' | 'o' para quem atende; undefined quando o nome não é dos quatro (sem artigo, para não errar o gênero). */
export const generoDaConsultora = (bruto: unknown): 'a' | 'o' | undefined => ARTIGO_DA_CONSULTORA[semAcento(tiraFormatacao(bruto))];

/**
 * Quem atende, com o artigo certo: Nilce e Giovanna "a", Thiago e Diego "o". Nome fora desses quatro: o nome sem artigo. Sem nome:
 * "a consultora". `negrito` põe *asteriscos* só no nome (WhatsApp); `maiuscula` abre a palavra com maiúscula (início de frase).
 */
export function consultoraComArtigo(bruto: unknown, opts: { negrito?: boolean; maiuscula?: boolean } = {}): string {
  const nome = nomeDaConsultora(bruto);
  const g = generoDaConsultora(nome);
  const ajusta = (s: string): string => (opts.maiuscula ? s.charAt(0).toLocaleUpperCase('pt-BR') + s.slice(1) : s);
  if (!nome) return ajusta('a consultora');
  const quem = opts.negrito ? `*${nome}*` : nome;
  return ajusta(g ? `${g} ${quem}` : quem);
}

/** "ela" | "ele" para quem atende; '' quando não dá para saber (nome fora dos quatro ou ausente): quem chama reescreve sem pronome. */
export const pronomeDaConsultora = (bruto: unknown): 'ela' | 'ele' | '' => {
  const g = generoDaConsultora(bruto);
  return g === 'a' ? 'ela' : g === 'o' ? 'ele' : '';
};
