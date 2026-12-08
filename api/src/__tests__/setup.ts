process.env.SUPABASE_URL = 'http://localhost:54321';
process.env.SUPABASE_SERVICE_KEY = 'test-service-key';
process.env.JWT_SECRET = 'test-secret';
process.env.ANTHROPIC_API_KEY = 'test-key';
process.env.STRIPE_SECRET_KEY = 'sk_test_placeholder';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_placeholder';
process.env.CORS_ORIGIN = 'http://localhost:3000';
process.env.RESEND_API_KEY = 're_test_placeholder'; // mailer/dunningService instanciam Resend no import
process.env.CRON_SECRET = 'falso-cron-secret-de-teste-0000'; // verifyCronSecret é env-only (sem fallback hardcoded)
process.env.JORNADA_FINALIZADAS_OFF = '1'; // venda finalizada tem teste próprio (jornadaFinalizadas.test.ts), que liga a regra; nos outros a regra antiga vale
// Aviso curto de venda (09/12/2026): sem as 5 linhas do resumo (que varre a Stripe pela rede) e sem os 3 s entre os números.
// Os testes do aviso ligam o que precisam (avisoVendaCurto.test.ts, avisoVendaResumo.test.ts, vendaAviso.test.ts).
process.env.VENDA_AVISO_RESUMO = 'off';
process.env.VENDA_AVISO_INTERVALO_MS = '0';
