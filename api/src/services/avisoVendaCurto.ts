// ─────────────────────────────────────────────────────────────────────────────
// AVISO CURTO DE VENDA DO SOLARDOC (09/12/2026)
//
// Pedido do dono: «cria uma padrão curto mais direto», «Eu e o Diego», «Faz a opção Solardoc mas adiciona recebido
// mês, previsto e acumulado». Vale para os 4 avisos automáticos de venda: venda nova e renovação no cartão (Stripe) e
// adesão nova e renovação no Pix do Asaas. Os quatro chamam `enviarAvisoVendaCurto`: o texto e a lista de quem recebe
// moram só aqui.
//
// SEM nome, e-mail, WhatsApp, UTM nem origem do cliente. A única coisa que pode vir além do padrão é uma linha `⚠️` que
// aponta um problema que pede ação (cobrança dobrada, e-mail de acesso que não saiu), porque aviso sem isso esconderia
// o que o dono precisa resolver.
//
// QUEM RECEBE: `VENDA_AVISO_PHONES` (env, separada por vírgula); sem ela, o dono e o Diego. 3 s entre os envios
// (`VENDA_AVISO_INTERVALO_MS` troca). `VENDA_AVISO_RESUMO=off` desliga só as 5 linhas do resumo.
// LINHA: 'solardoc' (a mesma de sempre); o zapiClient desvia sozinho se a B2B estiver fora.
//
// RESUMO FINANCEIRO (as 5 linhas): até 20 s. Falhou ou demorou, o aviso sai SEM as 5 linhas. O aviso nunca deixa de sair
// por causa do resumo, e nada aqui lança: quem chama está dentro de um webhook.
//
// VERCEL: os 4 chamadores entregam a promessa deste helper a `emSegundoPlano` (waitUntil da Vercel), então o webhook responde
// na hora e a função fica viva até o último envio. Sem contexto da Vercel (local, testes), eles aguardam como antes.
// ─────────────────────────────────────────────────────────────────────────────

import { sendWhatsApp } from './agents/zapiClient';
import { logger } from '../utils/logger';
import { calcularResumoFinanceiro, type ResumoFinanceiro } from './avisoVendaResumo';

/** O dono. Alerta com dado de cliente (e-mail) vai só para este número, nunca para a lista inteira. */
export const TELEFONE_DO_DONO = '5534991360223';
/** Dono e Diego. */
export const TELEFONES_PADRAO = `${TELEFONE_DO_DONO},5534991360172`;
export const INTERVALO_ENTRE_ENVIOS_MS = 3_000;
// 20 s: o aviso roda em segundo plano (waitUntil), então o resumo pode demorar mais sem segurar a resposta do webhook.
export const LIMITE_DO_RESUMO_MS = 20_000;

/** Pausa entre um número e outro. `VENDA_AVISO_INTERVALO_MS` troca (os testes usam 0); sem ela, 3 s. */
export function intervaloEntreEnvios(): number {
  const bruto = (process.env.VENDA_AVISO_INTERVALO_MS ?? '').trim();
  const n = Number(bruto);
  return bruto !== '' && Number.isFinite(n) && n >= 0 ? n : INTERVALO_ENTRE_ENVIOS_MS;
}

/** `VENDA_AVISO_RESUMO=off` manda o aviso sem as 5 linhas (kill-switch do resumo; o aviso em si não depende dele). */
export function resumoDesligado(): boolean {
  return /^(0|off|false|nao|não)$/i.test((process.env.VENDA_AVISO_RESUMO ?? '').trim());
}

export function telefonesDoAviso(): string[] {
  const bruto = (process.env.VENDA_AVISO_PHONES || '').trim() || TELEFONES_PADRAO;
  const lista = bruto.split(',').map((t) => t.replace(/\D/g, '')).filter(Boolean);
  return [...new Set(lista)];
}

export type AvisoVendaCurto = {
  tipo: 'nova' | 'renovacao';
  /** 'PRO' | 'VIP' | 'VIP PROMO' | 'VIP ANUAL' (o nome de vitrine que o código já usa). */
  plano: string;
  /** O que foi COBRADO neste pagamento (invoice.amount_paid no cartão, payment.value no Pix). */
  valor: number;
  meio: 'cartao' | 'pix';
  /** Momento do pagamento; sem ele, agora. */
  quando?: Date;
  /** Nº do mês da assinatura, quando é conhecido (só renovação). */
  mes?: number | null;
  /** Linhas de problema que pedem ação. Saem no fim, com ⚠️. */
  alertas?: string[];
  /** Texto colado antes do cabeçalho (a rota de teste usa `🧪 *TESTE* · `). */
  prefixo?: string;
};

/** R$ em pt-BR com espaço comum: `R$ 4.120,00`. */
export function brl(v: number): string {
  const n = Number.isFinite(v) ? v : 0;
  const [inteiro, centavos] = Math.abs(n).toFixed(2).split('.');
  const milhar = inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${n < 0 ? '-' : ''}R$ ${milhar},${centavos}`;
}

/** `08/12 às 15:10`, hora de Brasília. */
export function dataHoraBR(d: Date): string {
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const p = (t: string) => partes.find((x) => x.type === t)?.value ?? '';
  return `${p('day')}/${p('month')} às ${p('hour')}:${p('minute')}`;
}

/** Nome de vitrine do plano: PRO, VIP, VIP PROMO, VIP anual. */
export function rotuloDoPlano(produto: string): { nome: string; anual: boolean } {
  const bruto = String(produto ?? '').trim();
  if (/^vip\s+anual/i.test(bruto)) return { nome: 'VIP anual', anual: true };
  const base = bruto.replace(/\s*\(.*\)\s*$/, '').trim(); // 'VIP (Pix por código)' -> 'VIP'
  return { nome: base ? base.toUpperCase() : 'Assinatura', anual: false };
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function linhasDoResumo(r: ResumoFinanceiro): string[] {
  return [
    `📊 *Hoje:* ${plural(r.hojeNovas, 'nova', 'novas')} · ${plural(r.hojeRenovacoes, 'renovação', 'renovações')} · ${brl(r.hojeValor)}`,
    `📅 *Recebido no mês:* ${brl(r.recebidoMes)}`,
    `🎯 *Previsto no mês:* ${brl(r.previstoMes)}`,
    `💰 *Acumulado:* ${brl(r.acumulado)}`,
    `👥 *Assinantes ativos:* ${r.assinantesAtivos}`,
  ];
}

export function textoAvisoCurto(a: AvisoVendaCurto, resumo: ResumoFinanceiro | null): string {
  const { nome, anual } = rotuloDoPlano(a.plano);
  const cabecalho = a.tipo === 'nova'
    ? '☀️ *SolarDoc* · Nova assinatura! 🎉'
    : '☀️ *SolarDoc* · Renovação 🔁';
  const mes = a.tipo === 'renovacao' && a.mes && a.mes > 0 ? ` · ${a.mes}º mês` : '';
  const meio = a.meio === 'cartao' ? '💳 Cartão' : '📱 Pix';

  const linhas = [
    `${a.prefixo ?? ''}${cabecalho}`,
    '',
    `💎 ${nome} · ${brl(a.valor)}${anual ? '/ano' : '/mês'}${mes}`,
    `${meio} · 🕐 ${dataHoraBR(a.quando ?? new Date())}`,
  ];
  if (resumo) linhas.push('', ...linhasDoResumo(resumo));
  const alertas = (a.alertas ?? []).map((l) => l.trim()).filter(Boolean);
  if (alertas.length) linhas.push('', ...alertas.map((l) => (l.startsWith('⚠️') ? l : `⚠️ ${l}`)));
  return linhas.join('\n');
}

const dormirPadrao = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** O resumo com teto de tempo. Nunca lança: qualquer falha ou demora vira null. */
async function resumoComTeto(
  obter: () => Promise<ResumoFinanceiro>, limiteMs: number,
): Promise<ResumoFinanceiro | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const calculo = (async () => obter())();
  calculo.catch(() => { /* já tratado abaixo; evita rejeição solta se o teto vencer primeiro */ });
  try {
    const demorou = new Promise<'tempo'>((ok) => { timer = setTimeout(() => ok('tempo'), limiteMs); });
    const r = await Promise.race([calculo, demorou]);
    if (r === 'tempo') {
      logger.warn('aviso-venda-curto', `resumo financeiro passou de ${limiteMs} ms: aviso segue sem as 5 linhas`);
      return null;
    }
    return r;
  } catch (err) {
    logger.error('aviso-venda-curto', 'resumo financeiro falhou: aviso segue sem as 5 linhas', err);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type ResultadoAvisoCurto = {
  texto: string;
  /** Quantos números receberam. */
  enviados: number;
  /** O primeiro da lista (o dono) recebeu? Se não, o chamador do cartão cai no e-mail de reserva. */
  primeiroEnviou: boolean;
  total: number;
  resumo: ResumoFinanceiro | null;
  /** Final (4 dígitos) de cada número que recebeu. */
  destinos: string[];
};

export type OpcoesAvisoCurto = {
  /** Só o primeiro número da lista (rota de teste). */
  soPrimeiro?: boolean;
  /** Troca o cálculo do resumo (testes). */
  resumo?: () => Promise<ResumoFinanceiro>;
  dormir?: (ms: number) => Promise<void>;
  limiteDoResumoMs?: number;
};

/** Manda o mesmo texto para cada número do aviso (dono e Diego, ou `VENDA_AVISO_PHONES`), pela linha 'solardoc'. Nunca lança. */
export async function enviarTextoAosAvisados(
  texto: string, opcoes: Pick<OpcoesAvisoCurto, 'soPrimeiro' | 'dormir'> = {},
): Promise<{ destinos: string[]; primeiroEnviou: boolean; total: number }> {
  const todos = telefonesDoAviso();
  const lista = opcoes.soPrimeiro ? todos.slice(0, 1) : todos;
  const dormir = opcoes.dormir ?? dormirPadrao;
  const destinos: string[] = [];
  let primeiroEnviou = false;
  for (let i = 0; i < lista.length; i++) {
    if (i > 0) await dormir(intervaloEntreEnvios());
    try {
      await sendWhatsApp(lista[i], texto, 'solardoc');
      destinos.push(lista[i].slice(-4));
      if (i === 0) primeiroEnviou = true;
    } catch (err) {
      logger.error('aviso-venda-curto', `o aviso não chegou em ...${lista[i].slice(-4)}`, err);
    }
  }
  return { destinos, primeiroEnviou, total: lista.length };
}

/** Monta e envia o aviso curto. Nunca lança; cada número é isolado (falha de um não impede o outro). */
export async function enviarAvisoVendaCurto(
  aviso: AvisoVendaCurto, opcoes: OpcoesAvisoCurto = {},
): Promise<ResultadoAvisoCurto> {
  const resumo = !opcoes.resumo && resumoDesligado()
    ? null
    : await resumoComTeto(opcoes.resumo ?? (() => calcularResumoFinanceiro()), opcoes.limiteDoResumoMs ?? LIMITE_DO_RESUMO_MS);

  let texto = '';
  try {
    texto = textoAvisoCurto(aviso, resumo);
  } catch (err) {
    // Não deve acontecer; se acontecer, o aviso ainda sai no formato mínimo em vez de sumir.
    logger.error('aviso-venda-curto', 'montar o texto falhou; mandando o formato mínimo', err);
    texto = `☀️ *SolarDoc* · ${aviso.tipo === 'nova' ? 'Nova assinatura! 🎉' : 'Renovação 🔁'}\n\n💎 ${aviso.plano} · ${brl(aviso.valor)}`;
  }

  const { destinos, primeiroEnviou, total } = await enviarTextoAosAvisados(texto, opcoes);
  return { texto, enviados: destinos.length, primeiroEnviou, total, resumo, destinos };
}
