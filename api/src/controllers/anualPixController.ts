import { Request, Response } from 'express';
import Stripe from 'stripe';
import { criarAnualPix, statusAnualPix } from '../services/anualPixCobranca';
import { logDoAnualPix } from '../services/anualPixEstado';

const stripe = new Stripe((process.env.STRIPE_SECRET_KEY || '').trim());

/** POST /payments/anual/pix. Corpo: { cpfCnpj }, só quando a oferta pediu. Qualquer outro campo é ignorado. */
export async function criarAnualPixHandler(req: Request, res: Response): Promise<void> {
  const r = await criarAnualPix(stripe, req.userId, (req.body as { cpfCnpj?: unknown } | undefined)?.cpfCnpj);
  switch (r.tipo) {
    case 'pendente': {
      const { tipo, ...codigo } = r;
      res.json({ status: tipo, ...codigo });
      return;
    }
    case 'pago': res.json({ status: 'pago', cobrancaId: r.cobrancaId, acessoAte: r.acessoAte }); return;
    case 'documento_invalido': res.status(400).json({ error: 'documento_invalido' }); return;
    case 'nao_elegivel': res.status(409).json({ error: 'nao_elegivel', motivo: r.motivo }); return;
    case 'em_andamento': res.status(409).json({ error: 'em_andamento' }); return;
    default: res.status(503).json({ error: 'pix_indisponivel' });
  }
}

/** GET /payments/anual/pix/:cobrancaId. A mesma resposta para id que não existe e id de outra pessoa. */
export async function statusAnualPixHandler(req: Request, res: Response): Promise<void> {
  try {
    const r = await statusAnualPix(req.userId, String(req.params.cobrancaId ?? ''));
    if (r) res.json(r);
    else res.status(404).json({ error: 'nao_encontrada' });
  } catch (err) {
    logDoAnualPix('status', err);
    res.status(503).json({ error: 'pix_indisponivel' });
  }
}
