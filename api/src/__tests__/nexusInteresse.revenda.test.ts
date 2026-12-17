import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Alerta urgente de revendedor NEXUS (services/nexus/revendaAviso.ts): texto, destinos, 1 aviso por telefone a cada 24 h,
// teto de 10 por hora, kill-switch e "nunca reenvia". O banco é um system_state em memória; o envio é o sendWhatsApp falso.

const h = vi.hoisted(() => ({
  linhas: new Map<string, { value: any; updated_at: string }>(),
  envios: [] as Array<{ tel: string; texto: string; instancia: string; retries: unknown }>,
  viaIo: false,
  envioErro: false,
  insertErro: null as any,
}));

function filtro(modo: 'update' | 'delete', valores?: any) {
  const conds: Array<(k: string, r: { updated_at: string }) => boolean> = [];
  const q: any = {
    eq: (c: string, v: string) => { conds.push((k, r) => (c === 'key' ? k === v : r.updated_at === v)); return q; },
    like: (_c: string, p: string) => { conds.push((k) => k.startsWith(p.replace(/%$/, ''))); return q; },
    lt: (_c: string, v: string) => { conds.push((_k, r) => r.updated_at < v); return q; },
    select: () => q,
    then: (ok: any, ko: any) => {
      const casadas = [...h.linhas.entries()].filter(([k, r]) => conds.every((f) => f(k, r)));
      for (const [k, r] of casadas) {
        if (modo === 'delete') h.linhas.delete(k);
        else h.linhas.set(k, { value: valores.value ?? r.value, updated_at: valores.updated_at ?? r.updated_at });
      }
      return Promise.resolve({ data: casadas.map(([key]) => ({ key })), error: null }).then(ok, ko);
    },
  };
  return q;
}

vi.mock('../utils/supabase', () => ({
  supabase: {
    from: (t: string) => {
      if (t !== 'system_state') throw new Error(`tabela inesperada ${t}`);
      return {
        insert: (linha: { key: string; value: any; updated_at: string }) => {
          if (h.insertErro) return Promise.resolve({ error: h.insertErro });
          if (h.linhas.has(linha.key)) return Promise.resolve({ error: { code: '23505', message: 'duplicate key' } });
          h.linhas.set(linha.key, { value: linha.value, updated_at: linha.updated_at });
          return Promise.resolve({ error: null });
        },
        select: () => ({
          like: (_c: string, p: string) => {
            const pre = p.replace(/%$/, '');
            const data = [...h.linhas.entries()].filter(([k]) => k.startsWith(pre)).map(([key, r]) => ({ key, updated_at: r.updated_at }));
            return Promise.resolve({ data, error: null });
          },
          eq: (_c: string, chave: string) => ({
            maybeSingle: () => {
              const r = h.linhas.get(chave);
              return Promise.resolve({ data: r ? { updated_at: r.updated_at } : null, error: null });
            },
          }),
        }),
        update: (valores: any) => filtro('update', valores),
        delete: () => filtro('delete'),
      };
    },
  },
}));
vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../services/agents/zapiClient', () => ({
  solardocViaIo: () => h.viaIo,
  sendWhatsApp: vi.fn(async (tel: string, texto: string, instancia: string, retries?: unknown) => {
    h.envios.push({ tel, texto, instancia, retries });
    if (h.envioErro) throw new Error('timeout ambíguo');
  }),
}));
vi.mock('../services/avisoVendaCurto', () => ({ TELEFONE_DO_DONO: '5534991360223', intervaloEntreEnvios: () => 3000 }));

import {
  alertarRevendedor, destinosRevenda, textoAlertaRevenda, limparTexto, ROTULO_FAIXA, FAIXA_UNIDADES_VALIDAS, type AlertaRevenda,
} from '../services/nexus/revendaAviso';

const AGORA = Date.parse('2026-12-16T15:00:00.000Z');
const alerta = (o: Partial<AlertaRevenda> = {}): AlertaRevenda => ({
  nome: 'João Silva', faixa: '30_49', cidade: 'Uberlândia', uf: 'MG', telefone: '5534999990001', ...o,
});

beforeEach(() => {
  h.linhas.clear();
  h.envios.length = 0;
  h.envioErro = false;
  h.viaIo = false;
  h.insertErro = null;
  delete process.env.NEXUS_REVENDA_AVISO_OFF;
  delete process.env.NEXUS_REVENDA_AVISO_PHONES;
});
afterEach(() => {
  delete process.env.NEXUS_REVENDA_AVISO_OFF;
  delete process.env.NEXUS_REVENDA_AVISO_PHONES;
});

describe('texto do alerta', () => {
  it('monta exatamente o texto pedido', () => {
    expect(textoAlertaRevenda(alerta())).toBe([
      '🚨 URGENTE: revendedor NEXUS',
      'João Silva quer revender De 30 a 49 minicarros.',
      'Uberlândia/MG',
      'WhatsApp: wa.me/5534999990001',
      'Cadastro feito agora no link da bio.',
    ].join('\n'));
  });

  it('com local_uso acrescenta a linha "Vai vender para" e teste leva [TESTE] no começo', () => {
    const t = textoAlertaRevenda(alerta({ paraQuem: 'Clube, marina ou hípica, Outro: marina', teste: true }));
    expect(t.startsWith('[TESTE] 🚨 URGENTE: revendedor NEXUS\n')).toBe(true);
    expect(t).toContain('Vai vender para: Clube, marina ou hípica, Outro: marina');
  });

  it('limpa o texto do lead: sem quebra de linha, espaços juntos, nome e cidade em 60', () => {
    const t = textoAlertaRevenda(alerta({
      nome: `  João\r\n\nSilva   ${'x'.repeat(100)}`, cidade: `Uberlândia\n${'y'.repeat(100)}`, paraQuem: 'Clube\r\nOutro:   marina',
    }));
    const linhas = t.split('\n');
    expect(linhas).toHaveLength(6);
    expect(linhas[1].startsWith('João Silva xxx')).toBe(true);
    expect(linhas[1]).toBe(`${('João Silva ' + 'x'.repeat(100)).slice(0, 60)} quer revender De 30 a 49 minicarros.`);
    expect(linhas[2]).toBe(`${('Uberlândia ' + 'y'.repeat(100)).slice(0, 60)}/MG`);
    expect(linhas[4]).toBe('Vai vender para: Clube Outro: marina');
    expect(limparTexto('a\r\nb\t c', 80)).toBe('a b c');
    expect(limparTexto('x'.repeat(200), 80)).toHaveLength(80);
  });

  it('os 6 rótulos de faixa', () => {
    expect(FAIXA_UNIDADES_VALIDAS.map((f) => ROTULO_FAIXA[f])).toEqual([
      'Menos de 10', 'De 10 a 19', 'De 20 a 29', 'De 30 a 49', 'De 50 a 99', '100 ou mais',
    ]);
  });
});

const HORA = 3_600_000;
const tel = (i: number) => `553499999${String(1000 + i)}`;
const telTeste = (i: number) => `55349000001${String(i).padStart(2, '0')}`;

describe('envio', () => {
  it('manda 1 mensagem só para o dono, pela instância solardoc, SEM reenvio (retries = 0)', async () => {
    expect(await alertarRevendedor(alerta(), AGORA)).toBe('enviado');
    expect(h.envios).toHaveLength(1);
    expect(h.envios[0]).toMatchObject({ tel: '5534991360223', instancia: 'solardoc', retries: 0 });
    expect(h.envios[0].texto).toContain('João Silva quer revender De 30 a 49 minicarros.');
  });

  it('NEXUS_REVENDA_AVISO_PHONES substitui os destinos: no máximo 2, com espaçamento entre eles', async () => {
    process.env.NEXUS_REVENDA_AVISO_PHONES = '+55 (34) 98888-0000, 5534977770000, 5534988880000, 5534966660000';
    expect(destinosRevenda()).toEqual(['5534988880000', '5534977770000']);
    const pausas: number[] = [];
    await alertarRevendedor(alerta(), AGORA, async (ms) => { pausas.push(ms); });
    expect(h.envios.map((e) => e.tel)).toEqual(['5534988880000', '5534977770000']);
    expect(h.envios.every((e) => e.instancia === 'solardoc' && e.retries === 0)).toBe(true);
    expect(pausas).toEqual([3000]); // 1 pausa (intervaloEntreEnvios) entre os 2; nenhuma antes do primeiro
  });

  it('um destino só: nenhuma pausa', async () => {
    const pausas: number[] = [];
    await alertarRevendedor(alerta(), AGORA, async (ms) => { pausas.push(ms); });
    expect(pausas).toEqual([]);
  });

  it('NEXUS_REVENDA_AVISO_OFF=1 desliga e não gasta claim', async () => {
    process.env.NEXUS_REVENDA_AVISO_OFF = '1';
    expect(await alertarRevendedor(alerta(), AGORA)).toBe('desligado');
    expect(h.envios).toHaveLength(0);
    expect(h.linhas.size).toBe(0);
  });

  it('ZAPI_SOLARDOC_VIA_IO=1 (solardoc sairia pela linha IO): desligado, sem claim e sem envio', async () => {
    h.viaIo = true;
    expect(await alertarRevendedor(alerta(), AGORA)).toBe('desligado');
    expect(h.envios).toHaveLength(0);
    expect(h.linhas.size).toBe(0);
    h.viaIo = false;
    expect(await alertarRevendedor(alerta(), AGORA)).toBe('enviado');
  });

  it('erro no envio só registra: sem reenvio, e a claim fica tomada', async () => {
    h.envioErro = true;
    expect(await alertarRevendedor(alerta(), AGORA)).toBe('erro_envio');
    expect(h.envios).toHaveLength(1);
    h.envioErro = false;
    expect(await alertarRevendedor(alerta(), AGORA + 60_000)).toBe('duplicado');
    expect(h.envios).toHaveLength(1);
  });

  it('erro de banco na claim: não envia', async () => {
    h.insertErro = { code: 'XX000', message: 'banco fora' };
    expect(await alertarRevendedor(alerta(), AGORA)).toBe('duplicado');
    expect(h.envios).toHaveLength(0);
  });
});

describe('trava de 24 h por telefone', () => {
  it('o mesmo telefone não avisa de novo dentro de 24 h, e outro telefone avisa', async () => {
    expect(await alertarRevendedor(alerta(), AGORA)).toBe('enviado');
    expect(await alertarRevendedor(alerta(), AGORA + 23 * HORA)).toBe('duplicado');
    expect(await alertarRevendedor(alerta({ telefone: '5534999990002' }), AGORA + 23 * HORA)).toBe('enviado');
    expect(h.envios).toHaveLength(2);
  });

  it('passadas 24 h, o mesmo telefone volta a avisar', async () => {
    await alertarRevendedor(alerta(), AGORA);
    expect(await alertarRevendedor(alerta(), AGORA + 24 * HORA + 1000)).toBe('enviado');
    expect(h.envios).toHaveLength(2);
  });

  it('duas chamadas ao mesmo tempo: só uma envia', async () => {
    const r = await Promise.all([alertarRevendedor(alerta(), AGORA), alertarRevendedor(alerta(), AGORA)]);
    expect(r.sort()).toEqual(['duplicado', 'enviado']);
    expect(h.envios).toHaveLength(1);
  });
});

describe('teto global em janela deslizante de 60 min (no máximo 10 reais)', () => {
  it('o 11º alerta dentro de 60 min não sai, devolve a claim do telefone e registra warn', async () => {
    for (let i = 0; i < 10; i++) expect(await alertarRevendedor(alerta({ telefone: tel(i) }), AGORA + i * 1000)).toBe('enviado');
    expect(await alertarRevendedor(alerta({ telefone: '5534999991999' }), AGORA + 20_000)).toBe('teto');
    expect(h.envios).toHaveLength(10);
    expect(h.linhas.has('nexus_revenda_aviso:tel:5534999991999')).toBe(false);
    const { logger } = await import('../utils/logger');
    expect(logger.warn).toHaveBeenCalledWith('nexus-revenda-aviso', expect.stringContaining('teto de 10'));
  });

  it('sem estouro na virada da hora: 10 no fim de uma hora cheia bloqueiam os do começo da seguinte', async () => {
    const fim = Date.parse('2026-12-16T15:59:00.000Z'); // 1 min antes da virada
    for (let i = 0; i < 10; i++) await alertarRevendedor(alerta({ telefone: tel(i) }), fim);
    const virada = Date.parse('2026-12-16T16:00:30.000Z'); // hora nova, só 90 s depois
    for (let i = 10; i < 20; i++) expect(await alertarRevendedor(alerta({ telefone: tel(i) }), virada)).toBe('teto');
    expect(h.envios).toHaveLength(10);
  });

  it('as vagas voltam conforme saem da janela de 60 min (uma a uma)', async () => {
    for (let i = 0; i < 10; i++) await alertarRevendedor(alerta({ telefone: tel(i) }), AGORA + i * 60_000); // 1 por minuto
    // 60 min + 30 s depois do primeiro: só a vaga do 1º saiu da janela
    const t1 = AGORA + HORA + 30_000;
    expect(await alertarRevendedor(alerta({ telefone: tel(20) }), t1)).toBe('enviado');
    expect(await alertarRevendedor(alerta({ telefone: tel(21) }), t1)).toBe('teto');
    expect(h.envios).toHaveLength(11);
  });

  it('duas chamadas ao mesmo tempo na última vaga: só uma passa', async () => {
    for (let i = 0; i < 9; i++) await alertarRevendedor(alerta({ telefone: tel(i) }), AGORA);
    const r = await Promise.all([
      alertarRevendedor(alerta({ telefone: tel(30) }), AGORA + 1000),
      alertarRevendedor(alerta({ telefone: tel(31) }), AGORA + 1000),
    ]);
    expect(r.sort()).toEqual(['enviado', 'teto']);
    expect(h.envios).toHaveLength(10);
  });
});

describe('telefone de teste: teto próprio de 3 por hora', () => {
  it('testes esgotam só o teto de teste e não tiram vaga dos reais', async () => {
    for (let i = 0; i < 3; i++) expect(await alertarRevendedor(alerta({ telefone: telTeste(i), teste: true }), AGORA)).toBe('enviado');
    expect(await alertarRevendedor(alerta({ telefone: telTeste(9), teste: true }), AGORA)).toBe('teto');
    expect(h.envios.every((e) => e.texto.startsWith('[TESTE] '))).toBe(true);
    for (let i = 0; i < 10; i++) expect(await alertarRevendedor(alerta({ telefone: tel(i) }), AGORA)).toBe('enviado');
    expect(await alertarRevendedor(alerta({ telefone: tel(11) }), AGORA)).toBe('teto');
    expect(h.envios).toHaveLength(13);
  });

  it('o teto real cheio não bloqueia o teste (e o teste volta depois de 60 min)', async () => {
    for (let i = 0; i < 10; i++) await alertarRevendedor(alerta({ telefone: tel(i) }), AGORA);
    expect(await alertarRevendedor(alerta({ telefone: telTeste(1), teste: true }), AGORA)).toBe('enviado');
    for (let i = 2; i < 4; i++) await alertarRevendedor(alerta({ telefone: telTeste(i), teste: true }), AGORA);
    expect(await alertarRevendedor(alerta({ telefone: telTeste(5), teste: true }), AGORA + 1000)).toBe('teto');
    expect(await alertarRevendedor(alerta({ telefone: telTeste(6), teste: true }), AGORA + HORA + 1000)).toBe('enviado');
  });
});
