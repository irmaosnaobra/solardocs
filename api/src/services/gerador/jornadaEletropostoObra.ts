// ─────────────────────────────────────────────────────────────────────────────
// A VISÃO de uma obra do eletroposto para a tela (função pura): etapas com portão, situação, cronograma, parcelas e garantia.
// ─────────────────────────────────────────────────────────────────────────────
import {
  cronograma, etapaAtual, faltamDoPortao, garantia, itensDaEtapa, parcelasStatus, prazoDaEtapa, situacaoDaObra, totalACobrar,
  type ItemPortao,
} from './jornadaEletroposto';
import { semRecebimento, totaisDaVenda } from './jornadaEletropostoRecebimento';
import { ETAPAS_EP, nomeDaEtapa, type EstadoEp, type VendaEp } from './jornadaEletropostoTipos';

export interface EntradaVisao { estado: EstadoEp; venda: VendaEp; slots: ReadonlySet<string>; hoje: string; adm: boolean }

export interface EtapaVisao {
  n: number; nome: string; curto: string; quem_costuma: string;
  concluida: boolean; concluida_em: string | null; concluida_por: string | null;
  vence: string | null; atual: boolean;
  itens: ItemPortao[]; /** ids dos itens que faltam (só da etapa atual e das futuras; etapa concluída não falta nada). */ faltam: string[]; completo: boolean;
}

export function etapasDaVisao(estado: EstadoEp, venda: VendaEp, slots: ReadonlySet<string>): EtapaVisao[] {
  const atual = etapaAtual(estado);
  return ETAPAS_EP.map((d) => {
    const feita = estado.etapas[String(d.n)];
    const itens = itensDaEtapa(d.n, { venda, estado, slots });
    const faltam = feita ? [] : faltamDoPortao(itens).map((i) => i.id);
    return {
      n: d.n, nome: d.nome, curto: d.curto, quem_costuma: d.quem_costuma,
      concluida: !!feita, concluida_em: feita?.concluida_em ?? null, concluida_por: feita?.por ?? null,
      vence: feita || d.n !== atual ? null : prazoDaEtapa(d.n, venda, estado), atual: d.n === atual,
      itens, faltam, completo: !!feita || faltam.length === 0,
    };
  });
}

/**
 * Tudo o que a tela da obra precisa. `dinheiro` (total, a cobrar, recebido e a receber) só para o ADM. Os valores da `venda` e das `parcelas` vão para qualquer pessoa logada, POR
 * DECISÃO: quem preenche e conclui a etapa 1 (qualquer um da equipe) precisa ver os valores. O RECEBIMENTO (quando e quanto) é só do ADM: os outros veem só a situação "recebida".
 */
export function visaoDaObra(p: EntradaVisao): Record<string, unknown> {
  const { estado, venda, slots, hoje, adm } = p;
  const n = etapaAtual(estado);
  const parcelas = parcelasStatus(venda, estado);
  const parcelasVistas = adm ? parcelas : parcelas.map(({ recebida_em: _r, valor_recebido_centavos: _v, ...resto }) => resto);
  const cron = cronograma(venda, estado);
  return {
    chave: estado.chave, card_id: estado.card_id, ficha_id: estado.ficha_id, origem: estado.origem,
    vendido_em: estado.vendido_em, vendido_por: estado.vendido_por,
    numero_contrato: estado.numero_contrato, dia_zero: estado.dia_zero, termo_entrega_em: estado.termo_entrega_em,
    espera: estado.espera, cancelada: estado.cancelada,
    etapa_atual: n === null ? null : { n, nome: nomeDaEtapa(n) },
    situacao: situacaoDaObra(venda, estado, hoje),
    etapas: etapasDaVisao(estado, venda, slots),
    checklist: estado.checklist,
    cronograma: cron,
    /** Contrato antigo em dias corridos (`venda.prazos` nulo): a tela mostra "prazo conforme contrato". */
    prazo_conforme_contrato: venda.prazos === null,
    parcelas: parcelasVistas,
    garantia: garantia(estado),
    historico: estado.historico,
    venda: adm ? venda : semRecebimento(venda),
    pode: { concluir: !estado.cancelada && n !== null, esperar: !estado.cancelada && n !== null, cancelar: adm && !estado.cancelada, descancelar: adm && !!estado.cancelada, receber: adm && !estado.cancelada },
    ...(adm ? { dinheiro: { ...totaisDaVenda(venda), a_cobrar_centavos: totalACobrar(parcelas) } } : {}),
  };
}
