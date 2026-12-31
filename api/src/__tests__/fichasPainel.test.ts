import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  banco, consultaFalsa, reiniciar, hotmart, visitaFunil, FRONT, INGLES, REVISOES, LEITURA, CHECKLIST,
} from './_fichasBancoFalso';

vi.mock('../utils/supabase', () => ({ supabase: { from: (t: 'fichas_hotmart_eventos' | 'fichas_funil_eventos') => consultaFalsa(t) } }));

import { lerResumoFichas, lerFunilFichas, lerVendasFichas, limparCacheFichas } from '../services/fichas/fichasPainel';
import { FICHAS_DESDE, etapa, periodoParaDatas, normalizarPeriodo, diasDoPeriodo } from '../services/fichas/fichasCatalogo';

const AGORA = new Date('2026-12-08T18:00:00.000Z'); // 15h em São Paulo
const D8 = (hora: string) => `2026-12-08T${hora}:00.000Z`; // 12-08, hora em UTC

beforeEach(() => { reiniciar(); limparCacheFichas(); });

describe('período (mesmo padrão de período do admin, piso em FICHAS_DESDE)', () => {
  it('hoje, ontem, 7dias, 30dias e maximo por dia de São Paulo, nunca antes de 07/12', () => {
    expect(FICHAS_DESDE).toBe('2026-12-07');
    expect(periodoParaDatas('hoje', AGORA)).toEqual({ desde: '2026-12-08', ate: '2026-12-08' });
    expect(periodoParaDatas('ontem', AGORA)).toEqual({ desde: '2026-12-07', ate: '2026-12-07' });
    expect(periodoParaDatas('7dias', AGORA)).toEqual({ desde: '2026-12-07', ate: '2026-12-08' });
    expect(periodoParaDatas('30dias', AGORA)).toEqual({ desde: '2026-12-07', ate: '2026-12-08' });
    expect(periodoParaDatas('maximo', AGORA)).toEqual({ desde: '2026-12-07', ate: '2026-12-08' });
  });

  it('depois de 30 dias o 7dias e o 30dias andam, e o maximo fica no piso', () => {
    const jan = new Date('2027-01-20T12:00:00.000Z');
    expect(periodoParaDatas('7dias', jan)).toEqual({ desde: '2027-01-14', ate: '2027-01-20' });
    expect(periodoParaDatas('30dias', jan)).toEqual({ desde: '2026-12-22', ate: '2027-01-20' });
    expect(periodoParaDatas('maximo', jan).desde).toBe('2026-12-07');
  });

  it('virada do dia: 02h UTC ainda é o dia anterior em São Paulo', () => {
    expect(periodoParaDatas('hoje', new Date('2026-12-09T02:00:00.000Z')).ate).toBe('2026-12-08');
  });

  it('valor inválido vira 7dias', () => {
    expect(normalizarPeriodo('xyz')).toBe('7dias');
    expect(normalizarPeriodo(undefined)).toBe('7dias');
    expect(periodoParaDatas('xyz', AGORA)).toEqual(periodoParaDatas('7dias', AGORA));
  });

  it('o dia dos dados decide: venda de 06/12 (antes da largada) fica fora de todo período', async () => {
    banco.hotmart = [hotmart({ transacao: 'ANTES', quando: '2026-12-06T12:00:00.000Z' }), hotmart({ transacao: 'DENTRO', quando: D8('12:00') })];
    const r = await lerResumoFichas('maximo', AGORA);
    expect(r.pedidos).toBe(1);
    expect((await lerVendasFichas('maximo', 100, AGORA)).itens.map((i) => i.transacao)).toEqual(['DENTRO']);
  });

  it('hoje e ontem separam pelo dia de São Paulo', async () => {
    banco.hotmart = [
      hotmart({ transacao: 'ONTEM', quando: '2026-12-07T15:00:00.000Z' }), // 12h de 07/12 em SP
      hotmart({ transacao: 'HOJE', quando: D8('12:00') }),
      hotmart({ transacao: 'MADRUGADA', quando: '2026-12-08T02:30:00.000Z' }), // 23h30 de 07/12 em SP
    ];
    expect((await lerResumoFichas('hoje', AGORA)).pedidos).toBe(1);
    expect((await lerResumoFichas('ontem', AGORA)).pedidos).toBe(2);
    expect((await lerResumoFichas('7dias', AGORA)).pedidos).toBe(3);
  });

  it('período inteiro antes da largada (ontem no dia 07/12): vazio e sem consulta', async () => {
    const r = await lerResumoFichas('ontem', new Date('2026-12-07T18:00:00.000Z'));
    expect(r.pedidos).toBe(0);
    expect(r.porDia).toEqual([]);
    expect(banco.consultas).toHaveLength(0);
  });

  it('porDia traz um item por dia, com zeros', () => {
    expect(diasDoPeriodo('2026-12-07', '2026-12-09')).toEqual(['2026-12-07', '2026-12-08', '2026-12-09']);
    expect(diasDoPeriodo('2026-12-09', '2026-12-07')).toEqual([]);
  });
});

describe('a venda é do dia da aprovação (o COMPLETE e o reembolso chegam dias depois)', () => {
  const D15 = new Date('2026-12-15T18:00:00.000Z');

  it('COMPLETE sozinho na janela não cria venda nova: a venda de 08/12 não aparece em hoje (15/12)', async () => {
    banco.hotmart = [
      hotmart({ transacao: 'X', quando: D8('12:00') }),
      hotmart({ transacao: 'X', evento: 'PURCHASE_COMPLETE', quando: '2026-12-15T12:00:00.000Z' }),
    ];
    const hoje = await lerResumoFichas('hoje', D15);
    expect(hoje.pedidos).toBe(0);
    expect(hoje.itensAprovados).toBe(0);
    expect(hoje.faturamento.eur).toBe(0);
    expect((await lerVendasFichas('hoje', 100, D15)).total).toBe(0);
    const maximo = await lerResumoFichas('maximo', D15);
    expect(maximo.pedidos).toBe(1);
    expect(maximo.faturamento.eur).toBe(7.9);
    expect((await lerVendasFichas('maximo', 100, D15)).itens[0].quando).toBe(D8('12:00')); // a data da venda é a aprovação
  });

  it('um COMPLETE sem nenhuma aprovação na história não vira venda em lugar nenhum', async () => {
    banco.hotmart = [hotmart({ transacao: 'Y', evento: 'PURCHASE_COMPLETE', quando: '2026-12-15T12:00:00.000Z' })];
    expect((await lerResumoFichas('maximo', D15)).pedidos).toBe(0);
    expect((await lerVendasFichas('maximo', 100, D15)).total).toBe(0);
  });

  it('o Hotmart é lido SEMPRE desde 07/12 (em qualquer período), e o funil do site só a janela', async () => {
    await lerResumoFichas('hoje', D15);
    const hot = banco.consultas.find((c) => c.tabela === 'fichas_hotmart_eventos');
    expect(hot?.gte.recebido_em).toBe('2026-12-07T03:00:00.000Z');
    const site = banco.consultas.find((c) => c.tabela === 'fichas_funil_eventos');
    expect(site?.gte.criado_em).toBe('2026-12-15T03:00:00.000Z');
  });

  it('aprovação fora da janela e reembolso dentro dela: conta como reembolso do dia, sem venda nem faturamento', async () => {
    banco.hotmart = [
      hotmart({ transacao: 'R1', quando: '2026-12-07T15:00:00.000Z' }), // aprovada em 07/12
      hotmart({ transacao: 'R1', evento: 'PURCHASE_REFUNDED', quando: D8('12:00') }), // devolvida em 08/12
      hotmart({ transacao: 'R2', quando: '2026-12-07T16:00:00.000Z' }),
      hotmart({ transacao: 'R2', evento: 'PURCHASE_PROTEST', quando: D8('13:00') }),
    ];
    const hoje = await lerResumoFichas('hoje', AGORA);
    expect(hoje).toMatchObject({ pedidos: 0, itensAprovados: 0, reembolsos: 1, pedidosReembolso: 1 });
    expect(hoje.faturamento.eur).toBe(0);
    const ontem = await lerResumoFichas('ontem', AGORA);
    expect(ontem).toMatchObject({ pedidos: 0, reembolsos: 0, pedidosReembolso: 0 }); // as duas vendas são de ontem, mas não valem: foram devolvida e contestada
    expect(ontem.faturamento.eur).toBe(0);
    expect((await lerVendasFichas('ontem', 100, AGORA)).itens.map((i) => i.status).sort()).toEqual(['reembolsado', 'reembolso_pedido']);
  });
});

describe('cache de 60 s', () => {
  it('resumo e funil do mesmo período leem o banco uma vez só', async () => {
    banco.hotmart = [hotmart({ transacao: 'A' })];
    banco.funil = [visitaFunil({ evento: 'visita' })];
    await Promise.all([lerResumoFichas('7dias', AGORA), lerFunilFichas('7dias', AGORA), lerVendasFichas('7dias', 100, AGORA)]);
    expect(banco.consultas.filter((c) => c.tabela === 'fichas_hotmart_eventos')).toHaveLength(1);
    expect(banco.consultas.filter((c) => c.tabela === 'fichas_funil_eventos')).toHaveLength(1);
    // outro período lê o site de novo, mas o Hotmart (mesmo dia) segue do cache
    await lerResumoFichas('hoje', AGORA);
    expect(banco.consultas.filter((c) => c.tabela === 'fichas_hotmart_eventos')).toHaveLength(1);
    expect(banco.consultas.filter((c) => c.tabela === 'fichas_funil_eventos')).toHaveLength(2);
  });

  it('depois de 60 s lê de novo e erro não fica guardado', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-08T18:00:00.000Z'));
      banco.erro = true;
      await expect(lerResumoFichas('7dias', AGORA)).rejects.toThrow('banco fora');
      banco.erro = false;
      banco.hotmart = [hotmart({ transacao: 'A' })];
      expect((await lerResumoFichas('7dias', AGORA)).pedidos).toBe(1); // o erro não ficou no cache
      banco.hotmart = [];
      expect((await lerResumoFichas('7dias', AGORA)).pedidos).toBe(1); // ainda dentro dos 60 s
      vi.setSystemTime(new Date('2026-12-08T18:01:01.000Z'));
      expect((await lerResumoFichas('7dias', AGORA)).pedidos).toBe(0); // passou de 60 s
    } finally { vi.useRealTimers(); }
  });

  it('o truncado volta junto com o cache', async () => {
    banco.hotmart = Array.from({ length: 50_001 }, (_, i) => hotmart({ transacao: `P${i}`, quando: D8('12:00') }));
    expect((await lerResumoFichas('7dias', AGORA)).truncado).toBe(true);
    expect((await lerFunilFichas('7dias', AGORA)).truncado).toBe(true);
  }, 60_000);
});

describe('rótulos por etapa (cópia de etapa() da hotmart-fichas)', () => {
  it('cada produto leva o rótulo do funil e produto de fora não tem rótulo', () => {
    expect(etapa(FRONT, false)).toBe('Produto Front');
    expect(etapa('Fichas na Mão · Premium', false)).toBe('Produto Front');
    expect(etapa(INGLES, true)).toBe('OB 1');
    expect(etapa(REVISOES, true)).toBe('OB 2');
    expect(etapa(REVISOES, false)).toBe('US Revisões');
    expect(etapa(LEITURA, false)).toBe('US 1');
    expect(etapa(CHECKLIST, false)).toBe('DS');
    expect(etapa('Desafio 30 Dias sem Ecrãs', false)).toBe('OF');
    expect(etapa('Curso de outra coisa', false)).toBeNull();
    // front só quando não é bump e o nome começa por "Fichas na Mão ·"
    expect(etapa(FRONT, true)).toBeNull();
    expect(etapa('Fichas na Mão sem ponto', false)).toBeNull();
    expect(etapa('Guia das Fichas na Mão · extra', false)).toBeNull();
  });

  it('OB 3, OB 4 e o nome novo das Revisões, por produto_id e, sem ele, pelo nome', () => {
    for (const [nome, id] of [['Conversas em Família', '9214345'], ['Valores para Crescer', '9214385']]) {
      const rotulo = id === '9214345' ? 'OB 3' : 'OB 4';
      expect(etapa(nome, true, id)).toBe(rotulo);
      expect(etapa(nome, true)).toBe(rotulo);
      expect(etapa('Nome que mudou', true, id)).toBe(rotulo);
    }
    for (const id of ['9173877', null]) {
      expect(etapa('Testes sem Stress', true, id)).toBe('OB 2');
      expect(etapa('Testes sem Stress', false, id)).toBe('US Revisões');
    }
  });

  it('o produto_id manda sobre o nome; id desconhecido cai no nome; o front nunca é bump', () => {
    const porId: [string, string][] = [
      ['9173465', 'Produto Front'], ['9173543', 'Produto Front'], ['9269357', 'Produto Front'], ['9173594', 'OB 1'],
      ['9173884', 'US 1'], ['9173921', 'DS'], ['9173972', 'OF'],
    ];
    for (const [id, rotulo] of porId) expect(etapa('Nome que mudou', false, id)).toBe(rotulo);
    expect(etapa('Nome que mudou', true, '9173465')).toBeNull();
    expect(etapa(LEITURA, false, '111')).toBe('US 1');
    expect(etapa('Curso de outra coisa', false, '111')).toBeNull();
  });
});

describe('totais com produto_id', () => {
  const IDS: Record<string, string> = {
    [FRONT]: '9173465', 'Fichas na Mão · Premium': '9173543', [INGLES]: '9173594', [REVISOES]: '9173877', [LEITURA]: '9173884', [CHECKLIST]: '9173921',
  };
  const ler = async () => {
    limparCacheFichas();
    return {
      resumo: await lerResumoFichas('7dias', AGORA),
      itens: (await lerVendasFichas('7dias', 100, AGORA)).itens.map((i) => [i.transacao, i.rotulo, i.status, i.eur]),
    };
  };

  it('produto já conhecido dá exatamente os mesmos totais, com ou sem produto_id', async () => {
    cenario();
    const semId = await ler();
    for (const l of banco.hotmart) l.produto_id = IDS[l.produto ?? ''] ?? null;
    expect(banco.hotmart.filter((l) => l.produto_id).length).toBeGreaterThan(5);
    expect(await ler()).toEqual(semId);
    expect(banco.consultas.find((c) => c.tabela === 'fichas_hotmart_eventos')?.colunas).toContain('produto_id');
  });

  it('os produtos novos entram no Resumo e nas Vendas sem mexer nas etapas antigas', async () => {
    cenario();
    const antes = await ler();
    banco.hotmart.push(
      hotmart({ transacao: 'N1', produto: 'Conversas em Família', produtoId: '9214345', bump: true, eur: 4.9 }),
      hotmart({ transacao: 'N2', produto: 'Valores para Crescer', produtoId: '9214385', bump: true, eur: 4.9 }),
      hotmart({ transacao: 'N3', produto: 'Testes sem Stress', produtoId: '9173877', eur: 14.9 }),
    );
    const depois = await ler();
    const etapas = (r: typeof depois) => Object.fromEntries(r.resumo.porEtapa.map((e) => [e.rotulo, e.aprovadas]));
    expect(etapas(depois)).toEqual({ ...etapas(antes), 'OB 3': 1, 'OB 4': 1, 'US Revisões': etapas(antes)['US Revisões'] + 1 });
    expect(depois.resumo.itensAprovados).toBe(antes.resumo.itensAprovados + 3);
    expect(depois.resumo.pedidos).toBe(antes.resumo.pedidos);
    expect(depois.resumo.faturamento.eur).toBe(78);
    expect(depois.itens).toHaveLength(antes.itens.length + 3);
  });
});

/** Um dia cheio de vendas, testes e visitas. Valores conferidos à mão nos testes abaixo. */
function cenario(): void {
  const mb = 'MULTIBANCO';
  banco.hotmart = [
    // A: front pago (APPROVED, duplicado, COMPLETE depois): conta UMA vez
    hotmart({ transacao: 'A', quando: D8('12:00'), comprador: 'c1', eur: 7.9, brl: 33.35, sck: 'v-f1', pagamento: 'MB_WAY' }),
    hotmart({ transacao: 'A', quando: D8('12:00'), comprador: 'c1', eur: 7.9, brl: 33.35, sck: 'v-f1', pagamento: 'MB_WAY' }),
    hotmart({ transacao: 'A', quando: D8('13:00'), evento: 'PURCHASE_COMPLETE', comprador: 'c1', eur: 7.9, brl: 33.35, sck: 'v-f1', pagamento: 'MB_WAY' }),
    // bumps do pedido A (sem sck: herdam o do pedido) e upsells do mesmo comprador (sem sck: herdam do front dele)
    hotmart({ transacao: 'A-ob1', pai: 'A', bump: true, produto: INGLES, quando: D8('12:00'), eur: 3.9, brl: 16.22, sck: null, comprador: 'c1', pagamento: 'MB_WAY' }),
    hotmart({ transacao: 'A-ob2', pai: 'A', bump: true, produto: REVISOES, quando: D8('12:00'), eur: 5.9, brl: 24.81, sck: null, comprador: 'c1', pagamento: 'MB_WAY' }),
    hotmart({ transacao: 'G', produto: REVISOES, quando: D8('12:20'), eur: 5.9, brl: 24.81, sck: null, comprador: 'c1' }),
    hotmart({ transacao: 'H', produto: LEITURA, quando: D8('12:25'), eur: 9.9, brl: 40, sck: null, comprador: 'c1' }),
    hotmart({ transacao: 'I', produto: CHECKLIST, quando: D8('12:30'), eur: 4.9, brl: 20, sck: null, comprador: 'c1' }),
    // B: Multibanco aguardando
    hotmart({ transacao: 'B', evento: 'PURCHASE_BILLET_PRINTED', quando: D8('10:00'), pagamento: mb, sck: 'v-f1' }),
    // C: Multibanco emitido e depois pago: vira aprovado, não fica aguardando
    hotmart({ transacao: 'C', evento: 'PURCHASE_BILLET_PRINTED', quando: D8('09:00'), pagamento: mb, eur: 14.9, eurSemIva: 12.11, brl: 70, sck: 'v-f2', comprador: 'c2' }),
    hotmart({ transacao: 'C', quando: D8('11:00'), pagamento: mb, eur: 14.9, eurSemIva: 12.11, brl: 70, sck: 'v-f2', comprador: 'c2' }),
    // D: pago e reembolsado (fora do faturamento)
    hotmart({ transacao: 'D', quando: D8('11:30'), comprador: 'c4' }),
    hotmart({ transacao: 'D', evento: 'PURCHASE_REFUNDED', quando: D8('15:00'), comprador: 'c4' }),
    // J: pago e com pedido de reembolso (PROTEST): também fora do faturamento
    hotmart({ transacao: 'J', quando: D8('11:40'), comprador: 'c3' }),
    hotmart({ transacao: 'J', evento: 'PURCHASE_PROTEST', quando: D8('15:10'), comprador: 'c3' }),
    // K: chargeback
    hotmart({ transacao: 'K', quando: D8('11:50') }),
    hotmart({ transacao: 'K', evento: 'PURCHASE_CHARGEBACK', quando: D8('16:00') }),
    // E e F: cancelado e expirado
    hotmart({ transacao: 'E', evento: 'PURCHASE_CANCELED', quando: D8('08:00') }),
    hotmart({ transacao: 'F', evento: 'PURCHASE_BILLET_PRINTED', quando: D8('07:00'), pagamento: mb }),
    hotmart({ transacao: 'F', evento: 'PURCHASE_EXPIRED', quando: D8('14:00'), pagamento: mb }),
    // reembolso de venda que nasceu antes do período: não é item deste período
    hotmart({ transacao: 'VELHA', evento: 'PURCHASE_REFUNDED', quando: D8('16:30') }),
    // carrinho abandonado: 2 compradores (o c9 aparece duas vezes) e um carrinho do bump, que não conta
    hotmart({ transacao: null, evento: 'PURCHASE_OUT_OF_SHOPPING_CART', quando: D8('08:30'), comprador: 'c9' }),
    hotmart({ transacao: null, evento: 'PURCHASE_OUT_OF_SHOPPING_CART', quando: D8('08:40'), comprador: 'c9' }),
    hotmart({ transacao: null, evento: 'PURCHASE_OUT_OF_SHOPPING_CART', quando: D8('08:50'), comprador: 'c8' }),
    hotmart({ transacao: null, evento: 'PURCHASE_OUT_OF_SHOPPING_CART', quando: D8('08:55'), comprador: 'c7', produto: INGLES, bump: true }),
    // TESTES: nenhum deles pode contar
    hotmart({ transacao: 'T1', eventoId: 'TESTE-123', quando: D8('12:05') }),
    hotmart({ transacao: 'T2', produto: 'Produto teste do Hotmart', quando: D8('12:06') }),
    hotmart({ transacao: 'T3', produto: 'TESTE fichas', quando: D8('12:07') }),
    hotmart({ transacao: 'T4', evento: 'PURCHASE_BILLET_PRINTED', quando: D8('12:08'), sck: 'teste-funil-mb', pagamento: mb }),
    hotmart({ transacao: 'HP1860152461', quando: D8('12:09') }),
    hotmart({ transacao: 'HP1860152461-ob', pai: 'HP1860152461', bump: true, produto: INGLES, quando: D8('12:09') }),
    hotmart({ transacao: null, evento: 'PURCHASE_OUT_OF_SHOPPING_CART', quando: D8('12:10'), sck: 'TESTE-carrinho', comprador: 'cT' }),
  ];
  const site = [];
  // 10 visitas ao front: 2 no dia 07/12, 8 no dia 08/12; 6 mobile e 4 desktop; 8 do anúncio v-f1 e 2 do v-f2
  for (let i = 1; i <= 10; i++) {
    site.push(visitaFunil({
      visita: `v${i}`, evento: 'visita', sck: i <= 8 ? 'v-f1' : 'v-f2', dispositivo: i <= 6 ? 'mobile' : 'desktop',
      quando: i <= 2 ? '2026-12-07T15:00:00.000Z' : D8('12:00'),
    }));
  }
  site.push(visitaFunil({ visita: 'v1', evento: 'visita', sck: 'v-f1', quando: '2026-12-07T15:00:30.000Z' })); // a mesma visita duas vezes
  for (const i of [1, 2, 3, 4]) site.push(visitaFunil({ visita: `v${i}`, evento: 'rolou_50', sck: 'v-f1' }));
  for (const i of [1, 2]) site.push(visitaFunil({ visita: `v${i}`, evento: 'rolou_90', sck: 'v-f1' }));
  for (const i of [1, 2, 3]) site.push(visitaFunil({ visita: `v${i}`, evento: 'viu_planos', sck: 'v-f1' }));
  site.push(visitaFunil({ visita: 'v1', evento: 'clique_checkout', plano: 'basico', sck: 'v-f1' }));
  site.push(visitaFunil({ visita: 'v2', evento: 'clique_checkout', plano: 'premium', sck: 'v-f1' }));
  site.push(visitaFunil({ visita: 'v9', evento: 'clique_checkout', plano: 'premium_1190', sck: 'v-f2', dispositivo: 'desktop' }));
  site.push(visitaFunil({ visita: 'v9', evento: 'clique_checkout', plano: 'premium_1190', sck: 'v-f2', dispositivo: 'desktop' })); // clique repetido
  site.push(visitaFunil({ visita: 'v1', evento: 'popup_aberto' }), visitaFunil({ visita: 'v1', evento: 'clique_sim_reserva' }), visitaFunil({ visita: 'v2', evento: 'clique_nao' }));
  site.push(visitaFunil({ visita: 'v1', evento: 'cookies_aceitou' }), visitaFunil({ visita: 'v2', evento: 'cookies_recusou' }), visitaFunil({ visita: 'v3', evento: 'cookies_aceitou' }));
  for (const i of [1, 2, 3]) site.push(visitaFunil({ visita: `u${i}`, pagina: 'upsell-2', evento: 'visita' }));
  site.push(visitaFunil({ visita: 'd1', pagina: 'downsell', evento: 'visita' }));
  // termos e privacidade (e o upsell-1, que só redireciona) ficam fora das visitas do funil de venda
  site.push(visitaFunil({ visita: 'p1', pagina: 'termos', evento: 'visita' }), visitaFunil({ visita: 'p2', pagina: 'privacidade', evento: 'visita' }), visitaFunil({ visita: 'p3', pagina: 'upsell-1', evento: 'visita' }));
  site.push(visitaFunil({ visita: 'p1', pagina: 'termos', evento: 'cookies_aceitou' }));
  // testes do site: sck TESTE-/teste-, e uma visita cujo outro evento veio sem sck
  site.push(visitaFunil({ visita: 'tt1', evento: 'visita', sck: 'TESTE-abc' }), visitaFunil({ visita: 'tt2', evento: 'visita', sck: 'teste-funil-mb' }));
  site.push(visitaFunil({ visita: 'tt1', evento: 'clique_checkout', plano: 'basico', sck: null }));
  banco.funil = site;
}

describe('resumo', () => {
  it('conta cada transação uma vez e tira os testes (evento TESTE-, produto de teste, sck teste-, HP1860152461 e o bump dela)', async () => {
    cenario();
    const r = await lerResumoFichas('7dias', AGORA);
    // aprovados e não devolvidos: A, C (front) + OB 1, OB 2, US Revisões, US 1, DS
    expect(r.pedidos).toBe(2);
    expect(r.itensAprovados).toBe(7);
    expect(r.aguardandoPagamento).toBe(1);   // só B (C já pagou; T4 é teste)
    expect(r.canceladosExpirados).toBe(2);   // E cancelada e F expirada
    expect(r.truncado).toBe(false);
    expect(r.periodo).toBe('7dias');
    expect([r.desde, r.ate]).toEqual(['2026-12-07', '2026-12-08']);
  });

  it('reembolso, chargeback e pedido de reembolso ficam fora do faturamento', async () => {
    cenario();
    const r = await lerResumoFichas('7dias', AGORA);
    expect(r.reembolsos).toBe(2);        // D (reembolso) e K (chargeback)
    expect(r.pedidosReembolso).toBe(1);  // J (PROTEST)
    // 7,90 + 14,90 + 3,90 + 5,90 + 5,90 + 9,90 + 4,90 = 53,30 (D, J e K, de 7,90 cada, não entram)
    expect(r.faturamento.eur).toBe(53.3);
    // sem IVA: seis itens de 6,42 e o C de 12,11
    expect(r.faturamento.eurSemIva).toBe(50.63);
    // líquido em reais: 33,35 + 70 + 16,22 + 24,81 + 24,81 + 40 + 20
    expect(r.faturamento.brl).toBe(229.19);
    expect(r.ticketMedioEur).toBe(26.65);
  });

  it('um reembolso sem a venda no período (venda anterior) não vira item', async () => {
    banco.hotmart = [hotmart({ transacao: 'VELHA', evento: 'PURCHASE_REFUNDED', quando: D8('16:30') })];
    const r = await lerResumoFichas('7dias', AGORA);
    expect(r.reembolsos).toBe(0);
    expect((await lerVendasFichas('7dias', 100, AGORA)).total).toBe(0);
  });

  it('porEtapa traz as 9 linhas na ordem do funil, com o rótulo certo de cada produto', async () => {
    cenario();
    const r = await lerResumoFichas('7dias', AGORA);
    expect(r.porEtapa.map((e) => e.rotulo)).toEqual(['Produto Front', 'OB 1', 'OB 2', 'OB 3', 'OB 4', 'US 1', 'US Revisões', 'DS', 'OF']);
    expect(r.porEtapa.map((e) => e.aprovadas)).toEqual([2, 1, 1, 0, 0, 1, 1, 1, 0]);
    expect(r.porEtapa[0]).toEqual({ rotulo: 'Produto Front', aprovadas: 2, eur: 22.8, brl: 103.35 });
    expect(r.porEtapa[2]).toEqual({ rotulo: 'OB 2', aprovadas: 1, eur: 5.9, brl: 24.81 });
    expect(r.porEtapa[6].rotulo).toBe('US Revisões'); // a mesma Revisões, mas comprada fora do bump
  });

  it('visitas, cliques, abandonos e conversão', async () => {
    cenario();
    const r = await lerResumoFichas('7dias', AGORA);
    expect(r.visitas).toBe(10);            // a visita v1 repetida e os 2 testes não contam
    expect(r.cliquesCheckout).toBe(3);     // v1, v2 e v9 (o clique repetido do v9 conta uma vez; o teste não conta)
    expect(r.abandonosCheckout).toBe(2);   // c9 (duas vezes) e c8; o carrinho do bump e o de teste ficam fora
    expect(r.conversao).toBe(0.2);         // 2 pedidos em 10 visitas
  });

  it('quem abandonou e pagou depois (mesmo comprador ou mesma transação) não conta como abandono', async () => {
    banco.hotmart = [
      hotmart({ transacao: null, evento: 'PURCHASE_OUT_OF_SHOPPING_CART', quando: D8('08:00'), comprador: 'p1' }),
      hotmart({ transacao: 'PG1', quando: D8('09:00'), comprador: 'p1' }), // p1 pagou depois: sai
      hotmart({ transacao: null, evento: 'PURCHASE_OUT_OF_SHOPPING_CART', quando: D8('08:10'), comprador: 'p2' }),
      hotmart({ transacao: null, evento: 'PURCHASE_OUT_OF_SHOPPING_CART', quando: D8('10:00'), comprador: 'p2' }), // segundo aviso do p2, depois de pagar
      hotmart({ transacao: 'PG2', quando: D8('09:30'), comprador: 'p2' }), // vale o primeiro abandono: sai
      hotmart({ transacao: 'PG3', quando: D8('07:00'), comprador: 'p3' }), // pagou ANTES de abandonar: continua abandono
      hotmart({ transacao: null, evento: 'PURCHASE_OUT_OF_SHOPPING_CART', quando: D8('08:20'), comprador: 'p3' }),
      hotmart({ transacao: 'PG4', evento: 'PURCHASE_OUT_OF_SHOPPING_CART', quando: D8('08:30'), comprador: null }), // mesma transação, sem hash
      hotmart({ transacao: 'PG4', quando: D8('09:40'), comprador: null }), // pagou depois: sai
      hotmart({ transacao: null, evento: 'PURCHASE_OUT_OF_SHOPPING_CART', quando: D8('08:40'), comprador: 'p5' }), // não pagou: conta
    ];
    expect((await lerResumoFichas('7dias', AGORA)).abandonosCheckout).toBe(2); // p3 e p5
  });

  it('venda sem preço em euro conta em pedidos, fica fora do faturamento e do ticket (valor nunca vira euro)', async () => {
    banco.hotmart = [hotmart({ transacao: 'E1', eur: 7.9 }), hotmart({ transacao: 'E2', semEuro: true })];
    const r = await lerResumoFichas('7dias', AGORA);
    expect(r.pedidos).toBe(2);
    expect(r.faturamento.eur).toBe(7.9);
    expect(r.faturamento.eurSemIva).toBe(6.42);
    expect(r.ticketMedioEur).toBe(7.9); // divide só pelos pedidos com euro
    expect((await lerVendasFichas('7dias', 100, AGORA)).itens.map((i) => i.eur).sort()).toEqual([7.9, null]);
  });

  it('porDia e porPagamento', async () => {
    cenario();
    const r = await lerResumoFichas('7dias', AGORA);
    expect(r.porDia).toEqual([
      { dia: '2026-12-07', visitas: 2, cliquesCheckout: 0, pedidos: 0, eur: 0 },
      { dia: '2026-12-08', visitas: 8, cliquesCheckout: 3, pedidos: 2, eur: 53.3 },
    ]);
    expect(r.porPagamento).toEqual([
      { pagamento: 'Multibanco', aprovadas: 1, aguardando: 1 },
      { pagamento: 'MB WAY', aprovadas: 1, aguardando: 0 },
    ]);
  });

  it('o hoje tira o que é de ontem e o resumo vazio não divide por zero', async () => {
    cenario();
    expect((await lerResumoFichas('hoje', AGORA)).visitas).toBe(8);
    reiniciar();
    limparCacheFichas();
    const v = await lerResumoFichas('7dias', AGORA);
    expect(v).toMatchObject({ visitas: 0, pedidos: 0, conversao: 0, ticketMedioEur: 0, faturamento: { eur: 0, eurSemIva: 0, brl: 0 } });
    expect(v.porEtapa).toHaveLength(9);
  });

  it('sem conversão para reais, o brl fica zero e o euro segue', async () => {
    banco.hotmart = [hotmart({ transacao: 'X', brl: null })];
    const r = await lerResumoFichas('7dias', AGORA);
    expect(r.faturamento).toEqual({ eur: 7.9, eurSemIva: 6.42, brl: 0 });
  });
});

describe('funil', () => {
  it('passos na ordem, com abandono e compra vindos da Hotmart', async () => {
    cenario();
    const f = await lerFunilFichas('7dias', AGORA);
    expect(f.passos.map((p) => p.chave)).toEqual(['visita', 'rolou_50', 'rolou_90', 'viu_planos', 'clique_checkout', 'abandono_checkout', 'compra_front']);
    expect(f.passos.map((p) => p.n)).toEqual([10, 4, 2, 3, 3, 2, 2]);
    expect(f.passos.every((p) => typeof p.rotulo === 'string' && p.rotulo.length > 0)).toBe(true);
  });

  it('porCriativo junta o sck do site com o da venda (bump e upsell herdam o do front)', async () => {
    cenario();
    const f = await lerFunilFichas('7dias', AGORA);
    expect(f.porCriativo).toEqual([
      { sck: 'v-f1', visitas: 8, cliquesCheckout: 2, pedidos: 1, eur: 38.4 },
      { sck: 'v-f2', visitas: 2, cliquesCheckout: 1, pedidos: 1, eur: 14.9 },
    ]);
  });

  it('venda sem sck cai em (sem origem)', async () => {
    banco.hotmart = [hotmart({ transacao: 'S', sck: null })];
    const f = await lerFunilFichas('7dias', AGORA);
    expect(f.porCriativo).toEqual([{ sck: '(sem origem)', visitas: 0, cliquesCheckout: 0, pedidos: 1, eur: 7.9 }]);
  });

  it('porDispositivo, porPlano, popup e cookies contam visitantes únicos', async () => {
    cenario();
    const f = await lerFunilFichas('7dias', AGORA);
    expect(f.porDispositivo).toEqual([
      { dispositivo: 'mobile', visitas: 6, cliquesCheckout: 2 },
      { dispositivo: 'desktop', visitas: 4, cliquesCheckout: 1 },
    ]);
    expect(f.porPlano).toEqual(expect.arrayContaining([{ plano: 'basico', cliques: 1 }, { plano: 'premium', cliques: 1 }, { plano: 'premium_1190', cliques: 1 }]));
    expect(f.porPlano).toHaveLength(3);
    expect(f.popup).toEqual({ abriram: 1, simReserva: 1, nao: 1 });
    expect(f.cookies).toEqual({ aceitaram: 2, recusaram: 1 });
  });

  it('posCompra: quantos viram cada página e quantos compraram a etapa', async () => {
    cenario();
    const f = await lerFunilFichas('7dias', AGORA);
    // funil de 08/12: upsell-2 = Leitura (US 1) e downsell = Checklist (DS); upsell-1 só redireciona e o Desafio saiu
    expect(f.posCompra.map((p) => p.chave)).toEqual(['upsell-2', 'downsell']);
    expect(f.posCompra[0]).toMatchObject({ etapa: 'US 1', viram: 3, compraram: 1, conversao: 0.3333 });
    expect(f.posCompra[1]).toMatchObject({ etapa: 'DS', viram: 1, compraram: 1, conversao: 1 });
  });

  it('tabela do funil vazia: tudo zero, sem erro', async () => {
    const f = await lerFunilFichas('7dias', AGORA);
    expect(f.passos.map((p) => p.n)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(f.porCriativo).toEqual([]);
  });

  it('o evento fora do período não entra (o funil filtra por data no banco)', async () => {
    banco.funil = [
      visitaFunil({ evento: 'visita', quando: '2026-12-06T12:00:00.000Z' }),
      visitaFunil({ evento: 'visita', quando: D8('12:00') }),
    ];
    expect((await lerFunilFichas('7dias', AGORA)).passos[0].n).toBe(1);
  });

  it('visita é contada distinta e, sem o id da visita, a linha conta', async () => {
    banco.funil = [
      visitaFunil({ visita: 'x', evento: 'visita' }), visitaFunil({ visita: 'x', evento: 'visita' }),
      visitaFunil({ visita: null, evento: 'visita' }), visitaFunil({ visita: null, evento: 'visita' }),
    ];
    expect((await lerFunilFichas('7dias', AGORA)).passos[0].n).toBe(3);
  });

  it('termos e privacidade não entram nas visitas nem nos passos', async () => {
    banco.funil = [
      visitaFunil({ visita: 'a', evento: 'visita' }),
      visitaFunil({ visita: 'b', pagina: 'termos', evento: 'visita' }),
      visitaFunil({ visita: 'c', pagina: 'privacidade', evento: 'visita' }),
      visitaFunil({ visita: 'b', pagina: 'termos', evento: 'clique_checkout', plano: 'basico' }),
    ];
    const f = await lerFunilFichas('7dias', AGORA);
    expect(f.passos.map((p) => p.n)).toEqual([1, 0, 0, 0, 0, 0, 0]);
    expect((await lerResumoFichas('7dias', AGORA)).visitas).toBe(1);
    expect(f.porDispositivo).toEqual([{ dispositivo: 'mobile', visitas: 1, cliquesCheckout: 0 }]);
  });

  it('linha com criado_em nulo é ignorada, sem RangeError', async () => {
    banco.vazarNulos = true;
    banco.funil = [{ ...visitaFunil({ evento: 'visita' }), criado_em: null }, visitaFunil({ evento: 'visita' })];
    expect((await lerFunilFichas('7dias', AGORA)).passos[0].n).toBe(1);
  });

  it('a leitura do funil usa criado_em, sem olhar uma linha para descobrir a coluna', async () => {
    banco.funil = [visitaFunil({ evento: 'visita' })];
    await lerFunilFichas('7dias', AGORA);
    const c = banco.consultas.filter((x) => x.tabela === 'fichas_funil_eventos');
    expect(c).toHaveLength(1);
    expect(c[0].colunas).toBe('criado_em,visita,pagina,evento,plano,sck,dispositivo,cookies');
    expect(c[0].em?.pagina).toEqual(['front', 'upsell-2', 'downsell']); // termos e privacidade nem são lidas
  });

  it('sck [removido] da venda vale como sem origem', async () => {
    banco.hotmart = [hotmart({ transacao: 'R', sck: '[removido]' })];
    expect((await lerFunilFichas('7dias', AGORA)).porCriativo).toEqual([{ sck: '(sem origem)', visitas: 0, cliquesCheckout: 0, pedidos: 1, eur: 7.9 }]);
  });
});

describe('vendas', () => {
  it('os mais recentes primeiro, com os campos combinados e nada que identifique a pessoa', async () => {
    cenario();
    const v = await lerVendasFichas('7dias', 100, AGORA);
    const quandos = v.itens.map((i) => Date.parse(i.quando));
    expect([...quandos].sort((a, b) => b - a)).toEqual(quandos);
    expect(v.total).toBe(v.itens.length);
    expect(v.itens.map((i) => i.transacao)).not.toContain('HP1860152461');
    expect(v.itens.map((i) => i.transacao)).not.toContain('T1');
    const a = v.itens.find((i) => i.transacao === 'A');
    expect(a).toEqual({
      quando: D8('12:00'), rotulo: 'Produto Front', produto: FRONT, evento: 'PURCHASE_COMPLETE', status: 'aprovado', pagamento: 'MB WAY',
      eur: 7.9, brl: 33.35, pais: 'PT', transacao: 'A', sck: 'v-f1',
    });
    for (const i of v.itens) expect(Object.keys(i).sort()).toEqual(['brl', 'eur', 'evento', 'pagamento', 'pais', 'produto', 'quando', 'rotulo', 'sck', 'status', 'transacao']);
    expect(JSON.stringify(v)).not.toMatch(/c1|c2|comprador|email|telefone/);
    expect(v.itens.find((i) => i.transacao === 'D')).toMatchObject({ status: 'reembolsado', evento: 'PURCHASE_REFUNDED' });
    expect(v.itens.find((i) => i.transacao === 'B')).toMatchObject({ status: 'aguardando', pagamento: 'Multibanco' });
    expect(v.itens.find((i) => i.transacao === 'F')).toMatchObject({ status: 'cancelado', evento: 'PURCHASE_EXPIRED' });
  });

  it('o limite corta a lista e o total continua inteiro', async () => {
    cenario();
    const v = await lerVendasFichas('7dias', 3, AGORA);
    expect(v.itens).toHaveLength(3);
    expect(v.limite).toBe(3);
    expect(v.total).toBeGreaterThan(3);
  });

  it('o carrinho abandonado não vira venda', async () => {
    banco.hotmart = [hotmart({ transacao: null, evento: 'PURCHASE_OUT_OF_SHOPPING_CART', comprador: 'c9' })];
    expect((await lerVendasFichas('7dias', 100, AGORA)).total).toBe(0);
  });
});

describe('leitura em páginas de 1000', () => {
  it('lê mais de 1000 vendas e mais de 2000 eventos do site sem truncar', async () => {
    banco.hotmart = Array.from({ length: 1200 }, (_, i) => hotmart({ transacao: `P${i}`, quando: D8('12:00') }));
    banco.funil = Array.from({ length: 2500 }, (_, i) => visitaFunil({ visita: `p${i}`, evento: 'visita' }));
    const r = await lerResumoFichas('7dias', AGORA);
    expect(r.pedidos).toBe(1200);
    expect(r.visitas).toBe(2500);
    expect(r.truncado).toBe(false);
    expect(banco.consultas.filter((c) => c.tabela === 'fichas_hotmart_eventos').length).toBe(2);
    expect(banco.consultas.filter((c) => c.tabela === 'fichas_funil_eventos').length).toBe(3);
  });

  it('as colunas do bruto são pedidas só nos caminhos de valor (nada de comprador identificável)', async () => {
    banco.hotmart = [hotmart({ transacao: 'A' })];
    await lerResumoFichas('7dias', AGORA);
    const colunas = banco.consultas.find((c) => c.tabela === 'fichas_hotmart_eventos')?.colunas ?? '';
    expect(colunas).not.toMatch(/buyer|email|phone|\bbruto\b(?!->)/);
    expect(colunas).toMatch(/purchase->full_price->>value/);
  });
});
