// ─────────────────────────────────────────────────────────────────────────────
// TEXTO DO AVISO DE ORÇAMENTO NO GRUPO DE VENDAS (11/12/2026). PURO: sem banco, sem envio, sem relógio.
//
// Uma mensagem só, SEM link (o redator escreveu; as palavras não mudam):
//   📄 {consultor} gerou um orçamento solar | de eletroposto | de equipamento | (sem tipo: só "um orçamento")
//   {cliente}, {cidade}            (sem cliente: "Em {cidade}"; sem cidade: só o cliente; sem os dois: a linha some)
//   Sistema de {kwp} kWp           (SÓ solar, e só com o número)
//   Valor: R$ 48.900               (pt-BR, sem centavos se inteiro; 0/NaN/ausente: a linha some)
//   Código: {codigo}
// Campo ausente = a linha some inteira. Nunca "undefined", "null", vírgula solta ou "kWp" sem número.
//
// DE ONDE VEM CADA COISA (a tabela `propostas` do Gerador, lida com a service key):
//  - tipo: coluna `propostas.tipo` ('solar' | 'eletroposto'). O orçamento de EQUIPAMENTO grava tipo 'eletroposto'
//    (a coluna tem CHECK) e se distingue por `dados.produto === 'equipamento'` (index.html, _orcamentoEquipRowFromDados).
//    A proposta solar não preenche `tipo` no INSERT (o banco resolve o padrão): tipo vazio com `kwp` > 0 vale solar,
//    a mesma leitura que o CRM faz (`tipo !== 'eletroposto'` é solar).
//  - consultor/cliente/cidade/kwp: colunas consultor_nome, cliente_nome, cliente_cidade, kwp.
//  - VALOR: não existe coluna; está dentro de `dados` (jsonb). As chaves reais, por montador do front:
//      solar (_propostaRowFromDados, index.html ~8837)      → dados.precoVista (à vista; é o "valor" do CRM), senão dados.precoOrcamento
//      eletroposto, link de 1 página (_orcamentoEpRowFromDados, ~8871) → dados.total (em REAIS)
//      equipamento (_orcamentoEquipRowFromDados, ~20987)    → dados.total (em REAIS; os centavos exatos ficam em dados.cent, que não é usado)
//      orçamento completo / sociedade (_completoRowFromDados, ~17453) → dados.ent.invest (o aporte, na sociedade)
//    O extrator tenta as chaves nesta ordem conforme o tipo, aceita número ou texto "R$ 48.900,50" e ignora o que for 0/NaN.
// ─────────────────────────────────────────────────────────────────────────────

export interface PropostaLinha {
  codigo?: string | null;
  tipo?: string | null;
  consultor_nome?: string | null;
  cliente_nome?: string | null;
  cliente_cidade?: string | null;
  kwp?: number | string | null;
  dados?: unknown;
  created_at?: string | null;
}

export type TipoOrcamento = 'solar' | 'eletroposto' | 'equipamento' | null;

/** Texto limpo ou '' (nada de "undefined" ou "null" por engano). */
const limpo = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const t = String(v).replace(/\s+/g, ' ').trim();
  return /^(undefined|null|nan)$/i.test(t) ? '' : t;
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});

/** Número de um valor que veio como número ou como texto pt-BR ("R$ 48.900,50", "48900.5"). null se não der. */
export function numeroDe(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  let t = v.replace(/R\$|\s/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function tipoDoOrcamento(l: PropostaLinha): TipoOrcamento {
  const dados = obj(l.dados);
  const tipo = limpo(l.tipo).toLowerCase();
  const produto = limpo(dados.produto).toLowerCase();
  if (produto === 'equipamento') return 'equipamento';
  if (tipo === 'eletroposto' || produto === 'eletroposto') return 'eletroposto';
  if (tipo === 'solar') return 'solar';
  if (!tipo && (numeroDe(l.kwp) ?? 0) > 0) return 'solar';
  return null;
}

/** O valor do orçamento em reais, ou null (a linha some). Ver o mapa de chaves no topo do arquivo. */
export function valorDoOrcamento(l: PropostaLinha, tipo: TipoOrcamento = tipoDoOrcamento(l)): number | null {
  const d = obj(l.dados);
  const ent = obj(d.ent);
  const caminhos: unknown[] = tipo === 'solar'
    ? [d.precoVista, d.precoOrcamento, d.total, ent.invest]
    : [d.total, ent.invest, d.precoVista, d.precoOrcamento];
  for (const c of caminhos) {
    const n = numeroDe(c);
    if (n !== null && n > 0) return n;
  }
  return null;
}

const comMilhar = (inteiro: string): string => inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** "R$ 48.900" (inteiro) ou "R$ 48.900,50". Sem Intl, para não depender do ICU do servidor. */
export function reaisPtBr(v: number): string {
  const centavos = Math.round(v * 100);
  const inteiro = Math.floor(centavos / 100);
  const resto = centavos % 100;
  return `R$ ${comMilhar(String(inteiro))}${resto ? `,${String(resto).padStart(2, '0')}` : ''}`;
}

/** "8,2" (até 2 casas, sem zero sobrando) ou '' quando não há número positivo. */
export function kwpPtBr(v: unknown): string {
  const n = numeroDe(v);
  if (n === null || n <= 0) return '';
  return String(Math.round(n * 100) / 100).replace('.', ',');
}

const ROTULO_TIPO: Record<Exclude<TipoOrcamento, null>, string> = {
  solar: ' solar', eletroposto: ' de eletroposto', equipamento: ' de equipamento',
};

export function montarTextoOrcamento(l: PropostaLinha): string {
  const tipo = tipoDoOrcamento(l);
  const consultor = limpo(l.consultor_nome) || 'Alguém';
  const cliente = limpo(l.cliente_nome);
  const cidade = limpo(l.cliente_cidade);
  const codigo = limpo(l.codigo);

  const linhas: string[] = [`📄 ${consultor} gerou um orçamento${tipo ? ROTULO_TIPO[tipo] : ''}`];
  if (cliente && cidade) linhas.push(`${cliente}, ${cidade}`);
  else if (cliente) linhas.push(cliente);
  else if (cidade) linhas.push(`Em ${cidade}`);
  if (tipo === 'solar') {
    const kwp = kwpPtBr(l.kwp ?? obj(obj(l.dados).item).kwp);
    if (kwp) linhas.push(`Sistema de ${kwp} kWp`);
  }
  const valor = valorDoOrcamento(l, tipo);
  if (valor !== null) linhas.push(`Valor: ${reaisPtBr(valor)}`);
  if (codigo) linhas.push(`Código: ${codigo}`);
  return linhas.join('\n');
}
