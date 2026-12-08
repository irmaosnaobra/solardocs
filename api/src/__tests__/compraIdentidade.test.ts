import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContratoObra, ItemCompra, ObraPrivada } from '../services/gerador/jornadaObra';
import { obraPrivadaVazia } from '../services/gerador/jornadaObraBanco';
import { aplicarDocumentoNaCompra, type DocLido } from '../services/gerador/compraLeitura';
import { aplicarIdentidade, reaplicarIdentidade } from '../services/gerador/compraIdentidade';
import { marcaDaDescricao, parecidosModelo, potenciaDaDescricao } from '../services/gerador/compraTexto';
import { equipamentoFinal, itensParaTermo } from '../services/gerador/equipamentoFinal';
import { avisosDoBook } from '../services/gerador/termoGarantia';

// O documento anexado manda na IDENTIDADE do item (07/12/2026). Caso real: card 1814, orçamento da SHAKTISUN (o que foi comprado) x contrato (Era 620W, SOLAX 1,875K).

const AGORA = '2026-12-07T12:00:00.000Z';
let n = 0;
const EQUIP = { qtdPlacas: 5, modeloPlaca: 'Era 620W', potPlaca: 620, qtdInversor: 2, inversor: 'SOLAX 1,875K' };
const ctx = () => ({ por: 'thiago', agora: AGORA, novoId: (p: string) => `${p}-${++n}`, equip: EQUIP });
const lido = (o: Partial<DocLido>): DocLido => ({ tipo: 'orcamento', fornecedor: 'SHAKTISUN ENERGIA SOLAR LTDA', numero: '', chave: null, data: '2026-11-30', total_centavos: null, itens: [], origem: 'ia', ...o });
const arq = (k: string) => ({ nome: `${k}.pdf`, sha256: k.padEnd(64, 'a'), path: `x/${k}.pdf` });
const linha = (descricao: string, quantidade: number, total: number | null) => ({ descricao, quantidade, unidade: 'un', valor_unitario_centavos: null, valor_total_centavos: total });
const aplicar = (p: ObraPrivada, d: DocLido, k: string) => {
  const r = aplicarDocumentoNaCompra(p, d, arq(k), ctx());
  if ('repetido' in r) throw new Error('repetido');
  return r;
};
const L_MOD = 'MÓDULO FOTOVOLTÁICO 620W BIFACIAL RONMA- RM620W -182R/132TB BLACK FRAME (245)';
const L_INV = 'MICROINVERSOR  FOTOVOLTAICO 2,25 kW (1 x 220V) X1-MICRO  SOLAX (235)';
const L_EST = 'Kit Pratyc Estrutura FibroMadeira (430)';
const ORCAMENTO = lido({ tipo: 'orcamento', numero: 'PV-1', total_centavos: 631_275, itens: [linha(L_MOD, 5, 400_000), linha(L_INV, 2, 150_000), linha(L_EST, 2, 114_500)] });
const L_KIT = 'GERADOR FOTOVOLTAICO 3,10 kWp - FIBROCIMENTO';
const NOTA_KIT = lido({ tipo: 'nota_fiscal', numero: '000979', total_centavos: 631_275, data: '2026-12-02', itens: [linha(L_KIT, 1, 664_500)] });
const porTipo = (p: ObraPrivada, t: ItemCompra['tipo']) => p.compra.itens.find((i) => i.tipo === t)!;
const soma = (p: ObraPrivada) => p.compra.itens.reduce((s, i) => s + (i.valor_centavos ?? 0), 0);
const contrato = (o: Partial<ContratoObra> = {}): ContratoObra => ({
  gerado_em: AGORA, por: 'giovanna', fonte: 'gerado', versao_garantia: '2', garantia_modulos_anos: '', garantia_inversor_anos: '', garantia_instalacao_anos: '1',
  garantia_instalacao_unidade: 'anos', garantia_resposta_dias: '2', empresa_nome: '', empresa_cnpj: '', empresa_telefone: '', cliente_nome: '', cliente_doc: '', cliente_tipo: 'fisica',
  endereco_instalacao: '', cidade: '', uf: '', kwp: '3,10', quantidade_modulos: '5', marca_modulos: 'Era 620W', quantidade_inversores: '2', marca_inversor: 'SOLAX 1,875K', ...o,
} as ContratoObra);
const item = (o: Partial<ItemCompra>): ItemCompra => ({
  id: 'i', origem: 'proposta', tipo: 'modulo', descricao: 'Módulo Era 620W', quantidade: 5, unidade: 'un', marca: '', modelo: 'Era 620W', potencia_w: 620, potencia_kw: null, garantia_fabricacao_anos: null,
  garantia_desempenho_anos: null, garantia_anos: null, compra_id: null, fornecedor: '', valor_centavos: null, data: null, etapa: 4, criado_por: 'thiago', criado_em: AGORA, comprado: false,
  orcado_centavos: null, lido_de: '', documento_id: '', serie: '', ...o,
});

describe('1) o orçamento troca a identidade que veio da proposta; valores e quantidades seguem a regra de antes', () => {
  const r = aplicar(obraPrivadaVazia(), ORCAMENTO, 'orc');
  it('placa Ronma 620 W, microinversor Solax 2,25 kW, kit Pratyc', () => {
    const m = porTipo(r.privada, 'modulo'); const i = porTipo(r.privada, 'inversor'); const e = porTipo(r.privada, 'estrutura');
    expect(r.privada.compra.itens).toHaveLength(3);
    expect(m).toMatchObject({ marca: 'Ronma', potencia_w: 620, descricao: L_MOD.slice(0, 120), origem: 'proposta', quantidade: 5 });
    expect(m.modelo).toBe(L_MOD.slice(0, 80));
    expect(i).toMatchObject({ marca: 'Solax', potencia_kw: 2.25, descricao: 'MICROINVERSOR FOTOVOLTAICO 2,25 kW (1 x 220V) X1-MICRO SOLAX (235)', quantidade: 2 });
    expect(e).toMatchObject({ marca: 'Pratyc', quantidade: 2 });
    expect(m.identidade_de).toBe(r.resumo.documento_id);
    expect(i.identidade_de).toBe(r.resumo.documento_id);
    expect(r.privada.compra.documentos[0].identidade_v2).toBe(true);
  });
  it('valores iguais ao comportamento de antes: orçamento só preenche o orçado; nada comprado', () => {
    expect(r.privada.compra.itens.map((x) => x.orcado_centavos)).toEqual([400_000, 150_000, 114_500]);
    expect(r.privada.compra.itens.every((x) => x.valor_centavos === null && !x.comprado && x.compra_id === null)).toBe(true);
    expect(r.resumo).toMatchObject({ atualizados: 2, novos: 1, marcados_comprados: 0 });
  });
  it('a nota-kit que vem depois confirma o orçamento: 3 itens, soma 631275, identidade Ronma/Solax mantida', () => {
    const r2 = aplicar(r.privada, NOTA_KIT, 'nf');
    expect(r2.privada.compra.itens).toHaveLength(3);
    expect(soma(r2.privada)).toBe(631_275);
    expect(r2.privada.compra.itens.every((x) => x.comprado && x.compra_id === r2.resumo.compra_id)).toBe(true);
    expect(porTipo(r2.privada, 'modulo')).toMatchObject({ marca: 'Ronma', potencia_w: 620 });
    expect(porTipo(r2.privada, 'inversor')).toMatchObject({ marca: 'Solax', potencia_kw: 2.25 });
    expect(porTipo(r2.privada, 'modulo').identidade_de).toBe(r.resumo.documento_id);   // a linha-kit não troca identidade
  });
});

describe('2) as diferenças comprado x contrato (só aviso)', () => {
  const p = aplicar(aplicar(obraPrivadaVazia(), ORCAMENTO, 'orc').privada, NOTA_KIT, 'nf').privada;
  it('avisosDoBook: marca da placa e potência do inversor; nada de kWp nem de quantidade', () => {
    const av = avisosDoBook(contrato(), itensParaTermo(p.compra.itens, p.compra.documentos));
    expect(av).toEqual([
      'Vale o comprado, não o contrato: a marca das placas é Ronma e o contrato diz Era.',
      'Vale o comprado, não o contrato: a potência de cada inversor é 2,25 kW e o contrato diz 1,875 kW.',
    ]);
    expect(av.join(' ')).not.toMatch(/kWp|placas e o contrato diz \d|inversores/);
  });
  it('quantidade de inversores diferente também avisa', () => {
    const av = avisosDoBook(contrato({ quantidade_inversores: '3' }), itensParaTermo(p.compra.itens, p.compra.documentos));
    expect(av).toContain('Vale o comprado, não o contrato: são 2 inversores e o contrato diz 3.');
  });
  it('equipamentoFinal.diferencas: placas Ronma e microinversor 2,25 kW, e só isso', () => {
    const d = equipamentoFinal(p.compra.itens, EQUIP, p.compra.documentos, '', p.compra.compras).diferencas;
    expect(d).toEqual(['placas Ronma 620W (contrato: Era 620W)', 'microinversor Solax 2,25 kW (contrato: 1,875 kW)']);
  });
  it('sem diferença nenhuma (mesma marca e mesma potência): lista vazia', () => {
    const igual = [item({ comprado: true, marca: 'Era', origem: 'arquivo', documento_id: 'd' }), item({ id: 'j', tipo: 'inversor', descricao: 'Inversor SOLAX 1,875K', modelo: 'SOLAX 1,875K', marca: 'Solax', potencia_kw: 1.875, quantidade: 2, comprado: true, origem: 'arquivo', documento_id: 'd' })];
    expect(equipamentoFinal(igual, EQUIP).diferencas).toEqual([]);
    expect(avisosDoBook(contrato(), igual)).toEqual([]);
  });
  it('parecidosModelo: só a potência em comum com marcas diferentes não é o mesmo modelo', () => {
    expect(parecidosModelo('Era 620W', 'Ronma RM620W 620W bifacial')).toBe(false);
    expect(parecidosModelo('Canadian CS7N 590 W', 'Canadian CS7N 590W')).toBe(true);
    expect(parecidosModelo('620W', 'Ronma 620W')).toBe(true);   // sem marca dos dois lados não há como dizer que diferem
  });
});

describe('3) texto: marcas e potência', () => {
  it('Ronma e Pratyc são marca; FibroMadeira (tipo de estrutura) não', () => {
    expect(marcaDaDescricao(L_MOD)).toBe('Ronma');
    expect(marcaDaDescricao(L_EST)).toBe('Pratyc');
    expect(marcaDaDescricao('Kit estrutura FibroMadeira')).toBe('');
  });
  it('1,875K e 1.875K são 1,875 kW; "(430)" e "(235)" não são potência', () => {
    expect(potenciaDaDescricao('SOLAX 1,875K').kw).toBe(1.875);
    expect(potenciaDaDescricao('Inversor SOLAX 1.875K').kw).toBe(1.875);
    expect(potenciaDaDescricao(L_INV)).toEqual({ w: null, kw: 2.25 });
    expect(potenciaDaDescricao(L_EST)).toEqual({ w: null, kw: null });
    expect(potenciaDaDescricao('Inversor 1,5 kW, tensão 220V, cabo 2,5 mm').kw).toBe(1.5);
  });
});

describe('4) precedência da identidade', () => {
  const docA = 'd-a';
  const linhaMod = { descricao: L_MOD };
  it('identidade da proposta: orçamento e nota trocam', () => {
    expect(aplicarIdentidade(item({}), linhaMod, docA, 'orcamento').marca).toBe('Ronma');
    expect(aplicarIdentidade(item({}), linhaMod, docA, 'nota_fiscal').marca).toBe('Ronma');
  });
  it('identidade de outro documento: orçamento NÃO troca; nota e pedido trocam', () => {
    const doOrc = aplicarIdentidade(item({}), linhaMod, docA, 'orcamento');
    expect(aplicarIdentidade(doOrc, { descricao: 'MÓDULO FOTOVOLTAICO 600W JINKO TIGER' }, 'd-b', 'orcamento')).toBe(doOrc);
    const daNota = aplicarIdentidade(doOrc, { descricao: 'MÓDULO FOTOVOLTAICO 600W JINKO TIGER' }, 'd-b', 'nota_fiscal');
    expect(daNota).toMatchObject({ marca: 'Jinko', potencia_w: 600, identidade_de: 'd-b' });
    expect(aplicarIdentidade(doOrc, { descricao: 'MÓDULO FOTOVOLTAICO 600W TRINA' }, 'd-c', 'pedido').marca).toBe('Trina');
  });
  it('documento sem marca reconhecível: marca preenchida nunca vira vazia, venha o item da proposta ou de outro documento', () => {
    const doc = aplicarIdentidade(item({ marca: 'Ronma', identidade_de: 'd-a' }), { descricao: 'MÓDULO FOTOVOLTAICO 620W BIFACIAL' }, 'd-b', 'nota_fiscal');
    expect(doc.marca).toBe('Ronma');
    const daProposta = aplicarIdentidade(item({ marca: 'Era' }), { descricao: 'MÓDULO FOTOVOLTAICO 620W BIFACIAL' }, 'd-b', 'orcamento');
    expect(daProposta.marca).toBe('Era');
    expect(daProposta.identidade_de).toBe('d-b');   // a descrição e o resto da identidade vêm do documento
  });
  it('linha-kit nunca troca; item digitado à mão não é tocado; o mesmo documento não troca de novo', () => {
    const it0 = item({});
    expect(aplicarIdentidade(it0, { descricao: L_KIT }, docA, 'nota_fiscal')).toBe(it0);
    const manual = item({ origem: 'manual' });
    expect(aplicarIdentidade(manual, linhaMod, docA, 'nota_fiscal')).toBe(manual);
    const feito = aplicarIdentidade(it0, linhaMod, docA, 'nota_fiscal');
    expect(aplicarIdentidade(feito, linhaMod, docA, 'nota_fiscal')).toBe(feito);
  });
  it('na leitura: o 2º orçamento não troca o que o 1º deu; a nota troca; valor e quantidade seguem iguais', () => {
    const p1 = aplicar(obraPrivadaVazia(), ORCAMENTO, 'orc1').privada;
    const ORC2 = lido({ tipo: 'orcamento', numero: 'PV-2', total_centavos: 1000, itens: [linha('MÓDULO FOTOVOLTAICO 620W TRINA TSM', 5, 1000)] });
    const p2 = aplicar(p1, ORC2, 'orc2').privada;
    expect(porTipo(p2, 'modulo').marca).toBe('Ronma');
    const NF = lido({ tipo: 'nota_fiscal', numero: '1', total_centavos: 5000, itens: [linha('MÓDULO FOTOVOLTAICO 620W TRINA TSM', 5, 5000)] });
    const p3 = aplicar(p2, NF, 'nf').privada;
    expect(porTipo(p3, 'modulo')).toMatchObject({ marca: 'Trina', quantidade: 5, valor_centavos: 5000, orcado_centavos: 400_000 });
  });
});

describe('5) reaplicarIdentidade: a obra gravada antes da regra', () => {
  // A obra "de antes": itens com a identidade do contrato, ligados ao orçamento (lido_de, documento_id) e depois à nota-kit; documentos sem a marca nova.
  const nova = aplicar(aplicar(obraPrivadaVazia(), ORCAMENTO, 'orc').privada, NOTA_KIT, 'nf').privada;
  const antiga: ObraPrivada = {
    ...nova, compra: {
      ...nova.compra,
      itens: nova.compra.itens.map((i) => (i.origem === 'proposta'
        ? { ...i, descricao: i.tipo === 'modulo' ? 'Módulo Era 620W' : 'Inversor SOLAX 1,875K', modelo: i.tipo === 'modulo' ? 'Era 620W' : 'SOLAX 1,875K', marca: '', potencia_kw: null, identidade_de: undefined }
        : i)).map(({ identidade_de, ...resto }) => (identidade_de ? { ...resto, identidade_de } : resto)),
      documentos: nova.compra.documentos.map(({ identidade_v2, ...d }) => d),
    },
  };
  const docOrc = antiga.compra.documentos.find((d) => d.tipo === 'orcamento')!;
  const docNota = antiga.compra.documentos.find((d) => d.tipo === 'nota_fiscal')!;
  const linhas = ORCAMENTO.itens;
  it('troca a identidade dos itens ligados ao orçamento, sem tocar valor, quantidade, compra nem documento', () => {
    expect(porTipo(antiga, 'modulo').marca).toBe('');
    const c = reaplicarIdentidade(antiga.compra, docOrc, linhas);
    expect(porTipo({ ...antiga, compra: c }, 'modulo')).toMatchObject({ marca: 'Ronma', potencia_w: 620, identidade_de: docOrc.id });
    expect(porTipo({ ...antiga, compra: c }, 'inversor')).toMatchObject({ marca: 'Solax', potencia_kw: 2.25 });
    const semIdentidade = (it: ItemCompra) => ({ ...it, descricao: '', modelo: '', marca: '', potencia_w: null, potencia_kw: null, identidade_de: undefined });
    expect(c.itens.map(semIdentidade)).toEqual(antiga.compra.itens.map(semIdentidade));   // valores, quantidade, compra_id, documento_id: iguais
    expect(c.itens).toHaveLength(antiga.compra.itens.length);
    expect(c.documentos).toBe(antiga.compra.documentos);
  });
  it('a 2ª chamada não muda nada (o mesmo objeto)', () => {
    const c1 = reaplicarIdentidade(antiga.compra, docOrc, linhas);
    expect(reaplicarIdentidade(c1, docOrc, linhas)).toBe(c1);
  });
  it('a linha-kit da nota é ignorada', () => {
    const c1 = reaplicarIdentidade(antiga.compra, docOrc, linhas);
    expect(reaplicarIdentidade(c1, docNota, NOTA_KIT.itens)).toBe(c1);
  });
  it('nota com as peças depois do orçamento: a nota manda', () => {
    const c1 = reaplicarIdentidade(antiga.compra, docOrc, linhas);
    const c2 = reaplicarIdentidade(c1, docNota, [{ descricao: 'MÓDULO FOTOVOLTAICO 620W RONMA RM620W NF' }]);
    expect(porTipo({ ...antiga, compra: c2 }, 'modulo').identidade_de).toBe(docNota.id);
    expect(reaplicarIdentidade(c2, docNota, [{ descricao: 'MÓDULO FOTOVOLTAICO 620W RONMA RM620W NF' }])).toBe(c2);
  });
});

// ── o lado com banco: mesma gravação, uma vez por documento ───────────────────────────────────────────────────────────────────────────────
const m = vi.hoisted(() => ({ obra: null as unknown, leituras: new Map<string, Record<string, unknown> | null>(), aberta: true, gravacoes: 0, lidas: [] as string[] }));
vi.mock('../services/gerador/jornadaObraBanco', async (orig) => ({
  ...(await orig<typeof import('../services/gerador/jornadaObraBanco')>()),
  lerObraPrivada: async () => m.obra,
  mudarObraPrivada: async (_c: number, _p: string, _s: unknown, _v: unknown, fn: (p: unknown) => unknown) => {
    const r = fn(m.obra) as { recusa?: string };
    if (r && typeof r.recusa === 'string') return r;
    m.obra = r; m.gravacoes++;
    return r;
  },
}));
vi.mock('../services/gerador/financeiroArquivos', async (orig) => ({
  ...(await orig<typeof import('../services/gerador/financeiroArquivos')>()),
  lerLeituraDoArquivo: async (path: string) => { m.lidas.push(path); return m.leituras.get(path) ?? null; },
}));
vi.mock('../services/gerador/leituraGravacao', async (orig) => ({ ...(await orig<typeof import('../services/gerador/leituraGravacao')>()), obraAbertaParaIa: async () => m.aberta }));

describe('6) curarIdentidadeDaCompra', () => {
  const nova = aplicar(aplicar(obraPrivadaVazia(), ORCAMENTO, 'orc2').privada, NOTA_KIT, 'nf2').privada;
  const gravada = (): ObraPrivada => ({
    ...nova, compra: {
      ...nova.compra,
      itens: nova.compra.itens.map(({ identidade_de, ...i }) => (i.origem === 'proposta'
        ? { ...i, descricao: i.tipo === 'modulo' ? 'Módulo Era 620W' : 'Inversor SOLAX 1,875K', modelo: i.tipo === 'modulo' ? 'Era 620W' : 'SOLAX 1,875K', marca: '', potencia_kw: null } : { ...i, ...(identidade_de ? { identidade_de } : {}) })),
      documentos: nova.compra.documentos.map(({ identidade_v2, ...d }) => d),
    },
  });
  const docs = nova.compra.documentos;
  const leitura = (d: DocLido) => ({ v: 1, nota: { itens: d.itens } });
  beforeEach(async () => {
    m.obra = gravada(); m.leituras.clear(); m.aberta = true; m.gravacoes = 0; m.lidas = [];
    (await import('../services/gerador/compraIdentidadeIo')).reiniciarTentativasDeIdentidade();
    m.leituras.set(docs.find((d) => d.tipo === 'orcamento')!.path, leitura(ORCAMENTO));
    m.leituras.set(docs.find((d) => d.tipo === 'nota_fiscal')!.path, leitura(NOTA_KIT));
  });
  it('troca a identidade, marca os documentos, grava uma vez, e a próxima abertura não faz nada', async () => {
    const { curarIdentidadeDaCompra, reiniciarTentativasDeIdentidade } = await import('../services/gerador/compraIdentidadeIo');
    expect(await curarIdentidadeDaCompra(1814, 'thiago')).toBe(true);
    const p = m.obra as ObraPrivada;
    expect(porTipo(p, 'modulo')).toMatchObject({ marca: 'Ronma', potencia_w: 620 });
    expect(porTipo(p, 'inversor')).toMatchObject({ marca: 'Solax', potencia_kw: 2.25 });
    expect(p.compra.documentos.every((d) => d.identidade_v2 === true)).toBe(true);
    expect(soma(p)).toBe(631_275);
    expect(m.gravacoes).toBe(1);
    reiniciarTentativasDeIdentidade();
    m.lidas = [];
    expect(await curarIdentidadeDaCompra(1814, 'thiago')).toBe(false);
    expect(m.gravacoes).toBe(1);
    expect(m.lidas).toEqual([]);
  });
  it('sem o .ia.json do orçamento: não marca esse documento e não quebra; a nota (só linha-kit) é marcada', async () => {
    const { curarIdentidadeDaCompra } = await import('../services/gerador/compraIdentidadeIo');
    m.leituras.delete(docs.find((d) => d.tipo === 'orcamento')!.path);
    await curarIdentidadeDaCompra(1814, 'thiago');
    const p = m.obra as ObraPrivada;
    expect(porTipo(p, 'modulo').marca).toBe('');
    expect(p.compra.documentos.find((d) => d.tipo === 'orcamento')!.identidade_v2).toBeUndefined();
    expect(p.compra.documentos.find((d) => d.tipo === 'nota_fiscal')!.identidade_v2).toBe(true);
    m.lidas = [];
    await curarIdentidadeDaCompra(1814, 'thiago');   // nesta instância não tenta de novo o que não leu
    expect(m.lidas).toEqual([]);
  });
  it('obra fechada: não grava; falha de leitura: devolve false sem lançar', async () => {
    const { curarIdentidadeDaCompra } = await import('../services/gerador/compraIdentidadeIo');
    m.aberta = false;
    expect(await curarIdentidadeDaCompra(1814, 'thiago')).toBe(false);
    expect(m.gravacoes).toBe(0);
    m.obra = { compra: 'quebrado' };
    await expect(curarIdentidadeDaCompra(1815, 'thiago')).resolves.toBe(false);
  });
});
