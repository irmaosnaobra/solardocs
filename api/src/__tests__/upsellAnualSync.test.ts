import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// A sincronização diária não reescreve produto e valor das linhas de quem fez o upsell anual.

const s = vi.hoisted(() => ({ subs: [] as Array<Record<string, unknown>>, faturas: [] as Array<Record<string, unknown>>, listas: 0, listaFora: false }));

vi.mock('stripe', () => {
  class FakeStripe {
    subscriptions = { list: async () => ({ data: s.subs, has_more: false }) };
    invoices = { list: async (p: { subscription: string }) => {
      s.listas++;
      if (s.listaFora) throw new Error('stripe fora');
      return { data: s.faturas.filter((f) => f.subscription === p.subscription) };
    } };
  }
  return { default: FakeStripe, Stripe: FakeStripe };
});
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('../services/dunningService', () => ({ sendDunningDay0: vi.fn(async () => {}), sendDunningRecovered: vi.fn() }));
vi.mock('../services/vendaAviso', () => ({ avisarVendaAoDono: vi.fn(async () => 'enviado') }));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn(async () => true) }));
vi.mock('../utils/mailer', () => ({ sendOpsAlert: vi.fn(async () => {}), sendCheckoutCompletionEmail: vi.fn() }));

import { banco } from './_bancoFalso';
import { syncStripePlans } from '../services/stripeSyncService';
import { avisarVendaAoDono } from '../services/vendaAviso';

const VIP = 'price_1TUh2yCkkgzQ4IHeZqy52Zu2';
const ANUAL = 'price_anual_teste';
const sub = (email: string, price: string, centavos: number) => ({
  id: `sub_${email}`, status: 'active', customer: { id: `cus_${email}`, email },
  items: { data: [{ id: 'si', price: { id: price, unit_amount: centavos, lookup_key: null } }] },
});
const usuario = (id: string, email: string) => ({
  id, email, plano: 'ilimitado', limite_documentos: 999999, billing_status: 'active', past_due_since: null,
  trial_expires_at: null, is_admin: false, pack_trial_until: null, plano_expira_em: null,
});
const venda = (id: string, email: string, produto: string, valor: number) =>
  ({ id, checkout_session_id: id, email, produto, valor, status: 'trialing', updated_at: '2026-01-01T00:00:00.000Z' });
const linha = (id: string) => banco.linhas('sales').find((v) => v.id === id)!;
const logs = () => vi.mocked(console.error).mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  process.env.STRIPE_PRICE_VIP_ANUAL = ANUAL;
  banco.reset();
  vi.clearAllMocks();
  Object.assign(s, { faturas: [], listas: 0, listaFora: false });
  s.subs = [sub('a@x.com', ANUAL, 56_400), sub('b@x.com', VIP, 6_700)];
  banco.poe('users', usuario('u1', 'a@x.com'), usuario('u2', 'b@x.com'));
  banco.poe('sales', venda('mensal_a', 'a@x.com', 'VIP', 67), venda('promo_b', 'b@x.com', 'VIP PROMO', 49));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { delete process.env.STRIPE_PRICE_VIP_ANUAL; });

describe('sync diário e o upsell anual', () => {
  it('e-mail com upsell só recebe o status; sem upsell continua sendo carimbado', async () => {
    // Duas linhas de upsell, uma com o e-mail em maiúsculas.
    banco.poe('sales', venda('in_1', 'A@X.com', 'VIP ANUAL (upsell)', 520), venda('in_2', 'a@x.com', 'VIP ANUAL (upsell)', 500));
    await syncStripePlans();
    expect(linha('mensal_a')).toMatchObject({ produto: 'VIP', valor: 67, status: 'active' });
    expect(linha('mensal_a').updated_at).not.toBe('2026-01-01T00:00:00.000Z');
    expect(linha('in_2')).toMatchObject({ produto: 'VIP ANUAL (upsell)', valor: 500, status: 'active' });
    expect(linha('promo_b')).toMatchObject({ produto: 'VIP', valor: 67, status: 'active' });
  });

  it('nenhuma linha de upsell no banco: tudo como antes', async () => {
    await syncStripePlans();
    expect(linha('mensal_a')).toMatchObject({ produto: 'VIP ANUAL', valor: 564 });
    expect(linha('promo_b')).toMatchObject({ produto: 'VIP', valor: 67 });
  });

  it('consulta da lista falha: a rodada inteira grava só o status, com a etiqueta no log', async () => {
    // A 1ª leitura de `sales` é a ponte e-mail/assinatura; a 2ª é a lista de upsell.
    banco.falhas['sales.select'] = { erro: { message: 'fora' }, uma: true, pular: 1 };
    await syncStripePlans();
    expect(linha('mensal_a')).toMatchObject({ produto: 'VIP', valor: 67, status: 'active' });
    expect(linha('promo_b')).toMatchObject({ produto: 'VIP PROMO', valor: 49, status: 'active' });
    expect(logs().some((l) => l.includes('[upsell-anual] sync sem lista de upsell'))).toBe(true);
  });

  describe('troca cobrada que não chegou ao ledger', () => {
    const INICIO = 1_798_000_000;
    const ANO = 365 * 86_400;
    const fatura = (id: string, o: Record<string, unknown> = {}) => ({
      id, subscription: 'sub_a@x.com', status: 'paid', billing_reason: 'subscription_update', amount_paid: 52_000, status_transitions: { paid_at: INICIO },
      lines: { data: [{ amount: 56_400, period: { start: INICIO, end: INICIO + ANO } }] }, ...o,
    });
    const upsells = () => banco.linhas('sales').filter((v) => v.meta_skip_motivo === 'upsell');
    beforeEach(() => {
      s.subs[0]!.metadata = { userId: 'u1', upsell_anual_tentativa: 't' };
      s.faturas = [
        fatura('in_zero', { amount_paid: 0 }), fatura('in_troca'),
        fatura('in_adicional', { amount_paid: 1_900, lines: { data: [{ amount: 1_900, period: { start: INICIO, end: INICIO + 86_400 } }] } }),
        fatura('in_mensal', { billing_reason: 'subscription_create', amount_paid: 6_700 }),
      ];
    });

    it('a rodada registra uma vez, avisa uma vez e não carimba a mensal; quem não tem a marca não gasta consulta', async () => {
      await syncStripePlans();
      expect(upsells()).toHaveLength(1);
      expect(upsells()[0]).toMatchObject({ checkout_session_id: 'in_troca', produto: 'VIP ANUAL (upsell)', valor: 520, email: 'a@x.com' });
      expect(linha('mensal_a')).toMatchObject({ produto: 'VIP', valor: 67, status: 'active' });
      expect(linha('promo_b')).toMatchObject({ produto: 'VIP', valor: 67 });
      expect(s.listas).toBe(1);
      await syncStripePlans();
      expect(upsells()).toHaveLength(1);
      expect(avisarVendaAoDono).toHaveBeenCalledTimes(1);
    });

    it('sem conseguir listar as faturas: a rodada segue e a mensal não é carimbada', async () => {
      s.listaFora = true;
      await expect(syncStripePlans()).resolves.toMatchObject({ scanned: 2 });
      expect(upsells()).toHaveLength(0);
      expect(linha('mensal_a')).toMatchObject({ produto: 'VIP', valor: 67, status: 'active' });
      expect(linha('promo_b')).toMatchObject({ produto: 'VIP', valor: 67 });
    });
  });
});
