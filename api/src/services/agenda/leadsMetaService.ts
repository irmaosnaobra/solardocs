import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { cidadeParaGravar } from '../io/cidadeCanonica';
import { sendWhatsApp } from '../agents/zapiClient';
import { fichaSubstituiAviso } from '../agentes5040/chaves';
import {
  montarObservacaoSolar, organizarFicha, medirTemperatura,
  consumoDaFicha, consumoTipico,
  TIME_CONTA_ALTA, FILA_CONTA_ALTA, KWH_CORTE_TIME,
} from './leadSolarFicha';
import { candidatosPorKwh } from './divisaoSolar';
import { carregarBloqueados } from '../agents/whatsapp/silenciar';
import { ocupacaoDaFichaSolar, MARGEM_LEITURA_MS, GRADE_NOVO_LIGACAO, donoQueAindaAtendeSolar } from './solarRota';

// Telefone de cada consultor do rodízio (mesmo mapa que a Luma usa pra chamar consultor).
const TEL_CONSULTOR: Record<string, string> = {
  thiago: '34991360223',
  diego: '34991360172',
  nilce: '34991516846',
  giovanna: '34993396255',
};

// Puxa leads dos formulários (Lead Ads) da página "Irmãos na Obra" no Meta,
// roteia por tamanho de conta e cria um card na agenda pra cada lead.
//
// 24/10/2026: SÓ A NILCE ATENDE SOLAR. A FILA_CONTA_ALTA tem uma posição só
// (Nilce), então o rodízio abaixo cai sempre nela e o contador gira em vão. O
// texto que segue é o histórico de 23/09, quando o rodízio ainda tinha 3 nomes.
//
// 23/09/2026: a Nilce recebe TODOS. Lead acima de 1.200 kWh/mês entra no rodízio
// da conta alta, que é 50% dela, 25% do Thiago e 25% do Diego; abaixo do corte
// vai TODO pra ela, sem passar pelo rodízio (a regra e o porquê vivem em
// leadSolarFicha → KWH_CORTE_TIME e FILA_CONTA_ALTA). Lead pequeno não gira o
// contador, ele nem chega na fila.

const GRAPH = 'https://graph.facebook.com/v21.0';
const PAGE_ID = process.env.META_LEADS_PAGE_ID || '704395102766155';
const SU_TOKEN = process.env.META_SYSTEM_USER_TOKEN || '';

// Rodízio da conta alta. A Nilce ESTÁ aqui: desde 23/09/2026 ela leva metade dos
// leads acima do corte, além de todos os de baixo.
// A FILA, nao o time: a Nilce esta' nos dois times, entao a lista de membros tem
// 3 nomes e sortear por ela daria 1/3 pra cada um. A fila tem 4 posicoes e e'
// ela que carrega a proporcao 50/25/25.
export const CONSULTORES_RODIZIO = FILA_CONTA_ALTA;
const HORA_INI = 8;   // agenda abre 08:00
const HORA_FIM = 20;  // fecha 20:00

// Normaliza uma hora pra dentro do expediente [HORA_INI, HORA_FIM].
function clampHora(h: number): number {
  if (h < HORA_INI) return HORA_INI;
  if (h > HORA_FIM) return HORA_FIM;
  return h;
}

// Extrai a hora preferida (início da faixa) de qualquer formato de texto:
// "08 a 10", "Manhã (09h às 11h)", "Após 18", "13 a 15" → 8, 9, 18, 13
function horaDaFaixa(txt: string): number {
  if (!txt) return HORA_INI;
  const t = txt.toLowerCase();
  // "após 18" / "apos 18" sem outro número antes
  const m = t.match(/(\d{1,2})\s*h?/);
  if (m) {
    const h = parseInt(m[1], 10);
    if (h >= HORA_INI && h < HORA_FIM) return h;
    if (h < HORA_INI) return HORA_INI;
    if (h >= HORA_FIM) return HORA_FIM - 1;
  }
  if (t.includes('manh')) return 9;
  if (t.includes('tarde')) return 14;
  if (t.includes('noite') || t.includes('após') || t.includes('apos')) return 18;
  return HORA_INI;
}

// Extrai o FIM da faixa de horário (último número), pra decidir se a janela
// ainda está aberta hoje. "15h às 18h"→18, "08 a 10"→10, "13 a 15"→15.
// Faixa de número único / palavra-chave / vazia → fim do expediente (HORA_FIM),
// pq não há limite superior explícito do que o lead aceita.
function horaFimDaFaixa(txt: string): number {
  if (!txt) return HORA_FIM;
  const t = txt.toLowerCase();
  // todos os números do texto (em ordem) — o último é o fim da janela
  const nums = (t.match(/\d{1,2}/g) || []).map(n => parseInt(n, 10));
  if (nums.length >= 2) return clampHora(nums[nums.length - 1]);
  if (nums.length === 1) {
    // único número: "após 18" / "a partir das 13" → janela aberta até o fim
    if (t.includes('após') || t.includes('apos') || t.includes('partir')) return HORA_FIM;
    // "até as 11" → o número é o teto
    if (t.includes('até') || t.includes('ate')) return clampHora(nums[0]);
    // número solto (ex: "16") → faixa de ~1h a partir dele
    return clampHora(nums[0] + 1);
  }
  if (t.includes('manh')) return 12;
  if (t.includes('tarde')) return 18;
  if (t.includes('noite')) return HORA_FIM;
  return HORA_FIM;
}

interface FieldItem { name: string; values: string[]; }
interface RawLead {
  id: string;
  created_time: string;
  field_data: FieldItem[];
}

function fieldVal(fields: FieldItem[], ...names: string[]): string {
  for (const n of names) {
    const f = fields.find(x => x.name.toLowerCase() === n.toLowerCase());
    if (f && f.values && f.values[0]) return f.values[0];
  }
  return '';
}

// Busca um campo cujo nome CONTENHA qualquer um dos termos (pra nomes longos/variáveis)
function fieldContains(fields: FieldItem[], ...terms: string[]): string {
  for (const f of fields) {
    const nm = f.name.toLowerCase();
    if (terms.some(t => nm.includes(t.toLowerCase())) && f.values && f.values[0]) return f.values[0];
  }
  return '';
}

// Normaliza cidade do lead (texto livre) pra comparar com a área de atendimento.
// "Capelinha mg", "Rio Paranaíba zona rural" → "capelinha", "rio paranaiba"
function normalizarCidade(s: string): string {
  return (s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')   // tira acentos
    .toLowerCase()
    .replace(/\b(zona rural|zona urbana|mg|sp|go|minas gerais|sao paulo|goias)\b/g, '')
    .replace(/[^a-z\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// DDDs que são certeza de atendimento. Se o lead vier com cidade errada/abreviada
// ou fora da lista (ex: "Udi" = Uberlândia), o DDD garante o agendamento.
// 34 = Triângulo/Alto Paranaíba, 64 = Sudoeste de GO, 16 = Ribeirão Preto/Franca-SP.
const DDDS_AREA = new Set(['34', '64', '16']);

// Padroniza celular BR → 55 + DDD + 9 + 8 dígitos (13). Mantém como veio se não
// for celular reconhecível (fixo/curto). Mesma regra do front (agenda/CRM).
export function normalizeTelBR(raw: string): string {
  let d = (raw || '').replace(/\D/g, '');
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
  if (d.length === 11) return '55' + d;
  if (d.length === 10 && '6789'.includes(d[2])) return '55' + d.slice(0, 2) + '9' + d.slice(2);
  return (raw || '').replace(/\D/g, '');
}

// Extrai o DDD de um whatsapp brasileiro (só dígitos). Tolera com/sem 55.
// "553491949201" → "34"; "5564999413671" → "64"; "34999..." → "34"
function dddDoWhatsapp(whatsapp: string): string {
  const d = (whatsapp || '').replace(/[^\d]/g, '');
  if (d.startsWith('55') && d.length >= 4) return d.slice(2, 4);
  if (d.length >= 2) return d.slice(0, 2);
  return '';
}

// True se o lead está na área: cidade na tabela cidades_atendimento OU,
// quando a cidade vem errada/abreviada/fora da lista, DDD 34/64/16.
export async function dentroDaArea(cidade: string, whatsapp: string): Promise<boolean> {
  const norm = normalizarCidade(cidade);
  if (norm) {
    const { data } = await supabaseGerador
      .from('cidades_atendimento')
      .select('id')
      .eq('cidade_normalizada', norm)
      .limit(1);
    if (data && data.length > 0) return true;
  }
  // cidade não bateu (ou veio vazia) → DDD decide
  return DDDS_AREA.has(dddDoWhatsapp(whatsapp));
}

// ─────────────────────────────────────────────────────────────────────────────
// DONO do telefone — um cliente NUNCA pode aparecer sob 2 consultores.
// Antes de girar o rodízio, olha se esse telefone já tem um agendamento ATIVO
// (não-cancelado). Se tiver, o lead que volta fica com o MESMO consultor e o
// rodízio NÃO avança — só lead de fato novo consome uma vez do rodízio.
// Como uma transferência é um PATCH na própria linha (a agenda já move o card
// no lugar), o "dono" é sempre o vendedor do agendamento mais recente: depois de
// repassar, o lead que retorna gruda em quem recebeu, não no consultor original.
// Chave = DDD + últimos 8 dígitos (mesma do CRM: tolera o "9" do celular e o 55).
// ─────────────────────────────────────────────────────────────────────────────
function telkeyBR(raw: string): string | null {
  const dd = (raw || '').replace(/\D/g, '').replace(/^55/, '');
  if (dd.length < 10) return null;
  return dd.slice(0, 2) + dd.slice(-8);
}

export async function donoDoTelefone(whatsapp: string): Promise<string | null> {
  const alvo = telkeyBR(whatsapp);
  if (!alvo) return null;
  // PostgREST não normaliza telefone; filtra pelos últimos 8 dígitos (ilike com
  // curinga à esquerda) e confirma o DDD no código pra não cruzar clientes de
  // cidades diferentes que terminem igual.
  const { data, error } = await supabaseGerador
    .from('agendamentos')
    .select('vendedor_nome, cliente_telefone, quando')
    .neq('status', 'cancelado')
    .ilike('cliente_telefone', `%${alvo.slice(-8)}`)
    .order('quando', { ascending: false })
    .limit(20);
  if (error || !data) return null;
  for (const a of data as Array<{ vendedor_nome: string | null; cliente_telefone: string | null }>) {
    if (a.vendedor_nome && telkeyBR(a.cliente_telefone || '') === alvo) return a.vendedor_nome;
  }
  return null;
}

// Deriva o Page Access Token na hora (SU token é permanente; page token derivado não expira na prática)
async function getPageToken(): Promise<string> {
  const r = await fetch(`${GRAPH}/${PAGE_ID}?fields=access_token&access_token=${SU_TOKEN}`);
  const j = await r.json() as any;
  if (!j.access_token) throw new Error('Falha ao derivar page token: ' + JSON.stringify(j));
  return j.access_token as string;
}

async function listActiveForms(pageToken: string): Promise<string[]> {
  const r = await fetch(`${GRAPH}/${PAGE_ID}/leadgen_forms?fields=id,status&limit=100&access_token=${pageToken}`);
  const j = await r.json() as any;
  if (!j.data) return [];
  return j.data.filter((f: any) => f.status === 'ACTIVE').map((f: any) => f.id as string);
}

async function fetchLeadsSince(formId: string, pageToken: string, sinceUnix: number): Promise<RawLead[]> {
  const out: RawLead[] = [];
  let url = `${GRAPH}/${formId}/leads?fields=id,created_time,field_data&limit=100&filtering=[{"field":"time_created","operator":"GREATER_THAN","value":${sinceUnix}}]&access_token=${pageToken}`;
  // paginação defensiva (máx 5 páginas por run pra não estourar)
  for (let i = 0; i < 5 && url; i++) {
    const r = await fetch(url);
    const j = await r.json() as any;
    if (j.error) { logger.error('leads-meta', 'erro fetch leads', j.error); break; }
    if (Array.isArray(j.data)) out.push(...j.data);
    url = j.paging?.next || '';
  }
  return out;
}

// ===== Horário de São Paulo (-03:00) — servidor roda em UTC =====
// "Agora" em SP, decomposto em partes.
function nowSP() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false,
  }).formatToParts(new Date());
  const g = (t: string) => parts.find(p => p.type === t)?.value || '';
  let h = +g('hour'); if (h === 24) h = 0; // Intl pode devolver 24 à meia-noite
  return {
    y: +g('year'), m: +g('month'), d: +g('day'),
    h, min: +g('minute'),
    dow: ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(g('weekday')),
  };
}

// Date a partir de Y-M-D h:min interpretado como horário de SP (-03:00)
function spDate(y: number, m: number, d: number, h: number, min: number): Date {
  const p2 = (n: number) => String(n).padStart(2, '0');
  return new Date(`${y}-${p2(m)}-${p2(d)}T${p2(h)}:${p2(min)}:00-03:00`);
}

// Dia da semana (0=dom..6=sab) de uma data Y-M-D em SP
function dowSP(y: number, m: number, d: number): number {
  const wd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', weekday: 'short' })
    .format(spDate(y, m, d, 12, 0));
  return ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(wd);
}

// Avança um dia (lida com virada de mês/ano) usando UTC como aritmética segura
function proximoDia(y: number, m: number, d: number): { y: number; m: number; d: number } {
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + 1);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** Quanto tempo cada tipo de compromisso tira o consultor da agenda.
 *  A vistoria da LP solar é presencial: o sócio entra no carro e fica 1 hora na
 *  casa do lead. Apresentação de eletroposto é meia hora. O card daqui é ligação,
 *  e ocupa o passo da grade — 15 min, que é o que ele sempre valeu na prática
 *  (antes disto a checagem era timestamp exato, o mesmo efeito). */
const DUR_VISTORIA_MS = 60 * 60 * 1000;
const DUR_APRESENTACAO_MS = 30 * 60 * 1000;
const DUR_CARD_MS = 15 * 60 * 1000;
// 17/08: o primeiro contato do solar é LIGAÇÃO, não visita. Na agenda da Nilce
// isso muda o tamanho do bloco — 15 min, o passo da grade dela — enquanto o
// bloco de 1 hora dos sócios continua de pé: a grade encaixada de 17/08 foi
// desenhada com ele, e encolher aqui reabriria horário de eletroposto que o
// desenho reservou de propósito.
function duracaoDe(createdBy: string | null, consultor?: string): number {
  const c = String(createdBy || '');
  if (c === 'lp_solar') {
    return GRADE_ENCAIXADA.has(String(consultor || '').trim().toLowerCase())
      ? DUR_VISTORIA_MS : DUR_CARD_MS;
  }
  return c.includes('eletroposto') ? DUR_APRESENTACAO_MS : DUR_CARD_MS;
}

// Carrega ocupação (agendamentos + bloqueios) de um consultor, de agora em diante.
// A janela começa 1h antes de "agora": uma vistoria que já começou ainda ocupa a
// próxima meia hora, e sem esta folga ela sumiria da consulta.
async function carregarOcupacao(consultor: string, agoraIso: string) {
  // 07/10/2026: a visita do quiz solar começa antes do horário marcado (o sócio
  // sai da base) e pode passar de 3 horas. A margem cobre a manhã de rota inteira.
  const desde = new Date(new Date(agoraIso).getTime() - Math.max(DUR_VISTORIA_MS, MARGEM_LEITURA_MS)).toISOString();
  const [{ data: ags }, { data: blqs }] = await Promise.all([
    supabaseGerador.from('agendamentos')
      .select('quando,created_by,cidade,observacao').eq('vendedor_nome', consultor).neq('status', 'cancelado').gte('quando', desde),
    supabaseGerador.from('agenda_bloqueios')
      .select('inicio,fim').eq('vendedor_nome', consultor).gte('fim', agoraIso),
  ]);
  const ocupados = (ags || []).map((a: any) => {
    // Ficha da LP do solar: o bloco sai da régua única (solarRota.ts), a mesma
    // que a vitrine do eletroposto e os robôs usam. O resto segue como era.
    const bloco = ocupacaoDaFichaSolar({ ...a, vendedor_nome: consultor });
    return bloco
      ? { ini: bloco.ini, dur: bloco.fim - bloco.ini }
      : { ini: new Date(a.quando).getTime(), dur: duracaoDe(a.created_by, consultor) };
  });
  const bloqueios = (blqs || []).map((b: any) => ({ ini: new Date(b.inicio).getTime(), fim: new Date(b.fim).getTime() }));
  return { ocupados, bloqueios };
}

// Sobreposição de intervalos, não timestamp igual: o card ocupa [t, t+15min) e o
// que já existe ocupa [ini, ini+duração dele). Era comparação exata, e isso
// bastava enquanto tudo caía na mesma grade de 15 min; com a grade encaixada de
// 17/08 uma vistoria das 08:00 (que vai até as 09:00) deixaria passar o card das
// 08:30. Entre dois cards o resultado é idêntico ao de antes: 08:00 e 08:15 ainda
// cabem lado a lado — a capacidade da Nilce não mudou.
function slotDisponivel(
  t: number,
  agoraMs: number,
  occ: { ocupados: { ini: number; dur: number }[]; bloqueios: { ini: number; fim: number }[] },
): boolean {
  if (t < agoraMs) return false;
  if (occ.ocupados.some(o => o.ini < t + DUR_CARD_MS && t < o.ini + o.dur)) return false;
  if (occ.bloqueios.some(b => t >= b.ini && t < b.fim)) return false;
  return true;
}

// Em que horários cada consultor recebe card de lead SOLAR.
//
// 10/08: Thiago e Diego tinham a tarde inteira presa no eletroposto. O card daqui
// é agendamento de verdade na MESMA tabela que a LP do eletroposto lê pra fechar
// horário — um lead que respondeu "prefiro à tarde" virava um 14h no Thiago e
// comia capacidade de apresentação. A resposta foi cortar a tarde deles.
//
// 17/08: a tarde voltou ENCAIXADA. A LP do eletroposto vende de hora em hora
// (10:00, 11:00 e 13:00–18:00), então o card dos sócios mora nas meias-horas que
// sobram no meio, mais as duas primeiras horas da manhã, que o eletroposto não
// usa. É a lista fechada que o Thiago pediu — a mesma que a LP do solar oferece.
// Não é grade de 30 em 30: o 10:00 e o 11:00 estão fora de propósito.
//
// Nilce não tem eletroposto: segue a grade de 15 min no expediente inteiro. E vale
// só pra card SOLAR — card de ELETROPOSTO pode cair em qualquer horário do
// expediente, é o trabalho do turno deles.
const GRADE_ENCAIXADA = new Set(['thiago', 'diego']);
const MIN_NOVO_LIGACAO = GRADE_NOVO_LIGACAO.map(s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3)));
const SLOTS_SOCIOS_SOLAR = ['08:00', '08:30', '09:00', '09:30', '10:30', '11:30',
                            '13:30', '14:30', '15:30', '16:30', '17:30', '18:30']
  .map(s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3)));

function usaGradeEncaixada(consultor: string, produto: 'solar' | 'eletroposto'): boolean {
  return produto === 'solar' && GRADE_ENCAIXADA.has(String(consultor || '').trim().toLowerCase());
}

// Grade SOLAR de quem não está na encaixada (Nilce e Giovanna): desde 09/10/2026
// é a GRADE_NOVO_LIGACAO do solarRota.ts, 08:00 a 16:30 em :00 e :30. Antes era
// de 15 em 15 min até 16:45, e lead novo caía no :15/:45, que agora é do
// follow-up. Card de ELETROPOSTO continua indo até o fim do expediente.

// Minutos do dia que este consultor pode receber, na ordem em que são tentados.
function slotsDoDia(encaixada: boolean, horaIni: number, produto: 'solar' | 'eletroposto'): number[] {
  if (encaixada) return SLOTS_SOCIOS_SOLAR;
  // Cliente novo de solar da Nilce e da Giovanna (09/10/2026): só :00 e :30, das
  // 08:00 às 16:30. O :15 e o :45 são do follow-up (solarRota.ts, as duas faixas).
  if (produto === 'solar') return MIN_NOVO_LIGACAO.filter(t => t >= horaIni * 60);
  // Eletroposto de quem não está na grade encaixada: 15 em 15 min no expediente.
  const limite = HORA_FIM * 60 - 15;
  const out: number[] = [];
  for (let h = horaIni; h < HORA_FIM; h++)
    for (let min = 0; min < 60; min += 15) {
      const t = h * 60 + min;
      if (t <= limite) out.push(t);
    }
  return out;
}

// Slot livre pra um consultor FIXO. Respeita bloqueios/ocupação dele,
// achando outro horário livre se o pedido estiver indisponível.
//
// Quem está na grade encaixada IGNORA a faixa que o lead pediu (decisão do Thiago,
// 10/08: "mesmo que o cliente da minha vez e do Diego queira tarde ou noite,
// agenda no horário que eu tenho"). Então a busca começa às 08:00 do próprio dia,
// não na hora pedida: lead que chega 09h querendo "após as 18h" é chamado hoje às
// 09h30, e não amanhã. Slot que já passou é descartado pelo slotDisponivel, então
// começar às 08:00 nunca marca pra trás.
export async function slotLivreConsultor(
  consultor: string,
  base: { y: number; m: number; d: number; h: number },
  produto: 'solar' | 'eletroposto' = 'solar',
): Promise<Date> {
  return (await procurarSlotConsultor(consultor, base, produto)) ?? spDate(base.y, base.m, base.d, HORA_INI, 0);
}

/** Como `slotLivreConsultor`, mas devolve null quando não há horário livre nos 14 dias (a reserva do 08:00 de hoje não é horário livre). */
export async function procurarSlotConsultor(
  consultor: string,
  base: { y: number; m: number; d: number; h: number },
  produto: 'solar' | 'eletroposto' = 'solar',
): Promise<Date | null> {
  const agora = new Date();
  const occ = await carregarOcupacao(consultor, agora.toISOString());
  const encaixada = usaGradeEncaixada(consultor, produto);
  let { y, m, d } = base;
  for (let i = 0; i < 14; i++) {
    const dow = dowSP(y, m, d);
    if (dow !== 0 && dow !== 6) {
      const horaIni = i === 0 && !encaixada ? Math.max(HORA_INI, base.h) : HORA_INI;
      for (const min of slotsDoDia(encaixada, horaIni, produto)) {
        const slot = spDate(y, m, d, Math.floor(min / 60), min % 60);
        if (slotDisponivel(slot.getTime(), agora.getTime(), occ)) return slot;
      }
    }
    ({ y, m, d } = proximoDia(y, m, d));
  }
  return null;
}

/** O consultor do lead solar NOVO e o horário dele (23/11/2026): percorre a lista da divisão por conta de luz (quem está mais abaixo da
 *  fatia primeiro) e fica com o 1º que tem horário livre nos 14 dias; se nenhum tem, fica com o 1º da lista e a reserva de sempre. */
export async function consultorESlotDaLista(
  lista: readonly string[],
  base: { y: number; m: number; d: number; h: number },
): Promise<{ consultor: string; slot: Date }> {
  for (const c of lista) {
    const slot = await procurarSlotConsultor(c, base);
    if (slot) return { consultor: c, slot };
  }
  const primeiro = lista[0] ?? 'Nilce';
  return { consultor: primeiro, slot: await slotLivreConsultor(primeiro, base) };
}

// Data-base (dia + hora preferida) em SP a partir da faixa do lead.
//
// Regra: agenda DENTRO da janela pedida sempre que ela ainda estiver aberta hoje.
// O lead pode estar com o celular na mão — quanto antes contatar, melhor.
//   chegou 14h, faixa 15-18 → hoje, base 15h  (janela ainda não abriu)
//   chegou 16h, faixa 15-18 → hoje, base 16h  (no meio da janela → "já liga")
//   chegou 18:01, faixa 15-18 → amanhã, base 15h  (janela fechou)
// A precisão de minutos ("chegou 15:10 → marca 15:15") sai de graça do
// slotLivreConsultor, que pula slots já no passado na grade de 15min.
export function dataBaseDaFaixa(faixa: string): { y: number; m: number; d: number; h: number } {
  const horaIni = horaDaFaixa(faixa);
  const horaFim = horaFimDaFaixa(faixa);
  const n = nowSP();
  // janela ainda aberta hoje? (n.h < fim da faixa) → agenda hoje
  if (n.h < horaFim) {
    // base = início da faixa, ou agora se já estamos dentro dela
    return { y: n.y, m: n.m, d: n.d, h: Math.max(horaIni, n.h) };
  }
  // janela fechou hoje → amanhã no início da faixa
  const prox = proximoDia(n.y, n.m, n.d);
  return { ...prox, h: horaIni };
}

// A ficha (ordem fixa + temperatura) vive em leadSolarFicha — ver o porquê lá.
function montarObservacao(fields: FieldItem[]): string {
  return montarObservacaoSolar(fields as any).replace(/^\[Lead Instagram\]\n?/, '');
}

/** Avisa o consultor da vez no WhatsApp, com a ficha organizada e a temperatura. */
async function avisarConsultor(consultor: string, lead: {
  nome: string; whatsapp: string; cidade: string; quando: Date; fields: FieldItem[];
}, cardId: number | null = null): Promise<void> {
  // Com o interruptor `ficha` ligado quem avisa este consultor é a ficha (tarefa ficha_5040): um aviso só por lead.
  // Desligado, este aviso grava a marca aviso_antigo:<id> e a ficha pula o card.
  if (await fichaSubstituiAviso({ id: cardId, created_by: 'lead-meta', status: 'agendado' })) return;
  const numero = TEL_CONSULTOR[consultor.toLowerCase()];
  if (!numero) { logger.error('leads-meta-alerta', `sem telefone pro consultor ${consultor}`); return; }

  const t = medirTemperatura(lead.fields as any);
  const ficha = organizarFicha(lead.fields as any);
  // Sol = energia solar (o eletroposto usa ♻️): dá pra saber a linha e a
  // temperatura batendo o olho na notificação, sem abrir a mensagem.
  const SOL: Record<string, string> = { quente: '☀️☀️☀️', morno: '☀️☀️', frio: '☀️' };
  const NOME: Record<string, string> = { quente: '*LEAD QUENTE*', morno: '*Lead morno*', frio: '*Lead frio*' };
  const selo = `${SOL[t.nivel]} ${NOME[t.nivel]}`;
  const quando = lead.quando.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });

  const msg = [
    `*NOVO LEAD — ENERGIA SOLAR*`,
    selo,
    ...(t.porque.length ? [`_${t.porque.join(' · ')}_`] : []),
    ``,
    `*Contato em:* ${quando}`,
    ``,
    `*Cliente:* ${lead.nome}`,
    `*WhatsApp:* wa.me/${(lead.whatsapp || '').replace(/\D/g, '')}`,
    `*Cidade:* ${lead.cidade || '—'}`,
    ``,
    ...ficha.map(l => `*${l.rotulo}:* ${l.valor}`),
    ``,
    `_Veja no CRM: solardoc.app/gerador_`,
  ].join('\n');

  try {
    await sendWhatsApp(numero, msg, 'io');
    logger.info('leads-meta-alerta', `${consultor} avisado do lead ${lead.nome} (${t.nivel}, ${t.pontos}pts)`);
  } catch (err) {
    // Alerta é conveniência: o lead JÁ está no CRM. Falha aqui não derruba o sync.
    logger.error('leads-meta-alerta', `falha avisando ${consultor} do lead ${lead.nome}`, err);
  }
}

export async function syncLeadsMeta(): Promise<{ novos: number; agendados: number; erros: number }> {
  if (!SU_TOKEN) throw new Error('META_SYSTEM_USER_TOKEN ausente');
  let novos = 0, agendados = 0, erros = 0;

  // estado: cutoff + índice rodízio
  const { data: stateRows } = await supabaseGerador
    .from('leads_meta_state').select('*').eq('id', 1).limit(1);
  const state = stateRows && stateRows[0] ? stateRows[0] : { cutoff_time: new Date().toISOString(), rodizio_idx: 0 };
  const cutoffUnix = Math.floor(new Date(state.cutoff_time).getTime() / 1000);
  let rodizioIdx = state.rodizio_idx || 0;

  const pageToken = await getPageToken();
  const forms = await listActiveForms(pageToken);

  let maxCreated = cutoffUnix;

  // Junta os leads de TODOS os forms num array só e ordena por chegada
  // (created_time ascendente). Crítico pro rodízio: a Graph API devolve os
  // leads de cada form em ordem decrescente (mais novo 1º) e processamos um
  // form por vez — sem reordenar, o rodízio Thiago→Diego→Nilce é atribuído
  // fora da ordem de chegada e embaralha na tela. Ordena por epoch (não string).
  const todosLeads: Array<{ lead: RawLead; formId: string }> = [];
  for (const formId of forms) {
    const leads = await fetchLeadsSince(formId, pageToken, cutoffUnix);
    for (const lead of leads) todosLeads.push({ lead, formId });
  }
  todosLeads.sort(
    (a, b) => new Date(a.lead.created_time).getTime() - new Date(b.lead.created_time).getTime(),
  );

  {
    // UMA leitura pra sincronizacao inteira, nao um select por lead.
    const bloqueado = await carregarBloqueados();
    for (const { lead, formId } of todosLeads) {
      try {
        const createdUnix = Math.floor(new Date(lead.created_time).getTime() / 1000);
        if (createdUnix > maxCreated) maxCreated = createdUnix;

        // já existe?
        const { data: existe } = await supabaseGerador
          .from('leads_meta').select('lead_id').eq('lead_id', lead.id).limit(1);
        if (existe && existe.length > 0) continue;

        const fields = lead.field_data || [];
        const nome = fieldVal(fields, 'first_name', 'full_name') || 'Lead Instagram';
        const whatsapp = normalizeTelBR(fieldVal(fields, 'whatsapp_number', 'phone_number'));
        const email = fieldVal(fields, 'email');
        const cidade = fieldVal(fields, 'city');
        const faixa = fieldContains(fields, 'horário', 'horario', 'hoario');

        // FORA DO PADRAO: lead pago REENTRA sozinho. Quem foi bloqueado e
        // preencher o anuncio de novo nasceria ficha, e o consultor seria avisado.
        // Esta e a maior porta do sistema: 577 das 1.230 fichas vieram por aqui.
        //
        // Conta como fora de area de proposito, pra nao gastar o rodizio de
        // consultor com uma ficha que nao vai existir.
        const naArea = !bloqueado(whatsapp) && await dentroDaArea(cidade, whatsapp);
        const obs = montarObservacaoSolar(fields);

        let agendadoId: number | null = null;
        let consultor: string | null = null;

        if (naArea) {
          // Cliente que JÁ tem dono fica com ele — não vira duplicado sob outro
          // consultor e não gasta uma vez do rodízio. Só lead realmente novo gira.
          // Dono anterior Giovanna vale como sem dono (24/10/2026): cai na Nilce,
          // como no quiz. Thiago, Diego e Nilce seguem valendo.
          const dono = donoQueAindaAtendeSolar(await donoDoTelefone(whatsapp));
          if (dono) {
            consultor = dono;
          }
          const base = dataBaseDaFaixa(faixa);
          let slot: Date;
          if (consultor) {
            slot = await slotLivreConsultor(consultor, base);
          } else {
            // Lead NOVO: a divisão por conta de luz. O consumo do formulário vem em kWh e é convertido pela tarifa para
            // reais (abaixo de R$ 400: Giovanna; de R$ 400 a R$ 800 (ou sem valor legível): Nilce 80 e Giovanna 20; de R$ 800 a R$ 1.200: Thiago 30, Nilce 40 e Diego 30; de R$ 1.200 a R$ 2.000: Thiago 40, Nilce 20 e Diego 40; acima de R$ 2.000: Thiago 50 e Diego 50 (24/12/2026)). `reservar` já conta a escolha, para o lote do mesmo sync não cair todo na mesma pessoa. Quem está mais abaixo da fatia
            // vem primeiro; se ele não tem horário nos 14 dias, o card cai no próximo da lista. `rodizio_idx` não manda mais no solar.
            const lista = await candidatosPorKwh(consumoDaFicha(fields), { reservar: true });
            ({ consultor, slot } = await consultorESlotDaLista(lista, base));
          }

          const { data: agIns, error: agErr } = await supabaseGerador
            .from('agendamentos')
            .insert({
              vendedor_nome: consultor,
              quando: slot.toISOString(),
              cliente_nome: nome,
              cliente_telefone: whatsapp,
              cidade: cidadeParaGravar(cidade, whatsapp),
              observacao: obs,   // ficha já vem pronta e em ordem fixa (leadSolarFicha)
              status: 'agendado',
              created_by: 'lead-meta',
            })
            .select('id')
            .single();

          agendadoId = agErr ? null : (agIns as any)?.id ?? null;
          if (agErr) { logger.error('leads-meta', 'erro criar agendamento', agErr); erros++; }
          else {
            agendados++;
            // Avisa o consultor da vez. Fire-and-forget: o lead já está no CRM,
            // um WhatsApp que falha não pode derrubar o sync dos outros leads.
            void avisarConsultor(consultor, {
              nome, whatsapp, cidade, quando: slot, fields,
            }, agendadoId);
          }
          // confirmação no WhatsApp: não sai daqui. O cron que mandava
          // (lembretesAgenda) ficou mudo desde 28/07 e foi apagado em 05/10/2026;
          // o recibo do cadastro pro cliente é do solarBoasVindas.
        }
        // fora da área: não agenda, não consome rodízio — só registra com fora_area=true

        // grava lead
        await supabaseGerador.from('leads_meta').insert({
          lead_id: lead.id,
          form_id: formId,
          created_time: lead.created_time,
          nome, whatsapp, email, cidade: cidade ? cidadeParaGravar(cidade, whatsapp) : cidade,
          field_data: fields,
          agendado_id: agendadoId,
          consultor,
          fora_area: !naArea,
        });
        novos++;
      } catch (e) {
        logger.error('leads-meta', 'erro processar lead', e);
        erros++;
      }
    }
  }

  // atualiza estado: cutoff = lead mais novo processado; rodízio persistido
  await supabaseGerador.from('leads_meta_state').update({
    cutoff_time: new Date(maxCreated * 1000).toISOString(),
    rodizio_idx: rodizioIdx,
    updated_at: new Date().toISOString(),
  }).eq('id', 1);

  logger.info('leads-meta', `sync: ${novos} novos, ${agendados} agendados, ${erros} erros`);
  return { novos, agendados, erros };
}

// One-shot: realinha agendamentos de leads antigos pro horário SP correto.
// Recalcula o slot a partir da faixa de horário salva em leads_meta.field_data.
// NÃO reenvia WhatsApp. Roda via endpoint protegido.
export async function realinharAgendamentosLeadMeta(): Promise<{ realinhados: number; erros: number }> {
  let realinhados = 0, erros = 0;
  // leads que viraram card (agendado_id não nulo)
  const { data: leads } = await supabaseGerador
    .from('leads_meta')
    .select('agendado_id, consultor, field_data')
    .not('agendado_id', 'is', null)
    // O quiz solar escolhe o horário com o cliente: realinhar pela "faixa de
    // horário" do formulário moveria a visita que ele marcou.
    // (`neq` sozinho jogaria fora também quem tem form_id nulo.)
    .or('form_id.is.null,form_id.neq.quiz_solar');
  if (!leads) return { realinhados: 0, erros: 0 };

  for (const lead of leads as any[]) {
    try {
      const fields = (lead.field_data || []) as FieldItem[];
      const faixa = fieldContains(fields, 'horário', 'horario', 'hoario');
      const consultor = lead.consultor || CONSULTORES_RODIZIO[0];
      const base = dataBaseDaFaixa(faixa);
      const slot = await slotLivreConsultor(consultor, base);
      const { error } = await supabaseGerador
        .from('agendamentos')
        .update({ quando: slot.toISOString() })
        .eq('id', lead.agendado_id)
        .neq('status', 'cancelado');
      if (error) { erros++; logger.error('leads-meta', 'erro realinhar', error); }
      else realinhados++;
    } catch (e) {
      erros++;
      logger.error('leads-meta', 'erro realinhar lead', e);
    }
  }
  logger.info('leads-meta', `realinhamento: ${realinhados} ok, ${erros} erros`);
  return { realinhados, erros };
}
