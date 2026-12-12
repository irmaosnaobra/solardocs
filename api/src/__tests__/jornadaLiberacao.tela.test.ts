/**
 * "Liberar a próxima etapa por minha conta" na tela (03/12/2026): o botão secundário só aparece com `pode.liberar`, o termo exige o motivo (10 a 300) e o aceite,
 * o corpo enviado é o certo (etapas 1 a 3 em `.../liberar`; 4 a 7 em `etapa-obra` com `forcar`), o ADM segue com o diálogo de sempre e a faixa da etapa liberada
 * mostra quem, quando, o motivo e o que ficou pendente. Extrai as funções de `dashboard/public/gerador/jornada.js` e as roda num `vm` com um DOM mínimo que
 * LANÇA se alguém usar innerHTML. Sem rede, sem navegador, só dados fictícios.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const FONTE = readFileSync(join(__dirname, '..', '..', '..', 'dashboard', 'public', 'gerador', 'jornada.js'), 'utf8').replace(/\r\n/g, '\n');
const SW = readFileSync(join(__dirname, '..', '..', '..', 'dashboard', 'public', 'gerador', 'sw.js'), 'utf8');

/** O texto de `function nome(...) {...}` ou de `var nome = ...;` (uma instrução), com as chaves casadas (ignora strings e comentários de linha). */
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
    if (!aberto && !mf && c === ';') return FONTE.slice(ini, i + 1);   // `var X = 'texto';`: sem chaves
    if (c === '{' || c === '[') { prof++; aberto = true; }
    if (c === '}' || c === ']') prof--;
    if (aberto && prof === 0 && (mf ? c === '}' : FONTE[i + 1] === ';')) return FONTE.slice(ini, mf ? i + 1 : i + 2);
  }
  throw new Error(`chaves não casam em ${nome}`);
}

// ── Um DOM mínimo (só o que as funções usam) ────────────────────────────────────────────────────────────────────────────
class No {
  tagName: string; className = ''; id = ''; type = ''; value = ''; placeholder = ''; maxLength = -1; disabled = false; checked = false; tabIndex = 0;
  children: Array<No | string> = []; attrs: Record<string, string> = {}; ouvintes: Record<string, Array<(e: any) => void>> = {}; pai: No | null = null;
  style: Record<string, string> = {}; hidden = false; title = ''; name = ''; accept = '';
  constructor(tag: string) { this.tagName = tag.toUpperCase(); }
  get textContent(): string { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(''); }
  set textContent(v: string) { this.children = v === '' ? [] : [String(v)]; }
  set innerHTML(_v: string) { throw new Error('innerHTML proibido: dado de usuário só em textContent'); }
  get classList() { return { contains: (c: string) => this.className.split(/\s+/).includes(c), add: (c: string) => { this.className = `${this.className} ${c}`.trim(); }, remove: (c: string) => { this.className = this.className.split(/\s+/).filter((x) => x !== c).join(' '); }, toggle: () => undefined }; }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  appendChild(c: No | string) { if (c instanceof No) { c.remove(); c.pai = this; } this.children.push(c); return c; }
  remove() { if (this.pai) this.pai.children = this.pai.children.filter((x) => x !== this); this.pai = null; }
  focus() { (globalThis as any).__foco = this; }
  addEventListener(t: string, f: (e: any) => void) { (this.ouvintes[t] ||= []).push(f); }
  removeEventListener() { /* não usado */ }
  dispararEvento(t: string, e: any = {}) { for (const f of this.ouvintes[t] ?? []) f({ target: this, ...e }); }
  click() { if (!this.disabled) this.dispararEvento('click'); }
  digitar(v: string) { this.value = v; this.dispararEvento('input'); }
  marcar(v: boolean) { this.checked = v; this.dispararEvento('change'); }
  todos(): No[] { return [this, ...this.children.flatMap((c) => (typeof c === 'string' ? [] : c.todos()))]; }
  achar(sel: string): No | null { return this.achar_todos(sel)[0] ?? null; }
  achar_todos(sel: string): No[] {
    const alvos = sel.split(',').map((x) => x.trim());   // lista de seletores simples (.classe ou tag), na ordem do documento
    return this.todos().filter((n) => alvos.some((a) => (a.startsWith('.') ? n.classList.contains(a.slice(1)) : n.tagName === a.toUpperCase())));
  }
  querySelector(sel: string) { return this.achar(sel); }
  querySelectorAll(sel: string) { return this.achar_todos(sel); }
  get isConnected() { return true; }
  get firstChild() { return this.children[0] ?? null; }
  replaceChildren() { this.children = []; }
  contains(x: unknown) { return this.todos().includes(x as No); }
  getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
}

interface Cena {
  ctx: Record<string, any>; corpoDoc: No; chamadas: Array<{ rota: string; metodo: string; corpo: any; ms: any }>; toasts: string[]; recargas: number[]; resposta: { status: number; json: any }; rejeitar: boolean;
  ouvintesDoc: Record<string, Array<(e: any) => void>>;
}

function montar(o: Record<string, any>): Cena {
  const corpoDoc = new No('body');
  const ouvintesDoc: Record<string, Array<(e: any) => void>> = {};
  const cena = { corpoDoc, chamadas: [], toasts: [], recargas: [], resposta: { status: 200, json: { ok: true } }, rejeitar: false, ouvintesDoc } as unknown as Cena;
  const doc = {
    body: corpoDoc, createElement: (t: string) => new No(t), createTextNode: (t: string) => String(t), get activeElement() { return (globalThis as any).__foco ?? null; },
    querySelector: (s: string) => corpoDoc.achar(s), querySelectorAll: (s: string) => corpoDoc.achar_todos(s),
    getElementById: (id: string) => corpoDoc.todos().find((n) => n.id === id) ?? null,
    addEventListener: (t: string, f: (e: any) => void) => { (ouvintesDoc[t] ||= []).push(f); },
    removeEventListener: (t: string, f: (e: any) => void) => { ouvintesDoc[t] = (ouvintesDoc[t] ?? []).filter((x) => x !== f); },
  };
  const ctx: Record<string, any> = {
    document: doc, console, String, Array, Object, Promise, Math, Number, JSON, RegExp, encodeURIComponent,
    vdcFetch: (rota: string, metodo: string, corpo: unknown, ms: unknown) => { cena.chamadas.push({ rota, metodo, corpo, ms }); if (cena.rejeitar) return Promise.reject(new Error('rede caiu')); return Promise.resolve({ status: cena.resposta.status, json: cena.resposta.json }); },
    showToast: (t: string) => { cena.toasts.push(t); },
    irAba: () => undefined, porTrello: () => '', PEDIDOS: [],
    carregarObra: () => { cena.recargas.push(1); },
  };
  vm.createContext(ctx);
  const nomes = ['el', 'add', 'btn', 'api', 'msgDe', 'toast', 'nomeBonito', 'ddmm', 'dataCurta', 'plural', 'minus', 'juntar', 'opc', 'fecharDlg', 'escDlg', 'dialogo', 'forcarDialogo',
    'faltaDaEtapa', 'fraseFalta', 'quemConclui', 'etapaFeita', 'atualEtapa', 'etapasMescladas', 'rodapePasso', 'botaoLiberarObra', 'liberacaoDoPasso', 'faixaLiberada',
    'termoDialogo', 'termoEtapa', 'termoObra', 'papelVelho', 'ordemDaTela', 'blocoDaFalta',
    // Anexador (05/12/2026): a lógica pura da lista de conferência.
    'anxTx', 'anxFatias', 'anxMotivoSug', 'anxConfTxt', 'anxOpcoes', 'anxValido', 'anxBotao', 'anxSemTipo', 'anxNumeros', 'anxCorpoMover', 'anxRecusa', 'anxAplicar', 'anxMesclar', 'anxComSugestao',
    'anxTxN', 'anxErroDe', 'anxNormaliza', 'anxParado', 'anxLote', 'anxPrazoMover', 'anxAvisoLote',
    // Anexador no topo (05/12/2026): formato, pergunta, seletor por etapa, caixa e compra.
    'anxVeValor', 'anxEhDestino', 'anxFormato', 'anxPassoDe', 'anxGrupos', 'anxTipoNaFrase', 'anxPergunta', 'anxPerguntaAberta', 'anxSemValorDestino', 'anxEtapasAbertas',
    'anxCaixaForm', 'anxCaixaFalta', 'anxCaixaFaltaTxt', 'anxCorpoLancamento', 'anxCod', 'anxErroCaixa', 'anxErroLancar', 'anxTipoDoc', 'anxRespCompra', 'anxRetoma', 'reais', 'anxResumoCaixa', 'anxAguarda', ...(o.mais ?? [])];
  const vars = ['FALTA_ROT', 'FALTA_BLOCO', 'TERMO_TEXTO', 'BLOCOS_P1', 'CHAVES_P1', 'ANX_SLOT', 'ANX_SLOTS_LENTOS', 'ANX_POR_SUGESTAO', 'ANX_POR_MOVER', 'ANX_TX',
    'ANX_XML_MAX', 'ANX_DESTINOS', 'ANX_COM_VALOR', 'ANX_PASSO_SLOT', 'ABAS_OBRA', ...(o.maisVars ?? [])];
  Object.assign(ctx, o.stubs ?? {});
  vm.runInContext(`var O = ${JSON.stringify({ card: 777, dados: o.dados ?? { etapa_atual: 1 }, fase2: o.fase2 ?? null, msg: '' })};\n${vars.map(extrair).join('\n')}\n${nomes.map(extrair).join('\n')}\n`, ctx);
  cena.ctx = ctx;
  return cena;
}
const esperar = (): Promise<void> => new Promise((r) => setImmediate(r));
const MOTIVO = 'Cliente com urgência: a Cemig já aprovou';

const etapa1 = { n: 1, nome: 'Venda', falta: 2, dono: [{ nome: 'nilce', iniciais: 'NI' }], conclui_por: ['Nilce'], itens: [
  { chave: 'telefone', texto: 'Telefone do cliente', feito: false, opcional: false }, { chave: 'valor', texto: 'Valor da venda', feito: false, opcional: false }, { chave: 'email', texto: 'E-mail', feito: true, opcional: false },
] };

describe('o termo (diálogo)', () => {
  let c: Cena;
  beforeEach(() => { c = montar({ dados: { etapa_atual: 1, etapas: [etapa1] } }); });
  const abrir = () => { vm.runInContext('termoEtapa(ETAPA1)', Object.assign(c.ctx, { ETAPA1: etapa1 })); return c.corpoDoc.achar('.jor-dlg') as No; };
  const botaoLiberar = (d: No) => d.achar_todos('button').find((b) => b.textContent === 'Liberar') as No;

  it('mostra o título, o texto fixo, as pendências e só habilita "Liberar" com motivo de 10 a 300 caracteres E o aceite marcado', () => {
    const d = abrir();
    expect(d).not.toBeNull();
    expect(d.getAttribute('role')).toBe('dialog');
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(d.achar('h3')!.textContent).toBe('Liberar por minha conta');
    const todo = d.textContent;
    expect(todo).toContain('Estou avançando sem concluir o que está pendente nesta etapa. Assumo a responsabilidade por esta decisão e sei que as pendências continuam aparecendo neste cliente.');
    expect(d.achar_todos('li').map((l) => l.textContent)).toEqual(['Confirmar a venda', 'Confirmar os dados do cliente']);   // o mesmo texto do "Para concluir, falta:", na ordem dos blocos da tela
    const ta = d.achar('textarea')!; const ck = d.achar('input')!; const ok = botaoLiberar(d);
    expect(ta.maxLength).toBe(300);
    expect(ck.type).toBe('checkbox');
    expect(ok.disabled).toBe(true);
    expect(ok.getAttribute('aria-disabled')).toBe('true');
    expect(c.corpoDoc.achar_todos('textarea').length).toBe(1);
    // curto + aceite: continua desabilitado
    ta.digitar('curto'); ck.marcar(true);
    expect(ok.disabled).toBe(true);
    expect(d.textContent).toContain('5/300 · mínimo 10');
    // motivo válido sem aceite: desabilitado
    ck.marcar(false); ta.digitar(MOTIVO);
    expect(ok.disabled).toBe(true);
    // os dois: habilita
    ck.marcar(true);
    expect(ok.disabled).toBe(false);
    expect(ok.getAttribute('aria-disabled')).toBe('false');
    // 9 caracteres, só espaços e 301 caracteres desabilitam de novo
    for (const ruim of ['123456789', '            ', 'x'.repeat(301)]) { ta.digitar(ruim); expect(ok.disabled).toBe(true); }
    ta.digitar('1234567890'); expect(ok.disabled).toBe(false);
    ta.digitar('y'.repeat(300)); expect(ok.disabled).toBe(false);
    expect(c.chamadas).toEqual([]);   // nada foi enviado até aqui
  });

  it('desabilitado não envia; habilitado envia o corpo certo (etapa, aceite true e o motivo aparado), fecha, avisa e recarrega a jornada', async () => {
    const d = abrir();
    const ta = d.achar('textarea')!; const ck = d.achar('input')!; const ok = botaoLiberar(d);
    ta.digitar(`  ${MOTIVO}  `);
    ok.click();   // sem o aceite: nada
    expect(c.chamadas).toEqual([]);
    ck.marcar(true);
    ok.click();
    expect(ok.disabled).toBe(true);   // duplo clique não reenvia
    ok.click();
    await esperar();
    expect(c.chamadas).toEqual([{ rota: '/gerador/jornada-solar/obra/777/liberar', metodo: 'POST', corpo: { etapa: 1, aceite: true, motivo: MOTIVO }, ms: 200000 }]);
    expect(c.corpoDoc.achar('.jor-dlg')).toBeNull();
    expect(c.recargas).toHaveLength(1);
    expect(c.toasts).toEqual(['Etapa liberada por sua conta. As pendências continuam aparecendo.']);
  });

  it('o servidor recusa: o diálogo fica aberto com a mensagem e o botão volta; o aviso do servidor (termo não gravado) vira o aviso na tela', async () => {
    c.resposta = { status: 409, json: { ok: false, error: 'Nada pendente: conclua normalmente.' } };
    const d = abrir();
    d.achar('textarea')!.digitar(MOTIVO); d.achar('input')!.marcar(true);
    botaoLiberar(d).click();
    await esperar();
    expect(c.corpoDoc.achar('.jor-dlg')).not.toBeNull();
    expect(d.achar('.jor-erro')!.textContent).toBe('Nada pendente: conclua normalmente.');
    expect(botaoLiberar(d).disabled).toBe(false);
    expect(c.recargas).toHaveLength(0);
    c.resposta = { status: 200, json: { ok: true, aviso: 'A etapa foi liberada, mas não consegui gravar o termo agora. Avise o administrador.' } };
    botaoLiberar(d).click();
    await esperar();
    expect(c.toasts).toEqual(['A etapa foi liberada, mas não consegui gravar o termo agora. Avise o administrador.']);
    expect(c.recargas).toHaveLength(1);
  });

  it('Esc fecha, o foco vai para o motivo e Cancelar fecha sem enviar', () => {
    let d = abrir();
    expect((globalThis as any).__foco).toBe(d.achar('textarea'));
    for (const f of c.ouvintesDoc.keydown ?? []) f({ key: 'Escape' });
    expect(c.corpoDoc.achar('.jor-dlg')).toBeNull();
    d = abrir();
    d.achar_todos('button').find((b) => b.textContent === 'Cancelar')!.click();
    expect(c.corpoDoc.achar('.jor-dlg')).toBeNull();
    expect(c.chamadas).toEqual([]);
  });

  it('a chamada REJEITA (rede caiu): o botão volta, a mensagem fica no diálogo e dá para tentar de novo', async () => {
    c.rejeitar = true;
    const d = abrir();
    d.achar('textarea')!.digitar(MOTIVO); d.achar('input')!.marcar(true);
    botaoLiberar(d).click();
    expect(botaoLiberar(d).disabled).toBe(true);
    await esperar();
    expect(c.corpoDoc.achar('.jor-dlg')).not.toBeNull();
    expect(botaoLiberar(d).disabled).toBe(false);
    expect(botaoLiberar(d).getAttribute('aria-disabled')).toBe('false');
    expect(d.achar('.jor-erro')!.textContent).toBe('Não consegui liberar agora. Tente de novo.');
    expect(c.recargas).toHaveLength(0);
    c.rejeitar = false;
    botaoLiberar(d).click();
    await esperar();
    expect(c.corpoDoc.achar('.jor-dlg')).toBeNull();
    expect(c.recargas).toHaveLength(1);
  });

  it('as regras visuais só valem no diálogo do termo (classe `jor-dlg-termo`); o diálogo do ADM e os outros não a recebem', () => {
    expect(abrir().classList.contains('jor-dlg-termo')).toBe(true);
    for (const regra of ['.jor-dlg-termo>div{max-height:90vh;max-height:90dvh}', '.jor-dlg-termo .jor-dlg-bt{position:sticky;bottom:0;margin-top:auto;padding-top:10px;background:var(--n-sf)}',
      '.jor-dlg-termo .jor-termo-chk{min-height:44px}', '.jor-dlg-termo .jor-termo-chk input{width:20px;height:20px;flex:0 0 auto;accent-color:var(--io-marcado)}',
      '@media (max-width:760px){.jor-dlg-termo .jor-btn{min-height:44px}}']) expect(FONTE).toContain(regra);
    expect(FONTE).not.toMatch(/'\.jor-dlg>div\{max-height:90d?vh/);   // nenhuma regra nova solta nos outros diálogos
    const adm = montar({ dados: { etapa_atual: 5, etapas: [] }, fase2: { etapa_atual: 5, etapas: [], pode: { forcar: true } } });
    (vm.runInContext('botaoLiberarObra(5, "a 7 Logística", "x")', adm.ctx) as No).click();
    expect((adm.corpoDoc.achar('.jor-dlg') as No).classList.contains('jor-dlg-termo')).toBe(false);
  });

  it('foco: guarda quem abriu e devolve ao fechar por Esc, Cancelar, clique fora ou sucesso', async () => {
    const abrirDe = () => { const opener = new No('button'); opener.focus(); const d = abrir(); expect((globalThis as any).__foco).toBe(d.achar('textarea')); return { opener, d }; };
    // Esc
    let { opener } = abrirDe();
    for (const f of [...(c.ouvintesDoc.keydown ?? [])]) f({ key: 'Escape' });
    expect(c.corpoDoc.achar('.jor-dlg')).toBeNull();
    expect((globalThis as any).__foco).toBe(opener);
    expect(c.ouvintesDoc.keydown ?? []).toHaveLength(0);   // o prendedor de foco também saiu
    // Cancelar
    ({ opener } = abrirDe());
    (c.corpoDoc.achar('.jor-dlg') as No).achar_todos('button').find((b) => b.textContent === 'Cancelar')!.click();
    expect((globalThis as any).__foco).toBe(opener);
    expect(c.ouvintesDoc.keydown ?? []).toHaveLength(0);
    // clique fora
    ({ opener } = abrirDe());
    (c.corpoDoc.achar('.jor-dlg') as No).dispararEvento('click');
    expect((globalThis as any).__foco).toBe(opener);
    // sucesso
    let r = abrirDe(); opener = r.opener;
    r.d.achar('textarea')!.digitar(MOTIVO); r.d.achar('input')!.marcar(true);
    botaoLiberar(r.d).click();
    await esperar();
    expect(c.corpoDoc.achar('.jor-dlg')).toBeNull();
    expect((globalThis as any).__foco).toBe(opener);
    expect(c.ouvintesDoc.keydown ?? []).toHaveLength(0);
  });

  it('foco: Tab e Shift+Tab ficam presos no diálogo (textarea, caixa, Cancelar, Liberar e volta ao início); desabilitado fica fora da ordem', () => {
    const d = abrir();
    const ta = d.achar('textarea')!; const ck = d.achar('input')!;
    const cancelar = d.achar_todos('button').find((b) => b.textContent === 'Cancelar')!; const ok = botaoLiberar(d);
    const tab = (shiftKey: boolean): boolean => { let parou = false; for (const f of [...(c.ouvintesDoc.keydown ?? [])]) f({ key: 'Tab', shiftKey, preventDefault: () => { parou = true; } }); return parou; };
    // Liberar desabilitado: a ordem é textarea, caixa, Cancelar.
    cancelar.focus();
    expect(tab(false)).toBe(true); expect((globalThis as any).__foco).toBe(ta);
    ta.focus(); expect(tab(true)).toBe(true); expect((globalThis as any).__foco).toBe(cancelar);
    // Habilitado: textarea, caixa, Cancelar, Liberar.
    ta.digitar(MOTIVO); ck.marcar(true);
    ok.focus();
    expect(tab(false)).toBe(true); expect((globalThis as any).__foco).toBe(ta);   // do último volta ao primeiro
    ta.focus(); expect(tab(true)).toBe(true); expect((globalThis as any).__foco).toBe(ok);   // do primeiro volta ao último
    // No meio da ordem o navegador anda sozinho: não intercepta.
    ck.focus(); expect(tab(false)).toBe(false); expect(tab(true)).toBe(false);
    // Foco fora do diálogo: entra no primeiro.
    new No('a').focus(); expect(tab(false)).toBe(true); expect((globalThis as any).__foco).toBe(ta);
    // Outras teclas não mexem.
    ta.focus(); let parou = false; for (const f of [...(c.ouvintesDoc.keydown ?? [])]) f({ key: 'a', preventDefault: () => { parou = true; } });
    expect(parou).toBe(false);
  });

  it('etapas 4 a 7: o corpo vai para etapa-obra com forcar, aceite e motivo', async () => {
    c = montar({ dados: { etapa_atual: 5, etapas: [] }, fase2: { etapa_atual: 5, etapas: [{ n: 5, nome: 'Logística', itens: [{ chave: 'kit_nas_cargas', texto: 'Falta pôr o kit em uma carga', feito: false, nivel: 'obrigatorio' }] }] } });
    // as etapas 4 a 8 vêm do fase2 (`etapasMescladas` casa por `n`), sobre as 9 da Fase 1
    c.ctx.O.dados.etapas = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ n, nome: `E${n}` }));
    vm.runInContext('termoObra(5)', c.ctx);
    const d = c.corpoDoc.achar('.jor-dlg') as No;
    expect(d.achar_todos('li').map((l) => l.textContent)).toEqual(['Falta pôr o kit em uma carga']);
    d.achar('textarea')!.digitar(MOTIVO); d.achar('input')!.marcar(true);
    botaoLiberar(d).click();
    await esperar();
    expect(c.chamadas).toEqual([{ rota: '/gerador/jornada-solar/obra/777/etapa-obra', metodo: 'POST', corpo: { etapa: 5, forcar: true, aceite: true, motivo: MOTIVO }, ms: 60000 }]);
    expect(c.recargas).toHaveLength(1);
  });
});

describe('o botão: só com `pode.liberar`', () => {
  const rodape = (c: Cena, pode: Record<string, unknown>) => {
    const e = { ...etapa1 };
    const p = { id: 'p1', num: 1, titulo: 'Documentos', etapa: 1, api: true };
    const prox = { id: 'p3', num: 2, titulo: 'Contrato e assinaturas', etapa: 2, livre: true };
    Object.assign(c.ctx, { D: { pode }, P: p, M: { lista: [p, prox], ets: [e, { n: 2, nome: 'Assinaturas' }] } });
    return vm.runInContext('rodapePasso(D, P, M)', c.ctx) as No;
  };
  // Os atalhos do "Para concluir, falta" (jor-pe-at) têm o próprio teste; aqui contam só o Concluir e o Liberar.
  const acoes = (n: No) => n.achar_todos('button').filter((b) => !b.className.includes('jor-pe-at'));
  const rotulos = (n: No) => acoes(n).map((b) => b.textContent);

  it('etapas 1 a 3: aparece ao lado do "Concluir" desabilitado quando a etapa está em `pode.liberar`; sem ela (ou em outra etapa), não', () => {
    const c = montar({ dados: { etapa_atual: 1, etapas: [etapa1] } });
    const com = rodape(c, { concluir: [1], liberar: [1] });
    expect(rotulos(com)).toEqual(['Concluir e ir para o passo 2', 'Liberar a próxima etapa por minha conta']);
    const principal = acoes(com)[0];
    expect(principal.disabled).toBe(true);   // a sequência segue travada por padrão
    const link = acoes(com)[1];
    expect(link.className).toContain('jor-btn-link');
    link.click();
    expect(c.corpoDoc.achar('.jor-dlg')).not.toBeNull();
    for (const pode of [{ concluir: [1], liberar: [] }, { concluir: [1] }, { concluir: [1], liberar: [2, 3] }, { concluir: [], liberar: [] }]) {
      expect(rotulos(rodape(c, pode))).toEqual(['Concluir e ir para o passo 2']);
    }
  });

  it('etapas 4 a 7: o ADM segue com o diálogo de sempre; o dono não-ADM abre o termo; sem permissão, nada', () => {
    const base = { dados: { etapa_atual: 5, etapas: [] } };
    const botao = (fase2Pode: Record<string, unknown>): No | null => {
      const c = montar({ ...base, fase2: { etapa_atual: 5, etapas: [], pode: fase2Pode } });
      Object.assign(c.ctx, { CENA: c });
      return vm.runInContext('botaoLiberarObra(5, "a 7 Logística", "Abrir a próxima etapa mesmo assim (ADM)")', c.ctx);
    };
    const adm = botao({ forcar: true, liberar: [5] }) as No;
    expect(adm.textContent).toBe('Abrir a próxima etapa mesmo assim (ADM)');
    const dono = botao({ forcar: false, liberar: [5] }) as No;
    expect(dono.textContent).toBe('Liberar a próxima etapa por minha conta');
    expect(botao({ forcar: false, liberar: [6] })).toBeNull();
    expect(botao({ forcar: false, liberar: [] })).toBeNull();
    expect(botao({ forcar: false })).toBeNull();
    // clicar: o ADM abre o diálogo antigo (motivo opcional, sem aceite); o dono abre o termo
    const cAdm = montar({ ...base, fase2: { etapa_atual: 5, etapas: [], pode: { forcar: true, liberar: [5] } } });
    (vm.runInContext('botaoLiberarObra(5, "a 7 Logística", "x")', cAdm.ctx) as No).click();
    expect((cAdm.corpoDoc.achar('.jor-dlg') as No).achar('h3')!.textContent).toBe('Abrir a 7 Logística mesmo assim');
    expect((cAdm.corpoDoc.achar('.jor-dlg') as No).achar('input')).toBeNull();   // sem checkbox para o ADM
    const cDono = montar({ ...base, fase2: { etapa_atual: 5, etapas: [], pode: { forcar: false, liberar: [5] } } });
    cDono.ctx.O.dados.etapas = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ n, nome: `E${n}` }));
    (vm.runInContext('botaoLiberarObra(5, "a 7 Logística", "x")', cDono.ctx) as No).click();
    expect((cDono.corpoDoc.achar('.jor-dlg') as No).achar('h3')!.textContent).toBe('Liberar por minha conta');
    expect((cDono.corpoDoc.achar('.jor-dlg') as No).achar('input')!.type).toBe('checkbox');
  });
});

describe('a faixa da etapa liberada', () => {
  it('diz quem liberou, quando, o motivo e o que ficou pendente, sempre como texto (nunca HTML)', () => {
    const c = montar({});
    const lb = { etapa: 1, em: '2026-12-03T15:00:00.000Z', por: 'diego', motivo: 'Urgência <img src=x onerror=alert(1)>', pendentes: ['Telefone do cliente', 'Valor <b>da</b> venda'] };
    Object.assign(c.ctx, { P: { id: 'p1', etapa: 1, api: true }, M: { ets: [{ n: 1, liberacao: lb }] } });
    const f = vm.runInContext('faixaLiberada(P, M)', c.ctx) as No;
    const ps = f.achar_todos('p').map((p) => p.textContent);
    expect(ps).toEqual(['Liberada por Diego em 03/12: Urgência <img src=x onerror=alert(1)>', 'Pendente: Telefone do cliente, Valor <b>da</b> venda']);
    expect(f.achar_todos('span').map((x) => [x.className, x.textContent])).toEqual([['jor-libera-mo', 'Urgência <img src=x onerror=alert(1)>']]);   // o motivo em peso 400
    expect(f.achar('img')).toBeNull();
    expect(f.achar('b')).toBeNull();
    expect(f.getAttribute('role')).toBe('status');
  });
  it('sem liberação (ou passo que não é da api), não há faixa; sem pendentes, só a primeira linha; obra usa a etapa do passo', () => {
    const c = montar({});
    Object.assign(c.ctx, { P: { id: 'p1', etapa: 1, api: true }, M: { ets: [{ n: 1 }] } });
    expect(vm.runInContext('faixaLiberada(P, M)', c.ctx)).toBeNull();
    Object.assign(c.ctx, { P: { id: 'p3', etapa: 2 }, M: { ets: [{ n: 1 }, { n: 2, liberacao: { em: '2026-12-03T15:00:00.000Z', por: 'x', motivo: 'm', pendentes: [] } }] } });
    expect(vm.runInContext('faixaLiberada(P, M)', c.ctx)).toBeNull();   // o p3 fecha pelos itens na tela, não pela api: sem faixa
    const ets = [4, 5, 6, 7].map((n) => ({ n, ...(n === 5 ? { liberacao: { etapa: 5, em: '2026-12-03T15:00:00.000Z', por: 'diego', motivo: 'Kit já está na obra', pendentes: [] } } : {}) }));
    Object.assign(c.ctx, { P: { id: 'logistica', obra: true, api: true, etapas: [5], etapa: 5 }, M: { ets: [{ n: 1 }, { n: 2 }, { n: 3 }, ...ets] } });
    const f = vm.runInContext('faixaLiberada(P, M)', c.ctx) as No;
    expect(f.achar_todos('p').map((p) => p.textContent)).toEqual(['Liberada por Diego em 03/12: Kit já está na obra']);
  });
});

describe('itens com vários arquivos na linha de documentos (frente e verso)', () => {
  class NoV extends No {
    get isConnected() { return true; }
    get firstChild() { return this.children[0] ?? null; }
    replaceChildren() { this.children = []; }
  }
  /** `anexo` é trocado por um bloco simples (o anexo comum já tem as suas provas); o resto vem do jornada.js de verdade. */
  function linha(o: { arquivos?: any[]; varios?: boolean; dossie?: any[]; origem?: string; slot?: string }) {
    const slot = o.slot ?? 'documento_titular_uc';
    const doc = { createElement: (t: string) => new NoV(t), createTextNode: (t: string) => String(t) };
    const ctx: Record<string, any> = { document: doc, console, String, Array, Object, Promise, Math, Number, JSON, RegExp, setTimeout, Date, PEDIDOS: [], ACEITA_PADRAO: 'image/*,application/pdf' };
    ctx.anexo = (slot: string, rot: string, tem: boolean, opts: any) => { const b = new NoV('div'); b.className = 'jor-anexo'; b.attrs['data-id'] = String(opts?.id ?? ''); b.attrs['data-rot'] = rot; b.attrs['data-tem'] = String(tem); return b; };
    ctx.enviarArquivo = () => undefined;
    vm.createContext(ctx);
    const st = { id: '7', carregando: false, docs: { pode: true, slots: o.varios === undefined ? [] : [{ chave: slot, varios: o.varios }], arquivos: o.arquivos ?? [], dossie: { arquivos: o.dossie ?? [] } } };
    vm.runInContext(`var O = ${JSON.stringify({ card: 7, dados: { origem_slots: o.origem ? { [slot]: o.origem } : {} }, ocupSlot: {}, erroSlot: {} })};\nvar vdcEst = ${JSON.stringify(st)};\n`
      + ['SLOTS_VARIOS'].map(extrair).join('\n') + '\n'
      + ['el', 'quadroDoCard', 'arquivoDoSlot', 'slotVarios', 'botaoAdicionar', 'anexoDoSlot'].map(extrair).join('\n'), ctx);
    return vm.runInContext(`anexoDoSlot(${JSON.stringify(slot)}, "Documento do titular", true)`, ctx) as No;
  }
  const botoes = (r: No) => r.achar_todos('button').filter((b) => b.className.includes('jor-anexo-mais'));
  const f = (id: number, slot = 'documento_titular_uc') => ({ id, slot, nome: `arq${id}.jpg` });

  it('2 arquivos do card: 2 anexos (cada um com o seu id) e 1 botão "Adicionar outro arquivo"', () => {
    const r = linha({ arquivos: [f(1), f(2)], varios: true });
    expect(r.achar_todos('.jor-anexo').map((a) => a.getAttribute('data-id'))).toEqual(['1', '2']);
    expect(r.achar_todos('.jor-anexo').map((a) => a.getAttribute('data-rot'))).toEqual(['Documento do titular, arquivo 1', 'Documento do titular, arquivo 2']);
    const b = botoes(r);
    expect(b).toHaveLength(1);
    expect(b[0].textContent).toBe('Adicionar outro arquivo (ex.: verso)');
    expect(b[0].type).toBe('button');
    const inp = r.achar('input')!;
    expect((inp as any).multiple).toBe(true);
  });

  it('só a frente do dossiê da proposta (sem arquivo do card): o anexo de leitura e, logo abaixo, o botão de somar o verso', () => {
    const r = linha({ arquivos: [], varios: true, origem: 'dossie', dossie: [{ slot: 'documento_titular_uc', url: 'https://x/y.jpg' }] });
    expect(r.achar_todos('.jor-anexo')).toHaveLength(1);
    expect(botoes(r)).toHaveLength(1);
    expect(r.children.map((c) => (c as No).className)).toEqual(['jor-anexo', 'jor-anexo-mais-w']);
  });

  it('sem nenhum arquivo: só o anexo comum, sem o botão de somar', () => {
    const r = linha({ arquivos: [], varios: true });
    expect(r.achar_todos('.jor-anexo')).toHaveLength(1);
    expect(botoes(r)).toHaveLength(0);
  });

  it('o quadro diz que o item não aceita vários (api antiga): o anexo comum, sem o botão (evita 409)', () => {
    const r = linha({ arquivos: [f(1)], varios: false });
    expect(r.achar_todos('.jor-anexo')).toHaveLength(1);
    expect(botoes(r)).toHaveLength(0);
  });

  it('documento_titular (CNH do contratante) com 2 arquivos: 2 anexos e 1 botão "Adicionar outro arquivo"', () => {
    const r = linha({ slot: 'documento_titular', arquivos: [f(1, 'documento_titular'), f(2, 'documento_titular')], varios: true });
    expect(r.achar_todos('.jor-anexo').map((a) => a.getAttribute('data-id'))).toEqual(['1', '2']);
    expect(botoes(r)).toHaveLength(1);
    expect(botoes(r)[0].textContent).toBe('Adicionar outro arquivo (ex.: verso)');
  });

  // Quadro sem o campo `varios` (antes de carregar): quem decide é a lista de reserva SLOTS_VARIOS do jornada.js.
  it.each(['documento_titular', 'documento_financiamento', 'documento_avalista'])('%s sem a flag varios no quadro (lista de reserva): 2 arquivos, 2 anexos e 1 botão "Adicionar outro arquivo"', (slot) => {
    const r = linha({ slot, arquivos: [f(1, slot), f(2, slot)] });
    expect(r.achar_todos('.jor-anexo').map((a) => a.getAttribute('data-id'))).toEqual(['1', '2']);
    expect(botoes(r)).toHaveLength(1);
    expect(botoes(r)[0].textContent).toBe('Adicionar outro arquivo (ex.: verso)');
  });

  it('documento_financiamento com varios: false explícito (servidor antigo): 1 anexo e sem botão, mesmo estando na lista de reserva', () => {
    const r = linha({ slot: 'documento_financiamento', arquivos: [f(1, 'documento_financiamento')], varios: false });
    expect(r.achar_todos('.jor-anexo')).toHaveLength(1);
    expect(botoes(r)).toHaveLength(0);
  });

  it('a lista de reserva (antes do quadro) inclui documento_imovel', () => {
    expect(FONTE).toContain("'documento_outra_pessoa', 'documento_imovel']");
  });
});

describe('"Sua comissão" só para quem vendeu (04/12/2026)', () => {
  const ctx: Record<string, any> = {};
  vm.createContext(ctx);
  vm.runInContext(extrair('mostraSuaComissao'), ctx);
  const com = { papel: 'venda', nome: 'nilce', valor_centavos: 100_000, pb: 300 };
  const e1 = { n: 1, dono: [{ nome: 'nilce', iniciais: 'NI' }] };
  const mostra = (d: any) => (vm.runInContext('mostraSuaComissao', ctx) as (...a: any[]) => boolean)(d, com, e1);

  it('o vendedor vê; a Giovanna (que edita a venda de outra pessoa) e o ADM não veem; sem editar a venda, nem o vendedor', () => {
    expect(mostra({ sou_vendedor: true, pode: { editar_venda: true } })).toBe(true);
    expect(mostra({ sou_vendedor: false, pode: { editar_venda: true } })).toBe(false);   // Giovanna / ADM
    expect(mostra({ pode: { editar_venda: true } })).toBe(false);                        // servidor antigo: não mostra
    expect(mostra({ sou_vendedor: true, pode: { editar_venda: false } })).toBe(false);
  });
  it('só a comissão do dono da etapa 1 conta', () => {
    const f = vm.runInContext('mostraSuaComissao', ctx) as (...a: any[]) => boolean;
    expect(f({ sou_vendedor: true, pode: { editar_venda: true } }, { ...com, nome: 'outra' }, e1)).toBe(false);
    expect(f({ sou_vendedor: true, pode: { editar_venda: true } }, null, e1)).toBe(false);
  });
});

// ── A etapa 1 em 4 passos (04/12/2026): o passo 1 junta documentos, venda fechada, cliente e papéis ──────────────────────
describe('o passo 1 novo', () => {
  const vazio = () => undefined;
  const etapas3 = [1, 2, 3].map((n) => ({ n, nome: `E${n}`, falta: 0, itens: [] }));

  it('os passos são numerados de 1 a 4 pela posição; as abas da obra viram 5 a 8; o id antigo p2 abre o p1', () => {
    const c = montar({ dados: { etapa_atual: 1, etapas: etapas3 }, mais: ['modelo', 'abaAtual', 'passoPorId', 'ehComissionamento'], maisVars: ['ABAS_OBRA'],
      stubs: { corpoP1: vazio, corpoP3: vazio, corpoP4: vazio, corpoP5: vazio, corpoAbaObra: vazio, pendentesDe: () => [], faltaDoP3: () => ['x'] } });
    const m = vm.runInContext('modelo(O.dados)', c.ctx) as { lista: Array<{ id: string; num: number; titulo: string; etapa: number }>; atual: string };
    expect(m.lista.map((p) => [p.id, p.num])).toEqual([['p1', 1], ['p3', 2], ['p4', 3], ['p5', 4], ['e4', 5], ['e5', 6], ['e6', 7], ['e7', 8]]);
    expect(m.lista.map((p) => p.titulo).slice(0, 4)).toEqual(['Documentos', 'Contrato e assinaturas', 'Vistoria', 'Homologação']);
    expect(m.lista.filter((p) => p.id === 'p2')).toEqual([]);
    expect(m.lista.map((p) => p.etapa).slice(0, 4)).toEqual([1, 2, 2, 3]);
    expect(m.atual).toBe('p1');
    expect(vm.runInContext('abaAtual("p2")', c.ctx)).toBe('p1');
    expect(vm.runInContext('abaAtual("p3")', c.ctx)).toBe('p3');
    expect(vm.runInContext('ehComissionamento({ id: "e7" })', c.ctx)).toBe(true);
    expect(vm.runInContext('ehComissionamento({ id: "e6" })', c.ctx)).toBe(false);
  });

  it('a ordem dos blocos: Venda fechada, Documentos do cliente, Cliente, Contrato e procuração', () => {
    const marca = (k: string) => (cx: No) => { const n = new No('section'); n.id = k; cx.appendChild(n); };
    const c = montar({ dados: { etapa_atual: 1, etapas: etapas3 }, mais: ['corpoP1', 'blocoCompleto', 'itensPorChave', 'opc'], maisVars: ['TIT_P1'],
      stubs: { linhaLendo: () => null, pendentesDe: () => [], blocoVendaFechada: marca('venda'), blocoDocumentos: marca('documentos'), blocoCliente: marca('cliente'), blocoContrato: marca('papeis') } });
    const cx = new No('div'); Object.assign(c.ctx, { CX: cx });
    vm.runInContext('corpoP1(CX)', c.ctx);
    expect(cx.achar_todos('section').map((n) => n.id)).toEqual(['venda', 'documentos', 'cliente', 'papeis']);
    expect(vm.runInContext('BLOCOS_P1', c.ctx)).toEqual(['venda', 'documentos', 'cliente', 'papeis']);
  });

  describe('gerar, ver e enviar o contrato e a procuração', () => {
    const PAPEL = ['motivoGerar', 'semTravaDeConfirmacao', 'faltaConfirmarVenda', 'faltaConfirmarCliente', 'vendaConfirmada', 'clienteConfirmado', 'itemOk', 'itensDe', 'linhaPapel', 'papelVelho', 'podeVerPapel', 'extraDe', 'verPapel', 'gerarDeNovo', 'temSlot', 'marcaFalta', 'etq', 'etqFalta', 'negar'];
    const VARS = ['GERAR_VENDA', 'GERAR_CLIENTE', 'ROT_PAPEL', 'OQ_PAPEL', 'TXT_DESAT'];
    const cena = () => {
      const gerados: string[] = []; const impressos: Array<[string, string]> = []; const desenhos: number[] = [];
      const c = montar({ mais: PAPEL, maisVars: VARS,
        stubs: { exigido: () => true, quadroDoCard: () => null, abrirBloco: vazio, enviarPapel: vazio, desenharObra: () => { desenhos.push(1); },
          gerarPapel: (t: string) => { gerados.push(t); }, imprimir: (_c: string, _f: string, tit: string, sub: string) => { impressos.push([tit, sub]); } } });
      return { c, gerados, impressos, desenhos };
    };
    // A regra real: os itens da etapa 1 que a api manda (a mesma trava do POST .../papel).
    const itens = (feitos: string[]) => ['nome', 'telefone', 'endereco', 'endereco_usina', 'email', 'placas', 'inversor', 'valor', 'pagamento', 'papel_contrato', 'papel_procuracao']
      .map((chave) => ({ chave, texto: chave, feito: feitos.includes(chave) }));
    const VENDA = ['placas', 'inversor', 'valor', 'pagamento']; const CLI = ['nome', 'endereco'];
    const base = (feitos: string[], x: Record<string, unknown> = {}) => ({ pode: { gerar_papeis: true }, papeis: {}, slots: {}, etapas: [{ n: 1, itens: itens(feitos) }], ...x });
    const linha = (c: Cena, d: unknown, tipo: string, o: Record<string, unknown> = {}) => {
      Object.assign(c.ctx, { D: d, T: tipo, OP: o });
      return vm.runInContext('(function () { var m = motivoGerar(D); return { m: m, l: linhaPapel(D, T, Object.assign({ motivo: m, motivoId: "jor-mot-gerar" }, OP)) }; })()', c.ctx) as { m: string; l: No };
    };
    const rot = (l: No) => l.achar_todos('button').map((b) => b.textContent);
    const G = { gerado_em: '2026-12-04T13:00:00.000Z', por: 'nilce', desatualizado: false, guardado: true };

    it('a regra real: sem a venda (placas, inversor, valor, pagamento) e o cliente (nome, endereço) confirmados, o Gerar fica desligado com o motivo', () => {
      const { c, gerados } = cena();
      const casos: Array<[string[], string]> = [
        [[], 'Para gerar, confirme antes a venda fechada e o nome e o endereço do cliente.'],
        [[...VENDA, 'nome'], 'Para gerar, confirme antes o nome e o endereço do cliente.'],
        [[...CLI, 'placas', 'inversor', 'valor'], 'Para gerar, confirme antes a venda fechada.'],
      ];
      for (const [feitos, motivo] of casos) {
        for (const tipo of ['contrato', 'procuracao']) {
          const { m, l } = linha(c, base(feitos), tipo);
          expect(m).toBe(motivo);
          const g = l.achar_todos('button')[0];
          expect(g.textContent).toBe(tipo === 'contrato' ? 'Gerar o contrato' : 'Gerar a procuração');
          expect(g.disabled).toBe(true);
          expect(g.getAttribute('aria-describedby')).toBe('jor-mot-gerar');
          g.click();
        }
      }
      expect(gerados).toEqual([]);
      // telefone, e-mail e usina não travam o papel (a api também não trava)
      expect(linha(c, base([...VENDA, ...CLI]), 'contrato').m).toBe('');
      expect(linha(c, { ...base([...VENDA, ...CLI]), pode: {} }, 'contrato').m).toBe('Você não tem permissão para gerar os papéis.');
    });

    it('`pode.trava_confirmacao`: false (obra sem linha da jornada) liga o Gerar mesmo sem confirmação; true, ausente ou outra coisa continua desligado; a permissão e o resto seguem valendo', () => {
      const { c, gerados } = cena();
      for (const tipo of ['contrato', 'procuracao']) {
        const livre = linha(c, base([], { pode: { gerar_papeis: true, trava_confirmacao: false } }), tipo);
        expect(livre.m).toBe('');
        const g = livre.l.achar_todos('button')[0];
        expect(g.disabled).toBe(false);
        g.click();
        for (const trava of [true, undefined, 0, null, 'false']) {
          const x = linha(c, base([], { pode: { gerar_papeis: true, trava_confirmacao: trava } }), tipo);
          expect(x.m).toBe('Para gerar, confirme antes a venda fechada e o nome e o endereço do cliente.');
          expect(x.l.achar_todos('button')[0].disabled).toBe(true);
        }
      }
      expect(gerados).toEqual(['contrato', 'procuracao']);
      expect(linha(c, base([], { pode: { trava_confirmacao: false } }), 'contrato').m).toBe('Você não tem permissão para gerar os papéis.');
    });

    it('confirmados: o Gerar liga e chama o POST; gerado vira Ver e imprimir, Enviar ao cliente e Gerar de novo (quieto)', () => {
      const { c, gerados } = cena();
      const ok = linha(c, base([...VENDA, ...CLI]), 'contrato');
      const g = ok.l.achar_todos('button')[0];
      expect(g.disabled).toBe(false);
      g.click();
      expect(gerados).toEqual(['contrato']);
      expect(linha(c, base([...VENDA, ...CLI]), 'procuracao').l.achar('select')!.getAttribute('aria-label')).toBe('Modelo da procuração');
      const feito = linha(c, base([...VENDA, ...CLI], { papeis: { contrato: G } }), 'contrato');
      expect(rot(feito.l)).toEqual(['Ver e imprimir', 'Enviar ao cliente', 'Gerar de novo']);
      expect(feito.l.achar_todos('button')[2].className).toContain('jor-btn-link');
      expect(feito.l.achar('.jor-etq')!.textContent).toBe('Gerado em 04/12');
    });

    it('Ver e imprimir chama o GET do papel guardado e nunca o POST; mostra quando e quem gerou', async () => {
      const { c, gerados, impressos } = cena();
      c.resposta = { status: 200, json: { ok: true, tipo: 'contrato', conteudo: '<p>x</p>', formato: 'html', titulo: 'Contrato', gerado_em: '2026-12-04T13:00:00.000Z', por: 'nilce', desatualizado: false } };
      const { l } = linha(c, base([...VENDA, ...CLI], { papeis: { contrato: G } }), 'contrato');
      l.achar_todos('button')[0].click();
      await esperar(); await esperar();
      expect(c.chamadas.map((x) => [x.rota, x.metodo])).toEqual([['/gerador/jornada-solar/obra/777/papel/contrato', 'GET']]);
      expect(gerados).toEqual([]);
      expect(impressos).toEqual([['Contrato', 'Gerado em 04/12 por Nilce.']]);
    });

    it('Ver sem cópia guardada (404): a frase na linha do papel, sem gerar nada', async () => {
      const { c, gerados, desenhos } = cena();
      c.resposta = { status: 404, json: { ok: false, erro: 'Este papel não foi guardado. Gere de novo.' } };
      const d = base([...VENDA, ...CLI], { papeis: { contrato: G } });
      linha(c, d, 'contrato').l.achar_todos('button')[0].click();
      await esperar(); await esperar();
      expect(gerados).toEqual([]);
      expect(desenhos.length).toBe(1);
      const de = linha(c, d, 'contrato').l.achar('.jor-erro')!;
      expect(de.textContent).toBe('Esta obra não tem cópia guardada do contrato. Gere de novo.');
      expect(de.getAttribute('role')).toBe('alert');
      // papel de antes da cópia (guardado: false): nem mostra o Ver
      expect(rot(linha(c, base([...VENDA, ...CLI], { papeis: { contrato: { ...G, guardado: false } } }), 'contrato').l)).toEqual(['Enviar ao cliente', 'Gerar de novo']);
    });

    it('Gerar de novo pede confirmação antes de chamar o POST', () => {
      const { c, gerados } = cena();
      const { l } = linha(c, base([...VENDA, ...CLI], { papeis: { contrato: G } }), 'contrato');
      l.achar_todos('button')[2].click();
      const dlg = c.corpoDoc.achar('.jor-dlg') as No;
      expect(dlg.achar('h3')!.textContent).toBe('Gerar o contrato de novo?');
      expect(dlg.textContent).toContain('Isto substitui o contrato guardado por um novo, com os dados de agora.');
      expect(gerados).toEqual([]);
      dlg.achar_todos('button').filter((b) => b.textContent === 'Gerar de novo')[0].click();
      expect(gerados).toEqual(['contrato']);
    });

    it('desatualizado: Gerar de novo em destaque, Enviar desligado com o motivo; o Ver continua', () => {
      const { c } = cena();
      const { l } = linha(c, base([...VENDA, ...CLI], { papeis: { contrato: { ...G, desatualizado: true } } }), 'contrato');
      expect(rot(l)).toEqual(['Gerar de novo', 'Ver e imprimir', 'Enviar ao cliente']);
      const [gn, ver, env] = l.achar_todos('button');
      expect(gn.className).toContain('jor-btn-pri');
      expect(ver.disabled).toBe(false);
      expect(env.disabled).toBe(true);
      expect(env.getAttribute('aria-describedby')).toBe('jor-pp-av-contrato');
      expect(l.achar('.jor-pp-av')!.textContent).toBe('Desatualizado: a venda ou os dados mudaram depois de gerar. Gere de novo antes de enviar.');
      expect(l.achar('.jor-etq')!.textContent).toBe('Gerado em 04/12, desatualizado');
      // no passo 2 (resumo) só Ver e Enviar, nunca gerar
      expect(rot(linha(c, base([...VENDA, ...CLI], { papeis: { contrato: { ...G, desatualizado: true } } }), 'contrato', { resumo: true }).l)).toEqual(['Ver e imprimir', 'Enviar ao cliente']);
    });

    it('contrato feito fora anexado: não pede para gerar, mostra "Feito fora, anexado"', () => {
      const { c } = cena();
      const { l } = linha(c, base([...VENDA, ...CLI], { slots: { contrato_externo: true } }), 'contrato');
      expect(l.achar('.jor-etq')!.textContent).toBe('Feito fora, anexado');
      expect(rot(l)).toEqual(['Gerar mesmo assim']);
    });
  });

  describe('as mensagens do Enviar ao cliente (texto do redator)', () => {
    const cena = (nome: string, tel: string) => {
      const abertos: string[] = [];
      const c = montar({ mais: ['mensagemPapel', 'enviarPapel', 'primeiroNome', 'telefoneWa', 'soDig', 'abrirWa'], stubs: { window: { open: (u: string) => { abertos.push(u); } }, copiarTexto: () => Promise.resolve(true) } });
      Object.assign(c.ctx, { D: { dados_cliente: { nome, telefone: tel }, card: { cliente: nome } } });
      return { c, abertos };
    };
    const msg = (c: Cena, tipo: string, oq?: string) => vm.runInContext(`mensagemPapel(D, ${JSON.stringify(tipo)}, ${JSON.stringify(oq ?? '')})`, c.ctx) as string;
    it('com o primeiro nome', () => {
      const { c } = cena('marcos vinícius andrade', '(34) 99999-0000');
      expect(msg(c, 'contrato')).toBe('Olá, Marcos.\nSegue o contrato do seu projeto de energia solar.\nConfira com calma se os seus dados estão corretos.\nEstando tudo certo, é só assinar e me devolver por aqui, em foto nítida ou PDF.\nQualquer dúvida, estou à disposição.');
      expect(msg(c, 'procuracao')).toBe('Olá, Marcos.\nSegue a procuração do seu projeto de energia solar.\nEla autoriza a nossa empresa a cuidar da papelada de ligação junto à distribuidora de energia, em seu nome.\nÉ só assinar e me devolver por aqui, em foto nítida ou PDF.\nQualquer dúvida, estou à disposição.');
      expect(msg(c, 'ambos')).toBe('Olá, Marcos.\nSeguem o contrato e a procuração do seu projeto de energia solar.\nConfira os dados do contrato com calma.\nA procuração autoriza a nossa empresa a cuidar da papelada de ligação junto à distribuidora de energia, em seu nome.\nEstando tudo certo, é só assinar os dois e me devolver por aqui, em foto nítida ou PDF.');
      expect(msg(c, 'lembrete', 'o contrato e a procuração')).toBe('Olá, Marcos, tudo bem?\nSó um lembrete sobre o contrato e a procuração que te enviei.\nQuando puder, assine e devolva por aqui, em foto nítida ou PDF.\nQualquer dúvida, é só me chamar.');
    });
    it('sem o primeiro nome, a primeira linha vira "Olá, tudo bem?"', () => {
      const { c } = cena('', '');
      expect(msg(c, 'contrato').split('\n')[0]).toBe('Olá, tudo bem?');
      expect(msg(c, 'ambos').split('\n')[0]).toBe('Olá, tudo bem?');
      expect(msg(c, 'lembrete', 'a procuração')).toBe('Olá, tudo bem?\nSó um lembrete sobre a procuração que te enviei.\nQuando puder, assine e devolva por aqui, em foto nítida ou PDF.\nQualquer dúvida, é só me chamar.');
    });
    it('o wa.me leva o telefone do cadastro e o texto codificado', () => {
      const { c, abertos } = cena('Marcos', '(34) 99999-0000');
      vm.runInContext('enviarPapel(D, "ambos")', c.ctx);
      expect(abertos).toEqual(['https://wa.me/5534999990000?text=' + encodeURIComponent(msg(c, 'ambos'))]);
      expect(c.toasts).toEqual(['WhatsApp aberto. Anexe os PDFs do contrato e da procuração na conversa.']);
    });
  });

  describe('o editor do kit (PUT /venda)', () => {
    const KIT = ['editorKit', 'campoRot', 'marcaFalta', 'etq', 'kitAtual', 'kitDaProposta', 'lerKitTxt', 'txtItemKit'];
    const d = { venda: { kit: { placas: { qtd: 10, modelo: 'Jinko Tiger Neo', potencia_w: 610 } } }, kit_proposta: { placas: '14 × Canadian HiKu7 590 W', inversor: '1 × Growatt MIN 8000TL-X' },
      kit_vendido: { placas: '10 × Jinko Tiger Neo 610 W', inversor: '1 × Growatt MIN 8000TL-X', editado: ['placas'], faltando: [], manual: [] } };
    const abrir = (dd: unknown = d) => {
      const c = montar({ mais: KIT, maisVars: ['KIT_ROT'] }); Object.assign(c.ctx, { D: dd });
      const ed = vm.runInContext('editorKit(D)', c.ctx) as { no: No; patch: () => any; erroCampo: (c: string | undefined, m: string) => boolean };
      const campo = (nome: string) => ed.no.achar_todos('input').filter((i) => (i as any).name === nome)[0];
      return { c, ed, campo };
    };
    it('sem mudança, nada; mudou só o inversor, só o inversor vai', () => {
      const { ed, campo } = abrir();
      expect(ed.patch()).toEqual({ patch: null });
      campo('kit-inversor-qtd').digitar('2');
      expect(JSON.parse(JSON.stringify(ed.patch()))).toEqual({ patch: { inversor: { qtd: 2, modelo: 'Growatt MIN 8000TL-X' } } });
    });
    it('null só pelo "Voltar ao da proposta"; apagar os três campos não some calado', () => {
      const { ed, campo } = abrir();
      ['kit-placas-qtd', 'kit-placas-modelo', 'kit-placas-potencia'].forEach((n) => { campo(n).value = ''; });
      const r = ed.patch();
      expect(r.patch).toBeUndefined();
      expect(r.erro).toBe('Placas: para voltar ao da proposta, use Voltar ao da proposta.');
      const volta = ed.no.achar_todos('button').filter((b) => b.textContent === 'Voltar ao da proposta')[0];
      expect(volta.getAttribute('aria-label')).toBe('Voltar as placas ao da proposta');
      volta.click();
      expect(JSON.parse(JSON.stringify(ed.patch()))).toEqual({ patch: { placas: null } });
      // item que não foi editado, apagado: pede o que falta
      const { ed: ed2, campo: c2 } = abrir();
      ['kit-inversor-qtd', 'kit-inversor-modelo'].forEach((n) => { c2(n).value = ''; });
      expect(ed2.patch().erro).toBe('Inversor: preencha a quantidade e o modelo.');
    });
    it('o 400 da api com `campo`: potência, quantidade e modelo vão para o campo certo; sem `campo`, não', () => {
      const { ed, campo } = abrir();
      campo('kit-placas-modelo').digitar('Risen Titan');
      expect(campo('kit-placas-potencia').value).toBe('');   // modelo novo esvazia a potência
      ed.patch();
      expect(ed.erroCampo('potencia', 'Informe a potência de cada placa, em watts.')).toBe(true);
      expect(ed.no.achar('.jor-erro')!.textContent).toBe('Informe a potência de cada placa, em watts.');
      expect(campo('kit-placas-potencia').className).toContain('jor-fx-ob');
      const { ed: e2, campo: c2 } = abrir();
      c2('kit-inversor-qtd').digitar('3'); e2.patch();
      expect(e2.erroCampo('qtd', 'Quantidade inválida.')).toBe(true);
      expect(c2('kit-inversor-qtd').className).toContain('jor-fx-ob');
      expect(e2.erroCampo(undefined, 'Outro erro.')).toBe(false);
    });
  });

  describe('o bloco completo recolhe numa linha', () => {
    it('venda completa vira linha-resumo; os blocos com falta ficam abertos; tocar abre', () => {
      const marca = (k: string) => (cx: No) => { const n = new No('section'); n.id = k; cx.appendChild(n); };
      const desenhos: number[] = [];
      const its = ['proposta', 'placas', 'inversor', 'valor', 'pagamento', 'prazo'].map((chave) => ({ chave, texto: chave, feito: true }))
        .concat([{ chave: 'documento', texto: 'CNH', feito: false }, { chave: 'nome', texto: 'Nome', feito: false }, { chave: 'papel_contrato', texto: 'Contrato', feito: false }]);
      const c = montar({ dados: { etapa_atual: 1, etapas: [{ n: 1, itens: its }] }, mais: ['corpoP1', 'blocoCompleto', 'blocoRecolhido', 'itensPorChave', 'opc'], maisVars: ['TIT_P1', 'ID_P1'],
        stubs: { setTimeout: () => 0, linhaLendo: () => null, pendentesDe: () => [], resumoBloco: () => 'R$ 48.900,00 · 14 × Canadian · confirmada', icone: () => new No('svg'), desenharObra: () => { desenhos.push(1); },
          blocoVendaFechada: marca('venda'), blocoDocumentos: marca('documentos'), blocoCliente: marca('cliente'), blocoContrato: marca('papeis') } });
      const cx = new No('div'); Object.assign(c.ctx, { CX: cx });
      vm.runInContext('corpoP1(CX)', c.ctx);
      const filhos = cx.children as No[];
      expect(filhos.map((n) => n.id)).toEqual(['jor-s-vendafechada', 'documentos', 'cliente', 'papeis']);
      const bt = filhos[0].achar('button')!;
      expect(filhos[0].className).toContain('jor-rec');
      expect(bt.getAttribute('aria-expanded')).toBe('false');
      expect(bt.textContent).toBe('Venda fechadaR$ 48.900,00 · 14 × Canadian · confirmadaAbrir');
      bt.click();
      expect(c.ctx.O.abertos.venda).toBe(true);
      expect(desenhos.length).toBe(1);
      const cx2 = new No('div'); Object.assign(c.ctx, { CX: cx2 });
      vm.runInContext('corpoP1(CX)', c.ctx);
      expect((cx2.children as No[]).map((n) => n.id)).toEqual(['venda', 'documentos', 'cliente', 'papeis']);
    });
  });

  describe('o rodapé do passo 1: a ordem da tela e o papel desatualizado', () => {
    it('lista na ordem dos blocos (venda, documentos, cliente, papéis) e pede para gerar de novo o desatualizado', () => {
      const c = montar({ dados: { etapa_atual: 1, etapas: [], papeis: { contrato: { gerado_em: '2026-12-04T13:00:00.000Z', desatualizado: true }, procuracao: null } } });
      const e = { n: 1, itens: ['nome', 'telefone', 'placas', 'financiamento', 'papel_contrato', 'papel_procuracao', 'documento'].map((chave) => ({ chave, texto: chave, feito: false })) };
      Object.assign(c.ctx, { E: e });
      expect(vm.runInContext('faltaDaEtapa(E)', c.ctx)).toEqual(['confirmar a venda', 'responder se tem financiamento', 'documentos e fotos do cliente', 'confirmar os dados do cliente', 'gerar o contrato de novo (os dados mudaram)', 'gerar a procuração']);
    });
  });

  // ── Rodada 3 (04/12/2026): a tela inicial mais curta, o Ver só para quem pode, o "?" ao toque e os atalhos do rodapé ──────────
  describe('a linha de documento: nome curto, situação e um Anexar', () => {
    const cena = (rec: boolean, ped: Record<string, unknown> | null = null) => {
      const c = montar({ mais: ['linhaDoc', 'anexoDoSlot', 'anexo', 'seletor', 'marcaFalta', 'etq', 'etqFalta'], maisVars: ['PEDIDOS'],
        stubs: { docRecebido: () => rec, slotDoc: (_d: unknown, p: { item: string }) => p.item, slotVarios: () => false, podeMexer: () => false, icone: () => new No('svg'), dataBr: () => '03/12/2026',
          ACEITA_PADRAO: 'image/*,application/pdf', arquivoDoSlot: () => ({ nome: 'fachada.jpg', url: 'https://x/fachada.jpg', em: '2026-12-03T14:00:00Z' }), enviarArquivo: () => undefined, setTimeout: () => 0, Date } });
      Object.assign(c.ctx.O, { ocupSlot: {}, erroSlot: {}, linkReg: {}, linkEd: {} });
      Object.assign(c.ctx, { D: { pedidos: ped ? { pedido_fachada: ped, pedido_cnh: ped } : {} } });
      return c;
    };
    const linha = (c: Cena, item: string) => vm.runInContext(`linhaDoc(D, PEDIDOS.filter(function (p) { return p.item === ${JSON.stringify(item)}; })[0])`, c.ctx) as No;
    it('falta: "Falta" e um Anexar só (com o nome inteiro no rótulo), que abre o seletor do aparelho', () => {
      const l = linha(cena(false), 'documento');
      expect(l.className).toContain('jor-dl');
      expect(l.className).toContain('jor-fx-ob');
      expect(l.achar('.jor-doc-nome')!.textContent).toBe('CNH ou identidade');
      expect(l.achar('.st')!.textContent).toBe('Falta');
      const bts = l.achar_todos('label');
      expect(bts.map((b) => b.textContent)).toEqual(['Anexar']);
      expect(bts[0].getAttribute('role')).toBe('button');
      expect(bts[0].getAttribute('aria-label')).toBe('Anexar: CNH ou identidade');
      const inp = l.achar('input')!;
      expect(inp.type).toBe('file');
      expect(inp.accept).toBe('image/*,application/pdf');
      expect(inp.getAttribute('capture')).toBeNull();   // sem forçar a câmera: o aparelho oferece câmera, galeria e arquivos
    });
    it('foto: nome curto na grade (o nome inteiro no title e no rótulo do Anexar); pedido mostra a data', () => {
      const l = linha(cena(false, { em: '2026-12-03T10:00:00Z' }), 'fachada');
      expect(l.className).toContain('jor-ft');
      expect(l.achar('.jor-doc-nome')!.textContent).toBe('Fachada');
      expect(l.achar('.jor-doc-nome')!.title).toBe('Foto da fachada');
      expect(l.achar('.st')!.textContent).toBe('Pedido em 03/12');
      expect(l.achar('label')!.getAttribute('aria-label')).toBe('Anexar: Foto da fachada');
    });
    it('recebido: "Recebido", a miniatura e nenhum Anexar; a linha não pinta falta', () => {
      const l = linha(cena(true), 'fachada');
      expect(l.className).toContain('tem');
      expect(l.className).not.toContain('jor-fx-ob');
      expect(l.achar('.st')!.textContent).toBe('Recebido');
      expect(l.achar('.jor-anexo-ok')).not.toBeNull();
      expect(l.achar('img')).not.toBeNull();
      expect(l.achar_todos('label')).toEqual([]);
    });
    it('as 4 fotos vão na grade e os 2 documentos ficam em linha', () => {
      const c = cena(false);
      expect(vm.runInContext('PEDIDOS.filter(function (p) { return p.foto; }).map(function (p) { return p.item; })', c.ctx)).toEqual(['fachada', 'padrao', 'disjuntor', 'medidor']);
      expect(vm.runInContext('PEDIDOS.filter(function (p) { return !p.foto; }).map(function (p) { return p.item; })', c.ctx)).toEqual(['documento', 'conta_luz']);
    });
  });

  describe('a lista ao cliente começa recolhida', () => {
    it('uma linha que abre; aberta, mostra o que vai e os botões', () => {
      const desenhos: number[] = [];
      const c = montar({ mais: ['blocoMandarLista', 'mensagemPedido', 'primeiroNome', 'telefoneWa', 'soDig', 'etq'], maisVars: ['PEDIDOS'],
        stubs: { docRecebido: () => false, temSlot: () => false, tipoFin: () => 'nao', desenharObra: () => { desenhos.push(1); }, window: { scrollBy: () => undefined } } });
      Object.assign(c.ctx, { D: { excedente: 'nao', dados_cliente: { nome: 'Marcos', telefone: '(34) 99999-0000' } } });
      const fechado = vm.runInContext('blocoMandarLista(D)', c.ctx) as No;
      const bt = fechado.achar('.jor-mandar-bt')!;
      expect(bt.tagName).toBe('BUTTON');
      expect(bt.getAttribute('aria-expanded')).toBe('false');
      expect(bt.textContent).toBe('Mandar a lista de documentos ao cliente6 itens para pedir');
      expect(fechado.achar('.jor-vai')).toBeNull();
      expect(fechado.achar_todos('button').length).toBe(1);
      bt.click();
      expect(c.ctx.O.listaAberta).toBe('777');
      expect(desenhos.length).toBe(1);
      const aberto = vm.runInContext('blocoMandarLista(D)', c.ctx) as No;
      expect(aberto.achar('.jor-mandar-bt')!.getAttribute('aria-expanded')).toBe('true');
      expect(aberto.achar_todos('li').length).toBe(6);
      expect(aberto.achar_todos('button').map((b) => b.textContent)).toEqual(['Mandar a lista de documentos ao cliente6 itens para pedir', 'WhatsApp', 'Copiar']);
    });
  });

  describe('o contrato espera numa linha enquanto não dá para gerar', () => {
    const cena = () => montar({ mais: ['contratoEspera', 'linhaContratoEspera', 'blocoContrato', 'motivoGerar', 'semTravaDeConfirmacao', 'faltaConfirmarVenda', 'faltaConfirmarCliente', 'vendaConfirmada', 'clienteConfirmado', 'itemOk', 'itensDe', 'temSlot', 'itensPorChave'], maisVars: ['GERAR_VENDA', 'GERAR_CLIENTE'],
      stubs: { quadroDoCard: () => null, secao: (t: string) => { const n = new No('div'); const h = new No('h3'); h.textContent = t; n.appendChild(h); return n; }, vendaDe: () => ({ vede: true }), desenharObra: () => undefined, setTimeout: () => 0,
        subTitulo: () => { throw new Error('não deveria montar o cadastro'); } } });
    const itens = (feitos: string[]) => ['nome', 'endereco', 'placas', 'inversor', 'valor', 'pagamento', 'papel_contrato', 'papel_procuracao'].map((chave) => ({ chave, texto: chave, feito: feitos.includes(chave) }));
    const dd = (feitos: string[], x: Record<string, unknown> = {}) => ({ pode: { gerar_papeis: true }, papeis: {}, slots: {}, etapas: [{ n: 1, itens: itens(feitos) }], ...x });
    const bloco = (c: Cena, d: unknown) => { const cx = new No('div'); Object.assign(c.ctx, { D: d, CX: cx }); vm.runInContext('blocoContrato(CX, D, D.etapas[0])', c.ctx); return cx.children[0] as No; };
    it('nada confirmado: uma linha com o motivo, sem as duas portas nem o Gerar; o feito fora continua a um toque', () => {
      const c = cena();
      const b = bloco(c, dd([]));
      expect(b.id).toBe('jor-s-papeis');
      expect(b.achar('.jor-pap-esp-t')!.textContent).toBe('Confirme a venda e o cliente para gerar.');
      expect(b.achar('.jor-pap-esp-t')!.id).toBe('jor-mot-gerar');
      expect(b.achar('.jor-portas')).toBeNull();
      const bts = b.achar_todos('button');
      expect(bts.map((x) => x.textContent)).toEqual(['Tenho um contrato feito fora']);
      bts[0].click();
      expect(c.ctx.O.foraAberto).toBe(true);
    });
    it('sem a trava (`pode.trava_confirmacao === false`) o contrato não espera: abre o bloco do Gerar; com `true` continua na linha de espera', () => {
      const c = cena();
      Object.assign(c.ctx, { D: dd([], { pode: { gerar_papeis: true, trava_confirmacao: false } }) });
      expect(vm.runInContext('contratoEspera(D)', c.ctx)).toBe(false);
      expect(vm.runInContext('motivoGerar(D)', c.ctx)).toBe('');
      Object.assign(c.ctx, { D: dd([], { pode: { gerar_papeis: true, trava_confirmacao: true } }) });
      expect(vm.runInContext('contratoEspera(D)', c.ctx)).toBe(true);
      expect(bloco(c, dd([], { pode: { gerar_papeis: true, trava_confirmacao: true } })).achar('.jor-pap-esp-t')!.textContent).toBe('Confirme a venda e o cliente para gerar.');
    });
    it('o motivo diz o que falta: só a venda, só o cliente, ou a falta de permissão', () => {
      const c = cena();
      expect(bloco(c, dd(['nome', 'endereco'])).achar('.jor-pap-esp-t')!.textContent).toBe('Confirme a venda fechada para gerar.');
      expect(bloco(c, dd(['placas', 'inversor', 'valor', 'pagamento'])).achar('.jor-pap-esp-t')!.textContent).toBe('Confirme o nome e o endereço do cliente para gerar.');
      expect(bloco(c, dd([], { pode: {} })).achar('.jor-pap-esp-t')!.textContent).toBe('Você não tem permissão para gerar o contrato e a procuração.');
    });
    it('abre sozinho quando libera, e nunca esconde papel gerado, feito fora, recusa do servidor ou o feito fora aberto', () => {
      const c = cena();
      const tudo = ['nome', 'endereco', 'placas', 'inversor', 'valor', 'pagamento'];
      const espera = (d: unknown) => { Object.assign(c.ctx, { D: d }); return vm.runInContext('contratoEspera(D)', c.ctx); };
      expect(espera(dd([]))).toBe(true);
      expect(espera(dd(tudo))).toBe(false);
      expect(espera(dd([], { papeis: { contrato: { gerado_em: 'x' } } }))).toBe(false);
      expect(espera(dd([], { slots: { contrato_externo: true } }))).toBe(false);
      c.ctx.O.faltaGerar = { card: '777', falta: ['venda'] }; expect(espera(dd([]))).toBe(false); c.ctx.O.faltaGerar = null;
      c.ctx.O.foraAberto = true; expect(espera(dd([]))).toBe(false);
    });
  });

  describe('Ver e imprimir só para quem pode (pode.ver_papel)', () => {
    const G = { gerado_em: '2026-12-04T13:00:00.000Z', por: 'nilce', desatualizado: false, guardado: true };
    const rot = (vp: unknown, tipo: string, o: Record<string, unknown> = {}) => {
      const c = montar({ mais: ['linhaPapel', 'papelVelho', 'podeVerPapel', 'temSlot', 'etq', 'etqFalta', 'negar'], maisVars: ['ROT_PAPEL', 'OQ_PAPEL', 'TXT_DESAT'],
        stubs: { quadroDoCard: () => null, exigido: () => true, abrirBloco: () => undefined, enviarPapel: () => undefined, verPapel: () => undefined, gerarDeNovo: () => undefined } });
      Object.assign(c.ctx, { D: { pode: { gerar_papeis: true, ...(vp === undefined ? {} : { ver_papel: vp }) }, papeis: { contrato: G, procuracao: G }, slots: {} }, T: tipo, OP: o });
      return (vm.runInContext('linhaPapel(D, T, OP)', c.ctx) as No).achar_todos('button').map((b) => b.textContent);
    };
    it('false esconde o Ver; true mostra; sem o campo (servidor antigo), mostra como antes; vale no passo 2 também', () => {
      expect(rot({ contrato: false, procuracao: true, recibo: false }, 'contrato')).toEqual(['Enviar ao cliente', 'Gerar de novo']);
      expect(rot({ contrato: false, procuracao: true, recibo: false }, 'procuracao')).toEqual(['Ver e imprimir', 'Enviar ao cliente', 'Gerar de novo']);
      expect(rot(undefined, 'contrato')).toEqual(['Ver e imprimir', 'Enviar ao cliente', 'Gerar de novo']);
      expect(rot({}, 'contrato')).toEqual(['Ver e imprimir', 'Enviar ao cliente', 'Gerar de novo']);
      expect(rot({ contrato: false }, 'contrato', { resumo: true })).toEqual(['Enviar ao cliente']);
    });
  });

  describe('o "?" abre ao toque', () => {
    const toque = (b: No) => b.dispararEvento('click', { preventDefault: () => undefined, stopPropagation: () => undefined });
    it('toca: abre o balão (aria-expanded); toca de novo, fora ou Esc: fecha; Esc devolve o foco', () => {
      const c = montar({ mais: ['ajudaQ', 'fecharAjuda', 'ouvirAjuda'], stubs: { Q_ABERTO: null, Q_SEQ: 0, window: { innerWidth: 390 }, getComputedStyle: () => ({ left: '-120px' }) } });
      const w = vm.runInContext('ajudaQ("Excedente é a energia das placas que vai para outra conta.")', c.ctx) as No;
      const q = w.achar('button')!; const pop = w.achar('.jor-q-pop')!;
      expect(q.type).toBe('button');
      expect(q.getAttribute('aria-label')).toBe('Ajuda');
      expect(q.getAttribute('aria-controls')).toBe(pop.id);
      expect(q.getAttribute('aria-describedby')).toBe(pop.id);
      expect(pop.textContent).toBe('Excedente é a energia das placas que vai para outra conta.');
      expect(pop.hidden).toBe(true); expect(q.getAttribute('aria-expanded')).toBe('false');
      toque(q);
      expect(pop.hidden).toBe(false); expect(q.getAttribute('aria-expanded')).toBe('true');
      toque(q);
      expect(pop.hidden).toBe(true); expect(q.getAttribute('aria-expanded')).toBe('false');
      // abre; tocar no próprio balão não fecha; tocar fora fecha
      toque(q);
      for (const f of c.ouvintesDoc.click ?? []) f({ target: pop });
      expect(pop.hidden).toBe(false);
      for (const f of c.ouvintesDoc.click ?? []) f({ target: new No('div') });
      expect(pop.hidden).toBe(true); expect(q.getAttribute('aria-expanded')).toBe('false');
      // abre e Esc: fecha e o foco volta ao "?"
      toque(q);
      (globalThis as any).__foco = null;
      for (const f of c.ouvintesDoc.keydown ?? []) f({ key: 'Escape', preventDefault: () => undefined });
      expect(pop.hidden).toBe(true); expect(q.getAttribute('aria-expanded')).toBe('false');
      expect((globalThis as any).__foco).toBe(q);
      // um aberto por vez, e o ouvinte do documento entra uma vez só
      const w2 = vm.runInContext('ajudaQ("Outra ajuda.")', c.ctx) as No;
      toque(q); toque(w2.achar('button')!);
      expect(pop.hidden).toBe(true); expect(w2.achar('.jor-q-pop')!.hidden).toBe(false);
      expect((c.ouvintesDoc.click ?? []).length).toBe(1);
      expect(w2.achar('.jor-q-pop')!.id).not.toBe(pop.id);
    });
    it('o alvo do "?" tem 44 px (o círculo de 22 fica dentro)', () => {
      expect(FONTE).toContain("'.jor-q{display:inline-grid;place-items:center;width:44px;height:44px;");
    });
  });

  describe('as pendências do rodapé são atalhos', () => {
    const rodape = (c: Cena, e: Record<string, unknown>, pid = 'p1') => {
      const p = { id: pid, num: 1, titulo: 'Documentos', etapa: 1, api: true };
      const prox = { id: 'p3', num: 2, titulo: 'Contrato e assinaturas', etapa: 2 };
      Object.assign(c.ctx, { D: { pode: { concluir: [1] } }, P: p, M: { lista: [p, prox], ets: [e, { n: 2, nome: 'E2' }] } });
      return vm.runInContext('rodapePasso(D, P, M)', c.ctx) as No;
    };
    it('no passo 1, cada pendência é um botão que abre o bloco dela e rola até ele', () => {
      const abertos: string[] = [];
      const c = montar({ dados: { etapa_atual: 1, etapas: [etapa1] }, mais: ['concluir'], stubs: { abrirBloco: (k: string) => { abertos.push(k); } } });
      const e = { ...etapa1, falta: 4, itens: ['placas', 'documento', 'nome', 'papel_procuracao'].map((chave) => ({ chave, texto: chave, feito: false })) };
      const at = rodape(c, e).achar_todos('.jor-pe-at');
      expect(at.map((b) => b.tagName)).toEqual(['BUTTON', 'BUTTON', 'BUTTON', 'BUTTON']);
      expect(at.map((b) => b.type)).toEqual(['button', 'button', 'button', 'button']);
      expect(at.map((b) => b.getAttribute('aria-label'))).toEqual(['Confirmar a venda: ir até lá', 'Documentos e fotos do cliente: ir até lá', 'Confirmar os dados do cliente: ir até lá', 'Gerar a procuração: ir até lá']);
      at.forEach((b) => b.click());
      expect(abertos).toEqual(['venda', 'documentos', 'cliente', 'papeis']);
    });
    it('toda chave da etapa 1 leva ao bloco onde ela está na tela', () => {
      const c = montar({});
      const r = vm.runInContext('Object.keys(CHAVES_P1).map(function (k) { return CHAVES_P1[k].map(function (ch) { return [ch, k, blocoDaFalta(FALTA_ROT[ch])]; }); })', c.ctx) as Array<Array<[string, string, string]>>;
      for (const [ch, k, alvo] of r.flat()) expect([ch, alvo]).toEqual([ch, k]);
      expect(vm.runInContext('blocoDaFalta("gerar o contrato de novo (os dados mudaram)")', c.ctx)).toBe('papeis');
      expect(vm.runInContext('blocoDaFalta("o pendente do passo 1 (conta de luz)")', c.ctx)).toBe('documentos');
    });
    it('fora do passo 1, a pendência é texto simples, sem cara de botão', () => {
      const c = montar({ dados: { etapa_atual: 1, etapas: [etapa1] }, mais: ['concluir'] });
      const r = rodape(c, etapa1, 'p5');
      expect(r.achar_todos('.jor-pe-at')).toEqual([]);
      expect(r.achar_todos('li').map((l) => l.className)).toEqual(['tx', 'tx']);
    });
  });

  describe('o 403 do PUT /venda', () => {
    it('com o kit no pedido: "Você não pode alterar a venda deste cliente."; sem kit, a frase do servidor', () => {
      const c = montar({ mais: ['erroDaVenda'] });
      Object.assign(c.ctx, { R: { status: 403, json: { error: 'Você não pode alterar o valor desta venda.' } } });
      expect(vm.runInContext('erroDaVenda(R, { valor_centavos: 1, kit: { placas: null } })', c.ctx)).toBe('Você não pode alterar a venda deste cliente.');
      expect(vm.runInContext('erroDaVenda(R, { valor_centavos: 1 })', c.ctx)).toBe('Você não pode alterar o valor desta venda.');
      expect(vm.runInContext('erroDaVenda({ status: 500, json: {} }, { kit: {} })', c.ctx)).toBe('Não consegui salvar agora.');
    });
  });

  describe('o rodapé do passo 1 fecha a etapa 1 da api', () => {
    const rodape = (c: Cena, e: Record<string, unknown>) => {
      const p = { id: 'p1', num: 1, titulo: 'Documentos', etapa: 1, api: true };
      const prox = { id: 'p3', num: 2, titulo: 'Contrato e assinaturas', etapa: 2 };
      Object.assign(c.ctx, { D: { pode: { concluir: [1] } }, P: p, M: { lista: [p, prox], ets: [e, { n: 2, nome: 'E2' }] } });
      return vm.runInContext('rodapePasso(D, P, M)', c.ctx) as No;
    };
    it('com pendência: o Concluir fica desligado e diz o que falta', () => {
      const c = montar({ dados: { etapa_atual: 1, etapas: [etapa1] }, mais: ['concluir'] });
      const r = rodape(c, etapa1);
      const b = r.achar_todos('button').filter((x) => !x.className.includes('jor-pe-at'))[0];
      expect(b.textContent).toBe('Concluir e ir para o passo 2');
      expect(b.disabled).toBe(true);
      expect(b.getAttribute('aria-describedby')).toBe('jor-pe-motivo');
      expect(r.textContent).toContain('Para concluir, falta:');
    });
    it('completa: o Concluir chama a etapa 1 da api', async () => {
      const e = { ...etapa1, falta: 0, itens: etapa1.itens.map((i) => ({ ...i, feito: true })) };
      const c = montar({ dados: { etapa_atual: 1, etapas: [e] }, mais: ['concluir'], stubs: { desenharObra: vazio, window: { Jornada: { extras: {} } } } });
      const b = rodape(c, e).achar_todos('button')[0];
      expect(b.disabled).toBe(false);
      b.click();
      await esperar();
      expect(c.chamadas.map((x) => [x.rota, x.metodo, x.corpo])).toEqual([['/gerador/jornada-solar/obra/777/etapa', 'POST', { etapa: 1 }]]);
      expect(c.recargas.length).toBe(1);
    });
  });
});

describe('a trava do Gerar depois da recusa do servidor (05/12/2026)', () => {
  const vazio = () => undefined;
  const CHAVES = ['nome', 'endereco', 'placas', 'inversor', 'valor', 'pagamento'];
  const dados = (feitos: string[]) => ({ ok: true, etapas: [{ n: 1, itens: CHAVES.map((chave) => ({ chave, texto: chave, feito: feitos.includes(chave) })) }], pode: { gerar_papeis: true } });
  const MSG_GIOV = 'A venda precisa ser confirmada de novo. Peça à Giovanna ou ao ADM.';

  describe('gerarPapel: só o 409 com `falta` trava', () => {
    const cenaG = () => montar({ mais: ['gerarPapel', 'empresaDoAparelho', 'limparEmpresa'], stubs: { desenharObra: vazio, irPara: vazio, setTimeout: () => 0, imprimir: vazio } });
    const gerar = async (c: Cena, status: number, json: unknown) => {
      c.resposta = { status, json };
      const botao = new No('button');
      Object.assign(c.ctx, { B: botao });
      const r = await vm.runInContext('gerarPapel("contrato", {}, B)', c.ctx) as { ok: boolean; erro: string };
      return { r, botao };
    };
    it('queda de rede (status 0), 500, 403 e 413 só avisam: o Gerar não trava e o botão volta a valer', async () => {
      const casos: Array<[number, any, string]> = [
        [0, {}, 'Sem conexão. Tente de novo.'],
        [500, { error: 'Erro interno.' }, 'Erro interno.'],
        [403, { error: 'Só quem vê o valor da venda abre este papel.' }, 'Só quem vê o valor da venda abre este papel.'],
        [413, { error: 'O papel ficou grande demais para guardar.' }, 'O papel ficou grande demais para guardar.'],
        [500, {}, 'Não consegui gerar agora.'],
      ];
      for (const [status, json, texto] of casos) {
        const c = cenaG();
        const { r, botao } = await gerar(c, status, json);
        expect(c.ctx.O.faltaGerar, `status ${status}`).toBeFalsy();
        expect(r).toEqual({ ok: false, erro: texto });
        expect(c.toasts).toEqual([texto]);
        expect(botao.disabled).toBe(false);
      }
      // um 409 sem `falta` (cadastro incompleto, venda cancelada) também não trava
      const c2 = cenaG();
      await gerar(c2, 409, { error: 'Falta no cadastro: CPF ou CNPJ do contratante.', precisa: 'cadastro', faltam: ['CPF'] });
      expect(c2.ctx.O.faltaGerar).toBeFalsy();
      const c3 = cenaG();
      await gerar(c3, 409, { error: 'Venda cancelada.', falta: [] });
      expect(c3.ctx.O.faltaGerar).toBeFalsy();
    });
    it('409 com `falta` trava o Gerar: guarda o texto do servidor e o que falta (e não faz toast)', async () => {
      const c = cenaG();
      const { r } = await gerar(c, 409, { error: 'Confirme o nome e o endereço do cliente antes de gerar o papel.', falta: ['cliente'] });
      expect(c.ctx.O.faltaGerar).toMatchObject({ card: '777', tipo: 'contrato', texto: 'Confirme o nome e o endereço do cliente antes de gerar o papel.', falta: ['cliente'] });
      expect(r.ok).toBe(false);
      expect(c.toasts).toEqual([]);
    });
  });

  describe('o texto da trava na tela', () => {
    const cenaT = () => montar({ mais: ['textoTrava'] });
    const texto = (c: Cena, d: unknown, fg: unknown) => { Object.assign(c.ctx, { D: d, FG: fg }); return vm.runInContext('textoTrava(D, FG)', c.ctx); };
    it('quem não pode confirmar vê a frase do servidor (Giovanna ou ADM); quem pode vê "Confirme os dados acima primeiro."; sem recusa, nada', () => {
      const c = cenaT();
      const fg = { card: '777', texto: MSG_GIOV, falta: ['cliente'] };
      expect(texto(c, { pode: { gerar_papeis: true, confirmar: false } }, fg)).toBe(MSG_GIOV);
      expect(texto(c, { pode: { gerar_papeis: true, confirmar: true } }, fg)).toBe('Confirme os dados acima primeiro.');
      expect(texto(c, { pode: { gerar_papeis: true, confirmar: false } }, null)).toBe('');
    });
  });

  describe('carregarObra: a trava sai quando outra pessoa confirma', () => {
    const cenaC = (fg: unknown) => {
      const c = montar({ mais: ['carregarObra', 'vendaConfirmada', 'clienteConfirmado', 'itemOk', 'itensDe'], maisVars: ['GERAR_VENDA', 'GERAR_CLIENTE'],
        stubs: { acompanharLeitura: vazio, montarQuadro: vazio, desenharObra: vazio, sairDoQuadro: vazio, desenharFinalizada: vazio } });
      Object.assign(c.ctx.O, { seq: 0, obraNo: new No('div'), faltaGerar: fg });
      return c;
    };
    const recarregar = async (c: Cena, feitos: string[]) => { c.resposta = { status: 200, json: dados(feitos) }; await vm.runInContext('carregarObra()', c.ctx); };
    it('as confirmações fecharam (venda e cliente): a trava limpa', async () => {
      const c = cenaC({ card: '777', texto: MSG_GIOV, falta: ['venda', 'cliente'] });
      await recarregar(c, CHAVES);
      expect(c.ctx.O.faltaGerar).toBeNull();
      expect(c.ctx.O.dados.etapas[0].itens.length).toBe(6);
    });
    it('ainda falta algo do que o servidor apontou: a trava fica (e uma trava de outra obra não é tocada)', async () => {
      const c = cenaC({ card: '777', texto: MSG_GIOV, falta: ['venda', 'cliente'] });
      await recarregar(c, ['nome', 'endereco', 'placas', 'inversor', 'valor']);   // falta o pagamento
      expect(c.ctx.O.faltaGerar).toMatchObject({ card: '777', falta: ['venda', 'cliente'] });
      const c2 = cenaC({ card: '777', texto: 'x', falta: ['cliente'] });
      await recarregar(c2, ['placas', 'inversor', 'valor', 'pagamento']);   // a venda fechou, o cliente não
      expect(c2.ctx.O.faltaGerar).not.toBeNull();
      const c3 = cenaC({ card: '999', texto: 'x', falta: ['cliente'] });
      await recarregar(c3, CHAVES);
      expect(c3.ctx.O.faltaGerar).toMatchObject({ card: '999' });
    });
  });
});

describe('o Anexador: a lista de conferência (05/12/2026)', () => {
  const SLOTS = [
    { chave: 'documento_titular', rotulo: 'CNH ou documento pessoal do contratante', aceita: 'ambos', varios: true },
    { chave: 'conta_luz', rotulo: 'Conta de luz da unidade geradora (onde vão as placas)', aceita: 'ambos' },
    { chave: 'fachada', rotulo: 'Foto da fachada', aceita: 'imagem' },
    { chave: 'kmz', rotulo: 'KMZ do local', aceita: 'kmz', link: true },
    { chave: 'obra_foto', rotulo: 'Fotos da obra', aceita: 'imagem', varios: true, etapa: 6 },
    { chave: 'contrato_assinado', rotulo: 'Contrato assinado', aceita: 'ambos' },
    { chave: 'a_conferir', rotulo: 'Para conferir', aceita: 'ambos', varios: true },
  ];
  const fn = (): Record<string, any> => montar({}).ctx;
  const item = (id: string, slot = '', extra: Record<string, unknown> = {}) => ({ id, mime: 'image/jpeg', url: '', slot, sug: null, recusa: null, trocar: false, de: '', ...extra });
  const puro = (x: unknown): any => JSON.parse(JSON.stringify(x));   // o objeto nasce no vm: compara pelo conteúdo

  it('as sugestões vão de 3 em 3, em ordem', () => {
    const { anxFatias } = fn();
    expect(puro(anxFatias(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 3))).toEqual([['a', 'b', 'c'], ['d', 'e', 'f'], ['g']]);
    expect(puro(anxFatias(['a', 'b', 'c'], 3))).toEqual([['a', 'b', 'c']]);
    expect(puro(anxFatias([], 3))).toEqual([]);
  });

  it('o botão fica desligado e diz quantos tipos faltam', () => {
    const { anxBotao } = fn();
    expect(puro(anxBotao([item('1', 'conta_luz'), item('2')]))).toMatchObject({ txt: 'Falta 1 tipo para escolher', off: true, falta: 1 });
    expect(anxBotao([item('1'), item('2')]).txt).toBe('Faltam 2 tipos para escolher');
    expect(puro(anxBotao([item('1', 'conta_luz'), item('2', 'fachada')]))).toMatchObject({ txt: 'Confirmar e mover (2)', off: false, falta: 0 });
    expect(anxBotao([]).off).toBe(true);
  });

  it('recusado por lugar ocupado e sem "Substituir" fica fora do botão e do corpo; marcado, volta com `trocar`', () => {
    const { anxBotao, anxCorpoMover } = fn();
    const parado = item('2', 'fachada', { recusa: { motivo: 'slot_ocupado', rotulo: 'Foto da fachada', slot: 'fachada' } });
    expect(anxBotao([item('1', 'conta_luz'), parado]).txt).toBe('Confirmar e mover (1)');
    expect(puro(anxCorpoMover([item('1', 'conta_luz'), parado]))).toEqual([{ id: '1', slot: 'conta_luz' }]);
    expect(puro(anxCorpoMover([item('1', 'conta_luz'), { ...parado, trocar: true }]))).toEqual([{ id: '1', slot: 'conta_luz' }, { id: '2', slot: 'fachada', trocar: true }]);
    expect(anxBotao([parado]).off).toBe(true);
  });

  it('o contrato e a procuração esperam 200 s no mover; o resto, 120 s', () => {
    const { anxPrazoMover } = fn();
    expect(anxPrazoMover([{ id: '1', slot: 'conta_luz' }])).toBe(120000);
    expect(anxPrazoMover([{ id: '1', slot: 'conta_luz' }, { id: '2', slot: 'procuracao' }])).toBe(200000);
    expect(anxPrazoMover([{ id: '1', slot: 'contrato_assinado' }])).toBe(200000);
  });

  it('o tipo vem do catálogo da pessoa, sem `a_conferir`, sem KMZ e sem tipo que não aceita o formato', () => {
    const { anxOpcoes } = fn();
    expect(puro(anxOpcoes(SLOTS, 'image/jpeg').map((o: any) => o.chave))).toEqual(['documento_titular', 'conta_luz', 'fachada', 'obra_foto', 'contrato_assinado']);
    expect(puro(anxOpcoes(SLOTS, 'application/pdf').map((o: any) => o.chave))).toEqual(['documento_titular', 'conta_luz', 'contrato_assinado']);
    expect(anxOpcoes(SLOTS, 'image/png').find((o: any) => o.chave === 'obra_foto').obra).toBe(true);
  });

  it('o tipo que não está entre as opções volta a vazio (o seletor e o botão nunca discordam)', () => {
    const { anxNormaliza, anxBotao } = fn();
    const l = anxNormaliza([item('1', 'kmz'), { ...item('2', 'fachada'), mime: 'application/pdf' }, item('3', 'conta_luz')], SLOTS);
    expect(puro(l.map((i: any) => i.slot))).toEqual(['', '', 'conta_luz']);
    expect(anxBotao(l).txt).toBe('Faltam 2 tipos para escolher');
    expect(puro(anxNormaliza([item('1', 'kmz')], []))[0].slot).toBe('kmz');   // sem catálogo ainda: não mexe
  });

  it('sem sugestão: o campo fica vazio e o motivo vira frase (só código; desconhecido e `obra_fechada` caem no "não sei")', () => {
    const { anxMotivoSug, anxMesclar } = fn();
    expect(anxMotivoSug('nao_sei')).toBe('Não deu para sugerir o tipo deste arquivo. Escolha o tipo.');
    expect(anxMotivoSug('resposta_invalida')).toBe(anxMotivoSug('nao_sei'));
    expect(anxMotivoSug('obra_fechada')).toBe(anxMotivoSug('nao_sei'));
    expect(anxMotivoSug('texto livre da IA')).toBe(anxMotivoSug('nao_sei'));
    expect(anxMotivoSug('grande')).toBe('O arquivo é grande demais para a sugestão. Escolha o tipo.');
    expect(anxMotivoSug('cota')).toBe('O limite de sugestões desta hora acabou. Escolha o tipo.');
    expect(anxMotivoSug('falha')).toBe('A sugestão está fora do ar agora. Escolha o tipo.');
    const arqs = [
      { id: 'a1', slot: 'a_conferir', mime: 'image/jpeg', sugestao: { slot: 'fachada', confianca: 'alta', motivo: 'ok' } },
      { id: 'a2', slot: 'a_conferir', mime: 'application/pdf', sugestao: { slot: null, confianca: 'baixa', motivo: 'grande' } },
      { id: 'a3', slot: 'a_conferir', mime: 'application/pdf', sugestao: { slot: 'fachada', confianca: 'media', motivo: 'ok' } },   // fachada não aceita pdf: fica vazio
      { id: 'x', slot: 'conta_luz', mime: 'application/pdf' },
    ];
    const l = anxMesclar([], arqs, {}, SLOTS);
    expect(puro(l.map((i: any) => [i.id, i.slot]))).toEqual([['a2', ''], ['a3', ''], ['a1', 'fachada']]);   // quem pede ação vem primeiro
    expect(l[0].sug.motivo).toBe('grande');
  });

  it('a escolha da pessoa fica; quem saiu da fila some; quem ela deixou para depois não volta', () => {
    const { anxMesclar } = fn();
    const arqs = [{ id: 'a1', slot: 'a_conferir', mime: 'image/jpeg', sugestao: { slot: 'fachada', confianca: 'alta', motivo: 'ok' } }, { id: 'a2', slot: 'a_conferir', mime: 'image/jpeg' }];
    const l = anxMesclar([item('a1', 'conta_luz', { mexeu: true }), item('a9', 'fachada')], arqs, { a2: 1 }, SLOTS);
    expect(puro(l.map((i: any) => [i.id, i.slot]))).toEqual([['a1', 'conta_luz']]);
  });

  it('quem mexeu e deixou o tipo vazio não ganha a sugestão que chega depois', () => {
    const { anxComSugestao, anxMesclar } = fn();
    expect(anxComSugestao(item('1', '', { mexeu: true }), { id: '1', slot: 'fachada', confianca: 'alta', motivo: 'ok' }, SLOTS).slot).toBe('');
    const arqs = [{ id: '1', slot: 'a_conferir', mime: 'image/jpeg', sugestao: { slot: 'fachada', confianca: 'alta', motivo: 'ok' } }];
    expect(anxMesclar([item('1', '', { mexeu: true })], arqs, {}, SLOTS)[0].slot).toBe('');
    expect(anxComSugestao(item('1'), { id: '1', slot: 'fachada', confianca: 'media', motivo: 'ok' }, SLOTS).slot).toBe('fachada');
    expect(anxComSugestao(item('1'), { id: '1', slot: 'kmz', confianca: 'alta', motivo: 'ok' }, SLOTS).slot).toBe('');
  });

  it('resultado parcial: sai quem foi, o recusado fica com o porquê e o aviso usa singular e plural', () => {
    const { anxAplicar } = fn();
    const r = anxAplicar([item('1', 'conta_luz'), item('2', 'fachada'), item('3', 'documento_titular')],
      { ok: true, movidos: [{ id: '1', slot: 'conta_luz' }, { id: '3', slot: 'documento_titular' }], devolvidos: [], recusados: [{ id: '2', slot: 'fachada', motivo: 'slot_ocupado', rotulo: 'Foto da fachada' }] }, {});
    expect(puro(r.itens.map((i: any) => i.id))).toEqual(['2']);
    expect(puro(r.itens[0].recusa)).toEqual({ motivo: 'slot_ocupado', rotulo: 'Foto da fachada', slot: 'fachada', comTroca: false });
    expect(puro(r.aviso)).toEqual({ tipo: 'parcial', txt: 'Foram movidos 2 arquivos. Ficou 1 em "Para conferir". Confira o que ficou na lista.' });
    const um = anxAplicar([item('1', 'conta_luz'), item('2', 'fachada'), item('3', 'fachada')],
      { movidos: [{ id: '1', slot: 'conta_luz' }], devolvidos: [], recusados: [{ id: '2', slot: 'fachada', motivo: 'slot_ocupado' }, { id: '3', slot: 'fachada', motivo: 'duplicado' }] }, {});
    expect(um.aviso.txt).toBe('Foi movido 1 arquivo. Ficaram 2 em "Para conferir". Confira os que ficaram na lista.');
    const tudo = anxAplicar([item('1', 'conta_luz')], { ok: true, movidos: [{ id: '1', slot: 'conta_luz' }], devolvidos: [], recusados: [] }, {});
    expect(puro(tudo.itens)).toEqual([]);
    expect(puro(tudo.aviso)).toEqual({ tipo: 'ok', txt: 'Pronto. Foi movido 1 arquivo.' });
    expect(anxAplicar([item('1', 'conta_luz'), item('2', 'fachada')], { movidos: [{ id: '1', slot: 'conta_luz' }, { id: '2', slot: 'fachada' }] }, {}).aviso.txt).toBe('Pronto. Foram movidos 2 arquivos.');
  });

  it('`slot_ocupado` mostra a escolha com "Substituir"; com a troca já recusada, ou sem permissão, não', () => {
    const { anxRecusa } = fn();
    const r = { id: '2', slot: 'fachada', motivo: 'slot_ocupado', rotulo: 'Foto da fachada' };
    expect(puro(anxRecusa(r, item('2', 'fachada'), true, {}))).toEqual({ txt: 'Foto da fachada já tem arquivo. Escolha outro tipo ou marque "Substituir o que está lá".', substituir: true });
    expect(anxRecusa({ ...r, comTroca: true }, item('2', 'fachada'), true, {})).toMatchObject({ txt: 'Foto da fachada já tem um arquivo, então este não vai para lá.', substituir: false });
    expect(anxRecusa(r, item('2', 'fachada'), false, {}).txt).toContain('Para substituir, peça à Giovanna ou ao ADM.');
    expect(anxRecusa({ id: '2', slot: 'fachada', motivo: 'sem_permissao', rotulo: 'Foto da fachada', comTroca: true }, item('2', 'fachada'), true, {}).txt).toBe('Para substituir, peça à Giovanna ou ao ADM.');
    expect(anxRecusa({ id: '2', slot: 'fachada', motivo: 'duplicado' }, item('2', 'fachada'), true, { fachada: 'Foto da fachada' }).txt).toBe('Outro arquivo que você subiu agora já vai para Foto da fachada, que aceita um só. Escolha outro tipo.');
  });

  it('os `devolvidos` entram na lista com o tipo de onde saíram (`de`), não pela posição', () => {
    const { anxAplicar } = fn();
    const r = anxAplicar([item('2', 'fachada', { trocar: true }), item('4', 'conta_luz', { trocar: true }), item('5')],
      { ok: true, movidos: [{ id: '2', slot: 'fachada' }, { id: '4', slot: 'conta_luz' }], devolvidos: [{ id: 'velhaConta', de: 'conta_luz' }, { id: 'velhaFachada', de: 'fachada' }], recusados: [] },
      { fachada: 'Foto da fachada', conta_luz: 'Conta de luz' });
    expect(puro(r.itens.map((i: any) => [i.id, i.de]))).toEqual([['5', ''], ['velhaConta', 'Conta de luz'], ['velhaFachada', 'Foto da fachada']]);
    expect(puro(r.itens[1])).toMatchObject({ slot: '', devolvido: true });
  });

  it('sugerindo ou movendo: a linha fica neutra e a barra mostra o andamento, nunca "Faltam N tipos"', () => {
    const { anxSemTipo, anxBotao } = fn();
    const itens = [item('1'), item('2', 'fachada')];
    expect(anxSemTipo(item('1'), '')).toBe(true);
    expect(anxSemTipo(item('1'), 'sugerindo')).toBe(false);
    expect(anxSemTipo(item('1'), 'movendo')).toBe(false);
    expect(anxSemTipo(item('1', 'fachada'), '')).toBe(false);
    expect(anxBotao(itens).txt).toBe('Falta 1 tipo para escolher');
    expect(puro(anxBotao(itens, 'sugerindo'))).toMatchObject({ txt: 'Sugerindo o tipo de cada arquivo', off: true, falta: 0, andamento: true });
    expect(anxBotao(itens, 'movendo').txt).toBe('Movendo os arquivos');
    expect(anxBotao(itens, 'enviando', { n: 2, total: 5 }).txt).toBe('Enviando 2 de 5');
  });

  it('parcial com nada para mover: o botão pede outro tipo ou Substituir; com algo no lote, conta o lote', () => {
    const { anxBotao, anxMesclar } = fn();
    const parado = item('2', 'fachada', { recusa: { motivo: 'slot_ocupado', slot: 'fachada', rotulo: 'Foto da fachada', comTroca: false } });
    expect(puro(anxBotao([parado]))).toMatchObject({ txt: 'Escolha outro tipo ou marque Substituir', off: true, falta: 0 });
    expect(anxBotao([parado, item('3', 'conta_luz')]).txt).toBe('Confirmar e mover (1)');
    const arqs = ['1', '2', '3', '4'].map((id) => ({ id, slot: 'a_conferir', mime: 'image/jpeg' }));
    const l = anxMesclar([item('1', 'conta_luz'), parado, item('3', 'documento_titular'), item('4', '')], arqs, {}, SLOTS);
    expect(puro(l.map((i: any) => i.id))).toEqual(['2', '4', '1', '3']);
  });

  it('o "Arquivo N" segue a ordem de chegada (`em`, depois o id), não a posição na lista', () => {
    const { anxNumeros } = fn();
    const a = [{ id: 'b', em: '2026-12-03T10:00:00Z' }, { id: 'n9' }, { id: 'a', em: '2026-12-03T10:00:00Z' }, { id: 'c', em: '2026-12-01T09:00:00Z' }];
    expect(puro(anxNumeros(a))).toEqual({ c: 1, a: 2, b: 3, n9: 4 });
    expect(puro(anxNumeros([a[3], a[2], a[1], a[0]]))).toEqual(puro(anxNumeros(a)));
  });

  it('`fora_de_conferir` sai da lista e não conta como sobra', () => {
    const { anxAplicar } = fn();
    const r = anxAplicar([item('1', 'conta_luz'), item('2', 'fachada')], { ok: true, movidos: [{ id: '1', slot: 'conta_luz' }], devolvidos: [], recusados: [{ id: '2', slot: 'fachada', motivo: 'fora_de_conferir' }] }, {});
    expect(puro(r.itens)).toEqual([]);
    expect(r.resta).toBe(0);
  });

  // ── O fluxo, com a rede simulada ──
  const FLUXO = ['anxEst', 'anxHttps', 'anxAbrirNovo', 'anxSoltarUrls', 'anxSlots', 'anxRotulos', 'anxRota', 'anxRedesenha', 'anxSincroniza', 'anxRecarregar', 'anxLivre', 'anxEnviar', 'anxPedirSugestoes', 'anxConfirmar', 'anxPreparar', 'anxDin'];
  function fluxo(st: Record<string, any>, extra: Record<string, any> = {}) {
    const chamadasEnvio: string[] = [];
    const c = montar({ mais: FLUXO, stubs: {
      quadroDoCard: () => st, garantirQuadro: () => Promise.resolve(st), leSlot: () => false, CAMPOS_LIDOS: {}, depoisDoUpload: () => undefined,
      vdcRecarregarDocs: () => { st.docs.t = (st.docs.t || 0) + 1; return Promise.resolve(); },
      vdcSlotInfo: () => ({ chave: 'a_conferir', aceita: 'ambos', varios: true }),
      vdcPreparar: (f: any) => Promise.resolve({ blob: {}, mime: f.type }),
      vdcEnviar: (_s: unknown, _i: unknown, p: any) => { const id = 'n' + (chamadasEnvio.length + 1); chamadasEnvio.push(id); st.docs.arquivos.push({ id, slot: 'a_conferir', mime: p.mime }); return Promise.resolve({ id, mime: p.mime }); },
      ...extra } });
    return { c, chamadasEnvio, rodar: (code: string) => vm.runInContext(code, c.ctx) };
  }
  const novoSt = () => ({ docs: { slots: SLOTS, arquivos: [] as any[], t: 1, pode: true } });
  const muitas = async (n = 12) => { for (let i = 0; i < n; i++) await esperar(); };

  it('anxConfirmar: duplo clique manda um lote só', async () => {
    const st = novoSt(); st.docs.arquivos.push({ id: '1', slot: 'a_conferir', mime: 'image/jpeg' });
    const { c, rodar } = fluxo(st);
    rodar('var A = anxEst(); A.itens = [{ id: "1", mime: "image/jpeg", slot: "fachada", sug: null, recusa: null, trocar: false, de: "" }]');
    c.resposta = { status: 200, json: { ok: true, movidos: [{ id: '1', slot: 'fachada' }], devolvidos: [], recusados: [] } };
    rodar('anxConfirmar(); anxConfirmar();');
    await muitas();
    const mov = c.chamadas.filter((x) => x.rota.endsWith('/docs/mover-lote'));
    expect(mov).toHaveLength(1);
    expect(mov[0].corpo).toEqual({ itens: [{ id: '1', slot: 'fachada' }] });
    expect(mov[0].ms).toBe(120000);
    expect(rodar('A.aviso.txt')).toBe('Pronto. Foi movido 1 arquivo.');
    expect(c.recargas.length).toBe(1);
  });

  it('anxConfirmar: 5xx mantém a lista e avisa sem texto do servidor; 4xx usa a frase curta', async () => {
    const st = novoSt();
    const { c, rodar } = fluxo(st);
    rodar('var A = anxEst(); A.itens = [{ id: "1", mime: "image/jpeg", slot: "fachada" }, { id: "2", mime: "image/jpeg", slot: "procuracao" }]');
    c.resposta = { status: 502, json: { ok: false, error: 'SEGREDO DO SERVIDOR' } };
    rodar('anxConfirmar()'); await muitas();
    expect(rodar('A.itens.length')).toBe(2);
    expect(rodar('A.aviso.txt')).toBe('Não deu para conectar. Confira a internet e tente de novo.');
    expect(rodar('A.fase')).toBe('');
    expect(c.chamadas.filter((x) => x.rota.endsWith('/mover-lote'))[0].ms).toBe(200000);   // a procuração no lote: o prazo longo
    c.resposta = { status: 409, json: { ok: false, error: 'SEGREDO DO SERVIDOR' } };
    rodar('anxConfirmar()'); await muitas();
    expect(rodar('A.aviso.txt')).toBe('Não deu para mover agora. Tente de novo.');
    expect(rodar('A.itens.length')).toBe(2);
  });

  it('anxConfirmar: resposta parcial deixa o recusado, fora do próximo botão até marcar Substituir', async () => {
    const st = novoSt(); st.docs.arquivos.push({ id: '2', slot: 'a_conferir', mime: 'image/jpeg' });   // o recusado continua na fila do servidor
    const { c, rodar } = fluxo(st);
    rodar('var A = anxEst(); A.itens = [{ id: "1", mime: "image/jpeg", slot: "conta_luz" }, { id: "2", mime: "image/jpeg", slot: "fachada" }]');
    c.resposta = { status: 200, json: { ok: true, movidos: [{ id: '1', slot: 'conta_luz' }], devolvidos: [], recusados: [{ id: '2', slot: 'fachada', motivo: 'slot_ocupado', rotulo: 'Foto da fachada' }] } };
    rodar('anxConfirmar()'); await muitas();
    expect(rodar('A.aviso.txt')).toBe('Foi movido 1 arquivo. Ficou 1 em "Para conferir". Confira o que ficou na lista.');
    expect(rodar('A.itens.map(function (i) { return i.id; }).join()')).toBe('2');
    expect(rodar('anxBotao(A.itens).off')).toBe(true);
    expect(rodar('anxBotao(A.itens).txt')).toBe('Escolha outro tipo ou marque Substituir');
    rodar('A.itens[0].trocar = true');
    expect(rodar('anxBotao(A.itens).txt')).toBe('Confirmar e mover (1)');
  });

  it('anxPedirSugestoes: fatias de 3, em sequência, e o motivo vira frase (nunca o texto do servidor)', async () => {
    const st = novoSt();
    const { c, rodar } = fluxo(st);
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    rodar(`var A = anxEst(); A.itens = ${JSON.stringify(ids.map((id) => ({ id, mime: 'image/jpeg', slot: '', sug: null })))}`);
    c.ctx.vdcFetch = (rota: string, metodo: string, corpo: any, ms: unknown) => {
      c.chamadas.push({ rota, metodo, corpo, ms });
      return Promise.resolve({ status: 200, json: { ok: true, itens: corpo.ids.map((id: string) => ({ id, slot: null, confianca: 'baixa', motivo: 'a IA disse que é uma CNH' })) } });
    };
    rodar('anxPedirSugestoes()'); await muitas(20);
    const cl = c.chamadas.filter((x) => x.rota.endsWith('/docs/classificar'));
    expect(cl.map((x) => x.corpo.ids)).toEqual([['a', 'b', 'c'], ['d', 'e', 'f'], ['g']]);
    expect(rodar('anxMotivoSug(A.itens[0].sug.motivo)')).toBe('Não deu para sugerir o tipo deste arquivo. Escolha o tipo.');
    expect(rodar('A.fase')).toBe('');
  });

  it('anxPedirSugestoes: 4xx com `error` mostra a frase nossa, e quem ficou sem resposta mostra "fora do ar"', async () => {
    const st = novoSt();
    const { c, rodar } = fluxo(st);
    rodar('var A = anxEst(); A.itens = [{ id: "a", mime: "image/jpeg", slot: "" }, { id: "b", mime: "image/jpeg", slot: "" }]');
    c.resposta = { status: 400, json: { ok: false, error: 'SEGREDO DO SERVIDOR' } };
    rodar('anxPedirSugestoes()'); await muitas();
    expect(rodar('A.aviso.txt')).toBe('Não deu para sugerir agora. Escolha o tipo de cada arquivo.');
    expect(rodar('A.itens[1].sug.motivo')).toBe('falha');
  });

  it('envio de vários: a miniatura local de quem acabou de subir não é solta no meio do envio', async () => {
    const st = novoSt();
    const { c, rodar } = fluxo(st);
    const soltas: string[] = []; let k = 0;
    c.ctx.URL = { createObjectURL: () => 'blob:' + (++k), revokeObjectURL: (u: string) => soltas.push(u) };
    rodar('O.anxPinta = function () { anxSoltarUrls(O.anx, false); }');   // como o bloco: cada redesenho solta quem saiu da lista
    c.ctx.F = [{ name: 'a.jpg', type: 'image/jpeg' }, { name: 'b.jpg', type: 'image/jpeg' }, { name: 'c.jpg', type: 'image/jpeg' }];
    rodar('var A = anxEst(); anxEnviar(F)');
    await muitas(30);
    expect(soltas).toEqual([]);
    expect(rodar('[A.nomes.n1.url, A.nomes.n2.url, A.nomes.n3.url].join()')).toBe('blob:1,blob:2,blob:3');
    rodar('A.fase = ""; A.itens = A.itens.filter(function (i) { return i.id !== "n2"; }); anxSoltarUrls(A, false)');
    expect(soltas).toEqual(['blob:2']);
  });

  it('a miniatura com a lista velha: abre a aba, relê a lista e troca a URL; bloqueada ou sem rede, cada uma com a sua frase', async () => {
    const st = novoSt(); st.docs.arquivos.push({ id: '1', slot: 'a_conferir', mime: 'image/jpeg', url: 'https://arq.teste/1?v=2' });
    const { c, rodar } = fluxo(st);
    c.ctx.vdcUrlHttps = (u: string) => (/^https:/.test(String(u)) ? String(u) : '');
    let aberto = ''; let fechou = false;
    const aba = { opener: {}, location: { replace: (u: string) => { aberto = u; } }, close: () => { fechou = true; } };
    c.ctx.window = { open: () => aba };
    rodar('var A = anxEst(); A.itens = [{ id: "1", mime: "image/jpeg", slot: "" }]; anxAbrirNovo("1")');
    await muitas();
    expect(aberto).toBe('https://arq.teste/1?v=2');
    expect(aba.opener).toBe(null);
    expect(rodar('A.aviso')).toBe(null);
    c.ctx.window = { open: () => null };
    rodar('anxAbrirNovo("1")'); await muitas();
    expect(rodar('A.aviso.txt')).toBe('O navegador bloqueou a nova aba. Permita abrir abas para este site e toque de novo.');
    c.ctx.window = { open: () => aba };
    c.ctx.vdcRecarregarDocs = () => Promise.reject(new Error('rede'));
    rodar('A.aviso = null; anxAbrirNovo("1")'); await muitas();
    expect(fechou).toBe(true);
    expect(rodar('A.aviso.txt')).toBe('Não deu para conectar. Confira a internet e tente de novo.');
  });

  it('a fila: arquivos escolhidos com a fase ocupada esperam e sobem quando ela acaba', async () => {
    const st = novoSt();
    const { c, rodar, chamadasEnvio } = fluxo(st);
    let solta: (v: unknown) => void = () => undefined;
    c.ctx.vdcFetch = (rota: string, metodo: string, corpo: any, ms: unknown) => {
      c.chamadas.push({ rota, metodo, corpo, ms });
      if (rota.endsWith('/mover-lote')) return new Promise((r) => { solta = r; });
      return Promise.resolve({ status: 200, json: { ok: true, itens: [] } });
    };
    rodar('var A = anxEst(); A.itens = [{ id: "1", mime: "image/jpeg", slot: "conta_luz" }]');
    rodar('anxConfirmar()');
    expect(rodar('A.fase')).toBe('movendo');
    c.ctx.F = [{ name: 'cnh.jpg', type: 'image/jpeg' }, { name: 'conta.pdf', type: 'application/pdf' }];
    rodar('anxEnviar(F)');
    expect(rodar('A.fila.length')).toBe(2);
    expect(chamadasEnvio).toEqual([]);
    await muitas(3);
    solta({ status: 200, json: { ok: true, movidos: [{ id: '1', slot: 'conta_luz' }], devolvidos: [], recusados: [] } });
    await muitas(30);
    expect(chamadasEnvio).toEqual(['n1', 'n2']);
    expect(rodar('A.fila.length')).toBe(0);
    expect(rodar('A.itens.map(function (i) { return i.id; }).join()')).toBe('n1,n2');
    expect(rodar('A.nomes.n1.nome')).toBe('cnh.jpg');
  });
});

describe('o Anexador no topo: pergunta, caixa e compra (05/12/2026)', () => {
  const SLOTS = [
    { chave: 'documento_titular', rotulo: 'CNH ou documento pessoal do contratante', aceita: 'ambos', varios: true },
    { chave: 'fachada', rotulo: 'Foto da fachada', aceita: 'imagem' },
    { chave: 'contrato_assinado', rotulo: 'Contrato assinado', aceita: 'ambos' },
    { chave: 'art', rotulo: 'ART do projeto', aceita: 'ambos' },
    { chave: 'obra_foto', rotulo: 'Fotos da obra', aceita: 'imagem', varios: true, etapa: 6 },
    { chave: 'a_conferir', rotulo: 'Para conferir', aceita: 'ambos', varios: true },
  ];
  const SLOTS_VALOR = [...SLOTS, { chave: 'orcamento', rotulo: 'Orçamento', aceita: 'ambos' }];
  const PASSOS = [{ id: 'p1', num: 1, titulo: 'Documentos' }, { id: 'p3', num: 3, titulo: 'Contrato e assinaturas' }, { id: 'p5', num: 5, titulo: 'Homologação' }, { id: 'e6', num: 7, titulo: 'Obra' }];
  const puro = (x: unknown): any => JSON.parse(JSON.stringify(x));
  const fn = (): Record<string, any> => montar({}).ctx;

  it('o formato: foto, PDF e XML entram; HEIC vira JPEG; o resto é recusado na escolha', () => {
    const { anxFormato } = fn();
    expect(anxFormato('a.jpg', 'image/jpeg')).toBe('imagem');
    expect(anxFormato('a.png', 'image/png')).toBe('imagem');
    expect(anxFormato('a.webp', '')).toBe('imagem');
    expect(anxFormato('IMG_1.HEIC', '')).toBe('heic');
    expect(anxFormato('x', 'image/heif')).toBe('heic');
    expect(anxFormato('nota.pdf', 'application/pdf')).toBe('pdf');
    expect(anxFormato('nfe.xml', 'text/xml')).toBe('xml');
    expect(anxFormato('nfe.xml', '')).toBe('xml');
    expect(anxFormato('planilha.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('');
    expect(anxFormato('animado.gif', 'image/gif')).toBe('');
    expect(anxFormato('pasta.zip', 'application/zip')).toBe('');
  });

  it('a pergunta: com a etapa da página ("Parece X da etapa Y. É isto?") e sem ela ("Parece X. É isto?")', () => {
    const { anxPergunta, anxOpcoes } = fn();
    const ops = anxOpcoes(SLOTS_VALOR, 'image/jpeg');
    expect(anxPergunta('fachada', ops, PASSOS)).toBe('Parece foto da fachada (Documentos). É\u00a0isto?');
    expect(anxPergunta('contrato_assinado', ops, PASSOS)).toBe('Parece contrato assinado (Contrato e assinaturas). É\u00a0isto?');
    expect(anxPergunta('art', ops, PASSOS)).toBe('Parece ART do projeto (Homologação). É\u00a0isto?');   // a sigla fica em maiúscula
    expect(anxPergunta('obra_foto', ops, PASSOS)).toBe('Parece fotos da obra (Obra). É\u00a0isto?');
    expect(anxPergunta('fachada', ops, [])).toBe('Parece foto da fachada. É\u00a0isto?');
    expect(anxPergunta('caixa', ops, PASSOS)).toBe('Parece comprovante de pagamento ou de recebimento. É\u00a0isto?');
    expect(anxPergunta('compra', ops, PASSOS)).toBe('Parece orçamento, pedido ou nota fiscal de fornecedor. É\u00a0isto?');
    expect(anxPergunta('fachada', ops, PASSOS, true)).toBe('Vai para foto da fachada (Documentos).');
  });

  it('a pergunta só aparece com sugestão no lugar escolhido, antes de a pessoa responder ou mexer', () => {
    const { anxPerguntaAberta } = fn();
    const base = { slot: 'fachada', sug: { slot: 'fachada' } };
    expect(anxPerguntaAberta(base)).toBe(true);
    expect(anxPerguntaAberta({ ...base, ok: true })).toBe(true);   // o Sim já vem marcado: confirmar não fecha a pergunta
    expect(anxPerguntaAberta({ ...base, mexeu: true })).toBe(false);
    expect(anxPerguntaAberta({ ...base, escolher: true })).toBe(false);
    expect(anxPerguntaAberta({ ...base, sug: null })).toBe(false);
    expect(anxPerguntaAberta({ ...base, dest: { tipo: 'caixa' } })).toBe(false);
  });

  it('o seletor: agrupado por etapa da página, com Caixa da obra e Compra no fim; sem valor, os dois somem', () => {
    const { anxGrupos, anxOpcoes } = fn();
    const g = puro(anxGrupos(anxOpcoes(SLOTS_VALOR, 'image/jpeg'), PASSOS));
    expect(g.map((x: any) => x.rotulo)).toEqual(['Etapa 1 · Documentos', 'Etapa 3 · Contrato e assinaturas', 'Etapa 5 · Homologação', 'Etapa 7 · Obra', 'Caixa da obra', 'Compra']);
    expect(g[0].opcoes.map((o: any) => o.chave)).toEqual(['documento_titular', 'fachada', 'orcamento']);
    expect(g[4].opcoes).toEqual([{ chave: 'caixa', rotulo: 'Comprovante de pagamento ou de recebimento.' }]);
    expect(g[5].opcoes).toEqual([{ chave: 'compra', rotulo: 'Orçamento, pedido ou nota fiscal de fornecedor.' }]);
    const sem = puro(anxGrupos(anxOpcoes(SLOTS, 'image/jpeg'), PASSOS)).map((x: any) => x.rotulo);
    expect(sem).not.toContain('Caixa da obra');
    expect(sem).not.toContain('Compra');
    // O XML de nota só vai para a compra (o caixa não lê XML).
    expect(puro(anxOpcoes(SLOTS_VALOR, 'application/xml')).map((o: any) => o.chave)).toEqual(['compra']);
    expect(puro(anxOpcoes(SLOTS, 'application/xml'))).toEqual([]);
  });

  it('sem valor: a sugestão de caixa ou compra que chegar assim mesmo vira a frase; caixa e compra não entram no lote', () => {
    const { anxSemValorDestino, anxLote, anxBotao } = fn();
    expect(anxSemValorDestino({ sug: { slot: 'caixa' } }, SLOTS)).toBe(true);
    expect(anxSemValorDestino({ sug: { slot: 'caixa' } }, SLOTS_VALOR)).toBe(false);
    expect(anxSemValorDestino({ sug: { slot: 'fachada' } }, SLOTS)).toBe(false);
    const itens = [{ id: '1', slot: 'caixa' }, { id: '2', slot: 'compra' }];
    expect(puro(anxLote(itens))).toEqual([]);
    expect(anxBotao(itens, '', {}).oculto).toBe(true);
    expect(anxBotao([...itens, { id: '3', slot: 'fachada' }], '', {}).off).toBe(false);
  });

  it('o quadro do caixa nasce preenchido; entrada some de quem não lança recebimento; tipo e etapa vazios são obrigatórios', () => {
    const { anxCaixaForm, anxCaixaFalta, anxCaixaFaltaTxt, anxEtapasAbertas } = fn();
    const formas = [['pix', 'Pix'], ['boleto', 'Boleto']];
    const etapas = puro(anxEtapasAbertas(8, (n: number) => (n >= 7 ? 'Comissionamento' : 'E' + n)));
    expect(etapas.map((e: any) => e.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);   // 7 e 8 têm o mesmo nome
    const f = puro(anxCaixaForm({ tipo: 'saida', valor_centavos: 125050, data: '2026-12-03', forma: 'pix', categoria: 'material', etapa: 6 }, { podeEntrada: true, formas, etapas, hoje: '2026-12-05' }));
    expect(f).toEqual({ tipo: 'saida', valor: 125050, data: '2026-12-03', forma: 'pix', categoria: 'material', etapa: 6 });
    const vazio = puro(anxCaixaForm({ tipo: null, etapa: null, forma: 'cheque' }, { podeEntrada: true, formas, etapas, hoje: '2026-12-05' }));
    expect(vazio).toEqual({ tipo: '', valor: 0, data: '2026-12-05', forma: 'pix', categoria: '', etapa: null });
    expect(puro(anxCaixaFalta(vazio, []))).toEqual(['tipo', 'valor', 'categoria', 'etapa']);
    expect(anxCaixaFaltaTxt(['tipo', 'etapa'])).toBe('Falta preencher: entrada ou saída, etapa.');
    expect(anxCaixaForm({ tipo: 'entrada' }, { podeEntrada: false, formas, etapas }).tipo).toBe('');
    expect(anxCaixaForm({ tipo: 'entrada' }, { podeEntrada: null, formas, etapas }).tipo).toBe('entrada');
    expect(anxCaixaForm({ tipo: null }, { podeEntrada: false, formas, etapas }).tipo).toBe('saida');   // só há Saída para escolher
  });

  it('as respostas da compra: feito com o tipo em minúscula, e o item que fica com o aviso', () => {
    const { anxRespCompra } = fn();
    expect(puro(anxRespCompra({ status: 200, json: { ok: true, saiu_da_espera: true, leitura_compra: { resultado: 'lido', tipo: 'orcamento' } } }))).toEqual({ feito: true, txt: 'Entrou na Compra como orçamento.' });
    expect(anxRespCompra({ status: 200, json: { ok: true, saiu_da_espera: true, leitura_compra: { resultado: 'lido', tipo: 'nota' } } }).txt).toBe('Entrou na Compra como nota.');
    expect(anxRespCompra({ status: 200, json: { ok: true, saiu_da_espera: false, leitura_compra: { resultado: 'nao_e_documento' } } }).txt).toBe('A compra não reconheceu este arquivo como orçamento, pedido ou nota. Escolha outro lugar.');
    expect(anxRespCompra({ status: 200, json: { ok: true, saiu_da_espera: false, leitura_compra: { resultado: 'cota' } } }).txt).toBe('O limite de leituras desta hora acabou. Tente de novo mais tarde.');
    expect(anxRespCompra({ status: 413, json: { error: 'grande_para_compra' } }).txt).toBe('Este arquivo passa de 3 MB e não entra na compra. Mande uma versão menor.');
    expect(anxRespCompra({ status: 403, json: { error: 'sem_acesso' } }).txt).toBe('Você não pode lançar compra nesta obra.');
    expect(puro(anxRespCompra({ status: 409, json: { error: 'ja_no_caixa' } }))).toEqual({ txt: 'Este arquivo já foi para o caixa. Tire do caixa para mandar à compra.', desfazer: true });
    expect(anxRespCompra({ status: 409, json: { error: 'em_andamento' } }).txt).toBe('Este arquivo já está indo para a compra. Espere um instante.');
  });

  it('retomar: o arquivo que já foi ao caixa (encaminhado) volta direto ao quadro; quem não vê valor não retoma', () => {
    const { anxMesclar } = fn();
    const arqs = [{ id: 'c1', slot: 'a_conferir', mime: 'image/jpeg', encaminhado: { destino: 'caixa', arquivo_path: 'obra/777/c1.jpg', em: 'x' } }];
    const r = puro(anxMesclar([], arqs, {}, SLOTS_VALOR));
    expect(r[0].slot).toBe('caixa');
    expect(r[0].dest).toEqual({ tipo: 'caixa', fase: '', retomar: true, path: 'obra/777/c1.jpg' });
    expect(puro(anxMesclar([], arqs, {}, SLOTS))[0].dest).toBeUndefined();
    // Quem já respondeu nesta visita (mexeu) não é puxado de volta.
    const r2 = puro(anxMesclar([{ id: 'c1', mime: 'image/jpeg', slot: '', mexeu: true, sug: null }], arqs, {}, SLOTS_VALOR));
    expect(r2[0].dest).toBeUndefined();
  });

  it('o bloco mora no topo da página do cliente, em todas as abas, e saiu do passo 1', () => {
    const obra = extrair('desenharObra');
    const iAviso = obra.indexOf("raiz.appendChild(el('p', 'jor-aviso', d.aviso))");
    const iBloco = obra.indexOf('raiz.appendChild(blocoAnexador())');
    const iAbas = obra.indexOf('raiz.appendChild(barraAbas(m, aba))');
    expect(iAviso).toBeGreaterThan(0);
    expect(iBloco).toBeGreaterThan(iAviso);
    expect(iAbas).toBeGreaterThan(iBloco);
    expect(obra.slice(iAviso, iBloco)).not.toMatch(/\baba\b/);   // nada entre o aviso e o bloco depende da aba
    expect(extrair('blocoDocumentos')).not.toContain('blocoAnexador');
    expect(extrair('corpoP1')).not.toContain('anxTemEspera');
    expect(FONTE.match(/appendChild\(blocoAnexador\(\)\)/g)).toHaveLength(1);   // uma chamada só
  });

  // ── O caixa e a compra, com a rede simulada por rota ──
  const FLUXO = ['anxEst', 'anxSlots', 'anxRotulos', 'anxRota', 'anxRedesenha', 'anxSincroniza', 'anxRecarregar', 'anxLivre', 'anxEnviar', 'anxPedirSugestoes', 'anxSoltarUrls', 'anxPreparar',
    'anxDin', 'anxNovoId', 'anxFormas', 'anxCats', 'anxPodeEntrada', 'anxEtapasDoCaixa', 'anxRotaDin', 'anxTxtCents', 'anxItem', 'anxMuda', 'anxMudaDest', 'anxTira', 'anxChamar', 'anxFeito',
    'anxIrCaixa', 'anxLancarCaixa', 'anxConcluirCaixa', 'anxDesfazer', 'anxIrCompra', 'anxFatias', 'anxAplicarSug',
    'anxMudaCampo', 'anxMudaModo', 'anxMudaSaida', 'anxLancarAtual', 'anxRepetido', 'anxLigarDup', 'anxQuadroCaixa', 'cents'];
  type Resp = { status: number; json: any };
  function rede(st: Record<string, any>, rotas: Record<string, Resp | Resp[]>, extra: Record<string, any> = {}) {
    const chamadas: Array<{ rota: string; corpo: any }> = []; const recargas: number[] = [];
    const din = { formas: [['pix', 'Pix'], ['boleto', 'Boleto']], novoId: () => 'lanc-1', categoriasDe: (_d: unknown, t: string) => (t === 'saida' ? [['s', 'material', 'Material'], ['s', 'mao_obra', 'Mão de obra']] : [['e', 'parcela', 'Parcela']]),
      reduzirImagem: (f: any) => Promise.resolve({ name: 'IMG.jpg', type: 'image/jpeg', size: 10, orig: f.name }) };
    const c = montar({ dados: { etapa_atual: 7, hoje: '2026-12-05' }, mais: FLUXO.filter((x) => FONTE.includes(`  function ${x}(`)), stubs: {
      quadroDoCard: () => st, garantirQuadro: () => Promise.resolve(st), vdcRecarregarDocs: () => { st.docs.t = (st.docs.t || 0) + 1; return Promise.resolve(); },
      rotEtapa: (n: number) => ['', 'Venda', 'Documentos', 'Contrato', 'Compra', 'Logística', 'Obra', 'Comissionamento', 'Comissionamento'][n] || '',
      window: { Jornada: { dinheiro: din } }, carregarObra: () => { recargas.push(1); }, setTimeout: () => 0,
      vdcFetch: (rota: string, _m: string, corpo: any) => {
        chamadas.push({ rota, corpo });
        const k = Object.keys(rotas).find((x) => rota.endsWith(x)); const v = k ? rotas[k] : { status: 200, json: { ok: true } };
        const r = Array.isArray(v) ? (v.length > 1 ? v.shift()! : v[0]) : v;
        // O servidor tira da espera o que saiu (concluído, já fora ou guardado na compra): a recarga não o traz de volta.
        const saiu = (rota.endsWith('/concluir-encaminhado') && (r.status === 200 || r.status === 404)) || (rota.endsWith('/anexar-compra') && r.json && r.json.saiu_da_espera === true);
        if (saiu) st.docs.arquivos = st.docs.arquivos.filter((x: any) => x.id !== corpo.id);
        return Promise.resolve(r);
      }, ...extra } });
    return { c, chamadas, recargas, rodar: (code: string) => vm.runInContext(code, c.ctx) };
  }
  const muitas = async (n = 16) => { for (let i = 0; i < n; i++) await esperar(); };
  const stCaixa = () => ({ docs: { slots: SLOTS_VALOR, arquivos: [{ id: 'c1', slot: 'a_conferir', mime: 'image/jpeg' }] as any[], t: 1, pode: true } });
  const LEU = { status: 200, json: { ok: true, arquivo_path: 'obra/777/c1.jpg', leitura: 'lido', sugestao: { tipo: 'saida', valor_centavos: 89000, data: '2026-12-04', forma: 'pix', categoria: 'material', etapa: 6 },
    saidas_sem_comprovante: [{ id: 's9', descricao: 'Cabo solar', valor_centavos: 89000, data: '2026-12-02', etapa: 6 }] } };
  const iniciar = (r: ReturnType<typeof rede>) => r.rodar('var A = anxEst(); A.itens = [{ id: "c1", mime: "image/jpeg", slot: "caixa", sug: { slot: "caixa" }, recusa: null, trocar: false, de: "" }]');

  it('caixa: "Sim" lê o comprovante e abre o quadro preenchido, com as saídas sem comprovante', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU }); iniciar(r);
    r.rodar('anxIrCaixa("c1")');
    expect(r.rodar('A.itens[0].dest.fase')).toBe('lendo');
    await muitas();
    expect(r.chamadas[0]).toEqual({ rota: '/gerador/clientes/vendasolar/777/docs/anexar-caixa', corpo: { id: 'c1' } });
    const d = puro(r.rodar('A.itens[0].dest'));
    expect(d.fase).toBe('quadro');
    expect(d.form).toEqual({ tipo: 'saida', valor: 89000, data: '2026-12-04', forma: 'pix', categoria: 'material', etapa: 6 });
    expect(d.saidas).toHaveLength(1);
    expect(d.modo).toBe('novo');
  });

  it('caixa: "Lançar como novo" manda a rota do dinheiro com o arquivo, conclui e sai da lista', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'dinheiro/lancamento': { status: 200, json: { ok: true } }, 'docs/concluir-encaminhado': { status: 200, json: { ok: true } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxLancarCaixa("c1", false)'); await muitas(30);
    const lanc = r.chamadas.find((x) => x.rota.endsWith('/dinheiro/lancamento'))!;
    expect(lanc.rota).toBe('/gerador/jornada-solar/obra/777/dinheiro/lancamento');
    expect(lanc.corpo).toEqual({ id: 'lanc-1', tipo: 'saida', categoria: 'material', etapa: 6, valor_centavos: 89000, data: '2026-12-04', forma: 'pix', descricao: '', contraparte: '', arquivo_path: 'obra/777/c1.jpg' });
    expect(r.chamadas.some((x) => x.rota.endsWith('/docs/concluir-encaminhado') && x.corpo.id === 'c1')).toBe(true);
    expect(r.rodar('A.itens.length')).toBe(0);
    expect(r.rodar('A.aviso.txt')).toBe('Comprovante lançado no caixa.');
    expect(r.recargas.length).toBe(1);
  });

  it('caixa: o quadro com campo vazio não manda nada e diz o que falta', async () => {
    const vazio = { status: 200, json: { ...LEU.json, sugestao: { tipo: null, valor_centavos: 5000, etapa: null } } };
    const r = rede(stCaixa(), { 'docs/anexar-caixa': vazio }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxLancarCaixa("c1", false)'); await muitas();
    expect(r.chamadas.filter((x) => x.rota.includes('/dinheiro/'))).toHaveLength(0);
    expect(r.rodar('A.itens[0].dest.erro')).toBe('Falta preencher: categoria, etapa.');   // sem o poder de entrada, Saída já vem escolhida
  });

  it('caixa: "Ligar a uma saída já lançada" manda a saída escolhida com o arquivo', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'dinheiro/anexar': { status: 200, json: { ok: true } }, 'docs/concluir-encaminhado': { status: 200, json: { ok: true } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxMudaDest("c1", { modo: "ligar" }); anxLancarCaixa("c1", false)'); await muitas();
    expect(r.rodar('A.itens[0].dest.erro')).toBe('Escolha a saída.');
    r.rodar('anxMudaDest("c1", { saida: "s9", erro: "" }); anxLancarCaixa("c1", false)'); await muitas(30);
    expect(r.chamadas.find((x) => x.rota.endsWith('/dinheiro/anexar'))!.corpo).toEqual({ id: 's9', arquivo_path: 'obra/777/c1.jpg' });
    expect(r.rodar('A.itens.length')).toBe(0);
  });

  it('caixa: 409 comprovante_repetido conclui sozinho; 409 possivel_duplicado pede "Lançar mesmo assim" e reenvia com confirmar_duplicado', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'dinheiro/lancamento': [{ status: 409, json: { error: 'comprovante_repetido' } }], 'docs/concluir-encaminhado': { status: 200, json: { ok: true } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxLancarCaixa("c1", false)'); await muitas(30);
    expect(r.chamadas.some((x) => x.rota.endsWith('/docs/concluir-encaminhado'))).toBe(true);   // o repetido conclui sozinho
    expect(r.rodar('A.itens.length')).toBe(0);
    const r2 = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'dinheiro/lancamento': [{ status: 409, json: { error: 'possivel_duplicado', duplicados: [{ id: 'l1', valor_centavos: 89000, data: '2026-12-04' }] } }, { status: 200, json: { ok: true } }],
      'docs/concluir-encaminhado': { status: 200, json: { ok: true } } }); iniciar(r2);
    r2.rodar('anxIrCaixa("c1")'); await muitas();
    r2.rodar('anxLancarCaixa("c1", false)'); await muitas();
    expect(r2.rodar('A.itens[0].dest.erro')).toBe('Parece um lançamento que já existe. Confira antes de lançar.');
    expect(r2.rodar('A.itens[0].dest.dup.length')).toBe(1);
    r2.rodar('anxLancarCaixa("c1", true)'); await muitas(30);
    const lancs = r2.chamadas.filter((x) => x.rota.endsWith('/dinheiro/lancamento'));
    expect(lancs).toHaveLength(2);
    expect(lancs[0].corpo.confirmar_duplicado).toBeUndefined();
    expect(lancs[1].corpo.confirmar_duplicado).toBe(true);
    expect(lancs[1].corpo.id).toBe(lancs[0].corpo.id);   // o mesmo lançamento, sem duplicar
    expect(r2.rodar('A.itens.length')).toBe(0);
  });

  it('caixa: entrada de quem não é Giovanna nem ADM volta com a frase do 403; com os poderes na tela, a entrada já vem travada', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'dinheiro/lancamento': { status: 403, json: { error: 'so_giovanna' } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxMudaDest("c1", { form: Object.assign({}, A.itens[0].dest.form, { tipo: "entrada", categoria: "parcela" }) }); anxLancarCaixa("c1", false)'); await muitas();
    expect(r.rodar('A.itens[0].dest.erro')).toBe('Só a Giovanna ou o ADM lançam recebimento.');
    expect(r.rodar('anxPodeEntrada()')).toBe(false);   // sem o dinheiro da obra, a tela não oferece Entrada
    r.rodar('O.dinheiro = { pode: { lancar_entrada: false } }');
    expect(r.rodar('anxPodeEntrada()')).toBe(false);
  });

  it('caixa: concluir com 404 fora_de_conferir conta como feito; 409 nao_lancado mantém o item com o aviso', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'dinheiro/lancamento': { status: 200, json: { ok: true } }, 'docs/concluir-encaminhado': { status: 404, json: { motivo: 'fora_de_conferir', error: 'Não achei.' } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxLancarCaixa("c1", false)'); await muitas(30);
    expect(r.rodar('A.itens.length')).toBe(0);
    expect(r.rodar('A.aviso.txt')).toBe('Comprovante lançado no caixa.');
    const r2 = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'dinheiro/lancamento': { status: 200, json: { ok: true } }, 'docs/concluir-encaminhado': { status: 409, json: { error: 'nao_lancado' } } }); iniciar(r2);
    r2.rodar('anxIrCaixa("c1")'); await muitas();
    r2.rodar('anxLancarCaixa("c1", false)'); await muitas(30);
    expect(r2.rodar('A.itens.length')).toBe(1);
    expect(r2.rodar('A.itens[0].dest.fase')).toBe('concluir');
    expect(r2.rodar('A.itens[0].dest.erro')).toBe('O caixa ainda não registrou o lançamento. Tente de novo em instantes.');
  });

  it('caixa: recusas do anexar-caixa (413, obra fechada) devolvem o item ao seletor com a frase', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': { status: 413, json: { error: 'grande_para_caixa' } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    expect(r.rodar('A.itens[0].dest')).toBe(null);
    expect(r.rodar('A.itens[0].erroLinha')).toBe('Este arquivo passa de 3 MB e não entra no caixa. Mande uma versão menor.');
    const r2 = rede(stCaixa(), { 'docs/anexar-caixa': { status: 409, json: { error: 'conta_fechada' } } }); iniciar(r2);
    r2.rodar('anxIrCaixa("c1")'); await muitas();
    expect(r2.rodar('A.itens[0].erroLinha')).toBe('A obra foi fechada e o caixa não aceita mais lançamentos.');
  });

  it('"Não é comprovante": desfaz e devolve o item com o seletor; 409 ja_lancado conclui como feito', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'docs/desfazer-encaminhado': { status: 200, json: { ok: true } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxDesfazer("c1")'); await muitas();
    expect(r.chamadas.find((x) => x.rota.endsWith('/docs/desfazer-encaminhado'))!.corpo).toEqual({ id: 'c1' });
    expect(puro(r.rodar('({ d: A.itens[0].dest, s: A.itens[0].slot, e: A.itens[0].escolher })'))).toEqual({ d: null, s: '', e: true });
    const r2 = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'docs/desfazer-encaminhado': { status: 409, json: { error: 'ja_lancado' } }, 'docs/concluir-encaminhado': { status: 200, json: { ok: true } } }); iniciar(r2);
    r2.rodar('anxIrCaixa("c1")'); await muitas();
    r2.rodar('anxDesfazer("c1")'); await muitas(30);
    expect(r2.chamadas.some((x) => x.rota.endsWith('/docs/concluir-encaminhado'))).toBe(true);
    expect(r2.rodar('A.itens.length')).toBe(0);
  });

  it('compra: feita sai da lista com "Entrou na Compra como ..."; a que não saiu da espera fica com o aviso; ja_no_caixa oferece tirar do caixa', async () => {
    const st = () => ({ docs: { slots: SLOTS_VALOR, arquivos: [{ id: 'k1', slot: 'a_conferir', mime: 'application/pdf' }] as any[], t: 1, pode: true } });
    const ini = (x: ReturnType<typeof rede>) => x.rodar('var A = anxEst(); A.itens = [{ id: "k1", mime: "application/pdf", slot: "compra", sug: { slot: "compra" }, recusa: null, trocar: false, de: "" }]');
    const r = rede(st(), { 'docs/anexar-compra': { status: 200, json: { ok: true, saiu_da_espera: true, leitura_compra: { resultado: 'lido', tipo: 'pedido' } } } }); ini(r);
    r.rodar('anxIrCompra("k1")'); await muitas(30);
    expect(r.chamadas[0]).toEqual({ rota: '/gerador/clientes/vendasolar/777/docs/anexar-compra', corpo: { id: 'k1' } });
    expect(r.rodar('A.itens.length')).toBe(0);
    expect(r.rodar('A.aviso.txt')).toBe('Entrou na Compra como pedido.');
    expect(r.recargas.length).toBe(1);
    const r2 = rede(st(), { 'docs/anexar-compra': { status: 200, json: { ok: true, saiu_da_espera: false, leitura_compra: { resultado: 'nao_e_documento', mensagem: 'x' } } } }); ini(r2);
    r2.rodar('anxIrCompra("k1")'); await muitas(30);
    expect(r2.rodar('A.itens.length')).toBe(1);
    expect(r2.rodar('A.itens[0].dest.erro')).toBe('A compra não reconheceu este arquivo como orçamento, pedido ou nota. Escolha outro lugar.');
    const r3 = rede(st(), { 'docs/anexar-compra': { status: 409, json: { error: 'ja_no_caixa' } } }); ini(r3);
    r3.rodar('anxIrCompra("k1")'); await muitas(30);
    expect(r3.rodar('A.itens[0].dest.desfazer')).toBe(true);
  });

  it('envio: formato recusado na escolha, XML acima de 1 MB, HEIC convertido, e o XML que não é NF-e recusado no registro', async () => {
    const st = { docs: { slots: SLOTS_VALOR, arquivos: [] as any[], t: 1, pode: true } };
    const subiu: any[] = []; let n = 0;
    const r = rede(st, { 'docs/classificar': { status: 200, json: { ok: true, itens: [] } } }, {
      vdcSlotInfo: () => ({ chave: 'a_conferir', aceita: 'ambos', varios: true }),
      vdcPreparar: (f: any) => Promise.resolve({ blob: f, mime: f.type }),
      vdcEnviar: (_s: unknown, _i: unknown, p: any) => {
        if (p.blob.name === 'boleto.xml') { const e: any = new Error('x'); e.motivo = 'formato_nao_aceito'; return Promise.reject(e); }
        n++; subiu.push({ nome: p.blob.name, mime: p.mime }); st.docs.arquivos.push({ id: 'n' + n, slot: 'a_conferir', mime: p.mime }); return Promise.resolve({ id: 'n' + n, mime: p.mime });
      } });
    r.rodar('var A = anxEst();');
    r.c.ctx.ARQS = [{ name: 'planilha.xlsx', type: 'application/vnd.ms-excel', size: 10 }, { name: 'nfe.xml', type: 'text/xml', size: 2000000 }, { name: 'IMG_7.HEIC', type: '', size: 10 },
      { name: 'boleto.xml', type: 'text/xml', size: 500 }, { name: 'nfe2.xml', type: 'text/xml', size: 500 }];
    r.rodar('anxEnviar(ARQS)'); await muitas(60);
    expect(puro(r.rodar('A.recusas'))).toEqual(['planilha.xlsx não entra. Mande em PDF ou foto.', 'nfe.xml passa de 1 MB. Mande uma versão menor.', 'boleto.xml não entra. Mande em PDF ou foto.']);
    expect(subiu).toEqual([{ nome: 'IMG.jpg', mime: 'image/jpeg' }, { nome: 'nfe2.xml', mime: 'application/xml' }]);
    expect(r.rodar('A.itens.length')).toBe(2);
  });

  it('duplo clique: "Sim" do caixa e "Lançar como novo" fazem uma chamada só', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'dinheiro/lancamento': { status: 200, json: { ok: true } }, 'docs/concluir-encaminhado': { status: 200, json: { ok: true } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1"); anxIrCaixa("c1")'); await muitas();
    expect(r.chamadas.filter((x) => x.rota.endsWith('/docs/anexar-caixa'))).toHaveLength(1);
    r.rodar('anxLancarAtual("c1"); anxLancarAtual("c1")'); await muitas(30);
    expect(r.chamadas.filter((x) => x.rota.endsWith('/dinheiro/lancamento'))).toHaveLength(1);
  });

  it('depois do possível duplicado, mudar um campo, o modo ou a saída zera o aviso; o próximo lançamento passa pela checagem de novo', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'dinheiro/lancamento': [{ status: 409, json: { error: 'possivel_duplicado', duplicados: [{ id: 'l1', valor_centavos: 89000 }] } }, { status: 200, json: { ok: true } }],
      'docs/concluir-encaminhado': { status: 200, json: { ok: true } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxLancarAtual("c1")'); await muitas();
    expect(r.rodar('A.itens[0].dest.dup.length')).toBe(1);
    expect(r.rodar('anxMudaCampo("c1", "valor", 90000)')).toBe(true);
    expect(r.rodar('A.itens[0].dest.dup')).toBe(null);
    expect(r.rodar('A.itens[0].dest.erro')).toBe('');
    r.rodar('anxLancarAtual("c1")'); await muitas(30);
    const lancs = r.chamadas.filter((x) => x.rota.endsWith('/dinheiro/lancamento'));
    expect(lancs).toHaveLength(2);
    expect(lancs[1].corpo.confirmar_duplicado).toBeUndefined();
    expect(lancs[1].corpo.valor_centavos).toBe(90000);
    expect(lancs[1].corpo.id).toBe(lancs[0].corpo.id);
    // A troca de modo e a escolha da saída também zeram.
    r.rodar('A.itens = [{ id: "c9", mime: "image/jpeg", slot: "caixa", dest: { tipo: "caixa", fase: "quadro", dup: [{ id: "l1" }], form: {} } }]');
    r.rodar('anxMudaModo("c9", "ligar")'); expect(r.rodar('A.itens[0].dest.dup')).toBe(null);
    r.rodar('anxMudaDest("c9", { dup: [{ id: "l1" }] })');
    expect(r.rodar('anxMudaSaida("c9", "s9")')).toBe(true); expect(r.rodar('A.itens[0].dest.dup')).toBe(null);
  });

  const botoes = (r: { rodar: (c: string) => any }) => r.rodar('anxQuadroCaixa(A.itens[0], {}, "x")').achar_todos('button');
  it('"Ligar a esta saída": o botão vem do cartão do 409 (saída sem comprovante desta obra), leva o id da lista e conclui', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU,
      'dinheiro/lancamento': { status: 409, json: { error: 'possivel_duplicado', duplicados: [{ id: 's9', tipo: 'saida', descricao: 'ART do projeto (CREA)', valor_centavos: 89000, data: '2026-12-02' }] } },
      'dinheiro/anexar': { status: 200, json: { ok: true } }, 'docs/concluir-encaminhado': { status: 200, json: { ok: true } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxLancarAtual("c1")'); await muitas();
    const bs = botoes(r);
    const ligar = bs.filter((b: any) => b.textContent === 'Ligar a esta saída');
    expect(ligar).toHaveLength(1);
    expect(ligar[0].className).toContain('jor-btn-pri');
    expect(bs.find((b: any) => b.textContent === 'Lançar mesmo assim').className).not.toContain('jor-btn-pri');   // contorno
    // Com o aviso, o rádio de modo some (o cartão decide).
    expect(r.rodar('anxQuadroCaixa(A.itens[0], {}, "x")').achar_todos('input').filter((n: any) => n.name === 'anx-cxm-c1')).toHaveLength(0);
    ligar[0].click(); await muitas(30);
    expect(r.chamadas.find((x) => x.rota.endsWith('/dinheiro/anexar'))!.corpo).toEqual({ id: 's9', arquivo_path: 'obra/777/c1.jpg' });
    expect(r.rodar('A.itens.length')).toBe(0);
  });

  it('o parecido que é entrada, ou saída que já tem comprovante, aparece no cartão sem "Ligar a esta saída"', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU,
      'dinheiro/lancamento': { status: 409, json: { error: 'possivel_duplicado', duplicados: [
        { id: 'e1', tipo: 'entrada', descricao: 'Parcela 1', valor_centavos: 89000, data: '2026-12-02' },
        { id: 's7', tipo: 'saida', descricao: 'Cabo (com comprovante)', valor_centavos: 89000, data: '2026-12-01' }] } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxLancarAtual("c1")'); await muitas();
    const q = r.rodar('anxQuadroCaixa(A.itens[0], {}, "x")');
    expect(q.achar_todos('li').map((l: any) => l.achar('b').textContent)).toEqual(['Parcela 1', 'Cabo (com comprovante)']);
    const bs = q.achar_todos('button');
    expect(bs.some((b: any) => b.textContent === 'Ligar a esta saída')).toBe(false);
    expect(bs.find((b: any) => b.textContent === 'Lançar mesmo assim').className).not.toContain('jor-btn-pri');   // contra o aviso, nunca amarelo
    // "Editar" volta ao formulário e zera o aviso.
    bs.find((b: any) => b.textContent === 'Editar').click();
    expect(r.rodar('A.itens[0].dest.dup')).toBe(null);
    expect(r.rodar('A.itens[0].dest.editar')).toBe(true);
  });

  it('comprovante repetido sem lançamento deste arquivo (409 nao_lancado): avisa que já está no caixa e volta para a lista', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU, 'dinheiro/lancamento': { status: 409, json: { error: 'comprovante_repetido', mensagem: 'texto do servidor' } },
      'docs/concluir-encaminhado': { status: 409, json: { error: 'nao_lancado' } }, 'docs/desfazer-encaminhado': { status: 200, json: { ok: true } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxLancarAtual("c1")'); await muitas(30);
    expect(r.rodar('A.itens[0].dest.fase')).toBe('ja_no_caixa');
    expect(r.rodar('anxTx("caixa_ja_no_caixa")')).toBe('Este comprovante já está no caixa da obra.');
    r.rodar('anxDesfazer("c1")'); await muitas();
    expect(puro(r.rodar('({ d: A.itens[0].dest, e: A.itens[0].escolher })'))).toEqual({ d: null, e: true });
  });

  it('Entrada fica escondida quando o dinheiro da obra não carregou; aparece só com lancar_entrada', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    const tipos = () => r.rodar('anxQuadroCaixa(A.itens[0], {}, "x")').achar_todos('select').find((n: any) => n.id === 'jor-anx-cx-tipo-c1').achar_todos('option').map((o: any) => o.value);
    r.rodar('O.dinheiro = null');
    expect(tipos()).toEqual(['', 'saida']);
    r.rodar('O.dinheiro = { pode: { lancar_entrada: false } }');
    expect(tipos()).toEqual(['', 'saida']);
    r.rodar('O.dinheiro = { pode: { lancar_entrada: true } }');
    expect(tipos()).toEqual(['', 'entrada', 'saida']);
  });

  it('só a certeza alta vem marcada: lote com alta, média e baixa conta (1); o Sim marca as outras', () => {
    const { anxBotao, anxAguarda } = fn();
    const it3 = [
      { id: '1', slot: 'fachada', sug: { slot: 'fachada', confianca: 'alta' } },
      { id: '2', slot: 'documento_titular', sug: { slot: 'documento_titular', confianca: 'media' } },
      { id: '3', slot: 'art', sug: { slot: 'art', confianca: 'baixa' } },
    ];
    expect(anxBotao(it3, '', {}).txt).toBe('Confirmar e mover (1)');
    expect(it3.map((i) => anxAguarda(i))).toEqual([false, true, true]);
    expect(anxBotao([it3[0], { ...it3[1], ok: true }, it3[2]], '', {}).txt).toBe('Confirmar e mover (2)');   // tocou em Sim
    expect(anxBotao([it3[0], it3[1], { ...it3[2], slot: 'fachada', mexeu: true }], '', {}).txt).toBe('Confirmar e mover (2)');   // escolheu outro lugar
  });

  it('duplicado sem candidato: nada em amarelo, Editar é botão e o cartão diz por que não dá para ligar', async () => {
    const r = rede(stCaixa(), { 'docs/anexar-caixa': LEU,
      'dinheiro/lancamento': { status: 409, json: { error: 'possivel_duplicado', duplicados: [
        { id: 'e1', tipo: 'entrada', descricao: 'Parcela 1', valor_centavos: 89000 }, { id: 's7', tipo: 'saida', descricao: 'Cabo', valor_centavos: 89000 }] } } }); iniciar(r);
    r.rodar('anxIrCaixa("c1")'); await muitas();
    r.rodar('anxLancarAtual("c1")'); await muitas();
    const q = r.rodar('anxQuadroCaixa(A.itens[0], {}, "x")');
    expect(q.achar_todos('.jor-btn-pri')).toHaveLength(0);
    expect(q.achar_todos('.jor-anx-dcm').map((n: any) => n.textContent)).toEqual(['É uma entrada, não dá para ligar.', 'Já tem comprovante, não dá para ligar.']);
    const ed = q.achar_todos('button').filter((b: any) => b.textContent === 'Editar');
    expect(ed).toHaveLength(1);
    expect(ed[0].className).not.toContain('jor-btn-link');
  });

  it('o resumo do quadro no celular: "Saída R$ 485,00" e "04/12 · Pix · ART · Etapa 1"', () => {
    const { anxResumoCaixa } = fn();
    const rs = puro(anxResumoCaixa({ tipo: 'saida', valor: 48500, data: '2026-12-04', forma: 'pix', categoria: 'art', etapa: 1 }, [['pix', 'Pix']], [['saida', 'art', 'ART']], [{ n: 1, rot: '1 · Documentos e venda' }]));
    expect(rs).toEqual({ l1: 'Saída R$ 485,00', l2: '04/12 · Pix · ART · Etapa 1' });
  });

  it('envio: HEIC que o navegador não abre vira a frase do print, sem subir', async () => {
    const st = { docs: { slots: SLOTS_VALOR, arquivos: [] as any[], t: 1, pode: true } };
    let subiu = 0;
    const r = rede(st, {}, { vdcSlotInfo: () => ({ chave: 'a_conferir', aceita: 'ambos' }), vdcPreparar: (f: any) => Promise.resolve({ blob: f, mime: f.type }), vdcEnviar: () => { subiu++; return Promise.resolve(null); } });
    r.c.ctx.window.Jornada.dinheiro.reduzirImagem = () => Promise.reject(new Error('heic'));
    r.rodar('var A = anxEst();'); r.c.ctx.ARQS = [{ name: 'IMG_8.heic', type: 'image/heic', size: 10 }];
    r.rodar('anxEnviar(ARQS)'); await muitas(30);
    expect(subiu).toBe(0);
    expect(puro(r.rodar('A.recusas'))).toEqual(['IMG_8.heic: não deu para abrir esta foto. Tire um print ou mande em JPG.']);
  });
});

describe('o cache do service worker sobe junto', () => {
  it('sw.js está na v501', () => { expect(SW).toContain("gerador-propostas-v501"); });
});
