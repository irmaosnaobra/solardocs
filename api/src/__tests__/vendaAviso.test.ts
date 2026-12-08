import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── O que este teste protege ────────────────────────────────────────────────
// O aviso de venda é a única peça do webhook que fala com uma PESSOA. Dois
// jeitos de ele apodrecer em silêncio, os dois cobertos aqui:
//   1) a Stripe reentrega o mesmo checkout.session.completed por até 3 dias —
//      avisar duas vezes ensina o dono a ignorar o aviso;
//   2) a linha do WhatsApp cai (aconteceu 3x entre 04 e 06/08) — sem o e-mail
//      de fallback a venda passa e ninguém fica sabendo, que é exatamente o
//      problema que motivou a feature.
// Desde 09/12/2026 o TEXTO é o padrão curto de avisoVendaCurto.ts (formato exato, plural, milhar e resumo têm teste
// próprio em avisoVendaCurto.test.ts); aqui se prova QUANDO ele sai e para QUEM.

type Row = Record<string, any>;
const sales: Row[] = [];
// PK de `system_state` — é ela que trava a renovação já avisada.
const systemState = new Set<string>();
let falharLeitura = false;

// Fake do Supabase com estado: precisa respeitar o `.is('aviso_dono_em', null)`
// e a colisão de PK do INSERT, senão as duas travas "passam" no teste e falham
// em produção.
vi.mock('../utils/supabase', () => {
  function query(tabela: string) {
    const filtros: Array<(r: Row) => boolean> = [];
    let patch: Row | null = null;
    const alvos = () => sales.filter((r) => filtros.every((f) => f(r)));
    const q: any = {
      update: (p: Row) => { patch = p; return q; },
      eq: (col: string, val: any) => { filtros.push((r) => String(r[col]) === String(val)); return q; },
      is: (col: string, val: any) => { filtros.push((r) => (r[col] ?? null) === val); return q; },
      select: () => q,
      // 23505 é o que o Postgres devolve quando a chave já existe — é ELE que
      // impede a renovação de ser avisada duas vezes numa reentrega.
      insert: async (linha: Row) => {
        if (tabela !== 'system_state') return { data: null, error: null };
        if (systemState.has(linha.key)) return { data: null, error: { code: '23505' } };
        systemState.add(linha.key);
        return { data: null, error: null };
      },
      // `await supabase.from('sales').select(...).eq(...)` sem maybeSingle —
      // é assim que o historicoDoCliente lê as compras antigas do e-mail.
      then: (ok: any, erro: any) => Promise.resolve(
        falharLeitura ? { data: null, error: new Error('banco fora') } : { data: alvos(), error: null },
      ).then(ok, erro),
      maybeSingle: async () => {
        const linhas = alvos();
        if (!linhas.length) return { data: null, error: null };
        linhas.forEach((r) => Object.assign(r, patch));
        return { data: { id: linhas[0].id }, error: null };
      },
    };
    return q;
  }
  return { supabase: { from: (t: string) => query(t) } };
});

const DONO = '5534991360223';
const DIEGO = '5534991360172';
const enviados: Array<{ phone: string; texto: string; linha: string }> = [];
// Números cujo envio falha (a Z-API recusa); '*' = todos; vazio = todos passam.
let falhar = new Set<string>();
vi.mock('../services/agents/zapiClient', () => ({
  sendWhatsApp: vi.fn(async (phone: string, texto: string, linha: string) => {
    if (falhar.has('*') || falhar.has(phone)) throw new Error('[zapi:solardoc] em cooldown (instância indisponível)');
    enviados.push({ phone, texto, linha });
  }),
}));

const emails: Array<{ assunto: string; corpo: string }> = [];
vi.mock('../utils/mailer', () => ({
  sendOpsAlert: vi.fn(async (assunto: string, corpo: string) => { emails.push({ assunto, corpo }); }),
}));

vi.mock('../utils/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

// O resumo financeiro tem teste próprio (avisoVendaResumo.test.ts); aqui ele é fixo para o texto ser previsível.
const RESUMO = {
  hojeNovas: 2, hojeRenovacoes: 3, hojeValor: 335, recebidoMes: 4120, previstoMes: 5600, acumulado: 48300, assinantesAtivos: 82,
};
vi.mock('../services/avisoVendaResumo', () => ({ calcularResumoFinanceiro: vi.fn(async () => RESUMO) }));

// Resumo fixo (o setup global o desliga) e sem esperar os 3 s entre os números: o intervalo tem teste próprio.
vi.mock('../services/avisoVendaCurto', async (importOriginal) => {
  const m = await importOriginal<typeof import('../services/avisoVendaCurto')>();
  return { ...m, enviarAvisoVendaCurto: (a: any, o: any = {}) => m.enviarAvisoVendaCurto(a, { dormir: async () => {}, resumo: async () => RESUMO, ...o }) };
});

import { avisarVendaAoDono, historicoDoCliente, avisarRenovacaoAoDono } from '../services/vendaAviso';
import { TELEFONE_DO_DONO } from '../services/avisoVendaCurto';

const venda = (over: Record<string, any> = {}) => ({
  produto: 'VIP', valor: 67, cobrouAgora: true,
  email: 'novo@integrador.com', nome: 'Luiz', phone: '5534991360223',
  utmSource: 'ig', utmCampaign: 'camp-1', utmContent: 'criativo-3',
  ...over,
});

beforeEach(() => {
  sales.length = 0; enviados.length = 0; emails.length = 0; systemState.clear();
  falhar = new Set(); falharLeitura = false;
  delete process.env.VENDA_AVISO_PHONES;
  sales.push({ id: 'venda-1', aviso_dono_em: null });
});

const diasAtras = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

describe('aviso de venda no WhatsApp do dono e do Diego', () => {
  it('manda o aviso curto para o dono e para o Diego, pela linha solardoc', async () => {
    const r = await avisarVendaAoDono('venda-1', venda());
    expect(r).toBe('enviado');
    expect(enviados.map((e) => e.phone)).toEqual([DONO, DIEGO]);
    expect(enviados.every((e) => e.linha === 'solardoc')).toBe(true); // nunca a IO, que é a que cai
    const t = enviados[0].texto;
    expect(t.split('\n')[0]).toBe('☀️ *SolarDoc* · Nova assinatura! 🎉');
    expect(t).toContain('💎 VIP · R$ 67,00/mês');
    expect(t).toContain('💳 Cartão · 🕐 ');
    expect(t).toContain('👥 *Assinantes ativos:* 82');
    expect(enviados[1].texto).toBe(t);
  });

  it('não leva nome, e-mail, WhatsApp, UTM nem origem do cliente', async () => {
    await avisarVendaAoDono('venda-1', venda({
      origem: 'anuncio', origemDetalhe: 'campanha 1',
      historico: { tipo: 'novo', primeiraCompra: null, comprasAnteriores: 0, assinaturaAtiva: false },
    }));
    const t = enviados[0].texto;
    for (const proibido of ['Luiz', 'novo@integrador.com', 'wa.me', '5534991360223', 'criativo-3', 'camp-1', 'Origem', 'Meta', 'Anúncio']) {
      expect(t).not.toContain(proibido);
    }
  });

  it('o valor é o que o cartão COBROU (cupom, adicional), não o de tabela', async () => {
    await avisarVendaAoDono('venda-1', venda({ cobrado: 19 }));
    expect(enviados[0].texto).toContain('💎 VIP · R$ 19,00/mês');
  });

  it('anual sai por ano', async () => {
    await avisarVendaAoDono('venda-1', venda({ produto: 'VIP ANUAL', valor: 564, cobrado: 564 }));
    expect(enviados[0].texto).toContain('💎 VIP anual · R$ 564,00/ano');
  });

  it('venda em trial não finge que o dinheiro entrou: mostra o preço do plano e avisa que ainda não cobrou', async () => {
    await avisarVendaAoDono('venda-1', venda({ cobrouAgora: false, produto: 'VIP PROMO', valor: 49, cobrado: 0 }));
    const t = enviados[0].texto;
    expect(t).toContain('💎 VIP PROMO · R$ 49,00/mês');
    expect(t.trim().split('\n').pop()).toBe('⚠️ Em teste grátis: ainda não cobrou');
  });

  it('reentrega da Stripe não avisa duas vezes', async () => {
    expect(await avisarVendaAoDono('venda-1', venda())).toBe('enviado');
    expect(await avisarVendaAoDono('venda-1', venda())).toBe('duplicado');
    expect(enviados).toHaveLength(2);   // dono + Diego, uma vez só
    expect(sales[0].aviso_dono_em).toBeTruthy();
  });

  it('linha caída cai pro e-mail — a venda não passa em silêncio', async () => {
    falhar = new Set(['*']);
    const r = await avisarVendaAoDono('venda-1', venda());
    expect(r).toBe('email');
    expect(enviados).toHaveLength(0);
    expect(emails).toHaveLength(1);
    expect(emails[0].assunto).toContain('R$ 67,00');
    expect(emails[0].corpo).toContain('Nova assinatura');
  });

  it('o Diego fora do ar não derruba nem duplica o do dono, e não gera e-mail', async () => {
    falhar = new Set([DIEGO]);
    expect(await avisarVendaAoDono('venda-1', venda())).toBe('enviado');
    expect(enviados.map((e) => e.phone)).toEqual([DONO]);
    expect(emails).toHaveLength(0);
  });

  it('o dono fora do ar e o Diego no ar: o e-mail de reserva sai (o dono não fica sem saber)', async () => {
    falhar = new Set([DONO]);
    expect(await avisarVendaAoDono('venda-1', venda())).toBe('email');
    expect(enviados.map((e) => e.phone)).toEqual([DIEGO]);
    expect(emails).toHaveLength(1);
  });

  it('venda que não entrou no ledger avisa mesmo assim (sem trava pra perder)', async () => {
    const r = await avisarVendaAoDono(null, venda());
    expect(r).toBe('enviado');
    expect(enviados).toHaveLength(2);
  });

  it('VENDA_AVISO_PHONES troca quem recebe', async () => {
    process.env.VENDA_AVISO_PHONES = '5511999990000';
    await avisarVendaAoDono('venda-1', venda());
    expect(enviados.map((e) => e.phone)).toEqual(['5511999990000']);
  });

  it('assinatura anterior ainda viva: a linha ⚠️ fecha o aviso (sem e-mail) e o detalhe com o e-mail vai SÓ pro dono', async () => {
    await avisarVendaAoDono('venda-1', venda({
      historico: { tipo: 'recorrente', primeiraCompra: '2026-05-18T00:00:00Z', comprasAnteriores: 2, assinaturaAtiva: true },
    }));
    const curtos = enviados.filter((e) => e.texto.startsWith('☀️'));
    expect(curtos.map((e) => e.phone)).toEqual([DONO, DIEGO]);
    for (const c of curtos) {
      expect(c.texto.trim().split('\n').pop()).toBe('⚠️ A assinatura ANTERIOR ainda está ativa: cobrança dobrada, confira na Stripe');
      expect(c.texto).not.toContain('novo@integrador.com');
    }
    const detalhe = enviados.filter((e) => e.texto.includes('novo@integrador.com'));
    expect(detalhe).toHaveLength(1);
    expect(detalhe[0].phone).toBe(DONO);   // só o dono, nunca o Diego
  });

  it('o alerta com o e-mail do cliente vai SEMPRE para o número do dono, mesmo com a env trocando a ordem ou tirando o dono', async () => {
    const dobrada = { historico: { tipo: 'recorrente', primeiraCompra: '2026-05-18T00:00:00Z', comprasAnteriores: 2, assinaturaAtiva: true } };
    for (const lista of ['5534991360172,5534991360223', '5534991360172', '5511999990000']) {
      enviados.length = 0; sales.length = 0; sales.push({ id: 'venda-1', aviso_dono_em: null });
      process.env.VENDA_AVISO_PHONES = lista;
      await avisarVendaAoDono('venda-1', venda(dobrada));
      const detalhe = enviados.filter((e) => e.texto.includes('novo@integrador.com'));
      expect(detalhe.map((e) => e.phone)).toEqual([DONO]);
      expect(TELEFONE_DO_DONO).toBe(DONO);
    }
  });

  it('recorrente sem assinatura anterior viva não gera linha ⚠️', async () => {
    await avisarVendaAoDono('venda-1', venda({
      historico: { tipo: 'recorrente', primeiraCompra: '2026-05-18T00:00:00Z', comprasAnteriores: 1, assinaturaAtiva: false },
    }));
    expect(enviados[0].texto).not.toContain('⚠️');
    expect(enviados).toHaveLength(2);
  });
});

// ── HISTÓRICO DO CLIENTE ────────────────────────────────────────────────────
// Os dois avisos que o Thiago mostrou em 14/08 eram idênticos, e um deles era
// um cliente de 22/05 voltando pelo cupom de R$19. Duas opções, decisão dele:
// ou o e-mail nunca comprou, ou já comprou. Se a assinatura anterior ainda está
// ativa não vira um terceiro tipo — quem paga duas vezes abre chargeback. Desde
// 09/12 isso vira a linha ⚠️ do aviso curto; a apuração em si continua aqui.
describe('histórico do cliente', () => {
  const chamada = (over: Record<string, any> = {}) => ({
    email: 'quem@integrador.com',
    checkoutSessionIdAtual: 'cs_agora',
    subscriptionIdAtual: 'sub_agora',
    ...over,
  });

  it('sem compra anterior é cliente NOVO', async () => {
    sales.push({ email: 'quem@integrador.com', checkout_session_id: 'cs_agora', status: 'paid' });
    const h = await historicoDoCliente(chamada());
    expect(h).toEqual({ tipo: 'novo', primeiraCompra: null, comprasAnteriores: 0, assinaturaAtiva: false });
  });

  it('assinatura antiga VIVA na Stripe: segue RECORRENTE e marca a anterior como ativa', async () => {
    sales.push(
      { email: 'quem@integrador.com', checkout_session_id: 'cs_maio', subscription_id: 'sub_velha', status: 'active', card_passed_at: diasAtras(88) },
      { email: 'quem@integrador.com', checkout_session_id: 'cs_agora', subscription_id: 'sub_agora', status: 'paid', card_passed_at: diasAtras(0) },
    );
    const h = await historicoDoCliente(chamada({ assinaturaViva: async () => true }));
    expect(h?.tipo).toBe('recorrente');   // só existem dois tipos
    expect(h?.assinaturaAtiva).toBe(true);
    expect(h?.comprasAnteriores).toBe(1);
  });

  it('a Stripe manda mais que o ledger: sub cancelada há 10min não vira alarme de dobrada', async () => {
    // O ledger é reconciliado de hora em hora — dentro dessa hora ele ainda diz
    // 'active' pra uma assinatura que já morreu. Sem a conferida na Stripe, o
    // aviso apontaria cobrança dobrada em cima de uma reativação limpa.
    sales.push(
      { email: 'quem@integrador.com', checkout_session_id: 'cs_maio', subscription_id: 'sub_velha', status: 'active', card_passed_at: diasAtras(84) },
      { email: 'quem@integrador.com', checkout_session_id: 'cs_agora', subscription_id: 'sub_agora', status: 'paid', card_passed_at: diasAtras(0) },
    );
    const h = await historicoDoCliente(chamada({ assinaturaViva: async () => false }));
    expect(h?.tipo).toBe('recorrente');
    expect(h?.assinaturaAtiva).toBe(false);
  });

  it('linha do backfill (sem subscription_id) cai no status do ledger', async () => {
    sales.push(
      { email: 'quem@integrador.com', checkout_session_id: 'cs_velho', subscription_id: null, status: 'canceled', card_passed_at: diasAtras(120) },
      { email: 'quem@integrador.com', checkout_session_id: 'cs_agora', subscription_id: 'sub_agora', status: 'paid', card_passed_at: diasAtras(0) },
    );
    const viva = vi.fn(async () => true);
    const h = await historicoDoCliente(chamada({ assinaturaViva: viva }));
    expect(viva).not.toHaveBeenCalled(); // não há sub antiga pra perguntar
    expect(h?.tipo).toBe('recorrente');
    expect(h?.assinaturaAtiva).toBe(false); // ledger dizia 'canceled'
  });

  it('Stripe fora não derruba nada — o ledger decide', async () => {
    sales.push(
      { email: 'quem@integrador.com', checkout_session_id: 'cs_maio', subscription_id: 'sub_velha', status: 'active', card_passed_at: diasAtras(40) },
      { email: 'quem@integrador.com', checkout_session_id: 'cs_agora', subscription_id: 'sub_agora', status: 'paid' },
    );
    const h = await historicoDoCliente(chamada({
      assinaturaViva: async () => { throw new Error('stripe 503'); },
    }));
    expect(h?.tipo).toBe('recorrente');
    expect(h?.assinaturaAtiva).toBe(true); // o ledger dizia 'active'
  });

  it('com muitas assinaturas antigas, a VIVA (mais nova) não fica fora do corte de 3', async () => {
    // Já existe um e-mail com 3 subs no ledger. Como o Postgres devolve sem
    // ordem, cortar 3 quaisquer podia deixar a assinatura viva de fora — e o
    // aviso calaria a cobrança dobrada no comprador mais repetido de todos.
    sales.push(
      { email: 'quem@integrador.com', checkout_session_id: 'cs_1', subscription_id: 'sub_1', status: 'canceled', card_passed_at: diasAtras(200) },
      { email: 'quem@integrador.com', checkout_session_id: 'cs_2', subscription_id: 'sub_2', status: 'canceled', card_passed_at: diasAtras(150) },
      { email: 'quem@integrador.com', checkout_session_id: 'cs_3', subscription_id: 'sub_3', status: 'canceled', card_passed_at: diasAtras(100) },
      { email: 'quem@integrador.com', checkout_session_id: 'cs_4', subscription_id: 'sub_viva', status: 'canceled', card_passed_at: diasAtras(30) },
      { email: 'quem@integrador.com', checkout_session_id: 'cs_agora', subscription_id: 'sub_agora', status: 'paid', card_passed_at: diasAtras(0) },
    );
    const perguntadas: string[] = [];
    const h = await historicoDoCliente(chamada({
      assinaturaViva: async (s: string) => { perguntadas.push(s); return s === 'sub_viva'; },
    }));
    expect(perguntadas).toContain('sub_viva');
    expect(perguntadas).not.toContain('sub_1'); // a mais velha é a que sai
    expect(h?.assinaturaAtiva).toBe(true);
    expect(h?.comprasAnteriores).toBe(4);
  });

  it('banco fora: devolve null em vez de chutar "novo"', async () => {
    falharLeitura = true;
    const h = await historicoDoCliente(chamada());
    expect(h).toBeNull();
  });

  it('ultimaCompra ignora linha pulada por teste/duplicada e compra posterior a esta venda', async () => {
    const venda0 = '2026-10-29T12:00:00.000Z';
    sales.push(
      { id: 'a', checkout_session_id: 'cs_a', email: 'h@example.com', status: 'paid', card_passed_at: '2026-10-29T11:00:00.000Z', meta_skip_motivo: 'teste' },
      { id: 'b', checkout_session_id: 'cs_b', email: 'h@example.com', status: 'paid', card_passed_at: '2026-10-29T11:30:00.000Z', meta_skip_motivo: 'duplicada' },
      { id: 'c', checkout_session_id: 'cs_c', email: 'h@example.com', status: 'paid', card_passed_at: '2026-10-28T08:00:00.000Z', meta_skip_motivo: null },
      { id: 'd', checkout_session_id: 'cs_d', email: 'h@example.com', status: 'paid', card_passed_at: '2026-10-29T13:00:00.000Z', meta_skip_motivo: null },
    );
    const h = await historicoDoCliente({ email: 'h@example.com', checkoutSessionIdAtual: 'cs_atual', vendaEm: venda0 });
    expect(h?.ultimaCompra).toBe('2026-10-28T08:00:00.000Z');
  });
});

// ── Renovação mensal ────────────────────────────────────────────────────────
// A plataforma é assinatura: do 2º mês em diante o dinheiro entrava sem avisar
// ninguém. Duas coisas podem apodrecer aqui em silêncio: a trava (avisar a
// mesma fatura duas vezes) e o VALOR (mostrar o de tabela em vez do cobrado —
// é assim que o Thiago descobre que o cliente do cupom de R$19 ficou).
describe('aviso de renovação', () => {
  const renov = (over: Record<string, any> = {}) => ({
    produto: 'VIP', valor: 67,
    email: 'assinante@integrador.com', nome: 'Rodrigo', phone: '5534991360223',
    clienteDesde: diasAtras(88),
    ...over,
  });

  it('cabeçalho de renovação e a linha do plano com o mês da assinatura', async () => {
    const r = await avisarRenovacaoAoDono('in_1', renov());
    expect(r).toBe('enviado');
    expect(enviados.map((e) => e.phone)).toEqual([DONO, DIEGO]);
    expect(enviados[0].linha).toBe('solardoc');

    const t = enviados[0].texto;
    expect(t.split('\n')[0]).toBe('☀️ *SolarDoc* · Renovação 🔁');
    expect(t).toContain('💎 VIP · R$ 67,00/mês · 3º mês');   // 88 dias = está no 3º mês
    expect(t).toContain('💳 Cartão · 🕐 ');
    expect(t).not.toContain('assinante@integrador.com');
    expect(t).not.toContain('Rodrigo');
  });

  it('primeira fatura paga depois do teste grátis (vem como ciclo) sai como assinatura NOVA, sem "Nº mês"', async () => {
    const r = await avisarRenovacaoAoDono('in_primeira', renov({ primeiraFaturaPaga: true, clienteDesde: diasAtras(7) }));
    expect(r).toBe('enviado');
    const t = enviados[0].texto;
    expect(t.split('\n')[0]).toBe('☀️ *SolarDoc* · Nova assinatura! 🎉');
    expect(t).toContain('💎 VIP · R$ 67,00/mês\n');
    expect(t).not.toContain('º mês');
    expect(enviados.map((e) => e.phone)).toEqual([DONO, DIEGO]);
  });

  it('apurarPrimeiraFaturaPaga roda DEPOIS da trava: reentrega barrada não consulta; a primeira vez consulta e vira nova', async () => {
    const apurar = vi.fn(async () => true);
    expect(await avisarRenovacaoAoDono('in_trava', renov({ apurarPrimeiraFaturaPaga: apurar }))).toBe('enviado');
    expect(apurar).toHaveBeenCalledTimes(1);
    expect(enviados[0].texto.split('\n')[0]).toBe('☀️ *SolarDoc* · Nova assinatura! 🎉');
    expect(await avisarRenovacaoAoDono('in_trava', renov({ apurarPrimeiraFaturaPaga: apurar }))).toBe('duplicado');
    expect(apurar).toHaveBeenCalledTimes(1);      // a reentrega parou na trava, sem consultar de novo
  });

  it('apurarPrimeiraFaturaPaga que falha: vale renovação e o aviso sai igual', async () => {
    const apurar = vi.fn(async () => { throw new Error('stripe fora'); });
    expect(await avisarRenovacaoAoDono('in_falha', renov({ apurarPrimeiraFaturaPaga: apurar, clienteDesde: diasAtras(88) }))).toBe('enviado');
    expect(enviados[0].texto.split('\n')[0]).toBe('☀️ *SolarDoc* · Renovação 🔁');
    expect(enviados[0].texto).toContain('3º mês');
  });

  it('sem a marca de primeira fatura paga, o mesmo caso segue como renovação com o mês', async () => {
    await avisarRenovacaoAoDono('in_seguinte', renov({ primeiraFaturaPaga: false, clienteDesde: diasAtras(40) }));
    expect(enviados[0].texto.split('\n')[0]).toBe('☀️ *SolarDoc* · Renovação 🔁');
    expect(enviados[0].texto).toContain('2º mês');
  });

  it('o valor é o COBRADO, não o de tabela — é como se vê o cupom que ficou', async () => {
    // Entrou por R$19 com o ACESSO19 e renovou nos R$67 cheios.
    await avisarRenovacaoAoDono('in_67', renov({ valor: 67 }));
    await avisarRenovacaoAoDono('in_19', renov({ valor: 19 }));
    expect(enviados[0].texto).toContain('R$ 67,00/mês');
    expect(enviados[2].texto).toContain('R$ 19,00/mês');
  });

  it('reentrega da Stripe não avisa a mesma fatura duas vezes', async () => {
    expect(await avisarRenovacaoAoDono('in_2', renov())).toBe('enviado');
    expect(await avisarRenovacaoAoDono('in_2', renov())).toBe('duplicado');
    expect(enviados).toHaveLength(2);   // dono + Diego, uma vez só
  });

  it('a trava é por FATURA — o mês seguinte avisa normalmente', async () => {
    // Se a trava fosse a linha de `sales` (como na venda), a 1ª renovação
    // carimbaria a venda e TODAS as outras voltariam 'duplicado', pra sempre.
    await avisarRenovacaoAoDono('in_agosto', renov());
    await avisarRenovacaoAoDono('in_setembro', renov());
    expect(enviados).toHaveLength(4);
  });

  it('sem tempo de casa apurado, avisa mesmo assim, sem o nº do mês', async () => {
    await avisarRenovacaoAoDono('in_3', renov({ clienteDesde: null }));
    expect(enviados[0].texto).toContain('💎 VIP · R$ 67,00/mês\n');
    expect(enviados[0].texto).not.toContain('º mês');
    expect(enviados[0].texto.split('\n')[0]).toBe('☀️ *SolarDoc* · Renovação 🔁');
  });

  it('linha caída cai pro e-mail — a renovação não passa em silêncio', async () => {
    falhar = new Set(['*']);
    expect(await avisarRenovacaoAoDono('in_4', renov())).toBe('email');
    expect(emails[0].assunto).toContain('🔄 Renovação');
    expect(emails[0].corpo).toContain('Renovação');
  });
});
