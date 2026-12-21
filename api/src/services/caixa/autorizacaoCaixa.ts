// Autorização da caixa v2. Parte PURA: nenhuma leitura de banco aqui.
//
// REGRA DE OURO: o `dono_dica` de `caixa_conversa` só filtra a lista. Quem decide acesso é o dono lido AO VIVO
// em `agendamentos` (services/caixa/donoAoVivo.ts), passado a `podeVerConversa` já resolvido.

const norm = (s: string | null | undefined): string => String(s ?? '').trim().toLowerCase();

export const SOCIOS_PADRAO = 'thiago';

/** Sócios (veem tudo). Lida a cada chamada: CAIXA_SOCIOS muda sem deploy de código. */
export function lerSocios(env: string | undefined = process.env.CAIXA_SOCIOS): string[] {
  return String(env && env.trim() ? env : SOCIOS_PADRAO).split(',').map(norm).filter(Boolean);
}

/** `CAIXA_VER_TODOS=equipe` abre a visão "todos" (e a conversa de qualquer um) para a equipe. */
export function verTodosAberto(env: string | undefined = process.env.CAIXA_VER_TODOS): boolean {
  return norm(env) === 'equipe';
}

export function ehSocio(usuario: string | null | undefined, socios: string[]): boolean {
  const u = norm(usuario);
  return !!u && socios.includes(u);
}

/** A visão "todos" é de sócio, ou de toda a equipe quando CAIXA_VER_TODOS=equipe. */
export function podeVerTodos(usuario: string | null | undefined, socios: string[], verTodos: boolean): boolean {
  return !!norm(usuario) && (verTodos || ehSocio(usuario, socios));
}

/**
 * Pode abrir o histórico e a ficha desta conversa? `donos` = donos da equipe AO VIVO (donoAoVivo.donos, já normalizados).
 *  - sócio: sim; `verTodos` (CAIXA_VER_TODOS=equipe, escolha explícita do dono): sim;
 *  - 0 donos: fila comum, qualquer da equipe abre;
 *  - 1 dono: só ele;
 *  - 2 ou mais donos (conflito): SÓ esses donos (e o sócio). Um terceiro consultor recebe 403.
 * Usuário vazio nunca passa. O chamador já provou que a conversa existe na lista branca (tem card).
 */
export function podeVerConversa(p: {
  usuario: string | null | undefined;
  donos: string[];
  socios: string[];
  verTodos: boolean;
}): boolean {
  const u = norm(p.usuario);
  if (!u) return false;
  if (p.socios.includes(u) || p.verTodos) return true;
  if (!p.donos.length) return true;
  return p.donos.includes(u);
}
