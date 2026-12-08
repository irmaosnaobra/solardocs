import { Router, Request, Response } from 'express';
import { exigeConsultor } from './geradorDossie';
import { semCache } from './geradorClientesDocs';
import { aiLimiter } from '../middleware/rateLimiter';
import { corpoDe, falhouJornada, guardaDaObra, logErroJornada, MSG_PEDIDO, type GuardaObra } from './geradorJornadaGuarda';
import { ondeEsta } from './geradorJornadaDinheiro';
import { corpoFase2, equipPropostaDe, fraseNotaRepetida, lerFase2, podeSecao, prepararEscrita, type Fase2 } from './geradorJornadaObra';
import { sincronizarPortoes } from '../services/gerador/obraSincronia';
import { tratarComprovanteDaCompra, type DesfechoComprovante } from './geradorJornadaCompraComprovante';
import { comTrava } from '../services/gerador/cadastroVendaBanco';
import { lerEGravarArquivoDaCompra } from '../services/gerador/compraLeituraIo';

// ─────────────────────────────────────────────────────────────────────────────
// A COMPRA LIDA SOZINHA (19/11/2026). Montada dentro de /gerador por `mountJornadaCompra`.
//
//   POST /jornada-solar/obra/:card/compra/arquivo     { base64, media_type, nome? }   UM arquivo (foto, PDF, imagem ou XML); vários = vários pedidos
//
// Sem botão "Ler" e sem diálogo "Usar os itens": o servidor lê no envio e grava direto em `compra.itens` (só campo vazio; nota e pedido marcam
// comprado; orçamento só preenche fornecedor e valor orçado). A resposta é a mesma do GET `.../fase2` mais `leitura_compra` (o que aconteceu com ESTE arquivo).
// Valor de dinheiro só sai para quem vê o livro da obra (a mesma máscara do GET). Nada de nome, texto ou valor em log.
// ─────────────────────────────────────────────────────────────────────────────

const MSG_FECHADA = 'A conta desta obra está fechada. Só o Thiago reabre.';

export type SaidaDaCompra = {
  http: number; json: Record<string, unknown>;
  /** O que `lerEGravarArquivoDaCompra` decidiu (`lido`, `repetido`, `nao_e_documento`, `cota`, `falhou`, `sem_itens` ou `erro`): o Anexador decide com ele se o arquivo sai da espera. */
  resultado: string;
  /** O arquivo ficou guardado como documento da compra (a leitura não deu itens). */
  anexado: boolean;
};

/** As recusas que valem ANTES de qualquer escrita na Compra: obra cancelada ou com a conta fechada, ou quem não pode mexer nesta parte agora. null = pode. */
export function recusaDaCompra(g: GuardaObra, f: Fase2): { http: number; json: Record<string, unknown> } | null {
  if (f.din.cancelada) return { http: 409, json: { ok: false, error: 'Venda cancelada.' } };
  if (f.din.fechada) return { http: 409, json: { ok: false, error: MSG_FECHADA } };
  if (!podeSecao(g, f, 'compra')) return { http: 403, json: { ok: false, error: 'Você não pode mexer nesta parte agora.' } };
  return null;
}

/**
 * O fluxo da Compra para UM arquivo (foto, PDF ou XML): lê, classifica em orçamento, pedido ou nota, grava `compra.itens` e `compra.documentos` e devolve o corpo da fase 2.
 * É o corpo da rota `POST .../compra/arquivo`, tirado dali para o Anexador (05/12/2026) mandar o arquivo que espera em `a_conferir` pelo MESMO caminho (as mesmas travas,
 * a mesma cota, o mesmo dedupe por sha256 e a mesma máscara de valor). O comportamento da rota não mudou. `f` já passou por `recusaDaCompra`.
 */
export async function processarArquivoDaCompra(g: GuardaObra, f: Fase2, e: { base64: string; media_type: string; nome?: string }): Promise<SaidaDaCompra> {
  await prepararEscrita(g, f);
  const s = await lerEGravarArquivoDaCompra({ id: g.id, nome: g.nome }, { base64: e.base64, media_type: e.media_type, nome: e.nome }, undefined, equipPropostaDe(f) ?? undefined);
  if (s.resultado === 'erro') {
    if (s.error === 'nota_repetida' && s.dono) {
      const onde = await ondeEsta(g, s.dono);
      return { http: s.http, json: { ok: false, error: 'nota_repetida', onde, mensagem: fraseNotaRepetida(onde) }, resultado: 'erro', anexado: false };
    }
    return { http: s.http, json: { ok: false, error: s.error, mensagem: s.mensagem }, resultado: 'erro', anexado: false };
  }
  // O que o arquivo mudou pode abrir a Logística: o portão é conferido na mesma hora (idempotente).
  if (s.resultado === 'lido' || ('anexado' in s && s.anexado)) {
    await comTrava(`fin_conta:${g.id}`, g.nome, async () => { const f2 = await lerFase2(g); await sincronizarPortoes(g, f2, f2.privada, f.privada); });
  }
  // Nada falha calado (08/12/2026): leitura pouco legível e linhas que não couberam viram aviso na resposta (a tela mostra) e ficam no documento.
  const avisos = s.resultado === 'lido' ? [
    ...(s.confianca === 'baixa' ? ['Leitura duvidosa: confira os itens.'] : []),
    ...(s.resumo.descartados > 0 ? [`${s.resumo.descartados} ${s.resumo.descartados === 1 ? 'linha não coube' : 'linhas não couberam'}; confira no documento.`] : []),
  ] : [];
  const leitura = s.resultado === 'lido'
    ? {
      resultado: 'lido' as const, leitura: s.leitura, tipo: s.resumo.tipo, fornecedor: s.fornecedor, numero: s.numero, data: s.data,
      novos: s.resumo.novos, atualizados: s.resumo.atualizados, marcados_comprados: s.resumo.marcados_comprados, compra_id: s.resumo.compra_id, documento_id: s.resumo.documento_id,
      confianca: s.confianca ?? null, descartados: s.resumo.descartados, avisos,
    }
    : s.resultado === 'comprovante'
      ? { resultado: 'comprovante' as const, ...(await tratarComprovanteDaCompra(g, s.arquivo, s.sugestao).catch((err): DesfechoComprovante => { logErroJornada('comprovante da compra', err); return { desfecho: 'escolher', lancamento_id: null, compra_id: null, mensagem: 'Não consegui tratar o comprovante agora. Anexe de novo; se preferir, lance direto no Caixa da obra.' }; })) }
      : { resultado: s.resultado, mensagem: s.mensagem };
  return { http: 200, json: await corpoFase2(g, { leitura_compra: leitura }), resultado: s.resultado, anexado: 'anexado' in s && s.anexado === true };
}

export function mountJornadaCompra(router: Router): void {
  const base = [exigeConsultor, semCache];

  router.post('/jornada-solar/obra/:card/compra/arquivo', ...base, aiLimiter, async (req: Request, res: Response) => {
    const g = await guardaDaObra(req, res);
    if (!g) return;
    const b = corpoDe(req);
    if (!b || typeof b.base64 !== 'string' || !b.base64 || typeof b.media_type !== 'string' || (b.nome !== undefined && typeof b.nome !== 'string')) {
      res.status(400).json({ ok: false, error: MSG_PEDIDO }); return;
    }
    try {
      const f = await lerFase2(g);
      const recusa = recusaDaCompra(g, f);
      if (recusa) { res.status(recusa.http).json(recusa.json); return; }
      const s = await processarArquivoDaCompra(g, f, { base64: b.base64, media_type: b.media_type, nome: b.nome as string | undefined });
      res.status(s.http).json(s.json);
    } catch (err) { if (!res.headersSent) falhouJornada(res, 'compra-arquivo', err); }
  });
}
