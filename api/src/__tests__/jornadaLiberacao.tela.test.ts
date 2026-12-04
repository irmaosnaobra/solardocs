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
    'termoDialogo', 'termoEtapa', 'termoObra'];
  const vars = ['FALTA_ROT', 'TERMO_TEXTO'];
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
    expect(d.achar_todos('li').map((l) => l.textContent)).toEqual(['Confirmar os dados do cliente', 'Confirmar a venda']);   // o mesmo texto do "Para concluir, falta:"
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
    const p = { id: 'p2', num: 2, titulo: 'Contrato e procuração', etapa: 1, api: true };
    const prox = { id: 'p3', num: 3, titulo: 'Assinaturas', etapa: 2, livre: true };
    Object.assign(c.ctx, { D: { pode }, P: p, M: { lista: [p, prox], ets: [e, { n: 2, nome: 'Assinaturas' }] } });
    return vm.runInContext('rodapePasso(D, P, M)', c.ctx) as No;
  };
  const rotulos = (n: No) => n.achar_todos('button').map((b) => b.textContent);

  it('etapas 1 a 3: aparece ao lado do "Concluir" desabilitado quando a etapa está em `pode.liberar`; sem ela (ou em outra etapa), não', () => {
    const c = montar({ dados: { etapa_atual: 1, etapas: [etapa1] } });
    const com = rodape(c, { concluir: [1], liberar: [1] });
    expect(rotulos(com)).toEqual(['Concluir e ir para o passo 3', 'Liberar a próxima etapa por minha conta']);
    const principal = com.achar_todos('button')[0];
    expect(principal.disabled).toBe(true);   // a sequência segue travada por padrão
    const link = com.achar_todos('button')[1];
    expect(link.className).toContain('jor-btn-link');
    link.click();
    expect(c.corpoDoc.achar('.jor-dlg')).not.toBeNull();
    for (const pode of [{ concluir: [1], liberar: [] }, { concluir: [1] }, { concluir: [1], liberar: [2, 3] }, { concluir: [], liberar: [] }]) {
      expect(rotulos(rodape(c, pode))).toEqual(['Concluir e ir para o passo 3']);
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
    Object.assign(c.ctx, { P: { id: 'p2', etapa: 1, api: true }, M: { ets: [{ n: 1, liberacao: lb }] } });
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
    Object.assign(c.ctx, { P: { id: 'p2', etapa: 1, api: true }, M: { ets: [{ n: 1 }] } });
    expect(vm.runInContext('faixaLiberada(P, M)', c.ctx)).toBeNull();
    Object.assign(c.ctx, { P: { id: 'p1', etapa: 1 }, M: { ets: [{ n: 1, liberacao: { em: '2026-12-03T15:00:00.000Z', por: 'x', motivo: 'm', pendentes: [] } }] } });
    expect(vm.runInContext('faixaLiberada(P, M)', c.ctx)).toBeNull();   // p1 não é o passo que conclui a etapa
    const ets = [4, 5, 6, 7].map((n) => ({ n, ...(n === 5 ? { liberacao: { etapa: 5, em: '2026-12-03T15:00:00.000Z', por: 'diego', motivo: 'Kit já está na obra', pendentes: [] } } : {}) }));
    Object.assign(c.ctx, { P: { id: 'logistica', obra: true, api: true, etapas: [5], etapa: 5 }, M: { ets: [{ n: 1 }, { n: 2 }, { n: 3 }, ...ets] } });
    const f = vm.runInContext('faixaLiberada(P, M)', c.ctx) as No;
    expect(f.achar_todos('p').map((p) => p.textContent)).toEqual(['Liberada por Diego em 03/12: Kit já está na obra']);
  });
});

describe('itens com vários arquivos na linha de documentos (frente e verso)', () => {
  class NoV extends No {
    get isConnected() { return true; }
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

describe('o cache do service worker sobe junto', () => {
  it('sw.js está na v492', () => { expect(SW).toContain("gerador-propostas-v492"); });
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
