import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// A cadência dos cards solares parados nas peças em volta: carimbo da linha, CHEFE, PARAR, regra de mudo, rota e cron.

const suprimidos: any[] = [];
const respostasGravadas: any[] = [];
let carimbosCadencia: Array<{ key: string; value: any }> = [];
let inboundDoWebhook: any[] = [];
vi.mock('../utils/supabase', () => ({
  supabase: {
    from: (tabela: string) => {
      const q: any = {
        _like: '',
        select() { return q; },
        like(_c: string, v: string) { q._like = v; return q; },
        gte() { return q; },
        order() { return q; },
        limit() {
          if (tabela === 'system_state') return Promise.resolve({ data: q._like.startsWith('solar_cadencia_sent:') ? carimbosCadencia : [], error: null });
          if (tabela === 'webhook_debug') return Promise.resolve({ data: inboundDoWebhook, error: null });
          return Promise.resolve({ data: [], error: null });
        },
        then(ok: any, er: any) { return Promise.resolve({ data: [], error: null }).then(ok, er); },   // io_blast_respostas.select().gte() sem limit
        upsert: async (r: any) => { suprimidos.push(r); return { error: null }; },
        insert: async (r: any) => { respostasGravadas.push(r); return { error: null }; },
      };
      return q;
    },
    rpc: vi.fn(async () => ({ data: [{ telefone: '3499001001' }], error: null })),
  },
}));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

const src = (rel: string): string => readFileSync(join(__dirname, '..', rel), 'utf8');
const INSTANCIA = (process.env.ZAPI_INSTANCE_ID_IO || '3F26F6ECE67D72BB7FCA6244BF24326C').trim();

beforeEach(() => { suprimidos.length = 0; respostasGravadas.length = 0; carimbosCadencia = []; inboundDoWebhook = []; });

describe('o carimbo é contado pela linha e pelo CHEFE', () => {
  it('solar_cadencia_sent: está em BOT_SENT_PREFIXES (conta no teto e no espaçamento) e NÃO é agenda', async () => {
    const { prefixosDaLinha, PREFIXOS_AGENDA } = await import('../services/agents/whatsapp/lineThrottle');
    expect(prefixosDaLinha()).toContain('solar_cadencia_sent:');
    expect([...PREFIXOS_AGENDA]).not.toContain('solar_cadencia_sent:');
  });

  it('o robô solar_cadencia é frio_p5, 1 bolha, respeita pausa humana, janela do frio, e carimba solar_cadencia_sent: no balde do frio', async () => {
    const { CLASSE_POR_ROBO } = await import('../services/chefe/classes');
    const r = CLASSE_POR_ROBO.solar_cadencia!;
    expect(r).toBeTruthy();
    expect(r).toMatchObject({ classe: 'frio_p5', maxBolhas: 1, respeitaPausa: true, janela: 'frio', podeTerPrazo: false, linha: 'io', agenda: false });
    expect(r.carimbos).toEqual([{ prefixo: 'solar_cadencia_sent:', contaHoje: 'frio' }]);
    expect(r.arquivos).toEqual(['services/io/solarCadenciaParados.ts']);
  });

  it('o prefixo do código é o mesmo da linha, do CHEFE e do PARAR', async () => {
    const { PREFIXO_CADENCIA } = await import('../services/io/solarCadenciaRegras');
    expect(PREFIXO_CADENCIA).toBe('solar_cadencia_sent:');
    expect(src('services/io/blastRespostas.ts')).toContain(`'${PREFIXO_CADENCIA}%'`);
    expect(src('services/io/solarRespostas.ts')).toContain(`'${PREFIXO_CADENCIA}'`);
  });
});

describe('PARAR com o prefixo novo', () => {
  const resposta = (texto: string, phone = '553499001001') => ({
    created_at: new Date().toISOString(),
    payload: { type: 'ReceivedCallback', instanceId: INSTANCIA, isGroup: false, fromMe: false, phone, text: { message: texto } },
  });
  const toque = (card: number, tk: string) => ({ key: `solar_cadencia_sent:${card}:0`, value: { card, n: 0, tk, em: new Date().toISOString() } });

  it('quem responde PARAR a um toque da cadência entra na supressão (o PARAR é honrado)', async () => {
    carimbosCadencia = [toque(10, '3499001001')];
    inboundDoWebhook = [resposta('PARAR')];
    const { runBlastRespostas } = await import('../services/io/blastRespostas');
    const r = await runBlastRespostas();
    expect(r).toMatchObject({ inbound: 1, suprimidos: 1, paraAtender: 0 });
    expect(suprimidos[0]).toMatchObject({ phone: '5534999001001', origem: 'blast-io' });
    expect(respostasGravadas[0]).toMatchObject({ tel_key: '3499001001', broadcast_id: 'solar-cadencia', classificacao: 'negativa' });
  });

  it('resposta que não é PARAR não suprime (a dona do card é avisada pelo solarRespostas)', async () => {
    carimbosCadencia = [toque(10, '3499001001')];
    inboundDoWebhook = [resposta('pode me ligar amanhã?')];
    const { runBlastRespostas } = await import('../services/io/blastRespostas');
    expect(await runBlastRespostas()).toMatchObject({ suprimidos: 0, paraAtender: 1 });
    expect(suprimidos).toEqual([]);
  });

  it('quem não recebeu toque da cadência não é tocado pela regra (sem carimbo, sem cruzamento)', async () => {
    inboundDoWebhook = [resposta('PARAR')];
    const { runBlastRespostas } = await import('../services/io/blastRespostas');
    expect(await runBlastRespostas()).toMatchObject({ inbound: 0, suprimidos: 0 });
  });
});

describe('a regra de mudo não corta a cadência (e só ela)', () => {
  it('carregarMudos com o prefixo da cadência devolve "ninguém é mudo", sem nem consultar o banco', async () => {
    const { carregarMudos, PREFIXOS_FORA_DA_REGRA_DE_MUDO } = await import('../services/agents/whatsapp/silenciar');
    const { supabase } = await import('../utils/supabase');
    expect(PREFIXOS_FORA_DA_REGRA_DE_MUDO).toEqual(['solar_cadencia_sent:']);
    (supabase as any).rpc.mockClear();
    const mudo = await carregarMudos(3, 60, { estrito: true, prefixo: 'solar_cadencia_sent:' });
    expect(mudo('34999001001')).toBe(false);
    expect((supabase as any).rpc).not.toHaveBeenCalled();
  });

  it('para qualquer outro robô a regra continua valendo: o mesmo contato é mudo', async () => {
    const { carregarMudos } = await import('../services/agents/whatsapp/silenciar');
    expect((await carregarMudos(3, 60))('34999001001')).toBe(true);
    expect((await carregarMudos(3, 60, { prefixo: 'ag5040_retomada:' }))('34999001001')).toBe(true);
    expect((await carregarMudos(3, 60, { prefixo: 'solar_giovanna_sent:' }))('34999001001')).toBe(true);
  });

  it('o robô da cadência nunca consulta a regra de mudo (sem import de carregarMudos nem de wa_mudos)', () => {
    for (const rel of ['services/io/solarCadenciaParados.ts', 'services/io/solarCadenciaRegras.ts']) {
      const codigo = src(rel).split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
      expect(codigo, rel).not.toMatch(/carregarMudos|wa_mudos/);
    }
  });
});

describe('a rota e o cron', () => {
  it('/cron/solar-cadencia existe, protegida pelo segredo, com import dinâmico e ?dry=1', () => {
    const cron = src('routes/cron.ts');
    const i = cron.indexOf("router.get('/solar-cadencia'");
    expect(i).toBeGreaterThan(0);
    const corpo = cron.slice(i, i + 900);
    expect(corpo).toContain('verifyCronSecret(req, res)');
    expect(corpo).toContain("await import('../services/io/solarCadenciaParados')");
    expect(corpo).toContain("req.query.dry === '1'");
  });

  it('o vercel.json agenda a rota de 10 em 10 minutos', () => {
    const v = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vercel.json'), 'utf8')) as { crons: Array<{ path: string; schedule: string }> };
    expect(v.crons.filter(c => c.path === '/cron/solar-cadencia')).toEqual([{ path: '/cron/solar-cadencia', schedule: '*/10 * * * *' }]);
  });
});
