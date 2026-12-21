import { supabase } from '../../utils/supabase';
import { ErroBanco, chaveValida, formatarTelefone, EQUIPE_PADRAO } from '../gerador/caixaWhatsapp';
import { donosAoVivo, donoAoVivo, type DonoVivo } from './donoAoVivo';
import { PAGINA_LISTA, PAGINA_LISTA_MAX, type ItemListaCaixa, type LinhaCaixaConversa, type VerticalCaixa, type VisaoCaixa } from './tipos';

// As 3 visões da lista da caixa v2 (só LEITURA de `caixa_conversa`, `caixa_leitura` e `caixa_cursor`).
//  - meus:     filtra `donos_dica @> {eu}` (índice GIN) e REVALIDA cada item com os donos ao vivo (`donos.includes(eu)`);
//              a dica nunca autoriza. Conflito de donos entra no "meus" de cada dono envolvido.
//  - sem_dono: varre sem filtro de dica e só fica quem tem 0 donos da equipe ao vivo. Conflito NÃO é "sem dono".
//  - todos:    sem filtro de dono (a rota só chama para sócio, ou equipe com CAIXA_VER_TODOS=equipe).
// A revalidação descarta itens, então a página pode vir curta: a varredura lê até `MAX_VARREDURAS` lotes.

const COLUNAS = 'chave, instancia, telefone, nome, ultima_msg_id, ultima_msg_em, ultima_msg_autor, ultima_msg_trecho, '
  + 'ultima_do_cliente_em, sem_resposta_desde, janela_ate, vertical, card_id, donos_dica, dono_dica_em';
const MAX_VARREDURAS = 5;
const REGEX_EM = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/;

export type FiltroVertical = VerticalCaixa | 'todas';
export interface CursorLista { em: string; chave: string }

export function lerVisao(v: unknown): VisaoCaixa | null {
  const s = String(Array.isArray(v) ? v[0] : v ?? 'meus').trim();
  return s === 'meus' || s === 'sem_dono' || s === 'todos' ? s : null;
}

export function lerVertical(v: unknown): FiltroVertical | null {
  const s = String(Array.isArray(v) ? v[0] : v ?? 'todas').trim();
  return s === 'solar' || s === 'eletroposto' || s === 'todas' ? s : null;
}

export function lerLimiteLista(v: unknown): number {
  const n = Number(Array.isArray(v) ? v[0] : v);
  if (!Number.isFinite(n) || n < 1) return PAGINA_LISTA;
  return Math.min(PAGINA_LISTA_MAX, Math.floor(n));
}

/** `<ultima_msg_em>|<chave>`; vazio = sem cursor; formato ruim = undefined (a rota responde 400). */
export function lerCursorLista(v: unknown): CursorLista | null | undefined {
  const s = String(Array.isArray(v) ? v[0] : v ?? '').trim().replace(/ /g, '+');
  if (!s) return null;
  const i = s.indexOf('|');
  if (i < 0) return undefined;
  const em = s.slice(0, i);
  const chave = s.slice(i + 1);
  return REGEX_EM.test(em) && chaveValida(chave) ? { em, chave } : undefined;
}

const cursorDe = (l: LinhaCaixaConversa): string => `${l.ultima_msg_em}|${l.chave}`;

/** Item da lista; `conflito` e `donos` só vão ao sócio (quem não é sócio nunca fica sabendo do conflito). */
export type ItemLista = ItemListaCaixa & { conflito?: true; donos?: string[] };

export interface PedidoLista {
  /** Sócio: vê `conflito` e a lista de donos. */
  socio: boolean;
  instancia: string;
  usuario: string;
  visao: VisaoCaixa;
  vertical: FiltroVertical;
  limite: number;
  cursor: CursorLista | null;
}

function erro(e: { code?: string } | null): never {
  throw new ErroBanco(String(e?.code ?? 'desconhecido'));
}

async function lerLote(p: PedidoLista, cur: CursorLista | null, n: number): Promise<LinhaCaixaConversa[]> {
  let q = supabase.from('caixa_conversa').select(COLUNAS).eq('instancia', p.instancia).not('ultima_msg_em', 'is', null);
  if (p.vertical !== 'todas') q = q.eq('vertical', p.vertical);
  if (p.visao === 'meus') q = q.contains('donos_dica', [p.usuario]);
  // sem_dono NÃO filtra pela dica: dono que saiu da equipe ou card novo só aparecem ao vivo (a dica pode estar velha).
  if (cur) q = q.or(`ultima_msg_em.lt.${cur.em},and(ultima_msg_em.eq.${cur.em},chave.lt.${cur.chave})`);
  const { data, error } = await q.order('ultima_msg_em', { ascending: false }).order('chave', { ascending: false }).limit(n);
  if (error) erro(error);
  return (data ?? []) as unknown as LinhaCaixaConversa[];
}

async function naoLidas(usuario: string, linhas: LinhaCaixaConversa[]): Promise<Map<string, number>> {
  const lidas = new Map<string, number>();
  if (!linhas.length) return lidas;
  const { data, error } = await supabase.from('caixa_leitura').select('chave, lida_ate_id')
    .eq('consultor', usuario).in('chave', linhas.map((l) => l.chave));
  if (error) erro(error);
  for (const r of (data ?? []) as Array<{ chave: string; lida_ate_id: number | null }>) lidas.set(r.chave, Number(r.lida_ate_id) || 0);
  // Fase 1.1: 0 ou 1. A contagem exata (mensagens do cliente depois da leitura) entra com a escrita de `caixa_leitura`.
  const out = new Map<string, number>();
  for (const l of linhas) {
    const naoLida = l.ultima_msg_autor === 'cliente' && (Number(l.ultima_msg_id) || 0) > (lidas.get(l.chave) ?? 0);
    out.set(l.chave, naoLida ? 1 : 0);
  }
  return out;
}

function item(l: LinhaCaixaConversa, vivo: DonoVivo | undefined, nao: number, socio: boolean): ItemLista {
  const conflito = socio && vivo?.conflito ? { conflito: true as const, donos: vivo.donos } : {};
  return {
    chave: l.chave,
    nome: l.nome ?? '',
    telefone_fmt: formatarTelefone(l.telefone),
    vertical: l.vertical ?? 'outro',
    trecho: l.ultima_msg_trecho ?? '',
    autor: l.ultima_msg_autor,
    em: l.ultima_msg_em,
    sem_resposta_desde: l.sem_resposta_desde,
    janela_ate: l.janela_ate,
    dono: vivo?.dono ?? null,   // sempre o dono AO VIVO, nunca a dica; null no conflito
    nao_lidas: nao,
    ...conflito,
  };
}

export async function listarConversas(p: PedidoLista): Promise<{ itens: ItemLista[]; proximo_cursor: string | null }> {
  const itens: Array<{ l: LinhaCaixaConversa; vivo: DonoVivo | undefined }> = [];
  const revalida = p.visao !== 'todos';
  let cur = p.cursor;
  let proximo: string | null = null;
  for (let v = 0; v < (revalida ? MAX_VARREDURAS : 1); v++) {
    proximo = null;
    const linhas = await lerLote(p, cur, p.limite + 1);
    const pagina = linhas.slice(0, p.limite);
    const temMais = linhas.length > p.limite;
    const donos = await donosAoVivo(pagina.map((l) => l.chave));
    let cheio = false;
    for (let i = 0; i < pagina.length && !cheio; i++) {
      const l = pagina[i];
      const vivo = donos.get(l.chave);
      const ok = p.visao === 'meus' ? !!vivo?.donos.includes(p.usuario)
        : p.visao === 'sem_dono' ? !vivo?.donos.length
        : true;
      if (!ok) continue;
      itens.push({ l, vivo });
      if (itens.length >= p.limite) {
        cheio = true;
        if (i < pagina.length - 1 || temMais) proximo = cursorDe(l);
      }
    }
    if (cheio || !temMais) break;
    cur = { em: String(pagina[pagina.length - 1].ultima_msg_em), chave: pagina[pagina.length - 1].chave };
    proximo = cursorDe(pagina[pagina.length - 1]);   // varredura esgotada sem encher a página: continua dali
  }
  const nao = await naoLidas(p.usuario, itens.map((x) => x.l));
  return { itens: itens.map((x) => item(x.l, x.vivo, nao.get(x.l.chave) ?? 0, p.socio)), proximo_cursor: proximo };
}

// ── conversa única (histórico e ficha) ───────────────────────────────────────

/** Linha da conversa na lista branca (tem card e foi sincronizada), ou null. */
export async function lerConversa(instancia: string, chave: string): Promise<LinhaCaixaConversa | null> {
  const { data, error } = await supabase.from('caixa_conversa').select(COLUNAS)
    .eq('instancia', instancia).eq('chave', chave).maybeSingle();
  if (error) erro(error);
  return (data as unknown as LinhaCaixaConversa | null) ?? null;
}

/**
 * Conversa + dono AO VIVO, para as rotas de histórico e ficha decidirem o acesso. A conversa que não está na lista
 * branca (sem card, ou ainda não sincronizada) volta null: a rota responde 403, igual a "é de outro".
 */
export async function carregarConversa(instancia: string, chave: string): Promise<{ linha: LinhaCaixaConversa; vivo: DonoVivo } | null> {
  const linha = await lerConversa(instancia, chave);
  if (!linha) return null;
  return { linha, vivo: await donoAoVivo(chave) };
}

// ── contadores ───────────────────────────────────────────────────────────────

async function contar(montar: (q: any) => any): Promise<number> {
  const base = supabase.from('caixa_conversa').select('chave', { count: 'exact', head: true });
  const { count, error } = await montar(base);
  if (error) erro(error);
  return Number(count) || 0;
}

/**
 * Números dos selos. APROXIMADOS: contam pela dica (`donos_dica`, um índice) sem revalidar um a um; a lista é que revalida.
 * `todos` e `sem_card` só quando permitido (o chamador decide).
 */
export async function contadores(p: { instancia: string; usuario: string; todos: boolean; semCard: boolean }): Promise<Record<string, number>> {
  const equipe = (process.env.CAIXA_EQUIPE && process.env.CAIXA_EQUIPE.trim() ? process.env.CAIXA_EQUIPE : EQUIPE_PADRAO)
    .split(',').map((x) => x.trim().toLowerCase()).filter((x) => /^[a-z0-9_.-]+$/.test(x));
  const meus = await contar((q) => q.eq('instancia', p.instancia).contains('donos_dica', [p.usuario]));
  // `not.ov` = sem interseção com a equipe: pega a lista vazia e a lista só de quem saiu da equipe
  const semDono = await contar((q) => q.eq('instancia', p.instancia).not('donos_dica', 'ov', `{${equipe.join(',')}}`));
  const out: Record<string, number> = { meus, sem_dono: semDono };
  if (p.todos) out.todos = await contar((q) => q.eq('instancia', p.instancia));
  if (p.semCard) {
    const { data, error } = await supabase.from('caixa_cursor').select('sem_card_contagem').eq('instancia', p.instancia).maybeSingle();
    if (error) erro(error);
    out.sem_card = Number((data as { sem_card_contagem?: number } | null)?.sem_card_contagem) || 0;
  }
  return out;
}
