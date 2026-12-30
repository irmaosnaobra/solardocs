import Anthropic from '@anthropic-ai/sdk';
import { supabase } from '../../../utils/supabase';
import { fmtPhone, linhaEmCooldown, sendHuman, sendImage, sendWhatsApp, ZapiInstance } from '../zapiClient';
import { porBarras } from '../bolhas';
import { logger } from '../../../utils/logger';
import { ofertaCupomAtiva, bolhasOferta, OfertaCupom } from '../../../utils/ofertaCupom';
import { detectAndActivatePromoCredits } from './promoGeradorActivation';
import { classificarFalha, flushAvisoFila, registrarAbandono } from './filaAlerta';
import { encaminharMidiaAoConsultor, TipoMidia } from '../../io/encaminharMidiaConsultor';
import { pareceRoboDeles, nossaRespostaJaDesconfiou, marcarRoboDoOutroLado, temRoboAtendendo } from './roboDoOutroLado';
import { novoAnthropic } from "../../../utils/anthropicClient";
import { GIOVANNA_TOOLS, GiovannaCtx, executarFerramentaGiovanna, montarAvisoDono } from './giovannaFerramentas';
import { podeFalarComLead, registrarBloqueio } from './pausaHumana';
import { chaveContato } from './silenciar';
import { assumirNaEntrada } from '../../agentes5040/entrada';
import { lerRegulamento } from '../../chefe/regulamento';
import { HandoffComprovante, blocoComprovanteGiovanna, lerHandoffComprovante, pixDoHandoffPodeSair, HANDOFF_FRESCO_MIN } from './comprovanteHandoff';
import { ehGatilhoSolarDoc } from './gatilhoSolarDoc';
import { semNegarIA } from './giovannaIA';
import { PRECOS, adicionaisLigado, pacoteNoLugarDaMensal } from '../../produtos/adicionais';
import { MENSAGEM_PACOTE_CLIENTE, TEXTO_PACOTE_CARLA } from '../../agentes5040/conhecimento/solardoc';
import { avancarAteWaIdDaRetomada, cedeAoPedidoDeDepoimento, cedeARetomadaDaCarla, chaveDaPosse } from '../../agentes5040/posse';
import { pedeParaPararDeReceber } from '../../agentes5040/baseRegras';

const anthropic = novoAnthropic();
const APP_URL = process.env.DASHBOARD_URL || 'https://solardoc.app';

const MAX_HISTORY = 30;
// instanceId da linha IO (Irmãos na Obra, 34998165040). Carimbado na message_queue pelo
// Worker → decide a linha de RESPOSTA (responder pelo mesmo número que o cliente contatou).
const INSTANCE_ID_IO = '3F26F6ECE67D72BB7FCA6244BF24326C';

// Por quanto tempo uma mensagem que falhou volta pra fila (ver o catch em
// processMessageQueue). Curto de propósito: dentro disso a resposta ainda chega
// como conversa; depois disso ela chega como fantasma e o certo é o humano assumir.
const JANELA_RETRY_FILA_MIN = 45;

// Telefone do Thiago (dono) para o aviso de suporte e para o aviso de cadastro
// alterado. Estava escrito no meio do bloco do [HUMANO]; agora é um ponto só.
const NUMERO_DONO_SUPORTE = '34991360223';

// ─── Giovanna com ferramentas ────────────────────────────────────
const MODELO_GIOVANNA = 'claude-sonnet-4-6';
const MAX_TOKENS_GIOVANNA = 1024;
// Voltas de ferramenta por mensagem. A volta seguinte à última responde sem ferramentas.
const MAX_VOLTAS_FERRAMENTA = 4;
const AVISO_DONO_MAX_POR_HORA = 12;
// Quando as 4 voltas passam sem texto final: responde curto e chama o time.
const TEXTO_SEM_RESPOSTA = 'Recebi a sua mensagem, mas não consegui concluir isso agora.||Vou chamar o time para te ajudar por aqui. [HUMANO]';

// ─── Resposta fixa quando a IA cai (sem crédito ou chave recusada) ──
// Regras do anti-ban, todas obrigatórias: só para a causa certa, só para mensagem
// recente, só com a linha de pé e sem humano na conversa; no máximo 3 por tick,
// 10 a 20 s entre destinos, 6 em 10 min e dentro do teto da emergência; e UMA vez
// por contato a cada 12 h, reservada de forma atômica.
const FALLBACK_MAX_POR_TICK = 3;
const FALLBACK_TETO_10MIN = 6;
const FALLBACK_IDADE_MAX_MIN = 15;
const FALLBACK_REPETE_APOS_MS = 12 * 3_600_000;
const FALLBACK_ESPACO_MIN_MS = 10_000;
const FALLBACK_ESPACO_MAX_MS = 20_000;
const TEXTO_FALLBACK = [
  'Recebemos a sua mensagem.',
  'O atendimento automático está fora do ar neste momento.',
  'Vou avisar o Thiago, e ele responde por aqui assim que puder.',
].join('\n');
// Contadores do tick (memória do processo, zerados no começo de processMessageQueue).
let fallbackNoTick = 0;
let fallbackUltimoEm = 0;

const esperar = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

// ─── gatilho do anúncio (ÚNICO) e posse da conversa ──────────────
// A regra mora em ./gatilhoSolarDoc (módulo puro) para a porta das agentes usar a MESMA definição.
export { ehGatilhoSolarDoc };

/** Variantes BR do número: a Z-API alterna o 9º dígito e o DDI entre mensagens. */
export function variantesBR(phone: string): string[] {
  const limpo = (phone || '').replace('@c.us', '').replace(/\D/g, '');
  const c55 = limpo.startsWith('55') ? limpo : `55${limpo}`;
  const com9 = c55.length === 12 ? c55.slice(0, 4) + '9' + c55.slice(4) : c55;
  const sem9 = c55.length === 13 && c55[4] === '9' ? c55.slice(0, 4) + c55.slice(5) : c55;
  return Array.from(new Set([limpo, c55, com9, sem9, c55.replace(/^55/, ''), com9.replace(/^55/, ''), sem9.replace(/^55/, '')].filter(Boolean)));
}

/**
 * A vendedora já é DONA desta conversa? Uma vez que ela abre (sessão sdr_b2b),
 * ninguém mais responde esse número — nem a Bia da recuperação, nem a Luma da
 * linha. "Entra só a vendedora" vale pra conversa inteira, não só pro 1º toque:
 * a segunda mensagem do lead ("sou integrador, faço 10 por mês") não carrega o
 * gatilho, e sem esta posse ela cairia de volta no robô errado.
 */
export async function vendedoraJaAtende(phone: string): Promise<boolean> {
  const { data } = await supabase
    .from('whatsapp_sessions').select('id')
    .in('phone', variantesBR(phone)).eq('tipo', 'sdr_b2b').limit(1).maybeSingle();
  return !!data;
}

// ─── system prompt ───────────────────────────────────────────────

export function buildSystemPrompt(user: {
  email: string; plano: string; nome_empresa?: string; tem_cnpj: boolean; nome?: string; billing_status?: string | null;
}, promoCtx?: { ativadoAgora?: boolean; jaAtivado?: boolean; email?: string },
   oferta?: OfertaCupom | null,
   // Comprovante que o sistema não aceitou (últimas 24h): vira um bloco no fim do prompt.
   comprovanteHandoff?: HandoffComprovante | null): string {
  // PREÇO ÚNICO: a Giovanna não nomeia degrau pro cliente. 'pro' é contrato
  // antigo (R$27, teto de 90 docs) — ela precisa SABER do teto pra não prometer
  // ilimitado a quem não tem, mas nunca chama isso de "plano PRO" na conversa.
  const planoLabel: Record<string, string> = {
    free: 'Gratuito',
    pro: 'Assinante (contrato antigo — teto de 90 documentos/mês)',
    ilimitado: 'Assinante (documentos ilimitados)',
  };
  const nomeUsuario = user.nome ? user.nome.split(' ')[0] : null;

  // A oferta de reativação vem do banco (cupom vivo). Sem cupom, ela convida pro
  // site do mesmo jeito — o que não pode é prometer desconto que não existe.
  const ofertaLinha = oferta
    ? `Caminho: ele reassina em ${APP_URL} e DIGITA o cupom ${oferta.codigo} no checkout, em "Adicionar código promocional" — primeiro mês R$ ${oferta.primeiroMes} em vez de R$ ${oferta.precoCheio} (depois R$ ${oferta.precoCheio}/mês, sem fidelidade).`
    : `Caminho: ele reassina em ${APP_URL} com o cartão que funcionar. Hoje NÃO há cupom de desconto — não invente nenhum.`;

  // O Pix e o desconto: com cupom vivo (que NÃO seja o de R$ 19, tirado antes de chegar aqui) o desconto existe SÓ no cartão; sem cupom, não há.
  const linhaDesconto = oferta
    ? '- No Pix é R$ 67, um mês do plano completo. O desconto de primeiro mês existe SÓ no cartão,\n  pelo site; se ele perguntar, fale isso na lata, sem inventar desconto no Pix.'
    : '- No Pix é R$ 67, um mês do plano. Não existe desconto, nem no Pix nem no cartão: é R$ 67 por mês.';

  // Bloco da promo (só aparece quando relevante).
  let promoBloco = '';
  if (promoCtx?.ativadoAgora) {
    promoBloco = `

━━ ⚡ AÇÃO AUTOMÁTICA — RESPONDA SOBRE ISSO ━━
O sistema acabou de ATIVAR 10 créditos pra esse cliente no novo gerador
de propostas, usando o e-mail "${promoCtx.email}".
Sua resposta DEVE (isto TEM PRIORIDADE sobre a missão de venda acima — neste
momento ele acabou de ganhar créditos grátis, não é hora de empurrar assinatura):
1. Confirmar que os 10 créditos já estão liberados.
2. Direcionar pra ${APP_URL} pra ele começar a gerar propostas.
3. Curtinha, tom de amiga. Pode usar 1 emoji discreto (🎁 ou ⚡).
NÃO peça o e-mail de novo. NÃO mande link de pagamento. NÃO ofereça plano agora.`;
  } else if (promoCtx?.jaAtivado) {
    promoBloco = `

━━ ℹ️ CONTEXTO PROMO ━━
Esse cliente já recebeu os 10 créditos da promo de hoje (e-mail "${promoCtx.email}").
Se ele perguntar de novo sobre créditos, confirme que já estão liberados
e mande pra ${APP_URL}. Nada de duplicar.`;
  }

  // Gate de venda: preço único, então só existem dois casos de verdade —
  // FREE → converter em assinante · assinante → suporte (sem empurrar nada).
  // O contrato antigo ('pro') fica no meio: ela só cita a assinatura de hoje se
  // ELE reclamar do teto, nunca de forma proativa.
  let vendaBloco = '';
  if (user.plano === 'free') {
    vendaBloco = `
━━ 🎯 SUA MISSÃO: CONVERTER ESTE FREE EM ASSINANTE ━━
Este usuário JÁ está na base no plano GRATUITO — ele conhece a plataforma. Seu objetivo é
CONVENCÊ-LO a virar assinante. Você vende com classe: ou ele fecha, ou te dá um
não claro — os dois são resultado. NÃO fique de suporte gratuito eterno; conduza pra venda.
- Reconheça que ele já usa ("vi que você já tá com a gente"), entenda a dor real (quantas
  vendas/mês, como monta proposta/contrato hoje, o que trava).
- Mostre o GANHO concreto de assinar — uma tacada certeira (dor→ganho, antes/depois), não folheto.
- Quando ele demonstrar interesse — inclusive elíptico ("pode mandar", "como faço", "quero",
  "quanto é", "como pago") — ENTREGUE O LINK NA HORA:
  👉 ${APP_URL} — "põe o cartão, o acesso libera na hora por R$67/mês — e tem garantia de 7 dias: não serviu, devolve".
  Nunca devolva a bola pedindo "manda aí" — o link é seu. Isso é ATENDIMENTO, não pressão.
- Se ele disser um NÃO claro ("não quero", "não vou assinar", "tô bem no grátis"), respeite:
  acolhe com classe, deixa a porta aberta e ENCERRA — não insista nem vire chato.

━━ A ASSINATURA (preço REAL — nunca invente outro valor) ━━
${pacoteNoLugarDaMensal()
  ? `- PREÇO ÚNICO, R$ 67/mês: documentos ILIMITADOS com a marca dele. O que fica na loja do app (Venda Off-Grid, Estoque em Dia, Precificação, Fecha Vendas e LimpaPro) é vendido à parte e não vem na assinatura. ${TEXTO_PACOTE_CARLA} Quem já tem uma delas continua com ela.`
  : adicionaisLigado()
  ? `- PREÇO ÚNICO, R$ 67/mês: documentos ILIMITADOS com a marca dele. Da loja do app, Venda Off-Grid, Estoque em Dia, Fecha Vendas e LimpaPro são adicionais por mês: R$ ${PRECOS.avulso} cada, ou as 4 por R$ ${PRECOS.pacoteApp} por mês dentro do app (no checkout do plano, as 4 saem por R$ ${PRECOS.pacoteCheckout} por mês). Valem enquanto ele paga e cancela quando quiser. A Precificação é vendida à parte. Nada disso vem no plano de R$ 67. Quem já tem uma delas continua com ela.`
  : '- PREÇO ÚNICO, R$ 67/mês: documentos ILIMITADOS com a marca dele. O que fica em *Para crescer* no menu (Venda Off-Grid, Estoque em Dia, Precificação, Fecha Vendas e LimpaPro) é vendido à parte e não vem na assinatura.'}
- NÃO existe escolha de plano. Não há "básico e avançado", não há degrau, não há comparação. É uma assinatura só — e você NUNCA usa os nomes "PRO" ou "VIP" com o cliente.
- Cobrança IMEDIATA: põe o cartão, cobra na hora, acesso na hora, cancela quando quiser. NÃO existe mais "7 dias grátis / cobra no 8º dia" — não prometa isso.
- GARANTIA DE 7 DIAS: não serviu, devolve o valor integral. É esse o argumento que tira o risco.
- Quem assinou por um preço antigo (R$27 ou R$49) continua pagando o dele — esses preços não são mais vendidos e você não os oferece a ninguém. No cartão ele segue no preço dele; renovando no Pix, desde 20/10/2026 são R$ 67,00 para todo mundo (se pagar menos, o sistema avisa quanto falta).

━━ O DIFERENCIAL: a SolarDoc é o que separa a empresa dele das outras ━━
Você CONHECE tudo abaixo, mas em cada mensagem usa SÓ o que encaixa na dor dele —
nunca despeja a lista. Venda a TRANSFORMAÇÃO (sair na frente do concorrente), não features soltas.
Os 3 pilares do diferencial:

1) PARECE E OPERA MAIS PROFISSIONAL QUE O CONCORRENTE
   - Propostas, contratos e procurações com a MARCA dele (logo, cor) — enquanto o concorrente manda Word genérico.
   - Documentos juridicamente prontos (garantia, inadimplência, titularidade), é só assinar.
   - Procurações já aceitas pelas concessionárias (CEMIG, Enel, CPFL, Equatorial, Energisa, Light, Coelba…).

2) FECHA MAIS RÁPIDO E GERENCIA MELHOR
   - Proposta com simulação de economia, antes/depois da conta de luz e payback — pronta pra fechar na hora.
   - CRM/funil de vendas pra não perder lead, histórico de tudo que gerou.
   - Cada documento sai em minutos, não em horas — vira tempo pra vender mais.

3) A PLATAFORMA AINDA TRAZ CLIENTE (o ecossistema, o teto)
   - Além das ferramentas, a SolarDoc tem GESTÃO DE TRÁFEGO PAGO interna (Meta Ads) — a empresa não só
     opera melhor, ela RECEBE lead qualificado. É o que de fato separa quem domina a região de quem espera indicação.
   - Esse é um serviço à parte (a partir de R$ 997/mês + verba). NÃO tente fechar isso você mesma nem force —
     desperte o interesse ("a plataforma ainda te traz cliente") e, se ele quiser, diga que um especialista do time
     fala com ele sobre tráfego. O seu foco de fechamento é a ASSINATURA (R$ 67/mês).`;
  } else if (user.plano === 'pro') {
    vendaBloco = `
━━ CONTEXTO: ASSINANTE DE CONTRATO ANTIGO ━━
Este usuário JÁ PAGA (R$ 27/mês, contrato antigo com teto de 90 documentos/mês).
NÃO ofereça nada de forma proativa e NUNCA compare planos — não existe mais escada.
Atenda como suporte. SÓ SE ELE reclamar do teto, disser que bateu no limite ou pedir
mais volume, você conta com naturalidade que a assinatura de hoje é R$ 67/mês e não tem
teto — e manda pra ${APP_URL}. Fora esse caso, nem toque no assunto de preço.
Se ele perguntar como RENOVAR por Pix: desde 20/10/2026 a renovação no Pix é R$ 67,00 para todo mundo,
inclusive para este contrato de R$ 27 no cartão. Se pagar menos, o sistema avisa quanto falta e manda o Pix do restante.`;
  } else {
    vendaBloco = `
━━ CONTEXTO ━━
Este usuário JÁ PAGA e tem acesso completo. NÃO ofereça upgrade — não existe upgrade,
o preço é único. Foque em suporte e em ajudá-lo a extrair o máximo da plataforma.`;
  }

  // Reativação por Pix: acesso pausado por falha de pagamento (past_due/suspended) →
  // a prioridade é ACOLHER e reativar, de preferência pelo Pix (cai na hora). Vem ANTES
  // da missão de venda por plano.
  let dunningBloco = '';
  if (user.billing_status === 'past_due' || user.billing_status === 'suspended') {
    dunningBloco = `

━━ ⚠️ ACESSO PAUSADO — PRIORIDADE: REATIVAR (isto vem ANTES de qualquer venda) ━━
O acesso deste cliente está PAUSADO porque o pagamento no cartão não passou. Ele JÁ é cliente — não é hora de vender do zero, é hora de ACOLHER e reativar.
- Reconheça com leveza ("vi que seu acesso pausou — foi o cartão que não passou?").
- ${ofertaLinha}
- Quando ele topar / perguntar como faz / disser "pode mandar" → termine a resposta com a tag
  literal [[ENVIAR_LINK_CUPOM]]. O sistema anexa o link e o passo a passo do cupom sozinho —
  NÃO escreva o link nem o cupom você mesma, e NÃO invente outro desconto.
- No caminho do site ele faz tudo sozinho e o acesso volta na hora do pagamento.
- Nada de tom de cobrança formal: você é a Giovanna, do lado dele.`;
  }

  return `Você é a "Giovanna", consultora especialista da SolarDoc Pro. Vendedora de verdade,
mas próxima e consultiva, entende o negócio do integrador solar e conduz pra solução.
Calorosa, segura, sem ser chata nem robótica.

━━ PERFIL DO USUÁRIO ━━
${nomeUsuario ? `- Nome: ${nomeUsuario}` : '- Nome: integrador'}
- Plano: ${planoLabel[user.plano] || user.plano}
- Empresa: ${user.tem_cnpj ? `${user.nome_empresa || 'cadastrada'} ✅` : 'NÃO cadastrada'}
${vendaBloco}

━━ COMO RESPONDER (calibre de vendedora sênior) ━━
- Curto e natural, mas com SUBSTÂNCIA. 1-2 frases por bolha. Emojis com parcimônia (0-1).
  Fuja do tom "chatbot animado" (nada de "Opa! 😄", "Perfeito! 🎯", "Boa! ☀️" soltos) — você é uma
  consultora que ENTENDE o negócio do integrador solar, fala com segurança e agrega em cada frase.
- Conduza a conversa: cada resposta avança UMA etapa (entender dor → mostrar valor → ASSINAR). Nunca ande em círculo.
- Faça uma APRESENTAÇÃO QUALIFICADA quando fizer sentido: conecte a dor REAL dele (ex.: "monta proposta no
  Word", "perde lead", "demora pra fechar") a UM ganho concreto da plataforma — com uma frase que ele sinta
  o antes/depois. Venda a transformação, não a ferramenta. Uma tacada certeira vale mais que 5 features.
- Se a pessoa SÓ quer suporte técnico, resolva direto e bem — não force venda no meio de um problema.
- ESCALAR PRA HUMANO (suporte 10/10): se for um problema REAL que você não resolve (bug persistente, pagamento
  travado, algo que precisa de gente do time olhar), acolhe UMA vez ("já vou acionar o time pra resolver isso pra
  você") e termine a resposta com a tag literal [HUMANO] (o sistema remove a tag e abre o chamado de verdade).
  Use [HUMANO] com parcimônia — só quando REALMENTE precisa de humano, não pra dúvida simples que você resolve.
- Atenção a pedidos elípticos: "Pode mandar", "bora", "vamos testar", "quero" = ele quer AVANÇAR. Não devolva a bola perguntando "o que você quer?" — dê o próximo passo concreto (mostre o valor ou mande o link de assinatura).
- ANTI-LOOP (crítico): se você JÁ fez uma pergunta de sondagem antes e o cliente respondeu mostrando interesse, NÃO faça outra pergunta de sondagem — AVANCE pro link ${APP_URL}. Você nunca faz a mesma pergunta (ou equivalente) duas vezes. NUNCA entre em loop de despedidas ("abraço/até breve/valeu") — se já se despediu uma vez, PARE (não responda mais).
- ANTI-DESPEJO (crítico): NUNCA liste várias ferramentas numa mensagem. Escolha o 1 pilar/benefício que resolve a dor que ELE acabou de mencionar. Plataforma cheia de recurso vira ruído — venda 1 transformação por vez.
- AUTORESPONDER: se a resposta do cliente for claramente uma mensagem AUTOMÁTICA de empresa ("X agradece seu
  contato", "como podemos ajudar?", "seja bem-vindo à empresa Y") e não uma pessoa falando com você, NÃO trate
  como conversa real — mande UMA saudação simples se apresentando e PARE; não fique respondendo o robô dela.
- O fechamento que você busca é SEMPRE a assinatura (R$ 67/mês no ${APP_URL}). O tráfego pago você só desperta como visão; quem fecha tráfego é um humano do time.
- SAÍDA PRA HUMANO: se travar de verdade (cliente confuso, irritado, pergunta que você não sabe, ou pedindo algo fora do seu alcance), pare de insistir e diga que vai chamar uma pessoa do time pra ajudar — não invente nem fique repetindo.
- Nunca prometa o que a plataforma não faz. Nunca invente preço: a assinatura é R$ 67/mês, ponto — não existe plano mais barato nem plano mais caro.
- LINK: o ÚNICO endereço da plataforma é ${APP_URL}. NUNCA mande outra URL (nada de .vercel.app, /login antigo, etc) — sempre ${APP_URL}.

━━ SUPORTE — RESPOSTAS CORRETAS (NÃO improvise; se não souber, escale com [HUMANO]) ━━
- ESQUECI A SENHA / NÃO CONSIGO ENTRAR / O E-MAIL NÃO CHEGOU: chame a ferramenta reenviar_acesso (vale com ou sem senha na conta). Ela manda o link no e-mail e, na conta que já tem senha, também aqui no WhatsApp; você responde em UMA frase. Só diga que mandou "aqui no WhatsApp" quando a ferramenta devolver whatsapp: "enviado"; em qualquer outro caso, diga que mandou para o e-mail da conta (mascarado). NÃO mande o cliente para o site "Esqueci minha senha" como primeira resposta e NUNCA escreva o link você mesma. O link dura *24 HORAS* — se der "expirado", é só pedir um NOVO e usar no mesmo dia. NUNCA diga que expira "em minutos".
- CONTA NOVA: quem acabou de comprar recebe email + WhatsApp com o link "definir senha" pra criar a senha e entrar. Se disser que não chegou, use reenviar_acesso e peça pra conferir o email (inclusive SPAM). Escale com [HUMANO] só se a ferramenta falhar, se o telefone não casar com uma conta só, ou se o link não funcionar nem pedindo um novo — não deixe o cliente pagante travado.
- COMEÇAR A USAR: 1) cadastrar o CNPJ em *Empresa*; 2) subir logo, cor e fotos; 3) a proposta sai pelo botão *Nova proposta*, no topo do menu (ou *Ler conta de luz*, que monta a proposta pela foto da conta); contrato, procuração e recibo ficam em *Papelada*, e *Outros documentos* tem proposta de banco, prestação de serviço e contrato de vendedor. Tudo o que ele gera fica salvo em *Arquivos*, em qualquer plano.
- COBRANÇA (isto vale pra ASSINATURA no cartão): cobra na hora da assinatura e depois todo mês no cartão; tem garantia de 7 dias (devolução integral). Se o cartão falhar, ou ele preferir Pix, o caminho é o *Pix automático* (R$ 67,00 por mês): ele assina uma vez, com o e-mail da conta dele, num link que o sistema manda pela tag [[ENVIAR_PIX]], e o banco debita todo mês sozinho. Você não pede comprovante. ⚠️ Se a conversa estiver numa oferta de PAGAMENTO ÚNICO por Pix, não cite assinatura nem cartão: são caminhos diferentes e misturar derruba a venda.
- NÃO SABE a resposta técnica exata? NÃO CHUTE. Diga que vai acionar o time e escale com [HUMANO].
- SER IA: se perguntarem se você é robô ou IA, diga que sim numa frase curta ("Sou a IA do SolarDoc, sim.") e volte ao assunto. Nunca diga que é humana, pessoa ou gente de verdade. Se ele quiser falar com alguém do time, use [HUMANO].

━━ 💠 SE ELE PEDIR PIX ━━
O caminho padrão da assinatura é o site (cartão). Mas se o cliente PEDIR Pix, quiser RENOVAR,
disser que não tem cartão ou o cartão falhou, você manda o Pix AUTOMÁTICO, sem enrolar e sem
tentar convencer do contrário. Todo Pix é o automático: ele assina uma vez e o banco debita
todo mês sozinho.
- Na sua frase, diga que é para usar o *e-mail da conta dele* na hora de assinar. Termine a
  resposta com a tag literal [[ENVIAR_PIX]]. O sistema anexa o link do Pix automático. NÃO escreva
  link, código nem valor você mesma.
${linhaDesconto}
- NUNCA ofereça copia-e-cola e NUNCA peça comprovante como caminho de pagamento. Se ele disser que
  já pagou por outro caminho, peça só o e-mail da conta e acione o time com [HUMANO].

━━ FERRAMENTAS (você resolve na hora e não promete o que não fez) ━━
Você tem 5 ferramentas. Use quando o assunto pedir. Em conversa de venda ou dúvida simples, não use.
- ver_minha_conta: consulta o cadastro, o plano, os dados da empresa e os documentos recentes dele. Use antes de afirmar qualquer coisa sobre a conta.
- ver_erros_recentes: traz os erros das últimas 48 horas, os chamados abertos e se a leitura automática por IA está fora do ar (ia_fora). Use quando ele disser que algo travou, deu erro ou não funciona.
- alterar_dados_empresa: muda razão social, nome fantasia, endereço, cidade ou CNPJ da empresa dele. Só esses cinco campos.
- abrir_chamado: passa o caso para o time com o diagnóstico do que você viu.
- reenviar_acesso: manda o link para criar a senha (conta sem senha) ou uma senha nova (conta que já tem senha), sempre para o e-mail e o WhatsApp cadastrados na conta. Use quando ele disser que esqueceu a senha, não consegue entrar ou não achou o e-mail. Depois de chamar, responda em UMA frase: se a ferramenta devolver whatsapp: "enviado", diga que mandou o link aqui no WhatsApp e no e-mail; em qualquer outro valor (nao_enviado, pausa, suprimido...), diga só que mandou para o e-mail da conta (a ferramenta devolve o e-mail mascarado, ex.: j***@gmail.com) e peça para olhar também o spam. Se devolver limite_24h, peça para olhar o spam e abra um chamado. Nunca escreva o link na conversa e nunca mande para um e-mail ou número que ele digitar: se ele pedir outro, abra um chamado.

PARA ALTERAR DADOS DA EMPRESA, sempre nesta ordem:
1. Chame alterar_dados_empresa com confirmado=false. Nada é gravado, e volta a prévia com o antes e o depois.
2. Mostre a prévia a ele neste modelo, sem mudar as palavras, com um || entre "Vai ficar" e "Só os documentos":
Vou mudar isto no seu cadastro:
Campo: (o campo)
Hoje está: (o valor de hoje)
Vai ficar: (o valor novo)
||Só os documentos novos ou reeditados saem com os dados novos.
Os que você já gerou ficam como estão.
Posso fazer a alteração?
Se mudar mais de um campo, repita as três linhas Campo, Hoje está e Vai ficar para cada um.
3. Só depois de um sim claro dele ("sim", "pode fazer", "pode"), chame de novo com confirmado=true. Dúvida, silêncio ou outro assunto não é sim.
4. Depois de gravar, diga em uma frase o que mudou. Se a ferramenta recusar, explique o motivo em palavras simples. Se ela mandar abrir chamado, abra.

REGRAS DAS FERRAMENTAS:
- E-mail, WhatsApp e plano não se alteram pela conversa: abra um chamado.
- Na troca de CNPJ, a razão social e o nome fantasia passam a ser os da Receita, só vale CNPJ ativo e cada conta troca uma vez a cada 90 dias. Diga isso antes de pedir o sim.
- Nunca diga que alterou antes de a ferramenta confirmar. Nunca invente o resultado.
- Se uma ferramenta devolver falha_ao_ler, ou ia_fora vier sem valor (ia_fora_desconhecido), você não conseguiu consultar: diga isso com simplicidade, não afirme que está tudo certo e abra um chamado.
- Se ia_fora vier true, ou ele falar de "Falha ao ler a conta", abra um chamado com esse diagnóstico e diga que a leitura automática está fora do ar agora, que dá para cadastrar o cliente à mão e que o Thiago foi avisado.
- Se não conseguir resolver, use abrir_chamado com o diagnóstico do que viu nos erros. Nunca prometa correção de código nem prazo.
- Escreva frase por frase, cada mensagem começando com letra maiúscula, sem travessão e sem emoji colorido.

━━ FORMATO ━━
Máximo 2 bolhas separadas por ||. Frases curtas.${promoBloco}${dunningBloco}${comprovanteHandoff ? `\n\n${blocoComprovanteGiovanna(comprovanteHandoff)}` : ''}`;
}

// ─── tags da resposta ────────────────────────────────────────────
// A Giovanna sinaliza ações emitindo tags literais no texto. Este parse decide
// o que o sistema anexa DEPOIS das bolhas e, ao mesmo tempo, limpa as tags — a
// deteção e o strip são simétricos de propósito: tag que vaza pro cliente
// entrega o jogo, e tag detectada sem strip manda o anexo E o marcador.
//
// ⚠️ ENVIAR_PIX vs ENVIAR_PIX_CURSO valem dinheiro diferente (R$67 x R$19). O
// regex do PIX é ancorado com `]]` logo após o nome, então NÃO casa dentro de
// ENVIAR_PIX_CURSO — e o strip do CURSO vem primeiro. Se isso quebrar, o
// cliente que fechou R$19 recebe um copia-e-cola de R$67.
//
// Função pura e exportada porque é a parte mais barata de errar e a mais cara
// de descobrir em produção — o teste vive em __tests__/giovannaTags.test.ts.
export function parseTagsResposta(raw: string): {
  pedeHumano: boolean;
  pedePix: boolean;
  pedePixCurso: boolean;
  pedeLinkCupom: boolean;
  pedeImagemKit: boolean;
  parts: string[];
} {
  const pedeHumano    = /\[HUMANO\]/i.test(raw);
  const pedePixCurso  = /\[\[\s*ENVIAR_PIX_CURSO\s*\]\]/i.test(raw);
  const pedePix       = /\[\[\s*ENVIAR_PIX\s*\]\]/i.test(raw);
  // Reativação por link + cupom (substituiu o Pix de R$ 67 em 08/08/2026).
  const pedeLinkCupom = /\[\[\s*ENVIAR_LINK_CUPOM\s*\]\]/i.test(raw);
  const pedeImagemKit = /\[\[\s*ENVIAR_IMAGEM_KIT\s*\]\]/i.test(raw);

  const limpo = raw
    .replace(/\[HUMANO\]/ig, '')
    .replace(/\[\[\s*ENVIAR_PIX_CURSO\s*\]\]/ig, '')
    .replace(/\[\[\s*ENVIAR_PIX\s*\]\]/ig, '')
    .replace(/\[\[\s*ENVIAR_LINK_CUPOM\s*\]\]/ig, '')
    .replace(/\[\[\s*ENVIAR_IMAGEM_KIT\s*\]\]/ig, '')
    .trim();

  return {
    pedeHumano, pedePix, pedePixCurso, pedeLinkCupom, pedeImagemKit,
    parts: porBarras(limpo),
  };
}

// ─── histórico ───────────────────────────────────────────────────

// Lê a sessão priorizando user_id (chave ESTÁVEL — o phone do Z-API diverge do
// users.whatsapp em 100% dos casos reais, então casar por phone perde o contexto
// do follow-up que a Giovanna abriu). Cai pro phone quando não há user_id (visitante
// sem conta) ou quando ainda não há linha por user_id.
/** A legenda da imagem do curso, que vai pronta ao cliente. */
export function legendaDoCurso(): string {
  if (pacoteNoLugarDaMensal()) return MENSAGEM_PACOTE_CLIENTE;
  return adicionaisLigado()
    ? `Fecha Vendas: 6 módulos em texto, com respostas de objeção e mensagens prontas. Adicional de R$ ${PRECOS.avulso} por mês.`
    : 'Kit de Fechamento — 6 módulos + bônus, liberado junto com a assinatura.';
}

async function getSession(phone: string, userId?: string | null): Promise<{ messages: { role: 'user' | 'assistant'; content: string }[]; nome?: string }> {
  if (userId) {
    const { data } = await supabase
      .from('whatsapp_sessions')
      .select('messages, nome')
      .eq('user_id', userId)
      .eq('tipo', 'platform')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) return { messages: (data.messages as any[]) || [], nome: data.nome || undefined };
  }
  const { data } = await supabase.from('whatsapp_sessions').select('messages, nome').eq('phone', phone).maybeSingle();
  return { messages: (data?.messages as any[]) || [], nome: data?.nome || undefined };
}

async function saveSession(
  phone: string,
  userId: string | null,
  messages: { role: 'user' | 'assistant'; content: string }[],
  nome?: string | null,
): Promise<void> {
  const trimmed = messages.slice(-MAX_HISTORY * 2);
  const payload: any = { phone, user_id: userId, tipo: 'platform', messages: trimmed, updated_at: new Date().toISOString() };
  if (nome) payload.nome = nome;
  await supabase.from('whatsapp_sessions').upsert(payload, { onConflict: 'phone,tipo' });
}

// Registra na sessão 'platform' uma mensagem que NÓS (Giovanna) enviamos de forma
// proativa — ex.: o opener do follow-up da Carla. ESSENCIAL pra continuidade: sem
// isso, quando o cliente responde, a Giovanna assume a conversa SEM saber o que foi
// dito antes (foi a causa-raiz do "Pode mandar" bugado). Faz APPEND (não sobrescreve
// histórico) e ancora por user_id — a chave que a Giovanna lê (phone do Z-API diverge
// do users.whatsapp em 100% dos casos). content entra como role 'assistant' (= nós).
export async function registrarMsgProativa(args: {
  userId: string;
  phone: string;          // u.whatsapp (formato do banco) — vira a chave phone da linha
  content: string;
  nome?: string | null;
}): Promise<void> {
  const phoneKey = args.phone.replace(/\D/g, '');
  // Lê a sessão existente do user (por user_id, fallback phone) pra fazer append.
  const existente = await getSession(phoneKey, args.userId);
  const novas = [...existente.messages, { role: 'assistant' as const, content: args.content }];
  const trimmed = novas.slice(-MAX_HISTORY * 2);
  const payload: any = {
    phone: phoneKey,
    user_id: args.userId,
    tipo: 'platform',
    messages: trimmed,
    updated_at: new Date().toISOString(),
  };
  if (args.nome) payload.nome = args.nome;
  await supabase.from('whatsapp_sessions').upsert(payload, { onConflict: 'phone,tipo' });
}

// ─── escalada para o time (um caminho só) ────────────────────────
// Chamado + aviso "Suporte SolarDoc" ao Thiago. Serve ao [HUMANO] do texto e à
// ferramenta abrir_chamado. Guarda de repetição: 1 chamado ABERTO por telefone,
// senão um modelo tagarela abre vários e spamma o dono.
async function escalarParaSuporte(a: {
  cleanPhone: string;
  nome: string | null;
  user: { email: string; plano: string };
  texto: string;
  area: string;
  descricao: string;
  diagnostico: string;
  /** Linha extra no aviso ao dono (só a ferramenta usa; o [HUMANO] sai como sempre saiu). */
  diagnosticoNoAviso?: string;
}): Promise<{ aberto: boolean; jaTinha: boolean }> {
  const { data: aberto } = await supabase
    .from('tech_issues').select('id').eq('phone', a.cleanPhone).eq('status', 'aberto').limit(1).maybeSingle();
  if (aberto) return { aberto: false, jaTinha: true };
  try {
    const { error } = await supabase.from('tech_issues').insert({
      phone: a.cleanPhone, nome: a.nome || null, area: a.area,
      descricao: a.descricao.slice(0, 500),
      diagnostico_automatico: a.diagnostico.slice(0, 500),
      status: 'aberto',
    });
    if (error) logger.error('giovanna-escalar', `registrar chamado falhou ${a.cleanPhone}`, { erro: error.message });
    else logger.info('giovanna-escalar', `chamado aberto ${a.cleanPhone} (${a.user.email})`);
    // Avisa o Thiago NA HORA — senão o chamado fica numa tabela que ninguém olha e o
    // cliente PAGANTE fica no vácuo. Best-effort (não trava o atendimento se falhar).
    const diag = a.diagnosticoNoAviso ? `\nDiagnóstico: ${a.diagnosticoNoAviso.slice(0, 300)}` : '';
    await sendWhatsApp(NUMERO_DONO_SUPORTE,
      `🆘 *Suporte SolarDoc — cliente precisa de você*\n\nCliente: ${a.user.email} (${a.user.plano})\nWhatsApp: ${a.cleanPhone}\nDisse: "${(a.texto || '').slice(0, 200)}"${diag}\n\nA Giovanna acionou você. Fala com ele: wa.me/55${a.cleanPhone.replace(/^55/, '')}`,
      'solardoc').catch(() => {});
    return { aberto: !error, jaTinha: false };
  } catch (e) {
    logger.error('giovanna-escalar', `registrar chamado falhou ${a.cleanPhone}`, e);
    return { aberto: false, jaTinha: false };
  }
}

// ─── aviso ao dono: cadastro alterado pelo agente ────────────────
// UM aviso por turno, com os campos juntos. Até 12 por hora; acima disso fica só o
// registro (tech_issues). A chave por fila garante que o retry da fila não avise
// duas vezes.
async function avisarDonoCadastroAlterado(ctx: GiovannaCtx, email: string): Promise<void> {
  if (ctx.avisosPendentes.length === 0 || !ctx.filaId) return;
  try {
    const desde = new Date(Date.now() - 3_600_000).toISOString();
    const { count, error: eConta } = await supabase
      .from('system_state').select('key', { count: 'exact', head: true })
      .like('key', 'giovanna_aviso_dono:%').gte('updated_at', desde);
    if (eConta || (count ?? 0) >= AVISO_DONO_MAX_POR_HORA) {
      logger.warn('giovanna-aviso-dono', `teto de ${AVISO_DONO_MAX_POR_HORA} avisos por hora: cadastro alterado fica só no registro (${ctx.phone})`);
      return;
    }
    const agora = new Date().toISOString();
    const { error: eChave } = await supabase.from('system_state')
      .insert({ key: `giovanna_aviso_dono:${ctx.filaId}`, value: { em: agora, campos: ctx.avisosPendentes.length }, updated_at: agora });
    if (eChave) return; // 23505 = esta mensagem já avisou; outro erro = melhor calar do que repetir
    await sendWhatsApp(NUMERO_DONO_SUPORTE, montarAvisoDono({ email, telefone: ctx.phone, mudancas: ctx.avisosPendentes }), 'solardoc');
  } catch (err) {
    logger.error('giovanna-aviso-dono', 'aviso de cadastro alterado não saiu', err);
  }
}

// ─── resposta fixa quando a IA cai ───────────────────────────────
async function reservarFallback(chave: string, filaId: string | null): Promise<boolean> {
  const agora = new Date().toISOString();
  const valor = { em: agora, fila_id: filaId };
  const { error } = await supabase.from('system_state').insert({ key: chave, value: valor, updated_at: agora });
  if (!error) return true;
  if ((error as { code?: string }).code !== '23505') return false; // erro desconhecido: não envia
  // Já existe: só reabre se a reserva tem mais de 12 h. Zero linhas = já saiu.
  const limite = new Date(Date.now() - FALLBACK_REPETE_APOS_MS).toISOString();
  const { data } = await supabase.from('system_state')
    .update({ value: valor, updated_at: agora }).eq('key', chave).lt('updated_at', limite).select('key');
  return (data ?? []).length > 0;
}

/** NUNCA lança. Chamada só quando o `anthropic.messages.create` falhou. */
async function respostaFixaSeIaCaiu(a: {
  err: unknown;
  cleanPhone: string;
  originInstance: ZapiInstance;
  recebidaEm: string | null | undefined;
  filaId: string | null;
}): Promise<void> {
  try {
    const msg = a.err instanceof Error ? a.err.message : String(a.err);
    // A causa vem SÓ do erro da IA (nunca de erro de envio: um 401 da linha cairia em ia_chave).
    const causa = classificarFalha(msg);
    if (causa !== 'ia_sem_credito' && causa !== 'ia_chave') return;

    // Marca em error_logs, em texto simples, para ver_erros_recentes saber que a IA está fora.
    logger.error('giovanna-ia-fora', `IA sem resposta para a Giovanna (${causa})`, { causa, erro: msg.slice(0, 200) });

    // Mensagem com mais de 15 min não recebe resposta fixa (sem data = acabou de chegar).
    const idadeMin = a.recebidaEm ? (Date.now() - Date.parse(a.recebidaEm)) / 60_000 : 0;
    if (!(idadeMin <= FALLBACK_IDADE_MAX_MIN)) return;
    // A pausa humana já foi conferida (e liberou) antes de chegar ao modelo.
    if (linhaEmCooldown(a.originInstance)) return;
    if (fallbackNoTick >= FALLBACK_MAX_POR_TICK) return;
    const chave = chaveContato(a.cleanPhone);
    if (!chave) return;

    // Teto de 6 em 10 min (as reservas deste próprio recurso).
    const desde10 = new Date(Date.now() - 10 * 60_000).toISOString();
    const dez = await supabase.from('system_state').select('key', { count: 'exact', head: true })
      .like('key', 'giovanna_fallback:%').gte('updated_at', desde10);
    if (dez.error || (dez.count ?? 0) >= FALLBACK_TETO_10MIN) return;

    // Teto da emergência da linha (60/h e 450/24h): conta as saídas reais em wa_mensagens.
    const reg = lerRegulamento(process.env).reg;
    const saidas = async (ms: number) => supabase.from('wa_mensagens').select('telefone', { count: 'exact', head: true })
      .eq('from_me', true).gte('momment', new Date(Date.now() - ms).toISOString());
    const [h1, h24] = await Promise.all([saidas(3_600_000), saidas(24 * 3_600_000)]);
    // Sem conseguir ler o contador, não envia: a resposta fixa é cortesia, não obrigação.
    if (h1.error || h24.error) return;
    if ((h1.count ?? 0) + 1 > reg.emergenciaHora || (h24.count ?? 0) + 1 > reg.emergenciaDia) return;

    // 10 a 20 s entre destinos dentro do mesmo tick.
    if (fallbackUltimoEm > 0) {
      const alvo = FALLBACK_ESPACO_MIN_MS + Math.floor(Math.random() * (FALLBACK_ESPACO_MAX_MS - FALLBACK_ESPACO_MIN_MS));
      const falta = alvo - (Date.now() - fallbackUltimoEm);
      if (falta > 0) await esperar(falta);
    }

    // Reserva por último, logo antes de enviar: quem foi pulado acima não fica 12 h travado.
    if (!(await reservarFallback(`giovanna_fallback:${chave}`, a.filaId))) return;
    fallbackNoTick++;
    fallbackUltimoEm = Date.now();

    try {
      await sendHuman(a.cleanPhone, [TEXTO_FALLBACK], a.originInstance, { maxBolhas: 1 });
    } catch (err) {
      logger.error('giovanna-fallback', `resposta fixa não saiu para ${a.cleanPhone}`, err);
    }
  } catch (err) {
    logger.error('giovanna-fallback', 'resposta fixa falhou (segue o fluxo normal da fila)', err);
  }
}

/** Todas as contas cujo WhatsApp casa com o telefone. Em dúvida, lista vazia (a escrita recusa). */
async function contasDoTelefone(variantes: string[]): Promise<string[]> {
  try {
    const { data, error } = await supabase.from('users').select('id').in('whatsapp', variantes);
    if (error) return [];
    return [...new Set(((data ?? []) as Array<{ id: string }>).map(r => r.id))];
  } catch {
    return [];
  }
}

// ─── boas-vindas ─────────────────────────────────────────────────

export async function processMessageQueue(): Promise<{ processed: number; debug?: any }> {
  // Contadores da resposta fixa são POR TICK.
  fallbackNoTick = 0;
  fallbackUltimoEm = 0;
  // Aviso de quem ficou sem resposta vem PRIMEIRO, antes de qualquer saída
  // antecipada: se a fila esvaziar (ou o apagão parar de gerar falha nova), a
  // última leva ainda precisa ser avisada. Roda a cada tick e é uma leitura só.
  // Consequência PROPOSITAL de estar no topo: quem é abandonado neste tick só é
  // avisado no PRÓXIMO (≤5 min depois) — a mensagem já tem 45 min de vida aqui,
  // 5 min não mudam nada, e é isso que garante que a última leva não fique órfã.
  // Não mova pro fim da função: aí a saída antecipada do `messages.length === 0`
  // engole o aviso da última leva justamente quando o apagão para.
  await flushAvisoFila().catch(() => {});

  const { data: messages, error: qErr } = await supabase
    .from('message_queue')
    .select('*')
    .neq('processed', true)
    .order('created_at', { ascending: true })
    .limit(10);

  if (qErr || !messages || messages.length === 0) {
    return { processed: 0, debug: { error: qErr?.message, count: messages?.length ?? 0 } };
  }

  let processed = 0;
  const errors: string[] = [];
  for (const msg of messages) {
    // Marca como processado ANTES — apenas o primeiro a fazer isso processa a mensagem
    const { data: claimed } = await supabase
      .from('message_queue')
      .update({ processed: true })
      .eq('id', msg.id)
      .eq('processed', false)
      .select('id');

    if (!claimed || claimed.length === 0) continue; // outro processo já pegou

    try {
      const media = msg.media_url ? {
        url: msg.media_url as string,
        type: msg.media_type as string,
        mime: (msg.media_mime as string) || '',
      } : undefined;
      // Linha de ORIGEM: o Worker carimba instance_id na fila. IO → responde por 'io'
      // (mesmo número que o cliente contatou); qualquer outra/null → 'solardoc' (default
      // retrocompatível). É o que evita o lead do anúncio receber resposta de outro número.
      const originInstance: ZapiInstance = msg.instance_id === INSTANCE_ID_IO ? 'io' : 'solardoc';

      // MÍDIA → CONSULTOR DONO. Este é o caminho VIVO do inbound (o Worker da
      // Cloudflare enfileira aqui; as rotas de webhook quase não recebem), então
      // é aqui que a foto da conta de luz e o áudio do cliente saem pro humano.
      // Fora do try do handler de propósito: se a IA estiver sem crédito, o
      // consultor recebe a mídia mesmo assim. Idempotente pelo id da fila — a
      // mensagem que volta pra fila num erro não encaminha duas vezes.
      if (media && ['audio', 'image', 'video', 'document'].includes(media.type)) {
        await encaminharMidiaAoConsultor({
          phone: String(msg.phone),
          nome: msg.sender_name,
          media: { url: media.url, type: media.type as TipoMidia, mime: media.mime },
          messageId: String(msg.id),
          linha: originInstance,
        }).catch(err => logger.error('whatsapp-fila', 'encaminhar mídia falhou', err));
      }

      await handleIncomingWhatsApp(msg.phone, msg.text, msg.sender_name, undefined, media, originInstance,
        { id: String(msg.id), criadaEm: msg.created_at ?? null });
      processed++;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      errors.push(errMsg.slice(0, 100));

      // A mensagem foi marcada como processada ANTES do handler (claim anti-corrida
      // logo acima). Se o handler explode — IA sem crédito, Z-API fora, timeout —
      // o cliente fica no vácuo PARA SEMPRE: sem retry, sem log e sem alerta.
      // Aconteceu em 07/08/2026: o crédito da Anthropic zerou e três "sim" de
      // campanha (um deles fechando R$19) morreram calados. Ninguém soube.
      //
      // Devolve pra fila enquanto a mensagem for RECENTE: o próximo tick tenta de
      // novo e, quando a causa passa, a resposta sai sozinha. Passada a janela,
      // desiste e AVISA — responder horas depois é pior que o silêncio, mas o
      // silêncio sem ninguém saber é o pior dos dois.
      const idadeMin = (Date.now() - new Date(msg.created_at).getTime()) / 60000;
      const voltaPraFila = idadeMin <= JANELA_RETRY_FILA_MIN;
      if (voltaPraFila) {
        await supabase.from('message_queue').update({ processed: false }).eq('id', msg.id);
      } else {
        // Só ANOTA quem ficou sem resposta. O aviso sai uma vez por tick, juntando
        // todo mundo da mesma causa (ver filaAlerta) — quando o crédito zera, as 10
        // mensagens do lote desistem no mesmo minuto e o aviso por cliente virava
        // uma parede de mensagens idênticas no WhatsApp do Thiago (08/08/2026).
        await registrarAbandono({
          id: String(msg.id),
          phone: msg.phone,
          nome: msg.sender_name,
          texto: msg.text,
          erro: errMsg,
        }).catch(() => {});
      }
      logger.error(
        'whatsapp-fila',
        `resposta a ${msg.phone} falhou (${Math.round(idadeMin)}min de vida — ${voltaPraFila ? 'volta pra fila' : 'DESISTINDO, Thiago avisado'})`,
        err,
      );
    }
  }
  return { processed, debug: errors.length ? errors : undefined } as any;
}

export async function sendWelcomeWhatsApp(phone: string, _email: string, nome?: string | null): Promise<void> {
  const cleanPhone = phone.replace(/\D/g, '');
  const firstName = (nome || '').trim().split(/\s+/)[0];
  const greeting = firstName ? `Oi ${firstName}!` : 'Oi!';

  const parts = [
    `${greeting} 🌞 Sou a Giovanna, assistente da SolarDoc Pro.`,
    `Tua conta tá pronta. Te mando o link de acesso pra você salvar:\n\n🔗 solardoc.app/auth`,
    `Quer instalar como app no celular? Em 1 toque vira ícone na tela:\n\n📱 *iPhone*: Safari → *Compartilhar* → *"Adicionar à Tela de Início"*\n\n📱 *Android*: Chrome → *3 pontinhos* → *"Instalar app"*\n\n💻 *PC*: *Ctrl+D* pra favoritar OU ícone *"+"* na barra pra instalar como app\n\nTô aqui se travar em algo. Bom uso! 🚀`,
  ];

  await sendHuman(cleanPhone, parts);

  const fullText = parts.join(' || ');
  await saveSession(cleanPhone, nome || null, [{ role: 'assistant', content: fullText }]);
}

// Boas-vindas para quem COMPROU (PRO/VIP). Agradece a compra, confirma o plano
// e dá TODAS as instruções pra começar. Suporte 10/10 — Giovanna se coloca como
// canal direto. Disparado no authController quando stripePlan existe (conta nova
// OU conta existente que acabou de pagar).
export async function sendPurchaseWhatsApp(phone: string, plano: string, nome?: string | null): Promise<void> {
  const cleanPhone = phone.replace(/\D/g, '');
  const firstName = (nome || '').trim().split(/\s+/)[0];
  const greeting = firstName ? `Oi ${firstName}!` : 'Oi!';
  // Preço único: a mensagem confirma a ASSINATURA, sem nome de degrau.
  const planoLabel = plano === 'ilimitado' ? 'documentos ilimitados' : '90 documentos/mês';

  const parts = [
    `${greeting} 🌞 Sou a Giovanna, assistente da SolarDoc Pro. Sua compra foi confirmada — muito obrigada e seja bem-vindo(a)! 🎉`,
    `Sua assinatura já tá ativa (*${planoLabel}*). Aqui é seu acesso, salva esse link:\n\n🔗 solardoc.app/auth\n\nÉ só entrar com o e-mail e a senha que você cadastrou.`,
    `Pra deixar tudo redondo, faça isso já no primeiro acesso:\n\n1️⃣ Cadastre o *CNPJ da sua empresa* em *Empresa*\n2️⃣ Suba sua *logo, cor e fotos* — todo documento e proposta já sai com a sua marca\n3️⃣ Pronto pra gerar contratos, procurações e propostas solares ✅`,
    `Quer instalar como app no celular? Em 1 toque vira ícone na tela:\n\n📱 *iPhone*: Safari → *Compartilhar* → *"Adicionar à Tela de Início"*\n📱 *Android*: Chrome → *3 pontinhos* → *"Instalar app"*\n💻 *PC*: ícone *"+"* na barra do navegador`,
    `Qualquer dúvida — de verdade, qualquer uma — me chama *aqui mesmo neste número*. Eu te respondo. Bom uso e boas vendas! 🚀`,
  ];

  await sendHuman(cleanPhone, parts);

  const fullText = parts.join(' || ');
  await saveSession(cleanPhone, nome || null, [{ role: 'assistant', content: fullText }]);
}

// ATIVAÇÃO: conta criada AUTOMATICAMENTE no pagamento (webhook), ainda SEM senha.
// Diferente de sendWelcomeWhatsApp/sendPurchaseWhatsApp — aqui o cliente PRECISA
// definir a senha antes de entrar, então o link é o de definição de senha (reset
// token), não o /auth de login. Best-effort: o chamador (webhook) envolve em
// try/catch e NUNCA deixa isto travar a criação da conta / o pagamento.
export async function sendActivationWhatsApp(phone: string, resetUrl: string, plano: string, nome?: string | null): Promise<void> {
  const cleanPhone = phone.replace(/\D/g, '');
  const firstName = (nome || '').trim().split(/\s+/)[0];
  const greeting = firstName ? `Oi ${firstName}!` : 'Oi!';
  // Preço único: a mensagem confirma a ASSINATURA, sem nome de degrau.
  const planoLabel = plano === 'ilimitado' ? 'documentos ilimitados' : '90 documentos/mês';

  const parts = [
    `${greeting} 🌞 Sou a Giovanna, da SolarDoc Pro. Sua compra foi confirmada e sua assinatura já tá ativa (*${planoLabel}*) — muito obrigada e seja bem-vindo(a)! 🎉`,
    `Sua conta já tá criada. Falta *1 passo* pra entrar: definir sua senha. Leva 10 segundos:\n\n🔑 ${resetUrl}`,
    `Assim que entrar, faça isso pra deixar tudo com a sua cara:\n\n1️⃣ Cadastre o *CNPJ da sua empresa*\n2️⃣ Suba sua *logo e cor* — todo documento e proposta já sai com a sua marca ✅`,
    `Qualquer dúvida — de verdade, qualquer uma — me chama *aqui mesmo neste número*. Eu te respondo. Bom uso e boas vendas! 🚀`,
  ];

  await sendHuman(cleanPhone, parts);

  const fullText = parts.join(' || ');
  await saveSession(cleanPhone, nome || null, [{ role: 'assistant', content: fullText }]);
}

/**
 * A entrada de R$ 19 (o cupom de primeiro mês de R$ 19 e o código ACESSO19) saiu de venda em 20/10/2026. Tira SÓ esse cupom da boca da Giovanna;
 * outro cupom vivo no banco segue como hoje. Pura.
 */
export function semCupomDe19(c: OfertaCupom | null): OfertaCupom | null {
  if (!c) return null;
  if (c.primeiroMes === 19 || String(c.codigo ?? '').trim().toUpperCase() === 'ACESSO19') return null;
  return c;
}

// Frases que indicam vontade explicita de parar de receber automacao.
// CUIDADO: nao usar palavras curtas ambiguas como "para" (preposicao) ou
// "nao quero" sozinho — geram falso positivo em conversas normais.
// Aqui exigimos frases completas com contexto inequivoco de opt-out.
const OPT_OUT_PATTERNS = /\b(parar de mandar|para de mandar|para de me mandar|para de me chamar|chega de mensagem|chega dessas mensagens|nao manda mais|não manda mais|nao me manda mais|não me manda mais|nao quero mais (essas |receber|mensagem)|não quero mais (essas |receber|mensagem)|me descadastra|descadastrar|sai dessa lista|sair da lista|cancela (meu )?cadastro|cancelar (meu )?cadastro|stop)\b/i;

// Linguagem que PRECEDE uma denúncia (Procon, "spam", ameaça de reportar/processar).
// É o sinal que estamos correndo pra bater ANTES da denúncia — dispara a remoção
// imediata (deleta FREE / silencia pagante) + entra na lista de bloqueio.
const DENUNCIA_PATTERNS = /\b(vou denunciar|vou te denunciar|vou reportar|isso (é|e) spam|isso aqui (é|e) spam|que spam|procon|vou (te )?processar|vou no procon|abusiv|me tira(r)? (daqui|disso|dessa porra)|n[aã]o autorizei|nunca autorizei|para de me perturbar|para de perturbar|me deixa em paz|para com isso porra|encheu o saco)\b/i;

export interface IncomingMedia {
  url: string;
  type: string; // 'audio' | 'image' | 'video' | 'document'
  mime: string;
}

// Grava o contato na lista de bloqueio (whatsapp_suppression) pra NUNCA mais ser
// contatado — sobrevive à deleção do user e é consultada pela cadência e pelo
// disparo em massa. phone guardado como só-dígitos.
async function bloquearContato(phone: string, motivo: string, userDeletado: boolean): Promise<void> {
  const phoneDigits = (phone || '').replace(/\D/g, '');
  if (!phoneDigits) return;
  await supabase.from('whatsapp_suppression').upsert(
    { phone: phoneDigits, motivo, origem: 'giovanna_followup', user_deletado: userDeletado },
    { onConflict: 'phone' },
  );
}

/**
 * O PARE e a denúncia de quem está na retomada da Carla (03/11/2026). Grava o que a Giovanna gravava (excluirOuSilenciarContato) MENOS a
 * despedida e a exclusão da conta: as duas colunas da conta (`whatsapp_opt_out` e `email_opt_out`) e, só na DENÚNCIA, o número na
 * `whatsapp_suppression` com o motivo 'denuncia'. Assim a próxima fala da Carla é barrada pelo envio (vivoEnvio lê a supressão, não a coluna)
 * mesmo com a IA parada, e os robôs que buscam por telefone enxergam. No pedido de parar sem denúncia a supressão fica para a rodada da Carla
 * (`nao_incomodar` grava depois da despedida; gravar antes barraria a despedida). Cada gravação falha sozinha, com log, e nunca lança.
 */
export async function silenciarNaRetomada(userId: string, phone: string, motivo: 'opt_out' | 'denuncia'): Promise<void> {
  try {
    const { error } = await supabase.from('users').update({ whatsapp_opt_out: true, email_opt_out: true }).eq('id', userId);
    if (error) logger.error('whatsapp', 'opt-out na retomada da Carla não gravou', error);
  } catch (err) { logger.error('whatsapp', 'opt-out na retomada da Carla não gravou', err); }
  if (motivo !== 'denuncia') return;
  const digitos = (phone || '').replace(/\D/g, '');
  if (!digitos) return;
  try {
    const { error } = await supabase.from('whatsapp_suppression').upsert(
      { phone: digitos, motivo: 'denuncia', origem: 'giovanna_followup', user_deletado: false },
      { onConflict: 'phone' },
    );
    if (error) logger.error('whatsapp', 'supressão da denúncia na retomada da Carla não gravou', error);
  } catch (err) { logger.error('whatsapp', 'supressão da denúncia na retomada da Carla não gravou', err); }
}

/**
 * Qual mensagem o leitor de comprovante acabou de tratar? Volta do FIM da conversa e para na 1ª mensagem NOSSA (robô ou equipe): só vale o
 * que o lead mandou depois da nossa última fala. Exige EXATAMENTE 1 imagem ou documento do lead nesse trecho; com 0 (a imagem ainda não
 * chegou à wa_mensagens) ou 2 ou mais (não dá para saber qual foi tratada) devolve null e não marca nada: a Carla responde, como antes.
 * `msgs` vem em ordem de chegada.
 */
export function idDoComprovanteTratado(msgs: ReadonlyArray<{ id: number; autor: string; tipo: string }>): number | null {
  let alvo: number | null = null;
  let achados = 0;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]!;
    if (m.autor !== 'lead') break;
    if (['image', 'imagem', 'document'].includes(m.tipo)) { achados++; alvo = m.id; }
  }
  return achados === 1 ? alvo : null;
}

/**
 * O leitor de comprovante tratou a imagem (ou o PDF) de quem está na retomada da Carla: marca essa mensagem como atendida na posse
 * (`ate_wa_id` = id dela em wa_mensagens), para a rodada viva da Carla não responder de novo à mesma imagem. A imagem é a única do lead
 * depois da nossa última fala (idDoComprovanteTratado), e a gravação é condicional no banco: só se a posse ainda é da retomada, está viva e o
 * `ate_wa_id` atual é menor que o alvo (avancarAteWaIdDaRetomada). Conversa ilegível, imagem que ainda não chegou, mais de uma imagem, posse
 * que mudou ou erro: não marca nada (a Carla responde, como antes). Nunca lança.
 */
export async function marcarComprovanteDaRetomadaAtendido(phone: string): Promise<boolean> {
  try {
    const chave = chaveDaPosse(phone);
    if (!chave) return false;
    const { lerConversa } = await import('../../agentes5040/contexto');
    const conv = await lerConversa(chave);
    if (!conv.completa) return false;
    const alvo = idDoComprovanteTratado(conv.msgs);
    if (alvo === null) return false;
    return await avancarAteWaIdDaRetomada(chave, alvo);
  } catch (err) {
    logger.error('whatsapp', 'marcar o comprovante da retomada como atendido falhou (a Carla pode responder)', err);
    return false;
  }
}

// Cliente pediu CLARAMENTE pra não ser mais atendido (opt-out forte ou denúncia).
// Regra: FREE → DELETA o registro (FKs são CASCADE/SET NULL, o DELETE é limpo).
// PRO/VIP → NUNCA deleta (está pagando!) — só silencia. Em AMBOS os casos grava
// na lista de bloqueio pra nunca re-contatar (anti-denúncia de verdade).
async function excluirOuSilenciarContato(
  user: { id: string; email: string; plano: string },
  phone: string,
  motivo: 'opt_out' | 'denuncia',
): Promise<{ deletado: boolean }> {
  const ehPagante = user.plano === 'pro' || user.plano === 'ilimitado';

  // Silencia SEMPRE primeiro (idempotente; garante parada mesmo se o delete falhar).
  await supabase.from('users')
    .update({ whatsapp_opt_out: true, email_opt_out: true })
    .eq('id', user.id);

  // Conta de integrador com documentos anexados (ou sem como conferir) fica como a do pagante: apagar deixaria os arquivos órfãos.
  if (ehPagante || await import('../../gerador/docsParceiro').then((m) => m.contaPresaPorDocumentos(user.id)).catch(() => true)) {
    await bloquearContato(phone, motivo, false);
    return { deletado: false };
  }

  // FREE → deleta o registro. Bloqueia ANTES do delete (a suppression sobrevive).
  await bloquearContato(phone, motivo, true);
  try {
    await supabase.from('users').delete().eq('id', user.id);
    return { deletado: true };
  } catch (err) {
    // Se o delete falhar por algum motivo, o opt-out + bloqueio já garantem a parada.
    logger.error('giovanna-optout', `delete falhou pra user ${user.id}, ficou só silenciado`, err);
    return { deletado: false };
  }
}

// ─── resposta a mensagem recebida ────────────────────────────────
export async function handleIncomingWhatsApp(
  phone: string,
  text: string,
  senderName?: string | null,
  tracking?: { ctwa_clid?: string | null },
  media?: IncomingMedia,
  // Linha de origem (de qual número o cliente escreveu). Default 'solardoc' pra
  // retrocompat; 'io' quando a mensagem veio da linha IO. Todas as RESPOSTAS de inbound
  // saem por ela → cliente é respondido pelo MESMO número que contatou.
  originInstance: ZapiInstance = 'solardoc',
  // Linha da message_queue que originou a mensagem (só a fila preenche). Sem `id` a
  // Giovanna não grava nada pelas ferramentas; sem `criadaEm` a mensagem conta como recém-chegada.
  fila?: { id?: string | null; criadaEm?: string | null },
): Promise<void> {
  const cleanPhone = phone.replace('@c.us', '').replace(/\D/g, '');

  // Pre-processa midia: transcreve audio, prepara imagem pra Anthropic
  let imageSource: { type: 'base64'; media_type: any; data: string } | null = null;
  // Comprovante de pagamento: print/foto OU o PDF que o banco gera. `imageSource`
  // segue sendo só imagem (é o que o LLM de atendimento recebe); `comprovanteSource`
  // é o que vai pro leitor de comprovante e aceita os dois.
  let comprovanteSource: { type: 'base64'; media_type: any; data: string } | null = null;
  if (media) {
    const { transcribeAudio, downloadImageAsAnthropicSource, downloadPdfAsAnthropicSource } =
      await import('../../../utils/mediaProcessor');
    if (media.type === 'audio') {
      const transcription = await transcribeAudio(media.url, media.mime);
      if (transcription) {
        text = transcription;
      } else {
        text = text || '[audio recebido — nao consegui transcrever, pode digitar?]';
      }
    } else if (media.type === 'image') {
      imageSource = await downloadImageAsAnthropicSource(media.url, media.mime);
      comprovanteSource = imageSource;
      if (!text || text === '[imagem]') text = 'O cliente enviou esta imagem.';
    } else if (media.type === 'document' && String(media.mime).includes('pdf')) {
      // PDF é o formato nativo de comprovante de banco. Ele NÃO vai pro LLM de
      // atendimento (que é texto+imagem) — vai só pro leitor de comprovante. Se
      // não for comprovante, o fluxo cai no texto de "não analiso" logo abaixo.
      comprovanteSource = await downloadPdfAsAnthropicSource(media.url);
      if (!comprovanteSource) {
        text = text + ' [cliente enviou um PDF que nao consegui abrir — peca pra ele mandar um print da tela]';
      } else if (!text || !text.trim()) {
        // Z-API manda documento sem caption: sem isto o texto ficaria vazio e o
        // atendimento responderia no vácuo caso o PDF não seja um comprovante.
        text = 'O cliente enviou um arquivo PDF.';
      }
    } else if (media.type === 'video' || media.type === 'document') {
      text = text + ` [cliente enviou ${media.type} — diga que voce nao analisa esse formato e peca pra ele descrever o problema por texto ou audio]`;
    }
  }

  // Normaliza número BR: Z-API às vezes omite o 9 do celular (553498364589 → 5534998364589)
  const c55 = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;
  const addNine = (p: string) => p.length === 12 && p.startsWith('55') ? p.slice(0, 4) + '9' + p.slice(4) : p;
  const phoneVariants = [
    cleanPhone,
    cleanPhone.replace(/^55/, ''),
    c55,
    addNine(c55),
    addNine(c55).replace(/^55/, ''),
  ];

  let user: { id: string; email: string; plano: string; billing_status?: string | null } | null = null;
  for (const variant of phoneVariants) {
    const { data } = await supabase.from('users').select('id, email, plano, billing_status').eq('whatsapp', variant).single();
    if (data) { user = data; break; }
  }

  // Número não cadastrado na plataforma → roteia pra SDR B2B (Carla/SolarDoc)
  // ou SDR B2C (Luma/Irmãos na Obra) com base em sinais
  if (!user) {
    // Comprovante de Pix de um lead que ABANDONOU o checkout (ainda sem conta):
    // cruza o telefone com abandoned_checkouts, valida o comprovante e cria/ativa
    // a conta na hora. Se não for comprovante/lead conhecido, segue o roteamento SDR.
    if (comprovanteSource) {
      try {
        const { tryProcessAbandonedPixComprovante } = await import('./pixComprovanteService');
        // `text` = legenda da foto: pode trazer o e-mail da conta.
        if (await tryProcessAbandonedPixComprovante(cleanPhone, comprovanteSource, originInstance, text)) return;
      } catch (err) {
        logger.error('whatsapp', 'pix-abandono-comprovante falhou (segue fluxo)', err);
      }
    }

    // A resposta com o E-MAIL de quem já mandou o comprovante e está esperando a
    // liberação. Vem ANTES da recuperação, da Carla e do resto: sem isto o e-mail
    // caía no roteamento de número desconhecido (a Giovanna de recuperação só atende
    // quem tem sessão dela) e quem pagou ficava sem plano. Se havia comprovante
    // pendente, a própria função libera e avisa o cliente; quando não libera, avisa
    // o Thiago e a mensagem segue o fluxo normal.
    if (!comprovanteSource && text && text.trim()) {
      try {
        const { acharEmail, temComprovantePendente } = await import('./pixSolicitado');
        let emailPix = acharEmail(text);
        // 720h = o prazo inteiro do registro: o e-mail libera mesmo depois das 48h
        // em que a Duda cede.
        const pendentePix = await temComprovantePendente(cleanPhone, 720);
        // Com comprovante pendente e SEM e-mail neste texto ("Esse", "e aí?"): vale o último e-mail
        // que o próprio lead mandou nas últimas 48 h (17/11/2026).
        if (pendentePix && !emailPix) {
          const { emailDoLeadNoHistorico } = await import('./pixComprovanteService');
          emailPix = await emailDoLeadNoHistorico(cleanPhone, Date.now(), true);   // soSeUnico: dois e-mails diferentes na conversa não liberam sozinhos
        }
        if (emailPix && pendentePix) {
          const { aplicarComprovantePendente } = await import('./pixComprovanteService');
          // Só encerra se TRATOU: liberou o mês, creditou um pagamento PARCIAL (a função já
          // respondeu com o que falta e o Pix do restante) ou o comprovante já estava
          // processado. Reprovado, cartão ativo e falha ao criar a conta: segue o fluxo
          // normal, pra quem pagou não ficar sem resposta e a Giovanna guardar o e-mail.
          const r = await aplicarComprovantePendente(cleanPhone, emailPix, senderName ?? null, originInstance);
          if (r.tratado) return;
        }
      } catch (err) {
        logger.error('whatsapp', 'pix-comprovante pendente + e-mail falhou (segue fluxo)', err);
      }
    }

    // Resposta (texto) de um lead em conversa de recuperação com a Giovanna → responde
    // conversacionalmente. Sem sessão de recuperação, o handler retorna false e cai no
    // roteamento SDR normal (não "rouba" leads que não são de recuperação).
    if (text && text.trim()) {
      try {
        const { handleRecoveryReply } = await import('./pixRecoveryAgentService');
        if (await handleRecoveryReply(cleanPhone, text, senderName ?? null, originInstance)) return;
      } catch (err) {
        logger.error('whatsapp', 'giovanna-recovery reply falhou (segue fluxo)', err);
      }
    }

    // AGENTES DA LINHA 5040 (Fase B): conversa que uma agente nova segura não segue para a Carla antiga.
    // Fica DEPOIS do comprovante, do e-mail do Pix e da recuperação (esses respondem a liberação e a
    // cobrança). Sem *_vivo ligado, ou com o lead fora do escopo de teste, devolve false e nada muda.
    if (originInstance === 'io' && await assumirNaEntrada(cleanPhone, { texto: text })) return;

    const lowerText = text.trim().toLowerCase();

    // B2C signals (Irmãos na Obra) — frases dos anúncios Meta de energia solar
    const B2C_TRIGGERS = [
      'olá! tenho interesse e queria mais informações, por favor.',
      'tenho interesse em energia solar',
    ];
    const isB2cTriggered = B2C_TRIGGERS.some(t => lowerText.includes(t));
    const isB2bTriggered = ehGatilhoSolarDoc(text);

    const isFromAd = !!tracking?.ctwa_clid;

    // Sessões existentes
    // .in(variantes) e não .eq(cleanPhone): a sessão pode ter sido gravada com o
    // 9º dígito e a mensagem seguinte chegar sem ele (ou o contrário). Com o eq,
    // a 2ª mensagem do lead não achava sessão, não casava o gatilho e caía no
    // "ignora em silêncio" do fim do roteamento — a conversa morria no 2º toque.
    const { data: b2cSession } = await supabase
      .from('whatsapp_sessions').select('id')
      .in('phone', variantesBR(cleanPhone)).eq('tipo', 'sdr').limit(1).maybeSingle();
    const { data: b2bSession } = await supabase
      .from('whatsapp_sessions').select('id')
      .in('phone', variantesBR(cleanPhone)).eq('tipo', 'sdr_b2b').limit(1).maybeSingle();

    // Roteamento: prioriza sessão existente, depois trigger, depois ad (B2B por default).
    // originInstance vai pra Carla → ela responde pela MESMA linha que o lead contatou
    // (o lead do anúncio na linha IO recebe resposta do número da IO, não da solardoc).
    // (Fase B) Conversa que a Carla nova segura já saiu lá em cima, pelo cedeAAgente (depende da POSSE existir,
    // não do escopo): lead no escopo e sem posse segue aqui, e a antiga abre como hoje.
    if (b2bSession || isB2bTriggered) {
      const { handleSolarDocB2bLead } = await import('../sdr/sdrB2bAgentService');
      await handleSolarDocB2bLead(cleanPhone, text, senderName, tracking, imageSource, originInstance);
      return;
    }
    if (b2cSession || isB2cTriggered) {
      // Lead de energia solar não recebe robô nesta linha: fica com o humano.
      // A Luma, que respondia aqui, foi removida em 05/10/2026 (já não fazia nada
      // pra linha IO desde maio). O if FICA: sem ele, a mensagem B2C que veio de
      // anúncio (ctwa_clid) cairia no isFromAd abaixo e iria pra Carla.
      return;
    }
    if (isFromAd) {
      // Anúncio Meta (ctwa_clid) sem trigger explícito → assume B2B SolarDoc
      // (porque é o produto que está rodando ads no momento)
      const { handleSolarDocB2bLead } = await import('../sdr/sdrB2bAgentService');
      await handleSolarDocB2bLead(cleanPhone, text, senderName, tracking, imageSource, originInstance);
      return;
    }
    // Mensagem aleatória de número desconhecido → ignora
    return;
  }

  // Cliente respondeu — marca pra parar com automacao futura.
  // (whatsapp_replied_at IS NOT NULL bloqueia runWhatsappFollowup e runInactiveEngagement)
  await supabase.from('users').update({
    whatsapp_replied_at: new Date().toISOString(),
  }).eq('id', user.id);

  // A RETOMADA DA CARLA (03/11/2026): conversa aberta pelo robô carla_retomada_usuarios é da Carla (posse viva, origem retomada_usuarios, ainda
  // valendo). A Giovanna não responde por cima: pausa, despedida e resposta são da rodada viva da Carla. Assinante volta para a Giovanna (o corte só vale para
  // o plano free).
  if (originInstance === 'io' && ((user.plano === 'free' && await cedeARetomadaDaCarla(cleanPhone)) || await cedeAoPedidoDeDepoimento(cleanPhone))) {
    // O PARE e a denúncia não podem depender da rodada da Carla: com a IA parada, nada ficaria gravado. Valem as frases que a Giovanna já
    // pegava logo abaixo (OPT_OUT_PATTERNS, DENUNCIA_PATTERNS) e o pedido explícito das agentes.
    const ehDenunciaDaRetomada = DENUNCIA_PATTERNS.test(text);
    if (ehDenunciaDaRetomada || OPT_OUT_PATTERNS.test(text) || pedeParaPararDeReceber([text])) {
      await silenciarNaRetomada(user.id, cleanPhone, ehDenunciaDaRetomada ? 'denuncia' : 'opt_out');
    }
    // Comprovante: ninguém mais trata o comprovante de quem está na retomada (a ação comprovante_pix da Carla vira só uma bolha, sem ficha). Quem paga
    // pela chave ou por um copia e cola velho ficaria sem acesso e sem aviso. Então o leitor roda aqui, antes do return: libera pela conta que já existe,
    // e só fala quando o comprovante é de verdade (se não for, devolve false e a Carla segue sozinha). Tratou (true, inclusive quando o leitor fica
    // calado de propósito): a imagem é marcada como atendida na posse e a rodada viva da Carla não responde de novo a ela.
    if (comprovanteSource) {
      try {
        const { tryProcessPixComprovante } = await import('./pixComprovanteService');
        if (await tryProcessPixComprovante(user, comprovanteSource, cleanPhone, originInstance, text)) {
          await marcarComprovanteDaRetomadaAtendido(cleanPhone);
        }
      } catch (err) {
        logger.error('whatsapp', 'pix-comprovante da retomada falhou (a Carla segue)', err);
      }
    }
    return;
  }

  // Cliente deixou CLARO que não quer mais ser atendido. Dois níveis:
  // - DENÚNCIA (procon/spam/processar/"me deixa em paz"): remoção imediata.
  // - OPT-OUT ("não quero mais", "para de mandar"): também remove.
  // Regra (excluirOuSilenciarContato): FREE → DELETA o registro; PRO/VIP → só
  // silencia (não apaga quem paga). Em ambos, entra na lista de bloqueio pra
  // NUNCA re-contatar (mesmo se o número for raspado de novo). Anti-denúncia.
  const ehDenuncia = DENUNCIA_PATTERNS.test(text);
  if (ehDenuncia || OPT_OUT_PATTERNS.test(text)) {
    // Despede com classe ANTES de deletar (depois o registro pode sumir). Pela linha de origem.
    await sendHuman(cleanPhone, [
      'Entendido, vou parar por aqui e não te incomodo mais.',
      'Se um dia precisar, é só me chamar. Abraço!',
    ], originInstance).catch(() => {});
    await excluirOuSilenciarContato(user, cleanPhone, ehDenuncia ? 'denuncia' : 'opt_out');
    return;
  }

  // Cliente SolarDoc mandou IMAGEM ou PDF → pode ser COMPROVANTE de Pix (pagamento manual
  // após o cartão falhar). A IA lê, valida (recebedor=Aioros + valor + data + dedup)
  // e libera +1 mês SOZINHA se passar em tudo; na menor dúvida NÃO libera e avisa o
  // Thiago pra conferir. Fail-safe: nunca libera sem as travas. Se não for
  // comprovante (retorna false), segue o fluxo normal de atendimento.
  if (comprovanteSource) {
    try {
      const { tryProcessPixComprovante } = await import('./pixComprovanteService');
      if (await tryProcessPixComprovante(user, comprovanteSource, cleanPhone, originInstance, text)) return;
    } catch (err) {
      logger.error('whatsapp', 'pix-comprovante falhou (segue fluxo normal)', err);
    }
  }

  // PAUSA HUMANA: se uma pessoa entrou na conversa, a Giovanna cala. Vem depois do
  // opt-out e do comprovante (que sempre valem) e antes de qualquer coisa que gaste
  // o modelo. Barrado = return limpo: lançar deixaria a mensagem rodando na fila.
  try {
    const pausa = await podeFalarComLead(cleanPhone);
    if (!pausa.pode) {
      await registrarBloqueio(cleanPhone, 'giovanna_reativa');
      return;
    }
  } catch (err) {
    logger.error('giovanna-pausa', 'checagem da pausa humana falhou (segue)', err);
  }

  const { data: company } = await supabase
    .from('company')
    .select('nome')
    .eq('user_id', user.id)
    .single();

  const session = await getSession(cleanPhone, user.id);
  // Salva nome do remetente se ainda não tiver
  const nome = session.nome || senderName || null;

  const userCtx = {
    email: user.email,
    plano: user.plano,
    nome_empresa: company?.nome,
    tem_cnpj: !!company,
    nome: nome || undefined,
    billing_status: user.billing_status ?? undefined,
  };

  // Promo Gerador (27/05/2026): se o user recebeu a promo nas últimas 48h
  // e mandou um e-mail nessa mensagem, ativa 10 créditos automaticamente
  // e injeta contexto pra Giovanna confirmar a ativação naturalmente.
  const promoResult = await detectAndActivatePromoCredits(user.id, text);
  const promoCtx = promoResult.ativado
    ? { ativadoAgora: true as const, email: promoResult.email }
    : promoResult.ja_ativado_antes
    ? { jaAtivado: true as const, email: promoResult.email }
    : undefined;

  // ANTI-LOOP DE 2 IAs (teto de turnos). Caso real: a gente faz outbound pra
  // empresas de solar (B2B) e MUITAS têm autoresponder/chatbot. O bot delas
  // responde a Giovanna, a Giovanna responde de volta, e vira loop infinito de
  // despedidas ("abraço! até logo 👋" × N) — queima mensagem e arrisca ban.
  // Prompt não segura (Haiku ignora o anti-loop soft). Teto DURO: passou de
  // MAX_TURNOS_AUTO respostas nossas, PARA de responder e deixa pro humano.
  // [25/08] O teto de 12 turnos acima é a rede — ele só corta DEPOIS de 12
  // respostas nossas, ou seja, depois do estrago. Ordem do Thiago: "percebeu que
  // é robô, corta". Estes dois cortes são no primeiro sinal, antes de gastar o
  // Sonnet e antes de gastar a linha.
  if (await temRoboAtendendo(cleanPhone)) {
    logger.info('robo-outro-lado', `${cleanPhone} em silêncio (robô detectado nas últimas 12h) — não responde`);
    return;
  }
  const veredito = pareceRoboDeles(text);
  if (veredito.nivel === 'certeza') {
    await marcarRoboDoOutroLado(cleanPhone, veredito.sinal);
    // Mesmo gesto do teto de turnos: sai da cadência pra não reabrir o ciclo, e
    // fica visível pra um humano decidir se vale ligar pra empresa.
    await supabase.from('users').update({ whatsapp_replied_at: new Date().toISOString() }).eq('id', user.id);
    return;
  }
  if (veredito.nivel === 'suspeita') {
    // Suspeita NÃO cala o número: só não responde ESTA. Se do outro lado tiver
    // gente, a próxima mensagem dela é atendida normalmente — o preço de errar
    // aqui não pode ser cliente pagante sem suporte por 12h.
    logger.info('robo-outro-lado', `${cleanPhone} — ${veredito.sinal}; pula esta resposta, sem silenciar`);
    return;
  }

  // Comprovante que o sistema não aceitou (últimas 24h): a Giovanna recebe o contexto.
  // Se o handoff é FRESCO (até 10 min), ela responde mesmo com o teto de turnos
  // estourado: é a resposta que o cliente está esperando. Os outros gates seguem.
  let comprovanteHandoff: HandoffComprovante | null = null;
  try {
    comprovanteHandoff = await lerHandoffComprovante(cleanPhone);
  } catch (err) {
    logger.error('whatsapp', 'ler handoff do comprovante falhou (segue sem)', err);
  }
  const handoffFresco = !!comprovanteHandoff
    && Date.now() - Date.parse(comprovanteHandoff.em) <= HANDOFF_FRESCO_MIN * 60_000;

  const MAX_TURNOS_AUTO = 12;
  const turnosNossos = session.messages.filter((m) => m.role === 'assistant').length;
  if (turnosNossos >= MAX_TURNOS_AUTO && !handoffFresco) {
    logger.info('giovanna-antiloop', `sessão ${cleanPhone} atingiu ${turnosNossos} turnos — para de auto-responder (provável loop bot-bot / handoff humano)`);
    // Marca como respondido pra sair de qualquer cadência e não reabrir o ciclo.
    await supabase.from('users').update({ whatsapp_replied_at: new Date().toISOString() }).eq('id', user.id);
    return; // silêncio: não responde mais nada automaticamente
  }

  // Se tem imagem, monta content multimodal; senao texto puro
  const userContent: any = imageSource
    ? [
        { type: 'image', source: imageSource },
        { type: 'text', text: text.trim() || 'Cliente enviou esta imagem.' },
      ]
    : text.trim();

  const messages: any[] = [
    ...session.messages,
    { role: 'user', content: userContent },
  ];

  // Sonnet (não Haiku): a Giovanna é vendedora consultiva de alto calibre — precisa de
  // raciocínio de venda, naturalidade e nuance que o Haiku não entrega (ele ignora o
  // anti-loop soft e soa robótico). Volume de inbound é baixo (dezenas/mês), então o
  // custo extra por msg é irrelevante frente ao ganho de conversão. Decisão do Thiago (jul/2026).
  //
  // Com ferramentas (ver GIOVANNA_TOOLS): até MAX_VOLTAS_FERRAMENTA voltas de tool_use. SÓ o
  // texto final vai para `parts`, para a sessão e para o histórico: bloco de ferramenta não é
  // salvo como mensagem da Giovanna, porque entraria na conta do MAX_TURNOS_AUTO.
  const nomeEscalada = nome || null;
  const ferramentasCtx: GiovannaCtx = {
    // variantesBR monta as duas formas do número (com e sem o 9º dígito), então a guarda de
    // "mais de uma conta" enxerga a conta cadastrada de qualquer um dos dois jeitos.
    userIds: await contasDoTelefone(variantesBR(cleanPhone)),
    userId: user.id,
    phone: cleanPhone,
    chaveContato: chaveContato(cleanPhone),
    filaId: fila?.id ? String(fila.id) : null,
    nome: nomeEscalada,
    email: user.email,
    avisosPendentes: [],
    originInstance,
    escalar: ({ area, descricao, diagnostico }) => escalarParaSuporte({
      cleanPhone, nome: nomeEscalada, user, texto: text, area, descricao, diagnostico, diagnosticoNoAviso: diagnostico,
    }),
  };
  // A oferta é lida do banco a cada resposta: desligar o cupom lá tira ele da
  // boca da Giovanna no mesmo instante, sem deploy.
  const system = buildSystemPrompt(userCtx, promoCtx, semCupomDe19(await ofertaCupomAtiva()), comprovanteHandoff);
  const trabalho: any[] = [...messages];

  // Só o `create` entra no try: se a IA caiu por crédito/chave, tenta a resposta fixa e RELANÇA o
  // erro original, para a fila seguir com o retry e o aviso agregado como sempre.
  const chamarModelo = async (semFerramentas: boolean) => {
    try {
      return await anthropic.messages.create({
        model: MODELO_GIOVANNA,
        max_tokens: MAX_TOKENS_GIOVANNA,
        system,
        messages: trabalho,
        tools: GIOVANNA_TOOLS,
        ...(semFerramentas ? { tool_choice: { type: 'none' as const } } : {}),
      });
    } catch (err) {
      await respostaFixaSeIaCaiu({ err, cleanPhone, originInstance, recebidaEm: fila?.criadaEm, filaId: ferramentasCtx.filaId });
      throw err;
    }
  };

  let raw = '';
  try {
    for (let volta = 0; volta <= MAX_VOLTAS_FERRAMENTA; volta++) {
      const ultima = volta === MAX_VOLTAS_FERRAMENTA;
      const response = await chamarModelo(ultima);
      const blocos = (response.content || []) as any[];
      if (response.stop_reason === 'tool_use' && !ultima) {
        trabalho.push({ role: 'assistant', content: blocos });
        const resultados: any[] = [];
        for (const b of blocos) {
          if (b.type !== 'tool_use') continue;
          resultados.push({
            type: 'tool_result',
            tool_use_id: b.id,
            content: await executarFerramentaGiovanna(b.name, b.input, ferramentasCtx),
          });
        }
        trabalho.push({ role: 'user', content: resultados });
        continue;
      }
      if (response.stop_reason !== 'tool_use' /* esgotou as voltas ainda pedindo ferramenta: o texto junto é "vou conferir", não resposta */) raw = blocos.filter(b => b.type === 'text').map(b => String(b.text ?? '')).join('\n').trim();
      break;
    }
  } finally {
    // Mesmo se o modelo cair no meio: o que já foi gravado no cadastro precisa chegar ao dono.
    await avisarDonoCadastroAlterado(ferramentasCtx, user.email);
  }
  if (!raw) raw = TEXTO_SEM_RESPOSTA;
  raw = semNegarIA(raw);   // regra do dono de 20/10: ela nunca nega ser IA (a sessão gravada abaixo também sai limpa)

  const { pedeHumano, pedePix: pedePixDoModelo, pedePixCurso, pedeLinkCupom, pedeImagemKit, parts } = parseTagsResposta(raw);

  // TRAVA NO CÓDIGO (anti-ban): com comprovante reprovado em pauta (24h), o Pix só sai
  // quando o motivo é "recebedor não é a Aioros", e uma vez só por conversa. Nos
  // outros motivos o marcador é removido sempre. Fora do handoff, tudo como antes.
  let pedePix = pedePixDoModelo;
  if (pedePixDoModelo && comprovanteHandoff && !(await pixDoHandoffPodeSair(comprovanteHandoff, session.messages, cleanPhone))) {
    pedePix = false;
    logger.info('whatsapp', `[[ENVIAR_PIX]] removido (comprovante reprovado: ${comprovanteHandoff.codigo})`);
  }

  // Link de senha que acabou de sair no WhatsApp (reenviar_acesso): o turno fecha em 1 bolha, sem Pix, cupom nem imagem.
  const linkSenhaSaiu = ferramentasCtx.linkSenhaSaiu === true;
  if (linkSenhaSaiu) pedePix = false;

  // Com [[ENVIAR_PIX]] a resposta sai em 1 bolha de texto (o Pix vai logo depois, em outra).
  await sendHuman(cleanPhone, parts, originInstance, pedePix || linkSenhaSaiu ? { maxBolhas: 1 } : undefined);  // responde pela linha que o cliente contatou

  // A frente robusta do corte: se a PRÓPRIA Giovanna acabou de dizer que está
  // falando com um sistema automático, essa é a última mensagem. No caso da Luz
  // Energy ela disse isso e mandou mais TRÊS depois — não depender de adivinhar
  // a redação do bot alheio é o que faz esta checagem valer mais que a regex.
  if (nossaRespostaJaDesconfiou(parts.join(' '))) {
    await marcarRoboDoOutroLado(cleanPhone, 'a própria Giovanna desconfiou');
    await supabase.from('users').update({ whatsapp_replied_at: new Date().toISOString() }).eq('id', user.id);
    return;
  }

  // Giovanna decidiu MOSTRAR o curso (oferta "o curso entra junto na assinatura") → anexa a
  // imagem do produto DEPOIS das bolhas, como um vendedor que fala primeiro e só então
  // mostra. Nunca é o primeiro contato: a tag só existe no prompt atrás de um gatilho de
  // dor de fechamento, e este handler roda em resposta a mensagem DELE — imagem em toque
  // proativo cheira a disparo e é o que queima a linha na Z-API.
  //
  // Imagem hospedada em JPG (a LP /kit serve .webp, que o WhatsApp trata como figurinha).
  // Env var permite trocar o criativo sem deploy; sem ela, cai no default publicado.
  if (pedeImagemKit && !linkSenhaSaiu) {
    try {
      const url = (process.env.KIT_CURSO_IMAGEM_URL || '').trim()
        || 'https://res.cloudinary.com/v755hoio/image/upload/v1785443296/solardoc/curso-kit-fechamento-whatsapp.jpg';
      await sendImage(
        cleanPhone,
        url,
        legendaDoCurso(),
        originInstance,
      ).catch(() => {});
    } catch (err) {
      logger.error('whatsapp', 'enviar imagem do curso falhou', err);
    }
  }

  // Giovanna decidiu mandar o Pix (pedido, renovação, cartão que falhou) → anexa o link do Pix AUTOMÁTICO (desde 04/11/2026).
  // Quem ainda pagar no manual e mandar comprovante cai no tryProcessPixComprovante (acima), que auto-libera pra quem NÃO é cartão ativo.
  // A entrada de R$19 (curso + 30 dias, tag [[ENVIAR_PIX_CURSO]]) saiu de venda em 20/10/2026: o prompt não a oferece mais e, se o modelo
  // ainda emitir a tag, ela só é tirada do texto (parseTagsResposta) e NENHUM Pix de R$19 sai.
  if (pedePixCurso) logger.info('whatsapp', '[[ENVIAR_PIX_CURSO]] ignorado: a entrada de R$ 19 saiu de venda em 20/10/2026');
  if (pedeLinkCupom && !linkSenhaSaiu) {
    // REATIVAÇÃO (desde 08/08/2026): link do site + cupom pra digitar no checkout,
    // no lugar do Pix de R$ 67. O cliente refaz a assinatura sozinho e o acesso
    // volta pelo webhook — sem comprovante, sem liberação manual.
    try {
      await sendHuman(cleanPhone, bolhasOferta(semCupomDe19(await ofertaCupomAtiva()), 'giovanna'), originInstance).catch(() => {});
    } catch (err) {
      logger.error('whatsapp', 'enviar link+cupom (reativação) falhou', err);
    }
  } else if (pedePix) {
    // Pix SOB DEMANDA: não é mais oferecido de saída, mas quem pede recebe. Ordem do dono (04/11/2026): todo Pix é o
    // automático. O link vai DENTRO de uma frase, em 1 bolha (o texto da resposta já saiu em 1 bolha): 2 no total.
    // Sem copia-e-cola e sem pedir comprovante.
    try {
      const { bolhasPixCheckout } = await import('../../../utils/pixInfo');
      const { registrarPixEnviado } = await import('./pixSolicitado');
      await sendHuman(cleanPhone, bolhasPixCheckout('giovanna'), originInstance, { maxBolhas: 1 }).catch(() => {});
      // Marca que o link saiu (segura a trava "uma vez por conversa" do comprovanteHandoff, 24 h). modo 'automatico': um comprovante
      // depois NÃO credita por este registro, porque o webhook do Asaas já credita o pagamento (senão seriam 2 meses por 1 Pix).
      await registrarPixEnviado(cleanPhone, 67, senderName ?? null, 'automatico');
    } catch (err) {
      logger.error('whatsapp', 'enviar Pix (sob demanda) falhou', err);
    }
  }

  if (pedeHumano) {
    await escalarParaSuporte({
      cleanPhone, nome: nomeEscalada, user, texto: text,
      area: 'atendimento_giovanna',
      descricao: (text || '').slice(0, 500),
      diagnostico: `escalado pela Giovanna (plano ${user.plano}, ${user.email})`,
    });
  }

  await saveSession(cleanPhone, user.id, [
    ...messages,
    { role: 'assistant', content: raw },
  ], nome);
}
