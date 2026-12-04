// ─────────────────────────────────────────────────────────────────────────────
// Filtro de comentário hostil (05/08/2026).
//
// Duas coisas erradas aconteciam antes disto:
//   1) as automações fixadas em anúncio casam com `match_tipo='qualquer'` — ou
//      seja, TODO comentário no anúncio recebia a DM de venda, inclusive
//      "isso é golpe" e xingamento. Responder "Show! O Eletroposto é uma
//      oportunidade..." pra quem xingou é o pior tipo de resposta automática;
//   2) ninguém ficava sabendo. Comentário agressivo em anúncio pago fica na
//      vitrine do post, e é a primeira coisa que o próximo lead lê.
//
// O que este módulo faz: separa hostil de dúvida. "Quanto custa?" continua
// lead; "vocês são picaretas" vira aviso pro dono e NÃO recebe DM.
//
// Puro de propósito (só texto entra) — tem teste, porque falso positivo aqui
// silencia cliente de verdade.
// ─────────────────────────────────────────────────────────────────────────────

// `critica` e `spam` só existem para outra conta (NEXUS, 04/12/2026): crítica ao produto avisa e não oculta; spam
// oculta (se IG_OCULTAR_HOSTIL) e não manda WhatsApp.
export type TipoHostil = 'xingamento' | 'acusacao' | 'ameaca' | 'critica' | 'spam';

export interface Hostilidade {
  hostil: boolean;
  tipo?: TipoHostil;
  termo?: string;
}

const ACENTOS = new RegExp('[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']', 'g');
const norm = (s: string): string =>
  (s || '').toLowerCase().normalize('NFD').replace(ACENTOS, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

// Xingamento explícito. Fragmentos (sem acento) que só aparecem no palavrão.
const XINGAMENTO = [
  'caralho', 'porra', 'merda', 'bosta', 'puta', 'putaria', 'pqp', 'fdp', 'vtnc',
  'vai se fuder', 'vai tomar no', 'foda se', 'desgraca', 'desgracado', 'arrombado',
  'otario', 'babaca', 'idiota', 'imbecil', 'cretino', 'escroto', 'nojento', 'nojenta',
  'palhaco', 'palhacada', 'vagabundo', 'vagabunda', 'safado', 'canalha', 'corno',
  'retardado', 'debil mental', 'burro', 'burra', 'lixo',
];

// Acusação: não é xingamento, mas também não é lead — e o dono precisa ver.
const ACUSACAO = [
  'golpe', 'golpista', 'picareta', 'picaretagem', 'estelionato', 'fraude', 'fraudador',
  'enganacao', 'enganando', 'enganou', 'roubo', 'roubaram', 'ladrao', 'ladroes', '171',
  'charlatao', 'mentiroso', 'mentirosos', 'farsa', 'propaganda enganosa',
  'nao entregam', 'nao entregaram', 'tomei calote', 'calote', 'procon', 'processar',
  'vou denunciar', 'denuncia',
];

const AMEACA = [
  'vou te pegar', 'sei onde voce mora', 'vou acabar com', 'te encontro', 'vai levar processo',
];

/**
 * Casa termo INTEIRO (evita "assassinato" virar xingamento por um pedaço),
 * aceitando o plural — "bando de picaretas" tem que casar com "picareta".
 */
function achar(texto: string, lista: string[]): string | null {
  for (const termo of lista) {
    const re = new RegExp('(^|\\s)' + termo.replace(/\s+/g, '\\s+') + 's?(\\s|$)');
    if (re.test(texto)) return termo;
  }
  return null;
}

// Outra conta (NEXUS): "lixo" deixa de ser xingamento (vira crítica ao produto) e entram mais três.
const XINGAMENTO_OUTRA = [...XINGAMENTO.filter(x => x !== 'lixo'), 'trouxa', 'luladrao', 'gangue'];

/** Escrita com número ("0t4r10", "m3rd4"): só nas palavras que misturam letra e número. "171" e "2026" ficam como estão. */
function destrocarNumeros(t: string): string {
  return t.split(' ').map(w => (/[a-z]/.test(w) && /\d/.test(w)
    ? w.replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a') : w)).join(' ').trim();
}

const NAO_LATINO = /[\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Hebrew}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Devanagari}]/gu;
const LATINO = /\p{Script=Latin}/gu;
/**
 * Telefone com "+" que NÃO é brasileiro: de 10 a 15 dígitos depois do "+", sem começar com 55 e sem cara de número
 * brasileiro digitado com "+" no lugar do DDI ("+34 99123-4567" é DDD 34 + celular; "+34 3234-5678" é DDD + fixo).
 */
function temTelefoneEstrangeiro(texto: string): boolean {
  for (const m of texto.match(/\+[\s\d().-]*/g) || []) {
    const d = m.replace(/\D/g, '');
    if (d.length < 10 || d.length > 15 || d.startsWith('55')) continue;
    if (d.length === 11 && /^[1-9][1-9]9/.test(d)) continue;          // DDD + celular
    if (d.length === 10 && /^[1-9][1-9][2-5]/.test(d)) continue;      // DDD + fixo
    return true;
  }
  return false;
}

/** Spam da outra conta: alfabeto não latino, telefone de outro país, ou só "veja". Devolve o motivo. */
function achaSpam(texto: string): string | null {
  const naoLatinas = (texto.match(NAO_LATINO) || []).length;
  if (naoLatinas > 0 && naoLatinas > (texto.match(LATINO) || []).length) return 'alfabeto nao latino';
  if (temTelefoneEstrangeiro(texto)) return 'telefone estrangeiro';
  if (norm(texto) === 'veja') return 'veja';
  return null;
}

export function classificarHostil(texto: string, opts?: { outraConta?: boolean }): Hostilidade {
  if (!opts?.outraConta) return classificarComum(texto, norm(texto), XINGAMENTO);

  const t = destrocarNumeros(norm(texto));
  const base = t ? classificarComum(texto, t, XINGAMENTO_OUTRA) : { hostil: false };
  if (base.hostil) return base;
  if (t && achar(t, ['lixo'])) return { hostil: true, tipo: 'critica', termo: 'lixo' };
  const motivo = achaSpam(texto || '');
  if (motivo) return { hostil: true, tipo: 'spam', termo: motivo };
  return { hostil: false };
}

function classificarComum(texto: string, t: string, xingamentos: string[]): Hostilidade {
  if (!t) return { hostil: false };

  const x = achar(t, xingamentos);
  if (x) return { hostil: true, tipo: 'xingamento', termo: x };

  const am = achar(t, AMEACA);
  if (am) return { hostil: true, tipo: 'ameaca', termo: am };

  const ac = achar(t, ACUSACAO);
  if (ac) {
    // "é golpe?" é dúvida de quem tem medo de comprar — esse é lead, e dos
    // bons. O limite de tamanho é o que separa a pergunta curta do discurso
    // que só termina em interrogação ("é golpe? não caiam nessa, eu perdi…").
    // Quem cita Procon ou processo entra mesmo perguntando: é reclamação.
    const duvida = /\?/.test(texto) && texto.trim().length <= 50
      && ac !== 'procon' && ac !== 'processar' && ac !== 'vou denunciar' && ac !== 'denuncia';
    if (duvida) return { hostil: false };
    return { hostil: true, tipo: 'acusacao', termo: ac };
  }

  return { hostil: false };
}
