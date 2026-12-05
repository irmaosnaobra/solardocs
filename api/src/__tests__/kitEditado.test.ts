import { describe, it, expect } from 'vitest';
import { aplicarPatchKit, kitEfetivo, kitIgual, lerPatchKit, normalizarKit, faltaPotencia, type KitEditado } from '../services/gerador/kitEditado';
import { kitVendido } from '../services/gerador/relatorioFinal';
import { CATALOGO } from '../services/gerador/docsCliente';
import { itensDaEtapa, valorConfirmavel, confirmacaoValida, marcaDoValor, type EntradaItens, type PrivadoJornada } from '../services/gerador/jornadaSolar';

// Kit EDITADO da venda real (Jornada, etapa 1): validação do corpo, junção com o gravado, precedência no kit vendido e na confirmação.
// Dados inventados.

const PROPOSTA = { qtdPlacas: 14, modeloPlaca: 'Canadian CS7N', potPlaca: 590, qtdInversor: 1, inversor: 'Growatt 10K' };
const PLACAS = { qtd: 10, modelo: 'Jinko Tiger', potencia_w: 550 };
const INVERSOR = { qtd: 2, modelo: 'SAJ 5K' };

describe('lerPatchKit: o corpo do PUT /venda', () => {
  it('aceita placas e inversor válidos, a potência é opcional e `{}` é um pedido vazio', () => {
    expect(lerPatchKit({ placas: PLACAS, inversor: INVERSOR })).toEqual({ placas: PLACAS, inversor: INVERSOR });
    expect(lerPatchKit({ placas: { qtd: 10, modelo: '  Jinko Tiger  ' } })).toEqual({ placas: { qtd: 10, modelo: 'Jinko Tiger' } });
    expect(lerPatchKit({ placas: { qtd: 10, modelo: 'Jinko', potencia_w: null } })).toEqual({ placas: { qtd: 10, modelo: 'Jinko' } });
    expect(lerPatchKit({})).toEqual({});
  });
  it('`null` remove só aquele item', () => {
    expect(lerPatchKit({ placas: null })).toEqual({ placas: null });
    expect(lerPatchKit({ inversor: null, placas: PLACAS })).toEqual({ inversor: null, placas: PLACAS });
  });
  it('recusa quantidade fora de 1 a 9999, modelo vazio ou com mais de 120 letras, potência absurda e chave desconhecida', () => {
    const ruins: unknown[] = [
      { placas: { qtd: 0, modelo: 'x' } }, { placas: { qtd: 10000, modelo: 'x' } }, { placas: { qtd: 1.5, modelo: 'x' } }, { placas: { qtd: '10', modelo: 'x' } },
      { placas: { qtd: 10, modelo: '' } }, { placas: { qtd: 10, modelo: '   ' } }, { placas: { qtd: 10, modelo: 'x'.repeat(121) } }, { placas: { qtd: 10, modelo: 7 } },
      { placas: { qtd: 10, modelo: 'x', potencia_w: 0 } }, { placas: { qtd: 10, modelo: 'x', potencia_w: 2001 } }, { placas: { qtd: 10, modelo: 'x', potencia_w: 550.5 } },
      { inversor: { qtd: 0, modelo: 'x' } }, { inversor: { qtd: 1, modelo: '' } }, { inversor: { qtd: 1, modelo: 'x', potencia_w: 5 } },
      { placas: { qtd: 10, modelo: 'x', cor: 'azul' } }, { telhado: {} }, { placas: 'x' }, { placas: [] }, null, 'x', [], 7,
    ];
    for (const r of ruins) expect(lerPatchKit(r), JSON.stringify(r)).toBeNull();
    expect(lerPatchKit({ placas: { qtd: 9999, modelo: 'x'.repeat(120), potencia_w: 2000 } })).not.toBeNull();   // os limites valem
  });
});

describe('aplicarPatchKit e normalizarKit', () => {
  it('item ausente não mexe; `null` remove só aquele item; sem item sobrando a chave some', () => {
    const atual = { placas: PLACAS, inversor: INVERSOR };
    expect(aplicarPatchKit(atual, undefined)).toEqual(atual);
    expect(aplicarPatchKit(atual, {})).toEqual(atual);
    expect(aplicarPatchKit(atual, { placas: null })).toEqual({ inversor: INVERSOR });
    expect(aplicarPatchKit({ inversor: INVERSOR }, { inversor: null })).toBeUndefined();
    expect(aplicarPatchKit(undefined, { placas: PLACAS })).toEqual({ placas: PLACAS });
    expect(aplicarPatchKit(undefined, { placas: null })).toBeUndefined();
    expect(aplicarPatchKit(atual, { inversor: { qtd: 3, modelo: 'Fronius' } })).toEqual({ placas: PLACAS, inversor: { qtd: 3, modelo: 'Fronius' } });
  });
  it('lê o gravado descartando o inválido, com as chaves sempre na mesma ordem', () => {
    expect(normalizarKit({ inversor: INVERSOR, placas: { potencia_w: 550, modelo: 'Jinko Tiger', qtd: 10 } })).toEqual({ placas: PLACAS, inversor: INVERSOR });
    expect(Object.keys(normalizarKit({ inversor: INVERSOR, placas: PLACAS })!)).toEqual(['placas', 'inversor']);
    expect(Object.keys(normalizarKit({ placas: { potencia_w: 550, modelo: 'Jinko Tiger', qtd: 10 } })!.placas!)).toEqual(['qtd', 'modelo', 'potencia_w']);
    expect(normalizarKit({ placas: { qtd: 0, modelo: 'x' }, inversor: 'lixo' })).toBeUndefined();
    expect(normalizarKit(undefined)).toBeUndefined();
    expect(normalizarKit([])).toBeUndefined();
    expect(kitIgual(undefined, undefined)).toBe(true);
    expect(kitIgual({ placas: PLACAS }, undefined)).toBe(false);
  });
});

describe('kitVendido: a precedência item a item (kit editado > proposta completa > texto > proposta incompleta)', () => {
  const incompleta = { qtdPlacas: null, modeloPlaca: 'Canadian CS7N', potPlaca: 590, qtdInversor: null, inversor: 'Growatt 10K' };
  it('1. o kit editado vence a proposta completa, e `editado` lista os itens', () => {
    const k = kitVendido(PROPOSTA, 8.26, { placas: 'texto', inversor: 'texto' }, { placas: PLACAS, inversor: INVERSOR });
    expect(k).toEqual({ placas: '10 × Jinko Tiger 550 W', inversor: '2 × SAJ 5K', kwp: 5.5, faltando: [], manual: [], editado: ['placas', 'inversor'] });
  });
  it('2. sem edição, a proposta completa vence o texto', () => {
    const k = kitVendido(PROPOSTA, null, { placas: 'texto ignorado' }, undefined);
    expect(k).toEqual({ placas: '14 × Canadian CS7N 590 W', inversor: '1 × Growatt 10K', kwp: 8.26, faltando: [], manual: [], editado: [] });
  });
  it('3. sem edição e com proposta incompleta, vale o texto', () => {
    const k = kitVendido(incompleta, null, { placas: '14 x Canadian 590 W' });
    expect(k).toMatchObject({ placas: '14 x Canadian 590 W', manual: ['placas'], faltando: ['inversor'], editado: [] });
  });
  it('4. sem edição nem texto, sobra a proposta incompleta, só para mostrar, e o item entra em `faltando`', () => {
    const k = kitVendido(incompleta, null, null);
    expect(k).toMatchObject({ placas: 'Canadian CS7N 590 W', inversor: 'Growatt 10K', faltando: ['placas', 'inversor'], manual: [], editado: [] });
  });
  it('a edição de um item não mexe no outro (placas editadas, inversor da proposta) e vale até sem proposta', () => {
    const k = kitVendido(PROPOSTA, 8.5, null, { placas: PLACAS });
    expect(k).toMatchObject({ placas: '10 × Jinko Tiger 550 W', inversor: '1 × Growatt 10K', editado: ['placas'], faltando: [] });
    expect(kitVendido(null, null, null, { inversor: INVERSOR })).toMatchObject({ inversor: '2 × SAJ 5K', editado: ['inversor'], faltando: ['placas'] });
  });
  it('a potência que o modelo editado já traz não se repete; o kWp velho da proposta nunca vale com as placas editadas', () => {
    expect(kitVendido(PROPOSTA, 8.5, null, { placas: { qtd: 10, modelo: 'Canadian 550 W', potencia_w: 550 } }).placas).toBe('10 × Canadian 550 W');
    expect(kitVendido(PROPOSTA, 8.5, null, { placas: { qtd: 10, modelo: 'Outra Marca' } }).kwp).toBeNull();   // outro modelo sem potência: desconhecida
    expect(kitVendido(PROPOSTA, 8.5, null, { placas: { qtd: 10, modelo: 'Canadian CS7N' } }).kwp).toBe(5.9);   // mesmo modelo: a potência da proposta serve
    expect(kitVendido(PROPOSTA, 8.5, null, { inversor: INVERSOR }).kwp).toBe(8.5);   // só o inversor editado: o kWp segue o da proposta
  });
  it('kitEfetivo sem edição devolve o mesmo objeto', () => {
    expect(kitEfetivo(PROPOSTA, undefined)).toBe(PROPOSTA);
    expect(kitEfetivo(PROPOSTA, {})).toBe(PROPOSTA);
    expect(kitEfetivo(null, undefined)).toBeNull();
  });
});

describe('confirmação do kit enxerga o valor efetivo', () => {
  const venda = (kit?: KitEditado): PrivadoJornada => ({
    v: 1, cancelamento: null, descancelamentos: [], trazidas: [],
    venda: { valor_centavos: 1, pagamento: [], desconto_centavos: null, prazo_prometido: '', nota: '', kit_confirmado: false, combinado_por: 'x', combinado_em: '', editado: [], ...(kit ? { kit } : {}) },
  });
  const entrada = (privado: PrivadoJornada): EntradaItens => ({
    lig: { proposta: 'P1', venda: null, por: '', em: '' }, slots: new Set<string>(), cad: { v: 1, alteracoes: [], em: null, campos: {} } as never, privado,
    estado: null, equip: PROPOSTA, obra: null, homolog: null,
  } as unknown as EntradaItens);
  it('editar o kit muda o valor e a confirmação anterior deixa de valer; remover a edição volta ao da proposta', () => {
    const base = entrada(venda());
    const antes = valorConfirmavel('placas', base);
    expect(antes).toBe('14|Canadian CS7N|590');
    const marca = marcaDoValor('placas', antes);
    const comConf = (f: EntradaItens): EntradaItens => ({ ...f, estado: { etapas: { 1: { confirmados: { placas: { em: '2026-01-01T00:00:00.000Z', por: 'x', marca } } } } } } as unknown as EntradaItens);
    expect(confirmacaoValida('placas', comConf(base))).toBe(true);
    const editado = entrada(venda({ placas: PLACAS }));
    expect(valorConfirmavel('placas', editado)).toBe('editado|10|Jinko Tiger|550');
    expect(confirmacaoValida('placas', comConf(editado))).toBe(false);
    expect(confirmacaoValida('placas', comConf(entrada(venda())))).toBe(true);   // sem a edição, a confirmação antiga volta a bater
    // o inversor tem o seu próprio valor: editar as placas não invalida a confirmação do inversor
    expect(valorConfirmavel('inversor', editado)).toBe('1|Growatt 10K');
    expect(valorConfirmavel('inversor', entrada(venda({ inversor: INVERSOR })))).toBe('editado|2|SAJ 5K');
  });
  it('o item "Placas" da etapa 1 só fecha com a confirmação do valor editado', () => {
    const editado = entrada(venda({ placas: PLACAS }));
    const marca = marcaDoValor('placas', valorConfirmavel('placas', editado));
    const confirmado = { ...editado, estado: { etapas: { 1: { confirmados: { placas: { em: '2026-01-01T00:00:00.000Z', por: 'x', marca } } }, 2: { papeis: { contrato: null } } } } } as unknown as EntradaItens;
    expect(itensDaEtapa(1, confirmado).find((i) => i.chave === 'placas')!.feito).toBe(true);
    expect(itensDaEtapa(1, editado).find((i) => i.chave === 'placas')!.feito).toBe(false);
  });
});

describe('contrato_externo no catálogo e na etapa 1', () => {
  it('o catálogo da venda solar tem o slot logo depois do contrato assinado, com vários arquivos, opcional, aceitando o mesmo que o assinado', () => {
    const chaves = CATALOGO.vendasolar.map((i) => i.chave);
    expect(chaves.indexOf('contrato_externo')).toBe(chaves.indexOf('contrato_assinado') + 1);
    const ext = CATALOGO.vendasolar.find((i) => i.chave === 'contrato_externo')!;
    const ass = CATALOGO.vendasolar.find((i) => i.chave === 'contrato_assinado')!;
    expect(ext).toMatchObject({ rotulo: 'Contrato feito fora da plataforma', varios: true, obrigatorio: false, aceita: ass.aceita });
    expect(ext.etapa).toBe(ass.etapa);   // as duas sem etapa (são da etapa 1)
  });
  it('o item "Contrato gerado" da etapa 1 fecha com o contrato_externo anexado', () => {
    const sem = { lig: { proposta: null, venda: null, por: '', em: '' }, slots: new Set<string>(), cad: { v: 1, alteracoes: [], em: null, campos: {} }, privado: null, estado: null, equip: null, obra: null, homolog: null } as unknown as EntradaItens;
    const papel = (f: EntradaItens) => itensDaEtapa(1, f).find((i) => i.chave === 'papel_contrato')!.feito;
    expect(papel(sem)).toBe(false);
    expect(papel({ ...sem, slots: new Set(['contrato_externo']) })).toBe(true);
    expect(papel({ ...sem, slots: new Set(['procuracao']) })).toBe(false);
  });
});

describe('faltaPotencia: as placas editadas pedem a potência quando o kWp ficaria em branco', () => {
  it('modelo diferente da proposta (ou sem proposta, ou proposta sem potência) pede; o mesmo modelo com potência na proposta não; potência informada nunca pede', () => {
    expect(faltaPotencia({ qtd: 10, modelo: 'Jinko' }, PROPOSTA)).toBe(true);
    expect(faltaPotencia({ qtd: 10, modelo: 'Jinko' }, null)).toBe(true);
    expect(faltaPotencia({ qtd: 10, modelo: 'Canadian CS7N' }, PROPOSTA)).toBe(false);
    expect(faltaPotencia({ qtd: 10, modelo: 'Canadian CS7N' }, { ...PROPOSTA, potPlaca: null })).toBe(true);
    expect(faltaPotencia({ qtd: 10, modelo: 'canadian cs7n' }, PROPOSTA)).toBe(true);   // a mesma comparação exata do kitEfetivo
    expect(faltaPotencia({ qtd: 10, modelo: 'Jinko', potencia_w: 550 }, null)).toBe(false);
    expect(faltaPotencia(null, PROPOSTA)).toBe(false);
    expect(faltaPotencia(undefined, PROPOSTA)).toBe(false);
  });
});
