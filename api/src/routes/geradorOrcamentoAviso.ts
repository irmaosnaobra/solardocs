import { Router, Request, Response } from 'express';
import { logger } from '../utils/logger';
import { varrerOrcamentosNovos } from '../services/gerador/orcamentoGrupo';

// ─────────────────────────────────────────────────────────────────────────────
// POST /gerador/orcamento-aviso/kick (11/12/2026): o front chama depois de gravar um orçamento em `propostas`, para o aviso
// do grupo sair na hora em vez de esperar o tick de 2 min (/cron/orcamento-aviso).
//
// No molde de /avisos/kick: sem auth própria, porque só roda a varredura IDEMPOTENTE (claim por código, janela, tetos e espaçamento
// da linha). No pior caso faz o que o cron faria daqui a pouco. NÃO confia em nada do corpo nem da query: nem o código, nem o texto.
//  - cooldown em memória de ~5 s por instância (várias chamadas juntas viram uma);
//  - SEM ?dry: a rota é aberta, então só roda a varredura normal e devolve números. A prévia (dry) fica no serviço e no cron protegido
//    (/cron/orcamento-aviso?seco=1). Nada de código, nome, valor ou texto na resposta (o link do cliente é por código).
// ─────────────────────────────────────────────────────────────────────────────

export const COOLDOWN_KICK_ORCAMENTO_MS = 5_000;
let ultimoKick = 0;

/** Só para teste: zera o cooldown em memória. */
export function zerarCooldownKickOrcamento(): void { ultimoKick = 0; }

export function mountOrcamentoAviso(router: Router): void {
  router.post('/orcamento-aviso/kick', async (_req: Request, res: Response) => {
    try {
      const agora = Date.now();
      if (agora - ultimoKick < COOLDOWN_KICK_ORCAMENTO_MS) { res.json({ ok: true, ignorado: 'cooldown' }); return; }
      ultimoKick = agora;
      const r = await varrerOrcamentosNovos();
      res.json({ ok: true, motivo: r.motivo, candidatos: r.candidatos, enviados: r.enviados, falhas: r.falhas, pendentes: r.pendentes });
    } catch (err: any) {
      logger.error('gerador', 'orcamento-aviso/kick falhou', err);
      res.status(500).json({ error: 'falha' });
    }
  });
}
