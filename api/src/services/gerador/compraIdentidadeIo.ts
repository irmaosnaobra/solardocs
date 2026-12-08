// ─────────────────────────────────────────────────────────────────────────────
// A CURA DA IDENTIDADE DA OBRA JÁ GRAVADA, O LADO COM BANCO (07/12/2026). A obra lida antes desta regra ficou com o equipamento do CONTRATO ("Módulo Era 620W") mesmo
// com o orçamento do que foi comprado anexado. Roda UMA vez por documento, no GET da tela (`GET .../fase2`): lê as linhas que a leitura guardou (`<path>.ia.json`), reaplica a
// identidade (`reaplicarIdentidade`, pura) e marca o documento (`identidade_v2`), tudo pela MESMA gravação das outras escritas do servidor (`mudarObraPrivada`: trava `obra:<card>`,
// obra normalizada e assinada). Nunca lança: falha vira log (só o código) e a tela abre como antes.
//   - sem `.ia.json` (ou sem poder ler agora): o documento NÃO é marcado (pode ter sido falha passageira) e não se tenta de novo nesta instância (`jaTentadas`);
//   - com `.ia.json` sem linhas, ou anexo sem leitura (itens 0): é marcado, não há o que reaplicar;
//   - obra finalizada, cancelada ou fechada: não mexe (o termo e o Book já saíram com o que estava).
// ─────────────────────────────────────────────────────────────────────────────
import { logger } from '../../utils/logger';
import { lerLeituraDoArquivo } from './financeiroArquivos';
import { linhasDaLeitura, ordemDaCura, reaplicarIdentidade, type LinhaDeDocumento } from './compraIdentidade';
import { lerObraPrivada, mudarObraPrivada } from './jornadaObraBanco';
import { obraAbertaParaIa } from './leituraGravacao';
import { ehRecusa } from './jornadaSolarBanco';

const LOG = 'compra-identidade';
const jaTentadas = new Set<string>();
export const reiniciarTentativasDeIdentidade = (): void => jaTentadas.clear();

export async function curarIdentidadeDaCompra(card: number, por: string): Promise<boolean> {
  try {
    const p = await lerObraPrivada(card);
    const pendentes = ordemDaCura(p?.compra.documentos.filter((d) => !d.identidade_v2 && !jaTentadas.has(`${card}:${d.id}`)) ?? []);
    if (!p || !pendentes.length) return false;
    const linhas = new Map<string, LinhaDeDocumento[]>();
    for (const d of pendentes) {
      jaTentadas.add(`${card}:${d.id}`);
      if (d.itens === 0 || !d.path) { linhas.set(d.id, []); continue; }
      const leitura = await lerLeitura(d.path);
      if (leitura) linhas.set(d.id, linhasDaLeitura(leitura));
      else logger.warn(LOG, 'sem a leitura gravada do documento; segue sem reaplicar', { card });
    }
    if (!linhas.size || !(await obraAbertaParaIa(card))) return false;
    let mudou = false;
    const r = await mudarObraPrivada(card, por, null, null, (cur) => {
      let compra = cur.compra;
      const marcar = new Set<string>();
      for (const d of ordemDaCura(compra.documentos)) {
        const ls = linhas.get(d.id);
        if (!ls || d.identidade_v2) continue;
        compra = reaplicarIdentidade(compra, d, ls);
        marcar.add(d.id);
      }
      if (!marcar.size) return { recusa: 'nada', http: 200 };
      mudou = true;
      return { ...cur, compra: { ...compra, documentos: compra.documentos.map((d) => (marcar.has(d.id) ? { ...d, identidade_v2: true as const } : d)) } };
    });
    return mudou && !ehRecusa(r);
  } catch (err) {
    logger.error(LOG, 'a cura da identidade lançou erro', { tipo: String((err as { name?: unknown })?.name || 'erro') });
    return false;
  }
}

async function lerLeitura(path: string): Promise<Record<string, unknown> | null> {
  try { return await lerLeituraDoArquivo(path); } catch { return null; }
}
