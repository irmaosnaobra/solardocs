import { randomUUID } from 'crypto';
import { instanciaIO } from '../../routes/geradorCaixa';
import {
  ErroBanco, chaveDaLinha, contaComoConversa, idInicial, lidsDasLinhas,
} from '../gerador/caixaWhatsapp';
import { arrendar, gravarProgresso } from './arrendamento';
import {
  aplicarLinhas, assentada, telefoneDaChave, type LinhaSync, type RegistroConversa,
} from './conversaDaLinha';
import { gravarConversas, lerExistentes, lerLote, lerMapaLid } from './leitura';
import { cardsDasChaves } from './listaBranca';
import { reidratarCardsNovos } from './reidratar';
import { ATRASO_MINIMO_MS, LOTE_SYNC } from './tipos';

// ─────────────────────────────────────────────────────────────────────────────
// SINCRONIZAÇÃO wa_mensagens → caixa_conversa (Fase 1.1). SÓ LEITURA nas tabelas
// dos outros; escreve apenas em `caixa_*`. Nenhuma mensagem é enviada.
//
// Sem `CAIXA_SYNC_ON=1` nada roda e nada muda (padrão desligado).
//
// Passos (CONTRATO-FASE-1.1):
//  1. arrendamento atômico em `caixa_cursor` (60 s). Sem ele, sai sem erro.
//  2. lê `wa_mensagens` da linha IO com id > cursor − sobreposição, lote de 500, por id,
//     e só considera o que já "assentou" (atraso mínimo de 30 s).
//  3. lista branca: só número com card grava texto. Sem card, só conta.
//  4. upsert idempotente em `caixa_conversa`.
//  5. reidratar por telefone os cards que nasceram depois da mensagem.
//  6. o cursor só anda até o último id da fileira que já assentou; solta o arrendamento.
// Limite declarado: não enxerga UPDATE nem DELETE em `wa_mensagens` (só linha nova).
//
// Nada de log com telefone ou texto: erro de banco vira só o código.
// ─────────────────────────────────────────────────────────────────────────────

const LOTES_POR_RODADA = 3;
const ORCAMENTO_MS = 6_000;         // orçamento de uma rodada: conferido ANTES de cada lote e de cada card da reidratação
const MARGEM_ABORTO_MS = 1_500;     // passado o orçamento + margem, as consultas em andamento são abortadas
const LOTE_CURTO = 100;
const INTERVALO_CURTA_MS = 15_000;  // a leitura preguiçosa não dispara uma sincronização a cada GET

export interface OpcoesSync {
  /** Leitura preguiçosa: um lote pequeno, sem reidratar. */
  curta?: boolean;
  /** Para os testes: relógio fixo. */
  agora?: number;
  /** Para os testes: relógio que anda. */
  relogio?: () => number;
  /** Orçamento de tempo da rodada (padrão 6 s). */
  orcamentoMs?: number;
  /** Quem chamou (o cron) pode abortar a rodada: ela para de pedir ao banco e solta o arrendamento. */
  sinal?: AbortSignal;
}

export interface ResultadoSync {
  rodou: boolean;
  motivo?: 'desligada' | 'sem_instancia' | 'arrendamento_ocupado' | 'arrendamento_perdido' | 'tempo_esgotado' | 'erro';
  codigoErro?: string;
  lidas: number;
  conversasGravadas: number;
  semCard: number;
  cursor: number;
  reidratadas: number;
}

const vazio = (motivo: ResultadoSync['motivo'], extra: Partial<ResultadoSync> = {}): ResultadoSync =>
  ({ rodou: false, motivo, lidas: 0, conversasGravadas: 0, semCard: 0, cursor: 0, reidratadas: 0, ...extra });

export const sincronizacaoLigada = (): boolean => process.env.CAIXA_SYNC_ON === '1';

/** Lido a cada chamada (muda sem deploy de código). */
export const atrasoMinimoMs = (): number => {
  const bruto = process.env.CAIXA_SYNC_ATRASO_MS;
  const n = bruto === undefined || bruto.trim() === '' ? NaN : Number(bruto);
  return Number.isFinite(n) && n >= 0 ? n : ATRASO_MINIMO_MS;
};

interface ResultadoLote {
  lidas: number;
  novoCursor: number;
  semCard: number;
  gravadas: number;
}

/** Um lote: lê, filtra pela lista branca e grava. Não mexe no cursor (quem chama grava o progresso). */
async function processarLote(
  inst: string, ultimoId: number, limite: number, agora: number, atrasoMs: number, agoraIso: string, sinal?: AbortSignal,
): Promise<ResultadoLote> {
  const linhas = await lerLote(inst, idInicial(ultimoId), limite, sinal);

  // O cursor anda só pela fileira (em ordem de id) que já assentou: uma linha ainda nova trava o avanço
  // até ela assentar, e as seguintes voltam no próximo lote (reprocessar é inofensivo).
  let novoCursor = ultimoId;
  for (const l of linhas) {
    if (l.id <= ultimoId) continue;
    if (!assentada(l, agora, atrasoMs)) break;
    novoCursor = l.id;
  }

  const conversa: LinhaSync[] = linhas.filter((l) => assentada(l, agora, atrasoMs) && contaComoConversa(l.tipo));
  const mapa = await lerMapaLid(lidsDasLinhas(conversa), sinal);
  const porChave = new Map<string, LinhaSync[]>();
  for (const l of conversa) {
    const k = chaveDaLinha(l, mapa);       // grupo e id inválido: null
    if (!k) continue;
    const g = porChave.get(k);
    if (g) g.push(l); else porChave.set(k, [l]);
  }

  const cards = await cardsDasChaves([...porChave.keys()]);
  let semCard = 0;
  const comCard: string[] = [];
  for (const [chave, g] of porChave) {
    if (cards.get(chave)?.length) comCard.push(chave);
    // Conta só o que é novo e já está dentro do cursor: a sobreposição reprocessa linhas e não pode contar de novo.
    else semCard += g.filter((l) => l.id > ultimoId && l.id <= novoCursor).length;
  }

  const existentes = await lerExistentes(comCard, sinal);
  const registros: RegistroConversa[] = [];
  for (const chave of comCard) {
    const g = porChave.get(chave)!;
    const reg = aplicarLinhas(existentes.get(chave) ?? null, g, {
      chave, instancia: inst, telefone: telefoneDaChave(g, mapa), cards: cards.get(chave)!, agoraIso,
    });
    if (reg) registros.push(reg);
  }
  // Rodada cortada pelo teto não grava depois do corte (a próxima refaz, é idempotente).
  if (sinal?.aborted) throw new ErroBanco('abortado');
  await gravarConversas(registros);
  return { lidas: linhas.length, novoCursor, semCard, gravadas: registros.length };
}

export async function rodarSyncCaixa(opcoes: OpcoesSync = {}): Promise<ResultadoSync> {
  if (!sincronizacaoLigada()) return vazio('desligada');
  const inst = instanciaIO();
  if (!inst) return vazio('sem_instancia');

  if (opcoes.sinal?.aborted) return vazio('tempo_esgotado');   // cortada antes de começar: nem arrenda
  const relogio = opcoes.relogio ?? ((): number => (opcoes.agora !== undefined ? opcoes.agora : Date.now()));
  const inicio = relogio();
  const orcamento = opcoes.orcamentoMs ?? ORCAMENTO_MS;
  const dono = randomUUID();
  const atrasoMs = atrasoMinimoMs();
  const limite = opcoes.curta ? LOTE_CURTO : LOTE_SYNC;
  const maxLotes = opcoes.curta ? 1 : LOTES_POR_RODADA;

  // Sinal da rodada: aborta sozinho passado o orçamento + margem, ou quando quem chamou pede.
  const ctrl = new AbortController();
  const corte = setTimeout(() => ctrl.abort(), orcamento + MARGEM_ABORTO_MS);
  if (opcoes.sinal?.aborted) ctrl.abort();
  else opcoes.sinal?.addEventListener('abort', () => ctrl.abort(), { once: true });
  const sinal = ctrl.signal;
  const semTempo = (): boolean => sinal.aborted || relogio() - inicio >= orcamento;

  let arrendou = false;
  const r: ResultadoSync = { rodou: true, lidas: 0, conversasGravadas: 0, semCard: 0, cursor: 0, reidratadas: 0 };
  try {
    const cursor = await arrendar(inst, dono, inicio);
    if (!cursor) return vazio('arrendamento_ocupado');
    arrendou = true;
    let ultimo = cursor.ultimo_id;
    let contagem = cursor.sem_card_contagem;
    r.cursor = ultimo;

    for (let i = 0; i < maxLotes && !semTempo(); i++) {
      const lote = await processarLote(inst, ultimo, limite, relogio(), atrasoMs, new Date(relogio()).toISOString(), sinal);
      r.lidas += lote.lidas;
      r.conversasGravadas += lote.gravadas;
      r.semCard += lote.semCard;
      const avancou = lote.novoCursor > ultimo;
      ultimo = Math.max(ultimo, lote.novoCursor);
      contagem += lote.semCard;
      r.cursor = ultimo;
      if (avancou || lote.semCard) {
        const mantem = await gravarProgresso(inst, dono, { ultimo_id: ultimo, sem_card_contagem: contagem }, { agora: relogio() });
        if (!mantem) { arrendou = false; return { ...r, rodou: true, motivo: 'arrendamento_perdido' }; }
      }
      if (!avancou || lote.lidas < limite) break;   // nada novo, ou o lote não veio cheio: acabou
    }

    let cardsVistoAte = cursor.cards_visto_ate;
    let cardsVistoId = cursor.cards_visto_id;
    let acabouOTempo = semTempo();
    if (!opcoes.curta) {
      const rei = await reidratarCardsNovos(inst, { ate: cursor.cards_visto_ate, id: cursor.cards_visto_id }, relogio(), atrasoMs, new Date(relogio()).toISOString(), {
        esgotado: semTempo,
        renovar: () => gravarProgresso(inst, dono, {}, { agora: relogio() }),
        sinal,
      });
      r.reidratadas = rei.conversasGravadas;
      cardsVistoAte = rei.cardsVistoAte;
      cardsVistoId = rei.cardsVistoId;
      acabouOTempo = acabouOTempo || rei.incompleta;
    }
    const mantem = await gravarProgresso(inst, dono, { cards_visto_ate: cardsVistoAte, cards_visto_id: cardsVistoId }, { soltar: true, agora: relogio() });
    arrendou = false;
    if (!mantem) return { ...r, motivo: 'arrendamento_perdido' };
    return acabouOTempo && sinal.aborted ? { ...r, motivo: 'tempo_esgotado' } : r;
  } catch (err) {
    const codigoErro = err instanceof ErroBanco ? err.codigo : 'interno';
    console.error('[caixa-sync] falhou', codigoErro);   // só o código: o erro do driver pode carregar telefone ou texto
    if (arrendou) {
      // Solta sem avançar o cursor: a próxima rodada refaz (idempotente).
      await gravarProgresso(inst, dono, {}, { soltar: true, agora: relogio() }).catch(() => undefined);
    }
    return { ...r, rodou: false, motivo: sinal.aborted ? 'tempo_esgotado' : 'erro', codigoErro };
  } finally {
    clearTimeout(corte);
  }
}

let ultimaCurta = 0;

/**
 * Para a leitura preguiçosa (rotas v2): um lote pequeno com try-lock. NUNCA lança, nunca espera outra
 * rodada: se o arrendamento está ocupado (o tick de 2 min está rodando), volta na hora.
 */
export async function tentarSyncCurta(): Promise<void> {
  try {
    if (!sincronizacaoLigada()) return;
    const agora = Date.now();
    if (agora - ultimaCurta < INTERVALO_CURTA_MS) return;
    ultimaCurta = agora;
    await rodarSyncCaixa({ curta: true });
  } catch {
    // nunca atrapalha a leitura
  }
}

/** Para os testes: a trava de intervalo em módulo faria a ordem dos testes importar. */
export function zerarIntervaloCurta(): void { ultimaCurta = 0; }
