// ─────────────────────────────────────────────────────────────────────────────
// PONTE DO ELETROPOSTO, parte 1: estado, chaves, calendário e travas (sem nenhum envio de mensagem).
// Chaves de `system_state` (`ep_ponte:<id>` e os claims por INSERT), liga e desliga (EP_PONTE_LIGADO, EP_PONTE_OFF), o prazo
// (EP_PONTE_ATE), a trava das perguntas (EP_PONTE_PERGUNTAS, desligada por padrão), as janelas de Brasília, a leitura dos cards e as travas de fala com a pessoa (silenciado, Helena, 5040, pausa humana).
// Quem usa: eletropostoPonteConsultor.ts (o tick) e eletropostoPonteRespostas.ts (as respostas). O cabeçalho do primeiro explica tudo.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { carregarSilenciados, chaveContato } from '../agents/whatsapp/silenciar';
import { podeFalarComLead } from '../agents/whatsapp/pausaHumana';
import { cedeAAgente } from '../agentes5040/posse';
import { chavesDaHelena } from './investidorAgentePosse';
import { ehCardSemAvisoAutomatico } from '../agenda/origemEtiqueta';

// ── Chaves e constantes ─────────────────────────────────────────────────────
export const EP_PONTE_PREFIX = 'ep_ponte:';
/** Carimbo do envio da pergunta, contado no frio da linha (lineThrottle). */
export const EP_PONTE_SENT_PREFIX = 'ep_ponte_sent:';
export const EP_PONTE_QUEIXA_PREFIX = 'ep_ponte_queixa:';
/** Claims atômicos (insert) de cada envio de resposta: dois relógios do `ep_respostas` não mandam duas vezes. */
export const EP_PONTE_CONTATO_PREFIX = 'ep_ponte_contato:';
export const EP_PONTE_DESPEDIDA_PREFIX = 'ep_ponte_despedida:';
export const EP_PONTE_DUVIDA_PREFIX = 'ep_ponte_duvida:';
export const EP_PONTE_CHECK_PREFIX = 'ep_ponte_check:';
export const EP_PONTE_QUEBOM_PREFIX = 'ep_ponte_quebom:';
/** Card barrado na seleção da pergunta (pausa humana, Helena, 5040, outro card ativo): fora das rodadas até `ate`. */
export const EP_PONTE_BARRADO_PREFIX = 'ep_ponte_barrado:';
/** Resposta a mensagem que a pessoa mandou há mais que isto conta como FRIO (9h às 20h de seg a sáb, teto e espaçamento da linha, carimbo). */
export const RESPOSTA_ATRASADA_MS = 15 * 60 * 1000;
/** Uma resposta só vale para a ÚLTIMA pergunta se ela tem até 7 dias: um "ok" solto semanas depois não solta o contato. */
export const PERGUNTA_VALE_MS = 7 * 24 * 3600_000;
export const BARRADO_POR_MS = 6 * 3600_000;
/** Status de card em atendimento normal: o telefone dele não recebe a pergunta da ponte. */
const STATUS_EM_ATENDIMENTO = ['agendado', 'nao_atendeu', 'em_atendimento', 'falando_whatsapp', 'proposta_apresentada',
  'fez_orcamento', 'meio_a_meio', 'chave_na_mao', 'carregador'];
const INSTANCE_ID_IO = (process.env.ZAPI_INSTANCE_ID_IO || '3F26F6ECE67D72BB7FCA6244BF24326C').trim();
export const STATUS_ELEGIVEIS = ['agendado', 'nao_atendeu'];
export const STATUS_FINAIS = new Set(['fechou', 'sem_interesse', 'cancelado', 'perdido', 'fechou_concorrente']);
const TZ = 'America/Sao_Paulo';
const PRAZO_PADRAO = '2026-12-25';

export type Consultor = 'Diego' | 'Thiago';
export interface EstadoPonte {
  destino: Consultor;
  etapa: 'perguntou' | 'contato' | 'encerrado';
  tentativas: number;
  perguntou_em: string;
  /** Hora da 1ª pergunta: corte das mensagens que valem como resposta. */
  iniciou_em?: string;
  proxima_em?: string;
  naoAtendido?: boolean;
  motivo?: string;
  duvida_respondida?: boolean;
  contato_em?: string;
  checou_em?: string;
  queixa_em?: string;
  /** A checagem pós-contato passou do prazo (60 min) e foi PULADA: `checou_em` fica gravado, mas nada foi enviado. */
  checagem_pulada?: boolean;
}

// Liga: EP_PONTE_LIGADO=1 (na Vercel, valendo desde o deploy de 22/12/2026). Desliga na hora: EP_PONTE_OFF=1 + redeploy.
// Perguntas e repetições nascem PAUSADAS (ordem do dono, 22/12/2026): só saem com EP_PONTE_PERGUNTAS=1. Quando saem, é só de seg a sex,
// 9h-18h de Brasília, até EP_PONTE_ATE (padrão 25/12/2026); fora disso o tick devolve `fora_da_janela`.
export const ligado = (): boolean => (process.env.EP_PONTE_LIGADO || '').trim() === '1';
export const desligadoNaHora = (): boolean => (process.env.EP_PONTE_OFF || '').trim() === '1';
/** Ordem do dono, 22/12/2026: perguntas e repetições (tentativas 1 a 3) nascem DESLIGADAS. Religar só com ordem expressa do dono
 *  (EP_PONTE_PERGUNTAS=1 na Vercel + redeploy com commit novo em `api/`). Respostas, contato, checagem e queixa não dependem disto. */
export const perguntasLigadas = (): boolean => (process.env.EP_PONTE_PERGUNTAS || '').trim() === '1';
export const ativo = (): boolean => ligado() && !desligadoNaHora();
/** Ligada e não desligada na hora: só então o `ep_respostas` amplia a consulta e chama `tratarRespostaPonte`. */
export const ponteAtiva = ativo;

/** Data limite (inclusive) das perguntas e repetições. */
export function dataLimite(): string {
  const v = (process.env.EP_PONTE_ATE || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : PRAZO_PADRAO;
}

// ── Relógio de Brasília ─────────────────────────────────────────────────────
export function partesBRT(d: Date): { ymd: string; dow: number; min: number } {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hour12: false, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(d)) p[x.type] = x.value;
  const h = Number(p.hour) % 24;
  return {
    ymd: `${p.year}-${p.month}-${p.day}`,
    dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(String(p.weekday)),
    min: h * 60 + Number(p.minute),
  };
}

/** Pergunta e repetição: segunda a sexta, 9h00 às 18h00 (inclusive), até EP_PONTE_ATE. */
export function dentroDaJanelaPerguntas(d: Date): boolean {
  const p = partesBRT(d);
  return p.dow >= 1 && p.dow <= 5 && p.min >= 9 * 60 && p.min <= 18 * 60 && p.ymd <= dataLimite();
}

/** Resposta a quem escreveu, contato e checagem: 8h00 às 20h00, todo dia. */
export function dentroDaJanelaRespostas(d: Date): boolean {
  const p = partesBRT(d);
  return p.min >= 8 * 60 && p.min <= 20 * 60;
}

/** Checagem "Conseguiu falar com ele?" (regra 7 do guarda): segunda a sábado, 9h00 às 20h00, até EP_PONTE_ATE (inclusive). */
export function dentroDaJanelaChecagem(d: Date): boolean {
  const p = partesBRT(d);
  return p.dow >= 1 && p.dow <= 6 && p.min >= 9 * 60 && p.min <= 20 * 60 && p.ymd <= dataLimite();
}

/** Resposta ATRASADA (frio): segunda a sábado, 9h00 às 20h00. Não tem o prazo EP_PONTE_ATE: é resposta a quem escreveu. */
export function dentroDaJanelaFrioResposta(d: Date): boolean {
  const p = partesBRT(d);
  return p.dow >= 1 && p.dow <= 6 && p.min >= 9 * 60 && p.min <= 20 * 60;
}

/** Próximo dia útil (segunda a sexta), 9h00 de Brasília (UTC-3, sem horário de verão desde 2019). */
export function proximoDiaUtil9h(d: Date): Date {
  const [y, m, dd] = partesBRT(d).ymd.split('-').map(Number) as [number, number, number];
  let t = Date.UTC(y, m - 1, dd, 12, 0, 0);
  do { t += 86_400_000; } while (![1, 2, 3, 4, 5].includes(partesBRT(new Date(t)).dow));
  return new Date(t);
}

// ── Estado em system_state ──────────────────────────────────────────────────
export const agoraIso = (d: Date = new Date()): string => d.toISOString();
export const chaveEstado = (id: number): string => `${EP_PONTE_PREFIX}${id}`;

export async function lerEstados(): Promise<Map<number, EstadoPonte>> {
  const { data, error } = await supabase.from('system_state').select('key, value')
    .like('key', `${EP_PONTE_PREFIX}%`).limit(1000);
  if (error) throw new Error('ep-ponte: ler estados falhou — ' + error.message);
  const out = new Map<number, EstadoPonte>();
  for (const r of (data ?? []) as Array<{ key: string; value: unknown }>) {
    const m = /^ep_ponte:(\d+)$/.exec(String(r.key));
    if (m && r.value && typeof r.value === 'object') out.set(Number(m[1]), r.value as EstadoPonte);
  }
  return out;
}
export async function lerEstado(id: number): Promise<EstadoPonte | null> {
  const { data } = await supabase.from('system_state').select('value').eq('key', chaveEstado(id)).maybeSingle();
  const v = (data as { value?: unknown } | null)?.value;
  return v && typeof v === 'object' ? (v as EstadoPonte) : null;
}
export async function gravarEstado(id: number, e: EstadoPonte): Promise<void> {
  const em = agoraIso();
  const { error } = await supabase.from('system_state')
    .upsert({ key: chaveEstado(id), value: e, updated_at: em }, { onConflict: 'key' });
  if (error) throw new Error('ep-ponte: gravar estado falhou — ' + error.message);
}
/** Apaga uma chave (claim ou estado). Falha não derruba o tick, mas fica no log com o id do card: claim que sobra segura o card. */
export async function apagarChave(chave: string, id?: number): Promise<void> {
  try {
    const { error } = await supabase.from('system_state').delete().eq('key', chave);
    if (error) logger.error('ep-ponte', 'apagar a chave falhou (o claim pode ter ficado para trás)', { id, chave, erro: String(error.message ?? error) });
  } catch (e) {
    logger.error('ep-ponte', 'apagar a chave falhou (o claim pode ter ficado para trás)', { id, chave, erro: String(e) });
  }
}


// ── Cards e mensagens ───────────────────────────────────────────────────────
export interface CardPonte {
  id: number; cliente_nome: string | null; cliente_telefone: string | null; vendedor_nome?: string | null;
  created_by?: string | null; status?: string | null; created_at?: string | null;
  lead_resposta_at?: string | null; presenca_confirmada_at?: string | null;
}
export const COLUNAS_CARD = 'id, cliente_nome, cliente_telefone, vendedor_nome, created_by, status, created_at, lead_resposta_at, presenca_confirmada_at';

export const telKey = (raw: string | null | undefined): string | null => {
  const d = String(raw || '').replace(/\D/g, '').replace(/^55/, '');
  return d.length < 10 ? null : d.slice(0, 2) + d.slice(-8);
};
export const soDigitos = (raw: string | null | undefined): string => String(raw ?? '').replace(/\D/g, '');

/** Horários (ISO) das mensagens que a PESSOA mandou desde `desde`, do mais novo ao mais antigo. null = não deu para ler. */
export async function entradasDesde(telefone: string | null, desde: string): Promise<string[] | null> {
  const k = telKey(telefone);
  if (!k) return null;
  const { data, error } = await supabase.from('wa_mensagens').select('telefone, momment')
    .eq('from_me', false).eq('is_group', false).eq('instancia', INSTANCE_ID_IO)
    .like('telefone', `%${k.slice(-8)}`).gte('momment', desde)
    .order('momment', { ascending: false }).limit(200);
  if (error) { logger.error('ep-ponte', 'ler entradas falhou', error); return null; }
  return ((data ?? []) as Array<{ telefone: string; momment: string }>)
    .filter(m => telKey(m.telefone) === k).map(m => String(m.momment));
}

function carimboHistorico(d: Date): string {
  return d.toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    .replace(',', ' ·');
}
/** Card para `sem_interesse` com uma linha no histórico (mesmo caminho do restante do código: update direto, guardado pelo status lido). */
export async function marcarSemInteresse(id: number, texto: string, agora: Date = new Date()): Promise<boolean> {
  const { data } = await supabaseGerador.from('agendamentos').select('status, historico').eq('id', id).maybeSingle();
  const card = data as { status?: string | null; historico?: string | null } | null;
  if (!card) return false;
  if (card.status && STATUS_FINAIS.has(String(card.status))) return false;
  const linha = `[${carimboHistorico(agora)} · Sistema] ${texto}`;
  const q = supabaseGerador.from('agendamentos')
    .update({ status: 'sem_interesse', historico: card.historico ? `${linha}\n\n${card.historico}` : linha })
    .eq('id', id);
  const { error } = await (card.status ? q.eq('status', String(card.status)) : q);
  if (error) { logger.error('ep-ponte', 'marcar sem_interesse falhou', { id, erro: String(error.message ?? error) }); return false; }
  return true;
}

export async function cardsPorId(ids: number[]): Promise<Map<number, CardPonte>> {
  const out = new Map<number, CardPonte>();
  if (!ids.length) return out;
  const { data, error } = await supabaseGerador.from('agendamentos').select(COLUNAS_CARD).in('id', ids).limit(1000);
  if (error) throw new Error('ep-ponte: ler cards falhou — ' + error.message);
  for (const c of (data ?? []) as CardPonte[]) out.set(Number(c.id), c);
  return out;
}

// ── Claims atômicos e aviso ao grupo VENDAS ────────────────────────────────
/** Vez atômica: INSERT da chave. Falhou (já existe) = outro relógio já tomou. */
export async function tomarClaim(chave: string, valor: object, agora: Date): Promise<boolean> {
  const { error } = await supabase.from('system_state')
    .insert({ key: chave, value: valor, updated_at: agoraIso(agora) });
  return !error;
}

export interface Travas { bloqueado: (p: string) => boolean; daHelena: Set<string> }
/** Silenciados (todos os motivos de whatsapp_suppression, leitura ESTRITA) e a posse da Helena. Sem conseguir ler, não fala com ninguém. */
export async function carregarTravas(): Promise<Travas | { erro: 'erro_supressao' | 'erro_posse' }> {
  let bloqueado: (p: string) => boolean;
  try {
    bloqueado = await carregarSilenciados({ estrito: true });   // abertura fria: sem saber quem pediu para parar, não manda
  } catch (err) {
    logger.error('ep-ponte', 'ler supressão falhou', err);
    return { erro: 'erro_supressao' };
  }
  const daHelena = await chavesDaHelena().catch(() => null);
  if (!daHelena) return { erro: 'erro_posse' };
  return { bloqueado, daHelena };
}
/** Pode falar com este telefone? Silenciado, Helena, agente 5040 e pausa humana barram. */
export async function podeFalarCom(tel: string, t: Travas): Promise<boolean> {
  const k = chaveContato(tel);
  if (!k || t.bloqueado(tel) || t.daHelena.has(k)) return false;
  if (await cedeAAgente(tel)) return false;
  return (await podeFalarComLead(tel)).pode;
}

/** Cards barrados que ainda não venceram (leitura leve, uma consulta por rodada). Erro de leitura = ninguém barrado. */
export async function lerBarrados(agora: Date): Promise<Set<number>> {
  const { data, error } = await supabase.from('system_state').select('key, value').like('key', `${EP_PONTE_BARRADO_PREFIX}%`).limit(1000);
  const out = new Set<number>();
  if (error) { logger.error('ep-ponte', 'ler os cards barrados falhou', error); return out; }
  for (const r of (data ?? []) as Array<{ key: string; value: { ate?: string } | null }>) {
    const m = /^ep_ponte_barrado:(\d+)$/.exec(String(r.key));
    if (m && Date.parse(String(r.value?.ate ?? '')) > agora.getTime()) out.add(Number(m[1]));
  }
  return out;
}
/** Barra o card por 6 h: a fila não para quando os primeiros candidatos estão todos presos. */
export async function barrarCard(id: number, motivo: string, agora: Date): Promise<void> {
  const ate = new Date(agora.getTime() + BARRADO_POR_MS).toISOString();
  const { error } = await supabase.from('system_state')
    .upsert({ key: `${EP_PONTE_BARRADO_PREFIX}${id}`, value: { ate, motivo }, updated_at: agoraIso(agora) }, { onConflict: 'key' });
  if (error) logger.error('ep-ponte', 'barrar o card falhou (ele volta na próxima rodada)', { id, erro: String(error.message ?? error) });
}

/** O telefone tem OUTRO card ativo que NÃO é do lote? Então está em atendimento normal e a ponte não pergunta. Erro de leitura: 'erro' (segura, sem barrar). */
export async function temOutroCardAtivo(card: CardPonte): Promise<boolean | 'erro'> {
  const k = telKey(card.cliente_telefone);
  if (!k) return true;
  const { data, error } = await supabaseGerador.from('agendamentos').select('id, cliente_telefone, created_by, status')
    .in('status', STATUS_EM_ATENDIMENTO).ilike('cliente_telefone', `%${k.slice(-8)}`).limit(50);
  if (error) { logger.error('ep-ponte', 'checar outro card ativo falhou: segurando a pergunta', error); return 'erro'; }
  return ((data ?? []) as Array<{ id: number; cliente_telefone: string | null; created_by: string | null }>)
    .some(a => Number(a.id) !== Number(card.id) && telKey(a.cliente_telefone) === k && !ehCardSemAvisoAutomatico(a.created_by));
}
