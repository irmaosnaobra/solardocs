import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// A ponte do consultor (eletroposto). Os riscos: perguntar fora da janela ou do prazo, mandar duas vezes
// (dois ticks), furar o teto da linha, falar com quem pediu para parar, e mandar contato errado.
// Tudo com mocks: nada aqui toca WhatsApp, Z-API ou banco.

const state = new Map<string, { key: string; value: any; updated_at: string }>();
let cards: any[] = [];
let entradas: Array<{ telefone: string; momment: string }> = [];
let silenciados: string[] = [];
let pausados: string[] = [];
let daHelena = new Set<string>();
let consultores = new Map<string, string>();
let tetoOk = true;
let erroLeituraOutroCard = false;
let espacoOk = true;
let frioResultado: 'ok' | 'recusa' | 'erro' = 'ok';
let envioHumanoFalha = false;
let grupoOk = true;
let tentativasGrupo = 0;
let grupoParado: null | { tipo: 'trava'; ate: number; status: string } = null;
let grupoCabe = true;
let grupoEspacado = true;
let falhaApagar = false;
let aoEnviarHumano: null | (() => void) = null;
/** Uma agente da linha 5040 (Duda, Helena ou Carla) segura a conversa: `cedeAAgente` devolve true. */
let cedeAgente = false;
const chamadasGrupo: Array<{ grupo: string; texto: string; chaves: string[]; chaveTrava: string; retries: number | undefined }> = [];
const chavesDeParada: Array<string | undefined> = [];
/** A ordem real dos envios ('grupo' e 'humano'): a desculpa ao cliente só depois de o grupo aceitar. */
const eventos: string[] = [];
const frios: Array<{ phone: string; parts: string[]; carimboNoEnvio: boolean }> = [];
const humanos: Array<{ phone: string; bolhas: string[] }> = [];
const grupo: Array<{ grupo: string; texto: string }> = [];
const updatesCard: Array<{ id: any; patch: any }> = [];
const silenciar = vi.fn();

vi.mock('../utils/supabase', () => ({
  supabase: {
    from: (tabela: string) => {
      const q: any = {
        _like: '', _eq: {} as Record<string, any>, _gte: '', _lt: '', _del: false,
        select() { return q; },
        like(_c: string, v: string) { q._like = String(v).replace(/%$/, ''); return q; },
        gte(_c: string, v: string) { q._gte = v; return q; },
        order() { return q; },
        eq(c: string, v: any) { q._eq[c] = v; return q; },
        lt(_c: string, v: string) { q._lt = v; return q; },
        delete() { q._del = true; return q; },
        // Fim da cadeia do delete: `.delete().eq(chave)` com `.lt('updated_at', corte)` opcional (só apaga o claim velho).
        then(resolve: any) {
          if (q._del) {
            if (falhaApagar && !q._lt) return Promise.resolve({ error: { message: 'delete caiu' } }).then(resolve);
            const r = state.get(String(q._eq.key));
            if (r && (!q._lt || r.updated_at < q._lt)) state.delete(String(q._eq.key));
          }
          return Promise.resolve({ error: null }).then(resolve);
        },
        insert(row: any) {
          if (state.has(row.key)) return Promise.resolve({ error: { message: 'dup', code: '23505' } });
          state.set(row.key, row); return Promise.resolve({ error: null });
        },
        upsert(row: any) { state.set(row.key, row); return Promise.resolve({ error: null }); },
        maybeSingle() {
          const r = state.get(String(q._eq.key));
          return Promise.resolve({ data: r ? { value: r.value } : null, error: null });
        },
        limit() {
          if (tabela === 'wa_mensagens') {
            return Promise.resolve({ data: entradas.filter(m => !q._gte || m.momment >= q._gte), error: null });
          }
          return Promise.resolve({
            data: [...state.values()].filter(r => r.key.startsWith(q._like)).map(r => ({ key: r.key, value: r.value })), error: null,
          });
        },
      };
      return q;
    },
  },
}));
vi.mock('../utils/supabaseGerador', () => ({
  supabaseGerador: {
    from: () => {
      const q: any = {
        _eq: {} as Record<string, any>, _in: null as any, _patch: null as any, _ilike: '',
        select() { return q; },
        eq(c: string, v: any) { q._eq[c] = v; return q; },
        in(c: string, v: any[]) { q._in = [c, v]; return q; },
        ilike(_c: string, v: string) { q._ilike = String(v).replace(/%/g, ''); return q; },
        update(p: any) { q._patch = p; return q; },
        maybeSingle() {
          const c = cards.find(x => x.id === q._eq.id);
          return Promise.resolve({ data: c ? { status: c.status, historico: c.historico ?? null } : null, error: null });
        },
        limit() {
          let rows = cards;
          if (q._in && q._in[0] === 'id') rows = cards.filter(c => q._in[1].includes(c.id));
          else if (q._ilike && erroLeituraOutroCard) return Promise.resolve({ data: null, error: { message: 'leitura caiu' } });
          else if (q._ilike) rows = cards.filter(c => String(c.cliente_telefone).replace(/\D/g, '').endsWith(q._ilike) && q._in[1].includes(c.status));
          else if (q._in) rows = cards.filter(c => c.vendedor_nome === q._eq.vendedor_nome && q._in[1].includes(c.status));
          return Promise.resolve({ data: rows, error: null });
        },
        then(resolve: any) {
          if (q._patch) {
            updatesCard.push({ id: q._eq.id, patch: q._patch });
            const c = cards.find(x => x.id === q._eq.id);
            if (c) Object.assign(c, q._patch);
          }
          return Promise.resolve({ error: null }).then(resolve);
        },
      };
      return q;
    },
  },
}));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('../services/agents/zapiClient', async () => {
  // O sendHuman do teste passa pelo emBolhas REAL: o que o teste confere é o que de fato sairia (2 bolhas por padrão).
  const { emBolhas } = await vi.importActual<any>('../services/agents/bolhas');
  return ({
  sendFrio: vi.fn(async (phone: string, parts: string[]) => {
    frios.push({ phone, parts, carimboNoEnvio: [...state.keys()].some(k => k.startsWith('ep_ponte_sent:')) });
    if (frioResultado === 'erro') throw new Error('z-api fora');
    if (frioResultado === 'recusa') { frios.pop(); return false; }
    return true;
  }),
  sendHuman: vi.fn(async (phone: string, parts: string[], _i?: string, opts?: { max?: number; maxBolhas?: number }) => {
    if (envioHumanoFalha) throw new Error('z-api fora');
    if (aoEnviarHumano) aoEnviarHumano();
    eventos.push('humano');
    humanos.push({ phone, bolhas: emBolhas(parts.join('||'), { max: opts?.max, maxBolhas: opts?.maxBolhas }) });
  }),
  });
});
vi.mock('../services/agents/whatsapp/lineThrottle', () => ({
  dentroDoTetoHorarioLinha: vi.fn(async () => tetoOk),
  respeitaEspacamentoLinha: vi.fn(async () => espacoOk),
}));
vi.mock('../services/agents/whatsapp/silenciar', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    carregarSilenciados: vi.fn(async () => (tel: string) => silenciados.some(s => tel.includes(s))),
    silenciarContato: (...a: any[]) => silenciar(...a),
  };
});
vi.mock('../services/agents/whatsapp/pausaHumana', () => ({
  podeFalarComLead: vi.fn(async (tel: string) => ({ pode: !pausados.some(s => tel.includes(s)) })),
}));
vi.mock('../services/agentes5040/posse', () => ({ cedeAAgente: vi.fn(async () => cedeAgente) }));
vi.mock('../services/io/investidorAgentePosse', () => ({ chavesDaHelena: vi.fn(async () => daHelena) }));
vi.mock('../services/io/eletropostoAgenda', () => ({ carregarConsultores: vi.fn(async () => consultores) }));
vi.mock('../services/solardoc/avisoGrupoSolardoc', () => ({
  enviarAoGrupo: vi.fn(async (g: string, texto: string, chaves: string[], chaveTrava: string, retries?: number) => {
    tentativasGrupo++;
    chamadasGrupo.push({ grupo: g, texto, chaves, chaveTrava, retries });
    if (!grupoOk) return { ok: false, erro: new Error('grupo fora') };
    eventos.push('grupo');
    grupo.push({ grupo: g, texto }); return { ok: true };
  }),
  paradaDoGrupo: vi.fn(async (chave?: string) => { chavesDeParada.push(chave); return grupoParado; }),
  motivoDaParada: () => 'grupo parado',
  cabeAgora: vi.fn(async () => grupoCabe),
  linhaEspacada: vi.fn(async () => grupoEspacado),
  chaveGrupo: (g: string) => String(g).replace(/(-group|@g\.us)$/i, '').replace(/\D/g, ''),
  GRUPO_AGENDAMENTO_IO: '120363424419098566-group',
  GRUPO_ELETROPOSTO: '120363410228854732-group',
}));

/** Horário de Brasília (UTC-3) em dezembro de 2026. 22/12 é terça; 25 sexta; 26 sábado; 27 domingo; 28 segunda. */
const brt = (dia: number, h: number, m = 0) => new Date(Date.UTC(2026, 11, dia, h + 3, m));
const TER_10H = brt(22, 10);

function card(over: Partial<any> = {}) {
  return {
    id: 1, cliente_nome: 'Renato Silva', cliente_telefone: '5534991110001', vendedor_nome: 'Diego',
    created_by: 'cadastro_eletroposto', status: 'agendado', created_at: '2026-12-10T12:00:00Z',
    lead_resposta_at: null, presenca_confirmada_at: null, historico: null, ...over,
  };
}
function semear(id: number, e: Partial<any> = {}) {
  const v = {
    destino: 'Diego', etapa: 'perguntou', tentativas: 1, perguntou_em: TER_10H.toISOString(),
    iniciou_em: TER_10H.toISOString(), ...e,
  };
  state.set(`ep_ponte:${id}`, { key: `ep_ponte:${id}`, value: v, updated_at: v.perguntou_em });
  return v;
}
const estadoDe = (id: number) => state.get(`ep_ponte:${id}`)?.value;
const depoisDe = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

const envOriginal = { ...process.env };
beforeEach(() => {
  state.clear(); cards = [card()]; entradas = []; silenciados = []; pausados = []; daHelena = new Set();
  consultores = new Map([['Diego', '5534991360172'], ['Thiago', '5534991360223']]);
  erroLeituraOutroCard = false; tetoOk = true; espacoOk = true; frioResultado = 'ok'; envioHumanoFalha = false; grupoOk = true; tentativasGrupo = 0;
  grupoParado = null; grupoCabe = true; grupoEspacado = true; falhaApagar = false; aoEnviarHumano = null; cedeAgente = false;
  chamadasGrupo.length = 0; chavesDeParada.length = 0; eventos.length = 0;
  frios.length = 0; humanos.length = 0; grupo.length = 0; updatesCard.length = 0; silenciar.mockClear();
  process.env = { ...envOriginal, EP_PONTE_LIGADO: '1', EP_PONTE_PERGUNTAS: '1' };
  delete process.env.EP_PONTE_OFF; delete process.env.EP_PONTE_ATE; delete process.env.ZAPI_ORCAMENTO_GRUPO_ID;
});
afterEach(() => { process.env = { ...envOriginal }; });

async function mod() { return import('../services/io/eletropostoPonteConsultor'); }
async function tick(agora: Date = TER_10H, opts: { dry?: boolean } = {}) {
  return (await mod()).runEletropostoPonteTick({ agora, ...opts });
}
const msg = (texto: string, d: Date) => ({ texto, tipo: 'texto', momment: d.toISOString() });
async function responder(estado: any, textos: string[], quando: Date, c: any = card()) {
  const m = await mod();
  return m.tratarRespostaPonte(c, estado, textos.map(t => msg(t, depoisDe(quando, 0))), { agora: quando });
}

describe('sorteio do consultor', () => {
  it('80/20 determinístico pelo id e estável', async () => {
    const { sorteioConsultor } = await mod();
    const ids = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(ids.filter(i => sorteioConsultor(i) === 'Diego')).toHaveLength(80);
    expect(ids.filter(i => sorteioConsultor(i) === 'Thiago')).toHaveLength(20);
    expect(sorteioConsultor(8)).toBe('Thiago');
    expect(sorteioConsultor(18)).toBe('Thiago');
    expect(sorteioConsultor(7)).toBe('Diego');
    for (const i of ids) expect(sorteioConsultor(i)).toBe(sorteioConsultor(i));
  });
});

describe('janela, prazo e chaves de liga e desliga', () => {
  it('as bordas: 8h59 não, 9h00 sim, 18h00 sim, 18h01 não (Brasília)', async () => {
    const { dentroDaJanelaPerguntas: j } = await mod();
    expect(j(brt(22, 8, 59))).toBe(false);
    expect(j(brt(22, 9, 0))).toBe(true);
    expect(j(brt(22, 18, 0))).toBe(true);
    expect(j(brt(22, 18, 1))).toBe(false);
    expect(j(brt(25, 18, 1))).toBe(false);   // sexta 25/12 depois das 18h
  });

  it('virada de dia e de fuso: 22h de sexta em Brasília já é sábado em UTC e continua fora', async () => {
    const { dentroDaJanelaPerguntas: j, partesBRT } = await mod();
    const d = new Date('2026-12-26T01:00:00Z');
    expect(partesBRT(d).ymd).toBe('2026-12-25');
    expect(j(d)).toBe(false);
    expect(j(new Date('2026-12-25T20:59:00Z'))).toBe(true);    // 17h59 de sexta
    expect(j(new Date('2026-12-25T21:01:00Z'))).toBe(false);   // 18h01 de sexta
  });

  it('sábado, domingo e 26/12 não perguntam nada', async () => {
    for (const d of [brt(26, 10), brt(27, 10)]) {
      const r = await tick(d);
      expect(r.enviados).toBe(0);
      expect(r.motivo).toMatch(/fora_d/);
    }
    expect(frios).toHaveLength(0);
    expect(state.size).toBe(0);
  });

  it('antes das 9h e depois das 18h não envia', async () => {
    expect((await tick(brt(22, 8, 59))).enviados).toBe(0);
    expect((await tick(brt(22, 18, 1))).enviados).toBe(0);
    expect(frios).toHaveLength(0);
  });

  it('sexta 25/12 às 18h01 não pergunta, e segunda 28/12 também não (depois do prazo)', async () => {
    expect((await tick(brt(25, 18, 1))).enviados).toBe(0);
    const r = await tick(brt(28, 10));
    expect(r.enviados).toBe(0);
    expect(r.motivo).toBe('fora_do_prazo');
  });

  it('depois de EP_PONTE_ATE não pergunta nem repete', async () => {
    process.env.EP_PONTE_ATE = '2026-12-22';
    semear(1, { naoAtendido: true, proxima_em: brt(23, 9).toISOString() });
    const r = await tick(brt(23, 10));
    expect(r.enviados).toBe(0);
    expect(r.motivo).toBe('fora_do_prazo');
    expect(frios).toHaveLength(0);
    expect(estadoDe(1).tentativas).toBe(1);        // guardado, sem enviar
  });

  it('sem EP_PONTE_LIGADO não envia; EP_PONTE_OFF desliga na hora', async () => {
    delete process.env.EP_PONTE_LIGADO;
    expect((await tick()).motivo).toBe('desligado');
    process.env.EP_PONTE_LIGADO = '1'; process.env.EP_PONTE_OFF = '1';
    expect((await tick()).motivo).toBe('desligado');
    expect(frios).toHaveLength(0);
    expect(state.size).toBe(0);
  });

  it('dry devolve quem, o consultor e o texto, sem enviar nem gravar', async () => {
    delete process.env.EP_PONTE_LIGADO;
    const r = await tick(TER_10H, { dry: true });
    expect(r.motivo).toBe('dry');
    expect(r.previa?.[0]).toMatchObject({ id: 1, destino: 'Diego', tentativa: 1, dentroDaJanela: true });
    expect(r.previa?.[0]!.texto.split('\n')).toHaveLength(3);
    expect(frios).toHaveLength(0);
    expect(humanos).toHaveLength(0);
    expect(state.size).toBe(0);
    expect(updatesCard).toHaveLength(0);
  });
});

describe('perguntas e repetições pausadas (ordem do dono, 22/12/2026)', () => {
  const QUA_10H = brt(23, 10);

  it('sem EP_PONTE_PERGUNTAS, dentro da janela e com candidato elegível: nada sai', async () => {
    delete process.env.EP_PONTE_PERGUNTAS;
    const r = await tick(QUA_10H);
    expect(r.motivo).toBe('perguntas_pausadas');
    expect(r.enviados).toBe(0);
    expect(frios).toHaveLength(0);
    expect(state.size).toBe(0);
  });

  it('sem EP_PONTE_PERGUNTAS a manutenção segue: a checagem "Conseguiu falar com ele?" ainda sai', async () => {
    delete process.env.EP_PONTE_PERGUNTAS;
    const T0 = QUA_10H;
    semear(1, { etapa: 'contato', contato_em: T0.toISOString() });
    entradas = [{ telefone: '5534991110001', momment: depoisDe(T0, -1).toISOString() }];
    const r = await tick(depoisDe(T0, 11));
    expect(r.checagens).toBe(1);
    expect(r.motivo).toBe('perguntas_pausadas');
    expect(humanos).toEqual([{ phone: '5534991110001', bolhas: ['Conseguiu falar com ele?'] }]);
    expect(frios).toHaveLength(0);
  });

  it('com EP_PONTE_PERGUNTAS=1 o comportamento antigo volta: a pergunta sai', async () => {
    process.env.EP_PONTE_PERGUNTAS = '1';
    const r = await tick(QUA_10H);
    expect(r.enviados).toBe(1);
    expect(frios).toHaveLength(1);
  });
});

describe('a pergunta', () => {
  it('sai por sendFrio em UMA mensagem, com os textos travados e o carimbo contado no frio', async () => {
    const r = await tick();     // terça 10h: Bom dia
    expect(r.enviados).toBe(1);
    expect(frios).toHaveLength(1);
    expect(frios[0]!.phone).toBe('5534991110001');
    expect(frios[0]!.parts).toHaveLength(1);
    expect(frios[0]!.parts[0]!.split('\n')).toEqual([
      'Bom dia, aqui é a assistente virtual do Diego, sobre eletroposto',
      'Existe um modelo de eletroposto em que quem investe no ponto é a empresa e quem recebe todo mês é o dono do espaço',
      'Quer que o Diego te mostre como funciona?',
    ]);
    expect(frios[0]!.carimboNoEnvio).toBe(true);                 // claim ANTES de enviar
    expect(state.has('ep_ponte_sent:1:1')).toBe(true);
    expect(estadoDe(1)).toMatchObject({ destino: 'Diego', etapa: 'perguntou', tentativas: 1 });
  });

  it('à tarde: Boa tarde, sem o desejo', async () => {
    await tick(brt(22, 15));
    const linhas = frios[0]!.parts[0]!.split('\n');
    expect(linhas[0]).toBe('Boa tarde, aqui é a assistente virtual do Diego, sobre eletroposto');
    expect(linhas[2]).toBe('Quer que o Diego te mostre como funciona?');
    expect(frios[0]!.parts[0]).not.toContain('Desejo');
  });

  it('sem travessão, sem emoji, sem exclamação em nenhuma bolha', async () => {
    const m = await mod();
    const todas = [
      ...m.bolhasPergunta('Diego', 1, TER_10H), ...m.bolhasPergunta('Thiago', 1, brt(22, 15)),
      ...m.bolhasPergunta('Diego', 2, TER_10H), ...m.bolhasPergunta('Thiago', 2, brt(22, 15)),
      ...m.bolhasPergunta('Diego', 3, TER_10H), ...m.bolhasPergunta('Thiago', 3, brt(22, 15)),
      ...m.bolhasContato('Thiago', '5534991360223'), ...m.bolhasDuvida('Diego'),
      m.BOLHA_DESPEDIDA, m.BOLHA_QUEIXA, m.BOLHA_CHECAGEM, m.BOLHA_QUE_BOM,
      m.avisoGrupoQueixa('Diego', 'Fulano', '5534991110001'),
    ];
    for (const t of todas) {
      expect(t).not.toMatch(/[—–!]/);
      expect(t).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it('teto da linha e espaçamento seguram sem claim, sem tentativa e sem erro', async () => {
    tetoOk = false;
    expect((await tick()).motivo).toBe('teto_linha');
    tetoOk = true; espacoOk = false;
    expect((await tick()).motivo).toBe('espacamento');
    expect(frios).toHaveLength(0);
    expect(state.size).toBe(0);
  });

  it('envio que falha desfaz o claim e não conta tentativa', async () => {
    frioResultado = 'erro';
    const r = await tick();
    expect(r.enviados).toBe(0);
    expect(r.motivo).toBe('erro_envio');
    expect(state.has('ep_ponte_sent:1:1')).toBe(false);
    expect(state.has('ep_ponte:1')).toBe(false);
    frioResultado = 'ok';
    expect((await tick()).enviados).toBe(1);        // próximo tick tenta de novo, como se fosse a 1ª
  });

  it('sendFrio que recusa (pausa humana) desfaz o claim em silêncio', async () => {
    frioResultado = 'recusa';
    const { logger } = await import('../utils/logger');
    (logger.error as any).mockClear();
    const r = await tick();
    expect(r.motivo).toBe('recusado');
    expect(state.size).toBe(0);
    expect((logger.error as any)).not.toHaveBeenCalled();
  });

  it('dois ticks ao mesmo tempo mandam UMA pergunta só', async () => {
    const [a, b] = await Promise.all([tick(), tick()]);
    expect(frios).toHaveLength(1);
    expect(a.enviados + b.enviados).toBe(1);
  });

  it('mesmo telefone em vários cards: só um pergunta, e o outro espera', async () => {
    cards = [card({ id: 1 }), card({ id: 2, cliente_telefone: '34991110001' }), card({ id: 3, cliente_telefone: '5534991110003' })];
    await tick();
    await tick(depoisDe(TER_10H, 30));
    // o 1º telefone saiu uma vez; o card 2 (mesma pessoa) nunca pergunta enquanto o 1 está em fluxo
    expect(frios.filter(f => f.phone.endsWith('1110001'))).toHaveLength(1);
    expect(state.has('ep_ponte:2')).toBe(false);
  });

  it('consultor sorteado sem WhatsApp cadastrado: não pergunta a esse card', async () => {
    cards = [card({ id: 8 })];                           // 8 => Thiago
    consultores = new Map([['Diego', '5534991360172']]);
    const r = await tick();
    expect(r.enviados).toBe(0);
    expect(frios).toHaveLength(0);
  });

  it('só card do lote com status agendado ou nao_atendeu; os outros não recebem', async () => {
    cards = [
      card({ id: 1, status: 'em_atendimento' }), card({ id: 2, created_by: 'lp_eletroposto' }),
      card({ id: 3, vendedor_nome: 'Thiago' }), card({ id: 4, status: 'nao_atendeu', cliente_telefone: '5534991110004' }),
    ];
    await tick();
    expect(frios).toHaveLength(1);
    expect(frios[0]!.phone).toBe('5534991110004');
  });

  it('quem pediu para parar, a Helena e a pausa humana não recebem', async () => {
    cards = [card({ id: 1 }), card({ id: 2, cliente_telefone: '5534992220002' }), card({ id: 3, cliente_telefone: '5534993330003' })];
    silenciados = ['991110001']; daHelena = new Set(['34' + '92220002']); pausados = ['993330003'];
    const r = await tick();
    expect(r.enviados).toBe(0);
    expect(frios).toHaveLength(0);
  });

  it('mais quentes primeiro, depois o mais novo', async () => {
    cards = [
      card({ id: 1, created_at: '2026-12-01T12:00:00Z', cliente_telefone: '5534991110001' }),
      card({ id: 2, created_at: '2026-12-09T12:00:00Z', cliente_telefone: '5534991110002' }),
      card({ id: 3, created_at: '2026-12-03T12:00:00Z', cliente_telefone: '5534991110003', lead_resposta_at: '2026-12-04T10:00:00Z' }),
    ];
    await tick();
    expect(frios[0]!.phone).toBe('5534991110003');
  });

  it('card que virou status final no meio do fluxo: para tudo, sem enviar', async () => {
    semear(1, { naoAtendido: true, proxima_em: brt(22, 9).toISOString() });
    cards = [card({ id: 1, status: 'fechou' })];
    const r = await tick(brt(23, 10));
    expect(r.enviados).toBe(0);
    expect(estadoDe(1).etapa).toBe('encerrado');
    expect(frios).toHaveLength(0);
  });
});

describe('o silêncio: 10 minutos, repetição e encerramento', () => {
  it('10 min sem resposta marca naoAtendido e agenda o próximo dia útil às 9h', async () => {
    semear(1);
    await tick(depoisDe(TER_10H, 11));
    const e = estadoDe(1);
    expect(e.naoAtendido).toBe(true);
    expect(e.proxima_em).toBe(brt(23, 9).toISOString());
  });

  it('antes dos 10 min, ou se a pessoa escreveu, não marca', async () => {
    semear(1);
    await tick(depoisDe(TER_10H, 5));
    expect(estadoDe(1).naoAtendido).toBeUndefined();
    entradas = [{ telefone: '5534991110001', momment: depoisDe(TER_10H, 3).toISOString() }];
    await tick(depoisDe(TER_10H, 12));
    expect(estadoDe(1).naoAtendido).toBeUndefined();
  });

  it('sexta pula o fim de semana: a repetição fica para segunda 9h (e o prazo a segura)', async () => {
    const sex = brt(25, 10);
    semear(1, { perguntou_em: sex.toISOString(), iniciou_em: sex.toISOString() });
    await tick(depoisDe(sex, 11));
    expect(estadoDe(1).proxima_em).toBe(brt(28, 9).toISOString());
  });

  it('a 2ª e a 3ª pergunta têm texto próprio, sem o desejo', async () => {
    semear(1, { naoAtendido: true, proxima_em: brt(23, 9).toISOString() });
    const r2 = await tick(brt(23, 10));
    expect(r2.enviados).toBe(1);
    expect(frios[0]!.parts).toHaveLength(1);
    expect(frios[0]!.parts[0]!.split('\n')).toEqual([
      'Bom dia, voltando aqui: sou a assistente virtual do Diego, sobre eletroposto',
      'No eletroposto em arrendamento o motorista paga pelo app, o ponto não precisa de funcionário e o dono do espaço recebe todo mês',
      'Quer o contato dele pra ver se o seu espaço serve?',
    ]);
    expect(frios[0]!.parts[0]).not.toContain('Desejo');
    expect(estadoDe(1)).toMatchObject({ tentativas: 2, iniciou_em: TER_10H.toISOString() });
    expect(estadoDe(1).naoAtendido).toBeUndefined();

    frios.length = 0;
    semear(1, { tentativas: 2, perguntou_em: brt(23, 10).toISOString(), iniciou_em: TER_10H.toISOString(), naoAtendido: true, proxima_em: brt(24, 9).toISOString() });
    await tick(brt(24, 15));
    expect(frios[0]!.parts).toHaveLength(1);
    expect(frios[0]!.parts[0]!.split('\n')).toEqual([
      'Boa tarde, volto uma última vez: sou a assistente virtual do Diego, sobre eletroposto',
      'Se o espaço for seu ou o dono do imóvel topar, o Diego estuda se ele serve pro modelo em que a empresa investe no ponto',
      'Quer que ele olhe o seu?',
    ]);
    expect(frios[0]!.parts[0]).not.toContain('Desejo');
    expect(estadoDe(1).tentativas).toBe(3);
  });

  it('tamanho das 3 perguntas (palavras): a 1ª tem até 45; a 2ª e a 3ª têm 46 no texto aprovado e não podem crescer', async () => {
    const m = await mod();
    const teto: Record<number, number> = { 1: 45, 2: 46, 3: 46 };
    for (const n of [1, 2, 3]) {
      const palavras = m.textoPergunta('Diego', n, TER_10H).split(/\s+/).filter(Boolean).length;
      expect(palavras, `tentativa ${n}`).toBeLessThanOrEqual(teto[n]!);
    }
  });

  it('não repete antes da hora marcada', async () => {
    semear(1, { naoAtendido: true, proxima_em: brt(23, 9).toISOString() });
    const r = await tick(brt(22, 17));
    expect(r.enviados).toBe(0);
    expect(estadoDe(1).tentativas).toBe(1);
  });

  it('24 h depois da 3ª pergunta, sem resposta: sem_interesse com linha no histórico', async () => {
    semear(1, { tentativas: 3, naoAtendido: true, proxima_em: brt(23, 9).toISOString() });
    const r = await tick(brt(23, 10, 30));
    expect(r.encerrados).toBe(1);
    expect(estadoDe(1)).toMatchObject({ etapa: 'encerrado', motivo: 'sem_resposta' });
    expect(cards[0].status).toBe('sem_interesse');
    expect(cards[0].historico).toContain('ponte: sem resposta em 3 tentativas');
    expect(updatesCard[0]!.patch).not.toHaveProperty('vendedor_nome');
    expect(updatesCard[0]!.patch).not.toHaveProperty('lead_resposta_at');
    expect(updatesCard[0]!.patch).not.toHaveProperty('quando');
  });

  it('o encerramento por silêncio não roda no sábado', async () => {
    const sex = brt(25, 9);
    semear(1, { tentativas: 3, perguntou_em: sex.toISOString(), iniciou_em: sex.toISOString() });
    await tick(brt(26, 10));
    expect(estadoDe(1).etapa).toBe('perguntou');
    expect(cards[0].status).toBe('agendado');
  });
});

describe('a nova pergunta provoca interesse: classificarPergunta', () => {
  const tabela: Array<[string, 'sim' | 'nao' | 'duvida' | 'outra']> = [
    ['como funciona?', 'sim'],
    ['como funciona isso?', 'sim'],
    ['me explica', 'sim'],
    ['me explica melhor', 'sim'],
    ['pode me explicar', 'sim'],
    ['quero saber', 'sim'],
    ['quero saber mais', 'sim'],
    ['quero entender', 'sim'],
    ['tenho espaço sim', 'sim'],
    ['tenho um terreno', 'sim'],
    ['tenho sim', 'sim'],
    ['quanto custa?', 'sim'],
    ['quanto custa isso?', 'sim'],
    ['qual o valor?', 'sim'],
    ['quanto rende?', 'sim'],
    ['estou interessado', 'sim'],
    ['tenho interesse', 'sim'],
    ['bom dia como funciona', 'sim'],
    ['como assim?', 'duvida'],
    ['quem é?', 'duvida'],
    ['o que é isso?', 'duvida'],
    ['pare. como funciona?', 'nao'],
    ['não quero, mas como funciona?', 'nao'],
    ['nao tenho interesse. me explica como conseguiu meu numero', 'nao'],
    ['não tenho interesse, mas obrigado por explicar', 'nao'],
    ['nao quero mais receber, como funciona o descadastro?', 'nao'],
    ['não estou interessado', 'nao'],
    ['nao estou interessada', 'nao'],
    ['não sou interessado', 'nao'],
    ['para de me mandar mensagem', 'nao'],
    ['nem me fala disso', 'outra'],
    ['não me explica nada', 'outra'],
    ['tenho espaço não', 'outra'],
    ['tenho terreno nao', 'outra'],
    ['nunca tenho espaço', 'outra'],
    ['quanto custa? obrigado, não', 'outra'],
    ['não obrigado, quanto custa', 'outra'],
    ['isso é golpe, me fala quem te passou meu contato', 'outra'],
    ['me explica por que você me mandou isso', 'outra'],
    ['não tenho espaço', 'outra'],
    ['Olá! Seja bem-vindo. Como funciona nosso delivery: acesse o link', 'outra'],
    ['Me fala seu nome e como posso ajudar', 'outra'],
    ['Me conta o que você precisa', 'outra'],
    ['Qual o valor do seu pedido?', 'outra'],
    ['Quanto custa o frete? Consulte nosso catálogo', 'outra'],
    ['Como funciona o nosso horário de atendimento', 'outra'],
    ['Maria Express Canoas agradece seu contato. Como podemos ajudar?', 'outra'],
    ['Olá, como posso ajudar?', 'outra'],
    ['Para mais informações acesse nosso site', 'outra'],
    ['Estamos fora do horário de atendimento', 'outra'],
  ];
  for (const [texto, esperado] of tabela) {
    it(`"${texto}" -> ${esperado}`, async () => {
      const { classificarPergunta: c } = await mod();
      expect(c([texto])).toBe(esperado);
    });
  }

  it('o interesse só vale sem negação em NENHUM texto do lote', async () => {
    const { classificarPergunta: c } = await mod();
    expect(c(['como funciona?'])).toBe('sim');
    expect(c(['como funciona?', 'tenho espaço não'])).toBe('outra');
  });

  // Lote = textos em ordem cronológica (o mais antigo primeiro, como o eletropostoRespostas monta). Vale o ÚLTIMO.
  const lotes: Array<[string[], 'sim' | 'nao' | 'outra']> = [
    [['como funciona?', 'ñ quero'], 'outra'], [['como funciona?', 'esquece'], 'outra'], [['quanto custa?', 'deixa pra lá'], 'outra'],
    [['como funciona?', 'desisti'], 'outra'], [['me explica', 'sai fora'], 'outra'], [['como funciona?', 'depois eu vejo'], 'outra'],
    [['tenho terreno', 'mas está alugado'], 'outra'], [['como funciona?', 'n'], 'nao'], [['tenho espaço n'], 'outra'],
    [['nn', 'como funciona?'], 'outra'], [['ñ quero', 'como funciona?'], 'outra'],
    [['Olá! Bem-vindo à Loja X', 'como funciona?'], 'sim'], [['oi', 'como funciona?'], 'sim'], [['como funciona?', 'me explica'], 'sim'],
  ];
  for (const [lote, esperado] of lotes) {
    it(`lote ${JSON.stringify(lote)} -> ${esperado}`, async () => {
      const { classificarPergunta: c } = await mod();
      expect(c(lote)).toBe(esperado);
    });
  }
});

describe('a resposta: sim, não, dúvida, ambíguo', () => {
  it('as listas de sim e de não', async () => {
    const { classificarPergunta: c } = await mod();
    for (const t of ['Sim', 'sim!', 'ok', 'Pode', 'pode ser', 'pode sim', 'manda', 'manda sim', 'claro', 'Quero', 'quero sim', 'aceito',
      'pode passar', 'bora', 'beleza', 'blz', 'show', 'fechado', 'me passa', '👍', 'Sim, obrigado']) expect(c([t]), t).toBe('sim');
    for (const t of ['não', 'Nao', 'sem interesse', 'não tenho interesse', 'não quero', 'já tenho', 'outra coisa', 'outro assunto',
      'errado', 'número errado', 'pare', 'parar', 'me tira da lista', 'para de mandar']) expect(c([t]), t).toBe('nao');
    for (const t of ['quem é?', 'o que é?', 'Quem fala?']) expect(c([t]), t).toBe('duvida');
    for (const t of ['sim, não quero', 'não sei', 'oi', 'sim mas só amanhã']) expect(c([t]), t).toBe('outra');
  });

  it('SIM depois do consultor Diego: três bolhas com o link e o texto codificado', async () => {
    const e = semear(1);
    const r = await responder(e, ['Sim'], depoisDe(TER_10H, 20));
    expect(r.resultado).toBe('tratado');
    expect(humanos).toHaveLength(1);
    expect(humanos[0]!.phone).toBe('5534991110001');
    expect(humanos[0]!.bolhas).toEqual([
      'Ótimo',
      'Esse é o WhatsApp do Diego: https://wa.me/5534991360172?text=Oi%20Diego%2C%20quero%20entender%20o%20modelo%20de%20neg%C3%B3cio%20do%20eletroposto',
      'É só tocar, a mensagem já vai pronta, ele está te aguardando',
    ]);
    expect(estadoDe(1)).toMatchObject({ etapa: 'contato' });
    expect(estadoDe(1).contato_em).toBeTruthy();
  });

  it('SIM com o consultor Thiago leva o número e o nome dele', async () => {
    const e = semear(8, { destino: 'Thiago' });
    await responder(e, ['pode ser'], depoisDe(TER_10H, 20), card({ id: 8 }));
    expect(humanos[0]!.bolhas[1]).toBe(
      'Esse é o WhatsApp do Thiago: https://wa.me/5534991360223?text=Oi%20Thiago%2C%20quero%20entender%20o%20modelo%20de%20neg%C3%B3cio%20do%20eletroposto');
  });

  it('SIM no sábado às 10h ainda recebe o contato (a janela de respostas é 8h às 20h, todo dia)', async () => {
    const e = semear(1);
    const r = await responder(e, ['Sim'], brt(26, 10));
    expect(r.resultado).toBe('tratado');
    expect(humanos).toHaveLength(1);
  });

  it('fora das 8h às 20h a resposta espera (sem enviar e sem mexer no estado)', async () => {
    const e = semear(1);
    const r = await responder(e, ['Sim'], brt(26, 21));
    expect(r.resultado).toBe('adiado');
    expect(humanos).toHaveLength(0);
    expect(estadoDe(1).etapa).toBe('perguntou');
  });

  it('resposta tardia (depois da marca de 10 min) antes do encerramento ainda é tratada', async () => {
    const e = semear(1, { naoAtendido: true, proxima_em: brt(23, 9).toISOString() });
    const r = await responder(e, ['sim'], brt(22, 16));
    expect(r.resultado).toBe('tratado');
    expect(estadoDe(1).etapa).toBe('contato');
  });

  it('NÃO: despedida, silencia, card sem_interesse com histórico, e encerra', async () => {
    const e = semear(1);
    const r = await responder(e, ['não quero'], depoisDe(TER_10H, 20));
    expect(r.resultado).toBe('tratado');
    expect(humanos[0]!.bolhas).toEqual(['Tudo bem, obrigada pelo retorno e um ótimo dia']);
    expect(silenciar).toHaveBeenCalledWith('5534991110001', 'opt_out', 'ep_ponte');
    expect(cards[0].status).toBe('sem_interesse');
    expect(cards[0].historico).toContain('ponte: cliente disse não');
    expect(estadoDe(1).etapa).toBe('encerrado');
  });

  it('"quem é?": duas bolhas e continua perguntando; a 2ª dúvida cai no aviso antigo', async () => {
    const e = semear(1);
    const r = await responder(e, ['quem é?'], depoisDe(TER_10H, 20));
    expect(r.resultado).toBe('tratado');
    expect(humanos[0]!.bolhas).toEqual(['Sou a assistente virtual do Diego, sobre eletroposto', 'Quer que o Diego te mostre como funciona?']);
    expect(estadoDe(1)).toMatchObject({ etapa: 'perguntou', duvida_respondida: true });
    const r2 = await responder(estadoDe(1), ['quem é?'], depoisDe(TER_10H, 30));
    expect(r2.resultado).toBe('segue');
    expect(humanos).toHaveLength(1);
  });

  it('texto ambíguo ou mistura de sim e não: nada é enviado e o aviso antigo segue', async () => {
    const e = semear(1);
    for (const t of ['não sei', 'sim, não quero', 'depois eu vejo']) {
      const r = await responder(e, [t], depoisDe(TER_10H, 20));
      expect(r.resultado, t).toBe('segue');
    }
    expect(humanos).toHaveLength(0);
    expect(estadoDe(1).etapa).toBe('perguntou');
  });

  it('"sim" que não é resposta desta pergunta não vale: encerrado, mensagem antiga ou chave desligada', async () => {
    const e = semear(1, { etapa: 'encerrado' });
    expect((await responder(e, ['sim'], depoisDe(TER_10H, 20))).resultado).toBe('segue');
    const e2 = semear(2, {});
    const antiga = await (await mod()).tratarRespostaPonte(card({ id: 2 }), e2 as any, [msg('sim', depoisDe(TER_10H, -30))], { agora: depoisDe(TER_10H, 20) });
    expect(antiga.resultado).toBe('segue');                       // anterior à pergunta
    process.env.EP_PONTE_OFF = '1';
    expect((await responder(e2, ['sim'], depoisDe(TER_10H, 20))).resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
  });

  it('envio da resposta que falha devolve o estado e adia, sem perder o sim', async () => {
    const e = semear(1);
    envioHumanoFalha = true;
    const r = await responder(e, ['sim'], depoisDe(TER_10H, 20));
    expect(r.resultado).toBe('adiado');
    expect(estadoDe(1).etapa).toBe('perguntou');
  });
});

describe('a queixa depois do contato', () => {
  const contato = () => semear(1, { etapa: 'contato', contato_em: depoisDe(TER_10H, 20).toISOString() });

  it('queixa: resposta ao lead e UM aviso ao grupo VENDAS, com o texto travado', async () => {
    const e = contato();
    const r = await responder(e, ['ninguém me atendeu'], depoisDe(TER_10H, 90));
    expect(r.resultado).toBe('tratado');
    expect(humanos[0]!.bolhas).toEqual(['Desculpa por isso, já avisei o time pra falarem com você agora']);
    expect(eventos).toEqual(['grupo', 'humano']);                        // o grupo aceita ANTES de a desculpa sair
    expect(grupo).toHaveLength(1);
    expect(grupo[0]!.grupo).toBe('120363420421710389-group');
    expect(grupo[0]!.texto).toBe('Diego foi chamado e o cliente não foi respondido. Renato Silva (5534991110001) está reclamando do atendimento.');
  });

  it('a mesma queixa dentro de 12 h não repete; passadas as 12 h, avisa de novo', async () => {
    const e = contato();
    await responder(e, ['ninguém me atendeu'], depoisDe(TER_10H, 90));
    const r2 = await responder(e, ['não me responderam'], depoisDe(TER_10H, 200));
    expect(r2.resultado).toBe('segue');
    expect(grupo).toHaveLength(1);
    expect(humanos).toHaveLength(1);
    await responder(e, ['sem resposta'], depoisDe(TER_10H, 90 + 26 * 60));
    expect(grupo).toHaveLength(2);
  });

  it('nome vazio no aviso não deixa buraco', async () => {
    const e = contato();
    await responder(e, ['até agora ninguém me atendeu'], depoisDe(TER_10H, 90), card({ cliente_nome: '  ' }));
    expect(grupo[0]!.texto).toContain('Cliente sem nome (5534991110001)');
  });

  it('a env do grupo vale por cima do id padrão', async () => {
    process.env.ZAPI_ORCAMENTO_GRUPO_ID = '999-group';
    await responder(contato(), ['sem resposta'], depoisDe(TER_10H, 90));
    expect(grupo[0]!.grupo).toBe('999-group');
  });

  it('depois do contato, texto que não é queixa fica com o aviso antigo', async () => {
    const r = await responder(contato(), ['obrigado, vou ver'], depoisDe(TER_10H, 90));
    expect(r.resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
    expect(grupo).toHaveLength(0);
  });
});

describe('a checagem pós-contato ("Conseguiu falar com ele?")', () => {
  const T0 = TER_10H;                                   // contato enviado
  const semearContato = (extra: Partial<any> = {}) =>
    semear(1, { etapa: 'contato', contato_em: T0.toISOString(), ...extra });
  const simAntes = () => ({ telefone: '5534991110001', momment: depoisDe(T0, -1).toISOString() });

  it('só depois de 10 min sem mensagem da pessoa, uma única vez', async () => {
    semearContato(); entradas = [simAntes()];
    await tick(depoisDe(T0, 5));
    expect(humanos).toHaveLength(0);
    const r = await tick(depoisDe(T0, 11));
    expect(r.checagens).toBe(1);
    expect(humanos).toEqual([{ phone: '5534991110001', bolhas: ['Conseguiu falar com ele?'] }]);
    expect(estadoDe(1).checou_em).toBeTruthy();
    await tick(depoisDe(T0, 30));
    await tick(depoisDe(T0, 60));
    expect(humanos).toHaveLength(1);
  });

  it('se a pessoa escreveu depois do contato, não pergunta', async () => {
    semearContato(); entradas = [simAntes(), { telefone: '5534991110001', momment: depoisDe(T0, 4).toISOString() }];
    await tick(depoisDe(T0, 12));
    expect(humanos).toHaveLength(0);
  });

  it('respeita a janela de 24 h do WhatsApp: última mensagem dela com mais de 24 h, não manda', async () => {
    semearContato({ contato_em: depoisDe(T0, 0).toISOString() });
    entradas = [{ telefone: '5534991110001', momment: new Date(T0.getTime() - 25 * 3600_000).toISOString() }];
    await tick(depoisDe(T0, 12));
    expect(humanos).toHaveLength(0);
    expect(estadoDe(1).checou_em).toBeUndefined();
  });

  it('só até as 20h: fora da janela espera, e a janela de 60 min fecha antes da manhã seguinte', async () => {
    const c0 = brt(26, 19, 55);                          // sábado 19h55
    semearContato({ contato_em: c0.toISOString() });
    entradas = [{ telefone: '5534991110001', momment: depoisDe(c0, -1).toISOString() }];
    await tick(brt(26, 20, 5));                          // 20h05: fora da janela, nada enviado
    expect(humanos).toHaveLength(0);
    expect(estadoDe(1).checou_em).toBeUndefined();
    const r = await tick(brt(27, 8, 0));                 // domingo 8h00: passou de 60 min, desiste
    expect(r.checagens).toBe(0);
    expect(humanos).toHaveLength(0);
    expect(estadoDe(1)).toMatchObject({ checagem_pulada: true });
    expect(estadoDe(1).checou_em).toBeTruthy();
  });

  it('sábado 10h (com o prazo vencendo depois), dentro dos 60 min: a checagem sai e carimba o frio da linha como a pergunta', async () => {
    process.env.EP_PONTE_ATE = '2026-12-31';
    const c0 = brt(26, 10, 0);
    semearContato({ contato_em: c0.toISOString() });
    entradas = [{ telefone: '5534991110001', momment: depoisDe(c0, -1).toISOString() }];
    expect((await tick(depoisDe(c0, 15))).checagens).toBe(1);
    expect(humanos[0]!.bolhas).toEqual(['Conseguiu falar com ele?']);
    expect(state.has('ep_ponte_sent:1:check')).toBe(true);
    expect(state.has('ep_ponte_check:1')).toBe(true);
  });

  it('domingo não envia a checagem (e a janela de 60 min fecha antes de segunda)', async () => {
    process.env.EP_PONTE_ATE = '2026-12-31';
    const c0 = brt(27, 10, 0);
    semearContato({ contato_em: c0.toISOString() });
    entradas = [{ telefone: '5534991110001', momment: depoisDe(c0, -1).toISOString() }];
    expect((await tick(depoisDe(c0, 15))).checagens).toBe(0);
    expect(humanos).toHaveLength(0);
    expect(state.has('ep_ponte_sent:1:check')).toBe(false);
    await tick(brt(28, 9, 0));
    expect(humanos).toHaveLength(0);
    expect(estadoDe(1)).toMatchObject({ checagem_pulada: true });
  });

  it('só a partir das 9h (a janela de respostas de 8h não vale para a checagem) e até as 20h', async () => {
    const c0 = brt(22, 8, 20);
    semearContato({ contato_em: c0.toISOString() });
    entradas = [{ telefone: '5534991110001', momment: depoisDe(c0, -1).toISOString() }];
    expect((await tick(brt(22, 8, 40))).checagens).toBe(0);      // 8h40: fora, mesmo com 20 min do contato
    expect(humanos).toHaveLength(0);
    expect((await tick(brt(22, 9, 0))).checagens).toBe(1);       // 9h00: dentro dos 60 min
  });

  it('depois de EP_PONTE_ATE não envia (sábado 26/12 com o prazo padrão), e no último dia ainda envia (sexta 25/12 às 17h)', async () => {
    const c0 = brt(26, 10, 0);
    semearContato({ contato_em: c0.toISOString() });
    entradas = [{ telefone: '5534991110001', momment: depoisDe(c0, -1).toISOString() }];
    expect((await tick(depoisDe(c0, 15))).checagens).toBe(0);
    expect(humanos).toHaveLength(0);
    state.clear(); humanos.length = 0;
    const c1 = brt(25, 17, 0);
    semearContato({ contato_em: c1.toISOString() });
    entradas = [{ telefone: '5534991110001', momment: depoisDe(c1, -1).toISOString() }];
    expect((await tick(depoisDe(c1, 15))).checagens).toBe(1);
  });

  it('linha recusando (teto ou espaçamento): não envia, não grava claim nem carimbo, tenta no próximo tick e desiste passados 60 min', async () => {
    semearContato(); entradas = [simAntes()];
    tetoOk = false;
    expect((await tick(depoisDe(T0, 15))).checagens).toBe(0);
    expect(humanos).toHaveLength(0);
    expect([...state.keys()].some(k => k.startsWith('ep_ponte_check:') || k.startsWith('ep_ponte_sent:'))).toBe(false);
    expect(estadoDe(1).checou_em).toBeUndefined();
    tetoOk = true; espacoOk = false;
    expect((await tick(depoisDe(T0, 25))).checagens).toBe(0);
    expect(humanos).toHaveLength(0);
    expect(estadoDe(1).checou_em).toBeUndefined();
    espacoOk = true;
    expect((await tick(depoisDe(T0, 35))).checagens).toBe(1);    // liberou dentro dos 60 min: sai
    expect(humanos).toHaveLength(1);
    // outra: a linha recusa até passar dos 60 min, e então desiste
    state.clear(); humanos.length = 0; tetoOk = false;
    semearContato(); entradas = [simAntes()];
    await tick(depoisDe(T0, 30));
    await tick(depoisDe(T0, 61));
    expect(humanos).toHaveLength(0);
    expect(estadoDe(1)).toMatchObject({ checagem_pulada: true });
  });

  it('checagem que falha no envio desfaz também o carimbo do frio', async () => {
    semearContato(); entradas = [simAntes()];
    envioHumanoFalha = true;
    await tick(depoisDe(T0, 15));
    expect(state.has('ep_ponte_sent:1:check')).toBe(false);
    expect(state.has('ep_ponte_check:1')).toBe(false);
  });

  it('61 minutos depois do contato não envia, e marca a checagem como pulada', async () => {
    semearContato(); entradas = [simAntes()];
    const r = await tick(depoisDe(T0, 61));
    expect(r.checagens).toBe(0);
    expect(humanos).toHaveLength(0);
    expect(estadoDe(1)).toMatchObject({ checagem_pulada: true });
    expect(estadoDe(1).checou_em).toBeTruthy();
    expect(state.has('ep_ponte_check:1')).toBe(false);
  });

  it('exatamente 60 minutos ainda envia', async () => {
    semearContato(); entradas = [simAntes()];
    expect((await tick(depoisDe(T0, 60))).checagens).toBe(1);
  });

  it('depois de pulada, um "sim" solto não vira resposta à checagem', async () => {
    semearContato(); entradas = [simAntes()];
    await tick(depoisDe(T0, 90));
    const r = await responder(estadoDe(1), ['sim'], depoisDe(T0, 100));
    expect(r.resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
  });

  it('as MESMAS travas da pergunta: silenciado, pausa humana, Helena e supressão não recebem a checagem', async () => {
    for (const trava of ['silenciado', 'pausa', 'helena']) {
      state.clear(); humanos.length = 0; silenciados = []; pausados = []; daHelena = new Set();
      semearContato(); entradas = [simAntes()];
      if (trava === 'silenciado') silenciados = ['991110001'];
      if (trava === 'pausa') pausados = ['991110001'];
      if (trava === 'helena') daHelena = new Set(['34' + '91110001']);
      const r = await tick(depoisDe(T0, 12));
      expect(r.checagens, trava).toBe(0);
      expect(humanos, trava).toHaveLength(0);
      expect(state.has('ep_ponte_check:1'), trava).toBe(false);
    }
  });

  it('claim atômico da checagem: dois ticks ao mesmo tempo mandam UMA só', async () => {
    semearContato(); entradas = [simAntes()];
    await Promise.all([tick(depoisDe(T0, 12)), tick(depoisDe(T0, 12))]);
    expect(humanos.filter(h => h.bolhas[0] === 'Conseguiu falar com ele?')).toHaveLength(1);
  });

  it('checagem que falha no envio desfaz o claim e tenta de novo no próximo tick', async () => {
    semearContato(); entradas = [simAntes()];
    envioHumanoFalha = true;
    await tick(depoisDe(T0, 12));
    expect(state.has('ep_ponte_check:1')).toBe(false);
    expect(estadoDe(1).checou_em).toBeUndefined();
    envioHumanoFalha = false;
    expect((await tick(depoisDe(T0, 15))).checagens).toBe(1);
  });

  it('resposta "consegui": fecha com a frase combinada, encerra e NÃO mexe no status do card', async () => {
    const e = semearContato({ checou_em: depoisDe(T0, 11).toISOString() });
    const r = await responder(e, ['consegui sim, obrigado'], depoisDe(T0, 30));
    expect(r.resultado).toBe('tratado');
    expect(humanos[0]!.bolhas).toEqual(['Que bom, tenha um ótimo dia']);
    expect(estadoDe(1)).toMatchObject({ etapa: 'encerrado', motivo: 'deu_certo' });
    expect(updatesCard).toHaveLength(0);
    expect(cards[0].status).toBe('agendado');
  });

  it('"sim", "deu certo" e "já falei" também fecham', async () => {
    const { classificarChecagem: c } = await mod();
    for (const t of ['sim', 'deu certo', 'já falei com ele', 'consegui']) expect(c([t]), t).toBe('deu_certo');
    for (const t of ['não consegui', 'ninguém atendeu', 'não respondeu', 'não']) expect(c([t]), t).toBe('nao_deu');
    expect(c(['vou tentar depois'])).toBe('outra');
  });

  it('resposta "não consegui": mesmo tratamento da queixa, com UM aviso por 12 h', async () => {
    const e = semearContato({ checou_em: depoisDe(T0, 11).toISOString() });
    const r = await responder(e, ['não consegui'], depoisDe(T0, 30));
    expect(r.resultado).toBe('tratado');
    expect(humanos[0]!.bolhas).toEqual(['Desculpa por isso, já avisei o time pra falarem com você agora']);
    expect(grupo).toHaveLength(1);
    const r2 = await responder(e, ['ninguém atendeu'], depoisDe(T0, 60));
    expect(r2.resultado).toBe('segue');
    expect(grupo).toHaveLength(1);
  });

  it('a resposta só conta como resposta à checagem depois de ela ter sido enviada', async () => {
    const e = semearContato();                           // checagem ainda não enviada
    const r = await responder(e, ['sim'], depoisDe(T0, 5));
    expect(r.resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
  });

  it('sem resposta à checagem: nada', async () => {
    semearContato({ checou_em: depoisDe(T0, 11).toISOString() }); entradas = [simAntes()];
    await tick(depoisDe(T0, 120));
    expect(humanos).toHaveLength(0);
    expect(grupo).toHaveLength(0);
  });
});


describe('a queixa: claim atômico, desculpa uma vez, grupo pendente', () => {
  const contato = () => semear(1, { etapa: 'contato', contato_em: depoisDe(TER_10H, 20).toISOString() });

  it('o claim nasce antes de qualquer envio e guarda a desculpa e o grupo', async () => {
    const e = contato();
    await responder(e, ['ninguém me atendeu'], depoisDe(TER_10H, 90));
    const c = state.get('ep_ponte_queixa:1')!.value;
    expect(c).toMatchObject({ grupo_pendente: false, grupo_tentativas: 1 });
    expect(c.desculpou_em).toBeTruthy();
    expect(c.grupo_enviado_em).toBeTruthy();
  });

  it('dois relógios ao mesmo tempo: uma desculpa e um aviso só', async () => {
    const e = contato();
    await Promise.all([
      responder(e, ['ninguém me atendeu'], depoisDe(TER_10H, 90)),
      responder(e, ['ninguém me atendeu'], depoisDe(TER_10H, 90)),
    ]);
    expect(humanos).toHaveLength(1);
    expect(grupo).toHaveLength(1);
  });

  it('grupo falhando: a desculpa NÃO sai (seria falsa), o aviso antigo segue, só o grupo é retentado e a desculpa sai depois que ele aceitar', async () => {
    const e = contato();
    grupoOk = false;
    const r = await responder(e, ['ninguém me atendeu'], depoisDe(TER_10H, 90));
    expect(r.resultado).toBe('segue');                                   // o aviso antigo ao consultor não se perde
    expect(humanos).toHaveLength(0);
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ grupo_pendente: true, grupo_tentativas: 1 });
    // a mesma queixa de novo: o claim segura, nada novo sai
    const r2 = await responder(e, ['ninguém me atendeu de novo'], depoisDe(TER_10H, 100));
    expect(r2.resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
    expect(tentativasGrupo).toBe(1);
    // o grupo volta: o tick tenta só o grupo e, aceito, manda a desculpa (uma vez)
    grupoOk = true;
    await tick(depoisDe(TER_10H, 120));
    expect(grupo).toHaveLength(1);
    expect(humanos).toHaveLength(1);
    expect(eventos).toEqual(['grupo', 'humano']);
    const c = state.get('ep_ponte_queixa:1')!.value;
    expect(c).toMatchObject({ grupo_pendente: false, grupo_tentativas: 2 });
    expect(c.desculpou_em).toBeTruthy();
    await tick(depoisDe(TER_10H, 130));
    expect(grupo).toHaveLength(1);                                       // resolvido: nada se repete
    expect(humanos).toHaveLength(1);
  });

  it('o grupo recusa nas 3 tentativas: desiste com logger.error, desistiu:true, e a desculpa NUNCA sai', async () => {
    const { logger } = await import('../utils/logger');
    (logger.error as any).mockClear();
    const e = contato();
    grupoOk = false;
    await responder(e, ['ninguém me atendeu'], depoisDe(TER_10H, 90));    // tentativa 1
    for (const min of [120, 130, 140, 150, 160]) await tick(depoisDe(TER_10H, min));
    expect(tentativasGrupo).toBe(3);
    expect(humanos).toHaveLength(0);
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ grupo_pendente: false, desistiu: true, grupo_tentativas: 3 });
    expect(logger.error).toHaveBeenCalledWith('ep-ponte', expect.stringContaining('3 tentativas'), expect.objectContaining({ id: 1 }));
    grupoOk = true;
    await tick(depoisDe(TER_10H, 170));
    expect(grupo).toHaveLength(0);
    expect(humanos).toHaveLength(0);
  });

  it('o grupo aceitou e a desculpa falhou: o grupo NÃO se repete e só a desculpa é retentada', async () => {
    const e = contato();
    envioHumanoFalha = true;
    const r = await responder(e, ['ninguém me atendeu'], depoisDe(TER_10H, 90));
    expect(r.resultado).toBe('tratado');
    expect(grupo).toHaveLength(1);
    expect(humanos).toHaveLength(0);
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ desculpa_pendente: true, desculpou_em: null });
    envioHumanoFalha = false;
    await tick(depoisDe(TER_10H, 120));
    expect(grupo).toHaveLength(1);
    expect(humanos).toHaveLength(1);
    expect(state.get('ep_ponte_queixa:1')!.value.desculpou_em).toBeTruthy();
    await tick(depoisDe(TER_10H, 130));
    expect(humanos).toHaveLength(1);
  });
});

describe('o aviso ao grupo VENDAS: as travas do orçamento e a trava PRÓPRIA da ponte', () => {
  const contato = () => semear(1, { etapa: 'contato', contato_em: depoisDe(TER_10H, 20).toISOString() });

  it('chama enviarAoGrupo sem retry, com a trava própria e a chave do claim; nunca a trava do SolarDoc', async () => {
    await responder(contato(), ['ninguém me atendeu'], depoisDe(TER_10H, 90));
    expect(chamadasGrupo).toHaveLength(1);
    expect(chamadasGrupo[0]).toMatchObject({ retries: 0, chaveTrava: 'ep_ponte_grupo_trava', chaves: ['ep_ponte_queixa:1'] });
    expect(chamadasGrupo[0]!.chaveTrava).not.toBe('quiz_aviso_trava');
    expect(chavesDeParada.length).toBeGreaterThan(0);
    for (const c of chavesDeParada) expect(c).toBe('ep_ponte_grupo_trava');   // a parada lida é a da ponte, nunca a padrão do SolarDoc
  });

  const barreiras: Array<[string, () => void]> = [
    ['trava de 4xx do grupo', () => { grupoParado = { tipo: 'trava', ate: Date.now() + 3600_000, status: '400' }; }],
    ['teto da linha', () => { grupoCabe = false; }],
    ['espaçamento da linha', () => { grupoEspacado = false; }],
  ];
  it.each(barreiras)('%s: nada sai, não conta tentativa, a desculpa espera; liberou, sai o grupo e depois a desculpa', async (_nome, barrar) => {
    barrar();
    const r = await responder(contato(), ['ninguém me atendeu'], depoisDe(TER_10H, 90));
    expect(r.resultado).toBe('segue');
    expect(tentativasGrupo).toBe(0);
    expect(humanos).toHaveLength(0);
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ grupo_pendente: true, grupo_tentativas: 0 });
    await tick(depoisDe(TER_10H, 100));                                  // ainda barrado
    expect(tentativasGrupo).toBe(0);
    grupoParado = null; grupoCabe = true; grupoEspacado = true;
    await tick(depoisDe(TER_10H, 110));
    expect(eventos).toEqual(['grupo', 'humano']);
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ grupo_pendente: false, grupo_tentativas: 1 });
  });

  it('grupo barrado por mais de 2 h: desiste com logger.error e a desculpa não sai', async () => {
    const { logger } = await import('../utils/logger');
    (logger.error as any).mockClear();
    grupoCabe = false;
    await responder(contato(), ['ninguém me atendeu'], depoisDe(TER_10H, 90));
    await tick(depoisDe(TER_10H, 90 + 121));
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ grupo_pendente: false, desistiu: true });
    expect(logger.error).toHaveBeenCalledWith('ep-ponte', expect.stringContaining('desistiu'), expect.objectContaining({ id: 1 }));
    grupoCabe = true;
    await tick(depoisDe(TER_10H, 90 + 130));
    expect(tentativasGrupo).toBe(0);
    expect(humanos).toHaveLength(0);
  });

  it('o id do grupo igual ao do agendamento da IO ou ao do eletroposto é recusado: nada sai', async () => {
    process.env.ZAPI_ORCAMENTO_GRUPO_ID = '120363410228854732-group';
    const r = await responder(contato(), ['ninguém me atendeu'], depoisDe(TER_10H, 90));
    expect(r.resultado).toBe('segue');
    expect(tentativasGrupo).toBe(0);
    expect(humanos).toHaveLength(0);
  });
});

describe('a recusa e a queixa só com negação ou tempo', () => {
  it('"Já tenho terreno, como funciona?" não é NÃO e nada acontece; "Não, já tenho" é NÃO', async () => {
    const { classificarPergunta: c } = await mod();
    expect(c(['Já tenho terreno, como funciona?'])).toBe('outra');
    expect(c(['Não, já tenho'])).toBe('nao');
    const e = semear(1);
    const r = await responder(e, ['Já tenho terreno, como funciona?'], depoisDe(TER_10H, 20));
    expect(r.resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
    expect(silenciar).not.toHaveBeenCalled();
    expect(cards[0].status).toBe('agendado');
  });

  it('as frases fracas só valem isoladas ou com negação no começo e até 6 palavras', async () => {
    const { classificarPergunta: c } = await mod();
    for (const t of ['já tenho', 'outra coisa', 'outro assunto', 'errado', 'número errado', 'Não, outro assunto', 'nem preciso, já tenho'])
      expect(c([t]), t).toBe('nao');
    for (const t of ['esse número está errado', 'tenho outra coisa em mente para o terreno', 'já tenho um posto, quero saber mais sobre o contrato'])
      expect(c([t]), t).toBe('outra');
    for (const t of ['não tenho interesse', 'sem interesse', 'não quero', 'pare', 'parar', 'me tira da lista'])
      expect(c([t]), t).toBe('nao');
  });

  it('"ok, fico esperando ele" não é queixa; "até agora ninguém me atendeu" é', async () => {
    const { ehQueixa } = await mod();
    expect(ehQueixa(['ok, fico esperando ele'])).toBe(false);
    expect(ehQueixa(['esperando'])).toBe(false);
    expect(ehQueixa(['demora'])).toBe(false);
    expect(ehQueixa(['até agora ninguém me atendeu'])).toBe(true);
    for (const t of ['ninguém me respondeu', 'não me atendeu', 'até agora nada', 'sem resposta', 'não responde', 'ninguém atende',
      'não consegui', 'faz 40 minutos que espero', 'faz 2 horas que espero']) expect(ehQueixa([t]), t).toBe(true);
    const e = semear(1, { etapa: 'contato', contato_em: depoisDe(TER_10H, 20).toISOString() });
    const r = await responder(e, ['ok, fico esperando ele'], depoisDe(TER_10H, 90));
    expect(r.resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
    expect(grupo).toHaveLength(0);
    const r2 = await responder(e, ['até agora ninguém me atendeu'], depoisDe(TER_10H, 95));
    expect(r2.resultado).toBe('tratado');
    expect(grupo).toHaveLength(1);
  });
});

describe('claim atômico do contato e da despedida', () => {
  it('dois relógios do ep_respostas ao mesmo tempo: UM contato só', async () => {
    const e = semear(1);
    await Promise.all([responder(e, ['sim'], depoisDe(TER_10H, 20)), responder(e, ['sim'], depoisDe(TER_10H, 20))]);
    expect(humanos).toHaveLength(1);
    expect(state.has('ep_ponte_contato:1')).toBe(true);
  });

  it('dois relógios ao mesmo tempo: UMA despedida só', async () => {
    const e = semear(1);
    await Promise.all([responder(e, ['não quero'], depoisDe(TER_10H, 20)), responder(e, ['não quero'], depoisDe(TER_10H, 20))]);
    expect(humanos).toHaveLength(1);
    expect(state.has('ep_ponte_despedida:1')).toBe(true);
  });

  it('envio que falha desfaz o claim, e a rodada seguinte consegue mandar', async () => {
    const e = semear(1);
    envioHumanoFalha = true;
    expect((await responder(e, ['sim'], depoisDe(TER_10H, 20))).resultado).toBe('adiado');
    expect(state.has('ep_ponte_contato:1')).toBe(false);
    expect(estadoDe(1).etapa).toBe('perguntou');
    envioHumanoFalha = false;
    expect((await responder(e, ['sim'], depoisDe(TER_10H, 25))).resultado).toBe('tratado');
    expect(humanos).toHaveLength(1);
  });
});

describe('o que o sendHuman realmente manda (emBolhas real)', () => {
  it('contato em 3 bolhas e dúvida em 2: uma bolha por elemento, nada fundido', async () => {
    await responder(semear(1), ['sim'], depoisDe(TER_10H, 20));
    expect(humanos[0]!.bolhas).toHaveLength(3);
    humanos.length = 0;
    await responder(semear(2), ['quem é?'], depoisDe(TER_10H, 20), card({ id: 2 }));
    expect(humanos[0]!.bolhas).toHaveLength(2);
    humanos.length = 0;
    await responder(semear(3, {}), ['não quero'], depoisDe(TER_10H, 20), card({ id: 3 }));
    expect(humanos[0]!.bolhas).toHaveLength(1);
  });
});

describe('telefone em atendimento normal e consultor sem número', () => {
  it('telefone com OUTRO card ativo que não é do lote não recebe a pergunta (qualquer status de atendimento e qualquer vendedor)', async () => {
    for (const status of ['agendado', 'nao_atendeu', 'em_atendimento', 'falando_whatsapp', 'proposta_apresentada', 'fez_orcamento', 'meio_a_meio', 'chave_na_mao', 'carregador']) {
      state.clear(); frios.length = 0;
      cards = [card({ id: 1 }), card({ id: 2, created_by: 'lp_eletroposto', vendedor_nome: 'Thiago', status })];
      const r = await tick();
      expect(r.enviados, status).toBe(0);
      expect(frios, status).toHaveLength(0);
    }
  });

  it('card normal de OUTRO telefone, ou em status final, não segura a pergunta', async () => {
    cards = [card({ id: 1 }), card({ id: 2, created_by: 'lp_eletroposto', vendedor_nome: 'Thiago', status: 'fechou' }),
      card({ id: 3, created_by: 'lp_eletroposto', status: 'em_atendimento', cliente_telefone: '5534999990000' })];
    expect((await tick()).enviados).toBe(1);
  });

  it('o card do lote de OUTRO consultor com o mesmo telefone também não conta como atendimento normal', async () => {
    cards = [card({ id: 1 }), card({ id: 2, vendedor_nome: 'Thiago', status: 'em_atendimento', cliente_telefone: '5534991110001' })];
    expect((await tick()).enviados).toBe(1);
  });

  it('o card pulado por falta de WhatsApp do consultor não gasta as 25 vagas testadas da rodada', async () => {
    consultores = new Map([['Diego', '5534991360172']]);
    const thiagos = Array.from({ length: 30 }, (_, i) => card({
      id: 8 + i * 10, cliente_telefone: `55349920${String(i).padStart(5, '0')}`, created_at: `2026-12-1${i % 9}T12:00:00Z`,
    }));
    cards = [...thiagos, card({ id: 1, created_at: '2026-01-01T12:00:00Z', cliente_telefone: '5534991110001' })];
    const r = await tick();
    expect(r.enviados).toBe(1);
    expect(frios[0]!.phone).toBe('5534991110001');
  });
});

describe('regex da queixa com fim de palavra', () => {
  it('"se ele não responder eu te aviso" NÃO é queixa (nem na pergunta nem na checagem); "não responde" é', async () => {
    const { ehQueixa, classificarChecagem } = await mod();
    expect(ehQueixa(['se ele não responder eu te aviso'])).toBe(false);
    expect(ehQueixa(['se ele não atender eu aviso'])).toBe(false);
    expect(ehQueixa(['qualquer coisa, se ninguém atender, te falo'])).toBe(false);
    expect(classificarChecagem(['se ele não responder eu te aviso'])).toBe('outra');
    expect(ehQueixa(['não responde'])).toBe(true);
    expect(ehQueixa(['ninguém me atendeu'])).toBe(true);
    const e = semear(1, { etapa: 'contato', contato_em: depoisDe(TER_10H, 20).toISOString() });
    const r = await responder(e, ['se ele não responder eu te aviso'], depoisDe(TER_10H, 90));
    expect(r.resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
    expect(grupo).toHaveLength(0);
  });
});

describe('só responde a quem a linha pode falar e ao card ainda elegível', () => {
  const barreiras: Array<[string, () => void]> = [
    ['pausa humana', () => { pausados = ['991110001']; }],
    ['posse da Helena', () => { daHelena = new Set(['34' + '91110001']); }],
    ['silenciado', () => { silenciados = ['991110001']; }],
  ];
  const respostas: Array<[string, string]> = [['sim', 'sim'], ['não', 'não quero'], ['dúvida', 'quem é você?']];
  for (const [nomeB, barrar] of barreiras) {
    for (const [nomeR, texto] of respostas) {
      it(`${nomeB} + "${nomeR}": não responde, não silencia, não grava sem_interesse; só registra o motivo e o fluxo antigo segue`, async () => {
        barrar();
        const e = semear(1);
        const r = await responder(e, [texto], depoisDe(TER_10H, 20));
        expect(r.resultado).toBe('segue');
        expect(humanos).toHaveLength(0);
        expect(silenciar).not.toHaveBeenCalled();
        expect(updatesCard).toHaveLength(0);
        expect(cards[0].status).toBe('agendado');
        expect(estadoDe(1)).toMatchObject({ etapa: 'perguntou', motivo: 'resposta_barrada:travas_da_linha' });
        expect([...state.keys()].filter(k => /^ep_ponte_(contato|despedida|duvida):/.test(k))).toEqual([]);
      });
    }
  }

  it('card que saiu de agendado/nao_atendeu (consultor assumiu): "sim" e "não" não recebem nada', async () => {
    const e = semear(1);
    for (const texto of ['sim', 'não quero']) {
      const r = await responder(e, [texto], depoisDe(TER_10H, 20), card({ status: 'em_atendimento' }));
      expect(r.resultado).toBe('segue');
    }
    expect(humanos).toHaveLength(0);
    expect(silenciar).not.toHaveBeenCalled();
    expect(updatesCard).toHaveLength(0);
    expect(estadoDe(1)).toMatchObject({ etapa: 'perguntou', motivo: 'resposta_barrada:card_em_atendimento' });
  });

  it('nao_atendeu continua elegível: "sim" recebe o contato', async () => {
    const r = await responder(semear(1), ['sim'], depoisDe(TER_10H, 20), card({ status: 'nao_atendeu' }));
    expect(r.resultado).toBe('tratado');
    expect(humanos).toHaveLength(1);
  });

  it('etapa contato: queixa e "que bom" valem mesmo com o card já em atendimento (basta etapa=contato)', async () => {
    const e = semear(1, { etapa: 'contato', contato_em: depoisDe(TER_10H, 20).toISOString(), checou_em: depoisDe(TER_10H, 31).toISOString() });
    expect((await responder(e, ['ninguém me atendeu'], depoisDe(TER_10H, 90), card({ status: 'em_atendimento' }))).resultado).toBe('tratado');
    expect(grupo).toHaveLength(1);
    state.clear(); humanos.length = 0;
    const e2 = semear(1, { etapa: 'contato', contato_em: depoisDe(TER_10H, 20).toISOString(), checou_em: depoisDe(TER_10H, 31).toISOString() });
    expect((await responder(e2, ['consegui'], depoisDe(TER_10H, 90), card({ status: 'em_atendimento' }))).resultado).toBe('tratado');
  });

  it('etapa contato com pausa humana, Helena ou silenciado: nem a desculpa, nem o grupo, nem o "que bom"', async () => {
    for (const barrar of [() => { pausados = ['991110001']; }, () => { daHelena = new Set(['34' + '91110001']); }, () => { silenciados = ['991110001']; }]) {
      state.clear(); humanos.length = 0; grupo.length = 0; pausados = []; daHelena = new Set(); silenciados = [];
      barrar();
      const e = semear(1, { etapa: 'contato', contato_em: depoisDe(TER_10H, 20).toISOString(), checou_em: depoisDe(TER_10H, 31).toISOString() });
      expect((await responder(e, ['ninguém me atendeu'], depoisDe(TER_10H, 90))).resultado).toBe('segue');
      expect((await responder(e, ['consegui'], depoisDe(TER_10H, 95))).resultado).toBe('segue');
      expect(humanos).toHaveLength(0);
      expect(grupo).toHaveLength(0);
      expect(state.has('ep_ponte_queixa:1')).toBe(false);
      expect(state.has('ep_ponte_quebom:1')).toBe(false);
      expect(estadoDe(1)).toMatchObject({ etapa: 'contato', motivo: 'resposta_barrada:travas_da_linha' });
    }
  });
});

describe('o contato: o estado só muda DEPOIS do envio', () => {
  it('no instante do envio o estado ainda é "perguntou"; depois de enviado vira "contato" com contato_em', async () => {
    const e = semear(1);
    let etapaNoEnvio = '';
    aoEnviarHumano = () => { etapaNoEnvio = estadoDe(1).etapa; };
    const r = await responder(e, ['sim'], depoisDe(TER_10H, 20));
    expect(r.resultado).toBe('tratado');
    expect(etapaNoEnvio).toBe('perguntou');
    expect(estadoDe(1)).toMatchObject({ etapa: 'contato' });
    expect(estadoDe(1).contato_em).toBeTruthy();
    expect(state.has('ep_ponte_contato:1')).toBe(true);
  });

  it('envio que lança erro: o claim é desfeito e o estado NUNCA chega a mudar (nem escrito e revertido)', async () => {
    const e = semear(1);
    const antes = JSON.stringify(estadoDe(1));
    const upserts: string[] = [];
    const orig = state.set.bind(state);
    state.set = ((k: string, v: any) => { if (k === 'ep_ponte:1') upserts.push(JSON.stringify(v.value)); return orig(k, v); }) as any;
    envioHumanoFalha = true;
    const r = await responder(e, ['sim'], depoisDe(TER_10H, 20));
    state.set = orig as any;
    expect(r.resultado).toBe('adiado');
    expect(state.has('ep_ponte_contato:1')).toBe(false);
    expect(JSON.stringify(estadoDe(1))).toBe(antes);
    expect(upserts).toEqual([]);                                         // nenhuma escrita do estado
  });
});

describe('"Que bom, tenha um ótimo dia": claim próprio', () => {
  const comChecagem = () => semear(1, { etapa: 'contato', contato_em: depoisDe(TER_10H, 20).toISOString(), checou_em: depoisDe(TER_10H, 31).toISOString() });

  it('o claim ep_ponte_quebom:<id> nasce antes de enviar e dois relógios mandam UMA bolha só', async () => {
    const e = comChecagem();
    let claimNoEnvio = false;
    aoEnviarHumano = () => { claimNoEnvio = state.has('ep_ponte_quebom:1'); };
    await Promise.all([responder(e, ['consegui'], depoisDe(TER_10H, 90)), responder(e, ['consegui'], depoisDe(TER_10H, 90))]);
    expect(claimNoEnvio).toBe(true);
    expect(humanos).toHaveLength(1);
    expect(humanos[0]!.bolhas).toEqual(['Que bom, tenha um ótimo dia']);
    expect(estadoDe(1)).toMatchObject({ etapa: 'encerrado', motivo: 'deu_certo' });
  });

  it('envio que falha desfaz o claim e devolve o estado: a rodada seguinte consegue', async () => {
    const e = comChecagem();
    envioHumanoFalha = true;
    expect((await responder(e, ['consegui'], depoisDe(TER_10H, 90))).resultado).toBe('adiado');
    expect(state.has('ep_ponte_quebom:1')).toBe(false);
    expect(estadoDe(1).etapa).toBe('contato');
    envioHumanoFalha = false;
    expect((await responder(e, ['consegui'], depoisDe(TER_10H, 95))).resultado).toBe('tratado');
    expect(humanos).toHaveLength(1);
  });
});

describe('apagarChave que falha deixa rastro', () => {
  it('claim que não foi removido vira logger.error com o id do card', async () => {
    const { logger } = await import('../utils/logger');
    (logger.error as any).mockClear();
    falhaApagar = true;
    envioHumanoFalha = true;
    await responder(semear(1), ['sim'], depoisDe(TER_10H, 20));
    expect(logger.error).toHaveBeenCalledWith('ep-ponte', expect.stringContaining('apagar a chave falhou'),
      expect.objectContaining({ id: 1, chave: 'ep_ponte_contato:1' }));
  });
});

describe('resposta atrasada (a pessoa escreveu há mais de 15 min) conta como frio', () => {
  const perguntouSex = () => semear(1, { perguntou_em: brt(25, 10).toISOString(), iniciou_em: brt(25, 10).toISOString() });
  const responderEm = async (e: any, texto: string, msgEm: Date, agora: Date, c: any = card()) =>
    (await mod()).tratarRespostaPonte(c, e, [msg(texto, msgEm)], { agora });

  it('"sim" às 21h de sábado só é respondido na segunda 9h (domingo é fora, mesmo dentro das 8h às 20h), com teto e carimbo', async () => {
    const e = perguntouSex();
    const m = brt(26, 21, 0);
    expect((await responderEm(e, 'sim', m, brt(26, 21, 5))).resultado).toBe('adiado');      // fora das 8h às 20h
    expect((await responderEm(e, 'sim', m, brt(27, 10, 0))).resultado).toBe('adiado');      // domingo: o frio não sai
    expect(humanos).toHaveLength(0);
    expect(state.has('ep_ponte_contato:1')).toBe(false);                                     // nenhum claim queimado
    expect([...state.keys()].some(k => k.startsWith('ep_ponte_sent:'))).toBe(false);
    const r = await responderEm(e, 'sim', m, brt(28, 9, 0));                                 // segunda 9h
    expect(r.resultado).toBe('tratado');
    expect(humanos).toHaveLength(1);
    expect(state.has('ep_ponte_sent:1:contato')).toBe(true);                                 // conta no frio da linha
  });

  it('"sim" de 5 minutos atrás, sábado 10h, é respondido na hora e NÃO carimba', async () => {
    const e = perguntouSex();
    const r = await responderEm(e, 'sim', brt(26, 9, 55), brt(26, 10, 0));
    expect(r.resultado).toBe('tratado');
    expect(humanos).toHaveLength(1);
    expect([...state.keys()].some(k => k.startsWith('ep_ponte_sent:'))).toBe(false);
  });

  it('antes das 9h de uma segunda, a atrasada espera, mesmo dentro das 8h (8h30)', async () => {
    const e = semear(1, { perguntou_em: brt(25, 10).toISOString(), iniciou_em: brt(25, 10).toISOString() });
    expect((await responderEm(e, 'sim', brt(26, 21, 0), brt(28, 8, 30))).resultado).toBe('adiado');
    expect(humanos).toHaveLength(0);
  });

  const tarde = () => ({ m: depoisDe(TER_10H, 5), agora: depoisDe(TER_10H, 70) });   // a pessoa escreveu há 65 min

  it.each([['teto', () => { tetoOk = false; }, () => { tetoOk = true; }], ['espaçamento', () => { espacoOk = false; }, () => { espacoOk = true; }]])(
    'linha recusando (%s): não envia, não queima claim nem carimbo; o tick seguinte consegue', async (_n, barra, libera) => {
      const e = semear(1);
      const { m, agora } = tarde();
      barra();
      expect((await responderEm(e, 'sim', m, agora)).resultado).toBe('adiado');
      expect(humanos).toHaveLength(0);
      expect(state.has('ep_ponte_contato:1')).toBe(false);
      expect([...state.keys()].some(k => k.startsWith('ep_ponte_sent:'))).toBe(false);
      libera();
      expect((await responderEm(e, 'sim', m, depoisDe(agora, 1))).resultado).toBe('tratado');
      expect(state.has('ep_ponte_sent:1:contato')).toBe(true);
    });

  it('despedida, dúvida e "que bom" atrasadas também levam o carimbo', async () => {
    const { m, agora } = tarde();
    await responderEm(semear(1), 'não quero', m, agora);
    expect(state.has('ep_ponte_sent:1:despedida')).toBe(true);
    state.clear(); humanos.length = 0;
    await responderEm(semear(1), 'quem é você?', m, agora);
    expect(state.has('ep_ponte_sent:1:duvida')).toBe(true);
    state.clear(); humanos.length = 0;
    const e = semear(1, { etapa: 'contato', contato_em: depoisDe(TER_10H, 1).toISOString(), checou_em: depoisDe(TER_10H, 3).toISOString() });
    await responderEm(e, 'consegui', m, agora);
    expect(state.has('ep_ponte_sent:1:quebom')).toBe(true);
    expect(humanos).toHaveLength(1);
  });

  it('envio atrasado que falha desfaz o claim e o carimbo', async () => {
    const { m, agora } = tarde();
    envioHumanoFalha = true;
    const r = await responderEm(semear(1), 'sim', m, agora);
    expect(r.resultado).toBe('adiado');
    expect(state.has('ep_ponte_contato:1')).toBe(false);
    expect(state.has('ep_ponte_sent:1:contato')).toBe(false);
  });

  // Queixa de domingo 9h30 (grupo avisado às 10h), com o cliente já em contato.
  const queixaNoDomingo = async () => {
    const e = semear(1, { etapa: 'contato', contato_em: brt(26, 9, 0).toISOString(), checou_em: brt(26, 9, 15).toISOString() });
    const r = await responderEm(e, 'ninguém me atendeu', brt(27, 9, 30), brt(27, 10, 0));
    expect(r.resultado).toBe('tratado');
    expect(grupo).toHaveLength(1);
    expect(humanos).toHaveLength(0);
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ desculpa_pendente: true, desculpou_em: null, atrasada: true });
  };
  const semCarimboDeQueixa = () => expect([...state.keys()].some(k => k.startsWith('ep_ponte_sent:1:queixa:'))).toBe(false);

  it('queixa atrasada num domingo: a desculpa que esperou mais de 2 h NÃO sai na segunda 9h (23 h depois do aviso)', async () => {
    await queixaNoDomingo();
    await tick(brt(27, 11, 0));                                                              // ainda domingo (1 h depois): frio fora da janela
    expect(humanos).toHaveLength(0);
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ desculpa_pendente: true });
    await tick(brt(28, 9, 0));
    expect(humanos).toHaveLength(0);
    semCarimboDeQueixa();
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ desculpa_pendente: false, desculpa_pulada: true, desculpou_em: null });
    expect(grupo).toHaveLength(1);
    await tick(brt(28, 9, 30));
    expect(humanos).toHaveLength(0);
  });

  it('queixa atrasada no domingo e "consegui" na segunda 8h30: nada de desculpa às 9h', async () => {
    await queixaNoDomingo();
    const r = await responderEm(estadoDe(1), 'consegui', brt(28, 8, 30), brt(28, 8, 31));
    expect(r.resultado).toBe('tratado');
    expect(estadoDe(1).etapa).toBe('encerrado');
    const antes = humanos.length;
    await tick(brt(28, 9, 0));
    expect(humanos).toHaveLength(antes);
    semCarimboDeQueixa();
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ desculpa_pulada: true, desculpa_pendente: false });
  });

  // Sexta 18h50: grupo avisado, o teto da linha segura a desculpa; ela está pendente, ainda dentro de 2 h e da janela do frio (até 20h).
  const queixaNaSexta = async () => {
    const e = semear(1, { etapa: 'contato', contato_em: brt(24, 9, 0).toISOString(), checou_em: brt(24, 9, 15).toISOString() });
    tetoOk = false;
    const r0 = await responderEm(e, 'ninguém me atendeu', brt(25, 18, 20), brt(25, 18, 50));
    expect(r0, JSON.stringify(r0)).toMatchObject({ resultado: 'tratado' });
    expect(grupo).toHaveLength(1);
    expect(humanos).toHaveLength(0);
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ desculpa_pendente: true });
    tetoOk = true;
  };

  it('dentro de 2 h mas o caso já foi encerrado ("consegui"): a desculpa pendente não sai', async () => {
    await queixaNaSexta();
    const r = await responderEm(estadoDe(1), 'consegui', brt(25, 19, 10), brt(25, 19, 11));
    expect(r.resultado).toBe('tratado');
    expect(estadoDe(1).etapa).toBe('encerrado');
    const antes = humanos.length;
    await tick(brt(25, 19, 30));
    expect(humanos).toHaveLength(antes);
    semCarimboDeQueixa();
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ desculpa_pulada: true, desculpa_pendente: false });
  });

  it('dentro de 2 h mas o card já está em status final (fechou): a desculpa pendente não sai', async () => {
    await queixaNaSexta();
    cards = [card({ status: 'fechou' })];
    await tick(brt(25, 19, 30));
    expect(humanos).toHaveLength(0);
    semCarimboDeQueixa();
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ desculpa_pulada: true, desculpa_pendente: false });
  });

  it('a retentativa sozinha também confere o status do card: fechou, a desculpa pendente é pulada (sem depender do encerramento do tick)', async () => {
    await queixaNaSexta();
    const m = await mod();
    await m.retentarAvisosGrupo(new Map([[1, estadoDe(1)]]), new Map([[1, card({ status: 'fechou' })]]), brt(25, 19, 30), m.carregarTravas);
    expect(humanos).toHaveLength(0);
    semCarimboDeQueixa();
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ desculpa_pulada: true, desculpa_pendente: false });
  });

  it('desculpa pendente dentro de 2 h do aviso e da janela do frio: sai com o carimbo do frio', async () => {
    await queixaNaSexta();
    await tick(brt(25, 19, 30));
    expect(humanos).toHaveLength(1);
    expect(humanos[0]!.bolhas).toEqual(['Desculpa por isso, já avisei o time pra falarem com você agora']);
    expect(eventos).toEqual(['grupo', 'humano']);
    expect([...state.keys()].some(k => k.startsWith('ep_ponte_sent:1:queixa:'))).toBe(true);
    expect(grupo).toHaveLength(1);
    await tick(brt(25, 19, 40));
    expect(humanos).toHaveLength(1);
  });

  it('desculpa pendente que passou de 2 h dentro da própria janela (grupo 17h50, tick 20h05 é fora; 19h51 já passou): pulada', async () => {
    const e = semear(1, { etapa: 'contato', contato_em: brt(24, 9, 0).toISOString(), checou_em: brt(24, 9, 15).toISOString() });
    tetoOk = false;
    await responderEm(e, 'ninguém me atendeu', brt(25, 17, 20), brt(25, 17, 50));
    expect(grupo).toHaveLength(1);
    tetoOk = true;
    await tick(brt(25, 19, 51));
    expect(humanos).toHaveLength(0);
    expect(state.get('ep_ponte_queixa:1')!.value).toMatchObject({ desculpa_pulada: true });
  });
});

describe('resposta velha: só vale para a última pergunta se ela tem até 7 dias', () => {
  it('"ok" solto 8 dias depois não solta o contato; com 6 dias ainda vale', async () => {
    const agora = TER_10H;
    const velha = semear(1, { perguntou_em: depoisDe(agora, -8 * 24 * 60).toISOString(), iniciou_em: depoisDe(agora, -8 * 24 * 60).toISOString() });
    const m = await mod();
    const r = await m.tratarRespostaPonte(card(), velha as any, [msg('ok', depoisDe(agora, -1))], { agora });
    expect(r.resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
    expect(state.has('ep_ponte_contato:1')).toBe(false);
    const nova = semear(1, { perguntou_em: depoisDe(agora, -6 * 24 * 60).toISOString(), iniciou_em: depoisDe(agora, -6 * 24 * 60).toISOString() });
    expect((await m.tratarRespostaPonte(card(), nova as any, [msg('ok', depoisDe(agora, -1))], { agora })).resultado).toBe('tratado');
  });
});

describe('"não quero perder, pode mandar" não é NÃO', () => {
  it('negação com aceite é ambíguo; recusa pura continua NÃO; aceite puro continua SIM', async () => {
    const { classificarPergunta: c } = await mod();
    for (const t of ['não quero perder, pode mandar', 'não quero perder essa, manda', 'não, pode ser', 'não quero não, bora', 'não quero perder, quero sim', 'não quero perder, passa'])
      expect(c([t]), t).toBe('outra');
    for (const t of ['não quero', 'não', 'nao quero nao', 'sem interesse', 'não tenho interesse, obrigado', 'pare', 'não quero, obrigado'])
      expect(c([t]), t).toBe('nao');
    for (const t of ['quero sim', 'pode mandar', 'quero', 'manda', 'pode', 'pode passar', 'sim', 'bora'])
      expect(c([t]), t).toBe('sim');
  });

  it('na resposta: nada é enviado, silenciado nem movido', async () => {
    const r = await responder(semear(1), ['não quero perder, pode mandar'], depoisDe(TER_10H, 20));
    expect(r.resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
    expect(silenciar).not.toHaveBeenCalled();
    expect(cards[0].status).toBe('agendado');
  });
});

describe('a fila não para quando os primeiros 25 candidatos estão barrados', () => {
  const montar = (n: number) => {
    const tels: string[] = [];
    cards = [];
    for (let i = 1; i <= n; i++) {
      const tel = `55349900${String(i).padStart(5, '0')}`;
      tels.push(tel);
      cards.push(card({ id: i, cliente_telefone: tel, created_at: '2026-12-20T12:00:00Z' }));
    }
    cards.push(card({ id: 99, cliente_telefone: '5534991110099', created_at: '2026-12-01T12:00:00Z' }));
    pausados = tels;
  };

  it('30 barrados (pausa humana) + 1 livre: o livre é perguntado em até 2 rodadas', async () => {
    montar(30);
    const r1 = await tick(TER_10H);
    expect(r1.enviados).toBe(0);
    expect([...state.keys()].filter(k => k.startsWith('ep_ponte_barrado:'))).toHaveLength(25);
    const r2 = await tick(depoisDe(TER_10H, 1));
    expect(r2.enviados).toBe(1);
    expect(frios[0]!.phone).toBe('5534991110099');
  });

  it('barrado vigente fica de fora e não gasta vaga; barrado vencido volta', async () => {
    montar(30);
    cards = cards.filter(c => c.id === 1 || c.id === 99);
    pausados = [];
    state.set('ep_ponte_barrado:99', { key: 'ep_ponte_barrado:99', updated_at: TER_10H.toISOString(), value: { ate: depoisDe(TER_10H, 60).toISOString(), motivo: 'x' } });
    state.set('ep_ponte_barrado:1', { key: 'ep_ponte_barrado:1', updated_at: TER_10H.toISOString(), value: { ate: depoisDe(TER_10H, -1).toISOString(), motivo: 'x' } });
    const r = await tick(TER_10H);
    expect(r.enviados).toBe(1);
    expect(frios[0]!.phone).toBe('5534990000001');                       // o 99 está barrado; o 1 venceu e voltou
  });

  it('em dry nada é barrado nem gravado', async () => {
    montar(30);
    await tick(TER_10H, { dry: true });
    expect([...state.keys()].some(k => k.startsWith('ep_ponte_barrado:'))).toBe(false);
  });

  it('o telefone com outro card ativo também é barrado', async () => {
    cards = [card({ id: 1, cliente_telefone: '5534991110001' }), card({ id: 2, cliente_telefone: '5534991110001', created_by: 'lp_eletroposto', vendedor_nome: 'Outro', status: 'em_atendimento' })];
    await tick(TER_10H);
    expect(state.has('ep_ponte_barrado:1')).toBe(true);
  });

  it('leitura do outro card que FALHA segura a pergunta sem barrar: o card segue elegível e sai quando a leitura volta', async () => {
    erroLeituraOutroCard = true;
    const r = await tick(TER_10H);
    expect(r.motivo).toBe('ninguem_elegivel');
    expect(frios).toHaveLength(0);
    expect([...state.keys()].some(k => k.startsWith('ep_ponte_barrado:'))).toBe(false);
    expect(state.has('ep_ponte:1')).toBe(false);
    erroLeituraOutroCard = false;
    expect((await tick(depoisDe(TER_10H, 3))).enviados).toBe(1);
    expect(frios).toHaveLength(1);
  });
});

describe('posse de outra agente da linha (Duda, Helena 5040, Carla) e da Helena antiga', () => {
  it('quando uma agente segura a conversa, "sim" não conta como resposta da ponte e a pergunta não sai', async () => {
    cedeAgente = true;
    const r = await responder(semear(1), ['sim'], depoisDe(TER_10H, 20));
    expect(r.resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
    expect(estadoDe(1)).toMatchObject({ etapa: 'perguntou', motivo: 'resposta_barrada:travas_da_linha' });
    state.clear();
    expect((await tick(TER_10H)).enviados).toBe(0);
    expect(frios).toHaveLength(0);
  });

  it('a Helena antiga (sessão de investidor) segue barrando resposta e pergunta', async () => {
    daHelena = new Set(['34' + '91110001']);
    expect((await responder(semear(1), ['sim'], depoisDe(TER_10H, 20))).resultado).toBe('segue');
    expect(humanos).toHaveLength(0);
  });
});
