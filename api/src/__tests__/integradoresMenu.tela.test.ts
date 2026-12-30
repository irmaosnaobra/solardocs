/**
 * Tela "Integradores Eletroposto" do Gerador (29/12/2026). Confere por texto a fiação do menu, da casca e do cache, e roda o `integradores.js` num `vm`
 * (DOM mínimo de mentira, sem rede) para provar em qual linha de documentos cada tipo de cadastro cai e que o quadro não repete dado nem desenha seção vazia.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { faltasDoPerfil } from '../services/nexus/niveis';

const PASTA = join(__dirname, '..', '..', '..', 'dashboard', 'public', 'gerador');
const ler = (n: string): string => readFileSync(join(PASTA, n), 'utf8').replace(/\r\n/g, '\n');
const TELA = ler('integradores.js');
const INDEX = ler('index.html');
const CASCA = ler('ui/casca.js');
const SW = ler('sw.js');

/** Tira a exposição do módulo e devolve as funções de dentro, para testar sem navegador. */
function abrirModulo(resposta: { status: number; json: any } | ((rota: string) => { status: number; json: any }) = { status: 200, json: { ok: true, slots: [], arquivos: [], itens: [], resumo: {} } }): Record<string, any> {
  class No {
    filhos: No[] = []; className = ''; hidden = false; dataset: Record<string, string> = {}; style: Record<string, string> = {}; atributos: Record<string, string> = {}; txt = '';
    classList = { add: () => undefined, remove: () => undefined, contains: () => false, toggle: () => false };
    constructor(public tag: string) {}
    set textContent(v: string) { this.txt = String(v); this.filhos = []; }
    get textContent(): string { return this.txt + this.filhos.map((f) => f.textContent).join('|'); }
    get parentNode(): No { return this; }
    value = ''; tabIndex = 0;
    get firstChild(): No { return this.filhos[0]; }
    get lastChild(): No { return this.filhos[this.filhos.length - 1]; }
    appendChild(n: No): No { this.filhos.push(n); return n; }
    replaceChildren(...n: No[]): void { this.txt = ''; this.filhos = n; }
    setAttribute(k: string, v: string): void { this.atributos[k] = v; }
    insertBefore(n: No, antes: No): No { this.filhos.splice(this.filhos.indexOf(antes), 0, n); return n; }
    cliques: Array<() => void> = []; envios: Array<(ev?: any) => void> = [];
    addEventListener(ev: string, fn: (ev?: any) => void): void { if (ev === 'click') this.cliques.push(fn); if (ev === 'submit') this.envios.push(fn); if (ev === 'input') this.digitou.push(fn); if (ev === 'change') this.mudou.push(fn); }
    digitou: Array<() => void> = []; mudou: Array<() => void> = []; type = ''; files: unknown[] = [];
    click(): void { if (this.type === 'file') { this.files = [{ name: 'ficticio.pdf' }]; this.mudou.forEach((f) => f()); } }   // escolher arquivo
    focus(): void { documento.activeElement = this; }
    setSelectionRange(): void { /* sem cursor aqui */ }
    remove(): void { /* sem árvore aqui */ }
    querySelector(): null { return null; }
  }
  const envios: string[] = [];
  const pedidos: string[] = []; const criados: No[] = [];
  const novo = (t: string): No => { const n = new No(t); criados.push(n); return n; };
  const corpo = new No('body');
  const documento: Record<string, any> = {
    activeElement: null,
    body: corpo, documentElement: new No('html'), addEventListener: () => undefined, removeEventListener: () => undefined,
    createElement: novo, createElementNS: (_n: string, t: string) => novo(t), createDocumentFragment: () => new No('#frag'),
    createTextNode: (t: string) => { const n = new No('#texto'); n.txt = t; return n; }, getElementById: () => null,
  };
  const ctx: Record<string, any> = {
    window: {}, CSS: { escape: (v: string) => v }, document: documento, Option: function (t: string) { const n = novo('option'); n.txt = t; return n; }, navigator: {}, Intl, Date, Math, Number, String, Array, Object, JSON, Promise, RegExp, isNaN, encodeURIComponent, setTimeout, clearTimeout,
    vdcPreparar: () => Promise.resolve({}),
    vdcEnviar: (st: any, info: any, _p: unknown, troca?: string) => { envios.push(`${st.cfg.linha}/${st.id} ${info.chave} ${troca ?? 'novo'}`); return Promise.resolve(); },
    vdcFetch: (rota: string, metodo: string) => { pedidos.push(`${metodo} ${rota}`); return Promise.resolve(typeof resposta === 'function' ? resposta(rota) : resposta); },
  };
  vm.createContext(ctx);
  const saida = 'window.Integradores = { abrir: abrir };';
  expect(TELA.split(saida)).toHaveLength(2);
  vm.runInContext(TELA.replace(saida, 'window.T = { montar: montar, carregar: carregar, enderecosDocs: enderecosDocs, secDocumentos: secDocumentos, cabecalho: cabecalho, secEmpresa: secEmpresa, topo: topo, secPerfil: secPerfil, secQuizCnpj: secQuizCnpj, linha: linha, falta: falta, rotOrigem: rotOrigem, trocarAba: trocarAba, abrirQuadro: abrirQuadro, erroDaTela: erroDaTela };'), ctx);
  return { ...ctx.window.T, pedidos, envios, documento, criados, corpo, raiz: new No('div') };
}

const PORTAL = '00000000-0000-4000-8000-000000000003';
const base = {
  fonte: 'portal+quiz', parceiro_id: PORTAL, lead_id: '801', outros_lead_ids: ['802'], completo: true, empresa: 'Voltaria Fictícia', cnpj: '99000003000109', cnpj_situacao: 'ativa',
  responsavel: 'Marina Exemplo', telefone: '34900000001', cidade: 'Uberlândia', uf: 'MG', status: 'novo', origem: { utm_source: 'ig', utm_content: null, canal: null },
  criado_em: '2026-12-17T15:00:00Z', perfil_completo_em: null, docs_total: 2, juncao: 'lead' as string | null, docs_lead: [{ lead_id: '802', total: 1 }], mesmo_cnpj_ids: [] as string[], quiz: null as any, portal: null as any,
};

describe('menu Integradores Eletroposto', () => {
  it('é um item próprio do menu lateral, só de sócio, fora do menu Eletroposto', () => {
    const item = INDEX.match(/<button[^>]*id="nav-integradores"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(item).toContain('class="sb-item"');
    expect(item).toContain('data-so-socio');
    expect(item).not.toContain('data-so-adm');
    expect(INDEX).toContain('html:not(.io-socio) [data-so-socio]{display:none!important}');
    expect(item).toContain('onclick="navIntegradores()"');
    expect(item).toMatch(/Integradores Eletroposto<\/button>$/);
    expect(INDEX.split('id="nav-integradores"')).toHaveLength(2);
  });
  it('a navegação barra quem não é sócio antes de abrir a tela', () => {
    const fn = INDEX.slice(INDEX.indexOf('function navIntegradores()'), INDEX.indexOf('function voltarDasObras()'));
    expect(fn.indexOf('socioBarrar(navIntegradores)')).toBeGreaterThan(0);
    expect(fn.indexOf('socioBarrar(navIntegradores)')).toBeLessThan(fn.indexOf('Integradores.abrir()'));
    expect(fn).toContain("marcarNavAtivo('nav-integradores')");
  });
  it('quem decide é o eu.socio do perfil: sócio que não é ADM vê, ADM que não é sócio não vê', async () => {
    const bloco = INDEX.slice(INDEX.indexOf("const ADM_CACHE = 'gerador-adm-v1';"), INDEX.indexOf('// Já na leitura do script, antes dos scripts defer'));
    const rodar = async (eu: Record<string, unknown>) => {
      const classes = new Set<string>(); const cofre: Record<string, string> = { 'irmaos-na-obra-auth-v1': JSON.stringify({ consultor: 'Ficticia' }) }; const passos: string[] = [];
      const ctx: Record<string, any> = {
        JSON, String, Promise, setTimeout: () => 0, solApi: async () => ({ ok: true, eu }), navGerador: () => passos.push('desviou'),
        localStorage: { getItem: (k: string) => cofre[k] ?? null, setItem: (k: string, v: string) => { cofre[k] = v; }, removeItem: (k: string) => { delete cofre[k]; } },
        document: { readyState: 'complete', documentElement: { dataset: { mode: 'app' }, classList: { contains: (c: string) => classes.has(c), toggle: (c: string, on: boolean) => { if (on) classes.add(c); else classes.delete(c); } } } },
      };
      vm.createContext(ctx);
      vm.runInContext(`${bloco}\nglobalThis.B = socioBarrar;`, ctx);
      const barrou = ctx.B(() => passos.push('abriu'));
      await new Promise((r) => { setImmediate(r); });
      return { barrou, passos, socio: classes.has('io-socio'), adm: classes.has('io-adm') };
    };
    expect(await rodar({ socio: true, adm: false })).toEqual({ barrou: true, passos: ['abriu'], socio: true, adm: false });
    expect(await rodar({ socio: false, adm: true })).toEqual({ barrou: true, passos: ['desviou'], socio: false, adm: true });
  });
  it('sair para outra tela esconde a seção', () => {
    expect(INDEX).toContain("['nav-integradores', 'integradoresSection', 'integradores-aberto']");
    expect(INDEX).toContain('<div id="integradoresSection" style="display:none;">');
  });
  it('a casca conhece o item no celular e nos subapps, também só para sócio', () => {
    expect(CASCA).toContain("var SO_SOCIO = { 'nav-integradores': 1 };");
    expect(CASCA).not.toMatch(/var SO_ADM = \{[^}]*'nav-integradores'/);
    expect(CASCA).toContain("{ chave: 'nav-integradores', rotulo: 'Integradores Eletroposto' }");
    expect(CASCA).toContain("integradores: 'navIntegradores'");
    expect(CASCA).toContain("'nav-integradores': { index: 'integradores' }");
  });
  it('o arquivo novo carrega no index e entra no precache do sw.js', () => {
    expect(INDEX).toContain('<script src="/gerador/integradores.js"></script>');
    expect(SW).toContain("'/gerador/integradores.js'");
  });
});

describe('de onde a tela lê', () => {
  it('pede a lista na rota do servidor', async () => {
    const t = abrirModulo();
    await t.carregar();
    expect(t.pedidos).toEqual(['GET /gerador/nexus/equipe/integradores']);
  });
  it('não lê tabela direto nem envia mensagem', () => {
    expect(TELA).not.toMatch(/eletroposto_parceria|nexus_parceiros|supabase|\/rest\/v1|\.from\(/i);
    expect(TELA).not.toMatch(/send-text|zapi|enviar-?(mensagem|whats)|\bfetch\(|XMLHttpRequest|sendBeacon/i);
    expect(TELA).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });
  it('sem acesso e portal desligado têm aviso claro, nunca tela em branco', () => {
    const t = abrirModulo();
    expect(t.erroDaTela({ status: 403, json: { erro: 'so_socio' } })).toEqual({ t: 'Sem acesso', d: 'Só os sócios abrem esta tela.' });
    expect(t.erroDaTela({ status: 503 }).t).toBe('Portal desligado');
    expect(t.erroDaTela({ status: 0 }).t).toBe('Sem conexão');
    expect(t.erroDaTela({ status: 500 }).d).not.toBe('');
  });
});

describe('403 so_socio', () => {
  const negado = { status: 403, json: { erro: 'so_socio' } };
  it('a tela mostra só o aviso: sem painel, sem abas, sem lista', async () => {
    const t = abrirModulo(negado);
    t.montar(t.raiz);
    await t.carregar();
    const [, geral, tudo] = t.raiz.filhos;
    expect(geral.textContent).toBe('Sem acesso|Só os sócios abrem esta tela.');
    expect(tudo.hidden).toBe(true);
    expect(tudo.filhos[0].filhos).toHaveLength(0);
    expect(tudo.filhos[5].filhos).toHaveLength(0);
    for (const k of [1, 2, 3]) expect(tudo.filhos[k].hidden).toBe(true);   // abas, legenda e filtros
  });
  it('os documentos mostram um aviso e a tela continua de pé', async () => {
    const t = abrirModulo(negado);
    const s = t.secDocumentos({ ...base, fonte: 'portal', lead_id: null, outros_lead_ids: [], docs_lead: [] });
    await new Promise((r) => { setImmediate(r); });
    expect(s.textContent).toContain('Só os sócios abrem estes documentos.');
  });
});

describe('em qual linha os documentos moram', () => {
  const fim = '/docs';
  it('só no quiz: linha integrador, com o código do lead', async () => {
    const t = abrirModulo();
    t.secDocumentos({ ...base, fonte: 'quiz', parceiro_id: null, outros_lead_ids: [] });
    expect(t.pedidos).toEqual([`GET /gerador/clientes/integrador/801${fim}`]);
  });
  it('só no portal: linha parceiro, com o código do parceiro', () => {
    const t = abrirModulo();
    t.secDocumentos({ ...base, fonte: 'portal', lead_id: null, outros_lead_ids: [], docs_lead: [] });
    expect(t.pedidos).toEqual([`GET /gerador/clientes/parceiro/${PORTAL}${fim}`]);
  });
  it('portal e quiz: anexa na linha parceiro e mostra o que já tinha entrado pelo quiz', () => {
    const t = abrirModulo();
    expect(t.enderecosDocs(base).principal).toEqual({ linha: 'parceiro', codigo: PORTAL });
    expect(t.enderecosDocs(base).doQuiz).toEqual([{ linha: 'integrador', codigo: '802' }]);   // só o cadastro que tem documento
  });
  it('contagem indisponível não esconde os documentos do quiz', () => {
    const t = abrirModulo();
    expect(t.enderecosDocs({ ...base, docs_total: null, docs_lead: [] }).doQuiz).toHaveLength(2);
    expect(t.enderecosDocs({ ...base, docs_total: 0, docs_lead: [] }).doQuiz).toHaveLength(0);
  });
});

describe('o quadro da empresa', () => {
  const portal = { papel_revenda: true, papel_montagem: true, cap_eletrica_bt: true, equipe_tamanho: 8, raio_km: 200, termo_aceito_em: '2026-12-19T15:00:00Z', email: 'contato@exemplo.test' };
  it('seção sem dado não é desenhada', () => {
    const t = abrirModulo();
    expect(t.secPerfil({ ...base, quiz: null, portal: null })).toBeNull();
    expect(t.secPerfil({ ...base, quiz: { nome: base.responsavel, telefone: '5534900000001', atuacao: '' } })).toBeNull();
    expect(t.secQuizCnpj({ ...base, quiz: { atuacao: 'Integrador solar' } })).toBeNull();
    expect(t.topo({ ...base, status: null })).toBeNull();
  });
  it('quiz igual ao portal não se repete em lugar nenhum', () => {
    const t = abrirModulo();
    const i = { ...base, portal, quiz: { nome: 'MARINA EXEMPLO', telefone: '(34) 90000-0001', empresa: 'voltaria ficticia', cidade: 'Uberlândia - MG', cnpj: '99.000.003/0001-09', criado_em: base.criado_em, atuacao: 'Integrador solar', interesse: 'As duas coisas: vender e executar', equipe: 'Tenho equipe própria' } };
    expect(t.secEmpresa(i).textContent + t.secPerfil(i).textContent).not.toContain('No quiz');
    const perfil = t.secPerfil(i).textContent;
    for (const rot of ['O que faz hoje', 'Como quer trabalhar', 'Equipe']) expect(perfil.split(rot), rot).toHaveLength(2);
    expect(perfil).toContain('Integrador solar');
    expect(perfil).toContain('Equipe|8 pessoas, equipe própria');
    expect(perfil).not.toMatch(/Marina|9900|Uberl|Quer atuar|Pessoas na equipe/i);
  });
  it('quando o quiz diz outra coisa, vale o portal e o quiz vem embaixo', () => {
    const t = abrirModulo();
    const i = { ...base, portal, quiz: { nome: 'Paulo Modelo', telefone: '34900000009', criado_em: base.criado_em, interesse: 'Vender pro meu cliente e vocês executam', equipe: 'Trabalho sozinho' } };
    const empresa = t.secEmpresa(i).textContent;
    expect(empresa).toContain('Responsável|Marina ExemploNo quiz: Paulo Modelo');
    expect(empresa).toMatch(/Telefone\|\(34\) 90000-0001Copiar\|.*No quiz: \(34\) 90000-0009/);
    const perfil = t.secPerfil(i).textContent;
    expect(perfil).toContain('Revenda\nMontagem e engenhariaNo quiz: Vender pro meu cliente e vocês executam');
    expect(perfil).toContain('8 pessoasNo quiz: Trabalho sozinho');
  });
  it('só com o quiz, a resposta é o próprio valor, sem "No quiz"', () => {
    const t = abrirModulo();
    const s = t.secPerfil({ ...base, fonte: 'quiz', parceiro_id: null, juncao: null, quiz: { interesse: 'As duas coisas: vender e executar', equipe: 'Trabalho sozinho' } }).textContent;
    expect(s).toContain('Equipe|Trabalho sozinho');
    expect(s).not.toContain('No quiz');
  });
  it('as datas saem numa linha só, em ordem, e só as que existem', () => {
    const t = abrirModulo();
    expect(t.secEmpresa({ ...base, portal, perfil_completo_em: '2026-12-18T15:00:00Z' }).textContent.replace(/\u00a0/g, ' ')).toContain('Entrou em 17/12/2026 · Perfil completo em 18/12/2026 · Termo aceito em 19/12/2026');
    expect(t.secEmpresa(base).textContent.replace(/\u00a0/g, ' ')).toMatch(/Entrou em 17\/12\/2026(\||$)/);
  });
  it('situação e notas da equipe abrem o quadro', () => {
    const t = abrirModulo();
    expect(t.topo({ ...base, portal: { notas_equipe: 'Ligar na segunda.' } }).textContent).toMatch(/^Situação\|.+\|Notas da equipe\|Ligar na segunda\.$/);
  });
  it('o que falta: um texto por linha, o mesmo na lista e no topo do quadro', () => {
    const t = abrirModulo();
    const quiz = { ...base, completo: false, fonte: 'quiz', parceiro_id: null, juncao: null };
    const meio = (p: any) => ({ ...base, completo: false, fonte: 'portal', juncao: null, portal: p });
    const cheio = { tem_logo: true, cidade: 'Uberlândia', uf: 'MG', raio_km: 200, papel_revenda: false, papel_montagem: true };
    const casos = [
      [quiz, 'Cadastro no Portal do Parceiro'],
      [meio({ ...cheio, tem_logo: false, cidade: ' ', raio_km: 0 }), 'Falta no portal: logo, cidade e raio de atendimento'],
      [meio({ ...cheio, uf: null }), 'Falta no portal: UF'],
      [meio({ ...cheio, papel_montagem: false, raio_km: null }), 'Falta no portal: raio de atendimento e como quer trabalhar'],
      [meio({}), 'Falta no portal: logo, cidade, UF, raio de atendimento e como quer trabalhar'],
      [meio({ ...cheio, equipe_tamanho: null, email: null }), 'Perfil do portal incompleto'],   // equipe, e-mail e o que executa não são exigidos
      [meio(null), 'Perfil do portal incompleto'],
    ] as const;
    for (const [i, texto] of casos) {
      expect(t.falta(i)).toBe(texto);
      expect(t.linha(i).textContent.split(texto)).toHaveLength(2);
      expect(t.cabecalho(i, null).textContent).toContain(texto);
      expect(t.linha(i).textContent).not.toMatch(/respondeu o quiz|(^|\|)Quiz(\||$)/);
    }
    expect(t.linha(base).textContent + t.cabecalho(base, null).textContent).not.toMatch(/Falta|incompleto/);
  });
  it('a lista do que falta tem os mesmos campos, na mesma ordem, que o faltasDoPerfil do servidor', () => {
    const t = abrirModulo();
    const nome: Record<string, string> = { logo: 'logo', cidade: 'cidade', uf: 'UF', raio_km: 'raio de atendimento', papel: 'como quer trabalhar' };
    const valores = { tem_logo: true, cidade: 'Uberlândia', uf: 'MG', raio_km: 10, papel_revenda: true };
    const chaves = Object.keys(valores);
    for (let m = 0; m < 2 ** chaves.length; m++) {
      const p = Object.fromEntries(Object.entries(valores).filter((_, k) => m & (1 << k))) as any;
      const nomes = faltasDoPerfil(p).map((k) => nome[k]);
      const texto = nomes.length ? `Falta no portal: ${nomes.join(', ').replace(/, ([^,]*)$/, ' e $1')}` : 'Perfil do portal incompleto';
      expect(t.falta({ ...base, completo: false, portal: p })).toBe(texto);
    }
  });
  it('CNPJ que está em mais de um cadastro leva a etiqueta na linha', () => {
    const t = abrirModulo();
    expect(t.linha({ ...base, mesmo_cnpj_ids: ['902'] }).textContent).toMatch(/99\.000\.003\/0001-09.*CNPJ repetido/);
    expect(t.linha(base).textContent).not.toContain('repetido');
    expect(t.linha({ ...base, mesmo_cnpj_ids: undefined }).textContent).not.toContain('repetido');
  });
  it('a aba de incompletos troca a coluna Cadastro por Falta, e cada aba tem a sua legenda', async () => {
    const t = abrirModulo({ status: 200, json: { ok: true, itens: [base, { ...base, completo: false, fonte: 'quiz', parceiro_id: null }], resumo: { total: 2, so_quiz: 1 } } });
    t.montar(t.raiz);
    await t.carregar();
    const [painel, , legenda, , , lista] = t.raiz.filhos[2].filhos;
    const colunas = () => lista.filhos[0].filhos[0].filhos[0].filhos[0].filhos.map((n: any) => n.textContent);
    expect(painel.textContent).not.toMatch(/quiz/i);
    expect(legenda.textContent).toBe('Completo: perfil preenchido no Portal do Parceiro. Os documentos contam à parte.');
    expect(colunas()).toContain('Cadastro');
    expect(colunas()).not.toContain('Falta');
    t.trocarAba('incompleto');
    expect(legenda.textContent).toBe('Incompleto: só respondeu o quiz ou não terminou o perfil no Portal do Parceiro.');
    expect(colunas()).toContain('Falta');
    expect(colunas()).not.toContain('Cadastro');
  });
  it('equipe: o número do portal e a resposta do quiz na mesma linha', () => {
    const t = abrirModulo();
    const eq = (n: number, equipe: string) => t.secPerfil({ ...base, portal: { equipe_tamanho: n }, quiz: { equipe } }).textContent;
    expect(eq(8, 'Tenho equipe própria')).toBe('Perfil|Equipe|8 pessoas, equipe própria');
    expect(eq(3, 'Terceirizo a instalação')).toBe('Perfil|Equipe|3 pessoas, terceiriza a instalação');
    expect(eq(2, 'Só vendo, não instalo')).toBe('Perfil|Equipe|2 pessoas, só vende, não instala');
    expect(eq(1, 'Trabalho sozinho')).toBe('Perfil|Equipe|1 pessoa, trabalha sozinho');
    expect(eq(1, 'Tenho equipe própria')).toBe('Perfil|Equipe|1 pessoaNo quiz: Tenho equipe própria');
  });
  it('quem se cadastrou direto no portal tem origem "Direto no portal"', () => {
    const t = abrirModulo();
    expect(t.rotOrigem('portal')).toBe('Direto no portal');
  });
  it('o carregador escolhido no site aparece uma vez, em Empresa, e só no formato combinado', () => {
    const t = abrirModulo();
    const com = (utm_content: string | null) => ({ ...base, origem: { utm_source: 'site', utm_content, canal: null } });
    expect(t.secEmpresa(com('integradores_dc120_3un')).textContent).toContain('Interesse informado no site|DC120, 3 unidades');
    expect(t.secEmpresa(com('integradores_dc80_1un')).textContent).toMatch(/Interesse informado no site\|DC80, 1 unidade(\||$)/);
    expect(t.cabecalho(com('integradores_dc120_3un')).textContent).not.toContain('integradores_dc120_3un');
    for (const outro of ['integradores_topo', 'integradores_dc120', 'x_integradores_dc120_3un', 'integradores_dc120_3un_b', '', null]) {
      expect(t.secEmpresa(com(outro)).textContent, String(outro)).not.toContain('Interesse informado');
    }
  });
  it('origem fora da tabela sai como texto, e nome de propriedade de objeto também', () => {
    const t = abrirModulo();
    expect(['instagram', 'constructor', '__proto__', 'tostring', 'meu_site'].map((k) => t.rotOrigem(k))).toEqual(['Instagram', 'Constructor', '  proto  ', 'Tostring', 'Meu site']);
  });
  it('Google e WhatsApp são só links que a pessoa abre', () => {
    expect(TELA).toContain("link('Pesquisar no Google', 'https://www.google.com/search?q=' + encodeURIComponent(busca))");
    expect(TELA).toContain("link('Abrir no WhatsApp', 'https://wa.me/55' + tel");
    expect(TELA.split('wa.me')).toHaveLength(2);
    expect(TELA).toContain("a.rel = 'noopener noreferrer'");
  });
});

describe('ligação só pelo CNPJ (o quiz não prova quem digitou)', () => {
  const quiz = { nome: 'Marina Exemplo', telefone: '5534900000001', empresa: 'Voltaria Fictícia', cidade: 'Uberlândia-MG', cnpj: base.cnpj, criado_em: base.criado_em, atuacao: 'Integrador solar' };
  it('os dados do quiz ficam num grupo à parte, com o aviso, e o telefone aparece mesmo igual ao de cima', () => {
    const t = abrirModulo();
    const s = t.secQuizCnpj({ ...base, juncao: 'cnpj', quiz }).textContent;
    expect(s).toContain('Informado no quiz (ligado pelo CNPJ)|Confirme com a empresa antes de usar estes dados.');
    expect(s).toContain('Telefone|(34) 90000-0001');
    expect(s).toContain('Abrir no WhatsApp');
    expect(s).toContain('Nome|Marina Exemplo');
    expect(s).toContain('Empresa|Voltaria Fictícia');
  });
  it('sem telefone no portal, a seção Empresa não oferece WhatsApp', () => {
    const t = abrirModulo();
    const s = t.secEmpresa({ ...base, juncao: 'cnpj', telefone: null, quiz }).textContent;
    expect(s).not.toMatch(/WhatsApp|90000/);
  });
  it('o perfil é só o do portal: resposta do quiz não entra nem como "No quiz"', () => {
    const t = abrirModulo();
    const i = { ...base, juncao: 'cnpj', portal: { equipe_tamanho: 8 }, quiz: { ...quiz, nome: 'Outra Pessoa', telefone: '34900000009', equipe: 'Trabalho sozinho' } };
    expect(t.secPerfil(i).textContent).toBe('Perfil|Equipe|8 pessoas');
    expect(t.secEmpresa(i).textContent).not.toMatch(/No quiz|Outra Pessoa|0009/);
  });
  it('com o vínculo direto, nada muda: sem grupo à parte e sem aviso', () => {
    const t = abrirModulo();
    expect(t.secQuizCnpj({ ...base, quiz })).toBeNull();
    const s = t.secPerfil({ ...base, quiz }).textContent;
    expect(s).toContain('Integrador solar');
    expect(s).not.toMatch(/Confirme|ligado pelo CNPJ|90000/);
  });
});

describe('documentos de antes do portal e CNPJ repetido', () => {
  const slots = [{ chave: 'certificados', rotulo: 'Certificados', aceita: 'ambos', varios: true }, { chave: 'outros', rotulo: 'Outros', aceita: 'ambos', varios: true }];
  const arq = (id: string, slot: string, rotulo: string | null) => ({ id, slot, mime: 'application/pdf', rotulo, em: base.criado_em, url: `https://arquivos.exemplo.test/${id}.pdf` });
  const doServidor = (rota: string) => ({ status: 200, json: { ok: true, slots, pode_remover: true, arquivos: rota.includes('/parceiro/') ? [arq('p1', 'outros', null)] : [arq('q1', 'outros', 'Cartão')] } });
  const espera = () => new Promise((r) => { setImmediate(r); });
  it('uma lista por tipo: o arquivo do quiz entra no tipo dele, com a etiqueta e sem Renomear', async () => {
    const t = abrirModulo(doServidor);
    const contas: Array<number | null> = [];
    const s = t.secDocumentos(base, (n: number | null) => contas.push(n));
    await espera();
    expect(t.pedidos).toEqual([`GET /gerador/clientes/parceiro/${PORTAL}/docs`, 'GET /gerador/clientes/integrador/802/docs']);
    expect(s.filhos[0].textContent).toBe('Documentos| · 2 arquivos');
    expect(contas).toEqual([2, 2]);
    const tipos = s.filhos[1].filhos;
    expect(tipos.map((d: any) => d.dataset.slot)).toEqual(['certificados', 'outros']);   // nenhum tipo repetido
    const [, doPortal, doQuiz] = tipos[1].filhos.map((n: any) => n.textContent);
    expect(doPortal).toMatch(/PDF · 17\/12\/2026/);
    expect(doPortal).toMatch(/Abrir\|Renomear\|Excluir$/);
    expect(doPortal).not.toContain('antes do portal');
    expect(doQuiz).toMatch(/CartãoPDF · 17\/12\/2026\|anexado antes do portal/);
    expect(doQuiz).toMatch(/Abrir\|Excluir$/);
  });
  it('fotos de obras sem nome viram Foto 1, Foto 2, da mais antiga para a mais nova; os outros tipos ficam como estão', async () => {
    const foto = (id: string, slot: string, rotulo: string, dia: string) => ({ id, slot, mime: 'image/jpeg', rotulo, em: `2026-12-${dia}T15:00:00Z`, url: `https://arquivos.exemplo.test/${id}.jpg` });
    const t = abrirModulo({ status: 200, json: { ok: true, pode_remover: true, slots: [{ chave: 'fotos_obras', rotulo: 'Fotos de obras', aceita: 'imagem', varios: true }, slots[1]], arquivos: [foto('a', 'fotos_obras', '', '10'), foto('b', 'fotos_obras', 'Posto modelo', '11'), foto('c', 'fotos_obras', '', '12'), foto('d', 'outros', '', '12')] } });
    const s = t.secDocumentos({ ...base, docs_lead: [] });
    await espera();
    const [fotos, outros] = s.filhos[1].filhos.map((n: any) => n.textContent);
    expect(fotos).toMatch(/Foto 1 · 10\/12\/2026.*Posto modeloImagem · 11\/12\/2026.*Foto 2 · 12\/12\/2026/s);
    expect(outros).toContain('Imagem · 12/12/2026');
    expect(outros).not.toContain('Foto');
  });
  it('excluir vai pela linha de onde o arquivo veio', async () => {
    for (const [nome, rota] of [['Excluir Cartão, de Outros', '/gerador/clientes/integrador/802/docs/q1'], ['Excluir PDF · 17/12/2026, de Outros', `/gerador/clientes/parceiro/${PORTAL}/docs/p1`]] as const) {
      const t = abrirModulo(doServidor);
      t.secDocumentos(base);
      await espera();
      t.criados.filter((n: any) => n.atributos['aria-label'] === nome)[0].cliques[0]();
      t.pedidos.length = 0;
      t.criados.filter((n: any) => n.tag === 'form').pop().envios[0]({ preventDefault: () => undefined });
      expect(t.pedidos).toEqual([`DELETE ${rota}`]);
    }
  });
  const botao = (t: any, nome: string) => t.criados.filter((n: any) => n.tag === 'button' && n.atributos['aria-label'] === nome).pop();
  it('confirmar exclusão: o foco nasce no Cancelar, nunca no botão que apaga', async () => {
    const t = abrirModulo(doServidor);
    t.secDocumentos(base);
    await espera();
    botao(t, 'Excluir Cartão, de Outros').cliques[0]();
    expect(t.documento.activeElement.textContent).toBe('Cancelar');
    expect(t.documento.activeElement.dataset.cancelar).toBe('1');
  });
  it('Anexar e Trocar gravam na linha do quadro, e o Trocar leva o arquivo dessa linha', async () => {
    const um = [{ chave: 'contrato_social', rotulo: 'Contrato social', aceita: 'ambos', varios: false }, { chave: 'cartao_cnpj', rotulo: 'Cartão CNPJ', aceita: 'ambos', varios: false }];
    const servidor = (rota: string) => ({ status: 200, json: { ok: true, slots: um, pode_remover: true, arquivos: rota.includes('/802/')
      ? [{ ...arq('velho', 'contrato_social', null), em: '2026-12-28T15:00:00Z' }, arq('velho2', 'cartao_cnpj', null)] : [arq('daqui', 'contrato_social', null)] } });
    const portal = abrirModulo(servidor);
    portal.secDocumentos(base);
    await espera();
    botao(portal, 'Trocar: Contrato social').cliques[0]();
    await espera();
    botao(portal, 'Anexar: Cartão CNPJ').cliques[0]();   // só existe na linha antiga: entra um novo, o antigo não é trocado
    await espera();
    expect(portal.envios).toEqual([`parceiro/${PORTAL} contrato_social daqui`, `parceiro/${PORTAL} cartao_cnpj novo`]);
    const quiz = abrirModulo(servidor);
    quiz.secDocumentos({ ...base, fonte: 'quiz', parceiro_id: null, juncao: null, outros_lead_ids: [], docs_lead: [] });
    await espera();
    botao(quiz, 'Trocar: Contrato social').cliques[0]();
    await espera();
    botao(quiz, 'Anexar: Cartão CNPJ').cliques[0]();
    await espera();
    expect(quiz.envios).toEqual(['integrador/801 contrato_social daqui', 'integrador/801 cartao_cnpj novo']);
  });
  it('anexar enquanto se renomeia outro arquivo não apaga o que foi digitado nem tira o foco', async () => {
    const t = abrirModulo(doServidor);
    t.secDocumentos(base);
    await espera();
    botao(t, 'Renomear PDF · 17/12/2026, de Outros').cliques[0]();
    const campo = () => t.criados.filter((n: any) => n.name === 'nome-arquivo').pop();
    const antes = campo();
    antes.value = 'Nome pela metade';
    antes.digitou[0]();
    botao(t, 'Anexar: Certificados').cliques[0]();
    await espera();
    expect(t.envios).toHaveLength(1);
    expect(campo()).not.toBe(antes);   // a lista foi redesenhada
    expect(campo().value).toBe('Nome pela metade');
    expect(t.documento.activeElement).toBe(campo());
  });
  it('se só a linha antiga falhar, os documentos do portal continuam na tela', async () => {
    const t = abrirModulo((rota) => (rota.includes('/parceiro/') ? doServidor(rota) : { status: 500, json: {} }));
    const s = t.secDocumentos(base);
    await espera();
    expect(s.textContent).toContain('Renomear');
    expect(s.textContent).toContain('Não consegui abrir os arquivos anexados antes do portal.');
  });
  it('mesmo CNPJ em outro cadastro: um botão por cadastro, que abre o quadro dele', async () => {
    const q = (id: string, nome: string, outros: string[]) => ({ ...base, fonte: 'quiz', juncao: null, parceiro_id: null, lead_id: id, outros_lead_ids: [], docs_lead: [], completo: false, empresa: null, responsavel: nome, mesmo_cnpj_ids: outros });
    const itens = [q('901', 'Primeira Fictícia', ['902']), q('902', 'Segunda Fictícia', ['901'])];
    const t = abrirModulo({ status: 200, json: { ok: true, slots: [], arquivos: [], itens, resumo: { total: 2, fora_da_lista: 0 } } });
    t.montar(t.raiz);
    await t.carregar();
    const s = t.secEmpresa(itens[0]);
    expect(s.textContent).toContain('Há outro cadastro do quiz com este CNPJ.');
    const b = t.criados.filter((n: any) => n.tag === 'button' && n.textContent === 'Abrir Segunda Fictícia, 17/12/2026');
    expect(b).toHaveLength(1);
    t.pedidos.length = 0;
    b[0].cliques[0]();
    expect(t.pedidos).toEqual(['GET /gerador/clientes/integrador/902/docs']);
    expect(t.secEmpresa({ ...itens[0], mesmo_cnpj_ids: [] }).textContent).not.toContain('outro cadastro');
  });
  it('o aviso do limite só aparece quando ficou alguém fora da lista', async () => {
    for (const [fora, texto] of [[0, ''], [37, 'A lista mostra os 2.000 cadastros mais recentes. Ficaram fora: 37.']] as const) {
      const t = abrirModulo({ status: 200, json: { ok: true, itens: [base], resumo: { total: 1 + fora, fora_da_lista: fora } } });
      t.montar(t.raiz);
      await t.carregar();
      const aviso = t.raiz.filhos[2].filhos[4];
      expect([aviso.hidden, aviso.textContent]).toEqual([!fora, texto]);
    }
  });
});

describe('texto digitado por quem preencheu o quiz nunca vira HTML', () => {
  const XSS = '<img src=x onerror=alert(1)>';
  it.each(['lead', 'cnpj'])('lista e quadro com marcação em todos os campos (junção %s)', async (juncao) => {
    const item = { ...base, juncao, completo: true, empresa: XSS, responsavel: XSS, cidade: XSS, origem: { utm_source: XSS, utm_content: XSS, canal: XSS }, quiz: { nome: `${XSS}b`, empresa: `${XSS}c`, cidade: `${XSS}d`, telefone: XSS, obs: XSS, atuacao: XSS } };
    const t = abrirModulo({ status: 200, json: { ok: true, slots: [], arquivos: [], itens: [item], resumo: { total: 1, completos: 1, por_uf: [{ chave: 'MG', total: 1 }], por_origem: [{ chave: XSS, total: 1 }] } } });
    t.montar(t.raiz);
    await t.carregar();
    const lista = t.raiz.textContent;
    expect(lista.split(XSS).length - 1).toBeGreaterThanOrEqual(5);   // nome, cidade, responsável, origem na linha, no painel e no filtro
    t.abrirQuadro(item, null);
    await new Promise((r) => { setImmediate(r); });
    const quadro = t.corpo.textContent;
    expect(quadro).toContain(`Veio de: ${XSS} · ${XSS}`);
    for (const c of [`${XSS}b`, `${XSS}c`, `${XSS}d`]) expect(quadro).toContain(c);
    const tags = new Set(t.criados.map((n: any) => n.tag));
    for (const proibida of ['img', 'script', 'iframe']) expect(tags.has(proibida)).toBe(false);
    for (const n of t.criados) {
      expect(Object.keys(n.atributos).filter((k) => /^on/i.test(k))).toEqual([]);
      if (n.href) expect(n.href).toMatch(/^https:\/\/(www\.google\.com|wa\.me)\/[^<>"' ]*$/);
    }
  });
});
