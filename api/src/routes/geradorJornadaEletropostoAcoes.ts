import { Router, Request, Response, RequestHandler } from 'express';
import { soAdmLogado } from './geradorAdm';
import { diaDeBrasilia } from '../services/agenda/viradaDoDia';
import { MOTIVOS_ESPERA } from '../services/gerador/jornadaSolar';
import { ehRecusaEp, lerVendaEp, mudarEstadoEp, type RecusaEp } from '../services/gerador/jornadaEletropostoBanco';
import { etapaAtual, faltamDoPortao, itensDaEtapa } from '../services/gerador/jornadaEletroposto';
import { MAX_HISTORICO, vendaVazia, type AcaoHistoricoEp, type EstadoEp, type MotivoEspera } from '../services/gerador/jornadaEletropostoTipos';
import {
  MSG_PEDIDO, chaveDaRota, corpoDe, falhouEp, hojeEp, quemEp, semCache, slotsDaObra, visaoCompleta,
} from './geradorJornadaEletropostoBase';

// ─────────────────────────────────────────────────────────────────────────────
// JORNADA DO ELETROPOSTO: concluir etapa, espera, cancelar e descancelar. Concluir é de qualquer pessoa logada, com o portão completo; o histórico
// grava quem fez e quando. Cancelar e descancelar, só o ADM. Nada daqui fala com o Caixa (`fin:*`) nem envia mensagem.
// ─────────────────────────────────────────────────────────────────────────────

export const dataReal = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= '2020-01-01';
};
const historico = (e: EstadoEp, nome: string, acao: AcaoHistoricoEp, etapa: number | null, agora: string): EstadoEp['historico'] =>
  [...e.historico, { em: agora, por: nome, acao, etapa }].slice(-MAX_HISTORICO);

const responderRecusa = (res: Response, r: RecusaEp): void => {
  const msg = r.recusa === 'nao_existe' ? 'Jornada não encontrada.' : r.recusa === 'cancelada' ? 'A jornada está cancelada.' : undefined;
  res.status(r.http).json({ ok: false, recusa: r.recusa, ...(msg ? { error: msg } : {}), ...(r.extra ?? {}) });
};

// ── Concluir a etapa da vez ──────────────────────────────────────────────────────────────────────────────────────

async function rotaEtapa(req: Request, res: Response): Promise<void> {
  const chave = chaveDaRota(req, res);
  if (!chave) return;
  const { nome, adm } = quemEp(req);
  const b = corpoDe(req);
  if (!b) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  const hoje = hojeEp();
  const n = b.n === undefined ? null : b.n;
  const diaZero = b.dia_zero === undefined || b.dia_zero === null ? null : b.dia_zero;
  const termo = b.termo_entrega_em === undefined || b.termo_entrega_em === null ? null : b.termo_entrega_em;
  if ((n !== null && (typeof n !== 'number' || !Number.isInteger(n))) || (diaZero !== null && (!dataReal(diaZero) || diaZero > hoje))
    || (termo !== null && (!dataReal(termo) || termo > hoje))) {
    res.status(400).json({ ok: false, error: 'Confira a etapa e as datas (use AAAA-MM-DD, até hoje).' }); return;
  }
  try {
    const [venda, slots] = await Promise.all([lerVendaEp(chave).then((v) => v ?? vendaVazia()), slotsDaObra(chave)]);
    const r = await mudarEstadoEp(chave, null, (e) => {
      if (e.cancelada) return { recusa: 'cancelada', http: 409 };
      const atual = etapaAtual(e);
      if (atual === null) return { recusa: 'ja_concluida', http: 409 };
      if (n !== null && n !== atual) return { recusa: 'nao_e_a_atual', http: 409, extra: { etapa_atual: atual } };
      if ((diaZero !== null && atual !== 2) || (termo !== null && atual !== 7)) return { recusa: 'data_fora_da_etapa', http: 400, extra: { error: 'Esta data não é desta etapa.' } };
      const vendaDia = diaDeBrasilia(e.vendido_em);
      if (diaZero !== null && (diaZero as string) < vendaDia) return { recusa: 'dia_zero_antes_da_venda', http: 400, extra: { error: `O dia zero não pode ser antes da venda (${vendaDia}).` } };
      const agora = new Date().toISOString();
      const cand: EstadoEp = {
        ...e, dia_zero: (diaZero as string | null) ?? e.dia_zero,
        termo_entrega_em: (termo as string | null) ?? e.termo_entrega_em ?? (atual === 7 && e.checklist.so_falta_cemig ? hoje : null),
      };
      const faltam = faltamDoPortao(itensDaEtapa(atual, { venda, estado: cand, slots }));
      if (faltam.length) {
        return { recusa: 'portao_incompleto', http: 409, extra: { etapa: atual, faltam: faltam.map((i) => ({ id: i.id, tipo: i.tipo, texto: i.texto, ...(i.slot ? { slot: i.slot } : {}) })) } };
      }
      return { ...cand, etapas: { ...cand.etapas, [String(atual)]: { concluida_em: agora, por: nome } }, historico: historico(cand, nome, 'concluir', atual, agora) };
    });
    if (ehRecusaEp(r)) { responderRecusa(res, r); return; }
    res.json({ ok: true, obra: await visaoCompleta(r.estado, adm, venda) });
  } catch (err) {
    falhouEp(res, 'etapa', err);
  }
}

// ── Espera ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** `{ motivo }` põe a etapa em espera (cliente, cemig, fornecedor ou banco): ela não atrasa. `{ motivo: null }` ou `{ retomar: true }` volta a contar. */
async function rotaEspera(req: Request, res: Response): Promise<void> {
  const chave = chaveDaRota(req, res);
  if (!chave) return;
  const { nome, adm } = quemEp(req);
  const b = corpoDe(req);
  const retomar = !!b && (b.retomar === true || b.motivo === null);
  const motivo = b && typeof b.motivo === 'string' && MOTIVOS_ESPERA.includes(b.motivo as MotivoEspera) ? b.motivo as MotivoEspera : null;
  if (!b || (!retomar && !motivo)) { res.status(400).json({ ok: false, error: 'Diga o motivo: cliente, cemig, fornecedor ou banco.' }); return; }
  try {
    const r = await mudarEstadoEp(chave, null, (e) => {
      if (e.cancelada) return { recusa: 'cancelada', http: 409 };
      const agora = new Date().toISOString();
      if (retomar) return e.espera ? { ...e, espera: null, historico: historico(e, nome, 'retomar', etapaAtual(e), agora) } : null;
      if (etapaAtual(e) === null) return { recusa: 'sem_etapa', http: 409 };
      return { ...e, espera: { motivo: motivo as MotivoEspera, desde: e.espera?.motivo === motivo ? e.espera.desde : agora, por: nome }, historico: historico(e, nome, 'espera', etapaAtual(e), agora) };
    });
    if (ehRecusaEp(r)) { responderRecusa(res, r); return; }
    res.json({ ok: true, obra: await visaoCompleta(r.estado, adm) });
  } catch (err) {
    falhouEp(res, 'espera', err);
  }
}

// ── Cancelar e descancelar (só ADM) ──────────────────────────────────────────────────────────────────────────────

const rotaCancelar = (desfazer: boolean): RequestHandler => async (req, res) => {
  const chave = chaveDaRota(req, res);
  if (!chave) return;
  const { nome, adm } = quemEp(req);
  const b = corpoDe(req);
  const motivo = b && typeof b.motivo === 'string' ? b.motivo.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  if (!b || motivo.length < 3 || motivo.length > 300) { res.status(400).json({ ok: false, error: 'Diga o motivo, com pelo menos 3 letras.' }); return; }
  try {
    const r = await mudarEstadoEp(chave, null, (e) => {
      const agora = new Date().toISOString();
      if (desfazer) return e.cancelada ? { ...e, cancelada: null, historico: historico(e, nome, 'descancelar', null, agora) } : { recusa: 'nao_esta_cancelada', http: 409 };
      return e.cancelada ? { recusa: 'ja_cancelada', http: 409 } : { ...e, cancelada: { em: agora, por: nome, motivo }, historico: historico(e, nome, 'cancelar', null, agora) };
    });
    if (ehRecusaEp(r)) { responderRecusa(res, r); return; }
    res.json({ ok: true, obra: await visaoCompleta(r.estado, adm) });
  } catch (err) {
    falhouEp(res, desfazer ? 'descancelar' : 'cancelar', err);
  }
};

export function mountJornadaEletropostoAcoes(router: Router, base: RequestHandler[]): void {
  router.post('/jornada-ep/obra/:chave/etapa', ...base, rotaEtapa);
  router.post('/jornada-ep/obra/:chave/espera', ...base, rotaEspera);
  // `soAdmLogado` = login de consultor + ADM.
  router.post('/jornada-ep/obra/:chave/cancelar', semCache, ...soAdmLogado, rotaCancelar(false));
  router.post('/jornada-ep/obra/:chave/descancelar', semCache, ...soAdmLogado, rotaCancelar(true));
}
