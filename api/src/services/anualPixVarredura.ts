/**
 * O acerto de hora em hora do anual por Pix, no /cron/master, também com a chave desligada: é dinheiro que já entrou.
 * 1. Quem pagou e ficou sem liberar (o banco caiu no webhook e na tela): pergunta ao Asaas e libera.
 * 2. Quem foi liberado com algum passo faltando (mensalidade, adicional, ferramentas, venda): refaz o que faltou.
 * Sem anual recente, são duas consultas ao banco e nenhuma ao Asaas.
 */

import { supabase } from '../utils/supabase';
import { ErroDeBanco } from './produtos/acessos';
import { nomeDoItem } from './produtos/adicionais';
import { confirmarSePaga, possoConsultar } from './anualPixCobranca';
import { passosTerminados, type PassosDoAnual } from './anualPixEfeitos';
import { avisarDonoUmaVez, lerCobranca, logDoAnualPix } from './anualPixEstado';
import { manterAnual } from './anualPixLiberar';
import { COLUNAS_DA_COBRANCA, DIA_MS, PRODUTO_ANUAL_PIX, chavePassos, type CobrancaAnual } from './anualPixRegras';

const JANELA_MS = 40 * DIA_MS;
/** Depois da janela, mais uma semana só para avisar o dono do que ficou. */
const JANELA_DO_AVISO_MS = 47 * DIA_MS;
const JANELA_SEM_LIBERAR_MS = 3 * DIA_MS;
/** `pago` entra: a queda pode ter sido entre marcar o pagamento e soltar o acesso. */
const PODE_ESTAR_PAGA = ['pendente', 'expirado', 'pago'];
const MAX_POR_RODADA = 10;
const TEMPO_MAX_MS = 60_000;
/** O filtro `in` vai na URL: lista longa demais é recusada. */
const LOTE_DE_CHAVES = 100;

export interface RodadaDoAnual { liberadas: number; pendentes: number; refeitos: number; erros: number }

async function lerTodosOsPassos(ids: string[]): Promise<Map<string, PassosDoAnual>> {
  const achados = new Map<string, PassosDoAnual>();
  for (let i = 0; i < ids.length; i += LOTE_DE_CHAVES) {
    const { data, error } = await supabase.from('system_state').select('key, value').in('key', ids.slice(i, i + LOTE_DE_CHAVES).map(chavePassos));
    if (error) throw new ErroDeBanco('system_state', error);
    for (const l of (data ?? []) as Array<{ key: string; value: PassosDoAnual | null }>) achados.set(l.key, l.value ?? {});
  }
  return achados;
}

/** Cobranças recentes sem acesso liberado: as que o Asaas disser que foram pagas são liberadas. A não paga fica como está. */
async function liberarPagas(r: RodadaDoAnual, inicio: number, vistas: Set<string>): Promise<void> {
  const { data, error } = await supabase.from('produto_cobrancas').select(COLUNAS_DA_COBRANCA).eq('produto', PRODUTO_ANUAL_PIX)
    .in('status', PODE_ESTAR_PAGA).is('liberado_em', null).gte('criado_em', new Date(inicio - JANELA_SEM_LIBERAR_MS).toISOString())
    .order('criado_em', { ascending: false }).limit(500);
  if (error) throw new ErroDeBanco('produto_cobrancas', error);
  const abertas = ((data ?? []) as unknown as CobrancaAnual[])
    .sort((a, b) => String(a.consultado_em ?? '').localeCompare(String(b.consultado_em ?? ''))); // a consultada há mais tempo primeiro
  for (const c of abertas.slice(0, MAX_POR_RODADA)) {
    if (Date.now() - inicio > TEMPO_MAX_MS) return;
    vistas.add(c.id);
    try {
      if (await possoConsultar(c) && (await confirmarSePaga(c, 'rotina'))?.resultado === 'liberado') r.liberadas++;
    } catch (err) {
      r.erros++;
      logDoAnualPix(`conferir a cobranca sem acesso ${c.id}`, err);
    }
  }
}

async function refazerPendentes(r: RodadaDoAnual, inicio: number, vistas: Set<string>): Promise<void> {
  // Só `pago`: anual devolvido não mexe mais em contrato nenhum.
  const { data, error } = await supabase.from('produto_cobrancas').select('id, user_id, asaas_payment_id, liberado_em').eq('produto', PRODUTO_ANUAL_PIX)
    .eq('status', 'pago').gte('liberado_em', new Date(inicio - JANELA_DO_AVISO_MS).toISOString()).order('liberado_em', { ascending: false }).limit(1000);
  if (error) throw new ErroDeBanco('produto_cobrancas', error);
  const pagas = ((data ?? []) as Array<{ id: string; user_id: string | null; asaas_payment_id: string; liberado_em: string }>).filter((c) => c.user_id);
  if (!pagas.length) return;

  const passos = await lerTodosOsPassos(pagas.map((c) => c.id));
  const doPagamento = (id: string): PassosDoAnual => passos.get(chavePassos(id)) ?? {};
  const naJanela = (c: { liberado_em: string }) => Date.parse(c.liberado_em) >= inicio - JANELA_MS;

  for (const c of pagas.filter((x) => !naJanela(x) && !doPagamento(x.id).adicional)) {
    const noCartao = doPagamento(c.id).cartaoPendente ?? [];
    await avisarDonoUmaVez(c.id, 'adicional_fim',
      `🚨 *Anual por Pix: adicional mensal que pode seguir cobrando* (cobrança ${c.asaas_payment_id})\nTentei por 40 dias e não terminei de cancelar o adicional que o anual já inclui. ${noCartao.length ? `No cartão (Stripe): ${noCartao.map(nomeDoItem).join(', ')}. Confira também o Pix (Asaas).` : 'Confira o Pix (Asaas).'} Parei de tentar: cancele à mão.`);
  }

  const tentadoEm = (id: string) => doPagamento(id).tentadoEm ?? '';
  const pendentes = pagas.filter((c) => naJanela(c) && !vistas.has(c.id) && !passosTerminados(doPagamento(c.id))).map((c) => c.id)
    .sort((a, b) => tentadoEm(a).localeCompare(tentadoEm(b))); // o tentado há mais tempo primeiro
  r.pendentes = pendentes.length;
  for (const id of pendentes.slice(0, MAX_POR_RODADA)) {
    if (Date.now() - inicio > TEMPO_MAX_MS) return;
    try {
      const c = await lerCobranca('id', id);
      if (!c?.liberado_em || c.status !== 'pago') continue;
      await manterAnual(c);
      r.refeitos++;
    } catch (err) {
      r.erros++;
      logDoAnualPix(`refazer os passos da cobranca ${id}`, err);
    }
  }
}

/** Nunca lança. Cada passo é idempotente e tem trava: rodada dobrada não repete efeito. */
export async function refazerPassosDoAnual(): Promise<RodadaDoAnual> {
  const r: RodadaDoAnual = { liberadas: 0, pendentes: 0, refeitos: 0, erros: 0 };
  const inicio = Date.now();
  const vistas = new Set<string>();
  for (const etapa of [liberarPagas, refazerPendentes]) {
    try {
      await etapa(r, inicio, vistas);
    } catch (err) {
      r.erros++;
      logDoAnualPix(`rotina (${etapa.name})`, err);
    }
  }
  return r;
}
