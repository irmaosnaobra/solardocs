// ─────────────────────────────────────────────────────────────────────────────
// BACKUP DA PASTA #CONTRATO (02/12/2026): o manifesto de cada cliente solar com código `#NNNN`, para um script do PC do dono gravar
// na pasta local. SOMENTE LEITURA: nada aqui escreve em banco nem em Storage, e nada apaga.
//
// Contrato do item de cada cliente: `codigo`, `card`, `nome`, `cidade`, `uf`, `pasta` (nome da pasta: o mesmo texto do título do cartão do Trello,
// higienizado para o Windows; campo ADITIVO de 03/12/2026). `pasta` SÓ serve para criar pasta NOVA: quem consome deve procurar primeiro
// a pasta existente pelo prefixo `#NNNN`, e o texto pode mudar entre chamadas (nome, titular e cidade mudam no cadastro), `dados`, `arquivos`, `links`, `linha_planilha`, `trello`.
//
// A montagem é pura sobre `DepsBackup` (as leituras entram por injeção; as reais ficam em `backupContratoDeps.ts`). Falha de um
// cliente NÃO derruba os outros: ele sai com `erro_parcial: true` (sem detalhe). Falha numa leitura em lote (cards, planilha, ligações)
// marca todos como parciais e o manifesto segue com o que deu. Só a lista dos códigos faltando vira erro (a rota responde 503).
//
// Nada daqui vai para log: nem URL assinada, nem nome, nem dado pessoal. Só o código do erro, e só nas dependências reais.
// ─────────────────────────────────────────────────────────────────────────────
import crypto from 'crypto';
import { CATALOGO, SLOT_DO_DOSSIE_NA_VENDASOLAR, lerCaminho, type RegistroDocs } from './docsCliente';
import type { RegistroCodigo } from './vendaSolarRegistro';
import type { Ligacao } from './vendaSolarHub';
import type { Cadastro } from './cadastroVenda';
import type { Rotulos } from './docsRotulos';
import type { RegistroGestao } from './gestaoClientes';
import type { CardVendido } from './fichaEletroposto';
import { cidadeUfDoCard, nomeCurto, type EquipDaCompra } from './linhasGerador';
import { melhorGrafiaDaCidade } from './caixaNormal';
import { cidadeUfDoEndereco, localDoCartao, titularDaVenda, tituloDoCartao } from './trelloVendaSolar';
import { ARQUIVOS_SOLAR } from './dossieVenda';
import { cartaoConfiavel } from './vendaSolarCodigo';
import type { PropostaDaLinha } from './linhasGerador';
import { lerTrelloComPrazo, montarLinhaPlanilha, type DepsTrello, type TrelloManifesto } from './backupContratoLinha';

export const SEGUNDOS_URL_BACKUP = 900;   // 15 min

/** A proposta ligada, reduzida ao que o backup guarda (sem o `dados` inteiro). */
export interface PropostaBackup {
  codigo: string; vendido: boolean; kwp: number | null; valor_vendido: number | null; forma_pagamento: string | null;
  cliente_cidade: string | null; cliente_uf: string | null; consultor_nome: string | null;
  qtd_placas: number | null; modelo_placa: string | null; pot_placa_w: number | null; qtd_inversor: number | null; inversor: string | null;
}
/** Arquivo do dossiê da proposta (bucket `dossie-vendas`), já com a trava de que o caminho começa pelo código da proposta. */
export interface ArquivoDossieBackup { slot: string; path: string; nome: string | null; tipo: string; bytes: number | null; em: string | null }

export interface DepsBackup {
  /** Registros ASSINADOS `codigo_solar:NNNN`. Lança se não conseguir listar. */
  registros(): Promise<RegistroCodigo[]>;
  cards(ids: number[]): Promise<Map<number, CardVendido>>;
  ligacoes(): Promise<Map<number, Ligacao>>;
  gestaoCliente(codigos: string[]): Promise<Map<string, RegistroGestao>>;
  gestaoGerador(cards: number[]): Promise<Map<number, RegistroGestao>>;
  propostas(codigos: string[]): Promise<Map<string, PropostaBackup>>;
  /** As mesmas propostas no formato que `montarDerivada` lê (a linha da planilha). */
  propostasLinha(codigos: string[]): Promise<Map<string, PropostaDaLinha>>;
  trello: DepsTrello;
  /** A etiqueta de origem de cada card (`etiquetaDeLead` sobre `created_by` e `src`). Só alimenta a coluna E. */
  origens(ids: number[]): Promise<Map<number, string>>;
  cadastro(card: number): Promise<Cadastro>;
  docs(card: number): Promise<RegistroDocs>;
  rotulos(card: number): Promise<Rotulos>;
  dossie(proposta: string): Promise<ArquivoDossieBackup[]>;
  /** URLs assinadas dos arquivos de `fichas-docs`. Lança se não assinar. */
  assinarFichas(caminhos: string[], segundos: number): Promise<Map<string, string>>;
  /** URL assinada de um arquivo de `dossie-vendas`; null se não assinou. */
  assinarDossie(path: string, segundos: number): Promise<string | null>;
  /** O equipamento COMPRADO do cliente (a Compra da obra), só leitura e uma por cliente; null = sem compra. Ausente nas deps antigas. */
  compra?(card: number): Promise<EquipDaCompra | null>;
}

export interface ArquivoManifesto {
  id: string; bucket: 'fichas-docs' | 'dossie-vendas'; slot: string; slot_rotulo: string; nome_original: string | null;
  mime: string; bytes: number | null; criado_em: string | null; url: string;
}
export interface ClienteManifesto {
  codigo: string; card: string; nome: string; cidade: string; uf: string; atualizado_em: string | null; dados_hash: string;
  /** Nome da pasta do cliente (03/12/2026): o MESMO texto do título do cartão do Trello (`#0067 - (Charley) Daiana Rodrigues - Uberlândia MG`),
   *  já sem os caracteres que o Windows não aceita. Sem dados para o padrão completo: `#NNNN - Nome`. */
  pasta: string;
  dados: Record<string, unknown>; arquivos: ArquivoManifesto[]; links: Array<{ rotulo: string; url: string }>; erro_parcial?: true; arquivos_com_erro?: number;
  /** Letra da planilha -> texto, só o que o /gerador e o Trello sabem preencher (veja `backupContratoLinha.ts`). Ausente quando não deu para montar. */
  linha_planilha?: Record<string, string>;
  /** O estágio no Trello; null quando o cliente não tem card confiável. */
  trello: TrelloManifesto | null;
}
export interface Manifesto { gerado_em: string; clientes: ClienteManifesto[] }
export interface OpcoesManifesto {
  /** Só estes códigos (4 dígitos, sem #). Ausente = todos. */
  codigos?: ReadonlySet<string>;
  /** Prazo TOTAL da parte do Trello, em ms (padrão 60 s). Passado o prazo, os clientes que faltam saem com `trello_erro`. */
  prazoTrelloMs?: number;
}
export const PRAZO_TRELLO_MS = 60_000;

// ── Peças puras ──────────────────────────────────────────────────────────────

/** JSON com as chaves em ordem: o mesmo dado dá sempre o mesmo texto (e o mesmo hash). `undefined` some, como no JSON. */
export function jsonCanonico(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return `[${v.map((x) => jsonCanonico(x)).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${jsonCanonico(o[k])}`).join(',')}}`;
}
export const hashDosDados = (dados: unknown): string => crypto.createHash('sha256').update(jsonCanonico(dados), 'utf8').digest('hex');

const txt = (x: unknown): string => String(x ?? '').trim();
const dataValida = (s: unknown): s is string => typeof s === 'string' && s !== '' && Number.isFinite(Date.parse(s));
/** O mais recente dos instantes válidos, como veio escrito; null se nenhum vale. */
export function maisRecente(...datas: unknown[]): string | null {
  let melhor: string | null = null;
  for (const d of datas) if (dataValida(d) && (melhor === null || Date.parse(d) > Date.parse(melhor))) melhor = d;
  return melhor;
}

/**
 * Texto de pasta do Windows: NFC; sem controle (vira espaço) nem caractere de formato (`\p{Cf}`: U+202E, largura zero); troca `\ / : * ? " < > |`
 * por espaço, junta espaços, tira espaço e ponto do fim; máximo 120 PONTOS DE CÓDIGO (nunca parte um par de surrogate).
 */
export function higienizarPasta(texto: string): string {
  const fim = (t: string): string => t.replace(/[\s.]+$/, '');
  const limpo = txt(texto).normalize('NFC').replace(/\p{Cf}+/gu, '').replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return fim(fim(Array.from(limpo).slice(0, 120).join('')));
}

const rotuloDoSlot = (slot: string): string => CATALOGO.vendasolar.find((i) => i.chave === slot)?.rotulo ?? slot;
const rotuloDoDossie = (chave: string): string => ARQUIVOS_SOLAR.find((s) => s.key === chave)?.label ?? chave;

/** Extensão pelo tipo do arquivo, em lista FECHADA. Nunca vem de texto digitado por quem usa o sistema. */
const EXT_POR_MIME: Readonly<Record<string, string>> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
/** O nome que a pessoa deu ao documento + a extensão do tipo; sem nome, null. Tira o que não serve em nome de arquivo (barra, aspas, controle). */
export function nomeDoArquivo(rotulo: unknown, mime: string): string | null {
  const base = txt(rotulo).replace(/[\/:*?"<>|\u0000-\u001f\u007f]+/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  if (!base) return null;
  const ext = EXT_POR_MIME[txt(mime).toLowerCase()];
  return !ext || base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
}
const tamanho = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null);

const extDe = (path: string): string => /\.([a-z0-9]{2,5})$/i.exec(path)?.[1]?.toLowerCase() ?? '';
const mimeDoDossie = (tipo: string, path: string): string => {
  const t = txt(tipo).split(';')[0].toLowerCase();
  if (t) return t === 'image/jpg' ? 'image/jpeg' : t;
  const e = extDe(path);
  return e === 'pdf' ? 'application/pdf' : e === 'png' ? 'image/png' : e === 'webp' ? 'image/webp' : 'image/jpeg';
};

/** Os valores de um registro da gestão (sem a trilha, sem quem e quando): chave -> valor, sem vazio. */
const valoresDaGestao = (r: RegistroGestao | undefined): Record<string, string | number> => {
  const o: Record<string, string | number> = {};
  for (const [k, c] of Object.entries(r?.campos ?? {})) if (c.valor !== null && txt(c.valor) !== '') o[k] = c.valor;
  return o;
};
const valoresDoCadastro = (c: Cadastro | null): Record<string, string> => {
  const o: Record<string, string> = {};
  for (const [k, g] of Object.entries((c?.campos ?? {}) as Record<string, { valor?: string } | undefined>)) if (g && txt(g.valor) !== '') o[k] = txt(g.valor);
  return o;
};

// ── Um cliente ───────────────────────────────────────────────────────────────

interface Lote {
  cards: Map<number, CardVendido>; ligacoes: Map<number, Ligacao>; gestaoCliente: Map<string, RegistroGestao>;
  gestaoGerador: Map<number, RegistroGestao>; propostas: Map<string, PropostaBackup>;
  propostasLinha: Map<string, PropostaDaLinha>;
  origens: Map<number, string>;
  /** A consulta `propostasLinha` falhou: quem depende de proposta fica sem `linha_planilha`. */
  linhaIndisponivel: boolean;
  /** O instante (ms) em que acaba o prazo do Trello. */
  prazoTrello: number;
  /** O mapa idList -> nome do quadro, lido UMA vez por manifesto e dividido entre os clientes. */
  quadro: () => Promise<ReadonlyMap<string, string>>;
}

async function umCliente(reg: RegistroCodigo, lote: Lote, deps: DepsBackup, parcialDoLote: boolean): Promise<ClienteManifesto> {
  const digitos = reg.codigo.replace(/\D/g, '');
  let parcial = parcialDoLote;
  const tenta = async <T>(f: () => Promise<T>, vazio: T): Promise<T> => { try { return await f(); } catch { parcial = true; return vazio; } };
  const card = reg.card;
  const cardAgenda = lote.cards.get(card) ?? null;
  const lig = lote.ligacoes.get(card) ?? null;

  let compraFalhou = false;
  const [cad, docs, rot, compra] = await Promise.all([
    tenta<Cadastro | null>(() => deps.cadastro(card), null),
    tenta<RegistroDocs | null>(() => deps.docs(card), null),
    tenta<Rotulos | null>(() => deps.rotulos(card), null),
    // A compra é opcional: se a leitura falhar (rede, JSON torto), só a `linha_planilha` deste cliente sai nesta rodada (como a das propostas); o resto segue e NÃO vira `erro_parcial`.
    deps.compra ? Promise.resolve().then(() => deps.compra!(card)).catch(() => { compraFalhou = true; return null; }) : Promise.resolve(null),
  ]);
  const prop = lig?.proposta ? lote.propostas.get(lig.proposta) ?? null : null;
  const propostaValida = prop && prop.vendido ? prop : null;   // a mesma regra da ficha: só proposta vendida mostra o dossiê

  // Nome e cidade: o card da agenda (`agendamentos`), depois o cadastro da venda.
  const doCadastro = valoresDoCadastro(cad);
  const nome = nomeCurto(cardAgenda?.cliente_nome) || nomeCurto(doCadastro.nome) || `Cliente ${digitos}`;
  const inst = cidadeUfDoEndereco(doCadastro.endereco_ponto);
  const doCard = cidadeUfDoCard(cardAgenda?.cidade);
  const cidade = inst?.cidade || txt(propostaValida?.cliente_cidade) || doCard.cidade;
  const uf = inst?.uf || txt(propostaValida?.cliente_uf).toUpperCase() || doCard.uf;

  // Pasta do cliente: o mesmo texto do título do cartão do Trello (nome do card, titular e local da mesma regra da rota do cartão).
  const nomeDoCard = txt(cardAgenda?.cliente_nome) || txt(doCadastro.nome) || nome;
  const cidadePasta = cidade ? melhorGrafiaDaCidade(cidade, doCard.cidade, txt(propostaValida?.cliente_cidade)) : '';
  const localPasta = (cad ? localDoCartao(cad, cardAgenda?.cidade, propostaValida?.cliente_cidade) : '') || (cidadePasta ? `${cidadePasta}${uf ? ` ${uf}` : ''}` : '');
  const pasta = higienizarPasta(tituloDoCartao({ codigoVenda: `#${digitos}`, nome: nomeDoCard, titular: cad ? titularDaVenda(cad) : '', local: localPasta })) || higienizarPasta(`#${digitos} - ${nome}`);

  // Arquivos do gerador (`fichas-docs`) que valem: o caminho é desta venda e não foi apagado.
  const doRegistro = (docs?.arquivos ?? []).filter((a) => {
    const c = lerCaminho(a.caminho);
    return !!c && c.linha === 'vendasolar' && c.codigo === String(card) && !docs?.apagados.includes(a.caminho);
  });
  const dados: Record<string, unknown> = {
    codigo: digitos, card,
    card_agenda: cardAgenda ? {
      id: cardAgenda.id, cliente_nome: cardAgenda.cliente_nome, cidade: cardAgenda.cidade, vendedor_nome: cardAgenda.vendedor_nome,
      status: cardAgenda.status, criado_em: cardAgenda.created_at,
    } : null,
    registro_do_codigo: { por: reg.por, em: reg.em, origem: reg.origem },
    cadastro: doCadastro,
    gestao: { cliente: valoresDaGestao(lote.gestaoCliente.get(reg.codigo)), gerador: valoresDaGestao(lote.gestaoGerador.get(card)) },
    vinculo: lig ? { proposta: lig.proposta, venda: lig.venda, ligado_por: lig.por, ligado_em: lig.em } : null,
    trello: lig?.trello_card ? { card_id: lig.trello_card } : null,
    proposta: propostaValida,
    // O nome que a pessoa deu a cada documento, pela mesma chave de `arquivos[].id` (o caminho no bucket).
    nomes_dos_documentos: Object.fromEntries(doRegistro.flatMap((a) => (rot?.rotulos[a.id] ? [[a.caminho, rot.rotulos[a.id].rotulo]] : []))),
  };

  // Arquivos do gerador (`fichas-docs`): só os que o registro ainda tem, com o caminho desta venda. Apagado no gerador não entra.
  const arquivos: ArquivoManifesto[] = [];
  const links: Array<{ rotulo: string; url: string }> = [];
  // Um arquivo que não assina (sumiu do Storage, por exemplo) fica de fora e é contado; os outros e os dados seguem.
  let comErro = 0;
  const urls = new Map<string, string>();
  if (doRegistro.length) {
    try {
      for (const [k, v] of await deps.assinarFichas(doRegistro.map((a) => a.caminho), SEGUNDOS_URL_BACKUP)) urls.set(k, v);
    } catch {
      // A assinatura em lote é tudo-ou-nada: um caminho ruim derrubaria todos. Tenta um por vez.
      for (const a of doRegistro) {
        try { const u = (await deps.assinarFichas([a.caminho], SEGUNDOS_URL_BACKUP)).get(a.caminho); if (u) urls.set(a.caminho, u); } catch { /* conta abaixo */ }
      }
    }
  }
  for (const a of doRegistro) {
    const url = urls.get(a.caminho);
    if (!url) { comErro++; continue; }
    arquivos.push({
      id: a.caminho, bucket: 'fichas-docs', slot: a.slot, slot_rotulo: rotuloDoSlot(a.slot), nome_original: nomeDoArquivo(rot?.rotulos[a.id]?.rotulo, a.mime),
      mime: a.mime, bytes: tamanho(a.bytes), criado_em: dataValida(a.em) ? a.em : null, url,
    });
  }
  for (const [slot, l] of Object.entries(docs?.links ?? {})) links.push({ rotulo: rotuloDoSlot(slot), url: l.url });

  // Dossiê da proposta ligada (`dossie-vendas`).
  if (propostaValida) {
    const dos = await tenta(() => deps.dossie(propostaValida.codigo), [] as ArquivoDossieBackup[]);
    for (const d of dos) {
      let url: string | null = null;
      try { url = await deps.assinarDossie(d.path, SEGUNDOS_URL_BACKUP); } catch { url = null; }
      if (!url) { comErro++; continue; }
      const slot = SLOT_DO_DOSSIE_NA_VENDASOLAR[d.slot] ?? d.slot;
      arquivos.push({
        id: d.path, bucket: 'dossie-vendas', slot, slot_rotulo: SLOT_DO_DOSSIE_NA_VENDASOLAR[d.slot] ? rotuloDoSlot(slot) : rotuloDoDossie(d.slot),
        nome_original: d.nome, mime: mimeDoDossie(d.tipo, d.path), bytes: tamanho(d.bytes), criado_em: dataValida(d.em) ? d.em : null, url,
      });
    }
  }

  // Linha da planilha e estágio no Trello (campos novos; o resto do cliente não depende deles). Erro do Trello NÃO deixa o cliente parcial.
  let trello: TrelloManifesto | null = null;
  let leuTrello = false;
  let cartaoId: string | null = null;
  try {
    const candidato = lig?.trello_card ?? await deps.trello.cartaoDoRegistro(card).catch(() => null);
    // A mesma regra de confiança das linhas do /gerador: nasceu depois do corte, ou o número foi adotado do Trello pelo alocador.
    if (candidato && (cartaoConfiavel(candidato) || reg.origem === 'trello')) {
      cartaoId = candidato;
      trello = await lerTrelloComPrazo(deps.trello, lote.quadro, candidato, lote.prazoTrello);
      leuTrello = !trello.trello_erro;
    }
  } catch { trello = null; }
  // Sem `linha_planilha` (e sem `erro_parcial`) quando a consulta das propostas falhou para quem depende dela, ou se a montagem lançar.
  let linha: Record<string, string> | null = null;
  try {
    if (lote.linhaIndisponivel && lig?.proposta) throw new Error('sem_proposta');
    if (compraFalhou) throw new Error('sem_compra');
    const p = lig?.proposta ? lote.propostasLinha.get(lig.proposta) ?? null : null;
    linha = montarLinhaPlanilha({
      codigo: reg.codigo, cartaoId, cad, origem: lote.origens.get(card) ?? null, proposta: p && p.vendido ? p : null, trello: leuTrello ? trello : null, compra,
      card: cardAgenda ?? { id: card, cliente_nome: null, cliente_telefone: null, cidade: null, vendedor_nome: null, created_by: null, status: null, created_at: null },
    });
  } catch { linha = null; }

  const atualizado = maisRecente(
    reg.em, cad?.em, rot?.em, lig?.em, lote.gestaoCliente.get(reg.codigo)?.em, lote.gestaoGerador.get(card)?.em,
    ...arquivos.map((a) => a.criado_em), ...Object.values(docs?.links ?? {}).map((l) => l.em),
  );
  return {
    codigo: digitos, card: String(card), nome, cidade, uf, pasta, atualizado_em: atualizado, dados_hash: hashDosDados(dados), dados, arquivos, links,
    ...(linha ? { linha_planilha: linha } : {}), trello,
    ...(parcial || comErro ? { erro_parcial: true as const } : {}),
    ...(comErro ? { arquivos_com_erro: comErro } : {}),
  };
}

/** Um lote em lotes pequenos de cada vez: o Storage e o banco não levam 70 pedidos juntos. */
async function emFilas<T, R>(itens: T[], quantos: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const saida: R[] = new Array(itens.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(quantos, itens.length) }, async () => {
    while (i < itens.length) { const k = i++; saida[k] = await f(itens[k]); }
  }));
  return saida;
}

/** O manifesto de todos os clientes com código. Lança só se a LISTA de códigos não puder ser lida. */
export async function montarManifesto(deps: DepsBackup, agora: Date = new Date(), opcoes: OpcoesManifesto = {}): Promise<Manifesto> {
  const regs = (await deps.registros())
    .filter((r) => !opcoes.codigos || opcoes.codigos.has(r.codigo.replace(/\D/g, '')))
    .sort((a, b) => a.codigo.localeCompare(b.codigo));
  let parcial = false;
  const lote = async <T>(f: () => Promise<T>, vazio: T): Promise<T> => { try { return await f(); } catch { parcial = true; return vazio; } };
  const cards = regs.map((r) => r.card);
  const ligacoes = await lote(() => deps.ligacoes(), new Map<number, Ligacao>());
  const [cardsMapa, gestaoCliente, gestaoGerador] = await Promise.all([
    lote(() => deps.cards(cards), new Map<number, CardVendido>()),
    lote(() => deps.gestaoCliente(regs.map((r) => r.codigo)), new Map<string, RegistroGestao>()),
    lote(() => deps.gestaoGerador(cards), new Map<number, RegistroGestao>()),
  ]);
  const propostas = await lote(
    () => deps.propostas([...new Set(cards.map((c) => ligacoes.get(c)?.proposta).filter((p): p is string => !!p))]),
    new Map<string, PropostaBackup>(),
  );
  const codigosDasPropostas = [...new Set(cards.map((c) => ligacoes.get(c)?.proposta).filter((p): p is string => !!p))];
  let linhaIndisponivel = false;
  const propostasLinha = await deps.propostasLinha(codigosDasPropostas).catch(() => { linhaIndisponivel = true; return new Map<string, PropostaDaLinha>(); });
  // A origem só alimenta a coluna E: se não vier, a E fica sem valor (não é erro do cliente).
  const origens = await deps.origens(cards).catch(() => new Map<number, string>());
  let quadroLido: Promise<ReadonlyMap<string, string>> | null = null;
  const quadro = (): Promise<ReadonlyMap<string, string>> => (quadroLido ??= deps.trello.quadro());
  const l: Lote = { cards: cardsMapa, ligacoes, gestaoCliente, gestaoGerador, propostas, propostasLinha, origens, linhaIndisponivel, quadro, prazoTrello: Date.now() + (opcoes.prazoTrelloMs ?? PRAZO_TRELLO_MS) };
  const clientes = await emFilas(regs, 4, async (r) => {
    try { return await umCliente(r, l, deps, parcial); } catch {
      const digitos = r.codigo.replace(/\D/g, '');
      const dados = { codigo: digitos, card: r.card };
      return { codigo: digitos, card: String(r.card), nome: `Cliente ${digitos}`, cidade: '', uf: '', pasta: `#${digitos} - Cliente ${digitos}`, atualizado_em: null, dados_hash: hashDosDados(dados), dados, arquivos: [], links: [], trello: null, erro_parcial: true as const };
    }
  });
  return { gerado_em: agora.toISOString(), clientes };
}
