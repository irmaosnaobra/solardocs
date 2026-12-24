import { describe, it, expect } from 'vitest';
import {
  acharCidadeRaio, caminhoPelasRespostas, decidirCaminho, kwhDaFaixa, rotuloDaFaixa, FAIXAS_CONTA, FAIXAS_CONTA_LEGADO, KWH_VISITA,
  CIDADES_RAIO, kmDaBase, RAIO_VISITA_KM, blocoDoCompromisso, chegadaDeRota, pontuar, PESOS, reservaDe, PONTOS_CURIOSO,
  horariosDoCaminho, ocupacaoDaFichaSolar, caminhoDaFicha, socioMaisPerto, MARCA_QUIZ, ehFaixaPiso, grupoDaFaixaConta, KWH_CORTE_ALTO,
  GRUPOS_SOLAR, RESERVA_DO_GRUPO, INICIO_DO_GRUPO, SOLAR_DIVISAO_INICIO_2412, ordenarPorDeficit, candidatosPadrao, membrosDoGrupo, DONA_SOLAR,
  grupoDaConta, GRUPO_SEM_CONTA, CORTE_1200_REAIS,
} from '../services/agenda/solarRota';

const H = 60 * 60 * 1000;

describe('faixas da conta (23/11/2026)', () => {
  it('são 5 (03/12/2026: a de cima é "Acima de R$ 2.000"), nesta ordem, com rótulo e valor típico', () => {
    expect(FAIXAS_CONTA.map(f => [f.v, f.l, f.reais])).toEqual([
      ['ate400', 'Menos de R$ 400', 200],
      ['400_800', 'R$ 400 a R$ 800', 600],
      ['800_1200', 'R$ 800 a R$ 1.200', 1000],
      ['1200_2000', 'R$ 1.200 a R$ 2.000', 1600],
      ['2000_mais', 'Acima de R$ 2.000', 2001],
    ]);
  });
  it('1200_mais (a de cima de 23/11 a 03/12) virou legada e segue lendo: rótulo, kWh e valor típico', () => {
    expect(FAIXAS_CONTA_LEGADO.find(f => f.v === '1200_mais')).toEqual({ v: '1200_mais', l: 'Acima de R$ 1.200', reais: 1201 });
    expect(rotuloDaFaixa('1200_mais')).toBe('Acima de R$ 1.200');
  });
  it('rótulo e kWh das faixas novas (2001 / 1,05 = 1.905,7: acima do corte do alto em kWh)', () => {
    expect(rotuloDaFaixa('1200_2000')).toBe('R$ 1.200 a R$ 2.000');
    expect(rotuloDaFaixa('2000_mais')).toBe('Acima de R$ 2.000');
    expect(kwhDaFaixa('1200_2000')).toBe(1524);
    expect(kwhDaFaixa('2000_mais')).toBe(1906);
    expect(kwhDaFaixa('2000_mais')!).toBeGreaterThan(KWH_CORTE_ALTO);
  });
  it('ehFaixaPiso: só as abertas em cima (2000_mais e as legadas 1200_mais e 5000_mais)', () => {
    for (const v of ['2000_mais', '1200_mais', '5000_mais']) expect(ehFaixaPiso(v), v).toBe(true);
    for (const v of ['ate400', '400_800', '800_1200', '1200_2000', 'ate300', '300_600', '600_1050', '1050_2000', '2000_5000', 'xx', null]) expect(ehFaixaPiso(v), String(v)).toBe(false);
  });
  it('o grupo de cada faixa nova e da legada 1200_mais', () => {
    expect(grupoDaFaixaConta('ate400')).toBe('ate400');
    expect(grupoDaFaixaConta('400_800')).toBe('400_800');
    expect(grupoDaFaixaConta('800_1200')).toBe('800_1200');
    expect(grupoDaFaixaConta('1200_2000')).toBe('1200_2000');
    expect(grupoDaFaixaConta('2000_mais')).toBe('alto');
    expect(grupoDaFaixaConta('1200_mais')).toBe('1200_2000');
  });
  it('o dono pelas respostas: 1200_2000 e 1200_mais = Thiago 40, Nilce 20 e Diego 40; 2000_mais = Thiago 50 e Diego 50, reserva Nilce (24/12/2026)', () => {
    expect(caminhoPelasRespostas({ conta: '1200_2000', cidade: 'Uberlândia', ...QUENTE })).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Nilce', 'Diego'] });
    expect(caminhoPelasRespostas({ conta: '1200_mais', cidade: 'Uberlândia', ...QUENTE })).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Nilce', 'Diego'] });
    expect(caminhoPelasRespostas({ conta: '2000_mais', cidade: 'Uberlândia', ...QUENTE })).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Diego', 'Nilce'] });
  });
  it('lê pelo meio a R$ 1,05', () => {
    expect(kwhDaFaixa('ate400')).toBe(190);
    expect(kwhDaFaixa('400_800')).toBe(571);
    expect(kwhDaFaixa('800_1200')).toBe(952);
    expect(kwhDaFaixa('1200_mais')).toBe(1144);
    expect(kwhDaFaixa('xx')).toBeNull();
  });
  it('a faixa 800_1200 atravessa R$ 1.050 (o corte de 1.000 kWh) e isso é aceito: a visita é só informação', () => {
    expect(KWH_VISITA).toBe(1000);
    expect(kwhDaFaixa('800_1200')!).toBeLessThan(KWH_VISITA);
    expect(kwhDaFaixa('1200_mais')!).toBeGreaterThan(KWH_VISITA);
  });
  it('as 6 chaves antigas seguem lendo, com o mesmo rótulo e o mesmo kWh de antes (o rascunho gravado as guarda)', () => {
    expect(FAIXAS_CONTA_LEGADO.map(f => f.v)).toEqual(['1200_mais', 'ate300', '300_600', '600_1050', '1050_2000', '2000_5000', '5000_mais']);
    expect(rotuloDaFaixa('600_1050')).toBe('R$ 600 a R$ 1.050');
    expect(rotuloDaFaixa('ate300')).toBe('Até R$ 300');
    expect(rotuloDaFaixa('5000_mais')).toBe('Mais de R$ 5.000');
    expect(rotuloDaFaixa('800_1200')).toBe('R$ 800 a R$ 1.200');
    expect(rotuloDaFaixa('xx')).toBeNull();
    expect(kwhDaFaixa('300_600')).toBe(429);
    expect(kwhDaFaixa('600_1050')).toBe(786);
    expect(kwhDaFaixa('1050_2000')).toBe(1452);
  });
});

describe('cidades do raio', () => {
  it('são 44, todas até 150 km da base mais perto', () => {
    expect(CIDADES_RAIO).toHaveLength(44);
    for (const c of CIDADES_RAIO) expect(kmDaBase(c)).toBeLessThanOrEqual(RAIO_VISITA_KM);
  });
  it('acha com acento, sem acento, com UF e pelo apelido', () => {
    expect(acharCidadeRaio('Uberlândia')?.nome).toBe('Uberlândia');
    expect(acharCidadeRaio('uberlandia mg')?.nome).toBe('Uberlândia');
    expect(acharCidadeRaio('Uberlândia - MG')?.nome).toBe('Uberlândia');
    expect(acharCidadeRaio('Catalão-GO')?.nome).toBe('Catalão');
    expect(acharCidadeRaio('Udi')?.nome).toBe('Uberlândia');
    expect(acharCidadeRaio('Patos de Minas')).toBeNull();
    expect(acharCidadeRaio('')).toBeNull();
  });
  it('quem chega mais rápido vai', () => {
    expect(socioMaisPerto(acharCidadeRaio('Catalão')!)).toBe('Thiago');
    expect(socioMaisPerto(acharCidadeRaio('Uberaba')!)).toBe('Diego');
    expect(socioMaisPerto(acharCidadeRaio('Ituiutaba')!)).toBe('Diego');
  });
});

// Respostas de quem está fechando: para já, decide sozinho, à vista, imóvel próprio, comparando (100).
const QUENTE = { urgencia: 'ja', decisor: 'eu', pagamento: 'vista', imovel: 'proprio', concorrente: 'sim' };
// Quem está no meio: 3 meses, decide junto, financia, próprio, primeiro orçamento (18+14+20+15+10 = 77).
const MORNO = { urgencia: '3meses', decisor: 'junto', pagamento: 'financiamento', imovel: 'proprio', concorrente: 'nao' };
// Curioso: pesquisando, outra pessoa decide, não sabe pagar, alugado (0+0+20+0+10 = 30, o pior caso).
const FRIO = { urgencia: 'pesquisando', decisor: 'outro', pagamento: 'naosei', imovel: 'alugado', concorrente: 'nao' };

describe('a pontuação (0 a 100)', () => {
  it('quem está fechando faz 100; o morno 77; o pior caso 30', () => {
    expect(pontuar(QUENTE).pontos).toBe(100);
    expect(pontuar(MORNO).pontos).toBe(77);
    expect(pontuar(FRIO).pontos).toBe(30);
  });
  it('"nos próximos 3 meses" com o resto no máximo não passa de 90', () => {
    expect(pontuar({ ...QUENTE, urgencia: '3meses' }).pontos).toBe(83);
  });
  it('pagamento e concorrente não separam lead (23/11/2026): qualquer resposta vale o mesmo', () => {
    for (const pagamento of ['vista', 'financiamento', 'cartao', 'naosei']) {
      for (const concorrente of ['sim', 'nao']) expect(pontuar({ ...QUENTE, pagamento, concorrente }).pontos).toBe(100);
    }
    expect(PESOS.pagamento).toEqual({ vista: 20, financiamento: 20, cartao: 20, naosei: 20 });
    expect(PESOS.concorrente).toEqual({ sim: 10, nao: 10 });
  });
  it('resposta que falta vale zero', () => {
    expect(pontuar({}).pontos).toBe(0);
  });
});

describe('o caminho (regras de 08/10)', () => {
  it('abaixo de 40 pontos é curioso, sem agenda, de qualquer tamanho', () => {
    expect(PONTOS_CURIOSO).toBe(40);
    const d = caminhoPelasRespostas({ conta: '1200_mais', cidade: 'Uberlândia', ...FRIO });
    expect(d.caminho).toBe('curioso');
    expect(d.candidatos).toEqual([]);
  });
  // 03/12/2026: o lead solar é dividido por conta de luz. Sem a lista por déficit (função pura), vale a ordem da tabela do grupo:
  // 16/12/2026: abaixo de R$ 400 = Giovanna, Nilce; de R$ 400 a R$ 800 = Nilce, Giovanna; de R$ 800 para cima = Thiago, Nilce.
  // A visita fica só como informação.
  it('acima de 1.000 kWh, acima de 90 pontos e até 150 km de Uberlândia: ligação do grupo 1200_2000, Thiago 40, Nilce 20 e Diego 40 (a visita fica só como informação)', () => {
    expect(caminhoPelasRespostas({ conta: '1200_mais', cidade: 'Uberlândia', ...QUENTE })).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Nilce', 'Diego'] });
    expect(caminhoPelasRespostas({ conta: '1200_mais', cidade: 'Catalão', ...QUENTE })).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Nilce', 'Diego'] });
    expect(decidirCaminho({ conta: '1200_mais', cidade: 'Catalão', ...QUENTE })).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Nilce', 'Diego'], qualifica: 'vistoria' });
  });
  it('acima de 1.000 kWh sem os 90 pontos: ligação do grupo 1200_2000, sem informação de visita', () => {
    expect(decidirCaminho({ conta: '1200_mais', cidade: 'Uberlândia', ...MORNO })).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Nilce', 'Diego'], qualifica: null });
  });
  it('acima de 1.000 kWh e 90 pontos, mas longe de Uberlândia: grupo 1200_2000, sem informação de visita (Caldas Novas fica a 173 km)', () => {
    expect(decidirCaminho({ conta: '1200_mais', cidade: 'Caldas Novas', ...QUENTE })).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Nilce', 'Diego'], qualifica: null });
    expect(decidirCaminho({ conta: '1200_mais', cidade: 'Patos de Minas', ...QUENTE })).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Nilce', 'Diego'], qualifica: null });
  });
  it('acima de R$ 2.000: Thiago 50% e Diego 50%, reserva Nilce', () => {
    const d = caminhoPelasRespostas({ conta: '2000_5000', cidade: 'Uberlândia', ...QUENTE });
    expect(d).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Diego', 'Nilce'] });
    expect(d.motivo).toContain('acima de R$ 2.000');
  });
  it('a faixa da conta decide o grupo: abaixo de R$ 400 Giovanna; de R$ 400 a R$ 800 Nilce; de R$ 800 para cima Thiago, Nilce e Diego; sem sorteio de treino', () => {
    expect(caminhoPelasRespostas({ conta: '800_1200', cidade: 'Uberaba', ...MORNO }).motivo).toContain('de R$ 800 a R$ 1.200');
    expect(caminhoPelasRespostas({ conta: '400_800', cidade: 'Uberlândia', ...QUENTE })).toMatchObject({ caminho: 'ligacao', candidatos: ['Nilce', 'Giovanna'] });
    expect(caminhoPelasRespostas({ conta: '800_1200', cidade: 'Uberaba', ...MORNO })).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Nilce', 'Diego'] });
    expect(caminhoPelasRespostas({ conta: 'ate400', cidade: 'Uberlândia', ...QUENTE })).toMatchObject({ caminho: 'ligacao', candidatos: ['Giovanna', 'Nilce'] });
    for (let i = 0; i < 40; i++) {
      const d = caminhoPelasRespostas({ conta: '400_800', cidade: 'Uberlândia', ...QUENTE }, `3499000${String(1000 + i)}`);
      expect(d.candidatos).toEqual(['Nilce', 'Giovanna']);
      expect(d.treino).toBeFalsy();
    }
  });
  it('com a lista por déficit na mão, a decisão usa a ordem dela', () => {
    expect(caminhoPelasRespostas({ conta: '400_800', cidade: 'Uberlândia', ...QUENTE }, null, ['Giovanna', 'Nilce'])).toMatchObject({ candidatos: ['Giovanna', 'Nilce'] });
    expect(decidirCaminho({ conta: '800_1200', cidade: 'Uberlândia', ...QUENTE }, null, null, ['Thiago', 'Nilce'])).toMatchObject({ candidatos: ['Thiago', 'Nilce'] });
  });
});

describe('quem atende quando o telefone já tem dono', () => {
  it('cliente da Nilce fica com ela e a ficha diz o que ele qualificaria', () => {
    const d = decidirCaminho({ conta: '1200_mais', cidade: 'Catalão', ...QUENTE }, 'Nilce');
    expect(d).toMatchObject({ caminho: 'ligacao', candidatos: ['Nilce'], qualifica: 'vistoria' });
  });
  it('cliente do Thiago que qualifica visita: o Thiago atende e marca com o Diego (dono anterior vence, não mudou)', () => {
    const d = decidirCaminho({ conta: '1200_mais', cidade: 'Catalão', ...QUENTE }, 'Thiago');
    expect(d).toMatchObject({ caminho: 'video', candidatos: ['Thiago'], qualifica: 'vistoria' });
  });
  it('curioso continua curioso mesmo com dono', () => {
    expect(decidirCaminho({ conta: '1200_mais', cidade: 'Catalão', ...FRIO }, 'Diego').caminho).toBe('curioso');
  });
  it('cliente da Giovanna fica com a Giovanna (23/11/2026: ela volta a atender solar)', () => {
    expect(decidirCaminho({ conta: 'ate400', cidade: 'Uberlândia', ...QUENTE }, 'Giovanna'))
      .toMatchObject({ caminho: 'ligacao', candidatos: ['Giovanna'], qualifica: null });
  });
  it('sem horário a visita desce para o Thiago e o Thiago para a Nilce (cliente que já é do Diego)', () => {
    const v = decidirCaminho({ conta: '1200_mais', cidade: 'Catalão', ...QUENTE }, 'Diego');
    const r1 = reservaDe(v)!;
    expect(r1).toMatchObject({ caminho: 'video', candidatos: ['Thiago'], qualifica: 'vistoria' });
    expect(reservaDe(r1)).toMatchObject({ caminho: 'ligacao', candidatos: ['Nilce'], qualifica: 'vistoria' });
    expect(reservaDe(reservaDe(r1)!)).toBeNull();
  });
});

describe('tempo de agenda', () => {
  it('visita em Catalão ocupa a manhã do Thiago, da saída à volta', () => {
    const cat = acharCidadeRaio('Catalão')!;
    expect(chegadaDeRota(cat, 'Thiago')).toBe('09:00');   // sai 08:00, 58 min de estrada
    const t = new Date('2026-10-13T09:00:00-03:00').getTime();
    const b = blocoDoCompromisso('vistoria', t, 'Thiago', cat);
    expect((t - b.ini) / 60000).toBe(58);
    expect((b.fim - t) / 60000).toBe(60 + 58);
  });
  it('estrada acima de 1h40 sai às 07:30', () => {
    expect(chegadaDeRota(acharCidadeRaio('Ituiutaba')!, 'Diego')).toBe('09:30');   // 07:30 + 112 min
  });
  it('visita na base usa a grade dos sócios; fora, uma chegada por manhã de terça a sexta', () => {
    const udi = acharCidadeRaio('Uberlândia')!, cat = acharCidadeRaio('Catalão')!;
    expect(horariosDoCaminho('vistoria', '2026-10-13', 'Diego', udi)).toContain('08:00');
    expect(horariosDoCaminho('vistoria', '2026-10-13', 'Thiago', cat)).toEqual(['09:00']);   // terça
    expect(horariosDoCaminho('vistoria', '2026-10-12', 'Thiago', cat)).toEqual([]);          // segunda
    expect(horariosDoCaminho('ligacao', '2026-10-12', 'Nilce', null)).toHaveLength(18);   // 08:00 a 16:30 (09/10)
    expect(horariosDoCaminho('vistoria', '2026-10-13', 'Nilce', udi)).toEqual([]);
  });
});

describe('ocupação de ficha que já existe', () => {
  const q = '2026-10-13T09:00:00-03:00';
  it('ficha do quiz lê o caminho da primeira linha', () => {
    expect(caminhoDaFicha(`${MARCA_QUIZ} · Casa · VISTORIA PRESENCIAL\nConta`)).toBe('vistoria');
    expect(caminhoDaFicha(`${MARCA_QUIZ} · Empresa · VIDEOCHAMADA`)).toBe('video');
    expect(caminhoDaFicha(`${MARCA_QUIZ} · Empresa · ATENDIMENTO ONLINE`)).toBe('video');
    expect(caminhoDaFicha(`${MARCA_QUIZ} · Casa · LIGAÇÃO`)).toBe('ligacao');
    expect(caminhoDaFicha('LP SOLAR — Residência')).toBeNull();
  });
  it('vistoria do quiz em Catalão bloqueia da saída à volta', () => {
    const o = ocupacaoDaFichaSolar({ quando: q, vendedor_nome: 'Thiago', created_by: 'lp_solar', cidade: 'Catalão-GO', observacao: `${MARCA_QUIZ} · Empresa · VISTORIA PRESENCIAL` })!;
    expect((o.fim - o.ini) / 60000).toBe(58 + 60 + 58);
  });
  it('ficha antiga da LP vale 1h no sócio e 15 min no resto, como antes', () => {
    const t = new Date(q).getTime();
    expect(ocupacaoDaFichaSolar({ quando: q, vendedor_nome: 'Diego', created_by: 'lp_solar', observacao: 'LP SOLAR — Residência' })).toEqual({ ini: t, fim: t + H });
    expect(ocupacaoDaFichaSolar({ quando: q, vendedor_nome: 'Nilce', created_by: 'lp_solar' })).toEqual({ ini: t, fim: t + H / 4 });
  });
  it('ficha de outra origem não é com este arquivo', () => {
    expect(ocupacaoDaFichaSolar({ quando: q, vendedor_nome: 'Diego', created_by: 'lead-meta' })).toBeNull();
  });
});

describe('a divisão de 24/12/2026: cinco grupos, com o Diego de volta (ordem do dono)', () => {
  it('a tabela: 400_800 Nilce 80 / Giovanna 20, 800_1200 Thiago 30 / Nilce 40 / Diego 30, 1200_2000 Thiago 40 / Nilce 20 / Diego 40, alto Thiago 50 / Diego 50', () => {
    expect(GRUPOS_SOLAR.ate400).toEqual({ Giovanna: 100 });
    expect(GRUPOS_SOLAR['400_800']).toEqual({ Nilce: 80, Giovanna: 20 });
    expect(GRUPOS_SOLAR['800_1200']).toEqual({ Thiago: 30, Nilce: 40, Diego: 30 });
    expect(GRUPOS_SOLAR['1200_2000']).toEqual({ Thiago: 40, Nilce: 20, Diego: 40 });
    expect(GRUPOS_SOLAR.alto).toEqual({ Thiago: 50, Diego: 50 });
    expect(membrosDoGrupo('800_1200')).toEqual(['Thiago', 'Nilce', 'Diego']);
    expect(membrosDoGrupo('1200_2000')).toEqual(['Thiago', 'Nilce', 'Diego']);
    expect(membrosDoGrupo('alto')).toEqual(['Thiago', 'Diego']);
    expect(membrosDoGrupo('400_800')).toEqual(['Nilce', 'Giovanna']);
  });

  it('10 leads em sequência a partir de zero: 3/4/3 no 800_1200, 4/2/4 no 1200_2000, 5/5 no alto e 8/2 no 400_800', () => {
    const rodar = (g: 'ate400' | '400_800' | '800_1200' | '1200_2000' | 'alto') => {
      const c: Record<string, number> = {};
      for (let i = 0; i < 10; i++) { const p = ordenarPorDeficit(g, c)[0]; c[p] = (c[p] ?? 0) + 1; }
      return c;
    };
    expect(rodar('800_1200')).toEqual({ Thiago: 3, Nilce: 4, Diego: 3 });
    expect(rodar('1200_2000')).toEqual({ Thiago: 4, Nilce: 2, Diego: 4 });
    expect(rodar('alto')).toEqual({ Thiago: 5, Diego: 5 });
    expect(rodar('400_800')).toEqual({ Nilce: 8, Giovanna: 2 });
    expect(rodar('ate400')).toEqual({ Giovanna: 10 });
  });

  it('o primeiro lead com a contagem zerada é do Thiago nos três de cima; a reserva da Nilce só no ate400 e no alto, e não duplica a lista', () => {
    expect(ordenarPorDeficit('800_1200', {})).toEqual(['Thiago', 'Nilce', 'Diego']);
    expect(ordenarPorDeficit('alto', {})).toEqual(['Thiago', 'Diego']);
    expect(RESERVA_DO_GRUPO.ate400).toBe(DONA_SOLAR);
    expect(RESERVA_DO_GRUPO.alto).toBe(DONA_SOLAR);
    expect(RESERVA_DO_GRUPO['400_800']).toBeNull();      // a Giovanna NÃO é reserva acima de R$ 800, e no 400_800 ela já é membro
    expect(RESERVA_DO_GRUPO['800_1200']).toBeNull();
    expect(RESERVA_DO_GRUPO['1200_2000']).toBeNull();
  });

  it('a lista de candidatos por grupo (membros na ordem da tabela e a reserva, se houver, no fim)', () => {
    expect(candidatosPadrao('ate400')).toEqual(['Giovanna', 'Nilce']);
    expect(candidatosPadrao('400_800')).toEqual(['Nilce', 'Giovanna']);
    expect(candidatosPadrao('800_1200')).toEqual(['Thiago', 'Nilce', 'Diego']);
    expect(candidatosPadrao('1200_2000')).toEqual(['Thiago', 'Nilce', 'Diego']);
    expect(candidatosPadrao('alto')).toEqual(['Thiago', 'Diego', 'Nilce']);
    expect(decidirCaminho({ conta: '800_1200', cidade: 'Uberlândia', ...QUENTE }).candidatos).toEqual(['Thiago', 'Nilce', 'Diego']);
  });

  it('INICIO_DO_GRUPO: os cinco grupos recomeçam a contagem em SOLAR_DIVISAO_INICIO_2412 (24/12/2026, 14h em Brasília)', () => {
    expect(Number.isFinite(Date.parse(SOLAR_DIVISAO_INICIO_2412))).toBe(true);
    expect(SOLAR_DIVISAO_INICIO_2412).toBe('2026-12-24T17:00:00Z');
    for (const g of ['ate400', '400_800', '800_1200', '1200_2000', 'alto'] as const) expect(INICIO_DO_GRUPO[g], g).toBe(SOLAR_DIVISAO_INICIO_2412);
  });

  it('a conta exata nos cortes: R$ 800, R$ 1.200 e R$ 2.000, e a conta nula ou ilegível', () => {
    expect(grupoDaConta(799.99)).toBe('400_800');
    expect(grupoDaConta(800)).toBe('800_1200');
    expect(grupoDaConta(1199.99)).toBe('800_1200');
    expect(grupoDaConta(1200)).toBe('1200_2000');
    expect(grupoDaConta(2000)).toBe('1200_2000');
    expect(grupoDaConta(2000.01)).toBe('alto');
    for (const v of [null, undefined, NaN, 0, -1]) expect(grupoDaConta(v as number | null | undefined), String(v)).toBe('400_800');
    expect(GRUPO_SEM_CONTA).toBe('400_800');
    expect(CORTE_1200_REAIS).toBe(1200);
  });
});
