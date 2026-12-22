/**
 * Anexador do ELETROPOSTO na tela (14/12/2026). Extrai as funções puras de `dashboard/public/gerador/jornada.js` e as roda num `vm` (sem DOM, sem rede), e confere por
 * texto a fiação dos três arquivos do front: o botão "Anexar documento" da obra, as seções da jornada no quadro dos documentos e a versão do cache. A parte da rede
 * (classificar, mover-lote, rótulo digitado) está em `anexadorEletroposto.test.ts`.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const PASTA = join(__dirname, '..', '..', '..', 'dashboard', 'public', 'gerador');
const ler = (n: string): string => readFileSync(join(PASTA, n), 'utf8').replace(/\r\n/g, '\n');
const FONTE = ler('jornada.js');
const EP = ler('jornada-ep.js');
const INDEX = ler('index.html');
const SW = ler('sw.js');

function extrair(nome: string): string {
  const reF = new RegExp(`^ {2}function ${nome}\\(`, 'm');
  const reV = new RegExp(`^ {2}var ${nome} = `, 'm');
  const mf = reF.exec(FONTE);
  const mv = reV.exec(FONTE);
  const ini = (mf ?? mv)?.index;
  if (ini === undefined) throw new Error(`não achei ${nome} no jornada.js`);
  let prof = 0; let aberto = false; let q = '';
  for (let i = ini; i < FONTE.length; i++) {
    const c = FONTE[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = ''; continue; }
    if (c === '/' && FONTE[i + 1] === '/') { while (i < FONTE.length && FONTE[i] !== '\n') i++; continue; }
    if (c === '\'' || c === '"') { q = c; continue; }
    if (!aberto && !mf && c === ';') return FONTE.slice(ini, i + 1);
    if (c === '{' || c === '[') { prof++; aberto = true; }
    if (c === '}' || c === ']') prof--;
    if (aberto && prof === 0 && (mf ? c === '}' : FONTE[i + 1] === ';')) return FONTE.slice(ini, mf ? i + 1 : i + 2);
  }
  throw new Error(`chaves não casam em ${nome}`);
}

function cena(linha: string | null) {
  const ctx: Record<string, any> = { String, Array, Object, Number, JSON, RegExp, encodeURIComponent };
  vm.createContext(ctx);
  const vars = ['ANX_TX', 'ANX_DESTINOS', 'ANX_EP_OBRA', 'ANX_SLOT', 'ANX_PASSO_SLOT', 'ABAS_OBRA'];
  const fns = ['anxTx', 'anxTxN', 'anxLote', 'anxParado', 'anxAguarda', 'anxEhDestino', 'anxBotao', 'anxCorpoMover', 'anxGrupos', 'anxRota', 'anxPassoDe'];
  vm.runInContext(`var O = ${JSON.stringify({ card: 301, anxLinha: linha })};\n${vars.map(extrair).join('\n')}\n${fns.map(extrair).join('\n')}\n`, ctx);
  const puro = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
  return { ctx, puro };
}
const item = (id: string, slot = '', extra: Record<string, unknown> = {}) => ({ id, slot, mime: 'application/pdf', sug: null, recusa: null, trocar: false, ...extra });

describe('anexador do eletroposto: lógica pura do jornada.js', () => {
  it('a rota é a do eletroposto no card dele; sem a linha, segue a da venda solar', () => {
    expect(cena('eletroposto').ctx.anxRota('classificar')).toBe('/gerador/clientes/eletroposto/301/docs/classificar');
    expect(cena('eletroposto').ctx.anxRota('mover-lote')).toBe('/gerador/clientes/eletroposto/301/docs/mover-lote');
    expect(cena(null).ctx.anxRota('mover-lote')).toBe('/gerador/clientes/vendasolar/301/docs/mover-lote');
  });
  it('"Outros" sem nome trava o botão e leva ao campo vazio; com nome, confirma', () => {
    const { ctx, puro } = cena('eletroposto');
    expect(puro(ctx.anxBotao([item('1', 'outros'), item('2', 'nfe')]))).toMatchObject({ txt: 'Falta 1 nome para digitar', off: true, ir: '.jor-anx-nome.falta input' });
    expect(ctx.anxBotao([item('1', 'outros'), item('2', 'outros', { rotuloLivre: '  ' })]).txt).toBe('Faltam 2 nomes para digitar');
    expect(puro(ctx.anxBotao([item('1', 'outros', { rotuloLivre: 'Laudo' }), item('2', 'nfe')]))).toMatchObject({ txt: 'Confirmar e mover (2)', off: false });
    // Falta o tipo continua vindo antes de falta o nome.
    expect(ctx.anxBotao([item('1'), item('2', 'outros')]).txt).toBe('Falta 1 tipo para escolher');
  });
  it('na venda solar "Outros" nunca pede nome (nada mudou)', () => {
    const { ctx, puro } = cena(null);
    expect(puro(ctx.anxBotao([item('1', 'outros')]))).toMatchObject({ txt: 'Confirmar e mover (1)', off: false });
    expect(puro(ctx.anxCorpoMover([item('1', 'outros', { rotuloLivre: 'Laudo' })]))).toEqual([{ id: '1', slot: 'outros' }]);
  });
  it('o corpo do mover leva o nome (aparado, até 60) só no eletroposto e só em "Outros"', () => {
    const { ctx, puro } = cena('eletroposto');
    const corpo = puro(ctx.anxCorpoMover([
      item('1', 'outros', { rotuloLivre: '  Laudo do bombeiro  ' }), item('2', 'nfe', { rotuloLivre: 'ignorado' }), item('3', 'outros', { rotuloLivre: 'x'.repeat(80) }), item('4', 'outros'),
    ]));
    expect(corpo[0]).toEqual({ id: '1', slot: 'outros', rotulo: 'Laudo do bombeiro' });
    expect(corpo[1]).toEqual({ id: '2', slot: 'nfe' });
    expect(corpo[2].rotulo).toHaveLength(60);
    expect(corpo[3]).toEqual({ id: '4', slot: 'outros' });
  });
  it('o seletor do eletroposto separa "Da obra" (os itens da jornada), "Documentos do cliente" e "Outros"', () => {
    const { ctx, puro } = cena('eletroposto');
    const ops = ['documento_titular', 'nfe', 'conta_luz', 'contrato_assinado', 'termo_entrega', 'outros'].map((c) => ({ chave: c, rotulo: c.toUpperCase(), destino: false }));
    const g = puro(ctx.anxGrupos(ops, []));
    expect(g.map((x: { rotulo: string }) => x.rotulo)).toEqual(['Da obra', 'Documentos do cliente', 'OUTROS']);
    expect(g[0].opcoes.map((o: { chave: string }) => o.chave)).toEqual(['nfe', 'contrato_assinado', 'termo_entrega']);
    expect(g[1].opcoes.map((o: { chave: string }) => o.chave)).toEqual(['documento_titular', 'conta_luz']);
  });
});

describe('anexador do eletroposto: fiação do front', () => {
  it('jornada.js expõe `Jornada.anexador` (montar e soltar) e devolve o estado da jornada solar ao soltar', () => {
    expect(FONTE).toMatch(/anexador: \{ montar: anexadorMontar, soltar: anexadorSoltar \}/);
    expect(FONTE).toMatch(/O\.card = ant\.card; O\.anx = ant\.anx; O\.anxPinta = ant\.anxPinta; O\.anxLinha = ant\.anxLinha/);
  });
  it('no eletroposto nada de Trello, caixa, compra ou leitura de cadastro roda depois de mover (o aoMover da jornada assume)', () => {
    const i = FONTE.indexOf("if (O.anxLinha === 'eletroposto') {\n        var aoMover = O.anxAoMover;");
    expect(i).toBeGreaterThan(0);
    const antes = FONTE.slice(i - 400, i);
    expect(antes).toContain('if (!res.ok) return;');
    expect(FONTE.slice(i, i + 400)).toContain('return (outro ? Promise.resolve() : anxRecarregar())');
    // O XML de nota só entra na Compra da venda solar: no eletroposto a tela recusa antes de subir.
    expect(FONTE).toContain("(fmt === 'xml' && O.anxLinha === 'eletroposto')");
  });
  it('jornada-ep.js: "Anexar arquivos" no topo da página (como na solar), seções da jornada no quadro e nenhum innerHTML', () => {
    // Sem o diálogo antigo nem os botões repetidos: o anexador da solar fica montado no topo, uma vez por cliente.
    expect(EP).not.toContain('abrirAnexador');
    expect(EP).not.toContain('abrirDossie');
    expect(EP).toContain("J.anexador.montar({ linha: 'eletroposto', card: codigo, aoMover: function () { if (aindaVale(ctxAnx)) agendarReler(); } })");
    expect(EP).toContain('secoesExtra: secoesDaJornada()');
    // Só solta se a solar ainda aponta para este cliente; a solar chama JornadaEp.sair() antes de abrir a dela.
    expect(EP).toContain("if (!so || (so.anxLinha === 'eletroposto' && String(so.card) === O.anxCard)) J.anexador.soltar();");
    expect(INDEX).toContain("if (window.JornadaEp && typeof JornadaEp.sair === 'function') { try { JornadaEp.sair(); } catch (e) {} }");
    expect(EP).not.toContain('innerHTML');
    // O quadro escondido mora num pai escondido (o quadro desfaz o `hidden` do próprio nó).
    expect(EP).toContain('var oculto = el(\'div\'); oculto.hidden = true; oculto.appendChild(quadroNo);');
    // Cada item de anexo sobe direto para o seu lugar (o mesmo envio do quadro).
    expect(EP).toContain('window.vdcAnexar(st, { chave: slot }, arqs)');
  });
  it('index.html: o quadro soma as seções da jornada antes de "Outros" (só quando vêm na opção)', () => {
    expect(INDEX).toContain('st.op.secoesExtra');
    expect(INDEX).toContain("base.slice(0, iOutros).concat(novas, base.slice(iOutros))");
    expect(INDEX).toContain('if (!cfg.outrosPorPadrao || !st.docs) return base;');
  });
  it('sw.js: cache novo e o jornada-ep.js continua no precache', () => {
    expect(SW).toContain("const CACHE = 'gerador-propostas-v512'");
    expect(SW).toContain("'/gerador/jornada-ep.js'");
    expect(SW).toContain("'/gerador/jornada.js'");
  });
});
