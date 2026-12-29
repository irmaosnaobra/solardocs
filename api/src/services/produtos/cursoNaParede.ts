import { supabase } from '../../utils/supabase';
import { temCompraLimpapro } from './limpapro';

/**
 * Sinal `tem_curso` do /auth/me: comprou curso (Kit, Fecha Vendas ou LimpaPro), então não pode cair na parede
 * de documentos da conta que nasceu com limite 0.
 *
 * No `kit_pedidos` só vale pedido PAGO com valor > 0: a concessão de curso junto de assinatura
 * (concederCursoPorAssinatura) grava uma linha `paid` de valor 0, que não é compra.
 *
 * Só consulta na conta free com limite 0: as outras não ganham nenhuma leitura. Nunca lança: o /auth/me monta
 * o painel inteiro.
 */
export async function cursoNaParede(u: {
  id: string;
  plano?: string | null;
  limite_documentos?: number | null;
  email?: string | null;
  whatsapp?: string | null;
}): Promise<boolean> {
  if (u.plano !== 'free' || u.limite_documentos !== 0) return false;
  const [kit, limpapro] = await Promise.all([
    pedidoDeCursoPago(u.id, u.email).catch(() => false),
    temCompraLimpapro({ email: u.email, whatsapp: u.whatsapp }).catch(() => false),
  ]);
  return kit || limpapro;
}

// Duas buscas em vez de `.or()`, como em ./kitPedidos: e-mail com '+' quebra dentro do filtro do PostgREST. O valor
// é conferido aqui e não no banco.
async function pedidoDeCursoPago(userId: string, email: string | null | undefined): Promise<boolean> {
  const emailLc = String(email ?? '').toLowerCase().trim();
  const buscas = [supabase.from('kit_pedidos').select('valor').eq('user_id', userId).eq('status', 'paid')];
  if (emailLc) buscas.push(supabase.from('kit_pedidos').select('valor').eq('email', emailLc).eq('status', 'paid'));
  const respostas = await Promise.all(buscas);
  return respostas.some((r) => ((r.data ?? []) as Array<{ valor: number | string | null }>).some((p) => Number(p.valor) > 0));
}
