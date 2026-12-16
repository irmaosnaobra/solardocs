import { Router, Request, Response, RequestHandler } from 'express';
import { soAdmLogado } from './geradorAdm';
import { diaDeBrasilia } from '../services/agenda/viradaDoDia';
import { MOTIVOS_ESPERA } from '../services/gerador/jornadaSolar';
import { ehRecusaEp, lerVendaEp, mudarEstadoEp, mudarVendaEp, type RecusaEp } from '../services/gerador/jornadaEletropostoBanco';
import { desfazerRecebimento, receberParcela, type ResultadoRecebimento } from '../services/gerador/jornadaEletropostoRecebimento';
import { ETAPA_SO_ADM, etapaAtual, faltamDoPortao, itensDaEtapa } from '../services/gerador/jornadaEletroposto';
import { MAX_HISTORICO, vendaVazia, type AcaoHistoricoEp, type EstadoEp, type MotivoEspera } from '../services/gerador/jornadaEletropostoTipos';
import {
  MSG_PEDIDO, MSG_SO_ADM, chaveDaRota, corpoDe, estadoOu404, falhouEp, hojeEp, logErroEp, quemEp, semCache, slotsDaObra, visaoCompleta,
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
      // A etapa de ativação depende do recebimento ("conta zerada"): só o ADM a conclui; quem não é ADM nunca vê o estado dela.
      if (!adm && atual === ETAPA_SO_ADM) return { recusa: 'so_adm', http: 403, extra: { error: MSG_SO_ADM } };
      if ((diaZero !== null && atual !== 2) || (termo !== null && atual !== 6)) return { recusa: 'data_fora_da_etapa', http: 400, extra: { error: 'Esta data não é desta etapa.' } };
      const vendaDia = diaDeBrasilia(e.vendido_em);
      if (diaZero !== null && (diaZero as string) < vendaDia) return { recusa: 'dia_zero_antes_da_venda', http: 400, extra: { error: `O dia zero não pode ser antes da venda (${vendaDia}).` } };
      const agora = new Date().toISOString();
      const cand: EstadoEp = {
        ...e, dia_zero: (diaZero as string | null) ?? e.dia_zero,
        termo_entrega_em: (termo as string | null) ?? e.termo_entrega_em ?? (atual === 6 && e.checklist.so_falta_cemig ? hoje : null),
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

// ── Recebimento da parcela (só ADM) ──────────────────────────────────────────────────────────────────────────────

const MSG_RECEBIMENTO: Record<string, string> = {
  parcela_nao_existe: 'Essa parcela não existe.', ja_recebida: 'Essa parcela já está recebida.', nao_recebida: 'Essa parcela não está recebida.',
  valor_invalido: 'Informe o valor recebido, maior que zero.',
};

/** `POST .../parcela/:i/receber` `{ data?: AAAA-MM-DD (padrão hoje), valor_centavos?: inteiro (padrão o valor da parcela) }` e `.../desfazer`. O valor mora na venda; o estado assinado só ganha a linha do histórico. */
const rotaRecebimento = (desfazer: boolean): RequestHandler => async (req, res) => {
  const chave = chaveDaRota(req, res);
  if (!chave) return;
  const { nome, adm } = quemEp(req);
  const b = corpoDe(req);
  const raw = String(req.params.i ?? '');
  const i = /^\d$/.test(raw) ? Number(raw) : -1;
  const hoje = hojeEp();
  const data = !b || b.data === undefined || b.data === null ? hoje : b.data;
  const valor = !b || b.valor_centavos === undefined || b.valor_centavos === null ? null : b.valor_centavos;
  if (!b || i < 0 || (!desfazer && (!dataReal(data) || data > hoje || (valor !== null && typeof valor !== 'number')))) {
    res.status(400).json({ ok: false, error: !b || i < 0 ? MSG_PEDIDO : 'Confira a data (AAAA-MM-DD, até hoje) e o valor.' }); return;
  }
  try {
    const estado = await estadoOu404(chave, res);
    if (!estado) return;
    if (estado.cancelada && !desfazer) { res.status(409).json({ ok: false, recusa: 'cancelada', error: 'A jornada está cancelada.' }); return; }
    let falhou: Extract<ResultadoRecebimento, { ok: false }> | null = null;
    const r = await mudarVendaEp<null>(chave, nome, (atual) => {
      const venda = atual ?? vendaVazia();
      const x = desfazer ? desfazerRecebimento(venda, i) : receberParcela(venda, i, data as string, valor as number | null);
      if (!x.ok) { falhou = x; return null; }
      return { venda: x.venda, extra: null };
    });
    if (!r) {
      const recusa = (falhou as Extract<ResultadoRecebimento, { ok: false }> | null)?.recusa ?? 'valor_invalido';
      res.status(recusa === 'parcela_nao_existe' ? 404 : recusa === 'valor_invalido' ? 400 : 409).json({ ok: false, recusa, error: MSG_RECEBIMENTO[recusa] }); return;
    }
    // A venda já está gravada: se o histórico falhar, a tela segue com o estado antigo (o recebimento não se perde).
    let atualizado = estado;
    try {
      const h = await mudarEstadoEp(chave, null, (e) => ({ ...e, historico: historico(e, nome, desfazer ? 'desfez_recebimento' : 'recebeu', null, new Date().toISOString()) }));
      if (!ehRecusaEp(h)) atualizado = h.estado;
    } catch (err) { logErroEp('historico do recebimento', err); }
    res.json({ ok: true, obra: await visaoCompleta(atualizado, adm, r.venda) });
  } catch (err) {
    falhouEp(res, desfazer ? 'desfazer recebimento' : 'receber', err);
  }
};

export function mountJornadaEletropostoAcoes(router: Router, base: RequestHandler[]): void {
  router.post('/jornada-ep/obra/:chave/etapa', ...base, rotaEtapa);
  router.post('/jornada-ep/obra/:chave/espera', ...base, rotaEspera);
  // `soAdmLogado` = login de consultor + ADM.
  router.post('/jornada-ep/obra/:chave/cancelar', semCache, ...soAdmLogado, rotaCancelar(false));
  router.post('/jornada-ep/obra/:chave/descancelar', semCache, ...soAdmLogado, rotaCancelar(true));
  router.post('/jornada-ep/obra/:chave/parcela/:i/receber', semCache, ...soAdmLogado, rotaRecebimento(false));
  router.post('/jornada-ep/obra/:chave/parcela/:i/desfazer', semCache, ...soAdmLogado, rotaRecebimento(true));
}
