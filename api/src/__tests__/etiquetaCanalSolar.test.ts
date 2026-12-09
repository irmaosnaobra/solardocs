import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { etiquetaDeLead, ETIQUETAS_ORDEM } from '../services/agenda/origemEtiqueta';

// Canal do lead do solar (09/12/2026): a bio leva ao quiz do tráfego (/io/solar) com src=bio; bio, DM/orgânico e tráfego não se misturam.
const DASH = join(__dirname, '..', '..', '..', 'dashboard', 'public');
const nenhum = new Set<string>();

type EtqJs = { etiquetaDeLead: (c: string, s?: string | null) => string; etiquetaCor: (e: string) => string };
function etiquetaJs(): EtqJs {
  const js = readFileSync(join(DASH, 'gerador', 'etiqueta.js'), 'utf8');
  return new Function(js + '\nreturn { etiquetaDeLead, etiquetaCor };')() as EtqJs;
}

describe('etiquetaDeLead: canal do quiz solar', () => {
  it('lp_solar com src=bio vira "Solar Bio"', () => {
    expect(etiquetaDeLead('lp_solar', 'bio', nenhum)).toBe('Solar Bio');
    expect(etiquetaDeLead('lp_solar', ' BIO ', nenhum)).toBe('Solar Bio');
  });

  it('ig, instagram, dm, organic e organico seguem "Solar Organic"', () => {
    for (const s of ['ig', 'instagram', 'dm', 'organic', 'organico']) {
      expect(etiquetaDeLead('lp_solar', s, nenhum)).toBe('Solar Organic');
    }
  });

  it('sem src (ou src de outro tipo) segue "Solar Tráfego"', () => {
    expect(etiquetaDeLead('lp_solar', null, nenhum)).toBe('Solar Tráfego');
    expect(etiquetaDeLead('lp_solar', '', nenhum)).toBe('Solar Tráfego');
    expect(etiquetaDeLead('lp_solar', 'fb', nenhum)).toBe('Solar Tráfego');
  });

  it('só o quiz (lp_solar) ganha "Solar Bio": as outras origens de solar seguem como eram', () => {
    expect(etiquetaDeLead('lead-meta', 'bio', nenhum)).toBe('Solar Organic');
    expect(etiquetaDeLead('manychat', 'bio', nenhum)).toBe('Solar Organic');
    expect(etiquetaDeLead('prosp_solar', 'bio', nenhum)).toBe('Solar Organic');
    expect(etiquetaDeLead('thiago', 'bio', new Set(['thiago']))).toBe('Manual');
  });

  it('o eletroposto não muda: bio = "EP Bio", dm = "EP Organic", sem src = "EP Tráfego"', () => {
    expect(etiquetaDeLead('lp_eletroposto', 'bio', nenhum)).toBe('EP Bio');
    expect(etiquetaDeLead('lp_eletroposto', 'dm', nenhum)).toBe('EP Organic');
    expect(etiquetaDeLead('lp_eletroposto', null, nenhum)).toBe('EP Tráfego');
  });

  it('"Solar Bio" está na ordem das etiquetas, entre Organic e Prospec', () => {
    const i = ETIQUETAS_ORDEM.indexOf('Solar Bio');
    expect(i).toBeGreaterThan(ETIQUETAS_ORDEM.indexOf('Solar Organic'));
    expect(i).toBeLessThan(ETIQUETAS_ORDEM.indexOf('Solar Prospec'));
  });

  it('o espelho do /gerador (etiqueta.js) dá as mesmas etiquetas e a cor da família solar', () => {
    const g = etiquetaJs();
    const consultores = new Set(['diego', 'giovanna', 'nilce', 'thiago']);
    const casos: Array<[string, string | null]> = [
      ['lp_solar', 'bio'], ['lp_solar', 'ig'], ['lp_solar', 'dm'], ['lp_solar', 'instagram'], ['lp_solar', 'organic'],
      ['lp_solar', 'organico'], ['lp_solar', null], ['lp_solar', 'fb'], ['lp_solar_teste', 'bio'],
      ['lead-meta', 'bio'], ['manychat', 'bio'], ['prosp_solar', 'bio'], ['lp_eletroposto', 'bio'],
    ];
    for (const [cb, s] of casos) expect(g.etiquetaDeLead(cb, s)).toBe(etiquetaDeLead(cb, s, consultores));
    expect(g.etiquetaDeLead('lp_solar', 'bio')).toBe('Solar Bio');
    expect(g.etiquetaCor('Solar Bio')).toBe('solar-bio');
  });

  it('a classe de cor tag-solar-bio existe na agenda, no CRM, na prospecção e nos dois CSS io2', () => {
    for (const f of ['agenda/index.html', 'index.html', 'prospeccao/index.html', 'ui/io2-cores-index.css', 'ui/io2-cores-prospeccao.css']) {
      expect(readFileSync(join(DASH, 'gerador', f), 'utf8')).toContain('tag-solar-bio');
    }
  });

  it("o painel de leads por origem tem a cor de 'Solar Bio'", () => {
    const tsx = readFileSync(join(DASH, '..', 'src', 'app', '(dashboard)', 'admin', '_components', 'LeadsOrigemPanel.tsx'), 'utf8');
    expect(tsx).toContain("'Solar Bio':");
  });
});

describe('src do canal no front (solar)', () => {
  it('a bio manda src=bio (não ig) para o quiz solar do tráfego, e src=dm para quem veio do convite da DM', () => {
    const html = readFileSync(join(DASH, 'io', 'interesse', 'index.html'), 'utf8');
    const m = html.match(/function irParaQuizSolar\(\)[\s\S]*?\n  \}/);
    expect(m).not.toBeNull();
    expect(m![0]).toContain("q.set('src', q.get('utm_medium') === 'dm' ? 'dm' : 'bio')");
    expect(m![0]).toContain("q.set('utm_source', 'bio'); q.set('utm_medium', 'bio_ig')");
    expect(m![0]).toContain("location.href = '/io/solar/?' + q.toString()");
    expect(m![0]).not.toContain("'ig'");
  });

  it('as 3 entradas da bio chamam o quiz solar: clique na porta, "também quero saber de" e rascunho restaurado', () => {
    const html = readFileSync(join(DASH, 'io', 'interesse', 'index.html'), 'utf8');
    expect(html).toContain("if (p === 'solar') { irParaQuizSolar(); return; }");
    expect(html).toContain("if (alvo === 'solar') { irParaQuizSolar(); return; }");
    expect(html).toContain("if (estado.porta === 'solar') { irParaQuizSolar(); return; }");
    // e as do eletroposto continuam como eram
    expect(html).toContain("if (p === 'eletroposto') { irParaLpEletroposto(); return; }");
    expect(html).toContain("if (alvo === 'eletroposto') { irParaLpEletroposto(); return; }");
  });

  it('leadSrc() do quiz solar é primeiro toque: guarda o src da 1ª entrada da aba e não troca depois', () => {
    const html = readFileSync(join(DASH, 'io', 'solar', 'index.html'), 'utf8');
    const m = html.match(/const SRC_KEY = 'solar_src';[\s\S]*?\nfunction leadSrc\(\)\{[\s\S]*?\n\}/);
    expect(m).not.toBeNull();
    const mk = (search: string, store: Record<string, string>) => new Function('location', 'sessionStorage', m![0] + '\nreturn leadSrc;')(
      { search },
      { getItem: (k: string) => (k in store ? store[k] : null), setItem: (k: string, v: string) => { store[k] = v; } },
    ) as () => string;
    const store: Record<string, string> = {};
    expect(mk('?src=bio&utm_source=bio', store)()).toBe('bio');
    expect(store['solar_src']).toBe('bio');
    expect(mk('', store)()).toBe('bio'); // URL sem query: usa o guardado
    expect(mk('?src=ig', store)()).toBe('bio'); // primeiro toque: src novo na URL não troca
    const anuncio: Record<string, string> = {};
    expect(mk('', anuncio)()).toBe(''); // anúncio: entrou sem src
    expect(mk('?src=bio', anuncio)()).toBe(''); // e depois passou pela bio na mesma aba: segue tráfego
    expect(mk('?src=%3Cscript%3E', {})()).toBe('');
  });

  it('o quiz manda o src ao gravar o card (corpoBase) e a API grava o src no card', () => {
    const html = readFileSync(join(DASH, 'io', 'solar', 'index.html'), 'utf8');
    expect(html).toContain('src: SRC || undefined');
    const api = readFileSync(join(__dirname, '..', 'routes', 'ioSolar.ts'), 'utf8');
    expect(api.match(/src: \/\^\[a-z0-9_-\]\{1,20\}\$\/\.test\(src\) \? src : null/g)?.length).toBe(2);
  });
});
