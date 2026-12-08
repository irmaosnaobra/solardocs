import { describe, it, expect } from 'vitest';
import { pendenciasDaObra, somaItens, type ItemCompra, type ContratoObra, type ObraPrivada } from '../services/gerador/jornadaObra';
import { normalizarObraPrivada, obraPrivadaVazia } from '../services/gerador/jornadaObraBanco';
import { categoriaObra, type LancamentoObra } from '../services/gerador/jornadaDinheiro';
import { aplicarDocumentoNaCompra, type DocLido } from '../services/gerador/compraLeitura';
import { absorverLinhaKit, mesmoFornecedor } from '../services/gerador/compraLinhaKit';
import { ehLinhaKit, marcaParecida, tipoDaDescricao } from '../services/gerador/compraTexto';
import { equipamentoFinal, itensParaTermo } from '../services/gerador/equipamentoFinal';
import { avisosDoBook } from '../services/gerador/termoGarantia';
import { limparNota, type NotaBruta } from '../services/gerador/notaLeitura';
import { repartirCentavos } from '../services/gerador/repartirCentavos';
import { statusDaLogistica } from '../services/gerador/obraPortoes';

// A nota que vem com UMA linha de kit ("GERADOR FOTOVOLTAICO 3,10 kWp") confirma o orçamento do mesmo fornecedor. Caso real: SHAKTISUN (valores do caso; o resto inventado).

const AGORA = '2026-12-07T12:00:00.000Z';
let n = 0;
const ctx = () => ({ por: 'thiago', agora: AGORA, novoId: (p: string) => `${p}-${++n}` });
const lido = (o: Partial<DocLido>): DocLido => ({ tipo: 'orcamento', fornecedor: 'SHAKTISUN ENERGIA SOLAR LTDA', numero: '', chave: null, data: '2026-11-30', total_centavos: null, itens: [], origem: 'ia', ...o });
const arq = (k: string) => ({ nome: `${k}.pdf`, sha256: k.padEnd(64, 'a'), path: `x/${k}.pdf` });
const linha = (descricao: string, quantidade: number, total: number | null) => ({ descricao, quantidade, unidade: 'un', valor_unitario_centavos: null, valor_total_centavos: total });
const aplicar = (p: ObraPrivada, d: DocLido, k: string) => {
  const r = aplicarDocumentoNaCompra(p, d, arq(k), ctx());
  if ('repetido' in r) throw new Error('repetido');
  return r;
};

const ORCAMENTO = lido({
  tipo: 'orcamento', numero: 'PV-20261130-164134-UKJ3', total_centavos: 631_275,
  itens: [linha('Módulo Era 620W', 5, 400_000), linha('Inversor SOLAX 1,875K', 2, 150_000), linha('Kit Pratyc Estrutura FibroMadeira (430)', 2, 81_275)],
});
const NOTA = (o: Partial<DocLido> = {}) => lido({
  tipo: 'nota_fiscal', numero: '000979', total_centavos: 631_275, data: '2026-12-02',
  itens: [linha('GERADOR FOTOVOLTAICO 3,10 kWp - FIBROCIMENTO', 1, 664_500)], ...o,
});
const comOrcamento = (marcarComprado = false): ObraPrivada => {
  const p = aplicar(obraPrivadaVazia(), ORCAMENTO, 'orc').privada;
  if (marcarComprado) p.compra.itens = p.compra.itens.map((i) => ({ ...i, comprado: true }));   // a equipe marcou à mão antes de a nota chegar
  return p;
};
const lanc = (compra: string, valor: number): LancamentoObra => {
  const cat = categoriaObra('saida', 'material')!;
  return {
    id: `lan-${++n}`, card_id: 7, tipo: 'saida', categoria: 'material', valor_centavos: valor, data: '2026-12-03', forma: 'pix', descricao: '', contraparte: '', id_transacao: '',
    arquivo: { path: 'fin/7/x.pdf', nome: 'x', tipo: 'application/pdf', tamanho: 1, sha256: 'a'.repeat(64) }, origem: 'manual', lido_pela_ia: null, criado_por: 'thiago', criado_em: AGORA,
    alteracoes: [], apagado: false, apagado_por: '', apagado_em: '', motivo_apagado: '',
    obra: { v: 1, etapa: 4, grupo: cat.grupo, conferencia: 'bateu', estorno_de: null, motivo_estorno: '', devolucao: false, comissao: null, compra_id: compra, carga_id: null }, sig: 'x',
  };
};
const contrato = (o: Partial<ContratoObra> = {}): ContratoObra => ({
  gerado_em: AGORA, por: 'giovanna', fonte: 'gerado', versao_garantia: '2', garantia_modulos_anos: '', garantia_inversor_anos: '', garantia_instalacao_anos: '1',
  garantia_instalacao_unidade: 'anos', garantia_resposta_dias: '2', empresa_nome: '', empresa_cnpj: '', empresa_telefone: '', cliente_nome: '', cliente_doc: '', cliente_tipo: 'fisica',
  endereco_instalacao: '', cidade: '', uf: '', kwp: '', quantidade_modulos: '5', marca_modulos: '', quantidade_inversores: '2', marca_inversor: 'SOLAX 1,875K', ...o,
} as ContratoObra);
const item = (o: Partial<ItemCompra>): ItemCompra => ({
  id: 'i', origem: 'manual', tipo: 'inversor', descricao: 'x', quantidade: 1, unidade: 'un', marca: '', modelo: '', potencia_w: null, potencia_kw: null, garantia_fabricacao_anos: null,
  garantia_desempenho_anos: null, garantia_anos: null, compra_id: null, fornecedor: '', valor_centavos: null, data: null, etapa: 4, criado_por: 'thiago', criado_em: AGORA, comprado: true,
  orcado_centavos: null, lido_de: '', documento_id: '', serie: '', ...o,
});
const placas = (p: ObraPrivada) => equipamentoFinal(p.compra.itens, null, p.compra.documentos, '', p.compra.compras).qtd_modulos;
const avisos = (p: ObraPrivada) => avisosDoBook(contrato(), itensParaTermo(p.compra.itens, p.compra.documentos));
const soma = (p: ObraPrivada) => p.compra.itens.reduce((s, i) => s + (i.valor_centavos ?? 0), 0);

describe('1) a linha de sistema inteiro não é placa; peça continua peça', () => {
  it('só "N kWp" ou "gerador" fotovoltaico/solar, e nunca com nome de peça', () => {
    for (const d of ['GERADOR FOTOVOLTAICO 3,10 kWp - FIBROCIMENTO', 'KIT FOTOVOLTAICO 5,5 KWP', 'GERADOR SOLAR 4,4kWp', 'Gerador fotovoltaico 6 kWp']) {
      expect(ehLinhaKit(d), d).toBe(true);
      expect(tipoDaDescricao(d), d).toBe('outro');
    }
  });
  it('os 7 exemplos de peça voltam ao tipo de antes (não são linha-kit)', () => {
    const antes: Array<[string, ReturnType<typeof tipoDaDescricao>]> = [
      ['KIT STRING BOX SOLAR', 'eletrico'], ['Kit aterramento fotovoltaico', 'modulo'], ['Kit parafusos para placa solar', 'modulo'], ['Kit fusível solar', 'eletrico'],
      ['Kit quadro de proteção CA solar', 'eletrico'], ['KIT SOLAR TELHA CERÂMICA', 'outro'], ['Sistema de monitoramento solar', 'outro'],
    ];
    for (const [d, tipo] of antes) {
      expect(ehLinhaKit(d), d).toBe(false);
      expect(tipoDaDescricao(d), d).toBe(tipo);
    }
    expect(tipoDaDescricao('Módulo fotovoltaico 620W')).toBe('modulo');
    expect(tipoDaDescricao('Placa fotovoltaica 550W')).toBe('modulo');
    expect(tipoDaDescricao('Kit Pratyc Estrutura FibroMadeira (430)')).toBe('estrutura');
    expect(tipoDaDescricao('Inversor SOLAX 1,875K')).toBe('inversor');
    expect(ehLinhaKit('Inversor 5 kWp')).toBe(false);
    expect(ehLinhaKit('Módulo 550W 2,2 kWp')).toBe(false);
  });
});

describe('2/3) a nota-kit confirma UM orçamento do mesmo fornecedor', () => {
  it('nenhum item novo; os 3 itens comprados na compra da nota; placas = 5; sem avisos; a pagar zera', () => {
    const r = aplicar(comOrcamento(), NOTA(), 'nf');
    const p = r.privada;
    expect(r.resumo).toMatchObject({ novos: 0, atualizados: 3, marcados_comprados: 3 });
    expect(p.compra.itens).toHaveLength(3);
    const compraId = r.resumo.compra_id!;
    expect(p.compra.itens.every((i) => i.comprado && i.compra_id === compraId && i.documento_id === r.resumo.documento_id)).toBe(true);
    expect(soma(p)).toBe(631_275);
    expect(placas(p)).toBe(5);
    expect(avisos(p)).toEqual([]);
    expect(pendenciasDaObra(p, [lanc(compraId, 631_275)]).filter((x) => x.tipo === 'compra')).toEqual([]);
  });

  it('o caso real: itens do orçamento já marcados à mão (comprado, sem compra) também são absorvidos; a mesma nota de novo não muda nada', () => {
    const p0 = comOrcamento(true);
    expect(p0.compra.itens.every((i) => i.comprado && i.compra_id === null)).toBe(true);
    const r = aplicar(p0, NOTA(), 'nf');
    expect(r.resumo).toMatchObject({ novos: 0 });
    expect(r.privada.compra.itens.every((i) => i.compra_id === r.resumo.compra_id)).toBe(true);
    expect(soma(r.privada)).toBe(631_275);
    expect(aplicarDocumentoNaCompra(r.privada, NOTA(), arq('nf'), ctx())).toEqual({ repetido: true });
    // a função pura também é idempotente: depois de absorver, nada mais é pendente
    const alvo = { fornecedor: 'SHAKTISUN', compraId: 'c-x', documentoId: 'd-x', data: null, totalCentavos: 631_275, outrasCentavos: 0, valorLinhaKitCentavos: 664_500 };
    expect(absorverLinhaKit(r.privada.compra.itens, r.privada.compra.documentos, alvo).absorvidos).toBe(0);
  });

  it('a repartição fecha no centavo: pelo orçado quando todos têm, pela quantidade quando não', () => {
    const r = aplicar(comOrcamento(), NOTA({ total_centavos: 600_001 }), 'nf2');
    expect(soma(r.privada)).toBe(600_001);
    // sem orçado: pela quantidade (5 : 2 : 2 de 90.001 centavos)
    const its = [5, 2, 2].map((q, k) => item({ id: `q${k}`, quantidade: q, comprado: false, origem: 'arquivo', documento_id: 'd-o', fornecedor: 'Shaktisun' }));
    const docs = [{ id: 'd-o', tipo: 'orcamento' as const, nome: 'o', sha256: 'a', path: 'x', fornecedor: 'Shaktisun', numero: '', data: null, total_centavos: null, itens: 3, origem: 'ia' as const, compra_id: null, em: AGORA, por: 't' }];
    const ab = absorverLinhaKit(its, docs, { fornecedor: 'Shaktisun', compraId: 'c', documentoId: 'd-n', data: null, totalCentavos: 90_001, outrasCentavos: 0, valorLinhaKitCentavos: 1 });
    expect(ab.itens.map((i) => i.valor_centavos).reduce((s, v) => (s ?? 0) + (v ?? 0), 0)).toBe(90_001);
    expect(ab.itens[0].valor_centavos).toBeGreaterThan(ab.itens[1].valor_centavos as number);
    expect(repartirCentavos(100, [1, 1, 1]).reduce((s, v) => s + v, 0)).toBe(100);
  });

  it('nota com linha-kit E outras linhas: a base é o total menos as outras; a outra linha entra como item', () => {
    const r = aplicar(comOrcamento(), NOTA({ total_centavos: 651_275, itens: [linha('GERADOR FOTOVOLTAICO 3,10 kWp', 1, 631_275), linha('Frete', 1, 20_000)] }), 'nf');
    expect(r.resumo.novos).toBe(1);
    expect(r.privada.compra.itens.filter((i) => i.descricao !== 'Frete').reduce((s, i) => s + (i.valor_centavos ?? 0), 0)).toBe(631_275);
  });

  it('dois orçamentos do mesmo fornecedor: só o de total igual é absorvido; a 2ª nota (cabos) casa com o 2º orçamento e não duplica', () => {
    const ORC2 = lido({ tipo: 'orcamento', numero: 'PV-2', total_centavos: 120_000, itens: [linha('Cabo solar 6 mm preto', 100, 80_000), linha('Conector MC4', 10, 40_000)] });
    const p0 = aplicar(aplicar(obraPrivadaVazia(), ORC2, 'orc2').privada, ORCAMENTO, 'orc1').privada;   // o de cabos veio primeiro
    expect(p0.compra.itens).toHaveLength(5);
    const r1 = aplicar(p0, NOTA(), 'nf1');
    const kit = r1.privada.compra.itens.filter((i) => i.compra_id === r1.resumo.compra_id);
    expect(kit.map((i) => i.descricao).sort()).toEqual(['Inversor SOLAX 1,875K', 'Kit Pratyc Estrutura FibroMadeira (430)', 'Módulo Era 620W']);
    expect(r1.privada.compra.itens.filter((i) => !i.compra_id)).toHaveLength(2);   // os cabos seguem só orçados
    const r2 = aplicar(r1.privada, lido({ tipo: 'nota_fiscal', numero: '1001', total_centavos: 120_000, itens: [linha('Cabo solar 6 mm preto', 100, 80_000), linha('Conector MC4', 10, 40_000)] }), 'nf2');
    expect(r2.resumo.novos).toBe(0);
    expect(r2.privada.compra.itens).toHaveLength(5);
    expect(r2.privada.compra.itens.filter((i) => i.compra_id === r2.resumo.compra_id)).toHaveLength(2);
    // total que bate com o 2º orçamento: absorve o de cabos, não o do kit
    const r3 = aplicar(p0, NOTA({ total_centavos: 120_000, itens: [linha('GERADOR FOTOVOLTAICO 3,10 kWp', 1, 120_000)] }), 'nf3');
    expect(r3.privada.compra.itens.filter((i) => i.compra_id === r3.resumo.compra_id).map((i) => i.descricao).sort()).toEqual(['Cabo solar 6 mm preto', 'Conector MC4']);
    // dois orçamentos e nenhum bate: não absorve; a linha-kit entra como item 'outro'
    const r4 = aplicar(p0, NOTA({ total_centavos: 999_999, itens: [linha('GERADOR FOTOVOLTAICO 3,10 kWp', 1, 999_999)] }), 'nf4');
    expect(r4.resumo.novos).toBe(1);
    expect(r4.privada.compra.itens.find((i) => /GERADOR/.test(i.descricao))?.tipo).toBe('outro');
  });

  it('outro fornecedor, ou sem orçamento: a linha-kit entra como item que não conta placa', () => {
    const r = aplicar(comOrcamento(), NOTA({ fornecedor: 'Casa do Eletricista' }), 'nf3');
    expect(r.resumo).toMatchObject({ novos: 1, atualizados: 0 });
    expect(r.privada.compra.itens.filter((i) => !i.comprado)).toHaveLength(3);
    const s = aplicar(obraPrivadaVazia(), NOTA(), 'nf4');
    expect(s.privada.compra.itens[0]).toMatchObject({ tipo: 'outro', comprado: true, valor_centavos: 664_500, potencia_w: null });
    expect(placas(s.privada)).toBeNull();
    expect(avisos(s.privada)).toEqual([]);
  });
});

describe('PDF por IA: as linhas fecham no total do documento', () => {
  it('linha bruta 664500 e total 631275: a linha vira 631275', () => {
    const b = { eh_documento: true, tipo: 'nota_fiscal', emitente: 'Shaktisun', cnpj_emitente: '', numero: '000979', data: '2026-12-02', chave_acesso: '', valor_total: 6312.75, confianca: 'alta',
      itens: [{ descricao: 'GERADOR FOTOVOLTAICO 3,10 kWp - FIBROCIMENTO', quantidade: 1, unidade: 'un', valor_unitario: 6645, valor_total: 6645 }] } as unknown as NotaBruta;
    const l = limparNota(b, '2026-12-07');
    expect(l.nota.valor_total_centavos).toBe(631_275);
    expect(l.nota.itens[0].valor_total_centavos).toBe(631_275);
  });
  it('várias linhas: proporcional e fecha no centavo; sem total ou com linha sem valor, não mexe', () => {
    const mk = (total: number | null, vs: Array<number | null>) => limparNota({ eh_documento: true, tipo: 'nota_fiscal', emitente: 'x', valor_total: total, confianca: 'alta',
      itens: vs.map((v, k) => ({ descricao: `i${k}`, quantidade: 1, unidade: 'un', valor_unitario: v, valor_total: v })) } as unknown as NotaBruta, '2026-12-07').nota;
    const a = mk(100, [30, 30, 40].map((x) => x * 1.1));
    expect(a.itens.reduce((s, i) => s + (i.valor_total_centavos ?? 0), 0)).toBe(10_000);
    expect(mk(null, [10, 20]).itens.map((i) => i.valor_total_centavos)).toEqual([1000, 2000]);
    expect(mk(100, [10, null]).itens.map((i) => i.valor_total_centavos)).toEqual([1000, null]);
  });
});

describe('4) o mesmo fornecedor', () => {
  it('CNPJ decide quando os dois têm; senão, palavras distintivas', () => {
    expect(mesmoFornecedor('Shaktisun 12.345.678/0001-90', 'Outro Nome 12345678000190')).toBe(true);
    expect(mesmoFornecedor('Shaktisun 12.345.678/0001-90', 'Shaktisun 98.765.432/0001-10')).toBe(false);
    expect(mesmoFornecedor('SHAKTISUN IMPORTACAO E DISTRIBUICAO LTDA', 'Shaktisun')).toBe(true);
    expect(mesmoFornecedor('SHAKTI SUN LTDA', 'SHAKTISUN')).toBe(true);
    expect(mesmoFornecedor('WEG', 'WEG S.A.')).toBe(true);
    expect(mesmoFornecedor('Solar Comércio de Equipamentos', 'Minas Solar Comércio de Equipamentos')).toBe(false);
    expect(mesmoFornecedor('Loja A', 'Loja B')).toBe(false);
    expect(mesmoFornecedor('', 'Loja A')).toBe(false);
  });
});

describe('6) um comparador de marca só, sem número', () => {
  it('iguais e diferentes', () => {
    for (const [a, b] of [['Solax', 'SOLAX 1,875K'], ['SAJ', 'SAJ R5-3K'], ['JA Solar', 'JA SOLAR JAM72S30'], ['Canadian', 'Canadian Solar']]) expect(marcaParecida(a, b), `${a} x ${b}`).toBe(true);
    for (const [a, b] of [['Risen 550W', 'Jinko 550W'], ['SAJ', 'Growatt'], ['', 'SAJ']]) expect(marcaParecida(a, b), `${a} x ${b}`).toBe(false);
  });
  it('no aviso do Book: Solax x SOLAX 1,875K sem aviso; SAJ x Growatt com o prefixo novo', () => {
    // O contrato diz 2 inversores (quantidade_inversores): com 2 no item não há aviso de quantidade, que passou a existir em 07/12/2026.
    expect(avisosDoBook(contrato(), [item({ tipo: 'inversor', marca: 'Solax', quantidade: 2 })])).toEqual([]);
    expect(avisosDoBook(contrato({ marca_inversor: 'Growatt' }), [item({ tipo: 'inversor', marca: 'SAJ', quantidade: 2 })]))
      .toEqual(['Vale o comprado, não o contrato: a marca do inversor é SAJ e o contrato diz Growatt.']);
  });
});

describe('7) a cura da obra já gravada', () => {
  // O caso real reconstruído: orçamento com os 3 itens marcados à mão (sem compra) e a nota lida como placa, na compra, com o pagamento lançado.
  const gravada = (): ObraPrivada => {
    const p = comOrcamento(true);
    const orc = p.compra.documentos[0];
    p.compra.compras = [{ id: 'c-1', fornecedor: 'SHAKTISUN ENERGIA SOLAR LTDA', cidade: '', data: '2026-12-02', forma: '', nota_chega: 'anexada', nota: { path: 'x/nf.pdf', sha256: 'b'.repeat(64), numero: '000979', chave: '', nf_id: '' } }];
    p.compra.documentos = [orc, { ...orc, id: 'd-nf', tipo: 'nota_fiscal', numero: '000979', sha256: 'c'.repeat(64), total_centavos: 631_275, itens: 1, compra_id: 'c-1' }];
    p.compra.itens.push(item({ id: 'i-kit', origem: 'arquivo', tipo: 'modulo', descricao: 'GERADOR FOTOVOLTAICO 3,10 kWp - FIBROCIMENTO', quantidade: 1, compra_id: 'c-1', fornecedor: 'SHAKTISUN ENERGIA SOLAR LTDA',
      valor_centavos: 664_500, documento_id: 'd-nf', data: '2026-12-02' }));
    return p;
  };
  it('3 itens na compra da nota, soma 631275, placas 5, sem aviso, a pagar 0, e a seção compra não dá 409', () => {
    const antes = gravada();
    expect(placas(antes)).toBe(6);   // o erro de hoje: "são 6 placas"
    const p = normalizarObraPrivada(antes);
    expect(p.compra.itens).toHaveLength(3);
    expect(p.compra.itens.every((i) => i.compra_id === 'c-1' && i.documento_id === 'd-nf' && i.comprado)).toBe(true);
    expect(soma(p)).toBe(631_275);
    expect(placas(p)).toBe(5);
    expect(avisos(p)).toEqual([]);
    const ls = [lanc('c-1', 631_275)];
    expect(pendenciasDaObra(p, ls).filter((x) => x.tipo === 'compra')).toEqual([]);
    // salvar a seção compra: a rota normaliza e recusa se a soma dos itens < pago; aqui soma = pago, então passa
    const salvo = normalizarObraPrivada({ ...p, compra: { itens: p.compra.itens, compras: p.compra.compras, documentos: p.compra.documentos } });
    expect(somaItens(salvo, 'c-1')).toBeGreaterThanOrEqual(631_275);
  });
  it('é idempotente e determinística (rodar duas vezes = o mesmo) e não mexe fora da Compra', () => {
    const a = normalizarObraPrivada(gravada());
    const b = normalizarObraPrivada(a);
    expect(b).toEqual(a);
    expect({ ...a, compra: null }).toEqual({ ...normalizarObraPrivada({ ...gravada(), compra: gravada().compra }), compra: null });
  });
  it('sem orçamento para absorver, só troca o tipo para outro (e não vira placa)', () => {
    const p = obraPrivadaVazia();
    p.compra.compras = [{ id: 'c-1', fornecedor: 'Shaktisun', cidade: '', data: null, forma: '', nota_chega: 'anexada', nota: null }];
    p.compra.itens = [item({ id: 'i-k', origem: 'arquivo', tipo: 'modulo', descricao: 'GERADOR FOTOVOLTAICO 3,10 kWp', compra_id: 'c-1', valor_centavos: 664_500 })];
    const c = normalizarObraPrivada(p);
    expect(c.compra.itens).toHaveLength(1);
    expect(c.compra.itens[0].tipo).toBe('outro');
    expect(normalizarObraPrivada(c)).toEqual(c);
  });
});

describe('cura: a Logística, as travas e a leitura do PDF', () => {
  const carga = (itens: string[]) => ({
    id: 'cg-1', nome: 'Carga 1', itens, saida: { lugar: '', em: '' }, chegada: { lugar: '', destino: 'obra' as const, em: '' },
    transporte: { empresa: '', motorista: '', cpf: '', placa: '', carro: '' }, compras: [], recebido_por: { nome: '', cpf: '', assinatura_id: '' },
    conferencia: { itens_ok: itens, foto_id: '' }, fotos: [], avaria: { tem: false, descricao: '', foto_id: '', o_que_fazer: '', resolvida: false }, frete: { valor_centavos: null, forma: '' }, documentos: [],
  });
  const obraComKitNaCarga = (): ObraPrivada => {
    const p = comOrcamento(true);
    const orc = p.compra.documentos[0];
    p.compra.compras = [{ id: 'c-1', fornecedor: 'SHAKTISUN ENERGIA SOLAR LTDA', cidade: '', data: '2026-12-02', forma: '', nota_chega: 'anexada', nota: null }];
    p.compra.documentos = [orc, { ...orc, id: 'd-nf', tipo: 'nota_fiscal', numero: '000979', sha256: 'c'.repeat(64), total_centavos: 631_275, itens: 1, compra_id: 'c-1' }];
    p.compra.itens.push(item({ id: 'i-kit', origem: 'arquivo', tipo: 'modulo', descricao: 'GERADOR FOTOVOLTAICO 3,10 kWp - FIBROCIMENTO', quantidade: 1, compra_id: 'c-1', valor_centavos: 664_500, documento_id: 'd-nf' }));
    p.logistica.cargas = [carga(['i-kit'])];
    return p;
  };
  it('a linha-kit numa carga: depois da cura a carga leva os itens absorvidos e kitNasCargas continua verdadeiro', () => {
    const antes = obraComKitNaCarga();
    const p = normalizarObraPrivada(antes);
    const ids = p.compra.itens.map((i) => i.id).sort();
    expect(ids).toHaveLength(3);
    expect(p.logistica.cargas[0].itens.slice().sort()).toEqual(ids);
    expect(p.logistica.cargas[0].itens).not.toContain('i-kit');
    expect(p.logistica.cargas[0].conferencia.itens_ok.slice().sort()).toEqual(ids);
    expect(statusDaLogistica(p, () => true).kitNasCargas).toBe(true);
    expect(normalizarObraPrivada(p)).toEqual(p);   // idempotente
    // item que já estava na carga junto com a linha-kit não duplica
    const dup = obraComKitNaCarga();
    dup.logistica.cargas = [carga(['i-kit', dup.compra.itens[0].id])];
    const d = normalizarObraPrivada(dup);
    expect(d.logistica.cargas[0].itens).toHaveLength(3);
    expect(new Set(d.logistica.cargas[0].itens).size).toBe(3);
  });
  it('a trava da cura: só item lido de documento e de quantidade 1', () => {
    const manual = obraComKitNaCarga();
    manual.compra.itens = manual.compra.itens.map((i) => (i.id === 'i-kit' ? { ...i, origem: 'manual' as const } : i));
    expect(normalizarObraPrivada(manual).compra.itens).toHaveLength(4);
    expect(normalizarObraPrivada(manual).compra.itens.find((i) => i.id === 'i-kit')?.tipo).toBe('modulo');
    const duas = obraComKitNaCarga();
    duas.compra.itens = duas.compra.itens.map((i) => (i.id === 'i-kit' ? { ...i, quantidade: 2 } : i));
    expect(normalizarObraPrivada(duas).compra.itens).toHaveLength(4);
  });
  it('kWp: 3,10 é sistema inteiro; 0,58 (uma placa) não', () => {
    expect(ehLinhaKit('GERADOR FOTOVOLTAICO 3,10 kWp')).toBe(true);
    expect(ehLinhaKit('KIT FOTOVOLTAICO 1 kWp')).toBe(true);
    expect(ehLinhaKit('JINKO TIGER NEO 0,58 kWp')).toBe(false);
    expect(tipoDaDescricao('JINKO TIGER NEO 0,58 kWp')).toBe('outro');
  });
  it('o PDF só reconcilia para baixo, até 15%', () => {
    const mk = (total: number, vs: number[]) => limparNota({ eh_documento: true, tipo: 'nota_fiscal', emitente: 'x', valor_total: total, confianca: 'alta',
      itens: vs.map((v, k) => ({ descricao: `i${k}`, quantidade: 1, unidade: 'un', valor_unitario: v, valor_total: v })) } as unknown as NotaBruta, '2026-12-07').nota.itens.map((i) => i.valor_total_centavos);
    expect(mk(6312.75, [6645])).toEqual([631_275]);
    expect(mk(3000, [4000, 2000])).toEqual([400_000, 200_000]);   // desconto de 50%: não mexe
    expect(mk(9500, [5000, 3000])).toEqual([500_000, 300_000]);   // total maior: não mexe
  });
});
