// ───────────────────────────────────────────────────────────────────────────
// CATÁLOGO DO FICHAS NA MÃO NO ADMIN (08/12/2026): período, rótulos das etapas do funil e filtro de testes.
// As regras de rótulo e de produto vêm da função hotmart-fichas (C:\Users\55349\Desktop\fichas-na-mao\hotmart-webhook\index.ts,
// funções `etapa()` e `totais()`); se o funil de produtos mudar lá, mude aqui também.
// ───────────────────────────────────────────────────────────────────────────

/** Primeiro dia de venda: nenhum período começa antes (antes é teste). */
export const FICHAS_DESDE = '2026-12-07';
export const PERIODOS_FICHAS = ['hoje', 'ontem', '7dias', '30dias', 'maximo'] as const;
export type PeriodoFichas = (typeof PERIODOS_FICHAS)[number];

const SP = -3 * 3600_000;
const DIA = 86_400_000;

export function normalizarPeriodo(periodo: unknown): PeriodoFichas {
  return (PERIODOS_FICHAS as readonly string[]).includes(periodo as string) ? (periodo as PeriodoFichas) : '7dias';
}

/** Dia (AAAA-MM-DD) em America/Sao_Paulo (UTC-3, sem horário de verão). */
export function diaSP(ms: number): string {
  return new Date(ms + SP).toISOString().slice(0, 10);
}

/** Período do painel em desde/ate (inclusive), por dia de São Paulo. O início nunca é antes de FICHAS_DESDE; se o período inteiro é anterior (ontem, no dia da largada), desde fica depois de ate. */
export function periodoParaDatas(periodo: string, agora: Date = new Date()): { desde: string; ate: string } {
  const hoje = diaSP(agora.getTime());
  const antes = (dias: number): string => diaSP(agora.getTime() - dias * DIA);
  let desde: string;
  let ate = hoje;
  switch (normalizarPeriodo(periodo)) {
    case 'hoje': desde = hoje; break;
    case 'ontem': desde = antes(1); ate = desde; break;
    case '30dias': desde = antes(29); break;
    case 'maximo': desde = FICHAS_DESDE; break;
    default: desde = antes(6);
  }
  return { desde: desde > FICHAS_DESDE ? desde : FICHAS_DESDE, ate };
}

/** Os dias do período (inclusive), AAAA-MM-DD. Vazio se desde > ate. */
export function diasDoPeriodo(desde: string, ate: string): string[] {
  const dias: string[] = [];
  const fim = Date.parse(`${ate}T12:00:00-03:00`);
  for (let t = Date.parse(`${desde}T12:00:00-03:00`); t <= fim && dias.length < 400; t += DIA) dias.push(diaSP(t));
  return dias;
}

/** Janela em instantes: inicio (inclusive) e fim (exclusivo, meia-noite de SP do dia seguinte a `ate`), em ms. */
export function janelaEmMs(desde: string, ate: string): { inicio: number; fim: number } {
  return { inicio: Date.parse(`${desde}T00:00:00-03:00`), fim: Date.parse(`${ate}T00:00:00-03:00`) + DIA };
}

// ── Rótulos das etapas do funil de produtos (cópia de etapa() e ORDEM da hotmart-fichas) ──────────────────────────
// Desde 08/12/2026: OB 1 = Inglês (3,90), OB 2 = Revisões como bump (5,90), US 1 = Leitura, DS = Checklist; o Desafio saiu do funil.
// Desde 10/12/2026: OB 3 = Conversas em Família e OB 4 = Valores para Crescer (bumps do Premium, 4,90).
export const ROTULOS_ORDEM = ['Produto Front', 'OB 1', 'OB 2', 'OB 3', 'OB 4', 'US 1', 'US Revisões', 'DS', 'OF'] as const;
export type RotuloFichas = (typeof ROTULOS_ORDEM)[number];

/** O produto antes de olhar o bump: as Revisões (hoje «Testes sem Stress») são OB 2 como bump e US Revisões fora dele. */
type Familia = Exclude<RotuloFichas, 'OB 2' | 'US Revisões'> | 'Revisões';

/** produto_id da Hotmart de cada produto do Fichas na Mão (os mesmos de PRODUTOS na área de membros). O nome muda, o id não. */
const PRODUTOS_FICHAS = new Map<string, Familia>([
  ['9173465', 'Produto Front'], ['9173543', 'Produto Front'], ['9269357', 'Produto Front'], ['9173594', 'OB 1'], ['9173877', 'Revisões'],
  ['9173884', 'US 1'], ['9173921', 'DS'], ['9173972', 'OF'], ['9214345', 'OB 3'], ['9214385', 'OB 4'],
]);
export const ehProdutoFichas = (produtoId: string | null | undefined): boolean => PRODUTOS_FICHAS.has(String(produtoId ?? ''));

/** Reserva para o aviso sem produto_id conhecido. */
function familiaPeloNome(produto: string): Familia | null {
  const n = produto.toLowerCase();
  // Front = Básico ou Premium ("Fichas na Mão · ...").
  if (n.startsWith('fichas na mão ·')) return 'Produto Front';
  if (n.includes('inglês no 1.º ciclo')) return 'OB 1';
  if (n.includes('revisões e minitestes') || n.includes('testes sem stress')) return 'Revisões';
  if (n.includes('conversas em família')) return 'OB 3';
  if (n.includes('valores para crescer')) return 'OB 4';
  if (n.includes('leitura graduada')) return 'US 1';
  if (n.includes('checklist do período')) return 'DS';
  if (n.includes('desafio 30 dias')) return 'OF';
  return null;
}

/** Rótulo do produto (pelo produto_id; sem ele, pelo nome), ou null se não for do Fichas na Mão (esses eventos são ignorados). */
export function etapa(produto: string, bump: boolean, produtoId?: string | null): RotuloFichas | null {
  const familia = PRODUTOS_FICHAS.get(String(produtoId ?? '')) ?? familiaPeloNome(produto);
  // O front nunca é bump.
  if (familia === 'Produto Front') return bump ? null : familia;
  if (familia === 'Revisões') return bump ? 'OB 2' : 'US Revisões';
  return familia;
}

/** Nome do tipo de pagamento da Hotmart no painel. */
export const NOMES_PAGAMENTO: Record<string, string> = {
  CREDIT_CARD: 'Cartão', MB_WAY: 'MB WAY', MBWAY: 'MB WAY', MULTIBANCO: 'Multibanco', PAYPAL: 'PayPal', GOOGLE_PAY: 'Google Pay', APPLE_PAY: 'Apple Pay',
};
export const nomePagamento = (p: string | null | undefined): string => (p ? (NOMES_PAGAMENTO[p.toUpperCase()] ?? p) : 'Não informado');

// ── Testes (sempre fora das contas) ───────────────────────────────────────────────────────────────────────────────
/** Encomenda de teste do Multibanco (08/12/2026): referência que nunca é paga. */
export const TRANSACOES_DE_TESTE = new Set(['HP1860152461']);

export const sckDeTeste = (sck: string | null | undefined): boolean => {
  const s = (sck ?? '').trim().toLowerCase();
  return s.startsWith('teste-');
};

// ── Páginas pós-compra do site (`pagina` = nome do arquivo, site.js bloco 2b) e a etapa de venda de cada uma ───────
// Funil de 08/12/2026: bumps OB 1 (Inglês) e OB 2 (Revisões) no checkout; depois upsell-2.html = US 1 (Leitura 14,90) → Não →
// downsell.html = DS (Checklist 4,90) → obrigado. upsell-1.html só redireciona para o upsell-2; o Desafio saiu do funil.
export const PAGINAS_POS_COMPRA: { pagina: string; rotulo: RotuloFichas; nome: string }[] = [
  { pagina: 'upsell-2', rotulo: 'US 1', nome: 'Upsell (Leitura)' },
  { pagina: 'downsell', rotulo: 'DS', nome: 'Downsell (Checklist)' },
];

export const r2 = (v: number): number => Math.round(v * 100) / 100;
export const div = (a: number, b: number, casas = 4): number => (b > 0 ? Math.round((a / b) * 10 ** casas) / 10 ** casas : 0);
