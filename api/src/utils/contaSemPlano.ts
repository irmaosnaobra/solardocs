/**
 * Conta que nasceu sem prova de pagamento: `free` com limite 0. Nenhuma rotina devolve documento grátis a ela nem a chama por cadência de quem não paga.
 * Limite null ou maior que 0 (conta grátis antiga, comprador do kit) não entra. Use em JavaScript: `.gt()`/`.neq()` no Postgres descarta linha com null.
 */
export const contaSemPlano = (u: { plano?: string | null; limite_documentos?: number | null }): boolean =>
  u.plano === 'free' && u.limite_documentos === 0;
