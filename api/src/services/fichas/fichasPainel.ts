// ───────────────────────────────────────────────────────────────────────────
// A CONTA DO PAINEL DO FICHAS NA MÃO (08/12/2026): resumo, funil e lista de vendas. Funções puras (montar*) mais as
// leituras (ler*) que juntam Hotmart e medição do site. Formato das respostas em fichasTipos.ts.
// ───────────────────────────────────────────────────────────────────────────
import {
  FICHAS_DESDE, PAGINAS_POS_COMPRA, ROTULOS_ORDEM, diaSP, diasDoPeriodo, div, janelaEmMs, nomePagamento, normalizarPeriodo, periodoParaDatas, r2, sckDeTeste,
} from './fichasCatalogo';
import { abandonosDoCheckout, agruparItens, type ItemVenda } from './fichasItens';
import { lerEventosFunil, lerEventosHotmart, type EventoFunil, type EventoHotmart } from './fichasLeitura';
import type { CabecalhoFichas, FunilFichas, ResumoFichas, VendaFichas, VendasFichas } from './fichasTipos';

export const SEM_ORIGEM = '(sem origem)';

export interface Entrada {
  eventosHotmart: EventoHotmart[];
  eventosFunil: EventoFunil[];
  periodo: string;
  agora: Date;
  truncado?: boolean;
}

/** Eventos do site sem teste: fora o sck TESTE-/teste- e toda a visita que o usou. */
export function funilSemTestes(eventos: EventoFunil[]): EventoFunil[] {
  const visitasTeste = new Set(eventos.filter((e) => sckDeTeste(e.sck) && e.visita).map((e) => e.visita as string));
  return eventos.filter((e) => !sckDeTeste(e.sck) && !(e.visita && visitasTeste.has(e.visita)));
}

/** Visitantes únicos por evento (visita = id aleatório de cada carregamento de página). Sem id, cada linha conta uma vez. */
function unicos(eventos: EventoFunil[], filtro: (e: EventoFunil) => boolean): Set<string> {
  const s = new Set<string>();
  eventos.forEach((e, i) => { if (filtro(e)) s.add(e.visita ?? `linha:${i}`); });
  return s;
}
const nosEventos = (eventos: EventoFunil[], pagina: string, evento: string): Set<string> => unicos(eventos, (e) => e.pagina === pagina && e.evento === evento);

export function cabecalho(periodo: string, agora: Date, truncado: boolean): CabecalhoFichas & { inicio: number; fim: number } {
  const per = normalizarPeriodo(periodo);
  const { desde, ate } = periodoParaDatas(per, agora);
  return { periodo: per, desde, ate, atualizadoEm: agora.toISOString(), truncado, ...janelaEmMs(desde, ate) };
}
const sem = <T extends { inicio: number; fim: number }>(c: T): Omit<T, 'inicio' | 'fim'> => { const { inicio: _i, fim: _f, ...resto } = c; return resto; };

const noPeriodo = (itens: ItemVenda[], inicio: number, fim: number): ItemVenda[] => itens.filter((i) => i.quando >= inicio && i.quando < fim);
const aprovados = (itens: ItemVenda[]): ItemVenda[] => itens.filter((i) => i.status === 'aprovado');
const soma = (itens: ItemVenda[], campo: 'eur' | 'eurSemIva' | 'brl'): number => r2(itens.reduce((t, i) => t + (i[campo] ?? 0), 0));

export function montarResumo(entrada: Entrada): ResumoFichas {
  const c = cabecalho(entrada.periodo, entrada.agora, entrada.truncado ?? false);
  const todos = agruparItens(entrada.eventosHotmart); // histórico inteiro: a venda é do dia da APROVAÇÃO
  const itens = noPeriodo(todos, c.inicio, c.fim);
  const site = funilSemTestes(entrada.eventosFunil);
  const ok = aprovados(itens);
  const front = ok.filter((i) => i.rotulo === 'Produto Front');
  const frontComEuro = front.filter((i) => i.eur !== null);
  const naJanela = (t: number | null): boolean => t !== null && t >= c.inicio && t < c.fim;
  const visitas = nosEventos(site, 'front', 'visita').size;
  const abandonos = abandonosDoCheckout(entrada.eventosHotmart).filter((e) => Date.parse(e.recebido_em) >= c.inicio && Date.parse(e.recebido_em) < c.fim);

  const porDia = diasDoPeriodo(c.desde, c.ate).map((dia) => {
    const doDia = site.filter((e) => diaSP(Date.parse(e.quando)) === dia);
    const vendasDoDia = ok.filter((i) => diaSP(i.quando) === dia);
    return {
      dia, visitas: nosEventos(doDia, 'front', 'visita').size, cliquesCheckout: nosEventos(doDia, 'front', 'clique_checkout').size,
      pedidos: vendasDoDia.filter((i) => i.rotulo === 'Produto Front').length, eur: soma(vendasDoDia, 'eur'),
    };
  });

  const pagamentos = new Map<string, { aprovadas: number; aguardando: number }>();
  for (const i of itens.filter((x) => x.rotulo === 'Produto Front' && (x.status === 'aprovado' || x.status === 'aguardando'))) {
    const nome = nomePagamento(i.pagamento);
    const p = pagamentos.get(nome) ?? { aprovadas: 0, aguardando: 0 };
    if (i.status === 'aprovado') p.aprovadas += 1; else p.aguardando += 1;
    pagamentos.set(nome, p);
  }

  const eur = soma(ok, 'eur');
  return {
    ...sem(c), visitas, cliquesCheckout: nosEventos(site, 'front', 'clique_checkout').size, abandonosCheckout: abandonos.length,
    pedidos: front.length, itensAprovados: ok.length,
    aguardandoPagamento: itens.filter((i) => i.status === 'aguardando').length,
    canceladosExpirados: itens.filter((i) => i.status === 'cancelado').length,
    // Reembolso e pedido de reembolso entram no período em que CHEGARAM, mesmo de venda aprovada antes dele.
    reembolsos: todos.filter((i) => naJanela(i.reembolsoEm)).length,
    pedidosReembolso: todos.filter((i) => i.status === 'reembolso_pedido' && naJanela(i.protestoEm)).length,
    faturamento: { eur, eurSemIva: soma(ok, 'eurSemIva'), brl: soma(ok, 'brl') },
    // Venda sem preço em euro conta em `pedidos`, mas não entra no faturamento nem no ticket.
    ticketMedioEur: frontComEuro.length ? r2(eur / frontComEuro.length) : 0,
    conversao: div(front.length, visitas),
    porEtapa: ROTULOS_ORDEM.map((rotulo) => {
      const deste = ok.filter((i) => i.rotulo === rotulo);
      return { rotulo, aprovadas: deste.length, eur: soma(deste, 'eur'), brl: soma(deste, 'brl') };
    }),
    porDia,
    porPagamento: [...pagamentos].map(([pagamento, v]) => ({ pagamento, ...v })).sort((a, b) => b.aprovadas + b.aguardando - (a.aprovadas + a.aguardando)),
  };
}

export function montarFunil(entrada: Entrada): FunilFichas {
  const c = cabecalho(entrada.periodo, entrada.agora, entrada.truncado ?? false);
  const itens = noPeriodo(agruparItens(entrada.eventosHotmart), c.inicio, c.fim);
  const site = funilSemTestes(entrada.eventosFunil);
  const ok = aprovados(itens);
  const front = ok.filter((i) => i.rotulo === 'Produto Front');
  const abandonos = abandonosDoCheckout(entrada.eventosHotmart).filter((e) => Date.parse(e.recebido_em) >= c.inicio && Date.parse(e.recebido_em) < c.fim);
  const doFront = site.filter((e) => e.pagina === 'front');

  const passo = (chave: string, rotulo: string, n: number) => ({ chave, rotulo, n });
  const passos = [
    passo('visita', 'Visitaram a página', nosEventos(site, 'front', 'visita').size),
    passo('rolou_50', 'Rolaram 50%', nosEventos(site, 'front', 'rolou_50').size),
    passo('rolou_90', 'Rolaram 90%', nosEventos(site, 'front', 'rolou_90').size),
    passo('viu_planos', 'Viram os planos', nosEventos(site, 'front', 'viu_planos').size),
    passo('clique_checkout', 'Clicaram no checkout', nosEventos(site, 'front', 'clique_checkout').size),
    passo('abandono_checkout', 'Abandonaram no checkout (Hotmart)', abandonos.length),
    passo('compra_front', 'Compra do Produto Front aprovada', front.length),
  ];

  const criativos = new Map<string, { visitas: Set<string>; cliques: Set<string>; pedidos: number; eur: number }>();
  const criativo = (sck: string | null) => {
    const k = (sck ?? '').trim() || SEM_ORIGEM;
    let v = criativos.get(k);
    if (!v) { v = { visitas: new Set(), cliques: new Set(), pedidos: 0, eur: 0 }; criativos.set(k, v); }
    return v;
  };
  doFront.forEach((e, i) => {
    const id = e.visita ?? `linha:${i}`;
    if (e.evento === 'visita') criativo(e.sck).visitas.add(id);
    if (e.evento === 'clique_checkout') criativo(e.sck).cliques.add(id);
  });
  for (const i of ok) {
    const v = criativo(i.sck);
    if (i.rotulo === 'Produto Front') v.pedidos += 1;
    v.eur = r2(v.eur + (i.eur ?? 0));
  }

  const aparelhos = new Map<string, { visitas: Set<string>; cliques: Set<string> }>();
  doFront.forEach((e, i) => {
    const k = e.dispositivo ?? 'desconhecido';
    const v = aparelhos.get(k) ?? { visitas: new Set<string>(), cliques: new Set<string>() };
    if (e.evento === 'visita') v.visitas.add(e.visita ?? `linha:${i}`);
    if (e.evento === 'clique_checkout') v.cliques.add(e.visita ?? `linha:${i}`);
    aparelhos.set(k, v);
  });

  const planos = new Map<string, Set<string>>();
  doFront.forEach((e, i) => {
    if (e.evento !== 'clique_checkout') return;
    const k = e.plano ?? 'sem_plano';
    const s = planos.get(k) ?? new Set<string>();
    s.add(e.visita ?? `linha:${i}`);
    planos.set(k, s);
  });

  return {
    ...sem(c), passos,
    porCriativo: [...criativos].map(([sck, v]) => ({ sck, visitas: v.visitas.size, cliquesCheckout: v.cliques.size, pedidos: v.pedidos, eur: v.eur }))
      .sort((a, b) => b.visitas - a.visitas || b.pedidos - a.pedidos || a.sck.localeCompare(b.sck)),
    porDispositivo: [...aparelhos].map(([dispositivo, v]) => ({ dispositivo, visitas: v.visitas.size, cliquesCheckout: v.cliques.size }))
      .sort((a, b) => b.visitas - a.visitas),
    porPlano: [...planos].map(([plano, s]) => ({ plano, cliques: s.size })).sort((a, b) => b.cliques - a.cliques),
    posCompra: PAGINAS_POS_COMPRA.map(({ pagina, rotulo, nome }) => {
      const viram = nosEventos(site, pagina, 'visita').size;
      const compraram = ok.filter((i) => i.rotulo === rotulo).length;
      return { chave: pagina, rotulo: nome, etapa: rotulo, viram, compraram, conversao: div(compraram, viram) };
    }),
    popup: {
      abriram: unicos(site, (e) => e.pagina === 'front' && e.evento === 'popup_aberto').size,
      simReserva: unicos(site, (e) => e.pagina === 'front' && e.evento === 'clique_sim_reserva').size,
      nao: unicos(site, (e) => e.pagina === 'front' && e.evento === 'clique_nao').size,
    },
    cookies: {
      aceitaram: unicos(site, (e) => e.pagina === 'front' && e.evento === 'cookies_aceitou').size,
      recusaram: unicos(site, (e) => e.pagina === 'front' && e.evento === 'cookies_recusou').size,
    },
  };
}

export function limiteValido(v: unknown): number {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 300) : 100;
}

export function montarVendas(entrada: Entrada, limite: number): VendasFichas {
  const c = cabecalho(entrada.periodo, entrada.agora, entrada.truncado ?? false);
  const itens = noPeriodo(agruparItens(entrada.eventosHotmart), c.inicio, c.fim).sort((a, b) => b.quando - a.quando);
  const lista: VendaFichas[] = itens.slice(0, limite).map((i) => ({
    quando: new Date(i.quando).toISOString(), rotulo: i.rotulo, produto: i.produto, evento: i.evento, status: i.status,
    pagamento: nomePagamento(i.pagamento), eur: i.eur, brl: i.brl, pais: i.pais, transacao: i.transacao, sck: i.sck,
  }));
  return { ...sem(c), limite, total: itens.length, itens: lista };
}

// ── Leituras ──────────────────────────────────────────────────────────────────────────────────────────────────────
// Cache curto em memória (60 s): resumo, funil e vendas do mesmo período abrem juntos no painel e não leem tudo de novo.
// Chave: período + dia de São Paulo (o Hotmart, sempre desde FICHAS_DESDE, só pelo dia). Erro não fica guardado.
const TTL_MS = 60_000;
const cache = new Map<string, { ate: number; lido: Promise<unknown> }>();
export const limparCacheFichas = (): void => cache.clear();

function lembrar<T>(chave: string, ler: () => Promise<T>): Promise<T> {
  const agoraMs = Date.now();
  const antigo = cache.get(chave);
  if (antigo && antigo.ate > agoraMs) return antigo.lido as Promise<T>;
  // Tira as entradas vencidas: a chave muda a cada dia, e sem isto as dos dias anteriores ficariam na memória.
  for (const [k, v] of cache) if (v.ate <= agoraMs) cache.delete(k);
  const lido = ler();
  cache.set(chave, { ate: agoraMs + TTL_MS, lido });
  lido.catch(() => { if (cache.get(chave)?.lido === lido) cache.delete(chave); });
  return lido;
}

export async function lerTudo(periodo: string, agora: Date, comSite: boolean): Promise<Entrada> {
  const c = cabecalho(periodo, agora, false);
  // Período inteiro antes da largada: nada a ler.
  if (c.inicio >= c.fim) return { eventosHotmart: [], eventosFunil: [], periodo: c.periodo, agora };
  const dia = diaSP(agora.getTime());
  const [hot, site] = await Promise.all([
    // Sempre desde FICHAS_DESDE: o COMPLETE e o reembolso chegam dias depois da aprovação e precisam achar a venda.
    lembrar(`hotmart|${dia}`, () => lerEventosHotmart(new Date(janelaEmMs(FICHAS_DESDE, FICHAS_DESDE).inicio).toISOString())),
    comSite
      ? lembrar(`site|${c.periodo}|${dia}`, () => lerEventosFunil(new Date(c.inicio).toISOString(), new Date(c.fim).toISOString()))
      : Promise.resolve({ linhas: [] as EventoFunil[], truncado: false }),
  ]);
  return { eventosHotmart: hot.linhas, eventosFunil: site.linhas, periodo: c.periodo, agora, truncado: hot.truncado || site.truncado };
}

export async function lerResumoFichas(periodo: string, agora: Date = new Date()): Promise<ResumoFichas> {
  return montarResumo(await lerTudo(periodo, agora, true));
}
export async function lerFunilFichas(periodo: string, agora: Date = new Date()): Promise<FunilFichas> {
  return montarFunil(await lerTudo(periodo, agora, true));
}
export async function lerVendasFichas(periodo: string, limite: number, agora: Date = new Date()): Promise<VendasFichas> {
  return montarVendas(await lerTudo(periodo, agora, false), limite);
}
