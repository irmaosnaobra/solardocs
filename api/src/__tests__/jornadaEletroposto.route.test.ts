import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';

// A jornada do eletroposto "chave na mão" nas rotas: Vendido, lista, obra, venda, checklist, etapa, espera, cancelar, carga e número do contrato.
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
import { abrirJornadaDoCard } from '../services/gerador/jornadaEletropostoAbrir';
import { assinarEstadoEp, chaveJornadaEp, estadoAssinadoEp, normalizarEstadoEp, reiniciarLogsDaJornadaEp } from '../services/gerador/jornadaEletropostoBanco';
import { PISO_NUMERO } from '../services/gerador/contratoNumero';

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

describe('Vendido', () => {
  it('abre a etapa 1 assinada, é idempotente e não toca no status do card', async () => {
    const a = await post('/jornada-ep/740/vendido', {});
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ ok: true, chave: '740', criada: true, ja_aberta: false });
    const e = estadoGravado('740')!;
    expect(e).toMatchObject({ card_id: 740, ficha_id: null, origem: 'vendido', vendido_por: 'diego', etapas: {} });
    expect(h.linhas.get('jornada_ep:740')!.value.sig).toMatch(/^[0-9a-f]{64}$/);
    const antes = h.linhas.get('jornada_ep:740')!.updated_at;
    const b = await post('/jornada-ep/740/vendido', {});
    expect(b.body).toMatchObject({ ok: true, criada: false, ja_aberta: true });
    expect(h.linhas.get('jornada_ep:740')!.updated_at).toBe(antes);   // nada regravado
    expect(h.agendamentos.find((c) => c.id === 740)!.status).toBe('fechou');
  });
  it('card que não é de eletroposto dá 409; card inexistente 404; id torto 400; sem login 401', async () => {
    const solar = await post('/jornada-ep/500/vendido', {});
    expect(solar.status).toBe(409);
    expect(solar.body.precisa).toBe('eletroposto');
    expect(h.linhas.has('jornada_ep:500')).toBe(false);
    expect((await post('/jornada-ep/999/vendido', {})).status).toBe(404);
    expect((await post('/jornada-ep/abc/vendido', {})).status).toBe(400);
    expect((await request(app).post('/gerador/jornada-ep/740/vendido').send({})).status).toBe(401);
  });
  it('só abre com o pos_venda do card gravado como chave_na_mao (senão 409 pos_venda_chave_na_mao)', async () => {
    h.linhas.delete('pos_venda:740');
    const sem = await post('/jornada-ep/740/vendido', {});
    expect(sem.status).toBe(409);
    expect(sem.body.precisa).toBe('pos_venda_chave_na_mao');
    h.linhas.set('pos_venda:740', { value: { modelo: 'meio_a_meio' }, updated_at: 'pv' });
    expect((await post('/jornada-ep/740/vendido', {})).body.precisa).toBe('pos_venda_chave_na_mao');
    expect(h.linhas.has('jornada_ep:740')).toBe(false);
    h.linhas.set('pos_venda:740', { value: { modelo: 'chave_na_mao' }, updated_at: 'pv' });
    expect((await post('/jornada-ep/740/vendido', {})).status).toBe(200);
  });
  it('a função de abrir: idempotente, só eletroposto, só com pos_venda chave_na_mao', async () => {
    expect(await abrirJornadaDoCard(740, 'diego')).toEqual({ ok: true, chave: '740', criada: true });
    expect(await abrirJornadaDoCard(740, 'diego')).toEqual({ ok: true, chave: '740', criada: false });
    expect(await abrirJornadaDoCard(500, 'diego')).toEqual({ ok: false, motivo: 'nao_eletroposto' });
    expect(await abrirJornadaDoCard(999, 'diego')).toEqual({ ok: false, motivo: 'nao_achou' });
    h.agendamentos.push(cardEp(741));
    expect(await abrirJornadaDoCard(741, 'diego')).toEqual({ ok: false, motivo: 'sem_pos_venda' });
  });
});

describe('assinatura inválida (HMAC): nunca recria nem sobrescreve', () => {
  const estragar = (chave: string): void => {
    const l = h.linhas.get(chaveJornadaEp(chave))!;
    h.linhas.set(chaveJornadaEp(chave), { ...l, value: { ...l.value, sig: '0'.repeat(64) } });
  };
  it('o Vendido idempotente devolve 409 estado_invalido e a linha fica como estava', async () => {
    await post('/jornada-ep/740/vendido', {});
    estragar('740');
    const antes = JSON.stringify(h.linhas.get('jornada_ep:740'));
    const r = await post('/jornada-ep/740/vendido', {});
    expect(r.status).toBe(409);
    expect(r.body.recusa).toBe('estado_invalido');
    expect(JSON.stringify(h.linhas.get('jornada_ep:740'))).toBe(antes);
  });
  it('a carga, as escritas e a leitura da obra também dão 409 estado_invalido; a lista aponta a chave', async () => {
    await post('/jornada-ep/740/vendido', {});
    estragar('740');
    const antes = JSON.stringify(h.linhas.get('jornada_ep:740'));
    expect((await post('/jornada-ep/carga', { card: 740, etapas: [] }, THIAGO)).body.recusa).toBe('estado_invalido');
    expect((await post('/jornada-ep/carga', { card: 740, etapas: [] }, THIAGO)).status).toBe(409);
    expect((await get('/jornada-ep/obra/740')).status).toBe(409);
    expect((await put('/jornada-ep/obra/740/venda', VENDA)).status).toBe(409);
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'compra_carregador', feito: true })).status).toBe(409);
    expect((await post('/jornada-ep/obra/740/etapa', {})).status).toBe(409);
    expect((await post('/jornada-ep/obra/740/espera', { motivo: 'cliente' })).status).toBe(409);
    expect((await post('/jornada-ep/obra/740/cancelar', { motivo: 'teste' }, THIAGO)).status).toBe(409);
    expect((await post('/contratos/numero', { prefixo: 'CF', inicial: 'T', ano: 2026, chave: '740' })).status).toBe(409);
    expect(JSON.stringify(h.linhas.get('jornada_ep:740'))).toBe(antes);
    const lista = await get('/jornada-ep/lista');
    expect(lista.body.linhas).toEqual([]);
    expect(lista.body.total_etapas).toBe(7);
    expect(lista.body.invalidas).toEqual(['740']);
  });
});

describe('venda e obra', () => {
  it('PUT valida os tipos (400) e grava no JSON privado; o GET devolve portões, cronograma e parcelas', async () => {
    await post('/jornada-ep/740/vendido', {});
    const ruim = await put('/jornada-ep/obra/740/venda', { escopo: { fv_kwp: 'muito' } });
    expect(ruim.status).toBe(400);
    expect(ruim.body.error).toContain('escopo.fv_kwp');
    expect(h.priv.has('eletroposto/740.venda.json')).toBe(false);
    const ok = await put('/jornada-ep/obra/740/venda', VENDA);
    expect(ok.status).toBe(200);
    expect(JSON.parse(h.priv.get('eletroposto/740.venda.json')!).contratante.razao_social).toBe('Posto Exemplo Ltda');
    expect(JSON.stringify(h.linhas.get('jornada_ep:740'))).not.toContain('Posto Exemplo');   // nome e dinheiro nunca vão para o system_state
    const o = await obra('740');
    expect(o.etapa_atual).toEqual({ n: 1, nome: 'Venda e documentos' });
    expect(o.etapas).toHaveLength(7);
    expect(o.etapas.map((x: any) => x.nome)).toEqual(['Venda e documentos', 'Contrato e recibo', 'Projeto e homologação', 'Compra e materiais', 'Montagem', 'Entrega da obra', 'Ativação e pós-venda']);
    expect(o.etapas[0]).toMatchObject({ n: 1, atual: true, completo: true, faltam: [] });
    // o payload da obra leva `alternativa_de` nas duas marcas que substituem um anexo
    expect(o.etapas[2].itens.find((i: any) => i.id === 'cemig_ja_liberada').alternativa_de).toBe('parecer_acesso');
    expect(o.etapas[5].itens.find((i: any) => i.id === 'so_falta_cemig').alternativa_de).toBe('termo_entrega');
    expect(o.etapas[1].itens.find((i: any) => i.id === 'contrato_numero')).not.toHaveProperty('alternativa_de');
    // documento do contratante e conta de luz aparecem como anexos opcionais e NÃO entram no que falta
    expect(o.etapas[0].itens.filter((i: any) => i.tipo === 'anexo').map((i: any) => [i.id, i.slot, i.opcional])).toEqual([['documento_titular', 'documento_titular', true], ['conta_luz', 'conta_luz', true]]);
    expect(o.etapas[1].faltam).toEqual(['contrato_numero', 'contrato_assinado', 'nfe', 'nfse', 'comprovante_parcela1', 'dia_zero']);
    expect(o.cronograma).toMatchObject({ com_datas: false, material_ate: 'dia útil 15' });
    // quem não é ADM vê o valor de cada parcela, mas NENHUMA situação (nem 'futura'); o ADM vê a situação
    expect(o.parcelas.map((p: any) => [p.pct, p.valor_centavos, 'situacao' in p])).toEqual([[70, 7_000_000, false], [15, 1_500_000, false], [15, 1_500_000, false]]);
    expect((await obra('740', THIAGO)).parcelas.map((p: any) => [p.pct, p.valor_centavos, p.situacao])).toEqual([[70, 7_000_000, 'futura'], [15, 1_500_000, 'futura'], [15, 1_500_000, 'futura']]);
    expect(o.prazo_conforme_contrato).toBe(false);
  });
  it('PUT aceita e devolve o CPF e o RG do representante, o tipo de estabelecimento e as notas fiscais (opcionais, para o contrato CF)', async () => {
    await post('/jornada-ep/740/vendido', {});
    expect((await put('/jornada-ep/obra/740/venda', VENDA)).status).toBe(200);
    const extra = {
      contratante: { representante_cpf: '029.564.096-03', representante_rg: 'MG-10.077.916 SSP/MG' },
      tipo_estabelecimento: 'hotel',
      notas: { nfe_numero: '5', nfe_serie: '1', nfse_numero: '14', data: '2026-12-10' },
    };
    const ok = await put('/jornada-ep/obra/740/venda', extra);
    expect(ok.status).toBe(200);
    expect(ok.body.venda.contratante).toMatchObject({ razao_social: 'Posto Exemplo Ltda', representante_cpf: '029.564.096-03', representante_rg: 'MG-10.077.916 SSP/MG' });
    expect(ok.body.venda.tipo_estabelecimento).toBe('hotel');
    expect(ok.body.venda.notas).toEqual(extra.notas);
    const gravado = JSON.parse(h.priv.get('eletroposto/740.venda.json')!);
    expect(gravado.notas).toEqual(extra.notas);
    expect(gravado.contratante.representante_rg).toBe('MG-10.077.916 SSP/MG');
    expect((await get('/jornada-ep/obra/740')).body.obra.venda.notas.nfe_numero).toBe('5');
    // data torta e campo de tipo errado dão 400; null limpa; sem os campos a venda antiga continua válida
    expect((await put('/jornada-ep/obra/740/venda', { notas: { data: '10/12/2026' } })).status).toBe(400);
    expect((await put('/jornada-ep/obra/740/venda', { contratante: { representante_cpf: 12 } })).body.error).toContain('contratante.representante_cpf');
    const limpo = await put('/jornada-ep/obra/740/venda', { notas: null, tipo_estabelecimento: null });
    expect(limpo.body.venda.notas).toBeNull();
    expect(limpo.body.venda.tipo_estabelecimento).toBeNull();
  });
  it('obra inexistente é 404; chave torta é 400', async () => {
    expect((await get('/jornada-ep/obra/741')).status).toBe(404);
    expect((await get('/jornada-ep/obra/x1')).status).toBe(400);
    expect((await put('/jornada-ep/obra/741/venda', VENDA)).status).toBe(404);
  });
});

describe('concluir etapas (qualquer pessoa logada, com o portão completo)', () => {
  it('recusa com a lista do que falta e aceita com o portão completo, por quem não é ADM; o histórico grava quem', async () => {
    await post('/jornada-ep/740/vendido', {});
    const vazio = await post('/jornada-ep/obra/740/etapa', {});
    expect(vazio.status).toBe(409);
    expect(vazio.body).toMatchObject({ ok: false, recusa: 'portao_incompleto', etapa: 1 });
    expect(vazio.body.faltam.map((f: any) => f.id)).toEqual(expect.arrayContaining(['proposta', 'contratante', 'valores', 'parcelas']));
    await put('/jornada-ep/obra/740/venda', VENDA);
    const c = await post('/jornada-ep/obra/740/etapa', {}, NILCE);
    expect(c.status).toBe(200);
    expect(c.body.obra.etapa_atual.n).toBe(2);
    const e = estadoGravado('740')!;
    expect(e.etapas['1']).toMatchObject({ por: 'nilce' });
    expect(e.historico[e.historico.length - 1]).toMatchObject({ acao: 'concluir', por: 'nilce', etapa: 1 });
    expect(c.body.obra.parcelas[0]).not.toHaveProperty('situacao');   // quem não é ADM não vê a situação da parcela
    expect((await obra('740', THIAGO)).parcelas[0].situacao).toBe('a_cobrar');   // emissão das notas: a cobrar com a etapa 2 aberta (o ADM vê)
  });
  it('só a etapa da vez: n errado dá 409; sem jornada 404; concluída não conclui de novo', async () => {
    await ate1();
    const fora = await post('/jornada-ep/obra/740/etapa', { n: 3 });
    expect(fora.status).toBe(409);
    expect(fora.body).toMatchObject({ recusa: 'nao_e_a_atual', etapa_atual: 2 });
    expect((await post('/jornada-ep/obra/741/etapa', {})).status).toBe(404);
  });
  it('etapa 2 exige o contrato numerado, os 4 anexos e o dia zero (data real, até hoje); depois o cronograma vira datas', async () => {
    await ate1();
    expect((await post('/jornada-ep/obra/740/etapa', { dia_zero: '2026-12-20' })).status).toBe(400);   // no futuro
    expect((await post('/jornada-ep/obra/740/etapa', { dia_zero: '2026-02-30' })).status).toBe(400);   // não existe
    const antes = await post('/jornada-ep/obra/740/etapa', { dia_zero: '2026-12-13' });   // a venda abriu em 14/12
    expect(antes.status).toBe(400);
    expect(antes.body.error).toMatch(/antes da venda \(2026-12-14\)/);
    expect((await post('/jornada-ep/obra/740/etapa', { termo_entrega_em: '2026-12-10' })).status).toBe(400);   // data de outra etapa
    const sem = await post('/jornada-ep/obra/740/etapa', { dia_zero: '2026-12-14' });
    expect(sem.status).toBe(409);
    expect(sem.body.faltam.map((f: any) => f.id)).toEqual(['contrato_numero', 'contrato_assinado', 'nfe', 'nfse', 'comprovante_parcela1']);
    expect((await post('/contratos/numero', { prefixo: 'CF', inicial: 'T', ano: 2026, chave: '740' })).body.numero).toBe('CF-T-005/2026');
    anexos(740, ['contrato_assinado', 'nfe', 'nfse', 'comprovante_parcela1']);
    const sem2 = await post('/jornada-ep/obra/740/etapa', {});
    expect(sem2.body.faltam.map((f: any) => f.id)).toEqual(['dia_zero']);
    const ok = await post('/jornada-ep/obra/740/etapa', { dia_zero: '2026-12-14' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.obra.cronograma).toMatchObject({ com_datas: true, dia_zero: '2026-12-14', material_ate: '2027-01-06', montagem_ate: '2027-01-20' });
    expect(estadoGravado('740')!.dia_zero).toBe('2026-12-14');
  });
  it('percorre as 7 etapas: a 4 cobra compra e materiais; parcelas a cobrar nos marcos (4 e 6), garantia de 24 meses e pós-venda no fim', async () => {
    await ate1();
    await post('/contratos/numero', { prefixo: 'CF', inicial: 'T', ano: 2026, chave: '740' });
    anexos(740, ['contrato_assinado', 'nfe', 'nfse', 'comprovante_parcela1', 'parecer_acesso', 'pedido_compra', 'instalacao', 'teste_recarga', 'termo_entrega']);   // ainda sem as fotos do material
    const passo = async (corpo: object = {}, auth = NILCE) => { const x = await post('/jornada-ep/obra/740/etapa', corpo, auth); expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body.obra; };
    const marcar = async (id: string, texto?: string, auth = DIEGO) => expect((await post('/jornada-ep/obra/740/checklist', { id, feito: true, ...(texto ? { texto } : {}) }, auth)).status).toBe(200);
    const faltam = async (corpo: object = {}, auth = DIEGO) => { const x = await post('/jornada-ep/obra/740/etapa', corpo, auth); expect(x.status).toBe(409); return x.body.faltam.map((f: any) => f.id); };
    const sit = async () => (await obra('740', THIAGO)).parcelas.map((p: any) => p.situacao);   // só o ADM vê a situação das parcelas
    await passo({ dia_zero: '2026-12-14' });   // 2 (contrato e recibo)
    await passo();                              // 3 (parecer anexado; projeto e ART não travam)
    // 4 (compra e materiais): com SÓ o lado "compra" pronto, o lado "materiais" ainda trava
    await marcar('compra_carregador'); await marcar('compra_padrao');
    expect(await faltam()).toEqual(['fotos_material', 'registro_entrega_material']);
    anexos(740, ['contrato_assinado', 'nfe', 'nfse', 'comprovante_parcela1', 'parecer_acesso', 'pedido_compra', 'fotos_material', 'instalacao', 'teste_recarga', 'termo_entrega']);
    expect(await faltam()).toEqual(['registro_entrega_material']);
    await marcar('registro_entrega_material');
    const o4 = await passo();                   // 4
    expect(o4.parcelas.every((p: any) => !('situacao' in p))).toBe(true);
    expect(await sit()).toEqual(['a_cobrar', 'a_cobrar', 'futura']);   // a entrega do material dispara AQUI
    await marcar('carregador_instalado');
    const o5 = await passo();                   // 5 (montagem)
    expect(o5.etapa_atual.n).toBe(6);
    expect(await sit()).toEqual(['a_cobrar', 'a_cobrar', 'futura']);   // montagem pronta ainda não é o fim da obra
    // 6 (entrega da obra): o teste e o termo estão anexados; falta a data do termo
    expect(await faltam()).toEqual(['termo_data']);
    const o6 = await passo({ termo_entrega_em: '2026-12-14' });   // 6
    expect(await sit()).toEqual(['a_cobrar', 'a_cobrar', 'a_cobrar']);   // o fim da obra dispara na 6, SEM precisar da 7
    expect(o6.garantia).toEqual({ inicio: '2026-12-14', vence_em: '2028-12-14', meses: 24 });
    expect(o6.etapa_atual).toMatchObject({ n: 7, nome: 'Ativação e pós-venda' });
    expect(o6.situacao.tipo).not.toBe('pos_venda');
    // 7 (ativação e pós-venda): depende do recebimento, então é do ADM: quem não é ADM nem marca "conta zerada" nem conclui a etapa
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'conta_zerada', feito: true }, NILCE)).status).toBe(403);
    const sem = await post('/jornada-ep/obra/740/etapa', {}, NILCE);
    expect(sem.status).toBe(403);
    expect(sem.body).toMatchObject({ ok: false, recusa: 'so_adm' });
    expect(sem.body.faltam).toBeUndefined();   // e a recusa não conta o que falta (não revela o estado da conta)
    expect(await faltam({}, THIAGO)).toEqual(['conta_zerada']);
    await marcar('conta_zerada', undefined, THIAGO);
    const fim = await passo({}, THIAGO);        // 7
    expect(fim.situacao.tipo).toBe('pos_venda');
    expect(fim.etapa_atual).toBeNull();
    expect((await post('/jornada-ep/obra/740/etapa', {})).body.recusa).toBe('ja_concluida');
    expect((await post('/jornada-ep/obra/740/etapa', { n: 8 })).status).toBe(409);   // não existe etapa 8
  });
  it('etapa 6 pela marca "só falta a Cemig ligar": a data do termo é a da conclusão, a parcela do fim da obra vira a cobrar e a 7 pede a ligação', async () => {
    await ate1();
    // semeia o estado assinado com as etapas 2 a 5 já concluídas (o caminho até aqui é provado no teste das 7 etapas)
    const e = estadoGravado('740')!;
    for (let n = 2; n <= 5; n++) e.etapas[String(n)] = { concluida_em: AGORA, por: 'carga' };
    const n = normalizarEstadoEp('740', e)!;
    h.linhas.set('jornada_ep:740', { updated_at: 'j1', value: jsonb({ ...n, sig: assinarEstadoEp('740', n) }) as any });
    anexos(740, ['teste_recarga']);
    expect((await post('/jornada-ep/obra/740/etapa', {})).body.faltam.map((f: any) => f.id)).toEqual(['termo_entrega', 'termo_data']);
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'so_falta_cemig', feito: true })).status).toBe(200);
    const ok = await post('/jornada-ep/obra/740/etapa', {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.obra.garantia).toMatchObject({ inicio: '2026-12-14', vence_em: '2028-12-14' });
    expect((await obra('740', THIAGO)).parcelas.map((p: any) => p.situacao)).toEqual(['a_cobrar', 'a_cobrar', 'a_cobrar']);
    expect((await post('/jornada-ep/obra/740/etapa', {}, THIAGO)).body.faltam.map((f: any) => f.id)).toEqual(['cemig_ligada', 'conta_zerada']);
  });
  it('os anexos opcionais (documento do contratante, conta de luz, projeto e ART) nunca travam o Concluir, com ou sem arquivo', async () => {
    await ate1();   // a etapa 1 fechou sem documento_titular nem conta_luz
    const o = await obra('740');
    expect(o.etapas[0].concluida).toBe(true);
    expect(o.etapas[2].itens.filter((i: any) => i.opcional && i.tipo === 'anexo').map((i: any) => i.id)).toEqual(['projeto', 'art']);
    anexos(740, ['documento_titular', 'conta_luz', 'projeto', 'art']);
    const o2 = await obra('740');
    expect(o2.etapas[2].itens.filter((i: any) => i.tipo === 'anexo').map((i: any) => [i.id, i.feito])).toEqual([['parecer_acesso', false], ['projeto', true], ['art', true]]);
    expect(o2.etapas[2].faltam).toEqual(['parecer_acesso']);
  });
});

describe('privacidade do recebimento: quem não é ADM não deduz recebido, a receber nem a cobrar', () => {
  const COM_RECEBIMENTO = async (): Promise<void> => {
    await ate1();
    expect((await post('/jornada-ep/obra/740/parcela/0/receber', { data: '2026-12-12', valor_centavos: 6_900_000 }, THIAGO)).status).toBe(200);
    expect((await post('/jornada-ep/obra/740/parcela/1/receber', {}, THIAGO)).status).toBe(200);
    expect((await post('/jornada-ep/obra/740/parcela/1/desfazer', {}, THIAGO)).status).toBe(200);
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'conta_zerada', feito: true }, THIAGO)).status).toBe(200);
  };
  it('detalhe: parcelas sem `situacao`, histórico sem recebeu/desfez_recebimento, sem `conta_zerada` em itens, faltam e checklist; o ADM continua vendo tudo', async () => {
    await COM_RECEBIMENTO();
    const adm = await obra('740', THIAGO);
    expect(adm.parcelas.map((p: any) => p.situacao)).toEqual(['recebida', 'futura', 'futura']);
    expect(adm.historico.map((x: any) => x.acao)).toEqual(expect.arrayContaining(['recebeu', 'desfez_recebimento']));
    expect(adm.checklist).toHaveProperty('conta_zerada');
    expect(adm.etapas[6].itens.map((i: any) => i.id)).toContain('conta_zerada');
    expect(adm.etapas[6]).toMatchObject({ so_adm: true });
    expect(adm.dinheiro).toBeDefined();
    for (const quem of [DIEGO, NILCE]) {
      const o = await obra('740', quem);
      for (const p of o.parcelas) { expect(p).not.toHaveProperty('situacao'); expect(p).not.toHaveProperty('recebida_em'); expect(p).not.toHaveProperty('valor_recebido_centavos'); }
      for (const p of o.venda.parcelas) { expect(p).not.toHaveProperty('recebida_em'); expect(p).not.toHaveProperty('valor_recebido_centavos'); }
      expect(o.historico.map((x: any) => x.acao)).not.toContain('recebeu');
      expect(o.historico.map((x: any) => x.acao)).not.toContain('desfez_recebimento');
      expect(o.checklist).not.toHaveProperty('conta_zerada');
      expect(o.etapas[6].itens.map((i: any) => i.id)).not.toContain('conta_zerada');
      expect(o.etapas[6].faltam).not.toContain('conta_zerada');
      expect(o.pode).toMatchObject({ receber: false, cancelar: false });
      expect(o).not.toHaveProperty('dinheiro');
      const txt = JSON.stringify(o);
      for (const proibido of ['6900000', '2026-12-12', '"recebida"', '"a_cobrar"', '"cancelada":"', 'desfez_recebimento', '"recebeu"']) expect(txt, proibido).not.toContain(proibido);
    }
  });
  it('venda (PUT): a resposta de quem não é ADM não traz recebimento nem `conta_zerada`; o histórico não vem nessa rota', async () => {
    await COM_RECEBIMENTO();
    const p = await put('/jornada-ep/obra/740/venda', { cidade: 'Araguari' }, DIEGO);
    expect(p.status).toBe(200);
    for (const x of p.body.venda.parcelas) { expect(x).not.toHaveProperty('recebida_em'); expect(x).not.toHaveProperty('valor_recebido_centavos'); expect(x).not.toHaveProperty('situacao'); }
    expect(p.body.etapas[6].itens.map((i: any) => i.id)).not.toContain('conta_zerada');
    expect(p.body.etapas[6].faltam).not.toContain('conta_zerada');
    expect(p.body).not.toHaveProperty('historico');
    const txt = JSON.stringify(p.body);
    for (const proibido of ['6900000', '2026-12-12', '"recebida"', '"a_cobrar"']) expect(txt, proibido).not.toContain(proibido);
    const adm = await put('/jornada-ep/obra/740/venda', { cidade: 'Araguari' }, THIAGO);
    expect(adm.body.venda.parcelas[0]).toMatchObject({ recebida_em: '2026-12-12', valor_recebido_centavos: 6_900_000 });
    expect(adm.body.etapas[6].itens.map((i: any) => i.id)).toContain('conta_zerada');
  });
  it('as outras respostas de quem não é ADM também saem sem recebimento: marcar item, espera e a lista', async () => {
    await COM_RECEBIMENTO();
    const m = await post('/jornada-ep/obra/740/checklist', { id: 'cemig_ja_liberada', feito: true, texto: 'ref 1' }, NILCE);
    const e = await post('/jornada-ep/obra/740/espera', { motivo: 'cliente' }, NILCE);
    for (const r of [m, e]) {
      expect(r.status).toBe(200);
      expect(r.body.obra.parcelas.every((p: any) => !('situacao' in p))).toBe(true);
      expect(r.body.obra.historico.map((x: any) => x.acao)).not.toContain('recebeu');
      expect(r.body.obra.checklist).not.toHaveProperty('conta_zerada');
    }
    const lista = await get('/jornada-ep/lista', DIEGO);
    const txt = JSON.stringify(lista.body);
    expect(lista.body).not.toHaveProperty('resumo');
    expect(lista.body.linhas[0]).not.toHaveProperty('dinheiro');
    for (const proibido of ['6900000', 'recebid', 'a_cobrar', 'a_receber']) expect(txt, proibido).not.toContain(proibido);
  });
  it('histórico: a marca e a desmarca de "conta zerada" feitas pelo ADM não aparecem para quem não é ADM (detalhe, marcar item e espera); as dos outros itens aparecem; o ADM vê tudo', async () => {
    await ate1();
    const seed = estadoGravado('740')!;
    for (let n = 2; n <= 6; n++) seed.etapas[String(n)] = { concluida_em: AGORA, por: 'carga' };
    // linha ANTIGA (sem `item`) de marca na etapa 7: sai para a equipe, porque não dá para saber qual item era
    seed.historico = [...seed.historico, { em: AGORA, por: 'thiago', acao: 'marca', etapa: 7 }];
    const n = normalizarEstadoEp('740', seed)!;
    h.linhas.set('jornada_ep:740', { updated_at: 'j1', value: jsonb({ ...n, sig: assinarEstadoEp('740', n) }) as any });
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'conta_zerada', feito: true }, THIAGO)).status).toBe(200);
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'conta_zerada', feito: false }, THIAGO)).status).toBe(200);
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'nexus_ativa', feito: true }, DIEGO)).status).toBe(200);   // item da mesma etapa, aberto à equipe
    const gravado = estadoGravado('740')!;
    expect(gravado.historico.filter((x) => x.acao === 'marca').map((x) => x.item)).toEqual([undefined, 'conta_zerada', 'conta_zerada', 'nexus_ativa']);   // a chave do item é gravada (e sobrevive à assinatura)
    const linhas = (o: any) => o.historico.filter((x: any) => x.acao === 'marca').map((x: any) => [x.por, x.etapa, x.item]);
    expect(linhas(await obra('740', THIAGO))).toEqual([['thiago', 7, undefined], ['thiago', 7, 'conta_zerada'], ['thiago', 7, 'conta_zerada'], ['diego', 7, 'nexus_ativa']]);
    for (const quem of [DIEGO, NILCE]) {
      expect(linhas(await obra('740', quem))).toEqual([['diego', 7, 'nexus_ativa']]);
    }
    const resp = await post('/jornada-ep/obra/740/espera', { motivo: 'cliente' }, NILCE);
    expect(resp.body.obra.historico.some((x: any) => x.item === 'conta_zerada' || x.por === 'thiago')).toBe(false);
    // concluir a etapa 7 (ADM) continua visível: o estado "concluída" a equipe já enxerga
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'conta_zerada', feito: true }, THIAGO)).status).toBe(200);
    expect((await post('/jornada-ep/obra/740/etapa', {}, THIAGO)).status).toBe(200);
    const fim = await obra('740', DIEGO);
    expect(fim.etapas[6].concluida).toBe(true);
    expect(fim.historico.some((x: any) => x.acao === 'concluir' && x.etapa === 7)).toBe(true);
    expect(fim.historico.some((x: any) => x.item === 'conta_zerada')).toBe(false);
  });
  it('conta zerada e a etapa 7 são só do ADM: não-ADM recebe 403 (marcar e concluir); o ADM faz', async () => {
    await ate1();
    const seed = estadoGravado('740')!;
    for (let n = 2; n <= 6; n++) seed.etapas[String(n)] = { concluida_em: AGORA, por: 'carga' };
    const n = normalizarEstadoEp('740', seed)!;
    h.linhas.set('jornada_ep:740', { updated_at: 'j1', value: jsonb({ ...n, sig: assinarEstadoEp('740', n) }) as any });
    const marca = await post('/jornada-ep/obra/740/checklist', { id: 'conta_zerada', feito: true }, DIEGO);
    expect(marca.status).toBe(403);
    expect(marca.body).toMatchObject({ ok: false, recusa: 'so_adm', error: 'Só o administrador faz isto.' });
    expect(estadoGravado('740')!.checklist.conta_zerada).toBeUndefined();
    expect((await post('/jornada-ep/obra/740/etapa', {}, DIEGO)).status).toBe(403);
    expect((await obra('740', DIEGO)).pode.concluir).toBe(false);
    expect((await obra('740', THIAGO)).pode.concluir).toBe(true);
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'conta_zerada', feito: true }, THIAGO)).status).toBe(200);
    expect((await post('/jornada-ep/obra/740/etapa', {}, THIAGO)).status).toBe(200);
  });
});

describe('checklist, espera e cancelar', () => {
  it('marca e desmarca itens `marca`; id desconhecido, anexo e referência faltando dão 400; etapa concluída trava', async () => {
    await ate1();
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'nao_existe', feito: true })).status).toBe(400);
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'nfe', feito: true })).status).toBe(400);   // anexo vem do dossiê
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'cemig_ja_liberada', feito: true })).status).toBe(400);   // pede a referência
    const ok = await post('/jornada-ep/obra/740/checklist', { id: 'cemig_ja_liberada', feito: true, texto: 'contrato 0001-H' });
    expect(ok.status).toBe(200);
    expect(estadoGravado('740')!.checklist.cemig_ja_liberada).toMatchObject({ por: 'diego', texto: 'contrato 0001-H' });
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'cemig_ja_liberada', feito: false })).status).toBe(200);
    expect(estadoGravado('740')!.checklist.cemig_ja_liberada).toBeUndefined();
    // com a etapa 3 já concluída (estado semeado), marcar item dela é recusado
    const e = estadoGravado('740')!;
    for (const k of ['2', '3']) e.etapas[k] = { concluida_em: AGORA, por: 'carga' };
    const n = normalizarEstadoEp('740', e)!;
    h.linhas.set('jornada_ep:740', { updated_at: 'j1', value: jsonb({ ...n, sig: assinarEstadoEp('740', n) }) as any });
    const feita3 = await post('/jornada-ep/obra/740/checklist', { id: 'cemig_ja_liberada', feito: true, texto: 'contrato 0001-H' });
    expect(feita3.status).toBe(409);
    expect(feita3.body.recusa).toBe('etapa_concluida');
    // as marcas "sem FV" e "sem carport" saíram do catálogo: id desconhecido
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'sem_fv', feito: true })).status).toBe(400);
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'sem_carport', feito: true })).status).toBe(400);
  });
  it('espera pausa o atraso e retomar volta a contar; motivo inválido dá 400', async () => {
    await post('/jornada-ep/740/vendido', {});
    expect((await post('/jornada-ep/obra/740/espera', { motivo: 'sol' })).status).toBe(400);
    const e = await post('/jornada-ep/obra/740/espera', { motivo: 'cemig' });
    expect(e.status).toBe(200);
    expect(e.body.obra.espera).toMatchObject({ motivo: 'cemig', por: 'diego' });
    expect(e.body.obra.situacao.tipo).toBe('esperando');
    const v = await post('/jornada-ep/obra/740/espera', { retomar: true });
    expect(v.body.obra.espera).toBeNull();
    expect(v.body.obra.situacao.tipo).toBe('em_dia');
  });
  it('cancelar e descancelar são do ADM, com motivo; cancelada não conclui nem marca', async () => {
    await post('/jornada-ep/740/vendido', {});
    expect((await post('/jornada-ep/obra/740/cancelar', { motivo: 'desistiu' }, DIEGO)).status).toBe(403);
    expect((await post('/jornada-ep/obra/740/cancelar', { motivo: 'x' }, THIAGO)).status).toBe(400);
    const c = await post('/jornada-ep/obra/740/cancelar', { motivo: 'cliente desistiu' }, THIAGO);
    expect(c.status).toBe(200);
    expect(c.body.obra.situacao.tipo).toBe('cancelada');
    expect((await post('/jornada-ep/obra/740/etapa', {})).body.recusa).toBe('cancelada');
    expect((await post('/jornada-ep/obra/740/checklist', { id: 'compra_carregador', feito: true })).status).toBe(409);
    expect((await post('/jornada-ep/obra/740/descancelar', { motivo: 'voltou' }, DIEGO)).status).toBe(403);
    expect((await post('/jornada-ep/obra/740/descancelar', { motivo: 'voltou' }, THIAGO)).body.obra.cancelada).toBeNull();
  });
});

describe('a lista', () => {
  it('o dinheiro (total e parcelas a cobrar) vai SÓ para o ADM', async () => {
    await ate1();
    await post('/jornada-ep/1321/vendido', {});
    const naoAdm = await get('/jornada-ep/lista', DIEGO);
    expect(naoAdm.status).toBe(200);
    expect(naoAdm.body.linhas).toHaveLength(2);
    for (const l of naoAdm.body.linhas) expect(l).not.toHaveProperty('dinheiro');
    expect(JSON.stringify(naoAdm.body)).not.toContain('10000000');
    const adm = await get('/jornada-ep/lista', THIAGO);
    const l740 = adm.body.linhas.find((l: any) => l.chave === '740');
    expect(l740).toMatchObject({ cliente: 'Posto Exemplo Ltda', cidade: 'Uberlândia', etapa: { n: 2, nome: 'Contrato e recibo' }, situacao: 'em_dia', consultor: 'Thiago' });
    expect(l740.dinheiro).toEqual({ total_centavos: 10_000_000, a_cobrar_centavos: 7_000_000, recebido_centavos: 0, a_receber_centavos: 10_000_000 });
    const l1321 = adm.body.linhas.find((l: any) => l.chave === '1321');
    expect(l1321).toMatchObject({ cliente: 'Cliente Inventado', etapa: { n: 1 }, consultor: 'Diego' });
  });
  it('atrasada quando passa do prazo da etapa', async () => {
    await post('/jornada-ep/740/vendido', {});
    vi.setSystemTime(new Date('2026-12-18T15:00:00.000Z'));
    const l = (await get('/jornada-ep/lista')).body.linhas[0];
    expect(l).toMatchObject({ situacao: 'atrasada', vence: '2026-12-16', dias_atraso: 2 });
  });
});

describe('carga de venda antiga (só ADM, só por card)', () => {
  const corpo = {
    card: 1321, vendido_em: '2026-10-01',
    venda: { ...VENDA, prazos: null, co_contratante: { nome: 'Maria', cpf: '529.982.247-25' }, contratante: { ...VENDA.contratante, cnpj: '529.982.247-25' },
      valores: { total_centavos: 5_000_000, equipamento_centavos: null, mao_obra_centavos: null },
      parcelas: [{ pct: 10, gatilho: 'assinatura' }, { pct: 60, gatilho: 'emissao_nf' }, { pct: 30, gatilho: 'fim_obra' }] },
    etapas: [{ n: 1, em: '2026-10-05' }, { n: 2, em: '2026-10-20' }],
    checklist: ['cemig_ja_liberada'],
    dia_zero: '2026-10-20', numero_contrato: 'CF-T-002/2026',
  };
  const erro = async (mut: object, msg: RegExp, auth = THIAGO): Promise<void> => {
    const x = await post('/jornada-ep/carga', { ...corpo, ...mut }, auth);
    expect(x.status, JSON.stringify(x.body)).toBe(400);
    expect(String(x.body.error ?? x.body.erro)).toMatch(msg);
    expect([...h.linhas.values()].some((l) => l.value?.origem === 'carga')).toBe(false);   // nada gravado
  };
  it('não-ADM recebe 403; ADM abre pela carga sem passar pelo portão, com `por: carga`', async () => {
    expect((await post('/jornada-ep/carga', corpo, DIEGO)).status).toBe(403);
    expect(h.linhas.has('jornada_ep:1321')).toBe(false);
    const ok = await post('/jornada-ep/carga', corpo, THIAGO);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const e = estadoGravado('1321')!;
    expect(e).toMatchObject({ origem: 'carga', dia_zero: '2026-10-20', numero_contrato: 'CF-T-002/2026', vendido_em: '2026-10-01T15:00:00.000Z' });
    expect(e.etapas['1']).toEqual({ concluida_em: '2026-10-05T15:00:00.000Z', por: 'carga' });
    expect(e.checklist.cemig_ja_liberada.por).toBe('carga');
    const o = await obra('1321', THIAGO);
    expect(o.etapa_atual.n).toBe(3);
    expect(o.prazo_conforme_contrato).toBe(true);
    expect(o.cronograma).toBeNull();
    expect(o.parcelas.map((p: any) => [p.gatilho, p.situacao])).toEqual([['assinatura', 'a_cobrar'], ['emissao_nf', 'a_cobrar'], ['fim_obra', 'futura']]);
    expect(o.venda.co_contratante).toEqual({ nome: 'Maria', cpf: '529.982.247-25' });
    expect(o.situacao.tipo).toBe('em_dia');   // contrato em dias corridos: etapas 4 e 5 sem prazo automático
  });
  it('carga por ficha está DESLIGADA (400): a jornada E-<n> leria o dossiê do card <n>', async () => {
    const x = await post('/jornada-ep/carga', { ...corpo, card: undefined, ficha: 6 }, THIAGO);
    expect(x.status).toBe(400);
    expect(x.body.erro).toBe('carga por ficha desligada: use o card');
    expect((await post('/jornada-ep/carga', { ...corpo, ficha: 6 }, THIAGO)).body.erro).toBe('carga por ficha desligada: use o card');
    expect([...h.linhas.keys()].some((k) => k.startsWith('jornada_ep:'))).toBe(false);
  });
  it('não sobrescreve jornada que já existe; exige card, etapas seguidas e itens válidos', async () => {
    await post('/jornada-ep/1321/vendido', {});
    expect((await post('/jornada-ep/carga', corpo, THIAGO)).status).toBe(409);
    await erro({ card: undefined }, /card/);
    await erro({ card: 740, etapas: [{ n: 2, em: '2026-10-05' }] }, /seguidas/);
    await erro({ card: 740, checklist: ['nfe'] }, /checklist/);
    expect((await post('/jornada-ep/carga', { ...corpo, card: 500 }, THIAGO)).status).toBe(409);
    await erro({ card: 740, numero_contrato: 'qualquer' }, /número/);
  });
  it('datas: as etapas não andam para trás, não são anteriores à venda, e o vendido_em é obrigatório com etapas', async () => {
    await erro({ etapas: [{ n: 1, em: '2026-10-20' }, { n: 2, em: '2026-10-05' }] }, /etapa 2.*anterior à da etapa 1/);
    await erro({ etapas: [{ n: 1, em: '2026-09-30' }] }, /etapa 1.*anterior à venda \(2026-10-01\)/);
    await erro({ vendido_em: undefined }, /vendido_em/);
    await erro({ vendido_em: '2027-01-01' }, /depois de hoje/);
    const mesmoDia = await post('/jornada-ep/carga', { ...corpo, etapas: [{ n: 1, em: '2026-10-05' }, { n: 2, em: '2026-10-05' }] }, THIAGO);
    expect(mesmoDia.status).toBe(200);   // mesmo dia vale
  });
  it('dia zero da carga: nem antes da venda nem depois de hoje', async () => {
    await erro({ dia_zero: '2026-09-30' }, /dia zero.*antes da venda/);
    await erro({ dia_zero: '2026-12-20' }, /dia zero.*depois de hoje/);
  });
});

describe('número do contrato (sequência no servidor)', () => {
  it('começa em CF-T-005/2026 (piso 4) e a sequência é uma só por tipo e ano: a inicial entra só no rótulo', async () => {
    expect(PISO_NUMERO['CF:2026']).toBe(4);
    expect((await post('/contratos/numero', { prefixo: 'CF', inicial: 'T', ano: 2026 })).body.numero).toBe('CF-T-005/2026');
    expect((await post('/contratos/numero', { prefixo: 'CF', inicial: 'D', ano: 2026 })).body.numero).toBe('CF-D-006/2026');
    expect((await post('/contratos/numero', { prefixo: 'cf', inicial: 't', ano: 2026 })).body.numero).toBe('CF-T-007/2026');   // caixa é normalizada
    expect((await post('/contratos/numero', { prefixo: 'CF', inicial: 'T', ano: 2027 })).body.numero).toBe('CF-T-001/2027');   // outro ano, outra sequência
    expect((await post('/contratos/numero', { prefixo: 'EP', inicial: 'T', ano: 2026 })).body.numero).toBe('EP-T-001/2026');   // outro tipo
  });
  it('dois pedidos ao mesmo tempo nunca recebem o mesmo número (conflito 23505 tenta o próximo)', async () => {
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => post('/contratos/numero', { prefixo: 'CF', inicial: 'DT'[i % 2], ano: 2026 })));
    const nums = rs.map((x) => x.body.numero as string);
    expect(rs.every((x) => x.status === 200)).toBe(true);
    expect(new Set(nums.map((n) => n.split('-')[2])).size).toBe(6);   // 005 a 010, sem repetir
    expect(nums.map((n) => Number(n.split('-')[2].slice(0, 3))).sort((a, b) => a - b)).toEqual([5, 6, 7, 8, 9, 10]);
  });
  it('se o número seguinte já foi emitido por outro caminho, pula para o próximo livre', async () => {
    h.linhas.set('ctr_num:CF:2026:005', { value: { numero: 'CF-T-005/2026' }, updated_at: 'x' });
    h.linhas.set('ctr_num:CF:2026:006', { value: { numero: 'CF-T-006/2026' }, updated_at: 'x' });
    expect((await post('/contratos/numero', { prefixo: 'CF', inicial: 'T', ano: 2026 })).body.numero).toBe('CF-T-007/2026');
  });
  it('com a chave da jornada grava `numero_contrato` e devolve o MESMO número no pedido seguinte (não queima número)', async () => {
    await post('/jornada-ep/740/vendido', {});
    const a = await post('/contratos/numero', { prefixo: 'CF', inicial: 'T', ano: 2026, chave: '740' });
    expect(a.body).toMatchObject({ numero: 'CF-T-005/2026', jornada: true, gravado: true });
    expect(estadoGravado('740')!.numero_contrato).toBe('CF-T-005/2026');
    const b = await post('/contratos/numero', { prefixo: 'CF', inicial: 'T', ano: 2026, chave: '740' });
    expect(b.body).toMatchObject({ numero: 'CF-T-005/2026', ja_tinha: true });
    expect((await post('/contratos/numero', { prefixo: 'CF', inicial: 'T', ano: 2026 })).body.numero).toBe('CF-T-006/2026');
  });
  it('chave sem jornada devolve o número sem gravar; pedido torto dá 400; sem login 401', async () => {
    const a = await post('/contratos/numero', { prefixo: 'CF', inicial: 'T', ano: 2026, chave: '741' });
    expect(a.body).toMatchObject({ ok: true, numero: 'CF-T-005/2026', jornada: false });
    for (const corpo of [{}, { prefixo: 'C', inicial: 'T', ano: 2026 }, { prefixo: 'CF', inicial: 'TT', ano: 2026 }, { prefixo: 'CF', inicial: 'T', ano: 1999 }, { prefixo: 'CF', inicial: 'T', ano: 2026, chave: 'abc' }]) {
      expect((await post('/contratos/numero', corpo)).status, JSON.stringify(corpo)).toBe(400);
    }
    expect((await request(app).post('/gerador/contratos/numero').send({ prefixo: 'CF', inicial: 'T', ano: 2026 })).status).toBe(401);
  });
});
