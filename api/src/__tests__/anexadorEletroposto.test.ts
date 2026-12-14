import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';

// ANEXADOR do ELETROPOSTO (14/12/2026): a mesma fila `a_conferir`, o mesmo classificador (só sugere) e o mesmo `mover-lote` da jornada solar, agora na linha `eletroposto`.
// O que se prova: o catálogo tem a fila, os tipos sugeridos são os do eletroposto (inclusive os 7 da jornada), "Outros" leva o nome digitado, e NADA de Trello, número da
// obra, leitura de cadastro nem portão roda. Tudo simulado (login, os dois bancos, os buckets e a Anthropic; nada sai para a rede). Dados inventados.

type Entrada = { erro?: unknown; saida?: unknown; parada?: string };
const h = vi.hoisted(() => ({
  usuarios: {} as Record<string, string>,
  cards: [] as Array<Record<string, unknown>>,
  linhas: new Map<string, { value: unknown; updated_at: string }>(),
  objetos: new Map<string, Buffer>(),
  cad: new Map<string, Buffer>(),
  tique: 0,
  /** Quantas gravações (update) a linha dos documentos da venda 301 recebeu. */
  gravDocs: 0,
  ia: { fila: [] as Entrada[], chamadas: [] as Array<{ corpo: any; opcoes: any }> },
  logs: [] as unknown[][],
  /** Ganchos: os arquivos que a leitura automática recebeu, os cards do Trello automático e as chamadas do portão. */
  leituras: [] as string[],
  disparos: [] as number[],
  portoes: [] as unknown[],
  /** Obra fechada para a IA (`obraAbertaParaIa` falso) e as tentativas de número da obra. */
  obraFechada: false,
  numeros: [] as number[],
}));

vi.mock('../services/gerador/leituraGravacao', async (orig) => {
  const real = await orig<typeof import('../services/gerador/leituraGravacao')>();
  return { ...real, obraAbertaParaIa: async () => !h.obraFechada };
});
vi.mock('../routes/geradorJornadaNumero', async (orig) => {
  const real = await orig<typeof import('../routes/geradorJornadaNumero')>();
  return { ...real, tentarNumeroDaJornada: async (card: { id: number }) => { h.numeros.push(card.id); return { ok: true as const, codigo: '777', acao: 'ja_ligada' as const }; } };
});

vi.mock('../routes/geradorJornadaTrelloAuto', () => ({
  tentarTrelloAutomatico: async (card: { id: number }) => { h.disparos.push(card.id); return { acao: 'nao_pronto', falta: [] }; },
  dispararTrelloAutomatico: () => undefined,
}));
vi.mock('../services/gerador/jornadaDinheiroBanco', async (orig) => {
  const real = await orig<typeof import('../services/gerador/jornadaDinheiroBanco')>();
  const { AJUSTES_PADRAO } = await import('../services/gerador/jornadaDinheiro');
  // O dinheiro da obra fechado (`dinheiro_aberto: false`): só ADM, Giovanna e o vendedor do card veem o valor.
  return { ...real, lerAjustes: async () => ({ ajustes: { ...AJUSTES_PADRAO, dinheiro_aberto: false }, valido: true, versao: null }) };
});
vi.mock('../routes/geradorJornadaSincronia', () => ({
  sincronizarAposAnexo: async (_ctx: unknown, ids: unknown) => { h.portoes.push(ids); },
}));
vi.mock('../services/gerador/cadastroLeituraAuto', async (orig) => {
  const real = await orig<typeof import('../services/gerador/cadastroLeituraAuto')>();
  return { ...real, lerCadastroAutomatico: async (g: { arquivoId: string }) => { h.leituras.push(g.arquivoId); return { acao: 'nada' as const }; } };
});
vi.mock('../utils/logger', () => ({
  logger: {
    error: (...a: unknown[]) => { h.logs.push(a); }, warn: (...a: unknown[]) => { h.logs.push(a); }, info: (...a: unknown[]) => { h.logs.push(a); },
  },
}));
vi.mock('../utils/anthropicClient', () => ({
  novoAnthropic: () => ({
    messages: {
      stream: (corpo: any, opcoes: unknown) => {
        h.ia.chamadas.push({ corpo, opcoes });
        const e = h.ia.fila.shift() ?? { erro: new Error('fila vazia') };
        return {
          finalMessage: async () => {
            if (e.erro) throw e.erro;
            return { stop_reason: e.parada ?? 'end_turn', content: [{ type: 'text', text: JSON.stringify(e.saida) }] };
          },
        };
      },
    },
  }),
}));

function consulta(linhas: Array<Record<string, any>>) {
  const f: Record<string, unknown> = {};
  const b: any = {
    eq: (c: string, v: unknown) => { f[c] = v; return b; },
    like: () => b,
    order: () => b,
    in: async () => ({ data: [], error: null }),
    range: async () => ({ data: linhas.filter((r) => Object.entries(f).every(([c, v]) => r[c] === v)), error: null }),
    maybeSingle: async () => ({ data: linhas.filter((r) => Object.entries(f).every(([c, v]) => r[c] === v))[0] ?? null, error: null }),
  };
  return b;
}
vi.mock('../utils/supabaseGerador', () => ({
  geradorComServiceKey: false,
  supabaseGerador: {
    auth: {
      getUser: vi.fn(async (token: string) => {
        const email = h.usuarios[token];
        return email
          ? { data: { user: { email, email_confirmed_at: '2026-01-01T00:00:00Z' } }, error: null }
          : { data: { user: null }, error: { message: 'jwt' } };
      }),
    },
    from: (tabela: string) => {
      if (tabela === 'agendamentos') return { select: () => consulta(h.cards) };
      if (tabela === 'propostas') return { select: () => consulta([]) };
      throw new Error(`tabela inesperada: ${tabela}`);
    },
  },
}));
vi.mock('../utils/supabase', () => ({
  supabase: {
    storage: {
      getBucket: async (nome: string) => ({
        data: nome === 'cadastros-venda'
          ? { public: false, file_size_limit: 262144, allowed_mime_types: ['application/json'] }
          : { public: false, file_size_limit: 10485760, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] },
        error: null,
      }),
      createBucket: async () => ({ data: {}, error: null }),
      updateBucket: async () => ({ data: {}, error: null }),
      from: (nome: string) => {
        const cadastro = nome === 'cadastros-venda';
        const mapa = cadastro ? h.cad : h.objetos;
        return {
          info: async (p: string) => {
            const t = mapa.get(p);
            return t === undefined
              ? { data: null, error: { message: 'Object not found', statusCode: '404' } }
              : { data: { id: 'o1', name: p, size: t.length, contentType: cadastro ? 'application/json' : p.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg' }, error: null };
          },
          download: async (p: string) => {
            const t = mapa.get(p);
            return t === undefined
              ? { data: null, error: { message: '{}', status: 400 } }
              : { data: { text: async () => t.toString('utf8'), arrayBuffer: async () => t.buffer.slice(t.byteOffset, t.byteOffset + t.byteLength) }, error: null };
          },
          upload: async (p: string, corpo: Buffer) => { mapa.set(p, Buffer.from(corpo)); return { data: { path: p }, error: null }; },
          remove: async (ps: string[]) => { for (const p of ps) mapa.delete(p); return { data: [], error: null }; },
          list: async () => ({ data: [], error: null }),
          createSignedUploadUrl: async (p: string) => ({ data: { signedUrl: 'https://up.test/u?x=1', token: 'tok-1', path: p }, error: null }),
          createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://bytes.test/${encodeURIComponent(p)}` }, error: null }),
          createSignedUrls: async (ps: string[]) => ({
            data: ps.map((p) => (mapa.has(p) ? { path: p, signedUrl: `https://docs.test/${p}`, error: null } : { path: p, signedUrl: null, error: 'Object not found' })),
            error: null,
          }),
        };
      },
    },
    from: (tabela: string) => {
      if (tabela !== 'system_state') throw new Error(`tabela inesperada: ${tabela}`);
      const stamp = () => `2026-12-05T12:00:00.${String(++h.tique).padStart(6, '0')}+00:00`;
      return {
        select: () => {
          const b: any = {
            in: async (_c: string, chaves: string[]) => ({
              data: chaves.filter((k) => h.linhas.has(k)).map((k) => ({ key: k, value: h.linhas.get(k)!.value })), error: null,
            }),
            eq: (_c: string, k: string) => ({
              maybeSingle: async () => {
                const l = h.linhas.get(k);
                return { data: l ? { key: k, value: l.value, updated_at: l.updated_at } : null, error: null };
              },
            }),
            like: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }),
          };
          return b;
        },
        insert: async (l: { key: string; value: unknown; updated_at?: string }) => {
          if (h.linhas.has(l.key)) return { error: { code: '23505', message: 'dup' } };
          h.linhas.set(l.key, { value: l.value, updated_at: l.key.startsWith('cadastro_trava:') ? String(l.updated_at) : stamp() });
          return { error: null };
        },
        upsert: async (l: { key: string; value: unknown }) => { h.linhas.set(l.key, { value: l.value, updated_at: stamp() }); return { error: null }; },
        delete: () => ({
          eq: (_c: string, k: string) => ({
            eq: (_c2: string, v: string) => ({
              select: async () => {
                const l = h.linhas.get(k);
                if (!l || l.updated_at !== v) return { data: [], error: null };
                h.linhas.delete(k);
                return { data: [{ key: k }], error: null };
              },
            }),
          }),
        }),
        update: (novo: { value: unknown; updated_at: string }) => ({
          eq: (_c: string, k: string) => {
            const faz = (ok: (l: { updated_at: string }) => boolean) => ({
              select: async () => {
                const l = h.linhas.get(k);
                if (!l || !ok(l)) return { data: [], error: null };
                if (k === 'docs_cliente:eletroposto:301') h.gravDocs++;
                h.linhas.set(k, { value: novo.value, updated_at: stamp() });
                return { data: [{ key: k }], error: null };
              },
            });
            return { eq: (_c2: string, v: string) => faz((l) => l.updated_at === v), is: () => faz(() => false) };
          },
        }),
      };
    },
  },
}));


import { mountClientes, limparCacheClientes } from '../routes/geradorClientes';
import { mountClientesDocs } from '../routes/geradorClientesDocs';
import { limparCacheBucketDocs } from '../services/gerador/docsClienteBanco';
import { limparCacheBucketCadastros } from '../services/gerador/cadastroVendaBanco';
import { invalidarCachesHub, reiniciarLogsDoHub } from '../services/gerador/vendaSolarHub';
import { SLOTS_LIDOS } from '../services/gerador/cadastroVendaLeitura';
import { CATALOGO, SLOT_A_CONFERIR, SLOTS_JORNADA_EP, SLOTS_FORA_DO_RELATORIO, slotsDoRegistro, type ArquivoDoc } from '../services/gerador/docsCliente';
import { montarCandidatos, sistemaDoAnexador, DESCRICAO_DOS_ITENS_EP } from '../services/gerador/anexador';
import { itensDaEtapa } from '../services/gerador/jornadaEletroposto';
import { estadoNovo, vendaVazia } from '../services/gerador/jornadaEletropostoTipos';

const r = Router();
mountClientes(r);
mountClientesDocs(r);
const app = express();
app.use(express.json());
app.use('/gerador', r);

const NILCE = 'Bearer tk-nilce';   // vendedora do card 301
const CARLA = 'Bearer tk-carla';   // sem posse
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PDF = Buffer.from('%PDF-1.4\nnota de teste\n%%EOF');
const CHAVE = 'docs_cliente:eletroposto:301';

const idDe = (i: number): string => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;
const uuid = (i: number): string => `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, '0')}`;
const get = (url: string, auth = NILCE) => request(app).get(`/gerador${url}`).set('Authorization', auth);
const post = (url: string, corpo: unknown, auth = NILCE) => request(app).post(`/gerador${url}`).set('Authorization', auth).send(corpo as object);
const classificar = (ids: string[], auth = NILCE) => post('/clientes/eletroposto/301/docs/classificar', { ids }, auth);
const mover = (itens: unknown[], auth = NILCE) => post('/clientes/eletroposto/301/docs/mover-lote', { itens }, auth);

interface Semente { i: number; slot: string; mime?: string }
const semear = (arquivos: Semente[]): void => {
  h.linhas.set(CHAVE, {
    updated_at: 'd0',
    value: {
      arquivos: arquivos.map((a) => {
        const mime = a.mime ?? 'image/jpeg';
        const caminho = `eletroposto/301/${uuid(a.i)}.${mime === 'application/pdf' ? 'pdf' : 'jpg'}`;
        h.objetos.set(caminho, mime === 'application/pdf' ? PDF : JPG);
        return { id: idDe(a.i), slot: a.slot, caminho, mime, bytes: mime === 'application/pdf' ? PDF.length : JPG.length, em: '2026-12-14T10:00:00.000Z', por: 'nilce' };
      }),
      alteracoes: [], apagados: [],
    },
  });
};
const registro = () => h.linhas.get(CHAVE)!.value as { arquivos: Array<ArquivoDoc> };
const slotDe = (i: number): string | undefined => registro().arquivos.find((a) => a.id === idDe(i))?.slot;
const resposta = (slot: string, confianca = 'alta') => ({ saida: { slot, confianca } });
const nadaDaSolar = (): void => { expect(h.numeros).toEqual([]); expect(h.disparos).toEqual([]); expect(h.leituras).toEqual([]); expect(h.portoes).toEqual([]); };

beforeEach(() => {
  process.env.SOLAR_ADM = 'thiago,nilce';
  h.usuarios = { 'tk-nilce': 'nilce@irmaosnaobra.app', 'tk-carla': 'carla@irmaosnaobra.app' };
  h.cards = [{ id: 301, cliente_nome: 'Posto Exemplo', cliente_telefone: '', cidade: '', vendedor_nome: 'Nilce', created_by: 'lp_eletroposto', status: 'fechou', created_at: '2026-12-01T15:00:00.000Z' }];
  h.linhas = new Map(); h.objetos = new Map(); h.cad = new Map();
  h.tique = 0; h.gravDocs = 0;
  h.ia.fila = []; h.ia.chamadas = []; h.logs = []; h.leituras = []; h.disparos = []; h.portoes = []; h.obraFechada = false; h.numeros = [];
  process.env.SUPABASE_SERVICE_KEY = 'chave-de-servico-falsa-do-teste';
  delete process.env.CADASTRO_IA_MODELO;
  invalidarCachesHub(); reiniciarLogsDoHub();
  limparCacheClientes(); limparCacheBucketDocs(); limparCacheBucketCadastros();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-14T15:00:00.000Z'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); delete process.env.SOLAR_ADM; });

describe('catálogo do eletroposto com a fila a_conferir', () => {
  it('tem a fila "Para conferir" (vários, sem obrigação) e a venda solar e a linha antiga `solar` seguem como estavam', () => {
    expect(CATALOGO.eletroposto.find((i) => i.chave === SLOT_A_CONFERIR)).toMatchObject({ rotulo: 'Para conferir', aceita: 'ambos', varios: true, obrigatorio: false });
    expect(CATALOGO.vendasolar.some((i) => i.chave === SLOT_A_CONFERIR)).toBe(true);
    expect(CATALOGO.solar.some((i) => i.chave === SLOT_A_CONFERIR)).toBe(false);
  });
  it('a fila nunca é lida pela IA do cadastro, nunca vai ao relatório e não fecha item de jornada', () => {
    expect(SLOTS_LIDOS).not.toContain(SLOT_A_CONFERIR);
    expect(SLOTS_FORA_DO_RELATORIO.has(SLOT_A_CONFERIR)).toBe(true);
    const reg = { arquivos: [{ id: 'a', slot: SLOT_A_CONFERIR } as ArquivoDoc], links: {} };
    expect(slotsDoRegistro(reg).has(SLOT_A_CONFERIR)).toBe(false);
  });
  it('os 8 itens `anexo` da jornada (contrato assinado e os 7 da jornada) existem no catálogo do eletroposto, e a GET /docs os devolve', async () => {
    const chaves = CATALOGO.eletroposto.map((i) => i.chave);
    for (const s of ['contrato_assinado', ...SLOTS_JORNADA_EP, 'parecer_acesso', 'instalacao', 'outros']) expect(chaves).toContain(s);
    const res = await get('/clientes/eletroposto/301/docs');
    expect(res.status).toBe(200);
    const doServidor = res.body.slots.map((s: { chave: string }) => s.chave);
    for (const s of ['contrato_assinado', ...SLOTS_JORNADA_EP, SLOT_A_CONFERIR]) expect(doServidor).toContain(s);
  });
});

describe('candidatos e texto da IA no eletroposto', () => {
  it('os candidatos são os tipos do eletroposto (com os da jornada), sem a fila, sem caixa nem compra, e cada um da jornada tem descrição', () => {
    const c = montarCandidatos({ veDinheiro: true, linha: 'eletroposto' });
    const chaves = c.map((x) => x.chave);
    for (const s of ['contrato_assinado', 'nfe', 'nfse', 'comprovante_parcela1', 'pedido_compra', 'fotos_material', 'teste_recarga', 'termo_entrega', 'documento_titular', 'conta_luz', 'outros']) expect(chaves).toContain(s);
    expect(chaves).not.toContain(SLOT_A_CONFERIR);
    expect(chaves).not.toContain('caixa');
    expect(chaves).not.toContain('compra');
    expect(chaves).not.toContain('orcamento');
    for (const s of SLOTS_JORNADA_EP) expect(c.find((x) => x.chave === s)?.descricao.length).toBeGreaterThan(20);
    expect(c.find((x) => x.chave === 'contrato_assinado')?.descricao).toBe(DESCRICAO_DOS_ITENS_EP.contrato_assinado);
  });
  it('PDF não vai para item só de foto (fotos do material), e a foto vai', () => {
    expect(montarCandidatos({ veDinheiro: true, linha: 'eletroposto', mime: 'application/pdf' }).map((x) => x.chave)).not.toContain('fotos_material');
    expect(montarCandidatos({ veDinheiro: true, linha: 'eletroposto', mime: 'image/jpeg' }).map((x) => x.chave)).toContain('fotos_material');
  });
  it('o texto da IA fala de eletroposto, não de sistema solar, e a venda solar mantém o texto de sempre', () => {
    const cand = montarCandidatos({ veDinheiro: true, linha: 'eletroposto' });
    const ep = sistemaDoAnexador(cand, 'eletroposto');
    expect(ep).toContain('eletroposto');
    expect(ep).not.toContain('energia solar fotovoltaica');
    expect(ep).toContain('"nfe"');
    expect(sistemaDoAnexador(montarCandidatos({ veDinheiro: true }), 'vendasolar')).toContain('energia solar fotovoltaica');
    expect(sistemaDoAnexador(montarCandidatos({ veDinheiro: true }))).toContain('energia solar fotovoltaica');
  });
});

describe('POST /clientes/eletroposto/:card/docs/classificar', () => {
  it('sugere o tipo da jornada (NF-e), grava a sugestão e manda à IA o texto do eletroposto, sem caixa nem compra', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    h.ia.fila.push(resposta('nfe'));
    const res = await classificar([idDe(1)]);
    expect(res.status).toBe(200);
    expect(res.body.itens).toEqual([{ id: idDe(1), slot: 'nfe', confianca: 'alta', motivo: 'ok' }]);
    const sistema = String(h.ia.chamadas[0].corpo.system);
    expect(sistema).toContain('eletroposto');
    expect(sistema).not.toContain('"caixa"');
    expect(registro().arquivos[0]).toMatchObject({ slot: SLOT_A_CONFERIR, sugestao: { slot: 'nfe', confianca: 'alta' } });
    nadaDaSolar();
  });
  it('a IA fora do ar não quebra: volta slot nulo (o dono escolhe o tipo) e responde 200', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    const res = await classificar([idDe(1)]);   // fila vazia no mock = a chamada falha
    expect(res.status).toBe(200);
    expect(res.body.itens[0]).toMatchObject({ id: idDe(1), slot: null, motivo: 'falha' });
  });
  it('resposta fora do enum (tipo que não é do eletroposto) vira "não sei", nunca um chute', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    h.ia.fila.push(resposta('datasheet_modulo'));
    expect((await classificar([idDe(1)])).body.itens[0]).toMatchObject({ slot: null, motivo: 'resposta_invalida' });
  });
  it('a obra solar "fechada para a IA" não se aplica ao eletroposto; quem não tem posse leva 404; a linha solar antiga segue 400', async () => {
    h.obraFechada = true;
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    h.ia.fila.push(resposta('outros', 'media'));
    expect((await classificar([idDe(1)])).body.itens[0]).toMatchObject({ slot: 'outros', confianca: 'media' });
    expect((await classificar([idDe(1)], CARLA)).status).toBe(404);
    expect((await post('/clientes/solar/57/docs/classificar', { ids: [idDe(1)] })).status).toBe(400);
  });
});

describe('POST /clientes/eletroposto/:card/docs/mover-lote', () => {
  it('leva a NF-e e o contrato assinado aos itens: o item da jornada fecha, e NADA da venda solar roda (número da obra, Trello, leitura, portão)', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR, mime: 'application/pdf' }, { i: 2, slot: SLOT_A_CONFERIR, mime: 'application/pdf' }, { i: 3, slot: SLOT_A_CONFERIR }]);
    const res = await mover([{ id: idDe(1), slot: 'nfe' }, { id: idDe(2), slot: 'contrato_assinado' }, { id: idDe(3), slot: 'fotos_material' }]);
    expect(res.status).toBe(200);
    expect(res.body.movidos).toHaveLength(3);
    expect(res.body.numero).toBeUndefined();
    expect([slotDe(1), slotDe(2), slotDe(3)]).toEqual(['nfe', 'contrato_assinado', 'fotos_material']);
    nadaDaSolar();
    // O item da jornada reflete o arquivo novo: a mesma leitura que a jornada faz (os slots do registro).
    const slots = slotsDoRegistro({ arquivos: registro().arquivos, links: {} });
    const e2 = itensDaEtapa(2, { venda: vendaVazia(), estado: estadoNovo('301', 'vendido', 'thiago', '2026-12-14T15:00:00.000Z'), slots });
    const feito = (id: string): boolean | undefined => e2.find((i) => i.id === id)?.feito;
    expect(feito('nfe')).toBe(true);
    expect(feito('contrato_assinado')).toBe(true);
    expect(feito('nfse')).toBe(false);
  });
  it('"Outros" leva o nome que a pessoa digitou como rótulo manual; o nome só vale em "Outros"', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR, mime: 'application/pdf' }, { i: 2, slot: SLOT_A_CONFERIR, mime: 'application/pdf' }]);
    const res = await mover([{ id: idDe(1), slot: 'outros', rotulo: '  Laudo do   corpo de bombeiros ' }, { id: idDe(2), slot: 'nfse', rotulo: 'Nome que não vale' }]);
    expect(res.status).toBe(200);
    expect(res.body.nomes_indisponivel).toBeUndefined();
    const lista = (await get('/clientes/eletroposto/301/docs')).body.arquivos as Array<{ id: string; slot: string; rotulo?: string; rotulo_fonte?: string }>;
    const a1 = lista.find((a) => a.id === idDe(1))!;
    const a2 = lista.find((a) => a.id === idDe(2))!;
    expect(a1).toMatchObject({ slot: 'outros', rotulo: 'Laudo do corpo de bombeiros', rotulo_fonte: 'manual' });
    expect(a2.slot).toBe('nfse');
    expect(a2.rotulo).toBeUndefined();
    nadaDaSolar();
  });
  it('"Outros" sem o nome digitado (ausente, vazio ou só espaços) é 400 e nada se move; com nome passa', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR, mime: 'application/pdf' }, { i: 2, slot: SLOT_A_CONFERIR, mime: 'application/pdf' }]);
    expect((await mover([{ id: idDe(1), slot: 'outros' }])).status).toBe(400);
    expect((await mover([{ id: idDe(1), slot: 'outros', rotulo: '' }])).status).toBe(400);
    expect((await mover([{ id: idDe(1), slot: 'outros', rotulo: '   ' }])).status).toBe(400);
    expect((await mover([{ id: idDe(2), slot: 'nfse' }, { id: idDe(1), slot: 'outros' }])).status).toBe(400);   // um item ruim derruba o lote
    expect([slotDe(1), slotDe(2)]).toEqual([SLOT_A_CONFERIR, SLOT_A_CONFERIR]);
    expect((await mover([{ id: idDe(1), slot: 'outros', rotulo: 'Laudo' }])).status).toBe(200);
    expect(slotDe(1)).toBe('outros');
  });
  it('nome com mais de 60 letras ou que não é texto: 400 e nada se move', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR, mime: 'application/pdf' }]);
    expect((await mover([{ id: idDe(1), slot: 'outros', rotulo: 'x'.repeat(61) }])).status).toBe(400);
    expect((await mover([{ id: idDe(1), slot: 'outros', rotulo: 5 }])).status).toBe(400);
    expect(slotDe(1)).toBe(SLOT_A_CONFERIR);
  });
  it('item de um arquivo só já ocupado: recusa slot_ocupado; caixa e compra não existem no eletroposto; destino que não existe aqui sai como destino_proprio', async () => {
    semear([{ i: 1, slot: 'nfe', mime: 'application/pdf' }, { i: 2, slot: SLOT_A_CONFERIR, mime: 'application/pdf' }, { i: 3, slot: SLOT_A_CONFERIR, mime: 'application/pdf' }]);
    const res = await mover([{ id: idDe(2), slot: 'nfe' }, { id: idDe(3), slot: 'caixa' }]);
    expect(res.status).toBe(200);
    expect(res.body.movidos).toEqual([]);
    const por = Object.fromEntries((res.body.recusados as Array<{ id: string; motivo: string }>).map((x) => [x.id, x.motivo]));
    expect(por[idDe(2)]).toBe('slot_ocupado');
    expect(por[idDe(3)]).toBe('destino_proprio');
    expect(slotDe(2)).toBe(SLOT_A_CONFERIR);
  });
  it('arquivo que não está na fila é recusado, e quem não tem posse leva 404', async () => {
    semear([{ i: 1, slot: 'nfse', mime: 'application/pdf' }]);
    expect((await mover([{ id: idDe(1), slot: 'nfe' }])).body.recusados[0]).toMatchObject({ motivo: 'fora_de_conferir' });
    expect((await mover([{ id: idDe(1), slot: 'nfe' }], CARLA)).status).toBe(404);
  });
});

describe('subida para a fila no eletroposto', () => {
  it('o upload com o item "a_conferir" é aceito na linha eletroposto', async () => {
    const res = await post('/clientes/eletroposto/301/docs/upload-url', { slot: SLOT_A_CONFERIR, mime: 'application/pdf', bytes: 1000 });
    expect(res.status).toBe(200);
    expect(String(res.body.caminho)).toMatch(/^eletroposto\/301\//);
  });
});
