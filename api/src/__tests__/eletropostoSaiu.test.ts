import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BancoFalso } from './bancoFalsoQuiz';

// "Saiu sem marcar" do quiz do eletroposto (09/12/2026): o rascunho da página vira card MUDO na agenda, sem mensagem ao cliente.
const h = vi.hoisted(() => ({
  main: null as any, ger: null as any, bloqueado: false, rodizio: 0, vagas: [] as string[],
  envios: [] as Array<{ tel: string; texto: string }>,
}));
vi.mock('../utils/supabase', () => ({ supabase: { from: (t: string) => h.main.from(t) } }));
vi.mock('../utils/supabaseGerador', () => ({ geradorComServiceKey: false, supabaseGerador: { from: (t: string) => h.ger.from(t) } }));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../services/io/eletropostoVagas', async (orig) => ({
  ...(await orig<typeof import('../services/io/eletropostoVagas')>()), proximasVagas: async () => h.vagas,
}));
vi.mock('../services/agents/zapiClient', async (orig) => ({
  ...(await orig<typeof import('../services/agents/zapiClient')>()),
  sendWhatsApp: async (tel: string, texto: string) => { h.envios.push({ tel, texto }); },
}));
vi.mock('../services/agents/whatsapp/silenciar', async (orig) => ({
  ...(await orig<typeof import('../services/agents/whatsapp/silenciar')>()), estaBloqueado: async () => h.bloqueado,
}));
vi.mock('../services/io/eletropostoCard', async (orig) => ({
  ...(await orig<typeof import('../services/io/eletropostoCard')>()), consultaDoRodizio: async () => ({ count: h.rodizio, error: null }),
}));

import {
  decidirRascunho, sanearRascunho, chaveDoRascunho, runEletropostoSaiuTick, observacaoSaiuEletroposto, encerrarSaiuEletroposto,
  ESPERA_MS, VALE_ATE_MS, MAX_CARDS_POR_RODADA, PREFIXO_RASCUNHO, PREFIXO_CLAIM, type RascunhoEp,
} from '../services/io/eletropostoSaiu';
import {
  etiquetaDeLead, ehCardSemAvisoAutomatico, ehOrigemEletroposto, ehCardDoLote, ORIGEM_SAIU_EP,
} from '../services/agenda/origemEtiqueta';
import { produtoDaOrigem } from '../services/agentes5040/porteiro';
import { ORIGENS_COM_FICHA } from '../services/agentes5040/chaves';

const MIN = 60_000;
const nenhum = new Set<string>();
const livre = { cardEp: false, nota1: false, parceria: false, bloqueado: false };

const dados = (o: Partial<RascunhoEp> = {}): RascunhoEp => ({
  nome: 'Carlos Pereira', telefone: '5534991112222', cidade: 'Uberlândia-MG', porta: 'comercio', nota: 2,
  resumo: 'Perfil: Posto · Ponto: Já tenho o ponto definido', src: null, utm: { utm_source: 'fb', utm_content: '120200000000001' }, ...o,
});

describe('decidirRascunho (a decisão pura)', () => {
  const agora = Date.parse('2026-12-09T15:00:00Z');
  it('com menos de 20 min espera, mesmo sem ler o banco', () => {
    expect(decidirRascunho(agora - 5 * MIN, null, agora)).toBe('esperar');
    expect(decidirRascunho(agora - (ESPERA_MS - 1), livre, agora)).toBe('esperar');
  });
  it('passou de 20 min e o telefone está livre: cria', () => {
    expect(decidirRascunho(agora - 25 * MIN, livre, agora)).toBe('criar');
    expect(decidirRascunho(agora - ESPERA_MS, livre, agora)).toBe('criar');
  });
  it('já tem card de eletroposto, ficha NOTA 1, cadastro de parceria ou está bloqueado: descarta', () => {
    for (const k of ['cardEp', 'nota1', 'parceria', 'bloqueado'] as const) {
      expect(decidirRascunho(agora - 25 * MIN, { ...livre, [k]: true }, agora)).toBe('descartar');
    }
  });
  it('sem leitura do banco (null) nunca cria: espera a próxima rodada', () => {
    expect(decidirRascunho(agora - 25 * MIN, null, agora)).toBe('esperar');
  });
  it('mais de 48 h sai de qualquer jeito, com ou sem card', () => {
    expect(decidirRascunho(agora - VALE_ATE_MS - 1, livre, agora)).toBe('expirar');
    expect(decidirRascunho(agora - VALE_ATE_MS - 1, { ...livre, cardEp: true }, agora)).toBe('expirar');
    expect(decidirRascunho(agora - VALE_ATE_MS - 1, null, agora)).toBe('expirar');
  });
  it('data que não lê vira expirar (nunca um card com data estranha)', () => {
    expect(decidirRascunho(NaN, livre, agora)).toBe('expirar');
  });
});

describe('sanearRascunho (a rota é pública)', () => {
  it('aceita o corpo da página e corta o que é de gente', () => {
    const r = sanearRascunho({
      nome: '  Carlos *Pereira* https://x.com ', telefone: '+55 (34) 99111-2222', cidade: 'Uberlândia-MG', porta: 'carregador', nota: 3,
      resumo: 'Potência: 120 kW\nlink http://golpe.com', src: 'BIO', utm_source: 'fb', utm_term: 'x'.repeat(500), fbc: 'não entra',
    });
    expect(r).toMatchObject({ telefone: '5534991112222', porta: 'carregador', nota: 3, src: 'bio' });
    expect(r!.nome).toBe('Carlos Pereira');
    expect(r!.resumo).not.toMatch(/http|\n/);
    expect(r!.utm.utm_term).toHaveLength(200);
    expect(Object.keys(r!.utm).sort()).toEqual(['utm_source', 'utm_term']);
  });
  it('recusa nome curto e telefone que não é brasileiro com DDD', () => {
    expect(sanearRascunho({ nome: 'Al', telefone: '5534991112222' })).toBeNull();
    expect(sanearRascunho({ nome: 'Carlos Pereira', telefone: '34991112222' })).toBeNull();
    expect(sanearRascunho({ nome: 'Carlos Pereira', telefone: '553499111' })).toBeNull();
    expect(sanearRascunho(null)).toBeNull();
    expect(sanearRascunho('texto')).toBeNull();
  });
  it('porta fora da lista vira outro; nota fora de 1 a 3 vira null; src torto vira null', () => {
    const r = sanearRascunho({ nome: 'Carlos Pereira', telefone: '5534991112222', porta: 'hack', nota: 9, src: 'a b!' });
    expect(r).toMatchObject({ porta: 'outro', nota: null, src: null });
  });
  it('ler de novo o que foi guardado dá o mesmo rascunho (o tick revalida o valor do banco)', () => {
    const d = dados({ src: 'ig', nota: 3 });
    expect(sanearRascunho(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });
  it('a chave do rascunho é DDD + 8 últimos: tolera o 9 e o 55', () => {
    expect(chaveDoRascunho('5534991112222')).toBe(`${PREFIXO_RASCUNHO}3491112222`);
    expect(chaveDoRascunho('553491112222')).toBe(chaveDoRascunho('5534991112222'));
    expect(chaveDoRascunho('123')).toBeNull();
  });
});

describe('a origem saiu_eletroposto', () => {
  it('é muda por construção (nenhuma régua fala com o cliente) e continua família de eletroposto', () => {
    expect(ehCardSemAvisoAutomatico('saiu_eletroposto')).toBe(true);
    expect(ehCardSemAvisoAutomatico(ORIGEM_SAIU_EP)).toBe(true);
    expect(ehOrigemEletroposto('saiu_eletroposto')).toBe(true);
    expect(ehCardDoLote('saiu_eletroposto')).toBe(false);
    expect(ehCardSemAvisoAutomatico('lp_eletroposto')).toBe(false);
  });
  it('não entra na ficha automática (ORIGENS_COM_FICHA) e o porteiro a reconhece como eletroposto', () => {
    expect(ORIGENS_COM_FICHA).not.toContain('saiu_eletroposto');
    expect(produtoDaOrigem('saiu_eletroposto')).toBe('eletroposto');
  });
  it('a etiqueta sai do src: sem src = EP Tráfego, bio = EP Bio, dm e ig = EP Organic', () => {
    expect(etiquetaDeLead('saiu_eletroposto', null, nenhum)).toBe('EP Tráfego');
    expect(etiquetaDeLead('saiu_eletroposto', '', nenhum)).toBe('EP Tráfego');
    expect(etiquetaDeLead('saiu_eletroposto', 'fb', nenhum)).toBe('EP Tráfego');
    expect(etiquetaDeLead('saiu_eletroposto', 'bio', nenhum)).toBe('EP Bio');
    expect(etiquetaDeLead('saiu_eletroposto', 'dm', nenhum)).toBe('EP Organic');
    expect(etiquetaDeLead('saiu_eletroposto', 'ig', nenhum)).toBe('EP Organic');
  });
  it('o espelho do /gerador (etiqueta.js) dá as mesmas etiquetas', () => {
    const js = readFileSync(join(__dirname, '..', '..', '..', 'dashboard', 'public', 'gerador', 'etiqueta.js'), 'utf8');
    const g = new Function(js + '\nreturn { etiquetaDeLead };')() as { etiquetaDeLead: (c: string, s?: string | null) => string };
    for (const s of [null, '', 'fb', 'bio', 'dm', 'ig']) {
      expect(g.etiquetaDeLead('saiu_eletroposto', s)).toBe(etiquetaDeLead('saiu_eletroposto', s, nenhum));
    }
  });
});

describe('observacaoSaiuEletroposto', () => {
  it('abre com a marca, traz nome, cidade, nota e respostas, e não imita as linhas que o trigger do banco lê', () => {
    const o = observacaoSaiuEletroposto(dados());
    expect(o.split('\n')[0]).toBe('LP ELETROPOSTO QUIZ · SAIU SEM MARCAR · COMÉRCIO · LIGAÇÃO');
    expect(o).toContain('Nome: Carlos Pereira');
    expect(o).toContain('Cidade: Uberlândia-MG');
    expect(o).toContain('Nota do quiz: 2');
    expect(o).toContain('Respostas: Perfil: Posto');
    expect(o).not.toMatch(/NOTA [123]\s*·/);
    expect(o).not.toMatch(/^(Ponto|Decisor|Como pretende investir|Rota de passagem):/m);
  });
  it('porta desconhecida vira ELETROPOSTO e sem nota nem respostas as linhas somem', () => {
    const o = observacaoSaiuEletroposto(dados({ porta: 'outro', nota: null, resumo: '' }));
    expect(o.split('\n')[0]).toContain('· ELETROPOSTO ·');
    expect(o).not.toContain('Nota do quiz');
    expect(o).not.toContain('Respostas:');
  });
});

describe('o tick do saiu sem marcar (banco falso)', () => {
  const agora = Date.now();
  const ss = () => h.main.tabela('system_state') as any[];
  const cards = () => h.ger.tabela('agendamentos') as any[];
  const semear = (d: RascunhoEp, minAtras: number) => {
    const em = new Date(agora - minAtras * MIN).toISOString();
    ss().push({ key: chaveDoRascunho(d.telefone), value: { dados: d, em }, updated_at: em });
  };
  const rascunhos = () => ss().filter(l => String(l.key).startsWith(PREFIXO_RASCUNHO));

  beforeEach(() => {
    h.main = new BancoFalso(); h.ger = new BancoFalso();
    Object.assign(h, { bloqueado: false, rodizio: 0 });
    h.envios.length = 0;
    h.vagas = [new Date(agora + 3_600_000).toISOString(), new Date(agora + 5_400_000).toISOString(), new Date(agora + 7_200_000).toISOString()];
    delete process.env.EP_SAIU_OFF;
  });

  it('rascunho de 25 min sem conclusão vira card MUDO do rodízio, com src, UTMs e os carimbos, e ninguém recebe mensagem', async () => {
    semear(dados({ src: 'bio' }), 25);
    const r = await runEletropostoSaiuTick({ agora });
    expect(r).toMatchObject({ criados: 1, descartados: 0, erros: 0 });
    expect(cards()).toHaveLength(1);
    const c = cards()[0];
    expect(c).toMatchObject({
      created_by: 'saiu_eletroposto', status: 'agendado', vendedor_nome: 'Thiago', src: 'bio', cliente_telefone: '5534991112222',
      utm_source: 'fb', utm_content: '120200000000001', quando: h.vagas[0],
    });
    expect(c.observacao.split('\n')[0]).toBe('LP ELETROPOSTO QUIZ · SAIU SEM MARCAR · COMÉRCIO · LIGAÇÃO');
    // A régua não fala: carimbos de confirmação e lembretes já preenchidos, repasse zerado, marca ep_mudo, origem muda por construção.
    for (const k of ['confirmacao_at', 'lembrete_1h_at', 'lembrete_5min_at']) expect(c[k]).toBeTruthy();
    expect(c.repassar_em ?? null).toBeNull();
    expect(ss().some(l => l.key === `ep_mudo:${c.id}`)).toBe(true);
    expect(ss().some(l => l.key === `aviso_antigo:${c.id}`)).toBe(true);
    expect(ehCardSemAvisoAutomatico(c.created_by)).toBe(true);
    expect(etiquetaDeLead(c.created_by, c.src, nenhum)).toBe('EP Bio');
    expect(h.envios).toEqual([]);
    // O rascunho e o claim saem.
    expect(rascunhos()).toHaveLength(0);
    expect(ss().some(l => String(l.key).startsWith(PREFIXO_CLAIM))).toBe(false);
  });

  it('o rodízio é pelo total já criado desta origem: o segundo vai para o Diego', async () => {
    h.rodizio = 1;
    semear(dados(), 25);
    await runEletropostoSaiuTick({ agora });
    expect(cards()[0].vendedor_nome).toBe('Diego');
  });

  it('rascunho de 5 min espera e não cria nada', async () => {
    semear(dados(), 5);
    const r = await runEletropostoSaiuTick({ agora });
    expect(r).toMatchObject({ criados: 0, esperando: 1 });
    expect(cards()).toHaveLength(0);
    expect(rascunhos()).toHaveLength(1);
  });

  it('já tem card de eletroposto (agendado no futuro): só apaga o rascunho', async () => {
    semear(dados(), 25);
    h.ger.tabela('agendamentos').push({ id: 7, cliente_telefone: '5534991112222', status: 'agendado', created_by: 'lp_eletroposto',
      quando: new Date(agora + 86_400_000).toISOString(), vendedor_nome: 'Diego', created_at: new Date(agora - 60 * MIN).toISOString() });
    const r = await runEletropostoSaiuTick({ agora });
    expect(r).toMatchObject({ criados: 0, descartados: 1 });
    expect(cards()).toHaveLength(1);
    expect(rascunhos()).toHaveLength(0);
  });

  it('já tem card de eletroposto dos últimos 30 dias, mesmo cancelado: não ganha outro', async () => {
    semear(dados(), 25);
    h.ger.tabela('agendamentos').push({ id: 8, cliente_telefone: '5534991112222', status: 'cancelado', created_by: 'lp_eletroposto',
      quando: new Date(agora - 86_400_000).toISOString(), vendedor_nome: 'Diego', created_at: new Date(agora - 10 * 86_400_000).toISOString() });
    const r = await runEletropostoSaiuTick({ agora });
    expect(r).toMatchObject({ criados: 0, descartados: 1 });
    expect(cards()).toHaveLength(1);
  });

  it('ficha NOTA 1 e cadastro de parceria recentes descartam; ficha de 40 dias atrás não', async () => {
    semear(dados(), 25);
    h.ger.tabela('eletroposto_nota1').push({ telefone: '5534991112222', created_at: new Date(agora - 2 * 86_400_000).toISOString() });
    expect(await runEletropostoSaiuTick({ agora })).toMatchObject({ criados: 0, descartados: 1 });

    h.ger.tabela('eletroposto_nota1').length = 0;
    semear(dados({ telefone: '5534988887777' }), 25);
    h.ger.tabela('eletroposto_parceria').push({ telefone: '5534988887777', lado: 'capital', cadastrado_em: new Date(agora - 3_600_000).toISOString() });
    expect(await runEletropostoSaiuTick({ agora })).toMatchObject({ criados: 0, descartados: 1 });

    h.ger.tabela('eletroposto_parceria').length = 0;
    semear(dados({ telefone: '5534977776666' }), 25);
    h.ger.tabela('eletroposto_nota1').push({ telefone: '5534977776666', created_at: new Date(agora - 40 * 86_400_000).toISOString() });
    expect(await runEletropostoSaiuTick({ agora })).toMatchObject({ criados: 1 });
  });

  it('telefone bloqueado não vira card', async () => {
    h.bloqueado = true;
    semear(dados(), 25);
    expect(await runEletropostoSaiuTick({ agora })).toMatchObject({ criados: 0, descartados: 1 });
    expect(cards()).toHaveLength(0);
  });

  it('rascunho com mais de 48 h sai de qualquer jeito', async () => {
    semear(dados(), 49 * 60);
    expect(await runEletropostoSaiuTick({ agora })).toMatchObject({ criados: 0, expirados: 1 });
    expect(rascunhos()).toHaveLength(0);
  });

  it(`no máximo ${MAX_CARDS_POR_RODADA} cards por rodada; o resto espera a próxima`, async () => {
    h.vagas = Array.from({ length: 8 }, (_, i) => new Date(agora + (i + 1) * 3_600_000).toISOString());
    for (let i = 0; i < 5; i++) semear(dados({ telefone: `553499111000${i}` }), 25);
    const r = await runEletropostoSaiuTick({ agora });
    expect(r.criados).toBe(MAX_CARDS_POR_RODADA);
    expect(rascunhos()).toHaveLength(2);
  });

  it('rodar duas vezes não duplica (o rascunho saiu e o card agora segura o telefone)', async () => {
    semear(dados(), 25);
    await runEletropostoSaiuTick({ agora });
    await runEletropostoSaiuTick({ agora });
    expect(cards()).toHaveLength(1);
  });

  it('sem vaga na agenda: não cria, solta o claim e deixa o rascunho para a próxima rodada', async () => {
    h.vagas = [];
    semear(dados(), 25);
    const r = await runEletropostoSaiuTick({ agora });
    expect(r).toMatchObject({ criados: 0, erros: 1 });
    expect(rascunhos()).toHaveLength(1);
    expect(ss().some(l => String(l.key).startsWith(PREFIXO_CLAIM))).toBe(false);
  });

  it('EP_SAIU_OFF=1 desliga', async () => {
    process.env.EP_SAIU_OFF = '1';
    semear(dados(), 25);
    expect(await runEletropostoSaiuTick({ agora })).toMatchObject({ motivo: 'desligado', criados: 0 });
    expect(cards()).toHaveLength(0);
    delete process.env.EP_SAIU_OFF;
  });
});

describe('encerrarSaiuEletroposto (a pessoa concluiu por outro caminho)', () => {
  const agora = Date.now();
  beforeEach(() => { h.main = new BancoFalso(); h.ger = new BancoFalso(); h.bloqueado = false; });

  it('apaga o rascunho e cancela o card SAIU agendado dos últimos 48 h; não toca em card de outra origem nem em card já mexido', async () => {
    const tel = '5534991112222';
    h.main.tabela('system_state').push({ key: chaveDoRascunho(tel), value: {}, updated_at: new Date(agora).toISOString() });
    const ag = h.ger.tabela('agendamentos');
    const novo = (id: number, o: Record<string, unknown>) => ag.push({
      id, cliente_telefone: tel, status: 'agendado', created_by: 'saiu_eletroposto', vendedor_nome: 'Thiago',
      quando: new Date(agora + id * 3_600_000).toISOString(), created_at: new Date(agora - 3_600_000).toISOString(), ...o });
    novo(1, {});                                                   // este cancela
    novo(2, { status: 'nao_atendeu' });                            // alguém já mexeu: fica
    novo(3, { created_by: 'lp_eletroposto' });                     // é o card que a pessoa acabou de marcar: fica
    novo(4, { created_at: new Date(agora - 50 * 3_600_000).toISOString() });   // mais velho que 48 h: fica
    novo(5, { cliente_telefone: '5534900000000' });                // outra pessoa: fica
    const ids = await encerrarSaiuEletroposto('5534991112222', agora);
    expect(ids).toEqual([1]);
    expect(ag.map((c: any) => [c.id, c.status])).toEqual([[1, 'cancelado'], [2, 'nao_atendeu'], [3, 'agendado'], [4, 'agendado'], [5, 'agendado']]);
    expect(h.main.tabela('system_state').some((l: any) => String(l.key).startsWith(PREFIXO_RASCUNHO))).toBe(false);
  });

  it('nunca lança: telefone torto e leitura que falha viram lista vazia', async () => {
    await expect(encerrarSaiuEletroposto('abc', agora)).resolves.toEqual([]);
    h.ger = { from: () => { throw new Error('banco fora'); } };
    await expect(encerrarSaiuEletroposto('5534991112222', agora)).resolves.toEqual([]);
  });
});
