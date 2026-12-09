import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { etiquetaDeLead, ETIQUETAS_ORDEM } from '../services/agenda/origemEtiqueta';

// Canal do lead do eletroposto (09/12/2026): bio, DM/orgânico e tráfego não se misturam.
const DASH = join(__dirname, '..', '..', '..', 'dashboard', 'public');
const nenhum = new Set<string>();

type EtqJs = { etiquetaDeLead: (c: string, s?: string | null) => string; etiquetaCor: (e: string) => string };
function etiquetaJs(): EtqJs {
  const js = readFileSync(join(DASH, 'gerador', 'etiqueta.js'), 'utf8');
  return new Function(js + '\nreturn { etiquetaDeLead, etiquetaCor };')() as EtqJs;
}

describe('etiquetaDeLead: canal do eletroposto', () => {
  it('src=bio vira "EP Bio"', () => {
    expect(etiquetaDeLead('lp_eletroposto', 'bio', nenhum)).toBe('EP Bio');
    expect(etiquetaDeLead('lp_eletroposto', ' BIO ', nenhum)).toBe('EP Bio');
  });

  it('ig, instagram, dm, organic e organico continuam "EP Organic"', () => {
    for (const s of ['ig', 'instagram', 'dm', 'organic', 'organico']) {
      expect(etiquetaDeLead('lp_eletroposto', s, nenhum)).toBe('EP Organic');
    }
  });

  it('sem src (ou src de outro tipo) continua "EP Tráfego"', () => {
    expect(etiquetaDeLead('lp_eletroposto', null, nenhum)).toBe('EP Tráfego');
    expect(etiquetaDeLead('lp_eletroposto', '', nenhum)).toBe('EP Tráfego');
    expect(etiquetaDeLead('lp_eletroposto', 'fb', nenhum)).toBe('EP Tráfego');
  });

  it('no solar, src=bio é orgânico como o ig', () => {
    expect(etiquetaDeLead('lp_solar', 'bio', nenhum)).toBe('Solar Organic');
    expect(etiquetaDeLead('lp_solar', 'ig', nenhum)).toBe('Solar Organic');
  });

  it('src=bio não mexe em consultor nem em origem que não é da família', () => {
    expect(etiquetaDeLead('thiago', 'bio', new Set(['thiago']))).toBe('Manual');
    expect(etiquetaDeLead('prosp_eletroposto', null, nenhum)).toBe('EP Prospec');
  });

  it('"EP Bio" está na ordem das etiquetas, entre Organic e Prospec', () => {
    const i = ETIQUETAS_ORDEM.indexOf('EP Bio');
    expect(i).toBeGreaterThan(ETIQUETAS_ORDEM.indexOf('EP Organic'));
    expect(i).toBeLessThan(ETIQUETAS_ORDEM.indexOf('EP Prospec'));
  });

  it('o espelho do /gerador (etiqueta.js) dá as mesmas etiquetas e a cor da família EP', () => {
    const g = etiquetaJs();
    const casos: Array<[string, string | null]> = [
      ['lp_eletroposto', 'bio'], ['lp_eletroposto', 'ig'], ['lp_eletroposto', 'dm'], ['lp_eletroposto', 'instagram'],
      ['lp_eletroposto', 'organic'], ['lp_eletroposto', 'organico'], ['lp_eletroposto', null], ['lp_eletroposto', 'fb'],
      ['lp_solar', 'bio'], ['lp_solar', 'ig'], ['lp_solar', null], ['prosp_eletroposto', null],
    ];
    for (const [cb, s] of casos) expect(g.etiquetaDeLead(cb, s)).toBe(etiquetaDeLead(cb, s, new Set(['diego', 'giovanna', 'nilce', 'thiago'])));
    expect(g.etiquetaDeLead('lp_eletroposto', 'bio')).toBe('EP Bio');
    expect(g.etiquetaCor('EP Bio')).toBe('ep-bio');
  });

  it('a classe de cor tag-ep-bio existe na agenda, no CRM e na prospecção', () => {
    for (const f of ['agenda/index.html', 'index.html', 'prospeccao/index.html']) {
      expect(readFileSync(join(DASH, 'gerador', f), 'utf8')).toContain('tag-ep-bio');
    }
  });
});

describe('src do canal no front', () => {
  it('a bio manda src=bio (não ig) para a LP do tráfego, e src=dm para quem veio do convite da DM', () => {
    const html = readFileSync(join(DASH, 'io', 'interesse', 'index.html'), 'utf8');
    const m = html.match(/function irParaLpEletroposto\(\)[\s\S]*?\n  \}/);
    expect(m).not.toBeNull();
    expect(m![0]).toContain("q.set('src', q.get('utm_medium') === 'dm' ? 'dm' : 'bio')");
    expect(m![0]).not.toContain("'ig'");
  });

  it('leadSrc() da LP é primeiro toque: guarda o src da 1ª entrada da aba e não troca depois', () => {
    const html = readFileSync(join(DASH, 'io', 'eletroposto', 'index.html'), 'utf8');
    const m = html.match(/const SRC_KEY = 'ep_src';[\s\S]*?\nfunction leadSrc\(\)\{[\s\S]*?\n\}/);
    expect(m).not.toBeNull();
    const mk = (search: string, store: Record<string, string>) => new Function('location', 'sessionStorage', m![0] + '\nreturn leadSrc;')(
      { search },
      { getItem: (k: string) => (k in store ? store[k] : null), setItem: (k: string, v: string) => { store[k] = v; } },
    ) as () => string | null;
    const store: Record<string, string> = {};
    expect(mk('?src=bio&utm_source=instagram', store)()).toBe('bio');
    expect(store['ep_src']).toBe('bio');
    expect(mk('', store)()).toBe('bio');          // URL sem query: usa o guardado
    expect(mk('?src=ig', store)()).toBe('bio');   // primeiro toque: src novo na URL não troca
    const anuncio: Record<string, string> = {};
    expect(mk('', anuncio)()).toBeNull();         // anúncio: entrou sem src
    expect(mk('?src=bio', anuncio)()).toBeNull(); // e depois passou pela bio na mesma aba: segue tráfego
    expect(mk('?src=%3Cscript%3E', {})()).toBeNull();
  });
});
