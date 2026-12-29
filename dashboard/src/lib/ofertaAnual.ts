// Portas de entrada da oferta do plano anual (public/oferta-anual, fora do Next) para quem acabou de pagar por Pix.
// Cada link leva em `depois` o destino que a pessoa já teria: se a oferta não vale para ela, a página a manda para lá.

/** Só aceita caminho deste site. Devolve o caminho já normalizado, ou null. (A mesma regra do `next` do LoginForm.) */
export function caminhoInterno(caminho: string | null, origem: string): string | null {
  if (!caminho || !caminho.startsWith('/') || caminho.includes('\\')) return null;
  try {
    // O navegador apaga tab e quebra de linha: "/<tab>/site.com" vira "//site.com". Por isso se confere o resultado.
    const url = new URL(caminho, origem);
    if (url.origin !== origem || !url.pathname.startsWith('/') || url.pathname.startsWith('//')) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

const pelaOferta = (depois: string) => encodeURIComponent(`/oferta-anual?depois=${encodeURIComponent(depois)}`);

/** Entrar com a conta que já existe. O destino é o do LoginForm: /inicio no celular, /empresa no computador. */
export function hrefEntrarPelaOferta(): string {
  const celular = typeof window !== 'undefined' && window.innerWidth <= 768;
  return `/auth?mode=login&next=${pelaOferta(celular ? '/inicio' : '/empresa')}`;
}

/** Criar a senha da conta que o pagamento abriu. O destino é o do fim do RegisterForm. */
export function hrefCriarSenhaPelaOferta(email: string): string {
  return `/auth?mode=register${email ? `&email=${encodeURIComponent(email)}` : ''}&next=${pelaOferta('/documentos?tipo=proposta&welcome=1')}`;
}
