// ─────────────────────────────────────────────────────────────────────────────
// OS TEXTOS DOS AVISOS DO QUIZ SOLAR (redator, 24/10/2026). Arquivo PURO: monta texto, não lê banco e não envia.
//
// Regras de escrita da casa: sem travessão, resposta que faltar vira "Não respondeu" (ou a linha some, no que não é conta, imóvel e prazo).
// O telefone entra sempre com o 55 na frente. Desde 17/12/2026 os avisos T1, T2 e T3 (o "agora", o "saiu sem marcar" e a lista das 07:00)
// são curtos e iguais para Nilce, Giovanna, Diego e Thiago: uma bolha, cada linha de dado com um emoji e o link `https://wa.me/55...` para
// chamar o cliente num toque. O T4 em diante (lembretes, cartão agrupado, página do "falei") segue como estava.
//
//   T1  aviso "agora" para a Nilce (1 mensagem só)      T5  aviso de 10 min para o Thiago
//   T1a abertura sugerida                               T6  cartão agrupado (mais de 12 por hora)
//   T2  aviso "saiu sem marcar"                         T7  página do "falei com o cliente"
//   T3  lista das 07:00                                 (T4 é o segundo aviso de 5 min)
// ─────────────────────────────────────────────────────────────────────────────

import { rotuloDaFaixa, ehFaixaPiso, KWH_VISITA } from '../agenda/solarRota';
import { linhaSegura } from '../../utils/linhaSegura';
import {
  emojiDaNota, palavraDaNota, FONTE_DO_ANUNCIO, nomeEUfDaCidade, rotuloDaResposta, rotExtra, brl0, linhaDoDiagnostico, linhaDorQuerTravou, linkWaDoCliente,
  type Respostas, type RespostasExtra, type Diagnostico,
} from './solarQuiz';

export const NAO_RESPONDEU = 'Não respondeu';

const BRT = 'America/Sao_Paulo';

/** "14:32", horário de Brasília. */
export const horaBonita = (ms: number): string =>
  new Date(ms).toLocaleTimeString('pt-BR', { timeZone: BRT, hour: '2-digit', minute: '2-digit' });

const DIAS_CURTOS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** O horário do card em texto: "hoje, 14:35", "amanhã, 08:00" ou "seg 02/11, 08:00" (Brasília), contado a partir de `agoraMs`. */
export function quandoDoCardTexto(quandoMs: number, agoraMs: number): string {
  const ymd = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 10);
  const hora = horaBonita(quandoMs);
  if (ymd(quandoMs) === ymd(agoraMs)) return `hoje, ${hora}`;
  if (ymd(quandoMs) === ymd(agoraMs + 86_400_000)) return `amanhã, ${hora}`;
  const b = new Date(quandoMs - 3 * 3_600_000);
  const dm = `${String(b.getUTCDate()).padStart(2, '0')}/${String(b.getUTCMonth() + 1).padStart(2, '0')}`;
  return `${DIAS_CURTOS[b.getUTCDay()]} ${dm}, ${hora}`;
}

/** Primeiro nome com a inicial maiúscula. */
export function primeiroNomeDe(nome: string): string {
  const n = String(nome ?? '').trim().split(/\s+/)[0] || '';
  return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : 'Cliente';
}

export const linkWa = (tel55: string): string => `https://wa.me/${String(tel55).replace(/\D/g, '')}`;

/** Onde o cliente saiu: o que o beacon da página manda. */
export type OndeSaiu = 'diagnostico' | 'whatsapp' | 'horarios';
export const ONDE_SAIU_LONGO: Record<OndeSaiu, string> = {
  diagnostico: 'Saiu no diagnóstico, sem clicar no especialista',
  whatsapp: 'Saiu na tela do WhatsApp, antes de ver o diagnóstico',
  horarios: 'Saiu na escolha do horário, sem marcar',
};
export const ONDE_SAIU_CURTO: Record<OndeSaiu, string> = {
  diagnostico: 'No diagnóstico, sem clicar no especialista',
  whatsapp: 'Na tela do WhatsApp, antes de ver o diagnóstico',
  horarios: 'Na escolha do horário, sem marcar',
};

export interface DadosDaFicha {
  nome: string;
  /** Com o 55. */
  tel: string;
  nota: number;
  /** "Uberlândia-MG" (ou o que o cliente digitou, se não veio do IBGE). */
  cidadeUf: string;
  resp: Respostas;
  extra: RespostasExtra;
  diag: Diagnostico | null;
  kwh: number | null;
  utmSource?: string | null;
  utmCampaign?: string | null;
  /** Quem atende este lead (23/11/2026): o nome vai na abertura sugerida. Sem ele, a Nilce (reserva). */
  dono?: string;
}

const o = (campo: Parameters<typeof rotuloDaResposta>[0], v: string | null | undefined): string =>
  rotuloDaResposta(campo, v ?? null) ?? NAO_RESPONDEU;
const x = (campo: Parameters<typeof rotExtra>[0], v: string | null | undefined): string => rotExtra(campo, v) ?? NAO_RESPONDEU;

/** "Instagram, campanha X" ou "Sem anúncio (link direto)". */
export function origemDoAnuncio(source?: string | null, campaign?: string | null): string {
  const fonte = String(source ?? '').trim();
  const camp = String(campaign ?? '').trim();
  if (!fonte && !camp) return 'Sem anúncio (link direto)';
  return [FONTE_DO_ANUNCIO[fonte.toLowerCase()] || fonte, camp ? `campanha ${camp}` : ''].filter(Boolean).join(', ');
}

const GANCHO: Record<string, string> = {
  contas: 'Você marcou que quer folga para as outras contas.',
  guardar: 'Você marcou que quer guardar esse dinheiro.',
  reformar: 'Você marcou que quer usar esse dinheiro para reformar a casa.',
  conforto: 'Você marcou que quer usar o ar-condicionado sem culpa.',
  viajar: 'Você marcou que quer viajar mais.',
  negocio: 'Você marcou que quer investir no negócio.',
  producao: 'Você marcou que quer investir na produção.',
  lucro: 'Você marcou que quer aumentar o lucro.',
};
const PERGUNTA: Record<string, string> = {
  caro: 'Posso te mostrar como ficaria a parcela?',
  valia: 'Posso te mostrar quanto essa economia soma ao longo dos anos?',
  confianca: 'Posso te mandar fotos de obras que a gente fez?',
  tempo: 'Posso resolver tudo por aqui, no seu ritmo, sem tomar o seu dia?',
};
const PERGUNTA_PADRAO = 'Posso te fazer umas perguntas rápidas para fechar o seu estudo?';

/** "a Nilce", "a Giovanna", "o Thiago", "o Diego": o artigo certo com o nome de quem atende. Nome fora dos quatro: a Nilce. */
export function artigoEOuNome(dono?: string): string {
  const n = String(dono ?? '').trim();
  if (n === 'Thiago' || n === 'Diego') return `o ${n}`;
  if (n === 'Giovanna') return 'a Giovanna';
  return 'a Nilce';
}

/** T1a: uma frase por linha. */
export function aberturaSugerida(d: Pick<DadosDaFicha, 'nome' | 'cidadeUf' | 'diag' | 'extra'> & { dono?: string }): string {
  const cidade = nomeEUfDaCidade(d.cidadeUf).nome || d.cidadeUf;
  const gancho = d.extra.desejo ? GANCHO[d.extra.desejo] : '';
  const pergunta = (d.extra.travou && PERGUNTA[d.extra.travou]) || PERGUNTA_PADRAO;
  return [
    `Oi, ${primeiroNomeDe(d.nome)}!`,
    `Aqui é ${artigoEOuNome(d.dono)}, da Irmãos na Obra.`,
    'Fiz a conta com as suas respostas.',
    d.diag && d.diag.economia_mes !== null ? `Em ${cidade}, dá para economizar ${d.diag.piso ? 'mais de' : 'cerca de'} ${brl0(d.diag.economia_mes)} por mês.` : '',
    gancho,
    pergunta,
  ].filter(Boolean).join('\n');
}

/** Um bloco com título (`🎯 *PERFIL*`). Sem nenhuma linha, o bloco some junto com o título. */
export const secao = (emoji: string, titulo: string, linhas: ReadonlyArray<string | false | null | undefined>): string[] => {
  const ok = linhas.filter((l): l is string => typeof l === 'string' && l !== '');
  return ok.length ? [`${emoji} *${titulo}*`, ...ok] : [];
};

/** Junta blocos separados por uma linha em branco. */
export const juntarSecoes = (blocos: ReadonlyArray<readonly string[]>): string[] =>
  blocos.filter(b => b.length > 0).flatMap((b, i) => (i === 0 ? [...b] : ['', ...b]));

const maiuscula = (t: string): string => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);

/** A ficha comum do T1 e do T2: perfil, conta de luz, o que ele quer, como ele compra e a origem. */
export function fichaDoAviso(d: DadosDaFicha): string[] {
  const { resp, extra } = d;
  const kwh = d.kwh ?? d.diag?.kwh_mes ?? null;
  return juntarSecoes([
    secao('🎯', 'PERFIL', [
      `*Nota ${d.nota} de 100*`,
      `Tipo: ${o('tipo', resp.tipo)} · Imóvel: ${o('imovel', resp.imovel)}`,
      `Telhado: ${x('telhado', extra.telhado)} · Sombra: ${x('sombra', extra.sombra)}`,
    ]),
    secao('⚡', 'CONTA DE LUZ', [
      `Conta: ${rotuloDaFaixa(resp.conta) ?? NAO_RESPONDEU} · Consumo: ${ehFaixaPiso(resp.conta) ? 'a partir de' : 'cerca de'} ${kwh !== null ? kwh.toLocaleString('pt-BR') : '?'} kWh`,
      kwh !== null && kwh > KWH_VISITA && '*Qualifica visita técnica, acima de 1.000 kWh*',
      `Vai aumentar o consumo: ${x('aumento', extra.aumento)}`,
      d.diag && `Diagnóstico: ${linhaDoDiagnostico(d.diag)}`,
    ]),
    secao('💡', 'O QUE ELE QUER', [
      `Dor: ${x('dor', extra.dor)}`,
      `Desejo: ${x('desejo', extra.desejo)}`,
      // "Travou" só existe se a pergunta apareceu (tempo diferente de "agora").
      `Pensa em solar: ${x('tempo', extra.tempo)}${extra.tempo && extra.tempo !== 'agora' ? ` · Travou: ${x('travou', extra.travou)}` : ''}`,
      `Mais importante na empresa: ${x('criterio', extra.criterio)}`,
    ]),
    secao('💰', 'COMO ELE COMPRA', [
      `Prazo: ${o('urgencia', resp.urgencia)} · Paga: ${o('pagamento', resp.pagamento)}`,
      `Decide: ${o('decisor', resp.decisor)} · Já tem orçamento: ${o('concorrente', resp.concorrente)}`,
    ]),
    secao('📣', 'ORIGEM', [maiuscula(origemDoAnuncio(d.utmSource, d.utmCampaign))]),
  ]);
}

export const linkFalei = (codigo: string, base = (process.env.API_URL || 'https://api.solardoc.app')): string =>
  `${base.replace(/\/+$/, '')}/io/solar/falei/${codigo}`;

/** 17/12/2026: o cabeçalho igual para todos. Sem `dono`: Nilce, Giovanna, Diego e Thiago leem o mesmo "LIGUE AGORA". */
const cabecalhoLigue = (nota: number): string => `☀️📞 *SOLAR · LIGUE AGORA · NOTA ${nota} · ${palavraDaNota(nota)}*`;

/** As linhas de dado do "agora" e do "saiu sem marcar": nome, conta com kWh, imóvel e prazo, dor, o link para chamar e o do "falei". */
function corpoCurto(d: DadosDaFicha, quando: string, codigo: string, antesDoNome: readonly string[] = []): string {
  const { resp, extra } = d;
  const kwh = d.kwh ?? d.diag?.kwh_mes ?? null;
  const conta = rotuloDaFaixa(resp.conta) ?? NAO_RESPONDEU;
  return [
    cabecalhoLigue(d.nota),
    ...antesDoNome,
    `👤 *${maiuscula(linhaSegura(d.nome, 60))}*${linhaSegura(d.cidadeUf, 60) ? ` · ${linhaSegura(d.cidadeUf, 60)}` : ''}`,
    quando,
    `⚡ Conta de luz: ${conta}${kwh !== null ? ` · ${ehFaixaPiso(resp.conta) ? 'a partir de' : 'cerca de'} ${kwh.toLocaleString('pt-BR')} kWh` : ''}`,
    `🏠 Imóvel: ${o('imovel', resp.imovel)} · Prazo: ${o('urgencia', resp.urgencia)}`,
    // "Travou" só existe se a pergunta apareceu (tempo diferente de "agora").
    linhaDorQuerTravou(rotExtra('dor', extra.dor), rotExtra('desejo', extra.desejo), extra.tempo && extra.tempo !== 'agora' ? rotExtra('travou', extra.travou) : null),
    linkWaDoCliente(d.tel) ? `📲 Toque para chamar: ${linkWaDoCliente(d.tel)}` : '',
    `✅ Falou com o cliente? Toque aqui: ${linkFalei(codigo)}`,
  ].filter(Boolean).join('\n');
}

/** T1. `horaTexto` é a hora da ligação ("14:35"). Formato curto e igual para todos (17/12/2026). */
export function avisoAgora(d: DadosDaFicha, horaTexto: string, codigo: string): string {
  return corpoCurto(d, `⏰ Chegou hoje, ${horaTexto}`, codigo);
}

/** T2. Com `cardQuandoMs` o aviso diz o horário do card que já está na agenda dela; sem ele, a hora do aviso ("Chegou hoje"). */
export function avisoSaiuSemMarcar(d: DadosDaFicha, onde: OndeSaiu, horaTexto: string, codigo: string, cardQuandoMs?: number, agoraMs = Date.now()): string {
  const quando = cardQuandoMs ? `📅 Na sua agenda: ${quandoDoCardTexto(cardQuandoMs, agoraMs)}` : `⏰ Chegou hoje, ${horaTexto}`;
  // A linha 🚪 vem logo depois do cabeçalho, antes do nome.
  return corpoCurto(d, quando, codigo, [`🚪 Saiu: ${ONDE_SAIU_CURTO[onde]}`]);
}

/** `quando` = o horário do card dele na agenda (27/10/2026), se já existe. */
export interface ItemDaLista { nome: string; nota: number; cidadeUf: string; conta: string; onde: OndeSaiu; tel: string; quando?: number }

const ONDE_SAIU_NA_LISTA: Record<OndeSaiu, string> = { diagnostico: 'no diagnóstico', whatsapp: 'na tela do WhatsApp', horarios: 'na escolha do horário' };

/** T3: uma mensagem com N clientes, do de maior nota ao de menor (empate: a ordem que veio). Uma linha por cliente, com o link para chamar. */
export function listaDas7(itens: readonly ItemDaLista[], agoraMs = Date.now()): string {
  const ordem = itens.map((i, pos) => ({ i, pos })).sort((a, b) => b.i.nota - a.i.nota || a.pos - b.pos).map(e => e.i);
  const linhas = ordem.map(i => [
    `${emojiDaNota(i.nota)} *${maiuscula(linhaSegura(i.nome, 60))}* · ${i.nota}`,
    linhaSegura(i.cidadeUf, 60),
    `Conta ${linhaSegura(i.conta, 60) || NAO_RESPONDEU}`,
    `Saiu ${ONDE_SAIU_NA_LISTA[i.onde]}`,
    ...(i.quando ? [`📅 ${quandoDoCardTexto(i.quando, agoraMs)}`] : []),
    linkWa(i.tel),
  ].filter(Boolean).join(' · '));
  return [`☀️📞 *SOLAR · LIGUE AGORA · ${itens.length} FORA DO HORÁRIO*`, 'Saíram do quiz fora do horário, sem marcar. Toque no link para chamar.', '', ...linhas].join('\n');
}

export interface DadosCurtos { nome: string; nota: number; cidadeUf: string; tel: string; conta?: string }

/** T4. */
export function segundoAviso(d: DadosCurtos, codigo: string): string {
  return [
    `⏰ ${emojiDaNota(d.nota)} *${d.nome.toUpperCase()} ESPERANDO · NOTA ${d.nota} · LIGAR AGORA*`,
    'Faz 5 minutos que o aviso chegou e o link ainda não foi tocado.',
    `Cidade: ${d.cidadeUf || NAO_RESPONDEU}`,
    `WhatsApp: ${linkWa(d.tel)}`,
    `Já falou com ${d.nome}? Toque aqui: ${linkFalei(codigo)}`,
  ].join('\n');
}

/** T5. */
export function avisoParaOThiago(d: DadosCurtos, minutos: number, dono?: string): string {
  return [
    `⚠️ *LEAD PARADO · ${d.nome}*`,
    `Parado há ${minutos} min, e ${artigoEOuNome(dono)} ainda não tocou no link.`,
    `Nota ${d.nota}, ${d.cidadeUf || NAO_RESPONDEU}.`,
    'Avisa quem atende ou assume.',
    `WhatsApp: ${linkWa(d.tel)}`,
  ].join('\n');
}

/** T6. */
export function cartaoAgrupado(itens: readonly DadosCurtos[]): string {
  return [
    `📋 *${itens.length} AVISOS NOS ÚLTIMOS 10 MIN · LIGAR*`,
    'Chegou muita gente de uma vez, juntei tudo aqui.',
    ...itens.map(i => `Nota ${i.nota}, ${i.nome}, ${i.cidadeUf || NAO_RESPONDEU}, conta ${i.conta || NAO_RESPONDEU}: ${linkWa(i.tel)}`),
  ].join('\n');
}

// ── T7: a página do "falei com o cliente" (sem emoji) ───────────────────────
export const TEXTOS_FALEI = {
  titulo: (nome: string) => `Você já falou com ${nome}?`,
  frase: 'Abrir esta página não marca nada. Só o botão abaixo conta como atendido.',
  botao: 'Falei com o cliente',
  marcado: (nome: string, hora: string) => `Pronto, marcado às ${hora}. ${nome} está como atendido. Pode fechar esta página.`,
  jaEstava: (hora: string) => `Já estava marcado às ${hora}. Não precisa tocar de novo.`,
  erro: 'Não deu certo. Toque no botão de novo.',
  invalido: 'Este link não vale mais.',
} as const;

const esc = (s: string): string => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const CSS = 'body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0b1a33;color:#fff;display:grid;place-items:center;min-height:100vh;padding:24px;box-sizing:border-box}'
  + 'main{max-width:420px;width:100%;text-align:center}h1{font-size:22px;margin:0 0 12px}p{color:#c9d3e6;line-height:1.5;margin:0 0 24px}'
  + 'button{width:100%;padding:16px;font-size:18px;font-weight:700;border:0;border-radius:12px;background:#f0c163;color:#0b1a33;cursor:pointer}';

/** A página inteira. `acao` = o botão (POST); sem ela, só a mensagem. Tudo escapado. */
export function paginaFalei(p: { titulo: string; frase: string; acao?: string; botao?: string }): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<meta name="robots" content="noindex,nofollow"><title>${esc(p.titulo)}</title><style>${CSS}</style></head><body><main>`
    + `<h1>${esc(p.titulo)}</h1><p>${esc(p.frase)}</p>`
    + (p.acao ? `<form method="post" action="${esc(p.acao)}"><button type="submit">${esc(p.botao || TEXTOS_FALEI.botao)}</button></form>` : '')
    + `</main></body></html>`;
}
