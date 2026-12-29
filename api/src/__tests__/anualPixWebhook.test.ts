import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// O webhook do Asaas de verdade: R$ 564 do anual nunca vira 1 mês, e a mensalidade que cai depois do anual avisa o dono.

vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_anualPixFake')).supabaseDoAnual }));
vi.mock('../services/asaas/asaasClient', async () => {
  const { asaas, AsaasErrorFalso } = await import('./_anualPixFake');
  return { asaasFetch: asaas.fetch, asaasHabilitado: () => true, AsaasError: AsaasErrorFalso };
});
vi.mock('../services/agents/zapiClient', () => ({ sendWhatsApp: vi.fn(async () => {}), sendHuman: vi.fn(async () => {}), sendImage: vi.fn(), sendDocument: vi.fn() }));
vi.mock('../utils/mailer', () => ({ sendOpsAlert: vi.fn(async () => {}), sendPixAutomaticoAcessoEmail: vi.fn(async () => {}) }));
vi.mock('../utils/metaPixel', () => ({ sendMetaEvent: vi.fn(async () => ({ ok: true, status: 200 })) }));
vi.mock('../services/avisoVendaCurto', () => ({ enviarAvisoVendaCurto: vi.fn(async () => ({ primeiroEnviou: true })), brl: String }));
vi.mock('../services/utmifyOrders', () => ({ sendUtmifyOrder: vi.fn(async () => true) }));
vi.mock('../services/plugcashService', () => ({ processarEventoPlugcash: vi.fn(async () => ({ acao: 'ignorado' })) }));
vi.mock('../services/asaas/asaasPlugcashLink', () => ({
  acharOfertaDoPagamento: vi.fn(async () => null), clienteDoAsaas: vi.fn(async () => ({ email: null, nome: null, telefone: null })), logLink: vi.fn(),
}));
vi.mock('../services/solardoc/avisoGrupoSolardoc', () => ({ avisarCompra: vi.fn(async () => {}), idDeVenda: vi.fn(() => null) }));

import { banco } from './_bancoFalso';
import {
  AGORA, ATE, C1, C2, DIA, PRAZO, U1, asaas, cenario, cobranca, contrato, estado, eu, iso, linha, pagamento, pagar, relogio, semAmbiente, textos,
  vendasDoAnual, AsaasErrorFalso,
} from './_anualPixFake';
import { statusAnualPix } from '../services/anualPixCobranca';
import { processarWebhookAsaas } from '../services/asaas/asaasWebhookService';
import { sendWhatsApp } from '../services/agents/zapiClient';
import { sendMetaEvent } from '../utils/metaPixel';
import { enviarAvisoVendaCurto } from '../services/avisoVendaCurto';

let n = 0;
const chega = (event: string, payment: Record<string, any> = pagamento(), id = `ev_${++n}`) => processarWebhookAsaas({ id, event, payment } as never);
const troca = (tabela: string, ...linhas: Record<string, any>[]) => { banco.tabelas[tabela] = []; banco.poe(tabela, ...linhas); };
const doDono = () => textos(sendWhatsApp);
const mensal = (o: Record<string, any> = {}) => ({ id: 'pay_mes', value: 67, externalReference: 'SD-VIP-1', customer: 'cus_1', dueDate: '2026-12-28', ...o });
const contratoAgora = () => banco.linhas('asaas_pix_assinaturas')[0]!;

beforeEach(() => { relogio(); vi.clearAllMocks(); cenario(); pagar(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); semAmbiente(); });

describe('pagamento do anual', () => {
  it('CONFIRMED, RECEIVED e o evento repetido: 12 meses uma vez, e o contrato mensal não é creditado', async () => {
    expect(await chega('PAYMENT_CONFIRMED')).toEqual({ tratado: true, motivo: 'anual por Pix: liberado' });
    expect((await chega('PAYMENT_RECEIVED', pagamento(), 'ev_r')).motivo).toBe('anual por Pix: ja_liberado');
    expect((await chega('PAYMENT_RECEIVED', pagamento(), 'ev_r')).motivo).toBe('evento repetido');
    expect(eu().plano_expira_em).toBe(ATE);
    expect(contratoAgora()).toMatchObject({ ultimo_pagamento_id: 'pay_mensal_velho', status: 'cancelado' });
    expect(vendasDoAnual()).toHaveLength(1);
    expect(enviarAvisoVendaCurto).toHaveBeenCalledTimes(1);
    expect(sendMetaEvent).not.toHaveBeenCalled();
  });
  it('a chave desligada não segura quem já gerou o código', async () => {
    expect(process.env.UPSELL_ANUAL_PIX_LIGADO).toBeUndefined();
    await chega('PAYMENT_RECEIVED_IN_CASH');
    expect(eu().plano_expira_em).toBe(ATE);
  });
  it.each(['expirado', 'cancelado'])('linha %s: libera mesmo assim', async (status) => {
    troca('produto_cobrancas', cobranca({ status }));
    await chega('PAYMENT_RECEIVED');
    expect(eu().plano_expira_em).toBe(ATE);
  });
  it('R$ 564 sem a referência: acha pelo id do pagamento', async () => {
    await chega('PAYMENT_RECEIVED', pagamento({ externalReference: null }));
    expect(eu().plano_expira_em).toBe(ATE);
    expect(contratoAgora().ultimo_pagamento_id).toBe('pay_mensal_velho');
  });
  it.each([
    ['malformada', { externalReference: 'anual:xx' }], ['de linha que não existe', { externalReference: `anual:${C2}:${U1}` }],
    ['de outro usuário', { externalReference: `anual:${C1}:${C2}` }], ['com outro pagamento', { id: 'pay_x' }],
  ])('referência %s: não libera, não vira mensalidade e avisa uma vez', async (_n, o) => {
    await chega('PAYMENT_CONFIRMED', pagamento(o));
    const r = await chega('PAYMENT_RECEIVED', pagamento(o));
    expect(r).toEqual({ tratado: true, motivo: 'anual por Pix: referência não confere' });
    expect(eu().plano_expira_em).toBe(PRAZO);
    expect(contratoAgora()).toMatchObject({ ultimo_pagamento_id: 'pay_mensal_velho', status: 'ativo' });
    expect(doDono()).toHaveLength(1);
  });
  it('PAYMENT_CREATED antes de a linha existir: calado, e não segue para o contrato', async () => {
    troca('produto_cobrancas');
    expect((await chega('PAYMENT_CREATED')).tratado).toBe(true);
    expect(doDono()).toEqual([]);
  });
  it('banco fora no meio: lança, tira a marca do evento, e a reentrega do MESMO evento libera', async () => {
    banco.falhas['users.update'] = { erro: { message: 'banco fora' }, uma: true };
    await expect(chega('PAYMENT_RECEIVED', pagamento(), 'ev_x')).rejects.toThrow();
    expect(banco.linhas('asaas_webhook_events')).toHaveLength(0);
    await chega('PAYMENT_RECEIVED', pagamento(), 'ev_x');
    expect(eu().plano_expira_em).toBe(ATE);
  });
});

describe('os outros eventos do anual nunca chegam ao contrato mensal', () => {
  it('OVERDUE: a cobrança expira e o contrato não vira inadimplente', async () => {
    await chega('PAYMENT_OVERDUE');
    expect(linha().status).toBe('expirado');
    expect(contratoAgora().status).toBe('ativo');
  });
  it('DELETED: só cancela a que não foi paga', async () => {
    await chega('PAYMENT_DELETED');
    expect(linha().status).toBe('cancelado');
    troca('produto_cobrancas', cobranca({ status: 'pago' }));
    await chega('PAYMENT_DELETED');
    await chega('PAYMENT_OVERDUE');
    expect(linha().status).toBe('pago');
  });
  it.each(['PAYMENT_REFUNDED', 'PAYMENT_CHARGEBACK_REQUESTED'])('%s: marca, avisa uma vez e não tira o acesso', async (ev) => {
    await chega('PAYMENT_RECEIVED');
    vi.mocked(sendWhatsApp).mockClear();
    await chega(ev); await chega(ev);
    expect(linha().status).toBe('reembolsado');
    expect(eu().plano_expira_em).toBe(ATE);
    expect(doDono()).toHaveLength(1);
    await chega('PAYMENT_RECEIVED');
    expect(linha().status).toBe('reembolsado');
  });
  it('devolução em parte: avisa e a cobrança segue paga', async () => {
    await chega('PAYMENT_RECEIVED');
    await chega('PAYMENT_PARTIALLY_REFUNDED');
    expect(linha().status).toBe('pago');
    expect(doDono().some((t) => t.includes('em parte'))).toBe(true);
  });
});

describe('o que não é do anual segue como sempre', () => {
  it('mensalidade de R$ 67: 1 mês mais a folga, contrato ativo, nenhum aviso novo', async () => {
    troca('produto_cobrancas');
    expect((await chega('PAYMENT_RECEIVED', mensal())).motivo).toBe('pagamento creditado');
    // Prazo menos 7 dias de folga, mais 1 mês, mais 7 dias.
    expect(eu().plano_expira_em).toBe('2027-02-17T15:00:00.000Z');
    expect(contratoAgora()).toMatchObject({ status: 'ativo', ultimo_pagamento_id: 'pay_mes' });
    expect(doDono()).toEqual([]);
  });
  it('conta com o Pix do anual gerado e NÃO pago: a mensalidade segue viva e calada', async () => {
    await chega('PAYMENT_RECEIVED', mensal());
    expect(contratoAgora().status).toBe('ativo');
    expect(asaas.vezes('DELETE')).toBe(0);
    expect(doDono()).toEqual([]);
  });
  it('R$ 564 que não é cobrança do anual segue o trilho antigo', async () => {
    troca('produto_cobrancas');
    expect((await chega('PAYMENT_RECEIVED', pagamento({ externalReference: null }))).motivo).toBe('pagamento creditado');
  });
});

describe('o aviso do Asaas chega dias depois do pagamento', () => {
  // Pago no dia 26; o evento chega no dia 28. No dia 27 a pessoa assinou outra mensalidade.
  const novo = () => banco.linhas('asaas_pix_assinaturas').find((c) => c.id === 'ct2')!;
  beforeEach(() => {
    banco.poe('asaas_pix_assinaturas', contrato({ id: 'ct2', contract_id: 'SD-VIP-2', authorization_id: 'auth_2', created_at: iso(AGORA - DIA), ultimo_pagamento_id: '' }));
  });
  it.each(['clientPaymentDate', 'paymentDate', 'confirmedDate'])('com %s: o contrato criado no meio não é cancelado, o antigo é', async (campo) => {
    await chega('PAYMENT_RECEIVED', pagamento({ [campo]: '2026-12-26' }));
    expect(novo().status).toBe('ativo');
    expect(contratoAgora().status).toBe('cancelado');
    expect(asaas.vezes('DELETE /pix/automatic/authorizations/auth_2')).toBe(0);
    await chega('PAYMENT_CONFIRMED', mensal({ externalReference: 'SD-VIP-2' }));
    expect(novo().status).toBe('ativo');
    expect(doDono().filter((t) => t.includes('assinada DEPOIS do anual'))).toHaveLength(1);
  });
  it('pela consulta da tela, a data vem do GET', async () => {
    asaas.pagamentos.get('pay_a1').paymentDate = '2026-12-26';
    await statusAnualPix(U1, C1);
    expect(novo().status).toBe('ativo');
    expect(contratoAgora().status).toBe('cancelado');
  });
  it('sem data nenhuma: vale a hora em que soubemos, como antes', async () => {
    await chega('PAYMENT_RECEIVED');
    expect(novo().status).toBe('cancelado');
  });
  it('pago hoje, evento às 10h, mensalidade assinada às 11h do mesmo dia: é de depois, segue ativa', async () => {
    vi.setSystemTime(Date.parse('2026-12-28T13:00:00Z'));
    await chega('PAYMENT_RECEIVED', pagamento({ paymentDate: '2026-12-28' }));
    expect(estado(`anual_pix_passos:${C1}`).pagoAte).toBe('2026-12-28T13:00:00.000Z');
    banco.poe('asaas_pix_assinaturas', contrato({ id: 'ct3', contract_id: 'SD-VIP-3', authorization_id: 'auth_3', created_at: '2026-12-28T14:00:00.000Z', ultimo_pagamento_id: '' }));
    vi.setSystemTime(Date.parse('2026-12-28T14:05:00Z'));
    await chega('PAYMENT_CONFIRMED', mensal({ externalReference: 'SD-VIP-3' }));
    expect(banco.linhas('asaas_pix_assinaturas').find((c) => c.id === 'ct3')!.status).toBe('ativo');
    expect(asaas.vezes('DELETE /pix/automatic/authorizations/auth_3')).toBe(0);
  });
  it('mensalidade assinada no MESMO dia do pagamento é de antes: cancela', async () => {
    novo().created_at = '2026-12-26T14:00:00.000Z';
    await chega('PAYMENT_RECEIVED', pagamento({ paymentDate: '2026-12-26' }));
    expect(novo().status).toBe('cancelado');
  });
});

describe('mensalidade que cai depois do anual', () => {
  beforeEach(async () => {
    await chega('PAYMENT_RECEIVED');
    vi.mocked(sendWhatsApp).mockClear();
    vi.setSystemTime(AGORA + 2 * DIA);
  });
  it('credita o mês, encerra de novo e avisa o dono uma vez por pagamento', async () => {
    await chega('PAYMENT_CONFIRMED', mensal());
    expect(contratoAgora()).toMatchObject({ ultimo_pagamento_id: 'pay_mes', status: 'cancelado' });
    expect(eu().plano_expira_em).toBe('2028-02-17T15:00:00.000Z');
    await chega('PAYMENT_RECEIVED', mensal());
    const avisos = doDono().filter((t) => t.includes('caiu depois do anual'));
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toContain('R$ 67.00');
    expect(avisos[0]).toContain('pay_mes');
    expect(avisos[0]).toContain('está encerrada');
    await chega('PAYMENT_CONFIRMED', mensal({ id: 'pay_mes_2' }));
    expect(doDono().filter((t) => t.includes('caiu depois do anual'))).toHaveLength(2);
  });
  it('não conseguiu encerrar de novo: o aviso manda cancelar à mão', async () => {
    asaas.falhas = [{ inicio: 'DELETE /pix/automatic', erro: new AsaasErrorFalso(503, 'fora') }];
    await chega('PAYMENT_CONFIRMED', mensal());
    expect(doDono().find((t) => t.includes('caiu depois do anual'))).toContain('cancele no Asaas à mão: SD-VIP-1');
    expect(estado(`anual_pix_passos:${C1}`).mensalidade).toEqual({ ok: false, encerrou: true });
  });
  it('quem voltou a assinar a mensalidade depois do anual: não cancela, só avisa', async () => {
    banco.poe('asaas_pix_assinaturas', contrato({ id: 'ct2', contract_id: 'SD-VIP-2', authorization_id: 'auth_2', created_at: iso(AGORA + DIA), ultimo_pagamento_id: '' }));
    await chega('PAYMENT_CONFIRMED', mensal({ externalReference: 'SD-VIP-2' }));
    expect(banco.linhas('asaas_pix_assinaturas').find((c) => c.id === 'ct2')!.status).toBe('ativo');
    expect(asaas.vezes('DELETE /pix/automatic/authorizations/auth_2')).toBe(0);
    expect(doDono().filter((t) => t.includes('assinada DEPOIS do anual'))).toHaveLength(1);
  });
  it('o ano acabou: a mensalidade volta a valer, sem cancelar nem avisar', async () => {
    vi.setSystemTime(Date.parse(ATE) + DIA);
    await chega('PAYMENT_CONFIRMED', mensal());
    expect(contratoAgora().status).toBe('ativo');
    expect(doDono()).toEqual([]);
  });
  it('segundo evento de uma mensalidade paga ANTES do anual: nada a avisar', async () => {
    await chega('PAYMENT_RECEIVED', mensal({ id: 'pay_mensal_velho' }));
    expect(doDono().filter((t) => t.includes('caiu depois do anual'))).toEqual([]);
  });
  it('banco fora nesta conferência: o mês já creditado não é desfeito e o webhook não cai', async () => {
    banco.falhas['produto_cobrancas.select'] = { erro: { message: 'fora' } };
    expect((await chega('PAYMENT_CONFIRMED', mensal())).tratado).toBe(true);
    expect(contratoAgora().ultimo_pagamento_id).toBe('pay_mes');
  });
});

it('débito mensal gravado por cima, com o anual pago há menos de 24 h: o prazo volta', async () => {
  await chega('PAYMENT_RECEIVED');
  eu().plano_expira_em = iso(AGORA + 27 * DIA); // o que o débito simultâneo teria gravado
  troca('asaas_pix_assinaturas', contrato());
  await chega('PAYMENT_CONFIRMED', mensal());
  expect(eu().plano_expira_em).toBe(ATE);
});
