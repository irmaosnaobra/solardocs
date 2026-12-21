import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';
import type { EstadoFalso } from './helpers/dbCaixaFalso';

// Rotas da caixa v2 (Fase 1.1, só leitura), com login e bancos simulados. Telefones e textos INVENTADOS.
// Prova: A nunca vê (nem lista, nem abre, nem pela ficha) a conversa de B; `meus` descarta quem o dono ao vivo
// não confirma; `todos` só sócio (e CAIXA_VER_TODOS=equipe abre); sem_dono; paginação; erro de banco = 502
// sem texto do driver; nenhuma escrita; a sync curta nunca derruba a lista.

const h = vi.hoisted(() => ({
  pro: {} as Record<string, Array<Record<string, any>>>,
  ger: {} as Record<string, Array<Record<string, any>>>,
  estado: { fora: false, escritas: 0, tabelasLidas: [] } as EstadoFalso,
  usuarios: {} as Record<string, string>,
  sync: vi.fn(async () => {}),
}));

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../services/caixa/sync', () => ({ tentarSyncCurta: () => h.sync() }));
vi.mock('../utils/supabase', async () => {
  const m = await import('./helpers/dbCaixaFalso');
  return { supabase: m.clienteFalso((t) => h.pro[t] ?? [], h.estado) };
});
vi.mock('../utils/supabaseGerador', async () => {
  const m = await import('./helpers/dbCaixaFalso');
  return {
    geradorComServiceKey: false,
    supabaseGerador: {
      ...m.clienteFalso((t) => h.ger[t] ?? [], h.estado),
      auth: {
        getUser: async (token: string) => {
          const email = h.usuarios[token];
          return email
            ? { data: { user: { email, email_confirmed_at: '2026-01-01T00:00:00Z' } }, error: null }
            : { data: { user: null }, error: { message: 'jwt' } };
        },
      },
    },
  };
});

import { mountCaixaV2 } from '../routes/caixaV2';
import { limparCacheDono, donoAoVivo } from '../services/caixa/donoAoVivo';

const r = Router();
mountCaixaV2(r);
const app = express();
app.use('/gerador', r);

const GIOVANNA = 'Bearer tk-giovanna';
const NILCE = 'Bearer tk-nilce';
const THIAGO = 'Bearer tk-thiago';
const DIEGO = 'Bearer tk-diego';
const FORA = 'Bearer tk-fora';
const ESTRANHO = 'Bearer tk-estranho';
const INST = 'instancia-de-teste';

// chaves (DDD + 8 últimos): 11 8888 000N. Telefones 5511 9 8888 000N.
const MARIA = '1188880001';   // dono giovanna (A)
const JOAO = '1188880002';    // dono nilce (B)
const SEMDONO = '1188880003'; // card de quem saiu da equipe
const CONFLITO = '1188880004';// cards de dois donos
const VELHA = '1188880005';   // dica = giovanna, mas ao vivo o card é da nilce
const SEGREDO = 'segredo-do-joao-xyz';

const p2 = (n: number): string => String(n).padStart(2, '0');
const conversa = (n: number, o: Record<string, unknown>) => ({
  chave: `11888800${p2(n)}`, instancia: INST, telefone: `55119888800${p2(n)}`, nome: `Cliente ${n}`,
  ultima_msg_id: 100 + n, ultima_msg_em: `2026-12-20T${10 + n}:00:00.000Z`, ultima_msg_autor: 'cliente',
  ultima_msg_trecho: `trecho ${n}`, ultima_do_cliente_em: `2026-12-20T${10 + n}:00:00.000Z`,
  sem_resposta_desde: `2026-12-20T${10 + n}:00:00.000Z`, janela_ate: '2026-12-21T12:00:00.000Z', vertical: 'solar',
  card_id: String(n), donos_dica: [] as string[], dono_dica_em: null, ...o,
});
const card = (n: number, vendedor: string, o: Record<string, unknown> = {}) => ({
  id: n, vendedor_nome: vendedor, cliente_telefone: `55119888800${p2(n)}`, cliente_nome: `Cliente ${n}`,
  status: 'agendado', quando: '2026-12-22T14:00:00Z', created_at: `2026-12-${10 + n}T10:00:00Z`,
  utm_source: 'meta', utm_campaign: 'camp-teste', observacao: 'obs interna que nao sai', ...o,
});
const msg = (id: number, telefone: string, texto: string, o: Record<string, unknown> = {}) => ({
  id, instancia: INST, telefone, is_group: false, from_me: false, from_api: null, chat_name: 'X', sender_name: null,
  tipo: 'texto', texto, media_url: null, momment: `2026-12-20T10:${String(id % 60).padStart(2, '0')}:00Z`, ...o,
});

let erroConsole: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  process.env.ZAPI_INSTANCE_ID_IO = INST;
  delete process.env.CAIXA_EQUIPE; delete process.env.CAIXA_SOCIOS; delete process.env.CAIXA_VER_TODOS;
  h.usuarios = {
    'tk-giovanna': 'giovanna@irmaosnaobra.app', 'tk-nilce': 'nilce@irmaosnaobra.app', 'tk-thiago': 'thiago@irmaosnaobra.app',
    'tk-fora': 'fulano@irmaosnaobra.app', 'tk-estranho': 'alguem@gmail.com', 'tk-diego': 'diego@irmaosnaobra.app',
  };
  h.pro = {
    caixa_conversa: [
      conversa(1, { donos_dica: ['giovanna'] }),
      conversa(2, { donos_dica: ['nilce'], ultima_msg_trecho: SEGREDO }),
      conversa(3, { donos_dica: [] }),
      conversa(4, { donos_dica: ['giovanna', 'nilce'] }),               // conflito: os dois donos
      conversa(5, { donos_dica: ['giovanna'], vertical: 'eletroposto' }), // dica velha: ao vivo é da nilce
    ],
    caixa_leitura: [], caixa_cursor: [{ instancia: INST, sem_card_contagem: 7 }],
    wa_lid_telefone: [],
    wa_mensagens: [
      msg(1, '5511988880001', 'oi, sou a Maria'),
      msg(2, '5511988880001', 'resposta', { from_me: true, from_api: true }),
      msg(3, '5511988880001', 'e agora?'),
      msg(4, '5511988880002', SEGREDO),
      msg(5, '5511988880002', SEGREDO + ' de novo'),
      msg(6, '5511988880003', 'sem dono aqui'),
    ],
  };
  h.ger = {
    agendamentos: [
      card(1, 'giovanna'), card(2, 'nilce'), card(3, 'ex-funcionario'),
      card(4, 'giovanna', { created_at: '2026-12-01T10:00:00Z' }),
      { ...card(4, 'nilce', { created_at: '2026-12-05T10:00:00Z' }), id: 44, cliente_telefone: '5511988880004' },
      card(5, 'nilce'),
      card(1, 'giovanna', { id: 99, status: 'cancelado', vendedor_nome: 'nilce', cliente_telefone: '5511988880001' }),
    ],
    leads_meta: [{
      lead_id: 'l1', agendado_id: 1,
      field_data: [
        { name: 'Pontos', values: ['82'] }, { name: 'Consumo', values: ['R$ 450'] },
        { name: 'CPF', values: ['12345678901'] }, { name: 'Endereço', values: ['Rua das Flores 10'] },
        { name: 'Cidade', values: ['Uberlândia'] }, { name: 'whatsapp_number', values: ['5511988880001'] },
        { name: 'Anotacao', values: ['x'.repeat(300)] }, { name: 'Foto', values: ['https://exemplo.test/conta.jpg'] },
      ],
    }],
  };
  h.estado.fora = false; h.estado.escritas = 0; h.estado.tabelasLidas = [];
  h.sync = vi.fn(async () => {});
  limparCacheDono();
  erroConsole = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { erroConsole.mockRestore(); });

const get = (url: string, token?: string) => {
  const t = request(app).get(url);
  return token ? t.set('Authorization', token) : t;
};
const chaves = (res: { body: { itens: Array<{ chave: string }> } }) => res.body.itens.map((i) => i.chave);
/** Nunca aparecem para quem não é sócio: a dica, a lista de donos e o aviso de conflito. */
const CAMPOS_RESERVADOS = ['donos_dica', 'dono_dica', '"donos"', '"conflito"'];
const ROTAS = [
  '/gerador/caixa/v2/conversas', `/gerador/caixa/v2/conversa/${MARIA}`, `/gerador/caixa/v2/ficha/${MARIA}`, '/gerador/caixa/v2/contadores',
];

describe('travas das 4 rotas', () => {
  it.each(ROTAS)('%s: sem token 401 (sem cache), conta de fora 403, fora da equipe 403', async (url) => {
    const sem = await get(url);
    expect(sem.status).toBe(401);
    expect(sem.headers['cache-control']).toBe('no-store');
    expect((await get(url, ESTRANHO)).status).toBe(403);
    expect((await get(url, FORA)).status).toBe(403);
  });
  it('só aceita GET', async () => {
    for (const url of ROTAS) {
      expect((await request(app).post(url).set('Authorization', THIAGO)).status).toBe(404);
      expect((await request(app).delete(url).set('Authorization', THIAGO)).status).toBe(404);
    }
  });
  it('resposta autorizada sai sem cache', async () => {
    const res = await get('/gerador/caixa/v2/conversas', GIOVANNA);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('A x B: conversa de B nunca chega em A', () => {
  it('lista "meus" da Giovanna: as dela (inclui o conflito em que ela é dona) e o item de dica velha é descartado ao vivo', async () => {
    const res = await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA);
    expect(res.status).toBe(200);
    expect(chaves(res)).toEqual([CONFLITO, MARIA]);             // JOAO é da Nilce; VELHA cai fora
    expect(chaves(res)).not.toContain(VELHA);                   // dica = giovanna, ao vivo = nilce
    expect(JSON.stringify(res.body)).not.toContain(SEGREDO);
    expect(res.body.itens.find((i: { chave: string }) => i.chave === MARIA)).toMatchObject({ chave: MARIA, dono: 'giovanna', telefone_fmt: '(11) 98888-0001', vertical: 'solar' });
  });
  it('"meus" da Nilce: a dela e o conflito em que ela é dona; a de dica velha (dica giovanna) não entra: a dica só filtra', async () => {
    const res = await get('/gerador/caixa/v2/conversas?visao=meus', NILCE);
    expect(chaves(res)).toEqual([CONFLITO, JOAO]);              // VELHA tem dica giovanna: não entra na lista da Nilce
  });
  it('Giovanna não abre o histórico de B: 403, sem corpo de mensagem', async () => {
    const res = await get(`/gerador/caixa/v2/conversa/${JOAO}`, GIOVANNA);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain(SEGREDO);
    expect(JSON.stringify(res.body)).not.toContain('Cliente 2');
  });
  it('Giovanna não abre a ficha de B: 403', async () => {
    const res = await get(`/gerador/caixa/v2/ficha/${JOAO}`, GIOVANNA);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain('Cliente 2');
  });
  it('a dica velha NÃO autoriza: VELHA tem dica giovanna, mas ao vivo é da nilce: 403 para a Giovanna', async () => {
    expect((await get(`/gerador/caixa/v2/conversa/${VELHA}`, GIOVANNA)).status).toBe(403);
    expect((await get(`/gerador/caixa/v2/ficha/${VELHA}`, GIOVANNA)).status).toBe(403);
    expect((await get(`/gerador/caixa/v2/conversa/${VELHA}`, NILCE)).status).toBe(200);
  });
  it('conversa de outro e conversa que não existe respondem IGUAL (não diz se existe)', async () => {
    const dele = await get(`/gerador/caixa/v2/conversa/${JOAO}`, GIOVANNA);
    const nada = await get('/gerador/caixa/v2/conversa/1199999999', GIOVANNA);
    expect(nada.status).toBe(403);
    expect(nada.body).toEqual(dele.body);
    const f1 = await get(`/gerador/caixa/v2/ficha/${JOAO}`, GIOVANNA);
    const f2 = await get('/gerador/caixa/v2/ficha/1199999999', GIOVANNA);
    expect(f2.status).toBe(403);
    expect(f2.body).toEqual(f1.body);
  });
  it('o dono ABRE a dele (histórico e ficha) e o sócio abre a de qualquer um', async () => {
    const m = await get(`/gerador/caixa/v2/conversa/${MARIA}`, GIOVANNA);
    expect(m.status).toBe(200);
    expect(m.body.mensagens.map((x: { texto: string }) => x.texto)).toEqual(['oi, sou a Maria', 'resposta', 'e agora?']);
    expect(m.body.mensagens[1].autor).toBe('robo');
    expect((await get(`/gerador/caixa/v2/ficha/${MARIA}`, GIOVANNA)).status).toBe(200);
    const j = await get(`/gerador/caixa/v2/conversa/${JOAO}`, THIAGO);
    expect(j.status).toBe(200);
    expect(JSON.stringify(j.body)).toContain(SEGREDO);
    expect((await get(`/gerador/caixa/v2/ficha/${JOAO}`, THIAGO)).status).toBe(200);
  });
  it('conversa fora da lista branca (sem linha em caixa_conversa) é 403 até para o sócio', async () => {
    h.pro.wa_mensagens.push(msg(50, '5511977770000', 'conversa de quem nao tem card'));
    expect((await get('/gerador/caixa/v2/conversa/1177770000', THIAGO)).status).toBe(403);
  });
  it('chave inválida: 400', async () => {
    expect((await get('/gerador/caixa/v2/conversa/abc', GIOVANNA)).status).toBe(400);
  });
  it('nenhum corpo de resposta da Giovanna contém o texto de B, em nenhuma rota ou visão', async () => {
    const urls = ['/gerador/caixa/v2/conversas?visao=meus', '/gerador/caixa/v2/conversas?visao=sem_dono',
      `/gerador/caixa/v2/conversa/${MARIA}`, `/gerador/caixa/v2/ficha/${MARIA}`, '/gerador/caixa/v2/contadores',
      `/gerador/caixa/v2/conversa/${JOAO}`, `/gerador/caixa/v2/ficha/${JOAO}`, `/gerador/caixa/v2/conversa/${VELHA}`];
    for (const u of urls) expect(JSON.stringify((await get(u, GIOVANNA)).body)).not.toContain(SEGREDO);
  });
});

describe('visões', () => {
  it('sem_dono: só quem saiu da equipe (conflito NÃO é sem dono); a equipe abre', async () => {
    const res = await get('/gerador/caixa/v2/conversas?visao=sem_dono', GIOVANNA);
    expect(res.status).toBe(200);
    expect(chaves(res)).toEqual([SEMDONO]);
    expect((await get(`/gerador/caixa/v2/conversa/${SEMDONO}`, GIOVANNA)).status).toBe(200);
    expect((await get(`/gerador/caixa/v2/ficha/${CONFLITO}`, NILCE)).status).toBe(200);
  });
  it('todos: consultor comum 403; sócio vê as 5 em ordem da mais recente', async () => {
    expect((await get('/gerador/caixa/v2/conversas?visao=todos', GIOVANNA)).status).toBe(403);
    const res = await get('/gerador/caixa/v2/conversas?visao=todos', THIAGO);
    expect(res.status).toBe(200);
    expect(chaves(res)).toEqual(['1188880005', '1188880004', '1188880003', '1188880002', '1188880001']);
    expect(res.body.itens.find((i: { chave: string }) => i.chave === JOAO).dono).toBe('nilce');
    expect(res.body.proximo_cursor).toBeNull();
  });
  it('CAIXA_VER_TODOS=equipe abre "todos" e a conversa de qualquer um para a equipe', async () => {
    process.env.CAIXA_VER_TODOS = 'equipe';
    expect((await get('/gerador/caixa/v2/conversas?visao=todos', GIOVANNA)).status).toBe(200);
    expect((await get(`/gerador/caixa/v2/conversa/${JOAO}`, GIOVANNA)).status).toBe(200);
  });
  it('CAIXA_SOCIOS troca quem é sócio', async () => {
    process.env.CAIXA_SOCIOS = 'nilce';
    expect((await get('/gerador/caixa/v2/conversas?visao=todos', NILCE)).status).toBe(200);
    expect((await get('/gerador/caixa/v2/conversas?visao=todos', THIAGO)).status).toBe(403);
  });
  it('filtro de vertical e parâmetros inválidos', async () => {
    const el = await get('/gerador/caixa/v2/conversas?visao=todos&vertical=eletroposto', THIAGO);
    expect(chaves(el)).toEqual([VELHA]);
    expect((await get('/gerador/caixa/v2/conversas?visao=xyz', THIAGO)).status).toBe(400);
    expect((await get('/gerador/caixa/v2/conversas?vertical=outro', THIAGO)).status).toBe(400);
    expect((await get('/gerador/caixa/v2/conversas?cursor=lixo', THIAGO)).status).toBe(400);
  });
  it('a lista nunca traz a dica: o dono mostrado é o ao vivo', async () => {
    const res = await get('/gerador/caixa/v2/conversas?visao=todos', THIAGO);
    const v = res.body.itens.find((i: { chave: string }) => i.chave === VELHA);
    expect(v.dono).toBe('nilce');
    const txt = JSON.stringify(res.body);   // THIAGO é sócio: vê o conflito (há um no conjunto), mas a dica nunca sai
    expect(txt).not.toContain('dono_dica');
    expect(txt).not.toContain('donos_dica');
    expect(txt).toContain('"conflito":true');
    const comum = JSON.stringify((await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA)).body);
    for (const campo of CAMPOS_RESERVADOS) expect(comum).not.toContain(campo);   // consultor comum: nada disso
  });
  it('não lidas: 1 quando o cliente foi o último e nada foi lido; 0 depois da leitura', async () => {
    const a = await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA);
    const de = (r: { body: { itens: Array<{ chave: string; nao_lidas: number }> } }) => r.body.itens.find((i) => i.chave === MARIA)!.nao_lidas;
    expect(de(a)).toBe(1);
    h.pro.caixa_leitura.push({ consultor: 'giovanna', chave: MARIA, lida_ate_id: 101 });
    const b = await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA);
    expect(de(b)).toBe(0);
  });
});

describe('paginação', () => {
  it('lista "todos" com limite=2: percorre tudo por cursor, sem repetir nem perder', async () => {
    const vistas: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 6; i++) {
      const url: string = `/gerador/caixa/v2/conversas?visao=todos&limite=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const res = await get(url, THIAGO);
      expect(res.status).toBe(200);
      vistas.push(...chaves(res));
      cursor = res.body.proximo_cursor;
      if (!cursor) break;
    }
    expect(vistas).toEqual(['1188880005', '1188880004', '1188880003', '1188880002', '1188880001']);
  });
  it('"meus" com descarte: limite=1 ainda acha as dela mais adiante (varre os descartados)', async () => {
    h.ger.agendamentos.push(card(6, 'giovanna'));
    h.pro.caixa_conversa.push(conversa(6, { donos_dica: ['giovanna'], ultima_msg_em: '2026-12-19T09:00:00.000Z' }));
    const vistas: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 6; i++) {
      const res: any = await get(`/gerador/caixa/v2/conversas?visao=meus&limite=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, GIOVANNA);
      vistas.push(...chaves(res));
      cursor = res.body.proximo_cursor;
      if (!cursor) break;
    }
    expect(vistas).toEqual([CONFLITO, MARIA, '1188880006']);
  });
  it('histórico: antes=<id> e limite paginam do mais novo para o mais antigo', async () => {
    const p1 = await get(`/gerador/caixa/v2/conversa/${MARIA}?limite=2`, GIOVANNA);
    expect(p1.body.mensagens.map((m: { id: number }) => m.id)).toEqual([2, 3]);
    expect(p1.body.tem_mais).toBe(true);
    expect(p1.body.proximo_antes).toBe(2);
    const p2 = await get(`/gerador/caixa/v2/conversa/${MARIA}?limite=2&antes=${p1.body.proximo_antes}`, GIOVANNA);
    expect(p2.body.mensagens.map((m: { id: number }) => m.id)).toEqual([1]);
    expect(p2.body.tem_mais).toBe(false);
    expect(p2.body.proximo_antes).toBeNull();
    expect((await get(`/gerador/caixa/v2/conversa/${MARIA}?antes=abc`, GIOVANNA)).status).toBe(400);
  });
  it('histórico junta o que veio por LID', async () => {
    h.pro.wa_lid_telefone.push({ lid: '253068247589084', telefone: '5511988880001', chave: MARIA });
    h.pro.wa_mensagens.push(msg(7, '253068247589084', 'digitado no celular', { from_me: true, from_api: false }));
    const res = await get(`/gerador/caixa/v2/conversa/${MARIA}`, GIOVANNA);
    expect(res.body.mensagens.map((m: { id: number }) => m.id)).toEqual([1, 2, 3, 7]);
    expect(res.body.mensagens[3].autor).toBe('equipe');
  });
});

describe('ficha', () => {
  it('traz nome, status, dono ao vivo, horário, utm e só as respostas seguras do quiz', async () => {
    const res = await get(`/gerador/caixa/v2/ficha/${MARIA}`, GIOVANNA);
    expect(res.status).toBe(200);
    const f = res.body.ficha;
    expect(f).toMatchObject({ chave: MARIA, nome: 'Cliente 1', vertical: 'solar', status: 'agendado', dono: 'giovanna', card_id: '1',
      utm: { source: 'meta', campanha: 'camp-teste' } });
    expect(f.respostas).toEqual([
      { campo: 'Pontos', valor: '82' }, { campo: 'Consumo', valor: 'R$ 450' }, { campo: 'Cidade', valor: 'Uberlândia' },
    ]);
    const txt = JSON.stringify(res.body);
    for (const proibido of ['12345678901', 'Rua das Flores', 'conta.jpg', 'obs interna', 'xxxxxxxx']) expect(txt).not.toContain(proibido);
  });
  it('ignora o card cancelado ao achar o dono ao vivo', async () => {
    // O card 99 (cancelado) é da nilce, mas não conta: a Maria segue da Giovanna.
    expect((await get(`/gerador/caixa/v2/conversa/${MARIA}`, GIOVANNA)).status).toBe(200);
  });
});

describe('contadores', () => {
  it('consultor comum: meus e sem_dono, sem todos nem sem_card', async () => {
    const res = await get('/gerador/caixa/v2/contadores', GIOVANNA);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, aproximado: true, meus: 3, sem_dono: 1 });
    expect(res.body).not.toHaveProperty('todos');
    expect(res.body).not.toHaveProperty('sem_card');
  });
  it('sócio: todos e sem_card', async () => {
    const res = await get('/gerador/caixa/v2/contadores', THIAGO);
    expect(res.body).toMatchObject({ todos: 5, sem_card: 7 });
  });
});

describe('erro, escrita e sync', () => {
  it.each(ROTAS.concat(`/gerador/caixa/v2/conversas?visao=todos`))('banco fora em %s: 502 genérico, sem telefone nem texto do driver', async (url) => {
    h.estado.fora = true;
    const res = await get(url, THIAGO);
    expect(res.status).toBe(502);
    const txt = JSON.stringify(res.body);
    expect(txt).not.toContain('5511988880001');
    expect(txt).not.toContain('texto privado');
    const log = JSON.stringify(erroConsole.mock.calls);
    expect(log).not.toContain('5511988880001');
    expect(log).not.toContain('texto privado');
    expect(log).toContain('08006');
  });
  it('sem a instância da linha: 502 (nunca "todas as linhas")', async () => {
    delete process.env.ZAPI_INSTANCE_ID_IO;
    expect((await get('/gerador/caixa/v2/conversas', THIAGO)).status).toBe(502);
    expect((await get(`/gerador/caixa/v2/conversa/${MARIA}`, THIAGO)).status).toBe(502);
  });
  it('depois de usar todas as rotas, nenhuma escrita foi feita', async () => {
    for (const u of [...ROTAS, '/gerador/caixa/v2/conversas?visao=todos', '/gerador/caixa/v2/conversas?visao=sem_dono']) await get(u, THIAGO);
    expect(h.estado.escritas).toBe(0);
  });
  it('a lista chama a sync curta, e erro dela não derruba a lista', async () => {
    h.sync = vi.fn(async () => { throw new Error('sync quebrou com 5511988880001'); });
    const res = await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA);
    expect(res.status).toBe(200);
    expect(h.sync).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(erroConsole.mock.calls)).not.toContain('5511988880001');
  });
  it('sync lenta não segura a lista além da espera máxima', async () => {
    h.sync = vi.fn(() => new Promise<void>(() => {}));
    const t0 = Date.now();
    const res = await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA);
    expect(res.status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(4000);
  });
  it('o dono é lido ao vivo uma vez por 60 s (cache) e relido depois de limpar', async () => {
    await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA);
    const antes = h.estado.tabelasLidas.filter((t) => t === 'agendamentos').length;
    await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA);
    expect(h.estado.tabelasLidas.filter((t) => t === 'agendamentos').length).toBe(antes);
    limparCacheDono();
    await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA);
    expect(h.estado.tabelasLidas.filter((t) => t === 'agendamentos').length).toBeGreaterThan(antes);
  });
  it('mudança de dono vale depois do cache: o que era da Giovanna e passou à Nilce sai da lista dela', async () => {
    expect(chaves(await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA))).toEqual([CONFLITO, MARIA]);
    h.ger.agendamentos[0].vendedor_nome = 'nilce';   // o card foi repassado: o dono ao vivo agora é a Nilce (a dica ainda diz giovanna)
    limparCacheDono();   // o cache de 60 s expiraria sozinho
    expect(chaves(await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA))).toEqual([CONFLITO]);
    expect((await get(`/gerador/caixa/v2/conversa/${MARIA}`, GIOVANNA)).status).toBe(403);
  });
});

// ── correções da revisão: dica em array, conflito restrito, caixa mista, status nulo ─────────────────────────────
describe('conflito, caixa mista e status nulo', () => {
  const T = '1188880007', MISTA = '1188880008', ESPACO = '1188880009', NULO = '1188880010', NULO_NILCE = '1188880011';
  beforeEach(() => {
    h.pro.caixa_conversa.push(
      conversa(7, { donos_dica: ['diego', 'thiago'] }),
      conversa(8, { donos_dica: ['nilce'] }),           // gravado em minúsculo pela sync
      conversa(9, { donos_dica: ['diego'] }),
      conversa(10, { donos_dica: ['giovanna'] }),
      conversa(11, { donos_dica: ['nilce'] }),
    );
    h.ger.agendamentos.push(
      card(7, 'thiago'), { ...card(7, 'diego'), id: 77 },
      card(8, 'Nilce'),                                  // ao vivo em caixa mista
      card(9, ' Diego '),
      card(10, 'giovanna', { status: null }),            // status nulo ainda é dono
      card(11, 'nilce', { status: null }),
    );
  });

  it('conflito Thiago+Diego: Giovanna e Nilce levam 403 no histórico e na ficha; Diego e Thiago abrem', async () => {
    for (const quem of [GIOVANNA, NILCE]) {
      const a = await get(`/gerador/caixa/v2/conversa/${T}`, quem);
      const b = await get(`/gerador/caixa/v2/ficha/${T}`, quem);
      expect(a.status).toBe(403);
      expect(b.status).toBe(403);
      expect(JSON.stringify([a.body, b.body])).not.toContain('Cliente 7');
    }
    expect((await get(`/gerador/caixa/v2/conversa/${T}`, DIEGO)).status).toBe(200);
    expect((await get(`/gerador/caixa/v2/ficha/${T}`, DIEGO)).status).toBe(200);
    expect((await get(`/gerador/caixa/v2/conversa/${T}`, THIAGO)).status).toBe(200);
    expect((await get(`/gerador/caixa/v2/ficha/${T}`, THIAGO)).status).toBe(200);
  });
  it('o conflito não aparece em sem_dono para a Giovanna, e aparece em "meus" do Diego e do Thiago', async () => {
    expect(chaves(await get('/gerador/caixa/v2/conversas?visao=sem_dono', GIOVANNA))).not.toContain(T);
    expect(chaves(await get('/gerador/caixa/v2/conversas?visao=meus', DIEGO))).toContain(T);
    expect(chaves(await get('/gerador/caixa/v2/conversas?visao=meus', THIAGO))).toContain(T);
    expect(chaves(await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA))).not.toContain(T);
  });
  it('"conflito" e a lista de donos só aparecem para o sócio', async () => {
    const socio = await get('/gerador/caixa/v2/conversas?visao=todos', THIAGO);
    expect(socio.body.itens.find((i: { chave: string }) => i.chave === T)).toMatchObject({ conflito: true, donos: ['diego', 'thiago'], dono: null });
    const diego = await get('/gerador/caixa/v2/conversas?visao=meus', DIEGO);
    const item = diego.body.itens.find((i: { chave: string }) => i.chave === T);
    expect(item.dono).toBeNull();
    expect(item).not.toHaveProperty('conflito');
    expect(item).not.toHaveProperty('donos');
    const hist = await get(`/gerador/caixa/v2/conversa/${T}`, DIEGO);
    expect(hist.body).not.toHaveProperty('conflito');
    expect(hist.body).not.toHaveProperty('donos');
    expect((await get(`/gerador/caixa/v2/ficha/${T}`, DIEGO)).body.ficha).not.toHaveProperty('conflito');
    expect((await get(`/gerador/caixa/v2/ficha/${T}`, THIAGO)).body.ficha).toMatchObject({ conflito: true, donos: ['diego', 'thiago'] });
    expect((await get(`/gerador/caixa/v2/conversa/${T}`, THIAGO)).body).toMatchObject({ conflito: true, donos: ['diego', 'thiago'] });
  });
  it('nenhuma resposta a quem não é sócio traz donos_dica, dono_dica, donos nem conflito; ao sócio o conflito aparece', async () => {
    const urls = ['/gerador/caixa/v2/conversas?visao=meus', '/gerador/caixa/v2/conversas?visao=sem_dono', `/gerador/caixa/v2/conversa/${T}`,
      `/gerador/caixa/v2/ficha/${T}`, '/gerador/caixa/v2/contadores'];
    for (const quem of [DIEGO, GIOVANNA]) {
      for (const u of urls) {
        const txt = JSON.stringify((await get(u, quem)).body);
        for (const campo of CAMPOS_RESERVADOS) expect(txt).not.toContain(campo);
      }
    }
    for (const u of ['/gerador/caixa/v2/conversas?visao=todos', `/gerador/caixa/v2/conversa/${T}`, `/gerador/caixa/v2/ficha/${T}`]) {
      const txt = JSON.stringify((await get(u, THIAGO)).body);
      expect(txt).toContain('"conflito":true');
      expect(txt).toContain('"donos":["diego","thiago"]');
      expect(txt).not.toContain('dono_dica');   // a dica nunca sai, nem para o sócio
    }
  });
  it('caixa mista: dono gravado em minúsculo e card "Nilce" / " Diego " ao vivo casam depois de normalizar', async () => {
    expect(chaves(await get('/gerador/caixa/v2/conversas?visao=meus', NILCE))).toEqual(expect.arrayContaining([MISTA]));
    expect(chaves(await get('/gerador/caixa/v2/conversas?visao=meus', DIEGO))).toEqual(expect.arrayContaining([ESPACO]));
    expect((await get(`/gerador/caixa/v2/conversa/${MISTA}`, NILCE)).status).toBe(200);
    expect((await get(`/gerador/caixa/v2/conversa/${MISTA}`, GIOVANNA)).status).toBe(403);
    expect((await get(`/gerador/caixa/v2/conversa/${ESPACO}`, DIEGO)).status).toBe(200);
    expect((await get(`/gerador/caixa/v2/conversa/${ESPACO}`, NILCE)).status).toBe(403);
    const item = (await get('/gerador/caixa/v2/conversas?visao=todos', THIAGO)).body.itens.find((i: { chave: string }) => i.chave === MISTA);
    expect(item.dono).toBe('nilce');
  });
  it('card com status nulo conta como dono (não vira "sem dono" para a equipe inteira)', async () => {
    expect(chaves(await get('/gerador/caixa/v2/conversas?visao=meus', GIOVANNA))).toContain(NULO);
    expect(chaves(await get('/gerador/caixa/v2/conversas?visao=sem_dono', NILCE))).not.toContain(NULO_NILCE);
    expect((await get(`/gerador/caixa/v2/conversa/${NULO_NILCE}`, GIOVANNA)).status).toBe(403);
    expect((await get(`/gerador/caixa/v2/conversa/${NULO_NILCE}`, NILCE)).status).toBe(200);
    expect((await get(`/gerador/caixa/v2/conversa/${NULO}`, NILCE)).status).toBe(403);
  });
  it('card cancelado não conta como dono', async () => {
    h.ger.agendamentos.find((c) => c.id === 10)!.status = 'cancelado';
    limparCacheDono();
    expect((await get(`/gerador/caixa/v2/conversa/${NULO}`, NILCE)).status).toBe(200);   // sem dono: fila comum
  });
  it('sem dono abre para qualquer da equipe; quem é de fora da equipe leva 403', async () => {
    for (const quem of [GIOVANNA, NILCE, DIEGO]) expect((await get(`/gerador/caixa/v2/conversa/${SEMDONO}`, quem)).status).toBe(200);
    for (const url of [`/gerador/caixa/v2/conversa/${SEMDONO}`, `/gerador/caixa/v2/ficha/${SEMDONO}`]) {
      expect((await get(url, FORA)).status).toBe(403);
      expect((await get(url, ESTRANHO)).status).toBe(403);
    }
  });
  it('contador sem_dono conta conversa vazia ou sem ninguém da equipe, e continua aproximado', async () => {
    const res = await get('/gerador/caixa/v2/contadores', GIOVANNA);
    expect(res.body).toMatchObject({ aproximado: true, sem_dono: 1 });
  });
  it('donoAoVivo({ semCache: true }) relê o banco mesmo com o cache de 60 s quente', async () => {
    expect((await donoAoVivo(MARIA)).donos).toEqual(['giovanna']);
    h.ger.agendamentos[0].vendedor_nome = 'nilce';
    expect((await donoAoVivo(MARIA)).donos).toEqual(['giovanna']);                        // cache
    expect((await donoAoVivo(MARIA, { semCache: true })).donos).toEqual(['nilce']);       // leitura fresca
  });
});
