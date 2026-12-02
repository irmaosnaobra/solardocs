import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Dependências REAIS do Trello do backup (`backupContratoTrelloDeps.ts`), com `fetch` simulado: nada sai para a rede. Dados inventados.
// Não depende do parser de URL: só confere pedaços do texto da URL que o código monta.

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabaseGerador', () => ({ geradorComServiceKey: false, supabaseGerador: {} }));
vi.mock('../utils/supabase', () => ({ supabase: {} }));

import { criarTrelloReal, criarLimitador, LIMITES_TRELLO } from '../services/gerador/backupContratoTrelloDeps';
import { montarManifesto, type DepsBackup } from '../services/gerador/backupContrato';
import { lerTrello, type DepsTrello } from '../services/gerador/backupContratoLinha';

const KEY = 'chave-falsa-de-teste-123';
const TOKEN = 'token-falso-de-teste-456';
const ID = Math.floor(Date.parse('2026-11-17T15:00:00Z') / 1000).toString(16).padStart(8, '0') + 'a'.repeat(16);
const BOARD = '678a89a047242f02d443f8e0';

type Resp = { ok: boolean; status: number; json: () => Promise<unknown>; text: () => Promise<string> };
const resposta = (corpo: unknown, ok = true, status = 200): Resp => ({ ok, status, json: async () => corpo, text: async () => JSON.stringify(corpo) });

let fetchMock: ReturnType<typeof vi.fn>;
let trello: DepsTrello;   // cada teste tem o seu limitador: nada de fila de um teste cai no outro
let logs: string[];
beforeEach(() => {
  process.env.TRELLO_KEY = KEY;
  process.env.TRELLO_TOKEN = TOKEN;
  delete process.env.TRELLO_BOARD_ID;
  fetchMock = vi.fn();
  trello = criarTrelloReal(criarLimitador(LIMITES_TRELLO.simultaneas, LIMITES_TRELLO.porSegundo));
  vi.stubGlobal('fetch', fetchMock);
  logs = [];
  for (const m of ['log', 'error', 'warn', 'info'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')); });
});
afterEach(async () => {
  delete process.env.TRELLO_KEY;
  delete process.env.TRELLO_TOKEN;
  vi.useRealTimers();
  await new Promise<void>((ok) => setTimeout(ok, 20));   // deixa terminar o que sobrou de chamadas em andamento
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('id de card inválido nunca chega à URL', () => {
  it('recusa antes de qualquer chamada', async () => {
    for (const ruim of ['../../members/me', 'ABC', ID.toUpperCase(), `${ID}x`, `${ID}/attachments`, '', '12345678901234567890123?', 'a'.repeat(23)]) {
      await expect(trello.cartao(ruim), ruim).rejects.toThrow(/^trello$/);
      await expect(trello.acoes(ruim), ruim).rejects.toThrow(/^trello$/);
      await expect(trello.anexos(ruim), ruim).rejects.toThrow(/^trello$/);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('id válido: a URL leva só o caminho esperado (GET), com a chave só na query', async () => {
    fetchMock.mockResolvedValue(resposta({ idList: 'L1', labels: [{ name: 'Cemig' }] }));
    await expect(trello.cartao(ID)).resolves.toEqual({ idList: 'L1', etiquetas: ['Cemig'] });
    const [url, init] = fetchMock.mock.calls[0] as [string, { method: string }];
    expect(url.startsWith(`https://api.trello.com/1/cards/${ID}?`)).toBe(true);
    expect(init.method).toBe('GET');
  });
});

describe('listas do quadro: inclui as arquivadas', () => {
  it('lê /boards/{id}/lists com filter=all e o card de lista arquivada ainda dá J = Liberado', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes(`/boards/${BOARD}/lists?`)) {
        // Só com filter=all a API devolve a lista arquivada; sem ele, só as abertas.
        return resposta(url.includes('filter=all') ? [{ id: 'LB', name: 'Montagem' }, { id: 'LA', name: 'VISTORIA LIBERADA - NOV' }] : [{ id: 'LB', name: 'Montagem' }]);
      }
      if (url.includes(`/cards/${ID}/actions`)) return resposta([]);
      if (url.includes(`/cards/${ID}/attachments`)) return resposta([]);
      if (url.includes(`/cards/${ID}?`)) return resposta({ idList: 'LA', labels: [] });
      return resposta({}, false, 404);
    });
    const deps = depsMinimas();
    const m = await montarManifesto(deps);
    const c = m.clientes[0];
    expect(c.trello?.lista).toBe('VISTORIA LIBERADA - NOV');
    expect(c.trello?.trello_erro).toBeUndefined();
    expect(c.linha_planilha?.J).toBe('Liberado');
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('filter=all') && String(u).includes('fields=name'))).toBe(true);
  });
});

describe('o motivo do erro é descartado', () => {
  it('resposta com erro: nenhum texto da resposta, chave, token ou URL chega ao resultado', async () => {
    fetchMock.mockResolvedValue(resposta({ message: `invalid token ${TOKEN} key ${KEY} https://api.trello.com/1/cards/${ID}?key=${KEY}` }, false, 401));
    await expect(trello.cartao(ID)).rejects.toThrow(/^trello$/);
    const lido = await lerTrello(trello, async () => new Map(), ID);
    expect(lido.trello_erro).toBe(true);
    const tudo = JSON.stringify(lido) + logs.join('\n');
    for (const proibido of [KEY, TOKEN, 'invalid', 'api.trello.com', '401']) expect(tudo).not.toContain(proibido);
  });

  it('falha de rede com a URL na mensagem: sobe só "trello"', async () => {
    fetchMock.mockRejectedValue(new Error(`fetch failed https://api.trello.com/1/cards/${ID}?key=${KEY}&token=${TOKEN}`));
    const erro = await trello.anexos(ID).catch((e: Error) => e);
    expect((erro as Error).message).toBe('trello');
    expect(JSON.stringify(erro)).not.toContain(TOKEN);
  });

  it('corpo que não é JSON, sem credencial ou lista torta: erro sem detalhe', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError(`Unexpected token ${TOKEN}`); }, text: async () => '' });
    await expect(trello.cartao(ID)).rejects.toThrow(/^trello$/);
    fetchMock.mockResolvedValue(resposta({ nao: 'e lista' }));
    await expect(trello.acoes(ID)).rejects.toThrow(/^trello$/);
    await expect(trello.quadro()).rejects.toThrow(/^trello$/);
    delete process.env.TRELLO_TOKEN;
    fetchMock.mockClear();
    await expect(trello.cartao(ID)).rejects.toThrow(/^trello$/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(trello.ativo()).toBe(false);
  });
});

describe('tempo limite de 10 s por chamada', () => {
  it('chamada que nunca responde é abortada em 10 s e vira erro', async () => {
    vi.useFakeTimers();
    let inicio = 0;
    fetchMock.mockImplementation((_u: string, init: { signal: AbortSignal }) => new Promise((_ok, falha) => {
      inicio = Date.now();
      init.signal.addEventListener('abort', () => falha(new Error(`abortada ${TOKEN}`)));
    }));
    const p = trello.cartao(ID).catch((e: Error) => e);
    let acabou = false;
    void p.then(() => { acabou = true; });
    // Folga para a janela de taxa de chamadas de testes anteriores (o limitador é um só no módulo): depois dela a chamada começa.
    await vi.advanceTimersByTimeAsync(1100);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(inicio + LIMITES_TRELLO.timeoutMs - 1 - Date.now());
    expect(acabou).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(((await p) as Error).message).toBe('trello');
  });
});

describe('fila: simultâneas e taxa', () => {
  it('nunca passa de 4 em andamento, nem quando os lugares passam de mão em mão', async () => {
    const limitar = criarLimitador(4, 1000);
    let ativas = 0;
    let maximo = 0;
    const liberar: Array<() => void> = [];
    const tarefas = Array.from({ length: 25 }, () => limitar(async () => {
      ativas++;
      maximo = Math.max(maximo, ativas);
      await new Promise<void>((ok) => liberar.push(ok));
      ativas--;
    }));
    // Libera de uma em uma e em rajadas, para provocar a corrida entre soltar e pegar o lugar.
    let terminou = false;
    void Promise.all(tarefas).then(() => { terminou = true; });
    for (let rodada = 0; !terminou && rodada < 5000; rodada++) {
      await new Promise<void>((ok) => setImmediate(ok));
      const n = rodada % 3 === 0 ? liberar.length : 1;
      for (let k = 0; k < n; k++) liberar.shift()?.();
    }
    await Promise.all(tarefas);
    expect(maximo).toBe(4);
    expect(ativas).toBe(0);
  });

  it('o limite de simultâneas do Trello é 4, e o de taxa 8 por segundo', () => {
    expect(LIMITES_TRELLO).toMatchObject({ simultaneas: 4, porSegundo: 8, timeoutMs: 10_000 });
  });

  it('no máximo 8 inícios em qualquer janela de 1 s', async () => {
    vi.useFakeTimers();
    const limitar = criarLimitador(100, LIMITES_TRELLO.porSegundo);
    const inicios: number[] = [];
    const tarefas = Array.from({ length: 30 }, () => limitar(async () => { inicios.push(Date.now()); }));
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all(tarefas);
    expect(inicios).toHaveLength(30);
    for (const t of inicios) expect(inicios.filter((x) => x >= t && x < t + 1000).length).toBeLessThanOrEqual(8);
    expect(inicios[inicios.length - 1] - inicios[0]).toBeGreaterThanOrEqual(2000);   // 30 pedidos a 8 por segundo não cabem em menos de 3 s
  });
});

/** Dependências mínimas: um cliente com card do Trello, usando o `trelloReal` com o `fetch` simulado. */
function depsMinimas(): DepsBackup {
  return {
    registros: async () => [{ codigo: '#0067', card: 1814, por: 'x', em: '2026-11-30T15:00:00.000Z', origem: 'novo' }] as never,
    cards: async () => new Map(),
    ligacoes: async () => new Map([[1814, { proposta: null, venda: '#0067', por: 'gerador', em: '', trello_card: ID }]]),
    gestaoCliente: async () => new Map(),
    gestaoGerador: async () => new Map(),
    propostas: async () => new Map(),
    propostasLinha: async () => new Map(),
    origens: async () => new Map(),
    cadastro: async () => ({ v: 1, campos: {}, alteracoes: [], em: null }),
    docs: async () => ({ arquivos: [], alteracoes: [], apagados: [] }),
    rotulos: async () => ({ v: 1, rotulos: {}, tipos: {}, em: '' }),
    dossie: async () => [],
    assinarFichas: async () => new Map(),
    assinarDossie: async () => null,
    trello,
  };
}
