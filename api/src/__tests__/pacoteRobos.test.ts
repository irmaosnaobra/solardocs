import { describe, it, expect, beforeEach, afterEach } from 'vitest';

// Os robôs e o Pix do plano quando o pacote de ferramentas abre para todos. Chave desligada ou só para a lista: tudo como hoje.

import { textoConhecimentoSolarDoc, textoRetomadaSolarDoc, valoresPermitidosCarla } from '../services/agentes5040/conhecimento/solardoc';
import { linkDoAvulsoVale, sistemaFixoCarla } from '../services/agentes5040/personas/carla';
import { validarFala } from '../services/agentes5040/trava';
import { planejarCarla } from '../services/agentes5040/carlaVivo';
import { PROMPT_PADRAO, promptComAdicionais } from '../services/agents/whatsapp/atendenteAnuncioPrompt';
import { buildSystemPrompt, legendaDoCurso } from '../services/agents/whatsapp/whatsappAgentService';
import { adicionaisDoPedido } from '../services/produtos/adicionaisPlanoPix';
import { conversaDoLead, saida } from './_agentes5040Util';

const TRAVADO = 'Para assinantes, as ferramentas extras são vendidas dentro do app num pacote de pagamento único por Pix. Ele reúne as que a conta ainda não tem, e o valor aparece no app, porque varia por conta. Não informe o preço do pacote: oriente a pessoa a ver no app. As ferramentas do pacote ficam liberadas enquanto a assinatura estiver ativa. Se ela parar, travam; ao reassinar, abrem de novo sem novo pagamento.';

// As linhas de hoje, escritas à mão.
const MENSAL = 'Ferramentas adicionais, só quando a conversa pede e de preferência depois que pagou o plano: Venda Off-Grid, Estoque em Dia e Fecha Vendas, R$ 17 por mês cada, ou as 4 ferramentas da loja do app por R$ 40 por mês. Valem enquanto ele paga e cancela quando quiser. Quem vai assinar vê as ferramentas no checkout do plano: R$ 17 por mês cada, ou as 4 por R$ 30 por mês. Quem já tem uma delas continua com ela, sem cobrança nova. A Precificação Profissional segue avulsa, R$ 67.';
const RETOMADA_MENSAL = 'Não vêm no plano de R$ 67 e ficam na loja do app: Venda Off-Grid, Estoque em Dia, Precificação, Fecha Vendas, LimpaPro. Venda Off-Grid, Estoque em Dia, Fecha Vendas e LimpaPro saem por R$ 17 por mês cada, ou as 4 por R$ 40 por mês, e valem enquanto ele paga. A Precificação é avulsa. Assinar o plano não libera nenhum deles.';
const SEM_ANUAL = '- Não existe cupom, nem desconto, nem Pix de R$ 19, nem plano anual.';
const QUANDO = '- Só fale das ferramentas extras quando a conversa pedir, e de preferência depois que a pessoa pagou o plano.';
const AO_CLIENTE = 'As ferramentas extras são vendidas dentro do app, num pacote de pagamento único por Pix. O valor aparece no app.';
/** Preço ou nome da venda mensal que acabou. */
const VENDA_MENSAL = /R\$ ?(?:17|30|40)(?![\d.])|por mês cada|adiciona(?:l|is) (?:mensa|por mês|pagos)|checkout do plano/i;

const CHAVES = ['ADICIONAIS_MENSAIS', 'PACOTE_FERRAMENTAS_LIGADO', 'PACOTE_FERRAMENTAS_SO_EMAILS', 'UPSELL_ANUAL_LIGADO'] as const;
const ENV = { ...process.env };
const env = (v: Partial<Record<(typeof CHAVES)[number], string>>) => { for (const k of CHAVES) delete process.env[k]; Object.assign(process.env, v); };
const linhas = (t: string) => t.split('\n');
const ultima = (l: string[]) => l[l.length - 1];
const reais = (t: string) => [...new Set([...t.matchAll(/R\$\s*(\d+)/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
const fala = (bolha: string) => validarFala(saida([bolha]), conversaDoLead(), { persona: 'carla', completa: true }).join(' | ');

const giovanna = () => buildSystemPrompt({ email: 'x@y.com', nome_empresa: 'ACME', tem_cnpj: true, nome: 'Joao', plano: 'free' } as never);
/** O que o sistema responde à Carla quando ela tenta mandar a página de fora de uma ferramenta. */
const recusaDoLink = () => {
  const r = planejarCarla({
    saida: saida(['Segue.', 'https://solardoc.app/dimensionamento'], { peca: { tipo: 'link', id: 'avulso:offgrid' } }),
    posse: { links: [], imagens: [] } as never, msgs: [], fala: { id: 1 }, textosDoLead: ['oi'],
  });
  return r.ok ? '' : r.aviso;
};

afterEach(() => { process.env = { ...ENV }; });

describe('pacote desligado ou só para a lista: os robôs falam como hoje', () => {
  for (const [nome, extra] of [
    ['sem a chave', {}],
    ['chave em 0', { PACOTE_FERRAMENTAS_LIGADO: '0' }],
    ['só para a lista', { PACOTE_FERRAMENTAS_LIGADO: '1', PACOTE_FERRAMENTAS_SO_EMAILS: 'dentro@x.com' }],
  ] as const) {
    it(`${nome}: textos, valores e bump mensais`, () => {
      env({ ADICIONAIS_MENSAIS: '1', ...extra });
      expect(linhas(textoConhecimentoSolarDoc())).toContain(`- ${MENSAL}`);
      expect(linhas(textoConhecimentoSolarDoc())).toContain(SEM_ANUAL);
      expect(ultima(textoRetomadaSolarDoc())).toBe(RETOMADA_MENSAL);
      expect(valoresPermitidosCarla()).toEqual([67, 17, 30, 40]);
      expect(sistemaFixoCarla()).toContain('as ferramentas da loja do app são adicionais, cobrados à parte por mês.');
      expect(sistemaFixoCarla()).toContain('- Ferramentas adicionais: Venda Off-Grid, Estoque em Dia e Fecha Vendas, R$ 17 por mês cada, ou as 4 ferramentas da loja do app por R$ 40 por mês.');
      expect(sistemaFixoCarla()).not.toContain(TRAVADO);
      expect(adicionaisDoPedido(['offgrid', 'nada'])).toEqual(['offgrid']);
    });

    it(`${nome}: Giovanna, atendente de anúncio e recusa do link`, () => {
      env({ ADICIONAIS_MENSAIS: '1', ...extra });
      expect(giovanna()).toContain('- PREÇO ÚNICO, R$ 67/mês: documentos ILIMITADOS com a marca dele. Da loja do app, Venda Off-Grid, Estoque em Dia, Fecha Vendas e LimpaPro são adicionais por mês: R$ 17 cada, ou as 4 por R$ 40 por mês dentro do app (no checkout do plano, as 4 saem por R$ 30 por mês). Valem enquanto ele paga e cancela quando quiser. A Precificação é vendida à parte. Nada disso vem no plano de R$ 67. Quem já tem uma delas continua com ela.\n');
      expect(legendaDoCurso()).toBe('Fecha Vendas: 6 módulos em texto, com respostas de objeção e mensagens prontas. Adicional de R$ 17 por mês.');
      const p = promptComAdicionais(PROMPT_PADRAO).replace(/\r/g, '');
      expect(p).toContain('Não inclui as ferramentas da loja do app: Venda Off-Grid, Estoque em Dia,\nFecha Vendas e LimpaPro são adicionais de R$ 17 por mês cada, ou as 4 por\nR$ 40 por mês no app e R$ 30 por mês no checkout do plano. Valem enquanto\npaga e cancela quando quiser. Assinar o plano não libera nenhuma delas.\nPrecificação não vem no mensal.');
      expect(p).toContain('como incluídas no mensal.\nO Estoque em Dia o mensalista pode levar como adicional, R$ 17 por mês.');
      expect(p).toContain('incluída na assinatura: são adicionais pagos por mês. Prometer teste grátis');
      expect(recusaDoLink()).toBe('AVISO DO SISTEMA: esta ferramenta agora é adicional mensal: a compra é no app ou no checkout do plano, e a página de fora tem o preço antigo. Não mande link dela; explique em uma frase. Reescreva a resposta sem essa peça (peca nula, uma bolha só) e siga a conversa; use a ação continuar.');
      for (const t of [giovanna(), p, recusaDoLink(), legendaDoCurso()]) expect(t).not.toContain('pacote de pagamento único');
    });
  }
});

describe('sem adicionais mensais: Giovanna, atendente e legenda são os de sempre, com ou sem pacote', () => {
  for (const extra of [{}, { PACOTE_FERRAMENTAS_LIGADO: '1' }]) {
    it(JSON.stringify(extra), () => {
      env(extra);
      expect(giovanna()).toContain('O que fica em *Para crescer* no menu');
      expect(promptComAdicionais(PROMPT_PADRAO)).toBe(PROMPT_PADRAO);
      expect(legendaDoCurso()).toBe('Kit de Fechamento — 6 módulos + bônus, liberado junto com a assinatura.');
    });
  }
});

describe('plano anual: o mesmo texto em qualquer estado das chaves', () => {
  for (const extra of [{}, { ADICIONAIS_MENSAIS: '1' }, { ADICIONAIS_MENSAIS: '1', PACOTE_FERRAMENTAS_LIGADO: '1' }]) {
    it(JSON.stringify(extra), () => {
      env({ ...extra, UPSELL_ANUAL_LIGADO: '1' });
      expect(linhas(textoConhecimentoSolarDoc())).toContain(SEM_ANUAL);
    });
  }
});

describe('pacote aberto a todos', () => {
  beforeEach(() => env({ ADICIONAIS_MENSAIS: '1', PACOTE_FERRAMENTAS_LIGADO: '1' }));

  it('o texto travado entra no conhecimento, na retomada e no bloco fixo', () => {
    expect(linhas(textoConhecimentoSolarDoc())).toContain(`- ${TRAVADO}`);
    expect(ultima(textoRetomadaSolarDoc())).toBe(
      `Não vêm no plano de R$ 67 e ficam na loja do app: Venda Off-Grid, Estoque em Dia, Precificação, Fecha Vendas, LimpaPro. ${TRAVADO} Assinar o plano não libera nenhum deles.`);
    expect(sistemaFixoCarla().split(`- ${TRAVADO}`)).toHaveLength(3);
    expect(sistemaFixoCarla()).toContain('as ferramentas da loja do app são extras, vendidas à parte dentro do app.');
  });

  it('nada de adicional por mês, de checkout com ferramenta nem do LimpaPro no conhecimento', () => {
    const tudo = [textoConhecimentoSolarDoc(), ...textoRetomadaSolarDoc(), sistemaFixoCarla()].join('\n');
    expect(tudo).not.toMatch(/R\$ (?:17|30|40)\b|por mês cada|cobrados à parte por mês|ferramentas adicionais|checkout do plano/i);
    expect(textoConhecimentoSolarDoc()).not.toMatch(/LimpaPro/i);
  });

  it('valores permitidos: exatamente os que os textos citam; nem mensal nem degrau do pacote', () => {
    const citados = reais([textoConhecimentoSolarDoc(), ...textoRetomadaSolarDoc()].join('\n').replace('nem Pix de R$ 19', ''));
    expect(valoresPermitidosCarla()).toEqual([67]);
    expect(citados).toEqual([67]);
    expect(sistemaFixoCarla()).toContain('Nunca escreva valor em reais que não seja um destes: R$ 67.');
    for (const v of [97, 77, 57, 40, 30, 27, 17]) expect(fala(`O pacote sai por R$ ${v}.`), `R$ ${v}`).toMatch(/valor fora da tabela/);
    expect(fala('O plano sai por R$ 67 por mês.')).toBe('');
  });

  it('a Carla lê quando falar das ferramentas antes do texto do pacote', () => {
    expect(sistemaFixoCarla()).toContain(`${QUANDO}\n- ${TRAVADO}`);
  });

  it('Giovanna: o texto travado no lugar dos preços mensais', () => {
    const p = giovanna();
    expect(p).toContain(TRAVADO);
    expect(p).toContain('PREÇO ÚNICO, R$ 67/mês: documentos ILIMITADOS com a marca dele.');
    expect(p).not.toMatch(VENDA_MENSAL);
    expect(p).not.toContain('*Para crescer*');
  });

  it('atendente de anúncio: os 3 trechos trocados, sem preço mensal', () => {
    const p = promptComAdicionais(PROMPT_PADRAO).replace(/\r/g, '');
    expect(p.split(TRAVADO)).toHaveLength(3);
    expect(p).toContain('Não inclui as ferramentas da loja do app: Venda Off-Grid, Estoque em Dia,');
    expect(p).toContain('incluída na assinatura: são extras, vendidas à parte dentro do app. Prometer teste grátis');
    expect(p).not.toMatch(VENDA_MENSAL);
    expect(p).not.toContain('Kit de Fechamento na assinatura');
    expect(promptComAdicionais('texto editado à mão')).toBe('texto editado à mão');
  });

  it('a legenda da imagem do curso, que vai ao cliente, é só a frase aprovada', () => {
    expect(legendaDoCurso()).toBe(AO_CLIENTE);
  });

  it('a recusa do link de fora explica o pacote, sem adicional mensal', () => {
    expect(recusaDoLink()).toContain(TRAVADO);
    expect(recusaDoLink()).toContain(`${TRAVADO} Não mande link da página de fora: a compra é dentro do app. Explique em uma frase.`);
    expect(recusaDoLink()).not.toMatch(VENDA_MENSAL);
  });

  it('a trava deixa passar o que o texto novo manda dizer', () => {
    for (const t of [
      AO_CLIENTE,
      'As ferramentas extras são vendidas dentro do app, num pacote de pagamento único por Pix.',
      'Ele reúne as que a sua conta ainda não tem, e o valor aparece no app, porque varia por conta.',
      'Ficam liberadas enquanto a assinatura estiver ativa. Se ela parar, travam; ao reassinar, abrem de novo sem novo pagamento.',
    ]) expect(fala(t), t).toBe('');
  });

  it('continua sem link de fora das 3 ferramentas', () => {
    expect(['offgrid', 'inventario', 'curso-fechamento'].map(linkDoAvulsoVale)).toEqual([false, false, false]);
  });

  it('o Pix do plano não contrata mais o adicional', () => {
    expect(adicionaisDoPedido(['offgrid', 'inventario'])).toEqual([]);
  });
});
