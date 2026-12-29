// ─────────────────────────────────────────────────────────────────────────────
// Rotas do pacote de ferramentas. Tudo atrás de PACOTE_FERRAMENTAS_LIGADO: desligada, o estado responde
// `ligado: false` e o resto responde 404. `error` é um código; o texto é da tela.
//   GET  /produtos/pacote           o estado (nunca 500)
//   POST /produtos/pacote/visto     { grau: 'up', origem }
//   POST /produtos/pacote/recusar   { grau, origem }
//   POST /produtos/pacote/pix       { grau, cpf } ou { grau, usarCpfSalvo: true }
// ─────────────────────────────────────────────────────────────────────────────

import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { ApiError } from '../utils/apiError';
import { ORIGENS, type Origem } from '../services/produtos/pacoteEscada';
import { PacoteError, estadoDoPacote, recusarOferta, verOferta } from '../services/produtos/pacoteFluxo';
import { criarCobrancaPacote } from '../services/produtos/pacotePix';
import { ehGrau, type Grau } from '../services/produtos/pacoteRegras';
import { JaTemProdutoError, PagoAguardandoLiberacaoError } from '../services/produtos/produtoPix';

function responderErro(res: Response, err: unknown, contexto: string): void {
  if (err instanceof ApiError) {
    res.status(err.statusCode).json({
      error: err.message,
      ...(err instanceof PacoteError && err.motivo ? { motivo: err.motivo } : {}),
      ...(err instanceof JaTemProdutoError ? { jaTem: true } : {}),
      ...(err instanceof PagoAguardandoLiberacaoError ? { pagoAguardando: true } : {}),
    });
    return;
  }
  logger.error('pacote', `${contexto}: ${(err as Error)?.message ?? 'erro'}`, err);
  res.status(503).json({ error: 'indisponivel' });
}

const corpo = (req: Request): Record<string, unknown> => (req.body ?? {}) as Record<string, unknown>;

function lerGrau(v: unknown): Grau {
  if (!ehGrau(v)) throw new PacoteError(400, 'grau_invalido');
  return v;
}

const lerOrigem = (v: unknown): Origem | null => ORIGENS.find((o) => o === v) ?? null;

export async function estadoPacoteHandler(req: Request, res: Response): Promise<void> {
  res.json(await estadoDoPacote(req.userId));
}

export async function vistoPacoteHandler(req: Request, res: Response): Promise<void> {
  try {
    const b = corpo(req);
    if (b.grau !== 'up') throw new PacoteError(400, 'grau_invalido');
    res.json(await verOferta(req.userId, lerOrigem(b.origem)));
  } catch (err) {
    responderErro(res, err, 'visto');
  }
}

export async function recusarPacoteHandler(req: Request, res: Response): Promise<void> {
  try {
    const b = corpo(req);
    res.json(await recusarOferta(req.userId, lerGrau(b.grau), lerOrigem(b.origem)));
  } catch (err) {
    responderErro(res, err, 'recusar');
  }
}

/** Qualquer valor no corpo é ignorado: o preço é o da escada congelada. */
export async function pixPacoteHandler(req: Request, res: Response): Promise<void> {
  try {
    const b = corpo(req);
    res.json(await criarCobrancaPacote({ userId: req.userId, grau: lerGrau(b.grau), cpf: b.cpf, usarCpfSalvo: b.usarCpfSalvo }));
  } catch (err) {
    responderErro(res, err, 'pix');
  }
}
