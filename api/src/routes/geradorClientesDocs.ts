import { SLOTS_FOTO_ENTREGA } from '../services/gerador/obraDocs';
import { Router, Request, Response, NextFunction } from 'express';
import { exigeConsultor } from './geradorDossie';
import { porteiroDosDocs, lerEmpresaDosDocs } from '../services/gerador/docsParceiro';
import { ehAdm, ehSocio, nomeSimples, podeVer } from '../services/gerador/solarObras';
import { podeVerValorDaObra } from '../services/gerador/jornadaDinheiro';
import { lerAjustes } from '../services/gerador/jornadaDinheiroBanco';
import {
  vendaSolarDoDono, codigosSolar, acessoVendaSolar, ErroVendaSolar, equipamentoDoCardParaRelatorio, type VendaSolarDoDono,
} from './geradorClientes';
import { lerLigacao } from '../services/gerador/vendaSolarHub';
import { jornadaEpAbertaDoCard } from '../services/gerador/jornadaEletropostoBanco';
import { tentarNumeroDaJornada } from './geradorJornadaNumero';
import { waitUntil } from '../utils/waitUntil';
import { SLOTS_LEITURA_AUTO, lerCadastroAutomatico } from '../services/gerador/cadastroLeituraAuto';
import { diaDeBrasilia } from '../services/agenda/viradaDoDia';
import { lerProposta, assinar, normalizarNome, ARQUIVOS_SOLAR } from '../services/gerador/dossieVenda';
import { celulaDe } from '../services/gerador/gestaoClientes';
import { lerCadastro, sobreporCadastro } from '../services/gerador/cadastroVenda';
import { celulaFicha, type CardVendido } from '../services/gerador/fichaEletroposto';
import {
  lerCardVendido, lerFichaComVersao, ErroFicha,
} from '../services/gerador/fichaEletropostoBanco';
import { docsEnvioLimiter, docsEnvioIpLimiter } from '../middleware/rateLimiter';
import {
  CATALOGO, SLOTS_FORA_DO_RELATORIO, SLOTS_DO_TRELLO_AUTO, extDoArquivo, mimeDoKmz, LIMITE_BYTES, LIMITE_TEXTO, LIMITES, ehLinha, codigoDeRota, itemDoCatalogo, mimeServeAoItem, normalizarMime, novoCaminho,
  lerCaminho, comArquivo, semArquivo, comVinculo, motivoSemEspaco, nomesParecidos, dadosSolarPlanilha, dadosVendaSolar, dadosEletroposto,
  equipamentoDaPlanilha, montarRelatorio, assinaturaBate, assinaturaPedeArquivoInteiro, comArquivoMovido, motivoSemEspacoParaMover, TIPOS_FORA_DA_HOMOLOGACAO,
  limiteDoItem, ehLinhaDeEmpresa, tetoDaVenda, SLOT_DO_DOSSIE_NA_VENDASOLAR, comArquivosTrocados, semSugestao, SLOTS_COM_DINHEIRO, normalizarLinkLocal, comLink, semLink, SLOT_A_CONFERIR,
  MIME_XML, LIMITE_XML_BYTES, mimeDoXml, ehDestinoProprio,
  type ArquivoDoc, type Linha, type RegistroDocs, type DocBruto, type DadosHomologacao, type ItemDoc, type SugestaoDoc, type EncaminhadoDoc,
} from '../services/gerador/docsCliente';
import { lerNfeXml } from '../services/gerador/nfeXml';
import { classificarArquivo, montarCandidatos, planejarMoverLote, CHAMADAS_POR_CLASSIFICACAO, type DestinosPermitidos, type ItemMoverLote } from '../services/gerador/anexador';
import { cotaDoAnexador, reservar, devolver } from '../services/gerador/leituraRegistro';
import { obraAbertaParaIa } from '../services/gerador/leituraGravacao';
import crypto from 'crypto';
import {
  ErroDocs, garantirBucketDocs, baixarObjeto, lerPrimeirosBytes, assinarEnvio, sondarObjeto, removerObjeto, assinarVarios, lerDocsComVersao, gravarDocs,
  lerVinculos, lerPropostaResumo, listarPropostasVendidas,
} from '../services/gerador/docsClienteBanco';
import { ErroCadastro, comTrava } from '../services/gerador/cadastroVendaBanco';
import { criarArquivoDoc } from '../services/gerador/docsRegistrar';
import { lerRotulos, gravarRotulos, rotuloManual, travaDaVenda, type Rotulos } from '../services/gerador/docsRotulos';
import { lerEstadoDoRegistro, ehCodigoDoAlocador } from '../services/gerador/vendaSolarRegistro';
import { paresDoGerador } from '../services/gerador/linhasGerador';

// ─────────────────────────────────────────────────────────────────────────────
// DOCUMENTOS e RELATÓRIO DE ENGENHARIA da ficha de clientes do /gerador (14/10/2026).
// Montadas dentro de /gerador. Todas exigem consultor logado (`exigeConsultor`) e respondem `Cache-Control: no-store`.
//
//   GET    /clientes/:linha/:codigo/docs                    itens, arquivos (URL de 5 min), vínculo (Solar), pode_remover
//   POST   /clientes/:linha/:codigo/docs/upload-url         { slot, mime, bytes } -> URL assinada de envio e caminho
//   POST   /clientes/:linha/:codigo/docs                    { slot, caminho } registra o que foi enviado
//   DELETE /clientes/:linha/:codigo/docs/:id                remove o arquivo e o metadado
//   PUT    /clientes/:linha/:codigo/docs/link               { slot, url } grava o link do endereço (só item com `link: true`, o `kmz`)
//   DELETE /clientes/:linha/:codigo/docs/link/:slot         tira o link (idempotente)
//   PATCH  /clientes/:linha/:codigo/docs/:id                { rotulo?: string, slot?: string, trocar?: true } renomeia e/ou move de item;
//          `trocar` com o destino de 1 arquivo só ocupado troca os dois de lugar numa gravação só (resposta traz `trocado`)
//   POST   .../docs/upload-url e .../docs                   aceitam `substitui: <id>` ("Trocar arquivo"): o novo toma o lugar do antigo
//          do mesmo item numa gravação só e o objeto antigo só é apagado depois dela
//          (o rótulo mora no bucket privado `cadastros-venda`, nunca no `system_state`; veja services/gerador/docsRotulos.ts)
//   POST   /clientes/vendasolar/:codigo/docs/classificar    { ids } (até 10, todos em `a_conferir`): a IA SUGERE o item de cada arquivo; grava `sugestao` no arquivo
//   POST   /clientes/vendasolar/:codigo/docs/mover-lote     { itens: [{ id, slot, trocar? }] } (até 50): leva os arquivos de `a_conferir` para os itens, numa gravação só
//          (`caixa` e `compra`, destinos que moram fora de `docs_cliente`, são recusados com `destino_proprio`)
//   POST   .../docs/anexar-caixa, .../docs/concluir-encaminhado e .../docs/anexar-compra: veja geradorClientesDocsDestinos.ts
//   GET    /clientes/solar/:codigo/sugestoes-proposta       propostas vendidas de nome parecido
//   POST   /clientes/solar/:codigo/vincular-proposta        { proposta }
//   GET    /clientes/:linha/:codigo/relatorio               relatório de engenharia (sem dinheiro, URL de 15 min)
//
// :linha é `solar` ou `eletroposto`. O código aceita `0057`, `57` e `#0057` (o `#` chega como %23) no Solar e o id do
// card no Eletroposto; a chave e o caminho guardam só dígitos.
//
// :linha `parceiro` (empresa do portal NEXUS, código = UUID) e `integrador` (quem só respondeu o quiz, código = id da linha de
// `eletroposto_parceria`): só lista, envio, registro, PATCH e DELETE do arquivo, e só para sócio
// (`porteiroDosDocs`, docsParceiro.ts). Empresa que não existe: 404.
//
// POSSE é a mesma da ficha da linha e é conferida ANTES de qualquer outra recusa (item, tipo, tamanho): venda
// inexistente e venda alheia respondem IGUAL (404, mesma mensagem), senão a ordem das recusas revelaria o código.
// O dono do Solar é o consultor EFETIVO (um sócio pode ter trocado); o do Eletroposto é `vendedor_nome` do card.
//
// O navegador NUNCA vai à rota `/gerador/dossie` (ela deixa qualquer consultor ler qualquer proposta). O dossiê da
// proposta vinculada é lido AQUI, depois da posse da venda. Quem pode vincular: o sócio escolhe qualquer proposta
// vendida; o consultor só as que têm o nome DELE em `consultor_nome` (o nome do cliente é editável por ele, então não
// vale como permissão; senão ligaria a CNH de um cliente alheio). As sugestões são as vendidas, do papel, de nome parecido.
//
// Nenhum caminho, nome de arquivo ou texto de erro do Storage vai para log: só o código do erro.
// ─────────────────────────────────────────────────────────────────────────────

const MSG_NAO_ACHEI = 'Venda não encontrada.';
const MSG_PEDIDO = 'Pedido inválido.';
const MSG_SUBSTITUI = 'O arquivo a trocar não está neste item. Atualize a lista.';
/**
 * Apaga do bucket o objeto do arquivo que acabou de ser trocado: 2 tentativas com uma espera curta. Se as duas falharem não há fila de
 * limpeza no projeto: o log leva só a venda e o id do arquivo (nunca o caminho nem dado pessoal) para o objeto não ficar órfão calado.
 * O registro já não aponta para ele e o caminho já está em `apagados`, então ninguém consegue abri-lo ou registrá-lo de novo.
 */
/** Os itens cujo arquivo novo pode fechar um portão das etapas 4 a 7: as 8 fotos da entrega e o termo, o álbum da carga e a foto do diário. */
const SLOTS_DO_PORTAO: readonly string[] = [...SLOTS_FOTO_ENTREGA, 'ent_termo_assinado', 'log_conferencia', 'obra_foto'];

export async function apagarAntigo(ctx: Ctx, antigo: ArquivoDoc): Promise<void> {
  for (let t = 0; t < 2; t++) {
    try { await removerObjeto(antigo.caminho); return; } catch (e) {
      if (t === 0) await new Promise((r) => setTimeout(r, 300));
      else console.error(`[ficha-docs] objeto antigo ficou no bucket e precisa de limpeza (venda ${ctx.linha}:${ctx.codigo}, arquivo ${antigo.id})`, e instanceof ErroDocs ? e.codigo : 'interno');
    }
  }
}
/** O nome que a PESSOA deu ao arquivo antigo passa para o novo; o nome da IA e o tipo lido eram do conteúdo antigo e saem. Falha só vai para o log. */
async function levarRotulo(ctx: Ctx, antigoId: string, novoId: string, agora: string): Promise<void> {
  try {
    await comTrava(travaDaVenda(ctx.linha, ctx.codigo), ctx.nome, async () => {
      const rot = await lerRotulos(ctx.linha, ctx.codigo);
      const r = rot.rotulos[antigoId];
      if (!r && !(antigoId in rot.tipos)) return;
      if (r && r.fonte === 'manual') rot.rotulos[novoId] = { ...r, em: agora };
      delete rot.rotulos[antigoId]; delete rot.tipos[antigoId];
      await gravarRotulos(ctx.linha, ctx.codigo, rot, agora);
    });
  } catch (e) { logErro('levar o nome do arquivo trocado falhou', e); }
}
/** `substitui` do corpo: '' = não pediu; o id (36 caracteres) quando pediu; null = veio em formato inválido. */
const substituiDe = (b: Record<string, unknown>): string | null => {
  if (b.substitui === undefined) return '';
  return typeof b.substitui === 'string' && /^[0-9a-f-]{36}$/.test(b.substitui) ? b.substitui : null;
};
const MSG_LER = 'Não consegui ler os dados agora. Tente de novo em instantes.';
const MSG_DO_GERADOR = 'Este cliente é do /gerador. Anexe pelo card.';
const MSG_GRAVAR = 'Não consegui gravar agora. Tente de novo.';
const TENTATIVAS = 4;
/** Anexador: quantos arquivos a IA classifica por chamada e quantos itens o lote move por chamada. */
const MAX_IDS_CLASSIFICAR = 10;
const MAX_ITENS_MOVER_LOTE = 50;
/** As linhas que têm o Anexador (`classificar` e `mover-lote`): a venda solar pelo card (05/12/2026) e o eletroposto (14/12/2026). */
const LINHAS_DO_ANEXADOR: readonly string[] = ['vendasolar', 'eletroposto'];
interface ItemClassificado { id: string; slot: string | null; confianca: 'alta' | 'media' | 'baixa'; motivo: string }

/** Roda `fn` para cada item, no máximo `n` ao mesmo tempo. Nunca lança por causa de um item (quem chama cuida do próprio erro). */
async function emParalelo<T>(itens: readonly T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let prox = 0;
  const trabalhador = async (): Promise<void> => {
    while (prox < itens.length) {
      const x = itens[prox++];
      try { await fn(x); } catch (e) { logErro('classificar um arquivo falhou', e); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, trabalhador));
}
const SEG_URL_DOCS = 300;        // 5 min
const SEG_URL_RELATORIO = 900;   // 15 min

export function semCache(_req: Request, res: Response, next: NextFunction): void {
  res.set('Cache-Control', 'no-store');
  next();
}

const quem = (req: Request): { nome: string; socio: boolean } => {
  const nome = String((req as any).consultor?.nome || '');
  return { nome, socio: ehSocio(nome) };
};

const logErro = (que: string, err: unknown): void =>
  console.error(`[ficha-docs] ${que}`, err instanceof ErroDocs ? err.codigo : err instanceof ErroFicha ? err.codigo : (err as { codigo?: unknown } | null)?.codigo ?? 'interno');

/**
 * Escrita de documento (ou ligação de proposta) em `solar/<N>` quando o N é um código do ALOCADOR (fase 2): o cliente nasceu do card e os
 * documentos moram em `vendasolar/<card>`. Se a tela perde o card (camada do Gerador fora, par pulado, venda desfeita), o anexo iria para
 * `solar/<N>` e sumiria da ficha depois. Mesmo critério da trava das colunas pessoais: registro do alocador (válido ou não) OU ligação
 * `por: 'gerador'` com o código. Devolve true depois de responder (400 ou 503). Eletroposto e `vendasolar` passam direto.
 */
async function recusaSolarDoAlocador(ctx: Ctx, res: Response): Promise<boolean> {
  if (ctx.linha !== 'solar') return false;
  try {
    const cod = `#${ctx.codigo.padStart(4, '0')}`;
    let doAlocador = (await lerEstadoDoRegistro(cod)).estado !== 'ausente';
    if (!doAlocador) {
      // Registro apagado, ligação ainda marcada como do Gerador. Sem a camada do Gerador só vale o registro (acima).
      try {
        for (const p of (await paresDoGerador()).filter((x) => x.codigo === cod)) {
          if (await ehCodigoDoAlocador({ venda: p.codigo, por: p.por }, p.card)) { doAlocador = true; break; }
        }
      } catch { /* camada do Gerador fora: vale o registro */ }
    }
    if (!doAlocador) return false;
    res.status(400).json({ ok: false, error: MSG_DO_GERADOR });
    return true;
  } catch (err) {
    logErro('registro do código indisponível', err);
    res.status(503).json({ ok: false, error: MSG_LER });
    return true;
  }
}

export interface Ctx {
  linha: Linha;
  /** Só dígitos: o que vai na chave e no caminho. */
  codigo: string;
  nome: string;
  socio: boolean;
  cliente: string;
  solar?: VendaSolarDoDono;
  card?: CardVendido;
}

/** O pedido falhou por erro de leitura/gravação: responde e devolve true. */
function falhou(res: Response, que: string, err: unknown): void {
  logErro(que, err);
  if (err instanceof ErroDocs) { res.status(err.http).json({ ok: false, error: err.mensagem }); return; }
  if (err instanceof ErroVendaSolar) { res.status(err.http).json({ ok: false, error: MSG_LER }); return; }
  res.status(500).json({ ok: false, error: MSG_LER });
}

/**
 * Formato da linha e do código (400), depois a POSSE (404 igual para inexistente e alheia). Devolve null depois de
 * responder. Nada além disto é conferido antes da posse.
 */
export async function contexto(req: Request, res: Response, linhaFixa?: Linha, opcoes?: { envioPelaJornada?: boolean; aceitaEmpresa?: boolean }): Promise<Ctx | null> {
  const { nome, socio } = quem(req);
  const linha = linhaFixa ?? req.params.linha;
  if (!ehLinha(linha)) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return null; }
  // As linhas de empresa só entram na rota que pede (as que também passam pelo `porteiroDosDocs`): relatório, link e anexador são de venda.
  if (ehLinhaDeEmpresa(linha) && !opcoes?.aceitaEmpresa) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return null; }
  const codigo = codigoDeRota(linha, req.params.codigo);
  if (!codigo) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return null; }
  try {
    if (linha === 'parceiro' || linha === 'integrador') {
      // Quem chegou aqui já passou no porteiro (só sócio); falta a empresa existir.
      const p = await lerEmpresaDosDocs(linha, codigo);
      if (!p) { res.status(404).json({ ok: false, error: 'Empresa não encontrada.' }); return null; }
      return { linha, codigo, nome, socio, cliente: p.empresa };
    }
    if (linha === 'solar') {
      const s = await vendaSolarDoDono(nome, socio, `#${codigo.padStart(4, '0')}`);
      if (!s) { res.status(404).json({ ok: false, error: MSG_NAO_ACHEI }); return null; }
      const col = s.cols.find((c) => c.chave === 'cliente');
      const v = col ? celulaDe(col, s.venda.celulas[col.indice] ?? '', s.reg).valor : '';
      return { linha, codigo, nome, socio, cliente: typeof v === 'string' ? v : '', solar: s };
    }
    if (linha === 'vendasolar') {
      // Venda solar pelo card: o card existe, é SOLAR e está `fechou`; vê quem é o vendedor do card, o consultor da venda da
      // planilha ligada a ele, ou sócio. Inexistente, de eletroposto, não vendido e alheio respondem IGUAL (404).
      const c = await acessoVendaSolar(nome, socio, Number(codigo));
      if (!c) { res.status(404).json({ ok: false, error: MSG_NAO_ACHEI }); return null; }
      return { linha, codigo, nome, socio, cliente: String(c.cliente_nome ?? ''), card: c };
    }
    const card = await lerCardVendido(Number(codigo));
    // Jornada do eletroposto (13/12/2026; ordem do dono: qualquer pessoa logada conclui qualquer etapa): quem não é sócio nem vendedor do card ENVIA anexo
    // quando o card tem jornada aberta e não cancelada. Vale nas rotas marcadas com `opcoes.envioPelaJornada` (envio, lista, classificar e mover-lote), só na linha eletroposto; remover e trocar seguem só para sócio ou vendedor.
    const pelaJornada = !!card && !!opcoes?.envioPelaJornada && !(socio || podeVer(nome, String(card.vendedor_nome ?? ''))) && await jornadaEpAbertaDoCard(card.id);
    if (!card || !(socio || podeVer(nome, String(card.vendedor_nome ?? '')) || pelaJornada)) {
      res.status(404).json({ ok: false, error: MSG_NAO_ACHEI });
      return null;
    }
    return { linha, codigo, nome, socio, cliente: String(card.cliente_nome ?? ''), card };
  } catch (err) {
    falhou(res, 'posse falhou', err);
    return null;
  }
}

/**
 * Quem vê os itens com preço (`SLOTS_COM_DINHEIRO`, o orçamento) da venda solar: a regra única `podeVerValorDaObra` (dinheiro aberto, ADM, Giovanna ou o
 * vendedor do card). Falha ao ler os Ajustes fecha o dinheiro. Fora da venda solar pelo card, não há item com preço: vale para todos.
 */
export async function veDinheiroDaVenda(ctx: Ctx): Promise<boolean> {
  if (ctx.linha !== 'vendasolar' || !ctx.card) return true;
  const ajustes = await lerAjustes().then((a) => a.ajustes, (e) => { logErro('ajustes', e); return { dinheiro_aberto: false }; });
  const vendedor = nomeSimples((ctx.card as { vendedor_nome?: unknown }).vendedor_nome);
  return podeVerValorDaObra({ nome: ctx.nome, adm: ehAdm(ctx.nome) }, ajustes, !!vendedor && ctx.nome === vendedor);
}
export const MSG_SEM_DINHEIRO = 'Você não vê o valor desta venda.';

/** Corpo precisa ser objeto simples; chave a mais é ignorada (nunca gravada). */
const corpoDe = (req: Request): Record<string, unknown> | null => {
  const b = req.body;
  return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
};

/** `rot`: os rótulos da venda (null = não há ou não foram lidos). `rotulo` e `rotulo_fonte` só saem quando há rótulo. */
const lerNaTela = (a: { id: string; slot: string; mime: string; bytes: number; em: string; por: string; caminho: string; sugestao?: SugestaoDoc; encaminhado?: EncaminhadoDoc }, urls: Map<string, string>, rot?: Rotulos | null) => {
  const r = rot?.rotulos[a.id];
  return {
    id: a.id, slot: a.slot, mime: a.mime, bytes: a.bytes, em: a.em, por: a.por, url: urls.get(a.caminho) ?? null,
    ...(r ? { rotulo: r.rotulo, rotulo_fonte: r.fonte } : {}),
    // Anexador: o palpite da IA para o arquivo que espera em `a_conferir` (`{ slot, confianca, motivo, em }`).
    ...(a.sugestao ? { sugestao: a.sugestao } : {}),
    // Anexador: o arquivo da espera que já foi levado ao caixa (`{ destino, arquivo_path, em }`) ou está sendo levado à compra, para a tela retomar de onde parou.
    ...(a.encaminhado ? { encaminhado: a.encaminhado } : {}),
  };
};

/** Lê os rótulos sem nunca derrubar quem chama: falha vira null (e só o código do erro vai para o log). */
async function rotulosOuNulo(ctx: Ctx): Promise<{ rot: Rotulos | null; indisponivel: boolean }> {
  try { return { rot: await lerRotulos(ctx.linha, ctx.codigo), indisponivel: false }; } catch (err) {
    logErro('rótulos indisponíveis', err);
    return { rot: null, indisponivel: true };
  }
}

const mimeDoDossie = (tipo: unknown, path: string): string => {
  const t = normalizarMime(tipo);
  if (t) return t;
  const ext = /\.([a-z0-9]{2,5})$/i.exec(path)?.[1]?.toLowerCase();
  return ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
};

/** `path` e `tamanho` ficam no servidor (a leitura por IA baixa o arquivo); a resposta das rotas leva só slot, mime e url. */
interface ArqVinculado { slot: string; mime: string; url: string | null; path: string; bytes: number; em: string }

/**
 * Os arquivos do dossiê da proposta vinculada, lidos pelo servidor. A resposta das rotas leva só slot, mime e url: `nome` (o
 * nome original) fica aqui. URL que não assinou vem null (quem chama decide); falha de leitura vira `indisponivel`.
 * `soDaProposta` (venda solar pelo card): os caminhos vêm de `propostas.dados`, que é editável, então só vale o que começa pelo
 * código da PROPOSTA (`<codigo>/...`); senão um caminho injetado faria o servidor assinar (ou baixar) o arquivo de outra venda.
 * A linha `solar` (já em produção) NÃO usa a trava: o comportamento dela não mudou.
 */
async function lerDossieVinculado(
  proposta: string, segundos: number, comUrl = true, soDaProposta = false,
): Promise<{ arquivos: ArqVinculado[]; indisponivel: boolean }> {
  try {
    const p = await lerProposta(proposta);
    if (!p) return { arquivos: [], indisponivel: false };
    const pedidos: Array<{ slot: string; mime: string; path: string; bytes: number; em: string }> = [];
    for (const s of ARQUIVOS_SOLAR) {
      for (const a of p.dossie.arquivos[s.key] ?? []) {
        if (soDaProposta && (typeof a.path !== 'string' || !a.path.startsWith(`${proposta}/`) || a.path.includes('..'))) {
          console.error('[ficha-docs] caminho do dossiê fora da proposta', 'caminho_fora');
          continue;
        }
        pedidos.push({ slot: s.key, mime: mimeDoDossie(a.tipo, a.path), path: a.path, bytes: Number(a.bytes) || 0, em: String(a.em ?? '') });
      }
    }
    const urls = await Promise.all(pedidos.map(async (x) => {
      if (!comUrl) return null;
      try { return await assinar(x.path, segundos); } catch { return null; }
    }));
    return { arquivos: pedidos.map((x, i) => ({ ...x, url: urls[i] })), indisponivel: false };
  } catch (err) {
    logErro('dossiê vinculado falhou', err);
    return { arquivos: [], indisponivel: true };
  }
}

/**
 * A proposta ligada ao card (venda solar pelo card), conferida de novo na LEITURA: o vínculo mora no `system_state`, que a chave
 * pública do banco principal alcança, e um vínculo injetado serviria o dossiê (CNH, conta de luz) de outra proposta. Vale só se a
 * proposta existe, está vendida e é do papel (sócio, ou o nome DELE em `consultor_nome`). null = nada ligado ou não vale.
 */
export async function propostaLigadaAoCard(ctx: Ctx): Promise<string | null> {
  const { lig } = await lerLigacao(Number(ctx.codigo));
  if (!lig.proposta) return null;
  const p = await lerPropostaResumo(lig.proposta);
  if (p && p.vendido && propostaDoPapel(ctx, p.consultor_nome)) return lig.proposta;
  console.error('[ficha-docs] vínculo fora do papel', 'vinculo_fora');
  return null;
}

/** O slot do dossiê no catálogo da `vendasolar`, ou null (slot que o catálogo não tem). */
const slotDaVendaSolar = (slotDoDossie: string): string | null => SLOT_DO_DOSSIE_NA_VENDASOLAR[slotDoDossie] ?? null;

/**
 * Os arquivos do dossiê da proposta ligada ao card, já nos itens da `vendasolar` (`documento` vira `documento_titular`).
 * Só leitura: o dossiê não migra. `jpg` vira `jpeg`. null = nada ligado (ou o vínculo não vale).
 */
export async function dossieDaVendaSolar(ctx: Ctx, segundos: number, comUrl = true) {
  const proposta = await propostaLigadaAoCard(ctx);
  if (!proposta) return null;
  const d = await lerDossieVinculado(proposta, segundos, comUrl, true);
  const arquivos = d.arquivos.flatMap((a) => {
    const slot = slotDaVendaSolar(a.slot);
    return slot ? [{ ...a, slot, mime: a.mime === 'image/jpg' ? 'image/jpeg' : a.mime }] : [];
  });
  return { proposta, arquivos, indisponivel: d.indisponivel };
}

/**
 * O vínculo, conferido de novo na LEITURA. O vínculo mora no `system_state`, acessível pela chave do banco principal: um
 * vínculo injetado serviria o dossiê (CNH, conta de luz) de outra proposta. Quem não é sócio só enxerga o vínculo cuja
 * proposta é dele (`propostaDoPapel`, a mesma regra do vincular); os outros são ignorados, com log só do código.
 */
async function vinculoDaLeitura(ctx: Ctx, reg: RegistroDocs): Promise<string | null> {
  if (!reg.vinculo) return null;
  if (ctx.socio) return reg.vinculo.proposta;
  const p = await lerPropostaResumo(reg.vinculo.proposta);
  if (p && propostaDoPapel(ctx, p.consultor_nome)) return reg.vinculo.proposta;
  console.error('[ficha-docs] vínculo fora do papel', 'vinculo_fora');
  return null;
}

async function blocoVinculo(ctx: Ctx, reg: RegistroDocs, segundos: number) {
  const proposta = await vinculoDaLeitura(ctx, reg);
  if (!proposta) return null;
  const d = await lerDossieVinculado(proposta, segundos);
  return {
    proposta,
    arquivos: d.arquivos.filter((a) => a.url).map((a) => ({ slot: a.slot, mime: a.mime, url: a.url as string })),
    ...(d.indisponivel ? { indisponivel: true } : {}),
  };
}

/**
 * O campo `dossie` do GET dos documentos da `vendasolar`: `{ proposta, arquivos: [{ slot, url, mime, de: 'dossie' }] }`, ou null
 * quando não há proposta ligada. Falha de leitura NUNCA derruba a lista: vira `dossie: null` e `dossie_indisponivel: true`.
 */
async function blocoDossieVendaSolar(ctx: Ctx): Promise<Record<string, unknown>> {
  try {
    const d = await dossieDaVendaSolar(ctx, SEG_URL_DOCS);
    if (!d) return { dossie: null };
    return {
      dossie: {
        proposta: d.proposta,
        arquivos: d.arquivos.filter((a) => a.url).map((a) => ({ slot: a.slot, url: a.url as string, mime: a.mime, de: 'dossie' })),
        ...(d.indisponivel ? { indisponivel: true } : {}),
      },
    };
  } catch (err) {
    logErro('dossiê da venda solar falhou', err);
    return { dossie: null, dossie_indisponivel: true };
  }
}

/**
 * Lê o registro da venda e descarta o arquivo cujo caminho não é da MESMA linha e do MESMO código da chave. O
 * `system_state` é acessível pela chave do banco principal: sem isto, um caminho injetado numa venda faria a API assinar
 * (ou apagar) o objeto de outra. O descarte vale para a resposta e para a próxima gravação, que o limpa do registro.
 */
export async function lerDocs(ctx: Ctx): Promise<{ reg: RegistroDocs; versao: string | null }> {
  const l = await lerDocsComVersao(ctx.linha, ctx.codigo);
  const validos = l.reg.arquivos.filter((a) => {
    const c = lerCaminho(a.caminho);
    return !!c && c.linha === ctx.linha && c.codigo === ctx.codigo;
  });
  if (validos.length !== l.reg.arquivos.length) console.error('[ficha-docs] caminho fora da venda', 'caminho_fora');
  return { reg: { ...l.reg, arquivos: validos }, versao: l.versao };
}

/**
 * O que acontece DEPOIS que um arquivo ficou registrado num item da venda solar (upload direto OU movido de `a_conferir`): o MESMO comportamento nos dois.
 *  - Fase 1 da Jornada (05/11/2026, SPEC 13): o par contrato + procuração assinados dá o número, no servidor. Chamada longa: o alocador lê o quadro do Trello
 *    inteiro (até 150 s), e quem chama espera, de propósito. Devolve `numero` para a resposta do upload.
 *  - Cabeçalho automático da etapa 1: CNH ou conta de luz (item legível) é lida em segundo plano e completa os campos VAZIOS do cadastro. Nunca derruba nada.
 *  - Jornada (18/11/2026): datasheet, KMZ, contrato ou procuração podem fechar o bloco equipamento da etapa 3; o cartão do Trello sai sozinho em segundo plano.
 *  - Obra nova (19/11/2026): foto da entrega, termo, foto da carga ou do diário podem ter fechado um portão (confere com autor em dois tempos; falha vira log).
 * O arquivo em `a_conferir` NUNCA dispara nada (nada o lê antes da confirmação). Só a venda solar pelo card tem ganchos. Com `lote`, as leituras, o Trello e o
 * portão não rodam aqui: o item entra na lista do lote e quem chama dispara tudo UMA vez no fim (`fecharGanchosDoLote`), sem 50 leituras e 50 conferências de portão ao mesmo tempo.
 */
export interface LoteGanchos { leituras: string[]; trello: boolean; portao: string[] }
const novoLote = (): LoteGanchos => ({ leituras: [], trello: false, portao: [] });

const GERA_NUMERO: readonly string[] = ['contrato_assinado', 'procuracao'];
/** O número da obra depois de contrato ou procuração (nunca lança). `{ ok, codigo }` ou `{ ok: false, motivo }`. */
async function tentarNumero(ctx: Ctx, inicio: number): Promise<Record<string, unknown> | undefined> {
  if (!ctx.card) return undefined;
  try {
    const rn = await tentarNumeroDaJornada(ctx.card, { nome: ctx.nome, socio: ctx.socio }, inicio, {});
    return rn.ok ? { ok: true, codigo: rn.codigo } : { ok: false, motivo: rn.motivo };
  } catch (e) { logErro('número depois do anexo', e); return { ok: false, motivo: 'banco' }; }
}

export async function depoisDeRegistrar(
  ctx: Ctx, arq: ArquivoDoc, o: { inicio?: number; lote?: LoteGanchos } = {},
): Promise<{ numero?: Record<string, unknown> }> {
  if (ctx.linha !== 'vendasolar' || !ctx.card || arq.slot === SLOT_A_CONFERIR) return {};
  const card = ctx.card;
  let numero: Record<string, unknown> | undefined;
  // No lote o número NÃO sai daqui: cada tentativa leva até 150 s, e o lote chama `tentarNumero` UMA vez no fim.
  if (!o.lote && GERA_NUMERO.includes(arq.slot)) numero = await tentarNumero(ctx, o.inicio ?? Date.now());
  if (SLOTS_LEITURA_AUTO.includes(arq.slot)) {
    if (o.lote) o.lote.leituras.push(arq.id);
    else waitUntil(lerCadastroAutomatico({ card, nome: ctx.nome, arquivoId: arq.id }).then(() => undefined, (e) => logErro('leitura automática', e)));
  }
  if (SLOTS_DO_TRELLO_AUTO.includes(arq.slot)) {
    if (o.lote) o.lote.trello = true;
    else disparaTrelloAuto(ctx);
  }
  if (SLOTS_DO_PORTAO.includes(arq.slot)) {
    if (o.lote) o.lote.portao.push(arq.id);
    else { try { await (await import('./geradorJornadaSincronia')).sincronizarAposAnexo(ctx, arq.id); } catch (e) { logErro('portão depois do anexo', e); } }
  }
  return numero ? { numero } : {};
}

/** O cartão do Trello sai sozinho em segundo plano (idempotente; falha só vira log). `import()` por causa do ciclo de módulos. */
function disparaTrelloAuto(ctx: Ctx): void {
  if (!ctx.card) return;
  const dono = { nome: ctx.nome, socio: ctx.socio };
  const card = ctx.card;
  waitUntil(import('./geradorJornadaTrelloAuto').then((m) => m.tentarTrelloAutomatico(card, dono)).then(() => undefined).catch((e) => logErro('trello automático', e)));
}

/** Dispara de uma vez o que o lote juntou: as leituras UMA DE CADA VEZ (a cota é de 20 por hora; o que passar fica pendente para o GET da obra), o Trello uma vez e o portão uma vez. */
async function fecharGanchosDoLote(ctx: Ctx, lote: LoteGanchos): Promise<void> {
  const card = ctx.card;
  if (!card) return;
  if (lote.leituras.length) {
    const ids = [...lote.leituras];
    waitUntil((async () => {
      for (const arquivoId of ids) {
        try { await lerCadastroAutomatico({ card, nome: ctx.nome, arquivoId }); } catch (e) { logErro('leitura automática', e); }
      }
    })());
  }
  if (lote.trello) disparaTrelloAuto(ctx);
  if (lote.portao.length) {
    try { await (await import('./geradorJornadaSincronia')).sincronizarAposAnexo(ctx, lote.portao); } catch (e) { logErro('portão depois do anexo', e); }
  }
}

export function mountClientesDocs(router: Router): void {
  const base = [exigeConsultor, semCache];
  // Só os dois POSTs de anexo (o global não os conta): teto por IP ANTES do login, depois o login, depois o teto por pessoa.
  const envio = [docsEnvioIpLimiter, porteiroDosDocs, semCache, docsEnvioLimiter];
  const doArquivo = [porteiroDosDocs, semCache];   // lista, PATCH e DELETE: as que também atendem as linhas de empresa

  // ── Lista ──────────────────────────────────────────────────────────────────
  router.get('/clientes/:linha/:codigo/docs', ...doArquivo, async (req: Request, res: Response) => {
    // Eletroposto (ordem do dono, 14/12/2026: "pode ser tudo feito por todos"): ver a lista segue a regra do envio (jornada aberta). Fora do eletroposto nada muda.
    const ctx = await contexto(req, res, undefined, { envioPelaJornada: true, aceitaEmpresa: true });
    if (!ctx) return;
    try {
      await garantirBucketDocs();
      const [{ reg }, { rot, indisponivel }, veDinheiro] = await Promise.all([lerDocs(ctx), rotulosOuNulo(ctx), veDinheiroDaVenda(ctx)]);
      // Quem não vê o dinheiro da venda não recebe o item com preço (o orçamento) nem o arquivo, nem a URL assinada dele.
      const arquivos = veDinheiro ? reg.arquivos : reg.arquivos.filter((a) => !SLOTS_COM_DINHEIRO.includes(a.slot));
      const urls = await assinarVarios(arquivos.map((a) => a.caminho), SEG_URL_DOCS);
      // Anexador: a sugestão `caixa`/`compra` e o `encaminhado` só vão a quem pode usar o destino (valor da obra e a guarda dele); as permissões só são lidas se há algo assim na espera.
      const comDestino = arquivos.some((a) => a.slot === SLOT_A_CONFERIR && ehDestinoProprio(a.sugestao?.slot));
      const destinos = veDinheiro && comDestino ? await (await import('./geradorClientesDocsDestinos')).destinosPermitidos(ctx, veDinheiro) : {};
      const paraTela = (a: ArquivoDoc): ArquivoDoc => {
        let r = a;
        const sl = a.sugestao?.slot;
        if (!veDinheiro && sl && SLOTS_COM_DINHEIRO.includes(sl)) r = semSugestao(r);
        else if (ehDestinoProprio(sl) && !(veDinheiro && destinos[sl] === true)) { const { sugestao: _s, ...resto } = r; r = resto; }
        if (!veDinheiro && r.encaminhado) { const { encaminhado: _e, ...resto } = r; r = resto; }
        return r;
      };
      res.json({
        ok: true,
        slots: veDinheiro ? CATALOGO[ctx.linha] : CATALOGO[ctx.linha].filter((i) => !SLOTS_COM_DINHEIRO.includes(i.chave)),
        limite_bytes: LIMITE_BYTES,
        // Quem não vê o dinheiro não recebe a sugestão que aponta para um item com preço (nunca devolve um item que a pessoa não pode ver).
        arquivos: arquivos.map((a) => lerNaTela(paraTela(a), urls, rot)),
        // Link do endereço no lugar do arquivo (hoje só o `kmz`): slot -> { url, em, por }. Vazio quando não há.
        links: reg.links ?? {},
        ...(indisponivel ? { rotulos_indisponivel: true } : {}),
        vinculo: ctx.linha === 'solar' ? await blocoVinculo(ctx, reg, SEG_URL_DOCS) : null,
        // Venda solar pelo card: o dossiê da proposta ligada, só leitura, já nos itens da `vendasolar`.
        ...(ctx.linha === 'vendasolar' ? await blocoDossieVendaSolar(ctx) : {}),
        // A posse já limitou a dono ou sócio: quem chegou aqui pode remover.
        pode_remover: true,
      });
    } catch (err) {
      falhou(res, 'lista falhou', err);
    }
  });

  // ── URL de envio ───────────────────────────────────────────────────────────
  router.post('/clientes/:linha/:codigo/docs/upload-url', ...envio, async (req: Request, res: Response) => {
    const ctx = await contexto(req, res, undefined, { envioPelaJornada: true, aceitaEmpresa: true });
    if (!ctx) return;
    if (await recusaSolarDoAlocador(ctx, res)) return;
    const b = corpoDe(req);
    const item = b ? itemDoCatalogo(ctx.linha, b.slot) : null;
    if (!b || !item) { res.status(400).json({ ok: false, error: 'Item não encontrado.' }); return; }
    if (ctx.linha === 'vendasolar' && SLOTS_COM_DINHEIRO.includes(item.chave) && !(await veDinheiroDaVenda(ctx))) { res.status(403).json({ ok: false, error: MSG_SEM_DINHEIRO }); return; }
    // KMZ/KML: o navegador manda zip, octet-stream ou nada; a extensão (`ext` ou `nome`, nunca guardados) decide e o tipo vira o do Google Earth.
    // Só o item `kmz` passa por aqui: em qualquer outro, zip e octet-stream continuam recusados por `mimeServeAoItem`.
    // XML de nota (`text/xml` ou `application/xml`): só a espera aceita, e sempre guardado como `application/xml`.
    const mime = item.aceita === 'kmz' ? (mimeDoKmz(normalizarMime(b.mime), extDoArquivo(b.ext ?? b.nome)) ?? '') : mimeDoXml(normalizarMime(b.mime));
    if (!mimeServeAoItem(item, mime)) {
      res.status(400).json({ ok: false, error: item.aceita === 'kmz' ? 'Este item aceita só arquivo .kmz ou .kml.' : item.aceita === 'imagem' ? 'Este item aceita só foto (jpg, png ou webp).' : 'Envie jpg, png, webp ou pdf.' });
      return;
    }
    const bytes = b.bytes;
    if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes <= 0) { res.status(400).json({ ok: false, error: 'Diga o tamanho do arquivo.' }); return; }
    if (bytes > LIMITE_BYTES) { res.status(400).json({ ok: false, error: `O arquivo passa de ${LIMITE_TEXTO}.` }); return; }
    if (mime === MIME_XML && bytes > LIMITE_XML_BYTES) { res.status(400).json({ ok: false, error: 'O XML passa de 1 MB.' }); return; }
    const subId = substituiDe(b);
    if (subId === null) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    if (subId && !podeRemover(ctx)) { res.status(404).json({ ok: false, error: MSG_NAO_ACHEI }); return; }
    try {
      await garantirBucketDocs();
      const { reg } = await lerDocs(ctx);
      // "Trocar arquivo": o novo toma o lugar do `substitui`, que tem que estar neste mesmo item. O antigo não conta no espaço.
      if (subId && reg.arquivos.find((x) => x.id === subId)?.slot !== item.chave) { res.status(400).json({ ok: false, error: MSG_SUBSTITUI }); return; }
      const motivo = subId ? motivoSemEspacoParaMover(reg, subId, item, ctx.linha) : motivoSemEspaco(reg, item, ctx.linha);
      if (motivo) { res.status(409).json({ ok: false, motivo, error: mensagemSemEspaco(motivo, item, ctx.linha) }); return; }
      const caminho = novoCaminho(ctx.linha, ctx.codigo, mime);
      const env = await assinarEnvio(caminho);
      // cache-control curto: depois de um DELETE, a cópia em cache do Storage some em 1 min (o padrão é 1 hora),
      // então a URL assinada que alguém já tinha deixa de abrir o documento removido quase na hora.
      res.json({ ok: true, upload_url: env.upload_url, metodo: 'PUT', cabecalhos: { 'content-type': mime, 'cache-control': 'max-age=60' }, token: env.token, caminho });
    } catch (err) {
      falhou(res, 'url de envio falhou', err);
    }
  });

  // ── Registrar o que foi enviado ────────────────────────────────────────────
  router.post('/clientes/:linha/:codigo/docs', ...envio, async (req: Request, res: Response) => {
    const inicioDoPedido = Date.now();
    const ctx = await contexto(req, res, undefined, { envioPelaJornada: true, aceitaEmpresa: true });
    if (!ctx) return;
    if (await recusaSolarDoAlocador(ctx, res)) return;
    const b = corpoDe(req);
    const item = b ? itemDoCatalogo(ctx.linha, b.slot) : null;
    if (!b || !item) { res.status(400).json({ ok: false, error: 'Item não encontrado.' }); return; }
    if (ctx.linha === 'vendasolar' && SLOTS_COM_DINHEIRO.includes(item.chave) && !(await veDinheiroDaVenda(ctx))) { res.status(403).json({ ok: false, error: MSG_SEM_DINHEIRO }); return; }
    // O caminho inteiro tem que ser o que o servidor gera E ser desta venda (linha e código).
    const c = lerCaminho(b.caminho);
    if (!c || c.linha !== ctx.linha || c.codigo !== ctx.codigo) { res.status(400).json({ ok: false, error: 'Caminho inválido.' }); return; }
    const caminho = b.caminho as string;
    const subId = substituiDe(b);
    if (subId === null) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    if (subId && !podeRemover(ctx)) { res.status(404).json({ ok: false, error: MSG_NAO_ACHEI }); return; }
    try {
      await garantirBucketDocs();
      // Caminho já apagado nunca volta: o token de envio vale 2 h e o mesmo caminho poderia ser reenviado depois do DELETE.
      if ((await lerDocs(ctx)).reg.apagados.includes(caminho)) {
        await removerObjeto(caminho).catch((e) => logErro('limpeza falhou', e));
        res.status(400).json({ ok: false, error: 'Este arquivo foi removido. Envie de novo.' });
        return;
      }
      const sonda = await sondarObjeto(caminho);
      if (!sonda.existe) { res.status(400).json({ ok: false, error: 'Não achei o arquivo enviado. Envie de novo.' }); return; }
      // Tamanho e tipo vêm do Storage, nunca do corpo. A extensão do caminho também tem que bater com o tipo guardado.
      const xmlGrande = sonda.mime === MIME_XML && sonda.bytes > LIMITE_XML_BYTES;
      if (sonda.bytes <= 0 || sonda.bytes > LIMITE_BYTES || xmlGrande || sonda.mime !== c.mime || !mimeServeAoItem(item, sonda.mime)) {
        await removerObjeto(caminho).catch((e) => logErro('limpeza falhou', e));
        res.status(400).json({ ok: false, error: xmlGrande ? 'O XML passa de 1 MB.' : sonda.bytes > LIMITE_BYTES ? `O arquivo passa de ${LIMITE_TEXTO}.` : 'Tipo de arquivo não aceito neste item.' });
        return;
      }
      // O tipo que o Storage guarda é o que o navegador declarou: a assinatura do arquivo tem que bater com ele.
      let primeiros: Uint8Array;
      try { primeiros = await lerPrimeirosBytes(caminho, assinaturaPedeArquivoInteiro(sonda.mime) ? LIMITE_BYTES : sonda.mime === MIME_XML ? 256 : 16); } catch (e) {
        // Sem conseguir conferir o tipo, o objeto não pode ficar solto no bucket: tenta remover antes do 502.
        await removerObjeto(caminho).catch((e2) => logErro('limpeza falhou', e2));
        throw e;
      }
      if (!assinaturaBate(sonda.mime, primeiros)) {
        await removerObjeto(caminho).catch((e) => logErro('limpeza falhou', e));
        res.status(400).json({ ok: false, error: 'O arquivo não é do tipo informado.' });
        return;
      }
      // XML só entra na espera se o leitor da NF-e o lê (decidido AQUI, no servidor, depois do upload): um XHTML ou SVG com script não passa. O objeto que não passa é apagado.
      if (sonda.mime === MIME_XML) {
        let xmlOk = false;
        try { xmlOk = lerNfeXml(await baixarObjeto(caminho), diaDeBrasilia(Date.now())).ok; } catch (e) {
          await removerObjeto(caminho).catch((e2) => logErro('limpeza falhou', e2));
          throw e;
        }
        if (!xmlOk) {
          await removerObjeto(caminho).catch((e) => logErro('limpeza falhou', e));
          res.status(400).json({ ok: false, motivo: 'formato_nao_aceito', error: 'O XML não é uma nota fiscal (NF-e) válida.' });
          return;
        }
      }
      for (let t = 0; t < TENTATIVAS; t++) {
        const { reg, versao } = await lerDocs(ctx);
        if (reg.apagados.includes(caminho)) {
          await removerObjeto(caminho).catch((e) => logErro('limpeza falhou', e));
          res.status(400).json({ ok: false, error: 'Este arquivo foi removido. Envie de novo.' });
          return;
        }
        if (reg.arquivos.some((a) => a.caminho === caminho)) {
          res.status(409).json({ ok: false, error: 'Este arquivo já foi registrado.' });
          return;
        }
        const antigo = subId ? reg.arquivos.find((x) => x.id === subId) : undefined;
        if (subId && (!antigo || antigo.slot !== item.chave)) {
          await removerObjeto(caminho).catch((e) => logErro('limpeza falhou', e));
          res.status(400).json({ ok: false, error: MSG_SUBSTITUI });
          return;
        }
        const motivo = subId ? motivoSemEspacoParaMover(reg, subId, item, ctx.linha) : motivoSemEspaco(reg, item, ctx.linha);
        if (motivo) {
          await removerObjeto(caminho).catch((e) => logErro('limpeza falhou', e));
          res.status(409).json({ ok: false, motivo, error: mensagemSemEspaco(motivo, item, ctx.linha) });
          return;
        }
        const agora = new Date().toISOString();
        const arq = criarArquivoDoc({ slot: item.chave, caminho, mime: sonda.mime, bytes: sonda.bytes, por: ctx.nome, agora });   // o mesmo registro da importação do Trello (`docsRegistrar.ts`)
        // Troca: UMA gravação põe o novo e tira o antigo do registro. O objeto antigo só é apagado depois dela; se a gravação falhar,
        // o antigo continua como estava (o novo fica solto no bucket e a pessoa tenta de novo).
        const novoReg = antigo ? comArquivo(semArquivo(reg, antigo.id, ctx.nome, agora), arq) : comArquivo(reg, arq);
        if (!(await gravarDocs(ctx.linha, ctx.codigo, novoReg, versao, agora))) continue;   // perdeu a corrida: lê de novo
        if (antigo) {
          await apagarAntigo(ctx, antigo);
          await levarRotulo(ctx, antigo.id, arq.id, agora);
        }
        let urls = new Map<string, string>();
        try { urls = await assinarVarios([caminho], SEG_URL_DOCS); } catch (e) { logErro('assinar falhou', e); }
        // Os ganchos de depois do registro (número da obra, leitura por IA, Trello e portão): `depoisDeRegistrar`. `a_conferir` não dispara nenhum.
        const { numero } = await depoisDeRegistrar(ctx, arq, { inicio: inicioDoPedido });
        res.json({ ok: true, arquivo: lerNaTela(arq, urls), ...(antigo ? { substituiu: antigo.id } : {}), ...(numero ? { numero } : {}) });
        return;
      }
      res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: 'Outra pessoa estava gravando esta ficha agora. Tente de novo.' });
    } catch (err) {
      if (err instanceof ErroDocs) { falhou(res, 'registrar falhou', err); return; }
      logErro('registrar falhou', err);
      res.status(500).json({ ok: false, error: MSG_GRAVAR });
    }
  });

  // ── Link do endereço no lugar do arquivo (01/12/2026; hoje só o `kmz`) ─────
  // Registradas ANTES de `/docs/:id`: `/docs/link/:slot` tem um segmento a mais e nunca casaria lá, mas a ordem deixa isso explícito.
  router.put('/clientes/:linha/:codigo/docs/link', ...envio, async (req: Request, res: Response) => {
    const ctx = await contexto(req, res);
    if (!ctx) return;
    if (await recusaSolarDoAlocador(ctx, res)) return;
    const b = corpoDe(req);
    const item = b ? itemDoCatalogo(ctx.linha, b.slot) : null;
    if (!b || !item) { res.status(400).json({ ok: false, error: 'Item não encontrado.' }); return; }
    if (item.link !== true) { res.status(400).json({ ok: false, error: 'Este item não aceita link.' }); return; }
    const n = normalizarLinkLocal(b.url);
    if (!n.ok) { res.status(400).json({ ok: false, error: n.error }); return; }
    // Colar ou trocar o link = a MESMA permissão do POST docs (o link substitui o envio do arquivo): a posse e as recusas acima, sem `podeRemover`.
    // Apagar o link (DELETE abaixo) segue a permissão de apagar arquivo.
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const { reg, versao } = await lerDocs(ctx);
        const agora = new Date().toISOString();
        if (!(await gravarDocs(ctx.linha, ctx.codigo, comLink(reg, item.chave, n.url, ctx.nome, agora), versao, agora))) continue;   // perdeu a corrida: lê de novo
        // O mesmo gatilho do anexo: o link do KMZ pode ter fechado o bloco equipamento da etapa 3 (Trello automático em segundo plano).
        if (ctx.linha === 'vendasolar' && ctx.card && SLOTS_DO_TRELLO_AUTO.includes(item.chave)) {
          const dono = { nome: ctx.nome, socio: ctx.socio };
          const card = ctx.card;
          waitUntil(import('./geradorJornadaTrelloAuto').then((m) => m.tentarTrelloAutomatico(card, dono)).then(() => undefined).catch((e) => logErro('trello automático', e)));
        }
        res.json({ ok: true, link: { url: n.url, em: agora, por: ctx.nome } });
        return;
      }
      res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: 'Outra pessoa estava gravando esta ficha agora. Tente de novo.' });
    } catch (err) {
      falhou(res, 'gravar link falhou', err);
    }
  });

  router.delete('/clientes/:linha/:codigo/docs/link/:slot', ...base, async (req: Request, res: Response) => {
    const ctx = await contexto(req, res);
    if (!ctx) return;
    const item = itemDoCatalogo(ctx.linha, req.params.slot);
    if (!item || item.link !== true) { res.status(400).json({ ok: false, error: 'Este item não aceita link.' }); return; }
    if (!podeRemover(ctx)) { res.status(404).json({ ok: false, error: MSG_NAO_ACHEI }); return; }
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const { reg, versao } = await lerDocs(ctx);
        if (!reg.links?.[item.chave]) { res.json({ ok: true }); return; }   // idempotente: já não havia link
        const agora = new Date().toISOString();
        if (!(await gravarDocs(ctx.linha, ctx.codigo, semLink(reg, item.chave, ctx.nome, agora), versao, agora))) continue;
        res.json({ ok: true });
        return;
      }
      res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: 'Outra pessoa estava gravando esta ficha agora. Tente de novo.' });
    } catch (err) {
      falhou(res, 'remover link falhou', err);
    }
  });

  // ── Remover ────────────────────────────────────────────────────────────────
  router.delete('/clientes/:linha/:codigo/docs/:id', ...doArquivo, async (req: Request, res: Response) => {
    const ctx = await contexto(req, res, undefined, { aceitaEmpresa: true });
    if (!ctx) return;
    const id = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/.test(id)) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    // Só o dono da venda ou o sócio. A posse já filtrou para isso; a conferência fica explícita para não depender da ordem.
    if (!podeRemover(ctx)) { res.status(404).json({ ok: false, error: MSG_NAO_ACHEI }); return; }
    try {
      await garantirBucketDocs();
      for (let t = 0; t < TENTATIVAS; t++) {
        const { reg, versao } = await lerDocs(ctx);
        const a = reg.arquivos.find((x) => x.id === id);
        if (!a) { res.status(404).json({ ok: false, error: 'Arquivo não encontrado.' }); return; }
        if (ctx.linha === 'vendasolar' && SLOTS_COM_DINHEIRO.includes(a.slot) && !(await veDinheiroDaVenda(ctx))) { res.status(403).json({ ok: false, error: MSG_SEM_DINHEIRO }); return; }
        await removerObjeto(a.caminho);   // 1º o objeto: se falhar, o metadado fica e a pessoa tenta de novo
        const agora = new Date().toISOString();
        if (!(await gravarDocs(ctx.linha, ctx.codigo, semArquivo(reg, id, ctx.nome, agora), versao, agora))) continue;
        res.json({ ok: true });
        return;
      }
      res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: 'Outra pessoa estava gravando esta ficha agora. Tente de novo.' });
    } catch (err) {
      falhou(res, 'remover falhou', err);
    }
  });

  // ── Renomear e/ou mover ────────────────────────────────────────────────────
  // Ordem das recusas: formato da linha/código, posse (404 igual), id, `podeRemover`, corpo, item, formato, espaço.
  router.patch('/clientes/:linha/:codigo/docs/:id', ...doArquivo, async (req: Request, res: Response) => {
    const ctx = await contexto(req, res, undefined, { aceitaEmpresa: true });
    if (!ctx) return;
    if (await recusaSolarDoAlocador(ctx, res)) return;
    const id = String(req.params.id || '');
    if (!/^[0-9a-f-]{36}$/.test(id)) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    if (!podeRemover(ctx)) { res.status(404).json({ ok: false, error: MSG_NAO_ACHEI }); return; }
    const b = corpoDe(req);
    const querRotulo = !!b && b.rotulo !== undefined;
    const querSlot = !!b && b.slot !== undefined;
    if (!b || (!querRotulo && !querSlot)) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    let rotuloNovo = '';
    if (querRotulo) {
      const r = rotuloManual(b.rotulo);
      if (!r.ok) { res.status(400).json({ ok: false, error: r.erro }); return; }
      rotuloNovo = r.valor;
    }
    const itemNovo = querSlot ? itemDoCatalogo(ctx.linha, b.slot) : null;
    if (querSlot && !itemNovo) { res.status(400).json({ ok: false, error: 'Item não encontrado.' }); return; }
    // `a_conferir` (Anexador) só recebe arquivo NOVO (upload) ou o que volta de um `trocar` do mover-lote: ninguém move um arquivo já guardado para a fila.
    if (itemNovo?.chave === SLOT_A_CONFERIR) { res.status(400).json({ ok: false, motivo: 'destino_invalido', error: 'O item Para conferir só recebe arquivos novos.' }); return; }
    // Quem não vê o dinheiro da venda não mexe no item com preço: nem move para ele, nem renomeia ou move o que já está nele.
    const semDinheiro = ctx.linha === 'vendasolar' && !(await veDinheiroDaVenda(ctx));
    if (semDinheiro && itemNovo && SLOTS_COM_DINHEIRO.includes(itemNovo.chave)) { res.status(403).json({ ok: false, error: MSG_SEM_DINHEIRO }); return; }
    try {
      await garantirBucketDocs();
      const feito = await comTrava(travaDaVenda(ctx.linha, ctx.codigo), ctx.nome, async () => {
        // Rótulos lidos ANTES de mexer no item: se o bucket deles estiver fora do ar, nada muda pela metade.
        const rot: Rotulos | null = querRotulo ? await lerRotulos(ctx.linha, ctx.codigo) : null;
        for (let t = 0; t < TENTATIVAS; t++) {
          const { reg, versao } = await lerDocs(ctx);
          const a = reg.arquivos.find((x) => x.id === id);
          if (!a) return { status: 404 as const, corpo: { ok: false, error: 'Arquivo não encontrado.' } };
          if (semDinheiro && SLOTS_COM_DINHEIRO.includes(a.slot)) return { status: 403 as const, corpo: { ok: false, error: MSG_SEM_DINHEIRO } };
          // Com a origem em `a_conferir`, `trocar` mandaria o arquivo de lá (talvez um orçamento com preço) para a fila, que quem não vê o valor também lista:
          // a troca a partir da fila é só pelo mover-lote, que respeita a regra do preço.
          if (b.trocar === true && a.slot === SLOT_A_CONFERIR) {
            return { status: 400 as const, corpo: { ok: false, motivo: 'troca_so_pelo_lote', error: 'A troca a partir de Para conferir só vale pela confirmação do lote.' } };
          }
          let atual = a;
          let trocado: ArquivoDoc | null = null;
          if (itemNovo && itemNovo.chave !== a.slot) {
            if (!mimeServeAoItem(itemNovo, a.mime)) {
              return { status: 400 as const, corpo: { ok: false, motivo: 'formato_nao_aceito', error: a.mime === MIME_XML ? 'O XML da nota só segue para a Compra, não para um item de documento.' : itemNovo.aceita === 'kmz' ? 'Este item aceita só arquivo .kmz ou .kml.' : itemNovo.aceita === 'imagem' ? 'Este item aceita só foto (jpg, png ou webp).' : 'Este item aceita só pdf.' } };
            }
            const motivo = motivoSemEspacoParaMover(reg, id, itemNovo);
            // `trocar: true` só vale com o destino de UM arquivo só já ocupado: o arquivo de lá vai para o item de origem, nos dois
            // sentidos numa gravação só. Destino com espaço (ou que aceita vários) é um move comum; destino cheio de vários não troca.
            if (motivo === 'slot_ocupado' && b.trocar === true) {
              const ocupante = reg.arquivos.find((x) => x.slot === itemNovo.chave && x.id !== id);
              const itemOrigem = itemDoCatalogo(ctx.linha, a.slot);
              if (!ocupante || !itemOrigem || !mimeServeAoItem(itemOrigem, ocupante.mime)) {
                return { status: 400 as const, corpo: { ok: false, motivo: 'troca_nao_cabe', error: 'O arquivo que está lá não pode ir para o item de origem (tipo de arquivo diferente).' } };
              }
              const agora = new Date().toISOString();
              if (!(await gravarDocs(ctx.linha, ctx.codigo, comArquivosTrocados(reg, id, ocupante.id, ctx.nome, agora), versao, agora))) continue;
              atual = semSugestao({ ...a, slot: itemNovo.chave });
              trocado = semSugestao({ ...ocupante, slot: a.slot });
            } else {
              if (motivo) {
                const error = motivo === 'slot_ocupado' ? 'Este item já tem um arquivo. Troque os dois de lugar ou remova o atual antes de mover.' : mensagemSemEspaco(motivo, itemNovo);
                return { status: 409 as const, corpo: { ok: false, motivo, error } };
              }
              const agora = new Date().toISOString();
              const novo = comArquivoMovido(reg, id, itemNovo.chave, ctx.nome, agora);
              if (!(await gravarDocs(ctx.linha, ctx.codigo, novo, versao, agora))) continue;   // perdeu a corrida: lê de novo
              atual = semSugestao({ ...a, slot: itemNovo.chave });
            }
          }
          if (rot) {
            const agora = new Date().toISOString();
            if (rotuloNovo) rot.rotulos[id] = { rotulo: rotuloNovo, fonte: 'manual', por: ctx.nome, em: agora };
            else delete rot.rotulos[id];
            try { await gravarRotulos(ctx.linha, ctx.codigo, rot, agora); } catch (e) {
              logErro('gravar rótulo falhou', e);
              return {
                status: 503 as const,
                corpo: { ok: false, motivo: 'rotulos_indisponivel', movido: atual.slot !== a.slot, error: atual.slot !== a.slot ? 'O arquivo foi movido, mas não consegui salvar o nome. Tente renomear de novo.' : MSG_GRAVAR },
              };
            }
          }
          return { status: 200 as const, arquivo: atual, trocado, rot, deConferir: a.slot === SLOT_A_CONFERIR && atual.slot !== a.slot };
        }
        return { status: 409 as const, corpo: { ok: false, conflito: true, tentarDeNovo: true, error: 'Outra pessoa estava gravando esta ficha agora. Tente de novo.' } };
      });
      if (feito.status !== 200) { res.status(feito.status).json(feito.corpo); return; }
      // Saiu de `a_conferir` por aqui (confirmação pelo PATCH): os mesmos ganchos do anexo direto no item de destino.
      let numero: Record<string, unknown> | undefined;
      if (feito.deConferir) { try { numero = (await depoisDeRegistrar(ctx, feito.arquivo)).numero; } catch (e) { logErro('ganchos depois de mover', e); } }
      let urls = new Map<string, string>();
      try { urls = await assinarVarios([feito.arquivo.caminho, ...(feito.trocado ? [feito.trocado.caminho] : [])], SEG_URL_DOCS); } catch (e) { logErro('assinar falhou', e); }
      // Só mover: o rótulo que o arquivo já tinha acompanha (leitura que falha não derruba a resposta).
      const rotulos = feito.rot ?? (await rotulosOuNulo(ctx)).rot;
      res.json({
        ok: true, arquivo: lerNaTela(feito.arquivo, urls, rotulos),
        ...(feito.trocado ? { trocado: lerNaTela(feito.trocado, urls, rotulos) } : {}),
        ...(numero ? { numero } : {}),
      });
    } catch (err) {
      if (err instanceof ErroCadastro) {
        logErro('renomear falhou', err);
        if (err.codigo === 'ocupado') {
          res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: 'Outra pessoa estava gravando esta ficha agora. Tente de novo.' });
        } else {
          res.status(503).json({ ok: false, motivo: 'rotulos_indisponivel', error: MSG_GRAVAR });
        }
        return;
      }
      falhou(res, 'renomear falhou', err);
    }
  });

  // ── Anexador: sugerir o item de cada arquivo que espera em `a_conferir` ─────
  // Corpo { ids } (1 a 10, todos em `a_conferir`). A IA só SUGERE: nada é movido. Arquivo que já tem `sugestao` volta como está (sem nova chamada). O resto
  // é classificado com até 3 chamadas ao mesmo tempo, na cota própria (60 por hora por venda); passou da cota, o item volta `slot: null, motivo: 'cota'`
  // e a resposta segue 200. A `sugestao` é gravada com UMA escrita CAS no fim, sob a trava da venda. Só a venda solar pelo card.
  router.post('/clientes/:linha/:codigo/docs/classificar', ...envio, async (req: Request, res: Response) => {
    if (!LINHAS_DO_ANEXADOR.includes(String(req.params.linha))) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    const ctx = await contexto(req, res, undefined, { envioPelaJornada: true });   // a mesma regra do envio (jornada aberta), só no eletroposto
    if (!ctx) return;
    const ehEp = ctx.linha === 'eletroposto';   // eletroposto (14/12/2026): sem obra solar, sem caixa e sem compra; só os itens do catálogo dele
    const b = corpoDe(req);
    const ids = b && Array.isArray(b.ids) ? b.ids : null;
    if (!ids || ids.length < 1 || ids.length > MAX_IDS_CLASSIFICAR || !ids.every((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x))) {
      res.status(400).json({ ok: false, error: MSG_PEDIDO });
      return;
    }
    const pedidos = [...new Set(ids as string[])];
    try {
      const veDinheiro = await veDinheiroDaVenda(ctx);
      const { reg } = await lerDocs(ctx);
      // Obra finalizada, cancelada ou com a conta fechada: nem gasta a IA nem grava nada (a mesma regra da leitura automática).
      if (!ehEp && ctx.card && !(await obraAbertaParaIa(ctx.card.id))) {
        res.json({ ok: true, itens: pedidos.map((id) => ({ id, slot: null, confianca: 'baixa', motivo: 'obra_fechada' } as ItemClassificado)) });
        return;
      }
      // Os destinos `caixa` e `compra` (fora de `docs_cliente`) entram nos candidatos só se a pessoa pode usá-los; as permissões são lidas UMA vez, e só quando há o que decidir.
      let destinosLidos: DestinosPermitidos | null = null;
      const destinosDaPessoa = async (): Promise<DestinosPermitidos> => {
        if (!destinosLidos) destinosLidos = veDinheiro && !ehEp ? await (await import('./geradorClientesDocsDestinos')).destinosPermitidos(ctx, veDinheiro) : {};
        return destinosLidos;
      };
      const saida = new Map<string, ItemClassificado>();
      const aClassificar: ArquivoDoc[] = [];
      for (const id of pedidos) {
        const a = reg.arquivos.find((x) => x.id === id);
        if (!a || a.slot !== SLOT_A_CONFERIR) saida.set(id, { id, slot: null, confianca: 'baixa', motivo: 'fora_de_conferir' });
        else if (a.sugestao) {
          // Nunca devolve um item com preço a quem não vê o valor, nem `caixa`/`compra` a quem não pode usá-los (a sugestão pode ter sido gravada por outra pessoa).
          const sl = a.sugestao.slot;
          const escondida = !!sl && ((!veDinheiro && SLOTS_COM_DINHEIRO.includes(sl)) || (ehDestinoProprio(sl) && (await destinosDaPessoa())[sl] !== true));
          saida.set(id, escondida ? { id, slot: null, confianca: 'baixa', motivo: 'nao_sei' } : { id, slot: a.sugestao.slot, confianca: a.sugestao.confianca, motivo: a.sugestao.motivo });
        } else aClassificar.push(a);
      }

      // Cota: reserva CHAMADAS_POR_CLASSIFICACAO (2: a chamada e o 1 retry do SDK) por arquivo, em ordem, ANTES de chamar a IA. Só a falha que não chegou a uma
      // resposta (rede, 429, 5xx) devolve as reservas; resposta cobrada (inclusive recusa, `max_tokens`, JSON torto) fica na conta.
      const cota = cotaDoAnexador(Number(ctx.codigo));
      const reservados: Array<{ a: ArquivoDoc; shas: string[] }> = [];
      const novoSha = (id: string) => crypto.createHash('sha256').update(`anexador:${id}:${Date.now()}:${crypto.randomBytes(8).toString('hex')}`).digest('hex');
      for (const a of aClassificar) {
        const shas: string[] = [];
        // XML de nota não vai para a IA (leitura exata, sem custo): não gasta a cota.
        if (a.mime === MIME_XML) { reservados.push({ a, shas }); continue; }
        let r: 'ok' | 'repetido' | 'cota' = 'ok';
        for (let k = 0; k < CHAMADAS_POR_CLASSIFICACAO && r === 'ok'; k++) {
          const sha = novoSha(a.id);
          try { r = await reservar(cota, ctx.nome, sha, false); } catch (e) { logErro('cota do anexador', e); r = 'cota'; }
          if (r === 'ok') shas.push(sha);
        }
        if (r === 'ok') reservados.push({ a, shas });
        else {
          for (const sha of shas) await devolver(cota, ctx.nome, sha);   // a 2ª reserva não coube: solta a 1ª
          saida.set(a.id, { id: a.id, slot: null, confianca: 'baixa', motivo: 'cota' });
        }
      }

      const novas = new Map<string, SugestaoDoc>();
      const destinos = reservados.length ? await destinosDaPessoa() : {};
      await emParalelo(reservados, 3, async ({ a, shas }) => {
        const candidatos = montarCandidatos({ veDinheiro, mime: a.mime, destinos, linha: ctx.linha });
        const r = await classificarArquivo({ arquivo: a, candidatos, linha: ctx.linha });
        saida.set(a.id, { id: a.id, slot: r.slot, confianca: r.confianca, motivo: r.motivo });
        if (r.motivo === 'falha') { for (const sha of shas) await devolver(cota, ctx.nome, sha); return; }   // não chegou a uma resposta: devolve a cota e não grava (a próxima chamada tenta de novo)
        // XML sem a Compra entre os candidatos (a pessoa não pode usá-la): responde `nao_sei` mas NÃO grava, para quem pode usar a Compra ainda receber a sugestão.
        if (a.mime === MIME_XML && !candidatos.some((c) => c.chave === 'compra')) return;
        novas.set(a.id, { slot: r.slot, confianca: r.confianca, motivo: r.motivo, em: new Date().toISOString() });
      });

      if (novas.size) {
        try {
          await comTrava(travaDaVenda(ctx.linha, ctx.codigo), ctx.nome, async () => {
            for (let t = 0; t < TENTATIVAS; t++) {
              const { reg: atual, versao } = await lerDocs(ctx);
              let mudou = false;
              // Arquivo que sumiu (ou que já saiu de `a_conferir`) no meio do caminho é pulado; quem já ganhou sugestão de outra chamada fica como está.
              const arquivos = atual.arquivos.map((a) => {
                const n = novas.get(a.id);
                if (!n || a.slot !== SLOT_A_CONFERIR || a.sugestao) return a;
                mudou = true;
                return { ...a, sugestao: n };
              });
              if (!mudou) return;
              const agora = new Date().toISOString();
              if (await gravarDocs(ctx.linha, ctx.codigo, { ...atual, arquivos }, versao, agora)) return;   // perdeu a corrida: lê de novo
            }
            logErro('gravar sugestões falhou', { codigo: 'conflito' });
          });
        } catch (e) { logErro('gravar sugestões falhou', e); }   // o palpite já está na resposta; sem gravar, a próxima chamada pergunta de novo
      }
      res.json({ ok: true, itens: pedidos.map((id) => saida.get(id) as ItemClassificado) });
    } catch (err) {
      falhou(res, 'classificar falhou', err);
    }
  });

  // ── Anexador: mover o lote confirmado de `a_conferir` para os itens ─────────
  // Corpo { itens: [{ id, slot, trocar? }] } (1 a 50). A mesma posse do upload (tirar de `a_conferir` equivale a anexar no lugar certo). UMA escrita CAS,
  // sob a trava da venda, com novas tentativas como no PATCH. Depois da gravação, os ganchos do anexo direto (`depoisDeRegistrar`) rodam para cada movido.
  router.post('/clientes/:linha/:codigo/docs/mover-lote', ...envio, async (req: Request, res: Response) => {
    if (!LINHAS_DO_ANEXADOR.includes(String(req.params.linha))) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    const ctx = await contexto(req, res, undefined, { envioPelaJornada: true });   // a mesma regra do envio (jornada aberta), só no eletroposto
    if (!ctx) return;
    const b = corpoDe(req);
    const lista = b && Array.isArray(b.itens) ? b.itens : null;
    if (!lista || lista.length < 1 || lista.length > MAX_ITENS_MOVER_LOTE) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    const itens: ItemMoverLote[] = [];
    // Eletroposto (14/12/2026): quem escolhe "Outros documentos" digita o que é; o texto vira o rótulo manual do arquivo (o mesmo do PATCH). Só vale em `outros`.
    const nomes = new Map<string, string>();
    for (const x of lista) {
      const o = x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
      if (!o || typeof o.id !== 'string' || !/^[0-9a-f-]{36}$/.test(o.id) || typeof o.slot !== 'string' || !o.slot || o.slot.length > 60 || (o.trocar !== undefined && typeof o.trocar !== 'boolean')) {
        res.status(400).json({ ok: false, error: MSG_PEDIDO });
        return;
      }
      if (o.rotulo !== undefined) {
        const r = rotuloManual(o.rotulo);
        if (!r.ok) { res.status(400).json({ ok: false, error: r.erro }); return; }
        if (r.valor && o.slot === 'outros') nomes.set(o.id, r.valor);
      }
      // No eletroposto "Outros documentos" exige o nome digitado (a tela já pede): sem nome é 400, no servidor também.
      if (ctx.linha === 'eletroposto' && o.slot === 'outros' && !nomes.has(o.id)) { res.status(400).json({ ok: false, error: 'Diga o que é o documento de "Outros".' }); return; }
      itens.push({ id: o.id, slot: o.slot, ...(o.trocar === true ? { trocar: true } : {}) });
    }
    try {
      await garantirBucketDocs();
      const semDinheiro = !(await veDinheiroDaVenda(ctx));
      const feito = await comTrava(travaDaVenda(ctx.linha, ctx.codigo), ctx.nome, async () => {
        for (let t = 0; t < TENTATIVAS; t++) {
          const { reg, versao } = await lerDocs(ctx);
          const agora = new Date().toISOString();
          const plano = planejarMoverLote({ reg, itens, semDinheiro, podeTrocar: podeRemover(ctx), por: ctx.nome, agora, linha: ctx.linha });
          if (!plano.movidos.length) return { plano, reg: plano.reg, nomesFalhou: false };   // nada a gravar: só recusas
          if (!(await gravarDocs(ctx.linha, ctx.codigo, plano.reg, versao, agora))) continue;   // perdeu a corrida: planeja de novo com o registro novo
          // Os nomes digitados, depois do movimento e ainda dentro da trava. Se o bucket dos rótulos falhar, o arquivo já está no lugar: a tela avisa e o nome se põe pelo renomear.
          const comNome = plano.movidos.filter((m) => nomes.has(m.id));
          let nomesFalhou = false;
          if (comNome.length) {
            try {
              const rot = await lerRotulos(ctx.linha, ctx.codigo);
              for (const m of comNome) rot.rotulos[m.id] = { rotulo: nomes.get(m.id) as string, fonte: 'manual', por: ctx.nome, em: agora };
              await gravarRotulos(ctx.linha, ctx.codigo, rot, agora);
            } catch (e) { logErro('gravar nomes do lote falhou', e); nomesFalhou = true; }
          }
          return { plano, reg: plano.reg, nomesFalhou };
        }
        return null;
      });
      if (!feito) {
        res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: 'Outra pessoa estava gravando esta ficha agora. Tente de novo.' });
        return;
      }
      const { plano } = feito;
      const inicio = Date.now();
      const lote = novoLote();
      // Só a venda solar tem ganchos (leitura, número da obra, Trello, portão). O eletroposto não chama NADA daqui: o item da jornada fecha pela leitura do registro.
      const comGanchos = ctx.linha === 'vendasolar';
      for (const m of comGanchos ? plano.movidos : []) {
        const arq = feito.reg.arquivos.find((x) => x.id === m.id);
        if (!arq) continue;
        try { await depoisDeRegistrar(ctx, arq, { inicio, lote }); } catch (e) { logErro('ganchos do lote', e); }
      }
      // O número da obra: UMA tentativa no fim (e só se algum movido é contrato ou procuração), não uma por arquivo.
      const numero = comGanchos && plano.movidos.some((m) => GERA_NUMERO.includes(m.slot)) ? await tentarNumero(ctx, inicio) : undefined;
      if (comGanchos) await fecharGanchosDoLote(ctx, lote);
      res.json({
        ok: true, movidos: plano.movidos, devolvidos: plano.devolvidos, recusados: plano.recusados, ...(numero ? { numero } : {}),
        ...(feito.nomesFalhou ? { nomes_indisponivel: true } : {}),
      });
    } catch (err) {
      if (err instanceof ErroCadastro && err.codigo === 'ocupado') {
        res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: 'Outra pessoa estava gravando esta ficha agora. Tente de novo.' });
        return;
      }
      falhou(res, 'mover lote falhou', err);
    }
  });

  // ── Solar: sugestões de proposta ───────────────────────────────────────────
  router.get('/clientes/solar/:codigo/sugestoes-proposta', ...base, async (req: Request, res: Response) => {
    const ctx = await contexto(req, res, 'solar');
    if (!ctx) return;
    try {
      const alvo = normalizarNome(ctx.cliente);
      const [props, vinculos] = await Promise.all([listarPropostasVendidas(), lerVinculosDasVendas()]);
      const deOutra = new Set([...vinculos].filter(([venda]) => venda !== ctx.codigo).map(([, p]) => p));
      const sugestoes = props
        .filter((p) => p.vendido && !deOutra.has(p.codigo) && propostaDoPapel(ctx, p.consultor_nome) && nomesParecidos(alvo, normalizarNome(p.cliente_nome)))
        .slice(0, 20)
        .map((p) => ({ codigo: p.codigo, cliente: p.cliente_nome, cidade: p.cliente_cidade, data: p.created_at.slice(0, 10) }));
      res.json({ ok: true, sugestoes });
    } catch (err) {
      falhou(res, 'sugestões falhou', err);
    }
  });

  // ── Solar: vincular proposta ───────────────────────────────────────────────
  router.post('/clientes/solar/:codigo/vincular-proposta', ...base, async (req: Request, res: Response) => {
    const ctx = await contexto(req, res, 'solar');
    if (!ctx) return;
    if (await recusaSolarDoAlocador(ctx, res)) return;
    const b = corpoDe(req);
    const proposta = b && typeof b.proposta === 'string' ? b.proposta.trim() : '';
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(proposta)) { res.status(400).json({ ok: false, error: MSG_PEDIDO }); return; }
    try {
      const p = await lerPropostaResumo(proposta);
      // Consultor: só proposta DELE (`consultor_nome`). O nome do cliente não serve de permissão: a coluna `cliente` é
      // editável pelo dono, e quem renomeasse o cliente ligaria a proposta de outro consultor. Fora disso a resposta é a
      // de "não existe". Proposta sem consultor: só sócio.
      if (!p || !propostaDoPapel(ctx, p.consultor_nome)) {
        res.status(404).json({ ok: false, error: 'Proposta não encontrada.' });
        return;
      }
      if (!p.vendido) { res.status(409).json({ ok: false, error: 'Só uma proposta vendida pode ser vinculada.' }); return; }
      // Uma proposta só vale para UMA venda. (Duas vendas vinculando a mesma proposta no mesmo instante ainda passam:
      // a conferência e a gravação são de chaves diferentes e não há transação entre elas.)
      for (const [venda, prop] of await lerVinculosDasVendas()) {
        if (prop === p.codigo && venda !== ctx.codigo) {
          res.status(409).json({ ok: false, error: 'Esta proposta já está vinculada a outra venda.' });
          return;
        }
      }
      for (let t = 0; t < TENTATIVAS; t++) {
        const { reg, versao } = await lerDocs(ctx);
        let novo = reg;
        if (reg.vinculo?.proposta !== p.codigo) {
          const agora = new Date().toISOString();
          novo = comVinculo(reg, p.codigo, ctx.nome, agora);
          if (!(await gravarDocs('solar', ctx.codigo, novo, versao, agora))) continue;
        }
        res.json({ ok: true, vinculo: await blocoVinculo(ctx, novo, SEG_URL_DOCS) });
        return;
      }
      res.status(409).json({ ok: false, conflito: true, tentarDeNovo: true, error: 'Outra pessoa estava gravando esta ficha agora. Tente de novo.' });
    } catch (err) {
      falhou(res, 'vincular falhou', err);
    }
  });

  // ── Relatório de engenharia ────────────────────────────────────────────────
  router.get('/clientes/:linha/:codigo/relatorio', ...base, async (req: Request, res: Response) => {
    const ctx = await contexto(req, res);
    if (!ctx) return;
    try {
      const agora = new Date().toISOString();
      await garantirBucketDocs();
      const [{ reg }, { rot }] = await Promise.all([lerDocs(ctx), rotulosOuNulo(ctx)]);
      const urls = await assinarVarios(reg.arquivos.map((a) => a.caminho), SEG_URL_RELATORIO);
      const rotulo = (slot: string): string => CATALOGO[ctx.linha].find((x) => x.chave === slot)?.rotulo ?? slot;

      let dados: DadosHomologacao; let cliente = ctx.cliente;
      // O cabeçalho da venda solar leva o `#NNNN` ligado (fase 2); sem venda ligada, o id do card como antes.
      let codigoDoRelatorio = ctx.linha === 'solar' ? `#${ctx.codigo.padStart(4, '0')}` : ctx.codigo;
      if (ctx.linha === 'solar') {
        const s = ctx.solar as VendaSolarDoDono;
        dados = dadosSolarPlanilha(equipamentoDaPlanilha(s.cols, s.venda.celulas, s.reg));
      } else if (ctx.linha === 'vendasolar') {
        // O cadastro do card vale para quem passou na posse do card. O equipamento vem de `equipamentoDoCardParaRelatorio`: código de
        // gente, a linha da planilha SÓ para quem a enxerga; código do alocador (fase 2), a linha que o /gerador monta (em conflito,
        // nada da linha do Excel de outro cliente). Falha de leitura: o relatório sai sem equipamento.
        const id = Number(ctx.codigo);
        const cad = await lerCadastro(id, 'vendasolar').catch((e) => { logErro('cadastro indisponível no relatório', e); return null; });
        const { lig } = await lerLigacao(id);
        codigoDoRelatorio = lig.venda ?? ctx.codigo;
        const equip = ctx.card ? await equipamentoDoCardParaRelatorio(ctx.nome, ctx.socio, ctx.card as CardVendido, lig) : null;
        dados = dadosVendaSolar(cad, equip, ctx.cliente);
      } else {
        const card = ctx.card as CardVendido;
        const id = card.id;
        const { reg: fichaCrua } = await lerFichaComVersao(id);
        // CPF, endereço e afins moram no cadastro (bucket privado): por cima da ficha. Bucket fora do ar: a ficha como está.
        const cad = await lerCadastro(id).catch((e) => { logErro('cadastro indisponível no relatório', e); return null; });
        const ficha = sobreporCadastro(fichaCrua, cad);
        dados = dadosEletroposto(card, ficha, cad?.campos.tipo?.valor ?? '');
        const nomeFicha = celulaFicha('cliente', card, ficha, null)?.valor;
        if (typeof nomeFicha === 'string' && nomeFicha) cliente = nomeFicha;
      }

      const documentos: DocBruto[] = [];
      const presentes = new Set<string>();
      for (const item of CATALOGO[ctx.linha]) {
        if (SLOTS_FORA_DO_RELATORIO.has(item.chave)) continue;   // dado pessoal de terceiro: não serve à engenharia
        for (const a of reg.arquivos.filter((x) => x.slot === item.chave)) {
          // Também pelo CONTEÚDO: o tipo que a IA deu ao arquivo (guardado com os rótulos) não pode ser de documento pessoal de
          // terceiro, mesmo que ele esteja em `outros` ou em outro item.
          if (TIPOS_FORA_DA_HOMOLOGACAO.has(rot?.tipos[a.id] ?? '')) continue;
          presentes.add(item.chave);
          const url = urls.get(a.caminho);
          // Só o nome dado pela IA entra (sem nome de pessoa nem número, por regra). O nome manual é texto livre e pode ter
          // nome de pessoa: no relatório, que sai para terceiros, vale o nome do item do catálogo.
          const r = rot?.rotulos[a.id];
          if (url) documentos.push({ slot: item.chave, rotulo: r && r.fonte === 'ia' ? r.rotulo : item.rotulo, mime: a.mime, url });
        }
      }
      // O que foi anexado no após-vender (dossiê da proposta vinculada) entra no lugar do item que está vazio aqui.
      if (ctx.linha === 'vendasolar') {
        // Venda solar pelo card: o dossiê da proposta ligada, já nos itens da `vendasolar`.
        const dv = await dossieDaVendaSolar(ctx, SEG_URL_RELATORIO);
        if (dv) {
          const proprios = new Set(presentes);
          for (const a of dv.arquivos) {
            if (proprios.has(a.slot) || SLOTS_FORA_DO_RELATORIO.has(a.slot)) continue;
            presentes.add(a.slot);
            if (a.url) documentos.push({ slot: a.slot, rotulo: rotulo(a.slot), mime: a.mime, url: a.url });
          }
        }
      }
      const propostaVinculada = ctx.linha === 'solar' ? await vinculoDaLeitura(ctx, reg) : null;
      if (propostaVinculada) {
        const d = await lerDossieVinculado(propostaVinculada, SEG_URL_RELATORIO);
        const proprios = new Set(presentes);
        for (const a of d.arquivos) {
          if (proprios.has(a.slot)) continue;
          presentes.add(a.slot);
          if (a.url) documentos.push({ slot: a.slot, rotulo: rotulo(a.slot), mime: a.mime, url: a.url });
        }
      }
      res.json(montarRelatorio({
        linha: ctx.linha, codigo: codigoDoRelatorio,
        cliente, emitidoEm: agora, dados, documentos,
      }));
    } catch (err) {
      falhou(res, 'relatório falhou', err);
    }
  });
}

/** Sócio liga qualquer proposta; consultor, só as com o nome DELE em `consultor_nome` (vazio = só sócio). */
function propostaDoPapel(ctx: Ctx, consultorDaProposta: string): boolean {
  return ctx.socio || (!!consultorDaProposta.trim() && podeVer(ctx.nome, consultorDaProposta));
}

/** Quem chega às rotas de documentos já passou na posse (dono ou sócio): a regra de remover é a mesma. */
function podeRemover(ctx: Ctx): boolean {
  if (ctx.socio || ehLinhaDeEmpresa(ctx.linha)) return true;   // empresa: quem passou no porteiro (só sócio)
  // Venda solar pelo card: a posse já aceitou o vendedor do card, o consultor da venda ligada ou o sócio.
  if (ctx.linha === 'vendasolar') return !!ctx.card;
  return ctx.linha === 'solar' ? !!ctx.solar : podeVer(ctx.nome, String(ctx.card?.vendedor_nome ?? ''));
}

function mensagemSemEspaco(motivo: 'slot_ocupado' | 'muitos_no_item' | 'muitos_na_venda', item: ItemDoc, linha?: string): string {
  if (motivo === 'slot_ocupado') return 'Este item já tem um arquivo. Remova o atual antes de enviar outro.';
  if (motivo === 'muitos_no_item') return `Este item já tem ${limiteDoItem(item)} arquivos.`;
  return `Esta venda já tem ${tetoDaVenda(linha)} arquivos.`;
}

/** venda (só dígitos) -> proposta vinculada, de todas as vendas da planilha. */
async function lerVinculosDasVendas(): Promise<Map<string, string>> {
  const codigos = (await codigosSolar()).map((c) => c.replace(/\D/g, ''));
  return lerVinculos(codigos);
}
