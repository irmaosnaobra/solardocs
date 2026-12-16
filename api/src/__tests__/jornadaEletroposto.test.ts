import { describe, it, expect } from 'vitest';
import {
  cronograma, etapaAtual, faltamDoPortao, garantia, itensDaEtapa, marcasDoCatalogo, parcelasStatus, prazoDaEtapa, situacaoDaObra, somarMeses,
  somarDiasUteis, totalACobrar, ITENS_SO_ADM, ETAPA_SO_ADM,
} from '../services/gerador/jornadaEletroposto';
import { receberParcela } from '../services/gerador/jornadaEletropostoRecebimento';
import { aplicarNaVenda, normalizarVenda } from '../services/gerador/jornadaEletropostoVenda';
import { ETAPAS_EP, TOTAL_ETAPAS, estadoNovo, vendaVazia, type EstadoEp, type VendaEp } from '../services/gerador/jornadaEletropostoTipos';

// As regras PURAS da jornada do eletroposto: portões, etapa atual, prazos com dias úteis e feriados, cronograma, parcelas por marco e garantia.
// Dados inventados. Relógio sempre passado de fora.

const AGORA = '2026-12-14T15:00:00.000Z';   // segunda-feira
const venda = (mut: (v: VendaEp) => void = () => undefined): VendaEp => {
  const v = vendaVazia();
  v.contratante = { razao_social: 'Posto Exemplo Ltda', cnpj: '11.222.333/0001-81', ie: 'Isento', sede: 'Rua A, 1, Uberlândia/MG', telefone: '(34) 99999-0001', email: 'a@b.com', representante: 'Fulano', cargo: 'Sócio' };
  v.local_obra = 'Rua B, 2, Uberlândia/MG';
  v.proposta_id = '202600551';
  v.escopo = { carregador_modelo: 'DC 80 kW', carregador_kw: 80, carregador_qtd: 1, fv_kwp: 9.3, carport_modulos: 12, padrao_a: 200, trafo: true, nexus: { ativo: true, pct: 10, repasse: 'mensal' } };
  v.valores = { total_centavos: 100_000_00, equipamento_centavos: 70_000_00, mao_obra_centavos: 30_000_00 };
  v.parcelas = [{ pct: 70, valor_centavos: 70_000_00, gatilho: 'emissao_nf' }, { pct: 15, valor_centavos: 15_000_00, gatilho: 'entrega_material' }, { pct: 15, valor_centavos: 15_000_00, gatilho: 'fim_obra' }];
  mut(v);
  return v;
};
const estado = (mut: (e: EstadoEp) => void = () => undefined): EstadoEp => { const e = estadoNovo('740', 'vendido', 'thiago', AGORA); mut(e); return e; };
const feita = (e: EstadoEp, n: number, em: string): void => { e.etapas[String(n)] = { concluida_em: em, por: 'diego' }; };
const marca = (e: EstadoEp, id: string, texto?: string): void => { e.checklist[id] = { feito_em: AGORA, por: 'diego', ...(texto ? { texto } : {}) }; };
const itens = (n: number, v: VendaEp, e: EstadoEp, slots: string[] = []) => itensDaEtapa(n, { venda: v, estado: e, slots: new Set(slots) });
const ids = (l: Array<{ id: string }>): string[] => l.map((i) => i.id);

describe('as 7 etapas', () => {
  it('são 7, na ordem, com nome, nome curto e "quem costuma" só como rótulo', () => {
    expect(ETAPAS_EP.map((e) => e.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(TOTAL_ETAPAS).toBe(7);
    expect(ETAPAS_EP.map((e) => e.nome)).toEqual(['Venda e documentos', 'Contrato e recibo', 'Projeto e homologação', 'Compra e materiais', 'Montagem', 'Entrega da obra', 'Ativação e pós-venda']);
    expect(ETAPAS_EP.map((e) => e.curto)).toEqual(['Venda', 'Contrato', 'Projeto', 'Materiais', 'Montagem', 'Entrega', 'Pós-venda']);
    expect(ETAPAS_EP.map((e) => e.quem_costuma)).toEqual(['Vendedor', 'Giovanna', 'Thiago', 'Thiago', 'Diego', 'Diego', 'Thiago']);
  });
  it('itens que existem em cada etapa (id e se travam o Concluir), com o escopo completo e a Cemig "ligada"', () => {
    const tudo = (n: number) => itens(n, venda(), estado((e) => marca(e, 'so_falta_cemig'))).map((i) => `${i.id}${i.opcional ? '?' : ''}`);
    expect(tudo(1)).toEqual(['proposta', 'contratante', 'local_obra', 'escopo_carregador', 'escopo_fv', 'escopo_carport', 'escopo_padrao', 'escopo_nexus', 'valores', 'parcelas',
      'documento_titular?', 'conta_luz?']);
    expect(tudo(2)).toEqual(['contrato_numero', 'contrato_assinado', 'nfe', 'nfse', 'comprovante_parcela1', 'dia_zero']);
    expect(tudo(3)).toEqual(['parecer_acesso', 'cemig_ja_liberada?', 'projeto?', 'art?']);
    expect(tudo(4)).toEqual(['pedido_compra', 'compra_carregador', 'compra_fv', 'compra_carport', 'compra_padrao', 'compra_trafo', 'fotos_material', 'registro_entrega_material']);
    expect(tudo(5)).toEqual(['diario_obra', 'carregador_instalado', 'fv_ligado']);
    expect(tudo(6)).toEqual(['teste_recarga', 'termo_entrega', 'termo_data', 'so_falta_cemig?']);
    expect(tudo(7)).toEqual(['cemig_ligada', 'nexus_ativa', 'repasse', 'conta_zerada']);
    expect(itens(8, venda(), estado())).toEqual([]);   // não existe etapa 8
  });
});

describe('portão da etapa 1 (Venda e documentos)', () => {
  it('venda vazia: falta tudo o que é dado', () => {
    const f = ids(faltamDoPortao(itens(1, vendaVazia(), estado())));
    expect(f).toEqual(expect.arrayContaining(['proposta', 'contratante', 'local_obra', 'escopo_carregador', 'escopo_fv', 'escopo_carport', 'escopo_padrao', 'valores', 'parcelas']));
    expect(f).not.toContain('escopo_nexus');   // NEXUS desligada: o item nem existe
  });
  it('venda completa: nada falta; "sem FV" e "sem carport" valem SÓ por 0 (null = falta; não há marca para isso)', () => {
    expect(faltamDoPortao(itens(1, venda(), estado()))).toEqual([]);
    const sem = venda((v) => { v.escopo.fv_kwp = null; v.escopo.carport_modulos = null; });
    expect(ids(faltamDoPortao(itens(1, sem, estado())))).toEqual(['escopo_fv', 'escopo_carport']);
    const zero = itens(1, venda((v) => { v.escopo.fv_kwp = 0; v.escopo.carport_modulos = 0; }), estado());
    expect(faltamDoPortao(zero)).toEqual([]);
    expect(zero.filter((i) => ['escopo_fv', 'escopo_carport'].includes(i.id)).map((i) => [i.id, i.feito, i.texto])).toEqual([
      ['escopo_fv', true, 'Potência da FV (kWp), ou sem FV'], ['escopo_carport', true, 'Carport (módulos), ou sem carport']]);
    // só um dos dois em 0: o outro continua faltando
    expect(ids(faltamDoPortao(itens(1, venda((v) => { v.escopo.fv_kwp = 0; v.escopo.carport_modulos = null; }), estado())))).toEqual(['escopo_carport']);
    expect(ids(faltamDoPortao(itens(1, venda((v) => { v.escopo.fv_kwp = null; v.escopo.carport_modulos = 0; }), estado())))).toEqual(['escopo_fv']);
    // as marcas antigas não existem mais
    expect(marcasDoCatalogo().has('sem_fv')).toBe(false);
    expect(marcasDoCatalogo().has('sem_carport')).toBe(false);
  });
  it('NEXUS ligada pede o percentual', () => {
    expect(ids(faltamDoPortao(itens(1, venda((v) => { v.escopo.nexus.pct = null; }), estado())))).toEqual(['escopo_nexus']);
  });
  it('total precisa ser equipamento + mão de obra; sem a divisão (venda antiga) o portão da venda nova não fecha', () => {
    expect(ids(faltamDoPortao(itens(1, venda((v) => { v.valores.mao_obra_centavos = 1; }), estado())))).toEqual(['valores']);
    expect(ids(faltamDoPortao(itens(1, venda((v) => { v.valores.equipamento_centavos = null; v.valores.mao_obra_centavos = null; }), estado())))).toEqual(['valores']);
  });
  it('parcelas precisam somar 100% (com gatilho válido)', () => {
    expect(ids(faltamDoPortao(itens(1, venda((v) => { v.parcelas[2].pct = 10; }), estado())))).toEqual(['parcelas']);
    expect(ids(faltamDoPortao(itens(1, venda((v) => { v.parcelas = []; }), estado())))).toEqual(['parcelas']);
  });
  it('documento do contratante e conta de luz são anexos OPCIONAIS: aparecem, mostram o que foi enviado e nunca travam o Concluir', () => {
    const sem = itens(1, venda(), estado());
    expect(sem.filter((i) => i.tipo === 'anexo').map((i) => [i.id, i.slot, i.opcional, i.feito, i.texto])).toEqual([
      ['documento_titular', 'documento_titular', true, false, 'Documento do contratante (CNH ou RG)'],
      ['conta_luz', 'conta_luz', true, false, 'Conta de luz do local'],
    ]);
    expect(faltamDoPortao(sem)).toEqual([]);   // venda completa e nenhum anexo: o portão fecha
    const com = itens(1, venda(), estado(), ['documento_titular', 'conta_luz']);
    expect(com.filter((i) => i.tipo === 'anexo').map((i) => i.feito)).toEqual([true, true]);
    // venda incompleta continua travando só pelos itens obrigatórios, nunca pelos anexos
    expect(ids(faltamDoPortao(itens(1, venda((v) => { v.parcelas = []; }), estado())))).toEqual(['parcelas']);
  });
  it('contratante aceita CNPJ ou CPF e diz o que falta', () => {
    expect(faltamDoPortao(itens(1, venda((v) => { v.contratante.cnpj = '529.982.247-25'; }), estado()))).toEqual([]);
    const f = faltamDoPortao(itens(1, venda((v) => { v.contratante.cnpj = '123'; v.contratante.email = ''; }), estado()));
    expect(f[0].texto).toContain('CNPJ ou CPF');
    expect(f[0].texto).toContain('e-mail');
  });
});

describe('portões das etapas 2 a 7', () => {
  it('etapa 2: contrato numerado, 4 anexos e o dia zero; o comprovante da 1ª parcela vira "recibo ou comprovante"', () => {
    expect(ids(faltamDoPortao(itens(2, venda(), estado())))).toEqual(['contrato_numero', 'contrato_assinado', 'nfe', 'nfse', 'comprovante_parcela1', 'dia_zero']);
    const e = estado((x) => { x.numero_contrato = 'CF-T-005/2026'; x.dia_zero = '2026-12-14'; });
    expect(faltamDoPortao(itens(2, venda(), e, ['contrato_assinado', 'nfe', 'nfse', 'comprovante_parcela1']))).toEqual([]);
    const lista = itens(2, venda(), e);
    expect(lista.filter((i) => i.tipo === 'anexo').map((i) => i.slot)).toEqual(['contrato_assinado', 'nfe', 'nfse', 'comprovante_parcela1']);
    expect(lista.find((i) => i.id === 'comprovante_parcela1')?.texto).toBe('Recibo ou comprovante da 1ª parcela');
  });
  it('etapa 3: parecer anexado OU "já liberado antes" com a referência (sem texto não vale); projeto e ART são opcionais', () => {
    expect(ids(faltamDoPortao(itens(3, venda(), estado())))).toEqual(['parecer_acesso']);
    expect(faltamDoPortao(itens(3, venda(), estado(), ['parecer_acesso']))).toEqual([]);
    expect(ids(faltamDoPortao(itens(3, venda(), estado((e) => marca(e, 'cemig_ja_liberada')))))).toEqual(['parecer_acesso']);
    expect(faltamDoPortao(itens(3, venda(), estado((e) => marca(e, 'cemig_ja_liberada', 'contrato 0001-H'))))).toEqual([]);
    const opc = itens(3, venda(), estado(), ['projeto']).filter((i) => i.opcional && i.tipo === 'anexo');
    expect(opc.map((i) => [i.id, i.slot, i.feito, i.texto])).toEqual([['projeto', 'projeto', true, 'Projeto de engenharia'], ['art', 'art', false, 'ART']]);
    expect(faltamDoPortao(itens(3, venda(), estado(), ['parecer_acesso']))).toEqual([]);   // sem projeto nem ART o portão fecha
  });
  it('etapa 4 (compra e materiais): só pede a compra do que o escopo tem e junta as fotos e o registro de entrega dos materiais', () => {
    expect(ids(itens(4, venda(), estado()))).toEqual(['pedido_compra', 'compra_carregador', 'compra_fv', 'compra_carport', 'compra_padrao', 'compra_trafo', 'fotos_material', 'registro_entrega_material']);
    const seco = venda((v) => { v.escopo.fv_kwp = 0; v.escopo.carport_modulos = null; v.escopo.padrao_a = null; v.escopo.trafo = false; });
    expect(ids(itens(4, seco, estado()))).toEqual(['pedido_compra', 'compra_carregador', 'fotos_material', 'registro_entrega_material']);
  });
  it('a fusão da 4 cobra os itens das duas etapas antigas: faltando só o lado "materiais" (ou só o lado "compra"), o portão não fecha', () => {
    const v = venda((x) => { x.escopo.fv_kwp = 0; x.escopo.carport_modulos = null; x.escopo.padrao_a = null; x.escopo.trafo = false; });
    expect(ids(faltamDoPortao(itens(4, v, estado())))).toEqual(['pedido_compra', 'compra_carregador', 'fotos_material', 'registro_entrega_material']);
    const soCompra = estado((e) => marca(e, 'compra_carregador'));
    expect(ids(faltamDoPortao(itens(4, v, soCompra, ['pedido_compra'])))).toEqual(['fotos_material', 'registro_entrega_material']);
    const soMateriais = estado((e) => marca(e, 'registro_entrega_material'));
    expect(ids(faltamDoPortao(itens(4, v, soMateriais, ['fotos_material'])))).toEqual(['pedido_compra', 'compra_carregador']);
    const tudo = estado((e) => { marca(e, 'compra_carregador'); marca(e, 'registro_entrega_material'); });
    expect(faltamDoPortao(itens(4, v, tudo, ['pedido_compra', 'fotos_material']))).toEqual([]);
  });
  it('etapa 5 (montagem)', () => {
    expect(ids(itens(5, venda(), estado()))).toEqual(['diario_obra', 'carregador_instalado', 'fv_ligado']);
    expect(ids(itens(5, venda((v) => { v.escopo.fv_kwp = 0; }), estado()))).toEqual(['diario_obra', 'carregador_instalado']);
    expect(itens(5, venda(), estado()).find((i) => i.id === 'diario_obra')?.slot).toBe('instalacao');
  });
  it('etapa 6 (entrega da obra): teste de recarga, termo e data; "só falta a Cemig ligar" (cláusula 5.5) dispensa o termo e a data', () => {
    expect(ids(faltamDoPortao(itens(6, venda(), estado())))).toEqual(['teste_recarga', 'termo_entrega', 'termo_data']);
    expect(ids(faltamDoPortao(itens(6, venda(), estado((e) => marca(e, 'so_falta_cemig')), ['teste_recarga'])))).toEqual([]);
    expect(ids(faltamDoPortao(itens(6, venda(), estado(), ['teste_recarga', 'termo_entrega'])))).toEqual(['termo_data']);
    expect(faltamDoPortao(itens(6, venda(), estado((e) => { e.termo_entrega_em = '2026-12-14'; }), ['teste_recarga', 'termo_entrega']))).toEqual([]);
  });
  it('etapa 7 (ativação e pós-venda): conta zerada sempre; NEXUS e repasse só com NEXUS; ligação da Cemig só se a 6 saiu pela marca', () => {
    expect(ids(faltamDoPortao(itens(7, venda(), estado())))).toEqual(['nexus_ativa', 'conta_zerada']);
    expect(ids(faltamDoPortao(itens(7, venda((v) => { v.escopo.nexus = { ativo: true, pct: 10, repasse: null }; }), estado())))).toEqual(['nexus_ativa', 'repasse', 'conta_zerada']);
    expect(ids(faltamDoPortao(itens(7, venda((v) => { v.escopo.nexus.ativo = false; }), estado())))).toEqual(['conta_zerada']);
    expect(ids(faltamDoPortao(itens(7, venda((v) => { v.escopo.nexus.ativo = false; }), estado((e) => marca(e, 'so_falta_cemig')))))).toEqual(['cemig_ligada', 'conta_zerada']);
  });
  it('só as duas marcas que são alternativa de um anexo trazem `alternativa_de`; o rótulo do contrato é "Contrato gerado"', () => {
    const comTudo = estado((e) => marca(e, 'so_falta_cemig'));
    const todos = [1, 2, 3, 4, 5, 6, 7].flatMap((n) => itens(n, venda(), comTudo));
    const com = todos.filter((i) => i.alternativa_de !== undefined).map((i) => [i.id, i.tipo, i.alternativa_de]);
    expect(com).toEqual([['cemig_ja_liberada', 'marca', 'parecer_acesso'], ['so_falta_cemig', 'marca', 'termo_entrega']]);
    expect(todos.filter((i) => i.id !== 'cemig_ja_liberada' && i.id !== 'so_falta_cemig').every((i) => !('alternativa_de' in i))).toBe(true);
    // o anexo que cada marca substitui existe na mesma etapa
    expect(itens(3, venda(), estado()).some((i) => i.id === 'parecer_acesso' && i.tipo === 'anexo')).toBe(true);
    expect(itens(6, venda(), estado()).some((i) => i.id === 'termo_entrega' && i.tipo === 'anexo')).toBe(true);
    expect(itens(2, venda(), estado()).find((i) => i.id === 'contrato_numero')?.texto).toBe('Contrato gerado');
  });
  it('o catálogo de marcas lista cada id com a sua etapa', () => {
    const m = marcasDoCatalogo();
    expect(m.get('so_falta_cemig')?.etapa).toBe(6);
    expect(m.get('cemig_ligada')?.etapa).toBe(7);
    expect(m.get('conta_zerada')?.etapa).toBe(7);
    expect(m.get('registro_entrega_material')?.etapa).toBe(4);
    expect(m.get('compra_carregador')?.etapa).toBe(4);
    expect(m.get('carregador_instalado')?.etapa).toBe(5);
    expect(m.get('cemig_ja_liberada')).toEqual({ etapa: 3, exige_texto: true });
    expect(m.has('contrato_assinado')).toBe(false);   // anexo não é marca
    expect(m.has('documento_titular')).toBe(false);
    expect([...m.values()].every((x) => x.etapa >= 1 && x.etapa <= TOTAL_ETAPAS)).toBe(true);
  });
});

describe('etapa atual', () => {
  it('é a primeira não concluída; nenhuma depois das 7', () => {
    const e = estado();
    expect(etapaAtual(e)).toBe(1);
    feita(e, 1, AGORA);
    expect(etapaAtual(e)).toBe(2);
    for (let n = 2; n <= 7; n++) feita(e, n, AGORA);
    expect(etapaAtual(e)).toBeNull();
  });
});

describe('dias úteis e prazos', () => {
  it('sexta-feira santa e o fim do ano não contam', () => {
    expect(somarDiasUteis('2026-04-01', 2)).toBe('2026-04-06');   // 02/04 (qui), 03/04 é Sexta-feira Santa, 06/04 (seg)
    expect(somarDiasUteis('2026-12-24', 1)).toBe('2026-12-28');   // 25/12 e o fim de semana
  });
  it('etapa 1: 2 dias úteis do vendido; etapa 3 nunca atrasa', () => {
    const e = estado();
    expect(prazoDaEtapa(1, venda(), e)).toBe('2026-12-16');
    expect(prazoDaEtapa(3, venda(), e)).toBeNull();
  });
  it('etapas 2, 6 e 7: desde a conclusão da anterior (5, 5 e 10 dias úteis)', () => {
    const e = estado();
    expect(prazoDaEtapa(2, venda(), e)).toBeNull();   // a 1 ainda aberta
    expect(prazoDaEtapa(6, venda(), e)).toBeNull();   // a 5 ainda aberta
    feita(e, 1, '2026-12-14T15:00:00.000Z');
    expect(prazoDaEtapa(2, venda(), e)).toBe('2026-12-21');
    feita(e, 5, '2026-12-14T15:00:00.000Z');
    expect(prazoDaEtapa(6, venda(), e)).toBe('2026-12-21');
    feita(e, 6, '2026-12-14T15:00:00.000Z');
    expect(prazoDaEtapa(7, venda(), e)).toBe('2026-12-29');   // 10 dias úteis: 15 a 18, 21 a 24 e 28 e 29 (25/12 fora)
  });
  it('etapas 4 e 5: dia zero + material (15) e dia zero + material + montagem (25); sem dia zero ou em dias corridos, sem prazo', () => {
    const e = estado((x) => { x.dia_zero = '2026-12-14'; });
    expect(prazoDaEtapa(4, venda(), e)).toBe('2027-01-06');
    expect(prazoDaEtapa(5, venda(), e)).toBe('2027-01-20');
    expect(prazoDaEtapa(4, venda(), estado())).toBeNull();
    expect(prazoDaEtapa(4, venda((v) => { v.prazos = { material_du: 5, montagem_du: 5 }; }), e)).toBe('2026-12-21');
    expect(prazoDaEtapa(4, venda((v) => { v.prazos = null; }), e)).toBeNull();
    expect(prazoDaEtapa(5, venda((v) => { v.prazos = null; }), e)).toBeNull();
  });
  it('situação: em dia, atrasada, esperando (não atrasa), cancelada e pós-venda', () => {
    const e = estado();
    expect(situacaoDaObra(venda(), e, '2026-12-16')).toMatchObject({ tipo: 'em_dia', vence: '2026-12-16' });
    expect(situacaoDaObra(venda(), e, '2026-12-17')).toMatchObject({ tipo: 'atrasada', dias_atraso: 1 });
    expect(situacaoDaObra(venda(), e, '2027-01-20').dias_atraso).toBeGreaterThan(5);
    const esp = estado((x) => { x.espera = { motivo: 'cliente', desde: AGORA, por: 'thiago' }; });
    expect(situacaoDaObra(venda(), esp, '2027-03-01').tipo).toBe('esperando');
    const can = estado((x) => { x.cancelada = { em: AGORA, por: 'thiago', motivo: 'desistiu' }; });
    expect(situacaoDaObra(venda(), can, '2027-03-01').tipo).toBe('cancelada');
    const fim = estado((x) => { for (let n = 1; n <= 7; n++) feita(x, n, AGORA); });
    expect(situacaoDaObra(venda(), fim, '2030-01-01').tipo).toBe('pos_venda');
  });
  it('etapa 3 e contrato em dias corridos nunca atrasam', () => {
    const e = estado((x) => { feita(x, 1, AGORA); feita(x, 2, AGORA); x.dia_zero = '2026-12-14'; });
    expect(situacaoDaObra(venda(), e, '2030-01-01')).toMatchObject({ tipo: 'em_dia', vence: null });
  });
});

describe('cronograma', () => {
  it('com dia zero: datas em dias úteis (material 15, montagem 16 a 25, termo 5 depois)', () => {
    const c = cronograma(venda(), estado((e) => { e.dia_zero = '2026-12-14'; }));
    expect(c).toEqual({ com_datas: true, dia_zero: '2026-12-14', material_ate: '2027-01-06', montagem_de: '2027-01-07', montagem_ate: '2027-01-20', termo_ate: '2027-01-27' });
  });
  it('sem dia zero: posições em dias úteis; com prazos editados usa os editados', () => {
    expect(cronograma(venda(), estado())).toEqual({ com_datas: false, dia_zero: null, material_ate: 'dia útil 15', montagem_de: 'dia útil 16', montagem_ate: 'dia útil 25', termo_ate: 'dia útil 30' });
    expect(cronograma(venda((v) => { v.prazos = { material_du: 20, montagem_du: 8 }; }), estado())?.montagem_ate).toBe('dia útil 28');
  });
  it('contrato antigo em dias corridos: sem cronograma', () => {
    expect(cronograma(venda((v) => { v.prazos = null; }), estado((e) => { e.dia_zero = '2026-12-14'; }))).toBeNull();
  });
});

describe('parcelas por marco (só calcula)', () => {
  const situ = (e: EstadoEp, v = venda()) => parcelasStatus(v, e).map((p) => p.situacao);
  it('emissão das notas vira a cobrar com a etapa 1 concluída; entrega do material com a 4 (compra e materiais); fim da obra com a 6 (entrega da obra), sem esperar a 7', () => {
    const e = estado();
    expect(situ(e)).toEqual(['futura', 'futura', 'futura']);
    feita(e, 1, AGORA);
    expect(situ(e)).toEqual(['a_cobrar', 'futura', 'futura']);
    for (let n = 2; n <= 3; n++) feita(e, n, AGORA);
    expect(situ(e)).toEqual(['a_cobrar', 'futura', 'futura']);   // a 4 ainda aberta: o material não foi entregue
    feita(e, 4, AGORA);
    expect(situ(e)).toEqual(['a_cobrar', 'a_cobrar', 'futura']);   // o gatilho da entrega do material dispara na 4
    feita(e, 5, AGORA);
    expect(situ(e)).toEqual(['a_cobrar', 'a_cobrar', 'futura']);   // montagem pronta ainda não é o fim da obra
    feita(e, 6, AGORA);
    expect(situ(e)).toEqual(['a_cobrar', 'a_cobrar', 'a_cobrar']);   // o gatilho do fim da obra dispara na 6, sem precisar da 7 (ativação)
    expect(etapaAtual(e)).toBe(7);
    expect(totalACobrar(parcelasStatus(venda(), e))).toBe(100_000_00);
  });
  it('obra CANCELADA: a parcela não recebida vira `cancelada` (nunca manda cobrar); a recebida continua `recebida`; sem cancelar nada muda', () => {
    const v = venda((x) => { x.parcelas[1].recebida_em = '2026-12-10'; });
    const e = estado();
    feita(e, 1, AGORA);
    expect(situ(e, v)).toEqual(['a_cobrar', 'recebida', 'futura']);   // obra ativa: igual a antes
    expect(totalACobrar(parcelasStatus(v, e))).toBe(70_000_00);
    e.cancelada = { em: AGORA, por: 'thiago', motivo: 'desistiu' };
    expect(situ(e, v)).toEqual(['cancelada', 'recebida', 'cancelada']);
    expect(totalACobrar(parcelasStatus(v, e))).toBe(0);
    for (let n = 2; n <= 6; n++) feita(e, n, AGORA);   // mesmo com todos os marcos, nada a cobrar
    expect(situ(e, v)).toEqual(['cancelada', 'recebida', 'cancelada']);
  });
  it('os rótulos do parecer e do termo não repetem a alternativa (ela vem por `alternativa_de`)', () => {
    expect(itens(3, venda(), estado()).find((i) => i.id === 'parecer_acesso')?.texto).toBe('Parecer de acesso da Cemig');
    expect(itens(6, venda(), estado()).find((i) => i.id === 'termo_entrega')?.texto).toBe('Termo de entrega assinado');
  });
  it('receberParcela: valor previsto 0 sem valor informado é recusado (valor_invalido); com valor positivo vale', () => {
    const v = venda((x) => { x.parcelas[0].valor_centavos = 0; });
    expect(receberParcela(v, 0, '2026-12-14', null)).toEqual({ ok: false, recusa: 'valor_invalido' });
    expect(receberParcela(v, 0, '2026-12-14', 0)).toEqual({ ok: false, recusa: 'valor_invalido' });
    expect(receberParcela(v, 0, '2026-12-14', -5)).toEqual({ ok: false, recusa: 'valor_invalido' });
    expect(receberParcela(v, 0, '2026-12-14', 100)).toMatchObject({ ok: true });
    expect(receberParcela(v, 1, '2026-12-14', null)).toMatchObject({ ok: true });   // parcela de valor positivo, sem valor informado
  });
  it('o item e a etapa que dependem do recebimento são os mesmos que o servidor esconde de quem não é ADM', () => {
    expect(ITENS_SO_ADM).toEqual(['conta_zerada']);
    expect(marcasDoCatalogo().get('conta_zerada')?.etapa).toBe(ETAPA_SO_ADM);
  });
  it('a assinatura se comporta como a emissão das notas (contrato antigo: 10% na assinatura)', () => {
    const v = venda((x) => { x.parcelas = [{ pct: 10, valor_centavos: 10_000_00, gatilho: 'assinatura' }, { pct: 60, valor_centavos: 60_000_00, gatilho: 'emissao_nf' }, { pct: 30, valor_centavos: 30_000_00, gatilho: 'fim_obra' }]; });
    const e = estado();
    expect(situ(e, v)).toEqual(['futura', 'futura', 'futura']);
    feita(e, 1, AGORA);
    expect(situ(e, v)).toEqual(['a_cobrar', 'a_cobrar', 'futura']);
    expect(totalACobrar(parcelasStatus(v, e))).toBe(70_000_00);
  });
});

describe('garantia', () => {
  it('24 meses depois do termo de entrega', () => {
    expect(garantia(estado((e) => { e.termo_entrega_em = '2027-02-10'; }))).toEqual({ inicio: '2027-02-10', vence_em: '2029-02-10', meses: 24 });
    expect(garantia(estado()).vence_em).toBeNull();
  });
  it('etapa 6 (entrega da obra) concluída pela marca (sem data do termo): vale o dia da conclusão', () => {
    const e = estado((x) => { feita(x, 6, '2027-03-05T15:00:00.000Z'); });
    expect(garantia(e)).toMatchObject({ inicio: '2027-03-05', vence_em: '2029-03-05' });
  });
  it('não passa do fim do mês', () => {
    expect(somarMeses('2026-02-28', 24)).toBe('2028-02-28');
    expect(somarMeses('2024-02-29', 12)).toBe('2025-02-28');
  });
});

describe('a venda (validação do PUT)', () => {
  it('aceita seção parcial e mantém o resto; deriva o valor das parcelas pelo total', () => {
    const r = aplicarNaVenda(venda(), { valores: { total_centavos: 200_000_00, equipamento_centavos: 150_000_00, mao_obra_centavos: 50_000_00 } });
    expect(r.ok && r.venda.parcelas.map((p) => p.valor_centavos)).toEqual([140_000_00, 30_000_00, 30_000_00]);
    expect(r.ok && r.venda.contratante.razao_social).toBe('Posto Exemplo Ltda');
    const p = aplicarNaVenda(null, { valores: { total_centavos: 1000 }, parcelas: [{ pct: 50, gatilho: 'assinatura' }, { pct: 50, gatilho: 'fim_obra' }] });
    expect(p.ok && p.venda.parcelas.map((x) => x.valor_centavos)).toEqual([500, 500]);
  });
  it('recusa tipo errado, gatilho desconhecido e corpo que não é objeto', () => {
    for (const corpo of [{ local_obra: 5 }, { escopo: { fv_kwp: 'x' } }, { escopo: { trafo: 'sim' } }, { valores: { total_centavos: 1.5 } }, { parcelas: [{ pct: 50, gatilho: 'nunca' }] },
      { escopo: { nexus: { repasse: 'diario' } } }, { prazos: { material_du: 0 } }, { co_contratante: 'x' }, 'texto', [1], { uf: 'MGX' }]) {
      expect(aplicarNaVenda(null, corpo).ok, JSON.stringify(corpo)).toBe(false);
    }
  });
  it('contrato antigo: prazos nulo, divisão por nota nula e co-contratante', () => {
    const r = aplicarNaVenda(null, { prazos: null, valores: { total_centavos: 5000, equipamento_centavos: null, mao_obra_centavos: null }, co_contratante: { nome: 'Maria', cpf: '529.982.247-25' } });
    expect(r.ok && r.venda).toMatchObject({ prazos: null, valores: { total_centavos: 5000, equipamento_centavos: null, mao_obra_centavos: null }, co_contratante: { nome: 'Maria', cpf: '529.982.247-25' } });
  });
  it('lido do bucket: o que não vale vira a venda vazia, sem lançar', () => {
    expect(normalizarVenda({ escopo: { fv_kwp: 'x' } })).toEqual(vendaVazia());
    expect(normalizarVenda(null)).toEqual(vendaVazia());
  });
});
