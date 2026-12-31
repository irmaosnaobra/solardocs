// ───────────────────────────────────────────────────────────────────────────
// FORMATO DAS 3 RESPOSTAS DE /admin/fichas/* (08/12/2026). Cópia para o painel em
// dashboard/src/app/(dashboard)/admin/hubs/_panels/hubFichas.types.ts: mudou aqui, mude lá.
// ───────────────────────────────────────────────────────────────────────────
export type PeriodoFichas = 'hoje' | 'ontem' | '7dias' | '30dias' | 'maximo';
export type EtapaFichas = 'Produto Front' | 'OB 1' | 'OB 2' | 'OB 3' | 'OB 4' | 'US 1' | 'US Revisões' | 'DS' | 'OF';
/** aprovado = pago e não devolvido; aguardando = Multibanco com referência emitida; cancelado = cancelado, expirado ou atrasado;
 *  reembolsado = reembolso ou chargeback; reembolso_pedido = o cliente pediu reembolso (PROTEST) e ainda não foi devolvido. */
export type StatusItemFichas = 'aprovado' | 'aguardando' | 'cancelado' | 'reembolsado' | 'reembolso_pedido';

export interface CabecalhoFichas {
  periodo: PeriodoFichas;
  /** AAAA-MM-DD (America/Sao_Paulo), inclusive. Nunca antes de 2026-12-07. */
  desde: string;
  ate: string;
  atualizadoEm: string;
  /** true se a leitura bateu no teto de linhas e os números podem estar incompletos. */
  truncado: boolean;
}

export interface ResumoFichas extends CabecalhoFichas {
  /** Visitas à página de venda (visitantes únicos por carregamento da página, só a página `front`). */
  visitas: number;
  /** Visitas que clicaram em algum botão de checkout. */
  cliquesCheckout: number;
  /** Abriram o checkout do Produto Front e não pagaram (PURCHASE_OUT_OF_SHOPPING_CART). */
  abandonosCheckout: number;
  /** Vendas do Produto Front aprovadas e não devolvidas (uma por transação). */
  pedidos: number;
  /** Todos os itens aprovados e não devolvidos (front, bumps, upsells, downsell). */
  itensAprovados: number;
  /** Itens do funil com referência de Multibanco emitida e ainda não paga. */
  aguardandoPagamento: number;
  canceladosExpirados: number;
  /** Itens aprovados que foram reembolsados ou viraram chargeback. */
  reembolsos: number;
  /** Itens com pedido de reembolso (PROTEST) ainda não devolvido; ficam fora do faturamento. */
  pedidosReembolso: number;
  /** Só itens aprovados e não devolvidos. eur = o que o cliente pagou (com IVA); eurSemIva = sem IVA; brl = líquido do produtor, já convertido pela Hotmart. */
  faturamento: { eur: number; eurSemIva: number; brl: number };
  /** faturamento.eur dividido por `pedidos` (inclui bumps e upsells do pedido). */
  ticketMedioEur: number;
  /** pedidos / visitas, de 0 a 1. */
  conversao: number;
  /** Na ordem do funil: Produto Front, OB 1, OB 2, OB 3, OB 4, US 1, US Revisões, DS, OF. Sempre as 9 linhas. */
  porEtapa: { rotulo: EtapaFichas; aprovadas: number; eur: number; brl: number }[];
  /** Um item por dia do período (dia de São Paulo), com zeros. */
  porDia: { dia: string; visitas: number; cliquesCheckout: number; pedidos: number; eur: number }[];
  /** Pedidos do Produto Front por forma de pagamento (Cartão, MB WAY, Multibanco...). */
  porPagamento: { pagamento: string; aprovadas: number; aguardando: number }[];
}

export interface FunilFichas extends CabecalhoFichas {
  /** visita, rolou_50, rolou_90, viu_planos, clique_checkout (visitantes únicos), abandono_checkout e compra_front (Hotmart). */
  passos: { chave: string; rotulo: string; n: number }[];
  /** Por origem (sck do link do anúncio). '(sem origem)' agrupa o que veio sem sck. */
  porCriativo: { sck: string; visitas: number; cliquesCheckout: number; pedidos: number; eur: number }[];
  porDispositivo: { dispositivo: string; visitas: number; cliquesCheckout: number }[];
  /** Cliques no checkout por plano (basico, premium, premium_1190). */
  porPlano: { plano: string; cliques: number }[];
  /** Funil pós-compra: viram a página (site) e compraram (Hotmart, itens aprovados e não devolvidos da etapa). */
  posCompra: { chave: string; rotulo: string; etapa: EtapaFichas; viram: number; compraram: number; conversao: number }[];
  /** O pop-up de saída e o aviso de cookies (visitantes únicos). */
  popup: { abriram: number; simReserva: number; nao: number };
  cookies: { aceitaram: number; recusaram: number };
}

export interface VendaFichas {
  /** ISO UTC: aprovação (ou o primeiro aviso, se ainda não foi paga). */
  quando: string;
  rotulo: EtapaFichas;
  produto: string;
  /** Último evento da Hotmart recebido para o item (ex.: PURCHASE_APPROVED, PURCHASE_REFUNDED). */
  evento: string;
  status: StatusItemFichas;
  pagamento: string;
  /** Com IVA, em euros. Null se a moeda não for EUR. */
  eur: number | null;
  /** Líquido do produtor, em reais. Null se a Hotmart não mandou a conversão. */
  brl: number | null;
  pais: string | null;
  transacao: string | null;
  sck: string | null;
}

export interface VendasFichas extends CabecalhoFichas {
  limite: number;
  /** Quantos itens o período tem no total (a lista traz só os `limite` mais recentes). */
  total: number;
  itens: VendaFichas[];
}

/** Uma linha de uma abertura do público (gênero, idade, região ou posicionamento). */
export interface ItemPublicoFichas {
  /** Valor cru da Meta (female, 35-44, "Lisbon District", "facebook|feed"). */
  chave: string;
  rotulo: string;
  impressoes: number;
  cliques: number;
  checkouts: number;
  compras: number;
  /** Porcentagem sobre o total da abertura, 1 casa. Sempre maior que 0,1 (o resto vai para `ocultos`). */
  pctImpressoes: number;
  /** Null se o total de cliques (ou de compras) da abertura for 0: nunca divisão por zero. */
  pctCliques: number | null;
  pctCompras: number | null;
}

export interface AberturaPublicoFichas {
  /** Ordenado por impressões, só quem tem pctImpressoes > 0,1. */
  itens: ItemPublicoFichas[];
  /** Quantos itens ficaram de fora por ter 0,1% ou menos das impressões. */
  ocultos: number;
  /** Soma das compras dos itens cortados pelo filtro de 0,1% (para o painel não esconder venda). */
  comprasOcultas?: number;
  /** Soma dos cliques dos itens cortados pelo filtro de 0,1%. */
  cliquesOcultos?: number;
}

/** GET /admin/fichas/publico?period=: público dos anúncios (Meta, campanhas FNM_), mesma janela do resto. Erro: 500 { error: 'publico_indisponivel' }. */
export interface FichasPublico {
  periodo: PeriodoFichas;
  desde: string;
  ate: string;
  atualizadoEm: string;
  /** Total da conta no período (soma das linhas de gênero). gasto em reais. */
  total: { impressoes: number; cliques: number; checkouts: number; compras: number; gasto: number };
  genero: AberturaPublicoFichas;
  idade: AberturaPublicoFichas;
  regiao: AberturaPublicoFichas;
  posicionamento: AberturaPublicoFichas;
}

/** 'sem_registro' = o app não conhece nenhuma transação da pessoa: não se pode dizer que não entrou. */
export type EstadoAcessoFichas = 'entrou' | 'nao_entrou' | 'sem_registro';

/** Um comprador (as compras ligadas pela marca, que não sai na resposta) com compra paga no período. */
export interface LinhaAcessoFichas {
  /** Transação da primeira compra paga no período. */
  id: string;
  /** ISO UTC da primeira compra paga no período. */
  quando: string;
  /** Só as compras pagas do período. */
  compras: { rotulo: EtapaFichas; produto: string }[];
  /** Pago nas compras do período, com IVA. Null se nenhuma veio em euro. */
  eur: number | null;
  estado: EstadoAcessoFichas;
  contaCriadaEm: string | null;
  /** Minutos da primeira compra da pessoa até à conta. Null sem conta ou com a conta anterior à compra. */
  minutosAteConta: number | null;
  ultimoUsoEm: string | null;
  ofertasVistas: { oferta: string; vistaEm: string }[];
  /** Compras pagas, não reembolsadas, feitas depois de criar a conta e até ao fim do período. */
  upsells: { rotulo: EtapaFichas; produto: string; quando: string; eur: number | null }[];
}

/** GET /admin/fichas/acessos?period=. */
export interface AcessosFichas extends CabecalhoFichas {
  /** false = a função do app não está configurada ou não respondeu: linhas vazias e totais de acesso em null. */
  disponivel: boolean;
  totais: {
    compradores: number;
    entraram: number | null;
    /** entraram / (entraram + naoEntraram), de 0 a 1: quem está sem registro fica fora da conta. */
    pctEntraram: number | null;
    naoEntraram: number | null;
    semRegistro: number | null;
    viramOferta: number | null;
    compraramUpsell: number | null;
  };
  /** CLUB_FIRST_ACCESS no período. O aviso não traz comprador: nunca se liga a uma linha. */
  primeirosAcessosHotmart: number;
  linhas: LinhaAcessoFichas[];
}
