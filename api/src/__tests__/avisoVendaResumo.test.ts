import { describe, it, expect, vi, beforeEach } from 'vitest';

// Resumo financeiro do aviso curto de venda (09/12/2026). Cobre a regra que mora em `somarPix` (função pura) e a
// composição cartão + Pix de `calcularResumoFinanceiro`, com o banco e o cálculo da Stripe falsos.

type Row = Record<string, any>;
const db: Record<string, Row[]> = { asaas_webhook_events: [], asaas_pix_assinaturas: [], system_state: [] };
let falhaNaTabela: string | null = null;
// O que cada leitura pediu no select (para provar que o payload inteiro do webhook não sai do banco).
const selects: Array<{ tabela: string; colunas: string }> = [];

// Emula o PostgREST: `alias:payload->a->>b` vira a coluna `alias` com o texto do campo (ou null).
function projetar(linha: Row, colunas: string): Row {
  const saida: Row = {};
  for (const col of colunas.split(',').map((c) => c.trim())) {
    const m = /^(\w+):(\w+)((?:->+\w+)+)$/.exec(col);
    if (!m) { saida[col] = linha[col]; continue; }
    let v: any = linha[m[2]];
    const passos = [...m[3].matchAll(/(->>?)(\w+)/g)];
    for (const [, , chave] of passos) v = v == null ? null : v[chave];
    saida[m[1]] = v == null ? null : String(v);
  }
  return saida;
}

vi.mock('../utils/supabase', () => ({
  supabase: {
    from: (tabela: string) => {
      let linhas = [...(db[tabela] ?? [])];
      let colunas = '*';
      const q: any = {
        select: (c: string = '*') => { colunas = c; selects.push({ tabela, colunas: c }); return q; },
        like: (col: string, padrao: string) => { const p = padrao.replace(/%$/, ''); linhas = linhas.filter((r) => String(r[col]).startsWith(p)); return q; },
        in: (col: string, lista: unknown[]) => { linhas = linhas.filter((r) => lista.includes(r[col])); return q; },
        order: () => q,
        range: async (de: number, ate: number) => (falhaNaTabela === tabela
          ? { data: null, error: { message: 'banco fora' } }
          : { data: linhas.slice(de, ate + 1).map((l) => (tabela === 'asaas_webhook_events' ? projetar(l, colunas) : l)), error: null }),
      };
      return q;
    },
  },
}));

// O cálculo da Stripe (varre invoices e assinaturas) é falso: aqui só importa como o resumo o combina com o Pix.
const billing = vi.hoisted(() => ({
  atual: null as any,
}));
vi.mock('../controllers/adminController', () => ({ obterBilling: vi.fn(async () => billing.atual) }));

import {
  somarPix, janelaDeTempo, calcularResumoFinanceiro, lerEstadoDoPix,
  type ContratoPix, type EstadoPix, type EventoPagamentoAsaas,
} from '../services/avisoVendaResumo';

// 08/12/2026 15:10 em Brasília.
const AGORA = new Date('2026-12-08T18:10:00Z');
const JANELA = janelaDeTempo(AGORA);

const estadoVazio = (): EstadoPix => ({
  qrParaContrato: new Map(), pagParaAutorizacao: new Map(), qrsAlheios: new Set(), pagamentosAlheios: new Set(),
  adesoes: new Set(), avulsos: [], manuais: [],
});
const contrato = (over: Partial<ContratoPix> = {}): ContratoPix => ({
  user_id: 'u1', email: 'a@x.com', authorization_id: 'auth-1', subscription_id: null, contract_id: 'SD-VIP-1',
  asaas_customer_id: 'cus-1', valor: 67, status: 'ativo', ultimo_pagamento_em: '2026-11-20T12:00:00Z', proximo_vencimento: '2026-11-20',
  ...over,
});
const evento = (id: string, quando: string, over: Record<string, any> = {}, tipo = 'PAYMENT_RECEIVED'): EventoPagamentoAsaas => ({
  event: tipo, recebido_em: quando,
  payload: { payment: { id, customer: 'cus-1', value: 67, ...over } },
});
const soma = (a: Partial<Parameters<typeof somarPix>[0]>) => somarPix({
  eventos: [], contratos: [contrato()], estado: estadoVazio(), janela: JANELA, ...a,
});

describe('janelaDeTempo (Brasília)', () => {
  it('dia e mês de Brasília, não de UTC', () => {
    expect(JANELA.inicioHoje.toISOString()).toBe('2026-12-08T03:00:00.000Z');
    expect(JANELA.inicioMes.toISOString()).toBe('2026-12-01T03:00:00.000Z');
    expect(JANELA.fimMes.toISOString()).toBe('2027-01-01T03:00:00.000Z');
    // 01:00 UTC de 09/12 ainda é 22:00 de 08/12 em Brasília
    expect(janelaDeTempo(new Date('2026-12-09T01:00:00Z')).inicioHoje.toISOString()).toBe('2026-12-08T03:00:00.000Z');
    // virada de ano
    expect(janelaDeTempo(new Date('2026-12-31T20:00:00Z')).fimMes.toISOString()).toBe('2027-01-01T03:00:00.000Z');
    expect(janelaDeTempo(new Date('2027-01-15T12:00:00Z')).inicioMes.toISOString()).toBe('2027-01-01T03:00:00.000Z');
  });
});

describe('somarPix: Pix recorrente do Asaas', () => {
  it('CONFIRMED + RECEIVED do mesmo pagamento valem UMA vez (por payment.id)', () => {
    const r = soma({
      eventos: [
        evento('pay-1', '2026-12-08T17:00:00Z', {}, 'PAYMENT_CONFIRMED'),
        evento('pay-1', '2026-12-08T17:00:05Z', {}, 'PAYMENT_RECEIVED'),
      ],
    });
    expect(r.recebidoMes).toBe(67);
    expect(r.acumulado).toBe(67);
    expect(r.hojeValor).toBe(67);
  });

  it('só PAYMENT_RECEIVED e PAYMENT_CONFIRMED contam (cobrança criada, vencida ou estornada não)', () => {
    const r = soma({
      eventos: [
        evento('pay-a', '2026-12-08T17:00:00Z', {}, 'PAYMENT_CREATED'),
        evento('pay-b', '2026-12-08T17:00:00Z', {}, 'PAYMENT_OVERDUE'),
        evento('pay-c', '2026-12-08T17:00:00Z', {}, 'PAYMENT_REFUNDED'),
      ],
    });
    expect(r.acumulado).toBe(0);
  });

  it('hoje: adesão (claim asaas_adesao) é nova; o resto é renovação; ontem não entra em "hoje" mas entra no mês', () => {
    const estado = estadoVazio();
    estado.adesoes.add('pay-nova');
    const r = soma({
      estado,
      eventos: [
        evento('pay-nova', '2026-12-08T12:00:00Z', { value: 67 }),
        evento('pay-ren1', '2026-12-08T13:00:00Z', { value: 67 }),
        evento('pay-ren2', '2026-12-08T14:00:00Z', { value: 19.5 }),
        evento('pay-ontem', '2026-12-07T20:00:00Z', { value: 67 }),
        evento('pay-mes-passado', '2026-11-20T12:00:00Z', { value: 67 }),
      ],
    });
    expect(r.hojeNovas).toBe(1);
    expect(r.hojeRenovacoes).toBe(2);
    expect(r.hojeValor).toBe(153.5);
    expect(r.recebidoMes).toBe(220.5);          // 4 pagamentos de dezembro
    expect(r.acumulado).toBe(287.5);            // + 1 de novembro
  });

  it('não conta o que não é do plano: loja (prod:), adicional (SDAD-, adicional_*), PlugCash (link) e cliente sem contrato', () => {
    const estado = estadoVazio();
    estado.pagamentosAlheios.add('pay-adic-pag');
    estado.qrsAlheios.add('QR-ADIC');
    const r = soma({
      estado,
      eventos: [
        evento('pay-loja', '2026-12-08T12:00:00Z', { externalReference: 'prod:ficha:1:u1' }),
        evento('pay-sdad', '2026-12-08T12:00:00Z', { externalReference: 'SDAD-123' }),
        evento('pay-adic-pag', '2026-12-08T12:00:00Z', {}),
        evento('pay-adic-qr', '2026-12-08T12:00:00Z', { pixQrCodeId: 'QR-ADIC' }),
        evento('pay-plugcash', '2026-12-08T12:00:00Z', { paymentLink: 'link-curso' }),
        evento('pay-avulso-ref', '2026-12-08T12:00:00Z', { externalReference: 'sdav:abc' }),
        evento('pay-estranho', '2026-12-08T12:00:00Z', { customer: 'cus-que-nao-e-nosso' }),
      ],
    });
    expect(r.acumulado).toBe(0);
  });

  it('liga o pagamento ao contrato pelas mesmas chaves do webhook: instrução, QR do 1º mês, subscription, contrato, customer', () => {
    const estado = estadoVazio();
    estado.pagParaAutorizacao.set('pay-debito', 'auth-A');
    estado.qrParaContrato.set('QR-1', 'SD-B');
    const contratos = [
      contrato({ contract_id: 'SD-A', authorization_id: 'auth-A', asaas_customer_id: 'cus-A', user_id: 'uA', email: 'a@a.com' }),
      contrato({ contract_id: 'SD-B', authorization_id: 'auth-B', asaas_customer_id: 'cus-B', user_id: 'uB', email: 'b@b.com' }),
      contrato({ contract_id: 'SD-C', authorization_id: null, subscription_id: 'sub-C', asaas_customer_id: 'cus-C', user_id: 'uC', email: 'c@c.com' }),
      contrato({ contract_id: 'SD-D', authorization_id: null, asaas_customer_id: 'cus-D', user_id: 'uD', email: 'd@d.com' }),
      contrato({ contract_id: 'SD-E', authorization_id: null, asaas_customer_id: 'cus-E', user_id: 'uE', email: 'e@e.com' }),
    ];
    const r = soma({
      estado, contratos,
      eventos: [
        evento('pay-debito', '2026-12-08T12:00:00Z', { customer: 'cus-qualquer' }),                 // via pix_auto_pag
        evento('pay-qr', '2026-12-08T12:00:00Z', { customer: 'cus-outro', pixQrCodeId: 'QR-1' }),   // via pix_auto_qr
        evento('pay-sub', '2026-12-08T12:00:00Z', { customer: 'cus-x', subscription: 'sub-C' }),    // via subscription
        evento('pay-ref', '2026-12-08T12:00:00Z', { customer: 'cus-y', externalReference: 'SD-D' }),// via contrato
        evento('pay-cus', '2026-12-08T12:00:00Z', { customer: 'cus-E' }),                           // via customer
      ],
    });
    expect(r.recebidoMes).toBe(67 * 5);
  });
});

describe('somarPix: Pix por código e Pix manual', () => {
  it('Pix por código pago é assinatura NOVA; o pago pelo comprovante fica só no manual', () => {
    const estado = estadoVazio();
    estado.avulsos.push(
      { paymentId: 'pay-av1', pagoEm: '2026-12-08T12:00:00Z', valor: 67, via: null },
      { paymentId: 'pay-av2', pagoEm: '2026-12-08T13:00:00Z', valor: 67, via: 'comprovante' },
    );
    const r = soma({
      estado, contratos: [],
      // o mesmo pagamento também aparece nos eventos do Asaas: não conta de novo em A
      eventos: [evento('pay-av1', '2026-12-08T12:00:00Z', { externalReference: 'sdav:xyz' }, 'PAYMENT_CONFIRMED')],
    });
    expect(r.hojeNovas).toBe(1);
    expect(r.hojeValor).toBe(67);
    expect(r.recebidoMes).toBe(67);
  });

  it('Pix manual entra no recebido e no acumulado, não vira nova nem renovação e não tem previsto', () => {
    const estado = estadoVazio();
    estado.manuais.push({ userId: 'u9', valor: 67, at: '2026-12-08T12:00:00Z' }, { userId: 'u8', valor: 27, at: '2026-11-02T12:00:00Z' });
    const r = soma({ estado, contratos: [] });
    expect(r.recebidoMes).toBe(67);
    expect(r.acumulado).toBe(94);
    expect(r.hojeValor).toBe(67);
    expect(r.hojeNovas).toBe(0);
    expect(r.hojeRenovacoes).toBe(0);
    expect(r.pendenteMes).toBe(0);
  });

  it('a chave pix_e2e que o próprio Asaas grava (mesmo valor, mesma pessoa ou o mesmo instante) não conta em dobro', () => {
    const estado = estadoVazio();
    estado.manuais.push(
      { userId: 'u1', valor: 67, at: '2026-12-08T12:00:05Z' },   // gravada pelo webhook do pagamento abaixo
      { userId: 'u1', valor: 67, at: '2026-12-08T15:00:00Z' },   // comprovante de OUTRO pagamento, 3 h depois, mesma pessoa e valor
    );
    const r = soma({ estado, eventos: [evento('pay-1', '2026-12-08T12:00:00Z')] });
    // 67 do Asaas + 67 do segundo (a mesma pessoa e o mesmo valor em 48 h conta como repetido: o conservador é não somar)
    expect(r.recebidoMes).toBe(67);
  });

  it('comprovante primeiro e Asaas depois (mesma pessoa, mesmo valor, horas de diferença): uma vez só', () => {
    const estado = estadoVazio();
    estado.manuais.push({ userId: 'u1', valor: 67, at: '2026-12-08T09:00:00Z' });
    const r = soma({ estado, eventos: [evento('pay-1', '2026-12-08T13:00:00Z')] });
    expect(r.recebidoMes).toBe(67);
  });

  it('manual de outra pessoa e longe no tempo conta', () => {
    const estado = estadoVazio();
    estado.manuais.push({ userId: 'u7', valor: 67, at: '2026-12-02T09:00:00Z' });
    const r = soma({ estado, eventos: [evento('pay-1', '2026-12-08T13:00:00Z')] });
    expect(r.recebidoMes).toBe(134);
  });

  it('manual sem user_id casa pelo instante (10 min)', () => {
    const estado = estadoVazio();
    estado.manuais.push({ userId: null, valor: 67, at: '2026-12-08T13:04:00Z' });
    expect(soma({ estado, eventos: [evento('pay-1', '2026-12-08T13:00:00Z')] }).recebidoMes).toBe(67);
    estado.manuais[0].at = '2026-12-08T14:00:00Z';
    expect(soma({ estado, eventos: [evento('pay-1', '2026-12-08T13:00:00Z')] }).recebidoMes).toBe(134);
  });
});

describe('somarPix: previsto', () => {
  it('previsto: contrato ativo que vence até o fim do mês e ainda não pagou entra com o valor da mensalidade', () => {
    const r = soma({
      contratos: [
        contrato({ contract_id: 'a', user_id: 'ua', proximo_vencimento: '2026-11-20' }),                  // próxima: 20/12, falta pagar
        contrato({ contract_id: 'b', user_id: 'ub', proximo_vencimento: '2026-11-25', valor: 27 }),       // próxima: 25/12
        contrato({ contract_id: 'c', user_id: 'uc', proximo_vencimento: '2026-12-05' }),                  // próxima: 05/01, fora do mês
        contrato({ contract_id: 'd', user_id: 'ud', proximo_vencimento: '2026-11-10', status: 'inadimplente' }),
        contrato({ contract_id: 'e', user_id: 'ue', proximo_vencimento: null }),
        contrato({ contract_id: 'f', user_id: 'uf', proximo_vencimento: '2026-10-31' }),                  // próxima: 30/11, atrasada: ainda é cobrança deste mês
      ],
    });
    expect(r.pendenteMes).toBe(67 + 27 + 67);
  });

  it('previsto: quem já pagou neste mês (evento ou ultimo_pagamento_em) não entra de novo', () => {
    const r = soma({
      contratos: [
        contrato({ contract_id: 'a', user_id: 'ua', asaas_customer_id: 'cus-a', authorization_id: 'x1', proximo_vencimento: '2026-11-20' }),
        contrato({ contract_id: 'b', user_id: 'ub', asaas_customer_id: 'cus-b', authorization_id: 'x2', proximo_vencimento: '2026-11-20', ultimo_pagamento_em: '2026-12-03T12:00:00Z' }),
      ],
      eventos: [evento('pay-a', '2026-12-06T12:00:00Z', { customer: 'cus-a' })],
    });
    expect(r.pendenteMes).toBe(0);
    expect(r.recebidoMes).toBe(67);
  });

});

describe('calcularResumoFinanceiro: cartão + Pix', () => {
  beforeEach(() => {
    db.asaas_webhook_events = []; db.asaas_pix_assinaturas = []; db.system_state = []; falhaNaTabela = null; selects.length = 0;
    billing.atual = {
      payload: { recebido_mes: 4120, recebido_total: 48300, previsao_mes: 5600, assinantes_ativos: 80, assinantes_pix: 12 },
      hojeCartao: { novas: 1, renovacoes: 2, valor: 201 },
      cartaoUserIds: new Set<string>(), cartaoEmails: new Set<string>(),
    };
  });

  it('soma o cartão (mesmo cálculo do /admin/billing) com o Pix, sem mexer nos números do cartão', async () => {
    db.asaas_pix_assinaturas = [contrato({ proximo_vencimento: '2026-11-20' })];
    db.asaas_webhook_events = [
      { event: 'PAYMENT_CONFIRMED', recebido_em: AGORA.toISOString(), payload: { payment: { id: 'pay-1', customer: 'cus-1', value: 67 } } },
      { event: 'PAYMENT_RECEIVED', recebido_em: AGORA.toISOString(), payload: { payment: { id: 'pay-1', customer: 'cus-1', value: 67 } } },
    ];
    db.system_state = [
      { key: `asaas_adesao:SD-VIP-1`, value: { payment_id: 'pay-1', em: AGORA.toISOString() } },
      { key: 'pix_e2e:ABC:27', value: { user_id: 'u5', valor: 27, at: AGORA.toISOString() } },
    ];
    const r = await calcularResumoFinanceiro(AGORA);
    expect(r.hojeNovas).toBe(1 + 1);
    expect(r.hojeRenovacoes).toBe(2);
    expect(r.hojeValor).toBe(201 + 67 + 27);
    expect(r.recebidoMes).toBe(4120 + 67 + 27);
    expect(r.acumulado).toBe(48300 + 67 + 27);
    // Assinantes ativos = o número do painel: cartão por pessoa (80) + quem tem plano_expira_em vigente (12). O Pix não é recontado aqui.
    expect(r.assinantesAtivos).toBe(80 + 12);
    // o contrato pagou neste mês: nada pendente; previsto = previsão do cartão + o que o Pix recebeu
    expect(r.previstoMes).toBe(5600 + 67 + 27);
  });

  it('o código guardado pelo pacote de ferramentas (compra da loja) não entra como mensalidade', async () => {
    db.system_state = [
      { key: 'pix_e2e:ABC:27', value: { user_id: 'u5', valor: 27, at: AGORA.toISOString() } },
      { key: 'pix_e2e:DEF:97', value: { user_id: 'u6', valor: 97, at: AGORA.toISOString(), pacote: 'cob-1' } },
    ];
    const r = await calcularResumoFinanceiro(AGORA);
    expect(r.hojeValor).toBe(201 + 27);
    expect(r.acumulado).toBe(48300 + 27);
  });

  it('o resumo pede o cálculo do cartão com `forcar` (a venda que acabou de entrar tem que aparecer)', async () => {
    const { obterBilling } = await import('../controllers/adminController');
    vi.mocked(obterBilling).mockClear();
    await calcularResumoFinanceiro(AGORA);
    expect(obterBilling).toHaveBeenCalledWith({ forcar: true });
  });

  it('qualquer falha de leitura do Pix lança (quem chama manda o aviso sem as 5 linhas)', async () => {
    falhaNaTabela = 'asaas_webhook_events';
    await expect(calcularResumoFinanceiro(AGORA)).rejects.toThrow(/leitura do resumo falhou/);
  });

  it('o cálculo do cartão que falha também lança', async () => {
    const { obterBilling } = await import('../controllers/adminController');
    vi.mocked(obterBilling).mockRejectedValueOnce(new Error('stripe fora'));
    await expect(calcularResumoFinanceiro(AGORA)).rejects.toThrow('stripe fora');
  });
});

describe('lerEstadoDoPix: leitura enxuta dos eventos', () => {
  beforeEach(() => {
    db.asaas_webhook_events = []; db.asaas_pix_assinaturas = []; db.system_state = []; falhaNaTabela = null; selects.length = 0;
  });

  it('filtra o evento no banco e traz só os campos de `payment` que a regra usa, nunca o payload inteiro', async () => {
    db.asaas_webhook_events = [
      { event: 'PAYMENT_RECEIVED', recebido_em: '2026-12-08T12:00:00Z', payload: { payment: {
        id: 'pay-1', customer: 'cus-1', subscription: 'sub-1', value: 67, externalReference: 'SD-VIP-1', paymentLink: null, pixQrCodeId: 'qr-1',
        billingType: 'PIX', description: 'dado que a regra não usa', invoiceUrl: 'https://x/y',
      }, dateCreated: '2026-12-08' } },
      { event: 'PAYMENT_CREATED', recebido_em: '2026-12-08T11:00:00Z', payload: { payment: { id: 'pay-2' } } },   // outro evento: fica no banco
    ];
    const { eventos } = await lerEstadoDoPix();
    expect(eventos).toEqual([{
      event: 'PAYMENT_RECEIVED', recebido_em: '2026-12-08T12:00:00Z',
      payload: { payment: { id: 'pay-1', customer: 'cus-1', subscription: 'sub-1', value: '67', externalReference: 'SD-VIP-1', paymentLink: null, pixQrCodeId: 'qr-1' } },
    }]);
    const pedido = selects.find((s) => s.tabela === 'asaas_webhook_events')!.colunas;
    expect(pedido).toContain('payload->payment->>id');
    expect(pedido).not.toMatch(/(^|,\s*)payload(\s*,|$)/);   // a coluna `payload` inteira não é pedida
  });

  it('o valor chega como texto do banco e mesmo assim entra na soma (regra de quais pagamentos contam igual)', async () => {
    db.asaas_pix_assinaturas = [contrato()];
    db.asaas_webhook_events = [
      { event: 'PAYMENT_RECEIVED', recebido_em: AGORA.toISOString(), payload: { payment: { id: 'pay-1', customer: 'cus-1', value: 67.5 } } },
      { event: 'PAYMENT_RECEIVED', recebido_em: AGORA.toISOString(), payload: { payment: { id: 'pay-2', customer: 'cus-1', value: 10, paymentLink: 'plug' } } },   // PlugCash: não é do plano
    ];
    const lido = await lerEstadoDoPix();
    const r = somarPix({ ...lido, janela: JANELA });
    expect(r.recebidoMes).toBe(67.5);
  });
});
