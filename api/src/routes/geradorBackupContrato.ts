import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { montarManifesto, type DepsBackup } from '../services/gerador/backupContrato';
import { depsReais } from '../services/gerador/backupContratoDeps';

// ─────────────────────────────────────────────────────────────────────────────
// BACKUP DA PASTA #CONTRATO (02/12/2026). UMA rota, SOMENTE LEITURA, para o script do PC do dono:
//
//   GET /gerador/backup-contrato/manifesto     os clientes solares com código `#NNNN`, os dados e os arquivos (URL assinada de 15 min)
//
// Auth própria, fora do login de consultor: `Authorization: Bearer <BACKUP_CONTRATO_TOKEN>`.
//   - env ausente ou com menos de 32 caracteres: 503 `{ erro: 'desligado' }` (a rota nasce desligada);
//   - token ausente ou errado: 401 `{ erro: 'não autorizado' }`, sempre igual (nenhuma pista do que faltou);
//   - a comparação é por `timingSafeEqual` sobre o SHA-256 dos dois lados (mesmo tamanho sempre).
// Log: uma linha por chamada autenticada (hora, IP, nº de clientes e de arquivos). Nunca vai para log: o token, o header, as URLs assinadas e qualquer dado do cliente. Nenhuma escrita, nenhum DELETE.
// ─────────────────────────────────────────────────────────────────────────────

const MIN_TOKEN = 32;

const sha = (t: string): Buffer => crypto.createHash('sha256').update(t, 'utf8').digest();

/** O token do cabeçalho confere com o esperado? Compara os SHA-256 (32 bytes cada), nunca os textos de tamanhos diferentes. */
export function tokenConfere(cabecalho: unknown, esperado: string): boolean {
  const m = /^Bearer (\S+)$/.exec(typeof cabecalho === 'string' ? cabecalho : '');
  const recebido = sha(m ? m[1] : '');
  const certo = crypto.timingSafeEqual(recebido, sha(esperado));
  return certo && !!m;
}

export function mountBackupContrato(router: Router, deps: DepsBackup = depsReais): void {
  router.get('/backup-contrato/manifesto', async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    const esperado = String(process.env.BACKUP_CONTRATO_TOKEN ?? '');
    if (esperado.length < MIN_TOKEN) { res.status(503).json({ erro: 'desligado' }); return; }
    if (!tokenConfere(req.headers.authorization, esperado)) { res.status(401).json({ erro: 'não autorizado' }); return; }
    try {
      const manifesto = await montarManifesto(deps);
      // Uma linha por chamada autenticada: hora, IP e contagens. Sem nome, CPF, URL nem token.
      const ip = String(req.ip ?? '').replace(/[^0-9a-fA-F:.]/g, '').slice(0, 45) || 'desconhecido';
      const arquivos = manifesto.clientes.reduce((n, c) => n + c.arquivos.length, 0);
      console.log(`[backup-contrato] acesso em=${new Date().toISOString()} ip=${ip} clientes=${manifesto.clientes.length} arquivos=${arquivos}`);
      res.json(manifesto);
    } catch (err) {
      console.error('[backup-contrato] manifesto falhou', (err as { codigo?: unknown } | null)?.codigo ?? 'interno');
      res.status(503).json({ erro: 'indisponível' });
    }
  });
}
