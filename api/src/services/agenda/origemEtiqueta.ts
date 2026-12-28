// ─────────────────────────────────────────────────────────────────────────────
// Etiqueta de ORIGEM do lead — deriva de `created_by` (+ `src`) do agendamento.
//
// REGRA EXPLÍCITA DO DONO: toda vez que criarmos um público/fonte novo, ele tem
// que GERAR uma etiqueta nova e o dashboard ATUALIZAR SOZINHO. Por isso a
// derivação é DINÂMICA: created_by conhecido cai no mapa abaixo; created_by
// desconhecido (que não é consultor nem vazio) vira a PRÓPRIA etiqueta
// (title-case). Assim um intake novo aparece no gráfico sem ninguém mexer aqui.
//
// Duas dimensões: PRODUTO (Solar | EP/Eletroposto) × CANAL (Tráfego = anúncio
// pago no Meta | Organic = automação do Instagram: comentário→DM→form/LP).
// Fora do produto×canal: Import (planilha/CRM antigo), Indicado (indicação),
// Manual (cadastro na mão pelo consultor).
// ─────────────────────────────────────────────────────────────────────────────

const norm = (v: unknown): string => (v ?? '').toString().trim().toLowerCase();

/**
 * O lead é de ELETROPOSTO? Casa pela palavra no `created_by`, não por lista —
 * é a mesma regra do repasse no banco (processar_repasses: `like '%eletroposto%'`)
 * e do CRM/Agenda no front (crmEhEletroposto / ehCardEletroposto).
 *
 * Por que família e não lista: as origens de EP já são três (lp_eletroposto,
 * manychat_eletroposto, prosp_eletroposto) e uma quarta nasce a cada canal novo.
 * Toda lista fixa que alguém esquecer de atualizar vira o mesmo buraco: a ficha
 * aparece na agenda com a etiqueta certa e fica FORA do fluxo do produto. Foi
 * exatamente o que aconteceu com a prospecção — reunião de eletroposto marcada,
 * e nenhum aviso de confirmação saiu porque o slug não estava na lista.
 */
export function ehOrigemEletroposto(createdBy: unknown): boolean {
  return norm(createdBy).includes('eletroposto');
}

/**
 * A origem dos cards criados EM LOTE pela rota `/cron/agenda-em-lote` (13/10/2026):
 * investidores frios que nunca marcaram reunião, postos na agenda do Thiago e do
 * Diego para eles chamarem um a um. Guarda a palavra "eletroposto" de propósito
 * (o card entra no quadro, no CRM e no repasse como qualquer outro de EP).
 */
export const ORIGEM_CADASTRO_EP = 'cadastro_eletroposto';

/**
 * O card é desta origem MUDA POR CONSTRUÇÃO? Verdadeiro = NENHUM robô manda
 * mensagem ao LEAD por causa dele, em NENHUM status: nem confirmação, lembrete,
 * régua do SIM, remarcação de "não atendeu", retorno ou follow-up.
 *
 * Por que em código e não só pela marca `ep_mudo:<id>`: a marca vale para UM
 * horário. Basta o consultor remarcar o card por outro caminho (ou o reagenda
 * automático mover o não atendido) para a marca deixar de casar e a régua voltar a
 * falar com gente que nunca marcou reunião nenhuma. Esta função não tem horário
 * nem status: é a origem que cala.
 *
 * Mensagem para a EQUIPE (aviso ao consultor, ping de card, alerta de 10 minutos)
 * NÃO passa por aqui e continua normal.
 */
export function ehCardSemAvisoAutomatico(createdBy: unknown): boolean {
  const o = norm(createdBy);
  return o === ORIGEM_CADASTRO_EP || o === ORIGEM_LISTA_IG_EP || o === ORIGEM_SAIU_EP;
}

/**
 * A origem do card que a lista de interesse do Instagram cria (solardoc.app/io/interesse, 19/11/2026): a pessoa escolheu
 * Eletroposto, deixou o contato e NÃO marcou reunião. Mudo como o lote (ehCardSemAvisoAutomatico), mas NÃO é lote: a Helena
 * só entra se o card não for atendido (ehCardDoLote, abaixo). Guarda a palavra "eletroposto" (quadro, CRM e repasse).
 */
export const ORIGEM_LISTA_IG_EP = 'lista_ig_eletroposto';

/**
 * A origem do card de quem respondeu o quiz do Eletroposto (/io/eletroposto), deixou o WhatsApp e SAIU SEM MARCAR horário
 * (tick `eletropostoSaiu.ts`, 09/12/2026). Mudo como a lista do Instagram (ehCardSemAvisoAutomatico): quem chama é o Thiago ou o Diego,
 * o cliente não recebe nenhuma mensagem e a régua não dispara. NÃO é lote. Guarda a palavra "eletroposto" (quadro, CRM e repasse).
 * A etiqueta sai do `src` do card, como a do `lp_eletroposto`: sem src = EP Tráfego, bio = EP Bio, ig/dm = EP Organic.
 */
export const ORIGEM_SAIU_EP = 'saiu_eletroposto';

/** O card é do LOTE (`cadastro_eletroposto`)? Só ele: a Helena reabre o `agendado` do lote em qualquer data (investidorAgentePuro). */
export function ehCardDoLote(createdBy: unknown): boolean {
  return norm(createdBy) === ORIGEM_CADASTRO_EP;
}

// created_by que já sabemos mapear. Os dois intakes de solar pago (Meta Lead Ads
// = `lead-meta`, e a LP com pixel = `lp_solar`) contam como Solar Tráfego.
const MAPA: Record<string, string> = {
  'lead-meta': 'Solar Tráfego',
  'leads-meta': 'Solar Tráfego',
  'lp_solar': 'Solar Tráfego',
  'manychat': 'Solar Organic',        // form /simular (link da DM do Instagram)
  'lp_eletroposto': 'EP Tráfego',     // LP/"site de agendamento" do eletroposto (anúncio)
  'ep-trafego': 'EP Tráfego',
  'manychat_eletroposto': 'EP Organic',
  'ep-organic': 'EP Organic',
  // Prospecção ATIVA — lista fria trabalhada 1 a 1 na tela /gerador/prospeccao.
  // Terceiro canal, ao lado de Tráfego e Organic: ninguém levantou a mão, o
  // consultor foi atrás. `prosp_eletroposto` guarda a palavra "eletroposto" de
  // propósito: o CRM casa card de EP por ela.
  'prosp_eletroposto': 'EP Prospec',
  // Convite ao investidor da base: follow-up ativo, marca na faixa dos quinze.
  'convite_investidor_eletroposto': 'EP Convite',
  // Reunião marcada pela Helena, a agente de investidores (10/10/2026). Guarda a
  // palavra "eletroposto": é por ela que a régua da agenda reconhece o card.
  'agente_eletroposto': 'EP Helena',
  // Agenda em lote dos investidores frios (13/10/2026). Espelha o gêmeo
  // dashboard/public/gerador/etiqueta.js.
  [ORIGEM_CADASTRO_EP]: 'EP Cadastro',
  // Lista de interesse do Instagram (19/11/2026): nasce sempre com src=ig, então a etiqueta já sai EP Organic antes do mapa.
  [ORIGEM_LISTA_IG_EP]: 'EP Organic',
  // Saiu sem marcar no quiz do eletroposto (09/12/2026): o src separa bio e organic antes do mapa; sem src é tráfego, como o lp_eletroposto.
  [ORIGEM_SAIU_EP]: 'EP Tráfego',
  'prosp_solar': 'Solar Prospec',
  'crm-bulk': 'Import',
  'import': 'Import',
  'indicacao': 'Indicado',
};

// Valores de ?src que marcam canal ORGÂNICO (veio da automação do IG). Quando o
// MESMO intake serve tráfego e organic (ex.: a LP do eletroposto recebe anúncio
// E o link da automação), o ?src=ig separa: sem src = tráfego; com src=ig = organic.
export const SRC_ORGANIC = new Set(['ig', 'instagram', 'organico', 'organic', 'dm']);
// Link fixo da bio (/io/interesse, 09/12/2026): o botão Eletroposto leva à LP com src=bio. No
// eletroposto ganha etiqueta própria ("EP Bio"), para medir a bio separada do tráfego e do resto
// do orgânico. No solar, a bio também aponta para o quiz do tráfego (lp_solar) e o card dele com src=bio
// ganha "Solar Bio"; as outras origens de solar (lead-meta, manychat...) seguem "Solar Organic".
export const SRC_BIO = 'bio';

/** O card veio do anúncio (tráfego pago)? Não vem se o src é de canal orgânico (ig, dm...) nem da bio. Vazio ou desconhecido = tráfego,
 *  a mesma regra de `etiquetaDeLead`. Serve às contas de custo por agendamento, que dividem o gasto do Meta só pelo que o anúncio trouxe. */
export function srcEhTrafego(src: unknown): boolean {
  const s = norm(src);
  return !SRC_ORGANIC.has(s) && s !== SRC_BIO;
}

function titleCase(s: string): string {
  return s
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

/**
 * Deriva a etiqueta de origem de UM lead.
 * @param createdBy  agendamentos.created_by
 * @param src        agendamentos.src (marcador de canal, tipo UTM; pode ser null)
 * @param consultores nomes de consultor (lower-case) que contam como "Manual"
 */
export function etiquetaDeLead(
  createdBy: unknown,
  src: unknown,
  consultores: Set<string>,
): string {
  const cb = norm(createdBy);
  const s = norm(src);

  // Vazio ou nome de consultor → cadastro manual.
  if (!cb) return 'Manual';
  if (consultores.has(cb)) return 'Manual';

  // Quiz do eletroposto com origem própria: anúncio do Google (src=google) e site institucional da NEXUS (src=site).
  // Vale também para quem saiu do quiz sem marcar: lead do Google não pode aparecer como tráfego do Meta.
  if ((cb === 'lp_eletroposto' || cb === ORIGEM_SAIU_EP) && s === 'google') return 'EP Google';
  if ((cb === 'lp_eletroposto' || cb === ORIGEM_SAIU_EP) && s === 'site') return 'EP Site';

  // Canal orgânico marcado via ?src flipa o PRODUTO pra Organic (mesmo intake
  // que serve os dois canais). Roda antes do mapa fixo de propósito.
  if (SRC_ORGANIC.has(s) || s === SRC_BIO) {
    if (cb.includes('eletroposto') || cb.startsWith('ep')) return s === SRC_BIO ? 'EP Bio' : 'EP Organic';
    if (s === SRC_BIO && cb.startsWith('lp_solar')) return 'Solar Bio';
    if (cb.includes('solar') || cb === 'lead-meta' || cb === 'manychat') return 'Solar Organic';
  }

  const conhecida = MAPA[cb];
  if (conhecida) return conhecida;

  // Público novo/desconhecido → vira a própria etiqueta (auto-gerada). É ISTO que
  // garante "público novo = etiqueta nova, sem mexer no código".
  return titleCase(cb);
}

// Ordem estável das etiquetas base (define ordem de empilhamento e cor no gráfico).
// Etiquetas desconhecidas/novas entram depois destas, em ordem alfabética.
export const ETIQUETAS_ORDEM: string[] = [
  // Agrupado por PRODUTO e, dentro dele, por canal (tráfego → organic → prospecção).
  // É a mesma leitura das cores: cada produto é uma família, cada canal um tom.
  'Solar Tráfego',
  'Solar Organic',
  'Solar Bio',
  'Solar Prospec',
  'EP Tráfego',
  'EP Organic',
  'EP Bio',
  'EP Google',
  'EP Site',
  'EP Prospec',
  'Indicado',
  'Import',
  'Manual',
];
