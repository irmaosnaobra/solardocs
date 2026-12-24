// ─────────────────────────────────────────────────────────────────────────────
// CENTRAL DAS AGENTES — o que cada robô da casa faz, se está ligado, quanto
// mandou e o que virou dinheiro.
//
// Por que existe: hoje a resposta pra "quem está falando com meus leads agora?"
// mora em três lugares — variável de ambiente na Vercel, comentário no cron e
// marcador no `system_state`. Quando a linha caiu (01–03/ago) ninguém percebeu
// por dois dias. Esta é a tela única onde dá pra ver.
//
// REGRA DA TELA: número que a gente não sabe medir aparece como `null` e a tela
// escreve "—". Métrica inventada num painel vira decisão errada — pior que o
// buraco que ela tapa.
//
// PRIVACIDADE: o endpoint é público (o /gerador não tem token de verdade), então
// aqui só saem AGREGADOS e textos fixos das mensagens. Nada de telefone, nome de
// cliente ou conversa.
// ─────────────────────────────────────────────────────────────────────────────

import { chaveVazia, mensagensAssinadas } from '../gerador/jornadaMensagensChave';
import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { mapaDosInterruptores } from '../agentes5040/interruptores';
import { pausaDoValor } from '../solardoc/recuperacaoCarlaEstado';
import { lerPainelRetomada } from '../solardoc/retomadaUsuariosPainel';
import { tetoCampanha24h } from '../solardoc/retomadaUsuariosRegras';
import { tetosVigentesLinha } from '../agents/whatsapp/lineThrottle';
import { MAX_CARLA_POR_HORA } from '../agents/whatsapp/carlaThrottle';
import { solardocViaIo } from '../agents/zapiClient';
import { EP_ORIGENS, EP_AGENDA_INICIO, EP_AGENDA_PREFIX } from './eletropostoAgenda';
import { ORIGEM_IG } from './eletropostoIgConvite';
import { SOLAR_ORIGENS, SOLAR_BOASVINDAS_INICIO, SOLAR_ENTREGA_AMPLA_INICIO } from './solarBoasVindas';
import { DONOS_DE_SOLAR, SOLAR_DIVISAO_INICIO } from '../agenda/solarRota';
import {
  consumoTipico, KWH_CORTE_TIME, TIME_CONTA_ALTA, TIME_CONTA_BAIXA,
} from '../agenda/leadSolarFicha';
import {
  AREAS, CATALOGO, estadoDaRegra,
  type AreaId, type CanalCartao, type ChavesDoBanco, type Selo,
} from './centralAgentesCatalogo';

/** Estado do desenho antigo da tela. Continua na resposta porque a API e o painel
 *  sobem em deploys separados: a tela velha ainda lê isto. A tela nova lê `selo`. */
type Estado = 'ativo' | 'desligado' | 'dark' | 'sem_agente';
type Canal = CanalCartao;

export interface Toque {
  titulo: string;
  quando: string;
  copy: string;
}

export interface Metrica {
  label: string;
  valor: number | null;
  sub?: string;
}

export interface AgenteCard {
  id: string;
  nome: string;
  /** Texto longo, só aparece em "Detalhes". */
  papel: string;
  /** O que faz, em uma linha (até 60 caracteres). É o que o cartão mostra. */
  resumo: string;
  area: AreaId;
  /** Ligado, Pausado ou Desligado, lido da chave que o código do robô usa. */
  selo: Selo;
  canal: Canal;
  linha: 'io' | 'solardoc' | null;
  /** Mesmo dado de `selo` no vocabulário antigo. Mantido por compatibilidade. */
  estado: Estado;
  motivo?: string;
  chave?: string;             // NOME da chave que liga/desliga. Ausente = sempre ligado.
  /** Arquivo do robô em api/src: de onde a regra e o texto saíram. */
  fonte: string;
  ultima_atividade: string | null;
  metricas: Metrica[];
  /** Posições de `metricas` que o cartão mostra (uma ou duas). */
  destaque: number[];
  toques: Toque[];
  fila?: number | null;
  alerta?: string;            // algo que o dono precisa saber AGORA
}

/** O que o montador de cada robô sabe: números, toques e alertas. Nome, área,
 *  resumo e estado vêm do catálogo, não daqui. */
type DadosDoCartao = Partial<Pick<AgenteCard,
  'papel' | 'ultima_atividade' | 'metricas' | 'destaque' | 'toques' | 'fila' | 'alerta' | 'motivo'>>;

const H = 3600_000;
const D = 86400_000;

/** Status que significa VENDA na agenda. É a única fonte de conversão que existe
 *  hoje, e ela vale o que a disciplina de CRM valer — consultor que fecha e não
 *  muda o status derruba o número sem derrubar a venda. */
const STATUS_VENDA = 'fechou';
/** Meta do dono (14/08/2026): a conversão do solar tem que ficar acima disto. */
export const META_CONVERSAO = 3;

/**
 * Quando o corte de roteamento QUE VALE HOJE passou a valer em produção.
 *
 * A auditoria de roteamento conta a partir daqui, não dos 30 dias cheios. Sem
 * este piso ela acusava 45 de 103 no primeiro minuto: ficha roteada pela regra
 * ANTERIOR não é violação de regra nenhuma. O alerta gritaria por um mês e
 * depois apagaria porque as fichas velhas saíram da janela, não porque o
 * roteamento melhorou. É o mesmo erro que a cobertura das boas-vindas cometeu
 * (ver SOLAR_ENTREGA_AMPLA_INICIO); aqui ele foi pego no ar, conferindo o card
 * contra o banco de produção em vez de confiar no teste.
 *
 * POR ISSO ELE ANDA JUNTO COM O CORTE: em 23/09/2026 o corte subiu de 762 pra
 * 1.200 kWh, e toda ficha entre os dois valores que estava (corretamente) com o
 * Thiago ou o Diego viraria "pequeno gastando manhã de dono" da noite pro dia.
 * Mexeu no KWH_CORTE_TIME ou nas listas de time? Mexa nesta data no mesmo
 * commit. O valor anterior era 2026-08-14T14:30:00.000Z.
 *
 * A CONVERSÃO não usa este piso: ela é métrica de negócio, e 30 dias de venda
 * continuam sendo 30 dias de venda.
 */
export const ROTEAMENTO_REGRA_INICIO = '2026-09-23T00:00:00.000Z';

/**
 * 24/10/2026, ordem do dono: SÓ A NILCE ATENDE SOLAR e todo lead NOVO vai para
 * ela. Ficha criada daqui pra frente é julgada por esta regra (dono diferente da
 * Nilce é acusado, salvo cliente que já tinha ficha com aquele dono: "dono
 * anterior vence" não mudou). Ficha anterior continua julgada pela regra de
 * 23/09 acima, então os cards antigos da Giovanna, do Thiago e do Diego NÃO
 * viram enxurrada de alertas: o piso anda junto com a regra, como no outro.
 * 24/10 00:00 em Brasília.
 */
export const SOLAR_SO_NILCE_INICIO = '2026-10-24T03:00:00.000Z';

/**
 * 23/11/2026, ordem do dono: o lead solar passa a ser DIVIDIDO por conta de luz (solarRota.ts, GRUPOS_SOLAR; services/agenda/divisaoSolar.ts).
 * Ficha criada daqui pra frente é julgada assim: os quatro (Nilce, Giovanna, Thiago e Diego) são donos válidos de solar, e só dono fora
 * deles é acusado (salvo cliente que voltou). A auditoria NÃO confere a proporção da divisão (desde 16/12/2026, uma pessoa por faixa: Giovanna abaixo de R$ 400, Nilce de R$ 400 a R$ 800, Thiago de R$ 800 para cima, cada um com a reserva da tabela): isso é a divisão que faz. Os quatro seguem donos válidos, então lead de meio ou alto com o Thiago não é acusado. Ficha
 * anterior continua julgada pela regra de 24/10 (só a Nilce), então nada vira enxurrada de alertas. 23/11 00:00 em Brasília.
 */
export { SOLAR_DIVISAO_INICIO };   // a mesma constante da contagem da divisão (solarRota.ts, sobrescrevível pela env)
const ultimos8 = (t: unknown): string => String(t ?? '').replace(/\D/g, '').slice(-8);

/**
 * O consumo que o lead respondeu, lido da observação da ficha, na unidade certa.
 *
 * A mesma pergunta cai no mesmo campo em DUAS unidades: kWh no formulário do Meta
 * ("700 a 900") e reais na DM do Instagram ("R$ 800 a R$ 1.500"). Quem deduzisse
 * pelo nome do campo leria R$ 800 como 800 kWh — o erro que o roteamento evita
 * passando a unidade explícita. Aqui a pista é o "R$" no próprio valor.
 * Devolve null quando a ficha não tem resposta de consumo: sem resposta não dá
 * pra dizer que a atribuição está errada.
 */
function consumoDaObservacao(observacao: string | null): number | null {
  // A observação vem em DOIS formatos: um campo por linha ("Consumo: 700 a 900")
  // e tudo numa linha só separado por "·" ("Consumo: 700 a 900 · Telhado: Cimento
  // · Urgencia: 30 dias"). Cortar só na quebra de linha engolia o resto da linha
  // no segundo formato, e aí o "30" de "30 dias" entrava na conta: "700 a 900"
  // virava (700+30)/2 = 365 e a auditoria acusava de conta pequena um lead de
  // 800 kWh que estava com o consultor CERTO.
  const bruto = (/Consumo:\s*([^\n·]+)/i.exec(String(observacao || '')) ?? [])[1]?.trim();
  if (!bruto) return null;
  const valor = consumoTipico(bruto, /r\$/i.test(bruto) ? 'reais' : 'kwh');
  return valor > 0 ? valor : null;
}

/** Conta chaves de um prefixo dentro de uma janela + a mais recente. */
function resumo(chaves: Array<{ key: string; updated_at: string }>, prefixo: string) {
  const agora = Date.now();
  const minhas = chaves.filter(k => k.key.startsWith(prefixo));
  const desde = (ms: number) => minhas.filter(k => agora - new Date(k.updated_at).getTime() <= ms).length;
  const ultima = minhas.reduce<string | null>((acc, k) => (!acc || k.updated_at > acc ? k.updated_at : acc), null);
  return { total: minhas.length, h24: desde(D), d7: desde(7 * D), d30: desde(30 * D), ultima, chaves: minhas };
}

const PREFIXOS = [
  'limpapro_recovery:', 'limpapro_cupom_sent:', 'limpapro_fechamento_sent:', 'limpapro_grupo_sent:',
  'limpapro_recovery_pending:', 'limpapro_cupom_pending:', 'limpapro_fechamento_pending:', 'limpapro_grupo_pending:',
  'gerador_followup:', 'carla_sent:', 'curso19:', 'ig_sent',
  'ep_remarcar_sent:',       // remarcação automática do eletroposto (oferta + confirmação)
  'ep_reagenda_auto:',       // card vermelho vencido que o robô devolveu pro dia seguinte
  'ep_cobra_sim:',           // régua do SIM: as duas cobranças e o aviso do horário liberado
  'ep_liberado_sim:',        // régua do SIM: horário que voltou pra vitrine por silêncio
  'ep_resposta:',
  'solar_resposta:',
  'zapi_io_health',
];

export interface CentralPayload {
  gerado_em: string;
  linhas: Array<{
    id: 'io' | 'solardoc';
    nome: string;
    numero: string | null;
    estado: 'ok' | 'caida' | 'desconhecida';
    detalhe: string;
    teto_hora: number;
    usados_na_hora: number | null;
  }>;
  /** As áreas na ordem da tela. */
  areas: Array<{ id: AreaId; nome: string }>;
  agentes: AgenteCard[];
  resumo: { ativos: number; pausados: number; desligados: number; enviados_24h: number; enviados_7d: number };
}

export async function montarCentralAgentes(): Promise<CentralPayload> {
  const agora = Date.now();

  // ── 1. Marcadores (uma consulta só; agrega em JS) ──────────────────────────
  const orFiltro = PREFIXOS.map(p => `key.like.${p}%`).join(',');
  const { data: stRows, error: stErr } = await supabase
    .from('system_state').select('key, updated_at, value')
    .or(orFiltro)
    .limit(5000);
  if (stErr) logger.error('central-agentes', 'ler system_state falhou', stErr);
  const chaves = (stRows ?? []).map(r => ({ key: String(r.key), updated_at: String(r.updated_at) }));

  const bia1 = resumo(chaves, 'limpapro_recovery:');
  const bia2 = resumo(chaves, 'limpapro_cupom_sent:');
  const bia3 = resumo(chaves, 'limpapro_fechamento_sent:');
  const bia4 = resumo(chaves, 'limpapro_grupo_sent:');
  const biaFila = chaves.filter(k => k.key.includes('_pending:') && k.key.startsWith('limpapro_')).length;
  const followup = resumo(chaves, 'gerador_followup:');
  const carla = resumo(chaves, 'carla_sent:');
  const curso = resumo(chaves, 'curso19:');
  const ig = resumo(chaves, 'ig_sent');
  const epResp = resumo(chaves, 'ep_resposta:');
  // Remarcação automática: o que importa é quantas reuniões foram SALVAS, não
  // quantas ofertas saíram — por isso só o carimbo `:remarcado` conta. A oferta
  // entra separada, porque oferta ≫ remarcação significa lead ignorando a lista.
  const epRemarcado = resumo(chaves.filter(k => k.key.endsWith(':remarcado')), 'ep_remarcar_sent:');
  const epOfertas = resumo(chaves.filter(k => k.key.endsWith(':oferta')), 'ep_remarcar_sent:');
  // Reagendamento automático do vermelho: 1 chave por FICHA (o `n` de dentro diz
  // em que rodada ela está), não 1 por envio. "Fichas devolvidas pra agenda" é a
  // leitura certa — a mesma pessoa pode aparecer nas três rodadas.
  const epReagendado = resumo(chaves, 'ep_reagenda_auto:');
  // Régua do SIM. O número que decide é o de HORÁRIOS DEVOLVIDOS (1 chave por
  // ficha liberada), não o de mensagens: é ele que diz quanta agenda estava
  // presa em quem não responde. As cobranças entram separadas porque a conta
  // que interessa é quantas delas EVITARAM uma liberação.
  const epLiberado = resumo(chaves, 'ep_liberado_sim:');
  const epCobranca1 = resumo(chaves.filter(k => k.key.endsWith(':c1')), 'ep_cobra_sim:');
  const epCobranca2 = resumo(chaves.filter(k => k.key.endsWith(':c2')), 'ep_cobra_sim:');
  const solarResp = resumo(chaves, 'solar_resposta:');

  // Teto da linha IO na última hora — mesma conta do lineThrottle.
  const prefixosLinha = ['limpapro_recovery:', 'limpapro_cupom_sent:', 'limpapro_fechamento_sent:',
    'limpapro_grupo_sent:', 'gerador_followup:',
    ...(solardocViaIo() ? ['carla_sent:'] : [])];
  const usadosNaHora = chaves.filter(k =>
    prefixosLinha.some(p => k.key.startsWith(p)) && agora - new Date(k.updated_at).getTime() <= H).length;
  const usadosCarla = carla.chaves.filter(k => agora - new Date(k.updated_at).getTime() <= H).length;

  const saude = (stRows ?? []).find(r => r.key === 'zapi_io_health')?.value as
    { downStreak?: number; ultimaConexao?: string | null; alertadoEm?: string | null } | undefined;

  // ── 2. Conversões (cada uma com fonte declarada) ───────────────────────────
  const desde30 = new Date(agora - 30 * D).toISOString();
  // A cobertura das boas-vindas do solar conta a partir do piso de "daqui pra
  // frente", igual ao agente. Sem isso o card mediria 30 dias de HISTÓRICO que a
  // mudança nunca prometeu cobrir: o alerta acenderia por um mês inteiro mesmo
  // com 100% dos leads novos atendidos, e depois apagaria porque as fichas velhas
  // saíram da janela — não porque a entrega melhorou. Alerta errado por 30 dias é
  // alerta que ninguém lê no dia 31.
  const desdeSolar = desde30 > SOLAR_ENTREGA_AMPLA_INICIO ? desde30 : SOLAR_ENTREGA_AMPLA_INICIO;

  const emailsBia = new Set(bia1.chaves.map(k => k.key.slice('limpapro_recovery:'.length).toLowerCase()));
  const usersCurso = new Set(curso.chaves.map(k => k.key.slice('curso19:'.length)));

  const [vendasBia, vendasCurso] = await Promise.all([
    (async (): Promise<number | null> => {
      try {
        const { data } = await supabase
          .from('limpapro_events').select('buyer_email')
          .eq('event_type', 'purchase').eq('status', 'paid')
          .gte('created_at', desde30).limit(2000);
        return (data ?? []).filter(v => emailsBia.has(String(v.buyer_email || '').toLowerCase())).length;
      } catch (err) { logger.error('central-agentes', 'vendas da Bia falharam', err); return null; }
    })(),
    (async (): Promise<number | null> => {
      try {
        const { data } = await supabase
          .from('kit_pedidos').select('user_id, status, criado_em')
          .gte('criado_em', desde30).limit(2000);
        return (data ?? []).filter(p => p.user_id && usersCurso.has(String(p.user_id))
          && ['paid', 'aprovado', 'approved', 'pago'].includes(String(p.status || '').toLowerCase())).length;
      } catch (err) { logger.error('central-agentes', 'vendas do curso falharam', err); return null; }
    })(),
  ]);

  // `select('*')` e não `select('id')`: tabela sem coluna `id` (sdr_message_dedup,
  // ig_contacts) devolvia ERRO, e o erro virava 0 na tela — número inventado, que é
  // justamente o que esta central não pode ter. Erro agora vira `null` → a tela
  // escreve "—" e a gente sabe que não sabe.
  const contarEm = (cliente: typeof supabase) =>
    async (tabela: string, filtros: (q: any) => any): Promise<number | null> => {
      try {
        const { count, error } = await filtros(cliente.from(tabela).select('*', { count: 'exact', head: true }));
        if (error) { logger.error('central-agentes', `contagem de ${tabela} falhou`, error); return null; }
        return count ?? null;
      } catch (err) {
        logger.error('central-agentes', `contagem de ${tabela} explodiu`, err);
        return null;
      }
    };
  const contar = contarEm(supabase);
  const contarGerador = contarEm(supabaseGerador);

  /** Lê uma view inteira do gerador. Mesmo contrato do contarEm: erro vira null,
   *  e null vira "—" na tela em vez de zero inventado. */
  const lerGerador = async <T>(view: string, colunas: string): Promise<T[] | null> => {
    try {
      const { data, error } = await supabaseGerador.from(view).select(colunas);
      if (error) { logger.error('central-agentes', `ler ${view} falhou`, error); return null; }
      return (data ?? []) as T[];
    } catch (err) {
      logger.error('central-agentes', `ler ${view} explodiu`, err);
      return null;
    }
  };

  // Tudo em paralelo: são ~12 contagens independentes e a tela recarrega sozinha
  // a cada 2 min. Em série isso custava 6s de espera pro dono olhar a tela.
  const agoraIso = new Date(agora).toISOString();
  // Janela de 30d do agente de agendamento, mas nunca antes de ele existir.
  const epDesde = desde30 > EP_AGENDA_INICIO ? desde30 : EP_AGENDA_INICIO;
  const [
    igEnviadas30, igRespostas30, igLinks30, inbound24, inbound7,
    fichasEletro30, nota1_30, nota1SemConvite, ig30, igSemConvite, indicacoes30,
    prospTotal, prospToques, igAutomacoes,
    epReunioesFuturas, epFuturasConfirmadas, epPresencaConfirmada, epLembretes5min30d, epUltimoToque,
    solarCadastros30, solarBoasVindas30, solarUltimoToque, roteamento,
    prospCusto, prospSaude,
  ] = await Promise.all([
    // Só a 1ª DM de cada comentário (private_reply). Contar todo 'sent'
    // triplicaria o número desde o porteiro (pede → segue → link) sem um lead a
    // mais — número inflado é o que esta central não pode ter.
    // 'incerto' entra junto: é a DM que a Meta devolveu 500 e entregou assim
    // mesmo (igFalha.ts). Deixar de fora subcontaria ~1 de cada 4 DMs.
    contar('ig_queue', (q: any) => q.in('status', ['sent', 'incerto']).eq('tipo', 'private_reply').gte('criado_em', desde30)),
    contar('ig_contacts', (q: any) => q.gte('last_reply_at', desde30)),
    contar('ig_contacts', (q: any) => q.gte('gate_liberado_em', desde30)),
    contar('sdr_message_dedup', (q: any) => q.gte('processed_at', new Date(agora - D).toISOString())),
    contar('sdr_message_dedup', (q: any) => q.gte('processed_at', new Date(agora - 7 * D).toISOString())),
    contarGerador('agendamentos', (q: any) => q.eq('created_by', 'lp_eletroposto').gte('created_at', desde30)),
    // Os dois contadores da LP são escopados por `origem`: desde 19/08 a mesma
    // tabela guarda o lead que veio da DM do Instagram, e ele tem convite PRÓPRIO
    // (a LP, não o grupo). Sem o escopo, "Nota 1 sem convite" — cujo sub diz
    // "zero é o esperado" — acenderia alerta vermelho no primeiro lead de
    // Instagram, cobrando dele um convite de grupo que não existe desde 17/08.
    contarGerador('eletroposto_nota1', (q: any) => q.eq('origem', 'lp_eletroposto').gte('created_at', desde30)),
    contarGerador('eletroposto_nota1', (q: any) => q.eq('origem', 'lp_eletroposto').is('convite_enviado_at', null)),
    contarGerador('eletroposto_nota1', (q: any) => q.eq('origem', ORIGEM_IG).gte('created_at', desde30)),
    contarGerador('eletroposto_nota1', (q: any) => q.eq('origem', ORIGEM_IG).is('convite_enviado_at', null)),
    contar('io_indicacoes', (q: any) => q.gte('created_at', desde30)),
    contarGerador('prospeccao_contatos', (q: any) => q),
    contarGerador('prospeccao_toques', (q: any) => q),
    contarGerador('ig_automations', (q: any) => q.eq('ativo', true)),
    // Agente de agendamento do eletroposto: a régua dele mora nas 3 colunas de
    // flag da própria ficha, então a métrica é contagem direta — sem system_state.
    contarGerador('agendamentos', (q: any) => q.in('created_by', EP_ORIGENS).eq('status', 'agendado').gte('quando', agoraIso)),
    contarGerador('agendamentos', (q: any) => q.in('created_by', EP_ORIGENS).eq('status', 'agendado').gte('quando', agoraIso).not('confirmacao_at', 'is', null)),
    contarGerador('agendamentos', (q: any) => q.in('created_by', EP_ORIGENS).eq('status', 'agendado').gte('quando', agoraIso).not('presenca_confirmada_at', 'is', null)),
    // Piso em EP_AGENDA_INICIO: as mesmas colunas foram usadas pelo módulo solar
    // até 28/07. Sem o piso, a tela credita a este agente envio que não é dele.
    contarGerador('agendamentos', (q: any) => q.in('created_by', EP_ORIGENS)
      .gte('lembrete_5min_at', epDesde)),
    (async (): Promise<string | null> => {
      try {
        // O bom dia das 8h NÃO tem coluna de flag (ele se controla pelo carimbo do
        // system_state), então as três colunas sozinhas diriam "parado desde
        // ontem" num dia em que ele só mandou bom dia — e "última atividade"
        // velha é como esta tela grita que um agente morreu. O carimbo cobre os
        // QUATRO toques e não precisa do piso de EP_AGENDA_INICIO: ele só existe
        // desde que este agente existe (o módulo solar não carimbava nada).
        const [ficha, carimbo] = await Promise.all([
          supabaseGerador
            .from('agendamentos').select('confirmacao_at, lembrete_1h_at, lembrete_5min_at')
            .in('created_by', EP_ORIGENS).gte('quando', new Date(agora - 30 * D).toISOString()).limit(500),
          supabase
            .from('system_state').select('updated_at')
            .like('key', `${EP_AGENDA_PREFIX}%`).order('updated_at', { ascending: false }).limit(1),
        ]);
        const todos = (ficha.data ?? [])
          .flatMap(r => [r.confirmacao_at, r.lembrete_1h_at, r.lembrete_5min_at])
          .filter(v => !!v && String(v) >= EP_AGENDA_INICIO) as string[];
        const ultimoCarimbo = (carimbo.data ?? [])[0]?.updated_at;
        if (ultimoCarimbo) todos.push(String(ultimoCarimbo));
        return todos.sort().pop() ?? null;
      } catch (err) { logger.error('central-agentes', 'último toque da agenda EP falhou', err); return null; }
    })(),
    // Boas-vindas do solar: cadastros que entraram × cadastros que receberam o
    // recibo. A diferença entre os dois números É o alerta — cliente que se
    // cadastrou e ficou no escuro.
    contarGerador('agendamentos', (q: any) => q.in('created_by', SOLAR_ORIGENS).gte('created_at', desdeSolar)),
    contarGerador('agendamentos', (q: any) => q.in('created_by', SOLAR_ORIGENS)
      .gte('created_at', desdeSolar).not('boas_vindas_at', 'is', null)),
    (async (): Promise<string | null> => {
      try {
        const { data } = await supabaseGerador
          .from('agendamentos').select('boas_vindas_at')
          .in('created_by', SOLAR_ORIGENS).gte('created_at', desde30).limit(500);
        const todos = (data ?? []).map(r => r.boas_vindas_at)
          .filter(v => !!v && String(v) >= SOLAR_BOASVINDAS_INICIO) as string[];
        return todos.sort().pop() ?? null;
      } catch (err) { logger.error('central-agentes', 'último toque das boas-vindas do solar falhou', err); return null; }
    })(),
    // ── Roteamento por tamanho de conta + conversão ────────────────────────
    // Uma leitura só serve os dois números, porque os dois saem da MESMA ficha:
    // quem atendeu e o que aconteceu com ela.
    //
    // A auditoria de roteamento existe porque a regra dos 700 kWh foi escrita em
    // 12/08, ficou parada no disco e ninguém percebeu por dois dias — 6 leads
    // roteados errado, 4 manhãs de dono gastas com conta pequena. Regra que
    // ninguém confere é regra que volta a sumir no próximo deploy.
    (async () => {
      try {
        const { data, error } = await supabaseGerador
          .from('agendamentos').select('id, vendedor_nome, status, observacao, created_at, cliente_telefone')
          .in('created_by', SOLAR_ORIGENS).gte('created_at', desde30).limit(500);
        if (error) throw error;
        const fichas = data ?? [];
        // Primeira ficha de cada telefone na janela: a partir de 24/10 só a ficha
        // que abre o telefone é "lead novo"; a que vem depois é cliente voltando.
        const primeira = new Map<string, string>();
        for (const f of fichas) {
          const k = ultimos8((f as any).cliente_telefone);
          const c = String(f.created_at);
          if (k && (!primeira.has(k) || c < primeira.get(k)!)) primeira.set(k, c);
        }
        const foraDaRegra = fichas.filter(f => {
          // Ficha anterior à regra foi roteada pelo corte antigo e não violou
          // nada — ver ROTEAMENTO_REGRA_INICIO.
          if (String(f.created_at) < ROTEAMENTO_REGRA_INICIO) return false;
          const kwh = consumoDaObservacao(f.observacao as string | null);
          if (kwh === null) return false;                    // sem resposta não acusa ninguém
          const dono = String(f.vendedor_nome || '');
          if (!dono) return false;
          if (String(f.created_at) >= SOLAR_DIVISAO_INICIO) {
            // Regra de 23/11: os quatro atendem solar. Quem não é um deles só passa se o cliente voltou (o telefone já tinha ficha antes).
            if (DONOS_DE_SOLAR.includes(dono)) return false;
            const k = ultimos8((f as any).cliente_telefone);
            return !(k && (primeira.get(k) ?? '') < String(f.created_at));
          }
          if (String(f.created_at) >= SOLAR_SO_NILCE_INICIO) {
            // Regra de 24/10: lead novo é da Nilce. Cliente que voltou (o telefone
            // já tinha ficha antes desta) fica com o dono, então não é acusado.
            // Limite conhecido: só enxerga os 30 dias da janela.
            if (dono === 'Nilce') return false;
            const k = ultimos8((f as any).cliente_telefone);
            return !(k && (primeira.get(k) ?? '') < String(f.created_at));
          }
          return kwh > KWH_CORTE_TIME
            ? !TIME_CONTA_ALTA.includes(dono)                // grande fora do time
            : !TIME_CONTA_BAIXA.includes(dono);              // pequeno gastando manhã de dono
        });
        const vendas = fichas.filter(f => String(f.status) === STATUS_VENDA).length;
        return {
          leads: fichas.length,
          vendas,
          conversao: fichas.length ? (100 * vendas) / fichas.length : null,
          foraDaRegra: foraDaRegra.length,
          exemplos: foraDaRegra.slice(0, 5).map(f => `#${f.id} → ${f.vendedor_nome}`),
        };
      } catch (err) {
        logger.error('central-agentes', 'auditoria de roteamento/conversão falhou', err);
        return { leads: 0, vendas: 0, conversao: null, foraDaRegra: 0, exemplos: [] as string[] };
      }
    })(),
    // ── Prospecção v2 (10/09) ──────────────────────────────────────────────
    // Custo por lead e por cliente ativo: a conta que diz se a lista fria deu
    // lucro. `prospeccao_listas.custo` existia desde 01/08 e nunca foi lido por
    // ninguém — sem ele a prospecção é trabalho sem preço.
    lerGerador<{ custo: number; contatos: number; clientes: number; receita: number }>(
      'prospeccao_custo', 'custo,contatos,clientes,receita'),
    // Disjuntor de opt-out por consultor. É o número que decide se a operação
    // continua existindo: linha bloqueada não tem funil.
    lerGerador<{ consultor: string; estado: string; taxa_optout: number; optout_14d: number; contatos_14d: number }>(
      'prospeccao_saude', 'consultor,estado,taxa_optout,optout_14d,contatos_14d'),
  ]);

  // ── Prospecção: custo e disjuntor ──────────────────────────────────────────
  // Soma primeiro, divide depois: média de custo_por_lead entre listas daria
  // peso igual a uma lista de 38 e a uma de 673 contatos.
  const prospCustoTotal = prospCusto?.reduce((s, l) => s + Number(l.custo || 0), 0) ?? null;
  const prospContatos   = prospCusto?.reduce((s, l) => s + Number(l.contatos || 0), 0) ?? null;
  const prospClientes   = prospCusto?.reduce((s, l) => s + Number(l.clientes || 0), 0) ?? null;
  const prospReceita    = prospCusto?.reduce((s, l) => s + Number(l.receita || 0), 0) ?? null;
  // Lista sem custo lançado dá 0 — e 0 não é "de graça", é "não sabemos". Por
  // isso custo zero devolve null: a tela escreve "—" em vez de mentir barato.
  const cpl = (prospCustoTotal && prospContatos) ? Number((prospCustoTotal / prospContatos).toFixed(2)) : null;
  const cpc = (prospCustoTotal && prospClientes) ? Number((prospCustoTotal / prospClientes).toFixed(2)) : null;
  const prospTravados = prospSaude?.filter(s => s.estado === 'travado') ?? [];
  const prospAtencao  = prospSaude?.filter(s => s.estado === 'atencao') ?? [];

  // ── 3. Estado das linhas físicas ───────────────────────────────────────────
  const linhaIoCaida = (saude?.downStreak ?? 0) >= 2 && !!saude?.alertadoEm;
  const linhas: CentralPayload['linhas'] = [
    {
      id: 'io', nome: 'Linha IO — B2C Irmãos na Obra', numero: '34 99816-5040',
      estado: linhaIoCaida ? 'caida' : (saude ? 'ok' : 'desconhecida'),
      detalhe: linhaIoCaida
        ? `Z-API reportou desconectada (${saude?.downStreak} checagens seguidas)`
        : saude?.ultimaConexao ? `Última conexão confirmada ${saude.ultimaConexao}` : 'Sem leitura do monitor ainda',
      // tetosVigentes, nao a constante: durante as 72h de aquecimento o teto real
      // e menor que o base, e e justamente quando o painel e mais olhado.
      teto_hora: (await tetosVigentesLinha()).hora, usados_na_hora: usadosNaHora,
    },
    {
      id: 'solardoc', nome: 'Linha SolarDoc — B2B (Giovanna)', numero: null,
      estado: 'desconhecida',
      detalhe: solardocViaIo()
        ? 'DESVIADA: os envios dela estão saindo pela linha IO (ZAPI_SOLARDOC_VIA_IO=1)'
        : 'O monitor de queda só cobre a linha IO. Aqui a prova é o envio passar.',
      teto_hora: MAX_CARLA_POR_HORA, usados_na_hora: usadosCarla,
    },
  ];

  // ── 4. O que cada robô sabe (números, toques e alertas) ────────────────────
  // Nome, área, resumo e estado NÃO moram aqui: vêm do catálogo
  // (centralAgentesCatalogo.ts), que copia do código de cada robô a chave que o
  // liga e desliga. Aqui fica só o que precisa de leitura: o que foi medido.
  // Robô sem medição aparece sem número, e a tela escreve "—": métrica inventada
  // vira decisão errada.
  const biaGrupoLigado = process.env.RECUP_GRUPO_ENABLED === 'true';
  const solarBoasVindasLigado = (process.env.SOLAR_BOASVINDAS_OFF || '').trim() !== '1';
  const ultimaDe = (...datas: Array<string | null>) => datas.filter(Boolean).sort().pop() ?? null;
  // A retomada da Carla (03/11/2026): leitura só do painel dela. Cada campo que não deu para ler vai como null (a tela escreve um traço). Fora do
  // `.or(like)` de cima, que corta em 1000 linhas.
  const painelRet = await lerPainelRetomada(new Date()).catch(() => null);

  const dados: Record<string, DadosDoCartao> = {
    bia: {
      ultima_atividade: ultimaDe(bia1.ultima, bia2.ultima, bia3.ultima, bia4.ultima),
      fila: biaFila,
      metricas: [
        { label: 'Abordagens (30d)', valor: bia1.d30, sub: `${bia1.total} desde o início` },
        { label: 'Reforço de valor (30d)', valor: bia2.d30 },
        { label: 'Fechamento (30d)', valor: bia3.d30 },
        { label: 'Convite do grupo (30d)', valor: bia4.d30, sub: biaGrupoLigado ? undefined : 'Toque DESLIGADO' },
        { label: 'Compras de quem ela tocou (30d)', valor: vendasBia, sub: 'limpapro_events pagos, casando o e-mail' },
      ],
      destaque: [0, 4],
      toques: [
        { titulo: '1º · abordagem', quando: '8 min depois de abandonar o checkout', copy: 'Escrita por IA na hora, com o nome, o produto e o estado do carrinho. Uma pergunta curta no fim.' },
        { titulo: '2º · reforço de valor', quando: '2h depois do 1º, se não respondeu', copy: 'Sem desconto, por decisão do dono. Reforça o que o produto entrega e devolve o link do checkout normal.' },
        { titulo: '3º · fechamento', quando: '20h depois do 2º', copy: 'Última mensagem fria da sequência. Termina avisando que não vai insistir mais.' },
        { titulo: '4º · convite do grupo pago', quando: '2 dias depois do 3º', copy: 'Troca a oferta: convida pra Comunidade +Sol (R$57). DESLIGADO em 03/ago: foi o toque que bloqueou a linha.' },
      ],
      alerta: biaGrupoLigado ? undefined
        : 'O 4º toque está desligado desde 03/ago. Enquanto estiver assim, quem recebe o 3º toque NÃO entra na fila do grupo. É pulado, não adiado.',
    },
    cora: {
      metricas: [
        { label: 'Mensagens recebidas (24h)', valor: inbound24 },
        { label: 'Mensagens recebidas (7d)', valor: inbound7 },
      ],
      destaque: [0, 1],
      toques: [{ titulo: 'Nenhum envio automático', quando: 'Só escuta', copy: 'Ela registra e avisa a equipe. Quem responde é gente, a Duda ou a Helena.' }],
    },
    giovanna: {
      ultima_atividade: carla.ultima,
      metricas: [
        { label: 'Envios (24h)', valor: carla.h24, sub: `Teto de ${MAX_CARLA_POR_HORA}/h` },
        { label: 'Envios (7d)', valor: carla.d7 },
        { label: 'Envios (30d)', valor: carla.d30 },
      ],
      destaque: [0, 1],
      toques: [
        { titulo: 'Sem CNPJ', quando: 'Desligada em 03/11/2026', copy: 'Puxa a conclusão do cadastro pra liberar o documento. Saiu do cron: a retomada de quem não paga é da Carla.' },
        { titulo: 'Inativo', quando: 'Desligada em 03/11/2026', copy: 'Reaquece quem criou conta e nunca gerou documento. Saiu do cron: a retomada de quem não paga é da Carla.' },
      ],
    },
    retomada_usuarios: {
      ultima_atividade: painelRet?.ultima ?? null,
      ...(painelRet?.fila !== null && painelRet?.fila !== undefined ? { fila: painelRet.fila } : {}),
      metricas: [
        { label: 'Enviadas hoje', valor: painelRet?.enviadas_hoje ?? null, sub: `Teto de ${tetoCampanha24h()} em 24 h` },
        { label: 'Enviadas (total)', valor: painelRet?.enviadas_total ?? null },
        { label: 'Responderam', valor: painelRet?.responderam ?? null },
        { label: 'Pediram para parar', valor: painelRet?.pararam ?? null },
        { label: 'Voltaram a assinar', valor: painelRet?.voltaram_a_assinar ?? null },
      ],
      destaque: [0, 2],
      toques: [
        { titulo: 'Uma mensagem', quando: '1 por pessoa, para sempre', copy: 'Quem usou a SolarDoc recebe a novidade de inversores de marcas diferentes ou da leitura da conta de luz; quem criou a conta e não montou proposta recebe o convite para ver como é; quem já pagou e saiu recebe a entrevista de saída. Sem link, uma bolha. Quem responde é a Carla. Antes do 1º envio, uma sonda automática confere a trava da linha.' },
      ],
      alerta: painelRet?.pausa?.motivo === 'dois_erros_de_linha'
        ? 'Pausada sozinha: dois erros de linha seguidos. Confira a linha antes de retomar.'
        : undefined,
    },
    curso19: {
      ultima_atividade: curso.ultima,
      metricas: [
        { label: 'Pessoas na campanha', valor: curso.total },
        { label: 'Tocadas (7d)', valor: curso.d7 },
        { label: 'Compras do kit (30d)', valor: vendasCurso, sub: 'kit_pedidos pagos de quem foi tocado' },
      ],
      destaque: [1, 2],
      toques: [
        { titulo: '1º toque', quando: 'na entrada da campanha', copy: '"montei um curso de fechamento aqui e lembrei de você": 32 objeções, R$19 uma vez, 30 dias de plataforma junto.' },
        { titulo: '2º toque', quando: '3 dias depois', copy: 'Usa a aula "o cliente achou mais barato" como prova de valor.' },
        { titulo: '3º toque', quando: '4 dias depois do 2º', copy: 'Último toque da sequência.' },
      ],
    },
    instagram: {
      ultima_atividade: ig.ultima,
      metricas: [
        { label: 'Automações ativas', valor: igAutomacoes },
        { label: 'DMs de comentário (30d)', valor: igEnviadas30 },
        { label: 'Quem respondeu (30d)', valor: igRespostas30 },
        { label: 'Links liberados (30d)', valor: igLinks30, sub: 'Passou pelo porteiro' },
      ],
      destaque: [1, 2],
      toques: [
        { titulo: '1º toque: o link', quando: 'quando alguém comenta', copy: 'A copy da automação com o link vai de uma vez, limpo, sem pedir nada em troca; o "me segue" é cobrado no lembrete de 1h. O porteiro que segurava o link foi removido em 05/08: ele entregava pra 1 pessoa a cada 23 DMs, porque quem não responde nunca mais pode ser tocado.' },
        { titulo: 'Bike', quando: 'no mesmo toque', copy: 'A bike entrega card com botão "Falar no WhatsApp". A negociação é na hora.' },
        { titulo: 'Lembrete', quando: '1h depois da 1ª DM sair', copy: 'Quem parou no "me segue" recebe o nudge; quem já pegou o link recebe "conseguiu abrir?". Quem NUNCA respondeu não recebe: DM exige janela de 24h aberta, e é a resposta que abre. Um por pessoa, mesmo que ela comente três vezes. IG_LEMBRETE_1H_OFF desliga.' },
      ],
    },
    eletroposto: {
      metricas: [
        { label: 'Fichas nota 2/3 (30d)', valor: fichasEletro30 },
        { label: 'Nota 1 capturados (30d)', valor: nota1_30 },
        { label: 'Nota 1 sem convite', valor: nota1SemConvite, sub: 'Zero é o esperado' },
        { label: 'Do Instagram (30d)', valor: ig30, sub: 'Não marcam agenda: vão pra LP' },
        { label: 'Instagram na fila do convite', valor: igSemConvite, sub: '1 a cada 10 min, 9h às 19h' },
      ],
      destaque: [0, 1],
      toques: [
        { titulo: 'Convite do grupo (nota 1)', quando: 'segundos depois da simulação', copy: '5 bolhas: explica que o passo é definir o local e entrega o link do grupo gratuito.' },
        { titulo: 'Aviso da equipe', quando: 'assim que a ficha entra', copy: 'Card com selo da nota, pontuação e dados do ponto pro WhatsApp do Thiago e do Diego.' },
      ],
      // Fila de Instagram NÃO é alerta: ela é o estado normal de quem acabou de
      // chegar e ainda não chegou a vez dele. Só o convite da LP que nunca saiu
      // é notícia, e quem conta isso é o `convite_erro` da ficha.
      alerta: (nota1SemConvite ?? 0) > 0 ? `${nota1SemConvite} lead(s) nota 1 estão sem o convite do grupo.` : undefined,
    },
    agenda_eletroposto: {
      ultima_atividade: epUltimoToque,
      metricas: [
        { label: 'Reuniões futuras', valor: epReunioesFuturas, sub: 'Status agendado, daqui pra frente' },
        // As duas são coisas DIFERENTES e ficam separadas de propósito: a gente
        // avisou / a pessoa disse que vem.
        { label: 'Avisadas por ele', valor: epFuturasConfirmadas, sub: 'Mensagem de confirmação entregue' },
        { label: 'Confirmaram presença', valor: epPresencaConfirmada, sub: 'Disse que vem, em mensagem. Pediu pra remarcar depois? Sai da conta.' },
        { label: 'Chamados de 5 min (30d)', valor: epLembretes5min30d },
      ],
      destaque: [0, 1],
      toques: [
        { titulo: '1º · ao marcar', quando: 'segundos depois de escolher o horário na LP', copy: 'Confirma dia e hora com o nome e o WhatsApp do consultor, explica que é por vídeo. Pede um "SIM", pede antecedência pra desmarcar e pede o material do ponto: foto, localização, conta de luz, o que já orçou.' },
        { titulo: '2º · bom dia, hoje é o dia', quando: 'entre 8h e 11h, SÓ pra quem marcou num dia anterior', copy: 'Quem marcou dias antes viu a confirmação sumir da conversa. Relembra a hora e o consultor, lembra do material se ainda não veio, e abre a porta do remarcar enquanto ainda dá pra encaixar outra pessoa. Quem marcou hoje pra hoje não recebe.' },
        { titulo: '2.5º · lembrete diário da véspera', quando: 'das 9h às 14h, nos 3 dias antes da reunião', copy: 'Uma mensagem curta por dia, só nos três dias anteriores: hora, consultor e a porta do remarcar. Não recebe quem marcou hoje nem quem nunca respondeu, que é assunto da régua do SIM. Kill-switch EP_DIARIO_OFF.' },
        { titulo: '3º · 1 hora antes', quando: '45 a 75 min antes da reunião', copy: 'Avisa que o link está vindo pelo WhatsApp do consultor, pede internet e sinal, e abre a porta do remarcar de novo.' },
        { titulo: '4º · 5 minutos antes', quando: 'nos 12 min que antecedem o horário', copy: '"É agora, o consultor já está te esperando": o link cai no WhatsApp dele a qualquer momento.' },
      ],
      alerta: (epReunioesFuturas ?? 0) > 0 && (epFuturasConfirmadas ?? 0) < (epReunioesFuturas ?? 0)
        ? `${(epReunioesFuturas ?? 0) - (epFuturasConfirmadas ?? 0)} reunião(ões) futura(s) ainda sem a mensagem de confirmação. A fila de atraso sai 1 por rodada, das 08h às 20h.`
        : undefined,
    },
    ep_cobra_sim: {
      ultima_atividade: ultimaDe(epLiberado.ultima, epCobranca1.ultima, epCobranca2.ultima),
      metricas: [
        { label: 'Horários devolvidos', valor: epLiberado.total, sub: `${epLiberado.h24} nas últimas 24h · quem marcou e não respondeu nenhuma cobrança perde o horário, que volta pra vitrine na hora` },
        { label: 'Cobranças do SIM', valor: epCobranca1.total + epCobranca2.total, sub: `${epCobranca1.total} primeira(s) · ${epCobranca2.total} ultimato(s) · cobrança que traz resposta é horário que NÃO precisou ser devolvido` },
      ],
      destaque: [0, 1],
      toques: [
        { titulo: 'Cobra, e na terceira libera o horário', quando: '+1h, +2h e +3h depois da confirmação, das 8h às 20h', copy: 'Quem marcou e não respondeu nada leva duas cobranças (a segunda diz a hora exata em que o horário vai embora) e, na terceira, perde o horário: a ficha vira cancelado, o horário volta pra vitrine da LP na mesma hora e a pessoa entra no Curioso pra equipe trabalhar. A mensagem de liberação convida ela a voltar, e quem responde recupera o mesmo horário se ainda estiver livre. Quem escreve qualquer coisa sai da régua na hora.' },
      ],
    },
    ep_remarcar: {
      ultima_atividade: ultimaDe(epRemarcado.ultima, epOfertas.ultima),
      metricas: [
        { label: 'Remarcadas pelo robô', valor: epRemarcado.total, sub: 'O robô nunca cancela e nunca troca de consultor' },
        { label: 'Ofertas de horário', valor: epOfertas.total, sub: 'Oferta muito maior que remarcação: o lead está ignorando a lista' },
      ],
      destaque: [0, 1],
      toques: [
        { titulo: 'Remarca sozinho', quando: 'quando o lead diz que não vai dar', copy: 'Oferece os 3 próximos horários livres DO MESMO consultor, espera a pessoa escolher o número e troca na hora, liberando o horário antigo pra agenda. Nunca cancela, nunca muda de consultor e nunca move sem escolha explícita. Quem pede pra CANCELAR (e não remarcar) continua indo pro humano.' },
      ],
    },
    ep_reagenda_auto: {
      ultima_atividade: epReagendado.ultima,
      metricas: [
        { label: 'Voltaram do vermelho', valor: epReagendado.total, sub: `${epReagendado.h24} nas últimas 24h · lead QUENTE (nota 3) que não apareceu e voltou pro próximo dia útil, até 2×` },
      ],
      destaque: [0],
      toques: [
        { titulo: 'Card vermelho QUENTE volta pro dia seguinte', quando: '45 min depois do horário que ele perdeu', copy: 'Quem entra não recebe lista pra escolher: o robô MARCA. A ficha sai limpa, volta pro próximo dia útil no mesmo horário (ou no primeiro livre do dia) com o mesmo consultor, e a régua de avisos recomeça do zero: bom dia, 1 hora e 5 minutos. Duas vezes; na segunda a mensagem diz que é a última.' },
      ],
    },
    ep_nao_atendido: {
      toques: [
        { titulo: 'Três chamadas de volta e a lista', quando: '19h do dia, manhã seguinte, D+3 e a queda na lista em D+4', copy: 'Ele confirmou e, na hora da ligação, não atendeu: é o lead mais caro de perder. Recebe três chamadas com horários na mesa (a terceira diz que é a última) e, se não reagendar nenhuma vez, cai na aba de Cadastros pro time trabalhar: Arrendamento se declarou local, Curioso se não. Responde o número e o robô remarca sozinho.' },
      ],
    },
    ep_alerta_10min: {
      toques: [
        { titulo: '10 min antes: PRO CONSULTOR', quando: 'entre 13 e 8 min antes, SÓ de reunião confirmada', copy: 'Cai no WhatsApp do consultor dono da reunião (não nos dois). Só dispara pra quem confirmou presença de verdade, sem repetir o ping de 1 hora que o Thiago mandou desligar em 25/07 por barulho.' },
      ],
    },
    ep_respostas: {
      ultima_atividade: epResp.ultima,
      metricas: [
        { label: 'Responderam', valor: epResp.total },
        { label: 'Responderam (24h)', valor: epResp.h24 },
      ],
      destaque: [0, 1],
      toques: [
        { titulo: 'Resposta do lead', quando: 'até 5 min depois de ele escrever', copy: 'Não é mensagem pro lead: é o recado que vai pro Thiago e pro Diego com o que a pessoa escreveu, a hora da reunião e de quem ela é.' },
      ],
    },
    solar_boas_vindas: {
      ultima_atividade: solarUltimoToque,
      metricas: [
        { label: 'Cadastros de solar', valor: solarCadastros30, sub: 'LP solar, /simular e Lead Ads, desde 13/08, quando a entrega foi corrigida' },
        { label: 'Receberam as boas-vindas', valor: solarBoasVindas30, sub: 'Só conta ficha criada depois de o agente existir' },
      ],
      destaque: [0, 1],
      toques: [
        { titulo: 'Único · no cadastro', quando: 'até 24h depois de a ficha entrar', copy: 'Cinco bolhas: "este é o seu pré-atendimento", quem é o consultor (especialista) + o WhatsApp dele, "nós entramos em contato", o que o estudo entrega, e uma pergunta só: qual o consumo hoje (aceita foto da conta de luz). Não recebe quem cancelou, quem disse sem interesse e quem já viu proposta. Backlog anterior a 13/08 nunca é tocado.' },
      ],
      // O alerta disparava só com ZERO — e por 30 dias o número foi 12 de 99, que
      // não é zero e não é entrega. "Alguns receberam" parecia funcionando; era
      // 87 pessoas no escuro. Agora ele mede COBERTURA.
      alerta: (() => {
        if (!solarBoasVindasLigado) return undefined;
        const total = solarCadastros30 ?? 0;
        const ok = solarBoasVindas30 ?? 0;
        if (total < 5 || ok / total >= 0.8) return undefined;
        return `Só ${ok} de ${total} cadastros de solar receberam as boas-vindas em 30 dias: ${total - ok} pessoa(s) no escuro. Confira o cron, o teto da linha IO e o filtro de status.`;
      })(),
    },
    solar_respostas: {
      ultima_atividade: solarResp.ultima,
      metricas: [
        { label: 'Responderam', valor: solarResp.total },
        { label: 'Responderam (24h)', valor: solarResp.h24 },
      ],
      destaque: [0, 1],
      toques: [
        { titulo: 'Resposta do cliente', quando: 'até 5 min depois de ele escrever', copy: 'Não é mensagem pro cliente: é o recado com o que a pessoa escreveu, indo só pra Giovanna e pra Nilce, seja quem for o dono da ficha. A foto da conta de luz, o áudio e o vídeo são ENCAMINHADOS pro WhatsApp dele, não só contados.' },
      ],
    },
    roteamento_solar: {
      // Não é um robô que fala com ninguém: é a regra que decide QUEM fala. Está
      // aqui porque foi um roteamento errado em silêncio que custou 4 manhãs, e
      // esta é a tela onde se olha o que os automatismos estão fazendo.
      papel: `Desde 03/12/2026 o lead novo de solar é dividido pela conta de luz (ordem do dono): desde 24/12/2026 (ordem do dono), rodízio por déficit dentro da faixa: abaixo de R$ 400, Giovanna (reserva Nilce); de R$ 400 a R$ 800, Nilce 80 e Giovanna 20; de R$ 800 a R$ 1.200, Thiago 30, Nilce 40 e Diego 30; de R$ 1.200 a R$ 2.000, Thiago 40, Nilce 20 e Diego 40; acima de R$ 2.000, Thiago 50 e Diego 50 (reserva Nilce). Cliente que já tem consultor fica com ele. Entre 23/09 e 24/10 valia o rodízio acima de ${KWH_CORTE_TIME} kWh/mês (metade Nilce, um quarto Thiago, um quarto Diego) e a Nilce levava o resto. A agenda do Thiago e do Diego é disputada com o eletroposto, então cada horário que sai é caro, conta pequena não pode consumir um deles. Vale nas três entradas: formulário do Meta (responde em kWh), DM do Instagram e a LP (respondem em reais).`,
      metricas: [
        { label: 'Leads de solar (30d)', valor: roteamento.leads },
        {
          label: 'Fora da regra', valor: roteamento.foraDaRegra,
          sub: roteamento.foraDaRegra > 0
            ? roteamento.exemplos.join(' · ')
            : 'Toda ficha com consumo respondido está com quem devia (conta desde 14/08, quando a regra entrou no ar)',
        },
        {
          label: 'Conversão (30d)',
          valor: roteamento.conversao === null ? null : Math.round(roteamento.conversao * 100) / 100,
          sub: `${roteamento.vendas} fechada(s) em ${roteamento.leads} lead(s) · meta ${META_CONVERSAO}% · fonte: status "${STATUS_VENDA}" na agenda`,
        },
      ],
      destaque: [0, 1],
      toques: [
        { titulo: 'Na entrada da ficha', quando: 'no momento em que o lead vira ficha', copy: `Lê o consumo respondido, converte pra kWh/mês (faixa vale pelo MEIO, não pelo teto) e escolhe o dono. Cliente que já tem consultor fica com ele, antes de qualquer regra de tamanho. Desde 03/12 o lead novo é dividido por conta em reais: desde 16/12 uma pessoa por faixa: abaixo de R$ 400, Giovanna; de R$ 400 a R$ 800 (ou sem resposta de consumo), Nilce; de R$ 800 para cima, só o Thiago; a reserva (Nilce, Giovanna ou Nilce) atende quando o dono da faixa não tem horário em 14 dias.` },
      ],
      alerta: (() => {
        const partes: string[] = [];
        if (roteamento.foraDaRegra > 0) {
          partes.push(`${roteamento.foraDaRegra} ficha(s) com o consultor errado pra regra do solar (desde 23/11 o lead solar é dividido entre Nilce, Giovanna, Thiago e Diego por conta de luz; de 24/10 a 23/11 era só da Nilce; antes, corte de ${KWH_CORTE_TIME} kWh): ${roteamento.exemplos.join(' · ')}.`);
        }
        // A conversão só vira alerta com amostra que sustenta o número: 1 venda a
        // menos em 10 leads derruba 10 pontos, e alerta que oscila assim ninguém lê.
        if (roteamento.conversao !== null && roteamento.leads >= 30 && roteamento.conversao < META_CONVERSAO) {
          partes.push(`Conversão em ${roteamento.conversao.toFixed(1)}%, abaixo da meta de ${META_CONVERSAO}% (${roteamento.vendas} venda(s) em ${roteamento.leads} leads). Confira também se o status "${STATUS_VENDA}" está sendo marcado no CRM: venda que ninguém marca some daqui.`);
        }
        return partes.length ? partes.join(' ') : undefined;
      })(),
    },
    indicacao: {
      metricas: [{ label: 'Indicações (30d)', valor: indicacoes30 }],
      destaque: [0],
      toques: [{ titulo: 'Aviso da indicação', quando: 'na hora do formulário', copy: 'Mensagem pro Thiago com quem indicou e quem foi indicado.' }],
    },
    prospeccao: {
      metricas: [
        { label: 'Contatos na carteira', valor: prospTotal },
        { label: 'Toques registrados', valor: prospToques },
        { label: 'Clientes fechados', valor: prospClientes },
        {
          label: 'Custo por lead', valor: cpl,
          sub: cpl === null ? 'Nenhuma lista tem custo lançado: sem isso não dá pra saber se dá lucro' : 'Custo das listas ÷ contatos',
        },
        {
          label: 'Custo por cliente', valor: cpc,
          sub: cpc === null
            ? (prospClientes ? 'Listas sem custo lançado' : 'Nenhuma venda pela prospecção ainda')
            : `Contra R$ ${prospReceita?.toFixed(0) ?? '0'} de receita registrada`,
        },
        {
          label: 'Opt-out (14d)',
          valor: prospSaude === null ? null : (prospSaude[0]?.taxa_optout ?? 0),
          sub: 'Trava a fila em 8% · denominador é contato distinto, não toque',
        },
      ],
      destaque: [0, 1],
      // O alerta é o disjuntor. Fica no card e não escondido numa tela de config
      // porque quando ele arma, a prospecção PAROU — e isso o dono precisa saber
      // olhando a central, não descobrindo que ninguém tocou ninguém a semana toda.
      alerta: prospTravados.length
        ? `Disjuntor armado: ${prospTravados.map(s => `${s.consultor} (${s.taxa_optout}%)`).join(', ')}. Fila travada por opt-out alto.`
        : prospAtencao.length
          ? `Opt-out subindo: ${prospAtencao.map(s => `${s.consultor} (${s.taxa_optout}%)`).join(', ')}. Trava em 8%.`
          : undefined,
      toques: [{ titulo: 'Nenhum envio automático', quando: 'Toque manual', copy: 'A fila é 1 a 1 e quem fala é o consultor.' }],
    },
    email: {
      metricas: [{ label: 'Medido por e-mail', valor: null, sub: 'Sem log agregado ainda: cada rotina loga o próprio envio' }],
      toques: [
        { titulo: 'Checkout abandonado', quando: '4h a 72h depois', copy: 'Um e-mail com o link de volta.' },
        { titulo: 'Follow-up CNPJ', quando: '5 e-mails em 30 dias', copy: 'Foco no gerador de proposta.' },
        { titulo: 'Dunning', quando: 'D0 a D4 do pagamento falho', copy: 'Lembrete diário; no D5 cancela e joga pro plano grátis.' },
        { titulo: 'Winback', quando: 'D+7 e D+30 do cancelamento', copy: 'Tentativa de trazer de volta.' },
      ],
    },
  };

  // ── 5. Estado de cada robô: a chave que o código dele lê ───────────────────
  const banco = await lerChavesDoBanco();
  const ESTADO_ANTIGO: Record<Selo, Estado> = { ligado: 'ativo', pausado: 'dark', desligado: 'desligado' };

  const agentes: AgenteCard[] = CATALOGO.map(c => {
    const d = dados[c.id] ?? {};
    const est = estadoDaRegra(c.regra, process.env, banco);
    let selo = est.selo;
    let motivo = est.motivo ?? d.motivo;
    // O disjuntor de opt-out da prospecção para a fila sozinho. Ligado na chave,
    // mas parado de fato: é pausa, e a tela diz isso.
    if (c.id === 'prospeccao' && selo === 'ligado' && prospTravados.length) {
      selo = 'pausado';
      motivo = 'Disjuntor de opt-out armado: a fila de toques está travada';
    }
    // A retomada da Carla (D26): ligada na chave, mas o robô só envia dentro de várias travas. Parada de ESTRUTURA (sem texto, Carla fora do
    // modo todos, IA parada, linha pausada, sem data de início) vira Pausado com o motivo; parada de horário, de teto e de agenda só explica,
    // e o selo segue Ligado. Painel que não leu: Pausado, dizendo isso.
    if (c.id === 'retomada_usuarios' && selo === 'ligado') {
      if (!painelRet) { selo = 'pausado'; motivo = 'Não consegui ler o estado da retomada'; }
      else if (painelRet.parada) {
        if (painelRet.parada.bloqueio) selo = 'pausado';
        motivo = painelRet.parada.texto;
      }
    }
    return {
      id: c.id,
      nome: c.nome,
      papel: d.papel ?? c.papel,
      resumo: c.resumo,
      area: c.area,
      selo,
      canal: c.canal,
      linha: c.linha,
      estado: ESTADO_ANTIGO[selo],
      ...(motivo ? { motivo } : {}),
      ...(est.chave ? { chave: est.chave } : {}),
      fonte: c.fonte,
      ultima_atividade: d.ultima_atividade ?? null,
      metricas: d.metricas ?? [],
      destaque: d.destaque ?? [],
      toques: d.toques ?? [],
      ...(d.fila !== undefined ? { fila: d.fila } : {}),
      ...(d.alerta ? { alerta: d.alerta } : {}),
    };
  });

  const enviados24 = bia1.h24 + bia2.h24 + bia3.h24 + bia4.h24 + followup.h24 + carla.h24 + ig.h24 + (painelRet?.enviadas_24h ?? 0);
  const enviados7 = bia1.d7 + bia2.d7 + bia3.d7 + bia4.d7 + followup.d7 + carla.d7 + ig.d7 + (painelRet?.enviadas_7d ?? 0);

  return {
    gerado_em: new Date().toISOString(),
    linhas,
    areas: AREAS.map(a => ({ id: a.id, nome: a.nome })),
    agentes,
    resumo: {
      ativos: agentes.filter(a => a.selo === 'ligado').length,
      pausados: agentes.filter(a => a.selo === 'pausado').length,
      desligados: agentes.filter(a => a.selo === 'desligado').length,
      enviados_24h: enviados24,
      enviados_7d: enviados7,
    },
  };
}

/**
 * As duas chaves que moram no banco, lidas por consulta exata (não entram no
 * `.or(like)` de cima: aquela leitura corta em 1000 linhas e mais prefixos
 * empurrariam as contagens da Bia e do Instagram para fora).
 *
 * Cada valor espelha o leitor do próprio robô, que NÃO é importado daqui para
 * não arrastar o cliente de IA nem o da Z-API para dentro da Central:
 *   - Duda (recepcaoIo.ts, `ligada`): só liga com `value.ativa === true`.
 *   - Helena (investidorAgente.ts, `lerChaveDesligar`): desligada com `true`, `'1'`
 *     ou `{ off: true | '1' }`; erro de leitura vale como desligada. O disjuntor
 *     (`lerDisjuntor`) está aberto com `aberto: true` ou 2+ erros seguidos.
 * Qualquer falha devolve `null` (a tela diz que não leu), nunca um palpite.
 */
async function lerChavesDoBanco(): Promise<ChavesDoBanco> {
  try {
    const { data, error } = await supabase
      .from('system_state').select('key, value').in('key', ['recepcao_io:ativa', 'inv_agente_off', 'inv_agente_disjuntor', 'ag5040_interruptores', 'quiz_rec_pausa', 'usu_rec_pausa', 'jornada_solar_mensagens']);
    if (error) throw error;
    const linhas = (data ?? []) as Array<{ key: string; value: unknown }>;
    const recepcao = linhas.find(r => r.key === 'recepcao_io:ativa')?.value as { ativa?: unknown } | null | undefined;
    const helena = linhas.find(r => r.key === 'inv_agente_off')?.value as { off?: unknown } | boolean | string | null | undefined;
    const helenaOff = helena === true || helena === '1'
      || (typeof helena === 'object' && helena !== null && (helena.off === true || helena.off === '1'));
    // Disjuntor da Helena (investidorAgente.ts, `lerDisjuntor`): aberto com `aberto: true` ou 2+ erros seguidos.
    const disj = linhas.find(r => r.key === 'inv_agente_disjuntor')?.value as { aberto?: unknown; erros_seguidos?: unknown } | null | undefined;
    const helenaDisjuntor = disj?.aberto === true || Number(disj?.erros_seguidos || 0) >= 2;
    // Interruptores da Fase A (ficha, sentinela): mesma leitura do ligado() de agentes5040/interruptores.ts.
    const nomeInterruptores = 'ag5040_interruptores';
    const linhaInterruptores = linhas.find(r => r.key === nomeInterruptores);
    const interruptores = mapaDosInterruptores(linhaInterruptores?.value) ?? {};
    // Pausa da Carla do quiz do SolarDoc (recuperacaoCarlaEstado.ts): a linha existe e não expirou.
    const pausaQuiz = linhas.find(r => r.key === 'quiz_rec_pausa');
    const quizRecPausa = pausaQuiz ? pausaDoValor(pausaQuiz.value, Date.now()) : false;
    // Pausa da retomada dos usuários (retomadaUsuariosEstado.ts): a mesma regra, outra chave.
    const pausaRet = linhas.find(r => r.key === 'usu_rec_pausa');
    const retomadaUsuariosPausa = pausaRet ? pausaDoValor(pausaRet.value, Date.now()) : false;
    // Jornada da obra solar, fase 3: a chave assinada; linha com assinatura inválida vale tudo desligado (null).
    const linhaJornada = linhas.find(r => r.key === 'jornada_solar_mensagens');
    const msgs = linhaJornada ? mensagensAssinadas(linhaJornada.value) : chaveVazia();
    const jornadaMensagens = msgs
      ? { venda: msgs.grupos.venda.ligado, etapa: msgs.grupos.etapa.ligado, fila: msgs.grupos.fila.ligado, liberacao: msgs.grupos.liberacao.ligado, aniversario: msgs.grupos.aniversario.ligado }
      : null;
    return { recepcaoAtiva: recepcao?.ativa === true, helenaOff, helenaDisjuntor, interruptores, quizRecPausa, retomadaUsuariosPausa, jornadaMensagens };
  } catch (err) {
    logger.error('central-agentes', 'ler chaves do banco falhou', err);
    return { recepcaoAtiva: null, helenaOff: null, helenaDisjuntor: null, interruptores: null, quizRecPausa: null, retomadaUsuariosPausa: null, jornadaMensagens: null };
  }
}
