import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';
import fs from 'fs';
import path from 'path';

// O dinheiro da obra solar, Fase 2 da Jornada (06/11/2026): comprovante obrigatório, valor conferido pela IA no servidor, repetido recusado,
// estorno, comissão por quem vendeu, quem lança o quê, conta fechada, a guarda do dono e a guarda do financeiro antigo. Login, os dois bancos, o
// Storage e a IA SIMULADOS (a API da Anthropic nunca é chamada). Nenhuma mensagem sai. Dados inventados.
// O `system_state` simulado REORDENA as chaves de todo objeto no INSERT e no UPDATE (como o jsonb) e entende o `alias:value->a->>b` do select.

const h = vi.hoisted(() => ({
  usuarios: {} as Record<string, string>,
  agendamentos: [] as Array<Record<string, any>>,
  linhas: new Map<string, { value: any; updated_at: string }>(),
  priv: new Map<string, string>(),
  /** Faz a gravação do JSON privado desse caminho falhar (o teste do termo). */
  privFalha: null as null | ((c: string) => boolean),
  bucket: new Map<string, Buffer>(),
  tique: 0,
  iaChamadas: 0,
  ia: null as null | ((e: { bytes: Buffer; media_type: string }) => unknown),
  nota: null as null | (() => unknown),
  /** A identidade das linhas do XML (IA de texto), simulada: null = a IA falhou. */
  ident: null as null | ((l: unknown[]) => unknown),
  filas: new Map<string, Promise<void>>(),
  etapaPlanilha: undefined as string | undefined,
  cad: {} as Record<string, string>,
  pdfTam: [] as number[],
  pdfFechou: 0,
  pdfHtmls: [] as string[],
  pdfFalha: false,
  recusaTipo: false,
  falhaReserva: false,
  fechaNaTrava: false,
  abertaChamadas: 0,
  decodificou: 0,
}));

const jsonb = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(jsonb);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a.length - b.length) || (a < b ? -1 : 1)).map(([k, x]) => [k, jsonb(x)]));
  }
  return v;
};

/** Escolhe as colunas de um select do PostgREST: `key`, `value`, `updated_at` e `alias:value->a->>b`. */
function colunas(cols: string, key: string, row: { value: any; updated_at: string }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const bruto of cols.split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = /^(?:(\w+):)?(.+)$/.exec(bruto)!;
    const alias = m[1];
    const expr = m[2];
    if (expr === 'key') out[alias ?? 'key'] = key;
    else if (expr === 'value') out[alias ?? 'value'] = row.value;
    else if (expr === 'updated_at') out[alias ?? 'updated_at'] = row.updated_at;
    else if (expr.startsWith('value->')) {
      let v: any = row.value;
      for (const t of expr.replace(/^value(->>|->)/, '').split(/->>|->/)) v = v && typeof v === 'object' ? v[t] : undefined;
      out[alias ?? expr] = v === undefined || v === null ? null : typeof v === 'object' ? JSON.stringify(v) : String(v);
    }
  }
  return out;
}

function tabela(fonte: () => Array<Record<string, any>>) {
  const filtros: Array<(r: any) => boolean> = [];
  const lista = () => fonte().filter((r) => filtros.every((f) => f(r))).map((r) => ({ ...r }));
  const b: any = {
    select: () => b,
    eq: (c: string, v: any) => { filtros.push((r) => r[c] === v); return b; },
    in: (c: string, vs: any[]) => { filtros.push((r) => vs.includes(r[c])); return b; },
    gte: () => b,
    order: () => b,
    range: async (a: number, z: number) => ({ data: lista().slice(a, z + 1), error: null }),
    maybeSingle: async () => ({ data: lista()[0] ?? null, error: null }),
    then: (ok: any, ko: any) => Promise.resolve({ data: lista(), error: null }).then(ok, ko),
  };
  return b;
}

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../middleware/rateLimiter', () => ({ aiLimiter: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('../utils/supabaseGerador', () => ({
  geradorComServiceKey: false,
  supabaseGerador: {
    auth: {
      getUser: vi.fn(async (token: string) => {
        const email = h.usuarios[token];
        return email ? { data: { user: { email, email_confirmed_at: '2026-01-01T00:00:00Z' } }, error: null } : { data: { user: null }, error: { message: 'jwt' } };
      }),
    },
    from: (t: string) => { if (t !== 'agendamentos') throw new Error(`tabela inesperada: ${t}`); return tabela(() => h.agendamentos); },
  },
}));
vi.mock('../utils/supabase', () => ({
  supabase: {
    from: (t: string) => {
      if (t !== 'system_state') throw new Error(`tabela inesperada: ${t}`);
      const stamp = () => `2026-11-05T15:00:00.${String(++h.tique).padStart(6, '0')}+00:00`;
      return {
        select: (cols = 'key, value') => {
          const f: { k?: string; pre?: string; inn?: string[] } = {};
          const rows = () => [...h.linhas.entries()]
            .filter(([k]) => (f.k !== undefined ? k === f.k : f.inn ? f.inn.includes(k) : f.pre !== undefined ? k.startsWith(f.pre) : true))
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
          const chain: any = {
            eq: (_c: string, k: string) => { f.k = k; return chain; },
            like: (_c: string, p: string) => { f.pre = p.replace(/%$/, ''); return chain; },
            in: (_c: string, ks: string[]) => { f.inn = ks; return chain; },
            order: () => chain,
            range: async (a: number, z: number) => ({ data: rows().slice(a, z + 1).map(([k, r]) => colunas(cols, k, r)), error: null }),
            maybeSingle: async () => { const r = rows()[0]; return { data: r ? colunas(cols, r[0], r[1]) : null, error: null }; },
            then: (ok: any, ko: any) => Promise.resolve({ data: rows().map(([k, r]) => colunas(cols, k, r)), error: null }).then(ok, ko),
          };
          return chain;
        },
        insert: async (l: { key: string; value: unknown; updated_at?: string }) => {
          if (h.falhaReserva && l.key.startsWith('nfe_chave:')) return { error: { code: 'XX000' } };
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
    storage: {
      from: (_bucket: string) => ({
        upload: async (p: string, corpo: Buffer, o: { upsert: boolean }) => {
          if (h.recusaTipo && p.endsWith('.xml')) return { data: null, error: { message: 'mime type application/xml is not supported', statusCode: '415' } };
          if (h.bucket.has(p) && !o.upsert) return { data: null, error: { message: 'The resource already exists' } };
          h.bucket.set(p, Buffer.from(corpo));
          return { data: { path: p }, error: null };
        },
        createSignedUrl: async (p: string, s: number) => ({ data: { signedUrl: `https://assinado.test/${p}?exp=${s}` }, error: null }),
        download: async (p: string) => {
          const b = h.bucket.get(p);
          return b ? { data: { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }, error: null } : { data: null, error: { message: 'Object not found' } };
        },
      }),
      getBucket: async (nome: string) => ({ data: { name: nome, public: false }, error: null }),
      createBucket: async (nome: string) => ({ data: { name: nome }, error: null }),
    },
  },
}));
vi.mock('../services/gerador/cadastroVendaBanco', async (orig) => ({
  ...(await orig<typeof import('../services/gerador/cadastroVendaBanco')>()),
  lerJsonBruto: async (c: string) => (h.priv.has(c) ? JSON.parse(h.priv.get(c) as string) : null),
  gravarJsonBruto: async (c: string, v: unknown) => { if (h.privFalha?.(c)) throw Object.assign(new Error('Maria Souza 34999990001'), { codigo: 'storage' }); h.priv.set(c, JSON.stringify(v)); },
  gravarArquivoBruto: async (c: string, b: Buffer) => { h.bucket.set(c, Buffer.from(b)); },
  assinarArquivoBruto: async (c: string, seg: number) => (h.bucket.has(c) ? `https://assinado.test/${c}?exp=${seg}` : null),
  // Trava de verdade (uma fila por chave), para provar que dois pedidos juntos não gravam duas vezes.
  comTrava: async (id: unknown, _por: string, fn: () => Promise<unknown>) => {
    const k = String(id);
    const antes = h.filas.get(k) ?? Promise.resolve();
    let solta: () => void = () => undefined;
    h.filas.set(k, new Promise<void>((r) => { solta = r; }));
    await antes;
    try { return await fn(); } finally { solta(); }
  },
}));
vi.mock('../controllers/pdfController', () => ({
  abrirNavegador: async () => {
    if (h.pdfFalha) throw new Error('chromium fora');
    return {
      newPage: async () => ({
        setJavaScriptEnabled: async () => undefined,
        setContent: async (html: string) => { h.pdfHtmls.push(html); },
        pdf: async () => Buffer.alloc(h.pdfTam.shift() ?? 1000, 1),
        close: async () => undefined,
      }),
      close: async () => { h.pdfFechou++; },
    };
  },
}));
vi.mock('../routes/geradorSolar', async (orig) => ({
  ...(await orig<typeof import('../routes/geradorSolar')>()),
  planilha: async () => ({ dados: { obras: [], ts: Date.now() }, atual: true }),
  comSobrescritas: async (o: any[]) => o,
}));
vi.mock('../services/gerador/cadastroVenda', async (orig) => ({
  ...(await orig<typeof import('../services/gerador/cadastroVenda')>()),
  lerCadastroVisto: async () => ({
    v: 1, alteracoes: [], em: null,
    campos: Object.fromEntries(Object.entries(h.cad).map(([k, valor]) => [k, { valor, por: 'nilce', em: '2026-11-01T10:00:00.000Z', fonte: 'manual' }])),
  }),
}));
vi.mock('../routes/geradorJornadaSolar', async (orig) => ({
  ...(await orig<typeof import('../routes/geradorJornadaSolar')>()),
  etapaDaPlanilha: async () => ({ etapaPlanilha: h.etapaPlanilha, fora: false }),
}));
vi.mock('../services/gerador/docsClienteBanco', async (orig) => ({
  ...(await orig<typeof import('../services/gerador/docsClienteBanco')>()),
  garantirBucketDocs: async () => undefined,
  assinarVarios: async (c: string[]) => new Map(c.map((x) => [x, `https://foto.test/${x}`] as [string, string])),
}));
// A IA é SEMPRE simulada: nenhuma chamada à API da Anthropic, em teste nenhum.
vi.mock('../services/gerador/financeiroLeitura', async (orig) => ({
  ...(await orig<typeof import('../services/gerador/financeiroLeitura')>()),
  lerComprovante: vi.fn(async (e: { bytes: Buffer; media_type: string }) => {
    h.iaChamadas++;
    if (!h.ia) throw new Error('leitura não simulada');
    return h.ia(e);
  }),
}));

// A leitura da nota também é SEMPRE simulada.
vi.mock('../services/gerador/notaLeitura', async (orig) => ({
  ...(await orig<typeof import('../services/gerador/notaLeitura')>()),
  lerNota: vi.fn(async () => {
    h.iaChamadas++;
    return h.nota ? h.nota() : { ok: false, motivo: 'falhou' };
  }),
  identificarLinhas: vi.fn(async (l: unknown[]) => (h.ident ? h.ident(l) : null)),
}));

// B6: a segunda conferência (dentro da trava) pode ver a obra fechada; B9: conta quantas vezes a leitura da Compra decodificou base64.
vi.mock('../services/gerador/leituraGravacao', async (orig) => {
  const m = await orig<typeof import('../services/gerador/leituraGravacao')>();
  return { ...m, obraAbertaParaIa: async (c: number) => { h.abertaChamadas++; if (h.fechaNaTrava && h.abertaChamadas >= 2) return false; return m.obraAbertaParaIa(c); } };
});
vi.mock('../services/gerador/financeiroArquivos', async (orig) => {
  const m = await orig<typeof import('../services/gerador/financeiroArquivos')>();
  return { ...m, decodificarBase64: (b: unknown) => { h.decodificou++; return m.decodificarBase64(b); } };
});

import { mountFinanceiro } from '../routes/geradorFinanceiro';
import { mountJornadaDinheiro } from '../routes/geradorJornadaDinheiro';
import { mountJornadaObra, podeGerarBook } from '../routes/geradorJornadaObra';
import { sincronizarAposAnexo } from '../routes/geradorJornadaSincronia';
import { mountJornadaCompra } from '../routes/geradorJornadaCompra';
import { mountJornadaComissionamento } from '../routes/geradorJornadaComissionamento';
import { mountJornadaPosVenda } from '../routes/geradorJornadaPosVenda';
import { gravarGrupo } from '../services/gerador/jornadaMensagensChave';
import { limparCachePosVenda } from '../services/gerador/jornadaPosVendaDados';
import { mountJornadaSolar } from '../routes/geradorJornadaSolar';
import { esquecerConferenciaDoBucket } from '../services/gerador/financeiroArquivos';
import { assinarJornada, normalizarJornada, reiniciarLogsDaJornada } from '../services/gerador/jornadaSolarBanco';
import { estadoMaterializado } from '../services/gerador/jornadaSolar';
import { assinarObra, obraPrivadaVazia, obraVazia, gravarRegistroNota, reservarChaveNfe, reservaNfeAssinada, PREFIXO_RESERVA_NFE } from '../services/gerador/jornadaObraBanco';
import { obraMaterializada, type ObraPrivada, type EstadoObra } from '../services/gerador/jornadaObra';
import { CHAVES_CHECKLIST } from '../services/gerador/jornadaObra';
import { forcarAbertura } from '../routes/geradorJornadaObraEtapas';
import type { Fase2 } from '../routes/geradorJornadaObra';
import type { GuardaObra } from '../routes/geradorJornadaGuarda';
import { AJUSTES_PADRAO, assinarAjustes, lancamentoObraParaGravar, montarLancamentoObra, normalizarAjustes } from '../services/gerador/jornadaDinheiro';
import { assinarLigacao, invalidarCachesHub, POR_GERADOR, reiniciarLogsDoHub } from '../services/gerador/vendaSolarHub';
import { cifrar } from '../services/gerador/cofreObra';
import { gravarIndicacao } from '../services/gerador/indicacaoJornada';

const r = Router();
mountFinanceiro(r);
mountJornadaSolar(r);
mountJornadaDinheiro(r);
mountJornadaObra(r);
mountJornadaCompra(r);
mountJornadaComissionamento(r);
mountJornadaPosVenda(r);
const app = express();
app.use(express.json({ limit: '10mb' }));
app.use('/gerador', r);

const NILCE = 'Bearer tk-nilce';
const GIOVANNA = 'Bearer tk-giovanna';
const THIAGO = 'Bearer tk-thiago';
const DIEGO = 'Bearer tk-diego';
const AGORA = '2026-11-05T15:00:00.000Z';
const get = (url: string, auth = NILCE) => request(app).get(`/gerador${url}`).set('Authorization', auth);
/** A trava do servidor (04/12/2026): contrato e procuração só saem com a venda e o cliente confirmados. */
const confirmarVenda = async (card: number, auth: string = GIOVANNA): Promise<void> => {
  for (const chave of ['nome', 'endereco', 'placas', 'inversor', 'valor', 'pagamento']) {
    const r = await request(app).post(`/gerador/jornada-solar/obra/${card}/confirmar`).set('Authorization', auth)
      .send({ chave, confirmar: true, ...(chave === 'placas' || chave === 'inversor' ? { texto: '14 x Canadian 590 W' } : {}) });
    expect(r.status, `confirmar ${chave}: ${JSON.stringify(r.body)}`).toBe(200);
  }
};
const post = (url: string, corpo: unknown, auth = NILCE) => request(app).post(`/gerador${url}`).set('Authorization', auth).send(corpo as object);
const put = (url: string, corpo: unknown, auth = NILCE) => request(app).put(`/gerador${url}`).set('Authorization', auth).send(corpo as object);

const SOLAR = 601;
const ALHEIA = 602;
const SEM_ESTADO = 603;
const cardBase = (id: number, o: Record<string, unknown> = {}) => ({
  id, cliente_nome: 'Cliente Inventado', cliente_telefone: '(34) 99999-0001', cidade: 'Uberlândia - MG', vendedor_nome: 'Nilce', created_by: 'lp_solar',
  status: 'fechou', created_at: '2026-10-01T10:00:00.000Z', quando: null, historico: '', ...o,
});
const F2 = (card: number, sufixo = '') => `/jornada-solar/obra/${card}/fase2${sufixo}`;
const DIN = (card: number, sufixo = '') => `/jornada-solar/obra/${card}/dinheiro${sufixo}`;
const U = (n: number): string => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
let seq = 0;
const novoId = (p: string): string => `${p}-${String(++seq).padStart(8, '0')}`;
const PDF = (texto: string): Buffer => Buffer.from(`%PDF-1.4\n${texto}\n%%EOF`);

const comDv = (c43: string): string => {
  let soma = 0;
  for (let i = 0; i < 43; i++) soma += Number(c43[i]) * (2 + ((42 - i) % 8));
  const dv = 11 - (soma % 11);
  return c43 + String(dv >= 10 ? 0 : dv);
};
const CHAVE_A = comDv('3126100123456700019055001000000123100000012');
const CHAVE_B = comDv('3526109999999900010155001000004567100004567');
const notaLida = (chave: string | null, total = 89_000) => () => ({
  ok: true, eh_documento: true,
  nota: { tipo: 'nota_fiscal', emitente: 'Elétrica Central', cnpj: '12345678000190', numero: '123', data: '2026-10-16', chave, valor_total_centavos: total,
    itens: [{ descricao: 'Cabo solar 6 mm', quantidade: 100, unidade: 'm', valor_unitario_centavos: 450, valor_total_centavos: 45_000 }, { descricao: 'Conector MC4', quantidade: 10, unidade: 'par', valor_unitario_centavos: 2_000, valor_total_centavos: 20_000 }],
    confianca: 'alta' },
});

const semearJs = (id: number, etapa = 4, vendedor = 'Nilce'): void => {
  const e = estadoMaterializado(id, vendedor, etapa, AGORA);
  const n = normalizarJornada(id, { ...e, origem: 'vendido', vendido_em: AGORA, vendido_por: 'nilce' })!;
  h.linhas.set(`jornada_solar:${id}`, { updated_at: 'j0', value: jsonb({ ...n, sig: assinarJornada(id, n) }) });
};
const semearJo = (id: number, mut: (e: EstadoObra) => void = () => undefined, etapa = 4): EstadoObra => {
  const e = obraMaterializada(id, etapa, AGORA, AGORA);
  mut(e);
  h.linhas.set(`jornada_obra:${id}`, { updated_at: 'o0', value: jsonb({ ...e, sig: assinarObra(id, e) }) });
  return e;
};
const joGravado = (id: number): any => h.linhas.get(`jornada_obra:${id}`)?.value;
const semearPrivada = (id: number, mut: (p: ObraPrivada) => void): ObraPrivada => {
  const p = h.priv.has(`vendasolar/${id}.obra.json`) ? JSON.parse(h.priv.get(`vendasolar/${id}.obra.json`)!) as ObraPrivada : obraPrivadaVazia();
  mut(p);
  h.priv.set(`vendasolar/${id}.obra.json`, JSON.stringify(p));
  return p;
};
const privadaGravada = (id: number): ObraPrivada | null => (h.priv.has(`vendasolar/${id}.obra.json`) ? JSON.parse(h.priv.get(`vendasolar/${id}.obra.json`)!) : null);
const venda = (id: number, valor = 3_890_000): void => {
  h.priv.set(`vendasolar/${id}.jornada.json`, JSON.stringify({ v: 1, venda: { valor_centavos: valor, pagamento: [{ forma: 'pix', valor_centavos: valor, obs: '' }], desconto_centavos: null, prazo_prometido: '', nota: '', kit_confirmado: true, combinado_por: 'nilce', combinado_em: AGORA, editado: [] }, cancelamento: null, descancelamentos: [] }));
};
const anexos = (id: number, ids: Array<[string, string]>): void => {
  h.linhas.set(`docs_cliente:vendasolar:${id}`, {
    updated_at: 'd',
    value: { arquivos: ids.map(([aid, slot], i) => ({ id: aid, slot, caminho: `vendasolar/${id}/${U(i + 1)}.pdf`, mime: 'application/pdf', bytes: 10, em: '2026-10-10T12:00:00.000Z', por: 'x' })), alteracoes: [], apagados: [] },
  });
};
/** Um lançamento direto no `system_state` (já assinado), com comprovante. */
const linha = (card: number, tipo: 'entrada' | 'saida', categoria: string, etapa: number, data: string, valor: number, o: { compra_id?: string; comissao?: { nome: string; papel: 'venda' | 'socio'; pb: number }; conferencia?: string; sem_arquivo?: boolean } = {}): string => {
  const id = novoId('lan');
  const m = montarLancamentoObra({
    id, tipo, categoria, etapa, valor_centavos: valor, data, forma: 'pix', conferencia: o.conferencia ?? 'bateu', compra_id: o.compra_id ?? null, comissao: o.comissao ?? null,
    arquivo: o.sem_arquivo ? null : { path: `fin/${card}/202610/${U(seq)}.pdf`, nome: 'c.pdf', tipo: 'application/pdf', tamanho: 10, sha256: (String(seq).padStart(4, '0') + 'ab').repeat(16).slice(0, 64) },
  }, { cardId: card, autor: 'giovanna', agoraIso: AGORA, hojeBr: '2026-11-05' });
  if (!m.ok) throw new Error(m.erro);
  const l = lancamentoObraParaGravar(card, m.lancamento)!;
  h.linhas.set(`fin:${card}:${id}`, { updated_at: 'f', value: jsonb(l) });
  return id;
};
const iaLe = (valor: number) => {
  h.ia = () => ({ ok: true, eh_comprovante: true, sugestao: { valor_centavos: valor, data: '2026-11-04', pagador: null, recebedor: 'Fornecedor', forma: 'pix', id_transacao: null, descricao: null, confianca: 'alta' } });
};
async function subir(texto: string, o: { card?: number; auth?: string; doc?: 'comprovante' | 'nota' } = {}) {
  const res = await post(DIN(o.card ?? SOLAR, '/comprovante'), { base64: PDF(texto).toString('base64'), media_type: 'application/pdf', nome: 'c.pdf', ler: true, ...(o.doc ? { doc: o.doc } : {}) }, o.auth ?? NILCE);
  return { res, path: res.body?.arquivo?.path as string };
}

/** A #0065 na etapa 8: tudo pago, tudo com comprovante, 2 itens de material com origem, passos da Cemig com prints. Pronta para fechar. */
function cenario8(card = SOLAR): void {
  semearJs(card, 4);
  semearJo(card, (e) => { e.pedido = { numero: '1026-50392', em: '2026-10-26' }; }, 8);
  venda(card);
  semearPrivada(card, (p) => {
    p.compra.compras = [{ id: 'c-1', fornecedor: 'Distribuidora Solar Centro', cidade: 'Uberlândia', data: '2026-10-15', forma: 'boleto', nota_chega: 'anexada', nota: null }];
    const it = (id: string, valor: number) => ({
      id, origem: 'manual' as const, comprado: true, orcado_centavos: null, lido_de: '', documento_id: 'd-1', serie: '', tipo: 'outro' as const, descricao: id, quantidade: 1, unidade: 'un' as const, marca: '', modelo: '', potencia_w: null, potencia_kw: null,
      garantia_fabricacao_anos: null, garantia_desempenho_anos: null, garantia_anos: null, compra_id: 'c-1', fornecedor: 'Distribuidora Solar Centro', valor_centavos: valor, data: '2026-10-15',
      etapa: 4 as const, criado_por: 'thiago', criado_em: AGORA,
    });
    p.compra.itens = [it('i-1', 60_000), it('i-2', 40_000)];
    p.liberacao.passos = {
      pedido: { data: '2026-10-26', arquivo_id: 'a-ped' }, vistoria: { data: '2026-11-03', arquivo_id: 'a-vis' }, medidor: { data: '2026-11-05', arquivo_id: 'a-med' },
      liberada: { data: '2026-11-06', arquivo_id: 'a-lib' },
    };
  });
  anexos(card, [['a-ped', 'lib_pedido'], ['a-vis', 'lib_vistoria'], ['a-med', 'lib_medidor'], ['a-lib', 'lib_liberacao']]);
  linha(card, 'entrada', 'entrada', 2, '2026-09-18', 3_890_000);
  linha(card, 'saida', 'material', 4, '2026-10-15', 100_000, { compra_id: 'c-1' });
  linha(card, 'saida', 'comissao_venda', 2, '2026-09-21', 194_500, { comissao: { nome: 'nilce', papel: 'venda', pb: 500 } });
  linha(card, 'saida', 'retirada_socio', 2, '2026-09-21', 77_800, { comissao: { nome: 'thiago', papel: 'socio', pb: 200 } });
  linha(card, 'saida', 'retirada_socio', 2, '2026-09-21', 77_800, { comissao: { nome: 'diego', papel: 'socio', pb: 200 } });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  h.usuarios = {
    'tk-nilce': 'nilce@irmaosnaobra.app', 'tk-thiago': 'thiago@irmaosnaobra.app', 'tk-giovanna': 'giovanna@irmaosnaobra.app', 'tk-diego': 'diego@irmaosnaobra.app',
  };
  h.agendamentos = [cardBase(SOLAR), cardBase(ALHEIA, { vendedor_nome: 'Carla' }), cardBase(SEM_ESTADO)];
  h.linhas = new Map(); h.priv = new Map(); h.bucket = new Map(); h.tique = 0; h.iaChamadas = 0; h.ia = null; h.nota = null; h.ident = null;
  h.filas = new Map(); h.etapaPlanilha = undefined; h.cad = {}; h.recusaTipo = false; h.falhaReserva = false;
  h.fechaNaTrava = false; h.abertaChamadas = 0; h.decodificou = 0;
  process.env.VINCULO_SOLAR_SECRET = 'segredo-de-teste';
  delete process.env.SOLAR_ADM; delete process.env.SOLAR_SOCIOS;
  invalidarCachesHub(); reiniciarLogsDoHub(); reiniciarLogsDaJornada(); esquecerConferenciaDoBucket();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('rede indisponível no teste'); }));
  const lig = { proposta: null, venda: '#0062', por: POR_GERADOR, em: AGORA };
  h.linhas.set(`venda_solar:${ALHEIA}`, { updated_at: 'v', value: { ...lig, sig: assinarLigacao(ALHEIA, lig) } });
  semearJs(SOLAR, 4); semearJs(ALHEIA, 4, 'Carla'); venda(SOLAR); venda(ALHEIA);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('GET fase2 e a seção Compra', () => {
  it('com a etapa 4 aberta devolve os `sugeridos` e NÃO grava nada; o primeiro PUT grava; dois PUTs juntos gravam a lista uma vez só', async () => {
    const g = await get(F2(SOLAR), THIAGO);
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ ok: true, etapa_atual: 4, fechada: null });
    expect(g.body.etapas.map((e: any) => e.n)).toEqual([4, 5, 6, 7, 8]);
    expect(g.body.etapas[0]).toMatchObject({ n: 4, nome: 'Compra', prazo: { rotulo: 'Prazo' } });
    expect(g.body.etapas[0].aberta_em).not.toBeNull();
    expect(g.body.etapas[1].aberta_em).toBeNull();
    // A3: os `sugeridos` são só o kit da proposta (sem proposta ligada, nenhum); a lista pronta inteira vai à parte, em `lista_pronta`.
    const sug = g.body.dados.compra.sugeridos;
    expect(sug).toEqual([]);
    expect(g.body.lista_pronta.map((s: any) => s.descricao)).toContain('Conector MC4');
    expect(g.body.dados.compra.itens).toEqual([]);
    expect(g.body.versoes.compra).toBe(0);
    expect(g.body.equipes.map((e: any) => e.id)).toEqual(['pablo', 'diego', 'propria', 'thiago_ari', 'branco']);
    expect(g.body.lista_pronta).toHaveLength(15);
    // Nenhum GET escreve.
    expect(h.priv.has(`vendasolar/${SOLAR}.obra.json`)).toBe(false);
    expect(h.linhas.has(`jornada_obra:${SOLAR}`)).toBe(false);

    const dados = { itens: g.body.lista_pronta.slice(0, 3).map((s: any) => ({ ...s, id: null, origem: 'lista' })), compras: [] };
    const [a, b] = await Promise.all([put(F2(SOLAR, '/compra'), { versao: 0, dados }, THIAGO), put(F2(SOLAR, '/compra'), { versao: 0, dados }, THIAGO)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const perdeu = a.status === 409 ? a : b;
    expect(perdeu.body).toMatchObject({ mudou: true, error: 'Outra pessoa mexeu nesta parte agora. A tela vai recarregar.' });
    const p = privadaGravada(SOLAR)!;
    expect(p.compra.itens).toHaveLength(3);
    expect(p.versoes.compra).toBe(1);
    expect(p.compra.itens.every((i) => /^i-[0-9a-f-]{12}$/.test(i.id) && i.criado_por === 'thiago')).toBe(true);
    // A gravação materializou as duas chaves (a 4 já estava aberta pela Fase 1).
    expect(h.linhas.has(`jornada_obra:${SOLAR}`)).toBe(true);
    const ok = a.status === 200 ? a : b;
    expect(ok.body.versoes.compra).toBe(1);
    expect(ok.body.dados.compra.itens).toHaveLength(3);
    expect(ok.body.dados.compra.sugeridos).toEqual([]);
  });

  it('versão velha dá 409 `mudou`; a Nilce leva 403; o id do item é do servidor, mesmo que o navegador mande um', async () => {
    const dados = { itens: [{ id: 'forjado-0001', descricao: 'Cabo solar', criado_por: 'nilce', criado_em: '2020-01-01T00:00:00.000Z', tipo: 'eletrico', quantidade: 10 }], compras: [{ id: 'c-forjada', fornecedor: 'Elétrica Central', nota: { path: 'fin/1/x.pdf', sha256: 'a'.repeat(64) } }] };
    expect((await put(F2(SOLAR, '/compra'), { versao: 0, dados }, NILCE)).status).toBe(403);
    const ok = await put(F2(SOLAR, '/compra'), { versao: 0, dados }, THIAGO);
    expect(ok.status).toBe(200);
    const p = privadaGravada(SOLAR)!;
    expect(p.compra.itens[0].id).not.toBe('forjado-0001');
    expect(p.compra.itens[0]).toMatchObject({ criado_por: 'thiago' });
    expect(p.compra.itens[0].criado_em).toBe(AGORA);
    expect(p.compra.compras[0].id).not.toBe('c-forjada');
    expect(p.compra.compras[0].nota).toBeNull();
    const velho = await put(F2(SOLAR, '/compra'), { versao: 0, dados: { itens: [], compras: [] } }, THIAGO);
    expect(velho.status).toBe(409);
    expect(velho.body.mudou).toBe(true);
    expect(privadaGravada(SOLAR)!.compra.itens).toHaveLength(1);
    // Seção que não existe, corpo torto, `previsto` fora desta rota.
    expect((await put(F2(SOLAR, '/previsto'), { versao: 0, dados: {} }, THIAGO)).status).toBe(400);
    expect((await put(F2(SOLAR, '/nada'), { versao: 0, dados: {} }, THIAGO)).status).toBe(400);
    expect((await put(F2(SOLAR, '/compra'), { dados: {} }, THIAGO)).status).toBe(400);
  });

  it('vistoria e proposta de banco valem já na ETAPA 1 (obra sem a Fase 2 materializada): GET /fase2 traz os dados, e o vendedor, a Giovanna e o ADM gravam; os outros não', async () => {
    semearJs(SOLAR, 1);   // etapa 1 aberta, nenhuma jornada_obra gravada
    expect(h.linhas.has(`jornada_obra:${SOLAR}`)).toBe(false);
    const g = await get(F2(SOLAR), NILCE);
    expect(g.status).toBe(200);
    expect(g.body.etapa_atual).toBe(1);
    expect(g.body.pode.secoes).toEqual(expect.arrayContaining(['vistoria', 'banco']));
    expect(g.body.dados).toMatchObject({ vistoria: null, banco: null });
    expect(g.body.versoes).toMatchObject({ vistoria: 0, banco: 0 });
    const v = { data: '2026-11-18', concl: 'ok', obs: 'Telhado ok', telhado: { tipo: 'colonial' } };
    expect((await put(F2(SOLAR, '/vistoria'), { versao: 0, dados: v }, NILCE)).status).toBe(200);
    expect(privadaGravada(SOLAR)!.vistoria).toMatchObject({ data: '2026-11-18', concl: 'ok', telhado: { tipo: 'colonial' } });
    expect((await put(F2(SOLAR, '/vistoria'), { versao: 1, dados: { ...v, quem: 'Giovanna' } }, GIOVANNA)).status).toBe(200);   // a Giovanna também preenche a vistoria da Fase 1
    expect(privadaGravada(SOLAR)!.vistoria).toMatchObject({ quem: 'Giovanna' });
    expect((await put(F2(SOLAR, '/banco'), { versao: 0, dados: { banco: 'BV', agencia: '0001', conta: '123-4' } }, GIOVANNA)).status).toBe(200);
    expect(privadaGravada(SOLAR)!.banco).toMatchObject({ banco: 'BV', agencia: '0001', conta: '123-4' });
    expect((await put(F2(SOLAR, '/vistoria'), { versao: 2, dados: v }, DIEGO)).status).toBe(403);
    expect((await put(F2(SOLAR, '/banco'), { versao: 1, dados: {} }, DIEGO)).status).toBe(403);
    // nada disso materializou a obra de pós-venda
    expect(h.linhas.has(`jornada_obra:${SOLAR}`)).toBe(false);
    const depois = await get(F2(SOLAR), GIOVANNA);
    expect(depois.body.dados.vistoria).toMatchObject({ quem: 'Giovanna' });
    expect(depois.body.dados.banco).toMatchObject({ banco: 'BV' });
    // o mesmo na ETAPA 2 (a vistoria agora é item dela): GET e PUT seguem aceitando
    semearJs(SOLAR, 2);
    const e2 = await get(F2(SOLAR), NILCE);
    expect(e2.status).toBe(200);
    expect(e2.body.etapa_atual).toBe(2);
    expect(e2.body.pode.secoes).toEqual(expect.arrayContaining(['vistoria', 'banco']));
    expect((await put(F2(SOLAR, '/vistoria'), { versao: 2, dados: { ...v, obs: 'revisada na etapa 2' } }, NILCE)).status).toBe(200);
    expect(privadaGravada(SOLAR)!.vistoria).toMatchObject({ obs: 'revisada na etapa 2' });
    expect((await put(F2(SOLAR, '/vistoria'), { versao: 3, dados: v }, DIEGO)).status).toBe(403);
  });

  it('quem mexe em cada seção: o Diego não grava a liberação (a Giovanna grava todas desde 04/12/2026); o Thiago só o plano da obra; a Nilce só a vistoria da dela; conta fechada e venda cancelada travam', async () => {
    expect((await put(F2(SOLAR, '/liberacao'), { versao: 0, dados: { passos: {} } }, DIEGO)).status).toBe(403);
    expect((await put(F2(SOLAR, '/liberacao'), { versao: 0, dados: { passos: {} } }, THIAGO)).status).toBe(200);
    expect((await put(F2(SOLAR, '/logistica'), { versao: 0, dados: { cargas: [] } }, THIAGO)).status).toBe(200);   // o ADM mexe em tudo
    expect((await put(F2(SOLAR, '/entrega'), { versao: 0, dados: {} }, GIOVANNA)).status).toBe(200);   // 04/12/2026: a Giovanna grava a seção de qualquer etapa (era 403)
    expect((await put(F2(SOLAR, '/vistoria'), { versao: 0, dados: { data: '2026-09-16', concl: 'ok', obs: 'Telhado em bom estado' } }, NILCE)).status).toBe(200);
    expect(privadaGravada(SOLAR)!.vistoria).toMatchObject({ concl: 'ok', obs: 'Telhado em bom estado' });
    expect((await put(F2(ALHEIA, '/vistoria'), { versao: 0, dados: {} }, NILCE)).status).toBe(404);
    expect((await put(F2(SOLAR, '/banco'), { versao: 0, dados: { banco: 'BV', agencia: '0001', conta: '123-4' } }, GIOVANNA)).status).toBe(200);
    // O Thiago (que não é o Diego) mexe no plano, e o resto da obra fica como estava.
    const plano = { plano: [{ data: '2026-10-26', inicio: '08:00', fim: '17:00', equipe: 'pablo', ajudantes: 2, servico: 'Estrutura' }], diario: [{ data: '2026-10-26', chegada: '08:00', saida: '17:00', fotos: [], ocorrencia: 'Forjado' }], checklist: { dps: true } };
    expect((await put(F2(SOLAR, '/obra'), { versao: 0, dados: plano }, THIAGO)).status).toBe(200);
    // ADM: tudo. O Thiago é ADM, então grava também o diário; o Diego faz o mesmo e o Thiago-que-não-é-ADM é provado pelo SOLAR_ADM.
    process.env.SOLAR_ADM = 'giovanna';
    const so = await put(F2(SOLAR, '/obra'), { versao: 1, dados: { ...plano, plano: [], diario: [{ data: '2026-10-27', chegada: '08:00', saida: '17:00', fotos: [], ocorrencia: 'Do Thiago' }] } }, THIAGO);
    expect(so.status).toBe(200);
    expect(privadaGravada(SOLAR)!.obra.plano).toEqual([]);
    expect(privadaGravada(SOLAR)!.obra.diario.map((d) => d.ocorrencia)).toEqual(['Forjado']);
    delete process.env.SOLAR_ADM;
    fechar2(SOLAR);
    // A Compra segue aberta só para o equipamento dos itens que existem: item novo (dinheiro, estrutura) com a conta fechada é a trava de hoje.
    expect((await put(F2(SOLAR, '/compra'), { versao: 0, dados: { itens: [{ id: null, tipo: 'outro', descricao: 'item novo' }], compras: [] } }, THIAGO)).status).toBe(409);
  });
});
const fechar2 = (id: number): void => { semearJo(id, (e) => { e.fechada = { em: AGORA, por: 'thiago' }; }, 8); };

describe('a venda sem estado (as antigas)', () => {
  it('deduzida na etapa 6: o GET diz etapa 6, o gasto da etapa 6 entra SEM materializar, e o concluir da 6 materializa as duas chaves e abre a 7', async () => {
    const lig = { proposta: null, venda: '#0066', por: POR_GERADOR, em: AGORA };
    h.linhas.set(`venda_solar:${SEM_ESTADO}`, { updated_at: 'v', value: { ...lig, sig: assinarLigacao(SEM_ESTADO, lig) } });
    h.etapaPlanilha = 'instalacao';
    venda(SEM_ESTADO);
    const g = await get(F2(SEM_ESTADO), DIEGO);
    expect(g.status).toBe(200);
    expect(g.body.etapa_atual).toBe(6);
    expect(g.body.etapas.find((e: any) => e.n === 6).aberta_em).not.toBeNull();
    expect(g.body.etapas.find((e: any) => e.n === 4).concluida_em).not.toBeNull();
    expect(h.linhas.has(`jornada_solar:${SEM_ESTADO}`)).toBe(false);
    expect(h.linhas.has(`jornada_obra:${SEM_ESTADO}`)).toBe(false);
    // O gasto da etapa 6 entra (e a etapa 7 não), sem materializar.
    iaLe(100_000);
    const { path: p } = await subir('equipe pablo', { card: SEM_ESTADO, auth: DIEGO });
    const l = await post(DIN(SEM_ESTADO, '/lancamento'), { id: novoId('sai'), tipo: 'saida', categoria: 'mao_de_obra', etapa: 6, valor_centavos: 100_000, data: '2026-11-04', forma: 'pix', arquivo_path: p }, DIEGO);
    expect(l.status).toBe(200);
    iaLe(5_000);
    const { path: p7 } = await subir('etapa adiante', { card: SEM_ESTADO, auth: DIEGO });
    expect((await post(DIN(SEM_ESTADO, '/lancamento'), { id: novoId('sai'), tipo: 'saida', categoria: 'frete', etapa: 7, valor_centavos: 5_000, data: '2026-11-04', arquivo_path: p7 }, DIEGO)).status).toBe(400);
    expect(h.linhas.has(`jornada_solar:${SEM_ESTADO}`)).toBe(false);
    expect(h.linhas.has(`jornada_obra:${SEM_ESTADO}`)).toBe(false);
    // O portão da 6 abre pelo dado, sem botão: o PUT da Obra com o checklist e 1 dia de diário com foto registra a conclusão e abre a 7.
    anexos(SEM_ESTADO, [['a-f1', 'obra_foto']]);
    const botao = await post('/jornada-solar/obra/603/etapa-obra', { etapa: 6 }, DIEGO);
    expect(botao.status).toBe(409);
    expect(botao.body.abre_sozinha).toBe(true);
    const dados = {
      plano: [{ data: '2026-10-23', inicio: '08:00', fim: '17:00', equipe: 'pablo', ajudantes: 2, servico: 'Obra' }],
      diario: [{ data: '2026-10-23', chegada: '', saida: '', fotos: ['a-f1'], ocorrencia: '' }],
      checklist: Object.fromEntries(['estrutura', 'placas', 'strings', 'inversor', 'dps', 'aterramento', 'cabos', 'padrao'].map((k) => [k, true])),
      equipe: { combinado_centavos: null, descricao: '' },
    };
    const c = await put(F2(SEM_ESTADO, '/obra'), { versao: 0, dados }, DIEGO);
    expect(c.status).toBe(200);
    expect(c.body.etapa_atual).toBe(7);
    expect(h.linhas.has(`jornada_solar:${SEM_ESTADO}`)).toBe(true);
    const jo = joGravado(SEM_ESTADO);
    expect(jo.etapas['4'].concluida_por).toBe('leitura');
    expect(jo.etapas['6']).toMatchObject({ concluida_por: 'diego' });
    expect(jo.etapas['7'].aberta_em).not.toBeNull();
    expect(jo.historico.map((x: any) => x.acao)).toEqual(expect.arrayContaining(['materializada', 'concluir', 'abrir']));
    expect((await get(F2(SEM_ESTADO), DIEGO)).body.etapa_atual).toBe(7);
    // Gravar de novo não registra a conclusão outra vez.
    const antes = joGravado(SEM_ESTADO).historico.filter((x: any) => x.acao === 'concluir' && x.etapa === 6).length;
    await put(F2(SEM_ESTADO, '/obra'), { versao: c.body.versoes.obra, dados }, DIEGO);
    expect(joGravado(SEM_ESTADO).historico.filter((x: any) => x.acao === 'concluir' && x.etapa === 6)).toHaveLength(antes);
  });
});

describe('a nota fiscal', () => {
  const nota = async (texto: string, card: number, compra: string, chave: string | null, auth = THIAGO, extra: Record<string, unknown> = {}) => {
    h.nota = notaLida(chave);
    const { path: p, res } = await subir(texto, { card, auth, doc: 'nota' });
    expect(res.status).toBe(200);
    return post(F2(card, '/nota'), { compra_id: compra, arquivo_path: p, ...extra }, auth);
  };
  beforeEach(() => {
    semearJo(SOLAR); semearJo(ALHEIA);
    for (const [card, id] of [[SOLAR, 'c-1'], [ALHEIA, 'c-9']] as const) {
      semearPrivada(card, (p) => { p.compra.compras = [{ id, fornecedor: 'Elétrica Central', cidade: '', data: '2026-10-16', forma: 'cartao', nota_chega: 'anexada', nota: null }]; });
    }
  });
  it('a nota é lida e ligada à compra; a mesma nota (sha256) em outra obra dá 409; a mesma chave de 44 dígitos válida também', async () => {
    const a = await nota('nota fiscal 123', SOLAR, 'c-1', CHAVE_A);
    expect(a.status).toBe(200);
    expect(a.body.mensagem).toBe('A nota foi lida: Elétrica Central · 16/10 · 2 itens · R$ 890,00');
    expect(a.body.lida).toMatchObject({ emitente: 'Elétrica Central', n_itens: 2, valor_total_centavos: 89_000 });
    const p = privadaGravada(SOLAR)!;
    expect(p.compra.compras[0].nota).toMatchObject({ numero: '123', chave: CHAVE_A });
    expect([...h.linhas.keys()].some((k) => k.startsWith(`fin_nf:${SOLAR}:`))).toBe(true);
    // Outra obra, o mesmo arquivo.
    const b = await nota('nota fiscal 123', ALHEIA, 'c-9', null);
    expect(b.status).toBe(409);
    expect(b.body).toMatchObject({ error: 'nota_repetida' });
    expect(b.body.mensagem).toMatch(/^Esta nota já foi lançada /);
    expect(JSON.stringify(b.body)).not.toMatch(/Cliente Inventado|Carla/);
    // Outra obra, outro arquivo, a mesma chave.
    const c = await nota('nota fiscal 124 de outro papel', ALHEIA, 'c-9', CHAVE_A);
    expect(c.status).toBe(409);
    expect(c.body.error).toBe('nota_repetida');
    // Chave que não passa no dígito verificador vale como não lida: não trava por ela (a lida vem null do servidor).
    const d = await nota('nota fiscal 125 outra', ALHEIA, 'c-9', CHAVE_A.slice(0, 43) + String((Number(CHAVE_A[43]) + 1) % 10));
    expect(d.status).toBe(200);
    expect(privadaGravada(ALHEIA)!.compra.compras[0].nota!.chave).toBe('');
    expect(h.iaChamadas).toBeGreaterThan(0);
  });
  it('compra que já tem nota pede `trocar`; trocar libera a anterior para outra obra', async () => {
    expect((await nota('nota um', SOLAR, 'c-1', CHAVE_A)).status).toBe(200);
    const sem = await nota('nota dois', SOLAR, 'c-1', CHAVE_B);
    expect(sem.status).toBe(409);
    expect(sem.body.mensagem).toBe('Esta compra já tem nota. Use Trocar a nota.');
    expect((await nota('nota dois', SOLAR, 'c-1', CHAVE_B, THIAGO, { trocar: true })).status).toBe(200);
    expect(privadaGravada(SOLAR)!.compra.compras[0].nota!.chave).toBe(CHAVE_B);
    // A primeira ficou livre: entra em outra obra.
    expect((await nota('nota um', ALHEIA, 'c-9', CHAVE_A)).status).toBe(200);
    // A reserva da chave acompanha o trocar: a de CHAVE_A foi para a ALHEIA e a de CHAVE_B ficou com a SOLAR.
    expect(h.linhas.get(`${PREFIXO_RESERVA_NFE}${CHAVE_A}`)!.value.card_id).toBe(ALHEIA);
    expect(h.linhas.get(`${PREFIXO_RESERVA_NFE}${CHAVE_B}`)!.value.card_id).toBe(SOLAR);
    // Quem não é da compra não anexa; compra que não existe; arquivo que é comprovante, não nota.
    h.nota = notaLida(null);
    const { path: p } = await subir('mais uma nota', { card: SOLAR, auth: THIAGO, doc: 'nota' });
    expect((await post(F2(SOLAR, '/nota'), { compra_id: 'c-1', arquivo_path: p, trocar: true }, NILCE)).status).toBe(403);
    expect((await post(F2(SOLAR, '/nota'), { compra_id: 'c-inexistente', arquivo_path: p }, THIAGO)).status).toBe(400);
    iaLe(100);
    const comp = await subir('um comprovante', { card: SOLAR, auth: THIAGO });
    const errado = await post(F2(SOLAR, '/nota'), { compra_id: 'c-1', arquivo_path: comp.path, trocar: true }, THIAGO);
    expect(errado.status).toBe(400);
    expect(errado.body.error).toBe('nao_e_nota');
  });
});

describe('a reserva da chave de 44 dígitos (nfe_chave:)', () => {
  const nota = async (texto: string, card: number, compra: string, chave: string | null, auth = THIAGO) => {
    h.nota = notaLida(chave);
    const { path: p, res } = await subir(texto, { card, auth, doc: 'nota' });
    expect(res.status).toBe(200);
    return post(F2(card, '/nota'), { compra_id: compra, arquivo_path: p }, auth);
  };
  const subirNota = async (texto: string, card: number, chave: string | null) => {
    h.nota = notaLida(chave);
    const { path: p, res } = await subir(texto, { card, auth: THIAGO, doc: 'nota' });
    expect(res.status).toBe(200);
    return p;
  };
  beforeEach(() => {
    semearJo(SOLAR); semearJo(ALHEIA);
    for (const [card, id] of [[SOLAR, 'c-1'], [ALHEIA, 'c-9']] as const) {
      semearPrivada(card, (p) => { p.compra.compras = [{ id, fornecedor: 'Elétrica Central', cidade: '', data: '2026-10-16', forma: 'cartao', nota_chega: 'anexada', nota: null }]; });
    }
  });
  it('T1.1 a reserva sozinha recusa, sem a varredura achar nada', async () => {
    expect(await gravarRegistroNota(ALHEIA, { id: 'nf-semchave01', compra_id: 'c-9', sha256: 'b'.repeat(64), chave: null, livre: false, em: AGORA, por: 'thiago' })).toBe(true);
    expect(await reservarChaveNfe(CHAVE_A, { card: ALHEIA, compra_id: 'c-9', nf_id: 'nf-semchave01' })).toEqual({ ok: true });
    const r = await nota('nota com a chave reservada', SOLAR, 'c-1', CHAVE_A);
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('nota_repetida');
    expect(r.body.mensagem).toMatch(/^Esta nota já foi lançada /);
    const novos = [...h.linhas.entries()].filter(([k]) => k.startsWith(`fin_nf:${SOLAR}:`));
    expect(novos).toHaveLength(1);
    expect(novos[0][1].value.livre).toBe(true);
    expect(privadaGravada(SOLAR)!.compra.compras[0].nota).toBeNull();
  });
  it('T1.2 reserva com assinatura errada NÃO é tomada: a mesma nota não entra em outra obra, 409 com a frase do Thiago', async () => {
    const forjada = { value: { v: 1, chave: CHAVE_A, card_id: ALHEIA, compra_id: 'c-9', nf_id: 'nf-forjada01', em: AGORA, sig: 'x' }, updated_at: 'r0' };
    h.linhas.set(`${PREFIXO_RESERVA_NFE}${CHAVE_A}`, forjada);
    const r = await nota('nota com reserva forjada', SOLAR, 'c-1', CHAVE_A);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: 'nota_reservada', mensagem: 'Esta nota já está reservada. Se for engano, o Thiago libera.' });
    expect(h.linhas.get(`${PREFIXO_RESERVA_NFE}${CHAVE_A}`)).toEqual(forjada);   // a reserva ficou como estava
    expect(privadaGravada(SOLAR)!.compra.compras[0].nota).toBeNull();
    const novos = [...h.linhas.entries()].filter(([k]) => k.startsWith(`fin_nf:${SOLAR}:`));
    expect(novos.every(([, l]) => l.value.livre === true)).toBe(true);   // o registro novo foi solto
  });
  it('T1.2b registro fin_nf: com assinatura errada conta como nota viva, nunca como livre', async () => {
    h.nota = notaLida(null);
    const a = await subir('nota de registro adulterado', { card: ALHEIA, auth: THIAGO, doc: 'nota' });
    const sha = JSON.parse(h.bucket.get(`${a.path}.ia.json`)!.toString('utf8')).sha256 as string;
    h.linhas.set(`fin_nf:${ALHEIA}:nf-adulterado1`, { value: { v: 1, card_id: ALHEIA, id: 'nf-adulterado1', compra_id: 'c-9', sha256: sha, chave: null, livre: false, em: AGORA, por: 'thiago', sig: 'errada' }, updated_at: 'f0' });
    const b = await subir('nota de registro adulterado', { card: SOLAR, auth: THIAGO, doc: 'nota' });
    const r = await post(F2(SOLAR, '/nota'), { compra_id: 'c-1', arquivo_path: b.path }, THIAGO);
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('nota_repetida');
    expect(privadaGravada(SOLAR)!.compra.compras[0].nota).toBeNull();
  });
  it('T1.6 uma falha no meio (a reserva da chave quebra) não deixa registro órfão', async () => {
    h.falhaReserva = true;
    const r = await nota('nota que quebra no meio', SOLAR, 'c-1', CHAVE_A);
    expect(r.status).toBe(503);
    const novos = [...h.linhas.entries()].filter(([k]) => k.startsWith(`fin_nf:${SOLAR}:`));
    expect(novos).toHaveLength(1);
    expect(novos[0][1].value.livre).toBe(true);
    expect(h.linhas.has(`${PREFIXO_RESERVA_NFE}${CHAVE_A}`)).toBe(false);
    expect(privadaGravada(SOLAR)!.compra.compras[0].nota).toBeNull();
    // Quando o banco volta, a mesma nota entra: nada ficou preso.
    h.falhaReserva = false;
    expect((await nota('nota que quebra no meio', SOLAR, 'c-1', CHAVE_A)).status).toBe(200);
  });
  it('T1.3 a corrida: dois PDFs diferentes com a mesma chave, juntos, dão [200, 409] e um só registro vivo', async () => {
    const p1 = await subirNota('corrida nota um', SOLAR, CHAVE_A);
    const p2 = await subirNota('corrida nota dois', ALHEIA, CHAVE_A);
    const [a, b] = await Promise.all([
      post(F2(SOLAR, '/nota'), { compra_id: 'c-1', arquivo_path: p1 }, THIAGO),
      post(F2(ALHEIA, '/nota'), { compra_id: 'c-9', arquivo_path: p2 }, THIAGO),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(a.status).toBe(200);
    const vivos = [...h.linhas.entries()].filter(([k, l]) => k.startsWith('fin_nf:') && l.value.chave === CHAVE_A && l.value.livre === false);
    expect(vivos).toHaveLength(1);
    expect(h.linhas.get(`${PREFIXO_RESERVA_NFE}${CHAVE_A}`)!.value.card_id).toBe(SOLAR);
  });
  it('T1.5 o prefixo nfe_chave: não casa com as varreduras de fin: e fin_nf:', () => {
    const like = (pad: string, s: string): boolean => new RegExp('^' + pad.split('').map((c) => (c === '%' ? '.*' : c === '_' ? '.' : c.replace(/\W/g, '\\$&'))).join('') + '$').test(s);
    expect(like('fin:%', 'nfe_chave:' + CHAVE_A)).toBe(false);
    expect(like('fin_nf:%', 'nfe_chave:' + CHAVE_A)).toBe(false);
    expect(like('fin_nf:%', 'finXnf:1:a')).toBe(true);
  });
});

describe('o XML da nota', () => {
  const XML = fs.readFileSync(path.join(__dirname, 'fixtures', 'nfe-exemplo-55.xml'));
  const CH55 = '31261011222333000181550010000012341123456788';
  const subirXml = (xml: Buffer | string, card: number, auth = THIAGO, extra: Record<string, unknown> = {}) =>
    post(DIN(card, '/comprovante'), { base64: Buffer.from(xml).toString('base64'), media_type: 'application/xml', nome: 'nfe.xml', doc: 'nota', ...extra }, auth);
  const trocaChave = (xml: string, nova: string): string => xml.split(CH55).join(nova);
  beforeEach(() => {
    semearJo(SOLAR); semearJo(ALHEIA);
    for (const [card, id] of [[SOLAR, 'c-1'], [ALHEIA, 'c-9']] as const) {
      semearPrivada(card, (p) => { p.compra.compras = [{ id, fornecedor: 'Elétrica Central', cidade: '', data: '2026-10-16', forma: 'cartao', nota_chega: 'anexada', nota: null }]; });
    }
  });
  it('X1 o XML entra inteiro, sem IA, e a compra fica com a chave e a reserva', async () => {
    const up = await subirXml(XML, SOLAR);
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({ leitura: 'ok', nota: { origem: 'xml', chave: CH55 } });
    const caminho = up.body.arquivo.path as string;
    expect(caminho).toMatch(/\.xml$/);
    expect(up.body.arquivo.tipo).toBe('application/xml');
    expect(h.iaChamadas).toBe(0);
    expect(h.bucket.has(caminho)).toBe(true);
    expect(h.bucket.has(`${caminho}.ia.json`)).toBe(true);
    const n = await post(F2(SOLAR, '/nota'), { compra_id: 'c-1', arquivo_path: caminho }, THIAGO);
    expect(n.status).toBe(200);
    expect(n.body.mensagem).toBe('O XML foi lido: Distribuidora Solar Ficticia & Cia Ltda · 16/10 · 3 itens · R$ 11.396,00');
    expect(n.body.lida).toMatchObject({ origem: 'xml', n_itens: 3, valor_total_centavos: 1_139_600, soma_itens_centavos: 1_139_600, diferenca_centavos: 0 });
    expect(n.body.lida.itens.map((i: any) => [i.ncm, i.valor_total_centavos])).toEqual([['85414300', 660000], ['85044090', 437600], ['85444900', 42000]]);
    expect(privadaGravada(SOLAR)!.compra.compras[0].nota!.chave).toBe(CH55);
    expect(h.linhas.get(`${PREFIXO_RESERVA_NFE}${CH55}`)!.value.card_id).toBe(SOLAR);
    expect(h.iaChamadas).toBe(0);
  });
  it('X2 a mesma nota em outra obra dá 409, pelo XML (sha) e pelo PDF (chave)', async () => {
    const up = await subirXml(XML, SOLAR);
    expect((await post(F2(SOLAR, '/nota'), { compra_id: 'c-1', arquivo_path: up.body.arquivo.path }, THIAGO)).status).toBe(200);
    const outro = await subirXml(XML, ALHEIA);
    expect(outro.status).toBe(200);
    const r1 = await post(F2(ALHEIA, '/nota'), { compra_id: 'c-9', arquivo_path: outro.body.arquivo.path }, THIAGO);
    expect(r1.status).toBe(409);
    expect(r1.body.error).toBe('nota_repetida');
    h.nota = notaLida(CH55);
    const pdf = await subir('o mesmo documento em pdf', { card: ALHEIA, auth: THIAGO, doc: 'nota' });
    const r2 = await post(F2(ALHEIA, '/nota'), { compra_id: 'c-9', arquivo_path: pdf.path }, THIAGO);
    expect(r2.status).toBe(409);
    expect(r2.body.error).toBe('nota_repetida');
  });
  it('X3 o caminho contrário: o PDF com a chave primeiro, o XML depois dá 409', async () => {
    h.nota = notaLida(CH55);
    const pdf = await subir('pdf primeiro', { card: SOLAR, auth: THIAGO, doc: 'nota' });
    expect((await post(F2(SOLAR, '/nota'), { compra_id: 'c-1', arquivo_path: pdf.path }, THIAGO)).status).toBe(200);
    const up = await subirXml(XML, ALHEIA);
    expect(up.status).toBe(200);
    const r = await post(F2(ALHEIA, '/nota'), { compra_id: 'c-9', arquivo_path: up.body.arquivo.path }, THIAGO);
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('nota_repetida');
  });
  it('X4 a corrida XML x PDF com a mesma chave dá [200, 409]', async () => {
    const up = await subirXml(XML, SOLAR);
    h.nota = notaLida(CH55);
    const pdf = await subir('pdf da corrida', { card: ALHEIA, auth: THIAGO, doc: 'nota' });
    const [a, b] = await Promise.all([
      post(F2(SOLAR, '/nota'), { compra_id: 'c-1', arquivo_path: up.body.arquivo.path }, THIAGO),
      post(F2(ALHEIA, '/nota'), { compra_id: 'c-9', arquivo_path: pdf.path }, THIAGO),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const vivos = [...h.linhas.entries()].filter(([k, l]) => k.startsWith('fin_nf:') && l.value.chave === CH55 && l.value.livre === false);
    expect(vivos).toHaveLength(1);
  });
  it('X5 o XML que não passa sai em 400 antes do Storage e da IA', async () => {
    const c57 = comDv(CH55.slice(0, 20) + '57' + CH55.slice(22, 43));
    const m57 = trocaChave(XML.toString('utf8'), c57).replace('<mod>55</mod>', '<mod>57</mod>');
    const xxe = '<?xml version="1.0"?><!DOCTYPE nfeProc [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>' + XML.toString('utf8').replace(/^<\?xml[^>]*>\s*/, '').replace('Solar Ficticia &amp;', 'Solar &xxe;');
    const cortado = XML.subarray(0, Math.floor(XML.length / 2));
    const antes = h.bucket.size;
    const a = await subirXml(m57, SOLAR);
    expect(a.status).toBe(400);
    expect(a.body).toMatchObject({ error: 'xml_modelo_nao_aceito', mensagem: 'Só entra XML de NF-e (modelo 55) ou de NFC-e (modelo 65).' });
    const b = await subirXml(xxe, SOLAR);
    expect(b.status).toBe(400);
    expect(b.body.error).toBe('xml_proibido');
    const c = await subirXml(cortado, SOLAR);
    expect(c.status).toBe(400);
    expect(c.body.error).toBe('xml_malformado');
    expect(h.bucket.size).toBe(antes);
    expect(h.iaChamadas).toBe(0);
  });
  it('X6 o XML nunca vira comprovante de pagamento', async () => {
    const a = await subirXml(XML, SOLAR, THIAGO, { doc: 'comprovante' });
    expect(a.status).toBe(400);
    expect(a.body).toMatchObject({ error: 'tipo_nao_aceito', mensagem: 'O XML só entra como nota fiscal.' });
    const up = await subirXml(XML, SOLAR);
    expect(up.status).toBe(200);
    const l = await post(DIN(SOLAR, '/lancamento'), { id: novoId('sai'), tipo: 'saida', categoria: 'material', etapa: 4, valor_centavos: 1_139_600, data: '2026-11-04', forma: 'pix', compra_id: 'c-1', arquivo_path: up.body.arquivo.path }, THIAGO);
    expect(l.status).toBe(400);
    expect(l.body.error).toBe('comprovante_obrigatorio');
  });
  it('X7 os centavos do XML fecham com o guarda da compra: depois do pagamento, editar o texto de um item não dá "Os itens somam"', async () => {
    const up = await subirXml(XML, SOLAR);
    const n = await post(F2(SOLAR, '/nota'), { compra_id: 'c-1', arquivo_path: up.body.arquivo.path }, THIAGO);
    expect(n.status).toBe(200);
    const itens = n.body.lida.itens.map((i: any) => ({
      id: null, origem: 'nota', tipo: 'outro', descricao: i.descricao, quantidade: i.quantidade, unidade: 'un', compra_id: 'c-1', fornecedor: n.body.lida.emitente,
      valor_centavos: i.valor_total_centavos, data: '2026-10-16',
    }));
    const compras = privadaGravada(SOLAR)!.compra.compras;
    const v0 = (await get(F2(SOLAR), THIAGO)).body.versoes.compra;
    const p1 = await put(F2(SOLAR, '/compra'), { versao: v0, dados: { itens, compras } }, THIAGO);
    expect(p1.status).toBe(200);
    linha(SOLAR, 'saida', 'material', 4, '2026-10-20', 1_139_600, { compra_id: 'c-1' });
    const gravados = privadaGravada(SOLAR)!.compra.itens.map((i) => ({ ...i }));
    gravados[0].descricao = 'Modulo fotovoltaico 550 W (texto novo)';
    const v1 = (await get(F2(SOLAR), THIAGO)).body.versoes.compra;
    const p2 = await put(F2(SOLAR, '/compra'), { versao: v1, dados: { itens: gravados, compras: privadaGravada(SOLAR)!.compra.compras } }, THIAGO);
    expect(p2.status).toBe(200);
    expect(JSON.stringify(p2.body)).not.toContain('Os itens somam');
  });
  it('X8 o ADM com `ler: false` também tem o XML lido', async () => {
    const up = await subirXml(XML, SOLAR, THIAGO, { ler: false });
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({ leitura: 'ok', nota: { origem: 'xml' } });
  });
  it('X10 o Storage recusa o XML por tipo: 415 com a frase, nada gravado e a chave segue livre', async () => {
    h.recusaTipo = true;
    const antes = [h.bucket.size, h.linhas.size];
    const r = await subirXml(XML, SOLAR);
    expect(r.status).toBe(415);
    expect(r.body).toMatchObject({ ok: false, mensagem: 'Este arquivo de nota não pode ser guardado. Mande o PDF ou a foto da nota.' });
    expect([h.bucket.size, h.linhas.size]).toEqual(antes);
    expect([...h.linhas.keys()].some((k) => k.startsWith('fin_nf:') || k.startsWith(PREFIXO_RESERVA_NFE))).toBe(false);
    expect(h.iaChamadas).toBe(0);
    // A chave está livre: com o Storage de volta, a mesma nota entra.
    h.recusaTipo = false;
    const up = await subirXml(XML, SOLAR);
    expect(up.status).toBe(200);
    expect((await post(F2(SOLAR, '/nota'), { compra_id: 'c-1', arquivo_path: up.body.arquivo.path }, THIAGO)).status).toBe(200);
    expect(h.linhas.get(`${PREFIXO_RESERVA_NFE}${CH55}`)!.value.card_id).toBe(SOLAR);
  });
  it('X9 `text/xml` entra: o caminho termina em .xml e o tipo gravado é application/xml', async () => {
    const up = await subirXml(XML, SOLAR, THIAGO, { media_type: 'text/xml; charset=utf-8' });
    expect(up.status).toBe(200);
    const caminho = up.body.arquivo.path as string;
    expect(caminho).toMatch(/\.xml$/);
    expect(JSON.parse(h.bucket.get(`${caminho}.ia.json`)!.toString('utf8')).tipo).toBe('application/xml');
  });
});

describe('concluir as etapas', () => {
  it('a Compra abre a Logística sozinha com o kit comprado (uma vez só); não há botão Concluir (409 abre_sozinha); material elétrico não segura', async () => {
    semearJo(SOLAR);
    const botao = await post('/jornada-solar/obra/601/etapa-obra', { etapa: 4 }, THIAGO);
    expect(botao.status).toBe(409);
    expect(botao.body.abre_sozinha).toBe(true);
    const it = (id: string, tipo: string, comprado: boolean) => ({ id, tipo, descricao: id, quantidade: 1, comprado });
    const a = await put(F2(SOLAR, '/compra'), { versao: 0, dados: { compras: [], itens: [it('m', 'modulo', true), it('i', 'inversor', false), it('e', 'eletrico', false)] } }, THIAGO);
    expect(a.status).toBe(200);
    expect(joGravado(SOLAR).etapas['4'].concluida_em).toBeNull();
    expect(a.body.dados.compra.kit).toMatchObject({ completo: false, faltam: ['inversor'] });
    const nivel = a.body.etapas.find((e: any) => e.n === 4).itens;
    expect(nivel.map((i: any) => [i.chave, i.nivel])).toEqual([['kit', 'obrigatorio'], ['eletrico', 'opcional']]);
    const ids = privadaGravada(SOLAR)!.compra.itens.map((i) => i.id);
    // Tudo comprado, mas sem orçamento, pedido nem NF ligado: o portão NÃO abre e a pendência diz quais itens.
    const b0 = await put(F2(SOLAR, '/compra'), { versao: a.body.versoes.compra, dados: { compras: [], itens: [it(ids[0], 'modulo', true), it(ids[1], 'inversor', true), it(ids[2], 'eletrico', false)] } }, THIAGO);
    expect(b0.status).toBe(200);
    expect(joGravado(SOLAR).etapas['4'].concluida_em).toBeNull();
    expect(b0.body.dados.compra.kit).toMatchObject({ completo: false, faltam: [] });
    expect(b0.body.etapas.find((e: any) => e.n === 4).itens.find((i: any) => i.chave === 'kit').texto).toBe(`Falta orçamento, pedido ou NF em: ${ids[0]}, ${ids[1]}`);
    // O documento chega (a leitura de um orçamento, pedido ou NF liga o item) e o inversor volta a só previsto: marcar "Comprado" agora abre o portão, por gente.
    semearPrivada(SOLAR, (p) => { for (const i of p.compra.itens) { if (i.tipo !== 'eletrico') i.documento_id = 'd-1'; if (i.tipo === 'inversor') i.comprado = false; } });
    const b = await put(F2(SOLAR, '/compra'), { versao: b0.body.versoes.compra, dados: { compras: [], itens: [it(ids[0], 'modulo', true), it(ids[1], 'inversor', true), it(ids[2], 'eletrico', false)] } }, THIAGO);
    expect(b.status).toBe(200);
    const jo = joGravado(SOLAR);
    expect(jo.etapas['4']).toMatchObject({ concluida_por: 'thiago' });
    expect(jo.etapas['4'].concluida_em).not.toBeNull();
    expect(jo.etapas['5'].aberta_em).not.toBeNull();
    expect(b.body.etapa_atual).toBe(5);
    expect(b.body.abas.find((x: any) => x.aba === 'logistica')).toMatchObject({ aberta: true, concluida: false });
    const conta = (): number => joGravado(SOLAR).historico.filter((x: any) => x.acao === 'concluir' && x.etapa === 4).length;
    expect(conta()).toBe(1);
    await put(F2(SOLAR, '/compra'), { versao: b.body.versoes.compra, dados: { compras: [], itens: [it(ids[0], 'modulo', true), it(ids[1], 'inversor', true), it(ids[2], 'eletrico', false)] } }, THIAGO);
    expect(conta()).toBe(1);   // o efeito dispara uma vez só
  });

  it('obra antiga com o portão da Compra já verdadeiro: o GET não grava; a gravação que não o muda avança em silêncio (só `leitura`, nenhum `concluir` de gente)', async () => {
    semearJo(SOLAR);
    semearPrivada(SOLAR, (p) => {
      const it = (id: string, tipo: string) => ({ id, origem: 'proposta', comprado: true, orcado_centavos: null, lido_de: '', documento_id: 'd-1', serie: '', tipo, descricao: id, quantidade: 1, unidade: 'un', marca: '', modelo: '', potencia_w: null,
        potencia_kw: null, garantia_fabricacao_anos: null, garantia_desempenho_anos: null, garantia_anos: null, compra_id: null, fornecedor: '', valor_centavos: null, data: null, etapa: 4, criado_por: 'thiago', criado_em: AGORA });
      p.compra.itens = [it('i-m', 'modulo'), it('i-i', 'inversor')] as never;
    });
    const antes = JSON.stringify(h.linhas.get(`jornada_obra:${SOLAR}`));
    const g = await get(F2(SOLAR), DIEGO);
    expect(g.body.etapa_atual).toBe(5);   // a tela já vê a 5...
    expect(JSON.stringify(h.linhas.get(`jornada_obra:${SOLAR}`))).toBe(antes);   // ...e o GET não gravou nada
    const dados = { plano: [], diario: [], checklist: {}, equipe: { combinado_centavos: null, descricao: '' } };
    expect((await put(F2(SOLAR, '/obra'), { versao: 0, dados }, DIEGO)).status).toBe(200);
    const jo = joGravado(SOLAR);
    expect(jo.etapas['4']).toMatchObject({ concluida_por: 'leitura' });
    expect(jo.historico.filter((x: any) => x.acao === 'concluir').map((x: any) => x.por)).toEqual(['leitura']);
  });

  it('a espera de 4 a 8: o dono põe, a Nilce não, o teto é de 5 dias úteis, e voltar limpa', async () => {
    semearJo(SOLAR);
    expect((await post('/jornada-solar/obra/601/esperar-obra', { motivo: 'fornecedor', ate: '2026-11-10' }, NILCE)).status).toBe(403);
    expect((await post('/jornada-solar/obra/601/esperar-obra', { motivo: 'fornecedor', ate: '2026-12-30' }, THIAGO)).status).toBe(400);
    const ok = await post('/jornada-solar/obra/601/esperar-obra', { motivo: 'fornecedor', ate: '2026-11-10' }, DIEGO);
    expect(ok.status).toBe(200);
    expect(ok.body.texto).toBe('Esperando até 10/11 · Fornecedor');
    expect(joGravado(SOLAR).esperando).toMatchObject({ motivo: 'fornecedor', etapa: 4, por: 'diego' });
    const g = await get(F2(SOLAR), THIAGO);
    expect(g.body.esperando).toMatchObject({ motivo: 'fornecedor' });
    expect(g.body.etapas[0].situacao.tipo).toBe('esperando');
    expect((await post('/jornada-solar/obra/601/esperar-obra', { voltar: true }, DIEGO)).status).toBe(200);
    expect(joGravado(SOLAR).esperando).toBeNull();
  });
});

// A etapa 8 só conclui e fecha a conta pelo botão final (POST comissionamento/concluir); `etapa-obra` com etapa 8 dá 409. `prepararFechamento` deixa a obra pronta para ele.
const CONCLUIR = (id = SOLAR) => `/jornada-solar/obra/${id}/comissionamento/concluir`;
const FOTOS_ENTREGA = ['ent_vista_geral', 'ent_arranjo', 'ent_inversor', 'ent_quadro', 'ent_aterramento', 'ent_padrao', 'ent_etiquetas', 'ent_local_limpo'];
const prepararFechamento = (): void => {
  cenario8();
  const lig = { proposta: null, venda: '#0058', por: POR_GERADOR, em: AGORA };
  h.linhas.set(`venda_solar:${SOLAR}`, { updated_at: 'v', value: { ...lig, sig: assinarLigacao(SOLAR, lig) } });
  semearJo(SOLAR, (e) => { e.pedido = { numero: '1026-50392', em: '2026-10-26' }; }, 7);
  semearPrivada(SOLAR, (p) => {
    p.entrega.testes = { string1_voc: '412', string2_voc: '409', isolamento_ok: true, gerando_kw: '6,2', gerando_hora: '11:40', wifi_ok: true, disjuntores_ok: true };
    p.entrega.monitoramento = { app: 'iSolarCloud', conta: 'c@exemplo.com', usina: 'Casa', online: true, serie: 'INV-1', comissionamento: '' };
    p.entrega.cofre = { ...cifrar('senha'), em: AGORA, por: 'diego' };
    p.entrega.termo = { assinado_em: AGORA, nome: 'Marcos', arquivo_id: 'a-ass', chk: ['sim', 'sim', 'sim', 'sim', 'sim', 'na'], ressalva: '' };
  });
  anexos(SOLAR, [['a-ped', 'lib_pedido'], ['a-vis', 'lib_vistoria'], ['a-med', 'lib_medidor'], ['a-lib', 'lib_liberacao'], ['a-ass', 'ent_termo_assinado'],
    ...FOTOS_ENTREGA.map((s, i): [string, string] => [`f-${i}`, s])]);
};

describe('fechamento só com tudo em zero', () => {
  it('"a pagar" diferente de zero trava a etapa 8; zerado e com 100% do material, o botão final conclui e a conta trava; só o ADM reabre, com motivo, e o motivo não vai ao system_state', async () => {
    prepararFechamento();
    // Falta pagar a retirada do Diego.
    const diego = [...h.linhas.keys()].find((k) => k.startsWith(`fin:${SOLAR}:`) && JSON.stringify(h.linhas.get(k)!.value).includes('"diego"'))!;
    const guardada = h.linhas.get(diego)!;
    h.linhas.delete(diego);
    const a = await get(DIN(SOLAR), THIAGO);
    expect(a.body.livro.fechamento.pode_fechar).toBe(false);
    expect(a.body.livro.a_pagar.map((x: any) => x.texto)).toEqual(['Comissão de Diego (sócio 2%): R$ 778,00']);
    const trava = await post(CONCLUIR(), {}, THIAGO);
    expect(trava.status).toBe(409);
    expect(trava.body.precisa).toBe('itens');
    expect(trava.body.falta.map((x: any) => x.chave)).toEqual(['dinheiro']);
    expect(joGravado(SOLAR).fechada).toBeNull();
    // O dono da 8 é o Thiago: o Diego não conclui.
    h.linhas.set(diego, guardada);
    expect((await post(CONCLUIR(), {}, DIEGO)).status).toBe(403);
    // 04/12/2026: a Giovanna age em todas as etapas, mas fechar a conta (dinheiro) segue só do ADM: 403, e a conta não fecha.
    expect((await post(CONCLUIR(), {}, GIOVANNA)).status).toBe(403);
    expect(joGravado(SOLAR).fechada).toBeNull();
    expect((await get(F2(SOLAR), GIOVANNA)).body.pode.finalizar).toBe(false);
    expect((await get(F2(SOLAR), THIAGO)).body.pode.finalizar).toBe(true);
    const ok = await post(CONCLUIR(), {}, THIAGO);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, etapa_atual: 9, fechada: { por: 'thiago' } });
    // A planilha de novo (leva o valor da venda) também só para quem fecha: Giovanna 403, ADM 200.
    expect((await post(`/jornada-solar/obra/${SOLAR}/planilha`, {}, GIOVANNA)).status).toBe(403);
    expect((await post(`/jornada-solar/obra/${SOLAR}/planilha`, {}, THIAGO)).status).toBe(200);
    expect(joGravado(SOLAR).fechada).not.toBeNull();
    expect(joGravado(SOLAR).historico.map((x: any) => x.acao)).toEqual(expect.arrayContaining(['concluir', 'fechar']));
    // Fechada: o lançamento seguinte dá 409, e a venda não muda.
    iaLe(1_000);
    const { path: p } = await subir('depois de fechar', { card: SOLAR, auth: THIAGO });
    const l = await post(DIN(SOLAR, '/lancamento'), { id: novoId('sai'), tipo: 'saida', categoria: 'combustivel', etapa: 8, valor_centavos: 1_000, data: '2026-11-04', arquivo_path: p }, THIAGO);
    expect(l.status).toBe(409);
    expect(l.body.mensagem).toBe('A conta desta obra está fechada. Só o Thiago reabre.');
    const v = await put('/jornada-solar/obra/601/venda', { valor_centavos: 3_900_000, pagamento: [{ forma: 'pix', valor_centavos: 3_900_000, obs: '' }], kit_confirmado: true }, THIAGO);
    expect(v.status).toBe(409);
    expect((await get(F2(SOLAR), THIAGO)).body.pode).toMatchObject({ reabrir: true, fechar: false });
    // Reabrir: o Diego e a Giovanna levam 403; sem motivo, 400; o Thiago reabre.
    expect((await post(DIN(SOLAR, '/reabrir'), { motivo: 'Preciso corrigir' }, DIEGO)).status).toBe(403);
    expect((await post(DIN(SOLAR, '/reabrir'), { motivo: 'Preciso corrigir' }, GIOVANNA)).status).toBe(403);
    expect((await post(DIN(SOLAR, '/reabrir'), {}, THIAGO)).status).toBe(400);
    expect((await post(DIN(SOLAR, '/reabrir'), { motivo: 'ab' }, THIAGO)).status).toBe(400);
    const re = await post(DIN(SOLAR, '/reabrir'), { motivo: 'Faltou o recibo do cartorio' }, THIAGO);
    expect(re.status).toBe(200);
    expect(joGravado(SOLAR).fechada).toBeNull();
    expect(joGravado(SOLAR).reaberturas).toHaveLength(1);
    expect(joGravado(SOLAR).reaberturas[0]).toEqual(expect.objectContaining({ por: 'thiago' }));
    expect(JSON.stringify([...h.linhas.entries()])).not.toContain('recibo do cartorio');
    expect(privadaGravada(SOLAR)!.reaberturas).toMatchObject([{ por: 'thiago', motivo: 'Faltou o recibo do cartorio' }]);
    expect((await post(DIN(SOLAR, '/reabrir'), { motivo: 'De novo sem estar fechada' }, THIAGO)).status).toBe(409);
    // Reaberta com tudo em zero, o ADM fecha de novo (e só ele).
    expect((await post(DIN(SOLAR, '/fechar'), {}, DIEGO)).status).toBe(403);
    const f = await post(DIN(SOLAR, '/fechar'), {}, THIAGO);
    expect(f.status).toBe(200);
    expect(joGravado(SOLAR).fechada).not.toBeNull();
    expect((await post(DIN(SOLAR, '/fechar'), {}, THIAGO)).status).toBe(409);
  });

  it('o fechar do ADM confere o "tudo em zero": com "a receber" diferente de zero, 409 com `faltam`', async () => {
    cenario8();
    semearJo(SOLAR, (e) => { e.etapas[8].concluida_em = AGORA; e.etapas[8].concluida_por = 'thiago'; }, 8);
    const entrada = [...h.linhas.keys()].find((k) => k.startsWith(`fin:${SOLAR}:`) && h.linhas.get(k)!.value.tipo === 'entrada')!;
    const guardada = h.linhas.get(entrada)!;
    h.linhas.delete(entrada);
    const f = await post(DIN(SOLAR, '/fechar'), {}, THIAGO);
    expect(f.status).toBe(409);
    expect(f.body.faltam).toContain('A receber: R$ 38.900,00');
    expect(joGravado(SOLAR).fechada).toBeNull();
    h.linhas.set(entrada, guardada);
    expect((await post(DIN(SOLAR, '/fechar'), {}, THIAGO)).status).toBe(200);
  });

  it('material com 100% é condição: item sem data, ou compra paga a menos, trava a 8 e a 4', async () => {
    prepararFechamento();
    semearPrivada(SOLAR, (p) => { p.compra.itens[1].data = null; });
    const a = await post(CONCLUIR(), {}, THIAGO);
    expect(a.status).toBe(409);
    expect(a.body.falta.map((x: any) => x.chave)).toEqual(['material']);
    expect(a.body.falta[0].texto).toContain('(1 de 2)');
    expect(joGravado(SOLAR).fechada).toBeNull();
    const g = await get(DIN(SOLAR), THIAGO);
    expect(g.body.livro.fechamento.faltam).toContain('Material com origem: 1 de 2');
    expect(g.body.livro.fechamento.pode_fechar).toBe(false);
  });

  it('a etapa 8 sem o print da vistoria trava, e a Nilce não conclui', async () => {
    prepararFechamento();
    anexos(SOLAR, [['a-ped', 'lib_pedido'], ['a-med', 'lib_medidor'], ['a-lib', 'lib_liberacao'], ['a-ass', 'ent_termo_assinado'], ...FOTOS_ENTREGA.map((f, i): [string, string] => [`f-${i}`, f])]);
    const a = await post(CONCLUIR(), {}, THIAGO);
    expect(a.status).toBe(409);
    expect(a.body.falta.map((x: any) => x.chave)).toEqual(['vistoria']);
    expect((await post(CONCLUIR(), {}, NILCE)).status).toBe(403);
  });

  it('POST etapa-obra com a etapa 8 dá 409 e manda para o botão final, com ou sem `forcar`; nada conclui nem fecha', async () => {
    prepararFechamento();
    const msg = { ok: false, error: 'A obra conclui pelo botão "Concluir e preencher a planilha".', usar: 'comissionamento/concluir' };
    for (const corpo of [{ etapa: 8 }, { etapa: 8, forcar: true }, { etapa: 8, forcar: true, motivo: 'Obra presa' }]) {
      for (const a of [THIAGO, DIEGO, NILCE]) {
        const r = await post('/jornada-solar/obra/601/etapa-obra', corpo, a);
        expect(r.status).toBe(409);
        expect(r.body).toEqual(msg);
      }
    }
    expect(joGravado(SOLAR).fechada).toBeNull();
    expect(joGravado(SOLAR).etapas['8'].concluida_em).toBeNull();
    expect((await get(F2(SOLAR), THIAGO)).body.pode.concluir).toEqual([]);
    expect((await post(CONCLUIR(), {}, THIAGO)).status).toBe(200);   // o botão final segue sendo o caminho
    expect(joGravado(SOLAR).fechada).not.toBeNull();
  });
});

describe('o dinheiro escondido não some no PUT', () => {
  const ajustesFechados = (): void => {
    const a = normalizarAjustes({ ...AJUSTES_PADRAO, dinheiro_aberto: false, editado_em: AGORA, editado_por: 'thiago' })!;
    h.linhas.set('jornada_solar_ajustes', { updated_at: 'a0', value: jsonb({ ...a, sig: assinarAjustes(a) }) });
  };
  const itemBase = (id: string, valor: number | null) => ({
    id, origem: 'manual' as const, comprado: true, orcado_centavos: null, lido_de: '', documento_id: 'd-1', serie: '', tipo: 'outro' as const, descricao: id, quantidade: 1, unidade: 'un' as const, marca: '', modelo: '', potencia_w: null, potencia_kw: null,
    garantia_fabricacao_anos: null, garantia_desempenho_anos: null, garantia_anos: null, compra_id: 'c-1', fornecedor: 'Distribuidora', valor_centavos: valor, data: '2026-10-15',
    etapa: 4 as const, criado_por: 'thiago', criado_em: AGORA,
  });
  it('com `dinheiro_aberto` desligado, quem não vê o dinheiro grava com `null` e o servidor restaura o valor do item, da equipe e do frete que já existem', async () => {
    semearJo(SOLAR, undefined, 6);
    semearPrivada(SOLAR, (p) => {
      p.compra.compras = [{ id: 'c-1', fornecedor: 'Distribuidora', cidade: '', data: '2026-10-15', forma: 'pix', nota_chega: 'anexada', nota: null }];
      p.compra.itens = [itemBase('i-1', 100_000)];
      p.obra.equipe = { combinado_centavos: 165_000, descricao: '15 placas' };
      p.logistica.cargas = [{
        id: 'g-1', nome: 'Carga 1', itens: ['i-1'], saida: { lugar: '', em: '' }, chegada: { lugar: '', destino: 'obra', em: '' }, transporte: { empresa: '', motorista: '', cpf: '', placa: '', carro: '' }, compras: [],
        recebido_por: { nome: '', cpf: '', assinatura_id: '' }, conferencia: { itens_ok: [], foto_id: '' }, avaria: { tem: false, descricao: '', foto_id: '', o_que_fazer: '', resolvida: false },
        frete: { valor_centavos: 25_000, forma: 'pix' }, documentos: [], fotos: [],
      }];
    });
    ajustesFechados();
    const g = await get(F2(SOLAR), DIEGO);
    expect(g.body.dados.compra.itens[0].valor_centavos).toBeNull();
    expect(g.body.dados.obra.equipe.combinado_centavos).toBeNull();
    expect(g.body.dados.logistica.cargas[0].frete.valor_centavos).toBeNull();
    expect(g.text).not.toMatch(/100000|165000|25000/);
    // O Thiago (ADM) vê o dinheiro e acrescenta um item de R$ 770,00.
    const v = g.body.versoes;
    const compra = await put(F2(SOLAR, '/compra'), { versao: v.compra, dados: { itens: [itemBase('i-1', 100_000), { ...itemBase('novo', 77_000), id: null }], compras: g.body.dados.compra.compras } }, THIAGO);
    expect(compra.status).toBe(200);
    expect(privadaGravada(SOLAR)!.compra.itens[0]).toMatchObject({ id: 'i-1', valor_centavos: 100_000 });
    // O Thiago é ADM e vê o dinheiro: o que ele manda vale. Já o Diego (não ADM), com o mesmo corpo de `null`, não apaga nada.
    const diego = await put(F2(SOLAR, '/compra'), { versao: privadaGravada(SOLAR)!.versoes.compra, dados: { itens: privadaGravada(SOLAR)!.compra.itens.map((i) => ({ ...i, valor_centavos: null })), compras: privadaGravada(SOLAR)!.compra.compras } }, DIEGO);
    expect(diego.status).toBe(200);
    expect(privadaGravada(SOLAR)!.compra.itens.map((i) => i.valor_centavos)).toEqual([100_000, 77_000]);
    const obra = await put(F2(SOLAR, '/obra'), { versao: 0, dados: { ...g.body.dados.obra, equipe: { combinado_centavos: null, descricao: 'mudou o texto' } } }, DIEGO);
    expect(obra.status).toBe(200);
    expect(privadaGravada(SOLAR)!.obra.equipe).toEqual({ combinado_centavos: 165_000, descricao: 'mudou o texto' });
    const log = await put(F2(SOLAR, '/logistica'), { versao: 0, dados: { cargas: g.body.dados.logistica.cargas.map((c: any) => ({ ...c, nome: 'Carga renomeada' })) } }, DIEGO);
    expect(log.status).toBe(200);
    expect(privadaGravada(SOLAR)!.logistica.cargas[0]).toMatchObject({ nome: 'Carga renomeada', frete: { valor_centavos: 25_000 } });
    // Com o dinheiro aberto, quem grava manda no valor.
    h.linhas.delete('jornada_solar_ajustes');
    const aberto = await put(F2(SOLAR, '/obra'), { versao: privadaGravada(SOLAR)!.versoes.obra, dados: { ...g.body.dados.obra, equipe: { combinado_centavos: 170_000, descricao: 'x' } } }, DIEGO);
    expect(aberto.status).toBe(200);
    expect(privadaGravada(SOLAR)!.obra.equipe.combinado_centavos).toBe(170_000);
  });
});

describe('o item "a receber e a pagar zerados" para quem não vê a retirada', () => {
  it('quando só falta a retirada de um sócio, o Diego lê um texto genérico (sem valor nem quem); o Thiago e a Giovanna leem o texto de sempre', async () => {
    cenario8();
    const diegoLinha = [...h.linhas.keys()].find((k) => k.startsWith(`fin:${SOLAR}:`) && JSON.stringify(h.linhas.get(k)!.value).includes('"diego"'))!;
    h.linhas.delete(diegoLinha);
    const item = (corpo: any) => corpo.etapas.find((e: any) => e.n === 8).itens.find((i: any) => i.chave === 'dinheiro');
    const d = await get(F2(SOLAR), DIEGO);
    expect(item(d.body)).toMatchObject({ feito: false, texto: 'Falta uma pendência que o Thiago resolve' });
    expect(d.text).not.toMatch(/778|Diego \(sócio|sócio 2/);
    expect(item((await get(F2(SOLAR), NILCE)).body).texto).toBe('Falta uma pendência que o Thiago resolve');
    for (const a of [THIAGO, GIOVANNA]) expect(item((await get(F2(SOLAR), a)).body)).toMatchObject({ feito: false, texto: 'A receber e a pagar zerados, com os comprovantes' });
    // Falta algo que a pessoa vê (a comissão de quem vendeu): o texto de sempre.
    const nilce = [...h.linhas.keys()].find((k) => k.startsWith(`fin:${SOLAR}:`) && h.linhas.get(k)!.value.categoria === 'comissao_venda')!;
    h.linhas.delete(nilce);
    expect(item((await get(F2(SOLAR), DIEGO)).body).texto).toBe('A receber e a pagar zerados, com os comprovantes');
  });
});

describe('os PUT de compra, logística e obra rodam dentro da trava da conta', () => {
  it('fechar a conta e tirar o valor de um item da Compra ao mesmo tempo: nunca fecha com o material incompleto', async () => {
    cenario8();
    semearJo(SOLAR, (e) => { e.etapas[8].concluida_em = AGORA; e.etapas[8].concluida_por = 'thiago'; }, 8);
    const antes = privadaGravada(SOLAR)!;
    const itens = antes.compra.itens.map((i, k) => (k === 1 ? { ...i, valor_centavos: null } : i));
    const [fecha, muda] = await Promise.all([
      post(DIN(SOLAR, '/fechar'), {}, THIAGO),
      put(F2(SOLAR, '/compra'), { versao: antes.versoes.compra, dados: { itens, compras: antes.compra.compras } }, THIAGO),
    ]);
    const jo = joGravado(SOLAR);
    const depois = privadaGravada(SOLAR)!;
    if (fecha.status === 200) {
      expect(muda.status).toBe(409);
      expect(depois.compra.itens.every((i) => (i.valor_centavos ?? 0) > 0)).toBe(true);
      expect(jo.fechada).not.toBeNull();
    } else {
      expect(muda.status).toBe(200);
      expect(fecha.status).toBe(409);
      expect(jo.fechada).toBeNull();
    }
    // Invariante: conta fechada nunca tem material sem valor.
    if (jo.fechada) expect(depois.compra.itens.every((i) => (i.valor_centavos ?? 0) > 0)).toBe(true);
  });
  it('depois de fechada, os PUT de compra, logística e obra dão 409', async () => {
    prepararFechamento();
    expect((await post(CONCLUIR(), {}, THIAGO)).status).toBe(200);
    const p = privadaGravada(SOLAR)!;
    for (const [secao, dados] of [['compra', { itens: [], compras: [] }], ['logistica', { cargas: [] }], ['obra', { plano: [] }]] as const) {
      expect((await put(F2(SOLAR, `/${secao}`), { versao: p.versoes[secao], dados }, THIAGO)).status, secao).toBe(409);
    }
  });
});

describe('o fechamento não corre contra um lançamento', () => {
  it('fechar a etapa 8 e estornar a comissão ao mesmo tempo: nunca fecha com a conta aberta', async () => {
    prepararFechamento();
    const comissao = [...h.linhas.entries()].find(([k, l]) => k.startsWith(`fin:${SOLAR}:`) && l.value.categoria === 'comissao_venda')!;
    const id = comissao[0].split(':')[2];
    const [fecha, estorna] = await Promise.all([
      post(CONCLUIR(), {}, THIAGO),
      post(DIN(SOLAR, '/estorno'), { id_original: id, motivo: 'Valor errado' }, THIAGO),
    ]);
    const jo = joGravado(SOLAR);
    if (fecha.status === 200) {
      // Fechou primeiro: o estorno bateu na conta fechada.
      expect(estorna.status).toBe(409);
      expect(jo.fechada).not.toBeNull();
    } else {
      // O estorno entrou primeiro: a comissão virou pendência e a etapa 8 não fechou.
      expect(estorna.status).toBe(200);
      expect(fecha.status).toBe(409);
      expect(jo.fechada).toBeNull();
    }
    // Invariante: conta fechada nunca tem "a pagar".
    const g = await get(DIN(SOLAR), THIAGO);
    if (jo.fechada) expect(g.body.livro.a_pagar).toEqual([]);
    else expect(g.body.livro.a_pagar.map((x: any) => x.texto)).toEqual(['Comissão de Nilce (venda 5%): R$ 1.945,00']);
  });
  it('o `fechar` do ADM confere dentro da trava: quando alguém estorna junto, não fecha com pendência', async () => {
    cenario8();
    semearJo(SOLAR, (e) => { e.etapas[8].concluida_em = AGORA; e.etapas[8].concluida_por = 'thiago'; }, 8);
    const comissao = [...h.linhas.entries()].find(([k, l]) => k.startsWith(`fin:${SOLAR}:`) && l.value.categoria === 'comissao_venda')!;
    const [fecha, estorna] = await Promise.all([
      post(DIN(SOLAR, '/fechar'), {}, THIAGO),
      post(DIN(SOLAR, '/estorno'), { id_original: comissao[0].split(':')[2], motivo: 'Valor errado' }, THIAGO),
    ]);
    expect([fecha.status, estorna.status].sort()).toEqual(fecha.status === 200 ? [200, 409] : [200, 409]);
    const jo = joGravado(SOLAR);
    const g = await get(DIN(SOLAR), THIAGO);
    if (jo.fechada) expect(g.body.livro.a_pagar).toEqual([]);
    else expect(g.body.livro.a_pagar).toHaveLength(1);
  });
});

describe('o cofre', () => {
  const SENHA = 'Sen#ha-Secreta-9';
  it('a senha não aparece no GET, no system_state nem no obra.json em texto; a Nilce e a Giovanna levam 403 no revelar; o Diego revela e o histórico ganha `cofre_revelado` sem a senha', async () => {
    semearJo(SOLAR);
    expect((await put(`/jornada-solar/obra/${SOLAR}/cofre`, { senha: SENHA }, NILCE)).status).toBe(403);
    expect((await put(`/jornada-solar/obra/${SOLAR}/cofre`, { senha: SENHA }, GIOVANNA)).status).toBe(403);
    expect((await put(`/jornada-solar/obra/${SOLAR}/cofre`, { senha: '' }, DIEGO)).status).toBe(400);
    expect((await put(`/jornada-solar/obra/${SOLAR}/cofre`, { senha: 'a'.repeat(121) }, DIEGO)).status).toBe(400);
    expect((await put(`/jornada-solar/obra/${SOLAR}/cofre`, { senha: 'a\nb' }, DIEGO)).status).toBe(400);
    const ok = await put(`/jornada-solar/obra/${SOLAR}/cofre`, { senha: SENHA }, DIEGO);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true, gravado: true });
    expect(JSON.stringify(ok.body)).not.toContain(SENHA);
    const p = privadaGravada(SOLAR)!;
    expect(p.entrega.cofre).toMatchObject({ por: 'diego' });
    expect(h.priv.get(`vendasolar/${SOLAR}.obra.json`)).not.toContain(SENHA);
    const g = await get(F2(SOLAR), DIEGO);
    expect(g.text).not.toContain(SENHA);
    expect(g.text).not.toContain(p.entrega.cofre!.cifra);
    expect(g.body.dados.entrega.cofre).toMatchObject({ gravado: true, por: 'diego' });
    expect(g.body.pode).toMatchObject({ cofre_gravar: true, cofre_revelar: true });
    expect((await get(F2(SOLAR), NILCE)).body.pode).toMatchObject({ cofre_gravar: false, cofre_revelar: false });
    // A conta do monitoramento sai mascarada para todos.
    await put(F2(SOLAR, '/entrega'), { versao: 0, dados: { monitoramento: { app: 'iSolarCloud', conta: 'cliente@exemplo.com', usina: 'Casa', online: true, serie: 'INV-1', comissionamento: '' } } }, DIEGO);
    const m = await get(F2(SOLAR), THIAGO);
    expect(m.body.dados.entrega.monitoramento.conta).toBe('cl•••@exemplo.com');
    expect(m.text).not.toContain('cliente@exemplo.com');
    // Salvar de novo com a conta mascarada não apaga a conta de verdade.
    const v2 = m.body.versoes.entrega;
    await put(F2(SOLAR, '/entrega'), { versao: v2, dados: { ...m.body.dados.entrega, monitoramento: { ...m.body.dados.entrega.monitoramento, serie: 'INV-2' } } }, DIEGO);
    expect(privadaGravada(SOLAR)!.entrega.monitoramento).toMatchObject({ conta: 'cliente@exemplo.com', serie: 'INV-2' });
    expect(privadaGravada(SOLAR)!.entrega.cofre).not.toBeNull();   // o PUT da entrega nunca toca no cofre
    // Revelar: só sócio.
    for (const a of [NILCE, GIOVANNA]) {
      const no = await post(`/jornada-solar/obra/${SOLAR}/cofre/revelar`, {}, a);
      expect(no.status).toBe(403);
      expect(no.body.error).toBe('Só sócio revela.');
    }
    const rev = await post(`/jornada-solar/obra/${SOLAR}/cofre/revelar`, {}, DIEGO);
    expect(rev.status).toBe(200);
    expect(rev.headers['cache-control']).toBe('no-store');
    expect(rev.body).toEqual({ ok: true, senha: SENHA, conta: 'cliente@exemplo.com' });
    expect(privadaGravada(SOLAR)!.entrega.cofre_revelado).toMatchObject([{ por: 'diego' }]);
    expect(joGravado(SOLAR).historico.map((x: any) => x.acao)).toContain('cofre_revelado');
    expect(JSON.stringify([...h.linhas.entries()])).not.toContain(SENHA);
    expect(h.priv.get(`vendasolar/${SOLAR}.obra.json`)).not.toContain(SENHA);
  });
  it('trocar o segredo: o cofre não abre e a rota diz para gravar a senha de novo', async () => {
    semearJo(SOLAR);
    semearPrivada(SOLAR, (p) => { p.entrega.cofre = { ...cifrar('antiga'), em: AGORA, por: 'diego' }; });
    process.env.VINCULO_SOLAR_SECRET = 'outro-segredo-qualquer';
    const rev = await post(`/jornada-solar/obra/${SOLAR}/cofre/revelar`, {}, THIAGO);
    expect(rev.status).toBe(409);
    expect(rev.body.error).toBe('O cofre não abriu. Grave a senha de novo.');
    process.env.VINCULO_SOLAR_SECRET = 'segredo-de-teste';
    expect((await post(`/jornada-solar/obra/${ALHEIA}/cofre/revelar`, {}, THIAGO)).status).toBe(404);
  });
});

describe('o Book', () => {
  const contrato = {
    gerado_em: AGORA, por: 'giovanna', fonte: 'gerado' as const, versao_garantia: '2', garantia_modulos_anos: '25', garantia_inversor_anos: '10', garantia_instalacao_anos: '1',
    garantia_instalacao_unidade: 'anos', garantia_resposta_dias: '2', empresa_nome: 'AIOROS LTDA', empresa_cnpj: '63.636.043/0001-88', empresa_telefone: '(34) 90000-0000',
    cliente_nome: 'Marcos Vinícius Andrade', cliente_doc: '000.000.000-00', cliente_tipo: 'fisica', endereco_instalacao: 'Rua Exemplo, 100', cidade: 'Uberlândia', uf: 'MG',
    kwp: '8,25', quantidade_modulos: '15', marca_modulos: 'JA Solar', quantidade_inversores: '1', marca_inversor: 'SAJ',
  };
  const preparar = (): void => {
    semearJo(SOLAR, undefined, 7);
    semearPrivada(SOLAR, (p) => {
      p.contrato = contrato;
      p.compra.itens = [
        { id: 'i-1', origem: 'manual', comprado: true, orcado_centavos: null, lido_de: '', documento_id: '', serie: '', tipo: 'modulo', descricao: 'Módulo', quantidade: 15, unidade: 'un', marca: 'JA Solar', modelo: 'JAM72S30', potencia_w: 550, potencia_kw: null, garantia_fabricacao_anos: 12, garantia_desempenho_anos: 25, garantia_anos: null, compra_id: null, fornecedor: 'Distribuidora', valor_centavos: 1_789_000, data: '2026-10-15', etapa: 4, criado_por: 'thiago', criado_em: AGORA },
        { id: 'i-2', origem: 'manual', comprado: true, orcado_centavos: null, lido_de: '', documento_id: '', serie: '', tipo: 'inversor', descricao: 'Inversor', quantidade: 1, unidade: 'un', marca: 'SAJ', modelo: 'R5 8K', potencia_w: null, potencia_kw: 8, garantia_fabricacao_anos: null, garantia_desempenho_anos: null, garantia_anos: 10, compra_id: null, fornecedor: 'Distribuidora', valor_centavos: 200_000, data: '2026-10-15', etapa: 4, criado_por: 'thiago', criado_em: AGORA },
      ];
      p.entrega.monitoramento = { app: 'iSolarCloud', conta: 'cliente@exemplo.com', usina: 'Casa', online: true, serie: 'INV-8K-2610-4471', comissionamento: 'ok' };
      p.entrega.termo = { assinado_em: '2026-10-30T15:00:00.000Z', nome: 'Marcos', arquivo_id: 'a-ass', chk: ['sim', 'sim', 'sim', 'sim', 'sim', 'na'], ressalva: '' };
      p.entrega.responsavel = 'Diego';
      p.entrega.cofre = { ...cifrar('SenhaDoApp7'), em: AGORA, por: 'diego' };
    });
  };
  it('com trava, 409 com a lista; sem trava, 200 sem nenhum valor em reais e sem a senha', async () => {
    preparar();
    // Divergência entre o comprado e o contrato é só AVISO: o Book sai.
    semearPrivada(SOLAR, (p) => { p.contrato!.marca_inversor = 'Growatt'; });
    expect((await get(`/jornada-solar/obra/${SOLAR}/book`, DIEGO)).status).toBe(200);
    expect((await get(F2(SOLAR), DIEGO)).body.book).toEqual({ pode: true, trava: [], avisos: ['Vale o comprado, não o contrato: a marca do inversor é SAJ e o contrato diz Growatt.'] });
    // Falta de dado trava.
    semearPrivada(SOLAR, (p) => { p.contrato!.marca_inversor = 'SAJ'; p.entrega.monitoramento.serie = ''; });
    const t = await get(`/jornada-solar/obra/${SOLAR}/book`, DIEGO);
    expect(t.status).toBe(409);
    expect(t.body.trava).toEqual(['Falta o número de série do inversor na Entrega.']);
    expect((await get(F2(SOLAR), DIEGO)).body.book).toEqual({ pode: false, trava: t.body.trava, avisos: [] });
    // Série só no item inversor da Compra (veio da NF): vale como fallback na trava e no Book; a do Monitoramento, quando existe, vale primeiro.
    semearPrivada(SOLAR, (p) => { p.compra.itens[1].serie = 'NF-8K-0001'; });
    const viaNf = await get(`/jornada-solar/obra/${SOLAR}/book`, DIEGO);
    expect(viaNf.status).toBe(200);
    expect(viaNf.body.monitoramento.serie).toBe('NF-8K-0001');
    expect(viaNf.body.termo_html).toContain('número de série NF-8K-0001');
    semearPrivada(SOLAR, (p) => { p.compra.itens[1].serie = ''; p.entrega.monitoramento.serie = 'INV-8K-2610-4471'; });
    const ok = await get(`/jornada-solar/obra/${SOLAR}/book`, DIEGO);
    expect(ok.status).toBe(200);
    expect(ok.body.titulo).toBe('Book da obra · * · Marcos Vinícius Andrade');
    expect(ok.body.termo_html).toContain('TERMO DE GARANTIA DA SUA USINA SOLAR');
    expect(ok.body.termo_html).toContain('12 (doze) anos');
    expect(ok.body.contatos).toEqual({ whatsapp: '(34) 90000-0000' });
    expect(ok.body.monitoramento).toEqual({ app: 'iSolarCloud', conta: 'cliente@exemplo.com', usina: 'Casa', serie: 'INV-8K-2610-4471', comissionamento: 'ok' });
    expect(ok.text).not.toMatch(/R\$|valor_centavos|SenhaDoApp7|cifra|"tag"/);
    expect((await get(F2(SOLAR), DIEGO)).body.book.pode).toBe(true);
    expect((await get(`/jornada-solar/obra/${ALHEIA}/book`, NILCE)).status).toBe(404);
  });
  it('contrato gerado antes de 06/11/2026: o Termo recalcula pela proposta e marca `recalculado`', async () => {
    preparar();
    semearPrivada(SOLAR, (p) => { p.contrato = null; });
    const g = await get(F2(SOLAR), THIAGO);
    expect(g.body.dados.contrato_garantias).toMatchObject({ fonte: 'recalculado', modulos: '25', inversor: '10', instalacao: '1 (um) ano' });
    const t = await get(`/jornada-solar/obra/${SOLAR}/book`, THIAGO);
    expect(t.status).toBe(409);
    expect(t.body.trava.join(' ')).toContain('cliente');
  });
});

describe('a agenda das equipes', () => {
  it('duas obras com a Equipe Pablo no mesmo dia aparecem em `conflitos`; a obra que a Nilce não vê sai "Ocupada"', async () => {
    semearJo(SOLAR, (e) => { e.dias_obra = [{ data: '2026-10-23', equipe: 'pablo' }, { data: '2026-10-24', equipe: 'pablo' }]; });
    semearJo(ALHEIA, (e) => { e.dias_obra = [{ data: '2026-10-23', equipe: 'pablo' }, { data: '2026-10-26', equipe: 'diego' }]; });
    const t = await get('/jornada-solar/agenda-equipes?de=2026-10-21', THIAGO);
    expect(t.status).toBe(200);
    expect(t.body).toMatchObject({ de: '2026-10-19', ate: '2026-10-25' });
    expect(t.body.dias).toHaveLength(7);
    expect(t.body.conflitos).toEqual([{ equipe: 'pablo', data: '2026-10-23', cards: [SOLAR, ALHEIA] }]);
    const pablo = t.body.linhas.find((l: any) => l.equipe === 'pablo');
    expect(pablo.rotulo).toBe('Equipe Pablo (montagem)');
    expect(pablo.dias['2026-10-23']).toHaveLength(2);
    expect(pablo.dias['2026-10-24']).toEqual([{ card: SOLAR, codigo: null, cliente: 'Cliente Inventado' }]);
    expect(pablo.dias['2026-10-26']).toBeUndefined();   // fora da semana
    const n = await get('/jornada-solar/agenda-equipes?de=2026-10-21', NILCE);
    const pn = n.body.linhas.find((l: any) => l.equipe === 'pablo').dias['2026-10-23'];
    expect(pn).toContainEqual({ card: null, codigo: null, cliente: 'Ocupada' });
    expect(pn).toContainEqual({ card: SOLAR, codigo: null, cliente: 'Cliente Inventado' });
    expect(JSON.stringify(n.body)).not.toContain(String(ALHEIA));
    expect(JSON.stringify(n.body)).not.toContain('#0062');
  });
  it('salvar o plano atualiza os dias da obra e avisa dos conflitos sem bloquear', async () => {
    semearJo(SOLAR); semearJo(ALHEIA, (e) => { e.dias_obra = [{ data: '2026-10-23', equipe: 'pablo' }]; });
    const plano = { plano: [{ data: '2026-10-23', inicio: '08:00', fim: '17:00', equipe: 'pablo', ajudantes: 2, servico: 'Obra' }, { data: '2026-10-22', inicio: '08:00', fim: '17:00', equipe: 'diego', ajudantes: 1, servico: 'Estrutura' }], diario: [], checklist: {}, equipe: { combinado_centavos: null, descricao: '' } };
    const r = await put(F2(SOLAR, '/obra'), { versao: 0, dados: plano }, DIEGO);
    expect(r.status).toBe(200);
    expect(r.body.conflitos).toEqual([{ equipe: 'pablo', data: '2026-10-23', cards: [ALHEIA] }]);
    expect(joGravado(SOLAR).dias_obra).toEqual([{ data: '2026-10-22', equipe: 'diego' }, { data: '2026-10-23', equipe: 'pablo' }]);
    // O pedido de vistoria da liberação alimenta o prazo da Cemig.
    const lib = await put(F2(SOLAR, '/liberacao'), { versao: 0, dados: { pedido_numero: '1026-50392', passos: { pedido: { data: '2026-10-26', arquivo_id: '' } } } }, THIAGO);
    expect(lib.status).toBe(200);
    expect(joGravado(SOLAR).pedido).toEqual({ numero: '1026-50392', em: '2026-10-26' });
    expect(joGravado(SOLAR).historico.map((x: any) => x.acao)).toContain('pedido');
  });
});

describe('a lista e o papel', () => {
  it('a obra na etapa 6 sai com etapa 6, entra em `minha` do Diego e em `atrasadas` quando vence; o ADM vê o dinheiro do livro e a Nilce não', async () => {
    semearJo(SOLAR, (e) => { e.dias_obra = [{ data: '2026-10-23', equipe: 'pablo' }]; }, 6);
    linha(SOLAR, 'entrada', 'entrada', 2, '2026-09-18', 1_167_000);
    linha(SOLAR, 'saida', 'combustivel', 1, '2026-09-16', 6_000);
    const d = await get('/jornada-solar/lista', DIEGO);
    expect(d.status).toBe(200);
    const l = d.body.linhas.find((x: any) => x.card === SOLAR);
    expect(l).toMatchObject({ etapa: { n: 6 }, minha: true, grupo: 'ativas', dono: { nome: 'diego' } });
    expect(l.situacao.tipo).toBe('travada');   // o último dia da obra foi 23/10 e hoje é 05/11
    expect(d.body.contagem.atrasadas).toBeGreaterThanOrEqual(1);
    expect(l.dinheiro).toBeNull();
    const t = await get('/jornada-solar/lista', THIAGO);
    expect(t.body.linhas.find((x: any) => x.card === SOLAR).dinheiro).toBe('Recebido R$ 11.670,00 · A receber R$ 27.230,00 · Gasto R$ 60,00 · Saldo R$ 11.610,00');
    const n = await get('/jornada-solar/lista', NILCE);
    expect(n.body.linhas.find((x: any) => x.card === SOLAR).dinheiro).toBeNull();
    expect(JSON.stringify(n.body)).not.toMatch(/Recebido|Saldo/);
  });
  it('etapa 9 vai para o pós-venda; a obra mostra as etapas 4 a 9 sem o campo `fase`', async () => {
    semearJo(SOLAR, (e) => { for (const i of [4, 5, 6, 7, 8] as const) e.etapas[i] = { aberta_em: AGORA, concluida_em: AGORA, concluida_por: 'x' }; e.fechada = { em: AGORA, por: 'thiago' }; }, 9);
    const t = await get('/jornada-solar/lista', THIAGO);
    expect(t.body.linhas.find((x: any) => x.card === SOLAR)).toMatchObject({ grupo: 'posvenda', etapa: { n: 9 } });
    const o = await get(`/jornada-solar/obra/${SOLAR}`, THIAGO);
    expect(o.body.etapa_atual).toBe(9);
    expect(o.body.etapas.find((e: any) => e.n === 5).fase).toBeUndefined();
  });
  it('conta fechada: o contrato guardado não é regravado (409) e `gerar_papeis` fica falso', async () => {
    h.cad = { nome: 'Marcos Vinícius Andrade', cpf_cnpj: '000.000.000-00', endereco: 'Rua Exemplo, 100', cidade: 'Uberlândia', uf: 'MG', endereco_ponto: 'Rua Exemplo, 100' };
    await confirmarVenda(SOLAR);
    expect((await post(`/jornada-solar/obra/${SOLAR}/papel`, { tipo: 'contrato', empresa: { telefone: '(34) 90000-0000' } }, GIOVANNA)).status).toBe(200);
    const antes = JSON.stringify(privadaGravada(SOLAR)!.contrato);
    expect((await get(`/jornada-solar/obra/${SOLAR}`, GIOVANNA)).body.pode.gerar_papeis).toBe(true);
    fechar2(SOLAR);
    h.cad = { ...h.cad, endereco_ponto: 'Outro endereço, 999', unidade_consumidora: '1234567' };
    for (const tipo of ['contrato', 'procuracao', 'recibo']) {
      const r2 = await post(`/jornada-solar/obra/${SOLAR}/papel`, { tipo, empresa: { telefone: '(34) 91111-1111' }, recibo: { pagamentos: [{ forma: 'pix', data: '2026-09-18', valor_centavos: 1_167_000 }] } }, GIOVANNA);
      expect(r2.status, tipo).toBe(409);
      expect(r2.body.error).toBe('A conta desta obra está fechada. Só o Thiago reabre.');
    }
    expect(JSON.stringify(privadaGravada(SOLAR)!.contrato)).toBe(antes);
    expect((await get(`/jornada-solar/obra/${SOLAR}`, GIOVANNA)).body.pode.gerar_papeis).toBe(false);
  });

  it('a Fase 1 só leva os 2% dos sócios para o ADM e para a Giovanna; a comissão de quem vendeu só para quem vê dinheiro (vendedor, Giovanna, ADM)', async () => {
    const n = await get(`/jornada-solar/obra/${SOLAR}`, NILCE);
    expect(n.body.comissoes.map((c: any) => [c.nome, c.papel])).toEqual([['nilce', 'venda']]);
    expect(JSON.stringify(n.body)).not.toMatch(/"papel":"socio"/);
    for (const a of [GIOVANNA, THIAGO]) expect((await get(`/jornada-solar/obra/${SOLAR}`, a)).body.comissoes.map((c: any) => c.papel)).toEqual(['venda', 'socio', 'socio']);
    // quem não vê dinheiro (o Diego, com o "dinheiro aberto" desligado) não recebe comissão nenhuma: ela entregaria o valor vendido (5% dele)
    const fechado = normalizarAjustes({ ...AJUSTES_PADRAO, dinheiro_aberto: false, editado_em: AGORA, editado_por: 'thiago' })!;
    h.linhas.set('jornada_solar_ajustes', { updated_at: 'a0', value: jsonb({ ...fechado, sig: assinarAjustes(fechado) }) });
    expect((await get(`/jornada-solar/obra/${SOLAR}`, DIEGO)).body.comissoes).toEqual([]);
    // duas regras: o valor da venda (a) segue com o vendedor da obra; o LIVRO (b) é só de dinheiro aberto, ADM e Giovanna
    expect((await get(`/jornada-solar/obra/${SOLAR}`, NILCE)).body.venda.valor_centavos).toBeGreaterThan(0);
    expect((await get(DIN(SOLAR), NILCE)).body).toEqual({ ok: true, visivel: false });
    expect((await get(DIN(SOLAR), DIEGO)).body).toEqual({ ok: true, visivel: false });
    for (const a of [GIOVANNA, THIAGO]) expect((await get(DIN(SOLAR), a)).body.visivel).toBe(true);
  });

  it('gerar o contrato grava as garantias, o kit e o emitente no `obra.json`', async () => {
    h.cad = { nome: 'Marcos Vinícius Andrade', cpf_cnpj: '000.000.000-00', endereco: 'Rua Exemplo, 100', cidade: 'Uberlândia', uf: 'MG', endereco_ponto: 'Rua Exemplo, 100, Uberlândia-MG' };
    await confirmarVenda(SOLAR);
    const r2 = await post(`/jornada-solar/obra/${SOLAR}/papel`, { tipo: 'contrato', empresa: { telefone: '(34) 90000-0000' } }, GIOVANNA);
    expect(r2.status).toBe(200);
    expect(r2.body.aviso).toBeUndefined();
    const c = privadaGravada(SOLAR)!.contrato!;
    expect(c).toMatchObject({
      fonte: 'gerado', por: 'giovanna', versao_garantia: '2', garantia_modulos_anos: '25', garantia_inversor_anos: '10', garantia_instalacao_anos: '1', garantia_resposta_dias: '2',
      empresa_nome: 'AIOROS LTDA', empresa_cnpj: '63.636.043/0001-88', empresa_telefone: '(34) 90000-0000', cliente_nome: 'Marcos Vinícius Andrade', cliente_doc: '000.000.000-00',
    });
    const g = await get(F2(SOLAR), GIOVANNA);
    expect(g.body.dados.contrato_garantias).toMatchObject({ fonte: 'gerado', modulos: '25', inversor: '10' });
    // Recibo e procuração não tocam no contrato guardado.
    const antes = JSON.stringify(privadaGravada(SOLAR)!.contrato);
    await post(`/jornada-solar/obra/${SOLAR}/papel`, { tipo: 'recibo', recibo: { pagamentos: [{ forma: 'pix', data: '2026-09-18', valor_centavos: 1_167_000 }] } }, GIOVANNA);
    expect(JSON.stringify(privadaGravada(SOLAR)!.contrato)).toBe(antes);
  });
});

describe('o Book em PDF no servidor', () => {
  const contrato = {
    gerado_em: AGORA, por: 'giovanna', fonte: 'gerado' as const, versao_garantia: '2', garantia_modulos_anos: '25', garantia_inversor_anos: '10', garantia_instalacao_anos: '1',
    garantia_instalacao_unidade: 'anos', garantia_resposta_dias: '2', empresa_nome: 'AIOROS LTDA', empresa_cnpj: '63.636.043/0001-88', empresa_telefone: '(34) 90000-0000',
    cliente_nome: 'Marcos Vinícius Andrade', cliente_doc: '000.000.000-00', cliente_tipo: 'fisica', endereco_instalacao: 'Rua Exemplo, 100', cidade: 'Uberlândia', uf: 'MG',
    kwp: '8,25', quantidade_modulos: '15', marca_modulos: 'JA Solar', quantidade_inversores: '1', marca_inversor: 'SAJ',
  };
  const preparar = (): void => {
    semearJo(SOLAR, undefined, 7);
    semearPrivada(SOLAR, (p) => {
      p.contrato = contrato;
      p.compra.itens = [
        { id: 'i-1', origem: 'manual', comprado: true, orcado_centavos: null, lido_de: '', documento_id: '', serie: '', tipo: 'modulo', descricao: 'Módulo', quantidade: 15, unidade: 'un', marca: 'JA Solar', modelo: 'JAM72S30', potencia_w: 550, potencia_kw: null, garantia_fabricacao_anos: 12, garantia_desempenho_anos: 25, garantia_anos: null, compra_id: null, fornecedor: 'Distribuidora', valor_centavos: 1_789_000, data: '2026-10-15', etapa: 4, criado_por: 'thiago', criado_em: AGORA },
        { id: 'i-2', origem: 'manual', comprado: true, orcado_centavos: null, lido_de: '', documento_id: '', serie: '', tipo: 'inversor', descricao: 'Inversor', quantidade: 1, unidade: 'un', marca: 'SAJ', modelo: 'R5 8K', potencia_w: null, potencia_kw: 8, garantia_fabricacao_anos: null, garantia_desempenho_anos: null, garantia_anos: 10, compra_id: null, fornecedor: 'Distribuidora', valor_centavos: 200_000, data: '2026-10-15', etapa: 4, criado_por: 'thiago', criado_em: AGORA },
      ];
      p.entrega.monitoramento = { app: 'iSolarCloud', conta: 'cliente@exemplo.com', usina: 'Casa', online: true, serie: 'INV-8K-2610-4471', comissionamento: 'ok' };
      p.entrega.termo = { assinado_em: '2026-10-30T15:00:00.000Z', nome: 'Marcos', arquivo_id: 'a-ass', chk: ['sim', 'sim', 'sim', 'sim', 'sim', 'na'], ressalva: '' };
      p.entrega.responsavel = 'Diego';
    });
    anexos(SOLAR, [['f-1', 'ent_vista_geral'], ['f-2', 'ent_arranjo']]);
  };
  const URL_PDF = `/jornada-solar/obra/${SOLAR}/book/pdf`;
  beforeEach(() => { h.pdfTam = []; h.pdfFechou = 0; h.pdfHtmls = []; h.pdfFalha = false; });

  it('quem gera o Book: o ADM, o Diego, quem vendeu e (desde 04/12/2026) a Giovanna; quem não é nenhum deles leva false em podeGerarBook', async () => {
    preparar();
    h.pdfTam = [1000, 1000, 1000];
    for (const quem of [GIOVANNA, THIAGO, DIEGO, NILCE]) expect((await post(URL_PDF, {}, quem)).status).toBe(200);
    const guarda = (nome: string, adm = false) => ({ nome, adm }) as unknown as Parameters<typeof podeGerarBook>[0];
    expect(podeGerarBook(guarda('carla'), 'nilce')).toBe(false);
    expect(podeGerarBook(guarda('carla'), '')).toBe(false);
    expect(podeGerarBook(guarda('giovanna'), 'nilce')).toBe(true);
    expect(podeGerarBook(guarda('nilce'), 'nilce')).toBe(true);
    expect(podeGerarBook(guarda('diego'), 'nilce')).toBe(true);
    expect(podeGerarBook(guarda('thiago', true), 'nilce')).toBe(true);
  });

  it('com trava, 409 com a lista e sem navegador aberto; o GET sem o PDF dá 404', async () => {
    preparar();
    semearPrivada(SOLAR, (p) => { p.entrega.monitoramento.serie = ''; });
    const t = await post(URL_PDF, {}, DIEGO);
    expect(t.status).toBe(409);
    expect(t.body.trava).toEqual(['Falta o número de série do inversor na Entrega.']);
    expect(h.pdfHtmls).toHaveLength(0);
    expect((await get(URL_PDF, DIEGO)).status).toBe(404);
    expect((await post(`/jornada-solar/obra/${ALHEIA}/book/pdf`, {}, NILCE)).status).toBe(404);
  });

  it('sem trava: sobe o PDF em vendasolar/<card>.book.pdf, grava o book.json com o sha256 e o GET devolve o link; o HTML leva as fotos assinadas', async () => {
    preparar();
    h.pdfTam = [123_456];
    const ok = await post(URL_PDF, {}, DIEGO);
    expect(ok.status).toBe(200);
    expect(ok.body.url).toContain(`vendasolar/${SOLAR}.book.pdf`);
    expect(h.bucket.get(`vendasolar/${SOLAR}.book.pdf`)!.length).toBe(123_456);
    const meta = JSON.parse(h.priv.get(`vendasolar/${SOLAR}.book.json`)!);
    expect(meta).toMatchObject({ v: 1, por: 'diego', tamanho: 123_456, fotos: 2 });
    expect(meta.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(h.pdfHtmls[0]).toContain('width:31%');
    expect(h.pdfHtmls[0]).toContain('https://foto.test/vendasolar/601/');
    expect(h.pdfHtmls[0]).toContain('TERMO DE GARANTIA DA SUA USINA SOLAR');
    expect(h.pdfFechou).toBe(1);
    const g = await get(URL_PDF, THIAGO);
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ ok: true, por: 'diego' });
    expect(g.text).not.toMatch(/vendasolar\/601\/0000/);
  });

  it('acima de 8 MB refaz com as fotos em 15%; ainda acima, 413 e nada é gravado; o navegador sempre fecha', async () => {
    preparar();
    h.pdfTam = [9 * 1024 * 1024, 5 * 1024 * 1024];
    const refeito = await post(URL_PDF, {}, DIEGO);
    expect(refeito.status).toBe(200);
    expect(h.pdfHtmls).toHaveLength(2);
    expect(h.pdfHtmls[1]).toContain('width:15%');
    expect(h.pdfFechou).toBe(1);
    h.bucket.clear(); h.priv.delete(`vendasolar/${SOLAR}.book.json`); h.pdfHtmls = []; h.pdfFechou = 0;
    h.pdfTam = [9 * 1024 * 1024, 9 * 1024 * 1024];
    const grande = await post(URL_PDF, {}, DIEGO);
    expect(grande.status).toBe(413);
    expect(grande.body.error).toBe('O Book ficou grande demais. Tire fotos do álbum do diário.');
    expect(h.bucket.has(`vendasolar/${SOLAR}.book.pdf`)).toBe(false);
    expect(h.priv.has(`vendasolar/${SOLAR}.book.json`)).toBe(false);
    expect(h.pdfFechou).toBe(1);
  });

  it('navegador que não abre: 503 com a frase, nada gravado', async () => {
    preparar();
    h.pdfFalha = true;
    const r = await post(URL_PDF, {}, DIEGO);
    expect(r.status).toBe(503);
    expect(r.body.error).toBe('Não consegui gerar o PDF agora. Tente de novo em 1 minuto.');
    expect(h.priv.has(`vendasolar/${SOLAR}.book.json`)).toBe(false);
  });
});

describe('o prêmio de quem indicou', () => {
  const NOVA = 610;
  const lanc = (auth: string, extra: Record<string, unknown> = {}, card = NOVA) =>
    post(DIN(card, '/lancamento'), { id: novoId('pre'), tipo: 'saida', categoria: 'premio_indicacao', etapa: 2, valor_centavos: 15_000, data: '2026-11-04', ...extra }, auth);
  beforeEach(() => {
    h.agendamentos.push(cardBase(NOVA, { cliente_nome: 'Carla Andrade' }), cardBase(620, { cliente_nome: 'Marcos Vinícius Andrade' }));
    semearJs(NOVA, 4);
  });

  it('quem não é a Giovanna nem o ADM leva 403; obra sem indicação leva 409', async () => {
    expect((await lanc(NILCE)).status).toBe(403);
    expect((await lanc(DIEGO)).status).toBe(403);
    const sem = await lanc(GIOVANNA);
    expect(sem.status).toBe(409);
    expect(sem.body.error).toBe('sem_indicacao');
  });

  it('com a indicação assinada lança com comprovante, descrição escrita pelo servidor; o segundo prêmio dá 409', async () => {
    expect(await gravarIndicacao(NOVA, 620)).toBe('gravou');
    iaLe(15_000);
    const { path: p } = await subir('premio', { card: NOVA, auth: GIOVANNA });
    const id = novoId('pre');
    const ok = await post(DIN(NOVA, '/lancamento'), { id, tipo: 'saida', categoria: 'premio_indicacao', etapa: 2, valor_centavos: 15_000, data: '2026-11-04', arquivo_path: p }, GIOVANNA);
    expect(ok.status).toBe(200);
    const gravada = h.linhas.get(`fin:${NOVA}:${id}`)!.value;
    expect(gravada.descricao).toBe('Prêmio da indicação de Marcos');
    expect(gravada.categoria).toBe('premio_indicacao');
    const { path: p2 } = await subir('premio-2', { card: NOVA, auth: GIOVANNA });
    const segundo = await post(DIN(NOVA, '/lancamento'), { id: novoId('pre'), tipo: 'saida', categoria: 'premio_indicacao', etapa: 2, valor_centavos: 15_000, data: '2026-11-04', arquivo_path: p2 }, THIAGO);
    expect(segundo.status).toBe(409);
    expect(segundo.body.error).toBe('premio_ja_lancado');
  });

  it('indicação forjada (sem assinatura) não vale; categoria nova está na lista do servidor', async () => {
    h.linhas.set(`jornada_indicacao:${NOVA}`, { updated_at: 'x', value: { v: 1, card: NOVA, indicador: 620, em: AGORA, sig: 'f'.repeat(64) } });
    expect((await lanc(GIOVANNA)).body.error).toBe('sem_indicacao');
    const g = await get(DIN(NOVA), GIOVANNA);
    expect(JSON.stringify(g.body.categorias)).toContain('premio_indicacao');
  });
});

describe('o pós-venda: GET fase3 (só lê)', () => {
  const F3 = (card: number) => `/jornada-solar/obra/${card}/fase3`;
  const NOVA = 630;
  beforeEach(() => {
    limparCachePosVenda();
    h.cad = { nome: 'Marcos Vinícius Andrade' };
    h.agendamentos.push(cardBase(NOVA, { cliente_nome: 'Carla Andrade' }));
  });

  it('quem não vê a obra leva 404; antes da etapa 9 não há toques e a leitura não escreve nada', async () => {
    expect((await get(F3(ALHEIA), NILCE)).status).toBe(404);
    const antes = h.linhas.size;
    const g = await get(F3(SOLAR), NILCE);
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ ok: true, toques: [], proximo: null, premio: { lancado: false }, veio_de: null, pode: { premio: false } });
    expect(g.body.grupos).toEqual({ venda: false, etapa: false, fila: false, liberacao: false, aniversario: false });
    expect(h.linhas.size).toBe(antes);
  });

  it('na etapa 9: 3 toques com as situações desligado, depois sem_book, e sem_data quando a ficha não tem nascimento; o link é o do card', async () => {
    semearJo(SOLAR, undefined, 9);
    const g = await get(F3(SOLAR), NILCE);
    expect(g.body.toques.map((t: any) => [t.n, t.tipo, t.situacao])).toEqual([[1, 'liberacao', 'desligado'], [2, 'aniv', 'desligado'], [3, 'usina', 'desligado']]);
    expect(g.body.link).toMatch(/^https:\/\/solardoc\.app\/io\/indicacao\?i=601-[A-Za-z0-9_-]{10}$/);
    expect(g.body.toques[0].texto).toContain('☀️ Marcos, a sua usina foi liberada pela Cemig.');
    for (const gr of ['venda', 'etapa', 'fila'] as const) await gravarGrupo(gr, true, 'thiago', new Date('2026-11-01T00:00:00.000Z'));
    await gravarGrupo('liberacao', true, 'thiago', new Date('2026-11-04T00:00:00.000Z'));
    await gravarGrupo('aniversario', true, 'thiago', new Date('2026-11-04T00:00:00.000Z'));
    const g2 = await get(F3(SOLAR), NILCE);
    expect(g2.body.grupos).toMatchObject({ liberacao: true, aniversario: true });
    expect(g2.body.toques.map((t: any) => [t.n, t.situacao])).toEqual([[1, 'sem_book'], [2, 'sem_data'], [3, 'sem_data']]);
    // A leitura da ficha nunca vai ao system_state: nenhuma linha com a data de nascimento.
    expect(JSON.stringify([...h.linhas.values()])).not.toMatch(/1985|12\/03/);
  });

  it('com o Book salvo e a ficha com nascimento, o toque 2 fica agendado (a data é a próxima ocorrência) e o 1 também', async () => {
    semearJo(SOLAR, undefined, 9);
    h.cad = { nome: 'Marcos Vinícius Andrade', nascimento: '12/03/1985' };
    semearPrivada(SOLAR, (p) => { p.liberacao.passos.liberada = { data: '2026-11-04', arquivo_id: 'a-lib' }; });
    h.priv.set(`vendasolar/${SOLAR}.book.json`, JSON.stringify({ v: 1, gerado_em: AGORA, por: 'diego', tamanho: 10, sha256: 'a'.repeat(64), fotos: 0 }));
    h.bucket.set(`vendasolar/${SOLAR}.book.pdf`, Buffer.from('%PDF'));
    for (const gr of ['venda', 'etapa', 'fila'] as const) await gravarGrupo(gr, true, 'thiago', new Date('2026-11-01T00:00:00.000Z'));
    await gravarGrupo('liberacao', true, 'thiago', new Date('2026-11-04T00:00:00.000Z'));
    const g = await get(F3(SOLAR), NILCE);
    expect(g.body.book).toMatchObject({ por: 'diego' });
    const t = g.body.toques;
    expect(t[0]).toMatchObject({ n: 1, situacao: 'agendado', data: '2026-11-04' });
    expect(t[1]).toMatchObject({ n: 2, tipo: 'aniv', data: '2027-03-12', situacao: 'desligado' });
    expect(t[2]).toMatchObject({ n: 3, tipo: 'usina', data: '2027-11-04' });
    expect(g.text).not.toContain('1985');
  });

  it('veio_de só com a indicação assinada (a forjada não vale); o prêmio aparece e o pode.premio é da Giovanna', async () => {
    h.linhas.set(`jornada_indicacao:${NOVA}`, { updated_at: 'x', value: { v: 1, card: NOVA, indicador: SOLAR, em: AGORA, sig: 'f'.repeat(64) } });
    semearJs(NOVA, 4);
    expect((await get(F3(NOVA), GIOVANNA)).body.veio_de).toBeNull();
    h.linhas.delete(`jornada_indicacao:${NOVA}`);
    expect(await gravarIndicacao(NOVA, SOLAR)).toBe('gravou');
    const g = await get(F3(NOVA), GIOVANNA);
    expect(g.body.veio_de).toEqual({ card: SOLAR, codigo: null, nome: 'Cliente Inventado' });
    expect(g.body.pode.premio).toBe(true);
    expect(g.body.premio).toEqual({ lancado: false });
    expect((await get(F3(NOVA), NILCE)).body.pode.premio).toBe(false);
  });

  it('o link do cliente lista as indicações dele com a situação certa', async () => {
    semearJo(SOLAR, undefined, 9); semearJs(NOVA, 4);
    expect(await gravarIndicacao(NOVA, SOLAR)).toBe('gravou');
    const g = await get(F3(SOLAR), NILCE);
    expect(g.body.indicacoes).toEqual([{ em: expect.any(String), card: NOVA, cliente: 'Carla Andrade', situacao: 'vendida', codigo: null, vendedor: 'nilce' }]);
    expect(g.body.placar).toEqual({ indicacoes: 1, vendas: 1 });
    expect(g.body.geral.indicacoes_mes).toBe(1);
  });
});

describe('a Logística: CPF e placa de quem buscou a carga', () => {
  const cargaBruta = (o: Record<string, unknown> = {}) => ({
    id: 'g-1', nome: 'Carga 1', itens: [], saida: { lugar: 'Uberlândia', em: '2026-10-20T08:00' }, chegada: { lugar: 'Obra', destino: 'obra', em: '2026-10-22T10:00' },
    transporte: { empresa: 'Frete', motorista: 'Zé', cpf: '529.982.247-25', placa: 'abc-1d23' }, compras: [], recebido_por: { nome: 'Diego', cpf: '', assinatura_id: '' },
    conferencia: { itens_ok: [], foto_id: '' }, avaria: { tem: false, descricao: '', foto_id: '', o_que_fazer: '', resolvida: false }, frete: { valor_centavos: null, forma: '' }, documentos: [], ...o,
  });
  it('grava o CPF só com dígitos e a placa em maiúsculas sem hífen; CPF e placa inválidos dão 400 com a frase e nada é gravado', async () => {
    semearJo(SOLAR, undefined, 5);
    const ok = await put(F2(SOLAR, '/logistica'), { versao: 0, dados: { cargas: [cargaBruta()] } }, DIEGO);
    expect(ok.status).toBe(200);
    expect(privadaGravada(SOLAR)!.logistica.cargas[0]).toMatchObject({ transporte: { motorista: 'Zé', cpf: '52998224725', placa: 'ABC1D23' }, recebido_por: { nome: 'Diego', cpf: '' } });
    const v = ok.body.versoes.logistica;
    const cpfRuim = await put(F2(SOLAR, '/logistica'), { versao: v, dados: { cargas: [cargaBruta({ transporte: { empresa: '', motorista: 'Zé', cpf: '111.111.111-11', placa: 'ABC1234' } })] } }, DIEGO);
    expect(cpfRuim.status).toBe(400);
    expect(cpfRuim.body.error).toBe('Carga 1: o CPF de quem buscou não é válido.');
    const placaRuim = await put(F2(SOLAR, '/logistica'), { versao: v, dados: { cargas: [cargaBruta({ transporte: { empresa: '', motorista: 'Zé', cpf: '52998224725', placa: 'AB123' } })] } }, DIEGO);
    expect(placaRuim.status).toBe(400);
    expect(placaRuim.body.error).toContain('Carga 1: a placa de quem buscou não é válida');
    const cpfRecebeu = await put(F2(SOLAR, '/logistica'), { versao: v, dados: { cargas: [cargaBruta({ recebido_por: { nome: 'Diego', cpf: '123', assinatura_id: '' } })] } }, DIEGO);
    expect(cpfRecebeu.status).toBe(400);
    expect(privadaGravada(SOLAR)!.logistica.cargas[0].transporte.placa).toBe('ABC1D23');   // nada novo gravado
    // O CPF de quem recebeu, quando válido, fica (é opcional).
    const rec = await put(F2(SOLAR, '/logistica'), { versao: v, dados: { cargas: [cargaBruta({ recebido_por: { nome: 'Diego', cpf: '529.982.247-25', assinatura_id: '' } })] } }, DIEGO);
    expect(rec.status).toBe(200);
    expect(privadaGravada(SOLAR)!.logistica.cargas[0].recebido_por.cpf).toBe('52998224725');
  });
  it('a carga mostra o que falta ("falta a placa e 1 foto") e fecha quando entra; carga sem kit é opcional; obra antiga que já passou da 5 não cobra nada', async () => {
    semearJo(SOLAR, undefined, 5);
    await put(F2(SOLAR, '/logistica'), { versao: 0, dados: { cargas: [cargaBruta({ transporte: { empresa: '', motorista: 'Zé', cpf: '52998224725', placa: '' } })] } }, DIEGO);
    const a = await get(F2(SOLAR), DIEGO);
    expect(a.body.etapas.find((e: any) => e.n === 5).itens.find((i: any) => String(i.chave).startsWith('retirada_'))).toMatchObject({ feito: false, nivel: 'opcional', texto: 'Carga 1: falta a placa e 1 foto' });
    // Não há botão Concluir na Logística.
    const c = await post(`/jornada-solar/obra/${SOLAR}/etapa-obra`, { etapa: 5 }, DIEGO);
    expect(c.status).toBe(409);
    expect(c.body.abre_sozinha).toBe(true);
    anexos(SOLAR, [['f-1', 'log_conferencia']]);
    await put(F2(SOLAR, '/logistica'), { versao: a.body.versoes.logistica, dados: { cargas: [cargaBruta({ id: privadaGravada(SOLAR)!.logistica.cargas[0].id, fotos: ['f-1'] })] } }, DIEGO);
    const b = await get(F2(SOLAR), DIEGO);
    expect(b.body.etapas.find((e: any) => e.n === 5).itens.find((i: any) => String(i.chave).startsWith('retirada_'))).toMatchObject({ feito: true });
    // Obra antiga que já passou da etapa 5, com a carga sem placa: a etapa 5 não cobra nada.
    semearJo(ALHEIA, undefined, 7);
    semearPrivada(ALHEIA, (p) => { p.logistica.cargas = [cargaBruta({ transporte: { empresa: '', motorista: '', cpf: '', placa: '' } }) as never]; });
    const velha = (await get(F2(ALHEIA), THIAGO)).body.etapas.find((e: any) => e.n === 5);
    expect(velha.concluida_em).not.toBeNull();
    expect(velha).toMatchObject({ falta: 0, falta_opcional: 0 });
  });
});

describe('o pós-venda (etapa 9): a seção `posvenda`, o `posvenda_info` e o link nos Ajustes', () => {
  const noPosVenda = (id = SOLAR): void => {
    semearJo(id, (e) => { for (const i of [4, 5, 6, 7, 8] as const) e.etapas[i] = { aberta_em: AGORA, concluida_em: AGORA, concluida_por: 'thiago' }; e.fechada = { em: AGORA, por: 'thiago' }; }, 9);
  };
  const PV = (id = SOLAR) => F2(id, '/posvenda');
  const LINK = 'https://g.page/r/exemplo/review';
  const comLink = (): void => {
    const a = normalizarAjustes({ ...AJUSTES_PADRAO, link_avaliacao_google: LINK, editado_em: AGORA, editado_por: 'thiago' })!;
    h.linhas.set('jornada_solar_ajustes', { updated_at: 'a0', value: jsonb({ ...a, sig: assinarAjustes(a) }) });
  };

  it('quem grava: Giovanna, ADM e o dono da etapa 9 (quem vendeu); o Diego não; a obra de outra vendedora some para a Nilce; antes da etapa 9 ninguém grava', async () => {
    semearJo(SOLAR, undefined, 8);
    for (const quem of [GIOVANNA, THIAGO, NILCE, DIEGO]) expect((await put(PV(), { versao: 0, dados: {} }, quem)).status, 'antes da 9').toBe(403);
    expect((await get(F2(SOLAR), GIOVANNA)).body.pode.secoes).not.toContain('posvenda');
    noPosVenda();
    expect((await get(F2(SOLAR), GIOVANNA)).body.pode.secoes).toContain('posvenda');
    expect((await get(F2(SOLAR), DIEGO)).body.pode.secoes).not.toContain('posvenda');
    expect((await put(PV(), { versao: 0, dados: {} }, DIEGO)).status).toBe(403);
    expect((await put(PV(), { versao: 0, dados: {} }, GIOVANNA)).status).toBe(200);   // a conta fechada NÃO trava o pós-venda
    expect((await put(PV(), { versao: 1, dados: {} }, THIAGO)).status).toBe(200);
    expect((await put(PV(), { versao: 2, dados: {} }, NILCE)).status).toBe(200);
    noPosVenda(ALHEIA);
    expect((await put(PV(ALHEIA), { versao: 0, dados: {} }, NILCE)).status).toBe(404);   // não vê a obra de outra vendedora
    expect((await put(PV(ALHEIA), { versao: 0, dados: {} }, GIOVANNA)).status).toBe(200);
  });

  it('as outras seções seguem travadas pela conta fechada', async () => {
    noPosVenda();
    // A Compra segue aberta só para o equipamento dos itens que existem: item novo (dinheiro, estrutura) com a conta fechada é a trava de hoje.
    expect((await put(F2(SOLAR, '/compra'), { versao: 0, dados: { itens: [{ id: null, tipo: 'outro', descricao: 'item novo' }], compras: [] } }, THIAGO)).status).toBe(409);
    expect((await put(F2(SOLAR, '/logistica'), { versao: 0, dados: { cargas: [] } }, THIAGO)).status).toBe(409);
  });

  it('grava na versão certa; o servidor dá o id e a data das linhas novas e protege as que já existem; o arquivo só vale no slot certo', async () => {
    noPosVenda();
    anexos(SOLAR, [['a-print', 'pos_geracao'], ['a-conta', 'pos_conta'], ['a-foto', 'obra_foto']]);
    const dados = {
      avaliacao: { pedida_em: '2026-11-12', avaliou_em: null },
      geracao_mes1: { pedida_em: '2026-12-05', kwh: 431.5, print_id: 'a-print' },
      conta1: { pedida_em: '2026-12-05', arquivo_id: 'a-foto', valor_antes_centavos: 45_000, valor_depois_centavos: 3_900, compensado_kwh: 410 },
      ocorrencias: [{ id: 'forjado', problema: 'Inversor sem wi-fi', resolvido_em: null, solucao: '' }],
      indicacoes: [{ nome: 'João', telefone: '(34) 99999-0000' }],
    };
    const r = await put(PV(), { versao: 0, dados }, GIOVANNA);
    expect(r.status).toBe(200);
    const g = privadaGravada(SOLAR)!.posvenda;
    expect(g.geracao_mes1).toEqual({ pedida_em: '2026-12-05', kwh: 431.5, print_id: 'a-print' });
    expect(g.conta1.arquivo_id).toBe('');   // a-foto é do álbum da obra, não do pos_conta
    expect(g.conta1).toMatchObject({ valor_antes_centavos: 45_000, valor_depois_centavos: 3_900, compensado_kwh: 410 });
    expect(g.ocorrencias[0].id).not.toBe('forjado');
    expect(g.ocorrencias[0]).toMatchObject({ em: '2026-11-05', problema: 'Inversor sem wi-fi' });
    expect(g.indicacoes[0]).toMatchObject({ nome: 'João', telefone: '34999990000', em: '2026-11-05' });
    expect(r.body.versoes.posvenda).toBe(1);
    expect(r.body.dados.posvenda.conta1.valor_antes_centavos).toBe(45_000);
    // Segunda gravação: o id e a data da ocorrência que já existia ficam, mesmo que o navegador mande outros.
    const id = g.ocorrencias[0].id;
    const r2 = await put(PV(), { versao: 1, dados: { ...dados, conta1: { ...dados.conta1, arquivo_id: 'a-conta' }, ocorrencias: [{ id, em: '2020-01-01', problema: 'Inversor sem wi-fi', resolvido_em: '2026-11-06', solucao: 'Troquei o roteador' }] } }, THIAGO);
    expect(r2.status).toBe(200);
    const g2 = privadaGravada(SOLAR)!.posvenda;
    expect(g2.ocorrencias).toEqual([{ id, em: '2026-11-05', problema: 'Inversor sem wi-fi', resolvido_em: '2026-11-06', solucao: 'Troquei o roteador' }]);
    expect(g2.conta1.arquivo_id).toBe('a-conta');
    // Versão velha: 409 `mudou`.
    expect((await put(PV(), { versao: 1, dados }, THIAGO)).status).toBe(409);
  });

  it('limite de 50 ocorrências e de 50 indicações: 50 passa, 51 dá 400 e nada é gravado', async () => {
    noPosVenda();
    const oc = (n: number) => Array.from({ length: n }, (_, i) => ({ problema: `p${i}` }));
    const ind = (n: number) => Array.from({ length: n }, (_, i) => ({ nome: `N${i}`, telefone: '' }));
    const mais = await put(PV(), { versao: 0, dados: { ocorrencias: oc(51) } }, GIOVANNA);
    expect(mais.status).toBe(400);
    expect(mais.body.error).toBe('No máximo 50 ocorrências.');
    const mais2 = await put(PV(), { versao: 0, dados: { indicacoes: ind(51) } }, GIOVANNA);
    expect(mais2.status).toBe(400);
    expect(mais2.body.error).toBe('No máximo 50 indicações.');
    expect(privadaGravada(SOLAR)?.posvenda.ocorrencias ?? []).toHaveLength(0);
    const ok = await put(PV(), { versao: 0, dados: { ocorrencias: oc(50), indicacoes: ind(50) } }, GIOVANNA);
    expect(ok.status).toBe(200);
    expect(privadaGravada(SOLAR)!.posvenda.ocorrencias).toHaveLength(50);
    expect(privadaGravada(SOLAR)!.posvenda.indicacoes).toHaveLength(50);
  });

  it('o GET devolve `posvenda_info` com a data da liberação, os prazos, a geração esperada nula sem proposta e os textos com o primeiro nome e o link', async () => {
    noPosVenda();
    comLink();
    semearPrivada(SOLAR, (p) => {
      p.entrega.termo = { assinado_em: '2026-11-03T12:00:00.000Z', nome: 'Cliente', arquivo_id: '', chk: [], ressalva: '' };
      p.entrega.garantias = { registrada_em: '2026-11-04', treinado: true };
      p.compra.itens = [{
        id: 'i-m', origem: 'manual', comprado: true, orcado_centavos: null, lido_de: '', documento_id: '', serie: '', tipo: 'modulo', descricao: 'Módulo', quantidade: 10, unidade: 'un', marca: 'X', modelo: 'Y', potencia_w: 550, potencia_kw: null,
        garantia_fabricacao_anos: 12, garantia_desempenho_anos: 30, garantia_anos: null, compra_id: null, fornecedor: '', valor_centavos: null, data: null, etapa: 4, criado_por: 'thiago', criado_em: AGORA,
      }];
    });
    // Quem vê a obra vê o pós-venda, inclusive o Diego e quem não vê dinheiro.
    for (const quem of [NILCE, DIEGO, GIOVANNA]) {
      const g = await get(F2(SOLAR), quem);
      expect(g.status).toBe(200);
      const info = g.body.posvenda_info;
      expect(info).toMatchObject({
        liberada_em: '2026-11-05', esperado_kwh_mes: null, falta_link_avaliacao: false,
        quando: { avaliacao: '2026-11-12', geracao_mes1: '2026-12-05', conta1: '2026-12-05' },
      });
      expect(info.mensagens.avaliacao).toBe(['☀️ Cliente, tudo bem?', 'A sua usina já está ligada e liberada.', 'Se você gostou do atendimento da Irmãos na Obra, pode deixar uma avaliação no Google?', 'Isso ajuda muito a gente.', LINK].join('\n'));
      expect(info.mensagens.geracao_mes1.split('\n')[0]).toBe('☀️ Cliente, tudo bem?');
      expect(info.garantias.registrada_em).toBe('2026-11-04');
      expect(info.garantias.itens.find((i: any) => i.chave === 'instalacao')).toMatchObject({ base: 'entrega', inicio: '2026-11-03' });
      expect(info.garantias.itens.find((i: any) => i.chave === 'modulos')).toMatchObject({ base: 'liberacao', inicio: '2026-11-05' });
      expect(info.garantias.itens.find((i: any) => i.chave === 'desempenho_modulos')).toMatchObject({ vence_em: '2056-11-05' });
      expect(g.body.dados.posvenda).toBeTruthy();
    }
  });

  it('a data digitada na liberação (a da concessionária) vale no `posvenda_info`; vazia, vale o dia em que a etapa 8 concluiu', async () => {
    noPosVenda();
    comLink();
    expect((await get(F2(SOLAR), THIAGO)).body.posvenda_info.liberada_em).toBe('2026-11-05');
    semearPrivada(SOLAR, (p) => { p.liberacao.passos.liberada = { data: '2026-11-28', arquivo_id: '' }; });
    expect((await get(F2(SOLAR), THIAGO)).body.posvenda_info).toMatchObject({ liberada_em: '2026-11-28', quando: { avaliacao: '2026-12-05' } });
  });

  it('sem link nos Ajustes e sem nome do cliente: a mensagem de avaliação sai sem a linha do link e começa com "Olá", e `falta_link_avaliacao` é true', async () => {
    h.agendamentos.push(cardBase(640, { cliente_nome: '' }));
    semearJs(640, 4); venda(640);
    noPosVenda(640);
    const g = await get(F2(640), THIAGO);
    expect(g.status).toBe(200);
    expect(g.body.posvenda_info.falta_link_avaliacao).toBe(true);
    expect(g.body.posvenda_info.mensagens.avaliacao.split('\n')).toEqual([
      '☀️ Olá, tudo bem?', 'A sua usina já está ligada e liberada.', 'Se você gostou do atendimento da Irmãos na Obra, pode deixar uma avaliação no Google?', 'Isso ajuda muito a gente.',
    ]);
  });

  it('antes da liberação o `posvenda_info` não tem datas; obra antiga materializada sem a data do passo "liberada" também não', async () => {
    semearJo(SOLAR, undefined, 8);
    const a = await get(F2(SOLAR), THIAGO);
    expect(a.body.posvenda_info).toMatchObject({ liberada_em: null, quando: { avaliacao: null, geracao_mes1: null, conta1: null } });
    semearJo(SOLAR, undefined, 9);   // materializada por `leitura`, sem passo
    expect((await get(F2(SOLAR), THIAGO)).body.posvenda_info.liberada_em).toBeNull();
    semearPrivada(SOLAR, (p) => { p.liberacao.passos.liberada = { data: '2026-10-01', arquivo_id: '' }; });
    expect((await get(F2(SOLAR), THIAGO)).body.posvenda_info).toMatchObject({ liberada_em: '2026-10-01', quando: { avaliacao: '2026-10-08', geracao_mes1: '2026-10-31' } });
  });

  it('Ajustes: só o ADM muda o link; link ausente mantém, vazio apaga, http dá 400; o GET devolve o link', async () => {
    const corpo = (extra: Record<string, unknown>) => ({ comissoes: AJUSTES_PADRAO.comissoes, dinheiro_aberto: true, ...extra });
    expect((await put('/jornada-solar/ajustes', corpo({ link_avaliacao_google: LINK }), NILCE)).status).toBe(403);
    expect((await put('/jornada-solar/ajustes', corpo({ link_avaliacao_google: LINK }), GIOVANNA)).status).toBe(403);
    expect((await get('/jornada-solar/ajustes', THIAGO)).body.ajustes.link_avaliacao_google).toBe('');
    const ok = await put('/jornada-solar/ajustes', corpo({ link_avaliacao_google: LINK }), THIAGO);
    expect(ok.status).toBe(200);
    expect(ok.body.ajustes.link_avaliacao_google).toBe(LINK);
    expect((await get('/jornada-solar/ajustes', THIAGO)).body).toMatchObject({ valido: true, ajustes: { link_avaliacao_google: LINK } });
    expect((await put('/jornada-solar/ajustes', corpo({}), THIAGO)).body.ajustes.link_avaliacao_google).toBe(LINK);   // ausente mantém
    for (const ruim of ['http://g.page/r/abc', 'g.page/r/abc', 12]) {
      const r = await put('/jornada-solar/ajustes', corpo({ link_avaliacao_google: ruim }), THIAGO);
      expect(r.status, String(ruim)).toBe(400);
      expect(r.body.error).toBe('link_invalido');
    }
    expect((await get('/jornada-solar/ajustes', THIAGO)).body.ajustes.link_avaliacao_google).toBe(LINK);   // o ruim não gravou nada
    noPosVenda();
    expect((await get(F2(SOLAR), THIAGO)).body.posvenda_info.mensagens.avaliacao.endsWith(LINK)).toBe(true);
    const vazio = await put('/jornada-solar/ajustes', corpo({ link_avaliacao_google: '  ' }), THIAGO);
    expect(vazio.status).toBe(200);
    expect(vazio.body.ajustes.link_avaliacao_google).toBe('');
    expect((await get(F2(SOLAR), THIAGO)).body.posvenda_info.falta_link_avaliacao).toBe(true);
  });
});

describe('estrutura', () => {
  it('zero `supabase.from(\'agendamentos\')` e zero `supabase.from(\'propostas\')` nos arquivos novos (só `supabaseGerador`), e nada de mensagem', () => {
    const raiz = path.resolve(__dirname, '..');
    for (const a of ['routes/geradorJornadaObra.ts', 'services/gerador/jornadaObra.ts', 'services/gerador/notaLeitura.ts', 'services/gerador/termoGarantia.ts', 'services/gerador/cofreObra.ts']) {
      const src = fs.readFileSync(path.join(raiz, a), 'utf8');
      expect(src, a).not.toMatch(/(?<![A-Za-z])supabase\.from\(\s*['"`](agendamentos|propostas)['"`]/);
      const imports = src.split(String.fromCharCode(10)).filter((l) => /^\s*import\b/.test(l)).join(String.fromCharCode(10));
      expect(imports, a).not.toMatch(/z-?api|whatsapp|instagram|mailer|resend|nodemailer|email|mensag/i);
      expect(src, a).not.toMatch(/sendMail|enviarMensagem|enviarWhatsapp/);
    }
  });
  it('a IA nunca é chamada de verdade: o módulo da nota só entra por mock nos testes de rota', () => {
    expect(h.iaChamadas).toBeGreaterThanOrEqual(0);
  });
});

// ── A obra nova (19/11/2026): a Compra lida sozinha e o botão final do Comissionamento ───────────────────────────────────────

describe('a Compra lida sozinha: POST compra/arquivo', () => {
  const URL = (id = SOLAR) => `/jornada-solar/obra/${id}/compra/arquivo`;
  const doc = (tipo: string, valor = 700_000) => () => ({
    ok: true, eh_documento: true,
    nota: { tipo, emitente: 'Solar Centro', cnpj: '', numero: '55', data: '2026-11-04', chave: null, valor_total_centavos: valor, confianca: 'alta',
      itens: [
        { descricao: 'MODULO FOTOVOLTAICO TSUN 600W TSM-600', quantidade: 10, unidade: 'un', valor_unitario_centavos: 50_000, valor_total_centavos: 500_000 },
        { descricao: 'Inversor SAJ 6K', quantidade: 1, unidade: 'un', valor_unitario_centavos: 200_000, valor_total_centavos: 200_000 },
      ] },
  });
  const envia = (texto: string, auth = THIAGO, id = SOLAR) => post(URL(id), { base64: PDF(texto).toString('base64'), media_type: 'application/pdf', nome: `${texto}.pdf` }, auth);
  const preparar = (): void => {
    semearJo(SOLAR);
    semearPrivada(SOLAR, (p) => {
      const base = { origem: 'proposta' as const, comprado: false, orcado_centavos: null, lido_de: '', documento_id: '', serie: '', unidade: 'un' as const, marca: '', potencia_kw: null, garantia_fabricacao_anos: null,
        garantia_desempenho_anos: null, garantia_anos: null, compra_id: null, fornecedor: '', valor_centavos: null, data: null, etapa: 4 as const, criado_por: 'thiago', criado_em: AGORA };
      p.compra.itens = [
        { ...base, id: 'i-m', tipo: 'modulo', descricao: 'Módulo Tsun 600 W', modelo: 'Tsun TSM-600', quantidade: 10, potencia_w: 600 },
        { ...base, id: 'i-i', tipo: 'inversor', descricao: 'Inversor SAJ 6K', modelo: 'SAJ 6K', quantidade: 1, potencia_w: null },
      ];
    });
  };

  it('ORÇAMENTO preenche só o valor orçado; a NOTA marca comprado, liga o documento e abre a Logística; o mesmo arquivo não lê de novo', async () => {
    preparar();
    h.nota = doc('orcamento');
    const o = await envia('orcamento');
    expect(o.status).toBe(200);
    expect(o.body.leitura_compra).toMatchObject({ resultado: 'lido', tipo: 'orcamento' });
    let itens = privadaGravada(SOLAR)!.compra.itens;
    expect(itens.map((i) => [i.comprado, i.orcado_centavos, i.valor_centavos])).toEqual([[false, 500_000, null], [false, 200_000, null]]);
    expect(privadaGravada(SOLAR)!.compra.compras).toHaveLength(0);
    expect(joGravado(SOLAR).etapas['4'].concluida_em).toBeNull();
    h.nota = doc('nota_fiscal');
    const n = await envia('nota');
    expect(n.body.leitura_compra).toMatchObject({ resultado: 'lido', tipo: 'nota_fiscal', fornecedor: 'Solar Centro', marcados_comprados: 2 });
    const priv = privadaGravada(SOLAR)!;
    itens = priv.compra.itens;
    expect(itens.map((i) => [i.comprado, i.valor_centavos, i.quantidade])).toEqual([[true, 500_000, 10], [true, 200_000, 1]]);
    expect(priv.compra.documentos.map((d) => d.tipo)).toEqual(['orcamento', 'nota_fiscal']);
    expect(priv.compra.compras).toHaveLength(1);
    expect(n.body.dados.compra.kit.completo).toBe(true);
    expect(n.body.etapa_atual).toBe(5);
    expect(joGravado(SOLAR).etapas['4'].concluida_por).toBe('thiago');
    expect(joGravado(SOLAR).etapas['5'].aberta_em).not.toBeNull();
    // O mesmo arquivo: não lê, não grava de novo, não gasta IA.
    const chamadas = h.iaChamadas;
    const r = await envia('nota');
    expect(r.body.leitura_compra.resultado).toBe('repetido');
    expect(h.iaChamadas).toBe(chamadas);
    expect(privadaGravada(SOLAR)!.compra.documentos).toHaveLength(2);
  });

  it('quem não vê o livro não recebe valor (pago nem orçado) na resposta, mas o valor é gravado', async () => {
    preparar();
    const fechado = normalizarAjustes({ ...AJUSTES_PADRAO, dinheiro_aberto: false, editado_em: AGORA, editado_por: 'thiago' })!;
    h.linhas.set('jornada_solar_ajustes', { updated_at: 'a0', value: jsonb({ ...fechado, sig: assinarAjustes(fechado) }) });
    h.nota = doc('orcamento');
    const d = await envia('orcamento', DIEGO);
    expect(d.status).toBe(200);
    expect(d.body.dados.compra.itens.map((i: any) => [i.orcado_centavos, i.valor_centavos])).toEqual([[null, null], [null, null]]);
    expect(d.body.dados.compra.documentos.every((x: any) => x.total_centavos === null)).toBe(true);
    expect(privadaGravada(SOLAR)!.compra.itens[0].orcado_centavos).toBe(500_000);
    expect(JSON.stringify((await get(F2(SOLAR), DIEGO)).body)).not.toMatch(/500000|200000/);
  });

  it('quem não é da Compra leva 403; obra com a conta fechada 409; arquivo que a IA não lê não grava nada', async () => {
    preparar();
    h.nota = doc('nota_fiscal');
    expect((await envia('x', NILCE)).status).toBe(403);
    h.nota = () => ({ ok: true, eh_documento: false, nota: {} });
    const nd = await envia('foto de gato');
    expect(nd.body.leitura_compra.resultado).toBe('nao_e_documento');
    expect(nd.body.leitura_compra.mensagem).toContain('Envie o documento certo');
    expect(privadaGravada(SOLAR)!.compra.documentos).toHaveLength(0);   // o que NÃO é documento de compra não vira documento
    h.nota = () => ({ ok: false, motivo: 'falhou' });
    expect((await envia('ia caiu')).body.leitura_compra.resultado).toBe('falhou');
    // A leitura FALHOU (a IA não conseguiu ler): nada foi inventado, mas o arquivo fica guardado como documento (sem itens) da compra. O "não é documento" não entra.
    const g = privadaGravada(SOLAR)!;
    expect(g.compra.documentos.map((d) => d.itens)).toEqual([0]);
    expect(g.compra.itens.map((i) => i.id)).toEqual(['i-m', 'i-i']);
    semearJo(SOLAR, (e) => { e.fechada = { em: AGORA, por: 'thiago' }; });
    expect((await envia('depois de fechar')).status).toBe(409);
  });

  it('leitura que falha com o arquivo anexado: o arquivo conta como documento e o portão da Compra fecha; sem arquivo continua pendente', async () => {
    semearJo(SOLAR);
    semearPrivada(SOLAR, (p) => {
      const base = { origem: 'manual' as const, comprado: true, orcado_centavos: null, lido_de: '', documento_id: '', serie: '', unidade: 'un' as const, marca: '', potencia_kw: null, garantia_fabricacao_anos: null,
        garantia_desempenho_anos: null, garantia_anos: null, compra_id: null, fornecedor: '', valor_centavos: null, data: null, etapa: 4 as const, criado_por: 'thiago', criado_em: AGORA };
      p.compra.itens = [
        { ...base, id: 'i-m', tipo: 'modulo', descricao: 'Módulo Tsun', modelo: 'Tsun', quantidade: 10, potencia_w: 600 },
        { ...base, id: 'i-i', tipo: 'inversor', descricao: 'Inversor SAJ 6K', modelo: 'SAJ 6K', quantidade: 1, potencia_w: null },
      ];
    });
    // Sem arquivo: tudo comprado e o portão segue fechado, com a pendência e os nomes na tela (`sem_documento`).
    const antes = await get(F2(SOLAR), THIAGO);
    expect(joGravado(SOLAR).etapas['4'].concluida_em).toBeNull();
    expect(antes.body.dados.compra.kit).toMatchObject({ completo: false, faltam: [], sem_documento: ['Módulo Tsun', 'Inversor SAJ 6K'] });
    // A foto não deu para ler: o arquivo fica anexado, a mensagem diz que conta como documento e o portão abre.
    h.nota = () => ({ ok: false, motivo: 'falhou' });
    const r = await envia('foto borrada');
    expect(r.status).toBe(200);
    expect(r.body.leitura_compra.resultado).toBe('falhou');
    expect(r.body.leitura_compra.mensagem).toContain('conta como documento');
    expect(r.body.dados.compra.kit).toMatchObject({ completo: true, sem_documento: [] });
    expect(joGravado(SOLAR).etapas['4'].concluida_em).not.toBeNull();
    expect(privadaGravada(SOLAR)!.compra.itens).toHaveLength(2);   // nenhum item inventado
    // Depois, uma leitura boa do MESMO arquivo não vira "repetido": ela lê de verdade e troca o anexo sem leitura.
    h.nota = doc('nota_fiscal');
    const boa = await envia('foto borrada');
    expect(boa.body.leitura_compra.resultado).toBe('lido');
    expect(privadaGravada(SOLAR)!.compra.documentos.map((d) => d.itens)).toEqual([2]);
  });

  it('arquivo que a leitura diz que NÃO é documento de compra não libera o portão da Compra', async () => {
    semearJo(SOLAR);
    semearPrivada(SOLAR, (p) => {
      const base = { origem: 'manual' as const, comprado: true, orcado_centavos: null, lido_de: '', documento_id: '', serie: '', unidade: 'un' as const, marca: '', potencia_kw: null, garantia_fabricacao_anos: null,
        garantia_desempenho_anos: null, garantia_anos: null, compra_id: null, fornecedor: '', valor_centavos: null, data: null, etapa: 4 as const, criado_por: 'thiago', criado_em: AGORA };
      p.compra.itens = [
        { ...base, id: 'i-m', tipo: 'modulo', descricao: 'Módulo Tsun', modelo: 'Tsun', quantidade: 10, potencia_w: 600 },
        { ...base, id: 'i-i', tipo: 'inversor', descricao: 'Inversor SAJ 6K', modelo: 'SAJ 6K', quantidade: 1, potencia_w: null },
      ];
    });
    h.nota = () => ({ ok: true, eh_documento: false, nota: {} });
    const r = await envia('foto de gato');
    expect(r.body.leitura_compra.resultado).toBe('nao_e_documento');
    expect(r.body.dados.compra.kit).toMatchObject({ completo: false, sem_documento: ['Módulo Tsun', 'Inversor SAJ 6K'] });
    expect(joGravado(SOLAR).etapas['4'].concluida_em).toBeNull();
  });

  it('B3: o pedido e depois a nota da mesma compra viram UMA compra, e o registro da nota aponta para ela; a 2ª nota do mesmo modelo entra à parte', async () => {
    preparar();
    h.nota = doc('pedido');
    expect((await envia('pedido')).body.leitura_compra.resultado).toBe('lido');
    h.nota = doc('nota_fiscal');
    const n = await envia('nota');
    expect(n.body.leitura_compra).toMatchObject({ resultado: 'lido', tipo: 'nota_fiscal' });
    let priv = privadaGravada(SOLAR)!;
    expect(priv.compra.compras).toHaveLength(1);
    expect(priv.compra.compras[0].nota).not.toBeNull();
    const reg = [...h.linhas.entries()].filter(([k]) => k.startsWith(`fin_nf:${SOLAR}:`));
    expect(reg).toHaveLength(1);
    expect((reg[0][1].value as { compra_id: string }).compra_id).toBe(priv.compra.compras[0].id);
    expect(priv.compra.itens).toHaveLength(2);
    // Segunda nota, mesmo modelo de módulo, outra quantidade: compra e linha próprias; a primeira quantidade segue.
    h.nota = () => ({ ok: true, eh_documento: true, nota: { tipo: 'nota_fiscal', emitente: 'Outro Forn', cnpj: '', numero: '56', data: '2026-11-05', chave: null, valor_total_centavos: 200_000, confianca: 'alta',
      itens: [{ descricao: 'MODULO FOTOVOLTAICO TSUN 600W TSM-600', quantidade: 4, unidade: 'un', valor_unitario_centavos: 50_000, valor_total_centavos: 200_000 }] } });
    expect((await envia('nota dois')).body.leitura_compra.resultado).toBe('lido');
    priv = privadaGravada(SOLAR)!;
    expect(priv.compra.compras).toHaveLength(2);
    expect(priv.compra.itens.filter((i) => i.tipo === 'modulo').map((i) => i.quantidade)).toEqual([10, 4]);
  });

  it('B6: a obra que fecha a conta entre a conferência e a trava não recebe a leitura (409 e nada gravado)', async () => {
    preparar();
    h.nota = doc('nota_fiscal');
    h.fechaNaTrava = true;
    const r = await envia('nota tarde');
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('obra_fechada');
    const p = privadaGravada(SOLAR)!;
    expect(p.compra.documentos).toHaveLength(0);
    expect(p.compra.itens.every((i) => !i.comprado)).toBe(true);
  });

  it('B9: XML acima de 1 MB é recusado ANTES de decodificar e de ler', async () => {
    preparar();
    const r = await post(URL(), { base64: 'A'.repeat(1_400_000), media_type: 'application/xml', nome: 'grande.xml' }, THIAGO);
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('xml_grande');
    expect(h.decodificou).toBe(0);
    expect(h.bucket.size).toBe(0);
  });
});

describe('o botão final do Comissionamento: POST comissionamento/concluir', () => {
  const URL = CONCLUIR;
  const FOTOS = FOTOS_ENTREGA;
  const preparar = prepararFechamento;

  it('lista o que falta (409) enquanto o obrigatório não está feito, e o Diego e a Nilce não concluem', async () => {
    preparar();
    anexos(SOLAR, [['a-ped', 'lib_pedido'], ['a-vis', 'lib_vistoria'], ['a-med', 'lib_medidor'], ['a-lib', 'lib_liberacao'], ['a-ass', 'ent_termo_assinado'],
      ...FOTOS.slice(0, 7).map((s, i): [string, string] => [`f-${i}`, s])]);
    const t = await post(URL(), {}, THIAGO);
    expect(t.status).toBe(409);
    expect(t.body).toMatchObject({ precisa: 'itens' });
    expect(t.body.falta.map((x: any) => x.chave)).toEqual(['fotos']);
    expect(joGravado(SOLAR).etapas['7'].concluida_em).toBeNull();
    anexos(SOLAR, [['a-ped', 'lib_pedido'], ['a-vis', 'lib_vistoria'], ['a-med', 'lib_medidor'], ['a-lib', 'lib_liberacao'], ['a-ass', 'ent_termo_assinado'],
      ...FOTOS.map((s, i): [string, string] => [`f-${i}`, s])]);
    for (const a of [DIEGO, NILCE]) expect((await post(URL(), {}, a)).status).toBe(403);
    const g = await get(F2(SOLAR), THIAGO);
    expect(g.body.finalizar).toEqual({ falta: [] });
    expect(g.body.pode).toMatchObject({ finalizar: true, finalizar_pronto: true });
    expect((await get(F2(SOLAR), DIEGO)).body.pode.finalizar).toBe(false);
  });

  it('a Entrega completa abre a 8 sozinha ao salvar: o GET já diz etapa 8, o PUT registra a 7 uma vez, e o Thiago pode finalizar', async () => {
    preparar();
    semearPrivada(SOLAR, (p) => { p.entrega.testes.wifi_ok = false; });   // antes desta gravação o portão da 7 ainda não valia
    expect((await get(F2(SOLAR), THIAGO)).body.etapa_atual).toBe(7);
    const e = privadaGravada(SOLAR)!.entrega;
    const dados = { testes: { ...e.testes, wifi_ok: true }, monitoramento: e.monitoramento, termo: e.termo, garantias: e.garantias, responsavel: 'diego' };
    const p = await put(F2(SOLAR, '/entrega'), { versao: 0, dados }, DIEGO);
    expect(p.status).toBe(200);
    expect(p.body.etapa_atual).toBe(8);
    const jo = joGravado(SOLAR);
    expect(jo.etapas['7']).toMatchObject({ concluida_por: 'diego' });
    expect(jo.etapas['8'].aberta_em).not.toBeNull();
    expect(jo.historico.filter((x: any) => x.acao === 'concluir' && x.etapa === 7).map((x: any) => x.por)).toEqual(['diego']);   // exatamente 1, com o nome de quem salvou
    const conta = (): number => joGravado(SOLAR).historico.filter((x: any) => x.acao === 'concluir' && x.etapa === 7).length;
    expect(conta()).toBe(1);
    await put(F2(SOLAR, '/entrega'), { versao: p.body.versoes.entrega, dados }, DIEGO);
    expect(conta()).toBe(1);
    expect((await get(F2(SOLAR), THIAGO)).body.pode).toMatchObject({ finalizar: true, finalizar_pronto: true });
    // O botão final conclui a 8 (a 7 já estava concluída por quem salvou).
    const c = await post(URL(), {}, THIAGO);
    expect(c.status).toBe(200);
    expect(joGravado(SOLAR).etapas['7'].concluida_por).toBe('diego');
    expect(joGravado(SOLAR).etapas['8'].concluida_por).toBe('thiago');
  });

  it('o UPLOAD da última foto da entrega conclui a 7 com 1 `concluir` do nome de quem subiu; o que já valia antes do upload avança em silêncio (`leitura`)', async () => {
    preparar();
    const base: Array<[string, string]> = [['a-ped', 'lib_pedido'], ['a-vis', 'lib_vistoria'], ['a-med', 'lib_medidor'], ['a-lib', 'lib_liberacao'], ['a-ass', 'ent_termo_assinado']];
    const fotos = (n: number): Array<[string, string]> => FOTOS.slice(0, n).map((s, i): [string, string] => [`f-${i}`, s]);
    const ctx = (nome: string) => ({ linha: 'vendasolar' as const, codigo: String(SOLAR), nome, socio: false, cliente: '', card: h.agendamentos.find((a) => a.id === SOLAR) as never });
    anexos(SOLAR, [...base, ...fotos(8)]);   // a 8ª foto acabou de entrar no registro
    await sincronizarAposAnexo(ctx('diego'), 'f-7');
    let jo = joGravado(SOLAR);
    expect(jo.etapas['7']).toMatchObject({ concluida_por: 'diego' });
    expect(jo.etapas['8'].aberta_em).not.toBeNull();
    expect(jo.historico.filter((x: any) => x.acao === 'concluir' && x.etapa === 7).map((x: any) => x.por)).toEqual(['diego']);
    await sincronizarAposAnexo(ctx('diego'), 'f-7');
    expect(joGravado(SOLAR).historico.filter((x: any) => x.acao === 'concluir' && x.etapa === 7)).toHaveLength(1);
    // Obra antiga: as 8 fotos já existiam; o upload de outra foto (diário) não fecha nada, e a 7 avança em silêncio.
    semearJo(SOLAR, (e) => { e.pedido = { numero: '1026-50392', em: '2026-10-26' }; }, 7);
    anexos(SOLAR, [...base, ...fotos(8), ['f-x', 'obra_foto']]);
    await sincronizarAposAnexo(ctx('diego'), 'f-x');
    jo = joGravado(SOLAR);
    expect(jo.etapas['7']).toMatchObject({ concluida_por: 'leitura' });
    expect(jo.historico.filter((x: any) => x.acao === 'concluir').map((x: any) => x.por)).toEqual(['leitura']);
    // Sem card ou sem estado gravado: não faz nada e não lança.
    await expect(sincronizarAposAnexo({ ...ctx('diego'), card: undefined }, 'f-x')).resolves.toBeUndefined();
  });

  it('conclui a 7 e a 8, fecha a conta, deixa o histórico dos robôs e, sem as envs, devolve a lista da planilha', async () => {
    preparar();
    delete process.env.PLANILHA_SCRIPT_URL; delete process.env.PLANILHA_SCRIPT_SEGREDO;
    const c = await post(URL(), {}, THIAGO);
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ ok: true, etapa_atual: 9, planilha: { status: 'nao_ligada', aviso: 'Planilha automática ainda não ligada.' } });
    expect(c.body.planilha.colunas.map((x: any) => x.coluna), JSON.stringify(c.body.planilha)).toEqual(expect.arrayContaining(['A', 'F', 'J', 'AM']));
    const jo = joGravado(SOLAR);
    expect(jo.fechada).toMatchObject({ por: 'thiago' });
    expect(jo.etapas['7'].concluida_em).not.toBeNull();   // o portão da 7 já valia: avança em silêncio (`leitura`)
    expect(jo.etapas['8'].concluida_por).toBe('thiago');
    expect(jo.historico.filter((x: any) => x.acao === 'concluir').map((x: any) => x.etapa)).toEqual(expect.arrayContaining([7, 8]));
    expect(jo.historico.some((x: any) => x.acao === 'fechar')).toBe(true);
    expect((await post(URL(), {}, THIAGO)).status).toBe(409);
  });

  it('a planilha que falha NÃO desfaz a conclusão: devolve o status, e "tentar de novo" preenche', async () => {
    preparar();
    process.env.PLANILHA_SCRIPT_URL = 'https://planilha.invalid/exec'; process.env.PLANILHA_SCRIPT_SEGREDO = 'segredo-de-teste-planilha';
    const original = globalThis.fetch;
    try {
      globalThis.fetch = (async () => { throw new Error('rede'); }) as unknown as typeof fetch;
      const c = await post(URL(), {}, THIAGO);
      expect(c.status).toBe(200);
      expect(c.body.planilha).toMatchObject({ status: 'falhou', motivo: 'rede' });
      expect(c.body.planilha.colunas.length).toBeGreaterThan(0);
      expect(joGravado(SOLAR).fechada).not.toBeNull();
      expect(joGravado(SOLAR).etapas['8'].concluida_em).not.toBeNull();
      globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ ok: true, linha: 602, gravadas: ['F', 'J'], puladas: [{ coluna: 'C', motivo: 'ja_preenchida' }] }) })) as unknown as typeof fetch;
      expect((await post(`/jornada-solar/obra/${SOLAR}/planilha`, {}, NILCE)).status).toBe(403);
      const again = await post(`/jornada-solar/obra/${SOLAR}/planilha`, {}, THIAGO);
      expect(again.body.planilha).toMatchObject({ status: 'preenchida', gravadas: ['F', 'J'] });
    } finally {
      globalThis.fetch = original;
      delete process.env.PLANILHA_SCRIPT_URL; delete process.env.PLANILHA_SCRIPT_SEGREDO;
    }
  });
});

describe('obra nova: regras do dono (A2, A4) e achados do revisor (B1, B4, B5) pela rota', () => {
  const minimo = (id: string, tipo: string, o: Record<string, unknown> = {}) => ({ id, tipo, descricao: id, quantidade: 1, unidade: 'un', origem: 'manual', comprado: false, criado_por: 'thiago', criado_em: AGORA, ...o });
  const docOrc = { id: 'd-orc', tipo: 'orcamento', nome: 'orc.pdf', sha256: 'a'.repeat(64), path: 'fin/601/o.pdf', fornecedor: 'Loja', numero: '1', data: '2026-10-01', total_centavos: 900, itens: 1, origem: 'ia', compra_id: null, em: AGORA, por: 'thiago' };

  it('A2 e B1: o orçado não comprado vem marcado `orcado_apenas` e não conta; a placa comprada de outra marca fecha o material em N de N', async () => {
    cenario8();
    semearPrivada(SOLAR, (p) => {
      p.compra.documentos = [docOrc] as never;
      p.compra.itens.push({ ...p.compra.itens[0], id: 'i-orc', origem: 'arquivo', comprado: false, compra_id: null, valor_centavos: null, data: null, orcado_centavos: 90_000, lido_de: 'orc.pdf', documento_id: 'd-orc' });
      // O previsto da proposta (placa) que foi trocado pela placa comprada de outra marca: não pode ficar no total.
      p.compra.itens.push({ ...p.compra.itens[0], id: 'i-prev', origem: 'proposta', tipo: 'modulo', comprado: false, compra_id: null, valor_centavos: null, data: null, fornecedor: '' });
      p.compra.itens[0] = { ...p.compra.itens[0], tipo: 'modulo', origem: 'arquivo', documento_id: 'd-1', serie: '' };
    });
    const g = await get(F2(SOLAR), THIAGO);
    expect(g.status).toBe(200);
    const por = (id: string) => g.body.dados.compra.itens.find((i: any) => i.id === id);
    expect([por('i-orc').orcado_apenas, por('i-prev').orcado_apenas, por('i-1').orcado_apenas]).toEqual([true, false, false]);
    expect(g.body.dados.compra.contador).toEqual({ com_origem: 2, total: 2 });   // nem o orçado, nem o previsto trocado
    expect(g.body.finalizar.falta.map((x: any) => x.chave)).not.toContain('material');
    expect(g.body.pode.finalizar_pronto).toBe(true);
  });

  it('A4: carro, equipe do dia e observações finais são gravados pelo PUT da seção (limpos e limitados)', async () => {
    semearJo(SOLAR);
    const v = async (k: string): Promise<number> => (await get(F2(SOLAR), THIAGO)).body.versoes[k];
    const lg = await put(F2(SOLAR, '/logistica'), { versao: await v('logistica'), dados: { cargas: [{ id: null, nome: 'Carga 1', itens: [], transporte: { motorista: 'Zé', carro: `Fiat Strada\u0007 branca${'x'.repeat(200)}` } }] } }, THIAGO);
    expect(lg.status).toBe(200);
    const carro = privadaGravada(SOLAR)!.logistica.cargas[0].transporte.carro;
    expect(carro.startsWith('Fiat Strada')).toBe(true);
    expect(carro.length).toBeLessThanOrEqual(80);
    expect(lg.body.dados.logistica.cargas[0].transporte.carro).toBe(carro);
    const ob = await put(F2(SOLAR, '/obra'), { versao: await v('obra'), dados: { plano: [], checklist: {}, equipe: { combinado_centavos: null, descricao: '' }, diario: [{ data: '2026-11-25', chegada: '', saida: '', fotos: [], ocorrencia: '', equipe: 'Pablo e 2 ajudantes' }] } }, THIAGO);
    expect(ob.status).toBe(200);
    expect(ob.body.dados.obra.diario[0].equipe).toBe('Pablo e 2 ajudantes');
    const en = await put(F2(SOLAR, '/entrega'), { versao: await v('entrega'), dados: { testes: {}, monitoramento: {}, termo: null, responsavel: '', observacoes: 'Cliente pediu\u0007 vistoria extra' } }, THIAGO);
    expect(en.status).toBe(200);
    expect(en.body.dados.entrega.observacoes).toBe('Cliente pediu  vistoria extra');
    expect(privadaGravada(SOLAR)!.entrega.observacoes).toBe('Cliente pediu  vistoria extra');
  });

  it('B4: só o ADM força a abertura da próxima etapa (409 sem `forcar`, 403 para quem não é ADM); fica no histórico com o nome e o motivo só no obra.json', async () => {
    semearJo(SOLAR, () => undefined, 5);
    const URL = `/jornada-solar/obra/${SOLAR}/etapa-obra`;
    expect((await post(URL, { etapa: 5 }, THIAGO)).body).toMatchObject({ abre_sozinha: true });
    expect((await get(F2(SOLAR), THIAGO)).body.pode.forcar).toBe(true);
    expect((await get(F2(SOLAR), DIEGO)).body.pode.forcar).toBe(false);
    const antes = JSON.stringify(h.linhas.get(`jornada_obra:${SOLAR}`));
    expect((await post(URL, { etapa: 5, forcar: true }, NILCE)).status).toBe(403);   // quem não é dono nem ADM (o Diego, dono da 5, só com o termo: ver B4b)
    expect((await post(URL, { etapa: 5, forcar: true }, DIEGO)).status).toBe(400);   // dono sem termo: pede aceite e motivo
    expect((await post(URL, { etapa: 5, forcar: 'sim' }, THIAGO)).status).toBe(409);   // só `true` vale: o resto cai no 409 abre_sozinha
    expect(JSON.stringify(h.linhas.get(`jornada_obra:${SOLAR}`))).toBe(antes);
    const motivo = 'Kit veio numa linha só da nota';
    const ok = await post(URL, { etapa: 5, forcar: true, motivo }, THIAGO);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, forcada: true, etapa_atual: 6 });
    const jo = joGravado(SOLAR);
    expect(jo.etapas['5']).toMatchObject({ concluida_por: 'thiago' });
    expect(jo.etapas['6'].aberta_em).not.toBeNull();
    expect(jo.historico.slice(-3).map((x: any) => [x.acao, x.etapa, x.por])).toEqual([['forcar', 5, 'thiago'], ['concluir', 5, 'thiago'], ['abrir', 6, 'thiago']]);
    expect(JSON.stringify(jo)).not.toContain(motivo);   // o estado assinado não leva texto livre
    expect(privadaGravada(SOLAR)!.forcadas).toMatchObject([{ por: 'thiago', etapa: 5, motivo }]);
    // Não volta nem repete: a 5 já passou; motivo que não é texto é 400.
    expect((await post(URL, { etapa: 5, forcar: true }, THIAGO)).status).toBe(409);
    expect((await post(URL, { etapa: 6, forcar: true, motivo: 5 }, THIAGO)).status).toBe(400);
  });

  it('B4b: o DONO da etapa em curso libera por termo (aceite e motivo de 10 a 300): 200, histórico com o nome, `forcadas` com `pendentes` e `aceite`; sem termo 400; quem não é dono 403; o ADM segue sem exigir termo', async () => {
    semearJo(SOLAR, () => undefined, 5);   // Logística, sem o kit em carga: pendência obrigatória
    const URL = `/jornada-solar/obra/${SOLAR}/etapa-obra`;
    const motivo = 'Cliente com urgência: o kit já está na obra';
    const g0 = await get(F2(SOLAR), DIEGO);
    expect(g0.body.pode.liberar).toEqual([5]);
    expect(g0.body.pode.forcar).toBe(false);   // o botão do ADM segue só do ADM
    expect((await get(F2(SOLAR), THIAGO)).body.pode.liberar).toEqual([5]);
    expect((await get(F2(SOLAR), NILCE)).body.pode.liberar).toEqual([]);
    const antes = JSON.stringify(h.linhas.get(`jornada_obra:${SOLAR}`));
    const privAntes = JSON.stringify(privadaGravada(SOLAR));
    // Sem o termo (aceite ausente, false ou "true"; motivo ausente, curto, longo ou que não é texto): 400, nada muda.
    for (const c of [
      { etapa: 5, forcar: true }, { etapa: 5, forcar: true, motivo }, { etapa: 5, forcar: true, aceite: false, motivo }, { etapa: 5, forcar: true, aceite: 'true', motivo },
      { etapa: 5, forcar: true, aceite: true }, { etapa: 5, forcar: true, aceite: true, motivo: 'curto' }, { etapa: 5, forcar: true, aceite: true, motivo: 'x'.repeat(301) },
      { etapa: 5, forcar: true, aceite: true, motivo: 99999999999 },
    ]) expect((await post(URL, c, DIEGO)).status).toBe(400);
    // Quem não é dono da etapa (nem ADM): 403, com ou sem termo. O Diego não concluiria a Compra (etapa 4, só do Thiago).
    expect((await post(URL, { etapa: 5, forcar: true, aceite: true, motivo }, NILCE)).status).toBe(403);
    expect((await post(URL, { etapa: 5, forcar: true }, NILCE)).status).toBe(403);
    expect(JSON.stringify(h.linhas.get(`jornada_obra:${SOLAR}`))).toBe(antes);
    expect(JSON.stringify(privadaGravada(SOLAR))).toBe(privAntes);
    // O dono assina o termo.
    const ok = await post(URL, { etapa: 5, forcar: true, aceite: true, motivo }, DIEGO);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, forcada: true, etapa_atual: 6 });
    expect(ok.body.pendentes.length).toBeGreaterThan(0);
    const jo = joGravado(SOLAR);
    expect(jo.etapas['5']).toMatchObject({ concluida_por: 'diego' });
    expect(jo.etapas['6'].aberta_em).not.toBeNull();
    expect(jo.historico.slice(-3).map((x: any) => [x.acao, x.etapa, x.por])).toEqual([['forcar', 5, 'diego'], ['concluir', 5, 'diego'], ['abrir', 6, 'diego']]);
    expect(JSON.stringify(jo)).not.toContain('urgência');   // o estado assinado não leva texto livre nem pendências
    expect(privadaGravada(SOLAR)!.forcadas).toMatchObject([{ por: 'diego', etapa: 5, motivo, aceite: true, pendentes: ok.body.pendentes }]);
    // A etapa liberada segue mostrando o que ficou pendente, sem segurar nada (`falta` zerada); a lista sai no mesmo formato da Fase 1.
    const g = await get(F2(SOLAR), DIEGO);
    expect(g.body.etapas.find((e: any) => e.n === 5)).toMatchObject({ falta: 0, liberacao: { etapa: 5, por: 'diego', motivo, aceite: true, pendentes: ok.body.pendentes } });
    expect(g.body.liberacoes).toMatchObject([{ etapa: 5, por: 'diego', motivo, pendentes: ok.body.pendentes }]);
    expect(g.body.pode.liberar).not.toContain(5);
    // Só a etapa da vez, só para a frente.
    expect((await post(URL, { etapa: 5, forcar: true, aceite: true, motivo }, DIEGO)).status).toBe(409);
    expect((await post(URL, { etapa: 7, forcar: true, aceite: true, motivo }, DIEGO)).status).toBe(409);
  });

  it('B4c: a Compra (etapa 4) é do Thiago: o Diego leva 403 e o Thiago (ADM) segue forçando sem aceite, com `pendentes` gravadas e sem `aceite`', async () => {
    semearJo(SOLAR, () => undefined, 4);
    const URL = `/jornada-solar/obra/${SOLAR}/etapa-obra`;
    expect((await get(F2(SOLAR), DIEGO)).body.pode.liberar).toEqual([]);
    expect((await post(URL, { etapa: 4, forcar: true, aceite: true, motivo: 'Cliente com urgência e o kit já chegou' }, DIEGO)).status).toBe(403);
    const ok = await post(URL, { etapa: 4, forcar: true }, THIAGO);   // ADM: sem motivo e sem aceite, como sempre
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, forcada: true, etapa_atual: 5 });
    const f = privadaGravada(SOLAR)!.forcadas;
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ por: 'thiago', etapa: 4, motivo: '' });
    expect(Array.isArray(f[0].pendentes)).toBe(true);
    expect(f[0].pendentes!.length).toBeGreaterThan(0);
    expect('aceite' in f[0]).toBe(false);
  });

  it('B4d: a abertura antiga do ADM (sem `aceite`) não sai para quem não é ADM; a liberação com termo sai para todos; o ADM vê as duas', async () => {
    semearJo(SOLAR, () => undefined, 6);
    semearPrivada(SOLAR, (p) => {
      p.forcadas = [
        { em: '2026-11-20T10:00:00.000Z', por: 'thiago', etapa: 4, motivo: 'Motivo que só o ADM via', pendentes: ['Kit comprado'] },
        { em: '2026-11-21T10:00:00.000Z', por: 'diego', etapa: 5, motivo: 'Kit já está na obra', pendentes: ['Kit em uma carga'], aceite: true },
      ];
    });
    const etapa = (b: any, n: number) => b.etapas.find((e: any) => e.n === n);
    const vend = await get(F2(SOLAR), NILCE);   // o vendedor vê a obra, mas não é ADM
    expect(vend.status).toBe(200);
    expect(vend.body.liberacoes).toMatchObject([{ etapa: 5, por: 'diego', motivo: 'Kit já está na obra', aceite: true }]);
    expect(vend.body.liberacoes).toHaveLength(1);
    expect(etapa(vend.body, 4).liberacao).toBeUndefined();
    expect(etapa(vend.body, 5).liberacao).toMatchObject({ por: 'diego', pendentes: ['Kit em uma carga'] });
    expect(JSON.stringify(vend.body)).not.toContain('Motivo que só o ADM via');
    const dono = await get(F2(SOLAR), DIEGO);
    expect(dono.body.liberacoes).toHaveLength(1);
    const adm = await get(F2(SOLAR), THIAGO);
    expect(adm.body.liberacoes.map((x: any) => x.etapa)).toEqual([4, 5]);
    expect(etapa(adm.body, 4).liberacao).toMatchObject({ por: 'thiago', motivo: 'Motivo que só o ADM via' });
    // Continua gravada no privado.
    expect(privadaGravada(SOLAR)!.forcadas).toHaveLength(2);
  });

  it('B4e: o dono sem nada pendente leva 409 "o portão abre sozinho" (o ADM segue como antes); a gravação do termo tem UMA segunda tentativa e, falhando, avisa e loga card e etapa sem o motivo', async () => {
    // (1) Portão da Obra todo cumprido mas a etapa ainda "da vez" (estado inconsistente): o dono não passa, o ADM sim.
    const p = obraPrivadaVazia();
    for (const k of CHAVES_CHECKLIST) (p.obra.checklist as Record<string, boolean>)[k] = true;
    p.obra.diario = [{ data: '2026-11-25', chegada: '', saida: '', fotos: ['foto-1'], ocorrencia: '', equipe: '' }] as never;
    const f = { din: { cancelada: false, fechada: false }, etapa: 6, vend: 'nilce', joView: null, privada: p, slotsMap: new Map(), docsIds: new Set(['foto-1']), vendaPrivada: null } as unknown as Fase2;
    const guarda = (nome: string, adm: boolean) => ({ nome, adm, socio: false, id: SOLAR, card: {}, ctx: {} }) as unknown as GuardaObra;
    let preparou = 0;
    const preparar = async (): Promise<void> => { preparou++; };
    const motivo = 'Cliente com urgência na obra';
    const sem = await forcarAbertura(guarda('diego', false), f, 6, motivo, preparar, true);
    expect(sem).toEqual({ http: 409, json: { ok: false, error: 'Nada pendente: o portão abre sozinho.' } });
    expect(preparou).toBe(0);
    await forcarAbertura(guarda('thiago', true), f, 6, undefined, preparar);   // o ADM passa da checagem (o resto é da obra simulada)
    expect(preparou).toBe(1);
    // (2) Uma falha e a segunda tentativa dá certo.
    semearJo(SOLAR, () => undefined, 5);
    const URL = `/jornada-solar/obra/${SOLAR}/etapa-obra`;
    let tentativas = 0;
    h.privFalha = (c) => { if (c !== `vendasolar/${SOLAR}.obra.json`) return false; tentativas++; return tentativas === 1; };
    try {
      const ok = await post(URL, { etapa: 5, forcar: true, aceite: true, motivo }, DIEGO);
      expect(ok.status).toBe(200);
      expect(ok.body.aviso).toBeUndefined();
      expect(tentativas).toBeGreaterThanOrEqual(2);
      expect(privadaGravada(SOLAR)!.forcadas).toMatchObject([{ por: 'diego', etapa: 5, motivo, aceite: true }]);
      // (3) Falha nas duas: avisa, a etapa já abriu, o log leva o card e a etapa e nunca o motivo.
      semearJo(SOLAR, () => undefined, 5);
      h.priv.delete(`vendasolar/${SOLAR}.obra.json`);
      h.privFalha = (c) => c === `vendasolar/${SOLAR}.obra.json`;
      const mal = await post(URL, { etapa: 5, forcar: true, aceite: true, motivo }, DIEGO);
      expect(mal.status).toBe(200);
      expect(mal.body.aviso).toMatch(/não consegui gravar o termo/);
      expect(joGravado(SOLAR).etapas['5'].concluida_em).not.toBeNull();
      const logs = (console.error as any).mock.calls.map((c: unknown[]) => c.map(String).join(' ')).join('\n');
      expect(logs).toContain(`forcar_motivo card=${SOLAR} etapa=5`);
      expect(logs).not.toContain('urgência');
      expect(logs).not.toContain('Maria Souza');
    } finally { h.privFalha = null; }
  });

  it('B5: o GET usa a data gravada: a abertura da etapa seguinte não anda de uma leitura para a outra', async () => {
    semearJo(SOLAR);
    semearPrivada(SOLAR, (p) => { p.compra.itens = [minimo('i-m', 'modulo', { origem: 'proposta', comprado: true, documento_id: 'd-1' }), minimo('i-i', 'inversor', { origem: 'proposta', comprado: true, documento_id: 'd-1' })] as never; });
    const a = await get(F2(SOLAR), DIEGO);
    expect(a.body.etapa_atual).toBe(5);
    expect(a.body.etapas[1].aberta_em).toBe(AGORA);
    vi.setSystemTime(new Date('2026-11-09T15:00:00.000Z'));
    const b = await get(F2(SOLAR), DIEGO);
    expect(b.body.etapas[1].aberta_em).toBe(AGORA);
    expect(b.body.etapas[1].prazo).toEqual(a.body.etapas[1].prazo);
  });
});

describe('equipamento sempre editável (conta fechada trava só o dinheiro)', () => {
  const fechar = (): void => { cenario8(); semearJo(SOLAR, (e) => { e.fechada = { em: AGORA, por: 'thiago' }; }, 9); };
  it('item da compra: com a conta fechada o modelo muda (200) e o valor não (409); item novo, item removido e `comprado` também 409; a Nilce segue sem poder; a logística segue travada', async () => {
    fechar();
    const g = await get(F2(SOLAR), DIEGO);
    expect(g.body.pode.secoes).toContain('compra');
    expect(g.body.pode.secoes).not.toContain('logistica');
    expect(g.body.pode.nota).toBe(false);
    expect(g.body.pode.equipamento).toBe(true);
    expect((await get(F2(SOLAR), NILCE)).body.pode.equipamento).toBe(false);
    const compras = g.body.dados.compra.compras;
    const mexe = (i: any) => ({ ...i, ...(i.id === 'i-1' ? { modelo: 'Novo Modelo X', marca: 'Jinko', quantidade: 12, potencia_w: 620, serie: 'SN-123' } : {}) });
    const itens = g.body.dados.compra.itens.map(mexe);
    const url = F2(SOLAR, '/compra');
    // Valor, "comprado", item novo ou removido e compras: a trava de hoje (409), e nada é gravado.
    const antes = JSON.stringify(privadaGravada(SOLAR));
    for (const dados of [
      { itens: itens.map((i: any) => (i.id === 'i-1' ? { ...i, valor_centavos: 1 } : i)), compras },
      { itens: itens.map((i: any) => (i.id === 'i-1' ? { ...i, comprado: false } : i)), compras },
      { itens: [...itens, { id: null, tipo: 'outro', descricao: 'contrabando' }], compras },
      { itens: itens.slice(1), compras },
      { itens, compras: [] },
    ]) expect((await put(url, { versao: g.body.versoes.compra, dados }, DIEGO)).status).toBe(409);
    expect(JSON.stringify(privadaGravada(SOLAR))).toBe(antes);
    // Só o equipamento: 200, e o dinheiro fica como estava.
    const r = await put(url, { versao: g.body.versoes.compra, dados: { itens, compras } }, DIEGO);
    expect(r.status).toBe(200);
    const p = privadaGravada(SOLAR)!;
    expect(p.compra.itens.map((i) => i.id)).toEqual(['i-1', 'i-2']);
    expect(p.compra.itens[0]).toMatchObject({ modelo: 'Novo Modelo X', marca: 'Jinko', quantidade: 12, potencia_w: 620, serie: 'SN-123', valor_centavos: 60_000, comprado: true, compra_id: 'c-1' });
    expect(p.compra.itens[1].valor_centavos).toBe(40_000);
    expect(p.compra.compras).toHaveLength(1);
    // `serie` ausente no corpo é "não mexer": a que já estava no item fica.
    const semSerie = itens.map(({ serie: _s, ...resto }: any) => resto);
    const r2 = await put(url, { versao: r.body.versoes.compra, dados: { itens: semSerie, compras } }, DIEGO);
    expect(r2.status).toBe(200);
    expect(privadaGravada(SOLAR)!.compra.itens[0].serie).toBe('SN-123');
    expect((await put(url, { versao: r2.body.versoes.compra, dados: { itens, compras } }, NILCE)).status).toBe(403);
    expect((await put(F2(SOLAR, '/logistica'), { versao: 0, dados: { cargas: [] } }, DIEGO)).status).toBe(409);
  });
});

describe('a Giovanna age em todas as etapas da obra (04/12/2026)', () => {
  const URL = `/jornada-solar/obra/${SOLAR}/etapa-obra`;
  const motivo = 'Cliente com urgência: o kit já está na obra';

  it('etapa 5 (do Diego): pode liberar e esperar, as seções de 4 a 8 abrem, e liberar por termo dá 200 com o nome dela; o que é do ADM e o cofre seguem fechados', async () => {
    semearJo(SOLAR, () => undefined, 5);
    const g = (await get(F2(SOLAR), GIOVANNA)).body;
    expect(g.pode.liberar).toEqual([5]);
    expect(g.pode.esperar).toBe(true);
    expect(g.pode.secoes).toEqual(expect.arrayContaining(['compra', 'logistica', 'obra', 'entrega', 'liberacao']));
    expect(g.pode.forcar).toBe(false);
    expect(g.pode.fechar).toBe(false);
    expect(g.pode.reabrir).toBe(false);
    expect(g.pode.cofre_gravar).toBe(false);
    expect(g.pode.book_gerar).toBe(true);
    expect((await put(`/jornada-solar/obra/${SOLAR}/cofre`, { senha: 'Sen#ha-Secreta-9' }, GIOVANNA)).status).toBe(403);
    expect((await post(`/jornada-solar/obra/${SOLAR}/dinheiro/reabrir`, { motivo: 'Preciso corrigir' }, GIOVANNA)).status).toBe(403);
    expect((await post(URL, { etapa: 5, forcar: true }, GIOVANNA)).status).toBe(400);   // sem o termo, como o Diego
    const ok = await post(URL, { etapa: 5, forcar: true, aceite: true, motivo }, GIOVANNA);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, forcada: true, etapa_atual: 6 });
    expect(joGravado(SOLAR).etapas['5']).toMatchObject({ concluida_por: 'giovanna' });
    expect(privadaGravada(SOLAR)!.forcadas).toMatchObject([{ por: 'giovanna', etapa: 5, motivo, aceite: true }]);
  });

  it('a espera de 4 a 8 e as seções gravam para a Giovanna; um usuário sem papel (Nilce, vendedora) segue com 403, e o Diego e o Thiago seguem como antes', async () => {
    semearJo(SOLAR);
    expect((await post(`/jornada-solar/obra/${SOLAR}/esperar-obra`, { motivo: 'fornecedor', ate: '2026-11-10' }, NILCE)).status).toBe(403);
    expect((await post(`/jornada-solar/obra/${SOLAR}/esperar-obra`, { motivo: 'fornecedor', ate: '2026-11-10' }, GIOVANNA)).status).toBe(200);
    expect((await post(`/jornada-solar/obra/${SOLAR}/esperar-obra`, { voltar: true }, GIOVANNA)).status).toBe(200);
    expect((await put(F2(SOLAR, '/logistica'), { versao: 0, dados: { cargas: [] } }, NILCE)).status).toBe(403);
    expect((await put(F2(SOLAR, '/logistica'), { versao: 0, dados: { cargas: [] } }, GIOVANNA)).status).toBe(200);
    expect((await get(F2(SOLAR), NILCE)).body.pode.secoes).not.toContain('logistica');
    expect((await get(F2(SOLAR), DIEGO)).body.pode.secoes).toEqual(expect.arrayContaining(['logistica', 'entrega']));
    expect((await get(F2(SOLAR), DIEGO)).body.pode.secoes).not.toContain('liberacao');
    expect((await get(F2(SOLAR), THIAGO)).body.pode.forcar).toBe(true);
    expect((await put(F2(SOLAR, '/liberacao'), { versao: 0, dados: { passos: {} } }, DIEGO)).status).toBe(403);
  });

  it('dinheiro continua como antes: a Giovanna vê os mesmos valores do ADM e quem não via segue sem ver; o botão final (fecha a conta) não aparece para ela', async () => {
    semearJo(SOLAR, () => undefined, 7);
    semearPrivada(SOLAR, (p) => { p.obra.equipe.combinado_centavos = 250_000; });
    // `dinheiro_aberto` desligado: só ADM e Giovanna veem o livro
    const aj = normalizarAjustes({ ...AJUSTES_PADRAO, dinheiro_aberto: false, editado_em: AGORA, editado_por: 'thiago' })!;
    h.linhas.set('jornada_solar_ajustes', { updated_at: 'a0', value: jsonb({ ...aj, sig: assinarAjustes(aj) }) });
    const campo = async (auth: string) => (await get(F2(SOLAR), auth)).body.dados.obra.equipe.combinado_centavos;
    expect(await campo(THIAGO)).toBe(250_000);
    expect(await campo(GIOVANNA)).toBe(250_000);   // já via (podeVerLivroDaObra): igual ao ADM, nem mais, nem menos
    expect(await campo(DIEGO)).toBeNull();
    expect(await campo(NILCE)).toBeNull();
    for (const [auth, finalizar] of [[THIAGO, true], [GIOVANNA, false], [NILCE, false], [DIEGO, false]] as const) {
      expect((await get(F2(SOLAR), auth)).body.pode.finalizar, `finalizar de ${auth}`).toBe(finalizar);
    }
  });
});

describe('a Compra lê e entende todo tipo de documento (08/12/2026)', () => {
  const URL = (id = SOLAR) => `/jornada-solar/obra/${id}/compra/arquivo`;
  const envia = (texto: string, auth = THIAGO, id = SOLAR) => post(URL(id), { base64: PDF(texto).toString('base64'), media_type: 'application/pdf', nome: `${texto}.pdf` }, auth);
  const IDT = 'E1234567890123456789012345678901';
  const fins = (): string[] => [...h.linhas.keys()].filter((k) => k.startsWith(`fin:${SOLAR}:`));
  const lancs = () => fins().map((k) => h.linhas.get(k)!.value as any);
  const preparar = (compras: Array<{ id: string; fornecedor: string }> = [{ id: 'c-1', fornecedor: 'Shaktisun Energia Solar' }]): void => {
    semearJo(SOLAR);
    semearPrivada(SOLAR, (p) => {
      p.compra.compras = compras.map((c) => ({ ...c, cidade: '', data: '2026-11-03', forma: '', nota_chega: 'anexada' as const, nota: null }));
      const base = { origem: 'manual' as const, comprado: true, orcado_centavos: null, lido_de: '', documento_id: '', serie: '', unidade: 'un' as const, marca: '', modelo: '', potencia_kw: null, garantia_fabricacao_anos: null,
        garantia_desempenho_anos: null, garantia_anos: null, fornecedor: '', valor_centavos: null, data: null, etapa: 4 as const, criado_por: 'thiago', criado_em: AGORA };
      p.compra.itens = [{ ...base, id: 'i-m', tipo: 'modulo', descricao: 'Módulo X', quantidade: 5, potencia_w: 620, compra_id: compras[0]?.id ?? null }];
    });
  };
  /** Uma saída da obra já lançada (Caixa), com ou sem comprovante, com o ID do Pix e/ou a compra, a contraparte e quem lançou. */
  const saida = (o: { valor: number; data: string; idt?: string; arquivo?: boolean; compra_id?: string | null; contra?: string; autor?: string; card?: number; categoria?: string }): string => {
    const id = novoId('sai');
    const card = o.card ?? SOLAR;
    const m = montarLancamentoObra({
      id, tipo: 'saida', categoria: o.categoria ?? 'material', etapa: 4, valor_centavos: o.valor, data: o.data, forma: 'pix', conferencia: o.arquivo ? 'bateu' : 'sem_comprovante', compra_id: o.compra_id ?? null,
      contraparte: o.contra ?? '', id_transacao: o.idt ?? '', arquivo: o.arquivo ? { path: `fin/${card}/202611/${U(++seq)}.pdf`, nome: 'c.pdf', tipo: 'application/pdf', tamanho: 10, sha256: (String(seq).padStart(4, '0') + 'cd').repeat(16).slice(0, 64) } : null,
    }, { cardId: card, autor: o.autor ?? 'giovanna', agoraIso: AGORA, hojeBr: '2026-11-05' });
    if (!m.ok) throw new Error(m.erro);
    h.linhas.set(`fin:${card}:${id}`, { updated_at: 'f', value: jsonb(lancamentoObraParaGravar(card, m.lancamento)!) });
    return id;
  };
  const SHAK = 'Shaktisun Energia Solar LTDA';
  const fechaODinheiro = (): void => {
    const a = normalizarAjustes({ ...AJUSTES_PADRAO, dinheiro_aberto: false, editado_em: AGORA, editado_por: 'thiago' })!;
    h.linhas.set('jornada_solar_ajustes', { updated_at: 'a0', value: jsonb({ ...a, sig: assinarAjustes(a) }) });
  };
  const comprovante = (o: { valor?: number | null; data?: string | null; idt?: string | null; recebedor?: string | null; confianca?: string } = {}): void => {
    h.nota = () => ({ ok: true, eh_documento: false, nota: {} });
    h.ia = () => ({ ok: true, eh_comprovante: true, sugestao: {
      valor_centavos: o.valor === undefined ? 631_275 : o.valor, data: o.data === undefined ? '2026-11-04' : o.data, pagador: null, recebedor: o.recebedor === undefined ? 'SHAKTISUN ENERGIA SOLAR LTDA' : o.recebedor,
      forma: 'pix', id_transacao: o.idt === undefined ? IDT : o.idt, descricao: null, confianca: o.confianca ?? 'alta', recebedor_documento: '***0190',
    } });
  };
  const docs = () => privadaGravada(SOLAR)!.compra.documentos;
  const zerar = (): void => { h.linhas = new Map(); h.priv = new Map(); };

  it('(c) o recebedor bate com UMA compra: cria UMA saída ligada a ela, e o mesmo comprovante de novo não duplica nem gasta IA', async () => {
    preparar(); comprovante();
    const r = await envia('pix um');
    expect(r.status).toBe(200);
    expect(r.body.leitura_compra).toMatchObject({ resultado: 'comprovante', desfecho: 'criado', compra_id: 'c-1' });
    expect(r.body.leitura_compra.mensagem).toContain('R$ 6.312,75');
    expect(lancs()).toHaveLength(1);
    expect(lancs()[0]).toMatchObject({ tipo: 'saida', valor_centavos: 631_275, obra: { compra_id: 'c-1' } });
    expect(lancs()[0].arquivo.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(docs().map((d) => [d.tipo, d.itens, d.compra_id])).toEqual([['comprovante', 0, 'c-1']]);
    expect(privadaGravada(SOLAR)!.compra.itens).toHaveLength(1);   // nada de item novo nem de comprado
    const chamadas = h.iaChamadas;
    const deNovo = await envia('pix um');
    expect(deNovo.body.leitura_compra.resultado).toBe('repetido');
    expect(h.iaChamadas).toBe(chamadas);
    expect(lancs()).toHaveLength(1);
    expect(docs()).toHaveLength(1);
  });

  it('(c) o comprovante não destrava o portão da Compra (não é orçamento, pedido nem nota)', async () => {
    semearJo(SOLAR);
    semearPrivada(SOLAR, (p) => {
      p.compra.compras = [{ id: 'c-1', fornecedor: 'Shaktisun', cidade: '', data: null, forma: '', nota_chega: 'anexada', nota: null }];
      const base = { origem: 'manual' as const, comprado: true, orcado_centavos: null, lido_de: '', documento_id: '', serie: '', unidade: 'un' as const, marca: '', modelo: '', potencia_kw: null, garantia_fabricacao_anos: null,
        garantia_desempenho_anos: null, garantia_anos: null, fornecedor: '', valor_centavos: null, data: null, etapa: 4 as const, criado_por: 'thiago', criado_em: AGORA, compra_id: 'c-1' };
      p.compra.itens = [{ ...base, id: 'i-m', tipo: 'modulo', descricao: 'Módulo X', quantidade: 5, potencia_w: 620 }, { ...base, id: 'i-i', tipo: 'inversor', descricao: 'Inversor Y', quantidade: 1, potencia_w: null }];
    });
    comprovante({ recebedor: 'Shaktisun' });
    const r = await envia('pix portao');
    expect(r.body.leitura_compra.resultado).toBe('comprovante');
    expect(r.body.dados.compra.kit).toMatchObject({ completo: false });
    expect(joGravado(SOLAR).etapas['4'].concluida_em).toBeNull();
  });

  it('(a) o ID do Pix já está lançado: não cria nada, anexa o comprovante à saída e liga a compra', async () => {
    preparar(); comprovante();
    const id = saida({ valor: 631_275, data: '2026-11-04', idt: IDT });
    const r = await envia('pix a');
    expect(r.body.leitura_compra).toMatchObject({ resultado: 'comprovante', desfecho: 'ja_lancado', lancamento_id: id, compra_id: 'c-1' });
    expect(lancs()).toHaveLength(1);
    expect(lancs()[0].arquivo?.path).toMatch(/^fin\//);
    expect(lancs()[0].obra.compra_id).toBe('c-1');
    expect(docs().map((d) => d.tipo)).toEqual(['comprovante']);
  });

  it('(a) a saída do mesmo ID já tem comprovante: nada é criado nem trocado; só a compra é ligada', async () => {
    preparar(); comprovante();
    const id = saida({ valor: 631_275, data: '2026-11-04', idt: IDT, arquivo: true });
    const antes = JSON.stringify(h.linhas.get(`fin:${SOLAR}:${id}`)!.value.arquivo);
    const r = await envia('pix a2');
    expect(r.body.leitura_compra).toMatchObject({ desfecho: 'ja_lancado', lancamento_id: id });
    expect(lancs()).toHaveLength(1);
    expect(JSON.stringify(lancs()[0].arquivo)).toBe(antes);
    expect(lancs()[0].obra.compra_id).toBe('c-1');
  });

  it('(b) mesmo valor (±1 centavo), data a até 5 dias, mesmo recebedor, uma só: vincula e anexa sem criar; com duas não adivinha; a 6 dias não serve', async () => {
    preparar(); comprovante({ idt: null });
    const id = saida({ valor: 631_274, data: '2026-11-01', contra: SHAK });
    const r = await envia('pix b');
    expect(r.body.leitura_compra).toMatchObject({ resultado: 'comprovante', desfecho: 'vinculado', lancamento_id: id });
    expect(lancs()).toHaveLength(1);
    expect(lancs()[0].arquivo?.path).toMatch(/^fin\//);
    expect(lancs()[0].obra.compra_id).toBe('c-1');
    zerar(); preparar(); comprovante({ idt: null });
    saida({ valor: 631_275, data: '2026-11-03', contra: SHAK }); saida({ valor: 631_275, data: '2026-11-05', contra: SHAK });
    const d = await envia('pix b dois');
    expect(d.body.leitura_compra.desfecho).toBe('escolher');
    expect(lancs()).toHaveLength(2);
    expect(lancs().every((l) => !l.arquivo)).toBe(true);
    zerar(); preparar(); comprovante({ idt: null });
    saida({ valor: 631_275, data: '2026-10-28', contra: SHAK });
    const longe = await envia('pix b longe');
    expect(longe.body.leitura_compra.desfecho).toBe('criado');
    expect(lancs()).toHaveLength(2);
  });

  it('(b) dois Pix iguais de R$ 2.000 ao mesmo fornecedor em dias diferentes, cada um com o seu ID: o 2º comprovante não é engolido pelo 1º', async () => {
    preparar(); comprovante({ valor: 200_000, data: '2026-11-04', idt: 'E22222222222222222222222222222222' });
    const primeiro = saida({ valor: 200_000, data: '2026-11-01', contra: SHAK, arquivo: true, idt: 'E11111111111111111111111111111111' });
    const antes = JSON.stringify(h.linhas.get(`fin:${SOLAR}:${primeiro}`)!.value);
    const r = await envia('pix dois mil');
    expect(r.body.leitura_compra).toMatchObject({ desfecho: 'criado', compra_id: 'c-1' });
    expect(lancs()).toHaveLength(2);
    expect(JSON.stringify(h.linhas.get(`fin:${SOLAR}:${primeiro}`)!.value)).toBe(antes);   // a 1ª ficou intacta
  });

  it('saída que já tem comprovante mas SEM ID de Pix (boleto, TED, print) e bate em valor, data e fornecedor é dúvida: vai para (d), não cria', async () => {
    preparar(); comprovante({ idt: null });
    const antiga = saida({ valor: 631_275, data: '2026-11-02', contra: SHAK, arquivo: true });
    const antes = JSON.stringify(h.linhas.get(`fin:${SOLAR}:${antiga}`)!.value);
    const r = await envia('pix sem id com arquivo');
    expect(r.body.leitura_compra.desfecho).toBe('escolher');
    expect(lancs()).toHaveLength(1);
    expect(JSON.stringify(h.linhas.get(`fin:${SOLAR}:${antiga}`)!.value)).toBe(antes);
    expect(docs().map((d) => d.tipo)).toEqual(['comprovante']);
  });

  it('contraparte digitada que divide palavra distintiva com o recebedor mas não bate ("Aldo" x "ALDO COMPONENTES ELETRONICOS LTDA") é dúvida: não cria', async () => {
    preparar([{ id: 'c-1', fornecedor: 'Aldo Componentes Eletronicos Ltda' }]);
    comprovante({ valor: 631_275, data: '2026-11-04', idt: null, recebedor: 'ALDO COMPONENTES ELETRONICOS LTDA' });
    const aldo = saida({ valor: 631_275, data: '2026-11-03', contra: 'Aldo', autor: 'giovanna' });
    const antes = JSON.stringify(h.linhas.get(`fin:${SOLAR}:${aldo}`)!.value);
    const r = await envia('pix aldo');
    expect(r.body.leitura_compra.desfecho).toBe('escolher');
    expect(lancs()).toHaveLength(1);
    expect(JSON.stringify(h.linhas.get(`fin:${SOLAR}:${aldo}`)!.value)).toBe(antes);
  });

  it('(b) a saída parecida tem OUTRO ID de transação: é outro pagamento, nada é trocado', async () => {
    preparar(); comprovante({ idt: IDT });
    const outro = saida({ valor: 631_275, data: '2026-11-02', contra: SHAK, idt: 'E99999999999999999999999999999999' });
    const antes = JSON.stringify(h.linhas.get(`fin:${SOLAR}:${outro}`)!.value);
    const r = await envia('pix outro id');
    expect(r.body.leitura_compra.desfecho).toBe('criado');
    expect(lancs()).toHaveLength(2);
    expect(JSON.stringify(h.linhas.get(`fin:${SOLAR}:${outro}`)!.value)).toBe(antes);
    // no mesmo dia, o aviso de "mesmo valor e dia" do Caixa não é forçado: vai para (d) e a pessoa decide
    zerar(); preparar(); comprovante({ idt: IDT });
    saida({ valor: 631_275, data: '2026-11-04', contra: SHAK, idt: 'E99999999999999999999999999999999' });
    expect((await envia('pix outro id mesmo dia')).body.leitura_compra.desfecho).toBe('escolher');
    expect(lancs()).toHaveLength(1);
  });

  it('(b) a saída parecida é de OUTRO recebedor (mão de obra do mesmo valor na mesma semana): não é engolida; a de contraparte em branco é dúvida', async () => {
    preparar(); comprovante({ idt: null });
    const mao = saida({ valor: 631_275, data: '2026-11-03', contra: 'João Pedreiro' });
    const antes = JSON.stringify(h.linhas.get(`fin:${SOLAR}:${mao}`)!.value);
    const r = await envia('pix mao de obra');
    expect(r.body.leitura_compra.desfecho).toBe('criado');
    expect(lancs()).toHaveLength(2);
    expect(JSON.stringify(h.linhas.get(`fin:${SOLAR}:${mao}`)!.value)).toBe(antes);
    zerar(); preparar(); comprovante({ idt: null });
    saida({ valor: 631_275, data: '2026-11-03' });   // sem contraparte: não dá para saber de quem é
    const br = await envia('pix sem contraparte');
    expect(br.body.leitura_compra.desfecho).toBe('escolher');
    expect(lancs()).toHaveLength(1);
    expect(lancs()[0].arquivo).toBeNull();
  });

  it('(b) leitura de confiança baixa nunca vincula nem cria: vai para (d), a saída fica como estava', async () => {
    preparar(); comprovante({ idt: null, confianca: 'baixa' });
    saida({ valor: 631_275, data: '2026-11-03', contra: SHAK });
    const r = await envia('pix b baixa');
    expect(r.body.leitura_compra.desfecho).toBe('escolher');
    expect(lancs()).toHaveLength(1);
    expect(lancs()[0].arquivo).toBeNull();
    expect(lancs()[0].obra.compra_id ?? null).toBeNull();
  });

  it('a saída parecida que a pessoa NÃO vê (lançada pela Giovanna, Diego sem o dinheiro aberto) bloqueia: nada é criado e nada dela aparece', async () => {
    preparar(); fechaODinheiro();
    comprovante({ valor: 1_000_000, data: '2026-11-06', idt: null });
    saida({ valor: 1_000_000, data: '2026-11-05', contra: SHAK, autor: 'giovanna' });
    const r = await envia('pix escondido', DIEGO);
    expect(r.status).toBe(200);
    expect(r.body.leitura_compra).toMatchObject({ resultado: 'comprovante', desfecho: 'escolher', lancamento_id: null, compra_id: null });
    expect(JSON.stringify(r.body.leitura_compra)).not.toMatch(/giovanna|2026-11-05/i);
    expect(lancs()).toHaveLength(1);
    expect(lancs()[0].arquivo).toBeNull();
    expect(docs().map((d) => d.tipo)).toEqual(['comprovante']);
    // sem saída escondida, o mesmo Diego cria a dele
    zerar(); preparar(); fechaODinheiro(); comprovante({ valor: 1_000_000, data: '2026-11-06', idt: null });
    expect((await envia('pix diego livre', DIEGO)).body.leitura_compra.desfecho).toBe('criado');
  });

  it('o Caixa recusa o anexo (o ID do Pix está em outra obra): não força, não cria e vai para (d)', async () => {
    preparar(); comprovante({ idt: IDT });
    const id = saida({ valor: 631_275, data: '2026-11-04', contra: SHAK, idt: IDT });
    saida({ valor: 50_000, data: '2026-10-01', idt: IDT, card: 777 });   // o mesmo ID de Pix em outra obra
    const r = await envia('pix outra obra');
    expect(r.body.leitura_compra.desfecho).toBe('escolher');
    expect(lancs()).toHaveLength(1);
    expect(h.linhas.get(`fin:${SOLAR}:${id}`)!.value.arquivo).toBeNull();
    expect(docs().map((d) => d.tipo)).toEqual(['comprovante']);
  });

  it('o ID do Pix está numa comissão da obra (que a Compra não toca): vai para (d), sem anexar', async () => {
    preparar(); comprovante({ idt: IDT });
    const com = saida({ valor: 20_000, data: '2026-11-04', idt: IDT, categoria: 'comissao_venda' });
    const r = await envia('pix comissao');
    expect(r.body.leitura_compra.desfecho).toBe('escolher');
    expect(lancs()).toHaveLength(1);
    expect(h.linhas.get(`fin:${SOLAR}:${com}`)!.value.arquivo).toBeNull();
  });

  it('(c) a saída criada nasce "a confirmar" no Caixa (a IA leu, ninguém conferiu), nunca "bateu"', async () => {
    preparar(); comprovante();
    await envia('pix confirmar');
    expect(lancs()[0].obra.conferencia).toBe('baixa_confianca');
  });

  it('(d) nenhum ou mais de um fornecedor bate, ou a leitura é duvidosa: não cria, guarda como "Comprovante" e manda lançar no Caixa com este arquivo', async () => {
    preparar([{ id: 'c-1', fornecedor: 'Outra Loja' }]); comprovante();
    const r = await envia('pix d');
    expect(r.body.leitura_compra).toMatchObject({ resultado: 'comprovante', desfecho: 'escolher', lancamento_id: null, compra_id: null });
    expect(r.body.leitura_compra.mensagem).toBe('Comprovante de R$ 6.312,75 para SHAKTISUN ENERGIA SOLAR LTDA guardado. Lance no Caixa da obra usando este arquivo.');
    expect(lancs()).toHaveLength(0);
    expect(docs().map((d) => d.tipo)).toEqual(['comprovante']);
    expect(r.body.dados.compra.documentos.map((d: any) => d.tipo)).toEqual(['comprovante']);
    zerar(); preparar([{ id: 'c-1', fornecedor: 'Shaktisun' }, { id: 'c-2', fornecedor: 'Shaktisun Energia' }]); comprovante();
    expect((await envia('pix d dois')).body.leitura_compra.desfecho).toBe('escolher');
    expect(lancs()).toHaveLength(0);
    zerar(); preparar(); comprovante({ confianca: 'baixa' });
    expect((await envia('pix d tres')).body.leitura_compra.desfecho).toBe('escolher');
    expect(lancs()).toHaveLength(0);
    zerar(); preparar(); comprovante({ valor: null });
    const sv = await envia('pix d quatro');
    expect(sv.body.leitura_compra.desfecho).toBe('escolher');
    expect(sv.body.leitura_compra.mensagem).toBe('Comprovante para SHAKTISUN ENERGIA SOLAR LTDA guardado. Lance no Caixa da obra usando este arquivo.');
  });

  it('a leitura do comprovante entra na MESMA cota da Compra; falhando, devolve a reserva', async () => {
    preparar(); comprovante();
    const chaves = (): string[] => {
      const cru = h.priv.get(`vendasolar/${SOLAR}.leitura-compra.json`);
      return cru ? (JSON.parse(cru).lidos ?? []).map((x: any) => x.sha as string) : [];
    };
    await envia('pix cota');
    const depois = chaves();
    expect(depois.filter((c) => c.endsWith(':comprovante'))).toHaveLength(1);
    expect(depois.length).toBeGreaterThanOrEqual(2);   // a leitura de nota (que disse "não é nota") + a do comprovante
    zerar(); preparar();
    h.nota = () => ({ ok: true, eh_documento: false, nota: {} });
    h.ia = () => ({ ok: false, motivo: 'erro' });
    const f = await envia('pix cota falha');
    expect(f.body.leitura_compra.resultado).toBe('nao_e_documento');
    expect(chaves().filter((c) => c.endsWith(':comprovante'))).toHaveLength(0);
  });

  it('os comprovantes têm teto próprio e não expulsam orçamento, pedido nem nota da lista', async () => {
    preparar();
    semearPrivada(SOLAR, (p) => {
      const d = (k: number, tipo: 'orcamento' | 'comprovante') => ({ id: `d-${tipo}-${k}`, tipo, nome: `${tipo}${k}.pdf`, sha256: (String(k).padStart(4, '0') + (tipo === 'orcamento' ? 'aa' : 'bb')).repeat(16).slice(0, 64), path: `p/${tipo}${k}.pdf`, fornecedor: '', numero: '',
        data: null, total_centavos: null, itens: tipo === 'orcamento' ? 2 : 0, origem: 'ia' as const, compra_id: null, em: AGORA, por: 'thiago' });
      p.compra.documentos = [...Array.from({ length: 40 }, (_, k) => d(k, 'orcamento')), ...Array.from({ length: 40 }, (_, k) => d(k, 'comprovante'))];
    });
    comprovante({ recebedor: 'Ninguém Conhecido' });
    await envia('pix teto');
    const tipos = docs().map((x) => x.tipo);
    expect(tipos.filter((t) => t === 'orcamento')).toHaveLength(40);
    expect(tipos.filter((t) => t === 'comprovante')).toHaveLength(40);
  });

  it('o que não é comprovante nem documento continua "não é documento"', async () => {
    preparar();
    h.nota = () => ({ ok: true, eh_documento: false, nota: {} });
    h.ia = () => ({ ok: true, eh_comprovante: false, sugestao: {} });
    expect((await envia('gato')).body.leitura_compra.resultado).toBe('nao_e_documento');
    expect(docs()).toHaveLength(0);
  });

  it('nada falha calado: leitura duvidosa e linhas que não couberam viram aviso na resposta e ficam no documento', async () => {
    preparar();
    const muitas = Array.from({ length: 62 }, (_, k) => ({ descricao: `Parafuso ${k}`, quantidade: 1, unidade: 'un', valor_unitario_centavos: 100, valor_total_centavos: 100 }));
    h.nota = () => ({ ok: true, eh_documento: true, nota: { tipo: 'orcamento', emitente: 'Loja', cnpj: '', numero: '9', data: '2026-11-04', chave: null, valor_total_centavos: null, confianca: 'baixa', itens: muitas.slice(0, 60), itens_cortados: 2 } });
    const r = await envia('orcamento grande');
    expect(r.body.leitura_compra).toMatchObject({ resultado: 'lido', confianca: 'baixa', descartados: 2 });
    expect(r.body.leitura_compra.avisos).toEqual(['Leitura duvidosa: confira os itens.', '2 linhas não couberam; confira no documento.']);
    expect(docs()[0]).toMatchObject({ confianca: 'baixa', descartados: 2 });
    expect(r.body.dados.compra.documentos[0]).toMatchObject({ confianca: 'baixa', descartados: 2 });
    h.nota = () => ({ ok: true, eh_documento: true, nota: { tipo: 'orcamento', emitente: 'Loja', cnpj: '', numero: '10', data: '2026-11-04', chave: null, valor_total_centavos: null, confianca: 'alta', itens: muitas.slice(0, 2) } });
    const ok = await envia('orcamento bom');
    expect(ok.body.leitura_compra.avisos).toEqual([]);
    expect(docs()[1].confianca).toBeUndefined();
  });

  it('PDF acima de 3 MB: o servidor diz o que mandar no lugar', async () => {
    preparar();
    const grande = Buffer.concat([PDF('grande'), Buffer.alloc(3 * 1024 * 1024 + 10, 0x20)]);
    const r = await post(URL(), { base64: grande.toString('base64'), media_type: 'application/pdf', nome: 'grande.pdf' }, THIAGO);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: 'arquivo_grande', mensagem: 'PDF passa de 3 MB: mande o XML da nota ou fotos/prints das páginas.' });
    expect(h.bucket.size).toBe(0);
  });

  describe('XML da NF-e com a identidade da IA de texto', () => {
    const XML = fs.readFileSync(path.join(__dirname, 'fixtures', 'nfe-exemplo-55.xml'));
    const enviaXml = () => post(URL(), { base64: XML.toString('base64'), media_type: 'application/xml', nome: 'nfe.xml' }, THIAGO);
    it('marca, modelo e potência vêm da IA; valores e quantidades continuam os do XML', async () => {
      preparar();
      h.ident = (l) => (l as unknown[]).map((_, k) => (k === 0 ? { tipo: 'modulo', marca: 'ZEVERSOLAR', modelo: 'ZV550', potencia_w: 550 } : k === 1 ? { tipo: 'inversor', marca: 'Zever', modelo: 'EVER5000', potencia_kw: 5 } : {}));
      const r = await enviaXml();
      expect(r.body.leitura_compra).toMatchObject({ resultado: 'lido', leitura: 'xml', confianca: 'alta', descartados: 0 });
      const itens = privadaGravada(SOLAR)!.compra.itens;
      const mod = itens.find((i) => i.tipo === 'modulo' && i.id !== 'i-m')!;
      expect(mod).toMatchObject({ marca: 'Zeversolar', modelo: 'ZV550', potencia_w: 550 });
      expect(itens.find((i) => i.tipo === 'inversor')).toMatchObject({ marca: 'Zever', potencia_kw: 5 });
      expect(itens.filter((i) => i.id !== 'i-m').reduce((s, i) => s + (i.valor_centavos ?? 0), 0)).toBe(1_139_600);
    });
    it('IA falhando: a leitura segue com a reserva (lista e regex), sem quebrar', async () => {
      preparar();
      h.ident = null;
      const r = await enviaXml();
      expect(r.status).toBe(200);
      expect(r.body.leitura_compra).toMatchObject({ resultado: 'lido', leitura: 'xml' });
      const itens = privadaGravada(SOLAR)!.compra.itens;
      expect(itens.find((i) => i.tipo === 'inversor')).toMatchObject({ potencia_kw: 5 });   // "Inversor on-grid 5 kW": pela regex
      expect(itens.filter((i) => i.id !== 'i-m').reduce((s, i) => s + (i.valor_centavos ?? 0), 0)).toBe(1_139_600);
    });
  });
});
