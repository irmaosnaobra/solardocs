// Fichas na Mão no hub Produtos (08/12/2026): leitura das 3 respostas de /admin/fichas/*,
// formatos (euro, real, hora de Brasília e de Lisboa) e os nomes que o painel mostra.
// O contrato campo a campo está em hubFichas.types.ts.
import type {
  AcessosFichas, CabecalhoFichas, EtapaFichas, FichasPublico, FunilFichas, PeriodoFichas, ResumoFichas, StatusItemFichas, VendasFichas,
} from './hubFichas.types';

export const PERIODOS: { k: PeriodoFichas; label: string }[] = [
  { k: 'hoje', label: 'Hoje' }, { k: 'ontem', label: 'Ontem' }, { k: '7dias', label: '7 dias' },
  { k: '30dias', label: '30 dias' }, { k: 'maximo', label: 'Máximo' },
];

// ── leitura defensiva ───────────────────────────────────────────────────────
type Obj = Record<string, unknown>;
const eObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const temCabecalho = (x: Obj) => typeof x.desde === 'string' && typeof x.ate === 'string';
const listas = (x: Obj, campos: string[]) => campos.every((c) => Array.isArray(x[c]));

export function lerResumo(x: unknown): ResumoFichas | null {
  if (!eObj(x) || !temCabecalho(x) || typeof x.visitas !== 'number' || !eObj(x.faturamento)) return null;
  return listas(x, ['porEtapa', 'porDia', 'porPagamento']) ? (x as unknown as ResumoFichas) : null;
}
export function lerFunil(x: unknown): FunilFichas | null {
  if (!eObj(x) || !temCabecalho(x)) return null;
  return listas(x, ['passos', 'porCriativo', 'porDispositivo', 'porPlano', 'posCompra']) ? (x as unknown as FunilFichas) : null;
}
const numero = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
const aberturaOk = (x: unknown) => eObj(x) && Array.isArray(x.itens) && numero(x.ocultos);
/** Público do Meta: sem total numérico (impressões, cliques, compras) é erro, nunca "NaN" na tela. */
export function lerPublico(x: unknown): FichasPublico | null {
  if (!eObj(x) || typeof x.desde !== 'string' || !eObj(x.total)) return null;
  const t = x.total;
  if (!numero(t.impressoes) || !numero(t.cliques) || !numero(t.compras)) return null;
  return ['genero', 'idade', 'regiao', 'posicionamento'].every((k) => aberturaOk(x[k])) ? (x as unknown as FichasPublico) : null;
}
export function lerVendas(x: unknown): VendasFichas | null {
  if (!eObj(x) || !temCabecalho(x) || typeof x.total !== 'number') return null;
  return Array.isArray(x.itens) ? (x as unknown as VendasFichas) : null;
}

const linhaDeAcessoOk = (x: unknown) => eObj(x) && typeof x.estado === 'string' && listas(x, ['compras', 'ofertasVistas', 'upsells']);
/** Acessos: sem `disponivel` explícito é erro, para nunca mostrar "não entrou" a partir de resposta torta. */
export function lerAcessos(x: unknown): AcessosFichas | null {
  if (!eObj(x) || !temCabecalho(x) || typeof x.disponivel !== 'boolean' || !eObj(x.totais)) return null;
  if (!numero(x.totais.compradores) || !numero(x.primeirosAcessosHotmart)) return null;
  return Array.isArray(x.linhas) && x.linhas.every(linhaDeAcessoOk) ? (x as unknown as AcessosFichas) : null;
}

// ── formatos ────────────────────────────────────────────────────────────────
const SP = 'America/Sao_Paulo';
const LX = 'Europe/Lisbon';
const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

export const fmtInt = (n: number) => num(n).toLocaleString('pt-BR');
/** 1.234,50 €: milhar e vírgula como no real, símbolo depois do número, como em Portugal. */
export const fmtEur = (n: number) => `${num(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
export const fmtBrl = (n: number) => num(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** Fração de 0 a 1 em porcentagem; uma casa abaixo de 10%. */
export function fmtFracao(f: number): string {
  const v = num(f) * 100;
  const casas = v > 0 && v < 10 ? 1 : 0;
  return `${v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`;
}
export const fmtPct = (n: number, d: number) => (d ? fmtFracao(n / d) : '—');

export const diaCurto = (dia: string) => (/^\d{4}-\d{2}-\d{2}$/.test(dia) ? `${dia.slice(8, 10)}/${dia.slice(5, 7)}` : dia);

export function intervalo(c: Pick<CabecalhoFichas, 'desde' | 'ate'>): string {
  if (!c.desde) return '';
  return c.desde === c.ate ? diaCurto(c.desde) : `${diaCurto(c.desde)} a ${diaCurto(c.ate)}`;
}

const hora = (d: Date, tz: string) => d.toLocaleTimeString('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
export function fmtHora(iso: string, tz: 'sp' | 'lx' = 'sp'): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : hora(d, tz === 'lx' ? LX : SP);
}
/** 08/12 14:32, no horário de Brasília. */
export function fmtQuando(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || '—';
  return d.toLocaleString('pt-BR', { timeZone: SP, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '');
}

let nomes: Intl.DisplayNames | null = null;
export function nomePais(codigo: string | null): string {
  if (!codigo) return '—';
  try {
    nomes ??= new Intl.DisplayNames(['pt-BR'], { type: 'region' });
    return nomes.of(codigo.toUpperCase()) ?? codigo;
  } catch { return codigo; }
}

// ── nomes ───────────────────────────────────────────────────────────────────
/** O que cada etapa vende hoje (funil de 08/12/2026). O nome do produto vem do dado. */
export const ETAPA_DESC: Record<EtapaFichas, string> = {
  'Produto Front': 'Fichas, Básico ou Premium',
  'OB 1': 'Bump de Inglês',
  'OB 2': 'Bump de Revisões',
  'OB 3': 'Bump Conversas em Família',
  'OB 4': 'Bump Valores para Crescer',
  'US 1': 'Upsell de Leitura',
  'US Revisões': 'Revisões como upsell',
  DS: 'Downsell do Checklist',
  OF: 'Desafio 30 dias',
};
/** Etapas que o funil de hoje oferece. As outras só aparecem se venderem no período. */
export const ETAPAS_ATIVAS: EtapaFichas[] = ['Produto Front', 'OB 1', 'OB 2', 'OB 3', 'OB 4', 'US 1', 'DS'];

/** Os passos do funil com o nome do jeito que o dono fala. Chave nova cai no rótulo da api. */
export const PASSO_NOME: Record<string, string> = {
  visita: 'Visitaram a página',
  rolou_50: 'Rolaram até a metade',
  rolou_90: 'Rolaram até o fim',
  viu_planos: 'Viram os planos',
  clique_checkout: 'Clicaram no checkout',
  abandono_checkout: 'Saíram do checkout sem pagar',
  compra_front: 'Compraram',
};

export function nomePlano(p: string): string {
  if (p === 'basico') return 'Básico';
  if (p === 'premium') return 'Premium';
  if (p === 'premium_1190') return 'Premium do pop-up (11,90 €)';
  if (p === 'sem_plano') return 'Sem plano marcado';
  return p.replace(/_/g, ' ');
}
export function nomeDispositivo(d: string): string {
  const m: Record<string, string> = { mobile: 'Celular', celular: 'Celular', desktop: 'Computador', tablet: 'Tablet', desconhecido: 'Não informado' };
  return m[d.toLowerCase()] ?? d;
}
export const nomeCriativo = (sck: string) => (sck === '(sem origem)' ? 'Sem origem' : sck);

export const STATUS: Record<StatusItemFichas, { label: string; tom: 'bom' | 'atencao' | 'ruim' | 'neutro' }> = {
  aprovado: { label: 'Pago', tom: 'bom' },
  aguardando: { label: 'Aguardando', tom: 'atencao' },
  reembolso_pedido: { label: 'Pediu reembolso', tom: 'atencao' },
  reembolsado: { label: 'Reembolsado', tom: 'ruim' },
  cancelado: { label: 'Cancelado', tom: 'neutro' },
};

export const LINKS: { label: string; dica: string; href: string }[] = [
  { label: 'Página de venda', dica: 'fichas-na-mao.vercel.app', href: 'https://fichas-na-mao.vercel.app' },
  { label: 'Checkout Básico', dica: 'Hotmart', href: 'https://pay.hotmart.com/I108831583F?off=it0fgbau&checkoutMode=10' },
  { label: 'Checkout Premium', dica: 'Hotmart', href: 'https://pay.hotmart.com/F108831703N?off=yr6xpw5b&checkoutMode=10' },
  { label: 'Instagram', dica: '@fichasnamao', href: 'https://www.instagram.com/fichasnamao/' },
  { label: 'Página do Facebook', dica: 'Fichas na Mão', href: 'https://www.facebook.com/410350158819574' },
  { label: 'Hotmart', dica: 'Painel do produtor', href: 'https://app.hotmart.com' },
];
