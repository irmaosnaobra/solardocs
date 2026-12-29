/** Links de entrada que passam pela oferta do anual antes do destino de sempre. Puro: serve ao webhook sem carregar o resto. */

/**
 * `url` é o link de hoje (`/auth` ou `/auth?mode=redefinir&token=`). `depois` leva o destino que a pessoa já tinha: quem define a senha
 * cai em `/empresa?reset=ok`; quem só entra volta ao `/auth`, que manda o logado para o começo do app no celular ou no computador.
 */
export function linkPelaOfertaAnual(url: string, definindoSenha: boolean): string {
  const depois = definindoSenha ? '/empresa?reset=ok' : '/auth';
  const next = encodeURIComponent(`/oferta-anual?depois=${encodeURIComponent(depois)}`);
  return `${url}${url.includes('?') ? '&' : '?'}next=${next}`;
}
