import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// obterBilling (cálculo do /admin/billing, lido também pelo resumo do aviso de venda): chamadas simultâneas dividem UMA
// varredura da Stripe; `forcar` ignora o cache de 60 s e só aceita uma varredura que NÃO começou antes da chamada (senão a
// venda que acabou de entrar ficaria de fora): espera a antiga acabar e abre uma nova, que as forçadas simultâneas dividem.
// Só o relógio (Date) é falso: o instante em que a varredura começa fica determinístico.

const h = vi.hoisted(() => ({
  chamadas: 0,
  liberar: [] as Array<() => void>,
  falhar: false,
}));

vi.mock('stripe', () => ({
  default: class {
    invoices = {
      list: vi.fn(async () => {
        h.chamadas++;
        await new Promise<void>((ok) => { h.liberar.push(ok); });
        if (h.falhar) { h.falhar = false; throw new Error('stripe fora'); }
        return { data: [], has_more: false };
      }),
    };
    subscriptions = { list: vi.fn(async () => ({ data: [], has_more: false })) };
  },
}));
vi.mock('../services/precoAnual', () => ({ resolverPrecoAnual: vi.fn(async () => '') }));
vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
const consulta = () => {
  const q: any = {
    select: () => q, eq: () => q, in: () => q, gt: () => q, gte: () => q, not: () => q, limit: () => q,
    range: async () => ({ data: [], error: null }),
    then: (ok: (v: unknown) => unknown) => ok({ data: [], count: 0, error: null }),
  };
  return q;
};
vi.mock('../utils/supabase', () => ({ supabase: { from: () => consulta() } }));
vi.mock('../utils/supabaseGerador', () => ({ supabaseGerador: { from: () => consulta() } }));

// Deixa a varredura andar até a Stripe ser chamada e libera a que está esperando.
const liberarUma = async () => {
  for (let i = 0; i < 50 && h.liberar.length === 0; i++) await new Promise((r) => setTimeout(r, 0));
  h.liberar.shift()?.();
};

type Mod = typeof import('../controllers/adminController');
let obterBilling: Mod['obterBilling'];

afterEach(() => { vi.useRealTimers(); });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-08T18:00:00Z'));
  h.chamadas = 0; h.liberar.length = 0; h.falhar = false;
  vi.resetModules();   // cache e promessa em voo são do módulo: cada teste começa limpo
  ({ obterBilling } = await import('../controllers/adminController'));
});

describe('obterBilling: promessa em voo e `forcar`', () => {
  it('duas chamadas simultâneas dividem a mesma varredura da Stripe', async () => {
    const a = obterBilling();
    const b = obterBilling();
    await liberarUma();
    const [ra, rb] = await Promise.all([a, b]);
    expect(h.chamadas).toBe(1);
    expect(ra).toBe(rb);
  });

  it('depois de pronto vale o cache de 60 s; `forcar` ignora o cache e calcula de novo', async () => {
    const primeira = obterBilling();
    await liberarUma(); await primeira;
    expect(h.chamadas).toBe(1);

    await obterBilling();                       // cache: nenhuma varredura nova
    expect(h.chamadas).toBe(1);

    const forcada = obterBilling({ forcar: true });
    await liberarUma(); await forcada;
    expect(h.chamadas).toBe(2);
  });

  it('`forcar` depois que a varredura em voo já começou: espera ela e devolve uma varredura NOVA (a venda de agora entra)', async () => {
    const emAndamento = obterBilling();
    for (let i = 0; i < 50 && h.chamadas < 1; i++) await new Promise((r) => setTimeout(r, 0));
    vi.setSystemTime(new Date('2026-12-08T18:00:00.005Z'));   // a venda entrou DEPOIS do início da varredura
    const forcada = obterBilling({ forcar: true });
    await liberarUma();                                       // a antiga termina
    const antiga = await emAndamento;
    await liberarUma();                                       // espera a nova chegar na Stripe e a libera
    const nova = await forcada;
    expect(nova).not.toBe(antiga);
    expect(h.chamadas).toBe(2);
  });

  it('forçadas simultâneas (mesmo instante) dividem UMA varredura só', async () => {
    const a = obterBilling({ forcar: true });
    const b = obterBilling({ forcar: true });
    await liberarUma();
    const [ra, rb] = await Promise.all([a, b]);
    expect(h.chamadas).toBe(1);
    expect(ra).toBe(rb);
  });

  it('várias forçadas depois do início da varredura em voo dividem a MESMA varredura nova', async () => {
    const emAndamento = obterBilling();
    for (let i = 0; i < 50 && h.chamadas < 1; i++) await new Promise((r) => setTimeout(r, 0));
    vi.setSystemTime(new Date('2026-12-08T18:00:00.005Z'));
    const f1 = obterBilling({ forcar: true });
    const f2 = obterBilling({ forcar: true });
    await liberarUma(); await emAndamento;
    await liberarUma();
    const [r1, r2] = await Promise.all([f1, f2]);
    expect(h.chamadas).toBe(2);
    expect(r1).toBe(r2);
  });

  it('erro da varredura antiga não derruba a forçada: ela abre a nova mesmo assim', async () => {
    h.falhar = true;
    const antiga = obterBilling();
    const verifica = expect(antiga).rejects.toThrow('stripe fora');
    for (let i = 0; i < 50 && h.chamadas < 1; i++) await new Promise((r) => setTimeout(r, 0));
    vi.setSystemTime(new Date('2026-12-08T18:00:00.005Z'));
    const forcada = obterBilling({ forcar: true });
    await liberarUma(); await verifica;
    await liberarUma();
    await expect(forcada).resolves.toBeTruthy();
    expect(h.chamadas).toBe(2);
  });

  it('erro não fica preso: a chamada seguinte tenta de novo', async () => {
    h.falhar = true;
    const ruim = obterBilling();
    const verifica = expect(ruim).rejects.toThrow('stripe fora');
    await liberarUma(); await verifica;

    const boa = obterBilling();
    await liberarUma();
    await expect(boa).resolves.toBeTruthy();
    expect(h.chamadas).toBe(2);
  });

  it('a resposta do /admin/billing (payload) continua com o mesmo formato', async () => {
    const p = obterBilling();
    await liberarUma();
    const r = await p;
    expect(Object.keys(r).sort()).toEqual(['cartaoEmails', 'cartaoUserIds', 'hojeCartao', 'payload']);
    expect(r.payload).toMatchObject({ moeda: 'BRL', assinantes_ativos: 0, assinantes_pix: 0 });
  });
});
