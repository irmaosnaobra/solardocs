/** `next` da URL (login e redefinição de senha) só serve se for caminho deste site. Devolve o caminho já normalizado, ou null. */
export function caminhoInterno(next: string | null, origem: string): string | null {
  if (!next || !next.startsWith('/') || next.includes('\\')) return null;
  try {
    // O navegador apaga tab e quebra de linha: "/<tab>/site.com" vira "//site.com". Por isso se confere o resultado.
    const url = new URL(next, origem);
    if (url.origin !== origem || !url.pathname.startsWith('/') || url.pathname.startsWith('//')) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}
