import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';

// Aviso de orçamento no grupo de vendas (11/12/2026). Banco em memória (system_state e propostas) e sendToGroup de mentira:
// nenhuma mensagem real sai daqui.
type Linha = Record<string, any>;
const tabelas: Record<string, Linha[]> = { system_state: [], propostas: [] };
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
  let likePre = '';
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
    like: (c: string, pat: string) => { const pre = pat.replace(/%$/, ''); likePre = pre; filtros.push(r => String(r[c]).startsWith(pre)); return q; },
    order: (col: string, o?: { ascending?: boolean }) => { ordem = { col, asc: o?.ascending !== false }; return q; },
    limit: (n: number) => { max = n; return q; },
    maybeSingle: () => { unico = true; return q; },
    then: (res: (v: unknown) => unknown) => {
      let alvo = tabelas[tabela]!.filter(r => filtros.every(f => f(r)));
      if (h.falhaLike && tabela === 'system_state' && op === 'select' && likePre === h.falhaLike) return res({ data: null, error: { message: 'leitura falhou (teste)' } });
      if (h.falhaLeituraPropostas && tabela === 'propostas' && op === 'select') return res({ data: null, error: { message: 'leitura falhou (teste)' } });
      if (op === 'insert') {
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
        alvo = [...alvo].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1));
      }
      const lista = alvo.slice(0, max).map(r => ({ ...r }));
      return res({ data: unico ? (lista[0] ?? null) : lista, error: null });
    },
  };
  return q;
}

const h = vi.hoisted(() => ({ grupoConst: '120363420421710389-group', falhaLeituraPropostas: false, falhaLike: '' }));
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
vi.mock('../services/gerador/orcamentoGrupoId', () => ({ get GRUPO_ORCAMENTOS_ID() { return h.grupoConst; } }));

import { varrerOrcamentosNovos, grupoOrcamentos, provadoNaoEnviado, CHAVE_JANELA_ORCAMENTO, CHAVE_TRAVA_ORCAMENTO } from '../services/gerador/orcamentoGrupo';
import { montarTextoOrcamento, valorDoOrcamento, reaisPtBr } from '../services/gerador/orcamentoAvisoTexto';
import { TEMPOS_AVISO, CHAVE_VEZ_AVULSA, CHAVE_TRAVA_4XX, paradaDoGrupo } from '../services/solardoc/avisoGrupoSolardoc';
import { mountOrcamentoAviso, zerarCooldownKickOrcamento } from '../routes/geradorOrcamentoAviso';

const GRUPO = '120363420421710389-group';
const AGENDAMENTO = '120363424419098566-group';
const ELETROPOSTO = '120363410228854732-group';
const minAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

const claim = (codigo: string) => tabelas.system_state!.find(r => r.key === `orcamento_aviso:${codigo}`);

let n = 0;
// Desde 14/12/2026 é UM aviso por cliente: cada linha de teste nasce com um cliente diferente (o 1º de cada tipo mantém o nome do texto);
// os testes do mesmo cliente passam cliente_nome/cliente_cidade de propósito (ver orcamentoGrupoCliente.test.ts).
const vezes: Record<string, number> = {};
const sufixo = (t: string): string => { vezes[t] = (vezes[t] ?? 0) + 1; return vezes[t]! > 1 ? ` ${vezes[t]}` : ''; };
const solar = (o: Linha = {}): Linha => { const i = ++n; return {
  codigo: `SOL-${i}`, tipo: 'solar', consultor_nome: 'Diego', cliente_nome: `Carlos Andrade${sufixo('s')}`, cliente_cidade: 'Uberlândia',
  kwp: 8.2, dados: { precoVista: 48900, precoOrcamento: 52000, item: { kwp: 8.2 } }, created_at: minAtras(5), ...o,
}; };
const eletroposto = (o: Linha = {}): Linha => { const i = ++n; return {
  codigo: `EP-${i}`, tipo: 'eletroposto', consultor_nome: 'Thiago', cliente_nome: `Posto Boa Vista${sufixo('e')}`, cliente_cidade: 'Araguari',
  kwp: null, dados: { produto: 'eletroposto', total: 65490.5 }, created_at: minAtras(4), ...o,
}; };
const equipamento = (o: Linha = {}): Linha => { const i = ++n; return {
  codigo: `EQ-${i}`, tipo: 'eletroposto', consultor_nome: 'Giovanna', cliente_nome: `Auto Posto Sol${sufixo('q')}`, cliente_cidade: 'Ituiutaba',
  kwp: null, dados: { produto: 'equipamento', total: 12000 }, created_at: minAtras(3), ...o,
}; };

/** Simula o tempo passando para as travas da linha: carimbos e a vez ficam velhos, e a pausa e os erros da linha somem. */
function liberarLinha(): void {
  const velho = minAtras(10);
  tabelas.system_state = tabelas.system_state!.filter(r => r.key !== 'ag5040_linha_pausa' && r.key !== 'ag5040_linha_erros' && r.key !== CHAVE_TRAVA_ORCAMENTO);
  for (const r of tabelas.system_state!) {
    if (String(r.key).startsWith('solardoc_aviso_sent:')) r.updated_at = velho;
    if (r.key === CHAVE_VEZ_AVULSA) r.updated_at = new Date(0).toISOString();
  }
}

beforeEach(() => {
  tabelas.system_state = [];
  tabelas.propostas = [];
  n = 0;
  for (const k of Object.keys(vezes)) delete vezes[k];
  h.grupoConst = GRUPO;
  h.falhaLeituraPropostas = false;
  h.falhaLike = '';
  sendToGroup.mockReset().mockImplementation(async () => ({ messageId: 'm1' }));
  sendOpsAlert.mockReset().mockResolvedValue(undefined);
  emCooldown.mockReset().mockReturnValue(false);
  TEMPOS_AVISO.sorteio = () => 0;
  zerarCooldownKickOrcamento();
  delete process.env.ORCAMENTO_AVISO_OFF;
  delete process.env.ZAPI_ORCAMENTO_GRUPO_ID;
  delete process.env.ZAPI_SOLARDOC_GRUPO_ID;
  delete process.env.ZAPI_IO_GROUP_ID;
  delete process.env.IO_GRUPO_ELETROPOSTO_ID;
});
afterEach(() => { vi.restoreAllMocks(); });

describe('texto do aviso', () => {
  it('(1) um orçamento novo de cada tipo gera UM envio com o texto certo, para o grupo certo, pela linha io', async () => {
    tabelas.propostas!.push(solar(), eletroposto(), equipamento());
    for (let i = 0; i < 3; i++) { await varrerOrcamentosNovos(); liberarLinha(); }
    expect(sendToGroup).toHaveBeenCalledTimes(3);
    const textos = sendToGroup.mock.calls.map(c => c[1]);
    expect(sendToGroup.mock.calls.every(c => c[0] === GRUPO && c[2] === 'io')).toBe(true);
    expect(textos).toContain([
      '📄 Diego gerou um orçamento solar', 'Carlos Andrade, Uberlândia', 'Sistema de 8,2 kWp', 'Valor: R$ 48.900', 'Código: SOL-1',
    ].join('\n'));
    expect(textos).toContain([
      '📄 Thiago gerou um orçamento de eletroposto', 'Posto Boa Vista, Araguari', 'Valor: R$ 65.490,50', 'Código: EP-2',
    ].join('\n'));
    expect(textos).toContain([
      '📄 Giovanna gerou um orçamento de equipamento', 'Auto Posto Sol, Ituiutaba', 'Valor: R$ 12.000', 'Código: EQ-3',
    ].join('\n'));
  });

  it('(10) campo ausente some a linha inteira: nunca undefined, null, vírgula solta ou kWp sem número', () => {
    const base = solar({ codigo: 'X-1' });
    const t = (o: Linha) => montarTextoOrcamento({ ...base, ...o } as any);
    expect(t({ consultor_nome: null }).split('\n')[0]).toBe('📄 Alguém gerou um orçamento solar');
    expect(t({ cliente_nome: null }).split('\n')[1]).toBe('Em Uberlândia');
    expect(t({ cliente_cidade: '' }).split('\n')[1]).toBe('Carlos Andrade');
    const semOs2 = t({ cliente_nome: '', cliente_cidade: undefined });
    expect(semOs2.split('\n')[1]).toBe('Sistema de 8,2 kWp');
    const semKwp = t({ kwp: null, dados: { precoVista: 48900 } });
    expect(semKwp).not.toMatch(/kWp/);
    expect(t({ kwp: 0 })).not.toMatch(/kWp/);
    expect(t({ dados: { precoVista: 0, precoOrcamento: Number.NaN } })).not.toMatch(/Valor/);
    expect(t({ dados: null })).not.toMatch(/Valor/);
    expect(t({ dados: { precoVista: 'R$ 48.900,50' } })).toContain('Valor: R$ 48.900,50');
    expect(t({ tipo: null, kwp: null, dados: {} }).split('\n')[0]).toBe('📄 Diego gerou um orçamento');
    expect(t({ kwp: 8 }).split('\n')[2]).toBe('Sistema de 8 kWp');
    for (const o of [{ consultor_nome: undefined }, { cliente_nome: 'undefined' }, { cliente_cidade: 'null' }, { codigo: null }, { dados: { item: {} }, kwp: undefined }]) {
      const txt = t(o);
      expect(txt).not.toMatch(/undefined|null|NaN/);
      expect(txt).not.toMatch(/,\s*$|,\s*\n/m);
    }
  });

  it('valor: de onde vem em cada montador (solar, eletroposto link, equipamento, completo)', () => {
    expect(valorDoOrcamento({ tipo: 'solar', dados: { precoVista: 40000, precoOrcamento: 45000 } })).toBe(40000);
    expect(valorDoOrcamento({ tipo: 'solar', dados: { precoOrcamento: 45000 } })).toBe(45000);
    expect(valorDoOrcamento({ tipo: 'eletroposto', dados: { total: 9000 } })).toBe(9000);
    expect(valorDoOrcamento({ tipo: 'eletroposto', dados: { produto: 'equipamento', total: 65490 } })).toBe(65490);
    expect(valorDoOrcamento({ tipo: 'eletroposto', dados: { produto: 'eletroposto', doc: 'completo', ent: { invest: 250000 } } })).toBe(250000);
    expect(reaisPtBr(1234567)).toBe('R$ 1.234.567');
    expect(reaisPtBr(999.9)).toBe('R$ 999,90');
  });
});

describe('dedupe, janela e falhas', () => {
  it('(2) a segunda varredura do mesmo código não envia nada', async () => {
    tabelas.propostas!.push(solar());
    await varrerOrcamentosNovos(); liberarLinha();
    await varrerOrcamentosNovos(); liberarLinha();
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(claim('SOL-1')?.value.estado).toBe('enviado');
  });

  it('(3) duas varreduras ao mesmo tempo mandam uma vez só', async () => {
    tabelas.propostas!.push(solar());
    await Promise.all([varrerOrcamentosNovos(), varrerOrcamentosNovos()]);
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('(4) falha que PROVA que não saiu libera o claim, retenta no próximo tick, na 5ª marca falhou e manda UM e-mail', async () => {
    tabelas.propostas!.push(solar());
    sendToGroup.mockRejectedValue(new Error('HTTP 429 too many requests'));
    await varrerOrcamentosNovos();
    expect(claim('SOL-1')?.value).toMatchObject({ estado: 'pendente', tentativas: 1 });
    expect(sendOpsAlert).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i++) { liberarLinha(); await varrerOrcamentosNovos(); }
    expect(sendToGroup).toHaveBeenCalledTimes(5);
    expect(claim('SOL-1')?.value).toMatchObject({ estado: 'falhou', tentativas: 5 });
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    liberarLinha(); await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(5);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
  });

  it('(4b) falha e depois sucesso: sai uma vez e fica enviado', async () => {
    tabelas.propostas!.push(solar());
    sendToGroup.mockRejectedValueOnce(new Error('HTTP 429 too many requests'));
    await varrerOrcamentosNovos(); liberarLinha();
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(2);
    expect(claim('SOL-1')?.value.estado).toBe('enviado');
  });

  it('(5) a 1ª execução usa a janela de 60 min e ignora o que é mais velho; o claim não pega linha de mais de 24 h', async () => {
    tabelas.propostas!.push(solar({ created_at: minAtras(90) }), eletroposto({ created_at: minAtras(30) }));
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('EP-2');
    const desde = Date.parse(tabelas.system_state!.find(r => r.key === CHAVE_JANELA_ORCAMENTO)!.value.desde);
    expect(Math.abs(Date.now() - 60 * 60_000 - desde)).toBeLessThan(60_000 * 31);   // gravado em agora - 60 min (depois avança sobre o resolvido)
    expect(claim('SOL-1')).toBeUndefined();

    // marcador antigo (30 h): ainda assim nada com mais de 24 h
    tabelas.system_state = [{ key: CHAVE_JANELA_ORCAMENTO, value: { desde: minAtras(30 * 60) }, updated_at: minAtras(30 * 60) }];
    tabelas.propostas = [solar({ codigo: 'VELHO', created_at: minAtras(25 * 60) }), solar({ codigo: 'NOVO', created_at: minAtras(2) })];
    sendToGroup.mockClear();
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('NOVO');
    expect(claim('VELHO')?.value.estado).toBe('expirado');   // não some calado: ver o teste (4) de 24 h
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
  });

  it('o marcador anda sobre o que já foi avisado e não passa de um pendente', async () => {
    tabelas.propostas!.push(solar({ created_at: minAtras(20) }), eletroposto({ created_at: minAtras(10) }));
    await varrerOrcamentosNovos();                        // envia o 1º; o 2º espera a linha
    const d1 = Date.parse(tabelas.system_state!.find(r => r.key === CHAVE_JANELA_ORCAMENTO)!.value.desde);
    expect(d1).toBeLessThanOrEqual(Date.now() - 20 * 60_000 + 1000 - 0);   // não passou do 1º (folga de 2 min: alvo = 20 min atrás - 2 min no máximo)
    liberarLinha();
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(2);
    liberarLinha();
    await varrerOrcamentosNovos();                        // tudo resolvido: o marcador avança
    const d2 = Date.parse(tabelas.system_state!.find(r => r.key === CHAVE_JANELA_ORCAMENTO)!.value.desde);
    expect(d2).toBeGreaterThan(d1);
    expect(sendToGroup).toHaveBeenCalledTimes(2);
  });

  it('leitura de propostas que falha: não envia e não quebra', async () => {
    tabelas.propostas!.push(solar());
    h.falhaLeituraPropostas = true;
    const r = await varrerOrcamentosNovos();
    expect(r.motivo).toBe('erro_leitura');
    expect(sendToGroup).not.toHaveBeenCalled();
  });
});

describe('grupo, kill-switch e anti-ban', () => {
  it('(6) grupo vazio ou igual ao de agendamento ou ao do eletroposto: não envia e manda no máximo 1 e-mail por dia', async () => {
    tabelas.propostas!.push(solar());
    h.grupoConst = '';
    expect((await varrerOrcamentosNovos()).motivo).toBe('sem_grupo');
    await varrerOrcamentosNovos();
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);

    h.grupoConst = GRUPO;
    process.env.ZAPI_ORCAMENTO_GRUPO_ID = AGENDAMENTO;
    expect(grupoOrcamentos()).toBe('');
    expect((await varrerOrcamentosNovos()).motivo).toBe('sem_grupo');
    process.env.ZAPI_ORCAMENTO_GRUPO_ID = ELETROPOSTO.replace('-group', '@g.us');
    expect(grupoOrcamentos()).toBe('');
    process.env.ZAPI_ORCAMENTO_GRUPO_ID = '';
    process.env.ZAPI_IO_GROUP_ID = GRUPO;                 // o grupo do agendamento configurado igual ao de orçamentos
    expect(grupoOrcamentos()).toBe('');
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claim('SOL-1')).toBeUndefined();               // sem grupo, nada é reivindicado: continua valendo quando o id voltar
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);        // o mesmo dia: o e-mail não repete

    delete process.env.ZAPI_IO_GROUP_ID;
    process.env.ZAPI_ORCAMENTO_GRUPO_ID = '120363111111111111-group';
    expect(grupoOrcamentos()).toBe('120363111111111111-group');   // a env vale por cima
  });

  it('(7) ORCAMENTO_AVISO_OFF=1 desliga o envio', async () => {
    tabelas.propostas!.push(solar());
    process.env.ORCAMENTO_AVISO_OFF = '1';
    const r = await varrerOrcamentosNovos();
    expect(r.motivo).toBe('desligado');
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(tabelas.system_state).toHaveLength(0);
    delete process.env.ORCAMENTO_AVISO_OFF;
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);          // desligar não perde: o que ficou sai quando religa
  });

  it('(8) espaçamento da linha ocupado: não envia, não reivindica e o orçamento continua pendente até liberar', async () => {
    tabelas.propostas!.push(solar());
    const agora = new Date().toISOString();
    tabelas.system_state!.push({ key: 'solardoc_aviso_sent:123:abc', value: { chaves: [] }, updated_at: agora });   // outro robô acabou de enviar
    const r = await varrerOrcamentosNovos();
    expect(r.motivo).toBe('espacando');
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claim('SOL-1')).toBeUndefined();
    liberarLinha();
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('(8b) a vez de 2 min é de outro aviso: devolve o claim sem gastar tentativa e envia no tick seguinte', async () => {
    tabelas.propostas!.push(solar());
    tabelas.system_state!.push({ key: CHAVE_VEZ_AVULSA, value: { em: new Date().toISOString() }, updated_at: new Date().toISOString() });
    const r = await varrerOrcamentosNovos();
    expect(r.motivo).toBe('vez_ocupada');
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claim('SOL-1')?.value).toMatchObject({ estado: 'pendente', tentativas: 0 });
    liberarLinha();
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(claim('SOL-1')?.value.estado).toBe('enviado');
  });

  it('(8c) teto da linha (40 por hora) cheio: não envia e fica pendente; pausa da linha e cooldown também seguram', async () => {
    tabelas.propostas!.push(solar());
    for (let i = 0; i < 40; i++) tabelas.system_state!.push({ key: `linha_x:${i}`, value: {}, updated_at: minAtras(10) });
    expect((await varrerOrcamentosNovos()).motivo).toBe('teto');
    tabelas.system_state = tabelas.system_state!.filter(r => !String(r.key).startsWith('linha_x:'));
    tabelas.system_state!.push({ key: 'ag5040_linha_pausa', value: { ate: new Date(Date.now() + 600_000).toISOString() }, updated_at: new Date().toISOString() });
    expect((await varrerOrcamentosNovos()).motivo).toBe('linha_pausada');
    tabelas.system_state = tabelas.system_state!.filter(r => r.key !== 'ag5040_linha_pausa');
    emCooldown.mockReturnValue(true);
    expect((await varrerOrcamentosNovos()).motivo).toBe('cooldown');
    expect(sendToGroup).not.toHaveBeenCalled();
    emCooldown.mockReturnValue(false);
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('(8d) 12 avisos de orçamento por hora: o 13º espera', async () => {
    for (let i = 0; i < 12; i++) tabelas.system_state!.push({ key: `orcamento_aviso:ANT-${i}`, value: { estado: 'enviado' }, updated_at: minAtras(30) });
    tabelas.propostas!.push(solar());
    expect((await varrerOrcamentosNovos()).motivo).toBe('teto');
    expect(sendToGroup).not.toHaveBeenCalled();
  });

  it('(9) com o espaçamento da linha ocupado e 2 pendentes: 0 na 1ª execução, 1 por vez depois; o outro continua pendente e sai quando a trava libera', async () => {
    tabelas.propostas!.push(solar({ created_at: minAtras(10) }), eletroposto({ created_at: minAtras(9) }));
    tabelas.system_state!.push({ key: 'solardoc_aviso_sent:9:z', value: { chaves: [] }, updated_at: new Date().toISOString() });   // outro robô acabou de enviar
    const r0 = await varrerOrcamentosNovos();
    expect(r0).toMatchObject({ enviados: 0, motivo: 'espacando', candidatos: 2 });
    expect(sendToGroup).not.toHaveBeenCalled();

    liberarLinha();
    const r1 = await varrerOrcamentosNovos();             // o próprio envio deixa o carimbo: a trava fecha de novo para o 2º
    expect(r1.enviados).toBe(1);
    expect(r1.motivo).toBe('espacando');
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('SOL-1');
    expect(claim('EP-2')).toBeUndefined();                // continua pendente de verdade: nem claim tomou

    const r2 = await varrerOrcamentosNovos();            // trava ainda fechada: nada sai
    expect(r2.enviados).toBe(0);
    expect(sendToGroup).toHaveBeenCalledTimes(1);

    liberarLinha();
    const r3 = await varrerOrcamentosNovos();
    expect(r3.enviados).toBe(1);
    expect(sendToGroup).toHaveBeenCalledTimes(2);
    expect(sendToGroup.mock.calls[1]![1]).toContain('EP-2');
    expect(claim('EP-2')?.value.estado).toBe('enviado');
  });

  it('(9b) o limite de 3 por execução vale mesmo se as travas liberassem entre os envios', async () => {
    for (let i = 0; i < 5; i++) tabelas.propostas!.push(solar({ created_at: minAtras(10 - i) }));
    sendToGroup.mockImplementation(async () => { liberarLinha(); return { messageId: 'm' }; });   // só para provar o teto de 3
    const r1 = await varrerOrcamentosNovos();
    expect(r1.enviados).toBe(3);
    expect(r1.pendentes).toBe(2);
    liberarLinha();
    expect((await varrerOrcamentosNovos()).enviados).toBe(2);
    expect(new Set(sendToGroup.mock.calls.map(c => c[1])).size).toBe(5);
  });

  it('(1) 4xx do grupo de orçamentos grava a trava PRÓPRIA e não a quiz_aviso_trava: o aviso de compra do SolarDoc segue livre', async () => {
    tabelas.propostas!.push(solar(), eletroposto());
    sendToGroup.mockRejectedValue(new Error('HTTP 400 bad request'));
    await varrerOrcamentosNovos();
    expect(tabelas.system_state!.find(r => r.key === CHAVE_TRAVA_ORCAMENTO)?.value.status).toBe('400');
    expect(tabelas.system_state!.some(r => r.key === CHAVE_TRAVA_4XX)).toBe(false);
    expect(await paradaDoGrupo()).toBeNull();             // o que o SolarDoc lê: livre
    expect(await paradaDoGrupo(CHAVE_TRAVA_ORCAMENTO)).toMatchObject({ tipo: 'trava' });
    expect(claim('SOL-1')?.value).toMatchObject({ estado: 'pendente', tentativas: 1 });   // 4xx PROVA que não saiu: pode retentar
    // com a trava própria de pé, o orçamento espera (e não chama o grupo de novo)
    sendToGroup.mockClear();
    const r = await varrerOrcamentosNovos();
    expect(r.motivo).toBe('trava_4xx');
    expect(sendToGroup).not.toHaveBeenCalled();
  });

  it('(1b) trava 4xx do SolarDoc (quiz_aviso_trava) não segura o orçamento: só a trava própria', async () => {
    tabelas.propostas!.push(solar());
    tabelas.system_state!.push({ key: CHAVE_TRAVA_4XX, value: { ate: new Date(Date.now() + 3600_000).toISOString(), status: '403' }, updated_at: new Date().toISOString() });
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('(2) erro ambíguo (timeout, 5xx, rede) NÃO reenvia: marca falhou, 1 só tentativa e 1 e-mail', async () => {
    tabelas.propostas!.push(solar());
    sendToGroup.mockRejectedValue(new Error('timeout of 15000ms exceeded'));
    await varrerOrcamentosNovos();
    expect(claim('SOL-1')?.value).toMatchObject({ estado: 'falhou', tentativas: 1, ambiguo: true });
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 3; i++) { liberarLinha(); await varrerOrcamentosNovos(); }
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    // o critério: o que prova que não saiu retenta; o resto, não
    expect(provadoNaoEnviado(new Error('HTTP 429 too many requests'))).toBe(true);
    expect(provadoNaoEnviado(new Error('HTTP 404 not found'))).toBe(true);
    expect(provadoNaoEnviado(new Error('instance disconnected'))).toBe(true);
    expect(provadoNaoEnviado(new Error('HTTP 408'))).toBe(false);
    expect(provadoNaoEnviado(new Error('HTTP 502 bad gateway'))).toBe(false);
    expect(provadoNaoEnviado(new Error('fetch failed'))).toBe(false);
    expect(provadoNaoEnviado(undefined)).toBe(false);
  });

  it('(3) aviso de COMPRA pendente (grupo do SolarDoc enviável): o orçamento cede e continua pendente; sai quando a fila de compra esvazia', async () => {
    process.env.ZAPI_SOLARDOC_GRUPO_ID = '120363999999999999-group';
    tabelas.propostas!.push(solar());
    tabelas.system_state!.push({ key: 'compra_aviso:cs_1', value: { tipo: 'compra_cartao', estado: 'pendente', texto: 'x' }, updated_at: minAtras(1) });
    const r = await varrerOrcamentosNovos();
    expect(r.motivo).toBe('compra_pendente');
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claim('SOL-1')).toBeUndefined();
    tabelas.system_state!.find(x => x.key === 'compra_aviso:cs_1')!.value.estado = 'enviado_cartao';   // o tick de compra esvaziou a fila
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('(3b) compra com a vez de 2 min: o orçamento cede (claim devolvido, sem gastar tentativa)', async () => {
    tabelas.propostas!.push(solar());
    tabelas.system_state!.push({ key: CHAVE_VEZ_AVULSA, value: { em: new Date().toISOString() }, updated_at: new Date().toISOString() });
    expect((await varrerOrcamentosNovos()).motivo).toBe('vez_ocupada');
    expect(claim('SOL-1')?.value).toMatchObject({ estado: 'pendente', tentativas: 0 });
  });

  it('(A1) grupo do SolarDoc SEM id (como hoje): a compra pendente não segura o orçamento', async () => {
    tabelas.propostas!.push(solar());
    tabelas.system_state!.push({ key: 'compra_aviso:cs_1', value: { estado: 'pendente', texto: 'x' }, updated_at: minAtras(1) });
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('(A2) grupo do SolarDoc com id mas travado (4xx) ou linha pausada: não é enviável, então a compra não segura', async () => {
    process.env.ZAPI_SOLARDOC_GRUPO_ID = '120363999999999999-group';
    tabelas.propostas!.push(solar());
    tabelas.system_state!.push(
      { key: 'compra_aviso:cs_1', value: { estado: 'pendente', texto: 'x' }, updated_at: minAtras(1) },
      { key: CHAVE_TRAVA_4XX, value: { ate: new Date(Date.now() + 3600_000).toISOString(), status: '403' }, updated_at: new Date().toISOString() },
    );
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('(A3) compra pendente há 40 min (mais que 30): não cede', async () => {
    process.env.ZAPI_SOLARDOC_GRUPO_ID = '120363999999999999-group';
    tabelas.propostas!.push(solar());
    tabelas.system_state!.push({ key: 'compra_aviso:cs_1', value: { estado: 'pendente', texto: 'x' }, updated_at: minAtras(40) });
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('(A4) compra pendente há 5 min com o grupo enviável cede; compra `novo` também; leitura da fila que falha cede na dúvida', async () => {
    process.env.ZAPI_SOLARDOC_GRUPO_ID = '120363999999999999-group';
    tabelas.propostas!.push(solar());
    tabelas.system_state!.push({ key: 'compra_aviso:cs_1', value: { estado: 'pendente', texto: 'x' }, updated_at: minAtras(5) });
    expect((await varrerOrcamentosNovos()).motivo).toBe('compra_pendente');
    tabelas.system_state!.find(r => r.key === 'compra_aviso:cs_1')!.value.estado = 'novo';
    expect((await varrerOrcamentosNovos()).motivo).toBe('compra_pendente');
    tabelas.system_state = tabelas.system_state!.filter(r => r.key !== 'compra_aviso:cs_1');
    h.falhaLike = 'compra_aviso:';
    expect((await varrerOrcamentosNovos()).motivo).toBe('duvida');
    expect(sendToGroup).not.toHaveBeenCalled();
    h.falhaLike = '';
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('(B) o envio do orçamento vai SEM retry interno do zapiPost (retries = 0)', async () => {
    tabelas.propostas!.push(solar());
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]).toEqual([GRUPO, expect.stringContaining('SOL-1'), 'io', 0]);
  });

  it('(C) carimbo de tentativa ANTIGA (anterior à tomada do claim) não vira enviado: o claim retomado reenvia', async () => {
    tabelas.propostas!.push(solar());
    tabelas.system_state!.push(
      { key: 'orcamento_aviso:SOL-1', value: { estado: 'enviando', tentativas: 1, em: minAtras(15) }, updated_at: minAtras(15) },   // retomado há 15 min e a função caiu
      { key: 'solardoc_aviso_sent:1:old', value: { chaves: ['orcamento_aviso:SOL-1'] }, updated_at: minAtras(40) },                    // da 1ª tentativa, que falhou provado
    );
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(claim('SOL-1')?.value.estado).toBe('enviado');
  });

  it('(D1) 30 linhas brutas, com algumas de código vazio, todas resolvidas: o marcador não trava e a mais nova sai', async () => {
    const base = Date.now() - 60 * 60_000;
    tabelas.system_state!.push({ key: CHAVE_JANELA_ORCAMENTO, value: { desde: new Date(base - 5000).toISOString() }, updated_at: minAtras(60) });
    for (let i = 0; i < 30; i++) {
      const codigo = i % 6 === 0 ? '' : `B-${i}`;
      tabelas.propostas!.push(solar({ codigo, created_at: new Date(base + i * 1000).toISOString() }));   // as 30 dentro de 30 s (< folga de 2 min)
      if (codigo) tabelas.system_state!.push({ key: `orcamento_aviso:${codigo}`, value: { estado: 'enviado' }, updated_at: minAtras(180) });
    }
    tabelas.propostas!.push(solar({ codigo: 'DEPOIS', created_at: minAtras(5) }));
    await varrerOrcamentosNovos();
    expect(sendToGroup).not.toHaveBeenCalled();
    const desde = Date.parse(tabelas.system_state!.find(r => r.key === CHAVE_JANELA_ORCAMENTO)!.value.desde);
    expect(desde).toBeGreaterThanOrEqual(base + 29 * 1000 - 1);
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('DEPOIS');
  });

  it('(D2) mais de 30 linhas com o MESMO created_at (inserção em lote): lê além da página e nenhuma pendente é pulada', async () => {
    const ts = minAtras(20);
    tabelas.system_state!.push({ key: CHAVE_JANELA_ORCAMENTO, value: { desde: minAtras(30) }, updated_at: minAtras(30) });
    for (let i = 0; i < 33; i++) {
      const codigo = `L-${i}`;
      tabelas.propostas!.push(solar({ codigo, created_at: ts }));
      if (i < 30) tabelas.system_state!.push({ key: `orcamento_aviso:${codigo}`, value: { estado: 'enviado' }, updated_at: minAtras(180) });
    }
    tabelas.propostas!.push(solar({ codigo: 'DEPOIS', created_at: minAtras(5) }));
    for (let i = 0; i < 6; i++) { await varrerOrcamentosNovos(); liberarLinha(); }
    const enviados = sendToGroup.mock.calls.map(c => String(c[1]));
    for (const c of ['L-30', 'L-31', 'L-32', 'DEPOIS']) expect(enviados.filter(t => t.includes(`Código: ${c}`))).toHaveLength(1);
    expect(sendToGroup).toHaveBeenCalledTimes(4);
  });

  it('(4) mais de 24 h sem aviso: claim expirado (não repete) e UM e-mail de resumo com a quantidade e os códigos', async () => {
    tabelas.system_state!.push({ key: CHAVE_JANELA_ORCAMENTO, value: { desde: minAtras(48 * 60) }, updated_at: minAtras(48 * 60) });
    tabelas.propostas!.push(
      solar({ codigo: 'V-1', created_at: minAtras(30 * 60) }), eletroposto({ codigo: 'V-2', created_at: minAtras(26 * 60) }),
      solar({ codigo: 'NOVO', created_at: minAtras(3) }),
    );
    await varrerOrcamentosNovos();
    expect(claim('V-1')?.value.estado).toBe('expirado');
    expect(claim('V-2')?.value.estado).toBe('expirado');
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);
    const [assunto, corpo] = sendOpsAlert.mock.calls[0] as [string, string];
    expect(assunto).toContain('(2)');
    expect(corpo).toContain('V-1');
    expect(corpo).toContain('V-2');
    expect(corpo).not.toContain('Carlos');                // só códigos, sem nome de cliente
    expect(sendToGroup).toHaveBeenCalledTimes(1);          // o novo sai normal; os velhos nunca vão ao grupo
    expect(sendToGroup.mock.calls[0]![1]).toContain('NOVO');
    liberarLinha();
    await varrerOrcamentosNovos();
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);         // não repete
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('(6) 30 linhas lidas, todas já resolvidas: o marcador vai até a última e as mais novas não ficam para trás', async () => {
    tabelas.system_state!.push({ key: CHAVE_JANELA_ORCAMENTO, value: { desde: minAtras(120) }, updated_at: minAtras(120) });
    for (let i = 0; i < 30; i++) {
      const codigo = `R-${i}`;
      tabelas.propostas!.push(solar({ codigo, created_at: minAtras(100 - i) }));
      tabelas.system_state!.push({ key: `orcamento_aviso:${codigo}`, value: { estado: i % 3 === 0 ? 'falhou' : i % 3 === 1 ? 'expirado' : 'enviado' }, updated_at: minAtras(90) });
    }
    tabelas.propostas!.push(solar({ codigo: 'MAIS-NOVO', created_at: minAtras(5) }));
    const r1 = await varrerOrcamentosNovos();
    expect(r1.candidatos).toBe(0);
    expect(sendToGroup).not.toHaveBeenCalled();
    const desde = Date.parse(tabelas.system_state!.find(r => r.key === CHAVE_JANELA_ORCAMENTO)!.value.desde);
    expect(Math.abs(desde - Date.parse(minAtras(100 - 29)))).toBeLessThan(2000);   // exatamente o created_at da 30ª
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('MAIS-NOVO');
  });

  it('claim em voo de outra execução (menos de 10 min) não é enviado de novo; abandonado sem carimbo volta a valer', async () => {
    tabelas.propostas!.push(solar());
    tabelas.system_state!.push({ key: 'orcamento_aviso:SOL-1', value: { estado: 'enviando', tentativas: 0, em: minAtras(1) }, updated_at: minAtras(1) });
    await varrerOrcamentosNovos();
    expect(sendToGroup).not.toHaveBeenCalled();
    claim('SOL-1')!.updated_at = minAtras(15);
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('claim abandonado COM carimbo do envio vale como enviado: nunca reenvia', async () => {
    tabelas.propostas!.push(solar());
    tabelas.system_state!.push(
      { key: 'orcamento_aviso:SOL-1', value: { estado: 'enviando', tentativas: 0, em: minAtras(15) }, updated_at: minAtras(15) },
      { key: 'solardoc_aviso_sent:1:x', value: { chaves: ['orcamento_aviso:SOL-1'] }, updated_at: minAtras(14) },
    );
    await varrerOrcamentosNovos();
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claim('SOL-1')?.value.estado).toBe('enviado');
  });
});

describe('(11) rota kick', () => {
  const app = express();
  const router = Router();
  mountOrcamentoAviso(router);
  app.use('/gerador', router);

  it('responde ok e envia; o cooldown de 5 s junta chamadas seguidas', async () => {
    tabelas.propostas!.push(solar());
    const a = await request(app).post('/gerador/orcamento-aviso/kick').send({ codigo: 'QUALQUER', texto: 'ignorado' });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ ok: true, enviados: 1 });
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).not.toContain('QUALQUER');   // nada do corpo é usado
    const b = await request(app).post('/gerador/orcamento-aviso/kick');
    expect(b.body).toMatchObject({ ok: true, ignorado: 'cooldown' });
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('?dry=1 não existe mais na rota aberta: roda a varredura normal e não devolve código, nome nem valor', async () => {
    tabelas.propostas!.push(solar());
    const r = await request(app).post('/gerador/orcamento-aviso/kick?dry=1');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, enviados: 1 });
    expect(r.body.dry).toBeUndefined();
    expect(r.body.itens).toBeUndefined();
    expect(JSON.stringify(r.body)).not.toMatch(/SOL-|Carlos|48/);
  });

  it('o dry continua no serviço (para o cron seco): não envia, não reivindica e não grava nada', async () => {
    tabelas.propostas!.push(solar(), eletroposto());
    const r = await varrerOrcamentosNovos({ dry: true });
    expect(r.itens).toHaveLength(2);
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(tabelas.system_state).toHaveLength(0);
  });
});
