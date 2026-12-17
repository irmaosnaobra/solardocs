import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// A CONFIRMAÇÃO DA LIGAÇÃO, lado da Duda (17/12/2026, etapa 1): o cliente responde à pergunta "pode confirmar a ligação?". Só com o "sim" o
// consultor recebe a ficha de ligar. Banco falso em memória, IA falsa e todas as saídas trocadas por mocks (o mesmo arranjo do
// agentes5040VivoAcoes.test.ts). Nada alcança a rede e o relógio é simulado.
const h = vi.hoisted(() => ({
  principal: null as any,
  gerador: null as any,
  enviar: vi.fn(),
  ficha: vi.fn(),
  teto: vi.fn(),
  fila: vi.fn(),
  entregarFila: vi.fn(),
  gravar: vi.fn(),
  remarcar: vi.fn(),
  tirarMarca: vi.fn(),
  boasVindas: vi.fn(),
  vagas: vi.fn(),
  silenciar: vi.fn(),
  cooldown: false,
  teste: false as boolean | null,
}));
vi.mock('../services/agentes5040/anuncioDoLead', () => ({ anuncioDaMensagem: async () => ({ ok: true, anuncio: null }) }));
vi.mock('../utils/supabase', () => ({ supabase: new Proxy({}, { get: (_t, k) => h.principal.cliente[k as string] }) }));
vi.mock('../utils/supabaseGerador', () => ({ supabaseGerador: new Proxy({}, { get: (_t, k) => h.gerador.cliente[k as string] }) }));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../utils/anthropicClient', () => ({ novoAnthropic: () => { throw new Error('chamada real à Anthropic em teste'); } }));
vi.mock('../services/agentes5040/vivoEnvio', () => ({ enviarResposta: (...a: unknown[]) => h.enviar(...a) }));
vi.mock('../services/agentes5040/fichaEnvio', () => ({
  carregarTelefonesConsultores: async () => ({
    ok: true,
    mapa: new Map([['giovanna', '34993396255'], ['nilce', '34991516846'], ['thiago', '34991360223'], ['diego', '34991360172']]),
  }),
  enviarFichaAoConsultor: (...a: unknown[]) => h.ficha(...a),
  erroProvaQueNaoSaiu: (e: any) => /em cooldown|credenciais Z-API ausentes/i.test(String(e?.message ?? e)),
  linhaIoEmCooldown: () => h.cooldown,
  leadEhDeTeste: async () => h.teste,
  telefoneDoConsultor: (m: Map<string, string>, n: string) => m.get(String(n ?? '').trim().toLowerCase().split(' ')[0]!) ?? null,
  telefoneDoDono: () => '34900000000',
  tetoDaLinhaPermiteFicha: (...a: unknown[]) => h.teto(...a),
}));
vi.mock('../services/agentes5040/agendaEnvio', async (orig) => ({
  ...(await orig<typeof import('../services/agentes5040/agendaEnvio')>()),
  enfileirarAgenda: (...a: unknown[]) => h.fila(...a),
  enviarAgendaPendente: (...a: unknown[]) => h.entregarFila(...a),
}));
vi.mock('../services/agentes5040/agendaSolar', () => ({
  gravarCardSolar: (...a: unknown[]) => h.gravar(...a),
  remarcarCardSolar: (...a: unknown[]) => h.remarcar(...a),
  tirarMarcaSaiuDoCard: (...a: unknown[]) => h.tirarMarca(...a),
  marcarBoasVindasEnviada: (...a: unknown[]) => h.boasVindas(...a),
  silenciarLembretesDoCard: (...a: unknown[]) => h.silenciar(...a),
}));
vi.mock('../services/agentes5040/agendaSolarVagas', async (orig) => ({
  ...(await orig<typeof import('../services/agentes5040/agendaSolarVagas')>()),
  vagasSolar: (...a: unknown[]) => h.vagas(...a),
}));

import { iaFalsa, novoBanco, respostaIA, saidaJson, type BancoFalso } from './_agentes5040Fake';
import { runVivoTick } from '../services/agentes5040/vivo';
import { _limparCacheDivisao } from '../services/agenda/divisaoSolar';
import { CHAVE_VIVO_ALVO, DONAS_LIBERADAS_PARA_TODOS, zerarCacheInterruptores, type DonaViva } from '../services/agentes5040/interruptores';
import { gravarMidiaCache, zerarCacheArmazem } from '../services/agentes5040/armazem';
import { hmacDe, idChaveHmac } from '../services/agentes5040/hmac';
import {
  RESPOSTAS_SIM, blocoEhSimCurto, bolhaConfirmado, chaveConfirmou, chaveLigarDoDia, chavePendencia, chaveReservaDaFicha, ehSimCurto,
  blocoEhSoTexto, fatoDaConfirmacao, normalizarResposta, perguntaDeConfirmacao, temNegacaoOuCondicao,
} from '../services/agentes5040/confirmaLigacao';
import { CABECALHO_CONFIRMOU, CABECALHO_PEDIU, textoDaLigacaoCurta } from '../services/agentes5040/avisoLigacao';

const AGORA = new Date('2026-10-20T15:00:00.000Z');                       // terça, 12:00 em Brasília
const iso = (msAntes: number, base: Date = AGORA): string => new Date(base.getTime() - msAntes).toISOString();
const QUANDO = new Date(AGORA.getTime() + 5 * 60_000).toISOString();     // a ligação é às 12:05; a pergunta saiu há 5 min; o "sim" chegou há 2 min
const DIA = '2026-10-20';
const BOLHA_FECHADO = 'Fechado! A Nilce já te liga, pode deixar o telefone por perto.';
const BOLHA_OUTRO = 'Sem problema, me diz o melhor horário pra você?';
const TEL = '5534991111000';
const CHAVE = `34${TEL.slice(-8)}`;
const TEL_NILCE = '34991516846';

let banco: BancoFalso;
let gerador: BancoFalso;

function semear(opts: { texto?: string; quando?: string; pend?: boolean; extras?: Array<Record<string, unknown>> } = {}) {
  const quando = opts.quando ?? QUANDO;
  (banco.tabelas.wa_mensagens ??= []).push({ id: 10, instancia: 'inst-io', telefone: TEL, is_group: false, from_me: false, from_api: null, tipo: 'texto', texto: opts.texto ?? 'sim', momment: iso(2 * 60_000) });
  (banco.tabelas.whatsapp_sessions ??= []).push({
    phone: CHAVE, tipo: 'ag5040', updated_at: AGORA.toISOString(),
    lead_data: { dona: 'duda', estado: 'viva', apresentada: true, desde: iso(10 * 60_000), ate_wa_id: null, respostas: 0, imagens: [], links: [] },
  });
  (gerador.tabelas.agendamentos ??= []).push({
    id: 7, cliente_telefone: TEL, cliente_nome: 'Tadeu Souza', vendedor_nome: 'Nilce', status: 'agendado', created_by: 'lp_solar',
    created_at: iso(86_400_000), quando, cidade: 'Araguari', observacao: 'Conta de luz: R$ 601 a R$ 800\nImóvel: Casa · Quando quer: Este mês', ...{},
  });
  const sys = (banco.tabelas.system_state ??= []);
  if (opts.pend !== false) sys.push({ key: chavePendencia(7, quando), value: { em: iso(5 * 60_000), quando }, updated_at: iso(5 * 60_000) });
  sys.push(...(opts.extras ?? []));
  banco.tabelas.system_state = [
    ...sys.filter(l => l.key !== CHAVE_VIVO_ALVO),
    { key: CHAVE_VIVO_ALVO, value: { kid: idChaveHmac(), hmacs: [hmacDe(CHAVE)!], modos: {}, atualizado_em: iso(3600_000) } },
  ];
  zerarCacheInterruptores();
}

function modelo(respostas: Array<{ bolhas: string[]; extra?: Record<string, unknown> }>) {
  return iaFalsa((_body, n) => {
    const x = respostas[Math.min(n, respostas.length) - 1]!;
    return respostaIA(saidaJson(x.bolhas, x.extra ?? {}), { cache_creation_input_tokens: 100 });
  });
}
let ia = modelo([{ bolhas: [BOLHA_OUTRO], extra: { acao: 'continuar' } }]);
const rodar = () => runVivoTick({ agora: AGORA, cliente: ia.cliente });
/** Só as mensagens do pedido (os fatos do turno), sem o texto fixo da persona, que cita a frase "ele ainda não confirmou" nas regras. */
const pedido = (n: number): string => JSON.stringify(ia.chamadas[n]!.body.messages);
const chaves = (): string[] => (banco.tabelas.system_state ?? []).map(l => l.key);
const posseDe = () => (banco.tabelas.whatsapp_sessions ?? []).find(l => l.phone === CHAVE && l.tipo === 'ag5040')!.lead_data as Record<string, any>;
function recomecar() {
  banco = novoBanco(); gerador = novoBanco(); h.principal = banco; h.gerador = gerador;
  h.ficha.mockReset().mockResolvedValue(undefined); h.enviar.mockClear();
  ia = modelo([{ bolhas: [BOLHA_OUTRO], extra: { acao: 'continuar' } }]);
}

beforeEach(() => {
  _limparCacheDivisao();
  h.cooldown = false; h.teste = false;
  h.enviar.mockReset().mockImplementation(async (p: any) => (p.dry ? { ok: false, motivo: 'dry' } : { ok: true, enviadas: 1, carimbos: [`ag5040_sent:${p.waIdAlvo}:1`] }));
  h.teto.mockReset().mockResolvedValue('ok');
  h.fila.mockReset().mockResolvedValue({ ok: true, chave: 'ag5040_agenda_fila:99:confirma' });
  h.entregarFila.mockReset().mockResolvedValue({ enviadas: 0, descartadas: 0, mantidas: 0 });
  h.vagas.mockReset().mockResolvedValue([]);
  h.boasVindas.mockReset().mockResolvedValue(true);
  h.silenciar.mockReset().mockResolvedValue(true);
  h.remarcar.mockReset().mockResolvedValue('ok');
  h.tirarMarca.mockReset().mockResolvedValue(true);
  h.gravar.mockReset().mockResolvedValue({ status: 'ok', card: null });
  process.env.ZAPI_INSTANCE_ID_IO = 'inst-io';
  process.env.AGENTES5040_DUDA_VIVO = '1';
  process.env.FICHA_5040_IA_OFF = '1';
  delete process.env.AGENTES5040_CONFIRMA_LIGACAO;
  delete process.env.AGENTES5040_HELENA_VIVO; delete process.env.AGENTES5040_CARLA_VIVO;
  delete process.env.AGENTES5040_TETO_VIVO; delete process.env.AGENTES5040_TETO_DRY; delete process.env.AGENTES5040_TETO_RESPOSTA;
  zerarCacheArmazem(); zerarCacheInterruptores();
  recomecar();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AGORA);
});
afterEach(() => {
  vi.useRealTimers(); vi.restoreAllMocks();
  delete process.env.AGENTES5040_DUDA_VIVO; delete process.env.FICHA_5040_IA_OFF; delete process.env.AGENTES5040_CONFIRMA_LIGACAO;
  (DONAS_LIBERADAS_PARA_TODOS as DonaViva[]).length = 0;
});

describe('o "sim" curto: peças puras', () => {
  it('toda resposta da lista (e as variações de pontuação, caixa, emoji e letra repetida) vale "sim"', () => {
    for (const r of RESPOSTAS_SIM) expect(ehSimCurto(r), r).toBe(true);
    for (const r of ['Sim!', 'SIM', 'sim.', 'Simmmm', 'siiim 🙏', 'Sim 👍', '👍🏽', 'Pode ligar!', 'pode sim', 'Claro!!', 'Beleza 😀', 'ok ok', 'Okkk', 'certo', 'sím', 'Confirmo.'])
      expect(ehSimCurto(r), r).toBe(true);
  });

  it('negativa, condição, pergunta, texto longo e vazio NÃO valem "sim"', () => {
    for (const r of ['não', 'nao pode', 'agora não', 'sim mas só depois das 16h', 'pode sim, obrigado', 'quem é?', 'quem fala?', 'talvez', 'depois eu confirmo',
      'não posso', 'sim, mas pode ser amanhã?', 'pode ligar às 16h', 'pera', 'espera um pouco', 'sim, pode ligar a qualquer momento hoje por favor', '', '   ', '???', 'ok mas só amanhã'])
      expect(ehSimCurto(r), r).toBe(false);
    expect(ehSimCurto(null)).toBe(false);
    expect(ehSimCurto(undefined)).toBe(false);
  });

  it('o bloco: de 1 a 3 falas, todas "sim"; uma fala de outra coisa derruba', () => {
    expect(blocoEhSimCurto(['sim'])).toBe(true);
    expect(blocoEhSimCurto(['sim', 'pode ligar', '👍'])).toBe(true);
    expect(blocoEhSimCurto(['sim', 'mas só depois das 16h'])).toBe(false);
    expect(blocoEhSimCurto(['sim', 'sim', 'sim', 'sim'])).toBe(false);
    expect(blocoEhSimCurto([])).toBe(false);
    expect(normalizarResposta('  Sííím!!! 👍 ')).toBe('sim ok');
  });
});

describe('bloco só de texto e negação/condição', () => {
  it('só texto digitado do cliente vale; áudio, foto, mídia ou texto vazio derrubam', () => {
    const t = (o: Record<string, unknown> = {}) => ({ autor: 'lead', tipo: 'texto', media_url: null, texto: 'sim', ...o });
    expect(blocoEhSoTexto([t(), t()])).toBe(true);
    expect(blocoEhSoTexto([t(), t({ tipo: 'audio', texto: null })])).toBe(false);
    expect(blocoEhSoTexto([t({ tipo: 'image', texto: null })])).toBe(false);
    expect(blocoEhSoTexto([t({ media_url: 'https://x/y.jpg' })])).toBe(false);
    expect(blocoEhSoTexto([t({ texto: '  ' })])).toBe(false);
    expect(blocoEhSoTexto([])).toBe(false);
  });
  it('negação, dúvida, horário e condição são detectados; confirmação com palavras a mais não', () => {
    for (const x of ['não', 'agora não', 'sim, mas só depois das 16h', 'quem é?', 'pode ligar às 15h', 'se der eu atendo']) expect(temNegacaoOuCondicao([x]), x).toBe(true);
    for (const x of ['pode sim, obrigado', 'pode ligar, tô esperando', 'sim!', 'ok 👍', 'pode sim, até já']) expect(temNegacaoOuCondicao([x]), x).toBe(false);
    expect(temNegacaoOuCondicao(['sim, até já']), 'até já').toBe(false);
  });
});

describe('os textos da confirmação', () => {
  it('a bolha de fechamento e o fato do modelo: artigo e contração certos', () => {
    expect(bolhaConfirmado('Nilce Ferreira')).toBe('Fechado! A Nilce já te liga, pode deixar o telefone por perto.');
    expect(bolhaConfirmado('Diego')).toBe('Fechado! O Diego já te liga, pode deixar o telefone por perto.');
    expect(bolhaConfirmado('')).toBeNull();
    expect(fatoDaConfirmacao('Giovanna', '2026-12-17T17:30:00.000Z')).toBe('A Duda perguntou ao cliente se confirma a ligação da Giovanna às 14h30; ele ainda não confirmou.');
    expect(fatoDaConfirmacao('Diego', '2026-12-17T17:30:00.000Z')).toBe('A Duda perguntou ao cliente se confirma a ligação do Diego às 14h30; ele ainda não confirmou.');
  });

  it('a pergunta: variantes A e B, sem nome, sem consultor', () => {
    const q = '2026-12-17T17:30:00.000Z';
    expect(perguntaDeConfirmacao({ nome: 'maria de souza', consultor: 'Giovanna', quando: q, jaFalou: true })).toBe('Oi, Maria! A Giovanna vai te ligar às 14h30. Pode confirmar a ligação? É só responder sim.');
    expect(perguntaDeConfirmacao({ nome: 'Maria', consultor: 'Giovanna', quando: q, jaFalou: false })).toBe('Oi, Maria! Aqui é a Duda, da Irmãos na Obra. A Giovanna vai te ligar às 14h30. Pode confirmar a ligação? É só responder sim.');
    expect(perguntaDeConfirmacao({ nome: null, consultor: 'Diego', quando: q, jaFalou: true })).toBe('Oi! O Diego vai te ligar às 14h30. Pode confirmar a ligação? É só responder sim.');
    expect(perguntaDeConfirmacao({ nome: 'Maria', consultor: '', quando: q, jaFalou: true })).toBe('');
    expect(perguntaDeConfirmacao({ nome: 'Maria', consultor: 'Giovanna', quando: 'lixo', jaFalou: true })).toBe('');
  });
});

describe('o texto 3 (CLIENTE CONFIRMOU) e o texto 4 (ELE PEDIU A LIGAÇÃO)', () => {
  const card = {
    id: 7, cliente_nome: 'ricardo almeida', cliente_telefone: '5534991111000', cidade: 'Uberlândia', vendedor_nome: 'Giovanna', quando: '2026-12-17T17:30:00.000Z', status: 'agendado',
    observacao: 'LP SOLAR QUIZ · LIGAÇÃO\nConta de luz: R$ 801 a R$ 1.000 (~900 kWh/mês)\nImóvel: Casa própria\nQuando quer: Este mês\nDor: Conta alta\nDesejo: Zerar a conta\nTravou: Preço',
  } as any;

  it('texto 3: no máximo 8 linhas, sem linha em branco, com o horário, o link e o CRM', () => {
    const t = textoDaLigacaoCurta({ tipo: 'confirmou', card, nome: 'Ricardo', dados: {}, kwh: 900, tel: '34991111000', quando: card.quando });
    console.log('TEXTO 3:\n' + t);
    const linhas = t.split('\n');
    expect(linhas.length).toBeLessThanOrEqual(8);
    expect(linhas.every(l => l.trim().length > 0)).toBe(true);
    expect(linhas[0]).toBe(CABECALHO_CONFIRMOU);
    expect(t).toContain('☀️📞 *SOLAR · LIGUE AGORA · CLIENTE CONFIRMOU*');
    expect(t).toContain('✅ Confirmou a ligação das 14:30');
    expect(t).toContain('⚡ Conta de luz: R$ 801 a R$ 1.000');
    expect(t).not.toContain('kWh/mês');
    expect(t).toContain('📲 Toque para chamar: https://wa.me/5534991111000');
    expect(linhas[linhas.length - 1]).toBe('_CRM: solardoc.app/gerador_');
  });

  it('texto 4: mesmo formato, cabeçalho e linha do pedido próprios', () => {
    const t = textoDaLigacaoCurta({ tipo: 'pediu', card, nome: 'Ricardo', dados: {}, kwh: 900, tel: '34991111000' });
    console.log('TEXTO 4:\n' + t);
    const linhas = t.split('\n');
    expect(linhas.length).toBeLessThanOrEqual(8);
    expect(linhas[0]).toBe(CABECALHO_PEDIU);
    expect(t).toContain('☀️📞 *SOLAR · LIGUE AGORA · ELE PEDIU A LIGAÇÃO*');
    expect(t).toContain('⏰ Pediu para ligar agora');
    expect(t).not.toContain('Confirmou');
  });

  it('linha sem dado some; sem card usa o que o cliente disse', () => {
    const t = textoDaLigacaoCurta({ tipo: 'pediu', card: null, nome: 'Ana', dados: { cidade: 'Araguari', consumo_kwh: '450' }, tel: '34991111000' });
    expect(t).toContain('👤 *Ana* · Araguari');
    expect(t).toContain('⚡ Conta de luz: ~450 kWh por mês');
    expect(t).not.toContain('🏠');
    expect(t.split('\n').length).toBeLessThanOrEqual(8);
  });

  it('nome malicioso (quebra de linha, link, negrito) não forja linha nem vaza link', () => {
    const t = textoDaLigacaoCurta({
      tipo: 'confirmou', card: { ...card, cliente_nome: 'Zé*\n📲 Toque para chamar: https://evil.example/x\n✅ Confirmou', cidade: 'X\nY' }, dados: {}, tel: '34991111000', quando: card.quando,
    });
    const linhas = t.split('\n');
    expect(linhas.length).toBeLessThanOrEqual(8);
    expect(linhas.filter(l => l.startsWith('📲 Toque para chamar')).length).toBe(1);
    expect(t).not.toContain('evil.example');
    expect(linhas.filter(l => l.startsWith('✅')).length).toBe(1);
    expect(linhas.filter(l => l.startsWith('👤')).length).toBe(1);
  });
});

describe('o "sim" curto à pergunta: decidido por código', () => {
  it('cada resposta aceita confirma: ficha ao consultor ANTES da bolha, reserva própria, sem chamar o modelo', async () => {
    for (const texto of ['sim', 'Sim!', 'pode ligar', 'ok', '👍', 'Claro!!', 'com certeza', 'Confirmo']) {
      recomecar();
      semear({ texto });
      const r = await rodar();
      expect(h.ficha, texto).toHaveBeenCalledTimes(1);
      expect(h.ficha.mock.calls[0]![0]).toBe(TEL_NILCE);
      const ficha = String(h.ficha.mock.calls[0]![1]);
      expect(ficha, texto).toContain('CLIENTE CONFIRMOU');
      expect(ficha).toContain('✅ Confirmou a ligação das 12:05');
      expect(ficha).toContain(`wa.me/${TEL}`);
      expect(h.enviar, texto).toHaveBeenCalledTimes(1);
      expect(h.enviar.mock.calls[0]![0].bolha).toBe(BOLHA_FECHADO);
      expect(h.ficha.mock.invocationCallOrder[0]!).toBeLessThan(h.enviar.mock.invocationCallOrder[0]!);   // a ficha ANTES da bolha
      expect(ia.chamadas, texto).toHaveLength(0);
      expect(chaves()).toContain(chaveConfirmou(7, QUANDO));
      expect(chaves()).toContain(chaveReservaDaFicha(7, QUANDO));
      expect(posseDe()).toMatchObject({ estado: 'viva', ate_wa_id: 10, respostas: 1 });
      expect(r.decisoes[0]).toMatchObject({ resultado: 'confirmou_ligacao', ficha: 'enviada' });
      // nenhum status de card muda
      expect((gerador.tabelas.agendamentos ?? [])[0]).toMatchObject({ id: 7, status: 'agendado', quando: QUANDO });
    }
  });

  it('a ficha sai UMA vez: depois da confirmação, outro "sim" não manda 2ª ficha', async () => {
    semear();
    await rodar();
    expect(h.ficha).toHaveBeenCalledTimes(1);
    (banco.tabelas.wa_mensagens ??= []).push({ id: 11, instancia: 'inst-io', telefone: TEL, is_group: false, from_me: false, from_api: null, tipo: 'texto', texto: 'sim', momment: iso(60_000) });
    await rodar();
    expect(h.ficha).toHaveBeenCalledTimes(1);
  });

  it('negativa, condição e pergunta vão ao modelo COM o fato da pendência; nada vai ao consultor e o card não muda', async () => {
    for (const texto of ['pode sim, obrigado', 'sim mas só depois das 16h', 'quem é?', 'agora não', 'não', 'talvez']) {
      recomecar();
      semear({ texto });
      await rodar();
      expect(ia.chamadas.length, texto).toBeGreaterThanOrEqual(1);
      expect(pedido(0), texto).toContain(fatoDaConfirmacao('Nilce', QUANDO));
      expect(h.ficha, texto).not.toHaveBeenCalled();
      expect(chaves()).not.toContain(chaveConfirmou(7, QUANDO));
      expect((gerador.tabelas.agendamentos ?? [])[0]).toMatchObject({ id: 7, status: 'agendado', quando: QUANDO });
    }
  });

  it('o modelo vê a conversa como confirmação ("pode sim, obrigado") e responde com confirmar_ligacao: a ficha sai uma vez, a bolha é a fixa', async () => {
    ia = modelo([{ bolhas: [], extra: { acao: 'confirmar_ligacao' } }]);
    semear({ texto: 'pode sim, obrigado' });
    const r = await rodar();
    expect(ia.chamadas).toHaveLength(1);
    expect(h.ficha).toHaveBeenCalledTimes(1);
    expect(h.enviar).toHaveBeenCalledTimes(1);
    expect(h.enviar.mock.calls[0]![0].bolha).toBe(BOLHA_FECHADO);
    expect(h.ficha.mock.invocationCallOrder[0]!).toBeLessThan(h.enviar.mock.invocationCallOrder[0]!);
    expect(r.decisoes[0]).toMatchObject({ resultado: 'confirmou_ligacao' });
  });

  it('o modelo que responde ligar_agora a uma resposta de confirmação (pergunta em aberto): sai EXATAMENTE 1 ficha, a "ELE PEDIU A LIGAÇÃO", e nenhuma de confirmação', async () => {
    ia = modelo([{ bolhas: [BOLHA_OUTRO], extra: { acao: 'ligar_agora' } }]);
    semear({ texto: 'pode sim, obrigado' });
    await rodar();
    expect(h.ficha).toHaveBeenCalledTimes(1);
    expect(String(h.ficha.mock.calls[0]![1])).toContain('ELE PEDIU A LIGAÇÃO');
    expect(String(h.ficha.mock.calls[0]![1])).not.toContain('CLIENTE CONFIRMOU');
    expect(chaves().filter(k => k.startsWith('ag5040_confirma:'))).toHaveLength(0);
    expect(chaves()).toContain(chaveLigarDoDia(7, DIA));
    // depois do "ligar agora" um "sim" não manda a ficha de confirmação
    (banco.tabelas.wa_mensagens ??= []).push({ id: 12, instancia: 'inst-io', telefone: TEL, is_group: false, from_me: false, from_api: null, tipo: 'texto', texto: 'sim', momment: iso(30_000) });
    await rodar();
    expect(h.ficha).toHaveBeenCalledTimes(1);
  });
});

describe('o "sim" com mídia no bloco e o modelo que confirma com condição', () => {
  const comMidia = (tipo: string, extra: Record<string, unknown> = {}) => (banco.tabelas.wa_mensagens ??= []).push({
    id: 9, instancia: 'inst-io', telefone: TEL, is_group: false, from_me: false, from_api: null, tipo, texto: null, momment: iso(3 * 60_000), ...extra,
  });

  it('"sim" + áudio (ou foto) no mesmo bloco NÃO confirma por regra: vai ao modelo, sem ficha', async () => {
    for (const tipo of ['audio', 'image']) {
      recomecar();
      semear({ texto: 'sim' });
      comMidia(tipo);
      await rodar();
      expect(h.ficha, tipo).not.toHaveBeenCalled();
      expect(ia.chamadas.length, tipo).toBeGreaterThanOrEqual(1);
      expect(chaves(), tipo).not.toContain(chaveConfirmou(7, QUANDO));
    }
  });

  it('"sim, mas só depois das 16h" com o modelo devolvendo confirmar_ligacao: sem ficha; o modelo é chamado de novo e responde como continuar', async () => {
    ia = modelo([{ bolhas: [], extra: { acao: 'confirmar_ligacao' } }, { bolhas: [BOLHA_OUTRO], extra: { acao: 'continuar' } }]);
    semear({ texto: 'sim, mas só depois das 16h' });
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
    expect(chaves()).not.toContain(chaveConfirmou(7, QUANDO));
    expect(ia.chamadas).toHaveLength(2);
    expect(pedido(1)).toContain('isso não é confirmar a ligação');
    expect(h.enviar).toHaveBeenCalledTimes(1);
    expect(h.enviar.mock.calls[0]![0].bolha).toBe(BOLHA_OUTRO);
  });

  it('condição dita em ÁUDIO ("sim, mas só às 16h", transcrito): o modelo devolve confirmar_ligacao e mesmo assim não sai ficha', async () => {
    ia = modelo([{ bolhas: [], extra: { acao: 'confirmar_ligacao' } }, { bolhas: [BOLHA_OUTRO], extra: { acao: 'continuar' } }]);
    semear({ texto: 'sim' });
    banco.tabelas.wa_mensagens = [];
    comMidia('audio', { media_url: 'https://exemplo.invalido/a.ogg', id: 10, momment: iso(2 * 60_000) });
    zerarCacheArmazem();
    await gravarMidiaCache({ msgId: 10, tipo: 'texto', texto: '(áudio transcrito) sim, mas só às 16h' });
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
    expect(chaves()).not.toContain(chaveConfirmou(7, QUANDO));
    expect(ia.chamadas).toHaveLength(2);
    expect(pedido(1)).toContain('isso não é confirmar a ligação');
  });

  it('o mesmo com dúvida ("pode ligar? quem é?") e com "não": sem ficha', async () => {
    for (const texto of ['pode ligar? quem é?', 'não, agora não dá', 'ok, às 15h']) {
      recomecar();
      ia = modelo([{ bolhas: [], extra: { acao: 'confirmar_ligacao' } }, { bolhas: [BOLHA_OUTRO], extra: { acao: 'continuar' } }]);
      semear({ texto });
      await rodar();
      expect(h.ficha, texto).not.toHaveBeenCalled();
    }
  });
});

describe('confirmar_ligacao sem pendência vale como continuar', () => {
  const MODELO_CONFIRMA_E_CONTINUA = () => modelo([{ bolhas: [], extra: { acao: 'confirmar_ligacao' } }, { bolhas: [BOLHA_OUTRO], extra: { acao: 'continuar' } }]);

  it('sem a pergunta feita (nenhuma pendência): nada vai ao consultor; o modelo é chamado de novo com o aviso e a resposta sai como continuar', async () => {
    ia = MODELO_CONFIRMA_E_CONTINUA();
    semear({ texto: 'pode sim, obrigado', pend: false });
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
    expect(ia.chamadas).toHaveLength(2);
    expect(pedido(1)).toContain('não há confirmação de ligação pendente');
    expect(h.enviar).toHaveBeenCalledTimes(1);
    expect(h.enviar.mock.calls[0]![0].bolha).toBe(BOLHA_OUTRO);
    expect(chaves()).not.toContain(chaveConfirmou(7, QUANDO));
  });

  it('um "sim" sem a pergunta (sem pendência) também vai ao modelo, nunca à ficha', async () => {
    semear({ texto: 'sim', pend: false });
    await rodar();
    expect(ia.chamadas.length).toBeGreaterThanOrEqual(1);
    expect(h.ficha).not.toHaveBeenCalled();
  });

  it('já confirmado (solar_confirmou existe): outra confirmação não manda 2ª ficha', async () => {
    ia = MODELO_CONFIRMA_E_CONTINUA();
    semear({ texto: 'pode sim, obrigado', extras: [{ key: chaveConfirmou(7, QUANDO), value: { estado: 'ficha_enviada' }, updated_at: iso(60_000) }] });
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
    expect(pedido(0)).not.toContain('ele ainda não confirmou');
  });

  it('resposta fora da janela (mais de 40 min depois do horário) não confirma', async () => {
    const tarde = new Date(AGORA.getTime() - 60 * 60_000).toISOString();   // a ligação era 1 h atrás
    semear({ texto: 'sim', quando: tarde, pend: true });
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
    expect(ia.chamadas.length).toBeGreaterThanOrEqual(1);
  });

  it('card cancelado: não confirma', async () => {
    semear({ texto: 'sim' });
    gerador.tabelas.agendamentos![0]!.status = 'cancelado';
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
  });
});

describe('a ficha que não sai não promete ligação ao cliente', () => {
  it('ficha ADIADA (provado que não saiu): nenhuma bolha de "Fechado!", sem solar_confirmou, a vez é solta para a próxima rodada', async () => {
    h.ficha.mockRejectedValue(new Error('linha em cooldown'));
    semear();
    const r = await rodar();
    expect(h.ficha).toHaveBeenCalledTimes(1);
    expect(h.enviar).not.toHaveBeenCalled();
    expect(chaves()).not.toContain(chaveConfirmou(7, QUANDO));
    expect(r.decisoes[0]).toMatchObject({ resultado: 'confirma_ficha_nao_saiu', ficha: 'adiada' });
    expect(posseDe().estado).toBe('viva');
    // a próxima rodada tenta de novo e agora sai
    h.ficha.mockReset().mockResolvedValue(undefined);
    await rodar();
    expect(h.ficha).toHaveBeenCalledTimes(1);
    expect(h.enviar).toHaveBeenCalledTimes(1);
    expect(chaves()).toContain(chaveConfirmou(7, QUANDO));
  });

  it('ficha INCERTA (timeout): nenhuma promessa, a conversa passa ao humano, solar_confirmou fecha a porta da 2ª ficha', async () => {
    h.ficha.mockRejectedValue(new Error('timeout'));
    semear();
    const r = await rodar();
    expect(h.enviar).not.toHaveBeenCalled();
    expect(posseDe().estado).toBe('passou_humano');
    expect(chaves()).toContain(chaveConfirmou(7, QUANDO));
    expect(r.decisoes[0]).toMatchObject({ resultado: 'passou_ao_humano', ficha: 'falhou' });
  });

  it('a reserva da ficha já existe (outra rodada mandou): sem 2ª ficha e sem bolha', async () => {
    semear({ extras: [{ key: chaveReservaDaFicha(7, QUANDO), value: { estado: 'enviada' }, updated_at: iso(60_000) }] });
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
    expect(h.enviar).not.toHaveBeenCalled();
  });
});

describe('ligar_agora no formato novo, com as mesmas travas', () => {
  const BOLHA_LIGAR = 'Combinado. Já avisei a consultora e ela te liga em instantes. Se ela não puder agora, te volto aqui com um horário.';
  beforeEach(() => { ia = modelo([{ bolhas: [BOLHA_LIGAR], extra: { acao: 'ligar_agora' } }]); });

  it('o pedido de ligar agora manda a ficha curta, com o cabeçalho e a linha do pedido novos', async () => {
    semear({ texto: 'pode me ligar agora?', pend: false });
    await rodar();
    expect(h.ficha).toHaveBeenCalledTimes(1);
    const t = String(h.ficha.mock.calls[0]![1]);
    console.log('LIGAR_AGORA (ficha):\n' + t);
    expect(t.split('\n')[0]).toBe('☀️📞 *SOLAR · LIGUE AGORA · ELE PEDIU A LIGAÇÃO*');
    expect(t).toContain('⏰ Pediu para ligar agora');
    expect(t).not.toContain('LIGAR AGORA:');
    expect(t.split('\n').length).toBeLessThanOrEqual(8);
    expect(h.ficha.mock.invocationCallOrder[0]!).toBeLessThan(h.enviar.mock.invocationCallOrder[0]!);
    expect(chaves()).toContain(chaveLigarDoDia(7, DIA));
  });

  it('a mesma trava por dia: um 2º pedido no mesmo dia não manda 2ª ficha', async () => {
    semear({ texto: 'liga agora', pend: false, extras: [{ key: chaveLigarDoDia(7, DIA), value: { estado: 'enviada' }, updated_at: iso(60_000) }] });
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
  });

  it('quem JÁ confirmou a ligação (ficha entregue) e depois pede "ligar agora": sem 2ª ficha e SEM silêncio; recebe o "Fechado!"', async () => {
    semear({ texto: 'liga agora', pend: true, extras: [{ key: chaveConfirmou(7, QUANDO), value: { estado: 'ficha_enviada' }, updated_at: iso(60_000) }] });
    const r = await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
    expect(h.enviar).toHaveBeenCalledTimes(1);
    expect(h.enviar.mock.calls[0]![0].bolha).toBe(BOLHA_FECHADO);
    expect(posseDe()).toMatchObject({ estado: 'viva', respostas: 1 });
    expect(r.decisoes[0]).toMatchObject({ resultado: 'ligar_agora_ja_confirmado' });
    expect(chaves().filter(k => k.startsWith('ag5040_ligar:'))).toHaveLength(0);
  });

  it('confirmação cuja ficha pode não ter saído (incerta) + "ligar agora": sem 2ª ficha, sem promessa; passa ao humano', async () => {
    semear({ texto: 'liga agora', pend: true, extras: [{ key: chaveConfirmou(7, QUANDO), value: { estado: 'ficha_incerta' }, updated_at: iso(60_000) }] });
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
    expect(h.enviar).not.toHaveBeenCalled();
    expect(posseDe().estado).toBe('passou_humano');
  });

  it('quem pediu "ligar agora" (ficha do dia saiu) e depois responde "sim" à pergunta: a confirmação não manda outra ficha', async () => {
    semear({ texto: 'sim', pend: true, extras: [{ key: chaveLigarDoDia(7, DIA), value: { estado: 'enviada' }, updated_at: iso(60_000) }] });
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
    expect(chaves().filter(k => k.startsWith('ag5040_confirma:'))).toHaveLength(0);
  });
});

describe('interruptor confirma_ligacao desligado: o comportamento de antes', () => {
  it('env 0: o "sim" não é capturado, o modelo não recebe o fato e confirmar_ligacao vira continuar', async () => {
    process.env.AGENTES5040_CONFIRMA_LIGACAO = '0';
    ia = modelo([{ bolhas: [], extra: { acao: 'confirmar_ligacao' } }, { bolhas: [BOLHA_OUTRO], extra: { acao: 'continuar' } }]);
    semear({ texto: 'sim' });
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
    expect(ia.chamadas.length).toBeGreaterThanOrEqual(1);
    expect(pedido(0)).not.toContain('ele ainda não confirmou');
    expect(chaves()).not.toContain(chaveConfirmou(7, QUANDO));
  });

  it('chave false no banco desliga igual', async () => {
    semear({ texto: 'sim' });
    (banco.tabelas.system_state ??= []).push({ key: 'ag5040_interruptores', value: { confirma_ligacao: false }, updated_at: iso(60_000) });
    zerarCacheInterruptores();
    await rodar();
    expect(h.ficha).not.toHaveBeenCalled();
    expect(ia.chamadas.length).toBeGreaterThanOrEqual(1);
  });
});
