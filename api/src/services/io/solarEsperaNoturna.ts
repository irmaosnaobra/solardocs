// ─────────────────────────────────────────────────────────────────────────────
// A DUDA NÃO FALA DE MADRUGADA (16/12/2026, ordem do dono).
//
// Mensagem da Duda a lead do solar que sai MAIS de 30 minutos depois da última ação do lead (o fim do quiz ou a última mensagem dele) só sai
// das 7h às 21h de Brasília; fora disso espera até as 7h. A confirmação imediata, logo depois do quiz, continua a qualquer hora: a pessoa
// acabou de agir e está olhando o celular. Regra pura, sem banco e sem relógio: quem chama passa o instante.
//
// Quem usa: a rede de segurança das boas-vindas (solarBoasVindas.ts, runSolarBoasVindasTick), que era o único caminho a levar mensagem de
// quem esperou a fila (teto da linha, GitHub Actions atrasado) para a madrugada. O "não marcou" (runSolarQuizLeadsTick) já nasce com janela de 8h
// às 20h, mais apertada que esta, e a fila da Duda (agendaEnvio) só entrega das 7h às 21h.
//
// A ESPERA NUNCA DEIXA O LEAD SEM MENSAGEM: a janela das boas-vindas é de 24 h, e a maior espera possível é a de quem fez a ação às 21h e fala às 7h
// do dia seguinte (10 h). ESPERA_MAXIMA_MS existe para o teste cravar essa conta: se alguém apertar a janela de 7h-21h ou encolher a de 24 h, ele quebra.
// ─────────────────────────────────────────────────────────────────────────────

import { horaBRT } from '../agentes5040/relogio';

/** Até este tempo depois da ação do lead a mensagem sai a qualquer hora (a confirmação imediata). */
export const ATE_QUANDO_SAI_A_QUALQUER_HORA_MS = 30 * 60_000;
export const JANELA_NOTURNA = { de: 7, ate: 21 } as const;
/** A maior espera que esta regra impõe: da hora em que a janela fecha (21h) até ela abrir (7h). */
export const ESPERA_MAXIMA_MS = (24 - JANELA_NOTURNA.ate + JANELA_NOTURNA.de) * 3_600_000;

/** true = SEGURAR (fora das 7h às 21h e já passou de 30 min da última ação do lead). Instante inválido não segura. */
export function seguraDeMadrugada(ultimaAcaoDoLeadMs: number, agoraMs: number): boolean {
  if (!Number.isFinite(ultimaAcaoDoLeadMs) || !Number.isFinite(agoraMs)) return false;
  if (agoraMs - ultimaAcaoDoLeadMs <= ATE_QUANDO_SAI_A_QUALQUER_HORA_MS) return false;
  const h = horaBRT(agoraMs);
  return !(h >= JANELA_NOTURNA.de && h < JANELA_NOTURNA.ate);
}

const DIA_MS = 24 * 3_600_000;

/**
 * A ficha ATRAVESSOU a noite (fora das 7h às 21h) desde a última ação do lead e já passou de 30 min? É a que a regra segurou (ou que o teto da
 * linha segurou até a noite). Ao abrir a janela, às 7h, essas fichas se acumulam: saem UMA por rodada e respeitam o espaçamento da linha, para a
 * manhã não virar rajada (o tick manda até 5 por rodada). A resposta imediata ao quiz (até 30 min) fica fora: sai como sempre saiu.
 */
export function atravessouANoite(ultimaAcaoDoLeadMs: number, agoraMs: number): boolean {
  if (!Number.isFinite(ultimaAcaoDoLeadMs) || !Number.isFinite(agoraMs)) return false;
  if (agoraMs - ultimaAcaoDoLeadMs <= ATE_QUANDO_SAI_A_QUALQUER_HORA_MS) return false;
  const h = horaBRT(ultimaAcaoDoLeadMs);
  if (!(h >= JANELA_NOTURNA.de && h < JANELA_NOTURNA.ate)) return true;   // a própria ação foi de noite
  // o último 21h de Brasília antes de agora: a ficha é anterior a ele?
  const brt = new Date(agoraMs - 3 * 3_600_000);
  let fechou = Date.UTC(brt.getUTCFullYear(), brt.getUTCMonth(), brt.getUTCDate(), JANELA_NOTURNA.ate + 3);
  if (fechou > agoraMs) fechou -= DIA_MS;
  return ultimaAcaoDoLeadMs < fechou;
}
