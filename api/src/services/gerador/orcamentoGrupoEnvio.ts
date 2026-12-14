// Travas da linha, grupo, e-mail ao dono e classificação de erro do aviso de orçamento (extraído de orcamentoGrupo.ts para respeitar
// max-lines; sem mudança de comportamento). Não importa orcamentoGrupo.ts.

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { sendOpsAlert } from '../../utils/mailer';
import { classificarErroEnvio } from '../chefe/decidir';
import { linhaEmCooldown } from '../agents/zapiClient';
import {
  GRUPO_AGENDAMENTO_IO, GRUPO_ELETROPOSTO, TETO_AVISOS_HORA,
  chaveGrupo, paradaDoGrupo, motivoDaParada, cabeAgora, linhaEspacada, haCompraPendente, grupoVendas,
} from '../solardoc/avisoGrupoSolardoc';
import { GRUPO_ORCAMENTOS_ID } from './orcamentoGrupoId';
import { PREFIXO_CLAIM_ORCAMENTO, CHAVE_TRAVA_ORCAMENTO, iso } from './orcamentoGrupoClaim';

const PREFIXO_EMAIL_GRUPO = 'orcamento_aviso_mail:grupo:';
/** Compra pendente há mais que isto não segura o orçamento (o tick de compra deveria ter esvaziado). */
const COMPRA_PRIORIDADE_MS = 30 * 60_000;

/** O id do grupo em uso, ou '' (= não envia). Lido a cada chamada. Recusa o grupo de agendamento da IO e o do eletroposto. */
export function grupoOrcamentos(envNome: string = 'ZAPI_ORCAMENTO_GRUPO_ID'): string {
  const id = (process.env[envNome] || '').trim() || GRUPO_ORCAMENTOS_ID.trim();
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

export const desligado = (): boolean => /^(1|true)$/i.test((process.env.ORCAMENTO_AVISO_OFF || '').trim());

// ── e-mail ao dono ───────────────────────────────────────────────────────────

const escapar = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function emailDono(assunto: string, motivo: string, texto?: string): Promise<boolean> {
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
export async function avisarSemGrupo(agora: number): Promise<void> {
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

// ── as travas da linha ───────────────────────────────────────────────────────

/** 12 avisos de orçamento por hora (o mesmo número do teto avulso do SolarDoc; balde próprio). Leitura que falha = "não cabe". */
export async function cabeNoTetoDeOrcamento(prefixo: string = PREFIXO_CLAIM_ORCAMENTO): Promise<boolean> {
  try {
    const { data, error } = await supabase.from('system_state').select('key')
      .like('key', `${prefixo}%`).eq('value->>estado', 'enviado').gte('updated_at', iso(Date.now() - 3600_000)).limit(TETO_AVISOS_HORA + 1);
    if (error) return false;
    return (data?.length ?? 0) < TETO_AVISOS_HORA;
  } catch { return false; }
}

/** Motivo de NÃO poder enviar agora (null = pode). Sem sleep: quem recebe um motivo deixa o orçamento pendente. */
/** `prefixoTeto`: o balde dos 12/h (orçamento por padrão; o aviso de venda passa o dele). A trava de 4xx é a mesma: o grupo é o mesmo. */
export async function porQueNaoAgora(prefixoTeto: string = PREFIXO_CLAIM_ORCAMENTO): Promise<string | null> {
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
  if (!(await cabeAgora({ avulso: false })) || !(await cabeNoTetoDeOrcamento(prefixoTeto))) return 'teto';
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
