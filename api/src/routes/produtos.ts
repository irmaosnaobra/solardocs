import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth';
import { acessos } from '../services/produtos/acessos';
import { PRODUTOS } from '../services/produtos/catalogo';
import { supabase } from '../utils/supabase';
import { noBastidor } from '../services/produtos/bastidor';
import { criarPixProdutoHandler, statusPixProdutoHandler, cpfPixProdutoHandler } from '../controllers/produtoPixController';
import { ofertaHandler, estadoHandler, comprarHandler, cancelarHandler } from '../controllers/adicionaisController';
import { estadoPacoteHandler, vistoPacoteHandler, recusarPacoteHandler, pixPacoteHandler } from '../controllers/pacoteController';

const router = Router();

// Público, ANTES do login: a tela /assinar precisa saber se o bump existe e quanto custa antes de a pessoa ter conta.
router.get('/adicionais/oferta', ofertaHandler);

router.use(authMiddleware);

/**
 * GET /produtos/acessos — o que esta pessoa pode usar.
 *
 * Uma chamada só, no carregamento do app. A tela não decide nada sozinha: se
 * este endpoint não responder, o cadeado aparece — errar pro lado de trancar é
 * recuperável (a pessoa recarrega), errar pro lado de abrir entrega produto de
 * graça e não tem volta.
 */
router.get('/acessos', async (req: Request, res: Response): Promise<void> => {
  try {
    const a = await acessos(req.userId);
  // O e-mail vai junto pra tela pré-preencher o checkout da Kiwify. Compra feita
  // com e-mail diferente do da conta cria um usuário SEPARADO — a pessoa paga,
  // o acesso é liberado, e ela não vê nada na conta em que estava logada.
    const { data: u } = await supabase.from('users').select('email').eq('id', req.userId).single();
    res.json({
    email: u?.email ?? null,
    // Loja em lançamento restrito: quem está fora não vê os itens novos no menu
    // nem cadeado nas ferramentas que já eram grátis.
    bastidor: noBastidor(u?.email),
    plano: a.plano,
    assinante: a.assinante,
    is_admin: a.isAdmin,
    produtos: Array.from(a.produtos),
    origem: a.origem,
    catalogo: PRODUTOS.map((p) => ({
      id: p.id, nome: p.nome, tipo: p.tipo, preco: p.preco,
      na_assinatura: p.naAssinatura, rota: p.rota,
    })),
    });
  } catch (err) {
    // Responde um payload SEGURO em vez de 500: sem produtos e fora do bastidor,
    // que é exatamente o estado "nada mudou" — a plataforma segue como sempre foi
    // pra quem já usa, em vez de a tela travar num erro.
    console.error('[produtos/acessos] falhou:', err);
    res.json({
      email: null, plano: 'free', assinante: false, is_admin: false,
      bastidor: false, produtos: [], origem: {}, catalogo: [],
    });
  }
});

// Pacote de ferramentas: Pix único, só para assinante pago. Atrás de PACOTE_FERRAMENTAS_LIGADO.
router.get('/pacote', estadoPacoteHandler);
router.post('/pacote/visto', vistoPacoteHandler);
router.post('/pacote/recusar', recusarPacoteHandler);
router.post('/pacote/pix', pixPacoteHandler);

// Compra por Pix dentro do app (cobranca do Asaas no CPF da pessoa). O webhook do Asaas libera; a tela tambem consulta.
router.post('/pix', criarPixProdutoHandler);
router.get('/pix/:cobrancaId', statusPixProdutoHandler);
router.get('/cpf', cpfPixProdutoHandler);

// Adicionais mensais (R$ 17 cada, ou as 4 por R$ 40): cartão ou Pix automático. Atrás de ADICIONAIS_MENSAIS.
router.get('/adicional', estadoHandler);
router.post('/adicional', comprarHandler);
router.post('/adicional/cancelar', cancelarHandler);

export default router;
