// As leituras REAIS do Trello para o backup (02/12/2026). SÓ GET, com `credenciaisTrello()` (TRELLO_KEY e TRELLO_TOKEN do ambiente).
// Limites: no máximo 4 chamadas ao mesmo tempo, no máximo 8 por segundo no total, 10 s por chamada. Nada daqui vai para log, e o erro
// sobe sempre como `trello`, sem o motivo: nem o texto da resposta, nem a chave, o token ou a URL chegam ao resultado.
import { credenciaisTrello } from './dossieVenda';
import { lerRegistroTrello } from './trelloVendaSolar';
import { RE_ID_TRELLO } from './vendaSolarHub';
import { TRELLO_BOARD_ID } from '../insightsService';
import type { DepsTrello, MovimentoTrello, AnexoTrello } from './backupContratoLinha';

export const LIMITES_TRELLO = { simultaneas: 4, porSegundo: 8, timeoutMs: 10_000 } as const;
const API = 'https://api.trello.com/1';
const RE_ID_QUADRO = /^[0-9A-Za-z]{8,32}$/;

export type Limitador = <T>(f: () => Promise<T>) => Promise<T>;

/**
 * Limitador: no máximo `simultaneas` em andamento e no máximo `porSegundo` INÍCIOS em qualquer janela de 1 s. Quando uma chamada termina, o lugar
 * passa DIRETO para a próxima da fila (sem soltar e pegar de novo): é isso que impede uma chamada a mais de entrar entre uma coisa e outra.
 */
export function criarLimitador(simultaneas: number, porSegundo: number): Limitador {
  let ativas = 0;
  const fila: Array<() => void> = [];
  const inicios: number[] = [];
  const pegarLugar = (): Promise<void> => {
    if (ativas < simultaneas) { ativas++; return Promise.resolve(); }
    return new Promise<void>((ok) => fila.push(ok));
  };
  const soltarLugar = (): void => {
    const proxima = fila.shift();
    if (proxima) proxima();   // o lugar muda de dono sem passar por `ativas--`
    else ativas--;
  };
  // Confere e registra o início no mesmo passo síncrono: duas chamadas nunca passam juntas pela mesma vaga da janela.
  const respeitarTaxa = async (): Promise<void> => {
    for (;;) {
      const agora = Date.now();
      while (inicios.length && agora - inicios[0] >= 1000) inicios.shift();
      if (inicios.length < porSegundo) { inicios.push(agora); return; }
      await new Promise<void>((ok) => setTimeout(ok, 1000 - (agora - inicios[0]) + 1));
    }
  };
  return async <T>(f: () => Promise<T>): Promise<T> => {
    await pegarLugar();
    try { await respeitarTaxa(); return await f(); } finally { soltarLugar(); }
  };
}

const idDoCard = (id: string): string => { if (!RE_ID_TRELLO.test(id)) throw new Error('trello'); return id; };
const quadroDoBackup = (): string => {
  const id = String(process.env.TRELLO_BOARD_ID || '').trim() || TRELLO_BOARD_ID;
  if (!RE_ID_QUADRO.test(id)) throw new Error('trello');
  return id;
};

/** GET numa rota do Trello (10 s no máximo). Qualquer falha (sem credencial, rede, tempo, 4xx, 5xx, corpo torto) lança `trello`, sem o motivo. */
async function pedir<T>(limitar: Limitador, caminho: string, params: Record<string, string>): Promise<T> {
  const cred = credenciaisTrello();
  if (!cred) throw new Error('trello');
  const qs = new URLSearchParams({ ...params, key: cred.key, token: cred.token }).toString();
  return limitar(async () => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), LIMITES_TRELLO.timeoutMs);
    try {
      const r = await fetch(`${API}${caminho}?${qs}`, { method: 'GET', signal: ctrl.signal });
      if (!r.ok) throw new Error('trello');
      return (await r.json()) as T;
    } catch { throw new Error('trello'); } finally { clearTimeout(t); }
  });
}

/** As leituras do Trello sobre um limitador (cada teste cria o seu; a produção usa `trelloReal`, com um só para o processo). */
export function criarTrelloReal(limitar: Limitador): DepsTrello {
  return {
    ativo: () => !!credenciaisTrello(),

    async cartaoDoRegistro(card) {
      const id = (await lerRegistroTrello(card)).card_id;
      return id && RE_ID_TRELLO.test(id) ? id : null;
    },

    /** Os nomes de TODAS as listas do quadro, inclusive as arquivadas (`filter=all`): um card cuja lista foi arquivada continua com estágio. */
    async quadro() {
      const listas = await pedir<Array<{ id?: unknown; name?: unknown }>>(limitar, `/boards/${quadroDoBackup()}/lists`, { filter: 'all', fields: 'name' });
      if (!Array.isArray(listas)) throw new Error('trello');
      return new Map(listas.filter((l) => typeof l?.id === 'string' && typeof l?.name === 'string').map((l) => [l.id as string, l.name as string] as const));
    },

    async cartao(id) {
      const c = await pedir<{ idList?: unknown; labels?: Array<{ name?: unknown }> }>(limitar, `/cards/${idDoCard(id)}`, { fields: 'name,idList,labels,shortUrl' });
      return {
        idList: typeof c.idList === 'string' && c.idList ? c.idList : null,
        etiquetas: (Array.isArray(c.labels) ? c.labels : []).map((e) => String(e?.name ?? '').trim()).filter(Boolean),
      };
    },

    async acoes(id) {
      const a = await pedir<Array<{ date?: unknown; data?: { listBefore?: { name?: unknown }; listAfter?: { name?: unknown } } }>>(
        limitar, `/cards/${idDoCard(id)}/actions`, { filter: 'updateCard:idList', fields: 'date,data', limit: '100' },
      );
      if (!Array.isArray(a)) throw new Error('trello');
      const saida: MovimentoTrello[] = [];
      for (const x of a) {
        if (typeof x?.date !== 'string' || !Number.isFinite(Date.parse(x.date))) continue;
        const nome = (n: unknown): string | null => (typeof n === 'string' && n.trim() ? n : null);
        saida.push({ de: nome(x.data?.listBefore?.name), para: nome(x.data?.listAfter?.name), em: x.date });
      }
      return saida;
    },

    async anexos(id) {
      const a = await pedir<Array<{ name?: unknown; date?: unknown }>>(limitar, `/cards/${idDoCard(id)}/attachments`, { fields: 'name,date' });
      if (!Array.isArray(a)) throw new Error('trello');
      return a.map((x): AnexoTrello => ({ nome: String(x?.name ?? ''), em: typeof x?.date === 'string' && Number.isFinite(Date.parse(x.date)) ? x.date : null }));
    },
  };
}

export const trelloReal: DepsTrello = criarTrelloReal(criarLimitador(LIMITES_TRELLO.simultaneas, LIMITES_TRELLO.porSegundo));
