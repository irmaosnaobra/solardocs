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
// Filtro opcional `?codigos=0066,0067` (até 50): só esses clientes (poupa chamadas ao Trello). Cada cliente traz `linha_planilha` (letra da planilha -> texto) e `trello` (estágio).
// Log: uma linha por chamada autenticada (hora, IP, nº de clientes, de arquivos e de clientes com erro no Trello). Nunca vai para log: o token, o header, as URLs assinadas e qualquer dado do cliente. Nenhuma escrita, nenhum DELETE.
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

export const MAX_CODIGOS_NO_FILTRO = 50;

/**
 * `?codigos=0066,0067`: códigos de 4 dígitos (com ou sem `#`), separados por vírgula, até 50. Item inválido é ignorado; passou de 50,
 * o excedente é ignorado. Sem o parâmetro (ou vazio) devolve null = todos os clientes. Valor que não é texto (objeto ou lista) conta como nenhum código válido. COM o parâmetro e nenhum item válido devolve um
 * conjunto vazio: quem pediu clientes específicos não recebe a base inteira (e o Trello não é consultado à toa).
 */
export function codigosDoFiltro(query: unknown): Set<string> | null {
  if (query === undefined) return null;
  // `?codigos[x]=0066` ou `?codigos=a&codigos=b` chegam como objeto ou lista: valor que não é texto não tem código válido (lista vazia).
  if (typeof query !== 'string') return new Set();
  const bruto = query.trim();
  if (!bruto) return null;
  const validos = new Set<string>();
  for (const item of bruto.split(',')) {
    const m = /^#?(\d{4})$/.exec(item.trim());
    if (m && validos.size < MAX_CODIGOS_NO_FILTRO) validos.add(m[1]);
  }
  return validos;
}

/**
 * O valor bruto do filtro na query. O Express 5 não monta objeto a partir de `codigos[x]=0066` (a chave fica literal `codigos[x]`): isso
 * também conta como filtro pedido e sem código válido, para nunca devolver a base inteira a quem tentou filtrar.
 */
export function valorDoFiltro(query: Record<string, unknown>): unknown {
  if (query.codigos !== undefined) return query.codigos;
  return Object.keys(query).some((k) => k.startsWith('codigos[')) ? {} : undefined;
}

export function mountBackupContrato(router: Router, deps: DepsBackup = depsReais): void {
  router.get('/backup-contrato/manifesto', async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    const esperado = String(process.env.BACKUP_CONTRATO_TOKEN ?? '');
    if (esperado.length < MIN_TOKEN) { res.status(503).json({ erro: 'desligado' }); return; }
    if (!tokenConfere(req.headers.authorization, esperado)) { res.status(401).json({ erro: 'não autorizado' }); return; }
    try {
      const codigos = codigosDoFiltro(valorDoFiltro(req.query));
      const manifesto = await montarManifesto(deps, new Date(), codigos ? { codigos } : {});
      // Uma linha por chamada autenticada: hora, IP e contagens. Sem nome, CPF, URL nem token.
      const ip = String(req.ip ?? '').replace(/[^0-9a-fA-F:.]/g, '').slice(0, 45) || 'desconhecido';
      const arquivos = manifesto.clientes.reduce((n, c) => n + c.arquivos.length, 0);
      const trelloErro = manifesto.clientes.filter((c) => c.trello?.trello_erro === true).length;
      console.log(`[backup-contrato] acesso em=${new Date().toISOString()} ip=${ip} clientes=${manifesto.clientes.length} arquivos=${arquivos} trello_erro=${trelloErro}`);
      res.json(manifesto);
    } catch (err) {
      console.error('[backup-contrato] manifesto falhou', (err as { codigo?: unknown } | null)?.codigo ?? 'interno');
      res.status(503).json({ erro: 'indisponível' });
    }
  });
}
