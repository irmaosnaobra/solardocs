import { describe, it, expect } from 'vitest';
import {
  MSG_LINK_ESPACOS, MSG_LINK_GRANDE, normalizarLinkLocal, lerRegistroDocs, slotsDoRegistro, comLink, semLink, comArquivo, semArquivo, registroDocsVazio, CATALOGO, MSG_LINK_INVALIDO,
} from '../services/gerador/docsCliente';

// Link do endereço no lugar do KMZ (01/12/2026): o que a pessoa cola, como o registro guarda e o que conta como item feito. Dados inventados.

const CAMINHO = 'vendasolar/201/aaaaaaaa-aaaa-4aaa-8aaa-000000000001.jpg';
const arq = { id: 'a1', slot: 'fachada', caminho: CAMINHO, mime: 'image/jpeg', bytes: 10, em: '2026-12-01T10:00:00.000Z', por: 'nilce' };

describe('normalizarLinkLocal', () => {
  it('URL longa do google.com/maps fica como veio', () => {
    const u = 'https://www.google.com/maps/place/Uberl%C3%A2ndia,+MG/@-18.9186,-48.2772,13z/data=!3m1!4b1';
    expect(normalizarLinkLocal(`  ${u} `)).toEqual({ ok: true, url: u });
  });
  it('link curto maps.app.goo.gl fica como veio', () => {
    expect(normalizarLinkLocal('https://maps.app.goo.gl/AbC123xyz')).toEqual({ ok: true, url: 'https://maps.app.goo.gl/AbC123xyz' });
  });
  it('coordenadas com 4 casas (vírgula, ponto e vírgula, espaço, vírgula decimal) viram o link do Google Maps', () => {
    const esperado = { ok: true, url: 'https://www.google.com/maps?q=-18.9186,-48.2772' };
    expect(normalizarLinkLocal('-18.9186, -48.2772')).toEqual(esperado);
    expect(normalizarLinkLocal('-18.9186,-48.2772')).toEqual(esperado);
    expect(normalizarLinkLocal('-18.9186 -48.2772')).toEqual(esperado);
    expect(normalizarLinkLocal('-18,9186; -48,2772')).toEqual(esperado);
    expect(normalizarLinkLocal('-18.912345, -48.275432')).toEqual({ ok: true, url: 'https://www.google.com/maps?q=-18.912345,-48.275432' });
  });
  it('coordenada com menos de 4 casas, fora da faixa ou texto qualquer: recusa com a mensagem que diz o que colar', () => {
    for (const ruim of ['-18.91, -48.27', '-18.9186, -48.27', '-98.9186, -48.2772', '-18.9186, -248.2772', 'rua das flores, 10', 'casa do joão', '', '   ',
      'ftp://maps.google.com/x', 'https://localhost/x', 'javascript:alert(1)', null, 42]) {
      expect(normalizarLinkLocal(ruim), String(ruim)).toEqual({ ok: false, error: MSG_LINK_INVALIDO });
    }
    expect(MSG_LINK_INVALIDO).toBe('Cole o link do Google Maps ou as coordenadas (ex.: -18.9186, -48.2772).');
  });
});

describe('normalizarLinkLocal: tolerâncias e endurecimento (01/12)', () => {
  const ok = (url: string) => ({ ok: true, url });
  const ruim = { ok: false, error: MSG_LINK_INVALIDO };
  it('link no meio de um texto: vale o primeiro, sem a pontuação final', () => {
    expect(normalizarLinkLocal('Rua X, 123 https://maps.app.goo.gl/AbC')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal('(veja https://maps.app.goo.gl/AbC).')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal('aqui: https://maps.app.goo.gl/AbC, e https://outro.com/x;')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal('https://maps.app.goo.gl/AbC;')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal('casa\nhttps://maps.app.goo.gl/AbC')).toEqual(ok('https://maps.app.goo.gl/AbC'));
  });
  it('domínio de mapa sem esquema ganha https://', () => {
    for (const d of ['maps.app.goo.gl/AbC', 'goo.gl/maps/AbC', 'maps.google.com/?q=x', 'www.google.com/maps/place/X', 'google.com/maps/place/X', 'www.google.com.br/maps/place/X', 'google.com.br/maps/place/X', 'MAPS.APP.GOO.GL/AbC']) {
      const r = normalizarLinkLocal(d);
      expect(r.ok, d).toBe(true);
      expect((r as { url: string }).url, d).toMatch(/^https:\/\//);
    }
    expect(normalizarLinkLocal('maps.app.goo.gl/AbC')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal('exemplo.com.br/maps/x')).toEqual(ruim);   // domínio que não é de mapa conhecido, sem esquema
  });
  it('largura zero e controle saem; guarda o href com o esquema em minúsculas', () => {
    expect(normalizarLinkLocal('\u200Bhttps://maps.app.goo.gl/\u200CAbC\u200D\uFEFF')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal('https://maps.app.goo.gl/Ab\u0007C')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal('HTTPS://Maps.App.Goo.Gl/AbC')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal('HTTP://www.google.com/maps')).toEqual(ok('http://www.google.com/maps'));
  });
  it('recusa usuário/senha, IP (v4 e v6, inclusive numérico) e localhost', () => {
    for (const u of ['https://user@maps.app.goo.gl/AbC', 'https://user:senha@maps.google.com/x', 'https://127.0.0.1/maps', 'http://192.168.0.10:8080/x', 'https://[::1]/x',
      'https://[2001:db8::1]/maps', 'https://2130706433/x', 'https://localhost/x', 'https://app.localhost/x', 'https://maps/x']) {
      expect(normalizarLinkLocal(u), u).toEqual(ruim);
    }
  });
  it('mais de 2000 caracteres: mensagem própria; no limite passa', () => {
    const grande = normalizarLinkLocal(`https://www.google.com/maps/place/${'a'.repeat(2000)}`);
    expect(grande).toEqual({ ok: false, error: MSG_LINK_GRANDE });
    expect(MSG_LINK_GRANDE).toBe('O link é grande demais (máximo 2000 caracteres). Cole o link curto do Google Maps (Compartilhar > Copiar link).');
    const url = `https://www.google.com/maps/place/${'a'.repeat(2000 - 'https://www.google.com/maps/place/'.length)}`;
    expect(url.length).toBe(2000);
    expect(normalizarLinkLocal(url)).toEqual(ok(url));
  });
  it('coordenadas não mudam', () => {
    expect(normalizarLinkLocal('-18.9186, -48.2772')).toEqual(ok('https://www.google.com/maps?q=-18.9186,-48.2772'));
    expect(normalizarLinkLocal('-18.91, -48.27')).toEqual(ruim);
  });
});

describe('normalizarLinkLocal: revisão do #176 (B a F)', () => {
  const ok = (url: string) => ({ ok: true, url });
  it('B: ")" e "]" finais só saem quando sobram fechamentos; os outros sinais finais saem sempre', () => {
    expect(normalizarLinkLocal('https://www.google.com/maps/place/Foo+(Loja)')).toEqual(ok('https://www.google.com/maps/place/Foo+(Loja)'));
    expect(normalizarLinkLocal('https://pt.wikipedia.org/wiki/Foo_(bar)')).toEqual(ok('https://pt.wikipedia.org/wiki/Foo_(bar)'));
    expect(normalizarLinkLocal('(veja https://maps.app.goo.gl/x)')).toEqual(ok('https://maps.app.goo.gl/x'));
    expect(normalizarLinkLocal('(veja https://pt.wikipedia.org/wiki/Foo_(bar))')).toEqual(ok('https://pt.wikipedia.org/wiki/Foo_(bar)'));
    expect(normalizarLinkLocal('[https://maps.app.goo.gl/x]')).toEqual(ok('https://maps.app.goo.gl/x'));
    expect(normalizarLinkLocal('olha https://maps.app.goo.gl/x?!.')).toEqual(ok('https://maps.app.goo.gl/x'));
  });
  it('C: texto que começa pelo link e continua (espaço no meio do endereço) é recusado; texto antes do link segue aceito', () => {
    const esp = { ok: false, error: MSG_LINK_ESPACOS };
    expect(normalizarLinkLocal('https://www.google.com/maps?q=Rua Goiás 845')).toEqual(esp);
    expect(normalizarLinkLocal('www.google.com/maps/place/Rua+X, 123')).toEqual(esp);
    expect(normalizarLinkLocal('https://maps.app.goo.gl/AbC obrigado')).toEqual(esp);
    expect(MSG_LINK_ESPACOS).toBe('Não consegui separar o link do texto. Cole só o link do Google Maps (Compartilhar > Copiar link).');
    expect(normalizarLinkLocal('Rua X, 123 https://maps.app.goo.gl/AbC')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal('  https://maps.app.goo.gl/AbC  .')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal('https://maps.app.goo.gl/AbC https://outro.com/x')).toEqual(ok('https://maps.app.goo.gl/AbC'));
  });
  it('D: invisíveis de direção, U+2060, hífen suave e BOM saem', () => {
    const c = (...n: number[]) => String.fromCharCode(...n);
    expect(normalizarLinkLocal(`https://maps.app.goo.gl/AbC${c(0x200E)}`)).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal(`${c(0x202A)}https://maps.app.goo.gl/${c(0x200F)}A${c(0x00AD)}b${c(0x2060)}C${c(0x202C)}${c(0x2066)}${c(0x2069)}${c(0xFEFF)}`)).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal(`https://maps.app.goo.gl/AbC${c(0x0007)}`)).toEqual(ok('https://maps.app.goo.gl/AbC'));
  });
  it('E: com dois links vale o primeiro de mapa; sem nenhum de mapa, o primeiro', () => {
    expect(normalizarLinkLocal('texto http://a.b/c https://maps.app.goo.gl/real')).toEqual(ok('https://maps.app.goo.gl/real'));
    expect(normalizarLinkLocal('texto https://a.b/c https://d.e/f')).toEqual(ok('https://a.b/c'));
    expect(normalizarLinkLocal('x https://a.b/c https://www.google.com/maps/place/X y https://maps.app.goo.gl/z')).toEqual(ok('https://www.google.com/maps/place/X'));
    expect(normalizarLinkLocal('x https://www.google.com/search?q=maps https://waze.com/ul?q=1')).toEqual(ok('https://waze.com/ul?q=1'));
  });
  it('F: sem esquema aceita também g.co/kgs, maps.google.com.br, waze e apple maps', () => {
    expect(normalizarLinkLocal('g.co/kgs/AbC123')).toEqual(ok('https://g.co/kgs/AbC123'));
    expect(normalizarLinkLocal('maps.google.com.br/maps?q=x')).toEqual(ok('https://maps.google.com.br/maps?q=x'));
    expect(normalizarLinkLocal('waze.com/ul?ll=1,2')).toEqual(ok('https://waze.com/ul?ll=1,2'));
    expect(normalizarLinkLocal('ul.waze.com/ul?q=x')).toEqual(ok('https://ul.waze.com/ul?q=x'));
    expect(normalizarLinkLocal('maps.apple.com/?q=x')).toEqual(ok('https://maps.apple.com/?q=x'));
  });
});

// Segunda revisão do #176 (01/12): desempenho, ida e volta com a leitura, texto antes/depois do link, sinais colados no fim e domínios de mapa.
describe('normalizarLinkLocal: segunda revisão do #176 (1 a 6)', () => {
  const ok = (url: string) => ({ ok: true, url });
  const ruim = { ok: false, error: MSG_LINK_INVALIDO };
  const esp = { ok: false, error: MSG_LINK_ESPACOS };
  const cp = (...n: number[]) => String.fromCodePoint(...n);
  const ms = (f: () => unknown): number => { const t0 = process.hrtime.bigint(); f(); return Number(process.hrtime.bigint() - t0) / 1e6; };

  it('1: ")" e "]" em massa não travam (custo linear) e o texto colado tem teto', () => {
    expect(normalizarLinkLocal('https://a' + ')'.repeat(40000))).toEqual({ ok: false, error: MSG_LINK_GRANDE });
    // limites folgados (o CI é mais lento): o risco coberto, custo quadrático, levaria dezenas de segundos
    expect(ms(() => normalizarLinkLocal('https://a' + ')'.repeat(40000)))).toBeLessThan(1000);
    expect(ms(() => normalizarLinkLocal('https://maps.app.goo.gl/x' + ')'.repeat(3000)))).toBeLessThan(1000);
    expect(ms(() => normalizarLinkLocal('https://maps.app.goo.gl/x' + ']'.repeat(3000)))).toBeLessThan(1000);
    expect(ms(() => normalizarLinkLocal('http://a.b '.repeat(300)))).toBeLessThan(1000);
    // dentro do teto o resultado é o de sempre: os fechamentos que sobram saem, o link fica
    expect(normalizarLinkLocal('https://maps.app.goo.gl/x' + ')'.repeat(30))).toEqual(ok('https://maps.app.goo.gl/x'));
  });

  it('2: IDN torto: recusado, ou aceito e relido igual (o parser de URL varia entre versões do Node)', () => {
    const r = normalizarLinkLocal('https://xn-ü.com/x');
    if (r.ok) {
      expect(lerRegistroDocs({ arquivos: [], links: { kmz: { url: r.url, em: '' } } }).links?.kmz?.url).toBe(r.url);
    } else {
      expect(r).toEqual(ruim);
    }
  });

  it('2b: teto bruto de 16000 caracteres, conferido antes de limpar (10 MB de DEL não custam CPU)', () => {
    const grande = { ok: false, error: MSG_LINK_GRANDE };
    expect(normalizarLinkLocal('https://a.b/x' + '\u007F'.repeat(10_000_000))).toEqual(grande);
    expect(normalizarLinkLocal(('a' + '\u007F').repeat(5_000_000))).toEqual(grande);
    expect(ms(() => normalizarLinkLocal('https://a.b/x' + '\u007F'.repeat(10_000_000)))).toBeLessThan(1000);
    expect(ms(() => normalizarLinkLocal(('a' + '\u007F').repeat(5_000_000)))).toBeLessThan(1000);
    // 16000 brutos seguem o fluxo normal (limpos, o link vale); 16001 são recusados
    const link = 'https://maps.app.goo.gl/AbC';
    expect(normalizarLinkLocal(link + cp(0x200B).repeat(16000 - link.length))).toEqual(ok(link));
    expect(normalizarLinkLocal(link + cp(0x200B).repeat(16001 - link.length))).toEqual(grande);
  });

  it('2: invariante de ida e volta: o que normalizarLinkLocal aceita, lerRegistroDocs mantém', () => {
    const entradas = [
      'https://maps.app.goo.gl/AbC123xyz', 'https://maps.app.goo.gl/7KqZpXyW3aBcDeF19', 'http://maps.app.goo.gl/x', 'https://goo.gl/maps/abcDEF12', 'https://g.co/kgs/Xy12Ab',
      'https://www.google.com/maps/place/Uberl%C3%A2ndia,+MG/@-18.9186,-48.2772,13z/data=!3m1!4b1!4m6!3m5!1s0x94a4450e8d6c0a1b:0x2f1f!8m2!3d-18.9!4d-48.27',
      'https://www.google.com.br/maps/@-18.9186,-48.2772,17z', 'https://www.google.com/maps?q=-18.9186,-48.2772', 'https://maps.google.com/?q=Uberlândia',
      'https://www.google.com/maps/dir/?api=1&destination=-18.91,-48.27', 'https://www.google.com/maps/place/Foo+(Loja)', 'https://pt.wikipedia.org/wiki/Foo_(bar)',
      "https://www.google.com/maps/place/McDonald's/@-18.9186,-48.2772,17z", `https://www.google.com/maps/place/${'a'.repeat(1900)}`,
      'https://waze.com/ul?ll=-18.9186,-48.2772&navigate=yes', 'https://ul.waze.com/ul?place=ChIJ&ll=-18.91%2C-48.27', 'https://maps.apple.com/?ll=-18.9186,-48.2772&q=Casa',
      'https://uberlândia.com.br/x', 'https://pão.com/x', 'https://日本語.jp/x', 'https://xn--po-sia.com/x', 'https://xn--uberlndia-f2a.com.br/x',
      'Casa do João: Rua X, 123 https://maps.app.goo.gl/AbC', '(veja https://maps.app.goo.gl/AbC).',
      `${cp(0x201C)}https://maps.app.goo.gl/7KqZpXyW3aBcDeF19${cp(0x201D)}`, `https://maps.app.goo.gl/AbC${cp(0x1F4CD)}`, 'maps.app.goo.gl/AbC', 'www.waze.com/ul?ll=1,2',
      '-18.9186, -48.2772', '-18,9186; -48,2772', '-18.912345 -48.275432', 'https://xn-ü.com/x', 'https://xn--xn--joa.com/x', 'https://a.b/x%ZZ', 'https://a.b/ção',
    ];
    expect(entradas.length).toBeGreaterThanOrEqual(25);
    let aceitas = 0;
    for (const x of entradas) {
      const r = normalizarLinkLocal(x);
      if (!r.ok) continue;
      aceitas++;
      expect(lerRegistroDocs({ arquivos: [], links: { kmz: { url: r.url, em: '' } } }).links?.kmz.url, x).toBe(r.url);
    }
    expect(aceitas).toBeGreaterThanOrEqual(25);
  });

  it('3: texto antes do link com espaço dentro da URL, ou texto depois do link, é recusado; texto antes do link segue aceito', () => {
    const pin = cp(0x1F4CD);
    for (const x of ['Local: https://www.google.com/maps/search/Rua Goiás, 845 Uberlândia', 'Endereço do cliente https://www.google.com/maps?q=Rua Goiás 845',
      '- https://www.google.com/maps/place/Rua Goiás, 845', '(https://www.google.com/maps/place/Rua Goiás, 845', 'Endereço: https://www.google.com/maps/place/Rua Goiás, 845 - Centro',
      `${pin} https://www.google.com/maps/place/Rua Goiás, 845`, `${pin}https://www.google.com/maps/search/Rua Goiás, 845 Uberlândia`,
      'Segue https://maps.app.goo.gl/AbC obrigado', 'https://maps.app.goo.gl/AbC\n\nCasa do João',
      'Casa https://maps.app.goo.gl/AbC\nRua Goiás 845']) {   // este último tem texto DEPOIS do link: recusado (regra decidida)
      expect(normalizarLinkLocal(x), x).toEqual(esp);
    }
    expect(normalizarLinkLocal('Casa do João: Rua X, 123 https://maps.app.goo.gl/AbC')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal('Casa\nhttps://maps.app.goo.gl/AbC')).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(MSG_LINK_ESPACOS).toBe('Não consegui separar o link do texto. Cole só o link do Google Maps (Compartilhar > Copiar link).');
  });

  it('4: aspas curvas, « », reticências e emoji colados no fim saem; apóstrofo no caminho do link fica (no query o parser troca por %27, que é equivalente)', () => {
    const base = 'https://maps.app.goo.gl/7KqZpXyW3aBcDeF19';
    expect(normalizarLinkLocal(`${cp(0x201C)}${base}${cp(0x201D)}`)).toEqual(ok(base));
    expect(normalizarLinkLocal(`${cp(0x2018)}${base}${cp(0x2019)}`)).toEqual(ok(base));
    expect(normalizarLinkLocal(`${cp(0xAB)}https://maps.app.goo.gl/AbC${cp(0xBB)}`)).toEqual(ok('https://maps.app.goo.gl/AbC'));
    expect(normalizarLinkLocal(`${base}${cp(0x2026)}`)).toEqual(ok(base));
    expect(normalizarLinkLocal(`${base}${cp(0x1F4CD)}`)).toEqual(ok(base));
    expect(normalizarLinkLocal(`${base}${cp(0x1F44D, 0x1F3FD)}`)).toEqual(ok(base));
    expect(normalizarLinkLocal(`${base}${cp(0x1F1E7, 0x1F1F7)}`)).toEqual(ok(base));
    expect(normalizarLinkLocal(`${base}${cp(0x2764, 0xFE0F)}`)).toEqual(ok(base));
    expect(normalizarLinkLocal(`${base}${cp(0x1F4CD)} ${cp(0x1F44D)}`)).toEqual(ok(base));
    const mc = "https://www.google.com/maps/place/McDonald's/@-18.9186,-48.2772,17z";
    expect(normalizarLinkLocal(mc)).toEqual(ok(mc));
  });

  it('5: domínio sem esquema só vale com os pontos de verdade (regex literal)', () => {
    for (const d of ['maps-app.goo.gl/abc', 'maps-google.com/x', 'wwwXgoogle.com/maps', 'google.com-br/maps/x']) expect(normalizarLinkLocal(d), d).toEqual(ruim);
    expect(normalizarLinkLocal('www.waze.com/ul?ll=1,2')).toEqual(ok('https://www.waze.com/ul?ll=1,2'));
    expect(normalizarLinkLocal('maps.google.com?q=Uberlandia')).toEqual(ok('https://maps.google.com/?q=Uberlandia'));
    expect(normalizarLinkLocal('g.co/kgs/AbC123')).toEqual(ok('https://g.co/kgs/AbC123'));
    expect(normalizarLinkLocal('maps.google.com.br/maps?q=x')).toEqual(ok('https://maps.google.com.br/maps?q=x'));
  });

  it('6: com dois links, host de mapa só vale inteiro (maps.google.com.evil.com não é mapa)', () => {
    expect(normalizarLinkLocal('texto https://evil.com/maps e https://maps.google.com.evil.com/maps')).toEqual(ok('https://evil.com/maps'));
    expect(normalizarLinkLocal('x https://a.b/c https://maps.google.com.br/maps?q=1')).toEqual(ok('https://maps.google.com.br/maps?q=1'));
  });

  it('3b: texto depois do último link é recusado com qualquer número de links; o texto entre links não é conferido', () => {
    expect(normalizarLinkLocal('https://a.com/x https://maps.app.goo.gl/AbC12 obrigado')).toEqual(esp);
    expect(normalizarLinkLocal('texto http://a.b/c https://maps.app.goo.gl/real')).toEqual(ok('https://maps.app.goo.gl/real'));
    expect(normalizarLinkLocal('https://a.com/x e depois https://maps.app.goo.gl/AbC12')).toEqual(ok('https://maps.app.goo.gl/AbC12'));
  });
});

describe('registro com link', () => {
  it('A: link que o #175 já gravou sobrevive à leitura (as regras novas valem só na gravação)', () => {
    const longo = `https://www.google.com/maps/place/${'ã'.repeat(990)}`;
    expect(longo.length).toBeLessThanOrEqual(2000);
    expect(normalizarLinkLocal(longo).ok).toBe(false);   // gravar hoje recusa (href codificado passa de 2000)...
    const links = {
      kmz: { url: longo, em: '2026-12-01T10:00:00.000Z' },
    };
    expect(lerRegistroDocs({ arquivos: [], links }).links).toEqual(links);   // ...mas ler o que já estava gravado, não descarta
    for (const url of ['https://user@maps.app.goo.gl/x', 'https://192.168.0.1/maps', 'https://app.localhost/x']) {
      expect(normalizarLinkLocal(url).ok, url).toBe(false);
      expect(lerRegistroDocs({ arquivos: [], links: { kmz: { url, em: '' } } }).links?.kmz.url, url).toBe(url);
    }
    // o que nunca foi link continua descartado
    for (const url of ['javascript:alert(1)', 'ftp://maps.google.com/x', 'https://semponto/x', 'https://a b.com/x', `https://maps.google.com/${'a'.repeat(2000)}`]) {
      expect(lerRegistroDocs({ arquivos: [], links: { kmz: { url, em: '' } } }).links, url).toBeUndefined();
    }
  });
  it('só o kmz aceita link no catálogo', () => {
    expect(CATALOGO.vendasolar.filter((i) => i.link).map((i) => i.chave)).toEqual(['kmz']);
    expect(CATALOGO.eletroposto.some((i) => i.link) || CATALOGO.solar.some((i) => i.link)).toBe(false);
  });
  it('lerRegistroDocs preserva links válidos e descarta o torto e o de slot que não aceita link', () => {
    const r = lerRegistroDocs({
      arquivos: [arq], alteracoes: [], apagados: [],
      links: {
        kmz: { url: 'https://maps.app.goo.gl/x1', em: '2026-12-01T10:00:00.000Z', por: 'nilce', lixo: 1 },
        fachada: { url: 'https://maps.app.goo.gl/x2', em: '' },
        outros: 'https://maps.app.goo.gl/x3',
      },
    });
    expect(r.links).toEqual({ kmz: { url: 'https://maps.app.goo.gl/x1', em: '2026-12-01T10:00:00.000Z', por: 'nilce' } });
    expect(r.arquivos).toHaveLength(1);
    expect(lerRegistroDocs({ arquivos: [], links: { kmz: { url: 'javascript:alert(1)', em: '' } } }).links).toBeUndefined();
    expect(lerRegistroDocs({ arquivos: [], links: ['x'] }).links).toBeUndefined();
  });
  it('slotsDoRegistro junta arquivos e links; gravar arquivo não perde o link e gravar link não perde arquivo', () => {
    const comL = comLink(comArquivo(registroDocsVazio(), arq), 'kmz', 'https://maps.app.goo.gl/x1', 'nilce', '2026-12-01T11:00:00.000Z');
    expect([...slotsDoRegistro(comL)].sort()).toEqual(['fachada', 'kmz']);
    expect(comL.alteracoes[comL.alteracoes.length - 1]).toEqual({ em: '2026-12-01T11:00:00.000Z', por: 'nilce', acao: 'anexou', slot: 'kmz' });
    const semA = semArquivo(comL, 'a1', 'nilce', '2026-12-01T12:00:00.000Z');
    expect(semA.links?.kmz.url).toBe('https://maps.app.goo.gl/x1');
    expect([...slotsDoRegistro(semA)]).toEqual(['kmz']);
    const semL = semLink(comL, 'kmz', 'nilce', '2026-12-01T13:00:00.000Z');
    expect(semL.links).toBeUndefined();
    expect(semL.arquivos).toHaveLength(1);
    expect(semLink(semL, 'kmz', 'nilce', 'x')).toBe(semL);
    // ida e volta pelo banco (JSON)
    expect(lerRegistroDocs(JSON.parse(JSON.stringify(comL))).links).toEqual(comL.links);
  });
});
