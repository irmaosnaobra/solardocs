import { chaveContato } from '../agents/whatsapp/silenciar';
import { chaveDaLinha, lidsDasLinhas, type MapaLid } from '../gerador/caixaWhatsapp';
import {
  aplicarLinhas, assentada, telefoneDaChave, type CardCaixa,
} from './conversaDaLinha';
import { cardsCriadosEntre, cardsDasChaves, type PontoCards } from './listaBranca';
import { gravarConversas, lerExistentes, lerHistoricoDaChave, lerMapaLid } from './leitura';

// ─────────────────────────────────────────────────────────────────────────────
// REIDRATAR POR TELEFONE (Passo 5 da sincronização).
//
// A lista branca só deixa entrar número que já tem card. Quando o card nasce DEPOIS
// da mensagem (o lead escreveu, a ficha foi criada minutos ou dias depois), o texto
// ficou para trás: aqui, a cada rodada, olha os cards criados depois de
// `cards_visto_ate` (+ `cards_visto_id`) e refaz do histórico de `wa_mensagens` a conversa daquele telefone.
//
// A janela termina `atrasoMs` antes de agora (o card que acabou de ser gravado ainda
// pode não ter confirmado) e `cards_visto_ate` só anda até onde a janela foi lida.
// Tem ORÇAMENTO DE TEMPO: antes de cada card pergunta `esgotado()` e, depois de cada card, renova o
// arrendamento (`renovar()`); se o tempo acabou ou o arrendamento se perdeu, para ali e `cards_visto_ate`
// só anda até o último card inteiramente feito (o resto volta na rodada seguinte).
// O CURSOR É UM PAR (horário, id): carga em lote grava vários cards com o MESMO `created_at`, e um
// cursor só de horário perderia os que sobram depois do corte do lote (ou congelaria numa rodada
// interrompida). A consulta ordena por (created_at, id) e o avanço vai até o par do último card feito.
// Na primeira rodada (cursor sem `cards_visto_ate`) não há o que reidratar: a leitura
// do histórico inteiro pelo cursor já cobre os cards antigos; só marca a hora de partida.
// ─────────────────────────────────────────────────────────────────────────────

export const CARDS_POR_RODADA = 100;
export const HISTORICO_POR_CHAVE = 400;

export interface ResultadoReidratar {
  /** Novo cursor de cards (o chamador grava `cards_visto_ate` e `cards_visto_id` junto com o resto). */
  cardsVistoAte: string;
  cardsVistoId: number | null;
  cardsVistos: number;
  conversasGravadas: number;
  /** Parou antes de acabar (tempo, sinal abortado ou arrendamento perdido). */
  incompleta: boolean;
}

export interface ControleReidratar {
  /** O orçamento de tempo da rodada acabou? Conferido antes de cada card. */
  esgotado: () => boolean;
  /** Renova o arrendamento. false = já não é nosso: para. Chamado depois de cada card. */
  renovar: () => Promise<boolean>;
  sinal?: AbortSignal;
}

const SEM_LIMITE: ControleReidratar = { esgotado: () => false, renovar: async () => true };

export async function reidratarCardsNovos(
  instancia: string, visto: { ate: string | null; id: number | null }, agora: number, atrasoMs: number, agoraIso: string,
  controle: ControleReidratar = SEM_LIMITE,
): Promise<ResultadoReidratar> {
  const fim = new Date(agora - atrasoMs).toISOString();
  const igual = (incompleta: boolean): ResultadoReidratar =>
    ({ cardsVistoAte: visto.ate ?? fim, cardsVistoId: visto.id, cardsVistos: 0, conversasGravadas: 0, incompleta });
  if (!visto.ate) return { cardsVistoAte: fim, cardsVistoId: null, cardsVistos: 0, conversasGravadas: 0, incompleta: false };
  if (Date.parse(fim) <= Date.parse(visto.ate)) return igual(false);
  if (controle.esgotado()) return igual(true);

  const depois: PontoCards = { ate: visto.ate, id: visto.id };
  const { cards, cheio } = await cardsCriadosEntre(depois, fim, CARDS_POR_RODADA);
  const chaveDe = (c: CardCaixa): string | null => chaveContato(c.cliente_telefone);
  const chaves = [...new Set(cards.map(chaveDe).filter((k): k is string => !!k))];
  const par = (c: CardCaixa): { ate: string; id: number } => ({ ate: String(c.created_at), id: Number(c.id) });
  // Cheio = ainda há mais: anda até o par do último card lido. Senão, a janela inteira (até `fim`) foi lida.
  const lido = cheio && cards.length ? par(cards[cards.length - 1]!) : { ate: fim, id: null as number | null };
  const resposta = (p: { ate: string; id: number | null }, gravadas: number, vistos: number, incompleta: boolean): ResultadoReidratar =>
    ({ cardsVistoAte: p.ate, cardsVistoId: p.id, cardsVistos: vistos, conversasGravadas: gravadas, incompleta });
  if (!chaves.length) return resposta(lido, 0, cards.length, false);

  // Todos os cards de cada telefone (o mais novo manda), não só o recém-criado.
  const cardsPorChave = await cardsDasChaves(chaves);
  const existentes = await lerExistentes(chaves, controle.sinal);
  const feitas = new Set<string>();
  let gravadas = 0;
  let feito = -1;       // índice do último card inteiramente tratado
  let parou = false;
  for (let i = 0; i < cards.length; i++) {
    if (controle.esgotado() || controle.sinal?.aborted) { parou = true; break; }
    const chave = chaveDe(cards[i]!);
    const delaCards: CardCaixa[] = chave ? (cardsPorChave.get(chave) ?? []) : [];
    if (chave && delaCards.length && !feitas.has(chave)) {
      const historico = await lerHistoricoDaChave(instancia, chave, HISTORICO_POR_CHAVE, controle.sinal);
      const mapa: MapaLid = await lerMapaLid(lidsDasLinhas(historico), controle.sinal);
      const dela = historico.filter((l) => chaveDaLinha(l, mapa) === chave && assentada(l, agora, atrasoMs));
      const reg = aplicarLinhas(existentes.get(chave) ?? null, dela, {
        chave, instancia, telefone: telefoneDaChave(dela, mapa), cards: delaCards, agoraIso,
      });
      // Rodada cortada pelo teto não grava depois do corte: o card volta na rodada seguinte.
      if (controle.sinal?.aborted) { parou = true; break; }
      if (reg) { await gravarConversas([reg]); gravadas++; }   // um por vez: o progresso fica gravado
      feitas.add(chave);
    }
    feito = i;
    if (!(await controle.renovar())) { parou = true; break; }
  }
  if (!parou) return resposta(lido, gravadas, cards.length, false);

  // Parou no meio: o cursor vai até o par (horário, id) do último card feito, nunca além. Como a consulta
  // ordena e filtra pelo mesmo par, a rodada seguinte continua do card seguinte, mesmo no mesmo horário.
  return resposta(feito >= 0 ? par(cards[feito]!) : { ate: depois.ate, id: depois.id }, gravadas, feito + 1, true);
}
