import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';

// Backup da pasta #CONTRATO, parte 2: `linha_planilha` (letra da planilha -> texto), `trello` (estágio) e o filtro `?codigos=`.
// Trello e bancos simulados pelas dependências injetadas (nada sai para a rede). Dados inventados.

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabaseGerador', () => ({ geradorComServiceKey: false, supabaseGerador: {} }));
vi.mock('../utils/supabase', () => ({ supabase: {} }));

import { mountBackupContrato, codigosDoFiltro, valorDoFiltro } from '../routes/geradorBackupContrato';
import { montarManifesto, type DepsBackup } from '../services/gerador/backupContrato';
import { regrasDoTrello, norm, valorBR, dataBR, origemDaPlanilha, type DepsTrello, type MovimentoTrello, type AnexoTrello } from '../services/gerador/backupContratoLinha';
import { CABECALHO_PLANILHA, letraDaColuna, letraDaChave } from '../services/gerador/colunasPlanilha';

const TOKEN = 'tok-de-teste-com-mais-de-trinta-e-dois-caracteres-ok';
const ROTA = '/gerador/backup-contrato/manifesto';
const com = (t: string) => ({ Authorization: `Bearer ${t}` });

/** Id de card do Trello (24 hexadecimais) que carrega a data de criação, como o do Trello de verdade. */
const idEm = (iso: string, resto = '0'): string => Math.floor(Date.parse(iso) / 1000).toString(16).padStart(8, '0') + resto.repeat(16);
const ID_67 = idEm('2026-11-17T15:00:00Z', 'a');
const ID_68 = idEm('2026-11-20T15:00:00Z', 'b');
const ID_ANTIGO = idEm('2026-09-01T15:00:00Z', 'c');   // antes do corte de 22/10/2026: não é confiável sozinho

const PROPOSTA_LINHA = {
  codigo: 'P123', vendido: true, valor_vendido: 14500, forma_pagamento: 'Pix', cliente_cidade: 'Uberlândia', cliente_uf: 'MG', qtd_placas: 6,
  inversor: 'SAJ 3K', qtd_inversor: 1, consultor_nome: 'Cristiano', tab: { mod: 'Tsun 600W', pot: 600 }, item: { n: 6 }, qtdInvDados: null, fase: 'monofasico',
};

type Cenario = { idList?: string | null; etiquetas?: string[]; acoes?: MovimentoTrello[]; anexos?: AnexoTrello[] };
function trelloFake(c: Cenario = {}, sobre: Partial<DepsTrello> = {}): DepsTrello & { chamadas: { quadro: number; cartao: string[] } } {
  const chamadas = { quadro: 0, cartao: [] as string[] };
  return {
    chamadas,
    ativo: () => true,
    cartaoDoRegistro: async () => null,
    quadro: async () => { chamadas.quadro++; return new Map([['L-ART', 'PAGAR ART'], ['L-MONT', 'Montagem'], ['L-LIB', 'Vistoria Liberada - Dez']]); },
    cartao: async (id) => { chamadas.cartao.push(id); return { idList: c.idList === undefined ? 'L-MONT' : c.idList, etiquetas: c.etiquetas ?? [] }; },
    acoes: async () => c.acoes ?? [],
    anexos: async () => c.anexos ?? [],
    ...sobre,
  };
}

function deps(trello: DepsTrello, sobre: Partial<DepsBackup> = {}): DepsBackup {
  const reg67 = { codigo: '#0067', card: 1814, por: 'Thiago', em: '2026-11-30T15:00:00.000Z', origem: 'novo' };
  const reg68 = { codigo: '#0068', card: 1900, por: 'Thiago', em: '2026-12-01T15:00:00.000Z', origem: 'novo' };
  return {
    registros: async () => [reg68, reg67] as never,
    cards: async () => new Map([[1814, { id: 1814, cliente_nome: 'Charley Souza', cliente_telefone: '34999990000', cidade: 'Araguari mg', vendedor_nome: 'Cristiano', created_by: 'x', status: 'fechou', created_at: '2026-11-20T10:00:00Z' }]]),
    ligacoes: async () => new Map([[1814, { proposta: 'P123', venda: '#0067', por: 'gerador', em: '2026-11-30T15:00:01.000Z', trello_card: ID_67 }]]),
    gestaoCliente: async () => new Map(),
    gestaoGerador: async () => new Map(),
    propostas: async () => new Map(),
    propostasLinha: async () => new Map([['P123', PROPOSTA_LINHA]]) as never,
    origens: async () => new Map([[1814, 'Solar Tráfego']]),
    cadastro: async (card) => ({
      v: 1, alteracoes: [], em: null,
      campos: card === 1814 ? {
        nome: { valor: 'Charley Souza', por: '', em: '', fonte: 'manual' },
        telefone: { valor: '(34) 98888-7777', por: '', em: '', fonte: 'manual' },
        endereco_ponto: { valor: 'Rua das Flores 10, Uberlândia/MG', por: '', em: '', fonte: 'manual' },
      } : {},
    }) as never,
    docs: async () => ({ arquivos: [], alteracoes: [], apagados: [] }),
    rotulos: async () => ({ v: 1, rotulos: {}, tipos: {}, em: '' }),
    dossie: async () => [],
    assinarFichas: async () => new Map(),
    assinarDossie: async () => null,
    trello,
    ...sobre,
  };
}
const mov = (de: string | null, para: string | null, em: string): MovimentoTrello => ({ de, para, em });
const cliente = async (t: DepsTrello, sobre: Partial<DepsBackup> = {}) => (await montarManifesto(deps(t, sobre))).clientes.find((c) => c.codigo === '0067')!;

let logs: string[];
beforeEach(() => {
  process.env.BACKUP_CONTRATO_TOKEN = TOKEN;
  logs = [];
  for (const m of ['log', 'error', 'warn', 'info'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')); });
});
afterEach(() => { delete process.env.BACKUP_CONTRATO_TOKEN; vi.restoreAllMocks(); });

describe('letras da planilha', () => {
  it('letraDaColuna: A, Z, AA, AN, BJ', () => {
    expect([0, 1, 25, 26, 27, 39, 61].map(letraDaColuna)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'AN', 'BJ']);
    expect(CABECALHO_PLANILHA).toHaveLength(62);
  });
  it('chave -> letra do catálogo do /gerador, na planilha CONTRATOS FECHADOS', () => {
    const esperado: Record<string, string> = {
      codigo: 'A', cliente: 'B', homologacao: 'C', valor_venda: 'F', forma_pagto: 'G', sistema_liberado: 'J', contato: 'L', endereco: 'M', cidade: 'N', uf: 'O',
      qtd_placa: 'T', modelo_placa: 'U', pot_placa: 'V', qtd_inversor: 'X', modelo_voltagem_inversor: 'Y', modelo_inversor: 'Z', contrato_coop: 'AE',
      tempo_contrato_coop: 'AF', cadastro_trello: 'AH', pagto_art: 'AI', valor_art: 'AJ', parecer_acesso: 'AK', pedido_vistoria: 'AL',
      liberacao_vistoria: 'AM', engenheiro: 'AN', excedentes: 'AO', concessionaria: 'AP',
    };
    for (const [k, l] of Object.entries(esperado)) expect(letraDaChave(k), k).toBe(l);
    expect(letraDaChave('nao_existe')).toBeNull();
  });
});

describe('regras do Trello', () => {
  const t = (p: Partial<{ lista: string | null; etiquetas: string[]; movimentos: MovimentoTrello[]; anexos: AnexoTrello[] }>) =>
    regrasDoTrello({ lista: 'Montagem', etiquetas: [], movimentos: [], anexos: [], ...p });

  it('J pelo estágio: "VISTORIA LIBERADA - [mês]" (sem acento e caixa) é Liberado; outra lista, Não liberado; lista desconhecida, nada', () => {
    expect(t({ lista: 'Vistoria Liberada - Dez' }).sistema_liberado).toBe('Liberado');
    expect(t({ lista: '  vistória   liberada - nov ' }).sistema_liberado).toBe('Liberado');
    expect(t({ lista: 'Montagem' }).sistema_liberado).toBe('Não liberado');
    expect(t({ lista: 'PAGAR ART' }).sistema_liberado).toBe('Não liberado');
    expect(t({ lista: null }).sistema_liberado).toBeUndefined();
    expect(norm('  Vistória   Liberada ')).toBe('VISTORIA LIBERADA');
  });

  it('AI = quando saiu de PAGAR ART (dia de Brasília); AJ = R$ 108,39 quando já passou do ART', () => {
    const r = t({ movimentos: [mov('Pagar  ART', 'Montagem', '2026-11-05T02:00:00Z')] });   // 23h do dia 04 em Brasília
    expect(r.pagto_art).toBe('04/11/2026');
    expect(r.valor_art).toBe('R$ 108,39');
    // Ainda em PAGAR ART: nem AI nem AJ.
    const ainda = t({ lista: 'PAGAR ART', movimentos: [mov(null, 'PAGAR ART', '2026-11-01T12:00:00Z')] });
    expect(ainda.pagto_art).toBeUndefined();
    expect(ainda.valor_art).toBeUndefined();
    // Saiu duas vezes (voltou e saiu): vale a última saída.
    const duas = t({ movimentos: [mov('PAGAR ART', 'Montagem', '2026-11-02T12:00:00Z'), mov('Montagem', 'PAGAR ART', '2026-11-03T12:00:00Z'), mov('PAGAR ART', 'Montagem', '2026-11-06T12:00:00Z')] });
    expect(duas.pagto_art).toBe('06/11/2026');
  });

  it('AK: anexo "Comunicado de Parecer de Acesso" (o mais recente); sem ele, a última entrada em PROJETO APROVADO', () => {
    const porAnexo = t({
      anexos: [{ nome: 'Comunicado de Parecer de Acesso (1).pdf', em: '2026-11-10T12:00:00Z' }, { nome: 'comunicado de parecer de acesso 2.pdf', em: '2026-11-12T12:00:00Z' }, { nome: 'Outro.pdf', em: '2026-11-30T12:00:00Z' }],
      movimentos: [mov('Montagem', 'Projeto Aprovado', '2026-11-20T12:00:00Z')],
    });
    expect(porAnexo.parecer_acesso).toBe('12/11/2026');
    const porLista = t({ movimentos: [mov('Montagem', 'PROJETO APROVADO', '2026-11-20T12:00:00Z')] });
    expect(porLista.parecer_acesso).toBe('20/11/2026');
    expect(porLista.valor_art).toBe('R$ 108,39');
    expect(t({}).parecer_acesso).toBeUndefined();
    expect(t({ movimentos: [mov('Montagem', 'ANALISE', '2026-11-20T12:00:00Z')] }).parecer_acesso).toBeUndefined();
  });

  it('AM = a PRIMEIRA entrada em lista "VISTORIA LIBERADA - [mês]"; AL nunca sai (sem fonte)', () => {
    const r = t({
      lista: 'Vistoria Liberada - Dez',
      movimentos: [mov('Vistoria', 'Vistoria Liberada - Nov', '2026-11-28T12:00:00Z'), mov('Vistoria Liberada - Nov', 'VISTORIA LIBERADA - DEZ', '2026-12-01T12:00:00Z')],
    });
    expect(r.liberacao_vistoria).toBe('28/11/2026');
    expect(r.sistema_liberado).toBe('Liberado');
    expect(r.valor_art).toBe('R$ 108,39');
    expect(Object.keys(r)).not.toContain('pedido_vistoria');
  });

  it('AO pela etiqueta, nas duas grafias, sem acento nem caixa', () => {
    for (const e of ['EXCEDENTES', 'EXDEDENTES', 'exdedentes', ' Excedentes ']) expect(t({ etiquetas: ['Cemig', e] }).excedentes, e).toBe('Tem Excedente');
    expect(t({ etiquetas: ['Cemig', 'Bifásico'] }).excedentes).toBeUndefined();
  });

  it('AJ também pela lista ATUAL documentada como posterior ao ART (PROJETO APROVADO e VISTORIA LIBERADA); nome não documentado não vale', () => {
    expect(t({ lista: 'Projeto Aprovado' }).valor_art).toBe('R$ 108,39');
    expect(t({ lista: '  projeto   aprovado ' }).valor_art).toBe('R$ 108,39');
    expect(t({ lista: 'Vistoria Liberada - Dez' }).valor_art).toBe('R$ 108,39');
    for (const lista of ['Montagem', 'Análise', 'Vistoria', 'PAGAR ART', 'BASE DE CLIENTES', null]) expect(t({ lista }).valor_art, String(lista)).toBeUndefined();
  });

  it('formatos: dd/mm/aaaa e R$ da planilha', () => {
    expect(dataBR('2026-12-01T12:00:00Z')).toBe('01/12/2026');
    expect(dataBR('lixo')).toBeNull();
    expect(valorBR('14500.00')).toBe('R$ 14.500,00');
    expect(valorBR('12232.5')).toBe('R$ 12.232,50');
  });
});

describe('manifesto com linha da planilha e Trello', () => {
  const ESTAGIO: Cenario = {
    idList: 'L-LIB', etiquetas: ['Cemig', 'EXDEDENTES'],
    acoes: [mov('Montagem', 'Vistoria Liberada - Dez', '2026-12-01T12:00:00Z'), mov('PAGAR ART', 'Montagem', '2026-11-20T12:00:00Z')],   // fora de ordem, como a API devolve
    anexos: [{ nome: 'Comunicado de Parecer de Acesso.pdf', em: '2026-11-25T12:00:00Z' }],
  };

  it('a linha tem só as letras permitidas, com os formatos da planilha', async () => {
    const c = await cliente(trelloFake(ESTAGIO));
    expect(c.erro_parcial).toBeUndefined();
    expect(c.linha_planilha).toMatchObject({
      A: '#0067', B: 'Charley', D: 'Cristiano', E: 'Tráfego', F: 'R$ 14.500,00', L: '34988887777', M: 'Rua das Flores 10, Uberlândia/MG', N: 'Uberlândia', O: 'MG', T: '6',
      AE: 'nc', AF: 'nc', AN: 'Guilherme', AP: 'Cemig',
      J: 'Liberado', AH: '17/11/2026', AI: '20/11/2026', AJ: 'R$ 108,39', AK: '25/11/2026', AM: '01/12/2026', AO: 'Tem Excedente',
    });
    const permitidas = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'L', 'M', 'N', 'O', 'T', 'U', 'V', 'X', 'Y', 'Z', 'AE', 'AF', 'AN', 'AP', 'J', 'AH', 'AI', 'AJ', 'AK', 'AM', 'AO']);
    for (const l of Object.keys(c.linha_planilha!)) expect(permitidas.has(l), l).toBe(true);
    expect(c.linha_planilha!.AL).toBeUndefined();
    expect(Object.values(c.linha_planilha!).every((v) => v.trim() !== '')).toBe(true);
    expect(JSON.stringify(c)).not.toMatch(/"sig"/);
  });

  // D e E são só informação do /gerador: quem decide gravar ou pular é o robô local que consome a rota.
  it('D = consultor do card; E = "Tráfego" só quando a origem é tráfego pago do solar (o resto fica sem fonte)', async () => {
    expect(origemDaPlanilha('Solar Tráfego')).toBe('Tráfego');
    for (const e of ['Solar Organic', 'Solar Prospec', 'Indicado', 'Manual', 'Import', 'EP Tráfego', 'Lp Qualquer', '', null, undefined]) expect(origemDaPlanilha(e), String(e)).toBeNull();
    const base = await cliente(trelloFake(ESTAGIO));
    expect(base.linha_planilha).toMatchObject({ D: 'Cristiano', E: 'Tráfego' });
    for (const etiqueta of ['Solar Organic', 'Manual']) {
      const c = await cliente(trelloFake(ESTAGIO), { origens: async () => new Map([[1814, etiqueta]]) });
      expect(c.linha_planilha!.E, etiqueta).toBeUndefined();
      expect(c.linha_planilha!.D).toBe('Cristiano');
    }
    // A leitura das origens cai: E some, o cliente não vira parcial.
    const cai = await cliente(trelloFake(ESTAGIO), { origens: async () => { throw new Error('x'); } });
    expect(cai.linha_planilha!.E).toBeUndefined();
    expect(cai.erro_parcial).toBeUndefined();
    // Sem consultor no card: sem D.
    const sem = await cliente(trelloFake(ESTAGIO), { cards: async () => new Map() });
    expect(sem.linha_planilha!.D).toBeUndefined();
  });

  it('J: card lido sempre manda Liberado ou Não liberado; sem card, com trello_erro ou lista desconhecida, J não sai', async () => {
    expect((await cliente(trelloFake({ idList: 'L-LIB' }))).linha_planilha!.J).toBe('Liberado');
    expect((await cliente(trelloFake({ idList: 'L-MONT' }))).linha_planilha!.J).toBe('Não liberado');
    expect((await cliente(trelloFake({ idList: 'L-ART' }))).linha_planilha!.J).toBe('Não liberado');
    expect((await cliente(trelloFake({ idList: 'L-ARQUIVADA' }))).linha_planilha!.J).toBeUndefined();
    expect((await cliente(trelloFake({}, { ativo: () => false }))).linha_planilha!.J).toBeUndefined();
    const semCard = await cliente(trelloFake(), { ligacoes: async () => new Map([[1814, { proposta: 'P123', venda: '#0067', por: 'gerador', em: '' }]]) });
    expect(semCard.trello).toBeNull();
    expect(semCard.linha_planilha!.J).toBeUndefined();
    // Nenhuma letra interna sai nunca.
    const c = await cliente(trelloFake(ESTAGIO));
    for (const l of ['H', 'I', 'K', 'P', 'Q', 'R', 'S', 'W', 'AA', 'AB', 'AC', 'AD', 'AG', 'AL', 'AQ', 'AR', 'BJ']) expect(c.linha_planilha![l], l).toBeUndefined();
  });

  it('`trello`: card, lista, etiquetas, criação, movimentos em ordem e anexos', async () => {
    const c = await cliente(trelloFake(ESTAGIO));
    expect(c.trello).toEqual({
      card_id: ID_67, lista: 'Vistoria Liberada - Dez', etiquetas: ['Cemig', 'EXDEDENTES'], criado_em: '2026-11-17T15:00:00.000Z',
      movimentos: [mov('PAGAR ART', 'Montagem', '2026-11-20T12:00:00Z'), mov('Montagem', 'Vistoria Liberada - Dez', '2026-12-01T12:00:00Z')],
      anexos: [{ nome: 'Comunicado de Parecer de Acesso.pdf', em: '2026-11-25T12:00:00Z' }],
    });
  });

  it('erro do Trello não derruba o cliente: trello_erro, sem erro_parcial e só as letras que não dependem dele', async () => {
    const quebra = trelloFake({}, { acoes: async () => { throw new Error('Trello respondeu 500 com detalhe interno'); } });
    const c = await cliente(quebra);
    expect(c.erro_parcial).toBeUndefined();
    expect(c.trello).toMatchObject({ card_id: ID_67, lista: null, etiquetas: [], movimentos: [], anexos: [], trello_erro: true });
    for (const l of ['J', 'AI', 'AJ', 'AK', 'AL', 'AM', 'AO']) expect(c.linha_planilha![l], l).toBeUndefined();
    expect(c.linha_planilha).toMatchObject({ A: '#0067', B: 'Charley', AN: 'Guilherme', AH: '17/11/2026' });   // AH vem do id do card, sem API
    expect(JSON.stringify(c)).not.toContain('detalhe interno');
    // Sem credencial: o mesmo.
    const sem = await cliente(trelloFake({}, { ativo: () => false }));
    expect(sem.trello?.trello_erro).toBe(true);
    expect(sem.erro_parcial).toBeUndefined();
  });

  it('leitura do quadro que cai: trello_erro em todos com card, sem erro_parcial', async () => {
    const m = await montarManifesto(deps(trelloFake({}, { quadro: async () => { throw new Error('x'); } })));
    expect(m.clientes.every((c) => c.erro_parcial === undefined)).toBe(true);
    expect(m.clientes.find((c) => c.codigo === '0067')?.trello?.trello_erro).toBe(true);
  });

  it('AO: sem Trello o cadastro é a reserva; com o Trello lido, só vale a etiqueta', async () => {
    const comBenef = {
      cadastro: async () => ({ v: 1, alteracoes: [], em: null, campos: { nome: { valor: 'Charley', por: '', em: '', fonte: 'manual' }, benef_1_uc: { valor: '1', por: '', em: '', fonte: 'manual' } } }) as never,
    };
    expect((await cliente(trelloFake({}, { ativo: () => false }), comBenef)).linha_planilha!.AO).toBe('Tem Excedente');
    expect((await cliente(trelloFake({ etiquetas: ['Cemig'] }), comBenef)).linha_planilha!.AO).toBeUndefined();
    expect((await cliente(trelloFake({ etiquetas: ['EXCEDENTES'] }))).linha_planilha!.AO).toBe('Tem Excedente');
  });

  it('só usa card confiável: antigo sem origem do Trello fica sem Trello; adotado pelo alocador vale; 2ª via pelo registro', async () => {
    const ligAntigo = { ligacoes: async () => new Map([[1814, { proposta: 'P123', venda: '#0067', por: 'gerador', em: '', trello_card: ID_ANTIGO }]]) };
    const t1 = trelloFake();
    const antigo = await cliente(t1, ligAntigo);
    expect(antigo.trello).toBeNull();
    expect(antigo.linha_planilha!.J).toBeUndefined();
    expect(antigo.linha_planilha!.AH).toBeUndefined();
    expect(t1.chamadas.cartao).toEqual([]);

    const adotado = await cliente(trelloFake(), { ...ligAntigo, registros: async () => [{ codigo: '#0067', card: 1814, por: 'x', em: '2026-11-30T15:00:00.000Z', origem: 'trello' }] as never });
    expect(adotado.trello?.card_id).toBe(ID_ANTIGO);

    const t2 = trelloFake({}, { cartaoDoRegistro: async (card) => (card === 1814 ? ID_68 : null) });
    const via2 = await cliente(t2, { ligacoes: async () => new Map([[1814, { proposta: 'P123', venda: '#0067', por: 'gerador', em: '' }]]) });
    expect(via2.trello?.card_id).toBe(ID_68);
    expect(t2.chamadas.cartao).toEqual([ID_68]);
  });

  it('o quadro é lido UMA vez por manifesto, mesmo com vários clientes', async () => {
    const t = trelloFake();
    await montarManifesto(deps(t, { ligacoes: async () => new Map([
      [1814, { proposta: 'P123', venda: '#0067', por: 'gerador', em: '', trello_card: ID_67 }],
      [1900, { proposta: null, venda: '#0068', por: 'gerador', em: '', trello_card: ID_68 }],
    ]) }));
    expect(t.chamadas.quadro).toBe(1);
    expect(t.chamadas.cartao.sort()).toEqual([ID_67, ID_68].sort());
  });

  it('contrato antigo idêntico: os campos de antes não mudam (nem com o Trello fora), e os novos são só aditivos', async () => {
    const a = (await montarManifesto(deps(trelloFake(ESTAGIO)), new Date('2026-12-02T10:00:00Z'))).clientes;
    const b = (await montarManifesto(deps(trelloFake({}, { ativo: () => false })), new Date('2026-12-02T10:00:00Z'))).clientes;
    const velho = (c: (typeof a)[number]) => { const { linha_planilha: _l, trello: _t, pasta: _p, ...resto } = c; return resto; };
    expect(a.map(velho)).toEqual(b.map(velho));
    expect(Object.keys(velho(a[0])).sort()).toEqual(['arquivos', 'atualizado_em', 'card', 'cidade', 'codigo', 'dados', 'dados_hash', 'links', 'nome', 'uf']);
    expect(a[0].dados.trello).toEqual({ card_id: ID_67 });   // o `dados.trello` de antes segue igual; o novo é o campo de cima
  });
});

describe('filtro ?codigos=', () => {
  it('codigosDoFiltro: 4 dígitos, ignora inválido, até 50, vazio = todos', () => {
    expect(codigosDoFiltro(undefined)).toBeNull();
    expect(codigosDoFiltro('')).toBeNull();
    expect(codigosDoFiltro('  ')).toBeNull();
    expect([...codigosDoFiltro('0066,0067')!]).toEqual(['0066', '0067']);
    expect([...codigosDoFiltro('0066, #0067 ,abc,12345,67,0066')!]).toEqual(['0066', '0067']);
    expect([...codigosDoFiltro('xx,yy')!]).toEqual([]);
    // Valor que não é texto (lista ou objeto, como `?codigos[x]=0066`): nenhum código válido, lista vazia.
    expect([...codigosDoFiltro(['0001', '0002'])!]).toEqual([]);
    expect([...codigosDoFiltro({ x: '0066' })!]).toEqual([]);
    expect([...codigosDoFiltro(0)!]).toEqual([]);
    expect([...codigosDoFiltro(null)!]).toEqual([]);
    expect(valorDoFiltro({})).toBeUndefined();
    expect(valorDoFiltro({ 'codigos[x]': '0066' })).toEqual({});
    const muitos = Array.from({ length: 60 }, (_, i) => String(i + 1).padStart(4, '0')).join(',');
    expect(codigosDoFiltro(muitos)!.size).toBe(50);
  });

  it('a rota devolve só os clientes pedidos e não consulta o Trello dos outros', async () => {
    const t = trelloFake();
    const app = express();
    const r = Router();
    mountBackupContrato(r, deps(t, { ligacoes: async () => new Map([
      [1814, { proposta: 'P123', venda: '#0067', por: 'gerador', em: '', trello_card: ID_67 }],
      [1900, { proposta: null, venda: '#0068', por: 'gerador', em: '', trello_card: ID_68 }],
    ]) }));
    app.use('/gerador', r);
    const um = await request(app).get(`${ROTA}?codigos=0067,lixo`).set(com(TOKEN));
    expect(um.status).toBe(200);
    expect(um.headers['cache-control']).toBe('no-store');
    expect(um.body.clientes.map((c: { codigo: string }) => c.codigo)).toEqual(['0067']);
    expect(t.chamadas.cartao).toEqual([ID_67]);
    const todos = await request(app).get(ROTA).set(com(TOKEN));
    expect(todos.body.clientes).toHaveLength(2);
    const nenhum = await request(app).get(`${ROTA}?codigos=xx`).set(com(TOKEN));
    expect(nenhum.body.clientes).toEqual([]);
    // `?codigos[x]=0066` (vira objeto ou chave literal, conforme o parser) e `?codigos=a&codigos=b` (lista): nenhum código válido, nunca a base inteira.
    for (const q of ['codigos%5Bx%5D=0066', 'codigos=0066&codigos=0067', 'codigos%5B%5D=0066']) {
      const r2 = await request(app).get(`${ROTA}?${q}`).set(com(TOKEN));
      expect(r2.status, q).toBe(200);
      expect(r2.body.clientes, q).toEqual([]);
    }
  });
});

describe('falhas que não marcam erro_parcial', () => {
  const ESTAGIO: Cenario = { idList: 'L-LIB' };

  it('propostasLinha que falha: quem depende da proposta sai SEM linha_planilha e sem erro_parcial; o resto do cliente segue', async () => {
    const m = await montarManifesto(deps(trelloFake(ESTAGIO), { propostasLinha: async () => { throw new Error('banco caiu'); } }));
    const c = m.clientes.find((x) => x.codigo === '0067')!;
    expect('linha_planilha' in c).toBe(false);
    expect(c.erro_parcial).toBeUndefined();
    expect(c.trello?.lista).toBe('Vistoria Liberada - Dez');
    expect(c.dados.cadastro).toMatchObject({ nome: 'Charley Souza' });
    expect(JSON.stringify(m)).not.toContain('banco caiu');
    // Quem não tem proposta ligada não depende dela.
    expect(m.clientes.find((x) => x.codigo === '0068')?.linha_planilha).toMatchObject({ A: '#0068' });
  });

  it('compra que falha (rede, JSON torto): só a linha_planilha desse cliente some; sem erro_parcial e o resto intacto; obra ausente segue normal', async () => {
    const com = await montarManifesto(deps(trelloFake(ESTAGIO), { compra: async () => { throw new Error('json torto'); } }));
    const c = com.clientes.find((x) => x.codigo === '0067')!;
    expect('linha_planilha' in c).toBe(false);
    expect(c.erro_parcial).toBeUndefined();
    expect(c.trello?.lista).toBe('Vistoria Liberada - Dez');
    expect(c.dados.cadastro).toMatchObject({ nome: 'Charley Souza' });
    expect(JSON.stringify(com)).not.toContain('json torto');
    // Compra síncrona que lança também não derruba.
    const sinc = await montarManifesto(deps(trelloFake(ESTAGIO), { compra: (() => { throw new Error('boom'); }) as never }));
    expect('linha_planilha' in sinc.clientes.find((x) => x.codigo === '0067')!).toBe(false);
    // Sem `.obra.json` (a dep devolve null): a linha sai como sempre, com o equipamento da proposta.
    const sem = await montarManifesto(deps(trelloFake(ESTAGIO), { compra: async () => null }));
    const s0 = sem.clientes.find((x) => x.codigo === '0067')!;
    expect(s0.erro_parcial).toBeUndefined();
    expect(s0.linha_planilha).toMatchObject({ [letraDaChave('modelo_inversor')!]: 'SAJ 3K', [letraDaChave('qtd_placa')!]: '6' });
    // Com a compra lida: vale o comprado.
    const ok = await montarManifesto(deps(trelloFake(ESTAGIO), { compra: async () => ({
      modulos: [{ descricao: 'Módulo', quantidade: 8, marca: 'Jinko', modelo: 'Jinko 620W', potencia_w: 620, potencia_kw: null, origem: 'compra', item_id: 'm', serie: '', fornecedor: '', documento: '' }],
      inversores: [],
    }) }));
    expect(ok.clientes.find((x) => x.codigo === '0067')!.linha_planilha).toMatchObject({ [letraDaChave('qtd_placa')!]: '8', [letraDaChave('modelo_placa')!]: 'Jinko 620W', [letraDaChave('modelo_inversor')!]: 'SAJ 3K' });
  });

  it('montarLinhaPlanilha que lança: sem linha_planilha e sem erro_parcial', async () => {
    const card = {
      id: 1814, cliente_nome: 'Charley Souza', cidade: 'Araguari mg', vendedor_nome: 'Cristiano', created_by: 'x', status: 'fechou', created_at: '2026-11-20T10:00:00Z',
      get cliente_telefone(): string { throw new Error('boom na montagem'); },   // só a derivação da linha lê o telefone do card
    };
    const semFone = { cadastro: async () => ({ v: 1, alteracoes: [], em: null, campos: { nome: { valor: 'Charley Souza', por: '', em: '', fonte: 'manual' } } }) as never };
    const m = await montarManifesto(deps(trelloFake(ESTAGIO), { ...semFone, cards: async () => new Map([[1814, card as never]]) }));
    const c = m.clientes.find((x) => x.codigo === '0067')!;
    expect('linha_planilha' in c).toBe(false);
    expect(c.erro_parcial).toBeUndefined();
    expect(c.nome).toBe('Charley');
    expect(c.trello?.lista).toBe('Vistoria Liberada - Dez');
    expect(JSON.stringify(m)).not.toContain('boom');
  });
});

describe('prazo total do Trello', () => {
  const dois = { ligacoes: async () => new Map([
    [1814, { proposta: 'P123', venda: '#0067', por: 'gerador', em: '', trello_card: ID_67 }],
    [1900, { proposta: null, venda: '#0068', por: 'gerador', em: '', trello_card: ID_68 }],
  ]) };

  it('passado o prazo, os clientes saem com trello_erro e o resto da resposta é entregue', async () => {
    const preso = trelloFake({}, { cartao: () => new Promise(() => { /* nunca responde */ }) });
    const t0 = Date.now();
    const m = await montarManifesto(deps(preso, dois), new Date(), { prazoTrelloMs: 60 });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(m.clientes).toHaveLength(2);
    for (const c of m.clientes) { expect(c.trello?.trello_erro).toBe(true); expect(c.erro_parcial).toBeUndefined(); }
    expect(m.clientes[0].linha_planilha).toBeDefined();
    expect(m.clientes[0].dados_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('com o prazo já esgotado nem chama o Trello', async () => {
    const t = trelloFake();
    const m = await montarManifesto(deps(t, dois), new Date(), { prazoTrelloMs: 0 });
    expect(t.chamadas.cartao).toEqual([]);
    expect(m.clientes.every((c) => c.trello?.trello_erro === true)).toBe(true);
  });

  it('dentro do prazo funciona como sempre', async () => {
    const m = await montarManifesto(deps(trelloFake({ idList: 'L-LIB' }), dois), new Date(), { prazoTrelloMs: 5000 });
    expect(m.clientes.every((c) => c.trello?.trello_erro === undefined)).toBe(true);
    expect(m.clientes[0].linha_planilha?.J).toBe('Liberado');
  });
});

describe('log de acesso', () => {
  it('uma linha com a contagem de clientes com trello_erro, sem dado pessoal, e nada em chamada sem autenticação', async () => {
    const app = express();
    const r = Router();
    mountBackupContrato(r, deps(trelloFake({}, { ativo: () => false })));
    app.use('/gerador', r);
    await request(app).get(ROTA);
    expect(logs.filter((l) => l.includes('[backup-contrato]'))).toEqual([]);
    await request(app).get(ROTA).set(com(TOKEN));
    const linhas = logs.filter((l) => l.includes('[backup-contrato]'));
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toContain('clientes=2 arquivos=0 trello_erro=1');
    const tudo = logs.join('\n');
    for (const proibido of ['Charley', 'Souza', TOKEN, 'Bearer', ID_67, 'Rua das Flores', '98888']) expect(tudo).not.toContain(proibido);
  });
});
