import { Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { supabase } from '../utils/supabase';
import { verificarWhatsapp } from '../services/nexus/verificaWhatsapp';

// Pedido de preço de PRODUTO da NEXUS Importações (link da bio, porta "Produtos" do /nexus/interesse).
// Fase 1 (dono, 14/12/2026): ainda não há preço. A pessoa escolhe a quantidade de cada peça e deixa nome e
// WhatsApp; a equipe manda o preço à mão. SÓ GRAVA: nenhuma mensagem de WhatsApp, nenhum card, nenhum evento
// no Meta. A única saída é a consulta "esse número tem WhatsApp?" (services/nexus/verificaWhatsapp.ts).
// Banco: PRINCIPAL do SolarDoc, tabela nexus_produto_interesse, escrita pela função nexus_produto_gravar
// (MIGRATION_nexus_produto_interesse.sql; upsert por telefone + produto, só a service role executa).
// Leitura no /admin (hub NEXUS Instagram, aba Produtos): listarProdutosAdmin.
//
// Produto e peça vêm por slug (^[a-z0-9_]{2,30}$): produto novo entra só na página, sem deploy da API.
// Preço e forma de pagamento estão previstos e desligados: `pagamento` é aceito (pix, debito, credito) e
// gravado quando vier; a página da fase 1 não manda.

const TABELA = 'nexus_produto_interesse';
const SLUG = /^[a-z0-9_]{2,30}$/;
const MAX_PECAS = 12;
const MAX_QTD = 99;
const PAGAMENTOS = new Set(['pix', 'debito', 'credito']);
const UTM_CHAVES = ['source', 'medium', 'campaign', 'content', 'term'] as const;
const RE_TELEFONE_TESTE = /^5534900000\d{2,3}$/;
const ERRO_SALVAR = 'Não deu para salvar agora. Tente de novo em instantes.';
const PAGINA = 1000;
const TETO_ADMIN = 5000;

// Cadastro público: 10 por minuto por IP (o `trust proxy` do app.ts dá o IP real). Contador próprio,
// separado do cadastro dos carros.
export const nexusProdutoLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: { ok: false, erro: 'Muitas tentativas. Espere um minuto e tente de novo.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const soDigitos = (s: string) => (s || '').replace(/\D/g, '');
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const txt = (v: unknown, max: number): string | null => str(v).trim().slice(0, max) || null;

function erro(res: Response, frase: string): void {
  res.status(400).json({ ok: false, erro: frase });
}

function utmDe(v: unknown): Record<string, string> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const k of UTM_CHAVES) {
    const s = txt(o[k], 200);
    if (s) out[k] = s;
  }
  return Object.keys(out).length ? out : null;
}

/** { peca: qtd } com slug válido e inteiro de 0 a 99. Peça com 0 sai. Qualquer coisa fora disso = null. */
export function itensDe(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const entradas = Object.entries(v as Record<string, unknown>);
  if (entradas.length === 0 || entradas.length > MAX_PECAS) return null;
  const out: Record<string, number> = {};
  for (const [peca, qtd] of entradas) {
    if (!SLUG.test(peca)) return null;
    if (typeof qtd !== 'number' || !Number.isInteger(qtd) || qtd < 0 || qtd > MAX_QTD) return null;
    if (qtd > 0) out[peca] = qtd;
  }
  return out;
}

export async function cadastrarPedidoProduto(req: Request, res: Response): Promise<void> {
  const b = (req.body || {}) as Record<string, unknown>;

  // Honeypot: robô preenche, gente não vê. Responde como se tivesse dado certo, sem gravar.
  const armadilha = typeof b.site === 'string' ? b.site.trim() !== '' : Boolean(b.site);
  if (armadilha) { res.json({ ok: true }); return; }

  const produto = str(b.produto).trim();
  if (!SLUG.test(produto)) return erro(res, 'Escolha o produto.');

  const itens = itensDe(b.itens);
  if (!itens) return erro(res, 'Confira as quantidades.');
  const unidades = Object.values(itens).reduce((s, n) => s + n, 0);
  if (unidades < 1) return erro(res, 'Escolha pelo menos 1 unidade.');

  const nome = str(b.nome).trim().replace(/\s+/g, ' ');
  if (nome.length < 2 || nome.length > 80) return erro(res, 'Informe seu nome, de 2 a 80 letras.');

  const telefone = soDigitos(str(b.telefone));
  if (telefone.length < 12 || telefone.length > 13 || !telefone.startsWith('55')) {
    return erro(res, 'Confira o WhatsApp, com DDD.');
  }

  const pagamentoBruto = str(b.pagamento).trim();
  if (pagamentoBruto !== '' && !PAGAMENTOS.has(pagamentoBruto)) return erro(res, 'Escolha a forma de pagamento.');
  const pagamento = pagamentoBruto || null;

  const nota = txt(b.nota, 250);
  const origem = txt(b.origem, 60);
  const utm = utmDe(b.utm);
  const teste = RE_TELEFONE_TESTE.test(telefone);

  // Telefone de teste (faixa fictícia) nunca consulta.
  const { whatsappOk, aviso } = teste
    ? { whatsappOk: null, aviso: undefined }
    : await verificarWhatsapp(telefone, { tabela: TABELA });

  try {
    const { error } = await supabase.rpc('nexus_produto_gravar', {
      p_produto: produto,
      p_itens: itens,
      p_unidades: unidades,
      p_nome: nome,
      p_telefone: telefone,
      p_nota: nota,
      p_pagamento: pagamento,
      p_origem: origem,
      p_utm: utm,
      p_teste: teste,
      p_whatsapp_ok: whatsappOk,
    });
    if (error) throw error;
    // A resposta pública não revela se o telefone já tinha pedido. O aviso só vem quando o número NÃO tem WhatsApp.
    res.json({ ok: true, ...(aviso ? { aviso } : {}) });
  } catch (err: any) {
    console.error('[nexus-produto]', err?.code, err?.message);
    res.status(500).json({ ok: false, erro: ERRO_SALVAR });
  }
}

interface LinhaPedido {
  produto: string;
  itens: Record<string, number> | null;
  unidades: number | null;
}

/** Soma por produto: pedidos e unidades por peça. Exportada para teste. */
export function somarPorProduto(linhas: LinhaPedido[]): Record<string, { pedidos: number; unidades: number; pecas: Record<string, number> }> {
  const out: Record<string, { pedidos: number; unidades: number; pecas: Record<string, number> }> = {};
  for (const l of linhas) {
    const p = (out[l.produto] ||= { pedidos: 0, unidades: 0, pecas: {} });
    p.pedidos += 1;
    for (const [peca, qtd] of Object.entries(l.itens || {})) {
      const n = Number(qtd) || 0;
      p.pecas[peca] = (p.pecas[peca] || 0) + n;
      p.unidades += n;
    }
  }
  return out;
}

// Leitura do /admin (hub NEXUS Instagram, aba Produtos). O roteador põe authMiddleware e adminMiddleware antes.
export async function listarProdutosAdmin(req: Request, res: Response): Promise<void> {
  try {
    const comTeste = String(req.query?.teste ?? '') === '1';
    const itens: LinhaPedido[] = [];
    for (let ini = 0; itens.length < TETO_ADMIN; ini += PAGINA) {
      let q = supabase
        .from(TABELA)
        .select('*')
        .order('atualizado_em', { ascending: false })
        .order('id', { ascending: false })
        .range(ini, ini + PAGINA - 1);
      if (!comTeste) q = q.eq('teste', false);
      const { data, error } = await q;
      if (error) throw error;
      const pagina = (data ?? []) as LinhaPedido[];
      itens.push(...pagina);
      if (pagina.length < PAGINA) break;
    }
    res.json({ ok: true, itens, somas: somarPorProduto(itens) });
  } catch (err: any) {
    console.error('[nexus-produto]', err?.code, err?.message);
    res.status(500).json({ ok: false, erro: 'Não deu para carregar a lista agora.' });
  }
}
