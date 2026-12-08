import { describe, it, expect, vi } from 'vitest';
import { limparNota, EsquemaNotaConferencia, FORMATO_NOTA, SISTEMA_NOTA, identificarLinhas, type NotaBruta } from '../services/gerador/notaLeitura';
import { lerNfeXml } from '../services/gerador/nfeXml';
import { aplicarDocumentoNaCompra, type DocLido, type ItemLido } from '../services/gerador/compraLeitura';
import { aplicarIdentidade, linhasDaLeitura, reaplicarIdentidade } from '../services/gerador/compraIdentidade';
import { ehKitDaLinha, marcaDaLinha, potenciaDaLinha, tipoDaLinha } from '../services/gerador/compraTexto';
import { obraPrivadaVazia } from '../services/gerador/jornadaObraBanco';
import type { ItemCompra, ObraPrivada } from '../services/gerador/jornadaObra';
import { recebedorBate } from '../routes/geradorJornadaCompraComprovante';
import fs from 'fs';
import path from 'path';

// A IA devolve a identidade por linha (tipo, marca, modelo, potência) e o campo da IA vale primeiro; a lista de marcas e as regex são a reserva (08/12/2026).

const AGORA = '2026-12-08T12:00:00.000Z';
let n = 0;
const ctx = () => ({ por: 'thiago', agora: AGORA, novoId: (p: string) => `${p}-${++n}` });
const arq = (k: string) => ({ nome: `${k}.pdf`, sha256: k.padEnd(64, 'a'), path: `x/${k}.pdf` });
const lido = (o: Partial<DocLido>): DocLido => ({ tipo: 'orcamento', fornecedor: 'Fornecedor X', numero: '', chave: null, data: '2026-12-01', total_centavos: null, itens: [], origem: 'ia', ...o });
const linha = (descricao: string, quantidade: number, total: number | null, ia: Partial<ItemLido> = {}): ItemLido => ({
  descricao, quantidade, unidade: 'un', valor_unitario_centavos: null, valor_total_centavos: total, ...ia,
});
const aplicar = (p: ObraPrivada, d: DocLido, k: string) => {
  const r = aplicarDocumentoNaCompra(p, d, arq(k), ctx());
  if ('repetido' in r) throw new Error('repetido');
  return r;
};
const item = (o: Partial<ItemCompra>): ItemCompra => ({
  id: 'i', origem: 'proposta', tipo: 'inversor', descricao: 'Inversor Solax', quantidade: 1, unidade: 'un', marca: '', modelo: 'Solax', potencia_w: null, potencia_kw: null, garantia_fabricacao_anos: null,
  garantia_desempenho_anos: null, garantia_anos: null, compra_id: null, fornecedor: '', valor_centavos: null, data: null, etapa: 4, criado_por: 'thiago', criado_em: AGORA, comprado: false,
  orcado_centavos: null, lido_de: '', documento_id: '', serie: '', ...o,
});

const bruta = (itens: NonNullable<NotaBruta['itens']>): NotaBruta => ({
  eh_documento: true, tipo: 'orcamento', emitente: 'Forn', cnpj_emitente: null, numero: '1', data: '2026-12-01', chave_acesso: null, valor_total: null, itens, confianca: 'alta',
});
const it0 = { descricao: 'x', quantidade: 1, unidade: 'un', valor_unitario: 1, valor_total: 1 };

describe('1) o esquema e a limpeza da identidade por linha', () => {
  it('o formato enviado à IA tem os 5 campos novos em cada item (anuláveis), e o prompt manda tirar também das colunas do documento', () => {
    const props = (FORMATO_NOTA.schema as any).properties.itens.anyOf?.[0]?.items?.properties ?? (FORMATO_NOTA.schema as any).properties.itens.items.properties;
    for (const k of ['tipo', 'marca', 'modelo', 'potencia_w', 'potencia_kw']) expect(Object.keys(props), k).toContain(k);
    expect(SISTEMA_NOTA).toMatch(/Marca, Fabricante, Modelo, Código, Referência/);
    expect(SISTEMA_NOTA).toMatch(/kit/);
    expect(SISTEMA_NOTA).toMatch(/Nunca invente/);
  });
  it('a conferência aceita o item sem os campos novos (resposta antiga) e com eles', () => {
    expect(EsquemaNotaConferencia.safeParse(bruta([it0])).success).toBe(true);
    expect(EsquemaNotaConferencia.safeParse(bruta([{ ...it0, tipo: 'modulo', marca: null, modelo: 'RM620W', potencia_w: 620, potencia_kw: null }])).success).toBe(true);
  });
  it('limparNota: marca até 40, modelo até 80, placa de 100 a 1000 W, inversor de 0,2 a 250 kW; fora disso sai o campo', () => {
    const r = limparNota(bruta([
      { ...it0, descricao: 'a', tipo: 'Módulo', marca: 'M'.repeat(60), modelo: 'X'.repeat(120), potencia_w: 620, potencia_kw: null },
      { ...it0, descricao: 'b', tipo: 'inversor', marca: '  Solax  ', modelo: null, potencia_w: 99, potencia_kw: 0.19 },
      { ...it0, descricao: 'c', tipo: null, marca: null, modelo: null, potencia_w: 1001, potencia_kw: 251 },
      { ...it0, descricao: 'd', tipo: 'microinversor', marca: 'Solax', modelo: 'X1-MICRO', potencia_w: null, potencia_kw: 2.25 },
      { ...it0, descricao: 'e', tipo: 'inversor', marca: null, modelo: null, potencia_w: 100, potencia_kw: 250 },
    ]), '2026-12-08').nota.itens;
    expect(r[0]).toMatchObject({ tipo: 'modulo', potencia_w: 620 });
    expect(r[0].marca).toHaveLength(40);
    expect(r[0].modelo).toHaveLength(80);
    expect(r[1]).toMatchObject({ tipo: 'inversor', marca: 'Solax' });
    expect(r[1]).not.toHaveProperty('potencia_w');
    expect(r[1]).not.toHaveProperty('potencia_kw');
    for (const k of ['tipo', 'marca', 'modelo', 'potencia_w', 'potencia_kw']) expect(r[2], k).not.toHaveProperty(k);
    expect(r[3]).toMatchObject({ tipo: 'microinversor', potencia_kw: 2.25 });
    expect(r[4]).toMatchObject({ potencia_w: 100, potencia_kw: 250 });
  });
  it('mais de 60 linhas: as que passam do teto são contadas em itens_cortados', () => {
    const muitas = Array.from({ length: 63 }, (_, k) => ({ ...it0, descricao: `peça ${k}` }));
    expect(limparNota(bruta(muitas), '2026-12-08').nota.itens_cortados).toBe(3);
    expect(limparNota(bruta([it0]), '2026-12-08').nota).not.toHaveProperty('itens_cortados');
  });
});

describe('2) o campo da IA vale primeiro; a lista e a regex são a reserva', () => {
  it('marca fora da lista vinda da IA entra no item novo, com modelo e potência', () => {
    const r = aplicar(obraPrivadaVazia(), lido({ itens: [linha('Inversor monofásico 3 kW', 1, 100_000, { tipo: 'inversor', marca: 'ZEVERSOLAR', modelo: 'EVER3000', potencia_kw: 3 })] }), 'a');
    expect(r.privada.compra.itens[0]).toMatchObject({ tipo: 'inversor', marca: 'Zeversolar', modelo: 'EVER3000', potencia_kw: 3 });
  });
  it('IA null cai na reserva: a marca da lista e a potência da regex', () => {
    const r = aplicar(obraPrivadaVazia(), lido({ itens: [linha('Inversor SOLAX 1,875K', 1, 100_000, { tipo: null, marca: null, modelo: null, potencia_w: null, potencia_kw: null })] }), 'b');
    expect(r.privada.compra.itens[0]).toMatchObject({ tipo: 'inversor', marca: 'Solax', potencia_kw: 1.875 });
  });
  it('tipo: o da IA vence a regex ("microinversor" é inversor; "kit" é o sistema inteiro; "outro" cai na regex)', () => {
    expect(tipoDaLinha({ descricao: 'Peça X-1', tipo: 'microinversor' })).toBe('inversor');
    expect(tipoDaLinha({ descricao: 'Peça X-1', tipo: 'cabo' })).toBe('eletrico');
    expect(tipoDaLinha({ descricao: 'Módulo 620W', tipo: 'outro' })).toBe('modulo');
    expect(ehKitDaLinha({ descricao: 'Sistema solar completo', tipo: 'kit' })).toBe(true);
    expect(ehKitDaLinha({ descricao: 'GERADOR FOTOVOLTAICO 3,10 kWp', tipo: 'modulo' })).toBe(false);
    expect(ehKitDaLinha({ descricao: 'GERADOR FOTOVOLTAICO 3,10 kWp', tipo: null })).toBe(true);
    expect(marcaDaLinha({ descricao: 'Inversor SAJ', marca: 'saj' })).toBe('saj');
    expect(potenciaDaLinha({ descricao: 'Módulo 600W', potencia_w: 615 }).w).toBe(615);
    expect(potenciaDaLinha({ descricao: 'Módulo 600W', potencia_w: null }).w).toBe(600);
  });
  it('linha "kit" da IA sem kWp no texto confirma o orçamento do fornecedor (não vira placa)', () => {
    const orc = aplicar(obraPrivadaVazia(), lido({ total_centavos: 90_000, itens: [linha('Módulo Ronma 620W', 5, 60_000), linha('Microinversor Solax 2,25 kW', 2, 30_000)] }), 'orc').privada;
    const r = aplicar(orc, lido({ tipo: 'nota_fiscal', total_centavos: 90_000, itens: [linha('Sistema solar completo residencial', 1, 90_000, { tipo: 'kit' })] }), 'nf');
    expect(r.privada.compra.itens).toHaveLength(2);
    expect(r.privada.compra.itens.every((i) => i.comprado)).toBe(true);
  });
  it('aplicarIdentidade com a IA: troca a identidade da proposta por marca fora da lista', () => {
    const novo = aplicarIdentidade(item({}), { descricao: 'Inversor monofásico 3 kW', tipo: 'inversor', marca: 'ZEVERSOLAR', modelo: 'EVER3000', potencia_kw: 3 }, 'd-1', 'nota_fiscal');
    expect(novo).toMatchObject({ marca: 'Zeversolar', modelo: 'EVER3000', potencia_kw: 3, identidade_de: 'd-1' });
  });
  it('linhasDaLeitura lê os campos novos quando existem; o .ia.json antigo só tem a descrição e cai na reserva', () => {
    const l = linhasDaLeitura({ nota: { itens: [{ descricao: 'Inversor Zever 3K', tipo: 'inversor', marca: 'Zeversolar', modelo: 'E3', potencia_w: null, potencia_kw: 3 }, { descricao: 'Inversor SOLAX 1,875K' }] } });
    expect(l[0]).toMatchObject({ tipo: 'inversor', marca: 'Zeversolar', potencia_kw: 3 });
    expect(l[1]).toMatchObject({ descricao: 'Inversor SOLAX 1,875K', marca: null });
    const compra = obraPrivadaVazia().compra;
    compra.itens = [item({ id: 'i1', descricao: 'Inversor Zever 3K', modelo: 'Zever 3K', lido_de: 'o.pdf', documento_id: 'd-o' })];
    const doc = { id: 'd-o', tipo: 'orcamento' as const, nome: 'o.pdf', sha256: 'a', path: 'x', fornecedor: 'F', numero: '', data: null, total_centavos: null, itens: 2, origem: 'ia' as const, compra_id: null, em: AGORA, por: 't' };
    const c1 = reaplicarIdentidade(compra, doc, [l[0]]);
    expect(c1.itens[0]).toMatchObject({ marca: 'Zeversolar', potencia_kw: 3 });
    const c2 = { ...compra, itens: [item({ id: 'i2', descricao: 'Inversor SOLAX', modelo: 'SOLAX', lido_de: 'o.pdf', documento_id: 'd-o' })] };
    expect(reaplicarIdentidade(c2, doc, [l[1]]).itens[0]).toMatchObject({ marca: 'Solax', potencia_kw: 1.875 });
  });
});

describe('3) XML: cProd e infAdProd entram, e a IA só-texto dá a identidade sem tocar em valor', () => {
  const XML = fs.readFileSync(path.join(__dirname, 'fixtures', 'nfe-exemplo-55.xml'));
  const lx = lerNfeXml(XML, '2026-12-08');
  it('o leitor lê cProd e, quando há, infAdProd', () => {
    expect(lx.ok).toBe(true);
    if (!lx.ok) return;
    expect(lx.nota.itens.map((i) => i.codigo)).toEqual(['MOD550', 'INV5K', 'CABO6']);
    const comInfo = XML.toString('utf8').replace('</imposto>', '</imposto><infAdProd>Marca Zeversolar modelo EVER3000</infAdProd>');
    const l2 = lerNfeXml(Buffer.from(comInfo), '2026-12-08');
    expect(l2.ok && l2.nota.itens[0].info_adicional).toBe('Marca Zeversolar modelo EVER3000');
    expect(l2.ok && l2.nota.itens[1].info_adicional).toBeUndefined();
  });
  const linhas = [{ descricao: 'Inversor on-grid 5 kW', codigo: 'INV5K', info: 'Marca Zeversolar' }, { descricao: 'Cabo', codigo: 'C', info: '' }];
  const cliente = (resp: () => unknown) => ({ messages: { stream: vi.fn(() => ({ finalMessage: async () => resp() })) } });
  it('devolve a identidade por índice, limpa; índice fora da lista é ignorado', async () => {
    const c = cliente(() => ({ stop_reason: 'end_turn', parsed_output: { itens: [
      { indice: 0, tipo: 'inversor', marca: 'ZEVERSOLAR', modelo: 'EVER5000', potencia_w: null, potencia_kw: 5 },
      { indice: 9, tipo: 'modulo', marca: 'X', modelo: null, potencia_w: null, potencia_kw: null },
    ] } }));
    const r = await identificarLinhas(linhas, c as never);
    expect(r).toEqual([{ tipo: 'inversor', marca: 'ZEVERSOLAR', modelo: 'EVER5000', potencia_kw: 5 }, {}]);
    const chamada = (c.messages.stream.mock.calls[0] as unknown as [Record<string, any>])[0];
    expect(chamada.output_config.effort).toBe('low');
    expect(JSON.stringify(chamada.messages)).not.toMatch(/valor|centavos|quantidade/);   // só texto das linhas: valores e quantidades nunca vão para a IA
  });
  it('IA que falha, é recusada, vem cortada ou fora do formato: null (quem chama segue com a reserva)', async () => {
    expect(await identificarLinhas(linhas, { messages: { stream: () => { throw new Error('rede'); } } } as never)).toBeNull();
    expect(await identificarLinhas(linhas, cliente(() => ({ stop_reason: 'refusal' })) as never)).toBeNull();
    expect(await identificarLinhas(linhas, cliente(() => ({ stop_reason: 'max_tokens' })) as never)).toBeNull();
    expect(await identificarLinhas(linhas, cliente(() => ({ stop_reason: 'end_turn', parsed_output: { itens: 'x' } })) as never)).toBeNull();
  });
});

describe('4) o recebedor do comprovante bate com o fornecedor só pelo que dá', () => {
  it('nome por palavras distintivas; CNPJ mascarado só pelos 4 últimos dígitos e só quando a compra traz CNPJ', () => {
    expect(recebedorBate('SHAKTISUN ENERGIA SOLAR LTDA', '', 'Shaktisun')).toBe(true);
    expect(recebedorBate('Outra Empresa', '', 'Shaktisun')).toBe(false);
    expect(recebedorBate('', '', 'Shaktisun')).toBe(false);
    expect(recebedorBate('Fulano', '***0190', 'Shaktisun 12.345.678/0001-90')).toBe(true);
    expect(recebedorBate('Shaktisun', '***1111', 'Shaktisun 12.345.678/0001-90')).toBe(false);
  });
});
