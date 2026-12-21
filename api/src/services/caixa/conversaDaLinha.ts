import {
  autorDe, classificarTelefone, contaComoConversa, escolherNome, trecho, type LinhaWa, type MapaLid,
} from '../gerador/caixaWhatsapp';
import { JANELA_RESPOSTA_H, type AutorMensagem, type LinhaCaixaConversa, type VerticalCaixa } from './tipos';

// ─────────────────────────────────────────────────────────────────────────────
// Parte PURA da sincronização: de linhas de `wa_mensagens` (+ o card do número) para
// a linha de `caixa_conversa`. Nada aqui fala com banco.
//
// IDEMPOTENTE. Uma linha só mexe no estado se for mais nova que a última já gravada
// (comparando `momment` e, no empate, o `id`). Reprocessar o mesmo lote, ou a
// sobreposição do cursor, não muda nada e não gera escrita.
// ─────────────────────────────────────────────────────────────────────────────

/** Linha de `wa_mensagens` como a sincronização lê: a de `LinhaWa` mais a hora em que a linha entrou no banco. */
export interface LinhaSync extends Omit<LinhaWa, 'media_url'> {
  criado_em?: string | null;
}

/** O que a caixa usa de um card de `agendamentos`. */
export interface CardCaixa {
  id: number | string;
  vendedor_nome: string | null;
  cliente_nome: string | null;
  cliente_telefone: string | null;
  status: string | null;
  created_at: string | null;
  created_by: string | null;
}

export type ConversaExistente = Pick<LinhaCaixaConversa,
  | 'chave' | 'nome' | 'telefone' | 'ultima_msg_id' | 'ultima_msg_em' | 'ultima_msg_autor' | 'ultima_msg_trecho'
  | 'ultima_do_cliente_em' | 'sem_resposta_desde' | 'janela_ate' | 'vertical' | 'card_id' | 'donos_dica' | 'dono_dica_em'>;

/** O que o upsert grava. As colunas de fases futuras (temperatura, resumo, adiada_ate...) ficam de fora de propósito: o upsert não as toca. */
export type RegistroConversa = ConversaExistente & { instancia: string; atualizado_em: string };

export interface ContextoConversa {
  chave: string;
  instancia: string;
  telefone: string | null;
  cards: CardCaixa[];
  agoraIso: string;
}

/**
 * PONTO ÚNICO de "quem escreveu". Hoje sai de `from_me` e `from_api` (autorDe). A Fase 1.3
 * troca por `caixa_envio` (mensagem enviada pela caixa = humano com nome); só esta função muda.
 */
export function autorDaLinha(l: Pick<LinhaWa, 'from_me' | 'from_api'>): AutorMensagem {
  const a = autorDe(l);
  return a === 'lead' ? 'cliente' : a === 'robo' ? 'robo' : 'humano';
}

const ms = (v: string | null | undefined): number => {
  const t = Date.parse(String(v ?? ''));
  return Number.isFinite(t) ? t : NaN;
};
/** Mesmo instante, mesma grafia: o banco devolve `+00:00`, o JS `Z`. */
export const normalizarHora = (v: string | null | undefined): string | null => {
  const t = ms(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

const maisAntigaPrimeiro = (a: LinhaSync, b: LinhaSync): number => ms(a.momment) - ms(b.momment) || a.id - b.id;

/** Texto curto da última mensagem; sem texto (áudio, imagem...), o tipo entre colchetes. */
export function trechoDaLinha(l: Pick<LinhaWa, 'texto' | 'tipo'>): string {
  const t = trecho(l.texto);
  return t || `[${l.tipo || 'outro'}]`;
}

/**
 * Card que manda na conversa: o mais novo que não foi cancelado; se todos foram, o mais novo.
 * O número dos cards mais velhos não esconde o agendado (mesma ideia do `cardSolarDaLista`).
 */
export function cardPrincipal(cards: readonly CardCaixa[]): CardCaixa | null {
  const ordenados = [...cards].sort((a, b) => (ms(b.created_at) || 0) - (ms(a.created_at) || 0) || Number(b.id) - Number(a.id));
  const ativo = ordenados.find((c) => String(c.status ?? '').trim().toLowerCase() !== 'cancelado');
  return ativo ?? ordenados[0] ?? null;
}

/**
 * Dica de dono: os `vendedor_nome` dos cards NÃO cancelados do número (status nulo conta como não cancelado),
 * em minúsculas, sem espaço nas pontas, sem vazio, sem repetição, em ordem. A rota compara com o nome do
 * consultor em minúsculas. É só dica para filtrar a lista: quem autoriza é o dono lido ao vivo.
 */
export function donosDosCards(cards: readonly CardCaixa[]): string[] {
  const nomes = cards
    .filter((c) => String(c.status ?? '').trim().toLowerCase() !== 'cancelado')
    .map((c) => String(c.vendedor_nome ?? '').trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(nomes)].sort();
}

export function verticalDoCard(createdBy: string | null | undefined): VerticalCaixa {
  const c = String(createdBy ?? '').trim().toLowerCase();
  if (!c) return 'outro';
  return c.includes('eletroposto') ? 'eletroposto' : 'solar';
}

/**
 * Aplica as linhas de UMA conversa sobre o estado já gravado (`existente`, ou null se a conversa é nova).
 * Devolve o registro a gravar, ou null se nada mudou (nenhuma escrita).
 */
export function aplicarLinhas(
  existente: ConversaExistente | null, linhas: readonly LinhaSync[], ctx: ContextoConversa,
): RegistroConversa | null {
  const carimboT = ms(existente?.ultima_msg_em);
  const carimboId = Number(existente?.ultima_msg_id ?? 0);
  const conversa = linhas.filter((l) => contaComoConversa(l.tipo)).sort(maisAntigaPrimeiro);
  // Só entra o que é mais novo que a última já gravada.
  const novas = conversa.filter((l) => !Number.isFinite(carimboT) || ms(l.momment) > carimboT || (ms(l.momment) === carimboT && l.id > carimboId));

  let semResposta = normalizarHora(existente?.sem_resposta_desde);
  let doCliente = normalizarHora(existente?.ultima_do_cliente_em);
  let ultima: LinhaSync | null = null;
  for (const l of novas) {
    const quando = new Date(ms(l.momment)).toISOString();
    if (autorDaLinha(l) === 'cliente') {
      if (!semResposta) semResposta = quando;
      if (!doCliente || ms(quando) > ms(doCliente)) doCliente = quando;
    } else {
      semResposta = null;   // alguém respondeu (robô ou gente): não há mais pergunta esperando
    }
    ultima = l;
  }

  // Conversa nova sem nenhuma mensagem de conversa (só reação, por exemplo): não vira linha vazia na lista.
  if (!existente && !ultima) return null;

  const card = cardPrincipal(ctx.cards);
  const donosNovos = donosDosCards(ctx.cards);
  const donosAntes = [...(existente?.donos_dica ?? [])].sort();
  const donosMudaram = !!card && donosNovos.join('\u0000') !== donosAntes.join('\u0000');
  const nomeDasLinhas = escolherNome([...linhas]);

  const r: RegistroConversa = {
    chave: ctx.chave,
    instancia: ctx.instancia,
    telefone: ctx.telefone ?? existente?.telefone ?? null,
    nome: nomeDasLinhas || existente?.nome || String(card?.cliente_nome ?? '').trim() || null,
    ultima_msg_id: ultima ? ultima.id : (existente?.ultima_msg_id ?? null),
    ultima_msg_em: ultima ? new Date(ms(ultima.momment)).toISOString() : normalizarHora(existente?.ultima_msg_em),
    ultima_msg_autor: ultima ? autorDaLinha(ultima) : (existente?.ultima_msg_autor ?? null),
    ultima_msg_trecho: ultima ? trechoDaLinha(ultima) : (existente?.ultima_msg_trecho ?? null),
    ultima_do_cliente_em: doCliente,
    sem_resposta_desde: semResposta,
    janela_ate: doCliente ? new Date(ms(doCliente) + JANELA_RESPOSTA_H * 3600_000).toISOString() : null,
    vertical: card ? verticalDoCard(card.created_by) : (existente?.vertical ?? null),
    card_id: card ? String(card.id) : (existente?.card_id ?? null),
    donos_dica: card ? donosNovos : donosAntes,
    // Só carimba de novo quando o conjunto mudou: reprocessar não mexe na hora.
    dono_dica_em: donosMudaram ? ctx.agoraIso : normalizarHora(existente?.dono_dica_em),
    atualizado_em: ctx.agoraIso,
  };

  if (existente && !mudou(existente, r)) return null;
  return r;
}

const CAMPOS: ReadonlyArray<keyof ConversaExistente> = [
  'telefone', 'nome', 'ultima_msg_id', 'ultima_msg_em', 'ultima_msg_autor', 'ultima_msg_trecho', 'ultima_do_cliente_em',
  'sem_resposta_desde', 'janela_ate', 'vertical', 'card_id', 'donos_dica', 'dono_dica_em',
];

const HORAS: ReadonlyArray<keyof ConversaExistente> = ['ultima_msg_em', 'ultima_do_cliente_em', 'sem_resposta_desde', 'janela_ate', 'dono_dica_em'];

/** Lista (donos_dica) vira texto estável; o resto passa como está. */
const valorComparavel = (v: unknown): unknown =>
  Array.isArray(v) ? [...v].sort().join('\u0000') : (v ?? null);

function mudou(antes: ConversaExistente, depois: RegistroConversa): boolean {
  for (const c of CAMPOS) {
    const a = HORAS.includes(c) ? normalizarHora(antes[c] as string | null) : valorComparavel(antes[c]);
    const b = HORAS.includes(c) ? normalizarHora(depois[c] as string | null) : valorComparavel(depois[c]);
    if (a !== b) return true;
  }
  return false;
}

/**
 * A linha já "assentou"? Mede pela hora em que ela entrou em `wa_mensagens` (`criado_em`) e, sem ela,
 * pelo `momment`. Insert que confirma fora de ordem (id menor confirmando depois) só é visto
 * por quem espera um pouco: é isso que o atraso mínimo compra.
 */
export function assentada(l: Pick<LinhaSync, 'criado_em' | 'momment'>, agora: number, atrasoMs: number): boolean {
  const t = ms(l.criado_em ?? l.momment);
  return Number.isFinite(t) && agora - t >= atrasoMs;
}

/** Só dígitos do telefone de uma conversa: o da linha mais nova que traz telefone de verdade, ou o do mapa de LID. */
export function telefoneDaChave(linhas: readonly LinhaSync[], mapa: MapaLid): string | null {
  const novas = [...linhas].sort((a, b) => maisAntigaPrimeiro(b, a));
  for (const l of novas) {
    if (classificarTelefone(l.telefone, l.is_group).tipo === 'telefone') return String(l.telefone).replace(/\D/g, '');
  }
  for (const l of novas) {
    const via = mapa.get(String(l.telefone ?? '').replace(/\D/g, ''))?.telefone;
    if (via) return via;
  }
  return null;
}
