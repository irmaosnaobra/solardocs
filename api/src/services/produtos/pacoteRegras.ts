/**
 * PACOTE DE FERRAMENTAS: regras puras (sem banco). Num Pix único o assinante pago leva o que falta das ferramentas do
 * catálogo; o acesso vale enquanto a assinatura estiver paga. O mesmo pacote tem até 3 degraus de preço.
 *
 * As chaves servem só para VENDER. Compra paga é sempre honrada: ler a posse, consultar o Pix e receber o webhook não
 * olham a chave.
 */

/** O `produto` da cobrança. `'pacote'` já é o id do adicional mensal. */
export const PACOTE_ID = 'pacote-ferramentas';
export const PACOTE_NOME = 'Pacote de ferramentas';

export const GRAUS = ['up', 'down1', 'down2'] as const;
export type Grau = (typeof GRAUS)[number];
export type Faixa = 'padrao' | 'especial';
/** Preço de cada degrau, em reais. null = degrau pulado. */
export type Escada = { up: number; down1: number | null; down2: number | null };

/** Quem não tem nenhuma ferramenta própria. */
export const PRECO_PADRAO: Record<Grau, number> = { up: 97, down1: 77, down2: 57 };
/** Quem já tem: percentual da soma do que falta. */
export const PCT_ESPECIAL: Record<Grau, number> = { up: 30, down1: 24, down2: 18 };
export const PISO = 17;
export const SOMA_MINIMA = 90;
/** O pacote nunca custa mais que este percentual da soma do que falta. */
export const TETO_PCT = 60;
/** Dias de assinatura em que o guia (empresa e app) vem antes do card. */
export const DIAS_GUIA = 7;
/** Por quanto tempo um down mostrado e sem resposta ainda vale. */
export const JANELA_DEGRAU_MIN = 30;

/** Falha para o lado seguro: só `'1'` liga. */
export const pacoteLigado = (): boolean => (process.env.PACOTE_FERRAMENTAS_LIGADO || '').trim() === '1';

const listaDeEmails = (): string[] =>
  (process.env.PACOTE_FERRAMENTAS_SO_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

/** Ligado e sem a trava de lançamento: vale para todos (a venda mensal acaba). */
export const pacoteAbertoATodos = (): boolean => pacoteLigado() && listaDeEmails().length === 0;

/** Com a lista preenchida, só esses e-mails passam. */
export function pacoteLigadoPara(email: string | null | undefined): boolean {
  if (!pacoteLigado()) return false;
  const lista = listaDeEmails();
  return lista.length === 0 || lista.includes(String(email ?? '').trim().toLowerCase());
}

export const ehGrau = (v: unknown): v is Grau => typeof v === 'string' && (GRAUS as readonly string[]).includes(v);

/** O preço ainda cabe no teto para esta soma? */
export const cabeNoTeto = (preco: number, soma: number): boolean => preco * 100 <= soma * TETO_PCT;

/** Maior valor terminado em 7 que não passa do percentual, nunca abaixo do piso. */
function terminadoEm7(soma: number, pct: number): number {
  const teto = Math.floor((soma * pct) / 100);
  return Math.max(PISO, teto - ((teto + 3) % 10));
}

/** null = não há pacote para esta soma. */
export function calcularEscada(faixa: Faixa, soma: number): Escada | null {
  if (soma < SOMA_MINIMA) return null;
  let anterior = Infinity;
  const degrau = (g: Grau): number | null => {
    const preco = faixa === 'padrao' ? PRECO_PADRAO[g] : terminadoEm7(soma, PCT_ESPECIAL[g]);
    if (preco >= anterior || !cabeNoTeto(preco, soma)) return null;
    anterior = preco;
    return preco;
  };
  const up = degrau('up');
  return up === null ? null : { up, down1: degrau('down1'), down2: degrau('down2') };
}

/** De qual degrau é este preço (o evento de pagamento só conhece o valor da cobrança). */
export function grauDoValor(escada: Escada | null | undefined, valor: number): Grau | null {
  return GRAUS.find((g) => escada?.[g] === valor) ?? null;
}
