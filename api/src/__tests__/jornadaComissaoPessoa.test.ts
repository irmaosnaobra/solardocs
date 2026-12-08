import { describe, it, expect } from 'vitest';
import { AJUSTES_PADRAO, livroDaObra, recortarLivro, type EntradaLivro, type LancamentoObra } from '../services/gerador/jornadaDinheiro';
import { divergentesPelaSoma, planoDoPagamento, shaCabeNaPessoa, type LinhaDoSha } from '../services/gerador/jornadaComissaoPessoa';

// A comissão POR PESSOA (08/12/2026): uma linha por pessoa, o pagamento que calcula as partes, o mesmo comprovante da mesma pessoa e a
// conferência pela soma. Regras puras. Dados inventados. A regra das taxas (5% venda, 3% Giovanna, 2% de cada sócio) NÃO muda: só o agrupamento.

const CARD = 1814;
const VENDA = 1_249_700;   // R$ 12.497,00 em centavos
const SHA = 'a'.repeat(64);
let seq = 0;
const lanc = (categoria: 'comissao_venda' | 'retirada_socio' | 'entrada', valor: number, o: { nome?: string; papel?: 'venda' | 'socio'; pb?: number; sha?: string; conf?: LancamentoObra['obra']['conferencia']; lido?: number; estornoDe?: string } = {}): LancamentoObra => {
  const id = `lan-${String(++seq).padStart(8, '0')}`;
  const ent = categoria === 'entrada';
  return {
    id, card_id: CARD, tipo: ent ? 'entrada' : 'saida', categoria, valor_centavos: valor, data: '2026-12-03', forma: 'pix', descricao: categoria, contraparte: '', id_transacao: '',
    arquivo: { path: `fin/${CARD}/202612/${id}.pdf`, nome: 'c.pdf', tipo: 'application/pdf', tamanho: 10, sha256: o.sha ?? id.padEnd(64, '0') },
    origem: 'ia', lido_pela_ia: o.lido ? { valor_centavos: o.lido, data: '2026-12-03', id_transacao: null } : null, criado_por: 'giovanna', criado_em: '2026-12-03T12:00:00.000Z',
    alteracoes: [], apagado: false, apagado_por: '', apagado_em: '', motivo_apagado: '',
    obra: {
      v: 1, etapa: 2, grupo: ent ? 'entrada' : categoria === 'retirada_socio' ? 'retirada' : 'custo', conferencia: o.conf ?? 'bateu', estorno_de: o.estornoDe ?? null, motivo_estorno: '',
      devolucao: false, comissao: o.nome ? { nome: o.nome, papel: o.papel ?? 'venda', pb: o.pb ?? 500 } : null, compra_id: null, carga_id: null,
      ...(o.conf === 'divergente' && o.lido ? { divergencia: { lido_centavos: o.lido, digitado_centavos: valor } } : {}),
    },
    sig: 'x',
  };
};
const livro = (vendedor: string, ls: LancamentoObra[], adm = true) => livroDaObra({
  lancamentos: ls, ignoradas: 0, vendaCentavos: VENDA, vendedor, regra: AJUSTES_PADRAO.comissoes[vendedor] ?? AJUSTES_PADRAO.comissoes.padrao.map((l) => (l.nome === '*' ? { ...l, nome: vendedor } : l)),
  previsto: null, pendenciasDaObra: [], material: { com_origem: 1, total: 1 }, adm,
} as EntradaLivro);
const entrada = () => lanc('entrada', VENDA, { sha: 'e'.repeat(64) });
const resumo = (l: ReturnType<typeof livro>) => l.comissoes.linhas.map((x) => [x.nome, x.pb, x.valor_centavos]);

describe('uma linha por pessoa', () => {
  it('Thiago vendendo R$ 12.497: Thiago 874,79 (624,85 + 249,94) e Diego 249,94', () => {
    const l = livro('thiago', [entrada()]);
    expect(resumo(l)).toEqual([['thiago', 700, 87_479], ['diego', 200, 24_994]]);
    const t = l.comissoes.linhas[0];
    expect(t.rotulo).toBe('Thiago 7% (venda 5% + sócio 2%)');
    expect(t.partes.map((p) => [p.papel, p.pb, p.devido])).toEqual([['venda', 500, 62_485], ['socio', 200, 24_994]]);
    expect(t).toMatchObject({ papel: 'venda', onde: 'misto', pago_centavos: 0, diferenca_centavos: 87_479, falta_centavos: 87_479, pago: null });
    expect(l.comissoes.linhas[1]).toMatchObject({ nome: 'diego', rotulo: 'Diego 2% (sócio)', onde: 'retirada', papel: 'socio' });
    expect(l.comissoes.linhas[1].partes).toHaveLength(1);
  });
  it('Nilce vendendo: Nilce 5%, Thiago 2%, Diego 2%; Giovanna: 3% + 2% + 2%; Diego vendendo: Diego 7%, Thiago 2%', () => {
    expect(resumo(livro('nilce', [entrada()]))).toEqual([['nilce', 500, 62_485], ['thiago', 200, 24_994], ['diego', 200, 24_994]]);
    expect(resumo(livro('giovanna', [entrada()]))).toEqual([['giovanna', 300, 37_491], ['thiago', 200, 24_994], ['diego', 200, 24_994]]);
    expect(resumo(livro('diego', [entrada()]))).toEqual([['diego', 700, 87_479], ['thiago', 200, 24_994]]);
    expect(livro('nilce', [entrada()]).comissoes.linhas[0].rotulo).toBe('Nilce 5% (venda)');
  });
  it('o pago soma o que já saiu em cada papel (formato antigo, linhas separadas) e a falta vem parte por parte', () => {
    const l = livro('thiago', [entrada(), lanc('comissao_venda', 62_485, { nome: 'thiago', papel: 'venda', pb: 500, sha: SHA, conf: 'divergente', lido: 87_479 })]);
    const t = l.comissoes.linhas[0];
    expect(t).toMatchObject({ pago_centavos: 62_485, diferenca_centavos: 24_994, falta_centavos: 24_994 });
    expect(t.partes.map((p) => [p.papel, p.pago_centavos, p.diferenca_centavos])).toEqual([['venda', 62_485, 0], ['socio', 0, 24_994]]);
    expect(t.pago).not.toBeNull();
    // As pendências seguem UMA POR PARTE (a conta de fechamento não muda).
    expect(l.a_pagar.map((p) => p.texto)).toEqual(['Comissão de Thiago (sócio 2%): R$ 249,94', 'Comissão de Diego (sócio 2%): R$ 249,94']);
  });
  it('estornar o pagamento devolve a falta; pago a mais numa parte não vira falta negativa', () => {
    const pago = lanc('comissao_venda', 62_485, { nome: 'thiago', papel: 'venda', pb: 500 });
    const est = lanc('comissao_venda', 62_485, { nome: 'thiago', papel: 'venda', pb: 500, estornoDe: pago.id });
    expect(livro('thiago', [entrada(), pago, est]).comissoes.linhas[0]).toMatchObject({ pago_centavos: 0, falta_centavos: 87_479, pago: null });
    const aMais = livro('thiago', [entrada(), lanc('comissao_venda', 70_000, { nome: 'thiago', papel: 'venda', pb: 500 })]).comissoes.linhas[0];
    expect(aMais.partes[0].diferenca_centavos).toBe(-7_515);
    expect(aMais.falta_centavos).toBe(24_994);
  });
});

describe('quem não vê a retirada dos sócios', () => {
  it('Thiago vendendo: a linha vira "venda 5%" (624,85) sem rastro dos 2%; a do Diego some', () => {
    const l = livro('thiago', [entrada(), lanc('comissao_venda', 62_485, { nome: 'thiago', papel: 'venda', pb: 500 }), lanc('retirada_socio', 24_994, { nome: 'thiago', papel: 'socio', pb: 200 })]);
    const v = recortarLivro(l, false);
    expect(v.comissoes.linhas.map((x) => [x.nome, x.papel, x.pb, x.valor_centavos, x.pago_centavos, x.diferenca_centavos])).toEqual([['thiago', 'venda', 500, 62_485, 62_485, 0]]);
    expect(JSON.stringify(v.comissoes)).not.toMatch(/socio|sócio|24994|87479|700/);
    expect(l.comissoes.linhas[0]).toMatchObject({ pago_centavos: 87_479, diferenca_centavos: 0 });
  });
});

describe('o plano do pagamento (o servidor calcula as partes)', () => {
  const linhaT = (ls: LancamentoObra[]) => livro('thiago', [entrada(), ...ls]).comissoes.linhas[0];
  it('do zero: duas partes, cada uma com o seu valor; com `papel`, só aquela parte', () => {
    const p = planoDoPagamento(linhaT([]), undefined, true);
    expect(p).toMatchObject({ ok: true });
    if (p.ok) expect(p.itens.map((i) => [i.parte.papel, i.valor_centavos])).toEqual([['venda', 62_485], ['socio', 24_994]]);
    const so = planoDoPagamento(linhaT([]), 'socio', true);
    if (so.ok) expect(so.itens.map((i) => [i.parte.papel, i.valor_centavos])).toEqual([['socio', 24_994]]);
  });
  it('caso 1814: a venda já foi paga, falta só o sócio (249,94); tudo pago = ja_paga; sem venda = sem_valor', () => {
    const venda = lanc('comissao_venda', 62_485, { nome: 'thiago', papel: 'venda', pb: 500, sha: SHA });
    const p = planoDoPagamento(linhaT([venda]), undefined, true);
    if (p.ok) expect(p.itens.map((i) => [i.parte.papel, i.valor_centavos])).toEqual([['socio', 24_994]]);
    else throw new Error('devia ter plano');
    const tudo = linhaT([venda, lanc('retirada_socio', 24_994, { nome: 'thiago', papel: 'socio', pb: 200, sha: SHA })]);
    expect(planoDoPagamento(tudo, undefined, true)).toEqual({ ok: false, erro: 'ja_paga' });
    expect(planoDoPagamento(tudo, 'venda', true)).toEqual({ ok: false, erro: 'ja_paga' });
    expect(planoDoPagamento(linhaT([]), undefined, false)).toEqual({ ok: false, erro: 'sem_valor' });
  });
  it('a venda corrigida para cima: paga só a diferença daquela parte', () => {
    const venda = lanc('comissao_venda', 50_000, { nome: 'thiago', papel: 'venda', pb: 500 });
    const p = planoDoPagamento(linhaT([venda]), 'venda', true);
    if (p.ok) expect(p.itens.map((i) => [i.parte.papel, i.valor_centavos])).toEqual([['venda', 12_485]]);
    else throw new Error('devia ter plano');
  });
});

describe('o mesmo comprovante da mesma pessoa', () => {
  const ach = (valor: number, o: Partial<LinhaDoSha> = {}): LinhaDoSha => ({ card: CARD, id: 'x', valor, categoria: 'comissao_venda', nome: 'thiago', estorno: false, ...o });
  it('cabe quando todos são da mesma pessoa, da mesma obra, e a soma não passa do lido + 1 centavo', () => {
    expect(shaCabeNaPessoa({ achados: [ach(62_485)], card: CARD, nome: 'thiago', novos: [24_994], lidoCentavos: 87_479 })).toBe(true);
    expect(shaCabeNaPessoa({ achados: [], card: CARD, nome: 'thiago', novos: [62_485, 24_994], lidoCentavos: 87_479 })).toBe(true);
    expect(shaCabeNaPessoa({ achados: [ach(62_485)], card: CARD, nome: 'thiago', novos: [24_995], lidoCentavos: 87_479 })).toBe(true);
  });
  it('não cabe: passa do valor lido, outra pessoa, outra obra, gasto comum, estorno ou sem valor lido', () => {
    expect(shaCabeNaPessoa({ achados: [ach(62_485)], card: CARD, nome: 'thiago', novos: [24_996], lidoCentavos: 87_479 })).toBe(false);
    expect(shaCabeNaPessoa({ achados: [ach(62_485)], card: CARD, nome: 'diego', novos: [24_994], lidoCentavos: 87_479 })).toBe(false);
    expect(shaCabeNaPessoa({ achados: [ach(62_485, { card: 9 })], card: CARD, nome: 'thiago', novos: [24_994], lidoCentavos: 87_479 })).toBe(false);
    expect(shaCabeNaPessoa({ achados: [ach(62_485, { categoria: 'frete', nome: '' })], card: CARD, nome: 'thiago', novos: [24_994], lidoCentavos: 87_479 })).toBe(false);
    expect(shaCabeNaPessoa({ achados: [ach(62_485, { estorno: true })], card: CARD, nome: 'thiago', novos: [24_994], lidoCentavos: 87_479 })).toBe(false);
    expect(shaCabeNaPessoa({ achados: [ach(62_485)], card: CARD, nome: 'thiago', novos: [24_994], lidoCentavos: null })).toBe(false);
    expect(shaCabeNaPessoa({ achados: [ach(62_485)], card: CARD, nome: '', novos: [24_994], lidoCentavos: 87_479 })).toBe(false);
  });
});

describe('divergência pela SOMA, na leitura', () => {
  const par = () => {
    const venda = lanc('comissao_venda', 62_485, { nome: 'thiago', papel: 'venda', pb: 500, sha: SHA, conf: 'divergente', lido: 87_479 });
    const socio = lanc('retirada_socio', 24_994, { nome: 'thiago', papel: 'socio', pb: 200, sha: SHA, conf: 'divergente', lido: 87_479 });
    return { venda, socio };
  };
  it('caso 1814: 624,85 + 249,94 com o mesmo PDF de 874,79 não ficam divergentes e o fechamento não trava por isso', () => {
    const { venda, socio } = par();
    const l = livro('thiago', [entrada(), venda, socio]);
    expect(l.linhas.filter((x) => x.categoria !== 'entrada').map((x) => [x.conferencia, x.divergencia])).toEqual([['bateu', null], ['bateu', null]]);
    expect(l.fechamento.faltam.join('|')).not.toMatch(/conferido/);
    // A linha assinada NÃO é reescrita: o que foi gravado continua `divergente`.
    expect(venda.obra.conferencia).toBe('divergente');
  });
  it('sozinha, a linha com comprovante maior continua divergente; estornar uma das duas traz a divergência de volta', () => {
    const { venda, socio } = par();
    expect(livro('thiago', [entrada(), venda]).linhas.find((x) => x.id === venda.id)).toMatchObject({ conferencia: 'divergente' });
    const est = lanc('retirada_socio', 24_994, { nome: 'thiago', papel: 'socio', pb: 200, estornoDe: socio.id });
    const l = livro('thiago', [entrada(), venda, socio, est]);
    expect(l.linhas.find((x) => x.id === venda.id)).toMatchObject({ conferencia: 'divergente' });
    expect(l.fechamento.faltam.join('|')).toMatch(/não conferido/);
  });
  it('soma que não bate com o lido, ou linhas de pessoas diferentes, seguem divergentes', () => {
    const { venda } = par();
    const longe = lanc('retirada_socio', 20_000, { nome: 'thiago', papel: 'socio', pb: 200, sha: SHA, conf: 'divergente', lido: 87_479 });
    expect(divergentesPelaSoma([venda, longe], () => false).size).toBe(0);
    const outro = lanc('retirada_socio', 24_994, { nome: 'diego', papel: 'socio', pb: 200, sha: SHA, conf: 'divergente', lido: 87_479 });
    expect(divergentesPelaSoma([venda, outro], () => false).size).toBe(0);
  });
});
