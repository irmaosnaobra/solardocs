import { describe, it, expect } from 'vitest';
import {
  MSG_LINK_GRANDE, normalizarLinkLocal, lerRegistroDocs, slotsDoRegistro, comLink, semLink, comArquivo, semArquivo, registroDocsVazio, CATALOGO, MSG_LINK_INVALIDO,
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

describe('registro com link', () => {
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
