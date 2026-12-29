/**
 * PACOTE DE FERRAMENTAS: o que cada rota faz (estado, exibição e recusa). O Pix está em ./pacotePix.
 *
 * Preço, soma e degrau saem daqui: o corpo da requisição só diz qual degrau a pessoa está vendo. As respostas levam
 * dados e códigos, nunca texto de venda.
 */

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { ApiError } from '../../utils/apiError';
import { inicioDaAssinatura } from './adicionaisCorte';
import {
  lerContaDoPacote, situacaoDaConta, type ContaDoPacote, type ItemQueFalta, type Motivo, type Situacao,
} from './pacoteOferta';
import { cancelarPixDoDegrau } from './pacoteCobranca';
import {
  congelar, escadaVigente, lerEstado, mostrarProximo, recusarDegrau, registrarEvento, reservarCard, verDegrau,
  type EscadaGravada, type EstadoDaEscada, type Origem,
} from './pacoteEscada';
import { DIAS_GUIA, pacoteAbertoATodos, pacoteLigado, pacoteLigadoPara, type Faixa, type Grau } from './pacoteRegras';

export interface Oferta {
  grau: Grau; preco: number; soma: number; faixa: Faixa; falta: ItemQueFalta[];
  /** Só o down2: depois dele não há outro, e ele não volta. */
  ultima: boolean;
}
export type EstadoPacote =
  | { ligado: false }
  | {
    ligado: true; jaTem: boolean; oferta: Oferta | null; motivo: Motivo | null; card: { mostrar: boolean };
    /** Só com `jaTem`: comprou, mas as ferramentas só abrem com a assinatura paga (conta suspensa = false). */
    assinaturaAtiva?: boolean;
  };

/** `message` é um código (a tela escreve o texto); `motivo` diz por que não há oferta. */
export class PacoteError extends ApiError {
  constructor(status: number, codigo: string, readonly motivo: Motivo | null = null) { super(status, codigo); }
}

/** A conta, se a chave vale para ela. 404 se não. */
export async function contaComPacote(userId: string): Promise<ContaDoPacote> {
  const conta = pacoteLigado() ? await lerContaDoPacote(userId) : null;
  if (!conta || !pacoteLigadoPara(conta.email)) throw new PacoteError(404, 'pacote_desligado');
  return conta;
}

export function montarOferta(grau: Grau, escada: EscadaGravada, sit: Situacao): Oferta {
  return { grau, preco: escada[grau] as number, soma: sit.soma, faixa: escada.faixa, falta: sit.falta, ultima: grau === 'down2' };
}

/** O card espera o guia (empresa e app) nos primeiros dias. Sem data de início, mostra. */
async function guiaTerminou(conta: ContaDoPacote): Promise<boolean> {
  if (conta.app_instalado_em) {
    const { data, error } = await supabase.from('company').select('cnpj').eq('user_id', conta.id).not('cnpj', 'is', null).limit(1);
    if (error) throw new Error(`company: ${error.message ?? 'erro'}`);
    if (Array.isArray(data) && data.some((e) => String((e as { cnpj?: string | null }).cnpj ?? '').trim())) return true;
  }
  const inicio = await inicioDaAssinatura(conta.email, { lancarErro: true });
  return inicio === null || Date.now() - inicio >= DIAS_GUIA * 86_400_000;
}

async function podeAbrirCard(conta: ContaDoPacote, estado: EstadoDaEscada): Promise<boolean> {
  if (estado.cardVisto || estado.degraus.up?.recusado_em) return false;
  try {
    return await guiaTerminou(conta);
  } catch (err) {
    // Não gasta o card por causa de uma leitura que falhou: fica para a próxima entrada.
    logger.warn('pacote', 'nao consegui conferir o guia (o card fica para a proxima entrada)', err);
    return false;
  }
}

const semOferta = (motivo: Motivo, assinaturaAtiva = false): EstadoPacote => {
  const jaTem = motivo === 'ja_tem_pacote';
  return { ligado: true, jaTem, oferta: null, motivo, card: { mostrar: false }, ...(jaTem ? { assinaturaAtiva } : {}) };
};

/** GET /produtos/pacote. Nunca lança e nunca grava. A oferta daqui é sempre o `up` (a da prateleira). */
export async function estadoDoPacote(userId: string): Promise<EstadoPacote> {
  if (!pacoteLigado()) return { ligado: false };
  try {
    const conta = await lerContaDoPacote(userId);
    if (!conta || !pacoteLigadoPara(conta.email)) return { ligado: false };
    const sit = await situacaoDaConta(conta);
    if (sit.motivo) return semOferta(sit.motivo, sit.assinaturaPaga);
    const estado = await lerEstado(userId);
    const vigente = escadaVigente(estado, sit);
    if (!vigente) return semOferta('preco_nao_compensa');
    return {
      ligado: true, jaTem: false, oferta: montarOferta('up', vigente.escada, sit), motivo: null,
      card: { mostrar: await podeAbrirCard(conta, estado) },
    };
  } catch (err) {
    logger.error('pacote', 'estado do pacote falhou', err);
    // Com a lista de lançamento preenchida não dá para saber se a chave vale para esta conta: fica como desligado.
    return pacoteAbertoATodos() ? semOferta('indisponivel') : { ligado: false };
  }
}

/** A situação com oferta, ou o erro certo: 503 quando não deu para ler, 409 com o motivo quando não há oferta. */
export async function situacaoComOferta(conta: ContaDoPacote): Promise<Situacao> {
  const sit = await situacaoDaConta(conta);
  if (sit.motivo === 'indisponivel') throw new PacoteError(503, 'indisponivel', 'indisponivel');
  if (sit.motivo) throw new PacoteError(409, 'sem_oferta', sit.motivo);
  return sit;
}

/** POST /produtos/pacote/visto: congela a escada e, vindo do card, decide se é esta aba que abre. */
export async function verOferta(userId: string, origem: Origem | null): Promise<{ abrir: boolean; oferta: Oferta }> {
  const conta = await contaComPacote(userId);
  const sit = await situacaoComOferta(conta);
  const estado = await lerEstado(userId);
  const vigente = escadaVigente(estado, sit);
  if (!vigente) throw new PacoteError(409, 'sem_oferta', 'preco_nao_compensa');

  const escada = await congelar(userId, vigente);
  const { novo } = await verDegrau(userId, 'up', escada.up, origem);
  // A reserva do card vem por último: se algo acima falhar, a pessoa ainda o recebe na próxima entrada.
  const abrir = origem !== 'card' || (await podeAbrirCard(conta, estado) && await reservarCard(userId));
  if (novo || (origem === 'card' && abrir)) {
    await registrarEvento(userId, 'visto', { grau: 'up', preco: escada.up, soma: sit.soma, faixa: escada.faixa, origem });
  }
  return { abrir, oferta: montarOferta('up', escada, sit) };
}

/** POST /produtos/pacote/recusar: grava a recusa e, na mesma chamada, mostra o próximo degrau. Idempotente. */
export async function recusarOferta(userId: string, grau: Grau, origem: Origem | null): Promise<{ proxima: Oferta | null }> {
  const conta = await contaComPacote(userId);
  const estado = await lerEstado(userId);
  const degrau = estado.degraus[grau];
  if (!degrau || !estado.escada) throw new PacoteError(409, 'degrau_nao_mostrado');

  const jaRecusado = !!degrau.recusado_em;
  const recusado = { ...degrau, recusado_em: degrau.recusado_em ?? new Date().toISOString() };
  if (!jaRecusado) {
    await recusarDegrau(userId, grau, recusado);
    await registrarEvento(userId, 'recusado', { grau, preco: degrau.preco, soma: estado.escada.soma, faixa: estado.escada.faixa, origem });
  }

  await cancelarPixDoDegrau(userId, estado.escada, grau);

  // A recusa vale mesmo sem próximo a oferecer (comprou, deixou de assinar, leitura falhou): nada é mostrado nem gasto.
  const sit = await situacaoDaConta(conta);
  if (sit.motivo) return { proxima: null };
  const depois: EstadoDaEscada = { ...estado, degraus: { ...estado.degraus, [grau]: recusado } };
  const vigente = escadaVigente(depois, sit);
  if (!vigente) return { proxima: null };

  const prox = await mostrarProximo(userId, grau, vigente.escada, origem);
  if (!prox) return { proxima: null };
  if (prox.novo) {
    await registrarEvento(userId, 'visto', { grau: prox.grau, preco: prox.preco, soma: sit.soma, faixa: vigente.escada.faixa, origem });
  }
  return { proxima: montarOferta(prox.grau, vigente.escada, sit) };
}
