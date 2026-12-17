// ─────────────────────────────────────────────────────────────────────────────
// A CONFIRMAÇÃO DA LIGAÇÃO (ordem do dono, 17/12/2026), ETAPA 1. Puro de envio: nada aqui manda mensagem.
//
// Uns minutos antes do horário marcado a Duda pergunta ao cliente "pode confirmar a ligação?" (solarAgendaGiovanna.ts, no lugar do "Oi, como
// vai?" de 5 minutos). SÓ quando o cliente confirma o consultor recebe a ficha de ligar (vivo.ts, acaoConfirmarLigacao). Esta etapa é ADITIVA:
// nenhum aviso que já existe é cortado e nenhum status de card muda.
//
// O que mora aqui, sem puxar ficha.ts, o SDK da Anthropic nem o zapiClient (o módulo da agenda da Giovanna importa este arquivo):
//  · o interruptor `confirma_ligacao` (ag5040_interruptores; chave ausente = LIGADO; false = o "oi" antigo e nenhuma captura);
//  · os textos: a pergunta (variante A e B), o fato que vai ao modelo e a bolha de fechamento;
//  · as chaves do system_state: a pendência, a confirmação e a reserva da ficha;
//  · a leitura da pendência de um card e a janela em que ela vale;
//  · o classificador determinístico do "sim" curto.
// Telefone do cliente nunca entra em chave, valor nem log.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { linhaSegura } from '../../utils/linhaSegura';
import { ligado } from './interruptores';
import { agenteAtendeEste, chaveDaPosse, lerPosse } from './posse';
import { horaPorExtenso } from './personas/comum';
import { diaBRT } from './relogio';
import { primeiroNome } from './textosAgenda';

export const NOME_DO_INTERRUPTOR = 'confirma_ligacao' as const;

/** O interruptor. Env AGENTES5040_CONFIRMA_LIGACAO ('1' liga, '0' desliga) vence a chave do banco; chave ausente = LIGADO. */
export const confirmaLigacaoLigada = (): Promise<boolean> => ligado(NOME_DO_INTERRUPTOR);

// ── as chaves do system_state ────────────────────────────────────────────────

/** O ISO normalizado do horário do card (o mesmo texto no envio e na leitura, venha o `quando` como vier do banco). '' = inválido. */
export function quandoIsoDoCard(quando: string | null | undefined): string {
  const t = Date.parse(String(quando ?? ''));
  return Number.isFinite(t) ? new Date(t).toISOString() : '';
}

/** A pergunta saiu: `solar_confirma_pend:<card>:<quando>`, com o horário do envio em `em`. */
export const PREFIXO_PENDENCIA = 'solar_confirma_pend:';
export const chavePendencia = (cardId: number, quandoIso: string): string => `${PREFIXO_PENDENCIA}${cardId}:${quandoIso}`;
/** O cliente confirmou (e a ficha ao consultor saiu ou pode ter saído): `solar_confirmou:<card>:<quando>`. */
export const chaveConfirmou = (cardId: number, quandoIso: string): string => `solar_confirmou:${cardId}:${quandoIso}`;
/** A reserva própria da ficha "cliente confirmou" (uma por card e horário), no estilo de `ag5040_ligar:<card>:<dia>`. */
export const chaveReservaDaFicha = (cardId: number, quandoIso: string): string => `ag5040_confirma:${cardId}:${quandoIso}`;
/** A reserva da ficha do "ligar agora" (vivo.ts), lida aqui para as duas fichas nunca saírem juntas. */
export const chaveLigarDoDia = (cardId: number, dia: string): string => `ag5040_ligar:${cardId}:${dia}`;

// ── a janela ─────────────────────────────────────────────────────────────────

/** A pergunta sai de 10 min antes a 2 min depois do horário (solarAgendaGiovanna); a resposta vale de 10 min antes a 40 min depois. */
export const JANELA_DA_RESPOSTA = Object.freeze({ antesMs: 10 * 60_000, depoisMs: 40 * 60_000 });

export function dentroDaJanelaDaResposta(quandoIso: string, falaMs: number): boolean {
  const q = Date.parse(quandoIso);
  return Number.isFinite(q) && Number.isFinite(falaMs) && falaMs >= q - JANELA_DA_RESPOSTA.antesMs && falaMs <= q + JANELA_DA_RESPOSTA.depoisMs;
}

// ── os textos ────────────────────────────────────────────────────────────────

/** "O" para Diego (e Thiago), "A" para as consultoras. A mesma regra do bom dia (SOCIOS_DO_SOLAR). */
export const artigoDoConsultor = (nome: string | null | undefined): 'A' | 'O' =>
  ['Diego', 'Thiago'].includes(primeiroNome(nome)) ? 'O' : 'A';
const contracaoDo = (nome: string | null | undefined): 'do' | 'da' => (artigoDoConsultor(nome) === 'O' ? 'do' : 'da');

/**
 * O primeiro nome do cliente para a pergunta, passado por linhaSegura (uma linha só, sem formatação, link nem emoji). Vazio = sem nome:
 * "Cliente" (o que o sistema grava sem nome), sem letra ou com uma letra só.
 */
export function primeiroNomeDoCliente(nome: string | null | undefined): string {
  const primeiro = linhaSegura(nome, 60).split(' ')[0] ?? '';
  const n = primeiro.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
  if (n.length < 2 || n.toLowerCase() === 'cliente') return '';
  // Tudo em maiúscula ou tudo em minúscula vira "Fulano"; "McDonald" e "Ana Lú" ficam como estão.
  return n === n.toUpperCase() || n === n.toLowerCase() ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : n;
}

/**
 * A pergunta ao cliente. `jaFalou` = já existe mensagem do cliente ou nossa para este telefone: variante A (sem apresentação). Primeiro
 * contato do dia: variante B (a Duda se apresenta). Sem nome: "Oi!" no lugar de "Oi, Nome!". '' = faltou consultor ou horário (não manda).
 */
export function perguntaDeConfirmacao(p: { nome?: string | null; consultor: string | null | undefined; quando: string; jaFalou: boolean }): string {
  const c = primeiroNome(p.consultor).replace(/[*_~`|]/g, '');
  const hora = horaPorExtenso(p.quando);
  if (!c || !hora) return '';
  const n = primeiroNomeDoCliente(p.nome);
  const oi = n ? `Oi, ${n}!` : 'Oi!';
  const apresentacao = p.jaFalou ? '' : ' Aqui é a Duda, da Irmãos na Obra.';
  return `${oi}${apresentacao} ${artigoDoConsultor(c)} ${c} vai te ligar às ${hora}. Pode confirmar a ligação? É só responder sim.`;
}

/** A bolha ao cliente DEPOIS de a ficha ter saído. null = sem consultor. */
export function bolhaConfirmado(consultor: string | null | undefined): string | null {
  const c = primeiroNome(consultor).replace(/[*_~`|]/g, '');
  return c ? `Fechado! ${artigoDoConsultor(c)} ${c} já te liga, pode deixar o telefone por perto.` : null;
}

/** O fato que vai ao modelo enquanto a pendência existe e não há confirmação. */
export function fatoDaConfirmacao(consultor: string, quando: string): string {
  const c = primeiroNome(consultor).replace(/[*_~`|]/g, '');
  return `A Duda perguntou ao cliente se confirma a ligação ${contracaoDo(c)} ${c} às ${horaPorExtenso(quando)}; ele ainda não confirmou.`;
}

/** "14:30", em Brasília. '' = instante inválido. */
export function horaHHMM(iso: string | null | undefined): string {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return '';
  const b = new Date(t - 3 * 3_600_000);
  return `${String(b.getUTCHours()).padStart(2, '0')}:${String(b.getUTCMinutes()).padStart(2, '0')}`;
}

// ── o "sim" curto (caminho determinístico) ──────────────────────────────────

/**
 * As respostas que valem como "sim" sem passar pelo modelo (depois de normalizar: minúsculas, sem acento, sem pontuação, sem emoji de ênfase,
 * letra repetida 3 vezes ou mais vira uma, palavra repetida em seguida vira uma, e o polegar para cima vale "ok"). Qualquer outra coisa
 * ("pode sim, obrigado", "sim mas só depois das 16h", "quem é?") vai ao modelo, com o fato da pendência no contexto.
 */
export const RESPOSTAS_SIM: readonly string[] = [
  'sim', 's', 'ss', 'sim sim', 'pode', 'pode sim', 'pode ligar', 'pode ser', 'pode ligar sim', 'ok', 'okay', 'blz', 'beleza', 'certo',
  'confirmo', 'confirmado', 'claro', 'com certeza', 'tranquilo', 'fechado', 'bora', 'uhum', 'aham', 'isso', '👍',
];

/** Palavras que desfazem o "sim". Com a lista fechada acima elas nunca passariam; ficam como cinto e suspensório. */
const NEGACAO = new Set(['nao', 'n', 'nunca', 'jamais', 'agora', 'depois', 'amanha', 'so', 'mas', 'porem', 'talvez', 'quem', 'quando', 'sem', 'nem', 'espera', 'pera', 'aguarda']);
const LIMITE_DO_SIM = 25;

export function normalizarResposta(texto: string | null | undefined): string {
  const t = String(texto ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\u{1F44D}/gu, ' ok ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/(\p{L})\1{2,}/gu, '$1')
    .replace(/\s+/g, ' ').trim();
  return t.split(' ').filter((p, i, a) => i === 0 || p !== a[i - 1]).join(' ');
}

const SIM_NORMALIZADO: ReadonlySet<string> = new Set(RESPOSTAS_SIM.map(r => normalizarResposta(r)));
const SIM_DE_UMA_PALAVRA: ReadonlySet<string> = new Set([...SIM_NORMALIZADO].filter(r => !r.includes(' ')));

/** Esta mensagem sozinha é só um "sim" curto? */
export function ehSimCurto(texto: string | null | undefined): boolean {
  const cru = String(texto ?? '').trim();
  if (!cru || Array.from(cru).length > LIMITE_DO_SIM) return false;
  const n = normalizarResposta(cru);
  if (!n || n.split(' ').some(p => NEGACAO.has(p))) return false;
  if (SIM_NORMALIZADO.has(n)) return true;
  // "Sim 👍", "ok beleza": até 3 palavras, todas "sim" de uma palavra só.
  const partes = n.split(' ');
  return partes.length <= 3 && partes.every(p => SIM_DE_UMA_PALAVRA.has(p));
}

/** O bloco de falas do cliente (até 3) é todo "sim" curto? Áudio já transcrito entra como texto. */
export const blocoEhSimCurto = (textos: readonly string[]): boolean => {
  const falas = textos.map(t => String(t ?? '').trim()).filter(Boolean);
  return falas.length >= 1 && falas.length <= 3 && falas.every(ehSimCurto);
};

/** O bloco de falas é SÓ texto digitado do cliente? Áudio, foto, documento, figurinha e qualquer mídia mandam o "sim" ao modelo. */
const TIPOS_DE_MIDIA = ['audio', 'ptt', 'image', 'imagem', 'document', 'documento', 'video', 'sticker', 'figurinha', 'contact', 'contato', 'location', 'localizacao'];
export const blocoEhSoTexto = (msgs: ReadonlyArray<{ autor?: string; tipo?: string | null; media_url?: string | null; texto?: string | null }>): boolean =>
  msgs.length > 0 && msgs.every(m =>
    (m.autor === undefined || m.autor === 'lead')
    && !TIPOS_DE_MIDIA.includes(String(m.tipo ?? '').trim().toLowerCase())
    && !String(m.media_url ?? '').trim()
    && String(m.texto ?? '').trim().length > 0);

/**
 * O texto do cliente traz negação, condição, dúvida ou horário ("não", "agora não", "mas só depois", "quem é?", "pode ser às 16h")? Vale para a
 * ação `confirmar_ligacao` que o MODELO devolve: com isso ela vira `continuar`, sem ficha. A mesma lista de palavras do "sim" curto, mais
 * interrogação, número e "se/antes/após".
 */
const CONDICAO_EXTRA = new Set(['se', 'antes', 'apos']);
export function temNegacaoOuCondicao(textos: readonly string[]): boolean {
  return textos.some(t => {
    if (String(t ?? '').includes('?')) return true;
    const n = normalizarResposta(t);
    return /\d/.test(n) || n.split(' ').some(p => NEGACAO.has(p) || CONDICAO_EXTRA.has(p));
  });
}

/**
 * O que já existe da confirmação deste card e horário. 'enviada' = `solar_confirmou` com a ficha entregue; 'outra' = existe, mas a ficha pode não ter
 * saído (incerta, já avisada, só a reserva) ou a leitura falhou (na dúvida vale como existente); 'nenhuma' = nada.
 */
export async function estadoDaConfirmacao(cardId: number, quandoIso: string): Promise<'enviada' | 'outra' | 'nenhuma'> {
  const conf = await lerValor(chaveConfirmou(cardId, quandoIso));
  if (!conf) return 'outra';
  if (conf.existe) return conf.value?.estado === 'ficha_enviada' ? 'enviada' : 'outra';
  const reserva = await lerValor(chaveReservaDaFicha(cardId, quandoIso));
  if (!reserva) return 'outra';
  return reserva.existe ? 'outra' : 'nenhuma';
}

// ── de quem é a conversa ─────────────────────────────────────────────────────

/**
 * A resposta do cliente a esta pergunta chegaria à Duda? Sim quando a Duda atende ESTE lead (interruptor ligado e no escopo; o mesmo
 * `agenteAtendeEste` do corte dos robôs antigos) E:
 *   · a posse é da Duda e está viva: sim;
 *   · há posse em qualquer outro estado ou de outra dona (inclui 'encerrada': o porteiro nem roda, entrada.ts): não;
 *   · não há posse: sim só se o PORTEIRO (o mesmo `lerFatosPorteiro` + `decidirDona` da entrada, sem gravar nada) mandar a conversa para a Duda
 *     (origem solar, nenhum outro robô ativo, não é cliente do SolarDoc, sem reunião de eletroposto, sem humano, silêncio ou bloqueio).
 * Conversa incompleta e QUALQUER erro de leitura: false (volta o "oi" de antes). Nunca lança.
 */
export async function dudaRecebeAResposta(telefone: string | null | undefined): Promise<boolean> {
  try {
    if (!(await agenteAtendeEste('duda', telefone))) return false;
    const chave = chaveDaPosse(telefone);
    if (!chave) return false;
    const posse = await lerPosse(chave);
    if (posse) return posse.dona === 'duda' && posse.estado === 'viva';
    const [{ lerConversa, lerFatosPorteiro }, { decidirDona }] = await Promise.all([import('./contexto'), import('./porteiro')]);
    const conv = await lerConversa(chave);
    if (!conv.completa) return false;
    const fatos = await lerFatosPorteiro(chave, conv.msgs, null, { completa: true });
    return decidirDona(fatos).dona === 'duda';
  } catch {
    return false;
  }
}

// ── a pendência ──────────────────────────────────────────────────────────────

export interface PendenciaDeConfirmacao {
  cardId: number;
  quandoIso: string;
  /** Quando a pergunta saiu. */
  em: string;
}

type CardMinimo = { id: number; status: string | null; quando: string | null; created_by?: string | null } | null | undefined;

async function lerValor(chave: string): Promise<{ existe: boolean; value: Record<string, unknown> | null } | null> {
  try {
    const { data, error } = await supabase.from('system_state').select('key, value').eq('key', chave).maybeSingle();
    if (error) return null;
    if (!data) return { existe: false, value: null };
    const v = (data as { value?: unknown }).value;
    return { existe: true, value: v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null };
  } catch {
    return null;
  }
}

/**
 * A confirmação desta fala do cliente está EM ABERTO? Verdadeiro (devolve a pendência) só se: o card é de hoje e está `agendado`; a fala
 * chegou entre 10 min antes e 40 min depois do horário e DEPOIS de a pergunta ter saído; e não há confirmação (`solar_confirmou`) nem ficha
 * de "ligar agora" do dia para o mesmo card. Qualquer leitura que falha = null (sem fato e sem captura: a Duda segue como sempre).
 * As leituras só acontecem depois de as condições baratas passarem.
 */
export async function pendenciaAberta(card: CardMinimo, falaMomment: string | null | undefined): Promise<PendenciaDeConfirmacao | null> {
  if (!card || String(card.status ?? '').trim().toLowerCase() !== 'agendado') return null;
  const quandoIso = quandoIsoDoCard(card.quando);
  const falaMs = Date.parse(String(falaMomment ?? ''));
  if (!quandoIso || !dentroDaJanelaDaResposta(quandoIso, falaMs)) return null;
  const pend = await lerValor(chavePendencia(card.id, quandoIso));
  if (!pend?.existe) return null;
  const em = String(pend.value?.em ?? '');
  const emMs = Date.parse(em);
  if (!Number.isFinite(emMs) || falaMs < emMs) return null;
  const conf = await lerValor(chaveConfirmou(card.id, quandoIso));
  if (!conf || conf.existe) return null;
  const ligar = await lerValor(chaveLigarDoDia(card.id, diaBRT(quandoIso)));
  if (!ligar || ligar.existe) return null;
  return { cardId: card.id, quandoIso, em };
}
