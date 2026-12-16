import { Router, Request, Response } from 'express';
import { exigeConsultor } from './geradorDossie';
import { lerCardsPorIds } from '../services/gerador/vendaSolarHub';
import { abrirJornadaDoCard } from '../services/gerador/jornadaEletropostoAbrir';
import {
  ehRecusaEp, lerTodosEstadosEp, lerVendaEp, mudarEstadoEp, mudarVendaEp,
} from '../services/gerador/jornadaEletropostoBanco';
import { ITENS_SO_ADM, marcasDoCatalogo, etapaAtual, etapaFeita, parcelasStatus, situacaoDaObra, totalACobrar } from '../services/gerador/jornadaEletroposto';
import { MSG_PARCELA_RECEBIDA_EQUIPE, aplicarNaVenda } from '../services/gerador/jornadaEletropostoVenda';
import { etapasDaVisao } from '../services/gerador/jornadaEletropostoObra';
import { semRecebimento, totaisDaVenda } from '../services/gerador/jornadaEletropostoRecebimento';
import { nomeDaEtapa, vendaVazia, MAX_HISTORICO, TOTAL_ETAPAS, type EstadoEp, type VendaEp } from '../services/gerador/jornadaEletropostoTipos';
import { mountJornadaEletropostoAcoes } from './geradorJornadaEletropostoAcoes';
import { mountJornadaEletropostoCarga } from './geradorJornadaEletropostoCarga';
import {
  MSG_PEDIDO, MSG_SO_ADM, chaveDaRota, corpoDe, estadoOu404, falhouEp, hojeEp, logErroEp, quemEp, semCache, slotsDaObra, visaoCompleta,
} from './geradorJornadaEletropostoBase';

// ─────────────────────────────────────────────────────────────────────────────
// JORNADA DO ELETROPOSTO "CHAVE NA MÃO" (13/12/2026). Montada dentro de /gerador por `mountJornadaEletroposto`. Todas as rotas exigem consultor
// logado e respondem `Cache-Control: no-store`. Qualquer pessoa logada conclui qualquer etapa (ordem do dono); cancelar, descancelar e a carga são do ADM.
//
//   POST /jornada-ep/:card/vendido                abre a etapa 1 do card de eletroposto com `pos_venda` chave_na_mao (idempotente). Não grava status.
//   GET  /jornada-ep/lista                        a lista de Clientes (dinheiro e o resumo Vendido/Recebido/A receber só para o ADM)
//   GET  /jornada-ep/obra/:chave                  a obra: estado, venda, portões, cronograma, parcelas e garantia
//   PUT  /jornada-ep/obra/:chave/venda            a venda (JSON privado): contratante, escopo, valores, parcelas
//   POST /jornada-ep/obra/:chave/checklist        marca ou desmarca um item `marca`
//   POST /jornada-ep/obra/:chave/etapa            conclui a etapa da vez        (geradorJornadaEletropostoAcoes.ts)
//   POST /jornada-ep/obra/:chave/espera           pausa ou retoma o atraso      (idem)
//   POST /jornada-ep/obra/:chave/cancelar         e /descancelar, só ADM        (idem)
//   POST /jornada-ep/obra/:chave/parcela/:i/receber        e /desfazer, só ADM: marca o recebimento da parcela (idem)
//   POST /jornada-ep/carga                        só ADM: abre venda antiga     (geradorJornadaEletropostoCarga.ts)
//   POST /contratos/numero                        o número do contrato          (idem)
//
// Visibilidade (decisão registrada 15/12, reforçada 16/12): valor da venda, valores das parcelas e NF são visíveis à equipe, porque quem preenche o passo 1 gera o contrato com eles;
// recebimento (data/valor recebido), A receber, A cobrar e o resumo Vendido/Recebido são só do ADM. Quem não é ADM não vê situação nenhuma das parcelas (nem "recebida"),
// nem as ações de recebimento do histórico, nem o item "conta zerada", e não conclui a etapa de ativação (a 7).
// ─────────────────────────────────────────────────────────────────────────────

async function rotaVendido(req: Request, res: Response): Promise<void> {
  const { nome } = quemEp(req);
  const id = Number(String(req.params.card ?? '').trim());
  if (!/^\d{1,12}$/.test(String(req.params.card ?? '').trim()) || id <= 0) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  try {
    const r = await abrirJornadaDoCard(id, nome);
    if (r.ok) { res.json({ ok: true, chave: r.chave, criada: r.criada, ja_aberta: !r.criada }); return; }
    if (r.motivo === 'nao_eletroposto') { res.status(409).json({ ok: false, precisa: 'eletroposto', error: 'Só card de eletroposto abre esta jornada.' }); return; }
    if (r.motivo === 'sem_pos_venda') { res.status(409).json({ ok: false, precisa: 'pos_venda_chave_na_mao', error: 'Grave o pós-venda do card com o modelo "chave na mão" antes.' }); return; }
    if (r.motivo === 'estado_invalido') { res.status(409).json({ ok: false, recusa: 'estado_invalido', error: 'O registro desta jornada não confere. Avise o administrador.' }); return; }
    if (r.motivo === 'nao_achou') { res.status(404).json({ ok: false, error: 'Card não encontrado.' }); return; }
    res.status(409).json({ ok: false, error: 'A jornada não abriu agora.' });
  } catch (err) {
    falhouEp(res, 'vendido', err);
  }
}

// ── A lista ─────────────────────────────────────────────────────────────────────────────────────────────────────

const LOTE_VENDAS = 8;
async function vendasDe(estados: EstadoEp[]): Promise<Map<string, VendaEp>> {
  const mapa = new Map<string, VendaEp>();
  for (let i = 0; i < estados.length; i += LOTE_VENDAS) {
    await Promise.all(estados.slice(i, i + LOTE_VENDAS).map(async (e) => {
      try { mapa.set(e.chave, (await lerVendaEp(e.chave)) ?? vendaVazia()); } catch (err) { logErroEp('venda da lista', err); mapa.set(e.chave, vendaVazia()); }
    }));
  }
  return mapa;
}

const resumoDaLista = (ts: ReturnType<typeof totaisDaVenda>[]) => ({
  vendido_centavos: ts.reduce((a, t) => a + t.total_centavos, 0),
  recebido_centavos: ts.reduce((a, t) => a + t.recebido_centavos, 0),
  a_receber_centavos: ts.reduce((a, t) => a + t.a_receber_centavos, 0),
  obras: ts.length,
});

async function rotaLista(req: Request, res: Response): Promise<void> {
  const { adm } = quemEp(req);
  const hoje = hojeEp();
  try {
    const todos = await lerTodosEstadosEp();
    const estados = [...todos.estados.values()];
    const cards = await lerCardsPorIds(estados.flatMap((e) => (e.card_id ? [e.card_id] : []))).catch((err) => { logErroEp('cards da lista', err); return new Map(); });
    const vendas = await vendasDe(estados);
    const linhas = estados.map((e) => {
      const venda = vendas.get(e.chave) ?? vendaVazia();
      const card = e.card_id ? cards.get(e.card_id) : undefined;
      const n = etapaAtual(e) ?? TOTAL_ETAPAS;
      const sit = situacaoDaObra(venda, e, hoje);
      const parcelas = parcelasStatus(venda, e);
      return {
        chave: e.chave, card_id: e.card_id, ficha_id: e.ficha_id, numero_contrato: e.numero_contrato,
        cliente: venda.contratante.razao_social || String(card?.cliente_nome ?? ''),
        cidade: venda.cidade || String(card?.cidade ?? ''),
        vendida_em: e.vendido_em,
        etapa: { n, nome: nomeDaEtapa(n) },
        situacao: sit.tipo, vence: sit.vence, dias_atraso: sit.dias_atraso, espera_motivo: e.espera?.motivo ?? null,
        consultor: String(card?.vendedor_nome ?? ''),
        origem: e.origem,
        ...(adm ? { dinheiro: { ...totaisDaVenda(venda, !!e.cancelada), a_cobrar_centavos: totalACobrar(parcelas) } } : {}),
      };
    }).sort((a, b) => (a.vendida_em < b.vendida_em ? 1 : -1));
    // O resumo (só ADM) soma as obras ativas e em pós-venda; a cancelada fica de fora.
    const resumo = adm ? resumoDaLista(estados.filter((e) => !e.cancelada).map((e) => totaisDaVenda(vendas.get(e.chave) ?? vendaVazia()))) : undefined;
    res.json({ ok: true, total_etapas: TOTAL_ETAPAS, linhas, invalidas: todos.invalidas, ...(resumo ? { resumo } : {}) });
  } catch (err) {
    falhouEp(res, 'lista', err, true);
  }
}

// ── A obra ──────────────────────────────────────────────────────────────────────────────────────────────────────

async function rotaObra(req: Request, res: Response): Promise<void> {
  const chave = chaveDaRota(req, res);
  if (!chave) return;
  const { adm } = quemEp(req);
  try {
    const estado = await estadoOu404(chave, res);
    if (!estado) return;
    res.json({ ok: true, obra: await visaoCompleta(estado, adm) });
  } catch (err) {
    falhouEp(res, 'obra', err, true);
  }
}

async function rotaVenda(req: Request, res: Response): Promise<void> {
  const chave = chaveDaRota(req, res);
  if (!chave) return;
  const { nome, adm } = quemEp(req);
  const corpo = corpoDe(req);
  if (!corpo) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  try {
    const estado = await estadoOu404(chave, res);
    if (!estado) return;
    if (estado.cancelada) { res.status(409).json({ ok: false, recusa: 'cancelada', error: 'A jornada está cancelada.' }); return; }
    let erro: string | null = null;
    const r = await mudarVendaEp<null>(chave, nome, (atual) => {
      const v = aplicarNaVenda(atual, corpo);
      // Quem não é ADM não lê "recebimento": a recusa de mexer numa parcela recebida sai com texto neutro.
      if (!v.ok) { erro = !adm && v.codigo === 'parcela_recebida' ? MSG_PARCELA_RECEBIDA_EQUIPE : v.erro; return null; }
      return { venda: v.venda, extra: null };
    });
    if (!r) { res.status(400).json({ ok: false, error: erro ?? MSG_PEDIDO }); return; }
    const slots = await slotsDaObra(chave);
    res.json({ ok: true, venda: adm ? r.venda : semRecebimento(r.venda), etapas: etapasDaVisao(estado, r.venda, slots, adm) });
  } catch (err) {
    falhouEp(res, 'venda', err);
  }
}

// ── O checklist (itens `marca`) ─────────────────────────────────────────────────────────────────────────────────

async function rotaChecklist(req: Request, res: Response): Promise<void> {
  const chave = chaveDaRota(req, res);
  if (!chave) return;
  const { nome, adm } = quemEp(req);
  const b = corpoDe(req);
  const marca = b && typeof b.id === 'string' ? marcasDoCatalogo().get(b.id) : undefined;
  if (!b || !marca || typeof b.feito !== 'boolean' || (b.texto !== undefined && (typeof b.texto !== 'string' || b.texto.length > 200))) {
    res.status(400).json({ ok: false, error: MSG_PEDIDO }); return;
  }
  const id = b.id as string;
  if (!adm && ITENS_SO_ADM.includes(id)) { res.status(403).json({ ok: false, recusa: 'so_adm', error: MSG_SO_ADM }); return; }
  const texto = typeof b.texto === 'string' ? b.texto.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  if (b.feito && marca.exige_texto && !texto) { res.status(400).json({ ok: false, error: 'Informe a referência.' }); return; }
  try {
    const r = await mudarEstadoEp(chave, null, (e) => {
      if (e.cancelada) return { recusa: 'cancelada', http: 409 };
      if (etapaFeita(e, marca.etapa)) return { recusa: 'etapa_concluida', http: 409 };
      const agora = new Date().toISOString();
      const checklist = { ...e.checklist };
      if (b.feito) checklist[id] = { feito_em: agora, por: nome, ...(texto ? { texto } : {}) };
      else delete checklist[id];
      return { ...e, checklist, historico: [...e.historico, { em: agora, por: nome, acao: 'marca' as const, etapa: marca.etapa, item: id }].slice(-MAX_HISTORICO) };
    });
    if (ehRecusaEp(r)) { res.status(r.http).json({ ok: false, recusa: r.recusa, error: r.recusa === 'nao_existe' ? 'Jornada não encontrada.' : MSG_PEDIDO }); return; }
    res.json({ ok: true, obra: await visaoCompleta(r.estado, adm) });
  } catch (err) {
    falhouEp(res, 'checklist', err);
  }
}

// ── A montagem ──────────────────────────────────────────────────────────────────────────────────────────────────

export function mountJornadaEletroposto(router: Router): void {
  // Montado AQUI DENTRO (não no topo do módulo): em CommonJS, uma importação em ciclo ainda é `undefined` no topo e derrubaria o boot.
  const base = [exigeConsultor, semCache];
  router.post('/jornada-ep/:card/vendido', ...base, rotaVendido);
  router.get('/jornada-ep/lista', ...base, rotaLista);
  router.get('/jornada-ep/obra/:chave', ...base, rotaObra);
  router.put('/jornada-ep/obra/:chave/venda', ...base, rotaVenda);
  router.post('/jornada-ep/obra/:chave/checklist', ...base, rotaChecklist);
  mountJornadaEletropostoAcoes(router, base);
  mountJornadaEletropostoCarga(router, base);
}
