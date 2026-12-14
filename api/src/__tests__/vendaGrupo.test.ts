import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Aviso de venda no grupo de vendas (14/12/2026). Banco em memória (system_state, propostas, agendamentos) e sendToGroup de mentira:
// NENHUMA mensagem real sai daqui.
type Linha = Record<string, any>;
const tabelas: Record<string, Linha[]> = { system_state: [], propostas: [], agendamentos: [] };
const DUP = { code: '23505', message: 'duplicate key' };
const valorDe = (r: Linha, col: string): unknown => {
  if (col.includes('->>')) { const [c, k] = col.split('->>'); return r[c!]?.[k!]; }
  return r[col];
};

function construtor(tabela: string) {
  const filtros: Array<(r: Linha) => boolean> = [];
  let op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  let valores: Linha = {};
  let max = 1000;
  let unico = false;
  let ordem: { col: string; asc: boolean } | null = null;
  const q: any = {
    select: () => q,
    insert: (v: Linha) => { op = 'insert'; valores = v; return q; },
    upsert: (v: Linha) => { op = 'upsert'; valores = v; return q; },
    update: (v: Linha) => { op = 'update'; valores = v; return q; },
    delete: () => { op = 'delete'; return q; },
    eq: (c: string, v: unknown) => { filtros.push(r => valorDe(r, c) === v); return q; },
    in: (c: string, vs: unknown[]) => { filtros.push(r => vs.includes(r[c])); return q; },
    gte: (c: string, v: string) => { filtros.push(r => String(r[c]) >= v); return q; },
    lt: (c: string, v: string) => { filtros.push(r => String(r[c]) < v); return q; },
    or: (expr: string) => {
      const pref = expr.split(',').map(p => p.replace(/^key\.like\./, '').replace(/%$/, ''));
      filtros.push(r => pref.some(p => String(r.key).startsWith(p)));
      return q;
    },
    like: (c: string, pat: string) => { const pre = pat.replace(/%$/, ''); filtros.push(r => String(r[c]).startsWith(pre)); return q; },
    order: (col: string, o?: { ascending?: boolean }) => { ordem = { col, asc: o?.ascending !== false }; return q; },
    limit: (n: number) => { max = n; return q; },
    maybeSingle: () => { unico = true; return q; },
    then: (res: (v: unknown) => unknown) => {
      let alvo = tabelas[tabela]!.filter(r => filtros.every(f => f(r)));
      if (h.falha[tabela] && op === 'select') return res({ data: null, error: { message: 'leitura falhou (teste)' } });
      if (op === 'insert') {
        if (h.falhaInsert && String(valores.key).startsWith('venda_aviso:')) return res({ data: null, error: { message: 'gravação falhou (teste)' } });
        if (tabela === 'system_state' && tabelas[tabela]!.some(r => r.key === valores.key)) return res({ data: null, error: DUP });
        tabelas[tabela]!.push({ ...valores });
        return res({ data: null, error: null });
      }
      if (op === 'upsert') {
        const ja = tabelas[tabela]!.find(r => r.key === valores.key);
        if (ja) Object.assign(ja, valores); else tabelas[tabela]!.push({ ...valores });
        return res({ data: null, error: null });
      }
      if (op === 'delete') {
        tabelas[tabela] = tabelas[tabela]!.filter(r => !alvo.includes(r));
        return res({ data: null, error: null });
      }
      if (op === 'update') {
        alvo.forEach(r => Object.assign(r, valores));
        return res({ data: alvo.map(r => ({ key: r.key })), error: null });
      }
      if (ordem) {
        const { col, asc } = ordem;
        alvo = [...alvo].sort((a, b) => (typeof a[col] === 'number' ? a[col] - b[col] : String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1));
      }
      const lista = alvo.slice(0, max).map(r => ({ ...r }));
      return res({ data: unico ? (lista[0] ?? null) : lista, error: null });
    },
  };
  return q;
}

const h = vi.hoisted(() => ({
  grupoConst: '120363420421710389-group', falha: {} as Record<string, boolean>,
  lig: new Map<number, { proposta: string | null }>(), ligFalha: false, vezLivre: false, falhaInsert: false, ligSoNaPrimeira: false, ligChamadas: 0,
}));
const sendToGroup = vi.fn(async (_g: string, _t: string, _i?: string) => ({ messageId: 'm1' }));
const sendOpsAlert = vi.fn(async (..._a: unknown[]) => undefined);
const emCooldown = vi.fn(() => false);

vi.mock('../utils/supabase', () => ({ supabase: { from: (t: string) => construtor(t) } }));
vi.mock('../utils/supabaseGerador', () => ({ supabaseGerador: { from: (t: string) => construtor(t) } }));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../utils/mailer', () => ({ sendOpsAlert: (...a: unknown[]) => sendOpsAlert(...a) }));
vi.mock('../services/agents/zapiClient', () => ({
  sendToGroup: (...a: [string, string, string?]) => sendToGroup(...a),
  sendWhatsApp: vi.fn(),
  linhaEmCooldown: () => emCooldown(),
}));
vi.mock('../services/agents/whatsapp/lineThrottle', () => ({
  prefixosTotalDaLinha: () => ['linha_x:'], PREFIXOS_AGENDA: ['agenda_x:'], dentroDaJanelaDaBaseLinha: () => true,
}));
// A ligação card→proposta (venda_solar:<card>) é lida por lerTodasLigacoes: aqui é uma tabela de mentira.
vi.mock('../services/gerador/vendaSolarHub', () => ({
  lerTodasLigacoes: async () => {
    if (h.ligFalha) throw new Error('ligação falhou (teste)');
    h.ligChamadas++;
    return h.ligSoNaPrimeira && h.ligChamadas > 1 ? new Map() : new Map(h.lig);
  },
}));
// `vezLivre` tira a vez de 2 min do caminho, para provar o que sobra: o update condicional do claim.
vi.mock('../services/solardoc/avisoGrupoSolardoc', async (orig) => {
  const m = await orig<typeof import('../services/solardoc/avisoGrupoSolardoc')>();
  return { ...m, tomarChave: (...a: Parameters<typeof m.tomarChave>) => (h.vezLivre ? Promise.resolve(true) : m.tomarChave(...a)) };
});
vi.mock('../services/gerador/orcamentoGrupoId', () => ({ get GRUPO_ORCAMENTOS_ID() { return h.grupoConst; } }));

import { varrerVendasNovas, CHAVE_SEMENTE_VENDA } from '../services/gerador/vendaGrupo';
import { fechoDe } from '../services/gerador/vendaAvisoTexto';
import { itemDaProposta, tipoDoCard } from '../services/gerador/vendaGrupoFontes';
import { CHAVE_TRAVA_ORCAMENTO } from '../services/gerador/orcamentoGrupo';
import { TEMPOS_AVISO, CHAVE_VEZ_AVULSA, CHAVE_TRAVA_4XX, paradaDoGrupo } from '../services/solardoc/avisoGrupoSolardoc';

const GRUPO = '120363420421710389-group';
const minAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const claim = (id: string) => tabelas.system_state!.find(r => r.key === `venda_aviso:${id}`);
const claimsDeVenda = () => tabelas.system_state!.filter(r => /^venda_aviso:[pa]:/.test(String(r.key)));
const reservas = () => tabelas.system_state!.filter(r => String(r.key).startsWith('venda_aviso_cliente:'));

/** Simula o tempo passando para as travas da linha. */
function liberarLinha(): void {
  const velho = minAtras(10);
  tabelas.system_state = tabelas.system_state!.filter(r => r.key !== 'ag5040_linha_pausa' && r.key !== 'ag5040_linha_erros' && r.key !== CHAVE_TRAVA_ORCAMENTO);
  for (const r of tabelas.system_state!) {
    if (String(r.key).startsWith('solardoc_aviso_sent:')) r.updated_at = velho;
    if (r.key === CHAVE_VEZ_AVULSA) r.updated_at = new Date(0).toISOString();
  }
}
/** O marcador da semente já existe: a rodada vale como rodada normal. */
const jaSemeado = (): void => { tabelas.system_state!.push({ key: CHAVE_SEMENTE_VENDA, value: { desde: minAtras(60), semeados: 0 }, updated_at: minAtras(60) }); };

/** Faz o `aguardando` da fonte B ter sido visto há `min` minutos. */
const envelhecer = (id: string, min: number): void => {
  const c = claim(id)!;
  c.value.visto = minAtras(min); c.value.em = minAtras(min); c.updated_at = minAtras(min);
};

let n = 0;
const proposta = (o: Linha = {}): Linha => { const i = ++n; return {
  codigo: `V-${i}`, tipo: 'solar', cliente_nome: `Carlos Andrade ${i}`, cliente_cidade: 'Uberlândia', consultor_nome: 'Diego', vendido_por: 'Thiago',
  kwp: 12.3, valor_vendido: 48900, forma_pagamento: 'pix', vendido: true, vendido_em: '2026-12-14', dados: { precoVista: 50000 }, created_at: minAtras(100 - i), ...o,
}; };
const card = (o: Linha = {}): Linha => { const i = ++n; return {
  id: 1000 + i, status: 'fechou', cliente_nome: `Posto Boa Vista ${i}`, cidade: 'Araguari', vendedor_nome: 'Giovanna', cliente_telefone: '34999990000',
  created_by: 'lp_eletroposto', created_at: minAtras(200), src: null, origem: null, perfil_slug: null, ...o,
}; };

beforeEach(() => {
  for (const k of Object.keys(tabelas)) tabelas[k] = [];
  n = 0;
  h.grupoConst = GRUPO;
  h.falha = {};
  h.lig = new Map();
  h.ligFalha = false;
  h.vezLivre = false;
  h.falhaInsert = false;
  h.ligSoNaPrimeira = false;
  h.ligChamadas = 0;
  sendToGroup.mockReset().mockImplementation(async () => ({ messageId: 'm1' }));
  sendOpsAlert.mockReset().mockResolvedValue(undefined);
  emCooldown.mockReset().mockReturnValue(false);
  TEMPOS_AVISO.sorteio = () => 0;
  for (const k of ['VENDA_AVISO_OFF', 'ZAPI_VENDA_GRUPO_ID', 'ZAPI_ORCAMENTO_GRUPO_ID', 'ZAPI_SOLARDOC_GRUPO_ID', 'ZAPI_IO_GROUP_ID', 'IO_GRUPO_ELETROPOSTO_ID']) delete process.env[k];
});
afterEach(() => { vi.restoreAllMocks(); });

describe('semente', () => {
  it('sem o marcador: só semeia (0 envios, claim `previo` por venda, sem reservar cliente) e grava o marcador', async () => {
    tabelas.propostas!.push(proposta(), proposta());
    tabelas.agendamentos!.push(card(), card());
    const r = await varrerVendasNovas();
    expect(r).toMatchObject({ motivo: 'semente', semeados: 4, enviados: 0 });
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claimsDeVenda()).toHaveLength(4);
    expect(claimsDeVenda().every(c => c.value.estado === 'previo')).toBe(true);
    expect(claim('p:V-1')?.value.estado).toBe('previo');
    expect(reservas()).toHaveLength(0);
    expect(tabelas.system_state!.find(x => x.key === CHAVE_SEMENTE_VENDA)?.value.semeados).toBe(4);
    // rodada seguinte, nada novo: continua em 0
    liberarLinha();
    expect((await varrerVendasNovas()).enviados).toBe(0);
    expect(sendToGroup).not.toHaveBeenCalled();
  });

  it('depois da semente só avisa venda sem claim: o histórico não vira mensagem, a venda nova sim', async () => {
    tabelas.propostas!.push(proposta(), proposta());
    await varrerVendasNovas();
    tabelas.propostas!.push(proposta({ codigo: 'NOVA-1', cliente_nome: 'Maria Souza' }));
    liberarLinha();
    const r = await varrerVendasNovas();
    expect(r.enviados).toBe(1);
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('Código: NOVA-1');
  });

  it('o dry da semente não grava nada; leitura que falha não semeia nem grava o marcador', async () => {
    tabelas.propostas!.push(proposta());
    expect((await varrerVendasNovas({ dry: true })).motivo).toBe('semente');
    expect(tabelas.system_state).toHaveLength(0);
    h.falha['agendamentos'] = true;
    expect((await varrerVendasNovas()).motivo).toBe('erro_leitura');
    expect(tabelas.system_state).toHaveLength(0);
    h.falha = {};
    await varrerVendasNovas();
    expect(tabelas.system_state!.some(x => x.key === CHAVE_SEMENTE_VENDA)).toBe(true);
  });
});

describe('envio e dedupe', () => {
  it('venda nova na fonte A: 1 envio, com o texto do molde, para o grupo certo, pela linha io', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta({ codigo: 'V-900', cliente_nome: 'Carlos Andrade', cliente_cidade: 'Uberlândia' }));
    const r = await varrerVendasNovas();
    expect(r.enviados).toBe(1);
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![0]).toBe(GRUPO);
    expect(sendToGroup.mock.calls[0]![2]).toBe('io');
    expect(sendToGroup.mock.calls[0]![1]).toBe([
      '🎉 Thiago fechou uma venda de energia solar!', 'Carlos Andrade, Uberlândia', 'Valor: *R$ 48.900*', 'Sistema de 12,3 kWp',
      'Pagamento: Pix', 'Código: V-900', fechoDe('p:V-900'),
    ].join('\n'));
    expect(claim('p:V-900')?.value).toMatchObject({ estado: 'enviado', tentativas: 1 });
    expect(reservas()).toHaveLength(1);
  });

  it('valor: sem valor_vendido cai no valor do orçamento; consultor: sem vendido_por cai no consultor_nome', () => {
    const i = itemDaProposta({ codigo: 'X', tipo: 'solar', consultor_nome: 'Diego', vendido_por: '', valor_vendido: null, dados: { precoVista: 40000 }, kwp: 8 });
    expect(i).toMatchObject({ id: 'p:X', valor: 40000, consultor: 'Diego', tipo: 'solar' });
    expect(itemDaProposta({ codigo: 'Y', tipo: 'eletroposto', dados: { produto: 'equipamento', total: 9000 } })).toMatchObject({ tipo: 'equipamento', valor: 9000 });
    expect(itemDaProposta({ codigo: '  ' })).toBeNull();
  });

  it('a mesma venda na rodada seguinte não envia de novo', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta());
    await varrerVendasNovas(); liberarLinha();
    await varrerVendasNovas(); liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('venda fechada pelo card (fonte B): eletroposto com pos_venda leva valor e tipo; sem consultor vira "Saiu uma venda"', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 77, cliente_nome: 'Posto Boa Vista', vendedor_nome: '' }));
    tabelas.system_state!.push({ key: 'pos_venda:77', value: { valor: 65490.5, modelo: 'chave_na_mao', vendido_em: '2026-12-14', por: 'x' }, updated_at: minAtras(1) });
    await varrerVendasNovas();
    expect(sendToGroup.mock.calls[0]![1]).toBe(['🎉 Saiu uma venda de eletroposto!', 'Posto Boa Vista, Araguari', 'Valor: *R$ 65.490,50*', fechoDe('a:77')].join('\n'));
    expect(claim('a:77')?.value.estado).toBe('enviado');
  });

  it('tipo do card: pos_venda ou "eletroposto" no created_by = eletroposto; created_by de outra origem = solar; vazio = desconhecido (título neutro)', async () => {
    expect(tipoDoCard('lp_eletroposto', false)).toBe('eletroposto');
    expect(tipoDoCard('manual', true)).toBe('eletroposto');
    expect(tipoDoCard('manychat', false)).toBe('solar');
    expect(tipoDoCard('', false)).toBeNull();
    expect(tipoDoCard(null, false)).toBeNull();
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 5, created_by: null, vendedor_nome: 'Diego', cliente_nome: 'Ana Paula' }));
    await varrerVendasNovas();                              // 1ª vez da B sem pos_venda: espera
    expect(sendToGroup).not.toHaveBeenCalled();
    envelhecer('a:5', 11);
    await varrerVendasNovas();
    expect(sendToGroup.mock.calls[0]![1].split('\n')[0]).toBe('🎉 Diego fechou uma venda!');
    expect(sendToGroup.mock.calls[0]![1]).not.toMatch(/Valor|Código|Pagamento/);
  });

  it('o mesmo cliente por A e depois por B: 1 envio só; o 2º vira duplicado_cliente, silencioso', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta({ codigo: 'V-A', cliente_nome: 'Maria Souza', cliente_cidade: 'Araguari' }));
    await varrerVendasNovas(); liberarLinha();
    tabelas.agendamentos!.push(card({ id: 31, cliente_nome: 'maria  souza', cidade: 'Araguari MG' }));
    const r = await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(r.duplicados).toBe(1);
    expect(claim('a:31')?.value.estado).toBe('duplicado_cliente');
    expect(sendOpsAlert).not.toHaveBeenCalled();
    liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('o mesmo cliente por A e B na MESMA rodada: a fonte A (mais rica) ganha, e a B não gasta vez nem teto', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 41, cliente_nome: 'Maria Souza', cidade: 'Araguari' }));
    tabelas.propostas!.push(proposta({ codigo: 'V-A', cliente_nome: 'Maria Souza', cliente_cidade: 'Araguari' }));
    const r = await varrerVendasNovas();
    expect(r.enviados).toBe(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('Código: V-A');
    expect(claim('a:41')?.value.estado).toBe('duplicado_cliente');
  });

  it('editar ou desfazer e refazer a venda (mesmo código, outro vendido_em e valor) NÃO reavisa', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta({ codigo: 'V-E' }));
    await varrerVendasNovas(); liberarLinha();
    tabelas.propostas![0] = { ...tabelas.propostas![0]!, vendido_em: '2026-12-20', valor_vendido: 51000 };
    await varrerVendasNovas(); liberarLinha();
    const antiga = tabelas.propostas![0]!;
    tabelas.propostas = [];                                  // desfez a venda
    await varrerVendasNovas(); liberarLinha();
    tabelas.propostas!.push({ ...antiga, vendido_em: '2026-12-21' });   // refez
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('cliente fraco (nome curto, placeholder ou uma palavra sem cidade) não é deduplicado entre vendas diferentes', async () => {
    jaSemeado();
    tabelas.propostas!.push(
      proposta({ codigo: 'F-1', cliente_nome: 'Teste', cliente_cidade: 'Uberlândia' }),
      proposta({ codigo: 'F-2', cliente_nome: 'Teste', cliente_cidade: 'Uberlândia' }),
      proposta({ codigo: 'F-3', cliente_nome: 'Zé', cliente_cidade: '' }),
    );
    for (let i = 0; i < 3; i++) { await varrerVendasNovas(); liberarLinha(); }
    expect(sendToGroup).toHaveBeenCalledTimes(3);
    expect(reservas()).toHaveLength(0);
    expect(claimsDeVenda().filter(c => c.value.estado === 'enviado')).toHaveLength(3);
  });
});

describe('travas, prioridade e falhas', () => {
  it('limite de 2 por rodada (mesmo se as travas liberassem entre os envios); o resto sai na rodada seguinte', async () => {
    jaSemeado();
    for (let i = 0; i < 5; i++) tabelas.propostas!.push(proposta({ created_at: minAtras(50 - i) }));
    sendToGroup.mockImplementation(async () => { liberarLinha(); return { messageId: 'm' }; });   // só para provar o teto de 2
    const r1 = await varrerVendasNovas();
    expect(r1).toMatchObject({ enviados: 2, pendentes: 3, motivo: 'limite_por_execucao' });
    liberarLinha();
    expect((await varrerVendasNovas()).enviados).toBe(2);
    expect(new Set(sendToGroup.mock.calls.map(c => c[1])).size).toBe(4);
  });

  it('espaçamento: o próprio envio fecha a trava da linha, então o 2º espera o próximo tick (e a vez de 2 min é respeitada)', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta(), proposta());
    const r1 = await varrerVendasNovas();
    expect(r1).toMatchObject({ enviados: 1, motivo: 'espacando' });
    expect(claim('p:V-2')).toBeUndefined();                 // continua pendente de verdade: nem claim tomou
    liberarLinha();
    expect((await varrerVendasNovas()).enviados).toBe(1);
    // a vez de 2 min é de outro aviso: devolve o claim sem gastar tentativa
    tabelas.propostas!.push(proposta({ codigo: 'V-VEZ' }));
    liberarLinha();
    tabelas.system_state!.push({ key: CHAVE_VEZ_AVULSA, value: { em: new Date().toISOString() }, updated_at: new Date().toISOString() });
    tabelas.system_state = tabelas.system_state!.filter(r => !(r.key === CHAVE_VEZ_AVULSA && r.updated_at === new Date(0).toISOString()));
    const r3 = await varrerVendasNovas();
    expect(r3.motivo).toBe('vez_ocupada');
    expect(claim('p:V-VEZ')?.value).toMatchObject({ estado: 'pendente', tentativas: 0 });
  });

  it('12 avisos de venda por hora: o 13º espera', async () => {
    jaSemeado();
    for (let i = 0; i < 12; i++) tabelas.system_state!.push({ key: `venda_aviso:p:ANT-${i}`, value: { estado: 'enviado' }, updated_at: minAtras(30) });
    tabelas.propostas!.push(proposta());
    expect((await varrerVendasNovas()).motivo).toBe('teto');
    expect(sendToGroup).not.toHaveBeenCalled();
  });

  it('compra pendente do SolarDoc tem prioridade: a venda cede e sai quando a fila de compra esvazia', async () => {
    jaSemeado();
    process.env.ZAPI_SOLARDOC_GRUPO_ID = '120363999999999999-group';       // grupo do SolarDoc enviável (a constante está vazia hoje)
    tabelas.propostas!.push(proposta());
    tabelas.system_state!.push({ key: 'compra_aviso:cs_1', value: { tipo: 'compra_cartao', estado: 'pendente', texto: 'x' }, updated_at: minAtras(1) });
    const r = await varrerVendasNovas();
    expect(r.motivo).toBe('compra_pendente');
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claim('p:V-1')).toBeUndefined();
    tabelas.system_state!.find(x => x.key === 'compra_aviso:cs_1')!.value.estado = 'enviado_cartao';
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('kill-switch VENDA_AVISO_OFF=1: não lê, não semeia, não envia; ao religar a semente roda primeiro', async () => {
    tabelas.propostas!.push(proposta());
    process.env.VENDA_AVISO_OFF = '1';
    const r = await varrerVendasNovas();
    expect(r.motivo).toBe('desligado');
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(tabelas.system_state).toHaveLength(0);
    delete process.env.VENDA_AVISO_OFF;
    expect((await varrerVendasNovas()).motivo).toBe('semente');
    expect(sendToGroup).not.toHaveBeenCalled();
  });

  it('grupo: ZAPI_VENDA_GRUPO_ID vale; o do agendamento da IO e o do eletroposto são recusados; vazio não envia', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta());
    process.env.ZAPI_VENDA_GRUPO_ID = '120363111111111111-group';
    await varrerVendasNovas();
    expect(sendToGroup.mock.calls[0]![0]).toBe('120363111111111111-group');
    delete process.env.ZAPI_VENDA_GRUPO_ID;
    process.env.ZAPI_ORCAMENTO_GRUPO_ID = '120363222222222222-group';       // sem a env da venda, vale a do orçamento
    tabelas.propostas!.push(proposta());
    liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup.mock.calls[1]![0]).toBe('120363222222222222-group');
    process.env.ZAPI_VENDA_GRUPO_ID = '120363111111111111-group';           // e a da venda ganha da do orçamento
    tabelas.propostas!.push(proposta());
    liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup.mock.calls[2]![0]).toBe('120363111111111111-group');
    delete process.env.ZAPI_ORCAMENTO_GRUPO_ID;
    process.env.ZAPI_VENDA_GRUPO_ID = '120363424419098566-group';           // agendamento da IO
    tabelas.propostas!.push(proposta());
    liberarLinha();
    expect((await varrerVendasNovas()).motivo).toBe('sem_grupo');
    process.env.ZAPI_VENDA_GRUPO_ID = '120363410228854732-group';           // eletroposto
    expect((await varrerVendasNovas()).motivo).toBe('sem_grupo');
    delete process.env.ZAPI_VENDA_GRUPO_ID;
    h.grupoConst = '';
    expect((await varrerVendasNovas()).motivo).toBe('sem_grupo');
    expect(sendToGroup).toHaveBeenCalledTimes(3);
  });

  it('4xx do destino: PROVA que não saiu (pendente, tentativa 1), liga a trava do orçamento (a mesma do grupo) e a rodada seguinte para', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta(), proposta());
    sendToGroup.mockRejectedValue(new Error('HTTP 400 bad request'));
    await varrerVendasNovas();
    expect(tabelas.system_state!.find(r => r.key === CHAVE_TRAVA_ORCAMENTO)?.value.status).toBe('400');
    expect(tabelas.system_state!.some(r => r.key === CHAVE_TRAVA_4XX)).toBe(false);
    expect(await paradaDoGrupo(CHAVE_TRAVA_ORCAMENTO)).toMatchObject({ tipo: 'trava' });
    expect(claim('p:V-1')?.value).toMatchObject({ estado: 'pendente', tentativas: 1 });
    expect(reservas()).toHaveLength(0);                       // a reserva do cliente foi liberada: o aviso não saiu
    sendToGroup.mockClear();
    const r = await varrerVendasNovas();
    expect(r.motivo).toBe('trava_4xx');
    expect(sendToGroup).not.toHaveBeenCalled();
  });

  it('falha provada: tenta de novo até 5 e na 5ª vira falhou com UM e-mail; depois nunca mais', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta());
    sendToGroup.mockRejectedValue(new Error('HTTP 429 too many requests'));
    for (let i = 0; i < 5; i++) { await varrerVendasNovas(); liberarLinha(); }
    expect(sendToGroup).toHaveBeenCalledTimes(5);
    expect(claim('p:V-1')?.value).toMatchObject({ estado: 'falhou', tentativas: 5 });
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(5);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
  });

  it('erro ambíguo (timeout/5xx): falhou na hora, 1 e-mail e NUNCA reenvia', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta());
    sendToGroup.mockRejectedValue(new Error('HTTP 502 bad gateway'));
    await varrerVendasNovas();
    expect(claim('p:V-1')?.value).toMatchObject({ estado: 'falhou', ambiguo: true });
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    expect(reservas()).toHaveLength(0);
    sendToGroup.mockReset().mockResolvedValue({ messageId: 'm' });
    liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
  });

  it('?seco: o dry mostra o que enviaria (1ª de cada cliente) e não envia, não toma claim, não reserva', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta({ codigo: 'V-D1', cliente_nome: 'Maria Souza', cliente_cidade: 'Araguari' }));
    tabelas.agendamentos!.push(card({ id: 9, cliente_nome: 'Maria Souza', cidade: 'Araguari' }), card({ id: 10, cliente_nome: 'Posto Novo Sol', cidade: 'Ituiutaba' }), card({ id: 11, cliente_nome: 'Posto Sem Pos Venda', cidade: 'Ituiutaba' }));
    tabelas.system_state!.push({ key: 'pos_venda:10', value: { valor: 1000 }, updated_at: minAtras(1) });
    const r = await varrerVendasNovas({ dry: true });
    expect(r.itens?.map(i => i.codigo)).toEqual(['p:V-D1', 'a:10']);   // a:11 (B sem pos_venda) ainda espera
    expect(r.itens![0]!.texto).toContain('Código: V-D1');
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claimsDeVenda()).toHaveLength(0);
    expect(reservas()).toHaveLength(0);
  });
});

describe('espera da fonte B pelo pos_venda (corrida do eletroposto)', () => {
  const pv = (id: number, valor: number | null = 65490.5) => tabelas.system_state!.push({ key: `pos_venda:${id}`, value: { valor, modelo: 'chave_na_mao' }, updated_at: minAtras(0) });

  it('1ª passada da B sem pos_venda: 0 envios, estado aguardando com o carimbo, sem reservar cliente nem gastar vez/teto', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 60 }));
    const r = await varrerVendasNovas();
    expect(r.enviados).toBe(0);
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claim('a:60')?.value).toMatchObject({ estado: 'aguardando', tentativas: 0 });
    expect(Date.parse(claim('a:60')!.value.visto)).toBeGreaterThan(Date.now() - 60_000);
    expect(reservas()).toHaveLength(0);
    expect(tabelas.system_state!.some(x => x.key === CHAVE_VEZ_AVULSA)).toBe(false);
  });

  it('2ª passada com o pos_venda já gravado: envia com o Valor', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 61, cliente_nome: 'Posto Boa Vista', vendedor_nome: 'Giovanna' }));
    await varrerVendasNovas();
    expect(sendToGroup).not.toHaveBeenCalled();
    pv(61);
    liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toBe(['🎉 Giovanna fechou uma venda de eletroposto!', 'Posto Boa Vista, Araguari', 'Valor: *R$ 65.490,50*', fechoDe('a:61')].join('\n'));
    expect(claim('a:61')?.value.estado).toBe('enviado');
  });

  it('sem pos_venda e com menos de 10 min: espera, rodada após rodada', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 62 }));
    await varrerVendasNovas();
    envelhecer('a:62', 9);
    for (let i = 0; i < 3; i++) { liberarLinha(); await varrerVendasNovas(); }
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claim('a:62')?.value.estado).toBe('aguardando');
  });

  it('com 10 min ou mais sem pos_venda: envia sem a linha de Valor', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 63, cliente_nome: 'Posto Boa Vista', vendedor_nome: 'Giovanna' }));
    await varrerVendasNovas();
    envelhecer('a:63', 10.5);
    const r = await varrerVendasNovas();
    expect(r.enviados).toBe(1);
    expect(sendToGroup.mock.calls[0]![1]).toBe(['🎉 Giovanna fechou uma venda de eletroposto!', 'Posto Boa Vista, Araguari', fechoDe('a:63')].join('\n'));
    expect(claim('a:63')?.value.estado).toBe('enviado');
  });

  it('a mesma venda aparece pela A durante a espera: só 1 mensagem (a da A) e a B vira duplicado_cliente', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 64, cliente_nome: 'Maria Souza', cidade: 'Araguari' }));
    await varrerVendasNovas();
    expect(claim('a:64')?.value.estado).toBe('aguardando');
    tabelas.propostas!.push(proposta({ codigo: 'V-A', cliente_nome: 'Maria Souza', cliente_cidade: 'Araguari MG' }));
    liberarLinha();
    const r = await varrerVendasNovas();
    expect(r.enviados).toBe(1);
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('Código: V-A');
    expect(claim('a:64')?.value.estado).toBe('duplicado_cliente');
    envelhecer('a:64', 30);   // sem efeito: já é terminal
    liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('aguardando → enviando é atômico: dois ticks ao mesmo tempo mandam a venda uma vez só', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 65 }));
    await varrerVendasNovas();
    envelhecer('a:65', 12);
    await Promise.all([varrerVendasNovas(), varrerVendasNovas()]);
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('a semente continua gravando `previo` direto para a B (sem aguardando)', async () => {
    tabelas.agendamentos!.push(card({ id: 66 }));
    await varrerVendasNovas();
    expect(claim('a:66')?.value.estado).toBe('previo');
  });
});

describe('a mesma venda pelas duas portas (ligação card → proposta)', () => {
  const pv = (id: number, valor = 65490.5) => tabelas.system_state!.push({ key: `pos_venda:${id}`, value: { valor }, updated_at: minAtras(0) });

  it('A e B da mesma venda com nome e cidade diferentes, ligadas: 1 mensagem só, a rica (a da A)', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta({ codigo: 'V-L', cliente_nome: 'Carlos Andrade', cliente_cidade: 'Uberlândia', vendido_por: 'Thiago' }));
    tabelas.agendamentos!.push(card({ id: 70, cliente_nome: 'C. A. Neto Ltda', cidade: 'Araguari', vendedor_nome: 'Giovanna' }));
    pv(70);                                                  // a B poderia sair na hora: a ligação é que a segura
    h.lig.set(70, { proposta: 'V-L' });
    await varrerVendasNovas(); liberarLinha();
    await varrerVendasNovas(); liberarLinha();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('Código: V-L');
    expect(sendToGroup.mock.calls[0]![1]).toContain('Sistema de 12,3 kWp');
    expect(claim('p:V-L')?.value.estado).toBe('enviado');
    expect(claim('a:70')?.value.estado).toBe('enviado');     // o card, quando aparece, não reavisa
  });

  it('B aguardando e depois chega a A ligada: só a mensagem da A (rica, com o consultor do card se a A não tem)', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 71, cliente_nome: 'Posto Boa Vista', vendedor_nome: 'Giovanna' }));
    await varrerVendasNovas();
    expect(claim('a:71')?.value.estado).toBe('aguardando');
    const visto = claim('a:71')!.value.visto;
    tabelas.propostas!.push(proposta({ codigo: 'V-M', cliente_nome: 'Outro Nome Qualquer', vendido_por: '', consultor_nome: '' }));
    h.lig.set(71, { proposta: 'V-M' });
    liberarLinha();
    const r = await varrerVendasNovas();
    expect(r.enviados).toBe(1);
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('🎉 Giovanna fechou uma venda de energia solar!');
    expect(sendToGroup.mock.calls[0]![1]).toContain('Código: V-M');
    expect(claim('a:71')?.value.estado).toBe('enviado');
    expect(claim('p:V-M')?.value.estado).toBe('enviado');
    expect(visto).toBeTruthy();
    envelhecer('a:71', 30); liberarLinha();                  // passados os 10 min, a B não sai (o claim é terminal)
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('A ligada a um card que já foi enviado: herda em silêncio (0 mensagens, `duplicado_cliente`)', async () => {
    jaSemeado();
    tabelas.system_state!.push({ key: 'venda_aviso:a:72', value: { estado: 'enviado', tentativas: 1 }, updated_at: minAtras(5) });
    tabelas.propostas!.push(proposta({ codigo: 'V-N', cliente_nome: 'Nome Totalmente Diferente' }));
    h.lig.set(72, { proposta: 'V-N' });
    const r = await varrerVendasNovas();
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(r.duplicados).toBe(1);
    expect(claim('p:V-N')?.value.estado).toBe('duplicado_cliente');
    expect(reservas()).toHaveLength(0);
  });

  it('semente: A ligada depois a um card `previo` herda `previo` e dá 0 mensagens', async () => {
    tabelas.agendamentos!.push(card({ id: 73, cliente_nome: 'Posto Velho' }));
    await varrerVendasNovas();                               // semente: a:73 = previo
    expect(claim('a:73')?.value.estado).toBe('previo');
    tabelas.propostas!.push(proposta({ codigo: 'V-P', cliente_nome: 'Cliente Antigo Ligado Agora' }));
    h.lig.set(73, { proposta: 'V-P' });
    liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claim('p:V-P')?.value.estado).toBe('previo');
  });

  it('se a leitura da ligação falha, a rodada inteira pula (nem semeia, nem envia)', async () => {
    tabelas.propostas!.push(proposta());
    h.ligFalha = true;
    expect((await varrerVendasNovas()).motivo).toBe('erro_leitura');
    expect(tabelas.system_state).toHaveLength(0);
    jaSemeado();
    expect((await varrerVendasNovas()).motivo).toBe('erro_leitura');
    expect(sendToGroup).not.toHaveBeenCalled();
  });

  it('o envio da A ligada que falha de forma provada devolve o claim do card ao que era (aguardando) e não deixa resto', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 74 }));
    await varrerVendasNovas();
    tabelas.propostas!.push(proposta({ codigo: 'V-Q' }));
    h.lig.set(74, { proposta: 'V-Q' });
    sendToGroup.mockRejectedValueOnce(new Error('HTTP 429 too many requests'));
    liberarLinha();
    await varrerVendasNovas();
    expect(claim('p:V-Q')?.value.estado).toBe('pendente');
    expect(claim('a:74')?.value.estado).toBe('aguardando');
    expect(reservas()).toHaveLength(0);
    liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(2);
    expect(claim('a:74')?.value.estado).toBe('enviado');
  });
});

describe('disjuntor da semente', () => {
  it('semente com 0 vendas no total NÃO grava o marcador (tenta de novo no próximo tick)', async () => {
    const r = await varrerVendasNovas();
    expect(r.motivo).toBe('semente_vazia');
    expect(tabelas.system_state).toHaveLength(0);
    tabelas.propostas!.push(proposta());
    expect((await varrerVendasNovas()).motivo).toBe('semente');
    expect(tabelas.system_state!.some(x => x.key === CHAVE_SEMENTE_VENDA)).toBe(true);
  });

  it('6 vendas novas de uma vez: 0 envios, 6 `previo` e 1 e-mail ao dono (sem dado de cliente)', async () => {
    jaSemeado();
    for (let i = 0; i < 4; i++) tabelas.propostas!.push(proposta());
    tabelas.agendamentos!.push(card(), card());
    const r = await varrerVendasNovas();
    expect(r.motivo).toBe('disjuntor');
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claimsDeVenda().filter(c => c.value.estado === 'previo')).toHaveLength(6);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(sendOpsAlert.mock.calls[0])).not.toMatch(/Carlos|Posto|Uberl/);
    liberarLinha();
    await varrerVendasNovas();                               // já são previas: nada de novo, nada de e-mail repetido
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
  });

  it('5 vendas novas de uma vez ainda é normal: não aciona o disjuntor', async () => {
    jaSemeado();
    for (let i = 0; i < 5; i++) tabelas.propostas!.push(proposta());
    const r = await varrerVendasNovas();
    expect(r.motivo).not.toBe('disjuntor');
    expect(r.enviados).toBe(1);
    expect(sendOpsAlert).not.toHaveBeenCalled();
  });

  it('as vendas que herdam o card (sem mensagem) não contam para o disjuntor', async () => {
    jaSemeado();
    for (let i = 0; i < 6; i++) {
      tabelas.system_state!.push({ key: `venda_aviso:a:${200 + i}`, value: { estado: 'enviado' }, updated_at: minAtras(90) });
      tabelas.propostas!.push(proposta({ codigo: `H-${i}` }));
      h.lig.set(200 + i, { proposta: `H-${i}` });
    }
    const r = await varrerVendasNovas();
    expect(r.motivo).not.toBe('disjuntor');
    expect(sendOpsAlert).not.toHaveBeenCalled();
    expect(claimsDeVenda().filter(c => c.value.estado === 'duplicado_cliente')).toHaveLength(6);
  });
});

describe('claim atômico do aguardando (update condicional isolado)', () => {
  it('com a vez e o espaçamento liberados, dois ticks concorrentes mandam 1 mensagem só', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 80 }));
    await varrerVendasNovas();
    envelhecer('a:80', 15);
    h.vezLivre = true;                                       // nada de vez: só o update aguardando → enviando segura o 2º tick
    liberarLinha();
    await Promise.all([varrerVendasNovas(), varrerVendasNovas(), varrerVendasNovas()]);
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(claim('a:80')?.value.estado).toBe('enviado');
  });
});

describe('o card fecha junto com a proposta ligada (rodada 2 da revisão)', () => {
  const carimbos = () => tabelas.system_state!.filter(r => String(r.key).startsWith('solardoc_aviso_sent:'));

  it('o carimbo do envio leva as DUAS chaves: a da proposta e a do card', async () => {
    jaSemeado();
    tabelas.agendamentos!.push(card({ id: 90 }));
    await varrerVendasNovas();
    tabelas.propostas!.push(proposta({ codigo: 'V-K' }));
    h.lig.set(90, { proposta: 'V-K' });
    liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(carimbos().some(c => c.value.chaves.includes('venda_aviso:p:V-K') && c.value.chaves.includes('venda_aviso:a:90'))).toBe(true);
  });

  it('o processo caiu entre o envio e a gravação: o carimbo fecha a proposta E o card como enviado, e ninguém reenvia', async () => {
    jaSemeado();
    const velho = minAtras(11);
    tabelas.propostas!.push(proposta({ codigo: 'V-C', cliente_nome: 'Maria Souza' }));
    tabelas.agendamentos!.push(card({ id: 91, cliente_nome: 'Outro Nome Qualquer' }));
    h.lig.set(91, { proposta: 'V-C' });
    tabelas.system_state!.push(
      { key: 'venda_aviso:p:V-C', value: { estado: 'enviando', tentativas: 0, em: velho }, updated_at: velho },
      { key: 'venda_aviso:a:91', value: { estado: 'enviando', tentativas: 0, em: velho }, updated_at: velho },
      { key: 'solardoc_aviso_sent:caiu', value: { chaves: ['venda_aviso:p:V-C', 'venda_aviso:a:91'] }, updated_at: minAtras(10.5) },
    );
    await varrerVendasNovas();                               // a proposta é retomada pelo carimbo
    expect(claim('p:V-C')?.value.estado).toBe('enviado');
    await varrerVendasNovas();                               // e o card, que ficaria `enviando`, fecha junto
    expect(claim('a:91')?.value.estado).toBe('enviado');
    liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup).not.toHaveBeenCalled();
  });

  it('venda enviada ANTES de a ligação existir: quando a ligação aparece o card fecha, e sem a proposta na leitura o card não volta como venda nova', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta({ codigo: 'V-T', cliente_nome: 'Carlos Andrade' }));
    await varrerVendasNovas(); liberarLinha();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    tabelas.agendamentos!.push(card({ id: 92, cliente_nome: 'Nome Bem Diferente' }));
    h.lig.set(92, { proposta: 'V-T' });
    await varrerVendasNovas(); liberarLinha();               // a B some da lista (a A está na leitura) e o card fecha
    expect(claim('a:92')?.value.estado).toBe('duplicado_cliente');
    tabelas.propostas = [];                                  // venda desfeita (ou fora das 200 mais novas)
    await varrerVendasNovas(); liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(claim('a:92')?.value.estado).toBe('duplicado_cliente');
  });

  it('proposta duplicada por cliente fecha o card junto (aguardando → duplicado_cliente)', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta({ codigo: 'V-X1', cliente_nome: 'Maria Souza', cliente_cidade: 'Araguari' }));
    await varrerVendasNovas(); liberarLinha();
    tabelas.agendamentos!.push(card({ id: 93, cliente_nome: 'Foo Bar Posto' }));
    await varrerVendasNovas();
    expect(claim('a:93')?.value.estado).toBe('aguardando');
    tabelas.propostas!.push(proposta({ codigo: 'V-X2', cliente_nome: 'Maria Souza', cliente_cidade: 'Araguari' }));
    h.lig.set(93, { proposta: 'V-X2' });
    liberarLinha();
    await varrerVendasNovas();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(claim('p:V-X2')?.value.estado).toBe('duplicado_cliente');
    expect(claim('a:93')?.value.estado).toBe('duplicado_cliente');
  });

  it('o disjuntor semeia TODAS as vendas lidas, inclusive os cards que a unificação tirou da lista', async () => {
    jaSemeado();
    for (let i = 0; i < 6; i++) {
      tabelas.propostas!.push(proposta({ codigo: `D-${i}` }));
      tabelas.agendamentos!.push(card({ id: 300 + i }));
      h.lig.set(300 + i, { proposta: `D-${i}` });
    }
    expect((await varrerVendasNovas()).motivo).toBe('disjuntor');
    for (let i = 0; i < 6; i++) expect(claim(`a:${300 + i}`)?.value.estado).toBe('previo');
    expect(sendToGroup).not.toHaveBeenCalled();
  });

  it('disjuntor: se a gravação dos `previo` falhar, NÃO manda e-mail (não repete a cada 2 min); grava e só então avisa, uma vez', async () => {
    jaSemeado();
    for (let i = 0; i < 6; i++) tabelas.propostas!.push(proposta());
    h.falhaInsert = true;
    for (let i = 0; i < 3; i++) expect((await varrerVendasNovas()).motivo).toBe('erro_semente');
    expect(sendOpsAlert).not.toHaveBeenCalled();
    expect(sendToGroup).not.toHaveBeenCalled();
    h.falhaInsert = false;
    expect((await varrerVendasNovas()).motivo).toBe('disjuntor');
    await varrerVendasNovas();
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
  });

  it('proposta e card concorrentes na MESMA chave a:X (um tick pela A ligada, outro pela B sem ver a ligação): 1 envio', async () => {
    jaSemeado();
    tabelas.propostas!.push(proposta({ codigo: 'V-R', cliente_nome: 'Carlos Andrade' }));
    tabelas.agendamentos!.push(card({ id: 94, cliente_nome: 'Posto Nome Diferente' }));
    tabelas.system_state!.push({ key: 'pos_venda:94', value: { valor: 1000 }, updated_at: minAtras(0) });   // a B poderia sair na hora
    h.lig.set(94, { proposta: 'V-R' });
    h.ligSoNaPrimeira = true;                                // só o 1º tick enxerga a ligação
    h.vezLivre = true;                                       // nada de vez: só os claims seguram
    liberarLinha();
    await Promise.all([varrerVendasNovas(), varrerVendasNovas()]);
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });
});
