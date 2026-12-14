// ─────────────────────────────────────────────────────────────────────────────
// AVISO DE VENDA NO GRUPO DE VENDAS (14/12/2026). Desenho copiado do aviso de orçamento (orcamentoGrupo.ts), que é quem manda aqui:
// claim atômico em system_state, travas e espaçamento da linha IO, a "vez" de 2 min, trava de 4xx do mesmo grupo, erro ambíguo = `falhou`
// + 1 e-mail sem reenviar, compra pendente do SolarDoc com prioridade, uma reserva por cliente. Roda DENTRO de GET /cron/orcamento-aviso,
// ANTES da varredura de orçamento (venda tem prioridade).
//
// VENDA = o dono apertou o botão Venda no Gerador, de qualquer produto. Duas fontes (vendaGrupoFontes.ts), A (propostas) antes de B
// (agendamentos), para a mais rica ganhar quando as duas aparecem juntas.
//
//  - SEMENTE (anti-banimento): não há data do fechamento, então não há janela de tempo. Marcador `venda_aviso:desde`. Sem ele, a rodada
//    só SEMEIA: grava claim `previo` (sem enviar e SEM reservar o cliente) para cada venda lida, grava o marcador e termina com 0 envios.
//    Só avisa venda sem claim. Semente exige as duas fontes lidas: leitura parcial não semeia nem grava o marcador.
//  - UMA MENSAGEM POR VENDA (decisão do dono): claim `venda_aviso:p:<codigo>` / `venda_aviso:a:<id>`. Desfazer e refazer a venda, ou
//    editá-la, NÃO reavisa (o claim já existe).
//  - UM AVISO POR CLIENTE: `venda_aviso_cliente:<hash>` (a chave é a de orcamentoGrupoCliente.ts, 30 dias, mesma semântica): a reserva só
//    fica quando o aviso SAIU. A 2ª venda do cliente, por outra porta, vira `duplicado_cliente` (terminal, silenciosa, sem gastar vez nem teto).
//  - A MESMA VENDA PELAS DUAS PORTAS (vendaGrupoLigacao.ts): a identidade canônica é o card, pela ligação `venda_solar:<card>`. A proposta ligada
//    ao card X é a mesma venda que `a:X`: herda o estado terminal dele (silencioso), assume o `aguardando` dele (atômico, e manda a mensagem RICA da A)
//    ou, sem `a:X`, envia e grava `a:X` também. A B cujo card está ligado a uma A lida agora some da lista. Leitura da ligação que falha pula a rodada.
//  - DISJUNTOR: semente com 0 vendas não grava o marcador; numa rodada normal, mais de 5 vendas sem claim de uma vez NÃO enviam nada: viram `previo`
//    e sai 1 e-mail ao dono (algo errado nas fontes, e não 6 vendas reais, é o que se espera de um aviso a cada 2 min).
//  - ESPERA DA FONTE B (corrida do eletroposto: o card vira `fechou` antes do `pos_venda`): na 1ª vez que a venda aparece, o claim vira `aguardando`
//    (com `visto`; não terminal, sem reservar cliente, sem gastar vez nem teto). Só envia quando já existe o `pos_venda` ou passaram 10 min do
//    1º visto (aí sai sem Valor). Aguardando → enviando é o update condicional de `tomar` (atômico: dois ticks não mandam a mesma). Se a A (mais rica)
//    aparecer nesse intervalo, ela envia primeiro e a B vira `duplicado_cliente`. A semente continua gravando `previo` direto.
//  - Estados: previo | aguardando | enviando | enviado | pendente (retentável, até 5) | falhou | duplicado_cliente. Sem `expirado`: não há data para expirar.
//  - Envio: `enviarAoGrupo(..., CHAVE_TRAVA_ORCAMENTO, 0)` (o destino é o mesmo grupo, a trava é a mesma), retries = 0, no máximo 2 por rodada.
//  - Teto próprio de 12 avisos/h (balde `venda_aviso:`), além dos 40/h da linha. Kill-switch: VENDA_AVISO_OFF=1. Grupo: ZAPI_VENDA_GRUPO_ID,
//    senão ZAPI_ORCAMENTO_GRUPO_ID, senão a constante GRUPO_ORCAMENTOS_ID (o grupo VENDAS da linha IO).
//  - TODA proposta ligada que fecha em estado final (enviado, previo, duplicado_cliente, falhou) fecha também o `a:<card>` (fecharCard, sem sobrescrever
//    terminal), em varredura no começo da rodada e no ato. O carimbo do envio leva as DUAS chaves (proposta e card): se o processo cair entre o envio
//    e a gravação, os dois fecham como enviado pelo carimbo.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { CHAVE_VEZ_AVULSA, tomarChave, devolverChave, enviarAoGrupo } from '../solardoc/avisoGrupoSolardoc';
import { CHAVE_TRAVA_ORCAMENTO, iso, gravarEstado, tomar, type LinhaClaim } from './orcamentoGrupoClaim';
import { chaveCliente, verReserva, decidirCliente, reservarCliente, liberarCliente } from './orcamentoGrupoCliente';
import { grupoOrcamentos, emailDono, porQueNaoAgora, provadoNaoEnviado } from './orcamentoGrupoEnvio';
import { montarTextoVenda, type VendaItem } from './vendaAvisoTexto';
import { lerVendasPropostas, lerVendasAgendamentos } from './vendaGrupoFontes';
import { ehTerminal, lerCardsLigados, unificarPortas, chaveDoCard, herdar, devolverCard, fecharCard } from './vendaGrupoLigacao';

export const PREFIXO_CLAIM_VENDA = 'venda_aviso:';
export const CHAVE_SEMENTE_VENDA = 'venda_aviso:desde';
export const PREFIXO_CLIENTE_VENDA = 'venda_aviso_cliente:';
export const chaveVenda = (id: string): string => `${PREFIXO_CLAIM_VENDA}${id}`;

const MAX_POR_EXECUCAO = 2;
const MAX_TENTATIVAS = 5;
export const ESPERA_POS_VENDA_MS = 10 * 60_000;
/** Mais que isto de vendas sem claim de uma vez, numa rodada normal, é sinal de erro nas fontes: nenhuma é enviada. */
export const LIMITE_DISJUNTOR = 5;

export interface ResultadoVenda {
  /** Por que não enviou nada (ou parou no meio): desligado, sem_grupo, erro_leitura, semente, trava_4xx, teto, espacando, vez_ocupada... */
  motivo?: string;
  candidatos: number;
  enviados: number;
  falhas: number;
  pendentes: number;
  duplicados?: number;
  /** Só na rodada da semente (ou do disjuntor): quantas vendas viraram `previo`. */
  semeados?: number;
  /** Só no dry: o que seria enviado, com o texto. A rota NÃO devolve o texto. */
  itens?: Array<{ codigo: string; tipo: VendaItem['tipo']; texto: string }>;
}

const vazio = (motivo?: string): ResultadoVenda => ({ motivo, candidatos: 0, enviados: 0, falhas: 0, pendentes: 0 });
export const desligadoVenda = (): boolean => /^(1|true)$/i.test((process.env.VENDA_AVISO_OFF || '').trim());
/** ZAPI_VENDA_GRUPO_ID, senão ZAPI_ORCAMENTO_GRUPO_ID, senão a constante do grupo VENDAS (mesmas recusas do orçamento). */
export const grupoVenda = (): string => ((process.env.ZAPI_VENDA_GRUPO_ID || '').trim() ? grupoOrcamentos('ZAPI_VENDA_GRUPO_ID') : grupoOrcamentos());

/** Semeia: claim `previo` para cada venda lida e o marcador. Devolve quantas semeou, ou null se algo falhou (sem marcador: repete). */
async function semear(itens: VendaItem[], gravarMarcador = true): Promise<number | null> {
  const em = iso(Date.now());
  for (const v of itens) {
    const { error } = await supabase.from('system_state')
      .insert({ key: chaveVenda(v.id), value: { tipo: v.tipo, estado: 'previo', tentativas: 0, em }, updated_at: em });
    if (error && (error as { code?: string }).code !== '23505') { logger.error('venda-aviso', 'semear o claim falhou: sem marcador, tenta de novo', { erro: error.message }); return null; }
  }
  if (!gravarMarcador) return itens.length;
  const { error } = await supabase.from('system_state').insert({ key: CHAVE_SEMENTE_VENDA, value: { desde: em, semeados: itens.length }, updated_at: em });
  if (error && (error as { code?: string }).code !== '23505') { logger.error('venda-aviso', 'gravar o marcador da semente falhou', { erro: error.message }); return null; }
  return itens.length;
}

/** O marcador existe? null = a leitura falhou. */
async function haSemente(): Promise<boolean | null> {
  const { data, error } = await supabase.from('system_state').select('key').eq('key', CHAVE_SEMENTE_VENDA).maybeSingle();
  if (error) return null;
  return !!data;
}

async function encerrarDuplicado(chave: string, tipo: VendaItem['tipo'], claim: LinhaClaim | undefined): Promise<boolean> {
  const tomada = await tomar(chave, tipo, claim);
  if (!tomada.ok) return false;
  await gravarEstado(chave, 'duplicado_cliente', tipo, tomada.tentativas);
  return true;
}

/** Há quanto tempo a venda foi vista pela 1ª vez (ms). Sem data legível: Infinity (nunca prende a venda para sempre). */
function idadeDoVisto(claim: LinhaClaim, agora: number): number {
  const visto = Date.parse(String(claim.value?.visto ?? claim.value?.em ?? claim.updated_at ?? ''));
  return Number.isFinite(visto) ? agora - visto : Infinity;
}

/** Fonte B sem `pos_venda` ainda dentro da espera de 10 min (ou ainda sem claim, o que na rodada real vira `aguardando`). */
function emEspera(v: VendaItem, claim: LinhaClaim | undefined, agora: number): boolean {
  if (v.fonte !== 'agendamento' || v.posVenda) return false;
  if (!claim) return true;
  return claim.value?.estado === 'aguardando' && idadeDoVisto(claim, agora) < ESPERA_POS_VENDA_MS;
}

/** 1ª vez da B sem pos_venda: grava `aguardando` (atômico por insert; 23505 = outro tick já gravou). Nunca lança. */
async function marcarAguardando(chave: string, tipo: VendaItem['tipo']): Promise<void> {
  const em = iso(Date.now());
  const { error } = await supabase.from('system_state')
    .insert({ key: chave, value: { tipo, estado: 'aguardando', tentativas: 0, em, visto: em }, updated_at: em });
  if (error && (error as { code?: string }).code !== '23505') logger.warn('venda-aviso', 'gravar o aguardando falhou (a venda segue sem claim)', { erro: error.message });
}

export interface OpcoesVenda { dry?: boolean }

export async function varrerVendasNovas(opts: OpcoesVenda = {}): Promise<ResultadoVenda> {
  const dry = !!opts.dry;
  if (desligadoVenda()) { logger.info('venda-aviso', 'VENDA_AVISO_OFF ligado: varredura não envia nada'); return vazio('desligado'); }
  const grupo = grupoVenda();
  if (!grupo) { logger.error('venda-aviso', 'sem id válido do grupo de vendas: nenhum aviso é enviado (ZAPI_VENDA_GRUPO_ID / ZAPI_ORCAMENTO_GRUPO_ID / GRUPO_ORCAMENTOS_ID)'); return vazio('sem_grupo'); }

  // 1) As duas fontes, A antes de B, e a ligação card→proposta. Qualquer leitura que falha pula a rodada (a semente não pode sair pela metade).
  const a = await lerVendasPropostas();
  const b = a.ok ? await lerVendasAgendamentos() : a;
  if (!a.ok || !b.ok) return vazio('erro_leitura');
  const ligados = await lerCardsLigados();
  if (!ligados) return vazio('erro_leitura');
  const vistos = new Set<string>();
  const todos = [...a.itens, ...b.itens].filter(v => !vistos.has(v.id) && !!vistos.add(v.id));
  const itens = unificarPortas(a.itens, b.itens, ligados);

  // 2) Semente (com todas as vendas lidas, inclusive as B que a unificação tirou da lista). Sem nenhuma venda não há o que semear: sem marcador.
  const semeada = await haSemente();
  if (semeada === null) return vazio('erro_leitura');
  if (!semeada) {
    if (!todos.length) { logger.warn('venda-aviso', 'semente com 0 vendas: marcador não gravado, tenta de novo no próximo tick'); return vazio('semente_vazia'); }
    if (dry) return { ...vazio('semente'), semeados: todos.length, itens: [] };
    const n = await semear(todos);
    if (n === null) return vazio('erro_semente');
    logger.info('venda-aviso', `semente gravada: ${n} venda(s) existentes marcadas como previas, nenhuma enviada`);
    return { ...vazio('semente'), semeados: n };
  }
  if (!itens.length) return vazio();

  // 3) Quais já têm claim (blocos de 100 chaves: a URL do PostgREST tem limite). A A ligada também lê o claim do card.
  const claims = new Map<string, LinhaClaim>();
  const chaves = [...new Set(itens.flatMap(v => [chaveVenda(v.id), ...(v.card ? [chaveDoCard(v.card)] : [])]))];
  for (let i = 0; i < chaves.length; i += 100) {
    const { data, error } = await supabase.from('system_state').select('key, value, updated_at').in('key', chaves.slice(i, i + 100));
    if (error) { logger.warn('venda-aviso', 'ler os claims falhou: varredura pulada', { erro: error.message }); return vazio('erro_leitura'); }
    for (const c of (data ?? []) as LinhaClaim[]) claims.set(c.key, c);
  }
  const doCard = (v: VendaItem): LinhaClaim | undefined => (v.card ? claims.get(chaveDoCard(v.card)) : undefined);
  // 3b) Proposta ligada já em estado final (enviada antes da ligação existir, semeada, duplicada, falhou): o card fecha junto, para nunca voltar como
  //     venda nova se a proposta sair da leitura (venda desfeita, ou fora das 200 mais novas).
  if (!dry) {
    for (const v of itens) {
      const estadoP = claims.get(chaveVenda(v.id))?.value?.estado;
      if (!v.card || !estadoP || !ehTerminal(claims.get(chaveVenda(v.id))) || ehTerminal(doCard(v))) continue;
      await fecharCard(chaveDoCard(v.card), String(estadoP), v.tipo, doCard(v));
      const { data } = await supabase.from('system_state').select('key, value, updated_at').eq('key', chaveDoCard(v.card)).maybeSingle();
      if (data) claims.set(chaveDoCard(v.card), data as LinhaClaim);
    }
  }
  const candidatos = itens.filter(v => !ehTerminal(claims.get(chaveVenda(v.id))));

  // 4) Disjuntor: venda sem claim de uma vez, em quantidade que não é de venda real. Só conta o que mandaria mensagem (a herdada do card, não).
  const semClaim = itens.filter(v => !claims.has(chaveVenda(v.id)));
  const novas = semClaim.filter(v => !ehTerminal(doCard(v)));
  if (novas.length > LIMITE_DISJUNTOR) {
    if (dry) return { ...vazio('disjuntor'), candidatos: novas.length, itens: [] };
    const n = await semear(todos, false);                    // TODAS as lidas, inclusive os cards que a unificação tirou da lista (insert; o que já tem claim fica)
    if (n === null) return vazio('erro_semente');            // não gravou: sem e-mail agora (senão repetiria a cada 2 min); o próximo tick tenta de novo
    logger.error('venda-aviso', `disjuntor: ${novas.length} venda(s) sem claim de uma vez; nenhuma enviada`);
    await emailDono(
      `Aviso de venda segurado (${novas.length} vendas de uma vez)`,
      `Apareceram ${novas.length} vendas sem aviso ao mesmo tempo (o limite é ${LIMITE_DISJUNTOR}). Para não despejar mensagens no grupo, nenhuma foi enviada e todas foram marcadas como já avisadas. Se alguma é venda nova de verdade, avise o time à mão.`,
    );
    return { ...vazio('disjuntor'), candidatos: novas.length, semeados: n };
  }

  if (dry) {
    // O que sairia: a 1ª de cada cliente (e só se o cliente não foi avisado nos últimos 30 dias).
    const jaVistos = new Set<string>();
    const unicos: VendaItem[] = [];
    for (const v of candidatos) {
      if (ehTerminal(doCard(v))) continue;                                     // o card já tem aviso: herda, não envia
      if (emEspera(v, claims.get(chaveVenda(v.id)), Date.now())) continue;     // B esperando o pos_venda: não sairia agora
      const cc = chaveCliente({ cliente_nome: v.cliente, cliente_cidade: v.cidade }, PREFIXO_CLIENTE_VENDA);
      if (cc) {
        if (jaVistos.has(cc) || (await verReserva(cc, v.id)).situacao === 'ocupada') continue;
        jaVistos.add(cc);
      }
      unicos.push(v);
    }
    return { candidatos: unicos.length, enviados: 0, falhas: 0, pendentes: unicos.length,
      itens: unicos.map(v => ({ codigo: v.id, tipo: v.tipo, texto: montarTextoVenda(v) })) };
  }
  if (!candidatos.length) return vazio();

  // 5) Envia, no máximo 2, parando na primeira trava (sem dormir).
  const r: ResultadoVenda = { candidatos: candidatos.length, enviados: 0, falhas: 0, pendentes: 0, duplicados: 0 };
  let tentados = 0;
  let falhouDeVez = 0;
  for (const v of candidatos) {
    if (tentados >= MAX_POR_EXECUCAO) { r.motivo = r.motivo ?? 'limite_por_execucao'; break; }
    const chave = chaveVenda(v.id);
    const chaveCard = v.card ? chaveDoCard(v.card) : null;
    const claimCard = doCard(v);

    // A mesma venda já foi tratada pelo card (enviada, semeada, duplicada ou falhou): herda em silêncio, sem gastar vez, teto nem espaçamento.
    if (chaveCard && ehTerminal(claimCard)) {
      if (await herdar(chave, String(claimCard!.value?.estado), v.tipo, claims.get(chave))) r.duplicados!++;
      continue;
    }

    // Um aviso por cliente: decidido ANTES das travas da linha (a duplicada não gasta vez, teto nem espaçamento).
    const cliente = chaveCliente({ cliente_nome: v.cliente, cliente_cidade: v.cidade }, PREFIXO_CLIENTE_VENDA);
    if (cliente) {
      const dec = await decidirCliente(cliente, v.id, chaveVenda);
      if (dec.decisao === 'duplicado') {
        if (await encerrarDuplicado(chave, v.tipo, claims.get(chave))) r.duplicados!++;
        if (chaveCard) await fecharCard(chaveCard, 'duplicado_cliente', v.tipo, claimCard);
        continue;
      }
      if (dec.decisao !== 'livre') continue;                 // o dono da reserva ainda está em voo: espera
    }
    // Espera da fonte B (só depois da decisão do cliente: se a A já avisou, a B vira duplicada acima). Não gasta vez, teto nem espaçamento.
    if (emEspera(v, claims.get(chave), Date.now())) {
      if (!claims.has(chave)) await marcarAguardando(chave, v.tipo);
      continue;
    }
    const trava = await porQueNaoAgora(PREFIXO_CLAIM_VENDA);
    if (trava) { r.motivo = trava; break; }
    const tomada = await tomar(chave, v.tipo, claims.get(chave));
    if (!tomada.ok) continue;
    // O claim do card vai junto, ATÔMICO (aguardando/pendente → enviando, ou insert se não existe): o tick da B não manda a versão pobre ao mesmo tempo.
    const soltarCard = async (): Promise<void> => { if (chaveCard) await devolverCard(chaveCard, claimCard, v.tipo); };
    if (chaveCard) {
      const duplaTomada = await tomar(chaveCard, v.tipo, claimCard);
      if (!duplaTomada.ok) { await gravarEstado(chave, 'pendente', v.tipo, tomada.tentativas); continue; }
    }
    if (cliente) {
      const reserva = await reservarCliente(cliente, v.id, v.tipo);
      if (!reserva.ok) {
        await gravarEstado(chave, 'pendente', v.tipo, tomada.tentativas);
        await soltarCard();
        if (reserva.motivo === 'erro') { r.motivo = 'erro_reserva'; break; }
        continue;
      }
    }
    if (!(await tomarChave(CHAVE_VEZ_AVULSA, 2 * 60_000))) {
      await gravarEstado(chave, 'pendente', v.tipo, tomada.tentativas);
      await soltarCard();
      await liberarCliente(cliente, v.id);
      r.motivo = 'vez_ocupada';
      break;
    }

    tentados++;
    const texto = montarTextoVenda(v);
    const env = await enviarAoGrupo(grupo, texto, chaveCard ? [chave, chaveCard] : [chave], CHAVE_TRAVA_ORCAMENTO, 0);   // retries = 0: 5xx/rede é ambíguo de verdade
    if (env.ok) {
      await gravarEstado(chave, 'enviado', v.tipo, tomada.tentativas + 1);   // a reserva do cliente fica: o aviso saiu
      if (chaveCard) await gravarEstado(chaveCard, 'enviado', v.tipo, tomada.tentativas + 1);
      r.enviados++;
      continue;
    }
    const tentativas = tomada.tentativas + 1;
    const provado = provadoNaoEnviado(env.erro);
    r.falhas++;
    logger.error('venda-aviso', `envio ao grupo falhou (tentativa ${tentativas} de ${MAX_TENTATIVAS}${provado ? '' : ', ambíguo: não reenvia'})`, { id: v.id, erro: String(env.erro) });
    if (provado) await devolverChave(CHAVE_VEZ_AVULSA);
    if (!provado || tentativas >= MAX_TENTATIVAS) {
      const extra = { erro: String(env.erro).slice(0, 200), ambiguo: !provado };
      await gravarEstado(chave, 'falhou', v.tipo, tentativas, extra);
      if (chaveCard) await gravarEstado(chaveCard, 'falhou', v.tipo, tentativas, extra);
      await liberarCliente(cliente, v.id);
      falhouDeVez++;
      await emailDono(
        `Aviso de venda não chegou ao grupo (${v.id})`,
        provado
          ? `O WhatsApp falhou ${MAX_TENTATIVAS} vezes ao enviar este aviso de venda ao grupo. Segue o conteúdo:`
          : 'O envio deste aviso de venda ao grupo deu erro que NÃO prova que a mensagem não saiu (timeout, 5xx ou rede). Para não duplicar no grupo, não foi reenviado: confira o grupo. Segue o conteúdo:',
        texto,
      );
    } else {
      await gravarEstado(chave, 'pendente', v.tipo, tentativas, { erro: String(env.erro).slice(0, 200) });
      await soltarCard();
      await liberarCliente(cliente, v.id);
    }
    r.motivo = r.motivo ?? 'falha_envio';
    break;
  }
  r.pendentes = Math.max(0, r.candidatos - r.enviados - falhouDeVez - (r.duplicados ?? 0));
  return r;
}
