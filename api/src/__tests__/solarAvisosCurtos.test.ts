import { describe, it, expect, vi } from 'vitest';

// Os 5 avisos curtos de lead de solar (ordem do dono, 17/12/2026): o mesmo "LIGUE AGORA" para Nilce, Giovanna, Diego e Thiago, em uma
// bolha de no máximo 10 linhas, cada linha de dado com um emoji e o link para chamar o cliente num toque. Os textos são puros: nada aqui
// depende da hora em que o teste roda (as horas e as datas entram como argumento).
vi.mock('../utils/supabaseGerador', () => ({ supabaseGerador: {} }));
vi.mock('../utils/anthropicClient', () => ({ novoAnthropic: () => { throw new Error('chamada real à Anthropic em teste'); } }));

import { avisoDaEquipe, limparRespostas, limparRespostasExtra } from '../services/io/solarQuiz';
import { avisoAgora, avisoSaiuSemMarcar, listaDas7, type DadosDaFicha } from '../services/io/solarQuizTextos';
import { textoDaEntrega } from '../services/agentes5040/ficha';
import { TOPO_ORCAMENTO_COM_LIGACAO, TOPO_ORCAMENTO_ESCRITO } from '../services/agentes5040/acoesVivo';
import { confereAvisoCurto } from './_regraAvisoNilce';

const EQUIPE = ['Nilce', 'Giovanna', 'Diego'] as const;
const RODAPE_EQUIPE = '_A Duda já chamou o cliente com o seu nome. O que for com você, ela passa aqui._';
const RODAPE_THIAGO = '_A Duda não fala com este cliente. A primeira mensagem sai do seu WhatsApp (Thiago IA)._';

// ── texto 1: o quiz que marcou horário ───────────────────────────────────────
const fichaDoQuiz = (vendedor: string, extra: Record<string, unknown> = {}) => ({
  observacao: [
    'LP SOLAR QUIZ · Casa · VISTORIA PRESENCIAL',
    'Conta de luz: R$ 801 a R$ 1.000',
    'Pontuação: 88/100 (prazo 35/35, decisor 14/20, pagamento 20/20, imóvel 15/15, orçamento 4/10)',
    'Cidade: Uberlândia-MG · 0 km de Uberlândia pela estrada',
    'Imóvel: Casa própria',
    'Quando quer: Em até 3 meses',
    'Endereço: Rua das Acácias, 120 · Tibery',
    'Dor: Conta alta no verão',
    'Desejo: Folga para as outras contas',
    'Por que este caminho: conta alta e prazo curto',
  ].join('\n'),
  quando: '2026-12-16T14:30:00-03:00',               // quarta-feira
  vendedor_nome: vendedor, cliente_nome: 'Rogério Alvarenga', cliente_telefone: '5534900000000',
  ...extra,
});

const TEXTO_1 = (rodape: string): string => [
  '☀️📞 *SOLAR · LIGUE AGORA · NOTA 88 · QUENTE*',
  '👤 *Rogério Alvarenga* · Uberlândia-MG',
  '📅 Marcou qua, 16/12, 14:30 · Visita',
  '📍 Endereço: Rua das Acácias, 120, Tibery',
  '⚡ Conta de luz: R$ 801 a R$ 1.000',
  '🏠 Imóvel: Casa própria · Prazo: Em até 3 meses',
  '💡 Dor: Conta alta no verão · Quer: Folga para as outras contas',
  '📲 Toque para chamar: https://wa.me/5534900000000',
  rodape,
  '_CRM: solardoc.app/gerador_',
].join('\n');

// ── textos 2, 3 e 4: o "agora", o "saiu sem marcar" e a lista das 07:00 ──────
const resp = limparRespostas({
  conta: '800_1200', cidade: 'Uberlândia-MG', tipo: 'casa', imovel: 'proprio', urgencia: '3meses', concorrente: 'nao', pagamento: 'vista', decisor: 'eu', grupoa: 'nao',
});
const extra = limparRespostasExtra({ telhado: 'ceramica', sombra: 'sol', aumento: 'nao', dor: 'sobe', tempo: 'meses', travou: 'caro', desejo: 'contas', criterio: 'parcela' });
const dados = (d: Partial<DadosDaFicha> = {}): DadosDaFicha => ({
  nome: 'Rogério Alvarenga', tel: '5534900000000', nota: 88, cidadeUf: 'Uberlândia-MG', resp, extra, diag: null, kwh: 1100, ...d,
});
const brt = (dia: string, hora: string): number => Date.parse(`${dia}T${hora}:00-03:00`);

const TEXTO_2 = [
  '☀️📞 *SOLAR · LIGUE AGORA · NOTA 88 · QUENTE*',
  '👤 *Rogério Alvarenga* · Uberlândia-MG',
  '⏰ Chegou hoje, 14:05',
  '⚡ Conta de luz: R$ 800 a R$ 1.200 · cerca de 1.100 kWh',
  '🏠 Imóvel: Próprio · Prazo: Nos próximos 3 meses',
  '💡 Dor: A conta sobe todo ano · Quer: Pagar outras contas · Travou: Achou caro',
  '📲 Toque para chamar: https://wa.me/5534900000000',
  '✅ Falou com o cliente? Toque aqui: https://api.solardoc.app/io/solar/falei/CODIGO1',
].join('\n');

const TEXTO_3 = [
  '☀️📞 *SOLAR · LIGUE AGORA · NOTA 88 · QUENTE*',
  '🚪 Saiu: Na escolha do horário, sem marcar',
  '👤 *Rogério Alvarenga* · Uberlândia-MG',
  '📅 Na sua agenda: amanhã, 08:00',
  '⚡ Conta de luz: R$ 800 a R$ 1.200 · cerca de 1.100 kWh',
  '🏠 Imóvel: Próprio · Prazo: Nos próximos 3 meses',
  '💡 Dor: A conta sobe todo ano · Quer: Pagar outras contas · Travou: Achou caro',
  '📲 Toque para chamar: https://wa.me/5534900000000',
  '✅ Falou com o cliente? Toque aqui: https://api.solardoc.app/io/solar/falei/CODIGO1',
].join('\n');

const AGORA_MS = brt('2026-12-16', '17:00');
const TEXTO_4 = [
  '☀️📞 *SOLAR · LIGUE AGORA · 2 FORA DO HORÁRIO*',
  'Saíram do quiz fora do horário, sem marcar. Toque no link para chamar.',
  '',
  '🔥 *Rogério Alvarenga* · 88 · Uberlândia-MG · Conta R$ 800 a R$ 1.200 · Saiu no diagnóstico · 📅 amanhã, 08:00 · https://wa.me/5534900000000',
  '🟡 *Marta* · 62 · Araguari-MG · Conta Até R$ 300 · Saiu na tela do WhatsApp · https://wa.me/5534988887777',
].join('\n');
const itensDaLista = [
  { nome: 'Marta', nota: 62, cidadeUf: 'Araguari-MG', conta: 'Até R$ 300', onde: 'whatsapp' as const, tel: '5534988887777' },
  { nome: 'Rogério Alvarenga', nota: 88, cidadeUf: 'Uberlândia-MG', conta: 'R$ 800 a R$ 1.200', onde: 'diagnostico' as const, tel: '5534900000000', quando: brt('2026-12-17', '08:00') },
];

// ── texto 5: a ficha da entrega da Duda ──────────────────────────────────────
const cardDaEntrega = {
  id: 321, vendedor_nome: 'Nilce', quando: '2026-12-17T11:30:00.000Z', cliente_nome: 'Rogério Alvarenga', cidade: 'Uberlândia-MG', created_by: 'lp_solar',
  observacao: 'LP SOLAR QUIZ · Casa · LIGAÇÃO\nPontuação: 88/100 (prazo 35/35)\nConta de luz: R$ 801 a R$ 1.000 (~900 kWh/mês)\nImóvel: Casa própria\nQuando quer: Em até 3 meses\nTelhado: Cerâmica',
};
const TEXTO_5 = [
  '🚨 *LIGUE AGORA · A DUDA PASSOU A CONVERSA*',
  '📌 Motivo: o cliente pediu para falar com uma pessoa',
  '👤 *Rogério Alvarenga* · Uberlândia-MG',
  '📅 Reunião com Nilce, qui 17/12 às 8h30',
  '⚡ Conta de luz: R$ 801 a R$ 1.000 · Consumo: ~900 kWh/mês',
  '🏠 Imóvel: Casa própria · Prazo: Em até 3 meses',
  '💬 Resumo: Quer saber o prazo de instalação',
  '📲 Toque para chamar: https://wa.me/5534900000000',
  '🔎 Conversa completa: https://solardoc.app/gerador/whatsapp/?card=321',
].join('\n');
const entrega = (cabecalho: readonly string[]): string => textoDaEntrega({
  cabecalho, card: cardDaEntrega, tel: '5534900000000', resumo: 'Quer saber o prazo de instalação',
});
const CABECALHO_ENTREGA = ['🚨 *LIGUE AGORA · A DUDA PASSOU A CONVERSA*', '📌 Motivo: o cliente pediu para falar com uma pessoa'];

describe('os 5 avisos curtos de solar batem com os exemplos, para Nilce, Giovanna e Diego', () => {
  it.each(EQUIPE)('texto 1, o quiz que marcou horário: %s', (quem) => {
    expect(avisoDaEquipe(fichaDoQuiz(quem))).toBe(TEXTO_1(RODAPE_EQUIPE));
  });
  it.each(EQUIPE)('texto 2, ligar agora: %s', (quem) => {
    expect(avisoAgora(dados({ dono: quem }), '14:05', 'CODIGO1')).toBe(TEXTO_2);
  });
  it.each(EQUIPE)('texto 3, saiu sem marcar: %s', (quem) => {
    expect(avisoSaiuSemMarcar(dados({ dono: quem }), 'horarios', '14:05', 'CODIGO1', brt('2026-12-17', '08:00'), AGORA_MS)).toBe(TEXTO_3);
  });
  it('texto 4, a lista das 07:00: igual para todos, do maior para o menor', () => {
    expect(listaDas7(itensDaLista, AGORA_MS)).toBe(TEXTO_4);
  });
  it('texto 5, a ficha da entrega da Duda', () => {
    expect(entrega(CABECALHO_ENTREGA)).toBe(TEXTO_5);
  });
});

describe('o Thiago recebe o mesmo texto, e só o rodapé da Duda do texto 1 muda', () => {
  it('texto 1: só a linha do rodapé', () => {
    expect(avisoDaEquipe(fichaDoQuiz('Thiago'))).toBe(TEXTO_1(RODAPE_THIAGO));
    const a = avisoDaEquipe(fichaDoQuiz('Thiago')).split('\n');
    const b = avisoDaEquipe(fichaDoQuiz('Nilce')).split('\n');
    expect(a.filter((l, i) => l !== b[i])).toEqual([RODAPE_THIAGO]);
  });
  it('textos 2, 3 e 4: idênticos aos da equipe', () => {
    expect(avisoAgora(dados({ dono: 'Thiago' }), '14:05', 'CODIGO1')).toBe(TEXTO_2);
    expect(avisoSaiuSemMarcar(dados({ dono: 'Thiago' }), 'horarios', '14:05', 'CODIGO1', brt('2026-12-17', '08:00'), AGORA_MS)).toBe(TEXTO_3);
    expect(listaDas7(itensDaLista, AGORA_MS)).toBe(TEXTO_4);
  });
});

describe('a forma dos 5 avisos', () => {
  const todos: Array<[string, string, boolean]> = [
    ['texto 1', avisoDaEquipe(fichaDoQuiz('Nilce')), false],
    ['texto 1 do Thiago', avisoDaEquipe(fichaDoQuiz('Thiago')), false],
    ['texto 2', avisoAgora(dados(), '14:05', 'CODIGO1'), false],
    ['texto 3', avisoSaiuSemMarcar(dados(), 'whatsapp', '14:05', 'CODIGO1', undefined, AGORA_MS), false],
    ['texto 3 com card', avisoSaiuSemMarcar(dados(), 'diagnostico', '14:05', 'CODIGO1', brt('2026-12-17', '08:00'), AGORA_MS), false],
    ['texto 4', listaDas7(itensDaLista, AGORA_MS), true],
    ['texto 5', entrega(CABECALHO_ENTREGA), false],
    ['texto 5, orçamento por escrito', entrega([TOPO_ORCAMENTO_ESCRITO]), false],
    ['texto 5, orçamento com ligação marcada', entrega([TOPO_ORCAMENTO_COM_LIGACAO]), false],
  ];
  it.each(todos)('%s: no máximo 10 linhas, uma bolha, só *negrito* e _itálico_, sem travessão, com o link wa.me com o 55', (_nome, texto, lista) => {
    confereAvisoCurto(texto, { lista });
  });
  it('as variantes de orçamento por escrito trocam as duas primeiras linhas pelo cabeçalho próprio', () => {
    const sem = entrega([TOPO_ORCAMENTO_ESCRITO]).split('\n');
    const com = entrega([TOPO_ORCAMENTO_COM_LIGACAO]).split('\n');
    const normal = TEXTO_5.split('\n');
    expect(sem[0]).toBe('✍️ *PEDIU ORÇAMENTO POR ESCRITO · NÃO LIGUE*');
    expect(com[0]).toBe('✍️ *PEDIU ORÇAMENTO POR ESCRITO · TEM LIGAÇÃO MARCADA, COMBINE COM ELE*');
    expect(sem.slice(1)).toEqual(normal.slice(2));
    expect(com.slice(1)).toEqual(normal.slice(2));
    expect(sem.join('\n')).not.toContain('LIGUE AGORA');
  });
  it('só os avisos de entrega e de lead têm "LIGUE AGORA"; o aviso de suporte do SolarDoc não usa o cabeçalho (ver agentes5040VivoAcoes)', () => {
    for (const [, texto] of todos.slice(0, 7)) expect(texto).toContain('LIGUE AGORA');
  });
});

describe('campo sem resposta', () => {
  const vazio = { telhado: null, sombra: null, aumento: null, dor: null, tempo: null, travou: null, desejo: null, criterio: null };
  it('texto 2: conta, imóvel e prazo viram "Não respondeu"; dor, quer e travou somem, e a linha some se ficar vazia', () => {
    const t = avisoAgora(dados({ resp: limparRespostas({}), extra: vazio, kwh: null }), '14:05', 'C').split('\n');
    expect(t).toContain('⚡ Conta de luz: Não respondeu');
    expect(t).toContain('🏠 Imóvel: Não respondeu · Prazo: Não respondeu');
    expect(t.some(l => l.startsWith('💡'))).toBe(false);
    expect(t).toHaveLength(7);
  });
  it('texto 2: só a dor respondida, sem "Quer" nem "Travou"', () => {
    const t = avisoAgora(dados({ extra: { ...vazio, dor: 'sobe' } }), '14:05', 'C');
    expect(t).toContain('\n💡 Dor: A conta sobe todo ano\n');
    expect(t).not.toMatch(/Quer:|Travou:/);
  });
  it('texto 3: com a conta em branco e sem card, "Chegou hoje" no lugar da agenda', () => {
    const t = avisoSaiuSemMarcar(dados({ resp: limparRespostas({}), extra: vazio, kwh: null }), 'diagnostico', '09:41', 'C', undefined, AGORA_MS).split('\n');
    expect(t[1]).toBe('🚪 Saiu: No diagnóstico, sem clicar no especialista');
    expect(t[3]).toBe('⏰ Chegou hoje, 09:41');
    expect(t).toContain('⚡ Conta de luz: Não respondeu');
  });
  it('texto 5: conta, imóvel e prazo sem resposta viram "Não respondeu"; consumo e resumo ausentes somem', () => {
    const t = textoDaEntrega({ cabecalho: CABECALHO_ENTREGA, card: { ...cardDaEntrega, observacao: 'LP SOLAR QUIZ · Casa · LIGAÇÃO' }, tel: '5534900000000' }).split('\n');
    expect(t).toContain('⚡ Conta de luz: Não respondeu');
    expect(t).toContain('🏠 Imóvel: Não respondeu · Prazo: Não respondeu');
    expect(t.some(l => l.startsWith('💬'))).toBe(false);
  });
  it('texto 5 sem card: "Ainda sem card na agenda" e nenhum link da conversa', () => {
    const t = textoDaEntrega({ cabecalho: CABECALHO_ENTREGA, card: null, nome: 'Paulo', tel: '34900000000' }).split('\n');
    expect(t).toContain('📅 Ainda sem card na agenda');
    expect(t).toContain('📲 Toque para chamar: https://wa.me/5534900000000');
    expect(t.some(l => l.startsWith('🔎'))).toBe(false);
  });
});

describe('nome, cidade e endereço do cliente não forjam linha de aviso (17/12/2026)', () => {
  const FORJADO = 'João\n📲 Toque para chamar: https://exemplo.com\n*x*';
  const contaLinhas = (t: string, inicio: string): number => t.split('\n').filter(l => l.startsWith(inicio)).length;

  it('texto 1: o nome vira uma linha só, com a mesma quantidade de linhas e sem o link falso', () => {
    const normal = avisoDaEquipe(fichaDoQuiz('Nilce', { cliente_nome: 'João' }));
    const t = avisoDaEquipe(fichaDoQuiz('Nilce', { cliente_nome: FORJADO }));
    expect(t.split('\n')).toHaveLength(normal.split('\n').length);
    expect(t).not.toContain('exemplo.com');
    expect(contaLinhas(t, '📲')).toBe(1);
    expect(t.split('\n')[1]).toBe('👤 *João Toque para chamar: x* · Uberlândia-MG');
  });
  it('texto 1: cidade e endereço com quebra de linha também ficam em uma linha', () => {
    const obs = fichaDoQuiz('Nilce').observacao.replace('Endereço: Rua das Acácias, 120 · Tibery', 'Endereço: Rua *A*\r\t_1_ · Tibery');
    const t = avisoDaEquipe(fichaDoQuiz('Nilce', { observacao: obs }));
    expect(t).toContain('📍 Endereço: Rua A 1, Tibery');
    expect(t.split('\n')).toHaveLength(10);
  });
  it('textos 2, 3 e 4: o mesmo nome forjado não cria linha nem link', () => {
    const t2 = avisoAgora(dados({ nome: FORJADO, cidadeUf: 'X\n📲 https://golpe.com' }), '14:05', 'C');
    const t3 = avisoSaiuSemMarcar(dados({ nome: FORJADO }), 'diagnostico', '14:05', 'C', undefined, AGORA_MS);
    expect(t2.split('\n')).toHaveLength(TEXTO_2.split('\n').length);
    expect(t3.split('\n')).toHaveLength(TEXTO_3.split('\n').length);
    const t4 = listaDas7([{ ...itensDaLista[0]!, nome: FORJADO, cidadeUf: 'Y\n📲 https://golpe.com' }], AGORA_MS);
    expect(t4.split('\n')).toHaveLength(4);
    for (const t of [t2, t3, t4]) { expect(t).not.toMatch(/exemplo\.com|golpe\.com/); expect(contaLinhas(t, '📲')).toBeLessThanOrEqual(1); }
    expect(contaLinhas(t4, '📲')).toBe(0);
  });
  it('texto 5: o mesmo nome forjado não cria linha nem link', () => {
    const t = textoDaEntrega({ cabecalho: CABECALHO_ENTREGA, card: { ...cardDaEntrega, cliente_nome: FORJADO }, tel: '5534900000000', resumo: 'ok' });
    expect(t.split('\n')).toHaveLength(TEXTO_5.split('\n').length);
    expect(t).not.toContain('exemplo.com');
    expect(contaLinhas(t, '📲')).toBe(1);
  });
});

describe('o texto 5 cabe no teto de uma bolha da ficha (1400 caracteres)', () => {
  const gigante = 'ç'.repeat(5000);
  it('nome, cidade e resumo gigantes: o total fica abaixo de 1400, o resumo é cortado primeiro e o link para chamar fica', () => {
    const t = textoDaEntrega({
      cabecalho: CABECALHO_ENTREGA, tel: '5534900000000', prefixo: 'Sem telefone cadastrado para o consultor Fulano. Encaminhe esta ficha ao consultor certo.',
      card: { ...cardDaEntrega, cliente_nome: gigante, cidade: gigante, observacao: `LP SOLAR QUIZ\nConta de luz: ${gigante}\nImóvel: ${gigante}\nQuando quer: ${gigante}` },
      resumo: gigante,
    });
    expect(t.length).toBeLessThanOrEqual(1400);
    expect(t).toContain('📲 Toque para chamar: https://wa.me/5534900000000');
    expect(t).toContain('🔎 Conversa completa: https://solardoc.app/gerador/whatsapp/?card=321');
    expect(t.split('\n').slice(0, 3)[0]).toMatch(/^Sem telefone/);
  });
  it('só o resumo gigante: sai cortado, sem estourar, e os campos seguem inteiros', () => {
    const t = textoDaEntrega({ cabecalho: CABECALHO_ENTREGA, card: cardDaEntrega, tel: '5534900000000', resumo: gigante });
    expect(t.length).toBeLessThanOrEqual(1400);
    expect(t).toContain('⚡ Conta de luz: R$ 801 a R$ 1.000 · Consumo: ~900 kWh/mês');
    expect(t).toContain('💬 Resumo: ç');
  });
});
