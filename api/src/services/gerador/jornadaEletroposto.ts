// ─────────────────────────────────────────────────────────────────────────────
// JORNADA DO ELETROPOSTO "CHAVE NA MÃO": as regras PURAS (portões, etapa atual, prazos, cronograma, parcelas e garantia).
// Sem banco e sem relógio: quem chama passa o estado, a venda, os slots do dossiê e "hoje" (YYYY-MM-DD de Brasília).
// Qualquer pessoa logada conclui qualquer etapa; `quem_costuma` é só rótulo. NADA aqui grava no Caixa (`fin:*`).
// ─────────────────────────────────────────────────────────────────────────────
import { diasUteisDepois, ehDiaUtil, somarDiasUteis } from './jornadaSolar';
import { diaDeBrasilia } from '../agenda/viradaDoDia';
import {
  DU_APOS_ANTERIOR, GARANTIA_MESES, GATILHOS, REPASSES, TOTAL_ETAPAS,
  vendaVazia, type EstadoEp, type Gatilho, type VendaEp,
} from './jornadaEletropostoTipos';

export { ehDiaUtil, somarDiasUteis };

// ── O portão: itens por etapa ───────────────────────────────────────────────────────────────────────────────────

export type TipoItem = 'dado' | 'anexo' | 'marca';
export interface ItemPortao {
  id: string; tipo: TipoItem; texto: string; feito: boolean;
  /** Informativo: não trava a conclusão. */
  opcional?: boolean;
  /** `anexo`: o slot do dossiê da linha eletroposto. */
  slot?: string;
  /** `marca`: o tique só vale com texto (a referência). */
  exige_texto?: boolean;
  /** `marca` que é a alternativa de um item `anexo` (id do anexo): só informação para a tela juntar as duas linhas numa. Não muda o portão. */
  alternativa_de?: string;
}
export interface ContextoItens { venda: VendaEp; estado: EstadoEp; slots: ReadonlySet<string> }

const soDigitos = (s: string): string => s.replace(/\D/g, '');
const preenchido = (s: string | null | undefined): boolean => !!String(s ?? '').trim();
const positivo = (n: number | null | undefined): boolean => typeof n === 'number' && n > 0;
/** CNPJ (14 dígitos) ou CPF (11): contrato antigo tem pessoa física. */
export const documentoValido = (s: string): boolean => [11, 14].includes(soDigitos(s).length);

const dado = (id: string, texto: string, feito: boolean): ItemPortao => ({ id, tipo: 'dado', texto, feito });
const anexo = (id: string, texto: string, slot: string, c: ContextoItens, tambem = false, opcional = false): ItemPortao =>
  ({ id, tipo: 'anexo', texto, slot, feito: c.slots.has(slot) || tambem, ...(opcional ? { opcional: true } : {}) });
const marcaOk = (c: ContextoItens, id: string, exigeTexto = false): boolean => {
  const m = c.estado.checklist[id];
  return !!m && (!exigeTexto || preenchido(m.texto));
};
const marca = (id: string, texto: string, c: ContextoItens, o: { opcional?: boolean; exigeTexto?: boolean; alternativaDe?: string } = {}): ItemPortao => ({
  id, tipo: 'marca', texto, feito: marcaOk(c, id, o.exigeTexto),
  ...(o.opcional ? { opcional: true } : {}), ...(o.exigeTexto ? { exige_texto: true } : {}),
  ...(o.alternativaDe ? { alternativa_de: o.alternativaDe } : {}),
});

function faltaDoContratante(v: VendaEp): string[] {
  const c = v.contratante;
  const f: string[] = [];
  if (!preenchido(c.razao_social)) f.push('razão social');
  if (!documentoValido(c.cnpj)) f.push('CNPJ ou CPF');
  if (!preenchido(c.ie)) f.push('IE (ou "isento")');
  if (!preenchido(c.sede)) f.push('sede');
  if (!preenchido(c.representante)) f.push('representante');
  if (!preenchido(c.telefone)) f.push('telefone');
  if (!preenchido(c.email)) f.push('e-mail');
  return f;
}
export const somaDosPct = (v: VendaEp): number => Math.round(v.parcelas.reduce((a, p) => a + p.pct, 0) * 1000) / 1000;
const parcelasOk = (v: VendaEp): boolean =>
  v.parcelas.length > 0 && somaDosPct(v) === 100 && v.parcelas.every((p) => p.pct > 0 && GATILHOS.includes(p.gatilho));
/** A divisão por nota: equipamento (NF-e) + mão de obra (NFS-e) = total. Na venda antiga (carga) ela pode faltar. */
const valoresOk = (v: VendaEp): boolean => {
  const { total_centavos: t, equipamento_centavos: e, mao_obra_centavos: m } = v.valores;
  return t > 0 && e !== null && m !== null && e > 0 && m > 0 && e + m === t;
};

/**
 * O que cada etapa pede para concluir (7 etapas desde 15/12/2026). Item que depende do escopo só existe quando o escopo o tem (FV, carport, padrão, trafo, NEXUS).
 * Os anexos `opcional` (documento do contratante e conta de luz na 1; projeto e ART na 3) só mostram o que já foi enviado: nunca travam o Concluir.
 * A etapa 4 (compra e materiais) junta os itens de duas etapas antigas: o portão cobra os dois grupos.
 */
export function itensDaEtapa(n: number, c: ContextoItens): ItemPortao[] {
  const v = c.venda;
  const e = v.escopo;
  const comFv = positivo(e.fv_kwp);
  const comCarport = positivo(e.carport_modulos);
  const soFaltaCemig = marcaOk(c, 'so_falta_cemig');
  switch (n) {
    case 1: {
      const falta = faltaDoContratante(v);
      return [
        dado('proposta', 'Proposta ligada', preenchido(v.proposta_id)),
        dado('contratante', falta.length ? `Dados do contratante (falta ${falta.join(', ')})` : 'Dados do contratante', falta.length === 0),
        dado('local_obra', 'Local da obra', preenchido(v.local_obra)),
        dado('escopo_carregador', 'Carregador: modelo, kW e quantidade', preenchido(e.carregador_modelo) && positivo(e.carregador_kw) && positivo(e.carregador_qtd)),
        dado('escopo_fv', 'Potência da FV (kWp), ou sem FV', e.fv_kwp !== null),
        dado('escopo_carport', 'Carport (módulos), ou sem carport', e.carport_modulos !== null),
        dado('escopo_padrao', 'Padrão de entrada em A', positivo(e.padrao_a)),
        ...(e.nexus.ativo ? [dado('escopo_nexus', 'NEXUS: percentual do faturamento', positivo(e.nexus.pct))] : []),
        dado('valores', 'Total = equipamento (NF-e) + mão de obra (NFS-e)', valoresOk(v)),
        dado('parcelas', 'Parcelas somando 100%', parcelasOk(v)),
        anexo('documento_titular', 'Documento do contratante (CNH ou RG)', 'documento_titular', c, false, true),
        anexo('conta_luz', 'Conta de luz do local', 'conta_luz', c, false, true),
      ];
    }
    case 2:
      return [
        dado('contrato_numero', 'Contrato gerado', preenchido(c.estado.numero_contrato)),
        anexo('contrato_assinado', 'Contrato assinado', 'contrato_assinado', c),
        anexo('nfe', 'NF-e do equipamento', 'nfe', c),
        anexo('nfse', 'NFS-e da mão de obra', 'nfse', c),
        anexo('comprovante_parcela1', 'Recibo ou comprovante da 1ª parcela', 'comprovante_parcela1', c),
        dado('dia_zero', 'Data do comprovante da 1ª parcela (dia zero)', preenchido(c.estado.dia_zero)),
      ];
    case 3:
      return [
        anexo('parecer_acesso', 'Parecer de acesso da Cemig', 'parecer_acesso', c, marcaOk(c, 'cemig_ja_liberada', true)),
        marca('cemig_ja_liberada', 'Cemig já liberada antes (informe a referência)', c, { opcional: true, exigeTexto: true, alternativaDe: 'parecer_acesso' }),
        anexo('projeto', 'Projeto de engenharia', 'projeto', c, false, true),
        anexo('art', 'ART', 'art', c, false, true),
      ];
    case 4:
      return [
        anexo('pedido_compra', 'Pedido e comprovante da compra', 'pedido_compra', c),
        marca('compra_carregador', 'Carregador comprado', c),
        ...(comFv ? [marca('compra_fv', 'Módulos do FV comprados', c)] : []),
        ...(comCarport ? [marca('compra_carport', 'Estrutura do carport comprada', c)] : []),
        ...(positivo(e.padrao_a) ? [marca('compra_padrao', 'Padrão de entrada comprado', c)] : []),
        ...(e.trafo ? [marca('compra_trafo', 'Trafo comprado', c)] : []),
        anexo('fotos_material', 'Fotos do material no local', 'fotos_material', c),
        marca('registro_entrega_material', 'Termo ou registro de entrega dos materiais (cláusula 3.5)', c),
      ];
    case 5:
      return [
        anexo('diario_obra', 'Diário da obra com fotos', 'instalacao', c),
        marca('carregador_instalado', 'Carregador instalado', c),
        ...(comFv ? [marca('fv_ligado', 'FV ligado', c)] : []),
      ];
    case 6:
      return [
        anexo('teste_recarga', 'Teste de recarga com foto', 'teste_recarga', c),
        anexo('termo_entrega', 'Termo de entrega assinado', 'termo_entrega', c, soFaltaCemig),
        dado('termo_data', 'Data do termo de entrega', preenchido(c.estado.termo_entrega_em) || soFaltaCemig),
        marca('so_falta_cemig', 'Só falta a Cemig ligar (cláusula 5.5)', c, { opcional: true, alternativaDe: 'termo_entrega' }),
      ];
    case 7:
      return [
        ...(soFaltaCemig ? [marca('cemig_ligada', 'Cemig ligou ou vistoriou', c)] : []),
        ...(e.nexus.ativo ? [
          marca('nexus_ativa', 'Estação ativa na NEXUS', c),
          dado('repasse', 'Repasse escolhido (semanal, quinzenal ou mensal)', e.nexus.repasse !== null && REPASSES.includes(e.nexus.repasse)),
        ] : []),
        marca('conta_zerada', 'Conta zerada no Caixa', c),
      ];
    default:
      return [];
  }
}

/**
 * Itens e etapa que dependem do RECEBIMENTO (decisão de 16/12): "Conta zerada no Caixa" diz que tudo entrou. Quem não é ADM não vê o item (nem o estado dele)
 * e não conclui a etapa dele; o ADM marca o item e conclui a etapa.
 */
export const ITENS_SO_ADM: readonly string[] = ['conta_zerada'];
export const ETAPA_SO_ADM = 7;

export const faltamDoPortao = (itens: readonly ItemPortao[]): ItemPortao[] => itens.filter((i) => !i.feito && !i.opcional);

/** Todos os itens `marca` possíveis, por id, com a etapa a que pertencem (o escopo e a Cemig "ligados" para listar todos). */
export function marcasDoCatalogo(): Map<string, { etapa: number; exige_texto: boolean }> {
  const base = vendaVazia();
  const venda: VendaEp = { ...base, escopo: { ...base.escopo, fv_kwp: 1, carport_modulos: 1, padrao_a: 1, trafo: true, nexus: { ativo: true, pct: 1, repasse: null } } };
  const estado = { checklist: { so_falta_cemig: { feito_em: '', por: '' } } } as unknown as EstadoEp;
  const mapa = new Map<string, { etapa: number; exige_texto: boolean }>();
  for (let n = 1; n <= TOTAL_ETAPAS; n++) {
    for (const i of itensDaEtapa(n, { venda, estado, slots: new Set() })) if (i.tipo === 'marca') mapa.set(i.id, { etapa: n, exige_texto: !!i.exige_texto });
  }
  return mapa;
}

// ── Etapa atual ─────────────────────────────────────────────────────────────────────────────────────────────────

export const etapaFeita = (e: EstadoEp, n: number): boolean => !!e.etapas[String(n)];
/** A primeira etapa não concluída (1 a 7), ou null quando as 7 estão concluídas (pós-venda). */
export function etapaAtual(e: EstadoEp): number | null {
  for (let n = 1; n <= TOTAL_ETAPAS; n++) if (!etapaFeita(e, n)) return n;
  return null;
}

// ── Prazos ──────────────────────────────────────────────────────────────────────────────────────────────────────

const diaDe = (iso: string): string => diaDeBrasilia(iso);
const concluidaEm = (e: EstadoEp, n: number): string | null => { const x = e.etapas[String(n)]; return x ? diaDe(x.concluida_em) : null; };

/**
 * Quando a etapa `n` vence (YYYY-MM-DD), ou null quando não há prazo (etapa 3; etapas 4 e 5 sem dia zero ou em contrato de dias corridos; etapa
 * anterior ainda aberta). 1: 2 dias úteis do vendido. 2: 5 desde a 1. 3: sem prazo. 4 (compra e materiais): dia zero + material. 5 (montagem):
 * dia zero + material + montagem. 6 (entrega da obra): 5 desde a 5. 7 (ativação e pós-venda): 10 desde a 6.
 */
export function prazoDaEtapa(n: number, venda: VendaEp, e: EstadoEp): string | null {
  if (n === 1) return somarDiasUteis(diaDe(e.vendido_em), DU_APOS_ANTERIOR[1]);
  if (n === 3) return null;
  if (n === 4 || n === 5) {
    if (!e.dia_zero || !venda.prazos) return null;
    return somarDiasUteis(e.dia_zero, venda.prazos.material_du + (n === 5 ? venda.prazos.montagem_du : 0));
  }
  const base = concluidaEm(e, n - 1);
  return base ? somarDiasUteis(base, DU_APOS_ANTERIOR[n]) : null;
}

export type SituacaoEp = 'em_dia' | 'atrasada' | 'esperando' | 'cancelada' | 'pos_venda';
export interface SituacaoDaObra { tipo: SituacaoEp; vence: string | null; dias_atraso: number }
/** Cancelada vence tudo; depois pós-venda (7 etapas feitas), espera (não atrasa) e atraso (hoje depois do vencimento da etapa atual). */
export function situacaoDaObra(venda: VendaEp, e: EstadoEp, hoje: string): SituacaoDaObra {
  if (e.cancelada) return { tipo: 'cancelada', vence: null, dias_atraso: 0 };
  const n = etapaAtual(e);
  if (n === null) return { tipo: 'pos_venda', vence: null, dias_atraso: 0 };
  const vence = prazoDaEtapa(n, venda, e);
  if (e.espera) return { tipo: 'esperando', vence, dias_atraso: 0 };
  if (vence && hoje > vence) return { tipo: 'atrasada', vence, dias_atraso: Math.max(1, diasUteisDepois(vence, hoje)) };
  return { tipo: 'em_dia', vence, dias_atraso: 0 };
}

// ── Cronograma (Anexo I do contrato) ────────────────────────────────────────────────────────────────────────────

export interface Cronograma {
  /** `true` = as datas são datas (há dia zero); `false` = são posições ("dia útil 15"). */
  com_datas: boolean;
  dia_zero: string | null; material_ate: string; montagem_de: string; montagem_ate: string; termo_ate: string;
}
const DU_TERMO = 5;
/** Contrato antigo em dias corridos (`prazos` nulo) não tem cronograma: devolve null ("prazo conforme contrato"). */
export function cronograma(venda: VendaEp, e: EstadoEp): Cronograma | null {
  if (!venda.prazos) return null;
  const { material_du: m, montagem_du: g } = venda.prazos;
  const dz = e.dia_zero;
  if (!dz) {
    return {
      com_datas: false, dia_zero: null, material_ate: `dia útil ${m}`, montagem_de: `dia útil ${m + 1}`,
      montagem_ate: `dia útil ${m + g}`, termo_ate: `dia útil ${m + g + DU_TERMO}`,
    };
  }
  return {
    com_datas: true, dia_zero: dz, material_ate: somarDiasUteis(dz, m), montagem_de: somarDiasUteis(dz, m + 1),
    montagem_ate: somarDiasUteis(dz, m + g), termo_ate: somarDiasUteis(dz, m + g + DU_TERMO),
  };
}

// ── Parcelas por marco (SÓ calcula: não grava no Caixa) ──────────────────────────────────────────────────────────

export interface ParcelaStatus {
  pct: number; valor_centavos: number; gatilho: Gatilho; situacao: 'futura' | 'a_cobrar' | 'recebida' | 'cancelada';
  /** Só quando existem: a data prevista e o recebimento (o ADM é quem os vê; ver `visaoDaObra`). */
  previsto_em?: string; recebida_em?: string; valor_recebido_centavos?: number;
}
/** `assinatura` e `emissao_nf`: a cobrar a partir do início da etapa 2 (etapa 1 concluída). `entrega_material`: etapa 4 (compra e materiais) concluída. `fim_obra`: etapa 6 (entrega da obra) concluída, sem depender da 7. Parcela com `recebida_em` fica `recebida`. Obra cancelada: toda parcela NÃO recebida fica `cancelada` (nunca manda cobrar). */
export function parcelasStatus(venda: VendaEp, e: EstadoEp): ParcelaStatus[] {
  const aCobrar = (g: Gatilho): boolean =>
    g === 'assinatura' || g === 'emissao_nf' ? etapaFeita(e, 1) : g === 'entrega_material' ? etapaFeita(e, 4) : etapaFeita(e, 6);
  return venda.parcelas.map((p) => ({
    pct: p.pct, valor_centavos: p.valor_centavos, gatilho: p.gatilho,
    situacao: p.recebida_em ? 'recebida' : e.cancelada ? 'cancelada' : aCobrar(p.gatilho) ? 'a_cobrar' : 'futura',
    ...(p.previsto_em ? { previsto_em: p.previsto_em } : {}),
    ...(p.recebida_em ? { recebida_em: p.recebida_em, valor_recebido_centavos: p.valor_recebido_centavos ?? p.valor_centavos } : {}),
  }));
}
export const totalACobrar = (ps: readonly ParcelaStatus[]): number => ps.filter((p) => p.situacao === 'a_cobrar').reduce((a, p) => a + p.valor_centavos, 0);

// ── Garantia ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Soma meses a uma data YYYY-MM-DD, sem passar do fim do mês (31/08 + 6 meses = 28/02). */
export function somarMeses(ymd: string, meses: number): string {
  const [a, m, d] = ymd.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimo));
  return alvo.toISOString().slice(0, 10);
}
export interface Garantia { inicio: string | null; vence_em: string | null; meses: number }
/** 24 meses depois do termo de entrega. Etapa 6 (entrega da obra) concluída sem data do termo (marca "só falta a Cemig ligar"): vale o dia da conclusão. */
export function garantia(e: EstadoEp): Garantia {
  const inicio = e.termo_entrega_em ?? concluidaEm(e, 6);
  return { inicio, vence_em: inicio ? somarMeses(inicio, GARANTIA_MESES) : null, meses: GARANTIA_MESES };
}
