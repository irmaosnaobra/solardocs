import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// Cliente principal falso: rpc() e from().select().eq() (contagem do honeypot)
// e from().select().order().order().range().eq() (leitura paginada do admin).
const h = vi.hoisted(() => ({
  rpcChamadas: [] as Array<{ nome: string; args: Record<string, any> }>,
  rpcResposta: { data: { posicao: 7, novo: true }, error: null } as { data: any; error: any },
  rpcLanca: false,
  contagem: { count: 41, error: null } as { count: number | null; error: any },
  paginas: [] as any[][], // cada await da lista do admin tira uma página daqui (fila vazia = página vazia)
  listaErro: null as any,
  filtros: [] as Array<[string, any]>,
  ordens: [] as Array<[string, any]>,
  ranges: [] as Array<[number, number]>,
  froms: [] as string[],
  updates: [] as Array<{ valores: Record<string, any>; col: string; val: any }>,
  updateErro: null as any,
  updateLanca: false,
}));

function consulta(tipo: 'contagem' | 'lista') {
  const q: any = {
    select: () => q,
    order: (c: string, o: any) => { h.ordens.push([c, o]); return q; },
    range: (a: number, b: number) => { h.ranges.push([a, b]); return q; },
    eq: (c: string, v: any) => { h.filtros.push([c, v]); return q; },
    then: (ok: any, ko: any) =>
      Promise.resolve(
        tipo === 'contagem'
          ? h.contagem
          : { data: h.listaErro ? null : (h.paginas.shift() ?? []), error: h.listaErro },
      ).then(ok, ko),
  };
  return q;
}

vi.mock('../utils/supabase', () => ({
  supabase: {
    rpc: (nome: string, args: Record<string, any>) => {
      h.rpcChamadas.push({ nome, args });
      if (h.rpcLanca) return Promise.reject(new Error('rede'));
      return Promise.resolve(h.rpcResposta);
    },
    from: (t: string) => {
      h.froms.push(t);
      // O select de contagem do honeypot passa head:true; a lista do admin não.
      return {
        update: (valores: Record<string, any>) => ({
          eq: (col: string, val: any) => {
            h.updates.push({ valores, col, val });
            if (h.updateLanca) return Promise.reject(new Error('rede'));
            return Promise.resolve({ error: h.updateErro });
          },
        }),
        select: (_c: string, o?: { head?: boolean }) => consulta(o?.head ? 'contagem' : 'lista').select(),
      };
    },
  },
}));

// A verificação do WhatsApp tem teste próprio (nexusInteresse.whatsapp.test.ts): aqui só o encaixe no handler.
const wa = vi.hoisted(() => ({ resultado: null as boolean | null, chamadas: [] as string[], tabelas: [] as string[] }));
vi.mock('../services/nexus/verificaWhatsapp', () => ({
  verificarWhatsapp: async (tel: string, o?: { tabela?: string }) => {
    wa.chamadas.push(tel);
    wa.tabelas.push(o?.tabela ?? '');
    return wa.resultado === false ? { whatsappOk: false, aviso: 'sem_whatsapp' } : { whatsappOk: wa.resultado };
  },
}));

// O alerta do revendedor tem teste próprio (nexusInteresse.revenda.test.ts): aqui só o encaixe no handler.
const al = vi.hoisted(() => ({ chamadas: [] as Array<Record<string, any>> }));
vi.mock('../services/nexus/revendaAviso', () => ({
  FAIXA_UNIDADES_VALIDAS: ['menos_10', '10_19', '20_29', '30_49', '50_99', '100_mais'],
  outroLimpo: (v: unknown) => String(v ?? ''),
  alertarRevendedor: (a: Record<string, any>) => { al.chamadas.push(a); return Promise.resolve('enviado'); },
}));

import { cadastrarInteresse } from '../routes/nexusInteresse';

const app = express();
app.use(express.json());
app.post('/nexus-interesse', cadastrarInteresse);

const base = {
  porta: 'mobilidade',
  mobilidade: ['moto'],
  objetivo: 'proprio',
  investimento: '50_100',
  recurso: 'os_dois',
  nome: 'Maria Souza',
  telefone: '55 (34) 99999-0001',
  email: 'Maria@Exemplo.com',
  cidade: 'Uberlândia',
  uf: 'mg',
  local_uso: ['area_rural'],
  termo_ciencia: true,
  termo_versao: '2026-12-16', // a página nova sempre manda; sem ela o corpo seria o de uma página antiga em cache
};
const post = (b: object) => request(app).post('/nexus-interesse').send(b);
const { investimento: _i, objetivo: _o, recurso: _r, mobilidade: _m, porta: _p, ...contato } = base;
// Porta eletroposto, caminho cotista, tudo respondido.
const ELE = { ...contato, porta: 'eletroposto', caminho: 'cotista', respostas: { local: 'meu', capital: '100', recurso: 'proprio' } };


beforeEach(() => {
  h.rpcChamadas.length = 0;
  h.rpcResposta = { data: { posicao: 7, novo: true }, error: null };
  h.rpcLanca = false;
  h.contagem = { count: 41, error: null };
  h.paginas.length = 0;
  h.listaErro = null;
  h.filtros.length = 0;
  h.ordens.length = 0;
  h.ranges.length = 0;
  h.froms.length = 0;
  h.updates.length = 0;
  al.chamadas.length = 0;
  h.updateErro = null;
  h.updateLanca = false;
  wa.resultado = null;
  wa.chamadas.length = 0;
  wa.tabelas.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

async function recusa(corpo: object) {
  const r = await post(corpo);
  expect(r.status).toBe(400);
  expect(r.body.ok).toBe(false);
  expect(r.body.erro).toMatch(/^[A-ZÁÉÍÓÚÂÊÔ]/);
  expect(r.body.erro).not.toMatch(/—|–/);
  expect(h.rpcChamadas).toHaveLength(0);
  return r;
}

describe('POST /nexus-interesse: validação', () => {
  it('base válida grava e devolve posição', async () => {
    const r = await post(base);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, posicao: 7, novo: true });
  });

  it('nada marcado e sem outro é 400 com a frase certa', async () => {
    const r = await recusa({ ...base, mobilidade: [] });
    expect(r.body.erro).toBe('Marque pelo menos uma opção ou escreva o que procura.');
    await recusa({ ...base, mobilidade: ['nave'], outro: '   ' });
  });

  it('só o campo outro preenchido basta', async () => {
    const r = await post({ ...base, mobilidade: [], outro: ' ônibus elétrico ' });
    expect(r.status).toBe(200);
    expect(h.rpcChamadas[0].args.p_outro).toBe('ônibus elétrico');
  });

  it('objetivo, investimento e recurso inválidos ou ausentes são 400', async () => {
    await recusa({ ...base, objetivo: 'lazer' });
    await recusa({ ...base, objetivo: undefined });
    await recusa({ ...base, investimento: '1000_mais' });
    // Faixas antigas saíram da lista.
    await recusa({ ...base, investimento: 'ate_10' });
    await recusa({ ...base, investimento: '10_50' });
    // Sem faixa só vale no uso próprio (bloco 'faixa por objetivo' abaixo).
    await recusa({ ...base, objetivo: 'frota', investimento: undefined });
    await recusa({ ...base, recurso: 'cripto' });
    await recusa({ ...base, recurso: undefined });
  });

  it('aceita todos os valores válidos dos enums', async () => {
    for (const objetivo of ['proprio', 'frota', 'revenda', 'investir']) {
      expect((await post({ ...base, objetivo })).status).toBe(200);
    }
    for (const investimento of ['50_100', '100_250', '250_500', '500_mais', 'naosei']) {
      expect((await post({ ...base, investimento })).status).toBe(200);
    }
    for (const recurso of ['proprio', 'financiamento', 'os_dois', 'naosei']) {
      expect((await post({ ...base, recurso })).status).toBe(200);
    }
  });

  // Ordem do dono (02/12/2026): uso próprio sem faixa; frota e revenda com faixas próprias; as antigas
  // seguem aceitas para a página antiga em cache.
  it('faixa por objetivo: proprio sem investimento grava null', async () => {
    for (const investimento of [undefined, '', '   ']) {
      h.rpcChamadas.length = 0;
      const r = await post({ ...base, objetivo: 'proprio', investimento });
      expect(r.status).toBe(200);
      expect(h.rpcChamadas[0].args).toMatchObject({ p_objetivo: 'proprio', p_investimento: null });
    }
    h.rpcChamadas.length = 0;
    const r = await post({ ...base, objetivo: 'proprio', investimento: '200_400' });
    expect(r.status).toBe(200);
    expect(h.rpcChamadas[0].args.p_investimento).toBe('200_400');
  });

  it('faixa por objetivo: frota e revenda aceitam as faixas novas e gravam o slug', async () => {
    const casos: Array<[string, string]> = [
      ['frota', '100_200'], ['frota', '200_400'], ['frota', '400_mais'], ['frota', 'naosei'],
      ['revenda', '500_1000'], ['revenda', '1000_2000'], ['revenda', '2000_mais'], ['revenda', 'naosei'],
    ];
    for (const [objetivo, investimento] of casos) {
      h.rpcChamadas.length = 0;
      const r = await post({ ...base, objetivo, investimento });
      expect(r.status).toBe(200);
      expect(h.rpcChamadas[0].args).toMatchObject({ p_objetivo: objetivo, p_investimento: investimento });
    }
  });

  it('faixa por objetivo: frota, revenda e investir sem investimento são 400', async () => {
    for (const objetivo of ['frota', 'revenda', 'investir']) {
      const r = await recusa({ ...base, objetivo, investimento: undefined });
      expect(r.body.erro).toBe('Escolha a faixa de investimento.');
      await recusa({ ...base, objetivo, investimento: '' });
    }
  });

  it('faixa por objetivo: slug fora da lista ou de outro objetivo é 400', async () => {
    await recusa({ ...base, objetivo: 'frota', investimento: '3000_mais' });
    await recusa({ ...base, objetivo: 'frota', investimento: '500_1000' });
    await recusa({ ...base, objetivo: 'frota', investimento: '2000_mais' });
    await recusa({ ...base, objetivo: 'revenda', investimento: '3000_mais' });
    await recusa({ ...base, objetivo: 'revenda', investimento: '400_mais' });
    await recusa({ ...base, objetivo: 'revenda', investimento: '100_200' });
    await recusa({ ...base, objetivo: 'investir', investimento: '100_200' });
    await recusa({ ...base, objetivo: 'proprio', investimento: '3000_mais' });
    await recusa({ ...base, objetivo: 'frota', investimento: 'ate_10' });
  });

  it('faixa por objetivo: payload antigo (faixas antigas) segue passando em todo objetivo', async () => {
    for (const objetivo of ['proprio', 'frota', 'revenda', 'investir']) {
      for (const investimento of ['50_100', '100_250', '250_500', '500_mais', 'naosei']) {
        h.rpcChamadas.length = 0;
        const r = await post({ ...base, objetivo, investimento });
        expect(r.status).toBe(200);
        expect(h.rpcChamadas[0].args.p_investimento).toBe(investimento);
      }
    }
  });

  it('nome curto ou longo é 400', async () => {
    await recusa({ ...base, nome: 'A' });
    await recusa({ ...base, nome: 'x'.repeat(81) });
  });

  it('telefone ruim é 400', async () => {
    await recusa({ ...base, telefone: '34999990001' });
    await recusa({ ...base, telefone: '123' });
  });

  it('e-mail ausente, sem domínio ou longo demais é 400', async () => {
    await recusa({ ...base, email: undefined });
    await recusa({ ...base, email: 'maria@exemplo' });
    await recusa({ ...base, email: 'maria exemplo@x.com' });
    await recusa({ ...base, email: `${'a'.repeat(120)}@x.com` });
  });

  it('cidade ausente é 400', async () => {
    await recusa({ ...base, cidade: undefined });
    await recusa({ ...base, cidade: '   ' });
  });

  it('uf ausente ou inexistente é 400', async () => {
    await recusa({ ...base, uf: undefined });
    await recusa({ ...base, uf: 'XX' });
    await recusa({ ...base, uf: 'MGG' });
  });

  it('cep com tamanho errado é 400, vazio passa', async () => {
    await recusa({ ...base, cep: '38400' });
    expect((await post({ ...base, cep: '' })).status).toBe(200);
    expect((await post({ ...base, cep: '38400-000' })).status).toBe(200);
    expect(h.rpcChamadas[1].args.p_cep).toBe('38400000');
  });

  it('tipo errado em qualquer campo é 400 e nunca 500', async () => {
    await recusa({ ...base, nome: { a: 1 } });
    await recusa({ ...base, telefone: 5534999990001 });
    await recusa({ ...base, email: ['a@b.com'] });
    await recusa({ ...base, cidade: 123 });
    await recusa({ ...base, uf: ['MG'] });
    await recusa({ ...base, objetivo: ['proprio'] });
    await recusa({ ...base, investimento: 10 });
    await recusa({ ...base, recurso: { x: 1 } });
    await recusa({ ...base, mobilidade: 'moto' });
    await recusa({ ...base, mobilidade: [[], true, null, 5], outro: { a: 1 } });
    await recusa({ ...base, porta: ['mobilidade'], caminho: 'cotista', respostas: 'x' });
    await recusa({ ...base, porta: 'eletroposto', caminho: ['cotista'] });
    await recusa({ ...ELE, respostas: 'local' });
    await recusa({ ...ELE, respostas: { ...ELE.respostas, local: ['meu'] } });
  });

  it('corpo vazio é 400', async () => {
    const r = await request(app).post('/nexus-interesse').send({});
    expect(r.status).toBe(400);
  });
});

describe('POST /nexus-interesse: termo de ciência e local de uso', () => {
  it('sem termo_ciencia === true é 400', async () => {
    for (const termo_ciencia of [undefined, false, 'true', 1, null]) {
      const r = await recusa({ ...base, termo_ciencia });
      expect(r.body.erro).toBe('Confirme que você leu e está ciente do termo.');
    }
  });

  it('local_uso ausente, vazio, não array ou com slug inválido é 400', async () => {
    for (const local_uso of [undefined, [], 'area_rural', ['quintal'], ['area_rural', 'rua'], [5], { a: 1 }]) {
      const r = await recusa({ ...base, local_uso });
      expect(r.body.erro).toBe('Escolha onde pretende usar o minicarro.');
    }
  });

  it('outro sem texto (ou só espaços, ou acima de 80) é 400', async () => {
    for (const local_uso_outro of [undefined, '', '   ', 'x'.repeat(81), { a: 1 }]) {
      const r = await recusa({ ...base, local_uso: ['outro'], local_uso_outro });
      expect(r.body.erro).toBe('Conte em até 80 letras onde vai usar.');
    }
  });

  it('caso válido grava e faz o UPDATE depois da rpc, pelo telefone normalizado', async () => {
    const r = await post({
      ...base, local_uso: ['condominio', 'outro', 'condominio'], local_uso_outro: '  sítio da família ',
      termo_ciencia_em: '2000-01-01T00:00:00Z', // o cliente não decide a hora
    });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, posicao: 7, novo: true });
    expect(h.rpcChamadas).toHaveLength(1);
    expect(h.updates).toHaveLength(1);
    const u = h.updates[0];
    expect([u.col, u.val]).toEqual(['telefone', '5534999990001']);
    expect(u.valores).toMatchObject({
      local_uso: ['condominio', 'outro'], local_uso_outro: 'sítio da família', termo_versao: '2026-12-16',
    });
    expect(Date.now() - new Date(u.valores.termo_ciencia_em).getTime()).toBeLessThan(5000);
  });

  it('local_uso_outro é ignorado sem "outro" e a versão enviada vale', async () => {
    const r = await post({ ...base, local_uso: ['industria', 'logistica'], local_uso_outro: 'lixo', termo_versao: ' v2 ' });
    expect(r.status).toBe(200);
    expect(h.updates[0].valores).toMatchObject({ local_uso: ['industria', 'logistica'], local_uso_outro: null, termo_versao: 'v2' });
    h.rpcChamadas.length = 0;
    await recusa({ ...base, termo_versao: 'x'.repeat(21) });
  });

  it('as 14 opções válidas passam e as 3 que saíram dão 400', async () => {
    const todas = ['condominio', 'hotelaria', 'parque', 'comercio', 'eventos', 'clube', 'area_rural',
      'industria', 'logistica', 'aeroporto', 'saude', 'educacao', 'religioso', 'outro'];
    for (const velho of ['area_lazer', 'fabrica', 'ronda_empresa']) await recusa({ ...base, local_uso: [velho] });
    expect((await post({ ...base, local_uso: todas, local_uso_outro: 'pista' })).status).toBe(200);
  });

  it('UPDATE com erro ou exceção: loga sem telefone e devolve sucesso', async () => {
    h.updateErro = { code: 'XX009', message: 'coluna não existe' };
    const r = await post(base);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, posicao: 7, novo: true });
    expect(console.error).toHaveBeenCalledWith('[nexus-interesse] termo', 'XX009', 'coluna não existe');
    h.updateErro = null;
    h.updateLanca = true;
    expect((await post(base)).status).toBe(200);
    expect(JSON.stringify((console.error as any).mock.calls)).not.toMatch(/5534|maria@/i);
  });

  it('rpc falhou: não faz UPDATE', async () => {
    h.rpcResposta = { data: null, error: { code: 'XX001', message: 'boom' } };
    expect((await post(base)).status).toBe(500);
    expect(h.updates).toHaveLength(0);
  });
});

describe('POST /nexus-interesse: opção área fechada (modalidade)', () => {
  const { porta: _p1, mobilidade: _m1, investimento: _i1, recurso: _r1, ...semPorta } = base;
  const AF = { ...semPorta, modalidade: 'area_fechada', local_uso: ['clube'] }; // como a página manda: sem recurso, sem investimento
  const USAR = { ...AF, objetivo: 'proprio', quantidade: 3, mobilidade: ['carro_compacto', 'nave'], outro: ' Modelos: Beetle, EV5 | recado ' };
  const REVENDER = { ...AF, local_uso: undefined, objetivo: 'revenda', faixa_unidades: '20_29' };

  it('USAR válido grava objetivo proprio e quantidade, sem alerta', async () => {
    const r = await post(USAR);
    expect(r.status).toBe(200);
    expect(h.rpcChamadas[0].args).toMatchObject({
      p_objetivo: 'proprio', p_investimento: null, p_recurso: null, p_eletroposto: [], p_mobilidade: ['carro_compacto'],
      p_outro: 'Modelos: Beetle, EV5 | recado',
    });
    expect(h.updates[0].valores).toMatchObject({
      modalidade: 'area_fechada', quantidade: 3, faixa_unidades: null, local_uso: ['clube'],
    });
    expect(al.chamadas).toHaveLength(0);
    expect((await post({ ...USAR, quantidade: '9999' })).status).toBe(200);
  });

  it('USAR sem quantidade, zero, negativa, decimal, acima de 9999 ou texto é 400', async () => {
    for (const quantidade of [undefined, 0, -1, 1.5, 10000, 'dez', '', null, [3]]) await recusa({ ...USAR, quantidade });
  });

  it('USAR sem local_uso ou com local inválido é 400', async () => {
    await recusa({ ...USAR, local_uso: undefined });
    await recusa({ ...USAR, local_uso: [] });
    await recusa({ ...USAR, local_uso: ['quintal'] });
  });

  it('sem termo é 400 também na área fechada', async () => {
    await recusa({ ...USAR, termo_ciencia: false });
    await recusa({ ...REVENDER, termo_ciencia: undefined });
  });

  it('REVENDER sem faixa ou com faixa inválida é 400', async () => {
    for (const faixa_unidades of [undefined, '', '5', 'menos_5', '100', 20, ['10_19']]) await recusa({ ...REVENDER, faixa_unidades });
  });

  it('REVENDER válido (local_uso opcional) grava, responde e dispara o alerta com os dados certos', async () => {
    for (const faixa_unidades of ['menos_10', '10_19', '20_29', '30_49', '50_99', '100_mais']) {
      al.chamadas.length = 0;
      expect((await post({ ...REVENDER, faixa_unidades })).status).toBe(200);
      expect(al.chamadas[0]).toMatchObject({ faixa: faixa_unidades });
    }
    h.updates.length = 0;
    al.chamadas.length = 0;
    const r = await post({ ...REVENDER, local_uso: ['clube', 'outro'], local_uso_outro: 'marina própria', quantidade: 50, recurso: 'cripto', investimento: 'x' });
    expect(r.status).toBe(200);
    expect(h.rpcChamadas[h.rpcChamadas.length - 1].args).toMatchObject({ p_objetivo: 'revenda', p_recurso: null, p_investimento: null });
    expect(h.updates[0].valores).toMatchObject({ modalidade: 'area_fechada', quantidade: null, faixa_unidades: '20_29' });
    expect(al.chamadas).toEqual([{
      nome: 'Maria Souza', faixa: '20_29', cidade: 'Uberlândia', uf: 'MG', telefone: '5534999990001', teste: false,
      paraQuem: 'Clube, marina ou hípica, Outro: marina própria',
    }]);
  });

  it('REVENDER com local_uso inválido é 400; sem local_uso passa e o alerta não leva a linha', async () => {
    await recusa({ ...REVENDER, local_uso: ['quintal'] });
    await recusa({ ...REVENDER, local_uso: ['outro'] });
    expect((await post(REVENDER)).status).toBe(200);
    expect(al.chamadas[0].paraQuem).toBe('');
  });

  it('telefone de teste manda o alerta marcado como teste', async () => {
    await post({ ...REVENDER, telefone: '5534900000012' });
    expect(al.chamadas[0]).toMatchObject({ teste: true });
  });

  it('modalidade desconhecida é 400 e o cadastro sem modalidade segue o fluxo antigo', async () => {
    await recusa({ ...base, modalidade: 'rua' });
    expect((await post(base)).status).toBe(200);
    // Fluxo antigo: o UPDATE leva só termo e local; não apaga modalidade, quantidade, faixa_unidades nem objetivo de antes.
    const v = h.updates[0].valores;
    expect(v).toMatchObject({ local_uso: ['area_rural'], termo_versao: '2026-12-16' });
    for (const k of ['modalidade', 'quantidade', 'faixa_unidades', 'objetivo']) expect(v).not.toHaveProperty(k);
    expect(al.chamadas).toHaveLength(0);
  });

  it('recadastro como área fechada revenda: o UPDATE leva objetivo revenda (a função mantém o antigo)', async () => {
    // A linha já existia com objetivo 'proprio'; a função faz coalesce(t.objetivo, excluded.objetivo) e o deixa como está.
    const r = await post({ ...REVENDER, objetivo: 'revenda' });
    expect(r.status).toBe(200);
    expect(h.updates[0].valores).toMatchObject({ objetivo: 'revenda', modalidade: 'area_fechada', quantidade: null, faixa_unidades: '20_29' });
    h.updates.length = 0;
    await post(USAR);
    expect(h.updates[0].valores).toMatchObject({ objetivo: 'proprio', modalidade: 'area_fechada', quantidade: 3, faixa_unidades: null });
  });

  it('rpc falhou: não alerta', async () => {
    h.rpcResposta = { data: null, error: { code: 'XX001', message: 'boom' } };
    expect((await post(REVENDER)).status).toBe(500);
    expect(al.chamadas).toHaveLength(0);
  });
});

describe('POST /nexus-interesse: página antiga em cache (sem termo) até 19/12/2026', () => {
  const { termo_ciencia: _tc, termo_versao: _tv, local_uso: _lu, ...antigo } = base;
  const antes = Date.parse('2026-12-20T02:59:59Z'); // 23:59:59 de 19/12 em Brasília
  const depois = Date.parse('2026-12-20T03:00:00Z');
  afterEach(() => { vi.useRealTimers(); });
  const relogio = (ms: number) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(ms); };

  it('antes do prazo: aceita sem termo e sem local, e o UPDATE não escreve termo nem local', async () => {
    relogio(antes);
    const r = await post(antigo);
    expect(r.status).toBe(200);
    expect(h.rpcChamadas).toHaveLength(1);
    expect(h.updates).toHaveLength(0); // nada a escrever: não apaga um aceite anterior
  });

  it('depois do prazo: 400 como sempre', async () => {
    relogio(depois);
    const r = await recusa(antigo);
    expect(r.body.erro).toBe('Confirme que você leu e está ciente do termo.');
  });

  it('com termo_versao presente, termo diferente de true segue 400 mesmo antes do prazo', async () => {
    relogio(antes);
    await recusa({ ...antigo, termo_versao: '2026-12-16' });
    await recusa({ ...antigo, termo_versao: '2026-12-16', termo_ciencia: false, local_uso: ['clube'] });
  });

  it('com modalidade presente (página nova) o termo é exigido mesmo antes do prazo', async () => {
    relogio(antes);
    await recusa({ ...antigo, modalidade: 'area_fechada', objetivo: 'proprio', quantidade: 3, local_uso: ['clube'] });
  });
});

describe('POST /nexus-interesse: gravação', () => {
  it('honeypot preenchido responde ok com contagem+1 e não chama a rpc', async () => {
    const r = await post({ ...base, site: 'http://spam.com' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, posicao: 42, novo: true });
    expect(h.rpcChamadas).toHaveLength(0);
    expect(h.froms).toEqual(['nexus_instagram_interesse']);
    expect(h.filtros).toEqual([['teste', false]]);
  });

  it('honeypot com contagem falha responde posição 1', async () => {
    h.contagem = { count: null, error: { message: 'boom' } };
    const r = await post({ ...base, site: 'x' });
    expect(r.body).toEqual({ ok: true, posicao: 1, novo: true });
    expect(h.rpcChamadas).toHaveLength(0);
  });

  it('manda à rpc os parâmetros normalizados', async () => {
    const r = await post({
      ...base,
      eletroposto: ['cotista'], // a porta mobilidade ignora: o eletroposto só entra por `caminho`
      mobilidade: ['moto', 'nave', 'solar'],
      endereco: ' Rua A, 10 ',
      bairro: 'Centro',
      cep: '38400-000',
      origem: 'bio-instagram',
      utm: { source: 'ig', medium: 'bio', lixo: 'x', campaign: 5 },
      teste: true, // o corpo é ignorado: só a faixa fictícia de telefone marca teste
    });
    expect(r.status).toBe(200);
    expect(h.rpcChamadas).toHaveLength(1);
    const { nome, args } = h.rpcChamadas[0];
    expect(nome).toBe('nexus_instagram_gravar_v2');
    expect(args).toEqual({
      p_nome: 'Maria Souza',
      p_telefone: '5534999990001',
      p_email: 'maria@exemplo.com',
      p_cep: '38400000',
      p_endereco: 'Rua A, 10',
      p_bairro: 'Centro',
      p_cidade: 'Uberlândia',
      p_uf: 'MG',
      p_eletroposto: [],
      p_eletroposto_respostas: {},
      p_mobilidade: ['moto', 'solar'],
      p_outro: null,
      p_objetivo: 'proprio',
      p_investimento: '50_100',
      p_recurso: 'os_dois',
      p_origem: 'bio-instagram',
      p_utm: { source: 'ig', medium: 'bio' },
      p_teste: false,
      p_whatsapp_ok: null,
    });
  });

  it('teste só pela faixa fictícia de telefone, nunca pelo corpo', async () => {
    for (const telefone of ['5534900000000', '5534900000099', '553490000012']) {
      h.rpcChamadas.length = 0;
      expect((await post({ ...base, telefone })).status).toBe(200);
      expect(h.rpcChamadas[0].args.p_teste).toBe(true);
    }
    for (const telefone of ['5534999990001', '5534900001000', '5511900000000']) {
      h.rpcChamadas.length = 0;
      expect((await post({ ...base, telefone, teste: true })).status).toBe(200);
      expect(h.rpcChamadas[0].args.p_teste).toBe(false);
    }
  });

  it('sem opcionais manda null e teste false', async () => {
    await post(base);
    const a = h.rpcChamadas[0].args;
    expect(a.p_cep).toBeNull();
    expect(a.p_endereco).toBeNull();
    expect(a.p_bairro).toBeNull();
    expect(a.p_outro).toBeNull();
    expect(a.p_origem).toBeNull();
    expect(a.p_utm).toBeNull();
    expect(a.p_teste).toBe(false);
  });

  it('corta cada array em 30 itens antes de filtrar', async () => {
    const lixo = Array.from({ length: 30 }, () => 'lixo');
    const r = await post({ ...base, mobilidade: [...lixo, 'moto'] });
    expect(r.status).toBe(400);
    expect(h.rpcChamadas).toHaveLength(0);
  });

  it('cidade e uf separadas, com a UF digitada valendo', async () => {
    await post({ ...base, cidade: 'uberlandia', uf: 'MG' });
    const a = h.rpcChamadas[0].args;
    expect(a.p_uf).toBe('MG');
    expect(a.p_cidade).not.toMatch(/-MG$/);
    expect(a.p_cidade.toLowerCase()).toContain('uberl');
  });

  it('posicao vem da rpc e novo é sempre true (não revela telefone repetido)', async () => {
    h.rpcResposta = { data: { posicao: 3, novo: false }, error: null };
    const r = await post(base);
    expect(r.body).toEqual({ ok: true, posicao: 3, novo: true });
  });

  it('erro da rpc é 500 com frase fixa e log só com código e mensagem', async () => {
    h.rpcResposta = { data: null, error: { message: 'boom', code: 'XX001' } };
    const r = await post(base);
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ ok: false, erro: 'Não deu para salvar agora. Tente de novo em instantes.' });
    expect(console.error).toHaveBeenCalledWith('[nexus-interesse]', 'XX001', 'boom');
    expect(JSON.stringify((console.error as any).mock.calls)).not.toMatch(/5534|maria@/i);
  });

  it('rpc que lança também é 500', async () => {
    h.rpcLanca = true;
    const r = await post(base);
    expect(r.status).toBe(500);
    expect(r.body.ok).toBe(false);
  });
});
