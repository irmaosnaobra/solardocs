import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// UM AVISO POR CLIENTE (14/12/2026). Mesmo banco em memória do orcamentoGrupo.test.ts (system_state e propostas) e sendToGroup de mentira:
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

import { varrerOrcamentosNovos, CHAVE_JANELA_ORCAMENTO, CHAVE_TRAVA_ORCAMENTO } from '../services/gerador/orcamentoGrupo';
import { chaveCliente, normalizarCidade, JANELA_CLIENTE_MS } from '../services/gerador/orcamentoGrupoCliente';
import { TEMPOS_AVISO, CHAVE_VEZ_AVULSA } from '../services/solardoc/avisoGrupoSolardoc';
import { zerarCooldownKickOrcamento } from '../routes/geradorOrcamentoAviso';

const GRUPO = '120363420421710389-group';
const minAtras = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

const claim = (codigo: string) => tabelas.system_state!.find(r => r.key === `orcamento_aviso:${codigo}`);

const prop = (cod: string, nome: string, cidade: string, o: Linha = {}): Linha => ({
  codigo: cod, tipo: 'solar', consultor_nome: 'Diego', cliente_nome: nome, cliente_cidade: cidade,
  kwp: 8.2, dados: { precoVista: 48900 }, created_at: minAtras(5), ...o,
});
const clienteClaims = () => tabelas.system_state!.filter(r => String(r.key).startsWith('orcamento_aviso_cliente:'));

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

describe('um aviso por cliente', () => {
  it('(1) dois orçamentos do mesmo cliente na MESMA varredura: 1 envio, o 2º vira duplicado_cliente', async () => {
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(6) }), prop('A-2', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(5) }));
    const r = await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('Código: A-1');     // sai com os dados do 1º
    expect(claim('A-1')?.value.estado).toBe('enviado');
    expect(claim('A-2')?.value.estado).toBe('duplicado_cliente');
    expect(r).toMatchObject({ enviados: 1, duplicados: 1, pendentes: 0 });
    expect(clienteClaims()).toHaveLength(1);
  });

  it('(2) o 2º orçamento do cliente numa varredura DEPOIS: 0 envios', async () => {
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia'));
    await varrerOrcamentosNovos(); liberarLinha();
    tabelas.propostas!.push(prop('A-2', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(1) }));
    await varrerOrcamentosNovos(); liberarLinha();
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(claim('A-2')?.value.estado).toBe('duplicado_cliente');
  });

  it('(3) mesmo cliente com tipo e consultor diferentes: 1 aviso só', async () => {
    tabelas.propostas!.push(
      prop('S-1', 'Posto Boa Vista', 'Araguari', { created_at: minAtras(8) }),
      prop('E-1', 'Posto Boa Vista', 'Araguari', { tipo: 'eletroposto', kwp: null, consultor_nome: 'Thiago', dados: { produto: 'eletroposto', total: 9000 }, created_at: minAtras(7) }),
      prop('Q-1', 'Posto Boa Vista', 'Araguari', { tipo: 'eletroposto', kwp: null, consultor_nome: 'Giovanna', dados: { produto: 'equipamento', total: 5000 }, created_at: minAtras(6) }),
    );
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(claim('E-1')?.value.estado).toBe('duplicado_cliente');
    expect(claim('Q-1')?.value.estado).toBe('duplicado_cliente');
  });

  it('(4) clientes diferentes: cada um recebe o seu aviso', async () => {
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(8) }), prop('B-1', 'Carlos Andrade', 'Araguari', { created_at: minAtras(7) }), prop('C-1', 'Maria Souza', 'Uberlândia', { created_at: minAtras(6) }));
    for (let i = 0; i < 3; i++) { await varrerOrcamentosNovos(); liberarLinha(); }
    expect(sendToGroup).toHaveBeenCalledTimes(3);
    expect(clienteClaims()).toHaveLength(3);
  });

  it('(5) a chave normaliza: UF no fim, acento, maiúsculas, pontuação e espaços dão a mesma chave', () => {
    const k = (nome: unknown, cidade: unknown) => chaveCliente({ cliente_nome: nome as string, cliente_cidade: cidade as string });
    expect(k('Carlos Andrade', 'Nova Serrana Mg')).toBe(k('Carlos Andrade', 'Nova Serrana'));
    expect(k('Carlos Andrade', 'Nova Serrana, MG')).toBe(k('carlos andrade', 'nova serrana'));
    expect(k('  JOSÉ  da  Conceição ', 'UBERLÂNDIA')).toBe(k('Jose da Conceicao.', 'Uberlandia'));
    expect(k('Carlos Andrade', 'Uberlândia')).not.toBe(k('Carlos Andrade', 'Araguari'));
    expect(k('Carlos Andrade', '')).toBe(k('Carlos Andrade', null));
    expect(k('Carlos Andrade', '')).not.toBe(k('Carlos Andrade', 'Uberlândia'));
    expect(normalizarCidade('Pará de Minas')).toBe('para de minas');     // só cai UF de verdade, e só com mais de um token
    expect(normalizarCidade('MG')).toBe('mg');
    expect(k('Carlos Andrade', 'Uberlândia')).toMatch(/^orcamento_aviso_cliente:[0-9a-f]{24}$/);   // hash: nada de nome ou telefone em claro
  });

  it('(6) reserva de 30 dias ou mais: o cliente é avisado de novo; de menos de 30 dias, não', async () => {
    const chave = chaveCliente({ cliente_nome: 'Carlos Andrade', cliente_cidade: 'Uberlândia' })!;
    const dias = (d: number) => new Date(Date.now() - d * 24 * 3600_000).toISOString();
    tabelas.system_state!.push({ key: chave, value: { codigo: 'ANTIGO', em: dias(31) }, updated_at: dias(31) });
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia'));
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    const r = tabelas.system_state!.find(x => x.key === chave)!;
    expect(r.value.codigo).toBe('A-1');
    expect(Date.now() - Date.parse(r.value.em)).toBeLessThan(JANELA_CLIENTE_MS);

    tabelas.propostas!.push(prop('A-2', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(1) }));
    liberarLinha();
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);                          // 2º dentro da janela: duplicado
    expect(claim('A-2')?.value.estado).toBe('duplicado_cliente');
  });

  it('(7) envio que PROVA que não saiu libera a reserva e a próxima tentativa avisa', async () => {
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(6) }), prop('A-2', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(5) }));
    sendToGroup.mockRejectedValueOnce(new Error('HTTP 429 too many requests'));
    await varrerOrcamentosNovos();
    expect(claim('A-1')?.value).toMatchObject({ estado: 'pendente', tentativas: 1 });
    expect(clienteClaims()).toHaveLength(0);                               // reserva devolvida
    expect(claim('A-2')).toBeUndefined();
    liberarLinha();
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(2);
    expect(claim('A-1')?.value.estado).toBe('enviado');
    expect(claim('A-2')?.value.estado).toBe('duplicado_cliente');
    expect(clienteClaims()).toHaveLength(1);
    expect(clienteClaims()[0]!.value.codigo).toBe('A-1');
  });

  it('(7b) a vez de 2 min ocupada, e falha que marca falhou: a reserva também é liberada', async () => {
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia'));
    tabelas.system_state!.push({ key: CHAVE_VEZ_AVULSA, value: { em: new Date().toISOString() }, updated_at: new Date().toISOString() });
    expect((await varrerOrcamentosNovos()).motivo).toBe('vez_ocupada');
    expect(clienteClaims()).toHaveLength(0);
    liberarLinha();
    sendToGroup.mockRejectedValueOnce(new Error('timeout'));              // ambíguo: falhou
    await varrerOrcamentosNovos();
    expect(claim('A-1')?.value.estado).toBe('falhou');
    expect(clienteClaims()).toHaveLength(0);
  });

  it('(8) nome de cliente vazio: não deduplica, vale o comportamento por código', async () => {
    tabelas.propostas!.push(prop('A-1', '', 'Uberlândia', { created_at: minAtras(6) }), prop('A-2', null as any, 'Uberlândia', { created_at: minAtras(5) }), prop('A-3', 'undefined', 'Uberlândia', { created_at: minAtras(4) }));
    for (let i = 0; i < 3; i++) { await varrerOrcamentosNovos(); liberarLinha(); }
    expect(sendToGroup).toHaveBeenCalledTimes(3);
    expect(clienteClaims()).toHaveLength(0);
  });

  it('(9) duplicado_cliente não gasta a vez, o espaçamento nem o teto da linha e não manda e-mail', async () => {
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(6) }), prop('A-2', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(5) }));
    await varrerOrcamentosNovos();                                         // A-1 sai; o carimbo deixa a linha em espaçamento
    const vez = JSON.stringify(tabelas.system_state!.find(r => r.key === CHAVE_VEZ_AVULSA));
    const carimbos = tabelas.system_state!.filter(r => String(r.key).startsWith('solardoc_aviso_sent:')).length;
    expect(claim('A-2')?.value.estado).toBe('duplicado_cliente');          // resolvido mesmo com a linha em espaçamento
    expect(JSON.stringify(tabelas.system_state!.find(r => r.key === CHAVE_VEZ_AVULSA))).toBe(vez);
    expect(tabelas.system_state!.filter(r => String(r.key).startsWith('solardoc_aviso_sent:')).length).toBe(carimbos);
    expect(sendOpsAlert).not.toHaveBeenCalled();

    // teto de 12/h cheio e linha em cooldown: o duplicado ainda é encerrado (não fica preso esperando), sem enviar
    for (let i = 0; i < 12; i++) tabelas.system_state!.push({ key: `orcamento_aviso:ANT-${i}`, value: { estado: 'enviado' }, updated_at: minAtras(30) });
    emCooldown.mockReturnValue(true);
    tabelas.propostas!.push(prop('A-3', 'Carlos  ANDRADE', 'uberlandia', { created_at: minAtras(1) }));
    const r2 = await varrerOrcamentosNovos();
    expect(claim('A-3')?.value.estado).toBe('duplicado_cliente');
    expect(r2.duplicados).toBe(1);
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendOpsAlert).not.toHaveBeenCalled();
  });

  it('(10) o marcador `desde` avança sobre os duplicados', async () => {
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(20) }), prop('A-2', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(10) }));
    await varrerOrcamentosNovos();
    const d1 = Date.parse(tabelas.system_state!.find(r => r.key === CHAVE_JANELA_ORCAMENTO)!.value.desde);
    liberarLinha();
    await varrerOrcamentosNovos();                                         // tudo resolvido (enviado + duplicado_cliente): o marcador vai além do 1º
    const d2 = Date.parse(tabelas.system_state!.find(r => r.key === CHAVE_JANELA_ORCAMENTO)!.value.desde);
    expect(d2).toBeGreaterThan(d1);
    expect(d2).toBeGreaterThan(Date.now() - 13 * 60_000);                  // chegou ao created_at do duplicado (10 min) menos a folga de 2 min
    expect(sendToGroup).toHaveBeenCalledTimes(1);
  });

  it('dry: lista só o 1º de cada cliente e ignora quem já foi avisado', async () => {
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(6) }), prop('A-2', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(5) }), prop('B-1', 'Maria Souza', 'Araguari', { created_at: minAtras(4) }));
    const r = await varrerOrcamentosNovos({ dry: true });
    expect(r.itens!.map(i => i.codigo)).toEqual(['A-1', 'B-1']);
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(clienteClaims()).toHaveLength(0);
  });
});

describe('nome fraco e reserva em voo', () => {
  const k = (nome: unknown, cidade: unknown) => chaveCliente({ cliente_nome: nome as string, cliente_cidade: cidade as string });
  const reservar = (cliente: string, cidade: string, codigo: string) => tabelas.system_state!.push({
    key: chaveCliente({ cliente_nome: cliente, cliente_cidade: cidade })!, value: { codigo, em: new Date().toISOString() }, updated_at: new Date().toISOString(),
  });
  const dono = (codigo: string, estado: string) => tabelas.system_state!.push({
    key: `orcamento_aviso:${codigo}`, value: { estado, tentativas: 0, em: new Date().toISOString() }, updated_at: new Date().toISOString(),
  });

  it('(11) nome curto, só dígitos, placeholder e uma palavra sem cidade não deduplicam; "Maria" COM cidade deduplica', async () => {
    for (const nome of ['Jo', 'ab', '12345', '123 456', 'Teste', 'TESTE', 'test', 'Cliente', 'cliente teste', 'Teste Teste', 'Novo', 'Novo Cliente', 'Sem nome', 'Não informado', 'A definir', 'xxx', 'Nome', 'Fulano', 'Fulano de Tal']) {
      expect(k(nome, 'Uberlândia'), nome).toBeNull();
    }
    expect(k('Maria', '')).toBeNull();
    expect(k('Maria', null)).toBeNull();
    expect(k('Maria', 'Uberlândia')).not.toBeNull();
    expect(k('Maria', 'Uberlândia')).toBe(k('maria', 'Uberlandia MG'));
    tabelas.propostas!.push(prop('T-1', 'Teste', 'Uberlândia', { created_at: minAtras(8) }), prop('T-2', 'teste', 'Araguari', { created_at: minAtras(7) }), prop('M-1', 'Maria', '', { created_at: minAtras(6) }), prop('M-2', 'Maria', '', { created_at: minAtras(5) }));
    for (let i = 0; i < 4; i++) { await varrerOrcamentosNovos(); liberarLinha(); }
    expect(sendToGroup).toHaveBeenCalledTimes(4);                          // 2 'Teste' e 2 'Maria' sem cidade: todos avisam
    expect(clienteClaims()).toHaveLength(0);

    sendToGroup.mockClear();
    tabelas.propostas!.push(prop('M-3', 'Maria', 'Uberlândia', { created_at: minAtras(3) }), prop('M-4', 'Maria', 'uberlandia', { created_at: minAtras(2) }));
    for (let i = 0; i < 2; i++) { await varrerOrcamentosNovos(); liberarLinha(); }
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(claim('M-4')?.value.estado).toBe('duplicado_cliente');
  });

  it('(12) reserva em voo: o 2º ESPERA (sem terminal, sem claim, marcador preso) e vira duplicado quando o dono é enviado', async () => {
    reservar('Carlos Andrade', 'Uberlândia', 'A-1');
    dono('A-1', 'enviando');
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(6) }), prop('B-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(5) }));
    const r = await varrerOrcamentosNovos();
    expect(sendToGroup).not.toHaveBeenCalled();
    expect(claim('B-1')).toBeUndefined();                                  // nem claim: não é terminal
    expect(r.duplicados).toBe(0);
    expect(sendOpsAlert).not.toHaveBeenCalled();
    const d = Date.parse(tabelas.system_state!.find(x => x.key === CHAVE_JANELA_ORCAMENTO)!.value.desde);
    expect(d).toBeLessThan(Date.now() - 6 * 60_000);                       // o marcador não passou do 1º aberto

    claim('A-1')!.value.estado = 'enviado';                                // o dono foi enviado
    liberarLinha();
    const r2 = await varrerOrcamentosNovos();
    expect(claim('B-1')?.value.estado).toBe('duplicado_cliente');
    expect(r2.duplicados).toBe(1);
    expect(sendToGroup).not.toHaveBeenCalled();
  });

  it('(13) reserva em voo e o dono FALHA: o 2º avisa na varredura seguinte', async () => {
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(6) }), prop('B-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(5) }));
    sendToGroup.mockRejectedValueOnce(new Error('timeout'));              // ambíguo: A-1 vira falhou e a reserva é liberada
    await varrerOrcamentosNovos();
    expect(claim('A-1')?.value.estado).toBe('falhou');
    expect(claim('B-1')).toBeUndefined();
    expect(clienteClaims()).toHaveLength(0);
    liberarLinha();
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(2);
    expect(sendToGroup.mock.calls[1]![1]).toContain('Código: B-1');
    expect(claim('B-1')?.value.estado).toBe('enviado');
    expect(clienteClaims()[0]!.value.codigo).toBe('B-1');
  });

  it('(13b) reserva presa num dono que já não está em voo (falhou, sem a liberação): o 2º assume e avisa', async () => {
    reservar('Carlos Andrade', 'Uberlândia', 'A-1');
    dono('A-1', 'falhou');
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(6) }), prop('B-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(5) }));
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('Código: B-1');
    expect(clienteClaims()[0]!.value.codigo).toBe('B-1');
  });

  it('(14) orçamento que EXPIRA (24 h) libera a reserva do cliente: o seguinte avisa', async () => {
    tabelas.system_state!.push({ key: CHAVE_JANELA_ORCAMENTO, value: { desde: minAtras(30 * 60) }, updated_at: minAtras(30 * 60) });
    reservar('Carlos Andrade', 'Uberlândia', 'OLD-1');
    dono('OLD-1', 'pendente');
    tabelas.propostas!.push(prop('OLD-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(25 * 60) }), prop('B-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(5) }));
    await varrerOrcamentosNovos();
    expect(claim('OLD-1')?.value.estado).toBe('expirado');
    expect(sendOpsAlert).toHaveBeenCalledTimes(1);                         // o e-mail do expirado, e só ele
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(sendToGroup.mock.calls[0]![1]).toContain('Código: B-1');
    expect(clienteClaims()).toHaveLength(1);
    expect(clienteClaims()[0]!.value.codigo).toBe('B-1');
  });

  it('(15) duas varreduras ao mesmo tempo para o mesmo cliente: 1 aviso só', async () => {
    tabelas.propostas!.push(prop('A-1', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(6) }), prop('A-2', 'Carlos Andrade', 'Uberlândia', { created_at: minAtras(5) }));
    await Promise.all([varrerOrcamentosNovos(), varrerOrcamentosNovos()]);
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    liberarLinha();
    await varrerOrcamentosNovos();
    expect(sendToGroup).toHaveBeenCalledTimes(1);
    expect(claim('A-2')?.value.estado).toBe('duplicado_cliente');
    expect(clienteClaims()).toHaveLength(1);
  });
});
