// ─────────────────────────────────────────────────────────────────────────────
// A FICHA CURTA "LIGUE AGORA" DA DUDA AO CONSULTOR (17/12/2026, etapa 1 da confirmação da ligação). PURO: sem banco e sem envio.
//
// Um formato só para dois momentos:
//   · 'confirmou': o cliente respondeu SIM à pergunta "pode confirmar a ligação?" (vivo.ts, acaoConfirmarLigacao);
//   · 'pediu': o cliente pediu a ligação AGORA (vivo.ts, acaoLigarAgora; troca o texto antigo "LIGAR AGORA: ligue para este cliente...").
// No máximo 8 linhas, sem linha em branco; linha sem dado some. Todo texto que veio do cliente, do card ou do modelo passa por linhaSegura
// (uma linha só, sem link, telefone nem formatação dele): o emoji, o negrito e o wa.me são montados aqui, DEPOIS da limpeza, então um nome
// com quebra de linha nunca forja uma linha (por exemplo um "Toque para chamar" falso). Sem rodapé da Duda, sem endereço, sem "Marcou ...".
// ─────────────────────────────────────────────────────────────────────────────

import { linhaSegura } from '../../utils/linhaSegura';
import { linhaDorQuerTravou, linkWaDoCliente } from '../io/solarQuiz';
import { semBloco, type CardDaFicha } from './ficha';
import { horaHHMM } from './confirmaLigacao';

export type TipoDaLigacao = 'confirmou' | 'pediu';

export interface LigacaoCurta {
  tipo: TipoDaLigacao;
  /** O card da agenda (observação do quiz, cidade, horário). null = ficha só com o que o cliente disse. */
  card: CardDaFicha | null;
  nome?: string | null;
  /** O que o lead já disse (cidade, conta, consumo_kwh; também as chaves `Cidade`, `Conta de luz`, `Consumo`). Só preenche o que o card não tem. */
  dados?: Readonly<Record<string, string>>;
  /** Consumo em kWh, quando se sabe (vira "~900 kWh por mês"). */
  kwh?: number | null;
  /** O telefone do cliente: vira o link wa.me (sempre com o 55). */
  tel: string | null | undefined;
  /** O horário confirmado (ISO). Só no tipo 'confirmou'; sem ele, o do card. */
  quando?: string | null;
  /** Aviso solto antes do cabeçalho (consultor sem telefone, número de teste). */
  prefixo?: string;
}

export const CABECALHO_CONFIRMOU = '☀️📞 *SOLAR · LIGUE AGORA · CLIENTE CONFIRMOU*';
export const CABECALHO_PEDIU = '☀️📞 *SOLAR · LIGUE AGORA · ELE PEDIU A LIGAÇÃO*';

const NAO_RESPONDEU = 'Não respondeu';

export function textoDaLigacaoCurta(p: LigacaoCurta): string {
  const limpo = (v: unknown, max = 80): string => linhaSegura(v, max);
  const d = p.dados ?? {};
  const doLead = (...chaves: string[]): string => { for (const k of chaves) { const v = limpo(d[k]); if (v) return v; } return ''; };
  const obs = p.card ? semBloco(p.card.observacao).split('\n').map(l => l.trim()) : [];
  const val = (rot: string): string => limpo(obs.find(l => l.startsWith(rot))?.slice(rot.length), 120);

  const nomeBruto = limpo(p.card?.cliente_nome || p.nome, 60);
  const nome = nomeBruto ? nomeBruto.charAt(0).toUpperCase() + nomeBruto.slice(1) : 'Cliente';
  const cidade = limpo(p.card?.cidade, 60) || limpo(val('Cidade:').split(' · ')[0], 60) || doLead('Cidade', 'cidade');

  // "R$ 801 a R$ 1.000 (~900 kWh/mês)": o aviso leva só a faixa. Sem faixa, vale o consumo ("~900 kWh por mês").
  const faixa = val('Conta de luz:').replace(/\s*\(~?[\d.,]+\s*kWh\/mês\)\s*$/, '') || doLead('Conta de luz', 'conta');
  const kwhDoLead = limpo(d['consumo_kwh']);
  const kwhTxt = p.kwh && p.kwh > 0 ? `~${p.kwh.toLocaleString('pt-BR')} kWh por mês`
    : kwhDoLead ? `~${Number.isFinite(Number(kwhDoLead)) ? Number(kwhDoLead).toLocaleString('pt-BR') : kwhDoLead} kWh por mês` : '';
  const consumo = val('Consumo:') || doLead('Consumo') || kwhTxt;
  const conta = faixa || consumo;

  const imovel = val('Imóvel:');
  const prazo = val('Quando quer:');

  const t = Date.parse(String(p.quando ?? p.card?.quando ?? ''));
  const hora = Number.isFinite(t) ? horaHHMM(new Date(t).toISOString()) : '';
  const linhaDoPedido = p.tipo === 'confirmou' ? (hora ? `✅ Confirmou a ligação das ${hora}` : '✅ Confirmou a ligação') : '⏰ Pediu para ligar agora';
  const link = linkWaDoCliente(p.tel);

  return [
    ...(p.prefixo ? [p.prefixo] : []),
    p.tipo === 'confirmou' ? CABECALHO_CONFIRMOU : CABECALHO_PEDIU,
    `👤 *${nome}*${cidade ? ` · ${cidade}` : ''}`,
    linhaDoPedido,
    conta ? `⚡ Conta de luz: ${conta}` : '',
    imovel || prazo ? `🏠 Imóvel: ${imovel || NAO_RESPONDEU} · Prazo: ${prazo || NAO_RESPONDEU}` : '',
    linhaDorQuerTravou(val('Dor:'), val('Desejo:'), val('Travou:')),
    link ? `📲 Toque para chamar: ${link}` : '',
    '_CRM: solardoc.app/gerador_',
  ].filter(Boolean).join('\n');
}
