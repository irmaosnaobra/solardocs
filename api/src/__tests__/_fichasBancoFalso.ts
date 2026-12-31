// Banco falso das duas tabelas do Fichas na Mão para os testes de /admin/fichas: entende select (com `alias:bruto->a->b->>c`),
// gte, lt, order, range e limit. Cada tabela tem as suas linhas em `banco`.
export interface LinhaHotmart {
  id: number; recebido_em: string; evento_id: string | null; evento: string; criado_hotmart: string | null; produto: string | null; valor: number | null;
  moeda: string | null; pagamento: string | null; status: string | null; transacao: string | null; order_bump: boolean | null;
  transacao_pai: string | null; pais: string | null; comprador: string | null; bruto: Record<string, unknown> | null; produto_id?: string | null;
}
export type LinhaFunil = Record<string, unknown>;

export const banco = {
  hotmart: [] as LinhaHotmart[],
  funil: [] as LinhaFunil[],
  erro: false,
  /** Faz o gte deixar passar linha com data nula (para testar a guarda do código; o banco de verdade não deixaria). */
  vazarNulos: false,
  consultas: [] as { tabela: string; colunas: string; de?: number; ate?: number; gte: Record<string, string>; em?: Record<string, unknown[]> }[],
};

export const reiniciar = (): void => { banco.hotmart = []; banco.funil = []; banco.erro = false; banco.vazarNulos = false; banco.consultas = []; };

/** Lê um caminho `a->b->>c` dentro do bruto; `->>` devolve texto, `->` devolve o valor como está. */
function caminho(bruto: Record<string, unknown> | null, expr: string): unknown {
  let atual: unknown = bruto;
  for (const parte of expr.split(/->>?/)) {
    if (atual === null || typeof atual !== 'object') return null;
    atual = (atual as Record<string, unknown>)[parte];
    if (atual === undefined) return null;
  }
  return expr.includes('->>') && atual !== null && typeof atual !== 'object' ? String(atual) : atual;
}

function projetar(l: Record<string, unknown>, colunas: string): Record<string, unknown> {
  if (colunas.trim() === '*') return { ...l };
  const saida: Record<string, unknown> = {};
  for (const parte of colunas.split(',')) {
    const m = /^(\w+):bruto->(.+)$/.exec(parte.trim());
    if (m) saida[m[1]] = caminho(l.bruto as Record<string, unknown> | null, m[2]);
    else saida[parte.trim()] = l[parte.trim()] ?? null;
  }
  return saida;
}

export function consultaFalsa(tabela: 'fichas_hotmart_eventos' | 'fichas_funil_eventos') {
  let colunas = '*';
  const filtros: ((l: Record<string, unknown>) => boolean)[] = [];
  const ordens: string[] = [];
  let teto = Infinity;
  const gtes: Record<string, string> = {};
  const ins: Record<string, unknown[]> = {};
  const q: Record<string, unknown> = {
    select: (c: string) => { colunas = c; return q; },
    in: (col: string, vs: unknown[]) => { ins[col] = vs; filtros.push((l) => vs.includes(l[col])); return q; },
    gte: (col: string, v: string) => { gtes[col] = v; filtros.push((l) => (banco.vazarNulos && l[col] === null) || Date.parse(String(l[col])) >= Date.parse(v)); return q; },
    lt: (col: string, v: string) => { filtros.push((l) => (banco.vazarNulos && l[col] === null) || Date.parse(String(l[col])) < Date.parse(v)); return q; },
    order: (col: string) => { ordens.push(col); return q; },
    limit: (n: number) => { teto = n; return q; },
    range: (de: number, ate: number) => executar(de, ate),
    then: (ok: (v: unknown) => unknown) => Promise.resolve(executar(0, teto - 1)).then(ok),
  };
  function executar(de: number, ate: number) {
    banco.consultas.push({ tabela, colunas, de, ate, gte: { ...gtes }, em: { ...ins } });
    if (banco.erro) return Promise.resolve({ data: null, error: new Error('banco fora') });
    const base = (tabela === 'fichas_hotmart_eventos' ? banco.hotmart : banco.funil) as unknown as Record<string, unknown>[];
    const valor = (l: Record<string, unknown>, c: string): number => {
      const v = l[c];
      return typeof v === 'string' && !Number.isNaN(Date.parse(v)) && c !== 'id' ? Date.parse(v) : Number(v);
    };
    // Chaves de ordenação calculadas uma vez por linha (50 mil linhas × 51 páginas ficaria lento no sort).
    const linhas = base.filter((l) => filtros.every((f) => f(l)))
      .map((l) => ({ l, k: ordens.map((c) => valor(l, c)) }))
      .sort((a, b) => { for (let i = 0; i < ordens.length; i++) { const d = a.k[i] - b.k[i]; if (d) return d; } return 0; })
      .map((x) => x.l);
    return Promise.resolve({ data: linhas.slice(de, ate + 1).map((l) => projetar(l, colunas)), error: null });
  }
  return q;
}

// ── Montadores de linhas ──────────────────────────────────────────────────────────────────────────────────────────
let seq = 0;
export interface OpcoesHotmart {
  evento?: string; produto?: string; quando?: string; transacao?: string | null; bump?: boolean; pagamento?: string; eur?: number; eurSemIva?: number;
  brl?: number | null; sck?: string | null; semEuro?: boolean; eventoId?: string | null; pai?: string | null; comprador?: string | null; pais?: string;
  produtoId?: string | null;
}
export const FRONT = 'Fichas na Mão · Básico';
export const INGLES = 'Inglês no 1.º Ciclo · fichas para imprimir';
export const REVISOES = 'Revisões e Minitestes por Período';
export const LEITURA = 'Leitura Graduada · fichas';
export const CHECKLIST = 'Checklist do Período';

export function hotmart(o: OpcoesHotmart): LinhaHotmart {
  seq += 1;
  const eur = o.eur ?? 7.9;
  return {
    id: seq, recebido_em: o.quando ?? '2026-12-08T12:00:00.000Z', evento_id: o.eventoId === undefined ? `ev-${seq}` : o.eventoId, evento: o.evento ?? 'PURCHASE_APPROVED',
    criado_hotmart: null, produto: o.produto ?? FRONT, valor: o.semEuro ? null : (o.eurSemIva ?? 6.42), moeda: 'EUR', pagamento: o.pagamento ?? 'MB_WAY', status: 'APPROVED',
    transacao: o.transacao === undefined ? `HP${seq}` : o.transacao, order_bump: o.bump ?? false, transacao_pai: o.pai ?? null, pais: o.pais ?? 'PT',
    comprador: o.comprador ?? null, produto_id: o.produtoId ?? null,
    bruto: {
      data: {
        purchase: {
          ...(o.semEuro ? {} : { full_price: { value: eur, currency_value: 'EUR' }, price: { value: o.eurSemIva ?? 6.42, currency_value: 'EUR' } }),
          ...(o.sck === null ? {} : { origin: { sck: o.sck ?? 'v-f1' } }),
        },
        commissions: o.brl === null ? [] : [
          { source: 'MARKETPLACE', value: 0.7 },
          { source: 'PRODUCER', value: 5.8, currency_conversion: { converted_value: o.brl ?? 33.35, converted_to_currency: 'BRL' } },
        ],
      },
    },
  };
}

export function visitaFunil(o: { visita?: string | null; pagina?: string; evento: string; plano?: string | null; sck?: string | null; dispositivo?: string; quando?: string; cookies?: string }): LinhaFunil {
  seq += 1;
  return {
    id: seq, criado_em: o.quando ?? '2026-12-08T12:00:00.000Z', visita: o.visita === undefined ? `v${seq}` : o.visita, pagina: o.pagina ?? 'front', evento: o.evento,
    plano: o.plano ?? null, sck: o.sck === undefined ? 'v-f1' : o.sck, utm_source: null, dispositivo: o.dispositivo ?? 'mobile', com_sessao: null, cookies: o.cookies ?? null,
  };
}
