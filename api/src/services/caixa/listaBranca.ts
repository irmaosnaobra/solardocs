import { supabaseGerador } from '../../utils/supabaseGerador';
import { chaveContato } from '../agents/whatsapp/silenciar';
import { ErroBanco, lerPaginado } from '../gerador/caixaWhatsapp';
import type { CardCaixa } from './conversaDaLinha';

// ─────────────────────────────────────────────────────────────────────────────
// LISTA BRANCA da caixa: só entra número que tem card em `agendamentos` (Gerador).
// Telefone → cards, pela mesma chave que o resto do sistema usa (`chaveContato`:
// DDD + 8 últimos dígitos). O `ilike` pelos 8 últimos dígitos é só um pré-filtro
// (o DDD e o número inteiro são conferidos em código), igual a `agentes5040/base.ts`.
// Só LEITURA.
// ─────────────────────────────────────────────────────────────────────────────

const COLUNAS_CARD = 'id, vendedor_nome, cliente_nome, cliente_telefone, status, created_at, created_by';
const CHAVES_POR_CONSULTA = 20;   // 20 filtros `ilike` por `or`: URL curta
const PAGINAS_MAX = 3;
const PAGINA_CARDS = 1000;

const codigoDe = (e: { code?: string } | null | undefined): string => String(e?.code ?? 'desconhecido');

type CardBruto = CardCaixa & { id: number };

/** Os cards (todos os produtos e status) das chaves de telefone. Chave sem card não aparece no mapa. */
export async function cardsDasChaves(chaves: readonly string[]): Promise<Map<string, CardCaixa[]>> {
  const porChave = new Map<string, CardCaixa[]>();
  const validas = [...new Set(chaves)].filter((c) => /^\d{10}$/.test(c));
  for (let i = 0; i < validas.length; i += CHAVES_POR_CONSULTA) {
    const lote = validas.slice(i, i + CHAVES_POR_CONSULTA);
    const filtro = lote.map((c) => `cliente_telefone.ilike.*${c.slice(-8)}`).join(',');
    const { linhas } = await lerPaginado<CardBruto>((de, ate) =>
      supabaseGerador.from('agendamentos').select(COLUNAS_CARD)
        .or(filtro).order('id', { ascending: true }).range(de, ate) as any, PAGINAS_MAX, PAGINA_CARDS);
    const quer = new Set(lote);
    for (const c of linhas) {
      const k = chaveContato(c.cliente_telefone);
      if (!k || !quer.has(k)) continue;
      const lista = porChave.get(k) ?? [];
      lista.push(c);
      porChave.set(k, lista);
    }
  }
  return porChave;
}

/** Ponto do cursor de cards: horário (como o banco devolveu, com os microssegundos) e id de desempate. */
export interface PontoCards { ate: string; id: number | null }

/**
 * Cards depois do ponto (`depois`) e até `fim` (inclusive), do mais velho ao mais novo, ordenados por
 * (created_at, id). O par é o que evita perder card de mesmo horário (carga em lote tem `now()` igual
 * para todas as linhas): `id null` = o horário inteiro já foi lido, só vale o que é estritamente mais novo.
 * A MESMA ordenação vale aqui e no avanço do cursor (reidratar.ts). `cheio` = bateu no limite.
 */
export async function cardsCriadosEntre(
  depois: PontoCards, fim: string, limite: number,
): Promise<{ cards: CardCaixa[]; cheio: boolean }> {
  const base = supabaseGerador.from('agendamentos').select(COLUNAS_CARD).lte('created_at', fim);
  const filtrado = depois.id === null
    ? base.gt('created_at', depois.ate)
    : base.or(`created_at.gt.${depois.ate},and(created_at.eq.${depois.ate},id.gt.${depois.id})`);
  const { data, error } = await filtrado
    .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(limite);
  if (error) throw new ErroBanco(codigoDe(error));
  const cards = (data ?? []) as unknown as CardCaixa[];
  return { cards, cheio: cards.length >= limite };
}
