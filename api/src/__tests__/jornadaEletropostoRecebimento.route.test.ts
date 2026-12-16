import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';

// A jornada do eletroposto: valor das notas, recebimento das parcelas (só ADM), resumo da lista e carga com os campos novos.
// Login, bancos e Storage simulados; nada sai para a rede. Dados inventados. O `system_state` simulado REORDENA as chaves dos objetos (como o jsonb)
// para a assinatura ser provada como em produção, e o INSERT repete a chave única (23505) como o Postgres.

const h = vi.hoisted(() => ({
  usuarios: {} as Record<string, string>,
  agendamentos: [] as Array<Record<string, any>>,
  linhas: new Map<string, { value: any; updated_at: string }>(),
  priv: new Map<string, string>(),
  tique: 0,
}));

const jsonb = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(jsonb);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a.length - b.length) || (a < b ? -1 : 1)).map(([k, x]) => [k, jsonb(x)]));
  }
  return v;
};

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabaseGerador', () => ({
  geradorComServiceKey: false,
  supabaseGerador: {
    auth: {
      getUser: vi.fn(async (token: string) => {
        const email = h.usuarios[token];
        return email ? { data: { user: { email, email_confirmed_at: '2026-01-01T00:00:00Z' } }, error: null } : { data: { user: null }, error: { message: 'jwt' } };
      }),
    },
    from: () => ({ select: () => ({ in: async (_c: string, ids: number[]) => ({ data: h.agendamentos.filter((r) => ids.includes(r.id)).map((r) => ({ ...r })), error: null }) }) }),
  },
}));
vi.mock('../utils/supabase', () => ({
  supabase: {
    from: () => {
      const stamp = () => `2026-12-14T15:00:00.${String(++h.tique).padStart(6, '0')}+00:00`;
      return {
        select: () => {
          const q: { k?: string; pre?: string } = {};
          const chain: any = {
            eq: (_c: string, k: string) => { q.k = k; return chain; },
            like: (_c: string, p: string) => { q.pre = p.replace(/%$/, ''); return chain; },
            order: () => chain,
            range: async () => ({ data: [...h.linhas.entries()].filter(([k]) => k.startsWith(q.pre ?? '\u0000')).map(([k, l]) => ({ key: k, value: l.value })), error: null }),
            maybeSingle: async () => { const l = h.linhas.get(q.k as string); return { data: l ? { key: q.k, value: l.value, updated_at: l.updated_at } : null, error: null }; },
          };
          return chain;
        },
        insert: async (l: { key: string; value: unknown }) => {
          if (h.linhas.has(l.key)) return { error: { code: '23505' } };
          h.linhas.set(l.key, { value: jsonb(l.value), updated_at: stamp() });
          return { error: null };
        },
        update: (v: { value: unknown }) => {
          const f: { k?: string; ua?: string | null } = {};
          const chain: any = {
            eq: (c: string, x: string) => { if (c === 'key') f.k = x; else f.ua = x; return chain; },
            is: () => { f.ua = ''; return chain; },
            select: async () => {
              const l = h.linhas.get(f.k as string);
              if (!l || (f.ua !== undefined && f.ua !== '' && l.updated_at !== f.ua)) return { data: [], error: null };
              h.linhas.set(f.k as string, { value: jsonb(v.value), updated_at: stamp() });
              return { data: [{ key: f.k }], error: null };
            },
          };
          return chain;
        },
      };
    },
  },
}));
vi.mock('../services/gerador/cadastroVendaBanco', async (orig) => ({
  ...(await orig<typeof import('../services/gerador/cadastroVendaBanco')>()),
  lerJsonBruto: async (c: string) => (h.priv.has(c) ? JSON.parse(h.priv.get(c) as string) : null),
  gravarJsonBruto: async (c: string, v: unknown) => { h.priv.set(c, JSON.stringify(v)); },
  comTrava: async (_id: unknown, _por: string, fn: () => Promise<unknown>) => fn(),
}));

import { mountJornadaEletroposto } from '../routes/geradorJornadaEletroposto';
import { chaveJornadaEp, estadoAssinadoEp, reiniciarLogsDaJornadaEp } from '../services/gerador/jornadaEletropostoBanco';

const r = Router();
mountJornadaEletroposto(r);
const app = express();
app.use(express.json());
app.use('/gerador', r);

const THIAGO = 'Bearer tk-thiago';   // ADM
const DIEGO = 'Bearer tk-diego';     // não é ADM
const NILCE = 'Bearer tk-nilce';     // consultora do solar: também conclui qualquer etapa
const AGORA = '2026-12-14T15:00:00.000Z';   // segunda-feira
const get = (url: string, auth = DIEGO) => request(app).get(`/gerador${url}`).set('Authorization', auth);
const post = (url: string, corpo: unknown, auth = DIEGO) => request(app).post(`/gerador${url}`).set('Authorization', auth).send(corpo as object);
const put = (url: string, corpo: unknown, auth = DIEGO) => request(app).put(`/gerador${url}`).set('Authorization', auth).send(corpo as object);

const cardEp = (id: number, o: Record<string, unknown> = {}) => ({
  id, cliente_nome: 'Cliente Inventado', cliente_telefone: '(34) 99999-0001', cidade: 'Uberlândia - MG', vendedor_nome: 'Thiago', created_by: 'lp_eletroposto',
  status: 'fechou', created_at: '2026-12-01T10:00:00.000Z', ...o,
});
const VENDA = {
  contratante: { razao_social: 'Posto Exemplo Ltda', cnpj: '11.222.333/0001-81', ie: 'Isento', sede: 'Rua A, 1', telefone: '3499990001', email: 'a@b.com', representante: 'Fulano', cargo: 'Sócio' },
  local_obra: 'Rua B, 2', proposta_id: '202600551', cidade: 'Uberlândia', uf: 'MG',
  escopo: { carregador_modelo: 'DC 80 kW', carregador_kw: 80, carregador_qtd: 1, fv_kwp: 0, carport_modulos: 0, padrao_a: 200, trafo: false, nexus: { ativo: false, pct: null, repasse: null } },
  valores: { total_centavos: 10_000_000, equipamento_centavos: 7_000_000, mao_obra_centavos: 3_000_000 },
  parcelas: [{ pct: 70, gatilho: 'emissao_nf' }, { pct: 15, gatilho: 'entrega_material' }, { pct: 15, gatilho: 'fim_obra' }],
};
const U = (n: number): string => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
const anexos = (codigo: number, slots: string[]): void => {
  h.linhas.set(`docs_cliente:eletroposto:${codigo}`, {
    updated_at: 'd',
    value: { arquivos: slots.map((s, i) => ({ id: `a${i}`, slot: s, caminho: `eletroposto/${codigo}/${U(i + 1)}.pdf`, mime: 'application/pdf', bytes: 10, em: AGORA, por: 'x' })), alteracoes: [], apagados: [] },
  });
};
const estadoGravado = (chave: string) => estadoAssinadoEp(chave, h.linhas.get(chaveJornadaEp(chave))?.value);
const obra = async (chave: string, auth = DIEGO) => (await get(`/jornada-ep/obra/${chave}`, auth)).body.obra;
/** Abre a jornada do card 740, grava a venda e conclui a etapa 1. */
const ate1 = async (): Promise<void> => {
  expect((await post('/jornada-ep/740/vendido', {})).status).toBe(200);
  expect((await put('/jornada-ep/obra/740/venda', VENDA)).status).toBe(200);
  const c = await post('/jornada-ep/obra/740/etapa', {});
  expect(c.status, JSON.stringify(c.body)).toBe(200);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  h.usuarios = { 'tk-thiago': 'thiago@irmaosnaobra.app', 'tk-diego': 'diego@irmaosnaobra.app', 'tk-nilce': 'nilce@irmaosnaobra.app' };
  h.agendamentos = [cardEp(740), cardEp(1321, { vendedor_nome: 'Diego' }), cardEp(500, { created_by: 'lp_solar' })];
  h.linhas = new Map(); h.priv = new Map(); h.tique = 0;
  for (const id of [740, 1321]) h.linhas.set(`pos_venda:${id}`, { value: { modelo: 'chave_na_mao', valor: 150000, vendido_em: '2026-12-01' }, updated_at: 'pv' });
  process.env.VINCULO_SOLAR_SECRET = 'segredo-de-teste';
  delete process.env.SOLAR_ADM;
  reiniciarLogsDaJornadaEp();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const vendaGravada = (chave = '740') => JSON.parse(h.priv.get(`eletroposto/${chave}.venda.json`) as string);
const receber = (i: number, corpo: unknown = {}, auth = THIAGO) => post(`/jornada-ep/obra/740/parcela/${i}/receber`, corpo, auth);
const desfazer = (i: number, auth = THIAGO) => post(`/jornada-ep/obra/740/parcela/${i}/desfazer`, {}, auth);

describe('valor das notas (NF-e e NFS-e)', () => {
  it('grava o valor em centavos, mantém quando o corpo não fala dele e apaga com null', async () => {
    await ate1();
    const nf = { nfe_numero: '123', nfe_serie: '1', nfse_numero: '45', data: '2026-12-10', nfe_valor_centavos: 7_000_000, nfse_valor_centavos: 3_000_000 };
    const a = await put('/jornada-ep/obra/740/venda', { notas: nf });
    expect(a.status).toBe(200);
    expect(vendaGravada().notas).toEqual(nf);
    await put('/jornada-ep/obra/740/venda', { notas: { nfe_numero: '124', nfe_serie: '1', nfse_numero: '45', data: '2026-12-10' } });
    expect(vendaGravada().notas).toMatchObject({ nfe_numero: '124', nfe_valor_centavos: 7_000_000, nfse_valor_centavos: 3_000_000 });
    await put('/jornada-ep/obra/740/venda', { notas: { ...nf, nfe_valor_centavos: null } });
    expect(vendaGravada().notas.nfe_valor_centavos).toBeUndefined();
    expect(vendaGravada().notas.nfse_valor_centavos).toBe(3_000_000);
  });
  it('valor negativo, fracionado ou em texto dá 400 e nada é gravado', async () => {
    await ate1();
    const antes = h.priv.get('eletroposto/740.venda.json');
    for (const ruim of [-1, 10.5, '100']) {
      const r = await put('/jornada-ep/obra/740/venda', { notas: { nfe_numero: '1', nfe_valor_centavos: ruim } });
      expect(r.status).toBe(400);
    }
    expect(h.priv.get('eletroposto/740.venda.json')).toBe(antes);
  });
});

describe('recebimento da parcela', () => {
  it('parcela com valor previsto 0 e nenhum valor informado: recusa 400 valor_invalido (não vira recebimento de R$ 0,00)', async () => {
    await ate1();
    const v = await put('/jornada-ep/obra/740/venda', { parcelas: [{ pct: 50, gatilho: 'emissao_nf', valor_centavos: 0 }, { pct: 50, gatilho: 'fim_obra' }] });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(vendaGravada().parcelas[0].valor_centavos).toBe(0);
    const r = await receber(0);   // sem valor informado: valeria o da parcela, que é 0
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ ok: false, recusa: 'valor_invalido', error: 'Informe o valor recebido, maior que zero.' });
    expect(vendaGravada().parcelas[0].recebida_em).toBeUndefined();
    expect((await receber(0, { valor_centavos: 100 })).status).toBe(200);   // informando um valor positivo, vale
  });
  it('valor recebido zero ou negativo é recusado (400, mensagem simples) e nada é gravado; valor positivo segue igual', async () => {
    await ate1();
    const antes = h.priv.get('eletroposto/740.venda.json');
    for (const ruim of [0, -1, -500]) {
      const r = await receber(0, { valor_centavos: ruim });
      expect(r.status, String(ruim)).toBe(400);
      expect(r.body).toMatchObject({ ok: false, recusa: 'valor_invalido', error: 'Informe o valor recebido, maior que zero.' });
    }
    expect(h.priv.get('eletroposto/740.venda.json')).toBe(antes);
    const ok = await receber(0, { valor_centavos: 1 });   // o menor valor positivo vale
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(vendaGravada().parcelas[0]).toMatchObject({ valor_recebido_centavos: 1 });
    expect((await receber(1)).status).toBe(200);   // sem valor: vale o da parcela (positivo)
    expect((await post('/jornada-ep/obra/740/parcela/0/desfazer', {}, THIAGO)).status).toBe(200);   // desfazer não muda
  });
  it('o ADM marca com data e valor: a venda guarda, o histórico anota, o estado segue assinado e a obra soma Recebido e A receber', async () => {
    await ate1();
    const r = await receber(0, { data: '2026-12-12', valor_centavos: 6_900_000 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(vendaGravada().parcelas[0]).toMatchObject({ recebida_em: '2026-12-12', valor_recebido_centavos: 6_900_000 });
    expect(vendaGravada().parcelas[1].recebida_em).toBeUndefined();
    const e = estadoGravado('740')!;   // reassinado: ainda lê
    expect(e.historico[e.historico.length - 1]).toMatchObject({ acao: 'recebeu', por: 'thiago', etapa: null });
    expect(JSON.stringify(h.linhas.get('jornada_ep:740'))).not.toContain('6900000');   // dinheiro nunca entra no estado
    const o = r.body.obra;
    expect(o.parcelas[0]).toMatchObject({ situacao: 'recebida', recebida_em: '2026-12-12', valor_recebido_centavos: 6_900_000 });
    expect(o.parcelas[1].situacao).toBe('futura');
    expect(o.dinheiro).toEqual({ total_centavos: 10_000_000, recebido_centavos: 6_900_000, a_receber_centavos: 3_100_000, a_cobrar_centavos: 0 });   // total - recebido: o recebimento parcial não faz a diferença sumir
    expect(o.pode.receber).toBe(true);
  });
  it('sem corpo vale hoje e o valor da parcela', async () => {
    await ate1();
    const r = await receber(1);
    expect(r.status).toBe(200);
    expect(vendaGravada().parcelas[1]).toMatchObject({ recebida_em: '2026-12-14', valor_recebido_centavos: 1_500_000 });
  });
  it('validação: data torta ou futura, valor negativo ou quebrado, parcela que não existe, índice torto', async () => {
    await ate1();
    const antes = h.priv.get('eletroposto/740.venda.json');
    expect((await receber(0, { data: '2026-02-31' })).status).toBe(400);
    expect((await receber(0, { data: '14/12/2026' })).status).toBe(400);
    expect((await receber(0, { data: '2026-12-15' })).status).toBe(400);
    expect((await receber(0, { valor_centavos: -5 })).status).toBe(400);
    expect((await receber(0, { valor_centavos: 10.5 })).status).toBe(400);
    expect((await receber(0, { valor_centavos: '100' })).status).toBe(400);
    const sem = await receber(5);
    expect(sem.status).toBe(404);
    expect(sem.body.recusa).toBe('parcela_nao_existe');
    expect((await post('/jornada-ep/obra/740/parcela/x/receber', {}, THIAGO)).status).toBe(400);
    expect((await post('/jornada-ep/obra/740/parcela/-1/receber', {}, THIAGO)).status).toBe(400);
    expect(h.priv.get('eletroposto/740.venda.json')).toBe(antes);
    expect(estadoGravado('740')!.historico.some((x) => x.acao === 'recebeu')).toBe(false);
  });
  it('marcar duas vezes dá 409 ja_recebida; desfazer o que não foi recebido dá 409 nao_recebida', async () => {
    await ate1();
    expect((await receber(0)).status).toBe(200);
    const de_novo = await receber(0, { valor_centavos: 1 });
    expect(de_novo.status).toBe(409);
    expect(de_novo.body.recusa).toBe('ja_recebida');
    expect(vendaGravada().parcelas[0].valor_recebido_centavos).toBe(7_000_000);
    const nr = await desfazer(2);
    expect(nr.status).toBe(409);
    expect(nr.body.recusa).toBe('nao_recebida');
  });
  it('desfazer volta a parcela ao estado de antes e anota no histórico', async () => {
    await ate1();
    await receber(0, { valor_centavos: 100 });
    const r = await desfazer(0);
    expect(r.status).toBe(200);
    expect(vendaGravada().parcelas[0]).toEqual({ pct: 70, valor_centavos: 7_000_000, gatilho: 'emissao_nf' });
    expect(r.body.obra.parcelas[0].situacao).toBe('a_cobrar');
    expect(r.body.obra.dinheiro.recebido_centavos).toBe(0);
    expect(estadoGravado('740')!.historico.map((x) => x.acao).slice(-2)).toEqual(['recebeu', 'desfez_recebimento']);
  });
  it('só o ADM marca e desfaz: quem não é ADM leva 403 e nada muda; sem login 401', async () => {
    await ate1();
    await receber(0);
    const antes = JSON.stringify([...h.priv.entries()]) + JSON.stringify([...h.linhas.entries()]);
    for (const auth of [DIEGO, NILCE]) {
      expect((await receber(1, {}, auth)).status).toBe(403);
      expect((await desfazer(0, auth)).status).toBe(403);
    }
    expect((await request(app).post('/gerador/jornada-ep/obra/740/parcela/1/receber').send({})).status).toBe(401);
    expect(JSON.stringify([...h.priv.entries()]) + JSON.stringify([...h.linhas.entries()])).toBe(antes);
  });
  it('obra cancelada: não marca (409), mas o ADM ainda pode desfazer', async () => {
    await ate1();
    await receber(0);
    await post('/jornada-ep/obra/740/cancelar', { motivo: 'desistiu' }, THIAGO);
    expect((await receber(1)).status).toBe(409);
    expect((await desfazer(0)).status).toBe(200);
  });
  it('o PUT da obra (qualquer pessoa) não marca nem apaga recebimento e a previsão é editável', async () => {
    await ate1();
    await receber(0, { data: '2026-12-12', valor_centavos: 7_000_000 });
    const parcelas = [
      { pct: 70, gatilho: 'emissao_nf', recebida_em: null, valor_recebido_centavos: 1 },        // tentativa de apagar: ignorada
      { pct: 15, gatilho: 'entrega_material', recebida_em: '2026-12-13', previsto_em: '2026-12-30' },   // tentativa de marcar: ignorada
      { pct: 15, gatilho: 'fim_obra' },
    ];
    const r = await put('/jornada-ep/obra/740/venda', { parcelas });
    expect(r.status).toBe(200);
    const g = vendaGravada().parcelas;
    expect(g[0]).toMatchObject({ recebida_em: '2026-12-12', valor_recebido_centavos: 7_000_000 });
    expect(g[1].recebida_em).toBeUndefined();
    expect(g[1].previsto_em).toBe('2026-12-30');
    expect((await put('/jornada-ep/obra/740/venda', { parcelas: [{ pct: 100, gatilho: 'fim_obra', previsto_em: '30/12' }] })).status).toBe(400);
  });
  const P3 = [{ pct: 70, gatilho: 'emissao_nf' }, { pct: 15, gatilho: 'entrega_material' }, { pct: 15, gatilho: 'fim_obra' }];
  const MSG_EQUIPE = 'Esta parcela não pode ser alterada agora. Peça ao administrador.';
  const MSG_ADM = 'Esta parcela já tem recebimento. Desfaça o recebimento antes de mudar o valor dela.';
  const recusaPut = async (parcelas: unknown, antes: string): Promise<void> => {
    // quem não é ADM: texto neutro, sem citar recebimento nem o nome técnico do campo; o ADM lê o motivo, também em português claro
    const r = await put('/jornada-ep/obra/740/venda', { parcelas });
    expect(r.status, JSON.stringify(r.body)).toBe(400);
    expect(r.body.error).toBe(MSG_EQUIPE);
    expect(r.body.error).not.toMatch(/recebimento|parcelas\[|Campo "/);
    const a = await put('/jornada-ep/obra/740/venda', { parcelas }, THIAGO);
    expect(a.status, JSON.stringify(a.body)).toBe(400);
    expect(a.body.error).toBe(MSG_ADM);
    expect(a.body.error).not.toMatch(/parcelas\[|Campo "/);
    expect(h.priv.get('eletroposto/740.venda.json')).toBe(antes);   // nada gravado
  };
  it('parcela recebida não some, não sai do lugar e não muda de pct, gatilho nem valor (PUT 400); a marca nunca passa para outra parcela', async () => {
    await ate1();
    await receber(0, { data: '2026-12-12', valor_centavos: 7_000_000 });
    const antes = h.priv.get('eletroposto/740.venda.json') as string;
    await recusaPut(P3.slice(1), antes);                                                // tirar a parcela 0 (o splice da tela)
    await recusaPut([P3[1], P3[0], P3[2]], antes);                                      // reordenar
    await recusaPut([{ ...P3[0], gatilho: 'fim_obra' }, P3[1], P3[2]], antes);          // trocar o gatilho
    await recusaPut([{ ...P3[0], pct: 60 }, P3[1], P3[2]], antes);                      // trocar o pct
    await recusaPut([{ ...P3[0], valor_centavos: 6_000_000 }, P3[1], P3[2]], antes);    // trocar o valor
    await recusaPut([], antes);                                                         // corpo com menos parcelas que a posição dela
    const total = await put('/jornada-ep/obra/740/venda', { valores: { total_centavos: 20_000_000 } });   // o total mudaria o valor dela
    expect(total.status).toBe(400);
    expect(total.body.error).toBe(MSG_EQUIPE);
    expect((await put('/jornada-ep/obra/740/venda', { valores: { total_centavos: 20_000_000 } }, THIAGO)).body.error).toBe(MSG_ADM);
    expect(h.priv.get('eletroposto/740.venda.json')).toBe(antes);
    expect(vendaGravada().parcelas[0]).toMatchObject({ recebida_em: '2026-12-12' });
    expect(vendaGravada().parcelas[1].recebida_em).toBeUndefined();
  });
  it('a recebida na última posição também não pode sair; parcela recebida repetida igual passa', async () => {
    await ate1();
    await receber(2);
    await recusaPut([P3[0], P3[1]], h.priv.get('eletroposto/740.venda.json') as string);
    expect((await put('/jornada-ep/obra/740/venda', { parcelas: P3 })).status).toBe(200);
    expect(vendaGravada().parcelas[2].recebida_em).toBe('2026-12-14');
  });
  it('parcela ainda não recebida continua livre (valor, pct, gatilho, remover) e a marca fica na parcela certa', async () => {
    await ate1();
    await receber(0, { data: '2026-12-12', valor_centavos: 7_000_000 });
    const r = await put('/jornada-ep/obra/740/venda', { parcelas: [P3[0], { pct: 20, gatilho: 'fim_obra', valor_centavos: 2_000_000 }, { pct: 10, gatilho: 'entrega_material' }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const g = vendaGravada().parcelas;
    expect(g[0]).toMatchObject({ pct: 70, gatilho: 'emissao_nf', recebida_em: '2026-12-12', valor_recebido_centavos: 7_000_000 });
    expect(g[1]).toEqual({ pct: 20, valor_centavos: 2_000_000, gatilho: 'fim_obra' });
    expect(g[2]).toEqual({ pct: 10, valor_centavos: 1_000_000, gatilho: 'entrega_material' });
    expect((await put('/jornada-ep/obra/740/venda', { parcelas: [P3[0]] })).status).toBe(200);   // tirar as não recebidas pode
    expect(vendaGravada().parcelas).toHaveLength(1);
    expect(vendaGravada().parcelas[0].recebida_em).toBe('2026-12-12');
  });
  it('mudar o total só vale sem parcela recebida (e recalcula as outras); desfeito o recebimento, o PUT volta a liberar', async () => {
    await ate1();
    expect((await put('/jornada-ep/obra/740/venda', { valores: { total_centavos: 20_000_000 } })).status).toBe(200);
    expect(vendaGravada().parcelas[0].valor_centavos).toBe(14_000_000);
    await receber(0, { valor_centavos: 14_000_000 });
    expect((await put('/jornada-ep/obra/740/venda', { valores: { total_centavos: 10_000_000 } })).status).toBe(400);
    await desfazer(0);
    expect((await put('/jornada-ep/obra/740/venda', { parcelas: P3.slice(1) })).status).toBe(200);
  });
  it('a receber é total menos recebido, nunca negativo (recebido a mais zera)', async () => {
    await ate1();
    await receber(0, { valor_centavos: 99_000_000 });
    expect((await get('/jornada-ep/obra/740', THIAGO)).body.obra.dinheiro).toMatchObject({ recebido_centavos: 99_000_000, a_receber_centavos: 0 });
  });
});

describe('quem não é ADM não vê dinheiro de recebimento', () => {
  it('a obra sai sem `dinheiro`, sem data e valor do recebimento e sem NENHUMA situação de parcela, na leitura e no PUT', async () => {
    await ate1();
    await receber(0, { data: '2026-12-12', valor_centavos: 6_900_000 });
    const o = (await get('/jornada-ep/obra/740', DIEGO)).body.obra;
    expect(o.dinheiro).toBeUndefined();
    expect(o.parcelas[0]).toEqual({ pct: 70, valor_centavos: 7_000_000, gatilho: 'emissao_nf' });   // sem `situacao`: nem "recebida"
    expect(o.historico.map((x: any) => x.acao)).not.toContain('recebeu');
    expect(o.venda.parcelas[0]).toEqual({ pct: 70, valor_centavos: 7_000_000, gatilho: 'emissao_nf' });
    expect(o.pode.receber).toBe(false);
    const texto = JSON.stringify(o);
    expect(texto).not.toContain('6900000');
    expect(texto).not.toContain('2026-12-12');
    const p = await put('/jornada-ep/obra/740/venda', { cidade: 'Araguari' }, DIEGO);
    expect(JSON.stringify(p.body)).not.toContain('6900000');
    const adm = (await get('/jornada-ep/obra/740', THIAGO)).body.obra;
    expect(adm.venda.parcelas[0]).toMatchObject({ recebida_em: '2026-12-12', valor_recebido_centavos: 6_900_000 });
  });
});

describe('lista de Clientes: resumo e coluna Dinheiro', () => {
  const abrirOutra = async (): Promise<void> => {
    // O card 1321 entra pela carga já em pós-venda (7 etapas), com uma parcela recebida.
    const etapas = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ n, em: '2026-12-05' }));
    const r = await post('/jornada-ep/carga', {
      card: 1321, vendido_em: '2026-12-01', etapas,
      venda: { valores: { total_centavos: 5_000_000 }, parcelas: [{ pct: 60, gatilho: 'assinatura', recebida_em: '2026-12-02' }, { pct: 40, gatilho: 'fim_obra' }] },
    }, THIAGO);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  };
  it('o ADM vê Vendido, Recebido e A receber das ativas e do pós-venda e cada cliente com recebido e total', async () => {
    await ate1();
    await receber(0, { valor_centavos: 7_000_000 });
    await abrirOutra();
    const l = await get('/jornada-ep/lista', THIAGO);
    expect(l.status).toBe(200);
    expect(l.body.linhas.find((x: any) => x.chave === '1321').situacao).toBe('pos_venda');
    expect(l.body.resumo).toEqual({ vendido_centavos: 15_000_000, recebido_centavos: 10_000_000, a_receber_centavos: 5_000_000, obras: 2 });
    const d740 = l.body.linhas.find((x: any) => x.chave === '740').dinheiro;
    expect(d740).toMatchObject({ total_centavos: 10_000_000, recebido_centavos: 7_000_000, a_receber_centavos: 3_000_000 });
    expect(l.body.linhas.find((x: any) => x.chave === '1321').dinheiro).toMatchObject({ total_centavos: 5_000_000, recebido_centavos: 3_000_000, a_receber_centavos: 2_000_000 });
  });
  it('cancelada fica fora do resumo mas continua na lista', async () => {
    await ate1();
    await receber(0, { valor_centavos: 7_000_000 });
    await abrirOutra();
    await post('/jornada-ep/obra/740/cancelar', { motivo: 'desistiu' }, THIAGO);
    const l = await get('/jornada-ep/lista', THIAGO);
    expect(l.body.linhas).toHaveLength(2);
    expect(l.body.resumo).toEqual({ vendido_centavos: 5_000_000, recebido_centavos: 3_000_000, a_receber_centavos: 2_000_000, obras: 1 });
  });
  it('obra CANCELADA: parcelas não recebidas viram `cancelada` e a receber / a cobrar zeram (lista e obra, ADM); vendido e recebido seguem reais; não-ADM sem dinheiro', async () => {
    await ate1();
    expect((await receber(1, { valor_centavos: 1_500_000 })).status).toBe(200);   // a 2ª parcela já entrou; a 1ª está a cobrar
    const antes = await get('/jornada-ep/lista', THIAGO);
    expect(antes.body.linhas.find((x: any) => x.chave === '740').dinheiro).toEqual({ total_centavos: 10_000_000, recebido_centavos: 1_500_000, a_receber_centavos: 8_500_000, a_cobrar_centavos: 7_000_000 });
    expect((await post('/jornada-ep/obra/740/cancelar', { motivo: 'desistiu' }, THIAGO)).status).toBe(200);
    const o = await obra('740', THIAGO);
    expect(o.parcelas.map((p: any) => p.situacao)).toEqual(['cancelada', 'recebida', 'cancelada']);
    expect(o.dinheiro).toEqual({ total_centavos: 10_000_000, recebido_centavos: 1_500_000, a_receber_centavos: 0, a_cobrar_centavos: 0 });
    const l = await get('/jornada-ep/lista', THIAGO);
    expect(l.body.linhas.find((x: any) => x.chave === '740').dinheiro).toEqual({ total_centavos: 10_000_000, recebido_centavos: 1_500_000, a_receber_centavos: 0, a_cobrar_centavos: 0 });
    expect(l.body.resumo).toEqual({ vendido_centavos: 0, recebido_centavos: 0, a_receber_centavos: 0, obras: 0 });   // cancelada fora do resumo
    const naoAdm = await get('/jornada-ep/obra/740', DIEGO);
    expect(naoAdm.body.obra).not.toHaveProperty('dinheiro');
    expect(naoAdm.body.obra.parcelas.map((p: any) => 'situacao' in p)).toEqual([false, false, false]);   // nem "cancelada" nem "recebida" para a equipe
    expect((await get('/jornada-ep/lista', DIEGO)).body.linhas[0]).not.toHaveProperty('dinheiro');
  });
  it('quem não é ADM recebe a lista sem resumo e sem dinheiro', async () => {
    await ate1();
    await receber(0, { valor_centavos: 7_000_000 });
    const l = await get('/jornada-ep/lista', DIEGO);
    expect(l.status).toBe(200);
    expect(l.body.resumo).toBeUndefined();
    expect(l.body.linhas.every((x: any) => x.dinheiro === undefined)).toBe(true);
    expect(JSON.stringify(l.body)).not.toContain('7000000');
  });
});

describe('carga das vendas antigas', () => {
  it('aceita o valor das notas e os recebimentos, sem exigir; sem eles nada é preenchido', async () => {
    const vazia = await post('/jornada-ep/carga', { card: 740, etapas: [], venda: { valores: { total_centavos: 1_000_000 }, parcelas: [{ pct: 100, gatilho: 'fim_obra' }] } }, THIAGO);
    expect(vazia.status).toBe(200);
    expect(vendaGravada('740').parcelas).toEqual([{ pct: 100, valor_centavos: 1_000_000, gatilho: 'fim_obra' }]);
    expect(vendaGravada('740').notas ?? null).toBeNull();
    const cheia = await post('/jornada-ep/carga', {
      card: 1321,
      venda: {
        valores: { total_centavos: 1_000_000 },
        notas: { nfe_numero: '9', nfe_serie: '1', nfse_numero: '3', data: '2026-11-20', nfe_valor_centavos: 600_000, nfse_valor_centavos: 400_000 },
        parcelas: [{ pct: 50, gatilho: 'assinatura', recebida_em: '2026-11-21', valor_recebido_centavos: 500_000, previsto_em: '2026-11-20' }, { pct: 50, gatilho: 'fim_obra' }],
      },
    }, THIAGO);
    expect(cheia.status, JSON.stringify(cheia.body)).toBe(200);
    const v = vendaGravada('1321');
    expect(v.notas).toMatchObject({ nfe_valor_centavos: 600_000, nfse_valor_centavos: 400_000 });
    expect(v.parcelas[0]).toMatchObject({ recebida_em: '2026-11-21', valor_recebido_centavos: 500_000, previsto_em: '2026-11-20' });
    expect(v.parcelas[1]).toEqual({ pct: 50, valor_centavos: 500_000, gatilho: 'fim_obra' });
  });
  it('recebimento com data futura ou torta, ou valor negativo, é recusado', async () => {
    for (const ruim of [{ recebida_em: '2026-12-15' }, { recebida_em: '2026-13-01' }, { recebida_em: '2026-12-01', valor_recebido_centavos: -1 }]) {
      const r = await post('/jornada-ep/carga', { card: 740, venda: { valores: { total_centavos: 100 }, parcelas: [{ pct: 100, gatilho: 'fim_obra', ...ruim }] } }, THIAGO);
      expect(r.status).toBe(400);
    }
    expect(h.linhas.has('jornada_ep:740')).toBe(false);
  });
});
