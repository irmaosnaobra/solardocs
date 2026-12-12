// ─────────────────────────────────────────────────────────────────────────────
// AVISO DE ORÇAMENTO NO GRUPO DE VENDAS (11/12/2026).
//
// Todo orçamento gerado no Gerador (solar, eletroposto, equipamento) vira UMA mensagem no grupo "VENDAS, VENDAS E VENDAS"
// da linha IO. O navegador grava direto em `propostas` (Supabase REST) e o servidor não fica sabendo: por isso a GARANTIA é
// esta varredura, que lê `propostas` e avisa o que ainda não foi avisado. Quem a chama:
//   - POST /gerador/orcamento-aviso/kick (o front dispara depois de gravar; rápido);
//   - GET  /cron/orcamento-aviso (a cada 2 min; rede de segurança, pega o que o kick perdeu).
//
// "Sem furar, sem duplicar":
//  - JANELA: marcador `orcamento_aviso:desde` em system_state. 1ª execução: agora - 60 min. Depois só created_at >= desde,
//    O marcador só anda sobre linhas JÁ resolvidas (enviado/falhou/expirado), com 2 min de folga; se as 30 linhas lidas já são
//    todas resolvidas, vai direto ao created_at da última (a janela nunca trava com os mais novos para trás).
//  - 24 H: orçamento que passou de 24 h sem aviso (linha parada) não some calado: o claim vira `expirado` (não repete) e sai UM
//    e-mail de resumo ao dono (quantidade + códigos), no molde do `expirado` do SolarDoc.
//  - DEDUPE ATÔMICO: claim `orcamento_aviso:<codigo>` em system_state (insert; 23505 = outro já tem). Estados:
//      enviando (em voo) → enviado | pendente (devolvido, com contador de tentativas) | falhou | expirado (24 h).
//    Duas execuções ao mesmo tempo: uma só leva (insert/update condicional).
//  - FALHA QUE PROVA QUE NÃO SAIU (4xx de destino, 429, linha desconectada, "em cooldown": a mesma lista do avisoGrupoSolardoc): libera o
//    claim (pendente), soma a tentativa; na 5ª marca `falhou` e manda UM e-mail ao dono.
//  - FALHA AMBÍGUA (timeout, 5xx, erro de rede: a mensagem PODE ter chegado): marca `falhou`, NUNCA reenvia (reenviar duplica no grupo)
//    e manda UM e-mail ao dono.
//  - Claim em `enviando` há mais de 10 min (a função caiu): se há carimbo do envio, vale enviado (nunca reenvia); senão volta a valer.
//
// ANTI-BAN (a linha IO foi banida em 01/08/2026): sai pela MESMA fila do avisoGrupoSolardoc, sem duplicar a lógica dele:
//  - `sendToGroup(grupo, texto, 'io')` por `enviarAoGrupo` (carimbo `solardoc_aviso_sent:`, erros de linha, trava 4xx de 1 h);
//  - TRAVA PRÓPRIA: o 4xx do grupo de orçamentos grava `orcamento_aviso_trava`, nunca a `quiz_aviso_trava` (o erro daqui não para o
//    aviso de compra do SolarDoc); a pausa da linha 5040 continua de todos;
//  - A COMPRA TEM PRIORIDADE: com aviso de `compra_aviso:` pendente HÁ NO MÁXIMO 30 MIN (ou a vez com ele) e o grupo do SolarDoc
//    ENVIÁVEL agora (id preenchido e sem trava/pausa), o orçamento cede e fica pendente. Grupo do SolarDoc sem id (hoje) ou compra
//    parada há mais de 30 min não seguram o orçamento;
//  - SEM RETRY INTERNO: o envio vai com retries = 0 (o zapiPost retentaria 5xx/rede por dentro, e "5xx e depois 4xx" pareceria "não saiu").
//  - parada do grupo (trava própria/pausa da linha), cooldown da linha, 40 envios/h da linha, ESPAÇAMENTO de 25 s + sorteio e a VEZ de 2 min;
//  - 12 avisos/h do próprio orçamento (a mesma conta do teto avulso do SolarDoc, em balde separado para não mexer no dele);
//  - NUNCA dorme: se qualquer trava não libera, o orçamento fica pendente e o próximo tick envia. No máximo 3 por execução.
//
// Kill-switch: ORCAMENTO_AVISO_OFF=1 vira no-op (só loga). Não mexe em EP_AVISOS_INTERNOS_OFF nem na regra da equipe do eletroposto:
// este é outro canal, pedido pelo dono. Nenhum envio a cliente.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { sendOpsAlert } from '../../utils/mailer';
import { classificarErroEnvio } from '../chefe/decidir';
import { linhaEmCooldown } from '../agents/zapiClient';
import {
  GRUPO_AGENDAMENTO_IO, GRUPO_ELETROPOSTO, PREFIXO_CARIMBO_AVISO, CHAVE_VEZ_AVULSA, TETO_AVISOS_HORA,
  chaveGrupo, paradaDoGrupo, motivoDaParada, cabeAgora, linhaEspacada, tomarChave, devolverChave, enviarAoGrupo, haCompraPendente, grupoVendas,
} from '../solardoc/avisoGrupoSolardoc';
import { GRUPO_ORCAMENTOS_ID } from './orcamentoGrupoId';
import { montarTextoOrcamento, tipoDoOrcamento, type PropostaLinha, type TipoOrcamento } from './orcamentoAvisoTexto';

export { GRUPO_ORCAMENTOS_ID };

export const PREFIXO_CLAIM_ORCAMENTO = 'orcamento_aviso:';
export const CHAVE_JANELA_ORCAMENTO = 'orcamento_aviso:desde';
const PREFIXO_EMAIL_GRUPO = 'orcamento_aviso_mail:grupo:';
/** A trava de 4xx do grupo de orçamentos: própria, para não parar os avisos de compra do SolarDoc (`quiz_aviso_trava`). */
export const CHAVE_TRAVA_ORCAMENTO = 'orcamento_aviso_trava';

const LIMITE_LINHAS = 30;
const MAX_POR_EXECUCAO = 3;
const MAX_TENTATIVAS = 5;
const PRIMEIRA_JANELA_MS = 60 * 60_000;
const IDADE_MAXIMA_MS = 24 * 3600_000;
const FOLGA_JANELA_MS = 2 * 60_000;
const ABANDONADO_MS = 10 * 60_000;
/** Compra pendente há mais que isto não segura o orçamento (o tick de compra deveria ter esvaziado). */
const COMPRA_PRIORIDADE_MS = 30 * 60_000;
const LIMITE_MAXIMO_LINHAS = 480;

const iso = (ms: number): string => new Date(ms).toISOString();

export type EstadoClaim = 'enviando' | 'enviado' | 'pendente' | 'falhou' | 'expirado';
interface ValorClaim { tipo?: string | null; estado?: EstadoClaim; tentativas?: number; em?: string; erro?: string }
interface LinhaClaim { key: string; value?: ValorClaim | null; updated_at?: string }

export interface ItemVarredura { codigo: string; tipo: TipoOrcamento; texto: string }
export interface ResultadoVarredura {
  /** Por que não enviou nada (ou parou no meio): desligado, sem_grupo, trava_4xx, linha_pausada, cooldown, teto, espacando, vez_ocupada, erro_leitura... */
  motivo?: string;
  /** Orçamentos novos ou pendentes encontrados na janela (sem contar os já avisados). */
  candidatos: number;
  enviados: number;
  falhas: number;
  /** Candidatos que ficaram para o próximo tick (trava, teto, limite de 3 ou falha com tentativas restantes). */
  pendentes: number;
  /** Só no dry: o que seria enviado, com o texto. A rota NÃO devolve isto ao navegador. */
  itens?: ItemVarredura[];
}

// ── grupo ────────────────────────────────────────────────────────────────────

/** O id do grupo em uso, ou '' (= não envia). Lido a cada chamada. Recusa o grupo de agendamento da IO e o do eletroposto. */
export function grupoOrcamentos(): string {
  const id = (process.env.ZAPI_ORCAMENTO_GRUPO_ID || '').trim() || GRUPO_ORCAMENTOS_ID.trim();
  if (!id) return '';
  const proibidos = [
    GRUPO_AGENDAMENTO_IO, (process.env.ZAPI_IO_GROUP_ID || '').trim(),
    GRUPO_ELETROPOSTO, (process.env.IO_GRUPO_ELETROPOSTO_ID || '').trim(),
  ].filter(Boolean).map(chaveGrupo);
  if (proibidos.includes(chaveGrupo(id))) {
    logger.error('orcamento-aviso', 'o id do grupo de orçamentos é o do agendamento da IO ou o do eletroposto: recusado, nada será enviado');
    return '';
  }
  return id;
}

const desligado = (): boolean => /^(1|true)$/i.test((process.env.ORCAMENTO_AVISO_OFF || '').trim());

// ── e-mail ao dono ───────────────────────────────────────────────────────────

const escapar = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function emailDono(assunto: string, motivo: string, texto?: string): Promise<boolean> {
  try {
    await sendOpsAlert(assunto, `<p>${escapar(motivo)}</p>${texto ? `<pre style="white-space:pre-wrap;font-family:inherit">${escapar(texto)}</pre>` : ''}`);
    return true;
  } catch (e) {
    logger.error('orcamento-aviso', 'e-mail ao dono falhou', { erro: String(e) });
    return false;
  }
}

/** Dia de Brasília (AAAA-MM-DD): a chave do "no máximo 1 e-mail por dia". */
const diaBRT = (ms: number): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

/** Grupo vazio ou proibido: loga sempre e manda no máximo UM e-mail por dia (o insert da marca decide). */
async function avisarSemGrupo(agora: number): Promise<void> {
  logger.error('orcamento-aviso', 'sem id válido do grupo de orçamentos: nenhum aviso é enviado (ZAPI_ORCAMENTO_GRUPO_ID / GRUPO_ORCAMENTOS_ID)');
  const em = iso(Date.now());
  const { error } = await supabase.from('system_state').insert({ key: `${PREFIXO_EMAIL_GRUPO}${diaBRT(agora)}`, value: { em }, updated_at: em });
  if (error) {
    if ((error as { code?: string }).code !== '23505') logger.warn('orcamento-aviso', 'marca do e-mail diário não gravou (sem e-mail desta vez)', { erro: error.message });
    return;
  }
  await emailDono(
    'Avisos de orçamento sem grupo',
    'O grupo de orçamentos do WhatsApp está sem id válido (vazio, ou igual ao grupo de agendamento da IO ou ao do eletroposto). Os avisos de orçamento não saem até corrigir ZAPI_ORCAMENTO_GRUPO_ID ou GRUPO_ORCAMENTOS_ID.',
  );
}

// ── janela ───────────────────────────────────────────────────────────────────

/** O início da janela (ms). 1ª execução: agora - 60 min, gravado por insert (23505 = outro gravou antes: lê). dry não grava. */
async function lerJanela(agora: number, dry: boolean): Promise<number | null> {
  const padrao = agora - PRIMEIRA_JANELA_MS;
  const ler = async (): Promise<number | null | undefined> => {
    const { data, error } = await supabase.from('system_state').select('value').eq('key', CHAVE_JANELA_ORCAMENTO).maybeSingle();
    if (error) return null;
    if (!data) return undefined;
    const t = Date.parse(String((data as { value?: { desde?: string } }).value?.desde ?? ''));
    return Number.isFinite(t) ? t : undefined;
  };
  const atual = await ler();
  if (atual === null) return null;                       // leitura falhou: não varre às cegas
  if (atual !== undefined) return atual;
  if (dry) return padrao;
  const em = iso(Date.now());
  const { error } = await supabase.from('system_state').insert({ key: CHAVE_JANELA_ORCAMENTO, value: { desde: iso(padrao) }, updated_at: em });
  if (!error) return padrao;
  if ((error as { code?: string }).code === '23505') {
    const de = await ler();
    return typeof de === 'number' ? de : padrao;
  }
  logger.warn('orcamento-aviso', 'gravar o início da janela falhou (usa a janela padrão desta vez)', { erro: error.message });
  return padrao;
}

async function avancarJanela(desdeAtual: number, para: number): Promise<void> {
  if (para <= desdeAtual) return;
  const em = iso(Date.now());
  const { error } = await supabase.from('system_state').update({ value: { desde: iso(para) }, updated_at: em }).eq('key', CHAVE_JANELA_ORCAMENTO);
  if (error) logger.warn('orcamento-aviso', 'avançar o início da janela falhou (sem prejuízo: o claim evita duplicar)', { erro: error.message });
}

// ── claim ────────────────────────────────────────────────────────────────────

const chaveDe = (codigo: string): string => `${PREFIXO_CLAIM_ORCAMENTO}${codigo}`;

async function gravarEstado(chave: string, estado: EstadoClaim, tipo: string | null, tentativas: number, extra: Record<string, unknown> = {}): Promise<void> {
  const em = iso(Date.now());
  const { error } = await supabase.from('system_state').update({ value: { tipo, estado, tentativas, em, ...extra }, updated_at: em }).eq('key', chave);
  if (error) logger.warn('orcamento-aviso', 'gravar o estado do aviso falhou', { estado, erro: error.message });
}

/**
 * O carimbo do envio físico leva a chave do claim: se existe, o aviso JÁ foi tentado (e pode ter saído). Só vale carimbo POSTERIOR à hora em que
 * o claim foi tomada (`tomadaMs`, o `em` do claim `enviando`): o carimbo de uma tentativa ANTIGA que falhou de forma provada fica para trás
 * e não pode fazer o claim retomado virar `enviado`.
 */
async function temCarimbo(chave: string, tomadaMs: number): Promise<boolean | null> {
  const { data, error } = await supabase.from('system_state').select('value')
    .like('key', `${PREFIXO_CARIMBO_AVISO}%`).gte('updated_at', iso(tomadaMs)).limit(2000);
  if (error) return null;
  return ((data ?? []) as Array<{ value?: { chaves?: unknown } }>).some(r => Array.isArray(r.value?.chaves) && (r.value!.chaves as unknown[]).includes(chave));
}

type Tomada = { ok: true; tentativas: number } | { ok: false; motivo: 'duplicado' | 'terminal' | 'erro' };

/**
 * Toma a vez de enviar este orçamento. `claim` é o que a leitura viu (undefined = ainda não existe).
 * Nunca lança. Duas chamadas ao mesmo tempo: o insert (23505) e o update condicional deixam passar uma só.
 */
async function tomar(chave: string, tipo: string | null, claim: LinhaClaim | undefined): Promise<Tomada> {
  const em = iso(Date.now());
  const v = claim?.value ?? {};
  if (!claim) {
    const { error } = await supabase.from('system_state').insert({ key: chave, value: { tipo, estado: 'enviando', tentativas: 0, em }, updated_at: em });
    if (!error) return { ok: true, tentativas: 0 };
    if ((error as { code?: string }).code === '23505') return { ok: false, motivo: 'duplicado' };
    logger.error('orcamento-aviso', 'claim do aviso não gravou: nada será enviado', { erro: error.message });
    return { ok: false, motivo: 'erro' };
  }
  if (v.estado === 'enviado' || v.estado === 'falhou') return { ok: false, motivo: 'terminal' };
  const tentativas = Number(v.tentativas) > 0 ? Math.floor(Number(v.tentativas)) : 0;
  let consulta = supabase.from('system_state')
    .update({ value: { tipo, estado: 'enviando', tentativas, em }, updated_at: em })
    .eq('key', chave).eq('value->>estado', String(v.estado));
  if (v.estado === 'enviando') {
    // Em voo há menos de 10 min: é de outra execução. Mais que isso: abandonado; se há carimbo do envio, vale enviado.
    const parado = Date.parse(String(claim.updated_at ?? v.em ?? ''));
    if (!Number.isFinite(parado) || Date.now() - parado < ABANDONADO_MS) return { ok: false, motivo: 'duplicado' };
    const tomadaEm = Date.parse(String(v.em ?? claim.updated_at ?? ''));   // `em` do claim `enviando` = a hora em que foi tomado
    const carimbo = await temCarimbo(chave, Number.isFinite(tomadaEm) ? tomadaEm : parado);
    if (carimbo === null) return { ok: false, motivo: 'erro' };
    if (carimbo) { await gravarEstado(chave, 'enviado', tipo, tentativas, { motivo: 'carimbo' }); return { ok: false, motivo: 'terminal' }; }
    consulta = consulta.lt('updated_at', iso(Date.now() - ABANDONADO_MS));
  }
  const { data, error } = await consulta.select('key');
  if (error) { logger.warn('orcamento-aviso', 'retomar o claim falhou', { erro: error.message }); return { ok: false, motivo: 'erro' }; }
  return data?.length ? { ok: true, tentativas } : { ok: false, motivo: 'duplicado' };
}

// ── as travas da linha ───────────────────────────────────────────────────────

/** 12 avisos de orçamento por hora (o mesmo número do teto avulso do SolarDoc; balde próprio). Leitura que falha = "não cabe". */
async function cabeNoTetoDeOrcamento(): Promise<boolean> {
  try {
    const { data, error } = await supabase.from('system_state').select('key')
      .like('key', `${PREFIXO_CLAIM_ORCAMENTO}%`).eq('value->>estado', 'enviado').gte('updated_at', iso(Date.now() - 3600_000)).limit(TETO_AVISOS_HORA + 1);
    if (error) return false;
    return (data?.length ?? 0) < TETO_AVISOS_HORA;
  } catch { return false; }
}

/** Motivo de NÃO poder enviar agora (null = pode). Sem sleep: quem recebe um motivo deixa o orçamento pendente. */
async function porQueNaoAgora(): Promise<string | null> {
  const parada = await paradaDoGrupo(CHAVE_TRAVA_ORCAMENTO);
  if (parada) {
    logger.warn('orcamento-aviso', motivoDaParada(parada));
    return parada.tipo === 'trava' ? 'trava_4xx' : parada.tipo === 'pausa' ? 'linha_pausada' : 'duvida';
  }
  if (linhaEmCooldown('io')) return 'cooldown';
  // A compra do SolarDoc tem prioridade: com aviso de compra na fila (o descarregarPendentes esvazia), o orçamento cede. Leitura que falha = cede.
  // Só cede se o grupo do SolarDoc está ENVIÁVEL agora (id preenchido e sem trava/pausa): sem isso nenhuma compra sai pelo grupo e esperar
  // seria à toa. E só a compra de até 30 min: a mais velha deveria ter saído e não pode travar o orçamento por 24 h.
  if (grupoVendas() && !(await paradaDoGrupo())) {
    const compra = await haCompraPendente(COMPRA_PRIORIDADE_MS);
    if (compra === null) return 'duvida';
    if (compra) return 'compra_pendente';
  }
  // 40 envios/h da linha (todos os robôs, com os carimbos) e os 12 de orçamento.
  if (!(await cabeAgora({ avulso: false })) || !(await cabeNoTetoDeOrcamento())) return 'teto';
  if (!(await linhaEspacada())) return 'espacando';
  return null;
}

/**
 * O erro PROVA que a mensagem não saiu? Só então reenviar é seguro (o critério do avisoGrupoSolardoc): 4xx de destino (menos 408, que é
 * timeout), 429, linha desconectada e "em cooldown" (o zapiPost recusou antes de enviar). Timeout, 5xx e erro de rede podem ter entregado.
 */
export function provadoNaoEnviado(erro: unknown): boolean {
  const s = String(erro instanceof Error ? erro.message : (erro ?? '')).toLowerCase();
  if (!s.trim()) return false;
  if (/em cooldown|http 429|too many requests/.test(s)) return true;
  if (/instance not found|disconnected|desconectad|not connected|enqueue message is disabled|session (closed|expired)/.test(s)) return true;
  return classificarErroEnvio(erro) === 'destino' && !/http 408/.test(s);
}

/** Passou de 24 h sem aviso: o claim vira `expirado` (não repete). true = este processo expirou. Nunca lança. */
async function expirar(chave: string, tipo: string | null, claim: LinhaClaim | undefined): Promise<boolean> {
  const em = iso(Date.now());
  const novo = { tipo, estado: 'expirado', tentativas: Number(claim?.value?.tentativas) || 0, em };
  if (!claim) {
    const { error } = await supabase.from('system_state').insert({ key: chave, value: novo, updated_at: em });
    return !error;
  }
  const estado = claim.value?.estado;
  if (estado !== 'pendente' && estado !== 'enviando') return false;
  if (estado === 'enviando') {
    const parado = Date.parse(String(claim.updated_at ?? claim.value?.em ?? ''));
    if (!Number.isFinite(parado) || Date.now() - parado < ABANDONADO_MS) return false;
    const tomadaEm = Date.parse(String(claim.value?.em ?? claim.updated_at ?? ''));
    const carimbo = await temCarimbo(chave, Number.isFinite(tomadaEm) ? tomadaEm : parado);
    if (carimbo === null) return false;
    if (carimbo) { await gravarEstado(chave, 'enviado', tipo, Number(claim.value?.tentativas) || 0, { motivo: 'carimbo' }); return false; }
  }
  const { data, error } = await supabase.from('system_state').update({ value: novo, updated_at: em })
    .eq('key', chave).eq('value->>estado', String(estado)).select('key');
  return !error && !!data?.length;
}

// ── a varredura ──────────────────────────────────────────────────────────────

export interface OpcoesVarredura {
  /** Não toma claim, não envia, não grava a janela, não manda e-mail: devolve o que enviaria (com o texto). */
  dry?: boolean;
  /** Relógio da janela (ms, ISO ou Date). Só a janela usa: as travas da linha usam o relógio real. */
  agora?: number | string | Date;
}

const vazio = (motivo?: string): ResultadoVarredura => ({ motivo, candidatos: 0, enviados: 0, falhas: 0, pendentes: 0 });

export async function varrerOrcamentosNovos(opts: OpcoesVarredura = {}): Promise<ResultadoVarredura> {
  const dry = !!opts.dry;
  const agora = opts.agora === undefined ? Date.now() : new Date(opts.agora).getTime();

  if (desligado()) {
    logger.info('orcamento-aviso', 'ORCAMENTO_AVISO_OFF ligado: varredura não envia nada');
    return vazio('desligado');
  }
  const grupo = grupoOrcamentos();
  if (!grupo) {
    if (!dry) await avisarSemGrupo(agora);
    return vazio('sem_grupo');
  }

  // 1) A janela e as linhas.
  const desde = await lerJanela(agora, dry);
  if (desde === null) { logger.warn('orcamento-aviso', 'ler o início da janela falhou: varredura pulada'); return vazio('erro_leitura'); }
  // Sem o corte de 24 h aqui: o que passou de 24 h sem aviso precisa ser LIDO para virar `expirado` (e e-mail), não sumir.
  const inicio = desde;
  // Página de 30. Se vier CHEIA e com o mesmo created_at do começo ao fim (inserção em lote tem o mesmo now()), o marcador não teria como
  // avançar sem pular linha: dobra o limite e lê de novo (até 480) até aparecer um created_at diferente ou a página não encher.
  let limite = LIMITE_LINHAS;
  let bruto: PropostaLinha[] = [];
  for (;;) {
    const { data, error: erroLinhas } = await supabaseGerador.from('propostas')
      .select('codigo, tipo, consultor_nome, cliente_nome, cliente_cidade, kwp, dados, created_at')
      .gte('created_at', iso(inicio)).order('created_at', { ascending: true }).limit(limite);
    if (erroLinhas) { logger.error('orcamento-aviso', 'ler propostas falhou', { erro: erroLinhas.message }); return vazio('erro_leitura'); }
    bruto = (data ?? []) as PropostaLinha[];
    const empatada = bruto.length >= limite && bruto[0]!.created_at === bruto[bruto.length - 1]!.created_at;
    if (!empatada) break;
    if (limite >= LIMITE_MAXIMO_LINHAS) { logger.warn('orcamento-aviso', `mais de ${LIMITE_MAXIMO_LINHAS} orçamentos com o mesmo created_at: o marcador espera`); break; }
    limite *= 2;
  }
  const linhas = bruto.filter(l => String(l.codigo ?? '').trim());
  if (!linhas.length && bruto.length < limite) return vazio();

  // 2) Quais já têm claim (em blocos de 100 chaves: a URL do PostgREST tem limite).
  const claims = new Map<string, LinhaClaim>();
  const chaves = linhas.map(l => chaveDe(String(l.codigo).trim()));
  for (let i = 0; i < chaves.length; i += 100) {
    const { data: dadosClaims, error: erroClaims } = await supabase.from('system_state').select('key, value, updated_at').in('key', chaves.slice(i, i + 100));
    if (erroClaims) { logger.warn('orcamento-aviso', 'ler os claims falhou: varredura pulada', { erro: erroClaims.message }); return vazio('erro_leitura'); }
    for (const c of (dadosClaims ?? []) as LinhaClaim[]) claims.set(c.key, c);
  }

  const resolvido = (l: PropostaLinha): boolean => {
    const e = claims.get(chaveDe(String(l.codigo).trim()))?.value?.estado;
    return e === 'enviado' || e === 'falhou' || e === 'expirado';
  };
  const velho = (l: PropostaLinha): boolean => Date.parse(String(l.created_at ?? '')) < agora - IDADE_MAXIMA_MS;

  // 3) Mais de 24 h sem aviso: não some calado. Claim `expirado` (não repete) e UM e-mail de resumo (quantidade + códigos).
  if (!dry) {
    const expirados: string[] = [];
    for (const l of linhas.filter(x => !resolvido(x) && velho(x))) {
      const codigo = String(l.codigo).trim();
      const chave = chaveDe(codigo);
      if (await expirar(chave, tipoDoOrcamento(l), claims.get(chave))) {
        expirados.push(codigo);
        claims.set(chave, { key: chave, value: { estado: 'expirado' } });
      }
    }
    if (expirados.length) {
      logger.error('orcamento-aviso', `${expirados.length} orçamento(s) passaram de 24 h sem aviso: expirados`, { codigos: expirados });
      await emailDono(
        `Orçamentos sem aviso no grupo por mais de 24 h (${expirados.length})`,
        'Estes orçamentos ficaram mais de 24 horas sem o aviso no grupo de vendas (a linha ou o grupo esteve parado) e não serão mais avisados. Códigos:',
        expirados.join('\n'),
      );
    }
  }
  const abertos = linhas.filter(l => !resolvido(l));
  const candidatos = abertos.filter(l => !velho(l));

  // 4) O marcador só anda sobre o que já está resolvido (o primeiro aberto segura a janela; folga de 2 min). Se as 30 linhas lidas já são
  //    todas resolvidas, vai direto ao created_at da última: senão os mais novos ficariam para trás para sempre.
  if (!dry) {
    // A página CHEIA é medida pelo número BRUTO de linhas lidas (as de código vazio também ocupam a página).
    const ultima = Date.parse(String(bruto[bruto.length - 1]!.created_at ?? ''));
    const cheiaResolvida = !abertos.length && bruto.length >= limite;
    const alvo = abertos.length
      ? Date.parse(String(abertos[0]!.created_at ?? '')) - FOLGA_JANELA_MS
      : cheiaResolvida ? ultima : ultima - FOLGA_JANELA_MS;
    if (Number.isFinite(alvo)) await avancarJanela(desde, alvo);
  }

  if (dry) {
    const itens = candidatos.map(l => ({ codigo: String(l.codigo).trim(), tipo: tipoDoOrcamento(l), texto: montarTextoOrcamento(l) }));
    return { candidatos: candidatos.length, enviados: 0, falhas: 0, pendentes: candidatos.length, itens };
  }
  if (!candidatos.length) return vazio();

  // 5) Envia, no máximo 3, parando na primeira trava (sem dormir).
  const r: ResultadoVarredura = { candidatos: candidatos.length, enviados: 0, falhas: 0, pendentes: 0 };
  let tentados = 0;
  let falhouDeVez = 0;
  for (const l of candidatos) {
    if (tentados >= MAX_POR_EXECUCAO) { r.motivo = r.motivo ?? 'limite_por_execucao'; break; }
    const codigo = String(l.codigo).trim();
    const chave = chaveDe(codigo);
    const tipo = tipoDoOrcamento(l);

    const trava = await porQueNaoAgora();
    if (trava) { r.motivo = trava; break; }
    const tomada = await tomar(chave, tipo, claims.get(chave));
    if (!tomada.ok) continue;                            // outro já tem (ou já foi): segue para o próximo candidato
    if (!(await tomarChave(CHAVE_VEZ_AVULSA, 2 * 60_000))) {
      // A vez de 2 min é de outro aviso: devolve o claim sem gastar tentativa e deixa para o próximo tick.
      await gravarEstado(chave, 'pendente', tipo, tomada.tentativas);
      r.motivo = 'vez_ocupada';
      break;
    }

    tentados++;
    const texto = montarTextoOrcamento(l);
    const env = await enviarAoGrupo(grupo, texto, [chave], CHAVE_TRAVA_ORCAMENTO, 0);   // retries = 0: 5xx/rede é ambíguo de verdade
    if (env.ok) {
      await gravarEstado(chave, 'enviado', tipo, tomada.tentativas + 1);
      r.enviados++;
      continue;
    }
    const tentativas = tomada.tentativas + 1;
    const provado = provadoNaoEnviado(env.erro);
    r.falhas++;
    logger.error('orcamento-aviso', `envio ao grupo falhou (tentativa ${tentativas} de ${MAX_TENTATIVAS}${provado ? '' : ', ambíguo: não reenvia'})`, { codigo, erro: String(env.erro) });
    if (provado) await devolverChave(CHAVE_VEZ_AVULSA);   // provado que não saiu: a vez volta. No ambíguo ela fica (a mensagem pode ter saído).
    if (!provado || tentativas >= MAX_TENTATIVAS) {
      await gravarEstado(chave, 'falhou', tipo, tentativas, { erro: String(env.erro).slice(0, 200), ambiguo: !provado });
      falhouDeVez++;
      await emailDono(
        `Aviso de orçamento não chegou ao grupo (${codigo})`,
        provado
          ? `O WhatsApp falhou ${MAX_TENTATIVAS} vezes ao enviar este aviso ao grupo de orçamentos. Segue o conteúdo:`
          : 'O envio deste aviso ao grupo de orçamentos deu erro que NÃO prova que a mensagem não saiu (timeout, 5xx ou rede). Para não duplicar no grupo, não foi reenviado: confira o grupo. Segue o conteúdo:',
        texto,
      );
    } else {
      await gravarEstado(chave, 'pendente', tipo, tentativas, { erro: String(env.erro).slice(0, 200) });
    }
    // Uma falha encerra a rodada: a linha pode estar em trava/pausa, e o próximo tick reavalia tudo.
    r.motivo = r.motivo ?? 'falha_envio';
    break;
  }
  r.pendentes = Math.max(0, r.candidatos - r.enviados - falhouDeVez);
  return r;
}
