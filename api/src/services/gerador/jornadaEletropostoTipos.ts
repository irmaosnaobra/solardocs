// ─────────────────────────────────────────────────────────────────────────────
// JORNADA DO ELETROPOSTO "CHAVE NA MÃO" (13/12/2026; 7 etapas desde 15/12/2026, no padrão da Solar): tipos e constantes. Sem banco, sem relógio, sem rota.
// Copia o padrão da jornada SOLAR sem tocar nela: o motor solar tem dinheiro e obras vivas. Plano: docs/plano-eletroposto-gerador/PLANO.md.
// O estado das etapas mora em `system_state` (`jornada_ep:<chave>`, assinado) e NÃO leva nome de cliente nem dinheiro; a venda (contratante,
// escopo, valores e parcelas) mora no JSON privado do bucket `cadastros-venda` (`eletroposto/<chave>.venda.json`).
// ─────────────────────────────────────────────────────────────────────────────
import type { MotivoEspera } from './jornadaSolar';

export type { MotivoEspera };

export const GATILHOS = ['assinatura', 'emissao_nf', 'entrega_material', 'fim_obra'] as const;
export type Gatilho = typeof GATILHOS[number];
export const ROTULO_GATILHO: Record<Gatilho, string> = {
  assinatura: 'Assinatura do contrato', emissao_nf: 'Emissão das notas', entrega_material: 'Entrega dos materiais', fim_obra: 'Finalização da obra',
};
export const REPASSES = ['semanal', 'quinzenal', 'mensal'] as const;
export type Repasse = typeof REPASSES[number];

export interface DefEtapaEp { n: number; nome: string; curto: string; /** Só informativo: NÃO trava nada (ordem do dono, 10/12/2026). */ quem_costuma: string }
export const ETAPAS_EP: readonly DefEtapaEp[] = [
  { n: 1, nome: 'Venda e documentos', curto: 'Venda', quem_costuma: 'Vendedor' },
  { n: 2, nome: 'Contrato e recibo', curto: 'Contrato', quem_costuma: 'Giovanna' },
  { n: 3, nome: 'Projeto e homologação', curto: 'Projeto', quem_costuma: 'Thiago' },
  { n: 4, nome: 'Compra e materiais', curto: 'Materiais', quem_costuma: 'Thiago' },
  { n: 5, nome: 'Montagem', curto: 'Montagem', quem_costuma: 'Diego' },
  { n: 6, nome: 'Entrega da obra', curto: 'Entrega', quem_costuma: 'Diego' },
  { n: 7, nome: 'Ativação e pós-venda', curto: 'Pós-venda', quem_costuma: 'Thiago' },
];
export const TOTAL_ETAPAS = ETAPAS_EP.length;
export const nomeDaEtapa = (n: number): string => ETAPAS_EP.find((e) => e.n === n)?.nome ?? '';

export const PRAZOS_PADRAO = { material_du: 15, montagem_du: 10 } as const;
export const GARANTIA_MESES = 24;
/** Prazos de atraso por etapa, em dias úteis desde a conclusão da etapa anterior (1: desde o vendido). Etapas 3, 4 e 5 seguem outra regra (ver `prazoDaEtapa`). */
export const DU_APOS_ANTERIOR: Readonly<Record<number, number>> = { 1: 2, 2: 5, 6: 5, 7: 10 };

// ── A venda (JSON privado) ──────────────────────────────────────────────────────────────────────────────────────

/** `cnpj` aceita CNPJ (14 dígitos) ou CPF (11): contrato antigo tem pessoa física. */
export interface ContratanteEp { razao_social: string; cnpj: string; ie: string; sede: string; telefone: string; email: string; representante: string; cargo: string;
  /** Opcionais: saem no parágrafo das partes do contrato CF (CPF e RG de quem assina pelo contratante). */
  representante_cpf?: string; representante_rg?: string }
/** Opcional: as notas fiscais já emitidas (item 3.1 e 3.2 do contrato CF).  em AAAA-MM-DD. */
export interface NotasEp {
  nfe_numero: string; nfe_serie: string; nfse_numero: string; data: string;
  /** Opcionais: o valor de cada nota, em centavos (a contabilidade das vendas). Ausente = não informado. */
  nfe_valor_centavos?: number; nfse_valor_centavos?: number;
}
export interface EscopoEp {
  carregador_modelo: string; carregador_kw: number | null; carregador_qtd: number | null;
  /** `null` = ainda não respondido; `0` = "sem FV" (o mesmo vale para o carport). */
  fv_kwp: number | null; carport_modulos: number | null;
  padrao_a: number | null; trafo: boolean;
  nexus: { ativo: boolean; pct: number | null; repasse: Repasse | null };
}
export interface ParcelaEp {
  pct: number; valor_centavos: number; gatilho: Gatilho;
  /** Opcional: data prevista do recebimento (AAAA-MM-DD). Qualquer pessoa edita. */
  previsto_em?: string | null;
  /** Recebimento: só o ADM marca e desfaz (rota própria). Ausente = não recebida. */
  recebida_em?: string | null; valor_recebido_centavos?: number | null;
}
export interface VendaEp {
  v: 1;
  contratante: ContratanteEp;
  /** Opcional (contrato antigo): segundo contratante. */
  co_contratante: { nome: string; cpf: string } | null;
  local_obra: string;
  escopo: EscopoEp;
  /** `equipamento` e `mao_obra` são `null` na venda antiga que entra pela carga (ainda sem divisão por nota); a venda nova exige a divisão no portão. */
  valores: { total_centavos: number; equipamento_centavos: number | null; mao_obra_centavos: number | null };
  parcelas: ParcelaEp[];
  financiamento: { banco: string } | null;
  /** `null` = contrato antigo em dias corridos: etapas 4 e 5 sem prazo automático e sem cronograma ("prazo conforme contrato"). */
  prazos: { material_du: number; montagem_du: number } | null;
  antecedentes: string | null;
  substitui: string | null;
  /** Opcional: o tipo do estabelecimento (hotel, posto...) que o contrato CF usa nas frases de equipe e de clientes. */
  tipo_estabelecimento?: string | null;
  notas?: NotasEp | null;
  proposta_id: string | null;
  cidade: string;
  uf: string;
}

export const vendaVazia = (): VendaEp => ({
  v: 1,
  contratante: { razao_social: '', cnpj: '', ie: '', sede: '', telefone: '', email: '', representante: '', cargo: '' },
  co_contratante: null,
  local_obra: '',
  escopo: {
    carregador_modelo: '', carregador_kw: null, carregador_qtd: null, fv_kwp: null, carport_modulos: null, padrao_a: null, trafo: false,
    nexus: { ativo: false, pct: null, repasse: null },
  },
  valores: { total_centavos: 0, equipamento_centavos: 0, mao_obra_centavos: 0 },
  parcelas: [],
  financiamento: null,
  prazos: { ...PRAZOS_PADRAO },
  antecedentes: null, substitui: null, proposta_id: null, cidade: '', uf: '',
});

// ── O estado (system_state) ─────────────────────────────────────────────────────────────────────────────────────

export const ACOES_HISTORICO_EP = ['vendido', 'carga', 'concluir', 'marca', 'espera', 'retomar', 'cancelar', 'descancelar', 'numero', 'recebeu', 'desfez_recebimento'] as const;
export type AcaoHistoricoEp = typeof ACOES_HISTORICO_EP[number];

export interface EtapaFeitaEp { concluida_em: string; por: string }
export interface MarcaEp { feito_em: string; por: string; texto?: string }
export interface EstadoEp {
  v: 1;
  /** O id do card (só dígitos) ou `E-<id da ficha>` quando não há card. */
  chave: string;
  card_id: number | null;
  ficha_id: number | null;
  origem: 'vendido' | 'carga';
  vendido_em: string;
  vendido_por: string;
  /** Etapas concluídas, por número ("1" a "7"). Ausente = não concluída. */
  etapas: Record<string, EtapaFeitaEp>;
  /** Itens `marca` do portão, por id. */
  checklist: Record<string, MarcaEp>;
  /** Data (YYYY-MM-DD) do comprovante da 1ª parcela, informada ao concluir a etapa 2. */
  dia_zero: string | null;
  /** Data (YYYY-MM-DD) do termo de entrega, informada ao concluir a etapa 6. */
  termo_entrega_em: string | null;
  espera: { motivo: MotivoEspera; desde: string; por: string } | null;
  cancelada: { em: string; por: string; motivo: string } | null;
  numero_contrato: string | null;
  /** `item`: só nas linhas `marca`, o id do item marcado ou desmarcado (linhas antigas não têm). */
  historico: Array<{ em: string; por: string; acao: AcaoHistoricoEp; etapa: number | null; item?: string }>;
}

export const MAX_HISTORICO = 50;
export const CHAVE_VALIDA = /^(?:\d{1,12}|E-\d{1,12})$/;
export const codigoDaChave = (chave: string): string => chave.replace(/^E-/, '');

export function estadoNovo(
  chave: string, origem: EstadoEp['origem'], por: string, agora: string, vendidoEm: string = agora,
): EstadoEp {
  const ficha = chave.startsWith('E-');
  const id = Number(codigoDaChave(chave));
  return {
    v: 1, chave, card_id: ficha ? null : id, ficha_id: ficha ? id : null, origem, vendido_em: vendidoEm, vendido_por: por,
    etapas: {}, checklist: {}, dia_zero: null, termo_entrega_em: null, espera: null, cancelada: null, numero_contrato: null,
    historico: [{ em: agora, por, acao: origem === 'carga' ? 'carga' : 'vendido', etapa: null }],
  };
}
