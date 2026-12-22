// ─────────────────────────────────────────────────────────────────────────────
// PONTE DO ELETROPOSTO, parte 3: as respostas a quem escreveu (sim, não, dúvida, "que bom") e o roteamento da queixa.
// Aqui mora o `sendHuman` das respostas (o `sendFrio` da pergunta mora em eletropostoPonteConsultor.ts; o aviso ao grupo, em
// eletropostoPonteQueixa.ts).
// ─────────────────────────────────────────────────────────────────────────────

import { logger } from '../../utils/logger';
import { sendHuman } from '../agents/zapiClient';
import { silenciarContato } from '../agents/whatsapp/silenciar';
import { carregarConsultores } from './eletropostoAgenda';
import {
  EP_PONTE_CONTATO_PREFIX, EP_PONTE_DESPEDIDA_PREFIX, EP_PONTE_DUVIDA_PREFIX, EP_PONTE_QUEBOM_PREFIX, EP_PONTE_SENT_PREFIX,
  PERGUNTA_VALE_MS, RESPOSTA_ATRASADA_MS, STATUS_ELEGIVEIS, ativo, agoraIso, apagarChave, carregarTravas, dentroDaJanelaRespostas,
  gravarEstado, marcarSemInteresse, podeFalarCom, soDigitos, tomarClaim, type CardPonte, type Consultor, type EstadoPonte,
} from './eletropostoPonteEstado';
import {
  BOLHA_CHECAGEM, BOLHA_DESPEDIDA, BOLHA_QUEIXA, BOLHA_QUE_BOM, bolhasContato, bolhasDuvida, classificarChecagem, classificarPergunta,
  ehQueixa, normalizarWa,
} from './eletropostoPonteTextos';
import { podeSairComoFrio, tratarQueixa } from './eletropostoPonteQueixa';

async function numeroDoConsultor(nome: Consultor): Promise<string | null> {
  const mapa = await carregarConsultores();
  const n = normalizarWa(mapa.get(nome));
  return n.length >= 12 ? n : null;
}

/** A checagem pós-contato ("Conseguiu falar com ele?"): o envio mora aqui, junto dos outros `sendHuman` da ponte. */
export async function enviarChecagem(tel: string): Promise<void> {
  await sendHuman(tel, [BOLHA_CHECAGEM], 'io');
}

// ── Resposta de quem escreveu (chamada pelo eletropostoRespostas) ───────────
export type ResultadoResposta = { resultado: 'tratado' | 'adiado' | 'segue'; acao?: string; bolhas?: string[] };

export async function tratarRespostaPonte(
  card: CardPonte,
  estado: EstadoPonte,
  msgs: ReadonlyArray<{ texto: string; tipo?: string; momment: string }>,
  opts: { dry?: boolean; agora?: Date } = {},
): Promise<ResultadoResposta> {
  const agora = opts.agora ?? new Date();
  const segue: ResultadoResposta = { resultado: 'segue' };
  if (!opts.dry && !ativo()) return segue;
  if (estado.etapa === 'encerrado') return segue;

  const corte = estado.etapa === 'perguntou' ? (estado.iniciou_em ?? estado.perguntou_em) : (estado.contato_em ?? '');
  const novas = msgs.filter(m => String(m.momment) > corte);
  const textos = novas.map(m => String(m.texto || '').trim()).filter(Boolean);
  if (!textos.length) return segue;

  // A última mensagem da pessoa tem mais de 15 min: a resposta conta como FRIO (9h às 20h de seg a sáb, teto e espaçamento, carimbo).
  const ultima = novas.reduce((m, x) => (String(x.momment) > m ? String(x.momment) : m), '');
  const atrasada = !(Date.parse(ultima) >= agora.getTime() - RESPOSTA_ATRASADA_MS);
  const tel = soDigitos(card.cliente_telefone);
  // Uma bolha por elemento do array (o padrão do sendHuman é 2 e juntaria as 3 do contato).
  const enviar = async (bolhas: string[]): Promise<void> => { await sendHuman(tel, bolhas, 'io', { maxBolhas: bolhas.length, max: 600 }); };
  /**
   * Tira a vez por INSERT atômico (`claim`) e grava o novo estado ANTES de enviar. Quem perde a vez adia (o relógio que ganhou
   * está enviando). Falha de envio devolve o estado anterior, desfaz o claim e adia.
   * `estadoDepois`: o estado novo só é gravado DEPOIS do envio dar certo (o claim já garante a vez); se o envio lançar erro,
   * desfaz o claim e o estado nem chega a mudar.
   */
  const comClaim = async (
    novo: EstadoPonte, bolhas: string[], op: { tipo: string; claim?: string; depois?: () => Promise<void>; estadoDepois?: boolean },
  ): Promise<ResultadoResposta> => {
    if (opts.dry) return { resultado: 'tratado', bolhas };
    if (!tel) return segue;
    // Atrasada = frio: fora da janela, do teto ou do espaçamento NADA é gravado (nenhum claim queimado) e o próximo tick tenta.
    if (atrasada && !(await podeSairComoFrio(agora))) return { resultado: 'adiado', bolhas };
    if (op.claim && !(await tomarClaim(op.claim, { em: agoraIso(agora) }, agora))) return { resultado: 'adiado', bolhas };
    const carimbo = atrasada ? `${EP_PONTE_SENT_PREFIX}${card.id}:${op.tipo}` : null;   // conta no frio da linha, como a pergunta
    if (carimbo && !(await tomarClaim(carimbo, { em: agoraIso(agora), id: card.id, resposta: op.tipo }, agora))) {
      if (op.claim) await apagarChave(op.claim, card.id);
      return { resultado: 'adiado', bolhas };
    }
    try {
      if (!op.estadoDepois) await gravarEstado(card.id, novo);
      await enviar(bolhas);
    } catch (e) {
      if (!op.estadoDepois) await gravarEstado(card.id, estado).catch(() => {});
      if (op.claim) await apagarChave(op.claim, card.id);
      if (carimbo) await apagarChave(carimbo, card.id);
      logger.error('ep-ponte', 'resposta falhou, tenta no próximo tick', { id: card.id, erro: String(e) });
      return { resultado: 'adiado', bolhas };
    }
    if (op.estadoDepois) {
      // A mensagem já saiu e o claim segura a vez: se o estado não gravar, NÃO se reenvia (fica no log para o dono ver).
      await gravarEstado(card.id, novo).catch(e => logger.error('ep-ponte', 'gravar o estado depois do envio falhou (a mensagem já saiu)', { id: card.id, erro: String(e) }));
    }
    if (op.depois) await op.depois().catch(e => logger.error('ep-ponte', 'passo seguinte à resposta falhou', { id: card.id, erro: String(e) }));
    return { resultado: 'tratado', bolhas };
  };
  /**
   * Pode responder a esta pessoa agora? Pausa humana, posse da Helena e do 5040 e silenciado barram; na etapa da pergunta o card ainda
   * tem que estar em `agendado` ou `nao_atendeu` (na do contato, o `etapa='contato'` basta). Barrado: o motivo fica em `ep_ponte:<id>`
   * e o chamador devolve 'segue' (nada é enviado, silenciado ou movido; o fluxo antigo do ramo do lote continua).
   */
  const barrado = async (): Promise<ResultadoResposta | null> => {
    let motivo: string | null = null;
    if (estado.etapa === 'perguntou' && !STATUS_ELEGIVEIS.includes(String(card.status ?? ''))) motivo = `resposta_barrada:card_${card.status ?? 'sem_status'}`;
    else {
      const t = await carregarTravas();
      if ('erro' in t) motivo = `resposta_barrada:${t.erro}`;
      else if (!tel || !(await podeFalarCom(tel, t))) motivo = 'resposta_barrada:travas_da_linha';
    }
    if (!motivo) return null;
    if (!opts.dry && estado.motivo !== motivo) await gravarEstado(card.id, { ...estado, motivo }).catch(() => {});
    return segue;
  };
  const foraDaJanela = !dentroDaJanelaRespostas(agora);

  // ── Etapa 1: a pessoa respondeu à pergunta ────────────────────────────────
  if (estado.etapa === 'perguntou') {
    // Resposta velha: só vale para a ÚLTIMA pergunta se ela tem até 7 dias. Mais velha, o fluxo antigo segue (um "ok" solto não solta o contato).
    if (!(Date.parse(estado.perguntou_em) >= agora.getTime() - PERGUNTA_VALE_MS)) return segue;
    const c = classificarPergunta(textos);
    if (c === 'outra') return segue;                      // deixa o aviso antigo seguir
    if (c === 'duvida' && estado.duvida_respondida) return segue;
    if (foraDaJanela) return { resultado: 'adiado', acao: c };
    const bloqueio = await barrado();
    if (bloqueio) return bloqueio;

    if (c === 'sim') {
      const numero = await numeroDoConsultor(estado.destino);
      if (!numero) { logger.error('ep-ponte', 'sim sem WhatsApp do consultor', { id: card.id, destino: estado.destino }); return segue; }
      const bolhas = bolhasContato(estado.destino, numero);
      const r = await comClaim({ ...estado, etapa: 'contato', contato_em: agoraIso(agora) }, bolhas,
        { tipo: 'contato', claim: `${EP_PONTE_CONTATO_PREFIX}${card.id}`, estadoDepois: true });
      return { ...r, acao: 'contato' };
    }
    if (c === 'nao') {
      const r = await comClaim({ ...estado, etapa: 'encerrado', motivo: 'disse_nao' }, [BOLHA_DESPEDIDA], {
        tipo: 'despedida', claim: `${EP_PONTE_DESPEDIDA_PREFIX}${card.id}`,
        depois: async () => {
          await silenciarContato(tel, 'opt_out', 'ep_ponte');
          await marcarSemInteresse(card.id, 'ponte: cliente disse não', agora);
        },
      });
      return { ...r, acao: 'despedida' };
    }
    const r = await comClaim({ ...estado, duvida_respondida: true }, bolhasDuvida(estado.destino),
      { tipo: 'duvida', claim: `${EP_PONTE_DUVIDA_PREFIX}${card.id}` });
    return { ...r, acao: 'duvida' };
  }

  // ── Etapa 2: já recebeu o contato ─────────────────────────────────────────
  const aposChecagem = estado.checou_em && !estado.checagem_pulada
    ? novas.filter(m => String(m.momment) > String(estado.checou_em)).map(m => String(m.texto || '').trim()).filter(Boolean) : [];
  const cheque = aposChecagem.length ? classificarChecagem(aposChecagem) : 'outra';

  if (cheque === 'deu_certo') {
    if (foraDaJanela) return { resultado: 'adiado', acao: 'deu_certo' };
    const bloqueio = await barrado();
    if (bloqueio) return bloqueio;
    const r = await comClaim({ ...estado, etapa: 'encerrado', motivo: 'deu_certo' }, [BOLHA_QUE_BOM],
      { tipo: 'quebom', claim: `${EP_PONTE_QUEBOM_PREFIX}${card.id}` });
    return { ...r, acao: 'que_bom' };
  }
  if (cheque === 'nao_deu' || ehQueixa(textos)) {
    if (foraDaJanela) return { resultado: 'adiado', acao: 'queixa' };
    if (opts.dry) return { resultado: 'tratado', acao: 'queixa', bolhas: [BOLHA_QUEIXA] };
    if (!tel) return segue;
    const bloqueio = await barrado();
    if (bloqueio) return bloqueio;
    return tratarQueixa(card, estado, agora, enviar, atrasada);
  }
  return segue;
}
