// ─────────────────────────────────────────────────────────────────────────────
// ROBÔ "PONTE" DO ELETROPOSTO: pergunta se pode passar o contato do consultor e,
// se a pessoa disser sim, passa (ordem do dono, 21/12/2026).
//
// O QUE FAZ
// Para cliente de eletroposto em aberto na agenda do Diego (cards do lote), pergunta
// pela linha IO se pode passar o contato do consultor (Diego ou Thiago, sorteio 80/20
// pelo id). SIM: manda o link wa.me com a mensagem pronta. NÃO: despede, silencia e
// passa o card para `sem_interesse`. Calado: repete a pergunta em outro dia útil, até
// 3 vezes; 24 h depois da 3ª, encerra como `sem_interesse`. Dez minutos depois do
// contato, se a pessoa não escreveu, pergunta UMA vez "Conseguiu falar com ele?".
// Se voltar reclamando que não foi atendida, avisa o grupo VENDAS.
//
// O QUE NÃO FAZ: não muda `vendedor_nome`, não move card, não mexe em horário, não
// grava `lead_resposta_at`, não toca em limite nenhum da linha.
//
// EXCEÇÃO À ORDEM DE 13/10: o card do lote (`ehCardSemAvisoAutomatico`) é mudo por
// construção. Esta é a ÚNICA exceção (ordem do dono, 21/12/2026), só para este tick.
//
// ── Travas ──
//   • Nasce DESLIGADO: só envia com EP_PONTE_LIGADO=1. EP_PONTE_OFF=1 desliga na hora.
//   • Perguntas e repetições PAUSADAS por padrão (ordem do dono, 22/12/2026): só com EP_PONTE_PERGUNTAS=1; sem ela o tick devolve
//     `perguntas_pausadas`. Ligadas: seg a sex, 9h-18h, até EP_PONTE_ATE (AAAA-MM-DD, inclusive; padrão 2026-12-25). Respostas a quem
//     escreve, contato, checagem e queixa seguem: 8h00 às 20h00, qualquer dia, enquanto o fluxo do card está ativo.
//   • Checagem "Conseguiu falar com ele?": segunda a sábado, 9h00 às 20h00, até EP_PONTE_ATE (inclusive), de 10 a 60 min depois do contato,
//     com teto e espaçamento da linha e carimbo `ep_ponte_sent:<id>:check` (conta no frio). A linha recusou: tenta no tick seguinte até os 60 min.
//   • Resposta a quem escreve (sim, não, dúvida, "que bom", queixa): só se a linha pode falar com a pessoa (pausa humana, Helena, 5040,
//     silenciado) e o card ainda está em `agendado`/`nao_atendeu` (na etapa do contato basta `etapa=contato`). Barrado: nada é enviado e o
//     motivo vai para `ep_ponte:<id>`; o fluxo antigo do ramo do lote segue.
//   • Queixa: o aviso ao grupo VENDAS sai PRIMEIRO (sem retry, com as travas do aviso de orçamento e a trava de 4xx PRÓPRIA da ponte) e só
//     depois, com o grupo aceito, a desculpa ao cliente. Grupo recusando 3 vezes: desiste com logger.error e a desculpa nunca sai.
//     A desculpa PENDENTE só sai até 2 h depois do aviso ao grupo, com o caso ainda aberto (etapa != encerrado, card sem status final);
//     fora disso é pulada (`desculpa_pulada: true` no claim), para nunca chegar fora de hora.
//   • A pergunta é frio: passa pelo teto e pelo espaçamento da linha (dentroDoTetoHorarioLinha
//     e respeitaEspacamentoLinha, ambos ANTES do claim) e carimba `ep_ponte_sent:<id>:<n>`,
//     que conta no frio da linha (BOT_SENT_PREFIXES). Recusa do teto/espaçamento/pausa:
//     o claim é desfeito, a tentativa não conta e o próximo tick tenta de novo.
//   • Claim ANTES de enviar (insert do carimbo = vez atômica entre dois ticks).
//
// Estado por card: system_state `ep_ponte:<id>` (sem coluna nova em `agendamentos`).
// Arquivos: este (elegibilidade, sorteio e o tick), eletropostoPonteEstado.ts (chaves, calendário, travas), eletropostoPonteTextos.ts
// (textos travados e classificação), eletropostoPonteRespostas.ts (respostas) e eletropostoPonteQueixa.ts (queixa, aviso ao grupo
// e desculpa). Tudo é reexportado daqui.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { sendFrio } from '../agents/zapiClient';
import { dentroDoTetoHorarioLinha, respeitaEspacamentoLinha } from '../agents/whatsapp/lineThrottle';
import { chaveContato } from '../agents/whatsapp/silenciar';
import { carregarConsultores } from './eletropostoAgenda';
import { ehCardSemAvisoAutomatico } from '../agenda/origemEtiqueta';
import {
  EP_PONTE_SENT_PREFIX, EP_PONTE_CHECK_PREFIX, STATUS_ELEGIVEIS, STATUS_FINAIS, agoraIso, apagarChave, cardsPorId, carregarTravas,
  chaveEstado, COLUNAS_CARD, dataLimite, dentroDaJanelaChecagem, dentroDaJanelaPerguntas, dentroDaJanelaRespostas, entradasDesde,
  gravarEstado, lerEstados, marcarSemInteresse, partesBRT, podeFalarCom, proximoDiaUtil9h, soDigitos, telKey, tomarClaim,
  desligadoNaHora, ligado, perguntasLigadas, barrarCard, lerBarrados, temOutroCardAtivo, type CardPonte, type Consultor, type EstadoPonte, type Travas,
} from './eletropostoPonteEstado';
import { normalizarWa, textoPergunta } from './eletropostoPonteTextos';
import { enviarChecagem } from './eletropostoPonteRespostas';
import { retentarAvisosGrupo } from './eletropostoPonteQueixa';

// Tudo o que os outros arquivos e os testes já importam daqui continua saindo daqui (o código foi dividido em 4 arquivos de até 350 linhas).
export * from './eletropostoPonteEstado';
export * from './eletropostoPonteTextos';
export * from './eletropostoPonteRespostas';
export * from './eletropostoPonteQueixa';

const MAX_TENTATIVAS = 3;
const SEM_RESPOSTA_MS = 10 * 60 * 1000;
const ENCERRA_APOS_MS = 24 * 3600_000;
const CHECAGEM_APOS_MS = 10 * 60 * 1000;
/** Depois disto a checagem "Conseguiu falar com ele?" perde o sentido: desiste. */
const CHECAGEM_ATE_MS = 60 * 60 * 1000;
const JANELA_WHATSAPP_MS = 24 * 3600_000;
const MAX_CANDIDATOS_TESTADOS = 25;

// ── Sorteio ─────────────────────────────────────────────────────────────────
/** 80/20 determinístico pelo id do card: estável, gravado na 1ª pergunta e nunca mais mudado. */
export const sorteioConsultor = (id: number): Consultor => (Math.abs(Math.trunc(id)) % 10 < 8 ? 'Diego' : 'Thiago');

// ── O tick ──────────────────────────────────────────────────────────────────
export interface PreviaPonte { id: number; cliente: string; destino: Consultor; tentativa: number; texto: string; dentroDaJanela: boolean }
export type ResultadoPonte = {
  enviados: number; checagens: number; encerrados: number; motivo?: string; previa?: PreviaPonte[];
  /** Só em dry: quantos entram na fila e como o sorteio 80/20 os divide (sem nome nem telefone). */
  contagem?: { candidatos: number; diego: number; thiago: number; tentativa1: number; repeticoes: number; barrados: number };
};

interface Candidato { card: CardPonte; destino: Consultor; tentativa: number; anterior: EstadoPonte | null }

const quente = (c: CardPonte): number => (c.lead_resposta_at || c.presenca_confirmada_at ? 1 : 0);
export async function runEletropostoPonteTick(opts: { dry?: boolean; agora?: Date } = {}): Promise<ResultadoPonte> {
  const agora = opts.agora ?? new Date();
  const dry = !!opts.dry;
  const r: ResultadoPonte = { enviados: 0, checagens: 0, encerrados: 0 };
  if (desligadoNaHora()) return { ...r, motivo: 'desligado' };
  if (!dry && !ligado()) return { ...r, motivo: 'desligado' };

  let estados: Map<number, EstadoPonte>;
  let cardsAtivos: Map<number, CardPonte>;
  try {
    estados = await lerEstados();
    const idsAtivos = [...estados.entries()].filter(([, e]) => e.etapa !== 'encerrado').map(([id]) => id);
    cardsAtivos = await cardsPorId(idsAtivos);
  } catch (err) {
    logger.error('ep-ponte', 'montar estado falhou', err);
    return { ...r, motivo: 'erro_leitura' };
  }

  // ── Manutenção do que já está em andamento ────────────────────────────────
  const naJanelaPerguntas = dentroDaJanelaPerguntas(agora);
  const naJanelaRespostas = dentroDaJanelaRespostas(agora);
  if (!dry) {
    let checou = false;
    let travas: Travas | { erro: string } | null = null;
    const obterTravas = async (): Promise<Travas | { erro: string }> => (travas = travas ?? await carregarTravas());
    for (const [id, e] of [...estados.entries()]) {
      if (e.etapa === 'encerrado') continue;
      const card = cardsAtivos.get(id);
      const finalizado = !card || (card.status != null && STATUS_FINAIS.has(String(card.status)));
      const saiuDaFila = e.etapa === 'perguntou' && card?.status != null && !STATUS_ELEGIVEIS.includes(String(card.status));
      if (finalizado || saiuDaFila) {
        // Card virou status final (ou o consultor assumiu): para tudo, sem enviar.
        const novo = { ...e, etapa: 'encerrado' as const, motivo: finalizado ? 'card_final' : 'status_mudou' };
        await gravarEstado(id, novo).catch(() => {});
        estados.set(id, novo);
        r.encerrados++;
        continue;
      }
      const tel = card!.cliente_telefone ?? null;

      if (e.etapa === 'perguntou') {
        const desdePergunta = e.perguntou_em;
        // 10 min sem mensagem de entrada: marca "não atendido" e agenda a repetição no próximo dia útil 9h.
        if (!e.naoAtendido && agora.getTime() - Date.parse(desdePergunta) >= SEM_RESPOSTA_MS) {
          const ent = await entradasDesde(tel, desdePergunta);
          if (ent && !ent.length) {
            const novo = { ...e, naoAtendido: true, proxima_em: proximoDiaUtil9h(agora).toISOString() };
            await gravarEstado(id, novo).catch(() => {});
            estados.set(id, novo);
          }
        }
        // Encerramento por silêncio: só dentro da janela ativa de perguntas.
        const atual = estados.get(id)!;
        if (naJanelaPerguntas && atual.tentativas >= MAX_TENTATIVAS
          && agora.getTime() - Date.parse(atual.perguntou_em) >= ENCERRA_APOS_MS) {
          const ent = await entradasDesde(tel, atual.perguntou_em);
          if (ent && !ent.length) {
            const novo = { ...atual, etapa: 'encerrado' as const, motivo: 'sem_resposta' };
            await gravarEstado(id, novo).catch(() => {});
            estados.set(id, novo);
            await marcarSemInteresse(id, 'ponte: sem resposta em 3 tentativas', agora);
            r.encerrados++;
          }
        }
      } else if (e.etapa === 'contato' && !checou && !e.checou_em && e.contato_em) {
        // Checagem pós-contato: UMA vez, de 10 a 60 min depois do contato, se a pessoa não escreveu e a janela de 24 h
        // do WhatsApp está aberta. Passou de 60 min: desiste (marca `checou_em` como PULADA, sem enviar nada).
        const idade = agora.getTime() - Date.parse(e.contato_em);
        if (idade > CHECAGEM_ATE_MS) {
          const novo = { ...e, checou_em: agoraIso(agora), checagem_pulada: true };
          await gravarEstado(id, novo).catch(() => {});
          estados.set(id, novo);
        } else if (idade >= CHECAGEM_APOS_MS && dentroDaJanelaChecagem(agora)) {
          const ent = await entradasDesde(tel, new Date(agora.getTime() - JANELA_WHATSAPP_MS).toISOString());
          const telDigitos = soDigitos(tel);
          if (ent && ent.length && !ent.some(m => m > e.contato_em!) && telDigitos) {
            const t = await obterTravas();
            // As MESMAS travas da pergunta: silenciado, supressão, pausa humana, posse da Helena e das agentes 5040. E, como a pergunta, o
            // teto e o espaçamento da linha ANTES de qualquer claim: recusou, nada foi gravado e o próximo tick tenta (até 60 min do contato).
            if (!('erro' in t) && await podeFalarCom(telDigitos, t)
              && await dentroDoTetoHorarioLinha({ robo: 'ep_ponte' }) && await respeitaEspacamentoLinha()
              && await tomarClaim(`${EP_PONTE_CHECK_PREFIX}${id}`, { em: agoraIso(agora) }, agora)) {
              const carimbo = `${EP_PONTE_SENT_PREFIX}${id}:check`;      // conta no frio da linha, como a pergunta
              const novo = { ...e, checou_em: agoraIso(agora) };
              try {
                if (!(await tomarClaim(carimbo, { em: agoraIso(agora), id, check: true }, agora))) throw new Error('carimbo da checagem não gravou');
                await gravarEstado(id, novo);
                await enviarChecagem(telDigitos);
                estados.set(id, novo);
                r.checagens++;
                checou = true;
              } catch (err) {
                await gravarEstado(id, e).catch(() => {});
                await apagarChave(`${EP_PONTE_CHECK_PREFIX}${id}`, id);
                await apagarChave(carimbo, id);
                logger.error('ep-ponte', 'checagem falhou, tenta no próximo tick', { id, erro: String(err) });
              }
            }
          }
        }
      }
    }
    // Queixas pendentes: o aviso ao grupo (3 tentativas) e, só depois de ele aceitar, a desculpa ao cliente.
    if (naJanelaRespostas) await retentarAvisosGrupo(estados, cardsAtivos, agora, obterTravas).catch(err => logger.error('ep-ponte', 'retentar grupo falhou', err));
  }

  // ── Perguntas e repetições ────────────────────────────────────────────────
  if (!dry && !perguntasLigadas()) return { ...r, motivo: 'perguntas_pausadas' };
  if (!dry && !naJanelaPerguntas) {
    const p = partesBRT(agora);
    return { ...r, motivo: p.ymd > dataLimite() ? 'fora_do_prazo' : 'fora_da_janela' };
  }

  let candidatos: Candidato[];
  try {
    candidatos = await montarCandidatos(estados, cardsAtivos, agora);
  } catch (err) {
    logger.error('ep-ponte', 'montar candidatos falhou', err);
    return { ...r, motivo: 'erro_leitura' };
  }
  if (!candidatos.length) return { ...r, motivo: 'ninguem_pendente' };

  const travasSel = await carregarTravas();
  if ('erro' in travasSel) return { ...r, motivo: travasSel.erro };

  // Consultor sem WhatsApp no cadastro: o card é pulado SEM gastar uma das vagas testadas da rodada.
  const numeros = await carregarConsultores();
  const temNumero = (n: Consultor): boolean => normalizarWa(numeros.get(n)).length >= 12;

  // A fila nunca para: card barrado (pausa humana, Helena, 5040, outro card ativo) fica FORA das rodadas por 6 h e não gasta vaga testada,
  // então cada rodada testa candidatos novos. Em dry nada é gravado.
  const barrados = await lerBarrados(agora);
  const contagem = dry ? {
    candidatos: candidatos.length,
    diego: candidatos.filter(c => c.destino === 'Diego').length,
    thiago: candidatos.filter(c => c.destino === 'Thiago').length,
    tentativa1: candidatos.filter(c => c.tentativa === 1).length,
    repeticoes: candidatos.filter(c => c.tentativa > 1).length,
    barrados: candidatos.filter(c => barrados.has(Number(c.card.id))).length,
  } : undefined;
  let escolhido: Candidato | null = null;
  let testados = 0;
  for (const c of candidatos) {
    if (barrados.has(Number(c.card.id))) continue;
    if (!temNumero(c.destino)) continue;
    if (++testados > MAX_CANDIDATOS_TESTADOS) break;
    const tel = soDigitos(c.card.cliente_telefone);
    if (!(await podeFalarCom(tel, travasSel))) { if (!dry) await barrarCard(Number(c.card.id), 'travas_da_linha', agora); continue; }
    const outro = await temOutroCardAtivo(c.card);                     // em atendimento normal com outro card
    if (outro === 'erro') continue;                                    // leitura falhou: segura sem barrar
    if (outro) { if (!dry) await barrarCard(Number(c.card.id), 'outro_card_ativo', agora); continue; }
    escolhido = c; break;
  }
  if (!escolhido) return { ...r, motivo: 'ninguem_elegivel', ...(contagem ? { contagem } : {}) };

  const texto = textoPergunta(escolhido.destino, escolhido.tentativa, agora);
  if (dry) {
    return {
      ...r, motivo: 'dry', contagem,
      previa: [{
        id: escolhido.card.id, cliente: String(escolhido.card.cliente_nome ?? ''), destino: escolhido.destino,
        tentativa: escolhido.tentativa, texto, dentroDaJanela: naJanelaPerguntas,
      }],
    };
  }

  // Teto e espaçamento da linha, ANTES do claim. Recusou: nada foi gravado, tenta no próximo tick.
  if (!(await dentroDoTetoHorarioLinha({ robo: 'ep_ponte' }))) return { ...r, motivo: 'teto_linha' };
  if (!(await respeitaEspacamentoLinha())) return { ...r, motivo: 'espacamento' };

  const enviado = await enviarPergunta(escolhido, texto, agora);
  if (enviado === 'ok') r.enviados = 1;
  return { ...r, ...(enviado === 'ok' ? {} : { motivo: enviado }) };
}

async function enviarPergunta(c: Candidato, texto: string, agora: Date): Promise<'ok' | 'claim_perdido' | 'recusado' | 'erro_envio'> {
  const id = c.card.id;
  const em = agoraIso(agora);
  const chaveCarimbo = `${EP_PONTE_SENT_PREFIX}${id}:${c.tentativa}`;
  // Vez atômica: dois ticks ao mesmo tempo, só um insert passa.
  const { error: eClaim } = await supabase.from('system_state')
    .insert({ key: chaveCarimbo, value: { em, id, n: c.tentativa }, updated_at: em });
  if (eClaim) return 'claim_perdido';

  const novo: EstadoPonte = {
    destino: c.destino, etapa: 'perguntou', tentativas: c.tentativa, perguntou_em: em,
    iniciou_em: c.anterior?.iniciou_em ?? c.anterior?.perguntou_em ?? em,
  };
  const desfazer = async (): Promise<void> => {
    await apagarChave(chaveCarimbo, id);
    if (c.anterior) await gravarEstado(id, c.anterior).catch(() => {});
    else await apagarChave(chaveEstado(id), id);
  };
  try {
    await gravarEstado(id, novo);
  } catch (err) {
    await apagarChave(chaveCarimbo, id);
    logger.error('ep-ponte', 'gravar claim falhou', err);
    return 'erro_envio';
  }
  try {
    const saiu = await sendFrio(soDigitos(c.card.cliente_telefone), [texto], 'io');
    if (saiu === false) {
      // A trava interna calou (pausa humana): nada saiu. Desfaz, não conta tentativa, sem erro.
      await desfazer();
      return 'recusado';
    }
  } catch (err) {
    await desfazer();
    logger.error('ep-ponte', `pergunta falhou para o card ${id}`, err);
    return 'erro_envio';
  }
  logger.info('ep-ponte', `pergunta ${c.tentativa} enviada (card ${id}, ${c.destino})`);
  return 'ok';
}

/** Repetições devidas primeiro; depois cards novos (mais quentes, e do mais novo ao mais antigo). Um por telefone. */
async function montarCandidatos(
  estados: Map<number, EstadoPonte>, cardsAtivos: Map<number, CardPonte>, agora: Date,
): Promise<Candidato[]> {
  const out: Candidato[] = [];
  const chavesEmFluxo = new Set<string>();
  for (const id of estados.keys()) {
    const k = chaveContato(cardsAtivos.get(id)?.cliente_telefone);
    if (k) chavesEmFluxo.add(k);
  }
  const usadas = new Set<string>();

  // a) repetições devidas
  for (const [id, e] of estados) {
    if (e.etapa !== 'perguntou' || !e.naoAtendido || e.tentativas >= MAX_TENTATIVAS || !e.proxima_em) continue;
    if (Date.parse(e.proxima_em) > agora.getTime()) continue;
    const card = cardsAtivos.get(id);
    if (!card) continue;
    const ent = await entradasDesde(card.cliente_telefone ?? null, e.perguntou_em);
    if (!ent || ent.length) continue;                        // respondeu: quem trata é o tick de respostas
    const k = chaveContato(card.cliente_telefone);
    if (!k || usadas.has(k)) continue;
    usadas.add(k);
    out.push({ card, destino: e.destino, tentativa: e.tentativas + 1, anterior: e });
  }

  // b) cards novos
  const { data, error } = await supabaseGerador.from('agendamentos').select(COLUNAS_CARD)
    .eq('vendedor_nome', 'Diego').in('status', STATUS_ELEGIVEIS).limit(800);
  if (error) throw new Error('ep-ponte: ler agenda falhou — ' + error.message);
  const novos = ((data ?? []) as CardPonte[])
    .filter(c => ehCardSemAvisoAutomatico(c.created_by) && !estados.has(Number(c.id)))
    .sort((a, b) => (quente(b) - quente(a)) || String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  for (const card of novos) {
    const k = chaveContato(card.cliente_telefone);
    if (!k || chavesEmFluxo.has(k) || usadas.has(k)) continue;   // um envio por telefone
    usadas.add(k);
    out.push({ card, destino: sorteioConsultor(Number(card.id)), tentativa: 1, anterior: null });
  }
  return out;
}
