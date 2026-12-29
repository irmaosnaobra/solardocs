import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// A rotina de hora em hora: refaz só o passo que faltou, de quem pagou o anual há pouco, sem repetir o que já saiu.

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
  AGORA, ATE, AsaasErrorFalso, C1, DIA, PRAZO, U1, asaas, cenario, cobranca, contrato, estado, eu, iso, linha, pagar, relogio, semAmbiente, supabaseDoAnual,
  textos, vendasDoAnual,
} from './_anualPixFake';
import { confirmarPagamentoAnual } from '../services/anualPixLiberar';
import { refazerPassosDoAnual } from '../services/anualPixVarredura';
import { enviarAvisoVendaCurto } from '../services/avisoVendaCurto';
import { sendWhatsApp } from '../services/agents/zapiClient';
import { sendMetaEvent } from '../utils/metaPixel';

const fora = new AsaasErrorFalso(503, 'fora');
const confirmar = () => confirmarPagamentoAnual({ cobrancaId: C1, paymentId: 'pay_a1', valor: 564, pagoEm: iso(AGORA), pixTransaction: 'tx_1', origem: 'webhook' });
const contratoAgora = () => banco.linhas('asaas_pix_assinaturas')[0]!.status;
const NADA = { liberadas: 0, pendentes: 0, refeitos: 0, erros: 0 };

beforeEach(() => { relogio(); vi.clearAllMocks(); cenario(); pagar(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); semAmbiente(); });

describe('refazerPassosDoAnual', () => {
  const comMensalidadePendente = async () => {
    asaas.falhas = [{ inicio: 'DELETE /pix/automatic', erro: fora }];
    await confirmar();
    expect(contratoAgora()).toBe('ativo');
    asaas.falhas = []; asaas.chamadas = [];
  };
  it('chave desligada: refaz só o passo pendente e não repete o resto; na hora seguinte não há mais nada', async () => {
    await comMensalidadePendente();
    vi.setSystemTime(AGORA + 2 * DIA);
    expect(await refazerPassosDoAnual()).toEqual({ liberadas: 0, pendentes: 1, refeitos: 1, erros: 0 });
    expect(contratoAgora()).toBe('cancelado');
    expect(asaas.chamadas).toEqual(['DELETE /pix/automatic/authorizations/auth_1']);
    expect(vendasDoAnual()).toHaveLength(1);
    expect(enviarAvisoVendaCurto).toHaveBeenCalledTimes(1);
    expect(eu().plano_expira_em).toBe(ATE);
    expect(sendMetaEvent).not.toHaveBeenCalled();
    expect(await refazerPassosDoAnual()).toEqual(NADA);
    expect(asaas.chamadas).toHaveLength(1);
  });
  it('devolvido depois: a rotina não cancela mais nada', async () => {
    await comMensalidadePendente();
    linha().status = 'reembolsado';
    expect(await refazerPassosDoAnual()).toEqual(NADA);
    expect(contratoAgora()).toBe('ativo');
  });
  it('liberado há mais de 40 dias: fica com o dono', async () => {
    await comMensalidadePendente();
    vi.setSystemTime(AGORA + 41 * DIA);
    expect(await refazerPassosDoAnual()).toEqual(NADA);
  });
  it('nenhum anual recente: duas consultas ao banco, nenhuma ao Asaas', async () => {
    banco.tabelas.produto_cobrancas = [];
    const from = vi.spyOn(supabaseDoAnual, 'from');
    expect(await refazerPassosDoAnual()).toEqual(NADA);
    expect(from.mock.calls).toEqual([['produto_cobrancas'], ['produto_cobrancas']]);
    expect(asaas.chamadas).toEqual([]);
  });
  it('no máximo 10 por rodada, e quem não foi tentado passa na frente', async () => {
    banco.tabelas.produto_cobrancas = []; banco.tabelas.users = []; banco.tabelas.asaas_pix_assinaturas = [];
    asaas.falhas = [{ inicio: 'DELETE /pix/automatic', erro: fora }];
    for (let i = 0; i < 12; i++) {
      banco.poe('users', { id: `u${i}`, email: `c${i}@teste.com`, plano: 'ilimitado', plano_expira_em: ATE });
      banco.poe('asaas_pix_assinaturas', contrato({ id: `ct${i}`, user_id: `u${i}`, email: `c${i}@teste.com`, contract_id: `SD-${i}`, authorization_id: `auth_${i}` }));
      asaas.pagamentos.set(`pay_${i}`, { id: `pay_${i}`, status: 'RECEIVED', value: 564, pixTransaction: `tx_${i}` });
      banco.poe('produto_cobrancas', cobranca({ id: `c${i}`, user_id: `u${i}`, asaas_payment_id: `pay_${i}`, status: 'pago', pago_em: iso(AGORA), liberado_em: iso(AGORA + i) }));
      banco.poe('system_state', { key: `anual_pix_ate:c${i}`, value: { ate: ATE } });
    }
    expect(await refazerPassosDoAnual()).toEqual({ liberadas: 0, pendentes: 12, refeitos: 10, erros: 0 });
    const tentados = () => banco.linhas('system_state').filter((r) => String(r.key).startsWith('anual_pix_passos:') && r.value.tentadoEm).length;
    expect(tentados()).toBe(10);
    vi.setSystemTime(AGORA + 3_600_000);
    await refazerPassosDoAnual();
    expect(tentados()).toBe(12);
  });
  it.each(['produto_cobrancas.select', 'system_state.select', 'users.select'])('banco fora em %s: não lança', async (onde) => {
    await comMensalidadePendente();
    banco.falhas[onde] = { erro: { message: 'fora' } };
    await expect(refazerPassosDoAnual()).resolves.toMatchObject({ refeitos: expect.any(Number) });
    expect(estado(`anual_pix_passos:${C1}`).venda).toBe(true);
  });
  it('uma conta com erro não impede a seguinte', async () => {
    await comMensalidadePendente();
    banco.poe('produto_cobrancas', cobranca({ id: 'c0', user_id: U1, asaas_payment_id: 'pay_0', status: 'pago', pago_em: iso(AGORA), liberado_em: iso(AGORA + 5) }));
    banco.falhas['produto_cobrancas.select'] = { erro: { message: 'fora' }, uma: true, pular: 2 };
    expect(await refazerPassosDoAnual()).toMatchObject({ pendentes: 2, refeitos: 1, erros: 1 });
  });
  it('acabaram os 40 dias com o adicional do cartão ainda cobrando: avisa o dono uma vez; os outros passos não', async () => {
    await comMensalidadePendente();
    vi.setSystemTime(AGORA + 41 * DIA);
    await refazerPassosDoAnual();
    expect(textos(sendWhatsApp).filter((t) => t.includes('Parei de tentar'))).toEqual([]);
    Object.assign(estado(`anual_pix_passos:${C1}`), { adicional: false, cartaoPendente: ['inventario'] });
    await refazerPassosDoAnual(); await refazerPassosDoAnual();
    const avisos = textos(sendWhatsApp).filter((t) => t.includes('Parei de tentar'));
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toContain('No cartão (Stripe): Estoque');
    expect(contratoAgora()).toBe('ativo');
  });
  it('o adicional no Pix nunca foi cancelado: também avisa no fim dos 40 dias, uma vez', async () => {
    banco.poe('system_state',
      { key: `adicional_pix_u:${U1}:inventario`, value: { contract_id: 'SDAD-1' } },
      { key: 'adicional_pix:SDAD-1', value: { user_id: U1, authorization_id: 'auth_estoque', status: 'ativo', item: 'inventario' } });
    asaas.falhas = [{ inicio: 'DELETE /pix/automatic/authorizations/auth_estoque', erro: fora }];
    await confirmar();
    vi.setSystemTime(AGORA + 39 * DIA);
    await refazerPassosDoAnual();
    const avisos = () => textos(sendWhatsApp).filter((t) => t.includes('Parei de tentar'));
    expect(avisos()).toEqual([]);
    vi.setSystemTime(AGORA + 41 * DIA);
    await refazerPassosDoAnual(); await refazerPassosDoAnual();
    expect(avisos()).toHaveLength(1);
    expect(avisos()[0]).toContain('Confira o Pix (Asaas)');
  });
});

describe('pagou e ficou sem liberar', () => {
  it.each(['pendente', 'expirado', 'pago'])('cobrança %s e paga no Asaas: libera uma vez, uma consulta', async (status) => {
    linha().status = status;
    if (status === 'pago') linha().pago_em = iso(AGORA);
    expect(await refazerPassosDoAnual()).toEqual({ liberadas: 1, pendentes: 0, refeitos: 0, erros: 0 });
    expect(eu().plano_expira_em).toBe(ATE);
    expect(vendasDoAnual()).toHaveLength(1);
    expect(asaas.vezes('GET /payments/pay_a1')).toBe(1);
    expect(await refazerPassosDoAnual()).toEqual(NADA);
    expect(enviarAvisoVendaCurto).toHaveBeenCalledTimes(1);
  });
  it('liberou, mas um passo falhou: a mesma cobrança não é refeita na mesma rodada', async () => {
    asaas.falhas = [{ inicio: 'DELETE /pix/automatic', erro: fora }];
    expect(await refazerPassosDoAnual()).toEqual({ liberadas: 1, pendentes: 0, refeitos: 0, erros: 0 });
    expect(asaas.vezes('DELETE')).toBe(1);
  });
  it('não paga: nada muda', async () => {
    asaas.pagamentos.get('pay_a1').status = 'PENDING';
    const antes = { ...linha(), consultado_em: iso(AGORA) };
    expect(await refazerPassosDoAnual()).toEqual(NADA);
    expect(linha()).toEqual(antes);
    expect(eu().plano_expira_em).toBe(PRAZO);
    expect(contratoAgora()).toBe('ativo');
  });
  it.each(['cancelado', 'reembolsado'])('%s: nem pergunta ao Asaas', async (status) => {
    linha().status = status;
    expect(await refazerPassosDoAnual()).toEqual(NADA);
    expect(asaas.chamadas).toEqual([]);
  });
  it('criada há mais de 3 dias: fora', async () => {
    vi.setSystemTime(AGORA + 3 * DIA);
    expect(await refazerPassosDoAnual()).toEqual(NADA);
    expect(asaas.chamadas).toEqual([]);
  });
  it('mais de 10 abertas: 10 por rodada, e a próxima começa pelas que faltaram', async () => {
    banco.tabelas.produto_cobrancas = [];
    for (let i = 0; i < 12; i++) {
      asaas.pagamentos.set(`pay_${i}`, { id: `pay_${i}`, status: 'PENDING', value: 564 });
      banco.poe('produto_cobrancas', cobranca({ id: `c${i}`, asaas_payment_id: `pay_${i}` }));
    }
    await refazerPassosDoAnual();
    expect(asaas.chamadas).toHaveLength(10);
    vi.setSystemTime(AGORA + 3_600_000);
    await refazerPassosDoAnual();
    expect(new Set(asaas.chamadas).size).toBe(12);
  });
  it('Asaas fora: não lança e não muda nada', async () => {
    asaas.falhas = [{ inicio: 'GET /payments', erro: fora }];
    expect(await refazerPassosDoAnual()).toEqual({ ...NADA, erros: 1 });
    expect(linha().liberado_em).toBeNull();
  });
});
