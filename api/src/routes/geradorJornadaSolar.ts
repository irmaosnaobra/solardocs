import { Router, Request, Response } from 'express';
import { isDeepStrictEqual } from 'node:util';
import { marcarVendaCompleta } from '../services/gerador/jornadaVendaCompleta';
import { exigeConsultor } from './geradorDossie';
import { semCache, lerDocs, dossieDaVendaSolar, type Ctx } from './geradorClientesDocs';
import { acessoVendaSolar } from './geradorClientes';
import { planilha, comSobrescritas } from './geradorSolar';
import { responderErroDoAlocador } from './geradorVendaSolarCliente';
import { tentarNumeroDaJornada, baseDaJornada, responderNumero409 } from './geradorJornadaNumero';
import { anexarRelatorioManual, dispararTrelloAutomatico } from './geradorJornadaTrelloAuto';
import { dispararHomologacao } from './geradorJornadaHomolog';
import { lerRegistroHomolog } from '../services/gerador/trelloHomologBanco';
import { AUTOR_TRELLO, homologDaTela, type RegistroHomolog } from '../services/gerador/trelloHomologPuro';
import { supabaseGerador } from '../utils/supabaseGerador';
import { generateFromTemplate } from '../services/templateService';
import { limparHtmlPapel } from '../services/gerador/htmlPapelSeguro';
import { codigoDeRota, nomesParecidos, SLOT_DO_DOSSIE_NA_VENDASOLAR, slotsDoRegistro, type ArquivoDoc, type LinkDoc } from '../services/gerador/docsCliente';
import { formaDoEspelho, trelloDaFicha } from '../services/gerador/jornadaFicha';
import { lerCadastroVisto, tipoDoCadastro, type Cadastro } from '../services/gerador/cadastroVenda';
import { ErroCadastro, comTrava } from '../services/gerador/cadastroVendaBanco';
import { ErroDocs, lerPropostaResumo, lerSlotsDosCards } from '../services/gerador/docsClienteBanco';
import { lerProposta, normalizarNome } from '../services/gerador/dossieVenda';
import { equipamentoDaProposta, type EquipamentoProposta } from '../services/gerador/trelloVendaSolar';
import {
  ErroHub, TRAVA_VINCULOS, POR_GERADOR, lerLigacao, lerTodasLigacoes, gravarLigacao, invalidarCachesHub, quemUsa,
  lerCardsPorIds, lerCardsSolarVendidos, compararTelefones, propostaDoPapel, segredoDoVinculo, type Ligacao,
} from '../services/gerador/vendaSolarHub';
import { ehOrigemEletroposto } from '../services/agenda/origemEtiqueta';
import { diaDeBrasilia } from '../services/agenda/viradaDoDia';
import { codigoCanonico, ehAdm, ehSocio, hojeBRT, montarObra, nomeSimples, podeVer, type ObraBruta, type ObraMontada } from '../services/gerador/solarObras';
import { MSG_FINALIZADA, ehFinalizada, esquecerDataDoVendido, lerContextoDasVendas, lerCorte, obraFinalizada } from '../services/gerador/jornadaCorte';
import { dadosDaPlanilha } from '../services/gerador/jornadaFinalizada';
import type { CardVendido } from '../services/gerador/fichaEletroposto';
import {
  CURTOS_ETAPA, DONOS_FIXOS, blocoVendaCompleto, FINANCIAMENTOS, FORMAS_PAGAMENTO, MOTIVOS_ESPERA, NOMES_ETAPA, TIPOS_PAPEL, ROTULO_ESPERA,
  comissoesDaVenda, confirmadosValidos, kitCompleto, TEXTO_KIT_MAX, TEXTO_KIT_MIN, ddmm, deduzirEtapa, ehChaveConfirmar, ehChavePedido, excedenteCpf, marcaDoValor, valorConfirmavel, vistoriaPct, confirmacaoValida, donosDaEtapa, estadoMaterializado, estadoTrelloAuto, etapaAtualDoEstado, iniciais, itensDaEtapa, marcaDoRateio,
  concluiPorDaEtapa, podeAgirNaEtapa, podeConcluir, prazoDaEtapa, rateioDoCadastro, situacao, somarDiasUteis, totalDoRateio, veObra,
  type EntradaItens, type EstadoJornada, type FormaPagamento, type MotivoEspera, type PapelGerado, type PrivadoJornada, type Situacao, type TipoFinanciamento, type TipoPapel,
} from '../services/gerador/jornadaSolar';
import {
  ErroJornada, ehRecusa, lerJornadaComVersao, lerPrivadoJornada, lerTodasJornadas, mudarJornada, mudarPrivadoJornada,
  MAX_NOTA, MAX_PRAZO, type Recusa,
} from '../services/gerador/jornadaSolarBanco';
import { lerObraComVersao, lerObraPrivada, lerTodasObras, mudarObra, mudarObraPrivada } from '../services/gerador/jornadaObraBanco';
import { MOTIVO_TERMO_MAX, MOTIVO_TERMO_MIN, gravarComRetentativa, motivoDoTermo, rotulosPendentes, ultimaLiberacao, liberacoesDe } from '../services/gerador/jornadaLiberacao';
import { gerarRelatorioFinal } from './geradorJornadaRelatorioFinal';
import { mountJornadaLerTudo } from './geradorJornadaLerTudo';
import { podeLerTudo } from '../services/gerador/leituraGravacao';
import { SEM_LEITURA, leituraDaObra } from '../services/gerador/leituraPendente';
import { kitVendido, lerRelatorioFinal, textoDoKit } from '../services/gerador/relatorioFinal';
import { equipamentoFinal } from '../services/gerador/equipamentoFinal';
import { MSG_POTENCIA_PLACAS, aplicarPatchKit, campoInvalidoDoKit, faltaPotencia, kitEfetivo, kitIgual, lerPatchKit } from '../services/gerador/kitEditado';
import { gravarPapel, hashDaEntrada, estaDesatualizado, lerPapel, papelGrande } from '../services/gerador/papelGuardado';
import { lerAjustes, lerResumoDoDinheiro } from '../services/gerador/jornadaDinheiroBanco';
import { podeVerValorDaObra } from '../services/gerador/jornadaDinheiro';
import { CAMPOS_CONTRATO, bancoSemValor, etapaAtualCompleta, obraMaterializada, type CompraObra, type ContratoObra, type DocumentoCompra, type EstadoObra, type ItemCompra } from '../services/gerador/jornadaObra';
import { situacaoObra } from '../services/gerador/jornadaObra';

// ─────────────────────────────────────────────────────────────────────────────
// JORNADA DA OBRA SOLAR, FASE 1 (05/11/2026). Montada dentro de /gerador por `mountJornadaSolar`. Todas as rotas exigem consultor
// logado e respondem `Cache-Control: no-store`. A guarda da obra é a do card vendido (`acessoVendaSolar`): inexistente e alheio dão 404 igual.
//
//   POST  /vendas-solares/:card/vendido        marca o card como VENDIDO (único caminho) e abre a etapa 1. NUNCA dá número.
//   GET   /jornada-solar/lista                 a lista de Clientes
//   GET   /jornada-solar/obra/:card            a obra (etapas 1 a 3)
//   PUT   /jornada-solar/obra/:card/venda      valor, forma de pagamento, prazo e nota (JSON privado)
//   POST  /jornada-solar/obra/:card/proposta   liga a proposta aceita
//   PATCH /jornada-solar/obra/:card            excedente, engenheiro, protocolo e rateio conferido
//   POST  /jornada-solar/obra/:card/etapa      conclui a etapa da vez
//   POST  /jornada-solar/obra/:card/esperar    "Esperando" (ou volta a cobrar)
//   POST  /jornada-solar/obra/:card/cancelar   e /descancelar
//   POST  /jornada-solar/obra/:card/papel      contrato, procuração e recibo da SolarDoc (emitente AIOROS LTDA)
//   POST  /jornada-solar/obra/:card/numero     "Tentar o número de novo"
//
// Nenhuma mensagem sai daqui (nada de WhatsApp, Instagram nem e-mail). Nenhum log leva nome, telefone, valor ou texto: só o código.
// O estado mora em `system_state` (`jornada_solar:<card>`, assinado); dinheiro e texto livre, no JSON privado do bucket.
// ─────────────────────────────────────────────────────────────────────────────

const MSG_PEDIDO = 'Pedido inválido.';
const MSG_LER = 'Não consegui ler os dados agora. Tente de novo em instantes.';
const MSG_GRAVAR = 'Não consegui gravar agora. Tente de novo.';
const MSG_NAO_ACHEI = 'Venda não encontrada.';

const logErro = (que: string, err: unknown): void =>
  console.error(`[jornada-solar] ${que}`, (err as { codigo?: unknown } | null)?.codigo ?? 'interno');

/** Responde o erro de uma rota. Conflito de gravação (`ocupado`) é 409 com `tentarDeNovo`; banco e segredo, 503. */
/** Compara a lista de formas de pagamento pelo conteúdo, sem depender da ordem das chaves de cada item (a ordem dos itens conta). `obs` ausente = ''. */
function pagamentoIgual(a: unknown, b: unknown): boolean {
  const norm = (l: unknown): unknown => (Array.isArray(l) ? l.map((p) => (p && typeof p === 'object' ? { ...(p as Record<string, unknown>), obs: (p as Record<string, unknown>).obs ?? '' } : p)) : l);
  return isDeepStrictEqual(norm(a), norm(b));
}

function falhou(res: Response, que: string, err: unknown, leitura = false): void {
  logErro(que, err);
  if ((err instanceof ErroJornada && err.codigo === 'ocupado') || (err instanceof ErroCadastro && err.codigo === 'ocupado')) {
    res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: 'Outra pessoa estava gravando agora. Tente de novo.' });
    return;
  }
  if (err instanceof ErroJornada || err instanceof ErroCadastro || err instanceof ErroHub || err instanceof ErroDocs) {
    res.status(503).json({ ok: false, error: leitura ? MSG_LER : MSG_GRAVAR });
    return;
  }
  res.status(500).json({ ok: false, error: leitura ? MSG_LER : MSG_GRAVAR });
}

const corpoDe = (req: Request): Record<string, unknown> | null => {
  const b = req.body === undefined || req.body === null ? {} : req.body;
  return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
};
const quem = (req: Request): { nome: string; socio: boolean; adm: boolean } => {
  const nome = String((req as any).consultor?.nome || '').trim().toLowerCase();
  return { nome, socio: ehSocio(nome), adm: ehAdm(nome) };
};
const hojeDeBrasilia = (): string => diaDeBrasilia(Date.now());
/** Texto livre: sem caractere de controle (a quebra de linha vale só quando `multilinha`). */
const textoLimpo = (v: unknown, max: number, multilinha = false): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (t.length > max) return null;
  return (multilinha ? /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/).test(t) ? null : t;
};
const reaisBR = (centavos: number): string =>
  (centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBR = (iso: string): string => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');

// ── A guarda da obra ──────────────────────────────────────────────────────────────────────────────────────────────

interface Guarda { nome: string; socio: boolean; adm: boolean; card: CardVendido; id: number; ctx: Ctx }

/** `escrita`: rota que grava. Venda finalizada abre só para leitura: a checagem vem antes de qualquer `mudarJornada` (que materializaria estado). */
async function guardaObra(req: Request, res: Response, escrita = false): Promise<Guarda | null> {
  const { nome, socio, adm } = quem(req);
  const id = codigoDeRota('vendasolar', req.params.card);
  if (!id) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return null; }
  try {
    const card = await acessoVendaSolar(nome, socio, Number(id));
    if (!card) { res.status(404).json({ ok: false, error: MSG_NAO_ACHEI }); return null; }
    if (escrita && await obraFinalizada(Number(id))) { res.status(409).json({ ok: false, precisa: 'finalizada', error: MSG_FINALIZADA }); return null; }
    const ctx: Ctx = { linha: 'vendasolar', codigo: String(card.id), nome, socio, cliente: String(card.cliente_nome ?? ''), card };
    return { nome, socio, adm, card, id: Number(id), ctx };
  } catch (err) {
    falhou(res, 'posse falhou', err, true);
    return null;
  }
}

// ── O que se lê de uma obra ───────────────────────────────────────────────────────────────────────────────────────────

type ObraPrivadaVistoria = NonNullable<Awaited<ReturnType<typeof lerObraPrivada>>>['vistoria'];
type ObraPrivadaBanco = NonNullable<Awaited<ReturnType<typeof lerObraPrivada>>>['banco'];

interface Leitura {
  /** `versao` da linha da jornada: null = a linha NÃO existe no banco (obra antiga). Linha com estado inválido tem versão, então não é null. */
  jornadaVersao: string | null;
  lig: Ligacao;
  estado: EstadoJornada | null;
  /** Fase 2: o estado das etapas 4 a 8 (`jornada_obra:<card>`). */
  obraEstado: EstadoObra | null;
  privado: PrivadoJornada | null;
  cad: Cadastro;
  /** Os slots do card MAIS os do dossiê da proposta ligada. */
  slots: Set<string>;
  /** Só os slots do próprio card (o número nasce dos papéis anexados AQUI). */
  slotsDoCard: Set<string>;
  /** Os arquivos do próprio card (a leitura por IA dos pendentes olha por id). */
  arquivos: ArquivoDoc[];
  /** Os links do endereço do próprio card (no lugar do arquivo; hoje só o `kmz`). O slot com link já está em `slots` e `slotsDoCard`. */
  links: Record<string, LinkDoc>;
  /** Preencher: o depósito de cada slot que não está no card. */
  origem: Map<string, 'dossie' | 'planilha'>;
  tem_cartao: boolean;
  /** O espelho do cartão do Trello (checklist e anexos importados); null quando o registro não pôde ser lido. */
  homolog: RegistroHomolog | null;
  proposta: Awaited<ReturnType<typeof lerProposta>>;
  /** O kit da proposta ligada e a obra privada (vistoria e proposta de banco): só lidos quando `comProposta`. */
  equip: EquipamentoProposta | null;
  obra: { vistoria: ObraPrivadaVistoria; banco: ObraPrivadaBanco; versoes: Record<string, number>; itens: ItemCompra[]; documentos: DocumentoCompra[]; compras: CompraObra[]; serie: string } | null;
}

async function ler(g: Guarda, comProposta = true): Promise<Leitura> {
  const [{ lig }, { estado, versao: jornadaVersao }, privado, cad, docs, dv, { estado: obraEstado }, homolog] = await Promise.all([
    lerLigacao(g.id), lerJornadaComVersao(g.id), lerPrivadoJornada(g.id).catch((e) => { logErro('privado', e); return null; }),
    lerCadastroVisto(g.id, 'vendasolar'), lerDocs(g.ctx), dossieDaVendaSolar(g.ctx, 0, false).catch((e) => { logErro('dossiê', e); return null; }),
    lerObraComVersao(g.id), lerRegistroHomolog(g.id).catch((e) => { logErro('homologação do Trello', e); return null; }),
  ]);
  const slotsDoCard = slotsDoRegistro(docs.reg);
  const slots = new Set(slotsDoCard);
  for (const a of dv?.arquivos ?? []) slots.add(a.slot);
  // Preencher: de onde veio cada slot que NÃO está no card (a etapa 1 mostra "Veio de" já no primeiro desenho, sem esperar o quadro).
  // O que a Planilha (#NNNN) já tem conta no portão da etapa 1. `slotsDoCard` não muda.
  const origem = new Map<string, 'dossie' | 'planilha'>();
  for (const a of dv?.arquivos ?? []) if (!slotsDoCard.has(a.slot)) origem.set(a.slot, 'dossie');
  for (const a of await arquivosDaPlanilha(g.ctx, lig.venda)) { if (!slots.has(a.slot)) origem.set(a.slot, 'planilha'); slots.add(a.slot); }
  const proposta = comProposta && lig.proposta ? await lerProposta(lig.proposta).catch((e) => { logErro('proposta', e); return null; }) : null;
  const equip = proposta ? equipamentoDaProposta({ qtd_placas: proposta.qtd_placas, inversor: proposta.inversor, qtd_inversor: proposta.qtd_inversor, dados: proposta.dados }) : null;
  const op = comProposta ? await lerObraPrivada(g.id).catch((e) => { logErro('obra privada', e); return null; }) : null;
  return { lig, estado, jornadaVersao, obraEstado, privado, cad, slots, slotsDoCard, arquivos: docs.reg.arquivos, links: docs.reg.links ?? {}, origem, tem_cartao: !!lig.trello_card, homolog, proposta, equip, obra: op ? { vistoria: op.vistoria, banco: op.banco, versoes: op.versoes, itens: op.compra.itens, documentos: op.compra.documentos, compras: op.compra.compras, serie: op.entrega.monitoramento.serie } : null };
}

/**
 * Preencher (06/11/2026): os arquivos que a Planilha de clientes já tem para esta venda (linha `solar`, pelo #NNNN da ligação), com o slot da venda
 * solar (o mesmo mapa do dossiê: documento, conta de luz e as 4 fotos). Contrato e procuração NÃO entram: o número nasce só dos papéis do card.
 * Falha de leitura = nenhum (o portão segue com o card e o dossiê).
 */
export async function arquivosDaPlanilha(ctx: Ctx, venda: string | null): Promise<Array<{ slot: string; em: string; caminho: string }>> {
  const codigo = venda ? codigoDeRota('solar', venda) : null;
  if (!codigo) return [];
  try {
    const { reg } = await lerDocs({ ...ctx, linha: 'solar', codigo });
    return reg.arquivos.flatMap((a) => {
      const slot = SLOT_DO_DOSSIE_NA_VENDASOLAR[a.slot];
      return slot ? [{ slot, em: a.em, caminho: a.caminho }] : [];
    });
  } catch (err) { logErro('arquivos da planilha', err); return []; }
}

/** De onde veio o dado do cadastro: a fonte gravada com ele. */
function origemDoCampo(cad: Cadastro, campo: string): 'ia' | 'manual' | 'card' | 'proposta' | null {
  const g = (cad.campos as Record<string, { valor?: string; fonte?: string } | undefined>)[campo];
  if (!g || !String(g.valor ?? '').trim()) return null;
  return g.fonte === 'ia' ? 'ia' : g.fonte === 'ficha' ? 'card' : 'manual';
}

/** O item (slot) do documento de onde a IA leu o dado do cadastro; null quando o dado é manual, da ficha ou não existe. */
function docDoCampo(cad: Cadastro, campo: string): string | null {
  const g = (cad.campos as Record<string, { valor?: string; fonte?: string; doc?: string } | undefined>)[campo];
  return g && String(g.valor ?? '').trim() && g.fonte === 'ia' && g.doc ? g.doc : null;
}

/** Os dados do bloco `cliente` da etapa 1 que mostram de onde vieram: a chave da tela -> o campo do cadastro. */
const CAMPOS_COM_ORIGEM = [
  ['nome', 'nome'], ['telefone', 'telefone'], ['endereco', 'endereco'], ['endereco_ponto', 'endereco_ponto'], ['email', 'email'], ['cpf', 'cpf_cnpj'],
  ['rg', 'rg_ie'], ['nascimento', 'nascimento'], ['estado_civil', 'estado_civil'], ['profissao', 'profissao'],
  ['unidade_consumidora', 'unidade_consumidora'], ['concessionaria', 'concessionaria'], ['titular_conta', 'titular_conta'],
  ['uc_classe', 'uc_classe'], ['consumo_medio_kwh', 'consumo_medio_kwh'],
] as const;

/** De onde veio o valor, o pagamento e o prazo da venda: 'ia' (lido de contrato ou orçamento, com o item do documento) ou 'manual'. Vazio = null. Só sai com o dinheiro. */
function vendaOrigem(v: PrivadoJornada['venda']): Record<'valor' | 'pagamento' | 'prazo', { fonte: 'ia' | 'manual' | 'proposta'; doc: string | null } | null> {
  const de = (tem: boolean, k: 'valor' | 'pagamento' | 'prazo') => (!tem ? null : v?.ia?.[k] ? { fonte: 'ia' as const, doc: v.ia[k] as string } : { fonte: 'manual' as const, doc: null });
  return { valor: de((v?.valor_centavos ?? 0) > 0, 'valor'), pagamento: de(!!v?.pagamento.length, 'pagamento'), prazo: de(!!v?.prazo_prometido.trim(), 'prazo') };
}

/** A venda sem o dinheiro: fica o que a tela usa de quem não vê valor (prazo, kit e quem combinou, quando). */
function vendaSemDinheiro(v: PrivadoJornada['venda']): Record<string, unknown> | null {
  return v ? { prazo_prometido: v.prazo_prometido, kit_confirmado: v.kit_confirmado, combinado_por: v.combinado_por, combinado_em: v.combinado_em, ...(v.kit ? { kit: v.kit } : {}) } : null;
}

const vendedorDe = (card: CardVendido, estado: EstadoJornada | null): string => nomeSimples(card.vendedor_nome) || estado?.vendedor || '';

interface Posicao { trilho: 'jornada' | 'deduzida' | 'sem_trilho'; etapa: number | null; posvenda: boolean }
function posicaoDe(l: Leitura, planilhaEtapa?: string, planilhaFora?: boolean): Posicao {
  if (l.estado || l.obraEstado) { const etapa = etapaAtualCompleta(l.estado, l.obraEstado, null); return { trilho: 'jornada', etapa, posvenda: etapa === 9 }; }
  const d = deduzirEtapa({ temNumero: !!l.lig.venda, slots: l.slots, planilha: planilhaEtapa, planilhaFora });
  return { trilho: d.trilho, etapa: d.etapa, posvenda: d.posvenda };
}

type EstadoNumero = 'tem' | 'cancelada' | 'falta_papeis' | 'falhou' | 'confirmar' | 'pronto';
function estadoDoNumero(l: Leitura): EstadoNumero {
  if (l.lig.venda) return 'tem';
  if (l.estado?.cancelada) return 'cancelada';
  const par = l.slotsDoCard.has('contrato_assinado') && l.slotsDoCard.has('procuracao');
  if (par && l.estado?.numero.falha === 'confirmar') return 'confirmar';
  if (par && l.estado?.numero.falha) return 'falhou';
  return par ? 'pronto' : 'falta_papeis';
}

function podeDe(g: Guarda, l: Leitura, pos: Posicao) {
  const vend = vendedorDe(g.card, l.estado);
  const ehVend = !!vend && g.nome === vend;
  const giov = g.nome === 'giovanna';
  const cancelada = !!l.estado?.cancelada;
  const etapa = pos.etapa;
  const e1Aberta = l.estado ? !l.estado.etapas[1].concluida_em : pos.etapa === 1;
  const e1Feita = !!l.estado?.etapas[1].concluida_em || (pos.trilho !== 'jornada' && pos.etapa !== null && pos.etapa > 1);
  // O kit se confirma (PUT /venda) até a etapa 3 concluir. O excedente, os pedidos e as confirmações valem com a etapa 1 aberta (vendedor, Giovanna e ADM);
  // com ela concluída e GRAVADA no estado, só Giovanna e ADM completam o que ficou pendente. Conclusão só deduzida (sem estado) não vale: o POST
  // e o PATCH leem a posição sem a planilha e gravariam um estado novo na etapa 3, voltando a obra.
  const e1Gravada = !!l.estado?.etapas[1].concluida_em;
  const e3Aberta = l.estado ? !l.estado.etapas[3].concluida_em : pos.etapa !== null && pos.etapa <= 3;
  const no123 = etapa !== null && etapa >= 1 && etapa <= 3;
  const par = l.slotsDoCard.has('contrato_assinado') && l.slotsDoCard.has('procuracao');
  const nEstado = estadoDoNumero(l);
  return {
    concluir: !cancelada && no123 && podeConcluir(g.nome, etapa as number, vend) ? [etapa as number] : [],
    cancelar: !cancelada && (g.adm || (!l.lig.venda && (ehVend || giov))),
    descancelar: cancelada && g.adm,
    esperar: !cancelada && no123 && podeAgirNaEtapa(g.nome, etapa as number, vend),
    // "Ler tudo": a IA lê todos os documentos do card e completa o cadastro e os dados da venda (só o que está vazio). Quem vendeu, a Giovanna e o ADM.
    ler_tudo: podeLerTudo(g, vend, cancelada),
    editar_venda: !cancelada && (e1Aberta ? (ehVend || giov || g.adm) : (e1Feita && (giov || g.adm))),
    gerar_papeis: !cancelada && !l.obraEstado?.fechada && (giov || ehVend || g.adm),
    // Excedente, financiamento e pedidos: com a etapa 1 aberta, vendedor, Giovanna e ADM; com ela concluída, só Giovanna e ADM completam o que ficou pendente (só grava o dado, não reabre a etapa).
    marcar_excedente: !cancelada && !l.obraEstado?.fechada && (e1Aberta ? (ehVend || giov || g.adm) : (e1Gravada && (giov || g.adm))),
    // Confirmar dados, ticar pedidos ao cliente e responder o financiamento: a mesma regra de `marcar_excedente`.
    confirmar: !cancelada && !l.obraEstado?.fechada && (e1Aberta ? (ehVend || giov || g.adm) : (e1Gravada && (giov || g.adm))),
    // O relatório final em PDF: dono da obra, sócios e quem tem a etapa de qualquer obra.
    relatorio_final: !cancelada && (ehVend || g.adm || DONOS_FIXOS.has(g.nome)),
    // Confirmar o kit (etapa 3): as mesmas pessoas de `editar_venda` (a regra de quem mexe na venda não muda), enquanto a etapa 3 não conclui.
    confirmar_kit: !cancelada && !l.obraEstado?.fechada && e3Aberta && ((e1Aberta && ehVend) || giov || g.adm),
    etapa3: !cancelada && (g.nome === 'thiago' || giov || g.adm) && etapa === 3,
    numero: !cancelada && (giov || ehVend || g.adm) && par && !l.lig.venda,
    numero_novo: g.adm && nEstado === 'confirmar',
    ligar_proposta: !cancelada && (ehVend || g.adm) && e1Aberta,
  };
}

/**
 * A trava de confirmação do Gerar (contrato e procuração) vale para a obra? A ÚNICA regra: vale sempre, menos para a obra antiga cuja linha da jornada
 * NÃO existe no banco (ninguém consegue confirmar nela: `pode.confirmar` exige o estado gravado). Linha que existe com estado nulo ou assinatura inválida
 * continua com a trava. O GET manda isto em `pode.trava_confirmacao` e o POST /papel usa a mesma função.
 */
const travaConfirmacaoVale = (l: Leitura): boolean => l.jornadaVersao !== null;

/** O `base()` da materialização para esta leitura (SPEC 3.6). */
const baseDe = (g: Guarda, l: Leitura) => baseDaJornada(g.card, l.slots, l.lig);

const entradaDe = (l: Leitura, estado: EstadoJornada | null): EntradaItens =>
  ({ lig: l.lig, slots: l.slots, cad: l.cad, privado: l.privado, estado, equip: l.equip, obra: l.obra, homolog: l.homolog, papelDesatualizado: desatualizadosDe(l, estado) });

// ── Rota 1 · Vendido ──────────────────────────────────────────────────────────────────────────────────────────────────

const linhaDoHistorico = (nome: string, statusAntes: string): string => {
  const f = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  const p = (t: string): string => f.find((x) => x.type === t)?.value ?? '00';
  const nomeBonito = nome ? nome.charAt(0).toUpperCase() + nome.slice(1) : 'Equipe';
  return `[${p('day')}/${p('month')} ${p('hour')}h${p('minute')} · ${nomeBonito}] 🏷️ Status: ${String(statusAntes || 'sem status').toUpperCase().replace(/_/g, ' ')} → VENDIDO.`;
};

const MSG_JORNADA_NAO_ABRIU = 'A venda foi marcada como vendida, mas a jornada não abriu agora. Avise o administrador para abrir a etapa 1.';

async function rotaVendido(req: Request, res: Response): Promise<void> {
  const { nome, socio, adm } = quem(req);
  const id = codigoDeRota('vendasolar', req.params.card);
  if (!id) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  const b = corpoDe(req);
  if (!b) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  let linhaPedida: string | null = null;
  if (b.linha !== undefined) {
    const t = typeof b.linha === 'string' ? b.linha.trim() : '';
    if (!t || t.length > 400 || /[\r\n\u0000-\u001f]/.test(t) || !t.startsWith('[')) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    linhaPedida = t;
  }
  try {
    const card = (await lerCardsPorIds([Number(id)])).get(Number(id));
    if (card && ehOrigemEletroposto(card.created_by)) { res.status(409).json({ ok: false, precisa: 'eletroposto', error: 'Card de eletroposto não passa por aqui.' }); return; }
    const vendedor = String(card?.vendedor_nome ?? '');
    const pode = !!card && String(card.status ?? '').toLowerCase() !== 'cancelado'
      && (socio || adm || DONOS_FIXOS.has(nome) || podeVer(nome, vendedor) || !vendedor.trim());
    if (!card || !pode) { res.status(404).json({ ok: false, error: 'Card não encontrado.' }); return; }
    if (String(card.status ?? '').toLowerCase() === 'fechou') { res.json({ ok: true, ja_vendido: true, status: 'fechou' }); return; }

    // O status e o histórico, com a chave de serviço, só se o status continua o lido (zero linhas = mudou no meio: relê uma vez).
    let gravado: string | null = null;
    for (let t = 0; t < 2 && gravado === null; t++) {
      const { data: atual, error: eLer } = await supabaseGerador.from('agendamentos').select('status, historico').eq('id', Number(id)).maybeSingle();
      if (eLer || !atual) throw new ErroHub('card');
      const statusLido = String((atual as { status?: unknown }).status ?? '');
      if (statusLido.toLowerCase() === 'fechou') { res.json({ ok: true, ja_vendido: true, status: 'fechou' }); return; }
      const histAtual = String((atual as { historico?: unknown }).historico ?? '');
      const linha = linhaPedida ?? linhaDoHistorico(nome, statusLido);
      const novoHist = histAtual ? `${linha}\n\n${histAtual}` : linha;
      const { data: tocou, error: eGrava } = await supabaseGerador.from('agendamentos')
        .update({ status: 'fechou', historico: novoHist }).eq('id', Number(id)).eq('status', statusLido).select('id');
      if (eGrava) throw new ErroHub('gravar');
      if (Array.isArray(tocou) && tocou.length > 0) gravado = novoHist;
    }
    if (gravado === null) { res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: 'O card mudou agora. Tente de novo.' }); return; }

    // A data da venda mudou agora: a conta de "finalizada" não pode usar a que estava guardada em memória.
    esquecerDataDoVendido(Number(id));
    // A etapa 1. Falha aqui não desfaz o status, mas AVISA quem clicou (`aviso`): a venda nova sem estado dependeria da data do card para não virar finalizada.
    let jornada = false;
    let aviso: string | undefined;
    try {
      const agora = new Date().toISOString();
      const novo = (): EstadoJornada => ({
        ...estadoMaterializado(Number(id), vendedor, 1, agora), origem: 'vendido', vendido_em: agora, vendido_por: nome,
        historico: [{ em: agora, por: nome, acao: 'vendido', etapa: 1 }],
      });
      const r = await mudarJornada(Number(id), novo, (e) => e);
      jornada = !ehRecusa(r);
      if (!jornada) { logErro('abrir a etapa 1', { codigo: `recusa_${String((r as { recusa?: unknown }).recusa ?? 'desconhecida')}` }); aviso = MSG_JORNADA_NAO_ABRIU; }
    } catch (err) { logErro('abrir a etapa 1', err); aviso = MSG_JORNADA_NAO_ABRIU; }
    res.json({ ok: true, status: 'fechou', historico: gravado, jornada, ...(aviso ? { aviso } : {}) });
  } catch (err) {
    falhou(res, 'vendido', err);
  }
}

// ── Rota 2 · A lista ──────────────────────────────────────────────────────────────────────────────────────────────────

async function rotaLista(req: Request, res: Response): Promise<void> {
  const { nome, socio, adm } = quem(req);
  const hoje = hojeDeBrasilia();
  try {
    const porPlanilha = planilha(false).then(async (p) => (await comSobrescritas(p.dados.obras)).map((o) => montarObra(o, hojeBRT(new Date()))))
      .catch((e) => { logErro('planilha', e); return null; });
    const [obrasPl, cards, ligs, jornadas, obras, resumoDinheiro, corte] = await Promise.all([
      porPlanilha, lerCardsSolarVendidos(), lerTodasLigacoes(), lerTodasJornadas(), lerTodasObras(),
      adm ? lerResumoDoDinheiro().catch((e) => { logErro('resumo do dinheiro', e); return null; }) : Promise.resolve(null),
      lerCorte(),
    ]);
    const plPorCodigo = new Map<string, ObraMontada>();
    for (const o of obrasPl ?? []) plPorCodigo.set(codigoCanonico(o.codigo), o);

    // Venda finalizada não lê slot nenhum (não deduz etapa e não tem "Número pendente"). Quem ainda precisa: sem estado ativo (para deduzir) e com estado mas sem número.
    const contextoDe = await lerContextoDasVendas(cards.map((c) => c.id), jornadas, corte);
    const finalizadaDoCard = (id: number): boolean => ehFinalizada(jornadas.get(id) ?? null, obras.get(id) ?? null, corte, contextoDe(id));
    const precisaSlots = cards.filter((c) => !finalizadaDoCard(c.id) && (!jornadas.has(c.id) || !ligs.get(c.id)?.venda)).map((c) => c.id);
    const slotsPorCard = await lerSlotsDosCards(precisaSlots);

    interface Linha {
      chave: string; card: number | null; codigo: string | null; cliente: string; cidade: string; vendida_em: string; consultor: string;
      grupo: 'ativas' | 'posvenda' | 'canceladas' | 'finalizadas'; trilho: string; etapa: { n: number; nome: string } | null;
      dono: { nome: string; iniciais: string } | null; situacao: Situacao; minha: boolean; numero_pendente: string | null;
      cancelada: { em: string; por: string; motivo: string } | null; dinheiro: string | null; finalizada: boolean;
    }
    const linhas: Linha[] = [];
    const usadas = new Set<string>();
    for (const c of cards) {
      const lig = ligs.get(c.id);
      const codigo = lig?.venda ?? null;
      const pl = codigo ? plPorCodigo.get(codigoCanonico(codigo)) : undefined;
      if (codigo) usadas.add(codigoCanonico(codigo));
      const vendedor = String(c.vendedor_nome ?? '');
      const viaPlanilha = !!pl && lig?.por !== POR_GERADOR && veObra(nome, pl.consultor);
      if (!veObra(nome, vendedor) && !viaPlanilha) continue;
      const estado = jornadas.get(c.id) ?? null;
      if (finalizadaDoCard(c.id)) {
        // Finalizada: fora da cobrança, do "É sua" e da "Minha fila"; sem etapa, sem dono e sem número novo (sem número continua com "*").
        linhas.push({
          chave: `c:${c.id}`, card: c.id, codigo, cliente: String(c.cliente_nome ?? ''), cidade: String(c.cidade ?? ''),
          vendida_em: estado?.vendido_em ? diaDeBrasilia(estado.vendido_em) : (pl?.vendaEm ?? (c.quando ? diaDeBrasilia(c.quando) : (c.created_at ? diaDeBrasilia(c.created_at) : ''))),
          consultor: nomeSimples(vendedor) || estado?.vendedor || '', grupo: 'finalizadas', trilho: 'finalizada', etapa: null, dono: null,
          situacao: { tipo: 'sem_prazo', texto: 'Finalizada' }, minha: false, numero_pendente: null, cancelada: null,
          dinheiro: adm ? (pl?.recebimento === 'quitado' ? 'Quitada' : pl?.recebimento === 'nao_quitado' ? `A receber R$ ${reaisBR(Math.round(pl.valores.aReceber * 100))}` : 'Sem registro') : null,
          finalizada: true,
        });
        continue;
      }
      const slots = slotsPorCard.get(c.id) ?? new Set<string>();
      let trilho: string; let etapa: number | null; let posvenda = false;
      const obraDoCard = obras.get(c.id) ?? null;
      if (estado) { trilho = 'jornada'; etapa = etapaAtualCompleta(estado, obraDoCard, null); } else {
        const d = deduzirEtapa({ temNumero: !!codigo, slots, planilha: pl?.etapaAtual, planilhaFora: obrasPl === null });
        trilho = d.trilho; etapa = d.etapa; posvenda = d.posvenda;
      }
      const vend = nomeSimples(vendedor) || estado?.vendedor || '';
      const donos = etapa ? donosDaEtapa(etapa, vend) : [];
      const grupo = estado?.cancelada ? 'canceladas' : (posvenda || etapa === 9 ? 'posvenda' : 'ativas');
      let sit: Situacao;
      if (trilho === 'jornada' && etapa) sit = etapa >= 4 && etapa <= 8 ? situacaoObra(etapa, estado, obraDoCard, hoje) : situacao(etapa, estado, hoje);
      else if (trilho === 'deduzida') sit = { tipo: 'sem_prazo', texto: 'Sem prazo: venda de antes da Jornada' };
      else sit = { tipo: 'sem_prazo', texto: 'Não é cobrada' };
      const minha = grupo === 'ativas' && !!etapa && etapa <= 8 && (trilho === 'jornada' || trilho === 'deduzida') && donos.includes(nome);
      let pendente: string | null = null;
      if (adm && !codigo && !estado?.cancelada) {
        const par = slots.has('contrato_assinado') && slots.has('procuracao');
        if (estado?.numero.falha === 'confirmar') pendente = 'confirmar';
        else if (estado?.numero.falha) pendente = 'falhou';
        else if (par) pendente = 'pronto';
      }
      let dinheiro: string | null = null;
      if (adm) {
        if (pl?.recebimento === 'quitado') dinheiro = 'Quitada';
        else if (pl?.recebimento === 'nao_quitado') dinheiro = `A receber R$ ${reaisBR(Math.round(pl.valores.aReceber * 100))}`;
        else if (estado) dinheiro = estado.etapas[2].concluida_em ? 'Contrato assinado' : 'Antes do contrato';
        else dinheiro = 'Sem registro';
      }
      const vendida = estado?.vendido_em ? diaDeBrasilia(estado.vendido_em)
        : (pl?.vendaEm ?? (c.quando ? diaDeBrasilia(c.quando) : (c.created_at ? diaDeBrasilia(c.created_at) : '')));
      linhas.push({
        chave: `c:${c.id}`, card: c.id, codigo, cliente: String(c.cliente_nome ?? ''), cidade: String(c.cidade ?? ''), vendida_em: vendida,
        consultor: vend, grupo, trilho, etapa: etapa ? { n: etapa, nome: NOMES_ETAPA[etapa] } : null,
        dono: donos[0] ? { nome: donos[0], iniciais: iniciais(donos[0]) } : null, situacao: sit, minha, numero_pendente: pendente,
        cancelada: estado?.cancelada ? { em: estado.cancelada.em, por: estado.cancelada.por, motivo: '' } : null, dinheiro, finalizada: false,
      });
    }
    // As linhas da planilha que nenhum card usa.
    for (const [cod, o] of plPorCodigo) {
      if (usadas.has(cod) || !veObra(nome, o.consultor)) continue;
      linhas.push({
        chave: `p:${o.codigo}`, card: null, codigo: o.codigo, cliente: o.cliente, cidade: [o.cidade, o.uf].filter(Boolean).join(' - '),
        vendida_em: o.vendaEm ?? '', consultor: nomeSimples(o.consultor), grupo: 'finalizadas', trilho: 'planilha',
        etapa: null, dono: null, situacao: { tipo: 'sem_prazo', texto: 'Finalizada' },
        minha: false, numero_pendente: null, cancelada: null, finalizada: true,
        dinheiro: adm ? (o.recebimento === 'quitado' ? 'Quitada' : o.recebimento === 'nao_quitado' ? `A receber R$ ${reaisBR(Math.round(o.valores.aReceber * 100))}` : 'Sem registro') : null,
      });
    }
    // O dinheiro do ADM, do livro: Recebido, A receber, Gasto e Saldo. O "a receber" usa o valor vendido do JSON privado, lido só das ativas que
    // têm resumo (até 60 obras). Passou de 60, a linha sai sem o "A receber".
    if (adm && resumoDinheiro) {
      const comResumo = linhas.filter((l) => l.card !== null && l.grupo === 'ativas' && resumoDinheiro.has(l.card as number));
      const valores = new Map<number, number | null>();
      await Promise.all(comResumo.slice(0, 60).map(async (l) => {
        try { valores.set(l.card as number, (await lerPrivadoJornada(l.card as number))?.venda?.valor_centavos ?? null); } catch (err) { logErro('valor vendido', err); valores.set(l.card as number, null); }
      }));
      for (const l of linhas) {
        const r = l.card !== null ? resumoDinheiro.get(l.card) : undefined;
        if (!r) continue;
        const venda = valores.get(l.card as number);
        const partes = [`Recebido R$ ${reaisBR(r.recebido)}`];
        if (venda !== undefined && venda !== null && venda > 0) partes.push(`A receber R$ ${reaisBR(Math.max(0, venda - r.recebido))}`);
        partes.push(`Gasto R$ ${reaisBR(r.gasto)}`, `Saldo R$ ${reaisBR(r.recebido - r.gasto - r.retirada)}`);
        l.dinheiro = partes.join(' · ');
      }
    }
    // O motivo das canceladas (até 30), do JSON privado.
    const canceladas = linhas.filter((l) => l.grupo === 'canceladas' && l.card !== null).slice(0, 30);
    await Promise.all(canceladas.map(async (l) => {
      try { const p = await lerPrivadoJornada(l.card as number); if (l.cancelada) l.cancelada.motivo = p?.cancelamento?.motivo ?? ''; } catch (err) { logErro('motivo', err); }
    }));
    linhas.sort((a, b) => (b.vendida_em > a.vendida_em ? 1 : b.vendida_em < a.vendida_em ? -1 : 0)
      || ((b.card ?? -1) - (a.card ?? -1)));
    const atrasadas = linhas.filter((l) => l.grupo === 'ativas' && l.trilho === 'jornada' && (l.situacao.tipo === 'atrasada' || l.situacao.tipo === 'travada')).length;
    res.json({
      ok: true, hoje,
      eu: { nome, adm, vePorConsultor: adm || socio || DONOS_FIXOS.has(nome) },
      fonte: { planilha: obrasPl !== null },
      contagem: {
        ativas: linhas.filter((l) => l.grupo === 'ativas').length, posvenda: linhas.filter((l) => l.grupo === 'posvenda').length,
        canceladas: linhas.filter((l) => l.grupo === 'canceladas').length, finalizadas: linhas.filter((l) => l.grupo === 'finalizadas').length, atrasadas, minha: linhas.filter((l) => l.minha).length,
      },
      linhas,
    });
  } catch (err) {
    falhou(res, 'lista', err, true);
  }
}

// ── Rota 3 · A obra ───────────────────────────────────────────────────────────────────────────────────────────────────

export const RE_CODIGO_PROPOSTA = /^[A-Za-z0-9._-]{1,40}$/;

async function candidatasDaObra(g: Guarda, l: Leitura, todas: ReadonlyMap<number, Ligacao>) {
  const desde = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const alvoNome = normalizarNome(String(g.card.cliente_nome ?? ''));
  const saida: Array<{ codigo: string; cliente: string; cidade: string; kwp: number | null; data: string; vendido: boolean }> = [];
  for (let de = 0; de < 5000 && saida.length < 8; de += 1000) {
    const { data, error } = await supabaseGerador.from('propostas')
      .select('codigo, cliente_nome, cliente_cidade, kwp, created_at, consultor_nome, tipo, vendido, tel:dados->>telefoneDigitos, tel2:dados->>telefone')
      .gte('created_at', desde).order('created_at', { ascending: false }).range(de, de + 999);
    if (error) throw new ErroHub('candidatas');
    const lote = (data ?? []) as unknown as Array<Record<string, unknown>>;
    for (const r of lote) {
      const codigo = String(r.codigo ?? '');
      if (!codigo || String(r.tipo ?? 'solar').toLowerCase() === 'eletroposto') continue;
      if (!propostaDoPapel(g.nome, g.socio, String(r.consultor_nome ?? ''))) continue;
      if (quemUsa(todas, g.id, 'proposta', codigo) !== null || codigo === l.lig.proposta) continue;
      const porTel = [r.tel, r.tel2].some((t) => compararTelefones(g.card.cliente_telefone, t) !== null);
      const porNome = !!alvoNome && nomesParecidos(alvoNome, normalizarNome(String(r.cliente_nome ?? '')));
      if (!porTel && !porNome) continue;
      const kwp = Number(r.kwp);
      saida.push({
        codigo, cliente: String(r.cliente_nome ?? ''), cidade: String(r.cliente_cidade ?? ''), kwp: Number.isFinite(kwp) && kwp > 0 ? kwp : null,
        data: String(r.created_at ?? '').slice(0, 10), vendido: !!r.vendido,
      });
      if (saida.length >= 8) break;
    }
    if (lote.length < 1000) break;
  }
  return saida;
}

/**
 * Fase 2 da Jornada (06/11/2026): a etapa que a PLANILHA diz para uma venda com número e sem estado (SPEC 3.6). Planilha fora: `fora`
 * (sem trilho). Extraída da `rotaObra` para as rotas do dinheiro e das etapas 4 a 8 deduzirem do mesmo jeito.
 */
export async function etapaDaPlanilha(codigo: string): Promise<{ etapaPlanilha?: string; fora: boolean }> {
  try {
    const pl = await planilha(false);
    const o = (await comSobrescritas(pl.dados.obras)).find((x) => codigoCanonico(x.codigo) === codigoCanonico(codigo));
    return { etapaPlanilha: o ? montarObra(o, hojeBRT(new Date())).etapaAtual : undefined, fora: false };
  } catch (err) { logErro('planilha', err); return { fora: true }; }
}

const MSG_OCULTA = 'Os dados da planilha desta venda são de quem vendeu e dos sócios.';

/** A linha da planilha deste código (já com a troca de consultor da Gestão de clientes). Casa SÓ pelo código; nunca por nome nem por telefone. */
export async function linhaDaPlanilha(codigo: string | null): Promise<{ fora: boolean; achou: { bruta: ObraBruta; m: ObraMontada } | null }> {
  if (!codigo) return { fora: false, achou: null };
  try {
    const pl = await planilha(false);
    const alvo = codigoCanonico(codigo);
    const bruta = (await comSobrescritas(pl.dados.obras)).find((x) => codigoCanonico(x.codigo) === alvo);
    return { fora: false, achou: bruta ? { bruta, m: montarObra(bruta, hojeBRT(new Date())) } : null };
  } catch (err) { logErro('planilha', err); return { fora: true, achou: null }; }
}

/** O corpo de uma obra FINALIZADA: cabeçalho, bloco "Dados da planilha" (na visibilidade da Planilha de clientes) e nada que grave. */
async function corpoFinalizada(
  nome: string, adm: boolean,
  card: { id: number; cliente: string; cidade: string; vendedor: string; created_by: string; status: string } | null,
  codigo: string | null, hoje: string, extra: Record<string, unknown> = {},
) {
  const { fora, achou } = await linhaDaPlanilha(codigo);
  const bloco = achou ? dadosDaPlanilha(achou.bruta, achou.m, nome) : null;
  return {
    ok: true, finalizada: true, card, codigo, trilho: 'finalizada', etapa_atual: null, hoje,
    cancelada: null, esperando: null, pode: { trazer: adm && !!card },
    planilha: bloco ? { codigo: bloco.codigo, campos: bloco.campos } : null,
    planilha_oculta: !!achou && !bloco,
    planilha_aviso: !codigo ? 'Esta venda ainda não tem número, então não há linha na planilha para mostrar.'
      : fora ? 'Não consegui ler a planilha agora.' : !achou ? 'Este número não está na planilha.' : !bloco ? MSG_OCULTA : null,
    ...extra,
  };
}

async function rotaObra(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res);
  if (!g) return;
  try {
    const hoje = hojeDeBrasilia();
    if (await obraFinalizada(g.id)) {
      const { lig } = await lerLigacao(g.id);
      res.json(await corpoFinalizada(g.nome, g.adm, {
        id: g.id, cliente: String(g.card.cliente_nome ?? ''), cidade: String(g.card.cidade ?? ''), vendedor: nomeSimples(g.card.vendedor_nome),
        created_by: String(g.card.created_by ?? ''), status: String(g.card.status ?? ''),
      }, lig.venda, hoje));
      return;
    }
    const l = await ler(g);
    // Venda com número e sem estado: a dedução usa a linha da planilha (cache). Planilha fora = sem trilho.
    let planilhaEtapa: string | undefined; let planilhaFora = false;
    if (!l.estado && l.lig.venda) {
      const pl = await etapaDaPlanilha(l.lig.venda);
      planilhaEtapa = pl.etapaPlanilha; planilhaFora = pl.fora;
    }
    const pos = posicaoDe(l, planilhaEtapa, planilhaFora);
    const pode = podeDe(g, l, pos);
    // Quem não vê a linha da planilha (a Giovanna, por exemplo) não recebe de onde veio o arquivo: o portão conta o slot, mas a origem 'planilha' não sai.
    let origemSlots = [...l.origem];
    if (origemSlots.some(([, o]) => o === 'planilha')) {
      const pl = await linhaDaPlanilha(l.lig.venda);
      const vePlanilha = !!pl.achou && !!dadosDaPlanilha(pl.achou.bruta, pl.achou.m, g.nome);
      if (!vePlanilha) origemSlots = origemSlots.filter(([, o]) => o !== 'planilha');
    }
    const vend = vendedorDe(g.card, l.estado);
    // Dinheiro (valor, pagamento, desconto, nota, comissão e valores da proposta de banco): a regra única `podeVerValorDaObra` (a mesma da
    // rota do dinheiro). Falha ao ler os Ajustes fecha o dinheiro.
    const ajustes = await lerAjustes().then((a) => a.ajustes, (e) => { logErro('ajustes', e); return { dinheiro_aberto: false }; });
    const veValor = podeVerValorDaObra(g, ajustes, !!vend && g.nome === vend);
    const todas = pode.ligar_proposta && !l.lig.proposta ? await lerTodasLigacoes() : new Map<number, Ligacao>();
    const candidatas = pode.ligar_proposta && !l.lig.proposta ? await candidatasDaObra(g, l, todas).catch((e) => { logErro('candidatas', e); return []; }) : [];

    // Leitura por IA dos documentos que ainda não foram lidos (obra antiga, envio que falhou): só para quem pode pedir "Ler tudo". Começa sozinha, em
    // segundo plano, e o GET não espera por ela.
    // Obra cancelada ou com a conta fechada não lê (a finalizada nem chega aqui: responde antes, só para leitura).
    const leitura = pode.ler_tudo ? await leituraDaObra({ card: { id: g.id, cliente_nome: g.card.cliente_nome }, nome: g.nome, arquivos: l.arquivos, aberta: !l.estado?.cancelada && !l.obraEstado?.fechada }) : SEM_LEITURA;
    const nEstado = estadoDoNumero(l);
    const ehVendedorDaObra = !!vend && g.nome === vend;
    const giovOuVend = g.nome === 'giovanna' || ehVendedorDaObra;
    const liberacoes = liberacoesDe(l.privado, null);
    const liberar: number[] = [];   // as etapas (1 a 3) que esta pessoa pode liberar por termo: a da vez, com pendência, que ela concluiria
    const etapas: Array<Record<string, unknown>> = [];
    for (let n = 1; n <= 9; n++) {
      const donos = donosDaEtapa(n, vend).map((d) => ({ nome: d, iniciais: iniciais(d) }));
      if (n > 3) { etapas.push({ n, nome: NOMES_ETAPA[n], curto: CURTOS_ETAPA[n], dono: donos, conclui_por: concluiPorDaEtapa(n, vend, String(g.card.vendedor_nome ?? '')) }); continue; }
      const itens = itensDaEtapa(n, entradaDe(l, l.estado));
      const e = l.estado?.etapas[n as 1 | 2 | 3];
      const prazo = prazoDaEtapa(n, l.estado);
      const feitaDeduzida = !l.estado && pos.etapa !== null && pos.etapa > n;
      const faltaN = itens.filter((i) => !i.feito && !i.opcional).length;
      if (pos.etapa === n && !e?.concluida_em && !feitaDeduzida && faltaN > 0 && pode.concluir.includes(n)) liberar.push(n);
      const lib = ultimaLiberacao(liberacoes, n);
      etapas.push({
        n, nome: NOMES_ETAPA[n], curto: CURTOS_ETAPA[n], dono: donos, conclui_por: concluiPorDaEtapa(n, vend, String(g.card.vendedor_nome ?? '')),
        aberta_em: e?.aberta_em ?? null, concluida_em: e?.concluida_em ?? (feitaDeduzida ? 'deduzida' : null),
        // Quem concluiu, como foi gravado: o nome da pessoa, `trello` (conclusão automática pelo Trello) ou `leitura` (materialização). A tela escreve o nome bonito.
        concluida_por: e?.concluida_por || null,
        prazo, situacao: l.estado ? situacao(n, l.estado, hoje) : { tipo: 'sem_prazo', texto: '' },
        itens, falta: faltaN,
        // Liberada por termo ("por minha conta"): quem, quando, o motivo e o que estava pendente. As pendências seguem aparecendo, sem segurar nada.
        ...(lib && e?.concluida_em ? { liberacao: lib } : {}),
        // Etapa 3: o espelho do cartão do Trello (null sem cartão). Contrato em `trelloHomologPuro.ts`.
        ...(n === 3 ? { trello_homolog: homologDaTela(l.homolog, !!l.estado?.etapas[3].trello || !!l.lig.trello_card, l.estado?.etapas[3].trello?.url ?? null) } : {}),
      });
    }
    // Homologação lida do Trello: em segundo plano (intervalo de 10 min por obra); a resposta já leva o que estava gravado.
    dispararHomologacao(g.card, l);
    const rat = rateioDoCadastro(l.cad);
    const bens = rat.filter((r) => r.papel === 'beneficiaria');
    const titularGeradora = rat[0]?.titular ?? '';
    const p = l.proposta;
    const equip = p ? equipamentoDaProposta({ qtd_placas: p.qtd_placas, inversor: p.inversor, qtd_inversor: p.qtd_inversor, dados: p.dados }) : null;
    const kwpDados = p ? Number((p.dados as Record<string, unknown>).kwp) : NaN;
    const kwp = Number.isFinite(kwpDados) && kwpDados > 0 ? kwpDados : (equip?.qtdPlacas && equip.potPlaca ? Math.round(equip.qtdPlacas * equip.potPlaca) / 1000 : null);
    const com = l.privado?.venda ? comissoesDaVenda(vend, l.privado.venda.valor_centavos) : null;
    const cadValor = (k: string): string => String((l.cad.campos as Record<string, { valor?: string } | undefined>)[k]?.valor ?? '').trim();
    const nomeCmp = (s: string): string => normalizarNome(s);
    res.json({
      ok: true,
      card: { id: g.id, cliente: String(g.card.cliente_nome ?? ''), telefone: String(g.card.cliente_telefone ?? ''), cidade: String(g.card.cidade ?? ''), vendedor: vend, created_by: String(g.card.created_by ?? ''), status: String(g.card.status ?? '') },
      codigo: l.lig.venda, trilho: pos.trilho, etapa_atual: pos.etapa, hoje,
      numero: { estado: nEstado, ...(l.lig.venda ? { codigo: l.lig.venda } : {}),
        ...(nEstado === 'falhou' && pode.numero ? { motivo: l.estado?.numero.falha } : {}),
        ...(nEstado === 'confirmar' && g.adm ? { candidatos: [] } : {}) },
      cancelada: l.estado?.cancelada ? { ...l.estado.cancelada, motivo: l.privado?.cancelamento?.motivo ?? '' } : null,
      esperando: l.estado?.esperando ?? null,
      pode: { ...pode, liberar, trava_confirmacao: travaConfirmacaoVale(l), ver_papel: { contrato: verPapel('contrato', veValor), procuracao: verPapel('procuracao', veValor), recibo: verPapel('recibo', veValor) } },
      sou_vendedor: ehVendedorDaObra,   // a tela só escreve "Sua comissão" para quem vendeu (quem apenas edita a venda não)
      liberacoes,
      leitura,
      etapas,
      venda: veValor ? (l.privado?.venda ?? null) : vendaSemDinheiro(l.privado?.venda ?? null),
      // A retirada dos sócios (os 2% de cada um) só vai para o ADM e para a Giovanna; a comissão de quem vendeu fica para todos.
      comissoes: veValor ? (com?.linhas ?? []).filter((c) => c.papel === 'venda' || g.adm || g.nome === 'giovanna') : [], comissoes_aviso: veValor ? (com?.aviso ?? null) : null,
      proposta: p ? { codigo: p.codigo, cliente: p.cliente_nome ?? '', kwp } : null,
      propostas_candidatas: candidatas,
      // Os dados do bloco `cliente` da etapa 1 (o que está no cadastro da venda; vazio = falta).
      dados_cliente: {
        nome: cadValor('nome'), endereco_ponto: cadValor('endereco_ponto'), telefone: cadValor('telefone'), email: cadValor('email'),
        endereco: cadValor('endereco'), bairro: cadValor('bairro'), cidade: cadValor('cidade'), uf: cadValor('uf'), cep: cadValor('cep'),
        // Do cadastro (19/11/2026): identidade, estado civil, profissão e a unidade geradora lidos dos documentos (ou digitados). Vazio = falta.
        rg: cadValor('rg_ie'), nascimento: cadValor('nascimento'), estado_civil: cadValor('estado_civil'), profissao: cadValor('profissao'),
        unidade_consumidora: cadValor('unidade_consumidora'), concessionaria: cadValor('concessionaria'), titular_conta: cadValor('titular_conta'),
        uc_classe: cadValor('uc_classe'), consumo_medio_kwh: cadValor('consumo_medio_kwh'),
        // O CPF/CNPJ como o cadastro o mostra (o quadro do cadastro não o mascara).
        cpf: cadValor('cpf_cnpj'),
        // De onde veio cada dado: 'ia' (lido dos documentos), 'manual' (digitado ou vindo de um papel), 'card' (migrado da ficha do card) ou null (sem dado).
        origem: Object.fromEntries(CAMPOS_COM_ORIGEM.map(([k, campo]) => [k, origemDoCampo(l.cad, campo)])),
        // De qual item de documento a IA leu cada dado (null = não foi a IA, ou foi de antes de guardarmos o item).
        origem_doc: Object.fromEntries(CAMPOS_COM_ORIGEM.map(([k, campo]) => [k, docDoCampo(l.cad, campo)])),
        // Valor e forma de pagamento: só para quem vê o valor da obra (`podeVerValorDaObra`).
        ...(veValor
          ? {
            valor_centavos: l.privado?.venda?.valor_centavos ?? null, pagamento: (l.privado?.venda?.pagamento ?? []).map((x) => ({ forma: x.forma, valor_centavos: x.valor_centavos })),
            venda_origem: vendaOrigem(l.privado?.venda ?? null),
          } : {}),
      },
      documentos: {
        titular_geradora: titularGeradora, email: cadValor('email'),
        beneficiarias: bens.map((b) => ({ uc: b.uc, titular: b.titular, mesmo_titular: !!b.titular && nomeCmp(b.titular) === nomeCmp(titularGeradora) })),
      },
      rateio: { linhas: rat, total: totalDoRateio(rat), marca: marcaDoRateio(l.cad) },
      trello: {
        ...trelloDaFicha(l.estado, l.proposta?.dossie.trello ?? null, l.lig.trello_card),
        criado_em: l.estado?.etapas[3].trello?.criado_em ?? null, por: l.estado?.etapas[3].trello?.por ?? null,
        completado_em: l.estado?.etapas[3].trello?.completado_em ?? null,
      },
      protocolo: l.estado?.etapas[3].protocolo ?? null, engenheiro: l.estado?.etapas[3].engenheiro ?? null,
      excedente: l.estado?.etapas[1].excedente ?? null,
      // O kit que foi VENDIDO (o kit editado da venda > a proposta ligada > o texto), para a Fase 1 mostrar: texto das placas e do inversor, o kWp e `editado` (o que veio da edição).
      // O kit da PROPOSTA ligada, em texto, antes de qualquer edição (para a tela comparar com o vendido). Sem dinheiro; ausente sem proposta ligada.
      ...(equip ? { kit_proposta: textoDoKit(equip) } : {}),
      kit_vendido: kitVendido(equip, kwpDados, l.estado?.etapas[1].kit_texto, l.privado?.venda?.kit),
      // O equipamento FINAL (o Resumo): o que foi comprado quando há item comprado, senão a proposta (`origem` e `etiqueta` dizem qual). Sem valor de dinheiro.
      equipamento_final: equipamentoFinal(l.obra?.itens ?? [], kitEfetivo(equip, l.privado?.venda?.kit), l.obra?.documentos ?? [], l.obra?.serie ?? '', l.obra?.compras ?? []),
      // Etapa 1: o que está confirmado (só com a marca em dia), os pedidos ao cliente ticados, a resposta do financiamento, a % da vistoria e a
      // conferência de CPF do excedente (ok null = sem CPF dos dois lados; a regra de nome decide).
      // O que o formulário de vistoria e a proposta de banco da etapa 1 precisam (o mesmo `dados`, `versoes` e `pode.secoes` do GET .../fase2): os PUTs
      // .../fase2/vistoria e .../fase2/banco valem já na etapa 1, sem a obra materializada.
      fase2: {
        // Os valores da proposta de banco (equipamento e mão de obra) só vão a quem vê o valor da obra.
        dados: { vistoria: l.obra?.vistoria ?? null, banco: veValor ? (l.obra?.banco ?? null) : bancoSemValor(l.obra?.banco) },
        versoes: l.obra?.versoes ?? {},
        pode: { secoes: !l.estado?.cancelada && !l.obraEstado?.fechada && (g.adm || giovOuVend) ? ['vistoria', 'banco'] : [] },
      },
      confirmados: confirmadosValidos(entradaDe(l, l.estado)),
      pedidos: l.estado?.etapas[1].pedidos ?? {},
      financiamento: l.estado?.etapas[1].financiamento ?? null,
      vistoria_pct: vistoriaPct(l.obra?.vistoria ?? null),
      excedente_cpf: excedenteCpf(l.cad, l.estado?.etapas[1].excedente === 'sim'),
      relatorio_final: await lerRelatorioFinal(g.id).catch((e) => { logErro('relatório final', e); return null; }),
      // O cartão do Trello sai sozinho quando `pronto`: etapas 1 e 2 concluídas, bloco equipamento feito, com número e sem cancelar.
      trello_auto: estadoTrelloAuto(entradaDe(l, l.estado), !!l.lig.venda),
      papeis: papeisParaATela(l.estado?.etapas[2].papeis, desatualizadosDe(l, l.estado)),
      rateio_conferido: l.estado?.etapas[3].rateio ?? null,
      slots: Object.fromEntries(['fachada', 'padrao', 'disjuntor', 'medidor', 'conta_luz', 'documento_titular', 'documento_titular_uc', 'contrato_assinado', 'contrato_externo', 'procuracao',
        'conta_luz_beneficiaria', 'datasheet_modulo', 'datasheet_inversor', 'kmz', 'art', 'art_comprovante', 'projeto_comprovante', 'protocolo', 'parecer_acesso'].map((s) => [s === 'documento_titular' ? 'documento' : s, l.slots.has(s)])),
      // Link do endereço no lugar do KMZ (01/12/2026): `slots.kmz` já vem true com ele.
      links: Object.fromEntries(Object.entries(l.links).map(([k, v]) => [k, { url: v.url, em: v.em }])),
      origem_slots: Object.fromEntries(origemSlots),
      cancelamento: l.privado?.cancelamento ?? null,
      aviso: pos.trilho === 'sem_trilho' ? 'Não deu para saber a etapa desta venda pelo que existe hoje.' : null,
    });
  } catch (err) {
    falhou(res, 'obra', err, true);
  }
}

/** Linha só da planilha (sem card): abre por código, sempre finalizada, só para leitura. Quem vê a linha da lista (`veObra`) abre; o bloco segue a Planilha. */
async function rotaObraPlanilha(req: Request, res: Response): Promise<void> {
  const { nome, adm } = quem(req);
  const codigo = String(req.params.codigo ?? '').trim();
  if (!/^#?\d{1,6}$/.test(codigo)) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  try {
    const { fora, achou } = await linhaDaPlanilha(codigoCanonico(codigo));
    if (fora) { res.status(503).json({ ok: false, error: MSG_LER }); return; }
    if (!achou || !veObra(nome, achou.m.consultor)) { res.status(404).json({ ok: false, error: MSG_NAO_ACHEI }); return; }
    // Linha da planilha que algum card já usa abre pela venda do card, não por aqui (assim os anexos e o "Trazer" existem).
    const ligs = await lerTodasLigacoes();
    for (const [id, lig] of ligs) {
      if (lig.venda && codigoCanonico(lig.venda) === codigoCanonico(codigo)) { res.status(200).json({ ok: true, abrir_card: id }); return; }
    }
    const m = achou.m;
    res.json(await corpoFinalizada(nome, adm, null, m.codigo, hojeDeBrasilia(), {
      cabecalho: { cliente: m.cliente, cidade: [m.cidade, m.uf].filter(Boolean).join(' - '), vendedor: nomeSimples(m.consultor) },
    }));
  } catch (err) {
    falhou(res, 'obra da planilha', err, true);
  }
}

// ── Trazer para a jornada ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Só o ADM, com motivo. Tira a marca de finalizada: a venda entra na etapa que a dedução indica (o mesmo `deduzirEtapa` das vendas antigas), com
 * as etapas anteriores fechadas como `leitura` (nunca como gente), então NENHUMA mensagem sai pelo que já passou. O evento `trazida` é gravado POR
 * ÚLTIMO: se algo falhar no meio, a venda continua finalizada. Nada é gravado em massa: é uma venda por vez.
 */
async function rotaTrazer(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res);
  if (!g) return;
  if (!g.adm) { res.status(403).json({ ok: false, error: 'Só o administrador traz uma venda para a jornada.' }); return; }
  const b = corpoDe(req);
  const motivo = b ? textoLimpo(b.motivo, 300) : null;
  if (!b || !motivo || motivo.length < 3) { res.status(400).json({ ok: false, error: 'Diga o motivo, com pelo menos 3 letras.' }); return; }
  try {
    if (!(await obraFinalizada(g.id))) { res.status(409).json({ ok: false, error: 'Esta venda já está na jornada.' }); return; }
    const l = await ler(g, false);
    let planilhaEtapa: string | undefined; let planilhaFora = false;
    if (l.lig.venda) { const pl = await etapaDaPlanilha(l.lig.venda); planilhaEtapa = pl.etapaPlanilha; planilhaFora = pl.fora; }
    const d = deduzirEtapa({ temNumero: !!l.lig.venda, slots: l.slots, planilha: planilhaEtapa, planilhaFora });
    const etapa = d.etapa ?? 2;
    const agora = new Date().toISOString();
    const vend = vendedorDe(g.card, l.estado);
    await mudarPrivadoJornada(g.id, g.nome, (p) => ({ ...p, trazidas: [...p.trazidas, { motivo, em: agora, por: g.nome }].slice(-10) }));
    if (etapa >= 5 && !l.obraEstado) await mudarObra(g.id, () => obraMaterializada(g.id, etapa, agora, agora), (e) => e);
    const r = await mudarJornada(g.id, () => estadoMaterializado(g.id, vend, Math.min(etapa, 4), agora), (e) => ({
      ...e, historico: [...e.historico, { em: agora, por: g.nome, acao: 'trazida' as const, etapa }].slice(-50),
    }));
    if (ehRecusa(r)) { res.status(r.http).json({ ok: false, error: r.recusa }); return; }
    res.json({ ok: true, etapa });
  } catch (err) {
    falhou(res, 'trazer', err);
  }
}

// ── Rota 4 · O valor da venda ─────────────────────────────────────────────────────────────────────────────────────────

const inteiroPositivo = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max ? v : null);

async function rotaVenda(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res, true);
  if (!g) return;
  const b = corpoDe(req);
  if (!b) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  const valor = inteiroPositivo(b.valor_centavos, 10_000_000_000);
  const linhasPg = Array.isArray(b.pagamento) ? b.pagamento : null;
  if (valor === null || !linhasPg || linhasPg.length < 1 || linhasPg.length > 6) { res.status(400).json({ ok: false, error: 'Informe o valor vendido e de 1 a 6 formas de pagamento.' }); return; }
  const pagamento: Array<{ forma: FormaPagamento; valor_centavos: number; obs: string }> = [];
  for (const p of linhasPg) {
    const po = p && typeof p === 'object' ? p as Record<string, unknown> : null;
    const v = po ? inteiroPositivo(po.valor_centavos, 10_000_000_000) : null;
    const obs = po ? (po.obs === undefined || po.obs === null || po.obs === '' ? '' : textoLimpo(po.obs, 60)) : null;
    if (!po || v === null || obs === null || !FORMAS_PAGAMENTO.includes(po.forma as FormaPagamento)) { res.status(400).json({ ok: false, error: 'Confira as formas de pagamento.' }); return; }
    pagamento.push({ forma: po.forma as FormaPagamento, valor_centavos: v, obs });
  }
  const soma = pagamento.reduce((a, p) => a + p.valor_centavos, 0);
  if (soma !== valor) { res.status(400).json({ ok: false, error: `As formas somam R$ ${reaisBR(soma)}. O valor vendido é R$ ${reaisBR(valor)}.` }); return; }
  const desconto = b.desconto_centavos === undefined || b.desconto_centavos === null ? null
    : (typeof b.desconto_centavos === 'number' && Number.isInteger(b.desconto_centavos) && b.desconto_centavos >= 0 && b.desconto_centavos <= 10_000_000_000 ? b.desconto_centavos : undefined);
  const prazo = b.prazo_prometido === undefined || b.prazo_prometido === null ? '' : textoLimpo(b.prazo_prometido, MAX_PRAZO);
  const nota = b.nota === undefined || b.nota === null ? '' : textoLimpo(b.nota, MAX_NOTA, true);
  if (desconto === undefined || prazo === null || nota === null || (b.kit_confirmado !== undefined && typeof b.kit_confirmado !== 'boolean')) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  // O kit editado (a venda real): ausente = não mexe no que está gravado; `placas: null` ou `inversor: null` remove só aquele item.
  const patchKit = b.kit === undefined ? undefined : lerPatchKit(b.kit);
  if (patchKit === null) { const msg = 'Confira o kit: quantidade de 1 a 9999, modelo de 1 a 120 letras e potência de 1 a 2000 W.'; const campo = campoInvalidoDoKit(b.kit); res.status(400).json({ ok: false, error: msg, erro: msg, ...(campo ? { campo } : {}) }); return; }
  try {
    const l = await ler(g, false);
    const pode = podeDe(g, l, posicaoDe(l));
    if (l.estado?.cancelada) { res.status(409).json({ ok: false, error: 'Venda cancelada.' }); return; }
    // Fase 2: a conta fechada trava o DINHEIRO da venda (valor, forma de pagamento e desconto: a base do "a receber"). Prazo, nota e o resto seguem editáveis; só o Thiago reabre.
    const venda0 = l.privado?.venda;
    if (l.obraEstado?.fechada && (!venda0 || venda0.valor_centavos !== valor || !pagamentoIgual(venda0.pagamento, pagamento) || venda0.desconto_centavos !== desconto)) {
      res.status(409).json({ ok: false, error: 'A conta desta obra está fechada. Só o Thiago reabre.' }); return;
    }
    // O kit só muda enquanto a etapa 3 não concluiu (e por quem pode confirmá-lo): depois disso o PUT recusa a troca do kit.
    const kitPedido = b.kit_confirmado === undefined ? (l.privado?.venda?.kit_confirmado ?? false) : b.kit_confirmado as boolean;   // sem o campo, o kit segue como está
    if ((l.privado?.venda?.kit_confirmado ?? false) !== kitPedido && !pode.confirmar_kit) {
      res.status(403).json({ ok: false, error: 'O kit só pode ser confirmado ou desfeito até a etapa Homologação concluir.' });
      return;
    }
    // Não há trava por etapa aqui: com a etapa 1 concluída a Giovanna e o ADM seguem editando a venda (kit incluso) até a obra fechar a conta.
    if (!pode.editar_venda) {
      // Quem corrige o kit mas não edita a venda também aperta "Confirmar a venda": se o corpo vem IGUAL ao gravado (nada de dinheiro, prazo, nota nem kit mudou), é um 200 sem gravar.
      const igual = !!venda0 && venda0.valor_centavos === valor && pagamentoIgual(venda0.pagamento, pagamento) && venda0.desconto_centavos === desconto
        && venda0.prazo_prometido === prazo && venda0.nota === nota && venda0.kit_confirmado === kitPedido
        && kitIgual(venda0.kit, aplicarPatchKit(venda0.kit, patchKit));
      if (igual && pode.confirmar) { res.json({ ok: true, venda: venda0 }); return; }
      res.status(403).json({ ok: false, error: 'Você não pode editar o valor desta venda agora.' }); return;
    }
    // Placas editadas de outro modelo (ou sem proposta com modelo) exigem a potência: sem ela o kWp do contrato ficaria em branco.
    if (patchKit?.placas) {
      const prop = l.lig.proposta ? await lerProposta(l.lig.proposta).catch((): null => null) : null;
      const equipProp = prop ? equipamentoDaProposta({ qtd_placas: prop.qtd_placas, inversor: prop.inversor, qtd_inversor: prop.qtd_inversor, dados: prop.dados }) : null;
      if (faltaPotencia(patchKit.placas, equipProp)) { res.status(400).json({ ok: false, error: MSG_POTENCIA_PLACAS, erro: MSG_POTENCIA_PLACAS, campo: 'potencia' }); return; }
    }
    // Kit mudou com o contrato já gerado: o contrato guardado ficou com o kit de antes. Só avisa (não regera nada sozinho).
    const kitMudou = !kitIgual(venda0?.kit, aplicarPatchKit(venda0?.kit, patchKit));
    const contratoGerado = kitMudou && (!!l.estado?.etapas[2].papeis.contrato || !!(await lerObraPrivada(g.id).catch((): null => null))?.contrato);
    const agora = new Date().toISOString();
    const completoAntes = blocoVendaCompleto(l.lig, l.privado);
    const novo = await mudarPrivadoJornada(g.id, g.nome, (p) => {
      const ant = p.venda;
      const venda: NonNullable<PrivadoJornada['venda']> = {
        valor_centavos: valor, pagamento, desconto_centavos: desconto, prazo_prometido: prazo, nota, kit_confirmado: kitPedido,
        combinado_por: ant?.combinado_por || g.nome, combinado_em: ant?.combinado_em || agora, editado: ant?.editado ?? [],
      };
      const kitNovo = aplicarPatchKit(ant?.kit, patchKit);
      if (kitNovo) venda.kit = kitNovo;
      if (ant) {
        const campos: string[] = [];
        // Quem salva a venda aceita o que a leitura por IA gravou: `venda` é montada sem a marca `ia` (os dados passam a valer como da pessoa).
        if (ant.valor_centavos !== valor) campos.push('valor');
        if (!pagamentoIgual(ant.pagamento, pagamento)) campos.push('pagamento');
        if (ant.desconto_centavos !== desconto) campos.push('desconto');
        if (ant.prazo_prometido !== prazo) campos.push('prazo');
        if (ant.nota !== nota) campos.push('nota');
        if (ant.kit_confirmado !== kitPedido) campos.push('kit');
        // O kit editado entra por item (como valor e pagamento): 'placas' e 'inversor' (o 'kit' acima é a confirmação antiga).
        if (JSON.stringify(ant.kit?.placas ?? null) !== JSON.stringify(kitNovo?.placas ?? null)) campos.push('placas');
        if (JSON.stringify(ant.kit?.inversor ?? null) !== JSON.stringify(kitNovo?.inversor ?? null)) campos.push('inversor');
        if (campos.length) venda.editado = [...venda.editado, { em: agora, por: g.nome, campos }].slice(-30);
      }
      return { ...p, venda };
    });
    // O espelho na proposta ligada (Meta, Início e Histórico seguem contando). Falha vira aviso.
    let aviso: string | undefined;
    if (l.lig.proposta) {
      const { error } = await supabaseGerador.from('propostas')
        .update({ vendido: true, valor_vendido: valor / 100, forma_pagamento: formaDoEspelho(pagamento.map((p) => p.forma)) }).eq('codigo', l.lig.proposta);
      if (error) { logErro('espelho na proposta', { codigo: 'espelho' }); aviso = 'Salvei o valor, mas não consegui atualizar a proposta ligada.'; }
    }
    // Fase 3: o bloco Venda pode ter ficado completo agora (grava `venda_completa` uma vez só; nunca lança).
    await marcarVendaCompleta(g.id, g.nome, completoAntes);
    // Kit confirmado pode ter completado o bloco equipamento da etapa 3: o cartão do Trello sai sozinho (segundo plano, idempotente).
    if (kitPedido) dispararTrelloAutomatico(g.card, { nome: g.nome, socio: g.socio });
    if (contratoGerado) aviso = [aviso, 'O contrato já foi gerado antes desta mudança no kit. Gere o contrato de novo.'].filter(Boolean).join(' ');
    res.json({ ok: true, venda: novo.venda, ...(aviso ? { aviso } : {}) });
  } catch (err) {
    falhou(res, 'venda', err);
  }
}

// ── Rota 5 · Ligar a proposta ─────────────────────────────────────────────────────────────────────────────────────────

async function rotaProposta(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res, true);
  if (!g) return;
  const b = corpoDe(req);
  const codigo = b && typeof b.codigo === 'string' ? b.codigo.trim() : '';
  if (!b || !RE_CODIGO_PROPOSTA.test(codigo)) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  if (!segredoDoVinculo()) { res.status(503).json({ ok: false, error: MSG_GRAVAR }); return; }
  try {
    const l = await ler(g, false);
    const pode = podeDe(g, l, posicaoDe(l));
    if (!pode.ligar_proposta) { res.status(403).json({ ok: false, error: 'Você não pode ligar a proposta desta venda agora.' }); return; }
    const p = await lerPropostaResumo(codigo);
    if (!p || !propostaDoPapel(g.nome, g.socio, p.consultor_nome)) { res.status(404).json({ ok: false, error: 'Proposta não encontrada.' }); return; }
    const { data: tipoRow } = await supabaseGerador.from('propostas').select('tipo').eq('codigo', codigo).maybeSingle();
    if (String((tipoRow as { tipo?: unknown } | null)?.tipo ?? 'solar').toLowerCase() === 'eletroposto') { res.status(404).json({ ok: false, error: 'Proposta não encontrada.' }); return; }
    const completoAntesProposta = blocoVendaCompleto(l.lig, l.privado);
    const saida = await comTrava(TRAVA_VINCULOS, g.nome, async () => {
      const [{ lig }, todas] = await Promise.all([lerLigacao(g.id), lerTodasLigacoes()]);
      if (lig.proposta && lig.proposta !== codigo) {
        return { status: 409, corpo: { ok: false, error: 'Este card já tem outra proposta ligada. Desligue no quadro Documentos e cadastro.' } };
      }
      if (quemUsa(todas, g.id, 'proposta', codigo) !== null) return { status: 409, corpo: { ok: false, error: 'Esta proposta já está ligada a outra venda.' } };
      const vendidoEm = l.estado?.vendido_em ? diaDeBrasilia(l.estado.vendido_em) : hojeDeBrasilia();
      const { data: antes } = await supabaseGerador.from('propostas').select('vendido_em, valor_vendido, forma_pagamento').eq('codigo', codigo).maybeSingle();
      const ant = antes as { vendido_em?: unknown; valor_vendido?: unknown; forma_pagamento?: unknown } | null;
      const jaTem = String(ant?.vendido_em ?? '');
      // Preencher (06/11/2026): a venda já combinada na obra vai para a proposta que acabou de ser ligada (o mesmo espelho do PUT /venda).
      // Só o que a proposta ainda não tem: valor ou forma que alguém gravou no Histórico ficam.
      // Valor e forma que a leitura por IA gravou e ninguém aceitou (`venda.ia`) não vão para a proposta: o espelho sai quando uma pessoa aceita (confirmar).
      const vv = l.privado?.venda && !l.privado.venda.ia?.valor && !l.privado.venda.ia?.pagamento ? l.privado.venda : null;
      const espelho: Record<string, unknown> = {};
      if (vv && vv.valor_centavos > 0 && ant?.valor_vendido == null) espelho.valor_vendido = vv.valor_centavos / 100;
      if (vv && vv.pagamento.length && (ant?.forma_pagamento == null || ant?.forma_pagamento === '')) espelho.forma_pagamento = formaDoEspelho(vv.pagamento.map((p) => p.forma));
      const { error } = await supabaseGerador.from('propostas')
        .update({ vendido: true, vendido_por: vendedorDe(g.card, l.estado) || g.nome, ...(jaTem ? {} : { vendido_em: vendidoEm }), ...espelho }).eq('codigo', codigo);
      if (error) throw new ErroHub('marcar_vendida');
      const novo: Ligacao = {
        proposta: codigo, venda: lig.venda, por: lig.venda && lig.por === POR_GERADOR ? POR_GERADOR : g.nome, em: new Date().toISOString(),
        ...(lig.trello_card ? { trello_card: lig.trello_card } : {}),
      };
      await gravarLigacao(g.id, novo);
      invalidarCachesHub();
      return { status: 200, corpo: { ok: true, proposta: codigo } };
    });
    if (saida.status === 200) await marcarVendaCompleta(g.id, g.nome, completoAntesProposta);
    res.status(saida.status).json(saida.corpo);
  } catch (err) {
    falhou(res, 'proposta', err);
  }
}

// ── Rota 6 · Excedente, engenheiro, protocolo e rateio ───────────────────────────────────────────────────────────────

async function rotaPatch(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res, true);
  if (!g) return;
  const b = corpoDe(req);
  const chaves = b ? Object.keys(b) : [];
  const validas = ['excedente', 'financiamento', 'pedido', 'feito', 'engenheiro', 'protocolo', 'rateio_conferido'];
  if (!b || chaves.length === 0 || chaves.some((k) => !validas.includes(k))) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  if ((b.excedente !== undefined && b.excedente !== 'sim' && b.excedente !== 'nao')
    || (b.financiamento !== undefined && b.financiamento !== 'sim' && !FINANCIAMENTOS.includes(b.financiamento as TipoFinanciamento))   // `sim`: front antigo em cache, vale `proprio`
    || ((b.pedido !== undefined || b.feito !== undefined) && (!ehChavePedido(b.pedido) || typeof b.feito !== 'boolean'))
    || (b.engenheiro !== undefined && b.engenheiro !== 'pago' && b.engenheiro !== 'a_pagar')
    || (b.rateio_conferido !== undefined && b.rateio_conferido !== true)) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  let protocolo: { numero: string; em: string } | null | undefined;
  if (b.protocolo !== undefined) {
    if (b.protocolo === null) protocolo = null;
    else {
      const po = typeof b.protocolo === 'object' && !Array.isArray(b.protocolo) ? b.protocolo as Record<string, unknown> : null;
      const numero = po && typeof po.numero === 'string' ? po.numero.trim() : '';
      const em = po && typeof po.em === 'string' ? po.em : '';
      if (!/^[A-Za-z0-9./-]{1,40}$/.test(numero) || !/^\d{4}-\d{2}-\d{2}$/.test(em) || Number.isNaN(Date.parse(`${em}T12:00:00Z`))) {
        res.status(400).json({ ok: false, error: 'Confira o número e a data do protocolo.' });
        return;
      }
      protocolo = { numero, em };
    }
  }
  try {
    const l = await ler(g, false);
    const pos = posicaoDe(l);
    const pode = podeDe(g, l, pos);
    if (l.estado?.cancelada) { res.status(409).json({ ok: false, error: 'Venda cancelada.' }); return; }
    if (((b.excedente !== undefined || b.financiamento !== undefined || b.pedido !== undefined) && !pode.marcar_excedente)
      || ((b.engenheiro !== undefined || protocolo !== undefined || b.rateio_conferido !== undefined) && !pode.etapa3)) {
      res.status(403).json({ ok: false, error: 'Você não pode mudar isto agora.' });
      return;
    }
    if (b.rateio_conferido !== undefined) {
      const total = totalDoRateio(rateioDoCadastro(l.cad));
      if (total !== 100) { res.status(409).json({ ok: false, error: `O rateio soma ${String(total).replace('.', ',')}%. Ajuste para 100% antes de conferir.` }); return; }
    }
    const hoje = hojeDeBrasilia();
    const marca = marcaDoRateio(l.cad);
    const r = await mudarJornada(g.id, baseDe(g, l), (e) => {
      const agora = new Date().toISOString();
      let n: EstadoJornada = e;
      const nota = (acao: 'excedente' | 'engenheiro' | 'protocolo' | 'rateio', etapa: number): void => {
        n = { ...n, historico: [...n.historico, { em: agora, por: g.nome, acao, etapa }].slice(-50) };
      };
      if (b.excedente !== undefined) { n = { ...n, etapas: { ...n.etapas, 1: { ...n.etapas[1], excedente: b.excedente as 'sim' | 'nao' } } }; nota('excedente', 1); }
      if (b.financiamento !== undefined) n = { ...n, etapas: { ...n.etapas, 1: { ...n.etapas[1], financiamento: b.financiamento === 'sim' ? 'proprio' : b.financiamento as TipoFinanciamento } } };
      if (b.pedido !== undefined) {
        const ped = { ...(n.etapas[1].pedidos ?? {}) };
        if (b.feito === true) ped[b.pedido as string] = { em: agora, por: g.nome }; else delete ped[b.pedido as string];
        const { pedidos: _antes, ...resto } = n.etapas[1];
        void _antes;
        n = { ...n, etapas: { ...n.etapas, 1: Object.keys(ped).length ? { ...resto, pedidos: ped } : resto } };
      }
      if (b.engenheiro !== undefined) { n = { ...n, etapas: { ...n.etapas, 3: { ...n.etapas[3], engenheiro: b.engenheiro as 'pago' | 'a_pagar' } } }; nota('engenheiro', 3); }
      if (protocolo !== undefined) {
        const abertura = n.etapas[3].aberta_em ? diaDeBrasilia(n.etapas[3].aberta_em) : '';
        if (protocolo && ((abertura && protocolo.em < abertura) || protocolo.em > hoje)) {
          return { recusa: 'A data do protocolo fica entre a abertura da etapa e hoje.', http: 400 } as Recusa;
        }
        n = { ...n, etapas: { ...n.etapas, 3: { ...n.etapas[3], protocolo } } }; nota('protocolo', 3);
      }
      if (b.rateio_conferido !== undefined) {
        n = { ...n, etapas: { ...n.etapas, 3: { ...n.etapas[3], rateio: { conferido_em: agora, por: g.nome, marca } } } }; nota('rateio', 3);
      }
      return n;
    });
    if (ehRecusa(r)) { res.status(r.http).json({ ok: false, error: r.recusa }); return; }
    res.json({ ok: true });
  } catch (err) {
    falhou(res, 'patch', err);
  }
}

// ── Rota 6b · Confirmar um dado da etapa 1 ───────────────────────────────────────────────────────────────────────────

/**
 * POST /jornada-solar/obra/:card/confirmar  { chave, confirmar: boolean }. A confirmação guarda a MARCA do valor de agora (hash): mudou o valor,
 * ela deixa de valer e o item volta a pedir. Nunca grava nem loga o valor. Confirmar placas e inversor grava `kit_confirmado` (compatibilidade).
 */
async function rotaConfirmar(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res, true);
  if (!g) return;
  const b = corpoDe(req);
  const chave = b ? b.chave : undefined;
  if (!b || !ehChaveConfirmar(chave) || typeof b.confirmar !== 'boolean') { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  // `texto` (opcional, só placas e inversor): o kit escrito à mão quando a proposta não traz marca ou quantidade. 3 a 120 caracteres.
  let texto: string | null = null;
  if (b.texto !== undefined) {
    texto = chave === 'placas' || chave === 'inversor' ? textoLimpo(b.texto, TEXTO_KIT_MAX) : null;
    if (texto === null || texto.length < TEXTO_KIT_MIN) { res.status(400).json({ ok: false, error: 'Escreva de 3 a 120 caracteres.' }); return; }
  }
  try {
    const l = await ler(g, true);
    const pode = podeDe(g, l, posicaoDe(l));
    if (l.estado?.cancelada) { res.status(409).json({ ok: false, error: 'Venda cancelada.' }); return; }
    // Placas e inversor (o equipamento) são sempre editáveis, até com a conta fechada: quem edita a venda também os confirma. O resto segue `pode.confirmar`.
    const ehKit = chave === 'placas' || chave === 'inversor';
    if (!(pode.confirmar || (ehKit && pode.editar_venda))) { res.status(403).json({ ok: false, error: 'Você não pode confirmar isto agora.' }); return; }
    // O texto só vale quando a proposta não traz o dado completo; com dado na proposta, confirmar sem texto segue como sempre.
    const usaTexto = texto !== null && (chave === 'placas' || chave === 'inversor') && !kitCompleto(chave, l.equip);
    const estadoDoValor = usaTexto ? (() => { const x = l.estado ?? baseDe(g, l)(); return { ...x, etapas: { ...x.etapas, 1: { ...x.etapas[1], kit_texto: { ...(x.etapas[1].kit_texto ?? {}), [chave]: texto as string } } } }; })() : l.estado;
    const valor = valorConfirmavel(chave, entradaDe(l, estadoDoValor));
    if (b.confirmar && !valor) { res.status(409).json({ ok: false, error: 'Falta o dado para confirmar.' }); return; }
    const agora = new Date().toISOString();
    const marca = valor ? marcaDoValor(chave, valor) : '';
    const r = await mudarJornada(g.id, baseDe(g, l), (e) => {
      if (e.cancelada) return { recusa: 'Venda cancelada.', http: 409 } as Recusa;
      const conf = { ...(e.etapas[1].confirmados ?? {}) };
      if (b.confirmar) conf[chave] = { em: agora, por: g.nome, marca }; else delete conf[chave];
      const { confirmados: _antes, ...resto0 } = e.etapas[1];
      void _antes;
      const resto = usaTexto && b.confirmar ? { ...resto0, kit_texto: { ...(resto0.kit_texto ?? {}), [chave]: texto as string } } : resto0;
      return { ...e, etapas: { ...e.etapas, 1: Object.keys(conf).length ? { ...resto, confirmados: conf } : resto } };
    });
    if (ehRecusa(r)) { res.status(r.http).json({ ok: false, error: r.recusa }); return; }
    // Confirmar o valor ou o pagamento é aceitar o bloco Venda que a leitura por IA preencheu: apaga as marcas `ia` (valor, pagamento e prazo; o prazo não
    // tem confirmação própria), espelha na proposta ligada e, se o bloco ficou completo, dá o aviso à equipe (uma vez só). Sem marca, nada disto roda.
    if (b.confirmar && (chave === 'valor' || chave === 'pagamento') && l.privado?.venda?.ia && Object.keys(l.privado.venda.ia).length) {
      const completoAntes = blocoVendaCompleto(l.lig, l.privado);   // false: as marcas o impedem
      const aceita = await mudarPrivadoJornada(g.id, g.nome, (p) => {
        if (!p.venda?.ia) return p;
        const { ia: _marcas, ...resto } = p.venda;
        void _marcas;
        return { ...p, venda: resto };
      });
      if (l.lig.proposta && aceita.venda) {
        const { error } = await supabaseGerador.from('propostas')
          .update({ vendido: true, valor_vendido: aceita.venda.valor_centavos / 100, forma_pagamento: formaDoEspelho(aceita.venda.pagamento.map((p) => p.forma)) }).eq('codigo', l.lig.proposta);
        if (error) logErro('espelho na proposta', { codigo: 'espelho' });
      }
      await marcarVendaCompleta(g.id, g.nome, completoAntes);
    }
    // Placas e inversor confirmados = kit confirmado (o campo antigo segue gravado para quem ainda o lê).
    if (chave === 'placas' || chave === 'inversor') {
      const nova = entradaDe(l, r);
      const kit = confirmacaoValida('placas', nova) && confirmacaoValida('inversor', nova);
      if (l.privado?.venda && l.privado.venda.kit_confirmado !== kit) {
        await mudarPrivadoJornada(g.id, g.nome, (p) => (p.venda ? { ...p, venda: { ...p.venda, kit_confirmado: kit } } : p));
      }
    }
    res.json({ ok: true, confirmados: confirmadosValidos(entradaDe(l, r)) });
  } catch (err) {
    falhou(res, 'confirmar', err);
  }
}

// ── Rota 6c · Relatório final em PDF ─────────────────────────────────────────────────────────────────────────────────

/** POST /jornada-solar/obra/:card/relatorio-final: gera o PDF (sem dinheiro, contrato assinado nem recibo), guarda e devolve a URL assinada. */
async function rotaRelatorioFinal(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res, false);
  if (!g) return;
  try {
    const l = await ler(g, false);
    if (!podeDe(g, l, posicaoDe(l)).relatorio_final) { res.status(403).json({ ok: false, error: 'Você não pode gerar o relatório final desta venda.' }); return; }
    let feito: Awaited<ReturnType<typeof gerarRelatorioFinal>>;
    try { feito = await gerarRelatorioFinal({ nome: g.nome, socio: g.socio, card: g.card }); } catch (err) {
      logErro('relatório final (pdf)', err);
      res.status(503).json({ ok: false, error: 'Não consegui gerar o PDF agora. Tente de novo em 1 minuto.' });
      return;
    }
    if (!feito) { res.status(413).json({ ok: false, error: 'O relatório final ficou grande demais. Tire fotos do álbum.' }); return; }
    // O mesmo PDF vai ao cartão do Trello (se existir e o quadro não for público); se já havia um relatório lá, este entra com nome datado.
    const trello = await anexarRelatorioManual(g.card, { nome: g.nome }, feito.pdf);
    res.json({ ok: true, gerado_em: feito.gerado_em, url: (await lerRelatorioFinal(g.id))?.url ?? null, trello });
  } catch (err) {
    falhou(res, 'relatorio final', err);
  }
}

// ── Rota 7 · Concluir a etapa ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * A gravação da conclusão de uma etapa: o MESMO caminho do botão (`rotaEtapa`) e da conclusão automática da etapa 3 pelo Trello. Só GRAVA (nada de
 * mensagem aqui). Recusa se a obra está cancelada, se a etapa não é a da vez ou se falta item. `por` vai em `concluida_por`; `autorHistorico`, na linha
 * `concluir` do histórico, que é o que o robô "É sua" lê (autor de `POR_QUE_NAO_E_GENTE` não avisa).
 */
async function gravarConclusao(g: Guarda, l: Leitura, n: 1 | 2 | 3, autor: { por: string; autorHistorico: string }, liberar?: { pendentes: string[] }): Promise<EstadoJornada | Recusa> {
  return mudarJornada(g.id, baseDe(g, l), (e) => {
    if (e.cancelada) return { recusa: 'Venda cancelada.', http: 409 } as Recusa;
    if (etapaAtualDoEstado(e) !== n) return { recusa: 'Esta etapa não é a da vez.', http: 409 } as Recusa;
    const itens = itensDaEtapa(n, entradaDe(l, e));
    const falta = itens.filter((i) => !i.feito && !i.opcional);
    // Liberar por termo: a MESMA conta de pendências, mas ela não segura a conclusão. Sem pendência não há o que liberar.
    if (liberar) {
      if (!falta.length) return { recusa: 'Nada pendente: conclua normalmente.', http: 409 } as Recusa;
      liberar.pendentes = rotulosPendentes(falta.map((i) => i.texto));
    } else if (falta.length) {
      return {
        recusa: `Falta ${falta.length} ${falta.length === 1 ? 'item' : 'itens'}: ${falta.map((i) => i.texto).join(', ')}.`, http: 409,
        extra: { precisa: 'itens', falta: falta.map((i) => ({ chave: i.chave, texto: i.texto })) },
      } as Recusa;
    }
    const agora = new Date().toISOString();
    const fecha = { concluida_em: agora, concluida_por: autor.por };
    const etapas = { ...e.etapas } as EstadoJornada['etapas'];
    if (n === 1) { etapas[1] = { ...e.etapas[1], ...fecha }; etapas[2] = { ...e.etapas[2], aberta_em: e.etapas[2].aberta_em ?? agora }; }
    if (n === 2) { etapas[2] = { ...e.etapas[2], ...fecha }; etapas[3] = { ...e.etapas[3], aberta_em: e.etapas[3].aberta_em ?? agora }; }
    if (n === 3) { etapas[3] = { ...e.etapas[3], ...fecha }; etapas[4] = { aberta_em: e.etapas[4].aberta_em ?? agora }; }
    return {
      ...e, etapas, esperando: e.esperando && e.esperando.etapa === n ? null : e.esperando,
      historico: [...e.historico, { em: agora, por: autor.autorHistorico, acao: 'concluir' as const, etapa: n }].slice(-50),
    };
  });
}

/**
 * A conclusão automática da etapa 3 pelo Trello (parecer aprovado no cartão + arquivo do parecer): `gravarConclusao`, o mesmo caminho do botão, sem a
 * checagem de quem pode (não há pessoa). Só GRAVA; o aviso "É sua" é do tick. `autorHistorico` vem de `autorDaConclusaoAutomatica`. Obra finalizada,
 * cancelada, fechada ou fora da etapa 3 não é tocada. Quem chama já limita a obras COM cartão.
 */
export async function concluirEtapa3PeloTrello(card: CardVendido, autorHistorico: string): Promise<'concluiu' | 'nao_pronto' | 'ignorada'> {
  if (await obraFinalizada(card.id)) return 'ignorada';
  const ctx: Ctx = { linha: 'vendasolar', codigo: String(card.id), nome: AUTOR_TRELLO, socio: false, cliente: String(card.cliente_nome ?? ''), card };
  const g: Guarda = { nome: AUTOR_TRELLO, socio: false, adm: false, card, id: card.id, ctx };
  const l = await ler(g, true);
  if (!l.estado || l.estado.cancelada || l.obraEstado?.fechada || etapaAtualDoEstado(l.estado) !== 3) return 'ignorada';
  const r = await gravarConclusao(g, l, 3, { por: AUTOR_TRELLO, autorHistorico });
  return ehRecusa(r) ? 'nao_pronto' : 'concluiu';
}

async function rotaEtapa(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res, true);
  if (!g) return;
  const b = corpoDe(req);
  const n = b ? b.etapa : undefined;
  if (!b || (n !== 1 && n !== 2 && n !== 3)) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  try {
    const l = await ler(g, true);   // a proposta e a obra privada contam nos itens da etapa 1
    const vend = vendedorDe(g.card, l.estado);
    if (l.estado?.cancelada) { res.status(409).json({ ok: false, error: 'Venda cancelada.' }); return; }
    if (!podeConcluir(g.nome, n, vend)) { res.status(403).json({ ok: false, error: 'Só o dono conclui a etapa.' }); return; }
    const r = await gravarConclusao(g, l, n, { por: g.nome, autorHistorico: g.nome });
    if (ehRecusa(r)) { res.status(r.http).json({ ok: false, error: r.recusa, ...(r.extra ?? {}) }); return; }
    const numero = await depoisDeConcluir(g, l, n);
    res.json({ ok: true, etapa_atual: etapaAtualDoEstado(r), ...(numero ? { numero } : {}) });
  } catch (err) {
    falhou(res, 'etapa', err);
  }
}

/** O que a conclusão faz depois de gravar, igual para o botão normal e para a liberação por termo. Devolve o resultado do número (etapa 2) ou undefined. */
async function depoisDeConcluir(g: Guarda, l: Leitura, n: 1 | 2 | 3): Promise<Record<string, unknown> | undefined> {
  // Etapa 2 concluída sem número: tenta o número depois de gravar (a etapa conclui de qualquer jeito, SPEC 13).
  let numero: Record<string, unknown> | undefined;
  if (n === 2 && !l.lig.venda) {
    try {
      const rn = await tentarNumeroDaJornada(g.card, { nome: g.nome, socio: g.socio }, Date.now(), {});
      numero = rn.ok ? { ok: true, codigo: rn.codigo } : { ok: false, motivo: rn.motivo };
    } catch (err) { logErro('número ao concluir', err); numero = { ok: false, motivo: 'banco' }; }
  }
  // Etapa 2 concluída: o cartão do Trello sai sozinho se o equipamento da etapa 3 já está todo feito (depois do número, que ele exige).
  if (n === 2) dispararTrelloAutomatico(g.card, { nome: g.nome, socio: g.socio });
  return numero;
}

/**
 * POST /jornada-solar/obra/:card/liberar `{ etapa (1 a 3), aceite: true, motivo (10 a 300) }`: "Liberar a próxima etapa por minha conta" (03/12/2026). A etapa
 * da vez conclui COM as pendências (o mesmo caminho do botão, sem a checagem de itens), a próxima abre e o termo fica no JSON privado (`liberacoes`): quem,
 * quando, o motivo e o que estava pendente. Quem conclui a etapa (o dono ou o ADM) é quem libera. Sem pendência, 409: conclua normalmente.
 */
async function rotaLiberar(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res, true);
  if (!g) return;
  const b = corpoDe(req);
  const n = b ? b.etapa : undefined;
  if (!b || (n !== 1 && n !== 2 && n !== 3) || b.aceite !== true) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  const motivo = motivoDoTermo(b.motivo);
  if (!motivo) { res.status(400).json({ ok: false, error: `Diga o motivo, de ${MOTIVO_TERMO_MIN} a ${MOTIVO_TERMO_MAX} caracteres.` }); return; }
  try {
    const l = await ler(g, true);
    const vend = vendedorDe(g.card, l.estado);
    if (l.estado?.cancelada) { res.status(409).json({ ok: false, error: 'Venda cancelada.' }); return; }
    if (!podeConcluir(g.nome, n, vend)) { res.status(403).json({ ok: false, error: 'Só o dono da etapa libera a próxima.' }); return; }
    const liberar = { pendentes: [] as string[] };
    const r = await gravarConclusao(g, l, n, { por: g.nome, autorHistorico: g.nome }, liberar);
    if (ehRecusa(r)) { res.status(r.http).json({ ok: false, error: r.recusa }); return; }
    const numero = await depoisDeConcluir(g, l, n);
    // O termo no JSON privado: a conclusão já valeu, então uma falha aqui não a desfaz (a resposta avisa).
    // Uma segunda tentativa; falhando de novo, o aviso e o log com o card e a etapa (sem o motivo) para refazer à mão.
    let aviso: string | undefined;
    const agora = new Date().toISOString();
    const gr = await gravarComRetentativa(() => mudarPrivadoJornada(g.id, g.nome, (p) => ({ ...p, liberacoes: [...(p.liberacoes ?? []), { etapa: n as 1 | 2 | 3, em: agora, por: g.nome, motivo, pendentes: liberar.pendentes }].slice(-20) })));
    if (!gr.ok) { logErro(`liberar_termo card=${g.id} etapa=${n}`, gr.erro); aviso = 'A etapa foi liberada, mas não consegui gravar o termo agora. Avise o administrador.'; }
    res.json({ ok: true, liberada: true, etapa_atual: etapaAtualDoEstado(r), pendentes: liberar.pendentes, ...(numero ? { numero } : {}), ...(aviso ? { aviso } : {}) });
  } catch (err) {
    falhou(res, 'liberar', err);
  }
}

// ── Rota 8 · Esperando ──────────────────────────────────────────────────────────────────────────────────────────────────

async function rotaEsperar(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res, true);
  if (!g) return;
  const b = corpoDe(req);
  if (!b) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  const voltar = b.voltar === true;
  const motivo = b.motivo as MotivoEspera;
  const ate = typeof b.ate === 'string' ? b.ate : '';
  if (!voltar && (!MOTIVOS_ESPERA.includes(motivo) || !/^\d{4}-\d{2}-\d{2}$/.test(ate))) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  try {
    const l = await ler(g, false);
    const pos = posicaoDe(l);
    const pode = podeDe(g, l, pos);
    if (l.estado?.cancelada) { res.status(409).json({ ok: false, error: 'Venda cancelada.' }); return; }
    if (!pode.esperar) { res.status(403).json({ ok: false, error: 'Você não pode pôr esta obra em espera agora.' }); return; }
    const hoje = hojeDeBrasilia();
    if (!voltar) {
      let teto = somarDiasUteis(hoje, 5);
      const prot = l.estado?.etapas[3].protocolo;
      if (motivo === 'cemig' && pos.etapa === 3 && prot) {
        const cemig = prazoDaEtapa(3, l.estado).vence;
        if (cemig && cemig > teto) teto = cemig;
      }
      if (ate <= hoje || ate > teto) { res.status(400).json({ ok: false, error: `A espera vai até 5 dias úteis. Escolha até ${ddmm(teto)}.` }); return; }
    }
    const r = await mudarJornada(g.id, baseDe(g, l), (e) => {
      const agora = new Date().toISOString();
      const etapa = etapaAtualDoEstado(e);
      if (etapa < 1 || etapa > 3) return { recusa: 'Esta etapa não aceita espera.', http: 409 } as Recusa;
      return {
        ...e, esperando: voltar ? null : { motivo, ate, etapa: etapa as 1 | 2 | 3, em: agora, por: g.nome },
        historico: [...e.historico, { em: agora, por: g.nome, acao: voltar ? 'voltar' as const : 'esperar' as const, etapa }].slice(-50),
      };
    });
    if (ehRecusa(r)) { res.status(r.http).json({ ok: false, error: r.recusa }); return; }
    res.json({ ok: true, texto: voltar ? null : `Esperando até ${ddmm(ate)} · ${ROTULO_ESPERA[motivo]}` });
  } catch (err) {
    falhou(res, 'esperar', err);
  }
}

// ── Rota 9 · Cancelar e desfazer ───────────────────────────────────────────────────────────────────────────────────────

async function rotaCancelar(req: Request, res: Response, desfazer: boolean): Promise<void> {
  const g = await guardaObra(req, res, true);
  if (!g) return;
  const b = corpoDe(req);
  const motivo = b ? textoLimpo(b.motivo, 300) : null;
  if (!b || !motivo || motivo.length < 3) { res.status(400).json({ ok: false, error: 'Diga o motivo do cancelamento.' }); return; }
  try {
    const l = await ler(g, false);
    const pode = podeDe(g, l, posicaoDe(l));
    if (desfazer ? !pode.descancelar : !pode.cancelar) { res.status(403).json({ ok: false, error: desfazer ? 'Só o administrador desfaz o cancelamento.' : 'Você não pode cancelar esta venda.' }); return; }
    const agora = new Date().toISOString();
    // 1. O motivo no JSON privado. 2. O estado.
    await mudarPrivadoJornada(g.id, g.nome, (p) => (desfazer
      ? { ...p, descancelamentos: [...p.descancelamentos, { motivo, em: agora, por: g.nome }].slice(-10) }
      : { ...p, cancelamento: { motivo, em: agora, por: g.nome } }));
    const pos = posicaoDe(l);
    const r = await mudarJornada(g.id, baseDe(g, l), (e) => {
      if (desfazer) {
        return { ...e, cancelada: null, historico: [...e.historico, { em: agora, por: g.nome, acao: 'descancelar' as const, etapa: null }].slice(-50) };
      }
      return {
        ...e, cancelada: { em: agora, por: g.nome, etapa: Math.min(Math.max(pos.etapa ?? etapaAtualDoEstado(e), 1), 9), com_numero: !!l.lig.venda },
        historico: [...e.historico, { em: agora, por: g.nome, acao: 'cancelar' as const, etapa: Math.min(Math.max(pos.etapa ?? etapaAtualDoEstado(e), 1), 9) }].slice(-50),
      };
    });
    if (ehRecusa(r)) { res.status(r.http).json({ ok: false, error: r.recusa }); return; }
    res.json({ ok: true });
  } catch (err) {
    falhou(res, desfazer ? 'descancelar' : 'cancelar', err);
  }
}

// ── Rota 10 · Os papéis da SolarDoc ───────────────────────────────────────────────────────────────────────────────────

const CAMPOS_EMPRESA = [
  'endereco', 'cidade', 'uf', 'telefone', 'socio_adm', 'engenheiro_nome', 'engenheiro_cpf', 'engenheiro_crea', 'engenheiro_rg', 'engenheiro_nacionalidade',
  'engenheiro_estado_civil', 'engenheiro_profissao', 'engenheiro_endereco', 'tecnico_nome', 'tecnico_cpf', 'tecnico_rg', 'tecnico_crt_cft',
  'tecnico_nacionalidade', 'tecnico_estado_civil', 'tecnico_endereco', 'pix', 'conta',
] as const;
const ROTULO_FORMA: Record<FormaPagamento, string> = { pix: 'Pix', ted: 'TED', boleto: 'Boleto', cartao: 'Cartão', financiamento: 'Financiamento', dinheiro: 'Dinheiro' };

/**
 * Os campos do contrato solar (o 3º argumento do `generateFromTemplate('contratoSolar', ...)`), montados da proposta ligada, do cadastro e da venda.
 * Fase 2 da Jornada (06/11/2026): extraída da `rotaPapel` para o Termo de garantia recalcular o contrato de uma obra gerada antes de guardarmos as
 * garantias (D21). `v` lê um campo do cadastro.
 */
export function camposDoContratoDaObra(
  l: { proposta: Leitura['proposta'] }, v: (k: string) => string, venda: PrivadoJornada['venda'],
): Record<string, string | number> {
  const prop = l.proposta;
  // O kit VENDIDO: o kit editado da venda (a venda real) por cima da proposta ligada, item a item. Sem edição, é a proposta, como sempre foi.
  const daProposta = prop ? equipamentoDaProposta({ qtd_placas: prop.qtd_placas, inversor: prop.inversor, qtd_inversor: prop.qtd_inversor, dados: prop.dados }) : null;
  const equip = kitEfetivo(daProposta, venda?.kit);
  // A geração prometida (`mediaMensalGerada`) é a do sistema da PROPOSTA: com placas editadas que mudam o kWp (quantidade ou potência), vai em branco em vez de prometer a do sistema anterior.
  const kwpMudou = !!venda?.kit?.placas && (equip?.qtdPlacas !== daProposta?.qtdPlacas || equip?.potPlaca !== daProposta?.potPlaca);
  const dados = (prop?.dados ?? {}) as Record<string, unknown>;
  const kwp = equip?.qtdPlacas && equip.potPlaca ? equip.qtdPlacas * equip.potPlaca / 1000 : null;
  const gen = Number(dados.mediaMensalGerada);
  const cond = (venda?.pagamento ?? []).map((p) => `${ROTULO_FORMA[p.forma]} de R$ ${reaisBR(p.valor_centavos)}${p.obs ? ` (${p.obs})` : ''}`).join('; ');
  return {
    potencia_kwp: kwp ? String(Math.round(kwp * 100) / 100).replace('.', ',') : '',
    quantidade_modulos: equip?.qtdPlacas ? String(equip.qtdPlacas) : '', marca_modulos: equip?.modeloPlaca ?? '',
    quantidade_inversores: equip?.qtdInversor ? String(equip.qtdInversor) : '', marca_inversor: equip?.inversor ?? '',
    valor_total: reaisBR(venda?.valor_centavos ?? 0), condicoes_pagamento: cond ? `${cond}.` : '',
    prazo_projeto_dias: '5', prazo_aprovacao_dias: '40', prazo_instalacao_dias: String(dados.prazoInstalacao ?? '10'),
    garantia_modulos_anos: String(dados.garPaineis ?? '25'), garantia_inversor_anos: String(dados.garInv ?? '10'),
    garantia_instalacao_anos: String(dados.garInstalacao ?? '1'), garantia_instalacao_unidade: 'anos',
    geracao_media_kwh: !kwpMudou && Number.isFinite(gen) && gen > 0 ? String(Math.round(gen)) : '',
    foro_cidade: 'Uberlândia', endereco_instalacao: v('endereco_ponto'), versao_garantia: 2, garantia_resposta_dias: '2',
  };
}

/** As garantias, o kit e o emitente de um contrato, no formato que o `obra.json` guarda (D21). */
export function contratoDaObra(
  campos: Record<string, string | number>,
  quem: { cliente: { nome: string; cpf_cnpj: string; tipo: string; cidade: string; uf: string; endereco: string }; empresaNome: string; empresaCnpj: string; empresaTelefone: string },
  por: string, fonte: 'gerado' | 'recalculado', agora: string,
): ContratoObra {
  const t = (x: unknown): string => String(x ?? '').trim().slice(0, 160);
  const c = {
    versao_garantia: t(campos.versao_garantia), garantia_modulos_anos: t(campos.garantia_modulos_anos), garantia_inversor_anos: t(campos.garantia_inversor_anos),
    garantia_instalacao_anos: t(campos.garantia_instalacao_anos), garantia_instalacao_unidade: t(campos.garantia_instalacao_unidade),
    garantia_resposta_dias: t(campos.garantia_resposta_dias), empresa_nome: t(quem.empresaNome), empresa_cnpj: t(quem.empresaCnpj),
    empresa_telefone: t(quem.empresaTelefone), cliente_nome: t(quem.cliente.nome), cliente_doc: t(quem.cliente.cpf_cnpj), cliente_tipo: t(quem.cliente.tipo),
    endereco_instalacao: t(campos.endereco_instalacao || quem.cliente.endereco), cidade: t(quem.cliente.cidade), uf: t(quem.cliente.uf), kwp: t(campos.potencia_kwp),
    quantidade_modulos: t(campos.quantidade_modulos), marca_modulos: t(campos.marca_modulos), quantidade_inversores: t(campos.quantidade_inversores),
    marca_inversor: t(campos.marca_inversor),
  } as Record<(typeof CAMPOS_CONTRATO)[number], string>;
  return { gerado_em: agora, por, fonte, ...c };
}

/** Os dados do cadastro que entram nos papéis: o contratante e o outorgante da procuração (outra pessoa, quando o cadastro diz). */
function dadosDoPapel(l: Leitura) {
  const v = (k: string): string => String((l.cad.campos as Record<string, { valor?: string } | undefined>)[k]?.valor ?? '').trim();
  const outra = v('homologacao_mesmo') === 'outra_pessoa';
  const cliente = {
    nome: v('nome'), cpf_cnpj: v('cpf_cnpj'), tipo: tipoDoCadastro(l.cad), endereco: v('endereco'), bairro: v('bairro'), cidade: v('cidade'), uf: v('uf'), cep: v('cep'),
    nacionalidade: v('nacionalidade'), representante_nome: v('rep_nome'), representante_cpf: v('rep_cpf'), email: v('email'), telefone: v('telefone'),
  };
  const outorgante = outra
    ? { ...cliente, nome: v('tuc_nome'), cpf_cnpj: v('tuc_cpf_cnpj'), endereco: v('tuc_endereco'), bairro: v('tuc_bairro'), cidade: v('tuc_cidade'), uf: v('tuc_uf'), cep: v('tuc_cep'), nacionalidade: v('tuc_nacionalidade') }
    : cliente;
  return { v, cliente, outorgante };
}

/**
 * Os DADOS que o modelo recebe E IMPRIME (o que muda o texto do papel). Telefone, e-mail, nacionalidade e representante não entram: nenhum modelo imprime.
 * A empresa emitente vem do pedido, não da venda. Contrato (modelo 2): contratante (nome, CPF/CNPJ, PF ou PJ, endereço, bairro, cidade, UF) e os campos do contrato.
 * Procuração: modelos 1 e 2 imprimem o outorgante com CEP e a UC; o 3 não imprime nem CEP nem UC (marca `m` separa as duas famílias).
 * Recibo: null (nasce de pagamentos digitados na hora, não há com o que comparar).
 */
function entradaDoPapel(l: Leitura, tipo: TipoPapel, modelo: 1 | 2 | 3 = 1): Record<string, unknown> | null {
  const { v, cliente, outorgante } = dadosDoPapel(l);
  const fim = (c: typeof cliente) => ({ nome: c.nome, cpf_cnpj: c.cpf_cnpj, endereco: c.endereco, bairro: c.bairro, cidade: c.cidade, uf: c.uf });
  if (tipo === 'contrato') return { cliente: { ...fim(cliente), tipo: cliente.tipo }, campos: camposDoContratoDaObra(l, v, l.privado?.venda ?? null) };
  if (tipo === 'procuracao') {
    const concessionaria = v('concessionaria') || 'CEMIG';
    return modelo === 3 ? { m: '3', outorgante: fim(outorgante), concessionaria } : { m: '12', outorgante: { ...fim(outorgante), cep: outorgante.cep }, uc: v('unidade_consumidora'), concessionaria };
  }
  return null;
}

/** O papel gerado já não bate com os dados de agora? Sem `base` (papel antigo) ou sem dado para comparar (leitura que falhou), não. A procuração só está desatualizada se NENHUM modelo bate com a base. Não grava nada. */
function papelDesatualizado(l: Leitura, tipo: TipoPapel, base: string | null | undefined): boolean {
  if (!base || tipo === 'recibo' || !l.privado || (l.lig.proposta && !l.proposta)) return false;
  try { return ([1, 3] as const).slice(0, tipo === 'procuracao' ? 2 : 1).every((m) => estaDesatualizado(base, entradaDoPapel(l, tipo, m))); } catch { return false; }
}

function desatualizadosDe(l: Leitura, estado: EstadoJornada | null): { contrato: boolean; procuracao: boolean } {
  const pp = estado?.etapas[2].papeis;
  return { contrato: papelDesatualizado(l, 'contrato', pp?.contrato?.base), procuracao: papelDesatualizado(l, 'procuracao', pp?.procuracao?.base) };
}

/** Os papéis como a tela lê: o que já saía (`gerado_em`, `por`) mais `desatualizado` e `guardado` (a cópia existe para reabrir). Nunca sai a `base`. */
function papeisParaATela(pp: Record<TipoPapel, PapelGerado | null> | undefined, desat: { contrato: boolean; procuracao: boolean }) {
  const um = (t: TipoPapel) => {
    const p = pp?.[t];
    return p ? { gerado_em: p.gerado_em, por: p.por, desatualizado: t === 'recibo' ? false : desat[t], guardado: p.guardado === true } : null;
  };
  return { contrato: um('contrato'), procuracao: um('procuracao'), recibo: um('recibo') };
}

async function rotaPapel(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res, true);
  if (!g) return;
  const b = corpoDe(req);
  const tipo = b ? b.tipo as TipoPapel : undefined;
  if (!b || !TIPOS_PAPEL.includes(tipo as TipoPapel)) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  const modelo = b.modelo === undefined ? 1 : b.modelo;
  if (modelo !== 1 && modelo !== 2 && modelo !== 3) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  const empresaIn = b.empresa && typeof b.empresa === 'object' && !Array.isArray(b.empresa) ? b.empresa as Record<string, unknown> : {};
  const empresa: Record<string, string> = {};
  for (const k of CAMPOS_EMPRESA) {
    if (empresaIn[k] === undefined) continue;
    const t = textoLimpo(empresaIn[k], 160);
    if (t === null) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    empresa[k] = t;
  }
  // O recibo: número e de 1 a 6 pagamentos.
  const recibo = b.recibo && typeof b.recibo === 'object' && !Array.isArray(b.recibo) ? b.recibo as Record<string, unknown> : null;
  const pagamentos: Array<{ forma: string; data: string; valor: string }> = [];
  let numeroRecibo = '';
  if (tipo === 'recibo') {
    const pgs = recibo && Array.isArray(recibo.pagamentos) ? recibo.pagamentos : [];
    if (pgs.length < 1 || pgs.length > 6) { res.status(409).json({ ok: false, precisa: 'cadastro', faltam: ['pagamento'], error: 'Falta no cadastro: um pagamento.' }); return; }
    for (const p of pgs) {
      const po = p && typeof p === 'object' ? p as Record<string, unknown> : null;
      const v = po ? inteiroPositivo(po.valor_centavos, 10_000_000_000) : null;
      const data = po && typeof po.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(po.data) ? po.data : null;
      if (!po || v === null || !data || !FORMAS_PAGAMENTO.includes(po.forma as FormaPagamento)) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
      pagamentos.push({ forma: ROTULO_FORMA[po.forma as FormaPagamento], data: dataBR(data), valor: reaisBR(v) });
    }
    const nr = recibo && recibo.numero !== undefined ? textoLimpo(recibo.numero, 40) : '';
    if (nr === null) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    numeroRecibo = nr;
  }
  try {
    const l = await ler(g);
    const pos = posicaoDe(l);
    if (l.estado?.cancelada) { res.status(409).json({ ok: false, error: 'Venda cancelada.' }); return; }
    // Conta fechada: o contrato guardado (e o Termo que sai dele) não é regravado. Só o Thiago reabre.
    if (l.obraEstado?.fechada) { res.status(409).json({ ok: false, error: 'A conta desta obra está fechada. Só o Thiago reabre.' }); return; }
    const poderes = podeDe(g, l, pos);
    if (!poderes.gerar_papeis) { res.status(403).json({ ok: false, error: 'Você não pode gerar os papéis desta venda agora.' }); return; }
    // A mesma regra do GET /papel/:tipo: o conteúdo do contrato e do recibo leva o valor, então só volta a quem pode abri-lo (antes de gerar ou gravar qualquer coisa).
    if (!verPapel(tipo as TipoPapel, tipo === 'procuracao' || await veValorDaObra(g, l.estado))) {
      const msg = 'Só quem vê o valor da venda abre este papel.';
      res.status(403).json({ ok: false, erro: msg, error: msg }); return;
    }
    const { v, cliente, outorgante } = dadosDoPapel(l);
    const venda = l.privado?.venda ?? null;
    const faltam: string[] = [];
    if (tipo === 'contrato') {
      if (!cliente.nome) faltam.push('nome do contratante');
      if (!cliente.cpf_cnpj) faltam.push('CPF ou CNPJ do contratante');
      if (!cliente.endereco) faltam.push('endereço do contratante');
      if (!venda || !(venda.valor_centavos > 0)) faltam.push('valor vendido');
    } else if (tipo === 'procuracao') {
      if (!outorgante.nome) faltam.push('nome do outorgante');
      if (!outorgante.cpf_cnpj) faltam.push('CPF ou CNPJ do outorgante');
      if (!v('unidade_consumidora')) faltam.push('unidade consumidora');
    } else {
      if (!cliente.nome) faltam.push('nome do contratante');
      if (!cliente.cpf_cnpj) faltam.push('CPF ou CNPJ do contratante');
    }
    if (faltam.length) { res.status(409).json({ ok: false, precisa: 'cadastro', faltam, error: `Falta no cadastro: ${faltam.join(', ')}.` }); return; }
    // Trava do servidor: contrato e procuração só saem com a venda (placas, inversor, valor, pagamento) e o cliente (nome, endereço) CONFIRMADOS.
    // Telefone e e-mail não entram. O recibo não tem essa trava. Vale para gerar sempre; só LER o papel guardado é livre.
    // Obra antiga cuja linha da jornada NÃO existe no banco: ninguém pode confirmar (`pode.confirmar` exige o estado gravado; gravar um agora, sem a planilha, poderia voltar a obra de etapa),
    // então a trava não existe para ela. Linha que existe (mesmo com estado inválido) mantém a trava. A regra é `travaConfirmacaoVale`, a mesma de `pode.trava_confirmacao`.
    if (tipo !== 'recibo' && travaConfirmacaoVale(l)) {
      const itens = itensDaEtapa(1, entradaDe(l, l.estado));
      const ok = (c: string): boolean => !!itens.find((i) => i.chave === c)?.feito;
      const falta: Array<'venda' | 'cliente'> = [];
      if (!['placas', 'inversor', 'valor', 'pagamento'].every(ok)) falta.push('venda');
      if (!['nome', 'endereco'].every(ok)) falta.push('cliente');
      if (falta.length) {
        const msg = `Confirme ${falta.map((f) => (f === 'venda' ? 'os dados da venda (placas, inversor, valor e pagamento)' : 'o nome e o endereço do cliente')).join(' e ')} antes de gerar o papel.`;
        // Quem gera mas não confirma (o vendedor depois da etapa 1) não resolve sozinho, falte a venda ou o cliente: o texto manda procurar quem confirma (`pode.confirmar`: Giovanna e ADM).
        const msgFinal = !poderes.confirmar
          ? (falta.includes('venda') ? 'A venda precisa ser confirmada de novo. Peça à Giovanna ou ao ADM.' : 'O nome e o endereço do cliente precisam ser confirmados. Peça à Giovanna ou ao ADM.')
          : msg;
        res.status(409).json({ ok: false, erro: msgFinal, error: msgFinal, falta }); return;
      }
    }

    // O emitente é SEMPRE a AIOROS LTDA: o corpo do pedido só traz engenheiro, técnicos, endereço, telefone, Pix e conta.
    const emitente: Parameters<typeof generateFromTemplate>[1] = {
      ...empresa, nome: 'AIOROS LTDA', cnpj: '63.636.043/0001-88', nome_fantasia: 'AIOROS GROUP LTDA', cidade: empresa.cidade || 'Uberlândia', uf: empresa.uf || 'MG',
    };
    const prop = l.proposta;
    const equip = kitEfetivo(prop ? equipamentoDaProposta({ qtd_placas: prop.qtd_placas, inversor: prop.inversor, qtd_inversor: prop.qtd_inversor, dados: prop.dados }) : null, venda?.kit);   // o kWp do recibo é o do kit vendido
    const dados = (prop?.dados ?? {}) as Record<string, unknown>;
    const ano = new Date().getFullYear();
    let texto: string;
    let campos: Record<string, string | number> = {};
    if (tipo === 'contrato') {
      campos = camposDoContratoDaObra(l, v, venda);
      texto = generateFromTemplate('contratoSolar', emitente, cliente, campos, 2);
    } else if (tipo === 'procuracao') {
      texto = generateFromTemplate('procuracao', emitente, outorgante, {
        uc: v('unidade_consumidora'), concessionaria: v('concessionaria') || 'CEMIG', foro_cidade: 'Uberlândia',
      }, modelo as 1 | 2 | 3);
    } else {
      const dataContrato = l.estado?.etapas[2].papeis.contrato?.gerado_em ? dataBR(l.estado.etapas[2].papeis.contrato.gerado_em) : '';
      const kwp = equip?.qtdPlacas && equip.potPlaca ? equip.qtdPlacas * equip.potPlaca / 1000 : null;
      texto = generateFromTemplate('recibo', emitente, cliente, {
        numero: numeroRecibo || (l.lig.venda ? `${l.lig.venda.replace('#', '')}/${ano}` : `S/N/${ano}`),
        data_contrato: dataContrato, valor_contrato: reaisBR(venda?.valor_centavos ?? 0),
        descricao_servico: `instalação de usina fotovoltaica${kwp ? ` de ${String(Math.round(kwp * 100) / 100).replace('.', ',')} kWp` : ''}`,
        endereco_instalacao: v('endereco_ponto'), foro_cidade: 'Uberlândia', pagamentos, chave_pix: empresa.pix ?? '', conta: empresa.conta ?? '',
      }, 1);
    }
    const html = texto.startsWith('[[HTML]]');
    const conteudo = html ? limparHtmlPapel(texto.slice('[[HTML]]'.length)) : texto;
    // Grande demais para guardar (o bucket recusa acima de ~256 KB): recusa ANTES de gravar qualquer coisa.
    if (papelGrande(conteudo)) { const msg = 'O papel ficou grande demais para guardar. Reduza os textos do cadastro e tente de novo.'; res.status(413).json({ ok: false, erro: msg, error: msg }); return; }
    // D21: o contrato gerado guarda as garantias, o kit e o emitente usados (o Termo de garantia e a trava do Book leem daqui).
    let avisoContrato: string | undefined;
    if (tipo === 'contrato') {
      try {
        const guardado = contratoDaObra(campos, { cliente, empresaNome: emitente.nome, empresaCnpj: emitente.cnpj ?? '', empresaTelefone: empresa.telefone ?? '' }, g.nome, 'gerado', new Date().toISOString());
        const rr = await mudarObraPrivada(g.id, g.nome, null, null, (p) => ({ ...p, contrato: guardado }));
        if (ehRecusa(rr)) avisoContrato = 'Gerei o contrato, mas não guardei as garantias dele.';
      } catch (err) { logErro('guardar o contrato', err); avisoContrato = 'Gerei o contrato, mas não guardei as garantias dele.'; }
    }
    const agora = new Date().toISOString();
    let aviso: string | undefined = avisoContrato;
    const titulo = `${({ contrato: 'Contrato', procuracao: 'Procuração', recibo: 'Recibo' } as Record<TipoPapel, string>)[tipo as TipoPapel]} · ${cliente.nome}`;
    // A cópia do papel (a tela reabre o MESMO papel) e a impressão digital dos dados (para saber se ficou desatualizado). Recibo não tem base.
    let base: string | null = null;
    try { const ent = entradaDoPapel(l, tipo as TipoPapel, modelo as 1 | 2 | 3); base = ent ? hashDaEntrada(ent) : null; } catch (err) { logErro('impressão do papel', err); }
    let guardado = false;
    try {
      await gravarPapel(g.id, tipo as TipoPapel, g.nome, { conteudo, formato: html ? 'html' : 'texto', titulo, gerado_em: agora, por: g.nome, base });
      guardado = true;
    } catch (err) { logErro('guardar o papel', err); aviso = aviso ?? 'Gerei o papel, mas não guardei uma cópia para reabrir.'; }
    try {
      const r = await mudarJornada(g.id, baseDe(g, l), (e) => {
        if (e.cancelada) return { recusa: 'Venda cancelada.', http: 409 } as Recusa;
        const papeis = { ...e.etapas[2].papeis, [tipo as TipoPapel]: { gerado_em: agora, por: g.nome, ...(base ? { base } : {}), ...(guardado ? { guardado: true as const } : {}) } };
        return {
          ...e, etapas: { ...e.etapas, 2: { ...e.etapas[2], papeis } },
          historico: [...e.historico, { em: agora, por: g.nome, acao: `papel_${tipo}` as 'papel_contrato', etapa: 2 }].slice(-50),
        };
      });
      if (ehRecusa(r)) aviso = 'Gerei o papel, mas a obra mudou e não anotei a data.';
    } catch (err) { logErro('anotar o papel', err); aviso = 'Gerei o papel, mas não consegui anotar a data.'; }
    res.json({
      ok: true, tipo, formato: html ? 'html' : 'texto', conteudo, titulo, gerado_em: agora,
      ...(aviso ? { aviso } : {}),
    });
  } catch (err) {
    falhou(res, 'papel', err);
  }
}

/** Quem vê o valor da obra (a regra única `podeVerValorDaObra`). Falha ao ler os Ajustes fecha o dinheiro. */
async function veValorDaObra(g: Guarda, estado: EstadoJornada | null): Promise<boolean> {
  const vend = vendedorDe(g.card, estado);
  const ajustes = await lerAjustes().then((a) => a.ajustes, (e) => { logErro('ajustes', e); return { dinheiro_aberto: false }; });
  return podeVerValorDaObra(g, ajustes, !!vend && g.nome === vend);
}

/** A regra de abrir o papel guardado, uma só para o GET /papel/:tipo e para `pode.ver_papel`: contrato e recibo têm dinheiro (só quem vê o valor); a procuração segue a posse da obra. */
const verPapel = (tipo: TipoPapel, veValor: boolean): boolean => tipo === 'procuracao' || veValor;

/**
 * Abre o papel JÁ gerado e guardado (contrato, procuração ou recibo). Só lê: não gera nem grava nada. 404 quando não há cópia (obra antiga).
 * Contrato e recibo têm dinheiro: só quem vê o valor da obra (`podeVerValorDaObra`, a mesma regra do `contrato_externo`). A procuração segue a posse da obra.
 */
async function rotaPapelGuardado(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res);
  if (!g) return;
  const tipo = String(req.params.tipo);
  if (!TIPOS_PAPEL.includes(tipo as TipoPapel)) { res.status(400).json({ ok: false, error: MSG_PEDIDO, erro: MSG_PEDIDO }); return; }
  try {
    const [papel, l] = await Promise.all([lerPapel(g.id, tipo as TipoPapel), ler(g)]);
    if (!verPapel(tipo as TipoPapel, tipo === 'procuracao' || await veValorDaObra(g, l.estado))) {
      const msg = 'Só quem vê o valor da venda abre este papel.';
      res.status(403).json({ ok: false, erro: msg, error: msg }); return;
    }
    if (!papel) { const msg = 'Este papel não foi guardado. Gere de novo.'; res.status(404).json({ ok: false, erro: msg, error: msg }); return; }
    res.json({
      ok: true, tipo, conteudo: papel.conteudo, formato: papel.formato, titulo: papel.titulo, gerado_em: papel.gerado_em, por: papel.por,
      desatualizado: papelDesatualizado(l, tipo as TipoPapel, papel.base),
    });
  } catch (err) {
    falhou(res, 'papel guardado', err, true);
  }
}

// ── Rota 11 · Tentar o número de novo ─────────────────────────────────────────────────────────────────────────────────

async function rotaNumero(req: Request, res: Response): Promise<void> {
  const g = await guardaObra(req, res, true);
  if (!g) return;
  const b = corpoDe(req);
  if (!b || (b.novo !== undefined && typeof b.novo !== 'boolean')) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
  try {
    const l = await ler(g, false);
    const pode = podeDe(g, l, posicaoDe(l));
    if (l.lig.venda) { res.json({ ok: true, codigo: l.lig.venda }); return; }
    if (!pode.numero) { res.status(403).json({ ok: false, error: 'Você não pode pedir o número desta obra agora.' }); return; }
    if (b.novo === true && !g.adm) { res.status(403).json({ ok: false, error: 'Só o administrador cria o número novo.' }); return; }
    const r = await tentarNumeroDaJornada(g.card, { nome: g.nome, socio: g.socio }, Date.now(), { novo: b.novo === true });
    if (r.ok) { res.json({ ok: true, codigo: r.codigo }); return; }
    if (responderNumero409(res, r, g.adm)) return;
    responderErroDoAlocador(res, r.motivo as Parameters<typeof responderErroDoAlocador>[1]);
  } catch (err) {
    falhou(res, 'numero', err);
  }
}

// ── A montagem ────────────────────────────────────────────────────────────────────────────────────────────────────────

export function mountJornadaSolar(router: Router): void {
  // Montado AQUI DENTRO (não no topo do módulo): em CommonJS, uma importação em ciclo ainda é `undefined` no topo e derrubaria o boot.
  const base = [exigeConsultor, semCache];
  router.post('/vendas-solares/:card/vendido', ...base, rotaVendido);
  router.get('/jornada-solar/lista', ...base, rotaLista);
  router.get('/jornada-solar/obra/:card', ...base, rotaObra);
  router.get('/jornada-solar/planilha/:codigo', ...base, rotaObraPlanilha);
  router.post('/jornada-solar/obra/:card/trazer', ...base, rotaTrazer);
  router.put('/jornada-solar/obra/:card/venda', ...base, rotaVenda);
  router.post('/jornada-solar/obra/:card/proposta', ...base, rotaProposta);
  router.patch('/jornada-solar/obra/:card', ...base, rotaPatch);
  router.post('/jornada-solar/obra/:card/confirmar', ...base, rotaConfirmar);
  router.post('/jornada-solar/obra/:card/relatorio-final', ...base, rotaRelatorioFinal);
  router.post('/jornada-solar/obra/:card/etapa', ...base, rotaEtapa);
  router.post('/jornada-solar/obra/:card/liberar', ...base, rotaLiberar);
  router.post('/jornada-solar/obra/:card/esperar', ...base, rotaEsperar);
  router.post('/jornada-solar/obra/:card/cancelar', ...base, (req, res) => rotaCancelar(req, res, false));
  router.post('/jornada-solar/obra/:card/descancelar', ...base, (req, res) => rotaCancelar(req, res, true));
  router.post('/jornada-solar/obra/:card/papel', ...base, rotaPapel);
  router.get('/jornada-solar/obra/:card/papel/:tipo', ...base, rotaPapelGuardado);
  router.post('/jornada-solar/obra/:card/numero', ...base, rotaNumero);
  mountJornadaLerTudo(router);
}
