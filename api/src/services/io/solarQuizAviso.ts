// ─────────────────────────────────────────────────────────────────────────────
// OS AVISOS DO QUIZ SOLAR PARA A EQUIPE (24/10/2026)
//
// O cliente que clica "falar com um especialista agora" vira um card da Nilce no horário real e um aviso no
// celular dela com a ficha, a abertura sugerida e um link "falei com o cliente". Quem sai do quiz depois de deixar o
// WhatsApp, sem marcar e sem clicar, vira um aviso de abandono E (desde 27/10/2026) um card da Nilce na agenda, criado pela parte
// `cards` abaixo. Os avisos falam SÓ com a equipe (Nilce e Thiago); o único jeito de o cliente ouvir algo é a abertura da Duda
// em um card que FALA (vivo.ts), nas condições do chefe anti-ban descritas em `cards`.
//
// REGRAS DO CHEFE ANTI-BAN que moldam este arquivo:
//   · 1 bolha só por aviso;
//   · CLAIM POR INSERT na `system_state` (chave única): `aviso_agora:<lead>`, `lembrete_5:<lead>`, `lembrete_10:<lead>`,
//     `abandono:<lead>`. Nada de Set em memória (a Vercel tem várias instâncias, e o /process-messages tem mais de um chamador);
//   · o aviso "agora" SEMPRE sai para a Nilce (ele leva o link "falei" e os lembretes dependem dele). Quem não pode mandar um
//     2º aviso do mesmo lead é a ficha do 5040: antes de avisar, gravamos `aviso_antigo:<card>` (o mesmo marcador dos avisos
//     antigos), e o fichaTick pula o card. O card de quem saiu sem marcar também ganha `aviso_antigo:<card>` quando o aviso T2 ou
//     a lista das 07:00 cobre o lead (existe `abandono:<lead>`); sem aviso (lead velho demais), é a ficha que avisa a Nilce;
//   · os envios são de robôs registrados em chefe/classes (aviso_interno_p2): `solar_quiz_aviso` (T1, T2), `solar_quiz_lembrete`
//     (T4, T5, T6) e `solar_quiz_lista_manha` (T3). Cada envio deixa o carimbo `solar_quiz_env:` no balde da linha
//     (PREFIXOS_RESPOSTA_AGENTES do lineThrottle: conta no espaçamento e no total da hora, sem segurar agenda nem frio) e
//     entra nos tetos de emergência da linha de 60 por hora e 450 em 24 h (vivoEnvio.ts, prefixosLinha);
//   · o tick manda NO MÁXIMO 1 mensagem por rodada (somando lembretes, abandono, lista das 07:00 e cartão), olha o cooldown da
//     linha antes de cada envio e PARA no primeiro que falhar (o mesmo molde do fichaTick). T1 e T2 nunca viram linha de cartão;
//   · horário conferido no servidor: nada de lembrete, abandono ou "agora" fora do atendimento direto;
//   · mais de 12 avisos por hora para a mesma pessoa: T4 e T5 viram UM cartão a cada 10 min (claim por janela, sem dobra);
//   · o aviso das 07:00 do abandono fora do horário (`SOLAR_QUIZ_FILA_MANHA`, PROPOSTA, ligada por padrão, `0` desliga) e
//     o aviso de 10 min ao Thiago (`SOLAR_QUIZ_ESCALA_THIAGO`, PROPOSTA, ligada por padrão, `0` desliga) esperam o ok do dono;
//   · `SOLAR_QUIZ_AVISOS_OFF=1` cala tudo o que este arquivo envia, sem deploy. A criação do card (parte `cards`) NÃO é desligada por ele.
//
// O link "falei" abre uma PÁGINA com um botão. Só o POST do botão marca (`solar_falei:<lead>`): um GET nunca marca,
// porque a prévia de link do WhatsApp abriria o endereço sozinha.
// ─────────────────────────────────────────────────────────────────────────────

import { randomBytes } from 'crypto';
import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { sendWhatsApp, linhaEmCooldown } from '../agents/zapiClient';
import { marcarAvisoAntigo, chaveAvisoAntigo } from '../agentes5040/chaves';
import { agenteAtendeEste, lerPosse, chaveDaPosse } from '../agentes5040/posse';
import { gravarCardAgora, gravarCardSolar, vagasSolar, agoraLiberadoSolar, rebaixarSaiuAMudo, type CardGravado } from '../agentes5040/agendaSolar';
import { estaBloqueado } from '../agents/whatsapp/silenciar';
import { rotuloDaFaixa, decidirCaminho, DONA_SOLAR, DONOS_DE_SOLAR, divisaoSolarDesligada, artigoDe, MARCA_QUIZ, MARCA_SAIU, PONTOS_CURIOSO, CHAVE_PRIMEIRO_CONTATO, ehCardSaiu } from '../agenda/solarRota';
import { candidatosPorFaixa } from '../agenda/divisaoSolar';
import { TEL_AVISO } from './solarEquipe';
import { chaveDescartadoSolar, marcaDescartaRascunho } from './solarDescarte';
import { donoDoTelefone, telKeySolar } from './solarTelefone';
import {
  horarioAgoraAberto, limparRespostas, limparRespostasExtra, calcularDiagnostico, montarObservacao, ymdBRT,
  type Respostas, type RespostasExtra,
} from './solarQuiz';
import {
  avisoAgora, avisoSaiuSemMarcar, segundoAviso, avisoParaOThiago, listaDas7, cartaoAgrupado, horaBonita, primeiroNomeDe,
  type DadosDaFicha, type DadosCurtos, type ItemDaLista, type OndeSaiu,
} from './solarQuizTextos';

const LOG = 'solar-quiz-aviso';

// ── as chaves de system_state ───────────────────────────────────────────────
export const CHAVES = {
  avisoAgora: 'aviso_agora:',
  falei: 'solar_falei:',
  token: 'solar_falei_token:',
  saiu: 'solar_saiu:',
  abandono: 'abandono:',
  lembrete5: 'lembrete_5:',
  lembrete10: 'lembrete_10:',
  manha: 'solar_quiz_manha:',
  manhaLote: 'solar_quiz_manha_lote:',
  envio: 'solar_quiz_env:',
  cartaoFila: 'solar_quiz_cartao_fila:',
  cartaoLote: 'solar_quiz_cartao_lote:',
  /** O claim do CARD de quem saiu sem marcar (27/10/2026): `card_saiu:<lead>`, valor { card_id, ... }. Um card por lead, mesmo com duas rodadas ou duas instâncias. */
  cardSaiu: 'card_saiu:',
  /** O claim da 1ª mensagem ao cliente que saiu sem marcar: `solar_quiz_1o:<lead>`. Quem ganha (a abertura do card que fala OU o "não marcou" do tick antigo da Duda) fala; o outro cala. */
  quiz1o: CHAVE_PRIMEIRO_CONTATO,
} as const;

/** Os robôs registrados em chefe/classes.ts para os envios deste arquivo. */
export const ROBOS_QUIZ = { aviso: 'solar_quiz_aviso', lembrete: 'solar_quiz_lembrete', listaManha: 'solar_quiz_lista_manha' } as const;
const ROBO_DO_TIPO: Record<string, string> = {
  agora: ROBOS_QUIZ.aviso, abandono: ROBOS_QUIZ.aviso, agendado: ROBOS_QUIZ.aviso,
  lembrete5: ROBOS_QUIZ.lembrete, lembrete10: ROBOS_QUIZ.lembrete, cartao: ROBOS_QUIZ.lembrete,
  manha: ROBOS_QUIZ.listaManha,
};

export const LIMITE_AVISOS_HORA = 12;
export const CARTAO_A_CADA_MS = 10 * 60_000;
export const LEMBRETE_NILCE_MS = 5 * 60_000;
export const LEMBRETE_THIAGO_MS = 10 * 60_000;
/** Lembrete atrasado demais (o tick parou) não vale mais: o cliente já foi atendido ou desistiu. */
const LEMBRETE_VALE_ATE_MS = 40 * 60_000;
export const ABANDONO_APOS_SAIDA_MS = 5 * 60_000;
export const ABANDONO_APOS_SILENCIO_MS = 10 * 60_000;
/** Aviso de abandono mais velho que isto não sai (a janela de 5 a 10 min já passou faz tempo). */
const ABANDONO_VALE_ATE_MS = 60 * 60_000;
const ABANDONO_POR_TICK = 5;
const LEADS_LIDOS = 48 * 3_600_000;

export const desligado = (): boolean => (process.env.SOLAR_QUIZ_AVISOS_OFF || '').trim() === '1';
export const escalaThiagoLigada = (): boolean => (process.env.SOLAR_QUIZ_ESCALA_THIAGO || '').trim() !== '0';
export const filaManhaLigada = (): boolean => (process.env.SOLAR_QUIZ_FILA_MANHA || '').trim() !== '0';

const agoraIso = (ms = Date.now()): string => new Date(ms).toISOString();
const msDe = (iso: unknown): number => { const t = Date.parse(String(iso ?? '')); return Number.isFinite(t) ? t : NaN; };

// ── a camada fina sobre a system_state ──────────────────────────────────────
type Linha = { key: string; value: any; updated_at: string };

/** Claim por INSERT. 'perdeu' = a chave já existia (outro tick, outra instância ou clique repetido). */
export async function reivindicar(chave: string, valor: Record<string, unknown>, quando = Date.now()): Promise<'ganhou' | 'perdeu' | 'erro'> {
  try {
    const { error } = await supabase.from('system_state').insert({ key: chave, value: valor, updated_at: agoraIso(quando) });
    if (!error) return 'ganhou';
    if ((error as { code?: string }).code === '23505') return 'perdeu';
    logger.error(LOG, `claim ${chave.split(':')[0]} falhou`, error);
    return 'erro';
  } catch (err) {
    logger.error(LOG, `claim ${chave.split(':')[0]} lançou`, err);
    return 'erro';
  }
}

/** A linha da chave; null = não existe; 'erro' = a leitura falhou. */
export async function lerChave(chave: string): Promise<Linha | null | 'erro'> {
  try {
    const { data, error } = await supabase.from('system_state').select('key, value, updated_at').eq('key', chave).maybeSingle();
    if (error) return 'erro';
    return (data as Linha | null) ?? null;
  } catch { return 'erro'; }
}

export async function apagarChave(chave: string): Promise<void> {
  try { await supabase.from('system_state').delete().eq('key', chave); } catch (err) { logger.error(LOG, `apagar ${chave.split(':')[0]} falhou`, err); }
}

export async function gravarChave(chave: string, valor: Record<string, unknown>): Promise<void> {
  try {
    const { error } = await supabase.from('system_state').upsert({ key: chave, value: valor, updated_at: agoraIso() }, { onConflict: 'key' });
    if (error) logger.warn(LOG, `gravar ${chave.split(':')[0]} falhou`, error);
  } catch (err) { logger.warn(LOG, `gravar ${chave.split(':')[0]} lançou`, err); }
}

/** As chaves com este prefixo, a partir de `desdeMs` (pelo updated_at). null = a leitura falhou. */
export async function listarChaves(prefixo: string, desdeMs?: number, limite = 500): Promise<Linha[] | null> {
  try {
    let q = supabase.from('system_state').select('key, value, updated_at').like('key', `${prefixo}%`);
    if (desdeMs !== undefined) q = q.gte('updated_at', agoraIso(desdeMs));
    const { data, error } = await q.limit(limite);
    if (error) return null;
    return (data ?? []) as Linha[];
  } catch { return null; }
}

/** As linhas destas chaves EXATAS (em lotes, sem teto de 500 linhas nem ordem). null = alguma leitura falhou. */
export async function lerChavesPorNome(chaves: string[], lote = 100): Promise<Linha[] | null> {
  const unicas = [...new Set(chaves)];
  const out: Linha[] = [];
  try {
    for (let i = 0; i < unicas.length; i += lote) {
      const { data, error } = await supabase.from('system_state').select('key, value, updated_at').in('key', unicas.slice(i, i + lote));
      if (error) return null;
      out.push(...((data ?? []) as Linha[]));
    }
    return out;
  } catch { return null; }
}

// ── o "falei com o cliente" ─────────────────────────────────────────────────
const CODIGO_OK = /^[A-Za-z0-9_-]{8,40}$/;

/** O lead já foi atendido (alguém tocou no botão) DEPOIS de `desdeMs`? Um "falei" de ontem não vale para o clique de hoje.
 *  true | false | null (não deu para ler). */
export async function jaFalou(lead: string, desdeMs = 0): Promise<boolean | null> {
  const l = await lerChave(CHAVES.falei + lead);
  if (l === 'erro') return null;
  if (l === null) return false;
  const em = msDe((l.value as { em?: string })?.em ?? l.updated_at);
  return !Number.isFinite(em) || em >= desdeMs;
}

export type ResultadoFalei =
  | { estado: 'marcado'; nome: string; em: number }
  | { estado: 'ja_estava'; nome: string; em: number }
  | { estado: 'invalido' }
  | { estado: 'erro' };

/** O NOME que a página mostra. Só consulta; nunca marca. */
export async function nomeDoToken(codigo: string): Promise<string | null> {
  if (!CODIGO_OK.test(codigo)) return null;
  const t = await lerChave(CHAVES.token + codigo);
  if (t === 'erro' || t === null) return null;
  return String((t.value as { nome?: string })?.nome ?? '') || 'o cliente';
}

/** O clique no botão (POST). Marca `solar_falei:<lead>` por INSERT; o segundo clique só diz "já estava". */
export async function marcarFalei(codigo: string, quando = Date.now()): Promise<ResultadoFalei> {
  if (!CODIGO_OK.test(codigo)) return { estado: 'invalido' };
  const t = await lerChave(CHAVES.token + codigo);
  if (t === 'erro') return { estado: 'erro' };
  if (t === null) return { estado: 'invalido' };
  const lead = String((t.value as { lead?: string })?.lead ?? '');
  const nome = String((t.value as { nome?: string })?.nome ?? '') || 'o cliente';
  if (!lead) return { estado: 'invalido' };
  const r = await reivindicar(CHAVES.falei + lead, { em: agoraIso(quando), por: 'link' }, quando);
  if (r === 'ganhou') return { estado: 'marcado', nome, em: quando };
  if (r === 'erro') return { estado: 'erro' };
  const antes = await lerChave(CHAVES.falei + lead);
  const em = antes && antes !== 'erro' ? msDe((antes.value as { em?: string })?.em) : NaN;
  // O mesmo cliente que voltou outro dia tem um aviso NOVO: o "falei" de antes do aviso não vale, e o clique de agora o troca.
  const tokenEm = msDe((t.value as { em?: string })?.em);
  if (Number.isFinite(em) && Number.isFinite(tokenEm) && em < tokenEm) {
    await gravarChave(CHAVES.falei + lead, { em: agoraIso(quando), por: 'link' });
    return { estado: 'marcado', nome, em: quando };
  }
  return { estado: 'ja_estava', nome, em: Number.isFinite(em) ? em : quando };
}

// ── o envio, com o limite por hora ──────────────────────────────────────────
export type Pessoa = 'nilce' | 'thiago' | 'giovanna' | 'diego';
/** A ordem em que as filas por pessoa são percorridas (cartão agrupado e lista das 07:00). */
const PESSOAS: readonly Pessoa[] = ['nilce', 'giovanna', 'thiago', 'diego'];
/** O dono do card (nome) como chave de envio. Dono fora dos quatro: null. */
export function pessoaDoDono(dono: unknown): Pessoa | null {
  const n = String(dono ?? '').trim().toLowerCase();
  return (PESSOAS as readonly string[]).includes(n) && DONOS_DE_SOLAR.some(d => d.toLowerCase() === n) ? n as Pessoa : null;
}

async function enviosNaUltimaHora(pessoa: Pessoa, agora: number): Promise<number | null> {
  const l = await listarChaves(`${CHAVES.envio}${pessoa}:`, agora - 3_600_000, 100);
  return l === null ? null : l.length;
}

/** O carimbo do envio no balde da linha (prefixo solar_quiz_env:), com o nome do robô registrado no CHEFE. */
async function carimbarEnvio(pessoa: Pessoa, tipo: string, lead: string): Promise<void> {
  await gravarChave(`${CHAVES.envio}${pessoa}:${tipo}:${lead}`, { em: agoraIso(), robo: ROBO_DO_TIPO[tipo] ?? ROBOS_QUIZ.aviso });
}

/**
 * Manda UMA bolha para a pessoa e deixa o carimbo `solar_quiz_env:` (conta nos 12 por hora e nos tetos da linha). Nunca lança.
 * 'cooldown' = a linha está em cooldown: nada sai (quem chama trata como falha e para o tick).
 */
async function enviarUm(pessoa: Pessoa, texto: string, tipo: string, lead: string): Promise<'enviado' | 'falhou' | 'sem_destino' | 'cooldown'> {
  const tel = TEL_AVISO[pessoa];
  if (!tel) { logger.error(LOG, `sem telefone para ${pessoa}`); return 'sem_destino'; }
  if (linhaEmCooldown('io')) return 'cooldown';
  try { await sendWhatsApp(tel, texto, 'io'); } catch (err) {
    logger.error(LOG, `envio para ${pessoa} falhou`, err);
    return 'falhou';
  }
  await carimbarEnvio(pessoa, tipo, lead);
  return 'enviado';
}

/**
 * SÓ para os lembretes (T4 e T5). Mais de 12 envios na última hora para a mesma pessoa: o lembrete vira uma linha na
 * fila do cartão (`solar_quiz_cartao_fila:<pessoa>:<tipo>:<lead>`), que sai a cada 10 min num texto só (T6).
 * Leitura do contador que falha = envia (zero aviso é pior que um a mais). T1 e T2 NÃO passam por aqui.
 */
async function despachar(pessoa: Pessoa, texto: string, tipo: string, lead: string, agora: number): Promise<'enviado' | 'agrupado' | 'falhou' | 'sem_destino' | 'cooldown'> {
  const n = await enviosNaUltimaHora(pessoa, agora);
  if (n !== null && n >= LIMITE_AVISOS_HORA) {
    await reivindicar(`${CHAVES.cartaoFila}${pessoa}:${tipo}:${lead}`, { lead, tipo, em: agoraIso(agora) }, agora);
    return 'agrupado';
  }
  return enviarUm(pessoa, texto, tipo, lead);
}

// ── o aviso "agora" (T1) ────────────────────────────────────────────────────
export interface PedidoAvisoAgora {
  cardId: number;
  /** `quiz_<DDD+8>`: a mesma chave do rascunho em leads_meta. */
  lead: string;
  ficha: DadosDaFicha;
  /** O horário da ligação que o card guarda. */
  quandoMs: number;
  /** Quem atende (23/11/2026): o aviso vai para ele. Sem dono, a Nilce. */
  dono?: string;
}
export type ResultadoAviso = { enviado: boolean; motivo: 'enviado' | 'desligado' | 'ja_avisado' | 'falhou' | 'sem_destino' | 'cooldown' };

/**
 * T1. O claim é por CARD (`aviso_agora:<id do card>`): o mesmo cliente que clica "agora" em outro dia tem outro card e outro
 * aviso. A marca `aviso_antigo:<card>` (a ficha pula o card) só nasce DEPOIS de ganhar o claim. Claim com ERRO não segura o
 * aviso: sai mesmo assim, e a ficha não é bloqueada. T1 nunca é agrupado em cartão.
 */
export async function avisarAgora(p: PedidoAvisoAgora, agora = Date.now()): Promise<ResultadoAviso> {
  if (desligado()) return { enviado: false, motivo: 'desligado' };
  const codigo = randomBytes(9).toString('base64url');
  const claim = await reivindicar(CHAVES.avisoAgora + p.cardId, { codigo, card_id: p.cardId, lead: p.lead, em: agoraIso(agora) }, agora);
  if (claim === 'perdeu') return { enviado: false, motivo: 'ja_avisado' };
  // Este aviso é o aviso do lead "agora": a ficha do 5040 pula o card (marca `aviso_antigo:<id>`, a mesma dos avisos antigos),
  // e assim a Nilce recebe UM aviso só, o que tem o link "falei".
  if (claim === 'ganhou') await marcarAvisoAntigo(p.cardId);
  await gravarChave(CHAVES.token + codigo, { lead: p.lead, nome: p.ficha.nome, em: agoraIso(agora) });
  const r = await enviarUm(pessoaDoDono(p.dono) ?? 'nilce', avisoAgora({ ...p.ficha, dono: p.ficha.dono ?? p.dono }, horaBonita(p.quandoMs), codigo), 'agora', p.lead);
  return { enviado: r === 'enviado', motivo: r };
}

// ── o aviso de quem MARCOU um horário (T7, 27/10/2026) ──────────────────────
/**
 * T7. O cliente marcou um horário em /quiz/agendar: a Nilce recebe SEMPRE este aviso (com nota, palavra e as fichas), no lugar
 * do cartão genérico do 5040. Mesmo molde do T1: grava `aviso_antigo:<card>` ANTES de enviar (o fichaTick pula o card, então
 * é UMA mensagem só) e envia por `enviarUm`, que olha o cooldown da linha e deixa o carimbo `solar_quiz_env:nilce:agendado:<lead>`
 * (conta nos 12 por hora e nos tetos da linha). A marca só é desfeita quando NADA saiu por falta de condição (cooldown da
 * linha ou sem telefone): aí o fichaTick manda o cartão de reserva. Em falha de envio (5xx, timeout) a marca fica, como no
 * fichaTick: o envio pode ter chegado. Este aviso NÃO obedece a `SOLAR_QUIZ_AVISOS_OFF` (a rota sempre mandou o T7; calar aqui deixaria o cliente marcar sem aviso nenhum quando a ficha está desligada).
 */
export async function avisarAgendado(pessoa: Pessoa, cardId: number, lead: string, texto: string): Promise<ResultadoAviso> {
  await marcarAvisoAntigo(cardId);
  const r = await enviarUm(pessoa, texto, 'agendado', lead);
  if (r === 'cooldown' || r === 'sem_destino') await apagarChave(chaveAvisoAntigo(cardId));
  return { enviado: r === 'enviado', motivo: r };
}

// ── o rascunho do lead, de volta ────────────────────────────────────────────
type Campos = Array<{ name?: string; values?: string[] }>;
const campoDe = (fd: unknown, nome: string): string => {
  const lista = Array.isArray(fd) ? (fd as Campos) : [];
  return String(lista.find(c => c?.name === nome)?.values?.[0] ?? '');
};

export const CAMPO_CODIGOS = 'Respostas (código)';
export const CAMPO_ATIVIDADE = 'Atividade em';

/** Os campos que o rascunho leva para o abandono poder remontar a ficha inteira. */
export function camposDeRecuperacao(resp: Respostas, extra: RespostasExtra, atividadeMs: number): Array<{ name: string; values: string[] }> {
  return [
    { name: CAMPO_CODIGOS, values: [JSON.stringify({ r: resp, x: extra })] },
    { name: CAMPO_ATIVIDADE, values: [agoraIso(atividadeMs)] },
  ];
}

export interface LeadHidratado {
  lead: string; nome: string; tel: string; nota: number; cidadeUf: string; curioso: boolean;
  /** O dono gravado no rascunho (`leads_meta.consultor`), se for um dos quatro; senão null. */
  dono: string | null;
  atividadeMs: number; ficha: DadosDaFicha; contaTxt: string;
}

const DIGITOS = (s: unknown) => String(s ?? '').replace(/\D/g, '');

/** O lead de leads_meta pronto para virar texto. null = rascunho do quiz antigo (sem os códigos) ou ilegível. */
export function hidratarLead(row: Record<string, any>): LeadHidratado | null {
  const bruto = campoDe(row.field_data, CAMPO_CODIGOS);
  if (!bruto) return null;
  let cod: { r?: unknown; x?: unknown };
  try { cod = JSON.parse(bruto); } catch { return null; }
  const resp = limparRespostas(cod.r);
  if (!resp.conta) return null;
  const extra = limparRespostasExtra(cod.x);
  const tel = DIGITOS(row.whatsapp);
  const nota = Number(campoDe(row.field_data, 'Pontos'));
  const caminho = campoDe(row.field_data, 'Caminho');
  const atividade = msDe(campoDe(row.field_data, CAMPO_ATIVIDADE) || row.created_time);
  const diag = calcularDiagnostico(resp, extra);
  const cidadeUf = String(row.cidade ?? '') || resp.cidade;
  const nome = String(row.nome ?? '').trim();
  if (!tel || !nome || !Number.isFinite(atividade)) return null;
  const donoLido = String(row.consultor ?? '').trim();
  const dono = DONOS_DE_SOLAR.includes(donoLido) ? donoLido : null;
  return {
    lead: String(row.lead_id), nome, tel, nota: Number.isFinite(nota) ? nota : 0, cidadeUf, curioso: caminho === 'curioso', dono,
    atividadeMs: atividade, contaTxt: rotuloDaFaixa(resp.conta) ?? '',
    ficha: {
      nome, tel, nota: Number.isFinite(nota) ? nota : 0, cidadeUf, resp, extra, diag, kwh: diag?.kwh_mes ?? null, ...(dono ? { dono } : {}),
      utmSource: campoDe(row.field_data, 'utm_source') || null, utmCampaign: campoDe(row.field_data, 'utm_campaign') || null,
    },
  };
}

const curtoDe = (l: LeadHidratado): DadosCurtos => ({ nome: l.nome, nota: l.nota, cidadeUf: l.cidadeUf, tel: l.tel, conta: l.contaTxt });

const COLUNAS_LEAD = 'lead_id, nome, whatsapp, cidade, field_data, agendado_id, created_time, form_id, consultor';
async function lerLeads(ids: string[]): Promise<Map<string, Record<string, any>>> {
  const out = new Map<string, Record<string, any>>();
  if (!ids.length) return out;
  try {
    const { data, error } = await supabaseGerador.from('leads_meta').select(COLUNAS_LEAD).in('lead_id', ids);
    if (error) throw error;
    for (const r of (data ?? []) as Array<Record<string, any>>) out.set(String(r.lead_id), r);
  } catch (err) { logger.error(LOG, 'ler leads falhou', err); }
  return out;
}

// ── a marca de saída (o beacon da página) ───────────────────────────────────
/** SÓ grava uma marca. Só se o rascunho existir (sem rascunho não há ficha para avisar). Nunca envia nada. */
export async function gravarSaida(lead: string, onde: OndeSaiu, agora = Date.now()): Promise<boolean> {
  try {
    const { data, error } = await supabaseGerador.from('leads_meta').select('lead_id').eq('lead_id', lead).limit(1);
    if (error || !data?.length) return false;
  } catch { return false; }
  await gravarChave(CHAVES.saiu + lead, { em: agoraIso(agora), onde });
  return true;
}

// ── o tick: lembretes, abandono, lista das 07:00 e cartão ───────────────────
export interface ResultadoTick {
  motivo?: string;
  lembretes: { nilce: number; thiago: number };
  abandonos: { enviados: number; fila: number; pulados: number };
  /** Os cards criados nesta rodada para quem saiu sem marcar (27/10/2026): os que falam (abertura da Duda) e os mudos. */
  cards: { falam: number; mudos: number };
  manha: { enviada: number };
  cartoes: { enviados: number };
  /** O tick parou porque um envio falhou ou a linha está em cooldown. */
  parou?: 'falha' | 'cooldown';
}
const vazio = (): ResultadoTick => ({ lembretes: { nilce: 0, thiago: 0 }, abandonos: { enviados: 0, fila: 0, pulados: 0 }, cards: { falam: 0, mudos: 0 }, manha: { enviada: 0 }, cartoes: { enviados: 0 } });

/** No máximo 1 envio por rodada, somando as 4 partes; o primeiro 'falhou' ou cooldown para tudo (molde do fichaTick). */
interface Rodada { gasto: boolean; parou: boolean }
const livre = (c: Rodada): boolean => !c.gasto && !c.parou;
const falhou = (res: string): boolean => res === 'falhou' || res === 'sem_destino' || res === 'cooldown';

/** 5 min sem "falei": 2º aviso à Nilce. 10 min: aviso ao Thiago (atrás de SOLAR_QUIZ_ESCALA_THIAGO). Só dentro do horário. */
async function lembretes(agora: number, r: ResultadoTick, c: Rodada): Promise<void> {
  if (!horarioAgoraAberto(agora)) return;
  const avisos = await listarChaves(CHAVES.avisoAgora, agora - LEMBRETE_VALE_ATE_MS - 60_000);
  if (!avisos?.length) return;
  const idDe = (a: Linha) => String((a.value as { lead?: string })?.lead ?? '');
  const leads = await lerLeads(avisos.map(idDe).filter(Boolean));
  for (const a of avisos) {
    if (!livre(c)) return;
    const lead = idDe(a);
    const em = msDe((a.value as { em?: string })?.em);
    const codigo = String((a.value as { codigo?: string })?.codigo ?? '');
    if (!lead || !Number.isFinite(em) || !codigo) continue;
    const idade = agora - em;
    if (idade < LEMBRETE_NILCE_MS || idade > LEMBRETE_VALE_ATE_MS) continue;
    // "Falei" (depois deste aviso) cancela. Leitura que falha = não manda (lembrete a mais, para quem já falou, é o que o botão existe para evitar).
    if ((await jaFalou(lead, em)) !== false) continue;
    const hid = leads.get(lead) ? hidratarLead(leads.get(lead)!) : null;
    if (!hid) continue;
    const curto = curtoDe(hid);
    const donoPessoa: Pessoa = pessoaDoDono(hid.dono) ?? 'nilce';
    const chave5 = CHAVES.lembrete5 + a.key.slice(CHAVES.avisoAgora.length);
    const chave10 = CHAVES.lembrete10 + a.key.slice(CHAVES.avisoAgora.length);
    if ((await reivindicar(chave5, { em: agoraIso(agora) }, agora)) === 'ganhou') {
      // O 2º aviso vai para QUEM ATENDE o lead (23/11/2026), não mais sempre para a Nilce. O contador `lembretes.nilce` conta este.
      const res = await despachar(donoPessoa, segundoAviso(curto, codigo), 'lembrete5', lead, agora);
      if (falhou(res)) { await apagarChave(chave5); c.parou = true; r.parou = res === 'cooldown' ? 'cooldown' : 'falha'; return; }
      if (res === 'enviado') { r.lembretes.nilce++; c.gasto = true; return; }
    }
    // O aviso de 10 min é a escalada para o Thiago: quando o dono do card É o Thiago, não há para quem escalar (23/11/2026).
    if (donoPessoa !== 'thiago' && idade >= LEMBRETE_THIAGO_MS && escalaThiagoLigada() && livre(c)
      && (await reivindicar(chave10, { em: agoraIso(agora) }, agora)) === 'ganhou') {
      const res = await despachar('thiago', avisoParaOThiago(curto, Math.round(idade / 60_000), hid.dono ?? DONA_SOLAR), 'lembrete10', lead, agora);
      if (falhou(res)) { await apagarChave(chave10); c.parou = true; r.parou = res === 'cooldown' ? 'cooldown' : 'falha'; return; }
      if (res === 'enviado') { r.lembretes.thiago++; c.gasto = true; return; }
    }
  }
}

// ── o card de quem saiu sem marcar (27/10/2026) ─────────────────────────────
// Regra do dono: todo lead que chega cai na agenda. O lead do quiz que deixou o WhatsApp e saiu sem marcar ganha um card da
// Nilce, sem Schedule (o cliente não agendou, e o Meta só aprende com quem clicou). O card NASCE para todo lead; o que muda
// é QUEM fala com o cliente (decisão do chefe anti-ban):
//   · FALA: a abertura de 1 bolha da Duda nova (vivo.ts) é a única mensagem. Só quando TUDO vale: entre 7h e 21h, não é curioso,
//     a Nilce não falou com ele, não é fora do padrão, a Duda atende este telefone, o tick antigo ("não marcou") não falou, e
//     o claim `solar_quiz_1o:<lead>` foi ganho ANTES do insert. Um por rodada.
//   · MUDO (todo o resto): `boas_vindas_at`, `bomdia_at` e `lembrete_5min_at` nascem carimbados e a 1ª linha diz MUDO
//     (solarAgendaGiovanna não fala com ele nem depois que o NÃO ATENDEU zerar os carimbos). Até 5 por rodada.
// Entre 21h e 7h não cria (o lead segue dentro das 48 h e o card sai na 1ª rodada das 7h). Esta parte NÃO envia nada e não
// consome o "1 envio por rodada" do tick.
const FORM_QUIZ = 'quiz_solar';
const FORM_QUIZ_TESTE = 'quiz_solar_teste';
export const CARDS_MUDOS_POR_TICK = 5;
export const CARDS_QUE_FALAM_POR_TICK = 1;
const CARD_HORA_DE = 7;
const CARD_HORA_ATE = 21;
const VAGAS_LIDAS = 8;
/** O carimbo do tick antigo da Duda (solarBoasVindas.ts): `solar_boasvindas_sent:` + `quiz_` + lead_id, e o lead_id já começa com `quiz_`. */
const CARIMBO_NAO_MARCOU = 'solar_boasvindas_sent:quiz_';
/** Claim `card_saiu:` sem card_id há mais que isto: o tick morreu no meio, e o claim volta (o card, se nasceu, é achado pelo telefone). */
const CLAIM_PRESO_MS = 10 * 60_000;

const horaBRT = (ms: number): number => new Date(ms - 3 * 3_600_000).getUTCHours();

/** Quando o rascunho venceu: 5 min depois da marca de saída (se for depois da última atividade) ou 10 min depois da atividade. */
function vencimentoDoLead(hid: LeadHidratado, marca?: Linha): { vence: number; onde: OndeSaiu } {
  const saiuEm = marca ? msDe((marca.value as { em?: string })?.em) : NaN;
  // A marca só vale se for DEPOIS da última atividade (quem refez o quiz depois de sair começa de novo).
  const marcaValida = Number.isFinite(saiuEm) && saiuEm >= hid.atividadeMs;
  const vence = marcaValida ? saiuEm + ABANDONO_APOS_SAIDA_MS : hid.atividadeMs + ABANDONO_APOS_SILENCIO_MS;
  const ondeBruto = marcaValida ? String((marca!.value as { onde?: string })?.onde ?? '') : '';
  const onde: OndeSaiu = ondeBruto === 'whatsapp' || ondeBruto === 'horarios' ? ondeBruto : 'diagnostico';
  return { vence, onde };
}

const UTMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

/** A observação do card: a ficha do quiz com a 1ª linha trocada. Fala: `... SAIU SEM MARCAR · <tipo> · LIGAÇÃO`. Mudo: `... SAIU SEM MARCAR · MUDO · LIGAÇÃO`. */
export function observacaoDoCardSaiu(hid: LeadHidratado, mudo: boolean, dono: string = hid.dono ?? DONA_SOLAR): string {
  const resp = hid.ficha.resp;
  const dec0 = decidirCaminho(resp, null, telKeySolar(hid.tel), [dono]);
  // Todo lead novo é ligação de quem a divisão por conta apontou (23/11/2026); o curioso também (a ficha diz que a nota é de curioso).
  const dec = {
    ...dec0, caminho: 'ligacao' as const, candidatos: [dono],
    ...(dec0.caminho === 'curioso' ? { motivo: `Curioso (${dec0.pontos} pontos, abaixo de ${PONTOS_CURIOSO}) que saiu do quiz sem marcar: ligação ${artigoDe(dono)} ${dono}.` } : {}),
  };
  const base = montarObservacao(resp, dec, null, false, { respostas: hid.ficha.extra, diag: hid.ficha.diag });
  const [linha0, ...resto] = base.split('\n');
  if (!mudo) return [`${MARCA_SAIU}${linha0.slice(MARCA_QUIZ.length)}`, ...resto].join('\n');
  const tipo = linha0.split(' · ')[1] ?? 'Imóvel';
  return [`${MARCA_SAIU} · MUDO · LIGAÇÃO`, `Onde: ${tipo}`, ...resto].join('\n');
}

/** Quem fica com o card de quem saiu sem marcar: o dono que o /quiz gravou no rascunho; sem ele, o 1º da divisão por conta de luz. Com
 *  `SOLAR_DIVISAO_OFF=1`, a Nilce. Nunca lança. */
export async function donoDoCardSaiu(hid: LeadHidratado): Promise<string> {
  return (await candidatosDoCardSaiu(hid))[0] ?? DONA_SOLAR;
}

/** A lista de quem pode ficar com o card de quem saiu sem marcar, pela tabela da faixa (ate400 Giovanna, 400_800 Nilce 80 e Giovanna 20,
 *  800_1200 Thiago 30 / Nilce 40 / Diego 30, 1200_2000 Thiago 40 / Nilce 20 / Diego 40, alto Thiago 50 / Diego 50 desde 24/12/2026, cada um com a reserva da tabela, se houver, no fim). Com dono já gravado no rascunho: ele primeiro, depois os outros membros do grupo por déficit e a reserva; com o freio, só a Nilce. Nunca lança. */
export async function candidatosDoCardSaiu(hid: LeadHidratado): Promise<string[]> {
  if (divisaoSolarDesligada()) return [DONA_SOLAR];
  // Com dono já gravado no rascunho: ele primeiro; atrás, os OUTROS membros do grupo por déficit e, no fim, a reserva do grupo (se houver), sem repetir nome.
  // Nos grupos sem reserva (800_1200 e 1200_2000), dono sem vaga cai em outro membro em vez de deixar o lead sem card. Quem não é do grupo (a Giovanna acima de R$ 800) nunca entra.
  if (hid.dono) {
    const doGrupo = await candidatosPorFaixa(hid.ficha.resp.conta);   // membros por déficit + reserva; leitura pura, não reserva nada
    return [hid.dono, ...doGrupo.filter(n => n !== hid.dono)];
  }
  const lista = await candidatosPorFaixa(hid.ficha.resp.conta, { reservar: true });
  return lista.length ? lista : [DONA_SOLAR];
}

/** Liga o lead ao card, SÓ se ele ainda não tem card (o cliente pode ter marcado no meio do caminho). */
async function ligarLead(lead: string, cardId: number): Promise<'ligou' | 'ja_tinha' | 'erro'> {
  try {
    const { data, error } = await supabaseGerador.from('leads_meta').update({ agendado_id: cardId }).eq('lead_id', lead).is('agendado_id', null).select('lead_id');
    if (error) throw error;
    return Array.isArray(data) && data.length ? 'ligou' : 'ja_tinha';
  } catch (err) { logger.error(LOG, 'ligar o lead ao card falhou', err); return 'erro'; }
}

/** Cancela o card SAIU SEM MARCAR (só ele, e só se ainda 'agendado'): card que gente tocou, ou que virou outro, não é cancelado. */
/** O agendado_id que o lead tem agora (null = nenhum, ou a leitura falhou). */
async function agendadoDoLead(lead: string): Promise<number | null> {
  try {
    const { data } = await supabaseGerador.from('leads_meta').select('agendado_id').eq('lead_id', lead).maybeSingle();
    const n = Number(data?.agendado_id);
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch { return null; }
}

async function cancelarCard(cardId: number): Promise<void> {
  try {
    await supabaseGerador.from('agendamentos').update({ status: 'cancelado' }).eq('id', cardId).eq('status', 'agendado').like('observacao', `${MARCA_SAIU}%`);
  } catch (err) { logger.error(LOG, `cancelar o card ${cardId} falhou`, err); }
}

/**
 * Card SAIU SEM MARCAR que deveria FALAR (boas_vindas_at nulo) e já passou dos 15 min sem a abertura da Duda sair: vira MUDO. É a mesma varredura do
 * solarBoasVindas, aqui para rodar mesmo com SOLAR_BOASVINDAS_OFF=1 (idempotente: card já MUDO ou com boas_vindas_at carimbado não entra). Não envia nada.
 */
const ABERTURA_ESPERA_MS = 15 * 60_000;
async function varrerSaiuSemAbertura(agora: number): Promise<void> {
  try {
    const { data, error } = await supabaseGerador.from('agendamentos').select('id')
      .eq('created_by', 'lp_solar').eq('status', 'agendado').is('boas_vindas_at', null)
      .like('observacao', `${MARCA_SAIU}%`).not('observacao', 'like', `${MARCA_SAIU} · MUDO%`)
      .gte('created_at', agoraIso(agora - LEADS_LIDOS)).lte('created_at', agoraIso(agora - ABERTURA_ESPERA_MS)).limit(50);
    if (error) throw error;
    for (const a of (data ?? []) as Array<{ id: number }>) await rebaixarSaiuAMudo(Number(a.id));
  } catch (err) { logger.error(LOG, 'varrer os cards que falam sem abertura falhou', err); }
}

/** Dos ids, os que ainda são card SAIU SEM MARCAR 'agendado': id → horário (ms). Leitura que falha = mapa vazio. */
async function lerCardsSaiu(ids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const validos = ids.filter(n => Number.isInteger(n) && n > 0);
  if (!validos.length) return out;
  try {
    const { data, error } = await supabaseGerador.from('agendamentos').select('id, quando, status, observacao').in('id', validos);
    if (error) throw error;
    for (const a of (data ?? []) as Array<Record<string, any>>) {
      const t = msDe(a.quando);
      if (a.status === 'agendado' && ehCardSaiu(a.observacao) && Number.isFinite(t)) out.set(Number(a.id), t);
    }
  } catch (err) { logger.error(LOG, 'ler os cards do saiu sem marcar falhou', err); }
  return out;
}

/** Quem é o vendedor de cada card (id → nome). O aviso do card SAIU vai para ele quando o rascunho não gravou dono (16/12/2026: o card nasce do dono da
 *  tabela da faixa, que pode ser o Thiago, e o aviso não pode cair na Nilce só porque o rascunho veio sem dono). Nunca lança. */
async function donosDosCards(ids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const validos = ids.filter(n => Number.isInteger(n) && n > 0);
  if (!validos.length) return out;
  try {
    const { data, error } = await supabaseGerador.from('agendamentos').select('id, vendedor_nome').in('id', validos);
    if (error) throw error;
    for (const a of (data ?? []) as Array<Record<string, any>>) if (a.vendedor_nome) out.set(Number(a.id), String(a.vendedor_nome));
  } catch (err) { logger.error(LOG, 'ler o dono dos cards do saiu sem marcar falhou', err); }
  return out;
}

/** O card só nasce "falando" até 20:50 de Brasília (a abertura precisa de tempo para sair antes das 21h); de 20:50 às 21:00 nasce MUDO. */
const FALA_ATE_MIN = 20 * 60 + 50;
const minutoBRT = (ms: number): number => { const b = new Date(ms - 3 * 3_600_000); return b.getUTCHours() * 60 + b.getUTCMinutes(); };

/** Quem pode receber a abertura da Duda (tudo o que o chefe pediu, menos o claim do 1º contato). Leitura que falha = não fala. */
async function podeFalar(hid: LeadHidratado, lead: string): Promise<boolean> {
  if ((await jaFalou(lead, hid.atividadeMs)) !== false) return false;
  if (await estaBloqueado(hid.tel)) return false;
  if (!(await agenteAtendeEste('duda', hid.tel))) return false;
  if ((await lerChave(CARIMBO_NAO_MARCOU + lead)) !== null) return false;
  // Conversa que já tem posse (de qualquer agente, viva ou não) não recebe uma abertura nova por cima.
  const chavePosse = chaveDaPosse(hid.tel);
  if (!chavePosse) return false;
  try { return (await lerPosse(chavePosse)) === null; } catch { return false; }
}

async function cards(agora: number, r: ResultadoTick): Promise<void> {
  await varrerSaiuSemAbertura(agora);   // em qualquer hora: rebaixar não envia nada
  const h = horaBRT(agora);
  if (h < CARD_HORA_DE || h >= CARD_HORA_ATE) return;   // 21h às 7h: espera a 1ª rodada das 7h
  let linhas: Array<Record<string, any>> = [];
  try {
    const { data, error } = await supabaseGerador.from('leads_meta').select(COLUNAS_LEAD)
      .in('form_id', [FORM_QUIZ, FORM_QUIZ_TESTE]).is('agendado_id', null)
      .gte('created_time', agoraIso(agora - LEADS_LIDOS)).order('created_time', { ascending: false }).limit(200);
    if (error) throw error;
    linhas = (data ?? []) as Array<Record<string, any>>;
  } catch (err) { logger.error(LOG, 'ler os rascunhos do quiz (cards) falhou', err); return; }
  if (!linhas.length) return;
  // As marcas de descarte (23/11/2026): só as chaves dos telefones que esta rodada leu (listar por prefixo cortaria em 500 linhas, sem ordem).
  const chavesDescarte = linhas.flatMap(row => {
    const alvo = telKeySolar(row.whatsapp);
    return alvo ? [chaveDescartadoSolar(alvo, row.form_id === FORM_QUIZ_TESTE)] : [];
  });
  const [saidas, feitos, abandonados, descartados] = await Promise.all([
    listarChaves(CHAVES.saiu, agora - LEADS_LIDOS), listarChaves(CHAVES.cardSaiu, agora - LEADS_LIDOS - 3_600_000), listarChaves(CHAVES.abandono, agora - LEADS_LIDOS),
    lerChavesPorNome(chavesDescarte),
  ]);
  if (!saidas || !feitos || !abandonados || !descartados) return;   // sem ler os claims não cria (melhor esperar que duplicar)

  const dentro = horarioAgoraAberto(agora);
  for (const row of linhas) {
    if (r.cards.mudos >= CARDS_MUDOS_POR_TICK && r.cards.falam >= CARDS_QUE_FALAM_POR_TICK) break;
    const lead = String(row.lead_id);
    const teste = row.form_id === FORM_QUIZ_TESTE;
    const chave = CHAVES.cardSaiu + lead;
    const feito = feitos.find(x => x.key === chave);
    if (feito) {
      // O card já nasceu e o lead não ficou ligado (a gravação falhou): liga de novo e segue. Sem card_id há tempo demais: o claim volta.
      const id = Number((feito.value as { card_id?: number })?.card_id);
      if (Number.isInteger(id) && id > 0) {
        // O lead já tem OUTRO card (o cliente marcou no meio do caminho)? Então este SAIU não vale mais e sai da agenda.
        if ((await ligarLead(lead, id)) === 'ja_tinha') {
          const outro = await agendadoDoLead(lead);   // null = leitura falhou ou sem card: nesse caso não cancela
          if (outro !== null && outro !== id) await cancelarCard(id);
        }
        continue;
      }
      if (agora - msDe(feito.updated_at) < CLAIM_PRESO_MS) continue;
      await apagarChave(chave);
    }
    const hid = hidratarLead(row);
    if (!hid) continue;   // rascunho do quiz antigo (sem os códigos)
    // Descartado numa tentativa MAIS NOVA que o rascunho: sem card e sem abertura da Duda (vale a tentativa mais recente). A tentativa que
    // passa depois apaga a marca (/quiz) e ainda grava um rascunho mais novo que ela. Sem horário para comparar, a marca vale sempre.
    const alvoDescarte = telKeySolar(hid.tel);
    const marcaDescarte = alvoDescarte ? descartados.find(x => x.key === chaveDescartadoSolar(alvoDescarte, teste)) : undefined;
    if (marcaDescartaRascunho(!!marcaDescarte, (marcaDescarte?.value as { em?: string } | undefined)?.em, hid.atividadeMs)) continue;
    const { vence } = vencimentoDoLead(hid, saidas.find(x => x.key === CHAVES.saiu + lead));
    if (agora < vence) continue;

    // Quem vai FALAR? Só leitura aqui; o claim do 1º contato vem depois do claim do card. A sonda (qteste_) nunca fala.
    const querFalar = !teste && !hid.curioso && minutoBRT(agora) < FALA_ATE_MIN && await podeFalar(hid, lead);
    if (querFalar && r.cards.falam >= CARDS_QUE_FALAM_POR_TICK) continue;   // 1 por rodada: este espera a próxima
    if (!querFalar && r.cards.mudos >= CARDS_MUDOS_POR_TICK) continue;

    const claim = await reivindicar(chave, { em: agoraIso(agora), estado: 'criando', ...(teste ? { teste: true } : {}) }, agora);
    if (claim !== 'ganhou') continue;
    let ganhou1o = false;
    const desfazer = async (): Promise<void> => { await apagarChave(chave); if (ganhou1o) await apagarChave(CHAVES.quiz1o + lead); };
    // O claim do 1º contato, ANTES do insert: se o tick antigo da Duda já falou (ou outra rodada pegou), o card nasce MUDO.
    if (querFalar) ganhou1o = (await reivindicar(CHAVES.quiz1o + lead, { em: agoraIso(agora) }, agora)) === 'ganhou';
    const modo: 'fala' | 'mudo' = ganhou1o ? 'fala' : 'mudo';

    try {
      // Idempotência pelo telefone: já existe card de solar marcado no futuro (ou o SAIU SEM MARCAR de uma rodada que perdeu o claim)? Só liga.
      if (!teste) {
        const alvo = telKeySolar(hid.tel);
        const quem = alvo ? await donoDoTelefone(alvo) : null;
        const existente = quem?.saiuSemMarcar?.id ?? quem?.jaMarcadoId ?? null;
        if (existente) {
          await gravarChave(chave, { card_id: existente, ja_existia: true, em: agoraIso(agora) });
          if (ganhou1o) await apagarChave(CHAVES.quiz1o + lead);
          await ligarLead(lead, existente);
          continue;
        }
      }
      const utm: Record<string, string> = {};
      for (const k of UTMS) { const v = campoDe(row.field_data, k).trim().slice(0, 200); if (v) utm[k] = v; }
      // O canal (src: bio, dm, ig...) que o /quiz gravou no rascunho: sem ele o card SAIU virava "Solar Tráfego" mesmo vindo da bio.
      const srcBruto = campoDe(row.field_data, 'src').trim().toLowerCase();
      const src = /^[a-z0-9_-]{1,20}$/.test(srcBruto) ? srcBruto : null;
      // O dono do card SAIU (23/11/2026): o que o /quiz gravou no rascunho; sem ele, a divisão por conta de luz. Nunca a Nilce por padrão.
      const donosPossiveis = await candidatosDoCardSaiu(hid);
      const donoDoCard = donosPossiveis[0] ?? DONA_SOLAR;
      // 16/12/2026 (ordem do dono): o card do THIAGO nasce sempre MUDO. A abertura da Duda não sai: a 1ª mensagem do lead dele vem do WhatsApp
      // pessoal dele (Thiago IA), e o cliente não pode receber de dois números. O aviso ao Thiago (T2) continua. Nilce e Giovanna: nada muda.
      const modoDe = (d: string): 'fala' | 'mudo' => (d === 'Thiago' ? 'mudo' : modo);
      if (donoDoCard === 'Thiago' && modo === 'fala') logger.info(LOG, `card do ${lead} é do Thiago: nasce mudo, sem abertura da Duda (lead do Thiago)`);
      let modoFinal: 'fala' | 'mudo' = modoDe(donoDoCard);
      const ficha = {
        dono: donoDoCard, nome: hid.nome, tel: hid.tel, cidade: String(row.cidade ?? '') || null, observacao: observacaoDoCardSaiu(hid, modoFinal === 'mudo', donoDoCard),
        utm, src, createdBy: teste ? 'lp_solar_teste' as const : 'lp_solar' as const,
      };
      const dentroDaJanela = agora <= vence + ABANDONO_VALE_ATE_MS;
      let card: CardGravado | null = null;
      let quandoMs = 0;
      let erro = false;
      // a) dentro do horário de ligação, não curioso, na janela do aviso e com o "agora" liberado para o dono (grade dele, agenda aberta e
      //    sem nada nos próximos 30 min; a Nilce só pela grade): o mesmo encaixe do /quiz/agora ("ligar agora").
      if (dentro && !hid.curioso && dentroDaJanela && await agoraLiberadoSolar(donoDoCard, agora)) {
        const g = await gravarCardAgora(ficha, agora, { modo: modoFinal });
        if (g.status === 'ok') { card = g.valor; quandoMs = g.quandoMs; } else if (g.status === 'erro') { erro = true; logger.error(LOG, 'criar o card (agora) falhou', g.erro); }
      }
      // b) nos outros casos: a próxima vaga real do dono, na faixa de lead novo (:00/:30).
      if (!card && !erro) {
        // O dono da faixa primeiro; sem nenhuma vaga dele, o próximo da lista (a reserva da tabela: Thiago sem horário cai na Nilce).
        for (const donoTentado of donosPossiveis) {
          const vagas = await vagasSolar({ dono: donoTentado, caminho: 'ligacao', n: VAGAS_LIDAS, agora, faixa: 'novo' });
          if (!vagas?.length) { logger.warn(LOG, `sem vaga de ${donoTentado} para o card de ${lead}`); continue; }
          modoFinal = modoDe(donoTentado);
          const fichaDoDono = donoTentado === donoDoCard ? ficha : { ...ficha, dono: donoTentado, observacao: observacaoDoCardSaiu(hid, modoFinal === 'mudo', donoTentado) };
          for (const iso of vagas) {
            const g = await gravarCardSolar({ ...fichaDoDono, quando: iso }, { modo: modoFinal });
            if (g.status === 'ok') { card = g.card; quandoMs = Date.parse(iso); break; }
            if (g.status === 'erro') { logger.error(LOG, 'criar o card (vaga) falhou', g.erro); erro = true; break; }
            // 'horario_tomado': alguém pegou a vaga agora, tenta a seguinte.
          }
          if (card || erro) break;
        }
      }
      if (!card) { await desfazer(); continue; }   // a próxima rodada tenta de novo

      // O claim guarda o card (se a ligação ao lead falhar, a próxima rodada liga de novo sem criar outro).
      await gravarChave(chave, { card_id: card.id, modo: modoFinal, em: agoraIso(agora), quando: new Date(quandoMs).toISOString() });
      const lig = await ligarLead(lead, card.id);
      if (lig === 'ja_tinha') {
        // O cliente marcou no meio do caminho: o card dele vale, o nosso sai.
        await cancelarCard(card.id);
        if (ganhou1o) await apagarChave(CHAVES.quiz1o + lead);
        continue;
      }
      // O aviso à Nilce (T2 ou a lista das 07:00) já cobre este lead? Então a ficha do 5040 não manda um 2º aviso (E).
      const vaiAvisar = !teste && abandonados.some(x => x.key === CHAVES.abandono + lead);
      if (vaiAvisar) await marcarAvisoAntigo(card.id);
      if (modoFinal === 'fala') r.cards.falam++; else r.cards.mudos++;
      logger.info(LOG, `card ${card.id} (${modoFinal}${teste ? ', teste' : ''}) para ${lead}`);
    } catch (err) {
      logger.error(LOG, `card do saiu sem marcar de ${lead} falhou`, err);
      await desfazer();
    }
  }
}

/** Quem deixou o WhatsApp, não marcou e não clicou "agora": o AVISO à Nilce (T2 dentro do horário, fila das 07:00 fora dele). O card
 *  nasce na parte `cards` (acima), antes deste aviso, e o aviso diz o horário dele. Sem Schedule. O curioso também entra (ordem do dono). */
async function abandonos(agora: number, r: ResultadoTick, c: Rodada): Promise<void> {
  let linhas: Array<Record<string, any>> = [];
  try {
    const { data, error } = await supabaseGerador.from('leads_meta').select(COLUNAS_LEAD)
      .eq('form_id', FORM_QUIZ)
      .gte('created_time', agoraIso(agora - LEADS_LIDOS)).order('created_time', { ascending: false }).limit(200);
    if (error) throw error;
    linhas = (data ?? []) as Array<Record<string, any>>;
  } catch (err) { logger.error(LOG, 'ler os rascunhos do quiz falhou', err); return; }
  if (!linhas.length) return;

  const [agoras, saidas, feitos, cardsFeitos] = await Promise.all([
    listarChaves(CHAVES.avisoAgora, agora - LEADS_LIDOS), listarChaves(CHAVES.saiu, agora - LEADS_LIDOS),
    listarChaves(CHAVES.abandono, agora - LEADS_LIDOS), listarChaves(CHAVES.cardSaiu, agora - LEADS_LIDOS - 3_600_000),
  ]);
  // Sem conseguir ler quem já clicou "agora" ou já foi avisado, não avisa ninguém (melhor calar que repetir).
  if (!agoras || !feitos || !saidas || !cardsFeitos) return;

  let tratados = 0;
  for (const row of linhas) {
    if (!livre(c)) return;
    if (tratados >= ABANDONO_POR_TICK) break;
    const lead = String(row.lead_id);
    // Marcou horário (ou clicou "agora"): tem card, não é abandono. A exceção é o card que o PRÓPRIO tick criou para quem saiu sem marcar
    // (claim `card_saiu:`): esse ainda precisa do aviso à Nilce, e ele diz o horário do card.
    const meuCard = !!row.agendado_id && cardsFeitos.some(x => x.key === CHAVES.cardSaiu + lead);
    if (row.agendado_id && !meuCard) continue;
    const hid = hidratarLead(row);
    if (!hid) { r.abandonos.pulados++; continue; }   // o curioso também avisa (ordem do dono): a nota vai na 1ª linha
    if (agoras.some(x => (x.value as { lead?: string })?.lead === lead) || feitos.some(x => x.key === CHAVES.abandono + lead)) continue;
    // Atendido DEPOIS da última atividade deste rascunho (um "falei" de outro dia não vale).
    if ((await jaFalou(lead, hid.atividadeMs)) !== false) continue;

    const { vence, onde } = vencimentoDoLead(hid, saidas.find(x => x.key === CHAVES.saiu + lead));
    if (agora < vence || agora > vence + ABANDONO_VALE_ATE_MS) continue;

    const dentro = horarioAgoraAberto(agora);
    if (!dentro && !filaManhaLigada()) continue;   // sem fila das 07:00: o aviso fora do horário simplesmente não sai
    // O card dele (se a parte `cards` já criou): só vale se ainda for SAIU SEM MARCAR. Se o cliente voltou e marcou, o card virou outro e não há abandono.
    const cardId = meuCard ? Number(row.agendado_id) : 0;
    const cardQuando = cardId ? (await lerCardsSaiu([cardId])).get(cardId) : undefined;
    if (meuCard && cardQuando === undefined) continue;
    if ((await reivindicar(CHAVES.abandono + lead, { em: agoraIso(agora), onde }, agora)) !== 'ganhou') continue;
    tratados++;
    if (cardId) await marcarAvisoAntigo(cardId);   // a ficha do 5040 não manda um 2º aviso à Nilce (E)

    if (!dentro) {
      // Fora do horário: guarda numa fila. Só o id e o "onde", sem telefone; a lista das 07:00 relê o rascunho.
      await gravarChave(CHAVES.manha + lead, { onde, em: agoraIso(agora) });
      r.abandonos.fila++;
      continue;
    }
    // O link "falei" também vale aqui (o lembrete não: só o "agora" prometeu ligação em 5 minutos).
    const codigo = randomBytes(9).toString('base64url');
    await gravarChave(CHAVES.token + codigo, { lead, nome: hid.nome, em: agoraIso(agora) });
    // T2 nunca é agrupado em cartão: sai direto, deixa o carimbo e conta nos 12 por hora.
    // O aviso vai para o dono do card (23/11/2026); sem dono gravado, a Nilce (reserva).
    // O dono do CARD primeiro (o card do Thiago sem vaga nasce na reserva, e o aviso vai para quem ficou com ele); sem card, o do rascunho.
    const donoDoCardGravado = cardId ? (await donosDosCards([cardId])).get(cardId) : undefined;
    const donoAviso = donoDoCardGravado || hid.dono || null;
    const res = await enviarUm(pessoaDoDono(donoAviso) ?? 'nilce', avisoSaiuSemMarcar(hid.ficha, onde, horaBonita(agora), codigo, cardQuando, agora), 'abandono', lead);
    if (res !== 'enviado') {
      await apagarChave(CHAVES.abandono + lead);
      c.parou = true; r.parou = res === 'cooldown' ? 'cooldown' : 'falha';
      return;
    }
    r.abandonos.enviados++;
    c.gasto = true;
    return;
  }
}

/** A lista das 07:00: UMA mensagem por dono com os que saíram fora do horário, e no máximo UMA mensagem por rodada (23/11/2026: era uma
 *  só, para a Nilce). O claim do dia é por dono (`manha_lote:<ymd>` para a Nilce, como sempre; `manha_lote:<ymd>:<pessoa>` para os outros);
 *  o dono que não coube nesta rodada fica na fila para a próxima. */
async function soltarManha(agora: number, r: ResultadoTick, c: Rodada): Promise<void> {
  if (!livre(c) || !horarioAgoraAberto(agora) || !filaManhaLigada()) return;
  const fila = await listarChaves(CHAVES.manha);
  if (!fila?.length) return;
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(agora));
  const ids = fila.map(f => f.key.slice(CHAVES.manha.length));
  const rows = await lerLeads(ids);
  const idsDosCards = [...rows.values()].map(x => Number(x.agendado_id)).filter(Boolean);
  const cardsPorId = await lerCardsSaiu(idsDosCards);
  const donosPorId = await donosDosCards(idsDosCards);
  const grupos = new Map<Pessoa, { itens: ItemDaLista[]; chaves: string[] }>();
  const descartadas: string[] = [];
  for (const f of fila) {
    const lead = f.key.slice(CHAVES.manha.length);
    const row = rows.get(lead);
    // Quem marcou horário ou foi atendido nesse meio tempo sai da lista. O card SAIU SEM MARCAR (o do próprio tick) não conta como marcou:
    // o lead fica na lista, agora com o horário do card.
    const cardQuando = row?.agendado_id ? cardsPorId.get(Number(row.agendado_id)) : undefined;
    const hid = row && (!row.agendado_id || cardQuando !== undefined) ? hidratarLead(row) : null;
    if (!hid || (await jaFalou(lead, hid.atividadeMs)) !== false) { descartadas.push(f.key); continue; }
    const onde = String((f.value as { onde?: string })?.onde ?? '');
    const pessoa: Pessoa = pessoaDoDono(donosPorId.get(Number(row?.agendado_id)) ?? hid.dono) ?? 'nilce';
    const g = grupos.get(pessoa) ?? { itens: [], chaves: [] };
    g.itens.push({ nome: hid.nome, nota: hid.nota, cidadeUf: hid.cidadeUf, conta: hid.contaTxt, tel: hid.tel,
      onde: onde === 'whatsapp' || onde === 'horarios' ? onde : 'diagnostico', ...(cardQuando !== undefined ? { quando: cardQuando } : {}) });
    g.chaves.push(f.key);
    grupos.set(pessoa, g);
  }
  for (const k of descartadas) await apagarChave(k);
  for (const pessoa of PESSOAS) {
    const g = grupos.get(pessoa);
    if (!g) continue;
    const sufixo = pessoa === 'nilce' ? '' : `:${pessoa}`;
    const loteChave = `${CHAVES.manhaLote}${ymd}${sufixo}`;
    if ((await reivindicar(loteChave, { n: g.itens.length, em: agoraIso(agora) }, agora)) !== 'ganhou') continue;
    const res = await enviarUm(pessoa, listaDas7(g.itens, agora), 'manha', `${ymd}${sufixo}`);
    if (res !== 'enviado') {   // as linhas ficam; o próximo tick tenta de novo
      await apagarChave(loteChave);
      c.parou = true; r.parou = res === 'cooldown' ? 'cooldown' : 'falha';
      return;
    }
    r.manha.enviada += g.itens.length;
    c.gasto = true;
    for (const k of g.chaves) await apagarChave(k);
    return;   // 1 envio por rodada: o próximo dono sai na rodada seguinte
  }
}

/** O cartão agrupado: a cada 10 min, o que passou de 12 por hora para a mesma pessoa. Só leva quem AINDA não foi atendido. */
async function soltarCartoes(agora: number, r: ResultadoTick, c: Rodada): Promise<void> {
  if (!livre(c) || !horarioAgoraAberto(agora)) return;
  for (const pessoa of PESSOAS) {
    if (!livre(c)) return;
    const fila = await listarChaves(`${CHAVES.cartaoFila}${pessoa}:`);
    if (!fila?.length) continue;
    const recente = await listarChaves(`${CHAVES.envio}${pessoa}:cartao:`, agora - CARTAO_A_CADA_MS, 5);
    if (recente === null || recente.length) continue;
    // Um claim por janela de 10 min: o /process-messages tem dois chamadores e o cartão não pode sair em dobro.
    const janela = Math.floor(agora / CARTAO_A_CADA_MS);
    const loteChave = `${CHAVES.cartaoLote}${pessoa}:${janela}`;
    if ((await reivindicar(loteChave, { n: fila.length, em: agoraIso(agora) }, agora)) !== 'ganhou') continue;
    const porLead = new Map<string, number>();   // lead → quando entrou na fila
    for (const f of fila) {
      const id = String((f.value as { lead?: string })?.lead ?? '');
      const em = msDe((f.value as { em?: string })?.em);
      if (id) porLead.set(id, Math.min(porLead.get(id) ?? Infinity, Number.isFinite(em) ? em : 0));
    }
    const rows = await lerLeads([...porLead.keys()]);
    const itens: DadosCurtos[] = [];
    for (const [id, desde] of porLead) {
      const h = rows.get(id) ? hidratarLead(rows.get(id)!) : null;
      // Só quem ainda não foi atendido (jaFalou === false): quem a Nilce já atendeu não entra no cartão.
      if (h && (await jaFalou(id, desde)) === false) itens.push(curtoDe(h));
    }
    if (itens.length) {
      const res = await enviarUm(pessoa, cartaoAgrupado(itens), 'cartao', String(janela));
      if (res !== 'enviado') {   // as linhas ficam na fila; o claim sai para a próxima rodada tentar
        await apagarChave(loteChave);
        c.parou = true; r.parou = res === 'cooldown' ? 'cooldown' : 'falha';
        return;
      }
      r.cartoes.enviados++;
      c.gasto = true;
    }
    for (const f of fila) await apagarChave(f.key);
  }
}

/** Um tick. Roda dentro do /cron/process-messages (e só ali). Cada parte tem o seu try; no máximo 1 envio por rodada. */
export async function runSolarQuizAvisosTick(opts: { agora?: number } = {}): Promise<ResultadoTick> {
  const r = vazio();
  const agora = opts.agora ?? Date.now();
  const c: Rodada = { gasto: false, parou: false };
  // Os cards primeiro: não enviam nada e não gastam o "1 envio por rodada"; o aviso (T2) e a lista das 07:00 já dizem o horário do card.
  // SOLAR_QUIZ_AVISOS_OFF=1 cala os AVISOS à equipe, não a criação do card: o lead cai na agenda de qualquer jeito.
  try { await cards(agora, r); } catch (err) { logger.error(LOG, 'cards falhou', err); }
  if (desligado()) return { ...r, motivo: 'desligado' };
  const partes: Array<[string, () => Promise<void>]> = [
    ['lembretes', () => lembretes(agora, r, c)],
    ['abandonos', () => abandonos(agora, r, c)],
    ['manha', () => soltarManha(agora, r, c)],
    ['cartoes', () => soltarCartoes(agora, r, c)],
  ];
  for (const [nome, roda] of partes) {
    if (!livre(c)) break;
    try { await roda(); } catch (err) { logger.error(LOG, `${nome} falhou`, err); }
  }
  return r;
}

export { primeiroNomeDe };
