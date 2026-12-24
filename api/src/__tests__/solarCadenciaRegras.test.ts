import { describe, it, expect } from 'vitest';
import {
  DIAS_DA_ESCADA, PREFIXO_CADENCIA, DONAS_DA_CADENCIA, DONOS_QUE_TIRAM_O_TELEFONE, cardTiraOTelefone, chaveDoToque, formatarWhats, inicioDoDiaBRT, lerChaveDoToque, motivoDeFora, paradoDesde, proximoToque,
  type CardParado, type ToqueEnviado,
} from '../services/io/solarCadenciaRegras';
import { MENSAIS, textoCru, montarMensagem, saudacaoDaHora, CONDICAO_21X_VALE, ehDonoMasculino, type TextoId } from '../services/io/solarCadenciaTextos';

const DIA = 24 * 3_600_000;
const T0 = Date.parse('2026-06-01T12:00:00Z');   // quando o card parou
const em = (dias: number): number => T0 + dias * DIA;

const card = (extra: Partial<CardParado> = {}): CardParado => ({
  id: 1, status: 'nao_atendeu', quando: new Date(T0).toISOString(), created_at: new Date(T0 - DIA).toISOString(),
  vendedor_nome: 'Giovanna', created_by: 'lp_solar', observacao: null, cliente_nome: 'Maria Souza', cliente_telefone: '34999990000', ...extra,
});

describe('a escada: 1, 3, 7, 15, 30 e depois de 30 em 30', () => {
  it('DIAS = 1, 3, 7, 15, 30, 60, 90 ... 360', () => {
    expect([...DIAS_DA_ESCADA]).toEqual([1, 3, 7, 15, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360]);
  });

  it('percorre os toques na ordem, cada um vencendo no dia certo, com o texto certo', () => {
    const enviados: ToqueEnviado[] = [];
    const esperado: Array<[number, TextoId]> = [[1, 'T1'], [3, 'T2'], [7, 'T3'], [15, 'T4'], [30, 'T5'], [60, 'M1'], [90, 'M2'], [120, 'M3'], [150, 'M4'], [180, 'M1'], [210, 'M2'], [240, 'M3'], [270, 'M4'], [300, 'M1'], [330, 'M2'], [360, 'M3']];
    esperado.forEach(([dias, texto], n) => {
      const p = proximoToque(T0, enviados, em(dias));
      expect(p).toMatchObject({ tipo: 'proximo', n, texto, venceEm: em(dias), salto: false });
      enviados.push({ n, em: em(dias) });
    });
    // acabou a escada: depois do toque de 360 dias não há outro
    expect(proximoToque(T0, enviados, em(364))).toEqual({ tipo: 'fim', motivo: 'escada_acabou' });
  });

  it('o mensal revezado bate com a tabela do arquivo (Mensal 1 em 60 e 180, Mensal 2 em 90 e 210...)', () => {
    expect(MENSAIS.length).toBe(4);
    for (const [n, texto] of [[5, 'M1'], [8, 'M4'], [9, 'M1'], [10, 'M2']] as const) {
      const enviados = Array.from({ length: n }, (_, i) => ({ n: i, em: em(DIAS_DA_ESCADA[i]!) }));
      expect((proximoToque(T0, enviados, em(DIAS_DA_ESCADA[n]!)) as { texto: TextoId }).texto).toBe(texto);
    }
  });

  it('um toque atrasado empurra o seguinte: respeita o intervalo da escada contado do envio real (sem rajada de recuperação)', () => {
    // o T1 só saiu no dia 10; o T2 venceria no dia 3, mas espera 2 dias depois do envio real
    const p = proximoToque(T0, [{ n: 0, em: em(10) }], em(10));
    expect(p).toMatchObject({ tipo: 'proximo', n: 1, texto: 'T2', venceEm: em(12) });
    // e o T3 (dia 7) só 4 dias depois do T2 enviado no dia 12
    expect(proximoToque(T0, [{ n: 0, em: em(10) }, { n: 1, em: em(12) }], em(12))).toMatchObject({ n: 2, texto: 'T3', venceEm: em(16) });
  });

  it('o toque ainda não venceu antes do dia dele', () => {
    const p = proximoToque(T0, [], em(0.5)) as { venceEm: number };
    expect(p.venceEm).toBe(em(1));
    expect(p.venceEm > em(0.5)).toBe(true);
  });
});

describe('o fim, em 365 dias', () => {
  it('com mais de 365 dias parado não recebe nada (nem o primeiro toque)', () => {
    expect(proximoToque(T0, [], em(366))).toEqual({ tipo: 'fim', motivo: 'mais_de_365_dias' });
    expect(proximoToque(T0, [{ n: 3, em: em(100) }], em(366))).toEqual({ tipo: 'fim', motivo: 'mais_de_365_dias' });
  });
  it('exatamente em 365 dias ainda vale; um toque que venceria depois dos 365 não existe', () => {
    expect(proximoToque(T0, [{ n: 14, em: em(330) }], em(360))).toMatchObject({ tipo: 'proximo', n: 15, texto: 'M3' });
    // no salto: último envio no dia 340 -> o próximo seria no 370, depois do fim
    expect(proximoToque(T0, [{ n: 0, em: em(335), salto: true }, { n: 1, em: em(340) }], em(364))).toEqual({ tipo: 'fim', motivo: 'mais_de_365_dias' });
  });
});

describe('o salto para a fase mensal nos cards antigos', () => {
  it('card com mais de 30 dias parado no primeiro toque: um toque agora (o T1, com a apresentação e o PARAR) e depois a cada 30 dias', () => {
    const agora = em(100);
    const primeiro = proximoToque(T0, [], agora);
    expect(primeiro).toMatchObject({ tipo: 'proximo', n: 0, texto: 'T1', salto: true });
    expect((primeiro as { venceEm: number }).venceEm).toBeLessThanOrEqual(agora);

    const enviados: ToqueEnviado[] = [{ n: 0, em: agora, salto: true }];
    const segundo = proximoToque(T0, enviados, agora + 10 * DIA);
    expect(segundo).toMatchObject({ n: 1, texto: 'M1', venceEm: agora + 30 * DIA, salto: true });
    enviados.push({ n: 1, em: agora + 30 * DIA });
    expect(proximoToque(T0, enviados, agora + 60 * DIA)).toMatchObject({ n: 2, texto: 'M2', venceEm: agora + 60 * DIA });
  });

  it('card com exatamente 30 dias ou menos NÃO salta: segue a escada', () => {
    expect(proximoToque(T0, [], em(30))).toMatchObject({ n: 0, texto: 'T1', salto: false });
    expect(proximoToque(T0, [], em(31))).toMatchObject({ n: 0, salto: true });
  });
});

describe('quem entra e quem fica de fora', () => {
  const agora = em(10);
  it('o card parado da Giovanna, da Nilce e do Diego (desde 24/12/2026) entra', () => {
    expect(motivoDeFora(card(), agora)).toBeNull();
    expect(motivoDeFora(card({ vendedor_nome: 'Nilce' }), agora)).toBeNull();
    expect(motivoDeFora(card({ vendedor_nome: 'Diego' }), agora)).toBeNull();
    expect(DONAS_DA_CADENCIA).toEqual(['Giovanna', 'Nilce', 'Diego']);
    expect(motivoDeFora(card({ status: 'agendado', quando: new Date(em(1)).toISOString() }), agora)).toBeNull();
  });
  it('o Thiago fica fora (follow-up próprio, pelo WhatsApp dele, em outro sistema); o Diego eletroposto continua fora pelo veto de eletroposto', () => {
    expect(motivoDeFora(card({ vendedor_nome: 'Thiago' }), agora)).toBe('dona_fora');
    expect(motivoDeFora(card({ vendedor_nome: 'Diego', created_by: 'lp_eletroposto' }), agora)).toBe('eletroposto');
    expect(motivoDeFora(card({ vendedor_nome: null }), agora)).toBe('dona_fora');
  });
  it('eletroposto e o que não é solar ficam fora', () => {
    expect(motivoDeFora(card({ created_by: 'lp_eletroposto' }), agora)).toBe('eletroposto');
    expect(motivoDeFora(card({ created_by: 'cadastro_eletroposto' }), agora)).toBe('eletroposto');
    expect(motivoDeFora(card({ created_by: 'manychat_eletroposto' }), agora)).toBe('eletroposto');
    expect(motivoDeFora(card({ created_by: 'indicacao' }), agora)).toBe('nao_solar');
    expect(motivoDeFora(card({ created_by: 'Thiago' }), agora)).toBe('nao_solar');
    expect(motivoDeFora(card({ created_by: null }), agora)).toBe('nao_solar');
  });
  it('o card mudo (saiu do quiz sem marcar e não pode ser abordado) fica fora', () => {
    expect(motivoDeFora(card({ observacao: 'LP SOLAR QUIZ · SAIU SEM MARCAR · MUDO\nresto' }), agora)).toBe('mudo');
  });
  it('todo status que encerra ou não recebe fica fora', () => {
    for (const status of ['fez_orcamento', 'proposta_apresentada', 'fechou', 'fechou_concorrente', 'sem_interesse', 'cancelado', 'perdido', 'apalavrado', 'em_atendimento']) {
      expect(motivoDeFora(card({ status }), agora), status).toBe('status_fora');
    }
  });
  it('card com horário futuro não está parado; agendado só depois de 24 h vencido', () => {
    expect(motivoDeFora(card({ quando: new Date(agora + DIA).toISOString() }), agora)).toBe('nao_parado');
    expect(motivoDeFora(card({ status: 'agendado', quando: new Date(agora - 23 * 3_600_000).toISOString() }), agora)).toBe('nao_parado');
    expect(motivoDeFora(card({ status: 'agendado', quando: new Date(agora - 25 * 3_600_000).toISOString() }), agora)).toBeNull();
  });
  it('parado desde o `quando`, ou a criação se não houver `quando`', () => {
    expect(paradoDesde(card())).toBe(T0);
    expect(paradoDesde(card({ quando: null }))).toBe(T0 - DIA);
    expect(paradoDesde(card({ quando: null, created_at: null }))).toBeNull();
  });
  it('sem telefone ou sem data não entra', () => {
    expect(motivoDeFora(card({ cliente_telefone: '123' }), agora)).toBe('sem_telefone');
    expect(motivoDeFora(card({ quando: null, created_at: null }), agora)).toBe('sem_data');
  });
});

describe('o carimbo e os textos', () => {
  it('a chave do toque é por TELEFONE (DDD + 8) e vai e volta', () => {
    expect(chaveDoToque('3499001001', 3)).toBe('solar_cadencia_sent:3499001001:3');
    expect(PREFIXO_CADENCIA).toBe('solar_cadencia_sent:');
    expect(lerChaveDoToque('solar_cadencia_sent:3499001001:3')).toEqual({ chave: '3499001001', n: 3 });
    expect(lerChaveDoToque('solar_giovanna_sent:3499001001:3')).toBeNull();
    expect(lerChaveDoToque('solar_cadencia_sent:3499001001')).toBeNull();
    expect(lerChaveDoToque('solar_cadencia_sent:77:3')).toBeNull();   // chave de card (formato antigo) não vale
  });

  it('a saudação: Bom dia antes das 12h, Boa tarde depois', () => {
    expect(saudacaoDaHora(9)).toBe('Bom dia');
    expect(saudacaoDaHora(11)).toBe('Bom dia');
    expect(saudacaoDaHora(12)).toBe('Boa tarde');
    expect(saudacaoDaHora(17)).toBe('Boa tarde');
  });

  it('a mensagem junta as duas bolhas com uma linha em branco e troca todas as variáveis', () => {
    const m = montarMensagem('T2', { hora: 10, nome: 'Maria', vendedora: 'Giovanna', whats: '(34) 99999-9999' });
    expect(m).toBe('Bom dia, Maria!\n\nCom a sua conta de luz, o estudo sai do tamanho do seu consumo. Uma foto da frente ou print do app já serve. Consegue mandar pra Giovanna no (34) 99999-9999?');
    expect(montarMensagem('T3', { hora: 15, nome: 'Ana', vendedora: 'Nilce', whats: '(34) 98888-7777' }).startsWith('Boa tarde, Ana!\n\n')).toBe(true);
  });

  it('sem nome de gente a saudação sai sem nome, nunca "Bom dia, !"', () => {
    expect(montarMensagem('T2', { hora: 10, nome: null, vendedora: 'Nilce', whats: '(34) 98888-7777' }).startsWith('Bom dia!\n\n')).toBe(true);
  });

  it('só o primeiro toque leva a linha do PARAR; nenhum fala em preço, parcela, 21x ou valor', () => {
    const todos: TextoId[] = ['T1', 'T2', 'T3', 'T4', 'T5', 'M1', 'M2', 'M3', 'M4'];
    for (const t of todos) {
      const corpo = montarMensagem(t, { hora: 10, nome: 'Maria', vendedora: 'Giovanna', whats: '(34) 99999-9999' });
      expect(corpo.includes('PARAR'), t).toBe(t === 'T1');
      expect(corpo, t).not.toMatch(/21x|parcel|R\$|financi|juro|\d+\s*reais/i);
      expect(corpo, t).not.toMatch(/\{[A-Z_]+\}/);
      expect(corpo.length, t).toBeLessThan(600);
      expect(corpo, t).toContain('Giovanna');
      expect(corpo, t).toContain('(34) 99999-9999');
    }
    expect(CONDICAO_21X_VALE).toBe(false);
    expect(textoCru('M2')).toBe('A papelada com a distribuidora fica toda com a gente. Quer que a {VENDEDORA} comece pelo seu estudo? O número dela é {WHATS_VENDEDORA}.');
  });

  it('o Diego (cadência desde 24/12/2026): os mesmos textos na forma masculina, trocando só a concordância; os femininos não mudam', () => {
    const todos: TextoId[] = ['T1', 'T2', 'T3', 'T4', 'T5', 'M1', 'M2', 'M3', 'M4'];
    expect(ehDonoMasculino('Diego')).toBe(true);
    expect(ehDonoMasculino(' diego ')).toBe(true);
    for (const n of ['Giovanna', 'Nilce', 'Thiago', '']) expect(ehDonoMasculino(n), n).toBe(false);
    for (const t of todos) {
      const fem = montarMensagem(t, { hora: 10, nome: 'Maria', vendedora: 'Nilce', whats: '(34) 98888-7777' });
      const masc = montarMensagem(t, { hora: 10, nome: 'Maria', vendedora: 'Diego', whats: '(34) 97777-6666' });
      expect(masc, t).toContain('Diego');
      expect(masc, t).toContain('(34) 97777-6666');
      expect(masc, t).not.toMatch(/\{[A-Z_]+\}/);
      expect(masc, t).not.toMatch(/\b(a Diego|A Diego|da Diego|Ela te|com ela|dela)\b/);
      expect(fem, t).not.toMatch(/\b(o Nilce|O Nilce|do Nilce|Ele te|com ele|dele)\b/);
      // Trocando a concordância do masculino de volta, sai exatamente o texto feminino.
      const volta = masc.replace('Diego', 'Nilce').replace('(34) 97777-6666', '(34) 98888-7777')
        .replace(/\bo Nilce\b/g, 'a Nilce').replace(/\bO Nilce\b/g, 'A Nilce').replace(/\bdo Nilce\b/g, 'da Nilce')
        .replace(/\bEle te\b/g, 'Ela te').replace(/\bcom ele\b/g, 'com ela').replace(/\bdele\b/g, 'dela');
      expect(volta, t).toBe(fem);
    }
    expect(montarMensagem('T1', { hora: 10, nome: 'Maria', vendedora: 'Diego', whats: '(34) 97777-6666' })).toContain('Quem faz o seu estudo é o Diego, (34) 97777-6666. Ele te chama de manhã ou de tarde?');
    expect(textoCru('M2', true)).toBe('A papelada com a distribuidora fica toda com a gente. Quer que o {VENDEDORA} comece pelo seu estudo? O número dele é {WHATS_VENDEDORA}.');
    expect(textoCru('M2')).toBe('A papelada com a distribuidora fica toda com a gente. Quer que a {VENDEDORA} comece pelo seu estudo? O número dela é {WHATS_VENDEDORA}.');
  });

  it('o telefone com card do Diego NÃO sai mais da cadência; com card do Thiago ou de eletroposto (do Diego também) continua saindo', () => {
    expect(DONOS_QUE_TIRAM_O_TELEFONE).toEqual(['thiago']);
    const base = { status: 'agendado', created_by: 'lp_solar' };
    expect(cardTiraOTelefone({ ...base, vendedor_nome: 'Diego' })).toBe(false);
    expect(cardTiraOTelefone({ ...base, vendedor_nome: 'Thiago' })).toBe(true);
    expect(cardTiraOTelefone({ ...base, vendedor_nome: 'Diego', created_by: 'lp_eletroposto' })).toBe(true);
    expect(cardTiraOTelefone({ ...base, vendedor_nome: 'Diego', created_by: 'manychat_eletroposto' })).toBe(true);
    expect(cardTiraOTelefone({ ...base, vendedor_nome: 'Diego', status: 'fechou' })).toBe(true);
  });

  it('o primeiro toque é o do arquivo, palavra por palavra', () => {
    expect(montarMensagem('T1', { hora: 10, nome: 'Maria', vendedora: 'Nilce', whats: '(34) 98888-7777' })).toBe(
      'Bom dia, Maria!\n\nSou a Duda, assistente virtual da Irmãos na Obra. Vi sua simulação de energia solar. Quem faz o seu estudo é a Nilce, (34) 98888-7777. Ela te chama de manhã ou de tarde? Se não quiser receber estas mensagens, é só responder PARAR.');
  });

  it('o WhatsApp da consultora sai legível; número torto vira vazio (o toque não sai)', () => {
    expect(formatarWhats('5534999999999')).toBe('(34) 99999-9999');
    expect(formatarWhats('34999999999')).toBe('(34) 99999-9999');
    expect(formatarWhats('(34) 3333-4444')).toBe('(34) 3333-4444');
    expect(formatarWhats('123')).toBe('');
    expect(formatarWhats(null)).toBe('');
  });

  it('a cota do dia começa à meia-noite de Brasília', () => {
    expect(inicioDoDiaBRT(Date.parse('2026-12-16T15:00:00Z'))).toBe('2026-12-16T03:00:00.000Z');
    expect(inicioDoDiaBRT(Date.parse('2026-12-16T02:00:00Z'))).toBe('2026-12-15T03:00:00.000Z');
  });
});
