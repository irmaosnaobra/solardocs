// Junção dos integradores de eletroposto: quem está no portal NEXUS (`nexus_parceiros`) e quem só respondeu o quiz
// (`eletroposto_parceria`, lado integrador). Módulo PURO: sem rede e sem banco (a leitura fica em geradorNexusIntegradores.ts).
//
// Quando são a mesma empresa, nesta ordem: (1) `nexus_parceiros.lead_gerador_id` = id da linha do quiz; (2) sem esse vínculo,
// CNPJ igual sem pontuação, só com 14 dígitos nos dois lados. Nunca por nome nem por telefone.
// O quiz é público e não prova de quem é o CNPJ: na junção só por CNPJ, nada do lead sobe para os campos
// da empresa (telefone, origem, responsável, nome, cidade, UF, data de entrada); as respostas dele ficam só em `quiz`.

import { separarCidadeUf } from './repositorio';

type Reg = Record<string, any>;

export const TETO_INTEGRADORES = 2000;
const DIA_MS = 24 * 60 * 60 * 1000;

export interface ParceiroPortal {
  linha: Reg;
  empresaConta: Reg | null;   // company: nome, nome_fantasia, whatsapp
  usuario: Reg | null;        // users: nome, email, whatsapp
  temLogo: boolean;
}

export interface ArquivoPortal { tipo: 'logo'; nome: string; url: string | null }

export interface Integrador {
  fonte: 'portal' | 'quiz' | 'portal+quiz';
  /** Como portal e quiz foram juntados: `lead_gerador_id` (`lead`), só o CNPJ (`cnpj`) ou sem junção. */
  juncao: 'lead' | 'cnpj' | null;
  parceiro_id: string | null;
  lead_id: string | null;
  /** Outros cadastros do quiz com o mesmo CNPJ desta empresa (os documentos deles também contam em `docs_total`). */
  outros_lead_ids: string[];
  completo: boolean;
  empresa: string | null; cnpj: string | null; cnpj_situacao: string | null;
  responsavel: string | null; telefone: string | null; cidade: string | null; uf: string | null; status: string | null;
  origem: { utm_source: string | null; utm_content: string | null; canal: string | null };
  criado_em: string | null;
  perfil_completo_em: string | null;
  docs_total: number | null;
  /** Só em item do portal: os leads vinculados que têm documento na linha `integrador` (já somados em `docs_total`). */
  docs_lead: Array<{ lead_id: string; total: number }>;
  /** Só em item do quiz: os outros cadastros só do quiz com o mesmo CNPJ. Não são agrupados (o documento é do id do lead). */
  mesmo_cnpj_ids: string[];
  quiz: Reg | null;
  portal: Reg | null;
}

export interface Contagem { chave: string; total: number }
export interface ResumoIntegradores {
  total: number; completos: number; incompletos: number; so_quiz: number; com_documentos: number | null;
  novos_7d: number; novos_30d: number; por_uf: Contagem[]; por_origem: Contagem[];
  /** Quantos itens o teto tirou da lista (o resto do resumo conta todos). */
  fora_da_lista: number;
}

export interface EntradaJuncao {
  parceiros: ParceiroPortal[];
  leads: Reg[];
  /** null = a contagem de documentos falhou. */
  docsParceiro: Map<string, number> | null;
  docsIntegrador: Map<string, number> | null;
  agora: number;
}

const texto = (v: unknown): string | null => {
  const t = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
  return t || null;
};
const primeiro = (...v: unknown[]): string | null => v.map(texto).find((x) => x !== null) ?? null;
const digitos = (v: unknown): string | null => String(v ?? '').replace(/\D/g, '') || null;
const cnpj14 = (v: unknown): string | null => { const d = digitos(v); return d && d.length === 14 ? d : null; };
const quando = (v: unknown): number => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) ? t : 0; };
/** Os apelidos que a tabela de origens do /gerador (integradores.js) mostra com o mesmo rótulo. `Map`: a origem vem do quiz público. */
const APELIDOS = new Map([['ig', 'instagram'], ['fb', 'facebook']]);
const chaveDeOrigem = (v: unknown): string | null => {
  const t = texto(v)?.toLowerCase();
  return t ? APELIDOS.get(t) ?? t.slice(0, 40) : null;
};

/** As respostas da porta de integrador: toda coluna `integrador_*`, sem o prefixo, mais o que a pessoa informou no formulário. */
function respostasDoQuiz(l: Reg): Reg {
  const r: Reg = {};
  for (const [k, v] of Object.entries(l)) if (k.startsWith('integrador_')) r[k.slice('integrador_'.length)] = v ?? null;
  return {
    ...r,
    nome: l.nome ?? null, telefone: l.telefone ?? null, empresa: l.empresa ?? null, cnpj: l.cnpj ?? null,
    cidade: l.cidade ?? null, obs: l.obs ?? null, criado_em: l.created_at ?? null, cadastrado_em: l.cadastrado_em ?? null,
  };
}

/** O perfil como o portal guarda. O logo pesa até 600 KB por empresa: aqui vai só o item, e a `url` é pedida por empresa. */
function perfilDoPortal(p: ParceiroPortal): Reg {
  const arquivos: ArquivoPortal[] = p.temLogo ? [{ tipo: 'logo', nome: 'Logo', url: null }] : [];
  return { ...p.linha, email: texto(p.usuario?.email), tem_logo: p.temLogo, arquivos };
}

function montar(p: ParceiroPortal | null, lead: Reg | null, outros: Reg[], juncao: Integrador['juncao'], e: EntradaJuncao): Integrador {
  const linha = p?.linha ?? null;
  const doLead = juncao === 'cnpj' ? null : lead;   // o lead só preenche os campos de cima quando é comprovadamente da empresa
  const local = separarCidadeUf(doLead?.cidade ?? null, null);
  const datas = [linha?.created_at, doLead?.created_at].filter((d) => quando(d) > 0).map(String).sort((a, b) => quando(a) - quando(b));
  let docs: number | null = null;
  let porLead: Integrador['docs_lead'] = [];
  if (e.docsParceiro && e.docsIntegrador) {
    const vinculados = [...(lead ? [lead] : []), ...outros].map((l) => ({ lead_id: String(l.id), total: e.docsIntegrador!.get(String(l.id)) ?? 0 }));
    docs = vinculados.reduce((s, l) => s + l.total, linha ? e.docsParceiro.get(String(linha.id)) ?? 0 : 0);
    if (linha) porLead = vinculados.filter((l) => l.total > 0);
  }
  return {
    fonte: p ? (lead ? 'portal+quiz' : 'portal') : 'quiz',
    juncao,
    parceiro_id: linha ? String(linha.id) : null,
    lead_id: lead ? String(lead.id) : null,
    outros_lead_ids: outros.map((l) => String(l.id)),
    completo: !!linha?.perfil_completo_em,
    empresa: primeiro(linha?.empresa, p?.empresaConta?.nome_fantasia, p?.empresaConta?.nome, doLead?.empresa),
    cnpj: digitos(linha?.cnpj) ?? digitos(lead?.cnpj),
    cnpj_situacao: texto(linha?.cnpj_situacao),
    responsavel: primeiro(p?.usuario?.nome, doLead?.nome),
    telefone: primeiro(p?.empresaConta?.whatsapp, p?.usuario?.whatsapp, doLead?.telefone),
    cidade: texto(linha?.cidade) ?? local.cidade,
    uf: texto(linha?.uf) ?? local.uf,
    status: texto(linha?.status),
    // O quiz foi o primeiro toque e é onde a marcação costuma estar; o portal completa o que faltar.
    origem: {
      utm_source: chaveDeOrigem(primeiro(doLead?.utm_source, linha?.utm?.utm_source)),
      utm_content: primeiro(doLead?.utm_content, linha?.utm?.utm_content),
      canal: chaveDeOrigem(primeiro(doLead?.origem, linha?.origem)),
    },
    criado_em: datas[0] ?? null,
    perfil_completo_em: texto(linha?.perfil_completo_em),
    docs_total: docs,
    docs_lead: porLead,
    mesmo_cnpj_ids: [],
    quiz: lead ? respostasDoQuiz(lead) : null,
    portal: p ? perfilDoPortal(p) : null,
  };
}

/** Maior total primeiro; no empate, o que tem valor vem antes de `sem_uf` / `sem_origem`. */
function contar(chaves: string[]): Contagem[] {
  const m = new Map<string, number>();
  for (const c of chaves) m.set(c, (m.get(c) ?? 0) + 1);
  return [...m].map(([chave, total]) => ({ chave, total })).sort((a, b) => b.total - a.total || Number(a.chave.startsWith('sem_')) - Number(b.chave.startsWith('sem_')) || a.chave.localeCompare(b.chave));
}

export function juntarIntegradores(e: EntradaJuncao): { itens: Integrador[]; resumo: ResumoIntegradores } {
  const porId = new Map(e.leads.map((l) => [String(l.id), l]));
  const usados = new Set<Reg>();
  const pegar = (l: Reg | undefined): Reg | null => {
    if (!l || usados.has(l)) return null;
    usados.add(l);
    return l;
  };
  // 1º todos os vínculos diretos; só depois o CNPJ, para o CNPJ não tomar a linha que é de outra empresa.
  const vinculados = e.parceiros.map((p) => pegar(porId.get(String(p.linha.lead_gerador_id ?? ''))));
  const porCnpj = new Map<string, Reg[]>();
  for (const l of [...e.leads].sort((a, b) => quando(b.created_at) - quando(a.created_at))) {
    const c = cnpj14(l.cnpj);
    if (c) porCnpj.set(c, [...(porCnpj.get(c) ?? []), l]);
  }
  const itens = e.parceiros.map((p, i) => {
    const c = cnpj14(p.linha.cnpj);
    const mesmos = (c ? porCnpj.get(c) ?? [] : []).map(pegar).filter((l): l is Reg => !!l);
    const direto = vinculados[i] ?? null;
    const principal = direto ?? mesmos.shift() ?? null;
    return montar(p, principal, mesmos, direto ? 'lead' : principal ? 'cnpj' : null, e);
  });
  const soQuiz = e.leads.filter((l) => !usados.has(l));
  const idsPorCnpj = new Map<string, string[]>();
  for (const l of soQuiz) {
    const c = cnpj14(l.cnpj);
    if (c) idsPorCnpj.set(c, [...(idsPorCnpj.get(c) ?? []), String(l.id)]);
  }
  for (const l of soQuiz) {
    const item = montar(null, l, [], null, e);
    item.mesmo_cnpj_ids = (idsPorCnpj.get(cnpj14(l.cnpj) ?? '') ?? []).filter((id) => id !== item.lead_id);
    itens.push(item);
  }

  // O resumo conta todos; o teto corta só a lista.
  itens.sort((a, b) => quando(b.criado_em) - quando(a.criado_em));
  const lista = itens.slice(0, TETO_INTEGRADORES);
  const novos = (dias: number) => itens.filter((i) => quando(i.criado_em) >= e.agora - dias * DIA_MS).length;
  const completos = itens.filter((i) => i.completo).length;
  return {
    itens: lista,
    resumo: {
      total: itens.length,
      completos,
      incompletos: itens.length - completos,
      so_quiz: itens.filter((i) => i.fonte === 'quiz').length,
      com_documentos: e.docsParceiro && e.docsIntegrador ? itens.filter((i) => (i.docs_total ?? 0) > 0).length : null,
      novos_7d: novos(7),
      novos_30d: novos(30),
      por_uf: contar(itens.map((i) => i.uf ?? 'sem_uf')),
      por_origem: contar(itens.map((i) => i.origem.utm_source ?? i.origem.canal ?? 'sem_origem')),
      fora_da_lista: itens.length - lista.length,
    },
  };
}
