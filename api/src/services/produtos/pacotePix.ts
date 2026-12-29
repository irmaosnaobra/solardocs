/**
 * PACOTE DE FERRAMENTAS: a cobrança Pix (Asaas) de um degrau.
 *
 * O corpo diz só o degrau; o preço é o da escada congelada. Um down só gera cobrança se foi mostrado, não foi recusado e
 * está na janela. Nunca dois códigos vivos: pendente mais barato, de degrau ainda aberto, é devolvido em vez de cobrar mais
 * caro, e o mais caro sai do ar quando a pessoa pede um degrau menor. Código de degrau recusado ou gasto nunca volta à tela. Liberação, webhook e consulta são os de ./produtoPix.
 */

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { ApiError } from '../../utils/apiError';
import { asaasHabilitado } from '../asaas/asaasClient';
import {
  JaTemProdutoError, PagoAguardandoLiberacaoError, cancelarSubstituida, cpfDoPedido, emitirCobranca, respostaDaCobranca,
  type CobrancaProduto, type PixProdutoCriado,
} from './produtoPix';
import { cancelarPixDoDegrau, pendentes, reaproveitavel } from './pacoteCobranca';
import { congelar, degrauVivo, escadaVigente, lerEstado, registrarEvento, type EstadoDaEscada } from './pacoteEscada';
import { PacoteError, contaComPacote, situacaoComOferta } from './pacoteFluxo';
import { temPacote } from './pacotePosse';
import { PACOTE_ID, PACOTE_NOME, grauDoValor, type Escada, type Grau } from './pacoteRegras';

async function pagoSemLiberar(userId: string): Promise<boolean> {
  const { data, error } = await supabase.from('produto_cobrancas').select('id')
    .eq('user_id', userId).eq('produto', PACOTE_ID).eq('status', 'pago').is('liberado_em', null).limit(1);
  if (error) throw new Error(`produto_cobrancas: ${error.message ?? 'erro'}`);
  return Array.isArray(data) && data.length > 0;
}

/**
 * Depois de emitir: se sobrou mais de um pendente (dois toques ao mesmo tempo, ou um DELETE que falhou antes), fica só o
 * mais barato de degrau aberto e os outros saem do ar. Duas chamadas simultâneas escolhem o mesmo.
 */
async function deixarUmSo(userId: string, criada: PixProdutoCriado, escada: Escada, estado: EstadoDaEscada): Promise<PixProdutoCriado> {
  let lista: CobrancaProduto[];
  try { lista = await pendentes(userId); } catch (err) {
    logger.warn('pacote', `cobranca ${criada.cobrancaId}: nao conferi se ha outro codigo vivo`, err);
    return criada;
  }
  const fica = reaproveitavel(lista, escada, estado.degraus);
  if (!fica || lista.length === 1) return criada;
  for (const c of lista) {
    if (c.id !== fica.id) await cancelarSubstituida(c, { id: fica.id, paymentId: fica.asaas_payment_id });
  }
  return fica.id === criada.cobrancaId ? criada : respostaDaCobranca(fica);
}

export async function criarCobrancaPacote(args: {
  userId: string; grau: Grau; cpf?: unknown; usarCpfSalvo?: unknown;
}): Promise<PixProdutoCriado & { grau: Grau }> {
  const { userId, grau } = args;
  const conta = await contaComPacote(userId);
  const cpf = await cpfDoPedido(args);
  if (!asaasHabilitado()) throw new ApiError(503, 'Pix indisponível agora.');

  if (await temPacote(userId)) throw new JaTemProdutoError();
  if (await pagoSemLiberar(userId)) throw new PagoAguardandoLiberacaoError();

  const sit = await situacaoComOferta(conta);
  const estado = await lerEstado(userId);
  const vigente = escadaVigente(estado, sit);
  if (!vigente) throw new PacoteError(409, 'sem_oferta', 'preco_nao_compensa');
  const preco = vigente.escada[grau];
  if (preco === null) throw new PacoteError(409, 'degrau_encerrado');

  // Um código vivo mais barato (ou este mesmo) volta como está, se o degrau dele ainda está aberto.
  const abertas = await pendentes(userId);
  const viva = reaproveitavel(abertas, vigente.escada, estado.degraus);
  if (viva && (Number(viva.valor) < preco || (Number(viva.valor) === preco && viva.cpf === cpf))) {
    logger.info('pacote', `cobranca ${viva.id} reaproveitada`);
    return { ...respostaDaCobranca(viva), grau: grauDoValor(vigente.escada, Number(viva.valor)) ?? grau };
  }

  // Daqui em diante cria: down recusado, gasto ou nunca mostrado não gera cobrança.
  if (grau !== 'up' && !degrauVivo(estado.degraus[grau])) throw new PacoteError(409, 'degrau_encerrado');

  const escada = await congelar(userId, vigente);
  const valor = escada[grau];
  if (valor === null) throw new PacoteError(409, 'degrau_encerrado');
  const nova = await emitirCobranca({ userId, produto: PACOTE_ID, nome: PACOTE_NOME, valor, cpf, antiga: abertas[0] ?? null });

  // Recusou enquanto o Pix era criado: este código não vai para a tela.
  const depois = await lerEstado(userId);
  if ((depois.degraus[grau]?.recusado_em ?? null) !== (estado.degraus[grau]?.recusado_em ?? null)) {
    await cancelarPixDoDegrau(userId, escada, grau);
    throw new PacoteError(409, 'degrau_encerrado');
  }
  const r = await deixarUmSo(userId, nova, escada, depois);
  if (r.cobrancaId === nova.cobrancaId) {
    await registrarEvento(userId, 'pix_gerado', {
      grau, preco: valor, soma: sit.soma, faixa: escada.faixa, origem: estado.degraus[grau]?.origem ?? null,
    });
  }
  return { ...r, grau: grauDoValor(escada, r.valor) ?? grau };
}
