import { supabase } from '../../utils/supabase';
import {
  ErroBanco, mensagemParaTela, variantesDaChave, type LinhaWa, type MensagemTela,
} from '../gerador/caixaWhatsapp';
import { PAGINA_LISTA, PAGINA_LISTA_MAX } from './tipos';

// Histórico de UMA conversa, lido de `wa_mensagens` por chave. NÃO copia nada para `caixa_*`.
// Paginação por id: `antes=<id>` devolve as mensagens mais antigas que ele. Só LEITURA.
// O chamador (rota) já provou que o usuário pode ver esta conversa.

const COLUNAS = 'id, telefone, is_group, from_me, from_api, chat_name, sender_name, tipo, texto, media_url, momment';

export function lerLimiteHistorico(v: unknown): number {
  const n = Number(Array.isArray(v) ? v[0] : v);
  if (!Number.isFinite(n) || n < 1) return PAGINA_LISTA;
  return Math.min(PAGINA_LISTA_MAX, Math.floor(n));
}

/** `antes`: id inteiro positivo; vazio = sem cursor (null); lixo = undefined (a rota responde 400). */
export function lerAntes(v: unknown): number | null | undefined {
  const s = String(Array.isArray(v) ? v[0] : v ?? '').trim();
  if (!s) return null;
  return /^\d{1,15}$/.test(s) ? Number(s) : undefined;
}

export async function lerHistorico(p: {
  instancia: string; chave: string; antes: number | null; limite: number;
}): Promise<{ mensagens: MensagemTela[]; tem_mais: boolean; proximo_antes: number | null }> {
  let alvos: string[];
  if (p.chave.startsWith('lid:')) {
    alvos = [p.chave.slice(4)];
  } else {
    const { data, error } = await supabase.from('wa_lid_telefone').select('lid').eq('chave', p.chave).limit(50);
    if (error) throw new ErroBanco(String(error.code ?? 'desconhecido'));
    const lids = ((data ?? []) as Array<{ lid: string }>).map((r) => String(r.lid ?? '').replace(/\D/g, '')).filter(Boolean);
    alvos = [...variantesDaChave(p.chave), ...lids];
  }
  let q = supabase.from('wa_mensagens').select(COLUNAS)
    .eq('instancia', p.instancia).eq('is_group', false).in('telefone', alvos);
  if (p.antes !== null) q = q.lt('id', p.antes);
  const { data, error } = await q.order('id', { ascending: false }).limit(p.limite + 1);
  if (error) throw new ErroBanco(String(error.code ?? 'desconhecido'));
  const todas = (data ?? []) as LinhaWa[];
  const temMais = todas.length > p.limite;
  const pagina = todas.slice(0, p.limite);
  const ordenadas = [...pagina].sort((a, b) => a.id - b.id);
  return {
    mensagens: ordenadas.map(mensagemParaTela),
    tem_mais: temMais,
    proximo_antes: temMais && ordenadas.length ? ordenadas[0].id : null,
  };
}
