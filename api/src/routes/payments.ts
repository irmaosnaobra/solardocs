import { Router } from 'express';
import { createCheckout, createPublicCheckout, stripeWebhook, getCheckoutInfo, createBillingPortal, getCupomInfo, getPixCheckoutInfo, getPixUrl } from '../controllers/paymentsController';
import {
  criarPixRecorrenteHandler, statusPixRecorrenteHandler, cancelarPixRecorrenteHandler, asaasWebhookHandler,
  criarPixPublicoHandler, statusPixPublicoHandler, criarPixAvulsoPublicoHandler, statusPixAvulsoPublicoHandler, leadLpPublicoHandler,
} from '../controllers/asaasPixController';
import { ofertaAnualHandler, aceitarAnualHandler } from '../controllers/upsellAnualController';
import { criarAnualPixHandler, statusAnualPixHandler } from '../controllers/anualPixController';
import { authMiddleware } from '../middleware/auth';
import { pixStatusPublicoLimiter } from '../middleware/rateLimiter';
import { pixPublicoRateLimit, pixAvulsoRateLimit, pixLeadLpRateLimit } from '../middleware/pixPublicoRateLimit';

const router = Router();

router.post('/public-checkout', createPublicCheckout); // sem auth — LP → Stripe antes do cadastro
router.post('/create-checkout', authMiddleware, createCheckout);
router.post('/billing-portal', authMiddleware, createBillingPortal);
// Upsell do anual para quem já assina o mensal no cartão: troca na mesma assinatura, pagando a diferença.
router.get('/anual/oferta', authMiddleware, ofertaAnualHandler);
router.post('/anual/aceitar', authMiddleware, aceitarAnualHandler);
// O mesmo anual para quem paga por Pix: cobrança avulsa do Asaas, 12 meses.
router.post('/anual/pix', authMiddleware, criarAnualPixHandler);
router.get('/anual/pix/:cobrancaId', authMiddleware, statusAnualPixHandler);
router.post('/webhook', stripeWebhook); // sem auth — assinado pelo Stripe
router.get('/checkout-info/:sessionId', getCheckoutInfo); // sem auth — retorna só email+plano
router.get('/cupom/:codigo', getCupomInfo); // sem auth — a tela /assinar mostra o preço do 1º mês
router.get('/pix-url', getPixUrl); // sem auth — só { url } do checkout Pix da Kiwify (https) ou null; o /pix do dashboard redireciona para ela
router.get('/pix-checkout', getPixCheckoutInfo); // sem auth — a tela /quase-la oferece o Pix a quem voltou do Stripe

// Pix RECORRENTE (Asaas). Fica fora de /payments/webhook de propósito: aquele
// prefixo recebe express.raw pro Stripe, e o Asaas manda JSON comum.
router.post('/pix-recorrente', authMiddleware, criarPixRecorrenteHandler);
router.get('/pix-recorrente', authMiddleware, statusPixRecorrenteHandler);
router.post('/pix-recorrente/cancelar', authMiddleware, cancelarPixRecorrenteHandler);

// SEM login: quem abandonou o checkout da Stripe cai direto na tela de Pix e
// paga ali, antes de ter conta. Rate-limit porque é a única rota aberta que
// cria cobrança de verdade no gateway, e trava de ambiente (PIX_PUBLICO_ATIVO)
// dentro do handler — sem a variável, responde 503 e ninguém entra por aqui.
router.post('/pix-recorrente/publico', pixPublicoRateLimit, criarPixPublicoHandler);
// A tela consulta a cada 3 s: fora do limite geral (rateLimiter.ts), com teto próprio por IP.
router.get('/pix-recorrente/publico/:id', pixStatusPublicoLimiter, statusPixPublicoHandler);
// O WhatsApp da LP ANTES do "Gerar" (abandono). Mesmos números do rate limit de pagamento (5 por hora por IP), em balde próprio para não gastar o do /publico.
router.post('/pix-recorrente/lead-lp', pixLeadLpRateLimit, leadLpPublicoHandler);
// Pix AVULSO do quiz e da LP (código copia e cola de R$ 67, sem CPF). Balde de rate limit próprio (10/h por IP); trava PIX_AVULSO_FUNIL no handler.
router.post('/pix-avulso/publico', pixAvulsoRateLimit, criarPixAvulsoPublicoHandler);
router.get('/pix-avulso/publico/:id', statusPixAvulsoPublicoHandler);
router.post('/asaas/webhook', asaasWebhookHandler); // sem auth — validado pelo header asaas-access-token

export default router;
