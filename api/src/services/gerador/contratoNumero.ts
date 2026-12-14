// ─────────────────────────────────────────────────────────────────────────────
// NÚMERO DO CONTRATO NO SERVIDOR (13/12/2026; dono: "cria uma sequência"). Uma sequência por TIPO e ANO (prefixo + ano), qualquer que seja o autor:
// depois do CF-T-005 pode vir o CF-D-006. A inicial do autor só entra no rótulo.
//
// SEM migration e sem RPC: cada número emitido é UMA linha de `system_state` (`ctr_num:<PREFIXO>:<ano>:<nnn>`). `key` é única, então o INSERT de um
// número que já existe falha com 23505 e o servidor tenta o próximo. Dois pedidos ao mesmo tempo nunca recebem o mesmo número.
// Risco aceito: número emitido e não usado (a pessoa abriu a prévia e desistiu) fica queimado; quem usa o número da jornada não queima, porque o
// número fica gravado na jornada e é devolvido de novo. Não há reaproveitamento de buraco.
// ─────────────────────────────────────────────────────────────────────────────
import { supabase } from '../../utils/supabase';

/**
 * O último número JÁ USADO por tipo e ano (a sequência começa no seguinte). CF em 2026: 4, porque CF-T-001 (Bruno Cesar), CF-T-002 (Gilmar) e
 * CF-T-004 (Bruno Lages, Jequitiara) já existem; o 003 não foi achado. Confira antes de mexer: baixar este piso repete número de contrato assinado.
 */
export const PISO_NUMERO: Readonly<Record<string, number>> = { 'CF:2026': 4 };
export const PREFIXO_CHAVE_NUMERO = 'ctr_num:';
const TENTATIVAS = 25;

export const chaveNumero = (prefixo: string, ano: number, n: number): string => `${PREFIXO_CHAVE_NUMERO}${prefixo}:${ano}:${String(n).padStart(3, '0')}`;
export const formatarNumero = (prefixo: string, inicial: string, n: number, ano: number): string => `${prefixo}-${inicial}-${String(n).padStart(3, '0')}/${ano}`;

export class ErroNumero extends Error {
  constructor(public codigo: string) { super(`numero-contrato: ${codigo}`); this.name = 'ErroNumero'; }
}
const codigoDe = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? 'desconhecido');

/** O maior número emitido para o tipo e o ano (0 se nenhum). Lê as chaves `ctr_num:<PREFIXO>:<ano>:%`. */
async function maiorEmitido(prefixo: string, ano: number): Promise<number> {
  const prefixoChave = `${PREFIXO_CHAVE_NUMERO}${prefixo}:${ano}:`;
  const { data, error } = await supabase.from('system_state').select('key').like('key', `${prefixoChave}%`).order('key', { ascending: true }).range(0, 999);
  if (error) throw new ErroNumero(codigoDe(error));
  let maior = 0;
  for (const l of (data ?? []) as Array<{ key: string }>) {
    const k = String(l.key);
    if (!k.startsWith(prefixoChave)) continue;
    const n = Number(k.slice(prefixoChave.length));
    if (Number.isInteger(n) && n > maior) maior = n;
  }
  return maior;
}

export interface PedidoNumero { prefixo: string; inicial: string; ano: number; por: string; agora: string; chave?: string | null }

/** Reserva o próximo número da sequência. Lança `ErroNumero('sequencia')` se perder 25 corridas seguidas. */
export async function reservarNumero(p: PedidoNumero): Promise<{ numero: string; n: number }> {
  const piso = PISO_NUMERO[`${p.prefixo}:${p.ano}`] ?? 0;
  let n = Math.max(piso, await maiorEmitido(p.prefixo, p.ano)) + 1;
  for (let t = 0; t < TENTATIVAS; t++, n++) {
    const numero = formatarNumero(p.prefixo, p.inicial, n, p.ano);
    const { error } = await supabase.from('system_state').insert({
      key: chaveNumero(p.prefixo, p.ano, n), value: { numero, por: p.por, em: p.agora, chave: p.chave ?? null }, updated_at: p.agora,
    });
    if (!error) return { numero, n };
    if (codigoDe(error) !== '23505') throw new ErroNumero(codigoDe(error));
  }
  throw new ErroNumero('sequencia');
}
