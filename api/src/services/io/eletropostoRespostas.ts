// ─────────────────────────────────────────────────────────────────────────────
// QUANDO O LEAD RESPONDE A AUTOMAÇÃO DA AGENDA — o recado vai pro Thiago e pro Diego.
//
// O agente de agendamento (eletropostoAgenda.ts) pede "responde SIM" e pede o
// material do ponto. Até aqui essa resposta caía no 5040 e ficava lá: ninguém
// responde por robô nessa linha, e o recibo de entrada só sai 12h e 18h. Ou seja,
// o lead confirmava presença e a equipe descobria no dia seguinte — ou não
// descobria. Pedir resposta e não ler a resposta é pior que não pedir.
//
// Aqui é o outro lado da conversa: toda vez que alguém com reunião marcada
// escreve DEPOIS de a automação falar com ele, o Thiago e o Diego recebem o
// recado no WhatsApp, com o que a pessoa escreveu, quando é a reunião e de quem
// ela é.
//
// ── O que ele lê ──
// `wa_mensagens` (Supabase solardoc-pro): a fila normalizada do webhook da linha,
// com trigger ao vivo. É a MESMA fonte do conversa_wa() — não é o poller do SDR,
// que só guarda telefone e hora, sem texto.
//
// ── Casamento de telefone ──
// A Z-API entrega o inbound às vezes SEM o 9º dígito ("556984488158") e a ficha
// tem ele ("5569984488158"). Por isso a chave é DDD + últimos 8, a mesma do
// blastRespostas e do CRM. Casar telefone cru aqui faria o agente nunca disparar,
// em silêncio — foi conferido contra as 16 reuniões vivas antes de subir.
//
// ── Travas ──
//   • Só ficha que a automação TOCOU (tem alguma das 3 flags) e só mensagem
//     posterior ao toque: conversa que o humano já estava tendo não vira alerta.
//   • Marcador por ficha guarda até onde já foi avisado → nem repete, nem pula
//     mensagem nova. Lead falante gera 2 ou 3 avisos, e tudo bem: o pedido do
//     dono foi "sempre nos mantém informado".
//   • Espera curta antes de avisar, só pra não cortar um "Sim" seguido de
//     "obrigado" em dois recados.
//   • Teto de avisos por rodada.
//
// Kill-switch: EP_RESPOSTAS_OFF=1.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { sendWhatsApp } from '../agents/zapiClient';
import { pularAvisoInterno } from './avisosInternosEletroposto';
import { EQUIPE } from '../../routes/ioEletroposto';
import {
  quandoPorExtenso, carregarConsultores, EP_NAO_ATENDEU_PREFIX, EP_RESPOSTA_PREFIX,
} from './eletropostoAgenda';
import { passoDeRemarcacao, linhaDoAviso, ofertarPorConta, bolhasSlotTomado } from './eletropostoRemarcar';
import { EP_LIBERADO_PREFIX } from './eletropostoCobraSim';
import { ehOrigemEletroposto, ehCardSemAvisoAutomatico } from '../agenda/origemEtiqueta';
import { chavesDaHelena } from './investidorAgentePosse';
import { chaveContato } from '../agents/whatsapp/silenciar';
import { lerEstados as lerEstadosPonte, tratarRespostaPonte, ponteAtiva, type EstadoPonte } from './eletropostoPonteConsultor';

const INSTANCE_ID_IO = (process.env.ZAPI_INSTANCE_ID_IO || '3F26F6ECE67D72BB7FCA6244BF24326C').trim();

// A definição mora no eletropostoAgenda (este módulo já importa de lá; a volta
// faria ciclo) e é re-exportada aqui porque este é o agente que a ESCREVE.
export { EP_RESPOSTA_PREFIX };

/** Espera curta: junta o "Sim" com o "obrigado" que vem logo atrás, sem segurar
 *  o aviso. Conversa longa se espalha por horas mesmo — não adianta esperar. */
const ESPERA_MS = 30 * 1000;
/** Teto de leitura: não acorda conversa velha ao subir o módulo pela primeira vez. */
const LOOKBACK_MAX_MS = 3 * 24 * 3600_000;
const MAX_AVISOS_POR_TICK = 5;
/** Reunião que já passou há mais de 5 dias não gera mais aviso de agenda.
 *
 *  Eram 2 dias até 19/08/2026. Subiu junto com a repescagem do vermelho, que
 *  convidava a pessoa a remarcar em D+0, D+1 e D+3: com o corte antigo, a
 *  resposta ao TERCEIRO convite chegava com a reunião perdida há 3 dias e esta
 *  consulta já não trazia a ficha — o lead escolhia "2", nenhum robô lia, e
 *  ninguém remarcava.
 *
 *  Aquela repescagem virou o `eletropostoReagendaAuto` em 20/08 (o robô remarca
 *  sozinho em vez de oferecer lista), e os 5 dias FICAM: agora eles cobrem quem
 *  responde tarde a um reagendamento — a resposta chega com a reunião perdida há
 *  dias e é ela que precisa cair aqui pra virar aviso e remarcação. Quem protege
 *  contra acordar conversa velha continua sendo o corte por ficha
 *  (LOOKBACK_MAX_MS + o marcador `ate`). */
const PASSADO_MAX_MS = 5 * 24 * 3600_000;

const desligado = () => (process.env.EP_RESPOSTAS_OFF || '').trim() === '1';

/** Mesma chave do CRM e do blastRespostas: DDD + últimos 8 (ignora 9º dígito e DDI). */
function telKey(raw: string | null | undefined): string | null {
  const d = String(raw || '').replace(/\D/g, '').replace(/^55/, '');
  if (d.length < 10) return null;
  return d.slice(0, 2) + d.slice(-8);
}

const RE_REMARCAR = /\b(remarcar|remarca|adiar|cancelar|cancela|desmarcar|n[ãa]o vou|n[ãa]o consigo|n[ãa]o poderei|n[ãa]o vai dar|outro dia|outro hor[áa]rio|nesse hor[áa]rio n[ãa]o)\b/i;

// ── O que conta como CONFIRMAR MESMO ────────────────────────────────────────
// Regra do dono (04/08): "confirmaram quando confirmar mesmo". Então o campo
// presenca_confirmada_at é apertado de propósito, em dois caminhos:
//
//   1. A mensagem INTEIRA é uma afirmativa. "Sim", "ok", "👍" respondendo ao
//      pedido de confirmação é confirmação. O `$` no fim é o que separa isso de
//      "ok, mas quanto vou gastar?" — que é pergunta, não presença.
//   2. Verbo explícito de confirmar em qualquer lugar da frase.
//
// Nada de "beleza" solto no meio de um parágrafo: contar isso como presença
// enche o painel de gente que não vai aparecer, que é exatamente o problema que
// o agente existe pra resolver.
const RE_AFIRMATIVA_INTEIRA = /^(sim+|isso|ok|okay|okey|blz|beleza|certo|combinado|confirmo|confirmado|confirmada|positivo|claro|perfeito|show|t[áa]|t[áa] bom|ta bom|vou sim|estarei|estou|t[ôo] dentro|com certeza)[\s!.,👍✅🙏😊🤝👌]*$/i;
const RE_CONFIRMA_EXPLICITA = /\b(confirmo|confirmado|confirmada|confirmando|estarei presente|estarei sim|estarei l[áa]|vou estar|pode contar comigo|pode deixar que eu estarei)\b/i;
/** Emoji sozinho também é resposta — e "👍" pra "responde SIM" é sim. */
const RE_SO_EMOJI_POSITIVO = /^[\s👍✅🙏😊🤝👌❤️😀]+$/;

/**
 * "Quero esse horário" dito com outras palavras.
 *
 * Existe por um caso REAL do primeiro dia da régua do SIM (22/09/2026): o Vitor
 * perdeu o horário às 15h32, respondeu *"Trava o horário"* às 15h38, e nada
 * aconteceu. `confirmouMesmo` é apertado de propósito (a mensagem inteira tem que
 * ser uma afirmativa) e "Trava o horário" não é afirmativa, é pedido. Resultado:
 * a pessoa fez exatamente o que a mensagem pediu e o robô ficou mudo, enquanto a
 * recepção da linha respondia "sou a Duda, o que você precisa?".
 *
 * Só vale pra quem PERDEU o horário (o robô marcou vermelho ou liberou): é um
 * pedido de volta, não uma confirmação de presença, e por isso não sobe
 * `presenca_confirmada_at` sozinho. Pedido de remarcar continua ganhando de tudo.
 */
// As bordas \b não são decoração: sem elas "entrava" casa com "trava", e
// uma frase como "quando eu entrava no site" viraria pedido de horário.
const RE_QUER_DE_VOLTA = /\b(trava|travar|travo|segura|segurar|mant[eé]m|manter|quero\s+(?:o\s+)?(?:meu\s+)?hor[áa]rio|quero\s+(?:a\s+)?(?:minha\s+)?reuni[ãa]o|pode\s+(?:marcar|agendar|manter)|continua\s+valendo|ainda\s+quero|tenho\s+interesse)\b/i;

export function querODeVolta(textos: string[]): boolean {
  const limpos = textos.map(t => t.trim()).filter(Boolean);
  if (!limpos.length) return false;
  if (limpos.some(t => RE_REMARCAR.test(t))) return false;
  return limpos.some(t => RE_QUER_DE_VOLTA.test(t));
}

/** Confirmou de verdade? Pedido de remarcar sempre ganha: "ok, mas preciso
 *  remarcar" é o contrário de presença, por mais que comece com "ok". */
export function confirmouMesmo(textos: string[]): boolean {
  const limpos = textos.map(t => t.trim()).filter(Boolean);
  if (!limpos.length) return false;
  if (limpos.some(t => RE_REMARCAR.test(t))) return false;
  return limpos.some(t =>
    RE_AFIRMATIVA_INTEIRA.test(t) || RE_SO_EMOJI_POSITIVO.test(t) || RE_CONFIRMA_EXPLICITA.test(t));
}

export function pediuRemarcar(textos: string[]): boolean {
  return textos.some(t => RE_REMARCAR.test(t));
}

/** O selo é uma LEITURA pro humano — o texto da pessoa vai inteiro logo abaixo.
 *  O que ele NÃO faz é inventar presença: só sobe pra ✅ quem confirmou mesmo.
 *
 *  `jaResolvido` é o robô de remarcação avisando que já trocou o horário: sem
 *  isso o recado abre com um alerta sobre um problema que ele mesmo fechou. */
export function selo(textos: string[], jaResolvido = false): { icone: string; titulo: string } {
  if (jaResolvido) return { icone: '🔄', titulo: 'REMARCADO PELO ROBÔ' };
  if (pediuRemarcar(textos)) return { icone: '⚠️', titulo: 'PODE QUERER REMARCAR' };
  if (confirmouMesmo(textos)) return { icone: '✅', titulo: 'CONFIRMOU PRESENÇA' };
  return { icone: '💬', titulo: 'RESPONDEU' };
}

interface Msg { texto: string; tipo: string; momment: string }

/** O aviso que cai no WhatsApp do Thiago e do Diego. */
export function montarAviso(
  ficha: { cliente_nome: string | null; cliente_telefone: string | null; quando: string | null; vendedor_nome: string | null },
  msgs: Msg[],
  jaResolvido = false,
): string {
  const textos = msgs.map(m => m.texto).filter(Boolean);
  const s = selo(textos, jaResolvido);
  const tel = String(ficha.cliente_telefone || '').replace(/\D/g, '');

  // Mídia conta separado: áudio sobre o ponto é o recado mais rico que chega, e
  // quem só lê texto passa direto por ele.
  const midias = new Map<string, number>();
  for (const m of msgs) {
    if (m.tipo && m.tipo !== 'texto') midias.set(m.tipo, (midias.get(m.tipo) ?? 0) + 1);
  }
  // Plural escrito à mão: "imagem"+s vira "imagems". Recado interno pode ser
  // seco, não pode ser mal escrito — é o cartão de visita do robô com o dono.
  const rotuloMidia: Record<string, [string, string]> = {
    imagem: ['imagem', 'imagens'],
    audio: ['áudio', 'áudios'],
    video: ['vídeo', 'vídeos'],
    documento: ['documento', 'documentos'],
    localizacao: ['localização', 'localizações'],
  };
  const linhaMidia = [...midias.entries()]
    .map(([tipo, n]) => `${n} ${(rotuloMidia[tipo] ?? [tipo, tipo])[n > 1 ? 1 : 0]}`).join(' · ');

  return [
    `${s.icone} *${s.titulo}* — eletroposto`,
    '',
    `*${ficha.cliente_nome || 'Sem nome'}*`,
    ficha.quando ? `Reunião: *${quandoPorExtenso(ficha.quando)}*` : 'Sem horário na ficha',
    `Com: *${ficha.vendedor_nome || '—'}*`,
    `WhatsApp: wa.me/${tel}`,
    '',
    '_Escreveu:_',
    ...(textos.length ? textos.slice(0, 8).map(t => `• ${t.slice(0, 400)}`) : ['• (só mídia, sem texto)']),
    ...(linhaMidia ? ['', `📎 ${linhaMidia}`] : []),
    '',
    '_Respondeu à automação da agenda. Nessa linha ninguém responde por robô — a bola está com você._',
  ].join('\n');
}

/**
 * O aviso ao consultor dono quando o lead de um card da AGENDA EM LOTE escreve na
 * 5040 (13/10/2026). Texto fixado pelo dono: campo vazio some com a linha dele,
 * emoji só na primeira linha, sem travessão. Várias mensagens da mesma leva vêm
 * juntas, uma por linha, e o conjunto é cortado em 400 caracteres.
 */
export function montarAvisoLote(
  ficha: { cliente_nome: string | null; cliente_telefone: string | null; quando: string | null; vendedor_nome: string | null },
  msgs: Msg[],
): string {
  const nome = String(ficha.cliente_nome || '').trim();
  const tel = String(ficha.cliente_telefone || '').replace(/\D/g, '');
  const consultor = String(ficha.vendedor_nome || '').trim();
  const quando = ficha.quando ? quandoPorExtenso(ficha.quando) : '';
  const reuniao = quando ? (consultor ? `${quando}, com ${consultor}` : quando) : '';
  let escreveu = msgs.map(m => m.texto).filter(Boolean).join('\n').trim();
  if (!escreveu) {
    // Só mídia: o campo não está vazio, o lead mandou algo. Sem isto o consultor
    // leria um aviso sem conteúdo.
    const tipos = [...new Set(msgs.map(m => m.tipo).filter(t => t && t !== 'texto'))];
    escreveu = tipos.length ? `(mensagem sem texto: ${tipos.join(', ')})` : '';
  }
  escreveu = escreveu.slice(0, 400);
  return [
    '💬 *LEAD DA SUA AGENDA ESCREVEU NA 5040*',
    nome ? `*Cliente:* ${nome}` : '',
    tel ? `*WhatsApp:* wa.me/${tel}` : '',
    reuniao ? `*Reunião:* ${reuniao}` : '',
    escreveu ? `\n*O que escreveu:* ${escreveu}` : '',
    '\n_Card do cadastro de investidores. O robô não respondeu a ele: quem responde é você._',
  ].filter(Boolean).join('\n');
}

interface Ficha {
  id: number;
  cliente_nome: string | null;
  cliente_telefone: string | null;
  quando: string | null;
  vendedor_nome: string | null;
  created_by: string | null;
  status: string | null;
  confirmacao_at: string | null;
  lembrete_1h_at: string | null;
  lembrete_5min_at: string | null;
}

export type ResultadoRespostas = {
  avisados: number;
  /** Reuniões que o robô moveu sozinho nesta rodada (ver eletropostoRemarcar). */
  remarcadas: number;
  erros: number;
  motivo?: string;
  previa?: Array<{ id: number; cliente: string; mensagens: number; aviso: string }>;
};

const zero = (motivo?: string): ResultadoRespostas =>
  ({ avisados: 0, remarcadas: 0, erros: 0, ...(motivo ? { motivo } : {}) });

export async function runEletropostoRespostasTick(opts: { dry?: boolean } = {}): Promise<ResultadoRespostas> {
  if (desligado()) return zero('desligado');

  const agora = Date.now();

  // 1) Fichas que a automação TOCOU. Sem toque não há resposta "à automação" —
  //    e conversa que o humano já estava tendo não é assunto deste agente.
  const { data: fichas, error: eFichas } = await supabaseGerador
    .from('agendamentos')
    .select('id, cliente_nome, cliente_telefone, quando, vendedor_nome, created_by, status, confirmacao_at, lembrete_1h_at, lembrete_5min_at')
    // `nao_atendeu` entra junto de propósito (14/08/2026). Desde que o robô da
    // agenda passou a marcar ausente sozinho 15 min depois do lembrete de 1h,
    // ficar só em `agendado` abriria o pior buraco possível: a pessoa escreve
    // "confirmo, estou indo" 20 minutos antes e NINGUÉM vê — nem o recado pro
    // Thiago sai, nem a presença sobe, nem o robô de remarcação roda.
    // `cancelado` entra desde 22/09/2026 por causa da RÉGUA DO SIM: quem marca e
    // não confirma perde o horário com status `cancelado` (ver eletropostoCobraSim,
    // que explica por que não é `nao_atendeu`). A mensagem de liberação convida a
    // pessoa a responder, e resposta que ninguém lê é a pior versão desse convite.
    // Só passa o cancelamento DO ROBÔ: o filtro por carimbo está logo abaixo, e é
    // ele que impede este agente de acordar conversa de reunião cancelada por gente.
    .in('status', ['agendado', 'nao_atendeu', 'cancelado'])
    .gte('quando', new Date(agora - PASSADO_MAX_MS).toISOString())
    .or('confirmacao_at.not.is.null,lembrete_1h_at.not.is.null,lembrete_5min_at.not.is.null')
    // 300 -> 800 (13/10/2026): os cards da agenda em lote (centenas, todos com
    // `confirmacao_at`) ENTRAM nesta consulta de propósito, porque quando o lead
    // deles escreve a equipe precisa saber. A consulta não tem ordem, e 300 cortaria
    // gente de verdade calado. O PostgREST corta em 1000 de qualquer jeito.
    .limit(800);
  if (eFichas) { logger.error('ep-respostas', 'ler fichas falhou', eFichas); return { ...zero('erro_fichas'), erros: 1 }; }

  // A PONTE do eletroposto (21/12/2026): card com fluxo ativo em `ep_ponte:<id>` entra na leitura mesmo fora do filtro
  // acima (status, `quando` dos últimos 5 dias, carimbo de toque), para a resposta da pessoa SEMPRE ser vista. Sem fluxo
  // ativo, a consulta e o comportamento dos demais cards ficam idênticos.
  const ponteAtivos = new Map<number, EstadoPonte>();
  // Só com a ponte LIGADA e não desligada na hora (EP_PONTE_LIGADO=1 e sem EP_PONTE_OFF=1): desligada, a consulta não muda e a ponte não é chamada.
  try {
    if (ponteAtiva()) for (const [pid, pe] of await lerEstadosPonte()) if (pe.etapa !== 'encerrado') ponteAtivos.set(pid, pe);
  } catch (e) { logger.error('ep-respostas', 'ler estados da ponte falhou', e); }
  const fichasLidas: Ficha[] = [...((fichas ?? []) as Ficha[])];
  const faltamDaPonte = [...ponteAtivos.keys()].filter(pid => !fichasLidas.some(f => f.id === pid));
  if (faltamDaPonte.length) {
    const { data: extras, error: eExtras } = await supabaseGerador
      .from('agendamentos')
      .select('id, cliente_nome, cliente_telefone, quando, vendedor_nome, created_by, status, confirmacao_at, lembrete_1h_at, lembrete_5min_at')
      .in('id', faltamDaPonte)
      .limit(500);
    if (eExtras) logger.error('ep-respostas', 'ler cards da ponte falhou', eExtras);
    else fichasLidas.push(...((extras ?? []) as Ficha[]));
  }
  if (!fichasLidas.length) return zero('ninguem_tocado');

  // Sem toque não entra, e o filtro é REFEITO aqui de propósito: se o `.or()` da
  // consulta mudar (ou o cliente devolver a mais), uma ficha sem toque cairia no
  // piso de 3 dias e viraria alerta em cima de conversa que o humano já tinha.
  // Quem a régua do SIM liberou: é o único `cancelado` que este agente enxerga,
  // e é o carimbo que autoriza devolver o horário se a pessoa aparecer.
  const { data: liberadas } = await supabase
    .from('system_state').select('key').like('key', `${EP_LIBERADO_PREFIX}%`).limit(1000);
  const liberadasPeloRobo = new Set(
    (liberadas ?? []).map(m => Number(String(m.key).slice(EP_LIBERADO_PREFIX.length))).filter(Number.isInteger));

  const porChave = new Map<string, Ficha>();
  // AGENDA EM LOTE (13/10/2026): o card da origem `cadastro_eletroposto` NUNCA entra
  // em `porChave`, que é o caminho com efeitos (presença, `lead_resposta_at`,
  // remarcação, mover card). Ele vai para esta lista à parte, que só AVISA o
  // consultor dono quando o lead escreve: com o card na agenda a recepção se cala e
  // a Helena fecha a sessão, e sem isto ninguém saberia que o lead escreveu.
  const soAviso = new Map<string, Ficha>();
  for (const f of fichasLidas) {
    if (f.status === 'cancelado' && !liberadasPeloRobo.has(f.id)) continue;
    // Produto por FAMÍLIA, não por lista fixa — tem que cobrir exatamente quem o
    // agente de agenda toca (eletropostoAgenda usa o mesmo teste). Se os dois
    // discordarem, o lead recebe a confirmação, responde "SIM" e ninguém é avisado.
    if (!ehOrigemEletroposto(f.created_by)) continue;
    if (!f.confirmacao_at && !f.lembrete_1h_at && !f.lembrete_5min_at && !ponteAtivos.has(f.id)) continue;
    const k = telKey(f.cliente_telefone);
    if (!k) continue;
    if (ehCardSemAvisoAutomatico(f.created_by)) { soAviso.set(k, f); continue; }
    porChave.set(k, f);
  }
  // Quem também tem um card normal segue o comportamento normal dele, sem o aviso
  // novo em duplicidade: só fica no `soAviso` a pessoa cujo ÚNICO card é do lote.
  for (const k of [...soAviso.keys()]) if (porChave.has(k)) soAviso.delete(k);
  if (porChave.size === 0 && soAviso.size === 0) return zero('ninguem_tocado');

  // Quem está em conversa com a Helena (agente de investidores, 10/10/2026) é
  // dela enquanto a sessão estiver ativa: dois robôs respondendo a mesma pessoa é
  // o erro que esta linha já pagou. Acontece quando alguém que ela chamou marca
  // reunião pela página no meio da conversa; a Helena fecha a sessão na chamada
  // seguinte dela (até 5 min) e a ficha volta a ser atendida aqui, sem perder
  // mensagem, porque a leitura daqui anda por marcador. Sem conseguir ler as
  // sessões, a rodada inteira espera a próxima.
  const daHelena = await chavesDaHelena();
  if (!daHelena) return { ...zero('erro_posse_investidor'), erros: 1 };
  for (const [k, f] of [...porChave]) {
    const chave = chaveContato(f.cliente_telefone);
    if (chave && daHelena.has(chave)) porChave.delete(k);
  }
  // Mesma regra para o lote: enquanto a Helena segura a sessão, é ela quem responde;
  // fechada a sessão, o aviso sai na rodada seguinte, porque a leitura anda por marcador.
  for (const [k, f] of [...soAviso]) {
    const chave = chaveContato(f.cliente_telefone);
    if (chave && daHelena.has(chave)) soAviso.delete(k);
  }
  if (porChave.size === 0 && soAviso.size === 0) return zero('ninguem_tocado');

  // 2) Marcadores: até onde cada ficha já foi avisada.
  const { data: marcadores } = await supabase
    .from('system_state').select('key, value')
    .like('key', `${EP_RESPOSTA_PREFIX}%`)
    .limit(1000);
  const jaAvisadoAte = new Map<number, string>();
  for (const m of marcadores ?? []) {
    const id = Number(String(m.key).slice(EP_RESPOSTA_PREFIX.length));
    const ate = ((m.value ?? {}) as { ate?: string }).ate;
    if (Number.isInteger(id) && ate) jaAvisadoAte.set(id, ate);
  }

  // Corte por ficha: o mais recente entre o 1º toque da automação e o último
  // aviso já dado. Mensagem anterior a isso não é resposta à automação.
  const pisoGlobal = new Date(agora - LOOKBACK_MAX_MS).toISOString();
  const corteDaFicha = new Map<number, string>();
  for (const f of [...porChave.values(), ...soAviso.values()]) {
    const toques = [f.confirmacao_at, f.lembrete_1h_at, f.lembrete_5min_at].filter(Boolean) as string[];
    const primeiroToque = toques.sort()[0];
    const corte = [primeiroToque, jaAvisadoAte.get(f.id) ?? '', pisoGlobal].filter(Boolean).sort().pop()!;
    corteDaFicha.set(f.id, corte);
  }
  const menorCorte = [...corteDaFicha.values()].sort()[0] ?? pisoGlobal;

  // 3) Inbound da linha desde o menor corte. Uma consulta só; o recorte fino é
  //    por ficha, em JS.
  const teto = new Date(agora - ESPERA_MS).toISOString();
  const { data: msgs, error: eMsgs } = await supabase
    .from('wa_mensagens')
    .select('telefone, texto, tipo, momment')
    .eq('from_me', false)
    .eq('is_group', false)
    .eq('instancia', INSTANCE_ID_IO)
    .gte('momment', menorCorte)
    .lte('momment', teto)
    .order('momment', { ascending: true })
    .limit(1000);
  if (eMsgs) { logger.error('ep-respostas', 'ler wa_mensagens falhou', eMsgs); return { ...zero('erro_inbound'), erros: 1 }; }
  if (!msgs?.length) return zero('sem_inbound');

  const porFicha = new Map<number, Msg[]>();
  for (const m of msgs) {
    const k = telKey(m.telefone);
    if (!k) continue;
    const f = porChave.get(k) ?? soAviso.get(k);
    if (!f) continue;
    const momment = String(m.momment);
    if (momment <= (corteDaFicha.get(f.id) ?? pisoGlobal)) continue;
    const lista = porFicha.get(f.id) ?? [];
    lista.push({ texto: String(m.texto || '').trim(), tipo: String(m.tipo || 'texto'), momment });
    porFicha.set(f.id, lista);
  }
  if (porFicha.size === 0) return zero('ninguem_respondeu');

  // 4) Avisa.
  let avisados = 0, erros = 0, remarcadas = 0;
  const previa: NonNullable<ResultadoRespostas['previa']> = [];
  // WhatsApp do consultor, pra confirmação de remarcação lembrar de onde vem o link.
  const telPorConsultor = await carregarConsultores();

  for (const [id, lista] of porFicha) {
    if (avisados >= MAX_AVISOS_POR_TICK) break;
    const ficha = [...porChave.values(), ...soAviso.values()].find(f => f.id === id)!;

    // ── CARD DA AGENDA EM LOTE: SÓ AVISA O CONSULTOR DONO (13/10/2026) ───────
    // Nada de `lead_resposta_at`, presença, `passoDeRemarcacao`, mover card ou
    // mensagem ao lead. O mesmo marcador `ep_resposta:<id>` controla a repetição.
    if (ehCardSemAvisoAutomatico(ficha.created_by)) {
      // A PONTE (21/12/2026): se o card tem fluxo ativo, a resposta é tratada por ela (sim, não, dúvida, queixa, checagem).
      // 'segue' = não era resposta ao fluxo: o aviso ao consultor sai como sempre. 'adiado' = fora da janela ou envio
      // recusado: sem marcador, a próxima rodada tenta de novo.
      const ponte = ponteAtivos.get(id);
      if (ponte) {
        const rp = await tratarRespostaPonte(ficha, ponte, lista, { dry: opts.dry });
        if (rp.resultado !== 'segue') {
          if (opts.dry) {
            previa.push({ id, cliente: String(ficha.cliente_nome || '—'), mensagens: lista.length,
              aviso: `[ponte] ${rp.acao ?? rp.resultado}: ${(rp.bolhas ?? []).join(' | ')}` });
          } else if (rp.resultado === 'tratado') {
            const atePonte = lista.map(m => m.momment).sort().pop()!;
            const agoraPonte = new Date().toISOString();
            await supabase.from('system_state').upsert(
              { key: `${EP_RESPOSTA_PREFIX}${id}`, value: { ate: atePonte, avisado_em: agoraPonte }, updated_at: agoraPonte },
              { onConflict: 'key' },
            );
          }
          continue;
        }
      }
      const texto = montarAvisoLote(ficha, lista);
      if (opts.dry) {
        previa.push({ id, cliente: String(ficha.cliente_nome || '—'), mensagens: lista.length, aviso: texto });
        avisados++;
        continue;
      }
      const dono = String(ficha.vendedor_nome || '');
      const destino = String(telPorConsultor.get(dono) || EQUIPE[dono.trim().toLowerCase()] || '').replace(/\D/g, '');
      if (!destino) {
        // Sem o marcador: o aviso tenta de novo quando o número for cadastrado.
        logger.error('ep-respostas', 'lead da agenda em lote escreveu e o consultor não tem WhatsApp', { id, dono });
        erros++;
        continue;
      }
      const ateLote = lista.map(m => m.momment).sort().pop()!;
      const agoraLote = new Date().toISOString();
      await supabase.from('system_state').upsert(
        { key: `${EP_RESPOSTA_PREFIX}${id}`, value: { ate: ateLote, avisado_em: agoraLote }, updated_at: agoraLote },
        { onConflict: 'key' },
      );
      // EP_AVISOS_INTERNOS_OFF=1: o marcador ep_resposta acima fica gravado; só o envio ao consultor é pulado.
      if (pularAvisoInterno('LEAD DA SUA AGENDA ESCREVEU NA 5040', id)) continue;
      try {
        await sendWhatsApp(destino, texto, 'io');
        avisados++;
        logger.info('ep-respostas', `lead da agenda em lote #${id} avisou ${dono}`);
      } catch (e) {
        logger.error('ep-respostas', 'falha ao avisar o consultor do lote', { id, erro: String(e) });
        erros++;
      }
      continue;
    }

    if (opts.dry) {
      // `dry` também simula a remarcação: ele decide igual e não envia nem grava,
      // então o ?dry=1 mostra a conversa que o robô teria — que é o que se quer
      // conferir antes de deixar um robô mexer na agenda.
      const seco = await passoDeRemarcacao(
        ficha, lista.map(m => m.texto).filter(Boolean),
        telPorConsultor.get(String(ficha.vendedor_nome || '')) ?? null, { dry: true },
      ).catch(() => ({ acao: 'nada' as const }));
      const aviso = montarAviso(
        seco.acao === 'remarcou' ? { ...ficha, quando: seco.para } : ficha,
        lista, seco.acao === 'remarcou');
      const extra = linhaDoAviso(seco);
      previa.push({
        id, cliente: String(ficha.cliente_nome || '—'), mensagens: lista.length,
        aviso: extra ? `${aviso}\n\n${extra}` : aviso,
      });
      avisados++;
      continue;
    }

    // Marca ANTES de enviar: falha de envio não pode virar aviso repetido a cada
    // 5 min pro mesmo recado. Perder um aviso é melhor que virar spam interno.
    const ate = lista.map(m => m.momment).sort().pop()!;
    const nowIso = new Date().toISOString();
    await supabase.from('system_state').upsert(
      { key: `${EP_RESPOSTA_PREFIX}${id}`, value: { ate, avisado_em: nowIso }, updated_at: nowIso },
      { onConflict: 'key' },
    );

    // Presença na ficha: só sobe quem confirmou mesmo, e CAI quem depois pediu
    // pra remarcar. Sem essa segunda metade o painel guardaria pra sempre um
    // "confirmou" de quem já avisou que não vem.
    const textosDaVez = lista.map(m => m.texto).filter(Boolean);
    const marcarPresenca = confirmouMesmo(textosDaVez);
    const desmarcarPresenca = pediuRemarcar(textosDaVez);
    // `lead_resposta_at` vai SEMPRE que a pessoa fala, qualquer que tenha sido o
    // teor. Ele não é presença nem intenção: é o carimbo de "esta pessoa não está
    // em silêncio", e é o que a agenda do /gerador lê pra tirar o card do amarelo
    // (e o que as duas réguas de vermelho leem pra não marcar quem conversa). O
    // marcador `ep_resposta:<id>` diz a mesma coisa, mas mora no OUTRO projeto —
    // a tela não o enxerga.
    const patch: Record<string, string | null> = { lead_resposta_at: nowIso };
    if (marcarPresenca || desmarcarPresenca) patch.presenca_confirmada_at = marcarPresenca ? nowIso : null;
    await supabaseGerador.from('agendamentos')
      .update(patch)
      .eq('id', id)
      .then(undefined, (e: unknown) => logger.error('ep-respostas', 'gravar resposta/presença falhou', { id, erro: String(e) }));

    /** O horário dele já é de outra pessoa: em vez de brigar pelo slot, o robô
     *  põe horários novos na mesa (ver logo abaixo). */
    let slotFoiTomado = false;
    /** A marca do robô (vermelho ou horário liberado) foi desfeita nesta rodada:
     *  a pessoa apareceu e o horário dela ainda estava de pé. */
    let voltouPelaMarca = false;

    // A VOLTA DO NÃO ATENDIDO AUTOMÁTICO. O robô da agenda marca ausente por
    // silêncio; quem confirma depois disso desfaz a marca — a previsão dele
    // estava errada e quem tem a palavra final é a pessoa.
    //
    // Só desfaz o que o ROBÔ marcou (o carimbo `ep_nao_atendeu_auto:<id>` é a
    // prova). "Não atendeu" escrito por gente é registro de quem estava lá e
    // ficou esperando — nenhum robô apaga isso por causa de um "ok".
    // A régua do SIM libera com `cancelado` e carimbo próprio; a régua do vermelho
    // marca `nao_atendeu`. Os dois voltam pelo mesmo caminho, e nos dois é o
    // CARIMBO que separa a marca do robô da decisão de uma pessoa.
    const marcaDoRobo = ficha.status === 'nao_atendeu' ? EP_NAO_ATENDEU_PREFIX
      : ficha.status === 'cancelado' ? EP_LIBERADO_PREFIX : null;
    // "Trava o horário" vale tanto quanto "SIM" pra quem PERDEU o horário: os
    // dois querem a mesma coisa, e foi a mensagem do robô que pediu a resposta.
    const pediuDeVolta = querODeVolta(textosDaVez);
    if ((marcarPresenca || pediuDeVolta) && marcaDoRobo) {
      const { data: carimbo } = await supabase
        .from('system_state').select('key').eq('key', `${marcaDoRobo}${id}`).maybeSingle();
      if (carimbo) {
        const { error: eVolta } = await supabaseGerador.from('agendamentos')
          .update({ status: 'agendado' }).eq('id', id).eq('status', ficha.status);
        // 23505 = o quadro daquele consultor naquele horário já é de outra
        // pessoa. Desde 19/08 o vermelho LIBERA o horário na vitrine da LP, e
        // quem sumiu pode voltar depois de o slot ter sido vendido: a ficha não
        // pode voltar pra `agendado` por cima de quem chegou no lugar dela.
        // Nesse caso o robô não some — ele oferece horário novo na hora.
        if (eVolta && String((eVolta as { code?: string }).code) === '23505') {
          slotFoiTomado = true;
          logger.info('ep-respostas', `ficha ${id} confirmou tarde: o horário já tinha sido revendido`);
        } else if (eVolta) {
          logger.error('ep-respostas', 'desfazer não atendido falhou', { id, erro: String(eVolta) });
        } else {
          voltouPelaMarca = true;
          // Ele pediu o horário de volta e o horário voltou: isso É presença
          // confirmada, e sem esta linha o card continuaria amarelo e as réguas
          // de vermelho voltariam a mirar nele amanhã.
          if (!marcarPresenca) {
            await supabaseGerador.from('agendamentos')
              .update({ presenca_confirmada_at: nowIso }).eq('id', id)
              .then(undefined, () => {});
          }
          // O carimbo sai junto: ele existe pra dizer "esta marca é do robô", e a
          // marca deixou de existir. Deixá-lo travaria a remarcação de amanhã.
          await supabase.from('system_state').delete().eq('key', `${marcaDoRobo}${id}`)
            .then(undefined, () => {});
          logger.info('ep-respostas', `ficha ${id} voltou pra agendado depois da marca do robô (${marcaDoRobo})`);
        }
      }
    }

    // Remarcação automática. Roda ANTES do aviso pra que o Thiago e o Diego já
    // recebam o recado com o desfecho ("remarcado pro dia X") em vez de um alerta
    // sobre um problema que o robô resolveu no mesmo minuto. Ele nunca cancela e
    // nunca troca de consultor — o pior caso é não fazer nada e o alerta sair
    // igual ao de antes. Falha aqui não pode engolir o aviso: por isso o try.
    let posRemarcacao: string | null = null;
    let novoQuando: string | null = null;
    try {
      const r = slotFoiTomado
        // Quem chegou tarde não recebe "sua reunião está de pé": recebe a lista
        // dos próximos horários, com a frase que explica o que aconteceu. É
        // resposta a quem ACABOU de escrever: transacional, senão carimba
        // `ep_oferta_fria:` e come o teto do frio (e some em domingo/humano).
        ? await ofertarPorConta(ficha, bolhasSlotTomado, { rodada: 1, transacional: true })
        : await passoDeRemarcacao(
          ficha, textosDaVez, telPorConsultor.get(String(ficha.vendedor_nome || '')) ?? null);
      posRemarcacao = linhaDoAviso(r);
      if (slotFoiTomado) {
        // O Thiago precisa ler isto em UMA linha: a pessoa apareceu, o horário
        // dela já não existia, e o robô não deixou ela no vácuo.
        const cabecalho = '⚠️ Ele apareceu DEPOIS de o horário dele ter sido liberado e vendido pra outra pessoa.';
        posRemarcacao = posRemarcacao ? `${cabecalho}\n${posRemarcacao}` : cabecalho;
      }
      if (r.acao === 'remarcou') { remarcadas++; novoQuando = r.para; }
    } catch (e) {
      logger.error('ep-respostas', 'passo de remarcação falhou', { id, erro: String(e) });
    }
    // O aviso é montado DEPOIS do robô agir, por dois motivos: o selo é a
    // primeira linha que o Thiago lê (um "⚠️ PODE QUERER REMARCAR" no topo de um
    // recado que termina em "já remarquei" o faz abrir o CRM à toa), e o horário
    // do cabeçalho tem que ser o NOVO — a ficha em memória ainda tem o velho.
    const aviso = montarAviso(
      novoQuando ? { ...ficha, quando: novoQuando } : ficha, lista, !!novoQuando);
    // Quem perdeu o horário na régua do SIM e voltou a falar tem que chegar
    // ETIQUETADO: sem esta linha o recado parece o de um lead comum, e o Thiago
    // abriria o CRM pra descobrir sozinho por que o card está cancelado.
    const notaRegua = ficha.status !== 'cancelado' ? null
      : voltouPelaMarca
        ? '🔓 Ele tinha perdido o horário por silêncio (régua do SIM) e confirmou agora. Devolvi o mesmo horário.'
        : slotFoiTomado ? null
          : '🔓 Ele perdeu o horário por silêncio (régua do SIM) e apareceu agora. O horário dele já voltou pra vitrine.';
    const avisoFinal = [aviso, notaRegua, posRemarcacao].filter(Boolean).join('\n\n');

    // EP_AVISOS_INTERNOS_OFF=1: marcador, presença (presenca_confirmada_at), remarcação e volta do NÃO ATENDIDO
    // já foram feitos acima; só o envio do RESPONDEU à equipe é pulado.
    if (pularAvisoInterno('RESPONDEU — eletroposto', id)) continue;
    try {
      const envios = await Promise.allSettled(Object.values(EQUIPE).map(num => sendWhatsApp(num, avisoFinal, 'io')));
      const ok = envios.filter(e => e.status === 'fulfilled').length;
      if (ok === 0) throw new Error('nenhum destinatário recebeu');
      avisados++;
      logger.info('ep-respostas', `resposta da ficha #${id} avisada a ${ok}/${envios.length}`);
    } catch (e) {
      logger.error('ep-respostas', 'falha ao avisar', { id, erro: String(e) });
      erros++;
    }
  }

  return { avisados, remarcadas, erros, ...(opts.dry ? { motivo: 'dry', previa } : {}) };
}
