import { Router, Request, Response, RequestHandler } from 'express';
import { soAdmLogado } from './geradorAdm';
import { lerCardsPorIds } from '../services/gerador/vendaSolarHub';
import { ehOrigemEletroposto } from '../services/agenda/origemEtiqueta';
import { diaDeBrasilia } from '../services/agenda/viradaDoDia';
import { ehRecusaEp, mudarEstadoEp, mudarVendaEp } from '../services/gerador/jornadaEletropostoBanco';
import { marcasDoCatalogo } from '../services/gerador/jornadaEletroposto';
import { aplicarNaVenda } from '../services/gerador/jornadaEletropostoVenda';
import { MAX_HISTORICO, TOTAL_ETAPAS, estadoNovo, type EstadoEp } from '../services/gerador/jornadaEletropostoTipos';
import { ErroNumero, reservarNumero } from '../services/gerador/contratoNumero';
import { dataReal } from './geradorJornadaEletropostoAcoes';
import {
  MSG_GRAVAR, MSG_PEDIDO, corpoDe, falhouEp, hojeEp, logErroEp, quemEp, semCache,
} from './geradorJornadaEletropostoBase';

// ─────────────────────────────────────────────────────────────────────────────
// JORNADA DO ELETROPOSTO: a CARGA de uma venda antiga (só ADM) e o NÚMERO do contrato (qualquer pessoa logada).
// A carga não passa pelo portão: grava as etapas concluídas como `por: 'carga'`, com a data que os documentos comprovam (só por CARD; as datas não andam para trás e não passam da venda nem de hoje). Não anexa arquivo (os anexos
// vão pelo dossiê) e não toca no Caixa. O número é uma sequência por tipo e ano no servidor (`contratoNumero.ts`).
// ─────────────────────────────────────────────────────────────────────────────

const RE_NUMERO = /^[A-Z]{2,4}-[A-Z]-\d{3,}\/\d{4}$/;
/** `AAAA-MM-DD` (meio-dia de Brasília) ou ISO completo; outra coisa, null. */
function instante(v: unknown): string | null {
  if (dataReal(v)) return `${v}T15:00:00.000Z`;
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
}
const erro400 = (res: Response, texto: string): void => { res.status(400).json({ ok: false, error: texto }); };

interface PedidoCarga { chave: string; etapas: Array<{ n: number; em: string }>; marcas: Array<{ id: string; texto: string; em: string | null }>; vendidoEm: string | null }

/** Valida o corpo da carga. Devolve o pedido ou a mensagem do erro. */
function lerPedido(b: Record<string, unknown>, hoje: string): PedidoCarga | string {
  const card = b.card;
  if (typeof card !== 'number' || !Number.isInteger(card) || card <= 0 || card >= 1e12) return 'Informe o card.';
  const vendidoEm = b.vendido_em === undefined || b.vendido_em === null ? null : instante(b.vendido_em);
  if (b.vendido_em !== undefined && b.vendido_em !== null && !vendidoEm) return 'Confira o vendido_em (AAAA-MM-DD).';
  const diaVenda = vendidoEm ? diaDeBrasilia(vendidoEm) : null;
  if (diaVenda && diaVenda > hoje) return 'O vendido_em não pode ser depois de hoje.';
  const etapas: PedidoCarga['etapas'] = [];
  for (const x of Array.isArray(b.etapas) ? b.etapas : []) {
    const o = x && typeof x === 'object' ? x as Record<string, unknown> : null;
    const em = o ? instante(o.em) : null;
    if (!o || !em || typeof o.n !== 'number' || !Number.isInteger(o.n) || o.n < 1 || o.n > TOTAL_ETAPAS) return `Confira as etapas concluídas (n de 1 a ${TOTAL_ETAPAS} e a data).`;
    etapas.push({ n: o.n, em });
  }
  etapas.sort((p, q) => p.n - q.n);
  if (etapas.some((e, i) => e.n !== i + 1)) return 'As etapas concluídas precisam ser seguidas, a partir da 1.';
  if (etapas.length && !diaVenda) return 'Informe o vendido_em (a data da venda) junto das etapas concluídas.';
  // As datas não andam para trás (a etapa 3 não pode ter data anterior à da 2) e nenhuma é anterior à venda.
  for (let i = 0; i < etapas.length; i++) {
    const dia = diaDeBrasilia(etapas[i].em);
    if (diaVenda && dia < diaVenda) return `A etapa ${etapas[i].n} está com data anterior à venda (${diaVenda}).`;
    if (i > 0 && dia < diaDeBrasilia(etapas[i - 1].em)) return `A etapa ${etapas[i].n} está com data anterior à da etapa ${etapas[i - 1].n}.`;
  }
  const catalogo = marcasDoCatalogo();
  const marcas: PedidoCarga['marcas'] = [];
  for (const x of Array.isArray(b.checklist) ? b.checklist : []) {
    const o = typeof x === 'string' ? { id: x } as Record<string, unknown> : x && typeof x === 'object' ? x as Record<string, unknown> : null;
    const em = o && o.em !== undefined ? instante(o.em) : null;
    const texto = o && typeof o.texto === 'string' ? o.texto.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200) : '';
    if (!o || typeof o.id !== 'string' || !catalogo.has(o.id) || (o.em !== undefined && !em)) return 'Confira os itens do checklist.';
    marcas.push({ id: o.id, texto, em });
  }
  return { chave: String(card), etapas, marcas, vendidoEm };
}

async function rotaCarga(req: Request, res: Response): Promise<void> {
  const { nome } = quemEp(req);
  const b = corpoDe(req);
  // A jornada `E-<n>` leria e gravaria o dossiê do CARD <n>, não o da ficha: carga por ficha fica desligada até haver dossiê próprio da ficha.
  if (b && b.ficha !== undefined && b.ficha !== null) { res.status(400).json({ ok: false, erro: 'carga por ficha desligada: use o card' }); return; }
  const p = b ? lerPedido(b, hojeEp()) : MSG_PEDIDO;
  if (!b || typeof p === 'string') { erro400(res, typeof p === 'string' ? p : MSG_PEDIDO); return; }
  const diaZero = b.dia_zero === undefined || b.dia_zero === null ? null : b.dia_zero;
  const termo = b.termo_entrega_em === undefined || b.termo_entrega_em === null ? null : b.termo_entrega_em;
  const numero = b.numero_contrato === undefined || b.numero_contrato === null ? null : b.numero_contrato;
  const diaVenda = p.vendidoEm ? diaDeBrasilia(p.vendidoEm) : null;
  if (diaZero !== null && dataReal(diaZero) && (diaZero > hojeEp() || (diaVenda !== null && diaZero < diaVenda))) { erro400(res, `O dia zero não pode ser antes da venda${diaVenda ? ` (${diaVenda})` : ''} nem depois de hoje.`); return; }
  if ((diaZero !== null && !dataReal(diaZero)) || (termo !== null && !dataReal(termo)) || (numero !== null && !(typeof numero === 'string' && RE_NUMERO.test(numero)))
    ) { erro400(res, 'Confira as datas (AAAA-MM-DD) e o número do contrato.'); return; }
  // A carga é do ADM: aceita o valor das notas e os recebimentos (opcionais, nada vem preenchido por padrão); recebimento no futuro não existe.
  const venda = aplicarNaVenda(null, b.venda === undefined ? {} : b.venda, true);
  if (!venda.ok) { erro400(res, venda.erro); return; }
  if (venda.venda.parcelas.some((x) => x.recebida_em && x.recebida_em > hojeEp())) { erro400(res, 'A data do recebimento não pode ser depois de hoje.'); return; }
  try {
    if (!p.chave.startsWith('E-')) {
      const card = (await lerCardsPorIds([Number(p.chave)])).get(Number(p.chave));
      if (!card) { res.status(404).json({ ok: false, error: 'Card não encontrado.' }); return; }
      if (!ehOrigemEletroposto(card.created_by)) { res.status(409).json({ ok: false, precisa: 'eletroposto', error: 'Só card de eletroposto abre esta jornada.' }); return; }
    }
    const agora = new Date().toISOString();
    let criou = false;   // `base()` só roda quando a linha não existe; a corrida (outra pessoa criou no meio) cai na recusa
    const base = (): EstadoEp => {
      criou = true;
      const e = estadoNovo(p.chave, 'carga', nome, agora, p.vendidoEm ?? agora);
      const etapas: EstadoEp['etapas'] = {};
      for (const x of p.etapas) etapas[String(x.n)] = { concluida_em: x.em, por: 'carga' };
      const checklist: EstadoEp['checklist'] = {};
      for (const m of p.marcas) checklist[m.id] = { feito_em: m.em ?? agora, por: 'carga', ...(m.texto ? { texto: m.texto } : {}) };
      return { ...e, etapas, checklist, dia_zero: diaZero as string | null, termo_entrega_em: termo as string | null, numero_contrato: numero as string | null, historico: e.historico.slice(-MAX_HISTORICO) };
    };
    // Só cria: jornada que já existe não é sobrescrita (a recusa sai de dentro da leitura com versão).
    const r = await mudarEstadoEp(p.chave, base, (e) => { if (!criou) return { recusa: 'ja_existe', http: 409 }; criou = false; return e; });
    if (ehRecusaEp(r)) {
      if (r.recusa === 'estado_invalido') { res.status(409).json({ ok: false, recusa: 'estado_invalido', ...(r.extra ?? {}) }); return; }
      if (r.recusa === 'ja_existe') { res.status(409).json({ ok: false, recusa: 'ja_existe', error: 'Esta venda já tem jornada.' }); return; }
      res.status(r.http).json({ ok: false, recusa: r.recusa }); return;
    }
    try {
      await mudarVendaEp<null>(p.chave, nome, () => ({ venda: venda.venda, extra: null }));
    } catch (err) {
      logErroEp('venda da carga', err);
      res.status(500).json({ ok: false, estado_aberto: true, chave: p.chave, error: 'A jornada abriu, mas a venda não gravou. Grave a venda pelo PUT da obra.' }); return;
    }
    res.json({ ok: true, chave: p.chave, origem: 'carga', etapas_concluidas: p.etapas.length });
  } catch (err) {
    falhouEp(res, 'carga', err);
  }
}

// ── O número do contrato ────────────────────────────────────────────────────────────────────────────────────────

/** `{ prefixo: 'CF', inicial: 'T', ano: 2026, chave? }` -> `{ numero: 'CF-T-005/2026' }`. Com `chave` de jornada que já tem número do mesmo tipo e ano, devolve o mesmo (não queima número). */
async function rotaNumero(req: Request, res: Response): Promise<void> {
  const { nome } = quemEp(req);
  const b = corpoDe(req);
  const prefixo = b && typeof b.prefixo === 'string' ? b.prefixo.trim().toUpperCase() : '';
  const inicial = b && typeof b.inicial === 'string' ? b.inicial.trim().toUpperCase() : '';
  const ano = b && typeof b.ano === 'number' ? b.ano : b && typeof b.ano === 'string' && /^\d{4}$/.test(b.ano) ? Number(b.ano) : b && b.ano === undefined ? Number(diaDeBrasilia(Date.now()).slice(0, 4)) : NaN;
  const chave = b && b.chave !== undefined && b.chave !== null ? String(b.chave) : null;
  if (!b || !/^[A-Z]{2,4}$/.test(prefixo) || !/^[A-Z]$/.test(inicial) || !Number.isInteger(ano) || ano < 2024 || ano > 2100
    || (chave !== null && !/^(?:\d{1,12}|E-\d{1,12})$/.test(chave))) { erro400(res, MSG_PEDIDO); return; }
  try {
    const jaTem = (num: string | null): boolean => !!num && num.startsWith(`${prefixo}-`) && num.endsWith(`/${ano}`);
    let jornada = false;
    if (chave) {
      const atual = await mudarEstadoEp(chave, null, () => null);
      if (ehRecusaEp(atual) && atual.recusa === 'estado_invalido') { res.status(409).json({ ok: false, recusa: 'estado_invalido', error: 'O registro desta jornada não confere. Avise o administrador.' }); return; }
      if (!ehRecusaEp(atual)) {
        jornada = true;
        if (jaTem(atual.estado.numero_contrato)) { res.json({ ok: true, numero: atual.estado.numero_contrato, ja_tinha: true, jornada }); return; }
      }
    }
    const agora = new Date().toISOString();
    const nasc = await reservarNumero({ prefixo, inicial, ano, por: nome, agora, chave });
    let numero = nasc.numero;
    let gravado = false;
    if (chave && jornada) {
      const r = await mudarEstadoEp(chave, null, (e) => (jaTem(e.numero_contrato)
        ? { recusa: 'ja_tem', http: 409, extra: { numero: e.numero_contrato } }
        : { ...e, numero_contrato: nasc.numero, historico: [...e.historico, { em: agora, por: nome, acao: 'numero' as const, etapa: null }].slice(-MAX_HISTORICO) }));
      if (ehRecusaEp(r)) numero = String(r.extra?.numero ?? numero);   // outro pedido chegou antes: vale o número que já está na jornada
      else gravado = true;
    }
    res.json({ ok: true, numero, jornada: chave ? jornada : false, gravado });
  } catch (err) {
    if (err instanceof ErroNumero) { logErroEp('numero', err); res.status(503).json({ ok: false, error: MSG_GRAVAR }); return; }
    falhouEp(res, 'numero', err);
  }
}

export function mountJornadaEletropostoCarga(router: Router, base: RequestHandler[]): void {
  router.post('/jornada-ep/carga', semCache, ...soAdmLogado, rotaCarga);
  router.post('/contratos/numero', ...base, rotaNumero);
}
