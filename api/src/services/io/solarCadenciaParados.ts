// ─────────────────────────────────────────────────────────────────────────────
// A DUDA E OS CARDS SOLARES PARADOS (16/12/2026, ordem do dono: "a Duda nunca esquece um cliente solar parado no CRM sem orçamento").
// Robô `solar_cadencia` (frio_p5, 1 bolha, sendFrio, respeita pausa humana, carimbo `solar_cadencia_sent:<telefone>:<n>`). As regras
// puras moram em solarCadenciaRegras.ts, os textos em solarCadenciaTextos.ts. Quem recebe: card solar da Giovanna, da Nilce ou do Diego (este desde 24/12/2026) parado
// (nao_atendeu, ou agendado com horário vencido há mais de 24 h). O Thiago fica fora: ele tem follow-up próprio, pelo WhatsApp
// dele, em outro sistema.
//
// UM envio por rodada (cron de 10 em 10 min), nesta ordem (a primeira trava que barrar encerra a rodada sem reservar nada):
//   1. janela: segunda a sábado, 9h às 18h de Brasília, sem feriado (a janela da Base da linha cortada em 18h);
//   2. cota própria de 10 por dia;
//   3. teto do frio da linha (6/h e 30/24 h) e espaçamento de 10 a 15 min do último envio da linha;
//   4. UM card por telefone (o mais recente; a sequência é do telefone, não do card, e continua do toque em que estava se o card da vez
//      mudar). Os vencidos, o mais recente primeiro; para cada um, até achar quem sai: WhatsApp da consultora, supressão (PARAR, fora do
//      padrão), mudo, a conversa (cliente respondeu depois que o card parou = para de vez; a linha falou com o telefone nas últimas 48 h
//      = o toque espera) e a pausa humana;
//   5. o claim por INSERT em system_state ANTES de enviar (23505 = outra rodada já pegou: esta para). Falha CERTA de envio (a mensagem
//      não saiu) apaga o claim; timeout, erro de rede ou resposta desconhecida mantêm o claim e contam como enviado.
//
// MUDO ESPERA: como todo robô frio, a cadência consulta a regra de "3 toques em 60 dias sem sinal de vida" (carregarMudos, estrita, falha
// fechada). Mudo NÃO tira o card da cadência: o toque espera a janela de 60 dias liberar e sai depois.
//
// O dry (?dry=1) decide tudo e devolve a lista do que SAIRIA, sem as travas de janela, cota e ritmo (que ele só relata), sem claim e
// sem enviar. Kill-switch: SOLAR_CADENCIA_OFF=1.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { sendFrio } from '../agents/zapiClient';
import { dentroDaJanelaDaBaseLinha, dentroDoTetoHorarioLinha, respeitaEspacamentoLinha } from '../agents/whatsapp/lineThrottle';
import { podeFalarComLead, registrarBloqueio } from '../agents/whatsapp/pausaHumana';
import { carregarMudos, chaveContato, motivosDaSupressao } from '../agents/whatsapp/silenciar';
import { lerConversa, nomeDoPerfil } from '../agentes5040/contexto';
import { carregarTelefonesConsultores, erroProvaQueNaoSaiu, telefoneDoConsultor } from '../agentes5040/fichaEnvio';
import { erroEhDoDestino } from '../agentes5040/vivoEnvio';
import { horaBRT } from '../agentes5040/relogio';
import { montarMensagem, type TextoId } from './solarCadenciaTextos';
import {
  COTA_POR_DIA, ESPERA_DA_LINHA_MS, PREFIXO_CADENCIA, ROBO_CADENCIA, DONAS_DA_CADENCIA, ORIGENS_DA_CADENCIA, STATUS_PARADOS,
  cardTiraOTelefone, chaveDoToque, formatarWhats, inicioDoDiaBRT, lerChaveDoToque, motivoDeFora, paradoDesde, proximoToque,
  type CardParado, type ToqueEnviado,
} from './solarCadenciaRegras';

const LOG = 'solar-cadencia';
const DIA_MS = 24 * 3_600_000;
/** O estado do ciclo da reagenda (reagendaSolarNaoAtendido.ts). Literal aqui: importar o módulo dela arrasta o grafo inteiro da agenda. */
const PREFIXO_REAGENDA = 'solar_reagenda:';
/** Quantos cards a rodada lê a conversa antes de desistir (cada leitura é uma ida ao banco). O dry avalia todos. */
const AVALIAR_POR_RODADA = 15;
/** Teto duro de leituras de conversa por rodada: quem a conversa segura (cliente respondeu, linha falou em 48 h) não gasta vaga das 15, mas também não lê sem fim. */
const LEITURAS_POR_RODADA = 40;
const LOTE = 25;

export const desligado = (): boolean => (process.env.SOLAR_CADENCIA_OFF || '').trim() === '1';
/** A mesma janela de dias que a reagenda trabalha o card (SOLAR_REAGENDA_JANELA_DIAS, 21): dentro dela ela ainda é a dona do card. */
const janelaDaReagendaMs = (): number => (Number(process.env.SOLAR_REAGENDA_JANELA_DIAS) || 21) * DIA_MS;

/** Segunda a sábado, 9h às 18h de Brasília, sem feriado. */
export const dentroDaJanelaDaCadencia = (agora: Date): boolean => dentroDaJanelaDaBaseLinha(agora) && horaBRT(agora) < 18;

export interface Previsto { card: number; dona: string; n: number; texto: TextoId; mensagem: string }
export interface ResultadoCadencia {
  ok: boolean;
  dry: boolean;
  motivo?: string;
  candidatos: number;
  vencidos: number;
  enviou: boolean;
  erros: number;
  puladas: Record<string, number>;
  /** Só no dry: as travas de janela, cota e ritmo, que ele relata e não aplica. */
  travas?: { janela: boolean; cotaDoDia: number | null };
  previa?: Previsto[];
}

export type ClaimResultado = 'ok' | 'ja' | 'erro';
export interface Msg { from_me: boolean; autor: string; momment: string }

export interface DepsCadencia {
  cards(agora: number): Promise<CardParado[] | null>;
  /** Os toques já enviados, por chave de contato (DDD + 8). */
  toques(chaves: string[]): Promise<Map<string, ToqueEnviado[]> | null>;
  reagenda(ids: number[]): Promise<Set<number> | null>;
  /** Das chaves de contato, as que têm QUALQUER card que tira o número da cadência (status andou/encerrou, dono Thiago, eletroposto). null = não deu para ler (ninguém é tocado). */
  vetados(chaves: string[]): Promise<Set<string> | null>;
  whats(): Promise<Map<string, string> | null>;
  cotaDoDia(agora: number): Promise<number | null>;
  teto(): Promise<boolean>;
  espacamento(): Promise<boolean>;
  suprimido(tel: string): Promise<boolean | 'erro'>;
  /** A regra de mudo (3 toques em 60 dias sem sinal de vida), estrita: null = não deu para ler (ninguém é tocado). */
  mudos(): Promise<((tel: string) => boolean) | null>;
  conversa(chave: string): Promise<{ msgs: Msg[]; completa: boolean }>;
  podeFalar(tel: string): Promise<boolean>;
  claim(chave: string, valor: Record<string, unknown>): Promise<ClaimResultado>;
  apagarClaim(chave: string): Promise<void>;
  enviar(tel: string, mensagem: string): Promise<boolean>;
}

const soma = (o: Record<string, number>, k: string): void => { o[k] = (o[k] ?? 0) + 1; };

function lotes<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

export async function runSolarCadenciaTick(opts: { dry?: boolean; agora?: Date } = {}, deps: DepsCadencia = depsReais()): Promise<ResultadoCadencia> {
  const dry = !!opts.dry;
  const agoraDate = opts.agora ?? new Date();
  const agora = agoraDate.getTime();
  const r: ResultadoCadencia = { ok: true, dry, candidatos: 0, vencidos: 0, enviou: false, erros: 0, puladas: {} };
  try {
    if (!dry && desligado()) return { ...r, motivo: 'desligado' };

    const janela = dentroDaJanelaDaCadencia(agoraDate);
    if (!dry && !janela) return { ...r, motivo: 'fora_da_janela' };
    const usadas = await deps.cotaDoDia(agora);
    if (dry) r.travas = { janela, cotaDoDia: usadas };
    if (!dry) {
      if (usadas === null) return { ...r, motivo: 'cota_ilegivel' };
      if (usadas >= COTA_POR_DIA) return { ...r, motivo: 'cota_do_dia' };
      if (!(await deps.teto())) return { ...r, motivo: 'teto_da_linha' };
      if (!(await deps.espacamento())) return { ...r, motivo: 'espacamento' };
    }

    const todos = await deps.cards(agora);
    if (!todos) return { ...r, ok: false, erros: 1, motivo: 'erro_leitura' };
    const elegiveis = todos.filter(c => motivoDeFora(c, agora) === null);
    r.candidatos = elegiveis.length;
    if (!elegiveis.length) return { ...r, motivo: 'nenhum_card', ...(dry ? { previa: [] } : {}) };

    // UM card por telefone: fichas duplicadas do mesmo número dividem a mesma sequência. Fica o mais recente (parou há menos tempo).
    const porTelefone = new Map<string, CardParado>();
    for (const c of elegiveis) {
      const k = chaveContato(String(c.cliente_telefone));
      if (!k) { soma(r.puladas, 'telefone_invalido'); continue; }
      const atual = porTelefone.get(k);
      if (!atual || paradoDesde(c)! > paradoDesde(atual)! || (paradoDesde(c) === paradoDesde(atual) && c.id > atual.id)) porTelefone.set(k, c);
    }
    r.puladas.card_duplicado = elegiveis.length - porTelefone.size - (r.puladas.telefone_invalido ?? 0);
    if (!r.puladas.card_duplicado) delete r.puladas.card_duplicado;
    // Um telefone com QUALQUER card avançado/encerrado, do Thiago ou de eletroposto fica fora (uma leitura por lote de telefones; falha fechada).
    if (porTelefone.size) {
      const vetados = await deps.vetados([...porTelefone.keys()]);
      if (!vetados) return { ...r, ok: false, erros: 1, motivo: 'erro_vetos' };
      for (const k of vetados) if (porTelefone.delete(k)) soma(r.puladas, 'telefone_com_outro_card');
    }
    const unicos = [...porTelefone.values()];
    const [toques, naReagenda] = await Promise.all([deps.toques([...porTelefone.keys()]), deps.reagenda(unicos.map(c => c.id))]);
    // Sem saber o que já saiu nem o que a reagenda segura, ninguém é tocado (falha fechada).
    if (!toques || !naReagenda) return { ...r, ok: false, erros: 1, motivo: 'erro_estado' };

    type Vencido = { card: CardParado; chave: string; parado: number; n: number; texto: TextoId; salto: boolean };
    const vencidos: Vencido[] = [];
    for (const [chave, card] of porTelefone) {
      const parado = paradoDesde(card)!;
      if (naReagenda.has(card.id) && parado >= agora - janelaDaReagendaMs()) { soma(r.puladas, 'reagenda_trabalhando'); continue; }
      const p = proximoToque(parado, toques.get(chave) ?? [], agora);
      if (p.tipo === 'fim') { soma(r.puladas, p.motivo); continue; }
      if (p.venceEm > agora) { soma(r.puladas, 'ainda_nao_venceu'); continue; }
      vencidos.push({ card, chave, parado, n: p.n, texto: p.texto, salto: p.salto });
    }
    r.vencidos = vencidos.length;
    if (!vencidos.length) return { ...r, motivo: 'nada_vencido', ...(dry ? { previa: [] } : {}) };
    // O card mais recente primeiro (o que parou há menos tempo é o que mais lembra da simulação).
    vencidos.sort((a, b) => b.parado - a.parado || b.card.id - a.card.id);

    const mapaWhats = await deps.whats();
    if (!mapaWhats) return { ...r, ok: false, erros: 1, motivo: 'erro_consultoras' };

    // Mudo (3 toques em 60 dias sem sinal de vida) NÃO tira o card da cadência: o toque espera a janela liberar e sai depois.
    // A regra vem de uma leitura só e o filtro é em memória, ANTES do limite: card esperando o mudo não ocupa as vagas de quem já pode sair.
    const mudo = await deps.mudos();
    let fila = vencidos;
    if (!mudo) { soma(r.puladas, 'mudo_ilegivel'); fila = []; }
    else {
      fila = vencidos.filter(v => !mudo(String(v.card.cliente_telefone).replace(/\D/g, '')));
      if (fila.length < vencidos.length) r.puladas.mudo_espera = vencidos.length - fila.length;
    }

    const previa: Previsto[] = [];
    let avaliados = 0;
    let leituras = 0;
    for (const v of fila) {
      if (!dry && (avaliados >= AVALIAR_POR_RODADA || leituras >= LEITURAS_POR_RODADA)) break;
      avaliados++;
      const { card } = v;
      const dona = String(card.vendedor_nome).trim();
      const whats = formatarWhats(mapaWhats.get(dona.toLowerCase()));
      if (!whats) { soma(r.puladas, 'sem_whats_da_consultora'); continue; }
      const tel = String(card.cliente_telefone).replace(/\D/g, '');
      const chave = v.chave;

      const sup = await deps.suprimido(tel);
      if (sup === 'erro') { soma(r.puladas, 'supressao_ilegivel'); continue; }
      if (sup) { soma(r.puladas, 'suprimido'); continue; }

      leituras++;
      const conv = await deps.conversa(chave);
      if (!conv.completa) { soma(r.puladas, 'conversa_ilegivel'); continue; }
      // O cliente falou depois que o card parou: a conversa é da consultora, a cadência não volta nunca.
      if (conv.msgs.some(m => m.autor === 'lead' && Date.parse(m.momment) > v.parado)) { soma(r.puladas, 'cliente_respondeu'); avaliados--; continue; }
      // A linha falou com este telefone nas últimas 48 h (qualquer robô ou pessoa): o toque espera.
      if (conv.msgs.some(m => m.from_me && agora - Date.parse(m.momment) < ESPERA_DA_LINHA_MS)) { soma(r.puladas, 'linha_falou_em_48h'); avaliados--; continue; }

      const mensagem = montarMensagem(v.texto, {
        hora: horaBRT(agoraDate), nome: nomeDoPerfil(card.cliente_nome), vendedora: dona, whats,
      });
      if (dry) { previa.push({ card: card.id, dona, n: v.n, texto: v.texto, mensagem }); continue; }

      if (!(await deps.podeFalar(tel))) { await registrarBloqueio(tel, ROBO_CADENCIA); soma(r.puladas, 'pausa_humana'); continue; }

      // O claim por insert ANTES do envio: 23505 = outro tick já pegou este toque.
      const chaveClaim = chaveDoToque(chave, v.n);
      const em = agoraDate.toISOString();
      const claim = await deps.claim(chaveClaim, { card: card.id, n: v.n, tk: chave, em, texto: v.texto, ...(v.salto && v.n === 0 ? { salto: true } : {}) });
      // Outra rodada já pegou este toque (e está falando com a linha agora): esta para, sem tentar o próximo card.
      if (claim === 'ja') { soma(r.puladas, 'ja_reivindicado'); break; }
      if (claim === 'erro') { r.erros++; r.ok = false; logger.error(LOG, `claim do card ${card.id} falhou`); break; }
      try {
        const saiu = await deps.enviar(tel, mensagem);
        if (!saiu) { await deps.apagarClaim(chaveClaim); soma(r.puladas, 'envio_calado'); continue; }
      } catch (err) {
        r.erros++; r.ok = false;
        // Só apaga o claim quando a mensagem COM CERTEZA não saiu (linha em cooldown, credencial ausente, 4xx do destino). Timeout, erro de rede
        // ou resposta desconhecida podem ter entregado: o claim FICA, o toque conta como enviado e as 48 h da conversa seguram o resto.
        const certo = erroProvaQueNaoSaiu(err) || erroEhDoDestino(err);
        if (certo) await deps.apagarClaim(chaveClaim);
        else { r.enviou = true; r.motivo = 'envio_incerto'; }
        logger.error(LOG, `envio do card ${card.id} falhou (${certo ? 'não saiu' : 'incerto, claim mantido'})`, { erro: String((err as Error)?.message ?? err).slice(0, 120) });
        break;
      }
      r.enviou = true;
      logger.info(LOG, `toque ${v.texto} (n=${v.n}) enviado ao card ${card.id}`);
      break;
    }
    return { ...r, ...(dry ? { previa } : {}) };
  } catch (err) {
    logger.error(LOG, 'a rodada falhou', { erro: String((err as Error)?.message ?? err).slice(0, 120) });
    return { ...r, ok: false, erros: r.erros + 1, motivo: 'a_rodada_falhou' };
  }
}

// ── as dependências de verdade ───────────────────────────────────────────────

export function depsReais(): DepsCadencia {
  return {
    async cards(agora) {
      const { data, error } = await supabaseGerador.from('agendamentos')
        .select('id, status, quando, created_at, vendedor_nome, created_by, observacao, cliente_nome, cliente_telefone')
        .in('vendedor_nome', [...DONAS_DA_CADENCIA])
        .in('status', [...STATUS_PARADOS])
        .in('created_by', [...ORIGENS_DA_CADENCIA])
        // `quando` no futuro nunca é card parado; sem `quando` vale a criação (filtrada em código).
        .or(`quando.is.null,quando.lte.${new Date(agora).toISOString()}`)
        .order('quando', { ascending: false })
        .limit(1000);
      if (error) { logger.error(LOG, 'ler os cards falhou', error); return null; }
      return (data ?? []) as CardParado[];
    },

    async vetados(chaves) {
      const fora = new Set<string>();
      for (const lote of lotes(chaves, LOTE)) {
        // `telefone_norm` é coluna GERADA do banco (DDD + 8 últimos dígitos, a mesma chave do chaveContato): hífen, parêntese e DDI não escapam.
        const { data, error } = await supabaseGerador.from('agendamentos')
          .select('id, status, vendedor_nome, created_by, cliente_telefone, telefone_norm').in('telefone_norm', lote).limit(5000);
        if (error) { logger.error(LOG, 'ler os outros cards do telefone falhou', error); return null; }
        const quer = new Set(lote);
        for (const c of (data ?? []) as Array<CardParado & { telefone_norm?: string | null }>) {
          const k = c.telefone_norm || chaveContato(String(c.cliente_telefone ?? ''));
          if (k && quer.has(k) && cardTiraOTelefone(c)) fora.add(k);
        }
      }
      return fora;
    },

    async toques(chaves) {
      const mapa = new Map<string, ToqueEnviado[]>();
      for (const lote of lotes(chaves, LOTE)) {
        const { data, error } = await supabase.from('system_state').select('key, value, updated_at')
          .or(lote.map(k => `key.like.${PREFIXO_CADENCIA}${k}:%`).join(','));
        if (error) { logger.error(LOG, 'ler os toques já enviados falhou', error); return null; }
        for (const l of (data ?? []) as Array<{ key: string; value?: { em?: string; salto?: boolean } | null; updated_at?: string }>) {
          const k = lerChaveDoToque(String(l.key));
          const em = Date.parse(String(l.value?.em ?? l.updated_at ?? ''));
          if (!k || !Number.isFinite(em)) continue;
          mapa.set(k.chave, [...(mapa.get(k.chave) ?? []), { n: k.n, em, ...(l.value?.salto ? { salto: true } : {}) }]);
        }
      }
      return mapa;
    },

    async reagenda(ids) {
      const achados = new Set<number>();
      for (const lote of lotes(ids, 100)) {
        const { data, error } = await supabase.from('system_state').select('key').in('key', lote.map(id => `${PREFIXO_REAGENDA}${id}`));
        if (error) { logger.error(LOG, 'ler o estado da reagenda falhou', error); return null; }
        for (const l of (data ?? []) as Array<{ key: string }>) achados.add(Number(String(l.key).slice(PREFIXO_REAGENDA.length)));
      }
      return achados;
    },

    async whats() {
      const t = await carregarTelefonesConsultores();
      if (!t.ok) { logger.error(LOG, `ler a tabela de consultoras falhou (${t.codigo})`); return null; }
      const mapa = new Map<string, string>();
      for (const nome of DONAS_DA_CADENCIA) {
        const tel = telefoneDoConsultor(t.mapa, nome);
        if (tel) mapa.set(nome.toLowerCase(), tel);
      }
      return mapa;
    },

    async cotaDoDia(agora) {
      const { data, error } = await supabase.from('system_state').select('key')
        .like('key', `${PREFIXO_CADENCIA}%`).gte('updated_at', inicioDoDiaBRT(agora)).limit(COTA_POR_DIA + 1);
      if (error) { logger.error(LOG, 'contar a cota do dia falhou', error); return null; }
      return (data ?? []).length;
    },

    teto: () => dentroDoTetoHorarioLinha({ robo: ROBO_CADENCIA }),
    espacamento: () => respeitaEspacamentoLinha(),

    async suprimido(tel) {
      try { return (await motivosDaSupressao(tel)).length > 0; } catch { return 'erro'; }
    },
    async mudos() {
      try { return await carregarMudos(3, 60, { estrito: true }); } catch (err) { logger.error(LOG, 'ler os mudos falhou', { erro: String((err as Error)?.message ?? err).slice(0, 120) }); return null; }
    },
    conversa: (chave) => lerConversa(chave),
    podeFalar: async (tel) => (await podeFalarComLead(tel)).pode,

    async claim(chave, valor) {
      const agora = new Date().toISOString();
      const { error } = await supabase.from('system_state').insert({ key: chave, value: valor, updated_at: agora });
      if (!error) return 'ok';
      return String((error as { code?: string }).code) === '23505' ? 'ja' : 'erro';
    },
    async apagarClaim(chave) {
      const { error } = await supabase.from('system_state').delete().eq('key', chave);
      if (error) logger.error(LOG, 'apagar o claim falhou', error);
    },
    // UMA bolha (as duas do arquivo vão juntas, com uma linha em branco). O sendFrio calado (pausa humana) devolve false.
    enviar: (tel, mensagem) => sendFrio(tel, [mensagem], 'io'),
  };
}
