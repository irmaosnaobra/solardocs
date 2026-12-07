// ─────────────────────────────────────────────────────────────────────────────
// Repartir um total em centavos entre pesos, na proporção, com a soma fechando EXATAMENTE no total. PURO. Usado pela leitura da nota (as linhas com o valor bruto
// fecham no total do documento) e pela nota-kit (o total reparte-se entre os itens do orçamento).
// ─────────────────────────────────────────────────────────────────────────────

/** `total` e `pesos` em número inteiro. Peso zero para todos = partes iguais. O resto (centavos que sobram) vai para os maiores pesos, um a um. */
export function repartirCentavos(total: number, pesos: readonly number[]): number[] {
  if (!pesos.length) return [];
  const soma = pesos.reduce((s, x) => s + x, 0);
  const base = soma > 0 ? pesos.map((w) => Math.floor((total * w) / soma)) : pesos.map(() => Math.floor(total / pesos.length));
  let resto = total - base.reduce((s, x) => s + x, 0);
  const ordem = pesos.map((_, k) => k).sort((x, y) => pesos[y] - pesos[x] || x - y);
  for (let k = 0; resto > 0; k = (k + 1) % ordem.length) { base[ordem[k]]++; resto--; }
  return base;
}
