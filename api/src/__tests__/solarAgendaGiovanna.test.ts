import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Os dois toques do dia da Giovanna e da Nilce. Os riscos aqui são concretos e
// cada um já custou caro em outro agente desta mesma linha: falar com quem não é
// delas, falar com ficha de eletroposto (o lead #584 respondeu "não solicitei
// nenhum serviço de energia solar"), repetir o toque, mandar duas bolhas numa
// leva de 15 pessoas (foi 37 mensagens numa hora que bloquearam a linha em 04/08),
// furar o teto e, desde 15/09, apresentar a pessoa errada no bom dia.

let fichas: any[] = [];
const enviadas: Array<{ phone: string; bolhas: string[]; maxBolhas?: number }> = [];
const updates: Array<{ id: number; campo: string }> = [];
const liberacoes: Array<{ id: number; campo: string }> = [];
let reservaErro = false;
const carimbos: string[] = [];
let tetoLivre = true;
let falhaEnvio = false;
// O erro que o envio lança. O padrão PROVA que nada saiu (cooldown da linha); o ambíguo (timeout) pode ter entregado.
const ERRO_PROVA = '[zapi:io] em cooldown (instância indisponível há <60s) — pulando envio';
let erroEnvio = ERRO_PROVA;
let diaFechado: string | null = null;

vi.mock('../utils/supabaseGerador', () => ({
  supabaseGerador: {
    from: () => {
      const q: any = {
        _filtros: {} as Record<string, any>,
        _update: null as any,
        _id: null as any,
        _is: null as any,
        _eqs: {} as Record<string, any>,
        // Update com reserva (17/12/2026): `update({campo: agora}).eq('id').is(campo, null).select('id')` só devolve a linha para
        // QUEM reservou primeiro (o banco real faz isso atomicamente); `update({campo: null}).eq('id').eq(campo, valor)` devolve a reserva.
        _exec() {
          const campo = Object.keys(q._update)[0];
          const valor = q._update[campo];
          const alvo = fichas.find(f => f.id === q._id);
          if (!alvo) return { data: [], error: null };
          if (valor === null) {
            if (q._eqs[campo] !== undefined && alvo[campo] !== q._eqs[campo]) return { data: [], error: null };
            alvo[campo] = null;
            liberacoes.push({ id: alvo.id, campo });
            const i = updates.map(u => `${u.id}:${u.campo}`).lastIndexOf(`${alvo.id}:${campo}`);
            if (i >= 0) updates.splice(i, 1);
            return { data: [{ id: alvo.id }], error: null };
          }
          if (reservaErro) return { data: null, error: { message: 'boom' } };
          if (q._is && alvo[q._is] != null) return { data: [], error: null };
          alvo[campo] = valor;
          updates.push({ id: alvo.id, campo });
          return { data: [{ id: alvo.id }], error: null };
        },
        select() { return q._update ? Promise.resolve(q._exec()) : q; },
        then(res: any, rej: any) { return Promise.resolve(q._exec()).then(res, rej); },
        eq(col: string, v: any) {
          if (q._update) { if (col === 'id') q._id = v; else q._eqs[col] = v; return q; }
          q._filtros[col] = v; return q;
        },
        is(col: string, _v: any) { q._is = col; return q; },
        in(col: string, v: any[]) { q._filtros[`in_${col}`] = v; return q; },
        // 23/11/2026: a consulta pede as duas donas e os sócios SÓ com card de origem solar, num `.or()` do PostgREST.
        or(expr: string) { q._filtros.or = expr; return q; },
        gte(col: string, v: any) { q._filtros[`gte_${col}`] = v; return q; },
        order() { return q; },
        update(patch: any) { q._update = patch; return q; },
        limit() {
          const donas: string[] = q._filtros['in_vendedor_nome'] ?? [];
          const status = q._filtros['status'];
          const piso = q._filtros['gte_quando'];
          let aceita = (f: any) => donas.includes(f.vendedor_nome);
          if (q._filtros.or) {
            const m = /^vendedor_nome\.in\.\(([^)]*)\),and\(vendedor_nome\.in\.\(([^)]*)\),created_by\.in\.\(([^)]*)\)\)$/.exec(q._filtros.or)!;
            const [a, b, c] = [m[1].split(','), m[2].split(','), m[3].split(',')];
            aceita = (f: any) => a.includes(f.vendedor_nome) || (b.includes(f.vendedor_nome) && c.includes(f.created_by));
          }
          // COPIAS: cada tick lê o seu retrato; a reserva mexe na linha "do banco" (fichas).
          return Promise.resolve({
            data: fichas.filter(f => aceita(f) && f.status === status && String(f.quando) >= piso).map(f => ({ ...f })),
            error: null,
          });
        },
      };
      return q;
    },
  },
}));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('../services/agents/whatsapp/lineThrottle', () => ({
  dentroDoTetoHorarioLinha: vi.fn(async () => tetoLivre),
}));
// Inbox da linha (MAIN). É daqui que sai "esta pessoa respondeu o bom dia".
let inbox: Array<{ telefone: string; momment: string }> = [];
let inboxQuebrado = false;
vi.mock('../utils/supabase', () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === 'wa_mensagens') {
        const q: any = {
          _piso: '',
          select() { return q; },
          eq() { return q; },
          gte(_c: string, v: any) { q._piso = String(v); return q; },
          limit() {
            if (inboxQuebrado) return Promise.resolve({ data: null, error: { message: 'boom' } });
            return Promise.resolve({ data: inbox.filter(m => m.momment >= q._piso), error: null });
          },
        };
        return q;
      }
      return {
        upsert: async (r: any) => { carimbos.push(String(r.key)); return { error: null }; },
        // respostaEmCurso: o carimbo da resposta da Duda (ag5040_sent:<id>:1)
        select() {
          const q: any = {
            _k: '',
            eq(_c: string, v: any) { q._k = String(v); return q; },
            maybeSingle() { return Promise.resolve({ data: estadoSys.get(q._k) ?? null, error: null }); },
          };
          return q;
        },
      };
    },
  },
}));
// A conversa do contato (respostaEmCurso): o inbox acima nao tem .in/.range, entao o lerConversa e simulado inteiro.
let conversa: { msgs: any[]; completa: boolean } = { msgs: [], completa: true };
let conversaFalha: 'nao' | 'incompleta' | 'lanca' = 'nao';
const conversaLida: string[] = [];
const estadoSys = new Map<string, { value: any; updated_at: string }>();
vi.mock('../services/agentes5040/contexto', () => ({
  lerConversa: vi.fn(async (chave: string) => {
    conversaLida.push(chave);
    if (conversaFalha === 'lanca') throw new Error('boom');
    if (conversaFalha === 'incompleta') return { msgs: [], completa: false };
    return conversa;
  }),
}));
// O módulo importa o id da instância daqui; o resto do solarRespostas não entra no teste.
vi.mock('../services/io/solarRespostas', () => ({ INSTANCE_ID_IO: 'INSTANCIA_IO' }));
vi.mock('../services/agents/zapiClient', () => ({
  sendHuman: vi.fn(async (phone: string, bolhas: string[], _i: string, opts?: any) => {
    if (falhaEnvio) throw new Error(erroEnvio);
    enviadas.push({ phone, bolhas, maxBolhas: opts?.maxBolhas });
  }),
}));
// Dia de agenda fechada dos sócios (a lista real está vazia): o teste liga um dia por vez.
vi.mock('../services/agenda/agendaFechada', async (orig) => ({
  ...(await orig<typeof import('../services/agenda/agendaFechada')>()),
  agendaFechadaNoIso: (iso: unknown) => !!diaFechado && new Date(String(iso)).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) === diaFechado,
}));

import {
  runSolarAgendaGiovannaTick, SOLAR_GIOVANNA_PREFIX,
  DONAS, bolhaBomDia, bolhaCincoMin, BOLHA_CINCO_MIN,
} from '../services/io/solarAgendaGiovanna';
import { primeiroNomeParaCliente } from '../services/agentes5040/nomesParaCliente';

/** ISO real de um horário de Brasília. -03:00 fixo: o Brasil não tem horário de verão. */
const brt = (ymd: string, hhmm: string) => new Date(`${ymd}T${hhmm}:00-03:00`).toISOString();

const ficha = (over: any = {}) => ({
  id: 1,
  cliente_nome: 'Fulano',
  cliente_telefone: '5534998112208',
  vendedor_nome: 'Giovanna',
  quando: brt('2026-09-14', '10:15'),
  status: 'agendado',
  created_by: 'lead-meta',
  bomdia_at: null,
  lembrete_5min_at: null,
  ...over,
});

// Os textos esperados de uma ficha padrão (Fulano, Giovanna, ligação às 10h15), sem a Duda ter falado.
const BOM_DIA_PADRAO = 'Oi, Fulano, como vai?\nSou a Giovanna da energia solar. Hoje às 10h15 vou fazer seu atendimento e trazer a melhor solução.';
// Sem fala da Duda na conversa, o toque de 5 min segue o "oi" de sempre (17/12/2026: só depois da Duda ele vira "X, a Nilce te liga daqui a N minutos").
const CINCO_MIN_PADRAO = BOLHA_CINCO_MIN;

/** Congela o relógio num horário de Brasília. */
const agoraBRT = (hhmm: string) => vi.setSystemTime(new Date(brt('2026-09-14', hhmm)));

beforeEach(() => {
  vi.useFakeTimers();
  fichas = []; enviadas.length = 0; updates.length = 0; liberacoes.length = 0; reservaErro = false; carimbos.length = 0;
  inbox = []; inboxQuebrado = false;
  conversa = { msgs: [], completa: true }; conversaFalha = 'nao'; conversaLida.length = 0; estadoSys.clear();
  tetoLivre = true; falhaEnvio = false; erroEnvio = ERRO_PROVA; diaFechado = null;
  delete process.env.SOLAR_GIOVANNA_OFF;
  // Esta suíte prova o "Oi, como vai?" de 5 min de sempre, que é o que o interruptor `confirma_ligacao` DESLIGADO devolve (17/12/2026).
  // A pergunta "pode confirmar a ligação?" (interruptor ligado, o padrão) tem a suíte própria: solarConfirmaLigacaoTick.test.ts.
  process.env.AGENTES5040_CONFIRMA_LIGACAO = '0';
});
afterEach(() => { vi.useRealTimers(); delete process.env.AGENTES5040_CONFIRMA_LIGACAO; });

describe('bom dia das 7h', () => {
  it('sai pra quem tem ligação hoje, numa bolha só', async () => {
    fichas = [ficha()];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(1);
    expect(enviadas).toHaveLength(1);
    // UMA bolha. Duas × 15 pessoas = 30 mensagens numa hora, que é a rajada de 04/08.
    expect(enviadas[0].bolhas).toEqual([BOM_DIA_PADRAO]);
    expect(enviadas[0].maxBolhas).toBe(1);
    expect(updates).toEqual([{ id: 1, campo: 'bomdia_at' }]);
  });

  it('a copy de quem a Duda nunca falou se apresenta, diz o nome e a hora do card', () => {
    expect(BOM_DIA_PADRAO).toContain('Sou a Giovanna da energia solar');
    expect(BOM_DIA_PADRAO).toContain('Fulano');
    expect(BOM_DIA_PADRAO).toContain('10h15');
  });

  it('carimba o teto da linha (senão gasta o número sem aparecer na conta)', async () => {
    fichas = [ficha()];
    agoraBRT('07:00');
    await runSolarAgendaGiovannaTick();
    expect(carimbos).toEqual([`${SOLAR_GIOVANNA_PREFIX}1:bom_dia`]);
  });

  it('não repete quem já recebeu', async () => {
    fichas = [ficha({ bomdia_at: brt('2026-09-14', '07:02') })];
    agoraBRT('07:30');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(0);
    expect(enviadas).toHaveLength(0);
  });

  it('não sai a menos de 30 min da ligação — aí quem fala é o toque de 5 min', async () => {
    fichas = [ficha({ quando: brt('2026-09-14', '08:15') })];
    agoraBRT('08:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(0);
  });

  it('fora da janela da manhã não sai', async () => {
    fichas = [ficha({ quando: brt('2026-09-14', '16:45') })];
    agoraBRT('11:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(0);
  });

  // 15/09: 32 ligações num dia não cabem entre 7 e 9h a 18 por hora. A janela
  // cresceu em horas, não em ritmo: aumentar o teto é a rajada de 04/08.
  it('ligação da tarde ainda recebe o bom dia às 10h', async () => {
    fichas = [ficha({ quando: brt('2026-09-14', '16:45') })];
    agoraBRT('10:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(1);
  });

  it('o bom dia deixa 4 vagas por hora pro toque de 5 min, que tem hora marcada', async () => {
    const { dentroDoTetoHorarioLinha } = await import('../services/agents/whatsapp/lineThrottle');
    vi.mocked(dentroDoTetoHorarioLinha).mockClear();
    fichas = [
      ficha({ id: 1, cliente_telefone: '5534990000001', quando: brt('2026-09-14', '10:15') }),
      ficha({ id: 2, cliente_telefone: '5534990000002', quando: brt('2026-09-14', '13:15') }),
    ];
    agoraBRT('10:10');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(1);
    expect(r.bom_dia).toBe(1);
    const pisos = vi.mocked(dentroDoTetoHorarioLinha).mock.calls.map(c => c[0]?.pisoHora);
    expect(pisos).toEqual([18, 14]);
  });

  it('drena no máximo 2 por tick — a leva de 15 sai em ~16 min, não de uma vez', async () => {
    fichas = [1, 2, 3, 4, 5].map(id => ficha({ id, cliente_telefone: '5534990000' + String(100 + id), quando: brt('2026-09-14', '10:15') }));   // telefones distintos: 1 bom dia por telefone por dia
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(2);
  });

  it('teto da linha estourado segura e não manda', async () => {
    fichas = [ficha()];
    tetoLivre = false;
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(0);
    expect(r.segurados_pelo_teto).toBe(1);
    expect(enviadas).toHaveLength(0);
  });
});

// Ordem do Thiago (15/09): a Nilce, "a partir de hoje 15/09 pra frente, nas
// mesmas regras da giovanna". O risco novo é o nome: a bolha diz quem vai ligar.
describe('a carteira da Nilce segue as mesmas regras', () => {
  it('as duas donas são exatamente Giovanna e Nilce', () => {
    expect([...DONAS].sort()).toEqual(['Giovanna', 'Nilce']);
  });

  it('cliente da Nilce recebe o bom dia com o nome DELA', async () => {
    fichas = [ficha({ vendedor_nome: 'Nilce' })];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(1);
    expect(enviadas[0].bolhas).toEqual([bolhaBomDia('Nilce', { nome: 'Fulano', quando: brt('2026-09-14', '10:15') })]);
    expect(enviadas[0].bolhas[0]).toContain('Sou a Nilce da energia solar');
    expect(enviadas[0].bolhas[0]).not.toContain('Giovanna');
  });

  it('na mesma rodada, cada cliente ouve o nome de quem vai ligar pra ele', async () => {
    fichas = [
      ficha({ id: 1, vendedor_nome: 'Giovanna', cliente_telefone: '5534990000001', quando: brt('2026-09-14', '08:45') }),
      ficha({ id: 2, vendedor_nome: 'Nilce', cliente_telefone: '5534990000002', quando: brt('2026-09-14', '09:15') }),
    ];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick({ dry: true });
    expect(r.previa!.map(p => [p.id, p.dona, p.bolha])).toEqual([
      [1, 'Giovanna', bolhaBomDia('Giovanna', { nome: 'Fulano', quando: brt('2026-09-14', '08:45') })],
      [2, 'Nilce', bolhaBomDia('Nilce', { nome: 'Fulano', quando: brt('2026-09-14', '09:15') })],
    ]);
  });

  it('cliente da Nilce que respondeu o bom dia também não leva o toque de 5 min', async () => {
    fichas = [ficha({ vendedor_nome: 'Nilce', quando: brt('2026-09-14', '10:15'), bomdia_at: brt('2026-09-14', '07:02') })];
    inbox = [{ telefone: '5534998112208', momment: brt('2026-09-14', '07:20') }];
    agoraBRT('10:10');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.ja_responderam).toBe(1);
    expect(enviadas).toHaveLength(0);
  });

  it('o bom dia da consultora sem nome nem hora segue o de 11/09 (só ganhou o ponto depois do "solar")', () => {
    expect(bolhaBomDia('Giovanna')).toBe(
      'Oi, como vai?\nSou a Giovanna da energia solar. Vou fazer seu atendimento e trazer a melhor solução.');
  });
});

describe('toque de 5 minutos antes', () => {
  it('sai na janela e carimba o lembrete', async () => {
    fichas = [ficha({ quando: brt('2026-09-14', '10:15') })];
    agoraBRT('10:10');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(1);
    expect(enviadas[0].bolhas).toEqual([CINCO_MIN_PADRAO]);
    expect(updates).toEqual([{ id: 1, campo: 'lembrete_5min_at' }]);
  });

  it('não repete quem já recebeu', async () => {
    fichas = [ficha({ quando: brt('2026-09-14', '10:15'), lembrete_5min_at: brt('2026-09-14', '10:10') })];
    agoraBRT('10:11');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(0);
  });

  it('não sai muito antes da hora', async () => {
    fichas = [ficha({ quando: brt('2026-09-14', '10:15') })];
    agoraBRT('09:30');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(0);
  });
});

// Ordem do Thiago (11/09): o toque de 5 min vai APENAS pra quem não respondeu o
// das 7h. Quem respondeu está em conversa e a dona já foi avisada — o "Oi, como
// vai?" ali seria o robô falando por cima de gente, com a mesma frase que a
// pessoa acabou de responder.
describe('quem respondeu o bom dia não leva o toque de 5 min', () => {
  const comBomDia = (over: any = {}) => ficha({
    quando: brt('2026-09-14', '10:15'), bomdia_at: brt('2026-09-14', '07:02'), ...over,
  });

  it('respondeu depois do bom dia: fica de fora', async () => {
    fichas = [comBomDia()];
    inbox = [{ telefone: '5534998112208', momment: brt('2026-09-14', '07:20') }];
    agoraBRT('10:10');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(0);
    expect(r.ja_responderam).toBe(1);
    expect(enviadas).toHaveLength(0);
    // Não carimba: ele simplesmente não recebe este toque, hoje nem depois.
    expect(updates).toHaveLength(0);
  });

  it('ficou calado: recebe normalmente', async () => {
    fichas = [comBomDia()];
    inbox = [];
    agoraBRT('10:10');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(1);
    expect(r.ja_responderam).toBe(0);
    expect(enviadas[0].bolhas).toEqual([CINCO_MIN_PADRAO]);
  });

  it('conversa ANTERIOR ao bom dia não conta como resposta', async () => {
    fichas = [comBomDia()];
    inbox = [{ telefone: '5534998112208', momment: brt('2026-09-13', '15:00') }];
    agoraBRT('10:10');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(1);
  });

  it('casa o telefone pelo fim do número, não byte a byte', async () => {
    fichas = [comBomDia({ cliente_telefone: '(34) 99811-2208' })];
    inbox = [{ telefone: '553499811 2208', momment: brt('2026-09-14', '07:20') }];
    agoraBRT('10:10');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.ja_responderam).toBe(1);
  });

  it('quem nunca recebeu o bom dia continua recebendo o de 5 min', async () => {
    fichas = [ficha({ quando: brt('2026-09-14', '10:15'), bomdia_at: null })];
    agoraBRT('10:10');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(1);
  });

  it('inbox ilegível cala o toque em vez de arriscar falar por cima', async () => {
    fichas = [comBomDia()];
    inboxQuebrado = true;
    agoraBRT('10:10');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(0);
    expect(enviadas).toHaveLength(0);
  });

  it('fora da janela dos 5 min nem encosta no inbox', async () => {
    fichas = [comBomDia()];
    inboxQuebrado = true;   // se lesse, o tick ficaria cego e o bom dia sumiria junto
    agoraBRT('07:30');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(0);   // já tem bomdia_at
    expect(r.erros).toBe(0);
  });
});

describe('de quem este robô NÃO fala', () => {
  it('ficha de eletroposto não recebe copy de energia solar', async () => {
    fichas = [ficha({ created_by: 'lp_eletroposto' }), ficha({ id: 2, vendedor_nome: 'Nilce', created_by: 'lp_eletroposto' })];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.candidatos).toBe(0);
    expect(enviadas).toHaveLength(0);
  });

  it('card MUDO do quiz (saiu sem marcar, 27/10/2026): sem bom dia e sem "oi" de 5 min, mesmo com os carimbos zerados; o card que FALA segue a régua', async () => {
    const mudo = 'LP SOLAR QUIZ · SAIU SEM MARCAR · MUDO · LIGAÇÃO\nOnde: Casa';
    const fala = 'LP SOLAR QUIZ · SAIU SEM MARCAR · Casa · LIGAÇÃO';
    fichas = [ficha({ id: 1, created_by: 'lp_solar', vendedor_nome: 'Nilce', observacao: mudo, quando: brt('2026-09-14', '10:15') })];
    agoraBRT('07:00');
    expect((await runSolarAgendaGiovannaTick()).candidatos).toBe(0);
    agoraBRT('10:10');
    expect((await runSolarAgendaGiovannaTick()).candidatos).toBe(0);
    expect(enviadas).toHaveLength(0);
    expect(updates).toHaveLength(0);
    // O mesmo card com a 1ª linha normal (o cliente voltou e marcou) volta para a régua.
    fichas = [ficha({ id: 1, created_by: 'lp_solar', vendedor_nome: 'Nilce', observacao: fala, quando: brt('2026-09-14', '10:15') })];
    const r = await runSolarAgendaGiovannaTick();
    expect(r.candidatos).toBe(1);
  });

  // 23/11/2026: o Thiago e o Diego recebem lead de solar (divisão por conta de luz) e entram aqui, mas SÓ com card de origem solar.
  // 16/12/2026 (ordem do dono): o Thiago saiu do tick. A 1ª mensagem do lead dele sai do WhatsApp pessoal dele (Thiago IA): sem bom dia nem "oi" de 5 min da linha IO.
  it('lead do Thiago NÃO recebe bom dia nem "oi" de 5 min; a Nilce segue recebendo, e o Diego (card antigo) também', async () => {
    fichas = [
      ficha({ id: 1, vendedor_nome: 'Thiago', created_by: 'lead-meta', cliente_telefone: '5534990000001', quando: brt('2026-09-14', '08:30') }),
      ficha({ id: 2, vendedor_nome: 'Diego', created_by: 'lp_solar', cliente_telefone: '5534990000002', quando: brt('2026-09-14', '09:30') }),
      ficha({ id: 3, vendedor_nome: 'Nilce', created_by: 'lp_solar', cliente_telefone: '5534990000003', quando: brt('2026-09-14', '10:30') }),
    ];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(2);
    expect(enviadas.map(e => e.phone)).not.toContain('5534990000001');
    expect(enviadas.map(e => e.bolhas[0])).toEqual([
      bolhaBomDia('Diego', { nome: 'Fulano', quando: brt('2026-09-14', '09:30') }),
      bolhaBomDia('Nilce', { nome: 'Fulano', quando: brt('2026-09-14', '10:30') }),
    ]);
    expect(enviadas[0].bolhas[0]).toContain('Sou o Diego da energia solar');
    expect(bolhaBomDia('Nilce')).toContain('Sou a Nilce da energia solar');
    expect(bolhaBomDia('Giovanna')).toContain('Sou a Giovanna da energia solar');
    expect(carimbos).toEqual([`${SOLAR_GIOVANNA_PREFIX}2:bom_dia`, `${SOLAR_GIOVANNA_PREFIX}3:bom_dia`]);
  });

  it('o bom dia NÃO sai para card de eletroposto do Thiago, nem para card dele de origem que não é solar (só pelo nome, nunca)', async () => {
    fichas = [
      ficha({ id: 1, vendedor_nome: 'Thiago', created_by: 'lp_eletroposto', cliente_telefone: '5534990000001' }),
      ficha({ id: 2, vendedor_nome: 'Thiago', created_by: 'crm-bulk', cliente_telefone: '5534990000002' }),
      ficha({ id: 3, vendedor_nome: 'Diego', created_by: 'Thiago', cliente_telefone: '5534990000003' }),
      ficha({ id: 4, vendedor_nome: 'Diego', created_by: 'prosp_solar', cliente_telefone: '5534990000004' }),
    ];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.candidatos).toBe(0);
    expect(enviadas).toHaveLength(0);
  });

  it('card de sócio em dia de agenda fechada fica de fora; o da Nilce no mesmo dia segue', async () => {
    diaFechado = '2026-09-14';
    fichas = [
      ficha({ id: 1, vendedor_nome: 'Diego', created_by: 'lead-meta', cliente_telefone: '5534990000001' }),
      ficha({ id: 2, vendedor_nome: 'Nilce', created_by: 'lead-meta', cliente_telefone: '5534990000002' }),
    ];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.candidatos).toBe(1);
    expect(enviadas.map(e => e.phone)).toEqual(['5534990000002']);
  });

  it('no máximo 1 bom dia por telefone por dia: dois cards do mesmo telefone, só um bom dia', async () => {
    fichas = [
      ficha({ id: 1, vendedor_nome: 'Nilce', cliente_telefone: '5534990000001', quando: brt('2026-09-14', '08:30') }),
      ficha({ id: 2, vendedor_nome: 'Thiago', created_by: 'lead-meta', cliente_telefone: '5534990000001', quando: brt('2026-09-14', '09:30') }),
    ];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(1);
    expect(enviadas).toHaveLength(1);
    expect(enviadas[0].bolhas[0]).toContain('Sou a Nilce');
    // Outro tick, o 1º card já carimbado hoje: o 2º card do mesmo telefone continua sem bom dia.
    fichas[0].bomdia_at = brt('2026-09-14', '07:00');
    enviadas.length = 0;
    expect((await runSolarAgendaGiovannaTick()).bom_dia).toBe(0);
    expect(enviadas).toHaveLength(0);
  });

  it('o laço PARA no 1º erro de envio: o que não saiu tenta no próximo tick', async () => {
    fichas = [
      ficha({ id: 1, cliente_telefone: '5534990000001', quando: brt('2026-09-14', '08:30') }),
      ficha({ id: 2, cliente_telefone: '5534990000002', quando: brt('2026-09-14', '09:00') }),
    ];
    agoraBRT('07:00');
    falhaEnvio = true;
    const r = await runSolarAgendaGiovannaTick();
    expect(r.erros).toBe(1);          // só a 1ª tentativa: a 2ª nem foi tentada
    expect(r.bom_dia).toBe(0);
    expect(updates).toHaveLength(0);
    falhaEnvio = false;
    const r2 = await runSolarAgendaGiovannaTick();
    expect(r2.bom_dia).toBe(2);
  });

  it('carteira de quem não é de solar não é assunto deste robô', async () => {
    fichas = [ficha({ vendedor_nome: 'Luma' }), ficha({ id: 2, vendedor_nome: 'Carla' })];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.candidatos).toBe(0);
  });

  it('quem teve desfecho não recebe "vou fazer seu atendimento"', async () => {
    fichas = [ficha({ status: 'nao_atendeu' }), ficha({ id: 2, status: 'sem_interesse' })];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.candidatos).toBe(0);
  });

  it('reunião de outro dia não entra', async () => {
    fichas = [ficha({ quando: brt('2026-09-15', '10:15') })];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.candidatos).toBe(0);
  });

  it('ficha sem telefone não quebra o tick', async () => {
    fichas = [ficha({ cliente_telefone: null })];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(0);
    expect(r.erros).toBe(0);
  });
});

describe('travas', () => {
  it('kill-switch cala os dois toques', async () => {
    fichas = [ficha()];
    process.env.SOLAR_GIOVANNA_OFF = '1';
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.motivo).toBe('desligado');
    expect(enviadas).toHaveLength(0);
  });

  it('dry decide tudo e não toca em ninguém', async () => {
    fichas = [ficha()];
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick({ dry: true });
    expect(r.previa).toHaveLength(1);
    expect(r.previa![0].toque).toBe('bom_dia');
    expect(enviadas).toHaveLength(0);
    expect(updates).toHaveLength(0);
    expect(carimbos).toHaveLength(0);
  });

  it('dry funciona mesmo com o agente desligado — é como se revisa a copy', async () => {
    fichas = [ficha()];
    process.env.SOLAR_GIOVANNA_OFF = '1';
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick({ dry: true });
    expect(r.previa).toHaveLength(1);
  });
});

// 03/11/2026: o bom dia e o "oi" de 5 min ESPERAM 1 tick quando a resposta da Duda ao lead esta saindo (so espera: nada e gravado, nada e descartado).
describe('a resposta da Duda saindo segura o toque por 1 tick (respostaEmCurso)', () => {
  const ha = (seg: number): string => new Date(Date.now() - seg * 1000).toISOString();
  const msg = (id: number, from_me: boolean, momment: string) => ({ id, from_me, texto: 'x', tipo: 'text', momment });
  const reservado = (id: number, seg: number) => estadoSys.set(`ag5040_sent:${id}:1`, { value: { estado: 'reservado', em: ha(seg) }, updated_at: ha(seg) });
  const enviado = (id: number, seg: number) => estadoSys.set(`ag5040_sent:${id}:1`, { value: { estado: 'enviado' }, updated_at: ha(seg) });
  const nada = () => { expect(enviadas).toHaveLength(0); expect(updates).toEqual([]); expect(carimbos).toEqual([]); };

  it('bom dia: carimbo reservado ha 10 s: segurado, sem carimbo, sem bomdia_at, sem toque contado; no tick seguinte (a Duda ja falou) sai', async () => {
    fichas = [ficha()];
    agoraBRT('07:00');
    conversa = { completa: true, msgs: [msg(10, false, ha(60))] };
    reservado(10, 10);
    const r = await runSolarAgendaGiovannaTick();
    expect(r).toMatchObject({ bom_dia: 0, cinco_min: 0, esperando_resposta: 1, segurados_pelo_teto: 0, ja_responderam: 0, erros: 0 });
    nada();
    expect(conversaLida).toHaveLength(1);
    // 07:03: a bolha da Duda ja esta na wa_mensagens ha 2 min 30 s, o carimbo virou `enviado`
    agoraBRT('07:03');
    conversa = { completa: true, msgs: [msg(10, false, ha(240)), msg(11, true, ha(150))] };
    enviado(10, 180);
    const r2 = await runSolarAgendaGiovannaTick();
    expect(r2).toMatchObject({ bom_dia: 1, esperando_resposta: 0 });
    expect(enviadas).toHaveLength(1);
    expect(updates).toEqual([{ id: 1, campo: 'bomdia_at' }]);
  });

  it('bom dia: fala nossa de 60 s atras segura; a de 3 min nao', async () => {
    fichas = [ficha()];
    agoraBRT('07:00');
    conversa = { completa: true, msgs: [msg(11, true, ha(60))] };
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 0, esperando_resposta: 1 });
    nada();
    conversa = { completa: true, msgs: [msg(11, true, ha(180))] };
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 1, esperando_resposta: 0 });
  });

  it('bom dia: `enviado` ha 60 s sem fala nossa depois do lead segura; reservado velho (6 min), `falhou` ou lead de 11 min atras nao seguram', async () => {
    fichas = [ficha()];
    agoraBRT('07:00');
    conversa = { completa: true, msgs: [msg(10, false, ha(90))] };
    enviado(10, 60);
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 0, esperando_resposta: 1 });
    nada();
    reservado(10, 6 * 60);
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 1, esperando_resposta: 0 });
    fichas = [ficha({ bomdia_at: null })]; enviadas.length = 0; updates.length = 0; carimbos.length = 0;
    estadoSys.set('ag5040_sent:10:1', { value: { estado: 'falhou' }, updated_at: ha(60) });
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 1, esperando_resposta: 0 });
    fichas = [ficha({ bomdia_at: null })]; enviadas.length = 0; updates.length = 0; carimbos.length = 0;
    conversa = { completa: true, msgs: [msg(10, false, ha(11 * 60))] };
    reservado(10, 10);
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 1, esperando_resposta: 0 });
  });

  it('bom dia: com minutos 33 (o proximo tick ja nao serve) ou a menos de 4 min das 11h, sai mesmo com a resposta saindo', async () => {
    fichas = [ficha({ quando: brt('2026-09-14', '07:33') })];
    agoraBRT('07:00');
    conversa = { completa: true, msgs: [msg(11, true, ha(60))] };
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 1, esperando_resposta: 0 });
    // minutos 34 ainda espera
    enviadas.length = 0; updates.length = 0; carimbos.length = 0;
    fichas = [ficha({ quando: brt('2026-09-14', '07:34') })];
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 0, esperando_resposta: 1 });
    nada();
    // 10h57 (3 min para as 11h): sai; 10h55 (5 min): espera
    fichas = [ficha({ quando: brt('2026-09-14', '14:00') })];
    agoraBRT('10:57');
    conversa = { completa: true, msgs: [msg(11, true, ha(60))] };
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 1, esperando_resposta: 0 });
    enviadas.length = 0; updates.length = 0; carimbos.length = 0;
    fichas = [ficha({ quando: brt('2026-09-14', '14:00') })];
    agoraBRT('10:55');
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 0, esperando_resposta: 1 });
    nada();
  });

  it('"oi" de 5 min: com minutos 8 segura (sem lembrete_5min_at, sem carimbo, sem bloqueio); com minutos 3 sai', async () => {
    fichas = [ficha({ quando: brt('2026-09-14', '10:15'), bomdia_at: brt('2026-09-14', '07:02') })];
    agoraBRT('10:07');
    conversa = { completa: true, msgs: [msg(11, true, ha(60))] };
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ cinco_min: 0, esperando_resposta: 1, ja_responderam: 0, segurados_pelo_teto: 0 });
    nada();
    agoraBRT('10:12');
    conversa = { completa: true, msgs: [msg(11, true, ha(60))] };
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ cinco_min: 1, esperando_resposta: 0 });
    expect(updates).toEqual([{ id: 1, campo: 'lembrete_5min_at' }]);
  });

  it('"oi" de 5 min: o descarte de quem respondeu o bom dia continua como estava (ja_responderam), sem ler a conversa', async () => {
    fichas = [ficha({ quando: brt('2026-09-14', '10:15'), bomdia_at: brt('2026-09-14', '07:02') })];
    inbox = [{ telefone: '5534998112208', momment: brt('2026-09-14', '07:20') }];
    agoraBRT('10:07');
    conversa = { completa: true, msgs: [msg(11, true, ha(60))] };
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ cinco_min: 0, ja_responderam: 1, esperando_resposta: 0 });
    expect(conversaLida).toEqual([]);
  });

  it('leitura que falha (lanca, incompleta ou telefone sem chave): o toque sai como hoje', async () => {
    fichas = [ficha()];
    agoraBRT('07:00');
    conversa = { completa: true, msgs: [msg(11, true, ha(60))] };
    for (const modo of ['lanca', 'incompleta'] as const) {
      conversaFalha = modo; enviadas.length = 0; updates.length = 0;
      fichas = [ficha({ bomdia_at: null })];
      expect(await runSolarAgendaGiovannaTick(), modo).toMatchObject({ bom_dia: 1, esperando_resposta: 0 });
      expect(conversaLida.length).toBeGreaterThan(0);
    }
    // telefone que a chaveContato recusa: nem le a conversa, o toque sai
    conversaFalha = 'nao'; conversaLida.length = 0; enviadas.length = 0; updates.length = 0;
    fichas = [ficha({ cliente_telefone: '12345', bomdia_at: null })];
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 1, esperando_resposta: 0 });
    expect(conversaLida).toEqual([]);
  });

  it('o dry tambem espera: a previa nao mostra o toque segurado e nada e gravado', async () => {
    fichas = [ficha()];
    agoraBRT('07:00');
    conversa = { completa: true, msgs: [msg(11, true, ha(60))] };
    const r = await runSolarAgendaGiovannaTick({ dry: true });
    expect(r.previa).toEqual([]);
    expect(r.esperando_resposta).toBe(1);
    nada();
    conversa = { completa: true, msgs: [] };
    expect((await runSolarAgendaGiovannaTick({ dry: true })).previa).toHaveLength(1);
  });
});

// 17/12/2026 (caso real do Mauro): a Duda abriu a conversa ("Sou a Duda... Nilce te liga hoje às 14h50") e o bom dia se apresentou de novo
// como "Giovanna da energia solar", com o lembrete só "Oi, como vai?". Parecia telemarketing.
describe('bom dia e lembrete depois da Duda (17/12/2026)', () => {
  const horaDoCard = brt('2026-09-14', '14:50');
  const falaDuda = (momment: string, texto = 'Oi, Mauro! Sou a Duda, da Irmãos na Obra. Já está marcado: Nilce te liga hoje às 14h50.') =>
    ({ id: 50, from_me: true, from_api: true, autor: 'robo', texto, tipo: 'text', momment });
  const mauro = (over: any = {}) => ficha({ cliente_nome: 'mauro', vendedor_nome: 'Nilce', quando: horaDoCard, ...over });
  const limpo = (t: string) => {
    expect(t.length).toBeLessThanOrEqual(160);
    expect(t).not.toMatch(/[—–]/);
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u);
  };

  it('cliente que a Duda já falou: bom dia sem se apresentar, com nome capitalizado, hora e a consultora com artigo', async () => {
    fichas = [mauro()];
    conversa = { completa: true, msgs: [falaDuda(brt('2026-09-13', '16:00'))] };
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.bom_dia).toBe(1);
    expect(enviadas[0].bolhas).toEqual(['Bom dia, Mauro! Hoje às 14h50 a Nilce te liga pra entender sua conta.']);
    expect(enviadas[0].bolhas[0]).not.toMatch(/Sou a|Giovanna|energia solar|\?/);
    limpo(enviadas[0].bolhas[0]);
  });

  it('sócio leva "o": "o Diego te liga"', () => {
    expect(bolhaBomDia('Diego', { nome: 'Mauro', quando: horaDoCard, dudaJaFalou: true })).toBe('Bom dia, Mauro! Hoje às 14h50 o Diego te liga pra entender sua conta.');
    expect(bolhaBomDia('Giovanna', { nome: 'Mauro', quando: brt('2026-09-14', '09:00'), dudaJaFalou: true })).toBe('Bom dia, Mauro! Hoje às 9h a Giovanna te liga pra entender sua conta.');
  });

  it('cliente que a Duda NUNCA falou: o bom dia da consultora, agora com nome e hora', async () => {
    fichas = [mauro()];
    conversa = { completa: true, msgs: [] };
    agoraBRT('07:00');
    await runSolarAgendaGiovannaTick();
    expect(enviadas[0].bolhas).toEqual(['Oi, Mauro, como vai?\nSou a Nilce da energia solar. Hoje às 14h50 vou fazer seu atendimento e trazer a melhor solução.']);
    limpo(enviadas[0].bolhas[0]);
  });

  it('nosso próprio bom dia de outro dia não conta como fala da Duda', async () => {
    fichas = [mauro()];
    conversa = { completa: true, msgs: [falaDuda(brt('2026-09-12', '07:00'), 'Oi, como vai?\nSou a Nilce da energia solar. Vou fazer seu atendimento e trazer a melhor solução.')] };
    agoraBRT('07:00');
    await runSolarAgendaGiovannaTick();
    expect(enviadas[0].bolhas[0]).toContain('Sou a Nilce da energia solar');
  });

  it('conversa que não deu para ler: sai o texto SEM apresentação (nunca contradiz uma fala da Duda que não vimos)', async () => {
    fichas = [mauro()];
    conversaFalha = 'incompleta';
    agoraBRT('07:00');
    await runSolarAgendaGiovannaTick();
    expect(enviadas[0].bolhas).toEqual(['Bom dia, Mauro! Hoje às 14h50 a Nilce te liga pra entender sua conta.']);
  });

  it('nome inválido (vazio, "Cliente", número, emoji, uma letra) vira "Bom dia!" sem nome', async () => {
    for (const nome of [null, '', 'Cliente', '12345', '😀', 'A', '   ']) {
      expect(bolhaBomDia('Nilce', { nome, quando: horaDoCard, dudaJaFalou: true }), String(nome)).toBe('Bom dia! Hoje às 14h50 a Nilce te liga pra entender sua conta.');
      expect(bolhaCincoMin('Nilce', nome, 5), String(nome)).toBe('A Nilce te liga daqui a 5 minutos.');
    }
    expect(primeiroNomeParaCliente('dona maria silva')).toBe('Maria');
    expect(primeiroNomeParaCliente('*JOÃO* Pedro')).toBe('João');
    expect(primeiroNomeParaCliente('Mauro.')).toBe('Mauro');
  });

  it('lembrete: nome, consultora com artigo e o prazo que falta, sem pergunta, travessão nem emoji', async () => {
    fichas = [mauro({ bomdia_at: brt('2026-09-14', '07:02') })];
    conversa = { completa: true, msgs: [falaDuda(brt('2026-09-14', '07:30'))] };
    agoraBRT('14:45');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(1);
    expect(enviadas[0].bolhas).toEqual(['Mauro, a Nilce te liga daqui a 5 minutos.']);
    expect(enviadas[0].bolhas[0]).not.toContain('?');
    limpo(enviadas[0].bolhas[0]);
    expect(bolhaCincoMin('Diego', 'Mauro', 5)).toBe('Mauro, o Diego te liga daqui a 5 minutos.');
  });

  it('lembrete: card de visita ou vídeo segue com o "oi" mesmo depois da Duda (a frase "te liga" seria falsa) [combinação com a pergunta de confirmação, 17/12/2026]', async () => {
    fichas = [mauro({ vendedor_nome: 'Diego', observacao: 'LP SOLAR QUIZ · Casa · VISTORIA PRESENCIAL', created_by: 'lp_solar', bomdia_at: brt('2026-09-14', '07:02') })];
    conversa = { completa: true, msgs: [falaDuda(brt('2026-09-14', '07:30'))] };
    agoraBRT('14:45');
    const r = await runSolarAgendaGiovannaTick();
    expect(r.cinco_min).toBe(1);
    expect(enviadas[0].bolhas).toEqual([BOLHA_CINCO_MIN]);
  });

  it('lembrete: o prazo dito acompanha a janela (10 min, 1 min, na hora) em vez de um "5 minutos" fixo', () => {
    expect(bolhaCincoMin('Nilce', 'Mauro', 9.6)).toBe('Mauro, a Nilce te liga daqui a 10 minutos.');
    expect(bolhaCincoMin('Nilce', 'Mauro', 1)).toBe('Mauro, a Nilce te liga daqui a 1 minuto.');
    expect(bolhaCincoMin('Nilce', 'Mauro', 0)).toBe('Mauro, a Nilce te liga agora.');
    expect(bolhaCincoMin('Nilce', 'Mauro', -1.5)).toBe('Mauro, a Nilce te liga agora.');
  });

  it('CARIMBO: a Duda falou há 1 h (a abertura do quiz): o bom dia NÃO sai, sem carimbar; passadas 3 h ele sai sem apresentação', async () => {
    fichas = [mauro()];
    agoraBRT('07:00');
    conversa = { completa: true, msgs: [falaDuda(new Date(Date.now() - 3_600_000).toISOString())] };
    const r = await runSolarAgendaGiovannaTick();
    expect(r).toMatchObject({ bom_dia: 0, esperando_resposta: 1 });
    expect(enviadas).toHaveLength(0);
    expect(updates).toEqual([]);
    expect(fichas[0].bomdia_at).toBeNull();
    conversa = { completa: true, msgs: [falaDuda(new Date(Date.now() - 4 * 3_600_000).toISOString())] };
    expect((await runSolarAgendaGiovannaTick()).bom_dia).toBe(1);
    expect(enviadas[0].bolhas[0]).toMatch(/^Bom dia, Mauro!/);
  });

  it('CARIMBO: card do quiz com a abertura ainda por sair (boas_vindas_at nulo, nascido há menos de 3 h) espera; com a abertura carimbada, ou card velho, o bom dia sai', async () => {
    agoraBRT('07:00');
    const nasceu = new Date(Date.now() - 10 * 60_000).toISOString();
    fichas = [mauro({ created_by: 'lp_solar', created_at: nasceu, boas_vindas_at: null })];
    expect(await runSolarAgendaGiovannaTick()).toMatchObject({ bom_dia: 0, esperando_resposta: 1 });
    expect(enviadas).toHaveLength(0);
    fichas = [mauro({ created_by: 'lp_solar', created_at: nasceu, boas_vindas_at: nasceu })];
    expect((await runSolarAgendaGiovannaTick()).bom_dia).toBe(1);
    enviadas.length = 0;
    fichas = [mauro({ created_by: 'lp_solar', created_at: new Date(Date.now() - 30 * 3_600_000).toISOString(), boas_vindas_at: null })];
    expect((await runSolarAgendaGiovannaTick()).bom_dia).toBe(1);
  });
});

// 17/12/2026: o mesmo bom dia chegou duas vezes com 5 s de diferença (14/12). A causa achada: o tick roda no /process-messages E no
// /master (cron.ts), os dois leem a fila com `bomdia_at` nulo no minuto :00, e o carimbo só era gravado DEPOIS do envio, sem conferir erro.
// Agora o toque é reservado no card (UPDATE ... WHERE campo IS NULL) ANTES de mandar.
describe('idempotência: o mesmo toque nunca sai duas vezes (17/12/2026)', () => {
  it('duas execuções SEGUIDAS: o bom dia sai uma vez só', async () => {
    fichas = [ficha()];
    agoraBRT('07:00');
    expect((await runSolarAgendaGiovannaTick()).bom_dia).toBe(1);
    expect((await runSolarAgendaGiovannaTick()).bom_dia).toBe(0);
    expect(enviadas).toHaveLength(1);
  });

  it('duas execuções SIMULTÂNEAS (os dois chamadores do cron): o bom dia sai uma vez só', async () => {
    fichas = [ficha()];
    agoraBRT('07:00');
    const [a, b] = await Promise.all([runSolarAgendaGiovannaTick(), runSolarAgendaGiovannaTick()]);
    expect(a.bom_dia + b.bom_dia).toBe(1);
    expect(enviadas).toHaveLength(1);
    expect(carimbos).toEqual([`${SOLAR_GIOVANNA_PREFIX}1:bom_dia`]);
  });

  it('duas execuções SIMULTÂNEAS: o lembrete de 5 min sai uma vez só', async () => {
    fichas = [ficha({ bomdia_at: brt('2026-09-14', '07:02') })];
    agoraBRT('10:10');
    const [a, b] = await Promise.all([runSolarAgendaGiovannaTick(), runSolarAgendaGiovannaTick()]);
    expect(a.cinco_min + b.cinco_min).toBe(1);
    expect(enviadas).toHaveLength(1);
  });

  it('o carimbo vale ANTES do envio: se a reserva falha (banco com erro), nada é enviado', async () => {
    fichas = [ficha()];
    reservaErro = true;
    agoraBRT('07:00');
    const r = await runSolarAgendaGiovannaTick();
    expect(r).toMatchObject({ bom_dia: 0, erros: 1 });
    expect(enviadas).toHaveLength(0);
  });

  it('erro AMBÍGUO (timeout, 5xx): a reserva fica e o tick seguinte NÃO reenvia (a duplicata de 14/12)', async () => {
    fichas = [ficha()];
    falhaEnvio = true;
    erroEnvio = 'timeout of 15000ms exceeded';
    agoraBRT('07:00');
    expect((await runSolarAgendaGiovannaTick()).erros).toBe(1);
    expect(liberacoes).toEqual([]);
    expect(fichas[0].bomdia_at).not.toBeNull();
    falhaEnvio = false;
    expect((await runSolarAgendaGiovannaTick()).bom_dia).toBe(0);
    expect(enviadas).toHaveLength(0);
  });

  it('envio que falha devolve a reserva (o próximo tick tenta de novo e sai uma vez só)', async () => {
    fichas = [ficha()];
    falhaEnvio = true;
    agoraBRT('07:00');
    expect((await runSolarAgendaGiovannaTick()).erros).toBe(1);
    expect(liberacoes).toEqual([{ id: 1, campo: 'bomdia_at' }]);
    expect(fichas[0].bomdia_at).toBeNull();
    falhaEnvio = false;
    expect((await runSolarAgendaGiovannaTick()).bom_dia).toBe(1);
    expect(enviadas).toHaveLength(1);
  });
});
