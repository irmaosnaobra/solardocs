// ─────────────────────────────────────────────────────────────────────────────
// BOAS-VINDAS DO SOLAR — o cliente cadastrou, o cliente recebe.
//
// O buraco que isto tapa: hoje quem preenche a LP de energia solar, o formulário
// do /simular ou o Lead Ads do Meta NÃO recebe nada. Só a equipe é avisada
// (ioSolar.ts → card no WhatsApp do Thiago, do Diego e da Nilce). O lead sai da
// página achando que alguém vai falar com ele e fica no escuro até o consultor
// ligar — se ligar. Quem paga anúncio pra gerar esse lead paga de novo pra
// reconquistar o silêncio.
//
// UM toque só, na hora do cadastro. E o que ele faz é o que o dono pediu:
//   • diz QUEM é o consultor dele e passa o WhatsApp desse consultor;
//   • diz que *nós* entramos em contato — a bola nunca fica com o cliente;
//   • abre a porta na hora: "pode escrever aqui agora, estamos aguardando";
//   • pede UMA coisa só: o consumo atual. É o único dado que o estudo não
//     consegue estimar sozinho — e uma pergunta é o que faz voltar resposta.
//     Questionário no primeiro contato não vira conversa, vira formulário.
//
// ── O que ele NÃO faz (de propósito) ──
//   • NÃO fala de horário. Nem dia, nem hora, nem "reunião", nem "vistoria" —
//     mesmo quando a ficha tem um slot (todas as origens de solar gravam um).
//     Decisão do dono: a promessa é "a gente entra em contato", não um encontro
//     marcado que o cliente esqueceu que escolheu. Quem precisa do horário é o
//     consultor, e ele já tem no card e no CRM.
//   • NÃO responde. Se o cliente escrever, quem lê é gente — o solarRespostas.ts
//     leva o recado pro consultor dono da ficha. Robô nenhum conversa nesta linha.
//   • NÃO promete prazo ("em 10 minutos", "ainda hoje"). Prazo que a equipe não
//     cumpre é pior que nenhum prazo.
//
// ── Travas (a linha IO foi bloqueada em 01–03/ago; ela não aguenta rajada) ──
//   • JANELA DE IDADE: só ficha criada nas últimas 24 horas (era 6h até 13/08 —
//     ver JANELA_MS pra medição). Quem cadastrou anteontem não recebe recibo de
//     cadastro, e ligar o kill-switch NÃO dispara pro backlog inteiro de uma vez.
//   • PISO DE DATA: nada anterior a SOLAR_BOASVINDAS_INICIO, nem a
//     SOLAR_ENTREGA_AMPLA_INICIO — este último é a garantia de "daqui pra frente"
//     pedida pelo dono quando a janela e o filtro de status foram afrouxados.
//   • TETO POR RODADA: o sync do Meta insere várias fichas de uma vez; o tick é
//     de 5 min e a fila drena sozinha em vez de estourar na linha.
//   • A flag só é gravada DEPOIS de o envio dar certo → falha vira retry, não
//     buraco. E a flag é uma coluna PRÓPRIA (boas_vindas_at), não a de
//     confirmação do eletroposto — ver MIGRATION_solar_boas_vindas.sql.
//
// Supressão (PARAR) não é consultada, mesma regra do eletroposto: quem acabou de
// preencher um formulário pedindo contato deu um sinal novo, que vale mais que um
// opt-out antigo. Isto é o recibo do cadastro DELE, não abordagem fria. Pelo mesmo
// motivo não há janela de horário: quem cadastra às 23h está esperando resposta.
//
// Kill-switch: SOLAR_BOASVINDAS_OFF=1 (desliga este toque E o solarRespostas).
// Nasceu como opt-in (SOLAR_BOASVINDAS_ON) justamente pra copy nenhuma sair antes
// de o dono ler; aprovada em 04/08, virou switch de desligar — mesma convenção
// dos agentes que já estão no ar (EP_LEMBRETES_OFF, EP_RESPOSTAS_OFF).
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { sendHuman } from '../agents/zapiClient';
import { podeFalarComLead, registrarBloqueio } from '../agents/whatsapp/pausaHumana';
import { dentroDoTetoHorarioLinha, respeitaEspacamentoLinha } from '../agents/whatsapp/lineThrottle';
import { telefoneBonito, quandoPorExtenso } from './eletropostoAgenda';
import { cidadeParaTexto } from './cidadeCanonica';
import { ehSoNumeroNoLugarDaCidade } from './cidadeSoCep';
import { primeiroNomeParaCliente } from '../agentes5040/nomesParaCliente';
import { caminhoDaFicha, CHAVE_PRIMEIRO_CONTATO, ehCardSaiu, type Caminho } from '../agenda/solarRota';
import { estaBloqueado } from '../agents/whatsapp/silenciar';
import { agenteAtendeEste, cedeAAgente } from '../agentes5040/posse';
import { rebaixarSaiuAMudo } from '../agentes5040/agendaSolar';
import { STATUS_QUE_NAO_RECEBEM, SOLAR_BV_DEDUP_PREFIX } from '../agenda/solarStatus';
import { atravessouANoite, seguraDeMadrugada } from './solarEsperaNoturna';

export { SOLAR_BV_DEDUP_PREFIX };

/** Marcador de envio efetivado. É por ele que o teto anti-ban da linha enxerga
 *  este agente — sem isto ele fura o teto em silêncio (ver lineThrottle.ts). */
export const SOLAR_BV_PREFIX = 'solar_boasvindas_sent:';

/** As origens que caem na tabela `agendamentos` como ENERGIA SOLAR.
 *  Mesmo agrupamento do "Leads por Origem" do /admin (admin.ts:200).
 *  `indicacao` fica FORA: indicado não se cadastrou, foi cadastrado por outra
 *  pessoa — recibo de cadastro pra quem não preencheu nada é abordagem fria. */
export const SOLAR_ORIGENS = ['lead-meta', 'leads-meta', 'lp_solar', 'manychat'];

/** Dia em que este agente entrou no ar. Ficha anterior a isto nunca recebe:
 *  é o que impede o backlog de virar rajada no dia em que o switch for ligado. */
export const SOLAR_BOASVINDAS_INICIO = '2026-08-04T00:00:00.000Z';

/**
 * Ficha "nova" o bastante pra receber o recibo do cadastro.
 *
 * Era 1 hora, e 1 hora estava ERRADO. Medido em 04/08 sobre 20 rodadas seguidas:
 * o workflow `process-messages.yml` pede pra rodar a cada 5 minutos, mas o
 * GitHub Actions dispara de **70 a 216 minutos** (mediana ~2h) — ele descarta a
 * maioria das execuções agendadas. Com janela de 1h, o cadastro envelhecia ANTES
 * de qualquer tick olhar pra ele: a pessoa não recebia nada e nada aparecia no
 * log, porque ficha fora da janela nem é lida.
 *
 * 6 horas cobre o pior gap medido (3h36) com folga de 2×. A copy aguenta a
 * defasagem porque nunca diz "agora": "seu cadastro chegou pra mim" continua
 * verdade 4 horas depois. O que segura o volume não é esta janela — é o teto
 * por rodada + a flag no banco.
 */
// [13/08/2026] 6h → 24h. Medição de 30 dias: das 99 fichas do Meta, 12 receberam.
// A janela era o SEGUNDO furo (o primeiro é o status, ver STATUS_QUE_NAO_RECEBEM),
// mas era furo: o tempo médio até o envio nas que deram certo é de 59 minutos —
// o teto da linha é de 6/h COMPARTILHADO, então ficha que cai numa hora cheia
// espera horas, e com 6h de janela algumas caíam da beirada.
//
// 24h é o limite do que a copy aguenta: ela não diz "agora", mas chamar de
// "pré-atendimento" dois dias depois, com o consultor já tendo ligado, é pior que
// não mandar. Como a fila é varrida a cada 5 min, a janela larga JÁ É o retry —
// quem o teto barrou volta a ser candidato no tick seguinte, por 24 horas.
const JANELA_MS = 24 * 60 * 60 * 1000;
/**
 * A Duda nova (Fase B) abre sozinha o card do quiz de até 10 min. O tick antigo deixa passar 15 min
 * (5 de folga) antes de mandar as boas-vindas por conta própria: é a rede de segurança se a nova falhar.
 * Vale só para o lead no escopo da Duda nova; para os outros o antigo manda como sempre mandou.
 */
const DUDA_NOVA_ESPERA_MS = 15 * 60_000;
const MAX_POR_TICK = 5;

/**
 * PISO DE "DAQUI PRA FRENTE" (ordem do dono, 13/08/2026: "vamos fazer daqui pra
 * frente"). Alargar a janela e afrouxar o status faria 87 pessoas que se
 * cadastraram em julho receberem hoje um "seu pré-atendimento" — gente que já foi
 * atendida, já disse não, ou já esqueceu que preencheu. Este piso é a garantia de
 * que a mudança só vale pra quem entrar a partir dela.
 *
 * NÃO REMOVER pra "recuperar o histórico": recuperar backlog é outra decisão, com
 * outra copy ("faz um tempo que você se cadastrou..."), e precisa do dono.
 */
export const SOLAR_ENTREGA_AMPLA_INICIO = '2026-08-13T22:00:00.000Z';

// STATUS_QUE_NAO_RECEBEM (quem não recebe o recibo do cadastro, e por quê) e SOLAR_BV_DEDUP_PREFIX moram em agenda/solarStatus.ts,
// um módulo sem envio, para o agendaEnvio.ts da agente conferir a mesma lista e gravar o mesmo marcador.

/** Bolha maior que o padrão (160) de propósito: sem isso as frases longas se
 *  quebram no meio, viram 8+ mensagens seguidas, e o teto de 5 do `emBolhas`
 *  reagrupa tudo de volta em parede de texto. */
const BOLHA_MAX = 260;
const BOLHA_TETO = 7;

export const desligado = () => (process.env.SOLAR_BOASVINDAS_OFF || '').trim() === '1';

/** Segunda rede, em memória: ficha que JÁ recebeu nesta instância não recebe de
 *  novo nem se a gravação da flag falhar. A primeira rede é a coluna no banco —
 *  esta cobre a janela entre o envio dar certo e o banco confirmar. Serverless
 *  recicla o processo, então isto não substitui a coluna: só encurta o estrago. */
const jaTocadas = new Set<number>();

/**
 * Reserva a ficha gravando boas_vindas_at SÓ se ainda estiver vazia, e diz se foi
 * esta chamada que gravou. É a escrita condicional que impede duas rodadas
 * simultâneas de mandar as mesmas bolhas pra mesma pessoa. O supabase-js não lança
 * em falha de escrita, devolve `{ error }`, então o error é conferido: reserva que
 * não se confirma não envia.
 */
async function reservarFicha(id: number, em: string): Promise<boolean> {
  const { data, error } = await supabaseGerador
    .from('agendamentos')
    .update({ boas_vindas_at: em })
    .eq('id', id)
    .is('boas_vindas_at', null)
    .select('id');
  if (error) throw new Error(`reservar boas_vindas_at falhou: ${error.message ?? error}`);
  return (data?.length ?? 0) > 0;
}

/** Envio falhou: tira a reserva, mas só a DESTA rodada (confere o carimbo dela).
 *  Uma retentativa: sem ela, um soluço do banco na devolução deixava a ficha marcada
 *  como recebida sem ninguém ter recebido nada. */
async function devolverFicha(id: number, reservadaEm: string): Promise<void> {
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    const { error } = await supabaseGerador
      .from('agendamentos')
      .update({ boas_vindas_at: null })
      .eq('id', id)
      .eq('boas_vindas_at', reservadaEm);
    if (!error) return;
    if (tentativa === 2) {
      // A pessoa NÃO recebeu e a ficha ficou marcada. A varredura de reservas sem
      // envio (conferirReservasSemEnvio) é quem acusa na rodada seguinte.
      logger.error('solar-boas-vindas', 'ENVIO FALHOU E A FICHA FICOU MARCADA, desmarcar na mão',
        { id, erro: error.message ?? String(error) });
    }
  }
}

/** Mesma pessoa que já recebeu nestes dias não recebe de novo por ficha nova. */
const DEDUP_TELEFONE_DIAS = 30;

/**
 * Este telefone já recebeu as boas-vindas por OUTRA ficha de solar nos últimos 30
 * dias? A reserva é por ficha, e o intake cria ficha nova pro mesmo número: um
 * telefone levou 5 boas-vindas completas entre 25/08 e 14/09/2026, e outro levou 3
 * em 16 minutos. telefone_norm já é DDD + 8 últimos dígitos (a mesma chave do
 * solarRespostas), então o 55 na frente ou o nono dígito não escondem a repetição.
 */
async function telefoneJaRecebeu(ficha: Ficha): Promise<boolean> {
  if (!ficha.telefone_norm) return false;
  const desde = new Date(Date.now() - DEDUP_TELEFONE_DIAS * 86_400_000).toISOString();
  const { data, error } = await supabaseGerador
    .from('agendamentos').select('id')
    .in('created_by', SOLAR_ORIGENS)
    .eq('telefone_norm', ficha.telefone_norm)
    .neq('id', ficha.id)
    .gte('boas_vindas_at', desde)
    .limit(1);
  if (error) throw new Error(`conferir telefone já atendido falhou: ${error.message ?? error}`);
  return (data?.length ?? 0) > 0;
}

/** Fecha a ficha repetida SEM mandar nada: flag condicional e marcador próprio. */
async function marcarSemEnviar(id: number): Promise<void> {
  const em = new Date().toISOString();
  const { error } = await supabaseGerador
    .from('agendamentos')
    .update({ boas_vindas_at: em })
    .eq('id', id)
    .is('boas_vindas_at', null)
    .select('id');
  if (error) {
    logger.error('solar-boas-vindas', 'marcar ficha de telefone repetido falhou', { id, erro: error.message ?? String(error) });
    return;
  }
  const { error: erroMarcador } = await supabase.from('system_state')
    .upsert({ key: `${SOLAR_BV_DEDUP_PREFIX}${id}`, value: { em }, updated_at: em }, { onConflict: 'key' });
  if (erroMarcador) logger.warn('solar-boas-vindas', 'marcador de telefone repetido falhou', { id, erro: erroMarcador.message });
  logger.info('solar-boas-vindas', 'telefone já recebeu as boas-vindas por outra ficha, não repete', { id });
}

const primeiroNome = (nome: string | null | undefined): string => primeiroNomeParaCliente(nome);
const comNome = (n: string) => (n ? `, ${n}` : '');

// ── A MENSAGEM ──────────────────────────────────────────────────────────────
// Nada aqui diz "agora há pouco" com hora, nem cita dia/horário: a mesma copy
// serve pra ficha de 40 segundos e pra ficha de 50 minutos.
export function bolhasBoasVindas(
  nome: string | null | undefined,
  vendedor: string | null | undefined,
  telVendedor?: string | null,
): string[] {
  const n = primeiroNome(nome);
  const quem = String(vendedor || '').trim();
  const tel = telefoneBonito(telVendedor);

  // Sem artigo antes do nome ("é *Nilce*", não "é o *Nilce*") e sem "ele/dela":
  // o rodízio é Thiago→Diego→Nilce e a frase tem que servir pros três sem errar
  // o gênero de ninguém. Ficha sem consultor cai numa frase inteira diferente —
  // encaixar "um consultor nosso" no lugar do nome produzia "é o *um consultor*".
  // "Especialista" também é epiceno, e é justamente a palavra que o dono quer
  // aqui: o lead precisa entender que quem vai atender entende do assunto. Cargo
  // com gênero ("consultor especializado") erraria com a Nilce, que hoje recebe a
  // maior parte do volume.
  // A promessa "nós entramos em contato com você" fica, e fica INTEIRA: é
  // compromisso com o cliente (ele não precisa correr atrás), não enfeite de copy.
  const apresentacao = quem
    ? `Seu projeto fica com *${quem}*, especialista em energia solar — atendimento com gente, do estudo à instalação. *Nós entramos em contato com você*.`
    : 'Seu projeto já está com um dos nossos especialistas em energia solar — atendimento com gente, do estudo à instalação. *Nós entramos em contato com você*.';

  // Sem telefone cadastrado o contato NÃO some — a promessa do dono é "sempre
  // passar nosso contato". O que muda é qual contato: cai na própria linha, que
  // é onde esta mensagem já está e onde alguém lê de verdade.
  const contato = tel
    ? `O WhatsApp direto é *${tel}* — salva esse contato, é desse número que a conversa continua.`
    : 'E salva este número aqui — é a nossa central, dá pra falar com a gente por aqui a hora que precisar.';

  return [
    // "Pré-atendimento" na PRIMEIRA frase é o pedido do dono e responde uma dúvida
    // real de quem acabou de se cadastrar: não sei se estou falando com quem vai
    // me atender. Dizer isso na abertura ainda compra o resto da mensagem — a
    // pergunta do consumo deixa de parecer interrogatório e vira preparação.
    `Oi${comNome(n)}! Aqui é da *Irmãos na Obra*. Este é o seu pré-atendimento: eu organizo o seu caso pra quem vai te atender já chegar preparado.`,
    apresentacao,
    contato,
    // O que o pré-atendimento entrega, em coisa concreta. Sem número inventado
    // (anos de mercado, projetos entregues): promessa que a empresa não pode
    // provar na conversa seguinte queima o consultor que atende depois.
    'Antes de te chamar, a gente monta o estudo do seu caso — consumo, telhado e retorno. Você recebe projeto calculado, não estimativa de tabela.',
    // UMA pergunta só (decisão do dono). Formulário no WhatsApp não é
    // conversa: cada pergunta a mais derruba a chance de vir qualquer resposta,
    // e o consumo é a única que o estudo não consegue estimar sozinho. O resto
    // ("por que ainda não tem", "o que fez procurar") o consultor pergunta na
    // conversa, que é onde essas duas rendem de verdade.
    'Pra isso preciso de uma coisa só: qual o seu consumo hoje? Manda o valor da conta de luz ou uma foto dela — texto, áudio ou foto, como for mais fácil.',
  ];
}

// ── A AGENTE DO QUIZ SOLAR: A PRIMEIRA MENSAGEM (07 e 08/10/2026) ───────────
// Quem veio do quiz da /io/solar ESCOLHEU o horário na página. Para essa pessoa
// a regra "não falar de horário" vira o contrário: o recibo do cadastro é a
// confirmação do que ela marcou, com dia, hora e quem vai. As boas-vindas de
// sempre ("nós entramos em contato", "qual o seu consumo") seriam mentira e
// pergunta repetida: ela acabou de responder a conta no quiz.
//
// 08/10: ordem do Thiago, "uma agente tem que atender de imediato essas pessoas
// indicando quem irá atender; o lead chega com todas as informações preenchidas
// no WhatsApp". Então a mensagem é da Duda (a mesma voz da recepção da linha),
// diz quem atende e devolve o resumo do que a pessoa respondeu: a conversa no
// 5040 passa a ter tudo, e quem abrir já vê. A continuação, quando a pessoa
// responde, é do solarAgenteQuiz.ts.
//
// Sem artigo antes do nome (a frase serve para Thiago, Diego, Nilce e Giovanna),
// emoji só na primeira linha, nada de travessão. O SIM só é pedido na visita e no
// atendimento do Thiago, onde o horário custa estrada ou a manhã do sócio.

/** "conta de R$ 2.000 a R$ 5.000, imóvel próprio em Catalão, quer para este mês e
 *  pagamento à vista". Sai das linhas da ficha (montarObservacao do solarQuiz.ts);
 *  linha que falta some da frase. */
export function resumoDaFicha(observacao: string | null | undefined): string {
  const linhas = String(observacao || '').split('\n');
  const val = (rot: string) => (linhas.find(l => l.startsWith(rot)) || '').slice(rot.length).trim();
  const conta = val('Conta de luz:').replace(/\s*\(.*\)$/, '');
  // A coluna guarda "Município-UF"; ao lead vai só o município ("em Uberlândia", não "em Uberlândia-MG").
  const cidadeBruta = val('Cidade:').split(' · ')[0] ?? '';
  // Cliente que digitou o CEP onde o quiz pedia a cidade: a frase não leva "em 77455000".
  const cidade = ehSoNumeroNoLugarDaCidade(cidadeBruta) ? '' : cidadeParaTexto(cidadeBruta);
  const imovel = val('Imóvel:').toLowerCase();
  const quando = val('Quando quer:').toLowerCase();
  const pag = val('Pagamento:').toLowerCase();
  const partes = [
    conta ? `conta de ${conta}` : '',
    imovel || cidade ? `imóvel ${imovel}${cidade ? ` em ${cidade}` : ''}`.replace('imóvel  em', 'imóvel em').trim() : '',
    quando ? `quer ${quando.replace(/^o quanto antes, /, '').replace(/^ainda /, 'ainda ')}` : '',
    pag ? `pagamento ${pag}` : '',
  ].filter(Boolean);
  if (!partes.length) return '';
  return partes.length === 1 ? partes[0] : `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

export function bolhasConfirmacaoQuiz(
  nome: string | null | undefined,
  vendedor: string | null | undefined,
  quandoIso: string,
  caminho: Caminho,
  telVendedor?: string | null,
  observacao?: string | null,
): string[] {
  const n = primeiroNome(nome);
  const quem = String(vendedor || '').trim() || 'nossa equipe';
  const quando = quandoPorExtenso(quandoIso);
  const tel = telefoneBonito(telVendedor);
  const resumo = resumoDaFicha(observacao);
  const out = [`☀️ Oi${comNome(n)}! Aqui é a Duda, da Irmãos na Obra.`];
  if (caminho === 'vistoria') {
    out.push(`Recebi suas respostas e já está marcado: *${quem}* vai até você *${quando}* para a visita técnica. Leva uns 40 minutos.`);
  } else if (caminho === 'video') {
    out.push(`Recebi suas respostas e já está marcado: *${quem}* te chama por vídeo neste WhatsApp *${quando}*, com o estudo do seu projeto na tela.`);
  } else {
    out.push(`Recebi suas respostas e já está marcado: *${quem}* te liga *${quando}*. É uma ligação curta para entender a sua conta.`);
  }
  if (resumo) out.push(`Anotei aqui: ${resumo}.`);
  if (caminho === 'vistoria' || caminho === 'video') out.push('Responda *SIM* para confirmar.');
  out.push(caminho === 'vistoria'
    ? 'Se puder, mande aqui uma foto da conta de luz e do padrão de entrada. Qualquer dúvida, pode me perguntar por aqui.'
    : 'Se puder, mande aqui uma foto da conta de luz. Qualquer dúvida, pode me perguntar por aqui.');
  if (tel) out.push(`O WhatsApp direto de *${quem}* é *${tel}*.`);
  return out;
}

/** Resumo das respostas a partir do `leads_meta.field_data` do quiz (quem não
 *  marcou não tem ficha na agenda, só o lead). */
export function resumoDoLead(campos: Array<{ name?: string; values?: string[] }> | null | undefined, cidade?: string | null): string {
  const val = (nome: string) => String((campos || []).find(c => c?.name === nome)?.values?.[0] || '');
  const linhas = [
    val('Consumo') ? `Conta de luz: ${val('Consumo')}` : '',
    cidade ? `Cidade: ${cidade}` : '',
    val('Imóvel') ? `Imóvel: ${val('Imóvel')}` : '',
    val('Urgência') ? `Quando quer: ${val('Urgência')}` : '',
    val('Pagamento') ? `Pagamento: ${val('Pagamento')}` : '',
  ].filter(Boolean);
  return resumoDaFicha(linhas.join('\n'));
}

/** Quem respondeu tudo e não chegou a escolher o horário. */
export function bolhasNaoMarcouQuiz(nome: string | null | undefined, consultor: string | null | undefined, resumo: string): string[] {
  const n = primeiroNome(nome);
  const quem = String(consultor || '').trim();
  return [
    `☀️ Oi${comNome(n)}! Aqui é a Duda, da Irmãos na Obra.`,
    `Vi que você respondeu o simulador de energia solar${resumo ? ` (${resumo})` : ''}, mas não chegou a escolher o horário.`,
    quem
      ? `Quer que eu peça para *${quem}* te chamar? Se preferir, escolha o melhor horário aqui: solardoc.app/io/solar`
      : 'Quer que a gente te chame? Se preferir, escolha o melhor horário aqui: solardoc.app/io/solar',
    'É só responder esta mensagem.',
  ];
}

interface Ficha {
  id: number;
  quando?: string | null;
  observacao?: string | null;
  vendedor_nome: string | null;
  cliente_nome: string | null;
  cliente_telefone: string | null;
  /** DDD + 8 últimos dígitos, a chave pra achar a mesma pessoa em outra ficha. */
  telefone_norm: string | null;
  created_at: string;
  created_by: string | null;
  status: string | null;
  boas_vindas_at: string | null;
}

export type PreviaBoasVindas = {
  id: number;
  cliente: string;
  origem: string;
  consultor: string;
  bolhas: string[];
};

export type ResultadoBoasVindas = {
  enviadas: number;
  /** Cadastros que envelheceram além da janela sem receber — falha, não decisão. */
  perdidos: number;
  erros: number;
  motivo?: string;
  previa?: PreviaBoasVindas[];
};

const zero = (motivo?: string): ResultadoBoasVindas =>
  ({ enviadas: 0, perdidos: 0, erros: 0, ...(motivo ? { motivo } : {}) });

/** nome do consultor → WhatsApp dele, direto do cadastro do CRM (não lista fixa:
 *  número trocado no cadastro tem que valer na mensagem seguinte). */
async function carregarConsultores(): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  try {
    const { data, error } = await supabaseGerador.from('consultores').select('nome, whatsapp').limit(100);
    if (error) throw error;
    for (const c of data ?? []) {
      if (c?.nome && c?.whatsapp) mapa.set(String(c.nome), String(c.whatsapp));
    }
  } catch (err) {
    logger.error('solar-boas-vindas', 'ler consultores falhou — a mensagem sai com o contato da central', err);
  }
  return mapa;
}

/**
 * Roda a cada ~5 min dentro do /cron/process-messages.
 * `dry` roda a decisão inteira e devolve o que SAIRIA, sem enviar e sem gravar
 * flag — é assim que se confere a copy contra ficha real antes de ligar.
 */
export async function runSolarBoasVindasTick(opts: { dry?: boolean } = {}): Promise<ResultadoBoasVindas> {
  // No dry a checagem do switch é pulada: a conferência da copy tem que funcionar
  // mesmo com o agente desligado — é como se revisa o texto sem tocar em ninguém.
  if (!opts.dry && desligado()) return zero('desligado');

  const agora = Date.now();
  const janela = new Date(agora - JANELA_MS).toISOString();
  // O piso é o MAIOR dos três: a janela móvel, o dia em que o agente nasceu e o
  // piso de "daqui pra frente". O último é o que impede a janela de 24h de acordar
  // o backlog de julho no primeiro tick depois do deploy.
  const piso = [janela, SOLAR_BOASVINDAS_INICIO, SOLAR_ENTREGA_AMPLA_INICIO].sort().pop()!;

  const { data, error } = await supabaseGerador
    .from('agendamentos')
    .select('id, vendedor_nome, cliente_nome, cliente_telefone, telefone_norm, created_at, created_by, status, boas_vindas_at, quando, observacao')
    .in('created_by', SOLAR_ORIGENS)
    .not('status', 'in', `(${STATUS_QUE_NAO_RECEBEM.join(',')})`)
    .is('boas_vindas_at', null)
    .gte('created_at', piso)
    .order('created_at', { ascending: true })
    .limit(50);

  if (error) {
    logger.error('solar-boas-vindas', 'ler agendamentos falhou', error);
    return { ...zero('erro_leitura'), erros: 1 };
  }
  // A contagem de perdidos vem ANTES da saída por "não tem ninguém novo" — e é aí
  // que ela mais importa. A rodada em que TODO mundo envelheceu além da janela é
  // exatamente a rodada sem candidato: sair antes de contar faria o agente relatar
  // "nada a fazer" no momento em que mais gente ficou no escuro. Foi esse tipo de
  // silêncio que deixou 87 pessoas passarem em branco por 30 dias.
  const perdidos = await contarPerdidos(piso, !!opts.dry);
  if (!opts.dry) await conferirReservasSemEnvio(janela);
  if (!data?.length) return { ...zero('nenhum_cadastro_novo'), perdidos };

  const telPorConsultor = await carregarConsultores();

  let enviadas = 0, erros = 0, candidatos = 0, esperandoAManha = 0, enviadasDaNoite = 0;
  const previa: PreviaBoasVindas[] = [];
  // Telefones já tratados NESTA rodada: o intake às vezes cria 2 ou 3 fichas do mesmo
  // número em minutos, e elas chegam juntas no mesmo lote.
  const telefonesDaRodada = new Set<string>();

  for (const ficha of data as Ficha[]) {
    const tel = String(ficha.cliente_telefone || '').replace(/\D/g, '');
    if (!tel) continue;

    // Refeito em JS de propósito: se o filtro da consulta mudar (ou o cliente
    // devolver a mais), uma ficha velha viraria "recebi seu cadastro agora"
    // dias depois — e uma já tocada viraria mensagem repetida.
    if (ficha.boas_vindas_at) continue;
    if (String(ficha.created_at) < piso) continue;
    if (STATUS_QUE_NAO_RECEBEM.includes(String(ficha.status || ''))) continue;
    if (jaTocadas.has(ficha.id)) continue;

    candidatos++;
    if (enviadas >= MAX_POR_TICK) continue;   // conta o que sobrou pro log de corte

    // 16/12/2026, ordem do dono: lead de solar cujo dono é o Thiago NÃO recebe mensagem automática da linha IO (nem confirmação do quiz, nem boas-vindas).
    // A 1ª mensagem sai do WhatsApp pessoal dele, pelo assistente Thiago IA (fora deste repositório): o cliente não pode receber de dois números.
    // A ficha é fechada sem enviar (boas_vindas_at + marcador de dedup, o mesmo do telefone repetido), e a resposta da Duda a quem ESCREVER na linha segue.
    if (String(ficha.vendedor_nome || '').trim() === 'Thiago') {
      candidatos--;
      if (!opts.dry) {
        logger.info('solar-boas-vindas', 'pulado por ser lead do Thiago (a 1ª mensagem sai do WhatsApp dele)', { id: ficha.id });
        await marcarSemEnviar(ficha.id);
      }
      continue;
    }

    // MESMA PESSOA, FICHA NOVA: marca sem mandar (ver telefoneJaRecebeu). Vem ANTES do
    // teto da linha: fechar ficha repetida não manda nada, então não gasta a linha e
    // não pode ficar presa esperando ela abrir (a 1053 esperou 7 horas assim em 14/09).
    const chaveTel = ficha.telefone_norm || tel;
    // Ficha do quiz é confirmação de um horário que a pessoa escolheu, não recibo
    // de cadastro: não passa pela trava de "este telefone já recebeu". O próprio
    // quiz já não deixa nascer segunda ficha com horário futuro (`ja marcado`).
    const caminhoQuiz = ficha.created_by === 'lp_solar' ? caminhoDaFicha(ficha.observacao) : null;
    // 27/10/2026: o card de quem SAIU SEM MARCAR nunca recebe a confirmação longa daqui ("te liguei às X, escolhido por você"): o cliente
    // não escolheu horário. Quem fala com ele é só a abertura de 1 bolha da Duda (vivo.ts). Nos primeiros 15 min fica para ela; depois
    // disso a abertura não saiu, e o card é REBAIXADO A MUDO (1ª linha e carimbos do dia), sem enviar nada (o chefe anti-ban não quer a
    // confirmação longa em hipótese nenhuma). Se o rebaixamento falhar, o card segue na fila e a próxima rodada tenta de novo
    // (a mesma varredura roda também no tick solar_quiz_avisos, que não depende de SOLAR_BOASVINDAS_OFF).
    if (ficha.created_by === 'lp_solar' && ehCardSaiu(ficha.observacao)) {
      candidatos--;
      if (agora - Date.parse(String(ficha.created_at)) >= DUDA_NOVA_ESPERA_MS && !opts.dry) await rebaixarSaiuAMudo(ficha.id);
      continue;
    }
    // AGENTES DA LINHA 5040 (Fase B). Por LEAD, nunca pelo interruptor sozinho, e sem marcar a ficha:
    //  · conversa que uma agente nova já segura: o antigo não manda por cima, em nenhuma idade;
    //  · card do quiz no escopo da Duda nova, com menos de 15 min e sem boas-vindas: é ela quem abre.
    //    Depois dos 15 min o antigo manda como hoje.
    if (await cedeAAgente(tel)
      || (caminhoQuiz && agora - Date.parse(String(ficha.created_at)) < DUDA_NOVA_ESPERA_MS && await agenteAtendeEste('duda', tel))) {
      candidatos--;
      continue;
    }
    if (!opts.dry && !caminhoQuiz) {
      let repetido = telefonesDaRodada.has(chaveTel);
      if (!repetido) {
        try {
          repetido = await telefoneJaRecebeu(ficha);
        } catch (e) {
          // Sem conseguir conferir, não manda: repetir as bolhas pra mesma pessoa custa
          // mais que esperar a próxima rodada.
          logger.error('solar-boas-vindas', 'conferir telefone já atendido falhou, não envia nesta rodada', { id: ficha.id, erro: String(e) });
          erros++;
          continue;
        }
      }
      if (repetido) {
        candidatos--;
        await marcarSemEnviar(ficha.id);
        continue;
      }
    }

    // 16/12/2026, ordem do dono: a Duda não fala de madrugada. Mensagem que sai mais de 30 min depois da última ação do lead (aqui, a criação da ficha: o fim do
    // quiz ou o cadastro) só sai das 7h às 21h; fora disso espera até as 7h, sem reservar nem marcar nada. A confirmação imediata (até 30 min) sai a qualquer hora.
    // A espera máxima é de 10 h e a janela da ficha é de 24 h, então o lead não fica sem mensagem por causa dela (conta em solarEsperaNoturna.ts).
    if (seguraDeMadrugada(Date.parse(String(ficha.created_at)), agora)) {
      esperandoAManha++;
      continue;
    }
    // A fila que se acumulou na noite sai UMA por rodada e respeita o espaçamento da linha (a resposta imediata ao quiz, até 30 min, não passa por aqui).
    // Sem isto as fichas seguradas saem juntas às 7h, até 5 por rodada. A espera não marca nada: a próxima rodada (5 min) tenta de novo.
    if (atravessouANoite(Date.parse(String(ficha.created_at)), agora)) {
      if (enviadasDaNoite >= 1 || (!opts.dry && !(await respeitaEspacamentoLinha()))) { esperandoAManha++; continue; }
    }

    // Teto anti-ban da linha, compartilhado com a Bia, o followup e o resto.
    // Este agente ficava FORA dele ("é transacional") — mesma decisão que, no
    // agente do eletroposto, bloqueou o 5040 pela 2ª vez em 04/08. Uma pessoa
    // aqui custa 6 mensagens; estourar o teto é barato e sai caro.
    // PISO DO DIA de 200, o mesmo da agenda do eletroposto e da Giovanna, que também
    // são transacionais. Sem ele, em 14/09/2026 a agenda do eletroposto sozinha somou
    // 65 envios em 24h, o teto do dia vivia cheio e as boas-vindas não saíam: 1 envio
    // em 24h e lead novo esperando 6 horas. O teto por HORA continua valendo, e é ele
    // que segura rajada; o volume daqui é o de cadastros (3 em 30 horas).
    if (!opts.dry && !(await dentroDoTetoHorarioLinha({ transacional: true, pisoDia: 200 })  /* boas-vindas de quem acabou de se cadastrar */)) {
      logger.info('solar-boas-vindas', 'teto da linha estourado — fica pro próximo tick', { esperando: candidatos - enviadas });
      // Deixa RASTRO, uma vez por hora. O logger.info só vai pro console da Vercel,
      // que não guarda histórico: de 01 a 05/09/2026 as boas-vindas pararam 4 dias e
      // esperas de 11 a 16 horas se repetiram depois, sem nenhuma linha no error_logs
      // dizendo o porquê. Com isto, espera longa por teto fechado fica medível.
      const esperando = (data as Ficha[]).filter((f) => !f.boas_vindas_at && !jaTocadas.has(f.id));
      if (await mudou(AVISO_TETO_KEY, new Date(agora).toISOString().slice(0, 13))) {
        const maisAntiga = esperando.reduce(
          (m, f) => (String(f.created_at) < m ? String(f.created_at) : m), new Date(agora).toISOString());
        logger.warn('solar-boas-vindas', 'teto da linha segurou as boas-vindas', {
          esperando: esperando.length,
          ids: esperando.map((f) => f.id),
          horas_da_mais_antiga: Math.round((agora - Date.parse(maisAntiga)) / 360_000) / 10,
        });
      }
      break;
    }

    const telDoConsultor = telPorConsultor.get(String(ficha.vendedor_nome || '')) ?? null;
    const bolhas = caminhoQuiz && ficha.quando
      ? bolhasConfirmacaoQuiz(ficha.cliente_nome, ficha.vendedor_nome, ficha.quando, caminhoQuiz, telDoConsultor, ficha.observacao)
      : bolhasBoasVindas(ficha.cliente_nome, ficha.vendedor_nome, telDoConsultor);

    if (opts.dry) {
      previa.push({
        id: ficha.id,
        cliente: String(ficha.cliente_nome || '—'),
        origem: String(ficha.created_by || '—'),
        consultor: String(ficha.vendedor_nome || '—'),
        bolhas,
      });
      enviadas++;
      if (atravessouANoite(Date.parse(String(ficha.created_at)), agora)) enviadasDaNoite++;
      continue;
    }

    // RESERVA antes de enviar. O tick roda no /process-messages e no /master, e o
    // /process-messages tem mais de um chamador. Com a flag gravada só DEPOIS do
    // envio, duas rodadas sobrepostas liam a mesma ficha vazia e as duas mandavam:
    // 8 fichas levaram as 5 bolhas duas vezes entre 15/08 e 14/09/2026. Agora a flag
    // só grava se ainda estiver vazia, e só manda a rodada que conseguiu gravar.
    const reservadaEm = new Date().toISOString();
    let ganhou = false;
    try {
      ganhou = await reservarFicha(ficha.id, reservadaEm);
    } catch (e) {
      // Sem conseguir reservar, não manda. A resposta pode ter se perdido com o UPDATE
      // já aplicado (504 do gateway): devolve pelo carimbo desta rodada, que só apaga
      // se foi mesmo esta rodada que gravou.
      await devolverFicha(ficha.id, reservadaEm);
      logger.error('solar-boas-vindas', 'reservar a ficha falhou, não envia nesta rodada', { id: ficha.id, erro: String(e) });
      erros++;
      continue;
    }
    if (!ganhou) continue;   // outra rodada já pegou esta ficha
    jaTocadas.add(ficha.id);
    if (jaTocadas.size > 500) jaTocadas.clear();

    // Humano já dentro da conversa: devolve a ficha e tenta no próximo tick.
    // Mesmo caminho de uma falha de envio, de propósito — boas-vindas atrasada
    // ainda serve; boas-vindas por cima da Giovanna é o que faz o cliente sumir.
    if (!(await podeFalarComLead(tel)).pode) {
      await registrarBloqueio(tel, 'solar-boas-vindas');
      jaTocadas.delete(ficha.id);
      await devolverFicha(ficha.id, reservadaEm);
      continue;
    }

    try {
      await sendHuman(tel, bolhas, 'io', { max: BOLHA_MAX, maxBolhas: BOLHA_TETO });
    } catch (e) {
      // Envio falhou: a ficha volta pra fila e o próximo tick tenta de novo enquanto
      // ela estiver dentro da janela. Falha vira retry, não buraco, como antes.
      jaTocadas.delete(ficha.id);
      await devolverFicha(ficha.id, reservadaEm);
      logger.error('solar-boas-vindas', 'falha ao enviar as boas-vindas', { id: ficha.id, erro: String(e) });
      erros++;
      continue;
    }
    enviadas++;
    if (atravessouANoite(Date.parse(String(ficha.created_at)), agora)) enviadasDaNoite++;
    // Só depois do envio: se ele falhasse, a outra ficha do mesmo número não pode
    // ser fechada sem ninguém ter recebido nada.
    telefonesDaRodada.add(chaveTel);

    // Carimbo pro teto da linha, e prova de envio pra varredura de reservas. O
    // supabase-js não rejeita em falha de escrita, devolve { error }: sem conferir o
    // error, a falha nunca aparecia no log.
    const nowIso = new Date().toISOString();
    const { error: erroCarimbo } = await supabase.from('system_state')
      .upsert({ key: `${SOLAR_BV_PREFIX}${ficha.id}`, value: { em: nowIso }, updated_at: nowIso }, { onConflict: 'key' });
    if (erroCarimbo) {
      logger.error('solar-boas-vindas', 'carimbo do teto da linha falhou', { id: ficha.id, erro: erroCarimbo.message });
    }
  }

  if (!opts.dry && candidatos > enviadas) {
    // Corte explícito: sem este log, "5 enviadas" pareceria cobertura completa
    // num lote em que 7 pessoas ficaram pra próxima rodada (ou pro esquecimento,
    // se envelhecerem além da janela antes dela chegar).
    logger.info('solar-boas-vindas',
      `${candidatos - enviadas} cadastro(s) ficaram pra próxima rodada (teto de ${MAX_POR_TICK})`);
  }
  if (esperandoAManha > 0 && !opts.dry) {
    logger.info('solar-boas-vindas', `${esperandoAManha} cadastro(s) esperam as 7h: a Duda não fala de madrugada (mais de 30 min depois da última ação do lead)`);
  }
  if (enviadas > 0 && !opts.dry) {
    logger.info('solar-boas-vindas', `${enviadas} cadastro(s) de solar receberam as boas-vindas`, { erros });
  }
  return { enviadas, perdidos, erros, ...(opts.dry ? { motivo: 'dry', previa } : {}) };
}

/**
 * Quem envelheceu ALÉM da janela sem receber nada — e não por decisão (status),
 * mas por falha de entrega.
 *
 * Existe porque foi assim que 87 pessoas passaram em branco por 30 dias: nada no
 * log dizia "não entreguei", só "entreguei 1". Silêncio parecia sucesso. Agora
 * cada rodada devolve o número na resposta do cron.
 *
 * Conta só a partir do piso de "daqui pra frente": o backlog de julho não é
 * perda deste agente, é decisão do dono.
 */
async function contarPerdidos(pisoDaJanela: string, dry = false): Promise<number> {
  try {
    const { data, error } = await supabaseGerador
      .from('agendamentos').select('id')
      .in('created_by', SOLAR_ORIGENS)
      .not('status', 'in', `(${STATUS_QUE_NAO_RECEBEM.join(',')})`)
      .is('boas_vindas_at', null)
      .gte('created_at', SOLAR_ENTREGA_AMPLA_INICIO)
      .lt('created_at', pisoDaJanela)
      .limit(200);
    if (error) throw error;
    const ids = (data ?? []).map((f: { id: number }) => Number(f.id)).sort((a: number, b: number) => a - b);
    // O alarme grita quando a LISTA muda, não a cada rodada. Antes a mesma linha
    // "12 cadastro(s)..." ia pro error_logs a cada ~2 minutos (682 por dia) sobre um
    // conjunto parado desde 11/09/2026: alarme que repete o tempo todo ninguém lê.
    // No dry só conta: gravar o estado aqui faria a próxima rodada real achar a lista
    // "já avisada" e engolir o alarme.
    if (!dry && await mudou(ALARME_PERDIDOS_KEY, ids.join(',')) && ids.length > 0) {
      logger.error('solar-boas-vindas',
        `${ids.length} cadastro(s) passaram da janela de ${JANELA_MS / 3600_000}h SEM receber as boas-vindas`, { ids });
    }
    return ids.length;
  } catch (err) {
    logger.error('solar-boas-vindas', 'contar perdidos falhou', err);
    return 0;
  }
}

const ALARME_PERDIDOS_KEY = 'solar_bv_alarme_perdidos';
const ALARME_RESERVA_KEY = 'solar_bv_alarme_reserva';
const AVISO_TETO_KEY = 'solar_bv_aviso_teto';
/** Reserva mais velha que isto sem carimbo de envio já não é envio em andamento. */
const RESERVA_SEM_ENVIO_MS = 15 * 60_000;

/**
 * Ficha marcada como recebida SEM envio confirmado.
 *
 * A flag é gravada ANTES do envio (a reserva). Se a função morre no meio do
 * sendHuman (limite de 300 s da Vercel, Z-API pendurada) ou se a resposta da reserva
 * se perde num 504, a ficha fica marcada, ninguém recebeu nada, e todo painel conta
 * como atendida. O carimbo solar_boasvindas_sent só é gravado DEPOIS do envio (em
 * 14/09/2026 ele casava com 90 de 90 fichas), então reserva com mais de 15 minutos sem
 * carimbo, e sem o marcador de telefone repetido, é envio que não se confirmou.
 *
 * Não desmarca sozinho: se o envio saiu e só o carimbo falhou, desmarcar mandaria as
 * bolhas de novo. Avisa, uma vez por lista, com os ids.
 */
async function conferirReservasSemEnvio(desde: string): Promise<void> {
  try {
    const ate = new Date(Date.now() - RESERVA_SEM_ENVIO_MS).toISOString();
    const { data, error } = await supabaseGerador
      .from('agendamentos').select('id')
      .in('created_by', SOLAR_ORIGENS)
      .gte('boas_vindas_at', desde)
      .lt('boas_vindas_at', ate)
      .limit(100);
    if (error) throw error;
    const ids = (data ?? []).map((f: { id: number }) => Number(f.id));

    let semEnvio: number[] = [];
    if (ids.length > 0) {
      const chaves = ids.flatMap((id: number) => [`${SOLAR_BV_PREFIX}${id}`, `${SOLAR_BV_DEDUP_PREFIX}${id}`]);
      const { data: marcas, error: erroMarcas } = await supabase
        .from('system_state').select('key').in('key', chaves);
      if (erroMarcas) throw erroMarcas;
      const existentes = new Set((marcas ?? []).map((m: { key: string }) => String(m.key)));
      semEnvio = ids
        .filter((id: number) => !existentes.has(`${SOLAR_BV_PREFIX}${id}`) && !existentes.has(`${SOLAR_BV_DEDUP_PREFIX}${id}`))
        .sort((a: number, b: number) => a - b);
      // A ABERTURA do quiz (agentes5040, 21/10) reserva boas_vindas_at e entrega pela fila de agenda da Duda, que carimba
      // ag5040_agenda_sent:<id>:abertura:<iso>. Enviada = esse carimbo; ainda na fila = ag5040_agenda_fila:<id>:abertura:<iso>
      // (a fila entrega de 2 em 2 min, mas segura em pausa humana ou linha caída). Nenhum dos dois é alarme; carimbo em 'reservado' ou 'falhou' é.
      // O mesmo vale para a CONFIRMAÇÃO (tipo `confirma`) do card do quiz de quem já tem posse viva da Duda (22/10): ela reserva boas_vindas_at e sai pela mesma fila. Os prefixos ficam
      // escritos aqui de propósito: importar o agendaEnvio traria o envio da agente para dentro deste arquivo.
      if (semEnvio.length > 0) {
        try {
          const daAbertura = await idsComAberturaNoEstado(semEnvio);
          semEnvio = semEnvio.filter((id: number) => !daAbertura.has(id));
        } catch (err) {
          // Sem conseguir ler os carimbos da abertura, o alarme sai como antes (na dúvida, acusa).
          logger.warn('solar-boas-vindas', 'ler os carimbos da abertura do quiz falhou, o alarme segue sem eles', err);
        }
      }
    }

    if (await mudou(ALARME_RESERVA_KEY, semEnvio.join(',')) && semEnvio.length > 0) {
      logger.error('solar-boas-vindas',
        `${semEnvio.length} ficha(s) marcadas como recebidas sem envio confirmado`, { ids: semEnvio });
    }
  } catch (err) {
    logger.error('solar-boas-vindas', 'conferir reservas sem envio falhou', err);
  }
}

/**
 * Dos ids, os que têm a abertura do quiz (ou a confirmação do card de quem já tem posse da Duda) ENVIADA (ag5040_agenda_sent com
 * value.estado === 'enviado') ou ainda na fila (ag5040_agenda_fila). Carimbo em 'reservado' (o envio pode ter morrido no meio) ou 'falhou' NÃO conta: esses o alarme acusa.
 * Erro de leitura LANÇA.
 */
async function idsComAberturaNoEstado(ids: number[]): Promise<Set<number>> {
  const achados = new Set<number>();
  for (let i = 0; i < ids.length; i += 25) {
    const lote = ids.slice(i, i + 25);
    const filtro = lote.flatMap((id) => ['abertura', 'confirma'].flatMap((tipo) => [`key.like.ag5040_agenda_sent:${id}:${tipo}:%`, `key.like.ag5040_agenda_fila:${id}:${tipo}:%`])).join(',');
    const { data, error } = await supabase.from('system_state').select('key, value').or(filtro);
    if (error) throw error;
    for (const m of (data ?? []) as Array<{ key: string; value?: { estado?: string } | null }>) {
      const achou = /^ag5040_agenda_(sent|fila):(\d+):(?:abertura|confirma):/.exec(String(m.key));
      if (!achou) continue;
      if (achou[1] === 'sent' && m.value?.estado !== 'enviado') continue;
      achados.add(Number(achou[2]));
    }
  }
  return achados;
}

/**
 * Guarda `assinatura` em system_state[chave] e diz se ela MUDOU desde a última vez.
 * É o que deixa um aviso sair uma vez por mudança em vez de uma vez por rodada.
 * Falha ao ler o estado conta como mudança: na dúvida, o aviso sai.
 */
async function mudou(chave: string, assinatura: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('system_state').select('value').eq('key', chave).maybeSingle();
  const anterior = error ? null : String((data?.value as { assinatura?: string } | null)?.assinatura ?? '');
  if (anterior === assinatura) return false;
  const agora = new Date().toISOString();
  const { error: erroGravar } = await supabase.from('system_state')
    .upsert({ key: chave, value: { assinatura, em: agora }, updated_at: agora }, { onConflict: 'key' });
  if (erroGravar) logger.warn('solar-boas-vindas', 'gravar estado do aviso falhou', { chave, erro: erroGravar.message });
  return true;
}

// ── A AGENTE DO QUIZ SOLAR: QUEM NÃO MARCOU (08/10/2026) ────────────────────
// Quem respondeu tudo e saiu sem escolher horário não tem ficha na agenda, só o
// lead em `leads_meta` (form_id quiz_solar), e por isso não passa pela rodada de
// cima, que lê `agendamentos`. Mesmo robô, mesmas travas: teto da linha, humano
// na conversa, telefone fora do padrão, e o carimbo
// `solar_boasvindas_sent:quiz_<lead>` que o teto já conta. Sai só depois de 30
// min (a pessoa pode estar terminando), das 8h às 20h, uma vez só.
//
// O CURIOSO (abaixo de 40 pontos) NÃO recebe nada no WhatsApp: ordem do Thiago
// em 08/10, "o WhatsApp não entra em contato, ele cai no cadastro como curioso e
// no final do quiz recebe o link de seguir o Instagram". Fica na aba Curiosos do
// Leads Solar, para um atendimento futuro.
// O carimbo é REIVINDICADO antes do envio (insert numa chave única): dois ticks
// lendo a mesma fila nunca mandam a mesma mensagem duas vezes. Falha de envio
// apaga o carimbo e a mensagem volta para a fila.

const QUIZ_LEAD_JANELA_MS = 24 * 3600_000;
const NAO_MARCOU_ESPERA_MS = 30 * 60_000;
const QUIZ_LEADS_POR_TICK = 3;

const horaBRT = (ms: number): number =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(new Date(ms)));

export type ResultadoQuizLeads = { enviadas: number; erros: number; motivo?: string; previa?: Array<{ lead: string; tipo: string; bolhas: string[] }> };

/** `solar_falei:<lead>` existe? Só `true` quando a leitura confirma; erro de leitura vale como "não" (segue como hoje). */
async function nilceJaFalou(lead: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.from('system_state').select('key').eq('key', `solar_falei:${lead}`).maybeSingle();
    return !error && !!data;
  } catch { return false; }
}

export async function runSolarQuizLeadsTick(opts: { dry?: boolean } = {}): Promise<ResultadoQuizLeads> {
  if (!opts.dry && desligado()) return { enviadas: 0, erros: 0, motivo: 'desligado' };
  const agora = Date.now();
  const { data, error } = await supabaseGerador.from('leads_meta')
    .select('lead_id, nome, whatsapp, cidade, field_data, agendado_id, consultor, created_time')
    .eq('form_id', 'quiz_solar')
    .is('agendado_id', null)
    .gte('created_time', new Date(agora - QUIZ_LEAD_JANELA_MS).toISOString())
    .order('created_time', { ascending: true })
    .limit(100);
  if (error) { logger.error('solar-boas-vindas', 'ler leads do quiz falhou', error); return { enviadas: 0, erros: 1, motivo: 'erro_leitura' }; }

  let enviadas = 0, erros = 0;
  const previa: NonNullable<ResultadoQuizLeads['previa']> = [];
  for (const l of (data ?? []) as Array<Record<string, any>>) {
    if (enviadas >= QUIZ_LEADS_POR_TICK) break;
    const campos = Array.isArray(l.field_data) ? l.field_data : [];
    const caminho = String(campos.find((c: any) => c?.name === 'Caminho')?.values?.[0] || '');
    if (caminho === 'curioso') continue;   // curioso não recebe WhatsApp (ver acima)
    const idade = agora - new Date(String(l.created_time)).getTime();
    if (idade < NAO_MARCOU_ESPERA_MS) continue;
    const h = horaBRT(agora);
    // 16/12/2026 (a Duda não fala de madrugada): este toque só sai depois de 30 min do fim do quiz, então vale a regra de solarEsperaNoturna.ts (7h às 21h);
    // a janela daqui, de 8h às 20h, é mais apertada e fica como está. O lead que passa das 20h espera até as 8h (no máximo 12 h, dentro das 24 h da leitura).
    if (h < 8 || h >= 20) continue;
    const tipo = 'nao_marcou';
    const tel = String(l.whatsapp || '').replace(/\D/g, '');
    if (!tel) continue;
    // AGENTES DA LINHA 5040 (Fase B): conversa que uma agente nova segura não recebe esta mensagem por
    // cima. Por lead; não cede o tick inteiro. Sem carimbo: nada é gravado ao pular.
    if (await cedeAAgente(tel)) continue;
    // 24/10/2026: a Nilce já falou com o cliente (tocou no "falei" do aviso)? Então a Duda não manda o "você não marcou".
    // Leitura que falha = envia como antes. Não grava nada ao pular.
    if (await nilceJaFalou(String(l.lead_id))) continue;
    const bolhas = bolhasNaoMarcouQuiz(l.nome, l.consultor, resumoDoLead(campos, l.cidade));
    const chave = `${SOLAR_BV_PREFIX}quiz_${l.lead_id}`;

    if (opts.dry) {
      const { data: ja } = await supabase.from('system_state').select('key').eq('key', chave).limit(1);
      if (!ja?.length) { previa.push({ lead: String(l.lead_id), tipo, bolhas }); enviadas++; }
      continue;
    }
    // Reivindica antes de enviar. Chave existente = já foi (ou outro tick está indo).
    const em = new Date().toISOString();
    // 27/10/2026: o claim do 1º CONTATO (`solar_quiz_1o:<lead>`) vem ANTES do claim de cima. O card de quem saiu sem marcar, quando fala, ganha
    // este mesmo claim (solarQuizAviso): quem ganha fala (o "não marcou" de 4 bolhas OU a abertura da Duda), nunca os dois. Já existe = o outro falou.
    const chave1o = `${CHAVE_PRIMEIRO_CONTATO}${l.lead_id}`;
    const { error: erro1o } = await supabase.from('system_state').insert({ key: chave1o, value: { tipo, em }, updated_at: em });
    if (erro1o) continue;
    const { error: erroClaim } = await supabase.from('system_state').insert({ key: chave, value: { tipo, em }, updated_at: em });
    if (erroClaim) { await supabase.from('system_state').delete().eq('key', chave1o).eq('updated_at', em); continue; }
    const devolver = async () => {
      await supabase.from('system_state').delete().eq('key', chave).eq('updated_at', em);
      await supabase.from('system_state').delete().eq('key', chave1o).eq('updated_at', em);
    };

    if (await estaBloqueado(tel)) continue;   // fica carimbado: nunca recebe
    if (!(await podeFalarComLead(tel)).pode) { await registrarBloqueio(tel, 'solar-quiz-lead'); await devolver(); continue; }
    if (!(await dentroDoTetoHorarioLinha({ transacional: true, pisoDia: 200 }))) { await devolver(); break; }
    try {
      await sendHuman(tel, bolhas, 'io', { max: BOLHA_MAX, maxBolhas: BOLHA_TETO });
      enviadas++;
    } catch (e) {
      erros++;
      await devolver();
      logger.error('solar-boas-vindas', 'falha ao mandar a mensagem do quiz', { lead: l.lead_id, tipo, erro: String(e) });
    }
  }
  if (enviadas && !opts.dry) logger.info('solar-boas-vindas', `${enviadas} mensagem(ns) do quiz para quem não marcou`);
  return { enviadas, erros, ...(opts.dry ? { motivo: 'dry', previa } : {}) };
}
