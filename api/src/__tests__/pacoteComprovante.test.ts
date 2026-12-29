import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Comprovante do pacote de ferramentas no WhatsApp: não vira mês nem pagamento parcial, e quem confirma é o Asaas. Conta sem
// cobrança do pacote segue como sempre foi.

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
vi.mock('../services/agentes5040/planilhaBonus', () => ({ tentarBonusPosPagamento: vi.fn(async () => {}) }));
vi.mock('../utils/ofertaCupom', () => ({ ofertaCupomAtiva: async () => null, bolhasOferta: () => [], resumoOfertaParaPrompt: () => '', LINK_ASSINATURA: '' }));
const ia = vi.hoisted(() => ({ criar: vi.fn() }));
vi.mock('../utils/anthropicClient', () => ({ novoAnthropic: () => ({ messages: { create: ia.criar } }) }));

import { banco } from './_bancoFalso';
import { AGORA, AsaasErrorFalso, C1, C2, DIA, EMAIL, PRAZO, U1, U2, asaas, cenario, cobranca, estado, eu, iso, linha, pagar, relogio, semAmbiente, usuario } from './_anualPixFake';
import { aplicarPagamentoPix, chaveE2e, tryProcessAbandonedPixComprovante, tryProcessPixComprovante } from '../services/agents/whatsapp/pixComprovanteService';
import '../services/produtos/pacoteEntrada'; // o código a carrega sob demanda: aqui ela entra antes, fora do tempo do primeiro teste
import { refDaCobranca, tratarWebhookProduto } from '../services/produtos/produtoPix';
import { sendHuman } from '../services/agents/zapiClient';
import { sendOpsAlert } from '../utils/mailer';

const LIBERADO = 'Recebi seu comprovante do pacote de ferramentas. O banco já confirmou o pagamento e as ferramentas estão liberadas no app.';
const CONFERINDO = 'Recebi seu comprovante do pacote de ferramentas, mas ainda não tenho a confirmação do banco sobre esse pagamento. Já avisei a equipe para conferir.';
const OUTRO_E2E = 'E99999999202612281500abcdefghijk';
const TEL = '5534999990000';

const confirmarAoCliente = vi.fn(async () => {});
const mandar = (valor: number, o: Record<string, any> = {}) => aplicarPagamentoPix({
  user: (o.user ?? usuario()) as never, cleanPhone: o.tel ?? TEL, originInstance: 'solardoc', via: 'teste', confirmar: confirmarAoCliente, statusThiago: () => 'ok',
  pag: { valor, data: '2026-12-28', e2eKey: chaveE2e('e2e' in o ? o.e2e : asaas.e2e, valor), dedupKey: `pix_dedup:${valor}:${o.dedup ?? 1}`, txid: null, modo: 'cheio' } as never,
});
const aoCliente = () => vi.mocked(sendHuman).mock.calls.map((c) => c[1].join(' '));
const alertas = () => vi.mocked(sendOpsAlert).mock.calls.map((c) => c[0]);
const SEM_PAGAMENTO = 'Pacote de ferramentas: comprovante sem pagamento confirmado';
const SEGUNDO_PIX = 'Pacote de ferramentas: possível segundo Pix';
const nadaCreditado = () => {
  expect(eu().plano_expira_em).toBe(PRAZO);
  expect(estado(`pix_credito:${U1}`)).toBeUndefined();
  expect(banco.linhas('system_state').some((r) => String(r.key).startsWith('pix_dedup'))).toBe(false);
  expect(confirmarAoCliente).not.toHaveBeenCalled();
};

/** Só o pacote na conta, com o pagamento dele no Asaas. */
function pacote(valor: number, o: Record<string, any> = {}, deixar = false) {
  if (!deixar) banco.tabelas.produto_cobrancas = [];
  const c = cobranca({ produto: 'pacote-ferramentas', valor, asaas_payment_id: 'pay_p1', ...o });
  banco.poe('produto_cobrancas', c);
  asaas.pagamentos.set(c.asaas_payment_id, { id: c.asaas_payment_id, status: 'PENDING', value: valor, pixTransaction: 'tx_1' });
  if (c.liberado_em) pagar(c.asaas_payment_id, valor);
}
const liberado = (ms = 60_000) => ({ status: 'pago', pago_em: iso(AGORA - ms), liberado_em: iso(AGORA - ms) });

beforeEach(() => { relogio(); vi.clearAllMocks(); cenario(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); semAmbiente(); });

describe('a conta tem cobrança do pacote com este valor', () => {
  it('97 já liberado: confirma ao cliente, uma vez, e não credita mês', async () => {
    pacote(97, liberado());
    for (let i = 0; i < 2; i++) expect(await mandar(97)).toEqual({ resultado: 'duplicado', venc: null, total: 0, restante: 0, anual: true });
    expect(vi.mocked(sendHuman).mock.calls).toEqual([[TEL, [LIBERADO], 'solardoc', { maxBolhas: 1 }]]);
    expect(alertas()).toEqual([]);
    nadaCreditado();
  });

  it('77 pendente e pago no Asaas: libera pelo caminho do webhook e confirma', async () => {
    pacote(77);
    pagar('pay_p1', 77);
    await mandar(77);
    expect(linha()).toMatchObject({ status: 'pago', liberado_em: expect.any(String) });
    expect(estado(`pacote_efeitos:${C1}`)).toBeTruthy();
    expect(aoCliente()).toEqual([LIBERADO]);
    expect(alertas()).toEqual([]);
    nadaCreditado();
  });

  it('57 pendente e não pago: avisa que está conferindo e alerta a operação uma vez por cobrança', async () => {
    pacote(57);
    await mandar(57); await mandar(57);
    expect(aoCliente()).toEqual([CONFERINDO]);
    await mandar(57, { e2e: OUTRO_E2E });
    expect(alertas()).toEqual([SEM_PAGAMENTO]);
    expect(linha().liberado_em).toBeNull();
    nadaCreditado();
    pagar('pay_p1', 57);
    await mandar(57);
    expect(aoCliente()).toEqual([CONFERINDO, CONFERINDO, LIBERADO]);
  });

  it.each([47, 17])('escada própria, R$ %i: também casa', async (valor) => {
    pacote(valor);
    pagar('pay_p1', valor);
    await mandar(valor);
    expect(linha().liberado_em).toBeTruthy();
    expect(aoCliente()).toEqual([LIBERADO]);
    nadaCreditado();
  });

  it('valor pago no Asaas diferente do cobrado: não libera', async () => {
    pacote(97);
    pagar('pay_p1', 57);
    await mandar(97);
    expect(linha().liberado_em).toBeNull();
    expect(aoCliente()).toEqual([CONFERINDO]);
  });

  it('já liberado e chega outro Pix igual: alerta de segundo pagamento, nada a mais', async () => {
    pacote(97, liberado());
    await mandar(97);
    await mandar(97, { e2e: OUTRO_E2E }); await mandar(97, { e2e: OUTRO_E2E });
    expect(aoCliente()).toEqual([LIBERADO, CONFERINDO]);
    expect(alertas()).toEqual([SEGUNDO_PIX]);
    nadaCreditado();
  });

  it('Asaas fora: pendente fica em conferência; já liberado continua confirmado', async () => {
    asaas.falhas = [{ inicio: 'GET /payments', erro: new AsaasErrorFalso(503, 'fora') }];
    pacote(97);
    await mandar(97);
    expect(alertas()).toEqual([SEM_PAGAMENTO]);
    pacote(77, { id: C2, asaas_payment_id: 'pay_p2', ...liberado() }, true);
    await mandar(77);
    expect(aoCliente()).toEqual([CONFERINDO, LIBERADO]);
    nadaCreditado();
  });

  it('a mensagem não saiu: o mesmo comprovante tenta de novo', async () => {
    pacote(97, liberado());
    vi.mocked(sendHuman).mockRejectedValueOnce(new Error('linha fora'));
    await mandar(97); await mandar(97);
    expect(sendHuman).toHaveBeenCalledTimes(2);
  });

  it('nem telefone, nem e-mail, nem CPF em log, chave ou alerta', async () => {
    pacote(97);
    asaas.falhas = [{ inicio: 'GET /payments', erro: new AsaasErrorFalso(503, 'fora') }];
    await mandar(97, { e2e: null });
    const tudo = JSON.stringify([
      ...(['log', 'info', 'warn', 'error'] as const).map((m) => vi.mocked(console[m]).mock.calls),
      banco.linhas('system_state'), vi.mocked(sendOpsAlert).mock.calls,
    ]);
    for (const dado of [TEL, '34999990000', 'cliente@teste.com', '52998224725']) expect(tudo).not.toContain(dado);
  });
});

describe('pacote no preço da mensalidade (R$ 67): só com o código do mesmo Pix', () => {
  const virouMensalidade = async (o: Record<string, any>) => {
    expect(await mandar(67, o)).toMatchObject({ resultado: 'liberou' });
    expect(eu().plano_expira_em).not.toBe(PRAZO);
    expect(confirmarAoCliente).toHaveBeenCalledTimes(1);
    expect(alertas()).toEqual([]);
    expect(sendHuman).not.toHaveBeenCalled();
  };
  it.each([['sem código', null], ['com outro código', OUTRO_E2E]])('pendente e comprovante %s: credita o mês, nenhum alerta do pacote', async (_nome, e2e) => {
    pacote(67);
    await virouMensalidade({ e2e });
    expect(linha().liberado_em).toBeNull();
  });
  it.each([['sem código', null], ['com outro código', OUTRO_E2E]])('liberado e comprovante %s: credita o mês', async (_nome, e2e) => {
    pacote(67, liberado());
    await virouMensalidade({ e2e });
  });
  it('Asaas fora, sem como comparar o código: credita o mês', async () => {
    pacote(67, liberado());
    asaas.falhas = [{ inicio: 'GET /payments', erro: new AsaasErrorFalso(503, 'fora') }];
    await virouMensalidade({});
  });
  it('liberado e comprovante com o mesmo código: confirma o pacote, nenhum mês', async () => {
    pacote(67, liberado());
    await mandar(67);
    expect(aoCliente()).toEqual([LIBERADO]);
    expect(alertas()).toEqual([]);
    nadaCreditado();
  });
  it('pendente, pago no Asaas e com o mesmo código: libera o pacote, nenhum mês', async () => {
    pacote(67);
    pagar('pay_p1', 67);
    await mandar(67);
    expect(linha().liberado_em).toBeTruthy();
    expect(aoCliente()).toEqual([LIBERADO]);
    nadaCreditado();
  });
  it('R$ 97 pendente sem código segue no trilho do pacote', async () => {
    pacote(97);
    await mandar(97, { e2e: null });
    expect(aoCliente()).toEqual([CONFERINDO]);
    expect(alertas()).toEqual([SEM_PAGAMENTO]);
    nadaCreditado();
  });
});

describe('sem cobrança do pacote que case: igual a hoje', () => {
  const comoHoje = async () => {
    expect(await mandar(97)).toMatchObject({ resultado: 'liberou' });
    expect(eu().plano_expira_em).not.toBe(PRAZO);
    expect(confirmarAoCliente).toHaveBeenCalledTimes(1);
    expect(sendHuman).not.toHaveBeenCalled();
    expect(asaas.vezes('GET /payments/pay_p1')).toBe(0);
  };
  it('nenhuma cobrança: 97 credita o mês e 57 fica parcial', async () => {
    banco.tabelas.produto_cobrancas = [];
    expect(await mandar(57)).toMatchObject({ resultado: 'parcial', restante: 10 });
    banco.tabelas.system_state = [];
    vi.clearAllMocks();
    await comoHoje();
  });
  it.each([
    ['de outro valor', 77, {}],
    ['de outra conta', 97, { user_id: 'outra' }],
    ['de outro produto', 97, { produto: 'offgrid' }],
    ['com mais de 40 dias', 97, { criado_em: iso(AGORA - 41 * DIA) }],
    ['liberada há mais de 7 dias', 97, { criado_em: iso(AGORA - 9 * DIA), ...liberado(8 * DIA) }],
    ['cancelada', 97, { status: 'cancelado' }],
  ])('só uma cobrança %s', async (_nome, valor, o) => {
    pacote(valor, o);
    await comoHoje();
  });
  it('não deu para ler as cobranças', async () => {
    pacote(97, liberado());
    banco.falhas['produto_cobrancas.select'] = { erro: { message: 'fora' } };
    await comoHoje();
  });
});

describe('o código do Pix fica guardado', () => {
  const codigo = (valor: number, e2e = asaas.e2e) => estado(chaveE2e(e2e, valor)!);
  const contaB = () => banco.linhas('users').find((u) => u.id === U2)!;
  const foto = (valor: number) => ia.criar.mockResolvedValue({ content: [{ type: 'text', text: JSON.stringify({
    is_comprovante: true, valor, recebedor_nome: 'Aioros Group Ltda', recebedor_documento: '63636043000188', data: '2026-12-28', id_transacao: asaas.e2e,
  }) }] });
  const deOutroNumero = (email: string) => tryProcessAbandonedPixComprovante('5534988887777', { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' }, 'solardoc', email);

  /** O Asaas avisa o pagamento; ninguém mandou comprovante. */
  const pagouSemComprovante = async (valor: number) => {
    pacote(valor);
    pagar('pay_p1', valor);
    await tratarWebhookProduto('PAYMENT_RECEIVED', { id: 'pay_p1', value: valor, externalReference: refDaCobranca('pacote-ferramentas', C1, U1) });
    expect(linha().liberado_em).toBeTruthy();
  };

  it.each([97, 67])('R$ %i pago pelo webhook, sem comprovante: B não credita com ele, e depois A recebe a confirmação', async (valor) => {
    await pagouSemComprovante(valor);
    expect(codigo(valor)).toMatchObject({ user_id: U1, pacote: C1 });
    const b = usuario({ id: U2, email: 'b@teste.com', whatsapp: '34988887777' });
    banco.poe('users', b);
    expect(await mandar(valor, { user: b, tel: '5534988887777', dedup: 2 })).toEqual({ resultado: 'duplicado', venc: null, total: 0, restante: 0 });
    expect(contaB().plano_expira_em).toBe(PRAZO);
    expect(estado(`pix_credito:${U2}`)).toBeUndefined();
    asaas.falhas = [{ inicio: 'GET /payments', erro: new AsaasErrorFalso(503, 'fora') }]; // o código guardado basta
    expect(await mandar(valor)).toMatchObject({ resultado: 'duplicado', anual: true });
    expect(aoCliente()).toEqual([LIBERADO]);
    expect(alertas()).toEqual([]);
    expect(eu().plano_expira_em).toBe(PRAZO);
  });
  it('pago pelo webhook, e o primeiro comprovante de A vem de um número que não é o dela: confirma, não vira "já usado"', async () => {
    await pagouSemComprovante(97);
    foto(97);
    for (let i = 0; i < 2; i++) expect(await deOutroNumero(EMAIL)).toBe(true);
    expect(aoCliente()).toEqual([LIBERADO]);
    expect(alertas()).toEqual([]);
    nadaCreditado();
  });
  it('R$ 97 pendente e não confirmado: o código fica livre para o débito automático', async () => {
    pacote(97);
    await mandar(97);
    expect(codigo(97)).toBeUndefined();
    expect(aoCliente()).toEqual([CONFERINDO]);
    expect(alertas()).toEqual([SEM_PAGAMENTO]);
  });
  it('já liberado e chega outro Pix igual: o código do outro também fica livre', async () => {
    pacote(97, liberado());
    await mandar(97, { e2e: OUTRO_E2E });
    expect(codigo(97, OUTRO_E2E)).toBeUndefined();
    expect(alertas()).toEqual([SEGUNDO_PIX]);
  });
  it('o comprovante do pacote da conta A, mandado pela conta B, não credita mês em B', async () => {
    pacote(97, liberado());
    const b = usuario({ id: U2, email: 'b@teste.com', whatsapp: '34988887777' });
    banco.poe('users', b);
    await mandar(97);
    expect(codigo(97)).toMatchObject({ user_id: U1 });
    expect(await mandar(97, { user: b, tel: '5534988887777', dedup: 2 })).toEqual({ resultado: 'duplicado', venc: null, total: 0, restante: 0 });
    expect(contaB().plano_expira_em).toBe(PRAZO);
    expect(estado(`pix_credito:${U2}`)).toBeUndefined();
    expect(confirmarAoCliente).not.toHaveBeenCalled();
    expect(aoCliente()).toEqual([LIBERADO]);
  });
  it('reenvio pela própria conta: a mesma resposta, sem alerta', async () => {
    pacote(97, liberado());
    for (let i = 0; i < 3; i++) expect(await mandar(97)).toMatchObject({ resultado: 'duplicado', anual: true });
    expect(aoCliente()).toEqual([LIBERADO]);
    expect(alertas()).toEqual([]);
    nadaCreditado();
  });
  it('reenvio pela própria conta, de um número que não é o dela: não vira "comprovante já usado"', async () => {
    pacote(77);
    foto(77);
    for (let i = 0; i < 2; i++) expect(await deOutroNumero(EMAIL)).toBe(true);
    expect(aoCliente()).toEqual([CONFERINDO]);
    pagar('pay_p1', 77);
    expect(await deOutroNumero(EMAIL)).toBe(true);
    expect(aoCliente()).toEqual([CONFERINDO, LIBERADO]);
    expect(alertas()).toEqual([SEM_PAGAMENTO]);
    nadaCreditado();
  });
  it('de número desconhecido e com o e-mail da conta B: segue barrado como código já usado', async () => {
    pacote(97, liberado());
    banco.poe('users', usuario({ id: U2, email: 'b@teste.com', whatsapp: null }));
    await mandar(97);
    foto(97);
    await deOutroNumero('b@teste.com');
    expect(contaB().plano_expira_em).toBe(PRAZO);
    expect(aoCliente().filter((t) => t === LIBERADO)).toHaveLength(1);
  });
  it('R$ 67 que não é do pacote: nada fica guardado por ele e a mensalidade credita', async () => {
    pacote(67);
    expect(await mandar(67, { e2e: null })).toMatchObject({ resultado: 'liberou' });
    expect(banco.linhas('system_state').some((r) => /^(pix_e2e|pacote_)/.test(String(r.key)))).toBe(false);
    cenario(); vi.clearAllMocks();
    pacote(67);
    expect(await mandar(67, { e2e: OUTRO_E2E })).toMatchObject({ resultado: 'liberou' }); // guardado pelo pacote, aqui daria "duplicado"
    expect(alertas()).toEqual([]);
  });
  it('a liberação não conseguiu guardar o código: libera e termina os outros efeitos', async () => {
    banco.falhas['system_state.insert'] = { erro: { message: 'fora' }, uma: true, pular: 1 }; // a 1ª gravação é a da vez
    await pagouSemComprovante(77);
    expect(codigo(77)).toBeUndefined();
    expect(estado(`pacote_efeitos:${C1}`)).toBeTruthy();
    await mandar(77);
    expect(aoCliente()).toEqual([LIBERADO]);
  });
});

describe('quem paga a assinatura no cartão', () => {
  const foto = (over: Record<string, any> = {}) => ia.criar.mockResolvedValue({ content: [{ type: 'text', text: JSON.stringify({
    is_comprovante: true, valor: 97, recebedor_nome: 'Aioros Group Ltda', recebedor_documento: '63636043000188', data: '2026-12-28', id_transacao: asaas.e2e, ...over,
  }) }] });
  const enviar = () => tryProcessPixComprovante({ id: U1, email: 'cliente@teste.com', plano: 'ilimitado' }, { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' }, TEL, 'solardoc', '');
  beforeEach(() => { eu().plano_expira_em = null; foto(); });
  const seguiuComoHoje = async () => {
    expect(await enviar()).toBe(false);
    expect(sendHuman).not.toHaveBeenCalled();
    expect(eu().plano_expira_em).toBeNull();
  };

  it('com o pacote liberado: a resposta certa, sem mexer no plano', async () => {
    pacote(97, liberado());
    expect(await enviar()).toBe(true);
    expect(aoCliente()).toEqual([LIBERADO]);
    expect(eu().plano_expira_em).toBeNull();
  });
  it('sem cobrança do pacote: nem lê a imagem', async () => {
    banco.tabelas.produto_cobrancas = [];
    await seguiuComoHoje();
    expect(ia.criar).not.toHaveBeenCalled();
  });
  it('comprovante de outro valor ou de outro recebedor: segue o fluxo de sempre', async () => {
    pacote(97, liberado());
    foto({ valor: 67 });
    await seguiuComoHoje();
    foto({ recebedor_nome: 'Outra Loja', recebedor_documento: '1' });
    await seguiuComoHoje();
  });
});
