// ───────────────────────────────────────────────────────────────────────────
// ROTAS DO FICHAS NA MÃO NO ADMIN (08/12/2026): resumo, funil e vendas da Hotmart (euro) mais a medição do site. Só leitura.
// Montado em routes/admin.ts em /fichas, DEPOIS do authMiddleware e do adminMiddleware que o router já aplica.
// A conta mora em services/fichas/; o formato das respostas está em services/fichas/fichasTipos.ts.
// ───────────────────────────────────────────────────────────────────────────
import { Router, Request, Response } from 'express';
import { logger } from '../utils/logger';
import { lerPublicoFichas } from '../services/fichas/fichasPublico';
import { lerAcessosFichas } from '../services/fichas/fichasAcessos';
import { lerFunilFichas, lerResumoFichas, lerVendasFichas, limiteValido } from '../services/fichas/fichasPainel';

const router = Router();

// O detalhe do erro vai para o log; quem chama só recebe uma mensagem genérica.
function falhou(res: Response, rota: string, err: unknown, codigo = 'fichas_indisponivel'): void {
  logger.error('admin-fichas', `falha em /admin/fichas/${rota}`, err);
  res.status(500).json({ error: codigo });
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

// Quem comprou e já entrou no app (fichas.aioros.app). Sem a função do app, responde 200 com disponivel: false.
router.get('/acessos', async (req: Request, res: Response): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await lerAcessosFichas(String(req.query.period || '7dias')));
  } catch (err) { falhou(res, 'acessos', err); }
});

// O público dos anúncios (gênero, idade, região, posicionamento), direto da Meta. Token sem acesso ou Meta fora: 500 genérico.
router.get('/publico', async (req: Request, res: Response): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await lerPublicoFichas(String(req.query.period || '7dias')));
  } catch (err) { falhou(res, 'publico', err, 'publico_indisponivel'); }
});

export default router;
