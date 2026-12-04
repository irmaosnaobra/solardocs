import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { itensDaEtapaObra, materialDaCompra, obraMaterializada, type CompraObra, type DocumentoCompra, type ItemCompra, type ObraPrivada } from '../services/gerador/jornadaObra';
import { obraPrivadaVazia, normalizarObraPrivada } from '../services/gerador/jornadaObraBanco';
import { AJUSTES_PADRAO, livroDaObra } from '../services/gerador/jornadaDinheiro';
import { anexarSemLeitura, aplicarDocumentoNaCompra, jaLido } from '../services/gerador/compraLeitura';
import { aplicarPortoes, itensDaCompra, portaoCompra } from '../services/gerador/obraPortoes';
import { documentoDoItem, semDocumento, statusDoKit, temDocumento, textoDoKit } from '../services/gerador/compraKit';
import { equipamentoFinal } from '../services/gerador/equipamentoFinal';
import { kitComprado, relatorioFinalHtml, type EntradaRelatorio } from '../services/gerador/relatorioFinal';
import { montarLinhaPlanilha } from '../services/gerador/backupContratoLinha';
import { letraDaChave } from '../services/gerador/colunasPlanilha';

// Orçamento, pedido ou NF em todo item comprado; fornecedor e documento no equipamento final, no relatório e na linha da planilha. Dados inventados.

const AGORA = '2026-12-03T12:00:00.000Z';
const item = (id: string, o: Partial<ItemCompra> = {}): ItemCompra => ({
  id, origem: 'manual', tipo: 'outro', descricao: id, quantidade: 1, unidade: 'un', marca: '', modelo: '', potencia_w: null, potencia_kw: null,
  garantia_fabricacao_anos: null, garantia_desempenho_anos: null, garantia_anos: null, compra_id: null, fornecedor: '', valor_centavos: null, data: null,
  etapa: 4, criado_por: 'thiago', criado_em: AGORA, comprado: false, orcado_centavos: null, lido_de: '', documento_id: '', serie: '', ...o,
});
const doc = (id: string, tipo: DocumentoCompra['tipo'], o: Partial<DocumentoCompra> = {}): DocumentoCompra => ({
  id, tipo, nome: `${id}.pdf`, sha256: id.padEnd(64, 'a'), path: `x/${id}.pdf`, fornecedor: 'Loja', numero: '', data: '2026-12-01', total_centavos: null, itens: 1,
  origem: 'ia', compra_id: null, em: AGORA, por: 'thiago', ...o,
});
const compra = (id: string, fornecedor: string, nota: CompraObra['nota'] = null): CompraObra =>
  ({ id, fornecedor, cidade: '', data: '2026-12-01', forma: '', nota_chega: 'anexada', nota });
const NOTA = { path: 'x/nf.xml', sha256: 'b'.repeat(64), numero: '1234', chave: '', nf_id: '' };
const kit = (o: Partial<ItemCompra> = {}): ItemCompra[] => [
  item('m', { tipo: 'modulo', comprado: true, quantidade: 10, potencia_w: 600, ...o }), item('i', { tipo: 'inversor', comprado: true, ...o }),
];

describe('o documento obrigatório do item comprado', () => {
  it('módulo e inversor comprados SEM documento não fecham o portão, e a pendência diz quais', () => {
    const p = obraPrivadaVazia();
    p.compra.itens = kit();
    expect(portaoCompra(p)).toBe(false);
    const s = statusDoKit(p.compra.itens, p.compra.documentos, p.compra.compras);
    expect(s.faltam).toEqual([]);
    expect(s.semDocumento.map((i) => i.id)).toEqual(['m', 'i']);
    expect(textoDoKit(s)).toBe('Falta orçamento, pedido ou NF em: m, i');
    expect(itensDaCompra(p)[0]).toMatchObject({ chave: 'kit', nivel: 'obrigatorio', feito: false, texto: 'Falta orçamento, pedido ou NF em: m, i' });
  });

  it('com orçamento, pedido ou NF ligado (pelo item ou pela compra dele) o portão fecha', () => {
    const p = obraPrivadaVazia();
    p.compra.documentos = [doc('d-orc', 'orcamento'), doc('d-ped', 'pedido', { compra_id: 'c-1' })];
    p.compra.compras = [compra('c-1', 'Loja A'), compra('c-2', 'Loja B', NOTA)];
    // orçamento ligado ao item (orçamento não tem compra)
    p.compra.itens = kit({ documento_id: 'd-orc' });
    expect(portaoCompra(p)).toBe(true);
    // pedido da compra do item
    p.compra.itens = kit({ compra_id: 'c-1' });
    expect(portaoCompra(p)).toBe(true);
    // NF anexada na compra do item
    p.compra.itens = kit({ compra_id: 'c-2' });
    expect(portaoCompra(p)).toBe(true);
    // documento que já saiu da lista dos 40 últimos: o id no item vale
    p.compra.itens = kit({ documento_id: 'd-antigo' });
    expect(portaoCompra(p)).toBe(true);
    // compra sem nota e sem pedido, item sem documento: não
    p.compra.itens = kit({ compra_id: 'c-1', documento_id: '' });
    p.compra.documentos = [];
    expect(portaoCompra(p)).toBe(false);
  });

  it('só um dos dois sem documento: a pendência cita só ele', () => {
    const p = obraPrivadaVazia();
    p.compra.itens = [item('m', { tipo: 'modulo', comprado: true, documento_id: 'd-1' }), item('i', { tipo: 'inversor', comprado: true, descricao: 'Inversor SAJ 6K' })];
    const s = statusDoKit(p.compra.itens, [], []);
    expect(s.completo).toBe(false);
    expect(textoDoKit(s)).toBe('Falta orçamento, pedido ou NF em: Inversor SAJ 6K');
  });

  it('a estrutura e o material elétrico comprados sem documento NÃO seguram o portão, só avisam (amarelo)', () => {
    const p = obraPrivadaVazia();
    p.compra.itens = [...kit({ documento_id: 'd-1' }), item('t', { tipo: 'estrutura', comprado: true }), item('e', { tipo: 'eletrico', comprado: true, documento_id: 'd-1' })];
    expect(portaoCompra(p)).toBe(true);
    const doc = itensDaCompra(p).find((i) => i.chave === 'documento');
    expect(doc).toMatchObject({ nivel: 'opcional', feito: false, texto: 'Falta orçamento, pedido ou NF em: t' });
    expect(semDocumento(p.compra.itens).map((i) => i.id)).toEqual(['t']);
  });

  it('dado antigo: a etapa 4 já concluída NÃO reabre por esta regra (aplicarPortoes só anda para a frente)', () => {
    const p: ObraPrivada = obraPrivadaVazia();
    p.compra.itens = kit();   // comprados, sem documento nenhum
    expect(portaoCompra(p)).toBe(false);
    const jo = obraMaterializada(7, 5, AGORA, AGORA);   // etapa 4 concluída por `leitura`, a 5 aberta
    const depois = aplicarPortoes(jo, { privada: p, docsIds: new Set(), slots: new Map() }, '2026-12-04T12:00:00.000Z', 'thiago');
    expect(depois.etapas[4].concluida_em).toBe(AGORA);
    expect(depois.etapas[5].aberta_em).toBe(AGORA);
    expect(depois).toBe(jo);   // nada mudou, nada a gravar
    // E uma etapa 4 ainda aberta não conclui sem o documento, mas conclui com ele.
    const aberta = obraMaterializada(7, 4, AGORA, AGORA);
    expect(aplicarPortoes(aberta, { privada: p, docsIds: new Set(), slots: new Map() }, AGORA, 'thiago').etapas[4].concluida_em).toBeNull();
    p.compra.itens = kit({ documento_id: 'd-1' });
    expect(aplicarPortoes(aberta, { privada: p, docsIds: new Set(), slots: new Map() }, AGORA, 'thiago').etapas[4].concluida_em).toBe(AGORA);
  });

  it('o fechamento (etapa 8) NÃO trava por falta de documento: vira aviso amarelo, e o aviso "compra sem NF" também não trava', () => {
    const p = obraPrivadaVazia();
    p.compra.compras = [compra('c-1', 'Loja A'), compra('c-2', 'Loja B', NOTA)];
    p.compra.itens = [item('m', { tipo: 'modulo', comprado: true, compra_id: 'c-1', fornecedor: 'Loja A' }), item('i', { tipo: 'inversor', comprado: true, compra_id: 'c-2', fornecedor: 'Loja B' })];
    const livro = livroDaObra({ lancamentos: [], ignoradas: 0, vendaCentavos: null, vendedor: 'x', regra: AJUSTES_PADRAO.comissoes.nilce, previsto: null, pendenciasDaObra: [], adm: true });
    const f = { jo: obraMaterializada(7, 8, AGORA, AGORA), privada: p, livro, slots: new Map<string, string[]>(), docsIds: new Set<string>() };
    const itens = itensDaEtapaObra(8, f);
    expect(itens.find((i) => i.chave === 'material')!.texto).not.toContain('Falta orçamento');
    const aviso = itens.find((i) => i.chave === 'documento')!;
    expect(aviso).toMatchObject({ nivel: 'opcional', feito: false, grupo: 'fechamento' });
    expect(aviso.texto).toContain('item sem orçamento, pedido ou NF: m');
    expect(aviso.texto).not.toContain(', i');   // o inversor tem a NF da compra dele
    const nf = itens.find((i) => i.chave === 'nf')!;
    expect(nf).toMatchObject({ nivel: 'opcional', feito: false, grupo: 'fechamento' });
    expect(nf.texto).toContain('compra sem NF (Loja A)');
    // Nenhum dos dois avisos entra na lista do que trava.
    expect(itens.filter((i) => !i.feito && i.nivel === 'obrigatorio').map((i) => i.chave)).not.toEqual(expect.arrayContaining(['documento']));
    expect(itens.filter((i) => ['documento', 'nf'].includes(i.chave)).every((i) => i.nivel === 'opcional')).toBe(true);
    // Com documento e NF em tudo, os avisos somem.
    p.compra.compras = [compra('c-1', 'Loja A', NOTA), compra('c-2', 'Loja B', NOTA)];
    expect(itensDaEtapaObra(8, f).some((i) => i.chave === 'nf' || i.chave === 'documento')).toBe(false);
  });

  it('materialDaCompra não conta documento: item comprado, com fornecedor, valor, data e compra paga, mas sem documento, já conta como com origem', () => {
    const p = obraPrivadaVazia();
    p.compra.compras = [compra('c-1', 'Loja A')];
    p.compra.itens = [item('m', { tipo: 'modulo', comprado: true, compra_id: 'c-1', fornecedor: 'Loja A', valor_centavos: 100_000, data: '2026-12-01' })];
    const pago = [{ valor_centavos: 100_000, apagado: false, obra: { grupo: 'custo', compra_id: 'c-1' } }] as never;
    expect(materialDaCompra(p, pago)).toEqual({ com_origem: 1, total: 1 });
  });
});

describe('arquivo anexado cuja leitura falhou conta como documento (sem itens)', () => {
  const arq = { nome: 'foto.jpg', sha256: 'c'.repeat(64), path: 'x/foto.jpg' };
  const ctx = { por: 'nilce', agora: AGORA, novoId: (p: string) => `${p}-1` };

  it('anexarSemLeitura guarda o arquivo (sem itens, tipo neutro) uma vez só, e o portão fecha', () => {
    const p = obraPrivadaVazia();
    p.compra.itens = kit();
    expect(portaoCompra(p)).toBe(false);
    const q = anexarSemLeitura(p, arq, ctx);
    expect(q.compra.documentos).toHaveLength(1);
    expect(q.compra.documentos[0]).toMatchObject({ tipo: 'orcamento', itens: 0, compra_id: null, sha256: arq.sha256 });
    expect(q.compra.itens).toEqual(p.compra.itens);   // nada inventado
    expect(portaoCompra(q)).toBe(true);
    expect(anexarSemLeitura(q, arq, ctx)).toBe(q);   // o mesmo arquivo não duplica
    expect(documentoDoItem(p.compra.itens[0], [], q.compra.documentos)).toBe('documento anexado');
    expect(jaLido(q, arq.sha256)).toBe(false);   // uma leitura boa do mesmo arquivo ainda pode acontecer
  });

  it('sem arquivo o portão continua pendente', () => {
    const p = obraPrivadaVazia();
    p.compra.itens = kit();
    expect(portaoCompra(p)).toBe(false);
  });
});

describe('teto dos documentos e documento lido com muitos itens', () => {
  const ctx = { por: 'nilce', agora: AGORA, novoId: (() => { let n = 0; return (p: string) => `${p}-${++n}`; })() };
  const sha = (n: number): string => n.toString(16).padStart(64, 'e');

  it('os anexos sem leitura têm teto próprio (40) e não expulsam documento lido', () => {
    let p = obraPrivadaVazia();
    p.compra.documentos = Array.from({ length: 40 }, (_, i) => doc(`lido${i}`, 'nota_fiscal', { sha256: sha(i), itens: 3 }));
    for (let i = 0; i < 45; i++) p = anexarSemLeitura(p, { nome: `f${i}.jpg`, sha256: sha(1000 + i), path: `x/${i}` }, ctx);
    expect(p.compra.documentos.filter((d) => d.itens > 0)).toHaveLength(40);   // nenhum lido saiu
    expect(p.compra.documentos.filter((d) => d.itens === 0)).toHaveLength(40);   // a lista de anexos não cresce sem limite
    expect(p.compra.documentos.filter((d) => d.itens === 0)[0].nome).toBe('f5.jpg');   // saem os anexos mais antigos
    // A normalização (leitura do JSON) aplica o mesmo teto.
    expect(normalizarObraPrivada(JSON.parse(JSON.stringify(p))).compra.documentos).toHaveLength(80);
  });

  it('IA com 250 itens: o documento grava com itens 200 (nunca 0), jaLido continua verdadeiro e sobrevive à normalização', () => {
    const itens = Array.from({ length: 250 }, (_, i) => ({ descricao: `Item ${i}`, quantidade: 1, unidade: 'un', valor_unitario_centavos: null, valor_total_centavos: null }));
    const dl = { tipo: 'nota_fiscal' as const, fornecedor: 'Loja', numero: '9', chave: null, data: '2026-12-01', total_centavos: null, origem: 'ia' as const, itens };
    const r = aplicarDocumentoNaCompra(obraPrivadaVazia(), dl, { nome: 'n.pdf', sha256: sha(7), path: 'x/n.pdf' }, { por: 'nilce', agora: AGORA, novoId: ctx.novoId });
    if ('repetido' in r) throw new Error('não era para repetir');
    expect(r.privada.compra.documentos[0].itens).toBe(200);
    expect(jaLido(r.privada, sha(7))).toBe(true);
    const volta = normalizarObraPrivada(JSON.parse(JSON.stringify({ ...r.privada, compra: { ...r.privada.compra, documentos: [{ ...r.privada.compra.documentos[0], itens: 250 }] } })));
    expect(volta.compra.documentos[0].itens).toBe(200);   // dado gravado fora do teto também não vira 0
    expect(jaLido(volta, sha(7))).toBe(true);
  });
});

describe('fornecedor e documento no equipamento final', () => {
  it('cada linha comprada leva o fornecedor (do item, ou o da compra) e o documento (NF primeiro, depois pedido, depois orçamento)', () => {
    const compras = [compra('c-1', 'Loja A', NOTA), compra('c-2', 'Loja B')];
    const docs = [doc('d-ped', 'pedido', { compra_id: 'c-2' }), doc('d-orc', 'orcamento')];
    const ef = equipamentoFinal([
      item('m', { tipo: 'modulo', comprado: true, compra_id: 'c-1', fornecedor: 'Loja A', quantidade: 10 }),
      item('i', { tipo: 'inversor', comprado: true, compra_id: 'c-2', fornecedor: '' }),
      item('t', { tipo: 'estrutura', comprado: true, documento_id: 'd-orc' }),
    ], null, docs, '', compras);
    expect(ef.modulos[0]).toMatchObject({ fornecedor: 'Loja A', documento: 'NF 1234', origem: 'compra' });
    expect(ef.inversores[0]).toMatchObject({ fornecedor: 'Loja B', documento: 'pedido' });
    expect(ef.estruturas[0]).toMatchObject({ fornecedor: '', documento: 'orçamento' });
    expect(documentoDoItem(item('x'), compras, docs)).toBe('');
    expect(temDocumento(item('x', { documento_id: 'd-1' }))).toBe(true);
  });

  it('a linha que ainda é da proposta não leva fornecedor nem documento', () => {
    const ef = equipamentoFinal([], { qtdPlacas: 10, modeloPlaca: 'Tsun', potPlaca: 600, qtdInversor: 1, inversor: 'SAJ 6K' });
    expect(ef.modulos[0]).toMatchObject({ origem: 'proposta', fornecedor: '', documento: '' });
  });
});

describe('relatório final: "Kit comprado" ao lado do "Kit vendido"', () => {
  const base = (o: Partial<EntradaRelatorio> = {}): EntradaRelatorio => ({
    cliente: 'Ana Souza', codigo: '#0061', emitidoEm: '2026-12-03T12:00:00.000Z', secoes: [],
    kit: { placas: '14 × Canadian CS7N 590 W', inversor: '1 × Growatt 10K', kwp: 8.26, faltando: [], manual: [], editado: [] },
    excedente: { tem: null, linhas: [] }, vistoria: [], documentos: [], fotos: [], larguraFoto: '31%', ...o,
  });
  const compraDeVerdade = (): ReturnType<typeof equipamentoFinal> => equipamentoFinal([
    item('m', { tipo: 'modulo', comprado: true, compra_id: 'c-1', fornecedor: 'Solar Centro', quantidade: 12, marca: 'Jinko', modelo: 'Tiger Neo', descricao: 'Módulo Jinko Tiger Neo', potencia_w: 620 }),
    item('i', { tipo: 'inversor', comprado: true, compra_id: 'c-2', fornecedor: 'Eletro Forte', quantidade: 1, marca: 'Deye', modelo: 'SUN-6K', descricao: 'Inversor Deye SUN-6K', potencia_kw: 6, documento_id: 'd-orc' }),
  ], { qtdPlacas: 14, modeloPlaca: 'Canadian CS7N 590 W', potPlaca: 590, qtdInversor: 1, inversor: 'Growatt 10K' }, [doc('d-orc', 'orcamento')], '', [compra('c-1', 'Solar Centro', NOTA), compra('c-2', 'Eletro Forte')]);

  it('com compra: mostra cada item com quantidade, potência, fornecedor e NF, e a linha "Diferente do contrato:"', () => {
    const k = kitComprado(compraDeVerdade());
    expect(k).not.toBeNull();
    const h = relatorioFinalHtml(base({ kitComprado: k }));
    expect(h).toContain('<h2>Kit vendido</h2>');
    expect(h).toContain('14 × Canadian CS7N 590 W');   // o vendido continua como estava
    expect(h).toContain('<h2>Kit comprado</h2>');
    expect(h).toContain('12 × Módulo Jinko Tiger Neo · 620 W\nFornecedor: Solar Centro · Documento: NF\u00a01234');   // duas linhas na célula, NF colada ao número
    expect(h).toContain('white-space:pre-line');
    expect(h).toContain('Fornecedor: Eletro Forte · Documento: orçamento');
    expect(h).toContain('Diferente do contrato</td>');
    expect(h).not.toContain('Diferente do contrato:');
    expect(h).toContain('placas: 12 no lugar de 14');
    expect(h.indexOf('Kit vendido')).toBeLessThan(h.indexOf('Kit comprado'));
  });

  it('sem compra o relatório sai como antes (sem a seção)', () => {
    expect(kitComprado(equipamentoFinal([], null))).toBeNull();
    expect(kitComprado(equipamentoFinal([item('m', { tipo: 'modulo', quantidade: 10 })], null))).toBeNull();   // só previsto
    expect(relatorioFinalHtml(base({ kitComprado: null }))).toBe(relatorioFinalHtml(base()));
    expect(relatorioFinalHtml(base())).not.toContain('Kit comprado');
  });

  it('o texto vai escapado e sem a linha de diferença quando nada mudou', () => {
    const ef = equipamentoFinal([item('m', { tipo: 'modulo', comprado: true, fornecedor: '<b>Loja</b>', quantidade: 14, descricao: 'Canadian CS7N 590 W', modelo: 'Canadian CS7N 590 W', potencia_w: 590 })],
      { qtdPlacas: 14, modeloPlaca: 'Canadian CS7N 590 W', potPlaca: 590, qtdInversor: null, inversor: '' });
    const h = relatorioFinalHtml(base({ kitComprado: kitComprado(ef) }));
    expect(h).toContain('&lt;b&gt;Loja&lt;/b&gt;');
    expect(h).not.toContain('<b>Loja');
    expect(h).not.toContain('Diferente do contrato:');
  });
});

describe('linha_planilha do manifesto: T, U, V, X e Z usam o equipamento final', () => {
  const card = { id: 1814, cliente_nome: 'Charley Souza', cliente_telefone: '34999990000', cidade: 'Araguari mg', vendedor_nome: 'Cristiano', created_by: 'x', status: 'fechou', created_at: '2026-11-20T10:00:00Z' };
  const PROPOSTA = {
    codigo: 'P123', vendido: true, valor_vendido: 14500, forma_pagamento: 'Pix', cliente_cidade: 'Uberlândia', cliente_uf: 'MG', qtd_placas: 6,
    inversor: 'SAJ 3K', qtd_inversor: 1, consultor_nome: 'Cristiano', tab: { mod: 'Tsun 600W', pot: 600 }, item: { n: 6 }, qtdInvDados: null, fase: 'monofasico',
  };
  const L = (c: Parameters<typeof montarLinhaPlanilha>[0]['compra']) =>
    montarLinhaPlanilha({ codigo: '#0067', card: card as never, cad: null, proposta: PROPOSTA as never, cartaoId: null, trello: null, compra: c });
  const col = (k: string): string => letraDaChave(k)!;
  const comprados = (itens: ItemCompra[]) => {
    const ef = equipamentoFinal(itens, null, [], '', []);
    return { modulos: ef.modulos, inversores: ef.inversores };
  };

  it('sem compra: a proposta, como sempre', () => {
    const l = L(null);
    expect(l).toMatchObject({ [col('qtd_placa')]: '6', [col('modelo_placa')]: 'Tsun 600W', [col('pot_placa')]: '600', [col('qtd_inversor')]: '1', [col('modelo_inversor')]: 'SAJ 3K' });
    expect(L(undefined)).toEqual(l);
  });

  it('com compra: vale o comprado (outra marca, outra quantidade, outra potência)', () => {
    const l = L(comprados([
      item('m', { tipo: 'modulo', comprado: true, quantidade: 8, marca: 'Jinko', modelo: 'Jinko Tiger 620W', potencia_w: 620 }),
      item('i', { tipo: 'inversor', comprado: true, quantidade: 2, marca: 'Deye', modelo: 'Deye SUN-5K' }),
    ]));
    expect(l).toMatchObject({ [col('qtd_placa')]: '8', [col('modelo_placa')]: 'Jinko 620W', [col('pot_placa')]: '620', [col('qtd_inversor')]: '2', [col('modelo_inversor')]: 'Deye 5K' });
  });

  it('só uma categoria comprada: a outra segue com a proposta', () => {
    const l = L(comprados([item('m', { tipo: 'modulo', comprado: true, quantidade: 8, marca: 'Jinko', modelo: 'Jinko Tiger 620W', potencia_w: 620 })]));
    expect(l).toMatchObject({ [col('modelo_placa')]: 'Jinko 620W', [col('qtd_inversor')]: '1', [col('modelo_inversor')]: 'SAJ 3K' });
    // o previsto da Compra (nasceu da proposta, não comprado) não sobrepõe nada
    expect(L(comprados([item('m', { tipo: 'modulo', origem: 'proposta', quantidade: 99, marca: 'Zzz', modelo: 'Zzz 1W' })]))).toEqual(L(null));
  });

  it('dois modelos de placa ou de inversor: U, V e Z ficam vazios; a quantidade soma', () => {
    const l = L(comprados([
      item('m1', { tipo: 'modulo', comprado: true, quantidade: 4, marca: 'Jinko', modelo: 'Jinko 620W', potencia_w: 620 }),
      item('m2', { tipo: 'modulo', comprado: true, quantidade: 4, marca: 'Tsun', modelo: 'Tsun 600W', potencia_w: 600 }),
      item('i1', { tipo: 'inversor', comprado: true, quantidade: 1, marca: 'Deye', modelo: 'Deye SUN-5K' }),
      item('i2', { tipo: 'inversor', comprado: true, quantidade: 1, marca: 'SAJ', modelo: 'SAJ R5-6K' }),
    ]));
    expect(l[col('qtd_placa')]).toBe('8');
    expect(l[col('qtd_inversor')]).toBe('2');
    for (const k of ['modelo_placa', 'pot_placa', 'modelo_inversor']) expect(l[col(k)], k).toBeUndefined();
  });

  it('o mesmo modelo em duas linhas soma a quantidade e mantém o modelo', () => {
    const l = L(comprados([
      item('m1', { tipo: 'modulo', comprado: true, quantidade: 4, marca: 'Jinko', modelo: 'Jinko 620W', potencia_w: 620 }),
      item('m2', { tipo: 'modulo', comprado: true, quantidade: 6, marca: 'Jinko', modelo: 'Jinko 620W', potencia_w: 620 }),
    ]));
    expect(l).toMatchObject({ [col('qtd_placa')]: '10', [col('modelo_placa')]: 'Jinko 620W', [col('pot_placa')]: '620' });
  });

  it('não escreve coluna nova: só T, U, V, X e Z mudam em relação à linha sem compra', () => {
    const sem = L(null);
    const com = L(comprados([
      item('m', { tipo: 'modulo', comprado: true, quantidade: 8, marca: 'Jinko', modelo: 'Jinko 620W', potencia_w: 620 }),
      item('i', { tipo: 'inversor', comprado: true, quantidade: 2, marca: 'Deye', modelo: 'Deye SUN-5K', fornecedor: 'Loja', documento_id: 'd-1' }),
    ]));
    const mudou = Object.keys({ ...sem, ...com }).filter((k) => sem[k] !== com[k]).sort();
    expect(mudou).toEqual([col('qtd_placa'), col('modelo_placa'), col('pot_placa'), col('qtd_inversor'), col('modelo_inversor')].sort());
    expect(Object.keys(com).every((k) => !['AU', 'AR', 'BE'].includes(k))).toBe(true);
  });
});

describe('Resumo da tela: fornecedor ao lado de cada item', () => {
  // `txtEq` mora dentro de `grupoVenda` (jornada.js): extrai a função e roda sozinha, como os outros testes de tela do gerador.
  const fonte = readFileSync(join(__dirname, '../../../dashboard/public/gerador/jornada.js'), 'utf8');
  const m = /function txtEq\(ls\) \{[\s\S]*?\r?\n    \}\r?\n/.exec(fonte);
  const txtEq = (ls: unknown): string => vm.runInNewContext(`${m![0]}; txtEq(ls)`, { ls, String });

  it('a função existe no jornada.js', () => { expect(m).not.toBeNull(); });
  it('mostra "· fornecedor" por item, ou uma vez só quando todos vêm do mesmo', () => {
    expect(txtEq([{ quantidade: 12, descricao: 'Módulo Jinko 620W', fornecedor: 'Solar Centro' }])).toBe('12 x Módulo Jinko 620W · Solar Centro');
    expect(txtEq([
      { quantidade: 6, descricao: 'Módulo A', fornecedor: 'Loja 1' }, { quantidade: 6, descricao: 'Módulo B', fornecedor: 'Loja 2' },
    ])).toBe('6 x Módulo A · Loja 1; 6 x Módulo B · Loja 2');
    expect(txtEq([
      { quantidade: 6, descricao: 'Módulo A', fornecedor: 'Loja 1' }, { quantidade: 6, descricao: 'Módulo B', fornecedor: 'Loja 1' },
    ])).toBe('6 x Módulo A; 6 x Módulo B · todos: Loja 1');
  });
  it('sem fornecedor sai como antes; lista vazia sai vazia', () => {
    expect(txtEq([{ quantidade: 1, descricao: 'Inversor SAJ 6K' }])).toBe('1 x Inversor SAJ 6K');
    expect(txtEq([])).toBe('');
    expect(txtEq(undefined)).toBe('');
  });
  it('o fornecedor entra no texto da tela por textContent (a função devolve texto, nunca HTML)', () => {
    expect(fonte).toContain("el('div', 'jor-rc-v' + (cls ? ' ' + cls : ''), valor)");   // o valor vai para `el`, que usa textContent
  });
});
