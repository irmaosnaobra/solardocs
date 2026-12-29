/**
 * PLANO ANUAL (R$ 564) PARA QUEM PAGA POR PIX DO ASAAS: regras puras, sem banco nem rede.
 *
 * O caminho do cartão (upsellAnual*.ts) troca a assinatura na Stripe. Aqui não há assinatura para trocar: é uma cobrança Pix
 * avulsa, guardada em `produto_cobrancas` com produto 'plano-anual', que soma 12 meses ao acesso e encerra a mensalidade.
 */

import { ANUAL_CENTAVOS } from './precoAnual';

export const PRODUTO_ANUAL_PIX = 'plano-anual';
export const PRODUTO_VENDA_ANUAL_PIX = 'VIP ANUAL (upsell Pix)';
export const PREFIXO_REF_ANUAL = 'anual:';
/** O menor valor que o VIP mensal já teve no Pix: separa a mensalidade da entrada de R$ 19, do PRO e da cortesia. */
export const MENSALIDADE_MINIMA = 49;

export const DIA_MS = 86_400_000;
/** Só reaproveita o código que ainda dá tempo de pagar. */
export const REUSO_MIN_VALIDADE_MS = 15 * 60_000;
export const CONSULTA_INTERVALO_MS = 5_000;
/** Até quando o prazo do anual é conferido e regravado (um débito mensal no mesmo segundo grava por cima, sem condição). */
export const JANELA_DO_PRAZO_MS = 24 * 3_600_000;
/** Quem tem mais acesso que isto já recebeu vários meses por outro caminho. */
export const PRAZO_LONGO_MS = 60 * DIA_MS;

export const STATUS_ASAAS_PAGO = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
export const CONTRATO_VIVO = ['pendente', 'ativo', 'inadimplente'];

/** Falha para o lado seguro: sem a variável não há oferta nem cobrança nova. Pix já gerado é honrado sempre. */
export const anualPixLigado = (): boolean => (process.env.UPSELL_ANUAL_PIX_LIGADO || '').trim() === '1';

/** Lista de teste só do Pix (UPSELL_ANUAL_PIX_SO_EMAILS). Vazia ou ausente: todos. */
export function foraDaListaDoPix(email: string | null | undefined): boolean {
  const bruto = (process.env.UPSELL_ANUAL_PIX_SO_EMAILS || '').trim();
  if (!bruto) return false;
  const alvo = String(email ?? '').trim().toLowerCase();
  return !alvo || !bruto.split(',').some((e) => e.trim().toLowerCase() === alvo);
}

export const refDaCobranca = (cobrancaId: string, userId: string): string => `${PREFIXO_REF_ANUAL}${cobrancaId}:${userId}`;

export const ehRefDoAnual = (ref: unknown): boolean => String(ref ?? '').trim().startsWith(PREFIXO_REF_ANUAL);

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const RE_REF = new RegExp(`^anual:(${UUID}):(${UUID})$`, 'i');
export const RE_UUID = new RegExp(`^${UUID}$`, 'i');

export function lerRef(ref: unknown): { cobrancaId: string; userId: string } | null {
  const m = RE_REF.exec(String(ref ?? '').trim());
  return m ? { cobrancaId: m[1]!, userId: m[2]! } : null;
}

/** Centavos de um valor em reais; NaN quando não é número. */
export const centavosDe = (v: unknown): number =>
  (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Math.round(Number(v) * 100) : NaN);

export const valorEhDoAnual = (v: unknown): boolean => centavosDe(v) === ANUAL_CENTAVOS;

/** Mais 12 meses, em UTC. 29/02 vira 28/02 (o JavaScript sozinho iria para 01/03). */
export function somar12Meses(baseMs: number): Date {
  const d = new Date(baseMs);
  const mes = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  if (d.getUTCMonth() !== mes) d.setUTCDate(0);
  return d;
}

/** De onde os 12 meses contam: do fim do prazo atual, ou de agora se ele já passou. */
export function baseDoAnual(planoExpiraEm: string | null | undefined, agoraMs: number): number {
  const prazo = Date.parse(String(planoExpiraEm ?? ''));
  return Number.isFinite(prazo) && prazo > agoraMs ? prazo : agoraMs;
}

export const diaEmBrasilia = (d: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);

/** O dia em que o cliente pagou, como o Asaas informa (na cobrança e no evento). */
export const dataDoPagamento = (p: { clientPaymentDate?: string | null; paymentDate?: string | null; confirmedDate?: string | null } | null | undefined): string | null =>
  p?.clientPaymentDate || p?.paymentDate || p?.confirmedDate || null;

/**
 * Até que instante um contrato mensal conta como "de antes do anual". O Asaas dá só o dia do pagamento, sem hora: vale até o fim desse dia
 * em Brasília, porque quem assina a mensalidade e paga o anual no mesmo dia é o caso comum. Nunca depois da hora em que soubemos do pagamento.
 */
export function corteDoPagamento(dataPaga: string | null | undefined, sabidoEm: string): string {
  const dia = /^\d{4}-\d{2}-\d{2}/.exec(String(dataPaga ?? ''))?.[0];
  const fim = Date.parse(`${dia}T23:59:59.999-03:00`);
  return Number.isFinite(fim) && fim < Date.parse(sabidoEm) ? new Date(fim).toISOString() : sabidoEm;
}

export const chaveCriando = (userId: string): string => `anual_pix_criando:${userId}`;
export const chaveDono = (userId: string): string => `anual_pix_dono:${userId}`;
export const chaveAte = (cobrancaId: string): string => `anual_pix_ate:${cobrancaId}`;
export const chavePassos = (cobrancaId: string): string => `anual_pix_passos:${cobrancaId}`;
export const chaveTravaDosPassos = (cobrancaId: string): string => `anual_pix_passos_trava:${cobrancaId}`;
export const chaveAviso = (id: string, tipo: string): string => `anual_pix_aviso:${id}:${tipo}`;
export const chaveResposta = (userId: string, comprovante: string): string => `anual_pix_resposta:${userId}:${comprovante}`;
export const idDaVenda = (cobrancaId: string): string => `asaas_anual:${cobrancaId}`;

export interface CobrancaAnual {
  id: string;
  /** null se a conta foi apagada. */
  user_id: string | null;
  produto: string;
  valor: number | string;
  asaas_payment_id: string;
  status: 'pendente' | 'pago' | 'expirado' | 'cancelado' | 'reembolsado';
  qr_payload: string | null;
  qr_imagem: string | null;
  expira_em: string | null;
  criado_em: string;
  pago_em: string | null;
  liberado_em: string | null;
  consultado_em: string | null;
}

/** Sem o CPF, de propósito: nada fora da criação precisa dele. */
export const COLUNAS_DA_COBRANCA =
  'id, user_id, produto, valor, asaas_payment_id, status, qr_payload, qr_imagem, expira_em, criado_em, pago_em, liberado_em, consultado_em';

export interface PixPendente { cobrancaId: string; valor: number; qrPayload: string; qrImagemBase64: string; expiraEm: string }

export type OfertaPix =
  | { elegivel: false; motivo: string }
  | {
    elegivel: true; meio: 'pix'; valorAnual: number; equivMes: number; valorMensal: number; economiaAno: number;
    acessoAte: string; precisaCpf: boolean; mensalidadeViva: boolean; pendente: PixPendente | null;
  };

export type StatusAnualPix =
  | { status: 'pendente'; liberado: false; expiraEm: string | null }
  | { status: 'pago'; liberado: false }
  | { status: 'pago'; liberado: true; acessoAte: string; mensalidadeEncerrada: boolean }
  | { status: 'expirado' | 'cancelado' | 'reembolsado'; liberado: false };

export const codigoDaCobranca = (c: CobrancaAnual): PixPendente => ({
  cobrancaId: c.id, valor: Number(c.valor), qrPayload: String(c.qr_payload ?? ''), qrImagemBase64: String(c.qr_imagem ?? ''),
  expiraEm: new Date(Date.parse(String(c.expira_em))).toISOString(),
});
