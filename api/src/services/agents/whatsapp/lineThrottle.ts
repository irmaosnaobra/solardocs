// ─────────────────────────────────────────────────────────────────────────────
// Teto anti-ban ÚNICO da linha física IO (34998165040).
//
// A linha IO é COMPARTILHADA por mais de um agente automático:
//   • Bia (recuperação LimpaPro): prefixos `limpapro_recovery:`, `limpapro_cupom_sent:`,
//     `limpapro_fechamento_sent:` e `limpapro_grupo_sent:` (os 4 toques)
//   • Followup do /gerador (energia solar): prefixo `gerador_followup:`
//
// TODOS esses envios saem pelo MESMO número. Se cada agente tivesse seu próprio teto,
// a linha mandaria N×MAX por hora e tomaria ban — derrubando a receita da Bia JUNTO.
// Por isso o orçamento anti-ban é UM SÓ pra linha inteira: esta função conta os envios
// de TODOS os agentes na última hora (via marcadores em system_state) e diz se ainda há
// folga. Os dois serviços (Bia + gerador) chamam ela antes de cada envio.
//
// IMPORTANTE: ao adicionar um novo agente automático nessa linha, ADICIONE o prefixo de
// "envio efetivado" dele em BOT_SENT_PREFIXES — senão ele fura o teto (foi exatamente o
// bug do cupom: o teto só contava `recovery:` e o cupom passava batido).
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../../utils/supabase';
import { solardocViaIo } from '../zapiClient';
import { logger } from '../../../utils/logger';
import { ehFeriadoBR } from '../../../utils/feriadosBR';
import { diaBRT, diaDaSemanaBRT, horaBRT } from '../../agentes5040/relogio';
import { metaDoRobo } from '../../chefe/classes';
import { maxPorDia } from './tetoDiaAmpliado';

// Cap de segurança por hora na linha física (anti-ban). Compartilhado por todos os bots.
//
// [07/08] Baixado de 12 → 6 e passou a ser env-tunável (LINHA_MAX_HORA), junto com um
// TETO DIÁRIO novo (LINHA_MAX_DIA). O teto horário sozinho autorizava 12×24 = 288
// contatos frios num dia — número que nenhuma linha de empresa sustenta. Motivo do
// corte: a linha caiu/bloqueou 3× em 7 dias e o telefone é o da empresa.
// Lidos a cada chamada de propósito (mesma razão de prefixosDaLinha): instância quente
// não recarrega módulo, e afrouxar o teto sem redeploy é o que salva um dia ruim.
export const maxPorHora = (): number => Number(process.env.LINHA_MAX_HORA || 6);
export { maxPorDia }; // 40/dia, 60 até 25/12/2026 (data no código): ver tetoDiaAmpliado.ts

// RESERVA PRO TRANSACIONAL. O teto do DIA não pode calar uma confirmação de agenda ou
// um boas-vindas de quem acabou de preencher ficha: quem pediu está esperando, e o custo de não
// responder é maior que o risco de ban (decisão de 04/08, no comentário dos prefixos). Frio gasta o
// teto menos 10 (30 dos 40; 50 dos 60 até 25/12); os 10 últimos ficam pra quem levantou a mão. O teto POR HORA vale igual pros dois.
const RESERVA_TRANSACIONAL = () => Number(process.env.LINHA_RESERVA_TRANSACIONAL || 10);

// Compat: código antigo (painel) importava a constante. Vale o teto base da hora.
export const MAX_POR_HORA = maxPorHora();

// ─── AQUECIMENTO PÓS-RECONEXÃO ───────────────────────────────────────────────
// Linha que acabou de voltar (QR novo / reconexão) é a mais frágil que existe: o
// WhatsApp trata volume alto logo após reconectar como sinal forte de automação.
// Defina LINHA_RECONECTADA_EM=YYYY-MM-DD no dia em que reconectar; por 72h os tetos
// sobem em rampa em vez de já valerem cheios. Passados 3 dias a rampa some sozinha
// (não precisa lembrar de tirar a env).
/** Dia da rampa de reconexão (1, 2 ou 3), ou null com a linha aquecida. A tabela dos tetos mora logo abaixo. */
function diaDaRampa(t0: number | null, now: Date): 1 | 2 | 3 | null {
  if (t0 === null || !Number.isFinite(t0)) return null;
  const dias = (now.getTime() - t0) / (24 * 60 * 60 * 1000);
  if (dias < 1) return 1;                       // inclui env no futuro: trata como dia 0
  if (dias < 2) return 2;
  if (dias < 3) return 3;
  return null;                                  // aquecida: tetos cheios
}

const DEGRAUS_DA_RAMPA = { 1: { hora: 2, dia: 10 }, 2: { hora: 3, dia: 20 }, 3: { hora: 4, dia: 30 } } as const;

function rampaDesde(t0: number | null, now: Date): { hora: number; dia: number } | null {
  const d = diaDaRampa(t0, now);
  return d === null ? null : { ...DEGRAUS_DA_RAMPA[d] };
}

function envReconexao(): number | null {
  const raw = process.env.LINHA_RECONECTADA_EM?.trim();
  if (!raw) return null;
  const t = Date.parse(raw.length <= 10 ? `${raw}T00:00:00-03:00` : raw);
  return Number.isFinite(t) ? t : null;
}

/**
 * Momento da última reconexão da linha, do jeito AUTOMÁTICO: o `zapiHealthMonitor`
 * carimba `reconectadoEm` toda vez que a IO volta de uma queda. É o que faz a rampa
 * se armar sozinha — a linha cai de dias em dias, e depender de alguém setar uma env
 * à mão a cada queda é depender do esquecimento.
 *
 * Vale o marcador MAIS RECENTE entre o do monitor e a env manual (a env continua
 * servindo pra forçar aquecimento em situação que o monitor não viu, tipo QR novo).
 * Fail-open: erro de leitura → sem rampa (os tetos normais já protegem).
 */
async function inicioDoAquecimento(): Promise<number | null> {
  const env = envReconexao();
  try {
    const { data } = await supabase
      .from('system_state').select('value').eq('key', 'zapi_io_health').maybeSingle();
    const raw = (data?.value as { reconectadoEm?: string | null } | null)?.reconectadoEm;
    const auto = raw ? Date.parse(raw) : NaN;
    if (Number.isFinite(auto)) return env === null ? auto : Math.max(auto, env);
  } catch { /* fail-open */ }
  return env;
}

/** Tetos que valem AGORA, com o aquecimento armado pelo monitor (ou pela env). */
export async function tetosVigentesLinha(now: Date = new Date()): Promise<{ hora: number; dia: number }> {
  const r = rampaDesde(await inicioDoAquecimento(), now);
  return r
    ? { hora: Math.min(maxPorHora(), r.hora), dia: Math.min(maxPorDia(), r.dia) }
    : { hora: maxPorHora(), dia: maxPorDia() };
}

/**
 * A rampa de reconexão que vale AGORA (`{ hora, dia }`), ou `null` com a linha
 * aquecida.
 *
 * Existe por causa do `piso*` (07/10/2026). O piso eleva o teto e, junto, apaga
 * a rampa: `max(2, 16)` dá 16, e no dia em que a linha volta a remarcação do NÃO
 * ATENDEU podia mandar 40 "você não conseguiu entrar" para as fichas acumuladas
 * durante a queda. Quem tem fila própria pra drenar lê a rampa daqui e anda no
 * ritmo dela, contando os PRÓPRIOS envios, sem copiar a tabela 2/10, 3/20, 4/30.
 */
export async function rampaReconexaoVigente(now: Date = new Date()): Promise<{ hora: number; dia: number } | null> {
  return rampaDesde(await inicioDoAquecimento(), now);
}

/**
 * Em que dia da rampa de reconexão a linha está AGORA (1, 2 ou 3), ou `null` com a linha aquecida. Quem só quer
 * saber "é o 1º dia?" compara com 1, sem depender da tabela de tetos acima (o status em vídeo faz assim).
 */
export async function diaDaRampaReconexao(now: Date = new Date()): Promise<1 | 2 | 3 | null> {
  return diaDaRampa(await inicioDoAquecimento(), now);
}

/** Versão só-env (sem I/O). Usada onde não dá pra esperar leitura de banco. */
export function tetosVigentes(now: Date = new Date()): { hora: number; dia: number } {
  const r = rampaDesde(envReconexao(), now);
  return r
    ? { hora: Math.min(maxPorHora(), r.hora), dia: Math.min(maxPorDia(), r.dia) }
    : { hora: maxPorHora(), dia: maxPorDia() };
}

// Prefixos de "envio efetivado" (1 chave = 1 mensagem que SAIU). NÃO inclui os `_pending`
// (esses são fila, não envio). O `:` literal no fim casa só o sufixo de enviado:
//   limpapro_recovery:<email>        → opener da Bia enviado
//   limpapro_cupom_sent:<email>      → cupom da Bia enviado
//   limpapro_fechamento_sent:<email> → 3º toque (fechamento) da Bia enviado
//   limpapro_grupo_sent:<email>      → 4º toque (grupo pago) da Bia enviado
//   gerador_followup:<chave>         → toque do followup solar enviado
// (os `_pending` usam `_` no lugar do `:`, então não casam estes LIKE — provado no banco).
const BOT_SENT_PREFIXES = [
  'limpapro_recovery:',
  'limpapro_cupom_sent:',
  'limpapro_fechamento_sent:',
  'limpapro_grupo_sent:',
  'gerador_followup:',
  'ep_repescagem_sent:',     // repescagem do eletroposto (quem ficou sem resposta no apagão)
  'ep_convite_sent:',        // convite do grupo garantido (nota 1 que a LP não conseguiu convidar)
  // [04/08] Os dois agentes de ficha estavam FORA do teto por decisão ("é
  // transacional, quem preencheu está esperando") — e foi essa decisão que
  // bloqueou a linha pela 2ª vez. Às 08h BRT de 04/08 a fila de atraso do
  // eletroposto soltou 8 pessoas na mesma hora, 37 mensagens, num teto de 12.
  // Transacional continua saindo na hora; o que passa a ser contado (e barrado)
  // é a DRENAGEM de fila, que é o que vira rajada.
  'ep_agenda_sent:',         // agente de agendamento do eletroposto
  'ep_remarcar_sent:',       // conversa de remarcação do eletroposto (oferta + confirmação)
  'solar_boasvindas_sent:',  // boas-vindas do cadastro de solar
  // [07/08] Estavam FORA do orçamento e gastavam a linha sem aparecer na conta
  // (documentado na queda de 04–06/ago). Cada um tinha janela própria, então não
  // fazia rajada sozinho — mas somado ao resto subcontava o dia inteiro.
  'semente:',                // semente solar (toques da lista fria de solar)
  'ep_grupo_frio:',          // convite de grupo pros frios do eletroposto
  // [01/09] Retomada do 1x1 do SolarDoc: a Carla voltando em quem ficou sem
  // desfecho. Entra na conta desde o primeiro dia, e não depois de uma queda,
  // que é como quase todos os de cima entraram nesta lista.
  'carla_retomada:',
  // [09/09] Convite ao investidor: fala com quem tem capital e ja viu um ponto,
  // oferecendo horario. E' drenagem de fila, entao entra na conta desde o
  // primeiro dia. O prefixo e 'convinv' porque 'ep_convite_sent:' logo acima ja
  // pertence a outro robo.
  'ep_convinv_sent:',
  // [11/09] Os dois toques do dia da Giovanna (bom dia das 7h e "oi" 5 min antes),
  // da ação que pôs 180 fichas de solar na agenda dela. Uma bolha por toque e
  // volume limitado pela agenda, mas o bom dia sai em LEVA — 15 pessoas na mesma
  // faixa de 15 minutos é a forma exata da rajada de 04/08. Entra na conta desde
  // o primeiro dia, não depois da queda.
  'solar_giovanna_sent:',
  // [17/09] Menu de Avisos: a pauta que a equipe manda pra base de parceria do
  // eletroposto (arrendamento, investidores, parceiros). Entra na conta desde o
  // primeiro dia, e não depois de uma queda, que é como quase todos os de cima
  // entraram nesta lista. Vale mais pelo ESPAÇAMENTO que pelo teto: é isto que
  // impede um "bom dia" da Giovanna de sair 10 segundos depois de um aviso.
  'aviso_sent:',
  // [22/09] Régua do SIM: as duas cobranças e o aviso de liberação de quem marcou
  // reunião de eletroposto e não confirmou (eletropostoCobraSim). É tráfego de
  // agenda, então entra também em PREFIXOS_AGENDA logo abaixo: a conta do frio
  // não pode somá-lo, senão um dia de agenda cheia cala os follow-ups da casa.
  'ep_cobra_sim:',
  // [23/09] Oferta de horário que é CAMPANHA (chamada de volta de quem perdeu o
  // horário e de quem não compareceu). Fica de fora de PREFIXOS_AGENDA de
  // propósito: ela tem que pesar no orçamento FRIO. Carimbando como agenda, ela
  // passava pelo gate sem ser contada por ele, e foi assim que a linha chegou a
  // 82 mensagens em 2 horas na manhã de 23/09 — perto das 37 numa hora que a
  // bloquearam em agosto.
  'ep_oferta_fria:',
  // [10/10] Abertura da Helena, a agente de investidores do eletroposto
  // (investidorAgente.ts): `inv_agente_sent:<chave>:t1`, um carimbo por toque e
  // por telefone. É primeiro contato frio, então pesa no orçamento FRIO e no
  // espaçamento desde o primeiro dia, e fica FORA de PREFIXOS_AGENDA de
  // propósito. O teto do dia dela é próprio e mora no arquivo dela; aqui ela só
  // é contada, para os outros robôs frios enxergarem a linha ocupada.
  'inv_agente_sent:',
  // [12/11/2026] Resposta da Helena a quem escreveu e ficou mais de 15 min sem resposta (investidorAgente.ts): vira FRIO,
  // 1 bolha de até 900 caracteres por sendFrio, e entra no teto do frio (30 em 24 h, 10 a 15 min de espaço). Prefixo PRÓPRIO,
  // nunca `inv_agente_sent:`: aquele a Helena conta como toque (retomada, teto dela) e este comeria a cota dela.
  'inv_agente_frio:',
  // [14/10] Status em vídeo da 5040 (Automação como centro das redes, statusIo.ts):
  // `status_io_sent:<dia>:<n>`. Conta como 1 frio da linha e fica FORA de PREFIXOS_AGENDA.
  // O teto próprio (3 por dia) e as 2 h entre status moram no arquivo dele.
  'status_io_sent:',
  // [21/10] A bolha fixa de agenda da Duda (agendaEnvio.ts): `ag5040_agenda_sent:<card>:<tipo>`. Conta na linha e no
  // espaçamento, e também está em PREFIXOS_AGENDA (agenda: o frio não a soma). O `ag5040_sent:` das respostas
  // das agentes continua FORA desta lista, de propósito.
  'ag5040_agenda_sent:',
  // [21/10] A retomada fria da Base das agentes (baseEnvio.ts): `ag5040_retomada:<hmac>:<n>`, um carimbo por
  // mensagem (no máximo 2 por pessoa). É um toque que a pessoa não pediu, então pesa no orçamento FRIO e no
  // espaçamento desde o primeiro dia, e fica FORA de PREFIXOS_AGENDA de propósito. O `ag5040_sent:` das respostas
  // continua fora desta lista.
  'ag5040_retomada:',
  // [24/10] A Carla recuperando quem deixou o WhatsApp no quiz do SolarDoc (solardoc/recuperacaoCarla.ts): `quiz_rec_sent:<hmac do telefone>`,
  // um carimbo por pessoa, para sempre (claim por insert). Toque que a pessoa não pediu: pesa no orçamento FRIO e no espaçamento desde o
  // primeiro dia, e fica FORA de PREFIXOS_AGENDA de propósito.
  'quiz_rec_sent:',
  // [03/11] A recuperação de checkout abandonado (followupService.recoverAbandonedCheckouts, recuperacaoCheckoutPortao.ts): `rec_checkout_sent:<id>:<toque>`,
  // um carimbo por toque de WhatsApp (claim por insert, gravado ANTES de enviar). Toque que a pessoa não pediu: pesa no orçamento FRIO e no
  // espaçamento, e fica FORA de PREFIXOS_AGENDA de propósito.
  'rec_checkout_sent:',
  // [03/11] A Carla retomando quem tem conta e não paga (solardoc/retomadaUsuarios.ts): `usu_rec_sent:<hmac>`, um por pessoa para sempre
  // (claim por insert). Frio desde o 1º dia, fora de PREFIXOS_AGENDA. As marcas `usu_rec_fora:` e as vezes `usu_rec_vez:` NÃO entram.
  'usu_rec_sent:',
  // [04/11] Lembrete de renovação do Pix (pixVipReminderService): `pix_vip_sent:<userId>:<vencimento>`, um por ciclo. Frio, fora de PREFIXOS_AGENDA.
  'pix_vip_sent:',
  // [04/11] Dunning D1 a D4 (dunningService): `dunning_sent:<userId>:<dia>`. Frio, fora de PREFIXOS_AGENDA.
  'dunning_sent:',
  // [04/11] A Carla do quiz SolarDoc, segunda perna (recuperacaoCarla*): `quiz_rec_sent2:`. Frio, fora de PREFIXOS_AGENDA. Não casa com `quiz_rec_sent:`.
  'quiz_rec_sent2:',
  // [16/11] A recuperação pesada do quiz e do Pix (recuperacaoPesada.ts), o 3º e último toque: `quiz_rec_sent3:`. Frio, fora de PREFIXOS_AGENDA.
  // Sem ele aqui o teto não enxergaria o toque (o caso de 02/10). Não casa com `quiz_rec_sent:` nem com `quiz_rec_sent2:`.
  'quiz_rec_sent3:',
  // [04/11] Pós-venda da SolarDoc (pedido do dono: quem compra tem que se cadastrar e usar). Quatro carimbos, um por insert ANTES do envio:
  //   `boasvindas_pix_sent:<contrato>` = boas-vindas do Pix automático na adesão (evento P0, asaasWebhookService). Também em PREFIXOS_AGENDA.
  //   `ativ_senha_sent:<userId>`       = "pagou e não criou a senha" (ativacaoPosVenda, transacional P3, 7h às 21h). Também em PREFIXOS_AGENDA:
  //                                      transacional conta a linha inteira e o frio não o soma, como o `solar_boasvindas_sent:`.
  //   `ativ_proposta_sent:<userId>`    = "criou a senha e não fez a 1ª proposta" (ativacaoPosVenda, frio P5). FRIO, fora de PREFIXOS_AGENDA.
  //   `depo_sent:<userId>`             = pedido de depoimento (services/pesquisa). FRIO, fora de PREFIXOS_AGENDA.
  'boasvindas_pix_sent:',
  'ativ_senha_sent:',
  'ativ_proposta_sent:',
  'depo_sent:',
  'link_senha_sent:',
  // [05/11] Jornada da obra solar, fase 3: `jornada_lib_sent:<card>` = a liberação com o Book (jornadaLiberacao, transacional P3).
  // Também em PREFIXOS_AGENDA. `jornada_pos_sent:<card>:<aniv|usina>:<ano>` = os aniversários (jornadaAniversario, frio P5), FORA de PREFIXOS_AGENDA.
  'jornada_lib_sent:',
  'jornada_pos_sent:',
  // [09/11] Recepção de usuários novos da SolarDoc (solardoc/recepcaoNovoUsuario.ts, robô solardoc_novo_usuario, frio P5): `recep_sent:<userId>:r1|r2|r3`,
  // um carimbo por toque (claim por insert ANTES do envio). Toque que a pessoa não pediu: pesa no orçamento FRIO e no espaçamento desde o 1º dia, e fica
  // FORA de PREFIXOS_AGENDA. `recep_pulo:` (toque pulado, nada saiu), `recep_email:` (e-mail, não passa pela linha) e `recep_sonda_*` NÃO entram.
  // A sonda grava `recep_sent:sonda:<ts>` (sem telefone) e apaga na hora.
  'recep_sent:',
  // [16/12/2026] A Duda acompanhando os cards solares parados (io/solarCadenciaParados.ts, robô solar_cadencia, frio P5): `solar_cadencia_sent:<telefone>:<n>`,
  // um carimbo por toque (claim por insert ANTES do envio). Toque que a pessoa não pediu: pesa no orçamento FRIO e no espaçamento desde o 1º dia, e fica FORA de
  // PREFIXOS_AGENDA. A cota própria dela (10 por dia) mora no arquivo dela; aqui ela só é contada para os outros robôs enxergarem a linha ocupada.
  'solar_cadencia_sent:',
  // [21/12] A ponte do eletroposto (eletropostoPonteConsultor.ts): `ep_ponte_sent:<card>:<n>`, um carimbo por pergunta enviada (claim por
  // insert, ANTES do envio). Toque que a pessoa não pediu: pesa no orçamento FRIO e no espaçamento desde o 1º dia, FORA de PREFIXOS_AGENDA.
  // Só aperta a conta. Carimbam também, com `ep_ponte_sent:<card>:<tipo>`, a checagem pós-contato ("Conseguiu falar com ele?") e a resposta ATRASADA
  // (a pessoa escreveu há mais de 15 min: contato, despedida, dúvida, "que bom" e a desculpa da queixa); a resposta em até 15 min não carimba.
  'ep_ponte_sent:',
] as const;

// Desvio da linha B2B ligado (ZAPI_SOLARDOC_VIA_IO=1)? Então Giovanna, curso de
// R$19 e cobrança de Pix estão saindo POR AQUI e entram no MESMO orçamento —
// senão a linha manda 12/h desta lista + 4/h da Carla e leva ban de novo. Os três
// carimbam `carla_sent:<user>` (carlaThrottle.marcarEnvioCarla), então uma chave só
// cobre os três. Lido a cada chamada de propósito: a env var muda sem redeploy do
// módulo em memória.
export function prefixosDaLinha(): string[] {
  return solardocViaIo() ? [...BOT_SENT_PREFIXES, 'carla_sent:'] : [...BOT_SENT_PREFIXES];
}

// ─── AGENDA × FRIO: dois tráfegos, duas contas ───────────────────────────────
// Estes quatro são envios que a pessoa ESTÁ ESPERANDO: confirmou reunião,
// preencheu ficha, tem compromisso hoje. Eles já passam por cima do teto com
// `transacional: true` e `piso*` — decisão antiga, e certa: quem levantou a mão
// não pode ficar sem resposta por causa de orçamento de robô.
//
// O QUE ESTAVA ERRADO (medido em 17/09/2026, `system_state`, 14 dias):
//
//   dia     total  agenda  frio
//   17/09    116     115     1
//   16/09    122     122     0
//   15/09     89      89     0
//   14/09     83      83     0
//   13/09     32      11    21
//   12/09     30      10    20
//
// A correlação é perfeita: TODO dia em que a agenda passou de ~30 envios, os
// robôs de follow-up mandaram ZERO. Eles não estavam quebrados — estavam sem
// orçamento, porque o contador do teto frio somava também os envios da agenda.
// Nos quatro últimos dias (83 a 122 envios/dia de agenda) nenhum follow-up saiu:
// nem a retomada da Carla, nem a Bia, nem a semente, nem a repescagem.
//
// Então a conta do FRIO passa a contar só o frio. A da transacional continua
// contando a linha inteira, que é o que ela sempre fez. O que impede rajada
// continua sendo o ESPAÇAMENTO lá embaixo, que segue olhando TODO envio da
// linha, agenda inclusive — um follow-up nunca sai colado num lembrete.
export const PREFIXOS_AGENDA = [
  'ep_agenda_sent:',        // agendamento do eletroposto
  'ep_remarcar_sent:',      // remarcação do eletroposto
  'solar_boasvindas_sent:', // ficha de solar recém-preenchida
  'solar_giovanna_sent:',   // os dois toques do dia da reunião
  'ep_cobra_sim:',          // régua do SIM: cobrança e aviso de horário liberado
  'ag5040_agenda_sent:',    // a bolha fixa de agenda da Duda (agendaEnvio.ts); NUNCA ag5040_sent:, que fica fora da lista
  'boasvindas_pix_sent:',   // boas-vindas do Pix automático na adesão (asaasWebhookService); evento P0, a pessoa acabou de pagar
  'ativ_senha_sent:',       // "pagou e ainda não criou a senha" (ativacaoPosVenda); transacional P3. NUNCA ativ_proposta_sent: nem depo_sent:, que são frios
  'jornada_lib_sent:',      // a liberação da obra com o Book (jornadaLiberacao); transacional P3. NUNCA jornada_pos_sent:, que é frio
  'link_senha_sent:',       // link de senha pelo WhatsApp (linkDeSenha, resposta a pedido da pessoa); evento P0. NUNCA link_senha_conta:, que é só o teto por conta
] as const;

// ─── TERCEIRO BALDE: as respostas das agentes da 5040 (21/10/2026) ───────────
// `ag5040_sent:` (a resposta ao vivo da Duda, Helena e Carla) e `ficha_lead:` (a ficha ao consultor) saem pela
// mesma linha, mas ficam FORA de BOT_SENT_PREFIXES de propósito: o teto próprio delas (20/1 h e 120/24 h, vivoEnvio)
// não pode ser segurado pelo teto do frio, e o frio não pode ficar sem orçamento por causa de resposta a quem
// escreveu (a lição de 14 a 17/09, acima). Elas entram em UM lugar desta conta:
//   o ESPAÇAMENTO da linha (respeitaEspacamentoLinha), com janela CURTA de 2 min (a resposta ao vivo não pode ser seguida,
//   colada, por um frio), enquanto o resto da linha segue com 10 a 15 min.
// Não entram no teto do frio (hora nem 24 h) nem em NENHUMA conta do transacional (hora ou dia): robô de agenda e boas-vindas
// não podem ser segurados por resposta das agentes ("agenda nunca bloqueia"). Elas contam no 20/1 h e 120/24 h das agentes
// e nos 60/450 de emergência, que moram no vivoEnvio.
// `solardoc_aviso_sent:` (24/10/2026): o aviso ao grupo de vendas do SolarDoc (avisoGrupoSolardoc.ts), avulso ou em
// cartão, cada envio físico. É a segunda parte do mesmo balde: entra no espaçamento da linha e na conta de "abaixo de
// 40 na hora" do próprio módulo, e fica fora do teto do frio e do transacional.
// 24/10/2026: os avisos do quiz solar à equipe (solarQuizAviso.ts) deixam `solar_quiz_env:` aqui, como a ficha ao consultor.
// 05/11/2026: os avisos da Jornada à equipe (jornadaAvisoEquipe.ts) deixam `jornada_env:` aqui, como os do quiz.
// 12/11/2026: as respostas da Helena (agente do eletroposto) deixam `inv_agente_env:` aqui, uma chave por bolha enviada (parecer
// do chefe anti-ban): entram nos 2 min que o frio espera depois de uma resposta e no teto de emergência (60/h e 450/24 h).
// NUNCA `inv_agente_sent:`, que é o carimbo do FRIO (abertura e retomada) e já está em BOT_SENT_PREFIXES.
// 19/11/2026: os avisos da lista de interesse do Instagram a Thiago, Diego e Nilce (io/listaIgAviso.ts) deixam `io_lista_env:` aqui,
// uma chave por mensagem, gravada por INSERT antes do envio (o aviso imediato da Nilce sai pelo solarQuizAviso, com `solar_quiz_env:`).
// 23/11/2026: o resumo semanal do solar por vendedor (io/solarRelatorioSemanal.ts) deixa `solar_relatorio_semanal:<sexta>:<pessoa>` aqui, uma chave por
// mensagem, gravada por INSERT antes do envio (sexta das 16h às 17h59 de Brasília, 1 envio por rodada do /process-messages, 4 pessoas).
export const PREFIXOS_RESPOSTA_AGENTES = ['ag5040_sent:', 'ficha_lead:', 'solardoc_aviso_sent:', 'solar_quiz_env:', 'jornada_env:', 'inv_agente_env:', 'io_lista_env:', 'solar_relatorio_semanal:'] as const;

/** Janela do espaçamento contra o balde das respostas das agentes (env só para afrouxar/apertar sem deploy). */
const espacamentoRespostaMs = (): number => Number(process.env.ESPACAMENTO_RESPOSTA_MS || 2 * 60 * 1000);

/** prefixosDaLinha() mais o balde das respostas das agentes (a lista completa do que sai pela linha). */
export function prefixosTotalDaLinha(): string[] {
  return [...new Set([...prefixosDaLinha(), ...PREFIXOS_RESPOSTA_AGENTES])];
}

/** Só os prefixos de envio FRIO (o que não é agenda nem transacional). */
function prefixosFrios(): string[] {
  return prefixosDaLinha().filter(p => !(PREFIXOS_AGENDA as readonly string[]).includes(p));
}

/**
 * Há folga no teto anti-ban da linha? `true` = pode enviar.
 *
 * Quem chama SEM `transacional` é envio frio (follow-up, retomada, semente): a
 * conta dele é só do frio, 6/h e 30/dia (50/dia até 25/12/2026), porque senão um dia cheio de agenda
 * cala todos os follow-ups da casa — foi o que aconteceu de 14 a 17/09/2026
 * (tabela em PREFIXOS_AGENDA).
 *
 * Quem chama com `transacional: true` é envio que a pessoa está esperando: a
 * conta dele continua sendo a LINHA INTEIRA, agenda inclusive, porque é ele
 * quem pode passar por cima com `piso*` e precisa enxergar o todo pra decidir.
 */
export async function dentroDoTetoHorarioLinha(
  opts: { transacional?: boolean; pisoHora?: number; pisoDia?: number; robo?: string } = {},
): Promise<boolean> {
  const tetos = await tetosVigentesLinha();
  // Frio não encosta na reserva; transacional usa o dia inteiro.
  const tetoDiaBase = opts.transacional
    ? tetos.dia
    : Math.max(1, tetos.dia - Math.min(RESERVA_TRANSACIONAL(), tetos.dia - 1));
  // PISO PARA TOQUE DO DIA DA REUNIÃO (30/08/2026). Um aviso de reunião que
  // acontece HOJE não pode ficar preso atrás do orçamento gasto ontem: numa
  // agenda concentrada (36 reuniões numa segunda) as 24h anteriores já chegam
  // cheias, e o "bom dia" morria antes do primeiro envio. Quem passa piso aqui é
  // só quem tem volume LIMITADO PELA AGENDA — não dá pra explodir além do número
  // de reuniões do dia. O teto por HORA continua sendo o freio de rajada, que é o
  // que derrubou a linha em agosto; o piso o eleva, não o remove.
  const tetoHora = Math.max(tetos.hora, opts.pisoHora ?? 0);
  const tetoDia = Math.max(tetoDiaBase, opts.pisoDia ?? 0);
  // Frio conta só frio; transacional conta a linha inteira (ver PREFIXOS_AGENDA). O balde das respostas das agentes
  // (PREFIXOS_RESPOSTA_AGENTES) não entra em nenhuma das duas, na hora nem no dia.
  const prefixosDia = opts.transacional ? prefixosDaLinha() : prefixosFrios();
  const prefixosHora = prefixosDia;
  const filtroDe = (ps: string[]): string => ps.map(p => `key.like.${p}%`).join(',');

  const contar = async (janelaMs: number, teto: number, prefixos: string[]): Promise<number> => {
    const desde = new Date(Date.now() - janelaMs).toISOString();
    const { data } = await supabase
      .from('system_state').select('key')
      .or(filtroDe(prefixos))
      .gte('updated_at', desde)
      .limit(teto + 1);
    return data?.length ?? 0;
  };

  if (await contar(60 * 60 * 1000, tetoHora, prefixosHora) >= tetoHora) return false;
  // Teto do DIA (24h corridas). Sem ele, 6/h autorizava 144 contatos frios num dia.
  const n24 = await contar(24 * 60 * 60 * 1000, tetoDia, prefixosDia);
  if (n24 >= tetoDia) return false;
  // B4c (sombra): só o frio que se identifica (`robo`) consulta a vaga da Base. Sem `robo`, nada além do que sempre houve.
  if (opts.robo && !opts.transacional && await vagaDaBaseSegura(opts.robo, tetoDia, n24)) return false;
  // Vaga guardada da recuperação do quiz (P4), parecer do chefe de 16/11/2026: o frio P5 cede enquanto ela tem fila fresca.
  if (opts.robo && !opts.transacional && await vagaDaRecuperacaoSegura(opts.robo, tetoDia)) return false;
  return true;
}

/**
 * As vagas do ENVIO FRIO agora (só leitura, para a sonda do robô do quiz): teto e usadas na última hora e nas últimas 24 h, com a mesma conta
 * de dentroDoTetoHorarioLinha (frio = prefixos da linha menos os de agenda; o teto do dia já desconta a reserva do transacional).
 */
export async function vagasDoFrioLinha(now: Date = new Date()): Promise<{ hora: { teto: number; usadas: number }; dia: { teto: number; usadas: number } }> {
  const tetos = await tetosVigentesLinha(now);
  const tetoDia = Math.max(1, tetos.dia - Math.min(RESERVA_TRANSACIONAL(), tetos.dia - 1));
  const filtro = prefixosFrios().map(p => `key.like.${p}%`).join(',');
  const contar = async (janelaMs: number, limite: number): Promise<number> => {
    const { data } = await supabase.from('system_state').select('key').or(filtro)
      .gte('updated_at', new Date(now.getTime() - janelaMs).toISOString()).limit(limite + 1);
    return data?.length ?? 0;
  };
  return {
    hora: { teto: tetos.hora, usadas: await contar(60 * 60 * 1000, tetos.hora) },
    dia: { teto: tetoDia, usadas: await contar(24 * 60 * 60 * 1000, tetoDia) },
  };
}

/**
 * Carimbos da LINHA INTEIRA (prefixosDaLinha: frio e agenda, nunca ag5040_sent:) na última hora, no máximo `limite`.
 * É a conta que a confirmação de ficha da agenda usa (io/eletropostoAgenda.ts, o `continue` da ficha atrasada). Diferente do contar() do
 * teto, erro LANÇA: quem chama trata como "não envia". Só leitura. (03/11/2026, parecer do chefe-antiban: a retomada cede à agenda.)
 */
export async function carimbosDaLinhaNaHora(now: Date = new Date(), limite = 5): Promise<number> {
  const filtro = prefixosDaLinha().map(p => `key.like.${p}%`).join(',');
  const { data, error } = await supabase.from('system_state').select('key').or(filtro)
    .gte('updated_at', new Date(now.getTime() - 60 * 60 * 1000).toISOString()).limit(limite);
  if (error) throw new Error('carimbos_da_linha_na_hora');
  return data?.length ?? 0;
}

// ─── VAGA GUARDADA DA BASE (B4c, parecer do chefe de 21/10/2026) ─────────────
// A retomada da Base das agentes (ag5040_retomada:) divide o MESMO teto frio de 30/24 h (50 até 25/12/2026) com o LimpaPro e o ep_oferta_fria.
// A vaga da Base é mín(5, teto frio vigente / 6): os outros frios só passam se o frio das 24 h estiver abaixo de
// (teto - vagas da Base ainda não usadas), e a vaga só fica guardada com a fila da Base cheia e fresca
// (ag5040_base_fila = { vazia: false, em < 20 min }) dentro da janela da Base.
//
// MODO SOMBRA: por 7 dias só se CONTA quantas vezes alguém seria segurado (log `vaga_da_base (sombra)` e o contador
// ag5040_base_sombra:<dia BRT> = { n, robos }, sem telefone), e NINGUÉM é segurado. A env AGENTES5040_BASE_VAGA=1
// (desligada por padrão, lida a cada chamada) liga o modo real. Falha de leitura nunca segura ninguém.
const FILA_BASE_FRESCA_MS = 20 * 60_000;
const VAGA_BASE_MAX = 5;
const PREFIXO_RETOMADA_BASE = 'ag5040_retomada:';
const CHAVE_FILA_DA_BASE = 'ag5040_base_fila';
const PREFIXO_SOMBRA_BASE = 'ag5040_base_sombra:';
/** O robô da Base nunca é seguro pela vaga dela mesma. */
const ROBOS_DA_BASE = ['base_retomada_5040', 'base'];

/** Mesma regra de dentroDaJanelaBase (agentes5040/baseRegras.ts): 9h às 20h BRT, segunda a sábado, fora de feriado nacional. Um teste confere as duas. */
export function dentroDaJanelaDaBaseLinha(now: Date): boolean {
  const dow = diaDaSemanaBRT(now);
  const h = horaBRT(now);
  if (dow < 1 || dow > 6 || h < 0) return false;
  if (ehFeriadoBR(diaBRT(now))) return false;
  return h >= 9 && h < 20;
}

/** true = SEGURAR de verdade (só com AGENTES5040_BASE_VAGA=1). Em sombra devolve false depois de registrar. Nunca lança. */
async function vagaDaBaseSegura(robo: string, tetoFrioDia: number, frio24h: number, now: Date = new Date()): Promise<boolean> {
  try {
    if (ROBOS_DA_BASE.includes(robo)) return false;
    const vaga = Math.min(VAGA_BASE_MAX, Math.floor(tetoFrioDia / 6));
    if (vaga <= 0 || !dentroDaJanelaDaBaseLinha(now)) return false;
    const { data: fila } = await supabase.from('system_state').select('value').eq('key', CHAVE_FILA_DA_BASE).maybeSingle();
    const f = (fila as { value?: { vazia?: boolean; em?: string } } | null)?.value;
    const em = Date.parse(String(f?.em ?? ''));
    if (!f || f.vazia !== false || !Number.isFinite(em) || now.getTime() - em >= FILA_BASE_FRESCA_MS || em > now.getTime() + 60_000) return false;
    const desde = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const { data: usadas, error } = await supabase.from('system_state').select('key')
      .like('key', `${PREFIXO_RETOMADA_BASE}%`).gte('updated_at', desde).limit(vaga);
    if (error) return false;
    const naoUsadas = Math.max(0, vaga - (usadas?.length ?? 0));
    if (naoUsadas <= 0 || frio24h < tetoFrioDia - naoUsadas) return false;
    // SERIA segurado.
    if (process.env.AGENTES5040_BASE_VAGA === '1') {
      logger.info('linha', 'vaga_da_base', { robo });
      return true;
    }
    logger.info('linha', 'vaga_da_base (sombra)', { robo });
    await contarSombraDaBase(robo, now);
    return false;
  } catch {
    return false;
  }
}

// ─── VAGA GUARDADA DA RECUPERAÇÃO DO QUIZ (P4, parecer do chefe anti-ban de 16/11/2026) ─────────────────────
// A régua de 10 min não ordena: quem pergunta primeiro leva a vaga do frio, e o P5 (Bia, Helena, retomadas) gastava a hora antes da recuperação.
// Enquanto a rodada da Carla do quiz deixar `quiz_rec_fila` = { prontos > 0, em < 20 min } (recuperacaoCarla.ts, só com a pesada ligada), o robô de
// classe frio_p5 (chefe/classes.ts) não leva a vaga, até mín(15, metade do teto frio vigente) carimbos `quiz_rec_sent*` em 24 h e só dentro da janela.
// Leitura que falha não segura ninguém, robô sem classe conhecida não é segurado, e não há env que afrouxe ou aperte.
const FILA_REC_FRESCA_MS = 20 * 60_000;
const VAGA_REC_MAX = 15;
const CHAVE_FILA_REC = 'quiz_rec_fila';

/** true = SEGURAR o frio P5 agora. Nunca lança. */
export async function vagaDaRecuperacaoSegura(robo: string, tetoFrioDia: number, now: Date = new Date()): Promise<boolean> {
  try {
    if (metaDoRobo(robo)?.classe !== 'frio_p5') return false;
    const vaga = Math.min(VAGA_REC_MAX, Math.floor(tetoFrioDia / 2));
    if (vaga <= 0 || !dentroDaJanelaDaBaseLinha(now)) return false;
    const { data: fila, error: eFila } = await supabase.from('system_state').select('value').eq('key', CHAVE_FILA_REC).maybeSingle();
    if (eFila) return false;
    const f = (fila as { value?: { prontos?: unknown; em?: unknown } } | null)?.value;
    const em = Date.parse(String(f?.em ?? ''));
    if (!f || !(Number(f.prontos) > 0) || !Number.isFinite(em) || now.getTime() - em >= FILA_REC_FRESCA_MS || em > now.getTime() + 60_000) return false;
    const { data: usadas, error } = await supabase.from('system_state').select('key')
      .like('key', 'quiz_rec_sent%').gte('updated_at', new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()).limit(vaga);
    if (error || (usadas?.length ?? vaga) >= vaga) return false;
    logger.info('linha', 'vaga_da_recuperacao', { robo });
    return true;
  } catch {
    return false;
  }
}

/** ag5040_base_sombra:<dia BRT> = { n, robos: { <robo>: <n> } }. Leitura-e-escrita sem trava: na sombra, perder 1 contagem numa corrida é aceitável. */
async function contarSombraDaBase(robo: string, now: Date): Promise<void> {
  try {
    const chave = `${PREFIXO_SOMBRA_BASE}${diaBRT(now)}`;
    const { data } = await supabase.from('system_state').select('value').eq('key', chave).maybeSingle();
    const v = (data as { value?: { n?: number; robos?: Record<string, number> } } | null)?.value ?? {};
    const robos: Record<string, number> = { ...(v.robos ?? {}) };
    robos[robo] = (Number(robos[robo]) || 0) + 1;
    const iso = now.toISOString();
    await supabase.from('system_state').upsert(
      { key: chave, value: { n: (Number(v.n) || 0) + 1, robos }, updated_at: iso }, { onConflict: 'key' });
  } catch { /* contador de observação: nunca derruba o envio */ }
}

// ─── JANELA DIURNA — mensagem fria não sai de madrugada ──────────────────────
// O teto de 12/h sozinho não impede o pior padrão de ban: mensagem de VENDA, fria,
// caindo às 2 da manhã. Quem acorda com isso não responde — bloqueia e denuncia, e
// denúncia é o que derruba a linha (o teto só evita a rajada). O log de 03–05/ago
// tem envio automático às 01h, 02h, 04h, 06h e 07h; foram madrugadas assim entre os
// dois bloqueios. Uma janela só, no MESMO módulo do teto, pra todo bot que compartilha
// o número — quem entrar depois herda os dois.
//
// Fora da janela nada é perdido: os gates são PRÉ-claim, então o marcador sobrevive e
// a fila drena de manhã. Kill-switch: JANELA_DIURNA_OFF=1 (volta ao 24/7 sem deploy).
// [07/08] Fechada de 08–21h pra 09–20h: 8h da manhã e 20h30 ainda pegam gente dormindo
// ou jantando, e é bloqueio/denúncia que derruba a linha, não o volume em si.
const JANELA_INICIO_H = Number(process.env.JANELA_INICIO_H || 9);
const JANELA_FIM_H    = Number(process.env.JANELA_FIM_H    || 20);

/** É horário civil pra mensagem fria AGORA (08h–21h BRT)? Vale pra linha inteira. */
export function dentroDaJanelaDiurna(now: Date = new Date()): boolean {
  if (process.env.JANELA_DIURNA_OFF === '1') return true;
  const brt = new Date(now.getTime() - 3 * 60 * 60 * 1000); // BRT = UTC-3 (sem horário de verão)
  // Domingo é o dia com maior taxa de denúncia pra mensagem comercial não pedida —
  // ninguém espera vendedor no domingo. Liberar: JANELA_DOMINGO_ON=1.
  if (brt.getUTCDay() === 0 && process.env.JANELA_DOMINGO_ON !== '1') return false;
  const h = brt.getUTCHours();
  return h >= JANELA_INICIO_H && h < JANELA_FIM_H;
}

// ─── ESPAÇAMENTO MÍNIMO — nada sai a menos de 5 min do envio anterior ────────
// Ordem do Thiago (06/ago/2026): "manda nada sem margem de 5 minutos".
//
// O teto de 12/h autoriza as 12 no MESMO minuto — e é assim que a rajada nasce.
// Provas: 04/ago 08h, a fila do eletroposto soltou 8 pessoas / 37 mensagens numa
// hora só; 06/ago 01h13, curso19 + Carla mandaram 4 em 37 SEGUNDOS (o loop tinha
// gap de 4s). Pro WhatsApp, 4 mensagens em 37s pra 4 desconhecidos é assinatura de
// robô; 4 espaçadas em 20 min é gente trabalhando.
//
// A régua é o marcador de envio mais recente da linha — mesma fonte de verdade do
// teto, sem escrita nova. 5 min também casa com o teto: 12/h é exatamente 1 a cada
// 5 min, então o espaçamento vira a forma NATURAL de gastar o orçamento da hora.
//
// Todo gate é PRÉ-claim: quem não passa espera o próximo tick (o /process-messages
// roda de 5 em 5 min, então a fila anda no mesmo ritmo). Kill: ESPACAMENTO_OFF=1.
// [07/08] 5 → 10 min de base, MAIS um jitter de até 5 min sorteado a cada checagem.
// Régua fixa é padrão detectável: um envio a cada 5:00 min, hora após hora, é assinatura
// de robô tão clara quanto a rajada. Com jitter os intervalos ficam 10–15 min, irregulares,
// e o dia inteiro cabe no teto diário sem precisar de fila parada.
// [25/08 → 02/09] Houve aqui um aperto temporário de 10 para 6 min, com data de
// expiração no código, para uma campanha com prazo. Ele expirou sozinho em 28/08 e
// a campanha foi removida em 02/09 — o desenho fica registrado porque funcionou e
// é o que se repete na próxima: afrouxamento de anti-ban carrega a data DENTRO do
// código, nunca numa env na Vercel, senão a linha fica no valor apertado para
// sempre e ninguém lembra por quê. Mesma ideia da rampa de reconexão, que também
// se desarma sem ninguém tocar.
//
// O que NUNCA se afrouxa: o teto por hora e o teto do dia. São eles que impedem
// rajada; isto aqui só encurta a espera entre um envio e o seguinte.
const espacamentoBaseMs = (): number => {
  const daEnv = Number(process.env.ESPACAMENTO_MIN_MS || 0);
  if (daEnv > 0) return daEnv;                       // env manda, como sempre mandou
  return 10 * 60 * 1000;
};

// Compat: quem importava a constante continua lendo o valor vigente no arranque.
export const ESPACAMENTO_MIN_MS = espacamentoBaseMs();
const ESPACAMENTO_JITTER_MS     = Number(process.env.ESPACAMENTO_JITTER_MS || 5 * 60 * 1000);

/**
 * Passou tempo suficiente desde o último envio automático desta linha?
 * Pergunta na forma "houve QUALQUER envio na última janela?" — mesma forma do teto
 * horário (janela + limit), sem depender de ordenação.
 */
export async function respeitaEspacamentoLinha(prefixosExplicitos?: string[]): Promise<boolean> {
  const prefixos = prefixosExplicitos ?? prefixosDaLinha();
  if (process.env.ESPACAMENTO_OFF === '1') return true;
  // Lido a cada chamada (não da constante): instância quente não recarrega módulo, e
  // sem isto o aperto não expiraria até o próximo deploy.
  const alvo = espacamentoBaseMs() + Math.floor(Math.random() * ESPACAMENTO_JITTER_MS);
  const desde = new Date(Date.now() - alvo).toISOString();
  const { data } = await supabase
    .from('system_state').select('key')
    .or(prefixos.map(p => `key.like.${p}%`).join(','))
    .gte('updated_at', desde)
    .limit(1);
  if ((data?.length ?? 0) > 0) return false;      // algo nos últimos 10-15 min → espera
  // Sem prefixos explícitos (a linha toda), o balde das respostas das agentes entra com a janela CURTA de 2 min: um frio não sai
  // colado numa resposta ao vivo, mas também não espera 10-15 min por ela. Prefixos explícitos (a Carla fora do desvio) ficam como eram.
  if (prefixosExplicitos) return true;
  const respostas = await supabase
    .from('system_state').select('key')
    .or(PREFIXOS_RESPOSTA_AGENTES.map(p => `key.like.${p}%`).join(','))
    .gte('updated_at', new Date(Date.now() - espacamentoRespostaMs()).toISOString())
    .limit(1);
  return (respostas.data?.length ?? 0) === 0;
}
