import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';

// ANEXADOR da jornada solar (05/12/2026): o lugar de espera `a_conferir`, o classificador por IA (só sugere), a rota `classificar`, a rota `mover-lote` e os
// ganchos que rodam só depois da confirmação. Tudo simulado (login, os dois bancos, os buckets e a Anthropic; nada sai para a rede). Dados inventados.

type Entrada = { erro?: unknown; saida?: unknown; parada?: string };
const h = vi.hoisted(() => ({
  usuarios: {} as Record<string, string>,
  cards: [] as Array<Record<string, unknown>>,
  linhas: new Map<string, { value: unknown; updated_at: string }>(),
  objetos: new Map<string, Buffer>(),
  cad: new Map<string, Buffer>(),
  tique: 0,
  /** Quantas gravações (update) a linha dos documentos da venda 201 recebeu. */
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
                if (k === 'docs_cliente:vendasolar:201') h.gravDocs++;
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
import { SLOTS_LEITURA_AUTO } from '../services/gerador/cadastroLeituraAuto';
import { SLOTS_LIDOS_SOLAR } from '../services/gerador/cadastroVendaLeitura';
import { pendentesDe, SEM_LEITURA } from '../services/gerador/leituraPendente';
import { normalizarRegistro } from '../services/gerador/leituraRegistro';
import {
  CATALOGO, SLOT_A_CONFERIR, MAX_A_CONFERIR, SLOTS_FORA_DO_RELATORIO, SLOTS_COM_DINHEIRO, motivoSemEspaco, slotsDoRegistro, lerRegistroDocs, registroDocsVazio,
  type ArquivoDoc, type RegistroDocs,
} from '../services/gerador/docsCliente';
import {
  classificarArquivo, montarCandidatos, limparResposta, planejarMoverLote, ANEXADOR_MAX_PDF_BYTES, type Candidato,
} from '../services/gerador/anexador';
import { MAX_IMAGEM_BYTES } from '../services/gerador/cadastroVendaLeitura';

const r = Router();
mountClientes(r);
mountClientesDocs(r);
const app = express();
app.use(express.json());
app.use('/gerador', r);

const NILCE = 'Bearer tk-nilce';   // vendedora do card 201 (vê o valor)
const CARLA = 'Bearer tk-carla';   // sem posse
const DIEGO = 'Bearer tk-diego';   // dono fixo da etapa (posse), mas não vê o valor
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PDF = Buffer.from('%PDF-1.4\nconta de luz de teste\n%%EOF');
const CHAVE = 'docs_cliente:vendasolar:201';

const idDe = (i: number): string => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;
const uuid = (i: number): string => `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, '0')}`;
const get = (url: string, auth = NILCE) => request(app).get(`/gerador${url}`).set('Authorization', auth);
const post = (url: string, corpo: unknown, auth = NILCE) => request(app).post(`/gerador${url}`).set('Authorization', auth).send(corpo as object);
const classificar = (ids: string[], auth = NILCE) => post('/clientes/vendasolar/201/docs/classificar', { ids }, auth);
const mover = (itens: unknown[], auth = NILCE) => post('/clientes/vendasolar/201/docs/mover-lote', { itens }, auth);

interface Semente { i: number; slot: string; mime?: string; sugestao?: unknown; em?: string }
/** Põe arquivos no registro da venda 201 (e os bytes no bucket). O arquivo `i` tem id `idDe(i)`. */
const semear = (arquivos: Semente[]): void => {
  h.linhas.set(CHAVE, {
    updated_at: 'd0',
    value: {
      arquivos: arquivos.map((a) => {
        const mime = a.mime ?? 'image/jpeg';
        const caminho = `vendasolar/201/${uuid(a.i)}.${mime === 'application/pdf' ? 'pdf' : 'jpg'}`;
        h.objetos.set(caminho, mime === 'application/pdf' ? PDF : JPG);
        return { id: idDe(a.i), slot: a.slot, caminho, mime, bytes: mime === 'application/pdf' ? PDF.length : JPG.length, em: a.em ?? '2026-12-05T10:00:00.000Z', por: 'nilce', ...(a.sugestao ? { sugestao: a.sugestao } : {}) };
      }),
      alteracoes: [], apagados: [],
    },
  });
};
const registro = () => h.linhas.get(CHAVE)!.value as { arquivos: Array<ArquivoDoc>; alteracoes: Array<{ acao: string; slot?: string }> };
const slotDe = (i: number): string | undefined => registro().arquivos.find((a) => a.id === idDe(i))?.slot;
const arq = (i: number) => registro().arquivos.find((a) => a.id === idDe(i));
const resposta = (slot: string, confianca = 'alta') => ({ saida: { slot, confianca } });
const promptDaChamada = (n = 0): string => String(h.ia.chamadas[n].corpo.system);

beforeEach(() => {
  process.env.SOLAR_ADM = 'thiago,nilce';
  h.usuarios = { 'tk-nilce': 'nilce@irmaosnaobra.app', 'tk-carla': 'carla@irmaosnaobra.app', 'tk-diego': 'diego@irmaosnaobra.app' };
  h.cards = [{ id: 201, cliente_nome: 'Ana Souza', cliente_telefone: '', cidade: '', vendedor_nome: 'Nilce', created_by: 'lp_solar', status: 'fechou', created_at: '2026-09-10T15:00:00.000Z' }];
  h.linhas = new Map(); h.objetos = new Map(); h.cad = new Map();
  h.tique = 0; h.gravDocs = 0;
  h.ia.fila = []; h.ia.chamadas = []; h.logs = []; h.leituras = []; h.disparos = []; h.portoes = []; h.obraFechada = false; h.numeros = [];
  process.env.SUPABASE_SERVICE_KEY = 'chave-de-servico-falsa-do-teste';
  delete process.env.CADASTRO_IA_MODELO;
  invalidarCachesHub(); reiniciarLogsDoHub();
  limparCacheClientes(); limparCacheBucketDocs(); limparCacheBucketCadastros();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T15:00:00.000Z'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).startsWith('https://bytes.test/')) return new Response(new Uint8Array((h.objetos.get(decodeURIComponent(String(url).slice('https://bytes.test/'.length))) ?? JPG).subarray(0, 16)), { status: 206 });
    throw new Error('rede indisponível no teste');
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); delete process.env.SOLAR_ADM; });

// ── Catálogo e leituras ──────────────────────────────────────────────────────

describe('a_conferir: o lugar de espera no catálogo', () => {
  it('existe na vendasolar (e, desde 14/12/2026, no eletroposto), com o rótulo "Para conferir", aceita vários e os mesmos tipos; a linha antiga `solar` não tem', () => {
    const item = CATALOGO.vendasolar.find((i) => i.chave === SLOT_A_CONFERIR);
    expect(item).toMatchObject({ rotulo: 'Para conferir', aceita: 'ambos', varios: true, obrigatorio: false });
    expect(CATALOGO.solar.some((i) => i.chave === SLOT_A_CONFERIR)).toBe(false);
    expect(CATALOGO.eletroposto.find((i) => i.chave === SLOT_A_CONFERIR)).toMatchObject({ rotulo: 'Para conferir', aceita: 'ambos', varios: true, obrigatorio: false });
  });
  it('no máximo 60 de uma vez e conta no teto de 600 da venda', () => {
    const item = CATALOGO.vendasolar.find((i) => i.chave === SLOT_A_CONFERIR)!;
    const com = (n: number, slot = SLOT_A_CONFERIR): RegistroDocs => ({
      ...registroDocsVazio(),
      arquivos: Array.from({ length: n }, (_, i) => ({ id: `x${i}`, slot, caminho: `vendasolar/201/${uuid(i)}.jpg`, mime: 'image/jpeg', bytes: 1, em: '', por: '' })),
    });
    expect(MAX_A_CONFERIR).toBe(60);
    expect(motivoSemEspaco(com(59), item, 'vendasolar')).toBeNull();
    expect(motivoSemEspaco(com(60), item, 'vendasolar')).toBe('muitos_no_item');
    expect(motivoSemEspaco(com(600, 'outros'), item, 'vendasolar')).toBe('muitos_na_venda');
  });
  it('a lista de docs devolve a_conferir no catálogo e os arquivos de lá com a sugestão', async () => {
    const sug = { slot: 'documento_titular', confianca: 'alta', motivo: 'ok', em: '2026-12-05T14:00:00.000Z' };
    semear([{ i: 1, slot: SLOT_A_CONFERIR, sugestao: sug }, { i: 2, slot: SLOT_A_CONFERIR }, { i: 3, slot: 'fachada' }]);
    const res = await get('/clientes/vendasolar/201/docs');
    expect(res.status).toBe(200);
    expect(res.body.slots.find((s: any) => s.chave === SLOT_A_CONFERIR)).toMatchObject({ rotulo: 'Para conferir', varios: true });
    const por = Object.fromEntries(res.body.arquivos.map((a: any) => [a.id, a]));
    expect(por[idDe(1)]).toMatchObject({ slot: SLOT_A_CONFERIR, sugestao: sug });
    expect(por[idDe(2)].sugestao).toBeUndefined();
    expect(por[idDe(3)].sugestao).toBeUndefined();
  });
  it('quem não vê o valor não recebe a sugestão que aponta para um item com preço', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR, sugestao: { slot: 'orcamento', confianca: 'alta', motivo: 'ok', em: 'x' } }]);
    expect((await get('/clientes/vendasolar/201/docs', NILCE)).body.arquivos[0].sugestao).toMatchObject({ slot: 'orcamento' });
    expect((await get('/clientes/vendasolar/201/docs', DIEGO)).body.arquivos[0].sugestao).toBeUndefined();
  });
  it('o registro lido do banco guarda a sugestão (e descarta lixo): a gravação seguinte não a perde', () => {
    const reg = lerRegistroDocs({
      arquivos: [
        { id: 'a', slot: SLOT_A_CONFERIR, caminho: `vendasolar/201/${uuid(1)}.jpg`, mime: 'image/jpeg', bytes: 1, em: '', por: '', sugestao: { slot: null, confianca: 'meh', motivo: 'nao_sei', em: 'x', extra: 1 } },
        { id: 'b', slot: SLOT_A_CONFERIR, caminho: `vendasolar/201/${uuid(2)}.jpg`, mime: 'image/jpeg', bytes: 1, em: '', por: '', sugestao: 'texto' },
      ],
    });
    expect(reg.arquivos[0].sugestao).toEqual({ slot: null, confianca: 'baixa', motivo: 'nao_sei', em: 'x' });
    expect(reg.arquivos[1].sugestao).toBeUndefined();
  });
  it('o motivo da sugestão é um código de enum fechado: texto livre gravado antes é descartado na leitura (e não volta pela rota)', async () => {
    const livre = 'Parece a CNH de Ana Souza, CPF 123.456.789-00';
    const reg = lerRegistroDocs({
      arquivos: [
        { id: 'a', slot: SLOT_A_CONFERIR, caminho: `vendasolar/201/${uuid(1)}.jpg`, mime: 'image/jpeg', bytes: 1, em: '', por: '', sugestao: { slot: 'documento_titular', confianca: 'alta', motivo: livre, em: 'x' } },
        { id: 'b', slot: SLOT_A_CONFERIR, caminho: `vendasolar/201/${uuid(2)}.jpg`, mime: 'image/jpeg', bytes: 1, em: '', por: '', sugestao: { slot: null, confianca: 'baixa', motivo: livre, em: 'x' } },
        { id: 'c', slot: SLOT_A_CONFERIR, caminho: `vendasolar/201/${uuid(3)}.jpg`, mime: 'image/jpeg', bytes: 1, em: '', por: '', sugestao: { slot: null, confianca: 'baixa', motivo: 'grande', em: 'x' } },
      ],
    });
    expect(reg.arquivos.map((a) => a.sugestao!.motivo)).toEqual(['ok', 'nao_sei', 'grande']);
    expect(JSON.stringify(reg)).not.toContain('Ana');
    semear([{ i: 1, slot: SLOT_A_CONFERIR, sugestao: { slot: 'fachada', confianca: 'media', motivo: livre, em: 'x' } }]);
    const lista = await get('/clientes/vendasolar/201/docs');
    expect(lista.body.arquivos[0].sugestao).toEqual({ slot: 'fachada', confianca: 'media', motivo: 'ok', em: 'x' });
    const cl = await classificar([idDe(1)]);
    expect(cl.body.itens[0]).toEqual({ id: idDe(1), slot: 'fachada', confianca: 'media', motivo: 'ok' });
    expect(JSON.stringify([lista.body, cl.body])).not.toContain('Ana');
  });
});

describe('a_conferir fica de fora de tudo que lê, entrega ou cobra', () => {
  it('SLOTS_LEITURA_AUTO e SLOTS_LIDOS_SOLAR não têm a_conferir', () => {
    expect(SLOTS_LEITURA_AUTO).not.toContain(SLOT_A_CONFERIR);
    expect(SLOTS_LIDOS_SOLAR).not.toContain(SLOT_A_CONFERIR);
    expect(SLOTS_LEITURA_AUTO).toContain('documento_titular');   // o controle: item legível segue sendo lido
  });
  it('pendentesDe ignora a_conferir (mesmo velho), mas pega o item legível', () => {
    const velho = '2026-12-01T10:00:00.000Z';
    const f = (id: string, slot: string): ArquivoDoc => ({ id, slot, caminho: `vendasolar/201/${uuid(1)}.jpg`, mime: 'image/jpeg', bytes: 1, em: velho, por: 'nilce' });
    const reg = normalizarRegistro(null);
    const pend = pendentesDe([f('a', SLOT_A_CONFERIR), f('b', 'documento_titular')], reg, Date.parse('2026-12-05T15:00:00.000Z'));
    expect(pend.map((a) => a.id)).toEqual(['b']);
    expect(SEM_LEITURA.pendentes).toBe(0);
  });
  it('não conta como documento entregue: fora do relatório, do Trello e do portão (slotsDoRegistro)', () => {
    expect(SLOTS_FORA_DO_RELATORIO.has(SLOT_A_CONFERIR)).toBe(true);
    const reg = { ...registroDocsVazio(), arquivos: [{ id: 'a', slot: SLOT_A_CONFERIR, caminho: `vendasolar/201/${uuid(1)}.jpg`, mime: 'image/jpeg', bytes: 1, em: '', por: '' }] };
    expect(slotsDoRegistro(reg).has(SLOT_A_CONFERIR)).toBe(false);
    expect(slotsDoRegistro({ ...reg, arquivos: [...reg.arquivos, { ...reg.arquivos[0], id: 'b', slot: 'fachada' }] }).has('fachada')).toBe(true);
  });
  it('o relatório de engenharia não leva o arquivo de a_conferir', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: 'fachada' }]);
    const res = await get('/clientes/vendasolar/201/relatorio');
    expect(res.status).toBe(200);
    const slots = JSON.stringify(res.body);
    expect(slots).not.toContain(SLOT_A_CONFERIR);
    expect(slots).toContain('fachada');
  });
});

// ── Classificador (parte pura e chamada à IA) ───────────────────────────────

const CANDS: Candidato[] = [
  { chave: 'documento_titular', rotulo: 'CNH ou documento do contratante', descricao: 'RG ou CNH do contratante' },
  { chave: 'fachada', rotulo: 'Foto da fachada', descricao: '' },
];
/** Cliente de IA falso: devolve a próxima resposta da fila. */
const clienteFalso = (fila: Entrada[]) => {
  const chamadas: any[] = [];
  return {
    chamadas,
    messages: {
      stream: (corpo: unknown, opcoes: unknown) => {
        chamadas.push({ corpo, opcoes });
        const e = fila.shift() ?? { erro: new Error('fila vazia') };
        return { finalMessage: async () => { if (e.erro) throw e.erro; return { stop_reason: e.parada ?? 'end_turn', content: [{ type: 'text', text: JSON.stringify(e.saida) }] }; } };
      },
    },
  };
};
const arquivoFalso = (o: Partial<ArquivoDoc> = {}) => ({ caminho: `vendasolar/201/${uuid(1)}.jpg`, mime: 'image/jpeg', bytes: 1000, ...o });

describe('classificarArquivo', () => {
  it('resposta válida: devolve o item, a confiança e o motivo; manda imagem em base64 com 45 s e 1 retry, saída pequena e enum fechado', async () => {
    const c = clienteFalso([{ saida: { slot: 'documento_titular', confianca: 'media', motivo: 'parece a CNH de Ana Souza' } }]);
    const baixar = vi.fn(async () => JPG);
    const out = await classificarArquivo({ cliente: c, baixar, arquivo: arquivoFalso(), candidatos: CANDS });
    expect(out).toEqual({ slot: 'documento_titular', confianca: 'media', motivo: 'ok' });   // o texto livre da IA (se vier) é ignorado
    expect(JSON.stringify(c.chamadas[0].corpo.output_config.format.schema.properties)).not.toContain('motivo');
    expect(c.chamadas[0].corpo.system).not.toContain('"motivo"');
    const { corpo, opcoes } = c.chamadas[0];
    expect(opcoes).toEqual({ timeout: 45_000, maxRetries: 1 });
    expect(corpo.max_tokens).toBeLessThanOrEqual(2000);
    expect(corpo.messages[0].content[0]).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg' } });
    // O enum (candidatos + nao_sei) vai pelo mesmo helper da saída estruturada que o resto do projeto usa; ele o escreve na descrição do campo
    // (a conferência de verdade é a do servidor: `limparResposta`).
    expect(corpo.output_config.format.schema.properties.slot.description).toContain('["documento_titular","fachada","nao_sei"]');
    expect(corpo.system).toContain('"documento_titular": CNH ou documento do contratante (RG ou CNH do contratante)');
    expect(corpo.system).toContain('"fachada": Foto da fachada');
  });
  it('PDF vai como documento', async () => {
    const c = clienteFalso([{ saida: { slot: 'documento_titular', confianca: 'alta', motivo: '' } }]);
    await classificarArquivo({ cliente: c, baixar: async () => PDF, arquivo: arquivoFalso({ mime: 'application/pdf' }), candidatos: CANDS });
    expect(c.chamadas[0].corpo.messages[0].content[0]).toMatchObject({ type: 'document', source: { type: 'base64', media_type: 'application/pdf' } });
  });
  it('nao_sei vira slot null', async () => {
    const c = clienteFalso([{ saida: { slot: 'nao_sei', confianca: 'alta', motivo: 'foto escura' } }]);
    expect(await classificarArquivo({ cliente: c, baixar: async () => JPG, arquivo: arquivoFalso(), candidatos: CANDS })).toEqual({ slot: null, confianca: 'baixa', motivo: 'nao_sei' });
  });
  it('falha da IA vira slot null (nunca lança)', async () => {
    const c = clienteFalso([{ erro: Object.assign(new Error('x'), { status: 529 }) }]);
    expect(await classificarArquivo({ cliente: c, baixar: async () => JPG, arquivo: arquivoFalso(), candidatos: CANDS })).toMatchObject({ slot: null, motivo: 'falha' });
    expect(await classificarArquivo({ cliente: clienteFalso([]), baixar: async () => { throw new Error('storage fora'); }, arquivo: arquivoFalso(), candidatos: CANDS })).toMatchObject({ slot: null, motivo: 'falha' });
  });
  it('a chamada que chegou ao modelo e foi cobrada (recusa, max_tokens, JSON torto, item fora do enum) é resposta_invalida, definitiva; só o que não chegou é falha', async () => {
    const casos: Entrada[] = [{ saida: {}, parada: 'refusal' }, { saida: {}, parada: 'max_tokens' }, { saida: 'lixo' }, { saida: { slot: 'orcamento', confianca: 'alta' } }];
    for (const e of casos) {
      expect(await classificarArquivo({ cliente: clienteFalso([e]), baixar: async () => JPG, arquivo: arquivoFalso(), candidatos: CANDS })).toEqual({ slot: null, confianca: 'baixa', motivo: 'resposta_invalida' });
    }
    for (const status of [429, 500, 529]) {
      expect(await classificarArquivo({ cliente: clienteFalso([{ erro: Object.assign(new Error('x'), { status }) }]), baixar: async () => JPG, arquivo: arquivoFalso(), candidatos: CANDS })).toMatchObject({ motivo: 'falha' });
    }
  });
  it('modelo que não existe: tenta o plano B e usa a resposta dele', async () => {
    const c = clienteFalso([{ erro: Object.assign(new Error('model not found'), { status: 404 }) }, { saida: { slot: 'fachada', confianca: 'alta', motivo: 'casa' } }]);
    const out = await classificarArquivo({ cliente: c, baixar: async () => JPG, arquivo: arquivoFalso(), candidatos: CANDS });
    expect(out.slot).toBe('fachada');
    expect(c.chamadas.map((x) => x.corpo.model)).toEqual(['claude-sonnet-5-5', 'claude-sonnet-4-6']);
  });
  it('arquivo grande não chama a IA nem baixa: imagem acima de 3,75 MB e PDF acima de 20 MB', async () => {
    const c = clienteFalso([]);
    const baixar = vi.fn(async () => JPG);
    expect(await classificarArquivo({ cliente: c, baixar, arquivo: arquivoFalso({ bytes: MAX_IMAGEM_BYTES + 1 }), candidatos: CANDS })).toEqual({ slot: null, confianca: 'baixa', motivo: 'grande' });
    expect(await classificarArquivo({ cliente: c, baixar, arquivo: arquivoFalso({ mime: 'application/pdf', bytes: ANEXADOR_MAX_PDF_BYTES + 1 }), candidatos: CANDS })).toMatchObject({ slot: null, motivo: 'grande' });
    expect(c.chamadas).toHaveLength(0);
    expect(baixar).not.toHaveBeenCalled();
    // PDF de 10 MB passa (o teto da imagem não vale para PDF)
    const ok = clienteFalso([{ saida: { slot: 'documento_titular', confianca: 'alta', motivo: '' } }]);
    expect((await classificarArquivo({ cliente: ok, baixar: async () => PDF, arquivo: arquivoFalso({ mime: 'application/pdf', bytes: 10 * 1024 * 1024 }), candidatos: CANDS })).slot).toBe('documento_titular');
  });
  it('resposta fora do enum (item que não foi oferecido, formato torto) vira slot null', async () => {
    const mal = [{ saida: { slot: 'orcamento', confianca: 'alta', motivo: 'x' } }, { saida: 'lixo' }, { saida: { confianca: 'alta' } }];
    for (const e of mal) {
      expect(await classificarArquivo({ cliente: clienteFalso([e]), baixar: async () => JPG, arquivo: arquivoFalso(), candidatos: CANDS })).toMatchObject({ slot: null });
    }
    expect(limparResposta({ slot: 'orcamento', confianca: 'alta', motivo: '' }, CANDS)).toMatchObject({ slot: null, motivo: 'resposta_invalida' });
    expect(limparResposta({ slot: 'fachada', confianca: 'xyz', motivo: 'CPF 123.456.789-00' }, CANDS)).toEqual({ slot: 'fachada', confianca: 'baixa', motivo: 'ok' });   // texto livre da IA nunca passa
  });
  it('sem candidatos nem chama a IA', async () => {
    const c = clienteFalso([]);
    expect(await classificarArquivo({ cliente: c, baixar: async () => JPG, arquivo: arquivoFalso(), candidatos: [] })).toMatchObject({ slot: null, motivo: 'nao_sei' });
    expect(c.chamadas).toHaveLength(0);
  });
});

describe('montarCandidatos', () => {
  it('quem não vê o valor não tem item com preço; quem vê, tem; a_conferir nunca é candidato', () => {
    const sem = montarCandidatos({ veDinheiro: false }).map((c) => c.chave);
    const com = montarCandidatos({ veDinheiro: true }).map((c) => c.chave);
    for (const s of SLOTS_COM_DINHEIRO) { expect(sem).not.toContain(s); expect(com).toContain(s); }
    expect(sem).not.toContain(SLOT_A_CONFERIR);
    expect(com).not.toContain(SLOT_A_CONFERIR);
    expect(sem).toContain('documento_titular');
  });
  it('cada candidato leva o rótulo do catálogo e a descrição quando existe; o tipo do arquivo filtra (PDF fora de item só-foto, KMZ nunca)', () => {
    const todos = montarCandidatos({ veDinheiro: true });
    expect(todos.find((c) => c.chave === 'fachada')).toMatchObject({ rotulo: 'Foto da fachada', descricao: expect.stringContaining('fachada') });
    expect(todos.find((c) => c.chave === 'outros')).toMatchObject({ rotulo: 'Outros documentos', descricao: '' });
    const pdf = montarCandidatos({ veDinheiro: true, mime: 'application/pdf' }).map((c) => c.chave);
    expect(pdf).not.toContain('fachada');
    expect(pdf).toContain('documento_titular');
    expect(todos.map((c) => c.chave)).toContain('kmz');
    expect(montarCandidatos({ veDinheiro: true, mime: 'image/jpeg' }).map((c) => c.chave)).not.toContain('kmz');
  });
});

// ── Rota classificar ─────────────────────────────────────────────────────────

describe('POST docs/classificar', () => {
  it('venda alheia dá 404 igual ao de venda inexistente; sem login 401; linha `solar` 400; corpo ruim 400', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    const alheia = await classificar([idDe(1)], CARLA);
    expect(alheia.status).toBe(404);
    expect((await post('/clientes/vendasolar/999/docs/classificar', { ids: [idDe(1)] })).body).toEqual(alheia.body);
    expect((await request(app).post('/gerador/clientes/vendasolar/201/docs/classificar').send({ ids: [idDe(1)] })).status).toBe(401);
    expect((await post('/clientes/solar/57/docs/classificar', { ids: [idDe(1)] })).status).toBe(400);
    // Eletroposto passou a ter o Anexador (14/12/2026): a linha é aceita, e o card 101 não existe neste teste, então a posse responde 404 (o 400 era da linha).
    expect((await post('/clientes/eletroposto/101/docs/classificar', { ids: [idDe(1)] })).status).toBe(404);
    expect((await classificar([])).status).toBe(400);
    expect((await classificar(Array.from({ length: 11 }, (_, i) => idDe(i + 1)))).status).toBe(400);
    expect((await classificar(['nao-e-id'])).status).toBe(400);
    expect((await post('/clientes/vendasolar/201/docs/classificar', { ids: 'x' })).status).toBe(400);
    expect(h.ia.chamadas).toHaveLength(0);
  });
  it('id que não está em a_conferir volta fora_de_conferir, sem chamar a IA; o que está é classificado e a sugestão é gravada', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: 'fachada' }]);
    h.ia.fila.push(resposta('documento_titular'));
    const res = await classificar([idDe(1), idDe(2), idDe(3)]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      itens: [
        { id: idDe(1), slot: 'documento_titular', confianca: 'alta', motivo: 'ok' },
        { id: idDe(2), slot: null, confianca: 'baixa', motivo: 'fora_de_conferir' },
        { id: idDe(3), slot: null, confianca: 'baixa', motivo: 'fora_de_conferir' },
      ],
    });
    expect(h.ia.chamadas).toHaveLength(1);
    expect(arq(1)!.sugestao).toMatchObject({ slot: 'documento_titular', confianca: 'alta', motivo: 'ok' });
    expect(Object.keys(arq(1)!.sugestao!).sort()).toEqual(['confianca', 'em', 'motivo', 'slot']);
    expect(arq(1)!.sugestao!.em).toBe('2026-12-05T15:00:00.000Z');
    expect(arq(2)!.sugestao).toBeUndefined();
    expect(slotDe(1)).toBe(SLOT_A_CONFERIR);   // só sugere: nada é movido
    expect(h.gravDocs).toBe(1);
    expect(h.leituras).toEqual([]);            // e nada lê o arquivo
  });
  it('a sugestão já gravada volta como está, sem chamar a IA de novo (também a "nao_sei")', async () => {
    semear([
      { i: 1, slot: SLOT_A_CONFERIR, sugestao: { slot: 'padrao', confianca: 'media', motivo: 'ok', em: 'x' } },
      { i: 2, slot: SLOT_A_CONFERIR, sugestao: { slot: null, confianca: 'baixa', motivo: 'nao_sei', em: 'x' } },
    ]);
    const res = await classificar([idDe(1), idDe(2)]);
    expect(res.body.itens).toEqual([
      { id: idDe(1), slot: 'padrao', confianca: 'media', motivo: 'ok' },
      { id: idDe(2), slot: null, confianca: 'baixa', motivo: 'nao_sei' },
    ]);
    expect(h.ia.chamadas).toHaveLength(0);
    expect(h.gravDocs).toBe(0);
  });
  it('duas chamadas seguidas: a segunda não chama a IA', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    h.ia.fila.push(resposta('fachada', 'media'));
    await classificar([idDe(1)]);
    const dois = await classificar([idDe(1)]);
    expect(dois.body.itens[0]).toMatchObject({ slot: 'fachada', confianca: 'media' });
    expect(h.ia.chamadas).toHaveLength(1);
  });
  it('nao_sei e arquivo grande são gravados (resposta definitiva); falha da IA NÃO é gravada e devolve a cota', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: SLOT_A_CONFERIR }]);
    h.ia.fila.push(resposta('nao_sei', 'baixa'), { erro: new Error('fora do ar') });
    const res = await classificar([idDe(1), idDe(2)]);
    const por = Object.fromEntries(res.body.itens.map((x: any) => [x.id, x]));
    expect(por[idDe(1)]).toMatchObject({ slot: null, motivo: 'nao_sei' });
    expect(por[idDe(2)]).toMatchObject({ slot: null, motivo: 'falha' });
    expect(arq(1)!.sugestao).toMatchObject({ slot: null });
    expect(arq(2)!.sugestao).toBeUndefined();
    const cota = normalizarRegistro(JSON.parse(h.cad.get('vendasolar/201.anexador.json')!.toString('utf8')));
    expect(cota.lidos).toHaveLength(2);   // só a resposta definitiva gastou a cota (2 chamadas: a chamada e o 1 retry do SDK)
  });
  it('nenhum texto livre da IA é gravado nem devolvido: o motivo é só o código', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    h.ia.fila.push({ saida: { slot: 'documento_titular', confianca: 'alta', motivo: 'CNH de Ana Souza, CPF 123.456.789-00, Rua das Flores 10' } });
    const res = await classificar([idDe(1)]);
    expect(res.body.itens[0]).toEqual({ id: idDe(1), slot: 'documento_titular', confianca: 'alta', motivo: 'ok' });
    const gravado = JSON.stringify(h.linhas.get(CHAVE)!.value);
    for (const t of ['Ana', 'CPF', '123.456', 'Flores']) { expect(gravado).not.toContain(t); expect(JSON.stringify(res.body)).not.toContain(t); }
  });
  it('a chamada cobrada que dá errado (recusa, max_tokens, JSON torto, fora do enum) conta na cota e é gravada como resposta_invalida: o arquivo que sempre falha não é pago de novo', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: SLOT_A_CONFERIR }, { i: 3, slot: SLOT_A_CONFERIR }, { i: 4, slot: SLOT_A_CONFERIR }]);
    h.ia.fila.push({ saida: {}, parada: 'refusal' }, { saida: {}, parada: 'max_tokens' }, { saida: 'lixo' }, { saida: { slot: 'item_inventado', confianca: 'alta' } });
    const res = await classificar([idDe(1), idDe(2), idDe(3), idDe(4)]);
    expect(res.body.itens.map((x: any) => [x.slot, x.motivo])).toEqual(Array(4).fill([null, 'resposta_invalida']));
    for (const i of [1, 2, 3, 4]) expect(arq(i)!.sugestao).toMatchObject({ slot: null, confianca: 'baixa', motivo: 'resposta_invalida' });
    const cota = normalizarRegistro(JSON.parse(h.cad.get('vendasolar/201.anexador.json')!.toString('utf8')));
    expect(cota.lidos).toHaveLength(8);   // 4 arquivos x 2 chamadas
    // perguntar de novo não chama a IA nem gasta mais cota
    const de_novo = await classificar([idDe(1), idDe(2), idDe(3), idDe(4)]);
    expect(h.ia.chamadas).toHaveLength(4);
    expect(de_novo.body.itens.every((x: any) => x.motivo === 'resposta_invalida')).toBe(true);
    expect(normalizarRegistro(JSON.parse(h.cad.get('vendasolar/201.anexador.json')!.toString('utf8'))).lidos).toHaveLength(8);
  });
  it('erro antes da resposta (rede, 429, 5xx) devolve a cota e não grava: a próxima chamada tenta de novo', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: SLOT_A_CONFERIR }, { i: 3, slot: SLOT_A_CONFERIR }]);
    h.ia.fila.push({ erro: new Error('rede') }, { erro: Object.assign(new Error('x'), { status: 429 }) }, { erro: Object.assign(new Error('x'), { status: 503 }) });
    const res = await classificar([idDe(1), idDe(2), idDe(3)]);
    expect(res.body.itens.map((x: any) => x.motivo)).toEqual(['falha', 'falha', 'falha']);
    for (const i of [1, 2, 3]) expect(arq(i)!.sugestao).toBeUndefined();
    const cota = normalizarRegistro(JSON.parse(h.cad.get('vendasolar/201.anexador.json')!.toString('utf8')));
    expect(cota.lidos).toHaveLength(0);
    h.ia.fila.push(resposta('fachada'));
    expect((await classificar([idDe(1)])).body.itens[0]).toMatchObject({ slot: 'fachada', motivo: 'ok' });
    expect(h.ia.chamadas).toHaveLength(4);
  });
  it('obra fechada ou cancelada: os itens voltam obra_fechada, sem chamar a IA, sem gastar cota e sem gravar', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: 'fachada' }]);
    h.obraFechada = true;
    h.ia.fila.push(resposta('fachada'));
    const res = await classificar([idDe(1), idDe(2)]);
    expect(res.status).toBe(200);
    expect(res.body.itens).toEqual([
      { id: idDe(1), slot: null, confianca: 'baixa', motivo: 'obra_fechada' },
      { id: idDe(2), slot: null, confianca: 'baixa', motivo: 'obra_fechada' },
    ]);
    expect(h.ia.chamadas).toHaveLength(0);
    expect(h.gravDocs).toBe(0);
    expect(arq(1)!.sugestao).toBeUndefined();
    expect(h.cad.has('vendasolar/201.anexador.json')).toBe(false);
    h.obraFechada = false;   // reaberta: classifica normalmente
    expect((await classificar([idDe(1)])).body.itens[0]).toMatchObject({ slot: 'fachada', motivo: 'ok' });
  });
  it('os candidatos acompanham quem pergunta: quem não vê o valor nunca oferece orçamento ou contrato fora da plataforma à IA', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    h.ia.fila.push(resposta('fachada'), resposta('fachada'));
    await classificar([idDe(1)], DIEGO);
    expect(promptDaChamada(0)).not.toContain('"orcamento"');
    expect(promptDaChamada(0)).not.toContain('"contrato_externo"');
    expect(promptDaChamada(0)).not.toContain('"a_conferir"');
    expect(promptDaChamada(0)).toContain('"documento_titular"');
    // quem vê o valor oferece (a sugestão do Diego já está gravada: tira para perguntar de novo)
    const reg = registro(); delete (reg.arquivos[0] as any).sugestao;
    await classificar([idDe(1)], NILCE);
    expect(promptDaChamada(1)).toContain('"orcamento"');
  });
  it('sugestão de item com preço gravada por quem vê o valor não é devolvida a quem não vê', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR, sugestao: { slot: 'orcamento', confianca: 'alta', motivo: 'ok', em: 'x' } }]);
    const diego = await classificar([idDe(1)], DIEGO);
    expect(diego.body.itens[0]).toEqual({ id: idDe(1), slot: null, confianca: 'baixa', motivo: 'nao_sei' });
    expect((await classificar([idDe(1)], NILCE)).body.itens[0]).toMatchObject({ slot: 'orcamento' });
  });
  it('cota: 60 classificações por hora por venda; passou, o item volta null com motivo cota, a resposta é 200 e a IA não é chamada', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    const lidos = Array.from({ length: 60 }, (_, i) => ({ sha: String(i).padStart(64, 'a'), em: '2026-12-05T14:30:00.000Z' }));
    h.cad.set('vendasolar/201.anexador.json', Buffer.from(JSON.stringify({ v: 1, lidos, arquivos: [] })));
    const res = await classificar([idDe(1)]);
    expect(res.status).toBe(200);
    expect(res.body.itens).toEqual([{ id: idDe(1), slot: null, confianca: 'baixa', motivo: 'cota' }]);
    expect(h.ia.chamadas).toHaveLength(0);
    expect(arq(1)!.sugestao).toBeUndefined();   // cota não grava: a próxima hora tenta de novo
    // uma hora depois a cota volta
    vi.setSystemTime(new Date('2026-12-05T16:00:00.000Z'));
    h.ia.fila.push(resposta('padrao'));
    expect((await classificar([idDe(1)])).body.itens[0]).toMatchObject({ slot: 'padrao' });
  });
  it('a cota conta as 2 chamadas de cada classificação: com 58 gastas, o 1º passa (fica em 60) e o 2º volta cota', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: SLOT_A_CONFERIR }]);
    const lidos = Array.from({ length: 58 }, (_, i) => ({ sha: String(i).padStart(64, 'b'), em: '2026-12-05T14:30:00.000Z' }));
    h.cad.set('vendasolar/201.anexador.json', Buffer.from(JSON.stringify({ v: 1, lidos, arquivos: [] })));
    h.ia.fila.push(resposta('padrao'));
    const res = await classificar([idDe(1), idDe(2)]);
    expect(res.body.itens.map((x: any) => x.motivo)).toEqual(['ok', 'cota']);
    expect(h.ia.chamadas).toHaveLength(1);
  });
  it('arquivo que sumiu no meio do caminho é pulado, sem derrubar os outros', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: SLOT_A_CONFERIR }]);
    h.ia.fila.push(resposta('padrao'), resposta('fachada'));
    // o arquivo 1 sai do registro enquanto a IA lê
    const real = h.objetos.get.bind(h.objetos);
    vi.spyOn(h.objetos, 'get').mockImplementation((k: string) => {
      if (k.includes(uuid(2)) && registro().arquivos.some((a) => a.id === idDe(1))) {
        const reg = registro();
        h.linhas.set(CHAVE, { updated_at: 'd1', value: { ...reg, arquivos: reg.arquivos.filter((a) => a.id !== idDe(1)) } });
      }
      return real(k);
    });
    const res = await classificar([idDe(1), idDe(2)]);
    expect(res.status).toBe(200);
    expect(res.body.itens).toHaveLength(2);
    expect(arq(1)).toBeUndefined();
    expect(arq(2)!.sugestao).toBeDefined();
  });
  it('não loga dado pessoal: o log não leva nome de pessoa, motivo nem caminho', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    h.ia.fila.push({ erro: Object.assign(new Error('Ana Souza CPF 123'), { status: 500 }) });
    await classificar([idDe(1)]);
    const tudo = JSON.stringify([h.logs, (console.error as any).mock.calls]);
    expect(tudo).not.toContain('Ana');
    expect(tudo).not.toContain('123');
    expect(tudo).not.toContain('vendasolar/201/');
  });
});

// ── Rota mover-lote ──────────────────────────────────────────────────────────

describe('POST docs/mover-lote', () => {
  it('venda alheia 404; linha que não é vendasolar 400; corpo ruim 400; mais de 50 itens 400', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    expect((await mover([{ id: idDe(1), slot: 'fachada' }], CARLA)).status).toBe(404);
    expect((await post('/clientes/solar/57/docs/mover-lote', { itens: [{ id: idDe(1), slot: 'fachada' }] })).status).toBe(400);
    expect((await mover([])).status).toBe(400);
    expect((await mover([{ id: 'x', slot: 'fachada' }])).status).toBe(400);
    expect((await mover([{ id: idDe(1) }])).status).toBe(400);
    expect((await mover([{ id: idDe(1), slot: 'fachada', trocar: 'sim' }])).status).toBe(400);
    expect((await mover(Array.from({ length: 51 }, (_, i) => ({ id: idDe(i + 1), slot: 'fachada' })))).status).toBe(400);
    expect(slotDe(1)).toBe(SLOT_A_CONFERIR);
  });
  it('move o lote numa gravação só: os arquivos vão para os itens, perdem a sugestão e a trilha guarda o item novo', async () => {
    const sug = { slot: 'fachada', confianca: 'alta', motivo: 'ok', em: 'x' };
    semear([{ i: 1, slot: SLOT_A_CONFERIR, sugestao: sug }, { i: 2, slot: SLOT_A_CONFERIR, sugestao: sug }, { i: 3, slot: SLOT_A_CONFERIR, mime: 'application/pdf' }, { i: 4, slot: 'padrao' }]);
    const res = await mover([{ id: idDe(1), slot: 'fachada' }, { id: idDe(2), slot: 'outros' }, { id: idDe(3), slot: 'conta_luz_beneficiaria' }]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      movidos: [{ id: idDe(1), slot: 'fachada' }, { id: idDe(2), slot: 'outros' }, { id: idDe(3), slot: 'conta_luz_beneficiaria' }],
      devolvidos: [], recusados: [],
    });
    expect(h.gravDocs).toBe(1);
    expect([1, 2, 3, 4].map(slotDe)).toEqual(['fachada', 'outros', 'conta_luz_beneficiaria', 'padrao']);
    expect(arq(1)!.sugestao).toBeUndefined();
    expect(arq(2)!.sugestao).toBeUndefined();
    expect(registro().alteracoes.map((a) => [a.acao, a.slot])).toEqual([['moveu', 'fachada'], ['moveu', 'outros'], ['moveu', 'conta_luz_beneficiaria']]);
    // a lista mostra o arquivo no lugar novo
    expect((await get('/clientes/vendasolar/201/docs')).body.arquivos.find((a: any) => a.id === idDe(1))).toMatchObject({ slot: 'fachada' });
  });
  it('recusas por item, sem derrubar o lote: fora de a_conferir, item inexistente, a_conferir de destino, formato, duplicado', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: 'fachada' }, { i: 3, slot: SLOT_A_CONFERIR, mime: 'application/pdf' }, { i: 4, slot: SLOT_A_CONFERIR }, { i: 5, slot: SLOT_A_CONFERIR }]);
    const res = await mover([
      { id: idDe(2), slot: 'padrao' },                    // não está em a_conferir
      { id: idDe(1), slot: 'item_que_nao_existe' },
      { id: idDe(5), slot: SLOT_A_CONFERIR },
      { id: idDe(3), slot: 'fachada' },                   // PDF em item só-foto
      { id: idDe(4), slot: 'disjuntor' },                 // este passa
      { id: idDe(4), slot: 'medidor' },                   // o mesmo id de novo
      { id: idDe(9), slot: 'medidor' },                   // inexistente
    ]);
    expect(res.status).toBe(200);
    expect(res.body.movidos).toEqual([{ id: idDe(4), slot: 'disjuntor' }]);
    expect(res.body.recusados).toEqual([
      { id: idDe(2), slot: 'padrao', motivo: 'fora_de_conferir' },
      { id: idDe(1), slot: 'item_que_nao_existe', motivo: 'slot_invalido' },
      { id: idDe(5), slot: SLOT_A_CONFERIR, motivo: 'slot_invalido' },
      { id: idDe(3), slot: 'fachada', motivo: 'formato_nao_aceito' },
      { id: idDe(4), slot: 'medidor', motivo: 'duplicado' },
      { id: idDe(9), slot: 'medidor', motivo: 'fora_de_conferir' },
    ]);
    expect(slotDe(1)).toBe(SLOT_A_CONFERIR);
    expect(slotDe(2)).toBe('fachada');
    expect(slotDe(4)).toBe('disjuntor');
  });
  it('nada a mover: só recusas, sem gravar', async () => {
    semear([{ i: 1, slot: 'fachada' }]);
    const res = await mover([{ id: idDe(1), slot: 'padrao' }]);
    expect(res.status).toBe(200);
    expect(res.body.movidos).toEqual([]);
    expect(h.gravDocs).toBe(0);
  });
  it('slot de um arquivo só ocupado: sem trocar é recusado com o rótulo do item e nada muda', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: 'fachada' }]);
    const res = await mover([{ id: idDe(1), slot: 'fachada' }]);
    expect(res.status).toBe(200);
    expect(res.body.movidos).toEqual([]);
    expect(res.body.recusados).toEqual([{ id: idDe(1), slot: 'fachada', motivo: 'slot_ocupado', rotulo: 'Foto da fachada' }]);
    expect(slotDe(1)).toBe(SLOT_A_CONFERIR);
    expect(slotDe(2)).toBe('fachada');
    expect(h.gravDocs).toBe(0);
  });
  it('trocar: o arquivo que estava lá VOLTA para a_conferir (nunca apaga) e o novo toma o lugar, numa gravação só', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR, sugestao: { slot: 'fachada', confianca: 'alta', motivo: 'ok', em: 'x' } }, { i: 2, slot: 'fachada' }]);
    const caminhoAntigo = arq(2)!.caminho;
    const res = await mover([{ id: idDe(1), slot: 'fachada', trocar: true }]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, movidos: [{ id: idDe(1), slot: 'fachada' }], devolvidos: [{ id: idDe(2), de: "fachada" }], recusados: [] });
    expect(slotDe(1)).toBe('fachada');
    expect(slotDe(2)).toBe(SLOT_A_CONFERIR);
    expect(h.gravDocs).toBe(1);
    expect(h.objetos.has(caminhoAntigo)).toBe(true);   // o objeto do antigo continua no bucket
    expect(registro().arquivos).toHaveLength(2);
    expect(arq(1)!.sugestao).toBeUndefined();
  });
  it('dois itens do lote para o MESMO item de um arquivo só: o 2º é duplicado (com ou sem trocar) e nenhum id sai em movidos e devolvidos juntos', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: SLOT_A_CONFERIR }, { i: 3, slot: SLOT_A_CONFERIR }, { i: 4, slot: SLOT_A_CONFERIR }]);
    const res = await mover([
      { id: idDe(1), slot: 'fachada' },
      { id: idDe(2), slot: 'fachada', trocar: true },   // trocaria com o 1, que acabou de entrar
      { id: idDe(3), slot: 'fachada' },
      { id: idDe(4), slot: 'padrao' },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.movidos).toEqual([{ id: idDe(1), slot: 'fachada' }, { id: idDe(4), slot: 'padrao' }]);
    expect(res.body.devolvidos).toEqual([]);
    expect(res.body.recusados).toEqual([
      { id: idDe(2), slot: 'fachada', motivo: 'duplicado', rotulo: 'Foto da fachada' },
      { id: idDe(3), slot: 'fachada', motivo: 'duplicado', rotulo: 'Foto da fachada' },
    ]);
    expect([1, 2, 3, 4].map(slotDe)).toEqual(['fachada', SLOT_A_CONFERIR, SLOT_A_CONFERIR, 'padrao']);
  });
  it('o arquivo devolvido por um trocar não volta a entrar no mesmo lote: nunca sai em movidos e em devolvidos juntos', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 5, slot: 'fachada' }]);
    const res = await mover([{ id: idDe(1), slot: 'fachada', trocar: true }, { id: idDe(5), slot: 'padrao' }]);
    expect(res.body.movidos).toEqual([{ id: idDe(1), slot: 'fachada' }]);
    expect(res.body.devolvidos).toEqual([{ id: idDe(5), de: "fachada" }]);
    expect(res.body.recusados).toEqual([{ id: idDe(5), slot: 'padrao', motivo: 'fora_de_conferir' }]);
    const m = res.body.movidos.map((x: any) => x.id);
    expect(res.body.devolvidos.some((d: any) => m.includes(d.id))).toBe(false);
    expect(slotDe(5)).toBe(SLOT_A_CONFERIR);
  });
  it('trocar sem permissão é recusado com sem_permissao (decisão pura: podeRemover falso)', () => {
    const reg: RegistroDocs = {
      ...registroDocsVazio(),
      arquivos: [
        { id: 'novo', slot: SLOT_A_CONFERIR, caminho: `vendasolar/201/${uuid(1)}.jpg`, mime: 'image/jpeg', bytes: 1, em: '', por: '' },
        { id: 'velho', slot: 'fachada', caminho: `vendasolar/201/${uuid(2)}.jpg`, mime: 'image/jpeg', bytes: 1, em: '', por: '' },
      ],
    };
    const base = { reg, itens: [{ id: 'novo', slot: 'fachada', trocar: true }], semDinheiro: false, por: 'x', agora: '2026-12-05T15:00:00.000Z' };
    const sem = planejarMoverLote({ ...base, podeTrocar: false });
    expect(sem.movidos).toEqual([]);
    expect(sem.recusados).toEqual([{ id: 'novo', slot: 'fachada', motivo: 'sem_permissao', rotulo: 'Foto da fachada' }]);
    expect(sem.reg).toBe(reg);
    const com = planejarMoverLote({ ...base, podeTrocar: true });
    expect(com.movidos).toEqual([{ id: 'novo', slot: 'fachada' }]);
    expect(com.devolvidos).toEqual([{ id: 'velho', de: 'fachada' }]);
    expect(com.reg.arquivos.map((a) => [a.id, a.slot])).toEqual([['novo', 'fachada'], ['velho', SLOT_A_CONFERIR]]);
  });
  it('slot com preço para quem não vê o valor é recusado (sem_valor); quem vê move; trocar num item com preço é recusado', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: SLOT_A_CONFERIR }]);
    const diego = await mover([{ id: idDe(1), slot: 'orcamento' }, { id: idDe(2), slot: 'contrato_externo' }], DIEGO);
    expect(diego.status).toBe(200);
    expect(diego.body.movidos).toEqual([]);
    expect(diego.body.recusados.map((x: any) => x.motivo)).toEqual(['sem_valor', 'sem_valor']);
    expect(slotDe(1)).toBe(SLOT_A_CONFERIR);
    const nilce = await mover([{ id: idDe(1), slot: 'orcamento' }]);
    expect(nilce.body.movidos).toEqual([{ id: idDe(1), slot: 'orcamento' }]);
    // o orçamento já está lá: trocar mandaria o antigo (com preço) para a fila, que quem não vê o valor também lista
    const troca = await mover([{ id: idDe(2), slot: 'orcamento', trocar: true }]);
    expect(troca.body.movidos).toEqual([]);
    expect(troca.body.recusados).toEqual([{ id: idDe(2), slot: 'orcamento', motivo: 'slot_ocupado', rotulo: 'Orçamento ou proposta' }]);
    expect(slotDe(1)).toBe('orcamento');
  });
  it('item de vários: respeita o teto do item contando os movimentos do próprio lote', async () => {
    const fotos = Array.from({ length: 40 }, (_, k) => ({ i: 100 + k, slot: 'conta_luz_beneficiaria' }));
    semear([...fotos, { i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: SLOT_A_CONFERIR }, { i: 3, slot: SLOT_A_CONFERIR }]);
    // conta_luz_beneficiaria já tem 40 (o teto do item)
    const res = await mover([{ id: idDe(1), slot: 'conta_luz_beneficiaria' }, { id: idDe(2), slot: 'documento_imovel' }]);
    expect(res.body.recusados).toEqual([{ id: idDe(1), slot: 'conta_luz_beneficiaria', motivo: 'muitos_no_item', rotulo: 'Conta de luz da unidade que recebe o excedente' }]);
    expect(res.body.movidos).toEqual([{ id: idDe(2), slot: 'documento_imovel' }]);
  });
  it('perdeu a corrida na gravação: planeja de novo com o registro atual e não repete o que já foi movido', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: SLOT_A_CONFERIR }]);
    // outra pessoa grava (updated_at muda) entre a leitura e a escrita da 1ª tentativa: o 1º `update` falha pelo CAS
    const real = h.linhas.get.bind(h.linhas);
    let tocou = false;
    vi.spyOn(h.linhas, 'get').mockImplementation((k: string) => {
      const l = real(k);
      if (!tocou && k === CHAVE && l) { tocou = true; h.linhas.set(CHAVE, { value: l.value, updated_at: 'd-outro' }); }
      return l;
    });
    const res = await mover([{ id: idDe(1), slot: 'fachada' }, { id: idDe(2), slot: 'padrao' }]);
    expect(res.status).toBe(200);
    expect(res.body.movidos).toHaveLength(2);
    expect([slotDe(1), slotDe(2)]).toEqual(['fachada', 'padrao']);
    expect(h.gravDocs).toBe(1);
  });
});

// ── Ganchos ──────────────────────────────────────────────────────────────────

const subir = async (slot: string, i: number) => {
  const u = await post('/clientes/vendasolar/201/docs/upload-url', { slot, mime: 'image/jpeg', bytes: JPG.length });
  expect(u.status).toBe(200);
  h.objetos.set(u.body.caminho, JPG);
  const reg = await post('/clientes/vendasolar/201/docs', { slot, caminho: u.body.caminho });
  expect(reg.status).toBe(200);
  return reg.body.arquivo.id as string;
};

describe('ganchos de depois do registro', () => {
  it('upload em a_conferir NÃO dispara leitura, Trello nem portão (e aceita vários, no teto de 60)', async () => {
    const a = await subir(SLOT_A_CONFERIR, 1);
    const b = await subir(SLOT_A_CONFERIR, 2);
    expect(a).not.toBe(b);
    await new Promise((r2) => setTimeout(r2, 20));
    expect(h.leituras).toEqual([]);
    expect(h.disparos).toEqual([]);
    expect(h.portoes).toEqual([]);
    expect(registro().arquivos.map((x) => x.slot)).toEqual([SLOT_A_CONFERIR, SLOT_A_CONFERIR]);
  });
  it('controle: o upload direto em item legível, de datasheet e de foto da entrega dispara os ganchos de sempre', async () => {
    const id1 = await subir('documento_titular', 1);
    const id2 = await subir('datasheet_modulo', 2);
    const id3 = await subir('log_conferencia', 3);
    await vi.waitFor(() => { expect(h.leituras).toEqual([id1]); expect(h.disparos).toEqual([201]); expect(h.portoes).toEqual([id3]); });
    expect(id2).toBeTruthy();
  });
  it('mover-lote: o destino legível dispara a leitura (uma por arquivo, em fila), o Trello uma vez e o portão uma vez com todos os ids', async () => {
    semear([
      { i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: SLOT_A_CONFERIR }, { i: 3, slot: SLOT_A_CONFERIR },
      { i: 4, slot: SLOT_A_CONFERIR }, { i: 5, slot: SLOT_A_CONFERIR }, { i: 6, slot: SLOT_A_CONFERIR },
    ]);
    const res = await mover([
      { id: idDe(1), slot: 'documento_titular' }, { id: idDe(2), slot: 'conta_luz' },     // legíveis
      { id: idDe(3), slot: 'datasheet_modulo' }, { id: idDe(4), slot: 'datasheet_inversor' },   // Trello
      { id: idDe(5), slot: 'log_conferencia' }, { id: idDe(6), slot: 'obra_foto' },       // portão
    ]);
    expect(res.status).toBe(200);
    expect(res.body.movidos).toHaveLength(6);
    await vi.waitFor(() => {
      expect(h.leituras).toEqual([idDe(1), idDe(2)]);
      expect(h.disparos).toEqual([201]);
      expect(h.portoes).toEqual([[idDe(5), idDe(6)]]);
    });
  });
  it('mover-lote para um item que não dispara nada (foto de fachada) não dispara nada', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    await mover([{ id: idDe(1), slot: 'fachada' }]);
    await new Promise((r2) => setTimeout(r2, 20));
    expect(h.leituras).toEqual([]);
    expect(h.disparos).toEqual([]);
    expect(h.portoes).toEqual([]);
  });
  it('mover-lote com contrato e procuração: o número da obra é tentado UMA vez só e vem em `numero` (sem contrato nem procuração, não vem)', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: SLOT_A_CONFERIR }, { i: 3, slot: SLOT_A_CONFERIR }]);
    const res = await mover([{ id: idDe(1), slot: 'contrato_assinado' }, { id: idDe(2), slot: 'procuracao' }, { id: idDe(3), slot: 'fachada' }]);
    expect(res.status).toBe(200);
    expect(res.body.movidos).toHaveLength(3);
    expect(h.numeros).toEqual([201]);
    expect(res.body.numero).toEqual({ ok: true, codigo: '777' });
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    h.numeros = [];
    const sem = await mover([{ id: idDe(1), slot: 'fachada' }]);
    expect(h.numeros).toEqual([]);
    expect('numero' in sem.body).toBe(false);
  });
  it('mover pelo PATCH de a_conferir para o contrato devolve `numero`; o upload direto continua tentando o número como antes', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }]);
    const de = await request(app).patch(`/gerador/clientes/vendasolar/201/docs/${idDe(1)}`).set('Authorization', NILCE).send({ slot: 'contrato_assinado' });
    expect(de.status).toBe(200);
    expect(de.body.numero).toEqual({ ok: true, codigo: '777' });
    expect(h.numeros).toEqual([201]);
    h.numeros = [];
    const up = await post('/clientes/vendasolar/201/docs/upload-url', { slot: 'procuracao', mime: 'image/jpeg', bytes: JPG.length });
    h.objetos.set(up.body.caminho, JPG);
    const reg = await post('/clientes/vendasolar/201/docs', { slot: 'procuracao', caminho: up.body.caminho });
    expect(reg.status).toBe(200);
    expect(reg.body.numero).toEqual({ ok: true, codigo: '777' });
    expect(h.numeros).toEqual([201]);
  });
  it('PATCH com trocar a partir de a_conferir é recusado com 400 (a troca é só pelo mover-lote): o orçamento com preço não vai para a fila', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: 'orcamento' }, { i: 3, slot: 'fachada' }]);
    const antes = JSON.stringify(registro());
    const patch = (id: number, corpo: object, auth = NILCE) => request(app).patch(`/gerador/clientes/vendasolar/201/docs/${idDe(id)}`).set('Authorization', auth).send(corpo);
    const r1 = await patch(1, { slot: 'orcamento', trocar: true });
    expect(r1.status).toBe(400);
    expect(r1.body.motivo).toBe('troca_so_pelo_lote');
    expect((await patch(1, { slot: 'fachada', trocar: true })).status).toBe(400);
    expect((await patch(1, { slot: 'orcamento', trocar: true }, DIEGO)).status).toBe(403);   // quem não vê o valor nem chega ao item com preço
    expect(JSON.stringify(registro())).toBe(antes);
    expect(h.gravDocs).toBe(0);
    expect([1, 2, 3].map(slotDe)).toEqual([SLOT_A_CONFERIR, 'orcamento', 'fachada']);
    // nenhum caminho do PATCH põe arquivo em a_conferir: sair de um item com preço para a fila também é recusado
    expect((await patch(2, { slot: SLOT_A_CONFERIR })).status).toBe(400);
    expect((await patch(2, { slot: SLOT_A_CONFERIR, trocar: true })).status).toBe(400);
    expect(slotDe(2)).toBe('orcamento');
    // o move comum a partir de a_conferir (sem trocar) segue valendo
    expect((await patch(1, { slot: 'padrao' })).status).toBe(200);
    expect(slotDe(1)).toBe('padrao');
  });
  it('as recusas do lote não disparam nada', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR }, { i: 2, slot: 'conta_luz' }]);
    await mover([{ id: idDe(1), slot: 'conta_luz' }]);   // item de um arquivo só, ocupado, sem trocar
    await new Promise((r2) => setTimeout(r2, 20));
    expect(h.leituras).toEqual([]);
  });
  it('mover pelo PATCH, de a_conferir para um item legível, também dispara a leitura; mover PARA a_conferir pelo PATCH é recusado', async () => {
    semear([{ i: 1, slot: SLOT_A_CONFERIR, sugestao: { slot: 'documento_titular', confianca: 'alta', motivo: 'ok', em: 'x' } }, { i: 2, slot: 'fachada' }]);
    const para = await request(app).patch(`/gerador/clientes/vendasolar/201/docs/${idDe(2)}`).set('Authorization', NILCE).send({ slot: SLOT_A_CONFERIR });
    expect(para.status).toBe(400);
    expect(slotDe(2)).toBe('fachada');
    const de = await request(app).patch(`/gerador/clientes/vendasolar/201/docs/${idDe(1)}`).set('Authorization', NILCE).send({ slot: 'documento_titular' });
    expect(de.status).toBe(200);
    expect(de.body.arquivo.sugestao).toBeUndefined();
    expect(arq(1)!.sugestao).toBeUndefined();
    await vi.waitFor(() => expect(h.leituras).toEqual([idDe(1)]));
  });
});
