import Stripe from 'stripe';
import { supabase } from '../utils/supabase';
import { sendFollowupEmail, sendNoContractsReminderEmail, sendCnpjOngoingEmail, sendCheckoutRecoveryEmail, sendCheckoutCompletionEmail, sendUpgradeNudgeEmail, sendAbandonedCartEmail } from '../utils/mailer';
import { enviarOpenerRecuperacao } from './agents/whatsapp/pixRecoveryAgentService';
import { cedeAAgente, lerPosse } from './agentes5040/posse';
import { contasPagasSemSenha, IDADE_MAX_EMAIL_MS, ESPERA_SENHA_MS, ESPERA_EMAIL_CARTAO_MS } from './solardoc/ativacaoPosVenda';
import { chaveRecepEmail, TOQUES as TOQUES_RECEPCAO } from './solardoc/recepcaoNovoUsuarioTextos';
import { novaRodadaPortao, tomarToqueRecuperacao, soltarToqueRecuperacao, marcarToqueEnviado, marcarToqueFalhou, lerFalhasWhats, contarFalhaWhats, FALHAS_PARA_SO_EMAIL } from './recuperacaoCheckoutPortao';
import { contaSemPlano } from '../utils/contaSemPlano';

const stripe = new Stripe((process.env.STRIPE_SECRET_KEY || '').trim());

const FOLLOWUP_START = new Date('2026-04-17T00:00:00-03:00');
const DAY_MS = 24 * 60 * 60 * 1000;

// Idempotência: só envia se o último email foi há ≥ 23h
const MIN_GAP_MS = 23 * 60 * 60 * 1000;

// ─── ANTI-BLOQUEIO DE E-MAIL ─────────────────────────────────────────────────
// A linha do WhatsApp tem teto anti-ban; a caixa de entrada também tem, e ele é
// invisível até o domínio cair no spam. Este remetente manda ~13 e-mails por MÊS.
// Com o upgrade-nudge (25 pessoas) e o lembrete de inativo (104) ligados, uma
// rodada do /master dispararia 129 e-mails no MESMO minuto — pico de 10× o
// volume mensal, que é a assinatura clássica de lista comprada.
//
// O /master roda de hora em hora, então o teto por rodada vira rampa sozinho:
// 10 por cadência escoa a fila em ~13 horas em vez de um minuto. Quem não coube
// não é perdido, é o primeiro da próxima rodada.
export const EMAIL_TETO_POR_RODADA = 10;

/** Conta criada há menos de 15 dias: a única que pode ter e-mail da recepção de usuários novos (`recep_email:`). */
export function contaDaJanelaDaRecepcao(u: Record<string, unknown>, agora: number = Date.now()): boolean {
  const nasceu = tsMs(u.created_at);
  return nasceu > 0 && agora - nasceu < 15 * DAY_MS;
}

/**
 * Lê `recep_email:<id>:e1|e2|e3` (chaves EXATAS, `.in`) e devolve as contas que têm algum. `desdeMs` limita pela hora do claim (`updated_at`); sem ele,
 * vale qualquer data. null = a leitura falhou (quem chama NÃO pode tratar como "ninguém").
 */
async function idsComEmailDaRecepcao(ids: readonly string[], desdeMs: number | null): Promise<Set<string> | null> {
  const achados = new Set<string>();
  const lista = [...new Set(ids.filter(Boolean))];
  try {
    for (let i = 0; i < lista.length; i += 30) {
      const lote = new Set(lista.slice(i, i + 30));
      let q = supabase.from('system_state').select('key, updated_at').in('key', [...lote].flatMap(id => TOQUES_RECEPCAO.map(t => chaveRecepEmail(id, t))));
      if (desdeMs !== null) q = q.gte('updated_at', new Date(desdeMs).toISOString());
      const { data, error } = await q;
      if (error) { console.error('leitura dos e-mails da recepção falhou'); return null; }
      for (const l of (data ?? []) as Array<{ key: string; updated_at: string | null }>) {
        if (desdeMs !== null && tsMs(l.updated_at) < desdeMs) continue;
        const id = l.key.slice('recep_email:'.length).split(':')[0] ?? '';
        if (lote.has(id)) achados.add(id);
      }
    }
  } catch { console.error('leitura dos e-mails da recepção lançou'); return null; }
  return achados;
}

/**
 * Quais destas contas levaram e-mail da RECEPÇÃO de usuários novos nas últimas 23 h (pela hora do claim). As cadências que usam `recebeuEmailRecente`
 * conferem este conjunto também: a recepção não tem coluna própria em `users` (sem migration, e gravar numa das 4 colunas existentes mudaria o passo
 * da cadência dona dela). null = a leitura falhou: use `pulaPorEmailDaRecepcao`, que nesse caso pula só as contas da janela de 15 dias.
 */
export function idsComEmailDaRecepcaoRecente(ids: readonly string[], agora: number = Date.now()): Promise<Set<string> | null> {
  return idsComEmailDaRecepcao(ids, agora - MIN_GAP_MS);
}

/** A conta deve ser pulada por causa do e-mail da recepção? Com a leitura falha (`recentes` null), só as contas com menos de 15 dias. */
export function pulaPorEmailDaRecepcao(u: Record<string, unknown>, recentes: Set<string> | null, agora: number = Date.now()): boolean {
  if (recentes === null) return contaDaJanelaDaRecepcao(u, agora);
  return recentes.has(String(u.id));
}

/** Timestamp do Postgres → ms. Aceita timestamptz ("...+00") e timestamp seco. */
function tsMs(v: unknown): number {
  if (!v) return 0;
  const s = String(v);
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s.replace(' ', 'T') : s.replace(' ', 'T') + 'Z';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Já levou e-mail de marketing nas últimas 23h? Cada cadência tem carimbo
 * próprio, e 24 pessoas se qualificam pro upgrade-nudge E pro lembrete de
 * inativo ao mesmo tempo — sem esta trava elas receberiam DOIS e-mails
 * nossos no mesmo minuto, que é o jeito mais rápido de virar spam.
 */
export function recebeuEmailRecente(u: Record<string, unknown>): boolean {
  const agora = Date.now();
  // Toda cadência de e-mail entra nesta lista. Cadência nova que esqueça de se
  // incluir aqui manda o SEGUNDO e-mail do dia pra quem se qualifica em duas —
  // que é exatamente o pico que o bloco acima existe pra evitar.
  return ['followup_email_last_sent_at', 'upgrade_nudge_last_sent_at', 'contract_reminder_last_sent_at', 'confianca_last_sent_at']
    .some(col => {
      const t = tsMs(u[col]);
      return t > 0 && agora - t < MIN_GAP_MS;
    });
}

// Cadência CNPJ (refatorada 2026-05-21): 13 emails ao longo de 365 dias.
// Foco no Gerador de Proposta Personalizado. Disparada às 8h30 BRT.
// Audiência: usuários sem CNPJ (não-ativos na plataforma).
const CNPJ_SCHEDULE: ReadonlyArray<{ day: number; kind: 'onboarding' | 'ongoing'; idx: number }> = [
  { day: 1,   kind: 'onboarding', idx: 1 },  // Hook: novidade Gerador de Proposta
  { day: 3,   kind: 'onboarding', idx: 2 },  // Pain: R$ 200/mês em gerador, aqui vem incluso
  { day: 12,  kind: 'onboarding', idx: 3 },  // Features: logo, cor, portfólio
  { day: 20,  kind: 'onboarding', idx: 4 },  // Equipamentos: aberto a todos do mercado
  { day: 35,  kind: 'onboarding', idx: 5 },  // Marco 35 dias: ativar gratuitamente
  { day: 50,  kind: 'onboarding', idx: 6 },  // Case: integradores fechando mais
  { day: 75,  kind: 'onboarding', idx: 7 },  // Marco 75 dias: vai deixar o mercado passar?
  { day: 100, kind: 'ongoing',    idx: 1 },  // Ongoing: CNPJ ainda não foi cadastrado
  { day: 125, kind: 'ongoing',    idx: 2 },  // Ongoing: contrato no Word
  { day: 180, kind: 'ongoing',    idx: 3 },  // Ongoing: 10 docs grátis te esperam
  { day: 260, kind: 'ongoing',    idx: 4 },  // Ongoing: novidades
  { day: 320, kind: 'ongoing',    idx: 5 },  // Ongoing: concorrente já automatizou
  { day: 365, kind: 'ongoing',    idx: 6 },  // Ongoing: cicla pra idx 0 via modulo
];

const CNPJ_HORIZON_DAYS = 365;

function scheduledForDay(day: number): { kind: 'onboarding' | 'ongoing'; idx: number } | null {
  const entry = CNPJ_SCHEDULE.find(e => e.day === day);
  if (!entry) return null;
  return { kind: entry.kind, idx: entry.idx };
}

export async function runFollowupCnpj(): Promise<{ sent: number; skipped: number }> {
  const { data: usersWithCompany } = await supabase.from('company').select('user_id');
  const excludedIds = (usersWithCompany ?? []).map((c: any) => c.user_id).filter(Boolean);

  const { data: users } = await supabase
    .from('users')
    .select('id, email, plano, limite_documentos, created_at, followup_started_at, followup_email_last_sent_at, followup_abandoned, email_opt_out, checkout_recovery_sent_at')
    // SÓ free. A cadência é "ative sua conta grátis cadastrando o CNPJ" — desde que
    // o cadastro pós-pago deixou de exigir CNPJ, há pagantes (pro/ilimitado) SEM
    // company. Sem este filtro eles cairiam aqui e receberiam "ative gratuitamente /
    // 10 docs grátis te esperam" no meio do trial — confunde e dá medo da cobrança.
    .eq('plano', 'free')
    .not('id', 'in', excludedIds.length > 0 ? `(${excludedIds.join(',')})` : '(00000000-0000-0000-0000-000000000000)')
    .or(`followup_started_at.not.is.null,created_at.gte.${FOLLOWUP_START.toISOString()}`);

  if (!users || users.length === 0) return { sent: 0, skipped: 0 };

  const now = new Date();
  let sent = 0;
  let skipped = 0;

  for (const user of users) {
    if (contaSemPlano(user)) { skipped++; continue; }
    if (user.email_opt_out) { skipped++; continue; }
    if (user.followup_abandoned) { skipped++; continue; }
    // Recebeu o email específico de abandono de checkout → não duplica com email genérico de CNPJ.
    if (user.checkout_recovery_sent_at) { skipped++; continue; }

    const baseDate = user.followup_started_at
      ? new Date((user.followup_started_at as string).replace(' ', 'T') + 'Z')
      : new Date((user.created_at as string).replace(' ', 'T') + 'Z');

    const day = Math.floor((now.getTime() - baseDate.getTime()) / DAY_MS) + 1;

    if (day < 1 || day > CNPJ_HORIZON_DAYS) { skipped++; continue; }

    const scheduled = scheduledForDay(day);
    if (!scheduled) { skipped++; continue; }

    if (user.followup_email_last_sent_at) {
      const last = new Date((user.followup_email_last_sent_at as string).replace(' ', 'T') + 'Z');
      if (now.getTime() - last.getTime() < MIN_GAP_MS) { skipped++; continue; }
    }

    try {
      if (scheduled.kind === 'onboarding') {
        await sendFollowupEmail(user.email, user.id, scheduled.idx);
      } else {
        await sendCnpjOngoingEmail(user.email, user.id, scheduled.idx);
      }
      const updates: any = { followup_email_last_sent_at: now.toISOString() };
      if (day === 1 && !user.followup_started_at) updates.followup_started_at = now.toISOString();
      await supabase.from('users').update(updates).eq('id', user.id);
      sent++;
    } catch (err) {
      console.error(`Followup email failed for ${user.email} day ${day}:`, err);
    }
  }

  return { sent, skipped };
}

export async function stampFollowupStarted(): Promise<{ stamped: number }> {
  const { data: usersWithCompany } = await supabase.from('company').select('user_id');
  const excludedIds = (usersWithCompany ?? []).map((c: any) => c.user_id).filter(Boolean);

  const { data: users } = await supabase
    .from('users')
    .select('id')
    .eq('plano', 'free') // só free — não carimba relógio de cadência de CNPJ em pagante
    .not('id', 'in', excludedIds.length > 0 ? `(${excludedIds.join(',')})` : '(00000000-0000-0000-0000-000000000000)')
    .is('followup_started_at', null);

  if (!users || users.length === 0) return { stamped: 0 };

  const now = new Date().toISOString();
  let stamped = 0;
  for (const user of users) {
    const { error } = await supabase.from('users').update({ followup_started_at: now }).eq('id', user.id);
    if (!error) stamped++;
  }
  return { stamped };
}

export async function blastFollowupDay1(): Promise<{ sent: number }> {
  const { data: usersWithCompany } = await supabase.from('company').select('user_id');
  const excludedIds = (usersWithCompany ?? []).map((c: any) => c.user_id).filter(Boolean);

  const { data: users } = await supabase
    .from('users')
    .select('id, email, email_opt_out, plano, limite_documentos')
    .eq('plano', 'free') // só free — cadência de CNPJ não vai pra pagante (ver runFollowupCnpj)
    .not('id', 'in', excludedIds.length > 0 ? `(${excludedIds.join(',')})` : '(00000000-0000-0000-0000-000000000000)');

  if (!users || users.length === 0) return { sent: 0 };

  const now = new Date().toISOString();
  let sent = 0;
  for (const user of users) {
    if (contaSemPlano(user)) continue;
    if (user.email_opt_out) continue;
    try {
      await sendFollowupEmail(user.email, user.id, 1);
      await supabase.from('users').update({
        followup_started_at: now,
        followup_email_last_sent_at: now,
      }).eq('id', user.id);
      sent++;
    } catch (err) {
      console.error(`Blast email failed for ${user.email}:`, err);
    }
  }
  return { sent };
}

// ─── lembrete por email para usuários com empresa, sem documento recente ─
// Cadência decrescente: gap 7 → 14 → 30 → 60 → 90 dias.
// Para após 5 reminders (contract_reminder_count >= 5).

const REMINDER_GAPS_DAYS = [7, 14, 30, 60, 90];
const MAX_REMINDERS = REMINDER_GAPS_DAYS.length;
const FIRST_REMINDER_AFTER_DAYS = 7; // só lembra se faz 7+ dias sem doc

function reminderGapMs(count: number): number {
  return REMINDER_GAPS_DAYS[Math.min(count, REMINDER_GAPS_DAYS.length - 1)] * DAY_MS;
}

export async function runNoContractsEmailReminder(): Promise<{ sent: number; skipped: number }> {
  const now = new Date();

  const { data: companies } = await supabase.from('company').select('user_id');
  const companyUserIds = (companies ?? []).map((c: any) => c.user_id).filter(Boolean);
  if (!companyUserIds.length) return { sent: 0, skipped: 0 };

  const { data: candidates } = await supabase
    .from('users')
    .select('id, email, nome, plano, limite_documentos, created_at, contract_reminder_last_sent_at, contract_reminder_count, email_opt_out, followup_email_last_sent_at, upgrade_nudge_last_sent_at')
    .in('id', companyUserIds);

  if (!candidates || candidates.length === 0) return { sent: 0, skipped: 0 };

  const { data: docs } = await supabase
    .from('documents')
    .select('user_id, created_at')
    .in('user_id', companyUserIds)
    .order('created_at', { ascending: false });

  const lastDocByUser = new Map<string, Date>();
  for (const d of docs ?? []) {
    if (!lastDocByUser.has(d.user_id)) {
      lastDocByUser.set(d.user_id, new Date((d.created_at as string).replace(' ', 'T') + 'Z'));
    }
  }

  let sent = 0;
  let skipped = 0;
  const daRecepcao = await idsComEmailDaRecepcaoRecente(candidates.map((u: any) => u.id));
  const daRecepcaoNovos = await idsComEmailDaRecepcao(candidates.filter((u: any) => contaDaJanelaDaRecepcao(u, now.getTime())).map((u: any) => u.id), null);

  for (const u of candidates) {
    if (sent >= EMAIL_TETO_POR_RODADA) { skipped++; continue; } // resto vai na próxima rodada (de hora em hora)
    if (!u.email) { skipped++; continue; }
    if (contaSemPlano(u)) { skipped++; continue; }
    if (u.email_opt_out) { skipped++; continue; }
    if (recebeuEmailRecente(u) || pulaPorEmailDaRecepcao(u, daRecepcao)) { skipped++; continue; }        // já levou outro e-mail nosso hoje
    // Conta com menos de 15 dias que a recepção de usuários novos já atendeu (qualquer `recep_email`, de qualquer data) espera. Quem ficou fora da
    // recepção (NEXUS, avulso, sem senha) segue com o lembrete do 7º dia. Leitura falha: pula as contas dessa janela.
    if (contaDaJanelaDaRecepcao(u, now.getTime()) && (daRecepcaoNovos === null || daRecepcaoNovos.has(u.id))) { skipped++; continue; }

    const count = (u.contract_reminder_count as number | null) ?? 0;
    if (count >= MAX_REMINDERS) { skipped++; continue; }

    const lastDoc = lastDocByUser.get(u.id);
    const lastDocAgeMs = lastDoc ? now.getTime() - lastDoc.getTime() : Infinity;
    if (lastDocAgeMs < FIRST_REMINDER_AFTER_DAYS * DAY_MS) { skipped++; continue; }

    if (u.contract_reminder_last_sent_at) {
      const lastReminder = new Date((u.contract_reminder_last_sent_at as string).replace(' ', 'T') + 'Z');
      if (now.getTime() - lastReminder.getTime() < reminderGapMs(count)) { skipped++; continue; }
    }

    try {
      await sendNoContractsReminderEmail(u.email, u.id, (u.nome as string | null) ?? null, count);
      await supabase.from('users').update({
        contract_reminder_last_sent_at: now.toISOString(),
        contract_reminder_count: count + 1,
      }).eq('id', u.id);
      sent++;
    } catch (err) {
      console.error(`No-contracts reminder failed for ${u.email}:`, err);
    }
  }

  return { sent, skipped };
}

// ─── Abandono de checkout ─────────────────────────────────────────
// VSL → Cadastro → Stripe → /empresa. Quem fecha a aba na hora do
// cartão fica FREE. Esse fluxo manda 1 email "Faltou só o cartão" na
// janela 4-72h após signup, uma vez só.
//
// Detecção: user FREE criado nessa janela, SEM subscription no Stripe
// (qualquer status), opt-out=false, sem checkout_recovery_sent_at.
// O timestamp marca pra não repetir e pra runFollowupCnpj pular esse
// user (email genérico de CNPJ seria redundante).
export async function runCheckoutAbandonRecovery(): Promise<{ sent: number; skipped: number }> {
  const now = new Date();
  const minAge = new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString();   // criou há ≥ 4h
  const maxAge = new Date(now.getTime() - 72 * 60 * 60 * 1000).toISOString();  // criou há ≤ 72h

  const { data: candidates } = await supabase
    .from('users')
    .select('id, email, email_opt_out, plano, created_at, origem_aquisicao')
    .eq('plano', 'free')
    .eq('email_opt_out', false)
    .is('checkout_recovery_sent_at', null)
    .lte('created_at', minAge)
    .gte('created_at', maxAge);

  if (!candidates || candidates.length === 0) return { sent: 0, skipped: 0 };

  // Mapeia email → tem subscription no Stripe? Janela ampla pra cobrir todos
  // os candidates (que foram criados nas últimas 72h).
  const stripeEmails = new Set<string>();
  try {
    const sinceUnix = Math.floor(now.getTime() / 1000) - 5 * 86400; // 5d cobre janela + folga
    let cursor: string | undefined;
    for (let page = 0; page < 3; page++) {
      const subs = await stripe.subscriptions.list({
        created: { gte: sinceUnix },
        status: 'all',
        limit: 100,
        starting_after: cursor,
        expand: ['data.customer'],
      });
      for (const s of subs.data) {
        const cust = s.customer as { email?: string | null } | string;
        const email = typeof cust === 'string' ? null : (cust.email ?? null);
        if (email) stripeEmails.add(email.toLowerCase());
      }
      if (!subs.has_more) break;
      cursor = subs.data[subs.data.length - 1]?.id;
    }
  } catch (err) {
    console.error('runCheckoutAbandonRecovery: stripe lookup falhou — abortando pra evitar email errado:', err);
    return { sent: 0, skipped: candidates.length };
  }

  let sent = 0;
  let skipped = 0;

  for (const user of candidates) {
    // Parceiro NEXUS não veio para assinar: "Faltou só o cartão" não é para ele.
    if (user.origem_aquisicao === 'nexus' || stripeEmails.has(user.email.toLowerCase())) { skipped++; continue; }

    try {
      await sendCheckoutRecoveryEmail(user.email, user.id);
      await supabase
        .from('users')
        .update({ checkout_recovery_sent_at: now.toISOString() })
        .eq('id', user.id);
      sent++;
    } catch (err) {
      console.error(`Checkout recovery email failed for ${user.email}:`, err);
      skipped++;
    }
  }

  return { sent, skipped };
}

// ════════════════════════════════════════════════════════════════════
// REDE DE SEGURANÇA — checkout público SEM conta (PAGOU e NÃO cadastrou)
// ════════════════════════════════════════════════════════════════════
// Fluxo LP→Stripe→Cadastro: a sub trialing nasce no momento do pagamento,
// mas a conta em `users` só nasce quando a pessoa VOLTA e preenche o form.
// Quem fecha a aba paga e some (Lucas/Josefi/Ivan). O webhook NÃO pode
// avisar na hora (todo mundo está "sem conta" segundos após pagar — seria
// spam pra quem ainda vai cadastrar). Então este sweep roda periodicamente:
// pega subs públicas trialing/active criadas há ≥ GRACE (carência) e ≤ MAX,
// confirma que a conta AINDA não existe, e manda o link de conclusão.
// Idempotente via system_state (1 email por checkout). Pega passado e futuro.
// Carência (30 min no cartão, 2 h no Pix automático) e idade máxima (6 d, antes do trial de 7d virar cobrança): constantes de solardoc/ativacaoPosVenda.ts.

// Lê os marcadores `orphan_checkout:{sessionId}` que o webhook gravou (email +
// plano + session_id já corretos — sem re-derivar do Stripe). Pra cada um que,
// passada a carência, AINDA não tem conta em `users`, manda o link de conclusão.
// Dedup só DEPOIS do envio confirmado (não queima a chave se falhar). NÃO conta
// como enviado quando não há session (não acontece: o marcador sempre tem uma).
// Backlog anterior ao marcador (Lucas/Josefi/Ivan) é recuperado manualmente.
export async function recoverOrphanCheckouts(): Promise<{ sent: number; skipped: number; scanned: number }> {
  const now = Date.now();

  // 100% CADASTRO — REDE DE SEGURANÇA. O webhook agora CRIA a conta pendente
  // (password_hash null) no pagamento e já manda o "defina sua senha". Este sweep
  // reenvia o link pra quem NÃO ativou dentro da janela. Sinal trocado de
  // "marcador órfão sem conta" → "conta pendente" (a conta agora sempre existe).
  // Throttle de 1 reenvio por conta via system_state (activation_nudge:{id}) —
  // o 1º toque já saiu do webhook, então aqui é no máximo +1 (nada de spam).
  //
  // [04/11/2026] A conta do PIX AUTOMÁTICO também entra. O critério antigo (`neq('plano','free')`) a deixava de
  // fora enquanto o plano não fechava; agora vale conta com password_hash nulo e link vivo que seja de plano pago
  // OU de contrato do Pix automático ativo (contasPagasSemSenha). Carência: 30 min no cartão (como sempre) e 2 h
  // no Pix automático. Até 6 dias depois do pagamento.
  const contas = await contasPagasSemSenha(now, IDADE_MAX_EMAIL_MS);

  const dashboardUrl = (process.env.DASHBOARD_URL || 'https://solardoc.app').trim();
  let sent = 0, skipped = 0;
  for (const u of contas ?? []) {
    const carencia = u.viaPixAuto ? ESPERA_SENHA_MS : ESPERA_EMAIL_CARTAO_MS;
    if (now - u.pagoEm < carencia) { skipped++; continue; }
    const nudgeKey = `activation_nudge:${u.id}`;
    // Throttle: marcador presente = já reenviamos uma vez → não reenvia de novo.
    const { data: already } = await supabase.from('system_state').select('key').eq('key', nudgeKey).limit(1);
    if (already?.length) { skipped++; continue; }
    try {
      const resetUrl = `${dashboardUrl}/auth?mode=redefinir&token=${u.reset_token}`;
      await sendCheckoutCompletionEmail({ to: u.email, sessionId: u.id, plano: u.plano, resetUrl });
      // Insere o marcador de throttle SÓ após o envio (não queima a chave se falhar).
      await supabase.from('system_state').insert({ key: nudgeKey, value: { sent_at: new Date(now).toISOString() } });
      sent++;
    } catch (err) {
      console.error(`recoverOrphanCheckouts: reenvio de ativação falhou pra ${u.email}:`, err);
      skipped++;
    }
  }

  return { sent, skipped, scanned: contas?.length ?? 0 };
}

// ════════════════════════════════════════════════════════════════════
// RECUPERAÇÃO DE VENDA — checkout abandonado / cartão recusado (público)
// ════════════════════════════════════════════════════════════════════
// Alvo: abandoned_checkouts (status='abandoned') que o webhook gravou no
// checkout.session.expired (a pessoa começou a assinar e não concluiu). Cadência:
// 6 toques. EMAIL nos 6 (backbone); WhatsApp SÓ nos 3 primeiros (ABANDON_WHATSAPP_ATE_TOQUE), cada um por
// UMA chamada de sendFrio (1 bolha) atrás do portão anti-ban da linha 5040 (recuperacaoCheckoutPortao.ts):
// janela diurna, teto, espaçamento, pausa humana, mudo, e um claim por INSERT (`rec_checkout_sent:<id>:<toque>`)
// antes de enviar, que também barra duas rodadas simultâneas (o /cron/master tem dois relógios).
// STOP-ON-RECOVER: se o email virou conta (users) OU venda (sales), marca
// 'recovered' e para. Só age em quem deixou email/telefone. Idempotente/throttled.
// Cadência conversacional de recuperação: minutos após o toque anterior (ou após o
// abandono, pro T1) antes de disparar cada toque. Sequência de 6 toques em ~12 dias —
// a Giovanna conversa em TODOS, cada um com um ângulo diferente (ver OBJETIVOS_OPENER).
// Fácil de afrouxar/apertar: é só mexer nos números.
const ABANDON_INTERVALS_MIN = [
  15,      // T1: ~15 min após o abandono (era 60; liberado pelo chefe-antiban depois do portão) — se apresenta, "foi o cartão?"   (~dia 0)
  1440,    // T2: +1 dia  — manda o caminho (site + cupom)              (~dia 1)
  2880,    // T3: +2 dias — contorna hesitação                          (~dia 3)
  4320,    // T4: +3 dias — valor/uso real                              (~dia 6)
  5760,    // T5: +4 dias — "o que travou?"                             (~dia 10)
  5760,    // T6: +4 dias — despedida (o link fica de porta aberta)     (~dia 14)
];
const ABANDON_MAX_TOUCHES = ABANDON_INTERVALS_MIN.length;
/** O WhatsApp da recuperação vai só até este toque (o e-mail segue nos 6). */
export const ABANDON_WHATSAPP_ATE_TOQUE = 3;
const ABANDON_GRACE_MS    = 15 * 60 * 1000;            // 15 min de carência (T1 só após isso; filtra direto na consulta, acompanha o 1º intervalo)
const ABANDON_MAX_AGE_MS  = 18 * 24 * 60 * 60 * 1000;  // janela de 18d (cobre o T6 no ~dia 14 + folga)
const ABANDON_RECOVER_URL = (process.env.DASHBOARD_URL || 'https://solardoc.app').trim() + '/#planos';

export async function recoverAbandonedCheckouts(): Promise<{ sent: number; recovered: number; skipped: number }> {
  const now = Date.now();
  const graceCutoff  = new Date(now - ABANDON_GRACE_MS).toISOString();
  const maxAgeCutoff = new Date(now - ABANDON_MAX_AGE_MS).toISOString();

  const { data: rows } = await supabase
    .from('abandoned_checkouts')
    .select('id, session_id, email, phone, nome, plano, recovery_attempts, recovery_sent_at, created_at')
    .eq('status', 'abandoned')
    .lte('created_at', graceCutoff)
    .gte('created_at', maxAgeCutoff)
    .lt('recovery_attempts', ABANDON_MAX_TOUCHES)
    .order('created_at', { ascending: true })   // os mais antigos primeiro: com 1 WhatsApp por rodada, ninguém fica para trás
    .limit(200);
  if (!rows?.length) return { sent: 0, recovered: 0, skipped: 0 };

  // Quem desses JÁ voltou e PAGOU?
  //
  // A regra antiga era "o e-mail existe em users" — e isso funcionava enquanto a
  // captura era só do checkout público ("sem free: quem não passa daqui não tem
  // conta"). Quando o webhook passou a capturar também o abandono de quem JÁ TEM
  // CONTA (o caminho do UpgradeModal, `metadata.userId`), a condição de parada não
  // foi junto: ter conta virou sinônimo de "recuperado" e a cadência inteira ficou
  // muda. Medido em 14/08/2026: 7 de 7 abandonos marcados 'recovered' sem um único
  // toque enviado, incluindo um free que nunca comprou nada.
  //
  // Agora recuperado = TEM ACESSO PAGO DE PÉ (plano pago com billing ativo, ou
  // plano_expira_em no futuro — que é o carimbo do Pix, inclusive do checkout novo
  // da Kiwify), OU comprou DEPOIS do abandono.
  type UserRow = {
    id: string; email: string | null; nome: string | null; whatsapp: string | null;
    plano: string | null; billing_status: string | null; plano_expira_em: string | null;
  };
  const emails = Array.from(new Set(rows.map(r => (r.email || '').toLowerCase()).filter(Boolean)));
  const porEmail = new Map<string, UserRow>();
  const vendaEm = new Map<string, number>();
  if (emails.length) {
    const { data: us } = await supabase
      .from('users')
      .select('id, email, nome, whatsapp, plano, billing_status, plano_expira_em')
      .in('email', emails);
    (us ?? []).forEach((u: UserRow) => porEmail.set((u.email || '').toLowerCase(), u));
    const { data: sl } = await supabase.from('sales').select('email, created_at').in('email', emails);
    (sl ?? []).forEach((s: { email: string | null; created_at: string | null }) => {
      const k = (s.email || '').toLowerCase();
      const t = s.created_at ? Date.parse(s.created_at) : 0;
      if (k && t > (vendaEm.get(k) ?? 0)) vendaEm.set(k, t);
    });
  }

  // Sessões do checkout que nasceram no quiz do SolarDoc (metadata.origem = 'quiz_solardoc'): o webhook de checkout.session.expired deixa a marca
  // `abandono_quiz:<session_id>`. Essas pessoas são da Carla (robô do quiz): a Giovanna não manda WhatsApp por cima. O e-mail segue.
  // Leitura que falha vale "é do quiz" (na dúvida, sem WhatsApp).
  const sessoesDoQuiz = new Set<string>();
  let leituraDoQuizFalhou = false;
  const ids = Array.from(new Set(rows.map(r => String(r.session_id ?? '')).filter(Boolean)));
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const { data: ms, error: erroMs } = await supabase.from('system_state').select('key')
        .in('key', ids.slice(i, i + 100).map(id => `abandono_quiz:${id}`));
      if (erroMs) { leituraDoQuizFalhou = true; break; }
      for (const m of (ms ?? []) as Array<{ key: string }>) sessoesDoQuiz.add(m.key.slice('abandono_quiz:'.length));
    }
  } catch { leituraDoQuizFalhou = true; }

  let sent = 0, recovered = 0, skipped = 0;
  // Portão do WhatsApp (uma instância por rodada) e a chave de "o sendFrio calou/falhou: a perna do WhatsApp para pelo resto da rodada".
  const portao = novaRodadaPortao();
  let zapParou = false;
  for (const r of rows) {
    const email = (r.email || '').toLowerCase();
    const u = email ? porEmail.get(email) : undefined;
    const acessoPago = !!u && (
      (!!u.plano && u.plano !== 'free' && ['active', 'trialing'].includes(u.billing_status || '')) ||
      (!!u.plano_expira_em && Date.parse(u.plano_expira_em) > now)
    );
    // Venda posterior ao abandono. A data importa: `sales` guarda a vida inteira do
    // cliente, e uma compra ANTIGA não é prova de que ELE voltou desta vez.
    const comprouDepois = !!email && (vendaEm.get(email) ?? 0) > Date.parse(r.created_at);
    if (acessoPago || comprouDepois) {
      await supabase.from('abandoned_checkouts')
        .update({ status: 'recovered', recovered_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', r.id);
      recovered++;
      continue;
    }
    // DUNNING GANHA. Assinante com cobrança falhando (past_due/suspended) já tem a
    // Giovanna do dunningService falando com ele, com outro roteiro e outro relógio.
    // Mandar "faltou pouco pra assinar" por cima é a mesma pessoa recebendo duas
    // conversas contraditórias. Não marca 'recovered': ele pode resolver e voltar.
    if (['past_due', 'suspended'].includes(u?.billing_status || '')) { skipped++; continue; }

    // Cadência: cada toque tem seu intervalo (medido do abandono no T1, ou do último
    // toque nos seguintes). Só dispara quando o intervalo do toque atual foi atingido.
    const attempts = r.recovery_attempts ?? 0;
    const gapMin = ABANDON_INTERVALS_MIN[attempts] ?? Number.MAX_SAFE_INTEGER;
    const anchor = attempts === 0
      ? Date.parse(r.created_at)
      : (r.recovery_sent_at ? Date.parse(r.recovery_sent_at) : now);
    if ((now - anchor) < gapMin * 60_000) { skipped++; continue; }

    const produto = r.plano === 'ilimitado' ? 'VIP' : 'PRO';
    const nome = r.nome || u?.nome || null;
    // O telefone da Stripe é o ideal (foi digitado no checkout), mas o checkout de
    // quem já está logado nunca coletou telefone — e é justamente de onde vem a
    // maioria dos abandonos. Nesses, o WhatsApp do cadastro é o mesmo número, e sem
    // este fallback a Giovanna simplesmente não existe pra eles.
    const phone = r.phone || u?.whatsapp || null;

    // AGENTES DA LINHA 5040 (Fase B): conversa que uma agente nova segura não recebe o opener da Giovanna por
    // cima. Só o WhatsApp é cortado (o e-mail segue, é outro canal). Sem e-mail, nada saiu: não conta o toque
    // (ele volta quando a posse acabar). Com tudo desligado o cedeAAgente devolve false sem ler posse nem alvo.
    // Além do corte das agentes (que só vale com a dona ligada), a posse VIVA da Carla segura o WhatsApp mesmo com o carla_vivo desligado:
    // o robô do quiz toma essa posse antes de falar. Posse ilegível = segura. Sessão do quiz = segura, sempre.
    let carlaComAPosse = false;
    let posseIlegivel = false;
    if (phone) {
      try { const p = await lerPosse(phone); carlaComAPosse = !!p && p.dona === 'carla' && p.estado === 'viva'; } catch { carlaComAPosse = true; posseIlegivel = true; }
    }
    const marcaDoQuiz = sessoesDoQuiz.has(String(r.session_id ?? ''));
    const doQuiz = leituraDoQuizFalhou || marcaDoQuiz;
    const cedeu = phone ? await cedeAAgente(phone) : false;
    const agenteSegura = cedeu || carlaComAPosse || doQuiz;
    // Corte REAL = a marca `abandono_quiz:` existe, a posse viva foi lida, ou a agente cedeu. Corte que veio só de ERRO de leitura
    // (a marca ou a posse não leram) não é prova de nada: o WhatsApp não sai agora, mas o toque NÃO conta, para tentar de novo na próxima rodada.
    const soPorErroDeLeitura = !!phone && agenteSegura && !(cedeu || marcaDoQuiz || (carlaComAPosse && !posseIlegivel));
    if (agenteSegura && !r.email) { skipped++; continue; }

    const toque = attempts + 1;

    // PORTÃO ANTI-BAN DO WHATSAPP (chefe-antiban, linha 5040). WhatsApp só nos 3 primeiros toques e só se nenhuma agente segura o número.
    //   corta  → a PESSOA não recebe WhatsApp (supressão/mudo): o e-mail segue e o toque avança, como no corte do quiz;
    //   segura → fora da janela, teto, espaçamento, pausa humana, leitura falha: o e-mail sai UMA vez e o toque NÃO avança
    //            (o WhatsApp tenta de novo no próximo tick; o e-mail do toque não repete, ver `abandono_email:`).
    let queroWhats = !!phone && !agenteSegura && toque <= ABANDON_WHATSAPP_ATE_TOQUE;
    let segurado = false;
    let claimFeito = false;
    let jaEnviadoAntes = false;   // o claim diz que o toque já saiu (ou falhou) antes: nada sai agora, só avança
    if (queroWhats) {
      // Número que já falhou FALHAS_PARA_SO_EMAIL vezes no envio só recebe e-mail daqui em diante (e não segura as outras pessoas).
      const falhas = await lerFalhasWhats(String(r.id));
      if (falhas === null) segurado = true;
      else if (falhas >= FALHAS_PARA_SO_EMAIL) queroWhats = false;
      else if (zapParou) segurado = true;
      else {
        const v = await portao.avaliar(phone!);
        if (!v.ok && v.acao === 'corta') queroWhats = false;
        else if (!v.ok) segurado = true;
        else {
          // Claim por INSERT ANTES de enviar: a chave é única, então a rodada que perder (o /cron/master tem dois relógios) não manda nada,
          // nem o e-mail. Erro do insert segura o toque (na dúvida, não fala).
          const claim = await tomarToqueRecuperacao(String(r.id), toque);
          if (claim === 'ja') { skipped++; continue; }
          // 'enviado' = o toque já saiu numa rodada que caiu antes de gravar o avanço: sem WhatsApp, só avança.
          if (claim === 'enviado') { queroWhats = false; jaEnviadoAntes = true; }
          else if (claim === 'erro') segurado = true;
          else claimFeito = true;
        }
      }
    }
    const toqueVaiRepetir = soPorErroDeLeitura || segurado;
    let marcaDoEmailFalhou = false;

    if (r.email) {
      // O e-mail segue como sempre. A marca `abandono_email:<id>:<n>` é gravada ANTES do envio, em todo toque: o e-mail sai uma vez só por toque,
      // mesmo quando o toque vai ser REPETIDO (WhatsApp segurado, erro de leitura) ou quando duas rodadas se cruzam.
      const jaSaiu = await emailDoToqueJaSaiu(String(r.id), toque);
      // Marca que não lê (jaSaiu = 'erro'): no toque que vai se repetir, não arrisca o e-mail em dobro; no toque normal envia como sempre.
      if (jaSaiu === 'nao' || (jaSaiu === 'erro' && !toqueVaiRepetir)) {
        // Marca já existente (outra rodada cuida): o e-mail não sai. Falha do insert por outro motivo: o e-mail não sai e o toque NÃO avança.
        const marcou = await marcarEmailDoToque(String(r.id), toque);
        if (marcou === 'erro') marcaDoEmailFalhou = true;
        else if (marcou === 'ok') {
          try {
            await sendAbandonedCartEmail({ to: r.email, produto, recoverUrl: ABANDON_RECOVER_URL, nome });
          } catch (e) {
            console.error('abandon email falhou:', e);
            // O e-mail não saiu: a marca sai também, para a próxima rodada tentar de novo.
            try { await supabase.from('system_state').delete().eq('key', `abandono_email:${r.id}:${toque}`); } catch { /* a marca sobra: no pior caso o e-mail deste toque não repete */ }
          }
        }
      }
    }
    if (marcaDoEmailFalhou) {
      if (claimFeito) await soltarToqueRecuperacao(String(r.id), toque);
      skipped++; continue;
    }
    // WhatsApp: GIOVANNA conversacional de recuperação, UMA chamada de sendFrio (1 bolha; o Pix, quando o toque manda, vai sozinho no fim).
    // O claim já está feito. Se o envio não saiu (sendFrio calou por pausa humana, ou falhou), o claim é desfeito, o toque NÃO avança
    // e a perna do WhatsApp para pelo resto da rodada.
    if (queroWhats && claimFeito && !segurado) {
      let saiu = false;
      let lancou = false;
      try {
        // aoEnviar grava `enviado` no claim logo depois do 1º sendFrio que deu certo, antes do Pix e do histórico.
        saiu = await enviarOpenerRecuperacao(phone!, nome, toque, {
          userId: u?.id ?? null, frio: true, aoEnviar: () => marcarToqueEnviado(String(r.id), toque),
        });
      } catch (e) {
        // O sendFrio LANÇOU (transporte, 5xx, 4xx do número): talvez saiu. O claim FICA, marcado `falhou` (nunca é retomado), o toque avança só
        // com o e-mail, a falha é contada (com FALHAS_PARA_SO_EMAIL a pessoa só recebe e-mail) e a perna do WhatsApp para pela rodada.
        lancou = true;
        console.error('abandon giovanna opener falhou:', e);
        await marcarToqueFalhou(String(r.id), toque);
        await contarFalhaWhats(String(r.id));
        zapParou = true;
      }
      if (saiu) portao.travarRodada('ja_enviou_na_rodada');
      else if (!lancou) {
        // sendFrio devolveu false (calou por regra, ou falha antes do envio): nada saiu, o claim é desfeito e o toque NÃO avança.
        await soltarToqueRecuperacao(String(r.id), toque);
        zapParou = true;
        segurado = true;
      }
    }
    // WhatsApp cortado só por erro de leitura, ou segurado pelo portão: nada marcado, o toque volta na próxima rodada.
    if (soPorErroDeLeitura || segurado) { skipped++; continue; }

    const { error: erroAvanco } = await supabase.from('abandoned_checkouts').update({
      recovery_attempts: toque,
      recovery_sent_at:  new Date().toISOString(),
      updated_at:        new Date().toISOString(),
    }).eq('id', r.id);
    if (erroAvanco) {
      // O toque não avançou: o claim (`enviado`/`falhou`) e a marca do e-mail seguram a repetição, e a próxima rodada só grava o avanço.
      console.error('abandon: gravar o avanço do toque falhou:', erroAvanco);
      skipped++; continue;
    }
    // Claim `enviado` de rodada anterior: o avanço foi gravado agora, mas nada saiu agora.
    if (!jaEnviadoAntes) sent++;
  }
  console.log(`[abandon] recuperação: ${sent} toques, ${recovered} recuperados, ${skipped} throttled`);
  return { sent, recovered, skipped };
}

/** O e-mail deste toque do abandono já saiu numa rodada anterior (a que não contou o toque por erro de leitura)? */
async function emailDoToqueJaSaiu(id: string, toque: number): Promise<'sim' | 'nao' | 'erro'> {
  try {
    const { data, error } = await supabase.from('system_state').select('key').eq('key', `abandono_email:${id}:${toque}`).maybeSingle();
    if (error) return 'erro';
    return data ? 'sim' : 'nao';
  } catch { return 'erro'; }
}
/**
 * Grava a marca do e-mail deste toque. 'ok' = gravou (pode enviar). 'ja' = a chave já existe (23505): outra rodada cuida do e-mail deste toque.
 * 'erro' = qualquer outra falha (insert ou exceção): o e-mail não sai e o toque NÃO avança, fica para a próxima rodada.
 */
async function marcarEmailDoToque(id: string, toque: number): Promise<'ok' | 'ja' | 'erro'> {
  try {
    const em = new Date().toISOString();
    const { error } = await supabase.from('system_state').insert({ key: `abandono_email:${id}:${toque}`, value: { em }, updated_at: em });
    if (!error) return 'ok';
    return (error as { code?: string }).code === '23505' ? 'ja' : 'erro';
  } catch { return 'erro'; }
}

// ── Cadência de CONVERSÃO free->pago ───────────────────────────────────────
// Alvo (ponto cego da cadência CNPJ, que exclui quem TEM CNPJ): free ENGAJADO
// = tem CNPJ + gerou 3+ documentos. Eles já usam de verdade, só não pagam.
//
// STOP-ON-CONVERSION: a elegibilidade é RECONSULTADA a cada run (plano='free' +
// ainda 3+ docs). Quem vira PRO some naturalmente no próximo tick — nunca
// iteramos uma lista "congelada" (senão um nudge "vira PRO!" cairia em quem
// acabou de pagar). Contadores próprios (upgrade_nudge_*) pra não tocar no
// estado da cadência CNPJ.
//
// 3 toques: 1º imediato (na 1ª vez que entra), 2º após ~3d, 3º após ~7d do toque
// anterior. MIN_GAP_MS (23h) protege contra duplo-envio no mesmo dia.
const UPGRADE_NUDGE_MAX = 3;
const UPGRADE_GAP_DAYS = [0, 3, 4]; // espera antes do toque idx 0,1,2 (a partir do anterior)
const UPGRADE_MIN_DOCS = 3;

export async function runUpgradeNudge(): Promise<{ sent: number; skipped: number; eligiveis: number }> {
  // 1) free com CNPJ (re-query fresh — base da elegibilidade a cada run)
  const { data: companies } = await supabase.from('company').select('user_id');
  const comCnpj = new Set((companies ?? []).map((c: any) => c.user_id).filter(Boolean));
  if (comCnpj.size === 0) return { sent: 0, skipped: 0, eligiveis: 0 };

  const { data: users } = await supabase
    .from('users')
    .select('id, email, nome, plano, created_at, email_opt_out, followup_abandoned, upgrade_nudge_count, upgrade_nudge_last_sent_at, followup_email_last_sent_at, contract_reminder_last_sent_at')
    .eq('plano', 'free');
  if (!users || users.length === 0) return { sent: 0, skipped: 0, eligiveis: 0 };

  const freeComCnpj = users.filter(u => comCnpj.has(u.id));
  if (freeComCnpj.length === 0) return { sent: 0, skipped: 0, eligiveis: 0 };

  // 2) docs gerados por esses usuários (define quem é "engajado" — 3+)
  const ids = freeComCnpj.map(u => u.id);
  const { data: docs } = await supabase
    .from('documents')
    .select('user_id')
    .in('user_id', ids);
  const docCount = new Map<string, number>();
  for (const d of docs ?? []) {
    if (d.user_id) docCount.set(d.user_id, (docCount.get(d.user_id) ?? 0) + 1);
  }

  const now = new Date();
  let sent = 0, skipped = 0, eligiveis = 0;
  const daRecepcao = await idsComEmailDaRecepcaoRecente(ids);

  for (const u of freeComCnpj) {
    const nDocs = docCount.get(u.id) ?? 0;
    if (nDocs < UPGRADE_MIN_DOCS) { skipped++; continue; } // ainda não é quente
    if (!u.email) { skipped++; continue; }
    if (u.email_opt_out) { skipped++; continue; }
    if (u.followup_abandoned) { skipped++; continue; }

    eligiveis++; // conta o público REAL — teto e trava de 24h não encolhem a fila, só adiam

    if (sent >= EMAIL_TETO_POR_RODADA) { skipped++; continue; } // resto vai na próxima rodada
    if (recebeuEmailRecente(u) || pulaPorEmailDaRecepcao(u, daRecepcao)) { skipped++; continue; }         // já levou outro e-mail nosso hoje

    const count = (u.upgrade_nudge_count as number | null) ?? 0;
    if (count >= UPGRADE_NUDGE_MAX) { skipped++; continue; } // já recebeu os 3 toques

    // Gap desde o último toque (idx do PRÓXIMO toque = count atual)
    if (u.upgrade_nudge_last_sent_at) {
      const last = new Date((u.upgrade_nudge_last_sent_at as string).replace(' ', 'T') + 'Z');
      const gapDias = UPGRADE_GAP_DAYS[count] ?? 7;
      const precisaEsperarMs = Math.max(MIN_GAP_MS, gapDias * DAY_MS);
      if (now.getTime() - last.getTime() < precisaEsperarMs) { skipped++; continue; }
    }

    try {
      await sendUpgradeNudgeEmail(u.email, u.id, count + 1, (u.nome as string | null) ?? null, nDocs);
      await supabase.from('users').update({
        upgrade_nudge_count: count + 1,
        upgrade_nudge_last_sent_at: now.toISOString(),
      }).eq('id', u.id);
      sent++;
    } catch (err) {
      console.error(`Upgrade nudge falhou pra ${u.email} (toque ${count + 1}):`, err);
      skipped++;
    }
  }

  return { sent, skipped, eligiveis };
}

