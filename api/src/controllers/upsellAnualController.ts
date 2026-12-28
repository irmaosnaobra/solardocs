import { Request, Response } from 'express';
import Stripe from 'stripe';
import { ofertaAnual, aceitarAnual } from '../services/upsellAnual';
import { resumoDoErro } from '../services/upsellAnualRegras';

const stripe = new Stripe((process.env.STRIPE_SECRET_KEY || '').trim());

export async function ofertaAnualHandler(req: Request, res: Response): Promise<void> {
  res.json(await ofertaAnual(stripe, req.userId));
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
