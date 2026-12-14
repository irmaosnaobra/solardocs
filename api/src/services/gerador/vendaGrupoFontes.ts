// ─────────────────────────────────────────────────────────────────────────────
// FONTES DO AVISO DE VENDA (14/12/2026): leitura (só GET) e normalização para `VendaItem`. Sem envio, sem claim.
//
//  A) `propostas` com vendido=true (banco do Gerador). Pega o clique do modal "Confirmar venda" e o espelho que o servidor grava em
//     geradorJornadaSolar.ts. Chave do claim `p:<codigo>`. Tipo, valor do orçamento e kWp são os MESMOS do aviso de orçamento.
//  B) `agendamentos` com status='fechou' (banco do Gerador). Pega a venda fechada pelo card do CRM e da Agenda (o eletroposto escreve
//     direto aqui, sem passar por `propostas`). Chave do claim `a:<id>`. Não há código nem data do fechamento.
//     - VALOR e tipo eletroposto: o `pos_venda:<id>` (valor em REAIS, modelo, vendido_em, por) mora no `system_state` do banco PRINCIPAL
//       (o `supabase`, o mesmo do claim; ver gerador.ts /pos-venda e fichaEletropostoBanco.ts). Existe `pos_venda` ⇒ eletroposto.
//     - TIPO: a regra que o código inteiro usa (dashboardPuro.familiaDe, vendaSolarHub.ehCardSolarVendido): `created_by` com a palavra
//       "eletroposto" ⇒ eletroposto; `created_by` preenchido sem ela ⇒ solar. `created_by` vazio ⇒ tipo DESCONHECIDO (título neutro):
//       a regra do código chama vazio de solar, mas aqui prefere-se não afirmar o que não dá para provar.
//     - ESPERA (vendaGrupo.ts): o card vira `fechou` ANTES de o dono gravar o `pos_venda`; por isso `posVenda` vai no item e o varredor só
//       avisa a B sem pos_venda depois de 10 min do 1º visto.
//     - consultor = vendedor_nome do card; cliente = cliente_nome; cidade = cidade.
//
// A fonte A é lida por vendido_em desc, created_at desc (a venda recente nunca cai fora das 200 por ser de uma proposta velha).
// Cada fonte vem em ordem CRESCENTE (a mais antiga primeiro), lida em até 200 linhas das mais novas.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { ehOrigemEletroposto } from '../agenda/origemEtiqueta';
import { POS_VENDA_PREFIX } from '../agenda/posVendaEletroposto';
import { numeroDe, tipoDoOrcamento, valorDoOrcamento } from './orcamentoAvisoTexto';
import type { VendaItem, TipoVenda } from './vendaAvisoTexto';

export const LIMITE_FONTE = 200;
const POR_CONSULTA = 100;

const texto = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const t = String(v).replace(/\s+/g, ' ').trim();
  return /^(undefined|null|nan)$/i.test(t) ? '' : t;
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});

export type LeituraFonte = { ok: true; itens: VendaItem[] } | { ok: false };

interface LinhaProposta {
  codigo?: string | null; tipo?: string | null; cliente_nome?: string | null; cliente_cidade?: string | null; consultor_nome?: string | null;
  vendido_por?: string | null; kwp?: number | string | null; valor_vendido?: number | string | null; forma_pagamento?: string | null; dados?: unknown;
}

/** A) Propostas vendidas. */
export function itemDaProposta(l: LinhaProposta): VendaItem | null {
  const codigo = texto(l.codigo);
  if (!codigo) return null;
  const tipo = tipoDoOrcamento(l);
  const vendido = numeroDe(l.valor_vendido);
  return {
    id: `p:${codigo}`, fonte: 'proposta', tipo, codigo,
    consultor: texto(l.vendido_por) || texto(l.consultor_nome),
    cliente: texto(l.cliente_nome), cidade: texto(l.cliente_cidade),
    valor: vendido !== null && vendido > 0 ? vendido : valorDoOrcamento(l, tipo),
    kwp: l.kwp ?? (obj(obj(l.dados).item).kwp as number | string | null | undefined) ?? null,
    pagamento: texto(l.forma_pagamento),
  };
}

export async function lerVendasPropostas(): Promise<LeituraFonte> {
  const { data, error } = await supabaseGerador.from('propostas')
    .select('codigo, tipo, cliente_nome, cliente_cidade, consultor_nome, vendido_por, kwp, valor_vendido, forma_pagamento, dados, created_at')
    .eq('vendido', true).order('vendido_em', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(LIMITE_FONTE);
  if (error) { logger.error('venda-aviso', 'ler propostas vendidas falhou', { erro: error.message }); return { ok: false }; }
  const itens = ((data ?? []) as LinhaProposta[]).map(itemDaProposta).filter((x): x is VendaItem => !!x).reverse();
  return { ok: true, itens };
}

interface LinhaCard { id?: number | null; cliente_nome?: string | null; cidade?: string | null; vendedor_nome?: string | null; created_by?: string | null }
interface PosVendaLida { valor?: unknown; modelo?: unknown }

/** O tipo pelo card, sem pos_venda: ver o topo do arquivo. */
export function tipoDoCard(createdBy: unknown, temPosVenda: boolean): TipoVenda {
  if (temPosVenda || ehOrigemEletroposto(createdBy)) return 'eletroposto';
  return texto(createdBy) ? 'solar' : null;
}

/** `pos_venda:<id>` dos cards, em blocos (a URL do PostgREST tem limite). null = a leitura falhou. */
async function lerPosVendas(ids: number[]): Promise<Map<number, PosVendaLida> | null> {
  const mapa = new Map<number, PosVendaLida>();
  for (let i = 0; i < ids.length; i += POR_CONSULTA) {
    const chaves = ids.slice(i, i + POR_CONSULTA).map(id => `${POS_VENDA_PREFIX}${id}`);
    const { data, error } = await supabase.from('system_state').select('key, value').in('key', chaves);
    if (error) { logger.warn('venda-aviso', 'ler o pos_venda falhou', { erro: error.message }); return null; }
    for (const r of (data ?? []) as Array<{ key: string; value?: unknown }>) {
      const id = Number(String(r.key).slice(POS_VENDA_PREFIX.length));
      if (Number.isInteger(id)) mapa.set(id, obj(r.value));
    }
  }
  return mapa;
}

/** B) Cards fechados da agenda. */
export async function lerVendasAgendamentos(): Promise<LeituraFonte> {
  const { data, error } = await supabaseGerador.from('agendamentos')
    .select('id, cliente_nome, cidade, vendedor_nome, cliente_telefone, created_at, created_by, src, origem, perfil_slug')
    .eq('status', 'fechou').order('id', { ascending: false }).limit(LIMITE_FONTE);
  if (error) { logger.error('venda-aviso', 'ler agendamentos fechados falhou', { erro: error.message }); return { ok: false }; }
  const cards = ((data ?? []) as LinhaCard[]).filter(c => Number.isInteger(c.id) && (c.id as number) > 0).reverse();
  // Sem o pos_venda a leitura inteira falha: avisar sem ele classificaria o eletroposto como desconhecido e perderia o valor.
  const pos = await lerPosVendas(cards.map(c => c.id as number));
  if (!pos) return { ok: false };
  const itens = cards.map((c): VendaItem => {
    const pv = pos.get(c.id as number);
    const valor = numeroDe(pv?.valor);
    return {
      id: `a:${c.id}`, fonte: 'agendamento', tipo: tipoDoCard(c.created_by, !!pv), codigo: '',
      consultor: texto(c.vendedor_nome), cliente: texto(c.cliente_nome), cidade: texto(c.cidade),
      valor: valor !== null && valor > 0 ? valor : null, kwp: null, pagamento: '', posVenda: !!pv,
    };
  });
  return { ok: true, itens };
}
