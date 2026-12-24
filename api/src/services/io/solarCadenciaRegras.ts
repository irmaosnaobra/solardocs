// ─────────────────────────────────────────────────────────────────────────────
// CADÊNCIA DOS CARDS SOLARES PARADOS: AS REGRAS PURAS (16/12/2026).
//
// Ordem do dono: a Duda nunca esquece um cliente solar parado no CRM sem orçamento. Uma mensagem curta, sempre com o nome e o
// WhatsApp da consultora dona do card, nos dias 1, 3, 7, 15 e 30 depois que o card parou e, dali em diante, a cada 30 dias. A
// sequência acaba em 365 dias. Este arquivo NÃO lê banco, NÃO envia e NÃO lê o relógio: quem chama passa o instante. O envio mora
// em solarCadenciaParados.ts.
// ─────────────────────────────────────────────────────────────────────────────

import { ehOrigemEletroposto } from '../agenda/origemEtiqueta';
import { ehCardMudo } from '../agenda/solarRota';
import { STATUS_QUE_NAO_RECEBEM } from '../agenda/solarStatus';
import { ESCADA, MENSAIS, type TextoId } from './solarCadenciaTextos';

const DIA_MS = 24 * 3_600_000;

/** O prefixo do carimbo (e do claim): `solar_cadencia_sent:<cardId>:<n>`. Está em BOT_SENT_PREFIXES, em classes.ts e no PARAR. */
export const PREFIXO_CADENCIA = 'solar_cadencia_sent:';
/** O nome do robô no CHEFE (chefe/classes.ts). */
export const ROBO_CADENCIA = 'solar_cadencia';

/** Dias depois de parado em que cada toque vence: 1, 3, 7, 15, 30 e depois de 30 em 30 até 360. */
export const DIAS_DA_ESCADA: readonly number[] = [1, 3, 7, 15, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360];
/** Depois deste tempo parado o card não recebe mais nada. */
export const FIM_EM_DIAS = 365;
/** Card que já chega com mais que isto parado pula a escada: um toque agora e depois a cada 30 dias. */
export const SALTO_SE_PARADO_MAIS_DE_DIAS = 30;
export const INTERVALO_MENSAL_DIAS = 30;
/** Nunca sai se a linha falou com o telefone (qualquer robô ou pessoa) neste tempo. */
export const ESPERA_DA_LINHA_MS = 48 * 3_600_000;
/** Cota própria do robô: no máximo isto por dia (dia de Brasília). */
export const COTA_POR_DIA = 10;
/** Os donos de quem a Duda acompanha os cards: Giovanna, Nilce e (desde 24/12/2026, quando ele voltou à divisão do solar) Diego. O Thiago tem follow-up próprio, pelo WhatsApp dele, fora deste sistema. */
export const DONAS_DA_CADENCIA: readonly string[] = ['Giovanna', 'Nilce', 'Diego'];
/** As origens de card que são SOLAR de quem fez a simulação (mesma lista das boas-vindas do solar). */
export const ORIGENS_DA_CADENCIA: readonly string[] = ['lead-meta', 'leads-meta', 'lp_solar', 'manychat'];
/** Status em que o card está parado de verdade. */
export const STATUS_PARADOS: readonly string[] = ['nao_atendeu', 'agendado'];
/** `agendado` só conta como parado com o horário vencido há mais que isto. */
export const AGENDADO_VENCIDO_MS = 24 * 3_600_000;

export interface CardParado {
  id: number;
  status: string | null;
  quando: string | null;
  created_at: string | null;
  vendedor_nome: string | null;
  created_by: string | null;
  observacao: string | null;
  cliente_nome: string | null;
  cliente_telefone: string | null;
}

/** Quando o card parou: o horário do card, ou a criação se ele não tem horário. null = sem data que preste. */
export function paradoDesde(c: Pick<CardParado, 'quando' | 'created_at'>): number | null {
  const q = c.quando ? Date.parse(c.quando) : NaN;
  if (Number.isFinite(q)) return q;
  const cr = c.created_at ? Date.parse(c.created_at) : NaN;
  return Number.isFinite(cr) ? cr : null;
}

/** Só o Thiago tira o número da cadência (follow-up dele pelo WhatsApp pessoal). O Diego saiu desta lista em 24/12/2026: ele é dono da cadência como a Giovanna e a Nilce.
 *  O card de ELETROPOSTO continua tirando o telefone (de qualquer dono, inclusive o Diego) pelo `ehOrigemEletroposto` em `cardTiraOTelefone`. */
export const DONOS_QUE_TIRAM_O_TELEFONE: readonly string[] = ['thiago'];

/** Um card QUALQUER do telefone tira o número da cadência: (a) status fora de nao_atendeu/agendado (o cliente andou ou encerrou), (b) dono Thiago (atendido pelo WhatsApp dele), (c) eletroposto (de qualquer dono, o Diego inclusive). */
export function cardTiraOTelefone(c: Pick<CardParado, 'status' | 'vendedor_nome' | 'created_by'>): boolean {
  if (!STATUS_PARADOS.includes(String(c.status ?? '').trim())) return true;
  if (DONOS_QUE_TIRAM_O_TELEFONE.includes(String(c.vendedor_nome ?? '').trim().toLowerCase())) return true;
  return ehOrigemEletroposto(c.created_by);
}

export type MotivoForaDaCadencia =
  | 'dona_fora' | 'nao_solar' | 'eletroposto' | 'mudo' | 'status_fora' | 'nao_parado' | 'sem_telefone' | 'sem_data';

/** Este card PODE entrar na cadência? null = pode; senão o motivo. Só regra de cartão, sem leitura de banco. */
export function motivoDeFora(c: CardParado, agora: number): MotivoForaDaCadencia | null {
  if (!DONAS_DA_CADENCIA.includes(String(c.vendedor_nome ?? '').trim())) return 'dona_fora';
  if (ehOrigemEletroposto(c.created_by)) return 'eletroposto';
  if (!ORIGENS_DA_CADENCIA.includes(String(c.created_by ?? ''))) return 'nao_solar';
  if (ehCardMudo(c.observacao)) return 'mudo';
  const status = String(c.status ?? '').trim();
  if (STATUS_QUE_NAO_RECEBEM.includes(status) || !STATUS_PARADOS.includes(status)) return 'status_fora';
  if (String(c.cliente_telefone ?? '').replace(/\D/g, '').length < 10) return 'sem_telefone';
  const desde = paradoDesde(c);
  if (desde === null) return 'sem_data';
  // `quando` no futuro não é card parado; `agendado` precisa estar vencido há mais de 24 h, `nao_atendeu` já nasce vencido.
  const folga = status === 'agendado' ? AGENDADO_VENCIDO_MS : 0;
  if (desde > agora - folga) return 'nao_parado';
  return null;
}

/** Um toque da cadência que já saiu para o card (lido do carimbo `solar_cadencia_sent:<id>:<n>`). */
export interface ToqueEnviado {
  n: number;
  /** Quando saiu (ms). */
  em: number;
  /** O 1º toque deste card foi o do salto para a fase mensal (card que chegou com mais de 30 dias parado). */
  salto?: boolean;
}

export type Proximo =
  | { tipo: 'fim'; motivo: 'mais_de_365_dias' | 'escada_acabou' }
  | { tipo: 'proximo'; n: number; texto: TextoId; venceEm: number; salto: boolean };

/**
 * Qual é o PRÓXIMO toque do card e quando ele vence. Não diz se já venceu: quem chama compara `venceEm` com o agora.
 *
 * O toque n vence em parado + DIAS[n]. O n vem de quantos toques da cadência já saíram PARA O TELEFONE (fichas duplicadas do mesmo número dividem a mesma sequência). Duas travas por cima do calendário, para um
 * estoque antigo não virar rajada: cada toque espera pelo menos o mesmo intervalo que a escada pede entre ele e o anterior (2, 4, 8,
 * 15 e 30 dias) contado do envio real, e o card com mais de 30 dias no primeiro toque pula a escada (toque 1 agora, depois a cada 30).
 * O toque 1 do salto é o T1 e não um mensal: é o primeiro contato da Duda com o cliente, então leva a apresentação e a linha do PARAR.
 */
export function proximoToque(paradoMs: number, enviados: readonly ToqueEnviado[], agora: number): Proximo {
  if (agora > paradoMs + FIM_EM_DIAS * DIA_MS) return { tipo: 'fim', motivo: 'mais_de_365_dias' };
  const ordenados = [...enviados].sort((a, b) => a.n - b.n);
  const ultimo = ordenados[ordenados.length - 1];
  const n = ultimo ? ultimo.n + 1 : 0;
  const salto = ultimo ? !!ordenados[0]?.salto : agora - paradoMs > SALTO_SE_PARADO_MAIS_DE_DIAS * DIA_MS;

  let venceEm: number;
  let texto: TextoId;
  if (n === 0) {
    venceEm = paradoMs + DIAS_DA_ESCADA[0]! * DIA_MS;
    texto = ESCADA[0]!;
  } else if (salto) {
    venceEm = ultimo!.em + INTERVALO_MENSAL_DIAS * DIA_MS;
    texto = MENSAIS[(n - 1) % MENSAIS.length]!;
  } else {
    if (n >= DIAS_DA_ESCADA.length) return { tipo: 'fim', motivo: 'escada_acabou' };
    const intervalo = (DIAS_DA_ESCADA[n]! - DIAS_DA_ESCADA[n - 1]!) * DIA_MS;
    venceEm = Math.max(paradoMs + DIAS_DA_ESCADA[n]! * DIA_MS, ultimo!.em + intervalo);
    texto = n < ESCADA.length ? ESCADA[n]! : MENSAIS[(n - ESCADA.length) % MENSAIS.length]!;
  }
  if (venceEm > paradoMs + FIM_EM_DIAS * DIA_MS) return { tipo: 'fim', motivo: 'mais_de_365_dias' };
  return { tipo: 'proximo', n, texto, venceEm, salto };
}

/** `solar_cadencia_sent:<chaveContato>:<n>` → os dois. A chave é a do telefone (DDD + 8 dígitos): o toque é contado por TELEFONE, não por card. Chave de outro formato devolve null. */
export function lerChaveDoToque(key: string): { chave: string; n: number } | null {
  if (!key.startsWith(PREFIXO_CADENCIA)) return null;
  const m = /^(\d{10}):(\d+)$/.exec(key.slice(PREFIXO_CADENCIA.length));
  return m ? { chave: m[1]!, n: Number(m[2]) } : null;
}

export const chaveDoToque = (chaveContato: string, n: number): string => `${PREFIXO_CADENCIA}${chaveContato}:${n}`;

/** O começo do dia de Brasília de `agora` (00:00 BRT = 03:00 UTC), o corte da cota diária. */
export function inicioDoDiaBRT(agora: number): string {
  const b = new Date(agora - 3 * 3_600_000);
  const ymd = `${b.getUTCFullYear()}-${String(b.getUTCMonth() + 1).padStart(2, '0')}-${String(b.getUTCDate()).padStart(2, '0')}`;
  return `${ymd}T03:00:00.000Z`;
}

/** O WhatsApp da consultora legível, "(34) 99999-9999". Vazio quando o número não é de 10 ou 11 dígitos (o toque então não sai). */
export function formatarWhats(raw: string | null | undefined): string {
  const d = String(raw ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (d.length !== 10 && d.length !== 11) return '';
  return `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
}
