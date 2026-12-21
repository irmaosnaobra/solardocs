// Cliente Supabase falso em memória para os testes da caixa v2. Responde aos filtros que a caixa usa
// (eq, neq, in, lt, is, not, or com and(), ilike com *, order, limit, maybeSingle, count/head) e CONTA escritas:
// a caixa v2 não pode escrever nada, e o teste confere `estado.escritas === 0`.

type Row = Record<string, any>;

export interface EstadoFalso {
  fora: boolean;        // banco "caiu": toda leitura volta com erro cuja mensagem carrega telefone e texto (não pode vazar)
  escritas: number;
  tabelasLidas: string[];
}

const cmp = (a: unknown, b: unknown): number => {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const x = String(a), y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

function dividir(s: string): string[] {
  const out: string[] = [];
  let nivel = 0, atual = '';
  for (const ch of s) {
    if (ch === '(') nivel++;
    if (ch === ')') nivel--;
    if (ch === ',' && nivel === 0) { out.push(atual); atual = ''; } else atual += ch;
  }
  out.push(atual);
  return out;
}

function termo(t: string): (r: Row) => boolean {
  if (t.startsWith('and(')) {
    const ps = dividir(t.slice(4, -1)).map(termo);
    return (r) => ps.every((p) => p(r));
  }
  const m = /^([a-z_]+)\.(.*)$/.exec(t);
  if (!m) throw new Error('filtro or não suportado no falso: ' + t);
  const [, col, resto] = m;
  if (resto === 'is.null') return (r) => r[col] == null;
  if (resto.startsWith('not.in.(')) {
    const lista = resto.slice(8, -1).split(',');
    return (r) => r[col] != null && !lista.includes(String(r[col]));
  }
  if (resto.startsWith('lt.')) { const v = resto.slice(3); return (r) => r[col] != null && cmp(r[col], v) < 0; }
  if (resto.startsWith('neq.')) { const v = resto.slice(4); return (r) => r[col] != null && String(r[col]) !== v; }   // como o SQL: nulo não passa em neq
  if (resto.startsWith('eq.')) { const v = resto.slice(3); return (r) => String(r[col]) === v; }
  if (resto.startsWith('ilike.')) {
    const re = new RegExp('^' + resto.slice(6).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/[*%]/g, '.*') + '$', 'i');
    return (r) => re.test(String(r[col] ?? ''));
  }
  throw new Error('filtro or não suportado no falso: ' + t);
}

function consulta(tabela: string, dados: (t: string) => Row[], estado: EstadoFalso) {
  const filtros: Array<(r: Row) => boolean> = [];
  const ordens: Array<{ c: string; asc: boolean }> = [];
  let teto = Infinity, head = false, contar = false, um = false;
  const q: any = {
    select: (_c?: string, o?: { count?: string; head?: boolean }) => { head = !!o?.head; contar = !!o?.count; return q; },
    eq: (c: string, v: unknown) => { filtros.push((r) => String(r[c]) === String(v)); return q; },
    neq: (c: string, v: unknown) => { filtros.push((r) => String(r[c]) !== String(v)); return q; },
    in: (c: string, v: unknown[]) => { filtros.push((r) => v.map(String).includes(String(r[c]))); return q; },
    lt: (c: string, v: unknown) => { filtros.push((r) => r[c] != null && cmp(r[c], v) < 0); return q; },
    is: (c: string, v: unknown) => { filtros.push((r) => (v === null ? r[c] == null : r[c] === v)); return q; },
    // contains: a coluna array tem TODOS os valores (PostgREST cs / @>)
    contains: (c: string, v: unknown[]) => { filtros.push((r) => Array.isArray(r[c]) && v.every((x) => r[c].includes(x))); return q; },
    not: (c: string, op: string, v: unknown) => {
      if (op === 'is' && v === null) filtros.push((r) => r[c] != null);
      else if (op === 'ov') {
        // not.ov: NÃO há interseção (array vazio também passa), com o valor no formato {a,b}
        const lista = String(v).replace(/^\{|\}$/g, '').split(',').filter(Boolean);
        filtros.push((r) => !(Array.isArray(r[c]) && r[c].some((x: string) => lista.includes(x))));
      }
      else throw new Error('not não suportado no falso');
      return q;
    },
    or: (s: string) => { const ps = dividir(s).map(termo); filtros.push((r) => ps.some((p) => p(r))); return q; },
    order: (c: string, o?: { ascending?: boolean }) => { ordens.push({ c, asc: o?.ascending !== false }); return q; },
    limit: (n: number) => { teto = n; return q; },
    maybeSingle: () => { um = true; return q; },
    insert: () => { estado.escritas++; return q; }, update: () => { estado.escritas++; return q; },
    upsert: () => { estado.escritas++; return q; }, delete: () => { estado.escritas++; return q; },
    then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
      estado.tabelasLidas.push(tabela);
      if (estado.fora) {
        return Promise.resolve({ data: null, count: null, error: { code: '08006', message: 'falha 5511988880001 texto privado do cliente' } }).then(ok, ko);
      }
      let rows = dados(tabela).filter((r) => filtros.every((f) => f(r)));
      for (const o of [...ordens].reverse()) rows = [...rows].sort((a, b) => (o.asc ? 1 : -1) * cmp(a[o.c], b[o.c]));
      const total = rows.length;
      rows = rows.slice(0, teto);
      const res = head ? { data: null, count: total, error: null }
        : um ? { data: rows[0] ?? null, count: null, error: null }
        : { data: rows.map((r) => ({ ...r })), count: contar ? total : null, error: null };
      return Promise.resolve(res).then(ok, ko);
    },
  };
  return q;
}

export function clienteFalso(dados: (t: string) => Row[], estado: EstadoFalso) {
  return { from: (t: string) => consulta(t, dados, estado) };
}
