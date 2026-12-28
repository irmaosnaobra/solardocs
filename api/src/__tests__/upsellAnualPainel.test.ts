import { describe, it, expect, vi } from 'vitest';

// "Vendas por origem" do /admin/billing: a linha do upsell anual não é uma venda nova.

vi.mock('stripe', () => ({
  default: class {
    invoices = { list: async () => ({ data: [], has_more: false }) };
    subscriptions = { list: async () => ({ data: [], has_more: false }) };
  },
}));
vi.mock('../services/precoAnual', () => ({ resolverPrecoAnual: vi.fn(async () => '') }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('../utils/supabaseGerador', async () => ({ supabaseGerador: (await import('./_bancoFalso')).supabase }));

import { banco } from './_bancoFalso';
import { obterBilling } from '../controllers/adminController';

describe('vendas por origem', () => {
  it('conta a venda normal (com o motivo nulo ou duplicada) e não conta o upsell', async () => {
    const venda = (o: Record<string, unknown>) => ({ origem: 'anuncio', card_passed_at: new Date().toISOString(), meta_skip_motivo: null, meta_response_ok: true, ...o });
    banco.poe('sales', venda({}), venda({ meta_skip_motivo: 'duplicada' }), venda({ meta_skip_motivo: 'upsell' }));
    const { payload } = await obterBilling({ forcar: true });
    expect(payload.vendas_por_origem).toEqual({ anuncio: 2, followup: 0, direto: 0, sem_classificacao: 0, no_meta: 1 });
  });
});
