import { describe, it, expect } from 'vitest';
import { generateFromTemplate } from '../services/templateService';
import { pBRLParcela } from '../services/propostaSolarBase';
import { cenariosModerno } from './fixtures/propostaModernoDados';

// "Moderno clássico" (propostaSolar, modelo 5): o Moderno de antes de 18/11/2026, numa página contínua, sem capa.
// O que estas regras seguram: o 5 despacha para o desenho antigo (não para as folhas A4), sai com as MESMAS contas
// do Moderno A4, não imprime CPF fantasma e não deixa foto nem logo crua entrar no HTML do link público.
const cen = (nome: string) => cenariosModerno.find((x) => x.nome === nome)!;
const render = (nome: string, modelo: 2 | 5, extra: Record<string, unknown> = {}, empresa?: any) => {
  const c = cen(nome);
  return generateFromTemplate('propostaSolar', empresa ?? c.empresa, c.cliente, { ...c.campos, ...extra }, modelo);
};
// Texto visível: sem <style>, sem tags, sem SVG.
const texto = (h: string) => h.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ');

describe('Moderno clássico (modelo 5)', () => {
  it('despacha para o desenho antigo: página contínua, sem folhas A4 e sem capa', () => {
    const h = render('completa-bateria', 5);
    expect(h).toContain('<div class="hero">');
    expect(h).toContain('Olá,&nbsp;Maria Aparecida Souza!');
    expect(h).toContain('<div class="invest-box">');
    expect(h).toContain('Conta de luz nos próximos 25 anos');
    expect(h).not.toContain('class="page capa"');
    expect((h.match(/<div class="page[ "]/g) || []).length).toBe(1);
    // O Moderno A4 continua no 2.
    expect(render('completa-bateria', 2)).not.toBe(h);
  });

  for (const c of cenariosModerno) {
    it(`${c.nome}: renderiza sem campo quebrado`, () => {
      const t = texto(render(c.nome, 5));
      for (const proibido of ['___', 'undefined', 'NaN', 'null', 'Invalid Date', '[object Object]']) expect(t).not.toContain(proibido);
    });
  }

  // Valores em reais que o 5 imprime nos blocos de dinheiro (investimento, economia, conta, parcelas): cada um tem que
  // aparecer, igual, no HTML do Moderno A4 (modelo 2) da mesma proposta. Nada de conta montada à mão no teste.
  const BLOCOS_DINHEIRO = ['invest-value', 'invest-avista-value', 'invest-avista-economia', 'economia-value', 'compare-value',
    'compare-savings', 'invest-cartao-value', 'invest-financ-value', 'chart25-economia-val'];
  const reais = (s: string) => s.match(/R\$[\s\u00a0][\d.]+(?:,\d{2})?/g) || [];
  const reaisDosBlocos = (h: string) => BLOCOS_DINHEIRO.flatMap((cl) =>
    [...h.matchAll(new RegExp(`<div class="${cl}">([^<]*)</div>`, 'g'))].flatMap((m) => reais(m[1])));
  const FIN_NOVO = { fin_carencia_dias: 60, pag_fin_12: true, pag_fin_96: true, fin_prazo_livre: 110, fin_parcela_manual_96: '1.234,56' };
  for (const c of cenariosModerno) {
    for (const [rotulo, extra] of [['financiamento antigo', {}], ['financiamento novo', FIN_NOVO]] as const) {
      it(`${c.nome}, ${rotulo}: os valores em reais do 5 são os mesmos do Moderno A4`, () => {
        const v5 = reaisDosBlocos(render(c.nome, 5, extra));
        const t2 = texto(render(c.nome, 2, extra));
        expect(v5.length).toBeGreaterThan(0);
        for (const v of v5) expect(t2, v).toContain(v);
      });
    }
  }

  it('o 5 e o 2 da mesma proposta mandam o mesmo resumo do WhatsApp', () => {
    const c = cen('completa-bateria');
    const o2: { resumo?: string } = {}, o5: { resumo?: string } = {};
    generateFromTemplate('propostaSolar', c.empresa, c.cliente, { ...c.campos }, 2, o2);
    generateFromTemplate('propostaSolar', c.empresa, c.cliente, { ...c.campos }, 5, o5);
    expect(o5.resumo).toBeTruthy();
    expect(o5.resumo).toBe(o2.resumo);
  });

  it('financiamento novo: prazos de 12 a 96, carência em dias e 1ª parcela, parcela digitada com centavos', () => {
    const h = render('completa-bateria', 5, {
      fin_carencia_dias: 60, pag_fin_12: true, pag_fin_96: true, fin_prazo_livre: 110, fin_parcela_manual_96: '1.234,56',
    });
    expect(h).toContain('12× de ');
    expect(h).toContain('110× de ');
    expect(h).toContain(`96× de ${pBRLParcela(1234.56)}`);
    expect(h).toContain('Carência de 60 dias · 1ª parcela em');
    expect(h).not.toContain('120 dias de carência');
    // Documento antigo (sem fin_carencia_dias) segue como sempre saiu.
    expect(render('completa-bateria', 5)).toContain('120 dias de carência');
  });

  it('CPF vazio: nada de XXX nem rótulo de CPF vazio', () => {
    const t = texto(render('minimo', 5));
    expect(t).not.toContain('XXX');
    expect(t).not.toContain('CPF');
  });

  it('CPF preenchido: o desenho antigo não tinha linha de CPF do cliente e continua sem ela', () => {
    // O Moderno de antes de 18/11/2026 nunca imprimiu o documento do cliente (só o CNPJ da empresa no rodapé).
    const h = render('completa-bateria', 5);
    expect(h).not.toContain('529.982.247-25');
    expect(h).not.toContain('XXX');
    expect(texto(h)).toContain('CNPJ 11.222.333/0001-81');
  });

  it('foto e logo válidas entram; inválidas não entram cruas', () => {
    const ok = render('completa-bateria', 5, {}, { ...cen('completa-bateria').empresa, logo_base64: 'https://cdn.exemplo.com/logo.png' });
    expect(ok).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="Local da instalação"/>');
    expect(ok).toContain('<img src="https://cdn.exemplo.com/logo.png"');

    const ruim = '"><script>alert(1)</script>';
    const h = render('completa-bateria', 5, { foto_telhado_b64: `javascript:alert(1)${ruim}` },
      { ...cen('completa-bateria').empresa, logo_base64: `http://evil.example/x.png${ruim}` });
    expect(h).not.toContain('<script>alert(1)</script>');
    expect(h).not.toContain('javascript:alert');
    expect(h).not.toContain('evil.example');
    expect(h).not.toContain('Local da instalação');
    // Sem logo válida, o nome da empresa sai em texto com cor própria (não some em fundo branco nem herda branco).
    expect(h).toContain('color: #1F2937;">Sol Forte Energia</div>');
  });
});
