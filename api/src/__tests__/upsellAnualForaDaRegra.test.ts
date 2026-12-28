import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Fatura paga da assinatura com upsell num formato que a regra da troca não reconhece: só um aviso no log, nada muda.

vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('../services/vendaAviso', () => ({ avisarVendaAoDono: vi.fn(async () => 'enviado') }));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn(async () => true) }));

import { foraDaRegraSuspeita } from '../services/upsellAnualRegras';
import { registrarUpsellDaFatura } from '../services/upsellAnualWebhook';
import { consertarRegistro } from '../services/upsellAnualRegistro';
import { banco } from './_bancoFalso';

const INICIO = 1_798_000_000;
const fatura = (billing_reason: string, dias: number, o: Record<string, unknown> = {}) => ({
  id: 'in_secreto', subscription: 'sub_secreto', customer_email: 'c@x.com', status: 'paid', billing_reason, amount_paid: 12_345,
  lines: { data: [{ amount: -100, period: { start: INICIO, end: INICIO + 86_400 } }, { amount: 12_445, period: { start: INICIO, end: INICIO + dias * 86_400 } }] },
  ...o,
});
const marcada = { id: 'sub_secreto', metadata: { userId: 'u1', upsell_anual_tentativa: 't' } };
const ESPERADO = '[upsell-anual] fatura paga fora da regra da troca billing_reason=subscription_update linhas=2 maior_periodo_dias=30';
const avisos = () => vi.mocked(console.warn).mock.calls.map((c) => c.join(' '));
const stripeCom = (sub: unknown, pagas: unknown[] = []) => ({
  subscriptions: { retrieve: vi.fn(async () => sub) }, invoices: { list: vi.fn(async () => ({ data: pagas })) },
});

beforeEach(() => { banco.reset(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe('foraDaRegraSuspeita', () => {
  it.each([
    ['renovação anual', fatura('subscription_cycle', 365)],
    ['compra nova', fatura('subscription_create', 30)],
    ['troca normal', fatura('subscription_update', 365)],
    ['fatura zerada', fatura('subscription_update', 30, { amount_paid: 0 })],
    ['fatura em aberto', fatura('subscription_update', 30, { status: 'open' })],
  ])('%s: não', (_n, f) => { expect(foraDaRegraSuspeita(f)).toBe(false); });

  it('troca paga com linha de 30 dias: sim', () => { expect(foraDaRegraSuspeita(fatura('subscription_update', 30))).toBe(true); });
});

describe('webhook', () => {
  it('assinatura com a marca: avisa sem id, e-mail nem valor, e não grava nada', async () => {
    await expect(registrarUpsellDaFatura(stripeCom(marcada), fatura('subscription_update', 30))).resolves.toBe(true);
    expect(avisos()).toEqual([ESPERADO]);
    expect(banco.escritas).toHaveLength(0);
  });

  it('leitura da assinatura falha: o webhook segue como antes, sem lançar e sem aviso', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const stripe = stripeCom(marcada);
    stripe.subscriptions.retrieve.mockRejectedValueOnce(new Error('stripe fora'));
    await expect(registrarUpsellDaFatura(stripe, fatura('subscription_update', 30))).resolves.toBe(true);
    expect(stripe.subscriptions.retrieve).toHaveBeenCalledTimes(1);
    expect(avisos()).toEqual([]);
    expect(banco.escritas).toHaveLength(0);
  });

  it('assinatura sem a marca: silêncio', async () => {
    await expect(registrarUpsellDaFatura(stripeCom({ id: 'sub_secreto', metadata: {} }), fatura('subscription_update', 30))).resolves.toBe(true);
    expect(avisos()).toEqual([]);
  });

  it.each(['subscription_cycle', 'subscription_create'])('%s: nem lê a assinatura', async (motivo) => {
    const stripe = stripeCom(marcada);
    await registrarUpsellDaFatura(stripe, fatura(motivo, 30));
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(avisos()).toEqual([]);
  });
});

describe('conserto do registro (sincronização e aceite)', () => {
  it('com a troca reconhecida, o adicional pago no meio do mês não gera aviso e o registro acontece', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    banco.poe('users', { id: 'u1', email: 'c@x.com' });
    const pagas = [fatura('subscription_update', 30, { id: 'in_adicional' }), fatura('subscription_update', 365, { id: 'in_troca' })];
    await expect(consertarRegistro(stripeCom(marcada, pagas), { ...marcada, status: 'canceled' })).resolves.toBe(123.45);
    expect(banco.linhas('sales').map((v) => v.checkout_session_id)).toEqual(['in_troca']);
    expect(avisos()).toEqual([]);
  });

  it('avisa só da fatura fora da regra', async () => {
    const pagas = [fatura('subscription_update', 30), fatura('subscription_cycle', 30), fatura('subscription_create', 30)];
    await expect(consertarRegistro(stripeCom(marcada, pagas), marcada)).resolves.toBeNull();
    expect(avisos()).toEqual([ESPERADO]);
  });
});
