import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// O que a linha do upsell anual NÃO pode causar em quem só lê `sales`: Purchase derrubado, aviso repetido, cliente contado a mais.

vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('../utils/supabaseGerador', async () => ({ supabaseGerador: (await import('./_bancoFalso')).supabase }));
vi.mock('../utils/metaPixel', () => ({ sendMetaEvent: vi.fn(async () => ({ ok: true, status: 200 })) }));
vi.mock('../services/agents/zapiClient', () => ({ sendWhatsApp: vi.fn(async () => ({ sent: true })) }));
vi.mock('../services/metaAdsFullService', () => ({
  fetchMetaEntities: vi.fn(async () => []), fetchStatuses: vi.fn(async () => ({})), gerarOrdens: vi.fn(() => []), fetchBudgets: vi.fn(async () => new Map()),
}));
vi.mock('../services/metaSignalsService', () => ({ computeAllSignals: vi.fn(async () => new Map()) }));

import { banco } from './_bancoFalso';
import { sendPurchaseForSale } from '../services/salesLedger';
import { rodarAvisosProspeccao } from '../services/io/prospeccaoAviso';
import { sendWhatsApp } from '../services/agents/zapiClient';
import { sendMetaEvent } from '../utils/metaPixel';
import { getMetaAds } from '../controllers/metaAdsController';
import { urlDepoisDoCheckout } from '../services/upsellAnualRegras';

const haMinutos = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const venda = (id: string, o: Record<string, unknown> = {}) => ({
  id, checkout_session_id: id, email: 'c@x.com', nome: 'Cliente', plano: 'ilimitado', produto: 'VIP', valor: 67, utm_source: 'prospeccao', utm_medium: 'paid',
  utm_content: null, meta_skip_motivo: null, card_passed_at: haMinutos(1), created_at: haMinutos(1), ...o,
});
const upsell = (o: Record<string, unknown> = {}) => venda('in_upsell', {
  produto: 'VIP ANUAL (upsell)', valor: 520, meta_skip_motivo: 'upsell', meta_response_ok: true, card_passed_at: haMinutos(10), created_at: haMinutos(10), ...o,
});

beforeEach(() => {
  banco.reset();
  banco.projeta = true; // como o PostgREST: coluna que o select não pediu não vem
  vi.clearAllMocks();
  process.env.META_SYSTEM_USER_TOKEN = 'ensaio';
});
afterEach(() => { delete process.env.META_SYSTEM_USER_TOKEN; });

describe('Purchase de uma compra normal', () => {
  const motivo = () => banco.linhas('sales').find((v) => v.id === 'cs_1')!.meta_skip_motivo;
  it('linha de upsell há 10 minutos: não é duplicada, o Purchase sai', async () => {
    banco.poe('sales', upsell(), venda('cs_1'));
    await sendPurchaseForSale('cs_1');
    expect(sendMetaEvent).toHaveBeenCalledTimes(1);
    expect(motivo()).toBeNull();
  });
  it('controle: compra de verdade há 10 minutos continua barrando', async () => {
    banco.poe('sales', upsell({ meta_skip_motivo: null }), venda('cs_1'));
    await sendPurchaseForSale('cs_1');
    expect(sendMetaEvent).not.toHaveBeenCalled();
    expect(motivo()).toBe('duplicada');
  });
});

describe('aviso de venda pela prospecção', () => {
  it('a venda normal avisa, a linha do upsell com a mesma UTM não', async () => {
    banco.poe('sales', venda('cs_1'), upsell());
    await expect(rodarAvisosProspeccao()).resolves.toMatchObject({ vendas: 1 });
    const textos = vi.mocked(sendWhatsApp).mock.calls.map((c) => String(c[1]));
    expect(textos).toHaveLength(1);
    expect(textos[0]).toContain('R$ 67.00');
  });
});

describe('painel de anúncios', () => {
  async function painel() {
    let corpo: any = null;
    await getMetaAds({ query: {} } as never, { json: (b: unknown) => { corpo = b; }, status: () => ({ json: (b: unknown) => { corpo = b; } }) } as never);
    return corpo;
  }
  it('o upsell soma na receita e não conta como venda nem cliente novo', async () => {
    const agora = new Date().toISOString();
    banco.poe('sales', venda('cs_1', { card_passed_at: agora }), upsell({ card_passed_at: agora }));
    const p = await painel();
    expect(p.faturamento.vendas).toBe(1);
    expect(p.faturamento.solardoc).toMatchObject({ hoje: 1, receitaHoje: 587, acumulado: 587 });
    expect(p.mapaOrigem.totalVendas).toBe(1);
    expect(p.mapaOrigem.buckets).toEqual([expect.objectContaining({ vendas: 1, receita: 587 })]);
  });
});

describe('para onde a Stripe devolve quem pagou', () => {
  it('mensal passa pela oferta; anual vai direto para o sistema', () => {
    expect(urlDepoisDoCheckout('https://solardoc.app', 'ilimitado', false)).toBe('https://solardoc.app/oferta-anual?plan=ilimitado');
    expect(urlDepoisDoCheckout('https://solardoc.app', 'pro', false)).toBe('https://solardoc.app/oferta-anual?plan=pro');
    expect(urlDepoisDoCheckout('https://solardoc.app', 'ilimitado', true)).toBe('https://solardoc.app/documentos?welcome=1&plan=ilimitado');
  });
});
