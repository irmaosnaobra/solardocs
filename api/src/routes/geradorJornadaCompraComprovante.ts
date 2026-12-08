// ─────────────────────────────────────────────────────────────────────────────
// O COMPROVANTE DE PAGAMENTO ANEXADO NA COMPRA (08/12/2026). Quem anexa um comprovante de Pix, TED ou boleto na Compra não precisa lançar de novo no Caixa: a leitura (a mesma do Caixa,
// `lerComprovante`) já foi gravada ao lado do arquivo e este arquivo decide o vínculo, REUSANDO as funções do Caixa (`gravarLancamento`, `anexarComprovanteNaSaida`). Nesta ordem:
//   (a) já existe saída da obra com o mesmo ID de transação (uma só, que a pessoa vê): não cria nada; anexa o comprovante a ela se ainda não tem e liga a compra se faltar;
//   (b) existe UMA saída da obra com o mesmo valor (±1 centavo) e data (±5 dias) que ainda não tem comprovante e é do mesmo recebedor (leitura de confiança alta ou média): mesma coisa;
//   (c) senão, se o recebedor bate com o fornecedor de UMA única compra e nenhuma saída parecida deixa dúvida: cria UMA saída ligada a essa compra, marcada "a confirmar" no Caixa (a IA leu, ninguém conferiu);
//   (d) qualquer dúvida (saída parecida que a pessoa não vê, mais de uma parecida, sem valor, confiança baixa, o Caixa recusou, inclusive 409): não cria nada, guarda o comprovante e manda lançar no Caixa com este arquivo.
// Nunca duplica: o id da saída criada sai do sha256 do arquivo (o mesmo comprovante de novo é "repetido" antes de chegar aqui, e o Caixa devolve "já existe" se chegasse).
// Não mexe em saldo, devido nem a pagar: só cria a saída pelo caminho normal do Caixa e preenche `compra_id` de saída que já existe. Nenhum valor nem nome vai para log.
// ─────────────────────────────────────────────────────────────────────────────
import { comTrava } from '../services/gerador/cadastroVendaBanco';
import { anexarComprovante } from '../services/gerador/compraLeitura';
import { distintivas, mesmoFornecedor } from '../services/gerador/compraLinhaKit';
import { FORMAS } from '../services/gerador/financeiroCliente';
import { lancamentoObraParaGravar, type LancamentoObra } from '../services/gerador/jornadaDinheiro';
import { atualizarLancamentoObra, lerLancamentoObra, lerLancamentoObraComVersao } from '../services/gerador/jornadaDinheiroBanco';
import { lerObraComVersao, lerObraPrivada, mudarObraPrivada } from '../services/gerador/jornadaObraBanco';
import type { CompraObra, ObraPrivada } from '../services/gerador/jornadaObra';
import { randomUUID } from 'crypto';
import { diaDeBrasilia } from '../services/agenda/viradaDoDia';
import { etapaMaxima, gravarLancamento, lerDinheiro, anexarComprovanteNaSaida } from './geradorJornadaDinheiro';
import { logErroJornada, type GuardaObra } from './geradorJornadaGuarda';

export interface ArquivoDoComprovante { path: string; nome: string; tipo: string; tamanho: number; sha256: string }
export interface DesfechoComprovante {
  desfecho: 'ja_lancado' | 'vinculado' | 'criado' | 'escolher';
  lancamento_id: string | null; compra_id: string | null; mensagem: string;
}

const NAO_TOCA = new Set(['comissao_venda', 'retirada_socio', 'premio_indicacao']);
const reais = (c: number): string => `R$ ${(c / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const txt = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const dias = (a: string, b: string): number => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000;

/** O recebedor do comprovante é o fornecedor da compra? O nome pelas palavras distintivas (`mesmoFornecedor`); o CNPJ vem mascarado ("***1234"), então só os 4 últimos dígitos, e só quando a compra traz CNPJ. */
export function recebedorBate(recebedor: string, documento: string, fornecedor: string): boolean {
  const cnpj = /\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/.exec(fornecedor)?.[0].replace(/\D/g, '') ?? '';
  const final4 = documento.replace(/\D/g, '').slice(-4);
  if (cnpj && documento.replace(/\D/g, '').length >= 4 && final4.length === 4) return cnpj.endsWith(final4);
  return !!recebedor && mesmoFornecedor(recebedor, fornecedor);
}

/** Liga a compra a uma saída que já existe (só se ainda não tem), reassinada e com a mudança em `alteracoes`. Conta fechada não muda. */
async function ligarCompra(g: GuardaObra, id: string, compraId: string): Promise<boolean> {
  return comTrava(`fin_conta:${g.id}`, g.nome, async () => {
    if ((await lerObraComVersao(g.id)).estado?.fechada) return false;
    const { l, versao } = await lerLancamentoObraComVersao(g.id, id);
    if (!l || versao === null || l.obra.compra_id) return false;
    const novo = lancamentoObraParaGravar(g.id, {
      ...l, obra: { ...l.obra, compra_id: compraId }, alteracoes: [...l.alteracoes, { em: new Date().toISOString(), por: g.nome, de: 'sem_compra', para: 'compra' }],
    });
    return !!novo && (await atualizarLancamentoObra(novo, versao));
  });
}

type Dinheiro = Awaited<ReturnType<typeof lerDinheiro>>;
type Relacao = 'sim' | 'nao' | 'incerto';

/** Toda saída viva da obra (inclusive as que a pessoa não vê): é por elas que se descobre a parecida escondida. */
const saidasVivas = (d: Dinheiro): LancamentoObra[] =>
  d.lancamentos.filter((l) => l.tipo === 'saida' && !l.obra.estorno_de && !d.livro.linhas.find((x) => x.id === l.id)?.estornada);
/** A pessoa enxerga e pode mexer nesta saída? Comissão, retirada e prêmio nunca recebem comprovante da Compra. */
const tocavel = (g: GuardaObra, d: Dinheiro, l: LancamentoObra): boolean => !NAO_TOCA.has(l.categoria) && (d.veDinheiro || l.criado_por === g.nome);

/**
 * A saída é do recebedor do comprovante? Pela compra ligada, senão pela contraparte. "Outro recebedor" ('nao') só quando os nomes NÃO têm nenhuma palavra distintiva em comum
 * (as mesmas de `mesmoFornecedor`, sem "ltda", "solar", "energia"...). Com palavra em comum que não chega a bater ("Aldo" x "ALDO COMPONENTES ELETRONICOS LTDA"), ou sem como saber, é "incerto".
 */
function relacaoComRecebedor(l: LancamentoObra, recebedor: string, doRecebedor: readonly CompraObra[]): Relacao {
  if (l.obra.compra_id && doRecebedor.some((c) => c.id === l.obra.compra_id)) return 'sim';
  const contra = l.contraparte.trim();
  if (!recebedor || !contra) return 'incerto';
  if (mesmoFornecedor(recebedor, contra)) return 'sim';
  const a = new Set(distintivas(recebedor));
  const b = distintivas(contra);
  if (!a.size || !b.length) return 'incerto';
  return b.some((w) => a.has(w)) ? 'incerto' : 'nao';
}

export async function tratarComprovanteDaCompra(g: GuardaObra, arq: ArquivoDoComprovante, sug: Record<string, unknown>): Promise<DesfechoComprovante> {
  const valor = typeof sug.valor_centavos === 'number' && Number.isInteger(sug.valor_centavos) && sug.valor_centavos > 0 ? sug.valor_centavos : null;
  const data = /^\d{4}-\d{2}-\d{2}$/.test(txt(sug.data)) ? txt(sug.data) : null;
  const idt = txt(sug.id_transacao);
  const recebedor = txt(sug.recebedor);
  const confianca = sug.confianca === 'alta' || sug.confianca === 'media' ? sug.confianca : 'baixa';
  // (d): o comprovante fica guardado na lista; quem lança é a pessoa, no Caixa da obra, usando este mesmo arquivo. Só os dados do PRÓPRIO comprovante aparecem aqui.
  const escolher = (): DesfechoComprovante => ({
    desfecho: 'escolher', lancamento_id: null, compra_id: null,
    mensagem: `Comprovante${valor !== null ? ` de ${reais(valor)}` : ''}${recebedor ? ` para ${recebedor}` : ''} guardado. Lance no Caixa da obra usando este arquivo.`,
  });

  const d = await lerDinheiro(g);
  const privada: ObraPrivada = (await lerObraPrivada(g.id)) ?? { compra: { itens: [], compras: [], documentos: [] } } as unknown as ObraPrivada;
  const compras: CompraObra[] = privada.compra.compras;
  const doRecebedor = compras.filter((c) => recebedorBate(recebedor, txt(sug.recebedor_documento), c.fornecedor));
  const compraUnica = doRecebedor.length === 1 ? doRecebedor[0] : null;
  const vivas = saidasVivas(d);
  // Só um ID de Pix DIFERENTE do lido prova que é outro pagamento (comprovante sem ID, de boleto ou TED, não prova nada).
  const outroId = (l: LancamentoObra): boolean => !!idt && !!l.id_transacao.trim() && l.id_transacao.trim() !== idt;

  // Liga a saída que já existe: anexa o comprovante (sem forçar duplicado: qualquer recusa do Caixa, inclusive 409, vira (d)) e liga a compra se faltar.
  const vincular = async (alvo: LancamentoObra, porId: boolean): Promise<DesfechoComprovante> => {
    let anexou = false;
    if (!alvo.arquivo) {
      if ((await anexarComprovanteNaSaida(g, alvo.id, arq.path, {})).http !== 200) return escolher();
      anexou = true;
    }
    const compraId = alvo.obra.compra_id ?? compraUnica?.id ?? null;
    if (!alvo.obra.compra_id && compraUnica) await ligarCompra(g, alvo.id, compraUnica.id);
    return {
      desfecho: porId ? 'ja_lancado' : 'vinculado', lancamento_id: alvo.id, compra_id: compraId,
      mensagem: porId
        ? `Este pagamento já estava lançado no Caixa${anexou ? '; anexei o comprovante a ele' : ''}.`
        : `Este comprovante bate com um pagamento já lançado no Caixa${anexou ? '; anexei o comprovante a ele' : ''}.`,
    };
  };

  let r: DesfechoComprovante;
  // (a) o mesmo ID de transação, nas saídas de TODA a obra: uma só e que a pessoa vê, senão é dúvida.
  const mesmaTransacao = idt ? vivas.filter((l) => l.id_transacao.trim() === idt) : [];
  if (mesmaTransacao.length > 0) {
    r = mesmaTransacao.length === 1 && tocavel(g, d, mesmaTransacao[0]) ? await vincular(mesmaTransacao[0], true) : escolher();
  } else {
    // Parecidas: mesmo valor (±1 centavo) e data a até 5 dias, em TODAS as saídas. Só outro ID de transação (diferente do lido) ou um recebedor sem nenhuma palavra em comum é outro pagamento e não pesa; saída que já tem comprovante sem ID de Pix continua sendo dúvida.
    // A que a pessoa não vê, a de contraparte indefinida ou a que serve ao mesmo recebedor pesa: nenhuma saída nova nem vínculo "às cegas".
    const parecidas = valor === null ? [] : vivas.filter((l) => Math.abs(l.valor_centavos - valor) <= 1 && (!data || dias(l.data, data) <= 5));
    const pesam = parecidas.filter((l) => !tocavel(g, d, l) || !(outroId(l) || relacaoComRecebedor(l, recebedor, doRecebedor) === 'nao'));
    const servem = pesam.filter((l) => tocavel(g, d, l) && relacaoComRecebedor(l, recebedor, doRecebedor) === 'sim');
    if (pesam.length === 0 && compraUnica && valor !== null && confianca !== 'baixa') {
      // (c) cria UMA saída ligada à compra, pelo caminho normal do Caixa, marcada para confirmar: a IA leu e ninguém conferiu.
      const forma = txt(sug.forma);
      const temKit = privada.compra.itens.some((i) => i.compra_id === compraUnica.id && (i.tipo === 'modulo' || i.tipo === 'inversor'));
      const id = `cmp-${arq.sha256.slice(0, 24)}`;
      let criada = false;
      try {
        const max = await etapaMaxima(g, d.js, d.jo, d.lig);
        const s = await gravarLancamento({
          g, d, corpo: {}, arquivoPath: arq.path,
          base: {
            id, tipo: 'saida', categoria: temKit ? 'equipamento' : 'material', etapa: Math.min(4, max), valor_centavos: valor, data: data ?? diaDeBrasilia(Date.now()),
            forma: Object.prototype.hasOwnProperty.call(FORMAS, forma) ? forma : 'pix', descricao: `Pagamento a ${compraUnica.fornecedor}`.slice(0, 120),
            contraparte: compraUnica.fornecedor.slice(0, 80), compra_id: compraUnica.id, carga_id: null, conferencia_fixa: 'baixa_confianca',
          },
        });
        criada = s.http === 200;
      } catch (err) {
        logErroJornada('comprovante da compra: saída', err);
        criada = !!(await lerLancamentoObra(g.id, id).catch(() => null));
      }
      r = criada
        ? { desfecho: 'criado', lancamento_id: id, compra_id: compraUnica.id, mensagem: `Lancei o pagamento de ${reais(valor)} a ${compraUnica.fornecedor} e liguei à compra. Confira o valor no Caixa.` }
        : escolher();
    } else if (pesam.length === 1 && servem.length === 1 && !servem[0].arquivo && !outroId(servem[0]) && valor !== null && !!data && confianca !== 'baixa') {
      // (b) UMA saída parecida, sem comprovante, do mesmo recebedor.
      r = await vincular(servem[0], false);
    } else {
      r = escolher();
    }
  }

  // O comprovante fica na lista da Compra em todos os casos (o mesmo arquivo não entra duas vezes). Se só isto falhar, a resposta diz o que já está feito.
  try {
    await mudarObraPrivada(g.id, g.nome, 'compra', null, (p) => anexarComprovante(
      p, { nome: arq.nome, sha256: arq.sha256, path: arq.path },
      { recebedor, idTransacao: idt, data, valorCentavos: valor, compraId: r.compra_id, confianca },
      { por: g.nome, agora: new Date().toISOString(), novoId: (pre) => `${pre}-${randomUUID().slice(0, 12)}` },
    ));
  } catch (err) {
    logErroJornada('comprovante da compra: lista', err);
    r = { ...r, mensagem: r.desfecho === 'escolher'
      ? 'Não consegui guardar o comprovante na lista da Compra. Anexe de novo; se preferir, lance direto no Caixa da obra.'
      : `${r.mensagem} O lançamento já está no Caixa; só o anexo na lista da Compra não salvou.` };
  }
  return r;
}
