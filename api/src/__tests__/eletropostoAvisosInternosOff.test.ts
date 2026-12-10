import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import express from 'express';
import request from 'supertest';

// EP_AVISOS_INTERNOS_OFF=1 (ordem do dono, 10/12/2026): a equipe só recebe no WhatsApp o alerta de
// 10 minutos; o card do CRM guarda o resto. O que este arquivo prende, no caminho do ARRENDAMENTO e do /alerta:
//   · com a env, nenhuma mensagem sai para a equipe, mas o cadastro (upsert) e o marcador são gravados;
//   · sem a env, o aviso sai como sempre (2 mensagens, Thiago e Diego);
//   · o pulo deixa uma linha `[ep-avisos-off] pulou <aviso> card=<id>`.
// O RESPONDEU (presenca_confirmada_at) fica em eletropostoRespostas.test.ts e o alerta de 10 min em
// eletropostoAlerta10min.test.ts. Banco e WhatsApp simulados: nada aqui toca rede.

const h = vi.hoisted(() => ({
  enviados: [] as Array<{ numero: string; texto: string }>,
  upserts: [] as Array<{ tabela: string; linha: Record<string, unknown> }>,
  marcadores: [] as string[],
  ficha: null as Record<string, unknown> | null,
}));

vi.mock('../utils/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      insert: async (row: { key: string }) => { h.marcadores.push(row.key); return { error: null }; },
      delete: () => ({ eq: async () => ({ error: null }) }),
    }),
  },
}));
vi.mock('../utils/supabaseGerador', () => ({
  supabaseGerador: {
    from: (tabela: string) => {
      const q: any = {
        select: () => q,
        eq: () => q,
        is: async () => ({ error: null }),
        update: () => q,
        upsert: (linha: Record<string, unknown>) => { h.upserts.push({ tabela, linha }); q._linha = linha; return q; },
        single: async () => (h.ficha && !q._linha ? { data: h.ficha, error: null } : { data: { id: 77, ...q._linha }, error: null }),
      };
      return q;
    },
  },
}));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../services/agents/zapiClient', () => ({
  sendWhatsApp: vi.fn(async (numero: string, texto: string) => { h.enviados.push({ numero, texto }); }),
  linhaEmCooldown: vi.fn(() => false),
}));
vi.mock('../services/agentes5040/chaves', () => ({ fichaSubstituiAviso: vi.fn(async () => false) }));
vi.mock('../services/agenda/solarOcupacao', () => ({ ocupacoesSolar: vi.fn() }));
vi.mock('../services/io/eletropostoEstudoGarantir', () => ({ extraDoCard: vi.fn(() => ({})), garantirEstudo: vi.fn(async () => null) }));
vi.mock('../services/io/eletropostoPares', () => ({
  blocoParesSeguro: vi.fn(async () => []), pool: vi.fn(), montarPares: vi.fn(), MAX_PARES: 3, TETO_KM: 100,
}));
vi.mock('../services/io/eletropostoGeo', () => ({ geocodificarLote: vi.fn() }));
vi.mock('../middleware/rateLimiter', () => ({
  geoLimiter: (_q: unknown, _r: unknown, n: () => void) => n(),
  funilEletropostoLimiter: (_q: unknown, _r: unknown, n: () => void) => n(),
  rascunhoEletropostoLimiter: (_q: unknown, _r: unknown, n: () => void) => n(),
}));

import router from '../routes/ioEletroposto';

const app = express();
app.use(express.json());
app.use('/io/eletroposto', router);

const envOriginal = process.env.EP_AVISOS_INTERNOS_OFF;
let log: MockInstance<(...args: unknown[]) => void>;
let telefoneN = 5534990000000;
beforeEach(() => {
  h.enviados.length = 0; h.upserts.length = 0; h.marcadores.length = 0; h.ficha = null;
  telefoneN += 1;   // o aviso é idempotente por telefone: cada teste usa o seu
  log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  log.mockRestore();
  if (envOriginal === undefined) delete process.env.EP_AVISOS_INTERNOS_OFF; else process.env.EP_AVISOS_INTERNOS_OFF = envOriginal;
});

const cadastro = () => request(app).post('/io/eletroposto/parceria').send({
  lado: 'integrador', nome: 'Voltz Energia Ltda', telefone: String(telefoneN), cidade: 'Uberlândia',
});
const pulos = () => log.mock.calls.map((c: unknown[]) => String(c[0])).filter((l: string) => l.startsWith('[ep-avisos-off] pulou'));

describe('ARRENDAMENTO (POST /parceria) com EP_AVISOS_INTERNOS_OFF=1', () => {
  it('sem a env: o aviso sai para a equipe toda (comportamento de hoje)', async () => {
    delete process.env.EP_AVISOS_INTERNOS_OFF;
    const r = await cadastro();
    expect(r.body).toEqual({ ok: true });
    await vi.waitFor(() => expect(h.enviados).toHaveLength(2));
    expect(h.enviados[0].texto).toContain('INTEGRADOR');
    expect(pulos()).toHaveLength(0);
  });

  it('com a env: não chama sendWhatsApp, mas o cadastro e o marcador são gravados', async () => {
    process.env.EP_AVISOS_INTERNOS_OFF = '1';
    const r = await cadastro();
    expect(r.body).toEqual({ ok: true });
    await vi.waitFor(() => expect(pulos()).toHaveLength(1));
    expect(h.enviados).toHaveLength(0);
    // O cadastro foi gravado (a linha do lado integrador) e o marcador anti-repetição também.
    const grav = h.upserts.find(u => u.tabela === 'eletroposto_parceria');
    expect(grav?.linha).toMatchObject({ lado: 'integrador', telefone: String(telefoneN) });
    expect(h.marcadores).toContain(`ep_parceria_aviso:integrador:${telefoneN}`);
    expect(pulos()[0]).toBe('[ep-avisos-off] pulou ARRENDAMENTO — INTEGRADOR NOVO card=77');
  });

  it('a env é lida na hora da chamada: ligar e desligar vale no mesmo processo', async () => {
    process.env.EP_AVISOS_INTERNOS_OFF = '1';
    await cadastro();
    await vi.waitFor(() => expect(pulos()).toHaveLength(1));
    expect(h.enviados).toHaveLength(0);
    delete process.env.EP_AVISOS_INTERNOS_OFF;
    telefoneN += 1;
    await cadastro();
    await vi.waitFor(() => expect(h.enviados).toHaveLength(2));
  });
});

describe('NOVA REUNIÃO (POST /alerta) com EP_AVISOS_INTERNOS_OFF=1', () => {
  const ficha = (id: number) => ({
    id, vendedor_nome: 'Diego', quando: '2026-10-14T13:00:00.000Z', cliente_nome: 'Cliente Teste',
    cliente_telefone: '5534991113333', cidade: 'Uberlândia', temperatura: 'quente', created_at: new Date().toISOString(),
    created_by: 'lp_eletroposto', observacao: 'LP ELETROPOSTO',
  });

  it('não envia à equipe, responde ok e deixa a linha do pulo com o id do card', async () => {
    process.env.EP_AVISOS_INTERNOS_OFF = '1';
    h.ficha = ficha(9101);
    const r = await request(app).post('/io/eletroposto/alerta').send({ id: 9101 });
    expect(r.body).toMatchObject({ ok: true, enviados: 0 });
    expect(h.enviados).toHaveLength(0);
    expect(pulos()).toEqual(['[ep-avisos-off] pulou NOVA REUNIÃO (/alerta) card=9101']);
  });

  it('sem a env: avisa a equipe toda', async () => {
    delete process.env.EP_AVISOS_INTERNOS_OFF;
    h.ficha = ficha(9102);
    const r = await request(app).post('/io/eletroposto/alerta').send({ id: 9102 });
    expect(r.body).toEqual({ ok: true, enviados: 2 });
    expect(h.enviados).toHaveLength(2);
  });
});
