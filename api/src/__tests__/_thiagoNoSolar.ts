// Temporário desde 17/12/2026: celular do Thiago bloqueado. Reverter quando o dono mandar.
// Enquanto `GRUPOS_SOLAR` põe a Nilce como dona de tudo acima de R$ 800, o código específico do Thiago (Duda calada, aviso "SOLAR · LIGUE AGORA",
// grade de sócio, card mudo) fica inerte. Os testes dele rodam com a tabela de 16/12/2026 devolvida por este envelope, para a cobertura não sumir.
// Na volta ao normal (reverter solarRota.ts), este envelope vira no-op e pode ser apagado junto.
import { GRUPOS_SOLAR, RESERVA_DO_GRUPO } from '../services/agenda/solarRota';
import { _limparCacheDivisao } from '../services/agenda/divisaoSolar';

export function comThiagoNoSolar<A extends unknown[], R>(fn: (...a: A) => R | Promise<R>): (...a: A) => Promise<R> {
  return async (...a: A) => {
    const g = GRUPOS_SOLAR as unknown as Record<string, Record<string, number>>;
    const r = RESERVA_DO_GRUPO as unknown as Record<string, string | null>;
    const antes = { meio: g.meio, alto: g.alto, rMeio: r.meio, rAlto: r.alto };
    g.meio = { Thiago: 100 }; g.alto = { Thiago: 100 }; r.meio = 'Nilce'; r.alto = 'Nilce';
    _limparCacheDivisao();
    try { return await fn(...a); }
    finally { g.meio = antes.meio; g.alto = antes.alto; r.meio = antes.rMeio; r.alto = antes.rAlto; _limparCacheDivisao(); }
  };
}
