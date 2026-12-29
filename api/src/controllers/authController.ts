import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import Stripe from 'stripe';
import { supabase } from '../utils/supabase';
import { BancoIndisponivel, falhaDoBanco, lerDoBanco, responder503 } from '../utils/dbTransitorio';
import { signToken } from '../utils/jwt';
import { waitUntil } from '../utils/waitUntil';
import { sendMetaEvent } from '../utils/metaPixel';
import { separarNome } from '../utils/metaCapi';
import { sendPasswordResetEmail } from '../utils/mailer';
import { sendWelcomeWhatsApp, sendPurchaseWhatsApp } from '../services/agents/whatsapp/whatsappAgentService';
import { sendWelcomeEmail, sendPurchaseEmail } from '../utils/mailer';
import { linkVivoDeSenha, enviarLinkDeSenha, contaPaga, semSegredo } from '../services/solardoc/linkDeSenha';
import { logger } from '../utils/logger';
import { FREE_LIMIT } from '../services/planService';
import { acessoDoUsuario } from '../services/kitIntegradorService';
import { comprouAlgumProduto } from '../services/produtos/acessos';
import { cursoNaParede } from '../services/produtos/cursoNaParede';
import { itemDoPlano } from '../services/produtos/adicionaisStripe';

const stripe = new Stripe((process.env.STRIPE_SECRET_KEY || '').trim());

// Trim defensivo + fallback — env vars do Vercel as vezes vêm com \n
const PRICE_PRO = ((process.env.STRIPE_PRICE_PRO || '').trim()) || 'price_1TKNtbCkkgzQ4IHeCr0mYSXn';
const PRICE_VIP = ((process.env.STRIPE_PRICE_VIP || '').trim()) || 'price_1TUh2yCkkgzQ4IHeZqy52Zu2';
// VIP PROMO (downsell da LP, R$49/mês) — MESMO acesso ilimitado. Sem isto aqui,
// quem compra o promo cadastra como FREE (o preço não era reconhecido).
const PRICE_VIP_PROMO = ((process.env.STRIPE_PRICE_VIP_PROMO || '').trim()) || 'price_1TpYsLCkkgzQ4IHeSt3Oupwg';

const PRICE_TO_PLAN: Record<string, { plano: string; limite: number }> = {
  [PRICE_PRO]:       { plano: 'pro',       limite: 90 },
  [PRICE_VIP]:       { plano: 'ilimitado', limite: 999999 },
  [PRICE_VIP_PROMO]: { plano: 'ilimitado', limite: 999999 },
};

async function detectStripePlan(email: string): Promise<{ plano: string; limite: number } | null> {
  try {
    const customers = await stripe.customers.list({ email, limit: 1 });
    if (!customers.data.length) return null;
    // Inclui 'trialing': no fluxo LP→Stripe→cadastro, o cliente passou o cartão
    // e está nos 7 dias grátis (sub trialing, ainda sem cobrança). Tem que
    // entrar já como PRO/VIP. 'all' + filtro pega active E trialing.
    const subs = await stripe.subscriptions.list({ customer: customers.data[0].id, status: 'all', limit: 5 });
    const sub = subs.data.find(s => s.status === 'active' || s.status === 'trialing');
    if (!sub) return null;
    const priceId = (itemDoPlano(sub.items.data as never[]) as { price?: { id?: string } } | undefined)?.price?.id ?? '';
    return PRICE_TO_PLAN[priceId] ?? null;
  } catch {
    return null;
  }
}

// Resolve plano DIRETO da checkout session (fonte autoritativa). Mais robusto que
// detectStripePlan(email): não depende do email digitado bater com o do cartão,
// e blinda cross-produto (session do Pack é mode=payment, sem subscription/price
// SolarDoc → retorna null). Usado quando o register vem com session_id.
// Atribuição forward-only: monta o patch das colunas de `users` a partir do
// metadata do checkout (utm_* + lp_session que a LP enviou). Só campos presentes.
function attributionPatchFromSession(
  meta: Record<string, unknown> | null | undefined,
  checkoutSessionId: string,
): Record<string, string> {
  const patch: Record<string, string> = { checkout_session_id: checkoutSessionId };
  let hasAttr = false;
  for (const k of ['utm_source','utm_medium','utm_campaign','utm_content','utm_term']) {
    const v = meta?.[k];
    if (typeof v === 'string' && v.trim()) { patch[k] = v.trim(); hasAttr = true; }
  }
  const lp = meta?.lp_session;
  if (typeof lp === 'string' && lp.trim()) { patch.attribution_session_id = lp.trim(); hasAttr = true; }
  if (hasAttr) patch.attribution_captured_at = new Date().toISOString();
  return patch;
}

// Atribuição que o NAVEGADOR manda no corpo do /auth/register (utm_*, fbc, fbp,
// fbclid, landing_url, referrer, attribution_session_id). Cada campo: string com
// trim, no máximo 500 caracteres; vazio ou tipo errado fica de fora (vira null).
// Nunca lança: o cadastro não pode cair por causa de rastreamento.
const CAMPOS_ATRIBUICAO_CORPO = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'fbc', 'fbp', 'fbclid', 'landing_url', 'referrer', 'attribution_session_id',
] as const;

export function atribuicaoDoCorpo(corpo: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const c = (corpo && typeof corpo === 'object' ? corpo : {}) as Record<string, unknown>;
    for (const k of CAMPOS_ATRIBUICAO_CORPO) {
      const v = c[k];
      if (typeof v !== 'string') continue;
      const t = v.trim().slice(0, 500);
      if (t) out[k] = t;
    }
  } catch { /* corpo estranho: segue sem atribuição */ }
  return out;
}

async function detectPlanFromSession(sessionId: string): Promise<{ plano: string; limite: number; email: string | null; attribution: Record<string, string> } | null> {
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    // Guard: só checkout público do SolarDoc. Pack nunca seta source.
    if (session.metadata?.source !== 'public_checkout') return null;
    if (!session.subscription) return null;
    const sub = await stripe.subscriptions.retrieve(session.subscription as string);
    const priceId = (itemDoPlano(sub.items.data as never[]) as { price?: { id?: string } } | undefined)?.price?.id ?? '';
    const info = PRICE_TO_PLAN[priceId];
    // Session antiga de assinatura encerrada não religa o plano.
    if (!info || ['canceled', 'incomplete_expired', 'unpaid'].includes(sub.status)) return null;
    const email = session.customer_email
      ?? (session.customer_details as { email?: string } | null)?.email
      ?? null;
    const attribution = attributionPatchFromSession(session.metadata, session.id);
    return { ...info, email, attribution };
  } catch {
    return null;
  }
}

// CNPJ — valida dígitos verificadores. Aceita só dígitos (frontend já tira máscara).
function isValidCnpjDigits(cnpj: string): boolean {
  if (cnpj.length !== 14 || /^(\d)\1+$/.test(cnpj)) return false;
  const calc = (slice: string, weights: number[]) => {
    const sum = slice.split('').reduce((acc, n, i) => acc + Number(n) * weights[i], 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  return calc(cnpj.slice(0, 12), w1) === Number(cnpj[12])
      && calc(cnpj.slice(0, 13), w2) === Number(cnpj[13]);
}

// Cadastro pós-checkout pago (session/fromCheckout): a pessoa JÁ passou o cartão,
// então o cadastro é só email + senha (mínimo atrito — entra na plataforma na hora).
// WhatsApp/CNPJ/nome ficam pra depois (tela /empresa + cadência de email de CNPJ).
// Cadastro FREE orgânico continua exigindo WhatsApp + CNPJ válido (sem isso a conta
// não vira "ativa": é o gate que alimenta toda a cadência de onboarding por CNPJ).
const registerSchema = z.object({
  email:    z.string().email('Email inválido'),
  password: z.string().min(6, 'Senha deve ter pelo menos 6 caracteres'),
  nome:     z.string().min(2, 'Nome obrigatório').optional(),
  cargo:    z.string().optional(),
  // WhatsApp/CNPJ: aceitam vazio aqui; a obrigatoriedade é decidida no superRefine
  // conforme a origem. Quando vêm preenchidos, validam normalmente.
  whatsapp: z.string()
    .transform(v => (v ?? '').replace(/\D/g, ''))
    .refine(d => d === '' || d.length === 10 || d.length === 11, 'WhatsApp deve ter DDD + 8 ou 9 dígitos')
    .optional(),
  cnpj:     z.string()
    .transform(v => (v ?? '').replace(/\D/g, ''))
    .refine(d => d === '' || isValidCnpjDigits(d), 'CNPJ inválido')
    .optional(),
  empresa:  z.string().optional(),
  // Marcadores de origem — usados pra decidir se WhatsApp/CNPJ são obrigatórios.
  session:      z.string().optional(),
  fromCheckout: z.boolean().optional(),
}).superRefine((data, ctx) => {
  const fromPaidCheckout = !!data.session || data.fromCheckout === true;
  if (fromPaidCheckout) return; // pós-pago: só email + senha bastam.

  // Fluxo free orgânico: WhatsApp + CNPJ obrigatórios (gate de conta "ativa").
  if (!data.whatsapp) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['whatsapp'], message: 'WhatsApp deve ter DDD + 8 ou 9 dígitos' });
  }
  if (!data.cnpj) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cnpj'], message: 'CNPJ inválido' });
  }
});

const loginSchema = z.object({
  email: z.string().email('Email inválido'),
  password: z.string().min(1, 'Senha obrigatória'),
});

export async function register(req: Request, res: Response): Promise<void> {
  try {
    // ── Comprador do kit (Kiwify) também é pós-pago ────────────────────────
    // Ele acabou de pagar e a conta dele já existe (criada pelo webhook, sem
    // senha). Exigir CNPJ aqui — regra do cadastro FREE orgânico — travaria
    // justo quem pagou. A confirmação é feita no SERVIDOR (existe pedido pago
    // com este e-mail?), nunca por um campo que o cliente manda: senão qualquer
    // um criaria conta free sem CNPJ só mandando fromCheckout=true.
    const corpo = req.body as Record<string, unknown>;
    const emailCru = String(corpo?.email || '').toLowerCase().trim();
    // 'kit' NÃO libera nada — só diz de qual página a pessoa veio, pra escolher a
    // mensagem de erro certa. Quem decide é o pedido no banco, logo abaixo.
    const veioDoKit = String(corpo?.origem || '') === 'kit';
    let compradorKit = false;
    if (emailCru && !corpo?.session) {
      // Termina em .limit(1) e olha o array: maybeSingle() estouraria quando o
      // comprador tem dois pedidos pagos (o kit e o bump são pedidos separados).
      const { data: pedidosKit } = await supabase
        .from('kit_pedidos')
        .select('id, status')
        .eq('email', emailCru)
        .order('criado_em', { ascending: false })
        .limit(5);
      const pedidos = Array.isArray(pedidosKit) ? pedidosKit : [];
      if (pedidos.some((p) => p.status === 'paid')) {
        compradorKit = true;
        corpo.fromCheckout = true;
      } else if (veioDoKit) {
        // Veio da página de obrigado num formulário que nem pediu CNPJ/WhatsApp:
        // deixar o Zod responder "WhatsApp deve ter DDD" seria mentir sobre um
        // campo que não existe na tela. Duas situações reais chegam aqui:
        //
        // 1. Pix/boleto — a Kiwify manda 'waiting_payment' e só depois 'paid'.
        //    Quem paga no Pix clica no botão antes da confirmação cair.
        // 2. E-mail diferente do usado na compra (ou webhook ainda não chegou).
        const pendente = pedidos.some((p) => p.status === 'waiting_payment');
        res.status(402).json({
          error: pendente ? 'COMPRA_PENDENTE' : 'COMPRA_NAO_ENCONTRADA',
          mensagem: pendente
            ? 'Seu pagamento ainda está sendo confirmado (Pix e boleto levam alguns minutos). Assim que cair, o acesso é liberado e o link chega no seu e-mail — ou volte aqui e tente de novo.'
            : 'Não encontramos uma compra com esse e-mail. Use o mesmo e-mail que você digitou na Kiwify. Se foi esse mesmo, chame no WhatsApp (34) 99816-5040 que a gente libera na hora.',
        });
        return;
      }
    }

    const body = registerSchema.parse(req.body);

    // Normaliza o email pra lowercase — o webhook (100% cadastro) grava a conta
    // pendente em lowercase, então o lookup e o INSERT aqui PRECISAM casar por
    // lowercase pra ATIVAR a conta existente em vez de criar uma duplicata
    // (users.email é UNIQUE case-sensitive). Sem isto, "Foo@x.com" na Stripe e
    // "foo@x.com" digitado no cadastro viram duas linhas.
    const emailLc = body.email.toLowerCase().trim();

    const { data: existing } = await supabase
      .from('users')
      // password_hash (null = conta PENDENTE criada no pagamento, ainda sem senha) +
      // plano/limite atuais e whatsapp_welcome_sent_at pra ATIVAR sem duplicar boas-vindas.
      .select('id, password_hash, plano, limite_documentos, whatsapp_welcome_sent_at')
      .eq('email', emailLc)
      .single();

    const sessionId = body.session;
    const fromCheckout = body.fromCheckout === true;

    // Detecta o plano pago. PRIORIDADE: pela session_id (autoritativo — não depende
    // do email digitado). Fallback: por email (fluxos antigos / sem session).
    // No fluxo LP→Stripe→cadastro a pessoa já passou o cartão (7d grátis) antes daqui.
    let stripePlan: { plano: string; limite: number } | null = null;
    // Atribuição UTM→Stripe (escrita PRIMÁRIA): só o fluxo por session traz os
    // UTMs do metadata. Fica vazio nos fluxos sem session (orgânico/email).
    let attribution: Record<string, string> = {};
    if (sessionId) {
      const fromSession = await detectPlanFromSession(sessionId);
      if (fromSession) {
        // Segurança: o email do cadastro tem que ser o MESMO do checkout (quando o
        // Stripe coletou um). Evita pagar como A e cadastrar como B.
        if (fromSession.email && fromSession.email.toLowerCase() !== body.email.toLowerCase()) {
          res.status(400).json({ error: 'EMAIL_DIFERENTE_DO_PAGAMENTO' });
          return;
        }
        stripePlan = { plano: fromSession.plano, limite: fromSession.limite };
        attribution = fromSession.attribution;
      }
    }
    if (!stripePlan) {
      stripePlan = await detectStripePlan(body.email);
    }

    // [PENDENTE — trial Pack→SolarDoc] Aqui entra a concessão do trial PRO grátis
    // pra quem comprou o Pack com o bump 'solardoc_trial'. NÃO ativar via param
    // origem='pack-solar' (atacável). Verificar pedido REAL pago:
    //   pack.pedidos WHERE email=body.email AND paid_at NOT NULL
    //     AND bump_solardoc_trial=true AND solardoc_user_id IS NULL
    // Se válido: criar conta com pack_trial_until = now()+7d (coluna já existe;
    // syncStripePlans já respeita e expira). Stampar solardoc_user_id/
    // solardoc_trial_ativado_at no pedido (anti-double-grant). Decidir caso
    // existing (já tem conta). GATED: só fiar após 1 checkout real testar o
    // fluxo P0 (detectPlanFromSession) em produção. origem chega em req.body.origem.

    // Veio do checkout público (passou pelo Stripe)? Se sim e a detecção falhou,
    // NÃO cria conta free silenciosa — pagou mas algo deu errado, retorna claro.
    // Keyado em fromPaidCheckout (session OU fromCheckout) — o MESMO sinal que
    // relaxa o CNPJ no schema. Sem isso, um POST com session sem plano detectável
    // criaria uma conta free SEM CNPJ, furando o gate do fluxo orgânico.
    const fromPaidCheckout = !!sessionId || fromCheckout;
    // compradorKit fica de fora do gate: o pagamento dele está confirmado em
    // kit_pedidos, não na Stripe. É também a rede de segurança se o webhook
    // tiver falhado em criar a conta — ele mesmo cria aqui, em vez de bater
    // num 402 depois de ter pago.
    if (fromPaidCheckout && !stripePlan && !existing && !compradorKit) {
      res.status(402).json({ error: 'PAGAMENTO_NAO_DETECTADO' });
      return;
    }

    if (existing) {
      // ═══ ATIVAÇÃO de conta PENDENTE (criada no pagamento pelo webhook, sem senha) ═══
      // password_hash null = o webhook já criou a conta (email+plano) no momento do
      // pagamento e o cliente está agora DEFININDO A SENHA por este cadastro. Não é
      // 409: setamos a senha, salvamos nome/whatsapp/cargo, confirmamos o plano e
      // LOGAMOS (retorna token). É a peça que impede o cliente de ficar travado
      // (não consegue logar sem senha, não consegue cadastrar por causa do 409).
      if (existing.password_hash === null) {
        const password_hash = await bcrypt.hash(body.password, 12);
        // Plano: usa o que a Stripe confirmar agora; se a detecção falhar, mantém o
        // que o webhook já gravou (não rebaixa conta paga por um hiccup de detecção).
        const finalPlano  = stripePlan?.plano  ?? existing.plano;
        const finalLimite = stripePlan?.limite ?? existing.limite_documentos;

        const { data: activated, error: actErr } = await supabase
          .from('users')
          .update({
            password_hash,
            nome: body.nome || null,
            cargo: body.cargo || null,
            whatsapp: body.whatsapp || null,
            plano: finalPlano,
            limite_documentos: finalLimite,
            billing_status: 'active',
            reset_token: null,
            reset_token_expires: null,
            ...attribution,
          })
          .eq('id', existing.id)
          .select('id, email, nome, plano, limite_documentos, documentos_usados, created_at')
          .single();
        if (actErr) throw actErr;

        // Cria empresa se veio CNPJ (mesmo comportamento do cadastro novo).
        if (body.cnpj || body.empresa) {
          try {
            await supabase.from('company').insert({
              user_id: existing.id,
              nome: body.empresa || null,
              cnpj: body.cnpj || null,
              whatsapp: body.whatsapp || null,
            });
          } catch {}
        }

        // Boas-vindas de compra — só se o webhook AINDA não disparou (evita 2º toque).
        // Aqui a conta JÁ tem senha, então o copy padrão ("entre com e-mail e senha")
        // é o correto (sendPurchase*, não a variante de ativação).
        const tasks: Promise<unknown>[] = [];
        let whatsappAttempted = false;
        const jaTeveWelcome = !!existing.whatsapp_welcome_sent_at;
        if (finalPlano !== 'free') {
          if (body.whatsapp && !jaTeveWelcome) {
            whatsappAttempted = true;
            tasks.push(sendPurchaseWhatsApp(body.whatsapp, finalPlano, body.nome || null).catch(() => {}));
          }
          tasks.push(sendPurchaseEmail({ to: body.email, userId: existing.id, nome: body.nome || null, plano: finalPlano }).catch(() => {}));
        }
        await Promise.allSettled(tasks);
        if (whatsappAttempted) {
          await supabase.from('users').update({ whatsapp_welcome_sent_at: new Date().toISOString() }).eq('id', existing.id).then(() => {}, () => {});
        }

        const token = signToken(existing.id);
        res.status(201).json({ token, user: activated });
        return;
      }

      // Email já tem conta. Se acabou de pagar (tem plano no Stripe), ATIVA o
      // plano na conta existente e manda fazer login — não recria, não reseta senha.
      if (stripePlan) {
        await supabase
          .from('users')
          .update({ plano: stripePlan.plano, limite_documentos: stripePlan.limite, billing_status: 'active', ...attribution })
          .eq('id', existing.id);
        // Boas-vindas de COMPRA também nesta branch — quem já tinha conta FREE e
        // comprou depois cai aqui e antes não recebia NADA. AWAIT obrigatório em
        // serverless (ver nota na branch de conta nova).
        const tasks: Promise<unknown>[] = [];
        let whatsappAttempted = false;
        if (body.whatsapp) {
          whatsappAttempted = true;
          tasks.push(sendPurchaseWhatsApp(body.whatsapp, stripePlan.plano, body.nome || null).catch(() => {}));
        }
        tasks.push(sendPurchaseEmail({ to: body.email, userId: existing.id, nome: body.nome || null, plano: stripePlan.plano }).catch(() => {}));
        await Promise.allSettled(tasks);
        // Registra o disparo da boas-vindas WhatsApp (forward-only, métrica do funil).
        if (whatsappAttempted) {
          await supabase
            .from('users')
            .update({ whatsapp_welcome_sent_at: new Date().toISOString() })
            .eq('id', existing.id)
            .then(() => {}, () => {});
        }
        res.status(409).json({ error: 'JA_TEM_CONTA_PLANO_ATIVADO', planoAtivado: stripePlan.plano });
        return;
      }
      res.status(409).json({ error: 'Email já cadastrado' });
      return;
    }

    const password_hash = await bcrypt.hash(body.password, 12);

    const plano             = stripePlan?.plano  ?? 'free';
    // Conta nova só ganha documento com prova de pagamento (Stripe ou pedido do kit). Sem isso nasce travada: limite 0 até assinar.
    const semPagamento = !stripePlan && !compradorKit;
    const limite_documentos = stripePlan?.limite ?? (compradorKit ? FREE_LIMIT : 0);
    // Portal do Parceiro NEXUS (origem 'nexus' no corpo): conta nasce sem as boas-vindas do SolarDoc e sem o Lead do
    // Meta, para não contaminar as campanhas do SolarDoc. Só lê o corpo cru; o resto do cadastro não muda.
    const origemNexus = String(corpo?.origem || '') === 'nexus';

    const dataReset = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    // Atribuição do navegador (corpo) entra POR BAIXO: o que veio do metadata da Stripe
    // (`attribution`) nunca é sobrescrito. attribution_captured_at só nasce se nada o trouxe.
    const atribCorpo = atribuicaoDoCorpo(corpo);
    const atribInsert: Record<string, string> = { ...atribCorpo, ...attribution };
    if (Object.keys(atribCorpo).length && !atribInsert.attribution_captured_at) {
      atribInsert.attribution_captured_at = new Date().toISOString();
    }
    const montarInsert = (atrib: Record<string, string>) => ({
      email: emailLc, password_hash, nome: body.nome || null, cargo: body.cargo || null, plano, limite_documentos, documentos_usados: 0, data_reset: dataReset, whatsapp: body.whatsapp || null, ...atrib,
      // Comprador do kit que chega aqui ANTES do webhook (Pix confirmado
      // rápido, ou reentrega atrasada da Kiwify): sem este carimbo ele
      // ficaria sem origem, e é justamente o caminho principal agora que a
      // página de obrigado manda direto pro cadastro.
      ...(compradorKit ? { origem_aquisicao: 'kit-integrador' } : origemNexus ? { origem_aquisicao: 'nexus' } : {}),
    });
    const colunasUser = 'id, email, nome, plano, limite_documentos, documentos_usados, created_at';
    let { data: user, error } = await supabase
      .from('users')
      .insert(montarInsert(atribInsert))
      .select(colunasUser)
      .single();

    // Rede de segurança: se uma coluna de atribuição do navegador ainda não existir no banco
    // (migration atrasada), cadastra sem ela em vez de derrubar o registro.
    if (error && Object.keys(atribCorpo).length && (error.code === '42703' || error.code === 'PGRST204')) {
      console.error('[register] coluna de atribuição ausente em users; cadastrando sem a atribuição do navegador:', error.message);
      ({ data: user, error } = await supabase
        .from('users')
        .insert(montarInsert(attribution))
        .select(colunasUser)
        .single());
    }

    if (error || !user) throw error ?? new Error('insert users sem retorno');

    // Cria empresa imediatamente se CNPJ veio do cadastro (fluxo simplificado).
    // Se não vier, fluxo continua: user cadastra empresa depois em /empresa.
    if (body.cnpj || body.empresa) {
      try {
        await supabase.from('company').insert({
          user_id: user.id,
          nome: body.empresa || null,
          cnpj: body.cnpj || null,
          whatsapp: body.whatsapp || null,
        });
      } catch {}
    }

    const token = signToken(user.id);

    // Meta CAPI — Lead (server-side, deduplica com pixel client)
    if (!origemNexus) {
      waitUntil(sendMetaEvent('Lead', {
        eventId:   req.headers['x-meta-event-id'] as string | undefined,
        email:     body.email,
        ip:        req.ip,
        userAgent: req.headers['user-agent'],
      }).catch((err) => console.error('[meta] Lead:', err)));
      // CompleteRegistration: o navegador (RegisterForm) dispara os dois com o MESMO eventID. O gêmeo do servidor leva o que o
      // cadastro tem (email, telefone, nome) e o external_id igual ao do Lead (o email), para o Meta juntar a mesma pessoa.
      const nomeMeta = separarNome(body.nome);
      waitUntil(sendMetaEvent('CompleteRegistration', {
        eventId:    req.headers['x-meta-event-id'] as string | undefined,
        email:      emailLc,
        phone:      body.whatsapp || undefined,
        firstName:  nomeMeta.fn || undefined,
        lastName:   nomeMeta.ln || undefined,
        externalId: emailLc,
        country:    'br',
        ip:         req.ip,
        userAgent:  req.headers['user-agent'],
      }).catch((err) => console.error('[meta] CompleteRegistration:', err)));
    }

    // Boas-vindas: WhatsApp (Giovanna) + email (Resend).
    // Quem COMPROU (stripePlan) recebe o pacote de compra (agradece + confirma
    // plano + instruções completas); o comprador do kit recebe a boas-vindas padrão;
    // conta sem pagamento não recebe nada (a boas-vindas promete documentos grátis).
    // AWAIT é obrigatório em serverless — sem ele, a função encerra antes
    // das bolhas terminarem (vimos: só a 1ª chegava). Resposta demora ~20s
    // mas user só vê depois das mensagens enviadas (mais coerente).
    const tasks: Promise<unknown>[] = [];
    // Marca se DISPAROU boas-vindas WhatsApp (compra OU free) — alimenta a etapa
    // WhatsApp do funil /admin. É "tentativa de envio", não entrega confirmada
    // (Z-API pode falhar/bannear); o registro acontece mesmo se o envio der erro.
    let whatsappAttempted = false;
    if (stripePlan) {
      if (body.whatsapp) {
        whatsappAttempted = true;
        tasks.push(sendPurchaseWhatsApp(body.whatsapp, stripePlan.plano, body.nome || null).catch(() => {}));
      }
      tasks.push(sendPurchaseEmail({ to: body.email, userId: user.id, nome: body.nome || null, plano: stripePlan.plano }).catch(() => {}));
    } else if (!origemNexus && !semPagamento) {
      if (body.whatsapp) {
        whatsappAttempted = true;
        tasks.push(sendWelcomeWhatsApp(body.whatsapp, body.email, body.nome || null).catch(() => {}));
      }
      tasks.push(sendWelcomeEmail({ to: body.email, userId: user.id, nome: body.nome || null }).catch(() => {}));
    }
    await Promise.allSettled(tasks);

    // Registra o disparo da boas-vindas WhatsApp (forward-only, métrica do funil).
    if (whatsappAttempted) {
      await supabase
        .from('users')
        .update({ whatsapp_welcome_sent_at: new Date().toISOString() })
        .eq('id', user.id)
        .then(() => {}, () => {});
    }

    res.status(201).json({ token, user });
  } catch (err: unknown) {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0].message });
      return;
    }
    console.error('Register error:', err);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

// Contador real pra social proof no /auth?mode=register.
// Cache em módulo: 5min por instância serverless — evita martelar o DB.
let signupsCache: { value: number; expiresAt: number } | null = null;

export async function recentSignupsCount(_req: Request, res: Response): Promise<void> {
  try {
    res.set('Cache-Control', 'public, max-age=300, s-maxage=300');

    if (signupsCache && signupsCache.expiresAt > Date.now()) {
      res.json({ count: signupsCache.value });
      return;
    }

    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { count, error } = await supabase
      .from('users')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', since);

    if (error) throw error;

    const value = count ?? 0;
    signupsCache = { value, expiresAt: Date.now() + 5 * 60 * 1000 };
    res.json({ count: value });
  } catch (err) {
    console.error('recentSignupsCount error:', err);
    // Fallback silencioso — popup tem fallback próprio.
    res.json({ count: 0 });
  }
}

// Colunas do usuário que vão ao front junto com o token (o front salva este user no cookie). Mesmas do login e do reset de senha.
// is_admin + billing_status precisam vir: o Sidebar decide a Área Restrita por is_admin e não pode esperar o /auth/me.
const COLUNAS_DA_SESSAO = 'id, email, nome, plano, limite_documentos, documentos_usados, data_reset, created_at, is_admin, billing_status';

/** O token e o user (SEM password_hash) que o front recebe ao abrir sessão. Usado pelo login e pelo reset de senha. Pode lançar (signToken). */
function sessaoDoUsuario<U extends { id: string; password_hash?: unknown }>(user: U): { token: string; user: Omit<U, 'password_hash'> } {
  const { password_hash: _, ...userWithoutPassword } = user;
  return { token: signToken(user.id), user: userWithoutPassword };
}

export async function login(req: Request, res: Response): Promise<void> {
  try {
    const body = loginSchema.parse(req.body);

    // E-mail é case-insensitive na prática. O cadastro grava em lowercase
    // (register/webhooks já normalizam), mas o login comparava o texto digitado
    // byte a byte: quem digitava uma maiúscula, ou tinha a conta gravada com
    // maiúscula (contas antigas, de antes da normalização), recebia
    // "E-mail ou senha incorretos" com a senha certa e sem saída nenhuma.
    const emailLc = body.email.toLowerCase().trim();

    // Falha de banco NÃO é "e-mail não cadastrado". Antes o error era ignorado e,
    // num 504 do gateway, quem tinha a senha certa lia "E-mail ou senha
    // incorretos" e ia trocar a senha à toa (14/09/2026). Agora vira 503.
    const user = await lerDoBanco(() => supabase
      .from('users')
      // is_admin + billing_status precisam vir no login: o front salva este user
      // no cookie e o Sidebar decide a Área Restrita por is_admin. Sem eles, o
      // admin loga e a Área Restrita some até o /auth/me corrigir (race no 1º paint).
      .select(`${COLUNAS_DA_SESSAO}, password_hash`)
      .eq('email', emailLc)
      .maybeSingle());

    if (!user) {
      res.status(401).json({ error: 'Credenciais inválidas' });
      return;
    }

    // Conta criada no pagamento (webhook) mas AINDA sem senha (password_hash null):
    // não dá pra logar por senha. Mensagem clara (status ≠ 401/400 pro front exibir
    // o texto) apontando o caminho de definir a senha. Sem esta guarda, o
    // bcrypt.compare(senha, null) quebraria com 500.
    if (!user.password_hash) {
      res.status(409).json({ error: 'Sua conta já está criada, mas você ainda não definiu uma senha. Toque em "Esqueci minha senha" para criar sua senha e entrar.' });
      return;
    }

    const validPassword = await bcrypt.compare(body.password, user.password_hash);
    if (!validPassword) {
      res.status(401).json({ error: 'Credenciais inválidas' });
      return;
    }

    res.json(sessaoDoUsuario(user));
  } catch (err: unknown) {
    if (err instanceof BancoIndisponivel) { responder503(res, 'login', err.causa); return; }
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: err.issues[0].message });
      return;
    }
    console.error('Login error:', err);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export async function forgotPassword(req: Request, res: Response): Promise<void> {
  try {
    const { email } = req.body as { email: string };
    if (!email) { res.status(400).json({ error: 'Email obrigatório' }); return; }
    // Mesma normalização do login: sem ela, quem digitava o e-mail com maiúscula
    // caía na resposta genérica ("se estiver cadastrado, você receberá") e o
    // e-mail nunca saía — travado no login E na recuperação ao mesmo tempo.
    const emailLc = email.toLowerCase().trim();

    // Falha de banco não é "e-mail não cadastrado": antes caía na resposta genérica
    // e o e-mail nunca saía. Agora vira 503, igual pra quem existe e pra quem não
    // existe, então continua sem revelar se o e-mail está cadastrado.
    const user = await lerDoBanco(() => supabase
      .from('users')
      .select('id, plano, billing_status, plano_expira_em')
      .eq('email', emailLc)
      .maybeSingle());

    // Resposta genérica para não revelar se o email existe
    if (!user) { res.json({ message: 'Se o email estiver cadastrado, você receberá as instruções.' }); return; }

    // Link vivo: não gira o token se o anterior ainda vale (quem pede duas vezes recebe o MESMO link, e o
    // e-mail antigo continua servindo). Qualquer falha aqui é 503, seja qual for o erro: um 500 só aconteceria
    // pra e-mail CADASTRADO (o não cadastrado já saiu com 200 acima), e a tela passaria a mostrar a diferença.
    // A resposta depende do estado do banco, não do cadastro.
    let link: Awaited<ReturnType<typeof linkVivoDeSenha>>;
    try {
      link = await linkVivoDeSenha(user.id);
    } catch (e) {
      const causa = (e as { causa?: unknown } | null)?.causa ?? e;
      console.error('[ForgotPass] Erro ao preparar o link de senha:', causa instanceof Error ? causa.message : causa);
      throw new BancoIndisponivel(causa);
    }

    // Nunca logar a URL nem o token (o log da Vercel não é lugar de credencial).
    console.log(`[ForgotPass] link ${link.reaproveitado ? 'reaproveitado' : 'gerado'} para ${emailLc}`);

    // E-mail primeiro, com uma nova tentativa. Se falhar de novo, vai pro error_logs (sem token) e a resposta não muda.
    let emailSaiu = false;
    let erroEmail: unknown = null;
    for (let tentativa = 0; tentativa < 2 && !emailSaiu; tentativa++) {
      try {
        await sendPasswordResetEmail(emailLc, link.url);
        emailSaiu = true;
      } catch (mailErr) {
        erroEmail = mailErr;
      }
    }
    if (emailSaiu) {
      console.log(`[ForgotPass] E-mail enviado com sucesso para ${emailLc}`);
    } else {
      logger.error('forgot-password', 'e-mail de redefinição falhou', {
        userId: user.id,
        erro: semSegredo(erroEmail, link.url, link.token).slice(0, 300),
      });
    }

    // Depois o WhatsApp da conta, esperado (na Vercel o trabalho depois do res.json pode ser cortado). Só para conta que PAGA
    // (mesmo critério do followupService: plano pago com cobrança ativa/em teste, ou Pix com vigência): conta grátis, aberta por
    // qualquer um com o e-mail de outra pessoa, não pode virar mensagem de WhatsApp. Quem não tem WhatsApp, está suprimido ou
    // bateu no teto continua só com o e-mail; o resultado só vai pro log.
    if (contaPaga(user as { plano?: string | null; billing_status?: string | null; plano_expira_em?: string | null })) {
      try {
        const status = await enviarLinkDeSenha(user.id, 'site', 'solardoc', link.url);
        if (status !== 'enviado') console.log(`[ForgotPass] WhatsApp do link não saiu (${status}) para ${emailLc}`);
      } catch {
        console.log(`[ForgotPass] WhatsApp do link falhou para ${emailLc}`);
      }
    }

    res.json({ message: 'Se o email estiver cadastrado, você receberá as instruções.' });
  } catch (err) {
    if (err instanceof BancoIndisponivel) { responder503(res, 'forgot-password', err.causa); return; }
    console.error('ForgotPassword error:', err);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export async function resetPassword(req: Request, res: Response): Promise<void> {
  try {
    const { token, password } = req.body as { token: string; password: string };
    if (!token || !password) { res.status(400).json({ error: 'Token e senha são obrigatórios' }); return; }
    if (password.length < 6) { res.status(400).json({ error: 'Senha deve ter pelo menos 6 caracteres' }); return; }

    // Falha de banco não é "link inválido": antes a pessoa com o link certo lia
    // "Link inválido ou expirado" e pedia outro, que mata o anterior.
    const user = await lerDoBanco(() => supabase
      .from('users')
      .select('id, reset_token_expires')
      .eq('reset_token', token)
      .maybeSingle());

    // Token que não existe mais quase sempre é link JÁ USADO (a senha nova tira o
    // token): em 14/09/2026 um cliente reabriu o link 20 minutos depois de trocar a
    // senha. A mensagem aponta a saída certa em vez de mandar pedir outro link.
    if (!user) {
      res.status(400).json({ error: 'Esse link já foi usado ou não vale mais. Se você já criou a senha nova, é só entrar com ela. Se não, peça outro link.' });
      return;
    }
    if (new Date(user.reset_token_expires) < new Date()) {
      res.status(400).json({ error: 'Link expirado. Solicite um novo.' }); return;
    }

    const password_hash = await bcrypt.hash(password, 12);
    // O error era ignorado: respondia "Senha redefinida com sucesso!" sem gravar.
    // A gravação é CONDICIONAL ao token (`reset_token = <token>`) e devolve a linha: o link é de uso único. Dois cliques ao mesmo
    // tempo passam pela leitura acima, mas só um acha o token ainda no banco; o outro não grava nada, não abre sessão e lê "já usado".
    const { data: gravadas, error: updErr, status: updStatus } = await supabase
      .from('users')
      .update({ password_hash, reset_token: null, reset_token_expires: null })
      .eq('id', user.id)
      .eq('reset_token', token)
      .select('id');
    if (updErr) throw falhaDoBanco(updErr, updStatus);
    if (!Array.isArray(gravadas) || gravadas.length === 0) {
      res.status(400).json({ error: 'Esse link já foi usado ou não vale mais. Se você já criou a senha nova, é só entrar com ela. Se não, peça outro link.' });
      return;
    }

    // Quem acabou de criar a senha já entra logado (mesmo formato do login). O usuário é lido DEPOIS da gravação. Daqui para a frente
    // a senha JÁ mudou: se a sessão não sair por qualquer motivo, responde sucesso SEM token (a tela cai no login com reset=ok) e
    // loga o erro sem token.
    let sessao: { token: string; user: Record<string, unknown> } | null = null;
    try {
      const atual = await lerDoBanco(() => supabase.from('users').select(COLUNAS_DA_SESSAO).eq('id', user.id).maybeSingle());
      if (!atual) throw new Error('usuário não encontrado depois da troca de senha');
      sessao = sessaoDoUsuario(atual);
    } catch (errSessao) {
      console.error('ResetPassword: senha trocada, mas a sessão não saiu:', errSessao instanceof Error ? errSessao.message : 'erro desconhecido');
    }

    res.json({ message: 'Senha redefinida com sucesso!', ...(sessao ?? {}) });
  } catch (err) {
    if (err instanceof BancoIndisponivel) { responder503(res, 'reset-password', err.causa); return; }
    console.error('ResetPassword error:', err);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

// Troca de senha estando logado — exige a senha atual (segurança).
export async function changePassword(req: Request, res: Response): Promise<void> {
  try {
    const { currentPassword, newPassword } = req.body as { currentPassword: string; newPassword: string };
    if (!currentPassword || !newPassword) { res.status(400).json({ error: 'Senha atual e nova são obrigatórias' }); return; }
    if (newPassword.length < 6) { res.status(400).json({ error: 'A nova senha deve ter pelo menos 6 caracteres' }); return; }

    const user = await lerDoBanco(() => supabase
      .from('users')
      .select('id, password_hash')
      .eq('id', req.userId)
      .maybeSingle());

    if (!user) { res.status(404).json({ error: 'Usuário não encontrado' }); return; }

    const ok = await bcrypt.compare(currentPassword, user.password_hash);
    if (!ok) { res.status(400).json({ error: 'Senha atual incorreta' }); return; }

    const password_hash = await bcrypt.hash(newPassword, 12);
    // Mesmo defeito do reset: o error era ignorado e respondia sucesso sem gravar.
    const { error: updErr, status: updStatus } = await supabase.from('users').update({ password_hash }).eq('id', user.id);
    if (updErr) throw falhaDoBanco(updErr, updStatus);

    res.json({ message: 'Senha alterada com sucesso!' });
  } catch (err) {
    if (err instanceof BancoIndisponivel) { responder503(res, 'change-password', err.causa); return; }
    console.error('ChangePassword error:', err);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

// Edita o perfil — SÓ o nome. Email (login) e plano NÃO mudam por aqui (segurança).
export async function updateProfile(req: Request, res: Response): Promise<void> {
  try {
    const { nome } = req.body as { nome?: string };
    const nomeLimpo = (nome ?? '').trim();
    if (!nomeLimpo) { res.status(400).json({ error: 'Nome não pode ficar vazio' }); return; }
    if (nomeLimpo.length > 120) { res.status(400).json({ error: 'Nome muito longo' }); return; }

    const { data: user, error } = await supabase
      .from('users')
      .update({ nome: nomeLimpo })
      .eq('id', req.userId)
      .select('id, email, nome, plano, limite_documentos, documentos_usados, is_admin, billing_status, app_instalado_em')
      .single();

    if (error || !user) { res.status(500).json({ error: 'Falha ao atualizar perfil' }); return; }

    // tem_kit vai junto porque o front SUBSTITUI o usuário do contexto com esta
    // resposta. Sem o campo, o comprador do kit que troca o nome em Minha Conta
    // volta a "não ter kit" na mesma hora — e o layout o empurra pra tela de
    // CNPJ, que é justamente o muro que este funil existe pra não ter.
    let temKit = false;
    try {
      const acesso = await acessoDoUsuario(user.id, user.email);
      temKit = acesso.temKit || acesso.itens.length > 0;
    } catch (e) {
      console.error('[updateProfile] acessoDoUsuario falhou:', e);
    }

    // app_instalado (booleano) em vez da data: o front só precisa saber se deve
    // parar de oferecer. Sem isso o banner reaparecia pra quem instalou e um dia
    // abriu pelo navegador — standalone diz "estou rodando como app AGORA", não
    // "esta pessoa já instalou".
    // tem_produto_avulso: comprou QUALQUER ferramenta/curso fora da assinatura.
    // O layout usa pra não empurrar esse comprador pro muro de CNPJ nem pra tela
    // de "acabaram seus documentos" — ele pagou por uma ferramenta específica, e
    // esbarrar num portão de outro produto logo depois de pagar é o jeito mais
    // rápido de virar reembolso.
    // try/catch obrigatório: este endpoint é o que o layout chama pra montar o
    // app. Uma exceção aqui não deixa o campo vazio — derruba TODOS os usuários
    // pra tela de login. Falhou? Segue como `false`, que é o comportamento de
    // antes desta feature existir.
    let temAvulso = false;
    try {
      temAvulso = await comprouAlgumProduto(user.id);
    } catch (e) {
      console.error('[auth/me] comprouAlgumProduto falhou:', e);
    }
    res.json({
      user: {
        ...user,
        tem_kit: temKit,
        tem_produto_avulso: temAvulso,
        app_instalado: !!user.app_instalado_em,
      },
    });
  } catch (err) {
    console.error('UpdateProfile error:', err);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export async function getMe(req: Request, res: Response): Promise<void> {
  try {
    // É a chamada que monta o painel. Antes QUALQUER erro de banco virava 404 e o
    // layout mandava pro login com o cookie ainda lá: o proxy devolvia pro painel e a
    // pessoa ficava em laço com a senha certa (visto ao vivo em 14/09/2026). Agora
    // falha de banco é 503, e conta que não existe mais é 401, que faz o front
    // apagar o cookie.
    const user = await lerDoBanco(() => supabase
      .from('users')
      .select('id, email, nome, plano, limite_documentos, documentos_usados, data_reset, created_at, is_admin, billing_status, past_due_since, app_instalado_em, whatsapp, origem_aquisicao')
      .eq('id', req.userId)
      .maybeSingle());

    if (!user) {
      res.status(401).json({ error: 'Usuário não encontrado' });
      return;
    }

    // tem_kit vai junto porque o LAYOUT precisa dele, não só a tela do curso:
    // o comprador do kit é criado no plano free e o layout empurra todo free sem
    // CNPJ pra /empresa. Sem este campo, quem paga R$27 bate num muro de CNPJ
    // logo depois de criar a senha — ele comprou um curso, não o gerador.
    // Falha aqui não pode esconder o app: no erro, segue como se não tivesse kit.
    const curso = cursoNaParede(user); // começa já, para correr junto com as leituras abaixo
    let temKit = false;
    try {
      const acesso = await acessoDoUsuario(user.id, user.email);
      temKit = acesso.temKit || acesso.itens.length > 0;
    } catch (e) {
      console.error('[getMe] acessoDoUsuario falhou:', e);
    }

    // app_instalado (booleano) em vez da data: o front só precisa saber se deve
    // parar de oferecer. Sem isso o banner reaparecia pra quem instalou e um dia
    // abriu pelo navegador — standalone diz "estou rodando como app AGORA", não
    // "esta pessoa já instalou".
    // tem_produto_avulso: comprou QUALQUER ferramenta/curso fora da assinatura.
    // O layout usa pra não empurrar esse comprador pro muro de CNPJ nem pra tela
    // de "acabaram seus documentos" — ele pagou por uma ferramenta específica, e
    // esbarrar num portão de outro produto logo depois de pagar é o jeito mais
    // rápido de virar reembolso.
    // try/catch obrigatório: este endpoint é o que o layout chama pra montar o
    // app. Uma exceção aqui não deixa o campo vazio — derruba TODOS os usuários
    // pra tela de login. Falhou? Segue como `false`, que é o comportamento de
    // antes desta feature existir.
    let temAvulso = false;
    try {
      temAvulso = await comprouAlgumProduto(user.id);
    } catch (e) {
      console.error('[auth/me] comprouAlgumProduto falhou:', e);
    }
    res.json({
      user: {
        ...user,
        tem_kit: temKit,
        tem_curso: await curso,
        tem_produto_avulso: temAvulso,
        app_instalado: !!user.app_instalado_em,
      },
    });
  } catch (err) {
    if (err instanceof BancoIndisponivel) { responder503(res, 'auth/me', err.causa); return; }
    console.error('GetMe error:', err);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
}
