// ─────────────────────────────────────────────────────────────────────────────
// O TICK DO "SAIU SEM MARCAR" DO QUIZ DO ELETROPOSTO (09/12/2026).
//
// Quem deixa o WhatsApp no quiz e sai sem marcar horário vira um card MUDO (origem `saiu_eletroposto`) na agenda do Thiago ou do Diego,
// pelo rodízio, para eles LIGAREM. O cliente não recebe NENHUMA mensagem: a origem é muda por construção (ehCardSemAvisoAutomatico),
// os carimbos de confirmação e lembretes nascem preenchidos e a marca `ep_mudo` + `repassar_em` nulo são conferidos, como no card da
// lista do Instagram (que usa o mesmo miolo: gravarCardEpMudo, em listaIgCards.ts). Vale para toda origem (tráfego, bio, DM): o `src`
// vai no card e a etiqueta sai dele.
//
// Como funciona: a página manda o rascunho (rota POST /io/eletroposto/rascunho → system_state `ep_rascunho:<DDD+8>`); este tick, a cada
// rodada do /cron/process-messages, olha os rascunhos com mais de 20 min:
//   · concluiu (card de eletroposto, NOTA 1, cadastro de parceria) ou telefone bloqueado → só apaga o rascunho;
//   · senão → claim por INSERT (`ep_saiu_claim:<DDD+8>`, o mesmo padrão do `io_lista_card:`), card mudo, apaga rascunho e claim;
//   · rascunho com mais de 48 h sai de qualquer jeito.
// NENHUMA mensagem sai daqui. EP_SAIU_OFF=1 desliga (os rascunhos esperam; o que passar de 48 h some).
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { estaBloqueado } from '../agents/whatsapp/silenciar';
import { ORIGEM_SAIU_EP, ehOrigemEletroposto } from '../agenda/origemEtiqueta';
import { telKeySolar } from './solarTelefone';
import { cidadeParaGravar } from './cidadeCanonica';
import { limpo } from './listaIgTextos';
import { inserir, apagar } from './listaIgVaga';
import { situacaoDoTelefone, gravarCardEpMudo, fecharCardEpMudo, resumoDoErro } from './listaIgCards';
import {
  PREFIXO_RASCUNHO, JANELA_JA_TEM_MS, ROTULO_DA_PORTA, decidirRascunho, sanearRascunho,
  type RascunhoEp, type SituacaoSaiu, type ValorDoRascunho,
} from './eletropostoSaiuRascunho';

export {
  decidirRascunho, encerrarSaiuEletroposto, guardarRascunho, sanearRascunho, chaveDoRascunho,
  ESPERA_MS, VALE_ATE_MS, PREFIXO_RASCUNHO,
} from './eletropostoSaiuRascunho';
export type { RascunhoEp, SituacaoSaiu, DecisaoSaiu } from './eletropostoSaiuRascunho';

const LOG = 'io-eletroposto-saiu';
export const PREFIXO_CLAIM = 'ep_saiu_claim:';
/** Cards criados por rodada: o pg_cron chama a cada 2 min, então isto já é folga, e segura um lote de rascunhos falsos. */
export const MAX_CARDS_POR_RODADA = 3;
const RASCUNHOS_LIDOS = 100;
const SEM_IMPEDIMENTO: SituacaoSaiu = { cardEp: false, nota1: false, parceria: false, bloqueado: false };
/** Claim que ficou preso (a rodada caiu no meio): depois disto ele é solto e a próxima rodada tenta de novo. */
const CLAIM_PRESO_MS = 10 * 60_000;

export interface ResultadoSaiu {
  motivo?: string;
  lidos: number; criados: number; descartados: number; expirados: number; esperando: number; erros: number;
}

/** A observação do card. Sem linha que o trigger do banco leia como nota ou resposta do quiz (`NOTA n ·`, `Ponto:`, `Decisor:`...). */
export function observacaoSaiuEletroposto(d: RascunhoEp): string {
  const tipo = (ROTULO_DA_PORTA[d.porta] ?? 'Eletroposto').toUpperCase();
  return [
    `LP ELETROPOSTO QUIZ · SAIU SEM MARCAR · ${tipo} · LIGAÇÃO`,
    `Nome: ${limpo(d.nome, 120)}`,
    `Cidade: ${limpo(d.cidade, 120) || 'não informada'}`,
    ...(d.nota ? [`Nota do quiz: ${d.nota}`] : []),
    ...(d.resumo ? [`Respostas: ${limpo(d.resumo, 600)}`] : []),
    'Deixou o WhatsApp no quiz do eletroposto e saiu sem marcar horário.',
    'Ninguém mandou mensagem ao cliente: quem chama é a equipe.',
  ].join('\n');
}

/** O que o banco diz deste telefone. Leitura que falha SOBE (quem chama não cria no escuro). */
async function lerSituacao(d: RascunhoEp, agora: number): Promise<SituacaoSaiu> {
  const alvo = telKeySolar(d.telefone);
  if (!alvo) throw new Error('telefone não normaliza');
  const fim = `%${alvo.slice(-8)}`;
  const desde = agora - JANELA_JA_TEM_MS;
  const recente = (v: unknown): boolean => Date.parse(String(v ?? '')) >= desde;
  const [sit, cards, nota1, parceria, bloqueado] = await Promise.all([
    situacaoDoTelefone(d.telefone, 'eletroposto', agora),
    supabaseGerador.from('agendamentos').select('cliente_telefone, created_by, created_at').ilike('cliente_telefone', fim).limit(50),
    supabaseGerador.from('eletroposto_nota1').select('telefone, created_at').ilike('telefone', fim).limit(30),
    supabaseGerador.from('eletroposto_parceria').select('telefone, created_at, cadastrado_em').ilike('telefone', fim).limit(30),
    estaBloqueado(d.telefone),
  ]);
  if (cards.error || nota1.error || parceria.error) throw new Error('leitura da situação falhou');
  const rows = <T,>(r: { data: unknown }): T[] => (r.data ?? []) as T[];
  const mesma = (t: unknown): boolean => telKeySolar(t) === alvo;
  return {
    // Card vivo de eletroposto (qualquer idade) OU qualquer card de eletroposto dos últimos 30 dias, de qualquer status.
    cardEp: sit.tipo !== 'livre' || rows<Record<string, unknown>>(cards)
      .some(c => mesma(c.cliente_telefone) && ehOrigemEletroposto(c.created_by) && recente(c.created_at)),
    nota1: rows<Record<string, unknown>>(nota1).some(c => mesma(c.telefone) && recente(c.created_at)),
    parceria: rows<Record<string, unknown>>(parceria).some(c => mesma(c.telefone) && (recente(c.created_at) || recente(c.cadastrado_em))),
    bloqueado,
  };
}

async function claimPreso(chave: string, agora: number): Promise<boolean> {
  try {
    const { data } = await supabase.from('system_state').select('updated_at').eq('key', chave).maybeSingle();
    const em = Date.parse(String((data as { updated_at?: string } | null)?.updated_at ?? ''));
    return Number.isFinite(em) && agora - em > CLAIM_PRESO_MS;
  } catch { return false; }
}

/** Cria o card mudo de UM rascunho que já passou na decisão. true = o card nasceu. */
async function criarCard(chaveRascunho: string, d: RascunhoEp, agora: number): Promise<'criado' | 'pulou' | 'erro'> {
  const alvo = telKeySolar(d.telefone);
  if (!alvo) return 'erro';
  const claim = `${PREFIXO_CLAIM}${alvo}`;
  const c = await inserir(claim, { em: new Date(agora).toISOString() }, agora);
  if (c === 'ja') { if (await claimPreso(claim, agora)) await apagar(claim); return 'pulou'; }
  if (c === 'erro') return 'erro';
  try {
    // Outra rodada pode ter resolvido o rascunho entre a leitura e o claim: sem rascunho, nada de card.
    const { data: vivo, error } = await supabase.from('system_state').select('key').eq('key', chaveRascunho).maybeSingle();
    if (error) throw error;
    if (!vivo) { await apagar(claim); return 'pulou'; }
    const gravado = await gravarCardEpMudo({
      origem: ORIGEM_SAIU_EP, agora,
      campos: {
        cliente_nome: d.nome.slice(0, 120), cliente_telefone: d.telefone,
        cidade: cidadeParaGravar(d.cidade, d.telefone) ?? (d.cidade.slice(0, 120) || null),
        observacao: observacaoSaiuEletroposto(d).slice(0, 4000), src: d.src, ...d.utm,
      },
    });
    if (!gravado) {
      logger.warn(LOG, 'sem vaga (ou telefone bloqueado) para o card do saiu sem marcar; a próxima rodada tenta de novo');
      await apagar(claim);
      return 'erro';
    }
    await fecharCardEpMudo(gravado.id, gravado.quando, 'saiu_eletroposto', agora);
    await apagar(chaveRascunho);
    await apagar(claim);
    logger.info(LOG, `card ${gravado.id} (mudo, ${gravado.dono})`);
    return 'criado';
  } catch (err) {
    logger.error(LOG, 'card do saiu sem marcar falhou', resumoDoErro(err));
    await apagar(claim);
    return 'erro';
  }
}

/** Um tick. Roda dentro do /cron/process-messages. Nunca lança. Não envia mensagem nenhuma. */
export async function runEletropostoSaiuTick(opts: { agora?: number } = {}): Promise<ResultadoSaiu> {
  const r: ResultadoSaiu = { lidos: 0, criados: 0, descartados: 0, expirados: 0, esperando: 0, erros: 0 };
  if (process.env.EP_SAIU_OFF === '1') return { ...r, motivo: 'desligado' };
  const agora = opts.agora ?? Date.now();
  let linhas: Array<{ key: string; value?: ValorDoRascunho | null; updated_at?: string }> = [];
  try {
    const { data, error } = await supabase.from('system_state').select('key, value, updated_at')
      .like('key', `${PREFIXO_RASCUNHO}%`).order('updated_at', { ascending: true }).limit(RASCUNHOS_LIDOS);
    if (error) throw error;
    linhas = (data ?? []) as typeof linhas;
  } catch (err) { logger.error(LOG, 'ler os rascunhos falhou', resumoDoErro(err)); return { ...r, motivo: 'leitura' }; }
  r.lidos = linhas.length;

  for (const l of linhas) {
    try {
      const d = sanearRascunho(l.value?.dados);
      const emMs = Date.parse(String(l.value?.em ?? l.updated_at ?? ''));
      if (!d) { await apagar(l.key); r.descartados++; continue; }   // valor que não é um rascunho nosso
      // Só a idade: com a situação "livre" a decisão vira expirar, esperar ou "já pode olhar o banco" (criar).
      const cedo = decidirRascunho(emMs, SEM_IMPEDIMENTO, agora);
      if (cedo === 'expirar') { await apagar(l.key); r.expirados++; continue; }
      if (cedo === 'esperar') { r.esperando++; continue; }
      let sit: SituacaoSaiu | null = null;
      try { sit = await lerSituacao(d, agora); } catch (err) { logger.error(LOG, 'ler a situação do telefone falhou', resumoDoErro(err)); }
      const decisao = decidirRascunho(emMs, sit, agora);
      if (decisao === 'descartar') { await apagar(l.key); r.descartados++; continue; }
      if (decisao !== 'criar') { r.esperando++; continue; }
      if (r.criados >= MAX_CARDS_POR_RODADA) { r.esperando++; continue; }
      const feito = await criarCard(l.key, d, agora);
      if (feito === 'criado') r.criados++; else if (feito === 'erro') r.erros++; else r.esperando++;
    } catch (err) { r.erros++; logger.error(LOG, 'rascunho falhou', resumoDoErro(err)); }
  }
  return r;
}
