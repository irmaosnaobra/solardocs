// ─────────────────────────────────────────────────────────────────────────────
// CHEFE anti-ban — CLASSES: quem é cada robô que fala pela linha 5040.
//
// A classe NUNCA é declarada por quem chama nem pelo operador: ela sai daqui
// [crítica]. Foi a classe autodeclarada que derrubou a linha em 02/10 (o
// reagenda perguntava o teto do frio e carimbava como agenda).
//
// Só entram robôs VIVOS no HEAD (origin/main 2c67eaff, depois da limpeza). Os
// que a limpeza apagou ou que vão ser apagados ficaram de fora (broadcastTick,
// Luma, repescagem, convite investidor, grupo frio, estudo e top pontos do
// eletroposto, MCP e test-send, script de 1º de maio). Os prefixos que eles
// deixaram no lineThrottle continuam contando: estão em PREFIXOS_LEGADOS_FRIOS,
// para a troca futura não mudar a conta.
//
// AGENDA NUNCA BLOQUEIA [memória agenda-nunca-bloqueia.md, regra do dono de
// 07/10/2026]. Agenda é marca do ROBÔ (campo `agenda`), não classe: confirmação,
// bom dia e diário, lembrete de 1h e de 5 min (ep_agenda, giovanna_agenda), a
// cobrança do SIM (ep_cobra_sim), o alerta de 10 min ao consultor da equipe
// (ep_alerta_10min), a resposta a quem pediu para remarcar (ep_remarcar_reativo)
// e a remarcação do NÃO ATENDEU (ep_reagenda_auto). O pedido é de agenda quando
// o robô é de agenda e a classe efetiva não caiu para frio (o alerta mandado a
// lead vira frio e deixa de ser agenda). As boas-vindas do solar NÃO são agenda:
// são o recibo do cadastro, não falam de horário (solarBoasVindas.ts:20-24).
//
// Arquivo PURO: só dado e função de dado.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * As classes, da mais urgente para a menos.
 *
 * - evento_p0: nasce de um evento e não volta sozinho (compra, ativação, D0,
 *   recuperado, convite pedido, comprovante). NUNCA recebe 'adiar': sai agora
 *   como P0 ou vai para a caixa de saída [crítica].
 * - reativo_p1: resposta a quem escreveu nos últimos 15 min. Atrasou, vira frio.
 * - lembrete_p1: transacional com prazo em menos de 90 min (lembrete de 5 min e
 *   de 1h, ficha com menos de 30 min, reunião em menos de 2h). Não é classe de
 *   robô: é a classe EFETIVA de um P3 de agenda quando o prazo chega perto. O
 *   prazo vem de quem chama, então o lembrete ainda mora na janela do
 *   transacional e numa rajada própria [revisão].
 * - aviso_interno_p2: destino da equipe. Destino interno vira esta classe,
 *   seja qual for o robô. E SÓ destino interno: robô de aviso pedindo para quem
 *   não é da equipe (nem grupo da lista) vira frio [revisão].
 * - transacional_agenda_p3: transacional do dia (confirmação de backlog, bom
 *   dia, diário, cobrança do SIM, boas-vindas, remarcação do NÃO ATENDEU). A
 *   pessoa marcou, pagou ou pediu.
 * - frio_receita_p4: frio que traz receita (recuperação de checkout, dunning D1
 *   em diante, Pix VIP). Passa na frente do resto do frio.
 * - frio_p5: todo o resto do frio. Quem começa a conversa é frio. A exceção é a
 *   remarcação do NÃO ATENDEU, que o dono pôs na agenda em 07/10/2026: a pessoa
 *   tinha reunião marcada.
 */
export type Classe =
  | 'evento_p0'
  | 'reativo_p1'
  | 'lembrete_p1'
  | 'aviso_interno_p2'
  | 'transacional_agenda_p3'
  | 'frio_receita_p4'
  | 'frio_p5';

export const CLASSES: readonly Classe[] = Object.freeze([
  'evento_p0', 'reativo_p1', 'lembrete_p1', 'aviso_interno_p2',
  'transacional_agenda_p3', 'frio_receita_p4', 'frio_p5',
]);

/** Prioridade da classe: menor sai primeiro. */
export const PRIORIDADE: Readonly<Record<Classe, number>> = Object.freeze({
  evento_p0: 0,
  reativo_p1: 1,
  lembrete_p1: 1,
  aviso_interno_p2: 2,
  transacional_agenda_p3: 3,
  frio_receita_p4: 4,
  frio_p5: 5,
});

/** P0 e P1: fora do teto da linha e da rampa; só espaçamento curto e emergência [crítica]. O lembrete_p1 ainda tem janela e rajada própria [revisão]. */
export const CLASSES_URGENTES: readonly Classe[] = Object.freeze(['evento_p0', 'reativo_p1', 'lembrete_p1']);
/** P2 a P5: as proativas. Contam no teto da linha, na rajada de 10 min e no espaçamento entre proativas. */
export const CLASSES_PROATIVAS: readonly Classe[] = Object.freeze(['aviso_interno_p2', 'transacional_agenda_p3', 'frio_receita_p4', 'frio_p5']);
/** P3 a P5: o que a rampa de reconexão segura e o que conta no volume sustentado sem conversa. */
export const CLASSES_RAMPA: readonly Classe[] = Object.freeze(['transacional_agenda_p3', 'frio_receita_p4', 'frio_p5']);
/** P4 e P5: dividem o orçamento do frio (6/h e 30/24h). */
export const CLASSES_FRIAS: readonly Classe[] = Object.freeze(['frio_receita_p4', 'frio_p5']);

export const ehUrgente = (c: Classe): boolean => CLASSES_URGENTES.includes(c);
export const ehProativa = (c: Classe): boolean => CLASSES_PROATIVAS.includes(c);
export const ehFria = (c: Classe): boolean => CLASSES_FRIAS.includes(c);
export const naRampa = (c: Classe): boolean => CLASSES_RAMPA.includes(c);

/** Janela de horário do robô: livre (24h), transacional (7h–21h) ou frio (9h–20h, sem domingo). O lembrete_p1 usa a do transacional. */
export type JanelaRobo = 'livre' | 'transacional' | 'frio';

/** Como o lineThrottle.ts do HEAD conta o prefixo hoje. */
export type ContaHoje = 'frio' | 'agenda';

export interface Carimbo {
  /** Prefixo da chave em system_state, com o ':' do fim. */
  prefixo: string;
  /** Balde em que o HEAD conta: frio (prefixosFrios) ou agenda (PREFIXOS_AGENDA). */
  contaHoje: ContaHoje;
  /** Só conta na linha IO quando o desvio ZAPI_SOLARDOC_VIA_IO=1 está ligado (lineThrottle.ts:176-177). */
  soComDesvio?: boolean;
}

export interface MetaRobo {
  classe: Classe;
  /** Ordem dentro da classe (1 sai primeiro). */
  subprioridade: number;
  /** Bolhas de TEXTO por chamada, sem contar o Pix (que sempre vai em bolha própria). */
  maxBolhas: number;
  maxCaracteres: number | null;
  janela: JanelaRobo;
  /** Prefixos que o lineThrottle do HEAD conta para este robô. Vazio = fora da conta hoje. */
  carimbos: readonly Carimbo[];
  /** Linha pedida. 'solardoc' sai pela 5040 com o desvio ligado. */
  linha: 'io' | 'solardoc';
  /**
   * Pausa humana: segue o HEAD robô a robô (quem chama podeFalarComLead,
   * carregarPausas ou sendFrio hoje respeita; quem não chama, passa). Todo frio
   * respeita, inclusive o da linha solardoc que hoje não confere (aperto novo,
   * registrado em DIVERGENCIAS).
   */
  respeitaPausa: boolean;
  /** Envio que nasce de evento não volta se for adiado: vai para a caixa de saída, nunca para 'adiar'. */
  nasceDeEvento: boolean;
  /** Só robô de agenda pode virar P1 pelo prazo. Frio nunca. */
  podeTerPrazo: boolean;
  /** Aviso ao time que não entra em cartão (lead novo, alerta de 10 min). */
  urgente: boolean;
  /** Onde o envio mora hoje, relativo a api/src. É a semente do mapa arquivo → robôs da guarda. */
  arquivos: readonly string[];
  /**
   * Robô de UM destino por chamada (o humano digitando no CRM). Chamada com
   * mais de um destino é lote, e lote só sai pelo robô de lote nomeado aqui,
   * que é frio [revisão]. null = o robô não tem esse limite.
   */
  roboDeLote: string | null;
  /**
   * Robô de grupo (o cartão de agendamento do sendToGroup): para ele, destino
   * grupo é interno. Para os outros, grupo só é interno na lista explícita
   * [revisão]: a linha é membro do grupo do eletroposto, onde entra lead.
   */
  roboDeGrupo: boolean;
  /**
   * Classe de um robô de AVISO quando o destino não é da equipe. null = frio.
   * Nenhum robô de hoje declara: todo aviso vai para equipe, dono ou consultor.
   * Se um dia declarar, é transacional ou frio, nunca urgente nem aviso.
   */
  classeComLead: Classe | null;
  /**
   * Robô de AGENDA [regra do dono, 07/10/2026]: nenhum freio de volume o
   * segura (teto total da hora, teto da linha, volume sustentado, rampa e o
   * teto próprio do lembrete). Ele só pode ser ordenado e espaçado DENTRO da
   * janela útil (Pedido.validoAte), e quando falta vaga o frio cede. O que
   * ainda o para: a linha caída (freio), a chave repetida, a pausa humana do
   * HEAD, a janela do transacional para destino de fora e a cadência própria. A
   * rajada por robô NÃO o para (rodada 4). A linha caída segura, mas não
   * descarta: o toque que ela segurou sai atrasado na volta
   * (agendaRepresadaPelaLinha, no decidir).
   */
  agenda: boolean;
  /**
   * No máximo 1 envio deste robô a cada `cadenciaPropriaMs` do regulamento
   * (15 min). É a remarcação do NÃO ATENDEU: sai sempre, espaçada, nunca em
   * rajada (a de 02/10 foi 39 em 55 min) e nunca cortada.
   */
  cadenciaPropria: boolean;
}

/** Padrões por classe. Cada robô só escreve o que foge deles. */
function base(classe: Classe): Omit<MetaRobo, 'arquivos'> {
  const frio = classe === 'frio_p5' || classe === 'frio_receita_p4';
  return {
    classe,
    subprioridade: 1,
    maxBolhas: classe === 'reativo_p1' ? 2 : 1,
    maxCaracteres: frio ? 900 : classe === 'transacional_agenda_p3' ? 1200 : null,
    janela: frio ? 'frio' : classe === 'transacional_agenda_p3' ? 'transacional' : 'livre',
    carimbos: [],
    linha: 'io',
    respeitaPausa: frio,
    nasceDeEvento: classe === 'evento_p0',
    podeTerPrazo: false,
    urgente: false,
    roboDeLote: null,
    roboDeGrupo: false,
    classeComLead: null,
    agenda: false,
    cadenciaPropria: false,
  };
}

function robo(classe: Classe, arquivos: readonly string[], extra: Partial<Omit<MetaRobo, 'classe' | 'arquivos'>> = {}): MetaRobo {
  return Object.freeze({ ...base(classe), ...extra, arquivos: Object.freeze([...arquivos]) });
}

const frio = (prefixo: string): Carimbo => Object.freeze({ prefixo, contaHoje: 'frio' as const });
const agenda = (prefixo: string): Carimbo => Object.freeze({ prefixo, contaHoje: 'agenda' as const });
const carlaSent: Carimbo = Object.freeze({ prefixo: 'carla_sent:', contaHoje: 'frio' as const, soComDesvio: true });

// ─────────────────────────────────────────────────────────────────────────────
// CLASSE_POR_ROBO — fonte única. Nomes estáveis: viram o `robo` do passaporte.
// ─────────────────────────────────────────────────────────────────────────────

export const CLASSE_POR_ROBO: Readonly<Record<string, MetaRobo>> = Object.freeze({
  // ── P0 · evento ────────────────────────────────────────────────────────────
  solardoc_boas_vindas: robo('evento_p0', ['services/agents/whatsapp/whatsappAgentService.ts', 'controllers/authController.ts'], { linha: 'solardoc' }),
  solardoc_compra: robo('evento_p0', ['services/agents/whatsapp/whatsappAgentService.ts', 'controllers/authController.ts', 'controllers/paymentsController.ts'], { linha: 'solardoc' }),
  // Link de definir senha de quem acabou de pagar: sem ele o cliente não entra [crítica].
  // [04/11] Boas-vindas do Pix automático pelo WhatsApp (asaasWebhookService, só na ADESÃO, nunca na renovação): 1 bolha, com o e-mail mascarado.
  // [17/11] Leva o link na linha de baixo (frase, uma quebra simples e a URL, na MESMA bolha): conta criada no pagamento recebe o de criar senha (mesmo se o e-mail falhou);
  // conta que já existia recebe só o de entrar (/auth). O carimbo boasvindas_pix_sent:<contrato> é de agenda (a linha o conta, o frio não o soma).
  solardoc_ativacao: robo('evento_p0', ['services/agents/whatsapp/whatsappAgentService.ts', 'services/asaas/asaasWebhookService.ts'], {
    linha: 'solardoc', carimbos: [agenda('boasvindas_pix_sent:')], maxBolhas: 1,
  }),
  // [04/11] Link de senha pelo WhatsApp (linkDeSenha.ts): resposta a um PEDIDO da pessoa (site ou Giovanna), a qualquer hora, 1 bolha.
  // O link pedido no SITE sai mesmo com humano na conversa (aprovado pelo chefe anti-ban em 05/11); a origem `giovanna` confere a pausa no código
  // (linkDeSenha.ts), o que é mais estrito que o CHEFE. Por isso aqui não há respeitaPausa: volta ao padrão do P0.
  // O carimbo link_senha_sent:<dia>:<n> é de agenda (a linha o conta; o frio não o soma). link_senha_conta:* (teto por conta) fica fora da linha.
  solardoc_link_senha: robo('evento_p0', ['services/solardoc/linkDeSenha.ts'], {
    linha: 'solardoc', carimbos: [agenda('link_senha_sent:')], maxBolhas: 1,
  }),
  dunning_d0: robo('evento_p0', ['services/dunningService.ts'], { linha: 'solardoc' }),
  // Confirmação de que o pagamento entrou: chega pelo webhook a qualquer hora [crítica].
  dunning_recuperado: robo('evento_p0', ['services/dunningService.ts'], { linha: 'solardoc' }),
  // O D5 cancela e grava dunning_last_day_sent=5 ANTES de avisar: adiado, ninguém manda de novo [crítica].
  dunning_d5: robo('evento_p0', ['services/dunningService.ts'], { linha: 'solardoc' }),
  // Convite do grupo que o lead PEDIU. Hoje são 4 bolhas cruas em laço (webhook.ts); aqui, 1.
  convite_grupo_pedido: robo('evento_p0', ['routes/webhook.ts']),
  pix_comprovante_cliente: robo('evento_p0', ['services/agents/whatsapp/pixComprovanteService.ts'], { linha: 'solardoc' }),
  trafego_confirmacao: robo('evento_p0', ['controllers/trafegoController.ts'], { linha: 'solardoc' }),
  indicacao_confirmacao: robo('evento_p0', ['routes/ioIndicacoes.ts']),

  // ── P1 · reativo (vira frio sozinho se o destino não escreveu em 15 min) ───
  // A Giovanna cala quando um humano entrou na conversa (podeFalarComLead em
  // whatsappAgentService.ts, depois do opt-out e do comprovante e antes do modelo).
  giovanna_reativa: robo('reativo_p1', ['services/agents/whatsapp/whatsappAgentService.ts'], { linha: 'solardoc', respeitaPausa: true }),
  carla_b2b_reativa: robo('reativo_p1', ['services/agents/sdr/sdrB2bAgentService.ts'], { linha: 'solardoc' }),
  // A Duda cala quando um humano entrou (recepcaoIo.ts).
  duda_recepcao: robo('reativo_p1', ['services/io/recepcaoIo.ts'], { respeitaPausa: true }),
  // A agente do quiz solar (08/10/2026) responde quem escreveu de volta e cala
  // quando um humano entrou, como a Duda da recepção (solarAgenteQuiz.ts).
  solar_agente_quiz: robo('reativo_p1', ['services/io/solarAgenteQuiz.ts'], { respeitaPausa: true }),
  // A Helena, agente de investidores do eletroposto (10/10/2026), na parte que
  // RESPONDE: quem ela chamou escreveu de volta. Cala quando um humano entrou
  // (podeFalarComLead em investidorAgente.ts), como a Duda e a agente do quiz.
  investidor_agente_respostas: robo('reativo_p1', ['services/io/investidorAgente.ts'], { respeitaPausa: true }),
  // As três agentes da 5040 AO VIVO (Fase B1c): Duda, Helena e Carla respondem quem escreveu, 1 bolha de até
  // 160 caracteres, pela linha IO, com pausa humana. Um arquivo só envia por elas (vivoEnvio.ts) e o carimbo
  // delas (ag5040_sent:<waId>:<n>) fica FORA de BOT_SENT_PREFIXES de propósito: o teto próprio e o de emergência
  // da linha moram no vivoEnvio.ts. A peça de link ou Pix não entra nos 160 (código Pix passa de 200).
  duda_vivo_5040: robo('reativo_p1', ['services/agentes5040/vivoEnvio.ts'], { respeitaPausa: true, maxBolhas: 1, maxCaracteres: 160 }),
  helena_vivo_5040: robo('reativo_p1', ['services/agentes5040/vivoEnvio.ts'], { respeitaPausa: true, maxBolhas: 1, maxCaracteres: 160 }),
  carla_vivo_5040: robo('reativo_p1', ['services/agentes5040/vivoEnvio.ts'], { respeitaPausa: true, maxBolhas: 1, maxCaracteres: 160 }),
  bia_inbound: robo('reativo_p1', ['services/agents/whatsapp/biaInboundService.ts']),
  // Resposta a quem PEDIU para remarcar: agenda [regra do dono, 07/10]. O HEAD
  // conta o carimbo como agenda (lineThrottle.ts:208): divergência conhecida,
  // ver divergenciasDeCarimbo(). Atrasada (o destino não escreveu nos últimos
  // 15 min) mas com conversa nas últimas 24h, vira transacional de agenda, não
  // frio; sem conversa em 24h, frio (decidir.ts, classeEfetiva). DÍVIDA: os dois
  // arquivos dela hospedam também a oferta fria (ep_oferta_fria), e a guarda não
  // separa robôs do mesmo arquivo; um lote de oferta fria pedindo com este nome
  // sai como agenda (chefeQuedas). Fecha com o passaporte por chamada.
  ep_remarcar_reativo: robo('reativo_p1', ['services/io/eletropostoRemarcar.ts', 'services/io/eletropostoRespostas.ts'], {
    carimbos: [agenda('ep_remarcar_sent:')], agenda: true,
  }),
  webhook_audio_falhou: robo('reativo_p1', ['routes/webhook.ts']),
  // Humano digitando no CRM: POST /admin/sdr-leads/:phone/send-message, 1
  // telefone por chamada. Sem mensagem do destino nos últimos 15 min vira frio,
  // como qualquer reativo. Chamada com mais de um destino é lote e é decidida
  // como o zapi_admin_lote [revisão].
  manual_crm: robo('reativo_p1', ['routes/admin.ts'], { roboDeLote: 'zapi_admin_lote' }),

  // ── P2 · aviso ao time ─────────────────────────────────────────────────────
  ep_aviso_ficha: robo('aviso_interno_p2', ['routes/ioEletroposto.ts'], { nasceDeEvento: true, urgente: true }),
  solar_aviso_ficha: robo('aviso_interno_p2', ['routes/ioSolar.ts'], { nasceDeEvento: true, urgente: true }),
  webhook_aviso_equipe: robo('aviso_interno_p2', ['routes/webhook.ts'], { nasceDeEvento: true }),
  indicacao_aviso_equipe: robo('aviso_interno_p2', ['routes/ioIndicacoes.ts'], { nasceDeEvento: true }),
  manychat_aviso: robo('aviso_interno_p2', ['services/agenda/manychatLeadService.ts'], { nasceDeEvento: true }),
  tracking_gerador_aviso: robo('aviso_interno_p2', ['controllers/trackingGeradorController.ts'], { nasceDeEvento: true }),
  ig_aviso_equipe: robo('aviso_interno_p2', ['services/instagram/igEngine.ts'], { nasceDeEvento: true }),
  // Mídia e documento nunca são juntados num cartão, só atrasados [crítica].
  encaminha_midia: robo('aviso_interno_p2', ['services/io/encaminharMidiaConsultor.ts'], { nasceDeEvento: true }),
  duda_ficha_consultor: robo('aviso_interno_p2', ['services/io/recepcaoIo.ts'], { nasceDeEvento: true }),
  // O recado "a Duda passou para você" no celular de quem atende o lead do quiz.
  solar_agente_recado: robo('aviso_interno_p2', ['services/io/solarAgenteQuiz.ts'], { nasceDeEvento: true }),
  // O recado "a Helena passou para você" no celular do Thiago e do Diego.
  investidor_agente_recado: robo('aviso_interno_p2', ['services/io/investidorAgente.ts'], { nasceDeEvento: true }),
  // Os avisos da Helena ao consultor (12/11/2026, parecer do anti-ban): a reunião que ela marcou (1 bolha, na hora do preparo)
  // e o resumo do dia (a partir das 7h30). Carimbo `ficha_lead:helena:marcada:` / `ficha_lead:helena:dia:` (balde da equipe).
  investidor_agente_aviso_marcada: robo('aviso_interno_p2', ['services/io/investidorAgenteAvisos.ts'], { nasceDeEvento: true }),
  investidor_agente_aviso_dia: robo('aviso_interno_p2', ['services/io/investidorAgenteAvisos.ts']),
  // [13/11/2026] Os dois avisos novos ao consultor dono do card (parecer do anti-ban): a pessoa que não respondeu ao convite nem à retomada
  // (a ficha da conversa, 1 bolha) e a equipe que assumiu pelo celular da linha (1 bolha). SÓ pelo enviarComConferencias do arquivo dos
  // avisos, só o celular do consultor, 1 aviso por rodada somado aos outros. Carimbos `ficha_lead:helena:silencio:` e
  // `ficha_lead:helena:assumiu:` (balde da equipe). Não nascem de evento: só gente da equipe, e se adiar, espera a próxima rodada.
  investidor_agente_aviso_silencio: robo('aviso_interno_p2', ['services/io/investidorAgenteAvisos.ts', 'services/io/investidorAgenteAvisosEquipe.ts']),
  investidor_agente_aviso_assumiu: robo('aviso_interno_p2', ['services/io/investidorAgenteAvisos.ts', 'services/io/investidorAgenteAvisosEquipe.ts']),
  pix_comprovante_dono: robo('aviso_interno_p2', ['services/agents/whatsapp/pixComprovanteService.ts'], { nasceDeEvento: true, linha: 'solardoc' }),
  giovanna_aviso_dono: robo('aviso_interno_p2', ['services/agents/whatsapp/whatsappAgentService.ts'], { nasceDeEvento: true, linha: 'solardoc' }),
  venda_aviso: robo('aviso_interno_p2', ['services/vendaAviso.ts', 'services/avisoVendaCurto.ts'], { nasceDeEvento: true, linha: 'solardoc' }),
  // Portal do Parceiro NEXUS (20/10/2026, aval do chefe-antiban): cadastro, pedido de conversa e pedido de equipamento avisam o comercial. Nasce desligado (NEXUS_AVISO_LIGADO).
  nexus_aviso_comercial: robo('aviso_interno_p2', ['services/nexus/avisoComercial.ts'], { nasceDeEvento: true }),
  asaas_aviso: robo('aviso_interno_p2', ['services/asaas/asaasWebhookService.ts', 'services/avisoVendaCurto.ts'], { nasceDeEvento: true, linha: 'solardoc' }),
  // Grupo de vendas do SolarDoc na 5040 (24/10/2026, plano B1): desistência do quiz, sem vaga e compra, 1 bolha por evento no grupo novo (Thiago, Diego, Giovanna). Sai por sendToGroup na instância io; o grupo entra na lista de grupos internos (chefe/destinos.ts).
  solardoc_aviso_grupo: robo('aviso_interno_p2', ['services/solardoc/avisoGrupoSolardoc.ts'], { nasceDeEvento: true }),
  // Alerta de 10 min antes da reunião: tem hora marcada, então vira P1 pelo
  // prazo. Agenda quando vai para a equipe; para lead vira frio e deixa de ser.
  ep_alerta_10min: robo('aviso_interno_p2', ['services/io/eletropostoAlerta10min.ts'], { urgente: true, podeTerPrazo: true, agenda: true }),
  ep_respostas_aviso: robo('aviso_interno_p2', ['services/io/eletropostoRespostas.ts']),
  ep_desmarcacao_aviso: robo('aviso_interno_p2', ['services/io/eletropostoAgenda.ts']),
  ep_card_ping: robo('aviso_interno_p2', ['services/io/eletropostoCardPing.ts']),
  solar_respostas_aviso: robo('aviso_interno_p2', ['services/io/solarRespostas.ts']),
  entrada_io_digest: robo('aviso_interno_p2', ['services/io/entradaIoDigest.ts']),
  sdr_io_aviso: robo('aviso_interno_p2', ['services/agents/sdr/sdrIoPolling.ts']),
  lembrete_followup: robo('aviso_interno_p2', ['services/io/lembreteFollowupService.ts']),
  sentinela_vacuo: robo('aviso_interno_p2', ['services/io/sentinelaVacuo.ts']),
  // Quiz solar (24/10/2026): aviso à Nilce do cliente que clicou "agora" (T1) ou saiu sem marcar (T2), 1 bolha, com o link "falei".
  solar_quiz_aviso: robo('aviso_interno_p2', ['services/io/solarQuizAviso.ts'], { nasceDeEvento: true, urgente: true }),
  // 2º aviso à Nilce (5 min), aviso ao Thiago (10 min, SOLAR_QUIZ_ESCALA_THIAGO) e cartão agrupado (mais de 12 por hora).
  solar_quiz_lembrete: robo('aviso_interno_p2', ['services/io/solarQuizAviso.ts']),
  // A lista das 07:00 de quem saiu do quiz fora do horário: 1 mensagem com todos (SOLAR_QUIZ_FILA_MANHA).
  solar_quiz_lista_manha: robo('aviso_interno_p2', ['services/io/solarQuizAviso.ts']),
  // Vencimentos das ferramentas pagas + resumo da Giovanna ao dono, 7h20 de Brasília, 1 bolha, só quando algo pede ação.
  sentinela_ferramentas: robo('aviso_interno_p2', ['services/io/sentinelaEnvio.ts']),
  placar_giovanna: robo('aviso_interno_p2', ['services/io/placarGiovanna.ts']),
  // A ficha ao consultor dono do card (agentes 5040, A4): 1 bolha, 1 por lead, substitui os 5 avisos antigos.
  ficha_consultor_5040: robo('aviso_interno_p2', ['services/agentes5040/fichaEnvio.ts'], { nasceDeEvento: true, urgente: true }),
  leads_meta_alerta: robo('aviso_interno_p2', ['services/agenda/leadsMetaService.ts']),
  fb_aviso_equipe: robo('aviso_interno_p2', ['services/instagram/fbMensagens.ts']),
  prospeccao_aviso: robo('aviso_interno_p2', ['services/io/prospeccaoAviso.ts', 'routes/cron.ts']),
  agenda_proxima_digest: robo('aviso_interno_p2', ['services/agenda/agendaProximaDigest.ts']),
  reagendar_digest: robo('aviso_interno_p2', ['services/agenda/reagendarDigest.ts']),
  // O cartão de agendamento vai para o grupo do time (ZAPI_IO_GROUP_ID): é o único robô de grupo.
  sdr_grupo_interno: robo('aviso_interno_p2', ['services/agents/sdr/sdrGroupAgent.ts', 'services/agents/sdr/sdrAgentService.ts'], { roboDeGrupo: true }),
  resumo_dia: robo('aviso_interno_p2', ['routes/cron.ts'], { linha: 'solardoc' }),
  fila_alerta: robo('aviso_interno_p2', ['services/agents/whatsapp/filaAlerta.ts'], { linha: 'solardoc' }),

  // [05/11] Jornada da obra solar, fase 3 (veredito do chefe-antiban de 05/11/2026): avisos à equipe pela 5040, 1 bolha, 1 envio
  // por rodada (vez por INSERT jornada_vez:), trava = carimbo jornada_env: por INSERT antes do envio, 12 por hora por pessoa, sem
  // janela (equipe). Nascem desligados (jornada_solar_mensagens, assinada; JORNADA_MSG_OFF=1 desliga os cinco).
  jornada_venda_aviso: robo('aviso_interno_p2', ['services/io/jornadaAvisoEquipe.ts'], { nasceDeEvento: true, maxBolhas: 1 }),
  jornada_etapa_aviso: robo('aviso_interno_p2', ['services/io/jornadaAvisoEquipe.ts'], { nasceDeEvento: true, maxBolhas: 1 }),
  jornada_fila_manha: robo('aviso_interno_p2', ['services/io/jornadaAvisoEquipe.ts'], { maxBolhas: 1 }),

  // [19/11] Lista de interesse do Instagram (solardoc.app/io/interesse): o lead de eletroposto vira aviso a Thiago E Diego, um depois
  // do outro (o dono do card primeiro, o outro 25 s + 0 a 35 s depois), e quem ficou sem aviso (teto ou fora da janela) entra no resumo
  // por pessoa (Nilce, Thiago, Diego). 1 bolha por mensagem; carimbo `io_lista_env:` por INSERT antes do envio; 1 lead por balde de
  // 5 min, 12 mensagens por hora e 60 em 24 h somando os três; nada com 40 na linha na última hora. Sem o rodapé "o lead foi avisado".
  io_lista_aviso: robo('aviso_interno_p2', ['services/io/listaIgAviso.ts'], { nasceDeEvento: true, maxBolhas: 1 }),

  // [23/11] Resumo semanal do SOLAR por vendedor (Diego, Thiago, Nilce e Giovanna), em privado, sexta das 16h às 17h59 de Brasília. 1 bolha por pessoa,
  // 1 envio por rodada do /process-messages (pg_cron */2), chave `solar_relatorio_semanal:<sexta>:<pessoa>` por INSERT antes do envio (e carimbo da linha).
  // Para no 1º erro; cooldown solta a chave, 5xx e timeout mantêm. Kill-switch SOLAR_RELATORIO_OFF=1.
  solar_relatorio_semanal: robo('aviso_interno_p2', ['services/io/solarRelatorioSemanal.ts'], { maxBolhas: 1 }),

  // ── P3 · transacional do dia (agenda; vira P1 com prazo perto) ─────────────
  // Confirmação de backlog, bom dia, diário; e os lembretes de 1h e 5 min e a
  // ficha fresca, que chegam aqui com prazo e saem como P1. A pausa segue o HEAD
  // robô a robô: a agenda do eletroposto não confere; a cobrança do SIM (sendFrio),
  // a Giovanna (solarAgendaGiovanna.ts:320) e as boas-vindas (solarBoasVindas.ts:506)
  // conferem, inclusive quando o prazo vira P1 (ver DIVERGENCIAS). Os três
  // primeiros são AGENDA: nenhum freio de volume os segura [regra do dono].
  ep_agenda: robo('transacional_agenda_p3', ['services/io/eletropostoAgenda.ts'], {
    carimbos: [agenda('ep_agenda_sent:')], podeTerPrazo: true, agenda: true,
  }),
  ep_cobra_sim: robo('transacional_agenda_p3', ['services/io/eletropostoCobraSim.ts'], {
    carimbos: [agenda('ep_cobra_sim:')], podeTerPrazo: true, respeitaPausa: true, agenda: true,
  }),
  giovanna_agenda: robo('transacional_agenda_p3', ['services/io/solarAgendaGiovanna.ts'], {
    carimbos: [agenda('solar_giovanna_sent:')], podeTerPrazo: true, respeitaPausa: true, agenda: true,
  }),
  // A Duda da 5040 (B1d-2a): a bolha FIXA de agenda (confirma, remarca, volta honesta do "ligar agora") quando a
  // bolha do turno (P1) foi recusada. AGENDA: nenhum freio de volume a segura (teto das agentes 20/120, de
  // emergência 60/450 e prazo de 15 min), mas o carimbo ag5040_agenda_sent:<cardId>:<tipo>:<iso> conta neles. Só espaça
  // 10 s, para com linha caída, chave repetida e pausa humana. 1 bolha de até 160, pela linha IO.
  duda_agenda_5040: robo('transacional_agenda_p3', ['services/agentes5040/agendaEnvio.ts'], {
    carimbos: [agenda('ag5040_agenda_sent:')], podeTerPrazo: true, respeitaPausa: true, agenda: true, maxBolhas: 1, maxCaracteres: 160,
  }),
  // Hoje até 7 bolhas (BOLHA_TETO, solarBoasVindas.ts:147) e sem janela (:514);
  // aqui 1 bolha e, passada a ficha fresca, a janela do transacional. NÃO é
  // agenda: é o recibo do cadastro e não fala de horário (solarBoasVindas.ts:20).
  // É o único transacional que continua nos freios de volume.
  solar_boas_vindas: robo('transacional_agenda_p3', ['services/io/solarBoasVindas.ts'], {
    carimbos: [agenda('solar_boasvindas_sent:')], podeTerPrazo: true, respeitaPausa: true,
  }),
  // [04/11] Pós-venda da SolarDoc, "pagou e não criou a senha" (solardoc/ativacaoPosVenda.ts): 1 bolha da Giovanna, sem link, pela 5040 (sendFrio SEM a
  // flag transacional: respeita a pausa humana), das 7h às 21h, 2 h ou mais depois do pagamento, 1 por pessoa (claim ativ_senha_sent:<userId> por insert
  // ANTES do envio, depois do teto transacional), 1 por tick. NÃO é agenda: obedece o teto da linha, como as boas-vindas do solar.
  ativ_senha: robo('transacional_agenda_p3', ['services/solardoc/ativacaoPosVenda.ts'], {
    carimbos: [agenda('ativ_senha_sent:')], respeitaPausa: true, linha: 'solardoc', maxBolhas: 1, subprioridade: 3,
  }),
  // A remarcação do NÃO ATENDEU (a da queda de 02/10): AGENDA desde 07/10, por
  // ordem do dono. Sai sempre, só espaçada: no máximo 1 a cada 15 min
  // (cadenciaPropria, a mesma cadência do HEAD, eletropostoReagendaAuto.ts:586),
  // nunca em rajada e nunca cortada. Não vira P1 pelo prazo (o 02/10 pedindo com
  // prazo era o pior caso), e não confere a pausa, como no HEAD (sendHuman sem
  // podeFalarComLead). Prioridade abaixo da agenda do dia.
  ep_reagenda_auto: robo('transacional_agenda_p3', ['services/io/eletropostoReagendaAuto.ts'], {
    carimbos: [agenda('ep_agenda_sent:')], subprioridade: 2, agenda: true, cadenciaPropria: true,
  }),

  // [05/11] Jornada, 7.7: o Book em PDF com o texto na legenda (sendDocument), transacional, das 9h às 20h de segunda a sábado
  // (escrito no código), teto transacional da linha, espaçamento, supressão, mudo e pausa humana antes. Só com a liberação gravada
  // e o PDF salvo. Carimbo de agenda: a linha conta, o frio não soma.
  jornada_liberacao: robo('transacional_agenda_p3', ['services/io/jornadaLiberacao.ts'], {
    carimbos: [agenda('jornada_lib_sent:')], respeitaPausa: true, maxBolhas: 1, subprioridade: 4,
  }),

  // ── P4 · frio de receita ───────────────────────────────────────────────────
  recuperacao_checkout: robo('frio_receita_p4', ['services/followupService.ts', 'services/agents/whatsapp/pixRecoveryAgentService.ts'], { linha: 'solardoc', subprioridade: 1, carimbos: [frio('rec_checkout_sent:')] }),
  // A Carla recuperando quem deixou o WhatsApp no quiz do SolarDoc e não comprou (24/10/2026, B2, aval do chefe-antiban): 1 bolha, sem link, pela
  // linha 5040 (sendFrio), 1 por pessoa para sempre, 1 envio por rodada de 10 min, das 9h às 20h de segunda a sábado, na vaga do frio. Cala com
  // humano na conversa, mudo e opt-out. Nasce LIGADO; QUIZ_RECUPERACAO_LIGADA=0 ou a chave quiz_rec_pausa no banco desligam.
  quiz_recuperacao_5040: robo('frio_receita_p4', ['services/solardoc/recuperacaoCarla.ts'], {
    carimbos: [frio('quiz_rec_sent:'), frio('quiz_rec_sent2:'), frio('quiz_rec_sent3:')], subprioridade: 4,
  }),
  dunning_lembrete: robo('frio_receita_p4', ['services/dunningService.ts'], { linha: 'solardoc', subprioridade: 2, carimbos: [frio('dunning_sent:')] }),
  pix_vip_lembrete: robo('frio_receita_p4', ['services/agents/whatsapp/pixVipReminderService.ts'], { linha: 'solardoc', subprioridade: 3, carimbos: [frio('pix_vip_sent:')] }),

  // ── P5 · frio (subordem da especificação: oferta de horário, Bia, pauta,
  //    cadências SolarDoc, semente e lotes manuais) ──────────────────────────
  ep_oferta_fria: robo('frio_p5', [
    'services/io/eletropostoRemarcar.ts', 'services/io/eletropostoRetorno.ts',
    'services/io/eletropostoNaoAtendidoFup.ts', 'services/io/eletropostoRespostas.ts',
  ], { carimbos: [frio('ep_oferta_fria:')], subprioridade: 2 }),
  // A ABERTURA da Helena (10/10/2026): primeiro contato com quem declarou valor
  // no formulário do eletroposto. Uma bolha por sendFrio, um envio por chamada,
  // teto do dia próprio (investidorAgentePuro.ts). O carimbo conta no frio. A
  // janela dela nas duas datas da largada (11 e 12/10/2026, das 08h às 19h59,
  // domingo inclusive, por ordem do dono) é mais larga que a do frio daqui: fica
  // registrado para quando o CHEFE for ligado.
  investidor_agente_abertura: robo('frio_p5', ['services/io/investidorAgente.ts'], {
    carimbos: [frio('inv_agente_sent:'), frio('inv_agente_frio:')], subprioridade: 2,
  }),
  // A RETOMADA da Base das agentes da 5040 (B4b, 21/10/2026): a Duda ou a Helena voltando, uma vez por rodada de
  // 10 min, em quem parou de responder (3 h calado, no máximo 2 por pessoa, janela de 9h às 20h, segunda a sábado).
  // Uma bolha de até 160 caracteres escrita pela IA da dona, por sendFrio. Cala com humano na conversa.
  base_retomada_5040: robo('frio_p5', ['services/agentes5040/baseEnvio.ts'], {
    carimbos: [frio('ag5040_retomada:')], subprioridade: 2, maxBolhas: 1, maxCaracteres: 160, respeitaPausa: true,
  }),
  // [16/12/2026] A Duda acompanhando o card solar parado (Giovanna e Nilce) sem orçamento (io/solarCadenciaParados.ts): dias 1, 3, 7, 15 e 30 e depois a
  // cada 30 dias, até 365. 1 bolha por sendFrio (as duas do texto vão juntas), 1 envio por rodada de 10 min, cota PRÓPRIA de 10 por dia, segunda a sábado de 9h às
  // 18h, claim solar_cadencia_sent:<telefone>:<n> por insert antes do envio. Cala com humano na conversa, supressão (PARAR), cliente que respondeu e linha que falou
  // com o telefone nas últimas 48 h. Mudo espera (carregarMudos como todo frio). Thiago e Diego não entram (follow-up deles é outro sistema).
  solar_cadencia: robo('frio_p5', ['services/io/solarCadenciaParados.ts'], {
    carimbos: [frio('solar_cadencia_sent:')], subprioridade: 3, maxBolhas: 1, respeitaPausa: true,
  }),
  bia_recuperacao: robo('frio_p5', ['services/agents/whatsapp/limpaproRecoveryService.ts'], {
    carimbos: [frio('limpapro_recovery:'), frio('limpapro_cupom_sent:'), frio('limpapro_fechamento_sent:'), frio('limpapro_grupo_sent:')],
    subprioridade: 3,
  }),
  avisos_pauta: robo('frio_p5', ['services/io/avisosTickService.ts', 'services/io/ioSend.ts'], {
    carimbos: [frio('aviso_sent:')], subprioridade: 4,
  }),
  // [04/11] Pós-venda da SolarDoc, "criou a senha e não fez a 1ª proposta" (solardoc/ativacaoPosVenda.ts): 1 bolha de até 900 da Giovanna, 1 por pessoa
  // (claim ativ_proposta_sent:<userId> por insert antes do envio), 2 dias ou mais depois do pagamento e até 30 dias, janela da Base, teto do frio com
  // robo, espaçamento a cada envio, 1 por tick. Junto com o ativ_senha, no máximo 2 proativas por pessoa no 1º mês.
  ativ_proposta: robo('frio_p5', ['services/solardoc/ativacaoPosVenda.ts'], {
    carimbos: [frio('ativ_proposta_sent:')], linha: 'solardoc', maxBolhas: 1, subprioridade: 5,
  }),
  // [09/11] Recepção de usuários novos da SolarDoc (solardoc/recepcaoNovoUsuario.ts): até 3 lembretes por conta nos 15 primeiros dias (20 h, 68 h e 164 h),
  // 1 bolha de até 900 sem link, 1 envio por rodada, claim recep_sent:<userId>:rN por insert antes do envio, portão da linha com robo, conversa da linha
  // SolarDoc lida antes e sonda automática (recep_sonda_ok) antes do 1º envio. RECEPCAO_OFF=1 desliga.
  solardoc_novo_usuario: robo('frio_p5', ['services/solardoc/recepcaoNovoUsuario.ts'], {
    carimbos: [frio('recep_sent:')], linha: 'solardoc', maxBolhas: 1, subprioridade: 5,
  }),
  // [04/11] Pedido de depoimento da SolarDoc (services/pesquisa/depoimentoWhatsApp.ts, outro executor): frio, 1 bolha, carimbo depo_sent:<userId>.
  depoimento_pedido: robo('frio_p5', ['services/pesquisa/depoimentoWhatsApp.ts'], {
    carimbos: [frio('depo_sent:')], maxBolhas: 1, subprioridade: 5,
  }),
  // Hoje 2 bolhas e 2 contatos por tick (carlaRetomada.ts:54); aqui 1 bolha.
  carla_retomada: robo('frio_p5', ['services/agents/sdr/carlaRetomada.ts'], { carimbos: [frio('carla_retomada:')], subprioridade: 5 }),
  // A Carla retomando quem tem conta e não paga (03/11/2026): 1 bolha de até 160 caracteres nas regras do texto (o registro do frio fica em
  // 900), 1 por pessoa para sempre, teto de 24 h (padrão 6, env RETOMADA_USUARIOS_DIA), janela da Base e posse da Carla antes do envio. Cede à agenda dentro da hora.
  carla_retomada_usuarios: robo('frio_p5', ['services/solardoc/retomadaUsuarios.ts'], { carimbos: [frio('usu_rec_sent:')], subprioridade: 5 }),
  // Fora do cron desde 03/11/2026 (a retomada da Carla entrou no lugar); as rotas respondem 410. O arquivo fica: os testes dependem dele.
  carla_sem_cnpj: robo('frio_p5', ['services/agents/whatsapp/carlaPlatformFollowupService.ts'], { carimbos: [carlaSent], linha: 'solardoc', subprioridade: 5 }),
  carla_inativo: robo('frio_p5', ['services/agents/whatsapp/carlaPlatformFollowupService.ts'], { carimbos: [carlaSent], linha: 'solardoc', subprioridade: 5 }),
  curso19: robo('frio_p5', ['services/agents/whatsapp/cursoEntradaBroadcast.ts'], { carimbos: [carlaSent], linha: 'solardoc', subprioridade: 5 }),
  confianca_whatsapp: robo('frio_p5', ['services/confiancaWhatsAppService.ts'], { carimbos: [carlaSent], linha: 'solardoc', subprioridade: 5 }),
  pesquisa_satisfacao: robo('frio_p5', ['services/pesquisaSatisfacao.ts'], { carimbos: [carlaSent], linha: 'solardoc', subprioridade: 5 }),
  whatsapp_followup: robo('frio_p5', ['services/agents/whatsapp/whatsappFollowupService.ts'], { linha: 'solardoc', subprioridade: 5 }),
  carla_cnpj_killer: robo('frio_p5', ['services/agents/whatsapp/carlaCnpjKillerQuestion.ts'], { linha: 'solardoc', subprioridade: 5 }),
  semente: robo('frio_p5', ['services/io/sementeSolarService.ts'], { carimbos: [frio('semente:')], subprioridade: 6 }),
  // Hoje carimba só a coluna convite_enviado_at: invisível ao teto (eletropostoIgConvite.ts:226).
  ep_ig_convite: robo('frio_p5', ['services/io/eletropostoIgConvite.ts'], { subprioridade: 6 }),
  // A ponte do eletroposto (21/12/2026): pergunta se pode passar o contato do consultor. Carimba `ep_ponte_sent:<card>:<n>` (conta no frio).
  ep_ponte: robo('frio_p5', ['services/io/eletropostoPonteConsultor.ts', 'services/io/eletropostoPonteRespostas.ts', 'services/io/eletropostoPonteQueixa.ts'], { carimbos: [frio('ep_ponte_sent:')], subprioridade: 6 }),
  // As rotas de lote passam pelo CHEFE como frio, sempre [crítica]. Sobrou a de
  // zapiAdmin, a da queda de 30/08: o /admin/io/send-text e os broadcasts do
  // admin.ts saíram na limpeza (bd7be8da), e o manual_lote_admin foi junto. É
  // também o robô de lote do manual_crm.
  zapi_admin_lote: robo('frio_p5', ['routes/zapiAdmin.ts'], { subprioridade: 6 }),
  // Status em vídeo da 5040 (14/10/2026, Automação como centro das redes, fase 1):
  // 1 vídeo por clique de gente da equipe, pelo zapiClient na instância 'io', sem
  // retry. Conta como 1 frio da linha (carimbo status_io_sent:), com teto próprio
  // de 3 por dia (1 na primeira semana e na rampa), 2 h entre status e a janela
  // do frio. Fica depois do lote manual: é o que menos urge no frio.
  status_5040: robo('frio_p5', ['services/gerador/redes/statusIo.ts'], {
    carimbos: [frio('status_io_sent:')], subprioridade: 7,
  }),
  // [05/11] Jornada, 7.8 e 7.9: aniversário do cliente e da usina, frio, sendFrio, portão do frio com robo, 1 por rodada,
  // atrasado até 2 dias e depois desiste, nunca retroativo.
  jornada_aniversario: robo('frio_p5', ['services/io/jornadaAniversario.ts'], {
    carimbos: [frio('jornada_pos_sent:')], maxBolhas: 1, subprioridade: 6,
  }),
});

/**
 * Robô sem registro: o CHEFE trata como frio, o lado conservador. Robô novo
 * nasce registrado aqui ou nasce frio.
 */
export const ROBO_DESCONHECIDO: MetaRobo = robo('frio_p5', [], { subprioridade: 9 });

export function metaDoRobo(nome: string): MetaRobo | null {
  return Object.prototype.hasOwnProperty.call(CLASSE_POR_ROBO, nome) ? CLASSE_POR_ROBO[nome]! : null;
}

/**
 * O pedido é de AGENDA? Robô de agenda cuja classe efetiva não caiu para frio
 * (o alerta de 10 min para lead e a remarcação para quem não conversa viram frio
 * e deixam de ser agenda). Ver o cabeçalho e MetaRobo.agenda.
 */
export function ehAgendaDoPedido(meta: MetaRobo, classe: Classe): boolean {
  return meta.agenda && !ehFria(classe);
}

/** Os robôs de agenda, pelo nome (o teste fixa a lista). */
export function robosDeAgenda(): string[] {
  return Object.entries(CLASSE_POR_ROBO).filter(([, r]) => r.agenda).map(([n]) => n).sort();
}

/** Prioridade fina: classe × 10 + subprioridade. Menor sai primeiro. */
export function prioridadeFina(classe: Classe, subprioridade = 1): number {
  return PRIORIDADE[classe] * 10 + subprioridade;
}

// ─────────────────────────────────────────────────────────────────────────────
// Canal Meta: inventário (o decidir desta fase cobre só o WhatsApp). Os números
// estão em REGRAS_META, no regulamento.
// ─────────────────────────────────────────────────────────────────────────────

export const ROBOS_META: Readonly<Record<string, { canal: 'instagram' | 'facebook'; arquivos: readonly string[] }>> = Object.freeze({
  ig_fila: { canal: 'instagram', arquivos: ['services/instagram/igEngine.ts'] },
  ig_prospeccao: { canal: 'instagram', arquivos: ['services/instagram/igEngine.ts', 'services/io/prospeccaoConversaIg.ts'] },
  fb_comentarios: { canal: 'facebook', arquivos: ['services/instagram/fbComentarios.ts'] },
  fb_inbox: { canal: 'facebook', arquivos: ['services/instagram/fbMensagens.ts'] },
  // Fase 1 das redes (14/10/2026): Reels publicados e respostas de gente a comentário,
  // um clique por item. Os números estão em REGRAS_REDES, no regulamento.
  ig_publicar: { canal: 'instagram', arquivos: ['services/gerador/redes/publicador.ts'] },
  fb_publicar: { canal: 'facebook', arquivos: ['services/gerador/redes/publicador.ts'] },
  ig_resposta_manual: { canal: 'instagram', arquivos: ['services/gerador/redes/respostas.ts'] },
  fb_resposta_manual: { canal: 'facebook', arquivos: ['services/gerador/redes/respostas.ts', 'services/instagram/fbComentarios.ts'] },
});

// ─────────────────────────────────────────────────────────────────────────────
// PREFIXOS DERIVADOS — a conta do lineThrottle.ts sai daqui na troca futura.
// O teste chefeClasses prova que são IGUAIS (como conjunto) aos de hoje.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Prefixos que o HEAD ainda conta, de robôs que já morreram ou estão na limpeza.
 * Todos no balde frio. Saem daqui JUNTO com a saída do lineThrottle, nunca antes:
 * tirar só daqui deixaria a conta nova mais frouxa que a de hoje.
 */
export const PREFIXOS_LEGADOS_FRIOS: readonly string[] = Object.freeze([
  'gerador_followup:',   // followup do Gerador: ninguém mais carimba
  'ep_repescagem_sent:', // repescagem do eletroposto: ninguém mais carimba
  'ep_convite_sent:',    // convite do grupo garantido: órfão desde antes
  'ep_grupo_frio:',      // grupo frio do eletroposto: ninguém mais carimba
  'ep_convinv_sent:',    // convite ao investidor: ninguém mais carimba
]);

function unicos(xs: readonly string[]): string[] {
  return [...new Set(xs)];
}

function carimbosVivos(opts: { solardocViaIo: boolean }): Carimbo[] {
  return Object.values(CLASSE_POR_ROBO)
    .flatMap(r => r.carimbos)
    .filter(c => !c.soComDesvio || opts.solardocViaIo);
}

/** Todos os prefixos da linha (o prefixosDaLinha do HEAD, lineThrottle.ts:176). */
export function prefixosDaLinhaDerivados(opts: { solardocViaIo: boolean }): string[] {
  return unicos([...carimbosVivos(opts).map(c => c.prefixo), ...PREFIXOS_LEGADOS_FRIOS]);
}

/** Os prefixos de agenda (o PREFIXOS_AGENDA do HEAD, lineThrottle.ts:206). */
export function prefixosAgendaDerivados(): string[] {
  return unicos(carimbosVivos({ solardocViaIo: true }).filter(c => c.contaHoje === 'agenda').map(c => c.prefixo));
}

/** Os prefixos do frio (o prefixosFrios do HEAD, lineThrottle.ts:215). */
export function prefixosFriosDerivados(opts: { solardocViaIo: boolean }): string[] {
  const agendaSet = new Set(prefixosAgendaDerivados());
  return prefixosDaLinhaDerivados(opts).filter(p => !agendaSet.has(p));
}

/** Balde que a CLASSE pediria. null = classe que o HEAD não conta (evento, reativo, aviso). */
export function baldeDaClasse(c: Classe): ContaHoje | null {
  if (c === 'frio_p5' || c === 'frio_receita_p4') return 'frio';
  if (c === 'transacional_agenda_p3' || c === 'lembrete_p1') return 'agenda';
  return null;
}

/**
 * Robôs cujo carimbo de hoje cai num balde diferente do que a classe pediria.
 * Cada um é uma dívida da migração: o teste fixa a lista pelo nome, para ela
 * só encolher de propósito.
 */
export function divergenciasDeCarimbo(): Array<{ robo: string; prefixo: string; contaHoje: ContaHoje; classe: Classe }> {
  const out: Array<{ robo: string; prefixo: string; contaHoje: ContaHoje; classe: Classe }> = [];
  for (const [nome, r] of Object.entries(CLASSE_POR_ROBO)) {
    for (const c of r.carimbos) {
      if (baldeDaClasse(r.classe) !== c.contaHoje) out.push({ robo: nome, prefixo: c.prefixo, contaHoje: c.contaHoje, classe: r.classe });
    }
  }
  return out;
}
