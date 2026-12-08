// ───────────────────────────────────────────────────────────────────────────
// ROTAS DO FICHAS NA MÃO NO ADMIN (08/12/2026): resumo, funil e vendas da Hotmart (euro) mais a medição do site. Só leitura.
// Montado em routes/admin.ts em /fichas, DEPOIS do authMiddleware e do adminMiddleware que o router já aplica.
// A conta mora em services/fichas/; o formato das respostas está em services/fichas/fichasTipos.ts.
// ───────────────────────────────────────────────────────────────────────────
import { Router, Request, Response } from 'express';
import { logger } from '../utils/logger';
import { lerFunilFichas, lerResumoFichas, lerVendasFichas, limiteValido } from '../services/fichas/fichasPainel';

const router = Router();

// O detalhe do erro vai para o log; quem chama só recebe uma mensagem genérica.
function falhou(res: Response, rota: string, err: unknown): void {
  logger.error('admin-fichas', `falha em /admin/fichas/${rota}`, err);
  res.status(500).json({ error: 'fichas_indisponivel' });
}

router.get('/resumo', async (req: Request, res: Response): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await lerResumoFichas(String(req.query.period || '7dias')));
  } catch (err) { falhou(res, 'resumo', err); }
});

router.get('/funil', async (req: Request, res: Response): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await lerFunilFichas(String(req.query.period || '7dias')));
  } catch (err) { falhou(res, 'funil', err); }
});

router.get('/vendas', async (req: Request, res: Response): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await lerVendasFichas(String(req.query.period || '7dias'), limiteValido(req.query.limite)));
  } catch (err) { falhou(res, 'vendas', err); }
});

export default router;
