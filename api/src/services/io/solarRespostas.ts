// ─────────────────────────────────────────────────────────────────────────────
// QUANDO O CLIENTE DE SOLAR RESPONDE — o recado vai pro consultor dono da ficha.
//
// Este módulo é a outra metade do solarBoasVindas.ts, e sem ele o primeiro toque
// vira mentira: a mensagem pergunta o consumo e diz "estamos prontos, te
// aguardando". Se a resposta cair no 5040 e ficar lá — que é o que acontece hoje
// nessa linha, onde ninguém responde por robô e o recibo de entrada só sai 12h e
// 18h — a pessoa manda o consumo (ou a foto da conta de luz) e descobre no dia
// seguinte que falou sozinha. Pedir resposta e não ler a resposta é pior que não
// pedir (é a mesma lição do eletropostoRespostas.ts, escrita depois do mesmo erro).
//
// ── Pra quem vai o recado ──
// Desde 08/11/2026 (ordem do dono) o recado vai SÓ para a Giovanna e a Nilce, seja
// quem for o dono da ficha. O telefone sai da tabela `consultores` (com a reserva de
// `telefoneDoConsultor`). Um envio por pessoa, sem repetir número.
//
// ── O que ele lê ──
// `wa_mensagens` (Supabase solardoc-pro): a fila normalizada do webhook da linha,
// com trigger ao vivo. Mesma fonte do conversa_wa().
//
// ── Casamento de telefone ──
// A Z-API entrega o inbound às vezes SEM o 9º dígito e a ficha tem ele. A chave é
// DDD + últimos 8, a mesma do blastRespostas e do CRM. Casar telefone cru aqui
// faria o agente nunca disparar, em silêncio.
//
// ── Travas ──
//   • Só ficha que as boas-vindas TOCARAM (boas_vindas_at) e só mensagem
//     posterior ao toque: conversa que o consultor já estava tendo não vira alerta.
//   • Marcador por ficha guarda até onde já foi avisado → nem repete, nem pula
//     mensagem nova. Cliente falante gera 2 ou 3 recados, e tudo bem.
//   • Espera curta antes de avisar, pra não cortar "meu consumo é 400" seguido de
//     "e é casa" em dois recados separados.
//   • Teto de avisos por rodada.
//
// Morre junto com o primeiro toque (SOLAR_BOASVINDAS_OFF=1): boca ligada com
// ouvido desligado não é uma configuração que faça sentido existir.
// Kill-switch só desta metade: SOLAR_RESPOSTAS_OFF=1.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { sendWhatsApp, sendImage, sendDocument, sendAudio, sendVideo } from '../agents/zapiClient';
import { carregarTelefonesConsultores, telefoneDoConsultor } from '../agentes5040/fichaEnvio';
import { EQUIPE } from '../../routes/ioSolar';
import { SOLAR_ORIGENS, desligado as boasVindasDesligado } from './solarBoasVindas';
import { caminhoDaFicha, DONOS_DE_SOLAR } from '../agenda/solarRota';

/** Exportado desde 11/09: o `solarAgendaGiovanna` precisa ler o MESMO inbox pra
 *  saber quem respondeu o bom dia. Duas cópias deste id divergem no dia em que a
 *  instância mudar, e aí um dos dois lê a caixa errada em silêncio. */
export const INSTANCE_ID_IO = (process.env.ZAPI_INSTANCE_ID_IO || '3F26F6ECE67D72BB7FCA6244BF24326C').trim();

export const SOLAR_RESPOSTA_PREFIX = 'solar_resposta:';
/** O carimbo da cadência dos cards solares parados (solarCadenciaParados.ts). Literal aqui: importar o módulo dela traria o envio para dentro deste arquivo. */
const CADENCIA_PREFIX = 'solar_cadencia_sent:';
/** A resposta a um toque da cadência vira recado até este tempo depois do toque, qualquer que seja a idade da ficha (o card parado é velho por definição). */
const CADENCIA_RECADO_MS = 7 * 24 * 3600_000;

const ESPERA_MS = 30 * 1000;
/** Teto de leitura: não acorda conversa velha ao subir o módulo pela 1ª vez. */
const LOOKBACK_MAX_MS = 3 * 24 * 3600_000;
/** Ficha de mais de 7 dias já é caso do consultor, não da automação. */
const FICHA_MAX_MS = 7 * 24 * 3600_000;
const MAX_AVISOS_POR_TICK = 5;

/**
 * Status em que a resposta do cliente NÃO vira recado — e só eles.
 *
 * [16/09/2026] Até aqui as duas leituras de ficha filtravam `status='agendado'`.
 * As boas-vindas, porém, saem para ficha em VÁRIOS status, e o momento em que a
 * ficha deixa de ser 'agendado' é justamente quando o consultor mexeu nela, ou
 * seja, quando a conversa está viva. Medido no banco no dia da troca:
 *
 *   143 fichas de solar receberam a mensagem que pede o consumo e a foto da conta
 *        32 ainda em 'agendado'      → 22,4%, o único que o leitor enxergava
 *       140 fora de negócio encerrado → 97,9%, o que passa a enxergar
 *   Nos últimos 7 dias o portão velho cobria 1 de 12 toques. 8%.
 *
 * É lista de BLOQUEIO e não de permissão de propósito: o bug que se conserta
 * aqui foi um status ficar silenciosamente de fora, e lista de permissão repete
 * esse bug no dia em que alguém criar um status novo. Volume não é risco: são
 * ~12 fichas tocadas por semana, e o recado vai para número interno.
 *
 * `fechou` e `fechou_concorrente` ficam de fora porque o desfecho já aconteceu;
 * nos 90 dias medidos isso era 3 fichas das 143.
 *
 * POR QUE ESTA LISTA É MENOR QUE A DO MÓDULO IRMÃO. O `solarBoasVindas` bloqueia
 * seis (`STATUS_QUE_NAO_RECEBEM`: cancelado, sem_interesse, fez_orcamento,
 * perdido, fechou, fechou_concorrente) e está certo, porque lá a pergunta é
 * "posso FALAR com essa pessoa?" — recibo de cadastro pra quem já disse não é
 * insistência. Aqui a pergunta é outra: "a pessoa FALOU, eu entrego?". Quem está
 * em `sem_interesse` e escreve "mudei de ideia, quero" é o recado mais valioso
 * que existe, e bloquear isso recriaria exatamente o furo que esta lista conserta.
 * Leitor tem que ser mais permissivo que emissor, nunca o contrário.
 *
 * E a segunda leitura (a do `bomdia_at`) atende a carteira da Giovanna e da
 * Nilce, cujas fichas o módulo de boas-vindas nunca tocou — copiar a lista dele
 * cortaria gente que nem passou por lá.
 */
const STATUS_ENCERRADOS = ['fechou', 'fechou_concorrente'] as const;

const desligado = () => (process.env.SOLAR_RESPOSTAS_OFF || '').trim() === '1';

/** Mesma chave do CRM e do blastRespostas: DDD + últimos 8 (ignora 9º dígito e DDI). */
function telKey(raw: string | null | undefined): string | null {
  const d = String(raw || '').replace(/\D/g, '').replace(/^55/, '');
  if (d.length < 10) return null;
  return d.slice(0, 2) + d.slice(-8);
}

interface Msg { texto: string; tipo: string; momment: string; media_url?: string | null }

/** Teto de arquivos encaminhados por rodada e por destinatário. Cliente que manda
 *  12 fotos do telhado não pode virar 24 mensagens na linha (2 destinatários). O
 *  que passar do teto continua ACESSÍVEL: o link de cada arquivo vai no texto. */
const MAX_MIDIAS_ENCAMINHADAS = 6;

/** Tipos que o webhook guarda com `media_url` — os que dá pra reenviar. */
const TIPOS_COM_ARQUIVO = new Set(['imagem', 'audio', 'video', 'documento', 'figurinha']);

/**
 * Encaminha ao consultor os ARQUIVOS que o cliente mandou — a foto da conta de
 * luz, o áudio contando o consumo, o vídeo do telhado.
 *
 * Até 13/08/2026 o recado dizia "📎 1 imagem" e o arquivo ficava no 5040: o
 * consultor sabia que existia uma foto da conta e não tinha como vê-la sem pedir
 * pra alguém abrir a linha. Pedir a conta de luz e não entregar a conta de luz é
 * o mesmo erro de pedir resposta e não ler a resposta.
 *
 * Best-effort de propósito: falha de um arquivo não derruba o recado (que já foi)
 * nem os outros arquivos. E o link de cada um vai no texto de qualquer jeito —
 * é a rede embaixo deste encaminhamento.
 */
export async function encaminharMidias(
  para: string[], msgs: Msg[], nomeCliente: string,
): Promise<{ enviados: number; falhas: number }> {
  const comArquivo = msgs.filter(m => m.media_url && TIPOS_COM_ARQUIVO.has(m.tipo));
  if (!comArquivo.length) return { enviados: 0, falhas: 0 };

  let enviados = 0, falhas = 0;
  for (const m of comArquivo.slice(0, MAX_MIDIAS_ENCAMINHADAS)) {
    const url = String(m.media_url);
    // A legenda diz de quem é: o consultor recebe arquivo de vários clientes no
    // mesmo dia, e foto de conta de luz sem nome não serve pra nada.
    const legenda = `${nomeCliente}${m.texto ? ` — "${m.texto.slice(0, 120)}"` : ''}`;
    for (const num of para) {
      try {
        if (m.tipo === 'audio') await sendAudio(num, url, 'io');
        else if (m.tipo === 'video') await sendVideo(num, url, legenda, 'io');
        else if (m.tipo === 'documento') await sendDocument(num, url, 'documento.pdf', legenda, 'io');
        else await sendImage(num, url, legenda, 'io');   // imagem e figurinha
        enviados++;
      } catch (e) {
        falhas++;
        logger.error('solar-respostas', 'encaminhar mídia falhou — o link segue no texto', {
          tipo: m.tipo, para: num, erro: String(e),
        });
      }
    }
  }
  return { enviados, falhas };
}

/** O recado que cai no WhatsApp do consultor. O texto do cliente vai INTEIRO —
 *  robô nenhum resume aqui: o consumo é a matéria-prima do estudo. */
export function montarRecado(
  ficha: { cliente_nome: string | null; cliente_telefone: string | null; vendedor_nome: string | null; cidade?: string | null; created_by?: string | null; observacao?: string | null; cadencia_at?: string | null },
  msgs: Msg[],
): string {
  const textos = msgs.map(m => m.texto).filter(Boolean);
  const tel = String(ficha.cliente_telefone || '').replace(/\D/g, '');

  // Mídia conta separado: a foto da conta de luz é o recado mais rico que chega,
  // e quem só lê texto passa direto por ela.
  const midias = new Map<string, number>();
  for (const m of msgs) {
    if (m.tipo && m.tipo !== 'texto') midias.set(m.tipo, (midias.get(m.tipo) ?? 0) + 1);
  }
  const rotuloMidia: Record<string, [string, string]> = {
    imagem: ['imagem', 'imagens'],
    audio: ['áudio', 'áudios'],
    video: ['vídeo', 'vídeos'],
    documento: ['documento', 'documentos'],
    localizacao: ['localização', 'localizações'],
  };
  const linhaMidia = [...midias.entries()]
    .map(([tipo, n]) => `${n} ${(rotuloMidia[tipo] ?? [tipo, tipo])[n > 1 ? 1 : 0]}`).join(' · ');

  // O LINK de cada arquivo entra no texto, além de o arquivo ser encaminhado à
  // parte. É a rede embaixo do encaminhamento: se o reenvio falhar (ou se o
  // cliente mandar mais arquivos que o teto), o consultor ainda alcança tudo.
  const links = msgs
    .filter(m => m.media_url)
    .map(m => `• ${(rotuloMidia[m.tipo] ?? [m.tipo, m.tipo])[0]}: ${m.media_url}`);

  return [
    '💬 *CLIENTE DE SOLAR RESPONDEU* — ☀️',
    '',
    `*${ficha.cliente_nome || 'Sem nome'}*`,
    ...(ficha.cidade ? [`Cidade: ${ficha.cidade}`] : []),
    `É seu: *${ficha.vendedor_nome || '—'}*`,
    `WhatsApp: wa.me/${tel}`,
    '',
    '_Escreveu:_',
    ...(textos.length ? textos.slice(0, 20).map(t => `• ${t.slice(0, 900)}`) : ['• (só mídia, sem texto)']),
    ...(linhaMidia ? ['', `📎 ${linhaMidia} — chegando aqui em seguida:`, ...links] : []),
    '',
    // Genérico de propósito desde 11/09: este recado agora cobre DOIS toques (as
    // boas-vindas do cadastro e o bom dia das 7h da Giovanna), e dizer "boas-vindas"
    // pro segundo mandaria o consultor procurar uma mensagem que nunca existiu.
    // Lead do quiz solar (08/10/2026): a Duda (solarAgenteQuiz.ts) responde o
    // básico no 5040 e manda recado à parte quando é com o consultor.
    ficha.cadencia_at
      ? '_Respondeu ao acompanhamento da Duda (cliente parado, sem orçamento). A bola está com você: chama pelo link acima._'
      : ficha.created_by === 'lp_solar' && caminhoDaFicha(ficha.observacao)
      ? '_Lead do quiz: a Duda responde o básico no 5040 e te chama quando for com você (trocar horário, falar com gente, não quer mais)._'
      : '_Respondeu à mensagem automática da linha. Aqui ninguém responde por robô — a bola está com você._',
  ].join('\n');
}

interface Ficha {
  id: number;
  cliente_nome: string | null;
  cliente_telefone: string | null;
  vendedor_nome: string | null;
  cidade: string | null;
  /** [16/09] Passou a ser lido junto porque o corte deixou de ser
   *  `status='agendado'` e virou a lista de bloqueio STATUS_ENCERRADOS. */
  status: string | null;
  boas_vindas_at: string | null;
  /** [11/09] Toque do bom dia das 7h da carteira da Giovanna (solarAgendaGiovanna).
   *  Este módulo era o ouvido das boas-vindas só; sem isto, 15 pessoas por dia
   *  recebiam "vou fazer seu atendimento" às 7h e quem respondesse "não quero"
   *  não chegava a ninguém — e ainda levava a ligação às 8h15. */
  bomdia_at: string | null;
  created_by?: string | null;
  observacao?: string | null;
  /** [16/12/2026] O toque mais recente da cadência dos cards parados (solar_cadencia_sent:), de até 7 dias atrás. */
  cadencia_at?: string | null;
}

/** O toque mais recente que a automação deu nesta ficha. É o piso do que conta
 *  como RESPOSTA: mensagem anterior a ele é conversa velha, não resposta. */
const tocadaEm = (f: Ficha): string =>
  [String(f.boas_vindas_at || ''), String(f.bomdia_at || ''), String(f.cadencia_at || '')].sort().pop() || '';

export type ResultadoSolarRespostas = {
  avisados: number;
  /** Arquivos do cliente reenviados ao consultor (foto da conta, áudio, vídeo). */
  encaminhadas: number;
  erros: number;
  motivo?: string;
  previa?: Array<{ id: number; cliente: string; para: string[]; mensagens: number; recado: string }>;
};

const zero = (motivo?: string): ResultadoSolarRespostas =>
  ({ avisados: 0, encaminhadas: 0, erros: 0, ...(motivo ? { motivo } : {}) });

/** A tabela `consultores` (telefone de cada um) com a reserva de `telefoneDoConsultor`. */
async function carregarMapa(): Promise<Map<string, string>> {
  const t = await carregarTelefonesConsultores();
  if (!t.ok) logger.warn('solar-respostas', `ler a tabela de consultores falhou (${t.codigo}) — telefones pela reserva`);
  return t.ok ? t.mapa : new Map<string, string>();
}

/** O destino do recado (23/11/2026): UM só, o dono do card (Nilce, Giovanna, Thiago ou Diego). Dono fora dos quatro, ou sem telefone, vai para a
 *  Giovanna. Era a Giovanna e a Nilce juntas (ordem de 08/11); com o lead dividido por conta de luz o recado vai a quem atende. */
export function destinoDoRecado(dono: unknown, mapa: Map<string, string>): string[] {
  const nome = String(dono ?? '').trim();
  const alvo = DONOS_DE_SOLAR.includes(nome) ? nome : 'Giovanna';
  const tel = telefoneDoConsultor(mapa, alvo) || telefoneDoConsultor(mapa, 'Giovanna') || '';
  return destinatarios(tel ? [tel] : []);
}

/** Tira o número repetido e nunca devolve
 *  vazio: recado que não tem pra quem ir é resposta perdida (último recurso: o dono da operação). */
export function destinatarios(fixos: string[] = []): string[] {
  const chave = (t: string) => t.replace(/\D/g, '').replace(/^55/, '').slice(-8);
  const lista = fixos.map(t => String(t || '').trim()).filter(Boolean);
  if (!lista.length) lista.push(EQUIPE.thiago);
  const vistos = new Set<string>();
  return lista.filter(t => {
    const k = chave(t);
    if (!k || vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

/**
 * As fichas que a cadência dos cards parados tocou nos últimos 7 dias, com `cadencia_at` (o toque mais recente de cada uma). Erro de leitura
 * devolve `falhou` e nenhuma ficha: o resto do tick segue como sempre, e o recado espera o próximo tick (o corte da conversa não anda).
 */
export async function fichasDaCadencia(agora: number): Promise<{ fichas: Ficha[]; falhou: boolean }> {
  const { data, error } = await supabase.from('system_state').select('key, value, updated_at')
    .like('key', `${CADENCIA_PREFIX}%`)
    .gte('updated_at', new Date(agora - CADENCIA_RECADO_MS).toISOString())
    .limit(1000);
  if (error) return { fichas: [], falhou: true };
  const toque = new Map<number, string>();
  for (const l of (data ?? []) as Array<{ key: string; value?: { card?: number; em?: string } | null; updated_at?: string }>) {
    if (!String(l.key).startsWith(CADENCIA_PREFIX)) continue;
    // A chave é por telefone (`solar_cadencia_sent:<DDD+8>:<n>`); o card que recebeu o toque vem no valor.
    const id = Number(l.value?.card);
    const em = String(l.value?.em ?? l.updated_at ?? '');
    if (!Number.isInteger(id) || !em || Date.parse(em) < agora - CADENCIA_RECADO_MS) continue;
    if (em > (toque.get(id) ?? '')) toque.set(id, em);
  }
  if (!toque.size) return { fichas: [], falhou: false };
  const { data: cards, error: eCards } = await supabaseGerador.from('agendamentos')
    .select('id, cliente_nome, cliente_telefone, vendedor_nome, cidade, status, boas_vindas_at, bomdia_at, created_by, observacao')
    .in('id', [...toque.keys()])
    .not('status', 'in', `(${STATUS_ENCERRADOS.join(',')})`)
    .limit(1000);
  if (eCards) return { fichas: [], falhou: true };
  return { fichas: ((cards ?? []) as Ficha[]).map(f => ({ ...f, cadencia_at: toque.get(f.id) ?? null })), falhou: false };
}

export async function runSolarRespostasTick(opts: { dry?: boolean } = {}): Promise<ResultadoSolarRespostas> {
  if (!opts.dry && (boasVindasDesligado() || desligado())) return zero('desligado');

  const agora = Date.now();

  // 1) Fichas de solar que a automação tocou. São DUAS leituras porque são dois
  // públicos diferentes, e juntá-las num filtro só erraria os dois:
  //   a) boas-vindas do cadastro — recorte por `created_by` em SOLAR_ORIGENS;
  //   b) bom dia das 7h da carteira da Giovanna — a ação de 11/09 pôs ali fichas
  //      com created_by 'crm-bulk', 'Thiago', 'prosp_solar' e NULL (36 das 180),
  //      que a lista de origens não pega. O corte dessa metade é o toque em si.
  const [rBoasVindas, rBomDia] = await Promise.all([
    supabaseGerador.from('agendamentos')
      .select('id, cliente_nome, cliente_telefone, vendedor_nome, cidade, status, boas_vindas_at, bomdia_at, created_by, observacao')
      .in('created_by', SOLAR_ORIGENS)
      .not('status', 'in', `(${STATUS_ENCERRADOS.join(',')})`)
      .not('boas_vindas_at', 'is', null)
      .gte('boas_vindas_at', new Date(agora - FICHA_MAX_MS).toISOString())
      .limit(300),
    supabaseGerador.from('agendamentos')
      .select('id, cliente_nome, cliente_telefone, vendedor_nome, cidade, status, boas_vindas_at, bomdia_at')
      .not('status', 'in', `(${STATUS_ENCERRADOS.join(',')})`)
      .not('bomdia_at', 'is', null)
      .gte('bomdia_at', new Date(agora - FICHA_MAX_MS).toISOString())
      .limit(300),
  ]);
  const eFichas = rBoasVindas.error || rBomDia.error;
  if (eFichas) { logger.error('solar-respostas', 'ler fichas falhou', eFichas); return { ...zero('erro_fichas'), erros: 1 }; }
  // c) a cadência dos cards parados (16/12/2026): o card é velho por definição, então o corte de FICHA_MAX_MS não vale; vale o toque dela ter menos de 7 dias.
  const { fichas: daCadencia, falhou: cadenciaFalhou } = await fichasDaCadencia(agora);
  if (cadenciaFalhou) logger.warn('solar-respostas', 'ler os toques da cadência falhou — as respostas a eles esperam o próximo tick');
  const fichas = [...(rBoasVindas.data ?? []), ...(rBomDia.data ?? []), ...daCadencia];
  if (!fichas.length) return zero('ninguem_tocado');

  // Filtro refeito em JS: se o `.not()` da consulta mudar, ficha sem toque cairia
  // no piso de 3 dias e viraria alerta em cima de conversa que o humano já tinha.
  // A mesma ficha pode vir nas duas leituras; a chave é o telefone, então a
  // segunda sobrescreve a primeira e o `tocadaEm` resolve qual toque vale.
  const porChave = new Map<string, Ficha>();
  for (const f of fichas as Ficha[]) {
    if (!tocadaEm(f)) continue;
    const k = telKey(f.cliente_telefone);
    if (!k) continue;
    const antes = porChave.get(k);
    // A ficha da cadência só toma o lugar de outra do mesmo telefone se o toque dela for mais novo que o toque da outra; a mesma ficha só ganha o `cadencia_at`.
    if (f.cadencia_at && antes) {
      if (antes.id === f.id) { porChave.set(k, { ...antes, cadencia_at: f.cadencia_at }); continue; }
      if (f.cadencia_at <= tocadaEm({ ...antes, cadencia_at: null })) continue;
    }
    porChave.set(k, f);
  }
  if (porChave.size === 0) return zero('ninguem_tocado');

  // 2) Marcadores: até onde cada ficha já foi avisada.
  const { data: marcadores } = await supabase
    .from('system_state').select('key, value')
    .like('key', `${SOLAR_RESPOSTA_PREFIX}%`)
    .limit(1000);
  const jaAvisadoAte = new Map<number, string>();
  for (const m of marcadores ?? []) {
    const id = Number(String(m.key).slice(SOLAR_RESPOSTA_PREFIX.length));
    const ate = ((m.value ?? {}) as { ate?: string }).ate;
    if (Number.isInteger(id) && ate) jaAvisadoAte.set(id, ate);
  }

  // Corte por ficha: o mais recente entre o toque das boas-vindas e o último
  // aviso já dado. Mensagem anterior a isso não é resposta à automação.
  const pisoGlobal = new Date(agora - LOOKBACK_MAX_MS).toISOString();
  const corteDaFicha = new Map<number, string>();
  for (const f of porChave.values()) {
    const corte = [tocadaEm(f), jaAvisadoAte.get(f.id) ?? '', pisoGlobal].filter(Boolean).sort().pop()!;
    corteDaFicha.set(f.id, corte);
  }
  const menorCorte = [...corteDaFicha.values()].sort()[0] ?? pisoGlobal;

  // 3) Inbound da linha desde o menor corte. Uma consulta só; recorte fino em JS.
  const teto = new Date(agora - ESPERA_MS).toISOString();
  const { data: msgs, error: eMsgs } = await supabase
    .from('wa_mensagens')
    .select('telefone, texto, tipo, momment, media_url')
    .eq('from_me', false)
    .eq('is_group', false)
    .eq('instancia', INSTANCE_ID_IO)
    .gte('momment', menorCorte)
    .lte('momment', teto)
    .order('momment', { ascending: true })
    .limit(1000);
  if (eMsgs) { logger.error('solar-respostas', 'ler wa_mensagens falhou', eMsgs); return { ...zero('erro_inbound'), erros: 1 }; }
  if (!msgs?.length) return zero('sem_inbound');

  const porFicha = new Map<number, Msg[]>();
  for (const m of msgs) {
    const k = telKey(m.telefone);
    if (!k) continue;
    const f = porChave.get(k);
    if (!f) continue;
    const momment = String(m.momment);
    if (momment <= (corteDaFicha.get(f.id) ?? pisoGlobal)) continue;
    const lista = porFicha.get(f.id) ?? [];
    lista.push({
      texto: String(m.texto || '').trim(), tipo: String(m.tipo || 'texto'), momment,
      media_url: m.media_url ? String(m.media_url) : null,
    });
    porFicha.set(f.id, lista);
  }
  if (porFicha.size === 0) return zero('ninguem_respondeu');

  const mapaTel = await carregarMapa();

  // 4) Avisa.
  let avisados = 0, encaminhadas = 0, erros = 0;
  const previa: NonNullable<ResultadoSolarRespostas['previa']> = [];

  for (const [id, lista] of porFicha) {
    if (avisados >= MAX_AVISOS_POR_TICK) break;
    const ficha = [...porChave.values()].find(f => f.id === id)!;
    const recado = montarRecado(ficha, lista);
    const para = destinoDoRecado(ficha.vendedor_nome, mapaTel);   // UM destino: o dono do card

    if (opts.dry) {
      previa.push({ id, cliente: String(ficha.cliente_nome || '—'), para, mensagens: lista.length, recado });
      avisados++;
      continue;
    }

    // Marca ANTES de enviar: falha de envio não pode virar recado repetido a cada
    // 5 min. Perder um aviso é melhor que virar spam interno.
    const ate = lista.map(m => m.momment).sort().pop()!;
    const nowIso = new Date().toISOString();
    await supabase.from('system_state').upsert(
      { key: `${SOLAR_RESPOSTA_PREFIX}${id}`, value: { ate, avisado_em: nowIso }, updated_at: nowIso },
      { onConflict: 'key' },
    );

    try {
      const envios = await Promise.allSettled(para.map(num => sendWhatsApp(num, recado, 'io')));
      const ok = envios.filter(e => e.status === 'fulfilled').length;
      if (ok === 0) throw new Error('nenhum destinatário recebeu');
      avisados++;
      // Os arquivos vão DEPOIS do recado e só pra quem recebeu o recado: chegar
      // uma foto solta, sem o texto dizendo de quem é, é pior que não chegar.
      // Falha aqui não invalida o aviso — por isso fora do throw.
      const alcancados = para.filter((_, i) => envios[i]?.status === 'fulfilled');
      const midia = await encaminharMidias(alcancados, lista, String(ficha.cliente_nome || 'Cliente de solar'));
      encaminhadas += midia.enviados;
      logger.info('solar-respostas', `resposta da ficha #${id} avisada a ${ok}/${envios.length}`, {
        midias: midia.enviados, falhas_midia: midia.falhas,
      });
    } catch (e) {
      logger.error('solar-respostas', 'falha ao avisar', { id, erro: String(e) });
      erros++;
    }
  }

  return { avisados, encaminhadas, erros, ...(opts.dry ? { motivo: 'dry', previa } : {}) };
}
