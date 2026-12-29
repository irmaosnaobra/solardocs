import { Request, Response } from 'express';
import Stripe from 'stripe';
import { ofertaAnual, aceitarAnual } from '../services/upsellAnual';
import { resumoDoErro } from '../services/upsellAnualRegras';
import { anualPixLigado } from '../services/anualPixRegras';

const stripe = new Stripe((process.env.STRIPE_SECRET_KEY || '').trim());

export async function ofertaAnualHandler(req: Request, res: Response): Promise<void> {
  const cartao = await ofertaAnual(stripe, req.userId);
  // Quem não assina no cartão pode ser do Pix. Em qualquer outro caso, e com a chave do Pix desligada, a resposta é a do cartão.
  if (!cartao.elegivel && (cartao.motivo === 'sem_assinatura_cartao' || cartao.motivo === 'desligado') && anualPixLigado()) {
    const { ofertaPix } = await import('../services/anualPixOferta');
    const pix = await ofertaPix(stripe, req.userId);
    // 'desligado' = o Pix não está aberto para esta conta: para ela nada muda.
    if (pix.elegivel || pix.motivo !== 'desligado') { res.json(pix); return; }
  }
  res.json(cartao);
}

export async function aceitarAnualHandler(req: Request, res: Response): Promise<void> {
  try {
    const corpo = (req.body ?? {}) as { valorVisto?: unknown; tentativa?: unknown; prorataEm?: unknown };
    const r = await aceitarAnual(stripe, req.userId, corpo.valorVisto, corpo.tentativa, corpo.prorataEm);
    res.status(r.status).json(r.body);
  } catch (err) {
    console.error('[upsell-anual] aceitar falhou:', resumoDoErro(err));
    // Não dá para saber se a cobrança saiu.
    res.status(503).json({ error: 'nao_confirmado', message: 'Não consegui confirmar a troca. Atualize a página antes de tentar de novo.' });
  }
}
