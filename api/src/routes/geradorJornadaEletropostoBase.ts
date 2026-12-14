import { Request, Response, NextFunction } from 'express';
import { diaDeBrasilia } from '../services/agenda/viradaDoDia';
import { ehAdm } from '../services/gerador/solarObras';
import { slotsDoRegistro } from '../services/gerador/docsCliente';
import { ErroDocs, lerDocsComVersao } from '../services/gerador/docsClienteBanco';
import { ErroCadastro } from '../services/gerador/cadastroVendaBanco';
import { ErroJornadaEp, lerEstadoEpComVersao, lerVendaEp } from '../services/gerador/jornadaEletropostoBanco';
import { visaoDaObra } from '../services/gerador/jornadaEletropostoObra';
import { CHAVE_VALIDA, codigoDaChave, vendaVazia, type EstadoEp, type VendaEp } from '../services/gerador/jornadaEletropostoTipos';

// ─────────────────────────────────────────────────────────────────────────────
// JORNADA DO ELETROPOSTO: o que as rotas dividem (resposta de erro, corpo, chave e leitura da obra). Nenhuma mensagem sai daqui (nada de WhatsApp,
// e-mail nem aviso) e nenhum log leva nome, telefone, valor ou texto: só o código.
// ─────────────────────────────────────────────────────────────────────────────

export const MSG_PEDIDO = 'Pedido inválido.';
export const MSG_LER = 'Não consegui ler os dados agora. Tente de novo em instantes.';
export const MSG_GRAVAR = 'Não consegui gravar agora. Tente de novo.';
export const MSG_NAO_ACHEI = 'Jornada não encontrada.';
export const MSG_SO_ADM = 'Só o administrador faz isto.';

export const logErroEp = (que: string, err: unknown): void =>
  console.error(`[jornada-ep] ${que}`, (err as { codigo?: unknown } | null)?.codigo ?? 'interno');

export function semCache(_req: Request, res: Response, next: NextFunction): void {
  res.set('Cache-Control', 'no-store');
  next();
}
export const corpoDe = (req: Request): Record<string, unknown> | null => {
  const b = req.body === undefined || req.body === null ? {} : req.body;
  return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
};
export const quemEp = (req: Request): { nome: string; adm: boolean } => {
  const nome = String((req as { consultor?: { nome?: string } }).consultor?.nome || '').trim().toLowerCase();
  return { nome, adm: ehAdm(nome) };
};
export const hojeEp = (): string => diaDeBrasilia(Date.now());

/** Conflito de gravação é 409 com `tentarDeNovo`; falha de banco ou de segredo, 503; o resto, 500. */
export function falhouEp(res: Response, que: string, err: unknown, leitura = false): void {
  logErroEp(que, err);
  const ocupado = (err instanceof ErroJornadaEp || err instanceof ErroCadastro) && err.codigo === 'ocupado';
  if (ocupado) { res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: 'Outra pessoa estava gravando agora. Tente de novo.' }); return; }
  const banco = err instanceof ErroJornadaEp || err instanceof ErroCadastro || err instanceof ErroDocs;
  res.status(banco ? 503 : 500).json({ ok: false, error: leitura ? MSG_LER : MSG_GRAVAR });
}

/** A chave da rota (id do card ou `E-<ficha>`); responde 400 e devolve null se for torta. */
export function chaveDaRota(req: Request, res: Response): string | null {
  const c = String(req.params.chave ?? '').trim();
  if (!CHAVE_VALIDA.test(c) || Number(codigoDaChave(c)) <= 0) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return null; }
  return c;
}

/** Os slots com arquivo no dossiê (linha eletroposto) desta obra. O código do dossiê é o número da chave (id do card ou da ficha). */
export async function slotsDaObra(chave: string): Promise<Set<string>> {
  const { reg } = await lerDocsComVersao('eletroposto', String(Number(codigoDaChave(chave))));
  return slotsDoRegistro(reg);
}

/** O estado, ou null (e já respondeu 404) quando a jornada não existe. */
export async function estadoOu404(chave: string, res: Response): Promise<EstadoEp | null> {
  const { estado, invalido } = await lerEstadoEpComVersao(chave);
  if (invalido) { res.status(409).json({ ok: false, recusa: 'estado_invalido', error: 'O registro desta jornada não confere. Avise o administrador.' }); return null; }
  if (!estado) { res.status(404).json({ ok: false, error: MSG_NAO_ACHEI }); return null; }
  return estado;
}

/** A visão completa da obra (estado + venda + dossiê). */
export async function visaoCompleta(estado: EstadoEp, adm: boolean, vendaPronta?: VendaEp): Promise<Record<string, unknown>> {
  const [venda, slots] = await Promise.all([vendaPronta ? Promise.resolve(vendaPronta) : lerVendaEp(estado.chave), slotsDaObra(estado.chave)]);
  return visaoDaObra({ estado, venda: venda ?? vendaVazia(), slots, hoje: hojeEp(), adm });
}
