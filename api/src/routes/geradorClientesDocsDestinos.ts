import { Router, Request, Response } from 'express';
import { exigeConsultor } from './geradorDossie';
import { docsEnvioLimiter, docsEnvioIpLimiter, aiLimiter } from '../middleware/rateLimiter';
import { semCache, lerDocs, veDinheiroDaVenda, apagarAntigo, MSG_SEM_DINHEIRO } from './geradorClientesDocs';
import { corpoDe, falhouJornada, guardaDaObra, guardaDeCtx, logErroJornada, MSG_PEDIDO, type GuardaObra } from './geradorJornadaGuarda';
import { lerFase2 } from './geradorJornadaObra';
import { recusaDaCompra, processarArquivoDaCompra } from './geradorJornadaCompra';
import {
  categoriasParaIa, ehGiovOuAdm, etapaMaxima, lerDinheiro, saidasParaAnexarComprovante, subirELerComprovante,
} from './geradorJornadaDinheiro';
import { CATEGORIAS_OBRA } from '../services/gerador/jornadaDinheiro';
import { caminhoEhDoCard, lerLeituraDoArquivo } from '../services/gerador/financeiroArquivos';
import { MAX_BYTES_ARQUIVO } from '../services/gerador/financeiroCliente';
import { baixarObjeto, garantirBucketDocs, gravarDocs, ErroDocs } from '../services/gerador/docsClienteBanco';
import { comTrava } from '../services/gerador/cadastroVendaBanco';
import { travaDaVenda } from '../services/gerador/docsRotulos';
import {
  LIMITE_XML_BYTES, MIME_XML, MIMES_ACEITOS, SLOT_A_CONFERIR, comEncaminhado, semArquivo, type ArquivoDoc, type EncaminhadoDoc, type RegistroDocs,
} from '../services/gerador/docsCliente';
import type { DestinosPermitidos } from '../services/gerador/anexador';
import type { Ctx } from './geradorClientesDocs';

// ─────────────────────────────────────────────────────────────────────────────
// ANEXADOR, OS DESTINOS QUE MORAM FORA DE `docs_cliente` (05/12/2026): o CAIXA da obra e a COMPRA. O arquivo sobe uma vez só, para `a_conferir`; a IA sugere `caixa` ou
// `compra`; a pessoa confirma e a tela chama estas rotas. Todas são da venda solar pelo card (`vendasolar`) e usam a guarda da obra (`guardaDaObra`: posse, 404 igual para
// inexistente e alheia; obra finalizada, 409). O nome do arquivo nunca vem nem vai para lugar nenhum; nada de dado pessoal em log, só o código do erro.
//
//   POST /clientes/vendasolar/:codigo/docs/anexar-caixa         { id }  sobe o comprovante ao livro da obra e devolve a leitura; NÃO tira o arquivo da espera
//   POST /clientes/vendasolar/:codigo/docs/concluir-encaminhado { id }  confere que o caixa já lançou o `arquivo_path` e SÓ ENTÃO tira o arquivo da espera
//   POST /clientes/vendasolar/:codigo/docs/anexar-compra        { id }  roda o fluxo da Compra e, dando certo, tira o arquivo da espera
//   POST /clientes/vendasolar/:codigo/docs/desfazer-encaminhado { id }  sem lançamento, tira a marca: o arquivo volta a ser um item normal da espera; a cópia no financeiro fica (com lançamento, 409 `ja_lancado`)
//
// O lançamento no caixa NÃO é feito aqui: depois de `anexar-caixa` a tela chama `/jornada-solar/obra/:card/dinheiro/lancamento` (com o `arquivo_path`) ou `.../dinheiro/anexar`
// (`{ id, arquivo_path }`), que mantêm as próprias regras (entrada só Giovanna e ADM, duplicidade por sha256 e Pix).
// ─────────────────────────────────────────────────────────────────────────────

const TENTATIVAS = 4;
const ID = /^[0-9a-f-]{36}$/;
/** A marca `compra` do `encaminhado` vale 330 s, mais que o `maxDuration` (300 s) da função (o mesmo molde da trava do Trello): a marca nunca vence com a chamada viva; se ela morrer, expira sozinha. */
export const MARCA_COMPRA_MS = 330 * 1000;
const marcaCompraViva = (e: EncaminhadoDoc | undefined, agora: number): boolean => e?.destino === 'compra' && agora - Date.parse(e.em) < MARCA_COMPRA_MS;
const MSG_CONFLITO = 'Outra pessoa estava gravando esta ficha agora. Tente de novo.';
const MIMES_COMPRA: readonly string[] = [...MIMES_ACEITOS, MIME_XML];

/** O caixa (ou a compra) que a pessoa pode usar nesta obra agora, para a rota `classificar` montar os candidatos e a lista esconder o que a pessoa não pode usar. Nunca lança. */
export async function destinosPermitidos(ctx: Ctx, veDinheiro: boolean): Promise<DestinosPermitidos> {
  if (!veDinheiro) return {};
  const g = guardaDeCtx(ctx);
  if (!g) return {};
  try {
    const f = await lerFase2(g);
    return { caixa: !f.din.cancelada && !f.din.fechada, compra: recusaDaCompra(g, f) === null };
  } catch (e) {
    logErroJornada('destinos do anexador', e);
    return {};
  }
}

// ── O que o caixa sugere ─────────────────────────────────────────────────────

/** Etapa em que cada categoria de saída costuma cair (homologação 3, compra 4, logística 5, obra 6). O resto fica sem sugestão: a pessoa escolhe. */
const ETAPA_DA_CATEGORIA: Readonly<Record<string, number>> = {
  art: 3, projeto_eletrico: 3, taxa_distribuidora: 3, equipamento: 4, material: 4, frete: 5, mao_de_obra: 6, material_extra: 6,
};
export interface SugestaoCaixa { tipo: 'entrada' | 'saida' | null; valor_centavos: number | null; data: string | null; forma: string | null; categoria: string | null; etapa: number | null }

/**
 * A sugestão para a tela a partir da leitura gravada ao lado do comprovante (`.ia.json`). `tipo` (entrada ou saída) sai da categoria: a que só existe numa das duas
 * decide; 'outros' existe nas duas e fica null. Quem não lança entrada (só Giovanna e ADM lançam) recebe sempre `saida`. `etapa` vem da categoria e nunca passa da etapa em curso.
 */
export function sugestaoDoCaixa(leitura: Record<string, unknown> | null, o: { entradaPermitida: boolean; etapaMaxima: number }): { leitura: string; sugestao: SugestaoCaixa } {
  const sg = leitura?.sugestao && typeof leitura.sugestao === 'object' && !Array.isArray(leitura.sugestao) ? leitura.sugestao as Record<string, unknown> : null;
  const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const categoria = str(sg?.categoria_sugerida, 40);
  const eEntrada = !!categoria && CATEGORIAS_OBRA.some((c) => c.tipo === 'entrada' && c.slug === categoria);
  const eSaida = !!categoria && CATEGORIAS_OBRA.some((c) => c.tipo === 'saida' && c.slug === categoria);
  const tipo: SugestaoCaixa['tipo'] = !o.entradaPermitida ? 'saida' : eEntrada && !eSaida ? 'entrada' : eSaida && !eEntrada ? 'saida' : null;
  const e = categoria && tipo === 'saida' ? ETAPA_DA_CATEGORIA[categoria] ?? null : null;
  const v = sg?.valor_centavos;
  return {
    leitura: typeof leitura?.leitura === 'string' ? leitura.leitura : 'falhou',
    sugestao: {
      tipo, valor_centavos: typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null, data: str(sg?.data, 10), forma: str(sg?.forma, 20), categoria,
      etapa: e !== null && e <= o.etapaMaxima ? e : null,
    },
  };
}

// ── Gravação com compare-and-swap na espera ──────────────────────────────────

type ResultadoEspera = { estado: 'gravou'; arquivo: ArquivoDoc } | { estado: 'sumiu' } | { estado: 'conflito' } | { estado: 'parou'; motivo: string; arquivo: ArquivoDoc };

/**
 * Muda o registro de docs por causa do arquivo `id` da espera, sob a trava da venda, com compare-and-swap e novas tentativas. `decidir` devolve o registro novo ou `{ parar }`
 * (nada é gravado). O arquivo que sumiu, ou que já saiu de `a_conferir`, é `sumiu`.
 */
async function alterarEspera(g: GuardaObra, id: string, decidir: (a: ArquivoDoc, reg: RegistroDocs) => RegistroDocs | { parar: string }): Promise<ResultadoEspera> {
  return comTrava(travaDaVenda('vendasolar', g.ctx.codigo), g.nome, async (): Promise<ResultadoEspera> => {
    for (let t = 0; t < TENTATIVAS; t++) {
      const { reg, versao } = await lerDocs(g.ctx);
      const a = reg.arquivos.find((x) => x.id === id);
      if (!a || a.slot !== SLOT_A_CONFERIR) return { estado: 'sumiu' };
      const r = decidir(a, reg);
      if ('parar' in r) return { estado: 'parou', motivo: r.parar, arquivo: a };
      if (await gravarDocs('vendasolar', g.ctx.codigo, r, versao, new Date().toISOString())) return { estado: 'gravou', arquivo: a };
    }
    return { estado: 'conflito' };
  });
}

/**
 * Tira o arquivo da espera: UMA gravação o tira do registro (o caminho vai para `apagados`, então ninguém o registra de novo) e só depois apaga o objeto do `fichas-docs`
 * (a cópia viva está no financeiro ou na compra). Se a gravação falhar, o objeto continua; se o apagamento falhar, `apagarAntigo` deixa só o id no log.
 */
async function tirarDaEspera(g: GuardaObra, id: string, confere?: (a: ArquivoDoc) => boolean): Promise<'tirou' | 'sumiu' | 'conflito' | 'mudou'> {
  const r = await alterarEspera(g, id, (a, reg) => (confere && !confere(a) ? { parar: 'mudou' } : semArquivo(reg, id, g.nome, new Date().toISOString())));
  if (r.estado === 'gravou') { await apagarAntigo(g.ctx, r.arquivo); return 'tirou'; }
  return r.estado === 'parou' ? 'mudou' : r.estado;
}

/** Procura `id` na espera: o arquivo (ou null) com o registro lido. */
async function acharNaEspera(g: GuardaObra, id: string): Promise<ArquivoDoc | null> {
  const { reg } = await lerDocs(g.ctx);
  const a = reg.arquivos.find((x) => x.id === id);
  return a && a.slot === SLOT_A_CONFERIR ? a : null;
}

const EM_ANDAMENTO = { ok: false, error: 'em_andamento', mensagem: 'Este arquivo já está sendo enviado à compra. Espere um instante.' };
const NAO_ACHEI = { ok: false, motivo: 'fora_de_conferir', error: 'Arquivo não encontrado. Atualize a lista.' };
const idDoCorpo = (req: Request): string | null => {
  const b = corpoDe(req);
  return b && typeof b.id === 'string' && ID.test(b.id) ? b.id : null;
};
/** `arquivo_path` do caixa guardado no `encaminhado` e que é desta obra; qualquer outra coisa é como se não houvesse. */
const caminhoDoCaixa = (a: ArquivoDoc, g: GuardaObra): string | null =>
  a.encaminhado?.destino === 'caixa' && a.encaminhado.arquivo_path && caminhoEhDoCard(a.encaminhado.arquivo_path, g.id) ? a.encaminhado.arquivo_path : null;

export function mountDocsDestinos(router: Router): void {
  const base = [docsEnvioIpLimiter, exigeConsultor, semCache, docsEnvioLimiter];
  const comIa = [...base, aiLimiter];

  // ── Caixa: sobe o comprovante ao livro da obra e devolve a leitura ─────────
  router.post('/clientes/vendasolar/:codigo/docs/anexar-caixa', ...comIa, async (req: Request, res: Response) => {
    const g = await guardaDaObra(req, res, req.params.codigo);
    if (!g) return;
    const id = idDoCorpo(req);
    if (!id) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    try {
      await garantirBucketDocs();
      const a = await acharNaEspera(g, id);
      if (!a) { res.status(404).json(NAO_ACHEI); return; }
      // A guarda do caixa: a obra não pode estar cancelada nem com a conta fechada, e a pessoa vê o valor da obra.
      if (!(await veDinheiroDaVenda(g.ctx))) { res.status(403).json({ ok: false, error: 'sem_acesso', mensagem: MSG_SEM_DINHEIRO }); return; }
      const f = await lerFase2(g);
      if (f.din.cancelada) { res.status(409).json({ ok: false, error: 'cancelada', mensagem: 'Venda cancelada. Só cabe estorno.' }); return; }
      if (f.din.fechada) { res.status(409).json({ ok: false, error: 'conta_fechada', mensagem: 'A conta desta obra está fechada. Só o Thiago reabre.' }); return; }
      if (!MIMES_ACEITOS.includes(a.mime)) { res.status(400).json({ ok: false, error: 'formato_nao_aceito', mensagem: 'O caixa aceita foto (jpg, png ou webp) ou PDF.' }); return; }
      const grande = { ok: false, error: 'grande_para_caixa', mensagem: 'O comprovante passa de 3 MB. Mande uma foto menor ou o PDF do comprovante.' };
      if (a.bytes > MAX_BYTES_ARQUIVO) { res.status(413).json(grande); return; }

      const etapaMax = await etapaMaxima(g, f.din.js, f.din.jo, f.din.lig);
      const resposta = async (caminho: string, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
        const { leitura, sugestao } = sugestaoDoCaixa(await lerLeituraDoArquivo(caminho), { entradaPermitida: ehGiovOuAdm(g), etapaMaxima: etapaMax });
        return { ok: true, arquivo_path: caminho, leitura, sugestao, saidas_sem_comprovante: saidasParaAnexarComprovante(g, f.din), ...extra };
      };

      // Idempotente: já subiu e leu uma vez? Devolve o mesmo caminho e relê o `.ia.json` (nem sobe de novo, nem chama a IA).
      const jaSubiu = caminhoDoCaixa(a, g);
      if (jaSubiu) { res.json(await resposta(jaSubiu)); return; }
      // A compra está lendo este arquivo agora: o caixa espera (os dois destinos nunca ficam com o mesmo arquivo).
      if (marcaCompraViva(a.encaminhado, Date.now())) { res.status(409).json(EM_ANDAMENTO); return; }

      const bytes = await baixarObjeto(a.caminho);
      if (bytes.length > MAX_BYTES_ARQUIVO) { res.status(413).json(grande); return; }
      const categorias = ehGiovOuAdm(g)
        ? [...categoriasParaIa('saida'), ...categoriasParaIa('entrada').filter((c) => !categoriasParaIa('saida').some((s) => s.slug === c.slug))]
        : categoriasParaIa('saida');
      const r = await subirELerComprovante(g, { base64: bytes.toString('base64'), media_type: a.mime, doc: 'comprovante', pula: false, categorias });
      if (!r.ok) {
        const arquivoGrande = r.json.error === 'arquivo_grande';
        res.status(arquivoGrande ? 413 : r.http).json(arquivoGrande ? grande : r.json);
        return;
      }
      // Guarda o caminho NO arquivo da espera. Se outra chamada chegou antes, vale o caminho dela (o nosso sobrou só no bucket do financeiro, sem lançamento).
      const enc: EncaminhadoDoc = { destino: 'caixa', arquivo_path: r.arquivo.path, em: new Date().toISOString() };
      const gr = await alterarEspera(g, id, (x, reg) => (caminhoDoCaixa(x, g) ? { parar: 'ja' } : marcaCompraViva(x.encaminhado, Date.now()) ? { parar: 'em_andamento' } : comEncaminhado(reg, id, enc)));
      if (gr.estado === 'sumiu') { res.status(404).json(NAO_ACHEI); return; }
      if (gr.estado === 'conflito') { res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: MSG_CONFLITO }); return; }
      if (gr.estado === 'parou' && gr.motivo === 'em_andamento') { res.status(409).json(EM_ANDAMENTO); return; }   // a compra marcou no meio do caminho: o que subiu ficou só no bucket do financeiro, sem lançamento
      if (gr.estado === 'parou') { res.json(await resposta(caminhoDoCaixa(gr.arquivo, g) ?? r.arquivo.path)); return; }
      res.json(await resposta(r.arquivo.path, { ...(r.repetido ? { repetido: r.repetido } : {}) }));
    } catch (err) { if (!res.headersSent) falhouJornada(res, 'anexar-caixa', err); }
  });

  // ── Caixa: depois do lançamento, tira o arquivo da espera ──────────────────
  router.post('/clientes/vendasolar/:codigo/docs/concluir-encaminhado', ...base, async (req: Request, res: Response) => {
    const g = await guardaDaObra(req, res, req.params.codigo);
    if (!g) return;
    const id = idDoCorpo(req);
    if (!id) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    try {
      const a = await acharNaEspera(g, id);
      if (!a) { res.status(404).json(NAO_ACHEI); return; }
      if (!(await veDinheiroDaVenda(g.ctx))) { res.status(403).json({ ok: false, error: 'sem_acesso', mensagem: MSG_SEM_DINHEIRO }); return; }
      const caminho = caminhoDoCaixa(a, g);
      if (!caminho) { res.status(409).json({ ok: false, error: 'nao_encaminhado', mensagem: 'Este arquivo não foi enviado ao caixa.' }); return; }
      // O livro da obra é a prova: só sai da espera o arquivo que algum lançamento (mesmo estornado, o comprovante fica no livro) já guarda.
      const d = await lerDinheiro(g);
      if (!d.lancamentos.some((l) => l.arquivo?.path === caminho)) {
        res.status(409).json({ ok: false, error: 'nao_lancado', mensagem: 'O comprovante ainda não foi lançado no caixa.' });
        return;
      }
      const r = await tirarDaEspera(g, id, (x) => caminhoDoCaixa(x, g) === caminho);
      if (r === 'conflito') { res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: MSG_CONFLITO }); return; }
      if (r !== 'tirou') { res.status(404).json(NAO_ACHEI); return; }
      res.json({ ok: true });
    } catch (err) { if (!res.headersSent) falhouJornada(res, 'concluir-encaminhado', err); }
  });

  // ── Caixa: desfaz o envio (o arquivo preso no caixa sem lançamento volta a ser um item normal da espera) ──
  router.post('/clientes/vendasolar/:codigo/docs/desfazer-encaminhado', ...base, async (req: Request, res: Response) => {
    const g = await guardaDaObra(req, res, req.params.codigo);
    if (!g) return;
    const id = idDoCorpo(req);
    if (!id) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    try {
      const a = await acharNaEspera(g, id);
      if (!a) { res.status(404).json(NAO_ACHEI); return; }
      // A mesma guarda do `anexar-caixa`: valor da obra, obra não cancelada e conta não fechada.
      if (!(await veDinheiroDaVenda(g.ctx))) { res.status(403).json({ ok: false, error: 'sem_acesso', mensagem: MSG_SEM_DINHEIRO }); return; }
      const f = await lerFase2(g);
      if (f.din.cancelada) { res.status(409).json({ ok: false, error: 'cancelada', mensagem: 'Venda cancelada. Só cabe estorno.' }); return; }
      if (f.din.fechada) { res.status(409).json({ ok: false, error: 'conta_fechada', mensagem: 'A conta desta obra está fechada. Só o Thiago reabre.' }); return; }
      const caminho = caminhoDoCaixa(a, g);
      if (!caminho) { res.status(409).json({ ok: false, error: 'nao_encaminhado', mensagem: 'Este arquivo não foi enviado ao caixa.' }); return; }
      const lancado = async (): Promise<boolean> => (await lerDinheiro(g)).lancamentos.some((l) => l.arquivo?.path === caminho);
      const JA_LANCADO = { ok: false, error: 'ja_lancado', mensagem: 'O comprovante já foi lançado no caixa. Conclua o envio.' };
      if (await lancado()) { res.status(409).json(JA_LANCADO); return; }
      // SÓ tira a marca (CAS, sob a trava). A cópia no `financeiro-clientes` (e o `.ia.json`) NÃO é apagada: o `gravarLancamento` lê o comprovante fora da trava, e apagar
      // entre a leitura e a gravação deixaria entrar no livro um lançamento sem prova. A cópia fica órfã e inofensiva: um lançamento tardio com aquele caminho vale com a prova
      // inteira, e mandar o mesmo arquivo de novo ao caixa cai na duplicidade por sha256.
      const r = await alterarEspera(g, id, (x, reg) => (caminhoDoCaixa(x, g) === caminho ? comEncaminhado(reg, id, null) : { parar: 'mudou' }));
      if (r.estado === 'conflito') { res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: MSG_CONFLITO }); return; }
      if (r.estado === 'sumiu') { res.status(404).json(NAO_ACHEI); return; }
      if (r.estado === 'parou') { res.status(409).json({ ok: false, error: 'nao_encaminhado', mensagem: 'Este arquivo não foi enviado ao caixa.' }); return; }
      // O lançamento grava sob outra trava (`fin_conta`), então pode ter entrado no livro depois da conferência de cima e antes da troca da marca (lança numa aba, desfaz na outra).
      // Releia o livro: se o caminho apareceu, devolve a marca (CAS, sob a trava) e responde ja_lancado, para o arquivo não ficar preso na espera, sem marca, com o lançamento no livro.
      if (await lancado()) {
        const volta = await alterarEspera(g, id, (x, reg) => (x.encaminhado ? { parar: 'ja' } : comEncaminhado(reg, id, { destino: 'caixa', arquivo_path: caminho, em: new Date().toISOString() })));
        if (volta.estado === 'conflito') { res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: MSG_CONFLITO }); return; }
        res.status(409).json(JA_LANCADO);
        return;
      }
      res.json({ ok: true });
    } catch (err) { if (!res.headersSent) falhouJornada(res, 'desfazer-encaminhado', err); }
  });

  // ── Compra: roda o fluxo da Compra e tira o arquivo da espera ──────────────
  router.post('/clientes/vendasolar/:codigo/docs/anexar-compra', ...comIa, async (req: Request, res: Response) => {
    const g = await guardaDaObra(req, res, req.params.codigo);
    if (!g) return;
    const id = idDoCorpo(req);
    if (!id) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    let marcou = false;
    try {
      await garantirBucketDocs();
      const a = await acharNaEspera(g, id);
      if (!a) { res.status(404).json(NAO_ACHEI); return; }
      if (!(await veDinheiroDaVenda(g.ctx))) { res.status(403).json({ ok: false, error: 'sem_acesso', mensagem: MSG_SEM_DINHEIRO }); return; }
      const f = await lerFase2(g);
      const recusa = recusaDaCompra(g, f);
      if (recusa) { res.status(recusa.http).json(recusa.json); return; }
      if (!MIMES_COMPRA.includes(a.mime)) { res.status(400).json({ ok: false, error: 'formato_nao_aceito', mensagem: 'A compra aceita foto (jpg, png ou webp), PDF ou XML.' }); return; }
      const teto = a.mime === MIME_XML ? LIMITE_XML_BYTES : MAX_BYTES_ARQUIVO;
      const grande = { ok: false, error: 'grande_para_compra', mensagem: a.mime === MIME_XML ? 'O XML passa de 1 MB.' : 'O arquivo passa de 3 MB. Mande uma foto menor ou o PDF.' };
      if (a.bytes > teto) { res.status(413).json(grande); return; }

      // A marca de "em andamento" vai ANTES: a mesma chamada feita duas vezes ao mesmo tempo (duplo clique) não grava a compra duas vezes.
      const agora = Date.now();
      const m = await alterarEspera(g, id, (x, reg) => {
        const e = x.encaminhado;
        if (e?.destino === 'caixa') return { parar: 'ja_no_caixa' };
        if (marcaCompraViva(e, agora)) return { parar: 'em_andamento' };
        return comEncaminhado(reg, id, { destino: 'compra', em: new Date(agora).toISOString() });
      });
      if (m.estado === 'sumiu') { res.status(404).json(NAO_ACHEI); return; }
      if (m.estado === 'conflito') { res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: MSG_CONFLITO }); return; }
      if (m.estado === 'parou') {
        res.status(409).json(m.motivo === 'ja_no_caixa'
          ? { ok: false, error: 'ja_no_caixa', mensagem: 'Este arquivo já foi enviado ao caixa. Conclua o lançamento ou desfaça o envio antes.' }
          : EM_ANDAMENTO);
        return;
      }
      marcou = true;

      const bytes = await baixarObjeto(a.caminho);
      if (bytes.length > teto) { await soltarMarca(g, id); res.status(413).json(grande); return; }
      const s = await processarArquivoDaCompra(g, f, { base64: bytes.toString('base64'), media_type: a.mime });
      // O arquivo ficou na compra (lido, já lido antes ou guardado como documento): sai da espera. O resto (não é documento, cota, erro) continua esperando, sem a marca.
      const naCompra = s.resultado === 'lido' || s.resultado === 'repetido' || s.anexado;
      if (!naCompra) { await soltarMarca(g, id); marcou = false; res.status(s.http).json({ ...s.json, saiu_da_espera: false }); return; }
      // Só tira da espera se a marca AINDA é da compra: se o caixa a tomou (marca velha), o arquivo fica e a resposta diz saiu_da_espera false.
      const r = await tirarDaEspera(g, id, (x) => x.encaminhado?.destino === 'compra');
      marcou = false;
      res.status(s.http).json({ ...s.json, saiu_da_espera: r === 'tirou' || r === 'sumiu' });
    } catch (err) {
      if (marcou) await soltarMarca(g, id);
      if (!res.headersSent) falhouJornada(res, 'anexar-compra', err);
    }
  });
}

/** Tira a marca `compra` do arquivo (melhor esforço: a marca morre sozinha em 330 s). */
async function soltarMarca(g: GuardaObra, id: string): Promise<void> {
  try { await alterarEspera(g, id, (x, reg) => (x.encaminhado?.destino === 'compra' ? comEncaminhado(reg, id, null) : { parar: 'outra' })); }
  catch (e) { logErroJornada('soltar a marca da compra', e instanceof ErroDocs ? { codigo: e.codigo } : e); }
}
