import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// O gancho do Vendido: `POST /gerador/pos-venda` com o modelo "chave na mão" abre a jornada do eletroposto (idempotente); os outros modelos não mudam
// nada; e se a jornada falhar, o pós-venda NÃO é desfeito (a resposta é a de sempre). Banco e login simulados.

const h = vi.hoisted(() => ({
  agendamentos: [] as Array<Record<string, any>>,
  linhas: new Map<string, { value: any; updated_at: string }>(),
  tique: 0,
  jornadaFalha: false,
}));

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabaseGerador', () => ({
  geradorComServiceKey: false,
  supabaseGerador: {
    auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: { message: 'jwt' } })) },
    from: () => ({
      select: () => ({
        in: async (_c: string, ids: number[]) => {
          if (h.jornadaFalha) return { data: null, error: { code: 'XX000' } };
          return { data: h.agendamentos.filter((r) => ids.includes(r.id)), error: null };
        },
      }),
    }),
  },
}));
vi.mock('../utils/supabase', () => ({
  supabase: {
    from: () => {
      const stamp = () => `2026-12-14T15:00:00.${String(++h.tique).padStart(6, '0')}+00:00`;
      return {
        select: () => {
          const q: { k?: string } = {};
          const chain: any = {
            eq: (_c: string, k: string) => { q.k = k; return chain; },
            maybeSingle: async () => { const l = h.linhas.get(q.k as string); return { data: l ? { key: q.k, value: l.value, updated_at: l.updated_at } : null, error: null }; },
          };
          return chain;
        },
        insert: async (l: { key: string; value: unknown }) => {
          if (h.linhas.has(l.key)) return { error: { code: '23505' } };
          h.linhas.set(l.key, { value: l.value, updated_at: stamp() });
          return { error: null };
        },
        upsert: async (l: { key: string; value: unknown }) => { h.linhas.set(l.key, { value: l.value, updated_at: stamp() }); return { error: null }; },
        update: () => { throw new Error('não deveria atualizar'); },
        delete: () => ({ eq: async () => ({ error: null }) }),
      };
    },
  },
}));

import router from '../routes/gerador';

const app = express();
app.use(express.json());
app.use('/gerador', router);

const AGORA = '2026-12-14T15:00:00.000Z';
const posVenda = (corpo: object) => request(app).post('/gerador/pos-venda').send(corpo);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  process.env.VINCULO_SOLAR_SECRET = 'segredo-de-teste';
  h.linhas = new Map(); h.tique = 0; h.jornadaFalha = false;
  h.agendamentos = [{ id: 740, cliente_nome: 'Cliente Inventado', cidade: 'Uberlândia', vendedor_nome: 'Thiago', created_by: 'lp_eletroposto', status: 'fechou' }];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('gancho do pos-venda', () => {
  it('modelo chave_na_mao abre a jornada (idempotente)', async () => {
    const a = await posVenda({ id: 740, modelo: 'chave_na_mao', valor: 150000 });
    expect(a.status).toBe(200);
    expect(h.linhas.has('pos_venda:740')).toBe(true);
    expect(h.linhas.get('jornada_ep:740')?.value).toMatchObject({ chave: '740', card_id: 740, origem: 'vendido' });
    const antes = h.linhas.get('jornada_ep:740')!.updated_at;
    const b = await posVenda({ id: 740, modelo: 'chave_na_mao', valor: 160000 });
    expect(b.status).toBe(200);
    expect(h.linhas.get('jornada_ep:740')!.updated_at).toBe(antes);
  });
  it('os outros modelos não abrem jornada nenhuma', async () => {
    for (const modelo of ['meio_a_meio', 'arrendamento', 'cotista', 'integrador', 'carregador', '']) {
      expect((await posVenda({ id: 740, modelo })).status, modelo).toBe(200);
    }
    expect([...h.linhas.keys()].some((k) => k.startsWith('jornada_ep:'))).toBe(false);
    expect(h.linhas.has('pos_venda:740')).toBe(true);
  });
  it('se a jornada falhar, o pós-venda NÃO é desfeito: a resposta e o registro seguem', async () => {
    h.jornadaFalha = true;
    const r = await posVenda({ id: 740, modelo: 'chave_na_mao' });
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(h.linhas.get('pos_venda:740')?.value.modelo).toBe('chave_na_mao');
    expect(h.linhas.has('jornada_ep:740')).toBe(false);
  });
  it('card que não é de eletroposto não abre jornada, mesmo com o modelo chave_na_mao', async () => {
    h.agendamentos = [{ ...h.agendamentos[0], created_by: 'lp_solar' }];
    expect((await posVenda({ id: 740, modelo: 'chave_na_mao' })).status).toBe(200);
    expect(h.linhas.has('jornada_ep:740')).toBe(false);
  });
});
