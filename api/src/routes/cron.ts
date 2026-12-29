import { Router, Request, Response } from 'express';
import { cleanupProDocuments } from '../controllers/documentsController';
import { runMonthlyReset } from '../services/planService';
import { runFollowupCnpj, blastFollowupDay1, stampFollowupStarted, runNoContractsEmailReminder, runCheckoutAbandonRecovery, recoverOrphanCheckouts, runUpgradeNudge, recoverAbandonedCheckouts } from '../services/followupService';
import { reDrivePendingPurchases } from '../services/salesLedger';
import { dispararPesquisaSatisfacao, listarMelhoresClientes, textoPesquisa } from '../services/pesquisaSatisfacao';
import { runLinhaSaudeMonitor } from '../services/agents/whatsapp/linhaSaudeMonitor';
import { runCarlaRetomada } from '../services/agents/sdr/carlaRetomada';
import { dentroDaJanelaDiurna } from '../services/agents/whatsapp/lineThrottle';
import { dentroDoTetoCarla } from '../services/agents/whatsapp/carlaThrottle';
import { runPixVipReminder } from '../services/agents/whatsapp/pixVipReminderService';
import { rodarAtivacaoPosVenda } from '../services/solardoc/ativacaoPosVenda';
import { rodarRecepcaoWhatsApp, rodarRecepcaoEmail } from '../services/solardoc/recepcaoNovoUsuario';
import { rodarEmailRetomada, contarEmailRetomada } from '../services/solardoc/emailRetomada';
import { runConfiancaNutricao } from '../services/confiancaService';
import { runConfiancaWhatsApp } from '../services/confiancaWhatsAppService';
import { runLimpaproRecoveryConsumer, runLimpaproRecoverySeeds, seedLimpaproRecoveryBacklog, seedLimpaproCupomBacklog, seedLimpaproFechamentoBacklog, seedLimpaproGrupoBacklog, enviarOpenerTeste } from '../services/agents/whatsapp/limpaproRecoveryService';
import { pollBiaRecuperacao } from '../services/agents/whatsapp/biaInboundService';
import { getInsights } from '../services/insightsService';
import { processMessageQueue } from '../services/agents/whatsapp/whatsappAgentService';
import { retryCardsPendentes } from '../services/agents/sdr/sdrAgentService';
import { entregarTriagensParadas } from '../services/io/recepcaoIo';
import { pollRecepcaoIo } from '../services/io/recepcaoIoPoll';
import { pollZapiMessagesIO, cleanupPerdidosAntigos, cleanupMessageDedup } from '../services/agents/sdr/sdrIoPolling';
import { runAvisosTick } from '../services/io/avisosTickService';
import { agendarEmLote, moverEmLote, conferirLote, loteEncerrado, TIPOS_DO_LOTE } from '../services/io/agendaEmLote';
import { runSentinelaVacuo } from '../services/io/sentinelaVacuo';
import { runPlacarGiovanna } from '../services/io/placarGiovanna';
import { runSolarRelatorioSemanalTick, sondarTravaDoRelatorio } from '../services/io/solarRelatorioSemanal';
import { runProspeccaoApifyTick } from '../services/io/prospeccaoApifyService';
import { rodarPausaHumanaTick } from '../services/agents/whatsapp/pausaHumanaTick';
import { runBlastRespostas } from '../services/io/blastRespostas';
import { runZapiHealthCheck } from '../services/io/zapiHealthMonitor';
import { runSondaDocumentos } from '../services/documentos/sondaDocumentos';
import { drainIgQueue, refreshIgToken } from '../services/instagram/igEngine';
import { varrerComentariosFacebook } from '../services/instagram/fbComentarios';
import { varrerInboxFacebook } from '../services/instagram/fbMensagens';
import { runEntradaIoDigest } from '../services/io/entradaIoDigest';
import { normalizarCidadesRecentes } from '../services/io/normalizarCidadesRecentes';
import { runSementeTick, publicoSemente, bolhasSemente } from '../services/io/sementeSolarService';
import { runEletropostoAgendaTick } from '../services/io/eletropostoAgenda';
import { varrerOrcamentosNovos } from '../services/gerador/orcamentoGrupo';
import { varrerVendasNovas, type ResultadoVenda } from '../services/gerador/vendaGrupo';
import { runEletropostoRespostasTick } from '../services/io/eletropostoRespostas';
import { runEletropostoCobraSimTick } from '../services/io/eletropostoCobraSim';
import { runEletropostoRetornoTick } from '../services/io/eletropostoRetorno';
import { runEletropostoNaoAtendidoFupTick } from '../services/io/eletropostoNaoAtendidoFup';
import { runEletropostoReagendaAutoTick } from '../services/io/eletropostoReagendaAuto';
import { runEletropostoCardPingTick } from '../services/io/eletropostoCardPing';
import { runEletropostoAlerta10minTick } from '../services/io/eletropostoAlerta10min';
import { runLembreteFollowupTick } from '../services/io/lembreteFollowupService';
import { runReagendaSolarTick } from '../services/agenda/reagendaSolarNaoAtendido';
import { runEletropostoEstudoTick } from '../services/io/eletropostoEstudo';
import { runEletropostoTopPontosTick, respostaPublicaDoTop } from '../services/io/eletropostoTopPontos';
import { runEletropostoIgConviteTick, publicoIgConvite, bolhaConviteLP } from '../services/io/eletropostoIgConvite';
import { runEletropostoPonteTick } from '../services/io/eletropostoPonteConsultor';
import { runSolarBoasVindasTick, runSolarQuizLeadsTick } from '../services/io/solarBoasVindas';
import { runSolardocQuizDesistenciaTick } from '../services/solardoc/desistenciaQuizTick';
import { runQuizRecuperacaoTick } from '../services/solardoc/recuperacaoCarla';
import { runRetomadaUsuariosTick } from '../services/solardoc/retomadaUsuarios';
import { runJornadaMensagensTick } from '../services/io/jornadaMensagensTick';
import { runPesquisasTick } from '../services/pesquisa';
import { runSolarAgenteQuizTick } from '../services/io/solarAgenteQuiz';
import { rodarInvestidorAgente, previaInvestidorAgente, definirChaveDesligar } from '../services/io/investidorAgente';
import { runSolarRespostasTick } from '../services/io/solarRespostas';
import { runSolarAgendaGiovannaTick } from '../services/io/solarAgendaGiovanna';
import { enviarReagendarDiario } from '../services/agenda/reagendarDigest';
import { enviarAgendaProxima } from '../services/agenda/agendaProximaDigest';
import { syncLeadsMeta, realinharAgendamentosLeadMeta } from '../services/agenda/leadsMetaService';
import { syncSocialWindsor } from '../services/agenda/socialWindsorService';
import { coletaDiariaIg } from '../services/instagram/igMedidor';
import { resumoDiarioHaters } from '../services/instagram/igComentarioClasses';
import { rodadaPendentesIg } from '../services/instagram/igAvisos';
import { runDunning } from '../services/dunningService';
import { runDisputeWatch, preverDefesa } from '../services/disputeWatcher';
import { syncStripePlans } from '../services/stripeSyncService';
import { runWinback } from '../services/winbackService';
import { runCapiLeads } from '../services/agenda/capiLeadsService';
import { runCapiLeadQualificado } from '../services/agenda/capiLeadQualificadoService';
import { runClientesQuentes } from '../services/meta/clientesQuentes';
import { runClientesAtivosSolardoc } from '../services/meta/clientesAtivosSolardoc';
import { medirQualidadeSemanal, conferirMetaVsBanco } from '../services/meta/medidorQualidade';
import { runCapiCardNovo } from '../services/meta/capiCardNovo';
import { runInventoryLowStockAlert } from '../services/inventoryAlertService';
import { logger } from '../utils/logger';
import { slotDoSegredo, deveAvisarSlot } from '../utils/cronSegredo';
import { supabaseGerador } from '../utils/supabaseGerador';
import { sendWhatsApp } from '../services/agents/zapiClient';
import { supabase } from '../utils/supabase';
import { avisarTrocaDeEstado } from '../services/io/prospeccaoEstadoAviso';
import { rodarAvisosProspeccao } from '../services/io/prospeccaoAviso';
import { avancarPendentes } from '../services/gerador/redes/publicador';
import { rodarSentinelaFerramentas, depsRodadaReais } from '../services/agentes5040/sentinelaRodada';
import { enviarAviso } from '../services/io/sentinelaEnvio';
import { novoAnthropic } from '../utils/anthropicClient';
import { runFichaConsultorTick } from '../services/agentes5040/fichaTick';
import { runAvisoPixPendenteTick } from '../services/solardoc/avisoPixPendenteTick';
import { runSolarQuizAvisosTick } from '../services/io/solarQuizAviso';
import { runEletropostoSaiuTick } from '../services/io/eletropostoSaiu';
import { executarComandoPendente, depsDoBanco, type MapaAcoes } from '../services/agentes5040/comandos';

const router = Router();

// mesmo numero que ja recebe os alertas de pagamento
const RESUMO_DESTINO = process.env.RESUMO_DIA_WHATS || '34991360223';

function verifyCronSecret(req: Request, res: Response): boolean {
  const auth   = req.headers['authorization'] ?? '';
  const secret = auth.replace('Bearer ', '').trim();

  // Secrets vêm SÓ de env (sem fallback hardcoded). Aceita o do Vercel, o do GitHub
  // Actions OU o anterior (CRON_SECRET_ANTERIOR, só durante a troca). Sem secret no header → 401.
  const slot = slotDoSegredo(secret);
  if (slot === 'CRON_SECRET_ANTERIOR') {
    const aviso = `cron-segredo slot=${slot} rota=${String(req.originalUrl || req.url || '').split('?')[0]} ua=${String(req.headers['user-agent'] || '').slice(0, 60)}`;
    if (deveAvisarSlot(aviso)) logger.warn('cron', aviso);
  }

  if (!secret || !slot) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }
  return true;
}

// Prévia da defesa automática de contestação: devolve { decisao, evidencia } de
// QUALQUER disputa (aberta ou fechada). SÓ LÊ: não existe caminho de envio aqui,
// quem chama disputes.update é o runDisputeWatch, dentro do /master.
// Uso: GET /cron/dispute-preview?id=du_...
router.get('/dispute-preview', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  const id = String(req.query.id ?? '').trim();
  if (!/^du_[A-Za-z0-9]+$/.test(id)) {
    res.status(400).json({ error: 'id da disputa inválido (du_...)' });
    return;
  }
  try {
    res.json(await preverDefesa(id));
  } catch (err) {
    logger.error('cron', 'dispute-preview falhou', err);
    res.status(500).json({ error: 'Preview failed' });
  }
});

// DESLIGADO em 28/10/2026 (ordem do dono): documento de nenhum plano é mais apagado.
// A rota continua respondendo 200 para quem ainda a chama, mas não faz mais nada.
router.get('/cleanup-pro-docs', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    await cleanupProDocuments();
    res.json({ ok: true });
  } catch (err) {
    logger.error('cron', 'cleanup-pro-docs falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Todo dia 17h BRT (0 20 * * * UTC) — manda pra cada consultor a lista de
// clientes parados que precisam reagendar, com link único pro CRM filtrado.
// ?dry=1 → não envia, só retorna o que enviaria (conferência).
// ── RESUMO DO DIA (23:55 BRT) ────────────────────────────────────────────────
// Uma mensagem por dia no WhatsApp do dono, com o saldo de seguidores, de onde
// a gente empurrou gente pro perfil e o funil do eletroposto.
//
// `?seco=1` monta e DEVOLVE o texto sem mandar no WhatsApp — é assim que se
// testa isto sem acordar ninguém às 3 da tarde.
router.get('/resumo-do-dia', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const { montarResumoDoDia } = await import('../services/instagram/resumoDoDia');
    const resumo = await montarResumoDoDia();

    if (String(req.query.seco ?? '') === '1') {
      res.json({ ok: true, enviado: false, ...resumo });
      return;
    }

    const { sendWhatsApp } = await import('../services/agents/zapiClient');
    await sendWhatsApp(RESUMO_DESTINO, resumo.texto, 'solardoc');
    res.json({ ok: true, enviado: true, dia: resumo.dia });
  } catch (err) {
    logger.error('cron', 'resumo-do-dia falhou', err);
    res.status(500).json({ error: 'resumo-do-dia falhou' });
  }
});

router.get('/reagendar-diario', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    const r = await enviarReagendarDiario({ dry });
    res.json({ ok: true, dry, ...r });
  } catch (err: any) {
    logger.error('cron', 'reagendar-diario falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// 3×/dia (09h, 16h e 20h BRT) — manda pro Thiago e pro Diego a lista GERAL dos
// clientes marcados na PRÓXIMA agenda (primeiro dia depois de hoje que tem
// cliente marcado). Numa sexta, os 3 disparos + sábado + domingo caem todos na
// segunda — que é o pedido. NÃO entra no /cron/master (roda de hora em hora).
// ?dry=1 → não envia, devolve a mensagem que sairia.
router.get('/agenda-proxima', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    const r = await enviarAgendaProxima({ dry });
    res.json({ ok: true, dry, ...r });
  } catch (err: any) {
    logger.error('cron', 'agenda-proxima falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// A cada 15min (GitHub Actions) — puxa Lead Ads do Instagram e agenda no rodízio
router.get('/sync-leads-meta', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const r = await syncLeadsMeta();
    res.json({ ok: true, ...r });
  } catch (err: any) {
    logger.error('cron', 'sync-leads-meta falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// Sincroniza métricas sociais (IG + TikTok) da Windsor.ai → aba "Redes" do gerador
router.get('/sync-social-windsor', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const r = await syncSocialWindsor();
    res.json({ ok: true, ...r });
  } catch (err: any) {
    logger.error('cron', 'sync-social-windsor falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// One-shot: realinha agendamentos antigos de leads pro horário SP correto
router.get('/realinhar-leads-meta', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const r = await realinharAgendamentosLeadMeta();
    res.json({ ok: true, ...r });
  } catch (err: any) {
    logger.error('cron', 'realinhar-leads-meta falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// Roda todo dia — reset mensal de documentos usados
router.get('/monthly-reset', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    await runMonthlyReset();
    res.json({ ok: true });
  } catch (err) {
    logger.error('cron', 'monthly-reset falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Roda todo dia às 9h — follow-up para usuários sem CNPJ (dias 1 a 7)
router.get('/followup-cnpj', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const result = await runFollowupCnpj();
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'followup-cnpj falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Nudge de CONVERSÃO free->pago — free engajado (CNPJ + 3+ docs). Email via
// sendMarketingEmail (List-Unsubscribe). Elegibilidade reconsultada a cada run
// (stop-on-conversion). NÃO está no master cron ainda: rodada como one-shot
// controlado primeiro (dispara o 1º lote e observa) antes de virar autopilot.
router.get('/upgrade-nudge', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const result = await runUpgradeNudge();
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'upgrade-nudge falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Roda diário — pega quem cadastrou nas últimas 4-72h e não passou cartão,
// manda 1 email de recuperação ("Faltou só o cartão"). Idempotente via
// checkout_recovery_sent_at em users.
router.get('/checkout-recovery', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const result = await runCheckoutAbandonRecovery();
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'checkout-recovery falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// One-shot — manda email dia 1 para TODOS sem CNPJ
router.get('/followup-blast-day1', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const result = await blastFollowupDay1();
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'followup-blast-day1 falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// One-shot — só carimba followup_started_at sem reenviar email
router.get('/followup-stamp', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const result = await stampFollowupStarted();
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'followup-stamp falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// ROTAS CRUAS DESLIGADAS (03/11/2026). Mandavam WhatsApp em laço, fora do teto, da janela e da pausa humana, eram as duas cadências da
// Giovanna que a retomada da Carla (carla_retomada_usuarios) substituiu, ou disparavam a oferta de R$ 19, que saiu de venda em 20/10. Respondem 410 DEPOIS do verifyCronSecret (sem o segredo seguem 401).
// Os arquivos de serviço ficam no disco (testes dependem deles), mas sem chamador: nada aqui os executa. Nenhum agendador do repositório
// (.github, api/vercel.json, cloudflare-worker, worker-prospeccao) chama estas rotas.
const ROTAS_DESLIGADAS: Readonly<Record<string, string>> = {
  '/followup-whatsapp': 'mandava WhatsApp em laço, fora do teto, da janela e da pausa humana',
  '/inactive-engagement': 'mandava WhatsApp em laço, fora do teto, da janela e da pausa humana',
  '/giovanna-test-followup': 'disparava a abertura da Giovanna sem teto, janela, espaçamento nem pausa',
  '/carla-pergunta-cnpj': 'mandava 12 mensagens em 4 minutos, sem carimbo',
  '/carla-sem-cnpj': 'cadência substituída pela retomada da Carla (carla_retomada_usuarios) em 03/11/2026',
  '/carla-inativo': 'cadência substituída pela retomada da Carla (carla_retomada_usuarios) em 03/11/2026',
  '/curso-entrada-19': 'a oferta de R$ 19 (curso mais 30 dias) saiu de venda em 20/10/2026',
};
for (const [rota, motivo] of Object.entries(ROTAS_DESLIGADAS)) {
  router.get(rota, (req: Request, res: Response) => {
    if (!verifyCronSecret(req, res)) return;
    res.status(410).json({ ok: false, error: 'rota_desligada', motivo });
  });
}

// Processa a fila + polling Z-API da linha Irmaos na Obra
// (Z-API webhook MD nao dispara consistentemente, polling eh fallback)
//
// A Luma saiu do código em 05/10/2026. Com ela foram o polling da linha SolarDoc
// (tarefa 'poll') e as tarefas dela na linha IO (nudges, lembretes, reativação,
// revisão, relatório diário), que estavam comentadas desde maio. O poll_io fica:
// é ele que transforma resposta de campanha em aviso pra equipe. O inbound sem
// dono da linha IO é da recepção (recepcao_poll).
router.get('/process-messages', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    // Trava de segurança (pausa humana): marca as conversas em que alguém da
    // equipe digitou pelo celular, ANTES de qualquer envio deste tick. Primeira
    // da fila de propósito — todo gate abaixo lê o que ela acabou de gravar, e
    // rodar depois deixaria o robô falar por cima do humano por mais um ciclo.
    // Medido em 23/09: 31 de 104 conversas com humano levavam mensagem do robô
    // em cima (165 mensagens em 3 dias). PAUSA_HUMANA_OFF=1 desliga.
    const pausaHumanaResult = await rodarPausaHumanaTick().catch((e) => ({ error: String(e) }));

    // Quem responde PARAR a um toque da semente entra na supressão antes de
    // qualquer envio deste tick. Awaited e ANTES da lista de tarefas de
    // propósito: a supressão precisa valer pro tick que vem logo abaixo, senão a
    // pessoa que acabou de pedir "pare" leva o próximo toque. Os disparos em
    // lista (/admin e Central de Automação do /gerador) e a fila de respostas no
    // /admin foram apagados em 07/10/2026; esta parte ficou.
    const blastRespResult = await runBlastRespostas().catch((e) => ({ error: String(e) }));

    // Placar do 5040 (Giovanna). FORA da lista posicional abaixo de propósito:
    // aquela lista casa nome e chamada por posição, e mexer nela por causa de um
    // tick que quase sempre sai em microssegundos (fora da janela nem toca no
    // banco) é arriscar rotular errado as outras 30 respostas. Começa aqui, em
    // paralelo com o resto, e é esperado lá embaixo.
    // Mora nesta rota porque é a que tem pinger vivo — o workflow próprio disparou
    // 2 dos 5 horários no primeiro dia. Idempotente por INSERT do slot.
    const placarP = runPlacarGiovanna().catch((e) => ({ enviado: false, motivo: 'erro', erro: String(e) }));

    // ── CADA TAREFA CARREGA A CHAVE DELA (01/10/2026) ────────────────────────
    //
    // Isto era um destructure posicional: uma lista de nomes à esquerda casando
    // por posição com a lista de chamadas. Deu errado DUAS vezes.
    //
    // Em 19/08 eram 25 nomes pra 27 chamadas. Foi corrigido realinhando, e a
    // correção durou seis semanas: em 01/10 eram 36 nomes pra 40 chamadas, e a
    // deriva começava no 22º. O `ep_reagenda_auto` da resposta mostrava o
    // resultado da régua do SIM, o `reagenda_solar` mostrava o da recepção da
    // linha IO, e os quatro últimos ticks não apareciam de jeito nenhum. Isso me
    // fez concluir, lendo a resposta, que o reciclo do solar devolvia
    // `{atendidos, pulados}` e estava rodando código velho. Não estava: o número
    // era de outro módulo.
    //
    // Os ticks SEMPRE rodaram, nas duas vezes. O `allSettled` chama tudo que
    // está na lista; quem mentia era o relatório. E o relatório é exatamente
    // onde a gente olha quando desconfia de um tick, então um erro aqui custa
    // mais caro que um erro no tick.
    //
    // Realinhar de novo seria combinar com a terceira vez. A lista virou
    // `[chave, chamada]`: a chave mora ao lado da função, não existe segunda
    // lista pra desalinhar, e tarefa nova entra sem poder errar o rótulo.
    // Import dinâmico: a varredura do Pix não entra no caminho de boot da rota.
    const varrerPixPendentes = async () =>
      (await import('../services/agents/whatsapp/pixVarreduraPendentes')).varrerComprovantesPendentes();
    const resumoListaIg = async () => (await import('../services/io/listaIgAviso')).runListaIgResumoTick();
    // Import dinâmico e atrás da chave: com a caixa desligada (padrão) o módulo nem carrega. Com teto de 8 s: a sincronização
    // nunca atrasa o resto desta rodada; se estourar, o resultado diz `estourou: true` e a rodada segue (o arrendamento vence sozinho).
    const rodarCaixaSync = async () => {
      if (process.env.CAIXA_SYNC_ON !== '1') return { rodou: false, motivo: 'desligada' };
      const { comTeto } = await import('../services/caixa/comTempo');
      const r = await comTeto(async (sinal) => (await import('../services/caixa/sync')).rodarSyncCaixa({ sinal }), 8_000);
      // Uma linha por tick, só contadores e a palavra do motivo (nunca telefone nem texto): é a única prova no log de que a sincronização rodou.
      const v = r.valor;
      console.log(`[caixa-sync] estourou=${r.estourou} erro=${r.erro ?? '-'} rodou=${v?.rodou ?? '-'} motivo=${v?.motivo ?? '-'} lidas=${v?.lidas ?? 0} gravadas=${v?.conversasGravadas ?? 0} semCard=${v?.semCard ?? 0} cursor=${v?.cursor ?? 0} reidratadas=${v?.reidratadas ?? 0}`);
      return r;
    };
    const TAREFAS: Array<[string, () => Promise<unknown>]> = [
      ['queue', () => processMessageQueue()],
      ['pix_varredura', () => varrerPixPendentes()],   // Pix: comprovante guardado esperando o e-mail que o lead já mandou na conversa (48 h antes do comprovante até agora) é liberado sozinho (PIX_VARREDURA_OFF=true desliga)
      ['poll_io', () => pollZapiMessagesIO()],            // linha IO: resposta de campanha vira aviso pra equipe
      ['cleanup', () => cleanupPerdidosAntigos()],
      ['dedup_cleanup', () => cleanupMessageDedup()],
      ['card_retry', () => retryCardsPendentes()],
      ['recup_seeds', () => runLimpaproRecoverySeeds()],      // recuperação LimpaPro (Bia): põe gente na esteira (1x/h, auto-gated)
      ['recup_consumer', () => runLimpaproRecoveryConsumer()],   // recuperação LimpaPro (Bia): drena marcadores prontos
      ['bia_poll', () => pollBiaRecuperacao()],            // inbound da Bia (poll IO; webhook IO não entrega texto)
      // ig_drain saiu daqui: a drenagem do Instagram tem rota própria, /cron/ig-drain (Vercel, */5), sem depender do relógio do GitHub.
      ['fb_comentarios', () => varrerComentariosFacebook()],     // Facebook: comentário em post/anúncio da Página → resposta privada (FB_COMENTARIOS_OFF desliga)
      ['fb_inbox', () => varrerInboxFacebook()],           // Facebook: inbox do Messenger — responde, manda o menu e chama o humano (FB_INBOX_OFF desliga)
      ['semente', () => runSementeTick()],                // semente: nutrição de quem pediu orçamento de solar e não fechou
      ['ep_agenda', () => runEletropostoAgendaTick()],      // eletroposto: confirmação ao marcar + bom dia + lembrete 1h e 5min (anti no-show)
      ['ep_respostas', () => runEletropostoRespostasTick()],   // eletroposto: lead respondeu a automação → recado pro Thiago e pro Diego
      ['ep_cobra_sim', () => runEletropostoCobraSimTick()],    // eletroposto: régua do SIM — cobra quem não confirmou, libera o horário na 3ª e manda a ficha pro Curioso (EP_COBRA_SIM_OFF desliga)
      ['ep_retorno', () => runEletropostoRetornoTick()],     // eletroposto: quem perdeu o horário na régua do SIM é chamado de volta com horário na mesa, 2 vezes (EP_RETORNO_OFF desliga)
      ['ep_nao_atendido', () => runEletropostoNaoAtendidoFupTick()], // eletroposto: das 19h, quem o consultor marcou NÃO ATENDIDO recebe a oportunidade e 3 horários pra remarcar (EP_FUP_NAOATENDIDO_OFF desliga)
      ['ep_reagenda_auto', () => runEletropostoReagendaAutoTick()], // eletroposto: card vermelho QUENTE com o horário vencido volta pro próximo dia útil e recomeça os avisos, até 2× (EP_REAGENDA_AUTO_OFF desliga)
      ['ep_card_ping', () => runEletropostoCardPingTick()],    // eletroposto: card que trocou de dono no repasse de 12h chega de novo no WhatsApp de quem está com ele (EP_CARD_PING_OFF desliga)
      ['ep_ig_convite', () => runEletropostoIgConviteTick()],   // eletroposto: lead que veio do Instagram não marca agenda — recebe UM convite pra LP (EP_IG_CONVITE_OFF desliga)
      ['solar_boas_vindas', () => runSolarBoasVindasTick()],        // solar: quem acabou de se cadastrar recebe o consultor, o contato e a pergunta do consumo (SOLAR_BOASVINDAS_OFF desliga)
      ['solar_respostas', () => runSolarRespostasTick()],         // solar: cliente respondeu as boas-vindas → recado pro consultor dono da ficha
      // Quiz solar (08/10/2026): a Duda manda a primeira mensagem ao curioso e a quem
      // não marcou (o agendado recebe pelo solar_boas_vindas), e responde quem escreve
      // de volta. Só aqui, fora do /master: dois ticks lendo a mesma fila é o que já
      // mandou mensagem em dobro (as duas filas reivindicam a vez antes de falar).
      ['solar_quiz_leads', () => runSolarQuizLeadsTick()],       // (SOLAR_BOASVINDAS_OFF desliga)
      ['solar_agente_quiz', () => runSolarAgenteQuizTick()],     // (SOLAR_AGENTE_OFF desliga)
      // Quiz solar (24/10/2026): 2º aviso (5 min) e aviso ao Thiago (10 min) de quem clicou "agora" e ninguém tocou no link "falei",
      // aviso de quem saiu sem marcar, lista das 07:00 e cartão agrupado. Só aqui, fora do /master (SOLAR_QUIZ_AVISOS_OFF=1 desliga;
      // SOLAR_QUIZ_ESCALA_THIAGO=0 e SOLAR_QUIZ_FILA_MANHA=0 desligam as duas propostas).
      ['solar_quiz_avisos', () => runSolarQuizAvisosTick()],
      // Eletroposto (09/12/2026): quem deixou o WhatsApp no quiz e saiu sem marcar vira card MUDO na agenda do Thiago ou do Diego, para ligarem
      // (rascunho da página, 20 min de espera). NENHUMA mensagem ao cliente: a origem saiu_eletroposto é muda (EP_SAIU_OFF=1 desliga).
      ['ep_saiu', () => runEletropostoSaiuTick()],
      // Lista do Instagram (19/11/2026): o resumo por pessoa de quem entrou na agenda sem aviso (teto ou fora da janela), 1 mensagem por rodada.
      ['io_lista_resumo', () => resumoListaIg()],
      ['solar_giovanna', () => runSolarAgendaGiovannaTick()],    // solar: a carteira da Giovanna recebe bom dia às 7h e um "oi" 5 min antes da ligação (SOLAR_GIOVANNA_OFF desliga)
      // [06/08] O curso19 drena AQUI também, não só no master de hora em hora. Motivo: com a margem de 5 min entre envios ele mandaria
      // 1 por ciclo: no master isso viraria 1/h, um quarto do que o teto (4/h) permite. No tick de 5 min a margem vira o RITMO e o teto
      // volta a ser o limite. Idempotente e gated (campanha/janela/teto/espaçamento): rodar mais vezes não manda MAIS, manda melhor distribuído.
      // [03/11] As duas cadências da Giovanna (carla_sem_cnpj e carla_inativo) SAÍRAM daqui e do master: a retomada de quem não paga é da
      // Carla (carla_retomada_usuarios, logo abaixo, depois do robô do quiz).
      // [03/11] O curso19 SAIU: a oferta de R$ 19 saiu de venda em 20/10 e a Giovanna não manda mais o Pix do curso.
      ['ep_alerta_10min', () => runEletropostoAlerta10minTick()], // eletroposto: 10 min antes da reunião CONFIRMADA, alerta no WhatsApp do consultor dono (EP_ALERTA_10MIN_OFF desliga)
      ['recepcao_paradas', () => entregarTriagensParadas()],       // recepção da linha IO: triagem parada há 2h vai pro humano do jeito que está (chave em system_state recepcao_io:ativa)
      ['recepcao_poll', () => pollRecepcaoIo()],                // recepção da linha IO: atende quem escreveu e não é de mais ninguém (o webhook não aguenta, ver recepcaoIoPoll.ts)
      // [18/09] OS AVISOS E A SENTINELA MORAM AQUI PORQUE ESTA É A ÚNICA ROTA
      // COM PINGER VIVO. Quem chama /process-messages é o pg_cron do projeto
      // Supabase do gerador (ancecdfqfwlaujknizof, jobid 2, `*/2 * * * *`), e é
      // ele que sustenta a linha o dia inteiro: os carimbos de hoje caem todos
      // em minuto PAR (13:08, 13:12, 13:16, 13:22, 13:26...), que é a assinatura
      // dele. Os outros três caminhos que este repositório acredita ter NÃO
      // entregam do mesmo jeito: o Worker da Cloudflare leva CRON_SECRET rotacionado
      // e toma 401 calado, e o GitHub Actions promete */5 e roda a cada ~3h50.
      //
      // CORREÇÃO DO QUE EU ESCREVI AQUI HORAS ANTES: eu disse que o cron da Vercel
      // "ficou 5 janelas sem disparar". Ele disparou. Quem mentiu foi a minha sonda:
      // eu media pelo modo seco virar `todas_ja_cobradas`, e ele continua dizendo
      // `cobraria_agora` enquanto sobrar QUALQUER nível não cobrado. Os carimbos
      // provaram depois: varreduras às 13:40 e 14:00, que é a cara do */5 com a
      // represa de 20 min no meio. Sonda que só olha o fim não vê o começo.
      //
      // Rodar de 2 em 2 minutos não manda mais mensagem: os dois são idempotentes
      // e travados por dentro (janela diurna, espaçamento de linha, teto próprio,
      // represa de 20 min da sentinela). O que muda é a pauta deixar de arrastar.
      ['avisos', () => runAvisosTick()],                 // avisos: a pauta escrita na tela vai pra base de parceria, 1 por tick (AVISOS_OFF desliga)
      ['vacuo', () => runSentinelaVacuo()],             // sentinela: quem escreveu e ficou sem resposta vira cobrança no dono (VACUO_OFF desliga)
      ['lembrete_followup', () => runLembreteFollowupTick()],       // follow-up: 1 card parado por consultor a cada 30 min, 10h-20h, no celular dele (LEMBRETE_OFF desliga)
      ['reagenda_solar', () => runReagendaSolarTick()],          // solar: quem nao atendeu volta pra agenda no outro dia; desde 24/10 o card da Giovanna vai pra Nilce e o da Nilce fica com ela (SOLAR_NAO_ATENDEU_TROCA_ON=1 religa a troca antiga entre as duas), o resto fica com o mesmo consultor. 1 por tick e rampa de 10/dia (SOLAR_REAGENDA_OFF desliga)
      ['ficha_5040', () => runFichaConsultorTick()],            // agentes 5040 (A4): todo cliente agendado de solar e eletroposto gera a ficha no card e no celular do consultor dono; o MESMO interruptor faz os 5 avisos antigos saírem cedo (nasce desligada: interruptor `ficha`, ver interruptores.ts)
      ['pix_pendente_aviso', () => runAvisoPixPendenteTick()],   // SolarDoc: Pix automático gerado e não pago há 30 min ou mais vira UM aviso por contrato no grupo da equipe, das 9h às 20h; sai no cartão do tick de avisos (AVISO_PIX_PENDENTE_OFF=true desliga)
      // Caixa de WhatsApp da equipe (Fase 1.1): copia wa_mensagens da linha IO para caixa_conversa, só de quem tem card. SÓ LEITURA nas tabelas dos outros,
      // nenhum envio. Nasce DESLIGADA: sem CAIXA_SYNC_ON=1 devolve {rodou:false} e nada muda. Arrendamento de 60 s em caixa_cursor (duas chamadas em paralelo: só uma roda).
      ['caixa_sync', () => rodarCaixaSync()],
    ];
    const assentados = await Promise.allSettled(TAREFAS.map(([, roda]) => roda()));
    // Quiz do SolarDoc (24/10/2026): quem deixou o WhatsApp e não comprou em 15 min vira aviso no grupo de vendas, e os
    // avisos que esperaram o teto saem num cartão só (QUIZ_DESISTENCIA_OFF desliga). Roda DEPOIS dos outros ticks, sozinho,
    // para não sair colado nos envios da linha 5040 que eles acabaram de fazer (a linha é a mesma).
    const desistenciaSolardoc = await runSolardocQuizDesistenciaTick().catch((err) => ({ error: String(err) }));
    // A Carla recupera o lead do quiz (robô quiz_recuperacao_5040, 24/10/2026): roda DEPOIS do tick de desistência, de propósito. O aviso
    // "A Carla falou às HH:MM" que ela deixa pendente só sai na rodada seguinte, com o espaçamento do B1, e nunca na mesma rodada do envio.
    // A vez de 10 min é por insert (o pg_cron e o Actions chamam esta rota em paralelo) e sai no máximo 1 envio por rodada.
    const recuperacaoCarla = await runQuizRecuperacaoTick().catch((err) => ({ error: String(err) }));
    // A Carla retoma quem tem conta e não paga (robô carla_retomada_usuarios, 03/11/2026): roda DEPOIS do robô do quiz, de propósito. Mesma
    // vez de 10 min por insert (o pg_cron e o Actions chamam esta rota em paralelo) e no máximo 1 envio por rodada; o espaçamento da linha
    // segura o segundo envio colado. Só aqui, fora do /master (CARLA_RETOMADA_USUARIOS_OFF=1 desliga).
    const retomadaUsuarios = await runRetomadaUsuariosTick().catch((err) => ({ error: String(err) }));
    // A ponte do consultor do eletroposto (robô ep_ponte, 21/12/2026): frio da linha 5040, por isso roda DEPOIS do allSettled e sozinha, no mesmo
    // desenho da Carla, para o espaçamento da linha enxergar o carimbo dos outros envios antes de ela perguntar. Nasce DESLIGADA
    // (EP_PONTE_LIGADO=1 liga, EP_PONTE_OFF=1 desliga). As respostas a quem escreve saem pelo tick `ep_respostas`, que continua acima.
    const ponteConsultor = await runEletropostoPonteTick().catch((err) => ({ error: String(err) }));
    // Jornada da obra solar, fase 3 (05/11/2026): as mensagens da equipe e do pós-venda. DEPOIS dos outros ticks, sozinho, no máximo 1 envio
    // por rodada (vez por INSERT jornada_vez:, porque o pg_cron e o Actions chamam em paralelo). Nasce desligado: jornada_solar_mensagens; JORNADA_MSG_OFF=1.
    const jornadaMensagens = await runJornadaMensagensTick().catch((err) => ({ error: String(err) }));
    // Resumo semanal do solar por vendedor (23/11/2026, robô solar_relatorio_semanal): sexta das 16h às 17h59 de Brasília, UM envio por rodada (os quatro
    // saem em ~8 min com o pg_cron */2), chave por pessoa por INSERT antes do envio, para no 1º erro. DEPOIS dos outros ticks de WhatsApp, sozinho, e só aqui,
    // fora do /master. Fora da janela sai em microssegundos. SOLAR_RELATORIO_OFF=1 desliga.
    const solarRelatorio = await runSolarRelatorioSemanalTick().catch((err) => ({ error: String(err) }));
    // Schedule do SERVIDOR para o card do quiz que a página não contou (SAIU SEM MARCAR e card da Duda), 29/10/2026. Por último, DEPOIS de todo
    // tick de WhatsApp: uma chamada lenta ao Graph (até 8 s de orçamento) nunca segura uma mensagem. Só aqui, fora do /master (CAPI_CARD_OFF=1 desliga).
    const capiCardNovo = await runCapiCardNovo().catch((err) => ({ error: String(err) }));
    // A resposta é montada PELO NOME que está ao lado da chamada, não pela
    // posição. É o que impede isto de voltar uma terceira vez: tarefa nova
    // carrega a chave dela, e não existe mais uma segunda lista pra desalinhar.
    const resultados: Record<string, unknown> = {};
    TAREFAS.forEach(([nome], i) => {
      const r = assentados[i]!;
      resultados[nome] = r.status === 'fulfilled'
        ? r.value
        : { error: String((r as PromiseRejectedResult).reason) };
    });
    resultados['solardoc_quiz_desistencia'] = desistenciaSolardoc;
    resultados['quiz_recuperacao_carla'] = recuperacaoCarla;
    resultados['carla_retomada_usuarios'] = retomadaUsuarios;
    resultados['ep_ponte'] = ponteConsultor;
    resultados['jornada_mensagens'] = jornadaMensagens;
    resultados['solar_relatorio_semanal'] = solarRelatorio;
    resultados['capi_card_novo'] = capiCardNovo;
    res.json({
      ok: true,
      pausa_humana: pausaHumanaResult,
      blast_respostas: blastRespResult,
      ...resultados,
      placar:         await placarP,
    });
  } catch (err) {
    logger.error('cron', 'process-messages falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// ── Recuperação LimpaPro (Bia) — endpoints manuais (gated). ──
// O CONSUMO real roda dentro do /process-messages (tick ~5min); estes são pra
// disparo manual e ?dry=1 (conferência sem enviar/semear).
// Seed do backlog é one-shot: rodar UMA vez ao ligar a Bia (não agendar).
router.get('/limpapro-recovery-consume', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runLimpaproRecoveryConsumer({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'limpapro-recovery-consume falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});
// ── Convite pra LP de quem veio do Instagram (não marca agenda direta) ───────
// ?publico=1 lista quem está na fila e a mensagem que sai, sem enviar.
router.get('/eletroposto-ig-convite', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    if (req.query.publico === '1') {
      const p = await publicoIgConvite();
      res.json({ ok: true, total: p.length, amostra: p.slice(0, 20), exemplo: p[0] ? bolhaConviteLP(p[0].nome) : [] });
      return;
    }
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runEletropostoIgConviteTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-ig-convite falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// Ponte do consultor (eletroposto). ?dry=1 devolve quem seria o próximo, o consultor, o texto e se a janela está aberta, sem enviar nem gravar.
router.get('/eletroposto-ponte', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runEletropostoPonteTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-ponte falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── Agente de agendamento do eletroposto (confirmação + bom dia + 1h + 5min) ─
// ?dry=1 devolve exatamente quem receberia e o texto de cada bolha, sem enviar.
//
// ESTA ROTA VIROU O CAMINHO PRINCIPAL EM 16/09/2026, pelo cron da Vercel
// (`api/vercel.json`, `*/5 * * * *`). Ela também continua sendo chamada dentro do
// /process-messages, que é o caminho do GitHub Actions — e era o único até aqui.
//
// O PROBLEMA QUE ISSO CONSERTA: o `*/5` do GitHub não é de 5 em 5 minutos. Medido
// em 16/09 às 05h11 UTC, as últimas rodadas do `process-messages.yml` saíram às
// 01:40, 23:40, 21:35, 18:24, 14:27, 09:37, 04:44 e 00:01 — de 2 a 5 horas de
// intervalo, com 3h31 de silêncio na hora da medição. Nesse relógio a confirmação
// "você vai mesmo participar" chegava horas depois de a pessoa marcar, o lembrete
// de 1 hora podia cair DEPOIS da reunião e o de 5 minutos não existia na prática.
//
// Rodar de 5 em 5 minutos não aumenta o volume de WhatsApp: o teto anti-ban mora
// DENTRO do tick (CONFIRMA_TETO_HORA, MANHA_TETO_HORA, MANHA_TETO_DIA) e os
// carimbos por ficha (confirmacao_at, lembrete_1h_at, lembrete_5min_at) impedem
// mandar duas vezes, inclusive se o GitHub e a Vercel rodarem juntos.
router.get('/eletroposto-agenda', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runEletropostoAgendaTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-agenda falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── Drenagem da fila do Instagram (DMs e respostas a comentário) ─────────────
// Cron próprio da Vercel, de 5 em 5 minutos (`api/vercel.json`). Antes morava no /process-messages, preso ao
// relógio do GitHub Actions (rodadas com horas de intervalo). A conta anti-ban é de rodada de 5 min:
// MAX_POR_TICK = 15 por rodada x 12 rodadas = 180/h (IG_MAX_POR_HORA). Duas rodadas sobrepostas não mandam o
// mesmo item duas vezes: cada item é reivindicado por UPDATE condicionado a status = 'pending'. Gated pelo
// kill-switch IG_AUTOMACAO_ENABLED (desligado, responde { reason: 'desligado' }).
router.get('/ig-drain', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const drenagem = await drainIgQueue();
    // Com IG_CLASSES_ON: a cada 5 min, o cartão "N pendentes" (a cada 10 min, no teto de avisos) e a varredura de
    // comentário que o webhook gravou e não classificou (vira pendente, nunca resposta). Desligada, devolve null.
    const pendentes = await rodadaPendentesIg();
    res.json({ ok: true, ...drenagem, ...(pendentes ? { pendentes } : {}) });
  } catch (err: any) {
    logger.error('cron', 'ig-drain falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── Aviso de orçamento no grupo de vendas (11/12/2026) ───────────────────────
// Rede de segurança do kick do front (POST /gerador/orcamento-aviso/kick): a cada 2 min (`api/vercel.json`) varre `propostas` e avisa no grupo
// "VENDAS, VENDAS E VENDAS" o orçamento que ainda não foi avisado.
// Na MESMA chamada roda antes o aviso de VENDA (vendaGrupo.ts; VENDA_AVISO_OFF=1 desliga). Idempotente: claim por código em system_state, janela, tetos e espaçamento da
// linha IO (os mesmos do avisoGrupoSolardoc), sem sleep e no máximo 3 por rodada. ORCAMENTO_AVISO_OFF=1 desliga. ?seco=1 só mostra o que enviaria.
router.get('/orcamento-aviso', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.seco === '1' || req.query.seco === 'true';
    // Aviso de VENDA primeiro (tem prioridade: o envio dele fecha a vez e o espaçamento da linha para o orçamento da mesma chamada). Se a
    // varredura de venda estourar, o orçamento roda assim mesmo.
    let v: ResultadoVenda | null = null;
    try { v = await varrerVendasNovas({ dry }); } catch (e) { logger.error('cron', 'aviso de venda falhou (o de orçamento segue)', e); }
    const r = await varrerOrcamentosNovos({ dry });
    // Sem o texto (nome de cliente) na resposta: só números e, no seco, o código e o tipo.
    res.json({ ok: true, dry, motivo: r.motivo, candidatos: r.candidatos, enviados: r.enviados, falhas: r.falhas, pendentes: r.pendentes,
      ...(dry ? { itens: (r.itens ?? []).map(i => ({ codigo: i.codigo, tipo: i.tipo })) } : {}),
      venda: v
        ? { motivo: v.motivo, candidatos: v.candidatos, enviados: v.enviados, falhas: v.falhas, pendentes: v.pendentes, semeados: v.semeados,
            ...(dry ? { itens: (v.itens ?? []).map(i => ({ codigo: i.codigo, tipo: i.tipo })) } : {}) }
        : { motivo: 'erro' } });
  } catch (err: any) {
    logger.error('cron', 'orcamento-aviso falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── Régua do SIM (eletroposto) ───────────────────────────────────────────────
// Quem marcou e não confirmou é cobrado em +1h e +2h, e na terceira o horário
// volta pra vitrine e a ficha vai pro Curioso. ?dry=1 mostra quem seria cobrado
// e quem perderia o horário, sem enviar, sem cancelar e sem criar ficha.
router.get('/eletroposto-cobra-sim', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runEletropostoCobraSimTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-cobra-sim falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── Follow-up de retorno (eletroposto) ───────────────────────────────────────
// Quem perdeu o horário na régua do SIM recebe, em D+1 e D+3, os próximos
// horários do mesmo consultor e volta respondendo um número. ?dry=1 mostra quem
// seria chamado, sem enviar e sem gravar rodada.
// ── Não atendido: o consultor esperou e a pessoa não veio (das 19h) ──────────
// Mostra o que ela está deixando na mesa, diz que o consultor a chamou e põe 3
// horários pra ela escolher um número. Só as fichas marcadas por GENTE: as que o
// robô marcou não tiveram consultor esperando. ?dry=1 mostra a lista a qualquer
// hora, sem enviar.
router.get('/eletroposto-nao-atendido', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runEletropostoNaoAtendidoFupTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-nao-atendido falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

router.get('/eletroposto-retorno', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runEletropostoRetornoTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-retorno falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});


// ── Boas-vindas do solar (1 toque, na hora do cadastro) ──────────────────────
// ?dry=1 devolve quem receberia e o texto de cada bolha, sem enviar e sem gravar
// a flag — e funciona COM O AGENTE DESLIGADO, que é como a copy é conferida
// contra ficha real sem tocar em ninguém.
// O tick normal roda no /process-messages a cada 5 min.
// Agente do quiz solar (08/10/2026). ?dry=1 mostra o que a Duda responderia a
// quem escreveu nos últimos 15 min, e a fila de curioso e de quem não marcou,
// sem enviar e sem gravar.
router.get('/solar-agente', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    const [leads, agente, solardocDesistencia] = await Promise.all([
      runSolarQuizLeadsTick({ dry }), runSolarAgenteQuizTick({ dry }),
      dry ? runSolardocQuizDesistenciaTick({ dry }) : Promise.resolve(null),   // só a prévia: o tick de verdade roda no /process-messages
    ]);
    res.json({ ok: true, dry, leads, agente, solardocDesistencia });
  } catch (err: any) {
    logger.error('cron', 'solar-agente falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── A Helena, agente de investidores do eletroposto (10/10/2026) ─────────────
// Relógio PRÓPRIO: esta rota está no vercel.json (*/5) e não entra no
// /process-messages nem no /master. O /process-messages é chamado por mais de um
// pinger (o pg_cron de 2 em 2 min, entre outros), e abertura fria não pode ter
// mais de um relógio.
//
// Uma chamada roda, nesta ordem: quem respondeu (até 3 conversas) e depois a
// abertura (UMA pessoa). As duas metades reivindicam a vez por insert, então
// chamada sobreposta não fala duas vezes.
//
//   ?dry=1       não envia, não grava, ignora janela e início. Devolve a hora de
//                Brasília, os portões, o teto, os enviados de hoje, a fila, os
//                excluídos por motivo, os 30 primeiros e o texto dos 3 primeiros.
//   ?desligar=1  grava a chave `inv_agente_off` (para as aberturas e as respostas
//                de robô; quem responder vira recado para o consultor).
//   ?ligar=1     remove a chave e rearma o disjuntor de erros de envio.
// Sem deploy também dá para desligar com INVESTIDOR_AGENTE_OFF=1.
router.get('/investidor-agente', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const sim = (v: unknown) => v === '1' || v === 'true';
    if (sim(req.query.desligar)) { res.json({ acao: 'desligar', ...(await definirChaveDesligar(true)) }); return; }
    if (sim(req.query.ligar)) { res.json({ acao: 'ligar', ...(await definirChaveDesligar(false)) }); return; }
    if (sim(req.query.dry)) { res.json({ ok: true, dry: true, ...(await previaInvestidorAgente()) }); return; }
    // A rodada inteira mora no serviço: trava de chamada sobreposta (uma por
    // balde de 5 min), depois as respostas e por último a abertura.
    res.json(await rodarInvestidorAgente());
  } catch (err: any) {
    logger.error('cron', 'investidor-agente falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

router.get('/solar-boas-vindas', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runSolarBoasVindasTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'solar-boas-vindas falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── Cliente de solar respondeu → recado pro consultor dono da ficha ──────────
// ?dry=1 mostra o recado que sairia e pra quem, sem mandar (e sem gravar marcador).
router.get('/solar-respostas', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runSolarRespostasTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'solar-respostas falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// Os dois toques do dia da Giovanna e, desde 15/09, da Nilce (bom dia das 7h +
// "oi" 5 min antes, com o nome de quem vai ligar).
// ?dry=1 mostra a bolha que sairia e pra quem, sem mandar e sem carimbar nada —
// é assim que se confere a copy contra ficha real antes de deixar sair.
router.get('/solar-giovanna', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    // Sem `ok: true` aqui: o tick já devolve o dele, e repetir sobrescreve.
    res.json({ dry, ...(await runSolarAgendaGiovannaTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'solar-giovanna falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── A Duda e os cards solares parados (solarCadenciaParados.ts, robô solar_cadencia, 16/12/2026) ──
// Relógio PRÓPRIO de 10 em 10 minutos (vercel.json), UM envio por rodada, cota de 10 por dia, segunda a sábado das 9h às 18h. Os dias 1, 3, 7,
// 15 e 30 depois que o card parou e, depois, a cada 30 dias, até 365. Giovanna e Nilce (Thiago e Diego ficam fora). ?dry=1 devolve a lista do que
// SAIRIA (com a mensagem pronta), sem as travas de janela e ritmo, sem reservar e sem enviar. Protegida como as outras rotas de cron.
router.get('/solar-cadencia', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const { runSolarCadenciaTick } = await import('../services/io/solarCadenciaParados');
    const r = await runSolarCadenciaTick({ dry: req.query.dry === '1' || req.query.dry === 'true' });
    if (!r.dry && (r.enviou || r.erros)) {
      logger.info('cron', 'solar-cadencia rodou', { candidatos: r.candidatos, vencidos: r.vencidos, enviou: r.enviou, erros: r.erros, motivo: r.motivo ?? null });
    }
    res.status(r.ok ? 200 : 500).json(r);
  } catch (err) {
    logger.error('cron', 'solar-cadencia falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// ── A agente de prospecção está viva E trabalhando? ─────────────────────────
// Chamado de 15 em 15 min pelo GitHub Actions, que roda FORA de tudo que pode
// cair junto. A metade que abre conversa mora no desktop do Thiago (precisa da
// sessão logada do Instagram num Chrome de verdade; sessão dessas de IP de
// datacenter é bloqueio na certa), e desktop dorme, reinicia e é desligado.
//
// Em 11/09 ela ficou parada das 04h às 11h44 e ninguém soube. Este endereço é
// o "você está viva?" que faltava.
//
// Responde SEMPRE 200 com um veredito. Quem decide se grita é o workflow: erro
// HTTP aqui viraria alarme de "a API caiu", que já tem vigia próprio.
router.get('/prospeccao-pulso', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    // UM PULSO POR AGENTE. Desde 14/09 são duas identidades: a do Instagram
    // (id 1) e a do WhatsApp (id 2). Cada uma é conferida sozinha, e só as
    // `ativo`: a do WhatsApp nasce inativa e vira ativa quando alguém lê o QR do
    // chip. Sem isso ela gritaria "parou" antes de ter começado.
    const { data: linhas } = await supabaseGerador
      .from('prospeccao_pulso').select('*').order('id');

    const agora = Date.now();

    // 20 min de folga. A volta normal é de OLHAR_SEG (150s), mas uma volta com
    // varredura de cidade chega a 3 min e uma rodada de busca de @ passa disso.
    // Apertar demais treina o dono a ignorar o alarme, que é pior que não ter.
    const LIMITE_MIN = 20;

    // O dia da chave é o dia do BRASIL. Com toISOString() ele virava às 21h e o
    // mesmo incidente avisava duas vezes: 13/09 às 19:09 e de novo às 21:12.
    const hojeBr = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
    const NOTIFY = (process.env.IO_INDICACOES_NOTIFY || '34991360223').trim();

    const canais: any[] = [];
    for (const data of ((linhas || []) as any[]).filter(l => l.ativo !== false)) {
      const canal: string = data.canal || (data.id === 1 ? 'instagram' : 'whatsapp');
      const nome = canal === 'whatsapp' ? 'WhatsApp' : 'Instagram';
      const batido = data.batido_em ? new Date(data.batido_em).getTime() : 0;
      const minutos = batido ? Math.round((agora - batido) / 60000) : null;

      // PARADA é pulso velho ou conta deslogada. Só isso dispara "PAROU".
      //
      // `ultimo_erro` sozinho NÃO é parada, é contexto. Em 14/09 às 07:39 chegou
      // um "A AGENTE PAROU" no WhatsApp por causa de um "fetch failed" das 20:36
      // da noite anterior: a agente já estava de pé de novo e o erro era
      // história. Alarme que grita por coisa que já passou é alarme que o dono
      // aprende a ignorar, e aí o de verdade passa batido.
      const parada: string[] = [];
      if (minutos === null) parada.push('ela nunca bateu o pulso');
      else if (minutos > LIMITE_MIN) parada.push(`sem sinal de vida há ${minutos} min`);
      if (data.logado === false) parada.push(`a conta do ${nome} está DESLOGADA`);
      const problemas: string[] = [...parada];
      if (data.ultimo_erro) problemas.push(`último erro: ${data.ultimo_erro}`);

      // O AVISO VAI PRO WHATSAPP, NÃO PRA UMA ISSUE.
      //
      // O vigia do GitHub abria issue, que vira e-mail. Só que o dono não vive no
      // e-mail nem no GitHub: ele vive no WhatsApp. Entre 11 e 13/09 a agente
      // ficou dois dias parada e ele descobriu PERGUNTANDO, que é exatamente o
      // que um alarme existe pra evitar.
      //
      // Avisa UMA vez por incidente. A chave carrega o dia, o canal e o motivo:
      // parou de novo amanhã, avisa de novo; continua parada, fica quieto.
      if (parada.length) {
        const motivo = data.logado === false ? 'deslogada' : 'sem-pulso';
        // A do Instagram segue sem o canal no meio da chave: mudar o formato
        // reavisaria hoje um incidente que já foi avisado.
        const chave = canal === 'instagram'
          ? `prospeccao_parada:${hojeBr}:${motivo}`
          : `prospeccao_parada:${hojeBr}:${canal}:${motivo}`;
        const { error: jaAvisou } = await supabase.from('system_state')
          .insert({ key: chave, value: { avisado_em: new Date().toISOString(), canal, problemas } });

        if (!jaAvisou) {
          const conferir = canal === 'whatsapp'
            ? [
              '1. O computador esta ligado e acordado?',
              '2. O Chrome da agente esta aberto?',
              '3. O WhatsApp dela esta logado? Se nao, abra o LIGAR-WHATSAPP e leia o QR com o celular do chip.',
              '4. Se o celular do chip disser que o numero foi banido, e hora do proximo chip.',
            ]
            : [
              '1. O computador esta ligado e acordado?',
              '2. A janela da agente esta aberta?',
              '3. O Chrome dela esta logado no Instagram?',
            ];
          const texto = [
            `A AGENTE DE PROSPECCAO DO ${nome.toUpperCase()} PAROU.`,
            '',
            ...problemas.map(p => '. ' + p),
            '',
            `Enviadas hoje: ${data.enviados_hoje ?? 0}`,
            `Estava: ${data.fazendo || '?'}`,
            '',
            'O que conferir:',
            ...conferir,
            '',
            `O diario fica em worker-prospeccao/${canal === 'whatsapp' ? 'agente-whatsapp.log' : 'agente-diario.log'}`,
          ];
          try {
            await sendWhatsApp(NOTIFY, texto.join('\n'), 'io');
            logger.warn('cron', 'avisei no WhatsApp que a agente parou', { canal, problemas });
          } catch (err) {
            logger.error('cron', 'NAO consegui avisar no WhatsApp', err);
          }
        }
      }

      // A BOA NOTICIA TAMBEM PRECISA CHEGAR.
      //
      // O alarme so avisava desgraca. Mas o dono tambem esta esperando UMA
      // noticia boa: "o Instagram destravou, ela voltou a abordar". Sem isso ele
      // acorda e pergunta, que e exatamente o que a gente esta tentando acabar.
      //
      // Quem escreve este sinal e a sonda que roda no computador dele as 07h e
      // as 18h (testar-bloqueio.mjs): ela poe 'DESTRAVOU' no campo `fazendo`.
      if (canal === 'instagram' && String(data.fazendo || '').startsWith('DESTRAVOU')) {
        const chave = `prospeccao_destravou:${hojeBr}`;
        const { error: jaAvisou } = await supabase.from('system_state')
          .insert({ key: chave, value: { avisado_em: new Date().toISOString() } });
        if (!jaAvisou) {
          const texto = [
            'BOA: O INSTAGRAM DESTRAVOU.',
            '',
            'A caixa de mensagem voltou a abrir em perfil novo.',
            'A agente ja voltou a abordar, comecando devagar (5 por dia) pra nao',
            'levar bloqueio de novo.',
            '',
            'Nao precisa fazer nada.',
          ];
          try { await sendWhatsApp(NOTIFY, texto.join('\n'), 'io'); }
          catch (err) { logger.error('cron', 'nao consegui avisar do destrave', err); }
        }
      }

      // OS TRÊS ESTADOS DO ROBÔ ("VOLTOU SOZINHO:", "TRAVOU DE NOVO:", "PARADO ATÉ VOCÊ LIBERAR:").
      // O bater reaplica o estado em toda batida, então o aviso é só na TROCA de estado (o último
      // avisado fica no system_state). WhatsApp pelo mesmo caminho de cima; o PARADO vai também por
      // e-mail de sistema ao dono (sendOpsAlert). Só o Instagram tem esses estados.
      if (canal === 'instagram') {
        try {
          await avisarTrocaDeEstado(canal, nome, data.fazendo, {
            supabase,
            enviarWhatsApp: (texto) => sendWhatsApp(NOTIFY, texto, 'io'),
            enviarEmail: async (assunto, html) => { const { sendOpsAlert } = await import('../utils/mailer'); await sendOpsAlert(assunto, html); },
          });
        } catch (err) { logger.error('cron', 'prospeccao: aviso de troca de estado falhou', err); }
      }

      canais.push({
        canal, ok: parada.length === 0, minutos_sem_pulso: minutos,
        logado: data.logado ?? null, conta: data.conta ?? null,
        enviados_hoje: data.enviados_hoje ?? 0, ciclo: data.ciclo ?? 0,
        fazendo: data.fazendo ?? null, batido_em: data.batido_em ?? null, problemas,
      });
    }

    // Os campos soltos continuam sendo os da agente do Instagram: é o que o
    // vigia do GitHub (agente-viva.yml) lê desde o começo.
    const ig = canais.find(c => c.canal === 'instagram') || {};
    res.json({
      // ok = nenhuma agente ATIVA está parada. Erro velho aparece em `problemas`
      // mas não derruba o ok, senão o vigia abriria issue por coisa que já passou.
      ok: canais.every(c => c.ok),
      minutos_sem_pulso: ig.minutos_sem_pulso ?? null,
      limite_min: LIMITE_MIN,
      logado: ig.logado ?? null,
      conta: ig.conta ?? null,
      enviados_hoje: ig.enviados_hoje ?? 0,
      ciclo: ig.ciclo ?? 0,
      fazendo: ig.fazendo ?? null,
      batido_em: ig.batido_em ?? null,
      problemas: canais.flatMap(c => (c.problemas as string[]).map(p => (canais.length > 1 ? `[${c.canal}] ${p}` : p))),
      canais,
    });
  } catch (err: any) {
    logger.error('cron', 'prospeccao-pulso falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── Respostas à automação da agenda → recado pro Thiago e pro Diego ──────────
// ?dry=1 mostra o aviso que sairia, sem mandar (e sem gravar o marcador).
router.get('/eletroposto-respostas', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runEletropostoRespostasTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-respostas falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── Card VERMELHO vencido → volta pro próximo dia útil sozinho ───────────
// ?dry=1 mostra quem seria remarcado, de quando pra quando e em que tentativa,
// sem mexer na ficha, sem enviar e sem gastar tentativa. Uma pessoa por rodada,
// 9h–19h, até 2 reagendamentos por ficha, e SÓ pra lead quente (nota 3).
router.get('/eletroposto-reagenda-auto', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runEletropostoReagendaAutoTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-reagenda-auto falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── Card que trocou de dono no repasse de 12h → chega de novo no WhatsApp ────
// ?dry=1 lista as trocas que virariam reenvio, sem mandar e SEM carimbar (então
// a próxima rodada real ainda manda).
router.get('/eletroposto-alerta-10min', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runEletropostoAlerta10minTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-alerta-10min falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

router.get('/eletroposto-card-ping', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runEletropostoCardPingTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-card-ping falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── Estudo do local (eletroposto) ────────────────────────────────────────────
// Um chamador só: o passo próprio do process-messages.yml, a cada 5 min. Não entra
// no /process-messages nem no /master (dois chamadores = dois ticks disputando fila).
//   ?sonda=1           testa banco e fontes (Google, IBGE), sem gravar
//   ?dry=1             decide sem gravar nem avisar
//   ?dry=1&id=N        ensaia uma ficha real: gasta Google e IA, não grava, sem dado pessoal
//   ?backfill=1        cria o estudo das reuniões que já estavam na agenda, sem aviso
//   ?id=N              processa uma ficha agora, fora do teto
router.get('/eletroposto-estudo', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    const id = Number(req.query.id);
    res.json({
      ok: true,
      dry,
      ...(await runEletropostoEstudoTick({
        dry,
        sonda: req.query.sonda === '1',
        backfill: req.query.backfill === '1',
        ...(Number.isInteger(id) && id > 0 ? { id } : {}),
      })),
    });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-estudo falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── Top 20 pontos do dia (eletroposto) ──────────────────────────────────────
// Sexta às 18h de Brasília (cron da Vercel "0 21 * * 5" UTC). O tick só envia sexta de 18h a
// 20h BRT e uma vez por semana, então um atraso do cron dentro da janela não atrapalha. Ranqueia TODO ponto com endereço (reunião, parceria e NOTA 1) e manda a
// lista para o Thiago e o Diego.
//   ?dry=1  monta e devolve a prévia sem enviar e sem carimbar o dia
// A prévia sai sem nome, sem telefone e sem endereço: esta rota pode ser chamada
// de um workflow, e log de workflow neste repo é público.
router.get('/eletroposto-top-pontos', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    const r = await runEletropostoTopPontosTick({ dry });
    if (r.texto) logger.info('ep-top', 'prévia do top montada', { linhas: r.texto.split('\n').length, total: r.total });
    // O texto leva nome e wa.me do cliente desde 17/09. `respostaPublicaDoTop` é
    // quem tira, e tem teste — o `delete` solto que morava aqui não tinha.
    res.json({ ok: true, dry, ...respostaPublicaDoTop(r) });
  } catch (err: any) {
    logger.error('cron', 'eletroposto-top-pontos falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// ── SEMENTE: nutrição de quem pediu orçamento de solar e não fechou ──────────
// ?dry=1 mostra QUEM entraria e a mensagem que sairia, sem enviar nada — é o
// jeito de revisar a campanha em produção antes de ligar (SEMENTE_ON=true).
// Sem parâmetro, roda um tick à mão; o normal é rodar no /process-messages.
router.get('/semente-solar', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    if (req.query.publico === '1') {
      const p = await publicoSemente();
      res.json({ ok: true, total: p.length, amostra: p.slice(0, 20), exemplo: p[0] ? bolhasSemente(p[0].proximo_toque, p[0].nome) : [] });
      return;
    }
    res.json({ ok: true, dry, ...(await runSementeTick({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'semente-solar falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

router.get('/limpapro-recovery-seed', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await seedLimpaproRecoveryBacklog({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'limpapro-recovery-seed falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});
// 2º toque (cupom) pro backlog — semeia o cupom pra quem já tomou o opener e não respondeu.
// One-shot manual ao ligar o cupom (não agendar). ?dry=1 pra conferir a contagem sem semear.
router.get('/limpapro-cupom-seed', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await seedLimpaproCupomBacklog({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'limpapro-cupom-seed falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});
// 3º toque (fechamento) pro backlog — última msg fria pra quem tomou opener+cupom e segue
// mudo. One-shot manual ao ligar o fechamento. ?dry=1 confere a contagem sem semear.
router.get('/limpapro-fechamento-seed', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await seedLimpaproFechamentoBacklog({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'limpapro-fechamento-seed falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});
// 4º toque (grupo pago) pro backlog — convite pra Comunidade +Sol pra quem tomou os 3 toques
// do curso e nunca respondeu. One-shot manual ao ligar o grupo. ?dry=1 confere sem semear.
// ?todos=1 abre pra TODO abandono em aberto (inclusive quem nunca ouviu a Bia).
router.get('/limpapro-grupo-seed', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    const todos = req.query.todos === '1' || req.query.todos === 'true';
    res.json({ ok: true, dry, todos, ...(await seedLimpaproGrupoBacklog({ dry, todos })) });
  } catch (err: any) {
    logger.error('cron', 'limpapro-grupo-seed falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// TESTE gated — manda o 1º toque pra UM número (valida o ciclo completo antes dos 12).
// /cron/recup-test-opener?phone=5534991360223&nome=Thiago
router.get('/recup-test-opener', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const phone = String(req.query.phone || '').replace(/\D/g, '');
    if (!phone) { res.status(400).json({ error: 'phone obrigatorio' }); return; }
    const nome = req.query.nome ? String(req.query.nome) : null;
    res.json({ phone, ...(await enviarOpenerTeste(phone, nome)) });
  } catch (err: any) {
    logger.error('cron', 'recup-test-opener falhou', err);
    res.status(500).json({ error: 'falhou', detail: String(err?.message || err) });
  }
});

// RETOMADA DO 1x1 DO SOLARDOC: a Carla volta em quem ficou sem desfecho.
// O funil B2B nunca teve segundo toque, e quem reabria conversa era sempre o lead.
//
// A régua separa por quem RESPONDEU, não por volume: falar de novo com quem já
// conversou é continuar; falar de novo com quem nunca respondeu é o que gera
// denúncia. Engajou (2+ falas) leva até 2 toques; quem só mandou a frase de
// entrada leva UM e nunca mais. Tudo passa pelo bloqueio proativo e pelo teto.
//
// `?seco=1` NÃO envia: devolve a MENSAGEM que sairia pra cada um, escrita em
// cima da conversa real que ela teve com a pessoa. Use antes de ligar.
// Só dispara com CARLA_RETOMADA_ON=true (o modo seco ignora a trava de propósito).
router.get('/carla-retomada', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const seco = req.query.seco === '1' || req.query.seco === 'true';
    const result = await runCarlaRetomada({ dry: seco });
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'carla-retomada falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// SAÚDE DA LINHA: os sinais que sobem antes do bloqueio (razão saída/entrada,
// pico por hora, contatos mudos, volume em 24h). Não manda mensagem pra ninguém.
// `?seco=1` devolve os números sem mandar o e-mail de alerta.
router.get('/linha-saude', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const seco = req.query.seco === '1' || req.query.seco === 'true';
    const result = await runLinhaSaudeMonitor({ dry: seco });
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'linha-saude falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Cadência de Confiança — nutrição do assinante NOVO por e-mail (dias 1/3/7/14/30).
// Entrega uma coisa útil + uma fala de cliente real por toque; não vende nada.
// `?seco=1` NÃO envia e NÃO grava: devolve a fila de quem receberia e qual toque.
// A prévia funciona MESMO com a cadência desligada — é ela que serve pra decidir
// se liga. O envio de verdade exige CONFIANCA_ENABLED=true no Vercel.
// Prévia sem enviar e-mail: GET /cron/sonda-documentos?seco=1
router.get('/sonda-documentos', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const seco = req.query.seco === '1' || req.query.seco === 'true';
    const result = await runSondaDocumentos({ seco });
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'sonda-documentos falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

router.get('/confianca', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const seco = req.query.seco === '1' || req.query.seco === 'true';
    const result = await runConfiancaNutricao({ seco });
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'confianca falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Braço de WhatsApp da Cadência de Confiança — 3 toques (dias 5/12/25), cada um
// UMA imagem (card de depoimento) com legenda curta. Só fala com quem JÁ paga.
// `?seco=1` devolve a fila e a legenda de cada um sem enviar nem gravar.
// O envio de verdade exige CONFIANCA_WA_ENABLED=true no Vercel.
router.get('/confianca-whatsapp', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const seco = req.query.seco === '1' || req.query.seco === 'true';
    const result = await runConfiancaWhatsApp({ seco });
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'confianca-whatsapp falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Roda a cada 3 dias por usuário — lembrete email para quem tem empresa mas
// não gerou documento nos últimos 3 dias (até 1 ano após signup)
router.get('/no-contracts-reminder', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const result = await runNoContractsEmailReminder();
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'no-contracts-reminder falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// ─── MASTER CRON ───────────────────────────────────────────────────
// Plano Hobby permite 1 cron/dia. Roda TODAS as tarefas diárias de uma só
// vez. As funções fazem dedup interna (followup_email_last_sent_at,
// contract_reminder_last_sent_at, followup_last_sent_at) então é seguro
// disparar manualmente também.
// Pinger de 5 em 5 min dos avisos e da sentinela do vácuo. O nome é de quando
// esta rota processava a fila de disparos em massa do /admin; esse motor foi
// apagado em 07/10/2026 (0 disparos em 30 dias). O nome ficou porque o
// api/vercel.json, o Cloudflare Worker e talvez o pg_cron chamam por ele.
router.get('/io-broadcast-tick', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    // ── OS AVISOS E A SENTINELA PEGAM CARONA AQUI ────────────────────────────
    // Quem chama é o CRON DA VERCEL (`api/vercel.json`), de 5 em 5 minutos.
    //
    // NÃO é o Cloudflare Worker, como esta linha dizia até 18/09/2026. O Worker
    // tem `crons = ["* * * * *"]` e de fato dispara, mas leva o CRON_SECRET fixo
    // no código (`cloudflare-worker/webhook.js`), que foi rotacionado: a API
    // responde 401 e o `.catch(() => {})` de lá engole. 401 não é exceção, é
    // resposta — o catch nem chega a rodar, e o Worker "roda verde" sem nunca
    // ter entregue nada. Medido: com aquele segredo, /cron/sentinela-vacuo
    // devolve Unauthorized; com o segredo vigente, 200.
    //
    // O CUSTO DE TER ACREDITADO NISSO: os avisos foram pendurados aqui em 17/09
    // e na manhã seguinte a pauta seguia em 1 de 66, com ZERO marcador da
    // sentinela no banco (nem o `vacuo_ultima_varredura`, que é a primeira coisa
    // que ela grava). Ler o fonte do pinger não prova que ele chega: a prova é
    // o efeito no banco.
    //
    // O cron da Vercel é o que se mostrou vivo: `/cron/eletroposto-agenda` e
    // `/cron/eletroposto-estudo` rodam em `*/5` e carimbam o dia inteiro.
    //
    // O agendamento do GitHub Actions MENTE, e a prova precisa ser grande pra
    // não parecer azar de amostra: as 30 execuções mais recentes do
    // `process-messages.yml` cobrem de 13/09 06:16 a 17/09 22:05 UTC. São 4 dias
    // e meio, uma a cada ~3h50. Se o `*/5 * * * *` do arquivo valesse, essas
    // mesmas 30 execuções caberiam em 2h30. O cron mestre "de hora em hora" vai
    // pelo mesmo caminho (17/09: 07:16, 13:06, 17:57, 21:14 UTC).
    //
    // Com essa cadência, uma pauta de 66 investidores levaria semanas em vez dos
    // ~4 dias que a tela promete, e a sentinela cobraria uma conversa parada meio
    // dia depois do combinado.
    //
    // Os dois são curtos e saem cedo (janela, espaçamento, teto, represa de 20
    // min da sentinela). Cada um tem lock próprio, então não atropelam o outro.
    const avisos = await runAvisosTick();
    const vacuo = await runSentinelaVacuo();
    // Reels que a tela deixou aguardando o contêiner da Meta (redes, fase 1, 14/10/2026). Fica DEPOIS dos dois
    // acima e no próprio try: um erro aqui não derruba os avisos. Sem a env de Reels ligada, sai na hora.
    const redes = await avancarPendentes().catch((err) => {
      logger.error('cron', 'avançar Reels pendentes falhou', err);
      return { vistas: 0, avancadas: 0, reason: 'erro' };
    });
    res.json({ ok: true, avisos, vacuo, redes });
  } catch (err) {
    logger.error('cron', 'io-broadcast-tick falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Menu de Avisos (/gerador → Eletroposto → Avisos): manda a pauta da vez pra base
// de parceria, UM contato por tick. Não é blast: o tick faz um envio e volta,
// respeitando janela diurna, espaçamento e teto da linha 34998165040 — 81
// cadastros levam dias de propósito. Gated por CRON_SECRET + kill-switch AVISOS_OFF.
router.get('/avisos-tick', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    // ?dry=1 anda o caminho inteiro e para antes de enviar. É como se confere um
    // canal que fala com cliente sem gastar uma mensagem com ele.
    res.json({ ok: true, ...(await runAvisosTick({ dry: req.query.dry === '1' })) });
  } catch (err) {
    logger.error('cron', 'avisos-tick falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Máquina de lembrete de follow-up: acha o card parado mais urgente de CADA
// consultor e manda "liga agora nesse cliente" no celular dele. Um por pessoa a
// cada 30 min, 10h às 20h, sem domingo e sem feriado. Não fala com cliente nenhum.
// ?dry=1 mostra quem seria lembrado e por quê, sem mandar nada e ignorando a
// janela de horário (conferir é pergunta, não envio). Kill-switch: LEMBRETE_OFF=1.
router.get('/lembrete-followup', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    res.json({ ok: true, ...(await runLembreteFollowupTick({ dry: req.query.dry === '1' })) });
  } catch (err) {
    logger.error('cron', 'lembrete-followup falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Solar: quem NÃO ATENDEU volta pra agenda no outro dia, sozinho; card da
// Giovanna vai pra Nilce desde 24/10 e o da Nilce fica com ela
// (SOLAR_NAO_ATENDEU_TROCA_ON=1 religa a troca antiga entre as duas), o resto
// fica com o mesmo consultor. Não escreve pro cliente — quem avisa é a
// régua das 7h do solarAgendaGiovanna, e este módulo só limpa os carimbos que a
// calariam. 1 card por tick, rampa de 10 por dia, teto de 3 voltas do VERMELHO
// por card (as voltas silenciosas do esquecido e da negociação não contam).
// ?dry=1 mostra de quando pra quando, sem gravar. Kill-switch: SOLAR_REAGENDA_OFF=1.
router.get('/reagenda-solar', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    res.json({ ok: true, ...(await runReagendaSolarTick({ dry: req.query.dry === '1' })) });
  } catch (err) {
    logger.error('cron', 'reagenda-solar falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Sentinela do vácuo: acha quem escreveu pra linha e ficou sem resposta e cobra
// o dono do produto, num resumo só. Não manda nada pra cliente. ?dry=1 mostra
// quem seria cobrado, sem avisar ninguém. Kill-switch: VACUO_OFF=1.
router.get('/sentinela-vacuo', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    res.json({ ok: true, ...(await runSentinelaVacuo({ dry: req.query.dry === '1' })) });
  } catch (err) {
    logger.error('cron', 'sentinela-vacuo falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Placar do 5040: de 2 em 2 horas (08,10,12,14,16 BRT, seg a sex) manda pro
// celular da Giovanna QUANTAS conversas da linha estão esperando resposta, com o
// delta contra o tick anterior. Não manda nome nem link — isso é da sentinela.
// ?seco=1 mede e devolve o texto sem enviar. ?forcar=1 ignora a janela de hora.
// Kill-switch: PLACAR_OFF=1. Quem dispara de verdade é o /process-messages (pg_cron
// de 2 em 2 min); esta rota fica pro workflow de reserva e pro disparo manual. Não
// entra no /cron/master: um terceiro chamador não compra nada, o INSERT do slot já
// segura os dois que existem.
router.get('/placar-giovanna', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    res.json({ ok: true, ...(await runPlacarGiovanna({
      seco: req.query.seco === '1',
      forcar: req.query.forcar === '1',
    })) });
  } catch (err) {
    logger.error('cron', 'placar-giovanna falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Resumo semanal do solar por vendedor (Diego, Thiago, Nilce e Giovanna), sexta das 16h às 17h59 de Brasília. Quem dispara de verdade é o /process-messages
// (um envio por rodada). Esta rota serve para a prévia, a sonda e o disparo manual (que também respeita a janela e a chave por pessoa).
//   ?dry=1    monta e devolve o texto, sem reservar chave e sem enviar
//   ?sonda=1  grava, regrava (tem que voltar "já existe"), lê e apaga uma chave de teste; não envia nada
// Kill-switch: SOLAR_RELATORIO_OFF=1.
router.get('/solar-relatorio-semanal', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    if (req.query.sonda === '1') { res.json(await sondarTravaDoRelatorio()); return; }
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runSolarRelatorioSemanalTick({ dry })) });
  } catch (err) {
    logger.error('cron', 'solar-relatorio-semanal falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Prospecção: motor das buscas de lead na Apify. A tela /gerador/prospeccao só
// enfileira o pedido em prospeccao_buscas; QUEM GASTA é este tick, com kill-switch
// (PROSPECCAO_APIFY_OFF), cap de leads por busca e cap de buscas por dia.
// Uma busca por tick: a run é assíncrona, então tick inicia, tick acompanha, tick importa.
// Avisa no WhatsApp do dono quando alguem da prospeccao chega no checkout ou
// compra. A agente vende sozinha — mas quando o cara esta com o cartao na mao,
// o dono quer saber na hora, nao no relatorio de amanha.
router.get('/prospeccao-avisos', async (req: Request, res: Response) => {
  try {
    res.json(await rodarAvisosProspeccao());
  } catch (err: any) {
    logger.error('cron', 'prospeccao-avisos falhou', err);
    res.status(500).json({ error: 'falha', detail: String(err?.message || err) });
  }
});

router.get('/prospeccao-tick', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const result = await runProspeccaoApifyTick();
    res.json(result);
  } catch (err) {
    logger.error('cron', 'prospeccao-tick falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Renovação semanal do token do Instagram (dura 60d; renova quando falta <14d).
// Apontar o pinger semanal (GitHub Actions) pra cá. Gated por kill-switch.
router.get('/instagram-refresh-token', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const result = await refreshIgToken();
    res.json(result);
  } catch (err) {
    logger.error('cron', 'instagram-refresh-token falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Facebook: varredura manual dos comentários (a automática roda no
// /process-messages a cada 5min). Serve pra conferir na hora depois de um
// comentário de teste, sem esperar o tick.
router.get('/facebook-comentarios', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    res.json(await varrerComentariosFacebook());
  } catch (err) {
    logger.error('cron', 'facebook-comentarios falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Reconcilia users.plano com Stripe real (varre todas subs, pagina, e ajusta
// plano + limite por email). Disparado pelo master horário (.github/workflows/cron.yml).
// NÃO toca billing_status / past_due_since / dunning_last_day_sent — webhook é dono.
router.get('/sync-stripe-plans', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const result = await syncStripePlans();
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'sync-stripe-plans falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Winback de cancelados — varre subs canceladas no Stripe e dispara emails
// D+7 e D+30 pra clientes free que cancelaram (ex-dunning OU voluntários).
// Email-only, idempotente via winback_d7_sent_at / winback_d30_sent_at.
router.get('/winback', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const result = await runWinback();
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'winback falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Dunning de inadimplência — varre contas past_due, manda lembretes D1/D2/D3/D4
// e CANCELA sub no Stripe + rebaixa pra free no D5. Idempotente
// (dunning_last_day_sent garante que cada dia só é enviado uma vez).
router.get('/dunning', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const result = await runDunning();
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'dunning falhou', err);
    res.status(500).json({ error: 'Cron failed' });
  }
});

// Loop CAPI: fechamentos da planilha CONTRATOS → lead capturado → Meta (conversão
// de leads). Roda de hora em hora no master, mas é idempotente (dedup por lead_id
// → não remanda). Teste: /cron/capi-leads?dry=1
router.get('/capi-leads', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    const result = await runCapiLeads({ dry });
    res.json({ ok: true, dry, ...result });
  } catch (err: any) {
    logger.error('cron', 'capi-leads falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// Perfil do cliente bom: solar acima de 700 kWh que chegou a orçar → Meta.
// O sinal de contrato fechado é certo e raro (5 em 90 dias); este é o do meio do
// funil, que existe em volume. ?dry=1 lista quem seria reportado, sem enviar.
router.get('/capi-lead-qualificado', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    res.json({ ok: true, dry, ...(await runCapiLeadQualificado({ dry })) });
  } catch (err: any) {
    logger.error('cron', 'capi-lead-qualificado falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// Schedule de card novo → Meta (SAIU SEM MARCAR e card da Duda). O tick de verdade roda no fim do /process-messages.
// Por padrão é PRÉVIA: lê tudo e não chama o Meta nem grava (nem a marca de corte). ?enviar=1 faz a rodada de verdade.
// ?resgate_desde=<ISO>: modo resgate à mão (corte informado, sem tocar na marca, cards de até ~7 dias); data inválida = 400.
router.get('/capi-card-novo', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = !(req.query.enviar === '1' || req.query.enviar === 'true');
    const bruto = req.query.resgate_desde;
    let resgateDesdeMs: number | undefined;
    if (bruto !== undefined) {
      resgateDesdeMs = typeof bruto === 'string' ? Date.parse(bruto) : NaN;
      if (!Number.isFinite(resgateDesdeMs)) { res.status(400).json({ error: 'resgate_desde invalido (use uma data ISO)' }); return; }
      if (resgateDesdeMs > Date.now()) { res.status(400).json({ error: 'resgate_desde no futuro' }); return; }
    }
    res.json({ ok: true, dry, ...(await runCapiCardNovo({ dry, resgateDesdeMs })) });
  } catch (err: any) {
    logger.error('cron', 'capi-card-novo falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// Clientes quentes → Meta (público com valor + evento ao avançar card).
// ?dry=1 monta tudo e não chama o Meta nem grava; ?publico=1 refaz o público hoje
// mesmo se já rodou.
router.get('/clientes-quentes', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    const forcarPublico = req.query.publico === '1' || req.query.publico === 'true';
    res.json({ ok: true, dry, ...(await runClientesQuentes({ dry, forcarPublico })) });
  } catch (err: any) {
    logger.error('cron', 'clientes-quentes falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// Clientes ativos do SolarDoc → público do Meta usado só como exclusão.
// ?dry=1 só conta (não chama o Meta nem grava); ?forcar=1 refaz hoje mesmo se já rodou.
router.get('/clientes-ativos-solardoc', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    const forcar = req.query.forcar === '1' || req.query.forcar === 'true';
    res.json({ ok: true, dry, ...(await runClientesAtivosSolardoc({ dry, forcar })) });
  } catch (err: any) {
    logger.error('cron', 'clientes-ativos-solardoc falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

// Medidor dos pixels do Meta (só GET no Meta). ?dry=1 pula horário e trava, não grava e não avisa.
// /cron/meta-qualidade: nota de correspondência semanal (segunda, 12:00 UTC em diante).
// /cron/meta-conferencia: Meta x banco (compras e agendamentos dos 7 dias completos), diária, depois das 11:00 UTC.
router.get('/meta-qualidade', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  const dry = req.query.dry === '1' || req.query.dry === 'true';
  res.json({ ok: true, ...(await medirQualidadeSemanal({ dry })) });
});
router.get('/meta-conferencia', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  const dry = req.query.dry === '1' || req.query.dry === 'true';
  res.json({ ok: true, ...(await conferirMetaVsBanco({ dry })) });
});

// Digest de estoque baixo do Inventário (aba grátis). GATED: rodar manual /
// ?dry=1 primeiro pra conferir volume; só entra no master depois de adoção.
// O badge in-app já é o alerta sempre-ligado — o email é reforço opcional.
// /cron/inventory-low-stock?dry=1
router.get('/inventory-low-stock', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    const result = await runInventoryLowStockAlert({ dry });
    res.json({ ok: true, ...result });
  } catch (err: any) {
    logger.error('cron', 'inventory-low-stock falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

router.get('/master', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;

  // 2026-05-12: Email follow-up CNPJ REATIVADO em cadência reduzida
  // (5 emails em 30d, foco no Gerador de Proposta, disparo 8h30 BRT).
  // WhatsApp Carla continua pausado pra evitar novos bloqueios.
  // Pra reativar restantes: descomentar linhas [PAUSED-FOLLOWUP].
  const tasks: Array<[string, () => Promise<any>]> = [
    ['checkout-recovery',           () => runCheckoutAbandonRecovery()], // 1 email pra quem cadastrou e não passou cartão (4-72h)
    ['orphan-checkout-recovery',    () => recoverOrphanCheckouts()],     // PAGOU e NÃO cadastrou: link de conclusão (carência 30min, até 6d). Template aprovado 02/06.
    ['abandoned-checkout-recovery', () => recoverAbandonedCheckouts()],  // COMEÇOU e NÃO passou cartão (checkout.session.expired): email + WhatsApp p/ retomar
    ['followup-email-cnpj',         () => runFollowupCnpj()],            // 5 emails/30d — gerador de proposta
    // Free que JÁ cadastrou CNPJ e usa a plataforma (3+ docs): a cadência de CNPJ
    // exclui ele de propósito ("ative sua conta grátis" não faz sentido pra quem
    // ativou), e a Giovanna só alcança quem tem WhatsApp — 26 desses membros não
    // têm. Resultado: existia, tinha rota manual e teste, mas NUNCA rodou sozinho,
    // e 25 pessoas com até 16 documentos gerados nunca receberam um e-mail.
    // É e-mail (sem risco de ban), 3 toques com folga de 0/3/4 dias, contador próprio.
    ['upgrade-nudge',               () => runUpgradeNudge()],            // 3 emails — free engajado (3+ docs) → assinatura
    // Religado 12/08/2026: é E-MAIL, e o motivo da pausa de mai/2026 foi o ban da
    // linha Z-API — que não tem nada a ver com esta cadência. Pega quem tem empresa
    // cadastrada e está 7+ dias sem gerar documento, em cadência decrescente
    // (7→14→30→60→90 dias, para no 5º). Inclui PAGANTE de propósito: a cópia é
    // "sua conta está parada, é só abrir e gerar" — nada de "ative sua conta
    // grátis" — e assinante inativo é justamente quem cancela em 12 dias.
    ['no-contracts-reminder',       () => runNoContractsEmailReminder()], // lembrete de inativo por email
    // DESLIGADA até CONFIANCA_ENABLED=true (tick no-op barato sem ela). Nutrição
    // do assinante NOVO nos dias 1/3/7/14/30 — a janela em que metade de quem
    // cancela cancela (mediana 14,1 dias). Útil + fala de cliente, sem oferta.
    // Prévia sem enviar: GET /cron/confianca?seco=1
    ['confianca',                   () => runConfiancaNutricao()],       // 5 e-mails/30d — assinante novo
    // Braço de WhatsApp da mesma cadência, também DESLIGADO (CONFIANCA_WA_ENABLED).
    // 3 toques (dias 5/12/25), UMA imagem com legenda curta cada. Divide o teto
    // anti-ban da linha solardoc com a Giovanna (carlaThrottle), não abre outro.
    // Prévia sem enviar: GET /cron/confianca-whatsapp?seco=1
    ['confianca-whatsapp',          () => runConfiancaWhatsApp()],       // 3 cards/25d — assinante novo
    // 2026-06-30: WhatsApp Carla RELIGADO já como UMA persona (Giovanna) que leva
    //   o follow-up até a venda. Conserto feito: (1) o opener é salvo na sessão por
    //   user_id (registrarMsgProativa) → quando o cliente responde, a Giovanna lê o
    //   contexto e continua a MESMA conversa (não assume cega); (2) o opener é gerado
    //   na voz da Giovanna (não mais "Carla" seca) → uma pessoa só do 1º contato ao
    //   fechamento; (3) guarda anti-loop + saída pra humano no prompt da Giovanna.
    //   Teto anti-ban segue ativo (carlaThrottle, 4/h). Re-pausar = comentar as 2.
    //   2026-06-30: ARRANQUE controlado — guard dentroDaJanelaDeEnvio só deixa
    //   disparar HOJE entre 18:30–20:00 BRT (≈4 pessoas no tick das 19h). A partir
    //   de 01/jul o guard expira sozinho e a cadência volta 24/7 (4/h, ~96/dia).
    // [03/11/2026] A reconquista com a entrada de R$ 19 (curso-entrada-19) saiu do master e a rota crua /cron/curso-entrada-19 responde 410:
    // a oferta está fora de venda desde 20/10. Nada no código chama mais o runCursoEntradaBroadcast, com ou sem CAMPANHA_CURSO19_ON.
    // [03/11/2026] As cadências carla-sem-cnpj e carla-inativo da Giovanna saíram do master: a retomada de quem não paga é da Carla
    // (carla_retomada_usuarios, que roda só no /process-messages e por isso NÃO entra aqui).
    // Saúde da linha: o aviso que chega ANTES do bloqueio. Não manda mensagem
    // pra ninguém e não consulta IA, só lê números e avisa por e-mail quando a
    // razão saída/entrada, o pico por hora ou os contatos mudos passam do limite.
    // Existe porque nas TRÊS quedas a descoberta foi cliente reclamando, e em uma
    // delas 42 reuniões ficaram sem lembrete por 41 horas. Um alerta por dia.
    ['linha-saude',                 () => runLinhaSaudeMonitor()],
    // Retomada do 1x1 do SolarDoc. Igual ao curso19, NÃO dispara sozinha: exige
    // CARLA_RETOMADA_ON=true. Sem a variável é no-op barato.
    // Prévia sem enviar: GET /cron/carla-retomada?seco=1
    ['carla-retomada',              () => runCarlaRetomada()],
    // Sentinela do vácuo: quem escreveu pra linha e ficou sem resposta vira UM
    // resumo pro dono do produto. Não fala com cliente nenhum — cobra a gente.
    // De hora em hora basta: a régua dela é de 3h úteis. Prévia: ?dry=1.
    ['sentinela-vacuo',             () => runSentinelaVacuo()],
    ['lembrete-followup',           () => runLembreteFollowupTick()],
    ['reagenda-solar',              () => runReagendaSolarTick()], // solar: nao_atendeu volta pra agenda (rede de seguranca do tick de 2 min) // rede de segurança: se o tick de 2 min morrer, o master ainda entrega 1 lembrete por pessoa
    ['sync-social-windsor',         () => syncSocialWindsor()],      // métricas IG+TikTok → aba Redes do gerador
    ['ig-haters-resumo',            () => resumoDiarioHaters()],     // lista dos haters do dia por WhatsApp, 20h de Brasília, só com IG_HATERS_RESUMO_ON=true; lista vazia não manda; nunca lança
    ['ig-medidor',                  () => coletaDiariaIg()],         // medidor do @irmaosnaobra__: 1x/dia, só na hora 6 de Brasília, só leitura (IG_MEDIDOR_LIGADO); nunca lança
    ['insights-prewarm',             () => getInsights(true)],
    // cleanup-pro-docs saiu do master em 28/10/2026: nenhum documento é mais apagado.
    ['monthly-reset',               () => runMonthlyReset()],
    ['process-message-queue',       () => processMessageQueue()],
    // TICK QUE JÁ RODA NO /process-messages NÃO ENTRA AQUI. Regra da lista inteira,
    // e ela custou caro (bug de bd6f994): no minuto :00 os dois chamadores leem a
    // MESMA fila, os dois passam no teto — que é pré-claim, não trava nada — e a
    // mesma pessoa recebe a mensagem duas vezes. Quando a mensagem carrega oferta
    // de horário, a segunda ainda sobrescreve a primeira, e o "2" que o lead
    // responde passa a apontar pro horário da lista errada.
    //
    // O caso que ensinou isso era da agenda da Intersolar, removida em 02/09/2026.
    // A regra fica: ela vale pra toda linha desta lista, não valia só pra aquela.
    ['eletroposto-agenda',          () => runEletropostoAgendaTick()], // eletroposto: confirma ao marcar, bom dia no dia, avisa 1h e 5min antes (anti no-show)
    ['eletroposto-respostas',       () => runEletropostoRespostasTick()], // eletroposto: quem respondeu a automação vira recado pra equipe
    ['eletroposto-cobra-sim',       () => runEletropostoCobraSimTick()], // eletroposto: régua do SIM, cobra o SIM e libera o horário de quem não responde (EP_COBRA_SIM_OFF desliga)
    ['eletroposto-retorno',         () => runEletropostoRetornoTick()], // eletroposto: follow-up de retorno de quem perdeu o horário, com horário na mesa (EP_RETORNO_OFF desliga)
    ['eletroposto-nao-atendido',    () => runEletropostoNaoAtendidoFupTick()], // eletroposto: 19h, quem nao apareceu recebe a oportunidade e horarios pra remarcar (EP_FUP_NAOATENDIDO_OFF desliga)
    ['eletroposto-reagenda-auto',   () => runEletropostoReagendaAutoTick()], // eletroposto: vermelho QUENTE vencido volta pro próximo dia útil sozinho (até 2×)
    ['eletroposto-card-ping',       () => runEletropostoCardPingTick()],  // eletroposto: reenvia o card pro consultor quando o repasse de 12h troca o dono
    ['eletroposto-alerta-10min',    () => runEletropostoAlerta10minTick()], // eletroposto: 10 min antes da reunião CONFIRMADA, alerta no WhatsApp do dono (EP_ALERTA_10MIN_OFF desliga)
    ['eletroposto-ig-convite',      () => runEletropostoIgConviteTick()], // eletroposto: lead de Instagram não marca agenda — recebe UM convite pra LP (EP_IG_CONVITE_OFF desliga)
    ['solar-boas-vindas',           () => runSolarBoasVindasTick()],     // solar: recibo do cadastro pro cliente (SOLAR_BOASVINDAS_OFF desliga)
    ['solar-respostas',             () => runSolarRespostasTick()],      // solar: resposta do cliente vira recado pro consultor dono
    ['solar-giovanna',              () => runSolarAgendaGiovannaTick()], // solar: bom dia das 7h e "oi" 5 min antes, só na carteira da Giovanna e da Nilce (SOLAR_GIOVANNA_OFF desliga)
    // ['dunning', ...] saiu desta lista: roda em sequência DEPOIS do allSettled (ver `emSequencia`, abaixo).
    ['dispute-watch',                () => runDisputeWatch()],       // contestação aberta / aviso antecipado de fraude → email pro Thiago com o dossiê. Nada escutava disputa antes disso.
    ['sync-stripe-plans',           () => syncStripePlans()],       // reconcilia users.plano com Stripe real (horário)
    ['anual-pix-passos',            async () => (await import('../services/anualPixVarredura')).refazerPassosDoAnual()], // anual por Pix já liberado: refaz o passo que falhou (mensalidade, adicional, ferramentas, venda), até 10 por rodada; nunca lança
    ['pacote-efeitos',              async () => (await import('../services/produtos/pacoteVarredura')).refazerEfeitosDoPacote()], // pacote de ferramentas pago: termina os efeitos que ficaram pela metade (encerrar o adicional mensal), até 10 por rodada; nunca lança
    ['meta-purchase-redrive',       () => reDrivePendingPurchases()], // reenvia Purchase que não confirmou entrega (garante Meta = card-pass)
    ['winback',                     () => runWinback()],            // emails D+7 e D+30 pra cancelados
    ['email-retomada',              () => rodarEmailRetomada()],    // [18/11/2026] e-mail único para a base que não paga (grátis e ex-assinante): liga com EMAIL_RETOMADA_LIGADA=true (LIGADO na Vercel em 18/11/2026 a pedido do dono), 8h às 20h BRT, até 25 por rodada
    // ['pix-vip-reminder', ...] saiu desta lista: roda em sequência DEPOIS do dunning (ver `emSequencia`, abaixo).
    ['capi-leads',                  () => runCapiLeads()],         // loop: fechamento (planilha) → lead → Meta (conversão de leads, otimiza perfil)
    ['capi-lead-qualificado',       () => runCapiLeadQualificado()], // solar >700 kWh que orçou → Meta aprende o perfil do cliente bom (CAPI_QUALIFICADO_OFF desliga)
    ['clientes-quentes',            () => runClientesQuentes()],     // Meta aprende os melhores clientes: público com valor (1x/dia) + evento ao avançar card (CLIENTE_QUENTE_OFF / PUBLICO_QUENTE_OFF desligam)
    ['clientes-ativos-solardoc',    () => runClientesAtivosSolardoc()], // Meta: quem tem plano pago no SolarDoc vira público de exclusão, 1x/dia (PUBLICO_ATIVOS_SOLARDOC_OFF desliga)
    ['meta-qualidade',              () => medirQualidadeSemanal()],  // Meta: nota dos 3 pixels, segunda 12:00 UTC em diante (1x/semana ISO); aviso por e-mail se evento chave < 8 (MEDIDOR_META_OFF=1 desliga)
    ['meta-conferencia',            () => conferirMetaVsBanco()],    // Meta x banco: compras e agendamentos dos últimos 7 dias, 1x/dia depois das 11:00 UTC; aviso se divergir 30%+ (MEDIDOR_META_OFF=1 desliga)
    ['zapi-health',                 () => runZapiHealthCheck()],   // monitor: linha IO caída → 1 email pro Thiago (2 checagens seguidas). Toda a mensageria depende dela.
    ['sonda-documentos',            () => runSondaDocumentos()],   // monitor: assinante apanhando no documento (3× o mesmo doc em 30min, PDF que falhou, revisão barrada). Só avisa — não mexe em documento de ninguém.
    ['entrada-io-digest',           () => runEntradaIoDigest()],       // 12h e 18h: quem escreveu no 5040 hoje (ninguém responde por robô nessa linha)

    ['cidades-normalizar',          () => normalizarCidadesRecentes()], // cidade das fichas dos últimos 3 dias vira "Município-UF" (só ok/ddd, até 500 por rodada; nunca lança)

    // ['inventory-low-stock',         () => runInventoryLowStockAlert()], // [GATED] digest de estoque baixo — ligar após adoção do Inventário
  ];

  const settled = await Promise.allSettled(tasks.map(([, fn]) => fn()));
  const results = settled.map((r, i) => ({
    task:   tasks[i][0],
    status: r.status,
    ...(r.status === 'fulfilled' ? { res: r.value } : { error: String(r.reason) }),
  }));

  // WhatsApp FRIO em sequência (chefe-antiban, 04/11/2026): o dunning (D1-D4) e o lembrete de renovação do Pix passavam no espaçamento da
  // linha AO MESMO TEMPO que a recuperação de checkout (que continua no allSettled): com a linha parada há 15 min saíam até 3 frios colados.
  // Agora rodam aqui, com a ativação do pós-venda no fim, DEPOIS do allSettled e um depois do outro, cada um no seu try/catch (falha de um não impede o outro): o espaçamento
  // da linha precisa ver o carimbo de um antes de o outro rodar. Mesmo desenho da Carla no /process-messages.
  const emSequencia: Array<[string, () => Promise<unknown>]> = [
    ['dunning',          () => runDunning()],          // 5 dias: D0-D4 lembrete, D5 cancela+free
    ['pix-vip-reminder', () => runPixVipReminder()],   // avisa quem paga por Pix ~2d antes de vencer (e até 3 dias depois), com o Pix automático
    // [04/11/2026] Pós-venda da SolarDoc (2a: cobra a senha, transacional; 2b: convida à 1ª proposta, frio): por último dos frios de receita, para o
    // espaçamento ver o carimbo do dunning e do lembrete do Pix. ATIVACAO_POS_VENDA_OFF=1 corta os dois. O pedido de depoimento roda depois, no runPesquisasTick.
    ['ativacao-pos-venda', () => rodarAtivacaoPosVenda()],
    // [09/11/2026] Recepção de usuários novos (WhatsApp frio, 1 por rodada, depois o e-mail, até 10): logo DEPOIS do pós-venda, para o espaçamento da linha ver o
    // carimbo dele. Só o WhatsApp passa pelo portão da linha. RECEPCAO_OFF=1 corta os dois; o WhatsApp também espera a sonda (recep_sonda_ok).
    ['recepcao-whatsapp', () => rodarRecepcaoWhatsApp()],
    ['recepcao-email', () => rodarRecepcaoEmail()],
    // [05/11/2026, chefe-antiban] Pesquisa de satisfação (frio): saiu do allSettled; vai depois dos robôs de receita para o espaçamento ver o carimbo deles. 1 msg/tick; para com PESQUISA_WHATSAPP_OFF=1
    ['pesquisa-satisfacao', () => dispararPesquisaSatisfacao()],
  ];
  for (const [task, fn] of emSequencia) {
    try {
      results.push({ task, status: 'fulfilled', res: await fn() } as (typeof results)[number]);
    } catch (err) {
      results.push({ task, status: 'rejected', error: String(err) } as (typeof results)[number]);
    }
  }

  // [04/11/2026] As pesquisas (e-mails de saída e de depoimento, até 10/dia cada, e o pedido de depoimento da Carla, 1 por tick, robô
  // depoimento_pedido): por último, DEPOIS do dunning e do lembrete do Pix (receita passa na frente na linha), e fora de `results`.
  const pesquisaFeedback = await runPesquisasTick().catch((err) => ({ error: String(err) }));

  const failed = results.filter(r => r.status === 'rejected');
  if (failed.length) {
    logger.error('cron', 'master cron parcial', { failed });
  }

  res.json({ ok: true, results, pesquisa_feedback: pesquisaFeedback });
});

// Pesquisa de 3 perguntas com os 10 clientes mais contínuos (ago/2026), por
// WhatsApp. SEM ?enviar=1 a rota só MOSTRA a lista. O envio está LIGADO desde
// 18/08 (autorizado): o master cron horário manda UMA por tick, dentro do teto
// da linha, até esvaziar. Pra parar no meio: PESQUISA_WHATSAPP_OFF=1.
// Quantos receberiam o e-mail da retomada da base, por segmento. SÓ CONTA: nada é enviado nem gravado, com a campanha ligada ou não.
router.get('/email-retomada-contar', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    res.json({ ok: true, ...(await contarEmailRetomada()) });
  } catch (err: any) {
    logger.error('cron', 'email-retomada-contar falhou', err);
    res.status(500).json({ error: 'Cron failed', detail: String(err?.message || err) });
  }
});

router.get('/pesquisa-satisfacao', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    if (req.query.enviar !== '1') {
      const lista = await listarMelhoresClientes();
      return res.json({
        ok: true,
        modo: 'preview — nada foi enviado. Repita com &enviar=1 pra disparar.',
        ligada: process.env.PESQUISA_WHATSAPP_OFF !== '1',
        elegiveis: lista.length,
        pendentes: lista.filter((c) => !c.jaEnviado && c.telefone).length,
        semTelefone: lista.filter((c) => !c.telefone).length,
        clientes: lista.map((c) => ({
          nome: c.nome, email: c.email, telefone: c.telefone, fonteTelefone: c.fonteTelefone,
          docs30d: c.docs, diasAtivos30d: c.diasAtivos, pctDiasUteis: c.pctDiasUteis,
          ultimoDoc: c.ultimoDoc.slice(0, 10), jaEnviado: c.jaEnviado,
        })),
        exemploMensagem: lista[0] ? textoPesquisa(lista[0]) : null,
      });
    }
    const result = await dispararPesquisaSatisfacao();
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('cron', 'pesquisa-satisfacao falhou', err);
    res.status(500).json({ error: 'Cron failed', message: String(err) });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// AGENDA EM LOTE DO ELETROPOSTO (13/10/2026). Cria cards de reunião para
// investidores frios SEM nenhuma mensagem (ver services/io/agendaEmLote.ts).
//
//   POST /cron/agenda-em-lote  { dry, tipo, itens }   até 60 itens por chamada
//   POST /cron/agenda-em-lote/mover  { dry, itens: [{ id, quando }] }   muda só o quando
//   GET  /cron/agenda-em-lote/conferir                só leitura
//
// `dry` é OBRIGATÓRIO e precisa ser booleano: sem ele a chamada não é adivinhada
// como "de verdade". Com `dry: true` valida, checa duplicado e devolve o que
// gravaria, sem escrever nada.
// ─────────────────────────────────────────────────────────────────────────────
router.post('/agenda-em-lote', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  // Fecha sozinha depois de 14/10/2026 em Brasília (LOTE_ABERTO_ATE, no serviço):
  // o segredo de cron deste repo consta como exposto. Antes de qualquer leitura,
  // inclusive no `dry`. O GET de conferência abaixo continua.
  if (loteEncerrado()) {
    res.status(410).json({ ok: false, error: 'rota_encerrada' });
    return;
  }
  const b = (req.body || {}) as Record<string, unknown>;
  if (typeof b.dry !== 'boolean') {
    res.status(400).json({ ok: false, error: 'dry é obrigatório e precisa ser true ou false' });
    return;
  }
  if (typeof b.tipo !== 'string' || !(TIPOS_DO_LOTE as readonly string[]).includes(b.tipo)) {
    res.status(400).json({ ok: false, error: `tipo precisa ser um de: ${TIPOS_DO_LOTE.join(', ')}` });
    return;
  }
  if (!Array.isArray(b.itens)) {
    res.status(400).json({ ok: false, error: 'itens precisa ser uma lista' });
    return;
  }
  try {
    const r = await agendarEmLote(b.itens as any[], { dry: b.dry, tipo: b.tipo });
    res.status(r.ok ? 200 : 400).json(r);
  } catch (err) {
    logger.error('cron', 'agenda-em-lote falhou', err);
    res.status(500).json({ ok: false, error: 'falha', message: String((err as Error)?.message ?? err) });
  }
});

// MOVER cards do lote (13/10/2026). O almoço (12:00 às 13:30) foi travado e cards
// criados pelo lote caíram nele: esta rota muda o `quando` e só ele, sem mensagem
// e sem evento (ver `moverEmLote`). Corpo: { dry: boolean, itens: [{ id, quando }] }.
// Mesmas travas da criação: segredo de cron, e a rota fecha junto com a outra.
router.post('/agenda-em-lote/mover', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  if (loteEncerrado()) {
    res.status(410).json({ ok: false, error: 'rota_encerrada' });
    return;
  }
  const b = (req.body || {}) as Record<string, unknown>;
  if (typeof b.dry !== 'boolean') {
    res.status(400).json({ ok: false, error: 'dry é obrigatório e precisa ser true ou false' });
    return;
  }
  if (!Array.isArray(b.itens)) {
    res.status(400).json({ ok: false, error: 'itens precisa ser uma lista' });
    return;
  }
  try {
    const r = await moverEmLote(b.itens as any[], { dry: b.dry });
    res.status(r.ok ? 200 : 400).json(r);
  } catch (err) {
    logger.error('cron', 'agenda-em-lote/mover falhou', err);
    res.status(500).json({ ok: false, error: 'falha', message: String((err as Error)?.message ?? err) });
  }
});

router.get('/agenda-em-lote/conferir', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    res.json(await conferirLote());
  } catch (err) {
    logger.error('cron', 'agenda-em-lote/conferir falhou', err);
    res.status(500).json({ ok: false, error: 'falha', message: String((err as Error)?.message ?? err) });
  }
});

// ── AGENTES 5040 · A6: leitura do anúncio de origem (só leitura) ─────────────
// Das mensagens RECEBIDAS dos últimos N dias: quantas trazem bloco de anúncio,
// os ids achados, a contagem por produto e (com chaves=1) os NOMES dos campos do
// bloco. Nunca devolve valor de campo, telefone ou texto. ?meta=0 não chama a Meta.
router.get('/agentes-5040/anuncios', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const { relatorioAnuncios } = await import('../services/agentes5040/anuncio');
    const dias = parseInt(String(req.query.dias ?? '30'), 10);
    const r = await relatorioAnuncios(dias, { chaves: req.query.chaves === '1', meta: req.query.meta !== '0' });
    res.status(r.ok ? 200 : 500).json(r);
  } catch (err) {
    logger.error('cron', 'agentes-5040/anuncios falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// ── AGENTES 5040 · A2: ensaio (modo sombra) e replay. NADA é enviado a ninguém. ─────────────
// Ensaio: a cada 5 min (vercel.json), lead novo da linha IO; a agente escreve o que responderia e o
// rascunho vai para o bucket privado ensaio-5040. Nasce DESLIGADO (interruptor 'ensaio').
// ?dry=1 ignora o interruptor, usa o modelo (é a sonda de cache), não grava nem reserva; ?uma=1 = uma conversa.
//
// Canal de comando das sondas (services/agentes5040/comandos.ts): a rota do ensaio, ANTES de tudo e mesmo com o
// interruptor desligado, executa o comando que o orquestrador gravou em system_state.ag5040_comando. A ligação das
// ações fica aqui (e não no módulo do ensaio) para o ensaio nunca alcançar o envio. Resultado sem dado pessoal.
function acoesDoComando(): MapaAcoes {
  return {
    sonda_armazem: async () => (await import('../services/agentes5040/armazem')).sondarArmazem(),
    ensaio_dry: async () => (await import('../services/agentes5040/ensaio')).runEnsaioTick({ dry: true, uma: true }),
    replay_dry: async p => (await import('../services/agentes5040/replay')).runReplay({
      desde: p.desde as Date, ate: p.ate as Date, maxConversas: p.maxConversas as number, maxTurnos: p.maxTurnos as number, dry: true,
    }),
    anuncios: async p => (await import('../services/agentes5040/anuncio')).relatorioAnuncios(p.dias as number, { chaves: false, meta: true }),
    ficha_dry: async () => runFichaConsultorTick({ dry: true }),
    ficha_sonda: async p => (await import('../services/agentes5040/fichaTick')).sondaFichaNoCard(p.card as number),
    ficha_teste: async () => (await import('../services/agentes5040/fichaTick')).enviarFichaDeTeste(RESUMO_DESTINO),
    sentinela_seco: async () => rodarSentinelaFerramentas(
      depsRodadaReais({
        principal: supabase, gerador: supabaseGerador, novoAnthropic,
        enviar: (texto, opts) => enviarAviso(texto, RESUMO_DESTINO, {}, opts),
        registrar: (nivel, msg, dado) => (nivel === 'erro' ? logger.error('sentinela-ferr', msg, dado) : logger.info('sentinela-ferr', msg, dado)),
      }),
      { seco: true },
    ),
    sentinela_sonda: async () => (await import('../services/agentes5040/sentinelaSonda')).sondaSentinela(supabase),
    pix_sonda: async () => (await rodarPixTxidSonda()).corpo,
    vivo_seco: async () => (await import('../services/agentes5040/vivo')).runVivoTick({ dry: true }),
    posse_sonda: async () => (await import('../services/agentes5040/posseSonda')).sondaPosse(),
  };
}

router.get('/agentes-5040/ensaio', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const comando = await executarComandoPendente({
      ...depsDoBanco(supabase),
      acoes: acoesDoComando(),
      registrar: (nivel, msg, dado) => (nivel === 'erro' ? logger.error('cron', `comando 5040: ${msg}`, dado) : logger.info('cron', `comando 5040: ${msg}`, dado)),
    });
    // Rodou um comando: esta chamada já gastou o tempo da função. O ensaio segue no próximo ciclo de 5 min.
    if (comando.estado === 'executado') { res.json({ ok: comando.ok !== false, comando }); return; }
    const { runEnsaioTick } = await import('../services/agentes5040/ensaio');
    const r = await runEnsaioTick({ dry: req.query.dry === '1', uma: req.query.uma === '1' });
    res.status(r.ok ? 200 : 500).json(comando.estado === 'nenhum' ? r : { ...r, comando });
  } catch (err) {
    logger.error('cron', 'agentes-5040/ensaio falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// ── AGENTES 5040 · Fase B: a rodada viva (B1c-3). RESPONDE DE VERDADE, só conversa com posse viva de dona ligada e
// no escopo (interruptor duda_vivo + ag5040_vivo_alvo). Cron próprio de 2 em 2 minutos (vercel.json), trava única
// ag5040_vivo_lock. Sem nada ligado não lê o banco. ?dry=1 faz tudo menos reservar, enviar, atualizar a posse e
// mandar ficha, e devolve o relatório (inclui as bolhas que sairiam). Protegida como as outras rotas de cron.
router.get('/agentes-5040/vivo', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const { runVivoTick } = await import('../services/agentes5040/vivo');
    const r = await runVivoTick({ dry: req.query.dry === '1' });
    // Rastro de que a rodada rodou (sem telefone, sem texto). Rodada seca não deixa rastro; com tudo desligado só o log,
    // para não criar uma escrita a cada 2 min sem necessidade.
    if (!r.dry) {
      logger.info('cron', 'agentes-5040/vivo rodou', {
        ligado: r.ligado, conversas_vistas: r.conversasVistas, elegiveis: r.elegiveis, enviadas: r.enviadas, parou: r.parou,
      });
      if (r.ligado) {
        try {
          const nomeRastro = 'ag5040_vivo_ultima';
          const { error } = await supabase.from('system_state').upsert({
            key: nomeRastro,
            value: { em: new Date().toISOString(), ligado: r.ligado, conversas_vistas: r.conversasVistas, enviadas: r.enviadas, parou: r.parou },
            updated_at: new Date().toISOString(),
          }, { onConflict: 'key' });
          if (error) logger.warn('cron', 'agentes-5040/vivo: rastro não gravado', { code: (error as { code?: string }).code ?? null });
        } catch (e) {
          logger.warn('cron', 'agentes-5040/vivo: rastro não gravado', { code: (e as { code?: string } | null)?.code ?? 'excecao' });
        }
      }
    }
    res.status(r.ok ? 200 : 500).json(r);
  } catch (err) {
    logger.error('cron', 'agentes-5040/vivo falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// ── AGENTES 5040 · a fila de agenda da Duda (B1d-2, correção 8): confirmação de horário e volta honesta que a bolha do
// turno não pôde levar. Relógio PRÓPRIO de 2 em 2 minutos (vercel.json), independente de qualquer *_vivo ligado: fora das
// 7h às 21h (Brasília) sai sem ler nada, fila vazia custa 1 leitura, trava própria com token. ?dry=1 faz tudo menos
// reservar, enviar, apagar da fila e travar. Protegida como as outras rotas de cron.
router.get('/agentes-5040/agenda', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const { runAgendaTick } = await import('../services/agentes5040/agendaEnvio');
    const r = await runAgendaTick({ dry: req.query.dry === '1' });
    if (!r.dry && r.comFila) {
      logger.info('cron', 'agentes-5040/agenda rodou', {
        enviadas: r.agenda?.enviadas ?? 0, descartadas: r.agenda?.descartadas ?? 0, mantidas: r.agenda?.mantidas ?? 0, parou: r.agenda?.parou ?? null,
      });
    }
    res.status(r.ok ? 200 : 500).json(r);
  } catch (err) {
    logger.error('cron', 'agentes-5040/agenda falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// ── AGENTES 5040 · a Base (B4b): a retomada fria de quem parou de responder (baseEnvio.ts, robô base_retomada_5040).
// Relógio PRÓPRIO de 10 em 10 minutos (vercel.json), fora da rodada viva e do /process-messages, UM envio por rodada, só 9h às 20h
// (segunda a sábado). Sem a Duda nem a Helena ligadas, sai sem ler nada além do interruptor. A vez da rodada é um insert por
// faixa de 10 minutos. ?dry=1 lista as posses avaliadas e o motivo de cada uma, sem reservar, sem chamar o modelo, sem enviar e
// sem gravar nada. Protegida como as outras rotas de cron.
router.get('/agentes-5040/base', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const { runBaseTick } = await import('../services/agentes5040/baseEnvio');
    const r = await runBaseTick({ dry: req.query.dry === '1' });
    if (!r.dry && r.ligado) {
      logger.info('cron', 'agentes-5040/base rodou', {
        avaliadas: r.avaliadas, elegiveis: r.elegiveis, enviou: r.enviou, motivo: r.motivo, chamadas_ia: r.chamadasIA,
      });
    }
    res.status(r.ok ? 200 : 500).json(r);
  } catch (err) {
    logger.error('cron', 'agentes-5040/base falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// ── AGENTES 5040 · a nota diária de cada conversa (qualidade.ts). Roda às 07:00 e 07:30 de Brasília (10:00 e 10:30 UTC):
// lê as conversas em que a agente falou ONTEM, chama a IA uma vez por conversa e grava a nota no bucket privado do ensaio.
// A segunda rodada pega o que a primeira deixou por tempo ou por teto. ?dry=1 só lista as candidatas e quantas já têm nota
// (não chama a IA, não grava). ?dia=AAAA-MM-DD reprocessa um dia; ?limite=N limita as conversas da rodada. Interruptor
// `qualidade` desligado = responde ok sem fazer nada. Protegida como as outras rotas de cron.
router.get('/agentes-5040/qualidade', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const { runQualidadeTick } = await import('../services/agentes5040/qualidade');
    const dia = typeof req.query.dia === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.dia) ? req.query.dia : undefined;
    const n = parseInt(String(req.query.limite ?? ''), 10);
    const r = await runQualidadeTick({ dry: req.query.dry === '1', dia, limite: Number.isInteger(n) && n > 0 ? n : undefined });
    if (!r.dry && r.ligado) {
      logger.info('cron', 'agentes-5040/qualidade rodou', {
        dia: r.dia, candidatas: r.candidatas, ja_tinham_nota: r.jaTinhamNota, avaliadas: r.avaliadas, chamadas_ia: r.chamadasIA, parou: r.parou,
        perguntas_criadas: r.perguntas.criadas, perguntas_somadas: r.perguntas.somadas,
      });
    }
    res.status(r.ok ? 200 : 500).json(r);
  } catch (err) {
    logger.error('cron', 'agentes-5040/qualidade falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// ── AGENTES 5040 · o relatório semanal de melhoria (melhoria.ts). Segunda 07:45 de Brasília (10:45 UTC), depois das duas
// rodadas da nota diária: lê as notas dos 7 dias anteriores, aponta os problemas que mais se repetiram e propõe o texto novo
// da regra (uma chamada à IA por agente com problema, no máximo 3). É SÓ RELATÓRIO: nada muda na agente. ?dry=1 só conta
// (não chama a IA, não grava, não manda e-mail); ?semana=AAAA-MM-DD (uma segunda) refaz outra semana; ?forcar=1 refaz o que já
// existe. Relatório novo (a semana não tinha antes) com itens vira UM e-mail ao dono (sendOpsAlert); completar um relatório com `falhou` ou refazer com forcar não manda de novo; falha no e-mail não derruba a rota. O e-mail só vai
// em rota de cron porque a pasta agentes5040/ não importa cliente de envio. Interruptor `qualidade` desligado = não roda.
router.get('/agentes-5040/melhoria', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const { runMelhoriaTick, ASSUNTO_EMAIL, corpoDoEmail } = await import('../services/agentes5040/melhoria');
    const semana = typeof req.query.semana === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.semana) ? req.query.semana : undefined;
    const r = await runMelhoriaTick({ dry: req.query.dry === '1', semana, forcar: req.query.forcar === '1' });
    if (!r.dry && r.ligado) {
      logger.info('cron', 'agentes-5040/melhoria rodou', {
        semana: r.semana, notas_lidas: r.notasLidas, com_problema: r.notasComProblema, chamadas_ia: r.chamadasIA, gravou: r.gravou,
        itens: r.itens, poucos_dados: r.poucosDados, pulou: r.pulou, falhou: r.falhou.length,
      });
    }
    if (!r.dry && r.novo && !r.poucosDados && r.itens > 0) {
      try {
        const { sendOpsAlert } = await import('../utils/mailer');
        await sendOpsAlert(ASSUNTO_EMAIL, corpoDoEmail(r.semana, r.notasLidas, r.top3));
      } catch (errMail) {
        logger.warn('cron', 'agentes-5040/melhoria: e-mail não saiu', { erro: String((errMail as { message?: string })?.message ?? errMail).slice(0, 120) });
      }
    }
    res.status(r.ok ? 200 : 500).json(r);
  } catch (err) {
    logger.error('cron', 'agentes-5040/melhoria falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// Replay de conversas passadas: ?desde=ISO&ate=ISO (padrão: os últimos 30 dias), &maxConversas=5&maxTurnos=8&dry=1.
router.get('/agentes-5040/replay', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const { runReplay } = await import('../services/agentes5040/replay');
    const agora = new Date();
    const data = (v: unknown, padrao: Date): Date => {
      const d = new Date(String(v ?? ''));
      return typeof v === 'string' && v && Number.isFinite(d.getTime()) ? d : padrao;
    };
    const inteiro = (v: unknown): number | undefined => {
      const n = parseInt(String(v ?? ''), 10);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    const r = await runReplay({
      desde: data(req.query.desde, new Date(agora.getTime() - 30 * 86_400_000)),
      ate: data(req.query.ate, agora),
      maxConversas: inteiro(req.query.maxConversas),
      maxTurnos: inteiro(req.query.maxTurnos),
      dry: req.query.dry === '1',
    });
    res.status(r.ok ? 200 : 500).json(r);
  } catch (err) {
    logger.error('cron', 'agentes-5040/replay falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// Sonda do armazém: escreve, lê, confirma que não sobrescreve, lista, apaga e confirma bucket privado.
router.get('/agentes-5040/sonda-armazem', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const { sondarArmazem } = await import('../services/agentes5040/armazem');
    const r = await sondarArmazem();
    res.status(r.ok ? 200 : 500).json(r);
  } catch (err) {
    logger.error('cron', 'agentes-5040/sonda-armazem falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// ── A7: sonda do "mesmo comprovante não libera duas vezes" ───────────────────
// Só a camada de reserva/validação: grava um código de TESTE para o dono A, confere
// que o dono B é recusado e que o A segue, e apaga a chave no fim (mesmo se falhar
// no meio). Telefones fictícios; não chama nenhum caminho de liberação e não mexe
// no acesso de ninguém.
// O corpo vive numa função para o canal de comando (ação pix_sonda) rodar a MESMA sonda.
async function rodarPixTxidSonda(): Promise<{ status: number; corpo: Record<string, unknown> }> {
  let chave: string | null = null;
  try {
    const { reservarTxid, txidDeOutroNumero, chaveTxid, normalizarTxid } =
      await import('../services/agents/whatsapp/pixComprovanteService');
    const { hmacDe } = await import('../services/agentes5040/hmac');
    if (!hmacDe('teste')) {
      return { status: 200, corpo: { ok: true, ligada: false, motivo: 'sem segredo de HMAC: checagem desligada' } };
    }
    const txid = normalizarTxid(`SONDAPIXTXIDTESTE${Date.now()}${Math.floor(Math.random() * 1e6)}`);
    if (!txid) return { status: 500, corpo: { ok: false, error: 'txid de teste ilegível' } };
    chave = chaveTxid(txid);
    const A = '00000000001';
    const B = '00000000002';
    const a1 = await reservarTxid(txid, A, 1);
    const b = await reservarTxid(txid, B, 1);
    const a2 = await reservarTxid(txid, A, 1);
    const bVe = await txidDeOutroNumero(txid, B);
    const aVe = await txidDeOutroNumero(txid, A);
    const { data: gravada } = await supabase.from('system_state').select('value').eq('key', chave).maybeSingle();
    const texto = JSON.stringify({ chave, valor: (gravada as { value?: unknown } | null)?.value ?? null });
    const semTelefone = !texto.includes(A) && !texto.includes(B);
    const passos = { a_primeira: a1, b_recusado: b, a_de_novo: a2, validar_b_recusa: bVe, validar_a_passa: !aVe, sem_telefone: semTelefone };
    const ok = a1 === 'seguir' && b === 'outro' && a2 === 'seguir' && bVe === true && aVe === false && semTelefone;
    return { status: ok ? 200 : 500, corpo: { ok, ligada: true, passos } };
  } catch (err) {
    logger.error('cron', 'pix-txid-sonda falhou', err);
    return { status: 500, corpo: { ok: false, error: 'falha', message: String((err as Error)?.message ?? err) } };
  } finally {
    if (chave) {
      try { await supabase.from('system_state').delete().eq('key', chave); }
      catch (err) { logger.error('cron', 'pix-txid-sonda: não apaguei a chave de teste', err); }
    }
  }
}
router.get('/pix-txid-sonda', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  const r = await rodarPixTxidSonda();
  res.status(r.status).json(r.corpo);
});

// Sentinela das ferramentas (7h20 de Brasília): vencimentos, saldo e cota das ferramentas pagas
// mais o resumo da Giovanna, numa mensagem só e só quando algo pede ação. Calada quando tudo está
// em dia. Nasce desligada: liga pelo interruptor `sentinela` (env AGENTES5040_SENTINELA ou a chave
// ag5040_interruptores). ?seco=1 devolve o texto sem enviar nem gravar nada, mesmo desligada.
router.get('/sentinela-ferramentas', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const r = await rodarSentinelaFerramentas(
      depsRodadaReais({
        principal: supabase, gerador: supabaseGerador, novoAnthropic,
        enviar: (texto, opts) => enviarAviso(texto, RESUMO_DESTINO, {}, opts),
        registrar: (nivel, msg, dado) => (nivel === 'erro' ? logger.error('sentinela-ferr', msg, dado) : logger.info('sentinela-ferr', msg, dado)),
      }),
      { seco: req.query.seco === '1' },
    );
    res.status(r.ok ? 200 : 500).json(r);
  } catch (err) {
    logger.error('cron', 'sentinela-ferramentas falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// Sonda da sentinela: foto da Giovanna escreve/lê/apaga e a reserva do dia só deixa um vencer
// (2º insert = 23505). Só chaves de teste, não envia nada.
router.get('/sentinela-ferramentas/sonda', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const { sondaSentinela } = await import('../services/agentes5040/sentinelaSonda');
    const r = await sondaSentinela(supabase);
    res.status(r.ok ? 200 : 500).json(r);
  } catch (err) {
    logger.error('cron', 'sentinela-ferramentas/sonda falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

// ── A4: a ficha ao consultor. Quem dispara de verdade é a tarefa `ficha_5040` do /process-messages. ──
// ?dry=1 mostra o que a rodada faria (só ids e estado: sem IA, sem reserva, sem envio, sem nome nem campo do card).
// ?sonda=1&card=<id> escreve a ficha de teste NAQUELE card, confere a primeira linha e as colunas
// derivadas pelo gatilho do banco, e restaura tudo. ?teste=1 manda uma ficha inventada SÓ ao celular
// do dono (RESUMO_DIA_WHATS). Sem nenhum dos três, roda a rodada normal (exige o interruptor `ficha` ligado). Os três modos de prova funcionam com ele desligado.
router.get('/ficha-5040', async (req: Request, res: Response) => {
  if (!verifyCronSecret(req, res)) return;
  try {
    const fichaTick = await import('../services/agentes5040/fichaTick');
    if (req.query.sonda === '1') {
      const id = Number(req.query.card);
      if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ ok: false, error: 'card invalido' }); return; }
      const r = await fichaTick.sondaFichaNoCard(id);
      res.status(r.ok ? 200 : 500).json(r);
      return;
    }
    if (req.query.teste === '1') {
      const r = await fichaTick.enviarFichaDeTeste(RESUMO_DESTINO);
      res.status(r.enviado ? 200 : 429).json({ ok: r.enviado, ...r });
      return;
    }
    res.json({ ok: true, ...(await fichaTick.runFichaConsultorTick({ dry: req.query.dry === '1' })) });
  } catch (err) {
    logger.error('cron', 'ficha-5040 falhou', err);
    res.status(500).json({ ok: false, error: 'falha' });
  }
});

export default router;
