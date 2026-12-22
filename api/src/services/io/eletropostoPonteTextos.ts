// ─────────────────────────────────────────────────────────────────────────────
// PONTE DO ELETROPOSTO, parte 2: os textos travados pelo dono e a classificação do que a pessoa escreve. Funções puras, sem I/O.
// ─────────────────────────────────────────────────────────────────────────────

import { pediuParar } from './investidorAgentePuro';
import { partesBRT, type Consultor } from './eletropostoPonteEstado';

// ── Textos (TRAVADOS pelo dono) ─────────────────────────────────────────────
export const saudacao = (d: Date): 'Bom dia' | 'Boa tarde' => (partesBRT(d).min < 12 * 60 ? 'Bom dia' : 'Boa tarde');
const desejo = (d: Date): string => (saudacao(d) === 'Bom dia'
  ? 'um excelente dia, que seja abençoado' : 'uma excelente tarde, que seja abençoada');

/** As 3 frases da pergunta. Tentativa 1 leva o desejo; 2 e 3 abrem com "voltando aqui". */
export function bolhasPergunta(nome: Consultor, tentativa: number, d: Date): string[] {
  const s = saudacao(d);
  const abertura = tentativa <= 1
    ? `${s}, aqui é a assistente virtual do ${nome}, sobre eletroposto. Desejo ${desejo(d)}`
    : `${s}, voltando aqui: sou a assistente virtual do ${nome}, sobre eletroposto`;
  return [
    abertura,
    'Ele faz um atendimento especializado e te explica o modelo de negócio na hora',
    'Quer receber esse atendimento especializado dele?',
  ];
}
/** A pergunta é frio: UMA mensagem, as 3 frases separadas por quebra de linha. */
export const textoPergunta = (nome: Consultor, tentativa: number, d: Date): string =>
  bolhasPergunta(nome, tentativa, d).join('\n');

export function normalizarWa(raw: string | null | undefined): string {
  const d = String(raw ?? '').replace(/\D/g, '');
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
}
export function linkContato(numero: string, nome: Consultor): string {
  return `https://wa.me/${normalizarWa(numero)}?text=`
    + encodeURIComponent(`Oi ${nome}, quero entender o modelo de negócio do eletroposto`);
}
export const bolhasContato = (nome: Consultor, numero: string): string[] => [
  'Ótimo',
  `Esse é o WhatsApp do ${nome}: ${linkContato(numero, nome)}`,
  'É só tocar, a mensagem já vai pronta, ele está te aguardando',
];
export const BOLHA_DESPEDIDA = 'Tudo bem, obrigada pelo retorno e um ótimo dia';
export const BOLHA_QUEIXA = 'Desculpa por isso, já avisei o time pra falarem com você agora';
export const BOLHA_CHECAGEM = 'Conseguiu falar com ele?';
export const BOLHA_QUE_BOM = 'Que bom, tenha um ótimo dia';
export const bolhasDuvida = (nome: Consultor): string[] =>
  [`Sou a assistente virtual do ${nome}, sobre eletroposto`, 'Quer receber esse atendimento especializado dele?'];
export const avisoGrupoQueixa = (nome: Consultor, cliente: string, telefone: string): string =>
  `${nome} foi chamado e o cliente não foi respondido. ${cliente.trim() || 'Cliente sem nome'} (${telefone}) está reclamando do atendimento.`;


// ── Classificação (funções puras) ───────────────────────────────────────────
export const norm = (t: unknown): string => String(t ?? '').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s\u{1F44D}]/gu, ' ').replace(/\s+/g, ' ').trim();

const SIM_W = '(?:sim+|ok|okay|okey|pode ser|pode sim|pode passar|pode mandar|pode|manda sim|manda ai|manda|claro que sim|claro|quero sim|quero|aceito|bora|beleza|blz|show|fechado|me passa|passa|\\u{1F44D}+)';
const RE_SIM_INTEIRA = new RegExp(`^${SIM_W}(?: (?:${SIM_W}|obrigad[oa]|por favor|pf))*$`, 'u');
const RE_NAO_INTEIRA = /^(?:nao|n|nao obrigad[oa]|obrigad[oa] nao|nao quero|nao tenho interesse|sem interesse|nao tenho|ja tenho|nao precisa)$/;
// Recusa FORTE: vale em qualquer lugar da mensagem.
const RE_NAO_FRASE = /\b(?:nao (?:quero|tenho interesse|me interessa)|sem interesse|pare|parar|para de (?:me )?mandar|me tira|remov[ae]r?)\b/;
// Recusa FRACA ("ja tenho", "outra coisa", "outro assunto", "errado"): aparece em frase de dúvida ("ja tenho terreno, como funciona?").
// Só vale se a mensagem inteira tiver até 6 palavras E começar com negação explícita, ou se for exatamente a frase isolada.
const RE_NAO_FRACA = /\b(?:ja tenho|outra coisa|outro assunto|numero errado|errado)\b/;
const RE_NAO_FRACA_ISOLADA = /^(?:ja tenho|outra coisa|outro assunto|numero errado|errado)$/;
const RE_COMECA_COM_NEGACAO = /^(?:nao|nem)\b/;
const naoFraco = (x: string): boolean =>
  RE_NAO_FRACA.test(x) && (RE_NAO_FRACA_ISOLADA.test(x) || (x.split(' ').length <= 6 && RE_COMECA_COM_NEGACAO.test(x)));
// Palavra de aceite solta na mensagem (sem contar a própria recusa: "nao quero" tem "quero" e continua sendo NAO).
const RE_SIM_SOLTO = /\b(?:sim|ok|okay|claro|aceito|pode|manda|quero|bora|passa)\b/;
const RE_NAO_FRASE_G = new RegExp(RE_NAO_FRASE.source, 'g');
const temAceite = (x: string): boolean => RE_SIM_SOLTO.test(x.replace(RE_NAO_FRASE_G, ' '));
const RE_NEGACAO = /\b(?:nao|nunca)\b/;
const RE_DUVIDA = /\b(?:quem (?:e|eh|fala|esta falando|e voce|e ele|ai)|o que (?:e|eh|seria)|do que se trata|qual (?:o )?assunto|que assunto|como assim|que eletroposto)\b/;
const RE_QUEIXA = /\b(?:nao (?:me )?(?:atendeu|atendem|atende|respondeu|responde|responderam|respondem)|ninguem (?:me )?(?:atende|atendeu|respondeu|responde)|sem resposta|ate agora (?:nada|ninguem)|ainda nao me (?:responderam|atenderam|atendeu)|nao consegui|(?:faz|fazem|ha) \d+ (?:minutos?|min|horas?|h) que (?:espero|estou esperando|aguardo))\b/;
const RE_DEU_CERTO = /\b(?:consegui|deu certo|ja falei|ja falamos|ja conversei|falei com ele|ja entrei em contato)\b/;
const RE_NAO_DEU = /\b(?:nao consegui|ninguem (?:me )?(?:atendeu|respondeu)|nao (?:me )?(?:respondeu|atendeu|responderam))\b/;

const limpos = (textos: readonly string[]): string[] => textos.map(norm).filter(Boolean);

export type ClassePergunta = 'sim' | 'nao' | 'duvida' | 'outra';
/** Resposta à pergunta "quer receber o atendimento?". Na dúvida (mistura de sim e não): 'outra'. */
export function classificarPergunta(textosBrutos: readonly string[]): ClassePergunta {
  const t = limpos(textosBrutos);
  if (!t.length) return 'outra';
  // Pedido explícito de parar vale sempre (é opt-out): nunca vira "ambíguo".
  if (pediuParar(textosBrutos)) return 'nao';
  const nao = t.some(x => RE_NAO_INTEIRA.test(x) || RE_NAO_FRASE.test(x) || naoFraco(x));
  const sim = t.some(x => RE_SIM_INTEIRA.test(x));
  // Mistura de recusa e aceite ("sim, não quero", "não quero perder, pode mandar"): na dúvida, não age.
  if (nao && (sim || t.some(temAceite))) return 'outra';
  if (nao) return 'nao';
  if (sim && !t.some(x => RE_NEGACAO.test(x))) return 'sim';
  if (sim) return 'outra';
  if (t.some(x => RE_DUVIDA.test(x))) return 'duvida';
  return 'outra';
}
export function ehQueixa(textos: readonly string[]): boolean {
  return limpos(textos).some(x => RE_QUEIXA.test(x));
}
export type ClasseChecagem = 'deu_certo' | 'nao_deu' | 'outra';
/** Resposta a "Conseguiu falar com ele?". */
export function classificarChecagem(textos: readonly string[]): ClasseChecagem {
  const t = limpos(textos);
  if (!t.length) return 'outra';
  if (t.some(x => RE_NAO_DEU.test(x) || RE_NAO_INTEIRA.test(x) || RE_QUEIXA.test(x))) return 'nao_deu';
  if (t.some(x => RE_SIM_INTEIRA.test(x) || RE_DEU_CERTO.test(x)) && !t.some(x => RE_NEGACAO.test(x))) return 'deu_certo';
  return 'outra';
}
