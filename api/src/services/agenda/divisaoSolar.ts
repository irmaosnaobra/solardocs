// ─────────────────────────────────────────────────────────────────────────────
// A DIVISÃO DOS LEADS SOLARES POR CONTA DE LUZ: quem recebe o próximo (decisão do dono de 24/12/2026, que substitui a de 18/12 e a de 16/12)
//
// Cinco grupos pela conta em reais, com rodízio por déficit entre os membros (decisão do dono de 24/12/2026): ate400 (abaixo de R$ 400) Giovanna 100,
// reserva Nilce; 400_800 (de R$ 400 a R$ 800, e conta sem valor legível) Nilce 80 e Giovanna 20; 800_1200 (de R$ 800 a R$ 1.200) Thiago 30, Nilce 40 e Diego 30;
// 1200_2000 (de R$ 1.200 a R$ 2.000, inclusive) Thiago 40, Nilce 20 e Diego 40; alto (acima de R$ 2.000) Thiago 50 e Diego 50, reserva Nilce. Só o ate400 e o alto têm
// reserva; ela vai no FIM da lista (fora da contagem do déficit) e atende quando o dono da faixa não tem horário. TODOS os grupos têm o mesmo início de
// contagem (`SOLAR_DIVISAO_INICIO_2412`, 24/12/2026): card de qualquer grupo criado antes não conta. A tabela e a ordem por déficit (a parte pura) moram em solarRota.ts
// (`GRUPOS_SOLAR`, `ordenarPorDeficit`); aqui mora o que precisa do banco:
//   · conta os cards SOLARES dos últimos 30 dias (e nunca antes de `SOLAR_DIVISAO_INICIO`: o passado da Nilce sozinha não conta) por `vendedor_nome`, separados pelo grupo de cada card (pela observação:
//     "Conta de luz:" do quiz, em reais, ou "Consumo:" do Meta, em kWh, e do ManyChat, em reais). Fora da conta: card
//     cancelado, card SAIU SEM MARCAR, card de teste (origem fora de `ORIGENS_SOLAR_DIVISAO`) e dono fora da tabela do grupo.
//   · devolve a LISTA ordenada de candidatos (quem está mais abaixo da fatia vem primeiro), para quem chamou cair no próximo
//     se o primeiro não tiver horário.
//   · cache de 60 s na contagem. Quem cria o card de um lote (o sync do Meta) passa `reservar: true` e a escolha já entra na
//     contagem em memória, senão 5 leads no mesmo minuto cairiam todos na mesma pessoa.
//   · banco fora do ar: devolve a ordem da tabela (mais a reserva do grupo). Nunca lança.
//   · kill-switch: `SOLAR_DIVISAO_OFF=1` volta a ser só a Nilce.
// Cliente que JÁ tem dono (`donoDoTelefone`) fica com ele e nunca passa por aqui.
// ─────────────────────────────────────────────────────────────────────────────

import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { lerPaginado } from '../../utils/lerPaginado';
import { ehCardSaiu, ordenarPorDeficit, candidatosPadrao, comReserva, divisaoSolarDesligada, grupoDaConta, grupoDaFaixaConta, reaisDoKwh, GRUPOS_SOLAR, DONOS_DE_SOLAR, INICIO_DO_GRUPO, SOLAR_DIVISAO_INICIO, SOLAR_DIVISAO_INICIO_ALTO, SOLAR_DIVISAO_INICIO_800, SOLAR_DIVISAO_INICIO_2412, type GrupoSolar } from './solarRota';
import { consumoTipico } from './leadSolarFicha';

/** As origens de card de solar (a mesma lista de `SOLAR_ORIGENS` em io/solarBoasVindas.ts, que um teste confere; aqui é cópia
 *  para o `agenda/` não importar um módulo de `io/` inteiro). */
export const ORIGENS_SOLAR_DIVISAO = ['lead-meta', 'leads-meta', 'lp_solar', 'manychat'] as const;
export { SOLAR_DIVISAO_INICIO, SOLAR_DIVISAO_INICIO_ALTO, SOLAR_DIVISAO_INICIO_800, SOLAR_DIVISAO_INICIO_2412 };
export const JANELA_DIAS_DIVISAO = 30;
export const CACHE_DIVISAO_MS = 60_000;

/** De quando a contagem olha: os últimos 30 dias, mas nunca antes do início da divisão (`SOLAR_DIVISAO_INICIO`). */
export function desdeDaContagem(agoraMs: number, inicio: string = SOLAR_DIVISAO_INICIO): string {
  const janela = agoraMs - JANELA_DIAS_DIVISAO * 86_400_000;
  const ini = Date.parse(inicio);
  return new Date(Number.isFinite(ini) ? Math.max(janela, ini) : janela).toISOString();
}

export type Contagem = Record<GrupoSolar, Record<string, number>>;
const contagemVazia = (): Contagem => ({ ate400: {}, '400_800': {}, '800_1200': {}, '1200_2000': {}, alto: {} });

const reaisDe = reaisDoKwh;

// ── O grupo de um card, pela observação ─────────────────────────────────────
/** A conta em REAIS que a observação da ficha traz, ou null. "Conta de luz:" (quiz, em reais) vale antes de "Consumo:" (Meta em
 *  kWh, ManyChat em reais; a pista da unidade é o "R$" no valor). O que vem depois de "(" ou "·" não é a resposta. */
export function reaisDaObservacao(observacao: unknown): number | null {
  const obs = String(observacao ?? '');
  const conta = (/Conta de luz:\s*([^\n·(]+)/i.exec(obs) ?? [])[1]?.trim();
  if (conta) {
    const kwh = consumoTipico(conta, 'reais');
    if (kwh > 0) return reaisDe(kwh);
  }
  const consumo = (/Consumo:\s*([^\n·]+)/i.exec(obs) ?? [])[1]?.trim();
  if (consumo) {
    const emReais = /r\$/i.test(consumo);
    const kwh = consumoTipico(consumo, emReais ? 'reais' : 'kwh');
    if (kwh > 0) return reaisDe(kwh);
  }
  return null;
}
export const grupoDaObservacao = (observacao: unknown): GrupoSolar => grupoDaConta(reaisDaObservacao(observacao));

/** Soma os cards por grupo e por dono. Pura (testada sem banco). Grupo com início próprio (`INICIO_DO_GRUPO`, hoje os cinco) ignora card
 *  criado antes dele; card sem data legível continua contando. */
export function contarCards(rows: ReadonlyArray<{ vendedor_nome?: unknown; observacao?: unknown; status?: unknown; created_at?: unknown }>): Contagem {
  const out = contagemVazia();
  for (const r of rows) {
    const nome = String(r.vendedor_nome ?? '').trim();
    if (!DONOS_DE_SOLAR.includes(nome)) continue;
    if (String(r.status ?? '') === 'cancelado') continue;
    if (ehCardSaiu(r.observacao)) continue;
    const g = grupoDaObservacao(r.observacao);
    if (!Object.prototype.hasOwnProperty.call(GRUPOS_SOLAR[g], nome)) continue;   // dono fora da tabela daquele grupo não conta
    const ini = INICIO_DO_GRUPO[g];
    if (ini) {
      const t = Date.parse(String(r.created_at ?? ''));
      if (Number.isFinite(t) && t < Date.parse(ini)) continue;
    }
    out[g][nome] = (out[g][nome] ?? 0) + 1;
  }
  return out;
}

// ── A leitura no banco, com cache ───────────────────────────────────────────
let cache: { em: number; contagem: Contagem } | null = null;
/** Para os testes. */
export const _limparCacheDivisao = (): void => { cache = null; };

async function lerContagem(agoraMs: number): Promise<Contagem | null> {
  if (cache && agoraMs - cache.em < CACHE_DIVISAO_MS) return cache.contagem;
  try {
    const desde = desdeDaContagem(agoraMs);
    const rows = await lerPaginado<Record<string, unknown>>('divisao-solar', (p0, p1) => supabaseGerador.from('agendamentos')
      .select('id, vendedor_nome, observacao, status, created_at')
      .in('created_by', [...ORIGENS_SOLAR_DIVISAO])
      .in('vendedor_nome', [...DONOS_DE_SOLAR])
      .neq('status', 'cancelado')
      .gte('created_at', desde)
      .order('id', { ascending: true })
      .range(p0, p1));
    cache = { em: agoraMs, contagem: contarCards(rows) };
    return cache.contagem;
  } catch (err) {
    logger.error('divisao-solar', 'nao consegui contar os cards: vale a ordem da tabela', err);
    return null;
  }
}

/** Carrega a contagem no cache (ou renova, se venceu). Nunca lança. Quem precisa da lista de forma SÍNCRONA (a Duda, `alvoDaAgenda`) chama isto
 *  antes e depois lê `candidatosEmCache`. */
export async function aquecerDivisao(agoraMs: number = Date.now()): Promise<void> {
  if (divisaoSolarDesligada()) return;
  await lerContagem(agoraMs);
}

/** A lista do grupo pela ÚLTIMA contagem lida (de qualquer idade), sem banco. Sem cache ainda: a ordem da tabela. Só para quem não pode esperar. */
export function candidatosEmCache(g: GrupoSolar): string[] {
  if (divisaoSolarDesligada() || !cache) return candidatosPadrao(g);
  return comReserva(g, ordenarPorDeficit(g, cache.contagem[g]));
}

/** Os candidatos do grupo, do que está mais abaixo da fatia para o que está mais acima. Nunca lança. `reservar`: a escolha
 *  (o 1º da lista) entra na contagem em memória, para o próximo lead do mesmo lote não cair na mesma pessoa. */
export async function candidatosDoGrupo(g: GrupoSolar, opt: { reservar?: boolean; agoraMs?: number } = {}): Promise<string[]> {
  if (divisaoSolarDesligada()) return candidatosPadrao(g);
  const contagem = await lerContagem(opt.agoraMs ?? Date.now());
  if (!contagem) return candidatosPadrao(g);
  const lista = ordenarPorDeficit(g, contagem[g]);
  if (opt.reservar && lista.length) contagem[g][lista[0]] = (contagem[g][lista[0]] ?? 0) + 1;   // nunca na reserva
  return comReserva(g, lista);
}

/** Quiz e bio: pela faixa da conta (`ate400`, `400_800`, `800_1200`, `1200_2000`, `2000_mais` e as legadas, como `1200_mais`). */
export const candidatosPorFaixa = (conta: unknown, opt?: { reservar?: boolean }): Promise<string[]> =>
  candidatosDoGrupo(grupoDaFaixaConta(conta), opt);

/** Meta (formulário): o consumo vem em kWh ("700 a 900"), convertido pela tarifa. Sem consumo legível: o grupo 400_800. */
export function grupoPorKwh(consumo: string): GrupoSolar {
  const kwh = consumoTipico(consumo, 'kwh');
  return grupoDaConta(kwh > 0 ? reaisDe(kwh) : null);
}
export const candidatosPorKwh = (consumo: string, opt?: { reservar?: boolean }): Promise<string[]> =>
  candidatosDoGrupo(grupoPorKwh(consumo), opt);

/** ManyChat (DM): a conta vem em reais ("R$ 800 a R$ 1.500"). Sem valor legível: o grupo 400_800. */
export function grupoPorReais(valorConta: string): GrupoSolar {
  const kwh = consumoTipico(valorConta, 'reais');
  return grupoDaConta(kwh > 0 ? reaisDe(kwh) : null);
}
export const candidatosPorReais = (valorConta: string, opt?: { reservar?: boolean }): Promise<string[]> =>
  candidatosDoGrupo(grupoPorReais(valorConta), opt);
