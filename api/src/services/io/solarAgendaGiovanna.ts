// ─────────────────────────────────────────────────────────────────────────────
// OS DOIS TOQUES DO DIA DA GIOVANNA E DA NILCE — bom dia às 7h e "oi" 5 minutos
// antes da ligação.
//
// Ordem do Thiago (11/09/2026), no mesmo dia em que 180 fichas de solar do
// Thiago, do Diego e da Nilce viraram agenda da Giovanna (15 ligações por dia
// útil, de 14/09 a 29/09): "todos esses clientes do dia irão receber um bom dia
// às 07:00" e um segundo toque 5 minutos antes do horário marcado.
//
// ── 15/09/2026: A NILCE ENTROU NAS MESMAS REGRAS ─────────────────────────────
// Ordem do Thiago: "nilce essa semana a partir de hoje 15/09 pra frente, nas
// mesmas regras da giovanna". No mesmo dia, 52 das 105 fichas da ação marcadas
// de 21 a 29/09 passaram pra ela, no mesmo dia e horário. O corte continua por
// NOME, agora uma lista (`DONAS`), e o bom dia se apresenta com o nome de QUEM
// VAI LIGAR: cliente da Nilce que lê "Sou a Giovanna" às 7h e atende a Nilce às
// 8h15 recebe uma promessa furada logo no primeiro contato.
//
// O volume da linha quase não muda com isso. A divisão não cria ligação nova,
// só troca o dono de metade delas; o que entra de verdade é a agenda que a Nilce
// já tinha dos leads novos, uns 2 ou 3 por dia.
//
// ── POR QUE UM MÓDULO NOVO, E NÃO O lembretesAgenda ──────────────────────────
// (O `lembretesAgenda.ts` foi apagado em 05/10/2026. O motivo abaixo segue valendo
// pra quem pensar em recriar uma régua única pra agenda inteira.)
// O `lembretesAgenda.ts` tinha quatro réguas escritas em cima de energia solar,
// e estava mudo desde 28/07 por ordem ("nenhum lead precisa de avisos — pode cessar
// todos"). Religar aquele switch acordava a régua pra TODA a agenda, e a mesma
// agenda atende eletroposto: foi assim que o lead #584 respondeu "não solicitei
// nenhum serviço de energia solar". Este módulo é o contrário disso — o corte é
// por NOME (`DONAS`) e por produto, e nada fora da carteira delas recebe nada.
//
// ── UMA BOLHA POR TOQUE, E ISSO É UMA DECISÃO DE SEGURANÇA ───────────────────
// O Thiago escreveu o bom dia em duas linhas, e a régua do eletroposto manda até
// 3 bolhas por toque. Aqui vai UMA, com a quebra de linha dentro: são 15 pessoas
// na mesma faixa de 15 minutos, e 15×2 = 30 mensagens numa hora é o mesmo formato
// que bloqueou a linha IO em 04/08/2026 (37 mensagens numa hora, teto de 12). Em
// uma bolha o contador do `lineThrottle` também passa a valer o que ele diz: ele
// conta TOQUES, então bolha dupla é volume que não aparece na conta.
//
// ── ANTI-BAN ────────────────────────────────────────────────────────────────
// Os dois toques são transacionais (a pessoa tem horário marcado HOJE), então
// furam a janela diurna de 09–20h — é assim que o bom dia das 7h existe, e é o
// mesmo caminho do `eletropostoAgenda`. O que eles NÃO furam é o teto da linha:
// cada envio carimba `solar_giovanna_sent:` no system_state do MAIN, prefixo que
// está em `BOT_SENT_PREFIXES`. Sem esse carimbo o módulo gastaria a linha sem
// aparecer na conta, que é como quase todo agente desta lista entrou nela: depois
// de uma queda. O prefixo manteve o nome antigo de propósito: trocar exigiria
// mexer no lineThrottle junto, e um lado sem o outro é exatamente esse buraco.
//
// O piso por hora é 18 porque o volume é LIMITADO PELA AGENDA (1 toque por
// reunião do dia, e o dia tem 15). Ele é maior que o piso do bom dia do
// eletroposto (10), e o contador da linha é COMPARTILHADO — então, na hora em que
// esta leva drena, o bom dia do eletroposto fica sem orçamento. Isso é aceito de
// propósito e é pequeno: a janela do EP vai até as 12h com 60 min de antecedência,
// e a agenda de eletroposto é de tarde. Se um dia as duas agendas encherem de
// manhã, o que se mexe é `SOLAR_GIOVANNA_TETO_HORA`, não a rajada.
//
// A drenagem é de 2 por tick. Com o tick de 2 min do /cron/process-messages, os
// 15 saem entre 07:00 e ~07:16, um por minuto. Não é rajada, e é isso que importa:
// o que derruba a linha é bloqueio e denúncia, e denúncia vem de rajada.
// Desde 15/09 (duas carteiras, 30 a 32 por dia) o que cresceu foi a JANELA, até
// as 11h, e não o ritmo; e o bom dia para em 14 na hora corrida pra sobrar vaga
// pro toque de 5 min.
//
// ── O QUE ELE NÃO FAZ ───────────────────────────────────────────────────────
//   • Não fala com ficha de eletroposto (corte por `ehOrigemEletroposto`).
//   • Não fala com ficha de quem não está em `DONAS`.
//   • Não fala com quem não está `agendado` (cancelado, sem interesse, não
//     atendido: quem teve desfecho não recebe "vou fazer seu atendimento").
//   • Não manda o bom dia a menos de 30 min da ligação — aí quem fala é o toque
//     de 5 minutos, e os dois juntos viram spam.
//   • Não manda o toque de 5 min pra quem RESPONDEU o bom dia (ordem do Thiago,
//     11/09). Quem respondeu já está em conversa e a dona da ficha já foi avisada
//     pelo `solarRespostas`; "Oi, como vai?" ali é o robô falando por cima de
//     gente — e ainda por cima é a mesma frase que a pessoa acabou de responder.
//     O sinal sai do inbox da própria linha (`wa_mensagens`), lido na hora do
//     envio: não dá pra decidir isso com o retrato do começo do dia.
//
// Kill-switch: SOLAR_GIOVANNA_OFF=1 (mata os dois toques das duas, sem deploy).
//
// ── 17/12/2026: O "OI" DE 5 MINUTOS VIROU A PERGUNTA "PODE CONFIRMAR A LIGAÇÃO?" (etapa 1) ───────────────────────────────────────────
// Ordem do dono: a Duda pergunta ao cliente, uns minutos antes do horário, "pode confirmar a ligação?", e SÓ quando ele confirma o
// consultor recebe a mensagem de ligar (a captura da resposta mora no vivo.ts, acaoConfirmarLigacao). Com o interruptor `confirma_ligacao`
// ligado (padrão), o toque de 5 min deixa de ser "Oi, como vai?" e passa a ser a pergunta, com a MESMA janela (10 min antes a 2 min depois),
// os mesmos cards (agora com o Diego, que já entrava pelo SOCIOS_COM_TOQUE) e as mesmas exclusões (card "agora" do quiz, MUDO, teste,
// eletroposto, atendido pela Nilce, resposta da Duda em curso, pausa humana, teto 18/h e 200/dia). Muda uma regra: quem já respondeu o bom dia
// TAMBÉM recebe a pergunta (ele já conversou com a Duda: variante A, sem apresentação). Grava a pendência `solar_confirma_pend:<card>:<quando>`
// ANTES de enviar (a pergunta sai uma vez por card e horário) e o carimbo `lembrete_5min_at` como sempre. Desligado, volta o "oi" de hoje.
// Cliente do Thiago não entra: a Duda fica calada nos leads dele (a consulta nem os lê).
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { sendHuman } from '../agents/zapiClient';
import { erroProvaQueNaoSaiu } from '../agentes5040/fichaEnvio';
import { podeFalarComLead, registrarBloqueio } from '../agents/whatsapp/pausaHumana';
import { dentroDoTetoHorarioLinha } from '../agents/whatsapp/lineThrottle';
import { chaveContato } from '../agents/whatsapp/silenciar';
import { cardSolarDaLista, lerCards, lerConversa, type ConversaLida } from '../agentes5040/contexto';
import { ehOrigemEletroposto } from '../agenda/origemEtiqueta';
import { caminhoDaFicha, ehCardMudo } from '../agenda/solarRota';
import { consultoraComArtigo, primeiroNomeParaCliente } from '../agentes5040/nomesParaCliente';
import { agendaFechadaNoIso } from '../agenda/agendaFechada';
import { INSTANCE_ID_IO } from './solarRespostas';
import { SOLAR_ORIGENS } from './solarBoasVindas';
import {
  PREFIXO_PENDENCIA, chaveConfirmou, chaveLigarDoDia, chavePendencia, confirmaLigacaoLigada, dentroDaJanelaDaResposta, dudaRecebeAResposta,
  perguntaDeConfirmacao, quandoIsoDoCard,
} from '../agentes5040/confirmaLigacao';

/**
 * A pergunta "vai te ligar às X" só vale para ligação: visita presencial e videochamada do quiz (caminhoDaFicha) seguem com o "oi" de sempre.
 * Giovanna e Nilce: card sem a marca do quiz vale como ligação. Diego (sócio): só com a marca do quiz E o caminho 'ligacao'; sem marca, o "oi".
 */
const ehCardDeLigacao = (f: { observacao?: unknown; vendedor_nome?: string | null }): boolean => {
  const c = caminhoDaFicha(f.observacao);
  if (SOCIOS_COM_TOQUE.includes(String(f.vendedor_nome))) return c === 'ligacao';
  return c === null || c === 'ligacao';
};

/** De quem são as carteiras. Corte por NOME, igual ao `ehSocio` do agendaFechada:
 *  quando a regra é sobre uma pessoa, o corte é o nome dela. A Nilce entrou em
 *  15/09/2026. */
export const DONAS = ['Giovanna', 'Nilce'];
/** Os sócios entram desde 23/11/2026 (o solar é dividido por conta de luz e eles recebem lead), mas SÓ com card de origem solar
 *  (`SOLAR_ORIGENS`), nunca pelo nome: o Thiago e o Diego têm eletroposto e card de gente, que nunca recebem este bom dia. */
export const SOCIOS_DO_SOLAR = ['Thiago', 'Diego'];
/** Quem recebe toque do tick (bom dia e "oi" de 5 min ao cliente). O Thiago FICA DE FORA desde 16/12/2026 (ordem do dono): a 1ª mensagem do lead dele sai do
 *  WhatsApp pessoal dele, pelo assistente Thiago IA, e o cliente não pode receber mensagem de dois números. */
export const SOCIOS_COM_TOQUE = SOCIOS_DO_SOLAR.filter(n => n !== 'Thiago');
export const DONOS_DO_TICK = [...DONAS, ...SOCIOS_COM_TOQUE];

const TZ = 'America/Sao_Paulo';
const INSTANCE = 'io' as const;

/** Carimbo do teto da linha. Tem que estar em `BOT_SENT_PREFIXES` do lineThrottle,
 *  senão este agente gasta a linha sem aparecer na conta. */
export const SOLAR_GIOVANNA_PREFIX = 'solar_giovanna_sent:';

// ── A COPY ───────────────────────────────────────────────────────────────────
// 17/12/2026 (caso real do Mauro): a Duda abriu a conversa ("Sou a Duda... Nilce te liga hoje às 14h50") e, na manhã seguinte,
// o bom dia se apresentou de novo como "Giovanna da energia solar", e o lembrete era só "Oi, como vai?". Parecia telemarketing.
// Agora: quem JÁ recebeu fala da Duda nesta linha não ouve uma segunda apresentação; o bom dia e o lembrete dizem o nome do
// cliente, a hora e quem liga. Quem a Duda nunca falou segue com o bom dia da consultora, agora com nome e hora.

/** A hora do card em Brasília, no jeito de falar: "14h50", "9h". */
function horaFalada(iso: string | null | undefined): string {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return '';
  const d = new Date(t - 3 * 3_600_000);
  const m = d.getUTCMinutes();
  return `${d.getUTCHours()}h${m ? String(m).padStart(2, '0') : ''}`;
}

export type OpcoesBomDia = {
  /** Nome do cliente como veio na ficha (a bolha limpa e capitaliza; inválido vira bom dia sem nome). */
  nome?: string | null;
  /** O horário do card (ISO). Sem ele a bolha não cita a hora. */
  quando?: string | null;
  /** A Duda já falou com este cliente nesta linha: o bom dia não se apresenta de novo. */
  dudaJaFalou?: boolean;
};

/** Bom dia das 7h. Uma bolha (ver o cabeçalho).
 *  - A Duda já falou: "Bom dia, Mauro! Hoje às 14h50 a Nilce te liga pra entender sua conta." (sem apresentação)
 *  - A Duda nunca falou: o bom dia da consultora, com nome e hora (duas linhas, uma bolha). */
export const bolhaBomDia = (dona: string, o: OpcoesBomDia = {}): string => {
  const n = primeiroNomeParaCliente(o.nome);
  const hora = horaFalada(o.quando);
  if (o.dudaJaFalou) {
    return `Bom dia${n ? `, ${n}` : ''}!${hora ? ` Hoje às ${hora} ${consultoraComArtigo(dona)} te liga pra entender sua conta.` : ` ${consultoraComArtigo(dona, { maiuscula: true })} te liga hoje pra entender sua conta.`}`;
  }
  return `Oi${n ? `, ${n}` : ''}, como vai?\nSou ${consultoraComArtigo(dona)} da energia solar.${hora ? ` Hoje às ${hora} vou` : ' Vou'} fazer seu atendimento e trazer a melhor solução.`;
};

/** O "oi" de 5 minutos de sempre (ordem do Thiago, 11/09/2026). É o que sai quando a pergunta de confirmação não vale (interruptor `confirma_ligacao`
 *  desligado, visita presencial e videochamada) e a Duda ainda não falou com o cliente. Com a Duda já na conversa e card de ligação, vale `bolhaCincoMin`. */
export const BOLHA_CINCO_MIN = 'Oi, como vai?';

/** Toque de 5 minutos antes, só para ligação e só depois de a Duda já ter falado com o cliente: "Mauro, a Nilce te liga daqui a 5 minutos." SÓ vai pra quem não respondeu o bom dia (ordem do
 *  Thiago, 11/09/2026) — ver `quemFalouDepoisDoBomDia`. A janela do toque vai de 10 min antes a 2 min depois da hora, então o
 *  prazo dito é o que falta de verdade (arredondado), nunca um "5 minutos" fixo que seria mentira aos 10 minutos. */
export const bolhaCincoMin = (dona: string, nome: string | null | undefined, minutosAteLigar: number = 5): string => {
  const n = primeiroNomeParaCliente(nome);
  const m = Math.round(minutosAteLigar);
  const prazo = m <= 0 ? 'agora' : m === 1 ? 'daqui a 1 minuto' : `daqui a ${Math.min(m, 10)} minutos`;
  return `${n ? `${n}, ${consultoraComArtigo(dona)}` : consultoraComArtigo(dona, { maiuscula: true })} te liga ${prazo}.`;
};

/** Há quanto tempo, no máximo, uma fala da Duda ainda conta como "acabou de falar": o bom dia não sai por cima (3 h). */
const FALA_DA_DUDA_RECENTE_MS = 3 * 3_600_000;
/** O quiz marca a abertura da Duda como pendente (boas_vindas_at nulo) por até isto depois de o card nascer. */
const ABERTURA_PENDENTE_MS = 3 * 3_600_000;
/** O texto do nosso próprio bom dia de outro dia não é "fala da Duda". */
const ehNossoBomDia = (t: string | null | undefined): boolean => /da energia solar/i.test(String(t ?? '')) && /atendimento/i.test(String(t ?? ''));

// ── Janelas ──────────────────────────────────────────────────────────────────
/** O bom dia sai a partir das 7h. Janela e não horário cravado: o tick atrasa, e
 *  o teto da linha pode segurar alguém pro tick seguinte. Vai até as 11h desde
 *  15/09/2026: com a Nilce as duas carteiras somam 30 a 32 ligações por dia, e a
 *  18 por hora, num contador que o eletroposto também gasta, a janela de 7 às 9h
 *  só cabia umas 27. Quem ficava de fora eram as ligações da tarde. A fila é por
 *  horário da ligação, então quem liga cedo continua recebendo primeiro, e a copy
 *  não fala de hora, então às 10h ela ainda faz sentido. */
const MANHA = { de: 7, ate: 11 };
/** Nunca a menos disto da ligação: aí quem fala é o toque de 5 minutos. */
const MANHA_ANTECEDENCIA_MIN = 30;
const MANHA_POR_TICK = 2;

/** Minutos que faltam pra ligação. Largo de propósito nas duas pontas: o tick é
 *  de 2 min mas atrasa, e um "oi" 1 minuto depois da hora ainda é melhor que
 *  nenhum. */
const MIN_5MIN = { de: -2, ate: 10 };
const CINCO_POR_TICK = 2;

/** Piso do teto da linha. Volume limitado pela agenda (1 toque por reunião). */
const TETO_HORA = Number(process.env.SOLAR_GIOVANNA_TETO_HORA || 18);
const TETO_DIA = Number(process.env.SOLAR_GIOVANNA_TETO_DIA || 200);
/** Vagas por hora que o bom dia NÃO usa, guardadas pro toque de 5 min. Com a
 *  janela até as 11h a leva da manhã enche a hora corrida por mais tempo, e o
 *  "oi" das 08:45 já ficava segurado assim (simulado em 15/09). O toque tem hora
 *  marcada; o bom dia espera o tick seguinte. 4 = duas ligações por meia hora
 *  vezes duas donas. */
const RESERVA_CINCO_MIN_HORA = 4;
const TETO_HORA_BOM_DIA = Math.max(1, TETO_HORA - RESERVA_CINCO_MIN_HORA);

/** Freio de rajada do tick inteiro, somando os dois toques. */
const MAX_TOQUES_POR_TICK = 4;

export const desligado = (): boolean => (process.env.SOLAR_GIOVANNA_OFF || '').trim() === '1';

// ── datas em Brasília ────────────────────────────────────────────────────────
const fmtYmd = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
});
/** Dia (YYYY-MM-DD) em Brasília. */
export const diaBRT = (d: Date | string | number): string => fmtYmd.format(new Date(d));

/** Hora cheia em Brasília. -03:00 fixo: o Brasil não tem horário de verão. */
function horaBrasilia(now: Date = new Date()): number {
  return new Date(now.getTime() - 3 * 60 * 60 * 1000).getUTCHours();
}

/** Chave de telefone igual à do CRM e à do solarRespostas: tira o 55, DDD +
 *  últimos 8 (ignora o 9º dígito, que varia entre as fontes). */
function telKey(raw: string | null | undefined): string | null {
  const d = String(raw || '').replace(/\D/g, '').replace(/^55/, '');
  if (d.length < 10) return null;
  return d.slice(0, 2) + d.slice(-8);
}

/**
 * Quem falou com a linha e QUANDO (a mensagem mais recente de cada telefone),
 * a partir do bom dia mais antigo do dia.
 *
 * É isto que decide quem NÃO recebe o toque de 5 minutos: quem respondeu o bom
 * dia já está em conversa, e a dona da ficha já foi avisada pelo `solarRespostas`.
 * Mandar "Oi, como vai?" por cima é o robô falando em cima de gente — e é a
 * mesma frase que a pessoa acabou de responder.
 *
 * Devolve `null` quando a leitura falha, e o chamador trata isso como CEGUEIRA:
 * nenhum toque de 5 min sai nesta rodada. É a mesma escolha do `manhaCega` do
 * eletropostoAgenda — na dúvida entre calar e falar por cima, cala. A janela do
 * toque tem ~6 ticks, então um erro passageiro não custa a mensagem.
 */
async function quemFalouDepoisDoBomDia(comBomDia: Ficha[]): Promise<Map<string, string> | null> {
  if (!comBomDia.length) return new Map();
  const piso = comBomDia.map(f => String(f.bomdia_at)).sort()[0];
  const { data, error } = await supabase
    .from('wa_mensagens')
    .select('telefone, momment')
    .eq('from_me', false)
    .eq('is_group', false)
    .eq('instancia', INSTANCE_ID_IO)
    .gte('momment', piso)
    .limit(1000);
  if (error) {
    logger.error('solar-giovanna', 'ler o inbox da linha falhou — nenhum toque de 5 min nesta rodada', error);
    return null;
  }
  const ultima = new Map<string, string>();
  for (const m of data ?? []) {
    const k = telKey((m as { telefone?: string }).telefone);
    if (!k) continue;
    const quando = String((m as { momment?: unknown }).momment ?? '');
    if (!quando) continue;
    const atual = ultima.get(k);
    if (!atual || quando > atual) ultima.set(k, quando);
  }
  return ultima;
}

// ── a resposta da Duda saindo (03/11/2026) ──────────────────────────────────────
/** O carimbo da resposta das agentes da 5040 a uma fala do lead (agendaEnvio.PREFIXO_CARIMBO_AGENTES; aqui literal para não puxar o robô da agenda). */
const CARIMBO_RESPOSTA = 'ag5040_sent:';
const RESPOSTA_FRESCA_MS = 5 * 60_000;
const FALA_NOSSA_RECENTE_MS = 2 * 60_000;
const FALA_DO_LEAD_RECENTE_MS = 10 * 60_000;
const FALAS_DO_LEAD_LIDAS = 5;

/**
 * Uma resposta da Duda (ou de outra agente) a este contato está saindo AGORA? Então o bom dia e o "oi" esperam 1 tick, para não
 * cair colados na resposta (o cliente leria duas mensagens quase juntas). Só ESPERA, nunca descarta e nunca grava nada.
 * Verdadeiro se acontecer qualquer um destes:
 *   - uma das últimas 5 falas do lead (dos últimos 10 min) tem o carimbo `ag5040_sent:<id>:1` reservado há menos de 5 min;
 *   - o mesmo carimbo está `enviado` há menos de 5 min (o updated_at é o da reserva) e ainda não há fala nossa com momment >= o da fala
 *     do lead (o webhook não trouxe a bolha para a wa_mensagens; compara dentro da própria tabela);
 *   - uma fala nossa chegou há menos de 2 min.
 * Leitura que falha (chave inválida, conversa incompleta, erro): falso, o toque sai como sempre.
 */
/** A conversa do contato na linha IO, lida UMA vez. null = não deu para ler (chave inválida, conversa incompleta ou erro): quem usa trata como "não sei". */
async function conversaDoContato(tel: string): Promise<ConversaLida | null> {
  try {
    const ck = chaveContato(tel);
    if (!ck) return null;
    const conversa = await lerConversa(ck);
    return conversa.completa ? conversa : null;
  } catch {
    return null;
  }
}

/** A mesma conferência de respostaEmCurso, sobre uma conversa já lida. */
async function respostaSaindoNa(conversa: ConversaLida, agora: number): Promise<boolean> {
  try {
    const ms = (m: { momment: string }): number => Date.parse(m.momment);
    if (conversa.msgs.some(m => m.from_me && Number.isFinite(ms(m)) && agora - ms(m) < FALA_NOSSA_RECENTE_MS)) return true;
    const leads = conversa.msgs.filter(m => !m.from_me && Number.isFinite(ms(m)) && agora - ms(m) < FALA_DO_LEAD_RECENTE_MS).slice(-FALAS_DO_LEAD_LIDAS);
    for (const m of leads) {
      const { data, error } = await supabase.from('system_state').select('key, value, updated_at').eq('key', `${CARIMBO_RESPOSTA}${m.id}:1`).maybeSingle();
      if (error) continue;
      const r = data as { value?: { estado?: string; em?: string } | null; updated_at?: string } | null;
      const estado = r?.value?.estado;
      if (estado === 'reservado') {
        const desde = Date.parse(String(r?.value?.em ?? r?.updated_at ?? ''));
        if (Number.isFinite(desde) && agora - desde < RESPOSTA_FRESCA_MS) return true;
      } else if (estado === 'enviado') {
        const desde = Date.parse(String(r?.updated_at ?? ''));
        if (Number.isFinite(desde) && agora - desde < RESPOSTA_FRESCA_MS && !conversa.msgs.some(x => x.from_me && ms(x) >= ms(m))) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export async function respostaEmCurso(tel: string, agora: number = Date.now()): Promise<boolean> {
  const conversa = await conversaDoContato(tel);
  return conversa ? respostaSaindoNa(conversa, agora) : false;
}

/** Falas da Duda (robô da linha) nesta conversa, sem contar o nosso próprio bom dia de outro dia. */
const falasDaDuda = (conversa: ConversaLida | null) =>
  (conversa?.msgs ?? []).filter(m => m.from_me && m.autor === 'robo' && !ehNossoBomDia(m.texto));

/** A Duda já falou com este cliente nesta linha (abertura ou conversa), em qualquer data. */
export const dudaJaFalouNa = (conversa: ConversaLida | null): boolean => falasDaDuda(conversa).length > 0;

/** A Duda falou com este cliente há menos de 3 h: o bom dia não sai por cima. */
export const dudaFalouHaPouco = (conversa: ConversaLida | null, agora: number): boolean =>
  falasDaDuda(conversa).some(m => { const t = Date.parse(m.momment); return Number.isFinite(t) && agora - t < FALA_DA_DUDA_RECENTE_MS && agora - t > -60_000; });

/** Minutos de Brasília até as 11h (a borda da janela do bom dia). Negativo = já passou. */
const minutosAteFimDaManha = (agora: number): number => {
  const d = new Date(agora - 3 * 3_600_000);
  return MANHA.ate * 60 - (d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60);
};

// ── a pergunta "pode confirmar a ligação?" (etapa 1, 17/12/2026) ─────────────────────────────────────────────────────────────────────
/** Já existe mensagem do cliente ou nossa para este telefone? Sim = variante A (sem apresentação). Na dúvida (leitura que falha) também A: nunca finge primeiro contato. */
async function jaHouveConversa(f: Ficha, tel: string): Promise<boolean> {
  if (f.bomdia_at) return true;
  try {
    const ck = chaveContato(tel);
    if (!ck) return true;
    const c = await lerConversa(ck);
    return !c.completa || c.msgs.length > 0;
  } catch {
    return true;
  }
}

/** Reserva a pendência por INSERT: uma pergunta por card e horário. 'ja_existe' = já saiu; 'erro' = não manda sem a pendência gravada. */
async function reservarPendencia(chave: string, valor: Record<string, unknown>, agoraIso: string): Promise<'reservada' | 'ja_existe' | 'erro'> {
  try {
    const { error } = await supabase.from('system_state').insert({ key: chave, value: { ...valor, em: agoraIso }, updated_at: agoraIso });
    if (!error) return 'reservada';
    return String((error as { code?: string }).code ?? '') === '23505' ? 'ja_existe' : 'erro';
  } catch {
    return 'erro';
  }
}

/**
 * (d) Pergunta que ficou sem confirmação: passada a janela de 40 min depois do horário, sem `solar_confirmou` e sem "ligar agora" do dia,
 * registra UMA vez no log e marca a pendência. Nada vai ao consultor e nenhum status muda. Nunca lança; leitura que falha = nada.
 */
export async function registrarSemConfirmacao(agoraMs: number): Promise<number> {
  try {
    const desde = new Date(agoraMs - 6 * 3_600_000).toISOString();
    const { data, error } = await supabase.from('system_state').select('key, value').like('key', `${PREFIXO_PENDENCIA}%`).gte('updated_at', desde).limit(100);
    if (error || !Array.isArray(data)) return 0;
    const vencidas: Array<{ key: string; value: Record<string, unknown>; cardId: number; quandoIso: string }> = [];
    for (const r of data as Array<{ key: string; value?: Record<string, unknown> | null }>) {
      if (r.value?.sem_confirmacao_em || r.value?.resolvida_em) continue;
      const resto = String(r.key).slice(PREFIXO_PENDENCIA.length);
      const i = resto.indexOf(':');
      const cardId = Number(resto.slice(0, i)), quandoIso = resto.slice(i + 1);
      if (!Number.isFinite(cardId) || i < 0) continue;
      const q = Date.parse(quandoIso);
      if (!Number.isFinite(q) || dentroDaJanelaDaResposta(quandoIso, agoraMs) || agoraMs < q) continue;   // ainda vale ou o horário nem chegou
      vencidas.push({ key: r.key, value: r.value ?? {}, cardId, quandoIso });
    }
    if (!vencidas.length) return 0;
    const chaves = vencidas.flatMap(v => [chaveConfirmou(v.cardId, v.quandoIso), chaveLigarDoDia(v.cardId, diaBRT(v.quandoIso))]);
    const { data: achadas, error: e2 } = await supabase.from('system_state').select('key').in('key', chaves);
    if (e2) return 0;
    const existentes = new Set((achadas ?? []).map((x: { key: string }) => x.key));
    const agoraIso = new Date(agoraMs).toISOString();
    let semConfirmacao = 0;
    for (const v of vencidas) {
      const resolvida = existentes.has(chaveConfirmou(v.cardId, v.quandoIso)) || existentes.has(chaveLigarDoDia(v.cardId, diaBRT(v.quandoIso)));
      if (!resolvida) {
        semConfirmacao++;
        logger.info('solar-giovanna', `confirma_ligacao: o cliente do card ${v.cardId} não confirmou a ligação; nada foi ao consultor e o card não mudou`, { card: v.cardId, quando: v.quandoIso });
      }
      await supabase.from('system_state').update({ value: { ...v.value, ...(resolvida ? { resolvida_em: agoraIso } : { sem_confirmacao_em: agoraIso }) } }).eq('key', v.key)
        .then(undefined, (e: unknown) => logger.warn('solar-giovanna', 'marcar a pendência vencida falhou', { erro: String(e) }));
    }
    return semConfirmacao;
  } catch (e) {
    logger.warn('solar-giovanna', 'olhar as pendências vencidas falhou', { erro: String(e) });
    return 0;
  }
}

/** Algum dos cards já tem uma pendência `solar_confirma_pend:<card>:*` (a pergunta já saiu, em qualquer horário)? Leitura que falha: sim (na dúvida não pergunta de novo). */
async function outrosComPendencia(ids: number[]): Promise<boolean> {
  for (const id of ids) {
    try {
      const { data, error } = await supabase.from('system_state').select('key').like('key', `${PREFIXO_PENDENCIA}${id}:%`).limit(1);
      if (error) return true;
      if ((data ?? []).length) return true;
    } catch {
      return true;
    }
  }
  return false;
}

type Ficha = {
  id: number;
  cliente_nome: string | null;
  cliente_telefone: string | null;
  vendedor_nome: string | null;
  quando: string | null;
  status: string;
  created_by: string | null;
  bomdia_at: string | null;
  lembrete_5min_at: string | null;
  observacao?: string | null;
  created_at?: string | null;
  /** Carimbo da abertura da Duda (quiz). Nulo no card do quiz = a abertura ainda não saiu. */
  boas_vindas_at?: string | null;
};

export type ToquePrevisto = {
  id: number; cliente: string; dona: string; toque: 'bom_dia' | '5min'; quando: string; bolha: string;
};

export type ResultadoSolarGiovanna = {
  ok: true;
  motivo?: string;
  candidatos: number;
  bom_dia: number;
  cinco_min: number;
  /** Não receberam o toque de 5 min porque responderam o bom dia. */
  ja_responderam: number;
  segurados_pelo_teto: number;
  /** Seguraram o toque por 1 tick porque a resposta da Duda ao lead estava saindo (respostaEmCurso). Nada é gravado. */
  esperando_resposta: number;
  erros: number;
  previa?: ToquePrevisto[];
};

const zero = (motivo?: string): ResultadoSolarGiovanna => ({
  ok: true, ...(motivo ? { motivo } : {}),
  candidatos: 0, bom_dia: 0, cinco_min: 0, ja_responderam: 0, segurados_pelo_teto: 0, esperando_resposta: 0, erros: 0,
});

/** O card do "agora" do quiz solar: a 1ª linha da observação é `LP SOLAR QUIZ · AGORA`. */
const ehCardAgora = (f: Ficha): boolean => /^LP SOLAR QUIZ · AGORA/i.test(String(f.observacao ?? ''));
const JANELA_AGORA_MS = 15 * 60_000;

/** Os cards que NÃO levam o "oi" de 5 min por causa do quiz solar. Nunca lança; leitura falha = ninguém é tirado. */
export async function semOiDoQuiz(fichas: Ficha[]): Promise<Set<number>> {
  const fora = new Set<number>();
  try {
    const porChave = new Map<string, Ficha[]>();
    for (const f of fichas) {
      const quando = Date.parse(String(f.quando)), criado = Date.parse(String(f.created_at ?? ''));
      if (ehCardAgora(f) && Number.isFinite(quando) && Number.isFinite(criado) && quando - criado < JANELA_AGORA_MS) { fora.add(f.id); continue; }
      const k = telKey(f.cliente_telefone);
      if (k) porChave.set(`solar_falei:quiz_${k}`, [...(porChave.get(`solar_falei:quiz_${k}`) ?? []), f]);
    }
    if (porChave.size) {
      const { data, error } = await supabase.from('system_state').select('key, value, updated_at').in('key', [...porChave.keys()]);
      if (error) throw error;
      const agora = Date.now();
      for (const r of (data ?? []) as Array<{ key: string; value?: { em?: string } | null; updated_at?: string }>) {
        const em = Date.parse(String(r.value?.em ?? r.updated_at ?? ''));
        // O "falei" só vale se foi gravado DEPOIS de o card nascer e há menos de 24 h: o de outro dia não corta o "oi" de hoje.
        if (!Number.isFinite(em) || agora - em >= 24 * 3_600_000) continue;
        for (const f of porChave.get(r.key) ?? []) {
          const criado = Date.parse(String(f.created_at ?? ''));
          if (Number.isFinite(criado) && em > criado) fora.add(f.id);
        }
      }
    }
  } catch (err) {
    logger.warn('solar-giovanna', 'ler o falei do quiz falhou, o oi de 5 min segue como antes', { erro: String(err) });
    return new Set<number>();
  }
  return fora;
}

/**
 * Um tick dos dois toques. `dry` decide tudo e não manda nada — é assim que se
 * confere a copy contra ficha real sem tocar em ninguém.
 */
export async function runSolarAgendaGiovannaTick(
  opts: { dry?: boolean } = {},
): Promise<ResultadoSolarGiovanna> {
  const dry = !!opts.dry;
  if (!dry && desligado()) return zero('desligado');

  const agora = Date.now();
  const hojeBRT = diaBRT(agora);
  // Etapa 1 da confirmação da ligação (17/12/2026): ligado (padrão), o toque de 5 min é a pergunta "pode confirmar a ligação?".
  const confirma = await confirmaLigacaoLigada();
  if (confirma && !dry && horaBrasilia() >= 7 && horaBrasilia() < 21) await registrarSemConfirmacao(agora);

  // Só a agenda DELAS, só o que ainda está de pé, e só de hoje pra frente (o
  // recorte de -15 min existe pro toque de 5 min sobreviver a um tick atrasado).
  // O fim do dia sai do próprio filtro em JS: um `lte` em ISO erraria a virada.
  const { data, error } = await supabaseGerador
    .from('agendamentos')
    .select('id, cliente_nome, cliente_telefone, vendedor_nome, quando, status, created_by, bomdia_at, lembrete_5min_at, observacao, created_at, boas_vindas_at')
    // O sócio só entra com card de origem solar: o filtro vai na consulta, senão os cards de eletroposto deles (muitos) ocupariam as 200 linhas.
    .or(`vendedor_nome.in.(${DONAS.join(',')}),and(vendedor_nome.in.(${SOCIOS_COM_TOQUE.join(',')}),created_by.in.(${SOLAR_ORIGENS.join(',')}))`)
    .eq('status', 'agendado')
    .gte('quando', new Date(agora - 15 * 60 * 1000).toISOString())
    .order('quando', { ascending: true })
    .limit(200);

  if (error) {
    logger.error('solar-giovanna', 'ler a agenda falhou', error);
    return { ...zero('erro_leitura'), erros: 1 };
  }

  // Só reunião de HOJE, nunca ficha de eletroposto (elas não atendem essa linha),
  // e o corte por dona refeito aqui: é o nome dela que vai dentro da bolha, então
  // uma ficha de outra pessoa que escapasse da consulta sairia assinada errado.
  const fichas = ((data ?? []) as Ficha[]).filter(f =>
    !!f.quando && diaBRT(f.quando) === hojeBRT && !ehOrigemEletroposto(f.created_by)
    && f.created_by !== 'lp_solar_teste'   // a sonda do quiz (24/10/2026) nunca recebe toque
    && !ehCardMudo(f.observacao)   // card de quem saiu do quiz sem marcar e não pode ser abordado (27/10/2026): sem bom dia e sem "oi" de 5 min, mesmo se os carimbos forem zerados
    && (DONAS.includes(String(f.vendedor_nome))
      // Sócio (23/11/2026): só card de origem solar, e nunca em dia de agenda fechada (eles estão fora).
      || (SOCIOS_COM_TOQUE.includes(String(f.vendedor_nome)) && SOLAR_ORIGENS.includes(String(f.created_by)) && !agendaFechadaNoIso(f.quando))));

  if (!fichas.length) return { ...zero('nada_hoje'), ...(dry ? { previa: [] } : {}) };

  const hora = horaBrasilia();
  const naJanelaDaManha = hora >= MANHA.de && hora < MANHA.ate;

  // Quem está na janela dos 5 minutos AGORA e já levou o bom dia. Só por causa
  // deles é que vale ler o inbox — numa rodada sem ninguém nessa faixa (que é a
  // maioria delas) o módulo não encosta na tabela de mensagens.
  const naJanelaDos5 = (f: Ficha) => {
    if (f.lembrete_5min_at || !f.quando) return false;
    const m = (new Date(f.quando).getTime() - agora) / 60_000;
    return m <= MIN_5MIN.ate && m >= MIN_5MIN.de;
  };
  // Quem recebe a PERGUNTA no lugar do "oi" (17/12/2026): só card de ligação (nunca visita ou vídeo do quiz) cuja resposta a Duda recebe (a Duda
  // atende o lead e a conversa não tem outra dona). Quem respondeu o bom dia TAMBÉM a recebe. Todo o resto segue com o "oi" de sempre.
  const perguntam = new Set<number>();
  /** Cards que NÃO levam a pergunta: o card que a captura lê (cardSolarDaLista) é outro da mesma pessoa que está na agenda de hoje, ou a pergunta/o toque do telefone já saiu. Ficam quietos. */
  const semPerguntaDuplicada = new Set<number>();
  if (confirma) {
    const fichasDeHoje = new Map(fichas.map(x => [x.id, x]));
    for (const f of fichas.filter(naJanelaDos5)) {
      if (!ehCardDeLigacao(f)) continue;
      const telF = String(f.cliente_telefone || '').replace(/\D/g, '');
      if (!(await dudaRecebeAResposta(telF))) continue;
      // A captura do "sim" procura a pendência no card que a Duda enxerga como o do solar (o mais novo não cancelado, que não seja de eletroposto):
      // a pergunta só sai nesse card. Outro card da mesma pessoa que também está na agenda de hoje só fecha o carimbo (sem 2ª pergunta);
      // leitura que falha, ou o escolhido não ser um card de hoje, deixa o "oi" de sempre.
      const chaveF = chaveContato(telF);
      if (!chaveF) continue;
      let escolhido: number | null = null;
      try { escolhido = cardSolarDaLista(await lerCards(chaveF))?.id ?? null; } catch { continue; }
      if (escolhido === f.id) {
        // Entre rodadas: outro card do mesmo telefone que já tem pendência ou toque de 5 min de hoje (a pergunta ou o "oi" já saiu).
        const kF = telKey(f.cliente_telefone);
        const outros = fichas.filter(x => x.id !== f.id && kF && telKey(x.cliente_telefone) === kF);
        const jaTocado = outros.some(x => x.lembrete_5min_at && diaBRT(x.lembrete_5min_at) === hojeBRT) || (await outrosComPendencia(outros.map(x => x.id)));
        if (jaTocado) semPerguntaDuplicada.add(f.id); else perguntam.add(f.id);
      } else if (escolhido !== null && fichasDeHoje.has(escolhido)) {
        semPerguntaDuplicada.add(f.id);
      }
    }
  }
  const precisamDoInbox = fichas.filter(f => naJanelaDos5(f) && !!f.bomdia_at && !perguntam.has(f.id) && !semPerguntaDuplicada.has(f.id));
  const falou = precisamDoInbox.length ? await quemFalouDepoisDoBomDia(precisamDoInbox) : new Map<string, string>();
  /** Leitura do inbox falhou: nesta rodada ninguém recebe o toque de 5 min. */
  const cegoParaRespostas = falou === null;

  // 24/10/2026 (quiz solar): o "oi" de 5 min NÃO sai para o card do "agora" criado menos de 15 min antes do horário (a Nilce já
  // foi avisada e o cliente já recebeu a confirmação) nem para quem a Nilce já marcou como atendido (`solar_falei:<lead>`).
  // Só tira mensagem: se a leitura falhar, segue como antes.
  const semOi = await semOiDoQuiz(fichas.filter(naJanelaDos5));

  // No máximo 1 bom dia por telefone por dia (23/11/2026): quem já levou o bom dia hoje, em qualquer card, não leva outro por cima.
  const bomDiaDeHoje = new Set<string>();
  for (const f of fichas) {
    const k = telKey(f.cliente_telefone);
    if (k && f.bomdia_at && diaBRT(f.bomdia_at) === hojeBRT) bomDiaDeHoje.add(k);
  }

  const previa: ToquePrevisto[] = [];
  const perguntouTel = new Set<string>();
  let bomDia = 0, cincoMin = 0, jaResponderam = 0, segurados = 0, esperando = 0, erros = 0, toques = 0;

  /**
   * Reserva o toque NO CARD, manda a bolha, carimba o teto da linha. Devolve false quando o toque não saiu porque outro
   * tick (ou outra instância) já reservou este card (idempotência, 17/12/2026).
   *
   * POR QUE RESERVAR ANTES (17/12/2026): este tick roda no /process-messages E no /master, e no minuto :00 os dois leem a mesma
   * fila com `bomdia_at` nulo e os dois mandam: o cliente recebeu o MESMO bom dia duas vezes com 5 s de diferença (14/12). O
   * carimbo antigo vinha DEPOIS do envio, e o UPDATE não conferia erro nenhum: um erro ao gravar também repetia o toque no tick
   * seguinte. Agora o UPDATE `campo = agora WHERE id = ? AND campo IS NULL` é a reserva (atômica no banco: só um tick recebe a
   * linha de volta) e só quem reservou manda. Se o envio falhar com erro que PROVA que nada saiu (cooldown, credencial ausente), a reserva é devolvida (campo volta a nulo) para o próximo tick; com erro ambíguo (timeout, 5xx) ela fica.
   * Se a devolução também falhar, o toque se perde: entre perder e repetir, perde.
   */
  const entregar = async (f: Ficha, toque: ToquePrevisto['toque'], tel: string, bolha: string, campo: string): Promise<boolean> => {
    if (dry) {
      previa.push({
        id: f.id, cliente: String(f.cliente_nome || '—'), dona: String(f.vendedor_nome),
        toque, quando: String(f.quando), bolha,
      });
      return true;
    }
    // Conversa com humano dentro não recebe bom dia nem "oi" de robô. A carteira
    // daqui é justamente a da Giovanna e da Nilce: se elas já estão falando com a
    // pessoa, este toque é o atropelo clássico.
    if (!(await podeFalarComLead(tel)).pode) {
      await registrarBloqueio(tel, 'solar-giovanna');
      segurados++;
      return false;
    }

    const agoraIso = new Date().toISOString();
    const reserva = await supabaseGerador.from('agendamentos')
      .update({ [campo]: agoraIso }).eq('id', f.id).is(campo, null).select('id');
    if (reserva.error) throw new Error(`reservar ${campo} falhou: ${String((reserva.error as { message?: string }).message ?? reserva.error)}`);
    if (!reserva.data || !reserva.data.length) {
      logger.info('solar-giovanna', `toque ${toque} do card ${f.id} já reservado por outro tick: não repete`);
      return false;
    }

    try {
      await sendHuman(tel, [bolha], INSTANCE, { maxBolhas: 1 });
    } catch (e) {
      // Só o erro que PROVA que nada saiu (cooldown, credencial ausente) devolve a reserva. Timeout ou 5xx podem ter entregado: devolver
      // aqui faria o tick seguinte reenviar o mesmo toque (a duplicata de 14/12). Em dúvida, o carimbo fica e o toque se perde.
      if (!erroProvaQueNaoSaiu(e)) {
        logger.error('solar-giovanna', `envio do toque ${toque} do card ${f.id} deu erro que não prova que nada saiu: reserva mantida, sem reenvio`, { id: f.id, toque, erro: String(e) });
        throw e;
      }
      // Não saiu: devolve a reserva (só a que é nossa: o valor tem que ser o que gravamos).
      await supabaseGerador.from('agendamentos').update({ [campo]: null }).eq('id', f.id).eq(campo, agoraIso)
        .then(undefined, (e2: unknown) => logger.error('solar-giovanna', 'devolver a reserva falhou', { id: f.id, erro: String(e2) }));
      throw e;
    }
    await supabase.from('system_state')
      .upsert({ key: `${SOLAR_GIOVANNA_PREFIX}${f.id}:${toque}`, value: { em: agoraIso }, updated_at: agoraIso },
        { onConflict: 'key' })
      .then(undefined, (e: unknown) =>
        logger.error('solar-giovanna', 'carimbo do teto da linha falhou', { id: f.id, erro: String(e) }));
    return true;
  };

  /** A pergunta de confirmação: pendência gravada ANTES (uma por card e horário), envio, carimbo do teto e `lembrete_5min_at`. true = saiu. */
  const entregarPergunta = async (f: Ficha, tel: string, bolha: string, quandoIso: string): Promise<boolean> => {
    if (dry) {
      previa.push({ id: f.id, cliente: String(f.cliente_nome || '—'), dona: String(f.vendedor_nome), toque: '5min', quando: String(f.quando), bolha });
      return true;
    }
    if (!(await podeFalarComLead(tel)).pode) {
      await registrarBloqueio(tel, 'solar-giovanna');
      segurados++;
      return false;
    }
    const agoraIso = new Date().toISOString();
    const chave = chavePendencia(f.id, quandoIso);
    const reserva = await reservarPendencia(chave, { quando: quandoIso, consultor: String(f.vendedor_nome) }, agoraIso);
    if (reserva === 'ja_existe') {
      // Esta pergunta já saiu para este card e horário (o carimbo da ficha ficou para trás): só fecha o carimbo, sem repetir.
      await supabaseGerador.from('agendamentos').update({ lembrete_5min_at: agoraIso }).eq('id', f.id);
      return false;
    }
    if (reserva === 'erro') {
      logger.error('solar-giovanna', 'gravar a pendência da confirmação falhou: a pergunta não sai', { id: f.id });
      erros++;
      return false;
    }
    try {
      await sendHuman(tel, [bolha], INSTANCE, { maxBolhas: 1 });
    } catch (e) {
      // O envio falhou: a pendência volta (o próximo tick tenta de novo, como o "oi" de sempre).
      await supabase.from('system_state').delete().eq('key', chave).then(undefined, () => undefined);
      throw e;
    }
    await supabase.from('system_state')
      .upsert({ key: `${SOLAR_GIOVANNA_PREFIX}${f.id}:confirma`, value: { em: agoraIso }, updated_at: agoraIso }, { onConflict: 'key' })
      .then(undefined, (e: unknown) => logger.error('solar-giovanna', 'carimbo do teto da linha falhou', { id: f.id, erro: String(e) }));
    await supabaseGerador.from('agendamentos').update({ lembrete_5min_at: agoraIso }).eq('id', f.id);
    return true;
  };

  for (const f of fichas) {
    if (toques >= MAX_TOQUES_POR_TICK) break;
    const tel = String(f.cliente_telefone || '').replace(/\D/g, '');
    if (!tel || !f.quando) continue;

    const minutos = (new Date(f.quando).getTime() - agora) / 60_000;

    // ── 5 minutos antes ───────────────────────────────────────────────────────
    // Primeiro na fila: é o toque com hora marcada de verdade. O bom dia tem duas
    // horas de janela e pode esperar o próximo tick; este, não.
    if (!f.lembrete_5min_at && minutos <= MIN_5MIN.ate && minutos >= MIN_5MIN.de) {
      if (cincoMin >= CINCO_POR_TICK) continue;
      // Outro card da mesma pessoa leva (ou já levou) a pergunta: este fica quieto (sem mensagem e sem carimbo, para o carimbo valer só como "já tocou").
      if (semPerguntaDuplicada.has(f.id)) continue;
      if (perguntam.has(f.id)) {
        // A pergunta "pode confirmar a ligação?" (17/12/2026). As exclusões de sempre, menos a de quem respondeu o bom dia.
        if (semOi.has(f.id)) continue;
        // No máximo UMA pergunta por telefone por rodada (só o card que a captura lê entra em `perguntam`; a trava é cinto e suspensório).
        const kPergunta = telKey(f.cliente_telefone);
        if (kPergunta && perguntouTel.has(kPergunta)) continue;
        if (minutos >= 4 && await respostaEmCurso(tel, agora)) { esperando++; continue; }
        if (!dry && !(await dentroDoTetoHorarioLinha({ transacional: true, pisoHora: TETO_HORA, pisoDia: TETO_DIA }))) {
          segurados++;
          continue;
        }
        const quandoIso = quandoIsoDoCard(f.quando);
        const bolhaPergunta = perguntaDeConfirmacao({ nome: f.cliente_nome, consultor: f.vendedor_nome, quando: quandoIso, jaFalou: await jaHouveConversa(f, tel) });
        if (!quandoIso || !bolhaPergunta) continue;
        try {
          if (await entregarPergunta(f, tel, bolhaPergunta, quandoIso)) { cincoMin++; toques++; if (kPergunta) perguntouTel.add(kPergunta); }
        } catch (e) {
          logger.error('solar-giovanna', 'falha na pergunta de confirmação', { id: f.id, erro: String(e) });
          erros++;
          break;   // o laço PARA no 1º erro de envio (23/11/2026): o que não saiu tenta no próximo tick
        }
        continue;
      }
      // Só pra quem NÃO respondeu o bom dia (ordem do Thiago, 11/09). Quem
      // respondeu está em conversa, a dona da ficha já foi avisada, e a frase
      // seria a mesma que a pessoa acabou de responder. Não carimba nada: se o
      // lead falou, ele simplesmente não recebe este toque, hoje nem depois.
      if (cegoParaRespostas) continue;
      if (semOi.has(f.id)) continue;
      const k = telKey(f.cliente_telefone);
      const ultimaDele = k ? falou!.get(k) : undefined;
      if (f.bomdia_at && ultimaDele && ultimaDele > String(f.bomdia_at)) {
        jaResponderam++;
        continue;
      }
      // A resposta da Duda a este lead está saindo: espera o próximo tick (só se ele ainda serve: o "oi" vale até 2 min depois da hora).
      // Não grava nada e não conta como toque nem como segurado. Roda também no dry (só leitura), para a prévia não mostrar o toque segurado.
      if (minutos >= 4 && await respostaEmCurso(tel, agora)) { esperando++; continue; }
      if (!dry && !(await dentroDoTetoHorarioLinha({ transacional: true, pisoHora: TETO_HORA, pisoDia: TETO_DIA }))) {
        segurados++;
        continue;
      }
      // 17/12/2026: o "Oi, como vai?" depois da apresentação da Duda parecia telemarketing (caso do Mauro): com a Duda já na conversa e card de
      // LIGAÇÃO, o lembrete diz quem liga e quando. Sem fala da Duda (ou visita e videochamada, onde "te liga" seria falso), segue o "oi" de sempre.
      const bolha5 = ehCardDeLigacao(f) && dudaJaFalouNa(await conversaDoContato(tel))
        ? bolhaCincoMin(String(f.vendedor_nome), f.cliente_nome, minutos) : BOLHA_CINCO_MIN;
      try {
        if (await entregar(f, '5min', tel, bolha5, 'lembrete_5min_at')) { cincoMin++; toques++; }
      } catch (e) {
        logger.error('solar-giovanna', 'falha no toque de 5 min', { id: f.id, erro: String(e) });
        erros++;
        break;   // o laço PARA no 1º erro de envio (23/11/2026): o que não saiu tenta no próximo tick
      }
      continue;
    }

    // ── Bom dia das 7h ────────────────────────────────────────────────────────
    if (naJanelaDaManha && !f.bomdia_at && minutos >= MANHA_ANTECEDENCIA_MIN) {
      if (bomDia >= MANHA_POR_TICK) continue;
      const kBomDia = telKey(f.cliente_telefone);
      if (kBomDia && bomDiaDeHoje.has(kBomDia)) continue;   // este telefone já levou o bom dia hoje
      // A conversa do contato, lida UMA vez: serve para a Duda "saindo agora", para "a Duda já falou" e para escolher o texto.
      const conv = await conversaDoContato(tel);
      // 17/12/2026: a Duda falou com este cliente há menos de 3 h (a abertura do quiz, por exemplo): o bom dia não vem logo atrás.
      // Só espera (não carimba): passadas as 3 h ele sai, com o texto sem apresentação. A janela do bom dia fecha às 11h.
      if (dudaFalouHaPouco(conv, agora)) { esperando++; continue; }
      // Card do quiz cuja abertura da Duda ainda não saiu (boas_vindas_at nulo, card nascido há menos de 3 h): o bom dia espera
      // a abertura, para não chegar antes dela nem colado nela.
      if (f.created_by === 'lp_solar' && !f.boas_vindas_at && Date.parse(String(f.created_at ?? '')) > agora - ABERTURA_PENDENTE_MS) { esperando++; continue; }
      // Idem: com o próximo tick ainda servindo (>= 4 min para as 30 min mínimos de antecedência e 4 min antes das 11h), espera 1 tick.
      if (conv && minutos >= MANHA_ANTECEDENCIA_MIN + 4 && minutosAteFimDaManha(agora) >= 4 && await respostaSaindoNa(conv, agora)) { esperando++; continue; }
      if (!dry && !(await dentroDoTetoHorarioLinha({ transacional: true, pisoHora: TETO_HORA_BOM_DIA, pisoDia: TETO_DIA }))) {
        segurados++;
        continue;
      }
      // Conversa que não deu para ler: na dúvida, o texto SEM apresentação (nunca contradiz uma fala da Duda que não vimos).
      const dudaJaFalou = conv ? dudaJaFalouNa(conv) : true;
      try {
        if (await entregar(f, 'bom_dia', tel, bolhaBomDia(String(f.vendedor_nome), { nome: f.cliente_nome, quando: f.quando, dudaJaFalou }), 'bomdia_at')) {
          bomDia++; toques++;
          if (kBomDia) bomDiaDeHoje.add(kBomDia);
        }
      } catch (e) {
        logger.error('solar-giovanna', 'falha no bom dia', { id: f.id, erro: String(e) });
        erros++;
        break;   // o laço PARA no 1º erro de envio (23/11/2026): o que não saiu tenta no próximo tick
      }
    }
  }

  if (segurados) {
    logger.info('solar-giovanna', `${segurados} toque(s) segurados pelo teto da linha — esperam o próximo tick`);
  }
  if (jaResponderam) {
    logger.info('solar-giovanna', `${jaResponderam} não levaram o toque de 5 min: responderam o bom dia`);
  }
  if (esperando) {
    logger.info('solar-giovanna', `${esperando} toque(s) esperam 1 tick: a resposta da Duda ao lead está saindo`);
  }
  if (bomDia || cincoMin) {
    logger.info('solar-giovanna', `${bomDia} bom dia e ${cincoMin} toque(s) de 5 min`);
  }

  return {
    ok: true,
    candidatos: fichas.length,
    bom_dia: bomDia,
    cinco_min: cincoMin,
    ja_responderam: jaResponderam,
    segurados_pelo_teto: segurados,
    esperando_resposta: esperando,
    erros,
    ...(dry ? { previa } : {}),
  };
}
