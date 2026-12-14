// ─────────────────────────────────────────────────────────────────────────────
// TEXTO DO AVISO DE VENDA NO GRUPO DE VENDAS (14/12/2026). PURO: sem banco, sem envio, sem relógio.
//
// Uma bolha só, sem link (o redator escreveu; as palavras não mudam). Campo que falta tira a LINHA INTEIRA (nunca linha em branco):
//   🎉 {consultor} fechou uma venda de {tipo}!      sem consultor: "🎉 Saiu uma venda de {tipo}!"; tipo desconhecido: sem o "de {tipo}"
//   {cliente}, {cidade}                              só um dos dois: só ele; nenhum: some
//   Valor: *R$ 48.900*                               negrito só no valor; ausente ou zero: some
//   Sistema de 12,3 kWp                              só solar e só com o número
//   Pagamento: {pagamento}                           texto livre, só a 1ª letra maiúscula
//   Código: {codigo}
//   {fecho}                                          1 de 6, escolhido por hash da chave da venda (nunca aleatório)
// Só a linha 1 tem emoji. Sem travessão. Sem pedir resposta nem compartilhamento.
// ─────────────────────────────────────────────────────────────────────────────

import { createHash } from 'node:crypto';
import { reaisPtBr, kwpPtBr, type TipoOrcamento } from './orcamentoAvisoTexto';

export type TipoVenda = TipoOrcamento;

/** Uma venda já normalizada (de `propostas` ou de `agendamentos`). `id` é a chave do claim: `p:<codigo>` ou `a:<id>`. */
export interface VendaItem {
  id: string;
  fonte: 'proposta' | 'agendamento';
  tipo: TipoVenda;
  consultor: string;
  cliente: string;
  cidade: string;
  valor: number | null;
  kwp: number | string | null;
  pagamento: string;
  codigo: string;
  /** Só fonte B: já existe o `pos_venda:<id>` do card (valor e modelo gravados). */
  posVenda?: boolean;
  /** Só fonte A: o card ligado a esta proposta (`venda_solar:<card>`, vendaSolarHub). É a MESMA venda que `a:<card>`. */
  card?: number;
}

export const FECHOS = [
  'Mais uma pra conta do time.',
  'Bora pra próxima!',
  'Isso é obra saindo do papel.',
  'Quem corre atrás, vende.',
  'Boa, time. Segue o ritmo.',
  'Venda boa dá gosto de ver.',
] as const;

/** O fecho desta venda: determinístico pelo hash do id (a mesma venda sempre o mesmo fecho). */
export function fechoDe(id: string): string {
  const n = createHash('sha256').update(id).digest().readUInt32BE(0);
  return FECHOS[n % FECHOS.length]!;
}

const limpo = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const t = String(v).replace(/\s+/g, ' ').trim();
  return /^(undefined|null|nan)$/i.test(t) ? '' : t;
};

const ROTULO_TIPO: Record<Exclude<TipoVenda, null>, string> = {
  solar: 'energia solar', eletroposto: 'eletroposto', equipamento: 'equipamento',
};

/** Só a 1ª letra maiúscula; o resto do texto livre fica como veio. */
const primeiraMaiuscula = (t: string): string => (t ? t.charAt(0).toLocaleUpperCase('pt-BR') + t.slice(1) : t);

export function montarTextoVenda(v: VendaItem): string {
  const consultor = limpo(v.consultor);
  const de = v.tipo ? ` de ${ROTULO_TIPO[v.tipo]}` : '';
  const cliente = limpo(v.cliente);
  const cidade = limpo(v.cidade);
  const pagamento = limpo(v.pagamento);
  const codigo = limpo(v.codigo);

  const linhas: string[] = [consultor ? `🎉 ${consultor} fechou uma venda${de}!` : `🎉 Saiu uma venda${de}!`];
  if (cliente && cidade) linhas.push(`${cliente}, ${cidade}`);
  else if (cliente || cidade) linhas.push(cliente || cidade);
  if (v.valor !== null && Number.isFinite(v.valor) && v.valor > 0) linhas.push(`Valor: *${reaisPtBr(v.valor)}*`);
  if (v.tipo === 'solar') {
    const kwp = kwpPtBr(v.kwp);
    if (kwp) linhas.push(`Sistema de ${kwp} kWp`);
  }
  if (pagamento) linhas.push(`Pagamento: ${primeiraMaiuscula(pagamento)}`);
  if (codigo) linhas.push(`Código: ${codigo}`);
  linhas.push(fechoDe(v.id));
  return linhas.join('\n');
}
