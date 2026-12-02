// ─────────────────────────────────────────────────────────────────────────────
// Rotas do Instagram nativo: webhook (comentários/mensagens), OAuth (Login do
// Instagram) e endpoints do painel (status/posts). Montado em /instagram no app.ts.
// O corpo do webhook chega como Buffer (express.raw) pra validar o HMAC no corpo cru.
// ─────────────────────────────────────────────────────────────────────────────

import { Router, Request, Response } from 'express';
import { logger } from '../utils/logger';
import {
  igEnv, verifyHmac, authorizeUrl, exchangeCode, exchangeLongToken, getMe,
  registrarContaOAuth, subscribeApps, getIgConfig, getMedia, getInsights,
  getIgConfigPorIgUserId, contaDeConfig, registrarContaDesconhecida, registrarEntryDesconhecido, IgConta,
} from '../services/instagram/igClient';
import { handleComment, handleMessage, drainIgQueue } from '../services/instagram/igEngine';

const router = Router();

/**
 * De qual conta é este evento do webhook? A IO nunca pode ficar muda, então a regra é "conta conhecida de fora ganha;
 * o resto é da conta padrão":
 *   1. algum id candidato casa com uma conta CONHECIDA do ig_config que NÃO é a padrão → é dela. Se ela está
 *      desligada (ativo=false) o evento é ignorado e fica um `conta_desconhecida` (motivo `desligada`): ele NÃO cai na IO;
 *   2. casa com a padrão → a padrão;
 *   3. não casa com nenhuma conta conhecida → a padrão (o comportamento de sempre) e o id fica registrado em
 *      `entry_id_desconhecido` (uma vez por id por hora).
 * Candidatos: `entry.id`; em DM, também `recipient.id` (a nossa conta); em eco, `sender.id` (a nossa conta).
 * (O `entry.id` do webhook nunca foi medido nos eventos da IO; o `recipient.id` das DMs dela é o ig_user_id da linha 1.)
 */
async function contaDoEvento(
  candidatos: unknown[], padrao: Awaited<ReturnType<typeof getIgConfig>>, onde: string,
): Promise<IgConta | null> {
  const ids = [...new Set(candidatos.map(x => (x == null ? '' : String(x).trim())).filter(Boolean))];
  const idPadrao = padrao?.ig_user_id ? String(padrao.ig_user_id) : '';
  let casouPadrao = !ids.length;                      // evento sem nenhum id: compatibilidade, vai pra padrão
  const desconhecidos: string[] = [];
  for (const id of ids) {
    if (idPadrao && id === idPadrao) { casouPadrao = true; continue; }
    const outra = await getIgConfigPorIgUserId(id);
    if (!outra) { desconhecidos.push(id); continue; }
    if (outra.id === 1 || outra.id == null) { casouPadrao = true; continue; }          // a linha 1 é sempre a padrão
    if (outra.ativo === false) { await registrarContaDesconhecida(id, 'desligada'); return null; }
    return contaDeConfig(outra, false);
  }
  if (!casouPadrao) for (const id of desconhecidos) await registrarEntryDesconhecido(id, onde);
  if (padrao && padrao.ativo === false) { await registrarContaDesconhecida(idPadrao, 'conta_padrao_desligada'); return null; }
  // Sem config da padrão no banco: segue como antes, com ig_user_id vazio.
  return padrao ? contaDeConfig(padrao, true) : { id: 1, ig_user_id: '', padrao: true, pausa_humano_horas: null };
}

// Handshake de verificação do webhook (GET).
router.get('/webhook', (req: Request, res: Response): void => {
  const { verifyToken } = igEnv();
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token && verifyToken && token === verifyToken) {
    res.status(200).send(String(challenge || ''));
  } else {
    res.sendStatus(403);
  }
});

// Recebe eventos (POST). Valida HMAC, enfileira, responde 200 rápido.
router.post('/webhook', async (req: Request, res: Response): Promise<void> => {
  const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
  if (!verifyHmac(raw, req.headers['x-hub-signature-256'] as string | undefined)) {
    res.sendStatus(403); return;
  }
  let body: any;
  try { body = JSON.parse(raw.toString('utf8')); } catch { res.sendStatus(400); return; }

  // Só evento do Instagram entra aqui. A Página do Facebook usa o MESMO app, e
  // quando ela passa a ter o app inscrito (subscribed_apps) ela começa a mandar
  // `entry.messaging` com PSID de Messenger neste mesmo endereço. Sem esta
  // linha, esse PSID entrava no motor do Instagram e ia responder em
  // /{ig-user}/messages com um id que não é do Instagram: resposta na conta
  // errada, ou enxurrada de falha no app de onde a Carla também fala.
  // O Facebook é atendido por varredura (fbComentarios/fbMensagens), não aqui.
  if (body.object && body.object !== 'instagram') { res.sendStatus(200); return; }

  // Responde já; mas enfileira ANTES de encerrar (serverless congela após a resposta).
  try {
    const padrao = await getIgConfig();
    for (const entry of body.entry || []) {
      const comentarios = (entry.changes || []).filter((c: any) => c?.field === 'comments' && c.value);
      if (comentarios.length) {
        const contaEntry = await contaDoEvento([entry?.id], padrao, 'entry');
        if (contaEntry) for (const change of comentarios) await handleComment(change.value, contaEntry);
      }
      for (const msg of entry.messaging || []) {
        // Eco: a nossa conta é o `sender`; mensagem recebida: é o `recipient`.
        const eco = !!msg?.message?.is_echo;
        const conta = await contaDoEvento([entry?.id, eco ? msg?.sender?.id : msg?.recipient?.id], padrao, 'messaging');
        if (conta) await handleMessage(msg, conta);
      }
    }
  } catch (err) {
    logger.error('ig', 'webhook processamento falhou', err);
  }
  res.sendStatus(200);
});

// Inicia o login: manda pro authorize do Instagram.
router.get('/oauth/start', (_req: Request, res: Response): void => {
  const { appId, redirectUri } = igEnv();
  if (!appId || !redirectUri) { res.status(503).send('Instagram não configurado (falta IG_APP_ID / IG_REDIRECT_URI).'); return; }
  res.redirect(authorizeUrl());
});

// Callback do OAuth: troca code → token longo, salva, assina webhooks.
router.get('/oauth/callback', async (req: Request, res: Response): Promise<void> => {
  const code = String(req.query.code || '');
  if (!code) { res.status(400).send('Sem code.'); return; }
  try {
    const { token: shortToken } = await exchangeCode(code);
    const { token, expiresIn } = await exchangeLongToken(shortToken);
    const me = await getMe(token);
    // Upsert por ig_user_id: reconectar a IO atualiza a linha dela; conta nova entra numa linha nova,
    // DESLIGADA (ativo=false). Nunca grava no id 1 uma conta de outro ig_user_id.
    const r = await registrarContaOAuth({
      ig_user_id: String(me.user_id), username: me.username, name: me.name,
      profile_picture_url: me.profile_picture_url, access_token: token,
      token_expires_at: new Date(Date.now() + expiresIn * 1000).toISOString(),
    });
    await subscribeApps(me.user_id, token);
    const dash = (process.env.DASHBOARD_URL || 'https://solardoc.app').replace(/\/$/, '');
    res.redirect(`${dash}/gerador?ig=${r.criada ? 'conta-nova' : 'conectado'}`);
  } catch (err: any) {
    logger.error('ig', 'oauth callback falhou', err);
    res.status(500).send('Falha ao conectar o Instagram: ' + String(err?.message || err));
  }
});

// Status pro painel — SEM o token (só dados públicos).
router.get('/status', async (_req: Request, res: Response): Promise<void> => {
  const { enabled, appId } = igEnv();
  const cfg = await getIgConfig();
  res.json({
    configurado: !!appId,
    ligado: enabled,
    conectado: !!(cfg?.access_token && cfg?.ig_user_id),
    username: cfg?.username || null,
    profile_picture_url: cfg?.profile_picture_url || null,
    token_expires_at: cfg?.token_expires_at || null,
  });
});

// Métricas da conta (seguidores, posts, alcance).
router.get('/insights', async (_req: Request, res: Response): Promise<void> => {
  const cfg = await getIgConfig();
  if (!cfg?.access_token || !cfg.ig_user_id) { res.json({ error: 'sem conta' }); return; }
  try { res.json(await getInsights(cfg.ig_user_id, cfg.access_token)); }
  catch (err: any) { res.status(500).json({ error: String(err?.message || err) }); }
});

// Posts recentes pro seletor visual (usa o token no servidor).
router.get('/media', async (_req: Request, res: Response): Promise<void> => {
  const cfg = await getIgConfig();
  if (!cfg?.access_token || !cfg.ig_user_id) { res.json({ data: [] }); return; }
  try { res.json({ data: await getMedia(cfg.ig_user_id, cfg.access_token) }); }
  catch (err: any) { res.status(500).json({ error: String(err?.message || err) }); }
});

// Drenagem manual (opcional; a fila também é drenada pelo cron).
router.post('/drain', async (_req: Request, res: Response): Promise<void> => {
  try { res.json({ ok: true, ...(await drainIgQueue()) }); }
  catch (err: any) { res.status(500).json({ error: String(err?.message || err) }); }
});

// Callback de desautorização (Meta chama quando o usuário remove o app). Exigido
// pelas configurações de login da empresa antes do App Review. Responde 200.
router.post('/deauth', (_req: Request, res: Response): void => {
  logger.info('ig', 'deauthorize recebido');
  res.sendStatus(200);
});
router.get('/deauth', (_req: Request, res: Response): void => { res.sendStatus(200); });

// Callback de exclusão de dados (spec da Meta): responde JSON com URL de status +
// código de confirmação. A página pública de instruções é /exclusao-de-dados.
router.post('/data-deletion', (_req: Request, res: Response): void => {
  const code = 'del_' + Date.now().toString(36);
  res.json({ url: 'https://solardoc.app/exclusao-de-dados', confirmation_code: code });
});
router.get('/data-deletion', (_req: Request, res: Response): void => {
  res.redirect('https://solardoc.app/exclusao-de-dados');
});

export default router;
