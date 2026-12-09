// ───────────────────────────────────────────────────────────────────────────
// PÚBLICO DOS ANÚNCIOS DO FICHAS NA MÃO (08/12/2026), para GET /admin/fichas/publico: gênero, idade, região de Portugal e
// posicionamento (Facebook/Instagram), em porcentagem, direto da Meta Marketing API (insights com breakdowns).
// Só lê. Mesmo token da API (META_SYSTEM_USER_TOKEN, no cabeçalho: nunca vai em URL, log nem resposta). A conta de anúncios
// também está no fuso de São Paulo, então o período do painel vira since/until sem conversão.
// ───────────────────────────────────────────────────────────────────────────
import { diaSP, normalizarPeriodo, periodoParaDatas, r2 } from './fichasCatalogo';
import type { AberturaPublicoFichas, FichasPublico, ItemPublicoFichas } from './fichasTipos';

export const CONTA_FICHAS_PADRAO = 'act_661783319418645';
export const GRAPH_PADRAO = 'https://graph.facebook.com/v23.0';
/** Só entra o que tiver MAIS que isto de impressões (em %, com 1 casa). */
export const CORTE_PCT = 0.1;
const TTL_MS = 15 * 60_000;
const PAGINAS_MAX = 20;
const PRAZO_MS = 12_000;

const conta = (): string => (process.env.META_FICHAS_ACCOUNT_ID || '').trim() || CONTA_FICHAS_PADRAO;
const graph = (): string => ((process.env.META_GRAPH_URL || '').trim() || GRAPH_PADRAO).replace(/\/+$/, '');

// ── Rótulos em PT-BR ──────────────────────────────────────────────────────────────────────────────────────────────
const GENEROS: Record<string, string> = { female: 'Mulheres', male: 'Homens', unknown: 'Não informado' };

export function rotuloGenero(v: string): string {
  return GENEROS[v.toLowerCase()] ?? 'Não informado';
}

export function rotuloIdade(v: string): string {
  const m = /^(\d+)\s*-\s*(\d+)$/.exec(v.trim());
  if (m) return `${m[1]} a ${m[2]} anos`;
  const mais = /^(\d+)\s*\+$/.exec(v.trim());
  if (mais) return `${mais[1]} anos ou mais`;
  return v.toLowerCase() === 'unknown' ? 'Não informado' : v;
}

const semAcento = (s: string): string => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
const DISTRITOS = [
  'Aveiro', 'Beja', 'Braga', 'Bragança', 'Castelo Branco', 'Coimbra', 'Évora', 'Faro', 'Guarda', 'Leiria', 'Lisboa', 'Portalegre', 'Porto',
  'Santarém', 'Setúbal', 'Viana do Castelo', 'Vila Real', 'Viseu', 'Açores', 'Madeira',
];
const REGIOES: Record<string, string> = {
  ...Object.fromEntries(DISTRITOS.map((d) => [semAcento(d), d])),
  lisbon: 'Lisboa', oporto: 'Porto', azores: 'Açores', 'madeira islands': 'Madeira',
};

/** Nome da região da Meta ("Lisbon District", "Braganca", "Azores") no nome em português, sem o sufixo em inglês. */
export function rotuloRegiao(v: string): string {
  const limpo = v.replace(/\s+(District|Region|Province)$/i, '').trim();
  if (!limpo || limpo.toLowerCase() === 'unknown') return 'Não informado';
  return REGIOES[semAcento(limpo)] ?? limpo;
}

const PLATAFORMAS: Record<string, string> = {
  facebook: 'Facebook', instagram: 'Instagram', audience_network: 'Audience Network', messenger: 'Messenger', threads: 'Threads', whatsapp: 'WhatsApp',
};
const POSICOES: Record<string, string> = {
  feed: 'Feed', facebook_stories: 'Stories', instagram_stories: 'Stories', story: 'Stories', messenger_stories: 'Stories',
  instagram_reels: 'Reels', facebook_reels: 'Reels', reels: 'Reels', reels_overlay: 'Reels (sobreposição)', facebook_reels_overlay: 'Reels (sobreposição)',
  instagram_explore: 'Explorar', instagram_explore_grid_home: 'Explorar', marketplace: 'Marketplace', right_hand_column: 'Coluna da direita',
  video_feeds: 'Feed de vídeos', search: 'Busca', instagram_search: 'Busca', instream_video: 'Vídeo in-stream',
  profile_feed: 'Feed do perfil', instagram_profile_feed: 'Feed do perfil', instagram_profile_reels: 'Reels do perfil',
  an_classic: 'Rede de audiência', rewarded_video: 'Vídeo com recompensa', messenger_inbox: 'Caixa de entrada', unknown: 'Outros',
};
const bonito = (s: string): string => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export function rotuloPosicionamento(plataforma: string, posicao: string): string {
  const p = PLATAFORMAS[plataforma.toLowerCase()] ?? (plataforma ? bonito(plataforma) : 'Outros');
  const pos = POSICOES[posicao.toLowerCase()] ?? (posicao ? bonito(posicao) : 'Outros');
  return `${p} · ${pos}`;
}

// ── Meta ──────────────────────────────────────────────────────────────────────────────────────────────────────────
interface LinhaMeta {
  impressions?: string; spend?: string; inline_link_clicks?: string; actions?: { action_type: string; value: string }[];
  [campo: string]: unknown;
}

async function pedir(url: string, token: string): Promise<{ data?: LinhaMeta[]; paging?: { next?: string } }> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), PRAZO_MS);
  try {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: ctl.signal });
    const j = (await r.json().catch(() => null)) as { data?: LinhaMeta[]; paging?: { next?: string }; error?: { message?: string; code?: number } } | null;
    if (!r.ok || !j || j.error) throw new Error(`Meta ${r.status}${j?.error?.code ? ` código ${j.error.code}` : ''}: ${String(j?.error?.message ?? 'sem resposta').slice(0, 200)}`);
    return j;
  } finally {
    clearTimeout(t);
  }
}

/** Todas as linhas de um breakdown, seguindo o paging.next (só para o mesmo servidor do Graph: o token nunca vai a outro lugar). */
export async function lerBreakdown(breakdowns: string, desde: string, ate: string, token: string): Promise<LinhaMeta[]> {
  const base = graph();
  const filtro = encodeURIComponent(JSON.stringify([{ field: 'campaign.name', operator: 'CONTAIN', value: 'FNM_' }]));
  const intervalo = encodeURIComponent(JSON.stringify({ since: desde, until: ate }));
  let url: string | undefined = `${base}/${conta()}/insights?level=account&breakdowns=${breakdowns}&time_range=${intervalo}`
    + `&filtering=${filtro}&fields=impressions,spend,inline_link_clicks,actions&limit=500`;
  const linhas: LinhaMeta[] = [];
  for (let i = 0; url && i < PAGINAS_MAX; i++) {
    const j = await pedir(url, token);
    linhas.push(...(j.data ?? []));
    const prox: string | undefined = j.paging?.next;
    // Só segue a próxima página no mesmo servidor do Graph; link malformado encerra a paginação (não derruba a rota).
    try { url = prox && new URL(prox).origin === new URL(base).origin ? prox : undefined; } catch { url = undefined; }
  }
  return linhas;
}

const n = (v: unknown): number => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
function acao(l: LinhaMeta, preferida: string, reserva: string): number {
  const a = l.actions ?? [];
  // Pixel e omni contam a mesma compra: vale um só (o do pixel; na falta dele, o genérico), nunca a soma.
  const achada = a.find((x) => x.action_type === preferida) ?? a.find((x) => x.action_type === reserva);
  return n(achada?.value);
}

interface Linha { chave: string; rotulo: string; impressoes: number; cliques: number; checkouts: number; compras: number; gasto: number }

function juntar(linhas: LinhaMeta[], chaveRotulo: (l: LinhaMeta) => { chave: string; rotulo: string }): Linha[] {
  const mapa = new Map<string, Linha>();
  for (const l of linhas) {
    const { chave, rotulo } = chaveRotulo(l);
    // Agrupa pelo rótulo: dois valores crus da Meta com o mesmo nome na tela (ex.: "Lisbon" e "Lisbon District") viram uma linha só.
    const a = mapa.get(rotulo) ?? { chave, rotulo, impressoes: 0, cliques: 0, checkouts: 0, compras: 0, gasto: 0 };
    a.impressoes += n(l.impressions);
    a.cliques += n(l.inline_link_clicks);
    a.gasto += n(l.spend);
    a.checkouts += acao(l, 'offsite_conversion.fb_pixel_initiate_checkout', 'initiate_checkout');
    a.compras += acao(l, 'offsite_conversion.fb_pixel_purchase', 'purchase');
    mapa.set(rotulo, a);
  }
  return [...mapa.values()];
}

const pct = (parte: number, total: number): number | null => (total > 0 ? Math.round((parte / total) * 1000) / 10 : null);

/** Porcentagens sobre o total da abertura (1 casa), por impressões, cortando quem não passa de 0,1%. */
export function montarAbertura(linhas: Linha[]): AberturaPublicoFichas {
  const tot = linhas.reduce((t, l) => ({ i: t.i + l.impressoes, c: t.c + l.cliques, p: t.p + l.compras }), { i: 0, c: 0, p: 0 });
  const todos: ItemPublicoFichas[] = [...linhas].sort((a, b) => b.impressoes - a.impressoes || a.rotulo.localeCompare(b.rotulo)).map((l) => ({
    chave: l.chave, rotulo: l.rotulo, impressoes: l.impressoes, cliques: l.cliques, checkouts: l.checkouts, compras: l.compras,
    pctImpressoes: pct(l.impressoes, tot.i) ?? 0, pctCliques: pct(l.cliques, tot.c), pctCompras: pct(l.compras, tot.p),
  }));
  const itens = todos.filter((i) => i.pctImpressoes > CORTE_PCT);
  const fora = todos.filter((i) => i.pctImpressoes <= CORTE_PCT);
  return {
    itens, ocultos: fora.length,
    // O que o corte escondeu: o painel soma de volta para a venda e o clique de um item pequeno não sumirem.
    comprasOcultas: fora.reduce((t, i) => t + i.compras, 0), cliquesOcultos: fora.reduce((t, i) => t + i.cliques, 0),
  };
}

const vazia = (): AberturaPublicoFichas => ({ itens: [], ocultos: 0, comprasOcultas: 0, cliquesOcultos: 0 });

export async function buscarPublico(periodo: string, agora: Date): Promise<FichasPublico> {
  const per = normalizarPeriodo(periodo);
  const { desde, ate } = periodoParaDatas(per, agora);
  const cab = { periodo: per, desde, ate, atualizadoEm: agora.toISOString() };
  const semDados: FichasPublico = {
    ...cab, total: { impressoes: 0, cliques: 0, checkouts: 0, compras: 0, gasto: 0 }, genero: vazia(), idade: vazia(), regiao: vazia(), posicionamento: vazia(),
  };
  if (desde > ate) return semDados; // período inteiro antes da largada: nem chama a Meta
  const token = (process.env.META_SYSTEM_USER_TOKEN || '').trim();
  if (!token) throw new Error('META_SYSTEM_USER_TOKEN não configurado');

  const [g, i, r, p] = await Promise.all([
    lerBreakdown('gender', desde, ate, token),
    lerBreakdown('age', desde, ate, token),
    lerBreakdown('region', desde, ate, token),
    lerBreakdown('publisher_platform,platform_position', desde, ate, token),
  ]);
  const genero = juntar(g, (l) => ({ chave: String(l.gender ?? 'unknown'), rotulo: rotuloGenero(String(l.gender ?? 'unknown')) }));
  const total = genero.reduce((t, l) => ({
    impressoes: t.impressoes + l.impressoes, cliques: t.cliques + l.cliques, checkouts: t.checkouts + l.checkouts, compras: t.compras + l.compras, gasto: t.gasto + l.gasto,
  }), { impressoes: 0, cliques: 0, checkouts: 0, compras: 0, gasto: 0 });
  return {
    ...cab,
    total: { ...total, gasto: r2(total.gasto) },
    genero: montarAbertura(genero),
    idade: montarAbertura(juntar(i, (l) => ({ chave: String(l.age ?? 'unknown'), rotulo: rotuloIdade(String(l.age ?? 'unknown')) }))),
    regiao: montarAbertura(juntar(r, (l) => ({ chave: String(l.region ?? 'unknown'), rotulo: rotuloRegiao(String(l.region ?? 'unknown')) }))),
    posicionamento: montarAbertura(juntar(p, (l) => {
      const pl = String(l.publisher_platform ?? ''); const po = String(l.platform_position ?? '');
      return { chave: `${pl}|${po}`, rotulo: rotuloPosicionamento(pl, po) };
    })),
  };
}

// ── Cache de 15 min por período + dia (a Meta limita as chamadas). Erro não fica guardado; vencido é varrido. ──────
const cache = new Map<string, { ate: number; lido: Promise<FichasPublico> }>();
export const limparCachePublico = (): void => cache.clear();

export function lerPublicoFichas(periodo: string, agora: Date = new Date()): Promise<FichasPublico> {
  const agoraMs = Date.now();
  for (const [k, v] of cache) if (v.ate <= agoraMs) cache.delete(k);
  const chave = `${normalizarPeriodo(periodo)}|${diaSP(agora.getTime())}`;
  const guardado = cache.get(chave);
  if (guardado) return guardado.lido;
  const lido = buscarPublico(periodo, agora);
  cache.set(chave, { ate: agoraMs + TTL_MS, lido });
  lido.catch(() => { if (cache.get(chave)?.lido === lido) cache.delete(chave); });
  return lido;
}
