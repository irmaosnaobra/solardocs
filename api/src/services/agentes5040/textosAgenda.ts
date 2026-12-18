// ─────────────────────────────────────────────────────────────────────────────
// OS TEXTOS CURTOS DA AGENDA DA DUDA (puros, sem banco e sem envio). Moram aqui, e não no acoesVivo.ts, para o
// agendaEnvio.ts montar "hoje", "amanhã" e "14h30" NA HORA DO ENVIO sem puxar o resto das ações (B1d-2, correção 1).
// ─────────────────────────────────────────────────────────────────────────────

import type { Caminho } from '../agenda/solarRota';
import { AVISO_IA_NA_PRIMEIRA_MSG, fraseDeApresentacao } from './avisoIA';
import { horaPorExtenso } from './personas/comum';
import { diaBRT, diaDaSemanaBRT, horaBRT, horarioComercial } from './relogio';
import { consultoraComArtigo, nomeDaConsultora, primeiroNomeParaCliente } from './nomesParaCliente';

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'] as const;

const minutoBRT = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t - 3 * 3_600_000).getUTCMinutes() : -1;
};

export const primeiroNome = (nome: string | null | undefined): string => String(nome ?? '').trim().split(/\s+/)[0] ?? '';

/** hoje | amanhã | "quinta, 23/10" (Brasília, relativo a `agoraIso`). */
export function diaCurto(iso: string, agoraIso: string): string {
  const dia = diaBRT(iso);
  if (!dia) return '';
  const hoje = diaBRT(agoraIso);
  if (dia === hoje) return 'hoje';
  if (hoje && dia === diaBRT(Date.parse(agoraIso) + 24 * 3_600_000)) return 'amanhã';
  const [, mes, dd] = dia.split('-');
  return `${DIAS[diaDaSemanaBRT(iso)]}, ${dd}/${mes}`;
}

/** Os campos das bolhas de confirma e remarca: { dia, hora, consultora }. */
export function camposDeHorario(iso: string, agoraIso: string, dono: string): { dia: string; hora: string; consultora: string } {
  return { dia: diaCurto(iso, agoraIso), hora: horaPorExtenso(iso), consultora: primeiroNome(dono) };
}

/** "amanhã às 9h" (a bolha de volta). Curto de propósito: o quandoPorExtenso estouraria os 160 caracteres. */
export const opcaoPorExtenso = (iso: string, agoraIso: string): string => `${diaCurto(iso, agoraIso)} às ${horaPorExtenso(iso)}`;

/**
 * A fala cita a HORA do horário marcado? Aceita "14h30", "14:30", "14h 30" e, nas horas cheias, "14h", "14:00", "14 horas".
 * "4h30" não vale por 14h30 e "14h" não vale por 14h30. Sem o horário legível, false.
 */
export function citaAHora(texto: string | null | undefined, iso: string): boolean {
  const h = horaBRT(iso);
  const m = minutoBRT(iso);
  if (h < 0 || m < 0) return false;
  const t = String(texto ?? '');
  const hh = String(h).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  const hora = h < 10 ? `0?${h}` : hh;
  const partes = [String.raw`${hora}\s?h\s?${mm}`, `${hora}:${mm}`];
  if (m === 0) partes.push(String.raw`${hora}\s?h(?!\s?\d)`, String.raw`${hora}\s?horas?\b`);
  return new RegExp(String.raw`(?<![\d:])(?:${partes.join('|')})(?!\d)`, 'i').test(t);
}

/** "14:30" (Brasília) do ISO, ou null se ilegível. */
export function hhmmBRT(iso: string): string | null {
  const h = horaBRT(iso);
  const m = minutoBRT(iso);
  if (h < 0 || m < 0) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * TODAS as horas que o texto cita, normalizadas para HH:MM ("14h30", "14:30", "14h 30", "14h", "14 horas"; "9h" e "09h" dão 09:00).
 * Número que não é hora de verdade (24h, 48h) também entra no conjunto: sobrando hora, quem decide trata como "não é só esta" e envia.
 */
export function horasCitadas(texto: string | null | undefined): Set<string> {
  const achadas = new Set<string>();
  const re = /(?<![\d:/])(\d{1,2})(?:\s?h\s?(\d{2})(?!\d)|:(\d{2})(?!\d)|\s?h(?![\s\d]?\d)|\s?horas?\b)/gi;
  for (const m of String(texto ?? '').matchAll(re)) {
    achadas.add(`${m[1]!.padStart(2, '0')}:${m[2] ?? m[3] ?? '00'}`);
  }
  // Número solto depois de "às", "as" ou "ou" ("14h ou às 15?"): também é hora. O erro aqui só pode SOBRAR hora,
  // e sobrando hora quem decide envia (regra 0).
  for (const m of String(texto ?? '').matchAll(/(?<![\p{L}\d])(?:[àa]s|ou)\s+(\d{1,2})(?![\d:h])/giu)) {
    if (Number(m[1]) <= 23) achadas.add(`${m[1]!.padStart(2, '0')}:00`);
  }
  return achadas;
}

/**
 * A fala cita UMA hora só, e é a do horário marcado (`iso`, Brasília)? "14h30 ou 15h?" cita duas e dá false: é oferta, não confirmação.
 * Sem o horário legível, false.
 */
export function citaSoEstaHora(texto: string | null | undefined, iso: string): boolean {
  const alvo = hhmmBRT(iso);
  if (!alvo) return false;
  const horas = horasCitadas(texto);
  return horas.size === 1 && horas.has(alvo);
}

// ── a ABERTURA do card do quiz solar (21/10/2026): a confirmação do horário que o cliente escolheu na página ──

/** O limite de uma bolha da agenda. */
export const MAX_BOLHA_ABERTURA = 160;

/** Os caminhos do quiz que têm bolha de abertura (o curioso não tem horário marcado). */
export type CaminhoAbertura = Extract<Caminho, 'ligacao' | 'video' | 'vistoria'>;
export const CAMINHOS_ABERTURA: readonly string[] = ['ligacao', 'video', 'vistoria'];

/** Faltando menos que isto (ou já passado), a bolha não escreve "hoje às X": a hora estaria na cara do cliente, e parece erro. */
export const MARGEM_SEM_HORA_MS = 5 * 60_000;

/** O horário já chegou ou chega em menos de 5 min, contado de `agoraIso`? Horário ilegível: false. */
export function horaEstaProxima(quandoIso: string, agoraIso: string): boolean {
  const q = Date.parse(quandoIso);
  const a = Date.parse(agoraIso);
  return Number.isFinite(q) && Number.isFinite(a) && q - a < MARGEM_SEM_HORA_MS;
}

/**
 * A bolha fixa de abertura, com {quando} já por extenso ("amanhã às 14h30"). Passou de 160: tira o nome; ainda passou: tira os
 * asteriscos; ainda passou, ou faltou consultora, ou o caminho não existe: null (quem chama não enfileira).
 * O nome do cliente sai capitalizado e limpo (primeiroNomeParaCliente); recusado, a bolha abre com "Oi!". A consultora vem com o
 * artigo certo ("a Nilce", "o Thiago"). `semHora` (o horário já chegou ou chega em menos de 5 min): a bolha não cita a hora.
 * `janelaLigacao` (só para quem saiu sem marcar): dentro da janela da ligação imediata a pergunta é "te ligue agora ou prefere escolher um
 * horário?"; fora dela, "Qual horário fica bom para ... te ligar?".
 */
export function textoDeAbertura(
  caminho: string | null | undefined, nome: string | null | undefined, quando: string, consultora: string, saiu = false, semHora = false, janelaLigacao = true,
): string | null {
  const cn = nomeDaConsultora(consultora);
  const q = String(quando ?? '').trim();
  if (!cn || (!q && !saiu && !semHora) || !CAMINHOS_ABERTURA.includes(String(caminho))) return null;
  const n = primeiroNomeParaCliente(nome);
  const diaDoQuando = /^(hoje|amanhã)(?=\s|$)/u.exec(q)?.[1] ?? '';
  const monta = (comNome: boolean, negrito: boolean): string => {
    const oi = comNome && n ? `Oi, ${n}!` : 'Oi!';
    const quem = consultoraComArtigo(cn, { negrito });
    const Quem = consultoraComArtigo(cn, { negrito, maiuscula: true });
    const ap = AVISO_IA_NA_PRIMEIRA_MSG ? `${oi} ${fraseDeApresentacao('duda')}` : `${oi} Sou a Duda, da Irmãos na Obra.`;
    // 27/10/2026: o card de quem SAIU SEM MARCAR (o cliente não escolheu horário): a bolha não diz "já está marcado" nem afirma horário.
    // A pergunta é uma só e já diz o que fazer com a resposta: dentro da janela da ligação imediata, "sim" = ligar agora; fora dela, o
    // cliente já responde com um horário (a Duda marca com os horários dos fatos).
    if (saiu) return janelaLigacao
      ? `${ap} Vi que você fez o simulador. Quer que ${quem} te ligue agora ou prefere escolher um horário?`
      : `${ap} Vi que você fez o simulador. Qual horário fica bom para ${quem} te ligar${diaDoQuando ? ` ${diaDoQuando}` : ''}?`;
    if (semHora) {
      if (caminho === 'ligacao') return `${ap} ${Quem} já vai te ligar para entender sua conta.`;
      if (caminho === 'video') return `${ap} ${Quem} já vai te chamar por vídeo, com o estudo na tela. Responda SIM para confirmar.`;
      return `${ap} A visita técnica com ${quem} já está marcada. Responda SIM para confirmar.`;
    }
    const hora = negrito ? `*${q}*` : q;
    const marcado = AVISO_IA_NA_PRIMEIRA_MSG ? '' : ' Já está marcado:';
    if (caminho === 'ligacao') return AVISO_IA_NA_PRIMEIRA_MSG
      ? `${ap} ${Quem} te liga ${q}. É uma ligação curta para entender sua conta.`
      : `${ap}${marcado} ${quem} te liga ${hora}. É uma ligação curta para entender sua conta.`;
    if (caminho === 'video') return AVISO_IA_NA_PRIMEIRA_MSG
      ? `${ap} ${Quem} te chama por vídeo ${q}. Responda SIM para confirmar.`
      : `${ap} Marcado: ${quem} te chama por vídeo ${q}, com o estudo na tela. Responda SIM para confirmar.`;
    return AVISO_IA_NA_PRIMEIRA_MSG
      ? `${ap} ${Quem} vai aí ${q}, visita técnica. Responda SIM para confirmar.`
      : `${ap} Marcado: ${quem} vai aí ${q}, visita técnica de uns 40 minutos. Responda SIM para confirmar.`;
  };
  for (const [comNome, negrito] of [[true, true], [false, true], [false, false]] as Array<[boolean, boolean]>) {
    const t = monta(comNome, negrito);
    if (t.length <= MAX_BOLHA_ABERTURA && !/[—–]/.test(t) && !t.includes('||')) return t;
  }
  return null;
}

/** A abertura montada a partir do ISO do horário do card (Brasília, relativo a `agoraIso`). */
export const bolhaDeAbertura = (
  caminho: string | null | undefined, nome: string | null | undefined, quandoIso: string, consultora: string, agoraIso: string, saiu = false,
): string | null => (diaCurto(quandoIso, agoraIso) && horaPorExtenso(quandoIso)
  ? textoDeAbertura(caminho, nome, opcaoPorExtenso(quandoIso, agoraIso), consultora, saiu, horaEstaProxima(quandoIso, agoraIso), horarioComercial(agoraIso)) : null);
