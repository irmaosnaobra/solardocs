// ─────────────────────────────────────────────────────────────────────────────
// AVISOS INTERNOS DO ELETROPOSTO, DESLIGÁVEIS (ordem do dono, 10/12/2026).
//
// Com `EP_AVISOS_INTERNOS_OFF=1` a equipe (Thiago, Diego, consultores) deixa de receber no
// WhatsApp os recados internos do eletroposto: o card do CRM já guarda tudo. Fica de pé SÓ o
// alerta "REUNIÃO CONFIRMADA EM N MINUTOS" (eletropostoAlerta10min.ts), os alertas de erro
// (CADASTRO PERDIDO, ficha perdida/presa) e toda mensagem ao LEAD.
//
// Só o ENVIO é pulado. Gravação no card, marcadores, presença, remarcação: nada muda.
// A env é lida na hora da chamada (não no carregamento do módulo). Sem ela, tudo igual a antes.
// ─────────────────────────────────────────────────────────────────────────────

export const avisosInternosEletropostoDesligados = (): boolean =>
  (process.env.EP_AVISOS_INTERNOS_OFF || '').trim() === '1';

/**
 * `true` quando o aviso interno deve ser PULADO (e registra o pulo numa linha).
 * Uso: `if (pularAvisoInterno('NOME DO AVISO', cardId)) return …;`
 */
export function pularAvisoInterno(nome: string, cardId?: number | string | null): boolean {
  if (!avisosInternosEletropostoDesligados()) return false;
  console.log(`[ep-avisos-off] pulou ${nome} card=${cardId ?? '-'}`);
  return true;
}
