/**
 * O que o anual por Pix guarda em `system_state` (travas, marcas de uma vez só) e a leitura das cobranças em `produto_cobrancas`.
 * Erro de banco sempre LANÇA `ErroDeBanco`: aqui se decide dinheiro, e "não consegui ler" nunca pode parecer "não existe".
 */

import { randomUUID } from 'crypto';
import { supabase } from '../utils/supabase';
import { sendOpsAlert } from '../utils/mailer';
import { emSegundoPlano } from '../utils/waitUntil';
import { sendWhatsApp } from './agents/zapiClient';
import { ErroDeBanco } from './produtos/acessos';
import { resumoDoErro } from './upsellAnualRegras';
import { COLUNAS_DA_COBRANCA, CONTRATO_VIVO, PRODUTO_ANUAL_PIX, chaveAviso, type CobrancaAnual } from './anualPixRegras';

const TELEFONE_DO_DONO = '34991360223';
/** Trava mais velha que isto é de uma execução que morreu. */
const TRAVA_ABANDONADA_MS = 180_000;

export const logDoAnualPix = (passo: string, err: unknown): void => console.error(`[anual-pix] ${passo}:`, resumoDoErro(err));

export async function lerEstado<T>(key: string): Promise<T | null> {
  const { data, error } = await supabase.from('system_state').select('value').eq('key', key).maybeSingle();
  if (error) throw new ErroDeBanco('system_state', error);
  return ((data as { value?: T } | null)?.value ?? null) as T | null;
}

/** INSERT: só um consegue. `false` = a chave já existia. */
export async function gravarUmaVez(key: string, value: unknown): Promise<boolean> {
  const { error } = await supabase.from('system_state').insert({ key, value });
  if (!error) return true;
  if ((error as { code?: string }).code === '23505') return false;
  throw new ErroDeBanco('system_state', error);
}

export async function gravarPorCima(key: string, value: unknown): Promise<void> {
  const { error } = await supabase.from('system_state').upsert({ key, value }, { onConflict: 'key' });
  if (error) throw new ErroDeBanco('system_state', error);
}

const soltar = async (key: string, token: string): Promise<void> => {
  const { error } = await supabase.from('system_state').delete().eq('key', key).eq('value->>token', token);
  if (error) logDoAnualPix('soltar a trava', error);
};

/** Roda `fn` se conseguir a trava. `{ocupada:true}` = outra chamada está com ela. Sem banco para travar, LANÇA (não roda solta). */
export async function comTrava<T>(key: string, fn: () => Promise<T>): Promise<{ ocupada: true } | { ocupada: false; valor: T }> {
  const token = randomUUID();
  const minha = { em: new Date().toISOString(), token };
  if (!(await gravarUmaVez(key, minha))) {
    const atual = await lerEstado<{ em?: string; token?: string }>(key);
    const idade = Date.now() - Date.parse(String(atual?.em ?? ''));
    if (atual?.token && idade <= TRAVA_ABANDONADA_MS) return { ocupada: true };
    // Só apaga a trava que foi lida: se outra chamada já a tomou, o token é outro e o INSERT abaixo perde.
    if (atual?.token) await soltar(key, atual.token);
    if (!(await gravarUmaVez(key, minha))) return { ocupada: true };
  }
  try {
    return { ocupada: false, valor: await fn() };
  } finally {
    await soltar(key, token).catch((err) => logDoAnualPix('soltar a trava', err));
  }
}

/** A cobrança do anual por este campo. Só as do anual: linha de produto da loja nunca volta daqui. */
export async function lerCobranca(campo: 'id' | 'asaas_payment_id', valor: string): Promise<CobrancaAnual | null> {
  const { data, error } = await supabase.from('produto_cobrancas').select(COLUNAS_DA_COBRANCA)
    .eq(campo, valor).eq('produto', PRODUTO_ANUAL_PIX).maybeSingle();
  if (error) throw new ErroDeBanco('produto_cobrancas', error);
  return (data as unknown as CobrancaAnual | null) ?? null;
}

/** As cobranças do anual desta conta, da mais nova para a mais velha. */
export async function cobrancasDaConta(userId: string): Promise<CobrancaAnual[]> {
  const { data, error } = await supabase.from('produto_cobrancas').select(COLUNAS_DA_COBRANCA)
    .eq('user_id', userId).eq('produto', PRODUTO_ANUAL_PIX).order('criado_em', { ascending: false }).limit(50);
  if (error) throw new ErroDeBanco('produto_cobrancas', error);
  return (data ?? []) as unknown as CobrancaAnual[];
}

/** Muda o status só se ele ainda for um dos esperados. Devolve se mudou. */
export async function mudarStatus(id: string, de: string[], campos: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await supabase.from('produto_cobrancas').update(campos).eq('id', id).in('status', de).select('id');
  if (error) throw new ErroDeBanco('produto_cobrancas', error);
  return Array.isArray(data) && data.length > 0;
}

export interface ContratoMensal {
  id: string; user_id: string | null; email: string; contract_id: string; status: string; modo: string | null;
  authorization_id: string | null; subscription_id: string | null; valor: number | string;
  cpf_cnpj: string | null; ultimo_pagamento_em: string | null; ultimo_pagamento_id: string | null; created_at: string | null;
}

const COLUNAS_DO_CONTRATO =
  'id, user_id, email, contract_id, status, modo, authorization_id, subscription_id, valor, cpf_cnpj, ultimo_pagamento_em, ultimo_pagamento_id, created_at';

/** As mensalidades por Pix da conta, da mais nova para a mais velha: as dela e as que nasceram só com o e-mail, sem usuário. */
export async function contratosDaConta(userId: string, email: string): Promise<ContratoMensal[]> {
  const daConta = await supabase.from('asaas_pix_assinaturas').select(COLUNAS_DO_CONTRATO).eq('user_id', userId);
  if (daConta.error) throw new ErroDeBanco('asaas_pix_assinaturas', daConta.error);
  const semDono = await supabase.from('asaas_pix_assinaturas').select(COLUNAS_DO_CONTRATO).eq('email', email).is('user_id', null);
  if (semDono.error) throw new ErroDeBanco('asaas_pix_assinaturas', semDono.error);
  return ([...(daConta.data ?? []), ...(semDono.data ?? [])] as unknown as ContratoMensal[])
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
}

export const contratosVivos = (lista: ContratoMensal[]): ContratoMensal[] => lista.filter((c) => CONTRATO_VIVO.includes(c.status));

async function entregarAoDono(texto: string): Promise<void> {
  try {
    await sendWhatsApp(TELEFONE_DO_DONO, texto, 'solardoc');
  } catch (err) {
    logDoAnualPix('WhatsApp do dono (indo por e-mail)', err);
    const corpo = texto.replace(/\*/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    await sendOpsAlert('Plano anual por Pix: conferir', `<p style="white-space:pre-line">${corpo}</p>`);
  }
}

/** Alerta só para o dono (pode levar o e-mail do cliente), uma vez por `id` e `tipo`. Nunca lança. Se não saiu por nenhum canal, tenta de novo depois. */
export async function avisarDonoUmaVez(id: string, tipo: string, texto: string): Promise<void> {
  const chave = chaveAviso(id, tipo);
  try {
    if (!(await gravarUmaVez(chave, { em: new Date().toISOString() }))) return;
  } catch (err) {
    // Sem a marca o aviso ainda sai: repetido é melhor que perdido.
    logDoAnualPix(`marca do aviso ${tipo}`, err);
  }
  const envio = entregarAoDono(texto).catch(async (err) => {
    logDoAnualPix(`AVISO NAO SAIU (${tipo}) id=${id}`, err);
    await supabase.from('system_state').delete().eq('key', chave);
  }).catch((err) => logDoAnualPix(`desmarcar o aviso ${tipo}`, err));
  if (!emSegundoPlano(envio, 'anual-pix-aviso')) await envio;
}
