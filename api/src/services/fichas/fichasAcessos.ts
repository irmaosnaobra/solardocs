// ───────────────────────────────────────────────────────────────────────────
// ACESSOS DO FICHAS NA MÃO (30/12/2026): quem comprou, quem já entrou no app (fichas.aioros.app), quando usou pela última
// vez e se viu ou comprou os upsells. Só leitura. São dois bancos: as vendas saem daqui (avisos da Hotmart) e o acesso sai
// da função `fichas-acessos` do projeto do app, ligados pela TRANSAÇÃO. Sem resposta dela, nunca se diz que não entrou.
// ───────────────────────────────────────────────────────────────────────────
import { logger } from '../../utils/logger';
import { div, ehProdutoFichas, r2 } from './fichasCatalogo';
import { agruparItens, semTestes, type ItemVenda } from './fichasItens';
import { cabecalho, lerTudo, type Entrada } from './fichasPainel';
import type { AcessosFichas, LinhaAcessoFichas } from './fichasTipos';

const TEMPO_MAXIMO_MS = 8_000;
const EV_PRIMEIRO_ACESSO = 'CLUB_FIRST_ACCESS';

export interface AcessoDaCompra {
  contaCriadaEm: number | null;
  ultimoUsoEm: number | null;
  ofertasVistas: { oferta: string; vistaEm: number }[];
}

const ms = (v: unknown): number | null => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};
const iso = (t: number): string => new Date(t).toISOString();

/** Item fora do formato não entra: a pessoa fica "sem registro", nunca "não entrou". */
function lerItem(x: unknown): [string, AcessoDaCompra] | null {
  if (!x || typeof x !== 'object') return null;
  const i = x as Record<string, unknown>;
  const conta = ms(i.contaCriadaEm);
  if (typeof i.transacao !== 'string' || (i.contaCriadaEm !== null && conta === null) || !Array.isArray(i.ofertasVistas)) return null;
  const ofertasVistas = (i.ofertasVistas as Record<string, unknown>[]).flatMap((o) => {
    const vistaEm = ms(o?.vistaEm);
    return typeof o?.oferta === 'string' && vistaEm !== null ? [{ oferta: o.oferta, vistaEm }] : [];
  });
  return [i.transacao, { contaCriadaEm: conta, ultimoUsoEm: ms(i.ultimoUsoEm), ofertasVistas }];
}

/** Os acessos por transação, ou null se a função do app não está configurada ou não respondeu direito. */
export async function buscarAcessos(): Promise<Map<string, AcessoDaCompra> | null> {
  const url = (process.env.FICHAS_ACESSOS_URL ?? '').trim();
  const segredo = (process.env.FICHAS_ACESSOS_SEGREDO ?? '').trim();
  if (!url || !segredo) return null;
  let status = 0;
  try {
    const r = await fetch(url, {
      method: 'POST', headers: { 'x-fichas-segredo': segredo }, redirect: 'error', signal: AbortSignal.timeout(TEMPO_MAXIMO_MS),
    });
    status = r.status;
    const corpo = (r.ok ? await r.json() : null) as { compras?: unknown } | null;
    if (!Array.isArray(corpo?.compras)) throw new Error('resposta inesperada');
    return new Map(corpo.compras.flatMap((x) => { const item = lerItem(x); return item ? [item] : []; }));
  } catch (err) {
    // Só o tipo do erro e o status: a mensagem de um fetch pode repetir o cabeçalho do segredo.
    logger.warn('admin-fichas', 'função fichas-acessos indisponível', { erro: (err as Error)?.name, status });
    return null;
  }
}

/** Todos os itens da mesma pessoa: pela marca; o bump sem marca segue o pedido; sem nada, cada pedido é uma pessoa. */
function porPessoa(itens: ItemVenda[], porTransacao: Map<string, ItemVenda>): ItemVenda[][] {
  const pessoas = new Map<string, ItemVenda[]>();
  for (const i of itens) {
    const chave = i.comprador ?? (i.transacaoPai ? porTransacao.get(i.transacaoPai)?.comprador : null)
      ?? `pedido:${i.transacaoPai ?? i.transacao ?? i.chave}`;
    pessoas.set(chave, [...(pessoas.get(chave) ?? []), i]);
  }
  return [...pessoas.values()];
}

const FOI_PAGA = new Set(['aprovado', 'reembolsado', 'reembolso_pedido']);

function linhaDe(
  daPessoa: ItemVenda[], doPeriodo: ItemVenda[], acessos: Map<string, AcessoDaCompra>, porTransacao: Map<string, ItemVenda>, fim: number,
): LinhaAcessoFichas {
  const registros = daPessoa.flatMap((i) => {
    const a = i.transacao ? acessos.get(i.transacao) : undefined;
    return a ? [a] : [];
  });
  const criadas = registros.flatMap((a) => (a.contaCriadaEm === null ? [] : [a.contaCriadaEm]));
  const usos = registros.flatMap((a) => (a.ultimoUsoEm === null ? [] : [a.ultimoUsoEm]));
  const conta = criadas.length ? Math.min(...criadas) : null;
  const vistas = new Map<string, number>();
  for (const o of registros.flatMap((a) => a.ofertasVistas)) vistas.set(o.oferta, Math.min(vistas.get(o.oferta) ?? o.vistaEm, o.vistaEm));

  const pagos = daPessoa.filter((i) => i.status === 'aprovado').sort((a, b) => a.quando - b.quando);
  const primeira = Math.min(...daPessoa.filter((i) => FOI_PAGA.has(i.status)).map((i) => i.quando));
  // Upsell: compra paga (não reembolsada) depois da conta e até ao fim do período. O bump de um pedido feito antes da conta
  // não é (o aviso só chegou depois).
  const upsells = conta === null ? [] : pagos.filter((i) => i.quando > conta && i.quando < fim
    && !(i.transacaoPai && (porTransacao.get(i.transacaoPai)?.quando ?? Infinity) <= conta));
  const valores = doPeriodo.flatMap((i) => (i.eur === null ? [] : [i.eur]));

  return {
    id: doPeriodo[0].transacao ?? iso(doPeriodo[0].quando),
    quando: iso(doPeriodo[0].quando),
    compras: doPeriodo.map((i) => ({ rotulo: i.rotulo, produto: i.produto })),
    eur: valores.length ? r2(valores.reduce((t, v) => t + v, 0)) : null,
    estado: conta !== null ? 'entrou' : registros.length ? 'nao_entrou' : 'sem_registro',
    contaCriadaEm: conta === null ? null : iso(conta),
    minutosAteConta: conta !== null && conta >= primeira ? Math.floor((conta - primeira) / 60_000) : null,
    ultimoUsoEm: usos.length ? iso(Math.max(...usos)) : null,
    ofertasVistas: [...vistas].sort((a, b) => a[1] - b[1]).map(([oferta, t]) => ({ oferta, vistaEm: iso(t) })),
    upsells: upsells.map((i) => ({ rotulo: i.rotulo, produto: i.produto, quando: iso(i.quando), eur: i.eur })),
  };
}

export function montarAcessos(entrada: Entrada, acessos: Map<string, AcessoDaCompra> | null): AcessosFichas {
  const { inicio, fim, ...cab } = cabecalho(entrada.periodo, entrada.agora, entrada.truncado ?? false);
  const itens = agruparItens(entrada.eventosHotmart); // histórico inteiro: a conta pode ter nascido de uma compra antiga
  const porTransacao = new Map(itens.flatMap((i) => (i.transacao ? [[i.transacao, i] as const] : [])));
  const compradores = porPessoa(itens, porTransacao).flatMap((daPessoa) => {
    const doPeriodo = daPessoa.filter((i) => i.status === 'aprovado' && i.quando >= inicio && i.quando < fim).sort((a, b) => a.quando - b.quando);
    return doPeriodo.length ? [{ daPessoa, doPeriodo }] : [];
  });

  const avisos = semTestes(entrada.eventosHotmart).filter((e) => {
    const t = Date.parse(e.recebido_em);
    return (e.evento ?? '').toUpperCase() === EV_PRIMEIRO_ACESSO && ehProdutoFichas(e.produto_id) && t >= inicio && t < fim;
  });
  const primeirosAcessosHotmart = new Set(avisos.map((e) => e.evento_id ?? `linha:${e.id}`)).size;

  if (!acessos) {
    return {
      ...cab, disponivel: false, primeirosAcessosHotmart, linhas: [],
      totais: {
        compradores: compradores.length, entraram: null, pctEntraram: null, naoEntraram: null, semRegistro: null, viramOferta: null, compraramUpsell: null,
      },
    };
  }
  const linhas = compradores.map((c) => linhaDe(c.daPessoa, c.doPeriodo, acessos, porTransacao, fim)).sort((a, b) => b.quando.localeCompare(a.quando));
  const conta = (f: (l: LinhaAcessoFichas) => boolean): number => linhas.filter(f).length;
  const entraram = conta((l) => l.estado === 'entrou');
  const naoEntraram = conta((l) => l.estado === 'nao_entrou');
  return {
    ...cab, disponivel: true, primeirosAcessosHotmart, linhas,
    totais: {
      compradores: linhas.length, entraram, naoEntraram,
      pctEntraram: entraram + naoEntraram ? div(entraram, entraram + naoEntraram) : null,
      semRegistro: conta((l) => l.estado === 'sem_registro'),
      viramOferta: conta((l) => l.ofertasVistas.length > 0),
      compraramUpsell: conta((l) => l.upsells.length > 0),
    },
  };
}

export async function lerAcessosFichas(periodo: string, agora: Date = new Date()): Promise<AcessosFichas> {
  const [entrada, acessos] = await Promise.all([lerTudo(periodo, agora, false), buscarAcessos()]);
  return montarAcessos(entrada, acessos);
}
