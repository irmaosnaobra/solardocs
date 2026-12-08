import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// O aviso curto de venda do SolarDoc (09/12/2026): texto exato, plural, R$ com milhar, envio ao dono e ao Diego com 3 s de
// intervalo, e o resumo financeiro que, se falhar ou demorar, deixa o aviso sair sem as 5 linhas.

const h = vi.hoisted(() => ({ envios: [] as Array<{ tel: string; texto: string; linha: string }>, falha: new Set<string>() }));
vi.mock('../services/agents/zapiClient', () => ({
  sendWhatsApp: vi.fn(async (tel: string, texto: string, linha: string) => {
    if (h.falha.has(tel)) throw new Error('z-api fora');
    h.envios.push({ tel, texto, linha });
  }),
}));
vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
// O resumo real tem teste próprio (avisoVendaResumo.test.ts); aqui ele é sempre injetado.
vi.mock('../services/avisoVendaResumo', () => ({ calcularResumoFinanceiro: vi.fn(async () => { throw new Error('não deveria ser chamado'); }) }));

import {
  brl, dataHoraBR, rotuloDoPlano, textoAvisoCurto, linhasDoResumo, enviarAvisoVendaCurto, telefonesDoAviso,
  TELEFONES_PADRAO, TELEFONE_DO_DONO, INTERVALO_ENTRE_ENVIOS_MS, LIMITE_DO_RESUMO_MS, intervaloEntreEnvios,
} from '../services/avisoVendaCurto';
import type { ResumoFinanceiro } from '../services/avisoVendaResumo';

const RESUMO: ResumoFinanceiro = {
  hojeNovas: 2, hojeRenovacoes: 3, hojeValor: 335, recebidoMes: 4120, previstoMes: 5600, acumulado: 48300, assinantesAtivos: 82,
};
// 08/12/2026 15:10 em Brasília (UTC-3) = 18:10 UTC.
const QUANDO = new Date('2026-12-08T18:10:00Z');

beforeEach(() => {
  h.envios.length = 0; h.falha.clear();
  delete process.env.VENDA_AVISO_PHONES;
  delete process.env.VENDA_AVISO_INTERVALO_MS;
  delete process.env.VENDA_AVISO_RESUMO;
});
afterEach(() => { vi.useRealTimers(); });

describe('texto do aviso curto', () => {
  it('venda nova: formato exato', () => {
    const t = textoAvisoCurto({ tipo: 'nova', plano: 'VIP', valor: 67, meio: 'cartao', quando: QUANDO }, RESUMO);
    expect(t).toBe([
      '☀️ *SolarDoc* · Nova assinatura! 🎉',
      '',
      '💎 VIP · R$ 67,00/mês',
      '💳 Cartão · 🕐 08/12 às 15:10',
      '',
      '📊 *Hoje:* 2 novas · 3 renovações · R$ 335,00',
      '📅 *Recebido no mês:* R$ 4.120,00',
      '🎯 *Previsto no mês:* R$ 5.600,00',
      '💰 *Acumulado:* R$ 48.300,00',
      '👥 *Assinantes ativos:* 82',
    ].join('\n'));
  });

  it('renovação: cabeçalho próprio e nº do mês na linha do plano', () => {
    const t = textoAvisoCurto({ tipo: 'renovacao', plano: 'VIP', valor: 67, meio: 'cartao', quando: QUANDO, mes: 4 }, RESUMO);
    expect(t).toBe([
      '☀️ *SolarDoc* · Renovação 🔁',
      '',
      '💎 VIP · R$ 67,00/mês · 4º mês',
      '💳 Cartão · 🕐 08/12 às 15:10',
      '',
      '📊 *Hoje:* 2 novas · 3 renovações · R$ 335,00',
      '📅 *Recebido no mês:* R$ 4.120,00',
      '🎯 *Previsto no mês:* R$ 5.600,00',
      '💰 *Acumulado:* R$ 48.300,00',
      '👥 *Assinantes ativos:* 82',
    ].join('\n'));
  });

  it('renovação sem o nº do mês (Pix): a linha do plano não inventa', () => {
    const t = textoAvisoCurto({ tipo: 'renovacao', plano: 'VIP', valor: 67, meio: 'pix', quando: QUANDO }, null);
    expect(t.split('\n')[2]).toBe('💎 VIP · R$ 67,00/mês');
    expect(t.split('\n')[3]).toBe('📱 Pix · 🕐 08/12 às 15:10');
  });

  it('nova ignora o nº do mês (só renovação o mostra)', () => {
    const t = textoAvisoCurto({ tipo: 'nova', plano: 'VIP', valor: 67, meio: 'cartao', quando: QUANDO, mes: 3 }, null);
    expect(t).not.toContain('º mês');
  });

  it('sem resumo: só o cabeçalho, o plano e o meio (sem as 5 linhas nem linha em branco sobrando)', () => {
    const t = textoAvisoCurto({ tipo: 'nova', plano: 'VIP', valor: 67, meio: 'cartao', quando: QUANDO }, null);
    expect(t).toBe('☀️ *SolarDoc* · Nova assinatura! 🎉\n\n💎 VIP · R$ 67,00/mês\n💳 Cartão · 🕐 08/12 às 15:10');
  });

  it('nomes de vitrine: PRO, VIP, VIP PROMO e VIP anual (por ano)', () => {
    const linha = (plano: string, valor: number) =>
      textoAvisoCurto({ tipo: 'nova', plano, valor, meio: 'cartao', quando: QUANDO }, null).split('\n')[2];
    expect(linha('PRO', 27)).toBe('💎 PRO · R$ 27,00/mês');
    expect(linha('VIP', 67)).toBe('💎 VIP · R$ 67,00/mês');
    expect(linha('VIP PROMO', 49)).toBe('💎 VIP PROMO · R$ 49,00/mês');
    expect(linha('VIP ANUAL', 564)).toBe('💎 VIP anual · R$ 564,00/ano');
    expect(rotuloDoPlano('VIP (Pix por código)')).toEqual({ nome: 'VIP', anual: false });
    expect(rotuloDoPlano('')).toEqual({ nome: 'Assinatura', anual: false });
  });

  it('plural certo: 1 nova / 2 novas, 1 renovação / 2 renovações (e zero no plural)', () => {
    const hoje = (n: number, r: number) => linhasDoResumo({ ...RESUMO, hojeNovas: n, hojeRenovacoes: r })[0];
    expect(hoje(1, 1)).toBe('📊 *Hoje:* 1 nova · 1 renovação · R$ 335,00');
    expect(hoje(2, 2)).toBe('📊 *Hoje:* 2 novas · 2 renovações · R$ 335,00');
    expect(hoje(0, 0)).toBe('📊 *Hoje:* 0 novas · 0 renovações · R$ 335,00');
  });

  it('R$ em pt-BR: ponto de milhar, vírgula nos centavos, espaço comum', () => {
    expect(brl(0)).toBe('R$ 0,00');
    expect(brl(67)).toBe('R$ 67,00');
    expect(brl(999.9)).toBe('R$ 999,90');
    expect(brl(1000)).toBe('R$ 1.000,00');
    expect(brl(4120)).toBe('R$ 4.120,00');
    expect(brl(1234567.891)).toBe('R$ 1.234.567,89');
    expect(brl(48300)).toBe('R$ 48.300,00');
    expect(brl(67)).not.toContain(' ');
  });

  it('hora de Brasília, não a do servidor (que roda em UTC)', () => {
    expect(dataHoraBR(new Date('2026-12-08T18:10:00Z'))).toBe('08/12 às 15:10');
    expect(dataHoraBR(new Date('2026-12-09T02:30:00Z'))).toBe('08/12 às 23:30');
    expect(dataHoraBR(new Date('2026-12-09T03:05:00Z'))).toBe('09/12 às 00:05');   // meia-noite não vira "24"
  });

  it('linha ⚠️ no fim, só quando há problema; prefixo de teste antes do cabeçalho', () => {
    const t = textoAvisoCurto({
      tipo: 'nova', plano: 'VIP', valor: 67, meio: 'pix', quando: QUANDO,
      alertas: ['Em teste grátis: ainda não cobrou', '⚠️ já vem com emoji'], prefixo: '🧪 *TESTE* · ',
    }, RESUMO);
    const linhas = t.split('\n');
    expect(linhas[0]).toBe('🧪 *TESTE* · ☀️ *SolarDoc* · Nova assinatura! 🎉');
    expect(linhas.slice(-2)).toEqual(['⚠️ Em teste grátis: ainda não cobrou', '⚠️ já vem com emoji']);
    expect(linhas[linhas.length - 3]).toBe('');
  });

  it('nunca leva nome, e-mail, WhatsApp, UTM nem origem (o tipo do aviso nem tem campo para isso)', () => {
    const t = textoAvisoCurto({ tipo: 'nova', plano: 'VIP', valor: 67, meio: 'cartao', quando: QUANDO }, RESUMO);
    for (const proibido of ['@', 'wa.me', 'utm', 'Origem', 'Meta', 'Nome', 'E-mail']) expect(t).not.toContain(proibido);
  });
});

describe('quem recebe e como', () => {
  it('sem a env: o dono e o Diego, nessa ordem', () => {
    expect(telefonesDoAviso()).toEqual(['5534991360223', '5534991360172']);
    expect(TELEFONES_PADRAO).toBe('5534991360223,5534991360172');
  });

  it('VENDA_AVISO_PHONES (separada por vírgula) manda; só dígitos, sem repetir', () => {
    process.env.VENDA_AVISO_PHONES = ' +55 (11) 99999-0000 , 5511988887777,5511999990000 ';
    expect(telefonesDoAviso()).toEqual(['5511999990000', '5511988887777']);
  });

  it('manda a MESMA mensagem para os 2 números, pela linha solardoc, com 3 s entre eles', async () => {
    const dormir = vi.fn(async (_ms: number) => {});
    const r = await enviarAvisoVendaCurto(
      { tipo: 'nova', plano: 'VIP', valor: 67, meio: 'cartao', quando: QUANDO },
      { resumo: async () => RESUMO, dormir },
    );
    expect(h.envios.map((e) => e.tel)).toEqual(['5534991360223', '5534991360172']);
    expect(h.envios[0].texto).toBe(h.envios[1].texto);
    expect(h.envios.every((e) => e.linha === 'solardoc')).toBe(true);
    expect(dormir).toHaveBeenCalledTimes(1);
    expect(dormir).toHaveBeenCalledWith(INTERVALO_ENTRE_ENVIOS_MS);
    expect(INTERVALO_ENTRE_ENVIOS_MS).toBe(3000);
    expect(r).toMatchObject({ enviados: 2, total: 2, primeiroEnviou: true, destinos: ['0223', '0172'] });
  });

  it('o intervalo real é de 3 s (e VENDA_AVISO_INTERVALO_MS troca)', () => {
    expect(intervaloEntreEnvios()).toBe(3000);
    process.env.VENDA_AVISO_INTERVALO_MS = '0';
    expect(intervaloEntreEnvios()).toBe(0);
    process.env.VENDA_AVISO_INTERVALO_MS = 'abc';
    expect(intervaloEntreEnvios()).toBe(3000);
  });

  it('um número que falha não impede o outro, e nada lança', async () => {
    h.falha.add('5534991360223');
    const r = await enviarAvisoVendaCurto(
      { tipo: 'nova', plano: 'VIP', valor: 67, meio: 'cartao', quando: QUANDO },
      { resumo: async () => RESUMO, dormir: async () => {} },
    );
    expect(h.envios.map((e) => e.tel)).toEqual(['5534991360172']);
    expect(r).toMatchObject({ enviados: 1, total: 2, primeiroEnviou: false });
  });

  it('soPrimeiro (rota de teste): só o primeiro número e nunca espera', async () => {
    const dormir = vi.fn(async (_ms: number) => {});
    const r = await enviarAvisoVendaCurto(
      { tipo: 'nova', plano: 'VIP', valor: 67, meio: 'cartao', quando: QUANDO },
      { resumo: async () => RESUMO, dormir, soPrimeiro: true },
    );
    expect(h.envios.map((e) => e.tel)).toEqual(['5534991360223']);
    expect(dormir).not.toHaveBeenCalled();
    expect(r.destinos).toEqual(['0223']);
  });
});

describe('o resumo nunca impede o aviso', () => {
  const aviso = { tipo: 'nova' as const, plano: 'VIP', valor: 67, meio: 'cartao' as const, quando: QUANDO };
  const SEM_RESUMO = '☀️ *SolarDoc* · Nova assinatura! 🎉\n\n💎 VIP · R$ 67,00/mês\n💳 Cartão · 🕐 08/12 às 15:10';

  it('resumo que falha: o aviso sai sem as 5 linhas, para os 2 números', async () => {
    const r = await enviarAvisoVendaCurto(aviso, { resumo: async () => { throw new Error('stripe fora'); }, dormir: async () => {} });
    expect(r.resumo).toBeNull();
    expect(h.envios.map((e) => e.texto)).toEqual([SEM_RESUMO, SEM_RESUMO]);
  });

  it('resumo que demora mais que o teto: o aviso sai sem as 5 linhas, sem esperar o resumo acabar', async () => {
    vi.useFakeTimers();
    const lento = () => new Promise<ResumoFinanceiro>((ok) => setTimeout(() => ok(RESUMO), 60_000));
    const p = enviarAvisoVendaCurto(aviso, { resumo: lento, dormir: async () => {} });
    await vi.advanceTimersByTimeAsync(LIMITE_DO_RESUMO_MS + 1);
    const r = await p;
    expect(LIMITE_DO_RESUMO_MS).toBe(20_000);   // o aviso roda em segundo plano: o resumo ganhou fôlego
    expect(r.resumo).toBeNull();
    expect(h.envios[0].texto).toBe(SEM_RESUMO);
    await vi.advanceTimersByTimeAsync(60_000);   // o resumo atrasado termina depois e não faz nada
    expect(h.envios).toHaveLength(2);
  });

  it('resumo que chega a tempo entra no texto', async () => {
    const r = await enviarAvisoVendaCurto(aviso, { resumo: async () => RESUMO, dormir: async () => {} });
    expect(r.resumo).toEqual(RESUMO);
    expect(h.envios[0].texto).toContain('👥 *Assinantes ativos:* 82');
  });

  it('VENDA_AVISO_RESUMO=off: o aviso sai sem as 5 linhas e o cálculo nem roda', async () => {
    process.env.VENDA_AVISO_RESUMO = 'off';
    const r = await enviarAvisoVendaCurto(aviso, { dormir: async () => {} });   // o mock do cálculo lançaria se fosse chamado
    expect(r.resumo).toBeNull();
    expect(h.envios[0].texto).toBe(SEM_RESUMO);
  });

  it('o cálculo do resumo que lança por dentro também vira aviso sem as 5 linhas (padrão: usa o cálculo real)', async () => {
    const r = await enviarAvisoVendaCurto(aviso, { dormir: async () => {} });   // o mock lança 'não deveria ser chamado'
    expect(r.resumo).toBeNull();
    expect(h.envios).toHaveLength(2);
    expect(h.envios[0].texto).toBe(SEM_RESUMO);
  });
});
