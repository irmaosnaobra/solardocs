// ─────────────────────────────────────────────────────────────────────────────
// SAIU SEM MARCAR NO QUIZ DO ELETROPOSTO (09/12/2026), a parte leve: o rascunho, a decisão e o encerramento.
//
// Quem deixa o WhatsApp no quiz (/io/eletroposto) e sai sem marcar horário nem cair em NOTA 1 ou cadastro se perdia: o card só nascia no
// /agendar. A página manda um RASCUNHO (POST /io/eletroposto/rascunho) quando a pessoa passa do passo do WhatsApp; ele fica em
// `system_state` (`ep_rascunho:<DDD+8 últimos>`) e o tick (eletropostoSaiu.ts) cria o card MUDO se, 20 min depois, ela não concluiu.
//
// Este arquivo NÃO envia nada e é leve de propósito: a rota o importa (rascunho e encerramento), e o tick pesado mora em eletropostoSaiu.ts.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { telKeySolar } from './solarTelefone';
import { limpo } from './listaIgTextos';
import { ORIGEM_SAIU_EP } from '../agenda/origemEtiqueta';

const LOG = 'io-eletroposto-saiu';
export const PREFIXO_RASCUNHO = 'ep_rascunho:';
/** Espera antes de virar card: quem ainda está no quiz (ou escolhendo o horário) não é "saiu". */
export const ESPERA_MS = 20 * 60_000;
/** Rascunho mais velho que isto sai de qualquer jeito, e o card SAIU só é cancelado se for mais novo que isto. */
export const VALE_ATE_MS = 48 * 3_600_000;
/** Quem já tem card de eletroposto ou ficha nesta janela não ganha card SAIU. */
export const JANELA_JA_TEM_MS = 30 * 86_400_000;

/** As portas do quiz e o nome delas na observação do card. Porta fora da lista vira 'Eletroposto'. */
export const ROTULO_DA_PORTA: Record<string, string> = {
  comercio: 'Comércio', investidor: 'Investidor', integrador: 'Integrador', carregador: 'Carregador',
};

export interface RascunhoEp {
  nome: string;
  /** 55 + DDD + número, só dígitos (o mesmo formato do /agendar). */
  telefone: string;
  cidade: string;
  porta: string;
  /** Nota do quiz (1 a 3) quando a trilha pontua; null nas outras. */
  nota: number | null;
  /** As respostas em uma linha, já curta. */
  resumo: string;
  src: string | null;
  utm: Record<string, string>;
}
export interface ValorDoRascunho { dados: RascunhoEp; em: string }

const UTMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

/** A chave do rascunho deste telefone (DDD + 8 últimos: tolera o 9 e o 55). null = telefone que não normaliza. */
export function chaveDoRascunho(tel: unknown): string | null {
  const alvo = telKeySolar(tel);
  return alvo ? `${PREFIXO_RASCUNHO}${alvo}` : null;
}

/**
 * O corpo do POST /rascunho (ou o que ele guardou), validado e cortado (a rota é pública). A MESMA validação do /agendar: nome de gente e telefone brasileiro
 * com DDD (55 + 10 ou 11 dígitos). null = recusa. Texto de gente passa por `limpo` (sem link, sem formatação do WhatsApp, sem quebra de linha).
 */
export function sanearRascunho(corpo: unknown): RascunhoEp | null {
  const b = (corpo && typeof corpo === 'object' ? corpo : {}) as Record<string, unknown>;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const nome = limpo(str(b.nome), 120);
  const telefone = str(b.telefone).replace(/\D/g, '');
  if (nome.length < 3) return null;
  if (telefone.length < 12 || telefone.length > 13 || !telefone.startsWith('55')) return null;
  const nota = Number(b.nota);
  const srcBruto = str(b.src).trim().toLowerCase();
  // As UTMs chegam soltas no corpo da página (`utm_source`...) e, no que já foi guardado, dentro de `utm`: a mesma função lê os dois.
  const guardadas = (b.utm && typeof b.utm === 'object' ? b.utm : {}) as Record<string, unknown>;
  const utm: Record<string, string> = {};
  for (const k of UTMS) { const v = (str(b[k]) || str(guardadas[k])).trim().slice(0, 200); if (v) utm[k] = v; }
  const porta = str(b.porta).trim().toLowerCase();
  return {
    nome, telefone, cidade: limpo(str(b.cidade), 120),
    porta: Object.prototype.hasOwnProperty.call(ROTULO_DA_PORTA, porta) ? porta : 'outro',
    nota: nota === 1 || nota === 2 || nota === 3 ? nota : null,
    resumo: limpo(str(b.resumo), 600),
    src: /^[a-z0-9_-]{1,20}$/.test(srcBruto) ? srcBruto : null,
    utm,
  };
}

/** Grava (ou renova) o rascunho. Renovar zera a espera de 20 min: quem volta e repete o passo recomeça a contagem. Erro do banco SOBE. */
export async function guardarRascunho(d: RascunhoEp, agora = Date.now()): Promise<void> {
  const key = chaveDoRascunho(d.telefone);
  if (!key) throw new Error('telefone do rascunho não normaliza');
  const iso = new Date(agora).toISOString();
  const { error } = await supabase.from('system_state')
    .upsert({ key, value: { dados: d, em: iso } satisfies ValorDoRascunho, updated_at: iso }, { onConflict: 'key' });
  if (error) throw error;
}

/** O quadro do telefone no banco, para decidir. `null` no tick = leitura falhou (não cria). */
export interface SituacaoSaiu { cardEp: boolean; nota1: boolean; parceria: boolean; bloqueado: boolean }
export type DecisaoSaiu = 'esperar' | 'criar' | 'descartar' | 'expirar';

/**
 * A DECISÃO, pura. Mais velho que 48 h: sai de qualquer jeito (`expirar`). Com menos de 20 min: espera. Passou da espera sem leitura do
 * banco (`sit` null): espera, nunca cria no escuro. Já tem card de eletroposto, ficha NOTA 1, cadastro de parceria ou está bloqueado:
 * descarta (só apaga o rascunho). Senão cria.
 */
export function decidirRascunho(emMs: number, sit: SituacaoSaiu | null, agora: number): DecisaoSaiu {
  if (!Number.isFinite(emMs) || agora - emMs > VALE_ATE_MS) return 'expirar';
  if (agora - emMs < ESPERA_MS) return 'esperar';
  if (!sit) return 'esperar';
  if (sit.cardEp || sit.nota1 || sit.parceria || sit.bloqueado) return 'descartar';
  return 'criar';
}

/**
 * A pessoa concluiu por qualquer caminho (/agendar, /nota1, /parceria ou o arrendamento, que também passa pelo /parceria): apaga o
 * rascunho e CANCELA o card SAIU 'agendado' dela criado nas últimas 48 h (mesma regra do `cancelarCardsSaiuSemMarcar` do solar: só
 * 'agendado', só 'cancelado', nada de DELETE). Roda ANTES do res.json da rota (a Vercel corta o que roda depois). NUNCA lança: o
 * agendamento não pode quebrar por causa disto. Devolve os ids cancelados.
 */
export async function encerrarSaiuEletroposto(tel: unknown, agora = Date.now()): Promise<number[]> {
  try {
    const alvo = telKeySolar(tel);
    if (!alvo) return [];
    try { await supabase.from('system_state').delete().eq('key', `${PREFIXO_RASCUNHO}${alvo}`); } catch (err) {
      logger.error(LOG, 'apagar o rascunho falhou', String((err as { code?: string } | null)?.code ?? ''));
    }
    const desde = new Date(agora - VALE_ATE_MS).toISOString();
    const { data, error } = await supabaseGerador.from('agendamentos').select('id, cliente_telefone')
      .eq('created_by', ORIGEM_SAIU_EP).eq('status', 'agendado').gte('created_at', desde)
      .ilike('cliente_telefone', `%${alvo.slice(-8)}`).limit(20);
    if (error) throw error;
    const ids = ((data ?? []) as Array<Record<string, unknown>>)
      .filter(c => telKeySolar(c.cliente_telefone) === alvo).map(c => Number(c.id));
    if (!ids.length) return [];
    const { data: feitos, error: erroUp } = await supabaseGerador.from('agendamentos').update({ status: 'cancelado' })
      .in('id', ids).eq('status', 'agendado').eq('created_by', ORIGEM_SAIU_EP).select('id');
    if (erroUp) throw erroUp;
    return ((feitos ?? []) as Array<Record<string, unknown>>).map(c => Number(c.id));
  } catch (err) {
    logger.error(LOG, 'encerrar o saiu sem marcar falhou', String((err as { message?: string } | null)?.message ?? err).replace(/\d{6,}/g, '#').slice(0, 80));
    return [];
  }
}
