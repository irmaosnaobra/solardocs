// Banco de mentira, em memória, para os testes da sincronização da caixa (caixaSync*.test.ts).
// Entende só o que o código da caixa usa: select/eq/gt/gte/lt/lte/in/is/or/ilike/order/limit/range,
// insert/update/upsert/delete (+ select() depois do update) e os `or(...)` de `is.null`, `lt.` e `ilike.*`.
// Nada aqui é telefone nem texto reais: tudo inventado.

type Linha = Record<string, any>;

export interface Escrita { tabela: string; tipo: 'insert' | 'update' | 'upsert' | 'delete'; payload?: any }

const ehData = (v: unknown): boolean => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v);

function comparar(a: any, b: any): number {
  if (typeof a === 'number' || typeof b === 'number') return Number(a) - Number(b);
  if (ehData(a) && ehData(b)) return Date.parse(a) - Date.parse(b);
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

const padrao = (v: string): RegExp =>
  new RegExp('^' + v.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/[*%]/g, '.*') + '$', 'i');

type Predicado = (l: Linha) => boolean;

/** Separa por vírgula só no nível de cima (dentro de `and(...)` a vírgula é do `and`). */
function separar(expr: string): string[] {
  const partes: string[] = [];
  let nivel = 0; let atual = '';
  for (const ch of expr) {
    if (ch === '(') nivel++;
    if (ch === ')') nivel--;
    if (ch === ',' && nivel === 0) { partes.push(atual); atual = ''; } else atual += ch;
  }
  partes.push(atual);
  return partes;
}

function predicadoDe(texto: string): Predicado {
  const e = texto.match(/^and\((.*)\)$/);
  if (!e) return clausula(texto);
  const todos = separar(e[1]!).map(predicadoDe);
  return (l) => todos.every((p) => p(l));
}

function clausula(texto: string): Predicado {
  const [col, op, ...resto] = texto.split('.');
  const valor = resto.join('.');
  if (op === 'is' && valor === 'null') return (l) => l[col] === null || l[col] === undefined;
  if (op === 'eq') return (l) => l[col] != null && comparar(l[col], valor) === 0;
  if (op === 'gt') return (l) => l[col] != null && comparar(l[col], valor) > 0;
  if (op === 'lt') return (l) => l[col] != null && comparar(l[col], valor) < 0;
  if (op === 'ilike') return (l) => padrao(valor).test(String(l[col] ?? ''));
  throw new Error(`clausula de mock nao suportada: ${op}`);
}

export class BancoFalso {
  tabelas: Record<string, Linha[]> = {};
  escritas: Escrita[] = [];
  /** Tabela cujas consultas devolvem erro de banco (com mensagem que carrega "telefone" de propósito). */
  falhar: string | null = null;
  /** wa_mensagens sem a coluna criado_em (erro 42703 ao pedir). */
  semCriadoEm = false;
  /** Demora (em ms, relógio do vitest) de cada consulta: para provar o teto de tempo. */
  atrasoMs = 0;
  /** Chamado logo depois de cada select que devolveu (para abortar o sinal no meio da rodada). */
  aoSelecionar: ((tabela: string) => void) | null = null;
  private defaults: Record<string, Linha> = {
    caixa_cursor: { ultimo_id: 0, cards_visto_ate: null, cards_visto_id: null, arrendado_ate: null, arrendado_por: null, sem_card_contagem: 0 },
  };

  zerar(): void { this.tabelas = {}; this.escritas = []; this.falhar = null; this.semCriadoEm = false; this.atrasoMs = 0; this.aoSelecionar = null; }
  tabela(nome: string): Linha[] { return (this.tabelas[nome] ??= []); }
  from = (nome: string): Consulta => new Consulta(this, nome);
  defaultsDe(nome: string): Linha { return { ...(this.defaults[nome] ?? {}) }; }
}

class Consulta {
  private filtros: Predicado[] = [];
  private ordens: Array<[string, boolean]> = [];
  private max: number | null = null;
  private faixa: [number, number] | null = null;
  private modo: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private payload: any = null;
  private opcoesUpsert: { onConflict?: string; ignoreDuplicates?: boolean } = {};
  private colunas = '';
  private unico = false;
  private sinal: AbortSignal | null = null;

  constructor(private banco: BancoFalso, private nome: string) {}

  select(colunas = '*'): this { this.colunas = colunas; return this; }
  eq(c: string, v: unknown): this { this.filtros.push((l) => l[c] === v); return this; }
  gt(c: string, v: unknown): this { this.filtros.push((l) => l[c] != null && comparar(l[c], v) > 0); return this; }
  gte(c: string, v: unknown): this { this.filtros.push((l) => l[c] != null && comparar(l[c], v) >= 0); return this; }
  lt(c: string, v: unknown): this { this.filtros.push((l) => l[c] != null && comparar(l[c], v) < 0); return this; }
  lte(c: string, v: unknown): this { this.filtros.push((l) => l[c] != null && comparar(l[c], v) <= 0); return this; }
  in(c: string, v: unknown[]): this { this.filtros.push((l) => v.includes(l[c])); return this; }
  is(c: string, v: null): this { this.filtros.push((l) => (l[c] ?? null) === v); return this; }
  ilike(c: string, v: string): this { this.filtros.push((l) => padrao(v).test(String(l[c] ?? ''))); return this; }
  or(expr: string): this {
    const preds = separar(expr).map(predicadoDe);
    this.filtros.push((l) => preds.some((p) => p(l)));
    return this;
  }
  order(c: string, o: { ascending?: boolean } = {}): this { this.ordens.push([c, o.ascending !== false]); return this; }
  limit(n: number): this { this.max = n; return this; }
  range(de: number, ate: number): this { this.faixa = [de, ate]; return this; }
  abortSignal(s: AbortSignal): this { this.sinal = s; return this; }
  maybeSingle(): this { this.unico = true; return this; }
  insert(p: any): this { this.modo = 'insert'; this.payload = p; return this; }
  update(p: any): this { this.modo = 'update'; this.payload = p; return this; }
  upsert(p: any, o: { onConflict?: string; ignoreDuplicates?: boolean } = {}): this {
    this.modo = 'upsert'; this.payload = p; this.opcoesUpsert = o; return this;
  }
  delete(): this { this.modo = 'delete'; return this; }

  private casadas(): Linha[] {
    let linhas = this.banco.tabela(this.nome).filter((l) => this.filtros.every((f) => f(l)));
    for (const [c, asc] of [...this.ordens].reverse()) {
      linhas = [...linhas].sort((a, b) => (asc ? 1 : -1) * comparar(a[c], b[c]));
    }
    if (this.faixa) linhas = linhas.slice(this.faixa[0], this.faixa[1] + 1);
    if (this.max !== null) linhas = linhas.slice(0, this.max);
    return linhas;
  }

  private executar(): { data: any; error: any } {
    const b = this.banco;
    if (b.falhar === this.nome) return { data: null, error: { code: '08006', message: 'falha 5511900000001 texto de cliente' } };
    if (this.modo !== 'select') b.escritas.push({ tabela: this.nome, tipo: this.modo, payload: this.payload });
    if (this.modo === 'select') {
      if (b.semCriadoEm && this.nome === 'wa_mensagens' && this.colunas.includes('criado_em')) {
        return { data: null, error: { code: '42703', message: 'column criado_em does not exist' } };
      }
      const linhas = this.casadas().map((l) => ({ ...l }));
      b.aoSelecionar?.(this.nome);
      return { data: this.unico ? (linhas[0] ?? null) : linhas, error: null };
    }
    if (this.modo === 'update') {
      const alvo = this.casadas();
      for (const l of alvo) Object.assign(l, this.payload);
      return { data: alvo.map((l) => ({ ...l })), error: null };
    }
    if (this.modo === 'insert') {
      for (const r of ([] as Linha[]).concat(this.payload)) b.tabela(this.nome).push({ ...b.defaultsDe(this.nome), ...r });
      return { data: null, error: null };
    }
    if (this.modo === 'delete') {
      const fora = new Set(this.casadas());
      b.tabelas[this.nome] = b.tabela(this.nome).filter((l) => !fora.has(l));
      return { data: null, error: null };
    }
    const chave = this.opcoesUpsert.onConflict ?? 'id';
    for (const r of ([] as Linha[]).concat(this.payload)) {
      const ja = b.tabela(this.nome).find((l) => l[chave] === r[chave]);
      if (ja) { if (!this.opcoesUpsert.ignoreDuplicates) Object.assign(ja, r); }
      else b.tabela(this.nome).push({ ...b.defaultsDe(this.nome), ...r });
    }
    return { data: null, error: null };
  }

  then(ok: (v: any) => any, ko?: (e: any) => any): Promise<any> {
    // Cede a vez antes de executar: duas rodadas "simultâneas" se intercalam de verdade.
    const espera = this.banco.atrasoMs > 0
      ? new Promise<void>((r) => setTimeout(r, this.banco.atrasoMs))
      : Promise.resolve().then(() => Promise.resolve());
    return espera.then(() => (this.sinal?.aborted
      ? { data: null, error: { code: '20', message: 'AbortError' } }
      : this.executar())).then(ok, ko);
  }
}

export const bancoPrincipal = new BancoFalso();
export const bancoGerador = new BancoFalso();
