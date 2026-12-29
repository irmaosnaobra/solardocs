/**
 * PACOTE DE FERRAMENTAS: a escada congelada, os degraus já mostrados e o card, em `system_state` (sem migração).
 *
 *   pacote_escada:<userId>          { v, faixa, soma, up, down1, down2, em }
 *   pacote_degrau:<userId>:<grau>   { preco, visto_em, recusado_em, origem }
 *   pacote_card:<userId>            { em }
 *
 * "Uma vez só" é garantido pelo `insert` na chave única (23505 = outra aba chegou antes), nunca por leitura seguida de
 * gravação. Erro de banco LANÇA: seguir sem gravar a recusa deixaria a "última oferta" voltar.
 */

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import {
  GRAUS, JANELA_DEGRAU_MIN, cabeNoTeto, calcularEscada, type Escada, type Faixa, type Grau,
} from './pacoteRegras';

export const ORIGENS = ['card', 'cadeado', 'loja', 'pagina', 'offgrid'] as const;
export type Origem = (typeof ORIGENS)[number];

export interface EscadaGravada extends Escada { v: 1; faixa: Faixa; soma: number; em: string }
export interface DegrauGravado { preco: number; visto_em: string; recusado_em: string | null; origem: Origem | null }
export interface EstadoDaEscada {
  escada: EscadaGravada | null;
  degraus: Partial<Record<Grau, DegrauGravado>>;
  cardVisto: boolean;
}

const kEscada = (u: string): string => `pacote_escada:${u}`;
const kDegrau = (u: string, g: Grau): string => `pacote_degrau:${u}:${g}`;
const kCard = (u: string): string => `pacote_card:${u}`;

const falha = (onde: string, error: { message?: string }): Error => new Error(`system_state (${onde}): ${error.message ?? 'erro'}`);

export async function lerChaves(chaves: string[]): Promise<Map<string, unknown>> {
  const { data, error } = await supabase.from('system_state').select('key, value').in('key', chaves);
  if (error) throw falha('leitura', error);
  return new Map(((data ?? []) as Array<{ key: string; value: unknown }>).map((l) => [l.key, l.value]));
}

/** true = gravou agora; false = a chave já existia. */
export async function inserir(key: string, value: unknown): Promise<boolean> {
  const { error } = await supabase.from('system_state').insert({ key, value });
  if (!error) return true;
  if ((error as { code?: string }).code === '23505') return false;
  throw falha('gravacao', error);
}

export async function lerEstado(userId: string): Promise<EstadoDaEscada> {
  const m = await lerChaves([kEscada(userId), kCard(userId), ...GRAUS.map((g) => kDegrau(userId, g))]);
  const degraus: EstadoDaEscada['degraus'] = {};
  for (const g of GRAUS) {
    const d = m.get(kDegrau(userId, g)) as DegrauGravado | undefined;
    if (d) degraus[g] = d;
  }
  return { escada: (m.get(kEscada(userId)) as EscadaGravada | undefined) ?? null, degraus, cardVisto: m.has(kCard(userId)) };
}

export interface EscadaVigente { escada: EscadaGravada; gravar: 'inserir' | 'trocar' | null }

/**
 * A escada que vale agora, sem gravar nada. O preço congelado não muda. Só recalcula quando o `up` congelado passou do
 * teto da soma atual E nada foi recusado nem houve down mostrado: depois da primeira recusa, nunca (o `up` novo seria
 * menor que um down já recusado e reabriria aquele preço). null = não há preço que compense.
 */
export function escadaVigente(estado: EstadoDaEscada, conta: { faixa: Faixa; soma: number }): EscadaVigente | null {
  const { escada, degraus } = estado;
  if (escada && cabeNoTeto(escada.up, conta.soma)) return { escada, gravar: null };
  const mexeu = !!degraus.down1 || !!degraus.down2 || !!degraus.up?.recusado_em;
  if (mexeu) return null;
  const nova = calcularEscada(conta.faixa, conta.soma);
  if (!nova) return null;
  return {
    escada: { v: 1, faixa: conta.faixa, soma: conta.soma, ...nova, em: new Date().toISOString() },
    gravar: escada ? 'trocar' : 'inserir',
  };
}

/** Grava a escada vigente. Se outra chamada congelou antes, vale a dela. */
export async function congelar(userId: string, v: EscadaVigente): Promise<EscadaGravada> {
  if (v.gravar === null) return v.escada;
  if (v.gravar === 'trocar') {
    const { error } = await supabase.from('system_state').update({ value: v.escada }).eq('key', kEscada(userId));
    if (error) throw falha('escada', error);
    return v.escada;
  }
  if (await inserir(kEscada(userId), v.escada)) return v.escada;
  const outra = (await lerChaves([kEscada(userId)])).get(kEscada(userId)) as EscadaGravada | undefined;
  if (!outra) throw new Error('system_state (escada): existe e nao foi lida');
  return outra;
}

/** Mostrado, sem resposta e ainda dentro da janela. */
export function degrauVivo(d: DegrauGravado | undefined, agora = Date.now()): boolean {
  if (!d || d.recusado_em) return false;
  const visto = Date.parse(d.visto_em);
  return Number.isFinite(visto) && agora - visto < JANELA_DEGRAU_MIN * 60_000;
}

/** Marca o degrau como mostrado. `novo: false` = já tinha sido, e volta a linha gravada. */
export async function verDegrau(
  userId: string, grau: Grau, preco: number, origem: Origem | null,
): Promise<{ novo: boolean; degrau: DegrauGravado }> {
  const degrau: DegrauGravado = { preco, visto_em: new Date().toISOString(), recusado_em: null, origem };
  if (await inserir(kDegrau(userId, grau), degrau)) return { novo: true, degrau };
  const gravado = (await lerChaves([kDegrau(userId, grau)])).get(kDegrau(userId, grau)) as DegrauGravado | undefined;
  if (!gravado) throw new Error('system_state (degrau): existe e nao foi lido');
  return { novo: false, degrau: gravado };
}

/** Grava o degrau já com `recusado_em`. */
export async function recusarDegrau(userId: string, grau: Grau, recusado: DegrauGravado): Promise<void> {
  const { error } = await supabase.from('system_state').update({ value: recusado }).eq('key', kDegrau(userId, grau));
  if (error) throw falha('recusa', error);
}

/** O próximo down ainda não gasto depois deste degrau, já marcado como mostrado. Duas chamadas juntas recebem o mesmo. */
export async function mostrarProximo(
  userId: string, depoisDe: Grau, escada: Escada, origem: Origem | null,
): Promise<{ grau: Grau; preco: number; novo: boolean } | null> {
  for (const grau of GRAUS.slice(GRAUS.indexOf(depoisDe) + 1)) {
    const preco = escada[grau];
    if (preco === null) continue;
    const { novo, degrau } = await verDegrau(userId, grau, preco, origem);
    if (novo || degrauVivo(degrau)) return { grau, preco, novo };
  }
  return null;
}

/** true só para a primeira aba ou aparelho. */
export async function reservarCard(userId: string): Promise<boolean> {
  return inserir(kCard(userId), { em: new Date().toISOString() });
}

export type EventoPacote = 'visto' | 'recusado' | 'pix_gerado' | 'pago';

/** Medição. Falha ao gravar é silenciosa. */
export async function registrarEvento(userId: string, evento: EventoPacote, dados: {
  grau: Grau | null; preco: number; soma: number | null; faixa: Faixa | null; origem: Origem | null;
}): Promise<void> {
  try {
    const { error } = await supabase.from('feature_events').insert({ user_id: userId, feature: 'pacote', event_type: evento, event_data: dados });
    if (error) logger.warn('pacote', `evento ${evento} nao gravado: ${error.message ?? 'erro'}`);
  } catch (err) {
    logger.warn('pacote', `evento ${evento} nao gravado`, err);
  }
}
