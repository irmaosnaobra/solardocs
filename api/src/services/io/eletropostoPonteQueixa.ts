// ─────────────────────────────────────────────────────────────────────────────
// PONTE DO ELETROPOSTO, parte 4: a QUEIXA de falta de atendimento. O aviso ao grupo VENDAS sai PRIMEIRO e só depois, com o grupo aceito,
// a desculpa ao cliente. Aqui moram o `enviarAoGrupo` e o `sendHuman` das retentativas (a desculpa da 1ª vez entra por `enviar`).
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { dentroDoTetoHorarioLinha, respeitaEspacamentoLinha } from '../agents/whatsapp/lineThrottle';
import { sendHuman } from '../agents/zapiClient';
import {
  enviarAoGrupo, paradaDoGrupo, motivoDaParada, cabeAgora, linhaEspacada, chaveGrupo, GRUPO_AGENDAMENTO_IO, GRUPO_ELETROPOSTO,
} from '../solardoc/avisoGrupoSolardoc';
import { GRUPO_ORCAMENTOS_ID } from '../gerador/orcamentoGrupoId';
import {
  EP_PONTE_QUEIXA_PREFIX, EP_PONTE_SENT_PREFIX, STATUS_FINAIS, agoraIso, apagarChave, cardsPorId, dentroDaJanelaFrioResposta, gravarEstado, podeFalarCom,
  soDigitos, tomarClaim, type CardPonte, type Consultor, type EstadoPonte, type Travas,
} from './eletropostoPonteEstado';
import { BOLHA_QUEIXA, avisoGrupoQueixa } from './eletropostoPonteTextos';

const MAX_TENTATIVAS_GRUPO = 3;
/** Aviso ao grupo que não conseguiu sair (travas) em 2 h: desiste, para a desculpa nunca chegar horas depois. */
const GRUPO_PENDENTE_MAX_MS = 2 * 3600_000;
/** A desculpa só vale perto do aviso ao grupo: passadas 2 h dele (ou da queixa), ela não sai mais. */
const DESCULPA_VALE_MS = 2 * 3600_000;
const QUEIXA_REPETE_MS = 12 * 3600_000;
/**
 * Trava de 4xx do grupo, PRÓPRIA da ponte: um erro 4xx do grupo VENDAS nunca grava `quiz_aviso_trava` nem a chave dos avisos de compra
 * da SolarDoc (que ficariam calados por causa da ponte).
 */
export const CHAVE_TRAVA_PONTE = 'ep_ponte_grupo_trava';

/** A resposta atrasada pode sair agora? Janela de frio, teto e espaçamento da linha. Falso: nada é gravado e o próximo tick tenta. */
export async function podeSairComoFrio(agora: Date): Promise<boolean> {
  return dentroDaJanelaFrioResposta(agora) && await dentroDoTetoHorarioLinha({ robo: 'ep_ponte' }) && await respeitaEspacamentoLinha();
}

export type ResultadoQueixa = { resultado: 'tratado' | 'adiado' | 'segue'; acao?: string; bolhas?: string[] };

/** A desculpa ao cliente. Resposta atrasada leva o carimbo `ep_ponte_sent:<id>:queixa:<hora>` (conta no frio da linha); envio que falha o desfaz. */
async function enviarDesculpa(id: number, enviar: (b: string[]) => Promise<void>, atrasada: boolean, agora: Date): Promise<void> {
  const carimbo = `${EP_PONTE_SENT_PREFIX}${id}:queixa:${agora.getTime()}`;
  if (atrasada && !(await tomarClaim(carimbo, { em: agoraIso(agora), id, queixa: true }, agora))) throw new Error('carimbo da desculpa não gravou');
  try {
    await enviar([BOLHA_QUEIXA]);
  } catch (e) {
    if (atrasada) await apagarChave(carimbo, id);
    throw e;
  }
}

/** O id do grupo VENDAS, ou '' (= não envia). Recusa o grupo de agendamento da IO e o do eletroposto, como o aviso de orçamento. */
function grupoVendas(): string {
  const id = (process.env.ZAPI_ORCAMENTO_GRUPO_ID || '').trim() || GRUPO_ORCAMENTOS_ID.trim();
  if (!id) return '';
  const proibidos = [GRUPO_AGENDAMENTO_IO, (process.env.ZAPI_IO_GROUP_ID || '').trim(), GRUPO_ELETROPOSTO, (process.env.IO_GRUPO_ELETROPOSTO_ID || '').trim()]
    .filter(Boolean).map(chaveGrupo);
  if (proibidos.includes(chaveGrupo(id))) {
    logger.error('ep-ponte', 'o id do grupo VENDAS é o do agendamento da IO ou o do eletroposto: recusado, nada será enviado');
    return '';
  }
  return id;
}
/**
 * As três travas do desenho do aviso de orçamento, mais a trava de 4xx PRÓPRIA da ponte. Motivo de NÃO poder avisar agora (null = pode).
 * Barrar não conta como tentativa: o aviso fica pendente para o próximo tick.
 */
async function porQueGrupoNaoAgora(): Promise<string | null> {
  if (!grupoVendas()) return 'sem_grupo';
  const parada = await paradaDoGrupo(CHAVE_TRAVA_PONTE);
  if (parada) { logger.warn('ep-ponte', motivoDaParada(parada)); return parada.tipo === 'trava' ? 'trava_4xx' : parada.tipo === 'pausa' ? 'linha_pausada' : 'duvida'; }
  if (!(await cabeAgora({ avulso: false }))) return 'teto';
  if (!(await linhaEspacada())) return 'espacando';
  return null;
}
/** UMA tentativa do aviso ao grupo, SEM retry interno (5xx e rede são ambíguos: reenviar poderia duplicar). Não mexe em claim nenhum. */
async function enviarGrupoQueixa(card: CardPonte, destino: Consultor): Promise<boolean> {
  const texto = avisoGrupoQueixa(destino, String(card.cliente_nome ?? ''), soDigitos(card.cliente_telefone));
  const r = await enviarAoGrupo(grupoVendas(), texto, [`${EP_PONTE_QUEIXA_PREFIX}${card.id}`], CHAVE_TRAVA_PONTE, 0);
  if (!r.ok) logger.error('ep-ponte', 'aviso da queixa ao grupo falhou', { id: card.id, erro: String((r.erro as Error)?.message ?? r.erro) });
  return r.ok;
}
interface ClaimQueixa {
  em: string; desculpou_em: string | null; grupo_pendente: boolean; grupo_tentativas: number; grupo_enviado_em?: string;
  /** Grupo recusou 3 vezes (ou o aviso envelheceu): a desculpa NUNCA sai, porque diria que o time foi avisado. */
  desistiu?: boolean;
  /** O grupo aceitou, mas a desculpa ao cliente falhou: só ela é retentada. */
  desculpa_pendente?: boolean; desculpa_tentativas?: number;
  /** A desculpa envelheceu, ou o caso já mudou (encerrado, card fechado): nunca sai, porque agora seria fora de hora. */
  desculpa_pulada?: boolean;
  /** A pessoa escreveu há mais de 15 min: a desculpa conta como frio (janela, teto, espaçamento e carimbo). */
  atrasada?: boolean;
}
/** O `updated_at` do claim fica SEMPRE no `em` original: é ele que mede as 12 h. */
async function gravarClaimQueixa(chave: string, v: ClaimQueixa): Promise<void> {
  await supabase.from('system_state').upsert({ key: chave, value: v, updated_at: v.em }, { onConflict: 'key' })
    .then(undefined, (e: unknown) => logger.error('ep-ponte', 'gravar claim da queixa falhou', { chave, erro: String(e) }));
}

/**
 * A QUEIXA de falta de atendimento: aviso ao grupo VENDAS e, SÓ DEPOIS de o grupo aceitar, a desculpa ao cliente ("já avisei o time"),
 * no máximo 1 ciclo a cada 12 h por card. O claim `ep_ponte_queixa:<id>` nasce por INSERT atômico ANTES de qualquer envio.
 * Grupo recusando: o claim fica, a desculpa NÃO sai e os ticks seguintes tentam só o grupo (3 tentativas); passou disso, desiste com
 * `logger.error` e `desistiu: true`. Devolve 'segue' enquanto o grupo não aceitou, para o aviso antigo ao consultor não se perder.
 */
export async function tratarQueixa(
  card: CardPonte, estado: EstadoPonte, agora: Date, enviar: (b: string[]) => Promise<void>, atrasada = false,
): Promise<ResultadoQueixa> {
  const chave = `${EP_PONTE_QUEIXA_PREFIX}${card.id}`;
  // Claim velho (12 h ou mais) abre um ciclo novo; a remoção é condicional ao `updated_at`, para nunca apagar o claim fresco de outro relógio.
  await supabase.from('system_state').delete().eq('key', chave)
    .lt('updated_at', new Date(agora.getTime() - QUEIXA_REPETE_MS).toISOString()).then(undefined, () => {});
  const base: ClaimQueixa = { em: agoraIso(agora), desculpou_em: null, grupo_pendente: false, grupo_tentativas: 0, atrasada };
  if (!(await tomarClaim(chave, base, agora))) return { resultado: 'segue' };   // já tratada nas últimas 12 h

  const barrado = await porQueGrupoNaoAgora().catch(() => 'duvida');
  if (barrado) {
    await gravarClaimQueixa(chave, { ...base, grupo_pendente: true });          // nada saiu, nada contou: os ticks seguintes tentam
    return { resultado: 'segue', acao: 'queixa_grupo_pendente' };
  }
  const v: ClaimQueixa = { ...base, grupo_tentativas: 1 };
  const ok = await enviarGrupoQueixa(card, estado.destino).catch(() => false);
  if (!ok) {
    await gravarClaimQueixa(chave, { ...v, grupo_pendente: true });
    return { resultado: 'segue', acao: 'queixa_grupo_pendente' };
  }
  await gravarEstado(card.id, { ...estado, queixa_em: agoraIso(agora) }).catch(() => {});
  const grupoOk: ClaimQueixa = { ...v, grupo_enviado_em: agoraIso(agora) };
  // Resposta atrasada = frio: fora da janela/teto a desculpa espera (o grupo já foi avisado) e o tick seguinte a manda, sem contar tentativa.
  if (atrasada && !(await podeSairComoFrio(agora))) {
    await gravarClaimQueixa(chave, { ...grupoOk, desculpa_pendente: true, desculpa_tentativas: 0 });
    return { resultado: 'tratado', acao: 'queixa', bolhas: [] };
  }
  try {
    await enviarDesculpa(card.id, enviar, atrasada, agora);
  } catch (e) {
    logger.error('ep-ponte', 'desculpa da queixa falhou (o grupo já foi avisado), só ela será retentada', { id: card.id, erro: String(e) });
    await gravarClaimQueixa(chave, { ...grupoOk, desculpa_pendente: true, desculpa_tentativas: 1 });
    return { resultado: 'tratado', acao: 'queixa', bolhas: [] };
  }
  await gravarClaimQueixa(chave, { ...grupoOk, desculpou_em: agoraIso(agora) });
  return { resultado: 'tratado', acao: 'queixa', bolhas: [BOLHA_QUEIXA] };
}

/**
 * Ticks seguintes: tenta SÓ o que ficou pendente de uma queixa: o aviso ao grupo (3 tentativas; barrar por trava não conta) e, depois
 * que o grupo aceitou, a desculpa ao cliente. Nunca reenvia o que já saiu.
 */
export async function retentarAvisosGrupo(
  estados: Map<number, EstadoPonte>, cardsAtivos: Map<number, CardPonte>, agora: Date, travas: () => Promise<Travas | { erro: string }>,
): Promise<void> {
  const { data, error } = await supabase.from('system_state').select('key, value')
    .like('key', `${EP_PONTE_QUEIXA_PREFIX}%`).limit(1000);
  if (error) return;
  for (const r of (data ?? []) as Array<{ key: string; value: ClaimQueixa }>) {
    const m = /^ep_ponte_queixa:(\d+)$/.exec(String(r.key));
    let v = r.value;
    if (!m || !v || v.desistiu) continue;
    const id = Number(m[1]);
    const grupoPend = v.grupo_pendente && (v.grupo_tentativas ?? 0) < MAX_TENTATIVAS_GRUPO;
    const desculpaPend = !!v.desculpa_pendente && !v.desculpou_em && (v.desculpa_tentativas ?? 0) < MAX_TENTATIVAS_GRUPO;
    if (!grupoPend && !desculpaPend) continue;
    const estado = estados.get(id);
    const card = cardsAtivos.get(id) ?? (await cardsPorId([id]).catch(() => new Map<number, CardPonte>())).get(id);
    if (!estado || !card) continue;

    if (grupoPend) {
      if (agora.getTime() - Date.parse(v.em) > GRUPO_PENDENTE_MAX_MS) {
        v = { ...v, grupo_pendente: false, desistiu: true };
        await gravarClaimQueixa(r.key, v);
        logger.error('ep-ponte', 'o aviso da queixa não chegou ao grupo a tempo: desistiu, a desculpa NÃO foi enviada', { id });
        continue;
      }
      if (await porQueGrupoNaoAgora().catch(() => 'duvida')) continue;          // travas: fica pendente, sem contar tentativa
      const tentativas = (v.grupo_tentativas ?? 0) + 1;
      v = { ...v, grupo_tentativas: tentativas };
      await gravarClaimQueixa(r.key, v);                                          // conta ANTES de tentar
      const ok = await enviarGrupoQueixa(card, estado.destino).catch(() => false);
      if (!ok) {
        if (tentativas >= MAX_TENTATIVAS_GRUPO) {
          await gravarClaimQueixa(r.key, { ...v, grupo_pendente: false, desistiu: true });
          logger.error('ep-ponte', 'o grupo recusou o aviso da queixa nas 3 tentativas: desistiu, a desculpa NÃO foi enviada', { id });
        }
        continue;
      }
      v = { ...v, grupo_pendente: false, grupo_enviado_em: agoraIso(agora), desculpa_pendente: true, desculpa_tentativas: 0 };
      await gravarClaimQueixa(r.key, v);
    }

    // A desculpa não sai fora de hora: caso encerrado, card em status final ou aviso com mais de 2 h => pulada, sem enviar.
    const desdeOAviso = agora.getTime() - Date.parse(v.grupo_enviado_em ?? v.em);
    const motivoPulo = estado.etapa === 'encerrado' ? 'caso_encerrado'
      : card.status && STATUS_FINAIS.has(String(card.status)) ? 'card_em_status_final'
      : !(desdeOAviso <= DESCULPA_VALE_MS) ? 'aviso_com_mais_de_2h' : null;
    if (motivoPulo) {
      await gravarClaimQueixa(r.key, { ...v, desculpa_pendente: false, desculpa_pulada: true });
      logger.info('ep-ponte', 'desculpa da queixa pulada: já não é a hora de mandá-la', { id, motivo: motivoPulo });
      continue;
    }

    // O grupo já aceitou: agora a desculpa é verdadeira. Com as MESMAS travas da resposta (silenciado, pausa humana, Helena, 5040).
    const tel = soDigitos(card.cliente_telefone);
    const t = await travas();
    if ('erro' in t || !tel || !(await podeFalarCom(tel, t))) {
      await gravarClaimQueixa(r.key, { ...v, desculpa_pendente: false, desculpa_tentativas: v.desculpa_tentativas ?? 0 });
      logger.warn('ep-ponte', 'o grupo foi avisado, mas as travas da linha barram a desculpa ao cliente', { id });
      continue;
    }
    if (v.atrasada && !(await podeSairComoFrio(agora))) continue;              // fora da janela/teto do frio: espera, sem contar tentativa
    const tentativasD = (v.desculpa_tentativas ?? 0) + 1;
    try {
      await enviarDesculpa(id, b => sendHuman(tel, b, 'io', { maxBolhas: 1, max: 600 }), !!v.atrasada, agora);
      await gravarClaimQueixa(r.key, { ...v, desculpa_pendente: false, desculpou_em: agoraIso(agora), desculpa_tentativas: tentativasD });
    } catch (e) {
      logger.error('ep-ponte', 'desculpa da queixa falhou de novo', { id, erro: String(e) });
      await gravarClaimQueixa(r.key, { ...v, desculpa_pendente: tentativasD < MAX_TENTATIVAS_GRUPO, desculpa_tentativas: tentativasD });
    }
  }
}
