// ─────────────────────────────────────────────────────────────────────────────
// A MESMA VENDA PELAS DUAS PORTAS (14/12/2026). A fonte A (propostas vendidas) e a B (cards `fechou`) podem ser a mesma venda com nome e
// cidade escritos diferente; a reserva por cliente (nome + cidade) não pega isso. A identidade canônica é o CARD, pela ligação card → proposta
// que o código já tem: `venda_solar:<card>` no `system_state` do banco principal (vendaSolarHub.ts, `lerTodasLigacoes`; assinada com HMAC, a que
// não confere é ignorada). `Ligacao.proposta` é o `propostas.codigo`.
//
//  - item A ligado ao card X é a MESMA venda que `a:X`;
//  - item B cujo card está ligado a uma proposta vendida lida nesta mesma rodada some da lista: vale um item só (a A, rica);
//  - a A herda o estado terminal de `a:X` (silencioso), assume `a:X` aguardando/pendente (envia a mensagem rica) ou, sem `a:X`, envia e grava `a:X`.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { lerTodasLigacoes } from './vendaSolarHub';
import { gravarEstado, tomar, iso, type LinhaClaim } from './orcamentoGrupoClaim';
import type { VendaItem } from './vendaAvisoTexto';

/** Estados que encerram a venda: ninguém mais envia. */
export const TERMINAIS = new Set(['enviado', 'falhou', 'duplicado_cliente', 'previo', 'expirado']);
export const ehTerminal = (c: LinhaClaim | undefined): boolean => TERMINAIS.has(String(c?.value?.estado ?? ''));

/** card → código da proposta ligada. null = a leitura falhou (a rodada inteira pula). Nunca lança. */
export async function lerCardsLigados(): Promise<Map<number, string> | null> {
  try {
    const mapa = new Map<number, string>();
    for (const [card, lig] of await lerTodasLigacoes()) {
      const codigo = String(lig.proposta ?? '').trim();
      if (codigo) mapa.set(card, codigo);
    }
    return mapa;
  } catch (e) {
    logger.warn('venda-aviso', 'ler as ligações card→proposta falhou: varredura pulada', { erro: String((e as { message?: unknown })?.message ?? e) });
    return null;
  }
}

/**
 * Junta as duas portas: marca o `card` nos itens A ligados (com o consultor do card quando a A não tem) e tira da lista os itens B que são a
 * mesma venda de uma A lida agora. Devolve A (na ordem) e depois B.
 */
export function unificarPortas(a: VendaItem[], b: VendaItem[], cardProposta: Map<number, string>): VendaItem[] {
  const propostaDoCard = new Map<string, number>();
  for (const [card, codigo] of cardProposta) if (!propostaDoCard.has(codigo)) propostaDoCard.set(codigo, card);
  const cards = new Map(b.map(v => [Number(v.id.slice(2)), v]));
  const codigosA = new Set(a.map(v => v.codigo));
  const novosA = a.map((v): VendaItem => {
    const card = propostaDoCard.get(v.codigo);
    if (card === undefined) return v;
    return { ...v, card, consultor: v.consultor || cards.get(card)?.consultor || '' };
  });
  const restoB = b.filter(v => {
    const codigo = cardProposta.get(Number(v.id.slice(2)));
    return !(codigo && codigosA.has(codigo));
  });
  return [...novosA, ...restoB];
}

export const chaveDoCard = (card: number): string => `venda_aviso:a:${card}`;

/** A venda herda o estado terminal do card: `previo` fica `previo`; o resto vira `duplicado_cliente` (silencioso, sem envio). true = este processo gravou. */
export async function herdar(chave: string, estadoDoCard: string, tipo: VendaItem['tipo'], claim: LinhaClaim | undefined): Promise<boolean> {
  const t = await tomar(chave, tipo, claim);
  if (!t.ok) return false;
  await gravarEstado(chave, estadoDoCard === 'previo' ? 'previo' : 'duplicado_cliente', tipo, t.tentativas);
  return true;
}

/**
 * A proposta ligada fechou em estado final: o card `a:X` fecha junto, SEM sobrescrever um terminal que já existe (`previo` fica `previo`; o resto
 * vira `duplicado_cliente`, silencioso: a mensagem já saiu, ou nunca sairá, pela proposta). Sem claim: insert (23505 = outro já tem). `aguardando` e
 * `pendente`: update condicional ao estado lido. `enviando`: só o `tomar` (carimbo do envio / claim abandonado há 10 min) resolve. Nunca lança.
 */
export async function fecharCard(chave: string, estadoDaProposta: string, tipo: VendaItem['tipo'], claim: LinhaClaim | undefined): Promise<void> {
  const final = estadoDaProposta === 'previo' ? 'previo' : 'duplicado_cliente';
  const estado = claim?.value?.estado;
  if (ehTerminal(claim)) return;
  const em = iso(Date.now());
  if (!claim) {
    const { error } = await supabase.from('system_state').insert({ key: chave, value: { tipo, estado: final, tentativas: 0, em }, updated_at: em });
    if (error && (error as { code?: string }).code !== '23505') logger.warn('venda-aviso', 'fechar o claim do card falhou', { erro: error.message });
    return;
  }
  if (estado === 'aguardando' || estado === 'pendente') {
    const { error } = await supabase.from('system_state').update({ value: { tipo, estado: final, tentativas: Number(claim.value?.tentativas) || 0, em }, updated_at: em })
      .eq('key', chave).eq('value->>estado', String(estado));
    if (error) logger.warn('venda-aviso', 'fechar o claim do card falhou', { erro: error.message });
    return;
  }
  if (estado === 'enviando') {
    const t = await tomar(chave, tipo, claim);                       // com carimbo do envio vira `enviado`; abandonado sem carimbo, volta a valer
    if (t.ok) await gravarEstado(chave, final, tipo, t.tentativas);
  }
}

/** O envio da A não saiu (ou cedeu a vez): o claim do card volta ao que era (aguardando/pendente com o `visto` original) ou some se a A o criou. */
export async function devolverCard(chave: string, antes: LinhaClaim | undefined, tipo: VendaItem['tipo']): Promise<void> {
  if (!antes) {
    const { error } = await supabase.from('system_state').delete().eq('key', chave).eq('value->>estado', 'enviando');
    if (error) logger.warn('venda-aviso', 'soltar o claim do card falhou', { erro: error.message });
    return;
  }
  const v = antes.value ?? {};
  await gravarEstado(chave, v.estado ?? 'pendente', tipo, Number(v.tentativas) || 0, v.visto ? { visto: v.visto } : {});
}
