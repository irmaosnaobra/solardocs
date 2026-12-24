import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { BancoFalso } from './bancoFalsoQuiz';

// QUIZ SOLAR NOVO (24/10/2026): horário do "agora", encaixe de +5 min, grade da vitrine, diagnóstico, claims, "falei" por POST,
// abandono (dentro e fora do horário, fila das 07:00), curioso sem "agora", modo teste sem envio e a compatibilidade das chaves antigas.
// Banco e WhatsApp em memória; nada alcança a rede.

const h = vi.hoisted(() => ({
  fechados: new Set<string>(),   // dias de agenda fechada dos sócios (agendaFechadaEm)
  cooldown: false,
  falhar: false,
  main: null as any,
  ger: null as any,
  enviados: [] as Array<{ numero: string; texto: string }>,
  capi: vi.fn(),
}));

vi.mock('../utils/supabase', () => ({ supabase: { from: (t: string) => h.main.from(t) } }));
vi.mock('../utils/supabaseGerador', () => ({ geradorComServiceKey: false, supabaseGerador: { from: (t: string) => h.ger.from(t) } }));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../services/agents/zapiClient', () => ({
  sendWhatsApp: vi.fn(async (numero: string, texto: string) => { if (h.falhar) throw new Error('z-api fora'); h.enviados.push({ numero, texto }); }),
  linhaEmCooldown: vi.fn(() => h.cooldown),
}));
vi.mock('../utils/metaCapi', async (orig) => ({ ...(await orig<typeof import('../utils/metaCapi')>()), enviarEventoMeta: h.capi }));
vi.mock('../services/agents/whatsapp/silenciar', async (orig) => ({
  ...(await orig<typeof import('../services/agents/whatsapp/silenciar')>()),
  estaBloqueado: vi.fn().mockResolvedValue(false),
}));
vi.mock('../services/agenda/agendaFechada', async (orig) => ({
  ...(await orig<typeof import('../services/agenda/agendaFechada')>()),
  agendaFechadaEm: (ymd: string) => h.fechados.has(ymd),
  agendaFechadaNoIso: () => false,
}));
vi.mock('../services/agenda/solarOcupacao', () => ({ ocupacoesSolar: vi.fn().mockResolvedValue([]) }));

import { sendWhatsApp } from '../services/agents/zapiClient';
import router from '../routes/ioSolar';
import { normalizarCelular } from '../routes/ioSolar';
import {
  horarioAgoraAberto, quandoDoAgora, montarVitrine, cabe, calcularDiagnostico, limparRespostas, limparRespostasExtra,
  montarObservacao, camposDoLead, decidirEMontar, GRADE_QUIZ_SEMANA, GRADE_QUIZ_SABADO, msDe,
} from '../services/io/solarQuiz';
import { decidirCaminho } from '../services/agenda/solarRota';
import { TEL_AVISO } from '../services/io/solarEquipe';
import { _limparCacheDivisao, SOLAR_DIVISAO_INICIO_2412 } from '../services/agenda/divisaoSolar';
import {
  runSolarQuizAvisosTick, avisarAgora, avisarAgendado, marcarFalei, camposDeRecuperacao, CHAVES, type PedidoAvisoAgora,
} from '../services/io/solarQuizAviso';
import { avisoAgora, avisoSaiuSemMarcar, aberturaSugerida, listaDas7, fichaDoAviso, segundoAviso } from '../services/io/solarQuizTextos';
import { confereRegraDoAviso, confereAvisoCurto } from './_regraAvisoNilce';

const app = express();
app.set('trust proxy', true);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/io/solar', router);

/** Instantes em Brasília (UTC-3). 2026-10-23 é sexta, 24 é sábado, 25 é domingo, 26 é segunda. */
const brt = (ymd: string, hhmm: string, seg = 0): number => Date.parse(`${ymd}T${hhmm}:${String(seg).padStart(2, '0')}-03:00`);
const SEXTA_14H = brt('2026-10-23', '14:00');
const MIN = 60_000;

const RESP_BOA = {
  conta: '400_800', cidade: 'Uberlândia-MG', tipo: 'casa', imovel: 'proprio', urgencia: 'ja', concorrente: 'sim', pagamento: 'vista', decisor: 'eu', grupoa: 'nao',
  telhado: 'ceramica', sombra: 'sol', aumento: 'nao', dor: 'sobe', tempo: 'meses', travou: 'caro', desejo: 'viajar', criterio: 'parcela',
};
const RESP_CURIOSA = { ...RESP_BOA, urgencia: 'pesquisando', decisor: 'outro', pagamento: 'naosei', imovel: 'alugado', concorrente: 'nao' };
const corpo = (extra: Record<string, unknown> = {}, resp: Record<string, unknown> = RESP_BOA) =>
  ({ nome: 'Ana Souza', tel: '5534991112222', respostas: resp, event_id: 'agd_abc123xyz', ...extra });

beforeEach(() => {
  _limparCacheDivisao();   // a divisão por conta de luz guarda a contagem de cards por 60 s
  h.main = new BancoFalso();
  h.ger = new BancoFalso();
  h.fechados.clear();
  h.enviados.length = 0; h.cooldown = false; h.falhar = false; vi.mocked(sendWhatsApp).mockClear();
  h.capi.mockReset().mockResolvedValue({ ok: true, status: 200 });
  process.env.AGENTES5040_FICHA = '0';
  delete process.env.SOLAR_QUIZ_ESCALA_THIAGO; delete process.env.SOLAR_QUIZ_FILA_MANHA; delete process.env.SOLAR_QUIZ_AVISOS_OFF;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(SEXTA_14H);
});
afterEach(() => { vi.useRealTimers(); });

// ── horário ──────────────────────────────────────────────────────────────────
describe('o horário do atendimento direto', () => {
  it('sexta 17:59 sim, sexta 18:00 não, sábado 11:59 sim, sábado 12:00 não, domingo não', () => {
    expect(horarioAgoraAberto(brt('2026-10-23', '17:59', 59))).toBe(true);
    expect(horarioAgoraAberto(brt('2026-10-23', '18:00'))).toBe(false);
    expect(horarioAgoraAberto(brt('2026-10-24', '11:59', 59))).toBe(true);
    expect(horarioAgoraAberto(brt('2026-10-24', '12:00'))).toBe(false);
    expect(horarioAgoraAberto(brt('2026-10-25', '10:00'))).toBe(false);
  });
  it('abre às 07:00 (06:59 ainda não) e feriado nacional fecha', () => {
    expect(horarioAgoraAberto(brt('2026-10-26', '06:59', 59))).toBe(false);
    expect(horarioAgoraAberto(brt('2026-10-26', '07:00'))).toBe(true);
    expect(horarioAgoraAberto(brt('2026-11-02', '10:00'))).toBe(false);   // Finados
  });
});

describe('o minuto real da ligação do "agora"', () => {
  it('é o próximo múltiplo de 5 min com pelo menos 5 min de folga', () => {
    const iso = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(11, 16);
    expect(iso(quandoDoAgora(brt('2026-10-23', '14:00', 0)))).toBe('14:05');
    expect(iso(quandoDoAgora(brt('2026-10-23', '14:00', 1)))).toBe('14:10');
    expect(iso(quandoDoAgora(brt('2026-10-23', '14:02')))).toBe('14:10');
    expect(iso(quandoDoAgora(brt('2026-10-23', '14:55')))).toBe('15:00');
    expect(quandoDoAgora(SEXTA_14H) % (5 * MIN)).toBe(0);
    expect(quandoDoAgora(SEXTA_14H) - SEXTA_14H).toBeGreaterThanOrEqual(5 * MIN);
  });
  it('o encaixe soma 5 min por vez', () => {
    expect(quandoDoAgora(SEXTA_14H, 1)).toBe(quandoDoAgora(SEXTA_14H) + 5 * MIN);
    expect(quandoDoAgora(SEXTA_14H, 3)).toBe(quandoDoAgora(SEXTA_14H) + 15 * MIN);
  });
});

// ── vitrine ──────────────────────────────────────────────────────────────────
describe('a vitrine do quiz (grade nova, só a Nilce)', () => {
  const dec = () => ({ ...decidirCaminho(limparRespostas(RESP_BOA), null, 'x'), caminho: 'ligacao' as const, candidatos: ['Nilce'] });
  it('a grade é de 07:00 a 17:30 na semana e de 07:00 a 11:30 no sábado, de 30 em 30', () => {
    expect(GRADE_QUIZ_SEMANA[0]).toBe('07:00'); expect(GRADE_QUIZ_SEMANA[GRADE_QUIZ_SEMANA.length - 1]).toBe('17:30'); expect(GRADE_QUIZ_SEMANA).toHaveLength(22);
    expect(GRADE_QUIZ_SABADO[0]).toBe('07:00'); expect(GRADE_QUIZ_SABADO[GRADE_QUIZ_SABADO.length - 1]).toBe('11:30'); expect(GRADE_QUIZ_SABADO).toHaveLength(10);
  });
  it('dois dias de atendimento, o sábado entra e o domingo não', () => {
    const dias = montarVitrine(dec(), [], SEXTA_14H, { grade: 'quiz' });
    expect(dias.map(d => d.ymd)).toEqual(['2026-10-23', '2026-10-24']);
    expect(dias[0].horas[0].h).toBe('14:30');            // 30 min de antecedência
    expect(dias[1].horas[0].h).toBe('07:00');
    expect(dias[1].horas[dias[1].horas.length - 1].h).toBe('11:30');
    expect(dias[0].horas.every(x => x.dono === 'Nilce')).toBe(true);
    const depoisDoSabado = montarVitrine(dec(), [], brt('2026-10-24', '12:30'), { grade: 'quiz' });
    expect(depoisDoSabado.map(d => d.ymd)).toEqual(['2026-10-26', '2026-10-27']);
  });
  it('horário ocupado sai da vitrine, e o agendar faz a MESMA pergunta', () => {
    const ocup = [{ dono: 'Nilce', ini: brt('2026-10-23', '15:00'), fim: brt('2026-10-23', '15:15') }];
    const d = dec();
    expect(montarVitrine(d, ocup, SEXTA_14H, { grade: 'quiz' })[0].horas.map(x => x.h)).not.toContain('15:00');
    expect(cabe('ligacao', '2026-10-23', '15:00', 'Nilce', d, ocup, SEXTA_14H, { grade: 'quiz' })).toBe(false);
    expect(cabe('ligacao', '2026-10-23', '15:30', 'Nilce', d, ocup, SEXTA_14H, { grade: 'quiz' })).toBe(true);
    expect(cabe('ligacao', '2026-10-24', '07:00', 'Nilce', d, ocup, SEXTA_14H, { grade: 'quiz' })).toBe(true);   // sábado cedo
    expect(cabe('ligacao', '2026-10-24', '12:00', 'Nilce', d, ocup, SEXTA_14H, { grade: 'quiz' })).toBe(false);
    expect(cabe('ligacao', '2026-10-25', '09:00', 'Nilce', d, ocup, SEXTA_14H, { grade: 'quiz' })).toBe(false); // domingo
  });
  it('sem a opção, a grade antiga fica como estava (08:00 a 16:30, sem sábado)', () => {
    const d = dec();
    expect(cabe('ligacao', '2026-10-24', '09:00', 'Nilce', d, [], SEXTA_14H)).toBe(false);
    expect(cabe('ligacao', '2026-10-23', '17:00', 'Nilce', d, [], SEXTA_14H)).toBe(false);
  });
  it('o curioso também ganha vitrine, mas continua curioso', () => {
    const r = decidirEMontar(limparRespostas(RESP_CURIOSA), null, [], SEXTA_14H, 'x', { grade: 'quiz' });
    expect(r.dec.caminho).toBe('curioso');
    expect(r.dias.length).toBe(2);
  });
});

// ── diagnóstico ──────────────────────────────────────────────────────────────
describe('o diagnóstico (sem preço)', () => {
  it('a conta que fica é R$ 99, a economia é o resto, e o kWh é o mesmo da ficha', () => {
    const d = calcularDiagnostico(limparRespostas(RESP_BOA), limparRespostasExtra(RESP_BOA))!;
    expect(d.conta_mes).toBe(600);
    expect(d.kwh_mes).toBe(571);                    // 600 / 1,05, a régua da ficha
    expect(d.conta_depois).toBe(99);
    expect(d.economia_mes).toBe(501);
    expect(d.economia_ano).toBe(501 * 12);
    expect(d.ano).toBe(600 * 12);
    expect(d.cinco_anos).toBe(600 * 60);
    expect(d.placas).toBeGreaterThanOrEqual(4);
    expect(d.kwp).toBeCloseTo(d.placas * 0.61, 2);
    expect(d.area_m2).toBe(Math.round(d.placas * 2.7));
    expect(d.geracao_kwh_mes).toBeGreaterThanOrEqual(d.kwh_mes);   // gera o que ela consome, ou mais
  });
  it('conta pequena tem no mínimo 4 placas; aumento de consumo pede mais placas', () => {
    const peq = calcularDiagnostico(limparRespostas({ ...RESP_BOA, conta: 'ate400' }), null)!;
    expect(peq.placas).toBe(4);
    const base = calcularDiagnostico(limparRespostas({ ...RESP_BOA, conta: '1200_mais' }), { aumento: 'nao' })!;
    const mais = calcularDiagnostico(limparRespostas({ ...RESP_BOA, conta: '1200_mais' }), { aumento: 'carro' })!;
    expect(mais.placas).toBeGreaterThan(base.placas);
  });
  it('Grupo A: conta_depois é null (a demanda continua sendo cobrada)', () => {
    const d = calcularDiagnostico(limparRespostas({ ...RESP_BOA, conta: '1200_mais', grupoa: 'sim' }), null)!;
    expect(d.conta_depois).toBeNull();
    expect(d.economia_mes).toBeNull();
    expect(d.economia_ano).toBeNull();
    expect(d.placas).toBeGreaterThanOrEqual(4);     // placas, kWp, área e geração continuam
    expect(d.kwp).toBeGreaterThan(0); expect(d.area_m2).toBeGreaterThan(0); expect(d.geracao_kwh_mes).toBeGreaterThan(0);
  });
  it('faixa aberta em cima (1200_mais e a legada 5000_mais) marca o diagnóstico como piso; as outras não têm a chave', () => {
    expect(calcularDiagnostico(limparRespostas({ ...RESP_BOA, conta: '1200_mais' }), null)).toMatchObject({ piso: true, conta_mes: 1201, economia_mes: 1102 });
    expect(calcularDiagnostico(limparRespostas({ ...RESP_BOA, conta: '5000_mais' }), null)?.piso).toBe(true);
    for (const conta of ['ate400', '400_800', '800_1200', '2000_5000']) {
      expect(calcularDiagnostico(limparRespostas({ ...RESP_BOA, conta }), null)).not.toHaveProperty('piso');
    }
  });
  it('2000_mais (a faixa de cima desde 03/12/2026) nos textos: piso, nunca crava R$ 2.001; diz "mais de" e "a partir de"', () => {
    const resp = limparRespostas({ ...RESP_BOA, conta: '2000_mais' });
    expect(resp.conta).toBe('2000_mais');
    const diag = calcularDiagnostico(resp, null)!;
    expect(diag).toMatchObject({ piso: true, conta_mes: 2001, kwh_mes: 1906 });
    const extra = limparRespostasExtra(RESP_BOA);
    const d = { nome: 'Ana Souza', tel: '5534991112222', nota: 93, cidadeUf: 'Uberlândia-MG', resp, extra, diag, kwh: diag.kwh_mes };
    const abertura = aberturaSugerida(d);
    expect(abertura).not.toContain('2.001');
    expect(abertura).toMatch(/dá para economizar mais de R\$ [\d.]+ por mês\./);
    const ficha = fichaDoAviso(d).join('\n');
    expect(ficha).not.toContain('2.001');
    expect(ficha).toContain('Conta: Acima de R$ 2.000');
    expect(ficha).toContain('Consumo: a partir de 1.906 kWh');
    expect(avisoAgora(d, '14:05', 'C')).not.toContain('2.001');
    // A faixa nova de R$ 1.200 a R$ 2.000 é fechada: "cerca de".
    const meio = calcularDiagnostico(limparRespostas({ ...RESP_BOA, conta: '1200_2000' }), null)!;
    expect(meio.piso).toBeUndefined();
    expect(fichaDoAviso({ ...d, resp: limparRespostas({ ...RESP_BOA, conta: '1200_2000' }), diag: meio, kwh: meio.kwh_mes }).join('\n')).toContain('Consumo: cerca de 1.524 kWh');
  });
  it('1200_mais nos textos: nunca crava R$ 1.201; diz "mais de" e "a partir de"', () => {
    const resp = limparRespostas({ ...RESP_BOA, conta: '1200_mais' });
    const diag = calcularDiagnostico(resp, null)!;
    const extra = limparRespostasExtra(RESP_BOA);
    const d = { nome: 'Ana Souza', tel: '5534991112222', nota: 93, cidadeUf: 'Uberlândia-MG', resp, extra, diag, kwh: diag.kwh_mes };
    const abertura = aberturaSugerida(d);
    expect(abertura).not.toContain('1.201');
    expect(abertura).toContain('dá para economizar mais de R$ 1.102 por mês.');
    const ficha = fichaDoAviso(d).join('\n');
    expect(ficha).not.toContain('1.201');
    expect(ficha).toMatch(/Diagnóstico: a partir de \d+ placas, [\d,]+ kWp, economia de mais de R\$ 1\.102 por mês/);
    expect(ficha).toContain('Consumo: a partir de 1.144 kWh');
    expect(avisoAgora(d, '14:05', 'C')).not.toContain('1.201');
    // Faixa fechada segue "cerca de".
    const normal = aberturaSugerida({ nome: d.nome, cidadeUf: d.cidadeUf, extra, diag: calcularDiagnostico(limparRespostas(RESP_BOA), null) });
    expect(normal).toContain('cerca de R$ 501 por mês');
  });
  it('Grupo A nos textos: o diagnóstico sai sem economia e com "Grupo A: conferir a demanda"', () => {
    const resp = limparRespostas({ ...RESP_BOA, conta: '1200_mais', grupoa: 'sim' });
    const diag = calcularDiagnostico(resp, null);
    const t = fichaDoAviso({ nome: 'Ana Souza', tel: '5534991112222', nota: 93, cidadeUf: 'Uberlândia-MG', resp, extra: limparRespostasExtra(RESP_BOA), diag, kwh: 3000 }).join('\n');
    const linha = t.split('\n').find(l => l.startsWith('Diagnóstico:'))!;
    expect(linha).toMatch(/^Diagnóstico: a partir de \d+ placas, [\d,]+ kWp · Grupo A: conferir a demanda$/);   // 1200_mais é faixa aberta: piso
    expect(linha).not.toContain('economia');
    expect(t).not.toContain('dá para economizar');
    const obs = montarObservacao(resp, decidirCaminho(resp, null, 'x'), null, false, { diag });
    expect(obs).toContain('Grupo A: conferir a demanda');
  });
});

// ── compatibilidade ──────────────────────────────────────────────────────────
describe('as chaves e os valores antigos continuam valendo', () => {
  it('limparRespostas devolve só as chaves antigas, com os mesmos valores', () => {
    const r = limparRespostas(RESP_BOA);
    expect(Object.keys(r).sort()).toEqual(['cidade', 'concorrente', 'conta', 'decisor', 'grupoa', 'imovel', 'pagamento', 'tipo', 'urgencia']);
    expect(r).toMatchObject({ conta: '400_800', tipo: 'casa', imovel: 'proprio', urgencia: 'ja', concorrente: 'sim', pagamento: 'vista', decisor: 'eu', grupoa: 'nao', cidade: 'Uberlândia-MG' });
    // As 5 faixas de 03/12/2026, a 1200_mais (de 23/11 a 03/12) e as 6 de antes (o rascunho já gravado guarda a chave antiga e o hidratarLead a relê).
    for (const conta of ['ate400', '400_800', '800_1200', '1200_2000', '2000_mais', '1200_mais', 'ate300', '300_600', '600_1050', '1050_2000', '2000_5000', '5000_mais']) expect(limparRespostas({ conta }).conta).toBe(conta);
  });
  it('as respostas novas não entram na nota', () => {
    const a = decidirCaminho(limparRespostas(RESP_BOA), null, 'x').pontos;
    const b = decidirCaminho(limparRespostas({ conta: RESP_BOA.conta, urgencia: 'ja', decisor: 'eu', pagamento: 'vista', imovel: 'proprio', concorrente: 'sim' }), null, 'x').pontos;
    expect(a).toBe(b);
  });
  it('as respostas novas: código fora da lista vira null e "travou" some se o tempo é "agora"', () => {
    const x = limparRespostasExtra({ telhado: 'palha', sombra: 'sol', tempo: 'agora', travou: 'caro' });
    expect(x.telhado).toBeNull();
    expect(x.sombra).toBe('sol');
    expect(x.travou).toBeNull();
    expect(limparRespostasExtra({ tempo: 'ano', travou: 'valia' }).travou).toBe('valia');
  });
  it('a ficha antiga (sem as respostas novas) sai idêntica; a nova só acrescenta linhas', () => {
    const resp = limparRespostas(RESP_BOA);
    const dec = decidirCaminho(resp, null, 'x');
    const velha = montarObservacao(resp, dec, null, false);
    expect(velha.split('\n')[0]).toBe('LP SOLAR QUIZ · Casa · LIGAÇÃO');
    expect(velha).not.toMatch(/Telhado|Diagnóstico/);
    const nova = montarObservacao(resp, dec, null, false, { respostas: limparRespostasExtra(RESP_BOA), diag: calcularDiagnostico(resp, null) });
    for (const linha of velha.split('\n')) expect(nova.split('\n')).toContain(linha);
    expect(nova).toMatch(/Telhado: Cerâmica/);
    expect(nova).toMatch(/Diagnóstico: \d+ placas/);
    const nomes = camposDoLead(resp, dec).map(c => c.name);
    expect(nomes).toContain('Consumo'); expect(nomes).toContain('Quem decide'); expect(nomes).toContain('Pagamento');
    expect(nomes).not.toContain('Telhado');
  });
  it('o card do "agora" tem a 1ª linha exata, e o caminho dele é ligação', () => {
    const resp = limparRespostas(RESP_BOA);
    const obs = montarObservacao(resp, decidirCaminho(resp, null, 'x'), null, false, { agora: true });
    expect(obs.split('\n')[0]).toBe('LP SOLAR QUIZ · AGORA');
  });
  it('celular: só com o 9 depois do DDD; tira o 55 só se sobrarem 10 ou 11 dígitos', () => {
    expect(normalizarCelular('(34) 99111-2222')).toBe('5534991112222');
    expect(normalizarCelular('5534991112222')).toBe('5534991112222');
    expect(normalizarCelular('034991112222')).toBe('5534991112222');
    expect(normalizarCelular('553433332222')).toBeNull();      // fixo
    expect(normalizarCelular('3499111222')).toBeNull();        // faltou dígito
  });
});

// ── textos ───────────────────────────────────────────────────────────────────
describe('os textos dos avisos', () => {
  const resp = limparRespostas(RESP_BOA);
  const dados = (extra: Partial<Parameters<typeof fichaDoAviso>[0]> = {}) => ({
    nome: 'Ana Souza', tel: '5534991112222', nota: 93, cidadeUf: 'Uberlândia-MG', resp, extra: limparRespostasExtra(RESP_BOA),
    diag: calcularDiagnostico(resp, null), kwh: 952, ...extra,
  });
  it('T1 (ligar agora, 17/12/2026): formato curto, uma linha de dado por emoji, link para chamar e link do falei', () => {
    const t = avisoAgora(dados(), '14:05', 'CODIGO123abc');
    expect(t.split('\n')).toEqual([
      '☀️📞 *SOLAR · LIGUE AGORA · NOTA 93 · MUITO QUENTE*',
      '👤 *Ana Souza* · Uberlândia-MG',
      '⏰ Chegou hoje, 14:05',
      '⚡ Conta de luz: R$ 400 a R$ 800 · cerca de 952 kWh',
      '🏠 Imóvel: Próprio · Prazo: O quanto antes, este mês',
      '💡 Dor: A conta sobe todo ano · Quer: Viajar com a família · Travou: Achou caro',
      '📲 Toque para chamar: https://wa.me/5534991112222',
      '✅ Falou com o cliente? Toque aqui: https://api.solardoc.app/io/solar/falei/CODIGO123abc',
    ]);
    confereAvisoCurto(t);
    // Saíram: a abertura sugerida, o diagnóstico de placas, telhado, sombra, tipo, "vai aumentar", "mais importante", decide, paga, orçamento, origem e o aviso de 1.000 kWh.
    for (const fora of ['ABERTURA', 'Oi, Ana', 'Diagnóstico', 'placas', 'Telhado', 'Sombra', 'Tipo:', 'Vai aumentar', 'Mais importante', 'Decide', 'Paga', 'orçamento', 'ORIGEM', 'Qualifica visita']) {
      expect(t, fora).not.toContain(fora);
    }
  });
  it('T1: o lead do Thiago, da Nilce, da Giovanna e sem dono recebem o MESMO texto', () => {
    const base = avisoAgora(dados(), '14:05', 'C');
    for (const d of ['Thiago', 'Nilce', 'Giovanna', 'Diego', undefined]) expect(avisoAgora(dados({ dono: d }), '14:05', 'C')).toBe(base);
  });
  it('T2 (saiu sem marcar): a linha 🚪 diz onde saiu, o card dá "Na sua agenda" e sem card vale "Chegou hoje"; igual para todos os donos', () => {
    const sem = avisoSaiuSemMarcar(dados(), 'whatsapp', '14:05', 'C').split('\n');
    expect(sem).toEqual([
      '☀️📞 *SOLAR · LIGUE AGORA · NOTA 93 · MUITO QUENTE*',
      '🚪 Saiu: Na tela do WhatsApp, antes de ver o diagnóstico',
      '👤 *Ana Souza* · Uberlândia-MG',
      '⏰ Chegou hoje, 14:05',
      '⚡ Conta de luz: R$ 400 a R$ 800 · cerca de 952 kWh',
      '🏠 Imóvel: Próprio · Prazo: O quanto antes, este mês',
      '💡 Dor: A conta sobe todo ano · Quer: Viajar com a família · Travou: Achou caro',
      '📲 Toque para chamar: https://wa.me/5534991112222',
      '✅ Falou com o cliente? Toque aqui: https://api.solardoc.app/io/solar/falei/C',
    ]);
    const agora = brt('2026-10-24', '07:00');
    const comCard = avisoSaiuSemMarcar(dados(), 'horarios', '14:05', 'C', brt('2026-10-26', '08:00'), agora).split('\n');
    expect(comCard[1]).toBe('🚪 Saiu: Na escolha do horário, sem marcar');
    expect(comCard[3]).toBe('📅 Na sua agenda: seg 26/10, 08:00');
    expect(avisoSaiuSemMarcar(dados(), 'diagnostico', '14:05', 'C')).toContain('🚪 Saiu: No diagnóstico, sem clicar no especialista');
    for (const d of ['Thiago', 'Nilce', 'Giovanna', 'Diego', undefined]) expect(avisoSaiuSemMarcar(dados({ dono: d }), 'whatsapp', '14:05', 'C')).toBe(sem.join('\n'));
    confereAvisoCurto(sem.join('\n'));
    confereAvisoCurto(comCard.join('\n'));
    expect(sem.join('\n')).not.toContain('SAIU SEM MARCAR');
  });
  it('a escala da nota no cabeçalho: 90 a 100 muito quente, 80 quente, 70 bom, 60 morno, abaixo de 60 frio', () => {
    const cab = (nota: number) => avisoAgora(dados({ nota }), '14:05', 'C').split('\n')[0];
    expect([100, 90, 89, 80, 79, 70, 69, 60, 59, 0].map(cab)).toEqual([
      '☀️📞 *SOLAR · LIGUE AGORA · NOTA 100 · MUITO QUENTE*', '☀️📞 *SOLAR · LIGUE AGORA · NOTA 90 · MUITO QUENTE*',
      '☀️📞 *SOLAR · LIGUE AGORA · NOTA 89 · QUENTE*', '☀️📞 *SOLAR · LIGUE AGORA · NOTA 80 · QUENTE*',
      '☀️📞 *SOLAR · LIGUE AGORA · NOTA 79 · BOM*', '☀️📞 *SOLAR · LIGUE AGORA · NOTA 70 · BOM*',
      '☀️📞 *SOLAR · LIGUE AGORA · NOTA 69 · MORNO*', '☀️📞 *SOLAR · LIGUE AGORA · NOTA 60 · MORNO*',
      '☀️📞 *SOLAR · LIGUE AGORA · NOTA 59 · FRIO*', '☀️📞 *SOLAR · LIGUE AGORA · NOTA 0 · FRIO*',
    ]);
  });
  it('T1: conta, imóvel e prazo sem resposta viram "Não respondeu"; dor, desejo e travou somem (e a linha, se ficar vazia); "Travou" só se a pergunta apareceu', () => {
    const vazio = { telhado: null, sombra: null, aumento: null, dor: null, tempo: null, travou: null, desejo: null, criterio: null };
    const t = avisoAgora(dados({ resp: limparRespostas({}), extra: vazio, kwh: null, diag: null }), '14:05', 'C');
    expect(t.split('\n')).toEqual([
      '☀️📞 *SOLAR · LIGUE AGORA · NOTA 93 · MUITO QUENTE*',
      '👤 *Ana Souza* · Uberlândia-MG',
      '⏰ Chegou hoje, 14:05',
      '⚡ Conta de luz: Não respondeu',
      '🏠 Imóvel: Não respondeu · Prazo: Não respondeu',
      '📲 Toque para chamar: https://wa.me/5534991112222',
      '✅ Falou com o cliente? Toque aqui: https://api.solardoc.app/io/solar/falei/C',
    ]);
    const agora = avisoAgora(dados({ extra: limparRespostasExtra({ tempo: 'agora', dor: 'sobe' }), kwh: 1500 }), '14:05', 'C');
    expect(agora).toContain('💡 Dor: A conta sobe todo ano\n');
    expect(agora).not.toContain('Travou');
    expect(agora).not.toContain('Qualifica visita');
    expect(agora).toContain('cerca de 1.500 kWh');
  });
  it('T1 em faixa aberta em cima: "a partir de", nunca "cerca de"', () => {
    const resp2000 = limparRespostas({ ...RESP_BOA, conta: '2000_mais' });
    const t = avisoAgora(dados({ resp: resp2000, kwh: 1906 }), '14:05', 'C');
    expect(t).toContain('⚡ Conta de luz: Acima de R$ 2.000 · a partir de 1.906 kWh');
  });
  it('T1a: a abertura sai uma frase por linha, com o gancho do desejo e a pergunta da objeção', () => {
    const a = aberturaSugerida(dados());
    expect(a.split('\n')).toEqual([
      'Oi, Ana!', 'Aqui é a Nilce, da Irmãos na Obra.', 'Fiz a conta com as suas respostas.',
      expect.stringMatching(/^Em Uberlândia, dá para economizar cerca de R\$ 501 por mês\.$/),
      'Você marcou que quer viajar mais.', 'Posso te mostrar como ficaria a parcela?',
    ]);
  });
  it('T3 (lista das 07:00, 17/12/2026): uma linha por cliente, com o link para chamar; igual para todos', () => {
    const t = listaDas7([
      { nome: 'Ana', nota: 80, cidadeUf: 'Uberlândia-MG', conta: 'R$ 600 a R$ 1.050', onde: 'diagnostico', tel: '5534991112222' },
      { nome: 'Beto', nota: 70, cidadeUf: 'Araguari-MG', conta: 'Até R$ 300', onde: 'whatsapp', tel: '5534988887777' },
      { nome: 'Cida', nota: 65, cidadeUf: 'Catalão-GO', conta: 'Até R$ 300', onde: 'horarios', tel: '5564988887777' },
    ]);
    expect(t.split('\n')).toEqual([
      '☀️📞 *SOLAR · LIGUE AGORA · 3 FORA DO HORÁRIO*',
      'Saíram do quiz fora do horário, sem marcar. Toque no link para chamar.',
      '',
      '🔥 *Ana* · 80 · Uberlândia-MG · Conta R$ 600 a R$ 1.050 · Saiu no diagnóstico · https://wa.me/5534991112222',
      '🟢 *Beto* · 70 · Araguari-MG · Conta Até R$ 300 · Saiu na tela do WhatsApp · https://wa.me/5534988887777',
      '🟡 *Cida* · 65 · Catalão-GO · Conta Até R$ 300 · Saiu na escolha do horário · https://wa.me/5564988887777',
    ]);
    confereAvisoCurto(t, { lista: true });
    expect(t).not.toContain('BOM DIA');
    expect(t).not.toContain('LIGAR HOJE');
  });
  it('T3: ordena da maior nota para a menor, e o empate fica na ordem que veio', () => {
    const it1 = (nome: string, nota: number) => ({ nome, nota, cidadeUf: 'X-MG', conta: 'Até R$ 300', onde: 'diagnostico' as const, tel: '5534991112222' });
    const t = listaDas7([it1('Baixa', 55), it1('Alta', 95), it1('Meio A', 75), it1('Meio B', 75)]);
    const nomes = t.split('\n').filter(l => / · \d+ · X-MG/.test(l)).map(l => l.replace(/^\S+ \*/, '').replace(/\* · .*$/, ''));
    expect(nomes).toEqual(['Alta', 'Meio A', 'Meio B', 'Baixa']);
    expect(t).toContain('🔴 *Baixa* · 55');
  });
  it('T3: o card do cliente entra como "📅 ..." antes do link, e só quando ele já tem card; sem cidade, a cidade some', () => {
    const t = listaDas7([
      { nome: 'Ana', nota: 80, cidadeUf: 'X-MG', conta: 'Até R$ 300', onde: 'diagnostico', tel: '5534991112222', quando: brt('2026-10-26', '08:00') },
      { nome: 'Beto', nota: 70, cidadeUf: '', conta: '', onde: 'diagnostico', tel: '5534988887777' },
    ], brt('2026-10-24', '07:00'));
    expect(t).toContain('🔥 *Ana* · 80 · X-MG · Conta Até R$ 300 · Saiu no diagnóstico · 📅 seg 26/10, 08:00 · https://wa.me/5534991112222');
    expect(t).toContain('🟢 *Beto* · 70 · Conta Não respondeu · Saiu no diagnóstico · https://wa.me/5534988887777');
  });
  it('T4: emoji da nota, nota no título, cidade em linha própria e o link', () => {
    const t = segundoAviso({ nome: 'Ana Souza', nota: 85, cidadeUf: 'Uberlândia-MG', tel: '5534991112222' }, 'COD12345678');
    expect(t.split('\n')).toEqual([
      '⏰ 🔥 *ANA SOUZA ESPERANDO · NOTA 85 · LIGAR AGORA*',
      'Faz 5 minutos que o aviso chegou e o link ainda não foi tocado.',
      'Cidade: Uberlândia-MG',
      'WhatsApp: https://wa.me/5534991112222',
      'Já falou com Ana Souza? Toque aqui: https://api.solardoc.app/io/solar/falei/COD12345678',
    ]);
    confereRegraDoAviso(t);
  });
  it('o número da Nilce e o do Thiago existem (as chaves são minúsculas)', () => {
    expect(TEL_AVISO['nilce']).toBeTruthy();
    expect(TEL_AVISO['thiago']).toBeTruthy();
    expect((TEL_AVISO as Record<string, string>)['Nilce']).toBeUndefined();
  });
});

// ── claims, "falei" e lembretes (service) ────────────────────────────────────
const LEAD = 'quiz_3491112222';
const pedido = (extra: Partial<PedidoAvisoAgora> = {}): PedidoAvisoAgora => {
  const resp = limparRespostas(RESP_BOA);
  return {
    cardId: 77, lead: LEAD, quandoMs: SEXTA_14H + 5 * MIN,
    ficha: { nome: 'Ana Souza', tel: '5534991112222', nota: 93, cidadeUf: 'Uberlândia-MG', resp, extra: limparRespostasExtra(RESP_BOA), diag: calcularDiagnostico(resp, null), kwh: 952 },
    ...extra,
  };
};
const codigoDoAviso = (card = 77): string => h.main.tabela('system_state').find((l: any) => l.key === CHAVES.avisoAgora + card).value.codigo;
const paraNilce = () => h.enviados.filter(e => e.numero === TEL_AVISO['nilce']);
const paraThiago = () => h.enviados.filter(e => e.numero === TEL_AVISO['thiago']);

function semearLead(ger: any, id: string, p: { nome?: string; tel?: string; atividade: number; resp?: Record<string, unknown>; agendado?: number | null; caminho?: string; cidade?: string; consultor?: string }) {
  const resp = p.resp ?? RESP_BOA;
  ger.tabela('leads_meta').push({
    lead_id: id, nome: p.nome ?? 'Ana Souza', whatsapp: p.tel ?? '5534991112222', cidade: p.cidade ?? 'Uberlândia-MG', agendado_id: p.agendado ?? null,
    ...(p.consultor ? { consultor: p.consultor } : {}),
    form_id: 'quiz_solar', created_time: new Date(p.atividade).toISOString(),
    field_data: [{ name: 'Pontos', values: ['93'] }, { name: 'Caminho', values: [p.caminho ?? 'ligacao'] },
      ...camposDeRecuperacao(limparRespostas(resp), limparRespostasExtra(resp), p.atividade)],
  });
}

describe('o aviso "agora" e o claim por insert', () => {
  it('manda uma bolha só para a Nilce e NÃO manda de novo para o mesmo lead', async () => {
    const a = await avisarAgora(pedido(), SEXTA_14H);
    const b = await avisarAgora(pedido(), SEXTA_14H + 1000);
    expect(a).toEqual({ enviado: true, motivo: 'enviado' });
    expect(b).toEqual({ enviado: false, motivo: 'ja_avisado' });
    expect(paraNilce()).toHaveLength(1);
    expect(h.enviados).toHaveLength(1);
    expect(paraNilce()[0].texto).toContain(`/io/solar/falei/${codigoDoAviso()}`);
    expect(h.main.tabela('system_state').filter((l: any) => l.key === CHAVES.avisoAgora + 77)).toHaveLength(1);
  });
  it('duas chamadas ao mesmo tempo também mandam uma só', async () => {
    await Promise.all([avisarAgora(pedido(), SEXTA_14H), avisarAgora(pedido(), SEXTA_14H)]);
    expect(h.enviados).toHaveLength(1);
  });
  it('com a ficha do 5040 ligada o aviso AINDA sai, e a ficha é a que fica de fora (aviso_antigo:<id>)', async () => {
    process.env.AGENTES5040_FICHA = '1'; process.env.AGENTES5040_HMAC = 'segredo-de-teste';
    const { zerarCacheInterruptores } = await import('../services/agentes5040/interruptores');
    zerarCacheInterruptores();
    const r = await avisarAgora(pedido(), SEXTA_14H);
    process.env.AGENTES5040_FICHA = '0'; delete process.env.AGENTES5040_HMAC; zerarCacheInterruptores();
    expect(r).toEqual({ enviado: true, motivo: 'enviado' });
    expect(paraNilce()).toHaveLength(1);
    expect(h.main.tabela('system_state').some((l: any) => l.key === 'aviso_antigo:77')).toBe(true);
    expect(h.main.tabela('system_state').some((l: any) => l.key === CHAVES.avisoAgora + 77)).toBe(true);
  });
  it('SOLAR_QUIZ_AVISOS_OFF=1 cala tudo', async () => {
    process.env.SOLAR_QUIZ_AVISOS_OFF = '1';
    expect((await avisarAgora(pedido(), SEXTA_14H)).motivo).toBe('desligado');
    expect(h.enviados).toHaveLength(0);
  });
});

describe('anti-ban: o carimbo no balde da linha e o robô registrado', () => {
  it('cada envio deixa solar_quiz_env: com o robô do CHEFE, e o prefixo está no balde das respostas das agentes', async () => {
    await avisarAgora(pedido(), SEXTA_14H);
    const carimbo = h.main.tabela('system_state').find((l: any) => l.key.startsWith('solar_quiz_env:nilce:agora:'));
    expect(carimbo.value.robo).toBe('solar_quiz_aviso');
    const { PREFIXOS_RESPOSTA_AGENTES } = await import('../services/agents/whatsapp/lineThrottle');
    expect([...PREFIXOS_RESPOSTA_AGENTES]).toContain('solar_quiz_env:');
    const { CLASSE_POR_ROBO } = await import('../services/chefe/classes');
    for (const r of ['solar_quiz_aviso', 'solar_quiz_lembrete', 'solar_quiz_lista_manha']) {
      expect(CLASSE_POR_ROBO[r]!.classe).toBe('aviso_interno_p2');
      expect(CLASSE_POR_ROBO[r]!.arquivos).toEqual(['services/io/solarQuizAviso.ts']);
    }
  });
});

describe('o "falei com o cliente"', () => {
  it('marcar é por POST, o segundo clique só diz que já estava, e código errado é inválido', async () => {
    await avisarAgora(pedido(), SEXTA_14H);
    const cod = codigoDoAviso();
    const a = await marcarFalei(cod, SEXTA_14H + 2 * MIN);
    const b = await marcarFalei(cod, SEXTA_14H + 3 * MIN);
    expect(a).toMatchObject({ estado: 'marcado', nome: 'Ana Souza' });
    expect(b).toMatchObject({ estado: 'ja_estava', em: SEXTA_14H + 2 * MIN });
    expect((await marcarFalei('naoexiste123')).estado).toBe('invalido');
    expect(h.main.tabela('system_state').filter((l: any) => l.key === CHAVES.falei + LEAD)).toHaveLength(1);
  });
  it('GET abre a página e NÃO marca; só o POST marca', async () => {
    await avisarAgora(pedido(), SEXTA_14H);
    const cod = codigoDoAviso();
    const g = await request(app).get(`/io/solar/falei/${cod}`);
    expect(g.status).toBe(200);
    expect(g.text).toContain('Você já falou com Ana Souza?');
    expect(g.text).toContain('<form method="post"');
    expect(g.text).toContain('Abrir esta página não marca nada. Só o botão abaixo conta como atendido.');
    expect(g.headers['cache-control']).toContain('no-store');
    await request(app).get(`/io/solar/falei/${cod}`);
    await request(app).head(`/io/solar/falei/${cod}`);
    expect(h.main.tabela('system_state').some((l: any) => l.key === CHAVES.falei + LEAD)).toBe(false);
    const p = await request(app).post(`/io/solar/falei/${cod}`);
    expect(p.status).toBe(200);
    expect(p.text).toMatch(/Pronto, marcado às \d\d:\d\d\. Ana Souza está como atendido\. Pode fechar esta página\./);
    expect(h.main.tabela('system_state').some((l: any) => l.key === CHAVES.falei + LEAD)).toBe(true);
    const p2 = await request(app).post(`/io/solar/falei/${cod}`);
    expect(p2.text).toMatch(/Já estava marcado às \d\d:\d\d\. Não precisa tocar de novo\./);
    expect((await request(app).get('/io/solar/falei/lixo')).status).toBe(404);
  });
});

describe('os lembretes de 5 e 10 minutos', () => {
  beforeEach(async () => {
    semearLead(h.ger, LEAD, { atividade: SEXTA_14H - MIN, agendado: 77 });
    await avisarAgora(pedido(), SEXTA_14H);
    h.enviados.length = 0;
  });
  it('antes de 5 min não manda; aos 5 min vai o 2º aviso à Nilce, uma vez só', async () => {
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 4 * MIN });
    expect(h.enviados).toHaveLength(0);
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 6 * MIN });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 7 * MIN });
    expect(paraNilce()).toHaveLength(1);
    expect(paraNilce()[0].texto).toContain('ESPERANDO · NOTA 93 · LIGAR AGORA');
    expect(paraNilce()[0].texto).toContain(`/io/solar/falei/${codigoDoAviso()}`);
    expect(paraThiago()).toHaveLength(0);
  });
  it('aos 10 min o Thiago recebe o aviso de lead parado, uma vez só', async () => {
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 11 * MIN });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 12 * MIN });
    expect(paraThiago()).toHaveLength(1);
    expect(paraThiago()[0].texto).toContain('LEAD PARADO · Ana Souza');
    expect(paraThiago()[0].texto).toContain('Parado há 12 min');
  });
  // 23/11/2026: o 2º aviso vai para QUEM ATENDE (o dono gravado no rascunho), e o de 10 min é a escalada para o Thiago.
  it('lead da Giovanna: o 2º aviso vai para a Giovanna (não para a Nilce), e aos 10 min o Thiago recebe o LEAD PARADO', async () => {
    h.main = new BancoFalso(); h.ger = new BancoFalso(); h.enviados.length = 0;
    semearLead(h.ger, LEAD, { atividade: SEXTA_14H - MIN, agendado: 77, consultor: 'Giovanna' });
    await avisarAgora(pedido({ dono: 'Giovanna' }), SEXTA_14H);
    expect(h.enviados.map(e => e.numero)).toEqual([TEL_AVISO['giovanna']]);   // o T1 também vai para quem atende
    h.enviados.length = 0;
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 6 * MIN });
    expect(h.enviados.map(e => e.numero)).toEqual([TEL_AVISO['giovanna']]);
    expect(paraNilce()).toHaveLength(0);
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 11 * MIN });
    expect(paraThiago()).toHaveLength(1);
    expect(paraThiago()[0].texto).toContain('LEAD PARADO · Ana Souza');
    expect(paraThiago()[0].texto).toContain('a Giovanna ainda não tocou no link');
    expect(paraThiago()[0].texto).not.toContain('Só a Nilce atende solar');
  });
  it('lead do PRÓPRIO Thiago: o aviso de 10 min (LEAD PARADO) não sai, e o 2º aviso de 5 min vai para ele', async () => {
    h.main = new BancoFalso(); h.ger = new BancoFalso(); h.enviados.length = 0;
    semearLead(h.ger, LEAD, { atividade: SEXTA_14H - MIN, agendado: 77, consultor: 'Thiago' });
    await avisarAgora(pedido({ dono: 'Thiago' }), SEXTA_14H);
    h.enviados.length = 0;
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 6 * MIN });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 11 * MIN });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 13 * MIN });
    expect(paraThiago()).toHaveLength(1);                                      // só o 2º aviso, ao dono
    expect(paraThiago()[0].texto).toContain('ESPERANDO · NOTA 93 · LIGAR AGORA');
    expect(h.enviados.some(e => /LEAD PARADO/.test(e.texto))).toBe(false);
    expect(paraNilce()).toHaveLength(0);
  });
  it('SOLAR_QUIZ_ESCALA_THIAGO=0 desliga só o aviso ao Thiago', async () => {
    process.env.SOLAR_QUIZ_ESCALA_THIAGO = '0';
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 11 * MIN });
    expect(paraThiago()).toHaveLength(0);
    expect(paraNilce()).toHaveLength(1);
  });
  it('com "falei" nenhum lembrete sai', async () => {
    await marcarFalei(codigoDoAviso(), SEXTA_14H + 2 * MIN);
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 11 * MIN });
    expect(h.enviados).toHaveLength(0);
  });
  it('fora do horário nenhum lembrete sai', async () => {
    h.main.tabela('system_state').find((l: any) => l.key === CHAVES.avisoAgora + 77).value.em = new Date(brt('2026-10-23', '17:56')).toISOString();
    h.main.tabela('system_state').find((l: any) => l.key === CHAVES.avisoAgora + 77).updated_at = new Date(brt('2026-10-23', '17:56')).toISOString();
    await runSolarQuizAvisosTick({ agora: brt('2026-10-23', '18:04') });
    expect(h.enviados).toHaveLength(0);
  });
});

describe('mais de 12 avisos por hora para a mesma pessoa viram um cartão a cada 10 min', () => {
  it('o 13º vira linha do cartão, e o cartão sai uma vez', async () => {
    for (let i = 0; i < 12; i++) h.main.tabela('system_state').push({ key: `${CHAVES.envio}nilce:agora:L${i}`, value: {}, updated_at: new Date(SEXTA_14H - 5 * MIN).toISOString() });
    semearLead(h.ger, LEAD, { atividade: SEXTA_14H - MIN, agendado: 77 });
    // T1 NUNCA é agrupado: sai direto mesmo com 12 na hora, e conta no carimbo.
    const r = await avisarAgora(pedido(), SEXTA_14H);
    expect(r).toEqual({ enviado: true, motivo: 'enviado' });
    expect(paraNilce()).toHaveLength(1);
    expect(paraNilce()[0].texto).toContain('LIGUE AGORA');
    expect(h.main.tabela('system_state').some((l: any) => l.key.startsWith(CHAVES.cartaoFila))).toBe(false);
    h.enviados.length = 0;
    // O lembrete de 5 min (T4) é que vira linha de cartão, e o cartão sai (um só) na mesma rodada.
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 6 * MIN });
    const cartoes = () => paraNilce().filter(e => e.texto.includes('AVISOS NOS ÚLTIMOS 10 MIN'));
    expect(h.enviados).toHaveLength(1);
    expect(cartoes()).toHaveLength(1);
    expect(cartoes()[0].texto).toContain('📋 *1 AVISOS NOS ÚLTIMOS 10 MIN · LIGAR*');
    expect(cartoes()[0].texto).toContain('https://wa.me/5534991112222');
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 7 * MIN });
    expect(cartoes()).toHaveLength(1);
  });
});

// ── abandono ─────────────────────────────────────────────────────────────────
describe('o abandono (saiu sem marcar)', () => {
  const marcaDeSaida = (ms: number, onde: string) =>
    h.main.tabela('system_state').push({ key: CHAVES.saiu + LEAD, value: { em: new Date(ms).toISOString(), onde }, updated_at: new Date(ms).toISOString() });

  it('sem marca de saída, avisa a Nilce 10 min depois da última atividade, UMA vez; o card (mudo, sem Schedule) nasce na parte `cards` (27/10/2026)', async () => {
    semearLead(h.ger, LEAD, { atividade: SEXTA_14H });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 8 * MIN });
    expect(h.enviados).toHaveLength(0);
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 11 * MIN });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 13 * MIN });
    expect(paraNilce()).toHaveLength(1);
    const t = paraNilce()[0].texto;
    expect(t.split('\n')[0]).toBe('☀️📞 *SOLAR · LIGUE AGORA · NOTA 93 · MUITO QUENTE*');
    confereAvisoCurto(t);
    expect(t.split('\n')[1]).toBe('🚪 Saiu: No diagnóstico, sem clicar no especialista');
    expect(t).toContain('✅ Falou com o cliente? Toque aqui:');
    // Desde 27/10/2026 o lead que saiu sem marcar ganha card (sem a Duda ligada o card nasce MUDO); o aviso diz o horário dele.
    expect(h.ger.tabela('agendamentos')).toHaveLength(1);
    expect(String(h.ger.tabela('agendamentos')[0].observacao).split('\n')[0]).toBe('LP SOLAR QUIZ · SAIU SEM MARCAR · MUDO · LIGAÇÃO');
    expect(t).toMatch(/\n📅 Na sua agenda: (hoje|amanhã|\w{3} \d{2}\/\d{2}), \d{2}:\d{2}\n/);
    expect(h.capi).not.toHaveBeenCalled();                         // e não dispara Schedule
    expect(h.main.tabela('system_state').some((l: any) => l.key === CHAVES.abandono + LEAD)).toBe(true);
  });
  it('rascunho de dono Thiago FORA da grade dele (14:11): o card SAIU nasce na vaga real, nunca no "agora"', async () => {
    semearLead(h.ger, LEAD, { atividade: SEXTA_14H, resp: { ...RESP_BOA, conta: '800_1200' }, consultor: 'Thiago' });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 11 * MIN });
    const card = h.ger.tabela('agendamentos')[0];
    expect(card.vendedor_nome).toBe('Thiago');
    expect(new Date(card.quando).getTime()).toBeGreaterThan(SEXTA_14H + 11 * MIN);
    expect([0, 30]).toContain(new Date(card.quando).getUTCMinutes());   // vaga da faixa de lead novo (:00/:30), não o múltiplo de 5 min do "agora"
  });
  it('rascunho de dono Thiago DENTRO da grade dele e livre (14:35): o card SAIU nasce no "agora" dele; com card daqui a 20 min, na vaga real', async () => {
    const t0 = brt('2026-10-23', '14:20');
    semearLead(h.ger, LEAD, { atividade: t0, resp: { ...RESP_BOA, conta: '800_1200' }, consultor: 'Thiago' });
    await runSolarQuizAvisosTick({ agora: t0 + 15 * MIN });
    const livre = h.ger.tabela('agendamentos')[0];
    expect(livre.vendedor_nome).toBe('Thiago');
    expect(new Date(livre.quando).toISOString()).toBe(new Date(quandoDoAgora(t0 + 15 * MIN)).toISOString());
    h.ger.zerar(); h.main.zerar(); h.enviados.length = 0;
    semearLead(h.ger, LEAD, { atividade: t0, resp: { ...RESP_BOA, conta: '800_1200' }, consultor: 'Thiago' });
    h.ger.tabela('agendamentos').push({ id: 8700, vendedor_nome: 'Thiago', status: 'agendado', created_by: 'lp_eletroposto', cliente_telefone: '5534988776655', quando: new Date(t0 + 35 * MIN).toISOString(), observacao: 'reunião' });
    await runSolarQuizAvisosTick({ agora: t0 + 15 * MIN });
    const ocupado = h.ger.tabela('agendamentos').find((c: any) => c.id !== 8700);
    expect(ocupado.vendedor_nome).toBe('Thiago');
    expect(new Date(ocupado.quando).getTime()).not.toBe(quandoDoAgora(t0 + 15 * MIN));
    expect([0, 30]).toContain(new Date(ocupado.quando).getUTCMinutes());
  });
  it('com marca de saída, avisa 5 min depois dela e diz onde saiu', async () => {
    semearLead(h.ger, LEAD, { atividade: SEXTA_14H });
    marcaDeSaida(SEXTA_14H + MIN, 'whatsapp');
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 5 * MIN });
    expect(h.enviados).toHaveLength(0);
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 7 * MIN });
    expect(paraNilce()).toHaveLength(1);
    expect(paraNilce()[0].texto.split('\n')[1]).toBe('🚪 Saiu: Na tela do WhatsApp, antes de ver o diagnóstico');
  });
  it('quem tem card, quem clicou "agora", quem já foi atendido e o curioso não são abandono', async () => {
    semearLead(h.ger, 'quiz_1', { atividade: SEXTA_14H, agendado: 5 });
    semearLead(h.ger, 'quiz_2', { atividade: SEXTA_14H });
    h.main.tabela('system_state').push({ key: CHAVES.avisoAgora + '99', value: { codigo: 'x', lead: 'quiz_2' }, updated_at: new Date(SEXTA_14H).toISOString() });
    semearLead(h.ger, 'quiz_3', { atividade: SEXTA_14H });
    h.main.tabela('system_state').push({ key: CHAVES.falei + 'quiz_3', value: {}, updated_at: new Date(SEXTA_14H).toISOString() });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 12 * MIN });
    expect(paraNilce().filter(e => e.texto.includes('🚪 Saiu:'))).toHaveLength(0);
  });
  it('o curioso que deixou o WhatsApp e saiu TAMBÉM gera o aviso, com a nota na 1ª linha', async () => {
    semearLead(h.ger, 'quiz_4', { atividade: SEXTA_14H, caminho: 'curioso', resp: RESP_CURIOSA });
    h.ger.tabela('leads_meta')[0].field_data.find((c: any) => c.name === 'Pontos').values = ['5'];
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 12 * MIN });
    expect(paraNilce()).toHaveLength(1);
    expect(paraNilce()[0].texto.split('\n')[0]).toBe('☀️📞 *SOLAR · LIGUE AGORA · NOTA 5 · FRIO*');
  });
  it('rascunho do quiz antigo (sem os códigos) é ignorado', async () => {
    h.ger.tabela('leads_meta').push({ lead_id: 'quiz_velho', nome: 'Velho', whatsapp: '5534991112222', cidade: 'X', agendado_id: null, form_id: 'quiz_solar',
      created_time: new Date(SEXTA_14H).toISOString(), field_data: [{ name: 'Pontos', values: ['90'] }] });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 12 * MIN });
    expect(h.enviados).toHaveLength(0);
  });
  it('fora do horário guarda numa fila, e às 07:00 do próximo dia útil sai UMA mensagem com a lista', async () => {
    const sexta1815 = brt('2026-10-23', '18:15');
    semearLead(h.ger, LEAD, { atividade: sexta1815 });
    semearLead(h.ger, 'quiz_3488887777', { nome: 'Beto Lima', tel: '5534988887777', atividade: sexta1815 + MIN, cidade: 'Araguari-MG' });
    for (const l of h.ger.tabela('leads_meta')) l.consultor = 'Nilce';   // desde 24/12 o 400_800 divide Nilce 80 / Giovanna 20: fixa a dona para a lista ser uma só
    await runSolarQuizAvisosTick({ agora: sexta1815 + 12 * MIN });
    expect(h.enviados).toHaveLength(0);                                              // fora do horário: nada sai
    expect(h.main.tabela('system_state').filter((l: any) => l.key.startsWith(CHAVES.manha))).toHaveLength(2);
    await runSolarQuizAvisosTick({ agora: brt('2026-10-24', '06:50') });             // sábado, antes das 07:00
    expect(h.enviados).toHaveLength(0);
    await runSolarQuizAvisosTick({ agora: brt('2026-10-24', '07:02') });
    await runSolarQuizAvisosTick({ agora: brt('2026-10-24', '07:04') });
    expect(h.enviados).toHaveLength(1);
    expect(h.enviados[0].numero).toBe(TEL_AVISO['nilce']);
    expect(h.enviados[0].texto.split('\n')[0]).toBe('☀️📞 *SOLAR · LIGUE AGORA · 2 FORA DO HORÁRIO*');
    expect(h.enviados[0].texto).toContain('🔥🔥 *Beto Lima* · 93 · Araguari-MG');
    confereAvisoCurto(h.enviados[0].texto, { lista: true });
    expect(h.main.tabela('system_state').filter((l: any) => l.key.startsWith(CHAVES.manha) && !l.key.startsWith(CHAVES.manhaLote))).toHaveLength(0);
  });
  it('a lista das 07:00 do Thiago sai com o mesmo texto da lista da Nilce, só muda quem recebe', async () => {
    const sexta1815 = brt('2026-10-23', '18:15');
    semearLead(h.ger, LEAD, { atividade: sexta1815 });
    semearLead(h.ger, 'quiz_3488887777', { nome: 'Beto Lima', tel: '5534988887777', atividade: sexta1815 + MIN, cidade: 'Araguari-MG' });
    for (const l of h.ger.tabela('leads_meta')) l.consultor = 'Thiago';
    await runSolarQuizAvisosTick({ agora: sexta1815 + 12 * MIN });
    await runSolarQuizAvisosTick({ agora: brt('2026-10-24', '07:02') });
    await runSolarQuizAvisosTick({ agora: brt('2026-10-24', '07:04') });
    expect(h.enviados).toHaveLength(1);
    expect(h.enviados[0].numero).toBe(TEL_AVISO['thiago']);
    expect(h.enviados[0].texto.split('\n')[0]).toBe('☀️📞 *SOLAR · LIGUE AGORA · 2 FORA DO HORÁRIO*');
    expect(h.enviados[0].texto).not.toContain('BOM DIA');
    confereAvisoCurto(h.enviados[0].texto, { lista: true });
  });
  it('SOLAR_QUIZ_FILA_MANHA=0: fora do horário o aviso simplesmente não sai (nem entra em fila)', async () => {
    process.env.SOLAR_QUIZ_FILA_MANHA = '0';
    const sexta1815 = brt('2026-10-23', '18:15');
    semearLead(h.ger, LEAD, { atividade: sexta1815 });
    await runSolarQuizAvisosTick({ agora: sexta1815 + 12 * MIN });
    await runSolarQuizAvisosTick({ agora: brt('2026-10-24', '07:02') });
    expect(h.enviados).toHaveLength(0);
    expect(h.main.tabela('system_state').some((l: any) => l.key.startsWith(CHAVES.manha))).toBe(false);
  });
});

// ── rotas ────────────────────────────────────────────────────────────────────
describe('POST /quiz', () => {
  it('devolve o diagnóstico do servidor, o horário do agora, curioso e a Nilce, sem mexer nas chaves antigas', async () => {
    const r = await request(app).post('/io/solar/quiz').send(corpo());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, lead_id: 'quiz_3491112222', caminho: 'ligacao', dono: 'Nilce', curioso: false, horario_agora: true });
    expect(r.body.diagnostico).toMatchObject({ conta_mes: 600, kwh_mes: 571, conta_depois: 99, economia_mes: 501 });
    expect(Object.keys(r.body.diagnostico).sort()).toEqual(['ano', 'area_m2', 'cinco_anos', 'conta_depois', 'conta_mes', 'economia_ano', 'economia_mes', 'geracao_kwh_mes', 'kwh_mes', 'kwp', 'placas']);
    expect(r.body.dias.map((d: { ymd: string }) => d.ymd)).toEqual(['2026-10-23', '2026-10-24']);
    expect(r.body).toHaveProperty('jaMarcado'); expect(r.body).toHaveProperty('semHorario'); expect(r.body).toHaveProperty('kwh');
    const lead = h.ger.tabela('leads_meta')[0];
    expect(lead).toMatchObject({ lead_id: 'quiz_3491112222', form_id: 'quiz_solar', consultor: 'Nilce' });
    const nomes = lead.field_data.map((c: { name: string }) => c.name);
    expect(nomes).toEqual(expect.arrayContaining(['Telhado', 'Diagnóstico', 'Respostas (código)', 'Atividade em', 'Pontos', 'Caminho']));
    expect(h.enviados).toHaveLength(0);
  });
  it('Grupo A devolve conta_depois null', async () => {
    const r = await request(app).post('/io/solar/quiz').send(corpo({}, { ...RESP_BOA, conta: '1200_mais', tipo: 'empresa', grupoa: 'sim' }));
    expect(r.body.diagnostico.conta_depois).toBeNull();
  });
  it('fora do horário o horario_agora é false e o lead ainda recebe vitrine', async () => {
    vi.setSystemTime(brt('2026-10-24', '12:30'));
    const r = await request(app).post('/io/solar/quiz').send(corpo({}, RESP_BOA));
    expect(r.body).toMatchObject({ horario_agora: false, curioso: false, caminho: 'ligacao' });
    expect(r.body.dias.length).toBe(2);
  });
  // 27/10/2026: o curioso (nota abaixo de 70) não existe mais nas rotas: é DESCARTADO (ver solarDescarteRotas.test.ts).
  it('nota baixa (antes "curioso") é descartada: sem vitrine, sem rascunho', async () => {
    const r = await request(app).post('/io/solar/quiz').send(corpo({}, RESP_CURIOSA));
    expect(r.body).toMatchObject({ horario_agora: false, curioso: false, caminho: 'descartado', descartado: true, motivo: 'nota', dias: [] });
    expect(h.ger.tabela('leads_meta')).toHaveLength(0);
  });
  it('lead novo nunca vem como vistoria nem video', async () => {
    const r = await request(app).post('/io/solar/quiz').send(corpo({}, { ...RESP_BOA, conta: '1200_mais', cidade: 'Uberlândia-MG' }));
    expect(['ligacao', 'curioso']).toContain(r.body.caminho);
  });
  it('celular inválido (fixo) é recusado', async () => {
    const r = await request(app).post('/io/solar/quiz').send(corpo({ tel: '553433332222' }));
    expect(r.status).toBe(400);
  });
});

describe('POST /quiz/agora', () => {
  it('cria o card da Nilce no minuto real, avisa uma vez, e dispara o Schedule com o MESMO event_id', async () => {
    await request(app).post('/io/solar/quiz').send(corpo());
    const r = await request(app).post('/io/solar/quiz/agora').send(corpo());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, dono: 'Nilce', quando: new Date(SEXTA_14H + 5 * MIN).toISOString() });
    const card = h.ger.tabela('agendamentos')[0];
    expect(card).toMatchObject({ vendedor_nome: 'Nilce', status: 'agendado', created_by: 'lp_solar', quando: new Date(SEXTA_14H + 5 * MIN).toISOString() });
    expect(card.observacao.split('\n')[0]).toBe('LP SOLAR QUIZ · AGORA');
    expect(card.lembrete_5min_at).toBeTruthy();
    expect(h.ger.tabela('leads_meta')[0].agendado_id).toBe(card.id);
    expect(paraNilce()).toHaveLength(1);
    expect(paraNilce()[0].texto).toContain('LIGUE AGORA');
    const schedule = h.capi.mock.calls.map(c => c[0]).filter(e => e.nome === 'Schedule');
    expect(schedule).toHaveLength(1);
    expect(schedule[0].eventId).toBe('agd_abc123xyz');
  });
  it('minuto ocupado: encaixa +5 min', async () => {
    h.ger.tabela('agendamentos').push({ id: 1, vendedor_nome: 'Nilce', quando: new Date(SEXTA_14H + 5 * MIN).toISOString(), status: 'agendado', created_by: 'lp_eletroposto' });
    h.ger.tabela('agendamentos').push({ id: 2, vendedor_nome: 'Nilce', quando: new Date(SEXTA_14H + 10 * MIN).toISOString(), status: 'agendado', created_by: 'lp_eletroposto' });
    const r = await request(app).post('/io/solar/quiz/agora').send(corpo());
    expect(r.body.quando).toBe(new Date(SEXTA_14H + 15 * MIN).toISOString());
  });
  it('clique repetido não cria 2º card nem 2º aviso, e não repete o Schedule', async () => {
    await request(app).post('/io/solar/quiz/agora').send(corpo());
    const r2 = await request(app).post('/io/solar/quiz/agora').send(corpo());
    expect(r2.status).toBe(200);
    expect(r2.body.repetido).toBe(true);
    expect(h.ger.tabela('agendamentos')).toHaveLength(1);
    expect(paraNilce()).toHaveLength(1);
    expect(h.capi.mock.calls.filter(c => c[0].nome === 'Schedule')).toHaveLength(1);
  });
  it('fora do horário responde 409 fora_do_horario e não cria nada', async () => {
    vi.setSystemTime(brt('2026-10-23', '18:00'));
    const r = await request(app).post('/io/solar/quiz/agora').send(corpo());
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('fora_do_horario');
    expect(h.ger.tabela('agendamentos')).toHaveLength(0);
    expect(h.enviados).toHaveLength(0);
  });
  it('nota baixa (antes "curioso") não tem o "agora": 409 descartado', async () => {
    const r = await request(app).post('/io/solar/quiz/agora').send(corpo({}, RESP_CURIOSA));
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: 'descartado', motivo: 'nota' });
    expect(h.ger.tabela('agendamentos')).toHaveLength(0);
  });
});

describe('POST /quiz/agendar', () => {
  it('marca na vitrine nova, com o Schedule do mesmo event_id (27/10: a nota baixa não marca mais, é descartada)', async () => {
    const v = await request(app).post('/io/solar/quiz').send(corpo({}, RESP_BOA));
    const dia = v.body.dias[0]; const hora = dia.horas[0];
    const r = await request(app).post('/io/solar/quiz/agendar').send(corpo({ ymd: dia.ymd, h: hora.h, dono: hora.dono }, RESP_BOA));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, dono: 'Nilce' });
    const card = h.ger.tabela('agendamentos')[0];
    expect(card).toMatchObject({ vendedor_nome: 'Nilce', created_by: 'lp_solar' });
    expect(h.capi.mock.calls.filter(c => c[0].nome === 'Schedule')).toHaveLength(1);
    expect(paraNilce()).toHaveLength(1);
    expect(paraNilce()[0].texto).toContain('💡 Dor: A conta sobe todo ano · Quer: Viajar com a família · Travou: Achou caro');
    expect(paraNilce()[0].texto).not.toContain('Telhado');
  });
  it('horário que a vitrine nova não oferece (08:00 de domingo) é recusado com 409', async () => {
    const r = await request(app).post('/io/solar/quiz/agendar').send(corpo({ ymd: '2026-10-25', h: '08:00', dono: 'Nilce' }));
    expect(r.status).toBe(409);
    expect(h.ger.tabela('agendamentos')).toHaveLength(0);
  });
  it('07:00 de sábado, que só a grade nova tem, é aceito', async () => {
    const r = await request(app).post('/io/solar/quiz/agendar').send(corpo({ ymd: '2026-10-24', h: '07:00', dono: 'Nilce' }));
    expect(r.status).toBe(200);
    expect(h.ger.tabela('agendamentos')[0].quando).toBe(new Date(msDe('2026-10-24', '07:00')).toISOString());
  });
});

// ── T7: o aviso de quem marcou um horário (27/10/2026) ──────────────────────
describe('avisarAgendado (T7 sai pelo solarQuizAviso, nunca direto da rota)', () => {
  const textoT7 = 'Texto do aviso do quiz';
  const marcas = (): string[] => h.main.tabela('system_state').map((l: any) => l.key as string);
  it('(a) envio ok: UMA bolha para a Nilce, carimbo solar_quiz_env:nilce:agendado:<lead> com o robô do aviso, e a marca aviso_antigo:<card> fica', async () => {
    const r = await avisarAgendado('nilce', 88, LEAD, textoT7);
    expect(r).toEqual({ enviado: true, motivo: 'enviado' });
    expect(h.enviados).toEqual([{ numero: TEL_AVISO['nilce'], texto: textoT7 }]);
    expect(marcas()).toContain(`${CHAVES.envio}nilce:agendado:${LEAD}`);
    expect(h.main.tabela('system_state').find((l: any) => l.key === `${CHAVES.envio}nilce:agendado:${LEAD}`).value.robo).toBe('solar_quiz_aviso');
    expect(marcas()).toContain('aviso_antigo:88');
  });
  it('(b) linha em cooldown: nada sai e nenhuma marca aviso_antigo fica para trás (o cartão do 5040 vira a reserva)', async () => {
    h.cooldown = true;
    const r = await avisarAgendado('nilce', 88, LEAD, textoT7);
    expect(r).toEqual({ enviado: false, motivo: 'cooldown' });
    expect(h.enviados).toHaveLength(0);
    expect(marcas()).not.toContain('aviso_antigo:88');
    expect(marcas().some(k => k.startsWith(CHAVES.envio))).toBe(false);
  });
  it('falha do envio (5xx, timeout): a marca FICA, como no fichaTick, e não sai carimbo', async () => {
    h.falhar = true;
    const r = await avisarAgendado('nilce', 88, LEAD, textoT7);
    expect(r).toEqual({ enviado: false, motivo: 'falhou' });
    expect(marcas()).toContain('aviso_antigo:88');
    expect(marcas().some(k => k.startsWith(CHAVES.envio))).toBe(false);
  });
  it('T7 para cada um dos quatro: um envio só, para o telefone DO DONO, com o carimbo e a marca aviso_antigo gravada ANTES de enviar', async () => {
    for (const pessoa of ['nilce', 'giovanna', 'thiago', 'diego'] as const) {
      h.main = new BancoFalso(); h.enviados.length = 0;
      const r = await avisarAgendado(pessoa, 91, LEAD, textoT7);
      expect(r, pessoa).toEqual({ enviado: true, motivo: 'enviado' });
      expect(h.enviados, pessoa).toEqual([{ numero: TEL_AVISO[pessoa], texto: textoT7 }]);
      expect(marcas(), pessoa).toContain(`${CHAVES.envio}${pessoa}:agendado:${LEAD}`);
      expect(marcas(), pessoa).toContain('aviso_antigo:91');
    }
  });
  it('a marca aviso_antigo nasce ANTES do envio: se o envio falha, o cartão do 5040 não manda o 2º aviso do mesmo card', async () => {
    h.falhar = true;
    await avisarAgendado('thiago', 92, LEAD, textoT7);
    expect(marcas()).toContain('aviso_antigo:92');
  });
  it('pessoaDoDono: os quatro nomes viram a chave de envio; fora deles, null', async () => {
    const { pessoaDoDono } = await import('../services/io/solarQuizAviso');
    expect(['Nilce', 'Giovanna', 'Thiago', 'Diego', ' diego '].map(pessoaDoDono)).toEqual(['nilce', 'giovanna', 'thiago', 'diego', 'diego']);
    expect(pessoaDoDono('Luma')).toBeNull();
    expect(pessoaDoDono(null)).toBeNull();
  });
  it('a rota não envia por conta própria: sem sendWhatsApp para o T7 em ioSolar.ts depois de avisarAgendado', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const fonte = readFileSync(join(__dirname, '..', 'routes', 'ioSolar.ts'), 'utf8');
    const trecho = fonte.slice(fonte.indexOf("router.post('/quiz/agendar'"), fonte.indexOf("router.post('/quiz/saiu'"));
    expect(trecho).toContain('avisarAgendado(');
    expect(trecho).not.toMatch(/sendWhatsApp|sendHuman|sendFrio/);
  });
});

describe('POST /quiz/agendar com o dono da divisão (24/12/2026: cinco grupos, rodízio por déficit, Diego de volta)', () => {
  /** Card de qualquer grupo criado depois do início da contagem (SOLAR_DIVISAO_INICIO_2412 + 1 h). */
  const DEPOIS_DO_ALTO = new Date(Date.parse(SOLAR_DIVISAO_INICIO_2412) + 3_600_000).toISOString();
  const ALTO_TXT = 'R$ 2.000 a R$ 5.000';
  /** `n` cards solares de `vendedor` depois do início da divisão (24/12/2026), na faixa de conta pedida. `createdAt` troca a data. */
  const semearCards = (vendedor: string, contaTxt: string, n: number, createdAt?: string): void => {
    for (let i = 0; i < n; i++) {
      h.ger.tabela('agendamentos').push({
        id: 9000 + h.ger.tabela('agendamentos').length, vendedor_nome: vendedor, status: 'agendado', created_by: 'lp_solar', cliente_telefone: `553499800${String(i).padStart(4, '0')}`,
        observacao: `LP SOLAR QUIZ · Casa · LIGAÇÃO
Conta de luz: ${contaTxt} (~1.000 kWh/mês)`, created_at: createdAt ?? DEPOIS_DO_ALTO,
      });
    }
  };
  beforeEach(() => { _limparCacheDivisao(); delete process.env.SOLAR_DIVISAO_OFF; });
  afterEach(() => { delete process.env.SOLAR_DIVISAO_OFF; });

  it('/quiz grava o dono da vitrine em leads_meta.consultor e devolve o mesmo dono; um caso por faixa (o 1º da tabela com a contagem zerada)', async () => {
    const casos: Array<[string, string]> = [['ate400', 'Giovanna'], ['400_800', 'Nilce'], ['800_1200', 'Thiago'], ['1200_2000', 'Thiago'], ['2000_mais', 'Thiago'], ['1200_mais', 'Thiago']];
    for (const [conta, dono] of casos) {
      h.ger.tabela('leads_meta').length = 0;
      _limparCacheDivisao();
      const r = await request(app).post('/io/solar/quiz').send(corpo({}, { ...RESP_BOA, conta, aumento: 'carro' }));   // abaixo de R$ 400 o quiz só deixa passar quem vai aumentar o consumo
      expect(r.status, conta).toBe(200);
      expect(r.body.dono, conta).toBe(dono);
      expect(h.ger.tabela('leads_meta')[0].consultor, conta).toBe(dono);
      for (const d of r.body.dias) for (const x of d.horas) expect(x.dono, conta).toBe(dono);
    }
  });

  it('o horário do sócio (grupo alto): o card é do Thiago, o T7 vai SÓ para o Thiago e o rascunho guarda o dono', async () => {
    const r = await request(app).post('/io/solar/quiz/agendar').send(corpo({ ymd: '2026-10-26', h: '08:30', dono: 'Thiago' }, { ...RESP_BOA, conta: '2000_5000' }));
    expect(r.status).toBe(200);
    expect(r.body.dono).toBe('Thiago');
    expect(h.ger.tabela('agendamentos')[0]).toMatchObject({ vendedor_nome: 'Thiago', created_by: 'lp_solar' });
    expect(h.ger.tabela('leads_meta')[0].consultor).toBe('Thiago');
    expect(h.enviados.map(e => e.numero)).toEqual([TEL_AVISO['thiago']]);
  });

  it('a Giovanna não atende conta de R$ 800 para cima: o horário dela é recusado (409), e nada é gravado', async () => {
    const r = await request(app).post('/io/solar/quiz/agendar').send(corpo({ ymd: '2026-10-26', h: '09:00', dono: 'Giovanna' }, { ...RESP_BOA, conta: '800_1200' }));
    expect(r.status).toBe(409);
    expect(h.ger.tabela('agendamentos')).toHaveLength(0);
  });

  it('o Thiago atende a conta do meio (R$ 800 a R$ 2.000): o horário dele é aceito e o T7 vai só para ele', async () => {
    const r = await request(app).post('/io/solar/quiz/agendar').send(corpo({ ymd: '2026-10-26', h: '08:30', dono: 'Thiago' }, { ...RESP_BOA, conta: '800_1200' }));
    expect(r.status).toBe(200);
    expect(h.ger.tabela('agendamentos')[0]).toMatchObject({ vendedor_nome: 'Thiago', created_by: 'lp_solar' });
    expect(h.enviados.map(e => e.numero)).toEqual([TEL_AVISO['thiago']]);
  });

  it('o Diego só atende de R$ 800 para cima: o horário dele é recusado (409) no ate400 e no 400_800, e nada é gravado', async () => {
    for (const conta of ['ate400', '400_800']) {
      const r = await request(app).post('/io/solar/quiz/agendar').send(corpo({ ymd: '2026-10-26', h: '08:30', dono: 'Diego' }, { ...RESP_BOA, conta }));
      expect(r.status, conta).toBe(409);
    }
    expect(h.ger.tabela('agendamentos')).toHaveLength(0);
  });

  it('o Diego atende 800_1200, 1200_2000 e alto: o horário dele é aceito, o card é dele e o aviso ☀️📞 vai SÓ para ele (fluxo padrão das consultoras)', async () => {
    for (const conta of ['800_1200', '1200_2000', '2000_5000']) {
      h.ger.tabela('agendamentos').length = 0; h.ger.tabela('leads_meta').length = 0; h.enviados.length = 0;
      _limparCacheDivisao();
      const r = await request(app).post('/io/solar/quiz/agendar').send(corpo({ ymd: '2026-10-26', h: '08:30', dono: 'Diego' }, { ...RESP_BOA, conta }));
      expect(r.status, conta).toBe(200);
      expect(r.body.dono, conta).toBe('Diego');
      expect(h.ger.tabela('agendamentos')[0], conta).toMatchObject({ vendedor_nome: 'Diego', created_by: 'lp_solar' });
      expect(h.enviados.map(e => e.numero), conta).toEqual([TEL_AVISO['diego']]);
    }
  });

  it('Thiago sem horário nos 14 dias: a vitrine é do próximo da lista do 800_1200 que tem horário (a Nilce)', async () => {
    h.ger.tabela('agendamentos').push({ id: 8800, vendedor_nome: 'Thiago', status: 'agendado', created_by: 'lp_eletroposto', cliente_telefone: '5534988776655',
      quando: new Date(Date.parse('2026-10-23T17:00:00Z') - 3_600_000).toISOString(), observacao: 'reunião', created_at: '2026-10-20T10:00:00.000Z' });
    h.ger.tabela('agenda_bloqueios').push({ id: 1, vendedor_nome: 'Thiago', inicio: '2026-10-01T00:00:00.000Z', fim: '2026-12-31T00:00:00.000Z' });
    const r = await request(app).post('/io/solar/quiz').send(corpo({}, { ...RESP_BOA, conta: '800_1200' }));
    expect(r.status).toBe(200);
    expect(r.body.dono).toBe('Nilce');
  });

  it('horário que não é da grade do sócio (10:00) é recusado; e o do sócio não vale em dia de domingo', async () => {
    const alto = { ...RESP_BOA, conta: '2000_5000' };
    const a = await request(app).post('/io/solar/quiz/agendar').send(corpo({ ymd: '2026-10-26', h: '10:00', dono: 'Thiago' }, alto));
    expect(a.status).toBe(409);
    const b = await request(app).post('/io/solar/quiz/agendar').send(corpo({ ymd: '2026-10-25', h: '08:30', dono: 'Thiago' }, alto));
    expect(b.status).toBe(409);
  });

  it('o "agora" vai para o dono que o /quiz gravou no rascunho (a Nilce), sem sortear de novo, mesmo com cards dela de sobra', async () => {
    await request(app).post('/io/solar/quiz').send(corpo({}, { ...RESP_BOA, conta: '400_800' }));
    expect(h.ger.tabela('leads_meta')[0].consultor).toBe('Nilce');
    semearCards('Nilce', 'R$ 400 a R$ 800', 4);
    _limparCacheDivisao();
    const a = await request(app).post('/io/solar/quiz/agora').send(corpo({}, { ...RESP_BOA, conta: '400_800' }));
    expect(a.status).toBe(200);
    expect(a.body.dono).toBe('Nilce');
    expect(h.ger.tabela('agendamentos').find((c: any) => c.cliente_telefone === '5534991112222')?.vendedor_nome).toBe('Nilce');
  });

  // 23/11/2026: o "ligar agora" vale para os quatro donos, com a trava de agoraPermitido: o instante dentro da grade de trabalho do dono,
  // o dia sem agenda fechada (sócios) e nada marcado nos 30 minutos seguintes (fora a Nilce).
  const SEG_1435 = brt('2026-10-26', '14:35');   // segunda: a meia hora das 14:30 é da grade dos sócios (GRADE_SOCIOS_SOLAR)
  const poeThiagoNaFrente = (): void => semearCards('Diego', ALTO_TXT, 1, DEPOIS_DO_ALTO);   // 1 card do Diego no alto: o Diego fica acima dos 50% e o Thiago é o 1º
  const corpoAlta = () => corpo({}, { ...RESP_BOA, conta: '2000_5000' });
  const cartaoDe = (dono: string, quandoMs: number): void => {
    h.ger.tabela('agendamentos').push({
      id: 8700, vendedor_nome: dono, status: 'agendado', created_by: 'lp_eletroposto', cliente_telefone: '5534988776655',
      quando: new Date(quandoMs).toISOString(), observacao: 'reunião', created_at: '2026-10-20T10:00:00.000Z',
    });
  };

  it('Thiago livre dentro da grade ganha o "agora": horario_agora, card dele no minuto real e aviso para ele', async () => {
    vi.setSystemTime(SEG_1435);
    poeThiagoNaFrente();
    const v = await request(app).post('/io/solar/quiz').send(corpoAlta());
    expect(v.body).toMatchObject({ dono: 'Thiago', horario_agora: true });
    const r = await request(app).post('/io/solar/quiz/agora').send(corpoAlta());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, dono: 'Thiago', quando: new Date(SEG_1435 + 5 * MIN).toISOString() });
    expect(h.ger.tabela('agendamentos').find((c: any) => c.cliente_telefone === '5534991112222')).toMatchObject({ vendedor_nome: 'Thiago', created_by: 'lp_solar' });
    expect(h.enviados.some(e => e.numero === TEL_AVISO['thiago'])).toBe(true);
    expect(h.enviados.some(e => e.numero === TEL_AVISO['nilce'])).toBe(false);
  });

  it('Thiago com card daqui a 20 min não ganha: sem horario_agora, /quiz/agora dá 409 fora_do_horario e nada é criado', async () => {
    vi.setSystemTime(SEG_1435);
    poeThiagoNaFrente();
    cartaoDe('Thiago', SEG_1435 + 20 * MIN);
    const v = await request(app).post('/io/solar/quiz').send(corpoAlta());
    expect(v.body.dono).toBe('Thiago');
    expect(v.body.horario_agora).toBe(false);
    expect(v.body.dias.length).toBeGreaterThan(0);   // a vitrine dele continua
    const antes = h.ger.tabela('agendamentos').length;
    const r = await request(app).post('/io/solar/quiz/agora').send(corpoAlta());
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ ok: false, error: 'fora_do_horario' });
    expect(h.ger.tabela('agendamentos')).toHaveLength(antes);
    expect(h.enviados).toHaveLength(0);
  });

  it('Thiago fora da grade dele (14:00, entre as meias-horas 13:30 e 14:30) não ganha o "agora"', async () => {
    vi.setSystemTime(brt('2026-10-26', '14:00'));
    poeThiagoNaFrente();
    const v = await request(app).post('/io/solar/quiz').send(corpoAlta());
    expect(v.body).toMatchObject({ dono: 'Thiago', horario_agora: false });
    expect((await request(app).post('/io/solar/quiz/agora').send(corpoAlta())).status).toBe(409);
  });

  it('Thiago em dia de agenda fechada não ganha o "agora" (a vitrine dele segue nos outros dias)', async () => {
    vi.setSystemTime(SEG_1435);
    h.fechados.add('2026-10-26');
    semearCards('Diego', ALTO_TXT, 5, DEPOIS_DO_ALTO);   // o Diego acima dos 50%: o Thiago é o 1º
    const v = await request(app).post('/io/solar/quiz').send(corpoAlta());
    expect(v.body).toMatchObject({ dono: 'Thiago', horario_agora: false });
    expect(v.body.dias.length).toBeGreaterThan(0);
    const r = await request(app).post('/io/solar/quiz/agora').send(corpoAlta());
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('fora_do_horario');
    expect(h.ger.tabela('agendamentos').some((c: any) => c.cliente_telefone === '5534991112222')).toBe(false);
  });

  it('com 5 cards do Thiago no alto (depois do início), a vez e o "agora" são do Diego; com 5 do Diego, são do Thiago (falha se a contagem não funcionar)', async () => {
    vi.setSystemTime(SEG_1435);
    semearCards('Thiago', ALTO_TXT, 5, DEPOIS_DO_ALTO);   // com a contagem zerada o 1º seria o Thiago
    const v = await request(app).post('/io/solar/quiz').send(corpoAlta());
    expect(v.body.dono).toBe('Diego');
    const r = await request(app).post('/io/solar/quiz/agora').send(corpoAlta());
    expect(r.status).toBe(200);
    expect(r.body.dono).toBe('Diego');
    h.ger.tabela('agendamentos').length = 0; h.ger.tabela('leads_meta').length = 0; _limparCacheDivisao();
    semearCards('Diego', ALTO_TXT, 5, DEPOIS_DO_ALTO);
    expect((await request(app).post('/io/solar/quiz').send(corpoAlta())).body.dono).toBe('Thiago');
    const r2 = await request(app).post('/io/solar/quiz/agora').send(corpoAlta());
    expect(r2.status).toBe(200);
    expect(r2.body.dono).toBe('Thiago');
  });

  it('Giovanna (ate400) só ganha o "agora" dentro da grade dela (08:00 às 17:00): às 17:30 a Nilce ainda atende, a Giovanna não', async () => {
    const baixa = { ...RESP_BOA, conta: 'ate400', aumento: 'carro' };   // abaixo de R$ 400 só passa quem vai aumentar o consumo
    vi.setSystemTime(brt('2026-10-26', '14:35'));
    const dentro = await request(app).post('/io/solar/quiz').send(corpo({}, baixa));
    expect(dentro.body).toMatchObject({ dono: 'Giovanna', horario_agora: true });
    h.ger.tabela('leads_meta').length = 0;
    _limparCacheDivisao();
    vi.setSystemTime(brt('2026-10-26', '17:30'));
    const fora = await request(app).post('/io/solar/quiz').send(corpo({}, baixa));
    expect(fora.body).toMatchObject({ dono: 'Giovanna', horario_agora: false });
    expect((await request(app).post('/io/solar/quiz/agora').send(corpo({}, baixa))).status).toBe(409);
  });

  it('dono Nilce (400_800) continua igual: horario_agora true e o /quiz/agora cria o card dela', async () => {
    const v = await request(app).post('/io/solar/quiz').send(corpo({}, { ...RESP_BOA, conta: '400_800' }));
    expect(v.body).toMatchObject({ dono: 'Nilce', horario_agora: true });
    const r = await request(app).post('/io/solar/quiz/agora').send(corpo({}, { ...RESP_BOA, conta: '400_800' }));
    expect(r.status).toBe(200);
    expect(r.body.dono).toBe('Nilce');
  });

  it('com o freio SOLAR_DIVISAO_OFF=1 o /quiz volta a ser da Nilce, de qualquer conta', async () => {
    process.env.SOLAR_DIVISAO_OFF = '1';
    const r = await request(app).post('/io/solar/quiz').send(corpo({}, { ...RESP_BOA, conta: '1200_mais' }));
    expect(r.body.dono).toBe('Nilce');
    for (const d of r.body.dias) for (const x of d.horas) expect(x.dono).toBe('Nilce');
  });
});

describe('POST /quiz/agendar manda o T7 à Nilce com a ficha do 5040 ligada ou não', () => {
  const agendar = async () => {
    const v = await request(app).post('/io/solar/quiz').send(corpo({}, RESP_BOA));
    const dia = v.body.dias[0]; const hora = dia.horas[0];
    h.enviados.length = 0;
    return request(app).post('/io/solar/quiz/agendar').send(corpo({ ymd: dia.ymd, h: hora.h, dono: hora.dono }, RESP_BOA));
  };
  const ligada = async (valor: '0' | '1') => {
    process.env.AGENTES5040_FICHA = valor; process.env.AGENTES5040_HMAC = 'segredo-de-teste';
    const { zerarCacheInterruptores } = await import('../services/agentes5040/interruptores');
    zerarCacheInterruptores();
  };
  afterEach(async () => {
    process.env.AGENTES5040_FICHA = '0'; delete process.env.AGENTES5040_HMAC;
    (await import('../services/agentes5040/interruptores')).zerarCacheInterruptores();
  });

  it('ficha LIGADA: sai o T7 (1 chamada ao sendWhatsApp, 1ª linha nova), aviso_antigo:<card> gravado e carimbo do envio', async () => {
    await ligada('1');
    const r = await agendar();
    expect(r.status).toBe(200);
    expect(r.body.substituido_pela_ficha).toBeUndefined();
    expect(vi.mocked(sendWhatsApp)).toHaveBeenCalledTimes(1);
    expect(paraNilce()).toHaveLength(1);
    const t = paraNilce()[0].texto;
    expect(t.split('\n')[0]).toBe('☀️📞 *SOLAR · LIGUE AGORA · NOTA 100 · MUITO QUENTE*');
    confereAvisoCurto(t);
    const id = h.ger.tabela('agendamentos')[0].id;
    const chaves = h.main.tabela('system_state').map((l: any) => l.key as string);
    expect(chaves).toContain(`aviso_antigo:${id}`);
    expect(chaves).toContain(`${CHAVES.envio}nilce:agendado:${LEAD}`);
  });
  it('ficha DESLIGADA: o mesmo T7, uma bolha só', async () => {
    await ligada('0');
    const r = await agendar();
    expect(r.status).toBe(200);
    expect(paraNilce()).toHaveLength(1);
    expect(paraNilce()[0].texto.split('\n')[0]).toBe('☀️📞 *SOLAR · LIGUE AGORA · NOTA 100 · MUITO QUENTE*');
  });
  it('linha em cooldown: o cliente marca do mesmo jeito, nada sai e nenhuma marca aviso_antigo fica (o cartão do 5040 avisa)', async () => {
    await ligada('1');
    h.cooldown = true;
    const r = await agendar();
    expect(r.status).toBe(200);
    expect(h.enviados).toHaveLength(0);
    expect(h.main.tabela('system_state').some((l: any) => String(l.key).startsWith('aviso_antigo:'))).toBe(false);
  });
});

describe('POST /quiz/saiu', () => {
  beforeEach(async () => { await request(app).post('/io/solar/quiz').send(corpo()); h.capi.mockClear(); });
  it('aceita Blob application/json E corpo em texto, só grava a marca e não envia nada', async () => {
    const a = await request(app).post('/io/solar/quiz/saiu').set('Content-Type', 'application/json').send(JSON.stringify({ tel: '5534991112222', onde: 'whatsapp' }));
    expect(a.status).toBe(200);
    let marca = h.main.tabela('system_state').find((l: any) => l.key === CHAVES.saiu + LEAD);
    expect(marca.value.onde).toBe('whatsapp');
    h.main.zerar();
    const b = await request(app).post('/io/solar/quiz/saiu').set('Content-Type', 'text/plain;charset=UTF-8').send(JSON.stringify({ tel: '(34) 99111-2222', onde: 'diagnostico' }));
    expect(b.status).toBe(200);
    marca = h.main.tabela('system_state').find((l: any) => l.key === CHAVES.saiu + LEAD);
    expect(marca.value.onde).toBe('diagnostico');
    expect(h.enviados).toHaveLength(0);
    expect(h.ger.tabela('agendamentos')).toHaveLength(0);
    expect(h.capi).not.toHaveBeenCalled();
  });
  it('onde: só "whatsapp" e "horarios" têm texto próprio; "resultado", "fim", id de passo ou nada valem como diagnóstico', async () => {
    const onde = async (corpoOnde: Record<string, unknown>) => {
      h.main.zerar();
      await request(app).post('/io/solar/quiz/saiu').send({ tel: '5534991112222', ...corpoOnde });
      return h.main.tabela('system_state').find((l: any) => l.key === CHAVES.saiu + LEAD).value.onde;
    };
    expect(await onde({ onde: 'resultado' })).toBe('diagnostico');
    expect(await onde({ onde: 'diagnostico' })).toBe('diagnostico');
    expect(await onde({ onde: 'whatsapp' })).toBe('whatsapp');
    expect(await onde({ onde: 'horarios' })).toBe('horarios');
    expect(await onde({ onde: 'fim' })).toBe('diagnostico');
    expect(await onde({ onde: 'telhado' })).toBe('diagnostico');   // o id de um passo
    expect(await onde({})).toBe('diagnostico');
  });
  it('corpo ilegível ou sem telefone: 400, sem marca', async () => {
    const r = await request(app).post('/io/solar/quiz/saiu').set('Content-Type', 'text/plain').send('isto nao e json');
    expect(r.status).toBe(400);
    expect(h.main.tabela('system_state').length).toBe(0);
  });
});

describe('modo teste da sonda', () => {
  const SEGREDO = () => String(process.env.CRON_SECRET);
  it('teste:true SEM o header (ou com header errado) é 401 e não grava nada', async () => {
    const a = await request(app).post('/io/solar/quiz/agora').send(corpo({ teste: true }));
    const b = await request(app).post('/io/solar/quiz/agora').set('x-cron-secret', 'errado').send(corpo({ teste: true }));
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(h.ger.tabela('agendamentos')).toHaveLength(0);
    expect(h.enviados).toHaveLength(0);
  });
  it('o GITHUB_CRON_SECRET no x-cron-secret NÃO liga o modo teste (401); o CRON_SECRET_ANTERIOR liga', async () => {
    const g = process.env.GITHUB_CRON_SECRET, v = process.env.CRON_SECRET_ANTERIOR;
    process.env.GITHUB_CRON_SECRET = 'falso-github-secret-teste';
    process.env.CRON_SECRET_ANTERIOR = 'falso-anterior-secret-teste';
    try {
      const gh = await request(app).post('/io/solar/quiz/agora').set('x-cron-secret', 'falso-github-secret-teste').send(corpo({ teste: true }));
      expect(gh.status).toBe(401);
      expect(h.ger.tabela('agendamentos')).toHaveLength(0);
      const ant = await request(app).post('/io/solar/quiz/agora').set('x-cron-secret', 'falso-anterior-secret-teste').send(corpo({ teste: true }));
      expect(ant.status).toBe(200);
      expect(ant.body.teste).toBe(true);
    } finally {
      if (g === undefined) delete process.env.GITHUB_CRON_SECRET; else process.env.GITHUB_CRON_SECRET = g;
      if (v === undefined) delete process.env.CRON_SECRET_ANTERIOR; else process.env.CRON_SECRET_ANTERIOR = v;
    }
  });
  it('com o header, /quiz, /agora, /agendar e /saiu gravam como lp_solar_teste e NÃO mandam mensagem nem CAPI', async () => {
    const q = await request(app).post('/io/solar/quiz').set('x-cron-secret', SEGREDO()).send(corpo({ teste: true }));
    expect(q.body.lead_id).toBe('qteste_3491112222');
    expect(h.ger.tabela('leads_meta')[0].form_id).toBe('quiz_solar_teste');
    const a = await request(app).post('/io/solar/quiz/agora').set('x-cron-secret', SEGREDO()).send(corpo({ teste: true }));
    expect(a.status).toBe(200);
    expect(a.body.teste).toBe(true);
    const ag = await request(app).post('/io/solar/quiz/agendar').set('x-cron-secret', SEGREDO())
      .send(corpo({ teste: true, tel: '5534988887777', ymd: '2026-10-24', h: '07:30', dono: 'Nilce' }));
    expect(ag.status).toBe(200);
    const s = await request(app).post('/io/solar/quiz/saiu').set('x-cron-secret', SEGREDO()).send({ tel: '5534991112222', onde: 'diagnostico', teste: true });
    expect(s.status).toBe(200);
    const cards = h.ger.tabela('agendamentos');
    expect(cards).toHaveLength(2);
    expect(cards.every((c: any) => c.created_by === 'lp_solar_teste')).toBe(true);
    expect(h.enviados).toHaveLength(0);
    expect(h.capi).not.toHaveBeenCalled();
    expect(h.main.tabela('system_state').some((l: any) => l.key.startsWith(CHAVES.avisoAgora))).toBe(false);
    // O tick não toca no rascunho de teste (outro form_id) nem no card.
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 20 * MIN });
    expect(h.enviados).toHaveLength(0);
  });
  it('cancelar só põe status cancelado, e só em card de teste com menos de 1 hora', async () => {
    const real = { id: 1, vendedor_nome: 'Nilce', quando: 'x', status: 'agendado', created_by: 'lp_solar', created_at: new Date().toISOString() };
    const teste = { id: 2, vendedor_nome: 'Nilce', quando: 'y', status: 'agendado', created_by: 'lp_solar_teste', created_at: new Date().toISOString() };
    const velho = { id: 3, vendedor_nome: 'Nilce', quando: 'z', status: 'agendado', created_by: 'lp_solar_teste', created_at: new Date(Date.now() - 2 * 3_600_000).toISOString() };
    h.ger.tabela('agendamentos').push(real, teste, velho);
    expect((await request(app).post('/io/solar/quiz/teste/2/cancelar').send({})).status).toBe(401);
    expect((await request(app).post('/io/solar/quiz/teste/1/cancelar').set('x-cron-secret', SEGREDO()).send({})).status).toBe(404);
    expect((await request(app).post('/io/solar/quiz/teste/3/cancelar').set('x-cron-secret', SEGREDO()).send({})).status).toBe(404);
    expect((await request(app).post('/io/solar/quiz/teste/2/cancelar').set('x-cron-secret', SEGREDO()).send({})).status).toBe(200);
    expect(h.ger.tabela('agendamentos').map((c: any) => [c.id, c.status])).toEqual([[1, 'agendado'], [2, 'cancelado'], [3, 'agendado']]);
    expect(h.ger.tabela('agendamentos')).toHaveLength(3);   // nada de DELETE
  });
});

// ── anti-ban: 1 envio por rodada, parar na falha, cartão sem dobra, T1 nunca agrupado ───────────────────
const LEAD_B = 'quiz_3488887777';
const semearDois = () => {
  semearLead(h.ger, LEAD, { atividade: SEXTA_14H });
  semearLead(h.ger, LEAD_B, { nome: 'Beto Lima', tel: '5534988887777', atividade: SEXTA_14H, cidade: 'Araguari-MG' });
};
const cartoes = () => paraNilce().filter(e => e.texto.includes('AVISOS NOS ÚLTIMOS 10 MIN'));
const filaDoCartao = (lead: string, em = SEXTA_14H) =>
  h.main.tabela('system_state').push({ key: `${CHAVES.cartaoFila}nilce:lembrete5:${lead}`, value: { lead, tipo: 'lembrete5', em: new Date(em).toISOString() }, updated_at: new Date(em).toISOString() });

describe('o tick manda NO MÁXIMO 1 mensagem por rodada', () => {
  it('com dois abandonos e um lembrete vencidos, cada rodada manda um só', async () => {
    semearDois();
    semearLead(h.ger, 'quiz_3477776666', { nome: 'Caio', tel: '5534977776666', atividade: SEXTA_14H - 20 * MIN, agendado: 55 });
    h.main.tabela('system_state').push({ key: CHAVES.avisoAgora + '55', value: { codigo: 'cod55abcdef', lead: 'quiz_3477776666', em: new Date(SEXTA_14H - 7 * MIN).toISOString() }, updated_at: new Date(SEXTA_14H - 7 * MIN).toISOString() });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 11 * MIN });
    expect(h.enviados).toHaveLength(1);                       // o 2º aviso à Nilce (lembretes vêm primeiro)
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 12 * MIN });
    expect(h.enviados).toHaveLength(2);                       // o aviso ao Thiago
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 13 * MIN });
    expect(h.enviados).toHaveLength(3);                       // o 1º abandono
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 14 * MIN });
    expect(h.enviados).toHaveLength(4);                       // o 2º abandono
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 15 * MIN });
    expect(h.enviados).toHaveLength(4);
  });
});

describe('o tick PARA no primeiro envio que falha, e olha o cooldown da linha', () => {
  it('Z-API falhando: uma tentativa só, o claim do abandono é devolvido, e a rodada seguinte tenta de novo', async () => {
    semearDois();
    h.falhar = true;
    const r = await runSolarQuizAvisosTick({ agora: SEXTA_14H + 11 * MIN });
    expect(vi.mocked(sendWhatsApp)).toHaveBeenCalledTimes(1);
    expect(r.parou).toBe('falha');
    expect(h.main.tabela('system_state').some((l: any) => l.key.startsWith(CHAVES.abandono))).toBe(false);
    h.falhar = false;
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 12 * MIN });
    expect(h.enviados).toHaveLength(1);
  });
  it('linha em cooldown: nada é enviado, e a rodada diz por que parou', async () => {
    semearDois();
    h.cooldown = true;
    const r = await runSolarQuizAvisosTick({ agora: SEXTA_14H + 11 * MIN });
    expect(vi.mocked(sendWhatsApp)).not.toHaveBeenCalled();
    expect(r.parou).toBe('cooldown');
    expect(h.main.tabela('system_state').some((l: any) => l.key.startsWith(CHAVES.abandono))).toBe(false);
  });
});

describe('o cartão agrupado', () => {
  it('dois chamadores ao mesmo tempo: o cartão sai UMA vez (claim por janela de 10 min)', async () => {
    semearDois();
    filaDoCartao(LEAD); filaDoCartao(LEAD_B);
    await Promise.all([runSolarQuizAvisosTick({ agora: SEXTA_14H + MIN }), runSolarQuizAvisosTick({ agora: SEXTA_14H + MIN })]);
    expect(cartoes()).toHaveLength(1);
    expect(cartoes()[0].texto).toContain('2 AVISOS');
    expect(h.main.tabela('system_state').some((l: any) => l.key.startsWith(`${CHAVES.cartaoLote}nilce:`))).toBe(true);
  });
  it('só leva quem ainda não foi atendido; se ninguém sobra, não manda nada', async () => {
    semearDois();
    filaDoCartao(LEAD); filaDoCartao(LEAD_B);
    h.main.tabela('system_state').push({ key: CHAVES.falei + LEAD, value: { em: new Date(SEXTA_14H + 30_000).toISOString() }, updated_at: new Date(SEXTA_14H + 30_000).toISOString() });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + MIN });
    expect(cartoes()).toHaveLength(1);
    expect(cartoes()[0].texto).toContain('https://wa.me/5534988887777');
    expect(cartoes()[0].texto).not.toContain('https://wa.me/5534991112222');
    expect(cartoes()[0].texto).toContain('1 AVISOS');
    // Na janela seguinte o outro também foi atendido: nada a mandar.
    h.main.tabela('system_state').push({ key: CHAVES.falei + LEAD_B, value: { em: new Date(SEXTA_14H + 11 * MIN).toISOString() }, updated_at: new Date(SEXTA_14H + 11 * MIN).toISOString() });
    filaDoCartao(LEAD_B, SEXTA_14H + 5 * MIN);
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 12 * MIN });
    expect(cartoes()).toHaveLength(1);
  });
  it('cartão que falha devolve o claim e deixa a fila para a próxima rodada', async () => {
    semearDois(); filaDoCartao(LEAD);
    h.falhar = true;
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + MIN });
    expect(h.main.tabela('system_state').some((l: any) => l.key.startsWith(CHAVES.cartaoLote))).toBe(false);
    expect(h.main.tabela('system_state').some((l: any) => l.key.startsWith(CHAVES.cartaoFila))).toBe(true);
    h.falhar = false;
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 2 * MIN });
    expect(cartoes()).toHaveLength(1);
  });
  it('T2 (abandono) também nunca vira linha de cartão: com 12 na hora, sai direto', async () => {
    for (let i = 0; i < 12; i++) h.main.tabela('system_state').push({ key: `${CHAVES.envio}nilce:agora:L${i}`, value: {}, updated_at: new Date(SEXTA_14H).toISOString() });
    semearLead(h.ger, LEAD, { atividade: SEXTA_14H });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 11 * MIN });
    expect(paraNilce().filter(e => e.texto.includes('🚪 Saiu:'))).toHaveLength(1);
    expect(h.main.tabela('system_state').some((l: any) => l.key.startsWith(CHAVES.cartaoFila))).toBe(false);
  });
});

describe('dois cliques "agora" do mesmo cliente em dias diferentes', () => {
  it('cada card tem o seu aviso, o "falei" de ontem não cancela os lembretes de hoje, e o clique de hoje marca de novo', async () => {
    semearLead(h.ger, LEAD, { atividade: SEXTA_14H, agendado: 77 });
    expect((await avisarAgora(pedido(), SEXTA_14H)).motivo).toBe('enviado');
    const cod1 = codigoDoAviso(77);
    await marcarFalei(cod1, SEXTA_14H + 2 * MIN);
    h.enviados.length = 0;

    const SEGUNDA_14H = brt('2026-10-26', '14:00');
    vi.setSystemTime(SEGUNDA_14H);
    h.ger.tabela('leads_meta')[0].agendado_id = 88;
    const r = await avisarAgora(pedido({ cardId: 88, quandoMs: SEGUNDA_14H + 5 * MIN }), SEGUNDA_14H);
    expect(r).toEqual({ enviado: true, motivo: 'enviado' });                       // o claim de ontem não segura o de hoje
    expect(paraNilce()).toHaveLength(1);
    expect(h.main.tabela('system_state').some((l: any) => l.key === 'aviso_antigo:88')).toBe(true);
    const cod2 = codigoDoAviso(88);
    expect(cod2).not.toBe(cod1);

    h.enviados.length = 0;
    await runSolarQuizAvisosTick({ agora: SEGUNDA_14H + 6 * MIN });
    expect(paraNilce().filter(e => e.texto.includes('ESPERANDO'))).toHaveLength(1);   // o "falei" velho não cancelou

    const clique = await marcarFalei(cod2, SEGUNDA_14H + 7 * MIN);
    expect(clique).toMatchObject({ estado: 'marcado', em: SEGUNDA_14H + 7 * MIN });
    h.enviados.length = 0;
    await runSolarQuizAvisosTick({ agora: SEGUNDA_14H + 11 * MIN });
    expect(h.enviados).toHaveLength(0);                                              // agora sim, atendido
  });
  it('claim com ERRO não segura o aviso, e a ficha não é bloqueada (sem aviso_antigo)', async () => {
    const orig = h.main.from.bind(h.main);
    h.main.from = (t: string) => {
      const q = orig(t);
      const ins = q.insert;
      q.insert = (p: any) => (String(p?.key ?? '').startsWith(CHAVES.avisoAgora)
        ? Object.assign(q, { then: (ok: any) => Promise.resolve({ data: null, error: { code: 'XX000', message: 'banco' } }).then(ok) })
        : ins(p));
      return q;
    };
    const r = await avisarAgora(pedido(), SEXTA_14H);
    expect(r).toEqual({ enviado: true, motivo: 'enviado' });
    expect(h.main.tabela('system_state').some((l: any) => l.key === 'aviso_antigo:77')).toBe(false);
  });
});

describe('onde saiu: o horário também tem texto próprio (T2 e T3)', () => {
  it('T2 e T3 dizem onde saiu: na escolha do horário, sem marcar', async () => {
    semearLead(h.ger, LEAD, { atividade: SEXTA_14H });
    h.main.tabela('system_state').push({ key: CHAVES.saiu + LEAD, value: { em: new Date(SEXTA_14H + MIN).toISOString(), onde: 'horarios' }, updated_at: new Date(SEXTA_14H + MIN).toISOString() });
    await runSolarQuizAvisosTick({ agora: SEXTA_14H + 7 * MIN });
    expect(paraNilce()[0].texto.split('\n')[1]).toBe('🚪 Saiu: Na escolha do horário, sem marcar');
    expect(listaDas7([{ nome: 'Ana', nota: 80, cidadeUf: 'X-MG', conta: 'Até R$ 300', onde: 'horarios', tel: '5534991112222' }])).toContain('Saiu na escolha do horário');
  });
});

describe('anti-ban: o carimbo entra nos tetos de 60/hora e 450/24 h da linha', () => {
  it('vivoEnvio monta os prefixos da linha com todo o balde PREFIXOS_RESPOSTA_AGENTES (inclui solar_quiz_env:)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const fonte = readFileSync(join(__dirname, '../services/agentes5040/vivoEnvio.ts'), 'utf8');
    expect(fonte).toContain('...PREFIXOS_AGENDA, ...PREFIXOS_RESPOSTA_AGENTES])]');
    const { PREFIXOS_RESPOSTA_AGENTES } = await import('../services/agents/whatsapp/lineThrottle');
    expect([...PREFIXOS_RESPOSTA_AGENTES]).toContain('solar_quiz_env:');
  });
});
