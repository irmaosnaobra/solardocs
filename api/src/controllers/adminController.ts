import { Request, Response } from 'express';
import Stripe from 'stripe';
import { supabase } from '../utils/supabase';
import { runMonthlyReset } from '../services/planService';
import { fetchAdsetInsights, sumTotals, type MetaPeriod } from '../services/metaAdsService';
import { resolverPrecoAnual } from '../services/precoAnual';
import { itemDoPlano } from '../services/produtos/adicionaisStripe';

const stripe = new Stripe((process.env.STRIPE_SECRET_KEY || '').trim());

// price_id → nome do plano. Sincronizado com PLAN_MAP em paymentsController.ts —
// se mudar lá, mudar aqui.
// price_1TKPoS é o PRO antigo (R$47), mantido como alias pra clientes legados
// que ainda assinam por esse preço (ex: comercial@newenergyrssolar.com.br).
const PRICE_TO_PLAN: Record<string, string> = {
  [(process.env.STRIPE_PRICE_PRO || 'price_1TKNtbCkkgzQ4IHeCr0mYSXn').trim()]: 'pro',
  [(process.env.STRIPE_PRICE_VIP || 'price_1TUh2yCkkgzQ4IHeZqy52Zu2').trim()]: 'ilimitado',
  // VIP PROMO (downsell LP, R$49) — sem esta linha o card-pass do R$49 SUMIA do painel
  // (recebido, assinaturas, trials e byProduct). Mesmo bug do b5cf3c7, agora no admin.
  [(process.env.STRIPE_PRICE_VIP_PROMO || 'price_1TpYsLCkkgzQ4IHeSt3Oupwg').trim()]: 'ilimitado',
  'price_1TKPoSCkkgzQ4IHesK6wi3Qq': 'pro',  // PRO antigo (R$47)
};

// Peso do status pra escolher QUAL assinatura representa a pessoa quando ela tem
// mais de uma na Stripe (compra duplicada, recompra depois de cancelar). Viva
// ganha de morta: quem paga não pode aparecer como "Cancelado" só porque a
// duplicata dele foi cancelada ontem.
const PESO_STATUS_STRIPE: Record<string, number> = {
  active: 3, trialing: 3,
  past_due: 2,
};
const pesoStatusStripe = (status: string): number => PESO_STATUS_STRIPE[status] ?? 1;

// Rótulo de PRODUTO por price — os 3 produtos SolarDoc (PRO, VIP, VIP PROMO).
// Distinto de PRICE_TO_PLAN (que agrupa VIP+VIP_PROMO em 'ilimitado' pro ACESSO):
// aqui a VENDA é contada por PRODUTO vendido, como o dono pediu (3 produtos).
const PRICE_VIP_ID       = (process.env.STRIPE_PRICE_VIP || 'price_1TUh2yCkkgzQ4IHeZqy52Zu2').trim();
const PRICE_VIP_PROMO_ID = (process.env.STRIPE_PRICE_VIP_PROMO || 'price_1TpYsLCkkgzQ4IHeSt3Oupwg').trim();
function produtoLabel(priceId: string): 'PRO' | 'VIP' | 'VIP PROMO' | 'VIP ANUAL' {
  if (PRICE_ANUAL_ID && priceId === PRICE_ANUAL_ID) return 'VIP ANUAL';
  if (priceId === PRICE_VIP_PROMO_ID) return 'VIP PROMO';
  if (priceId === PRICE_VIP_ID)       return 'VIP';
  return 'PRO'; // PRO novo + PRO antigo (R$47)
}

// ── PRICE ANUAL (R$ 564/ano) ────────────────────────────────────────────────
// Ele não cabe nos mapas literais acima: o price é criado/resolvido em runtime
// (services/precoAnual.ts) porque não há acesso ao painel da Stripe por script.
// Aqui o painel só LÊ (`criar: false`) e registra nos mapas na primeira consulta
// de cada instância fria — sem isto o assinante anual sumia do painel inteiro,
// exatamente como o VIP PROMO sumia antes do fix do b5cf3c7.
let PRICE_ANUAL_ID = '';
async function registrarPrecoAnual(): Promise<void> {
  if (PRICE_ANUAL_ID) return;
  try {
    const id = await resolverPrecoAnual(stripe, { criar: false });
    if (!id) return;                       // ainda não existe — nada a registrar
    PRICE_ANUAL_ID = id;
    PRICE_TO_PLAN[id] = 'ilimitado';
    SOLARDOC_PRICE_IDS.add(id);
  } catch (err) {
    // Painel é leitura: falhar aqui mostra o anual fora da conta por um minuto,
    // não muda o acesso de ninguém. Diferente do cron, aqui engolir é seguro.
    console.error('[anual] painel não conseguiu resolver o price (segue sem ele):', err);
  }
}

// Início-de-período em America/Sao_Paulo. A API roda em UTC, então
// setHours(0,0,0,0) cai em SP 21:00 do dia anterior — bugava o "Hoje" do
// funil entre 21:00 SP e meia-noite. SP é UTC-3 fixo (Brasil aboliu DST em 2019).
function spStartOfToday(): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  return new Date(`${ymd}T00:00:00-03:00`);
}
function spStartOfYesterday(): Date {
  const dt = spStartOfToday();
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt;
}
function spStartOfMonth(): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  return new Date(`${ymd.slice(0, 7)}-01T00:00:00-03:00`);
}

type UserRow = {
  id: string;
  email: string;
  plano: string;
  documentos_usados: number;
  limite_documentos: number;
  created_at: string;
  is_admin: boolean;
  whatsapp: string | null;
  // Acesso pago por Pix: enquanto estiver no futuro, o cliente está em dia mesmo
  // sem assinatura viva na Stripe.
  plano_expira_em: string | null;
  followup_started_at: string | null;
  // Status do follow-up de EMAIL (cadência CNPJ — o canal que está ATIVO).
  followup_email_last_sent_at: string | null;
  // Contadores de follow-up (quantos toques cada cadência já deu pro usuário).
  // Alimentam o "contador ao lado de cada um" no painel admin.
  // OBS: carla_* são WhatsApp (canal PAUSADO desde mai/2026 por ban Z-API) —
  // mostram só histórico. O canal vivo é o email (followup_email_last_sent_at).
  carla_inativo_count: number | null;
  carla_sem_cnpj_count: number | null;
  contract_reminder_count: number | null;
};

// Uma mensagem trocada (formato do whatsapp_sessions.messages jsonb).
type ChatMsg = { role: 'user' | 'assistant'; content: string };

export async function getUsers(req: Request, res: Response): Promise<void> {
  try {
    const { data: users, error } = await supabase
      .from('users')
      .select('id, email, plano, documentos_usados, limite_documentos, created_at, is_admin, whatsapp, plano_expira_em, followup_started_at, followup_email_last_sent_at, carla_inativo_count, carla_sem_cnpj_count, contract_reminder_count, origem_aquisicao')
      .order('created_at', { ascending: false });

    if (error) throw error;

    const { data: companies } = await supabase
      .from('company')
      .select('user_id, nome, cnpj, whatsapp');

    const companyMap = new Map(companies?.map(c => [c.user_id, c]) ?? []);

    // Stripe status por email: detecta quem passou cartão e quem ficou FREE
    // sem chegar no checkout. Varre TODAS as assinaturas, SEM janela de data.
    // Havia um recorte de 60 dias aqui: quem assinou antes do corte não tinha
    // stripe_status nenhum e o painel o contava como FREE — 11 pagantes (R$637/mês)
    // sumiam do card "ativos", que mostrava 30 num universo de 46. Teto de páginas
    // igual ao do stripeSyncService pra que as duas varreduras se comportem igual.
    const stripeByEmail = new Map<string, { status: string; plan: string | null }>();
    try {
      await registrarPrecoAnual();
      let cursor: string | undefined;
      for (let page = 0; page < 50; page++) {
        const subs = await stripe.subscriptions.list({
          status: 'all',
          limit: 100,
          starting_after: cursor,
          expand: ['data.customer'],
        });
        for (const s of subs.data) {
          const cust = s.customer as { email?: string | null } | string;
          const email = typeof cust === 'string' ? null : (cust.email ?? null);
          if (!email) continue;
          const key = email.toLowerCase();
          // Sem a janela, a sub MAIS RECENTE de alguém pode ser um cancelamento
          // por cima de uma assinatura viva (caso real: quem comprou 2x e teve a
          // duplicata cancelada continuaria pagando, mas apareceria "Cancelado").
          // Então a VIVA sempre ganha da morta; entre duas do mesmo peso vale a
          // primeira que chegar — a Stripe lista por created desc, ou seja, a mais
          // recente. Isso também preserva o caso antigo (past_due velha de abril
          // não pode sobrescrever o trial novo de maio).
          const atual = stripeByEmail.get(key);
          if (atual && pesoStatusStripe(atual.status) >= pesoStatusStripe(s.status)) continue;
          const priceId = (itemDoPlano(s.items.data as never[]) as { price?: { id?: string } } | undefined)?.price?.id ?? '';
          stripeByEmail.set(key, {
            status: s.status,
            plan: PRICE_TO_PLAN[priceId] ?? null,
          });
        }
        if (!subs.has_more) break;
        cursor = subs.data[subs.data.length - 1]?.id;
      }
    } catch (err) {
      console.error('getUsers: stripe lookup falhou (segue sem stripe_status):', err);
    }

    // Docs com user_id — alimenta a timeline (created_at) E o contador de docs
    // gerados por usuário (base da "temperatura" de conversão no painel).
    const { data: docs } = await supabase
      .from('documents')
      .select('user_id, created_at')
      .order('created_at', { ascending: false });

    const docCountByUser = new Map<string, number>();
    for (const d of docs ?? []) {
      if (d.user_id) docCountByUser.set(d.user_id, (docCountByUser.get(d.user_id) ?? 0) + 1);
    }

    // Temperatura de conversão (só faz sentido pra FREE — alvo de upgrade):
    // 🔥 quente = 3+ docs (engajado, candidato forte) · 🟡 morno = 1-2 · ❄️ frio = 0.
    const temperatura = (plano: string, docs: number): 'quente' | 'morno' | 'frio' | null => {
      if (plano !== 'free') return null;
      if (docs >= 3) return 'quente';
      if (docs >= 1) return 'morno';
      return 'frio';
    };

    // ── Conversas de WhatsApp (whatsapp_sessions, tipo='platform'). ──────────
    // É a conversa REAL trocada com o membro (o que ele escreveu + o que o
    // agente respondeu). Casa com o user por user_id OU por telefone (sufixo de
    // 10 dígitos pra driblar 9º dígito/DDI — ver normalização LimpaPro). O
    // phone-join ~dobra a cobertura (25→43 dos 91 FREE).
    const normFone = (s: string | null | undefined): string => (s ? s.replace(/\D/g, '') : '');
    const sufixo = (s: string): string => (s.length >= 10 ? s.slice(-10) : '');
    const { data: sessions } = await supabase
      .from('whatsapp_sessions')
      .select('user_id, phone, nome, messages, updated_at, tipo')
      .eq('tipo', 'platform');

    const convByUserId = new Map<string, { messages: ChatMsg[]; updated_at: string; nome: string | null }>();
    const convBySufixo = new Map<string, { messages: ChatMsg[]; updated_at: string; nome: string | null }>();
    for (const s of sessions ?? []) {
      const msgs = Array.isArray(s.messages) ? (s.messages as ChatMsg[]) : [];
      if (!msgs.length) continue;
      const entry = { messages: msgs, updated_at: s.updated_at as string, nome: (s.nome as string) ?? null };
      if (s.user_id) convByUserId.set(s.user_id as string, entry);
      const suf = sufixo(normFone(s.phone as string));
      if (suf) convBySufixo.set(suf, entry); // última sessão por sufixo vence (mais recente vinda do select)
    }

    // Resolve a conversa de um user: prioriza match por user_id, cai pro fone.
    const conversaDoUser = (u: UserRow): { messages: ChatMsg[]; updated_at: string } | null => {
      const direct = convByUserId.get(u.id);
      if (direct) return { messages: direct.messages, updated_at: direct.updated_at };
      const suf = sufixo(normFone(u.whatsapp));
      const byFone = suf ? convBySufixo.get(suf) : undefined;
      return byFone ? { messages: byFone.messages, updated_at: byFone.updated_at } : null;
    };

    const result = (users as UserRow[] | null)?.map(u => {
      const stripe = stripeByEmail.get(u.email.toLowerCase());
      const docsGerados = docCountByUser.get(u.id) ?? 0;
      // Total de toques de follow-up que esse usuário já recebeu (soma das cadências).
      const followupWhatsapp =
        (u.carla_inativo_count ?? 0) +
        (u.carla_sem_cnpj_count ?? 0) +
        (u.contract_reminder_count ?? 0);
      // Nº de emails de follow-up enviados: o schema não guarda um contador
      // dedicado, então sinalizamos pelo timestamp do último envio (canal ativo).
      const conversa = conversaDoUser(u);
      return {
        ...u,
        empresa_nome:     companyMap.get(u.id)?.nome     ?? null,
        empresa_cnpj:     companyMap.get(u.id)?.cnpj     ?? null,
        empresa_whatsapp: companyMap.get(u.id)?.whatsapp ?? null,
        // Cliente que paga por Pix não tem assinatura viva na Stripe — a sub de
        // cartão é justamente cancelada pra não cobrar duas vezes. Sem isto o
        // painel mostrava "Cancelado" pra quem está pagando em dia, e o churn
        // contava ele como perdido. A verdade dele é plano_expira_em.
        stripe_status:    (u.plano_expira_em && new Date(u.plano_expira_em).getTime() > Date.now())
                            ? 'pix'
                            : (stripe?.status ?? null),
        stripe_plan:      stripe?.plan   ?? null,
        docs_gerados:     docsGerados,
        // followup_toques: mantido por compat (= toques WhatsApp, canal pausado).
        followup_toques:  followupWhatsapp,
        followup_whatsapp_toques: followupWhatsapp,
        // Canal ATIVO: email. Último envio da cadência CNPJ (null = nunca recebeu).
        followup_email_last_sent_at: u.followup_email_last_sent_at ?? null,
        // Conversa real trocada no WhatsApp (null quando não há histórico).
        conversa: conversa ? { mensagens: conversa.messages, atualizada_em: conversa.updated_at } : null,
        temperatura:      temperatura(u.plano, docsGerados),
      };
    });

    // Uso da Calculadora de Precificação (beta). Analytics interno — não
    // consome crédito. Agrega aberturas/cálculos/clientes únicos pro card do admin.
    const { data: calcEvents } = await supabase
      .from('feature_events')
      .select('user_id, event_type')
      .eq('feature', 'precificacao')
      .limit(50000);
    const calcRows = calcEvents ?? [];
    const calculadora = {
      aberturas: calcRows.filter(e => e.event_type === 'open').length,
      calculos:  calcRows.filter(e => e.event_type === 'calc').length,
      clientes:  new Set(calcRows.map(e => e.user_id).filter(Boolean)).size,
    };

    // Uso do Inventário (aba grátis) — mesma telemetria: abriu / adicionou item /
    // clientes únicos. Analytics interno, não consome crédito.
    const { data: invEvents } = await supabase
      .from('feature_events')
      .select('user_id, event_type')
      .eq('feature', 'inventario')
      .limit(50000);
    const invRows = invEvents ?? [];
    const inventario = {
      aberturas: invRows.filter(e => e.event_type === 'open').length,
      itens:     invRows.filter(e => e.event_type === 'add_item').length,
      clientes:  new Set(invRows.map(e => e.user_id).filter(Boolean)).size,
    };

    res.json({ users: result, documents: docs ?? [], calculadora, inventario });
  } catch (err) {
    console.error('Admin getUsers error:', err);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export async function getVisits(req: Request, res: Response): Promise<void> {
  try {
    const limit  = Math.min(Number(req.query.limit)  || 200, 500);
    const offset = Number(req.query.offset) || 0;

    const { data, error, count } = await supabase
      .from('page_visits')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;
    res.json({ visits: data, total: count });
  } catch (err) {
    console.error('getVisits error:', err);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

// Funil da operação SolarDoc B2B: VSL → Landing → Cadastro → Empresa → Stripe → Plataforma
// Counts únicos por session_id quando possível.
export async function getFunnel(req: Request, res: Response): Promise<void> {
  try {
    const period = (req.query.period as string) || 'maximo';
    const now = new Date();
    let since: Date;
    if (period === 'hoje')       { since = spStartOfToday(); }
    else if (period === 'ontem') { since = spStartOfYesterday(); }
    else if (period === '3dias') { since = new Date(now.getTime() - 3 * 86400000); }
    else if (period === '7dias') { since = new Date(now.getTime() - 7 * 86400000); }
    else if (period === '30dias'){ since = new Date(now.getTime() - 30 * 86400000); }
    else if (period === 'mes')   { since = spStartOfMonth(); }
    else                         { since = new Date(0); }

    // 1) VSL — visitas em /apresentacao
    const { data: vslRows } = await supabase
      .from('page_visits')
      .select('session_id')
      .gte('created_at', since.toISOString())
      .ilike('landing_url', '%apresentacao%')
      .limit(10000);
    const vslPageviews = vslRows?.length ?? 0;
    const vslUnique = new Set((vslRows ?? []).map(v => v.session_id).filter(Boolean)).size;

    // 2) Landing — visitas na home (excluindo /io, /gerador, /apresentacao)
    const { data: allVisits } = await supabase
      .from('page_visits')
      .select('session_id, landing_url')
      .gte('created_at', since.toISOString())
      .limit(10000);
    const landingFiltered = (allVisits ?? []).filter(v => {
      const url = (v.landing_url || '').toLowerCase();
      if (!url) return true; // sem landing_url = considera root
      if (url.includes('apresentacao')) return false;
      if (url.includes('/io')) return false;
      if (url.includes('/gerador')) return false;
      if (url.includes('/auth')) return false;
      if (url.includes('pack.solardoc')) return false; // tem aba própria
      return true;
    });
    const landingPageviews = landingFiltered.length;
    const landingUnique = new Set(landingFiltered.map(v => v.session_id).filter(Boolean)).size;

    // 3) Cadastros — users criados no período (qualquer plano)
    const { count: cadastros } = await supabase
      .from('users')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', since.toISOString());

    // 4) Stripe — subscriptions criadas no período via Stripe API.
    // Distingue quem só passou cartão (trial/canceled) de quem fechou (status=active,
    // ou seja, passou do trial de 7d e pagou a primeira fatura). Quebra por produto.
    let stripeReached = 0;
    let stripeClosed = 0;
    const byProduct: Record<string, number> = { pro: 0, ilimitado: 0 };
    try {
      await registrarPrecoAnual();
      const sinceUnix = Math.floor(since.getTime() / 1000);
      let cursor: string | undefined;
      // Pagina até 5 páginas (500 subs) — suficiente para qualquer período corrente.
      for (let page = 0; page < 5; page++) {
        const subs = await stripe.subscriptions.list({
          created: { gte: sinceUnix },
          status: 'all',
          limit: 100,
          starting_after: cursor,
        });
        for (const s of subs.data) {
          stripeReached += 1;
          if (s.status === 'active') stripeClosed += 1;
          const priceId = (itemDoPlano(s.items.data as never[]) as { price?: { id?: string } } | undefined)?.price?.id ?? '';
          const plano = PRICE_TO_PLAN[priceId];
          if (plano) byProduct[plano] = (byProduct[plano] ?? 0) + 1;
        }
        if (!subs.has_more) break;
        cursor = subs.data[subs.data.length - 1]?.id;
      }
    } catch (err) {
      console.error('getFunnel — falha ao consultar Stripe, caindo no fallback DB:', err);
      const { count: pagantes } = await supabase
        .from('users')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', since.toISOString())
        .neq('plano', 'free');
      stripeReached = pagantes ?? 0;
    }

    // 4b) WhatsApp boas-vindas — users criados no período que tiveram a mensagem
    // de boas-vindas/compra (Giovanna) DISPARADA. Forward-only: só conta a partir
    // de jun/2026, quando o registro foi ligado (cadastros antigos têm NULL).
    const { count: whatsappCount } = await supabase
      .from('users')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', since.toISOString())
      .not('whatsapp_welcome_sent_at', 'is', null);

    // 5) Empresa preenchida — users criados no período que já têm registro em company.
    // Gate entre Cadastro e Stripe: VSL → Cadastro → /empresa → Stripe → Documentos.
    // company não tem created_at, então usamos users.created_at como proxy
    // (user criado no período E tem empresa cadastrada em algum momento).
    const { data: newUsers } = await supabase
      .from('users')
      .select('id')
      .gte('created_at', since.toISOString())
      .limit(10000);
    const newUserIds = (newUsers ?? []).map(u => u.id);
    let empresaCount = 0;
    if (newUserIds.length) {
      const { data: companies } = await supabase
        .from('company')
        .select('user_id')
        .in('user_id', newUserIds);
      empresaCount = new Set((companies ?? []).map(c => c.user_id)).size;
    }

    // 6) Plataforma — users que geraram pelo menos 1 documento no período
    const { data: docsRows } = await supabase
      .from('documents')
      .select('user_id')
      .gte('created_at', since.toISOString())
      .limit(10000);
    const ativos = new Set((docsRows ?? []).map(d => d.user_id).filter(Boolean)).size;

    res.json({
      period,
      since: since.toISOString(),
      // Ordem do fluxo atual: VSL → LP → Stripe (cartão) → WhatsApp → Cadastro → Empresa → Plataforma.
      // O cartão vem ANTES da conta — só cadastra quem passou pelo checkout.
      steps: [
        { key: 'vsl',        label: 'VSL',         count: vslUnique,        sub: `${vslPageviews} pageviews` },
        { key: 'landing',    label: 'Landing',     count: landingUnique,    sub: `${landingPageviews} pageviews` },
        {
          key: 'stripe',
          label: 'Stripe',
          count: stripeReached,
          sub: 'passaram cartão',
          detail: { closed: stripeClosed, byProduct },
        },
        { key: 'whatsapp',   label: 'WhatsApp',    count: whatsappCount ?? 0, sub: 'receberam boas-vindas' },
        { key: 'cadastro',   label: 'Cadastro',    count: cadastros ?? 0,   sub: 'criaram conta' },
        { key: 'empresa',    label: 'Empresa',     count: empresaCount,     sub: 'preencheram CNPJ' },
        { key: 'plataforma', label: 'Plataforma',  count: ativos,           sub: 'geraram 1+ documento' },
      ],
    });
  } catch (err) {
    console.error('getFunnel error:', err);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export async function getAnalytics(req: Request, res: Response): Promise<void> {
  try {
    const limit = Math.min(Number(req.query.limit) || 300, 500);
    const period = (req.query.period as string) || 'maximo';

    const now = new Date();
    let since: Date;
    if (period === 'hoje')        { since = spStartOfToday(); }
    else if (period === 'ontem')  { since = spStartOfYesterday(); }
    else if (period === '3d')     { since = new Date(now.getTime() - 3 * 86400000); }
    else if (period === '7dias')  { since = new Date(now.getTime() - 7 * 86400000); }
    else if (period === 'mes')    { since = spStartOfMonth(); }
    else                          { since = new Date(0); }

    // Busca visitas recentes
    const { data: visits, error: vErr } = await supabase
      .from('page_visits')
      .select('*')
      .gte('created_at', since.toISOString())
      .order('created_at', { ascending: false })
      .limit(limit);

    if (vErr) throw vErr;

    const sessionIds = (visits ?? [])
      .map(v => v.session_id)
      .filter(Boolean) as string[];

    // Busca eventos das sessões
    let events: Array<{ session_id: string; event_type: string; event_data: Record<string, unknown>; created_at: string }> = [];
    if (sessionIds.length > 0) {
      const { data: evData } = await supabase
        .from('lp_events')
        .select('session_id, event_type, event_data, created_at')
        .in('session_id', sessionIds);
      events = evData ?? [];
    }

    // Agrupa eventos por session_id
    const eventsBySession = new Map<string, typeof events>();
    events.forEach(e => {
      const arr = eventsBySession.get(e.session_id) ?? [];
      arr.push(e);
      eventsBySession.set(e.session_id, arr);
    });

    // Helper TZ
    const TZ = 'America/Sao_Paulo';
    function isToday(dateStr: string) {
      const opts: Intl.DateTimeFormatOptions = { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' };
      const d   = new Date(dateStr).toLocaleDateString('pt-BR', opts);
      const now = new Date().toLocaleDateString('pt-BR', opts);
      return d === now;
    }

    // Monta sessões enriquecidas
    type SessionSummary = {
      session_id: string | null;
      created_at: string;
      utm_source: string | null;
      utm_medium: string | null;
      utm_campaign: string | null;
      utm_content: string | null;
      utm_term: string | null;
      referrer: string | null;
      landing_url: string | null;
      user_agent: string | null;
      ip: string | null;
      max_scroll: number;
      sections_seen: string[];
      cta_clicks: Array<{ label?: string; href?: string; plan?: string; step?: number }>;
      time_on_page: number | null;
      max_step: number;        // simulador: maior step alcançado (0 se não é simulador)
      sim_abandon: boolean;    // simulador: disparou abandono
    };

    const sessions: SessionSummary[] = (visits ?? []).map(v => {
      const sevents = v.session_id ? (eventsBySession.get(v.session_id) ?? []) : [];

      const scrollEvts = sevents.filter(e => e.event_type === 'scroll');
      const maxScroll = scrollEvts.length > 0
        ? Math.max(...scrollEvts.map(e => Number((e.event_data as { depth?: number })?.depth ?? 0)))
        : 0;

      const sectionEvts = sevents.filter(e => e.event_type === 'section');
      const sectionsSeen = sectionEvts
        .map(e => String((e.event_data as { section?: string })?.section ?? ''))
        .filter(Boolean);

      const ctaEvts = sevents.filter(e => e.event_type === 'cta_click');
      const ctaClicks = ctaEvts.map(e => e.event_data as { label?: string; href?: string; plan?: string; step?: number });

      const timeEvt = sevents.find(e => e.event_type === 'time_on_page');
      const timeOnPage = timeEvt
        ? Number((timeEvt.event_data as { seconds?: number })?.seconds ?? null)
        : null;

      // Simulador — extrai max_step e sim_abandon
      const stepEvts = sevents.filter(e => e.event_type === 'sim_step');
      const maxStep = stepEvts.length > 0
        ? Math.max(...stepEvts.map(e => Number((e.event_data as { step?: number })?.step ?? 0)))
        : 0;
      const simAbandon = sevents.some(e => e.event_type === 'sim_abandon');

      return {
        session_id:   v.session_id   ?? null,
        created_at:   v.created_at,
        utm_source:   v.utm_source   ?? null,
        utm_medium:   v.utm_medium   ?? null,
        utm_campaign: v.utm_campaign ?? null,
        utm_content:  v.utm_content  ?? null,
        utm_term:     v.utm_term     ?? null,
        referrer:     v.referrer     ?? null,
        landing_url:  v.landing_url  ?? null,
        user_agent:   v.user_agent   ?? null,
        ip:           v.ip           ?? null,
        max_scroll:   maxScroll,
        sections_seen: sectionsSeen,
        cta_clicks:   ctaClicks,
        time_on_page: isNaN(timeOnPage as number) ? null : timeOnPage,
        max_step:     maxStep,
        sim_abandon:  simAbandon,
      };
    });

    // Funil
    const totalVisits = sessions.length;
    const scroll50    = sessions.filter(s => s.max_scroll >= 50).length;
    const sawPrecos   = sessions.filter(s => s.sections_seen.includes('precos')).length;
    const ctaTotal    = sessions.filter(s => s.cta_clicks.length > 0).length;

    // Tempo médio
    const withTime = sessions.filter(s => s.time_on_page !== null && (s.time_on_page as number) > 0);
    const avgTime = withTime.length > 0
      ? Math.round(withTime.reduce((a, s) => a + (s.time_on_page as number), 0) / withTime.length)
      : null;

    // Top origens com funil
    function sourceLabel(s: SessionSummary) {
      if (s.utm_source) return s.utm_source;
      if (s.referrer) {
        try { return new URL(s.referrer).hostname.replace('www.', ''); } catch { return s.referrer; }
      }
      return 'Direto';
    }

    const sourceMap = new Map<string, SessionSummary[]>();
    sessions.forEach(s => {
      const src = sourceLabel(s);
      const arr = sourceMap.get(src) ?? [];
      arr.push(s);
      sourceMap.set(src, arr);
    });

    const sources = Array.from(sourceMap.entries())
      .map(([source, slist]) => ({
        source,
        visits:     slist.length,
        scroll_50:  slist.filter(s => s.max_scroll >= 50).length,
        saw_precos: slist.filter(s => s.sections_seen.includes('precos')).length,
        cta_clicks: slist.filter(s => s.cta_clicks.length > 0).length,
      }))
      .sort((a, b) => b.visits - a.visits)
      .slice(0, 10);

    // Top CTAs clicados
    const ctaMap = new Map<string, number>();
    sessions.forEach(s => {
      s.cta_clicks.forEach(c => {
        const label = c.label ?? 'Desconhecido';
        ctaMap.set(label, (ctaMap.get(label) ?? 0) + 1);
      });
    });
    const topCtas = Array.from(ctaMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count);

    // Hoje
    const todayVisits = sessions.filter(s => isToday(s.created_at)).length;

    // Funil de conversão da plataforma (Lead → CompleteRegistration → Purchase)
    const [usersRes, companiesRes, paidRes] = await Promise.all([
      supabase.from('users').select('id', { count: 'exact', head: true }),
      supabase.from('company').select('id', { count: 'exact', head: true }),
      supabase.from('users').select('id', { count: 'exact', head: true }).neq('plano', 'free'),
    ]);

    const conversion = {
      cadastros:    usersRes.count    ?? 0,
      empresas:     companiesRes.count ?? 0,
      assinantes:   paidRes.count     ?? 0,
    };

    res.json({
      total: totalVisits,
      today: todayVisits,
      avg_time: avgTime,
      funnel: { visits: totalVisits, scroll_50: scroll50, saw_precos: sawPrecos, cta_clicks: ctaTotal },
      conversion,
      sources,
      top_ctas: topCtas,
      sessions,
    });
  } catch (err) {
    console.error('getAnalytics error:', err);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export async function getMetaFunnel(req: Request, res: Response): Promise<void> {
  // .trim() nos dois: o log de produção mostra 5 falhas com o ID
  // 'act_545732112868250 ' — com espaço no fim, do paste no painel da Vercel. O
  // Meta responde "objeto não existe" e o painel fica vazio sem dizer por quê.
  const token     = (process.env.META_PIXEL_TOKEN   || '').trim();
  const accountId = (process.env.META_AD_ACCOUNT_ID || '').trim();

  if (!token || !accountId) {
    res.json({ available: false, reason: 'Configure META_PIXEL_TOKEN e META_AD_ACCOUNT_ID nas variáveis de ambiente.' });
    return;
  }

  const period = (req.query.period as string) || 'maximo';
  
  let metaPeriod: MetaPeriod = 'today';
  if (period === 'hoje')   metaPeriod = 'today';
  if (period === 'ontem')  metaPeriod = 'yesterday';
  if (period === '3d')     metaPeriod = 'last_3d';
  if (period === '7dias')  metaPeriod = 'last_7d';
  if (period === 'mes')    metaPeriod = 'this_month';
  if (period === 'maximo') metaPeriod = 'maximum';

  const now   = new Date();
  let since: Date;
  if (period === 'hoje')        { since = spStartOfToday(); }
  else if (period === 'ontem')  { since = spStartOfYesterday(); }
  else if (period === '3d')     { since = new Date(now.getTime() - 3 * 86400000); }
  else if (period === '7dias')  { since = new Date(now.getTime() - 7 * 86400000); }
  else if (period === 'mes')    { since = spStartOfMonth(); }
  else                          { since = new Date(0); }

  try {
    // ── 1. Meta Ads insights ──────────────────────────────
    const adsets = await fetchAdsetInsights(accountId, token, metaPeriod);
    const totals = sumTotals(adsets);

    // ── 2. Visitas LP vindas do Meta ──────────────────────
    const META_SOURCES = ['facebook', 'instagram', 'fb', 'meta', 'ig'];

    const { data: visits } = await supabase
      .from('page_visits')
      .select('*')
      .gte('created_at', since.toISOString());

    const metaVisits = (visits ?? []).filter(v =>
      META_SOURCES.includes((v.utm_source ?? '').toLowerCase())
    );

    const sessionIds = metaVisits.map(v => v.session_id).filter(Boolean) as string[];

    let events: Array<{ session_id: string; event_type: string; event_data: Record<string, unknown> }> = [];
    if (sessionIds.length > 0) {
      const { data: evData } = await supabase
        .from('lp_events')
        .select('session_id, event_type, event_data')
        .in('session_id', sessionIds);
      events = evData ?? [];
    }

    const eventsBySession = new Map<string, typeof events>();
    events.forEach(e => {
      const arr = eventsBySession.get(e.session_id) ?? [];
      arr.push(e);
      eventsBySession.set(e.session_id, arr);
    });

    // Enriquece cada visita
    const enriched = metaVisits.map(v => {
      const sevents = v.session_id ? (eventsBySession.get(v.session_id) ?? []) : [];
      const scrollEvts = sevents.filter(e => e.event_type === 'scroll');
      const maxScroll  = scrollEvts.length > 0
        ? Math.max(...scrollEvts.map(e => Number((e.event_data as { depth?: number })?.depth ?? 0)))
        : 0;
      const sections   = sevents.filter(e => e.event_type === 'section').map(e => String((e.event_data as { section?: string })?.section ?? ''));
      const ctaClicks  = sevents.filter(e => e.event_type === 'cta_click');
      const timeEvt    = sevents.find(e => e.event_type === 'time_on_page');
      const timeOnPage = timeEvt ? Number((timeEvt.event_data as { seconds?: number })?.seconds ?? 0) : null;

      return {
        utm_campaign: v.utm_campaign ?? '',
        utm_content:  v.utm_content  ?? '',
        utm_medium:   v.utm_medium   ?? '',
        max_scroll:   maxScroll,
        sections,
        cta_clicks:   ctaClicks.length,
        time_on_page: timeOnPage,
      };
    });

    // Funil geral Meta → LP
    const lpVisits    = enriched.length;
    const scroll50    = enriched.filter(e => e.max_scroll >= 50).length;
    const sawPrecos   = enriched.filter(e => e.sections.includes('precos')).length;
    const ctaTotal    = enriched.filter(e => e.cta_clicks > 0).length;

    const withTime    = enriched.filter(e => e.time_on_page !== null && (e.time_on_page as number) > 0);
    const avgTime     = withTime.length > 0
      ? Math.round(withTime.reduce((a, e) => a + (e.time_on_page as number), 0) / withTime.length)
      : null;

    // ── 3. Por conjunto de anúncio (join por utm_content ≈ adset_name) ──
    const adsetRows = adsets.map(adset => {
      // Tenta casar utm_content ou utm_campaign com o nome do adset/campanha
      const adsetNorm    = adset.adset_name.toLowerCase().trim();
      const campaignNorm = adset.campaign_name.toLowerCase().trim();

      const matching = enriched.filter(e => {
        const c = e.utm_content.toLowerCase().trim();
        const p = e.utm_campaign.toLowerCase().trim();
        return c === adsetNorm || p === campaignNorm ||
               c.includes(adsetNorm) || adsetNorm.includes(c) ||
               p.includes(campaignNorm) || campaignNorm.includes(p);
      });

      return {
        adset_id:      adset.adset_id,
        adset_name:    adset.adset_name,
        campaign_id:   adset.campaign_id,
        campaign_name: adset.campaign_name,
        impressions:   adset.impressions,
        reach:         adset.reach,
        clicks:        adset.clicks,
        spend:         adset.spend,
        ctr:           adset.ctr,
        cpc:           adset.cpc,
        lp_visits:     matching.length,
        scroll_50:     matching.filter(e => e.max_scroll >= 50).length,
        saw_precos:    matching.filter(e => e.sections.includes('precos')).length,
        cta_clicks:    matching.filter(e => e.cta_clicks > 0).length,
        avg_time:      matching.filter(e => (e.time_on_page ?? 0) > 0).length > 0
          ? Math.round(matching.filter(e => (e.time_on_page ?? 0) > 0).reduce((a, e) => a + (e.time_on_page as number), 0) / matching.filter(e => (e.time_on_page ?? 0) > 0).length)
          : null,
      };
    });

    res.json({
      available: true,
      period,
      meta_totals: totals,
      lp_funnel: {
        meta_clicks: totals.clicks,
        lp_visits:   lpVisits,
        scroll_50:   scroll50,
        saw_precos:  sawPrecos,
        cta_clicks:  ctaTotal,
      },
      avg_time: avgTime,
      adsets: adsetRows,
    });
  } catch (err) {
    console.error('getMetaFunnel error:', err);
    res.status(500).json({ error: String(err) });
  }
}

// plano → priceId (pra buscar o unit_amount REAL no Stripe). Espelha PLAN_MAP
// do paymentsController. NÃO usar o valorMap do webhook (aquilo é valor de
// evento Meta CAPI, não o preço da assinatura).
const PLAN_TO_PRICE: Record<string, string> = {
  pro:       (process.env.STRIPE_PRICE_PRO || 'price_1TKNtbCkkgzQ4IHeCr0mYSXn').trim(),
  ilimitado: (process.env.STRIPE_PRICE_VIP || 'price_1TUh2yCkkgzQ4IHeZqy52Zu2').trim(),
};

// Busca o valor mensal REAL (em reais) de um plano via Stripe unit_amount,
// cacheando por priceId pra não bater na API a cada usuário.
const _mrrCache = new Map<string, number>();
async function mrrForPlano(plano: string): Promise<number> {
  const priceId = PLAN_TO_PRICE[plano];
  if (!priceId) return 0;
  if (_mrrCache.has(priceId)) return _mrrCache.get(priceId)!;
  try {
    const price = await stripe.prices.retrieve(priceId);
    const reais = (price.unit_amount ?? 0) / 100;
    _mrrCache.set(priceId, reais);
    return reais;
  } catch (err) {
    console.error('mrrForPlano falhou pra', plano, err);
    return 0;
  }
}

// ════════════════════════════════════════════════════════════════════════
// RECEBIMENTO (Stripe) — acumulado recebido + previsão mês atual / próximo.
// Fonte de verdade: faturas PAGAS do Stripe (recebido) e estado das assinaturas
// (previsão). NUNCA conta plano×preço do banco — os 12 em trial pagaram R$0 e os
// churned podem ter pago 1× e parado; só a fatura PAGA conta como recebido.
//
// Conta Stripe COMPARTILHADA (Pack Solar, etc): tudo é filtrado pelos price IDs
// do SolarDoc (PRO/VIP + PRO antigo R$47 de clientes legados). Mesmo isolamento
// do webhook (paymentsController). Valores em BRUTO (sem deduzir taxa Stripe).
// ════════════════════════════════════════════════════════════════════════

// Set de price IDs que SÃO SolarDoc (mesma fonte do PRICE_TO_PLAN, sem o mapa).
const SOLARDOC_PRICE_IDS = new Set(Object.keys(PRICE_TO_PLAN));

type ProximaCobranca = {
  data: string;          // ISO — quando cai a cobrança (fim do trial ou renovação)
  valor: number;         // R$ que cai nesse dia (bruto)
  produto: string;       // PRO | VIP | VIP PROMO
  cliente: string | null;// nome ou email do assinante
  tipo: 'primeira' | 'renovacao' | 'atrasada';
};

type BillingPayload = {
  // ── VENDAS (cartão passou = venda, como o dono quer) — bate 1:1 com a Stripe ──
  vendas: number;               // TODO card-pass vivo (trialing + active + past_due)
  vendas_por_produto: { PRO: number; VIP: number; 'VIP PROMO': number; 'VIP ANUAL': number };
  // Pix AUTOMÁTICO vivo (asaas_pix_assinaturas, mesmo critério do lembrete de Pix): PESSOAS, não contratos.
  // `vendas` só enxerga a Stripe, então quem paga por Pix fica de fora dela. `total_pagando` = cartão +
  // Pix automático sem repetir quem está nos dois. null = a leitura do Pix falhou (o painel esconde).
  pix_automatico_vivos: number | null;
  total_pagando: number | null;
  // Quem fechou a venda, 30 dias (ledger `sales`). `no_meta` = quantas foram
  // contadas como Purchase no pixel — as de follow-up e recompra ficam de fora.
  vendas_por_origem: {
    anuncio: number; followup: number; direto: number;
    sem_classificacao: number; no_meta: number;
  };
  past_due: number;             // assinantes em dunning (cartão recusado na renovação)
  proximas_cobrancas: ProximaCobranca[]; // "o que cai por dia" — ordenado por data
  checkouts_abandonados: number; // começou e não passou cartão (em recuperação)
  checkouts_recuperados: number; // abandonou e depois comprou (recuperados)
  // ── CAIXA (dinheiro que de fato entrou) ──
  recebido_total: number;       // acumulado recebido (bruto, all-time)
  recebido_mes: number;         // recebido dentro do mês corrente (SP)
  previsao_mes: number;         // recebido_mes + o que ainda fatura até o fim do mês
  previsao_proximo_mes: number; // MRR firme das assinaturas ATIVAS (sem trial)
  mrr_ativo: number;            // = previsao_proximo_mes (alias explícito)
  trial_upside: number;         // MRR potencial dos trials (SE converterem) — não somado
  assinaturas_ativas: number;
  trials: number;
  // ── BASE (PESSOAS, não assinaturas) ──────────────────────────────────────
  // assinaturas_ativas conta linha da Stripe; quem comprou 2x aparece 2x nela.
  // Os campos abaixo contam GENTE (dedup por email), que é o que o painel mostra
  // como "assinantes ativos". Varredura completa, sem janela de data.
  assinantes_ativos: number;          // pessoas com sub active ou trialing
  assinantes_atraso: number;          // pessoas SÓ em past_due (dunning, ainda com acesso)
  assinantes_pix: number;             // pagam por Pix (sem sub de cartão) — plano_expira_em no futuro
  assinantes_cancelados_30d: number;  // cancelaram nos últimos 30d e não voltaram
  moeda: 'BRL';
  atualizado_em: string;
};

/**
 * Pix automático VIVO: mesmo critério do lembrete (pixVipReminderService): asaas_pix_assinaturas com modo
 * 'automatico' e status 'ativo' ou 'inadimplente'. Conta PESSOAS: contratos ligados pelo mesmo user_id ou pelo
 * mesmo e-mail contam uma vez (o contrato do quiz nasce sem conta, só com e-mail). `soPix` = quantas delas NÃO têm cartão vivo na Stripe (casa por user_id ou e-mail), para o total não
 * contar duas vezes quem tem os dois. null se a leitura falhar: o painel esconde em vez de mostrar zero.
 */
export async function contarPixAutomatico(
  cartaoUserIds: Set<string>, cartaoEmails: Set<string>,
): Promise<{ vivos: number; soPix: number } | null> {
  const contratos: Array<{ user_id: string | null; email: string }> = [];
  const PAGINA = 1000;
  try {
    for (let de = 0; ; de += PAGINA) {
      const { data, error } = await supabase
        .from('asaas_pix_assinaturas')
        .select('user_id, email')
        .eq('modo', 'automatico')
        .in('status', ['ativo', 'inadimplente'])
        .range(de, de + PAGINA - 1);
      if (error) return null;
      for (const c of (data ?? []) as Array<{ user_id: string | null; email: string | null }>) {
        const email = String(c.email ?? '').trim().toLowerCase();
        if (c.user_id || email) contratos.push({ user_id: c.user_id, email });
      }
      if ((data?.length ?? 0) < PAGINA) break;
    }
  } catch { return null; }

  // Uma pessoa = contratos ligados pelo user_id OU pelo e-mail (o mesmo e-mail em dois contratos, ou o mesmo
  // user_id, vira um grupo só). União simples sobre as chaves.
  const pai = new Map<string, string>();
  const raiz = (k: string): string => {
    let r = k;
    while ((pai.get(r) ?? r) !== r) r = pai.get(r)!;
    pai.set(k, r);
    return r;
  };
  const juntar = (a: string, b: string): void => { pai.set(raiz(a), raiz(b)); };
  for (const c of contratos) {
    const ks = [c.user_id ? `u:${c.user_id}` : '', c.email ? `e:${c.email}` : ''].filter(Boolean);
    for (const k of ks) if (!pai.has(k)) pai.set(k, k);
    if (ks.length === 2) juntar(ks[0], ks[1]);
  }
  const grupos = new Map<string, boolean>(); // raiz -> alguém do grupo também tem cartão?
  for (const c of contratos) {
    const r = raiz(c.user_id ? `u:${c.user_id}` : `e:${c.email}`);
    const temCartao = (!!c.user_id && cartaoUserIds.has(c.user_id)) || (!!c.email && cartaoEmails.has(c.email));
    grupos.set(r, (grupos.get(r) ?? false) || temCartao);
  }
  let soPix = 0;
  for (const temCartao of grupos.values()) if (!temCartao) soPix++;
  return { vivos: grupos.size, soPix };

}

// O que o aviso curto de venda também precisa do mesmo varrimento da Stripe (09/12/2026): o que entrou HOJE no cartão
// (novas = fatura de criação, renovações = fatura de ciclo) e quem tem cartão vivo (para não contar de novo quem também
// tem Pix). Fica FORA do payload de propósito: a resposta de GET /admin/billing não muda.
export type BillingCompleto = {
  payload: BillingPayload;
  hojeCartao: { novas: number; renovacoes: number; valor: number };
  cartaoUserIds: Set<string>;
  cartaoEmails: Set<string>;
};

let _billingCache: { at: number; data: BillingCompleto } | null = null;
// Cálculo em andamento: chamadas simultâneas (painel + aviso de venda) reaproveitam a MESMA varredura da Stripe em vez de
// cada uma disparar a sua. Limpa ao terminar, com sucesso ou erro (um erro não fica preso para a próxima chamada).
// `inicio` = o instante em que a varredura começou: a chamada forçada precisa saber se ela é anterior à venda que acabou de entrar.
let _billingEmVoo: { promessa: Promise<BillingCompleto>; inicio: number } | null = null;
// Varredura forçada que está esperando a anterior terminar para começar: forçadas que chegam nesse intervalo dividem esta.
let _billingForcadaPendente: Promise<BillingCompleto> | null = null;
const BILLING_TTL_MS = 60_000;

// Fim do mês corrente em SP (1º dia do mês seguinte 00:00 SP, como instante).
function spStartOfNextMonth(): Date {
  const inicio = spStartOfMonth();
  const d = new Date(inicio);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
}

export async function getBilling(req: Request, res: Response): Promise<void> {
  try {
    res.json((await obterBilling()).payload);
  } catch (err) {
    console.error('getBilling error:', err);
    res.status(500).json({ error: 'Erro ao calcular recebimento' });
  }
}

function iniciarVarredura(): Promise<BillingCompleto> {
  const calculo = (async () => {
    const data = await calcularBilling();
    _billingCache = { at: Date.now(), data };
    return data;
  })();
  const registro = { promessa: calculo, inicio: Date.now() };
  _billingEmVoo = registro;
  const limpar = () => { if (_billingEmVoo === registro) _billingEmVoo = null; };
  calculo.then(limpar, limpar);
  return calculo;
}

/**
 * O cálculo do /admin/billing com o mesmo cache de 60 s; também é lido pelo resumo do aviso de venda.
 * Sem `forcar`: cache de 60 s, e chamadas simultâneas dividem a varredura em andamento.
 * Com `forcar` (o aviso precisa enxergar a venda que acabou de entrar): ignora o cache e só aceita uma varredura que tenha
 * começado NÃO antes da chamada. Se a que está em voo começou antes, espera ela terminar (erro dela não importa) e abre uma
 * nova, que também fica compartilhada: forçadas simultâneas dividem uma só, e nunca há duas varreduras da Stripe ao mesmo tempo.
 */
export async function obterBilling(opcoes: { forcar?: boolean } = {}): Promise<BillingCompleto> {
  const chamadaEm = Date.now();
  if (!opcoes.forcar) {
    if (_billingCache && chamadaEm - _billingCache.at < BILLING_TTL_MS) return _billingCache.data;
    return _billingEmVoo ? _billingEmVoo.promessa : iniciarVarredura();
  }
  if (_billingForcadaPendente) return _billingForcadaPendente;
  if (!_billingEmVoo) return iniciarVarredura();
  if (_billingEmVoo.inicio >= chamadaEm) return _billingEmVoo.promessa;   // começou junto com esta chamada (ou depois): serve
  const anterior = _billingEmVoo.promessa;
  const pendente = (async () => {
    try { await anterior; } catch { /* o erro da varredura antiga não é desta chamada */ }
    _billingForcadaPendente = null;
    return iniciarVarredura();
  })();
  _billingForcadaPendente = pendente;
  return pendente;
}

async function calcularBilling(): Promise<BillingCompleto> {
    // Registra o price anual ANTES de qualquer varredura: SOLARDOC_PRICE_IDS é
    // o filtro que decide se uma fatura é nossa. Sem isto, R$ 564 de assinatura
    // anual não entrariam em "recebido" — a fatura pareceria de outro produto.
    await registrarPrecoAnual();

    const inicioMes = spStartOfMonth();
    const fimMes = spStartOfNextMonth();
    const inicioMesUnix = Math.floor(inicioMes.getTime() / 1000);
    const fimMesUnix = Math.floor(fimMes.getTime() / 1000);

    // Uma invoice "é SolarDoc" se qualquer linha aponta pra um price do SolarDoc.
    // Retorna o valor SolarDoc dessa fatura (em centavos) — só as linhas nossas,
    // pra não contar Pack Solar de uma fatura mista (raro, mas seguro).
    // Tipagem estrutural leve: o shape de Invoice muda entre versões do SDK, então
    // lemos só os campos que importam (mesmo padrão pragmático do webhook).
    // ATENÇÃO: no SDK 22 / API 2025 o price da linha NÃO é mais `line.price.id`,
    // e sim `line.pricing.price_details.price` (string ID por padrão, sem expand).
    // Lemos os dois (pricing novo + price legado) pra ser robusto entre versões —
    // se errar o caminho, o filtro casa 0 linhas e zera o recebido em SILÊNCIO.
    type LineLite = {
      amount?: number | null;
      pricing?: { price_details?: { price?: string | { id?: string } } } | null;
      price?: { id?: string } | null;
    };
    type InvoiceLite = {
      created: number;
      billing_reason?: string | null;
      status_transitions?: { paid_at?: number | null };
      lines?: { data?: LineLite[] };
    };
    const linePriceId = (line: LineLite): string => {
      const p = line.pricing?.price_details?.price;
      if (typeof p === 'string') return p;
      if (p && typeof p === 'object') return p.id ?? '';
      return line.price?.id ?? ''; // fallback API antiga
    };
    const solardocAmountCents = (inv: InvoiceLite): number => {
      let cents = 0;
      for (const line of inv.lines?.data ?? []) {
        if (SOLARDOC_PRICE_IDS.has(linePriceId(line))) cents += line.amount ?? 0;
      }
      return cents;
    };

    // ── 1) RECEBIDO: faturas pagas (all-time), paginadas. ──────────────────
    let recebidoTotalCents = 0;
    let recebidoMesCents = 0;
    // Hoje (dia de Brasília): criação de assinatura = nova; ciclo = renovação. Qualquer fatura paga hoje entra no valor.
    const inicioHojeUnix = Math.floor(spStartOfToday().getTime() / 1000);
    let hojeCents = 0;
    let hojeNovas = 0;
    let hojeRenovacoes = 0;
    let cursor: string | undefined;
    for (let page = 0; page < 40; page++) { // teto defensivo (40×100 = 4000 faturas)
      const invoices = await stripe.invoices.list({
        status: 'paid',
        limit: 100,
        starting_after: cursor,
      });
      for (const inv of invoices.data as unknown as InvoiceLite[]) {
        const cents = solardocAmountCents(inv);
        if (cents <= 0) continue; // fatura de outro produto (Pack Solar) → ignora
        recebidoTotalCents += cents;
        const paidAt = inv.status_transitions?.paid_at ?? inv.created;
        if (paidAt >= inicioMesUnix && paidAt < fimMesUnix) recebidoMesCents += cents;
        if (paidAt >= inicioHojeUnix) {
          hojeCents += cents;
          if (inv.billing_reason === 'subscription_create') hojeNovas++;
          else if (inv.billing_reason === 'subscription_cycle') hojeRenovacoes++;
        }
      }
      if (!invoices.has_more) break;
      cursor = invoices.data[invoices.data.length - 1]?.id;
    }

    // ── 2) VENDAS + PREVISÃO: percorre as assinaturas vivas. ───────────────
    // VENDA = cartão passou = sub SolarDoc viva (trialing + active + past_due).
    // É a definição que o dono quer e que BATE 1:1 com a Stripe (é a Stripe).
    // Trial NÃO é receita (R$0 agora), mas É venda — por isso conta em `vendas`
    // e a 1ª cobrança futura entra em `proximas_cobrancas` ("o que cai por dia").
    const toReais = (c: number) => Math.round(c) / 100;
    let mrrAtivoCents = 0;
    let trialUpsideCents = 0;
    let aFaturarAteFimMesCents = 0; // renovações/1ª cobrança que caem dentro do mês
    let nAtivas = 0;
    let nTrials = 0;
    let nPastDue = 0;
    let nVendas = 0;
    const vendasPorProduto: BillingPayload['vendas_por_produto'] = { PRO: 0, VIP: 0, 'VIP PROMO': 0, 'VIP ANUAL': 0 };
    const proximas: ProximaCobranca[] = [];
    // Dedup de VENDA por cliente: a mesma pessoa pode ter várias subs na Stripe
    // (ex.: tentou o checkout 3x). Conta 1 venda por cliente (email) — número REAL.
    // proximas_cobrancas NÃO é deduplicado de propósito: se há 3 subs, 3 cobranças
    // vão cair de verdade (sinal pra cancelar as duplicadas na Stripe).
    const seenVendaCliente = new Set<string>();
    // Quem tem cartão vivo, por user_id (metadata da sub, gravada no checkout) e por e-mail: serve para
    // não contar de novo, no total, quem também tem contrato de Pix automático.
    const cartaoUserIds = new Set<string>();
    const cartaoEmails  = new Set<string>();
    // Base em PESSOAS (mesma chave de dedup das vendas): é o número que o painel
    // mostra como "assinantes ativos". Sem isso o card contaria as duplicatas.
    const pessoasAtivas    = new Set<string>();
    const pessoasAtraso    = new Set<string>();
    const pessoasCancel30d = new Set<string>();
    const trintaDiasUnix   = Math.floor(Date.now() / 1000) - 30 * 86400;
    let subCursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const subs = await stripe.subscriptions.list({
        status: 'all',
        limit: 100,
        starting_after: subCursor,
        expand: ['data.items.data.price', 'data.customer'],
      });
      const nowUnix = Math.floor(Date.now() / 1000);
      for (const s of subs.data) {
        const item = itemDoPlano(s.items.data as never[]) as (typeof s.items.data)[number] | undefined;
        const priceId = item?.price?.id ?? '';
        if (!SOLARDOC_PRICE_IDS.has(priceId)) continue; // não é SolarDoc
        const valorCents = item?.price?.unit_amount ?? 0;
        // MRR é dinheiro POR MÊS: uma assinatura anual de R$ 564 vale R$ 47 de
        // MRR, não R$ 564 — somar o cheio inflaria o "firme do mês que vem" em
        // 12×. Já o que ENTRA no caixa (próximas cobranças, a faturar até o fim
        // do mês) continua sendo o valor cheio: naquele dia caem os R$ 564.
        const anual = (item?.price?.recurring?.interval ?? 'month') === 'year';
        const mrrCents = anual ? Math.round(valorCents / 12) : valorCents;
        const produto = produtoLabel(priceId);
        const cust = s.customer as { email?: string | null; name?: string | null; deleted?: boolean } | string;
        const cliente = typeof cust === 'string' ? null : (cust.name || cust.email || null);
        const custEmail = typeof cust === 'string' ? null : (cust.email || null);
        // No SDK 22 / API 2025 o current_period_end migrou pro item da assinatura.
        // Fallback no campo legado da sub pra robustez entre versões.
        const periodEnd =
          (item as { current_period_end?: number } | undefined)?.current_period_end ??
          (s as unknown as { current_period_end?: number }).current_period_end ?? 0;

        // Card-pass vivo = VENDA (as 3 fases que preservam o cartão capturado).
        // Deduplicado por cliente (email) → a mesma pessoa com N subs conta 1 venda.
        if (s.status === 'active' || s.status === 'trialing' || s.status === 'past_due') {
          const metaUser = (s.metadata as Record<string, string> | null | undefined)?.userId;
          if (metaUser) cartaoUserIds.add(String(metaUser));
          if (custEmail) cartaoEmails.add(custEmail.trim().toLowerCase());
          const dedupKey = (custEmail || cliente || s.id).toLowerCase();
          if (!seenVendaCliente.has(dedupKey)) {
            seenVendaCliente.add(dedupKey);
            nVendas++;
            vendasPorProduto[produto]++;
          }
        }

        // Base em pessoas — a mesma chave do dedup de venda, pra não inventar
        // um segundo critério de "quem é essa pessoa".
        const pessoaKey = (custEmail || cliente || s.id).toLowerCase();
        if (s.status === 'active' || s.status === 'trialing') pessoasAtivas.add(pessoaKey);
        else if (s.status === 'past_due') pessoasAtraso.add(pessoaKey);
        else if (s.status === 'canceled' && (s.canceled_at ?? 0) >= trintaDiasUnix) pessoasCancel30d.add(pessoaKey);

        if (s.status === 'active') {
          mrrAtivoCents += mrrCents;
          nAtivas++;
          if (periodEnd >= nowUnix && periodEnd < fimMesUnix) aFaturarAteFimMesCents += valorCents;
          if (periodEnd) proximas.push({ data: new Date(periodEnd * 1000).toISOString(), valor: toReais(valorCents), produto, cliente, tipo: 'renovacao' });
        } else if (s.status === 'trialing') {
          trialUpsideCents += mrrCents;
          nTrials++;
          const trialEnd = s.trial_end ?? 0;
          if (trialEnd >= nowUnix && trialEnd < fimMesUnix) aFaturarAteFimMesCents += valorCents;
          if (trialEnd) proximas.push({ data: new Date(trialEnd * 1000).toISOString(), valor: toReais(valorCents), produto, cliente, tipo: 'primeira' });
        } else if (s.status === 'past_due') {
          nPastDue++;
          proximas.push({ data: new Date((periodEnd || nowUnix) * 1000).toISOString(), valor: toReais(valorCents), produto, cliente, tipo: 'atrasada' });
        }
      }
      if (!subs.has_more) break;
      subCursor = subs.data[subs.data.length - 1]?.id;
    }

    // "O que cai por dia" ordenado por data (as atrasadas — no passado — vêm primeiro).
    proximas.sort((a, b) => a.data.localeCompare(b.data));

    // Assinante que paga por Pix não tem sub viva na Stripe (a de cartão é
    // cancelada de propósito, pra não cobrar duas vezes) — a verdade dele é
    // plano_expira_em no futuro. Sem isso ele não aparece em contagem nenhuma.
    let assinantesPix = 0;
    try {
      const { count } = await supabase
        .from('users')
        .select('id', { count: 'exact', head: true })
        .gt('plano_expira_em', new Date().toISOString());
      assinantesPix = count ?? 0;
    } catch { /* best-effort: Pix zerado não pode derrubar o painel inteiro */ }

    const pix = await contarPixAutomatico(cartaoUserIds, cartaoEmails);

    // Quem está em dunning já foi contado se tiver OUTRA sub viva (caso real:
    // duplicata em atraso ao lado da assinatura boa). Aqui só quem está SÓ em atraso.
    const soEmAtraso   = [...pessoasAtraso].filter(e => !pessoasAtivas.has(e)).length;
    const soCancelados = [...pessoasCancel30d].filter(e => !pessoasAtivas.has(e) && !pessoasAtraso.has(e)).length;

    // Recuperação de venda: quem começou e não passou cartão (em recuperação) e
    // quem abandonou e depois comprou (recuperados). Fonte: abandoned_checkouts.
    let checkoutsAbandonados = 0, checkoutsRecuperados = 0;
    try {
      const { data: abRows } = await supabase.from('abandoned_checkouts').select('status').limit(5000);
      for (const r of abRows ?? []) {
        if (r.status === 'abandoned') checkoutsAbandonados++;
        else if (r.status === 'recovered') checkoutsRecuperados++;
      }
    } catch { /* tabela pode não existir em ambiente antigo — ignora */ }

    // DE ONDE CHEGARAM as vendas dos últimos 30 dias (14/08/2026). Separa anúncio,
    // follow-up e direto. Desde 29/10/2026 toda venda vai ao Meta (menos teste e
    // cobrança repetida em 24 h). `no_meta` = quantas dessas o pixel de fato
    // recebeu — a régua pra conferir o gerenciador.
    const vendasPorOrigem: BillingPayload['vendas_por_origem'] = {
      anuncio: 0, followup: 0, direto: 0, sem_classificacao: 0, no_meta: 0,
    };
    try {
      const desde30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const { data: origRows } = await supabase
        .from('sales')
        .select('origem, meta_skip_motivo, meta_response_ok')
        .gte('card_passed_at', desde30)
        .not('card_passed_at', 'is', null);
      for (const r of origRows ?? []) {
        if (r.meta_skip_motivo === 'upsell') continue; // troca para o anual de quem já era cliente: não é venda nova
        const o = String(r.origem ?? '');
        if (o === 'anuncio' || o === 'followup' || o === 'direto') vendasPorOrigem[o]++;
        else vendasPorOrigem.sem_classificacao++;   // venda anterior à migração
        // "Foi pro pixel" pede as DUAS coisas: não ter sido pulada E ter sido
        // aceita. Só olhar o motivo contaria também a que falhou na entrega —
        // e este numero é a régua contra o gerenciador, não pode inflar.
        if (!r.meta_skip_motivo && r.meta_response_ok) vendasPorOrigem.no_meta++;
      }
    } catch { /* best-effort: origem zerada não pode derrubar o painel */ }

    const payload: BillingPayload = {
      vendas:               nVendas,
      vendas_por_produto:   vendasPorProduto,
      vendas_por_origem:    vendasPorOrigem,
      pix_automatico_vivos: pix ? pix.vivos : null,
      total_pagando:        pix ? nVendas + pix.soPix : null,
      past_due:             nPastDue,
      proximas_cobrancas:   proximas,
      checkouts_abandonados: checkoutsAbandonados,
      checkouts_recuperados: checkoutsRecuperados,
      recebido_total:       toReais(recebidoTotalCents),
      recebido_mes:         toReais(recebidoMesCents),
      previsao_mes:         toReais(recebidoMesCents + aFaturarAteFimMesCents),
      previsao_proximo_mes: toReais(mrrAtivoCents),
      mrr_ativo:            toReais(mrrAtivoCents),
      trial_upside:         toReais(trialUpsideCents),
      assinaturas_ativas:   nAtivas,
      trials:               nTrials,
      assinantes_ativos:         pessoasAtivas.size,
      assinantes_atraso:         soEmAtraso,
      assinantes_pix:            assinantesPix,
      assinantes_cancelados_30d: soCancelados,
      moeda:                'BRL',
      atualizado_em:        new Date().toISOString(),
    };

    return {
      payload,
      hojeCartao: { novas: hojeNovas, renovacoes: hojeRenovacoes, valor: toReais(hojeCents) },
      cartaoUserIds,
      cartaoEmails,
    };
}

// Receita atribuída por campanha (forward-only). Agrupa usuários PAGANTES
// (plano != free) com atribuição capturada na janela, por utm_campaign EXATO
// (normalizado). NÃO usa o join fuzzy do meta-funnel — aqui é dinheiro, match
// frouxo dobraria receita. O ROAS é calculado no front cruzando com o gasto Meta.
export async function getRevenue(req: Request, res: Response): Promise<void> {
  try {
    const period = (req.query.period as string) || 'maximo';
    const now = new Date();
    let since: Date;
    if (period === 'hoje')        { since = spStartOfToday(); }
    else if (period === 'ontem')  { since = spStartOfYesterday(); }
    else if (period === '3d')     { since = new Date(now.getTime() - 3 * 86400000); }
    else if (period === '7dias')  { since = new Date(now.getTime() - 7 * 86400000); }
    else if (period === 'mes')    { since = spStartOfMonth(); }
    else                          { since = new Date(0); }

    // Pagantes atribuídos na janela. attribution_captured_at é a data do vínculo
    // (não o created_at) — é quando a venda foi atribuída a uma campanha.
    // Exclui suspended: ao cancelar, o plano fica 'pro' mas billing_status vira
    // 'suspended' — sem este filtro, assinatura morta inflaria a receita pra sempre.
    const { data: users, error } = await supabase
      .from('users')
      .select('plano, billing_status, utm_source, utm_campaign, attribution_captured_at')
      .neq('plano', 'free')
      .neq('billing_status', 'suspended')
      .not('attribution_captured_at', 'is', null)
      .gte('attribution_captured_at', since.toISOString());

    if (error) throw error;
    const rows = users ?? [];

    // Resolve o MRR real de cada plano presente (1 fetch por plano, cacheado).
    const planos = Array.from(new Set(rows.map(r => r.plano)));
    const mrrByPlano = new Map<string, number>();
    for (const p of planos) mrrByPlano.set(p, await mrrForPlano(p));

    // Nome legível das campanhas (utm_campaign = ID da campanha Meta). Busca em
    // mm_campanhas pra exibir "Solardoc.App - Lp" em vez do ID cru — mesmo que a
    // campanha não esteja no gasto Meta da janela atual.
    const campIds = Array.from(new Set(rows.map(r => (r.utm_campaign || '').trim()).filter(Boolean)));
    const nameById = new Map<string, string>();
    if (campIds.length) {
      const { data: camps } = await supabase.from('mm_campanhas').select('id, nome').in('id', campIds);
      for (const c of camps ?? []) if (c.nome) nameById.set(String(c.id), c.nome);
    }

    const norm = (s: string | null | undefined) => (s || '').trim().toLowerCase();

    // campaign = ID da campanha Meta (chave do join com o gasto no front).
    // campaign_name = rótulo legível (mm_campanhas), cai no ID se desconhecido.
    const campMap = new Map<string, { campaign: string; campaign_name: string; users: number; mrr: number; plans: Record<string, number> }>();
    const srcMap  = new Map<string, { source: string; users: number; mrr: number }>();
    let totalMrr = 0;

    for (const r of rows) {
      const mrr = mrrByPlano.get(r.plano) ?? 0;
      totalMrr += mrr;

      // Campanha — agrupa pelo ID (utm_campaign), exibe o nome quando conhecido.
      const campKey   = norm(r.utm_campaign);
      const campId    = (r.utm_campaign || '').trim();
      const campName  = nameById.get(campId) || campId;
      const c = campMap.get(campKey) ?? { campaign: campId, campaign_name: campName, users: 0, mrr: 0, plans: {} as Record<string, number> };
      c.users++; c.mrr += mrr; c.plans[r.plano] = (c.plans[r.plano] ?? 0) + 1;
      campMap.set(campKey, c);

      // Origem (utm_source).
      const srcKey   = norm(r.utm_source);
      const srcLabel = (r.utm_source || '').trim();
      const s = srcMap.get(srcKey) ?? { source: srcLabel, users: 0, mrr: 0 };
      s.users++; s.mrr += mrr;
      srcMap.set(srcKey, s);
    }

    res.json({
      period,
      mrr_source: 'stripe_unit_amount',
      total_mrr: totalMrr,
      total_users: rows.length,
      by_campaign: Array.from(campMap.values()).sort((a, b) => b.mrr - a.mrr),
      by_source:   Array.from(srcMap.values()).sort((a, b) => b.mrr - a.mrr),
    });
  } catch (err) {
    console.error('getRevenue error:', err);
    res.status(500).json({ error: String(err) });
  }
}

export async function triggerMonthlyReset(req: Request, res: Response): Promise<void> {
  try {
    await runMonthlyReset();
    res.json({ ok: true, message: 'Reset mensal executado com sucesso' });
  } catch (err) {
    console.error('triggerMonthlyReset error:', err);
    res.status(500).json({ error: 'Erro ao executar reset' });
  }
}
