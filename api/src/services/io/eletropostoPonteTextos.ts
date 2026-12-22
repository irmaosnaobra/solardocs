// ─────────────────────────────────────────────────────────────────────────────
// PONTE DO ELETROPOSTO, parte 2: os textos travados pelo dono e a classificação do que a pessoa escreve. Funções puras, sem I/O.
// ─────────────────────────────────────────────────────────────────────────────

import { pediuParar } from './investidorAgentePuro';
import { partesBRT, type Consultor } from './eletropostoPonteEstado';

// ── Textos ──────────────────────────────────────────────────────────────────
// Textos das 3 perguntas trocados por ordem do dono em 22/12/2026 (abordagem com mais curiosidade). Fatos conferidos em
// Desktop\assistente-vendas\base-eletroposto.md, linhas 31 e 58. Proibido citar valor, "renda", "sem custo", prazo ou escassez.
export const saudacao = (d: Date): 'Bom dia' | 'Boa tarde' => (partesBRT(d).min < 12 * 60 ? 'Bom dia' : 'Boa tarde');

/** As 3 frases da pergunta. Tentativa 1 apresenta o modelo, a 2 explica o arrendamento, a 3 é a última. */
export function bolhasPergunta(nome: Consultor, tentativa: number, d: Date): string[] {
  const s = saudacao(d);
  if (tentativa <= 1) {
    return [
      `${s}, aqui é a assistente virtual do ${nome}, sobre eletroposto`,
      'Existe um modelo de eletroposto em que quem investe no ponto é a empresa e quem recebe todo mês é o dono do espaço',
      `Quer que o ${nome} te mostre como funciona?`,
    ];
  }
  if (tentativa === 2) {
    return [
      `${s}, voltando aqui: sou a assistente virtual do ${nome}, sobre eletroposto`,
      'No eletroposto em arrendamento o motorista paga pelo app, o ponto não precisa de funcionário e o dono do espaço recebe todo mês',
      'Quer o contato dele pra ver se o seu espaço serve?',
    ];
  }
  return [
    `${s}, volto uma última vez: sou a assistente virtual do ${nome}, sobre eletroposto`,
    `Se o espaço for seu ou o dono do imóvel topar, o ${nome} estuda se ele serve pro modelo em que a empresa investe no ponto`,
    'Quer que ele olhe o seu?',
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
  [`Sou a assistente virtual do ${nome}, sobre eletroposto`, `Quer que o ${nome} te mostre como funciona?`];
export const avisoGrupoQueixa = (nome: Consultor, cliente: string, telefone: string): string =>
  `${nome} foi chamado e o cliente não foi respondido. ${cliente.trim() || 'Cliente sem nome'} (${telefone}) está reclamando do atendimento.`;


// ── Classificação (funções puras) ───────────────────────────────────────────
export const norm = (t: unknown): string => String(t ?? '').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s\u{1F44D}]/gu, ' ').replace(/\s+/g, ' ').trim();

const SIM_W = '(?:sim+|ok|okay|okey|pode ser|pode sim|pode passar|pode mandar|pode|manda sim|manda ai|manda|claro que sim|claro|quero sim|quero|aceito|bora|beleza|blz|show|fechado|me passa|passa|\\u{1F44D}+)';
const RE_SIM_INTEIRA = new RegExp(`^${SIM_W}(?: (?:${SIM_W}|obrigad[oa]|por favor|pf))*$`, 'u');
const RE_NAO_INTEIRA = /^(?:nao|n|nao obrigad[oa]|obrigad[oa] nao|nao quero|nao tenho interesse|sem interesse|nao tenho|ja tenho|nao precisa)$/;
// Recusa FORTE: vale em qualquer lugar da mensagem.
const RE_NAO_FRASE = /\b(?:nao (?:quero|tenho interesse|me interessa|estou interessad[oa]|sou interessad[oa])|sem interesse|pare|parar|para de (?:me )?mandar|me tira|remov[ae]r?)\b/;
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

// Interesse de verdade: SÓ frase inteira e curta, sem negação (não casa resposta automática de empresa nem frase solta dentro de texto longo).
const RE_INTERESSE_INTEIRA = /^(?:(?:oi|ola|opa|bom dia|boa tarde|boa noite) )?(?:como funciona(?: isso| esse modelo| o modelo)?|(?:me )?explica(?: melhor| como funciona)?|pode (?:me )?explicar(?: melhor)?|quero (?:saber|entender)(?: mais| como funciona)?|me conta(?: mais)?|me fala mais|tenho (?:um |uma )?(?:espaco|terreno|ponto|posto|lote|imovel)(?: sim)?|tenho sim|quanto (?:custa|rende|fica)(?: isso)?|qual (?:o )?(?:valor|preco)|estou interessad[oa]|tenho interesse)(?: sim| por favor| pf)?$/;
// "n" e "nn" isolados também são recusa ("ñ" vira "n" no norm).
const RE_NEGACAO_INTERESSE = /\b(?:nao|nunca|nem|n|nn)\b/;

const limpos = (textos: readonly string[]): string[] => textos.map(norm).filter(Boolean);

export type ClassePergunta = 'sim' | 'nao' | 'duvida' | 'outra';
/** Resposta à pergunta "quer que ele te mostre como funciona?". Na dúvida (mistura de sim e não): 'outra'. */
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
  // Interesse: nenhum texto do lote pode ter negação, e o ÚLTIMO texto (o mais recente; o lote vem em ordem cronológica,
  // mais antigo primeiro) tem de ser a frase curta inteira. Interesse seguido de "esquece" ou "desisti" não conta.
  if (!t.some(x => RE_NEGACAO_INTERESSE.test(x)) && RE_INTERESSE_INTEIRA.test(t[t.length - 1]!)) return 'sim';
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
