import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const cartao = vi.hoisted(() => ({ ler: vi.fn(), mudar: vi.fn() }));
vi.mock('stripe', () => ({ default: class { subscriptions = { retrieve: cartao.ler, update: cartao.mudar }; } }));

// O pagamento confirmado vira 12 meses UMA vez, com uma venda, um aviso, sem Purchase, e a mensalidade encerrada.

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

import { banco } from './_bancoFalso';
import {
  AGORA, ATE, AsaasErrorFalso, C1, C2, DIA, EMAIL, U1, acesso, asaas, cenario, cobranca, contrato, estado, eu, iso, linha, pagar, relogio, semAmbiente,
  textos, usuario, vendasDoAnual,
} from './_anualPixFake';
import { confirmarPagamentoAnual } from '../services/anualPixLiberar';
import { statusAnualPix } from '../services/anualPixCobranca';
import { lookupKeyDoItem } from '../services/produtos/adicionais';
import { sendWhatsApp } from '../services/agents/zapiClient';
import { sendOpsAlert } from '../utils/mailer';
import { sendMetaEvent } from '../utils/metaPixel';
import { enviarAvisoVendaCurto } from '../services/avisoVendaCurto';
import { sendUtmifyOrder } from '../services/utmifyOrders';

const confirmar = (o: Record<string, any> = {}) => confirmarPagamentoAnual({
  cobrancaId: C1, paymentId: 'pay_a1', valor: 564, pagoEm: new Date().toISOString(), pixTransaction: 'tx_1', origem: 'webhook', ...o,
});
const troca = (tabela: string, ...linhas: Record<string, any>[]) => { banco.tabelas[tabela] = []; banco.poe(tabela, ...linhas); };
const contratos = () => banco.linhas('asaas_pix_assinaturas').map((c) => c.status);
const doDono = () => textos(sendWhatsApp);
const fora = new AsaasErrorFalso(503, 'fora');
const LOOKUP_ESTOQUE = lookupKeyDoItem('inventario', 'app') as string;

beforeEach(() => { relogio(); vi.clearAllMocks(); cenario(); pagar(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); semAmbiente(); });

/** O estado final certo, por qualquer caminho. */
function conferirTudo() {
  expect(eu()).toMatchObject({ plano: 'ilimitado', limite_documentos: 999999, billing_status: 'active', plano_expira_em: ATE, documentos_usados: 7 });
  expect(linha()).toMatchObject({ status: 'pago' });
  expect(linha().liberado_em).toBeTruthy();
  expect(vendasDoAnual()).toHaveLength(1);
  expect(enviarAvisoVendaCurto).toHaveBeenCalledTimes(1);
  expect(contratos()).toEqual(['cancelado']);
  expect(acesso('precificacao')?.expira_em).toBe(ATE);
  expect(acesso('inventario')?.expira_em).toBe(ATE);
  expect(sendMetaEvent).not.toHaveBeenCalled();
}

describe('o prazo', () => {
  it('soma 12 meses ao prazo que a pessoa já pagou', async () => {
    expect(await confirmar()).toEqual({ resultado: 'liberado', ate: ATE });
    conferirTudo();
  });
  it.each([['vencido entre a oferta e o pagamento', iso(AGORA - DIA)], ['nulo', null]])('prazo %s: conta de agora', async (_n, prazo) => {
    troca('users', usuario({ plano_expira_em: prazo, plano: 'free', billing_status: 'past_due', past_due_since: iso(AGORA), dunning_last_day_sent: 3 }));
    expect((await confirmar()).ate).toBe('2027-12-28T15:00:00.000Z');
    expect(eu()).toMatchObject({ plano: 'ilimitado', billing_status: 'active', past_due_since: null, dunning_last_day_sent: null });
  });
  it('webhook, consulta e comprovante juntos: 12 meses, uma venda, um aviso', async () => {
    const rs = await Promise.all([confirmar(), confirmar({ origem: 'comprovante' }), statusAnualPix(U1, C1), confirmar()]);
    await confirmar();
    await statusAnualPix(U1, C1);
    expect(rs.filter((r) => (r as { resultado?: string })?.resultado === 'liberado').length).toBeLessThanOrEqual(1);
    conferirTudo();
  });
  it('repetido em outro dia: a mesma data, não mais 12 meses', async () => {
    await confirmar();
    vi.setSystemTime(AGORA + 3 * DIA);
    expect(await confirmar()).toEqual({ resultado: 'ja_liberado', ate: ATE });
    conferirTudo();
  });
  it.each(['expirado', 'cancelado'])('linha %s e paga mesmo assim: libera', async (status) => {
    troca('produto_cobrancas', cobranca({ status }));
    expect((await confirmar()).resultado).toBe('liberado');
    conferirTudo();
  });
  it('nunca encurta um prazo que já é maior', async () => {
    banco.poe('system_state', { key: `anual_pix_ate:${C1}`, value: { ate: ATE } });
    troca('users', usuario({ plano_expira_em: '2029-01-01T00:00:00.000Z' }));
    await confirmar();
    expect(eu().plano_expira_em).toBe('2029-01-01T00:00:00.000Z');
  });
});

describe('queda no meio e repetição', () => {
  const PONTOS: Array<[string, number]> = [
    ['produto_cobrancas.select', 0], ['produto_cobrancas.update', 0], ['produto_cobrancas.select', 1], ['system_state.insert', 0], ['users.select', 0],
    ['system_state.insert', 1], ['users.update', 0], ['users.update', 1], ['users.select', 1], ['produto_cobrancas.update', 1],
  ];
  it.each(PONTOS)('cai em %s (depois de %i): lança, e a repetição conclui uma vez só', async (onde, pular) => {
    banco.falhas[onde] = { erro: { message: 'banco fora' }, uma: true, pular };
    await expect(confirmar()).rejects.toThrow();
    expect(banco.falhas[onde]).toBeUndefined();
    await confirmar();
    conferirTudo();
  });
  it.each([['entitlements.insert', 'ferramentas'], ['sales.upsert', 'venda'], ['asaas_pix_assinaturas.select', 'mensalidade'], ['system_state.upsert', '']])(
    'depois de liberar, %s falha: não lança, o acesso fica, e a próxima consulta termina', async (onde, aviso) => {
      banco.falhas[onde] = { erro: { message: 'banco fora' }, uma: true, pular: onde === 'asaas_pix_assinaturas.select' ? 2 : 0 };
      expect((await confirmar()).resultado).toBe('liberado');
      expect(eu().plano_expira_em).toBe(ATE);
      if (aviso) expect(estado(`anual_pix_aviso:${C1}:${aviso}`)).toBeTruthy();
      vi.setSystemTime(AGORA + 6_000);
      await statusAnualPix(U1, C1);
      conferirTudo();
    });
  it('a marca do passo não gravou: a repetição acha a venda pronta e não avisa nem manda o pedido de novo', async () => {
    process.env.UPSELL_ANUAL_UTMIFY = '1';
    banco.falhas['system_state.upsert'] = { erro: { message: 'banco fora' } };
    await confirmar();
    delete banco.falhas['system_state.upsert'];
    expect(estado(`anual_pix_passos:${C1}`)).toBeUndefined();
    await confirmar();
    expect(estado(`anual_pix_passos:${C1}`)?.venda).toBe(true);
    expect(sendUtmifyOrder).toHaveBeenCalledTimes(1);
    conferirTudo();
  });
  it('execução que morreu com a trava dos efeitos: outra retoma depois de 3 min', async () => {
    banco.poe('system_state', { key: `anual_pix_passos_trava:${C1}`, value: { em: iso(AGORA), token: 'morta' } });
    await confirmar();
    expect(vendasDoAnual()).toHaveLength(0);
    vi.setSystemTime(AGORA + 170_000);
    await confirmar();
    expect(vendasDoAnual()).toHaveLength(0);
    vi.setSystemTime(AGORA + 181_000);
    await confirmar();
    conferirTudo();
  });
});

describe('débito mensal no mesmo segundo', () => {
  const sobrescrever = () => { eu().plano_expira_em = iso(AGORA + 50 * DIA); };
  it('até 24 h depois do pagamento, repõe o prazo do anual e avisa uma vez', async () => {
    await confirmar();
    sobrescrever();
    vi.setSystemTime(AGORA + 23 * 3_600_000);
    await statusAnualPix(U1, C1);
    expect(eu().plano_expira_em).toBe(ATE);
    sobrescrever();
    await confirmar();
    expect(eu().plano_expira_em).toBe(ATE);
    expect(doDono().filter((t) => t.includes('prazo da conta ficou menor'))).toHaveLength(1);
  });
  it('depois de 24 h não mexe: pode ser ajuste manual', async () => {
    await confirmar();
    sobrescrever();
    vi.setSystemTime(AGORA + 25 * 3_600_000);
    await confirmar();
    expect(eu().plano_expira_em).toBe(iso(AGORA + 50 * DIA));
  });
});

describe('dinheiro que não bate', () => {
  it.each([563.99, 67, 0, undefined, NaN, null])('valor %s: não libera e avisa', async (valor) => {
    expect(await confirmar({ valor })).toEqual({ resultado: 'valor_divergente', ate: null });
    expect(eu().plano_expira_em).toBe(usuario().plano_expira_em);
    expect(linha().status).toBe('pendente');
    expect(doDono()).toHaveLength(1);
  });
  it('valor maior: libera e avisa', async () => {
    expect((await confirmar({ valor: 600 })).resultado).toBe('liberado');
    expect(doDono().some((t) => t.includes('valor MAIOR'))).toBe(true);
    conferirTudo();
  });
  it('outro pagamento na mesma cobrança: não libera', async () => {
    expect((await confirmar({ paymentId: 'pay_x' })).resultado).toBe('valor_divergente');
    expect(linha().liberado_em).toBeNull();
  });
  it('segunda cobrança paga pela mesma conta: não soma, avisa para devolver, e a tela mostra o acesso que vale', async () => {
    await confirmar();
    banco.poe('produto_cobrancas', cobranca({ id: C2, asaas_payment_id: 'pay_a2' }));
    asaas.pagamentos.set('pay_a2', { status: 'RECEIVED', value: 564 });
    for (let i = 0; i < 2; i++) expect(await confirmar({ cobrancaId: C2, paymentId: 'pay_a2' })).toEqual({ resultado: 'segundo_pagamento', ate: ATE });
    expect(linha(C2)).toMatchObject({ status: 'pago', liberado_em: null });
    expect(doDono().filter((t) => t.includes('DUAS VEZES'))).toHaveLength(1);
    expect(await statusAnualPix(U1, C2)).toMatchObject({ status: 'pago', liberado: true, acessoAte: '2028-01-17' });
    conferirTudo();
  });
  it('conta apagada: não libera nada e avisa', async () => {
    troca('produto_cobrancas', cobranca({ user_id: null }));
    expect((await confirmar()).resultado).toBe('sem_conta');
    expect(doDono()[0]).toContain('SEM CONTA');
  });
  it('devolvido e chega evento atrasado: não religa', async () => {
    troca('produto_cobrancas', cobranca({ status: 'reembolsado' }));
    await confirmar();
    expect(linha().liberado_em).toBeNull();
    expect(eu().plano_expira_em).toBe(usuario().plano_expira_em);
  });
  it('virou cartão com o QR aberto: libera, avisa e não cancela a Stripe', async () => {
    banco.poe('sales', { checkout_session_id: 'cs_9', subscription_id: 'sub_9', email: EMAIL, created_at: iso(AGORA) });
    await confirmar();
    conferirTudo();
    expect(doDono().some((t) => t.includes('assinou no cartão') && t.includes('Não cancelei nada na Stripe'))).toBe(true);
  });
});

describe('fim da mensalidade', () => {
  const encerrada = async () => { vi.setSystemTime(Date.now() + 6_000); return ((await statusAnualPix(U1, C1)) as any).mensalidadeEncerrada; };
  it('cancela no Asaas e marca; a tela recebe true', async () => {
    await confirmar();
    expect(asaas.vezes('DELETE /pix/automatic/authorizations/auth_1')).toBe(1);
    expect(await encerrada()).toBe(true);
  });
  it('dois contratos vivos: cancela os dois', async () => {
    banco.poe('asaas_pix_assinaturas', contrato({ id: 'ct2', contract_id: 'SD-2', modo: 'assinatura', authorization_id: null, subscription_id: 'sub_a', status: 'inadimplente' }));
    await confirmar();
    expect(contratos()).toEqual(['cancelado', 'cancelado']);
    expect(await encerrada()).toBe(true);
  });
  it('o primeiro contrato falha: o segundo é tentado do mesmo jeito, e o aviso só cita o que ficou', async () => {
    banco.poe('asaas_pix_assinaturas', contrato({ id: 'ct2', contract_id: 'SD-2', modo: 'assinatura', authorization_id: null, subscription_id: 'sub_a', created_at: iso(AGORA - 50 * DIA) }));
    asaas.falhas = [{ inicio: 'DELETE /pix/automatic', erro: fora }];
    await confirmar();
    expect(asaas.vezes('DELETE /subscriptions/sub_a')).toBe(1);
    expect(contratos()).toEqual(['ativo', 'cancelado']);
    const aviso = doDono().find((t) => t.includes('à mão'))!;
    expect(aviso).toContain('SD-VIP-1');
    expect(aviso).not.toContain('SD-2');
  });
  it('contrato assinado DEPOIS do anual não é cancelado pela nova tentativa', async () => {
    asaas.falhas = [{ inicio: 'DELETE /pix/automatic', erro: fora }];
    await confirmar();
    asaas.falhas = [];
    vi.setSystemTime(AGORA + 5 * DIA);
    banco.poe('asaas_pix_assinaturas', contrato({ id: 'ct2', contract_id: 'SD-NOVO', authorization_id: 'auth_2', created_at: iso(AGORA + 4 * DIA) }));
    await confirmar();
    expect(contratos()).toEqual(['cancelado', 'ativo']);
    expect(asaas.vezes('DELETE /pix/automatic/authorizations/auth_2')).toBe(0);
    expect(estado(`anual_pix_passos:${C1}`).mensalidade.ok).toBe(true);
  });
  it('contrato que cobra e está sem código do Asaas: não finge que cancelou', async () => {
    troca('asaas_pix_assinaturas', contrato({ authorization_id: null }));
    await confirmar();
    expect(contratos()).toEqual(['ativo']);
    expect(doDono().some((t) => t.includes('SD-VIP-1'))).toBe(true);
  });
  it('não havia contrato: false, porque nada foi encerrado', async () => {
    troca('asaas_pix_assinaturas', contrato({ status: 'cancelado' }));
    await confirmar();
    expect(await encerrada()).toBe(false);
    expect(doDono()).toEqual([]);
  });
  it('o cancelamento falha: o acesso fica, false na tela, um aviso com o contrato; depois consegue e vira true', async () => {
    asaas.falhas = [{ inicio: 'DELETE /pix/automatic', erro: fora }];
    expect((await confirmar()).resultado).toBe('liberado');
    expect(eu().plano_expira_em).toBe(ATE);
    expect(await encerrada()).toBe(false);
    expect(doDono().filter((t) => t.includes('SD-VIP-1') && t.includes('à mão'))).toHaveLength(1);
    asaas.falhas = [];
    expect(await encerrada()).toBe(true);
    expect(enviarAvisoVendaCurto).toHaveBeenCalledTimes(1);
  });
  it('contrato só com o e-mail, sem usuário: não dá para cancelar sozinho, avisa', async () => {
    banco.poe('asaas_pix_assinaturas', contrato({ id: 'ct2', contract_id: 'SD-SEM-DONO', user_id: null, status: 'pendente' }));
    await confirmar();
    expect(await encerrada()).toBe(false);
    expect(doDono().some((t) => t.includes('SD-SEM-DONO'))).toBe(true);
  });
  it('um cancelou e o banco falhou na releitura: soma as tentativas e no fim é true', async () => {
    banco.falhas['asaas_pix_assinaturas.select'] = { erro: { message: 'fora' }, uma: true, pular: 2 };
    await confirmar();
    expect(contratos()).toEqual(['cancelado']);
    expect(await encerrada()).toBe(true);
  });
  const avulso = () => {
    banco.poe('system_state',
      { key: `adicional_pix_u:${U1}:inventario`, value: { contract_id: 'SDAD-1' } },
      { key: 'adicional_pix:SDAD-1', value: { user_id: U1, authorization_id: 'auth_estoque', status: 'ativo', item: 'inventario' } },
      { key: `adicional_pix_u:${U1}:offgrid`, value: { contract_id: 'SDAD-2' } },
      { key: 'adicional_pix:SDAD-2', value: { user_id: U1, authorization_id: 'auth_offgrid', status: 'ativo', item: 'offgrid' } });
  };
  it('estoque comprado avulso no app: a cobrança separada é cancelada; a do off-grid continua', async () => {
    avulso();
    await confirmar();
    expect(asaas.vezes('DELETE /pix/automatic/authorizations/auth_estoque')).toBe(1);
    expect(asaas.vezes('DELETE /pix/automatic/authorizations/auth_offgrid')).toBe(0);
    conferirTudo();
  });
  it.each(['recusado', 'expirado'])('estoque avulso com contrato %s: nunca cobrou, sem DELETE e sem alerta', async (status) => {
    avulso();
    estado('adicional_pix:SDAD-1').status = status;
    asaas.falhas = [{ inicio: 'DELETE /pix/automatic/authorizations/auth_estoque', erro: fora }];
    await confirmar();
    expect(asaas.vezes('DELETE /pix/automatic/authorizations/auth_estoque')).toBe(0);
    expect(doDono()).toEqual([]);
    expect(estado(`anual_pix_passos:${C1}`).adicional).toBe(true);
    conferirTudo();
  });
  it('não consegui cancelar o estoque avulso: avisa e refaz depois', async () => {
    avulso();
    asaas.falhas = [{ inicio: 'DELETE /pix/automatic/authorizations/auth_estoque', erro: fora, uma: true }];
    await confirmar();
    expect(doDono().some((t) => t.includes('Estoque'))).toBe(true);
    await confirmar();
    expect(estado('adicional_pix:SDAD-1').status).toBe('cancelado');
    conferirTudo();
  });
});

describe('adicional mensal no cartão, que o anual já inclui', () => {
  const FIM_DO_MES = iso(AGORA + 15 * DIA);
  const item = (id: string, lookup: string) => ({ id, price: { lookup_key: lookup } });
  const noCartao = (produto: string, itens: any[]) => {
    banco.poe('entitlements', { id: `e_${produto}`, user_id: U1, produto, origem: 'compra', order_id: 'sub_1', obs: `adicional:cartao:${produto}`, expira_em: FIM_DO_MES });
    cartao.ler.mockResolvedValue({ id: 'sub_1', status: 'active', items: { data: itens } });
    cartao.mudar.mockResolvedValue({});
  };
  it('estoque sozinho na assinatura: cancelado uma vez, mesmo com o pagamento repetido', async () => {
    noCartao('inventario', [item('si_estoque', LOOKUP_ESTOQUE)]);
    await confirmar(); await confirmar();
    expect(cartao.mudar.mock.calls).toEqual([['sub_1', { cancel_at_period_end: true }]]);
    conferirTudo();
  });
  it('estoque junto com o plano na mesma assinatura: sai só o item do estoque, o plano fica', async () => {
    noCartao('inventario', [item('si_plano', 'vip_mensal'), item('si_estoque', LOOKUP_ESTOQUE)]);
    await confirmar();
    expect(cartao.mudar.mock.calls).toEqual([['sub_1', { items: [{ id: 'si_estoque', deleted: true }], proration_behavior: 'none' }]]);
  });
  it('falhou: um aviso, passo pendente, e a posse guarda a assinatura até a nova tentativa cancelar', async () => {
    noCartao('inventario', [item('si_estoque', LOOKUP_ESTOQUE)]);
    cartao.mudar.mockRejectedValue(new Error('stripe fora'));
    expect((await confirmar()).resultado).toBe('liberado');
    await confirmar();
    expect(doDono().filter((t) => t.includes('Estoque') && t.includes('cartão'))).toHaveLength(1);
    expect(estado(`anual_pix_passos:${C1}`)).toMatchObject({ cartaoPendente: ['inventario'] });
    expect(estado(`anual_pix_passos:${C1}`).adicional).toBeUndefined();
    expect(acesso('inventario')).toMatchObject({ order_id: 'sub_1', expira_em: FIM_DO_MES });
    expect(acesso('precificacao')?.expira_em).toBe(ATE);
    cartao.mudar.mockReset().mockResolvedValue({});
    await confirmar();
    expect(cartao.mudar).toHaveBeenCalledTimes(1);
    expect(estado(`anual_pix_passos:${C1}`).adicional).toBe(true);
    expect(estado(`anual_pix_passos:${C1}`)).not.toHaveProperty('cartaoPendente');
    conferirTudo();
  });
  it('a execução morre no primeiro passo: a nova tentativa, sem a data do Asaas, ainda usa o dia em que foi pago', async () => {
    banco.poe('asaas_pix_assinaturas', contrato({ id: 'ct2', contract_id: 'SD-2', authorization_id: 'auth_2', created_at: iso(AGORA - DIA) }));
    noCartao('inventario', [item('si_estoque', LOOKUP_ESTOQUE)]);
    cartao.ler.mockReset().mockReturnValueOnce(new Promise(() => {})); // nunca responde: a função foi morta aqui
    void confirmar({ dataPaga: '2026-12-26' });
    while (!cartao.ler.mock.calls.length) await new Promise((ok) => setTimeout(ok, 5));
    cartao.ler.mockResolvedValue({ id: 'sub_1', status: 'active', items: { data: [item('si_estoque', LOOKUP_ESTOQUE)] } });
    vi.setSystemTime(AGORA + 181_000);
    await confirmar();
    expect(contratos()).toEqual(['cancelado', 'ativo']);
  });
  it('off-grid no cartão, que o anual não inclui: não é tocado', async () => {
    noCartao('offgrid', [item('si_off', 'x')]);
    await confirmar();
    expect(cartao.ler).not.toHaveBeenCalled();
    conferirTudo();
  });
  it('banco fora ao procurar a posse: conta como falha, não como "não tem"', async () => {
    noCartao('inventario', [item('si_estoque', LOOKUP_ESTOQUE)]);
    banco.falhas['entitlements.select'] = { erro: { message: 'fora' } };
    await confirmar();
    delete banco.falhas['entitlements.select'];
    expect(estado(`anual_pix_passos:${C1}`).adicional).toBeUndefined();
    expect(acesso('inventario')?.order_id).toBe('sub_1');
    await confirmar();
    expect(cartao.mudar).toHaveBeenCalledTimes(1);
    conferirTudo();
  });
});

describe('ferramentas', () => {
  it('a que a pessoa já tinha sem vencimento continua sem vencimento', async () => {
    banco.poe('entitlements', { id: 'e1', user_id: U1, produto: 'precificacao', origem: 'compra', expira_em: null });
    await confirmar();
    expect(acesso('precificacao')?.expira_em).toBeNull();
    expect(acesso('inventario')?.expira_em).toBe(ATE);
  });
});

describe('venda', () => {
  it('a linha tem todos os campos, com a origem da compra original e nunca a de um upsell', async () => {
    banco.poe('sales', { id: 'v9', checkout_session_id: 'in_x', email: EMAIL, utm_source: 'ERRADA', meta_skip_motivo: 'upsell', created_at: iso(AGORA) });
    await confirmar();
    expect(vendasDoAnual()[0]).toMatchObject({
      checkout_session_id: `asaas_anual:${C1}`, email: EMAIL, nome: 'Cliente Teste', phone: '5534999990000', plano: 'ilimitado', produto: 'VIP ANUAL (upsell Pix)',
      valor: 564, status: 'paid', meta_response_ok: true, meta_skip_motivo: 'upsell', card_passed_at: iso(AGORA), utm_source: 'FB', utm_campaign: 'camp|1', origem: 'anuncio',
    });
    expect(vendasDoAnual()[0]).not.toHaveProperty('subscription_id');
  });
  it('sem venda anterior: origem direta', async () => {
    troca('sales');
    await confirmar();
    expect(vendasDoAnual()[0]).toMatchObject({ origem: 'direto', origem_detalhe: 'sem UTM' });
  });
  it('o aviso curto não leva dado do cliente e diz que o cancelamento é do anual', async () => {
    await confirmar();
    const aviso = vi.mocked(enviarAvisoVendaCurto).mock.calls[0]![0];
    expect(aviso).toMatchObject({ tipo: 'nova', plano: 'VIP ANUAL', valor: 564, meio: 'pix' });
    expect(aviso.alertas).toHaveLength(1);
    expect(JSON.stringify(aviso)).not.toMatch(/teste\.com|9999|Cliente Teste/);
  });
  it('UTMify só com a chave, e nunca Purchase', async () => {
    await confirmar();
    expect(sendUtmifyOrder).not.toHaveBeenCalled();
    cenario(); pagar();
    process.env.UPSELL_ANUAL_UTMIFY = '1';
    await confirmar();
    await confirmar();
    expect(vi.mocked(sendUtmifyOrder).mock.calls).toEqual([[expect.objectContaining({ orderId: `asaas_anual:${C1}`, priceInReais: 564, paymentMethod: 'pix', utm_source: 'FB' })]]);
    expect(sendMetaEvent).not.toHaveBeenCalled();
  });
  it('guarda o código E2E do Pix, na mesma trava do comprovante', async () => {
    await confirmar();
    expect(estado('pix_e2e:E12345678202612281500:564')).toMatchObject({ user_id: U1, valor: 564 });
  });
});

describe('avisos ao dono', () => {
  it('WhatsApp fora: vai por e-mail; os dois fora: tenta de novo depois', async () => {
    vi.mocked(sendWhatsApp).mockRejectedValue(new Error('linha fora'));
    vi.mocked(sendOpsAlert).mockRejectedValueOnce(new Error('e-mail fora'));
    await confirmar({ valor: 5 });
    expect(estado(`anual_pix_aviso:${C1}:valor`)).toBeUndefined();
    await confirmar({ valor: 5 });
    await confirmar({ valor: 5 });
    expect(sendOpsAlert).toHaveBeenCalledTimes(2);
    vi.mocked(sendWhatsApp).mockResolvedValue(undefined);
  });
});
