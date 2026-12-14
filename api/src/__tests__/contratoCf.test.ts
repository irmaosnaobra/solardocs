/**
 * Texto TRAVADO do contrato CF (eletroposto "Completo"): o modelo CF-T-004/2026 (Jequitiara), aprovado pelo dono em 11/12/2026.
 *
 * Lê o dashboard/public/gerador/index.html de verdade (sem copiar código), roda os <script> inline num sandbox `vm` e chama
 * `ctrDadosCf` (os dados da jornada), `ctrBlocosDoc` e `ctrAnexos`. Com os dados da venda do card 740 (a do próprio modelo), o TEXTO visível
 * do papel tem de ser IGUAL ao do modelo (fixtures/contrato-cf-t-004.html), palavra por palavra. O que muda de um contrato para outro são só as
 * variáveis (PLANO.md, seção 5): os casos abaixo tiram cada uma e conferem que a frase se ajusta e a numeração anda.
 * Fora da comparação: o rodapé de cada folha (o do modelo é CSS `@page`; o do gerador é o ctrRodapeHTML, conferido à parte).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const GERADOR = join(__dirname, '..', '..', '..', 'dashboard', 'public', 'gerador');
const HTML = join(GERADOR, 'index.html');
const FIXT = join(__dirname, 'fixtures');

type Ctx = Record<string, any>;

function elemento(id: string): any {
  const base: Record<string, any> = {
    style: {}, children: [], childNodes: [], options: [], files: [], innerHTML: '', textContent: '', checked: false, id,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  };
  return new Proxy(function () {}, {
    get(_, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'then') return undefined;
      if (k === 'value') return '';
      if (k === 'dataset') return {};
      if (k in base) return base[k as string];
      if (k === 'closest' || k === 'querySelector' || k === 'parentElement' || k === 'parentNode' || k === 'cloneNode') return () => elemento(id + '/' + String(k));
      if (k === 'querySelectorAll' || k === 'getElementsByTagName') return () => [];
      return elemento(id + '.' + String(k));
    },
    set(_, k, v) { base[k as string] = v; return true; },
    apply() { return elemento(id + '()'); },
  });
}

function criarSandbox(): Ctx {
  let html = readFileSync(HTML, 'utf8').replace(/\r\n/g, '\n');
  html = html.replace('<script src="/gerador/papeis-solar.js"></script>', () => '<script>' + readFileSync(join(GERADOR, 'papeis-solar.js'), 'utf8').replace(/\r\n/g, '\n') + '</script>');
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const doc = new Proxy({}, {
    get(_, k) {
      if (k === 'getElementById') return (id: string) => elemento(id);
      if (k === 'querySelectorAll') return () => [];
      if (k === 'querySelector' || k === 'createElement' || k === 'createElementNS') return () => elemento(String(k));
      if (k === 'readyState') return 'complete';
      if (k === 'cookie') return '';
      return elemento('document.' + String(k));
    },
  });
  const store: Record<string, string> = {};
  const nunca = () => new Promise(() => {});
  const ctx: Ctx = {
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    document: doc,
    localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: unknown) => { store[k] = String(v); }, removeItem: (k: string) => { delete store[k]; }, clear() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { userAgent: 'node', language: 'pt-BR', onLine: true, clipboard: {}, serviceWorker: { addEventListener() {}, register: nunca, getRegistration: nunca, controller: null, ready: nunca() } },
    location: { href: 'http://localhost/gerador/', search: '', hash: '', pathname: '/gerador/', origin: 'http://localhost', hostname: 'localhost', reload() {}, replace() {} },
    history: { pushState() {}, replaceState() {} },
    setTimeout: () => 0, setInterval: () => 0, clearTimeout() {}, clearInterval() {}, requestAnimationFrame: () => 0, queueMicrotask() {},
    fetch: nunca, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    getComputedStyle: () => ({}), Image: function () {}, FormData: function () {}, URL, URLSearchParams, Intl, Date, Math, JSON, Promise,
    MutationObserver: function (this: any) { this.observe = () => {}; }, IntersectionObserver: function (this: any) { this.observe = () => {}; }, ResizeObserver: function (this: any) { this.observe = () => {}; },
    supabase: { createClient: () => new Proxy({}, { get: () => () => new Proxy(function () {}, { get: () => () => ({ then: () => {} }) }) }) },
    alert() {}, confirm: () => true, prompt: () => '', innerWidth: 1200, innerHeight: 900, performance: { now: () => 0 },
  };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx; ctx.top = ctx; ctx.parent = ctx;
  vm.createContext(ctx);
  const erros: string[] = [];
  scripts.forEach((s, i) => { try { vm.runInContext(s, ctx, { filename: 'gerador-inline-' + i }); } catch (e: any) { erros.push(`script ${i}: ${String(e && e.message).slice(0, 160)}`); } });
  ctx.__errosDeCarga = erros;
  return ctx;
}

let SB: Ctx;
beforeAll(() => { SB = criarSandbox(); }, 30000);

/** O texto visível, sem tags, com entidades resolvidas e espaços colapsados. Só o <body> (o <title> e o CSS não contam). */
function textoVisivel(html: string): string {
  const corpo = html.includes('<body') ? html.slice(html.indexOf('<body')) : html;
  return corpo
    .replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?(b|strong|i|em|u|span|sup|sub|a|small|mark)(\s[^>]*)?>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
}

// ─── Os dados da venda do card 740 (a do próprio modelo) ─────────────────────────────────────────────────────────────────────────
const VENDA_740 = JSON.parse(readFileSync(join(FIXT, 'contrato-cf-venda-740.json'), 'utf8')).venda;
// O que a carga não traz e o modelo tem: as frases livres do dono (palavra por palavra), as notas, o CPF e o RG do representante.
const ANTECEDENTES = 'Este contrato dá sequência ao contrato nº 0001-H, pelo qual a CONTRATADA fez o projeto elétrico e a homologação desta obra. A Cemig emitiu o parecer de acesso e liberou o padrão de entrada novo de 200 A. Com o financiamento aprovado, as partes passam agora ao fornecimento dos equipamentos e à montagem.';
const SUBSTITUI = 'a minuta nº 0001 de 13/08/2026, que não foi assinada';
const vendaDoModelo = () => {
  const v = JSON.parse(JSON.stringify(VENDA_740));
  v.antecedentes = ANTECEDENTES; v.substitui = SUBSTITUI; v.tipo_estabelecimento = 'hotel';
  v.notas = { nfe_numero: '5', nfe_serie: '1', nfse_numero: '14', data: '2026-12-10' };
  v.contratante.representante_cpf = '029.564.096-03'; v.contratante.representante_rg = 'MG-10.077.916 SSP/MG';
  return v;
};
type Mexe = (v: any) => void;
/** Gera o papel (blocos + anexo) e devolve { texto, html, d }. */
function gerar(mexe?: Mexe, extra: Record<string, unknown> = {}) {
  const venda = vendaDoModelo();
  if (mexe) mexe(venda);
  SB.__o = { venda, numero: 'CF-T-004/2026', data: '2026-12-10', cidade: 'Uberlândia', cronograma: null, ...extra };
  const r = vm.runInContext(`(() => { const d = ctrDadosCf(__o); const modelo = ctrModelo(d); return { d, modelo, blocos: ctrBlocosDoc(d), anexos: ctrAnexos(d).flat(), pos: ctrNumerar(modelo).pos, quebradas: ctrNumerar(modelo).quebradas }; })()`, SB);
  const html = [...r.blocos, ...r.anexos].join('\n');
  return { ...r, html, texto: textoVisivel(html) };
}
const MODELO_TXT = textoVisivel(readFileSync(join(FIXT, 'contrato-cf-t-004.html'), 'utf8'));

/** Acha a 1ª palavra em que os dois textos se separam (para o erro dizer onde). */
function primeiraDiferenca(a: string, b: string): string {
  const pa = a.split(' '), pb = b.split(' ');
  let i = 0;
  while (i < pa.length && i < pb.length && pa[i] === pb[i]) i++;
  if (i === pa.length && i === pb.length) return '';
  return `palavra ${i}: gerado «${pa.slice(Math.max(0, i - 6), i + 10).join(' ')}» x modelo «${pb.slice(Math.max(0, i - 6), i + 10).join(' ')}»`;
}

describe('contrato CF: o sandbox carrega o index.html real', () => {
  it('os scripts rodam e as funções do contrato CF existem', () => {
    expect(SB.__errosDeCarga).toEqual([]);
    for (const f of ['ctrModeloObra', 'ctrDadosCf', 'ctrCfNorm', 'ctrCfAnexo', 'ctrCfDoForm', 'epContratoDaJornada']) expect(typeof SB[f], f).toBe('function');
  });
});

describe('contrato CF: com os dados da venda do card 740, o texto é o do modelo CF-T-004/2026', () => {
  it('texto visível igual ao do modelo (cabeçalho, partes, cláusulas 1ª a 13ª, assinaturas e Anexo I)', () => {
    const r = gerar();
    expect(r.quebradas).toEqual([]);
    expect(primeiraDiferenca(r.texto, MODELO_TXT)).toBe('');
    expect(r.texto).toBe(MODELO_TXT);
  });

  it('o logo é o logo-io.png, em caminho do gerador, e a CONTRATADA é a AIOROS (fixa)', () => {
    const r = gerar();
    expect(r.html).toContain('src="/gerador/logo-io.png"');
    expect(r.html).not.toContain('file:///');
    expect(r.html).not.toContain('nexus-logo-papel.png');
    expect(r.texto).toContain('CONTRATADA: AIOROS LTDA (nome fantasia AIOROS GROUP LTDA), marca Irmãos na Obra, CNPJ 63.636.043/0001-88');
    expect(r.texto).toContain('Sicredi (748) 0333 25506-3 63636043000188');
  });

  it('o cabeçalho sai do escopo e o rodapé de cada folha é o do modelo (sem testemunhas)', () => {
    const r = gerar();
    SB.__d = r.d;
    const pe = vm.runInContext('ctrRodapeHTML(__d, 1, 5)', SB) as string;
    expect(textoVisivel(pe)).toContain('Contrato de Fornecimento e Instalação · Eletroposto · JEQUITIARA HOTEL E SERVIÇOS LTDA');
    expect(pe).toContain('Rubricas');
    expect(pe).not.toContain('nexus-x.png');
    expect(r.texto).not.toMatch(/Testemunha/);
  });

  it('a numeração das cláusulas e das remissões segue o modelo (item 4.1, item 5.4, Cláusula 10ª...)', () => {
    const r = gerar();
    expect(r.texto).toContain('Cláusula 10ª. Do Software de Gestão Nexus');
    expect(r.texto).toContain('Passado o prazo do item 4.1');
    expect(r.texto).toContain('Se o atraso do item 4.4 chegar');
    expect(r.texto).toContain('contados da entrega do item 5.4');
    expect(r.texto).toContain('Registro do item 3.5');
    expect(r.texto).toContain('quando acaba a remuneração do item 10.2');
  });
});

describe('contrato CF: as cláusulas condicionais do Completo antigo (20/10/2026) não aparecem no contrato do card 740', () => {
  it('sem arras, sem reserva de domínio, sem anuência, sem declaração de dono e sem desistência antes da execução', () => {
    const t = gerar().texto;
    for (const frase of ['arras penitenciais', 'reserva de domínio', 'termo de anuência', 'declara ser o dono do imóvel', 'custos já feitos e comprovados', 'A execução começa com a compra']) expect(t, frase).not.toContain(frase);
  });
});

describe('contrato CF: cada variável que falta sai da frase e a numeração se ajusta', () => {
  it('sem NEXUS: a cláusula 10ª some, as seguintes sobem, e nenhuma frase cita o Software de Gestão Nexus', () => {
    const r = gerar(v => { v.escopo.nexus = { ativo: false, pct: null, repasse: null }; });
    expect(r.texto).not.toContain('Software de Gestão Nexus');
    expect(r.texto).not.toMatch(/OCPP|faturamento bruto|NEXUS/);
    expect(r.texto).toContain('Cláusula 10ª. Da desistência e do encerramento');
    expect(r.texto).toContain('Cláusula 11ª. Das disposições gerais');
    expect(r.texto).toContain('Cláusula 12ª. Do foro');
    expect(r.texto).not.toContain('Cláusula 13ª');
    expect(r.texto).toContain('com padrão de entrada novo de 200 A.');
    expect(r.texto).toContain('pode parar a obra até o pagamento');
    expect(r.quebradas).toEqual([]);
  });

  it('sem FV e sem carport: o objeto, o título, a lista e o Anexo I se ajustam', () => {
    const r = gerar(v => { v.escopo.fv_kwp = 0; v.escopo.carport_modulos = 0; });
    expect(r.texto).not.toMatch(/fotovoltaic|carport|módulos|inversor/i);
    expect(r.texto).toContain('Contrato de fornecimento e instalação de estação de recarga de veículos elétricos Carregador DC 80 kW · padrão de entrada 200 A · Software de Gestão Nexus');
    expect(r.texto).toContain('uma estação de recarga de veículos elétricos com 1 (um) carregador de corrente contínua de 80 kW, com padrão de entrada novo de 200 A. A estação é operada pelo Software de Gestão Nexus (Cláusula 10ª).');
    expect(r.texto).toContain('Montagem do carregador');
    expect(r.texto).toContain('Base do carregador');
    expect(r.quebradas).toEqual([]);
  });

  it('sem antecedentes: a 1.3 some, "o mesmo endereço do parecer" e "o contrato nº 0001-H continua valendo" também', () => {
    const r = gerar(v => { v.antecedentes = null; });
    expect(r.modelo[0].itens.map((i: any) => i.key)).toEqual(['objeto.estacao', 'objeto.local']);
    expect(r.texto).not.toContain('dá sequência');
    expect(r.texto).not.toContain('o mesmo endereço do parecer');
    expect(r.texto).not.toContain('continua valendo em separado');
    expect(r.texto).not.toContain('com base no parecer de acesso já emitido');
    expect(r.texto).toContain('o projeto elétrico e a homologação, salvo se estiverem no quadro acima');
  });

  it('sem "substitui": a frase do 12.1 fecha sem a minuta', () => {
    const r = gerar(v => { v.substitui = null; });
    expect(r.texto).toContain('substitui os entendimentos anteriores sobre o mesmo assunto e só muda por aditivo');
    expect(r.texto).not.toContain('minuta nº 0001');
  });

  it('sem financiamento: a 3.4 some, os itens sobem e as remissões acompanham', () => {
    const r = gerar(v => { v.financiamento = null; });
    expect(r.texto).not.toContain('O financiamento do CONTRATANTE já foi aprovado');
    expect(r.texto).not.toContain('banco financiador');
    expect(r.texto).not.toContain('volta ao banco');
    expect(r.texto).toContain('Registro do item 3.4');
    expect(r.texto).toContain('3.4 A entrega completa dos materiais');
    expect(r.quebradas).toEqual([]);
  });

  it('sem a divisão pelas notas: o 3.1 fica só com o total', () => {
    const r = gerar(v => { v.valores.equipamento_centavos = null; v.valores.mao_obra_centavos = null; delete v.notas; });
    expect(r.texto).toContain('é de R$ 186.295,00 (cento e oitenta e seis mil, duzentos e noventa e cinco reais). 3.2');
    expect(r.texto).not.toContain('de equipamentos e materiais, na NF-e');
    expect(r.texto).toContain('O preço já tem os tributos, e as notas fiscais emitidas pela CONTRATADA fazem parte deste contrato.');
  });

  it('prazos editáveis: 20 e 12 dias úteis mudam o 4.1, o 4.2 e o Anexo I', () => {
    const r = gerar(v => { v.prazos = { material_du: 20, montagem_du: 12 }; });
    expect(r.texto).toContain('em até 20 (vinte) dias úteis');
    expect(r.texto).toContain('em até 32 (trinta e dois) dias úteis');
    expect(r.texto).toContain('A montagem leva 12 (doze) dias úteis');
    expect(r.texto).toContain('Linha do tempo · 32 dias úteis');
    expect(r.texto).toContain('Dias 1 a 20');
    expect(r.html.match(/<td class="f\d">/g)!.length).toBe(12);
  });

  it('o foro é a comarca do local da obra', () => {
    const r = gerar(v => { v.cidade = 'Uberaba'; v.uf = 'MG'; });
    expect(r.texto).toContain('Fica eleito o foro da comarca de Uberaba/MG, com renúncia a qualquer outro.');
    expect(r.texto).toContain('a viagem da equipe de Uberlândia até Uberaba não entra nessa conta');
  });

  it('com o dia zero (comprovante da 1ª parcela), o Anexo I mostra as datas; sem ele, só os dias úteis', () => {
    const com = gerar(undefined, { cronograma: { com_datas: true, dia_zero: '2026-12-14', material_ate: '2027-01-05', montagem_de: '2027-01-06', montagem_ate: '2027-01-19', termo_ate: '2027-01-26' } });
    expect(com.texto).toContain('Dia zero (comprovante da 1ª parcela): 14/12/2026. Material até 05/01/2027; montagem de 06/01/2027 a 19/01/2027; termo de entrega até 26/01/2027.');
    const sem = gerar(undefined, { cronograma: { com_datas: false, dia_zero: null, material_ate: 'dia útil 15', montagem_de: 'dia útil 16', montagem_ate: 'dia útil 25', termo_ate: 'dia útil 30' } });
    expect(sem.texto).toBe(MODELO_TXT);
  });

  it('pessoa física (CPF): sem Inscrição Estadual e sem "sede", com o foro do domicílio', () => {
    const r = gerar(v => {
      v.contratante = { razao_social: 'MARIA TESTE', cnpj: '111.444.777-35', ie: '', sede: 'Rua Exemplo, 100, Centro, Itaobim/MG', telefone: '(33) 99999-0000', email: 'maria@exemplo.test', representante: '', cargo: '' };
    });
    expect(r.texto).toContain('CONTRATANTE: MARIA TESTE, CPF 111.444.777-35, com endereço em Rua Exemplo, 100, Centro, Itaobim/MG, telefone (33) 99999-0000, e-mail maria@exemplo.test.');
    expect(r.texto).not.toContain('Inscrição Estadual');
    expect(r.texto).toContain('ressalvado ao CONTRATANTE o foro do seu domicílio');
    expect(r.quebradas).toEqual([]);
  });

  it('co-contratante entra depois da primeira parte', () => {
    const r = gerar(v => { v.co_contratante = { nome: 'JOÃO TESTE', cpf: '222.555.888-46' }; });
    expect(r.texto).toContain('CONTRATANTE: JEQUITIARA HOTEL E SERVIÇOS LTDA, CNPJ 09.688.744/0001-15, e JOÃO TESTE, CPF 222.555.888-46, Inscrição Estadual');
  });
});

describe('contrato CF: texto do cliente nunca vira tag (XSS)', () => {
  const X = '<img src=x onerror=alert(1)>';
  const sujo = (v: any) => {
    const c = v.contratante;
    c.razao_social = X; c.cnpj = X; c.ie = X; c.sede = X; c.telefone = X; c.email = X; c.representante = X; c.cargo = X;
    c.representante_cpf = X; c.representante_rg = X;
    v.co_contratante = { nome: X, cpf: X };
    v.local_obra = X; v.cidade = X; v.uf = 'MG'; v.antecedentes = X; v.substitui = X; v.tipo_estabelecimento = X;
    v.escopo.carregador_modelo = X;
    v.notas = { nfe_numero: X, nfe_serie: X, nfse_numero: X, data: X };
    v.financiamento = { banco: X };
  };
  it('em todos os campos do cliente e da venda, o HTML gerado não tem a tag injetada (só o logo é <img>)', () => {
    const r = gerar(sujo, { cidade: X });
    const imgs = (r.html.match(/<img\b[^>]*>/gi) || []).filter((t: string) => !/logo-io\.png/.test(t));
    expect(imgs).toEqual([]);
    expect(r.html).not.toContain('<img src=x');
    expect(r.html).not.toMatch(/<[^>]*onerror=/i);
    expect(r.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
  it('o cabeçalho (título e subtítulo) escapa o modelo do carregador', () => {
    const r = gerar(sujo);
    SB.__d = r.d;
    const cab = vm.runInContext('ctrCabecalho(__d)', SB) as { sub: string };
    expect(cab.sub).not.toContain('<img');
    expect(cab.sub).toContain('&lt;img');
  });
});

describe('contrato CF: regra do dono sobre o Software de Gestão Nexus (11/12/2026)', () => {
  it('a remuneração, o repasse e o encerramento do software têm o Software de Gestão Nexus como sujeito', () => {
    const t = gerar().texto;
    expect(t).toContain('O Software de Gestão Nexus recebe 10% (dez por cento) do faturamento bruto');
    expect(t).toContain('O Software de Gestão Nexus é serviço continuado');
    expect(t).not.toMatch(/CONTRATADA (recebe|repassa|cobra|retém)/);
    // Varredura: nenhuma frase que fala do Software tem a CONTRATADA como sujeito de uma ação do software.
    const frases = t.split(/(?<=[.;:])\s+/).filter((f: string) => /Software de Gestão Nexus|OCPP/.test(f));
    expect(frases.length).toBeGreaterThan(8);
    for (const f of frases) expect(f, f).not.toMatch(/CONTRATADA (implanta|mantém|opera|recebe|repassa|cobra|retém|cuida|administra|faz a gestão|pode parar a obra e o acesso)|opera a estação pelo/);
    expect(t).toContain('A estação é operada pelo Software de Gestão Nexus (Cláusula 10ª).');
    expect(t).toContain('a CONTRATADA pode parar a obra e o Software de Gestão Nexus pode suspender o acesso até o pagamento');
    expect(t).toContain('O Software de Gestão Nexus faz a gestão e a cobrança da estação (protocolo OCPP)');
    expect(t).toContain('nem ele nem a CONTRATADA se tornam sócios do CONTRATANTE ou responsáveis pelo resultado da estação');
    expect(t).toContain('O projeto e a marca NEXUS são da CONTRATADA, o Software de Gestão Nexus pertence à empresa que o fornece, e o CONTRATANTE pode usar o projeto nesta estação.');
    expect(t).not.toMatch(/remuneração da CONTRATADA|taxa da CONTRATADA/);
  });

  it('o percentual da plataforma é variável (padrão 10)', () => {
    expect(gerar(v => { v.escopo.nexus = { ativo: true, pct: 7.5, repasse: null }; }).texto).toContain('7,5% (sete vírgula cinco por cento) do faturamento bruto');
    expect(gerar(v => { v.escopo.nexus = { ativo: true, pct: null, repasse: null }; }).texto).toContain('10% (dez por cento) do faturamento bruto');
  });
});
