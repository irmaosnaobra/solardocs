// UM AVISO POR CLIENTE (ordem do dono, 14/12/2026: "sairam 3 notificações do mesmo cliente, é somente uma, mesmo que faça vários orçamentos").
// Módulo-folha (não importa orcamentoGrupo.ts nem orcamentoGrupoEnvio.ts): identidade do cliente, janela de 30 dias e a reserva atômica.
//
// QUAL CHAVE DE CLIENTE: o FALLBACK normalize(cliente_nome) + '|' + normalize(cliente_cidade). Conferido em 14/12/2026 nos 4 montadores do front
// (dashboard/public/gerador/index.html: _propostaRowFromDados, _orcamentoEpRowFromDados, _completoRowFromDados, _orcamentoEquipRowFromDados):
// nenhum grava um id de card/lead nem o telefone em `propostas` de forma consistente (o `dados` de cada um tem outro formato e o telefone só
// existe em parte dos documentos). O que os 4 têm igual são cliente_nome e cliente_cidade. A chave guarda só o hash do texto normalizado.
// normalize = minúsculas, sem acento, sem pontuação, espaços colapsados; na cidade, um token final de UF ('Nova Serrana Mg') cai.
// Sem nome (vazio, 'undefined', 'null'): não deduplica (null) e o orçamento segue o fluxo por código. Também não deduplica nome fraco
// (menos de 3 caracteres, só dígitos, placeholder como 'teste' ou 'cliente', ou UMA palavra sem cidade): ver nomeFraco.
// RISCO ACEITO: homônimos na mesma cidade (ex.: dois 'João Silva' em Uberlândia) em 30 dias perdem o aviso do 2º orçamento.
//
// ESTADO: claim `orcamento_aviso_cliente:<hash>` em system_state, { codigo, tipo, em }. Reservado = existe e `em` tem menos de 30 dias.
// Só fica reservada quando o aviso SAIU (enviado); qualquer outro fim (pendente, falhou, expirado, cedeu) libera (liberarCliente).

import { createHash } from 'node:crypto';
import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { iso, chaveDe } from './orcamentoGrupoClaim';
import type { PropostaLinha } from './orcamentoAvisoTexto';

export const PREFIXO_CLAIM_CLIENTE = 'orcamento_aviso_cliente:';
export const JANELA_CLIENTE_MS = 30 * 24 * 3600_000;

const UFS = new Set(['ac', 'al', 'ap', 'am', 'ba', 'ce', 'df', 'es', 'go', 'ma', 'mt', 'ms', 'mg', 'pa', 'pb', 'pr', 'pe', 'pi', 'rj', 'rn', 'rs', 'ro', 'rr', 'sc', 'sp', 'se', 'to']);

export function normalizar(v: unknown): string {
  const t = String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  return /^(undefined|null|nan)$/.test(t) ? '' : t;
}

/** A cidade normalizada, sem o token final de UF quando há mais de um token ('nova serrana mg' vira 'nova serrana'). */
export function normalizarCidade(v: unknown): string {
  const partes = normalizar(v).split(' ').filter(Boolean);
  if (partes.length > 1 && UFS.has(partes[partes.length - 1]!)) partes.pop();
  return partes.join(' ');
}

const PLACEHOLDERS = new Set(['teste', 'test', 'cliente', 'cliente teste', 'teste teste', 'novo', 'novo cliente', 'sem nome', 'nao informado', 'a definir', 'xxx', 'nome', 'fulano', 'fulano de tal']);

/** Nome que não identifica ninguém: deduplicar por ele suprimiria aviso de clientes diferentes. */
function nomeFraco(nome: string, cidade: string): boolean {
  return nome.length < 3 || /^[0-9 ]+$/.test(nome) || PLACEHOLDERS.has(nome) || (!nome.includes(' ') && !cidade);
}

/** A chave do claim do cliente, ou null (sem nome ou nome fraco: não deduplica). */
export function chaveCliente(l: Pick<PropostaLinha, 'cliente_nome' | 'cliente_cidade'>, prefixo: string = PREFIXO_CLAIM_CLIENTE): string | null {
  const nome = normalizar(l.cliente_nome);
  const cidade = normalizarCidade(l.cliente_cidade);
  if (!nome || nomeFraco(nome, cidade)) return null;
  const hash = createHash('sha256').update(cidade ? `${nome}|${cidade}` : nome).digest('hex').slice(0, 24);
  return `${prefixo}${hash}`;
}

interface LinhaReserva { key: string; value?: { codigo?: string; tipo?: string | null; em?: string } | null }

/** 'ocupada' = outro orçamento do cliente avisou (ou está avisando) há menos de 30 dias. 'propria' = a reserva é deste mesmo código. */
export type SituacaoReserva = { situacao: 'livre' | 'propria' } | { situacao: 'ocupada'; de: string } | { situacao: 'erro' };

function situacaoDe(r: LinhaReserva | null | undefined, codigo: string, agora: number): SituacaoReserva {
  if (!r) return { situacao: 'livre' };
  if (r.value?.codigo === codigo) return { situacao: 'propria' };
  const em = Date.parse(String(r.value?.em ?? ''));
  if (Number.isFinite(em) && agora - em < JANELA_CLIENTE_MS) return { situacao: 'ocupada', de: String(r.value?.codigo ?? '') };
  return { situacao: 'livre' };       // reserva de 30 dias ou mais (ou ilegível): vale avisar de novo
}

async function lerReserva(chave: string): Promise<{ erro: boolean; linha: LinhaReserva | null }> {
  const { data, error } = await supabase.from('system_state').select('key, value').eq('key', chave).maybeSingle();
  if (error) { logger.warn('orcamento-aviso', 'ler a reserva do cliente falhou', { erro: error.message }); return { erro: true, linha: null }; }
  return { erro: false, linha: (data ?? null) as LinhaReserva | null };
}

/** Só leitura: este cliente já foi avisado (ou está sendo) por OUTRO orçamento nos últimos 30 dias? */
export async function verReserva(chave: string, codigo: string, agora = Date.now()): Promise<SituacaoReserva> {
  const { erro, linha } = await lerReserva(chave);
  return erro ? { situacao: 'erro' } : situacaoDe(linha, codigo, agora);
}

/**
 * Reserva o cliente para este orçamento (atômico: insert; 23505 = já existe, e então só assume se for de 30 dias ou mais, por update
 * condicional no `em` que leu). ok:false/duplicado = outro orçamento do cliente tem a reserva. Nunca lança.
 */
export async function reservarCliente(chave: string, codigo: string, tipo: string | null, agora = Date.now()): Promise<{ ok: true } | { ok: false; motivo: 'duplicado' | 'erro'; de?: string }> {
  const em = iso(agora);
  const valor = { codigo, tipo, em };
  const { error } = await supabase.from('system_state').insert({ key: chave, value: valor, updated_at: em });
  if (!error) return { ok: true };
  if ((error as { code?: string }).code !== '23505') {
    logger.error('orcamento-aviso', 'reservar o cliente não gravou: nada será enviado agora', { erro: error.message });
    return { ok: false, motivo: 'erro' };
  }
  const { erro, linha } = await lerReserva(chave);
  if (erro) return { ok: false, motivo: 'erro' };
  if (!linha) return reservarCliente(chave, codigo, tipo, agora);       // sumiu entre o insert e a leitura (liberada): tenta de novo
  const s = situacaoDe(linha, codigo, agora);
  if (s.situacao === 'propria') return { ok: true };
  if (s.situacao === 'ocupada') return { ok: false, motivo: 'duplicado', de: s.de };
  const emVelho = String(linha.value?.em ?? '');
  let consulta = supabase.from('system_state').update({ value: valor, updated_at: em }).eq('key', chave);
  if (emVelho) consulta = consulta.eq('value->>em', emVelho);
  const { data, error: erroUpd } = await consulta.select('key');
  if (erroUpd) { logger.warn('orcamento-aviso', 'assumir a reserva velha do cliente falhou', { erro: erroUpd.message }); return { ok: false, motivo: 'erro' }; }
  return data?.length ? { ok: true } : { ok: false, motivo: 'duplicado' };
}

/** Libera a reserva do cliente, SÓ se for deste orçamento (o aviso não saiu: o próximo orçamento do cliente pode avisar). Nunca lança. */
export async function liberarCliente(chave: string | null, codigo: string): Promise<void> {
  if (!chave) return;
  const { error } = await supabase.from('system_state').delete().eq('key', chave).eq('value->>codigo', codigo);
  if (error) logger.warn('orcamento-aviso', 'liberar a reserva do cliente falhou (some sozinha em 30 dias)', { erro: error.message });
}

/**
 * Decide o que fazer com o orçamento `codigo` frente à reserva do cliente (a leitura é feita na hora, sem cache).
 *  - livre: ninguém tem (ou a reserva é deste mesmo código, ou ficou presa num dono que já não está em voo: é liberada aqui);
 *  - duplicado: o dono da reserva JÁ está `enviado` (o aviso do cliente saiu);
 *  - espera: o dono ainda está em voo (`enviando` ou `pendente`): este orçamento não vira terminal nem gasta nada, e reavalia na varredura
 *    seguinte. Não espera para sempre: o dono é sempre mais antigo, é reprocessado antes na mesma varredura (a retomada de claim abandonado
 *    há 10 min é a de `tomar`), `falhou`/`expirado` liberam a reserva e a janela de 24 h expira o que parar;
 *  - erro: leitura falhou (trata como espera).
 */
export async function decidirCliente(chave: string, codigo: string, chaveClaimDe: (codigo: string) => string = chaveDe): Promise<{ decisao: 'livre' | 'duplicado' | 'espera' | 'erro'; de?: string }> {
  const s = await verReserva(chave, codigo);
  if (s.situacao === 'erro') return { decisao: 'erro' };
  if (s.situacao !== 'ocupada') return { decisao: 'livre' };
  const { data, error } = await supabase.from('system_state').select('value').eq('key', chaveClaimDe(s.de)).maybeSingle();
  if (error) return { decisao: 'erro' };
  const estado = (data as { value?: { estado?: string } } | null)?.value?.estado;
  if (estado === 'enviado') return { decisao: 'duplicado', de: s.de };
  if (estado === 'enviando' || estado === 'pendente') return { decisao: 'espera', de: s.de };
  await liberarCliente(chave, s.de);                       // dono falhou, expirou, nunca existiu...: a reserva ficou presa
  return { decisao: 'livre' };
}
