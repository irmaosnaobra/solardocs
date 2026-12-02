// ─────────────────────────────────────────────────────────────────────────────
// BACKUP DA PASTA #CONTRATO (02/12/2026): o manifesto de cada cliente solar com código `#NNNN`, para um script do PC do dono gravar
// na pasta local. SOMENTE LEITURA: nada aqui escreve em banco nem em Storage, e nada apaga.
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
import { cidadeUfDoCard, nomeCurto } from './linhasGerador';
import { cidadeUfDoEndereco } from './trelloVendaSolar';
import { ARQUIVOS_SOLAR } from './dossieVenda';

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
  cadastro(card: number): Promise<Cadastro>;
  docs(card: number): Promise<RegistroDocs>;
  rotulos(card: number): Promise<Rotulos>;
  dossie(proposta: string): Promise<ArquivoDossieBackup[]>;
  /** URLs assinadas dos arquivos de `fichas-docs`. Lança se não assinar. */
  assinarFichas(caminhos: string[], segundos: number): Promise<Map<string, string>>;
  /** URL assinada de um arquivo de `dossie-vendas`; null se não assinou. */
  assinarDossie(path: string, segundos: number): Promise<string | null>;
}

export interface ArquivoManifesto {
  id: string; bucket: 'fichas-docs' | 'dossie-vendas'; slot: string; slot_rotulo: string; nome_original: string | null;
  mime: string; bytes: number | null; criado_em: string | null; url: string;
}
export interface ClienteManifesto {
  codigo: string; card: string; nome: string; cidade: string; uf: string; atualizado_em: string | null; dados_hash: string;
  dados: Record<string, unknown>; arquivos: ArquivoManifesto[]; links: Array<{ rotulo: string; url: string }>; erro_parcial?: true; arquivos_com_erro?: number;
}
export interface Manifesto { gerado_em: string; clientes: ClienteManifesto[] }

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
}

async function umCliente(reg: RegistroCodigo, lote: Lote, deps: DepsBackup, parcialDoLote: boolean): Promise<ClienteManifesto> {
  const digitos = reg.codigo.replace(/\D/g, '');
  let parcial = parcialDoLote;
  const tenta = async <T>(f: () => Promise<T>, vazio: T): Promise<T> => { try { return await f(); } catch { parcial = true; return vazio; } };
  const card = reg.card;
  const cardAgenda = lote.cards.get(card) ?? null;
  const lig = lote.ligacoes.get(card) ?? null;

  const [cad, docs, rot] = await Promise.all([
    tenta<Cadastro | null>(() => deps.cadastro(card), null),
    tenta<RegistroDocs | null>(() => deps.docs(card), null),
    tenta<Rotulos | null>(() => deps.rotulos(card), null),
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

  const atualizado = maisRecente(
    reg.em, cad?.em, rot?.em, lig?.em, lote.gestaoCliente.get(reg.codigo)?.em, lote.gestaoGerador.get(card)?.em,
    ...arquivos.map((a) => a.criado_em), ...Object.values(docs?.links ?? {}).map((l) => l.em),
  );
  return {
    codigo: digitos, card: String(card), nome, cidade, uf, atualizado_em: atualizado, dados_hash: hashDosDados(dados), dados, arquivos, links,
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
export async function montarManifesto(deps: DepsBackup, agora: Date = new Date()): Promise<Manifesto> {
  const regs = (await deps.registros()).slice().sort((a, b) => a.codigo.localeCompare(b.codigo));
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
  const l: Lote = { cards: cardsMapa, ligacoes, gestaoCliente, gestaoGerador, propostas };
  const clientes = await emFilas(regs, 4, async (r) => {
    try { return await umCliente(r, l, deps, parcial); } catch {
      const digitos = r.codigo.replace(/\D/g, '');
      const dados = { codigo: digitos, card: r.card };
      return { codigo: digitos, card: String(r.card), nome: `Cliente ${digitos}`, cidade: '', uf: '', atualizado_em: null, dados_hash: hashDosDados(dados), dados, arquivos: [], links: [], erro_parcial: true as const };
    }
  });
  return { gerado_em: agora.toISOString(), clientes };
}
