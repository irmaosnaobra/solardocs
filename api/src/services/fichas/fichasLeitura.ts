// ───────────────────────────────────────────────────────────────────────────
// LEITURA DO FICHAS NA MÃO NO BANCO (08/12/2026): só lê, em páginas de 1000 (o PostgREST corta ali sem avisar).
// Tabelas do projeto Supabase solardoc-pro (o mesmo cliente `supabase` da API, chave de serviço: as duas têm RLS ligada e
// nenhuma política para anon). Nada de nome, e-mail ou telefone: a tabela não tem e o `bruto` só é lido nos caminhos de valor.
// ───────────────────────────────────────────────────────────────────────────
import { supabase } from '../../utils/supabase';

const PAGINA = 1000;
export const TETO_HOTMART = 50_000;
export const TETO_FUNIL = 200_000;

/** Um aviso da Hotmart (public.fichas_hotmart_eventos) com os valores tirados do `bruto`. Os campos do bruto vêm como texto. */
export interface EventoHotmart {
  id: number;
  recebido_em: string;
  evento_id: string | null;
  evento: string | null;
  produto: string | null;
  produto_id: string | null;
  moeda: string | null;
  pagamento: string | null;
  transacao: string | null;
  order_bump: boolean | null;
  transacao_pai: string | null;
  pais: string | null;
  comprador: string | null;
  /** data.purchase.full_price.value: o que o cliente pagou, com IVA. */
  eur: number | string | null;
  /** data.purchase.price.value: sem IVA. */
  eur_sem_iva: number | string | null;
  /** data.purchase.full_price.currency_value. */
  moeda_cheia: string | null;
  /** data.purchase.origin.sck (valores reais: v-f1, v-f7, '[removido]', nulo). */
  sck_origem: string | null;
  /** data.commissions: a do PRODUCER traz currency_conversion.converted_value (reais, líquido). */
  comissoes: unknown;
}

const COLUNAS_HOTMART = [
  'id', 'recebido_em', 'evento_id', 'evento', 'produto', 'produto_id', 'moeda', 'pagamento', 'transacao',
  'order_bump', 'transacao_pai', 'pais', 'comprador',
  'eur:bruto->data->purchase->full_price->>value',
  'eur_sem_iva:bruto->data->purchase->price->>value',
  'moeda_cheia:bruto->data->purchase->full_price->>currency_value',
  'sck_origem:bruto->data->purchase->origin->>sck',
  'comissoes:bruto->data->commissions',
].join(',');

type Pagina<T> = PromiseLike<{ data: T[] | null; error: unknown }>;

/** Lê página a página até acabar ou bater no teto. */
export async function lerEmPaginas<T>(consulta: (de: number, ate: number) => Pagina<T>, teto: number): Promise<{ linhas: T[]; truncado: boolean }> {
  const linhas: T[] = [];
  for (let de = 0; de < teto; de += PAGINA) {
    const { data, error } = await consulta(de, de + PAGINA - 1);
    if (error) throw error;
    linhas.push(...(data ?? []));
    if (!data || data.length < PAGINA) return { linhas, truncado: false };
  }
  return { linhas, truncado: true };
}

/** Avisos da Hotmart recebidos a partir de `inicioIso` (sem limite superior). O painel lê SEMPRE desde FICHAS_DESDE: o COMPLETE e o reembolso chegam dias depois da aprovação. */
export async function lerEventosHotmart(inicioIso: string): Promise<{ linhas: EventoHotmart[]; truncado: boolean }> {
  return lerEmPaginas<EventoHotmart>((de, ate) =>
    // O id desempata o recebido_em: sem isso a paginação pode repetir ou perder linha na fronteira.
    supabase.from('fichas_hotmart_eventos').select(COLUNAS_HOTMART)
      .gte('recebido_em', inicioIso)
      .order('recebido_em', { ascending: true }).order('id', { ascending: true })
      .range(de, ate) as unknown as Pagina<EventoHotmart>, TETO_HOTMART);
}

/** Um evento anônimo do site (public.fichas_funil_eventos), já com o instante em `quando` (ISO). */
export interface EventoFunil {
  visita: string | null;
  pagina: string;
  evento: string;
  plano: string | null;
  sck: string | null;
  dispositivo: string | null;
  cookies: string | null;
  quando: string;
}

/** Coluna de data de public.fichas_funil_eventos (colunas: id, criado_em, evento, pagina, plano, sck, utm_*, dispositivo, com_sessao, cookies, visita). */
const COLUNA_DATA = 'criado_em';
const COLUNAS_FUNIL = 'criado_em,visita,pagina,evento,plano,sck,dispositivo,cookies';
/** Páginas do funil de venda (site.js bloco 2b): termos e privacidade nem são lidas. */
const PAGINAS_LIDAS = ['front', 'upsell-2', 'downsell'];

/** Eventos do site com instante em [inicioIso, fimIso). */
export async function lerEventosFunil(inicioIso: string, fimIso: string): Promise<{ linhas: EventoFunil[]; truncado: boolean }> {
  const lidos = await lerEmPaginas<Record<string, unknown>>((de, ate) =>
    supabase.from('fichas_funil_eventos').select(COLUNAS_FUNIL).in('pagina', PAGINAS_LIDAS).gte(COLUNA_DATA, inicioIso).lt(COLUNA_DATA, fimIso)
      .order(COLUNA_DATA, { ascending: true }).order('id', { ascending: true })
      .range(de, ate) as unknown as Pagina<Record<string, unknown>>, TETO_FUNIL);
  const txt = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  return {
    truncado: lidos.truncado,
    // Linha sem data válida é ignorada (nunca dá RangeError).
    linhas: lidos.linhas.flatMap((l) => {
      const t = l[COLUNA_DATA] === null || l[COLUNA_DATA] === undefined ? NaN : Date.parse(String(l[COLUNA_DATA]));
      if (!Number.isFinite(t)) return [];
      return [{
        visita: txt(l.visita), pagina: String(l.pagina ?? ''), evento: String(l.evento ?? ''), plano: txt(l.plano), sck: txt(l.sck),
        dispositivo: txt(l.dispositivo), cookies: txt(l.cookies), quando: new Date(t).toISOString(),
      }];
    }),
  };
}
