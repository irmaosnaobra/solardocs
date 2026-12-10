import { Request, Response } from 'express';
import crypto from 'crypto';
import { supabase } from '../utils/supabase';
import { emSegundoPlano } from '../utils/waitUntil';
import { avisarVendaGabarito } from '../services/avisoVendaGabarito';

// ── Webhook da Hotmart do Gabarito Solar ──
// POST /webhook/hotmart-gabarito?k=<chave>
// Grava a venda em limpapro_events no MESMO formato da venda Kiwify do Gabarito (é de lá que o
// gestor-gabarito lê: event_type=purchase, status in (paid,refunded), utm_content 'ADn|<id>').
// A conta Hotmart é a mesma do Fichas na Mão, então só o produto principal e os bumps abaixo são tratados.
//
// Dados pessoais: o comprador NUNCA entra no banco. semDadosPessoais roda antes do webhook_debug e
// antes do raw; buyer_email e buyer_name ficam nulos. A chave (?k) e o hottok nunca são gravados nem logados.
// Única mensagem que sai daqui: o aviso curto ao dono e ao Diego quando o produto PRINCIPAL passa a paid pela primeira vez
// (services/avisoVendaGabarito.ts), sem dado do comprador. Sai depois da resposta à Hotmart; nada vai ao comprador.

export const PRODUTO_GABARITO = '9201524';   // Gabarito Solar (principal)
export const PRODUTO_BUMP = '9202086';       // Copia e Cola (order bump)

// Todos os order bumps do Gabarito: id Hotmart → product_name gravado. Bump novo entra aqui.
export const BUMPS: Record<string, string> = {
  [PRODUTO_BUMP]: 'Copia e Cola (Hotmart)',
  '9203725': 'Simulador do Tá Caro (Hotmart)',
  '9203605': 'Planilha do Preço Mínimo (Hotmart)',
  '9203632': '30 dias de Status (Hotmart)',
};
const ehBump = (id: string | null): id is string => id !== null && Object.prototype.hasOwnProperty.call(BUMPS, id);

export type StatusVenda = 'paid' | 'refunded' | 'chargeback' | 'waiting_payment' | 'canceled';

export interface LinhaGabarito {
  event_type: 'purchase' | 'purchase_bump';
  order_id: string;
  buyer_email: null;
  buyer_name: null;
  product_name: string;
  status: StatusVenda;
  amount_cents: number | null;
  raw: Record<string, unknown>;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
}

type Obj = Record<string, any>;
const ehObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

// ── dados pessoais ──
const CAMPOS_TIRADOS_EM_DATA = ['buyer', 'user', 'producer', 'subscriber', 'affiliates'];
// Chaves que somem em qualquer nível, sozinhas ou como final de uma chave composta (buyer_ip, checkout_phone, buyerEmail...).
const CHAVES_PESSOAIS = [
  'ip', 'buyer_ip', 'ip_address', 'email', 'phone', 'cellphone', 'document', 'cpf', 'cnpj',
  'address', 'zipcode', 'zip_code', 'first_name', 'last_name',
];
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;

function chaveEhPessoal(k: string): boolean {
  const n = k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  return n === 'hottok' || n.endsWith('_hottok') || CHAVES_PESSOAIS.some((c) => n === c || n.endsWith('_' + c));
}

function limpaProfundo(o: unknown): unknown {
  if (Array.isArray(o)) return o.map(limpaProfundo);
  if (ehObj(o)) {
    const r: Obj = {};
    for (const [k, v] of Object.entries(o)) {
      if (chaveEhPessoal(k)) continue;
      r[k] = limpaProfundo(v);
    }
    return r;
  }
  if (typeof o === 'string' && EMAIL.test(o)) return '[removido]';
  return o;
}

/** Tira do corpo todo o data.buyer (e-mail, nome, documento, telefone, endereço), data.user, data.producer,
 *  afiliados e assinante, mais IP, e-mail, telefone, documento, endereço e nome próprio em qualquer nível, e todo hottok.
 *  Mantém product.name. Não altera o original. */
export function semDadosPessoais(payload: unknown): Record<string, unknown> {
  if (!ehObj(payload)) return {};
  const copia = limpaProfundo(payload) as Obj;
  if (ehObj(copia.data)) {
    for (const k of CAMPOS_TIRADOS_EM_DATA) delete copia.data[k];
  }
  return copia;
}

// ── produto ──
function idDoProduto(p: Obj): string | null {
  const id = p?.data?.product?.id ?? p?.data?.subscription?.product?.id ?? null;
  return id == null || id === '' ? null : String(id);
}

/** true = o evento é de um produto que esta rota trata. */
export function ehProdutoDoGabarito(payload: unknown): boolean {
  const id = ehObj(payload) ? idDoProduto(payload) : null;
  return id === PRODUTO_GABARITO || ehBump(id);
}

/** true = o corpo traz um produto e ele NÃO é do Gabarito (o Fichas usa a mesma conta Hotmart). */
export function ehProdutoDeFora(payload: unknown): boolean {
  const id = ehObj(payload) ? idDoProduto(payload) : null;
  return id !== null && id !== PRODUTO_GABARITO && !ehBump(id);
}

// ── status ──
const STATUS_DA_HOTMART: Record<string, StatusVenda> = {
  APPROVED: 'paid',
  COMPLETE: 'paid',
  REFUNDED: 'refunded',
  CHARGEBACK: 'chargeback',
  PROTEST: 'chargeback',
  BILLET_PRINTED: 'waiting_payment',
  WAITING_PAYMENT: 'waiting_payment',
  DELAYED: 'waiting_payment',
  // A Kiwify não tem valor próprio para "cancelado": ela repassa o texto cru do status. Aqui fica 'canceled'.
  CANCELED: 'canceled',
  EXPIRED: 'canceled',
};

/** O status vem do nome do evento (PURCHASE_APPROVED...); sem evento, do data.purchase.status. */
function statusDoEvento(p: Obj): StatusVenda | null {
  const evento = typeof p.event === 'string' ? p.event.trim().toUpperCase() : '';
  if (evento) {
    if (!evento.startsWith('PURCHASE_')) return null;   // SUBSCRIPTION_*, CLUB_*, SWITCH_PLAN: só auditoria
    return STATUS_DA_HOTMART[evento.slice('PURCHASE_'.length)] ?? null;
  }
  const s = p?.data?.purchase?.status;
  return typeof s === 'string' ? STATUS_DA_HOTMART[s.trim().toUpperCase()] ?? null : null;
}

// De quais status cada evento pode atualizar a linha que já existe (a linha nova nasce do insert).
//   paid: de nulo, waiting_payment, canceled ou paid (APPROVED reenviado depois de um reembolso não volta a paid)
//   refunded/chargeback: de qualquer status
//   waiting_payment: nunca atualiza (só o insert)
//   canceled: só de waiting_payment
export interface RegraDeUpdate { qualquer: boolean; de: StatusVenda[]; aceitaNulo: boolean }
export function regraDeUpdate(novo: StatusVenda): RegraDeUpdate | null {
  switch (novo) {
    case 'paid': return { qualquer: false, de: ['waiting_payment', 'canceled', 'paid'], aceitaNulo: true };
    case 'refunded':
    case 'chargeback': return { qualquer: true, de: [], aceitaNulo: true };
    case 'canceled': return { qualquer: false, de: ['waiting_payment'], aceitaNulo: false };
    default: return null;
  }
}

// ── sck → utm ──
// A página (gabaritosolar/index.html) monta o sck como [utm_source, utm_campaign, utm_medium, utm_content, utm_term].join('|').
// Com as macros do Meta, utm_campaign, utm_medium e utm_content são "nome|id", então o sck tem 8 partes:
//   FB | campanha | idCampanha | conjunto | idConjunto | ADn | idAnuncio | posicionamento
// A leitura vai da direita para a esquerda: o idAnuncio é o último campo só de dígitos cujo campo anterior
// (o nome do anúncio, que pode ter sufixo: "AD11 - historinha esposa") começa com AD<n>. O resto só entra com 8 partes exatas.
const NUM = /^\d+$/;
const NOME_AD = /^AD\d+/i;
type Utm = Partial<Pick<LinhaGabarito, 'utm_source' | 'utm_campaign' | 'utm_medium' | 'utm_content' | 'utm_term'>>;

function decodifica(sck: string): string {
  const mais = sck.replace(/\+/g, ' ');
  try { return decodeURIComponent(mais); } catch { return mais; }
}

export function utmDoSck(sck: unknown): Utm | null {
  if (typeof sck !== 'string' || !sck.trim()) return null;
  const p = decodifica(sck).split('|').map((x) => x.trim());
  let i = -1;
  for (let j = p.length - 1; j >= 1; j--) {
    if (NUM.test(p[j]) && NOME_AD.test(p[j - 1])) { i = j; break; }
  }
  if (i < 0) return null;
  const utm: Utm = { utm_content: `${p[i - 1]}|${p[i]}` };
  if (p.length === 8 && i === 6) {
    if (p[0]) utm.utm_source = p[0];
    if (p[1]) utm.utm_campaign = `${p[1]}|${p[2]}`;
    if (p[3]) utm.utm_medium = `${p[3]}|${p[4]}`;
    if (p[7]) utm.utm_term = p[7];
  } else if (p[0] === 'FB') {
    utm.utm_source = 'FB';
  }
  return utm;
}

// ── mapeador (puro): payload → linha de limpapro_events, ou null ──
function centavos(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export function mapearHotmartGabarito(payload: unknown): LinhaGabarito | null {
  if (!ehObj(payload) || !ehProdutoDoGabarito(payload)) return null;
  const status = statusDoEvento(payload);
  if (!status) return null;

  const compra: Obj = ehObj(payload.data?.purchase) ? payload.data.purchase : {};
  const transacao = compra.transaction == null ? '' : String(compra.transaction).trim();
  if (!transacao) return null;

  const idProduto = idDoProduto(payload);
  const bump = compra.order_bump?.is_order_bump === true || ehBump(idProduto);
  const pai = compra.order_bump?.parent_purchase_transaction ?? null;

  const linha: LinhaGabarito = {
    event_type: bump ? 'purchase_bump' : 'purchase',
    order_id: transacao,
    buyer_email: null,
    buyer_name: null,
    product_name: bump ? (ehBump(idProduto) ? BUMPS[idProduto] : 'Copia e Cola (Hotmart)') : 'Gabarito Solar (Hotmart)',
    status,
    amount_cents: centavos(compra.price?.value) ?? centavos(compra.full_price?.value),
    raw: { ...semDadosPessoais(payload), parent_purchase_transaction: pai == null ? null : String(pai) },
  };

  // Só entra utm quando o sck casa com o formato: o update de um evento sem sck (reembolso) não apaga a atribuição.
  const utm = utmDoSck(compra.origin?.sck);
  return utm ? { ...linha, ...utm } : linha;
}

// ── autenticação ──
const sha = (s: string): Buffer => crypto.createHash('sha256').update(s).digest();
const iguais = (a: string, b: string): boolean => crypto.timingSafeEqual(sha(a), sha(b));

function corpoComoObjeto(body: unknown): Obj | null {
  if (ehObj(body)) return body;
  if (typeof body === 'string') {
    try {
      const j = JSON.parse(body);
      return ehObj(j) ? j : null;
    } catch { return null; }
  }
  return null;
}

// ── handler ──
export async function hotmartGabaritoWebhook(req: Request, res: Response): Promise<void> {
  const chave = process.env.GABARITO_HOTMART_WEBHOOK_KEY;
  if (!chave) { res.status(503).json({ error: 'webhook não configurado' }); return; }

  const k = typeof req.query.k === 'string' ? req.query.k : '';
  if (!k || !iguais(k, chave)) { res.status(401).json({ error: 'não autorizado' }); return; }

  const hottokEsperado = process.env.HOTMART_HOTTOK;
  if (hottokEsperado) {
    const h = req.headers['x-hotmart-hottok'];
    const enviado = typeof h === 'string' ? h : '';
    if (!enviado || !iguais(enviado, hottokEsperado)) { res.status(401).json({ error: 'não autorizado' }); return; }
  }

  const corpo = corpoComoObjeto(req.body);
  if (!corpo) { res.status(400).json({ error: 'json inválido' }); return; }

  // Produto de fora (Fichas na Mão, mesma conta): não é nosso, não grava nada.
  if (ehProdutoDeFora(corpo)) { res.status(200).json({ ignorado: true }); return; }

  const limpo = semDadosPessoais(corpo);

  // Auditoria ANTES do mapeamento, já sem dados pessoais. Sem 'type' no topo: o trigger de webhook_debug
  // (wa_registrar_mensagem) só olha payload->>'type' = 'ReceivedCallback'.
  try {
    await supabase.from('webhook_debug').insert({
      payload: { _route: '/webhook/hotmart-gabarito', event: limpo.event ?? null, hotmart: limpo },
    });
  } catch (err) {
    console.error('[hotmart-gabarito] audit log falhou:', (err as Error)?.message);
  }

  let avisar: number | null | undefined;   // definido só quando o produto principal passou a paid agora
  try {
    const linha = mapearHotmartGabarito(corpo);
    if (!linha) { res.status(200).json({ ok: true, registrado: 'debug' }); return; }

    // Escritas atômicas, sem leitura antes: (a) cria a linha se não existe; (b) atualiza só quando a regra do
    // status permite. Assim dois eventos simultâneos ou fora de ordem nunca rebaixam uma venda paga.
    // O aviso vale para o produto principal que PASSA a paid: o insert já paid devolve a linha criada (RETURNING; no
    // conflito não devolve nada) e a transição é um UPDATE com filtro "status não é paid" e RETURNING. Só um dos eventos
    // simultâneos vence a linha, então não há dois avisos.
    const principal = linha.event_type === 'purchase' && idDoProduto(corpo) === PRODUTO_GABARITO;
    const candidata = principal && linha.status === 'paid';

    const insercao = supabase.from('limpapro_events').upsert(linha, { onConflict: 'order_id', ignoreDuplicates: true });
    const { data: inseridas, error: eIns } = candidata ? await insercao.select('order_id') : await insercao;
    if (eIns) throw new Error(eIns.message);
    let passouAPaid = candidata && Array.isArray(inseridas) && inseridas.length > 0;

    const regra = regraDeUpdate(linha.status);
    if (regra) {
      const { event_type: _t, order_id: _o, buyer_email: _e, buyer_name: _n, product_name: _p, amount_cents, ...resto } = linha;
      const mudanca: Record<string, unknown> = { ...resto };
      if (linha.status === 'paid' && amount_cents != null) mudanca.amount_cents = amount_cents;

      if (candidata && !passouAPaid) {
        // Transição: só quem vem de nulo, waiting_payment ou canceled. Reembolso e chargeback não voltam a paid.
        const { data: viraram, error: eTr } = await supabase.from('limpapro_events').update(mudanca)
          .eq('order_id', linha.order_id)
          .or(`status.is.null,status.in.(${regra.de.filter((s) => s !== 'paid').join(',')})`)
          .select('order_id');
        if (eTr) throw new Error(eTr.message);
        passouAPaid = Array.isArray(viraram) && viraram.length > 0;
      }

      // Refresh (paid para paid): atualiza utm e valor sem avisar. Já foi feito se a linha acabou de nascer ou de virar paid.
      if (!passouAPaid) {
        let q = supabase.from('limpapro_events').update(mudanca).eq('order_id', linha.order_id);
        if (!regra.qualquer) {
          q = regra.aceitaNulo
            ? q.or(`status.is.null,status.in.(${regra.de.join(',')})`)
            : q.in('status', regra.de);
        }
        const { error: eUp } = await q;
        if (eUp) throw new Error(eUp.message);
      }
    }
    res.status(200).json({ ok: true });
    if (passouAPaid) avisar = linha.amount_cents;
  } catch (err) {
    console.error('[hotmart-gabarito] persistência falhou (corpo limpo em webhook_debug):', (err as Error)?.message);
    // 500 de propósito: a Hotmart reenvia, e o upsert por order_id é idempotente. Perder a venda é pior que repetir.
    res.status(500).json({ error: 'falha ao gravar' });
    return;
  }

  // Depois de responder à Hotmart, sem segurar a resposta: na Vercel vai para o waitUntil; fora dela (testes, local) aguarda.
  // `avisarVendaGabarito` não lança, e o try/catch cobre qualquer surpresa: erro aqui nunca muda a resposta nem a gravação.
  if (avisar !== undefined) {
    try {
      const envio = avisarVendaGabarito(avisar);
      if (!emSegundoPlano(envio, 'aviso-venda-gabarito')) await envio;
    } catch (err) {
      console.error('[hotmart-gabarito] aviso de venda falhou:', (err as Error)?.message);
    }
  }
}
