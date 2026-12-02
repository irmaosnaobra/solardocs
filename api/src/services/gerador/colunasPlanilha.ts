// ─────────────────────────────────────────────────────────────────────────────
// COLUNAS DA PLANILHA "CONTRATOS FECHADOS" (aba Clientes Geral, A..BJ, 62 colunas), 02/12/2026.
//
// O catálogo do /gerador (`montarCatalogo` em gestaoClientes.ts) acha cada coluna pelo NOME do cabeçalho: o `indice` só existe
// depois que se lê o cabeçalho vivo. Para o robô local que escreve na planilha, a letra precisa existir sem ler a planilha: este
// arquivo guarda o cabeçalho (só os 62 títulos, sem nenhum dado de cliente) e deriva chave -> letra pelo MESMO catálogo.
// Se a planilha ganhar ou perder coluna, este cabeçalho é o único lugar a ajustar (e o teste de letras avisa).
// ─────────────────────────────────────────────────────────────────────────────
import { montarCatalogo } from './gestaoClientes';

export const CABECALHO_PLANILHA: readonly string[] = [
  'CÓDIGO', 'NOME CLIENTE', 'NOME HOMOLOGAÇÃO', 'CONSULTOR', 'ORIGEM DO LEAD', 'VALOR DA VENDA', 'FORMA DE PAGTO', 'RECEBIDO REAL',
  'RECEBIMENTO', 'SISTEMA LIBERADO PELA CONCESSIONARIA', 'DEPOIMENTO INSTAGRAM', 'CONTATO', 'ENDEREÇO', 'CIDADE', 'UF',
  'ENTREGA DO MATERIAL', 'PREVISÃO DE MONTAGEM', 'DATA INICIO INSTALAÇÃO', 'DATA FINAL INSTALAÇÃO', 'QTD PLACA', 'MODELO PLACA',
  'POT PLACA', 'STATUS', 'QTD INV', 'MODELO E VOLTAGEM DO INVERSOR', 'MODELO INVERSOR', 'STATUS', 'TIPO ESTRUTURA', 'STATUS',
  'OUTRO EQUIP', 'CONTRATO COOPERATIVA', 'TEMPO DE CONTRATO COOP', 'OBS:', 'CADASTRO TRELLO', 'PAGTO ART', 'VALOR ART',
  'DATA EMISSÃO ULTIMO PARECER DE ACESSO', 'DATA PEDIDO DE VISTORIA', 'LIBERAÇÃO VISTORIA', 'ENGENHEIRO', 'EXCEDENTES',
  'CONCESSIONARIA', 'VALOR PAGO DO PROJETO', 'VALOR KIT', 'TAXAS/DESCONTOS', 'FATOR X', 'FORNECEDOR', 'AC - CC', 'EQUIPE',
  'PREVISÃO DE MONTAGEM', 'INCIO INSTALAÇÃO', 'FIM INSTALAÇÃO', 'KM INICIAL', 'KM FINAL', 'KM TOTAL',
  'M.O / PEÇAS/ ALIM / HOSP/PED', 'NF', 'COMISSÃO VENDA', 'PRÉ VENDA', 'TOTAL CUSTO', 'TOTAL LUCRO', '% DE LUCRO',
];

/** Índice (0 = A) -> letra da coluna: 0 = A, 25 = Z, 26 = AA, 39 = AN, 61 = BJ. */
export function letraDaColuna(indice: number): string {
  let n = Math.floor(indice) + 1;
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

let porChave: ReadonlyMap<string, string> | null = null;
/** chave do catálogo do /gerador -> letra da planilha (`cliente` -> B, `sistema_liberado` -> J, `cadastro_trello` -> AH). `codigo` é a A. */
export function letrasPorChave(): ReadonlyMap<string, string> {
  if (!porChave) porChave = new Map(montarCatalogo([...CABECALHO_PLANILHA]).map((c) => [c.chave, letraDaColuna(c.indice)] as const));
  return porChave;
}
/** A letra da coluna de uma chave do catálogo, ou null se a chave não está na planilha. */
export const letraDaChave = (chave: string): string | null => letrasPorChave().get(chave) ?? null;
