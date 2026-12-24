// ─────────────────────────────────────────────────────────────────────────────
// A RÉGUA DO QUIZ SOLAR (07/10/2026)
//
// Pedido do Thiago: o quiz do eletroposto aplicado ao solar, com vistoria
// presencial para projeto acima de 1.000 kWh até 150 km. Ordem do mesmo dia,
// depois de ver o desenho: "de início todas as presenciais serão acima de
// 1.000 kWh, depois vamos ver como vai ficar". Por isso Uberlândia, que no
// desenho tinha vistoria em qualquer conta, começa na regra geral e a lista
// CIDADES_VISITA_SEMPRE nasce vazia.
//
// REGRAS DE 08/10/2026 (ordem do Thiago, substitui a do dia 07):
//   "Até 300 kWh para Giovanna; de 300 a 1.000 Nilce; visitas todas acima de
//    1.000 com Diego; atendimentos acima de 1.000 sem visita Thiago." E: "temos
//    que selecionar todos por ponto de 0 a 100 conforme as respostas, e a visita
//    presencial será para acima de 90 pontos; queremos que chegue apenas quem
//    realmente quer fechar negócio; a lista de curiosos e demais vai sendo
//    separada para um futuro atendimento."
//
// Cinco caminhos, decididos ANTES da agenda pela pontuação, pela conta e pela
// cidade:
//   · curioso    abaixo de 40 pontos: sem agenda, vai para a lista
//   · vistoria   acima de 1.000 kWh, acima de 90 pontos e até 150 km de
//                estrada de Uberlândia: visita do Diego
//   · video      acima de 1.000 kWh sem visita: atendimento do Thiago
//   · ligacao    300 a 1.000 kWh com a Nilce; até 300 kWh com a Giovanna
//   (integrador sai da página antes de chegar aqui e nunca agenda)
//
// A PONTUAÇÃO mede vontade de fechar, não tamanho (o tamanho já decide o dono).
// Os pesos saíram dos 599 leads do formulário com todas as respostas (20/05 a
// 07/10): o prazo é o que mais separa (quem quer "para já" chegou a orçamento
// 2,6 vezes mais que quem pesquisa), depois quem decide e como paga. Acima de 90
// pontos, 13,2% chegaram a orçamento; de 30 a 49, 6,9%.
//
// Este arquivo é PURO: não lê banco. A rota da LP, a vitrine do eletroposto, o
// formulário do Meta e a régua de vagas dos robôs perguntam para ele.
// ─────────────────────────────────────────────────────────────────────────────

import { TARIFA_KWH } from './leadSolarFicha';

/** Acima disto o projeto é grande: visita do Diego ou atendimento do Thiago.
 *  NÃO é o KWH_CORTE_TIME (1.200), que continua mandando só no rodízio do
 *  formulário do Meta. São perguntas diferentes: lá "de quem é a vez", aqui
 *  "vale a viagem". */
export const KWH_VISITA = 1000;
/** Até isto a conta é da Giovanna; acima, até KWH_VISITA, da Nilce. */
export const KWH_GIOVANNA = 300;
/** Visita só ACIMA disto (0 a 100). */
export const PONTOS_VISITA = 90;
/** Abaixo disto é curioso: não ganha agenda, vai para a lista. Medido nos 599
 *  leads: abaixo de 40 ficam 12% deles e 4 dos 49 orçamentos, nenhuma venda.
 *  Abaixo de 50 seriam 26% dos leads, 11 orçamentos e 1 venda. */
export const PONTOS_CURIOSO = 40;

/** Quem atende cada faixa. Todas as visitas são do Diego. */
export const QUEM = { pequena: 'Giovanna', media: 'Nilce', visita: 'Diego', grande: 'Thiago' } as const;

/** A Nilce: a dona de todo o solar de 24/10 a 23/11/2026, e hoje a reserva: o kill-switch `SOLAR_DIVISAO_OFF=1` e
 *  qualquer lugar que não consiga ler o banco caem nela. */
export const DONA_SOLAR = 'Nilce';

/** O início da divisão: a contagem do déficit só olha cards de DEPOIS dele (o 1º lead que chega com a divisão no ar). Desde 24/10 todo card
 *  solar é da Nilce, e contar esse passado faria ela estrear a divisão sem receber lead por semanas. A env `SOLAR_DIVISAO_INICIO` (ISO)
 *  sobrescreve. VALOR PROVISÓRIO (24/11/2026 00:00 em Brasília): trocar pelo horário exato da entrada no ar antes do commit. */
export const SOLAR_DIVISAO_INICIO: string = process.env.SOLAR_DIVISAO_INICIO || '2026-11-24T03:58:00.000Z';
/** Início antigo da contagem do grupo alto (03/12/2026, 00:00 em Brasília). SEM USO na regra desde 18/12/2026: o início do alto (e do meio) passou a ser o
 *  `SOLAR_DIVISAO_INICIO_800` e, desde 24/12/2026, o `SOLAR_DIVISAO_INICIO_2412`. O export continua porque testes e `divisaoSolar.ts` ainda o reexportam. A env `SOLAR_DIVISAO_INICIO_ALTO` não manda mais. */
export const SOLAR_DIVISAO_INICIO_ALTO: string = process.env.SOLAR_DIVISAO_INICIO_ALTO || '2026-12-03T03:00:00.000Z';
/** SEM USO na regra desde 24/12/2026 (vale o `SOLAR_DIVISAO_INICIO_2412`). Era o início da contagem do meio e do alto (18/12/2026, 08:00 em Brasília): Thiago 70 e Nilce 30 recomeçam do zero, para o Thiago não "compensar" o que a Nilce
 *  recebeu de 17/12 para cá (regra temporária do #244). Card dos dois grupos criado antes não conta. A env `SOLAR_DIVISAO_INICIO_800` sobrescreve. */
export const SOLAR_DIVISAO_INICIO_800: string = process.env.SOLAR_DIVISAO_INICIO_800 || '2026-12-18T11:20:00.000Z';

/** Início da contagem de TODOS os 5 grupos (24/12/2026, 14:00 em Brasília): a divisão nova (tabela de 24/12) recomeça do zero, para quem recebeu mais na regra
 *  anterior não ser "compensado" nem punido. Card de qualquer grupo criado antes não conta. Env NOVA de propósito (`SOLAR_DIVISAO_INICIO_2412`): não herda um
 *  `SOLAR_DIVISAO_INICIO_800` que esteja definido na Vercel. */
export const SOLAR_DIVISAO_INICIO_2412: string = process.env.SOLAR_DIVISAO_INICIO_2412 || '2026-12-24T17:00:00Z';

// ── A DIVISÃO DOS LEADS SOLARES POR CONTA DE LUZ (decisão do dono de 24/12/2026, que substitui a de 18/12; antes, a de 16/12) ───
// Pelo valor da conta em REAIS, cinco grupos. Giovanna sozinha abaixo de R$ 400; daí para cima, rodízio por déficit entre os membros do grupo. Esta tabela é a
// fonte única: quiz, Meta Lead Ads, ManyChat, indicação, fila da conta baixa, lista IG, Duda e GET /agenda leem dela.
//   · ate400:    abaixo de R$ 400                            → Giovanna 100%, reserva Nilce
//   · 400_800:   de R$ 400 a R$ 800 (exclusive)              → Nilce 80% e Giovanna 20%. É também o grupo SEM valor legível da conta.
//   · 800_1200:  de R$ 800 a R$ 1.200 (exclusive)            → Thiago 30%, Nilce 40% e Diego 30%
//   · 1200_2000: de R$ 1.200 a R$ 2.000 (inclusive)          → Thiago 40%, Nilce 20% e Diego 40%
//   · alto:      acima de R$ 2.000                           → Thiago 50% e Diego 50%, reserva Nilce
// Antes (24/12/2026): ate400 Giovanna 100; 400_800 Nilce 100; meio (R$ 800 a R$ 2.000) e alto Thiago 70 / Nilce 30, sem Diego (18/12). Antes (03/12): menor Nilce 50 e
// Giovanna 50; meio só Nilce; alto Thiago 50 e Diego 50.
// A reserva existe porque a agenda do Thiago e do Diego é limitada (`GRADE_SOCIOS_SOLAR`) e o lead não pode ficar sem dono: ela vai no FIM da lista e só atende quando o
// dono da faixa não tem horário. Só o ate400 e o alto têm reserva (Nilce); nos três do meio todos os atendentes já são membros e a Giovanna NÃO é reserva acima de R$ 800.
// Cortes: R$ 400 (cerca de 381 kWh na tarifa de R$ 1,05), R$ 800 (cerca de 760 kWh), R$ 1.200 (cerca de 1.143 kWh) e R$ 2.000 (cerca de 1.904 kWh).
// A contagem de TODOS os grupos começa em `SOLAR_DIVISAO_INICIO_2412`. Aqui mora a parte PURA (tabela, grupo pela conta, ordem por déficit). A contagem no banco e o
// cache moram em `divisaoSolar.ts`. A ordem dos nomes na tabela é o desempate.
export const GRUPOS_SOLAR = {
  ate400: { Giovanna: 100 },
  '400_800': { Nilce: 80, Giovanna: 20 },
  '800_1200': { Thiago: 30, Nilce: 40, Diego: 30 },
  '1200_2000': { Thiago: 40, Nilce: 20, Diego: 40 },
  alto: { Thiago: 50, Diego: 50 },
} as const;
export type GrupoSolar = keyof typeof GRUPOS_SOLAR;
/** O grupo de quem não tem a conta legível: o 400_800 (Nilce 80 / Giovanna 20). */
export const GRUPO_SEM_CONTA: GrupoSolar = '400_800';
/** A partir de R$ 400, inclusive: 400_800. Abaixo: ate400. */
export const CORTE_ATE400_REAIS = 400;
/** A partir de R$ 800, inclusive: 800_1200. */
export const CORTE_GRUPO_REAIS = 800;
/** A partir de R$ 1.200, inclusive: 1200_2000 (desde 24/12/2026). */
export const CORTE_1200_REAIS = 1200;
/** ACIMA de R$ 2.000: alto; R$ 2.000 exatos é do 1200_2000. */
export const CORTE_ALTO_REAIS = 2000;
/** O corte do alto em kWh pela tarifa (1904). */
export const KWH_CORTE_ALTO = Math.floor(CORTE_ALTO_REAIS / TARIFA_KWH);
/** Quem pode ser dono de lead solar (a união dos grupos). O Diego voltou aos grupos em 24/12/2026. */
export const DONOS_DE_SOLAR: readonly string[] = ['Nilce', 'Giovanna', 'Thiago', 'Diego'];
/** Quem atende o grupo quando o dono da faixa não tem horário (`null` = sem reserva: todos os atendentes já são membros). Vai no FIM da lista e nunca entra no déficit. */
export const RESERVA_DO_GRUPO: Readonly<Record<GrupoSolar, string | null>> = {
  ate400: DONA_SOLAR, '400_800': null, '800_1200': null, '1200_2000': null, alto: DONA_SOLAR,
};
/** O início da contagem de cada grupo: os cinco recomeçam em `SOLAR_DIVISAO_INICIO_2412` (24/12/2026). Card de qualquer grupo criado antes não conta. */
export const INICIO_DO_GRUPO: Readonly<Partial<Record<GrupoSolar, string>>> = {
  ate400: SOLAR_DIVISAO_INICIO_2412, '400_800': SOLAR_DIVISAO_INICIO_2412, '800_1200': SOLAR_DIVISAO_INICIO_2412,
  '1200_2000': SOLAR_DIVISAO_INICIO_2412, alto: SOLAR_DIVISAO_INICIO_2412,
};
/** Como cada grupo aparece no texto. */
export const ROTULO_GRUPO_SOLAR: Readonly<Record<GrupoSolar, string>> = {
  ate400: 'abaixo de R$ 400',
  '400_800': 'de R$ 400 a R$ 800',
  '800_1200': 'de R$ 800 a R$ 1.200',
  '1200_2000': 'de R$ 1.200 a R$ 2.000',
  alto: 'acima de R$ 2.000',
};
/** A lista com a reserva do grupo: a reserva vai no FIM da lista e nunca entra no déficit. */
export function comReserva(g: GrupoSolar, lista: readonly string[]): string[] {
  const r = RESERVA_DO_GRUPO[g];
  return r && !lista.includes(r) ? [...lista, r] : [...lista];
}

/** `SOLAR_DIVISAO_OFF=1`: o freio. Volta a ser só a Nilce, sem deploy de código. Lê o env na hora da chamada. */
export const divisaoSolarDesligada = (): boolean => (process.env.SOLAR_DIVISAO_OFF || '').trim() === '1';

/** kWh em reais pela tarifa, com os centavos arredondados: R$ 800 ida e volta pela tarifa dá 800,0000000001 ou 799,99999999, e os cortes são
 *  "800 ou mais" e "acima de 2.000". */
export const reaisDoKwh = (kwh: number): number => Math.round(kwh * TARIFA_KWH * 100) / 100;

/** O grupo pela conta em reais. Sem valor legível (`null`/`NaN`/0/negativo): o grupo 400_800 (Nilce 80 / Giovanna 20). */
export function grupoDaConta(reais: number | null | undefined): GrupoSolar {
  if (typeof reais !== 'number' || !Number.isFinite(reais) || reais <= 0) return GRUPO_SEM_CONTA;
  if (reais < CORTE_ATE400_REAIS) return 'ate400';
  if (reais < CORTE_GRUPO_REAIS) return '400_800';
  if (reais < CORTE_1200_REAIS) return '800_1200';
  return reais > CORTE_ALTO_REAIS ? 'alto' : '1200_2000';
}
/** O grupo de uma faixa do quiz e da bio (`ate400`, `400_800`, `800_1200`, `1200_2000`, `2000_mais` ou as legadas, pelo valor típico). */
export function grupoDaFaixaConta(v: unknown): GrupoSolar {
  return grupoDaConta(acharFaixaConta(v)?.reais ?? null);
}
/** Os nomes do grupo, na ordem da tabela. */
export const membrosDoGrupo = (g: GrupoSolar): string[] => Object.keys(GRUPOS_SOLAR[g]);
/** A fatia (0 a 100) de uma pessoa no grupo. */
export const fatiaNoGrupo = (g: GrupoSolar, nome: string): number =>
  (GRUPOS_SOLAR[g] as Record<string, number>)[nome] ?? 0;

/** A lista de candidatos SEM olhar o banco: os membros na ordem da tabela (mais a reserva do grupo), ou só a Nilce com o freio ligado. */
export function candidatosPadrao(g: GrupoSolar): string[] {
  return divisaoSolarDesligada() ? [DONA_SOLAR] : comReserva(g, membrosDoGrupo(g));
}

/** Ordena os membros do grupo por DÉFICIT: quem está mais abaixo da fatia vem primeiro. `contagem` é quantos cards cada um
 *  recebeu no grupo na janela. Déficit = fatia% do total menos o que a pessoa já tem. Empate: ordem da tabela. Pura. */
export function ordenarPorDeficit(g: GrupoSolar, contagem: Readonly<Record<string, number>>): string[] {
  const nomes = membrosDoGrupo(g);
  const total = nomes.reduce((s, n) => s + (contagem[n] ?? 0), 0);
  return nomes
    .map((nome, i) => ({ nome, i, deficit: (fatiaNoGrupo(g, nome) / 100) * total - (contagem[nome] ?? 0) }))
    .sort((a, b) => b.deficit - a.deficit || a.i - b.i)
    .map(x => x.nome);
}

/** Quem atende pela conta, sem olhar pontuação e sem olhar o banco: é quem a agente chama quando um curioso pede gente
 *  (o curioso não tem horário, mas tem dono). Devolve o 1º da tabela do grupo (a Giovanna no ate400, a Nilce no 400_800 e o Thiago nos outros três, que o têm primeiro na tabela). Quem escolhe de verdade,
 *  por déficit, é `divisaoSolar.candidatosPorKwh`. */
export function donoDaFaixa(kwh: number | null): string {
  return candidatosPadrao(grupoDaConta(kwh === null ? null : reaisDoKwh(kwh)))[0];
}

/** Quilômetros de ESTRADA contados de Uberlândia, a base do Diego, que faz
 *  todas as visitas. */
export const RAIO_VISITA_KM = 150;

/** A marca na primeira linha da ficha. É por ela que o servidor reconhece uma
 *  ficha do quiz sem precisar de coluna nova: `created_by` continua `lp_solar`
 *  porque duração da agenda, boas-vindas, alerta, etiqueta e painel já leem
 *  esse texto, e trocar o slug tiraria a ficha de todos eles. */
export const MARCA_QUIZ = 'LP SOLAR QUIZ';

/** O card do lead que deixou o WhatsApp e saiu do quiz sem marcar (27/10/2026): nasce pelo tick `solar_quiz_avisos`, não pelo clique do cliente.
 *  A 1ª linha é `LP SOLAR QUIZ · SAIU SEM MARCAR · <tipo> · LIGAÇÃO` (fala) ou `... · MUDO · LIGAÇÃO`. MUDO não recebe bom dia nem "oi" de 5 min. */
export const MARCA_SAIU = `${MARCA_QUIZ} · SAIU SEM MARCAR`;
const primeiraLinhaDe = (obs: unknown): string => String(obs ?? '').split('\n')[0].toUpperCase();
export const ehCardSaiu = (obs: unknown): boolean => primeiraLinhaDe(obs).startsWith(MARCA_SAIU);
/** O claim da 1ª mensagem ao cliente que saiu sem marcar: `solar_quiz_1o:<lead>` (system_state). Quem ganha fala (a abertura do card OU o "não marcou" do tick antigo da Duda); o outro cala. */
export const CHAVE_PRIMEIRO_CONTATO = 'solar_quiz_1o:';
/**
 * A observação do card SAIU SEM MARCAR com a 1ª linha NORMAL do quiz (`LP SOLAR QUIZ · <tipo> · LIGAÇÃO`), sem SAIU SEM MARCAR e sem MUDO; o resto da
 * observação fica igual. O tipo vem da 1ª linha (card que fala) ou da linha `Onde:` (card MUDO). Não é card SAIU: devolve a observação como veio.
 * O caminhoDaFicha continua lendo 'ligacao' (a linha não traz VISTORIA, ATENDIMENTO nem VIDEO).
 */
export function semMarcaSaiu(obs: unknown): string {
  const texto = String(obs ?? '');
  const linhas = texto.split('\n');
  if (!primeiraLinhaDe(texto).startsWith(MARCA_SAIU)) return texto;
  let tipo = linhas[0].split(' · ')[2] ?? '';
  if (!tipo || tipo.toUpperCase() === 'MUDO' || tipo.toUpperCase().startsWith('LIGA')) {
    const onde = linhas.slice(1).find(l => /^Onde:\s*/i.test(l));
    tipo = onde ? onde.replace(/^Onde:\s*/i, '').trim() : 'Imóvel';
  }
  // 30/10/2026: quem tira a marca SAIU é a Duda (remarcar_horario, ligar_agora, tirarMarcaSaiuDoCard). O card passa a levar a linha de origem
  // dela logo abaixo da 1ª, para o tick capi_card_novo classificar como Duda (`chat`). O resto do texto fica igual; não duplica a linha.
  const resto = linhas.slice(1);
  const comOrigem = resto.some(l => ehCardDaDuda(l)) ? resto : [MARCA_ORIGEM_DUDA, ...resto];
  return [`${MARCA_QUIZ} · ${tipo || 'Imóvel'} · LIGAÇÃO`, ...comOrigem].join('\n');
}
export const ehCardMudo = (obs: unknown): boolean => primeiraLinhaDe(obs).startsWith(`${MARCA_SAIU} · MUDO`);

/** A linha da observação do card que a DUDA cria na conversa do WhatsApp (marcar_horario e ligar_agora, acoesVivo.observacaoDoCardDaDuda).
 *  É por ela que o tick capi_card_novo manda o Schedule do card como `chat`. Uma constante só: o texto do card e o reconhecimento dele não se separam. */
export const MARCA_ORIGEM_DUDA = 'Origem: conversa com a Duda no WhatsApp';
/** Mesmo reconhecimento do vivo.ts (`/Origem:\s*conversa com a Duda/i`): o resto da frase não conta. */
const RE_ORIGEM_DUDA = /Origem:\s*conversa com a Duda/i;
export const ehCardDaDuda = (obs: unknown): boolean => RE_ORIGEM_DUDA.test(String(obs ?? ''));

export const SOCIOS_VISITA = ['Thiago', 'Diego'] as const;
export type Socio = typeof SOCIOS_VISITA[number];
/** O dono anterior do telefone, no SOLAR. Desde 23/11/2026 os quatro (Nilce, Giovanna, Thiago e Diego) são donos válidos: o
 *  cliente que volta fica com quem já o atende. Vazio = sem dono (cliente novo, cai na divisão por conta).
 *  Com `SOLAR_DIVISAO_OFF=1` volta a regra de 24/10: a Giovanna não atende mais e o cliente dela vale como novo.
 *  Regra ÚNICA do quiz, do formulário do Meta e do ManyChat. Só solar: o eletroposto não passa por aqui. */
export function donoQueAindaAtendeSolar(dono: string | null | undefined): string | null {
  const nome = String(dono ?? '').trim();
  if (!nome) return null;
  if (divisaoSolarDesligada() && nome === 'Giovanna') return null;
  return dono ?? null;
}

/** Quem atende solar por ligação: Nilce e Giovanna (desde 23/11/2026; de 24/10 a 23/11 só a Nilce). A carteira de cada uma
 *  não circula pelo repasse de 12h do banco (dono_fixo). O NÃO ATENDEU mantém o mesmo dono (`donoDaVolta`). */
export const DONAS_LIGACAO = ['Nilce', 'Giovanna'] as const;

/** De onde cada sócio sai para a visita. */
export const BASE_DO_SOCIO: Record<Socio, string> = { Diego: 'Uberlândia', Thiago: 'Araguari' };

// ── Tempo de agenda de cada coisa (minutos) ─────────────────────────────────
export const VISITA_MIN = 60;
/** Deslocamento dentro da cidade da base, ida e volta contadas separadas. */
export const URBANO_MIN = 20;
/** Até esta distância (minutos de estrada) a visita usa a grade normal dos
 *  sócios. Acima, vira manhã de rota. 40 cobre Uberlândia e Araguari entre si
 *  (34 a 35 min), que os dois sócios rodam no dia a dia. */
export const URBANA_ATE_MIN = 40;
export const VIDEO_MIN = 30;
export const LIGACAO_MIN = 15;
/** Visita longe sai às 07:30 quando a estrada passa disto; senão 08:00. */
export const SAIDA_CEDO_SE_ESTRADA_PASSA_DE = 100;

/** Grade dos sócios no solar: a mesma lista de 17/08 (leadsMetaService,
 *  SLOTS_SOCIOS_SOLAR), encaixada nos intervalos do eletroposto. */
export const GRADE_SOCIOS_SOLAR = ['08:00', '08:30', '09:00', '09:30', '10:30', '11:30',
  '13:30', '14:30', '15:30', '16:30', '17:30', '18:30'] as const;
/** Videochamada: só as manhãs dos sócios, que o eletroposto não usa. */
export const GRADE_VIDEO = ['08:00', '08:30', '09:00', '09:30', '10:30', '11:30'] as const;
// ── As duas faixas da Nilce e da Giovanna (09/10/2026) ──────────────────────
// Ordem do Thiago: "agendados hora e hora e 30, followups hora e 15 e hora e 45;
// Nilce e Giovanna das 08 às 17". A mesma regra do eletroposto (30/09), aqui sem
// folga especial: ligação dura 15 min, então um follow-up às 14:15 ocupa
// [14:15, 14:30) e não come nem a das 14:00 nem a das 14:30. Almoço aberto: ele
// deu a janela inteira. Três pontas leem daqui e um teste compara as três: a
// vitrine do quiz (GRADE_LIGACAO), o robô de follow-up
// (reagendaSolarNaoAtendido) e o formulário do Meta e o ManyChat
// (leadsMetaService.slotsDoDia). Os sócios ficam fora: o eletroposto conta card
// de solar deles como 30 min, e um follow-up às 14:15 fecharia dois horários de
// venda de eletroposto.
const gradeDeTrintaEmTrinta = (iniMin: number, fimMin: number): string[] => {
  const out: string[] = [];
  for (let t = iniMin; t <= fimMin; t += 30) out.push(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
  return out;
};
/** Cliente novo (quiz, formulário do Meta, ManyChat): 08:00 a 16:30, :00 e :30. */
export const GRADE_NOVO_LIGACAO: readonly string[] = Object.freeze(gradeDeTrintaEmTrinta(8 * 60, 16 * 60 + 30));
/** Follow-up e remarcação do robô: 08:15 a 16:45, :15 e :45. */
export const GRADE_FOLLOWUP_LIGACAO: readonly string[] = Object.freeze(gradeDeTrintaEmTrinta(8 * 60 + 15, 16 * 60 + 45));
/** Quem segue as duas faixas. */
export const DONAS_DUAS_FAIXAS: readonly string[] = ['Nilce', 'Giovanna'];
export const temDuasFaixas = (dono: unknown): boolean => DONAS_DUAS_FAIXAS.includes(String(dono ?? '').trim());
/** A outra das duas (13/10/2026): Giovanna devolve Nilce e Nilce devolve Giovanna.
 *  Quem não é uma das duas (sócio, nome solto, vazio) não tem parceira: `null`.
 *  Lê da MESMA lista e com a MESMA normalização de `temDuasFaixas`, pra uma
 *  terceira consultora entrar num lugar só. */
export const parceiraDaLigacao = (dono: unknown): string | null => {
  const nome = String(dono ?? '').trim();
  if (DONAS_DUAS_FAIXAS.length !== 2 || !DONAS_DUAS_FAIXAS.includes(nome)) return null;
  return DONAS_DUAS_FAIXAS.find(d => d !== nome) ?? null;
};
/** Ligação marcada pelo cliente: a faixa de cliente novo. */
export const GRADE_LIGACAO = GRADE_NOVO_LIGACAO;
/** Manhã de rota: terça a sexta. A segunda tem eletroposto às 10:00. */
export const DIAS_DE_ROTA = new Set([2, 3, 4, 5]);

// ── As faixas da conta ──────────────────────────────────────────────────────
/** As 5 faixas que o quiz e a bio (/io/interesse) oferecem, iguais nas duas páginas (03/12/2026, decisão do dono: a faixa
 *  de cima passa a ser "Acima de R$ 2.000", para o grupo alto (Thiago e Diego) receber lead do quiz). `reais` é o valor
 *  típico lido do jeito de sempre (consumoTipico): faixa pelo meio, "até N" vira N/2, "mais de N" vira N+1.
 *  A faixa `800_1200` atravessa R$ 1.050 (1.000 kWh a R$ 1,05, o KWH_VISITA).
 *  Isso é aceito: desde 24/10 a visita é só informação e não decide caminho. */
export const FAIXAS_CONTA = [
  { v: 'ate400', l: 'Menos de R$ 400', reais: 200 },
  { v: '400_800', l: 'R$ 400 a R$ 800', reais: 600 },
  { v: '800_1200', l: 'R$ 800 a R$ 1.200', reais: 1000 },
  { v: '1200_2000', l: 'R$ 1.200 a R$ 2.000', reais: 1600 },
  { v: '2000_mais', l: 'Acima de R$ 2.000', reais: 2001 },
] as const;
/** As faixas que as páginas não oferecem mais, mas que o rascunho, o lead e o card já gravados guardam (e o `hidratarLead`,
 *  em solarQuizAviso, relê), mais a página guardada no navegador e a sessão em andamento: não podem se perder.
 *  `1200_mais` é a faixa de cima do quiz de 23/11 a 03/12/2026 (fica no grupo do meio). As 6 seguintes são as de antes
 *  de 23/11/2026 e as da bio até 03/12/2026. */
export const FAIXAS_CONTA_LEGADO = [
  { v: '1200_mais', l: 'Acima de R$ 1.200', reais: 1201 },
  { v: 'ate300', l: 'Até R$ 300', reais: 150 },
  { v: '300_600', l: 'R$ 300 a R$ 600', reais: 450 },
  { v: '600_1050', l: 'R$ 600 a R$ 1.050', reais: 825 },
  { v: '1050_2000', l: 'R$ 1.050 a R$ 2.000', reais: 1525 },
  { v: '2000_5000', l: 'R$ 2.000 a R$ 5.000', reais: 3500 },
  { v: '5000_mais', l: 'Mais de R$ 5.000', reais: 5001 },
] as const;
export type FaixaConta =
  | typeof FAIXAS_CONTA[number]['v']
  | typeof FAIXAS_CONTA_LEGADO[number]['v'];

/** Procura a faixa nas duas listas: a atual primeiro, depois a legada. */
export function acharFaixaConta(v: unknown): { v: FaixaConta; l: string; reais: number } | null {
  return FAIXAS_CONTA.find(x => x.v === v) ?? FAIXAS_CONTA_LEGADO.find(x => x.v === v) ?? null;
}

/** Faixa aberta em cima ("Acima de R$ 2.000" e as legadas "Acima de R$ 1.200" e "Mais de R$ 5.000"): o valor típico (`reais`)
 *  é só um PISO, não a conta do cliente. Texto que mostra número tem que dizer "mais de" ou "a partir de" (23/11/2026). */
export const ehFaixaPiso = (v: unknown): boolean => v === '2000_mais' || v === '1200_mais' || v === '5000_mais';

export function kwhDaFaixa(v: unknown): number | null {
  const f = acharFaixaConta(v);
  return f ? Math.round(f.reais / TARIFA_KWH) : null;
}
export const rotuloDaFaixa = (v: unknown): string | null => acharFaixaConta(v)?.l ?? null;

// ── As cidades do raio ──────────────────────────────────────────────────────
// 44 municípios a até 150 km de ESTRADA da base mais perto. Gerado em 07/10/2026
// com a coordenada da SEDE de cada município (IBGE) e rotas do OSRM, de
// Uberlândia e de Araguari. NÃO trocar por api/src/data/municipios.json: aquilo
// é o centro do retângulo do município e o próprio gerador avisa para não usar
// em deslocamento de equipe (por ele Araguari fica a 46 km de Uberlândia; pela
// estrada são 38). Município fora desta lista está fora do raio.
//              nome,                    UF,  km UDI, min UDI, km ARA, min ARA
const RAIO: ReadonlyArray<readonly [string, string, number, number, number, number]> = [
  ['Araguari', 'MG', 38, 34, 0, 0],
  ['Uberlândia', 'MG', 0, 0, 38, 35],
  ['Anhanguera', 'GO', 100, 82, 44, 60],
  ['Cascalho Rico', 'MG', 80, 72, 50, 50],
  ['Indianópolis', 'MG', 62, 56, 60, 66],
  ['Tupaciguara', 'MG', 70, 58, 67, 67],
  ['Cumari', 'GO', 99, 81, 68, 59],
  ['Monte Alegre de Minas', 'MG', 69, 52, 103, 79],
  ['Estrela do Sul', 'MG', 101, 94, 71, 73],
  ['Catalão', 'GO', 108, 80, 78, 58],
  ['Goiandira', 'GO', 112, 93, 82, 72],
  ['Corumbaíba', 'GO', 122, 113, 84, 81],
  ['Nova Ponte', 'MG', 84, 84, 116, 109],
  ['Prata', 'MG', 85, 68, 121, 97],
  ['Romaria', 'MG', 89, 74, 87, 84],
  ['Ouvidor', 'GO', 121, 93, 91, 72],
  ['Iraí de Minas', 'MG', 98, 81, 96, 91],
  ['Santa Juliana', 'MG', 98, 94, 130, 119],
  ['Nova Aurora', 'GO', 131, 111, 101, 90],
  ['Três Ranchos', 'GO', 136, 107, 105, 86],
  ['Uberaba', 'MG', 105, 79, 139, 107],
  ['Grupiara', 'MG', 137, 135, 107, 113],
  ['Monte Carmelo', 'MG', 108, 89, 107, 99],
  ['Marzagão', 'GO', 145, 135, 108, 103],
  ['Pedrinópolis', 'MG', 114, 109, 146, 134],
  ['Canápolis', 'MG', 121, 91, 155, 118],
  ['Araporã', 'MG', 144, 103, 123, 118],
  ['Centralina', 'MG', 128, 93, 162, 120],
  ['Água Limpa', 'GO', 167, 155, 130, 123],
  ['Davinópolis', 'GO', 160, 127, 130, 105],
  ['Douradoquara', 'MG', 156, 137, 130, 132],
  ['Itumbiara', 'GO', 150, 110, 130, 125],
  ['Caldas Novas', 'GO', 173, 161, 136, 129],
  ['Perdizes', 'MG', 136, 129, 168, 154],
  ['Delta', 'MG', 137, 103, 171, 131],
  ['Ituiutaba', 'MG', 137, 112, 170, 139],
  ['Ipameri', 'GO', 170, 135, 139, 114],
  ['Abadia dos Dourados', 'MG', 142, 120, 141, 130],
  ['Veríssimo', 'MG', 143, 113, 178, 140],
  ['Água Comprida', 'MG', 145, 109, 180, 137],
  ['Igarapava', 'SP', 148, 112, 182, 139],
  ['Patrocínio', 'MG', 150, 121, 148, 131],
  ['Aramina', 'SP', 149, 112, 183, 139],
  ['Comendador Gomes', 'MG', 150, 115, 187, 144],
];

export interface CidadeRaio {
  nome: string; uf: string;
  kmUdi: number; minUdi: number; kmAra: number; minAra: number;
}
export const CIDADES_RAIO: readonly CidadeRaio[] = RAIO.map(([nome, uf, kmUdi, minUdi, kmAra, minAra]) =>
  ({ nome, uf, kmUdi, minUdi, kmAra, minAra }));

/** Sem acento, minúsculo, só letras e espaço. */
export const normCidade = (s: unknown): string => String(s ?? '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

const APELIDOS: Record<string, string> = { udi: 'Uberlândia', 'uberlandia mg': 'Uberlândia' };

/** A cidade digitada, se ela estiver no raio. Aceita "Uberlândia-MG",
 *  "Uberlândia - MG", "uberlandia mg", "Udi". Fora da lista devolve null, e
 *  null quer dizer FORA DO RAIO, não "não sei". */
export function acharCidadeRaio(txt: unknown): CidadeRaio | null {
  const limpo = String(txt ?? '').trim()
    .replace(/\s*[-/,(]\s*(mg|go|sp|df|ms|mt|ba|pr|rj|es)\s*\)?\s*$/i, '')
    .replace(/\s+(mg|go|sp)$/i, '');
  const t = normCidade(limpo);
  if (!t) return null;
  const alvo = APELIDOS[t] ? normCidade(APELIDOS[t]) : t;
  return CIDADES_RAIO.find(c => normCidade(c.nome) === alvo) ?? null;
}

export const kmDaBase = (c: CidadeRaio): number => Math.min(c.kmUdi, c.kmAra);

/** Minutos de estrada do sócio até a cidade. Na própria base é deslocamento urbano. */
export function deslocamentoMin(c: CidadeRaio, socio: Socio): number {
  if (c.nome === BASE_DO_SOCIO[socio]) return URBANO_MIN;
  return socio === 'Thiago' ? c.minAra : c.minUdi;
}

/** Quem chega mais rápido. Empate fica com quem tem a cidade como base. */
export function socioMaisPerto(c: CidadeRaio): Socio {
  return deslocamentoMin(c, 'Thiago') <= deslocamentoMin(c, 'Diego') ? 'Thiago' : 'Diego';
}

export const ehVisitaUrbana = (c: CidadeRaio, socio: Socio): boolean =>
  deslocamentoMin(c, socio) <= URBANA_ATE_MIN;

// ── A pontuação (0 a 100) ───────────────────────────────────────────────────
/** Pesos por resposta. Somam 100 no melhor caso: quer para já (35), decide
 *  sozinho (20), pagamento qualquer (20), imóvel próprio (15) e concorrente
 *  qualquer (10). Pergunta sem resposta vale 0.
 *
 *  23/11/2026, decisão do dono: pagamento e concorrente não separam lead; na
 *  base de 600 leads do formulário, "não sei" chegou a orçamento 3,3% contra
 *  3,8% do à vista. Por isso as 4 formas de pagamento valem 20 e "sim" e "não"
 *  em concorrente valem 10. Pior caso 30, melhor 100: quem separa o lead agora
 *  é urgência, decisor e imóvel. */
export const PESOS = {
  urgencia: { ja: 35, '3meses': 18, pesquisando: 0 },
  decisor: { eu: 20, junto: 14, outro: 0 },
  pagamento: { vista: 20, financiamento: 20, cartao: 20, naosei: 20 },
  imovel: { proprio: 15, construcao: 8, alugado: 0 },
  concorrente: { sim: 10, nao: 10 },
} as const;
type CampoPeso = keyof typeof PESOS;

export interface Pontuacao { pontos: number; partes: Array<{ campo: CampoPeso; pts: number; max: number }> }

export function pontuar(r: Partial<Record<CampoPeso, unknown>>): Pontuacao {
  const partes = (Object.keys(PESOS) as CampoPeso[]).map(campo => {
    const tabela = PESOS[campo] as Record<string, number>;
    const v = String(r[campo] ?? '');
    return { campo, pts: Object.prototype.hasOwnProperty.call(tabela, v) ? tabela[v] : 0, max: Math.max(...Object.values(tabela)) };
  });
  return { pontos: partes.reduce((s, p) => s + p.pts, 0), partes };
}

// ── A decisão ───────────────────────────────────────────────────────────────
export type Caminho = 'vistoria' | 'video' | 'ligacao' | 'curioso';

export interface RespostasDoCaminho {
  conta?: unknown;        // valor de FAIXAS_CONTA
  cidade?: unknown;       // texto digitado
  urgencia?: unknown;     // 'ja' | '3meses' | 'pesquisando'
  decisor?: unknown;      // 'eu' | 'junto' | 'outro'
  pagamento?: unknown;    // 'vista' | 'financiamento' | 'cartao' | 'naosei'
  imovel?: unknown;       // 'proprio' | 'construcao' | 'alugado'
  concorrente?: unknown;  // 'sim' | 'nao'
}

export interface Decisao {
  caminho: Caminho;
  motivo: string;
  kwh: number | null;
  grande: boolean;
  cidade: CidadeRaio | null;
  pontos: number;
  pontuacao: Pontuacao;
  /** Em ordem de preferência. A rota escolhe o primeiro que tiver horário. */
  candidatos: string[];
  /** O cliente já é de alguém que não faz aquele atendimento: ficou com o
   *  dono, e aqui fica o que ele qualificaria. */
  qualifica: Caminho | null;
  /** Lead da faixa da Nilce que foi para a Giovanna treinar (09/10). */
  treino?: boolean;
}

// ── O treino da Giovanna (09/10/2026) — ENCERRADO em 24/10/2026 ─────────────
// Desde 24/10/2026 só a Nilce atende solar e `caminhoPelasRespostas` não sorteia
// mais. `vaiParaTreino`/`semTreino` ficam exportados (testes e `decidirEMontar`
// ainda os conhecem), mas nenhuma decisão sai com `treino: true`.
// Ordem do Thiago: "deixa a Giovanna com menos de 300 kWh e com 25% dos da
// Nilce para ela ir treinando seu atendimento". O sorteio é fixo pelo telefone
// (DDD + 8 últimos): a mesma pessoa cai sempre com a mesma consultora, mesmo
// refazendo o quiz, e a vitrine e a marcação concordam. Se a Giovanna não tem
// horário nos próximos LIMITE_TREINO_DIAS dias, o lead volta para a Nilce: é
// treino, não pode custar um cliente quente esperando uma semana.
export const PARTE_TREINO_GIOVANNA = 0.25;
export const LIMITE_TREINO_DIAS = 3;

export function vaiParaTreino(chave: string | null | undefined): boolean {
  const k = String(chave ?? '').replace(/\D/g, '');
  if (!k) return false;
  let h = 2166136261;   // FNV-1a: espalha bem até telefones vizinhos
  for (const ch of k) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h % 100 < PARTE_TREINO_GIOVANNA * 100;
}

/** A vez era da Giovanna treinar, mas ela não tem horário logo: volta para a Nilce. */
export function semTreino(dec: Decisao): Decisao {
  return { ...dec, candidatos: [QUEM.media], treino: false,
    motivo: `De ${kwhTxt(KWH_GIOVANNA)} a ${kwhTxt(KWH_VISITA)} kWh: ligação da Nilce. A vez era da Giovanna treinar, mas ela não tem horário nos próximos ${LIMITE_TREINO_DIAS} dias.` };
}

const ehSocioVisita = (n: unknown): n is Socio => (SOCIOS_VISITA as readonly string[]).includes(String(n));
const ehDonaLigacao = (n: unknown): boolean => (DONAS_LIGACAO as readonly string[]).includes(String(n));
const kwhTxt = (n: number) => n.toLocaleString('pt-BR');

/** A cidade está no raio da visita (estrada a partir de Uberlândia, a base do Diego)? */
export const noRaioDaVisita = (c: CidadeRaio | null): boolean => !!c && c.kmUdi <= RAIO_VISITA_KM;

/** O caminho e o dono do cliente NOVO, pela pontuação, pela conta e pela cidade,
 *  sem olhar quem já é dono do telefone.
 *
 *  23/11/2026: o dono sai da divisão por conta de luz (`GRUPOS_SOLAR`). `candidatos` é a lista JÁ ordenada por déficit que
 *  `divisaoSolar.candidatosPorFaixa` devolve (quem chama com banco passa; esta função é pura). Sem ela, vale a ordem da tabela
 *  (a Nilce primeiro). Todo lead acima do corte de curioso é ligação. O kWh, a nota e a cidade continuam calculados (a ficha
 *  e o evento LeadQuente usam), e a decisão guarda em `grande`/`pontos`/`cidade` o que mostra se o lead qualificaria visita
 *  (ver `qualificariaVisita`); isso é só informação. */
export function caminhoPelasRespostas(r: RespostasDoCaminho, _chave?: string | null, candidatos?: readonly string[]): Omit<Decisao, 'qualifica'> {
  const kwh = kwhDaFaixa(r.conta);
  const cidade = acharCidadeRaio(r.cidade);
  const grande = kwh !== null && kwh > KWH_VISITA;
  const pontuacao = pontuar(r as Partial<Record<CampoPeso, unknown>>);
  const pontos = pontuacao.pontos;
  const base = { kwh, grande, cidade, pontos, pontuacao };

  if (pontos < PONTOS_CURIOSO) {
    return { ...base, caminho: 'curioso', candidatos: [],
      motivo: `${pontos} pontos, abaixo de ${PONTOS_CURIOSO}: vai para a lista de curiosos, sem agenda.` };
  }
  const grupo = grupoDaFaixaConta(r.conta);
  const lista = !divisaoSolarDesligada() && candidatos?.length ? [...candidatos] : candidatosPadrao(grupo);
  const info = qualificariaVisita(base)
    ? ` Acima de ${kwhTxt(KWH_VISITA)} kWh, ${pontos} pontos e a ${cidade!.kmUdi} km de Uberlândia: qualificaria para visita do Diego.`
    : '';
  return { ...base, caminho: 'ligacao', candidatos: lista,
    motivo: `Ligação ${artigoDe(lista[0])} ${lista[0]}: conta do grupo ${ROTULO_GRUPO_SOLAR[grupo]}.${info}` };
}

/** "da" Nilce / "do" Thiago: o artigo certo do nome (a Nilce e a Giovanna são mulheres; o Thiago e o Diego, homens). */
export const artigoDe = (nome: string): 'da' | 'do' => (nome === 'Thiago' || nome === 'Diego' ? 'do' : 'da');

/** O lead faria visita se a visita ainda fosse um caminho de entrada: conta
 *  grande, nota acima do corte e dentro do raio. Só informação (24/10/2026). */
export function qualificariaVisita(b: { grande: boolean; pontos: number; cidade: CidadeRaio | null }): boolean {
  return b.grande && b.pontos > PONTOS_VISITA && noRaioDaVisita(b.cidade);
}

/** O roteamento ANTERIOR a 24/10/2026 (Giovanna até 300 kWh, Nilce até 1.000,
 *  Thiago em vídeo ou Diego em visita acima). Sobrevive para uma coisa só: o
 *  cliente que já é de um sócio continua com ele, e a ficha dele ainda precisa
 *  saber se era video ou visita (`decidirCaminho`, regra do dono anterior). Sem
 *  sorteio de treino: cliente com dono nunca entrou nele. */
function caminhoLegadoPorTamanho(r: RespostasDoCaminho): Omit<Decisao, 'qualifica'> {
  const kwh = kwhDaFaixa(r.conta);
  const cidade = acharCidadeRaio(r.cidade);
  const grande = kwh !== null && kwh > KWH_VISITA;
  const pontuacao = pontuar(r as Partial<Record<CampoPeso, unknown>>);
  const pontos = pontuacao.pontos;
  const base = { kwh, grande, cidade, pontos, pontuacao };

  if (pontos < PONTOS_CURIOSO) {
    return { ...base, caminho: 'curioso', candidatos: [],
      motivo: `${pontos} pontos, abaixo de ${PONTOS_CURIOSO}: vai para a lista de curiosos, sem agenda.` };
  }
  if (grande && pontos > PONTOS_VISITA && noRaioDaVisita(cidade)) {
    const onde = cidade!.kmUdi === 0 ? 'em Uberlândia' : `a ${cidade!.kmUdi} km de Uberlândia pela estrada`;
    return { ...base, caminho: 'vistoria', candidatos: [QUEM.visita],
      motivo: `Acima de ${kwhTxt(KWH_VISITA)} kWh, ${pontos} pontos e ${onde}: visita do Diego.` };
  }
  if (grande) {
    const porque = pontos > PONTOS_VISITA ? `fora dos ${RAIO_VISITA_KM} km da visita` : `${pontos} pontos, a visita é acima de ${PONTOS_VISITA}`;
    return { ...base, caminho: 'video', candidatos: [QUEM.grande],
      motivo: `Acima de ${kwhTxt(KWH_VISITA)} kWh, ${porque}: atendimento do Thiago sem visita.` };
  }
  if (kwh !== null && kwh > KWH_GIOVANNA) {
    return { ...base, caminho: 'ligacao', candidatos: [QUEM.media],
      motivo: `De ${kwhTxt(KWH_GIOVANNA)} a ${kwhTxt(KWH_VISITA)} kWh: ligação da Nilce.` };
  }
  return { ...base, caminho: 'ligacao', candidatos: [QUEM.pequena],
    motivo: `Até ${kwhTxt(KWH_GIOVANNA)} kWh: ligação da Giovanna.` };
}

/**
 * O caminho e quem atende.
 *
 * Cliente que volta fica com o dono (1 telefone = 1 consultor). Se o dono não
 * faz aquele atendimento, ele atende do jeito que faz e a ficha leva
 * "QUALIFICA PARA ..." para ele chamar quem faz: Nilce e Giovanna ligam; o
 * Thiago não faz visita (todas são do Diego). Curioso continua curioso.
 */
export function decidirCaminho(r: RespostasDoCaminho, dono?: string | null, chave?: string | null, candidatos?: readonly string[]): Decisao {
  // Cliente NOVO: o dono sai da divisão por conta (23/11/2026). A visita que ele faria vai só como informação em `qualifica`.
  if (!donoQueAindaAtendeSolar(dono)) {
    const nova = caminhoPelasRespostas(r, chave, candidatos);
    return { ...nova, qualifica: nova.caminho !== 'curioso' && qualificariaVisita(nova) ? 'vistoria' : null };
  }
  // Cliente que já tem dono fica com o dono, do jeito que o roteamento anterior
  // o trataria (a regra "dono anterior vence" não mudou).
  const base = caminhoLegadoPorTamanho(r);
  if (base.caminho === 'curioso' || base.candidatos[0] === dono) return { ...base, qualifica: null };
  if (ehDonaLigacao(dono)) {
    return { ...base, caminho: 'ligacao', candidatos: [String(dono)],
      qualifica: base.caminho === 'ligacao' ? null : base.caminho,
      motivo: `${base.motivo} O cliente já é de ${dono}: ela atende${base.caminho === 'ligacao' ? '' : ' e chama quem faz o próximo passo'}.` };
  }
  if (dono === 'Thiago' && base.caminho === 'vistoria') {
    return { ...base, caminho: 'video', candidatos: ['Thiago'], qualifica: 'vistoria',
      motivo: `${base.motivo} O cliente já é de Thiago: ele atende e marca a visita com Diego.` };
  }
  if (ehSocioVisita(dono)) {
    return { ...base, candidatos: [dono], qualifica: null, motivo: `${base.motivo} O cliente já é de ${dono}.` };
  }
  return { ...base, qualifica: null };
}

/** Sem horário no caminho: a visita cai no atendimento do Thiago, o atendimento
 *  do Thiago cai na ligação da Nilce, a ligação da Giovanna cai na da Nilce.
 *  O cliente nunca fica sem botão. `null` = já é a última reserva. */
export function reservaDe(dec: Decisao): Decisao | null {
  const qual = dec.qualifica ?? (dec.caminho === 'ligacao' ? null : dec.caminho);
  if (dec.caminho === 'vistoria') {
    return { ...dec, caminho: 'video', candidatos: [QUEM.grande], qualifica: 'vistoria',
      motivo: `${dec.motivo} Sem horário de visita nos próximos dias: o Thiago atende e marca a visita.` };
  }
  if (dec.caminho === 'video' || (dec.caminho === 'ligacao' && !dec.candidatos.includes(QUEM.media))) {
    return { ...dec, caminho: 'ligacao', candidatos: [QUEM.media], qualifica: qual,
      motivo: `${dec.motivo} Sem horário nos próximos dias: a Nilce liga.` };
  }
  return null;
}

// ── O tempo de agenda ───────────────────────────────────────────────────────
const MIN_MS = 60_000;
const hhmmParaMin = (h: string): number => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const minParaHhmm = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const ceil30 = (m: number): number => Math.ceil(m / 30) * 30;

/** Dia da semana (0 = domingo) de um YMD, lido ao meio-dia de Brasília. */
const diaDaSemana = (ymd: string): number => new Date(`${ymd}T12:00:00-03:00`).getUTCDay();

/** Horário de chegada da manhã de rota até esta cidade, saindo da base. */
export function chegadaDeRota(c: CidadeRaio, socio: Socio): string {
  const desloc = deslocamentoMin(c, socio);
  const saida = desloc > SAIDA_CEDO_SE_ESTRADA_PASSA_DE ? 7 * 60 + 30 : 8 * 60;
  return minParaHhmm(ceil30(saida + desloc));
}

/**
 * Quanto da agenda o compromisso ocupa, a partir do horário marcado.
 * Na visita, o horário marcado é a CHEGADA: o bloco começa quando o sócio sai
 * e termina quando ele volta. É isto que impede a vitrine do eletroposto de
 * vender uma apresentação com o sócio na estrada.
 */
export function blocoDoCompromisso(caminho: Caminho, quandoMs: number, socio?: string | null, cidade?: CidadeRaio | null): { ini: number; fim: number } {
  if (caminho === 'vistoria') {
    const desloc = cidade && ehSocioVisita(socio) ? deslocamentoMin(cidade, socio) : URBANO_MIN;
    return { ini: quandoMs - desloc * MIN_MS, fim: quandoMs + (VISITA_MIN + desloc) * MIN_MS };
  }
  if (caminho === 'video') return { ini: quandoMs, fim: quandoMs + VIDEO_MIN * MIN_MS };
  return { ini: quandoMs, fim: quandoMs + LIGACAO_MIN * MIN_MS };
}

/** Os horários que o caminho oferece naquele dia para aquela pessoa. */
export function horariosDoCaminho(caminho: Caminho, ymd: string, pessoa: string, cidade: CidadeRaio | null): string[] {
  if (caminho === 'curioso') return [];
  // Ligação de sócio (cliente que já é dele) fica nas manhãs: a tarde é do
  // eletroposto. Nilce e Giovanna ligam na grade delas.
  if (caminho === 'ligacao') return ehSocioVisita(pessoa) ? [...GRADE_VIDEO] : [...GRADE_LIGACAO];
  if (caminho === 'video') return [...GRADE_VIDEO];
  if (!cidade || !ehSocioVisita(pessoa)) return [];
  if (ehVisitaUrbana(cidade, pessoa)) return [...GRADE_SOCIOS_SOLAR];
  return DIAS_DE_ROTA.has(diaDaSemana(ymd)) ? [chegadaDeRota(cidade, pessoa)] : [];
}

export const horarioDaGrade = (caminho: Caminho, ymd: string, hhmm: string, pessoa: string, cidade: CidadeRaio | null): boolean =>
  horariosDoCaminho(caminho, ymd, pessoa, cidade).includes(hhmm);

// ── Ler a ocupação de uma ficha que já existe ───────────────────────────────
export interface FichaAgenda {
  quando: string | null;
  vendedor_nome?: string | null;
  created_by?: string | null;
  cidade?: string | null;
  observacao?: string | null;
}

/** O caminho escrito na primeira linha da ficha do quiz, ou null se a ficha
 *  não é do quiz. A linha é `LP SOLAR QUIZ · Casa · VISTORIA PRESENCIAL`. */
export function caminhoDaFicha(observacao: unknown): Caminho | null {
  const linha = String(observacao ?? '').split('\n')[0].toUpperCase();
  if (!linha.startsWith(MARCA_QUIZ)) return null;
  if (linha.includes('VISTORIA')) return 'vistoria';
  // "ATENDIMENTO ONLINE" desde 08/10 (o do Thiago); "VIDEOCHAMADA" nas fichas do dia 07.
  if (linha.includes('ATENDIMENTO') || linha.includes('VIDEO')) return 'video';
  return 'ligacao';
}

/** Duração da vistoria da LP antiga (até 07/10): 1 hora nos sócios, ligação de
 *  15 min no resto. Mesma regra que as três agendas usavam. */
const LEGADO_SOCIO_MS = 60 * MIN_MS;
const LEGADO_LIGACAO_MS = 15 * MIN_MS;

/**
 * O bloco que uma ficha `lp_solar` ocupa, ou null se a ficha não é desta LP
 * (quem chama segue com a regra dele para eletroposto, formulário do Meta etc.).
 */
export function ocupacaoDaFichaSolar(a: FichaAgenda): { ini: number; fim: number } | null {
  if (String(a.created_by || '') !== 'lp_solar' || !a.quando) return null;
  const t = new Date(String(a.quando)).getTime();
  if (Number.isNaN(t)) return null;
  const caminho = caminhoDaFicha(a.observacao);
  if (caminho) return blocoDoCompromisso(caminho, t, a.vendedor_nome, acharCidadeRaio(a.cidade));
  return { ini: t, fim: t + (ehSocioVisita(a.vendedor_nome) ? LEGADO_SOCIO_MS : LEGADO_LIGACAO_MS) };
}

/** Margem para ler a agenda: uma visita marcada fora da janela pode ter o bloco
 *  dentro dela (a manhã de rota começa até 2h40 antes da chegada e termina até
 *  3h40 depois). Quem lê compromissos de uma janela soma isto nas duas pontas. */
export const MARGEM_LEITURA_MS = 5 * 60 * MIN_MS;

export const _interno = { hhmmParaMin, minParaHhmm, diaDaSemana };
