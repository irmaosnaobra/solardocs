/**
 * PACOTE DE FERRAMENTAS: o que a conta tem de próprio, o que falta e quanto isso soma nos preços avulsos.
 *
 * Leitura ESTRITA, à parte do `acessos()` de propósito: ele engole erro (certo para um portão), e aqui um erro faria a
 * conta parecer sem ferramenta e a soma mostrada seria falsa. Qualquer falha vira motivo `indisponivel`.
 *
 * Própria = o que a pessoa usa mesmo sem assinatura. O Fecha Vendas que vem na assinatura não falta e não é próprio; o
 * adicional mensal falta (o pacote troca a mensalidade) e não é próprio.
 */

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { PRODUTOS } from './catalogo';
import { assinaturaAbreCurso } from './acessos';
import { brindeFechaVendasVale } from './adicionaisCorte';
import { lerObsDoAdicional, produtosDaLista } from './adicionais';
import { PREFIXO_CONTRATO_ADICIONAL } from './adicionaisPix';
import { bumpsDeContratoVivo } from './adicionaisPlanoPix';
import { pedidosPagosDaConta } from './kitPedidos';
import { temCompraLimpapro } from './limpapro';
import { temPacote } from './pacotePosse';
import { SOMA_MINIMA, pacoteLigado, pacoteLigadoPara, type Faixa } from './pacoteRegras';

export type Motivo =
  | 'nao_assinante' | 'ja_tem_pacote' | 'tem_todas' | 'falta_pouco'
  | 'adicional_no_pix_do_plano' | 'preco_nao_compensa' | 'indisponivel';

export interface ItemQueFalta { id: string; nome: string; preco: number; /** A conta já usa pagando por mês. */ porMes: boolean }

export interface Situacao {
  assinaturaPaga: boolean;
  proprias: string[];
  falta: ItemQueFalta[];
  /** Soma dos preços avulsos do que falta, em reais. */
  soma: number;
  faixa: Faixa;
  /** Tem adicional mensal que ainda renova. */
  adicionalAtivo: boolean;
  /** Por que não há oferta. null = há. */
  motivo: Motivo | null;
}

export interface ContaDoPacote {
  id: string; email: string; whatsapp: string | null; plano: string | null; plano_expira_em: string | null;
  billing_status: string | null; is_admin: boolean; curso_vitalicio: boolean; app_instalado_em: string | null;
}

const COLUNAS_CONTA = 'id, email, whatsapp, plano, plano_expira_em, billing_status, is_admin, app_instalado_em';

/** A conta, com erro de leitura lançado. `curso_vitalicio` que ainda não existe no banco vale "ninguém tem" (como no kitController). */
export async function lerContaDoPacote(userId: string): Promise<ContaDoPacote | null> {
  const ler = (colunas: string) => supabase.from('users').select(colunas).eq('id', userId).maybeSingle();
  let { data, error } = await ler(`${COLUNAS_CONTA}, curso_vitalicio`);
  if (error && (error.code === '42703' || /curso_vitalicio/.test(error.message || ''))) ({ data, error } = await ler(COLUNAS_CONTA));
  if (error) throw new Error(`users: ${error.message ?? 'erro'}`);
  const u = data as unknown as Partial<ContaDoPacote> | null;
  if (!u) return null;
  return {
    id: userId, email: String(u.email ?? '').trim(), whatsapp: u.whatsapp ?? null, plano: u.plano ?? null,
    plano_expira_em: u.plano_expira_em ?? null, billing_status: u.billing_status ?? null, is_admin: !!u.is_admin,
    curso_vitalicio: u.curso_vitalicio === true, app_instalado_em: u.app_instalado_em ?? null,
  };
}

/** A assinatura desta conta abre as ferramentas do pacote? undefined = não deu para ler. */
export async function assinaturaAtivaDaConta(userId: string): Promise<boolean | undefined> {
  const conta = await lerContaDoPacote(userId).catch(() => null);
  return conta ? assinaturaAbreCurso(conta) : undefined;
}

/** A chave de venda vale para esta conta e ela assina? (quem assina não recebe a sugestão do próximo avulso) */
export async function pacoteValeParaAssinante(userId: string): Promise<boolean> {
  if (!pacoteLigado()) return false;
  const conta = await lerContaDoPacote(userId).catch(() => null);
  return !!conta && pacoteLigadoPara(conta.email) && assinaturaAbreCurso(conta);
}

interface Posse { produto: string; origem: string; expira_em: string | null; obs: string | null; order_id: string | null }

const ORIGENS_PROPRIAS = new Set(['compra', 'cortesia', 'admin']);
const vale = (p: Posse): boolean => !p.expira_em || new Date(p.expira_em).getTime() > Date.now();
/** Posse sem data é para sempre, mesmo com o carimbo antigo de adicional (avulso comprado depois de o mensal vencer). */
const ehAdicional = (p: Posse): boolean => !!p.expira_em && lerObsDoAdicional(p.obs) !== null;
/** Bump pago dentro do Pix do plano: o contrato tem valor fixo e o cancelamento recusa tirar só o adicional. */
const noPixDoPlano = (p: Posse): boolean =>
  lerObsDoAdicional(p.obs)?.meio === 'pix' && !String(p.order_id ?? '').startsWith(PREFIXO_CONTRATO_ADICIONAL);

const semOferta = (motivo: Motivo, assinaturaPaga: boolean): Situacao =>
  ({ assinaturaPaga, proprias: [], falta: [], soma: 0, faixa: 'padrao', adicionalAtivo: false, motivo });

async function levantar(conta: ContaDoPacote): Promise<Situacao> {
  const assinaturaPaga = assinaturaAbreCurso(conta);
  if (conta.is_admin) return semOferta('tem_todas', assinaturaPaga);
  if (await temPacote(conta.id)) return semOferta('ja_tem_pacote', assinaturaPaga);
  if (!assinaturaPaga) return semOferta('nao_assinante', false);

  const [posses, pedidos, comprouLimpapro, brinde, bumps] = await Promise.all([
    supabase.from('entitlements').select('produto, origem, expira_em, obs, order_id').eq('user_id', conta.id),
    pedidosPagosDaConta(conta.id, conta.email, { lancarErro: true }),
    temCompraLimpapro({ email: conta.email, whatsapp: conta.whatsapp, lancarErro: true }),
    brindeFechaVendasVale(conta.email, { lancarErro: true }),
    bumpsDeContratoVivo(conta.id, conta.email),
  ]);
  if (posses.error) throw new Error(`entitlements: ${posses.error.message ?? 'erro'}`);
  const validas = ((posses.data ?? []) as Posse[]).filter(vale);
  // Cancelado e ainda dentro do mês pago não renova: não é "pago por mês".
  const mensais = validas.filter((p) => ehAdicional(p) && !lerObsDoAdicional(p.obs)?.cancelando);

  const minhas = new Set(validas.filter((p) => !ehAdicional(p) && ORIGENS_PROPRIAS.has(p.origem)).map((p) => p.produto));
  // A concessão da assinatura também grava linha paga, de valor 0: tira o curso da falta, mas não é compra.
  const cursoDaAssinatura = brinde || pedidos.some((p) => p.segmento === 'assinatura');
  if (pedidos.some((p) => p.segmento !== 'assinatura') || conta.curso_vitalicio) minhas.add('curso-fechamento');
  if (comprouLimpapro) minhas.add('curso-limpapro');

  const porMes = new Set([...mensais.map((p) => p.produto), ...produtosDaLista(bumps)]);
  const falta = PRODUTOS
    .filter((p) => !minhas.has(p.id) && !(p.naAssinatura && cursoDaAssinatura))
    .map((p) => ({ id: p.id, nome: p.nome, preco: p.preco, porMes: porMes.has(p.id) }));
  const proprias = PRODUTOS.filter((p) => minhas.has(p.id)).map((p) => p.id);
  const soma = falta.reduce((s, p) => s + p.preco, 0);

  const motivo: Motivo | null = !falta.length ? 'tem_todas'
    : bumps.length || mensais.some(noPixDoPlano) ? 'adicional_no_pix_do_plano'
      : soma < SOMA_MINIMA ? 'falta_pouco' : null;
  return { assinaturaPaga, proprias, falta, soma, faixa: proprias.length ? 'especial' : 'padrao', adicionalAtivo: porMes.size > 0, motivo };
}

/** Nunca lança: erro de leitura é motivo `indisponivel`, e com ele nada é congelado nem cobrado. */
export async function situacaoDaConta(conta: ContaDoPacote): Promise<Situacao> {
  try {
    return await levantar(conta);
  } catch (err) {
    logger.error('pacote', 'nao consegui levantar a situacao da conta', err);
    return semOferta('indisponivel', false);
  }
}
