// ─────────────────────────────────────────────────────────────────────────────
// A VISÃO de uma obra do eletroposto para a tela (função pura): etapas com portão, situação, cronograma, parcelas e garantia.
// ─────────────────────────────────────────────────────────────────────────────
import {
  ETAPA_SO_ADM, ITENS_SO_ADM, cronograma, etapaAtual, faltamDoPortao, garantia, itensDaEtapa, parcelasStatus, prazoDaEtapa, situacaoDaObra, totalACobrar,
  type ItemPortao,
} from './jornadaEletroposto';
import { semRecebimento, totaisDaVenda } from './jornadaEletropostoRecebimento';
import { ETAPAS_EP, nomeDaEtapa, type AcaoHistoricoEp, type EstadoEp, type VendaEp } from './jornadaEletropostoTipos';

/** As ações do histórico que revelam recebimento: só o ADM as vê. */
export const ACOES_DE_RECEBIMENTO: readonly AcaoHistoricoEp[] = ['recebeu', 'desfez_recebimento'];

/**
 * O histórico que cada pessoa vê. Quem não é ADM não vê: as ações de recebimento; e as marcas e desmarcas dos itens só do ADM (`conta_zerada` diz que a conta zerou e quando).
 * Linha `marca` ANTIGA da etapa só do ADM, sem o id do item, também sai (não dá para saber qual item era). Fica a linha `concluir` da etapa 7: concluí-la muda o estado
 * da obra para concluída, o que quem não é ADM já enxerga.
 */
export function historicoVisivel(h: EstadoEp['historico'], adm: boolean): EstadoEp['historico'] {
  if (adm) return h;
  return h.filter((x) => !ACOES_DE_RECEBIMENTO.includes(x.acao)
    && !(x.acao === 'marca' && (x.item ? ITENS_SO_ADM.includes(x.item) : x.etapa === ETAPA_SO_ADM)));
}

export interface EntradaVisao { estado: EstadoEp; venda: VendaEp; slots: ReadonlySet<string>; hoje: string; adm: boolean }

export interface EtapaVisao {
  n: number; nome: string; curto: string; quem_costuma: string;
  concluida: boolean; concluida_em: string | null; concluida_por: string | null;
  vence: string | null; atual: boolean;
  /** `true` na etapa que só o ADM conclui (ela depende do recebimento). */ so_adm: boolean;
  itens: ItemPortao[]; /** ids dos itens que faltam (só da etapa atual e das futuras; etapa concluída não falta nada). */ faltam: string[]; completo: boolean;
}

export function etapasDaVisao(estado: EstadoEp, venda: VendaEp, slots: ReadonlySet<string>, adm: boolean): EtapaVisao[] {
  const atual = etapaAtual(estado);
  return ETAPAS_EP.map((d) => {
    const feita = estado.etapas[String(d.n)];
    // Quem não é ADM não vê o item que depende do recebimento (nem se está marcado): ele sai de `itens` e de `faltam`.
    const itens = itensDaEtapa(d.n, { venda, estado, slots }).filter((i) => adm || !ITENS_SO_ADM.includes(i.id));
    const faltam = feita ? [] : faltamDoPortao(itens).map((i) => i.id);
    return {
      n: d.n, nome: d.nome, curto: d.curto, quem_costuma: d.quem_costuma, so_adm: d.n === ETAPA_SO_ADM,
      concluida: !!feita, concluida_em: feita?.concluida_em ?? null, concluida_por: feita?.por ?? null,
      vence: feita || d.n !== atual ? null : prazoDaEtapa(d.n, venda, estado), atual: d.n === atual,
      itens, faltam, completo: !!feita || faltam.length === 0,
    };
  });
}

/**
 * Tudo o que a tela da obra precisa. `dinheiro` (total, a cobrar, recebido e a receber) só para o ADM. Os valores da `venda` e das `parcelas` vão para qualquer pessoa logada, POR
 * DECISÃO: quem preenche e conclui a etapa 1 (qualquer um da equipe) precisa ver os valores. O RECEBIMENTO é só do ADM: quem não é ADM não recebe data nem valor recebido,
 * nem `situacao` das parcelas, nem as ações de recebimento do histórico, nem o item "conta zerada" (e não conclui a etapa dele).
 */
export function visaoDaObra(p: EntradaVisao): Record<string, unknown> {
  const { estado, venda, slots, hoje, adm } = p;
  const n = etapaAtual(estado);
  const parcelas = parcelasStatus(venda, estado);
  const parcelasVistas = adm ? parcelas : parcelas.map(({ recebida_em: _r, valor_recebido_centavos: _v, situacao: _s, ...resto }) => resto);
  const cron = cronograma(venda, estado);
  return {
    chave: estado.chave, card_id: estado.card_id, ficha_id: estado.ficha_id, origem: estado.origem,
    vendido_em: estado.vendido_em, vendido_por: estado.vendido_por,
    numero_contrato: estado.numero_contrato, dia_zero: estado.dia_zero, termo_entrega_em: estado.termo_entrega_em,
    espera: estado.espera, cancelada: estado.cancelada,
    etapa_atual: n === null ? null : { n, nome: nomeDaEtapa(n) },
    situacao: situacaoDaObra(venda, estado, hoje),
    etapas: etapasDaVisao(estado, venda, slots, adm),
    checklist: adm ? estado.checklist : Object.fromEntries(Object.entries(estado.checklist).filter(([id]) => !ITENS_SO_ADM.includes(id))),
    cronograma: cron,
    /** Contrato antigo em dias corridos (`venda.prazos` nulo): a tela mostra "prazo conforme contrato". */
    prazo_conforme_contrato: venda.prazos === null,
    parcelas: parcelasVistas,
    garantia: garantia(estado),
    historico: historicoVisivel(estado.historico, adm),
    venda: adm ? venda : semRecebimento(venda),
    pode: { concluir: !estado.cancelada && n !== null && (adm || n !== ETAPA_SO_ADM), esperar: !estado.cancelada && n !== null, cancelar: adm && !estado.cancelada, descancelar: adm && !!estado.cancelada, receber: adm && !estado.cancelada },
    ...(adm ? { dinheiro: { ...totaisDaVenda(venda, !!estado.cancelada), a_cobrar_centavos: totalACobrar(parcelas) } } : {}),
  };
}
