import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Express } from 'express';

// O fim da venda mensal. Chave desligada: respostas iguais às de hoje, byte a byte. Aberta a todos: ninguém compra adicional
// novo, mas quem já paga vê e cancela.

const h = vi.hoisted(() => ({ sessoes: [] as any[], comprar: vi.fn(), cancelar: vi.fn() }));
vi.mock('stripe', () => {
  const vazio = (): any => new Proxy(function () { /* noop */ }, {
    get: (_t, k) => (k === 'then' ? undefined : vazio()), apply: () => Promise.resolve({ data: [], has_more: false, url: null }),
  });
  class Stripe {
    checkout = { sessions: { create: async (a: any) => { h.sessoes.push(a); return { url: 'https://stripe.test/s' }; } } };
    prices = { list: async (q: any) => ({ data: (q.lookup_keys ?? []).map((k: string) => ({ id: `price_${k}`, lookup_key: k, active: true, currency: 'brl', unit_amount: 1700, recurring: { interval: 'month', interval_count: 1 } })) }) };
    constructor() { return new Proxy(this, { get: (t: any, k) => (k in t ? t[k] : vazio()) }); }
  }
  return { default: Stripe };
});
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./helpers/dbFalso')).supabaseFalso }));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('../utils/metaPixel', () => ({ sendMetaEvent: vi.fn(async () => ({ ok: true, status: 200 })) }));
vi.mock('../middleware/auth', () => ({ authMiddleware: (req: any, _res: any, next: any) => { req.userId = String(req.headers['x-user'] || ''); next(); } }));
vi.mock('../services/produtos/adicionaisCartaoApp', async (original) => ({
  ...(await original<object>()), comprarAdicionalCartao: (...a: unknown[]) => h.comprar(...a), cancelarAdicionalCartao: (...a: unknown[]) => h.cancelar(...a),
}));

import { app, assinante, cliente, desligar, ligar, ligarMensais, mensal, zerar } from './_pacoteBase';
import { createCheckout, createPublicCheckout } from '../controllers/paymentsController';
import { ofertaPublica } from '../services/produtos/adicionais';

/** A resposta de produção antes do pacote existir, escrita à mão. */
const oferta = (ligado: boolean) => JSON.stringify({
  ligado,
  precos: { avulso: 17, pacoteCheckout: 30, pacoteApp: 40 },
  itens: [
    { id: 'offgrid', nome: 'Venda Off-Grid' }, { id: 'inventario', nome: 'Estoque em Dia' },
    { id: 'curso-fechamento', nome: 'Fecha Vendas' }, { id: 'curso-limpapro', nome: 'LimpaPro' },
  ],
});
const LISTA = 'dentro@x.com';
let a: Express;
const publica = async () => (await cliente(a, '').get('/adicionais/oferta')).text;
const comprar = (id: string, corpo: Record<string, unknown> = { item: 'offgrid', meio: 'cartao' }) => cliente(a, id).post('/adicional', corpo);

/** As linhas do checkout público do plano mensal com o bump marcado. */
async function checkout() {
  h.sessoes.length = 0;
  const res: any = { status: () => res, json: () => res };
  await createPublicCheckout({ body: { plan: 'vip', adicionais: ['offgrid'] }, ip: '203.0.113.9', headers: {} } as any, res);
  return h.sessoes[0];
}

beforeEach(async () => {
  zerar(); ligarMensais();
  h.comprar.mockReset().mockResolvedValue({ ok: true });
  h.cancelar.mockReset().mockResolvedValue(true);
  a = await app();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('chave desligada ou só com a lista: a resposta pública é a de hoje, byte a byte', () => {
  it.each([['desligada', desligar], ['com lista de e-mails', () => ligar(LISTA)]])('%s', async (_n, prep) => {
    prep();
    expect(await publica()).toBe(oferta(true));
    expect((await checkout()).line_items).toHaveLength(2);
  });

  it('com os mensais desligados, abrir o pacote também não muda a resposta (o Fecha Vendas segue de brinde)', async () => {
    delete process.env.ADICIONAIS_MENSAIS;
    expect(await publica()).toBe(oferta(false));
    ligar();
    expect(await publica()).toBe(oferta(false));
    expect((await comprar(assinante().id)).body).toEqual({ error: 'adicionais_desligados' });
  });

  it('desligada: compra e valida o item como hoje', async () => {
    const u = assinante();
    expect((await comprar(u.id)).body).toEqual({ ok: true });
    expect((await comprar(u.id, { item: 'x', meio: 'cartao' })).body).toEqual({ error: 'Item inválido' });
  });

  it('com lista: só a conta da lista deixa de comprar o mensal', async () => {
    ligar(LISTA);
    expect((await comprar(assinante().id)).status).toBe(200);
    const r = await comprar(assinante({ email: LISTA }).id);
    expect([r.status, r.body]).toEqual([409, { error: 'venda_mensal_encerrada' }]);
    expect(h.comprar).toHaveBeenCalledTimes(1);
  });
});

describe('pacote aberto a todos', () => {
  beforeEach(() => ligar());

  it('oferta pública: ligado false e regraMensal true, com os mesmos preços e itens', () => {
    expect(ofertaPublica()).toEqual({ ...JSON.parse(oferta(false)), regraMensal: true });
  });

  it('o checkout do plano sai sem o bump, mesmo que o corpo peça', async () => {
    const s = await checkout();
    expect(s.line_items).toHaveLength(1);
    expect(s.metadata.adicionais).toBeUndefined();
  });

  it('o checkout de quem já tem conta também sai sem o bump; com a chave desligada, sai com ele', async () => {
    const u = assinante({ plano: 'free', billing_status: null });
    const logado = async () => {
      h.sessoes.length = 0;
      const res: any = { status: () => res, json: () => res };
      await createCheckout({ userId: u.id, headers: {}, query: {}, body: { plan: 'vip', adicionais: ['offgrid'] } } as any, res);
      return h.sessoes[0];
    };
    const aberto = await logado();
    expect(aberto.line_items).toHaveLength(1);
    expect(aberto.metadata.adicionais).toBeUndefined();
    desligar();
    const antes = await logado();
    expect(antes.line_items).toHaveLength(2);
    expect(antes.metadata.adicionais).toBe('offgrid');
  });

  it('comprar é 409 no cartão e no Pix', async () => {
    const u = assinante();
    for (const meio of ['cartao', 'pix']) expect((await comprar(u.id, { item: 'offgrid', meio, cpf: '529.982.247-25' })).status).toBe(409);
    expect(h.comprar).not.toHaveBeenCalled();
  });

  it('quem já paga vê quando renova e consegue cancelar', async () => {
    const u = assinante();
    mensal(u.id, 'offgrid');
    expect((await cliente(a, u.id).get('/adicional')).body.ativos).toMatchObject([{ id: 'offgrid', meio: 'cartao', cancelado: false }]);
    const r = await cliente(a, u.id).post('/adicional/cancelar', { item: 'offgrid' });
    expect([r.status, r.body.ok]).toEqual([200, true]);
    expect(h.cancelar).toHaveBeenCalledTimes(1);
  });
});
