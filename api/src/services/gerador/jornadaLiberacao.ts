import type { PrivadoJornada } from './jornadaSolar';
import type { ObraPrivada } from './jornadaObra';
import { nomeSimples } from './solarObras';

// ─────────────────────────────────────────────────────────────────────────────
// "LIBERAR A PRÓXIMA ETAPA POR MINHA CONTA" (03/12/2026). A sequência segue travada por padrão; esta é a exceção com termo: a pessoa assina (aceite + motivo), a
// etapa da vez conclui COM as pendências e a próxima abre. Aqui só o que é puro e comum às duas pontas (etapas 1 a 3 e 4 a 7): a validação do termo, os rótulos
// das pendências e a leitura das liberações gravadas. O texto livre mora nos JSONs privados, nunca no estado assinado.
// ─────────────────────────────────────────────────────────────────────────────

export const MOTIVO_TERMO_MIN = 10;
export const MOTIVO_TERMO_MAX = 300;
export const PENDENTES_MAX = 12;
export const PENDENTE_TAM = 100;

/** O motivo do termo, aparado e sem caractere de controle; null quando não é texto ou fica fora de 10 a 300 caracteres (nunca corta em silêncio). */
export function motivoDoTermo(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return t.length >= MOTIVO_TERMO_MIN && t.length <= MOTIVO_TERMO_MAX ? t : null;
}

/** Os rótulos curtos do que estava pendente: até 12, cada um com até 100 caracteres. */
export function rotulosPendentes(textos: ReadonlyArray<string>): string[] {
  return textos
    .map((t) => String(t ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, PENDENTES_MAX)
    .map((t) => (t.length > PENDENTE_TAM ? `${t.slice(0, PENDENTE_TAM - 1)}…` : t));
}

export interface LiberacaoDaTela { etapa: number; em: string; por: string; motivo: string; pendentes: string[]; aceite?: true }

/**
 * Todas as liberações por termo de uma obra, no mesmo formato: as das etapas 1 a 3 (`liberacoes` do JSON privado da Fase 1) e as forçadas de 4 a 7 que trazem
 * `pendentes` ou `aceite` (a abertura antiga do ADM, sem termo, também aparece, com lista vazia). Mais antiga primeiro.
 */
export function liberacoesDe(venda: PrivadoJornada | null | undefined, obra: ObraPrivada | null | undefined, comAberturaSemTermo = false): LiberacaoDaTela[] {
  const a: LiberacaoDaTela[] = (venda?.liberacoes ?? []).map((x) => ({ etapa: x.etapa, em: x.em, por: x.por, motivo: x.motivo, pendentes: [...x.pendentes] }));
  // A abertura antiga do ADM (sem `aceite`) tem o motivo que ele escreveu quando só ele via: só o ADM a recebe (`comAberturaSemTermo`). Quem vê a obra só recebe o que tem termo.
  const b: LiberacaoDaTela[] = (obra?.forcadas ?? []).filter((x) => comAberturaSemTermo || x.aceite === true).map((x) => ({ etapa: x.etapa, em: x.em, por: x.por, motivo: x.motivo, pendentes: [...(x.pendentes ?? [])], ...(x.aceite ? { aceite: true as const } : {}) }));
  return [...a, ...b].sort((x, y) => (x.em < y.em ? -1 : x.em > y.em ? 1 : 0));
}

/** Grava com UMA segunda tentativa. Devolve o erro da última quando as duas falham (quem chama registra o card e a etapa, nunca o texto). */
export async function gravarComRetentativa(fn: () => Promise<unknown>): Promise<{ ok: true } | { ok: false; erro: unknown }> {
  let erro: unknown;
  for (let t = 0; t < 2; t++) {
    try { await fn(); return { ok: true }; } catch (e) { erro = e; }
  }
  return { ok: false, erro };
}

/** A liberação mais recente de uma etapa (ou null). */
export function ultimaLiberacao(lista: ReadonlyArray<LiberacaoDaTela>, n: number): LiberacaoDaTela | null {
  const so = lista.filter((x) => x.etapa === n);
  return so.length ? so[so.length - 1] : null;
}

/**
 * O `liberacoes` do JSON privado da Fase 1, limpo: etapa de 1 a 3, data ISO, motivo com texto, pendências de até 100 caracteres (12 no máximo), as últimas 20.
 * Entrada ruim cai fora. Vive aqui (e não em `jornadaSolarBanco.ts`) para o arquivo do banco caber no limite de linhas; o resultado é o mesmo.
 */
export function normalizarLiberacoes(v: unknown): NonNullable<PrivadoJornada['liberacoes']> {
  const txt = (x: unknown, max: number): string => (typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
  const out: NonNullable<PrivadoJornada['liberacoes']> = [];
  for (const x of Array.isArray(v) ? v : []) {
    const xo = x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : null;
    const em = xo ? txt(xo.em, 40) : '';
    const et = xo && typeof xo.etapa === 'number' && Number.isInteger(xo.etapa) && xo.etapa >= 1 && xo.etapa <= 3 ? xo.etapa : null;
    const motivo = xo ? txt(xo.motivo, 300) : '';
    if (!xo || !/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(em) || !et || motivo.length < 3) continue;
    out.push({
      etapa: et as 1 | 2 | 3, em, por: nomeSimples(txt(xo.por, 60)).slice(0, 60), motivo,
      pendentes: (Array.isArray(xo.pendentes) ? xo.pendentes : []).map((q) => txt(q, 100)).filter(Boolean).slice(0, 12),
    });
  }
  return out.slice(-20);
}
