import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// Cliente principal falso: rpc() e a leitura paginada do admin (from().select().order().order().range().eq()).
const h = vi.hoisted(() => ({
  rpcChamadas: [] as Array<{ nome: string; args: Record<string, any> }>,
  rpcResposta: { data: { id: 1 }, error: null } as { data: any; error: any },
  rpcLanca: false,
  paginas: [] as any[][],
  listaErro: null as any,
  filtros: [] as Array<[string, any]>,
  froms: [] as string[],
}));

vi.mock('../utils/supabase', () => ({
  supabase: {
    rpc: (nome: string, args: Record<string, any>) => {
      h.rpcChamadas.push({ nome, args });
      if (h.rpcLanca) return Promise.reject(new Error('rede'));
      return Promise.resolve(h.rpcResposta);
    },
    from: (t: string) => {
      h.froms.push(t);
      const q: any = {
        select: () => q,
        order: () => q,
        range: () => q,
        eq: (c: string, v: any) => { h.filtros.push([c, v]); return q; },
        then: (ok: any, ko: any) =>
          Promise.resolve({ data: h.listaErro ? null : (h.paginas.shift() ?? []), error: h.listaErro }).then(ok, ko),
      };
      return q;
    },
  },
}));

const wa = vi.hoisted(() => ({ resultado: null as boolean | null, chamadas: [] as string[], tabelas: [] as string[] }));
vi.mock('../services/nexus/verificaWhatsapp', () => ({
  verificarWhatsapp: async (tel: string, o?: { tabela?: string }) => {
    wa.chamadas.push(tel);
    wa.tabelas.push(o?.tabela ?? '');
    return wa.resultado === false ? { whatsappOk: false, aviso: 'sem_whatsapp' } : { whatsappOk: wa.resultado };
  },
}));

import { cadastrarPedidoProduto, itensDe, listarProdutosAdmin, somarPorProduto } from '../routes/nexusProduto';

const app = express();
app.use(express.json());
app.post('/nexus-produto', cadastrarPedidoProduto);
app.get('/admin', listarProdutosAdmin);

const base = {
  produto: 'mergulho',
  itens: { scooter: 2, compressor: 1, mascara: 0 },
  nome: '  Maria   Souza ',
  telefone: '55 (34) 99999-0001',
  nota: 'Serve em lagoa?',
  origem: 'instagram',
  utm: { source: 'instagram', medium: 'dm', campaign: 'mergulho', lixo: 'x' },
  site: '',
};

beforeEach(() => {
  h.rpcChamadas = []; h.rpcResposta = { data: { id: 1 }, error: null }; h.rpcLanca = false;
  h.paginas = []; h.listaErro = null; h.filtros = []; h.froms = [];
  wa.resultado = null; wa.chamadas = []; wa.tabelas = [];
});

describe('POST /nexus-produto', () => {
  it('grava pela função com itens sem as peças zeradas, unidades somadas e nome limpo', async () => {
    const r = await request(app).post('/nexus-produto').send(base);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    expect(h.rpcChamadas).toHaveLength(1);
    const { nome, args } = h.rpcChamadas[0];
    expect(nome).toBe('nexus_produto_gravar');
    expect(args).toMatchObject({
      p_produto: 'mergulho', p_itens: { scooter: 2, compressor: 1 }, p_unidades: 3, p_nome: 'Maria Souza',
      p_telefone: '5534999990001', p_nota: 'Serve em lagoa?', p_pagamento: null, p_origem: 'instagram',
      p_utm: { source: 'instagram', medium: 'dm', campaign: 'mergulho' }, p_teste: false, p_whatsapp_ok: null,
    });
    expect(wa.tabelas).toEqual(['nexus_produto_interesse']);
  });

  it('devolve o aviso quando o número não tem WhatsApp e grava mesmo assim', async () => {
    wa.resultado = false;
    const r = await request(app).post('/nexus-produto').send(base);
    expect(r.body).toEqual({ ok: true, aviso: 'sem_whatsapp' });
    expect(h.rpcChamadas[0].args.p_whatsapp_ok).toBe(false);
  });

  it('telefone da faixa de teste grava como teste e não consulta o WhatsApp', async () => {
    const r = await request(app).post('/nexus-produto').send({ ...base, telefone: '5534900000012' });
    expect(r.status).toBe(200);
    expect(h.rpcChamadas[0].args.p_teste).toBe(true);
    expect(wa.chamadas).toEqual([]);
  });

  it('honeypot responde ok e não grava nem consulta', async () => {
    const r = await request(app).post('/nexus-produto').send({ ...base, site: 'http://spam' });
    expect(r.body).toEqual({ ok: true });
    expect(h.rpcChamadas).toEqual([]);
    expect(wa.chamadas).toEqual([]);
  });

  it.each([
    [{ produto: 'Mergulho!' }, 'Escolha o produto.'],
    [{ produto: undefined }, 'Escolha o produto.'],
    [{ itens: { scooter: 0, compressor: 0 } }, 'Escolha pelo menos 1 unidade.'],
    [{ itens: { scooter: 1.5 } }, 'Confira as quantidades.'],
    [{ itens: { scooter: 100 } }, 'Confira as quantidades.'],
    [{ itens: { scooter: '2' } }, 'Confira as quantidades.'],
    [{ itens: { 'Peça X': 1 } }, 'Confira as quantidades.'],
    [{ itens: [1, 2] }, 'Confira as quantidades.'],
    [{ itens: {} }, 'Confira as quantidades.'],
    [{ nome: 'A' }, 'Informe seu nome, de 2 a 80 letras.'],
    [{ telefone: '34999990001' }, 'Confira o WhatsApp, com DDD.'],
    [{ telefone: { x: 1 } }, 'Confira o WhatsApp, com DDD.'],
    [{ pagamento: 'boleto' }, 'Escolha a forma de pagamento.'],
  ])('recusa %j com 400', async (troca, frase) => {
    const r = await request(app).post('/nexus-produto').send({ ...base, ...troca });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ ok: false, erro: frase });
    expect(h.rpcChamadas).toEqual([]);
  });

  it('aceita a forma de pagamento prevista (fase 2) e grava', async () => {
    await request(app).post('/nexus-produto').send({ ...base, pagamento: 'pix' });
    expect(h.rpcChamadas[0].args.p_pagamento).toBe('pix');
  });

  it('erro do banco vira 500 com frase curta', async () => {
    h.rpcResposta = { data: null, error: { code: '42883', message: 'function does not exist' } };
    const r = await request(app).post('/nexus-produto').send(base);
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ ok: false, erro: 'Não deu para salvar agora. Tente de novo em instantes.' });
  });
});

describe('itensDe e somarPorProduto', () => {
  it('itensDe tira peça zerada e recusa mais de 12 peças', () => {
    expect(itensDe({ a1: 0, b2: 3 })).toEqual({ b2: 3 });
    const muitas = Object.fromEntries(Array.from({ length: 13 }, (_, i) => ['p' + i, 1]));
    expect(itensDe(muitas)).toBeNull();
  });

  it('soma pedidos e unidades por peça, por produto', () => {
    expect(somarPorProduto([
      { produto: 'mergulho', itens: { scooter: 2, compressor: 1 }, unidades: 3 },
      { produto: 'mergulho', itens: { scooter: 1, mascara: 4 }, unidades: 5 },
      { produto: 'outro', itens: { x1: 1 }, unidades: 1 },
    ])).toEqual({
      mergulho: { pedidos: 2, unidades: 8, pecas: { scooter: 3, compressor: 1, mascara: 4 } },
      outro: { pedidos: 1, unidades: 1, pecas: { x1: 1 } },
    });
  });
});

describe('GET admin', () => {
  it('lista sem os testes por padrão e devolve as somas', async () => {
    h.paginas = [[{ produto: 'mergulho', itens: { scooter: 2 }, unidades: 2 }]];
    const r = await request(app).get('/admin');
    expect(r.status).toBe(200);
    expect(r.body.somas).toEqual({ mergulho: { pedidos: 1, unidades: 2, pecas: { scooter: 2 } } });
    expect(h.froms).toEqual(['nexus_produto_interesse']);
    expect(h.filtros).toEqual([['teste', false]]);
  });

  it('com ?teste=1 não filtra; erro do banco vira 500', async () => {
    await request(app).get('/admin?teste=1');
    expect(h.filtros).toEqual([]);
    h.listaErro = { message: 'x' };
    const r = await request(app).get('/admin');
    expect(r.status).toBe(500);
  });
});
