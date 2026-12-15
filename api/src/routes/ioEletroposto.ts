import { Router, Request, Response } from 'express';
import { supabaseGerador } from '../utils/supabaseGerador';
// Os eventos do funil vivem em pc_eventos, no projeto solardoc-pro.
import { supabase as supabasePc } from '../utils/supabase';
import { sendWhatsApp, linhaEmCooldown } from '../services/agents/zapiClient';
import { fichaSubstituiAviso } from '../services/agentes5040/chaves';
import { logger } from '../utils/logger';
import { pularAvisoInterno } from '../services/io/avisosInternosEletroposto';
import { ehOrigemEletroposto } from '../services/agenda/origemEtiqueta';
import { montarFunil, FUNIL_COLUNAS, type EventoFunil, type ResultadoFunil } from '../services/io/funilEletroposto';
import { criarCacheDeMontagem } from '../services/io/centralAgentesCache';
import { agendaFechadaNoIso, MOTIVO_FECHADA } from '../services/agenda/agendaFechada';
import { ehAlmocoNoIso } from '../services/agenda/almoco';
// A dica de "quem está perto" no aviso: quem tem o ponto procura investidor e
// vice-versa. Falha aqui nunca segura o aviso — devolve bloco vazio.
import { blocoParesSeguro, pool, montarPares, MAX_PARES, TETO_KM } from '../services/io/eletropostoPares';
// Estudo do local: o card já sai com a pré-nota e o link da página.
import { extraDoCard, garantirEstudo } from '../services/io/eletropostoEstudoGarantir';
import { FILTRO_NAO_OCUPA } from '../services/agenda/salaDeEspera';
import { ocupacoesSolar } from '../services/agenda/solarOcupacao';
import { lerPaginado } from '../utils/lerPaginado';
import { geocodificarLote, ItemGeo } from '../services/io/eletropostoGeo';
import { geoLimiter, funilEletropostoLimiter, rascunhoEletropostoLimiter } from '../middleware/rateLimiter';
import { sanearRascunho, guardarRascunho, encerrarSaiuEletroposto } from '../services/io/eletropostoSaiuRascunho';
import { enviarQuizMeta, navegadorDe, eventIdDe, capitalMinimo, CAPITAL_QUENTE, idDoTelefone } from '../utils/capiQuiz';
import { registrarSchedulePagina } from '../services/meta/capiPagina';
// O rodízio e o gravador do card saíram daqui para um serviço (10/10/2026): a
// agente de investidores grava o mesmo card e não pode importar a rota.
import { cidadeParaGravar } from '../services/io/cidadeCanonica';
import { rastreioDaRequisicao } from '../services/rastreio/gravarRastreioCard';
import { cadastrarInteresse, listarInteressesAdmin, nexusInteresseLimiter } from './nexusInteresse';
import { cadastrarPedidoProduto, listarProdutosAdmin, nexusProdutoLimiter } from './nexusProduto';
import { authMiddleware } from '../middleware/auth';
import { adminMiddleware } from '../middleware/adminAuth';
import { DONOS_EP, ORIGEM_LP_EP, ORIGEM_AGENTE_EP, consultaDoRodizio, donoDaVez, gravarCardEletroposto } from '../services/io/eletropostoCard';
// A marca da etiqueta de negócio do card (`etiqueta_card:<id>`), a mesma que o
// /gerador grava: desde 13/10/2026 o card da LP já nasce com ela.
import { guardarEtiquetaDoCard, guardarTipoDoCard, lerTipoDoCard } from '../services/agenda/etiquetaCard';
import { cancelarToquesPorRef } from '../services/instagram/igRef';
// O aviso próprio dos três tipos do card (cotista, arrendamento, integrador).
import { ehTipoDoAviso, montarAvisoDoTipo, ROTULO_DO_TIPO } from '../services/io/eletropostoAvisoTipo';

// ─────────────────────────────────────────────────────────────────────────────
// Alerta de lead novo da LP do Eletroposto (/io/eletroposto) no WhatsApp da equipe.
//
// A LP é HTML público: não pode guardar segredo nenhum. Então este endpoint é
// público e se protege sozinho:
//   1. NÃO confia no corpo do request — recebe só um id e LÊ a ficha do banco.
//      Ninguém consegue forjar o conteúdo da mensagem.
//   2. Só alerta ficha com created_by='lp_eletroposto' (não vaza o CRM inteiro).
//   3. Só alerta ficha criada nos últimos 10 min — mata replay de lead antigo.
//   4. Idempotente por id em memória — reenviar o mesmo id não redispara.
// Sem (3)+(4), um curl em loop viraria spam no WhatsApp do Thiago e a linha
// tomaria ban (a linha é a MESMA do atendimento humano).
//
// Não passa pelo lineThrottle de propósito: aquele teto existe pra outbound a
// ESTRANHOS (risco de denúncia). Aqui é recado interno pra 2 contatos salvos —
// gastar a cota da Bia com isto faria ela deixar de recuperar venda.
// ─────────────────────────────────────────────────────────────────────────────

const router = Router();

export const EQUIPE: Record<string, string> = {
  thiago: '34991360223',
  diego: '34991360172',
};

const JANELA_MS = 10 * 60 * 1000;
const jaAvisado = new Set<number>();

const soDigitos = (s: string) => (s || '').replace(/\D/g, '');

export function montarMensagem(a: any, extra: { estudoUrl?: string; preNota?: number; tipo?: string | null } = {}): string {
  const quando = a.quando
    ? new Date(a.quando).toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit',
        month: '2-digit', hour: '2-digit', minute: '2-digit',
      })
    : 'sem horário';

  // ── O CARD ENXUTO DO TIPO SÓ SERVE A FICHA SEM NOTA (13/10/2026) ───────────
  // Integrador e investidor sem local não respondem as perguntas do ponto, e o aviso
  // de baixo saía "SEM NOTA, ficha antiga", todo de traços: eles ganham o card do
  // tipo. Mas a landing grava `cotista` também no investidor COM local e
  // `arrendamento` na trilha do ponto, e essas fichas TÊM a linha `NOTA n`: o card
  // enxuto perderia nota, endereço, pré-nota, estudo, vagas, modelo e simulação.
  // Elas seguem com o aviso completo de sempre, só ganhando no topo a linha do tipo.
  // Sem `tipo` (ficha antiga, página em cache, leitura que falhou) nada muda.
  const temLinhaDeNota = /^NOTA [123]\b/m.test(String(a.observacao || ''));
  if (ehTipoDoAviso(extra.tipo) && !temLinhaDeNota) {
    return montarAvisoDoTipo(extra.tipo, {
      nome: a.cliente_nome, telefone: a.cliente_telefone, cidade: a.cidade,
      quando, consultor: a.vendedor_nome, observacao: a.observacao,
    });
  }

  // A observação já vem estruturada da LP: perfil, nota, ponto, forma de investir,
  // decisor, entrada trifásica e a simulação. Cada rótulo aqui é o mesmo string que a
  // LP escreve em `obs` (dashboard/public/io/eletroposto/index.html) — renomear um lado
  // sem o outro faz a linha virar "—" em silêncio.
  const obs: string[] = String(a.observacao || '').split('\n').filter(Boolean);
  // A LP trocou o travessão pelo ponto médio ("LP ELETROPOSTO · Posto"); casar só o
  // travessão deixava o prefixo inteiro na linha do perfil do card.
  const perfil = (obs[0] || '').replace(/^LP ELETROPOSTO\s*[—·]\s*/, '') || '—';
  const linha = (rot: string) => obs.find(l => l.startsWith(rot))?.replace(rot, '').trim() || '—';
  const tem = (rot: string) => obs.some(l => l.startsWith(rot));

  // A nota (1-3) substitui os ♻️: ela carrega o que o consultor precisa decidir antes
  // de abrir a agenda — prioridade, o que falta e quanto o lead pontuou.
  // Vem da própria ficha (`NOTA 3 · 10/11 pts`).
  //
  // ── O PLANO B ERA A TEMPERATURA, E ELE SAIU EM 03/10/2026 ────────────────
  //
  // Ordem do Thiago: "eletroposto não tem temperatura mais (frio, morno e
  // quente), mantém no solar". Com a temperatura fora da tela do eletroposto,
  // nenhuma ficha NOVA vai ter o campo preenchido, e o plano B passaria a
  // rebaixar TODA ficha sem a linha `NOTA n` pra NOTA 1 — 🔴 NUTRIÇÃO no card
  // do consultor, sobre lead que pode ser prioridade.
  //
  // Então quando a linha não vem, o card não INVENTA nota: ele diz que não sabe.
  // Nota errada é pior que nota ausente, porque ela é lida como medição.
  const m = String(a.observacao || '').match(/^NOTA ([123])\s*·\s*(\d+\/\d+ pts.*)$/m);
  const nota = m ? Number(m[1]) : 0;
  const SELO: Record<number, string> = {
    3: '🟢 *NOTA 3 — PRIORIDADE*',
    // "DEFINIR PONTO" saiu em 14/08: com o corte de quem não tem local, 3 em cada 4
    // NOTA 2 passaram a ser leads COM o ponto definido a quem falta capital ou o aval
    // de quem decide. O selo é o que o consultor lê pra priorizar — não pode mentir.
    2: '🟡 *NOTA 2 — FALTA UMA PERNA*',
    1: '🔴 *NOTA 1 — NUTRIÇÃO*',
    // Ficha sem a linha `NOTA n`: o selo DIZ que não sabe, em vez de chutar 1. O
    // `|| SELO[1]` que estava aqui engolia o 0 e devolvia 🔴 NUTRIÇÃO — ele
    // desfazia, calado, a própria correção de não inventar nota.
    0: '⚪ *SEM NOTA — ficha antiga, confira no card*',
  };
  const selo = `${SELO[nota] ?? SELO[0]}${m ? `  (${m[2]})` : ''}`;
  // Tem onde instalar e não tem como pagar: o par que fecha com quem tem o contrário.
  const paraInvestidor = tem('PONTO DISPONIVEL PARA INVESTIDOR');

  // ══ CARD PRÓPRIO DE QUEM COMPRA CARREGADOR (24/09/2026) ═══════════════════
  // A quarta porta do quiz não responde NENHUMA pergunta do ponto, e o card de
  // reunião é montado em cima delas. O primeiro card que saiu em produção trouxe
  // seis traços seguidos — Ponto, Como pretende investir, Decisor, Simulou,
  // Investimento, Resultado — e NENHUMA das seis respostas que ele deu. Ou seja:
  // o consultor recebia um card que falava de tudo que o lead não disse e calava
  // sobre tudo que ele disse.
  //
  // A NOTA também não aparece aqui de propósito. A escala 1-3 mede a situação do
  // PONTO, e este lead não tem ponto: mostrar "NOTA 3 — PRIORIDADE" seria dar a
  // ele um selo que não foi calculado. O que prioriza um comprador é outra coisa,
  // e está no cabeçalho: a potência e quantas unidades.
  if (tem('VENDA DE EQUIPAMENTO')) {
    const potencia = linha('Potência:');
    const unidades = linha('Unidades:');
    const instalacao = linha('Instalação:');
    // Os destaques vêm de MARCADOR na ficha, não de casar texto: a resposta pode
    // ser reescrita amanhã e o destaque tem que sobreviver. Os dois são vendas
    // diferentes — obra é equipe e contrato nossos; projeto e ART é o que falta
    // para quem já tem eletricista, e eletroposto montado sem ART é problema de
    // quem vendeu o equipamento.
    const comObra = tem('COM OBRA');
    const comProjeto = tem('PROJETO E ART');
    // A separação que o dono pediu em 28/09: 17 das 31 reuniões desta porta (55%)
    // querem a obra e/ou o projeto com a gente. O card diz isso na primeira tela,
    // para o consultor abrir a conversa pelo estudo do ponto e não pela tabela.
    const projetoCompleto = tem('PROJETO COMPLETO');
    // O ⛽ é o ÚNICO emoji do card, e mora só na primeira linha. Um emoji por
    // linha vira enfeite: quando tudo tem símbolo, nenhum símbolo chama. O que
    // separa as linhas aqui é o negrito do rótulo, que o WhatsApp já desenha.
    return [
      projetoCompleto ? `⛽ *PROJETO COMPLETO — ele já escolheu o carregador*` : `⛽ *COMPRA DE CARREGADOR*`,
      `*${potencia}${unidades !== '—' ? ` · ${unidades}` : ''}*`,
      ...(comObra ? [`*COM OBRA* — quer o equipamento e a instalação.`] : []),
      ...(comProjeto ? [`*PROJETO E ART* — a obra é dele, o projeto é nosso.`] : []),
      ``,
      `*Quando:* ${quando}`,
      `*Com:* ${a.vendedor_nome || '—'}`,
      ``,
      `*Cliente:* ${a.cliente_nome || '—'}`,
      `*WhatsApp:* wa.me/${soDigitos(a.cliente_telefone)}`,
      `*Cidade:* ${a.cidade || '—'}`,
      // Local e endereço (28/09/2026): até aqui esta porta chegava sem os dois, e o
      // consultor descobria na chamada se havia ponto. As duas linhas são
      // condicionais pelas fichas de 24 a 28/09, que nasceram sem elas.
      ...(tem('Ponto:') ? [`*Ponto:* ${linha('Ponto:')}`] : []),
      ...(tem('Endereço:') ? [`*Endereço:* ${linha('Endereço:')}`] : []),
      // O estudo do local agora alcança esta porta (é o `ilike '%Endereço:%'` do
      // tick), então a pré-nota e o link aparecem aqui como no card do comércio.
      ...(extra.preNota != null ? [`*Pré-nota do local:* ${extra.preNota} de 100`] : []),
      ...(extra.estudoUrl ? [`*Estudo do local:* ${extra.estudoUrl} (fica pronto em até 15 min)`] : []),
      ``,
      `*Para onde vai:* ${linha('Para onde vai:')}`,
      `*Software e app:* ${linha('Software e app:')}`,
      `*Instalação:* ${instalacao}`,
      `*Prazo:* ${linha('Prazo:')}`,
      ``,
      `_Veja no CRM: solardoc.app/gerador_`,
    ].join('\n');
  }

  return [
    `*NOVA REUNIÃO — ELETROPOSTO*`,
    ...(ehTipoDoAviso(extra.tipo) ? [`*Tipo:* ${ROTULO_DO_TIPO[extra.tipo]}`] : []),
    `${selo}`,
    ...(paraInvestidor ? [`📍 *PONTO DISPONÍVEL PARA INVESTIDOR*`] : []),
    ``,
    `*Quando:* ${quando}`,
    `*Com:* ${a.vendedor_nome || '—'}`,
    ``,
    `*Cliente:* ${a.cliente_nome || '—'}`,
    `*WhatsApp:* wa.me/${soDigitos(a.cliente_telefone)}`,
    `*Cidade:* ${a.cidade || '—'}`,
    // "Endereço:" só existe na ficha de quem respondeu ter o ponto definido (a LP
    // voltou a pedir o endereço em 14/08, atrás dessa resposta). Por isso a linha é
    // condicional: fixa, ela viraria "Endereço: —" em toda reunião de quem ainda está
    // negociando o local — ruído no lugar de informação.
    ...(tem('Endereço:') ? [`*Endereço:* ${linha('Endereço:')}`] : []),
    // Estudo do local (15/09): pré-nota calculada da ficha e o link da página que o
    // tick completa em até 15 min. Sem `extra`, o card fica igual ao de antes.
    ...(extra.preNota != null ? [`*Pré-nota do local:* ${extra.preNota} de 100`] : []),
    ...(extra.estudoUrl ? [`*Estudo do local:* ${extra.estudoUrl} (fica pronto em até 15 min)`] : []),
    // "Local é seu:" entrou em 29/08 com a régua de ponto próprio. Toda reunião nova
    // traz a linha (só agenda quem tem o local sob controle), e ela muda a conversa de
    // contrato: dono, inquilino e quem apenas representa o proprietário são três
    // negociações diferentes. Condicional pelas fichas anteriores a essa data.
    ...(tem('Local é seu:') ? [`*Local é seu:* ${linha('Local é seu:')}`] : []),
    // Vagas e valor entraram no quiz em 15/09 (as duas perguntas do concorrente que o
    // Thiago aprovou). Condicionais: só existem para quem tem local e para quem paga.
    ...(tem('Vagas disponíveis:') ? [`*Vagas:* ${linha('Vagas disponíveis:')}`] : []),
    `*Perfil:* ${perfil}`,
    // "Modelo de interesse:" entrou na ficha da REUNIÃO em 15/09 (antes só a de NOTA 1
    // tinha). Desde então a nota vem só do ponto (11/11 dono, 10/11 quem administra,
    // representa ou aluga, 9/11 local em negociação) e é o modelo que diz qual conversa
    // é: 100% nosso, 50/50 ou chave na
    // mão. Condicional pelas fichas anteriores.
    ...(tem('Modelo de interesse:') ? [`*Modelo:* ${linha('Modelo de interesse:')}`] : []),
    ...(tem('Rota de passagem:') ? [`*Rota de passagem:* ${linha('Rota de passagem:')}`] : []),
    ``,
    `*Ponto:* ${linha('Ponto:')}`,
    `*Como pretende investir:* ${linha('Como pretende investir:')}`,
    ...(tem('Quanto pretende investir:') ? [`*Quanto pretende investir:* ${linha('Quanto pretende investir:')}`] : []),
    `*Decisor:* ${linha('Decisor:')}`,
    // A pergunta saiu do quiz em 16/09/2026 (medida: não separava nada). Condicional
    // para a ficha antiga continuar mostrando a resposta que ela trouxe.
    ...(tem('Entrada trifásica:') ? [`*Entrada trifásica:* ${linha('Entrada trifásica:')}`] : []),
    ``,
    `*Simulou:* ${linha('Simulou')}`,
    `*Investimento estimado:* ${linha('Investimento estimado:')}`,
    `*Resultado:* ${(obs.find(l => l.startsWith('→')) || '—').replace('→', '').trim()}`,
    ``,
    `_Veja no CRM: solardoc.app/gerador_`,
  ].join('\n');
}

router.post('/alerta', async (req: Request, res: Response): Promise<void> => {
  const id = Number(req.body?.id);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: 'id invalido' }); return; }
  if (jaAvisado.has(id)) { res.json({ ok: true, ja_avisado: true }); return; }

  try {
    const { data, error } = await supabaseGerador
      .from('agendamentos')
      .select('id,vendedor_nome,quando,cliente_nome,cliente_telefone,cidade,temperatura,observacao,created_at,created_by,status')
      .eq('id', id)
      .eq('created_by', 'lp_eletroposto')   // só ficha da LP
      .single();

    if (error || !data) { res.status(404).json({ error: 'nao encontrado' }); return; }

    const idade = Date.now() - new Date(data.created_at).getTime();
    if (idade > JANELA_MS) { res.status(410).json({ error: 'fora da janela' }); return; }

    jaAvisado.add(id);   // marca ANTES de enviar: falha de envio não vira loop de retry
    // A linha do estudo nasce aqui para o card já sair com o link. Dois segundos no
    // máximo: estudo lento não pode segurar o aviso da reunião nova.
    const estudo = await Promise.race([
      garantirEstudo(data),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 2000)),
    ]).catch(() => null);
    // Com o interruptor `ficha` ligado o consultor dono do card recebe a ficha (tarefa ficha_5040) no lugar deste aviso
    // à equipe inteira: um aviso só por lead. O estudo acima já nasceu (o link dele segue valendo no card).
    if (await fichaSubstituiAviso(data)) { res.json({ ok: true, enviados: 0, substituido_pela_ficha: true }); return; }
    // O tipo do card (`tipo_card:<id>`, gravado pelo /agendar antes de responder à LP)
    // escolhe o aviso. Leitura que falha devolve null e o aviso sai como sempre.
    const tipo = await lerTipoDoCard(id);
    const msg = montarMensagem(data, { ...extraDoCard(data.observacao, estudo?.token), tipo });

    // EP_AVISOS_INTERNOS_OFF=1: o card do CRM já guarda tudo; só o envio à equipe é pulado.
    if (pularAvisoInterno('NOVA REUNIÃO (/alerta)', id)) { res.json({ ok: true, enviados: 0, avisos_internos_off: true }); return; }

    // Manda pra equipe toda. Um envio que falha não pode impedir o outro.
    const envios = await Promise.allSettled(
      Object.values(EQUIPE).map(num => sendWhatsApp(num, msg, 'io')),
    );
    const ok = envios.filter(e => e.status === 'fulfilled').length;
    envios.forEach((e, i) => {
      if (e.status === 'rejected') {
        logger.error('io-eletroposto-alerta', `falhou pra ${Object.keys(EQUIPE)[i]}`, e.reason);
      }
    });

    logger.info('io-eletroposto-alerta', `lead #${id} (${data.temperatura}) avisado a ${ok}/${envios.length}`);
    res.json({ ok: true, enviados: ok });
  } catch (err) {
    logger.error('io-eletroposto-alerta', `erro no lead #${id}`, err);
    res.status(500).json({ error: 'falha' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// NOTA 1 — captura + convite automático do grupo.
//
// Até 01/08/2026 o lead NOTA 1 era descartado: a LP mostrava a tela do grupo e
// jogava fora nome, telefone e ficha. Quem não clicasse no botão do WhatsApp
// sumia sem deixar rastro, e quem clicasse esperava horas por um link que é
// constante (os dois primeiros esperaram 3h e 6h).
//
// Aqui a LP entrega a ficha no momento em que a nota sai. O lead é gravado SEMPRE
// (é isso que fecha o vazamento) e o convite sai sozinho no WhatsApp dele.
//
// Endpoint público, como o /alerta — a LP é HTML e não guarda segredo. O que ele
// não pode virar é uma máquina de mandar mensagem pra número de estranho:
//   1. Valida formato (telefone BR com DDD, nome de gente).
//   2. Não manda mensagem nenhuma: desde 17/08 ele só GRAVA e avisa a equipe.
// Gravar nunca é bloqueado: perder o lead é o erro pior.
// ─────────────────────────────────────────────────────────────────────────────

// UTM de primeiro toque que a LP guarda em sessionStorage. Chega como texto livre
// de querystring pública: corta tamanho e descarta vazio pra não gravar ''.
const UTM_CAMPOS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
function utm(b: Record<string, unknown>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const k of UTM_CAMPOS) out[k] = String(b[k] || '').trim().slice(0, 200) || null;
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Funil do NOTA 1, agregado — alimenta /gerador/eletroposto/metricas.
//
// Público, e de propósito: devolve SÓ contagem, nenhum nome, telefone ou e-mail.
// O painel do CRM já lê `agendamentos` inteiro com a chave publicável (é assim
// que o /gerador sempre funcionou), então uma contagem agregada aqui expõe
// estritamente menos do que já está exposto — e sem ela o painel mostraria "—"
// justamente na etapa que decide se a página de venda funciona.
//
// Os eventos moram em `pc_eventos`, no OUTRO projeto Supabase (solardoc-pro),
// que tem RLS fechado. Por isso a leitura passa pela API em vez de ir direto do
// navegador, como o resto do painel faz.
// ─────────────────────────────────────────────────────────────────────────────
const FUNIL_TIPOS = ['material_view', 'checkout_start', 'purchase'] as const;

// Cache de 60 s por janela (`dias`), montado uma vez por vez: a rota é pública e cada montagem pode ler até 500
// páginas. Montagem que falha não é guardada; havendo uma boa de até 5 min, ela é entregue no lugar.
const cachesDoFunil = new Map<number, () => Promise<ResultadoFunil>>();
function funilDaJanela(dias: number): Promise<ResultadoFunil> {
  let obter = cachesDoFunil.get(dias);
  if (!obter) {
    obter = criarCacheDeMontagem(() => {
      const desde = new Date(Date.now() - dias * 86400_000).toISOString();
      // Lê TODAS as páginas (o PostgREST corta em 1000 linhas e ignora `.limit()`): contagem truncada calada é pior
      // que erro. Só as colunas necessárias, em ordem por `id` (chave única, a paginação não pula nem repete).
      return montarFunil(
        (de, ate) => supabasePc
          .from('pc_eventos')
          .select(FUNIL_COLUNAS)
          .in('tipo', FUNIL_TIPOS as unknown as string[])
          .gte('created_at', desde)
          .order('id', { ascending: true })
          .range(de, ate) as unknown as PromiseLike<{ data: EventoFunil[] | null; error: unknown }>,
        (lidas) => logger.warn('io-eletroposto-funil', `bateu o teto de leitura (${lidas} eventos): contagens truncadas`),
      );
    }, {
      agora: () => Date.now(),
      aoServirAntigo: (err) => logger.error('io-eletroposto-funil', 'falha lendo pc_eventos; entregando a contagem anterior', err),
    });
    cachesDoFunil.set(dias, obter);
  }
  return obter();
}
/** Para os testes: o cache em módulo faria a ordem dos testes importar. */
export function limparCacheFunil(): void { cachesDoFunil.clear(); }

router.get('/funil', funilEletropostoLimiter, async (req: Request, res: Response): Promise<void> => {
  // Inteiro: cada valor de `dias` abre uma entrada de cache, e fração (1.0001, 1.0002...) faria o cache crescer sem fim.
  const dias = Math.min(365, Math.max(1, Math.floor(Number(req.query.dias) || 30)));
  try {
    // As chaves de `por_motivo` vêm de payload livre de um POST público: saem limpas (60 caracteres, sem controle).
    // `truncado: true` aparece só quando a leitura bateu o teto.
    res.json({ dias, ...(await funilDaJanela(dias)) });
  } catch (err) {
    logger.error('io-eletroposto-funil', 'falha lendo pc_eventos', err);
    // Contagem indisponível vira null, nunca zero: zero é uma afirmação ("nada
    // aconteceu") e aqui a verdade é "não consegui contar".
    res.json({ dias, total: null, por_motivo: null });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// RASCUNHO DO QUIZ (09/12/2026): a página manda UMA vez, quando a pessoa passa do passo do WhatsApp (e de novo só se o telefone mudar).
// Só guarda (system_state `ep_rascunho:<DDD+8>`) e responde 204: não cria card e não envia nada. Quem vira card MUDO é o tick
// `ep_saiu` (eletropostoSaiu.ts), 20 min depois, se a pessoa não concluiu (/agendar, /nota1, /parceria apagam o rascunho).
// ─────────────────────────────────────────────────────────────────────────────
router.post('/rascunho', rascunhoEletropostoLimiter, async (req: Request, res: Response): Promise<void> => {
  const dados = sanearRascunho(req.body);
  if (!dados) { res.status(400).json({ error: 'dados invalidos' }); return; }
  try {
    await guardarRascunho(dados);
  } catch (err) {
    logger.error('io-eletroposto-rascunho', 'falha guardando o rascunho', String((err as { code?: string } | null)?.code ?? ''));
    res.status(500).json({ ok: false, error: 'nao consegui gravar' });
    return;
  }
  res.status(204).end();
});

router.post('/nota1', async (req: Request, res: Response): Promise<void> => {
  const b = req.body || {};
  const nome = String(b.nome || '').trim();
  const telefone = soDigitos(String(b.telefone || ''));
  if (nome.length < 3)   { res.status(400).json({ error: 'nome invalido' }); return; }
  if (telefone.length < 12 || telefone.length > 13 || !telefone.startsWith('55')) {
    res.status(400).json({ error: 'telefone invalido' }); return;
  }

  const lead = {
    nome,
    telefone,
    cidade:    String(b.cidade    || '').trim().slice(0, 120) || null,
    endereco:  String(b.endereco  || '').trim().slice(0, 300) || null,
    perfil:    String(b.perfil    || '').trim().slice(0, 80)  || null,
    ponto:     String(b.ponto     || '').trim().slice(0, 120) || null,
    invest:    String(b.invest    || '').trim().slice(0, 120) || null,
    decisor:   String(b.decisor   || '').trim().slice(0, 80)  || null,
    rota:      String(b.rota      || '').trim().slice(0, 120) || null,
    trifasica: String(b.trifasica || '').trim().slice(0, 40)  || null,
    pts:       Number.isFinite(Number(b.pts)) ? Number(b.pts) : null,
    ficha:     String(b.ficha     || '').trim().slice(0, 4000) || null,
    // Sem UTM não dá pra saber qual criativo trouxe o NOTA 1 — e é justamente o
    // NOTA 1 que vira comprador do PlugCash. As colunas slug (tem_ponto,
    // capital_faixa, motivo_descarte…) não vêm daqui: o trigger do banco as
    // deriva dos rótulos acima, então LP velha em cache continua entrando certa.
    ...utm(b),
  };

  // `sem_horario: true` (22/10/2026): a LP não conseguiu mostrar ou gravar um horário para quem
  // já respondeu o quiz do comércio ou do carregador. A ficha é gravada como sempre e, DEPOIS
  // dela, sai UM recado à equipe, com a trava de `avisarSemHorario`. Sem a flag nada muda.
  const semHorario = b.sem_horario === true;

  // `ja_gravado: true` (junto de `sem_horario`): a LP já gravou a ficha NOTA 1 na passagem para
  // o horário. Gravar de novo duplicaria a linha do funil; aqui só sai o recado.
  const jaGravado = semHorario && b.ja_gravado === true;
  let id: number | null = null;
  if (!jaGravado) {
    try {
      const { data, error } = await supabaseGerador
        .from('eletroposto_nota1').insert({ ...lead, cidade: cidadeParaGravar(lead.cidade, telefone) }).select('id').single();
      if (error) throw error;
      id = data?.id ?? null;
    } catch (err) {
      // Falhou a gravação: ainda assim seguimos pro convite. Um lead com o link na
      // mão vale mais que um lead numa tabela — e o log guarda a ficha.
      logger.error('io-eletroposto-nota1', `falha gravando ${telefone}`, err);
    }
  }

  // ── NENHUMA MENSAGEM SAI DAQUI (17/08/2026) ──
  // Ordem do Thiago: em vez de grupo, o NOTA 1 se cadastra em
  // /io/eletroposto/parceria e a equipe trabalha a lista na aba
  // Eletroposto → Cadastros do /gerador (Arrendamento e Investidores).
  //
  // A bolha que saía daqui empurrava um destino que deixou de existir. Some
  // junto o teto por hora e a trava de 24h, que só existiam por causa dela.
  // A varredura de "convite garantido" foi desligada no mesmo ato — sem isso ela
  // viraria a ÚNICA remetente, porque procura exatamente ficha sem convite.
  //
  // ── E NENHUM AVISO SAI DAQUI TAMBÉM (18/08/2026) ──
  // Ordem do Thiago: o aviso passa a mostrar SÓ quem se cadastrou em
  // ARRENDAMENTO ou INVESTIDOR. Ser recusado na LP não é notícia — é o caminho
  // normal de 2 em cada 3 leads, e a mensagem chegava sempre igual, com o
  // rodapé "foi pra página das duas portas" prometendo um cadastro que ainda
  // nem tinha acontecido.
  //
  // Quem avisa agora é o POST /parceria, no instante em que a pessoa ESCOLHE
  // uma porta — com o padrão do local, a faixa de capital e a dica de quem está
  // perto. Aviso que só existe quando há o que fazer é aviso que se lê.
  //
  // A FICHA CONTINUA SENDO GRAVADA: ela é o funil (o /admin conta os recusados)
  // e é o estoque da aba Investidores. Sumiu a mensagem, não o dado.
  let aviso: ResultadoSemHorario | undefined;
  if (semHorario) {
    try {
      aviso = await avisarSemHorario(
        telefone,
        montarAvisoSemHorario(lead, { caminho: b.caminho, motivo: b.motivo }),
        b.teste === true || ehNomeDeTeste(nome),
      );
      logger.info('io-eletroposto-nota1', `sem horario ${telefone}: ${aviso}`);
    } catch (err) {
      aviso = 'falha';
      logger.error('io-eletroposto-nota1', `recado de sem horario falhou (${telefone})`, err);
    }
  }
  // Terminou o quiz: os toques de cadastro da DM (`ig_ref`) deixam de sair, e sai o rascunho do "saiu sem marcar" e o card dele.
  // ANTES do res.json (a Vercel corta o que roda depois); as duas nunca lançam.
  await Promise.all([cancelarToquesPorRef(b.ig_ref), encerrarSaiuEletroposto(telefone)]);
  // `aviso` só existe com `sem_horario`: a LP só diz "a equipe vai te chamar" se for
  // 'enviado' ou 'ja_avisado'.
  res.json({ ok: true, id, convite: false, ...(aviso ? { aviso } : {}) });
});

// ─────────────────────────────────────────────────────────────────────────────
// O RECADO DE "SEM HORÁRIO" (22/10/2026), com a trava do chefe anti-ban.
//
// Quem responde o quiz do comércio ou do carregador e não consegue marcar (lista de horários
// vazia, ou o /agendar fora do ar) é gravado pelo /nota1 e a equipe é avisada UMA vez. O
// recado vai pela MESMA linha do atendimento humano, para 2 números salvos, a partir de um
// endpoint público: a trava mora aqui, no servidor, porque trava no navegador (recarregar,
// aba nova, curl em loop) não segura nada.
//
//   1. MARCA ANTES DE TUDO: `ep_sem_horario_aviso:<telefone>` em system_state. Já marcado,
//      não manda. A marca vem antes da saída de `teste`, senão a sonda de teste não prova
//      a trava (no /parceria o `teste` sai antes dela).
//   2. LINHA EM COOLDOWN: a linha 'io' está pausada. Não manda, não gasta vaga, devolve a marca.
//   3. ESPAÇAMENTO E TETO: 1 recado por balde de 10 minutos (2 mensagens, uma por número da
//      EQUIPE) e no máximo 24 por dia. A vaga é uma linha `ep_sem_horario_slot:<AAAA-MM-DD HH:M>`
//      (o HH:MM de Brasília cortado no 1º dígito do minuto), criada por INSERT. Antes dela se
//      contam as vagas do dia; depois dela se conta a própria chave, e mais de uma linha
//      (corrida, ou `key` sem unicidade) vale como sem vaga. Sem vaga, só grava (o lead já
//      está na ficha) e devolve a marca do telefone.
//   4. ENVIO QUE FALHA DEVOLVE A MARCA (nenhum dos dois números recebeu): a próxima tentativa
//      pode avisar. A vaga não volta: é teto de envio tentado.
//   5. FALHA DO PRÓPRIO system_state FECHA: não consegui marcar, não mando. O lead está na
//      ficha; mensagem sem trava é pior que mensagem atrasada.
//   6. O TEXTO TEM TAMANHO FECHADO: só campos conhecidos, saneados e cortados (ver
//      `montarAvisoSemHorario`), no máximo 1400 caracteres. Nada de texto livre da internet.
// ─────────────────────────────────────────────────────────────────────────────
export const TETO_SEM_HORARIO_POR_DIA = 24;
export const TAMANHO_MAX_AVISO_SEM_HORARIO = 1400;
const PREFIXO_VAGA_SEM_HORARIO = 'ep_sem_horario_slot:';
export const chaveAvisoSemHorario = (telefone: string): string => `ep_sem_horario_aviso:${telefone}`;
/** O dia de Brasília, 'AAAA-MM-DD' (o servidor roda em UTC). */
export const diaDeBrasilia = (d: Date = new Date()): string =>
  d.toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 10);
/** O balde de 10 minutos de Brasília: 'AAAA-MM-DD HH:M' (o HH:MM cortado no 1º dígito do minuto). */
export const baldeDeBrasilia = (d: Date = new Date()): string =>
  d.toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 15);
export const chaveVagaSemHorario = (balde: string): string => `${PREFIXO_VAGA_SEM_HORARIO}${balde}`;

export type ResultadoSemHorario = 'enviado' | 'ja_avisado' | 'teste' | 'teto' | 'falha';

const MOTIVO_SEM_HORARIO: Record<string, string> = {
  lista_vazia: 'A lista de horários estava vazia.',
  agendar_falhou: 'O agendamento não gravou (rede ou erro do servidor).',
  outro: 'Outro.',
};
const CAMINHO_SEM_HORARIO: Record<string, string> = {
  comercio: 'Dono de comércio', carregador: 'Compra de carregador', outro: 'Outro',
};
/** Lista fechada: valor fora dela (ou que nem é texto) vira 'outro'. */
const daLista = (lista: Record<string, string>, v: unknown): string =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(lista, v) ? lista[v] : lista.outro;
/** Campo de gente no recado: sem quebra de linha, sem formatação do WhatsApp, sem link, sem travessão, cortado. */
function campoDoAviso(v: unknown, max: number): string {
  const limpo = String(v ?? '')
    .replace(/https?:\/\/\S*/gi, ' ')
    .replace(/[\r\n\t*_~`]/g, ' ')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(limpo).slice(0, max).join('').trim();
}

/**
 * O recado. Tamanho fechado: nome (80), telefone, cidade (60), caminho e motivo de lista fechada.
 * A ficha em texto livre NÃO entra (já está no CRM). Emoji só na primeira linha (regra do
 * WhatsApp da casa), sem travessão. Puro, para o teste.
 */
export function montarAvisoSemHorario(
  lead: { nome: unknown; telefone: unknown; cidade: unknown },
  extra: { caminho?: unknown; motivo?: unknown },
): string {
  const tel = String(lead.telefone ?? '').replace(/\D/g, '').slice(0, 13);
  const texto = [
    '📋 *LEAD SEM HORÁRIO NA AGENDA*',
    '_Respondeu o quiz, mas não conseguiu marcar. Chame no WhatsApp para marcar o horário._',
    '',
    `*Nome:* ${campoDoAviso(lead.nome, 80) || 'não informado'}`,
    `*WhatsApp:* wa.me/${tel}`,
    `*Cidade:* ${campoDoAviso(lead.cidade, 60) || 'não informada'}`,
    `*Caminho:* ${daLista(CAMINHO_SEM_HORARIO, extra.caminho)}`,
    `*Motivo:* ${daLista(MOTIVO_SEM_HORARIO, extra.motivo)}`,
    '',
    '_Ficha completa no CRM: solardoc.app/gerador_',
  ].join('\n');
  return texto.slice(0, TAMANHO_MAX_AVISO_SEM_HORARIO);
}

/**
 * Marca o telefone. 'nova' = marcou agora (pode seguir); 'ja' = já estava marcado, ou a corrida
 * foi perdida (23505): NÃO mande, a equipe já foi ou vai ser avisada; 'erro' = o system_state
 * não respondeu: NÃO mande e NÃO prometa nada à pessoa.
 */
async function marcarSemHorario(telefone: string): Promise<'nova' | 'ja' | 'erro'> {
  const key = chaveAvisoSemHorario(telefone);
  try {
    const { data, error } = await supabasePc.from('system_state').select('key').eq('key', key).maybeSingle();
    if (error) throw error;
    if (data) return 'ja';
    const { error: erroInsert } = await supabasePc.from('system_state').insert({ key, value: new Date().toISOString() });
    if (erroInsert) return (erroInsert as { code?: string }).code === '23505' ? 'ja' : 'erro';
    return 'nova';
  } catch (err) {
    logger.error('io-eletroposto-nota1', `marcador de sem horario falhou (${key})`, err);
    return 'erro';
  }
}

async function desmarcarSemHorario(telefone: string): Promise<void> {
  try {
    await supabasePc.from('system_state').delete().eq('key', chaveAvisoSemHorario(telefone));
  } catch (err) {
    logger.error('io-eletroposto-nota1', `nao consegui devolver a marca de sem horario de ${telefone}`, err);
  }
}

/**
 * Pega a vaga do balde de 10 minutos. 'ok' = pode enviar; 'teto' = o dia já tem 24 recados, o
 * balde já foi usado ou houve corrida; 'falha' = o system_state não respondeu (a trava fecha).
 */
async function pegarVagaSemHorario(agora: Date = new Date()): Promise<'ok' | 'teto' | 'falha'> {
  const dia = diaDeBrasilia(agora);
  const chave = chaveVagaSemHorario(baldeDeBrasilia(agora));
  try {
    const doDia = await supabasePc.from('system_state').select('key').like('key', `${PREFIXO_VAGA_SEM_HORARIO}${dia}%`);
    if (doDia.error) throw doDia.error;
    if ((doDia.data || []).length >= TETO_SEM_HORARIO_POR_DIA) return 'teto';
    const { error } = await supabasePc.from('system_state').insert({ key: chave, value: agora.toISOString() });
    // 23505 = o balde já tem dono. Qualquer outro erro também fecha: sem vaga, sem envio.
    if (error) return (error as { code?: string }).code === '23505' ? 'teto' : 'falha';
    // `key` pode não ser única neste banco: depois do insert, só uma linha com ESTA chave vale.
    const propria = await supabasePc.from('system_state').select('key').eq('key', chave);
    if (propria.error) throw propria.error;
    return (propria.data || []).length > 1 ? 'teto' : 'ok';
  } catch (err) {
    logger.error('io-eletroposto-nota1', `vaga ${chave} falhou`, err);
    return 'falha';
  }
}

/** A ordem é a regra: marca, saída de teste, cooldown, vaga, envio, e a marca volta se nada saiu. */
export async function avisarSemHorario(telefone: string, texto: string, teste: boolean): Promise<ResultadoSemHorario> {
  const marca = await marcarSemHorario(telefone);
  if (marca === 'ja') return 'ja_avisado';
  if (marca === 'erro') return 'falha';
  if (teste) return 'teste';
  if (linhaEmCooldown('io')) {
    await desmarcarSemHorario(telefone);
    return 'falha';
  }
  const vaga = await pegarVagaSemHorario();
  if (vaga !== 'ok') {
    await desmarcarSemHorario(telefone);
    return vaga === 'teto' ? 'teto' : 'falha';
  }
  const corte = texto.slice(0, TAMANHO_MAX_AVISO_SEM_HORARIO);
  const envios = await Promise.allSettled(Object.values(EQUIPE).map(num => sendWhatsApp(num, corte, 'io')));
  if (!envios.some(e => e.status === 'fulfilled')) {
    await desmarcarSemHorario(telefone);
    return 'falha';
  }
  return 'enviado';
}

// ═══════════════════════════════════════════════════════════════════════════
// A AGENDA DA LP, SEM CHAVE DE BANCO NO NAVEGADOR
//
// Até 18/08/2026 a LP falava direto com o PostgREST usando a chave publishable
// — que fica no código-fonte da página, ou seja, no "ver fonte" de qualquer
// visitante. E as tabelas estão com RLS desligada. Conferido com curl de fora:
// a mesma chave lia as 63 fichas de `eletroposto_nota1` com nome, telefone e
// endereço, e era aceita num DELETE.
//
// Estas três rotas dão à página EXATAMENTE o que ela precisa e nada além:
//   GET  /agenda    → os horários ocupados (timestamp + de quem), sem nome nenhum
//   GET  /cliente   → de quem é este telefone e se ele já tem reunião
//   POST /agendar   → grava a ficha
//
// A diferença que importa: `/cliente` devolve UM dono e UM sinal, não a lista de
// fichas. Antes a página baixava `cliente_telefone`, `quando` e `status` de todo
// mundo cujos 8 últimos dígitos batessem — e quem digitasse um número qualquer
// recebia a ficha de outra pessoa.
// ═══════════════════════════════════════════════════════════════════════════

/** Chave de telefone: DDD + 8 últimos. A MESMA do CRM (donoDoTelefone) — tolera
 *  o 9 e o 55, e o DDD junto impede dois estados virarem o mesmo cliente. */
function telKey(raw: unknown): string | null {
  const d = String(raw ?? '').replace(/\D/g, '').replace(/^55/, '');
  if (d.length < 10) return null;
  return d.slice(0, 2) + d.slice(-8);
}

router.get('/agenda', async (req: Request, res: Response): Promise<void> => {
  const de = String(req.query.de || '').slice(0, 30);
  const ate = String(req.query.ate || '').slice(0, 30);
  if (!de || !ate) { res.status(400).json({ error: 'de/ate obrigatorios' }); return; }
  try {
    const [ocupadosLidos, totalQ, solar] = await Promise.all([
      // Paginado (21/10/2026): era `.limit(500)`, que o PostgREST corta em 1000 e
      // que cortava calado a partir da 501ª linha. Erro em qualquer página lança
      // e cai no catch, que devolve `ocupados: null` (a página abre a grade e a gravação revalida).
      lerPaginado<Record<string, unknown>>('io-eletroposto agenda', (p0, p1) => supabaseGerador.from('agendamentos')
        .select('quando, vendedor_nome, created_by, status')
        .gte('quando', de).lte('quando', ate)
        .in('vendedor_nome', DONOS_EP)
        .not('status', 'in', FILTRO_NAO_OCUPA)
        // Ordem estável (quando + id): sem ela a paginação pula ou repete linha.
        .order('quando', { ascending: true }).order('id', { ascending: true })
        .range(p0, p1)),
      // O rodízio é pelo TOTAL já marcado pela LP — a página só precisa do
      // próximo nome, não da lista.
      consultaDoRodizio([ORIGEM_LP_EP]),
      // A VISITA DO QUIZ SOLAR OCUPA DA SAÍDA À VOLTA (07/10/2026). Uma vistoria
      // em Catalão tira o Thiago da agenda das 08:02 às 10:58; com os 60 min fixos
      // de antes esta vitrine venderia uma apresentação com ele na estrada. A
      // leitura é a mesma do formulário do Meta e da régua dos robôs
      // (solarOcupacao.ts), e vem com o bloco pronto em `ini`/`fim`.
      ocupacoesSolar(de, ate, DONOS_EP),
    ]);

    // Com a leitura do solar de pé, as fichas `lp_solar` saem desta lista e
    // entram pela de cima, com o bloco certo. Se ela falhou, ficam aqui com a
    // marca `solar` e a vitrine aplica os 60 min de antes: errar para menos
    // tempo de estrada é melhor que travar a agenda inteira.
    const solarLido = Array.isArray(solar);
    const ocupados: Array<Record<string, unknown>> = ocupadosLidos
      .filter(a => !(solarLido && a.created_by === 'lp_solar'))
      .filter(a => a.quando)
      // ── O VERMELHO DEVOLVE O HORÁRIO (19/08/2026) ──────────────────────────
      // Ficha de eletroposto marcada como NÃO ATENDIDO deixa de reservar o
      // quadro: o horário volta pra vitrine e é vendido pra quem vier. É a
      // segunda metade da ordem do Thiago ("coloca ele vermelho e libera o
      // horário dele na agenda, dividindo o espaço com o próximo se vier") — a
      // primeira metade é o corte das 13h, no eletropostoAgenda.
      //
      // O card VERMELHO CONTINUA DESENHADO na agenda interna do /gerador: quem
      // sumiu não é apagado, e se outra pessoa marcar o mesmo horário o consultor
      // vê o quadro dividido em dois. Quem permite as duas fichas no mesmo slot é
      // o índice `agendamentos_vq_naosolar_uniq`, que desde a mesma data ignora o
      // `nao_atendeu`.
      //
      // Vale só pro eletroposto de propósito: vistoria de solar que não atendeu
      // nunca passou por régua de cor nenhuma, e mexer nela aqui mudaria a agenda
      // de um produto que ninguém pediu pra mudar.
      .filter(a => !(a.status === 'nao_atendeu' && ehOrigemEletroposto(a.created_by)))
      .map(a => ({
        ts: new Date(String(a.quando)).getTime(),
        dono: String(a.vendedor_nome),
        // A LP do solar marca VISTORIA, que ocupa a agenda por outro tempo.
        solar: a.created_by === 'lp_solar',
        // É reunião de ELETROPOSTO? (30/09/2026) A vitrine precisa saber pra
        // aplicar a faixa de remarcação: só reunião NOSSA em :15/:45 vale por 15
        // minutos. Sem esta bandeira a LP teria que adivinhar pelo minuto, e uma
        // reunião de solar do Meta às 14:15 (que é horário quebrado comum lá)
        // encolheria pra 15 min — a vitrine venderia 14:00 por cima dela.
        ep: ehOrigemEletroposto(a.created_by),
      }));
    // `ts` continua sendo o horário marcado (página antiga em cache lê só ele);
    // a página nova usa `ini` e `fim`, que já contam a estrada.
    for (const s of solar || []) ocupados.push({ ts: s.quando, dono: s.dono, solar: true, ep: false, ini: s.ini, fim: s.fim });

    res.set('Cache-Control', 'no-store');
    res.json({ ocupados, proximoDono: donoDaVez(totalQ.count) });
  } catch (err) {
    logger.error('io-eletroposto-agenda', 'falha lendo a agenda', err);
    // Lista vazia trava a agenda inteira (tudo pareceria livre e a gravação
    // recusaria depois). `null` diz "não consegui ler" e a página avisa.
    res.json({ ocupados: null, proximoDono: DONOS_EP[0] });
  }
});

/**
 * O dono que a LP pode usar como `vendedor_nome`: só os dois consultores do eletroposto.
 * Cliente antigo da Nilce ou da Giovanna tem dono no CRM, mas elas não atendem eletroposto, e
 * devolver o nome delas fazia o /agendar recusar com 400 "consultor invalido": a pessoa não
 * conseguia marcar. Fora de DONOS_EP volta `null` e a LP cai no rodízio.
 * (Era `dono && DONOS_EP.includes(dono) ? dono : dono`, que não filtrava nada: sobrou da
 * refatoração do e205f236.)
 */
export const donoDoCliente = (dono: string | null): string | null =>
  dono && DONOS_EP.includes(dono) ? dono : null;

router.get('/cliente', async (req: Request, res: Response): Promise<void> => {
  const alvo = telKey(req.query.tel);
  if (!alvo) { res.json({ dono: null, jaMarcado: null }); return; }
  try {
    const { data } = await supabaseGerador.from('agendamentos')
      .select('vendedor_nome, cliente_telefone, quando, status, created_by')
      .neq('status', 'cancelado')
      .ilike('cliente_telefone', `%${alvo.slice(-8)}`)
      .order('quando', { ascending: false }).limit(20);

    // O ilike casa pelos 8 últimos; o telKey confere o DDD junto.
    const fichas = ((data || []) as Array<Record<string, unknown>>)
      .filter(a => telKey(a.cliente_telefone) === alvo);

    const dono = fichas.map(f => String(f.vendedor_nome || '')).find(Boolean) || null;
    // Reunião de eletroposto ainda por vir: é o que impede marcar duas.
    const agora = Date.now();
    // Só reunião de ELETROPOSTO no futuro trava. Solar não: é outro produto,
    // outra conversa, e o mesmo dono atende as duas. A lista de origens é a
    // mesma que a LP usava (EP_ORIGENS_LP) — inclui o ManyChat.
    // `agente_eletroposto` (10/10/2026): reunião marcada pela Helena também trava,
    // senão quem combinou horário com ela marcaria uma segunda pela página.
    const EP_ORIGENS = [ORIGEM_LP_EP, 'manychat_eletroposto', ORIGEM_AGENTE_EP];
    const futura = fichas.find(f => EP_ORIGENS.includes(String(f.created_by || ''))
      && f.quando && new Date(String(f.quando)).getTime() > agora
      && String(f.status || '') === 'agendado');

    res.set('Cache-Control', 'no-store');
    res.json({
      dono: donoDoCliente(dono),
      jaMarcado: futura ? { quando: futura.quando } : null,
    });
  } catch (err) {
    logger.error('io-eletroposto-cliente', 'falha lendo o historico', err);
    res.json({ dono: null, jaMarcado: null });
  }
});

// ── O CARD NASCE COM A ETIQUETA DO TIPO (ordem do dono, 12/10/2026) ───────────
// "Todos os ARRENDAMENTOS, INVESTIDORES e PARCEIROS cairão na agenda com suas
// etiquetas já colocadas." A LP manda `tipo` junto do agendamento e a rota grava
// a marca `etiqueta_card:<id>`, a mesma do /gerador, com `por: 'lp'`.
//
// O que NÃO muda: `status` segue 'agendado' e `created_by` segue 'lp_eletroposto'.
// É por eles que a régua da agenda, o rodízio, a etiqueta de origem e o Meta
// reconhecem o card. A etiqueta é marca de TELA, nenhum robô decide por ela.
//
// A lista é fechada (a rota é pública) e menor que a do /gerador: só os três
// tipos que a LP sabe dizer. Valor fora dela é ignorado, não derruba a reunião.
export const TIPOS_DO_CARD_LP = new Set<string>(['arrendamento', 'cotista', 'integrador']);

/** O event_id do LeadQuente do eletroposto, UM SÓ por telefone (13/10/2026). O
 *  investidor sem local com R$ 100 mil ou mais dispara o evento no cadastro
 *  (POST /parceria) e de novo ao agendar (POST /agendar). Com ids diferentes o Meta
 *  contava duas vezes; com o mesmo, ele descarta o segundo. Não mexe em QUANDO cada
 *  um dispara. */
export const eventIdLeadQuente = (telefone: unknown): string => `leadquente_ep_${idDoTelefone(telefone)}`;

/** Ficha de teste (nome começando com "teste"): grava normal e não ensina o pixel. */
const ehNomeDeTeste = (nome: unknown): boolean => /^\s*teste/i.test(String(nome ?? ''));

/** Grava a etiqueta do card e o TIPO dele, e NUNCA sobe erro: a reunião já está
 *  gravada, e as duas marcas são pílula a menos na tela, não motivo para 500.
 *
 *  O TIPO (`tipo_card:<id>`, 13/10/2026) é a memória do que o card é. A etiqueta
 *  guardada some quando o consultor move o card para um status de negócio, e o card
 *  deixava de dizer COTISTA ou INTEGRADOR. O tipo nasce aqui e nenhuma tela o apaga.
 *  As duas gravações andam juntas e antes da resposta: o /alerta lê o tipo logo depois. */
async function etiquetarCardDaLp(id: number | null, tipoBruto: unknown): Promise<void> {
  const tipo = String(tipoBruto ?? '').trim();
  if (!id || !TIPOS_DO_CARD_LP.has(tipo)) return;
  await Promise.all([
    guardarEtiquetaDoCard(id, tipo, 'lp').catch(err => {
      logger.error('io-eletroposto-agendar', `etiqueta ${tipo} do card #${id} nao gravada`, err);
    }),
    guardarTipoDoCard(id, tipo, 'lp'),
  ]);
}

router.post('/agendar', async (req: Request, res: Response): Promise<void> => {
  const b = req.body || {};
  const nome = String(b.cliente_nome || '').trim().slice(0, 120);
  const tel = soDigitos(String(b.cliente_telefone || ''));
  const quando = String(b.quando || '');
  const dono = String(b.vendedor_nome || '');

  if (nome.length < 3) { res.status(400).json({ error: 'nome invalido' }); return; }
  if (tel.length < 12 || tel.length > 13 || !tel.startsWith('55')) {
    res.status(400).json({ error: 'telefone invalido' }); return;
  }
  if (!DONOS_EP.includes(dono)) { res.status(400).json({ error: 'consultor invalido' }); return; }
  if (!quando || Number.isNaN(new Date(quando).getTime())) {
    res.status(400).json({ error: 'horario invalido' }); return;
  }
  // AGENDA FECHADA (dias em que os sócios estão fora): a vitrine da LP já não mostra
  // esses dias, mas aba aberta desde ontem tem a grade velha em memória e mandaria
  // o POST assim mesmo. Aqui é a última porta — a página avisa e recarrega.
  if (agendaFechadaNoIso(quando)) {
    res.status(409).json({ error: 'dia fechado', motivo: MOTIVO_FECHADA }); return;
  }
  // ALMOÇO TRAVADO (13/10/2026, 12:00 às 13:30): a grade da LP já não oferece esses
  // horários, mas aba aberta antes da mudança ainda os mostra. Só o INÍCIO conta, em
  // Brasília (o servidor roda em UTC), e nenhuma outra validação de grade entra aqui.
  if (ehAlmocoNoIso(quando)) {
    res.status(409).json({ error: 'horario indisponivel', motivo: 'almoco' }); return;
  }

  // A LP monta a observação — é dela que o trigger do banco deriva a nota e as
  // colunas de qualificação, e é ela que o alerta da equipe lê linha a linha.
  const ficha: Record<string, unknown> = {
    vendedor_nome: dono,
    quando,
    cliente_nome: nome,
    cliente_telefone: tel,
    cidade: cidadeParaGravar(String(b.cidade || '').trim().slice(0, 120), tel),
    status: 'agendado',
    temperatura: b.temperatura === 'quente' ? 'quente' : 'morno',
    observacao: String(b.observacao || '').slice(0, 4000),
    created_by: 'lp_eletroposto',
    src: String(b.src || '').trim().slice(0, 40) || null,
    ...utm(b),
  };

  // FORA DO PADRAO (02/10/2026): ficha NOVA nao nasce pra telefone bloqueado.
  //
  // Responde `ok` pra quem preencheu, de proposito. A pessoa do outro lado nao
  // precisa saber que foi bloqueada, e um erro na tela dela viraria ligacao pro
  // suporte. O rastro fica no log, que e onde quem bloqueou vai procurar.
  // O teste de bloqueio e a gravação moram em gravarCardEletroposto (o mesmo
  // gravador que a agente de investidores usa). A ordem é a de antes: primeiro o
  // bloqueio, depois o insert.
  try {
    const gravado = await gravarCardEletroposto(ficha, rastreioDaRequisicao(req, b));
    if (gravado.bloqueado) {
      logger.info('io-eletroposto-agendar', `${tel} esta FORA DO PADRAO: ficha nao criada`);
      await cancelarToquesPorRef(b.ig_ref);
      res.json({ ok: true, id: null });
      return;
    }
    // API de Conversões, só com o banco já gravado. Dois eventos, em paralelo, cada
    // um com o seu teto de ~1,5 s dentro de enviarQuizMeta:
    //  - Schedule, gêmeo do que a página dispara no navegador. SÓ com o event_id que
    //    a página mandou: sem ele o Meta não junta os dois e a campanha, que otimiza
    //    em Schedule, contaria a reunião em dobro (página velha em cache);
    //  - LeadQuente, que não tem gêmeo no navegador: NOTA 3 ou capital de R$ 100 mil
    //    pra cima. O id fixo por telefone faz o Meta descartar o reenvio.
    const pessoa = { telefone: tel, nome, cidade: String(b.cidade || '').trim().slice(0, 120) || null };
    const navegador = navegadorDe(req, b);
    const eventId = eventIdDe(b.event_id);
    const nota = Number(String(ficha.observacao).match(/^NOTA ([123])\s*·/m)?.[1] ?? 0);
    const capital = capitalMinimo(String(ficha.observacao).match(/^Quanto pretende investir:\s*(.+)$/m)?.[1]);
    const quente = nota === 3 || (capital !== null && capital >= CAPITAL_QUENTE);
    // LEAD DE TESTE NÃO VAI AO META (12/10/2026). A conferência da LP cria uma
    // ficha "Teste ..." em produção: ela é gravada como qualquer outra, mas não
    // manda Schedule nem LeadQuente, senão o pixel aprende com a gente mesmo.
    const teste = ehNomeDeTeste(nome);
    await Promise.all([
      // A etiqueta do tipo, em paralelo e antes da resposta (a Vercel corta o que
      // roda depois dela). Esta promessa nunca rejeita.
      etiquetarCardDaLp(gravado.id, b.tipo),
      // Marcou: apaga o rascunho do "saiu sem marcar" e cancela o card SAIU que já tivesse nascido (nunca rejeita).
      encerrarSaiuEletroposto(tel),
      // Linha de dedup do Schedule (29/10/2026): o navegador disparou o fbq mesmo sem event_id. EM PARALELO com a API, teto de 800 ms.
      // Ficha de teste não grava linha (30/10/2026).
      registrarSchedulePagina({ cardId: gravado.id, telefone: tel, nome, semEventId: !eventId, teste }, 'io-eletroposto-agendar'),
      teste ? null : eventId ? enviarQuizMeta({
        produto: 'eletroposto', nome: 'Schedule', origem: 'website', eventId, pessoa, navegador,
        urlDaPagina: 'https://solardoc.app/io/eletroposto',
      }, 'io-eletroposto-agendar') : null,
      teste ? null : quente ? enviarQuizMeta({
        produto: 'eletroposto', nome: 'LeadQuente', origem: 'website', eventId: eventIdLeadQuente(tel), pessoa, navegador,
        urlDaPagina: 'https://solardoc.app/io/eletroposto', dados: { nota: nota || undefined, capital_minimo: capital ?? undefined },
      }, 'io-eletroposto-agendar') : null,
      // Marcou: os toques de cadastro da DM do Instagram (`ig_ref`) deixam de sair. Nunca rejeita.
      cancelarToquesPorRef(b.ig_ref),
    ]);
    res.json({ ok: true, id: gravado.id });
  } catch (err) {
    logger.error('io-eletroposto-agendar', `falha gravando ${tel}`, err);
    res.status(500).json({ ok: false, error: 'nao consegui gravar' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// CONEXÃO ELETROPOSTO — as duas portas de /io/eletroposto/parceria.
//
// A régua diz que NOTA 1 é quem não tem local. Em 55 fichas, 42 declararam
// capital e 1 tinha ponto definido: a base inteira é UM lado do negócio. O outro
// lado — quem tem o estacionamento, o pátio, o terreno na rota e não vai
// investir — nunca preencheu a LP, porque a LP pergunta por investidor.
//
// Estas rotas existem pra capturar os dois e deixar o casamento possível:
//   GET  /parceria/placar → contagem de cada lado (a página mostra como prova)
//   POST /parceria        → grava o cadastro do lado escolhido
//
// NÃO HÁ MAIS GRUPO (17/08/2026): ordem do Thiago é cadastro, e a equipe
// trabalha a lista na aba Eletroposto → Cadastros do /gerador. Ninguém recebe
// mensagem por se cadastrar — o único WhatsApp que sai daqui é o aviso INTERNO
// de ponto novo, pra quem é da casa.
//
// Público, como o resto da LP. Se protege por formato + upsert por (lado,
// telefone): reenviar o mesmo formulário atualiza a linha, não cria fila.
// ─────────────────────────────────────────────────────────────────────────────

// ── Placar da página: quantos já estão de cada lado ──
// A página mostra isto como prova social, então tem que ser CONTAGEM DE VERDADE,
// que sobe sozinha. O lado capital soma os dois caminhos: quem se cadastrou na
// página e o NOTA 1 que declarou recurso e nunca clicou em nada — ele existe na
// base e é exatamente quem um dono de ponto quer encontrar.
// Contagem que falha vira null, nunca 0: zero afirmaria "não tem ninguém".
/** Linhas cruas que o placar recebe de cada fonte. */
export type LinhaFone = { telefone?: string | null };
export type LinhaFicha = { telefone?: string | null; endereco?: string | null };
export type LinhaPonto = { telefone?: string | null; ponto_endereco?: string | null };
export type LinhaAgenda = { cliente_telefone?: string | null; ponto_relacao?: string | null };

/**
 * O PLACAR CONTA PESSOA, NÃO LINHA.
 *
 * Até 26/09 ele somava duas contagens de tabela e devolvia 200 e 13. Estava
 * errado dos dois lados: o investidor que preencheu a LP e depois se cadastrou
 * virava dois, e o lado do ponto ignorava endereço que existe fora de
 * `eletroposto_parceria`.
 *
 * A régua agora é a mesma da aba Cadastros do /gerador:
 *   investidor = quem se cadastrou como capital  +  toda ficha da LP
 *   local      = quem tem ENDEREÇO gravado, venha de onde vier
 *     · cadastro de ponto com `ponto_endereco`
 *     · ficha da LP com `endereco` (quem declarou ter o ponto definido)
 *     · agendamento marcado como ARRENDAMENTO pelo consultor
 *
 * Dedupe pela chave de telefone do CRM (DDD + 8 últimos): a mesma pessoa
 * cadastrada com máscara diferente, com ou sem o 55, é uma pessoa só.
 * Telefone curto demais não entra, senão lixo de digitação vira "investidor".
 */
export function contarPlacar(
  capital: LinhaFone[], fichas: LinhaFicha[], pontos: LinhaPonto[], agenda: LinhaAgenda[],
): { capital: number; ponto: number } {
  // `telKey` e a MESMA chave do CRM: DDD + 8 ultimos, tolerando o 9 e o 55.
  // Comparar digito cru contaria a mesma pessoa duas vezes quando uma tabela
  // guarda com 55 e outra sem, e existe linha com o 55 duplicado na base.
  const cheio = (v: unknown) => String(v || '').trim() !== '';

  const investidores = new Set<string>();
  for (const r of capital) { const t = telKey(r.telefone); if (t) investidores.add(t); }
  for (const r of fichas)  { const t = telKey(r.telefone); if (t) investidores.add(t); }

  const locais = new Set<string>();
  for (const r of pontos) { const t = telKey(r.telefone);         if (t && cheio(r.ponto_endereco)) locais.add(t); }
  for (const r of fichas) { const t = telKey(r.telefone);         if (t && cheio(r.endereco))       locais.add(t); }
  for (const r of agenda) { const t = telKey(r.cliente_telefone); if (t && cheio(r.ponto_relacao))  locais.add(t); }

  return { capital: investidores.size, ponto: locais.size };
}

/**
 * Lê uma tabela inteira em páginas.
 *
 * O PostgREST corta a resposta em 1000 linhas e IGNORA um `.limit()` maior:
 * o teto é do servidor. Em 26/09 isso saiu ao ar e o placar publicou 41 locais
 * em vez de 49, porque `agendamentos` tem 1170 linhas e só 8 dos 16 locais
 * caíam nas primeiras 1000. Não deu erro nenhum, só um número menor.
 */
export async function paginado<T>(
  pagina: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const TAM = 1000;
  const tudo: T[] = [];
  for (let de = 0; ; de += TAM) {
    const { data, error } = await pagina(de, de + TAM - 1);
    if (error) throw error;
    const lote = data || [];
    tudo.push(...lote);
    // Página incompleta significa fim da tabela. Sem essa saída, uma tabela com
    // múltiplo exato de 1000 pediria uma página a mais, o que é barato e certo.
    if (lote.length < TAM) return tudo;
  }
}

router.get('/parceria/placar', async (_req: Request, res: Response): Promise<void> => {
  try {
    // Quem PODE ser filtrado no servidor é filtrado lá: `agendamentos` tem mais
    // de mil linhas e só algumas dezenas interessam. Trazer a tabela toda para
    // descartar 99% dela é o que estourava o teto de linhas.
    const [capCad, fichas, pontoCad, agenda] = await Promise.all([
      paginado<{ telefone?: string }>((de, ate) => supabaseGerador
        .from('eletroposto_parceria').select('telefone').eq('lado', 'capital').range(de, ate)),
      paginado<{ telefone?: string; endereco?: string }>((de, ate) => supabaseGerador
        .from('eletroposto_nota1').select('telefone, endereco').range(de, ate)),
      paginado<{ telefone?: string; ponto_endereco?: string }>((de, ate) => supabaseGerador
        .from('eletroposto_parceria').select('telefone, ponto_endereco').eq('lado', 'ponto')
        .not('ponto_endereco', 'is', null).neq('ponto_endereco', '').range(de, ate)),
      paginado<{ cliente_telefone?: string; ponto_relacao?: string }>((de, ate) => supabaseGerador
        .from('agendamentos').select('cliente_telefone, ponto_relacao')
        .not('ponto_relacao', 'is', null).neq('ponto_relacao', '').range(de, ate)),
    ]);

    const placar = contarPlacar(capCad, fichas, pontoCad, agenda);

    res.set('Cache-Control', 'public, max-age=300');
    // Contagem que DEU CERTO devolve o número, zero inclusive. Null significa só
    // uma coisa: não consegui contar. A página distingue os dois.
    res.json(placar);
  } catch (err) {
    logger.error('io-eletroposto-parceria', 'falha contando o placar', err);
    res.json({ capital: null, ponto: null });
  }
});

// ── Quem está perto de quem, para a aba Cadastros do /gerador ──────────────
// Devolve SÓ o pareamento por id e a distância: nenhum nome, nenhum telefone.
// A aba já carregou as linhas com a chave publishable e junta localmente — e
// assim este endpoint público não expõe nada que já não esteja exposto.
//
// O cálculo mora AQUI, e não no navegador, por dois motivos: a régua tem que ser
// a mesma do aviso no WhatsApp (duas implementações divergem e ninguém percebe),
// e a tabela de municípios são 408 KB que não vão para dentro de um PWA.
router.get('/parceria/pares', async (_req: Request, res: Response): Promise<void> => {
  try {
    // OS DOIS LADOS PODEM CONTER A MESMA PESSOA (28/09): tem o local E o dinheiro
    // e o melhor lead que existe, e apagar um lado pra proteger o outro escondia
    // exatamente ele. Quem impede alguem de virar par DELE MESMO e a chave de
    // telefone dentro de montarPares.
    const [pontos, capital] = await Promise.all([pool('ponto'), pool('capital')]);

    res.set('Cache-Control', 'public, max-age=300');
    res.json({ ...montarPares(pontos, capital), teto_km: TETO_KM, max_por_ponto: MAX_PARES });
  } catch (err) {
    logger.error('io-eletroposto-pares', 'falha montando os pares', err);
    // Null, não objeto vazio: vazio afirmaria "ninguém tem par", e a tela
    // precisa distinguir isso de "não consegui calcular".
    res.json({ pares: null, matches: null, sem_mapa: null, sem_dono: null, teto_km: TETO_KM });
  }
});

// ── Onde fica cada local, para o mapa do Arrendamento (08/10/2026) ─────────
// Mesmo desenho dos pares: a aba já tem a lista e manda SÓ o endereço, a cidade
// e o DDD de cada pessoa, com uma chave dela. Volta só coordenada e precisão,
// nunca o endereço de volta. Quem ficou pra depois vem em `pendentes`, e a tela
// chama de novo (ver eletropostoGeo.ts: o IP do Nominatim é compartilhado).
const GEO_MAX_ITENS = 400;
router.post('/geo', geoLimiter, async (req: Request, res: Response): Promise<void> => {
  const bruto = (req.body && Array.isArray(req.body.itens)) ? req.body.itens as unknown[] : null;
  if (!bruto || bruto.length > GEO_MAX_ITENS) {
    res.status(400).json({ error: `mande "itens" com no máximo ${GEO_MAX_ITENS} endereços` });
    return;
  }
  const texto = (v: unknown, max: number) => String(v ?? '').slice(0, max);
  const itens: ItemGeo[] = [];
  for (const b of bruto) {
    const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
    const k = texto(o.k, 40);
    if (!k) continue;
    itens.push({ k, endereco: texto(o.endereco, 300), cidade: texto(o.cidade, 120),
                 ddd: texto(o.ddd, 2).replace(/\D/g, '') });
  }
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await geocodificarLote(itens));
  } catch (err) {
    logger.error('io-eletroposto-geo', 'falha geocodificando o lote', err);
    res.status(500).json({ error: 'não consegui localizar os endereços agora' });
  }
});

// A TERCEIRA PORTA (21/08/2026): quem instala.
// Capital e ponto são os dois lados de UM negócio (dinheiro × lugar) e por isso
// se casam. O integrador não é lado nenhum desse negócio — é quem executa —, e
// por isso ele não entra no cálculo de pares. Mora aqui porque o gesto é o
// mesmo (cadastro pela página das portas) e a equipe trabalha as três listas
// no mesmo lugar: /gerador → Eletroposto → Cadastros.
const LADOS = new Set(['capital', 'ponto', 'integrador']);

/** Como a equipe chama cada lado no WhatsApp. Lado novo sem rótulo vira o slug
 *  em maiúsculas em vez de virar "INVESTIDOR" por descuido do ternário. */
const ROTULO: Record<string, string> = {
  ponto: 'DONO DE PONTO', capital: 'INVESTIDOR', integrador: 'INTEGRADOR',
};
const rotuloLado = (l: string) => ROTULO[l] || l.toUpperCase();

/** Recado interno pros 2 números salvos. Um envio que falha não impede o outro. */
async function avisarEquipe(texto: string): Promise<void> {
  await Promise.allSettled(Object.values(EQUIPE).map(num => sendWhatsApp(num, texto, 'io')));
}

/**
 * MARK→SEND: carimba que este lado deste telefone já foi anunciado.
 * Devolve `true` quando JÁ estava carimbado — ou seja, "não mande de novo".
 *
 * Por que no banco e não num Set em memória, como o /alerta faz: função
 * serverless morre e renasce, e duas instâncias não compartilham memória. O
 * reenvio é real — a página desiste em 8s e reabilita o botão, então quem está
 * em rede ruim manda duas vezes.
 *
 * Falha de escrita libera o envio de propósito: perder um aviso é pior que
 * mandar dois, e o único jeito de errar aqui é o banco estar fora.
 */
async function marcarAviso(lado: string, telefone: string): Promise<boolean> {
  const key = `ep_parceria_aviso:${lado}:${telefone}`;
  try {
    const { data } = await supabasePc
      .from('system_state').select('key').eq('key', key).maybeSingle();
    if (data) return true;
    await supabasePc.from('system_state').insert({ key, value: new Date().toISOString() });
    return false;
  } catch (err) {
    logger.error('io-eletroposto-parceria', `marcador de aviso falhou (${key})`, err);
    return false;
  }
}

/** Devolve a vaga do marcador — usado quando o aviso NÃO saiu. */
async function desmarcarAviso(lado: string, telefone: string): Promise<void> {
  try {
    await supabasePc.from('system_state').delete().eq('key', `ep_parceria_aviso:${lado}:${telefone}`);
  } catch (err) {
    logger.error('io-eletroposto-parceria', `nao consegui devolver o marcador de ${telefone}`, err);
  }
}

/**
 * O padrão declarado provavelmente NÃO aguenta um eletroposto.
 *
 * Não é laudo — é triagem: monofásico ou disjuntor de até 40 A não sustentam
 * carregador de potência nenhuma sem aumento de carga, e aumento de carga na
 * concessionária custa dinheiro e meses. O consultor precisa saber disso ANTES
 * de marcar reunião pra um ponto que, no papel, já nasce com obra.
 *
 * "Não sei" NÃO entra aqui de propósito: desconhecimento não é diagnóstico, e
 * marcar como fraco quem só não olhou a conta descartaria ponto bom.
 */
function padraoFraco(p: { padrao_ligacao?: unknown; padrao_disjuntor?: unknown }): boolean {
  const lig = String(p.padrao_ligacao || '');
  const dis = String(p.padrao_disjuntor || '');
  return /Monof/i.test(lig) || /Até 40/i.test(dis);
}

/** Campo do registro, sempre string legível. */
const v = (r: Record<string, unknown>, k: string) => String(r[k] ?? '').trim() || '—';

/**
 * PONTO NOVO — o lado escasso. Este aviso é o que faz alguém largar o que está
 * fazendo, então ele carrega o endereço, o padrão e quem está perto.
 */
export function montarAvisoPonto(reg: Record<string, unknown>, dica: string[]): string {
  return [
    // "ARRENDAMENTO" fica no cabeçalho porque é o nome da aba no Gerador: a
    // equipe lê a palavra aqui e sabe em qual lista procurar. "PONTO NOVO" entra
    // ao lado porque é o que faz largar o que está fazendo.
    // REGRA DOS AVISOS (24/09/2026): emoji SÓ na primeira linha. O cabeçalho é o
    // único lugar onde o símbolo trabalha — é por ele que se distingue ponto de
    // investidor de integrador na rolagem do grupo. Um emoji por linha anula esse
    // trabalho: quando tudo tem símbolo, nenhum símbolo chama. O que separa as
    // linhas aqui é o negrito do rótulo, que o WhatsApp já desenha sozinho.
    '📍🏆 *ARRENDAMENTO — PONTO NOVO*',
    '_Tem o local. É este que a gente procura._',
    '',
    `*Nome:* ${v(reg, 'nome')}`,
    `*WhatsApp:* wa.me/${String(reg.telefone || '')}`,
    `*Cidade:* ${v(reg, 'cidade')}`,
    `*Relação com o imóvel:* ${v(reg, 'ponto_relacao')}`,
    `*Tipo de local:* ${v(reg, 'ponto_tipo')}`,
    `*Endereço:* ${v(reg, 'ponto_endereco')}`,
    `*Vagas:* ${v(reg, 'ponto_vagas')}`,
    `*Movimento:* ${v(reg, 'ponto_fluxo')}`,
    '',
    // O padrão vem em bloco próprio: é por ele que o consultor decide se abre o
    // caso ou se pede a foto antes de gastar uma hora.
    '*PADRÃO DE ENTRADA*',
    `*Ligação:* ${v(reg, 'padrao_ligacao')}`,
    `*Disjuntor:* ${v(reg, 'padrao_disjuntor')}`,
    `*Consumo:* ${v(reg, 'padrao_consumo')}`,
    `*Manda foto?* ${v(reg, 'padrao_foto')}`,
    ...(padraoFraco(reg)
      ? ['', '*ATENÇÃO — o padrão declarado provavelmente não aguenta.* Peça a foto do padrão e da conta antes de marcar qualquer coisa. Aumento de carga na concessionária custa dinheiro e meses.']
      : []),
    ...(reg.obs ? ['', `_${String(reg.obs)}_`] : []),
    ...dica,
    '',
    '_Lista completa: solardoc.app/gerador → Eletroposto → Cadastros._',
  ].join('\n');
}

/**
 * INVESTIDOR NOVO. Passou a existir em 18/08 — antes o lado capital não avisava
 * nada, e quem entrava por link direto (sem passar pela LP) não gerava aviso
 * nenhum em lugar nenhum.
 */
export function montarAvisoCapital(reg: Record<string, unknown>, dica: string[]): string {
  return [
    // Emoji só na primeira linha — a regra está explicada em montarAvisoPonto.
    '💰💰 *INVESTIDOR NOVO*',
    '_Tem o dinheiro, falta o ponto._',
    '',
    `*Nome:* ${v(reg, 'nome')}`,
    `*WhatsApp:* wa.me/${String(reg.telefone || '')}`,
    `*Cidade:* ${v(reg, 'cidade')}`,
    `*Quanto:* ${v(reg, 'capital_faixa')}`,
    `*Com quê:* ${v(reg, 'capital_origem')}`,
    `*Prazo:* ${v(reg, 'prazo')}`,
    ...(reg.obs ? ['', `_${String(reg.obs)}_`] : []),
    ...dica,
    '',
    '_Lista completa: solardoc.app/gerador → Eletroposto → Cadastros._',
  ].join('\n');
}

/**
 * INTEGRADOR NOVO. Sem bloco de pares de propósito: ele não tem contraparte —
 * quem procura ponto é investidor, e oferecer um ponto a quem só quer instalar
 * faria o consultor abrir a conversa errada.
 */
// O CNPJ é gravado só com dígitos (é assim que se compara e se deduplica), mas
// quem lê o aviso vai copiar esse número pra consultar a empresa. 14 dígitos
// seguidos ninguém confere de olho, então a máscara é posta na hora de mostrar.
// Qualquer coisa que não tenha 14 dígitos sai como veio: é melhor a equipe ver
// um número torto e perguntar do que ver um número bonito e errado.
export function cnpjNaTela(bruto: unknown): string {
  const d = String(bruto ?? '').replace(/\D/g, '');
  if (d.length !== 14) return String(bruto ?? '');
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

export function montarAvisoIntegrador(reg: Record<string, unknown>): string {
  return [
    // Emoji só na primeira linha — a regra está explicada em montarAvisoPonto.
    '🔧🤝 *PARCEIRO INTEGRADOR NOVO*',
    '_Instala ou vende. Não é cliente, é canal._',
    '',
    `*Nome:* ${v(reg, 'nome')}`,
    `*WhatsApp:* wa.me/${String(reg.telefone || '')}`,
    `*Cidade:* ${v(reg, 'cidade')}`,
    ...(reg.empresa ? [`*Empresa:* ${v(reg, 'empresa')}`] : []),
    ...(reg.cnpj ? [`*CNPJ:* ${cnpjNaTela(reg.cnpj)}`] : []),
    `*Faz hoje:* ${v(reg, 'integrador_atuacao')}`,
    `*Quer:* ${v(reg, 'integrador_interesse')}`,
    `*Já instalou:* ${v(reg, 'integrador_experiencia')}`,
    `*Equipe:* ${v(reg, 'integrador_equipe')}`,
    ...(reg.obs ? ['', `_${String(reg.obs)}_`] : []),
    '',
    '_Lista completa: solardoc.app/gerador → Eletroposto → Cadastros._',
  ].join('\n');
}
const txt = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max) || null;

router.post('/parceria', async (req: Request, res: Response): Promise<void> => {
  const b = req.body || {};
  const lado = String(b.lado || '').trim();
  const nome = String(b.nome || '').trim().slice(0, 120);
  const telefone = soDigitos(String(b.telefone || ''));

  if (!LADOS.has(lado)) { res.status(400).json({ error: 'lado invalido' }); return; }
  if (nome.length < 3)  { res.status(400).json({ error: 'nome invalido' }); return; }
  if (telefone.length < 12 || telefone.length > 13 || !telefone.startsWith('55')) {
    res.status(400).json({ error: 'telefone invalido' }); return;
  }

  const bruto = {
    lado, nome, telefone,
    cidade:         txt(b.cidade, 120),
    // QUANTO (faixa em reais) e COM QUÊ (recurso próprio, financiamento…) são
    // perguntas diferentes e moram em colunas diferentes: quem vem da LP com um
    // toque só respondeu a segunda, e misturar as duas numa coluna só deixaria
    // "Recurso próprio" na mesma lista de "R$ 50 mil a R$ 100 mil".
    capital_faixa:  txt(b.capital_faixa, 120),
    capital_origem: txt(b.capital_origem, 120),
    prazo:          txt(b.prazo, 80),
    ponto_relacao:  txt(b.ponto_relacao, 80),
    ponto_tipo:     txt(b.ponto_tipo, 120),
    ponto_endereco: txt(b.ponto_endereco, 300),
    ponto_vagas:    txt(b.ponto_vagas, 40),
    ponto_fluxo:    txt(b.ponto_fluxo, 120),
    // `ponto_energia` é derivado da ligação lá na página, e continua gravado
    // porque a aba Cadastros e o alerta já leem esta coluna.
    ponto_energia:  txt(b.ponto_energia, 40),
    // O PADRÃO DE ENTRADA — o que decide quantos carregadores cabem, se precisa
    // de obra na concessionária e quanto tempo até ligar. Era uma pergunta só,
    // respondida no chute; virou um bloco com o porquê antes das perguntas.
    padrao_ligacao:   txt(b.padrao_ligacao, 60),
    padrao_disjuntor: txt(b.padrao_disjuntor, 40),
    padrao_consumo:   txt(b.padrao_consumo, 60),
    padrao_foto:      txt(b.padrao_foto, 60),
    // lado INTEGRADOR
    // Empresa e CNPJ entraram em 16/09/2026: o integrador é canal, não consumidor,
    // e sem o nome da empresa a lista do Gerador vira uma lista de pessoas soltas.
    // Vão como null quando vêm vazios, porque o upsert por (lado, telefone) só
    // sobrescreve o que a requisição manda: cadastro repetido sem CNPJ não apaga o
    // CNPJ que a pessoa já tinha dado.
    empresa:        txt(b.empresa, 120),
    cnpj:           (txt(b.cnpj, 20) || '').replace(/\D/g, '') || null,
    integrador_atuacao:     txt(b.integrador_atuacao, 120),
    integrador_interesse:   txt(b.integrador_interesse, 160),
    integrador_experiencia: txt(b.integrador_experiencia, 80),
    integrador_equipe:      txt(b.integrador_equipe, 80),
    obs:            txt(b.obs, 600),
    origem:         b.origem === 'lp_nota1' ? 'lp_nota1' : 'link_direto',
    cadastrado_em: new Date().toISOString(),
    ...utm(b),
  };

  // CAMPO VAZIO NÃO APAGA CAMPO CHEIO.
  // O upsert é por (lado, telefone) e o PostgREST só sobrescreve as colunas que
  // vêm no corpo — então mandar `null` num campo que este envio não perguntou
  // apaga o que o envio anterior gravou. Pego em produção: a pessoa preenche o
  // formulário inteiro, volta pela LP e entra pelo atalho de um toque (que só
  // manda nome, telefone e cidade), e a faixa de capital some. Do lado do PONTO
  // seria pior: sumiria o ENDEREÇO, que é o motivo do cadastro existir.
  // Chave sem valor sai do objeto; o que está no banco fica onde está.
  const linha: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(bruto)) if (v !== null && v !== undefined) linha[k] = v;

  // ── GRAVA PRIMEIRO, E SÓ ENTÃO RESPONDE ──
  // Até 18/08 a resposta saía ANTES do upsert. A página espera o ok da API pra
  // mostrar "Cadastro recebido" — mas o ok não significava gravado, então
  // qualquer falha (constraint, RLS, 5xx do PostgREST, rede) fazia a tela
  // prometer uma coisa que não aconteceu, e a pessoa ia embora achando que
  // estava na lista. Sem grupo pra entrar, o cadastro é o produto: quem não
  // gravou não se cadastrou, e ele precisa saber pra tentar de novo.
  //
  // O resto — carimbo, aviso, dica de par — continua depois da resposta: aquilo
  // é trabalho da casa, e prender o lead esperando WhatsApp da equipe seria
  // cobrar dele o nosso tempo.
  let reg: Record<string, unknown> | null = null;
  // Só o valor da coluna vira "Município-UF"; `bruto.cidade` segue cru para os avisos.
  const linhaGravar = linha.cidade ? { ...linha, cidade: cidadeParaGravar(linha.cidade, telefone) } : linha;
  try {
    const { data, error } = await supabaseGerador
      .from('eletroposto_parceria')
      .upsert(linhaGravar, { onConflict: 'lado,telefone' })
      .select('*').single();
    if (error) throw error;
    reg = data as Record<string, unknown>;
  } catch (err) {
    logger.error('io-eletroposto-parceria', `falha gravando ${lado} ${telefone}`, err);
  }

  if (!reg) {
    res.status(500).json({ ok: false, error: 'nao consegui gravar' });
    // Gravação que falha não pode virar silêncio: o lead existe e ninguém sabe
    // dele. O aviso de perda sai mesmo com a resposta já sendo erro.
    avisarEquipe([
      '⚠️ *CADASTRO PERDIDO — grave na mão*',
      '',
      `Alguém se cadastrou como *${rotuloLado(lado)}* e a gravação falhou.`,
      '',
      `*Nome:* ${nome}`,
      `*WhatsApp:* wa.me/${telefone}`,
      `*Cidade:* ${bruto.cidade || '—'}`,
    ].join('\n')).catch(() => {});
    return;
  }

  // LeadQuente: investidor com R$ 100 mil ou mais. Só depois do upsert, e ANTES da
  // resposta: a Vercel corta o que roda depois dela. O teto de ~1,5 s mora em
  // enviarQuizMeta. `teste: true` grava sem tocar ninguém, Meta incluído.
  const capitalMin = capitalMinimo(reg.capital_faixa);
  // Nome começando com "teste" também não vai (12/10/2026): desde a regra da
  // agenda o cadastro da LP é o passo ANTES do horário, e a ficha de conferência
  // passa por aqui sem a chave `teste`.
  if (lado === 'capital' && b.teste !== true && !ehNomeDeTeste(nome) && capitalMin !== null && capitalMin >= CAPITAL_QUENTE) {
    await enviarQuizMeta({
      produto: 'eletroposto', nome: 'LeadQuente', origem: 'website', eventId: eventIdLeadQuente(telefone),
      pessoa: { telefone, nome, cidade: reg.cidade },
      navegador: navegadorDe(req, b), urlDaPagina: 'https://solardoc.app/io/eletroposto/parceria',
      dados: { lado, capital_faixa: String(reg.capital_faixa) },
    }, 'io-eletroposto-parceria');
  }

  // Cadastrou (investidor, ponto, integrador ou arrendamento): param os toques da DM (`ig_ref`) e sai o "saiu sem marcar" (nunca lançam).
  await Promise.all([cancelarToquesPorRef(b.ig_ref), encerrarSaiuEletroposto(telefone)]);
  res.json({ ok: true });

  (async () => {
    // Carimba a porta na ficha do funil também: "quantos dos recusados escolheram
    // alguma porta" é pergunta do funil, e o painel do /admin lê a ficha.
    try {
      await supabaseGerador.from('eletroposto_nota1')
        .update({ lado, lado_em: new Date().toISOString() })
        .eq('telefone', telefone).is('lado', null);
    } catch { /* a ficha pode nem existir: quem entra por link direto não é NOTA 1 */ }

    // `teste: true` grava e não manda — é assim que se confere a rota em
    // produção sem tocar o WhatsApp do Thiago e do Diego. Fica ANTES da decisão
    // por lado pra o modo teste valer em qualquer lado, hoje e nos que vierem.
    if (b.teste === true) return;
    // CADASTRO AUTOMÁTICO (15/09/2026): o quiz da LP grava o investidor recusado sem
    // formulário e manda a pessoa direto para o /ponto-certo. Grava e carimba a ficha
    // como qualquer cadastro, mas NÃO avisa a equipe: ser recusado não é notícia
    // (regra de 18/08). O aviso continua saindo para quem se cadastra na página.
    if (b.automatico === true) return;

    // Gravação que falhou não vira aviso de cadastro — viraria mensagem sobre
    // uma linha que não existe, e a equipe procuraria alguém que não está lá.
    // Mas TAMBÉM não pode virar silêncio: o lead existe e ninguém sabe dele.
    if (!reg) {
      await avisarEquipe([
        '⚠️ *CADASTRO PERDIDO — grave na mão*',
        '',
        `Alguém se cadastrou como *${rotuloLado(lado)}* e a gravação falhou.`,
        '',
        `*Nome:* ${nome}`,
        `*WhatsApp:* wa.me/${telefone}`,
        `*Cidade:* ${bruto.cidade || '—'}`,
      ].join('\n'));
      return;
    }

    // ── UMA mensagem por pessoa por lado, e ponto ──
    // A página desiste em 8s e reabilita o botão: quem está em rede ruim manda
    // duas vezes, e o upsert absorve isso calado. O marcador é gravado ANTES do
    // envio pra a segunda tentativa encontrar a vaga tomada.
    //
    // MAS ele é DEVOLVIDO quando o envio falha (o `catch` lá embaixo apaga a
    // chave). Sem isso, um erro do Z-API — a linha já caiu por 41h uma vez —
    // deixaria a marca no banco e o lead ficaria sem aviso PARA SEMPRE, sem
    // ninguém saber. Perder um aviso é pior que arriscar um repetido.
    const jaAvisou = await marcarAviso(lado, telefone);
    if (jaAvisou) {
      logger.info('io-eletroposto-parceria', `aviso repetido barrado: ${lado} ${telefone}`);
      return;
    }

    try {
      const cidadeReg = (reg!.cidade as string) || null;
      // A dica olha o OUTRO lado: ponto novo procura investidor, e vice-versa.
      // O integrador NÃO tem outro lado: pedir a dica pra ele devolveria pontos
      // ou investidores que não são dele, e o consultor abriria a conversa
      // errada. Sem bloco é melhor que bloco errado.
      const dica: string[] = lado === 'integrador' ? []
        : await blocoParesSeguro(cidadeReg, lado === 'ponto' ? 'capital' : 'ponto', telefone);
      const aviso = lado === 'ponto'      ? montarAvisoPonto(reg!, dica)
                  : lado === 'integrador' ? montarAvisoIntegrador(reg!)
                  :                         montarAvisoCapital(reg!, dica);
      // EP_AVISOS_INTERNOS_OFF=1: o cadastro já está gravado; só o envio à equipe é pulado.
      if (!pularAvisoInterno(`ARRENDAMENTO — ${rotuloLado(lado)} NOVO`, reg!.id as number | string)) await avisarEquipe(aviso);
      logger.info('io-eletroposto-parceria', `${lado} novo #${reg!.id} de ${nome} (${telefone})`);
    } catch (err) {
      logger.error('io-eletroposto-parceria', `aviso falhou pra ${telefone}`, err);
      // Devolve a vaga: com a marca no banco e a mensagem não enviada, este lead
      // ficaria sem aviso PARA SEMPRE, e ninguém saberia. A linha já caiu 41h
      // seguidas uma vez — isso não é hipótese.
      await desmarcarAviso(lado, telefone);
    }
  })();
});

// Cadastro de intenção da NEXUS (link da bio): só grava. Handler em ./nexusInteresse.
router.post('/nexus-interesse', nexusInteresseLimiter, cadastrarInteresse);
// Leitura da lista no /admin (hub NEXUS Instagram): GET /io/eletroposto/nexus-instagram/admin.
router.get('/nexus-instagram/admin', authMiddleware, adminMiddleware, listarInteressesAdmin);
// Pedido de preço de produto da NEXUS (porta Produtos do link da bio): só grava. Handler em ./nexusProduto.
router.post('/nexus-produto', nexusProdutoLimiter, cadastrarPedidoProduto);
router.get('/nexus-produtos/admin', authMiddleware, adminMiddleware, listarProdutosAdmin);

export default router;
