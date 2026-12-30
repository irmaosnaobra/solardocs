import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';

// Documentos por empresa parceira da NEXUS (linha `parceiro`, código = id de `nexus_parceiros`): rotas com o login, o
// banco e o Storage simulados. Empresas, CNPJ e pessoas inventados.

type Obj = { size: number; contentType: string; conteudo: Buffer };
const h = vi.hoisted(() => ({
  objetos: new Map<string, Obj>(),
  buckets: new Map<string, Record<string, unknown>>(),
  removidos: [] as string[],
}));

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => {
  const { supabase } = await import('./_bancoFalso');
  const naoExiste = { data: null, error: { message: 'Object not found', statusCode: '404' } };
  const storage = {
    getBucket: async (n: string) => (h.buckets.has(n) ? { data: h.buckets.get(n), error: null } : { data: null, error: { message: 'Bucket not found', statusCode: '404' } }),
    createBucket: async (n: string, o: Record<string, unknown>) => {
      h.buckets.set(n, { public: !!o.public, file_size_limit: o.fileSizeLimit, allowed_mime_types: o.allowedMimeTypes });
      return { data: {}, error: null };
    },
    updateBucket: async () => ({ data: {}, error: null }),
    from: (bucket: string) => {
      const k = (p: string) => `${bucket}/${p}`;
      return {
        createSignedUploadUrl: async (p: string) => ({ data: { signedUrl: 'https://up.test/u', token: 'tok-1', path: p }, error: null }),
        createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://bytes.test/${encodeURIComponent(k(p))}` }, error: null }),
        createSignedUrls: async (ps: string[]) => ({ data: ps.map((p) => ({ path: p, signedUrl: `https://docs.test/${p}`, error: null })), error: null }),
        info: async (p: string) => {
          const o = h.objetos.get(k(p));
          return o ? { data: { size: o.size, contentType: o.contentType }, error: null } : naoExiste;
        },
        download: async (p: string) => {
          const o = h.objetos.get(k(p));
          return o ? { data: new Blob([new Uint8Array(o.conteudo)]), error: null } : naoExiste;
        },
        upload: async (p: string, corpo: Buffer) => {
          h.objetos.set(k(p), { size: corpo.length, contentType: 'application/json', conteudo: corpo });
          return { data: {}, error: null };
        },
        remove: async (ps: string[]) => { for (const p of ps) { h.objetos.delete(k(p)); h.removidos.push(p); } return { data: [], error: null }; },
      };
    },
  };
  return { supabase: { ...supabase, storage } };
});
vi.mock('../utils/supabaseGerador', async () => {
  const { supabase } = await import('./_bancoFalso');   // as tabelas do Gerador moram no mesmo banco falso (os nomes não se repetem)
  return {
    geradorComServiceKey: false,
    supabaseGerador: {
      auth: {
        getUser: vi.fn(async (token: string) => {
          const email = ({ tc: 'thiago@irmaosnaobra.app', td: 'diego@irmaosnaobra.app', tn: 'ana@irmaosnaobra.app', tx: 'alguem@exemplo.com' } as Record<string, string>)[token];
          return email
            ? { data: { user: { email, email_confirmed_at: '2026-01-01T00:00:00Z' } }, error: null }
            : { data: { user: null }, error: { message: 'jwt' } };
        }),
      },
      from: supabase.from,
    },
  };
});

import { banco } from './_bancoFalso';
import { mountClientesDocs } from '../routes/geradorClientesDocs';
import { mountNexus } from '../routes/geradorNexus';
import { limparCacheBucketDocs } from '../services/gerador/docsClienteBanco';
import { limparCacheBucketCadastros } from '../services/gerador/cadastroVendaBanco';
import { resetSondaPortal } from '../services/nexus/repositorio';
import { CATALOGO, codigoDeRota, lerCaminho, novoCaminho } from '../services/gerador/docsCliente';
import { ehEnvioDeDocs } from '../middleware/rateLimiter';
import { signToken } from '../utils/jwt';

const EMPRESA = '0a1b2c3d-1111-4222-8333-444455556666';
const OUTRA = '0a1b2c3d-1111-4222-8333-777788889999';
const INEXISTENTE = '0a1b2c3d-1111-4222-8333-000000000000';
const ADM = '00000000-0000-4000-8000-0000000000a1';
const COMUM = '00000000-0000-4000-8000-0000000000b1';
const ARQ = '00000000-0000-4000-8000-00000000abcd';
const LEAD = '41';          // linha de eletroposto_parceria, lado integrador
const LEAD_PONTO = '42';    // mesma tabela, outro lado
const PDF = Buffer.from('%PDF-1.4 ficticio');

const com = (t: string) => ({ Authorization: `Bearer ${t}` });
const socio = com('tc');
const socio2 = com('td');        // sócio que não é ADM (SOLAR_SOCIOS)
const consultora = com('tn');   // consultora comum, não sócia
const sol = (uid: string) => com(signToken(uid));

function app() {
  const router = Router();
  mountClientesDocs(router);
  mountNexus(router);
  const a = express();
  a.use(express.json());
  a.use('/gerador', router);
  return a;
}
const base = (codigo = EMPRESA, linha = 'parceiro') => `/gerador/clientes/${linha}/${codigo}/docs`;
const chave = (codigo = EMPRESA) => `docs_cliente:parceiro:${codigo}`;
const registro = (codigo = EMPRESA) => banco.linhas('system_state').find((l) => l.key === chave(codigo))?.value as { arquivos: Array<Record<string, any>> } | undefined;
const arquivoFalso = (codigo: string, id: string, linha = 'parceiro') => ({
  id, slot: 'outros', caminho: `${linha}/${codigo}/${id}.pdf`, mime: 'application/pdf', bytes: 10, em: '2026-12-01T00:00:00Z', por: 'thiago',
});
function parceiro(id: string, user_id: string, empresa: string) {
  banco.poe('nexus_parceiros', {
    id, user_id, empresa, cnpj: '11222333000181', cnpj_situacao: 'ativa', cidade: 'Uberlândia', uf: 'MG', status: 'novo',
    perfil_completo_em: null, lead_gerador_id: 'lead-ficticio', carregadores_comprados: 0,
    created_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-01T10:00:00Z',
  });
}

/** O caminho inteiro da tela: pede a URL, "envia" o objeto e registra. */
async function anexar(quem: Record<string, string>, slot = 'contrato_social', codigo = EMPRESA) {
  const u = await request(app()).post(`${base(codigo)}/upload-url`).set(quem).send({ slot, mime: 'application/pdf', bytes: PDF.length });
  expect(u.status).toBe(200);
  h.objetos.set(`fichas-docs/${u.body.caminho}`, { size: PDF.length, contentType: 'application/pdf', conteudo: PDF });
  return request(app()).post(base(codigo)).set(quem).send({ slot, caminho: u.body.caminho });
}

/** Os cinco pedidos da linha, para provar a mesma regra em todos. */
const cinco = (codigo: string) => [
  ['lista', (q: Record<string, string>) => request(app()).get(base(codigo)).set(q)],
  ['url de envio', (q: Record<string, string>) => request(app()).post(`${base(codigo)}/upload-url`).set(q).send({ slot: 'outros', mime: 'application/pdf', bytes: 10 })],
  ['registrar', (q: Record<string, string>) => request(app()).post(base(codigo)).set(q).send({ slot: 'outros', caminho: `parceiro/${codigo}/${ARQ}.pdf` })],
  ['renomear', (q: Record<string, string>) => request(app()).patch(`${base(codigo)}/${ARQ}`).set(q).send({ rotulo: 'Nome novo' })],
  ['remover', (q: Record<string, string>) => request(app()).delete(`${base(codigo)}/${ARQ}`).set(q)],
] as const;

beforeEach(() => {
  banco.reset();
  resetSondaPortal();
  limparCacheBucketDocs();
  limparCacheBucketCadastros();
  h.objetos.clear();
  h.buckets.clear();
  h.removidos.length = 0;
  banco.poe('users', { id: ADM, email: 'dono@exemplo.com', nome: 'dono', is_admin: true });
  banco.poe('users', { id: COMUM, email: 'comum@exemplo.com', nome: 'comum', is_admin: false });
  parceiro(EMPRESA, ADM, 'Empresa Ficticia A');
  parceiro(OUTRA, COMUM, 'Empresa Ficticia B');
  banco.poe('agendamentos', { id: 101, status: 'fechou', created_by: 'lp_eletroposto', vendedor_nome: 'Ana', cliente_nome: 'Cliente Ficticio' });
  const lead = (id: number, lado: string, nome: string) => ({ id, lado, nome, telefone: '5534900000000', cidade: 'Araguari-MG', integrador_atuacao: 'Instalo solar', origem: 'link_direto', created_at: '2026-09-01T10:00:00Z' });
  banco.poe('eletroposto_parceria', lead(41, 'integrador', 'Integrador Ficticio'), lead(42, 'ponto', 'Dono de Ponto Ficticio'));
  // A conferência da assinatura do arquivo lê os primeiros bytes pela URL assinada: aqui não há rede.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new Uint8Array(PDF).buffer })));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('linha parceiro: código, catálogo e caminho', () => {
  it('UUID vale só em parceiro, em minúsculas', () => {
    expect(codigoDeRota('parceiro', EMPRESA)).toBe(EMPRESA);
    expect(codigoDeRota('parceiro', EMPRESA.toUpperCase())).toBe(EMPRESA);
    for (const linha of ['solar', 'eletroposto', 'vendasolar'] as const) expect(codigoDeRota(linha, EMPRESA), linha).toBeNull();
  });

  it('número e UUID malformado são recusados em parceiro', () => {
    const ruins = ['101', '#0057', '', '../x', `${EMPRESA}/..`, `${EMPRESA}/x`, `../${EMPRESA}`, `${EMPRESA}.pdf`, `${EMPRESA}0`,
      EMPRESA.slice(0, -1), EMPRESA.replace('-', '.'), EMPRESA.replace(/-/g, ''), `{${EMPRESA}}`, EMPRESA.replace('0', 'g')];
    for (const r of ruins) expect(codigoDeRota('parceiro', r), r).toBeNull();
  });

  it('as linhas antigas continuam aceitando o que aceitavam', () => {
    expect(codigoDeRota('solar', '#57')).toBe('0057');
    expect(codigoDeRota('eletroposto', '0101')).toBe('101');
    expect(codigoDeRota('vendasolar', '201')).toBe('201');
  });

  it('o catálogo tem os 8 tipos, com os rótulos pedidos', () => {
    expect(CATALOGO.parceiro.map((i) => [i.chave, i.rotulo])).toEqual([
      ['contrato_social', 'Contrato social'],
      ['cartao_cnpj', 'Cartão CNPJ'],
      ['doc_responsavel', 'Documento do responsável'],
      ['comprovante_endereco', 'Comprovante de endereço da empresa'],
      ['contrato_nexus', 'Contrato com a NEXUS'],
      ['certificados', 'Certificados e registros'],
      ['fotos_obras', 'Fotos de obras'],
      ['outros', 'Outros'],
    ]);
    expect(CATALOGO.parceiro.filter((i) => i.varios).map((i) => i.chave)).toEqual(['certificados', 'fotos_obras', 'outros']);
    expect(CATALOGO.parceiro.filter((i) => i.aceita === 'imagem').map((i) => i.chave)).toEqual(['fotos_obras']);
    expect(CATALOGO.parceiro.every((i) => !i.obrigatorio)).toBe(true);
  });

  it('o caminho é parceiro/<uuid>/<uuid> e não se mistura com o das outras linhas', () => {
    const c = novoCaminho('parceiro', EMPRESA, 'application/pdf');
    expect(lerCaminho(c)).toMatchObject({ linha: 'parceiro', codigo: EMPRESA, ext: 'pdf' });
    for (const ruim of [`parceiro/101/${ARQ}.pdf`, `eletroposto/${EMPRESA}/${ARQ}.pdf`, `solar/${EMPRESA}/${ARQ}.pdf`,
      `parceiro/${EMPRESA}/../${ARQ}.pdf`, `parceiro/../${EMPRESA}/${ARQ}.pdf`, `parceiro/${EMPRESA}/x/${ARQ}.pdf`]) {
      expect(lerCaminho(ruim), ruim).toBeNull();
    }
    expect(lerCaminho(`eletroposto/101/${ARQ}.pdf`)).toMatchObject({ linha: 'eletroposto', codigo: '101' });
  });

  it('o envio de parceiro fica fora do limite global, como o das outras linhas', () => {
    expect(ehEnvioDeDocs('POST', `/gerador/clientes/parceiro/${EMPRESA}/docs`)).toBe(true);
    expect(ehEnvioDeDocs('POST', `/gerador/clientes/parceiro/${EMPRESA}/docs/upload-url`)).toBe(true);
    expect(ehEnvioDeDocs('POST', '/gerador/clientes/parceiro/101/docs')).toBe(false);
    expect(ehEnvioDeDocs('POST', `/gerador/clientes/eletroposto/${EMPRESA}/docs`)).toBe(false);
    expect(ehEnvioDeDocs('POST', `/gerador/clientes/parceiro/${EMPRESA}/../docs`)).toBe(false);
  });
});

describe('linha parceiro: quem acessa', () => {
  it('sem login, e-mail de fora e conta comum do SolarDoc não passam em nenhum dos cinco pedidos', async () => {
    banco.poe('system_state', { key: chave(), value: { arquivos: [arquivoFalso(EMPRESA, ARQ)] }, updated_at: '2026-12-01T00:00:00Z' });
    for (const [nome, pede] of cinco(EMPRESA)) {
      expect((await pede({})).status, nome).toBe(401);
      expect((await pede(com('tx'))).status, nome).toBe(403);
      const r = await pede(sol(COMUM));
      expect(r.status, nome).toBe(403);
      expect(r.body.erro, nome).toBe('sem_acesso_adm');
    }
    expect(h.removidos).toEqual([]);
    expect(registro()?.arquivos).toHaveLength(1);
  });

  it('consultora comum (não sócio) recebe 403 nos cinco pedidos, sem mexer em nada', async () => {
    banco.poe('system_state', { key: chave(), value: { arquivos: [arquivoFalso(EMPRESA, ARQ)] }, updated_at: '2026-12-01T00:00:00Z' });
    for (const [nome, pede] of cinco(EMPRESA)) {
      const r = await pede(consultora);
      expect(r.status, nome).toBe(403);
      expect(r.body.erro, nome).toBe('so_socio');
    }
    expect(banco.escritas).toEqual([]);
    expect(h.removidos).toEqual([]);
    expect(h.objetos.size).toBe(0);
    expect(registro()?.arquivos).toHaveLength(1);
  });

  it('sócio passa: os sócios do Gerador e o admin do SolarDoc', async () => {
    for (const q of [socio, socio2, sol(ADM)]) {
      const r = await request(app()).get(base()).set(q);
      expect(r.status).toBe(200);
      expect(r.body.slots.map((s: { chave: string }) => s.chave)).toHaveLength(8);
      expect(r.body).toMatchObject({ ok: true, arquivos: [], pode_remover: true, vinculo: null });
    }
  });

  it('as linhas antigas NÃO passam a aceitar o login do SolarDoc', async () => {
    const r = await request(app()).get(base('101', 'eletroposto')).set(sol(ADM));
    expect(r.status).toBe(401);
    expect((await request(app()).get(base('101', 'eletroposto')).set(socio)).status).toBe(200);
  });

  it('empresa que não existe: 404 nos cinco pedidos, sem criar pasta nem registro', async () => {
    for (const [nome, pede] of cinco(INEXISTENTE)) {
      const r = await pede(socio);
      expect(r.status, nome).toBe(404);
      expect(r.body.error, nome).toBe('Empresa não encontrada.');
    }
    expect(banco.escritas).toEqual([]);
    expect(h.objetos.size).toBe(0);
    expect(h.buckets.size).toBe(0);
  });

  it('falha ao conferir a empresa não libera nada', async () => {
    banco.falhas['nexus_parceiros.select'] = { erro: { code: '57014', message: 'x' } };
    const r = await request(app()).get(base()).set(socio);
    expect(r.status).toBe(502);
    expect(r.body.arquivos).toBeUndefined();
  });

  it('código numérico em parceiro e UUID nas outras linhas: 400', async () => {
    expect((await request(app()).get(base('101')).set(socio)).status).toBe(400);
    expect((await request(app()).get(base(EMPRESA, 'eletroposto')).set(socio)).status).toBe(400);
  });

  it('relatório, link e anexador não existem para parceiro: 400', async () => {
    const pedidos = [
      request(app()).get(`/gerador/clientes/parceiro/${EMPRESA}/relatorio`),
      request(app()).put(`${base()}/link`).send({ slot: 'outros', url: 'https://maps.app.goo.gl/x' }),
      request(app()).delete(`${base()}/link/kmz`),
      request(app()).post(`${base()}/classificar`).send({ ids: [ARQ] }),
      request(app()).post(`${base()}/mover-lote`).send({ itens: [{ id: ARQ, slot: 'outros' }] }),
    ];
    for (const p of pedidos) expect((await p.set(socio)).status).toBe(400);
  });
});

describe('linha parceiro: o ciclo do arquivo', () => {
  it('o sócio anexa, lista, renomeia, move e remove', async () => {
    const reg = await anexar(socio);
    expect(reg.status).toBe(200);
    const id = reg.body.arquivo.id as string;
    expect(registro()!.arquivos[0]).toMatchObject({ slot: 'contrato_social', por: 'thiago' });
    expect(registro()!.arquivos[0]!.caminho).toMatch(new RegExp(`^parceiro/${EMPRESA}/[0-9a-f-]{36}\\.pdf$`));

    expect((await request(app()).get(base()).set(socio)).body.arquivos).toHaveLength(1);
    expect((await request(app()).get(base(OUTRA)).set(socio)).body.arquivos).toEqual([]);

    const ren = await request(app()).patch(`${base()}/${id}`).set(socio).send({ rotulo: 'Contrato de 2026', slot: 'outros' });
    expect(ren.status).toBe(200);
    expect(ren.body.arquivo).toMatchObject({ slot: 'outros', rotulo: 'Contrato de 2026' });

    const caminho = registro()!.arquivos[0]!.caminho as string;
    expect((await request(app()).delete(`${base()}/${id}`).set(socio)).status).toBe(200);
    expect(registro()!.arquivos).toEqual([]);
    expect(h.removidos).toContain(caminho);
  });

  it('os formatos são os de hoje: foto de obra não aceita PDF', async () => {
    const r = await request(app()).post(`${base()}/upload-url`).set(socio).send({ slot: 'fotos_obras', mime: 'application/pdf', bytes: 10 });
    expect(r.status).toBe(400);
  });

  it('caminho de outra empresa no registro é descartado e não pode ser registrado', async () => {
    banco.poe('system_state', { key: chave(), value: { arquivos: [arquivoFalso(OUTRA, ARQ), arquivoFalso('101', ARQ, 'eletroposto')] }, updated_at: '2026-12-01T00:00:00Z' });
    expect((await request(app()).get(base()).set(socio)).body.arquivos).toEqual([]);
    expect((await request(app()).delete(`${base()}/${ARQ}`).set(socio)).status).toBe(404);
    const r = await request(app()).post(base()).set(socio).send({ slot: 'outros', caminho: `parceiro/${OUTRA}/${ARQ}.pdf` });
    expect(r.status).toBe(400);
    expect(h.removidos).toEqual([]);
  });
});

describe('linha integrador (só respondeu o quiz)', () => {
  it('o código é o número da linha; UUID é recusado; o catálogo e o caminho são os da empresa', () => {
    expect(codigoDeRota('integrador', '41')).toBe('41');
    expect(codigoDeRota('integrador', '041')).toBe('41');
    for (const r of [EMPRESA, '0', '#41', '41/..', '../41', '4.1', '1'.repeat(13)]) expect(codigoDeRota('integrador', r), r).toBeNull();
    expect(CATALOGO.integrador).toBe(CATALOGO.parceiro);
    expect(lerCaminho(novoCaminho('integrador', LEAD, 'application/pdf'))).toMatchObject({ linha: 'integrador', codigo: LEAD });
    expect(lerCaminho(`integrador/${EMPRESA}/${ARQ}.pdf`)).toBeNull();
    expect(ehEnvioDeDocs('POST', `/gerador/clientes/integrador/${LEAD}/docs`)).toBe(true);
    expect(ehEnvioDeDocs('POST', `/gerador/clientes/integrador/${EMPRESA}/docs`)).toBe(false);
  });

  it('anexa e lista no bucket integrador/<id>/, sem misturar com as outras linhas', async () => {
    const u = await request(app()).post(`${base(LEAD, 'integrador')}/upload-url`).set(socio).send({ slot: 'cartao_cnpj', mime: 'application/pdf', bytes: PDF.length });
    expect(u.status).toBe(200);
    expect(u.body.caminho).toMatch(new RegExp(`^integrador/${LEAD}/[0-9a-f-]{36}\\.pdf$`));
    h.objetos.set(`fichas-docs/${u.body.caminho}`, { size: PDF.length, contentType: 'application/pdf', conteudo: PDF });
    const r = await request(app()).post(base(LEAD, 'integrador')).set(socio).send({ slot: 'cartao_cnpj', caminho: u.body.caminho });
    expect(r.status).toBe(200);
    expect(banco.linhas('system_state').map((l) => l.key)).toContain(`docs_cliente:integrador:${LEAD}`);
    const g = await request(app()).get(base(LEAD, 'integrador')).set(sol(ADM));
    expect(g.body.arquivos).toHaveLength(1);
    expect(g.body.slots).toHaveLength(8);
    expect((await request(app()).delete(`${base(LEAD, 'integrador')}/${r.body.arquivo.id}`).set(socio)).status).toBe(200);
  });

  it('linha que não existe ou de outro lado: 404 nos cinco pedidos, sem gravar nada', async () => {
    for (const codigo of ['999', LEAD_PONTO]) {
      const pedidos = [
        request(app()).get(base(codigo, 'integrador')),
        request(app()).post(`${base(codigo, 'integrador')}/upload-url`).send({ slot: 'outros', mime: 'application/pdf', bytes: 10 }),
        request(app()).post(base(codigo, 'integrador')).send({ slot: 'outros', caminho: `integrador/${codigo}/${ARQ}.pdf` }),
        request(app()).patch(`${base(codigo, 'integrador')}/${ARQ}`).send({ rotulo: 'x' }),
        request(app()).delete(`${base(codigo, 'integrador')}/${ARQ}`),
      ];
      for (const p of pedidos) expect((await p.set(socio)).status, codigo).toBe(404);
    }
    expect(banco.escritas).toEqual([]);
    expect(h.objetos.size).toBe(0);
  });

  it('consultora comum (não sócio) recebe 403 também na linha do quiz; sócio passa', async () => {
    const pedidos = [
      request(app()).get(base(LEAD, 'integrador')),
      request(app()).post(`${base(LEAD, 'integrador')}/upload-url`).send({ slot: 'outros', mime: 'application/pdf', bytes: 10 }),
      request(app()).post(base(LEAD, 'integrador')).send({ slot: 'outros', caminho: `integrador/${LEAD}/${ARQ}.pdf` }),
      request(app()).patch(`${base(LEAD, 'integrador')}/${ARQ}`).send({ rotulo: 'x' }),
      request(app()).delete(`${base(LEAD, 'integrador')}/${ARQ}`),
    ];
    for (const p of pedidos) {
      const r = await p.set(consultora);
      expect(r.status).toBe(403);
      expect(r.body.erro).toBe('so_socio');
    }
    expect(banco.escritas).toEqual([]);
    expect(h.objetos.size).toBe(0);
    expect((await request(app()).get(base(LEAD, 'integrador')).set(socio2)).status).toBe(200);
  });

  it('quem não é da equipe não entra', async () => {
    expect((await request(app()).get(base(LEAD, 'integrador'))).status).toBe(401);
    expect((await request(app()).get(base(LEAD, 'integrador')).set(com('tx'))).status).toBe(403);
    expect((await request(app()).get(base(LEAD, 'integrador')).set(sol(COMUM))).status).toBe(403);
    expect((await request(app()).get(`/gerador/clientes/integrador/${LEAD}/relatorio`).set(socio)).status).toBe(400);
  });
});

describe('GET /nexus/equipe/integradores', () => {
  const URL_F = '/gerador/nexus/equipe/integradores';
  const PNG = 'data:image/png;base64,iVBORw0KGgo=';

  it('nega quem não é da equipe', async () => {
    for (const q of [URL_F, `${URL_F}?arquivos=${EMPRESA}`]) {
      expect((await request(app()).get(q)).status).toBe(401);
      expect((await request(app()).get(q).set(com('tx'))).status).toBe(403);
      expect((await request(app()).get(q).set(sol(COMUM))).status).toBe(403);
    }
  });

  it('consultora comum (não sócio) recebe 403, na lista e no ?arquivos=; sócio passa', async () => {
    banco.poe('company', { user_id: ADM, nome: 'Empresa Ficticia A', logo_base64: PNG });
    for (const q of [URL_F, `${URL_F}?arquivos=${EMPRESA}`]) {
      const r = await request(app()).get(q).set(consultora);
      expect(r.status, q).toBe(403);
      expect(r.body, q).toEqual({ erro: 'so_socio' });
      for (const s of [socio, socio2, sol(ADM)]) expect((await request(app()).get(q).set(s)).status, q).toBe(200);
    }
  });

  it('junta portal e quiz, soma os documentos e não manda o logo na lista', async () => {
    banco.linhas('nexus_parceiros')[0]!.lead_gerador_id = LEAD;
    banco.poe('company', { user_id: ADM, nome: 'Empresa Ficticia A', whatsapp: '34900000001', logo_base64: PNG });
    banco.poe('system_state', { key: chave(), value: { arquivos: [arquivoFalso(EMPRESA, ARQ)] }, updated_at: '2026-12-01T00:00:00Z' });
    banco.poe('system_state', { key: `docs_cliente:integrador:${LEAD}`, value: { arquivos: [arquivoFalso(LEAD, ARQ, 'integrador')] }, updated_at: '2026-12-01T00:00:00Z' });
    const r = await request(app()).get(URL_F).set(socio);
    expect(r.status).toBe(200);
    expect(r.body.itens).toHaveLength(2);   // a linha de outro lado (ponto) não entra
    const a = r.body.itens.find((i: any) => i.parceiro_id === EMPRESA);
    expect(a).toMatchObject({ fonte: 'portal+quiz', lead_id: LEAD, docs_total: 2, telefone: '34900000001', responsavel: 'dono' });
    expect(a.portal.arquivos).toEqual([{ tipo: 'logo', nome: 'Logo', url: null }]);
    expect(a).toMatchObject({ juncao: 'lead', docs_lead: [{ lead_id: LEAD, total: 1 }] });
    expect(JSON.stringify(r.body)).not.toContain('base64');
    expect(r.body.resumo).toMatchObject({ total: 2, completos: 0, incompletos: 2, so_quiz: 0, com_documentos: 1 });
  });

  it('as duas leituras paginadas desempatam por id', async () => {
    const pedidos: string[] = [];
    const proto = Object.getPrototypeOf((await import('./_bancoFalso')).supabase.from('x'));
    const original = proto.order;
    const espiao = vi.spyOn(proto, 'order').mockImplementation(function (this: any, col: unknown, o: unknown) {
      pedidos.push(`${this.tabela}:${String(col)}`);
      return original.call(this, col, o);
    });
    try {
      expect((await request(app()).get(URL_F).set(socio)).status).toBe(200);
    } finally {
      espiao.mockRestore();
    }
    for (const t of ['nexus_parceiros', 'eletroposto_parceria']) {
      expect(pedidos.filter((p) => p.startsWith(`${t}:`)), t).toEqual([`${t}:created_at`, `${t}:id`]);
    }
  });

  it('conta os documentos em lotes: o lead de número 120 não se perde', async () => {
    for (let n = 101; n <= 250; n++) banco.poe('eletroposto_parceria', { id: n, lado: 'integrador', nome: `Pessoa ${n}`, created_at: '2026-08-01T10:00:00Z' });
    banco.poe('system_state', { key: 'docs_cliente:integrador:220', value: { arquivos: [arquivoFalso('220', ARQ, 'integrador')] }, updated_at: '2026-12-01T00:00:00Z' });
    const r = await request(app()).get(URL_F).set(socio);
    expect(r.body.itens.find((i: any) => i.lead_id === '220').docs_total).toBe(1);
  });

  it('?arquivos=<parceiro_id> devolve o logo daquela empresa; sem logo, lista vazia; empresa que não existe, 404', async () => {
    banco.poe('company', { user_id: ADM, nome: 'Empresa Ficticia A', logo_base64: PNG });
    expect((await request(app()).get(`${URL_F}?arquivos=${EMPRESA}`).set(socio)).body).toEqual({ arquivos: [{ tipo: 'logo', nome: 'Logo', url: PNG }] });
    expect((await request(app()).get(`${URL_F}?arquivos=${OUTRA}`).set(socio)).body).toEqual({ arquivos: [] });
    expect((await request(app()).get(`${URL_F}?arquivos=${INEXISTENTE}`).set(socio)).status).toBe(404);
    expect((await request(app()).get(`${URL_F}?arquivos=abc`).set(socio)).status).toBe(404);
  });

  it('falha do banco do Gerador é erro, não lista pela metade, e não desliga o portal', async () => {
    banco.falhas['eletroposto_parceria.select'] = { erro: { code: '42P01', message: 'relation does not exist' }, uma: true };
    const r = await request(app()).get(URL_F).set(socio);
    expect(r.status).toBe(500);
    expect(r.body.itens).toBeUndefined();
    expect((await request(app()).get(URL_F).set(socio)).status).toBe(200);
  });
});

describe('lista de empresas para a tela', () => {
  const lista = () => request(app()).get('/gerador/nexus/equipe/parceiros').set(socio);
  const daEmpresa = (body: any, id: string) => body.parceiros.find((p: { id: string }) => p.id === id);

  it('traz os campos da tela e docs_total por empresa', async () => {
    banco.poe('system_state', {
      key: chave(), updated_at: '2026-12-01T00:00:00Z',
      value: { arquivos: [arquivoFalso(EMPRESA, ARQ), arquivoFalso(EMPRESA, '00000000-0000-4000-8000-00000000abce'), arquivoFalso(OUTRA, ARQ)] },
    });
    const r = await lista();
    expect(r.status).toBe(200);
    expect(daEmpresa(r.body, EMPRESA)).toMatchObject({
      id: EMPRESA, empresa: 'Empresa Ficticia A', cnpj: '11222333000181', cnpj_situacao: 'ativa', cidade: 'Uberlândia', uf: 'MG',
      status: 'novo', perfil_completo_em: null, lead_gerador_id: 'lead-ficticio', created_at: '2026-10-01T10:00:00Z', docs_total: 2,
    });
    expect(daEmpresa(r.body, OUTRA).docs_total).toBe(0);
  });

  it('a lista antiga segue aberta à consultora comum', async () => {
    expect((await request(app()).get('/gerador/nexus/equipe/parceiros').set(consultora)).status).toBe(200);
  });

  it('falha ao contar os documentos não derruba a lista: docs_total null', async () => {
    banco.falhas['system_state.select'] = { erro: { code: '57014', message: 'x' } };
    const r = await lista();
    expect(r.status).toBe(200);
    expect(r.body.parceiros).toHaveLength(2);
    expect(daEmpresa(r.body, EMPRESA).docs_total).toBeNull();
  });
});
