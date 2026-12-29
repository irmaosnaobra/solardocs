import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

// /auth/me: o sinal que tira o comprador de curso da parede de documentos.
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('stripe', () => ({ default: class { } }));
vi.mock('../utils/mailer', () => ({}));
vi.mock('../utils/metaPixel', () => ({ sendMetaEvent: vi.fn() }));
vi.mock('../services/agents/whatsapp/whatsappAgentService', () => ({ sendWelcomeWhatsApp: vi.fn(), sendPurchaseWhatsApp: vi.fn() }));
// Passa pela função de verdade; um caso faz ela rejeitar.
vi.mock('../services/produtos/limpapro', async (original) => {
  const real = await original<typeof import('../services/produtos/limpapro')>();
  return { ...real, temCompraLimpapro: vi.fn(real.temCompraLimpapro) };
});

import { banco } from './_bancoFalso';
import { temCompraLimpapro } from '../services/produtos/limpapro';
import { getMe } from '../controllers/authController';

const conta = (extra: Record<string, unknown> = {}) => ({
  id: 'u1', email: 'ana@exemplo.com', nome: 'Ana', plano: 'free', limite_documentos: 0, documentos_usados: 0, whatsapp: null, origem_aquisicao: null, ...extra,
});
const pedido = (extra: Record<string, unknown> = {}) => ({
  order_id: 'o1', itens: ['kit'], status: 'paid', valor: 27, criado_em: '2026-10-01', trial_vip_ate: null, user_id: 'u1', email: 'ana@exemplo.com', ...extra,
});
async function me(): Promise<Record<string, unknown>> {
  let corpo: { user: Record<string, unknown> } | undefined;
  const res = { status() { return this; }, json(c: { user: Record<string, unknown> }) { corpo = c; return this; } };
  await getMe({ userId: 'u1' } as unknown as Request, res as unknown as Response);
  return corpo!.user;
}

beforeEach(() => {
  banco.reset();
  banco.projeta = true; // coluna que o select não pediu não vem
});

describe('GET /auth/me: tem_curso', () => {
  it('free com limite 0 e Kit pago: verdadeiro', async () => {
    banco.poe('users', conta());
    banco.poe('kit_pedidos', pedido());
    expect((await me()).tem_curso).toBe(true);
  });

  it('free com limite 0 e LimpaPro: verdadeiro', async () => {
    banco.poe('users', conta());
    banco.poe('limpapro_membros', { email: 'ana@exemplo.com', ativo: true, telefone: null });
    expect((await me()).tem_curso).toBe(true);
  });

  it('free com limite 0 sem compra: falso, e a origem vem na resposta', async () => {
    banco.poe('users', conta({ origem_aquisicao: 'nexus' }));
    const u = await me();
    expect(u.tem_curso).toBe(false);
    expect(u.origem_aquisicao).toBe('nexus');
  });

  it('quem não cairia na parede não gera leitura do LimpaPro', async () => {
    banco.poe('users', conta({ plano: 'ilimitado', limite_documentos: 999999 }));
    banco.poe('limpapro_membros', { email: 'ana@exemplo.com', ativo: true, telefone: null });
    expect((await me()).tem_curso).toBe(false);
  });
});

describe('GET /auth/me: tem_curso, o que não isenta', () => {
  it('erro na leitura do LimpaPro vira falso e não derruba a resposta', async () => {
    banco.poe('users', conta());
    vi.mocked(temCompraLimpapro).mockRejectedValueOnce(new Error('banco fora'));
    const u = await me();
    expect(u.tem_curso).toBe(false);
  });

  it('pedido não pago não isenta', async () => {
    banco.poe('users', conta());
    banco.poe('kit_pedidos', pedido({ status: 'waiting_payment' }));
    expect((await me()).tem_curso).toBe(false);
  });

  it('concessão de valor 0 (curso junto da assinatura) não isenta', async () => {
    banco.poe('users', conta());
    banco.poe('kit_pedidos', pedido({ valor: 0 }));
    expect((await me()).tem_curso).toBe(false);
  });

  it('LimpaPro pelo telefone: o número real casa; vazio ou nulo não casa', async () => {
    banco.poe('limpapro_membros', { email: 'outro@exemplo.com', ativo: true, telefone: '5534997315284' });
    banco.poe('limpapro_membros', { email: 'semfone@exemplo.com', ativo: true, telefone: '' });
    banco.poe('limpapro_membros', { email: 'nulo@exemplo.com', ativo: true, telefone: null });
    for (const [whatsapp, esperado] of [['34997315284', true], ['', false], [null, false]] as const) {
      banco.tabelas.users = [conta({ whatsapp })];
      expect((await me()).tem_curso, String(whatsapp)).toBe(esperado);
    }
  });
});
