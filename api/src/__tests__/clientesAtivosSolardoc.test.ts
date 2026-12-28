import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { sha256 } from '../utils/metaCapi';
import {
  ehClienteAtivo, montarLinhas, lotes, NOME_PUBLICO_ATIVOS, SCHEMA_ATIVOS,
} from '../services/meta/clientesAtivosSolardocPuro';

const db = vi.hoisted(() => ({
  usuarios: [] as any[], erroPagina: null as number | null, dia: null as string | null,
  leituras: [] as Array<[number, number]>, gravados: [] as any[], filtros: [] as unknown[][], logs: [] as string[],
}));

vi.mock('../utils/supabase', () => ({
  supabase: {
    from: (tabela: string) => {
      const q: any = {
        select: () => q, eq: () => q, order: () => q,
        neq: (...a: unknown[]) => { db.filtros.push(a); return q; },
        maybeSingle: async () => ({ data: db.dia ? { value: { dia: db.dia } } : null, error: null }),
        range: async (de: number, ate: number) => {
          db.leituras.push([de, ate]);
          if (db.erroPagina === db.leituras.length) return { data: null, error: { message: 'timeout' } };
          return { data: db.usuarios.slice(de, ate + 1), error: null };
        },
        upsert: async (linha: any) => { db.gravados.push({ tabela, ...linha }); return { error: null }; },
      };
      return q;
    },
  },
}));
vi.mock('../utils/supabaseGerador', () => ({ supabaseGerador: { from: vi.fn() } }));
vi.mock('../utils/logger', () => {
  const log = (...a: unknown[]) => { db.logs.push(a.map(String).join(' ')); };
  return { logger: { error: log, warn: log, info: log } };
});

const pessoa = (i: number, over: Record<string, unknown> = {}) => ({
  email: `cliente${i}@exemplo.com`, whatsapp: `3499999${String(i).padStart(4, '0')}`, plano: 'pro', is_admin: false, ...over,
});
const pessoas = (n: number) => Array.from({ length: n }, (_, i) => pessoa(i));

const AGORA = Date.parse('2026-12-27T15:00:00Z');
const haDias = (n: number) => new Date(AGORA - n * 24 * 3600_000).toISOString();

describe('quem é cliente ativo', () => {
  it('free, vazio e null ficam fora; plano pago entra', () => {
    for (const plano of ['free', 'FREE ', ' Free', '', '  ', null, undefined]) expect(ehClienteAtivo({ plano }, AGORA), String(plano)).toBe(false);
    expect(ehClienteAtivo({ plano: 'pro' }, AGORA)).toBe(true);
    expect(ehClienteAtivo({ plano: 'ILIMITADO', is_admin: null }, AGORA)).toBe(true);
  });
  it('admin fica fora', () => { expect(ehClienteAtivo({ plano: 'pro', is_admin: true }, AGORA)).toBe(false); });
  const pro = (over: Record<string, unknown>) => ehClienteAtivo({ plano: 'pro', ...over }, AGORA);
  it('vencido há mais de 30 dias sem assinatura viva fica fora; até 30 dias entra', () => {
    for (const billing_status of ['active', 'suspended', 'canceled', 'free', null, undefined]) {
      expect(pro({ plano_expira_em: haDias(31), billing_status }), String(billing_status)).toBe(false);
    }
    expect(pro({ plano_expira_em: haDias(29) })).toBe(true);
    expect(pro({ plano_expira_em: haDias(30) })).toBe(true);
    expect(pro({ plano_expira_em: haDias(-10) })).toBe(true);
  });
  it('vencido há 60 dias com assinatura viva entra', () => {
    for (const billing_status of ['trialing', 'past_due', 'unpaid']) {
      expect(pro({ plano_expira_em: haDias(60), billing_status }), billing_status).toBe(true);
    }
  });
  it('sem data ou com data ilegível entra', () => {
    for (const plano_expira_em of [null, undefined, '', 'ontem']) expect(pro({ plano_expira_em }), String(plano_expira_em)).toBe(true);
  });
  it('assinatura viva não traz de volta free nem admin', () => {
    expect(ehClienteAtivo({ plano: 'free', billing_status: 'past_due' }, AGORA)).toBe(false);
    expect(pro({ is_admin: true, billing_status: 'trialing' })).toBe(false);
  });
});

describe('linhas do público', () => {
  const uma = (u: Record<string, unknown>) => montarLinhas([{ plano: 'pro', ...u }], AGORA).linhas[0];

  it('normaliza e-mail e telefone antes do hash', () => {
    expect(uma({ email: '  Ana@Exemplo.COM ' })[0]).toBe(sha256('ana@exemplo.com'));
    expect(uma({ whatsapp: '(34) 99999-0000' })[1]).toBe(sha256('5534999990000'));
    expect(uma({ whatsapp: '5534999990000' })[1]).toBe(uma({ whatsapp: '34999990000' })[1]);
  });
  it('valor ausente ou inválido vira vazio; sem nenhum fica fora', () => {
    expect(uma({ email: 'ana@exemplo.com', whatsapp: '999' })).toEqual([sha256('ana@exemplo.com'), '']);
    expect(uma({ email: 'sem-arroba', whatsapp: '34999990000' })).toEqual(['', sha256('5534999990000')]);
    expect(montarLinhas([{ plano: 'pro', email: 'x', whatsapp: null }, { plano: 'pro' }], AGORA).pessoas).toBe(0);
  });
  it('deduplica por e-mail e, sem e-mail, por telefone, e conta', () => {
    const r = montarLinhas([
      { plano: 'pro', email: 'ana@exemplo.com', whatsapp: '34999990000' },
      { plano: 'pro', email: 'ANA@exemplo.com ' },
      { plano: 'pro', whatsapp: '34999991111' },
      { plano: 'pro', whatsapp: '5534999991111' },
      { plano: 'free', email: 'beto@exemplo.com' },
    ], AGORA);
    expect(r).toMatchObject({ pessoas: 2, comEmail: 1, comTelefone: 2 });
  });
  it('só sai hash de 64 hexadecimais, nada em claro', () => {
    const r = montarLinhas(pessoas(3), AGORA);
    for (const v of r.linhas.flat()) expect(v).toMatch(/^[a-f0-9]{64}$/);
    const tudo = JSON.stringify(r.linhas);
    expect(tudo).not.toContain('@');
    expect(tudo).not.toContain('34999990000');
    expect(tudo).not.toContain('cliente0');
  });
  it('lotes fatia certo', () => {
    expect(lotes([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(lotes([], 2)).toEqual([]);
    expect(lotes(Array(5001).fill(0)).map(l => l.length)).toEqual([5000, 1]);
  });
});

// ── Rodada ───────────────────────────────────────────────────────────────────
describe('runClientesAtivosSolardoc', () => {
  let chamadas: Array<{ metodo: string; url: string; corpo: any }>;
  let existentes: Array<{ id: string; name: string }>;
  let falhaReplace: string | null;
  let pagina2: Array<{ id: string; name: string }>;

  beforeEach(() => {
    Object.assign(db, { usuarios: pessoas(25), erroPagina: null, dia: null, leituras: [], gravados: [], filtros: [], logs: [] });
    chamadas = []; existentes = []; pagina2 = []; falhaReplace = null;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-27T15:00:00Z'));
    vi.stubEnv('META_SYSTEM_USER_TOKEN', 'token-falso');
    vi.stubEnv('PUBLICO_ATIVOS_SOLARDOC_OFF', '');
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any = {}) => {
      const corpo = init.body ? JSON.parse(init.body) : undefined;
      chamadas.push({ metodo: init.method, url, corpo });
      let json: any = {};
      if (init.method === 'GET' && url.includes('after=2')) json = { data: pagina2 };
      else if (init.method === 'GET') json = { data: existentes, ...(pagina2.length ? { paging: { next: 'https://graph.facebook.com/x?after=2' } } : {}) };
      else if (url.includes('/usersreplace')) json = falhaReplace ? { error: { message: falhaReplace } } : { num_received: 1 };
      else json = { id: '999' };
      return { ok: !json.error, status: json.error ? 400 : 200, json: async () => json };
    }));
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  const run = async (opts?: { dry?: boolean; forcar?: boolean }) =>
    (await import('../services/meta/clientesAtivosSolardoc')).runClientesAtivosSolardoc(opts);
  const replaces = () => chamadas.filter(c => c.url.includes('/usersreplace'));
  const criacao = () => chamadas.find(c => c.metodo === 'POST' && c.url.includes('/customaudiences'));

  it('desligado não lê nem chama', async () => {
    vi.stubEnv('PUBLICO_ATIVOS_SOLARDOC_OFF', '1');
    expect(await run()).toEqual({ pulado: 'desligado' });
    expect(db.leituras).toHaveLength(0);
    expect(chamadas).toHaveLength(0);
  });
  it('já rodou hoje não chama; forcar passa pelo portão', async () => {
    db.dia = '2026-12-27';
    expect(await run()).toEqual({ pulado: 'hoje_ja_rodou' });
    expect(chamadas).toHaveLength(0);
    expect((await run({ forcar: true })).enviadoPor).toBe('usersreplace');
  });
  it('erro de leitura em qualquer página não chama o Meta', async () => {
    db.usuarios = pessoas(1500); db.erroPagina = 2;
    expect((await run()).erro).toBe('leitura: timeout');
    expect(chamadas).toHaveLength(0);
    expect(db.gravados).toHaveLength(0);
  });
  it('19 pessoas: poucos, sem chamar o Meta', async () => {
    db.usuarios = pessoas(19);
    expect(await run()).toEqual({ pessoas: 19, erro: 'poucos' });
    expect(chamadas).toHaveLength(0);
  });
  it('poucos marca o dia, para não repetir o erro a cada hora; dry não grava', async () => {
    db.usuarios = pessoas(19);
    await run({ dry: true });
    expect(db.gravados).toHaveLength(0);
    await run();
    expect(db.gravados).toEqual([expect.objectContaining({ key: 'clientes_ativos_solardoc_dia', value: { dia: '2026-12-27' } })]);
    db.dia = '2026-12-27';
    expect(await run()).toEqual({ pulado: 'hoje_ja_rodou' });
  });
  it('dry conta, não chama o Meta nem grava, mesmo desligado e já rodado', async () => {
    db.dia = '2026-12-27';
    vi.stubEnv('PUBLICO_ATIVOS_SOLARDOC_OFF', '1');
    expect(await run({ dry: true })).toEqual({ pessoas: 25, comEmail: 25, comTelefone: 25 });
    expect(chamadas).toHaveLength(0);
    expect(db.gravados).toHaveLength(0);
  });
  it('sem token pula', async () => {
    vi.stubEnv('META_SYSTEM_USER_TOKEN', '');
    vi.stubEnv('META_PIXEL_TOKEN', '');
    expect((await run()).pulado).toBe('sem_token');
    expect(chamadas).toHaveLength(0);
  });
  it('cria o público sem valor, sobe EMAIL e PHONE e grava o dia', async () => {
    const r = await run();
    expect(r).toEqual({ pessoas: 25, comEmail: 25, comTelefone: 25, audienceId: '999', enviadoPor: 'usersreplace' });
    expect(criacao()!.corpo).toMatchObject({ name: NOME_PUBLICO_ATIVOS, subtype: 'CUSTOM', customer_file_source: 'USER_PROVIDED_ONLY' });
    expect(criacao()!.corpo).not.toHaveProperty('is_value_based');
    expect(replaces()).toHaveLength(1);
    expect(replaces()[0].corpo.payload.schema).toEqual(SCHEMA_ATIVOS);
    expect(replaces()[0].corpo.payload.data).toHaveLength(25);
    expect(replaces()[0].corpo.session).toMatchObject({ batch_seq: 1, last_batch_flag: true, estimated_num_total: 25 });
    expect(db.gravados).toEqual([expect.objectContaining({ tabela: 'system_state', key: 'clientes_ativos_solardoc_dia', value: { dia: '2026-12-27' } })]);
    expect(db.filtros).toEqual([['plano', 'free']]);
    expect(db.logs).toHaveLength(1);
    expect(db.logs[0]).not.toContain('@');
  });
  it('público existente é reaproveitado pelo nome', async () => {
    existentes = [{ id: '1', name: 'outro' }, { id: '42', name: NOME_PUBLICO_ATIVOS }];
    expect((await run()).audienceId).toBe('42');
    expect(criacao()).toBeUndefined();
  });
  it('falha do usersreplace não grava o dia nem vaza dado no erro', async () => {
    falhaReplace = 'recusado ana@exemplo.com';
    const r = await run();
    expect(r.erro).toBe('usersreplace: recusado ***');
    expect(r.enviadoPor).toBeUndefined();
    expect(db.gravados).toHaveLength(0);
    expect(db.logs.join(' ')).not.toContain('ana@');
  });
  it('nome repetido: usa o menor id, comparado como número', async () => {
    existentes = [{ id: '120000000000000000010', name: NOME_PUBLICO_ATIVOS }, { id: '9999', name: NOME_PUBLICO_ATIVOS }];
    pagina2 = [{ id: '120000000000000000002', name: NOME_PUBLICO_ATIVOS }];
    expect((await run()).audienceId).toBe('9999');
    existentes = [{ id: '120000000000000000010', name: NOME_PUBLICO_ATIVOS }];
    expect((await run({ forcar: true })).audienceId).toBe('120000000000000000002');
    expect(criacao()).toBeUndefined();
  });
  it('público só na 2ª página é achado e não gera criação', async () => {
    existentes = [{ id: '1', name: 'outro' }];
    pagina2 = [{ id: '77', name: NOME_PUBLICO_ATIVOS }];
    expect((await run()).audienceId).toBe('77');
    expect(criacao()).toBeUndefined();
  });
  it('o erro do Meta sai sem token, access_token=, telefone nem hash', async () => {
    const hash = sha256('x');
    const casos: Array<[string, string]> = [
      ['Malformed access token token-falso', 'token-falso'],
      ['Malformed access token EAAGfalso123', 'EAAGfalso123'],
      ['url ?access_token=segredo123&x=1', 'segredo123'],
      ['numero 5534999990000 recusado', '999990000'],
      ['numero (34) 99999-0000 recusado', '99999-0000'],
      ['numero +55 34 9999-0000 recusado', '9999-0000'],
      [`hash ${hash} recusado`, hash.slice(0, 16)],
    ];
    for (const [mensagem, segredo] of casos) {
      db.logs = [];
      falhaReplace = mensagem;
      const r = await run();
      expect(r.erro, mensagem).toContain('***');
      expect(r.erro, mensagem).not.toContain(segredo);
      expect(db.logs.join(' '), mensagem).not.toContain(segredo);
    }
  });
  it('mais de 5000 sobe em lotes da mesma sessão, só o último fecha', async () => {
    db.usuarios = pessoas(5001);
    expect((await run()).pessoas).toBe(5001);
    const [a, b] = replaces().map(c => c.corpo);
    expect(replaces()).toHaveLength(2);
    expect(a.session).toMatchObject({ batch_seq: 1, last_batch_flag: false, estimated_num_total: 5001 });
    expect(b.session).toMatchObject({ batch_seq: 2, last_batch_flag: true, estimated_num_total: 5001 });
    expect(b.session.session_id).toBe(a.session.session_id);
    expect([a.payload.data.length, b.payload.data.length]).toEqual([5000, 1]);
  });
  it('o dia vira no fuso de Brasília: 02:30 UTC ainda é ontem', async () => {
    vi.setSystemTime(new Date('2026-12-28T02:30:00Z'));
    db.dia = '2026-12-27';
    expect(await run()).toEqual({ pulado: 'hoje_ja_rodou' });
    await run({ forcar: true });
    expect(db.gravados[db.gravados.length - 1].value).toEqual({ dia: '2026-12-27' });
    vi.setSystemTime(new Date('2026-12-28T03:00:00Z'));
    expect((await run()).enviadoPor).toBe('usersreplace');
  });
  it('lê a 2ª página quando a 1ª vem com 1000', async () => {
    db.usuarios = pessoas(1001);
    expect((await run()).pessoas).toBe(1001);
    expect(db.leituras).toEqual([[0, 999], [1000, 1999]]);
  });
});
