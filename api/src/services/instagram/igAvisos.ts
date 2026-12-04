// ─────────────────────────────────────────────────────────────────────────────
// Antiban dos AVISOS e das vagas do motor de classes (04/12/2026). Só roda com IG_CLASSES_ON=true.
//
// Tudo aqui usa o mesmo desenho: VAGA ROLANTE por linha em system_state. A linha nasce por INSERT (23505 = já existe)
// e só é reaproveitada por UPDATE condicionado a `updated_at <= agora - janela` (troca com versão). Assim o teto vale
// entre invocações, em rajada, e na virada de hora (janela corrida, não hora de relógio). Erro de banco FECHA.
//
//   aviso de WhatsApp aos donos (pendente, hater): 1 por pessoa por dia + 12 por hora corrida + 90 s entre dois +
//     linha da Z-API fora = não manda + falha de envio pausa os avisos por 15 min. O que não saiu fica só no banco
//     (ig_haters / ig_events.pendente_manual) e vira UM cartão "N pendentes" a cada 10 min (conta no teto de 12).
//   esconder hater: 30 por hora por conta; erro de limite da Meta pausa 15 min.
//   varredura (R3): comentário que o webhook gravou e não chegou a classificar vira pendente_manual (nunca resposta).
// Nada aqui lança.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { sendWhatsApp } from '../agents/zapiClient';
import { classesLigadas } from './igClasse';

export const HORA_MS = 3600 * 1000;
const PAUSA_MS = 15 * 60 * 1000;
const GAP_AVISO_MS = 90 * 1000;
const CARTAO_MS = 10 * 60 * 1000;
export const tetoOcultarHora = (): number => 30;
/** Env só APERTA: vale o menor entre o valor da chave e o padrão. Vazio, zero, negativo ou lixo = o padrão. */
export function tetoApertado(valor: string | undefined, padrao: number): number {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n) || padrao, padrao) : padrao;
}
export const tetoPubOkHora = (): number => tetoApertado(process.env.IG_PUB_OK_TETO_HORA, 20);
export const tetoPerguntaHora = (): number => tetoApertado(process.env.IG_PERGUNTA_TETO_HORA, 10);
/** Vagas de aviso: 0 a 9 para aviso solto; 10 e 11 reservadas ao cartão "N pendentes" (que também pode usar as outras). */
const VAGAS_AVISO = 12, VAGAS_SOLTAS = 10;

const notificar = (): string => (process.env.IO_INDICACOES_NOTIFY || '34991360223').trim();
export const diaBR = (): string => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);

/** Claim por insert: true = foi o primeiro. Erro que não seja duplicata: `abrirNoErro` decide (envio e aviso fecham). */
export async function reivindicar(chave: string, abrirNoErro = false): Promise<boolean> {
  try {
    const { error } = await supabase.from('system_state').insert({ key: chave, value: '1', updated_at: new Date().toISOString() });
    if (!error) return true;
    return (error as any).code === '23505' ? false : abrirNoErro;
  } catch { return abrirNoErro; }
}
export async function soltar(chave: string): Promise<void> {
  try { await supabase.from('system_state').delete().eq('key', chave); } catch { /* a linha expira na limpeza de 3 dias */ }
}

/** Uma vaga rolante: insert ou troca com versão se a anterior já passou da janela. Erro de banco = não pega. */
export async function tomarVagaRolante(chave: string, janelaMs: number): Promise<boolean> {
  try {
    const agora = Date.now();
    const iso = new Date(agora).toISOString();
    const ins = await supabase.from('system_state').insert({ key: chave, value: '1', updated_at: iso });
    if (!ins.error) return true;
    if ((ins.error as any).code !== '23505') return false;
    const { data, error } = await supabase.from('system_state').update({ value: '1', updated_at: iso })
      .eq('key', chave).lte('updated_at', new Date(agora - janelaMs).toISOString()).select('key');
    return !error && Array.isArray(data) && data.length > 0;
  } catch { return false; }
}

// Teto cheio guardado 60 s na memória da invocação: rajada com o teto estourado não relê o banco a cada comentário.
const cheios = new Map<string, number>();
export const limparCacheTetos = (): void => { cheios.clear(); };

/**
 * Das vagas `<prefixo>de..n-1`, pega a primeira livre na janela. null = teto da janela corrida (ou erro de leitura).
 * ANTES de percorrer, UMA leitura de contagem: se todas as vagas do intervalo estão dentro da janela, sai direto.
 */
export async function vagasRolantes(prefixo: string, n: number, janelaMs: number, de = 0): Promise<string | null> {
  const id = `${prefixo}${de}-${n}`;
  if ((cheios.get(id) ?? 0) > Date.now()) return null;
  const chaves: string[] = [];
  for (let i = de; i < n; i++) chaves.push(`${prefixo}${i}`);
  try {
    const { data, error } = await supabase.from('system_state').select('key').in('key', chaves)
      .gte('updated_at', new Date(Date.now() - janelaMs).toISOString());
    if (error) return null;
    if ((data?.length || 0) >= chaves.length) { cheios.set(id, Date.now() + 60_000); return null; }
  } catch { return null; }
  for (const k of chaves) if (await tomarVagaRolante(k, janelaMs)) return k;
  return null;
}

async function recente(chave: string, janelaMs: number): Promise<boolean> {
  try {
    const { data } = await supabase.from('system_state').select('updated_at').eq('key', chave).maybeSingle();
    const t = Date.parse(String((data as any)?.updated_at ?? ''));
    return Number.isFinite(t) && Date.now() - t < janelaMs;
  } catch { return false; }
}
async function marcar(chave: string): Promise<void> {
  try { await supabase.from('system_state').upsert({ key: chave, value: '1', updated_at: new Date().toISOString() }, { onConflict: 'key' }); } catch { /* sem a marca só não pausa */ }
}

/** A linha da IO está fora (monitor `zapi_io_health`, 2 checagens seguidas)? Leitura que falha = segue (como o lineThrottle). */
async function linhaFora(): Promise<boolean> {
  try {
    const { data } = await supabase.from('system_state').select('value, updated_at').eq('key', 'zapi_io_health').maybeSingle();
    if (!data) return false;
    const { estadoDaLinha } = await import('../gerador/caixaWhatsapp');
    const row = data as { value?: { downStreak?: number | null; ultimaConexao?: string | null } | null; updated_at?: string | null };
    return estadoDaLinha(row.value ?? null, row.updated_at ?? null, Date.now()).estado === 'caida';
  } catch { return false; }
}

export type ResultadoAviso = 'enviado' | 'duplicado' | 'gap' | 'teto' | 'linha_fora' | 'pausa' | 'falhou';

/**
 * Aviso de WhatsApp aos donos, com toda a trava. `chavePessoa` = claim de 1 por pessoa por dia (null no cartão).
 * Qualquer resultado diferente de 'enviado' deixa o pendente só no banco (o cartão de 10 min o carrega).
 */
export async function enviarAviso(p: { chavePessoa: string | null; texto: string; cartao?: boolean }): Promise<ResultadoAviso> {
  if (p.chavePessoa && !(await reivindicar(p.chavePessoa))) return 'duplicado';
  const solta = async (): Promise<void> => { if (p.chavePessoa) await soltar(p.chavePessoa); };
  if (await recente('ig_aviso_pausa', PAUSA_MS)) { await solta(); return 'pausa'; }
  if (await linhaFora()) { await solta(); return 'linha_fora'; }
  // Aviso solto: vagas 0 a 9. O cartão fica com as 10 e 11 primeiro e, se precisar, as outras (o total segue 12/h).
  const vaga = (p.cartao ? await vagasRolantes('ig_aviso_vaga:', VAGAS_AVISO, HORA_MS, VAGAS_SOLTAS) : null)
    ?? await vagasRolantes('ig_aviso_vaga:', VAGAS_SOLTAS, HORA_MS);
  if (!vaga) { await solta(); return 'teto'; }
  if (!(await tomarVagaRolante('ig_aviso_gap', GAP_AVISO_MS))) { await soltar(vaga); await solta(); return 'gap'; }
  try {
    await sendWhatsApp(notificar(), p.texto, 'io');
    return 'enviado';
  } catch (err) {
    logger.error('ig', 'aviso aos donos falhou (pausa de 15 min)', err);
    await marcar('ig_aviso_pausa');                                           // sem insistir por 15 min; o pendente vai no cartão
    await soltar(vaga);
    await solta();
    return 'falhou';
  }
}

/** Grava o evento de classe (ou de varredura). Coluna ausente: repete só com o raw e avisa no log. */
export async function inserirEventoComentario(e: { ref: string; raw: Record<string, unknown>; classe: string | null; confianca: number | null; pendente: boolean }): Promise<void> {
  const colunaAusente = (x: any): boolean => !!x && (['PGRST204', '42703'].includes(String(x.code)) || /column/i.test(String(x.message || '')));
  try {
    const { error } = await supabase.from('ig_events').insert({
      tipo: 'comment_classe', ref: e.ref, raw: e.raw, classe: e.classe, confianca: e.confianca, pendente_manual: e.pendente,
    });
    if (!error) return;
    if (!colunaAusente(error)) { logger.error('ig', 'registrar classe do comentário recusada', { code: (error as any).code }); return; }
    logger.warn('ig', 'ig_events sem as colunas classe/confianca/pendente_manual (migração não aplicada): gravando só o raw', { code: (error as any).code });
    const r2 = await supabase.from('ig_events').insert({ tipo: 'comment_classe', ref: e.ref, raw: { ...e.raw, pendente_manual: e.pendente } });
    if (r2.error) logger.error('ig', 'registrar classe do comentário (sem colunas) recusada', { code: (r2.error as any).code });
  } catch (err) { logger.error('ig', 'registrar classe do comentário falhou', err); }
}

// ── esconder hater ──────────────────────────────────────────────────────────────────────────────────
/** Pode esconder mais um? 30 por hora corrida por conta e parada de 15 min depois de erro de limite da Meta. */
export async function podeOcultar(conta: string): Promise<boolean> {
  if (await recente(`ig_ocultar_pausa:${conta}`, PAUSA_MS)) return false;
  return (await vagasRolantes(`ig_ocultar:${conta}:`, tetoOcultarHora(), HORA_MS)) !== null;
}
export const pausarOcultar = (conta: string): Promise<void> => marcar(`ig_ocultar_pausa:${conta}`);

// ── resposta pública do motor (pub_ok) ──────────────────────────────────────────────────────────────
/** public_reply já enviadas na última hora na conta (nulo = conta padrão). Erro de leitura = 0 (como o resto do motor). */
export async function publicasEnviadasNaHora(contaIgId: string | null): Promise<number> {
  try {
    const desde = new Date(Date.now() - HORA_MS).toISOString();
    const q = supabase.from('ig_queue').select('id').eq('tipo', 'public_reply').eq('status', 'sent').gte('claimed_at', desde);
    const { data } = await (contaIgId ? q.eq('conta_ig_id', contaIgId) : q.is('conta_ig_id', null)).limit(tetoPubOkHora() + 1);
    return data?.length || 0;
  } catch { return 0; }
}

/** ig_user_id da conta padrão (IO, ig_config id 1). Falha ou ausente = null (quem chama não filtra). */
async function contaIo(): Promise<string | null> {
  try {
    const { data } = await supabase.from('ig_config').select('ig_user_id').eq('id', 1).maybeSingle();
    const v = (data as any)?.ig_user_id;
    return v ? String(v) : null;
  } catch { return null; }
}
export { contaIo };

// ── cartão "N pendentes" e varredura (rodam no cron de 5 min, só com IG_CLASSES_ON) ─────────────────
async function cartaoPendentes(): Promise<{ pulou?: string; n?: number }> {
  const { data: u } = await supabase.from('system_state').select('value').eq('key', 'ig_cartao_ultimo').maybeSingle();
  const desde = typeof (u as any)?.value === 'string' ? (u as any).value : new Date(Date.now() - 24 * HORA_MS).toISOString();
  const agoraIso = new Date().toISOString();
  const { data } = await supabase.from('ig_events').select('raw').eq('pendente_manual', true).gte('criado_em', desde).limit(500);
  const io = await contaIo();
  // Só a conta da IO; quem já teve aviso solto não entra de novo.
  const n = ((data || []) as any[]).filter(r => r?.raw?.avisado !== true && !(io && r?.raw?.conta && String(r.raw.conta) !== io)).length;
  if (!n) return { pulou: 'sem_pendentes' };
  if (!(await tomarVagaRolante('ig_cartao', CARTAO_MS))) return { pulou: 'cedo' };
  const r = await enviarAviso({
    chavePessoa: null, cartao: true,
    texto: `*${n} comentário${n > 1 ? 's' : ''} pendente${n > 1 ? 's' : ''} no Instagram*\n\n` +
      'Reclamação, pergunta sem resposta ou interesse incerto: ninguém respondeu em público. Abrir a caixa de comentários do /gerador.',
  });
  if (r !== 'enviado') { await soltar('ig_cartao'); return { pulou: r }; }          // tenta de novo na próxima rodada
  await supabase.from('system_state').upsert({ key: 'ig_cartao_ultimo', value: agoraIso, updated_at: agoraIso }, { onConflict: 'key' });
  return { n };
}

/** R3: o webhook grava o comentário e depois classifica; se a função cortar no meio, o jaVisto barra a nova tentativa. */
async function varrerSemClasse(): Promise<{ pulou?: string; marcados?: number }> {
  if (!(await tomarVagaRolante('ig_varre', 30 * 60 * 1000))) return { pulou: 'cedo' };
  // Só vale para comentário gravado DEPOIS da última ligação das classes (o que veio antes, ou durante um período
  // desligado, foi tratado pelo fluxo antigo e nunca teria classe).
  const { data: d } = await supabase.from('system_state').select('value').eq('key', 'ig_classes_desde').maybeSingle();
  const desde = Math.max(Date.now() - 2 * HORA_MS, Date.parse(String((d as any)?.value ?? '')) || 0);
  const { data: cs } = await supabase.from('ig_events').select('ref,raw,criado_em').eq('tipo', 'comment')
    .gte('criado_em', new Date(desde).toISOString()).lte('criado_em', new Date(Date.now() - 10 * 60 * 1000).toISOString()).limit(300);
  const { data: contas } = await supabase.from('ig_config').select('id,ig_user_id');
  const proprias = new Set(((contas || []) as any[]).map(c => String(c.ig_user_id)));
  const io = ((contas || []) as any[]).find(c => Number(c.id) === 1)?.ig_user_id;
  // Só comentário da IO: o webhook marca `ig_conta` no evento quando as classes estão ligadas e a conta é a padrão.
  // Sem a marca (NEXUS, ou gravado com a chave desligada) a varredura nunca o toca.
  const candidatos = ((cs || []) as any[]).filter(c => c.ref && c?.raw?.ig_conta && (!io || String(c.raw.ig_conta) === String(io))
    && !proprias.has(String(c?.raw?.from?.id)));
  const feitos = new Set<string>();
  for (let i = 0; i < candidatos.length; i += 100) {
    const refs = candidatos.slice(i, i + 100).map(c => c.ref);
    const { data: ok } = await supabase.from('ig_events').select('ref').eq('tipo', 'comment_classe').in('ref', refs);
    for (const r of (ok || []) as any[]) feitos.add(r.ref);
  }
  let marcados = 0;
  for (const c of candidatos) {
    if (feitos.has(c.ref)) continue;
    await inserirEventoComentario({ ref: c.ref, raw: { ramo: 'varredura', classe: null, avisado: false }, classe: null, confianca: null, pendente: true });
    marcados++;
  }
  return { marcados };
}

/**
 * Marca da ligação: `ig_classes_visto` é renovada a cada rodada COM a chave ligada; se ela passou de 20 min parada, a chave
 * ficou desligada (ou o cron caiu) e `ig_classes_desde` recomeça agora. Desligada não grava nada (fluxo de hoje).
 */
async function marcarLigacao(): Promise<void> {
  const agoraIso = new Date().toISOString();
  const { data } = await supabase.from('system_state').select('updated_at').eq('key', 'ig_classes_visto').maybeSingle();
  const t = Date.parse(String((data as any)?.updated_at ?? ''));
  if (!Number.isFinite(t) || Date.now() - t > 20 * 60 * 1000) {
    await supabase.from('system_state').upsert({ key: 'ig_classes_desde', value: agoraIso, updated_at: agoraIso }, { onConflict: 'key' });
  }
  await supabase.from('system_state').upsert({ key: 'ig_classes_visto', value: agoraIso, updated_at: agoraIso }, { onConflict: 'key' });
}

export async function rodadaPendentesIg(): Promise<{ cartao: unknown; varredura: unknown } | null> {
  if (!classesLigadas()) return null;
  const seguro = async <T>(f: () => Promise<T>): Promise<T | { erro: true }> => {
    try { return await f(); } catch (err) { logger.error('ig', 'rodada de pendentes falhou', err); return { erro: true }; }
  };
  await seguro(marcarLigacao);
  const varredura = await seguro(varrerSemClasse);                            // antes do cartão: o que ela marca já entra na conta
  const cartao = await seguro(cartaoPendentes);
  return { cartao, varredura };
}
