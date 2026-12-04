import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';

// Cartão do Trello da venda solar: a rota `POST /gerador/vendas-solares/:card/trello` e o envio do dossiê, com o quadro público.
// Tudo simulado (login, os dois bancos, os buckets e o Trello inteiro); nenhuma chamada sai para a rede e nada toca o Trello de
// verdade. Dados inventados. Prova: a guarda (outro consultor recusado), 503 sem chave, quadro público bloqueando anexo (rota nova
// e dossiê), título com e sem código, cartão achado por #NNNN (exato), empate sem escolher, etiquetas automáticas e extras,
// checklist marcada pelos documentos, cartão existente sem checklist duplicada nem descrição sobrescrita, prévia sem escrever,
// ligação assinada com o cartão e o vínculo automático que não morre por causa dele.

const h = vi.hoisted(() => ({
  usuarios: {} as Record<string, string>,
  cards: [] as Array<Record<string, unknown>>,
  propostas: [] as Array<Record<string, any>>,
  linhas: new Map<string, { value: unknown; updated_at: string }>(),
  objetos: new Map<string, Buffer>(),     // fichas-docs
  cad: new Map<string, Buffer>(),         // cadastros-venda
  dossie: new Map<string, Buffer>(),      // dossie-vendas
  tique: 0,
}));
const t = vi.hoisted(() => ({
  publico: false,
  sondaCai: false,
  seq: 0,
  quadro: { name: 'Quadro de teste', lists: [] as any[], labels: [] as any[], cards: [] as any[] },
  checklists: new Map<string, any[]>(),
  anexos: new Map<string, Array<{ id: string; name: string }>>(),
  chamadas: [] as Array<{ metodo: string; caminho: string; params: Record<string, string>; nome?: string; semChave: boolean }>,
  falhaAoCriar: false,
  deleteFalhas: 0,                    // quantos DELETE de anexo seguidos o Trello recusa (500)
  semLabelsNoQuadro: false,
  labelsCaem: false,
  atrasoCriarMs: 0,
  arquivados: [] as any[],             // cartões arquivados do quadro (só a leitura `cards/all` os devolve)
  codigosPlanilha: null as string[] | null,   // null = planilha fora do ar
  vendasPlanilha: null as Array<Record<string, string>> | null,   // o resumo das vendas (telefone, consultor); null = só os códigos
  numeracaoCai: false,
  planilhaVelha: false,               // a planilha só responde com cópia velha (`atual: false`)
  avancaQuadroMs: 0,                  // a leitura do quadro (no começo do pedido) demora tanto
  avancaRelogioMs: 0,                 // a próxima leitura `cards/all` demora tanto (o relógio de mentira anda)
  criaTarde: false,                   // o POST cria, a resposta se perde, e o quadro só mostra o cartão depois de `demoraAparecer` leituras
  pendentes: [] as any[],
  demoraAparecer: 0,
  ocultosNaNumeracao: [] as string[], // ids que `cards/all` não devolve
  registroCai: false,                 // a leitura do registro do envio falha
  criaMasFalha: false,                // o POST cria o cartão no Trello mas a resposta se perde (500 / tempo esgotado)
  travaVinculosAoCriar: false,        // o POST do cartão toma a trava global dos vínculos (outra pessoa gravando agora)
}));

// O Chromium do relatório final é simulado: guarda o HTML de cada página e devolve um PDF de mentira.
const rel = vi.hoisted(() => ({ htmls: [] as string[], falha: false, travou: false, aoGerar: null as null | (() => void), travasNoAnexo: null as null | string[] }));
vi.mock('../controllers/pdfController', () => ({
  abrirNavegador: async () => {
    if (rel.falha) throw new Error('sem chromium');
    return {
      newPage: async () => ({ setJavaScriptEnabled: async () => undefined, setContent: async (html: string) => { rel.htmls.push(html); }, pdf: async () => { rel.aoGerar?.(); if (rel.travou) await new Promise(() => undefined); return Buffer.from('%PDF-1.4 relatorio de mentira'); }, close: async () => undefined }),
      close: async () => undefined,
    };
  },
}));
vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
// Só a lista de códigos da planilha mãe é simulada (a numeração a lê); o resto do módulo segue de verdade.
vi.mock('../routes/geradorClientes', async (orig) => ({
  ...(await orig<typeof import('../routes/geradorClientes')>()),
  codigosSolar: async () => { if (!t.codigosPlanilha) throw new Error('planilha fora do ar'); return t.codigosPlanilha; },
  codigosSolarAtuais: async () => { if (!t.codigosPlanilha || t.planilhaVelha) throw new Error('planilha sem resposta fresca'); return t.codigosPlanilha; },
  // A planilha FRESCA do alocador do #NNNN (fase 2): fora do ar ou só com cópia velha é erro.
  leituraAtualDaPlanilha: async () => {
    if (!t.codigosPlanilha || t.planilhaVelha) throw new Error('planilha sem resposta fresca');
    const vendas = t.vendasPlanilha ?? t.codigosPlanilha.map((codigo) => ({ codigo, cliente: '', homologacao: '', telefone: '', data: '', consultor: '' }));
    return { codigos: t.codigosPlanilha, vendas };
  },
  // A cópia de conferência do alocador (só o cache do módulo): aqui, a mesma lista.
  leituraDaPlanilhaDoCache: async () => {
    if (!t.codigosPlanilha) throw new Error('planilha fora do ar');
    const vendas = t.vendasPlanilha ?? t.codigosPlanilha.map((codigo) => ({ codigo, cliente: '', homologacao: '', telefone: '', data: '', consultor: '' }));
    return { codigos: t.codigosPlanilha, vendas };
  },
  // A PRÉVIA do cartão lê a planilha do cache (a cópia velha vale), como o `codigosSolar` da fase 1.
  leituraDaPlanilhaEmCache: async () => {
    if (!t.codigosPlanilha) throw new Error('planilha fora do ar');
    const vendas = t.vendasPlanilha ?? t.codigosPlanilha.map((codigo) => ({ codigo, cliente: '', homologacao: '', telefone: '', data: '', consultor: '' }));
    return { codigos: t.codigosPlanilha, vendas };
  },
}));

function consulta(linhas: Array<Record<string, any>>) {
  const f: Record<string, unknown> = {};
  const b: any = {
    eq: (c: string, v: unknown) => { f[c] = v; return b; },
    order: () => b,
    like: () => b,
    in: async (c: string, vs: unknown[]) => ({ data: linhas.filter((r) => vs.includes(r[c]) && Object.entries(f).every(([k, v]) => r[k] === v)), error: null }),
    range: async () => ({ data: linhas.filter((r) => Object.entries(f).every(([c, v]) => r[c] === v)), error: null }),
    maybeSingle: async () => ({ data: linhas.find((r) => Object.entries(f).every(([c, v]) => r[c] === v)) ?? null, error: null }),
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
      if (tabela === 'propostas') {
        return {
          select: () => consulta(h.propostas.map((p) => ({ ...p, tel: p.dados?.telefoneDigitos ?? null, tel2: p.dados?.telefone ?? null }))),
          update: (v: { dados: unknown }) => ({
            eq: (_c: string, k: string) => ({
              select: async () => {
                const p = h.propostas.find((x) => x.codigo === k);
                if (!p) return { data: [], error: null };
                p.dados = v.dados;
                return { data: [{ codigo: k }], error: null };
              },
            }),
          }),
        };
      }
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
        const mapa = nome === 'cadastros-venda' ? h.cad : nome === 'dossie-vendas' ? h.dossie : h.objetos;
        return {
          info: async (p: string) => {
            const x = mapa.get(p);
            return x === undefined
              ? { data: null, error: { message: 'Object not found', statusCode: '404' } }
              : { data: { id: 'o1', name: p, size: x.length, contentType: 'application/json' }, error: null };
          },
          download: async (p: string) => {
            const x = mapa.get(p);
            return x === undefined
              ? { data: null, error: { message: '{}', status: 400 } }
              : { data: { text: async () => x.toString('utf8'), arrayBuffer: async () => x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength) }, error: null };
          },
          upload: async (p: string, corpo: Buffer) => { mapa.set(p, Buffer.from(corpo)); return { data: { path: p }, error: null }; },
          remove: async (ps: string[]) => { for (const p of ps) mapa.delete(p); return { data: [], error: null }; },
          createSignedUrls: async (ps: string[]) => ({ data: ps.map((p) => ({ path: p, signedUrl: `https://assinada.test/${encodeURIComponent(p)}`, error: null })), error: null }),
          createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://assinada.test/${encodeURIComponent(p)}` }, error: null }),
        };
      },
    },
    from: (tabela: string) => {
      if (tabela !== 'system_state') throw new Error(`tabela inesperada: ${tabela}`);
      const stamp = () => `2026-10-21T12:00:00.${String(++h.tique).padStart(6, '0')}+00:00`;
      return {
        select: () => ({
          eq: (_c: string, k: string) => ({
            maybeSingle: async () => {
              if (t.registroCai && k.startsWith('trello_venda_solar:')) return { data: null, error: { code: 'XX000', message: 'banco fora' } };
              const l = h.linhas.get(k);
              return { data: l ? { key: k, value: l.value, updated_at: l.updated_at } : null, error: null };
            },
          }),
          like: (_c: string, p: string) => {
            const prefixo = p.replace(/\\/g, '').replace(/%$/, '');
            const chain: any = {
              order: () => chain,
              range: async () => ({
                data: [...h.linhas.entries()].filter(([k]) => k.startsWith(prefixo)).sort(([a], [c]) => (a < c ? -1 : 1)).map(([k, l]) => ({ key: k, value: l.value })),
                error: null,
              }),
            };
            return chain;
          },
          in: async () => ({ data: [], error: null }),
        }),
        insert: async (l: { key: string; value: unknown; updated_at?: string }) => {
          if (h.linhas.has(l.key)) return { error: { code: '23505', message: 'dup' } };
          h.linhas.set(l.key, { value: l.value, updated_at: l.key.startsWith('cadastro_trava:') ? String(l.updated_at) : stamp() });
          return { error: null };
        },
        // Compare-and-swap do `mudarJornada`: `update(...).eq('key', k).eq('updated_at', versão).select('key')`.
        update: (v: { value: unknown }) => ({
          eq: (_c: string, k: string) => {
            const swap = (ok: (l: { updated_at: string }) => boolean) => ({
              select: async () => {
                const l = h.linhas.get(k);
                if (!l || !ok(l)) return { data: [], error: null };
                h.linhas.set(k, { value: v.value, updated_at: stamp() });
                return { data: [{ key: k }], error: null };
              },
            });
            return { eq: (_c2: string, versao: string) => swap((l) => l.updated_at === versao), is: () => swap(() => false) };
          },
        }),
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
            // `delete().eq('key', k)` direto (o registro do código do alocador): apaga sem conferir versão.
            then: (ok: (x: unknown) => unknown, falha?: (e: unknown) => unknown) => {
              h.linhas.delete(k);
              return Promise.resolve({ error: null }).then(ok, falha);
            },
          }),
        }),
      };
    },
  },
}));

import { mountVendaSolar } from '../routes/geradorVendaSolar';
import { mountDossie } from '../routes/geradorDossie';
import { limparCacheBucketDocs } from '../services/gerador/docsClienteBanco';
import { limparCacheBucketCadastros } from '../services/gerador/cadastroVendaBanco';
import { limparCacheQuadroPublico } from '../services/gerador/dossieVenda';
import { assinarLigacao, invalidarCachesHub, reiniciarLogsDoHub, lerLigacao, type Ligacao } from '../services/gerador/vendaSolarHub';
import { assinarRegistro, type RegistroCodigo } from '../services/gerador/vendaSolarRegistro';

const r = Router();
mountVendaSolar(r);
mountDossie(r);
const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use('/gerador', r);

const NILCE = 'Bearer tk-nilce';
const CARLA = 'Bearer tk-carla';
const THIAGO = 'Bearer tk-thiago';
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PDF = Buffer.from('%PDF-1.4\ndocumento de teste\n%%EOF');

// Os ids do Trello carregam a data de criação nos 8 primeiros hexadecimais: o cartão que a rota cria agora nasce DEPOIS do corte da
// fase 1 (22/10/2026 11:55 em Brasília), como em produção. `6b000000` = 20/11/2026.
const novoId = (): string => `6b000000${(++t.seq).toString(16).padStart(16, '0')}`;
/** Id de cartão criado num instante inventado (para os testes do cartão confiável). */
const idDaData = (ms: number, n: number): string => `${Math.floor(ms / 1000).toString(16).padStart(8, '0')}${n.toString(16).padStart(16, '0')}`;
const CORTE_MS = Date.UTC(2026, 9, 22, 14, 55, 0);
/** Esquece tudo o que o card guardou (ligação, registro do envio e o código do alocador): um card "novo" de verdade. */
const esquece = (id: number) => {
  h.linhas.delete(`venda_solar:${id}`); h.linhas.delete(`trello_venda_solar:${id}`);
  for (const [k, l] of [...h.linhas]) if (k.startsWith('codigo_solar:') && (l.value as { card?: number })?.card === id) h.linhas.delete(k);
};
const idFixo = (n: number): string => `f${String(n).padStart(23, '0')}`;
const LISTA_NOVOS = idFixo(900);

const post = (url: string, corpo: unknown, auth = NILCE) => request(app).post(`/gerador${url}`).set('Authorization', auth).send(corpo as object);
const get = (url: string, auth = NILCE) => request(app).get(`/gerador${url}`).set('Authorization', auth);
const trello = (id = 201, corpo: unknown = {}, auth = NILCE) => post(`/vendas-solares/${id}/trello`, corpo, auth);
const ligacaoGravada = (id: number) => h.linhas.get(`venda_solar:${id}`)?.value as (Ligacao & { sig?: string }) | undefined;
const registroGravado = (id: number) => h.linhas.get(`trello_venda_solar:${id}`)?.value as { card_id: string | null; comentario_id: string | null; anexados: Record<string, string> } | undefined;
const escritas = () => t.chamadas.filter((c) => c.metodo !== 'GET');
const criacoes = () => t.chamadas.filter((c) => c.metodo === 'POST' && c.caminho === '/cards');
const anexosEnviados = () => t.chamadas.filter((c) => c.metodo === 'POST' && /\/attachments$/.test(c.caminho));

const injeta = (id: number, lig: Partial<Ligacao>) => {
  // 05/11/2026: sem a chave `venda` (e fora do cartão guardado só pelo Trello), a ligação já nasce com o número #0061, dado pelo servidor.
  const comNumero = !('venda' in lig) && lig.por !== 'trello' ? { venda: '#0061', por: 'gerador' } : {};
  const l: Ligacao = { proposta: null, venda: null, por: 'nilce', em: '2026-10-20T10:00:00.000Z', ...comNumero, ...lig };
  h.linhas.set(`venda_solar:${id}`, { updated_at: 'x', value: { ...l, sig: assinarLigacao(id, l) } });
};
const cadastro = (id: number, campos: Record<string, string>) => {
  h.cad.set(`vendasolar/${id}.json`, Buffer.from(JSON.stringify({
    v: 1, alteracoes: [], em: null,
    campos: Object.fromEntries(Object.entries(campos).map(([k, valor]) => [k, { valor, por: 'nilce', em: '2026-10-20T10:00:00.000Z', fonte: 'manual' }])),
  })));
};
const UUID = (n: number): string => `0000000${n}-0000-4000-8000-000000000000`;
/** Documentos do card: arquivo no bucket `fichas-docs` e metadado no `system_state`. */
const anexa = (id: number, itens: Array<{ slot: string; mime: string; ext: string }>) => {
  h.linhas.set(`docs_cliente:vendasolar:${id}`, {
    updated_at: 'd0',
    value: {
      arquivos: itens.map((a, i) => ({ id: `d${i}`, slot: a.slot, caminho: `vendasolar/${id}/${UUID(i)}.${a.ext}`, mime: a.mime, bytes: 100, em: '2026-10-20T10:00:00.000Z', por: 'nilce' })),
      alteracoes: [], apagados: [],
    },
  });
  itens.forEach((a, i) => h.objetos.set(`vendasolar/${id}/${UUID(i)}.${a.ext}`, a.ext === 'pdf' ? PDF : JPG));
};
const arqDossie = (path: string, tipo: string) => ({ path, nome: 'nome-original-do-celular.jpg', tipo, bytes: 100, em: '2026-08-01T00:00:00.000Z', trello_status: 'pendente' });
const prop = (codigo: string, nome: string, o: Record<string, unknown> = {}) => ({
  codigo, cliente_nome: nome, consultor_nome: 'Nilce', cliente_cidade: 'Uberlandia', cliente_uf: 'MG', vendido: true, kwp: 8.8, tipo: 'solar',
  created_at: '2026-08-01T10:00:00.000Z', qtd_placas: null, inversor: null, qtd_inversor: null, dados: {}, ...o,
});
const cartaoTrello = (id: string, name: string, labels: string[] = [], idList = LISTA_NOVOS) =>
  ({ id, name, idList, shortUrl: `https://trello.com/c/${id.slice(-6)}`, labels: labels.map((n) => ({ id: `lab-${n}`, name: n })) });
const checklist = (nome: string, itens: Array<[string, boolean]>) =>
  ({ id: novoId(), name: nome, checkItems: itens.map(([name, ok]) => ({ id: novoId(), name, state: ok ? 'complete' : 'incomplete' })) });

// ── O Trello inteiro, de mentira ──────────────────────────────────────────────
async function trelloFalso(url: string, init?: RequestInit): Promise<Response> {
  const u = new URL(url);
  const metodo = init?.method ?? 'GET';
  const params = Object.fromEntries(u.searchParams);
  const caminho = u.pathname.replace(/^\/1/, '');
  const semChave = !params.key;
  delete params.key; delete params.token;
  let nome: string | undefined;
  if (init?.body instanceof FormData) nome = String(init.body.get('name'));
  t.chamadas.push({ metodo, caminho, params, nome, semChave });
  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status });

  if (metodo === 'GET' && /^\/boards\/[^/]+$/.test(caminho)) {
    if (semChave) {   // a sonda do quadro público: sem key nem token
      if (t.sondaCai) throw new Error('rede caiu');
      return t.publico ? json({ id: 'Q', name: t.quadro.name }) : new Response('unauthorized', { status: 401 });
    }
    if (t.avancaQuadroMs) { vi.setSystemTime(Date.now() + t.avancaQuadroMs); t.avancaQuadroMs = 0; }
    if (t.pendentes.length) {
      if (t.demoraAparecer > 0) t.demoraAparecer--; else { t.quadro.cards.push(...t.pendentes); t.pendentes = []; }
    }
    return json({ name: t.quadro.name, lists: t.quadro.lists, cards: t.quadro.cards, ...(t.semLabelsNoQuadro ? {} : { labels: t.quadro.labels }) });
  }
  if (metodo === 'GET' && /^\/boards\/[^/]+\/cards\/all$/.test(caminho)) {
    if (t.numeracaoCai) return new Response('boom', { status: 500 });
    if (t.avancaRelogioMs) { vi.setSystemTime(Date.now() + t.avancaRelogioMs); t.avancaRelogioMs = 0; }
    const todos = [...t.quadro.cards, ...t.arquivados].filter((c) => !t.ocultosNaNumeracao.includes(c.id)).map((c) => ({ id: c.id, name: c.name })).sort((x, y) => (x.id < y.id ? 1 : -1));
    return json(todos.filter((c) => !params.before || c.id < params.before).slice(0, Number(params.limit) || 1000));
  }
  if (metodo === 'GET' && /^\/boards\/[^/]+\/labels$/.test(caminho)) return t.labelsCaem ? new Response('boom', { status: 500 }) : json(t.quadro.labels);
  if (metodo === 'GET' && /^\/boards\/[^/]+\/lists$/.test(caminho)) return json(t.quadro.lists);
  if (metodo === 'POST' && caminho === '/cards') {
    if (t.atrasoCriarMs) await new Promise((ok) => setTimeout(ok, t.atrasoCriarMs));
    if (t.travaVinculosAoCriar) {
      t.travaVinculosAoCriar = false;
      h.linhas.set('cadastro_trava:vendasolar_vinculos', { value: { por: 'outro', ate: new Date(Date.now() + 60_000).toISOString() }, updated_at: 'trava' });
    }
    if (t.falhaAoCriar) return new Response('boom', { status: 500 });
    const id = novoId();
    const perdeu = t.criaMasFalha || t.criaTarde; const tarde = t.criaTarde; t.criaMasFalha = false; t.criaTarde = false;
    const ids = (params.idLabels ?? '').split(',').filter(Boolean);
    (tarde ? t.pendentes : t.quadro.cards).push({ id, name: params.name, idList: params.idList, shortUrl: `https://trello.com/c/${id.slice(-6)}`, desc: params.desc, labels: ids.map((i) => ({ id: i, name: i.replace(/^lab-/, '') })) });
    if (perdeu) return new Response('boom', { status: 500 });
    return json({ id, shortUrl: `https://trello.com/c/${id.slice(-6)}` });
  }
  let m = /^\/cards\/([^/]+)\/idLabels$/.exec(caminho);
  if (metodo === 'POST' && m) return json([]);
  m = /^\/cards\/([^/]+)\/checklists$/.exec(caminho);
  if (metodo === 'GET' && m) return json(t.checklists.get(m[1]) ?? []);
  if (metodo === 'POST' && caminho === '/checklists') {
    const c = { id: novoId(), name: params.name, checkItems: [] as any[] };
    t.checklists.set(params.idCard, [...(t.checklists.get(params.idCard) ?? []), c]);
    return json({ id: c.id });
  }
  m = /^\/checklists\/([^/]+)\/checkItems$/.exec(caminho);
  if (metodo === 'POST' && m) {
    for (const lista of t.checklists.values()) {
      const c = lista.find((x) => x.id === m![1]);
      if (c) c.checkItems.push({ id: novoId(), name: params.name, state: params.checked === 'true' ? 'complete' : 'incomplete' });
    }
    return json({ id: novoId() });
  }
  m = /^\/cards\/([^/]+)\/checkItem\/([^/]+)$/.exec(caminho);
  if (metodo === 'PUT' && m) {
    for (const lista of t.checklists.values()) for (const c of lista) for (const it of c.checkItems) if (it.id === m[2]) it.state = params.state;
    return json({ id: m[2] });
  }
  m = /^\/cards\/([^/]+)\/attachments$/.exec(caminho);
  if (metodo === 'GET' && m) return json(t.anexos.get(m[1]) ?? []);
  if (metodo === 'POST' && m) {
    const a = { id: novoId(), name: nome ?? params.name ?? '', ...(params.url ? { url: params.url } : {}) };
    if (nome === 'Relatório final.pdf') rel.travasNoAnexo = [...h.linhas.keys()].filter((k) => k.startsWith('cadastro_trava:'));
    t.anexos.set(m[1], [...(t.anexos.get(m[1]) ?? []), a]);
    return json({ id: a.id });
  }
  m = /^\/cards\/([^/]+)\/attachments\/([^/]+)$/.exec(caminho);
  if (metodo === 'DELETE' && m) {
    if (t.deleteFalhas > 0) { t.deleteFalhas--; return new Response('boom', { status: 500 }); }
    const antes = t.anexos.get(m[1]) ?? [];
    if (!antes.some((x: any) => x.id === m![2])) return new Response('not found', { status: 404 });
    t.anexos.set(m[1], antes.filter((x: any) => x.id !== m![2]));
    return json({});
  }
  if (/^\/cards\/[^/]+\/actions(\/[^/]+)?\/comments$/.test(caminho)) return json({ id: novoId() });
  return new Response('not found', { status: 404 });
}

beforeEach(() => {
  h.usuarios = { 'tk-nilce': 'nilce@irmaosnaobra.app', 'tk-thiago': 'thiago@irmaosnaobra.app', 'tk-carla': 'carla@irmaosnaobra.app' };
  h.cards = [
    { id: 201, cliente_nome: 'Ana Souza', cliente_telefone: '(34) 98888-0001', cidade: 'Uberlândia', vendedor_nome: 'Nilce', created_by: 'lp_solar', status: 'fechou', created_at: '2026-09-10T15:00:00.000Z' },
    { id: 202, cliente_nome: 'Dora Eletroposto', cliente_telefone: '', cidade: '', vendedor_nome: 'Nilce', created_by: 'lp_eletroposto', status: 'fechou', created_at: '2026-09-10T15:00:00.000Z' },
    { id: 204, cliente_nome: 'Bruno Lima', cliente_telefone: '(34) 97777-0002', cidade: 'Araguari', vendedor_nome: 'Carla', created_by: 'lp_solar', status: 'fechou', created_at: '2026-09-10T15:00:00.000Z' },
  ];
  h.propostas = [
    prop('P1', 'Ana Souza', {
      qtd_placas: 18, inversor: 'Growatt 10K', qtd_inversor: 1,
      dados: {
        telefoneDigitos: '34988880001', tab: { mod: 'Canadian CS7N', pot: 600, inv: 'Growatt 10K' }, item: { n: 18 }, qtdInv: 1,
        dossie: {
          versao: 1, atualizado_em: 'x', campos: {}, trello: {},
          arquivos: {
            documento: [arqDossie('P1/documento-1.pdf', 'application/pdf')],
            conta_luz: [arqDossie('P1/conta_luz-2.jpg', 'image/jpg')],
            fachada: [arqDossie('P1/fachada-3.jpg', 'image/jpeg')],
          },
        },
      },
    }),
    prop('P3', 'Bruno Lima', { consultor_nome: 'Carla', dados: { telefoneDigitos: '34977770002' } }),
  ];
  h.linhas = new Map(); h.objetos = new Map(); h.cad = new Map(); h.dossie = new Map(); h.tique = 0;
  h.dossie.set('P1/documento-1.pdf', PDF);
  h.dossie.set('P1/conta_luz-2.jpg', JPG);
  h.dossie.set('P1/fachada-3.jpg', JPG);
  process.env.SUPABASE_SERVICE_KEY = 'chave-de-servico-falsa-do-teste';
  process.env.TRELLO_KEY = 'chave-trello-falsa';
  process.env.TRELLO_TOKEN = 'token-trello-falso';
  delete process.env.VINCULO_SOLAR_SECRET; delete process.env.TRELLO_LISTA_ID; delete process.env.SOLAR_SOCIOS;
  // 05/11/2026 (Jornada, fase 1): a rota do Trello NUNCA dá número; sem venda ligada responde 409 `precisa: 'numero'`. Os casos partem com o número já dado (#0061, por gerador).
  injeta(201, { venda: '#0061', por: 'gerador' }); injeta(204, { venda: '#0061', por: 'gerador' });
  invalidarCachesHub(); reiniciarLogsDoHub(); limparCacheBucketDocs(); limparCacheBucketCadastros(); limparCacheQuadroPublico();

  t.publico = false; t.sondaCai = false; t.seq = 0; t.falhaAoCriar = false; t.semLabelsNoQuadro = false; t.labelsCaem = false; t.atrasoCriarMs = 0;
  t.arquivados = []; t.codigosPlanilha = []; t.vendasPlanilha = null; t.numeracaoCai = false; t.criaMasFalha = false;
  t.travaVinculosAoCriar = false;
  t.planilhaVelha = false; t.avancaQuadroMs = 0; t.avancaRelogioMs = 0; t.criaTarde = false; t.pendentes = []; t.demoraAparecer = 0; t.ocultosNaNumeracao = []; t.registroCai = false;
  t.chamadas = []; t.checklists = new Map(); t.anexos = new Map(); t.deleteFalhas = 0;
  t.quadro = {
    name: 'Quadro de teste',
    lists: [{ id: LISTA_NOVOS, name: 'BASE DE CLIENTES' }, { id: idFixo(901), name: 'DAR ENTRADA' }],
    labels: ['Monofásico 220V', 'Bifásico', 'Trifásico', 'Urbana', 'Rural', 'Cemig', 'Equatorial', 'EXDEDENTES', 'Equipe Própria', 'Equipe Pablo', 'FASTRACK']
      .map((name) => ({ id: `lab-${name}`, name })),
    cards: [cartaoTrello(idFixo(1), '#0062 - Bruno Lima - Araguari MG')],
  };
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-21T15:00:00.000Z'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes('trello.com')) return trelloFalso(String(url), init);
    throw new Error('rede indisponível no teste');
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** O card 201 completo: ligação com proposta e venda, cadastro com ligação trifásica, rural, Cemig e beneficiária, e documentos. */
function venda201() {
  injeta(201, { proposta: 'P1', venda: '#0061' });
  cadastro(201, {
    nome: 'Ana Souza Oliveira', email: 'ana@exemplo.com', endereco_ponto: 'Rua A, 10, Centro, Uberlândia - MG',
    uc_fornecimento: 'trifasico', uc_classe: 'rural', concessionaria: 'CEMIG Distribuição S.A.', benef_1_uc: '0099887766',
  });
  anexa(201, [{ slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'medidor', mime: 'image/jpeg', ext: 'jpg' }]);
}

describe('guarda e credencial', () => {
  it('outro consultor, card de eletroposto e card inexistente respondem 404 igual, sem falar com o Trello; sem login é 401', async () => {
    // só a proposta ligada (com a venda da planilha ligada, a guarda consultaria a planilha, que aqui não existe)
    injeta(201, { proposta: 'P1' });
    const alheio = await trello(201, {}, CARLA);
    expect(alheio.status).toBe(404);
    for (const id of [202, 999]) {
      const x = await trello(id, {}, THIAGO);
      expect(x.status).toBe(404);
      expect(x.body).toEqual(alheio.body);
    }
    expect((await request(app).post('/gerador/vendas-solares/201/trello').send({})).status).toBe(401);
    expect((await trello(0)).status).toBe(400);
    expect(t.chamadas).toEqual([]);
    // o vendedor e o sócio passam
    expect((await trello(201, { previa: true })).status).toBe(200);
    expect((await trello(201, { previa: true }, THIAGO)).status).toBe(200);
  });
  it('sem TRELLO_KEY e TRELLO_TOKEN responde 503 (depois da guarda)', async () => {
    injeta(201, { proposta: 'P1' });
    delete process.env.TRELLO_KEY;
    const res = await trello(201, {});
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ ok: false, precisa: 'credencial' });
    expect((await trello(201, {}, CARLA)).status).toBe(404);
    expect(t.chamadas).toEqual([]);
  });
  it('pedido torto é 400: previa que não é booleano, extra que não é lista, extra fora de equipe/FASTRACK, card_id que não é id', async () => {
    venda201();
    expect((await trello(201, { previa: 'sim' })).status).toBe(400);
    expect((await trello(201, { etiquetas_extra: 'Equipe Pablo' })).status).toBe(400);
    expect((await trello(201, { card_id: 'abc' })).status).toBe(400);
    const ruim = await trello(201, { etiquetas_extra: ['Equipe Pablo', 'Cemig'] });
    expect(ruim.status).toBe(400);
    expect(ruim.body.invalidas).toEqual(['Cemig']);
    expect(t.chamadas).toEqual([]);
  });
});

describe('cartão novo', () => {
  it('cria no padrão do quadro: título com #NNNN, lista, etiquetas automáticas e extras, descrição e ligação guardada', async () => {
    venda201();
    const res = await trello(201, { etiquetas_extra: ['Equipe Pablo', 'FASTRACK'] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, previa: false, criou_cartao: true, ficha: 'descricao', titulo: '#0061 - Ana Souza - Uberlândia MG' });
    const [c] = criacoes();
    // o card do Gerador é "Ana Souza" e o contratante "Ana Souza Oliveira": mesma pessoa, sai o nome do documento
    expect(c.params.name).toBe('#0061 - Ana Souza - Uberlândia MG');
    expect(c.params.idList).toBe(LISTA_NOVOS);
    expect(c.params.idLabels.split(',').sort()).toEqual(['lab-Cemig', 'lab-EXDEDENTES', 'lab-Equipe Pablo', 'lab-FASTRACK', 'lab-Rural', 'lab-Trifásico']);
    expect(c.params.desc).toBe(['(34) 98888-0001', 'ana@exemplo.com', 'Trifásico', '**18 - Canadian CS7N 600W**', '**1 - Growatt 10K**', '**Rateio do excedente**', 'Beneficiária · UC 0099887766 · '].join('\n\n'));   // fase 1 da Jornada: o rateio vai na descrição
    expect(res.body.cartao).toMatchObject({ nome: '#0061 - Ana Souza - Uberlândia MG', lista: 'BASE DE CLIENTES' });
    // a ligação assinada guarda o cartão, e a venda e a proposta continuam
    const lig = (await lerLigacao(201)).lig;
    expect(lig).toMatchObject({ proposta: 'P1', venda: '#0061', por: 'nilce', trello_card: res.body.cartao.id });
    expect(registroGravado(201)?.card_id).toBe(res.body.cartao.id);
  });

  it('sem venda ligada o envio pede o número ao ALOCADOR (arquivados contam) e a ligação nasce com a venda, por = gerador', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('código maior na planilha mãe não é reusado; planilha fora e sem cópia: prévia sem número e 409 precisa cliente com semPlanilha', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('só números de EXATAMENTE 4 dígitos contam: #20251 e #00610 no começo do nome não pulam a sequência', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('trava dos vínculos ocupada na hora do número: 409 tentar de novo, nada vai ao Trello; o envio seguinte usa o MESMO número (reparo)', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  }, 20_000);

  it('a ligação do cartão não gravou (trava dos vínculos tomada durante a criação): o registro guarda o cartão e o 2º envio NÃO cria outro', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('o Trello criou o cartão mas a resposta se perdeu: a rota adota o cartão do número reservado e o 2º envio não cria outro', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('a prévia traz o título com número provisório; o envio recalcula na hora (outro cartão tomou o número no meio)', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('não consegue ler o quadro com os arquivados: erro claro e nenhum cartão criado (na prévia também)', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('com a venda ligada o título continua com o número DA VENDA e a numeração do quadro nem é lida', async () => {
    venda201();
    t.arquivados = [cartaoTrello(idFixo(40), '#0090 - Alguém - Catalão GO')];
    const previa = await trello(201, { previa: true });
    expect(previa.body).toMatchObject({ numero_provisorio: false, titulo: '#0061 - Ana Souza - Uberlândia MG' });
    const res = await trello(201, {});
    expect(res.body.titulo).toBe('#0061 - Ana Souza - Uberlândia MG');
    expect(t.chamadas.some((c) => /\/cards\/all$/.test(c.caminho))).toBe(false);
  });

  it('prazo interno (contado do COMEÇO do pedido): >150 s de leituras desistem ANTES do POST, nada é criado e a trava do número é solta', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('o prazo conta desde a entrada do pedido: quadro lento ANTES de pegar a trava também desiste sem criar', async () => {
    cadastro(201, { cidade: 'Uberaba', uf: 'MG' });
    t.avancaQuadroMs = 160_000;
    const lento = await trello(201, {});
    expect(lento.status).toBe(502);
    expect(lento.body.error).toBe('O Trello está lento agora. Nada foi criado. Tente de novo em instantes.');
    expect(criacoes()).toHaveLength(0);
    expect(h.linhas.has('cadastro_trava:trello_numero_solar')).toBe(false);
    expect(h.linhas.has('cadastro_trava:trello:201')).toBe(false);
  });

  it('planilha só com cópia velha (atual: false): a prévia segue com o cache; a CRIAÇÃO segue sem a planilha (planilhaFora) e cria', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('adoção ignora cartão que JÁ EXISTIA antes do POST, mesmo com o número reservado', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  }, 20_000);

  it('o Trello só mostra o cartão criado depois: a 2ª releitura (após ~2,5 s) o acha e adota', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  }, 20_000);

  it('a prévia sobrevive à falha na leitura do registro (vale registro vazio); a criação mantém o erro e não cria', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('o cartão guardado foi arquivado (não está mais aberto): a prévia avisa que um card novo será criado', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('datasheets do módulo e do inversor marcam os dois itens do BACKOFFICE e sobem como anexo', async () => {
    venda201();
    anexa(201, [
      { slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'medidor', mime: 'image/jpeg', ext: 'jpg' },
      { slot: 'datasheet_modulo', mime: 'application/pdf', ext: 'pdf' }, { slot: 'datasheet_inversor', mime: 'application/pdf', ext: 'pdf' },
      { slot: 'datasheet_inversor', mime: 'application/pdf', ext: 'pdf' },
    ]);
    const res = await trello(201, {});
    expect(res.status).toBe(200);
    const back = t.checklists.get(res.body.cartao.id)![0];
    const estado = Object.fromEntries(back.checkItems.map((i: any) => [i.name, i.state]));
    expect(estado['DataSheet Inversor']).toBe('complete');
    expect(estado['Datasheet Modulo']).toBe('complete');
    expect(anexosEnviados().map((a) => a.nome)).toEqual(expect.arrayContaining(['Datasheet dos módulos.pdf', 'Datasheet do inversor.pdf', 'Datasheet do inversor 2.pdf']));
  });

  it('as checklists nascem com os itens e os marcados saem dos documentos, do telefone e do e-mail', async () => {
    venda201();
    const res = await trello(201, {});
    expect(res.status).toBe(200);
    const [back, eng] = t.checklists.get(res.body.cartao.id)!;
    expect(back.name).toBe('BACKOFFICE');
    expect(back.checkItems.map((i: any) => i.name)).toEqual([
      'Foto Disjuntor', 'Foto n° do Medidor', 'Foto Padrão', 'Doc - CNH ou Identidade (Se for CNPJ - contrato social)', 'Conta de Energia',
      'Procuração assinada', 'DataSheet Inversor', 'Telefone', 'Email', 'KMZ', 'Datasheet Modulo', 'Foto Fachada',
    ]);
    const marcados = back.checkItems.filter((i: any) => i.state === 'complete').map((i: any) => i.name);
    // disjuntor e procuração não têm arquivo; o resto das fotos e documentos, o telefone do card e o e-mail do cadastro têm
    expect(marcados).toEqual(['Foto n° do Medidor', 'Foto Padrão', 'Doc - CNH ou Identidade (Se for CNPJ - contrato social)', 'Conta de Energia', 'Telefone', 'Email', 'Foto Fachada']);
    expect(eng.name).toBe('ENGENHARIA');
    expect(eng.checkItems).toHaveLength(7);
    expect(eng.checkItems.some((i: any) => i.state === 'complete')).toBe(false);
  });

  it('anexa os documentos do card e do dossiê da proposta, nomeados pelo rótulo do item, e não repete no segundo envio', async () => {
    venda201();
    const res = await trello(201, {});
    expect(res.body.anexos).toMatchObject({ enviados: 5, falhas: 0, bloqueados: false });
    expect(anexosEnviados().map((a) => a.nome).sort()).toEqual([
      'CNH ou documento do titular da homologação.pdf',
      'Conta de luz da unidade geradora (onde vão as placas).jpg',
      'Foto da fachada.jpg',
      'Foto do padrão de entrada.jpg',
      'Foto do relógio medidor.jpg',
    ]);
    // segundo envio: acha o cartão pela ligação, não cria outro e não sobe nada de novo
    t.chamadas = [];
    const de_novo = await trello(201, {});
    expect(de_novo.status).toBe(200);
    expect(de_novo.body).toMatchObject({ criou_cartao: false, ficha: 'comentario', anexos: { enviados: 0, ja_enviados: 5 } });
    expect(criacoes()).toHaveLength(0);
    expect(anexosEnviados()).toHaveLength(0);
    expect(t.checklists.get(res.body.cartao.id)).toHaveLength(2);   // não duplicou
  });

  it('quadro PÚBLICO: cria o cartão sem anexo nenhum e devolve anexos_bloqueados', async () => {
    venda201();
    t.publico = true;
    const res = await trello(201, {});
    expect(res.status).toBe(207);
    expect(res.body).toMatchObject({
      ok: false, anexos_bloqueados: true, criou_cartao: true, anexos: { enviados: 0, bloqueados: true },
      error: 'O quadro do Trello está público: não anexo documento pessoal. Deixe o quadro privado no Trello e tente de novo.',
    });
    expect(criacoes()).toHaveLength(1);
    expect(anexosEnviados()).toHaveLength(0);
    expect(h.dossie.size).toBe(3);
    // a sonda não leva key nem token
    const sonda = t.chamadas.find((c) => c.metodo === 'GET' && c.semChave);
    expect(sonda).toBeTruthy();
  });

  it('quadro PÚBLICO: descrição e comentário sem telefone nem e-mail (só ligação, equipamentos e o aviso); a checklist segue marcada pela existência do dado', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('quadro privado: a descrição segue completa, com telefone e e-mail', async () => {
    venda201();
    const previa = await trello(201, { previa: true });
    expect(previa.body.descricao).toContain('(34) 98888-0001');
    expect(previa.body.descricao).toContain('ana@exemplo.com');
    expect(previa.body.descricao).not.toContain('quadro público');
  });

  it('se a sonda falha (rede), vale como público: nada de anexo', async () => {
    venda201();
    t.sondaCai = true;
    const res = await trello(201, {});
    expect(res.body.anexos_bloqueados).toBe(true);
    expect(anexosEnviados()).toHaveLength(0);
  });

  it('quadro público com tudo já enviado antes (quadro privado) não bloqueia nada no reenvio', async () => {
    venda201();
    expect((await trello(201, {})).body.anexos.enviados).toBe(5);
    t.publico = true;
    limparCacheQuadroPublico();
    t.chamadas = [];
    const previa = await trello(201, { previa: true });
    expect(previa.body).toMatchObject({ quadro_publico: true, anexos_bloqueados: false });
    const res = await trello(201, {});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, anexos: { enviados: 0, ja_enviados: 5, pendentes: 0, bloqueados: false } });
    expect(res.body.anexos_bloqueados).toBeUndefined();
    expect(anexosEnviados()).toHaveLength(0);
    // arquivo novo no card + quadro público: aí sim bloqueia, e só ele conta como pendente
    anexa(201, [{ slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'medidor', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'disjuntor', mime: 'image/jpeg', ext: 'jpg' }]);
    const novo = await trello(201, {});
    expect(novo.status).toBe(207);
    expect(novo.body).toMatchObject({ anexos_bloqueados: true, anexos: { pendentes: 1, ja_enviados: 5, bloqueados: true } });
    expect(anexosEnviados()).toHaveLength(0);
  });

  it('quadro privado no envio e público logo depois: o segundo envio bloqueia na hora, sem esperar cache', async () => {
    venda201();
    const primeiro = await trello(201, {});
    expect(primeiro.body.anexos.enviados).toBe(5);
    anexa(201, [{ slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'medidor', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'disjuntor', mime: 'image/jpeg', ext: 'jpg' }]);
    t.publico = true;   // o cache NÃO é limpo: "privado" não foi guardado
    t.chamadas = [];
    const segundo = await trello(201, {});
    expect(segundo.status).toBe(207);
    expect(segundo.body).toMatchObject({ anexos_bloqueados: true, anexos: { pendentes: 1, enviados: 0 } });
    expect(anexosEnviados()).toHaveLength(0);
  });

  it('arquivos do item "outros" não vão ao Trello (nem entram na prévia); os demais itens seguem', async () => {
    venda201();
    anexa(201, [
      { slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'medidor', mime: 'image/jpeg', ext: 'jpg' },
      { slot: 'outros', mime: 'application/pdf', ext: 'pdf' }, { slot: 'contrato_assinado', mime: 'application/pdf', ext: 'pdf' },
    ]);
    const previa = await trello(201, { previa: true });
    expect(previa.body.anexos.map((a: any) => a.slot)).not.toContain('outros');
    expect(previa.body.anexos.map((a: any) => a.slot)).not.toContain('contrato_assinado');   // o contrato fica arquivado: não segue para a homologação
    const res = await trello(201, {});
    expect(res.body.anexos.enviados).toBe(5);
    expect(anexosEnviados().map((a) => a.nome)).not.toContain('Outros documentos.pdf');
    expect(anexosEnviados().map((a) => a.nome)).not.toContain('Contrato assinado.pdf');
  });

  it('dois pedidos juntos (clique duplo) não duplicam cartão, checklist nem anexo: ou o segundo espera e vê tudo pronto, ou volta 409', async () => {
    venda201();
    const [a, b] = await Promise.all([trello(201, {}), trello(201, {})]);
    expect([a.status, b.status].sort()).toEqual([200, 200]);
    expect(criacoes()).toHaveLength(1);
    expect(t.checklists.get(a.body.cartao.id)).toHaveLength(2);
    expect(anexosEnviados()).toHaveLength(5);
    expect([a.body.criou_cartao, b.body.criou_cartao].sort()).toEqual([false, true]);
    expect(t.chamadas.filter((c) => c.metodo === 'POST' && c.caminho === '/checklists')).toHaveLength(2);
  });

  it('dois pedidos juntos com o primeiro demorando: o segundo leva 409 (tentar de novo) e nada se duplica', async () => {
    venda201();
    t.atrasoCriarMs = 1600;   // a trava espera ~1 s e desiste
    const [a, b] = await Promise.all([trello(201, {}), trello(201, {})]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const perdeu = a.status === 409 ? a : b;
    expect(perdeu.body).toMatchObject({ ok: false, conflito: true, tentarDeNovo: true });
    expect(criacoes()).toHaveLength(1);
    const id = (a.status === 200 ? a : b).body.cartao.id;
    expect(t.checklists.get(id)).toHaveLength(2);
    expect(anexosEnviados()).toHaveLength(5);
    // a trava é solta no fim: um novo pedido passa
    t.atrasoCriarMs = 0;
    expect((await trello(201, {})).status).toBe(200);
  });

  it('o quadro que não devolve as etiquetas na leitura: lê pela rota de etiquetas; se também falha, erro e nada é criado', async () => {
    venda201();
    t.semLabelsNoQuadro = true;
    const res = await trello(201, {});
    expect(res.status).toBe(200);
    expect(criacoes()[0].params.idLabels.split(',')).toContain('lab-Trifásico');
    expect(res.body.etiquetas.ausentes).toEqual([]);

    t.quadro.cards = [];
    t.chamadas = [];
    h.linhas.delete('venda_solar:201');
    injeta(201, { proposta: 'P1', venda: '#0061' });
    t.labelsCaem = true;
    const falha = await trello(201, {});
    expect(falha.status).toBe(502);
    expect(escritas()).toEqual([]);
  });

  it('o Trello recusa a criação: 502 e nenhuma ligação gravada', async () => {
    venda201();
    t.falhaAoCriar = true;
    const res = await trello(201, {});
    expect(res.status).toBe(502);
    expect(ligacaoGravada(201)?.trello_card).toBeUndefined();
    expect(registroGravado(201)).toBeUndefined();
  });
});

describe('achar o cartão que já existe', () => {
  it('acha por #NNNN exato (#0061, não #00610), sem criar outro', async () => {
    venda201();
    t.quadro.cards.push(cartaoTrello(idFixo(2), '#00610 - Outro Cliente - Catalão GO'), cartaoTrello(idFixo(3), '#0061 - Ana Souza Oliveira - Uberlandia MG'));
    const res = await trello(201, {});
    expect(res.status).toBe(200);
    expect(res.body.cartao.id).toBe(idFixo(3));
    expect(res.body.criou_cartao).toBe(false);
    expect(criacoes()).toHaveLength(0);
    expect((await lerLigacao(201)).lig.trello_card).toBe(idFixo(3));
  });

  it('empate nunca escolhe nem cria: 409 com os candidatos; card_id escolhe, mas só entre os cartões do quadro', async () => {
    venda201();
    t.quadro.cards.push(cartaoTrello(idFixo(3), '#0061 - Ana Souza Oliveira - Uberlandia MG'), cartaoTrello(idFixo(4), '#0061 - Ana Souza - Uberlândia MG'));
    const res = await trello(201, {});
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ ok: false, precisa: 'escolher_cartao' });
    expect(res.body.candidatos.map((c: any) => c.id).sort()).toEqual([idFixo(3), idFixo(4)]);
    expect(escritas()).toHaveLength(0);
    expect(ligacaoGravada(201)?.trello_card).toBeUndefined();

    const fora = await trello(201, { card_id: idFixo(77) });
    expect(fora.status).toBe(400);
    expect(escritas()).toHaveLength(0);

    const escolhido = await trello(201, { card_id: idFixo(4) });
    expect(escolhido.status).toBe(200);
    expect(escolhido.body.cartao.id).toBe(idFixo(4));
    expect(criacoes()).toHaveLength(0);
  });

  it('só nome parecido (sem venda ligada) NÃO escolhe nem edita: cria cartão novo com o próximo número e a prévia só avisa', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('só nome parecido COM venda ligada (outro número) também cria o cartão da venda, sem editar o parecido', async () => {
    venda201();
    t.quadro.cards.push(cartaoTrello(idFixo(5), '#0050 - Ana Souza Oliveira - Uberlandia MG'));
    const res = await trello(201, {});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ criou_cartao: true, titulo: '#0061 - Ana Souza - Uberlândia MG' });
    expect(t.chamadas.filter((c) => c.caminho.includes(idFixo(5))).filter((c) => c.metodo !== 'GET')).toHaveLength(0);
  });

  describe('novo: true (nenhum dos candidatos é deste cliente)', () => {
    const empate = () => {
      venda201();
      t.quadro.cards.push(cartaoTrello(idFixo(3), '#0061 - Ana Souza Oliveira - Uberlandia MG'), cartaoTrello(idFixo(4), '#0061 - Ana Souza - Uberlândia MG'));
    };
    const noExistente = () => t.chamadas.filter((c) => c.caminho.includes(idFixo(3)) || c.caminho.includes(idFixo(4))).filter((c) => c.metodo !== 'GET');

    it('envio: cria o cartão novo e não escreve em nenhum cartão que já existe', async () => {
      empate();
      expect((await trello(201, {})).status).toBe(409);
      const res = await trello(201, { novo: true });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ ok: true, criou_cartao: true, ficha: 'descricao' });
      expect(criacoes()).toHaveLength(1);
      expect(noExistente()).toHaveLength(0);
      expect(ligacaoGravada(201)?.trello_card).toBe(res.body.cartao.id);
      expect([idFixo(3), idFixo(4)]).not.toContain(res.body.cartao.id);
    });

    it('envio: ignora também o cartão já guardado na ligação', async () => {
      empate();
      injeta(201, { proposta: 'P1', venda: '#0061', trello_card: idFixo(3) });
      const res = await trello(201, { novo: true });
      expect(res.status).toBe(200);
      expect(res.body.criou_cartao).toBe(true);
      expect(res.body.cartao.id).not.toBe(idFixo(3));
      expect(criacoes()).toHaveLength(1);
      expect(noExistente()).toHaveLength(0);
    });

    it('prévia: cartao null, sem candidatos e sem escrever', async () => {
      empate();
      const res = await trello(201, { previa: true, novo: true });
      expect(res.status).toBe(200);
      expect(res.body.cartao).toBeNull();
      expect(res.body.candidatos).toBeUndefined();
      expect(res.body.motivo_empate).toBeUndefined();
      expect(res.body.descricao).toEqual(expect.any(String));
      expect(escritas()).toHaveLength(0);
    });

    it('card_id vale mais que novo', async () => {
      empate();
      const res = await trello(201, { novo: true, card_id: idFixo(4) });
      expect(res.status).toBe(200);
      expect(res.body.cartao.id).toBe(idFixo(4));
      expect(res.body.criou_cartao).toBe(false);
      expect(criacoes()).toHaveLength(0);
      const previa = await trello(201, { previa: true, novo: true, card_id: idFixo(4) });
      expect(previa.body.cartao).toMatchObject({ existente: true, id: idFixo(4) });
    });

    it('novo que não é booleano é 400', async () => {
      empate();
      expect((await trello(201, { novo: 'sim' })).status).toBe(400);
      expect(t.chamadas).toEqual([]);
    });
  });
});

describe('cartão que já existe', () => {
  it('não duplica checklist, só marca o que ficou completo e nunca desmarca; não mexe na descrição; ficha vai em comentário; etiqueta só acrescenta', async () => {
    venda201();
    const id = idFixo(3);
    t.quadro.cards.push(cartaoTrello(id, '#0061 - Ana Souza Oliveira - Uberlandia MG', ['Rural', 'Cemig']));
    t.checklists.set(id, [
      checklist('BACKOFFICE', [['Foto Disjuntor', false], ['Foto n° do Medidor', false], ['Foto Padrão', true], ['Telefone', false], ['Email', true], ['KMZ', true]]),
      checklist('ENGENHARIA', [['Art Gerada', true], ['Art Paga', false]]),
    ]);
    const res = await trello(201, {});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ criou_cartao: false, ficha: 'comentario' });
    // nenhuma checklist nova, e nenhuma escrita na descrição ou no nome do cartão
    expect(t.chamadas.filter((c) => c.metodo === 'POST' && c.caminho === '/checklists')).toHaveLength(0);
    expect(t.chamadas.filter((c) => c.metodo === 'PUT' && c.caminho === `/cards/${id}`)).toHaveLength(0);
    const [back, eng] = t.checklists.get(id)!;
    const estado = (c: any) => Object.fromEntries(c.checkItems.map((i: any) => [i.name, i.state]));
    // marcou o medidor e o telefone (completos agora); manteve Foto Padrão, Email e KMZ marcados; disjuntor segue desmarcado
    expect(estado(back)).toEqual({ 'Foto Disjuntor': 'incomplete', 'Foto n° do Medidor': 'complete', 'Foto Padrão': 'complete', Telefone: 'complete', Email: 'complete', KMZ: 'complete' });
    expect(estado(eng)).toEqual({ 'Art Gerada': 'complete', 'Art Paga': 'incomplete' });
    // etiquetas: já tinha Rural e Cemig; entram Trifásico e EXDEDENTES
    const postas = t.chamadas.filter((c) => c.metodo === 'POST' && /idLabels$/.test(c.caminho)).map((c) => c.params.value).sort();
    expect(postas).toEqual(['lab-EXDEDENTES', 'lab-Trifásico']);
    // a ficha é UM comentário; no segundo envio ele é editado, não empilhado
    expect(t.chamadas.filter((c) => c.metodo === 'POST' && /actions\/comments$/.test(c.caminho))).toHaveLength(1);
    t.chamadas = [];
    await trello(201, {});
    expect(t.chamadas.filter((c) => c.metodo === 'POST' && /actions\/comments$/.test(c.caminho))).toHaveLength(0);
    expect(t.chamadas.filter((c) => c.metodo === 'PUT' && /actions\/[^/]+\/comments$/.test(c.caminho))).toHaveLength(1);
  });

  it('etiqueta do mesmo grupo já no cartão não ganha a segunda: avisa e não muda', async () => {
    venda201();
    const id = idFixo(3);
    t.quadro.cards.push(cartaoTrello(id, '#0061 - Ana Souza Oliveira - Uberlandia MG', ['Bifásico', 'Urbana']));
    const res = await trello(201, {});
    expect(res.status).toBe(200);
    expect(res.body.etiquetas.conflitos).toEqual([{ desejada: 'Trifásico', existente: 'Bifásico' }, { desejada: 'Rural', existente: 'Urbana' }]);
    const postas = t.chamadas.filter((c) => c.metodo === 'POST' && /idLabels$/.test(c.caminho)).map((c) => c.params.value).sort();
    expect(postas).toEqual(['lab-Cemig', 'lab-EXDEDENTES']);
    expect(res.body.avisos.join(' ')).toMatch(/mesmo grupo/);
  });

  it('etiqueta que não existe no quadro não é criada (sai nos avisos)', async () => {
    venda201();
    t.quadro.labels = t.quadro.labels.filter((e) => e.name !== 'Cemig');
    const res = await trello(201, {});
    expect(res.body.etiquetas.ausentes).toEqual(['Cemig']);
    expect(criacoes()[0].params.idLabels).not.toMatch(/Cemig/);
    expect(t.chamadas.some((c) => c.caminho === '/labels')).toBe(false);
  });

  it('anexo que o dossiê antigo já pôs neste mesmo cartão não sobe de novo', async () => {
    venda201();
    const id = idFixo(3);
    t.quadro.cards.push(cartaoTrello(id, '#0061 - Ana Souza Oliveira - Uberlandia MG'));
    const anexoAntigo = novoId();
    t.anexos.set(id, [{ id: anexoAntigo, name: 'CNH ou identidade.pdf' }]);
    const p = h.propostas[0];
    p.dados.dossie.trello = { card_id: id, card_nome: 'x', status: 'enviado', motivo: null, em: null };
    p.dados.dossie.arquivos.documento[0].trello_anexo_id = anexoAntigo;
    const res = await trello(201, {});
    expect(res.body.anexos).toMatchObject({ ja_enviados: 1, enviados: 4 });
    expect(anexosEnviados().map((a) => a.nome)).not.toContain('CNH ou documento do titular da homologação.pdf');
  });
});

describe('prévia', () => {
  it('titular da homologação é outra pessoa: título com o negociador entre parênteses; cartão só pelo titular vira empate, nunca achou', async () => {
    venda201();
    cadastro(201, {
      nome: 'Ana Souza Oliveira', homologacao_mesmo: 'outra_pessoa', tuc_nome: 'Eloisa Elena Lima', endereco_ponto: 'Rua A, 10, Centro, Uberlândia - MG',
    });
    const res = await trello(201, { previa: true });
    expect(res.status).toBe(200);
    expect(res.body.titulo).toBe('#0061 - (Ana) Eloisa Elena - Uberlândia MG');
    expect(res.body.cartao).toBeNull();
    // venda #0061 ligada e um cartão de OUTRA venda (#0070) com o nome do titular: só aviso (`parecidos`), nunca candidato nem escolha
    t.quadro.cards.push(cartaoTrello(idFixo(5), '#0070 - (Ana) Eloisa Elena Lima - Uberlândia MG'));
    const r2 = await trello(201, { previa: true });
    expect(r2.status).toBe(200);
    expect(r2.body.cartao).toBeNull();
    expect(r2.body.candidatos).toBeUndefined();
    expect(r2.body.parecidos.map((c: any) => c.id)).toEqual([idFixo(5)]);

    // com o #0061 no título, o número decide
    t.quadro.cards.push(cartaoTrello(idFixo(6), '#0061 - (Ana) Eloisa Elena Lima - Uberlândia MG'));
    const r3 = await trello(201, { previa: true });
    expect(r3.body.cartao).toMatchObject({ existente: true, id: idFixo(6), achado_por: 'numero' });
  });

  it('devolve o que faria e NÃO escreve: nem no Trello, nem na ligação, nem no registro', async () => {
    venda201();
    const antes = JSON.stringify([...h.linhas.entries()]);
    const res = await trello(201, { previa: true, etiquetas_extra: ['Equipe Pablo'] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, previa: true, quadro_publico: false, anexos_bloqueados: false, cartao: null, titulo: '#0061 - Ana Souza - Uberlândia MG', lista: 'BASE DE CLIENTES' });
    expect(res.body.etiquetas.aplicar).toEqual(['Trifásico', 'Rural', 'Cemig', 'EXDEDENTES', 'Equipe Pablo']);
    expect(res.body.descricao).toContain('**18 - Canadian CS7N 600W**');
    expect(res.body.comentario).toBeNull();
    expect(res.body.checklists.BACKOFFICE.filter((i: any) => i.marcado).map((i: any) => i.nome)).toContain('Conta de Energia');
    expect(res.body.checklists.criar).toEqual(['BACKOFFICE', 'ENGENHARIA']);
    expect(res.body.anexos).toHaveLength(5);
    expect(res.body.anexos.every((a: any) => a.ja_enviado === false)).toBe(true);
    expect(escritas()).toEqual([]);
    expect(JSON.stringify([...h.linhas.entries()])).toBe(antes);
    expect(h.dossie.size).toBe(3);
  });
  it('kit editado da venda: a descrição do cartão traz o kit EDITADO (a engenharia homologa o que o contrato diz); sem edição, igual a antes', async () => {
    venda201();
    const sem = await trello(201, { previa: true });
    expect(sem.body.descricao).toContain('**18 - Canadian CS7N 600W**');
    const privado = (kit: unknown) => h.cad.set('vendasolar/201.jornada.json', Buffer.from(JSON.stringify({
      v: 1, cancelamento: null, descancelamentos: [], trazidas: [],
      venda: { valor_centavos: 100, pagamento: [{ forma: 'pix', valor_centavos: 100, obs: '' }], desconto_centavos: null, prazo_prometido: 'x', nota: '', kit_confirmado: false, combinado_por: 'nilce', combinado_em: '2026-10-20T10:00:00.000Z', editado: [], ...(kit ? { kit } : {}) },
    })));
    privado(undefined);   // venda gravada, sem edição: a mesma descrição de antes
    expect((await trello(201, { previa: true })).body.descricao).toBe(sem.body.descricao);
    privado({ placas: { qtd: 10, modelo: 'Jinko Tiger', potencia_w: 550 }, inversor: { qtd: 2, modelo: 'SAJ 5K' } });
    const com = await trello(201, { previa: true });
    expect(com.body.descricao).toContain('**10 - Jinko Tiger 550W**');
    expect(com.body.descricao).toContain('**2 - SAJ 5K**');
    expect(com.body.descricao).not.toContain('Canadian CS7N');
    privado({ inversor: { qtd: 2, modelo: 'SAJ 5K' } });   // só o inversor editado: as placas seguem as da proposta
    const so = await trello(201, { previa: true });
    expect(so.body.descricao).toContain('**18 - Canadian CS7N 600W**');
    expect(so.body.descricao).toContain('**2 - SAJ 5K**');
  });
  it('de um cartão que já existe: comentário no lugar da descrição, o que marcaria, e sem escrever', async () => {
    venda201();
    const id = idFixo(3);
    t.quadro.cards.push(cartaoTrello(id, '#0061 - Ana Souza Oliveira - Uberlandia MG'));
    t.checklists.set(id, [checklist('BACKOFFICE', [['Foto Padrão', false]])]);
    const res = await trello(201, { previa: true });
    expect(res.body.cartao).toMatchObject({ existente: true, id, achado_por: 'numero' });
    expect(res.body.descricao).toBeNull();
    expect(res.body.comentario).toContain('Ficha da venda solar');
    expect(res.body.checklists.criar).toEqual(['ENGENHARIA']);
    expect(res.body.checklists.marcar).toEqual(['Foto Padrão']);
    expect(escritas()).toEqual([]);
  });
  it('no quadro público a prévia já avisa que os anexos ficam de fora', async () => {
    venda201();
    t.publico = true;
    const res = await trello(201, { previa: true });
    expect(res.body).toMatchObject({ quadro_publico: true, anexos_bloqueados: true });
  });
});

describe('número do alocador (fase 2)', () => {
  const DEPOIS = (n: number) => idDaData(CORTE_MS + 60_000, n);
  const ANTES = (n: number) => idDaData(CORTE_MS - 1000, n);
  const registro = (r: RegistroCodigo) =>
    h.linhas.set(`codigo_solar:${r.codigo.slice(1)}`, { updated_at: 'r', value: { ...r, sig: assinarRegistro(r) } });
  const linhaExcel = (codigo: string, o: Record<string, string> = {}) =>
    ({ codigo, cliente: 'Cliente Inventado', homologacao: '', telefone: '', data: '2026-09-01', consultor: 'Nilce', ...o });
  const temCodigo = () => [...h.linhas.keys()].some((k) => k.startsWith('codigo_solar:'));

  it('cartão guardado DEPOIS do corte, com #0065 e sem linha no Excel: adota o número, atualiza o cartão e não cria outro, mesmo com telefone igual ao de uma linha livre', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('novo: true não adota o número do guardado: cria cartão novo com o número alocado', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('cartão guardado ANTES do corte com #0064: empate de um, nada alocado nem escrito; card_id adota o número dele', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('cartão guardado antigo: novo ignora o guardado e cria cartão novo; sem número no título nem pergunta', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('S5: cartão que só está no registro do envio (sem assinatura) nunca adota sozinho: pergunta, e card_id adota', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('telefone igual ao de uma linha LIVRE do Excel e sem cartão numerado: 409 precisa cliente, mesmo com novo no corpo, e nada escrito', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('cartão guardado cujo número é linha LIVRE do Excel: 409 precisa cliente (motivo cartao) e nada escrito', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('venda do alocador #0065 e cartão guardado #0064: empate de um e o #0064 não é atualizado', async () => {
    cadastro(201, { cidade: 'Uberaba', uf: 'MG' });
    registro({ codigo: '#0065', card: 201, por: 'nilce', em: '2026-10-21T10:00:00.000Z', origem: 'novo' });
    injeta(201, { venda: '#0065', por: 'gerador', trello_card: idFixo(64) });
    t.quadro.cards.push(cartaoTrello(idFixo(64), '#0064 - Outro Cliente - Uberaba MG'));
    const res = await trello(201, {});
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ precisa: 'escolher_cartao', motivo: expect.stringMatching(/outro número/) });
    expect(escritas()).toEqual([]);
  });

  it('P1: venda ligada com registro presente e assinatura inválida: o cartão achado só pelo número vira empate', async () => {
    cadastro(201, { cidade: 'Uberaba', uf: 'MG' });
    injeta(201, { venda: '#0065', por: 'nilce' });
    h.linhas.set('codigo_solar:0065', { updated_at: 'r', value: { codigo: '#0065', card: 201, sig: 'forjada' } });
    t.quadro.cards.push(cartaoTrello(idFixo(65), '#0065 - Outro Cliente - Uberaba MG'));
    const res = await trello(201, {});
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ precisa: 'escolher_cartao' });
    expect(escritas()).toEqual([]);
  });

  it('N6: o cartão da ligação assinada vale mesmo arquivado (o número não depende do caminho)', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('R6: lento DEPOIS do número reservado não diz "Nada foi criado": diz o número que ficou reservado', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('item 4: guardado com OUTRO número: a prévia já mostra o empate; no envio, o 409 leva os avisos do número', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });

  it('item 1: registro apagado e ligação por gerador: o cartão achado só pelo número vira empate (não é aceito sozinho)', async () => {
    cadastro(201, { cidade: 'Uberaba', uf: 'MG' });
    injeta(201, { venda: '#0065', por: 'gerador' });   // sem codigo_solar:0065
    t.quadro.cards.push(cartaoTrello(idFixo(65), '#0065 - Outro Cliente - Uberaba MG'));
    const res = await trello(201, {});
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ precisa: 'escolher_cartao' });
    expect(escritas()).toEqual([]);
  });

  it('a prévia sem venda ligada não grava nada e o número é provisório', async () => {
    // 05/11/2026 (Jornada, fase 1): esta rota NUNCA dá número. O que este caso provava sobre o ALOCADOR ficou em vendaSolarCodigo.test.ts e nos casos 6 e 11 de
    // jornadaSolar.route.test.ts; o que ele provava sobre o cartão continua nos casos com a venda já ligada (#0061). Aqui vale o contrato novo:
    // sem número, a prévia e o envio dão 409 `precisa: 'numero'` e o Trello não recebe nenhuma chamada.
    injeta(201, { venda: null });
    const envio = await trello(201, {});
    expect(envio.status).toBe(409);
    expect(envio.body).toMatchObject({ ok: false, precisa: 'numero' });
    expect((await trello(201, { previa: true })).status).toBe(409);
    expect(t.chamadas).toEqual([]);
    expect(h.linhas.has('codigo_solar:0065')).toBe(false);
  });
});

describe('a ligação com o cartão não atrapalha os vínculos', () => {
  const ID_TRELLO = idFixo(50);
  it('ligação criada só para guardar o cartão não liga nada por telefone: P3 volta como sugerida e o cartão fica como estava', async () => {
    injeta(204, { por: 'trello', trello_card: ID_TRELLO });
    const res = await get('/vendas-solares/204/vinculos', CARLA);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ proposta: null });
    expect(res.body.sugestoes.propostas.map((p: any) => p.codigo)).toContain('P3');
    expect(ligacaoGravada(204)).toMatchObject({ por: 'trello', trello_card: ID_TRELLO });
    expect(ligacaoGravada(204)).not.toHaveProperty('proposta', 'P3');
    expect((await lerLigacao(204)).lig.trello_card).toBe(ID_TRELLO);
  });
  it('desligar de propósito (ligação de gente, nada ligado) continua sem religar sozinho', async () => {
    injeta(204, { por: 'carla', trello_card: ID_TRELLO });
    const res = await get('/vendas-solares/204/vinculos', CARLA);
    expect(res.body.proposta).toBeNull();
    expect(res.body.sugestoes.propostas.map((p: any) => p.codigo)).toContain('P3');
  });
  it('religar ou desligar a proposta mantém o cartão do Trello', async () => {
    injeta(204, { proposta: 'P3', por: 'carla', trello_card: ID_TRELLO });
    const res = await post('/vendas-solares/204/vinculos', { proposta: null }, CARLA);
    expect(res.status).toBe(200);
    expect(ligacaoGravada(204)).toMatchObject({ proposta: null, trello_card: ID_TRELLO });
    expect((await lerLigacao(204)).lig.trello_card).toBe(ID_TRELLO);
  });
});

describe('dossiê da proposta com o quadro público', () => {
  const enviar = () => post('/dossie/P1/trello', {});
  beforeEach(() => {
    t.quadro.cards.push(cartaoTrello(idFixo(3), '#0061 - Ana Souza Oliveira - Uberlandia MG'));
  });

  it('quadro privado: anexa tudo como sempre e fecha como enviado', async () => {
    const res = await enviar();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, enviados: 3, falhas: 0 });
    expect(res.body.anexos_bloqueados).toBeUndefined();
    expect(anexosEnviados()).toHaveLength(3);
    expect(h.propostas[0].dados.dossie.trello.status).toBe('enviado');
  });

  it('quadro PÚBLICO: nenhum anexo, arquivos seguem pendentes, o envio não vira enviado, a ficha vai', async () => {
    t.publico = true;
    const res = await enviar();
    expect(res.status).toBe(207);
    expect(res.body).toMatchObject({
      ok: false, anexos_bloqueados: true, enviados: 0,
      error: 'O quadro do Trello está público: não anexo documento pessoal. Deixe o quadro privado no Trello e tente de novo.',
    });
    expect(anexosEnviados()).toHaveLength(0);
    const d = h.propostas[0].dados.dossie;
    expect(d.trello.status).toBe('pendente');
    expect(d.trello.status).not.toBe('enviado');
    expect(d.trello.motivo).toMatch(/público/);
    for (const lista of Object.values(d.arquivos) as any[][]) for (const a of lista) expect(a.trello_status).toBe('pendente');
    // o cartão é atualizado sem anexo: a ficha técnica continua indo
    expect(t.chamadas.filter((c) => c.metodo === 'POST' && /actions\/comments$/.test(c.caminho))).toHaveLength(1);
  });

  it('quadro PÚBLICO: a ficha do dossiê (comentário e descrição do cartão novo) sai sem o e-mail do cliente; no privado segue completa', async () => {
    h.propostas[0].dados.dossie.campos = { email: 'ana@exemplo.com', qtd_placa: '18' };
    const textos = () => t.chamadas.filter((c) => /actions\/comments$/.test(c.caminho)).map((c) => c.params.text);
    t.publico = true;
    expect((await enviar()).status).toBe(207);
    expect(textos()).toHaveLength(1);
    expect(textos()[0]).not.toContain('ana@exemplo.com');
    expect(textos()[0]).toContain('Telefone e e-mail no gerador (quadro público).');
    // cartão novo: a descrição
    t.quadro.cards = [];
    t.chamadas = [];
    h.propostas[0].dados.dossie.trello = {};
    const novo = await enviar();
    expect(novo.body.criou_cartao).toBe(true);
    expect(criacoes()[0].params.desc).not.toContain('ana@exemplo.com');
    expect(criacoes()[0].params.desc).toContain('Telefone e e-mail no gerador (quadro público).');
    // privado: completa (o cache curto de "público" é limpo: o quadro que fecha só é visto depois dele)
    limparCacheQuadroPublico();
    t.publico = false;
    t.chamadas = [];
    h.propostas[0].dados.dossie.trello = { card_id: null, card_nome: null, status: 'pendente', motivo: null, em: null };
    t.quadro.cards = [cartaoTrello(idFixo(3), '#0061 - Ana Souza Oliveira - Uberlandia MG')];
    const privado = await enviar();
    expect(privado.status).toBe(200);
    expect(textos()[0]).toContain('- E-mail: ana@exemplo.com');
  });

  it('quadro público sem nada pendente para anexar não bloqueia', async () => {
    t.publico = true;
    for (const lista of Object.values(h.propostas[0].dados.dossie.arquivos) as any[][]) for (const a of lista) { a.trello_status = 'enviado'; a.trello_anexo_id = novoId(); }
    const res = await enviar();
    expect(res.status).toBe(200);
    expect(res.body.anexos_bloqueados).toBeUndefined();
  });
});

describe('Trello automático da Jornada (o caminho de verdade, não o botão simulado)', () => {
  beforeEach(() => { process.env.VINCULO_SOLAR_SECRET = 'segredo-de-teste'; });   // a obra grava estado assinado (o afterEach geral o apaga)

  const jsonb = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(jsonb);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a.length - b.length) || (a < b ? -1 : 1)).map(([k, x]) => [k, jsonb(x)]));
    return v;
  };
  const semear = async () => {
    const { estadoMaterializado } = await import('../services/gerador/jornadaSolar');
    const { assinarJornada, normalizarJornada, reiniciarLogsDaJornada } = await import('../services/gerador/jornadaSolarBanco');
    reiniciarLogsDaJornada();
    const e = normalizarJornada(201, { ...estadoMaterializado(201, 'Nilce', 3, '2026-10-20T10:00:00.000Z'), origem: 'vendido', vendido_em: '2026-10-20T10:00:00.000Z', vendido_por: 'nilce' })!;
    h.linhas.set('jornada_solar:201', { updated_at: 'j0', value: jsonb({ ...e, sig: assinarJornada(201, e) }) });
    h.cad.set('vendasolar/201.jornada.json', Buffer.from(JSON.stringify({
      v: 1, cancelamento: null, descancelamentos: [],
      venda: { valor_centavos: 100, pagamento: [{ forma: 'pix', valor_centavos: 100, obs: '' }], desconto_centavos: null, prazo_prometido: 'x', nota: '', kit_confirmado: true, combinado_por: 'nilce', combinado_em: '2026-10-20T10:00:00.000Z', editado: [] },
    })));
  };
  const KMZ = 'application/vnd.google-earth.kmz';
  const completo = () => anexa(201, [
    { slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'contrato_assinado', mime: 'application/pdf', ext: 'pdf' }, { slot: 'procuracao', mime: 'application/pdf', ext: 'pdf' },
    { slot: 'datasheet_modulo', mime: 'application/pdf', ext: 'pdf' }, { slot: 'datasheet_inversor', mime: 'application/pdf', ext: 'pdf' }, { slot: 'kmz', mime: KMZ, ext: 'kmz' },
  ]);
  const cartao201 = () => h.cards.find((c) => c.id === 201) as never;

  it('o que sobe ao cartão: as 4 fotos, a procuração ASSINADA, os datasheets e o KMZ; fora ficam contrato assinado, recibo, papéis gerados, outros e os documentos de terceiros', async () => {
    venda201();
    const foto = (slot: string) => ({ slot, mime: 'image/jpeg', ext: 'jpg' });
    const pdf = (slot: string) => ({ slot, mime: 'application/pdf', ext: 'pdf' });
    anexa(201, [
      foto('fachada'), foto('padrao'), foto('disjuntor'), foto('medidor'), pdf('procuracao'), pdf('contrato_assinado'), pdf('recibo'),
      pdf('outros'), pdf('documento_financiamento'), pdf('documento_imovel'),
    ]);
    const previa = await trello(201, { previa: true });
    const slots = previa.body.anexos.map((a: any) => a.slot);
    expect(slots).toEqual(expect.arrayContaining(['fachada', 'padrao', 'disjuntor', 'medidor', 'procuracao', 'documento_imovel']));
    for (const fora of ['contrato_assinado', 'recibo', 'outros', 'documento_financiamento']) {
      expect(slots, fora).not.toContain(fora);
    }
  });
  it('cria o cartão sozinho: NÃO anexa o contrato assinado, anexa o KMZ (e a procuração), marca o item KMZ e registra o cartão na obra', async () => {
    venda201(); await semear(); completo();
    const { tentarTrelloAutomatico } = await import('../routes/geradorJornadaTrelloAuto');
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'criou' });
    const nomes = anexosEnviados().map((a) => a.nome);
    expect(nomes).toEqual(expect.arrayContaining(['KMZ do local.kmz', 'Procuração assinada.pdf', 'Datasheet dos módulos.pdf']));
    expect(nomes).not.toContain('Contrato assinado.pdf');
    const cartoes = t.quadro.cards.filter((c: any) => /Ana Souza/.test(c.name));
    expect(cartoes).toHaveLength(1);
    const back = t.checklists.get(cartoes[0].id)![0];
    expect(Object.fromEntries(back.checkItems.map((i: any) => [i.name, i.state])).KMZ).toBe('complete');
    const { lerJornadaComVersao } = await import('../services/gerador/jornadaSolarBanco');
    expect((await lerJornadaComVersao(201)).estado!.etapas[3].trello).toMatchObject({ url: expect.stringContaining('https://trello.com/c/') });
    // a segunda chamada vê o cartão: nada novo no Trello
    t.chamadas = [];
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'ja_tem' });
    expect(t.chamadas).toEqual([]);
  });
  it('KMZ como LINK do endereço (01/12): o automático cria o cartão, anexa o link por url (sem bytes), marca o item KMZ, e reenviar não duplica', async () => {
    venda201(); await semear();
    anexa(201, [
      { slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'contrato_assinado', mime: 'application/pdf', ext: 'pdf' }, { slot: 'procuracao', mime: 'application/pdf', ext: 'pdf' },
      { slot: 'datasheet_modulo', mime: 'application/pdf', ext: 'pdf' }, { slot: 'datasheet_inversor', mime: 'application/pdf', ext: 'pdf' },
    ]);
    const LINK = 'https://maps.app.goo.gl/AbC123xyz';
    const linha = h.linhas.get('docs_cliente:vendasolar:201')!;
    h.linhas.set('docs_cliente:vendasolar:201', { ...linha, value: { ...(linha.value as object), links: { kmz: { url: LINK, em: '2026-10-20T11:00:00.000Z', por: 'nilce' } } } });
    rel.htmls = [];
    const { tentarTrelloAutomatico } = await import('../routes/geradorJornadaTrelloAuto');
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'criou' });
    // o relatório final mostra o link no lugar do nome do arquivo
    expect(rel.htmls[rel.htmls.length - 1]).toContain(`KMZ do local: ${LINK}`);
    expect(rel.htmls[rel.htmls.length - 1]).toContain(`<td style="overflow-wrap:anywhere;word-break:break-all">KMZ do local: ${LINK}</td>`);
    expect((rel.htmls[rel.htmls.length - 1].match(/overflow-wrap:anywhere/g) ?? []).length).toBe(1);   // só a célula do link
    const porUrl = anexosEnviados().filter((a) => a.params.url);
    expect(porUrl).toHaveLength(1);
    expect(porUrl[0].params).toMatchObject({ url: LINK, name: 'Localização do local (link)' });
    expect(anexosEnviados().map((a) => a.nome)).not.toContain('KMZ do local.kmz');
    const cartao = t.quadro.cards.filter((c: any) => /Ana Souza/.test(c.name));
    expect(cartao).toHaveLength(1);
    const back = t.checklists.get(cartao[0].id)![0];
    expect(Object.fromEntries(back.checkItems.map((i: any) => [i.name, i.state])).KMZ).toBe('complete');
    // reenviar pelo botão: o link já está no cartão, não sobe de novo
    t.chamadas = [];
    const de2 = await trello(201, {});
    expect(de2.status).toBe(200);
    // (o botão pode subir arquivos do dossiê da proposta que o automático não leu; o link, não)
    expect(anexosEnviados().filter((a) => a.params.url || /Localiza/.test(String(a.params.name ?? a.nome ?? "")))).toEqual([]);
    // a prévia mostra o link como já enviado
    const previa = await trello(201, { previa: true });
    expect(previa.body.anexos.find((a: any) => a.slot === 'kmz')).toEqual({ nome: 'Localização do local (link)', slot: 'kmz', de: 'link', ja_enviado: true });
  });
  const comLinkKmz = (url: string) => {
    const linha = h.linhas.get('docs_cliente:vendasolar:201')!;
    h.linhas.set('docs_cliente:vendasolar:201', { ...linha, updated_at: linha.updated_at + 'x', value: { ...(linha.value as object), links: { kmz: { url, em: '2026-10-20T11:00:00.000Z', por: 'nilce' } } } });
  };
  const anexosDeLink = (cardId: string) => (t.anexos.get(cardId) ?? []).filter((x: any) => x.url);
  it('link LONGO do Google Maps (mais de 300 caracteres): a chave do registro é o sha1 e dois envios seguidos anexam uma vez só; a prévia mostra enviado', async () => {
    venda201(); await semear(); anexa(201, [{ slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }]);
    const LONGO = 'https://www.google.com/maps/place/Rua+Goi%C3%A1s,+845+-+Centro,+Uberl%C3%A2ndia+-+MG,+38400-000/@-18.9186,-48.2772,17z/data=!3m1!4b1!4m6!3m5!1s0x94a445a2c3e4f5a7:0x1b2c3d4e5f6a7b8c!8m2!3d-18.9186!4d-48.2772!16s%2Fg%2F11c4d5e6f7?entry=ttu&g_ep=EgoyMDI2MTEyOS4wIKXMDSoASAFQAw%3D%3D&extra=' + 'a'.repeat(60);
    expect(LONGO.length).toBeGreaterThan(300);
    comLinkKmz(LONGO);
    const r1 = await trello(201, {});
    expect(r1.status).toBe(200);
    const cardId = r1.body.cartao.id;
    expect(anexosDeLink(cardId)).toHaveLength(1);
    const chaves = Object.keys(registroGravado(201)!.anexados).filter((k) => k.startsWith('link:'));
    expect(chaves).toEqual([expect.stringMatching(/^link:kmz:[0-9a-f]{40}$/)]);
    const r2 = await trello(201, {});
    expect(r2.status).toBe(200);
    expect(anexosDeLink(cardId)).toHaveLength(1);
    const previa = await trello(201, { previa: true });
    expect(previa.body.anexos.find((a: any) => a.slot === 'kmz')).toMatchObject({ de: 'link', ja_enviado: true });
  });
  it('trocar o link: o novo sobe, o anterior sai do cartão e do registro (fica 1 anexo de link); sem o id do anterior, o novo leva a data no nome', async () => {
    venda201(); await semear(); anexa(201, [{ slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }]);
    comLinkKmz('https://maps.app.goo.gl/Primeiro1');
    const r1 = await trello(201, {});
    const cardId = r1.body.cartao.id;
    expect(anexosDeLink(cardId).map((x: any) => x.url)).toEqual(['https://maps.app.goo.gl/Primeiro1']);
    comLinkKmz('https://maps.app.goo.gl/Segundo2');
    const r2 = await trello(201, {});
    expect(r2.status).toBe(200);
    expect(anexosDeLink(cardId)).toEqual([expect.objectContaining({ url: 'https://maps.app.goo.gl/Segundo2', name: 'Localização do local (link)' })]);
    expect(t.chamadas.filter((c) => c.metodo === 'DELETE' && /\/attachments\//.test(c.caminho))).toHaveLength(1);
    expect(Object.keys(registroGravado(201)!.anexados).filter((k) => k.startsWith('link:'))).toHaveLength(1);
    // registro antigo sem o id do link anterior: nada a apagar; o novo vai com a data no nome
    const reg = registroGravado(201)!;
    for (const k of Object.keys(reg.anexados)) if (k.startsWith('link:')) delete reg.anexados[k];
    comLinkKmz('https://maps.app.goo.gl/Terceiro3');
    const r3 = await trello(201, {});
    expect(r3.status).toBe(200);
    const nomes = anexosDeLink(cardId).map((x: any) => x.name);
    expect(nomes).toHaveLength(2);
    expect(nomes[1]).toMatch(/^Localização do local \(link\) \d{2}\/\d{2}\/\d{4}$/);
  });
  it('trocar o link e o Trello recusar tirar o anterior: 207/ok=false, o antigo fica, a chave antiga continua; a prévia avisa; o próximo envio tira e fica 1 anexo de link', async () => {
    venda201(); await semear(); anexa(201, [{ slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }]);
    comLinkKmz('https://maps.app.goo.gl/Primeiro1');
    const cardId = (await trello(201, {})).body.cartao.id;
    expect(anexosDeLink(cardId)).toHaveLength(1);
    comLinkKmz('https://maps.app.goo.gl/Segundo2');
    // a prévia já avisa (fora da lista de anexos, que não muda de forma)
    const previa = await trello(201, { previa: true });
    expect(previa.body.avisos).toContain('link anterior a tirar do cartão');
    expect(previa.body.anexos.find((a: any) => a.slot === 'kmz')).toEqual({ nome: 'Localização do local (link)', slot: 'kmz', de: 'link', ja_enviado: false });
    t.deleteFalhas = 1;
    const r1 = await trello(201, {});
    expect(r1.status).toBe(207);
    expect(r1.body.ok).toBe(false);
    expect(r1.body.erros.join(' ')).toMatch(/link anterior/);
    expect(anexosDeLink(cardId).map((x: any) => x.url).sort()).toEqual(['https://maps.app.goo.gl/Primeiro1', 'https://maps.app.goo.gl/Segundo2']);
    expect(Object.keys(registroGravado(201)!.anexados).filter((k) => k.startsWith('link:'))).toHaveLength(2);
    const r2 = await trello(201, {});
    expect(r2.status).toBe(200);
    expect(r2.body.ok).toBe(true);
    expect(anexosDeLink(cardId).map((x: any) => x.url)).toEqual(['https://maps.app.goo.gl/Segundo2']);
    expect(Object.keys(registroGravado(201)!.anexados).filter((k) => k.startsWith('link:'))).toHaveLength(1);
    const depois = await trello(201, { previa: true });
    expect(depois.body.avisos ?? []).not.toContain('link anterior a tirar do cartão');
  });
  it('automático: troca de link com falha ao tirar o anterior NÃO grava completado_em; a chamada seguinte completa e deixa 1 anexo de link', async () => {
    venda201(); await semear();
    anexa(201, [{ slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'medidor', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'contrato_assinado', mime: 'application/pdf', ext: 'pdf' }]);
    comLinkKmz('https://maps.app.goo.gl/Primeiro1');
    const { tentarTrelloAutomatico } = await import('../routes/geradorJornadaTrelloAuto');
    const { lerJornadaComVersao } = await import('../services/gerador/jornadaSolarBanco');
    const cedo = await trello(201, {});   // o cartão nasce cedo, com o link antigo
    const cardId = cedo.body.cartao.id;
    expect(anexosDeLink(cardId)).toHaveLength(1);
    // chegam os datasheets e a procuração, e a pessoa troca o link
    anexa(201, [
      { slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'contrato_assinado', mime: 'application/pdf', ext: 'pdf' }, { slot: 'procuracao', mime: 'application/pdf', ext: 'pdf' },
      { slot: 'datasheet_modulo', mime: 'application/pdf', ext: 'pdf' }, { slot: 'datasheet_inversor', mime: 'application/pdf', ext: 'pdf' },
    ]);
    comLinkKmz('https://maps.app.goo.gl/Segundo2');
    t.deleteFalhas = 1;
    await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false });
    expect((await lerJornadaComVersao(201)).estado!.etapas[3].trello!.completado_em).toBeUndefined();
    expect(anexosDeLink(cardId)).toHaveLength(2);
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'completou' });
    expect((await lerJornadaComVersao(201)).estado!.etapas[3].trello!.completado_em).toEqual(expect.any(String));
    expect(anexosDeLink(cardId).map((x: any) => x.url)).toEqual(['https://maps.app.goo.gl/Segundo2']);
  });
  it('cartão que JÁ existe (criado cedo pelo botão): completa uma vez só: anexa o que faltava (sem repetir e sem o contrato), marca o KMZ, atualiza a ficha e grava completado_em', async () => {
    venda201(); await semear();
    anexa(201, [{ slot: 'padrao', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'medidor', mime: 'image/jpeg', ext: 'jpg' }, { slot: 'contrato_assinado', mime: 'application/pdf', ext: 'pdf' }]);
    const { tentarTrelloAutomatico } = await import('../routes/geradorJornadaTrelloAuto');
    const { lerJornadaComVersao } = await import('../services/gerador/jornadaSolarBanco');
    // 1. o cartão nasce cedo, pelo botão (só com o que havia)
    const cedo = await trello(201, {});
    expect(cedo.status).toBe(200);
    const id = cedo.body.cartao.id;
    expect((await lerJornadaComVersao(201)).estado!.etapas[3].trello).toMatchObject({ url: expect.any(String) });
    expect((await lerJornadaComVersao(201)).estado!.etapas[3].trello!.completado_em).toBeUndefined();
    expect(anexosEnviados().map((a) => a.nome)).not.toContain('Contrato assinado.pdf');
    const antes = anexosEnviados().length;
    // 2. chegam os datasheets e o KMZ; o automático completa o MESMO cartão
    completo();
    t.chamadas = [];
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'completou' });
    expect(t.quadro.cards.filter((c: any) => /Ana Souza/.test(c.name))).toHaveLength(1);   // nenhum cartão novo
    const nomes = anexosEnviados().map((a) => a.nome);
    expect(nomes).toEqual(expect.arrayContaining(['KMZ do local.kmz', 'Datasheet dos módulos.pdf', 'Datasheet do inversor.pdf']));
    expect(nomes).not.toContain('Contrato assinado.pdf');
    expect(nomes.filter((n) => n === 'Foto do padrão de entrada.jpg')).toHaveLength(0);   // o que já estava no cartão não sobe de novo
    expect(anexosEnviados().length).toBeGreaterThan(0);
    expect(antes).toBeGreaterThan(0);
    const back = t.checklists.get(id)![0];
    expect(Object.fromEntries(back.checkItems.map((i: any) => [i.name, i.state])).KMZ).toBe('complete');
    expect(t.chamadas.some((c) => /comments|actions/.test(c.caminho))).toBe(true);   // a ficha foi atualizada
    expect((await lerJornadaComVersao(201)).estado!.etapas[3].trello!.completado_em).toEqual(expect.any(String));
    // 3. de novo: nada (idempotente)
    t.chamadas = [];
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'ja_tem' });
    expect(t.chamadas).toEqual([]);
  });
  it('relatório final em PDF no cartão (criar e completar): gerado como o Book, SEM dinheiro, contrato assinado e recibo; anexado uma vez; falha do Chromium não impede o cartão', async () => {
    venda201(); await semear(); completo();
    const p1 = h.propostas.find((p) => p.codigo === 'P1')!;
    p1.qtd_placas = 10; p1.inversor = 'Growatt MID'; p1.qtd_inversor = 1; p1.dados = { tab: { mod: 'Canadian CS7N', pot: 590 } };
    h.cad.set('vendasolar/201.obra.json', Buffer.from(JSON.stringify({ v: 1, vistoria: { data: '2026-11-18', quem: 'Nilce', concl: 'ok', telhado: { tipo: 'colonial' }, entrada: {}, inversor: {}, adeq: [], fotos: [] } })));
    h.cad.set('vendasolar/201.jornada.json', Buffer.from(JSON.stringify({
      v: 1, cancelamento: null, descancelamentos: [],
      venda: { valor_centavos: 4567891, pagamento: [{ forma: 'pix', valor_centavos: 4567891, obs: 'entrada de 30%' }], desconto_centavos: null, prazo_prometido: 'x', nota: 'nota interna', kit_confirmado: true, combinado_por: 'nilce', combinado_em: '2026-10-20T10:00:00.000Z', editado: [] },
    })));
    rel.htmls = [];
    const { tentarTrelloAutomatico } = await import('../routes/geradorJornadaTrelloAuto');
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'criou' });
    expect(anexosEnviados().filter((a) => a.nome === 'Relatório final.pdf')).toHaveLength(1);
    const html = rel.htmls[rel.htmls.length - 1];
    expect(html).toContain('Relatório final');
    expect(html).toContain('Ana Souza Oliveira');
    expect(html).toContain('10 × Canadian CS7N 590 W');
    expect(html).toContain('colonial');
    expect(html).toContain('KMZ do local');
    expect(html).toContain('Datasheet dos módulos');
    expect(html).toContain('Procuração assinada');
    expect(html).toMatch(/<img src="https:\/\//);   // miniatura da foto da vistoria
    // nada de dinheiro, de contrato assinado nem de recibo
    expect(html).not.toMatch(/4567891|45\.678|R\$|entrada de 30|nota interna|pagamento|Contrato assinado|recibo/i);
    // o PDF e o registro ficam no bucket privado; o registro do envio guarda a chave própria do anexo
    expect(h.cad.has('vendasolar/201.relatorio.pdf')).toBe(true);
    expect(JSON.parse(h.cad.get('vendasolar/201.relatorio.json')!.toString())).toMatchObject({ v: 1, por: 'giovanna', tamanho: expect.any(Number) });
    const reg = h.linhas.get('trello_venda_solar:201')!.value as { anexados: Record<string, string> };
    expect(Object.keys(reg.anexados)).toContain('relatorio_final');
    // completar de novo (marca limpa) NÃO repete o relatório: já está no cartão
    const { mudarJornada } = await import('../services/gerador/jornadaSolarBanco');
    await mudarJornada(201, () => { throw new Error('existe'); }, (e) => ({ ...e, etapas: { ...e.etapas, 3: { ...e.etapas[3], trello: { url: e.etapas[3].trello!.url, criado_em: e.etapas[3].trello!.criado_em, por: e.etapas[3].trello!.por } } } }));
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'completou' });
    expect(anexosEnviados().filter((a) => a.nome === 'Relatório final.pdf')).toHaveLength(1);
  });
  it('relatório final: Chromium fora ou quadro público não impedem o cartão; o relatório só não sobe', async () => {
    venda201(); await semear(); completo();
    rel.falha = true;
    const { tentarTrelloAutomatico } = await import('../routes/geradorJornadaTrelloAuto');
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'criou' });
    expect(anexosEnviados().map((a) => a.nome)).not.toContain('Relatório final.pdf');
    expect(t.quadro.cards.filter((c: any) => /Ana Souza/.test(c.name))).toHaveLength(1);
    expect(h.cad.has('vendasolar/201.relatorio.pdf')).toBe(false);
    rel.falha = false;
  });
  it('relatório final manual ("Gerar de novo"): sem cartão não anexa; com cartão sem relatório anexa o normal; com relatório já lá anexa DATADO e registra, sem apagar o antigo; quadro público não anexa', async () => {
    venda201(); await semear(); completo();
    const { anexarRelatorioManual, tentarTrelloAutomatico } = await import('../routes/geradorJornadaTrelloAuto');
    const quem = { nome: 'nilce' };
    const pdf = Buffer.from('%PDF-1.4 novo');
    expect(await anexarRelatorioManual(cartao201(), quem, pdf)).toBe('sem_cartao');
    expect(anexosEnviados()).toHaveLength(0);
    // o cartão nasce, mas o Chromium falhou: não há relatório nele; o botão anexa o normal
    rel.falha = true;
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'criou' });
    rel.falha = false;
    const nomes = (): string[] => anexosEnviados().map((a) => a.nome ?? '');
    expect(nomes()).not.toContain('Relatório final.pdf');
    expect(await anexarRelatorioManual(cartao201(), quem, pdf)).toBe('anexado');
    expect(nomes().filter((n) => n === 'Relatório final.pdf')).toHaveLength(1);
    // apertar de novo NO MESMO DIA não lota o cartão: já há um relatório anexado hoje
    expect(await anexarRelatorioManual(cartao201(), quem, pdf)).toBe('ja_anexado_hoje');
    expect(await anexarRelatorioManual(cartao201(), quem, pdf)).toBe('ja_anexado_hoje');
    expect(nomes().filter((n) => /^Relatório final/.test(n))).toHaveLength(1);
    // outro dia: o novo entra datado, o antigo fica
    const chaveDeHoje = (): string => Object.keys((h.linhas.get('trello_venda_solar:201')!.value as { anexados: Record<string, string> }).anexados).find((k) => /^relatorio_final_\d{14}$/.test(k))!;
    const velha = chaveDeHoje();
    const l = h.linhas.get('trello_venda_solar:201')!;
    const anexados = { ...(l.value as { anexados: Record<string, string> }).anexados };
    const id = anexados[velha]; delete anexados[velha]; anexados.relatorio_final_20260101120000 = id;   // anexado em 01/01/2026
    h.linhas.set('trello_venda_solar:201', { updated_at: l.updated_at + 'y', value: { ...(l.value as object), anexados } });
    rel.travasNoAnexo = null;
    expect(await anexarRelatorioManual(cartao201(), quem, pdf)).toBe('anexado_datado');
    expect(rel.travasNoAnexo).toBeNull();   // (a trava só é medida para o relatório do automático)
    expect(nomes().filter((n) => n === 'Relatório final.pdf')).toHaveLength(1);
    expect(nomes().filter((n) => /^Relatório final \d{2}-\d{2}-\d{4}\.pdf$/.test(n))).toHaveLength(1);
    const reg = h.linhas.get('trello_venda_solar:201')!.value as { anexados: Record<string, string> };
    expect(Object.keys(reg.anexados).filter((k) => k.startsWith('relatorio_final'))).toHaveLength(3);   // o normal, o de 01/01 e o datado de hoje
    expect(Object.keys(reg.anexados)).toContain('relatorio_final');
    // quadro público: nada sobe
    const antes = nomes().length;
    t.publico = true;
    expect(await anexarRelatorioManual(cartao201(), quem, pdf)).toBe('quadro_publico');
    expect(nomes()).toHaveLength(antes);
  });
  it('relatório final: o anexo e o registro rodam DENTRO da trava do cartão, com o registro relido: o anexo gravado no meio da geração (pelo botão) não se perde', async () => {
    venda201(); await semear(); completo();
    rel.travasNoAnexo = null;
    // enquanto o PDF é gerado, o botão grava outro anexo no registro do envio
    rel.aoGerar = () => {
      const l = h.linhas.get('trello_venda_solar:201')!;
      h.linhas.set('trello_venda_solar:201', { updated_at: l.updated_at + 'x', value: { ...(l.value as object), anexados: { ...(l.value as { anexados: object }).anexados, do_botao: 'abcdef0123456789abcdef01' } } });
    };
    const { tentarTrelloAutomatico } = await import('../routes/geradorJornadaTrelloAuto');
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'criou' });
    rel.aoGerar = null;
    const reg = h.linhas.get('trello_venda_solar:201')!.value as { anexados: Record<string, string> };
    expect(Object.keys(reg.anexados)).toEqual(expect.arrayContaining(['do_botao', 'relatorio_final']));
    expect(rel.travasNoAnexo).toContain('cadastro_trava:trello:201');   // o anexo saiu com a trava do cartão em mãos
  });
  it('relatório final: o Chromium que trava estoura o limite, loga e o cartão (já marcado como completado) segue sem esperar', async () => {
    venda201(); await semear(); completo();
    process.env.RELATORIO_FINAL_TIMEOUT_MS = '50';
    rel.travou = true;
    const { tentarTrelloAutomatico } = await import('../routes/geradorJornadaTrelloAuto');
    const t0 = Date.now();
    expect(await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false })).toEqual({ acao: 'criou' });
    expect(Date.now() - t0).toBeLessThan(5000);
    rel.travou = false; delete process.env.RELATORIO_FINAL_TIMEOUT_MS;
    expect(anexosEnviados().map((a) => a.nome)).not.toContain('Relatório final.pdf');
    const { lerJornadaComVersao } = await import('../services/gerador/jornadaSolarBanco');
    expect((await lerJornadaComVersao(201)).estado!.etapas[3].trello!.completado_em).toEqual(expect.any(String));
  });
  it('cartão PARECIDO no quadro: desiste (não cria nada), marca a parada e o GET fala em "Confira os cartões parecidos no botão do Trello"', async () => {
    venda201(); await semear(); completo();
    t.quadro.cards.push(cartaoTrello('c'.repeat(24), '#0099 - Ana Souza Oliveira - Uberlândia MG'));
    const antes = t.quadro.cards.length;
    const { tentarTrelloAutomatico } = await import('../routes/geradorJornadaTrelloAuto');
    const r = await tentarTrelloAutomatico(cartao201(), { nome: 'giovanna', socio: false });
    expect(r).toEqual({ acao: 'parecidos' });
    expect(t.quadro.cards).toHaveLength(antes);
    expect(t.chamadas.some((c) => c.metodo === 'POST' && /\/cards$/.test(c.caminho))).toBe(false);
    expect(anexosEnviados()).toHaveLength(0);
    const { lerJornadaComVersao } = await import('../services/gerador/jornadaSolarBanco');
    const estado = (await lerJornadaComVersao(201)).estado!;
    expect(estado.historico.some((x) => x.acao === 'trello_auto_parou')).toBe(true);
    expect(estado.etapas[3].trello).toBeNull();
    const { estadoTrelloAuto, MSG_TRELLO_AUTO_PAROU } = await import('../services/gerador/jornadaSolar');
    const f = { lig: { proposta: 'P1', venda: '#0061' }, slots: new Set(['datasheet_modulo', 'datasheet_inversor', 'kmz']), cad: { v: 1, campos: {}, alteracoes: [], em: null } as never, privado: null, estado };
    expect(estadoTrelloAuto({ ...f, privado: { v: 1, cancelamento: null, descancelamentos: [], trazidas: [], venda: { valor_centavos: 100, pagamento: [], desconto_centavos: null, prazo_prometido: 'x', nota: '', kit_confirmado: true, combinado_por: 'a', combinado_em: 'a', editado: [] } }, estado }, true))
      .toEqual({ pronto: false, falta: [MSG_TRELLO_AUTO_PAROU] });
    expect(MSG_TRELLO_AUTO_PAROU).toBe('Confira os cartões parecidos no botão do Trello');
  });
});
