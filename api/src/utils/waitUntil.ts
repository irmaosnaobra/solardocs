// Pede à Vercel para manter a função viva até a promessa terminar, mesmo depois de a resposta HTTP sair.
// Lê o mesmo contexto de requisição que o pacote oficial de funções da Vercel lê (Symbol.for('@vercel/request-context')),
// sem trazer esse pacote para a subida a frio. Fora da Vercel, ou se o contexto não existir, não faz nada e a
// promessa segue rodando como antes. Se a Vercel mudar esse contexto, a função vira no-op sem erro: o
// comportamento volta ao de antes. Nunca lança.

import { logger } from './logger';

interface ContextoVercel {
  waitUntil?: (promessa: Promise<unknown>) => void;
}

interface ReqContext {
  get?: () => ContextoVercel | undefined;
}

export function waitUntil(promessa: Promise<unknown>): void {
  try {
    const global = globalThis as unknown as Record<symbol, ReqContext | undefined>;
    const ctx = global[Symbol.for('@vercel/request-context')]?.get?.();
    ctx?.waitUntil?.(promessa);
  } catch {
    // no-op: a promessa já está rodando; só não fica garantida depois da resposta
  }
}

// Variante que DIZ se a Vercel assumiu a promessa (mesmo contrato do @vercel/functions, sem a dependência).
// true  = assumiu: quem chama NÃO deve aguardar a promessa (o webhook responde na hora).
// false = sem contexto (local, testes, outro host): quem chama aguarda como sempre.
// A promessa ganha um `.catch` que só registra no log, para nada em segundo plano virar rejeição solta. Nunca lança.
export function emSegundoPlano(promessa: Promise<unknown>, rotulo = 'segundo-plano'): boolean {
  try {
    const global = globalThis as unknown as Record<symbol, ReqContext | undefined>;
    const ctx = global[Symbol.for('@vercel/request-context')]?.get?.();
    if (typeof ctx?.waitUntil !== 'function') return false;
    ctx.waitUntil(promessa.catch((err) => { logger.error(rotulo, 'tarefa em segundo plano falhou', err); }));
    return true;
  } catch {
    return false;
  }
}
