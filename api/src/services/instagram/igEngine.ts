// ─────────────────────────────────────────────────────────────────────────────
// Motor de automação do Instagram (comentário→DM, story→DM). Substituto do
// ManyChat, integrado ao nosso CRM: quando a pessoa manda um WhatsApp na DM,
// deposita o lead no rodízio/agenda via ingestManychatLead (reaproveita tudo).
//
// Regras da Meta respeitadas:
//   • Resposta privada a comentário FURA a janela de 24h (needs_window=false).
//   • DM/followup só saem com a janela de 24h ABERTA (needs_window=true).
//   • Teto ~200 DMs/h e ~2/s (anti-derrubada de conta).
// Gate: IG_AUTOMACAO_ENABLED='true' + conta conectada (ig_config com token).
//
// ESCOLHA DA AUTOMAÇÃO (não é mais "a primeira que casar"):
//   1) automação fixada na mídia/anúncio do comentário ganha de todas;
//   2) depois, menor `prioridade`;
//   3) empate: palavra-chave mais específica (a mais longa que casou).
// Se nada casar e o comentário tiver sinal de interesse (ou telefone), entra a
// automação marcada como `fallback`. Em anúncio a régua é larga — o clique já
// foi pago; em post orgânico só passa quem pede preço/contato, pra piada e
// elogio continuarem sem DM.
//
// PORTEIRO DO LINK (04/08, encurtado em 05/08): automação com link não entrega
// no primeiro toque. Pede pra seguir → a pessoa responde → link → followup 1h
// depois (ver igGate.ts). O toque "clica no botão" que abria isso foi removido.
//
// ENVIO INCERTO (05/08/2026): a Meta devolve 500/code 1 e entrega a mensagem
// assim mesmo. Erro nesse formato não vira reenvio nem resposta pública — vira
// status 'incerto' (ver igFalha.ts). Era o que dobrava a DM do lead.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { ingestManychatLead } from '../agenda/manychatLeadService';
import { sendWhatsApp } from '../agents/zapiClient';
import {
  igEnv, getIgConfig, sendPrivateReply, sendDM, replyToComment,
  refreshLongToken, ocultarComentario, getIgConfigPorIgUserId,
  atualizarTokenConta, contaDeConfig, pessoaSegue, listarContasComToken, chaveMidRobo, IgConta,
} from './igClient';
import { tratarRespostaProspeccao } from '../io/prospeccaoConversaIg';
import {
  GateEstado, GateEtapa, GateAcao, gateAtivo, gateAberto, acaoNaAbertura, acaoNaResposta,
  etapaDepois, payloadSeguir, nudgeGate, lembrete1h, L1H_ATRASO_MS, repetiriaOToque, conviteSeguir,
} from './igGate';
import { carimbarEnvioIg } from './igLivro';
import { criarRef, comRefNaUrl, payloadComRef, limparRefsVelhas } from './igRef';
import { classificarFalha } from './igFalha';
import { classificarHostil } from './igHostil';
import { responderComIa, conversaAtiva } from './igIa';
import { classificarInteresse } from './igInteresse';
import { classesLigadas, classificarClasse } from './igClasse';
import {
  decidirRamo, registrarClasse, registrarHater, tratarReclamacao, tratarPergunta, tratarOfensivoOuReclamacao,
  tratarPerguntaPendente, tratarInteresseIncerto, marcarPendenteFalha, EXCLUSAO_PADRAO_RECLAMACAO, type ComentarioCtx, type Desfecho,
} from './igComentarioClasses';
import { enviarAviso, podeOcultar, pausarOcultar, publicasEnviadasNaHora, tetoPubOkHora, diaBR } from './igAvisos';

// Lidos na hora (não no import): o teto e os tempos podem ser ajustados por env sem redeploy de código,
// e os testes mexem neles.
const tetoPorHora = (): number => Number(process.env.IG_MAX_POR_HORA || 180);

/**
 * Carimbo de que GENTE respondeu este comentário (caixa do /gerador, 14/10/2026): `ig_sent:gente:<id do comentário>`.
 * Mora no livro `ig_sent:` de propósito, para a resposta de gente entrar na conta dos 180/h junto com a do motor,
 * e é um insert por comentário. NUNCA vira `ig_events.ref`: isso calaria a DM do motor, que não muda.
 */
export const chaveRespostaGenteIg = (commentId: string): string => `ig_sent:gente:${commentId}`;
const MAX_POR_TICK = 15;
const MAX_PERGUNTAS_TICK = 3;
// Intervalo entre envios SORTEADO (2 a 6 s): cadência fixa de máquina é o que o antibot da Meta enxerga.
const spacingMin = (): number => Number(process.env.IG_SPACING_MIN_MS ?? 2000);
const spacingMax = (): number => Number(process.env.IG_SPACING_MAX_MS ?? 6000);
const sorteioSpacing = (): number => {
  const min = spacingMin(), max = Math.max(min, spacingMax());
  return Math.round(min + Math.random() * (max - min));
};
// A função da Vercel tem 300 s de teto: depois de 200 s a rodada não INICIA envio novo (o resto fica pra próxima).
const rodadaMaxMs = (): number => Number(process.env.IG_RODADA_MAX_MS ?? 200_000);
// Limite de volume da Meta (code 4/17/32/613): tenta de novo daqui a 15 min, no máximo 8 vezes (2 h).
const ADIAR_LIMITE_MS = 15 * 60 * 1000;
const MAX_TENTATIVAS_LIMITE = 8;
// Uma resposta por pessoa por automação a cada 7 dias.
const DEDUP_PESSOA_MS = 7 * 24 * 3600 * 1000;
/** Reserva de resposta: `ig_auto:<automação>:<id IG da pessoa>` no system_state (a chave é única no banco). */
export const chaveRespostaPessoaIg = (automationId: string, pessoaId: string): string => `ig_auto:${automationId}:${pessoaId}`;

interface Automation {
  id: string; nome: string; ativo: boolean;
  gatilhos: { comment?: boolean; story?: boolean; dm?: boolean };
  palavras_chave: string[]; match_tipo: string; post_id: string | null;
  respostas_publicas: string[]; dm_boas_vindas: string | null;
  botao_rotulo: string | null; link_url: string | null;
  lembrete_texto: string | null; lembrete_horas: number;
  prioridade: number; midias: string[]; fallback: boolean; produto: string | null;
  // Porteiro (igGate): copy opcional por automação; nulo = usa o padrão.
  gate_off?: boolean | null;
  gate_seguir_texto?: string | null; gate_seguir_botao?: string | null;
  lembrete_1h_texto?: string | null; lembrete_1h_off?: boolean | null;
  // Segundo destino do lembrete de 1h (ex.: a comunidade). Ver igGate.lembrete1h.
  lembrete_1h_link?: string | null; lembrete_1h_botao?: string | null;
  // Automação que serve MAIS DE UM produto (Menu, rede de segurança): em vez de
  // um `link_url`, uma lista de até 3 destinos. Ver welcomePayload.
  botoes?: { url: string; titulo: string }[] | null;
  // Mais de três destinos não cabem num cartão: viram carrossel, um cartão por
  // grupo. É o que faz o menu cobrir os seis produtos separados por público.
  cartoes?: { titulo: string; subtitulo?: string; botoes: { url: string; titulo: string }[] }[] | null;
  // `match_tipo = 'interesse'`: frase sobre o que a marca vende, entra no prompt da IA que detecta interesse.
  ia_contexto?: string | null;
  // Várias contas (02/12/2026). Todas nulas = como sempre foi.
  conta_ig_id?: string | null;          // ig_user_id da conta dona; nulo = conta padrão (IO)
  intervalo_dm_horas?: number | null;   // DM só 1 vez a cada N horas por pessoa nesta automação
  palavras_excluir?: string[] | null;   // texto com alguma destas NÃO casa
  ignora_trava_card?: boolean | null;   // linha de pergunta específica fura a trava de 1 card/72 h (só em outra conta)
  // Mensagens que saem DEPOIS da primeira (ex.: +5 min "já se cadastrou?", +30 min "já está seguindo?"). Ver enfileirarSequencia.
  sequencia?: PassoSequencia[] | null;
  // Resposta ao comentário com um botão de resposta rápida (ex.: "Quero o link"). O toque volta como DM e dispara
  // a automação `automacao_id` (ou a que casar pelo texto do botão). É o que abre a janela de 24h pra sequência.
  quick_reply?: { rotulo: string; automacao_id?: string | null; texto_sem_botao?: string | null } | null;
}

/** Um passo da `sequencia`: `texto` com 1ª linha de título (≤80) e o resto de subtítulo (≤80), botão ≤20 caracteres. */
export interface PassoSequencia {
  apos_min: number; texto: string; botao_rotulo?: string | null; link_url?: string | null; pular_se_segue?: boolean | null;
}

type Gatilho = 'comment' | 'story' | 'dm';

function ligado(): boolean { return igEnv().enabled; }
const pick = <T,>(arr: T[]): T | null => (arr && arr.length ? arr[Math.floor(Math.random() * arr.length)] : null);

/** minúsculas + sem acento — "orçamento" e "orcamento" viram a mesma coisa. */
const ACENTOS = new RegExp('[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']', 'g');
const norm = (s: string): string => (s || '').toLowerCase().normalize('NFD').replace(ACENTOS, '').trim();

/**
 * A expressão aparece como palavra/expressão INTEIRA no texto (os dois já normalizados)? "valor" não casa "valorizar",
 * "quero" não casa "querosene". Usado nas linhas `interesse` e em `palavras_excluir` (as linhas antigas seguem por trecho).
 */
function temExpr(t: string, expr: string): boolean {
  const e = norm(expr);
  if (!e) return false;
  const re = new RegExp('(^|[^a-z0-9])' + e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') + '(?![a-z0-9])');
  return re.test(t);
}
const excluiu = (t: string, excluir?: string[] | null): boolean => !!excluir?.length && excluir.some(x => temExpr(t, x));

/** A linha usa algum recurso novo (multiconta, 02/12/2026)? Só estas linhas passam pelas travas novas na conta padrão. */
const fluxoNovo = (a: Automation): boolean => !!(
  a.sequencia?.length || Number(a.intervalo_dm_horas) > 0 || a.quick_reply?.rotulo || a.match_tipo === 'interesse' || a.palavras_excluir?.length);
/** Travas novas (card único, opt-out, hostil na DM, pessoa no payload): sempre em conta de fora; na padrão, só em linha de fluxo novo. */
const usaNovo = (conta: IgConta, a: Automation): boolean => !conta.padrao || fluxoNovo(a);

// Em ANÚNCIO não existe mais lista: todo comentário cai na rede de segurança.
// A lista larga que ficava aqui (SINAIS_INTERESSE) deixava passar justamente o
// lead mais quente — "Aqui tem o ponto. Aluguel. E como faço para ter
// viabilidade?" não casa com nenhuma das palavras dela.
// Em post ORGÂNICO a régua é mais dura — ali passa piada, elogio e conversa de
// amigo, e "quanto tempo demorou isso?" não é pedido de orçamento. Só entra
// quem pede preço, contato ou diz que quer. (05/08: as regras da Meta, que
// respondiam comentário no orgânico também, foram desligadas — a rede de
// segurança passou a cobrir esse chão, senão o comentário ficava órfão.)
const SINAIS_FORTES = [
  'interess', 'quanto custa', 'quanto fica', 'quanto sai', 'custa', 'preco', 'valor',
  'orcament', 'informac', 'como funciona', 'saber mais', 'quero', 'gostaria',
  'me chama', 'whats', 'zap', 'contato', 'simula', 'financia', 'parcel',
  'a vista', 'desconto', 'disponi', 'instala',
];

const RE_TELEFONE = /(?:\+?55)?\s*\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4}/;
const telefoneDe = (texto: string): string | null => {
  const m = (texto || '').match(RE_TELEFONE);
  if (!m) return null;
  const digits = m[0].replace(/\D/g, '');
  return digits.length >= 10 ? digits : null;
};

/**
 * Tipos `palavra` e `palavra_pergunta` (NEXUS, 04/12/2026): palavra/expressão inteira, mas a borda só é exigida do lado
 * em que o termo é letra/número ("r$" casa "R$ 50" e "r$50"). Espaços do termo viram `\s+`. Não substitui o `temExpr`.
 */
function temPalavra(t: string, kw: string): boolean {
  const e = norm(kw);
  if (!e) return false;
  const esq = /^[a-z0-9]/.test(e) ? '(^|[^a-z0-9])' : '';
  const dir = /[a-z0-9]$/.test(e) ? '(?![a-z0-9])' : '';
  return new RegExp(esq + e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') + dir).test(t);
}

/** 3 ou mais letras iguais seguidas viram 1 ("queroooo" → "quero"). Só linhas de outra conta (conta_ig_id preenchido). */
const semRepeticao = (t: string): string => t.replace(/([a-z])\1{2,}/g, '$1');

/** Palpite de valor ("uns 80 mil", "R$ 50", "2026", "1.500"): sem "?" não é pergunta de preço. Recebe o texto normalizado. */
const RE_VALOR = [/\d[\d.,]*\s*(mil|k)\b/, /r\$\s*\d/, /\d{4,}/, /\d{1,3}\.\d{3}/];

/** Casou? E com que especificidade (tamanho da palavra que casou — pro desempate). */
function matchKeyword(text: string, kws: string[], tipo: string, excluir?: string[] | null, interesseIa?: boolean, outraConta?: boolean): { ok: boolean; peso: number } {
  const tn = norm(text);
  // Linha de outra conta ignora letra repetida ("queroooo"); o texto sem a colagem também vale para o excluir.
  const t = outraConta ? semRepeticao(tn) : tn;
  // "nao quero" não pode casar a automação de "quero". Mesma normalização do match (minúsculas, sem acento).
  if (excluiu(t, excluir) || (t !== tn && excluiu(tn, excluir))) return { ok: false, peso: 0 };
  if (tipo === 'qualquer') return { ok: true, peso: 0 };
  const lista = (kws || []).map(norm).filter(Boolean);
  // INTERESSE: exclusão já passou (acima); palavra da lista casa sem IA (atalho barato); o resto é da IA, que o
  // chamador já consultou UMA vez e passa o veredito em `interesseIa` (esta função continua síncrona).
  if (tipo === 'interesse') {
    let peso = 0;
    for (const k of lista) if (temExpr(t, k) && k.length > peso) peso = k.length;
    return peso > 0 ? { ok: true, peso } : { ok: !!interesseIa, peso: 0 };
  }
  if (tipo === 'palavra' || tipo === 'palavra_pergunta') {
    if (tipo === 'palavra_pergunta') {
      if ((text || '').trim().length > 140) return { ok: false, peso: 0 };
      // Palpite = sem "?" e sem palavra de pergunta, com número de valor. Telefone sai antes (não é valor).
      const semTel = t.replace(new RegExp(RE_TELEFONE.source, 'g'), ' ');
      const perguntou = t.includes('?') || ['qual', 'quanto', 'qto', 'qnt'].some(q => temExpr(t, q));
      if (!perguntou && RE_VALOR.some(re => re.test(semTel))) return { ok: false, peso: 0 };
    }
    const inteira = soPalavras(t);
    let peso = 0;
    for (const k of lista) {
      const casou = k.startsWith('=') ? (!!soPalavras(k.slice(1)) && inteira === soPalavras(k.slice(1))) : temPalavra(t, k);
      if (casou && k.length > peso) peso = k.length;
    }
    return { ok: peso > 0, peso };
  }
  if (!lista.length) return { ok: false, peso: 0 };
  if (tipo === 'exato') return { ok: lista.includes(t), peso: t.length };
  let peso = 0;
  for (const k of lista) if (t.includes(k) && k.length > peso) peso = k.length;
  return { ok: peso > 0, peso };
}

/** As automações ativas. Exportada porque o Facebook (fbComentarios) roteia
 *  comentário pelas MESMAS regras — é o mesmo funil, só muda a rede social. */
export async function loadAutomations(conta?: IgConta): Promise<Automation[]> {
  const { data } = await supabaseGerador.from('ig_automations').select('*').eq('ativo', true);
  // Separação por conta, em JS (a leitura do banco é a mesma de sempre). Conta padrão: linhas sem dono ou com o
  // ig_user_id dela. Outra conta: SÓ as linhas dela. Sem conta (Facebook): só as sem dono.
  // Sem conta (Facebook, menu frio) vale como a conta padrão: sem dono OU dono = ig_user_id da padrão.
  let idPadrao = conta?.padrao ? conta.ig_user_id : '';
  if (!conta) { try { idPadrao = String((await getIgConfig())?.ig_user_id || ''); } catch { idPadrao = ''; } }
  const dono = (a: Automation): string => String(a.conta_ig_id || '').trim();
  const daConta = (a: Automation): boolean =>
    (!conta || conta.padrao) ? (!dono(a) || (!!idPadrao && dono(a) === idPadrao))
    : dono(a) === conta.ig_user_id;
  return ((data as Automation[]) || []).filter(daConta).map(a => ({
    ...a,
    prioridade: Number.isFinite(Number(a.prioridade)) ? Number(a.prioridade) : 100,
    midias: a.midias || [],
    fallback: !!a.fallback,
  }));
}

/** Melhor automação pro texto/mídia — ver regra no cabeçalho. */
function escolher(autos: Automation[], gatilho: Gatilho, texto: string, mediaId?: string | null, adId?: string | null, interesseIa?: boolean): Automation | null {
  let melhor: Automation | null = null;
  let melhorScore = -1;
  for (const a of autos) {
    if (a.fallback) continue;                                   // fallback só entra se nada casar
    if (!a.gatilhos?.[gatilho]) continue;
    const alvos = [a.post_id, ...(a.midias || [])].filter(Boolean) as string[];
    const casaAlvo = alvos.some(x => x === mediaId || x === adId);
    if (alvos.length && !casaAlvo) continue;                    // fixada em OUTRA mídia
    const { ok, peso } = matchKeyword(texto, a.palavras_chave, a.match_tipo, a.palavras_excluir, interesseIa, !!String(a.conta_ig_id || '').trim());
    if (!ok) continue;
    const score = (casaAlvo ? 1_000_000 : 0) + (1000 - Math.min(a.prioridade, 999)) * 1000 + peso;
    if (score > melhorScore) { melhorScore = score; melhor = a; }
  }
  return melhor;
}

/**
 * OUTRA CONTA (NEXUS), comentário (14/12/2026): post com linha fixada nele responde SÓ pelas linhas fixadas nele.
 * Sem isso, um "quero ver" no Reels do kit de mergulho casava a linha geral dos minicarros (lista de interesse,
 * sem mídia) e a pessoa recebia o card dos carros. Post sem linha fixada segue com todas as linhas.
 */
export function soLinhasDaMidia(autos: Automation[], gatilho: Gatilho, mediaId?: string | null, adId?: string | null): Automation[] {
  const fixadas = autos.filter(a => a.gatilhos?.[gatilho]
    && [a.post_id, ...(a.midias || [])].some(x => !!x && (x === mediaId || x === adId)));
  return fixadas.length ? fixadas : autos;
}

/** Linha fixada num post de PRODUTO: tem `produto` e mídia, e serve ao comentário. */
const linhaDeProdutoFixada = (a: Automation): boolean =>
  !!a.produto && !!a.gatilhos?.comment && (!!a.post_id || (a.midias || []).length > 0);

/**
 * OUTRA CONTA (NEXUS), DM (14/12/2026): quem recebeu, nos últimos 7 dias, a resposta de uma linha fixada num post de
 * PRODUTO só ganha linha de DM desse mesmo produto. O card dos carros e as respostas sobre carro (rua, quando chega)
 * não saem para quem veio do kit de mergulho. Sem linha de DM do produto, silêncio: a equipe responde à mão.
 * Lê a reserva por pessoa da própria linha (ig_auto:<linha>:<pessoa>, 7 dias), sem gravar nada.
 */
export async function produtosDaConversa(autos: Automation[], pessoaId: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (const a of autos) {
    if (!linhaDeProdutoFixada(a) || out.has(a.produto!)) continue;
    if (await reservaViva(a, pessoaId, DEDUP_PESSOA_MS)) out.add(a.produto!);
  }
  return out;
}
export function linhasDoProduto(autos: Automation[], produtos: Set<string>): Automation[] {
  if (!produtos.size) return autos;
  return autos.filter(a => !!a.produto && produtos.has(a.produto));
}

/**
 * Decisão completa pra um comentário: qual automação responde (ou nenhuma).
 * Exportada pra ter teste — é a regra que faz lead virar ou não atendimento.
 */
export function decidirComentario(
  autos: Automation[],
  c: { texto: string; mediaId?: string | null; adId?: string | null; ehAnuncio?: boolean; semRede?: boolean },
): Automation | null {
  const direto = escolher(autos, 'comment', c.texto, c.mediaId, c.adId);
  if (direto) return direto;
  // `semRede`: a rede de segurança é só da conta padrão. Outra conta sem automação que case não faz nada.
  const rede = (): Automation | null => (c.semRede ? null : autos.find(x => x.fallback && x.gatilhos?.comment) || null);

  // ANÚNCIO: todo comentário cai na rede, sem exigir palavra de interesse. O
  // clique foi pago e a pessoa está falando embaixo da oferta. A lista de
  // sinais deixava passar exatamente o lead mais quente: "Aqui tem o ponto.
  // Aluguel. E como faço para ter viabilidade?" não casa com nenhuma palavra
  // dela, e ficava sem resposta nenhuma. Quem cai aqui recebe o MENU de
  // produtos, não copy de um produto só — é a rede que pergunta qual é o caso.
  if (c.ehAnuncio) return rede();

  // ORGÂNICO continua na régua apertada. Reel viral carrega piada e discussão
  // ("Acaba com a amazônia kkkk", briga sobre política), e DM de venda embaixo
  // disso é o pior uso desta máquina. Post orgânico que precisa de 100% se
  // resolve FIXANDO a automação na mídia, caminho já provado duas vezes.
  const t = norm(c.texto);
  if (telefoneDe(c.texto) || SINAIS_FORTES.some(k => t.includes(k))) return rede();
  return null;
}

/** A reserva `ig_auto:<automação>:<pessoa>` ainda vale? Só LÊ (não reserva): serve pra não gastar IA à toa. */
async function reservaViva(a: Automation, pessoaId: string, prazoMs: number | null): Promise<boolean> {
  if (!prazoMs) return false;
  try {
    const { data } = await supabase.from('system_state').select('updated_at').eq('key', chaveRespostaPessoaIg(a.id, String(pessoaId))).maybeSingle();
    const quando = data?.updated_at ? new Date(data.updated_at).getTime() : NaN;
    return Number.isFinite(quando) && Date.now() - quando < prazoMs;
  } catch { return false; }
}

/**
 * Linhas `match_tipo = 'interesse'`: o que a lista de palavras não pegou, a IA decide. Chama o classificador no
 * MÁXIMO UMA vez por evento, e só depois do que é barato: a linha tem que servir ao gatilho e à mídia, o texto não
 * pode bater em `palavras_excluir`, e a pessoa não pode já estar segurada pela reserva (7 dias no comentário,
 * `intervalo_dm_horas` na DM). Eco, mid repetido e pausa humana já saíram antes de chegar aqui. IA disse que sim →
 * a linha casa (entre as de interesse, vale a regra de sempre: prioridade e mídia fixada). Falha da IA = false.
 */
async function automacaoPorInteresse(
  autos: Automation[], gatilho: Gatilho, texto: string,
  ctx: { mediaId?: string | null; adId?: string | null; pessoa: string; conta: IgConta; origem: 'comentario' | 'dm'; interesseJa?: boolean },
): Promise<Automation | null> {
  const t = norm(texto);
  const candidatas = autos.filter(a => {
    if (a.match_tipo !== 'interesse' || a.fallback || !a.gatilhos?.[gatilho]) return false;
    const alvos = [a.post_id, ...(a.midias || [])].filter(Boolean) as string[];
    if (alvos.length && !alvos.some(x => x === ctx.mediaId || x === ctx.adId)) return false;    // fixada em OUTRA mídia
    if (excluiu(t, a.palavras_excluir)) return false;                                            // exclusão vence a IA
    return true;
  });
  if (!candidatas.length) return null;
  // Outra conta (NEXUS): a IA só pega o que sobra de verdade — texto curto demais ("top demais"), @menções e link não gastam IA.
  if (!ctx.conta.padrao) {
    if ((texto || '').length >= 400) return null;
    const semMencao = (texto || '').replace(/@\S+/g, ' ').replace(/https?:\/\/\S+|www\.\S+/gi, ' ');
    const palavrasComLetra = soPalavras(semMencao).split(' ').filter(w => /[a-z]/.test(w));
    // 4 palavras ou mais, ou uma pergunta curta ("tem em Uberlândia?"): 2 palavras com "?".
    if (!(palavrasComLetra.length >= 4 || (texto.includes('?') && palavrasComLetra.length >= 2))) return null;
  }
  const livres: Automation[] = [];
  for (const a of candidatas) {
    const prazo = ctx.origem === 'comentario' ? DEDUP_PESSOA_MS
      : Number(a.intervalo_dm_horas) > 0 ? Number(a.intervalo_dm_horas) * 3600 * 1000 : null;
    if (!(await reservaViva(a, ctx.pessoa, prazo))) livres.push(a);
  }
  if (!livres.length) return null;
  // `interesseJa`: com IG_CLASSES_ON o handleComment já classificou o comentário (uma chamada só); não classifica de novo.
  const sim = ctx.interesseJa !== undefined ? ctx.interesseJa : await classificarInteresse({
    texto, origem: ctx.origem, conta: ctx.conta.ig_user_id, padrao: ctx.conta.padrao,
    contexto: livres.map(a => a.ia_contexto).find(c => c && c.trim()) || null,
  });
  return sim ? escolher(livres, gatilho, texto, ctx.mediaId, ctx.adId, true) : null;
}

async function jaVisto(ref: string): Promise<boolean> {
  if (!ref) return false;
  const { data } = await supabase.from('ig_events').select('id').eq('ref', ref).limit(1);
  return !!(data && data.length);
}
async function logEvent(tipo: string, ref: string | null, raw: any): Promise<void> {
  await supabase.from('ig_events').insert({ tipo, ref, raw });
}
async function upsertContact(igUserId: string, username: string | null, automationId: string | null, reply: boolean): Promise<void> {
  const patch: any = { ig_user_id: igUserId, updated_at: new Date().toISOString() };
  if (username) patch.username = username;
  if (automationId) patch.last_automation_id = automationId;
  if (reply) patch.last_reply_at = new Date().toISOString();
  await supabase.from('ig_contacts').upsert(patch, { onConflict: 'ig_user_id' });
}
/** O que vai na coluna `conta_ig_id` da fila: nulo para a conta padrão (não mexe nas linhas e consultas antigas). */
const contaIgDaFila = (conta: IgConta): string | null => (conta.padrao ? null : conta.ig_user_id);

async function enqueue(
  item: { tipo: string; automation_id: string | null; recipient: string; payload: any; needs_window: boolean; enviar_apos?: string },
  contaIgId: string | null = null,
): Promise<void> {
  await supabase.from('ig_queue').insert({
    tipo: item.tipo, automation_id: item.automation_id, recipient: item.recipient,
    payload: item.payload, needs_window: item.needs_window, enviar_apos: item.enviar_apos || new Date().toISOString(),
    // Só grava a coluna nova quando há conta de fora: a conta padrão insere exatamente o que sempre inseriu.
    ...(contaIgId ? { conta_ig_id: contaIgId } : {}),
  });
}

/** Aceita o objeto de conta ou, como antes, só o ig_user_id (chamadas antigas e testes): vira a conta padrão. */
function paraConta(x?: IgConta | string | null): IgConta {
  if (x && typeof x === 'object') return x;
  return { id: 1, ig_user_id: String(x || ''), padrao: true, pausa_humano_horas: null };
}

// ── ESTADO DO PORTEIRO (ig_contacts, projeto MAIN) ────────────────────────────
async function lerGate(igUserId: string): Promise<GateEstado | null> {
  const { data } = await supabase.from('ig_contacts')
    .select('gate_etapa, gate_automation_id, gate_em, gate_liberado_em')
    .eq('ig_user_id', igUserId).maybeSingle();
  return (data as GateEstado) || null;
}
// gate_liberado_em NUNCA é limpo aqui: quem já seguiu não passa pelo porteiro de
// novo, e quem decide isso é `acaoNaAbertura` antes de chegar nesta função.
async function abrirGate(igUserId: string, automationId: string): Promise<void> {
  const agora = new Date().toISOString();
  await supabase.from('ig_contacts')
    .update({ gate_etapa: 'seguir', gate_automation_id: automationId, gate_em: agora, updated_at: agora })
    .eq('ig_user_id', igUserId);
}
/** Automação saiu do ar no meio do fluxo — solta a pessoa em vez de prender. */
async function limparGate(igUserId: string): Promise<void> {
  await supabase.from('ig_contacts')
    .update({ gate_etapa: null, gate_automation_id: null, gate_em: null, updated_at: new Date().toISOString() })
    .eq('ig_user_id', igUserId);
}
/**
 * Avança a etapa SÓ se ninguém avançou antes. Dois toques no mesmo botão chegam
 * como duas mensagens (mids diferentes, então `jaVisto` não pega) e as duas leem
 * a mesma etapa — sem esta trava a pessoa recebe o mesmo texto duas vezes, que é
 * exatamente o bug que apareceu no print do ManyChat.
 */
async function claimGate(igUserId: string, de: GateEtapa, acao: GateAcao): Promise<boolean> {
  const agora = new Date().toISOString();
  const patch: any = { gate_etapa: etapaDepois(acao), gate_em: agora, updated_at: agora };
  if (acao === 'entregar') patch.gate_liberado_em = agora;   // seguiu: nunca pedir de novo
  const { data } = await supabase.from('ig_contacts').update(patch)
    .eq('ig_user_id', igUserId).eq('gate_etapa', de).select('ig_user_id');
  return !!(data && data.length);
}

// Card com botão só cabe em 80+80 caracteres (limite do Instagram). Copy maior
// que isso vira texto puro em vez de sair cortada no meio da frase.
const CARD_MAX = 160;

export function welcomePayload(a: Automation): any {
  const text = a.dm_boas_vindas || 'Oi! Aqui está o que você pediu:';

  // MENU DE BOTÕES. O Menu e a rede de segurança não têm UM destino, têm três:
  // pegam quem demonstrou interesse sem dizer de qual produto. Até aqui pediam
  // pra pessoa DIGITAR "SOLAR", "ELETROPOSTO" ou "BIKE", que é um toque a mais,
  // e quem não responde nunca chega a lugar nenhum. Com os botões ela escolhe e
  // vai direto. A Meta aceita até 3 num card.
  // Mais de três destinos: carrossel, um cartão por grupo. O `text` da automação
  // não é usado aqui — cada cartão traz o próprio título, senão o primeiro ficaria
  // com dois cabeçalhos e os outros sem nenhum.
  const cartoes = (a.cartoes || [])
    .map(c => ({ ...c, botoes: (c.botoes || []).filter(b => b && b.url && b.titulo) }))
    .filter(c => c && c.titulo && c.botoes.length);
  if (cartoes.length) {
    return {
      cards: cartoes.map(c => ({
        title: c.titulo,
        ...(c.subtitulo ? { subtitle: c.subtitulo } : {}),
        buttons: c.botoes.slice(0, 3).map(b => ({ url: b.url, title: b.titulo })),
      })),
    };
  }

  const lista = (a.botoes || []).filter(b => b && b.url && b.titulo);
  if (lista.length && text.length <= CARD_MAX) {
    return { text, buttons: lista.slice(0, 3).map(b => ({ url: b.url, title: b.titulo })) };
  }
  // Automação com rótulo de botão preenchido no painel entrega um CARD: a
  // pessoa toca e vai direto pro link, sem copiar URL. É o caso da bike, onde
  // a negociação é na hora e cada toque a menos conta.
  if (a.link_url && a.botao_rotulo && text.length <= CARD_MAX) {
    // No card não cabe convite: título e subtítulo somam 160 caracteres.
    return { text, button: { url: a.link_url, title: a.botao_rotulo } };
  }
  // Sem rótulo (ou copy longa): texto puro com o link embutido — o Instagram
  // deixa o link clicável do mesmo jeito.
  if (!a.link_url) return { text };
  // Link limpo, sem pedir nada em troca (decisão do dono, 05/08: "não estamos
  // dando nada em troca"). O "me segue" foi pro lembrete de 1h, depois que a
  // pessoa já recebeu o que pediu.
  return { text: text + '\n\n' + a.link_url };
}
function enqueueReminderIfAny(a: Automation, recipient: string, conta?: IgConta): Promise<void> | null {
  if (!a.lembrete_texto) return null;
  const apos = new Date(Date.now() + (Number(a.lembrete_horas) || 24) * 3600 * 1000).toISOString();
  const payload: any = { text: a.lembrete_texto };
  // O texto do lembrete costuma trazer o link cru. Quem não passou pelo porteiro
  // recebe o nudge no lugar (a troca é feita na drenagem, com o estado na mão).
  // O porteiro é só da conta padrão: nas outras o lembrete sai como foi escrito.
  if ((!conta || conta.padrao) && gateAtivo(a)) payload.gate_nudge = nudgeGate(a);
  return enqueue({ tipo: 'followup', automation_id: a.id, recipient, payload, needs_window: true, enviar_apos: apos }, conta ? contaIgDaFila(conta) : null);
}

/**
 * Reserva ATÔMICA da resposta a esta pessoa nesta automação. Devolve true se pode responder, false se já
 * respondemos há menos de 7 dias (aí não sai nada: nem DM, nem resposta pública).
 *
 * Mecanismo: INSERT em `system_state` com chave única (o que o `ig_sent:` já usa). Dois comentários simultâneos
 * da mesma pessoa: um insere, o outro leva 23505. Reserva velha (7 dias ou mais) é retomada com UPDATE
 * condicionado ao `updated_at` lido, então só um dos concorrentes ganha. Erro de banco que não seja duplicidade
 * deixa passar (e loga): o dedup por comentário continua valendo, e perder a resposta ao lead é pior.
 * (O dedup do lembrete de 1h, um SELECT na fila, não serve aqui: não é atômico e não tem validade.)
 */
export async function reservarRespostaPessoa(automationId: string, pessoaId: string, prazoMs: number = DEDUP_PESSOA_MS): Promise<boolean> {
  const chave = chaveRespostaPessoaIg(automationId, pessoaId);
  const agora = new Date();
  try {
    const { error } = await supabase.from('system_state').insert({ key: chave, value: agora.toISOString(), updated_at: agora.toISOString() });
    if (!error) return true;
    if ((error as { code?: string }).code !== '23505') {
      logger.error('ig', 'reserva por pessoa falhou (segue sem trava)', error);
      return true;
    }
    const { data: atual } = await supabase.from('system_state').select('updated_at').eq('key', chave).maybeSingle();
    const quando = atual?.updated_at ? new Date(atual.updated_at).getTime() : NaN;
    if (!Number.isFinite(quando)) return false;                     // existe mas sem data legível: trata como reserva viva
    if (agora.getTime() - quando < prazoMs) return false;
    // Venceu: só um concorrente retoma (o UPDATE só casa se ninguém mexeu na linha desde a leitura).
    const { data: retomada } = await supabase.from('system_state')
      .update({ value: agora.toISOString(), updated_at: agora.toISOString() })
      .eq('key', chave).eq('updated_at', atual!.updated_at).select('key');
    return !!(retomada && retomada.length);
  } catch (err) {
    logger.error('ig', 'reserva por pessoa falhou (segue sem trava)', err);
    return true;
  }
}

/** Reserva ATÔMICA de uma chave de system_state por um prazo (mesmo mecanismo da reserva por pessoa). true = reservou. */
async function reservarChave(chave: string, prazoMs: number): Promise<boolean> {
  const agora = new Date();
  try {
    const { error } = await supabase.from('system_state').insert({ key: chave, value: agora.toISOString(), updated_at: agora.toISOString() });
    if (!error) return true;
    if ((error as { code?: string }).code !== '23505') { logger.error('ig', 'reserva de chave falhou (segue sem trava)', error); return true; }
    const { data: atual } = await supabase.from('system_state').select('updated_at').eq('key', chave).maybeSingle();
    const quando = atual?.updated_at ? new Date(atual.updated_at).getTime() : NaN;
    if (!Number.isFinite(quando)) return false;
    if (agora.getTime() - quando < prazoMs) return false;
    const { data: retomada } = await supabase.from('system_state')
      .update({ value: agora.toISOString(), updated_at: agora.toISOString() })
      .eq('key', chave).eq('updated_at', atual!.updated_at).select('key');
    return !!(retomada && retomada.length);
  } catch (err) { logger.error('ig', 'reserva de chave falhou (segue sem trava)', err); return true; }
}
async function chaveViva(chave: string, prazoMs: number): Promise<boolean> {
  try {
    const { data } = await supabase.from('system_state').select('updated_at').eq('key', chave).maybeSingle();
    const quando = data?.updated_at ? new Date(data.updated_at).getTime() : NaN;
    return Number.isFinite(quando) && Date.now() - quando < prazoMs;
  } catch { return false; }
}
async function soltarChave(chave: string | null | undefined): Promise<void> {
  if (!chave) return;
  try { await supabase.from('system_state').delete().eq('key', chave); } catch (err) { logger.error('ig', 'soltar chave falhou', err); }
}

/** Card de link ou sequência: UM por pessoa e conta a cada 72 h, seja qual for a automação que mandou. */
const TRAVA_CARD_MS = 72 * 3600 * 1000;
const chaveCard = (conta: IgConta, pessoaId: string): string => `ig_card:${conta.ig_user_id}:${pessoaId}`;
/** Sequência: UMA por pessoa e conta a cada 7 dias (e nunca com passo pendente). */
const chaveSeq = (conta: IgConta, pessoaId: string): string => `ig_seq:${conta.ig_user_id}:${pessoaId}`;
/** O corpo da mensagem leva card de link (botão, botões ou carrossel)? */
const temCard = (p: any): boolean => !!(p?.button?.url || p?.buttons?.length || p?.cards?.length);

/** Saída: a pessoa pediu pra parar. 30 dias sem card nem sequência. `palavras_excluir` NÃO grava opt-out (só impede a linha de casar). */
const OPTOUT_MS = 30 * 24 * 3600 * 1000;
const chaveOptout = (conta: IgConta, pessoaId: string): string => `ig_optout:${conta.ig_user_id}:${pessoaId}`;
/** A mensagem INTEIRA (normalizada) tem que ser uma destas: "Para quando chega?" ou "Chega quando?" são perguntas normais. */
const PARAR_EXATO = new Set(['para', 'pare', 'stop', 'sair', 'chega', 'nao quero', 'nao quero mais', 'nao tenho interesse', 'sem interesse', 'cancelar', 'descadastrar']);
/** Ou conter um destes pedidos explícitos. */
const PARAR_CONTEM = ['de me mandar', 'de mandar mensagem', 'para de mandar', 'pare de mandar', 'nao me mande', 'nao mande mais'];
/** minúsculas, sem acento, sem pontuação nem emoji, espaços colapsados. */
const soPalavras = (s: string): string => norm(s).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
function pedeParar(texto: string): boolean {
  const n = soPalavras(texto);
  if (!n) return false;
  return PARAR_EXATO.has(n) || PARAR_CONTEM.some(x => temExpr(n, x));
}
/** Palavras de quem só está confirmando ("já fiz", "ok obrigado"). Mensagem feita SÓ delas não ganha card na outra conta. */
const CONFIRMACAO = new Set(['sim', 'ja', 'fiz', 'feito', 'ok', 'okay', 'blz', 'beleza', 'obrigado', 'obrigada', 'obg', 'brigado', 'brigada',
  'valeu', 'vlw', 'certo', 'ta', 'to', 'bom', 'show', 'top', 'joia', 'cadastrei', 'cadastrado', 'cadastrada', 'cadastro', 'me', 'o', 'meu',
  'eu', 'acredito', 'acho', 'que', 'sigo', 'segui', 'seguindo', 'estou', 'sou', 'muito', 'mt', 'mto', 'de', 'nada', 'perfeito', 'otimo',
  'legal', 'massa', 'pronto', 'isso']);
function soConfirmacao(texto: string): boolean {
  const n = semRepeticao(soPalavras(texto));
  if (!n) return false;                       // só emoji: segue o fluxo de hoje
  const ws = n.split(' ');
  return ws.length <= 8 && ws.every(w => CONFIRMACAO.has(w));
}
/** Detecta o pedido de parar e grava o opt-out. true = é pedido de parar (o fluxo PARA ali, sem resposta). */
async function registrarOptout(conta: IgConta, _autos: Automation[], texto: string, pessoaId: string, mid: string | null): Promise<boolean> {
  if (!pedeParar(texto)) return false;
  const agora = new Date().toISOString();
  try {
    await supabase.from('system_state').upsert({ key: chaveOptout(conta, pessoaId), value: agora, updated_at: agora }, { onConflict: 'key' });
    await logEvent('optout', mid, { conta: conta.ig_user_id, pessoa: pessoaId });
  } catch (err) { logger.error('ig', 'gravar opt-out falhou', err); }
  return true;
}
const optoutAtivo = (conta: IgConta, pessoaId: string): Promise<boolean> => chaveViva(chaveOptout(conta, pessoaId), OPTOUT_MS);

/**
 * Janela de 24h POR CONTA E PESSOA. Conta padrão: `ig_contacts.last_reply_at`, como sempre. Outra conta:
 * `ig_janela:<conta>:<pessoa>` em system_state (o ig_contacts é por pessoa só; a janela da NEXUS não pode valer pra IO).
 */
const chaveJanela = (conta: IgConta, pessoaId: string): string => `ig_janela:${conta.ig_user_id}:${pessoaId}`;
async function abrirJanela(conta: IgConta, pessoaId: string): Promise<void> {
  const agora = new Date().toISOString();
  await supabase.from('system_state').upsert({ key: chaveJanela(conta, pessoaId), value: agora, updated_at: agora }, { onConflict: 'key' });
}

/**
 * `intervalo_dm_horas` da automação: reserva `ig_auto:<automação>:<pessoa>` pelo prazo dela, antes de enfileirar a DM.
 * null = a automação não tem intervalo (nada é reservado, como sempre); string = reservou (a chave, pra soltar se a
 * DM falhar); false = já respondemos dentro do prazo, não envia.
 */
async function reservarPorIntervalo(a: Automation, pessoaId: string): Promise<string | null | false> {
  const horas = Number(a.intervalo_dm_horas);
  if (!Number.isFinite(horas) || horas <= 0) return null;
  const ok = await reservarRespostaPessoa(a.id, String(pessoaId), horas * 3600 * 1000);
  return ok ? chaveRespostaPessoaIg(a.id, String(pessoaId)) : false;
}

/**
 * `sequencia` da automação, parte 1: o que a PRIMEIRA mensagem leva no payload (`seq_agendar`). Os passos só entram
 * na fila quando essa mensagem SAI (agendarSequencia, na drenagem), pelo mesmo caminho do lembrete de 1h: o relógio
 * de "+5 min" e "+30 min" começa no envio confirmado, não no comentário. Sem `sequencia`, devolve undefined e o
 * payload fica exatamente como era. `para` = o id da pessoa (no comentário, o `from.id` do autor, que é o destino
 * de DM que o lembrete já usava; o destino do private_reply na fila é o comment_id).
 */
function payloadSequencia(a: Automation, pessoaId: string): { seq_agendar: { para: string; passos: PassoSequencia[] } } | Record<string, never> {
  const passos = (Array.isArray(a.sequencia) ? a.sequencia : []).filter(p =>
    String(p?.texto || '').trim() && Number.isFinite(Number(p?.apos_min)) && Number(p.apos_min) >= 0);
  return passos.length ? { seq_agendar: { para: String(pessoaId), passos } } : {};
}

/**
 * Parte 2 (drenagem): a primeira mensagem saiu, agora entram os passos como `followup` com `enviar_apos` e
 * `needs_window = true`, igual ao followup_1h. Na hora de enviar, o drain confere a janela de 24h (o que já fazia),
 * a pausa humana e, se o passo pede, se a pessoa já segue.
 */
async function agendarSequencia(
  automationId: string | null,
  seq: { para: string; passos: PassoSequencia[] },
  conta: IgConta,
): Promise<void> {
  const contaIgId = contaIgDaFila(conta);
  // Uma sequência por pessoa e conta: nada de agendar de novo com passo pendente ou reserva de 7 dias viva.
  const { data: pend } = await supabase.from('ig_queue').select('id, payload, conta_ig_id').eq('tipo', 'followup').eq('status', 'pending').eq('recipient', seq.para);
  if ((pend as any[] | null)?.some(r => r?.payload?.seq && (r.conta_ig_id || null) === contaIgId)) return;
  if (!(await reservarChave(chaveSeq(conta, seq.para), DEDUP_PESSOA_MS))) return;
  const base = Date.now();
  for (let i = 0; i < seq.passos.length; i++) {
    const p = seq.passos[i];
    const link = String(p.link_url || '').trim();
    const rotulo = String(p.botao_rotulo || '').trim();
    await enqueue({
      tipo: 'followup', automation_id: automationId, recipient: seq.para, needs_window: true,
      enviar_apos: new Date(base + Number(p.apos_min) * 60 * 1000).toISOString(),
      payload: {
        text: String(p.texto).trim(),
        ...(link && rotulo ? { button: { url: link, title: rotulo } } : {}),
        seq: { passo: i, pular_se_segue: !!p.pular_se_segue },
      },
    }, contaIgId);
  }
}

/** Marca do botão de resposta rápida: o toque volta como DM com `quick_reply.payload = IG_AUTO:<id da automação>`. */
const PREFIXO_TOQUE = 'IG_AUTO:';

/** A automação que o TOQUE num quick reply escolheu, pelo id no payload (null = roteamento normal, por texto). */
function automacaoDoToque(autos: Automation[], m: any): Automation | null {
  const pl = String(m?.message?.quick_reply?.payload || '');
  if (!pl.startsWith(PREFIXO_TOQUE)) return null;
  const id = pl.slice(PREFIXO_TOQUE.length);
  return autos.find(x => x.id === id && x.gatilhos?.dm) || null;
}

/** DM do comentário: com `quick_reply` na linha sai o texto + o botão de resposta; sem, o payload de sempre. */
function payloadDoComentario(a: Automation): any {
  const rotulo = String(a.quick_reply?.rotulo || '').trim();
  if (!rotulo) return welcomePayload(a);
  const alvo = a.quick_reply?.automacao_id;
  return {
    text: a.dm_boas_vindas || 'Oi! Quer receber o link?',
    quick_replies: [{ title: rotulo, payload: alvo ? PREFIXO_TOQUE + alvo : rotulo }],
    // Se a Meta recusar o botão, sai ESTE texto (nunca "toque no botão" sem botão). A resposta digitada cai na linha de DM da conta.
    texto_sem_botao: String(a.quick_reply?.texto_sem_botao || '').trim() || 'Responda QUERO aqui que eu te mando o link.',
  };
}

// ── PAUSA QUANDO A EQUIPE RESPONDE À MÃO (só contas com `pausa_humano_horas`) ──────────────────────
const chaveHumano = (conta: IgConta, pessoaId: string): string => `ig_humano:${conta.ig_user_id}:${pessoaId}`;
const JANELA_CORRIDA_MS = 3 * 60 * 1000;

/**
 * Chegou um ECO (mensagem que saiu da nossa conta). Se não foi o robô, foi a equipe: grava `ig_humano:<conta>:<pessoa>`
 * e o robô se cala com essa pessoa pelo prazo da conta. É do robô quando o `mid` está em ig_queue.message_id, ou
 * quando há envio dessa conta pra essa pessoa nos últimos 3 min (o eco chega antes de o message_id ser gravado).
 * Comentário não passa por aqui: continua respondendo.
 */
async function registrarEcoHumano(conta: IgConta, m: any): Promise<void> {
  const pessoa = m?.recipient?.id ? String(m.recipient.id) : '';
  if (!pessoa) return;
  const mid = m?.message?.mid;
  try {
    if (mid) {
      const { data } = await supabase.from('ig_queue').select('id').eq('message_id', mid).limit(1);
      if (data && data.length) return;                                  // é do robô (item da fila)
      // Envio direto (prospecção, resposta avulsa): todo sendMessage grava o message_id no livro curto de 1 h.
      if (await chaveViva(chaveMidRobo(String(mid)), 3600 * 1000)) return;
    }
    const desde = new Date(Date.now() - JANELA_CORRIDA_MS).toISOString();
    const contaIg = contaIgDaFila(conta);
    const recentes = () => {
      const q = supabase.from('ig_queue').select('id').in('status', ['sending', 'sent', 'incerto']).gte('claimed_at', desde);
      return contaIg ? q.eq('conta_ig_id', contaIg) : q.is('conta_ig_id', null);
    };
    const r1 = await recentes().eq('recipient', pessoa).limit(1);
    if (r1.data && r1.data.length) return;
    // DM em resposta a comentário: o destino na fila é o comment_id, e a pessoa vai em payload.pessoa.
    const r2 = await recentes().eq('payload->>pessoa', pessoa).limit(1);
    if (r2.data && r2.data.length) return;
    const agora = new Date().toISOString();
    await supabase.from('system_state').upsert({ key: chaveHumano(conta, pessoa), value: agora, updated_at: agora }, { onConflict: 'key' });
    await logEvent('humano_respondeu', null, { conta: conta.ig_user_id, pessoa, mid: mid || null });
  } catch (err) {
    logger.error('ig', 'registrar resposta humana falhou', err);
  }
}

/** A equipe respondeu esta pessoa dentro do prazo da conta? Erro de leitura = não pausa (perder o lead é pior). */
async function humanoAtivo(conta: IgConta, pessoaId: string): Promise<boolean> {
  if (!conta.pausa_humano_horas) return false;
  try {
    const { data } = await supabase.from('system_state').select('updated_at').eq('key', chaveHumano(conta, pessoaId)).maybeSingle();
    const quando = data?.updated_at ? new Date(data.updated_at).getTime() : NaN;
    return Number.isFinite(quando) && Date.now() - quando < conta.pausa_humano_horas * 3600 * 1000;
  } catch { return false; }
}

/**
 * Roteamento do comentário POR CLASSE (só com IG_CLASSES_ON=true). A classe vem ANTES de qualquer automação: nem a
 * palavra solta ("quero"), nem a automação fixada em post, nem a rede de anúncio mandam DM sem a classe `interesse`.
 *   • lista fixa do igHostil bateu: a IA decide. reclamação = avisa, não esconde; hater = tratarHostil; falha ou
 *     dúvida = NÃO esconde, fica pendente e avisa.
 *   • hater / reclamação / pergunta: ramos de igComentarioClasses; conversa e confiança baixa = silêncio.
 *   • IA falhou (sem chave, teto, timeout…): silêncio, salvo palavra de interesse de linha por palavra (nunca `qualquer`)
 *     sem palavra de `palavras_excluir`; aí segue o fluxo de interesse de hoje.
 *   • exclusão padrão de reclamação ("dinheiro de volta"…) cala qualquer rota de DM de venda.
 */
async function comentarioPorClasse(p: {
  conta: IgConta; cc: ComentarioCtx; autos: Automation[]; hostil: { hostil: boolean; tipo?: string; termo?: string };
  hostilCtx: (h: { tipo?: string; termo?: string }) => Parameters<typeof tratarHostil>[0];
  mediaId: string | null; adId: string | null; ehAnuncio: boolean;
}): Promise<{ fim: true } | { fim: false; a: Automation | null }> {
  const { conta, cc, autos, hostil, mediaId, adId } = p;
  const text = cc.texto;
  const contexto = autos.map(x => x.ia_contexto).find(c => c && c.trim()) || null;
  const r = await classificarClasse({ texto: text, origem: 'comentario', conta: conta.ig_user_id, contexto });
  const ramo = decidirRamo(r, hostil.hostil);
  const motivoLista = `lista:${hostil.tipo}${hostil.termo ? ':' + hostil.termo : ''}`;
  const fim = { fim: true } as const;

  if (ramo === 'hater') {
    const escondido = await tratarHostil(p.hostilCtx(hostil.hostil ? hostil : { tipo: 'hater_ia', termo: r.motivo }));
    await registrarHater(cc, hostil.hostil ? motivoLista : `ia:${r.motivo}`, escondido);
    await registrarClasse(cc, r, ramo, false);
    return fim;
  }
  if (ramo === 'reclamacao' || ramo === 'pergunta' || ramo === 'pergunta_pendente' || ramo === 'pendente_hostil' || ramo === 'interesse_incerto') {
    const d: Desfecho = ramo === 'pergunta' ? await tratarPergunta(cc, contexto)
      : ramo === 'pergunta_pendente' ? await tratarPerguntaPendente(cc)
      : ramo === 'reclamacao' ? await tratarReclamacao(cc)
      : ramo === 'interesse_incerto' ? await tratarInteresseIncerto() : await tratarOfensivoOuReclamacao(cc);
    await registrarClasse(cc, r, ramo, d.pendente, d.avisado);
    return fim;
  }

  await registrarClasse(cc, r, ramo, false);
  if (excluiu(norm(text), EXCLUSAO_PADRAO_RECLAMACAO)) return fim;
  if (ramo === 'falha') {
    // Só a palavra de interesse de linha por palavra (as `qualquer` e a rede de anúncio ficam de fora).
    const a = escolher(autos.filter(x => x.match_tipo !== 'qualquer'), 'comment', text, mediaId, adId);
    return a ? { fim: false, a } : fim;
  }
  if (ramo !== 'interesse') return fim;                                      // conversa: silêncio
  const a = escolher(autos, 'comment', text, mediaId, adId)
    || await automacaoPorInteresse(autos, 'comment', text, { mediaId, adId, pessoa: cc.fromId, conta, origem: 'comentario', interesseJa: true })
    || decidirComentario(autos, { texto: text, mediaId, adId, ehAnuncio: p.ehAnuncio, semRede: !conta.padrao });
  return a ? { fim: false, a } : fim;
}

// ── COMENTÁRIO ────────────────────────────────────────────────────────────────
export async function handleComment(value: any, contaOuId?: IgConta | string): Promise<void> {
  const conta = paraConta(contaOuId);
  const ownIgId = conta.ig_user_id;
  const commentId = value?.id;
  const text = value?.text || '';
  const fromId = value?.from?.id;
  const username = value?.from?.username || null;
  const mediaId = value?.media?.id || value?.media_id || null;
  const adId = value?.media?.ad_id || null;
  const ehAnuncio = (value?.media?.media_product_type || '') === 'AD' || !!adId;
  if (!commentId || !fromId) return;
  if (await jaVisto(commentId)) return;
  // IG_CLASSES_ON vale SÓ para a conta padrão (IO). Outra conta (NEXUS) segue o fluxo de antes, byte a byte: nada do
  // caminho novo roda para ela (nem classes, nem ig_haters, nem travas de aviso, nem varredura).
  const classesOn = classesLigadas() && conta.padrao;
  // Com as classes ligadas o evento carrega a conta (a varredura só olha comentário da IO). Desligada ou NEXUS: o raw de sempre.
  await logEvent('comment', commentId, classesOn ? { ...value, ig_conta: ownIgId } : value);

  // Anti-eco: a conta comenta no próprio post ("Digita ELETROPOSTO nos comentários")
  // e isso batia palavra-chave — o robô respondia a si mesmo e ainda postava
  // "Te chamei na DM!" embaixo do comentário do dono, escondendo quem ficou sem resposta.
  if (ownIgId && String(fromId) === String(ownIgId)) return;

  // Hostil não recebe DM de venda. As automações fixadas em anúncio casam com
  // QUALQUER texto, então sem este corte "vocês são picaretas" ganhava um
  // "Show! O Eletroposto é uma oportunidade…" de resposta.
  const hostil = classificarHostil(text, { outraConta: !conta.padrao });
  const cc: ComentarioCtx = { conta, commentId, fromId: String(fromId), username, mediaId, texto: text };
  const hostilCtx = (h: { tipo?: string; termo?: string }) => ({
    canal: conta.padrao ? 'Instagram' : `Instagram (${conta.marca || conta.ig_user_id})`,
    commentId, quem: username ? '@' + username : 'sem @', texto: text, h,
    // Só com IG_CLASSES_ON na conta da IO (aviso 1/pessoa/dia, teto de ocultar). A NEXUS não leva: `travas` fica falso.
    ...(classesOn ? { pessoa: String(fromId), contaId: conta.ig_user_id } : {}),
    // Outra conta oculta com o token DELA (o padrão de tratarHostil usaria o da IO). Pedido do dono (04/12/2026): ocultar automático só na NEXUS, sem depender de IG_OCULTAR_HOSTIL (sem token não há como ocultar).
    ...(!conta.padrao && conta.token ? { ocultar: (id: string) => ocultarComentario(id, conta.token!) } : {}),
    sempreOcultar: !conta.padrao && !!conta.token,
  });
  // Com as classes ligadas a lista fixa NÃO esconde sozinha: a IA decide antes (ver comentarioPorClasse).
  // Spam (só existe para a outra conta, que não roda as classes) é objetivo e continua oculto direto, sem WhatsApp.
  if (hostil.hostil && (!classesOn || hostil.tipo === 'spam')) {
    await tratarHostil(hostilCtx(hostil));
    return;
  }

  const autos = await loadAutomations(conta);
  // Telefone vira lead no CRM (solar/eletroposto) só na conta padrão: lead da NEXUS não entra no rodízio da IO.
  const tel = conta.padrao ? telefoneDe(text) : null;
  let a: Automation | null;
  if (classesOn) {
    const rc = await comentarioPorClasse({ conta, cc, autos, hostil, hostilCtx, mediaId, adId, ehAnuncio });
    if (rc.fim) return;                                                      // silêncio, ou o ramo já tratou
    a = rc.a;
  } else {
    // Ordem: linha direta (palavras) → interesse por IA → rede de segurança (só a conta padrão).
    // Outra conta: post com linha fixada só responde por ela (soLinhasDaMidia). Conta padrão: como sempre.
    const autosCom = conta.padrao ? autos : soLinhasDaMidia(autos, 'comment', mediaId, adId);
    a = escolher(autosCom, 'comment', text, mediaId, adId)
      || await automacaoPorInteresse(autosCom, 'comment', text, { mediaId, adId, pessoa: String(fromId), conta, origem: 'comentario' })
      || decidirComentario(autosCom, { texto: text, mediaId, adId, ehAnuncio, semRede: !conta.padrao });
  }
  if (!a) return;

  if (conta.padrao) await upsertContact(fromId, username, a.id, false);       // outra conta não grava em ig_contacts (ver abrirJanela)

  // Porteiro: automação com link pede pra seguir antes de entregar. Quem já
  // seguiu (gate_liberado_em) recebe direto — ninguém segue duas vezes.
  // Só na conta padrão: nas outras o botão sai direto.
  const estadoC = conta.padrao ? await lerGate(fromId) : null;

  // Comentou de novo antes de responder a DM? O "me segue" já está de pé (cada
  // comentário tem id próprio, então o dedup por comentário não pega). Repetir
  // o mesmo toque é a bizarrice em dobro: fica em silêncio — nem DM, nem
  // resposta pública. O telefone, se veio, continua virando lead.
  if (repetiriaOToque(a, estadoC)) {
    if (tel) await depositarLead(fromId, tel, a, username);
    return;
  }

  // UMA resposta por pessoa por automação a cada 7 dias (DM e pública juntas). Fica antes do porteiro: sem
  // resposta não se abre fluxo. O telefone, se veio, continua virando lead (isso não é mensagem nossa).
  if (!(await reservarRespostaPessoa(a.id, String(fromId)))) {
    await logEvent('dedup_pessoa', commentId, { automation_id: a.id, pessoa: String(fromId) });
    if (tel) await depositarLead(fromId, tel, a, username);
    return;
  }

  const acao = conta.padrao ? acaoNaAbertura(a, estadoC) : 'entregar';
  // Reabrir um fluxo que já anda zeraria o gate_em e poderia devolver a etapa
  // pro começo entre o clique da pessoa e a drenagem — o mesmo texto duas vezes.
  const jaAberto = gateAberto(estadoC) && estadoC?.gate_automation_id === a.id;
  if (acao !== 'entregar' && !jaAberto) await abrirGate(fromId, a.id);

  const novo = usaNovo(conta, a);
  const corpoC = acao === 'seguir' ? payloadSeguir(a) : payloadDoComentario(a);
  const seqC = acao === 'entregar' && !a.quick_reply?.rotulo ? payloadSequencia(a, String(fromId)) : {};
  // UM card de link (ou sequência) por pessoa e conta a cada 72 h, seja qual for a automação.
  // 05/12/2026: resposta a pergunta específica não pode ficar muda por causa do card genérico (só em outra conta).
  const furaTrava = !conta.padrao && !!a.ignora_trava_card;
  let travaC: string | null = null;
  if (novo && !furaTrava && (temCard(corpoC) || (seqC as any).seq_agendar)) {
    travaC = chaveCard(conta, String(fromId));
    if (!(await reservarChave(travaC, TRAVA_CARD_MS))) {
      await soltarChave(chaveRespostaPessoaIg(a.id, String(fromId)));        // não mandou nada: a reserva por automação não fica de pé
      await logEvent('dedup_card', commentId, { automation_id: a.id, pessoa: String(fromId) });
      return;
    }
  }

  // DM privada (fura a janela de 24h). A resposta PÚBLICA só é enfileirada depois
  // que a DM sair de verdade (drainIgQueue) — senão a gente anuncia "olha no
  // direct" pra quem nunca recebeu nada.
  await enqueue({
    tipo: 'private_reply', automation_id: a.id, recipient: commentId, needs_window: false,
    payload: {
      ...corpoC,
      pub_ok: pick(a.respostas_publicas || []),
      pub_fail: username ? `@${username} me chama no direct que eu te mando tudo` : null,
      // Chave da reserva de 7 dias desta pessoa: se a DM falhar de vez e nada sair, a drenagem apaga a chave.
      reserva: chaveRespostaPessoaIg(a.id, String(fromId)),
      // Vai pra a ordem da drenagem (anúncio antes de orgânico); a fila não tem coluna pra isso.
      origem: ehAnuncio ? 'anuncio' : 'organico',
      // O relógio do lembrete de 1h começa quando ESTA DM sair (a fila enfileira
      // o lembrete depois do envio confirmado, não agora).
      l1h: conta.padrao ? lembrete1h(a, fromId) : null,
      // Quem é a pessoa: o eco desta DM chega com o id dela, e é o que separa o robô da equipe (pausa humana).
      ...(conta.pausa_humano_horas || novo ? { pessoa: String(fromId) } : {}),
      ...(travaC ? { trava_card: travaC } : {}),
      // Com quick reply, a sequência sai quando a pessoa tocar (a automação do toque agenda). Sem, vai junto da DM.
      ...seqC,
    },
  }, contaIgDaFila(conta));
  await enqueueReminderIfAny(a, fromId, conta);

  // Telefone no COMENTÁRIO também vira card no CRM (antes só DM depositava lead).
  if (tel) await depositarLead(fromId, tel, a, username);
}

// ── MENSAGEM (story reply / DM) ────────────────────────────────────────────────
export async function handleMessage(m: any, contaOuId: IgConta | string): Promise<void> {
  const conta = paraConta(contaOuId);
  const ownIgId = conta.ig_user_id;
  const senderId = m?.sender?.id;
  const mid = m?.message?.mid;
  if (!senderId) return;
  // Eco = mensagem que SAIU da nossa conta. Nunca vira resposta; mas, se a conta tem pausa por resposta humana,
  // o eco que não é do robô é a equipe respondendo à mão (ver registrarEcoHumano).
  if (senderId === ownIgId || m?.message?.is_echo) {
    if (conta.pausa_humano_horas) await registrarEcoHumano(conta, m);
    return;
  }
  // Aviso de leitura, reação e mensagem apagada chegam em entry.messaging SEM `message`. Na Meta eles não abrem a
  // janela de 24 h, então não podem abrir a nossa nem disparar card ou sequência (daria "outside of allowed window").
  // Anexo sem texto (foto, figurinha, reel, menção em story) TEM `message` e segue abrindo a janela.
  if (!m?.message || m.message.is_deleted) return;
  if (mid && await jaVisto(mid)) return;
  if (mid) await logEvent('message', mid, m);

  const text = m?.message?.text || '';
  const isStory = !!m?.message?.reply_to?.story;

  // Toda mensagem recebida ABRE a janela de 24h (por conta e pessoa).
  if (conta.padrao) await upsertContact(senderId, null, null, true);
  else await abrirJanela(conta, String(senderId));

  // ── A equipe respondeu esta pessoa à mão (conta com `pausa_humano_horas`)? Então o robô se cala: não cai na
  // Luma, no menu frio nem em outra linha. Vale pra QUALQUER conta; sem o campo, nunca pausa. O telefone, se veio,
  // continua virando lead (isso não é mensagem nossa).
  if (await humanoAtivo(conta, senderId)) {
    const telH = conta.padrao ? telefoneDe(text) : null;
    if (telH) await depositarLead(senderId, telH, null, null);
    return;
  }

  // ── OUTRA CONTA (NEXUS): só automação de DM. Sem prospecção, porteiro, Luma, menu frio, aviso de DM fria nem CRM
  // da IO: se nenhuma automação casar, não faz nada.
  if (!conta.padrao) {
    const autosC = await loadAutomations(conta);
    // Pediu pra parar (ou caiu numa palavra de exclusão da conta): grava o opt-out e fica em silêncio.
    if (await registrarOptout(conta, autosC, text, String(senderId), mid || null)) return;
    // Hostil não recebe card (o comentário já tinha este corte; a DM não).
    const hostilDm = classificarHostil(text, { outraConta: true });
    if (hostilDm.hostil) { await logEvent('hostil', mid || null, { canal: 'dm', conta: conta.ig_user_id, tipo: hostilDm.tipo }); return; }
    // Só confirmação ("já fiz", "ok obrigado") não ganha card nem fila: registra e fica em silêncio.
    // O toque de botão (quick_reply com payload) segue o fluxo de sempre, mesmo que o rótulo seja "Sim".
    if (!m?.message?.quick_reply?.payload && soConfirmacao(text)) { await logEvent('dm_confirmacao', mid || null, { conta: conta.ig_user_id, pessoa: String(senderId) }); return; }
    const gatC: Gatilho = isStory ? 'story' : 'dm';
    // Veio de post de produto fixado (7 dias)? Só as linhas desse produto (linhasDoProduto).
    const autosD = linhasDoProduto(autosC, await produtosDaConversa(autosC, String(senderId)));
    const aC = automacaoDoToque(autosD, m) || escolher(autosD, gatC, text)
      || await automacaoPorInteresse(autosD, gatC, text, { pessoa: String(senderId), conta, origem: 'dm' });
    if (!aC) return;
    const reservaC = await reservarPorIntervalo(aC, senderId);
    if (reservaC === false) { await logEvent('dedup_pessoa', mid || null, { automation_id: aC.id, pessoa: String(senderId), intervalo_h: aC.intervalo_dm_horas }); return; }
    const corpoD = welcomePayload(aC);
    const seqD = payloadSequencia(aC, String(senderId));
    // UM card de link (ou sequência) por pessoa e conta a cada 72 h, seja qual for a automação (o "obrigado" depois do
    // toque não ganha outro card).
    // 05/12/2026: resposta a pergunta específica não pode ficar muda por causa do card genérico.
    let travaD: string | null = null;
    if (!aC.ignora_trava_card && (temCard(corpoD) || (seqD as any).seq_agendar)) {
      travaD = chaveCard(conta, String(senderId));
      if (!(await reservarChave(travaD, TRAVA_CARD_MS))) {
        await soltarChave(typeof reservaC === 'string' ? reservaC : null);
        await logEvent('dedup_card', mid || null, { automation_id: aC.id, pessoa: String(senderId) });
        return;
      }
    }
    await enqueue({
      tipo: 'dm', automation_id: aC.id, recipient: senderId, needs_window: false,
      payload: { ...corpoD, pessoa: String(senderId), ...(reservaC ? { reserva: reservaC } : {}), ...(travaD ? { trava_card: travaD } : {}), ...seqD },
    }, contaIgDaFila(conta));
    await enqueueReminderIfAny(aC, senderId, conta);
    return;
  }

  // ── PROSPECÇÃO tem prioridade ─────────────────────────────────────────────
  // Quem a prospecção abordou não passa pelo porteiro de comentário: ele foi
  // feito pra quem comentou num post e está sendo levado até o link. Aqui é o
  // contrário — a conversa já começou e o que falta é responder o que a pessoa
  // perguntou. Misturar os dois faria o lead frio receber "me segue pra liberar".
  try {
    const cfgP = await getIgConfig();
    if (cfgP?.access_token && cfgP.ig_user_id) {
      const tratou = await tratarRespostaProspeccao(
        senderId, text, m?.message?.mid || null, cfgP.ig_user_id, cfgP.access_token,
        async (para, txt) => { await sendDM(cfgP.ig_user_id!, para, { text: txt }, cfgP.access_token!); },
      );
      if (tratou) return;
    }
  } catch (err) {
    // Falha aqui não pode engolir a mensagem: cai no fluxo normal.
    logger.error('ig', 'prospeccao nao tratou a resposta', err);
  }
  const tel = telefoneDe(text);

  // ── Porteiro aberto? Então esta resposta é o próximo toque do fluxo, seja ela
  // o clique no botão ("Seguindo") ou texto digitado. Não volta pro roteamento
  // por palavra-chave: o fluxo em andamento manda.
  const estado = await lerGate(senderId);
  const passo = acaoNaResposta(estado);
  if (passo) {
    const autos = await loadAutomations(conta);
    const dona = autos.find(x => x.id === estado?.gate_automation_id) || null;
    if (dona) {
      if (await claimGate(senderId, estado!.gate_etapa as GateEtapa, passo)) {
        const payload = passo === 'seguir' ? payloadSeguir(dona) : welcomePayload(dona);
        await enqueue({ tipo: 'dm', automation_id: dona.id, recipient: senderId, payload, needs_window: false });
      }
      if (tel) await depositarLead(senderId, tel, dona, null);
      return;
    }
    // Automação pausada no meio do fluxo: solta a pessoa antes de cair no
    // roteamento normal, senão o texto do botão ("Seguindo") ficaria preso
    // num fluxo que não existe mais.
    await limparGate(senderId);
  }

  const autos = await loadAutomations(conta);
  // Conversa viva com a Luma ganha da palavra-chave (abaixo): nesse caso nem chama a IA de interesse.
  const lumaNaLinha = !isStory && await conversaAtiva(senderId);
  const gat: Gatilho = isStory ? 'story' : 'dm';
  // Conta padrão com linha de fluxo novo: pedido de parar vira opt-out (30 dias) e a conversa fica quieta.
  if (autos.some(fluxoNovo) && await registrarOptout(conta, autos, text, String(senderId), mid || null)) return;
  const a = automacaoDoToque(autos, m) || escolher(autos, gat, text)
    || (lumaNaLinha ? null : await automacaoPorInteresse(autos, gat, text, { pessoa: String(senderId), conta, origem: 'dm' }));

  // ── QUEM ATENDE: a Luma ou o script? ────────────────────────────────────────
  // Ela tenta em dois casos:
  //   • CONVERSA VIVA — e aí ela GANHA da palavra-chave. Sem isso, a resposta
  //     "uns 400, quero saber do solar" casaria a automação de solar e jogaria
  //     um lead a duas respostas de entregar o WhatsApp de volta pro "me segue
  //     que eu te mando o link". As palavras que disparam isso (solar, valor,
  //     preço, orçamento) são exatamente as que um lead qualificando digita.
  //   • NADA CASOU — o buraco onde o lead morria (11 das 12 conversas de DM em
  //     7 dias sem uma linha de resposta, incluindo um "Me passa seu zap").
  // Story fica de fora: responder story é começo de conversa, não continuação.
  const atendida = (lumaNaLinha || !a) && text.trim() ? await tentarLuma(senderId, text, !!tel) : false;

  if (atendida) {
    // O aviso de sempre continua saindo (1 por pessoa por dia), dizendo que a
    // Luma assumiu — entrar no direct e tomar a conversa na mão continua valendo.
    await avisarDmFria(senderId, text, true);
  } else if (a && (await reservarPorIntervalo(a, senderId)) === false) {
    // `intervalo_dm_horas`: já respondemos esta pessoa nesta automação dentro do prazo. Nulo = nunca cai aqui.
    await logEvent('dedup_pessoa', mid || null, { automation_id: a.id, pessoa: String(senderId), intervalo_h: a.intervalo_dm_horas });
  } else if (a) {
    await upsertContact(senderId, null, a.id, false);
    // DM fria também passa pelo porteiro (o link é o mesmo, a regra é a mesma).
    const acao = acaoNaAbertura(a, estado);
    if (acao === 'seguir') await abrirGate(senderId, a.id);
    // Conversa já aberta → DM direta (não precisa de janela).
    const payload: any = acao === 'seguir' ? payloadSeguir(a) : welcomePayload(a);
    payload.l1h = lembrete1h(a, senderId);
    // Com intervalo, a chave reservada vai junto: se a DM falhar de vez, a drenagem solta a reserva.
    if (a.intervalo_dm_horas) payload.reserva = chaveRespostaPessoaIg(a.id, String(senderId));
    if (acao === 'entregar') Object.assign(payload, payloadSequencia(a, String(senderId)));
    if (fluxoNovo(a)) {
      if (classificarHostil(text).hostil) { await soltarChave(payload.reserva); await logEvent('hostil', mid || null, { canal: 'dm', conta: conta.ig_user_id }); return; }
      payload.pessoa = String(senderId);
      if (temCard(payload) || payload.seq_agendar) {
        payload.trava_card = chaveCard(conta, String(senderId));
        if (!(await reservarChave(payload.trava_card, TRAVA_CARD_MS))) {
          await soltarChave(payload.reserva);
          await logEvent('dedup_card', mid || null, { automation_id: a.id, pessoa: String(senderId) });
          return;
        }
      }
    }
    await enqueue({ tipo: 'dm', automation_id: a.id, recipient: senderId, payload, needs_window: false });
    await enqueueReminderIfAny(a, senderId, conta);
  } else if (text.trim()) {
    // Ninguém atendeu: sem automação e sem Luma (desligada, sem crédito, teto
    // batido ou DM hostil). Cai no caminho de sempre — aviso pro dono e, se ele
    // tiver ligado, o menu. A DM direta é atendimento manual por decisão do
    // dono (05/08), e essa decisão continua de pé quando a IA não responde.
    await responderDmFria(senderId, text);
  }

  // Integração com o CRM: se a pessoa mandou um WhatsApp na DM, deposita o lead
  // no rodízio/agenda (reaproveita ingestManychatLead → avisa o consultor).
  if (tel) await depositarLead(senderId, tel, a, null);
}

/**
 * DM sem palavra-chave: manda o menu UMA vez e chama o humano.
 *
 * NASCE DESLIGADO de propósito: em 05/08 o dono disse "nesse caso de DM direta
 * vamos responder manualmente por enquanto". O código fica pronto pro dia em
 * que ele quiser ligar — `IG_DM_MENU_ON=true` na Vercel — e até lá a DM fria
 * continua sendo assunto de gente.
 *
 * Quando ligado, "uma vez" é a parte que importa: a pessoa costuma escrever
 * três linhas seguidas ("Bom dia" / "Firme" / "Me passa seu zap") e três menus
 * seriam pior que o silêncio. A trava é a própria fila — mesma automação pro
 * mesmo destinatário em 24h não repete.
 */
/**
 * A Luma responde (IG_IA_DM_ON). Só o envio mora aqui — a decisão de CHAMAR
 * está no handleMessage, que é quem sabe se o script tinha algo a dizer.
 *
 * @returns true se a resposta foi enfileirada.
 */
async function tentarLuma(senderId: string, texto: string, temTelefone: boolean): Promise<boolean> {
  return responderComIa(senderId, texto, temTelefone, async (bolhas) => {
    for (const t of bolhas) {
      // needs_window:false: a pessoa acabou de escrever, então a janela de 24h
      // está aberta por definição. Inserts em sequência mantêm a ordem das
      // bolhas (a fila drena por criado_em asc).
      await enqueue({ tipo: 'dm', automation_id: null, recipient: senderId, payload: { text: t }, needs_window: false });
    }
  });
}

async function responderDmFria(senderId: string, texto: string): Promise<void> {
  // O AVISO sai sempre — é ele que faz o atendimento manual acontecer. Sem
  // isso, "responder manualmente" vira "ninguém viu": a mensagem cai numa
  // caixa que o dono não abre, que foi como 11 conversas morreram em 7 dias.
  await avisarDmFria(senderId, texto);
  if ((process.env.IG_DM_MENU_ON || '').trim() !== 'true') return;
  const autos = await loadAutomations();
  const menu = autos.find(x => x.fallback) || autos.find(x => !x.link_url && x.gatilhos?.dm) || null;
  if (!menu) return;

  const desde = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data: jaFoi } = await supabase.from('ig_queue').select('id')
    .eq('recipient', senderId).eq('automation_id', menu.id).gte('criado_em', desde).limit(1);
  if (jaFoi && jaFoi.length) return;

  await enqueue({ tipo: 'dm', automation_id: menu.id, recipient: senderId, payload: welcomePayload(menu), needs_window: false });
}

/**
 * Chama o humano pra DM que o robô não entendeu. UM por pessoa por dia — a
 * pessoa manda três bolhas seguidas e não pode virar três WhatsApps no celular
 * do dono. Desliga com IG_DM_AVISO_OFF (mas aí ninguém fica sabendo).
 */
async function avisarDmFria(senderId: string, texto: string, atendidaPelaIa = false): Promise<void> {
  if ((process.env.IG_DM_AVISO_OFF || '').trim() === 'true') return;
  const chave = `ig_dm_aviso:${senderId}:${new Date().toISOString().slice(0, 10)}`;
  const { data: ja } = await supabase.from('system_state').select('key').eq('key', chave).limit(1);
  if (ja && ja.length) return;
  await supabase.from('system_state').upsert({ key: chave, value: '1', updated_at: new Date().toISOString() }, { onConflict: 'key' });

  try {
    const { data: c } = await supabase.from('ig_contacts').select('username').eq('ig_user_id', senderId).maybeSingle();
    await sendWhatsApp(
      (process.env.IO_INDICACOES_NOTIFY || '34991360223').trim(),
      `*MENSAGEM NO INSTAGRAM* (Irmãos na Obra)\n\n` +
      `*De:* ${c?.username ? '@' + c.username : 'sem @ (chegou por DM)'}\n` +
      `*Disse:* ${texto.slice(0, 300)}\n\n` +
      (atendidaPelaIa
        ? '_A Luma está conversando no direct e vai pedir o WhatsApp. Só entra se quiser assumir._'
        : '_O robô não reconheceu o assunto. Responder pelo direct._'),
      'io',
    );
  } catch (err) { logger.error('ig', 'aviso do time (DM fria) falhou', err); }
}

/**
 * Comentário hostil: não recebe DM, vira aviso pro dono e — se o dono ligar o
 * IG_OCULTAR_HOSTIL — some do post.
 *
 * Ocultar nasce DESLIGADO de propósito: o filtro erra pra menos por desenho
 * ("é golpe?" é lead com medo, não hater), mas esconder o comentário de um
 * cliente de verdade é pior do que deixar um xingamento à mostra. Ligar é uma
 * variável; a ação é reversível pelo próprio Instagram/Facebook.
 *
 * Exportada porque o Facebook usa o mesmo caminho — muda só quem oculta.
 */
export async function tratarHostil(p: {
  canal: string; commentId: string; quem: string; texto: string;
  h: { tipo?: string; termo?: string };
  ocultar?: (commentId: string) => Promise<void>;
  /** Oculta mesmo sem IG_OCULTAR_HOSTIL (só a NEXUS usa; crítica continua sem ocultar). */
  sempreOcultar?: boolean;
  /** Só com IG_CLASSES_ON: quem comentou (claim de aviso 1 por pessoa por dia) e a conta (teto de ocultar por hora). */
  pessoa?: string; contaId?: string;
}): Promise<boolean> {
  await logEvent('hostil', p.commentId, { canal: p.canal, quem: p.quem, texto: p.texto, tipo: p.h.tipo, termo: p.h.termo });

  const travas = classesLigadas() && !!p.contaId;
  let ocultado = false;
  let barrado = false;                                                       // o teto de ocultar da conta segurou
  // Crítica ao produto ("preço lixo") avisa o dono mas NÃO oculta: é opinião, não ofensa. Spam oculta como hoje, sem WhatsApp.
  if (p.h.tipo !== 'critica' && (p.sempreOcultar || (process.env.IG_OCULTAR_HOSTIL || '').trim() === 'true')) {
    // Com as classes ligadas: no máximo 30 por hora por conta (o excedente fica só em ig_haters) e, depois de erro de
    // limite da Meta, 15 min de parada.
    if (travas && !(await podeOcultar(p.contaId!))) barrado = true;
    else {
      try {
        if (p.ocultar) { await p.ocultar(p.commentId); ocultado = true; }
        else {
          const cfg = await getIgConfig();
          if (cfg?.access_token) { await ocultarComentario(p.commentId, cfg.access_token); ocultado = true; }
        }
      } catch (err) {
        logger.error('ig', 'ocultar comentário falhou', err);
        if (travas && classificarFalha(String((err as any)?.message || err)) === 'limite') await pausarOcultar(p.contaId!);
      }
    }
  }

  if (p.h.tipo === 'spam') return ocultado;                                 // spam: oculta (se ligado) e não avisa
  const texto =
    `*COMENTÁRIO HOSTIL* (${p.canal})\n\n` +
    `*De:* ${p.quem}\n` +
    `*Disse:* ${p.texto.slice(0, 300)}\n` +
    `*Tipo:* ${p.h.tipo || 'hostil'}${p.h.termo ? ` ("${p.h.termo}")` : ''}\n\n` +
    (p.h.tipo === 'critica' ? '_Crítica ao produto: o comentário ficou visível (não foi ocultado). Sem DM de venda._'
      : ocultado ? '_Comentário ocultado e sem DM._'
      : barrado ? '_Sem DM de venda. Limite de ocultar por hora ou parada da Meta: ficou só no registro de haters._'
      : '_Sem DM de venda. Ocultar está desligado (IG_OCULTAR_HOSTIL)._');
  if (travas && p.pessoa) {
    // 1 por pessoa por dia, 12/h corridos, 90 s entre dois; o que não sair fica em ig_haters (e na lista das 20h).
    await enviarAviso({ chavePessoa: `ig_hater_aviso:${p.contaId}:${p.pessoa}:${diaBR()}`, texto });
    return ocultado;
  }
  try {
    await sendWhatsApp((process.env.IO_INDICACOES_NOTIFY || '34991360223').trim(), texto, 'io');
  } catch (err) { logger.error('ig', 'aviso de hostil falhou', err); }
  return ocultado;
}

/**
 * Telefone vira card no CRM — e quando NÃO vira, vira WhatsApp pro dono.
 *
 * O rodízio só conhece solar e eletroposto. Um telefone num comentário de
 * LimpaPro (ou de qualquer produto novo) era recusado em silêncio: `ok:false`
 * não é exceção, então o catch não pegava e ninguém ficava sabendo. Lead com
 * telefone na mão é o mais caro de todos pra perder.
 *
 * Usada pelos três canais (comentário do IG, comentário do FB e Messenger).
 */
export async function depositarOuAvisar(p: {
  produto: string; nome: string; whatsapp: string; contact_id: string; origem: string;
}): Promise<void> {
  let motivo = '';
  try {
    const r: any = await ingestManychatLead({
      produto: p.produto, nome: p.nome, whatsapp: p.whatsapp, contact_id: p.contact_id,
    });
    if (r?.ok) return;
    motivo = String(r?.motivo || 'recusado pelo CRM');
  } catch (err: any) {
    motivo = String(err?.message || err).slice(0, 200);
    logger.error('ig', 'deposito CRM falhou', err);
  }
  try {
    await sendWhatsApp(
      (process.env.IO_INDICACOES_NOTIFY || '34991360223').trim(),
      `*LEAD COM TELEFONE FORA DO CRM* (${p.origem})\n\n` +
      `*Nome:* ${p.nome}\n` +
      `*WhatsApp:* wa.me/${p.whatsapp.replace(/\D/g, '')}\n` +
      `*Produto:* ${p.produto}\n` +
      `*Motivo:* ${motivo}\n\n` +
      `_Não entrou no rodízio. Chamar na mão._`,
      'io',
    );
  } catch (err) { logger.error('ig', 'aviso de lead sem CRM falhou', err); }
}

/** Card no CRM com o produto certo (a automação sabe qual é; no escuro, solar). */
async function depositarLead(igUserId: string, telefone: string, a: Automation | null, username: string | null): Promise<void> {
  const link = a?.link_url || '';
  const produto = a?.produto || (link.includes('/io/eletroposto') ? 'eletroposto' : 'solar');
  await depositarOuAvisar({
    produto,
    nome: username ? '@' + username : 'Lead Instagram',
    whatsapp: telefone,
    contact_id: 'ig_' + igUserId,
    origem: 'comentário/DM do Instagram',
  });
}

/**
 * Lembrete 1h depois da primeira DM. Tipo próprio ('followup_1h') pra não
 * misturar com o lembrete longo da automação — e é ele que dá o dedup: quem
 * comenta três vezes no mesmo anúncio recebe UM lembrete, não três.
 */
async function agendarLembrete1h(
  automationId: string | null,
  l1h: { to: string; text: string; gate_nudge?: string; button?: { url: string; title: string } },
  contaIgId: string | null = null,
): Promise<void> {
  const { data: pendente } = await supabase.from('ig_queue').select('id')
    .eq('tipo', 'followup_1h').eq('recipient', l1h.to).eq('status', 'pending').limit(1);
  if (pendente && pendente.length) return;
  await enqueue({
    tipo: 'followup_1h', automation_id: automationId, recipient: l1h.to,
    payload: {
      text: l1h.text,
      ...(l1h.gate_nudge ? { gate_nudge: l1h.gate_nudge } : {}),
      // A drenagem ja sabe mandar card com botao (sendDM -> montarMensagem) e ja
      // tem a rede: card recusado cai pra texto com o link colado no fim.
      ...(l1h.button ? { button: l1h.button } : {}),
    },
    needs_window: true, enviar_apos: new Date(Date.now() + L1H_ATRASO_MS).toISOString(),
  }, contaIgId);
}

// ── DRENAGEM DA FILA ────────────────────────────────────────────────────────────
async function comRespostaDeGente(commentId: unknown): Promise<boolean> {
  if (!commentId) return false;
  try {
    const { data, error } = await supabase.from('system_state').select('key').eq('key', chaveRespostaGenteIg(String(commentId))).limit(1);
    return !error && Array.isArray(data) && data.length > 0;
  } catch { return false; }
}

const dormir = (ms: number): Promise<void> => (ms > 0 ? new Promise(r => setTimeout(r, ms)) : Promise.resolve());

/**
 * Quantos envios já contam na última hora. Conta padrão: livro `ig_sent:` (a consulta de sempre). Outra conta: o
 * livro dela, `ig_sent_c:<ig_user_id>:` (ver igLivro). Mesmo teto de 180/h para cada uma.
 */
async function enviadosNaUltimaHora(contaIgId: string | null = null): Promise<number> {
  const desde = new Date(Date.now() - 3600 * 1000).toISOString();
  const padrao = contaIgId ? `ig_sent_c:${contaIgId}:%` : 'ig_sent:%';
  const { data } = await supabase.from('system_state').select('key').like('key', padrao).gte('updated_at', desde).limit(tetoPorHora() + 1);
  return data?.length || 0;
}

/**
 * Ordem da drenagem: 0 = conversa em andamento (DM, lembrete: a pessoa está esperando), 1 = comentário de
 * ANÚNCIO (o clique foi pago), 2 = comentário orgânico. O tipo vem de `tipo`; anúncio x orgânico vem de
 * `payload.origem`, gravada no handleComment (a ig_queue não tem coluna pra isso). Item sem a marca (fila
 * anterior a esta mudança) conta como orgânico.
 */
export function grupoDaFila(item: { tipo?: string; payload?: any }): 0 | 1 | 2 {
  const t = String(item?.tipo || '');
  if (t !== 'private_reply' && t !== 'public_reply') return 0;
  return item?.payload?.origem === 'anuncio' ? 1 : 2;
}
const TIPOS_CONVERSA = ['dm', 'followup', 'followup_1h'];

/** Limite da Meta: o item NÃO falhou. Volta pra fila daqui a 15 min (e some do jogo depois de 8 tentativas). */
/**
 * A pessoa acabou sem receber nada (falha definitiva): solta a reserva de 7 dias pra ela poder disparar de novo.
 * Só o item que carrega `payload.reserva` (a DM privada do comentário). Falha ao apagar só loga.
 */
async function liberarReservaPessoa(item: any): Promise<void> {
  // A reserva por automação e a trava de card único (72 h) caem juntas: nada saiu, a pessoa pode tentar de novo.
  for (const chave of [item?.payload?.reserva, item?.payload?.trava_card]) {
    if (!chave || typeof chave !== 'string') continue;
    try {
      const { error } = await supabase.from('system_state').delete().eq('key', chave);
      if (error) logger.error('ig', 'liberar reserva da pessoa falhou', error);
    } catch (err) {
      logger.error('ig', 'liberar reserva da pessoa falhou', err);
    }
  }
}

/** Resposta pública de PERGUNTA (tem faq_id) que falhou de vez: o comentário volta a ser pendente para a equipe. */
async function perguntaFalhouDeVez(item: any): Promise<void> {
  if (item?.tipo === 'public_reply' && item?.payload?.faq_id != null && item.recipient) await marcarPendenteFalha(String(item.recipient));
}

async function adiarPorLimite(item: any, erro: string): Promise<void> {
  const tentativas = (item.tentativas || 0) + 1;                     // o claim já contou esta
  if (tentativas >= MAX_TENTATIVAS_LIMITE) {
    await supabase.from('ig_queue').update({ status: 'failed', erro: ('limite_meta_esgotado: ' + erro).slice(0, 300) }).eq('id', item.id);
    await liberarReservaPessoa(item);
    await perguntaFalhouDeVez(item);
  } else {
    await supabase.from('ig_queue').update({
      status: 'pending', enviar_apos: new Date(Date.now() + ADIAR_LIMITE_MS).toISOString(), erro: ('limite_meta: ' + erro).slice(0, 300),
    }).eq('id', item.id);
  }
  await logEvent('limite', item.id, { tipo: item.tipo, tentativas, erro: erro.slice(0, 300) });
}

/**
 * Limpeza dos livros curtos, na rodada do cron de drenagem: `ig_bot_mid:*` com mais de 2 h e o livro diário da IA
 * (`ig_ia:*`) com mais de 3 dias. Uma consulta por tipo; se falhar, só loga (a drenagem não pode cair por isso).
 */
async function limparLivrosCurtos(): Promise<void> {
  const lim = (ms: number): string => new Date(Date.now() - ms).toISOString();
  const TRES_DIAS = 3 * 24 * 3600 * 1000;
  const lista: Array<readonly [string, number]> = [['ig_bot_mid:%', 2 * 3600 * 1000], ['ig_ia:%', TRES_DIAS]];
  // Livros do motor de classes (só existem com IG_CLASSES_ON): limpeza de 3 dias.
  if (classesLigadas()) {
    for (const k of ['ig_classe:', 'ig_faq_ia:', 'ig_perg_pessoa:', 'ig_perg_faq:', 'ig_perg_vaga:', 'ig_pend_aviso:', 'ig_hater_aviso:',
      'ig_haters_resumo:', 'ig_haters_resumo_t:', 'ig_aviso_vaga:', 'ig_aviso_gap', 'ig_aviso_pausa', 'ig_ocultar:', 'ig_ocultar_pausa:',
      'ig_cartao', 'ig_varre']) lista.push([k + '%', TRES_DIAS]);
  }
  for (const [padrao, ms] of lista) {
    try {
      const { error } = await supabase.from('system_state').delete().like('key', padrao).lte('updated_at', lim(ms));
      if (error) logger.error('ig', `limpar ${padrao} falhou`, error);
    } catch (err) { logger.error('ig', `limpar ${padrao} falhou`, err); }
  }
  await limparRefsVelhas();   // `ig_ref:` com mais de 7 dias; no máximo 1 vez por hora, nunca lança
}

export async function drainIgQueue(): Promise<{ enviados: number; pulados: number; incertos?: number; adiados?: number; reason?: string }> {
  if (!ligado()) return { enviados: 0, pulados: 0, reason: 'desligado' };
  await limparLivrosCurtos();
  const cfg = await getIgConfig();
  if (!cfg?.access_token || !cfg.ig_user_id) return { enviados: 0, pulados: 0, reason: 'sem_conta' };
  const padrao = contaDeConfig(cfg, true);
  const inicio = Date.now();

  // Cada item sai com o token e o ig_user_id da conta DELE (conta_ig_id nulo = padrão). Conta que sumiu ou foi
  // desligada: o item vira erro e nada é enviado.
  const contas = new Map<string, IgConta | null>();
  const contaDoItem = async (item: any): Promise<IgConta | null> => {
    const k = item?.conta_ig_id ? String(item.conta_ig_id) : '';
    if (!k) return padrao;
    if (!contas.has(k)) {
      const c = await getIgConfigPorIgUserId(k);
      contas.set(k, c && c.access_token && c.ativo !== false ? contaDeConfig(c, c.id === 1) : null);
    }
    return contas.get(k) || null;
  };

  // Teto anti-ban por hora (conferido de novo ANTES DE CADA envio, mais abaixo), por conta.
  const padraoCheio = await enviadosNaUltimaHora() >= tetoPorHora();
  const cheias = new Set<string>(padraoCheio ? [''] : []);

  // Duas leituras (conversa / comentário) em ordem de chegada; a ordenação por grupo é aqui, estável.
  const nowIso = new Date().toISOString();
  const [conv, com] = await Promise.all([
    supabase.from('ig_queue').select('*').eq('status', 'pending').lte('enviar_apos', nowIso)
      .in('tipo', TIPOS_CONVERSA).order('criado_em', { ascending: true }).limit(MAX_POR_TICK),
    supabase.from('ig_queue').select('*').eq('status', 'pending').lte('enviar_apos', nowIso)
      .in('tipo', ['private_reply', 'public_reply']).order('criado_em', { ascending: true }).limit(MAX_POR_TICK * 4),
  ]);
  const porChegada = (a: any, b: any): number => String(a.criado_em).localeCompare(String(b.criado_em));
  // Resposta pública de pergunta (tem faq_id): no máximo 3 por rodada; o resto fica pending para a próxima (antiban).
  let perguntasNaRodada = 0;
  const fila = [...((conv.data as any[]) || []), ...((com.data as any[]) || [])]
    .sort((a, b) => (grupoDaFila(a) - grupoDaFila(b)) || porChegada(a, b))
    .filter(x => !(x.tipo === 'public_reply' && x.payload?.faq_id != null && ++perguntasNaRodada > MAX_PERGUNTAS_TICK))
    .slice(0, MAX_POR_TICK);
  if (fila.length === 0) return { enviados: 0, pulados: 0, reason: padraoCheio ? 'teto_hora' : 'fila_vazia' };
  // Só a conta padrão na fila e o teto dela cheio: não envia nada (como sempre foi).
  if (padraoCheio && fila.every(i => !i.conta_ig_id)) return { enviados: 0, pulados: 0, reason: 'teto_hora' };

  let enviados = 0, pulados = 0, incertos = 0, adiados = 0;
  let reason: string | undefined;
  for (let i = 0; i < fila.length; i++) {
    const item = fila[i];
    // Relógio da função: depois de 200 s não inicia envio novo; o resto fica pending pra próxima rodada.
    if (Date.now() - inicio > rodadaMaxMs()) { reason = 'tempo_da_rodada'; break; }
    // Teto por hora a CADA envio (antes: uma vez por rodada, e 15 envios passavam por cima dele). Por conta: a que
    // encheu pula os itens dela e a outra segue.
    const chaveConta = item.conta_ig_id ? String(item.conta_ig_id) : '';
    // (a conta padrão já foi conferida na entrada; as outras são conferidas desde o 1º item)
    if (!cheias.has(chaveConta) && (chaveConta || i > 0) && await enviadosNaUltimaHora(chaveConta || null) >= tetoPorHora()) cheias.add(chaveConta);
    if (cheias.has(chaveConta)) {
      reason = 'teto_hora';
      if (fila.slice(i).every(x => !!x.conta_ig_id === !!chaveConta)) break;   // só sobrou item desta conta: encerra a rodada
      continue;
    }
    // Claim atômico.
    const { data: claimed } = await supabase.from('ig_queue')
      .update({ status: 'sending', claimed_at: new Date().toISOString(), tentativas: (item.tentativas || 0) + 1 })
      .eq('id', item.id).eq('status', 'pending').select('id');
    if (!claimed || !claimed.length) continue;

    const conta = await contaDoItem(item);
    if (!conta) {
      await supabase.from('ig_queue').update({ status: 'failed', erro: 'conta_inativa_ou_inexistente' }).eq('id', item.id);
      await perguntaFalhouDeVez(item);
      pulados++;
      continue;
    }
    const igId = conta.ig_user_id, token = conta.token as string;   // locais: o envio virou closure
    const contaIgId = conta.padrao ? null : conta.ig_user_id;

    // A resposta PÚBLICA do motor pula o comentário que GENTE já respondeu (caixa do /gerador). Só pula com o
    // carimbo achado; erro de leitura ou resposta vazia segue como antes. A DM do motor não passa por aqui.
    if (item.tipo === 'public_reply' && await comRespostaDeGente(item.recipient)) {
      await supabase.from('ig_queue').update({ status: 'skipped', erro: 'resposta_de_gente' }).eq('id', item.id);
      pulados++;
      continue;
    }

    // Janela de 24h + estado do porteiro (a mesma linha serve pras duas coisas).
    let contato: any = null;
    if (item.needs_window) {
      let aberta: boolean;
      if (conta.padrao) {
        const { data: c } = await supabase.from('ig_contacts')
          .select('last_reply_at, gate_etapa, gate_liberado_em').eq('ig_user_id', item.recipient).maybeSingle();
        contato = c || null;
        aberta = !!(c?.last_reply_at && (Date.now() - new Date(c.last_reply_at).getTime()) < 24 * 3600 * 1000);
      } else {
        aberta = await chaveViva(chaveJanela(conta, String(item.recipient)), 24 * 3600 * 1000);   // janela por (conta, pessoa)
      }
      if (!aberta) { await supabase.from('ig_queue').update({ status: 'skipped', erro: 'janela_24h_fechada' }).eq('id', item.id); pulados++; continue; }
    }

    // Saída: quem pediu pra parar (ou caiu na exclusão da conta) não recebe card nem passo de sequência por 30 dias.
    {
      const pl = item.payload || {};
      const pessoaItem = String(pl.pessoa || (item.tipo === 'private_reply' || item.tipo === 'public_reply' ? '' : item.recipient));
      if (pessoaItem && (pl.seq || (temCard(pl) && (!conta.padrao || pl.trava_card))) && await optoutAtivo(conta, pessoaItem)) {
        await supabase.from('ig_queue').update({ status: 'skipped', erro: 'optout' }).eq('id', item.id); pulados++;
        await liberarReservaPessoa(item);
        continue;
      }
    }

    // Passo de SEQUÊNCIA (`ig_automations.sequencia`): além da janela (acima), a equipe não pode ter assumido a
    // conversa e, se o passo pede, a pessoa não pode já seguir a conta. Falha na checagem de "segue" = envia.
    if (item.payload?.seq) {
      if (await humanoAtivo(conta, String(item.recipient))) {
        await supabase.from('ig_queue').update({ status: 'skipped', erro: 'pausa_humana' }).eq('id', item.id); pulados++; continue;
      }
      if (item.payload.seq.pular_se_segue && (await pessoaSegue(String(item.recipient), token)) === true) {
        await supabase.from('ig_queue').update({ status: 'skipped', erro: 'ja_segue' }).eq('id', item.id); pulados++; continue;
      }
    }

    // Lembrete de quem parou no porteiro não pode levar o link (o texto da
    // automação traz a URL crua) — vai o nudge pedindo pra seguir.
    let payload: any = item.payload;
    if (String(item.tipo).startsWith('followup') && payload?.gate_nudge && !contato?.gate_liberado_em) {
      payload = { text: payload.gate_nudge };
    }

    // Toque de cadastro que sabe quem terminou o quiz: a 1ª DM da sequência leva `r=<token>` em todo link para
    // solardoc.app/io/ (e os passos, na hora de entrar na fila), e o quiz devolve o token ao concluir (igRef.ts).
    // Sem token (falha ao gravar), tudo sai exatamente como era.
    let seqAgendar = item.payload?.seq_agendar;
    if (seqAgendar?.passos?.length && payload === item.payload) {
      const ref = await criarRef(String(seqAgendar.para), contaIgDaFila(conta));
      if (ref) {
        payload = payloadComRef(payload, ref);
        seqAgendar = { ...seqAgendar, passos: seqAgendar.passos.map((p: PassoSequencia) => ({ ...p, link_url: p.link_url ? comRefNaUrl(p.link_url, ref) : p.link_url })) };
      }
    }

    try {
      const enviar = (p: any): Promise<any> =>
        item.tipo === 'private_reply' ? sendPrivateReply(igId, item.recipient, p, token)
        : item.tipo === 'public_reply' ? replyToComment(item.recipient, p?.text || '', token)
        : sendDM(igId, item.recipient, p, token);                   // dm | followup
      let resp: any = {};
      let incerto: string | null = null;                            // saiu? a Meta não disse (ver igFalha.ts)
      try { resp = await enviar(payload); }
      catch (err: any) {
        const msg = String(err?.message || err);
        const falha = classificarFalha(msg);
        if (falha === 'sem_botao' && payload?.quick_replies) {
          // A Meta recusou o quick reply com todas as letras. Reenvia o MESMO
          // texto sem botão — a copy já ensina a responder digitando.
          logger.error('ig', 'quick_replies recusado, reenviando texto puro', err);
          try { resp = await enviar({ text: payload.texto_sem_botao || payload.text }); }
          catch (err2: any) {
            const msg2 = String(err2?.message || err2);
            if (classificarFalha(msg2) !== 'incerto') throw err2;
            incerto = msg2;
          }
        } else if (falha === 'limite') {
          // Limite de volume da Meta: nada saiu. Sobe pro catch de fora, que reagenda (nunca o card-com-link,
          // que seria mais um envio contra o limite).
          throw err;
        } else if (falha === 'incerto') {
          // NÃO reenvia: o 500/code 1 da Meta já entregou mensagem antes, e o
          // reenvio é que colocou a mesma DM duas vezes no celular do lead.
          incerto = msg;
        } else if (payload?.button?.url || payload?.buttons?.length || payload?.cards?.length) {
          // Card recusado de vez (falha real, então nada saiu — não duplica).
          // A pessoa não pode ficar sem o link só porque o card não passou.
          // Com vários destinos vão todos, um por linha e com o rótulo na frente:
          // uma pilha de URLs sem dizer qual é qual não ajuda ninguém.
          const urls: string[] = payload.cards?.length
            ? payload.cards.flatMap((c: any) => (c.buttons || []).map((b: any) => `${b.title}: ${b.url}`))
            : payload.buttons?.length
              ? payload.buttons.map((b: any) => `${b.title}: ${b.url}`)
              : [payload.button.url];
          logger.error('ig', 'card com botão recusado, reenviando texto com o link', err);
          const cabeca = payload.text || 'Escolha por onde quer começar:';
          resp = await enviar({ text: cabeca + '\n\n' + urls.join('\n') });
        } else {
          throw err;
        }
      }

      if (incerto) {
        // Nem 'sent' (seria mentira na métrica) nem 'failed' (dispararia o
        // "me chama no direct" público pra quem provavelmente JÁ recebeu).
        await supabase.from('ig_queue').update({ status: 'incerto', erro: incerto.slice(0, 300) }).eq('id', item.id);
        // Conta no teto anti-ban: pro Instagram, provavelmente saiu mesmo.
        await carimbarEnvioIg(item.id, contaIgId);
        await logEvent('incerto', item.id, { tipo: item.tipo, recipient: item.recipient, erro: incerto.slice(0, 300) });
        incertos++;
        // O lembrete continua agendado: ele exige janela de 24h aberta, então só
        // sai se a pessoa responder — e responder é a prova de que a DM chegou.
        if (item.payload?.l1h?.to) await agendarLembrete1h(item.automation_id, item.payload.l1h, contaIgId);
        if (seqAgendar?.passos?.length) await agendarSequencia(item.automation_id, seqAgendar, conta);
        if (i < fila.length - 1) await dormir(sorteioSpacing());
        continue;
      }

      // message_id é a prova de que a Meta criou a mensagem (200 sozinho não é).
      await supabase.from('ig_queue').update({ status: 'sent', message_id: resp?.message_id || resp?.id || null, resposta: resp || null }).eq('id', item.id);
      await carimbarEnvioIg(item.id, contaIgId);
      await logEvent('sent', item.id, { tipo: item.tipo, recipient: item.recipient, message_id: resp?.message_id || null });
      enviados++;
      // Só agora avisa publicamente "olha no direct" — a DM realmente saiu.
      // Com IG_CLASSES_ON: 20 ou mais public_reply enviadas na última hora = o "olha no direct" fica de fora (a DM já saiu).
      if (item.tipo === 'private_reply' && item.payload?.pub_ok && !(classesLigadas() && !contaIgId && await publicasEnviadasNaHora(contaIgId) >= tetoPubOkHora())) {
        await enqueue({ tipo: 'public_reply', automation_id: item.automation_id, recipient: item.recipient, payload: { text: item.payload.pub_ok, origem: item.payload.origem }, needs_window: false }, contaIgId);
      }
      // …e agora começa a contar 1h pro lembrete. Aqui, e não no comentário,
      // porque o pedido do dono é "1h depois que a DM foi enviada".
      if (item.payload?.l1h?.to) await agendarLembrete1h(item.automation_id, item.payload.l1h, contaIgId);
      if (seqAgendar?.passos?.length) await agendarSequencia(item.automation_id, seqAgendar, conta);
    } catch (err: any) {
      const msgErr = String(err?.message || err);
      if (classificarFalha(msgErr) === 'limite') {
        // A Meta barrou por volume: não é falha da pessoa. Reagenda +15 min, NÃO publica o "me chama no
        // direct" e PARA a rodada (insistir com a Meta limitando é pedir bloqueio maior).
        logger.error('ig', `limite da Meta no envio ${item.tipo}, reagendado`, err);
        await adiarPorLimite(item, msgErr);
        adiados++;
        reason = 'limite_meta';
        break;
      }
      await supabase.from('ig_queue').update({ status: 'failed', erro: msgErr.slice(0, 300) }).eq('id', item.id);
      logger.error('ig', `envio ${item.tipo} falhou`, err);
      await perguntaFalhouDeVez(item);
      // DM não entrou (comentário de anúncio costuma barrar): pede publicamente
      // pra pessoa chamar no direct, que aí a janela abre pelo lado dela.
      if (item.tipo === 'private_reply' && item.payload?.pub_fail) {
        await enqueue({ tipo: 'public_reply', automation_id: item.automation_id, recipient: item.recipient, payload: { text: item.payload.pub_fail, origem: item.payload.origem }, needs_window: false }, contaIgId);
      } else if (item.tipo === 'private_reply' || item.payload?.reserva || item.payload?.trava_card) {
        // Sem DM e sem recado público: a pessoa não recebeu nada, então a reserva de 7 dias não pode ficar de pé.
        // (DM com `intervalo_dm_horas` também carrega a reserva.)
        await liberarReservaPessoa(item);
      }
    }
    if (i < fila.length - 1) await dormir(sorteioSpacing());
  }
  return { enviados, pulados, incertos, ...(adiados ? { adiados } : {}), ...(reason ? { reason } : {}) };
}

// ── REFRESH DO TOKEN (semanal) ──────────────────────────────────────────────────
/** Renova UMA conta (janela de 14 dias própria). Nunca lança: a falha de uma não pode parar as outras. */
async function renovarConta(cfg: { id?: number; access_token?: string; token_expires_at?: string }): Promise<{ ok: boolean; reason?: string }> {
  if (!cfg.access_token) return { ok: false, reason: 'sem_token' };
  // Só renova se faltar menos de ~14 dias (token dura 60d).
  if (cfg.token_expires_at) {
    const faltam = new Date(cfg.token_expires_at).getTime() - Date.now();
    if (faltam > 14 * 24 * 3600 * 1000) return { ok: true, reason: 'ainda_valido' };
  }
  try {
    const { token, expiresIn } = await refreshLongToken(cfg.access_token);
    await atualizarTokenConta(cfg.id ?? 1, token, new Date(Date.now() + expiresIn * 1000).toISOString());
    return { ok: true };
  } catch (err: any) { logger.error('ig', 'refresh token falhou', err); return { ok: false, reason: String(err?.message || err) }; }
}

export async function refreshIgToken(): Promise<{ ok: boolean; reason?: string }> {
  if (!ligado()) return { ok: false, reason: 'desligado' };
  // Todas as contas com token, ligadas ou não (a padrão primeiro): renovar não custa nada e evita perder o login.
  const contas = await listarContasComToken();
  if (!contas.length) return { ok: false, reason: 'sem_token' };
  const resultados: { ok: boolean; reason?: string }[] = [];
  for (const c of contas) resultados.push(await renovarConta(c));
  if (resultados.length === 1) return resultados[0];
  const falhas = resultados.filter(r => !r.ok).map(r => r.reason).filter(Boolean);
  if (falhas.length) return { ok: false, reason: falhas.join(' | ') };
  return resultados.every(r => r.reason === 'ainda_valido') ? { ok: true, reason: 'ainda_valido' } : { ok: true };
}
