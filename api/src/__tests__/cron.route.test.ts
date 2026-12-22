import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';

// A ordem das chamadas do /master: o dunning e o lembrete do Pix rodam DEPOIS do allSettled, um depois do outro.
const ordem = vi.hoisted(() => ({ log: [] as string[], dunning: null as null | (() => Promise<unknown>), pix: null as null | (() => Promise<unknown>) }));
vi.mock('../services/dunningService', () => ({
  runDunning: vi.fn(async () => { ordem.log.push('dunning:ini'); if (ordem.dunning) return ordem.dunning(); await Promise.resolve(); ordem.log.push('dunning:fim'); return { scanned: 0, notified: 0, canceled: 0 }; }),
  sendDunningDay0: vi.fn(), sendDunningRecovered: vi.fn(), cancelStripeSubsForEmail: vi.fn(async () => 0),
}));
vi.mock('../services/agents/whatsapp/pixVipReminderService', () => ({
  runPixVipReminder: vi.fn(async () => { ordem.log.push('pix:ini'); if (ordem.pix) return ordem.pix(); return { enviados: 0, pulados: 0, erros: 0 }; }),
}));

vi.mock('../services/solardoc/ativacaoPosVenda', () => ({
  rodarAtivacaoPosVenda: vi.fn(async () => { ordem.log.push('ativacao:ini'); return { senha: { enviados: 0 }, proposta: { enviados: 0 } }; }),
}));

vi.mock('../services/solardoc/recepcaoNovoUsuario', () => ({
  rodarRecepcaoWhatsApp: vi.fn(async () => { ordem.log.push('recepcao-whatsapp:ini'); return { enviados: 0, pulados: 0, erros: 0 }; }),
  rodarRecepcaoEmail: vi.fn(async () => { ordem.log.push('recepcao-email:ini'); return { enviados: 0, pulados: 0, erros: 0 }; }),
}));

// ─── mocks antes do import de app ───────────────────────────────────
vi.mock('../utils/supabase', () => ({
  supabase: {
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq:     vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      not:    vi.fn().mockReturnThis(),
      lte:    vi.fn().mockReturnThis(),
      in:     vi.fn().mockReturnThis(),
      lt:     vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null }),
      limit:  vi.fn().mockResolvedValue({ data: [], error: null }),
    })),
    storage: { from: vi.fn(() => ({ remove: vi.fn() })) },
  },
}));
// O banco do Gerador também precisa ser fake: várias tarefas do /master e do
// /process-messages leem dele (agenda do eletroposto, prospecção, grupo diário).
// Sem este mock o teste abre conexão de verdade e estoura o timeout de 5s — o
// que reprova a rota por causa da rede, não por causa do código.
vi.mock('../utils/supabaseGerador', () => {
  const q: any = new Proxy({}, {
    get(_t, prop: string) {
      if (prop === 'then') return undefined;                       // não é promise
      if (prop === 'single' || prop === 'maybeSingle') return vi.fn().mockResolvedValue({ data: null, error: null });
      if (prop === 'limit') return vi.fn().mockResolvedValue({ data: [], error: null });
      return vi.fn(() => q);                                       // select/eq/in/gte/order/update/insert…
    },
  });
  return { supabaseGerador: { from: vi.fn(() => q) } };
});
vi.mock('../utils/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('stripe', () => ({
  default: class { customers = { list: vi.fn().mockResolvedValue({ data: [] }) } },
}));
vi.mock('../utils/metaPixel', () => ({ sendMetaEvent: vi.fn() }));
vi.mock('../utils/mailer',    () => ({ sendPasswordResetEmail: vi.fn() }));
vi.mock('../services/agents/whatsapp/whatsappAgentService', () => ({
  sendWelcomeWhatsApp:    vi.fn(),
  handleIncomingWhatsApp: vi.fn(),
  processMessageQueue:    vi.fn(async () => { ordem.log.push('fila'); return { processed: 0 }; }),
}));
// A retomada dos usuários pela Carla (03/11/2026): o tick vira um espião, para o teste provar que o /process-messages o chama e devolve o resultado.
const retomada = vi.hoisted(() => ({ tick: vi.fn() }));
vi.mock('../services/solardoc/retomadaUsuarios', () => ({ runRetomadaUsuariosTick: async (...a: unknown[]) => { ordem.log.push('retomada'); return retomada.tick(...a); } }));
// A ponte do consultor do eletroposto (21/12/2026): o tick vira espião, para o teste provar ONDE o cron o chama e a ordem em relação aos outros robôs.
const ponte = vi.hoisted(() => ({ tick: vi.fn() }));
vi.mock('../services/io/eletropostoPonteConsultor', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runEletropostoPonteTick: async (...a: unknown[]) => { ordem.log.push('ponte'); return ponte.tick(...a); },
}));
vi.mock('../services/agents/whatsapp/whatsappFollowupService', () => ({
  runWhatsappFollowup:    vi.fn().mockResolvedValue({ sent: 0, abandoned: 0 }),
  runInactiveEngagement:  vi.fn().mockResolvedValue({ sent: 0 }),
}));
vi.mock('../services/agents/whatsapp/carlaPlatformFollowupService', () => ({
  runCarlaSemCnpjFollowup:  vi.fn().mockResolvedValue({ enviados: 0, encerrados: 0 }),
  runCarlaInativoFollowup:  vi.fn().mockResolvedValue({ enviados: 0, encerrados: 0 }),
}));
vi.mock('../services/followupService', () => ({
  runFollowupCnpj:            vi.fn().mockResolvedValue({ sent: 0 }),
  blastFollowupDay1:          vi.fn().mockResolvedValue({ sent: 0 }),
  stampFollowupStarted:       vi.fn().mockResolvedValue({ stamped: 0 }),
  // /master também invoca estes — sem o mock, viram undefined() → throw síncrono → 500.
  runCheckoutAbandonRecovery: vi.fn().mockResolvedValue({ sent: 0, skipped: 0 }),
  recoverOrphanCheckouts:     vi.fn().mockResolvedValue({ sent: 0, skipped: 0, scanned: 0 }),
  runUpgradeNudge:            vi.fn().mockResolvedValue({ sent: 0, skipped: 0, eligiveis: 0 }),
  recoverAbandonedCheckouts:  vi.fn(async () => { ordem.log.push('abandono'); return { sent: 0, recovered: 0, skipped: 0 }; }),
  // Importado pelo cron.ts mesmo com a tarefa pausada no /master: sem o mock, o
  // import do módulo já entra incompleto.
  runNoContractsEmailReminder: vi.fn().mockResolvedValue({ sent: 0, skipped: 0 }),
}));

// A drenagem do Instagram vira espiã: o teste prova que a rota nova a chama (e que o process-messages não).
const ig = vi.hoisted(() => ({ drain: vi.fn() }));
vi.mock('../services/instagram/igEngine', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  drainIgQueue: async (...a: unknown[]) => ig.drain(...a),
}));

import app from '../app';

const CRON_SECRET = 'falso-cron-secret-de-teste-0000';

// ─── GET /cron/master ────────────────────────────────────────────────
describe('GET /cron/master', () => {
  it('retorna 200 com token válido', async () => {
    const res = await request(app)
      .get('/cron/master')
      .set('Authorization', `Bearer ${CRON_SECRET}`);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    // /master retorna results como ARRAY de {task, status, ...} — não objeto com 'executed'.
    expect(Array.isArray(res.body.results)).toBe(true);
    // 20s, não os 5s padrão: o /master percorre ~40 tarefas em série e o import do
    // Sentry/OpenTelemetry (instrument.ts) deixou tudo mais lento sob teste. Mede
    // ~6s aqui — o limite de 5s reprovava a rota por relógio, não por defeito.
  }, 20_000);

  it('retorna 401 sem token', async () => {
    const res = await request(app).get('/cron/master');
    expect(res.status).toBe(401);
  });

  it('retorna 401 com token errado', async () => {
    const res = await request(app)
      .get('/cron/master')
      .set('Authorization', 'Bearer token-errado');
    expect(res.status).toBe(401);
  });
});

// ─── GET /cron/process-messages ──────────────────────────────────────
describe('GET /cron/process-messages', () => {
  it('retorna 200 e processed count', async () => {
    const res = await request(app)
      .get('/cron/process-messages')
      .set('Authorization', `Bearer ${CRON_SECRET}`);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('chama a retomada dos usuários e devolve o resultado dela; as duas cadências velhas da Giovanna não rodam mais aqui', async () => {
    retomada.tick.mockReset().mockResolvedValue({ ok: true, ligada: true, motivo: 'sem_texto', enviou: false });
    const res = await request(app)
      .get('/cron/process-messages')
      .set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    expect(retomada.tick).toHaveBeenCalledTimes(1);
    expect(res.body.carla_retomada_usuarios).toEqual({ ok: true, ligada: true, motivo: 'sem_texto', enviou: false });
    expect(res.body).not.toHaveProperty('carla_sem_cnpj');
    expect(res.body).not.toHaveProperty('carla_inativo');
  });

  it('a ponte do eletroposto roda DEPOIS dos outros robôs do /process-messages (a fila e a Carla antes), sozinha, e o resultado vai na resposta', async () => {
    ordem.log.length = 0;
    retomada.tick.mockReset().mockResolvedValue({ ok: true });
    ponte.tick.mockReset().mockResolvedValue({ enviados: 0, checagens: 0, encerrados: 0, motivo: 'desligado' });
    const res = await request(app).get('/cron/process-messages').set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    expect(ponte.tick).toHaveBeenCalledTimes(1);
    expect(res.body.ep_ponte).toEqual({ enviados: 0, checagens: 0, encerrados: 0, motivo: 'desligado' });
    const i = (n: string) => ordem.log.indexOf(n);
    expect(i('fila')).toBeGreaterThanOrEqual(0);                 // o allSettled (a fila da Z-API é uma das tarefas) já tinha rodado
    expect(i('ponte')).toBeGreaterThan(i('fila'));
    expect(i('ponte')).toBeGreaterThan(i('retomada'));
    expect(ordem.log.filter(l => l === 'ponte')).toHaveLength(1);
  });

  it('a ponte que estoura não derruba o /process-messages: o erro vai no campo dela e o resto segue', async () => {
    ponte.tick.mockReset().mockRejectedValue(new Error('banco caiu'));
    const res = await request(app).get('/cron/process-messages').set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    expect(String(res.body.ep_ponte.error)).toContain('banco caiu');
  });

  it('o /master NÃO chama a ponte (o /process-messages, de 3 em 3 minutos, é o único relógio dela)', async () => {
    ponte.tick.mockReset().mockResolvedValue({ enviados: 0, checagens: 0, encerrados: 0 });
    const res = await request(app).get('/cron/master').set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    const nomes = (res.body.results as Array<{ task?: string; name?: string }>).map(r => r.task ?? r.name);
    expect(nomes).not.toContain('eletroposto-ponte');
    expect(ponte.tick).not.toHaveBeenCalled();
  }, 30_000);

  it('GET /cron/eletroposto-ponte: 401 sem o segredo; com ele, ?dry=1 chama o tick em modo dry', async () => {
    ponte.tick.mockReset().mockResolvedValue({ enviados: 0, checagens: 0, encerrados: 0, motivo: 'dry' });
    expect((await request(app).get('/cron/eletroposto-ponte')).status).toBe(401);
    expect(ponte.tick).not.toHaveBeenCalled();
    const res = await request(app).get('/cron/eletroposto-ponte?dry=1').set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, dry: true, motivo: 'dry' });
    expect(ponte.tick).toHaveBeenCalledWith({ dry: true });
  });

  it('tick que estoura não derruba a rota: o erro vai no campo da retomada e o resto segue', async () => {
    retomada.tick.mockReset().mockRejectedValue(new Error('banco caiu'));
    const res = await request(app)
      .get('/cron/process-messages')
      .set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(String(res.body.carla_retomada_usuarios.error)).toContain('banco caiu');
  });
});

// ─── as sete rotas cruas que mandavam WhatsApp saíram (03/11/2026) ────
describe('rotas desligadas: 410 com o segredo, 401 sem ele', () => {
  const ROTAS = [
    '/cron/followup-whatsapp', '/cron/inactive-engagement', '/cron/giovanna-test-followup', '/cron/carla-pergunta-cnpj',
    '/cron/carla-sem-cnpj', '/cron/carla-inativo', '/cron/curso-entrada-19',
  ];

  it.each(ROTAS)('%s responde 410 com o segredo e diz por quê', async (rota) => {
    const res = await request(app).get(rota).set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(410);
    expect(res.body).toMatchObject({ ok: false, error: 'rota_desligada' });
    expect(String(res.body.motivo).length).toBeGreaterThan(10);
  });

  it.each(ROTAS)('%s responde 401 sem o segredo (o segredo vem antes do 410)', async (rota) => {
    expect((await request(app).get(rota)).status).toBe(401);
    expect((await request(app).get(rota).set('Authorization', 'Bearer token-errado')).status).toBe(401);
  });

  it('o /master não executa mais as cadências carla-sem-cnpj e carla-inativo', async () => {
    const res = await request(app).get('/cron/master').set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    const nomes = (res.body.results as Array<{ task?: string; name?: string }>).map(r => r.task ?? r.name);
    expect(nomes).not.toContain('carla-sem-cnpj');
    expect(nomes).not.toContain('carla-inativo');
    expect(nomes).not.toContain('curso-entrada-19');   // a oferta de R$ 19 saiu de venda (20/10) e a Giovanna não manda mais o Pix do curso
    expect(nomes).toContain('pesquisa-satisfacao');
  }, 20_000);

  it('o /master roda o dunning e o lembrete do Pix DEPOIS do allSettled, nessa ordem, e a falha de um não impede o outro', async () => {
    ordem.log.length = 0;
    const res = await request(app).get('/cron/master').set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    const nomes = (res.body.results as Array<{ task: string }>).map(r => r.task);
    expect(nomes.slice(-6)).toEqual(['dunning', 'pix-vip-reminder', 'ativacao-pos-venda', 'recepcao-whatsapp', 'recepcao-email', 'pesquisa-satisfacao']);   // a recepção de usuários novos (WhatsApp e depois e-mail) vem logo depois do pós-venda (09/11/2026)   // a pesquisa (frio) foi para o emSequencia, depois dos robôs de receita (05/11/2026)
    expect(nomes.filter(n => n === 'pesquisa-satisfacao')).toHaveLength(1);   // e só 1 vez na lista (não ficou também no allSettled)
    expect(nomes.filter(n => n === 'dunning')).toHaveLength(1);
    // O dunning começa e termina antes de o lembrete começar, e os dois depois da recuperação de checkout (que fica no allSettled).
    expect(ordem.log.slice(-6)).toEqual(['dunning:ini', 'dunning:fim', 'pix:ini', 'ativacao:ini', 'recepcao-whatsapp:ini', 'recepcao-email:ini']);   // o pós-venda e, logo depois, a recepção (WhatsApp e e-mail)
    // E ela NÃO está no allSettled nem no recoverOrphanCheckouts: só roda depois do lembrete do Pix.
    expect(ordem.log.indexOf('ativacao:ini')).toBeGreaterThan(ordem.log.indexOf('pix:ini'));
    expect(ordem.log.filter(l => l === 'ativacao:ini')).toHaveLength(1);
    expect(ordem.log.indexOf('abandono')).toBeLessThan(ordem.log.indexOf('dunning:ini'));

    // Falha do dunning: o lembrete roda mesmo assim, e o master continua respondendo 200.
    ordem.log.length = 0;
    ordem.dunning = async () => { throw new Error('dunning caiu'); };
    const res2 = await request(app).get('/cron/master').set('Authorization', `Bearer ${CRON_SECRET}`);
    ordem.dunning = null;
    expect(res2.status).toBe(200);
    const r2 = res2.body.results as Array<{ task: string; status: string; error?: string }>;
    expect(r2.find(r => r.task === 'dunning')).toMatchObject({ status: 'rejected' });
    expect(r2.find(r => r.task === 'pix-vip-reminder')).toMatchObject({ status: 'fulfilled' });
    expect(ordem.log).toContain('pix:ini');

    // Falha do lembrete: o dunning já tinha rodado.
    ordem.log.length = 0;
    ordem.pix = async () => { throw new Error('pix caiu'); };
    const res3 = await request(app).get('/cron/master').set('Authorization', `Bearer ${CRON_SECRET}`);
    ordem.pix = null;
    const r3 = res3.body.results as Array<{ task: string; status: string }>;
    expect(r3.find(r => r.task === 'dunning')).toMatchObject({ status: 'fulfilled' });
    expect(r3.find(r => r.task === 'pix-vip-reminder')).toMatchObject({ status: 'rejected' });
  }, 40_000);
});

// ─── GET /cron/ig-drain (Vercel, */5) ────────────────────────────────
describe('GET /cron/ig-drain', () => {
  it('com o segredo: drena a fila uma vez e devolve o resultado', async () => {
    ig.drain.mockReset().mockResolvedValue({ enviados: 3, pulados: 1, incertos: 0 });
    const res = await request(app).get('/cron/ig-drain').set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    expect(ig.drain).toHaveBeenCalledTimes(1);
    expect(res.body).toEqual({ ok: true, enviados: 3, pulados: 1, incertos: 0 });
  });

  it('sem segredo ou com segredo errado: 401 e nada é drenado', async () => {
    ig.drain.mockReset();
    expect((await request(app).get('/cron/ig-drain')).status).toBe(401);
    expect((await request(app).get('/cron/ig-drain').set('Authorization', 'Bearer token-errado')).status).toBe(401);
    expect(ig.drain).not.toHaveBeenCalled();
  });

  it('a drenagem que estoura vira 500 com o detalhe, sem derrubar o app', async () => {
    ig.drain.mockReset().mockRejectedValue(new Error('banco caiu'));
    const res = await request(app).get('/cron/ig-drain').set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(500);
    expect(String(res.body.detail)).toContain('banco caiu');
  });

  it('o /process-messages e o /master não drenam mais o Instagram (uma drenagem só, na rota própria)', async () => {
    ig.drain.mockReset().mockResolvedValue({ enviados: 0, pulados: 0 });
    const pm = await request(app).get('/cron/process-messages').set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(pm.status).toBe(200);
    expect(pm.body).not.toHaveProperty('ig_drain');
    const master = await request(app).get('/cron/master').set('Authorization', `Bearer ${CRON_SECRET}`);
    expect(master.status).toBe(200);
    const nomes = (master.body.results as Array<{ task?: string; name?: string }>).map(r => r.task ?? r.name);
    expect(nomes).not.toContain('ig_drain');
    expect(nomes).not.toContain('ig-drain');
    expect(ig.drain).not.toHaveBeenCalled();
  }, 30_000);
});
