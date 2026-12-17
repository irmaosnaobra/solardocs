// ─────────────────────────────────────────────────────────────────────────────
// ALERTA URGENTE DE REVENDEDOR NEXUS (16/12/2026)
//
// Quem se cadastra em /nexus/interesse como "Minicarro sem placa para área fechada" querendo REVENDER cai aqui: o dono
// recebe 1 mensagem no WhatsApp, pela linha 'solardoc' (a mesma do aviso de venda), nunca pela linha IO.
// QUEM RECEBE: só o `TELEFONE_DO_DONO`; `NEXUS_REVENDA_AVISO_PHONES` (separada por vírgula, no máximo 2 números)
// substitui os destinos, com `intervaloEntreEnvios()` entre um e outro.
//
// É formulário público que dispara mensagem, então tem trava (chefe-antiban):
//  - `NEXUS_REVENDA_AVISO_OFF=1` desliga tudo;
//  - com `ZAPI_SOLARDOC_VIA_IO=1` o envio 'solardoc' sairia fisicamente pela linha IO: o alerta fica desligado;
//  - 1 aviso por telefone a cada 24 h: claim atômica em `system_state` (insert; 23505 = já existe; claim com mais de 24 h
//    é retomada por update condicional ao `updated_at` que a leitura viu, então só uma chamada passa);
//  - teto GLOBAL em JANELA DESLIZANTE de 60 min: 10 chaves-vaga fixas; cada vaga guarda o `updated_at` do último uso e só
//    é reutilizada depois de 60 min (insert ou update condicional ao `updated_at` visto: concorrência otimista). Em
//    qualquer janela de 60 min saem no máximo 10 alertas, inclusive na virada da hora;
//  - telefone de TESTE (5534900000xx) usa teto próprio de 3 por hora, separado do real, para um robô não esgotar os reais;
//  - nunca reenvia: `sendWhatsApp(..., retries = 0)` faz uma tentativa só; erro ambíguo só vai para o log.
// O texto do lead é limpo (sem quebra de linha, espaços juntos, nome e cidade em 60, "Outro" em 80).
// Telefone de teste também avisa, com "[TESTE] " no começo.
// Nunca lança: roda em segundo plano (emSegundoPlano) depois da resposta HTTP.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { sendWhatsApp, solardocViaIo } from '../agents/zapiClient';
import { TELEFONE_DO_DONO, intervaloEntreEnvios } from '../avisoVendaCurto';

export const FAIXA_UNIDADES_VALIDAS = ['menos_10', '10_19', '20_29', '30_49', '50_99', '100_mais'] as const;
export const ROTULO_FAIXA: Record<string, string> = {
  menos_10: 'Menos de 10', '10_19': 'De 10 a 19', '20_29': 'De 20 a 29',
  '30_49': 'De 30 a 49', '50_99': 'De 50 a 99', '100_mais': '100 ou mais',
};

export const PREFIXO_CLAIM_TEL = 'nexus_revenda_aviso:tel:';
export const PREFIXO_VAGA = 'nexus_revenda_aviso:vaga:';
export const PREFIXO_VAGA_TESTE = 'nexus_revenda_aviso:vaga_teste:';
export const JANELA_TEL_MS = 24 * 60 * 60_000;
export const JANELA_TETO_MS = 60 * 60_000;
export const TETO_REAL = 10;
export const TETO_TESTE = 3;
export const MAX_DESTINOS = 2;
const MAX_NOME = 60;
const MAX_OUTRO = 80;

export interface AlertaRevenda {
  nome: string;
  faixa: string;
  cidade: string;
  uf: string;
  telefone: string;
  /** Já com os rótulos em português, ou vazio. */
  paraQuem?: string;
  teste?: boolean;
}

/** Texto de lead vira uma linha só: sem controle (\r, \n, tab), espaços juntos, cortado em `max`. */
export function limparTexto(v: unknown, max: number): string {
  // eslint-disable-next-line no-control-regex
  return String(v ?? '').replace(/[\u0000-\u001f\u007f\u00a0\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

export function textoAlertaRevenda(a: AlertaRevenda): string {
  const linhas = [
    `${a.teste ? '[TESTE] ' : ''}🚨 URGENTE: revendedor NEXUS`,
    `${limparTexto(a.nome, MAX_NOME)} quer revender ${ROTULO_FAIXA[a.faixa] ?? limparTexto(a.faixa, 20)} minicarros.`,
    `${limparTexto(a.cidade, MAX_NOME)}/${limparTexto(a.uf, 2)}`,
    `WhatsApp: wa.me/${String(a.telefone).replace(/\D/g, '')}`,
  ];
  const paraQuem = limparTexto(a.paraQuem, 600);
  if (paraQuem) linhas.push(`Vai vender para: ${paraQuem}`);
  linhas.push('Cadastro feito agora no link da bio.');
  return linhas.join('\n');
}

/** "Outro: <texto>" do local de uso, já limpo e cortado em 80. */
export const outroLimpo = (v: unknown): string => limparTexto(v, MAX_OUTRO);

export const avisoDesligado = (): boolean => /^(1|true|on|sim)$/i.test((process.env.NEXUS_REVENDA_AVISO_OFF ?? '').trim());

/** O dono, ou os números da env (sem repetir, no máximo 2). */
export function destinosRevenda(): string[] {
  const bruto = (process.env.NEXUS_REVENDA_AVISO_PHONES ?? '').trim();
  const lista = bruto ? bruto.split(',').map((t) => t.replace(/\D/g, '')).filter(Boolean) : [];
  return (lista.length ? [...new Set(lista)] : [TELEFONE_DO_DONO]).slice(0, MAX_DESTINOS);
}

const iso = (ms: number): string => new Date(ms).toISOString();
const codigo = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;

/** 1 aviso por telefone a cada 24 h. true = esta chamada tomou a vez. Erro de banco = false (na dúvida, não envia). */
export async function tomarClaimTelefone(telefone: string, agora: number): Promise<boolean> {
  const chave = `${PREFIXO_CLAIM_TEL}${telefone}`;
  const em = iso(agora);
  const { error } = await supabase.from('system_state').insert({ key: chave, value: { estado: 'enviando', em }, updated_at: em });
  if (!error) return true;
  if (codigo(error) !== '23505') {
    logger.error('nexus-revenda-aviso', 'claim do telefone não gravou: nada será enviado', { erro: error.message });
    return false;
  }
  const { data, error: errLer } = await supabase.from('system_state').select('updated_at').eq('key', chave).maybeSingle();
  if (errLer || !data) return false;
  const visto = String((data as { updated_at?: string }).updated_at ?? '');
  const t = Date.parse(visto);
  if (!Number.isFinite(t) || agora - t < JANELA_TEL_MS) return false;
  // Claim velha: retoma só se ninguém mexeu nela desde a leitura (update condicional ao updated_at visto).
  const { data: pegou, error: errUp } = await supabase.from('system_state')
    .update({ value: { estado: 'enviando', em }, updated_at: em })
    .eq('key', chave).eq('updated_at', visto).select('key');
  if (errUp) { logger.warn('nexus-revenda-aviso', 'retomar a claim do telefone falhou', { erro: errUp.message }); return false; }
  return !!pegou?.length;
}

export async function soltarClaimTelefone(telefone: string): Promise<void> {
  const { error } = await supabase.from('system_state').delete().eq('key', `${PREFIXO_CLAIM_TEL}${telefone}`);
  if (error) logger.warn('nexus-revenda-aviso', 'soltar a claim do telefone falhou', { erro: error.message });
}

/**
 * Teto em janela deslizante de 60 min: `teto` vagas fixas (`<prefixo>0..teto-1`). Vaga livre = ausente (insert) ou parada há
 * 60 min ou mais (update condicional ao `updated_at` visto). Quem perde a corrida (23505 ou update sem linha) tenta a próxima.
 * true = pegou vaga. Erro de banco = false (na dúvida, não envia).
 */
export async function tomarVaga(prefixo: string, teto: number, agora: number): Promise<boolean> {
  const em = iso(agora);
  const { data, error: errLer } = await supabase.from('system_state').select('key, updated_at').like('key', `${prefixo}%`);
  if (errLer) {
    logger.error('nexus-revenda-aviso', 'ler as vagas falhou: nada será enviado', { erro: errLer.message });
    return false;
  }
  const vistas = new Map<string, string>();
  for (const r of (data ?? []) as Array<{ key: string; updated_at: string }>) vistas.set(r.key, r.updated_at);
  for (let n = 0; n < teto; n++) {
    const chave = `${prefixo}${n}`;
    const visto = vistas.get(chave);
    if (visto === undefined) {
      const { error } = await supabase.from('system_state').insert({ key: chave, value: { em }, updated_at: em });
      if (!error) return true;
      if (codigo(error) !== '23505') {
        logger.error('nexus-revenda-aviso', 'vaga não gravou: nada será enviado', { erro: error.message });
        return false;
      }
      continue; // outra chamada pegou esta vaga agora
    }
    const t = Date.parse(visto);
    if (Number.isFinite(t) && agora - t < JANELA_TETO_MS) continue; // usada há menos de 60 min
    const { data: pegou, error } = await supabase.from('system_state')
      .update({ value: { em }, updated_at: em }).eq('key', chave).eq('updated_at', visto).select('key');
    if (error) {
      logger.error('nexus-revenda-aviso', 'reusar a vaga falhou: nada será enviado', { erro: error.message });
      return false;
    }
    if (pegou?.length) return true;
  }
  return false;
}

export type ResultadoAlerta = 'enviado' | 'desligado' | 'duplicado' | 'teto' | 'erro_envio' | 'erro_banco';

const dormirPadrao = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** Faz as travas e manda o alerta. Nunca lança e nunca reenvia. */
export async function alertarRevendedor(
  a: AlertaRevenda, agora: number = Date.now(), dormir: (ms: number) => Promise<void> = dormirPadrao,
): Promise<ResultadoAlerta> {
  try {
    if (avisoDesligado()) return 'desligado';
    if (solardocViaIo()) {
      // O envio 'solardoc' sairia pela linha IO (5040), que nunca leva alerta: fica desligado.
      logger.warn('nexus-revenda-aviso', 'ZAPI_SOLARDOC_VIA_IO=1: o alerta de revendedor fica desligado');
      return 'desligado';
    }
    if (!(await tomarClaimTelefone(a.telefone, agora))) return 'duplicado';
    const [prefixo, teto] = a.teste ? [PREFIXO_VAGA_TESTE, TETO_TESTE] : [PREFIXO_VAGA, TETO_REAL];
    if (!(await tomarVaga(prefixo, teto, agora))) {
      await soltarClaimTelefone(a.telefone); // não enviou: o telefone não gastou a vez dele
      logger.warn('nexus-revenda-aviso', `teto de ${teto} alertas em 60 min${a.teste ? ' (teste)' : ''}: o alerta de ...${a.telefone.slice(-4)} não saiu`);
      return 'teto';
    }
    const texto = textoAlertaRevenda(a);
    let algum = false;
    const destinos = destinosRevenda();
    for (let i = 0; i < destinos.length; i++) {
      if (i > 0) await dormir(intervaloEntreEnvios());
      try {
        await sendWhatsApp(destinos[i], texto, 'solardoc', 0); // 0 = sem reenvio: pode ter saído mesmo com o erro
        algum = true;
      } catch (err) {
        logger.error('nexus-revenda-aviso', `o alerta não confirmou para ...${destinos[i].slice(-4)} (sem reenvio)`, err);
      }
    }
    return algum ? 'enviado' : 'erro_envio';
  } catch (err) {
    logger.error('nexus-revenda-aviso', 'alerta de revendedor falhou', err);
    return 'erro_banco';
  }
}
