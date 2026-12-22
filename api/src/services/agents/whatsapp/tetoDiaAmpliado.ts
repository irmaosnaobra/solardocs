// Teto DIÁRIO da linha IO (compartilhado por todos os robôs), com a janela do afrouxamento.
//
// 22/12/2026: 40 → 60 até 25/12 inclusive (dia de Brasília), ordem do dono para a ponte do
// eletroposto. Volta a 40 sozinho no dia 26; frio = teto − reserva transacional (10) = 50.
// A data mora AQUI, no código, e não numa env da Vercel: afrouxamento se desarma sozinho.
// A env LINHA_MAX_DIA, quando numérica (inclusive 0, que trava o dia), continua mandando.
// Só o teto do dia muda: o teto por hora (6), o espaçamento e a janela 9h–20h ficam como estavam.

export const TETO_DIA_BASE = 40;
export const TETO_DIA_AMPLIADO = 60;
/** Último dia (yyyy-mm-dd, America/Sao_Paulo) em que o teto ampliado vale. */
export const ULTIMO_DIA_AMPLIADO = '2026-12-25';

const FORMATO_DIA_BRT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Teto padrão do dia, SEM olhar a env: 60 até 25/12/2026 (Brasília), senão 40. A sonda da retomada usa este. */
export function tetoDiaPadrao(agora: Date = new Date()): number {
  return FORMATO_DIA_BRT.format(agora) <= ULTIMO_DIA_AMPLIADO ? TETO_DIA_AMPLIADO : TETO_DIA_BASE;
}

/** Teto de envios por dia da linha física: a env válida manda, senão o padrão datado. `agora` só existe para os testes. */
export function maxPorDia(agora: Date = new Date()): number {
  const bruto = process.env.LINHA_MAX_DIA;
  const env = Number(bruto);
  if (bruto && Number.isFinite(env)) return env;   // numérica manda, inclusive 0 (trava o dia) e negativa; só vazio ou NaN cai na data
  return tetoDiaPadrao(agora);
}
