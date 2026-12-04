// Jornada Solar: a cópia do papel gerado (contrato, procuração, recibo) e a conta do "desatualizado".
//
// O papel gerado é guardado no bucket privado `cadastros-venda`, em `vendasolar/<card>.papel-<tipo>.json`, com o HTML (ou texto) pronto. Assim a
// tela reabre o MESMO papel sem gerar de novo (gerar de novo regrava as garantias do contrato e pode mudar a data). A leitura não grava nada.
//
// `base` é a impressão digital (sha256 curto) dos DADOS que entraram no modelo na hora de gerar. Quem lê recalcula com os dados de agora: se
// mudou, o papel está desatualizado (o cliente, o kit ou o valor mudaram depois). Papel sem `base` (gerado antes disso) NÃO conta como desatualizado.

import crypto from 'crypto';
import { lerJsonBruto, gravarJsonBruto, comTrava } from './cadastroVendaBanco';
import type { TipoPapel } from './jornadaSolar';

/**
 * Teto do conteúdo, em bytes. O bucket dos cadastros recusa objeto acima de 256 KB (`LIMITE_CADASTRO_BYTES`), e o JSON leva mais algumas centenas de
 * bytes de título e datas: 200 KB deixa folga. Um contrato real fica na casa de dezenas de KB.
 */
export const LIMITE_PAPEL_BYTES = 200 * 1024;

export interface PapelGuardado {
  conteudo: string;
  formato: 'html' | 'texto';
  titulo: string;
  gerado_em: string;
  por: string;
  /** Impressão digital dos dados de entrada na hora de gerar; null no papel antigo. */
  base: string | null;
}

export const caminhoPapel = (card: number, tipo: TipoPapel): string => `vendasolar/${card}.papel-${tipo}.json`;

export const papelGrande = (conteudo: string): boolean => Buffer.byteLength(conteudo, 'utf8') > LIMITE_PAPEL_BYTES;

const texto = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

/** O que o bucket devolveu, em forma segura. Sem conteúdo ou data válida, não há papel (null). */
export function normalizarPapel(v: unknown): PapelGuardado | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const conteudo = typeof o.conteudo === 'string' ? o.conteudo : '';
  const gerado = typeof o.gerado_em === 'string' && !Number.isNaN(Date.parse(o.gerado_em)) ? o.gerado_em : '';
  if (!conteudo || !gerado) return null;
  return {
    conteudo, formato: o.formato === 'html' ? 'html' : 'texto', titulo: texto(o.titulo, 300), gerado_em: gerado, por: texto(o.por, 80),
    base: typeof o.base === 'string' && /^[0-9a-f]{16,64}$/.test(o.base) ? o.base : null,
  };
}

/** O papel guardado, ou null se não há (obra antiga). Falha de leitura de verdade lança. */
export async function lerPapel(card: number, tipo: TipoPapel): Promise<PapelGuardado | null> {
  return normalizarPapel(await lerJsonBruto(caminhoPapel(card, tipo)));
}

/** Grava (sobrescreve) o papel, dentro da trava da venda: a última gravação vale. */
export async function gravarPapel(card: number, tipo: TipoPapel, por: string, papel: PapelGuardado): Promise<void> {
  await comTrava(`papel:${card}`, por, () => gravarJsonBruto(caminhoPapel(card, tipo), papel));
}

/** JSON com as chaves em ordem fixa (a mesma entrada dá sempre o mesmo texto). */
function estavel(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(estavel).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${estavel(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** A impressão digital dos dados de entrada do modelo. Texto só com espaço a mais nas pontas não muda a conta. */
export function hashDaEntrada(entrada: unknown): string {
  const limpo = JSON.parse(JSON.stringify(entrada ?? null, (_k, x) => (typeof x === 'string' ? x.trim() : x)));
  return crypto.createHash('sha256').update(estavel(limpo)).digest('hex').slice(0, 32);
}

/**
 * Desatualizado? Só quando há `base` guardada E dados de agora para comparar e eles dão outra impressão. Sem `base` (papel antigo) ou sem dados
 * (`atual` null: faltou ler algo) é "não desatualizado": na dúvida, não assusta quem usa.
 */
export function estaDesatualizado(baseGuardada: string | null | undefined, atual: unknown | null): boolean {
  if (!baseGuardada || atual === null || atual === undefined) return false;
  try { return hashDaEntrada(atual) !== baseGuardada; } catch { return false; }
}
