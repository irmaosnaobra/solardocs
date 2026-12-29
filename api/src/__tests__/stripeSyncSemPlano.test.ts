import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// O sync de hora em hora não devolve documento grátis à conta que nasceu sem pagamento (free com limite 0). As outras seguem como antes.

vi.mock('stripe', () => {
  class FakeStripe {
    subscriptions = { list: async () => ({ data: [], has_more: false }) };
    invoices = { list: async () => ({ data: [] }) };
    prices = { list: async () => ({ data: [] }) };
  }
  return { default: FakeStripe, Stripe: FakeStripe };
});
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('../services/dunningService', () => ({ sendDunningDay0: vi.fn(), sendDunningRecovered: vi.fn() }));
vi.mock('../services/vendaAviso', () => ({ avisarVendaAoDono: vi.fn() }));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn() }));
vi.mock('../utils/mailer', () => ({ sendOpsAlert: vi.fn(), sendCheckoutCompletionEmail: vi.fn() }));

import { banco } from './_bancoFalso';
import { syncStripePlans } from '../services/stripeSyncService';

const semAssinatura = (plano: string, limite_documentos: number) => ({
  id: 'u1', email: 'a@x.com', plano, limite_documentos, documentos_usados: 0, billing_status: null, past_due_since: null,
  trial_expires_at: null, is_admin: false, pack_trial_until: null, plano_expira_em: null,
});

async function sincroniza(plano: string, limite: number): Promise<{ plano: unknown; limite_documentos: unknown }> {
  banco.poe('users', semAssinatura(plano, limite));
  await syncStripePlans();
  const u = banco.linhas('users')[0];
  return { plano: u.plano, limite_documentos: u.limite_documentos };
}

beforeEach(() => {
  process.env.STRIPE_PRICE_VIP_ANUAL = 'price_anual_teste';
  banco.reset();
  banco.projeta = true; // como o PostgREST: coluna que o select não pediu não vem
});
afterEach(() => { delete process.env.STRIPE_PRICE_VIP_ANUAL; });

describe('syncStripePlans e a conta sem assinatura na Stripe', () => {
  it('free com limite 0 continua em 0', async () => {
    expect(await sincroniza('free', 0)).toEqual({ plano: 'free', limite_documentos: 0 });
  });

  it('free com limite 10 continua em 10', async () => {
    expect(await sincroniza('free', 10)).toEqual({ plano: 'free', limite_documentos: 10 });
  });

  it('quem tinha plano pago e perdeu a assinatura vai para free com 10', async () => {
    expect(await sincroniza('ilimitado', 999999)).toEqual({ plano: 'free', limite_documentos: 10 });
  });
});
