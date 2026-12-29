import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// O pacote foi pago e liberado, mas a função morreu antes de encerrar o adicional mensal. A reentrega do Asaas não refaz (e
// nunca recebe erro, que pausaria a fila): quem termina é a varredura do /cron/master, uma vez só.

const H = vi.hoisted(() => ({
  asaas: { criados: [] as any[], apagados: [] as string[], pagos: new Set<string>(), deleteFalha: false, juntar: null as any },
  cancelarCartao: vi.fn(),
  consultas: [] as string[],
}));

vi.mock('../utils/supabase', async () => {
  const { db, supabaseFalso } = await import('./helpers/dbFalso');
  return { supabase: { from: (t: string) => {
    H.consultas.push(t);
    const q = supabaseFalso.from(t);
    if (t !== 'asaas_webhook_events') return q;
    // Em produção `event_id` é único: é o que faz a reentrega parar em "evento repetido".
    const inserir = q.insert;
    q.insert = (linha: any) => (db[t].some((r) => r.event_id === linha.event_id)
      ? Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate key' } }) : inserir(linha));
    return q;
  } } };
});
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('../utils/mailer', () => ({ sendOpsAlert: vi.fn(async () => {}) }));
vi.mock('../services/agents/zapiClient', () => ({ sendWhatsApp: vi.fn(async () => {}), sendHuman: vi.fn(async () => {}) }));
vi.mock('../services/asaas/asaasClient', () => ({
  asaasHabilitado: () => true,
  AsaasError: class extends Error { constructor(public status: number, m: string) { super(m); } },
  asaasFetch: async (path: string, init?: any) => (path.startsWith('/pix/transactions/')
    ? { endToEndIdentifier: 'E12345678202612281500abcdefghijk' }
    : { ...(await (await import('./_pacoteBase')).asaasFalso(H.asaas)(path, init)), pixTransaction: 'tx_1' }),
}));
vi.mock('../services/produtos/adicionaisCartaoApp', async (original) => ({
  ...(await original<object>()), cancelarAdicionalCartao: (...a: unknown[]) => H.cancelarCartao(...a),
}));

import { db, falhas, semear } from './helpers/dbFalso';
import { DIA, assinante, estadoGravado, eventos, iso, ligar, ligarMensais, mensal, pacotePago, zerar } from './_pacoteBase';
import { sendOpsAlert } from '../utils/mailer';
import { processarWebhookAsaas } from '../services/asaas/asaasWebhookService';
import { refDaCobranca } from '../services/produtos/produtoPix';
import { refazerEfeitosDoPacote } from '../services/produtos/pacoteVarredura';

const MIN = 60_000;
const INICIO = Date.parse('2026-12-29T15:00:00Z');
const andar = (ms: number) => vi.setSystemTime(Date.now() + ms);
const marcador = (c: Record<string, any>) => estadoGravado(`pacote_efeitos:${c.id}`);
const alertas = () => vi.mocked(sendOpsAlert).mock.calls.map((c) => c[0]);
const nunca = () => new Promise<boolean>(() => {});

/** Assinante com um mensal no cartão e o Pix do pacote gerado, ainda não pago. */
function comprou() {
  const u = assinante();
  mensal(u.id, 'offgrid');
  return pacotePago(u.id, { status: 'pendente', pago_em: null, liberado_em: null, criado_em: iso(Date.now()) });
}
const entrega = (c: Record<string, any>, id: string, evento = 'PAYMENT_CONFIRMED') => processarWebhookAsaas({
  id, event: evento, payment: { id: c.asaas_payment_id, value: Number(c.valor), externalReference: refDaCobranca(c.produto, c.id, c.user_id) },
} as never);

/** A 1ª entrega libera e a função morre enquanto encerra o mensal: a promessa nunca volta. */
async function morreuNoMeio() {
  const c = comprou();
  H.cancelarCartao.mockImplementationOnce(nunca);
  void entrega(c, 'ev_1');
  await vi.waitFor(() => expect(H.cancelarCartao).toHaveBeenCalledTimes(1), { timeout: 20_000 });
  expect(c.liberado_em).toBeTruthy();
  expect(marcador(c)).toBeUndefined();
  return c;
}

beforeEach(() => {
  zerar(); ligar(); ligarMensais();
  vi.useFakeTimers({ toFake: ['Date'], now: INICIO });
  H.asaas.pagos.clear();
  H.cancelarCartao.mockReset().mockResolvedValue(true);
  vi.mocked(sendOpsAlert).mockReset().mockResolvedValue(undefined);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('a função morreu no meio dos efeitos', () => {
  it('a reentrega do mesmo evento responde sem refazer; a varredura termina uma vez; a seguinte não faz nada', async () => {
    const c = await morreuNoMeio();
    expect(await entrega(c, 'ev_1')).toEqual({ tratado: false, motivo: 'evento repetido' });
    expect(H.cancelarCartao).toHaveBeenCalledTimes(1);

    andar(11 * MIN);
    expect(await refazerEfeitosDoPacote()).toEqual({ pendentes: 1, refeitos: 1, esgotados: 0, erros: 0 });
    expect(H.cancelarCartao).toHaveBeenCalledTimes(2);
    expect(H.cancelarCartao.mock.calls[1][1]).toEqual({ userId: c.user_id, item: 'offgrid' });
    expect(marcador(c)).toBeTruthy();
    expect(estadoGravado('pix_e2e:E12345678202612281500:97')).toMatchObject({ user_id: c.user_id, pacote: c.id });
    expect(eventos('pago')).toHaveLength(1);

    andar(60 * MIN);
    expect(await refazerEfeitosDoPacote()).toEqual({ pendentes: 0, refeitos: 0, esgotados: 0, erros: 0 });
    expect(H.cancelarCartao).toHaveBeenCalledTimes(2);
    expect(alertas()).toEqual([]);
  });

  it('segundo evento com os efeitos em andamento, ou já mortos: responde certo, sem erro ao Asaas e sem mexer', async () => {
    const c = await morreuNoMeio();
    expect(await entrega(c, 'ev_2', 'PAYMENT_RECEIVED')).toEqual({ tratado: true, motivo: 'produto ja liberado' });
    andar(7 * MIN);
    expect(await entrega(c, 'ev_3', 'PAYMENT_RECEIVED')).toEqual({ tratado: true, motivo: 'produto ja liberado' });
    expect(H.cancelarCartao).toHaveBeenCalledTimes(1);
  });

  it('cinco tentativas mortas: um alerta só, e para de tentar', async () => {
    const c = await morreuNoMeio();
    H.cancelarCartao.mockImplementation(nunca);
    for (let n = 2; n <= 5; n++) {
      andar(60 * MIN);
      void refazerEfeitosDoPacote();
      await vi.waitFor(() => expect(H.cancelarCartao).toHaveBeenCalledTimes(n), { timeout: 20_000 });
    }
    expect(alertas()).toEqual([]);
    andar(60 * MIN);
    expect((await refazerEfeitosDoPacote()).esgotados).toBe(1);
    for (let i = 0; i < 3; i++) { andar(60 * MIN); expect((await refazerEfeitosDoPacote()).pendentes).toBe(0); }
    expect(H.cancelarCartao).toHaveBeenCalledTimes(5);
    expect(alertas()).toEqual(['Pacote pago: confira a renovação do adicional mensal']);
    expect(vi.mocked(sendOpsAlert).mock.calls[0][1]).toContain(c.id);
  });

  it('o e-mail do alerta falhou: tenta de novo na rodada seguinte', async () => {
    const c = pacotePago(assinante().id);
    for (let n = 0; n < 5; n++) semear('system_state', { key: `pacote_efeitos_vez:${c.id}:${n}`, value: { em: iso(Date.now() - 60 * MIN) } });
    vi.mocked(sendOpsAlert).mockRejectedValueOnce(new Error('fora'));
    for (let i = 0; i < 3; i++) await refazerEfeitosDoPacote();
    expect(sendOpsAlert).toHaveBeenCalledTimes(2);
  });
});

describe('a rodada', () => {
  it('sem pacote vendido: uma consulta ao banco e mais nada', async () => {
    H.consultas.length = 0;
    expect(await refazerEfeitosDoPacote()).toEqual({ pendentes: 0, refeitos: 0, esgotados: 0, erros: 0 });
    expect(H.consultas).toEqual(['produto_cobrancas']);
  });

  it('com a chave desligada também termina o que foi pago', async () => {
    const u = assinante();
    mensal(u.id, 'offgrid');
    const c = pacotePago(u.id);
    delete process.env.PACOTE_FERRAMENTAS_LIGADO;
    expect((await refazerEfeitosDoPacote()).refeitos).toBe(1);
    expect(marcador(c)).toBeTruthy();
  });

  it('só entra o pacote pago, de 10 minutos a 40 dias atrás', async () => {
    const id = assinante().id;
    const em = (ms: number) => iso(Date.now() - ms);
    const dentro = [pacotePago(id, { liberado_em: em(11 * MIN) }), pacotePago(id, { liberado_em: em(39 * DIA) })];
    const fora = [
      pacotePago(id, { liberado_em: em(9 * MIN) }), pacotePago(id, { liberado_em: em(41 * DIA) }), pacotePago(id, { status: 'reembolsado' }),
      pacotePago(id, { produto: 'offgrid' }), pacotePago(id, { status: 'pendente', liberado_em: null }),
    ];
    expect((await refazerEfeitosDoPacote()).refeitos).toBe(2);
    expect(dentro.map((c) => !!marcador(c))).toEqual([true, true]);
    expect(fora.some((c) => marcador(c))).toBe(false);
  });

  it('dez por rodada, e nenhuma começa depois de 45 segundos', async () => {
    for (let i = 0; i < 12; i++) pacotePago(assinante().id);
    expect(await refazerEfeitosDoPacote()).toMatchObject({ pendentes: 12, refeitos: 10 });
    expect(await refazerEfeitosDoPacote()).toMatchObject({ pendentes: 2, refeitos: 2 });

    for (let i = 0; i < 3; i++) { const u = assinante(); mensal(u.id, 'offgrid'); pacotePago(u.id); }
    H.cancelarCartao.mockImplementation(async () => { andar(46_000); return true; });
    expect(await refazerEfeitosDoPacote()).toMatchObject({ pendentes: 3, refeitos: 1 });
  });

  it('banco fora: não lança', async () => {
    pacotePago(assinante().id);
    falhas.tabelaInstavel.add('system_state');
    expect((await refazerEfeitosDoPacote()).erros).toBe(1);
    falhas.tabelaInstavel.add('produto_cobrancas');
    expect((await refazerEfeitosDoPacote()).erros).toBe(1);
    expect(db.system_state).toHaveLength(0);
  });
});
