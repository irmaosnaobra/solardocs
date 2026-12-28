import api from '@/services/api';

/**
 * Interesse nos produtos trancados, contado em feature_events (feature "loja"): o clique no cadeado, a página de venda
 * vista e o clique no botão de compra. Só evento interno: nada vai para o Meta nem para a UTMify.
 */

/** De onde veio o clique no cadeado: menu lateral, atalhos da /inicio, tela trancada ou cartão da loja. */
export type OrigemCadeado = 'menu' | 'inicio' | 'tela' | 'card';

/** Dispara sem esperar: o clique nunca depende da resposta, e erro some calado. Não abate crédito de documento. */
function registrar(event_type: string, event_data: Record<string, unknown>): void {
  try {
    api.post('/feature-events', { feature: 'loja', event_type, event_data }).catch(() => {});
  } catch { /* contar clique nunca quebra a tela */ }
}

export function logCadeado(slug: string, origem: OrigemCadeado): void {
  registrar('cadeado_clique', { slug, origem });
}

export function logProdutoVisto(slug: string): void {
  registrar('produto_visto', { slug });
}

/** O que o botão abre no checkout: compra única, adicional mensal ou o pacote. O meio (cartão ou Pix) se escolhe lá. */
export type ItemCompra = 'produto' | 'mensal' | 'pacote';

/** Onde está o botão: página de venda, cartão (loja ou "Veja também"), oferta do Off-grid ou o pacote no topo da loja. */
export type OrigemCompra = 'pagina' | 'cartao' | 'oferta' | 'loja';

export function logComprar(slug: string, item: ItemCompra, origem: OrigemCompra): void {
  registrar('comprar_clique', { slug, item, origem });
}
