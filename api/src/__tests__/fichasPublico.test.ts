import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  lerPublicoFichas, limparCachePublico, montarAbertura, rotuloGenero, rotuloIdade, rotuloPosicionamento, rotuloRegiao,
} from '../services/fichas/fichasPublico';

const AGORA = new Date('2026-12-08T18:00:00.000Z'); // 15h em São Paulo
const TOKEN = 'tok-secreto-de-teste-123';

type Linha = Record<string, unknown>;
const acoes = (checkout: number, compra: number) => [
  { action_type: 'initiate_checkout', value: String(checkout) },
  { action_type: 'offsite_conversion.fb_pixel_initiate_checkout', value: String(checkout) },
  { action_type: 'omni_purchase', value: String(compra) },
  { action_type: 'purchase', value: String(compra) },
  { action_type: 'offsite_conversion.fb_pixel_purchase', value: String(compra) },
];
const linha = (campos: Linha, imp: number, cliques: number, checkout = 0, compra = 0, spend = 1): Linha => ({
  ...campos, impressions: String(imp), inline_link_clicks: String(cliques), spend: String(spend), actions: acoes(checkout, compra),
});

/** Respostas por abertura (a URL traz o breakdown). Pode devolver `paging.next` por página. */
interface Chamada { url: string; auth: string | null }
let chamadas: Chamada[] = [];
function fetchFalso(porBreakdown: Record<string, Linha[] | ((url: string) => unknown)>) {
  return vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
    chamadas.push({ url, auth: init?.headers?.Authorization ?? null });
    const b = new URL(url).searchParams.get('breakdowns') ?? '';
    const r = porBreakdown[b];
    const corpo = typeof r === 'function' ? r(url) : { data: r ?? [] };
    return { ok: !(corpo as { error?: unknown }).error, status: (corpo as { error?: unknown }).error ? 400 : 200, json: async () => corpo } as unknown as Response;
  });
}
const padrao = (): Record<string, Linha[]> => ({
  gender: [
    linha({ gender: 'male' }, 100, 2, 1, 0, 4), linha({ gender: 'female' }, 899, 8, 3, 1, 36), linha({ gender: 'unknown' }, 1, 0, 0, 0, 0.5),
  ],
  age: [linha({ age: '35-44' }, 300, 5, 2, 1), linha({ age: '65+' }, 5, 0, 0, 0), linha({ age: '25-34' }, 695, 5, 2, 0)],
  region: [
    linha({ region: 'Lisbon District' }, 500, 4), linha({ region: 'Porto District' }, 300, 3), linha({ region: 'Braganca' }, 199, 1),
    linha({ region: 'Azores' }, 1, 0),
  ],
  'publisher_platform,platform_position': [
    linha({ publisher_platform: 'instagram', platform_position: 'instagram_stories' }, 200, 1),
    linha({ publisher_platform: 'facebook', platform_position: 'feed' }, 700, 7),
    linha({ publisher_platform: 'instagram', platform_position: 'instagram_reels' }, 100, 2),
  ],
});

beforeEach(() => { limparCachePublico(); chamadas = []; vi.stubEnv('META_SYSTEM_USER_TOKEN', TOKEN); vi.stubEnv('META_FICHAS_ACCOUNT_ID', ''); vi.stubEnv('META_GRAPH_URL', ''); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('rótulos em PT-BR', () => {
  it('gênero', () => {
    expect(rotuloGenero('female')).toBe('Mulheres');
    expect(rotuloGenero('male')).toBe('Homens');
    expect(rotuloGenero('unknown')).toBe('Não informado');
  });

  it('idade', () => {
    expect(rotuloIdade('35-44')).toBe('35 a 44 anos');
    expect(rotuloIdade('18-24')).toBe('18 a 24 anos');
    expect(rotuloIdade('65+')).toBe('65 anos ou mais');
    expect(rotuloIdade('Unknown')).toBe('Não informado');
  });

  it('posicionamento: plataforma · posição, sem repetir "Facebook Stories"', () => {
    expect(rotuloPosicionamento('facebook', 'feed')).toBe('Facebook · Feed');
    expect(rotuloPosicionamento('instagram', 'instagram_stories')).toBe('Instagram · Stories');
    expect(rotuloPosicionamento('instagram', 'instagram_reels')).toBe('Instagram · Reels');
    expect(rotuloPosicionamento('facebook', 'facebook_stories')).toBe('Facebook · Stories');
    expect(rotuloPosicionamento('instagram', 'instagram_explore')).toBe('Instagram · Explorar');
    expect(rotuloPosicionamento('audience_network', 'an_classic')).toBe('Audience Network · Rede de audiência');
    expect(rotuloPosicionamento('facebook', 'coisa_nova')).toBe('Facebook · Coisa nova'); // posição que a Meta inventar não quebra
  });

  it('região: os 18 distritos, Açores e Madeira, sem o sufixo em inglês', () => {
    const casos: Record<string, string> = {
      'Aveiro District': 'Aveiro', 'Beja District': 'Beja', 'Braga District': 'Braga', Braganca: 'Bragança', 'Bragança District': 'Bragança',
      'Castelo Branco District': 'Castelo Branco', 'Coimbra District': 'Coimbra', 'Évora District': 'Évora', 'Evora District': 'Évora',
      'Faro District': 'Faro', 'Guarda District': 'Guarda', 'Leiria District': 'Leiria', 'Lisbon District': 'Lisboa', Lisbon: 'Lisboa',
      'Portalegre District': 'Portalegre', 'Porto District': 'Porto', 'Santarém District': 'Santarém', 'Setúbal District': 'Setúbal',
      'Viana do Castelo District': 'Viana do Castelo', 'Vila Real District': 'Vila Real', 'Viseu District': 'Viseu', Azores: 'Açores', Madeira: 'Madeira',
    };
    for (const [cru, esperado] of Object.entries(casos)) expect(rotuloRegiao(cru)).toBe(esperado);
    expect(rotuloRegiao('São Paulo')).toBe('São Paulo'); // fora de Portugal: o nome da Meta
    expect(rotuloRegiao('Unknown')).toBe('Não informado');
  });
});

describe('abertura: porcentagem, corte de 0,1% e pct nula', () => {
  const l = (chave: string, impressoes: number, cliques = 0, compras = 0) => ({ chave, rotulo: chave, impressoes, cliques, checkouts: 0, compras, gasto: 0 });

  it('porcentagem com 1 casa sobre o total da abertura, ordenada por impressões', () => {
    const a = montarAbertura([l('b', 250, 1, 0), l('a', 750, 3, 1)]);
    expect(a.itens.map((i) => i.chave)).toEqual(['a', 'b']);
    expect(a.itens[0]).toMatchObject({ pctImpressoes: 75, pctCliques: 75, pctCompras: 100 });
    expect(a.itens[1]).toMatchObject({ pctImpressoes: 25, pctCliques: 25, pctCompras: 0 });
    expect(montarAbertura([l('a', 1), l('b', 2)]).itens.map((i) => i.pctImpressoes)).toEqual([66.7, 33.3]);
  });

  it('corta quem tem 0,1% ou menos e conta em ocultos (0,1% fica fora, 0,2% fica)', () => {
    const a = montarAbertura([l('grande', 9980), l('fica', 20), l('sai', 10)]); // 10 de 10010: 0,0999 = 0,1%
    expect(a.itens.map((i) => i.chave)).toEqual(['grande', 'fica']);
    expect(a.ocultos).toBe(1);
    expect(montarAbertura([l('x', 1000), l('y', 1)]).ocultos).toBe(1); // 1 de 1001 = 0,0999%
    expect(montarAbertura([l('x', 998), l('y', 2)]).itens).toHaveLength(2); // 0,2%
  });

  it('comprasOcultas e cliquesOcultos somam o que o corte de 0,1% escondeu', () => {
    const a = montarAbertura([l('grande', 9970, 50, 4), l('pequeno1', 6, 2, 1), l('pequeno2', 4, 3, 2), l('fica', 20, 1, 0)]);
    expect(a.itens.map((i) => i.chave)).toEqual(['grande', 'fica']);
    expect(a.ocultos).toBe(2);
    expect(a.comprasOcultas).toBe(3);
    expect(a.cliquesOcultos).toBe(5);
    // nada cortado: somas zero (campos presentes)
    expect(montarAbertura([l('a', 500, 5, 1), l('b', 500, 5, 1)])).toMatchObject({ ocultos: 0, comprasOcultas: 0, cliquesOcultos: 0 });
  });

  it('total de cliques ou de compras 0: pct nula, nunca divisão por zero', () => {
    const a = montarAbertura([l('a', 600), l('b', 400)]);
    expect(a.itens.map((i) => [i.pctCliques, i.pctCompras])).toEqual([[null, null], [null, null]]);
    expect(JSON.stringify(a)).not.toMatch(/NaN|Infinity/);
  });

  it('sem impressões: tudo oculto, sem NaN', () => {
    const a = montarAbertura([l('a', 0), l('b', 0)]);
    expect(a).toEqual({ itens: [], ocultos: 2, comprasOcultas: 0, cliquesOcultos: 0 });
    expect(montarAbertura([])).toEqual({ itens: [], ocultos: 0, comprasOcultas: 0, cliquesOcultos: 0 });
  });
});

describe('GET público: leitura da Meta', () => {
  it('quatro aberturas, total e cortes, com os rótulos em português', async () => {
    vi.stubGlobal('fetch', fetchFalso(padrao()));
    const r = await lerPublicoFichas('7dias', AGORA);
    expect(r).toMatchObject({ periodo: '7dias', desde: '2026-12-07', ate: '2026-12-08', atualizadoEm: AGORA.toISOString() });
    expect(r.total).toEqual({ impressoes: 1000, cliques: 10, checkouts: 4, compras: 1, gasto: 40.5 });
    // gênero: 899 / 100 / 1 de 1000 (o 1 vira 0,1% e sai)
    expect(r.genero.itens.map((i) => [i.rotulo, i.pctImpressoes])).toEqual([['Mulheres', 89.9], ['Homens', 10]]);
    expect(r.genero.ocultos).toBe(1);
    expect(r.genero.itens[0]).toMatchObject({ chave: 'female', cliques: 8, checkouts: 3, compras: 1, pctCliques: 80, pctCompras: 100 });
    // idade: 65+ tem 0,5% e fica
    expect(r.idade.itens.map((i) => i.rotulo)).toEqual(['25 a 34 anos', '35 a 44 anos', '65 anos ou mais']);
    // região: Açores tem 0,1% e sai
    expect(r.regiao.itens.map((i) => i.rotulo)).toEqual(['Lisboa', 'Porto', 'Bragança']);
    expect(r.regiao.ocultos).toBe(1);
    expect(r.regiao).toMatchObject({ comprasOcultas: 0, cliquesOcultos: 0 }); // Açores: 1 impressão, 0 cliques
    expect(r.genero).toMatchObject({ comprasOcultas: 0, cliquesOcultos: 0 });
    expect(r.posicionamento.itens.map((i) => i.rotulo)).toEqual(['Facebook · Feed', 'Instagram · Stories', 'Instagram · Reels']);
    expect(r.posicionamento.itens[0].chave).toBe('facebook|feed');
  });

  it('compra e checkout: vale a ação do pixel, sem somar com as outras iguais', async () => {
    vi.stubGlobal('fetch', fetchFalso({ gender: [linha({ gender: 'female' }, 100, 5, 7, 3)], age: [], region: [], 'publisher_platform,platform_position': [] }));
    const r = await lerPublicoFichas('7dias', AGORA);
    expect(r.total).toMatchObject({ checkouts: 7, compras: 3 });
  });

  it('sem a ação do pixel, cai na ação genérica (purchase, initiate_checkout)', async () => {
    const so = { ...linha({ gender: 'female' }, 100, 5), actions: [{ action_type: 'initiate_checkout', value: '4' }, { action_type: 'purchase', value: '2' }] };
    vi.stubGlobal('fetch', fetchFalso({ gender: [so], age: [], region: [], 'publisher_platform,platform_position': [] }));
    expect((await lerPublicoFichas('7dias', AGORA)).total).toMatchObject({ checkouts: 4, compras: 2 });
  });

  it('chama a conta certa, com o filtro FNM_, a janela do painel e o token só no cabeçalho', async () => {
    vi.stubGlobal('fetch', fetchFalso(padrao()));
    await lerPublicoFichas('hoje', AGORA);
    expect(chamadas).toHaveLength(4);
    expect(chamadas.map((c) => new URL(c.url).searchParams.get('breakdowns')).sort()).toEqual(['age', 'gender', 'publisher_platform,platform_position', 'region']);
    for (const c of chamadas) {
      const u = new URL(c.url);
      expect(u.origin + u.pathname).toBe('https://graph.facebook.com/v23.0/act_661783319418645/insights');
      expect(u.searchParams.get('level')).toBe('account');
      expect(JSON.parse(u.searchParams.get('time_range') ?? '')).toEqual({ since: '2026-12-08', until: '2026-12-08' });
      expect(JSON.parse(u.searchParams.get('filtering') ?? '')).toEqual([{ field: 'campaign.name', operator: 'CONTAIN', value: 'FNM_' }]);
      expect(u.searchParams.get('fields')).toBe('impressions,spend,inline_link_clicks,actions');
      expect(c.auth).toBe(`Bearer ${TOKEN}`);
      expect(c.url).not.toContain(TOKEN);
    }
  });

  it('META_FICHAS_ACCOUNT_ID e META_GRAPH_URL mudam a conta e o servidor', async () => {
    vi.stubEnv('META_FICHAS_ACCOUNT_ID', 'act_111');
    vi.stubEnv('META_GRAPH_URL', 'https://graph.exemplo.test/v99/');
    vi.stubGlobal('fetch', fetchFalso(padrao()));
    await lerPublicoFichas('7dias', AGORA);
    expect(chamadas[0].url.startsWith('https://graph.exemplo.test/v99/act_111/insights?')).toBe(true);
  });

  it('período inteiro antes da largada: vazio e nem chama a Meta', async () => {
    const f = fetchFalso(padrao());
    vi.stubGlobal('fetch', f);
    const r = await lerPublicoFichas('ontem', new Date('2026-12-07T18:00:00.000Z'));
    expect(f).not.toHaveBeenCalled();
    expect(r.genero).toEqual({ itens: [], ocultos: 0, comprasOcultas: 0, cliquesOcultos: 0 });
    expect(r.total.impressoes).toBe(0);
  });

  it('período inválido vira 7dias', async () => {
    vi.stubGlobal('fetch', fetchFalso(padrao()));
    expect((await lerPublicoFichas('xyz', AGORA)).periodo).toBe('7dias');
  });
});

describe('paginação', () => {
  it('segue o paging.next até acabar e soma as páginas', async () => {
    const f = fetchFalso({
      gender: (url) => (url.includes('pagina=2')
        ? { data: [linha({ gender: 'male' }, 400, 4)] }
        : { data: [linha({ gender: 'female' }, 600, 6)], paging: { next: 'https://graph.facebook.com/v23.0/act_661783319418645/insights?breakdowns=gender&pagina=2&after=abc' } }),
      age: [], region: [], 'publisher_platform,platform_position': [],
    });
    vi.stubGlobal('fetch', f);
    const r = await lerPublicoFichas('7dias', AGORA);
    expect(r.total.impressoes).toBe(1000);
    expect(r.genero.itens.map((i) => i.chave)).toEqual(['female', 'male']);
    expect(chamadas.filter((c) => c.url.includes('pagina=2'))).toHaveLength(1);
    expect(chamadas.find((c) => c.url.includes('pagina=2'))?.auth).toBe(`Bearer ${TOKEN}`); // o token vai no cabeçalho também nas páginas seguintes
  });

  it('paging.next de outro servidor é ignorado: o token nunca sai do Graph', async () => {
    const f = fetchFalso({
      gender: () => ({ data: [linha({ gender: 'female' }, 10, 1)], paging: { next: 'https://mal-intencionado.test/roubar?x=1' } }),
      age: [], region: [], 'publisher_platform,platform_position': [],
    });
    vi.stubGlobal('fetch', f);
    await lerPublicoFichas('7dias', AGORA);
    expect(chamadas.some((c) => c.url.includes('mal-intencionado'))).toBe(false);
  });

  it('o mesmo item em duas páginas é somado', async () => {
    const f = fetchFalso({
      gender: (url) => (url.includes('pagina=2')
        ? { data: [linha({ gender: 'female' }, 300, 3)] }
        : { data: [linha({ gender: 'female' }, 700, 7)], paging: { next: 'https://graph.facebook.com/v23.0/x?breakdowns=gender&pagina=2' } }),
      age: [], region: [], 'publisher_platform,platform_position': [],
    });
    vi.stubGlobal('fetch', f);
    const r = await lerPublicoFichas('7dias', AGORA);
    expect(r.genero.itens).toHaveLength(1);
    expect(r.genero.itens[0]).toMatchObject({ impressoes: 1000, cliques: 10, pctImpressoes: 100 });
  });
});

describe('cache de 15 min por período + dia', () => {
  it('a segunda chamada do mesmo período não vai à Meta, e outro período vai', async () => {
    const f = fetchFalso(padrao());
    vi.stubGlobal('fetch', f);
    await Promise.all([lerPublicoFichas('7dias', AGORA), lerPublicoFichas('7dias', AGORA)]);
    await lerPublicoFichas('7dias', AGORA);
    expect(f).toHaveBeenCalledTimes(4);
    await lerPublicoFichas('hoje', AGORA);
    expect(f).toHaveBeenCalledTimes(8);
  });

  it('vence em 15 min', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const f = fetchFalso(padrao());
      vi.stubGlobal('fetch', f);
      vi.setSystemTime(new Date('2026-12-08T18:00:00.000Z'));
      await lerPublicoFichas('7dias', AGORA);
      vi.setSystemTime(new Date('2026-12-08T18:14:00.000Z'));
      await lerPublicoFichas('7dias', AGORA);
      expect(f).toHaveBeenCalledTimes(4);
      vi.setSystemTime(new Date('2026-12-08T18:15:01.000Z'));
      await lerPublicoFichas('7dias', AGORA);
      expect(f).toHaveBeenCalledTimes(8);
    } finally { vi.useRealTimers(); }
  });

  it('erro não fica guardado: a chamada seguinte tenta de novo', async () => {
    vi.stubGlobal('fetch', fetchFalso({ gender: () => ({ error: { message: 'token vencido', code: 190 } }), age: [], region: [], 'publisher_platform,platform_position': [] }));
    await expect(lerPublicoFichas('7dias', AGORA)).rejects.toThrow(/Meta 400 código 190/);
    vi.stubGlobal('fetch', fetchFalso(padrao()));
    expect((await lerPublicoFichas('7dias', AGORA)).total.impressoes).toBe(1000);
  });
});

describe('erros', () => {
  it('Meta devolve erro: rejeita com o detalhe (a rota é que esconde) e sem o token', async () => {
    vi.stubGlobal('fetch', fetchFalso({ gender: () => ({ error: { message: 'Unsupported get request. Object does not exist', code: 100 } }), age: [], region: [], 'publisher_platform,platform_position': [] }));
    const erro = await lerPublicoFichas('7dias', AGORA).catch((e: Error) => e);
    expect((erro as Error).message).toMatch(/Meta 400 código 100/);
    expect((erro as Error).message).not.toContain(TOKEN);
  });

  it('sem token configurado: rejeita sem chamar a Meta', async () => {
    vi.stubEnv('META_SYSTEM_USER_TOKEN', '');
    const f = fetchFalso(padrao());
    vi.stubGlobal('fetch', f);
    await expect(lerPublicoFichas('7dias', AGORA)).rejects.toThrow(/META_SYSTEM_USER_TOKEN/);
    expect(f).not.toHaveBeenCalled();
  });

  it('rede fora: rejeita (a rota devolve 500 genérico)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNRESET'); }));
    await expect(lerPublicoFichas('7dias', AGORA)).rejects.toThrow('ECONNRESET');
  });
});
