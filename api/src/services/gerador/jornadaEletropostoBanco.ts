// ─────────────────────────────────────────────────────────────────────────────
// JORNADA DO ELETROPOSTO: leitura e gravação.
//   - Estado das etapas ... `system_state`, chave `jornada_ep:<chave>`, ASSINADO por HMAC (a chave pública do banco principal lê e escreve aquela
//     tabela, como no solar). Nada pessoal e nenhum dinheiro: só datas, quem fez e o que foi marcado. Escrita com compare-and-swap pelo `updated_at`.
//   - A venda (contratante, escopo, valores, parcelas) ... JSON PRIVADO do bucket `cadastros-venda`, `eletroposto/<chave>.venda.json`.
// Serviço: NÃO importa rota. Nada aqui põe valor pessoal em log: só o código.
// ─────────────────────────────────────────────────────────────────────────────
import crypto from 'crypto';
import { supabase } from '../../utils/supabase';
import { segredoDoVinculo } from './vendaSolarHub';
import { nomeSimples } from './solarObras';
import { lerJsonBruto, gravarJsonBruto, comTrava } from './cadastroVendaBanco';
import { MOTIVOS_ESPERA } from './jornadaSolar';
import { normalizarVenda } from './jornadaEletropostoVenda';
import {
  ACOES_HISTORICO_EP, CHAVE_VALIDA, MAX_HISTORICO, TOTAL_ETAPAS,
  type AcaoHistoricoEp, type EstadoEp, type MarcaEp, type MotivoEspera, type VendaEp,
} from './jornadaEletropostoTipos';

export const PREFIXO_JORNADA_EP = 'jornada_ep:';
export const chaveJornadaEp = (chave: string): string => `${PREFIXO_JORNADA_EP}${chave}`;
export const caminhoVendaEp = (chave: string): string => `eletroposto/${chave}.venda.json`;

export class ErroJornadaEp extends Error {
  constructor(public codigo: string) { super(`jornada-ep: ${codigo}`); this.name = 'ErroJornadaEp'; }
}
const codigoDe = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? 'desconhecido');

// ── Normalização (chaves na ordem do contrato e mapas ordenados: a assinatura é sobre o JSON normalizado) ────────────

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const txt = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const quem = (v: unknown): string => nomeSimples(txt(v, 60)).slice(0, 60);
const dataIso = (v: unknown): string | null => {
  const t = txt(v, 40);
  return /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(t) ? t : null;
};
const ymd = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const idPositivo = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

export function normalizarEstadoEp(chave: string, value: unknown): EstadoEp | null {
  const o = obj(value);
  if (!o || o.v !== 1 || !CHAVE_VALIDA.test(chave) || o.chave !== chave) return null;
  const vendidoEm = dataIso(o.vendido_em);
  if (!vendidoEm) return null;
  const etapas: EstadoEp['etapas'] = {};
  const et = obj(o.etapas) ?? {};
  for (let n = 1; n <= TOTAL_ETAPAS; n++) {
    const x = obj(et[String(n)]);
    const em = x ? dataIso(x.concluida_em) : null;
    if (x && em) etapas[String(n)] = { concluida_em: em, por: quem(x.por) };
  }
  const checklist: EstadoEp['checklist'] = {};
  const ck = obj(o.checklist) ?? {};
  for (const id of Object.keys(ck).filter((k) => /^[a-z0-9_]{1,40}$/.test(k)).sort()) {
    const x = obj(ck[id]);
    const em = x ? dataIso(x.feito_em) : null;
    if (!x || !em) continue;
    const t = txt(x.texto, 200);
    const m: MarcaEp = { feito_em: em, por: quem(x.por), ...(t ? { texto: t } : {}) };
    checklist[id] = m;
  }
  const esp = obj(o.espera);
  const espMotivo = esp && MOTIVOS_ESPERA.includes(esp.motivo as MotivoEspera) ? esp.motivo as MotivoEspera : null;
  const espDesde = esp ? dataIso(esp.desde) : null;
  const can = obj(o.cancelada);
  const canEm = can ? dataIso(can.em) : null;
  const hist: EstadoEp['historico'] = [];
  for (const h of Array.isArray(o.historico) ? o.historico : []) {
    const ho = obj(h);
    const em = ho ? dataIso(ho.em) : null;
    if (!ho || !em || !ACOES_HISTORICO_EP.includes(ho.acao as AcaoHistoricoEp)) continue;
    const n = typeof ho.etapa === 'number' && Number.isInteger(ho.etapa) && ho.etapa >= 1 && ho.etapa <= TOTAL_ETAPAS ? ho.etapa : null;
    const item = typeof ho.item === 'string' && /^[a-z0-9_]{1,40}$/.test(ho.item) ? ho.item : null;
    hist.push({ em, por: quem(ho.por), acao: ho.acao as AcaoHistoricoEp, etapa: n, ...(item ? { item } : {}) });
  }
  return {
    v: 1,
    chave,
    card_id: idPositivo(o.card_id),
    ficha_id: idPositivo(o.ficha_id),
    origem: o.origem === 'carga' ? 'carga' : 'vendido',
    vendido_em: vendidoEm,
    vendido_por: quem(o.vendido_por),
    etapas,
    checklist,
    dia_zero: ymd(o.dia_zero),
    termo_entrega_em: ymd(o.termo_entrega_em),
    espera: esp && espMotivo && espDesde ? { motivo: espMotivo, desde: espDesde, por: quem(esp.por) } : null,
    cancelada: can && canEm ? { em: canEm, por: quem(can.por), motivo: txt(can.motivo, 300) } : null,
    numero_contrato: typeof o.numero_contrato === 'string' && /^[A-Z]{2,4}-[A-Z]-\d{3,}\/\d{4}$/.test(o.numero_contrato) ? o.numero_contrato : null,
    historico: hist.slice(-MAX_HISTORICO),
  };
}

// ── Assinatura ──────────────────────────────────────────────────────────────────────────────────────────────────

export function assinarEstadoEp(chave: string, e: EstadoEp): string | null {
  const n = normalizarEstadoEp(chave, e);
  const segredo = segredoDoVinculo();
  return n && segredo ? crypto.createHmac('sha256', segredo).update(`jornada_ep|${chave}|${JSON.stringify(n)}`).digest('hex') : null;
}
const jaLogadas = new Set<string>();
export function reiniciarLogsDaJornadaEp(): void { jaLogadas.clear(); }

/** O estado do `value` do banco SE a assinatura confere; senão null (e um log único por chave, só o código). */
export function estadoAssinadoEp(chave: string, value: unknown): EstadoEp | null {
  const n = normalizarEstadoEp(chave, value);
  const sig = obj(value)?.sig;
  const esperada = n ? assinarEstadoEp(chave, n) : null;
  if (n && esperada && typeof sig === 'string' && sig.length === esperada.length && crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(esperada, 'utf8'))) return n;
  if (!jaLogadas.has(chave)) { jaLogadas.add(chave); console.error('[jornada-ep] estado sem assinatura válida, ignorado', 'sig_invalida'); }
  return null;
}

// ── Leitura e gravação com compare-and-swap ──────────────────────────────────────────────────────────────────────

/**
 * `versao`: null = a linha não existe; '' = existe sem `updated_at`; senão o `updated_at`.
 * `invalido`: a linha EXISTE mas a assinatura (ou o formato) não confere: `estado` vem null e NINGUÉM pode recriar por cima (ver `mudarEstadoEp`).
 */
export async function lerEstadoEpComVersao(chave: string): Promise<{ estado: EstadoEp | null; versao: string | null; invalido: boolean }> {
  const { data, error } = await supabase.from('system_state').select('key, value, updated_at').eq('key', chaveJornadaEp(chave)).maybeSingle();
  if (error) throw new ErroJornadaEp(codigoDe(error));
  const l = data as { value?: unknown; updated_at?: string | null } | null;
  if (!l) return { estado: null, versao: null, invalido: false };
  const estado = estadoAssinadoEp(chave, l.value);
  return { estado, versao: l.updated_at ?? '', invalido: estado === null };
}

/** O card tem jornada ABERTA (existe, assinatura válida e não cancelada)? Libera o envio de anexo a quem não é sócio nem vendedor do card. */
export async function jornadaEpAbertaDoCard(card: number): Promise<boolean> {
  const { estado } = await lerEstadoEpComVersao(String(card));
  return !!estado && !estado.cancelada;
}

/** true = gravou; false = perdeu a corrida (quem chama lê de novo). */
export async function gravarEstadoEp(chave: string, e: EstadoEp, versaoLida: string | null, agora: string): Promise<boolean> {
  const n = normalizarEstadoEp(chave, e);
  const sig = n ? assinarEstadoEp(chave, n) : null;
  if (!n || !sig) throw new ErroJornadaEp('sem_segredo');
  const value = { ...n, sig };
  const k = chaveJornadaEp(chave);
  if (versaoLida === null) {
    const { error } = await supabase.from('system_state').insert({ key: k, value, updated_at: agora });
    if (!error) return true;
    if (codigoDe(error) === '23505') return false;
    throw new ErroJornadaEp(codigoDe(error));
  }
  const alvo = supabase.from('system_state').update({ value, updated_at: agora }).eq('key', k);
  const { data, error } = await (versaoLida === '' ? alvo.is('updated_at', null) : alvo.eq('updated_at', versaoLida)).select('key');
  if (error) throw new ErroJornadaEp(codigoDe(error));
  return Array.isArray(data) && data.length > 0;
}

/** Todos os estados válidos (chave -> estado) e as chaves de linhas com assinatura inválida. Páginas de 1000; o `_` do LIKE é curinga, então o `startsWith` descarta o excesso. */
export async function lerTodosEstadosEp(): Promise<{ estados: Map<string, EstadoEp>; invalidas: string[] }> {
  const estados = new Map<string, EstadoEp>();
  const invalidas: string[] = [];
  for (let de = 0; de < 100_000; de += 1000) {
    const { data, error } = await supabase.from('system_state').select('key, value')
      .like('key', `${PREFIXO_JORNADA_EP}%`).order('key', { ascending: true }).range(de, de + 999);
    if (error) throw new ErroJornadaEp(codigoDe(error));
    const lote = (data ?? []) as Array<{ key: string; value: unknown }>;
    for (const l of lote) {
      const k = String(l.key);
      if (!k.startsWith(PREFIXO_JORNADA_EP)) continue;
      const chave = k.slice(PREFIXO_JORNADA_EP.length);
      if (!CHAVE_VALIDA.test(chave)) continue;
      const e = estadoAssinadoEp(chave, l.value);
      if (e) estados.set(chave, e); else invalidas.push(chave);
    }
    if (lote.length < 1000) break;
  }
  return { estados, invalidas };
}

export type RecusaEp = { recusa: string; http: number; extra?: Record<string, unknown> };
export const ehRecusaEp = (x: unknown): x is RecusaEp => !!x && typeof x === 'object' && typeof (x as { recusa?: unknown }).recusa === 'string';

/**
 * Lê com versão, aplica `fn` e grava. `base()` monta o estado quando a linha não existe; sem `base`, linha ausente é recusa `nao_existe` (404).
 * `fn` devolve o estado novo, uma recusa ou `null` (nada a mudar: não grava; só vale quando a linha já existia). Assinatura inválida: recusa `estado_invalido` (409). Até 4 voltas; perdeu as 4: `ErroJornadaEp('ocupado')`.
 * Devolve `{ estado, gravou }`.
 */
export async function mudarEstadoEp(
  chave: string, base: (() => EstadoEp) | null, fn: (e: EstadoEp) => EstadoEp | RecusaEp | null,
): Promise<{ estado: EstadoEp; gravou: boolean } | RecusaEp> {
  if (!segredoDoVinculo()) throw new ErroJornadaEp('sem_segredo');
  for (let t = 0; t < 4; t++) {
    const { estado, versao, invalido } = await lerEstadoEpComVersao(chave);
    // Linha que existe com assinatura inválida NUNCA é recriada nem sobrescrita (nem pelo Vendido idempotente nem pela carga): 409 e alguém olha.
    if (invalido) return { recusa: 'estado_invalido', http: 409, extra: { error: 'O registro desta jornada não confere (assinatura inválida). Avise o administrador.' } };
    const atual = estado ?? (base ? base() : null);
    if (!atual) return { recusa: 'nao_existe', http: 404 };
    const r = fn(normalizarEstadoEp(chave, atual) ?? atual);
    if (r === null && estado) return { estado, gravou: false };
    const novo = r ?? atual;   // linha nova montada por `base()` e sem mudança pedida: grava o estado inicial
    if (ehRecusaEp(novo)) return novo;
    const n = normalizarEstadoEp(chave, novo);
    if (!n) throw new ErroJornadaEp('formato');
    if (await gravarEstadoEp(chave, n, versao, new Date().toISOString())) return { estado: n, gravou: true };
  }
  throw new ErroJornadaEp('ocupado');
}

// ── A venda (JSON privado) ───────────────────────────────────────────────────────────────────────────────────────

/** A venda gravada, ou null quando o objeto não existe. Qualquer outra falha lança. */
export async function lerVendaEp(chave: string): Promise<VendaEp | null> {
  const bruto = await lerJsonBruto(caminhoVendaEp(chave));
  return bruto === null ? null : normalizarVenda(bruto);
}

/** Lê, aplica e grava a venda dentro da trava `jornada_ep:<chave>`. `fn` pode devolver null para não gravar. */
export async function mudarVendaEp<T>(
  chave: string, por: string, fn: (atual: VendaEp | null) => { venda: VendaEp; extra: T } | null,
): Promise<{ venda: VendaEp; extra: T } | null> {
  return comTrava(`jornada_ep:${chave}`, por, async () => {
    const lido = await lerJsonBruto(caminhoVendaEp(chave));
    const r = fn(lido === null ? null : normalizarVenda(lido));
    if (r) await gravarJsonBruto(caminhoVendaEp(chave), r.venda);
    return r;
  });
}
