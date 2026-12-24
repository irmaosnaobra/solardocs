import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// 24/12/2026, decisão do dono (substitui a de 18/12 e a de 16/12): cinco grupos pela conta em reais, com rodízio por déficit e o Diego de volta. 03/12/2026 (substituída): o lead SOLAR é dividido por conta de luz (era só a Nilce desde 24/10/2026). O arquivo guarda o nome antigo
// de propósito (histórico do git), mas trava a divisão: os grupos, o déficit da fatia, o fallback de quem não tem horário, o freio
// SOLAR_DIVISAO_OFF e, do outro lado, que o ELETROPOSTO não andou.
//   · conta abaixo de R$ 400 (ate400): Giovanna 100%, reserva Nilce
//   · conta de R$ 400 a R$ 800 (400_800, e conta sem valor legível): Nilce 80% e Giovanna 20%, sem reserva
//   · conta de R$ 800 a R$ 1.200 (800_1200): Thiago 30%, Nilce 40% e Diego 30%, sem reserva
//   · conta de R$ 1.200 a R$ 2.000, inclusive (1200_2000): Thiago 40%, Nilce 20% e Diego 40%, sem reserva
//   · conta acima de R$ 2.000 (alto): Thiago 50% e Diego 50%, reserva Nilce

let linhasDoBanco: Array<Record<string, unknown>> = [];
let consultas = 0;
const cadeia = (): Record<string, unknown> => {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'in', 'neq', 'gte', 'order']) c[m] = () => c;
  c.range = () => { consultas++; return Promise.resolve({ data: linhasDoBanco, error: null }); };
  return c;
};
vi.mock('../utils/supabase', () => ({ supabase: {} }));
vi.mock('../utils/supabaseGerador', () => ({ supabaseGerador: { from: () => cadeia() } }));
vi.mock('../services/agents/zapiClient', () => ({ sendWhatsApp: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../services/agents/whatsapp/silenciar', () => ({ estaBloqueado: vi.fn().mockResolvedValue(false) }));
vi.mock('../services/agenda/solarOcupacao', () => ({ ocupacoesSolar: vi.fn().mockResolvedValue([]) }));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

import { limparRespostas, decidirEMontar, msDe, horariosDoQuizDe, type Ocupacao } from '../services/io/solarQuiz';
import {
  decidirCaminho, donoDaFaixa, DONAS_LIGACAO, DONOS_DE_SOLAR, reservaDe, donoQueAindaAtendeSolar, grupoDaConta, grupoDaFaixaConta,
  ordenarPorDeficit, candidatosPadrao, GRUPOS_SOLAR, FAIXAS_CONTA, FAIXAS_CONTA_LEGADO, RESERVA_DO_GRUPO,
} from '../services/agenda/solarRota';
import {
  candidatosDoGrupo, candidatosPorFaixa, candidatosPorKwh, candidatosPorReais, contarCards, reaisDaObservacao, grupoDaObservacao,
  grupoPorKwh, grupoPorReais, _limparCacheDivisao, ORIGENS_SOLAR_DIVISAO, SOLAR_DIVISAO_INICIO_2412,
} from '../services/agenda/divisaoSolar';
import { donoDaVolta } from '../services/agenda/reagendaSolarNaoAtendido';
import { SOLAR_ORIGENS } from '../services/io/solarBoasVindas';
import { TEL_AVISO, EQUIPE as EQUIPE_SOLAR } from '../routes/ioSolar';

const AGORA = msDe('2026-10-26', '07:00');   // segunda-feira
// Nota 100 (pesos de 23/11/2026): prazo 35, decisor 20, pagamento 20, imóvel 15, orçamento 10 (já tem outro orçamento = 'nao').
const NOTA_100 = { urgencia: 'ja', decisor: 'eu', pagamento: 'vista', imovel: 'proprio', concorrente: 'nao', tipo: 'casa' };

/** Um card solar de `vendedor` na faixa de conta pedida (a observação do quiz: "Conta de luz: ..."). */
const card = (vendedor: string, contaTxt: string, extra: Record<string, unknown> = {}) =>
  ({ vendedor_nome: vendedor, observacao: `LP SOLAR QUIZ · Casa · LIGAÇÃO\nConta de luz: ${contaTxt} (~1.000 kWh/mês)`, status: 'agendado', ...extra });
const muitos = (vendedor: string, contaTxt: string, n: number) => Array.from({ length: n }, () => card(vendedor, contaTxt));
/** Card de qualquer grupo semeado DEPOIS do início da contagem (SOLAR_DIVISAO_INICIO_2412 + 1 h). */
const DEPOIS_DO_ALTO = new Date(Date.parse(SOLAR_DIVISAO_INICIO_2412) + 3_600_000).toISOString();
const DEPOIS = { created_at: DEPOIS_DO_ALTO };
const MEIO_TXT = 'R$ 800 a R$ 1.200';
const ALTA_TXT = 'R$ 1.200 a R$ 2.000';
const gerar = (vendedor: string, contaTxt: string, n: number) => Array.from({ length: n }, () => card(vendedor, contaTxt, DEPOIS));
const ALTO_TXT = 'R$ 2.000 a R$ 5.000';
const muitosAlto = (vendedor: string, n: number) => Array.from({ length: n }, () => card(vendedor, ALTO_TXT, { created_at: DEPOIS_DO_ALTO }));

beforeEach(() => { _limparCacheDivisao(); linhasDoBanco = []; consultas = 0; delete process.env.SOLAR_DIVISAO_OFF; });
afterEach(() => { delete process.env.SOLAR_DIVISAO_OFF; });

describe('os grupos pela conta em reais', () => {
  it('a tabela de 24/12/2026: Giovanna 100 / Nilce 80 e Giovanna 20 / Thiago 30, Nilce 40 e Diego 30 / Thiago 40, Nilce 20 e Diego 40 / Thiago 50 e Diego 50; reserva só no ate400 e no alto', () => {
    expect(GRUPOS_SOLAR.ate400).toEqual({ Giovanna: 100 });
    expect(GRUPOS_SOLAR['400_800']).toEqual({ Nilce: 80, Giovanna: 20 });
    expect(GRUPOS_SOLAR['800_1200']).toEqual({ Thiago: 30, Nilce: 40, Diego: 30 });
    expect(GRUPOS_SOLAR['1200_2000']).toEqual({ Thiago: 40, Nilce: 20, Diego: 40 });
    expect(GRUPOS_SOLAR.alto).toEqual({ Thiago: 50, Diego: 50 });
    expect(Object.keys(GRUPOS_SOLAR)).toEqual(['ate400', '400_800', '800_1200', '1200_2000', 'alto']);
    for (const g of Object.keys(GRUPOS_SOLAR) as Array<keyof typeof GRUPOS_SOLAR>) expect(Object.values(GRUPOS_SOLAR[g]).reduce((x, y) => x + y, 0), g).toBe(100);
    expect(RESERVA_DO_GRUPO).toEqual({ ate400: 'Nilce', '400_800': null, '800_1200': null, '1200_2000': null, alto: 'Nilce' });
    expect([...DONOS_DE_SOLAR].sort()).toEqual(['Diego', 'Giovanna', 'Nilce', 'Thiago']);
    // O Diego está só nos três grupos de cima; nenhum outro grupo o tem.
    for (const g of Object.keys(GRUPOS_SOLAR) as Array<keyof typeof GRUPOS_SOLAR>) {
      const tem = Object.keys(GRUPOS_SOLAR[g]).includes('Diego');
      expect(tem, g).toBe(['800_1200', '1200_2000', 'alto'].includes(g));
    }
    expect(candidatosPadrao('alto')).toEqual(['Thiago', 'Diego', 'Nilce']);
    expect(candidatosPadrao('800_1200')).toEqual(['Thiago', 'Nilce', 'Diego']);
    expect(candidatosPadrao('1200_2000')).toEqual(['Thiago', 'Nilce', 'Diego']);
    expect(candidatosPadrao('400_800')).toEqual(['Nilce', 'Giovanna']);
  });

  it('abaixo de R$ 400: ate400; até R$ 800: 400_800; até R$ 1.200: 800_1200; até R$ 2.000 inclusive: 1200_2000; acima de R$ 2.000: alto; sem valor legível, o 400_800', () => {
    expect(grupoDaConta(399.99)).toBe('ate400');
    expect(grupoDaConta(400)).toBe('400_800');
    expect(grupoDaConta(799)).toBe('400_800');
    expect(grupoDaConta(799.99)).toBe('400_800');
    expect(grupoDaConta(800)).toBe('800_1200');
    expect(grupoDaConta(1000)).toBe('800_1200');
    expect(grupoDaConta(1199.99)).toBe('800_1200');
    expect(grupoDaConta(1200)).toBe('1200_2000');      // R$ 1.200 exatos: a partir dele, inclusive
    expect(grupoDaConta(1999.99)).toBe('1200_2000');
    expect(grupoDaConta(2000)).toBe('1200_2000');      // R$ 2.000 exatos ainda é do 1200_2000
    expect(grupoDaConta(2000.01)).toBe('alto');
    expect(grupoDaConta(2001)).toBe('alto');
    expect(grupoDaConta(5000)).toBe('alto');
    expect(grupoDaConta(null)).toBe('400_800');
    expect(grupoDaConta(0)).toBe('400_800');
    expect(grupoDaConta(NaN)).toBe('400_800');
    expect(grupoDaConta(-5)).toBe('400_800');
  });

  it('as 5 faixas do quiz e da bio (03/12/2026)', () => {
    expect(grupoDaFaixaConta('ate400')).toBe('ate400');
    expect(grupoDaFaixaConta('400_800')).toBe('400_800');
    expect(grupoDaFaixaConta('800_1200')).toBe('800_1200');
    expect(grupoDaFaixaConta('1200_2000')).toBe('1200_2000');
    expect(grupoDaFaixaConta('2000_mais')).toBe('alto');
    expect(grupoDaFaixaConta('1200_mais')).toBe('1200_2000');   // legada (página guardada, sessão em andamento)
    expect(FAIXAS_CONTA).toHaveLength(5);
  });

  it('as faixas legadas caem pelo valor típico', () => {
    const esperado: Record<string, string> = { '1200_mais': '1200_2000', ate300: 'ate400', '300_600': '400_800', '600_1050': '800_1200', '1050_2000': '1200_2000', '2000_5000': 'alto', '5000_mais': 'alto' };
    for (const f of FAIXAS_CONTA_LEGADO) expect(grupoDaFaixaConta(f.v), f.v).toBe(esperado[f.v]);
    expect(grupoDaFaixaConta('lixo')).toBe('400_800');
  });

  it('Meta (kWh) e ManyChat (reais) convertem pela tarifa; sem consumo legível, o grupo 400_800', () => {
    expect(grupoPorKwh('700 a 900')).toBe('800_1200');    // meio 800 kWh = R$ 840
    expect(grupoPorKwh('380')).toBe('ate400');            // 380 kWh = R$ 399
    expect(grupoPorKwh('381')).toBe('400_800');           // 381 kWh = R$ 400,05: o corte de R$ 400
    expect(grupoPorKwh('761')).toBe('400_800');
    expect(grupoPorKwh('762')).toBe('800_1200');
    expect(grupoPorKwh('1142')).toBe('800_1200');         // 1.142 kWh = R$ 1.199,10
    expect(grupoPorKwh('1143')).toBe('1200_2000');        // 1.143 kWh = R$ 1.200,15: o corte de R$ 1.200
    expect(grupoPorKwh('1904')).toBe('1200_2000');        // KWH_CORTE_ALTO
    expect(grupoPorKwh('1905')).toBe('alto');
    expect(grupoPorKwh('+ 1200')).toBe('1200_2000');
    expect(grupoPorKwh('1.000 a 1.400')).toBe('1200_2000');   // 1.200 kWh = R$ 1.260
    expect(grupoPorKwh('2.000 a 2.400')).toBe('alto');
    expect(grupoPorKwh('300 a 500')).toBe('400_800');     // 400 kWh = R$ 420
    expect(grupoPorKwh('até 700')).toBe('ate400');        // 350 kWh = R$ 367
    expect(grupoPorKwh('')).toBe('400_800');
    expect(grupoPorKwh('não sei')).toBe('400_800');
    expect(grupoPorReais('R$ 399')).toBe('ate400');
    expect(grupoPorReais('R$ 400')).toBe('400_800');
    expect(grupoPorReais('R$ 799')).toBe('400_800');
    expect(grupoPorReais('R$ 800 a R$ 1.500')).toBe('800_1200');   // o valor típico é o meio da faixa: R$ 1.150
    expect(grupoPorReais('R$ 800')).toBe('800_1200');     // exatamente R$ 800 passa para o 800_1200 (centavos arredondados)
    expect(grupoPorReais('R$ 1.200')).toBe('1200_2000');  // exatamente R$ 1.200 passa para o 1200_2000
    expect(grupoPorReais('R$ 2.000')).toBe('1200_2000');  // R$ 2.000 exatos ainda é do 1200_2000
    expect(grupoPorReais('R$ 1.500 a R$ 2.500')).toBe('1200_2000');
    expect(grupoPorReais('R$ 2.001')).toBe('alto');
    expect(grupoPorReais('Acima de R$ 2.000')).toBe('alto');
    expect(grupoPorReais('R$ 2.000 a R$ 5.000')).toBe('alto');
    expect(grupoPorReais('R$ 300 a R$ 500')).toBe('400_800');
    expect(grupoPorReais('R$ 100 a R$ 300')).toBe('ate400');
    expect(grupoPorReais('')).toBe('400_800');
  });

  it('a observação do card: "Conta de luz:" (reais) e "Consumo:" (kWh ou reais)', () => {
    expect(reaisDaObservacao('x\nConta de luz: R$ 400 a R$ 800 (~571 kWh/mês)')).toBe(600);
    expect(reaisDaObservacao('x\nConta de luz: Acima de R$ 1.200 (~1.144 kWh/mês)')).toBe(1201);
    expect(reaisDaObservacao('x\nConsumo: 700 a 900')).toBe(840);
    expect(reaisDaObservacao('x\nConsumo: R$ 800 a R$ 1.500')).toBe(1150);
    expect(reaisDaObservacao('sem conta')).toBeNull();
    expect(grupoDaObservacao('sem conta')).toBe('400_800');
    expect(grupoDaObservacao('x\nConta de luz: R$ 2.000 a R$ 5.000')).toBe('alto');
    expect(grupoDaObservacao('x\nConta de luz: Acima de R$ 1.200')).toBe('1200_2000');
    // Os rótulos novos (quiz e bio, 03/12/2026), do jeito que entram na observação do card.
    expect(reaisDaObservacao('x\nConta de luz: Acima de R$ 2.000 (~1.906 kWh/mês)')).toBe(2001);
    expect(grupoDaObservacao('x\nConta de luz: Acima de R$ 2.000 (~1.906 kWh/mês)')).toBe('alto');
    expect(grupoDaObservacao('x\nConta de luz: R$ 1.200 a R$ 2.000 (~1.524 kWh/mês)')).toBe('1200_2000');
    expect(grupoDaObservacao('x\nConta de luz: R$ 800 a R$ 1.200 (~952 kWh/mês)')).toBe('800_1200');
    expect(grupoDaObservacao('x\nConta de luz: Acima de R$ 2.000')).toBe('alto');
  });
});

describe('a escolha por déficit', () => {
  it('sem nenhum card, vale a ordem da tabela de cada grupo', () => {
    expect(ordenarPorDeficit('ate400', {})).toEqual(['Giovanna']);
    expect(ordenarPorDeficit('400_800', {})).toEqual(['Nilce', 'Giovanna']);
    expect(ordenarPorDeficit('800_1200', {})).toEqual(['Thiago', 'Nilce', 'Diego']);
    expect(ordenarPorDeficit('1200_2000', {})).toEqual(['Thiago', 'Nilce', 'Diego']);
    expect(ordenarPorDeficit('alto', {})).toEqual(['Thiago', 'Diego']);
  });

  it('o ate400 não tem rodízio (nenhuma contagem tira a Giovanna da frente); nos outros o déficit manda', () => {
    expect(ordenarPorDeficit('ate400', { Giovanna: 9, Nilce: 0 })).toEqual(['Giovanna']);
    expect(ordenarPorDeficit('400_800', { Nilce: 9, Giovanna: 0 })).toEqual(['Giovanna', 'Nilce']);   // Nilce 9 de 9: a Giovanna está abaixo dos 20%
    expect(ordenarPorDeficit('400_800', { Nilce: 8, Giovanna: 2 })).toEqual(['Nilce', 'Giovanna']);   // na fatia: o desempate é a ordem da tabela
    expect(ordenarPorDeficit('800_1200', { Thiago: 9, Nilce: 0, Diego: 0 })).toEqual(['Nilce', 'Diego', 'Thiago']);   // Nilce 40% e Diego 30% estão abaixo; Nilce tem o maior déficit
    expect(ordenarPorDeficit('800_1200', { Thiago: 3, Nilce: 4, Diego: 3 })).toEqual(['Thiago', 'Nilce', 'Diego']);   // exatamente na fatia: a ordem da tabela
    expect(ordenarPorDeficit('1200_2000', { Thiago: 9, Nilce: 0, Diego: 0 })).toEqual(['Diego', 'Nilce', 'Thiago']);  // Diego 40% de 9 = 3,6; Nilce 20% = 1,8
    expect(ordenarPorDeficit('alto', { Thiago: 9, Diego: 5 })).toEqual(['Diego', 'Thiago']);
    expect(ordenarPorDeficit('alto', { Thiago: 5, Diego: 5 })).toEqual(['Thiago', 'Diego']);   // empate: a ordem da tabela
  });

  it('girando um a um, cada grupo respeita a tabela: 100% para a Giovanna no ate400 e a fatia de cada um nos outros (100 leads)', () => {
    for (const g of ['ate400', '400_800', '800_1200', '1200_2000', 'alto'] as const) {
      const c: Record<string, number> = {};
      const vistos = new Set<string>();
      for (let i = 0; i < 100; i++) { const p = ordenarPorDeficit(g, c)[0]; c[p] = (c[p] ?? 0) + 1; vistos.add(p); }
      expect([...vistos].sort(), g).toEqual(Object.keys(GRUPOS_SOLAR[g]).sort());
      const fatia = GRUPOS_SOLAR[g] as Record<string, number>;
      for (const n of Object.keys(fatia)) expect(c[n], `${g} ${n}`).toBe(fatia[n]);   // 100 leads: a fatia em pontos percentuais é o número de leads
    }
  });

  it('em sequência de 10 leads (por déficit), 30/40/30, 40/20/40 e 50/50 saem exatos', () => {
    const rodar = (g: keyof typeof GRUPOS_SOLAR, n: number) => {
      const c: Record<string, number> = {};
      for (let i = 0; i < n; i++) { const p = ordenarPorDeficit(g, c)[0]; c[p] = (c[p] ?? 0) + 1; }
      return c;
    };
    expect(rodar('800_1200', 10)).toEqual({ Thiago: 3, Nilce: 4, Diego: 3 });
    expect(rodar('1200_2000', 10)).toEqual({ Thiago: 4, Nilce: 2, Diego: 4 });
    expect(rodar('alto', 10)).toEqual({ Thiago: 5, Diego: 5 });
    expect(rodar('400_800', 10)).toEqual({ Nilce: 8, Giovanna: 2 });
  });

  it('contarCards: separa por grupo; fora da conta ficam cancelado, SAIU SEM MARCAR, dono fora da tabela do grupo e dono fora dos quatro', () => {
    const c = contarCards([
      card('Giovanna', 'Menos de R$ 400'), card('Nilce', 'Menos de R$ 400'), card('Diego', 'Menos de R$ 400'),   // só a Giovanna está na tabela do ate400
      card('Nilce', 'R$ 400 a R$ 800'), card('Giovanna', 'R$ 400 a R$ 800'), card('Thiago', 'R$ 400 a R$ 800'),   // Nilce e Giovanna (desde 24/12); o Thiago não
      card('Thiago', MEIO_TXT), card('Nilce', MEIO_TXT), card('Diego', MEIO_TXT), card('Giovanna', MEIO_TXT),   // a Giovanna não está no 800_1200
      card('Thiago', ALTA_TXT), card('Nilce', ALTA_TXT), card('Diego', ALTA_TXT),
      card('Thiago', 'R$ 2.000 a R$ 5.000'), card('Diego', 'R$ 2.000 a R$ 5.000'), card('Nilce', 'R$ 2.000 a R$ 5.000'),   // a Nilce é só reserva do alto: não entra na contagem
      card('Thiago', MEIO_TXT, { status: 'cancelado' }),
      { vendedor_nome: 'Thiago', observacao: 'LP SOLAR QUIZ · SAIU SEM MARCAR · Casa · LIGAÇÃO\nConta de luz: R$ 800 a R$ 1.200', status: 'agendado' },
      card('Luma', 'R$ 400 a R$ 800'),
    ]);
    expect(c.ate400).toEqual({ Giovanna: 1 });
    expect(c['400_800']).toEqual({ Nilce: 1, Giovanna: 1 });
    expect(c['800_1200']).toEqual({ Thiago: 1, Nilce: 1, Diego: 1 });
    expect(c['1200_2000']).toEqual({ Thiago: 1, Nilce: 1, Diego: 1 });
    expect(c.alto).toEqual({ Thiago: 1, Diego: 1 });
  });

  it('TODOS os grupos só contam card criado depois de SOLAR_DIVISAO_INICIO_2412 (24/12/2026); card sem data conta', () => {
    const ini = Date.parse(SOLAR_DIVISAO_INICIO_2412);
    expect(SOLAR_DIVISAO_INICIO_2412).toBe('2026-12-24T17:00:00Z');
    const antes = new Date(ini - 60_000).toISOString();
    const todos: Array<[string, string, string]> = [   // [dono, conta, grupo]
      ['Giovanna', 'Menos de R$ 400', 'ate400'], ['Nilce', 'R$ 400 a R$ 800', '400_800'], ['Thiago', MEIO_TXT, '800_1200'],
      ['Diego', ALTA_TXT, '1200_2000'], ['Thiago', ALTO_TXT, 'alto'],
    ];
    for (const [dono, conta, grupo] of todos) {
      expect(contarCards([card(dono, conta, { created_at: antes })])[grupo as keyof ReturnType<typeof contarCards>], `antes ${grupo}`).toEqual({});   // o passado de Nilce e Thiago não entra no déficit novo
      expect(contarCards([card(dono, conta, DEPOIS)])[grupo as keyof ReturnType<typeof contarCards>], `depois ${grupo}`).toEqual({ [dono]: 1 });
      expect(contarCards([card(dono, conta)])[grupo as keyof ReturnType<typeof contarCards>], `sem data ${grupo}`).toEqual({ [dono]: 1 });
    }
    // O que a Nilce e o Thiago receberam na regra de 18/12 (antes do início) não conta: o Diego, que chega agora, não vira "devedor" de cards que não existiam para ele.
    const velhos = [...Array.from({ length: 9 }, () => card('Thiago', ALTA_TXT, { created_at: antes })), ...Array.from({ length: 3 }, () => card('Nilce', ALTA_TXT, { created_at: antes }))];
    expect(contarCards(velhos)['1200_2000']).toEqual({});
  });

  it('as origens da contagem são as mesmas de SOLAR_ORIGENS', () => {
    expect([...ORIGENS_SOLAR_DIVISAO].sort()).toEqual([...SOLAR_ORIGENS].sort());
  });
});

describe('a escolha no banco (cache, reserva, freio)', () => {
  it('cada faixa devolve a lista na ordem da tabela, com a reserva no fim só no ate400 e no alto', async () => {
    expect(await candidatosPorFaixa('ate400')).toEqual(['Giovanna', 'Nilce']);
    expect(await candidatosPorFaixa('400_800')).toEqual(['Nilce', 'Giovanna']);
    for (const f of ['800_1200', '1200_2000', '1200_mais']) expect(await candidatosPorFaixa(f), f).toEqual(['Thiago', 'Nilce', 'Diego']);
    for (const f of ['2000_mais', '2000_5000']) expect(await candidatosPorFaixa(f), f).toEqual(['Thiago', 'Diego', 'Nilce']);
  });

  it('a contagem muda a ordem pelo déficit de cada grupo (cards depois do início); card do Diego conta nos grupos dele e nunca no ate400 nem no 400_800', async () => {
    linhasDoBanco = [...gerar('Diego', ALTO_TXT, 3), ...gerar('Thiago', ALTO_TXT, 9), ...gerar('Nilce', 'R$ 400 a R$ 800', 9), ...gerar('Giovanna', 'Menos de R$ 400', 9)];
    expect(await candidatosPorFaixa('ate400')).toEqual(['Giovanna', 'Nilce']);
    expect(await candidatosPorFaixa('ate400')).not.toContain('Diego');
    expect(await candidatosPorFaixa('400_800')).not.toContain('Diego');
    expect((await candidatosPorFaixa('800_1200'))[0]).toBe('Thiago');   // o 800_1200 não tem card: a ordem da tabela
    expect((await candidatosPorFaixa('2000_mais'))[0]).toBe('Diego');   // o alto tem 9 do Thiago e 3 do Diego: o Diego está abaixo dos 50%
    expect((await candidatosPorFaixa('400_800'))[0]).toBe('Giovanna');  // 9 da Nilce e nenhum da Giovanna: ela está abaixo dos 20%
  });

  it('card ANTIGO (antes do início de 24/12) de Nilce e Thiago não conta no déficit novo, mesmo com a contagem do banco cheia dele', async () => {
    const antes = new Date(Date.parse(SOLAR_DIVISAO_INICIO_2412) - 3_600_000).toISOString();
    linhasDoBanco = [
      ...Array.from({ length: 20 }, () => card('Thiago', ALTA_TXT, { created_at: antes })), ...Array.from({ length: 20 }, () => card('Nilce', MEIO_TXT, { created_at: antes })),
      ...Array.from({ length: 20 }, () => card('Nilce', 'R$ 400 a R$ 800', { created_at: antes })),
    ];
    expect(await candidatosPorFaixa('1200_2000')).toEqual(['Thiago', 'Nilce', 'Diego']);   // zero cards contados: a ordem da tabela, o Diego não está "devendo"
    expect(await candidatosPorFaixa('800_1200')).toEqual(['Thiago', 'Nilce', 'Diego']);
    expect(await candidatosPorFaixa('400_800')).toEqual(['Nilce', 'Giovanna']);
  });

  it('Meta (kWh) e ManyChat (reais) usam a mesma tabela, pelo grupo da conta', async () => {
    expect(await candidatosPorKwh('2.000 a 2.400')).toEqual(['Thiago', 'Diego', 'Nilce']);
    expect(await candidatosPorReais('R$ 3.000')).toEqual(['Thiago', 'Diego', 'Nilce']);
    expect(await candidatosPorKwh('1.000 a 1.400')).toEqual(['Thiago', 'Nilce', 'Diego']);   // 1.200 kWh = R$ 1.260
    expect(await candidatosPorKwh('700 a 900')).toEqual(['Thiago', 'Nilce', 'Diego']);          // R$ 840
    expect(await candidatosPorKwh('500 a 700')).toEqual(['Nilce', 'Giovanna']);        // R$ 630
    expect(await candidatosPorKwh('200 a 300')).toEqual(['Giovanna', 'Nilce']);        // R$ 262
    expect(await candidatosPorKwh('')).toEqual(['Nilce', 'Giovanna']);                 // sem valor: o grupo 400_800
    expect(await candidatosPorReais('R$ 200')).toEqual(['Giovanna', 'Nilce']);
    expect(await candidatosPorReais('R$ 600')).toEqual(['Nilce', 'Giovanna']);
    expect(await candidatosPorReais('')).toEqual(['Nilce', 'Giovanna']);
  });

  it('a contagem fica em cache por 60 s: um lead atrás do outro lê o banco uma vez só', async () => {
    linhasDoBanco = muitos('Nilce', 'R$ 400 a R$ 800', 1);
    await candidatosDoGrupo('400_800', { agoraMs: 1_000_000 });
    await candidatosDoGrupo('alto', { agoraMs: 1_030_000 });
    expect(consultas).toBe(1);
    await candidatosDoGrupo('400_800', { agoraMs: 1_061_000 });
    expect(consultas).toBe(2);
  });

  it('com `reservar`, a Giovanna segue na frente no ate400 e a reserva (quando há) fica sempre no fim; nos outros a ordem gira pelo déficit', async () => {
    for (let i = 0; i < 4; i++) expect(await candidatosDoGrupo('ate400', { reservar: true })).toEqual(['Giovanna', 'Nilce']);
    const fatias: Record<string, Record<string, number>> = {
      '400_800': { Nilce: 8, Giovanna: 2 }, '800_1200': { Thiago: 3, Nilce: 4, Diego: 3 }, '1200_2000': { Thiago: 4, Nilce: 2, Diego: 4 }, alto: { Thiago: 5, Diego: 5 },
    };
    for (const g of ['400_800', '800_1200', '1200_2000', 'alto'] as const) {
      _limparCacheDivisao();
      const donos: string[] = [];
      const membros = Object.keys(GRUPOS_SOLAR[g]).sort();
      for (let i = 0; i < 10; i++) {
        const l = await candidatosDoGrupo(g, { reservar: true });
        expect(l.slice(0, membros.length).sort(), g).toEqual(membros);   // os membros vêm primeiro
        if (g === 'alto') expect(l[l.length - 1], g).toBe('Nilce');       // a reserva do alto no fim
        else expect(l, g).toHaveLength(membros.length);                   // sem reserva
        donos.push(l[0]);
      }
      for (const [nome, n] of Object.entries(fatias[g])) expect(donos.filter(d => d === nome), `${g} ${nome}`).toHaveLength(n);
    }
  });

  it('banco fora do ar: a ordem da tabela, sem lançar', async () => {
    const { supabaseGerador } = await import('../utils/supabaseGerador');
    const original = (supabaseGerador as { from: unknown }).from;
    (supabaseGerador as { from: unknown }).from = () => { throw new Error('banco fora'); };
    try {
      expect(await candidatosDoGrupo('alto')).toEqual(['Thiago', 'Diego', 'Nilce']);
      expect(await candidatosDoGrupo('800_1200')).toEqual(['Thiago', 'Nilce', 'Diego']);
      expect(await candidatosDoGrupo('1200_2000')).toEqual(['Thiago', 'Nilce', 'Diego']);
      expect(await candidatosDoGrupo('400_800')).toEqual(['Nilce', 'Giovanna']);
      expect(await candidatosDoGrupo('ate400')).toEqual(['Giovanna', 'Nilce']);
    }
    finally { (supabaseGerador as { from: unknown }).from = original; }
  });

  it('o freio SOLAR_DIVISAO_OFF=1 volta a ser só a Nilce, sem tocar no banco', async () => {
    process.env.SOLAR_DIVISAO_OFF = '1';
    linhasDoBanco = gerar('Nilce', 'R$ 800 a R$ 1.200', 9);
    expect(await candidatosPorFaixa('800_1200')).toEqual(['Nilce']);
    expect(await candidatosPorFaixa('ate400')).toEqual(['Nilce']);
    expect(await candidatosPorFaixa('2000_5000')).toEqual(['Nilce']);
    expect(await candidatosPorKwh('2.000 a 2.400')).toEqual(['Nilce']);
    expect(consultas).toBe(0);
    expect(candidatosPadrao('alto')).toEqual(['Nilce']);
    expect(donoDaFaixa(2000)).toBe('Nilce');
    expect(donoQueAindaAtendeSolar('Giovanna')).toBeNull();
    const r = limparRespostas({ conta: '800_1200', cidade: 'Uberlândia', ...NOTA_100 });
    expect(decidirCaminho(r, null, null, ['Thiago']).candidatos).toEqual(['Nilce']);
    expect(decidirEMontar(r, null, [], AGORA, null, { grade: 'quiz' }).dono).toBe('Nilce');
    expect(decidirEMontar(r, 'Thiago', [], AGORA, null, { grade: 'quiz' }).dono).toBe('Nilce');   // com o freio, cliente de sócio vira da Nilce
  });
});

describe('lead novo de solar: ligação, com o dono da divisão', () => {
  // As faixas do quiz: a lista é a da tabela (membros na ordem, reserva no fim).
  const casos = [
    { rotulo: 'conta menor que R$ 400', conta: 'ate400', lista: ['Giovanna', 'Nilce'] },
    { rotulo: 'conta de R$ 400 a R$ 800', conta: '400_800', lista: ['Nilce', 'Giovanna'] },
    { rotulo: 'conta de R$ 800 a R$ 1.200', conta: '800_1200', lista: ['Thiago', 'Nilce', 'Diego'] },
    { rotulo: 'conta de R$ 1.200 a R$ 2.000', conta: '1200_2000', lista: ['Thiago', 'Nilce', 'Diego'] },
    { rotulo: 'conta acima de R$ 2.000', conta: '2000_mais', lista: ['Thiago', 'Diego', 'Nilce'] },
    { rotulo: 'conta acima de R$ 1.200 (faixa antiga)', conta: '1200_mais', lista: ['Thiago', 'Nilce', 'Diego'] },
    { rotulo: 'conta de R$ 2.000 a R$ 5.000', conta: '2000_5000', lista: ['Thiago', 'Diego', 'Nilce'] },
  ];

  for (const c of casos) {
    it(`${c.rotulo}, nota 100, em Uberlândia: ligação, candidatos ${c.lista.join(', ')}`, () => {
      const r = limparRespostas({ conta: c.conta, cidade: 'Uberlândia', ...NOTA_100 });
      const dec = decidirCaminho(r);
      expect(dec.pontos).toBe(100);
      expect(dec).toMatchObject({ caminho: 'ligacao', candidatos: c.lista });
      expect(dec.treino).toBeFalsy();
      expect(reservaDe(dec)).toBeNull();
    });
  }

  it('a conta grande dentro do raio guarda a visita só como informação, sem campo novo', () => {
    const grande = decidirCaminho(limparRespostas({ conta: '1200_mais', cidade: 'Uberlândia', ...NOTA_100 }));
    expect(grande.qualifica).toBe('vistoria');
    expect(decidirCaminho(limparRespostas({ conta: 'ate400', cidade: 'Uberlândia', ...NOTA_100 })).qualifica).toBeNull();
  });

  it('curioso continua curioso, sem agenda', () => {
    const r = limparRespostas({ conta: '1200_mais', cidade: 'Uberlândia', urgencia: 'pesquisando', decisor: 'outro', pagamento: 'naosei', imovel: 'alugado', tipo: 'casa' });
    expect(decidirCaminho(r)).toMatchObject({ caminho: 'curioso', candidatos: [] });
  });

  it('o cliente que já tem dono fica com ele, os quatro valem (a Giovanna volta a ser dona de solar)', () => {
    const r = limparRespostas({ conta: 'ate400', cidade: 'Uberlândia', ...NOTA_100 });
    expect(decidirCaminho(r, 'Giovanna')).toMatchObject({ caminho: 'ligacao', candidatos: ['Giovanna'] });
    expect(decidirCaminho(r, 'Nilce')).toMatchObject({ caminho: 'ligacao', candidatos: ['Nilce'] });
    expect(donoQueAindaAtendeSolar('Giovanna')).toBe('Giovanna');
    expect(donoQueAindaAtendeSolar('')).toBeNull();
    expect([...DONAS_LIGACAO]).toEqual(['Nilce', 'Giovanna']);
  });
});

describe('a vitrine do quiz, por pessoa', () => {
  const r800 = limparRespostas({ conta: '800_1200', cidade: 'Uberlândia', ...NOTA_100 });
  const rAlto = limparRespostas({ conta: '2000_5000', cidade: 'Uberlândia', ...NOTA_100 });
  const r600 = limparRespostas({ conta: '400_800', cidade: 'Uberlândia', ...NOTA_100 });
  const cheia = (dono: string): Ocupacao => ({ dono, ini: AGORA - 3_600_000, fim: AGORA + 20 * 86_400_000 });

  it('a vitrine mostra os horários do 1º candidato da lista, sem misturar donos', () => {
    const v = decidirEMontar(rAlto, null, [], AGORA, null, { grade: 'quiz', candidatos: ['Thiago', 'Nilce'] });
    expect(v.dono).toBe('Thiago');
    expect(v.semHorario).toBe(false);
    for (const d of v.dias) for (const h of d.horas) expect(h.dono).toBe('Thiago');
    expect(v.dec.candidatos[0]).toBe('Thiago');
  });

  it('o Thiago sem horário nos 14 dias cai no próximo da lista: o Diego no alto, a Nilce se os dois sócios estão cheios', () => {
    const v = decidirEMontar(rAlto, null, [cheia('Thiago')], AGORA, null, { grade: 'quiz', candidatos: ['Thiago', 'Diego', 'Nilce'] });
    expect(v.dono).toBe('Diego');
    expect(v.semHorario).toBe(false);
    for (const d of v.dias) for (const h of d.horas) expect(h.dono).toBe('Diego');
    const v2 = decidirEMontar(rAlto, null, [cheia('Thiago'), cheia('Diego')], AGORA, null, { grade: 'quiz', candidatos: ['Thiago', 'Diego', 'Nilce'] });
    expect(v2.dono).toBe('Nilce');
    expect(v2.semHorario).toBe(false);
    const v800 = decidirEMontar(r800, null, [cheia('Thiago')], AGORA, null, { grade: 'quiz', candidatos: ['Thiago', 'Nilce', 'Diego'] });
    expect(v800.dono).toBe('Nilce');
  });

  it('a Giovanna sem horário cai na Nilce, e a Nilce sem horário cai na Giovanna', () => {
    const r300 = limparRespostas({ conta: 'ate400', cidade: 'Uberlândia', ...NOTA_100 });
    expect(decidirEMontar(r300, null, [cheia('Giovanna')], AGORA, null, { grade: 'quiz', candidatos: ['Giovanna', 'Nilce'] }).dono).toBe('Nilce');
    expect(decidirEMontar(r600, null, [cheia('Nilce')], AGORA, null, { grade: 'quiz', candidatos: ['Nilce', 'Giovanna'] }).dono).toBe('Giovanna');
  });

  it('ninguém com horário: sem vitrine, e o dono é o 1º da lista', () => {
    const v = decidirEMontar(r600, null, [cheia('Nilce'), cheia('Giovanna')], AGORA, null, { grade: 'quiz', candidatos: ['Giovanna', 'Nilce'] });
    expect(v).toMatchObject({ semHorario: true, dias: [], dono: 'Giovanna' });
  });

  it('800_1200 com o Thiago e a Nilce cheios: o Diego atende; com os três cheios, sem vitrine e dono Thiago (o 1º da lista)', () => {
    const lista = ['Thiago', 'Nilce', 'Diego'];
    expect(decidirEMontar(r800, null, [cheia('Thiago'), cheia('Nilce')], AGORA, null, { grade: 'quiz', candidatos: lista })).toMatchObject({ semHorario: false, dono: 'Diego' });
    expect(decidirEMontar(r800, null, [cheia('Thiago'), cheia('Nilce'), cheia('Diego')], AGORA, null, { grade: 'quiz', candidatos: lista })).toMatchObject({ semHorario: true, dono: 'Thiago' });
  });

  it('400_800 com as duas cheias: sem vitrine, dono Nilce', () => {
    const v = decidirEMontar(r600, null, [cheia('Nilce'), cheia('Giovanna')], AGORA, null, { grade: 'quiz', candidatos: ['Nilce', 'Giovanna'] });
    expect(v).toMatchObject({ semHorario: true, dono: 'Nilce' });
  });

  it('cada pessoa tem a sua grade: Nilce a do quiz, Giovanna a de cliente novo, sócios as meias-horas encaixadas', () => {
    const seg = '2026-10-26';
    expect(horariosDoQuizDe('Nilce', seg)[0]).toBe('07:00');
    expect(horariosDoQuizDe('Giovanna', seg)[0]).toBe('08:00');
    expect(horariosDoQuizDe('Giovanna', seg)[horariosDoQuizDe('Giovanna', seg).length - 1]).toBe('16:30');
    expect(horariosDoQuizDe('Thiago', seg)).toContain('13:30');
    expect(horariosDoQuizDe('Thiago', seg)).not.toContain('10:00');
    expect(horariosDoQuizDe('Diego', seg)).toEqual(horariosDoQuizDe('Thiago', seg));
    expect(horariosDoQuizDe('Giovanna', '2026-10-31')).toEqual([]);   // sábado: só a Nilce
    expect(horariosDoQuizDe('Nilce', '2026-10-31').length).toBeGreaterThan(0);
    expect(horariosDoQuizDe('Luma', seg)).toEqual([]);
  });

  it('a ocupação real do sócio (o eletroposto também) tira o horário dele', () => {
    const ep: Ocupacao = { dono: 'Thiago', ini: msDe('2026-10-26', '08:00'), fim: msDe('2026-10-26', '08:30') };
    const v = decidirEMontar(rAlto, null, [ep], AGORA, null, { grade: 'quiz', candidatos: ['Thiago'] });
    expect(v.dias[0].horas.map(h => h.h)).not.toContain('08:00');
    expect(v.dias[0].horas.map(h => h.h)).toContain('08:30');
  });

  it('cliente que já tem dono tem só o dono na vitrine (o dono vence a lista)', () => {
    const v = decidirEMontar(r600, 'Giovanna', [], AGORA, null, { grade: 'quiz', candidatos: ['Nilce', 'Giovanna'] });
    expect(v.dono).toBe('Giovanna');
    expect(v.dec.candidatos).toEqual(['Giovanna']);
  });
});

describe('o aviso da ficha do quiz chega em quem atende (TEL_AVISO)', () => {
  it('os quatro têm telefone no mapa, o que já existe no código', () => {
    for (const k of ['nilce', 'giovanna', 'thiago', 'diego']) expect(TEL_AVISO[k], k).toBeTruthy();
    expect(EQUIPE_SOLAR.nilce).toBe(TEL_AVISO.nilce);
  });
});

describe('o NÃO ATENDEU mantém o mesmo dono', () => {
  it('sem nenhuma env, a Giovanna segue com a Giovanna e todos ficam onde estão', () => {
    delete process.env.SOLAR_NAO_ATENDEU_TROCA_ON;
    for (const d of ['Nilce', 'Giovanna', 'Thiago', 'Diego']) expect(donoDaVolta(d, 'nao_atendeu')).toBe(d);
  });
  it('com o freio SOLAR_DIVISAO_OFF=1, o card da Giovanna volta para a Nilce (a regra de 24/10)', () => {
    process.env.SOLAR_DIVISAO_OFF = '1';
    expect(donoDaVolta('Giovanna', 'nao_atendeu')).toBe('Nilce');
    expect(donoDaVolta('Thiago', 'nao_atendeu')).toBe('Thiago');
  });
});

describe('o eletroposto continua com o roteamento de antes', () => {
  const SRC = join(__dirname, '..');
  const lerImports = (arq: string) => readFileSync(arq, 'utf8').split(/\r?\n/).filter(l => /^\s*(import|export)\b.*\bfrom\b/.test(l) || /require\(/.test(l));
  const arquivosEletroposto = (): string[] => ['services/io', 'services/agenda', 'routes'].flatMap(pasta =>
    readdirSync(join(SRC, pasta)).filter(f => /^eletroposto.*\.ts$/i.test(f) || /^ioEletroposto.*\.ts$/.test(f) || /^geradorEletroposto.*\.ts$/.test(f))
      .map(f => join(SRC, pasta, f)));

  it('nenhum arquivo de eletroposto lê o roteamento do solar que mudou', () => {
    const arquivos = arquivosEletroposto();
    expect(arquivos.length).toBeGreaterThan(10);
    const proibido = /['"][^'"]*\/(solarRota|leadSolarFicha|reagendaSolarNaoAtendido|divisaoSolar|filaContaBaixa)['"]/;
    for (const arq of arquivos) {
      for (const linha of lerImports(arq)) expect(linha, arq).not.toMatch(proibido);
    }
  });

  it('o EQUIPE do eletroposto segue sendo só Thiago e Diego', async () => {
    const { EQUIPE } = await import('../routes/ioEletroposto');
    expect(Object.keys(EQUIPE).sort()).toEqual(['diego', 'thiago']);
  });

  it('o card de eletroposto continua valendo 30 min (15 na faixa de remarcação), como antes', async () => {
    const { blocoDaFicha } = await import('../services/io/solarQuiz');
    const dur = (a: Record<string, unknown>) => { const b = blocoDaFicha(a as never)!; return (b.fim - b.ini) / 60000; };
    expect(dur({ quando: '2026-10-26T14:00:00-03:00', created_by: 'lp_eletroposto', vendedor_nome: 'Diego' })).toBe(30);
    expect(dur({ quando: '2026-10-26T14:15:00-03:00', created_by: 'lp_eletroposto', vendedor_nome: 'Diego' })).toBe(15);
  });

  it('a tabela de destino da recepção segue Thiago e Diego (e solar sem card cai na Nilce, 1 destino)', () => {
    const src = readFileSync(join(SRC, 'services', 'io', 'recepcaoIo.ts'), 'utf8');
    expect(src).toMatch(/eletroposto:\s*\['thiago', 'diego'\]/);
    expect(src).toMatch(/solar:\s*\['nilce'\]/);
    expect(src).toMatch(/solardoc:\s*\['thiago'\]/);
  });

  it('a tabela de destino da sentinela (desde 08/11/2026): Giovanna e Diego no eletroposto, Giovanna no resto; solar com card vai ao dono do card', () => {
    const src = readFileSync(join(SRC, 'services', 'io', 'sentinelaVacuo.ts'), 'utf8');
    expect(src).toMatch(/eletroposto:\s*\['giovanna', 'diego'\]/);
    expect(src).toMatch(/solar:\s*\['nilce'\]/);
    expect(src).toMatch(/solardoc:\s*\['giovanna'\]/);
    expect(src).toMatch(/\[card\.dono, \.\.\.nivel\.sobe\]/);
  });
});
