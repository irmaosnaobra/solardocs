/**
 * Quem vê a oferta do anual por Pix, e com que números. Só leitura: nada aqui cobra, grava ou avisa.
 * Qualquer erro de leitura vira `indisponivel`, nunca "elegível".
 */

import { supabase } from '../utils/supabase';
import { documentoSoDigitos } from '../utils/documento';
import { ANUAL_EQUIV_MES, ANUAL_VALOR, FERRAMENTAS_DO_ANUAL } from './precoAnual';
import { chaveAdicionaisDoPlano } from './produtos/adicionaisPlanoPix';
import { normalizarAdicionais, produtosDoItem } from './produtos/adicionais';
import { ErroDeBanco } from './produtos/acessos';
import { ultimoCpf } from './produtos/produtoPix';
import { VALOR_RENOVACAO_PIX } from './agents/whatsapp/pixComprovanteService';
import { situacao } from './upsellAnual';
import { lerConta, type ContaDoUpsell } from './upsellAnualRegistro';
import { cobrancasDaConta, contratosDaConta, contratosVivos, lerEstado, logDoAnualPix, type ContratoMensal } from './anualPixEstado';
import {
  MENSALIDADE_MINIMA, PRAZO_LONGO_MS, anualPixLigado, baseDoAnual, chaveDono, codigoDaCobranca, diaEmBrasilia, foraDaListaDoPix, somar12Meses,
  type OfertaPix, type PixPendente,
} from './anualPixRegras';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type AvaliacaoPix =
  | {
    ok: true; conta: ContaDoUpsell; base: number; ate: Date; valorMensal: number; economiaAno: number;
    /** Só dígitos. Nunca sai da API: vira `precisaCpf`. */
    documento: string | null; mensalidadeViva: boolean;
  }
  | { ok: false; motivo: string };

const nao = (motivo: string): AvaliacaoPix => ({ ok: false, motivo });
const PREFIXOS_DE_VENDA_PIX = ['asaas_avulso:', 'pix:', 'admin_pix:'];

/** Pagou a mensalidade por Pix sem contrato (código avulso, comprovante, liberação do admin)? A entrada de R$ 19 e a cortesia não contam. */
async function pagouMensalidadeAvulsa(email: string): Promise<boolean> {
  const { data, error } = await supabase.from('sales').select('checkout_session_id, valor').eq('email', email);
  if (error) throw new ErroDeBanco('sales', error);
  return ((data ?? []) as Array<{ checkout_session_id?: string | null; valor?: number | string | null }>).some((v) =>
    PREFIXOS_DE_VENDA_PIX.some((p) => String(v.checkout_session_id ?? '').startsWith(p)) && Number(v.valor) >= MENSALIDADE_MINIMA);
}

/** O contrato leva adicional que o anual não inclui? Encerrar a mensalidade tiraria algo que o cliente paga. */
async function temAdicionalForaDoAnual(contratos: ContratoMensal[]): Promise<boolean> {
  for (const c of contratos) {
    // Leitura própria, e não `lerAdicionaisDoPlano`: aquela engole o erro, e aqui "não li" não pode virar "não tem".
    const guardado = await lerEstado<{ itens?: unknown }>(chaveAdicionaisDoPlano(c.contract_id));
    const produtos = normalizarAdicionais(guardado?.itens).flatMap(produtosDoItem);
    if (!produtos.every((p) => FERRAMENTAS_DO_ANUAL.includes(p))) return true;
  }
  return false;
}

export async function avaliarAnualPix(stripe: any, userId: string): Promise<AvaliacaoPix> {
  if (!anualPixLigado()) return nao('desligado');
  try {
    // Fora da lista de teste: antes de qualquer chamada à Stripe.
    if (foraDaListaDoPix((await lerConta(userId))?.email)) return nao('desligado');
    const { conta, el } = await situacao(stripe, userId);
    // Assinatura no cartão que poderia trocar para o anual: o caminho dela é o outro.
    if (el.ok) return nao('desligado');
    if (el.motivo !== 'sem_assinatura_cartao') return nao(el.motivo);
    if (!conta) return nao('indisponivel');

    if ((await cobrancasDaConta(userId)).some((c) => c.status === 'pago')) return nao('ja_anual');
    // Já houve um anual por Pix nesta conta (mesmo devolvido): um segundo pagamento não somaria meses sozinho.
    if (await lerEstado(chaveDono(userId))) return nao('ja_anual');

    const { data, error } = await supabase.from('users').select('plano, plano_expira_em, billing_status').eq('id', userId).maybeSingle();
    if (error) throw new ErroDeBanco('users', error);
    const u = (data ?? {}) as { plano?: string | null; plano_expira_em?: string | null; billing_status?: string | null };
    if (u.plano === 'pro') return nao('sem_economia');
    const agora = Date.now();
    const prazo = Date.parse(String(u.plano_expira_em ?? ''));
    if (u.plano !== 'ilimitado' || !(prazo > agora) || u.billing_status !== 'active') return nao('pix_nao_em_dia');
    if (prazo - agora > PRAZO_LONGO_MS) return nao('ja_anual');

    const contratos = await contratosDaConta(userId, conta.email);
    const pagos = contratos.filter((c) => c.ultimo_pagamento_em);
    if (!pagos.length && !(await pagouMensalidadeAvulsa(conta.email))) return nao('sem_pagamento_pix');
    const vivos = contratosVivos(contratos);
    if (await temAdicionalForaDoAnual(vivos)) return nao('adicional_incompativel');

    // O valor cheio do contrato, nunca o 1º mês com cupom.
    const valorMensal = Number((vivos[0] ?? pagos[0])?.valor) || VALOR_RENOVACAO_PIX;
    const economiaAno = Math.round((valorMensal * 12 - ANUAL_VALOR) * 100) / 100;
    if (economiaAno <= 0) return nao('sem_economia');

    const base = baseDoAnual(u.plano_expira_em, agora);
    const documento = documentoSoDigitos(contratos.find((c) => documentoSoDigitos(c.cpf_cnpj))?.cpf_cnpj)
      ?? documentoSoDigitos(await ultimoCpf(userId));
    return { ok: true, conta, base, ate: somar12Meses(base), valorMensal, economiaAno, documento, mensalidadeViva: vivos.length > 0 };
  } catch (err) {
    logDoAnualPix('avaliar a oferta', err);
    return nao('indisponivel');
  }
}

/** O código que a pessoa já gerou e ainda pode pagar: quem recarrega a página volta ao mesmo QR. */
export async function cobrancaPendente(userId: string): Promise<PixPendente | null> {
  const c = (await cobrancasDaConta(userId)).find((x) =>
    x.status === 'pendente' && !!x.qr_payload && !!x.qr_imagem && Date.parse(String(x.expira_em ?? '')) > Date.now());
  return c ? codigoDaCobranca(c) : null;
}

export async function ofertaPix(stripe: any, userId: string): Promise<OfertaPix> {
  const a = await avaliarAnualPix(stripe, userId);
  if (!a.ok) return { elegivel: false, motivo: a.motivo };
  try {
    return {
      elegivel: true, meio: 'pix', valorAnual: ANUAL_VALOR, equivMes: ANUAL_EQUIV_MES, valorMensal: a.valorMensal, economiaAno: a.economiaAno,
      acessoAte: diaEmBrasilia(a.ate), precisaCpf: !a.documento, mensalidadeViva: a.mensalidadeViva, pendente: await cobrancaPendente(userId),
    };
  } catch (err) {
    logDoAnualPix('ler o Pix pendente', err);
    return { elegivel: false, motivo: 'indisponivel' };
  }
}
