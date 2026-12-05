import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';

// ANEXADOR, os destinos que moram FORA de `docs_cliente` (05/12/2026): `caixa` e `compra`. O XML no lugar de espera, os candidatos por permissão e por valor, o `mover-lote`
// que os recusa e as três rotas novas (anexar-caixa, concluir-encaminhado, anexar-compra). Tudo simulado (login, os dois bancos, os buckets, a Anthropic, a leitura do
// caixa e o fluxo da Compra: o que é testado aqui é o que o Anexador decide em volta deles). Dados inventados.

interface Fase2Falso {
  din: { cancelada: boolean; fechada: boolean; veDinheiro: boolean; js: null; jo: null; lig: Record<string, never>; livro: { linhas: unknown[] }; lancamentos: Array<{ arquivo?: { path: string } }> };
  etapa: number | null;
  vend: string;
}
const h = vi.hoisted(() => ({
  usuarios: {} as Record<string, string>,
  cards: [] as Array<Record<string, unknown>>,
  linhas: new Map<string, { value: unknown; updated_at: string }>(),
  objetos: new Map<string, Buffer>(),
  cad: new Map<string, Buffer>(),
  /** O bucket `financeiro-clientes` (a cópia do comprovante e o `.ia.json` ao lado). */
  fin: new Map<string, Buffer>(),
  /** Todo `remove` do Storage: [bucket, caminho]. Prova o que o servidor apagou de verdade. */
  removidos: [] as Array<[string, string]>,
  /** `lerDinheiro` simulado: quantas leituras houve, e em qual delas um lançamento entra no livro (corrida do desfazer). */
  din: { leituras: 0, lancaNaLeitura: 0, caminho: '' },
  tique: 0,
  ia: { fila: [] as Array<{ saida?: unknown }>, chamadas: [] as Array<{ corpo: any }> },
  logs: [] as unknown[][],
  bucketAtualizado: [] as Array<{ allowedMimeTypes?: string[] }>,
  obraFechadaIa: false,
  finalizada: false,
  /** A obra como `lerFase2` a devolve (só o que o Anexador usa). */
  fase2: null as unknown as Fase2Falso,
  /** `subirELerComprovante` simulado: o que recebeu e o que responde. */
  caixa: { chamadas: [] as Array<Record<string, any>>, resposta: null as any, leituras: new Map<string, Record<string, unknown>>(), emCurso: null as null | (() => void) },
  /** As opções com que o servidor pediu URL assinada de um objeto do fichas-docs (para ver quem sai como download). */
  urlOpcoes: [] as Array<[string, unknown]>,

  /** `processarArquivoDaCompra` simulado. */
  compra: { chamadas: [] as Array<Record<string, any>>, resposta: null as any, emCurso: null as null | (() => Promise<void>) },
  /** Quantas vezes o limite de IA (`aiLimiter`) rodou: as rotas que chamam a IA o levam na fila; o resto não. */
  limiteIa: 0,
  /** O que `lerNfeXml` responde (o leitor de verdade é testado em outro arquivo). */
  xmlLe: true,
}));

vi.mock('../middleware/rateLimiter', async (orig) => {
  const real = await orig<typeof import('../middleware/rateLimiter')>();
  // O limite real (10 por minuto) é do `express-rate-limit` e conta entre testes; aqui só se conta quantas vezes ele entrou na fila.
  return { ...real, aiLimiter: (_q: unknown, _s: unknown, next: () => void) => { h.limiteIa++; next(); } };
});
vi.mock('../services/gerador/leituraGravacao', async (orig) => {
  const real = await orig<typeof import('../services/gerador/leituraGravacao')>();
  return { ...real, obraAbertaParaIa: async () => !h.obraFechadaIa };
});
vi.mock('../services/gerador/jornadaCorte', async (orig) => {
  const real = await orig<typeof import('../services/gerador/jornadaCorte')>();
  return { ...real, obraFinalizada: async () => h.finalizada };
});
vi.mock('../services/gerador/nfeXml', async (orig) => {
  const real = await orig<typeof import('../services/gerador/nfeXml')>();
  return { ...real, lerNfeXml: () => (h.xmlLe ? { ok: true as const, nota: {} } : { ok: false as const, motivo: 'malformado' as const }) };
});
vi.mock('../services/gerador/financeiroArquivos', async (orig) => {
  const real = await orig<typeof import('../services/gerador/financeiroArquivos')>();
  return {
    ...real,
    lerLeituraDoArquivo: async (p: string) => h.caixa.leituras.get(p) ?? null,
  };
});
vi.mock('../routes/geradorJornadaObra', async (orig) => {
  const real = await orig<typeof import('../routes/geradorJornadaObra')>();
  return { ...real, lerFase2: async () => h.fase2 };
});
vi.mock('../routes/geradorJornadaDinheiro', async (orig) => {
  const real = await orig<typeof import('../routes/geradorJornadaDinheiro')>();
  return {
    ...real,
    lerDinheiro: async () => {
      h.din.leituras += 1;
      // Corrida: o lançamento (outra trava, `fin_conta`) entra no livro logo depois da conferência e antes da troca da marca.
      if (h.din.lancaNaLeitura && h.din.leituras >= h.din.lancaNaLeitura) h.fase2.din.lancamentos = [...h.fase2.din.lancamentos, { arquivo: { path: h.din.caminho } }];
      return h.fase2.din;
    },
    etapaMaxima: async () => 8,
    subirELerComprovante: async (_g: unknown, e: Record<string, any>) => { h.caixa.chamadas.push(e); h.caixa.emCurso?.(); return h.caixa.resposta; },
  };
});
vi.mock('../routes/geradorJornadaCompra', async (orig) => {
  const real = await orig<typeof import('../routes/geradorJornadaCompra')>();
  return {
    ...real,
    processarArquivoDaCompra: async (_g: unknown, _f: unknown, e: Record<string, any>) => {
      h.compra.chamadas.push(e);
      if (h.compra.emCurso) await h.compra.emCurso();
      return h.compra.resposta;
    },
  };
});
vi.mock('../services/gerador/jornadaDinheiroBanco', async (orig) => {
  const real = await orig<typeof import('../services/gerador/jornadaDinheiroBanco')>();
  const { AJUSTES_PADRAO } = await import('../services/gerador/jornadaDinheiro');
  return { ...real, lerAjustes: async () => ({ ajustes: { ...AJUSTES_PADRAO, dinheiro_aberto: false }, valido: true, versao: null }) };
});
vi.mock('../utils/logger', () => ({
  logger: {
    error: (...a: unknown[]) => { h.logs.push(a); }, warn: (...a: unknown[]) => { h.logs.push(a); }, info: (...a: unknown[]) => { h.logs.push(a); },
  },
}));
vi.mock('../utils/anthropicClient', () => ({
  novoAnthropic: () => ({
    messages: {
      stream: (corpo: any) => {
        h.ia.chamadas.push({ corpo });
        const e = h.ia.fila.shift() ?? { saida: { slot: 'nao_sei', confianca: 'baixa' } };
        return { finalMessage: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(e.saida) }] }) };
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
      // O bucket como estava em produção ANTES do XML: sem `application/xml` e sem o KMZ (a lista de 6 tipos mais antiga que existe).
      getBucket: async (nome: string) => ({
        data: nome === 'cadastros-venda'
          ? { public: false, file_size_limit: 262144, allowed_mime_types: ['application/json'] }
          : { public: false, file_size_limit: 52428800, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'application/vnd.google-earth.kmz', 'application/vnd.google-earth.kml+xml'] },
        error: null,
      }),
      createBucket: async () => ({ data: {}, error: null }),
      updateBucket: async (_n: string, o: { allowedMimeTypes?: string[] }) => { h.bucketAtualizado.push(o); return { data: {}, error: null }; },
      from: (nome: string) => {
        const cadastro = nome === 'cadastros-venda';
        const mapa = cadastro ? h.cad : nome === 'financeiro-clientes' ? h.fin : h.objetos;
        return {
          info: async (p: string) => {
            const t = mapa.get(p);
            return t === undefined
              ? { data: null, error: { message: 'Object not found', statusCode: '404' } }
              : { data: { id: 'o1', name: p, size: t.length, contentType: p.endsWith('.pdf') ? 'application/pdf' : p.endsWith('.xml') ? 'application/xml' : 'image/jpeg' }, error: null };
          },
          download: async (p: string) => {
            const t = mapa.get(p);
            return t === undefined
              ? { data: null, error: { message: '{}', status: 400 } }
              : { data: { text: async () => t.toString('utf8'), arrayBuffer: async () => t.buffer.slice(t.byteOffset, t.byteOffset + t.byteLength) }, error: null };
          },
          upload: async (p: string, corpo: Buffer) => { mapa.set(p, Buffer.from(corpo)); return { data: { path: p }, error: null }; },
          remove: async (ps: string[]) => { for (const p of ps) { h.removidos.push([nome, p]); mapa.delete(p); } return { data: [], error: null }; },
          list: async () => ({ data: [], error: null }),
          createSignedUploadUrl: async (p: string) => ({ data: { signedUrl: 'https://up.test/u?x=1', token: 'tok-1', path: p }, error: null }),
          createSignedUrl: async (p: string, _s?: number, o?: unknown) => { h.urlOpcoes.push([p, o]); return { data: { signedUrl: `https://bytes.test/${encodeURIComponent(p)}` }, error: null }; },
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
import { mountDocsDestinos, sugestaoDoCaixa, MARCA_COMPRA_MS } from '../routes/geradorClientesDocsDestinos';
import { limparCacheBucketDocs } from '../services/gerador/docsClienteBanco';
import { limparCacheBucketCadastros } from '../services/gerador/cadastroVendaBanco';
import { invalidarCachesHub, reiniciarLogsDoHub } from '../services/gerador/vendaSolarHub';
import { SLOT_A_CONFERIR, MIMES_DO_BUCKET, lerRegistroDocs, mimeServeAoItem, itemDoCatalogo, assinaturaBate, type ArquivoDoc } from '../services/gerador/docsCliente';
import { classificarArquivo, montarCandidatos, planejarMoverLote, type Candidato } from '../services/gerador/anexador';

const r = Router();
mountClientes(r);
mountClientesDocs(r);
mountDocsDestinos(r);
const app = express();
app.use(express.json());
app.use('/gerador', r);

const NILCE = 'Bearer tk-nilce';   // vendedora do card 201, ADM e vê o valor
const CARLA = 'Bearer tk-carla';   // sem posse
const DIEGO = 'Bearer tk-diego';   // posse e etapa dele, mas não vê o valor
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PDF = Buffer.from('%PDF-1.4\ncomprovante de teste\n%%EOF');
const XML = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><nfeProc><NFe/></nfeProc>');
const CHAVE = 'docs_cliente:vendasolar:201';
const FIN = 'fin/201/202612/bbbbbbbb-bbbb-4bbb-8bbb-000000000001.pdf';
const FIN2 = 'fin/201/202612/bbbbbbbb-bbbb-4bbb-8bbb-000000000002.pdf';

const idDe = (i: number): string => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;
const uuid = (i: number): string => `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, '0')}`;
const get = (url: string, auth = NILCE) => request(app).get(`/gerador${url}`).set('Authorization', auth);
const post = (url: string, corpo: unknown, auth = NILCE) => request(app).post(`/gerador${url}`).set('Authorization', auth).send(corpo as object);
const classificar = (ids: string[], auth = NILCE) => post('/clientes/vendasolar/201/docs/classificar', { ids }, auth);
const mover = (itens: unknown[], auth = NILCE) => post('/clientes/vendasolar/201/docs/mover-lote', { itens }, auth);
const anexarCaixa = (id: string, auth = NILCE) => post('/clientes/vendasolar/201/docs/anexar-caixa', { id }, auth);
const concluir = (id: string, auth = NILCE) => post('/clientes/vendasolar/201/docs/concluir-encaminhado', { id }, auth);
const anexarCompra = (id: string, auth = NILCE) => post('/clientes/vendasolar/201/docs/anexar-compra', { id }, auth);
const desfazer = (id: string, auth = NILCE) => post('/clientes/vendasolar/201/docs/desfazer-encaminhado', { id }, auth);

type EncSemente = { destino: string; arquivo_path?: string; em: string };
interface Semente { i: number; slot?: string; mime?: string; bytes?: number; sugestao?: unknown; encaminhado?: EncSemente }
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'application/pdf': 'pdf', 'application/xml': 'xml' };
const CONTEUDO: Record<string, Buffer> = { 'image/jpeg': JPG, 'application/pdf': PDF, 'application/xml': XML };
/** Põe arquivos no registro da venda 201 (e os bytes no bucket). O arquivo `i` tem id `idDe(i)` e, por padrão, espera em `a_conferir`. */
const semear = (arquivos: Semente[]): void => {
  h.linhas.set(CHAVE, {
    updated_at: 'd0',
    value: {
      arquivos: arquivos.map((a) => {
        const mime = a.mime ?? 'image/jpeg';
        const caminho = `vendasolar/201/${uuid(a.i)}.${EXT[mime]}`;
        h.objetos.set(caminho, CONTEUDO[mime]);
        return {
          id: idDe(a.i), slot: a.slot ?? SLOT_A_CONFERIR, caminho, mime, bytes: a.bytes ?? CONTEUDO[mime].length, em: '2026-12-05T10:00:00.000Z', por: 'nilce',
          ...(a.sugestao ? { sugestao: a.sugestao } : {}), ...(a.encaminhado ? { encaminhado: a.encaminhado } : {}),
        };
      }),
      alteracoes: [], apagados: [],
    },
  });
};
const registro = () => h.linhas.get(CHAVE)!.value as { arquivos: Array<ArquivoDoc>; apagados: string[]; alteracoes: Array<{ acao: string; slot?: string }> };
const arq = (i: number) => registro().arquivos.find((a) => a.id === idDe(i));
const caminhoDe = (i: number): string => `vendasolar/201/${uuid(i)}.${EXT[registro().arquivos.find((a) => a.id === idDe(i))?.mime ?? 'image/jpeg']}`;

const novaFase2 = (): Fase2Falso => ({
  din: { cancelada: false, fechada: false, veDinheiro: true, js: null, jo: null, lig: {}, livro: { linhas: [] }, lancamentos: [] },
  etapa: 5, vend: 'nilce',
});
const linhaSemComprovante = (id: string, extra: Record<string, unknown> = {}) => ({
  id, tipo: 'saida', sem_comprovante: true, estorno_de: null, estornada: null, comissao: null, grupo: 'material', categoria: 'material', criado_por: 'nilce',
  descricao: 'Cabos', valor_centavos: 123456, data: '2026-12-01', etapa: 4, ...extra,
});
const respostaCaixaOk = (path = FIN) => ({
  ok: true as const, arquivo: { path, nome: 'comprovante.pdf', tipo: 'application/pdf', tamanho: PDF.length, url: null }, leitura: 'ok', nota: null, sugestao: { valor_centavos: 123456 },
});
const leituraGravada = (extra: Record<string, unknown> = {}) => ({
  leitura: 'ok', sugestao: { valor_centavos: 123456, data: '2026-12-01', forma: 'pix', categoria_sugerida: 'material', tipo: 'pix', ...extra },
});
const respostaCompra = (resultado: string, extra: Record<string, unknown> = {}) => ({ http: 200, json: { ok: true, leitura_compra: { resultado } }, resultado, anexado: false, ...extra });

beforeEach(() => {
  process.env.SOLAR_ADM = 'thiago,nilce';
  h.usuarios = { 'tk-nilce': 'nilce@irmaosnaobra.app', 'tk-carla': 'carla@irmaosnaobra.app', 'tk-diego': 'diego@irmaosnaobra.app' };
  h.cards = [{ id: 201, cliente_nome: 'Ana Souza', cliente_telefone: '', cidade: '', vendedor_nome: 'Nilce', created_by: 'lp_solar', status: 'fechou', created_at: '2026-09-10T15:00:00.000Z' }];
  h.linhas = new Map(); h.objetos = new Map(); h.cad = new Map();
  h.fin = new Map([[FIN, PDF], [`${FIN}.ia.json`, Buffer.from('{"leitura":"ok"}')]]); h.removidos = [];
  h.din = { leituras: 0, lancaNaLeitura: 0, caminho: '' };
  h.tique = 0; h.ia.fila = []; h.ia.chamadas = []; h.logs = []; h.bucketAtualizado = [];
  h.obraFechadaIa = false; h.finalizada = false; h.xmlLe = true; h.limiteIa = 0; h.urlOpcoes = [];
  h.fase2 = novaFase2();
  h.caixa.chamadas = []; h.caixa.emCurso = null; h.caixa.resposta = respostaCaixaOk(); h.caixa.leituras = new Map([[FIN, leituraGravada()]]);
  h.compra.chamadas = []; h.compra.resposta = respostaCompra('lido'); h.compra.emCurso = null;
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

// ── XML no lugar de espera ───────────────────────────────────────────────────

describe('XML no lugar de espera', () => {
  it('só a_conferir serve ao XML; os outros itens continuam recusando', () => {
    expect(mimeServeAoItem(itemDoCatalogo('vendasolar', SLOT_A_CONFERIR)!, 'application/xml')).toBe(true);
    for (const slot of ['documento_titular', 'fachada', 'outros', 'orcamento', 'kmz', 'lib_pedido']) expect(mimeServeAoItem(itemDoCatalogo('vendasolar', slot)!, 'application/xml')).toBe(false);
    expect(assinaturaBate('application/xml', Buffer.from('﻿ \n<?xml'))).toBe(true);
    expect(assinaturaBate('application/xml', Buffer.from('MZ\x90\x00'))).toBe(false);
  });
  it('o bucket aceita o XML sem passo manual: a lista nova inclui o tipo e o `garantirBucketDocs` atualiza o bucket antigo sozinho', async () => {
    expect(MIMES_DO_BUCKET).toContain('application/xml');
    expect((await get('/clientes/vendasolar/201/docs')).status).toBe(200);
    expect(h.bucketAtualizado).toHaveLength(1);
    expect(h.bucketAtualizado[0].allowedMimeTypes).toContain('application/xml');
  });
  it('upload-url: text/xml e application/xml na espera viram um caminho .xml com content-type application/xml, até 1 MB', async () => {
    for (const mime of ['text/xml', 'application/xml']) {
      const res = await post('/clientes/vendasolar/201/docs/upload-url', { slot: SLOT_A_CONFERIR, mime, bytes: 5000 });
      expect(res.status).toBe(200);
      expect(res.body.caminho).toMatch(/^vendasolar\/201\/[0-9a-f-]{36}\.xml$/);
      expect(res.body.cabecalhos['content-type']).toBe('application/xml');
    }
    expect((await post('/clientes/vendasolar/201/docs/upload-url', { slot: SLOT_A_CONFERIR, mime: 'text/xml', bytes: 1_000_001 })).status).toBe(400);
    expect((await post('/clientes/vendasolar/201/docs/upload-url', { slot: SLOT_A_CONFERIR, mime: 'text/xml', bytes: 1_000_000 })).status).toBe(200);
    // Nenhum outro item aceita XML.
    for (const slot of ['fachada', 'documento_titular', 'outros']) expect((await post('/clientes/vendasolar/201/docs/upload-url', { slot, mime: 'text/xml', bytes: 5000 })).status).toBe(400);
  });
  it('registrar: o XML entra na espera (a assinatura tem que ser de XML) e é recusado em qualquer outro item', async () => {
    const novo = (i: number, conteudo: Buffer) => { const c = `vendasolar/201/${uuid(i)}.xml`; h.objetos.set(c, conteudo); return c; };
    const ok = await post('/clientes/vendasolar/201/docs', { slot: SLOT_A_CONFERIR, caminho: novo(1, XML) });
    expect(ok.status).toBe(200);
    expect(ok.body.arquivo).toMatchObject({ slot: SLOT_A_CONFERIR, mime: 'application/xml' });
    const falso = novo(2, Buffer.from('MZ\x90\x00 isto nao e xml'));
    const re = await post('/clientes/vendasolar/201/docs', { slot: SLOT_A_CONFERIR, caminho: falso });
    expect(re.status).toBe(400);
    expect(h.objetos.has(falso)).toBe(false);
    const outro = novo(3, XML);
    expect((await post('/clientes/vendasolar/201/docs', { slot: 'fachada', caminho: outro })).status).toBe(400);
    expect(registro().arquivos).toHaveLength(1);
  });
  it('o XML sai da API como DOWNLOAD (nunca abre na página); foto e PDF seguem como antes', async () => {
    semear([{ i: 1, mime: 'application/xml' }, { i: 2 }]);
    expect((await get('/clientes/vendasolar/201/docs')).status).toBe(200);
    const opcao = (c: string) => h.urlOpcoes.find(([p]) => p === c)?.[1];
    expect(opcao(caminhoDe(1))).toEqual({ download: true });
    expect(opcao(caminhoDe(2))).toBeUndefined();
  });
  it('registrar: XML que o leitor da NF-e não lê (XHTML com script, SVG, XML qualquer) é recusado com formato_nao_aceito e o objeto é apagado do bucket', async () => {
    const xhtml = Buffer.from('<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script></html>');
    const c = `vendasolar/201/${uuid(1)}.xml`;
    h.objetos.set(c, xhtml);
    h.xmlLe = false;
    const res = await post('/clientes/vendasolar/201/docs', { slot: SLOT_A_CONFERIR, caminho: c });
    expect(res.status).toBe(400);
    expect(res.body.motivo).toBe('formato_nao_aceito');
    expect(h.objetos.has(c)).toBe(false);
    expect(h.linhas.has(CHAVE)).toBe(false);   // nada foi registrado
    h.xmlLe = true;
    h.objetos.set(c, XML);
    expect((await post('/clientes/vendasolar/201/docs', { slot: SLOT_A_CONFERIR, caminho: c })).status).toBe(200);   // o que o leitor lê entra
  });
  it('o XML não sai da espera por um item de documento: mover-lote e PATCH o recusam como formato não aceito', async () => {
    semear([{ i: 1, mime: 'application/xml' }]);
    const lote = await mover([{ id: idDe(1), slot: 'fachada' }, { id: idDe(1), slot: 'outros' }]);
    expect(lote.body.recusados.map((x: any) => x.motivo)).toEqual(['formato_nao_aceito', 'duplicado']);
    const patch = await request(app).patch(`/gerador/clientes/vendasolar/201/docs/${idDe(1)}`).set('Authorization', NILCE).send({ slot: 'outros' });
    expect(patch.status).toBe(400);
    expect(patch.body.motivo).toBe('formato_nao_aceito');
    expect(arq(1)!.slot).toBe(SLOT_A_CONFERIR);
  });
});

// ── Candidatos e classificação ───────────────────────────────────────────────

const chaves = (c: Candidato[]): string[] => c.map((x) => x.chave);
describe('candidatos caixa e compra', () => {
  it('só entram quando a rota os libera E a pessoa vê o valor; sem `destinos` nunca entram', () => {
    expect(chaves(montarCandidatos({ veDinheiro: true }))).not.toContain('caixa');
    expect(chaves(montarCandidatos({ veDinheiro: true, destinos: {} }))).not.toContain('compra');
    const c = montarCandidatos({ veDinheiro: true, destinos: { caixa: true, compra: true } });
    expect(chaves(c).slice(-2)).toEqual(['caixa', 'compra']);
    expect(c.find((x) => x.chave === 'caixa')!.descricao).toBe('Comprovante de pagamento ou de recebimento da obra (Pix, transferência, boleto pago, recibo)');
    expect(c.find((x) => x.chave === 'compra')!.descricao).toBe('Orçamento, pedido ou nota fiscal de FORNECEDOR de equipamento ou material');
    expect(chaves(montarCandidatos({ veDinheiro: true, destinos: { caixa: true, compra: false } }))).toContain('caixa');
    expect(chaves(montarCandidatos({ veDinheiro: true, destinos: { caixa: true, compra: false } }))).not.toContain('compra');
    // Quem não vê o valor nunca os recebe, mesmo com a rota liberando.
    expect(chaves(montarCandidatos({ veDinheiro: false, destinos: { caixa: true, compra: true } }))).not.toEqual(expect.arrayContaining(['caixa']));
    expect(chaves(montarCandidatos({ veDinheiro: false, destinos: { caixa: true, compra: true } }))).not.toContain('compra');
  });
  it('o tipo do arquivo filtra: o caixa não lê XML; a compra lê', () => {
    const xml = chaves(montarCandidatos({ veDinheiro: true, mime: 'application/xml', destinos: { caixa: true, compra: true } }));
    expect(xml).toEqual(['compra']);
    expect(chaves(montarCandidatos({ veDinheiro: true, mime: 'application/pdf', destinos: { caixa: true, compra: true } }))).toEqual(expect.arrayContaining(['caixa', 'compra']));
  });
  it('o prompt explica a diferença entre orçamento e compra e entre os comprovantes de ART/engenheiro e o caixa (só quando há destino próprio)', async () => {
    semear([{ i: 1 }]);
    h.ia.fila.push({ saida: { slot: 'caixa', confianca: 'alta' } });
    const res = await classificar([idDe(1)]);
    expect(res.body.itens[0]).toEqual({ id: idDe(1), slot: 'caixa', confianca: 'alta', motivo: 'ok' });
    const sistema = String(h.ia.chamadas[0].corpo.system);
    expect(sistema).toContain('"caixa"');
    expect(sistema).toContain('"compra"');
    expect(sistema).toMatch(/"orcamento" é a proposta da Irmãos na Obra PARA O CLIENTE/);
    expect(sistema).toMatch(/"compra" é o contrário: documento DE UM FORNECEDOR/);
    expect(sistema).toMatch(/"art_comprovante" e "projeto_comprovante" são só/);
    // O enum da saída inclui os dois.
    expect(JSON.stringify(h.ia.chamadas[0].corpo.output_config)).toContain('caixa');
    expect(arq(1)!.sugestao).toMatchObject({ slot: 'caixa', confianca: 'alta', motivo: 'ok' });
    // Sem destino próprio, o texto da diferença não vai.
    expect(montarCandidatos({ veDinheiro: true }).length).toBeGreaterThan(10);
  });
  it('por permissão: quem não vê o valor, etapa antes da compra, conta fechada e obra cancelada tiram os destinos certos', async () => {
    const candidatosDaChamada = (): string[] => [...String(h.ia.chamadas[h.ia.chamadas.length - 1].corpo.system).matchAll(/^- "([a-z_]+)":/gm)].map((m) => m[1]);
    // Quem vê o valor e pode tudo: os dois.
    semear([{ i: 1 }]);
    await classificar([idDe(1)]);
    expect(candidatosDaChamada()).toEqual(expect.arrayContaining(['caixa', 'compra']));
    // Quem não vê o valor (Diego): nenhum dos dois, nem o orçamento.
    semear([{ i: 1 }]);
    await classificar([idDe(1)], DIEGO);
    expect(candidatosDaChamada()).not.toContain('caixa');
    expect(candidatosDaChamada()).not.toContain('compra');
    // Etapa antes da compra (3): o caixa fica, a compra sai (a mesma regra de `podeSecao`).
    h.fase2.etapa = 3;
    semear([{ i: 1 }]);
    await classificar([idDe(1)]);
    expect(candidatosDaChamada()).toContain('caixa');
    expect(candidatosDaChamada()).not.toContain('compra');
    // Conta fechada: os dois saem.
    h.fase2 = novaFase2(); h.fase2.din.fechada = true;
    semear([{ i: 1 }]);
    await classificar([idDe(1)]);
    expect(candidatosDaChamada()).not.toContain('caixa');
    expect(candidatosDaChamada()).not.toContain('compra');
    // Obra cancelada: idem.
    h.fase2 = novaFase2(); h.fase2.din.cancelada = true;
    semear([{ i: 1 }]);
    await classificar([idDe(1)]);
    expect(candidatosDaChamada()).not.toContain('caixa');
    expect(candidatosDaChamada()).not.toContain('compra');
  });
  it('sugestão caixa/compra gravada por quem pode não é devolvida a quem não pode (rota classificar e lista)', async () => {
    const sug = (slot: string) => ({ slot, confianca: 'alta', motivo: 'ok', em: 'x' });
    semear([{ i: 1, sugestao: sug('caixa') }, { i: 2, sugestao: sug('compra') }]);
    const nilce = await classificar([idDe(1), idDe(2)]);
    expect(nilce.body.itens.map((x: any) => x.slot)).toEqual(['caixa', 'compra']);
    const diego = await classificar([idDe(1), idDe(2)], DIEGO);
    expect(diego.body.itens).toEqual([
      { id: idDe(1), slot: null, confianca: 'baixa', motivo: 'nao_sei' }, { id: idDe(2), slot: null, confianca: 'baixa', motivo: 'nao_sei' },
    ]);
    expect((await get('/clientes/vendasolar/201/docs', NILCE)).body.arquivos.map((a: any) => a.sugestao?.slot)).toEqual(['caixa', 'compra']);
    expect((await get('/clientes/vendasolar/201/docs', DIEGO)).body.arquivos.map((a: any) => a.sugestao)).toEqual([undefined, undefined]);
    h.fase2.etapa = 3;   // a compra ainda não abriu: a lista esconde só a sugestão de compra
    expect((await get('/clientes/vendasolar/201/docs', NILCE)).body.arquivos.map((a: any) => a.sugestao?.slot)).toEqual(['caixa', undefined]);
  });
  it('XML lido pelo leitor da nota vira compra com confiança alta, SEM IA e sem gastar a cota; ilegível vira nao_sei', async () => {
    semear([{ i: 1, mime: 'application/xml' }]);
    const ok = await classificar([idDe(1)]);
    expect(ok.body.itens[0]).toEqual({ id: idDe(1), slot: 'compra', confianca: 'alta', motivo: 'ok' });
    expect(h.ia.chamadas).toHaveLength(0);
    expect([...h.cad.keys()].some((k) => k.includes('anexador'))).toBe(false);   // a cota (registro `vendasolar/201.anexador.json`) não foi tocada
    expect(arq(1)!.sugestao).toMatchObject({ slot: 'compra', confianca: 'alta', motivo: 'ok' });
    h.xmlLe = false;
    semear([{ i: 1, mime: 'application/xml' }]);
    const ruim = await classificar([idDe(1)]);
    expect(ruim.body.itens[0]).toEqual({ id: idDe(1), slot: null, confianca: 'baixa', motivo: 'nao_sei' });
    expect(h.ia.chamadas).toHaveLength(0);
  });
  it('XML de quem não pode usar a Compra: nao_sei, sem gravar a sugestão (quem pode ainda a recebe depois)', async () => {
    semear([{ i: 1, mime: 'application/xml' }]);
    const diego = await classificar([idDe(1)], DIEGO);
    expect(diego.body.itens[0]).toMatchObject({ slot: null, motivo: 'nao_sei' });
    expect(arq(1)!.sugestao).toBeUndefined();
    expect((await classificar([idDe(1)], NILCE)).body.itens[0]).toMatchObject({ slot: 'compra' });
  });
  it('classificarArquivo de XML direto: nunca chama a IA, falha de download é passageira', async () => {
    const cands = montarCandidatos({ veDinheiro: true, mime: 'application/xml', destinos: { compra: true } });
    const arquivo = { caminho: `vendasolar/201/${uuid(1)}.xml`, mime: 'application/xml', bytes: XML.length };
    const cliente = { messages: { stream: () => { throw new Error('a IA não pode ser chamada'); } } };
    expect(await classificarArquivo({ arquivo, candidatos: cands, baixar: async () => XML, cliente: cliente as any })).toEqual({ slot: 'compra', confianca: 'alta', motivo: 'ok' });
    expect(await classificarArquivo({ arquivo, candidatos: cands, baixar: async () => { throw new Error('rede'); }, cliente: cliente as any })).toMatchObject({ slot: null, motivo: 'falha' });
    expect(await classificarArquivo({ arquivo, candidatos: montarCandidatos({ veDinheiro: true, mime: 'application/xml', destinos: { caixa: true } }), baixar: async () => XML, cliente: cliente as any }))
      .toMatchObject({ slot: null, motivo: 'nao_sei' });
  });
});

describe('POST docs/mover-lote com os destinos próprios', () => {
  it('recusa caixa e compra com destino_proprio (têm rota própria) e segue com o resto do lote', async () => {
    semear([{ i: 1 }, { i: 2 }, { i: 3 }]);
    const res = await mover([{ id: idDe(1), slot: 'caixa' }, { id: idDe(2), slot: 'compra' }, { id: idDe(3), slot: 'fachada' }]);
    expect(res.status).toBe(200);
    expect(res.body.recusados).toEqual([{ id: idDe(1), slot: 'caixa', motivo: 'destino_proprio' }, { id: idDe(2), slot: 'compra', motivo: 'destino_proprio' }]);
    expect(res.body.movidos).toEqual([{ id: idDe(3), slot: 'fachada' }]);
    expect(arq(1)!.slot).toBe(SLOT_A_CONFERIR);
    expect(arq(2)!.slot).toBe(SLOT_A_CONFERIR);
  });
  it('planejarMoverLote puro: caixa e compra recusados mesmo sem trocar e para quem vê o valor', () => {
    const reg = lerRegistroDocs({ arquivos: [{ id: idDe(1), slot: SLOT_A_CONFERIR, caminho: `vendasolar/201/${uuid(1)}.jpg`, mime: 'image/jpeg', bytes: 1, em: '', por: '' }] });
    const p = planejarMoverLote({ reg, itens: [{ id: idDe(1), slot: 'caixa', trocar: true }], semDinheiro: false, podeTrocar: true, por: 'x', agora: 'y' });
    expect(p.movidos).toEqual([]);
    expect(p.recusados).toEqual([{ id: idDe(1), slot: 'caixa', motivo: 'destino_proprio' }]);
    expect(p.reg).toBe(reg);
  });
});

// ── O registro guarda o `encaminhado` ───────────────────────────────────────

describe('encaminhado no registro', () => {
  it('o banco devolve só o formato conhecido: caixa com caminho do financeiro, compra sem caminho; lixo é descartado; fora da espera não vale', () => {
    const base = { slot: SLOT_A_CONFERIR, mime: 'image/jpeg', bytes: 1, em: '', por: '' };
    const reg = lerRegistroDocs({
      arquivos: [
        { id: 'a', caminho: `vendasolar/201/${uuid(1)}.jpg`, ...base, encaminhado: { destino: 'caixa', arquivo_path: FIN, em: 'e1', nome: 'Ana.pdf' } },
        { id: 'b', caminho: `vendasolar/201/${uuid(2)}.jpg`, ...base, encaminhado: { destino: 'caixa', arquivo_path: '../../etc/passwd', em: 'e2' } },
        { id: 'c', caminho: `vendasolar/201/${uuid(3)}.jpg`, ...base, encaminhado: { destino: 'compra', arquivo_path: FIN, em: 'e3' } },
        { id: 'd', caminho: `vendasolar/201/${uuid(4)}.jpg`, ...base, encaminhado: { destino: 'outro', em: 'e4' } },
        { id: 'e', caminho: `vendasolar/201/${uuid(5)}.jpg`, ...base, slot: 'fachada', encaminhado: { destino: 'caixa', arquivo_path: FIN, em: 'e5' } },
      ],
    });
    expect(reg.arquivos.map((a) => a.encaminhado)).toEqual([{ destino: 'caixa', arquivo_path: FIN, em: 'e1' }, undefined, { destino: 'compra', em: 'e3' }, undefined, undefined]);
  });
  it('a lista devolve o encaminhado de a_conferir a quem vê o valor e não o devolve a quem não vê', async () => {
    semear([{ i: 1, encaminhado: { destino: 'caixa', arquivo_path: FIN, em: '2026-12-05T14:00:00.000Z' } }]);
    expect((await get('/clientes/vendasolar/201/docs', NILCE)).body.arquivos[0].encaminhado).toEqual({ destino: 'caixa', arquivo_path: FIN, em: '2026-12-05T14:00:00.000Z' });
    expect((await get('/clientes/vendasolar/201/docs', DIEGO)).body.arquivos[0].encaminhado).toBeUndefined();
  });
  it('sugestaoDoCaixa: o tipo vem da categoria, a etapa da categoria e nunca passa da etapa em curso; quem não lança entrada recebe sempre saída', () => {
    const o = { entradaPermitida: true, etapaMaxima: 8 };
    expect(sugestaoDoCaixa(leituraGravada({ categoria_sugerida: 'art' }), o).sugestao).toMatchObject({ tipo: 'saida', categoria: 'art', etapa: 3, valor_centavos: 123456, forma: 'pix' });
    expect(sugestaoDoCaixa(leituraGravada({ categoria_sugerida: 'parcela' }), o).sugestao).toMatchObject({ tipo: 'entrada', categoria: 'parcela', etapa: null });
    expect(sugestaoDoCaixa(leituraGravada({ categoria_sugerida: 'outros' }), o).sugestao).toMatchObject({ tipo: null, etapa: null });
    expect(sugestaoDoCaixa(leituraGravada({ categoria_sugerida: 'frete' }), { ...o, etapaMaxima: 4 }).sugestao).toMatchObject({ tipo: 'saida', etapa: null });
    expect(sugestaoDoCaixa(leituraGravada({ categoria_sugerida: 'outros' }), { ...o, entradaPermitida: false }).sugestao.tipo).toBe('saida');
    expect(sugestaoDoCaixa(null, o)).toEqual({ leitura: 'falhou', sugestao: { tipo: null, valor_centavos: null, data: null, forma: null, categoria: null, etapa: null } });
    expect(sugestaoDoCaixa({ leitura: 'nao_e_comprovante', sugestao: null }, o).leitura).toBe('nao_e_comprovante');
  });
});

// ── anexar-caixa ─────────────────────────────────────────────────────────────

describe('POST docs/anexar-caixa', () => {
  it('posse primeiro (alheia e inexistente dão o mesmo 404), login, corpo e arquivo que não está na espera', async () => {
    semear([{ i: 1 }, { i: 2, slot: 'fachada' }]);
    const alheia = await anexarCaixa(idDe(1), CARLA);
    expect(alheia.status).toBe(404);
    expect((await post('/clientes/vendasolar/999/docs/anexar-caixa', { id: idDe(1) })).body).toEqual(alheia.body);
    expect((await request(app).post('/gerador/clientes/vendasolar/201/docs/anexar-caixa').send({ id: idDe(1) })).status).toBe(401);
    expect((await post('/clientes/vendasolar/201/docs/anexar-caixa', {})).status).toBe(400);
    expect((await post('/clientes/vendasolar/201/docs/anexar-caixa', { id: 'x' })).status).toBe(400);
    expect((await anexarCaixa(idDe(2))).body).toMatchObject({ motivo: 'fora_de_conferir' });   // já está num item
    expect((await anexarCaixa(idDe(7))).status).toBe(404);
    h.finalizada = true;   // obra finalizada abre só para leitura
    expect((await anexarCaixa(idDe(1))).status).toBe(409);
    expect(h.caixa.chamadas).toHaveLength(0);
  });
  it('guarda do caixa: quem não vê o valor 403, conta fechada e obra cancelada 409; nada sobe', async () => {
    semear([{ i: 1 }]);
    expect((await anexarCaixa(idDe(1), DIEGO)).status).toBe(403);
    h.fase2.din.fechada = true;
    expect((await anexarCaixa(idDe(1))).body).toMatchObject({ error: 'conta_fechada' });
    h.fase2 = novaFase2(); h.fase2.din.cancelada = true;
    expect((await anexarCaixa(idDe(1))).body).toMatchObject({ error: 'cancelada' });
    expect(h.caixa.chamadas).toHaveLength(0);
    expect(arq(1)!.encaminhado).toBeUndefined();
  });
  it('tipo e tamanho: XML 400; acima de 3 MB 413 com grande_para_caixa (pelo registro e pelo que o Storage devolve); a função comum que recusa por tamanho também é 413', async () => {
    semear([{ i: 1, mime: 'application/xml' }]);
    expect((await anexarCaixa(idDe(1))).status).toBe(400);
    semear([{ i: 1, bytes: 3 * 1024 * 1024 + 1 }]);
    const g = await anexarCaixa(idDe(1));
    expect(g.status).toBe(413);
    expect(g.body.error).toBe('grande_para_caixa');
    semear([{ i: 1 }]);
    h.objetos.set(caminhoDe(1), Buffer.concat([JPG, Buffer.alloc(3 * 1024 * 1024)]));   // o registro diz pouco, o Storage tem muito
    expect((await anexarCaixa(idDe(1))).body.error).toBe('grande_para_caixa');
    semear([{ i: 1 }]);
    h.caixa.resposta = { ok: false, http: 400, json: { ok: false, error: 'arquivo_grande' } };
    expect((await anexarCaixa(idDe(1))).status).toBe(413);
    expect(h.caixa.chamadas.length).toBe(1);   // só a última chegou na função comum
  });
  it('sobe com a função comum (mesmos bytes, comprovante, a IA liga), devolve a leitura e as saídas sem comprovante, grava o encaminhado e NÃO tira da espera', async () => {
    semear([{ i: 1, mime: 'application/pdf' }]);
    h.fase2.din.livro.linhas = [
      linhaSemComprovante('l1'),
      linhaSemComprovante('l2', { sem_comprovante: false }),            // já tem comprovante
      linhaSemComprovante('l3', { tipo: 'entrada' }),                    // entrada não recebe comprovante depois
      linhaSemComprovante('l4', { estornada: { id: 'e' } }),            // estornada
    ];
    const res = await anexarCaixa(idDe(1));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: true, arquivo_path: FIN, leitura: 'ok',
      sugestao: { tipo: 'saida', valor_centavos: 123456, data: '2026-12-01', forma: 'pix', categoria: 'material', etapa: 4 },
      saidas_sem_comprovante: [{ id: 'l1', descricao: 'Cabos', valor_centavos: 123456, data: '2026-12-01', etapa: 4 }],
    });
    expect(h.caixa.chamadas).toHaveLength(1);
    expect(h.caixa.chamadas[0]).toMatchObject({ doc: 'comprovante', pula: false, media_type: 'application/pdf' });
    expect(Buffer.from(h.caixa.chamadas[0].base64, 'base64').equals(PDF)).toBe(true);
    expect(h.caixa.chamadas[0].nome).toBeUndefined();   // o nome do arquivo nunca vai para o servidor
    expect(h.caixa.chamadas[0].categorias.map((c: any) => c.slug)).toEqual(expect.arrayContaining(['art', 'material', 'parcela']));
    expect(arq(1)!.slot).toBe(SLOT_A_CONFERIR);
    expect(arq(1)!.encaminhado).toEqual({ destino: 'caixa', arquivo_path: FIN, em: '2026-12-05T15:00:00.000Z' });
    expect(h.objetos.has(caminhoDe(1))).toBe(true);
  });
  it('idempotente: a segunda chamada devolve o MESMO arquivo_path, sem subir outra vez e sem chamar a IA de novo (relê o .ia.json)', async () => {
    semear([{ i: 1, mime: 'application/pdf' }]);
    const a = await anexarCaixa(idDe(1));
    h.caixa.leituras.set(FIN, leituraGravada({ valor_centavos: undefined, categoria_sugerida: 'frete' }));   // o que está gravado ao lado do arquivo
    h.caixa.resposta = respostaCaixaOk(FIN2);   // se subisse de novo, voltaria outro caminho
    const b = await anexarCaixa(idDe(1));
    expect(b.status).toBe(200);
    expect(b.body.arquivo_path).toBe(FIN);
    expect(b.body.arquivo_path).toBe(a.body.arquivo_path);
    expect(b.body.sugestao).toMatchObject({ categoria: 'frete', etapa: 5 });   // veio do .ia.json, não da primeira resposta
    expect(h.caixa.chamadas).toHaveLength(1);
    expect(arq(1)!.encaminhado!.arquivo_path).toBe(FIN);
  });
  it('duas chamadas ao mesmo tempo: vale o caminho de quem gravou primeiro', async () => {
    semear([{ i: 1, mime: 'application/pdf' }]);
    const [a, b] = await Promise.all([anexarCaixa(idDe(1)), anexarCaixa(idDe(1))]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.arquivo_path).toBe(b.body.arquivo_path);
    expect(arq(1)!.encaminhado!.arquivo_path).toBe(a.body.arquivo_path);
  });
  it('corrida com a compra, sentido 1: marca compra viva faz o caixa parar com 409 em_andamento ANTES de subir; marca velha não trava', async () => {
    semear([{ i: 1, mime: 'application/pdf', encaminhado: { destino: 'compra', em: new Date(Date.now() - 329_000).toISOString() } }]);
    const res = await anexarCaixa(idDe(1));
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('em_andamento');
    expect(h.caixa.chamadas).toHaveLength(0);
    expect(arq(1)!.encaminhado!.destino).toBe('compra');
    semear([{ i: 1, mime: 'application/pdf', encaminhado: { destino: 'compra', em: new Date(Date.now() - 331_000).toISOString() } }]);
    expect((await anexarCaixa(idDe(1))).status).toBe(200);
    expect(arq(1)!.encaminhado!.destino).toBe('caixa');
  });
  it('corrida com a compra, sentido 1 (no meio do caminho): a compra marca enquanto o caixa sobe; o caixa NÃO sobrescreve a marca e responde 409', async () => {
    semear([{ i: 1, mime: 'application/pdf' }]);
    h.caixa.emCurso = () => {
      const reg = registro();
      reg.arquivos[0].encaminhado = { destino: 'compra', em: new Date().toISOString() };
    };
    const res = await anexarCaixa(idDe(1));
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('em_andamento');
    expect(arq(1)!.encaminhado!.destino).toBe('compra');
  });
  it('corrida com a compra, sentido 2: se o caixa tomou a marca enquanto a compra rodava, a compra NÃO tira o arquivo da espera (saiu_da_espera false) e o objeto fica', async () => {
    semear([{ i: 1, mime: 'application/pdf' }]);
    h.compra.emCurso = async () => {
      const reg = registro();
      reg.arquivos[0].encaminhado = { destino: 'caixa', arquivo_path: FIN, em: new Date().toISOString() };
    };
    const res = await anexarCompra(idDe(1));
    expect(res.status).toBe(200);
    expect(res.body.saiu_da_espera).toBe(false);
    expect(arq(1)!.encaminhado).toEqual(expect.objectContaining({ destino: 'caixa', arquivo_path: FIN }));
    expect(h.objetos.has(caminhoDe(1))).toBe(true);
  });
  it('falha da função comum volta como veio e não grava o encaminhado', async () => {
    semear([{ i: 1 }]);
    h.caixa.resposta = { ok: false, http: 503, json: { ok: false, error: 'bucket_indisponivel' } };
    const res = await anexarCaixa(idDe(1));
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('bucket_indisponivel');
    expect(arq(1)!.encaminhado).toBeUndefined();
  });
  it('o limite de chamadas de IA (10 por minuto) vale aqui e na compra, que leem com IA; concluir não lê e não o leva', async () => {
    semear([{ i: 1 }]);
    await anexarCaixa(idDe(1));
    expect(h.limiteIa).toBe(1);
    await anexarCompra(idDe(1));
    expect(h.limiteIa).toBe(2);
    await concluir(idDe(1));
    expect(h.limiteIa).toBe(2);
  });
  it('não loga dado pessoal nem caminho', async () => {
    semear([{ i: 1 }]);
    await anexarCaixa(idDe(1));
    const log = JSON.stringify([h.logs, (console.error as any).mock.calls]);
    expect(log).not.toContain('Ana');
    expect(log).not.toContain(FIN);
  });
});

// ── concluir-encaminhado ─────────────────────────────────────────────────────

describe('POST docs/concluir-encaminhado', () => {
  const encaminhado = { destino: 'caixa', arquivo_path: FIN, em: '2026-12-05T14:00:00.000Z' };
  it('posse, corpo, arquivo da espera e permissão de valor', async () => {
    semear([{ i: 1, encaminhado }]);
    expect((await concluir(idDe(1), CARLA)).status).toBe(404);
    expect((await post('/clientes/vendasolar/201/docs/concluir-encaminhado', {})).status).toBe(400);
    expect((await concluir(idDe(9))).status).toBe(404);
    expect((await concluir(idDe(1), DIEGO)).status).toBe(403);
    expect(arq(1)).toBeDefined();
  });
  it('sem encaminhado (ou encaminhado à compra) é 409 nao_encaminhado', async () => {
    semear([{ i: 1 }, { i: 2, encaminhado: { destino: 'compra', em: '2026-12-05T14:59:00.000Z' } }]);
    expect((await concluir(idDe(1))).body).toMatchObject({ error: 'nao_encaminhado' });
    expect((await concluir(idDe(2))).body).toMatchObject({ error: 'nao_encaminhado' });
  });
  it('sem lançamento no livro da obra é 409 nao_lancado: o arquivo e o objeto ficam onde estão', async () => {
    semear([{ i: 1, encaminhado }]);
    h.fase2.din.lancamentos = [{ arquivo: { path: FIN2 } }, {}];   // outro comprovante e uma linha sem arquivo
    const res = await concluir(idDe(1));
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('nao_lancado');
    expect(arq(1)).toBeDefined();
    expect(h.objetos.has(caminhoDe(1))).toBe(true);
  });
  it('com o lançamento: tira o arquivo da espera (o caminho vai para apagados) e apaga o objeto do fichas-docs; chamar de novo é 404', async () => {
    semear([{ i: 1, encaminhado }, { i: 2 }]);
    const caminho = caminhoDe(1);
    h.fase2.din.lancamentos = [{ arquivo: { path: FIN } }];
    const res = await concluir(idDe(1));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(arq(1)).toBeUndefined();
    expect(arq(2)).toBeDefined();   // o resto da espera não é tocado
    expect(registro().apagados).toContain(caminho);
    expect(h.objetos.has(caminho)).toBe(false);
    expect((await concluir(idDe(1))).status).toBe(404);
  });
});

// ── anexar-compra ────────────────────────────────────────────────────────────

describe('POST docs/anexar-compra', () => {
  it('posse, corpo, arquivo da espera, valor da obra e a permissão da compra (etapa, conta fechada, cancelada)', async () => {
    semear([{ i: 1 }, { i: 2, slot: 'fachada' }]);
    expect((await anexarCompra(idDe(1), CARLA)).status).toBe(404);
    expect((await post('/clientes/vendasolar/201/docs/anexar-compra', { id: 'x' })).status).toBe(400);
    expect((await anexarCompra(idDe(2))).status).toBe(404);
    expect((await anexarCompra(idDe(1), DIEGO)).status).toBe(403);   // não vê o valor
    h.fase2.etapa = 3;                                                // a compra ainda não abriu
    expect((await anexarCompra(idDe(1))).status).toBe(403);
    h.fase2 = novaFase2(); h.fase2.din.fechada = true;
    expect((await anexarCompra(idDe(1))).status).toBe(409);
    h.fase2 = novaFase2(); h.fase2.din.cancelada = true;
    expect((await anexarCompra(idDe(1))).status).toBe(409);
    expect(h.compra.chamadas).toHaveLength(0);
    expect(arq(1)!.encaminhado).toBeUndefined();
  });
  it('tipo e tamanho: o que não é foto, PDF ou XML é 400; acima de 3 MB (XML, 1 MB) é 413', async () => {
    semear([{ i: 1, bytes: 3 * 1024 * 1024 + 1 }]);
    expect((await anexarCompra(idDe(1))).body.error).toBe('grande_para_compra');
    semear([{ i: 1, mime: 'application/xml', bytes: 1_000_001 }]);
    expect((await anexarCompra(idDe(1))).status).toBe(413);
    semear([{ i: 1, mime: 'application/xml', bytes: 1_000_000 }]);
    expect((await anexarCompra(idDe(1))).status).toBe(200);   // 1 MB certo passa
    expect(h.compra.chamadas).toHaveLength(1);
  });
  it('lido: roda o MESMO fluxo da Compra uma vez com os bytes do arquivo, devolve o que a rota da compra devolve e tira o arquivo da espera (e o objeto)', async () => {
    semear([{ i: 1, mime: 'application/pdf' }, { i: 2 }]);
    const caminho = caminhoDe(1);
    h.compra.resposta = respostaCompra('lido', { json: { ok: true, etapa: 4, leitura_compra: { resultado: 'lido', leitura: 'ia', tipo: 'nota_fiscal' } } });
    const res = await anexarCompra(idDe(1));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, etapa: 4, leitura_compra: { resultado: 'lido', leitura: 'ia', tipo: 'nota_fiscal' }, saiu_da_espera: true });
    expect(h.compra.chamadas).toHaveLength(1);
    expect(h.compra.chamadas[0].media_type).toBe('application/pdf');
    expect(Buffer.from(h.compra.chamadas[0].base64, 'base64').equals(PDF)).toBe(true);
    expect(arq(1)).toBeUndefined();
    expect(arq(2)).toBeDefined();
    expect(registro().apagados).toContain(caminho);
    expect(h.objetos.has(caminho)).toBe(false);
  });
  it('XML entra pela compra com o tipo application/xml', async () => {
    semear([{ i: 1, mime: 'application/xml' }]);
    expect((await anexarCompra(idDe(1))).status).toBe(200);
    expect(h.compra.chamadas[0].media_type).toBe('application/xml');
    expect(Buffer.from(h.compra.chamadas[0].base64, 'base64').equals(XML)).toBe(true);
  });
  it('sem gravar duas vezes: a segunda chamada (o arquivo já saiu da espera) é 404 e não roda a compra de novo', async () => {
    semear([{ i: 1 }]);
    expect((await anexarCompra(idDe(1))).status).toBe(200);
    expect((await anexarCompra(idDe(1))).status).toBe(404);
    expect(h.compra.chamadas).toHaveLength(1);
  });
  it('duas chamadas ao mesmo tempo: uma roda a compra, a outra recebe 409 em_andamento (a marca vai antes)', async () => {
    semear([{ i: 1 }]);
    let solta: () => void = () => {};
    h.compra.emCurso = () => new Promise<void>((ok) => { solta = ok; });
    const primeira = anexarCompra(idDe(1)).then((x) => x);
    for (let k = 0; k < 200 && h.compra.chamadas.length === 0; k++) await new Promise((ok) => setImmediate(ok));
    expect(h.compra.chamadas).toHaveLength(1);
    expect(arq(1)!.encaminhado).toEqual({ destino: 'compra', em: '2026-12-05T15:00:00.000Z' });
    const segunda = await anexarCompra(idDe(1));
    expect(segunda.status).toBe(409);
    expect(segunda.body.error).toBe('em_andamento');
    solta();
    expect((await primeira).status).toBe(200);
    expect(h.compra.chamadas).toHaveLength(1);
    expect(arq(1)).toBeUndefined();
  });
  it('a marca da compra vale 330 s (acima do maxDuration de 300 s): aos 329 s ainda trava, aos 331 s não', async () => {
    expect(MARCA_COMPRA_MS).toBe(330_000);
    semear([{ i: 1, encaminhado: { destino: 'compra', em: new Date(Date.now() - 329_000).toISOString() } }]);
    expect((await anexarCompra(idDe(1))).body.error).toBe('em_andamento');
    semear([{ i: 1, encaminhado: { destino: 'compra', em: new Date(Date.now() - 331_000).toISOString() } }]);
    expect((await anexarCompra(idDe(1))).status).toBe(200);
  });
  it('marca velha (chamada que morreu) não trava: passado o prazo a pessoa tenta de novo; a do caixa trava sempre', async () => {
    const velha = new Date(Date.now() - MARCA_COMPRA_MS - 1000).toISOString();
    semear([{ i: 1, encaminhado: { destino: 'compra', em: velha } }]);
    expect((await anexarCompra(idDe(1))).status).toBe(200);
    expect(h.compra.chamadas).toHaveLength(1);
    semear([{ i: 1, encaminhado: { destino: 'caixa', arquivo_path: FIN, em: velha } }]);
    const noCaixa = await anexarCompra(idDe(1));
    expect(noCaixa.status).toBe(409);
    expect(noCaixa.body.error).toBe('ja_no_caixa');
    expect(h.compra.chamadas).toHaveLength(1);
  });
  it('o que a compra não aceitou (não é documento, cota, erro) fica na espera, SEM a marca, e a resposta diz saiu_da_espera false', async () => {
    for (const [resposta, status] of [[respostaCompra('nao_e_documento'), 200], [respostaCompra('cota'), 200], [{ http: 409, json: { ok: false, error: 'nota_repetida' }, resultado: 'erro', anexado: false }, 409]] as const) {
      semear([{ i: 1 }]);
      h.compra.resposta = resposta;
      const res = await anexarCompra(idDe(1));
      expect(res.status).toBe(status);
      expect(res.body.saiu_da_espera).toBe(false);
      expect(arq(1)).toBeDefined();
      expect(arq(1)!.encaminhado).toBeUndefined();
      expect(h.objetos.has(caminhoDe(1))).toBe(true);
    }
  });
  it('já lido nesta obra (repetido) e guardado só como documento (anexado) contam como "na compra": saem da espera', async () => {
    semear([{ i: 1 }]);
    h.compra.resposta = respostaCompra('repetido');
    expect((await anexarCompra(idDe(1))).body.saiu_da_espera).toBe(true);
    expect(arq(1)).toBeUndefined();
    semear([{ i: 1 }]);
    h.compra.resposta = respostaCompra('falhou', { anexado: true });
    expect((await anexarCompra(idDe(1))).body.saiu_da_espera).toBe(true);
    expect(arq(1)).toBeUndefined();
  });
  it('erro inesperado do fluxo solta a marca e responde 5xx; o arquivo continua esperando', async () => {
    semear([{ i: 1 }]);
    h.compra.emCurso = async () => { throw new Error('banco fora'); };
    const res = await anexarCompra(idDe(1));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(arq(1)).toBeDefined();
    expect(arq(1)!.encaminhado).toBeUndefined();
  });
});

// ── desfazer-encaminhado ─────────────────────────────────────────────────────

describe('POST docs/desfazer-encaminhado', () => {
  const encaminhado = { destino: 'caixa', arquivo_path: FIN, em: '2026-12-05T14:00:00.000Z' };
  it('posse, login, corpo, arquivo da espera; a mesma guarda do caixa (valor 403, conta fechada e cancelada 409)', async () => {
    semear([{ i: 1, encaminhado }, { i: 2, slot: 'fachada' }]);
    expect((await desfazer(idDe(1), CARLA)).status).toBe(404);
    expect((await request(app).post('/gerador/clientes/vendasolar/201/docs/desfazer-encaminhado').send({ id: idDe(1) })).status).toBe(401);
    expect((await post('/clientes/vendasolar/201/docs/desfazer-encaminhado', {})).status).toBe(400);
    expect((await desfazer(idDe(2))).status).toBe(404);
    expect((await desfazer(idDe(1), DIEGO)).status).toBe(403);
    h.fase2.din.fechada = true;
    expect((await desfazer(idDe(1))).body.error).toBe('conta_fechada');
    h.fase2 = novaFase2(); h.fase2.din.cancelada = true;
    expect((await desfazer(idDe(1))).body.error).toBe('cancelada');
    h.fase2 = novaFase2(); h.finalizada = true;
    expect((await desfazer(idDe(1))).status).toBe(409);
    expect(arq(1)!.encaminhado).toBeDefined();
  });
  it('sem encaminhado do caixa (ou com a marca da compra) é 409 nao_encaminhado', async () => {
    semear([{ i: 1 }, { i: 2, encaminhado: { destino: 'compra', em: '2026-12-05T14:59:00.000Z' } }]);
    expect((await desfazer(idDe(1))).body.error).toBe('nao_encaminhado');
    expect((await desfazer(idDe(2))).body.error).toBe('nao_encaminhado');
  });
  it('algum lançamento já usa o arquivo_path: 409 ja_lancado, nada é apagado e a marca fica (a tela chama o concluir)', async () => {
    semear([{ i: 1, encaminhado }]);
    h.fase2.din.lancamentos = [{ arquivo: { path: FIN } }];
    const res = await desfazer(idDe(1));
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('ja_lancado');
    expect(arq(1)!.encaminhado).toEqual(encaminhado);
  });
  it('sem lançamento: SÓ tira a marca (o arquivo volta a ser item normal da espera, no mesmo slot); a cópia e a leitura do financeiro ficam intactas', async () => {
    semear([{ i: 1, mime: 'application/pdf', encaminhado }]);
    h.fase2.din.lancamentos = [{ arquivo: { path: FIN2 } }];   // outro comprovante: não é este
    const res = await desfazer(idDe(1));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(arq(1)!.slot).toBe(SLOT_A_CONFERIR);
    expect(arq(1)!.encaminhado).toBeUndefined();
    expect(h.objetos.has(caminhoDe(1))).toBe(true);            // o arquivo da espera continua lá
    // Nada foi apagado do `financeiro-clientes`: nem a cópia, nem o `.ia.json` (o `remove` do Storage registra toda chamada).
    expect(h.removidos.filter(([b]) => b === 'financeiro-clientes')).toEqual([]);
    expect(h.fin.has(FIN)).toBe(true);
    expect(h.fin.has(`${FIN}.ia.json`)).toBe(true);
    // Idempotente: sem marca, chamar de novo é nao_encaminhado.
    expect((await desfazer(idDe(1))).body.error).toBe('nao_encaminhado');
  });
  it('corrida: o lançamento entra no livro entre a conferência e a troca da marca: a marca volta e a resposta é 409 ja_lancado', async () => {
    semear([{ i: 1, mime: 'application/pdf', encaminhado }]);
    h.din = { leituras: 0, lancaNaLeitura: 2, caminho: FIN };   // a 1ª leitura (a conferência) vê o livro vazio; a 2ª (depois da troca) já vê o lançamento
    const res = await desfazer(idDe(1));
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('ja_lancado');
    expect(h.din.leituras).toBe(2);
    expect(arq(1)!.encaminhado).toMatchObject({ destino: 'caixa', arquivo_path: FIN });   // o arquivo não fica preso na espera sem marca
    expect(h.removidos.filter(([b]) => b === 'financeiro-clientes')).toEqual([]);
    expect(h.fin.has(FIN)).toBe(true);
    // E o concluir segue possível (a tela chama o concluir quando recebe ja_lancado).
    expect((await concluir(idDe(1))).status).toBe(200);
    expect(arq(1)).toBeUndefined();
  });
  it('sem a corrida o desfazer lê o livro duas vezes (antes e depois da troca) e a marca sai', async () => {
    semear([{ i: 1, mime: 'application/pdf', encaminhado }]);
    expect((await desfazer(idDe(1))).status).toBe(200);
    expect(h.din.leituras).toBe(2);
    expect(arq(1)!.encaminhado).toBeUndefined();
  });
  it('depois de desfazer o anexar-compra deixa de recusar, e o anexar-caixa sobe de novo do zero', async () => {
    semear([{ i: 1, mime: 'application/pdf', encaminhado }]);
    expect((await anexarCompra(idDe(1))).body.error).toBe('ja_no_caixa');
    expect((await desfazer(idDe(1))).status).toBe(200);
    h.caixa.resposta = respostaCaixaOk(FIN2);
    const novo = await anexarCaixa(idDe(1));
    expect(novo.body.arquivo_path).toBe(FIN2);
    expect(h.caixa.chamadas).toHaveLength(1);
    expect((await desfazer(idDe(1))).status).toBe(200);
    expect((await anexarCompra(idDe(1))).status).toBe(200);
    expect(arq(1)).toBeUndefined();
  });
});
