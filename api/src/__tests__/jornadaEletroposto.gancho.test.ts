import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// A abertura da jornada NÃO é gancho do `POST /gerador/pos-venda` (rota PÚBLICA: qualquer um sem sessão abriria jornada de qualquer card). Aqui se prova:
// (1) o `/pos-venda` grava o pós-venda e NUNCA abre a jornada, em nenhum modelo; (2) só a rota autenticada `POST /gerador/jornada-ep/:card/vendido` abre,
// e só com o `pos_venda:<card>` em `chave_na_mao`. Banco e login simulados.

const h = vi.hoisted(() => ({
  agendamentos: [] as Array<Record<string, any>>,
  linhas: new Map<string, { value: any; updated_at: string }>(),
  tique: 0,
}));

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabaseGerador', () => ({
  geradorComServiceKey: false,
  supabaseGerador: {
    auth: {
      getUser: vi.fn(async (token: string) => (token === 'tk-diego'
        ? { data: { user: { email: 'diego@irmaosnaobra.app', email_confirmed_at: '2026-01-01T00:00:00Z' } }, error: null }
        : { data: { user: null }, error: { message: 'jwt' } })),
    },
    from: () => ({
      select: () => ({
        in: async (_c: string, ids: number[]) => ({ data: h.agendamentos.filter((r) => ids.includes(r.id)), error: null }),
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
const vendido = (id: number, auth = 'Bearer tk-diego') => request(app).post(`/gerador/jornada-ep/${id}/vendido`).set('Authorization', auth).send({});
const haJornada = (): boolean => [...h.linhas.keys()].some((k) => k.startsWith('jornada_ep:'));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  process.env.VINCULO_SOLAR_SECRET = 'segredo-de-teste';
  h.linhas = new Map(); h.tique = 0;
  h.agendamentos = [{ id: 740, cliente_nome: 'Cliente Inventado', cidade: 'Uberlândia', vendedor_nome: 'Thiago', created_by: 'lp_eletroposto', status: 'fechou' }];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('o /pos-venda (público) não abre jornada', () => {
  it('grava o pós-venda em qualquer modelo, inclusive chave_na_mao, e NÃO abre a jornada', async () => {
    for (const modelo of ['chave_na_mao', 'meio_a_meio', 'arrendamento', 'cotista', 'integrador', 'carregador', '']) {
      expect((await posVenda({ id: 740, modelo })).status, modelo).toBe(200);
      expect(haJornada(), modelo).toBe(false);
    }
    expect(h.linhas.has('pos_venda:740')).toBe(true);
  });
});

describe('a rota autenticada abre a jornada', () => {
  it('sem sessão 401; sem pos_venda 409; com outro modelo 409; com chave_na_mao abre, e de novo é idempotente', async () => {
    expect((await vendido(740, 'Bearer tk-estranho')).status).toBe(401);
    const sem = await vendido(740);
    expect(sem.status).toBe(409);
    expect(sem.body.precisa).toBe('pos_venda_chave_na_mao');
    await posVenda({ id: 740, modelo: 'meio_a_meio' });
    expect((await vendido(740)).body.precisa).toBe('pos_venda_chave_na_mao');
    expect(haJornada()).toBe(false);
    await posVenda({ id: 740, modelo: 'chave_na_mao', valor: 150000 });
    const a = await vendido(740);
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ ok: true, chave: '740', criada: true });
    expect(h.linhas.get('jornada_ep:740')?.value).toMatchObject({ chave: '740', card_id: 740, origem: 'vendido', vendido_por: 'diego' });
    const antes = h.linhas.get('jornada_ep:740')!.updated_at;
    expect((await vendido(740)).body).toMatchObject({ ok: true, criada: false, ja_aberta: true });
    expect(h.linhas.get('jornada_ep:740')!.updated_at).toBe(antes);
  });
  it('card que não é de eletroposto não abre, mesmo com pos_venda chave_na_mao', async () => {
    h.agendamentos = [{ ...h.agendamentos[0], created_by: 'lp_solar' }];
    await posVenda({ id: 740, modelo: 'chave_na_mao' });
    expect((await vendido(740)).status).toBe(409);
    expect(haJornada()).toBe(false);
  });
});
