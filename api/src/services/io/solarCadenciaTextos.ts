// ─────────────────────────────────────────────────────────────────────────────
// OS TEXTOS DA CADÊNCIA DOS CARDS SOLARES PARADOS (16/12/2026).
//
// Fonte: a seção (A), da Duda, de "follow-up-solar.md" (Venda solar fim de ano), palavra por palavra. Cada toque tem duas bolhas
// no arquivo ("Bom dia, Fulano!" e o corpo); aqui elas saem JUNTAS, numa mensagem só, com uma linha em branco no meio (a linha IO
// manda uma bolha por toque: ver sendFrio). Só quatro coisas mudam por cliente: a saudação (manhã ou tarde), o primeiro nome,
// a consultora dona do card e o WhatsApp dela. Desde 24/12/2026 o dono do card também pode ser o Diego: para ele sai a forma MASCULINA dos
// mesmos textos (CORPOS_MASCULINOS), trocando só a concordância ("o", "ele", "dele"); os textos femininos não mudam.
//
// ── A VARIAÇÃO DO MENSAL 2 ──────────────────────────────────────────────────
// O texto original do Mensal 2 cita a parcela ("condição em 21x no cartão, com o juro da máquina"). A persona da Duda
// (agentes5040/personas/duda.ts, "PREÇO, PARCELA, ECONOMIA E PRAZO") proíbe parcela e financiamento em qualquer fala dela, e este
// robô fala com a voz dela. Por isso sai a variação que o próprio arquivo prevê para o dia em que a condição não vale. O original
// fica guardado em MENSAL_2_COM_21X e só entra se alguém ligar CONDICAO_21X_VALE (dono + revisão da persona, nunca por engano).
// ─────────────────────────────────────────────────────────────────────────────

export type TextoId = 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'M1' | 'M2' | 'M3' | 'M4';

/** Os quatro textos mensais, na ordem em que se revezam (Mensal 1 a 4). */
export const MENSAIS: readonly TextoId[] = ['M1', 'M2', 'M3', 'M4'];
/** Os cinco da escada de primeiro mês (dias 1, 3, 7, 15 e 30). */
export const ESCADA: readonly TextoId[] = ['T1', 'T2', 'T3', 'T4', 'T5'];

/** Só vira true com ordem do dono e a persona da Duda revista: ela proíbe parcela. */
export const CONDICAO_21X_VALE = false;

export const MENSAL_2_COM_21X = 'A gente tem a condição em 21x no cartão, com o juro da máquina, já com instalação e homologação. Quer que a {VENDEDORA} monte seu estudo? O número dela é {WHATS_VENDEDORA}.';
export const MENSAL_2_SEM_21X = 'A papelada com a distribuidora fica toda com a gente. Quer que a {VENDEDORA} comece pelo seu estudo? O número dela é {WHATS_VENDEDORA}.';
const MENSAL_2_COM_21X_MASCULINO = 'A gente tem a condição em 21x no cartão, com o juro da máquina, já com instalação e homologação. Quer que o {VENDEDORA} monte seu estudo? O número dele é {WHATS_VENDEDORA}.';
const MENSAL_2_SEM_21X_MASCULINO = 'A papelada com a distribuidora fica toda com a gente. Quer que o {VENDEDORA} comece pelo seu estudo? O número dele é {WHATS_VENDEDORA}.';

const CORPOS: Readonly<Record<TextoId, string>> = {
  T1: 'Sou a Duda, assistente virtual da Irmãos na Obra. Vi sua simulação de energia solar. Quem faz o seu estudo é a {VENDEDORA}, {WHATS_VENDEDORA}. Ela te chama de manhã ou de tarde? Se não quiser receber estas mensagens, é só responder PARAR.',
  T2: 'Com a sua conta de luz, o estudo sai do tamanho do seu consumo. Uma foto da frente ou print do app já serve. Consegue mandar pra {VENDEDORA} no {WHATS_VENDEDORA}?',
  T3: 'Quer ver como fica o sistema pronto? A {VENDEDORA} te manda fotos de obras que a gente já entregou, é só chamar no {WHATS_VENDEDORA}.',
  T4: 'Pra {VENDEDORA} adiantar seu estudo, sua conta de luz tá vindo de quanto, mais ou menos? Pode responder aqui ou direto com ela no {WHATS_VENDEDORA}.',
  T5: 'Enquanto não tem placa, a conta de luz vem cheia todo mês. Ainda faz sentido pra você ver o estudo? Se sim, a {VENDEDORA} te atende no {WHATS_VENDEDORA}.',
  M1: 'Pra orçar ninguém precisa ir aí, o telhado a gente vê por imagem de satélite. Só falta a sua conta de luz. A {VENDEDORA} recebe a foto no {WHATS_VENDEDORA}.',
  M2: CONDICAO_21X_VALE ? MENSAL_2_COM_21X : MENSAL_2_SEM_21X,
  M3: 'Não quero ficar te enchendo de mensagem. Se não fizer mais sentido, é só me avisar que eu paro. Se fizer, chama a {VENDEDORA} no {WHATS_VENDEDORA}.',
  M4: 'Se o solar não for pra você agora, tudo bem. Conhece alguém com conta de luz alta que queira o estudo? É só passar o contato da {VENDEDORA}, {WHATS_VENDEDORA}.',
};

/** A forma MASCULINA dos mesmos textos, para o dono do card que é homem (hoje o Diego). Só a concordância muda: "a" vira "o", "ela" vira "ele", "dela" vira "dele", "da" vira "do".
 *  Um teste confere que, trocando essas palavras de volta, cada texto é igual ao feminino. */
const CORPOS_MASCULINOS: Readonly<Record<TextoId, string>> = {
  T1: 'Sou a Duda, assistente virtual da Irmãos na Obra. Vi sua simulação de energia solar. Quem faz o seu estudo é o {VENDEDORA}, {WHATS_VENDEDORA}. Ele te chama de manhã ou de tarde? Se não quiser receber estas mensagens, é só responder PARAR.',
  T2: 'Com a sua conta de luz, o estudo sai do tamanho do seu consumo. Uma foto da frente ou print do app já serve. Consegue mandar pra {VENDEDORA} no {WHATS_VENDEDORA}?',
  T3: 'Quer ver como fica o sistema pronto? O {VENDEDORA} te manda fotos de obras que a gente já entregou, é só chamar no {WHATS_VENDEDORA}.',
  T4: 'Pra {VENDEDORA} adiantar seu estudo, sua conta de luz tá vindo de quanto, mais ou menos? Pode responder aqui ou direto com ele no {WHATS_VENDEDORA}.',
  T5: 'Enquanto não tem placa, a conta de luz vem cheia todo mês. Ainda faz sentido pra você ver o estudo? Se sim, o {VENDEDORA} te atende no {WHATS_VENDEDORA}.',
  M1: 'Pra orçar ninguém precisa ir aí, o telhado a gente vê por imagem de satélite. Só falta a sua conta de luz. O {VENDEDORA} recebe a foto no {WHATS_VENDEDORA}.',
  M2: CONDICAO_21X_VALE ? MENSAL_2_COM_21X_MASCULINO : MENSAL_2_SEM_21X_MASCULINO,
  M3: 'Não quero ficar te enchendo de mensagem. Se não fizer mais sentido, é só me avisar que eu paro. Se fizer, chama o {VENDEDORA} no {WHATS_VENDEDORA}.',
  M4: 'Se o solar não for pra você agora, tudo bem. Conhece alguém com conta de luz alta que queira o estudo? É só passar o contato do {VENDEDORA}, {WHATS_VENDEDORA}.',
};

/** Donos de card que são homens: o texto deles sai na forma masculina. */
const DONOS_MASCULINOS: readonly string[] = ['diego'];
export const ehDonoMasculino = (nome: string): boolean => DONOS_MASCULINOS.includes(String(nome ?? '').trim().toLowerCase());

/** "Bom dia" até 11h59 em Brasília, "Boa tarde" depois (a janela de envio acaba às 18h). */
export const saudacaoDaHora = (horaBrasilia: number): 'Bom dia' | 'Boa tarde' => (horaBrasilia < 12 ? 'Bom dia' : 'Boa tarde');

export interface DadosDoToque {
  /** Hora cheia em Brasília (0 a 23). */
  hora: number;
  /** Primeiro nome do cliente, ou null (a saudação sai sem nome, nunca "Bom dia, !"). */
  nome: string | null;
  /** Nome do dono do card (Giovanna, Nilce ou Diego; para o Diego o texto sai na forma masculina). */
  vendedora: string;
  /** O WhatsApp dela, já legível: (34) 99999-9999. */
  whats: string;
}

/** A mensagem inteira do toque: bolha 1 (saudação), uma linha em branco e a bolha 2 (o corpo). */
export function montarMensagem(texto: TextoId, d: DadosDoToque): string {
  const saudacao = d.nome ? `${saudacaoDaHora(d.hora)}, ${d.nome}!` : `${saudacaoDaHora(d.hora)}!`;
  const corpo = (ehDonoMasculino(d.vendedora) ? CORPOS_MASCULINOS : CORPOS)[texto].split('{VENDEDORA}').join(d.vendedora).split('{WHATS_VENDEDORA}').join(d.whats);
  return `${saudacao}\n\n${corpo}`;
}

/** Quantos caracteres cada texto tem sem as variáveis (só para o teste conferir que cabe numa bolha de 900). */
export const textoCru = (texto: TextoId, masculino = false): string => (masculino ? CORPOS_MASCULINOS : CORPOS)[texto];
