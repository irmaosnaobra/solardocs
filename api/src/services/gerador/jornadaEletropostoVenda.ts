// ─────────────────────────────────────────────────────────────────────────────
// A VENDA do eletroposto (JSON privado do bucket): leitura tolerante e validação de tipos do PUT. Função pura.
// O PUT é um PATCH por seção: o que vier no corpo substitui a seção (campo a campo, exceto `parcelas`, que vem inteira); o que não vier fica.
// ─────────────────────────────────────────────────────────────────────────────
import { GATILHOS, REPASSES, vendaVazia, type ContratanteEp, type EscopoEp, type Gatilho, type NotasEp, type ParcelaEp, type Repasse, type VendaEp } from './jornadaEletropostoTipos';

/** `codigo: 'parcela_recebida'`: a venda mexeria numa parcela que já tem recebimento (a rota troca o texto para quem não é ADM). */
export type ResultadoVenda = { ok: true; venda: VendaEp } | { ok: false; erro: string; codigo?: 'parcela_recebida' };

const MAX_CURTO = 200;
const MAX_LONGO = 600;
export const MAX_CENTAVOS = 100_000_000_000;
const MAX_PARCELAS = 6;
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const limpar = (s: string): string => s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();

class Erro extends Error {}
class ErroParcelaRecebida extends Erro {}
/** O texto que o ADM lê; quem não é ADM recebe outro, sem citar recebimento (ver a rota da venda). */
export const MSG_PARCELA_RECEBIDA_ADM = 'Esta parcela já tem recebimento. Desfaça o recebimento antes de mudar o valor dela.';
export const MSG_PARCELA_RECEBIDA_EQUIPE = 'Esta parcela não pode ser alterada agora. Peça ao administrador.';
const falha = (campo: string, esperado: string): never => { throw new Erro(`Campo "${campo}" inválido: ${esperado}.`); };

const texto = (v: unknown, campo: string, max = MAX_CURTO): string => {
  if (typeof v !== 'string') return falha(campo, 'precisa ser texto');
  const t = limpar(v);
  return t.length > max ? falha(campo, `no máximo ${max} caracteres`) : t;
};
const textoOuNulo = (v: unknown, campo: string, max = MAX_LONGO): string | null => (v === null ? null : texto(v, campo, max) || null);
const numeroOuNulo = (v: unknown, campo: string, max = 100_000): number | null => {
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) return falha(campo, 'precisa ser número, zero ou maior');
  return v;
};
const centavos = (v: unknown, campo: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_CENTAVOS) return falha(campo, 'precisa ser inteiro em centavos');
  return v;
};
const centavosOuNulo = (v: unknown, campo: string): number | null => (v === null ? null : centavos(v, campo));
const inteiroDe = (v: unknown, campo: string, min: number, max: number): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) return falha(campo, `inteiro de ${min} a ${max}`);
  return v;
};

const CAMPOS_CONTRATANTE: ReadonlyArray<keyof ContratanteEp> = ['razao_social', 'cnpj', 'ie', 'sede', 'telefone', 'email', 'representante', 'cargo', 'representante_cpf', 'representante_rg'];

function contratante(atual: ContratanteEp, v: unknown): ContratanteEp {
  const o = obj(v);
  if (!o) return falha('contratante', 'precisa ser objeto');
  const novo = { ...atual };
  for (const k of CAMPOS_CONTRATANTE) if (o[k] !== undefined) novo[k] = texto(o[k], `contratante.${k}`, k === 'sede' ? MAX_LONGO : MAX_CURTO);
  return novo;
}

function escopo(atual: EscopoEp, v: unknown): EscopoEp {
  const o = obj(v);
  if (!o) return falha('escopo', 'precisa ser objeto');
  const n = { ...atual, nexus: { ...atual.nexus } };
  if (o.carregador_modelo !== undefined) n.carregador_modelo = texto(o.carregador_modelo, 'escopo.carregador_modelo');
  if (o.carregador_kw !== undefined) n.carregador_kw = numeroOuNulo(o.carregador_kw, 'escopo.carregador_kw', 10_000);
  if (o.carregador_qtd !== undefined) n.carregador_qtd = o.carregador_qtd === null ? null : inteiroDe(o.carregador_qtd, 'escopo.carregador_qtd', 0, 1000);
  if (o.fv_kwp !== undefined) n.fv_kwp = numeroOuNulo(o.fv_kwp, 'escopo.fv_kwp', 100_000);
  if (o.carport_modulos !== undefined) n.carport_modulos = o.carport_modulos === null ? null : inteiroDe(o.carport_modulos, 'escopo.carport_modulos', 0, 10_000);
  if (o.padrao_a !== undefined) n.padrao_a = numeroOuNulo(o.padrao_a, 'escopo.padrao_a', 10_000);
  if (o.trafo !== undefined) { if (typeof o.trafo !== 'boolean') falha('escopo.trafo', 'precisa ser verdadeiro ou falso'); n.trafo = o.trafo as boolean; }
  if (o.nexus !== undefined) {
    const x = obj(o.nexus);
    if (!x) return falha('escopo.nexus', 'precisa ser objeto');
    if (x.ativo !== undefined) { if (typeof x.ativo !== 'boolean') falha('escopo.nexus.ativo', 'precisa ser verdadeiro ou falso'); n.nexus.ativo = x.ativo as boolean; }
    if (x.pct !== undefined) n.nexus.pct = numeroOuNulo(x.pct, 'escopo.nexus.pct', 100);
    if (x.repasse !== undefined) {
      if (x.repasse !== null && !REPASSES.includes(x.repasse as Repasse)) falha('escopo.nexus.repasse', 'semanal, quinzenal ou mensal');
      n.nexus.repasse = x.repasse as Repasse | null;
    }
  }
  return n;
}

function notas(v: unknown, atual: NotasEp | null | undefined): NotasEp | null {
  if (v === null) return null;
  const o = obj(v);
  if (!o) return falha('notas', 'precisa ser objeto ou nulo');
  const t = (k: 'nfe_numero' | 'nfe_serie' | 'nfse_numero' | 'data', max: number): string => (o[k] === undefined || o[k] === null ? '' : texto(o[k], `notas.${k}`, max));
  const n: NotasEp = { nfe_numero: t('nfe_numero', 30), nfe_serie: t('nfe_serie', 10), nfse_numero: t('nfse_numero', 30), data: t('data', 10) };
  if (n.data && !/^\d{4}-\d{2}-\d{2}$/.test(n.data)) falha('notas.data', 'AAAA-MM-DD');
  // O valor de cada nota é opcional: ausente no corpo mantém o que já estava; null apaga.
  for (const k of ['nfe_valor_centavos', 'nfse_valor_centavos'] as const) {
    const x = o[k] === undefined ? atual?.[k] ?? null : centavosOuNulo(o[k], `notas.${k}`);
    if (x !== null) n[k] = x;
  }
  return n;
}

/** AAAA-MM-DD que existe no calendário e é de 2020 em diante. */
const dataValida = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s) || s < '2020-01-01') return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const dataOuNulo = (v: unknown, campo: string): string | null => (v === null ? null : dataValida(v) ? v : falha(campo, 'AAAA-MM-DD'));

/**
 * `aceitaRecebimento` (leitura do bucket e carga do ADM): o corpo traz `recebida_em` e `valor_recebido_centavos`. No PUT da obra (qualquer pessoa) é `false`:
 * o recebimento que já está gravado na mesma posição é mantido e o que vier no corpo é ignorado (só a rota do ADM marca e desfaz). A posição só é confiável porque
 * `conferirRecebidas` (em `aplicarNaVenda`) recusa mexer numa parcela recebida.
 */
function parcelas(v: unknown, total: number, atuais: readonly ParcelaEp[], aceitaRecebimento: boolean): ParcelaEp[] {
  if (!Array.isArray(v) || v.length > MAX_PARCELAS) return falha('parcelas', `lista de até ${MAX_PARCELAS}`);
  return v.map((p, i) => {
    const o = obj(p);
    if (!o) return falha(`parcelas[${i}]`, 'precisa ser objeto');
    const pct = o.pct;
    if (typeof pct !== 'number' || !Number.isFinite(pct) || pct <= 0 || pct > 100) return falha(`parcelas[${i}].pct`, 'percentual de 0 a 100');
    if (!GATILHOS.includes(o.gatilho as Gatilho)) return falha(`parcelas[${i}].gatilho`, GATILHOS.join(', '));
    const valor = o.valor_centavos === undefined || o.valor_centavos === null ? Math.round((total * pct) / 100) : centavos(o.valor_centavos, `parcelas[${i}].valor_centavos`);
    const nova: ParcelaEp = { pct, valor_centavos: valor, gatilho: o.gatilho as Gatilho };
    const previsto = o.previsto_em === undefined ? atuais[i]?.previsto_em ?? null : dataOuNulo(o.previsto_em, `parcelas[${i}].previsto_em`);
    if (previsto) nova.previsto_em = previsto;
    const fonte = aceitaRecebimento ? o : atuais[i];
    const recebida = fonte ? dataOuNulo(fonte.recebida_em ?? null, `parcelas[${i}].recebida_em`) : null;
    if (recebida) {
      const rec = fonte?.valor_recebido_centavos;
      nova.recebida_em = recebida;
      nova.valor_recebido_centavos = rec === undefined || rec === null ? valor : centavos(rec, `parcelas[${i}].valor_recebido_centavos`);
    }
    return nova;
  });
}

/** Parcela já recebida não muda de pct, gatilho nem valor, não sai do lugar e não some: senão a marca de recebimento (presa à posição) cairia em outra parcela. */
function conferirRecebidas(atuais: readonly ParcelaEp[], novas: readonly ParcelaEp[]): void {
  atuais.forEach((a, i) => {
    const n = novas[i];
    if (a.recebida_em && (!n || n.pct !== a.pct || n.gatilho !== a.gatilho || n.valor_centavos !== a.valor_centavos)) {
      throw new ErroParcelaRecebida(MSG_PARCELA_RECEBIDA_ADM);
    }
  });
}

/** Aplica o corpo sobre a venda atual (ou vazia). Erro de tipo devolve a mensagem para a tela; nada é gravado aqui. */
export function aplicarNaVenda(atual: VendaEp | null, corpo: unknown, aceitaRecebimento = false): ResultadoVenda {
  const o = obj(corpo);
  if (!o) return { ok: false, erro: 'Pedido inválido.' };
  try {
    const v: VendaEp = { ...(atual ?? vendaVazia()) };
    if (o.contratante !== undefined) v.contratante = contratante(v.contratante, o.contratante);
    if (o.co_contratante !== undefined) {
      const c = o.co_contratante === null ? null : obj(o.co_contratante);
      if (o.co_contratante !== null && !c) falha('co_contratante', 'precisa ser objeto ou nulo');
      v.co_contratante = c ? { nome: texto(c.nome ?? '', 'co_contratante.nome'), cpf: texto(c.cpf ?? '', 'co_contratante.cpf', 30) } : null;
    }
    if (o.local_obra !== undefined) v.local_obra = texto(o.local_obra, 'local_obra', MAX_LONGO);
    if (o.escopo !== undefined) v.escopo = escopo(v.escopo, o.escopo);
    if (o.valores !== undefined) {
      const x = obj(o.valores);
      if (!x) return { ok: false, erro: 'Campo "valores" inválido: precisa ser objeto.' };
      const n = { ...v.valores };
      if (x.total_centavos !== undefined) n.total_centavos = centavos(x.total_centavos, 'valores.total_centavos');
      if (x.equipamento_centavos !== undefined) n.equipamento_centavos = centavosOuNulo(x.equipamento_centavos, 'valores.equipamento_centavos');
      if (x.mao_obra_centavos !== undefined) n.mao_obra_centavos = centavosOuNulo(x.mao_obra_centavos, 'valores.mao_obra_centavos');
      v.valores = n;
    }
    if (o.parcelas !== undefined) v.parcelas = parcelas(o.parcelas, v.valores.total_centavos, atual?.parcelas ?? [], aceitaRecebimento);
    else if (o.valores !== undefined) v.parcelas = v.parcelas.map((p) => ({ ...p, valor_centavos: Math.round((v.valores.total_centavos * p.pct) / 100) }));
    if (!aceitaRecebimento && atual) conferirRecebidas(atual.parcelas, v.parcelas);
    if (o.financiamento !== undefined) {
      const f = o.financiamento === null ? null : obj(o.financiamento);
      if (o.financiamento !== null && !f) falha('financiamento', 'precisa ser objeto ou nulo');
      v.financiamento = f ? { banco: texto(f.banco ?? '', 'financiamento.banco') } : null;
    }
    if (o.prazos !== undefined) {
      const p = o.prazos === null ? null : obj(o.prazos);
      if (o.prazos !== null && !p) falha('prazos', 'precisa ser objeto ou nulo');
      v.prazos = p ? {
        material_du: p.material_du === undefined ? (v.prazos?.material_du ?? 15) : inteiroDe(p.material_du, 'prazos.material_du', 1, 120),
        montagem_du: p.montagem_du === undefined ? (v.prazos?.montagem_du ?? 10) : inteiroDe(p.montagem_du, 'prazos.montagem_du', 1, 120),
      } : null;
    }
    if (o.antecedentes !== undefined) v.antecedentes = textoOuNulo(o.antecedentes, 'antecedentes', 2000);
    if (o.substitui !== undefined) v.substitui = textoOuNulo(o.substitui, 'substitui');
    if (o.tipo_estabelecimento !== undefined) v.tipo_estabelecimento = textoOuNulo(o.tipo_estabelecimento, 'tipo_estabelecimento', 60);
    if (o.notas !== undefined) v.notas = notas(o.notas, atual?.notas);
    if (o.proposta_id !== undefined) v.proposta_id = textoOuNulo(o.proposta_id, 'proposta_id', 60);
    if (o.cidade !== undefined) v.cidade = texto(o.cidade, 'cidade', 80);
    if (o.uf !== undefined) { v.uf = texto(o.uf, 'uf', 2).toUpperCase(); if (v.uf && !/^[A-Z]{2}$/.test(v.uf)) falha('uf', 'duas letras'); }
    return { ok: true, venda: v };
  } catch (e) {
    if (e instanceof ErroParcelaRecebida) return { ok: false, erro: e.message, codigo: 'parcela_recebida' };
    if (e instanceof Erro) return { ok: false, erro: e.message };
    throw e;
  }
}

/** O JSON lido do bucket: o que não passar na validação vira a venda vazia (nunca lança). */
export function normalizarVenda(value: unknown): VendaEp {
  const r = aplicarNaVenda(null, value, true);
  return r.ok ? r.venda : vendaVazia();
}
