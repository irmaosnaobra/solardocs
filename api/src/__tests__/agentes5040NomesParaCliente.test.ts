// O nome do cliente e o artigo de quem atende nas bolhas fixas da Duda (D1a, 17/12/2026): "Oi, mauro!" tirava a confiança do cliente.
import { describe, expect, it } from 'vitest';
import {
  consultoraComArtigo, nomeDaConsultora, primeiroNomeParaCliente, pronomeDaConsultora, saudacaoComNome,
} from '../services/agentes5040/nomesParaCliente';
import { bolhaDeAbertura, horaEstaProxima, textoDeAbertura, MAX_BOLHA_ABERTURA } from '../services/agentes5040/textosAgenda';
import { montarBolhaAgenda } from '../services/agentes5040/agendaEnvio';
import { bolhaLigarAgoraOk } from '../services/agentes5040/acoesVivo';

describe('primeiroNomeParaCliente', () => {
  it.each([
    ['mauro', 'Mauro'], ['MAURO', 'Mauro'], ['mauro silva', 'Mauro'], ['MAURO SILVA', 'Mauro'], ['joão', 'João'], ['JOÃO PAULO', 'João'],
    ['💎pedro', 'Pedro'], ['pedro123', 'Pedro'], ['*Irineu*', 'Irineu'], ['_ana_', 'Ana'], ['Maria Clara', 'Maria'], ['Ana Clara', 'Ana'],
    ['maria das dores', 'Maria'], ['José da Silva', 'José'], ['Conceição', 'Conceição'], ['ÁGATA', 'Ágata'], ['Ana-Clara', 'Ana'],
    ['Dona Maria', 'Maria'], ['Seu João', 'João'], ['  luiz   ', 'Luiz'], ['Sr. Carlos', 'Carlos'],
  ])('%j vira %j', (entrada, esperado) => {
    expect(primeiroNomeParaCliente(entrada)).toBe(esperado);
  });

  it.each([
    [''], ['   '], [null], [undefined], ['Cliente'], ['cliente'], ['Dona'], ['Seu'], ['Sr'], ['não sei'], ['Não'], ['123'], ['💎'], ['***'], ['a'],
    ['Solar Energia Silva'], ['Loja do Zé'], ['Deus'], ['Mãe'], ['xyz'], ['teste'],
  ])('%j é recusado (vazio)', (entrada) => {
    expect(primeiroNomeParaCliente(entrada)).toBe('');
  });

  it('a saudação nunca sai com vírgula e ponto de exclamação soltos', () => {
    expect(saudacaoComNome('mauro')).toBe('Oi, Mauro!');
    for (const ruim of ['', 'Cliente', 'Dona', '💎', null]) expect(saudacaoComNome(ruim)).toBe('Oi!');
  });
});

describe('consultoraComArtigo', () => {
  it('Nilce e Giovanna levam "a"; Thiago e Diego levam "o"', () => {
    expect(consultoraComArtigo('Nilce')).toBe('a Nilce');
    expect(consultoraComArtigo('Giovanna')).toBe('a Giovanna');
    expect(consultoraComArtigo('Thiago')).toBe('o Thiago');
    expect(consultoraComArtigo('Diego')).toBe('o Diego');
  });
  it('aceita nome inteiro, minúscula e formatação, e dá o artigo com maiúscula e negrito só no nome', () => {
    expect(consultoraComArtigo('nilce souza')).toBe('a Nilce');
    expect(consultoraComArtigo('THIAGO')).toBe('o Thiago');
    expect(consultoraComArtigo('*Diego*', { negrito: true, maiuscula: true })).toBe('O *Diego*');
    expect(consultoraComArtigo('Nilce', { negrito: true, maiuscula: true })).toBe('A *Nilce*');
  });
  it('nome fora dos quatro: sem artigo (não chuta o gênero); sem nome: "a consultora"', () => {
    expect(consultoraComArtigo('Marcos')).toBe('Marcos');
    // fora dos quatro, a grafia sai capitalizada (nunca "fernanda te liga")
    expect(consultoraComArtigo('fernanda')).toBe('Fernanda');
    expect(nomeDaConsultora('MARCOS silva')).toBe('Marcos');
    expect(montarBolhaAgenda('confirma', { dia: 'hoje', hora: '9h', consultora: 'fernanda' })).toBe('Ficou marcado para hoje às 9h. Fernanda te liga nesse horário.');
    // símbolo de formatação no meio do nome do cliente não corta o nome
    expect(primeiroNomeParaCliente('Ma*ria')).toBe('Maria');
    expect(primeiroNomeParaCliente('Jo_ão Silva')).toBe('João');
    expect(primeiroNomeParaCliente('Ana|Silva')).toBe('Ana');
    expect(primeiroNomeParaCliente('💎pedro')).toBe('Pedro');
    expect(consultoraComArtigo('')).toBe('a consultora');
    expect(consultoraComArtigo(null, { maiuscula: true })).toBe('A consultora');
    expect(nomeDaConsultora('')).toBe('');
  });
  it('o pronome só existe quando o gênero é certo', () => {
    expect(pronomeDaConsultora('Nilce')).toBe('ela');
    expect(pronomeDaConsultora('Giovanna')).toBe('ela');
    expect(pronomeDaConsultora('Thiago')).toBe('ele');
    expect(pronomeDaConsultora('Diego')).toBe('ele');
    expect(pronomeDaConsultora('Marcos')).toBe('');
    expect(pronomeDaConsultora('')).toBe('');
  });
});

describe('abertura: nome, artigo, hora e "saiu sem marcar"', () => {
  const quando = 'hoje às 14h50';

  it('o caso do dono: "mauro" em minúscula sai "Mauro", e a consultora sai com o artigo', () => {
    expect(textoDeAbertura('ligacao', 'mauro', quando, 'Nilce')).toBe(
      'Oi, Mauro! Sou a Duda, da Irmãos na Obra. Já está marcado: a *Nilce* te liga *hoje às 14h50*. É uma ligação curta para entender sua conta.');
  });
  it('Thiago e Diego saem com "o"', () => {
    expect(textoDeAbertura('ligacao', 'Ana', quando, 'Diego')).toContain('o *Diego* te liga');
    expect(textoDeAbertura('video', 'Ana', quando, 'Thiago')).toContain('o *Thiago* te chama por vídeo');
    expect(textoDeAbertura('vistoria', 'Ana', quando, 'Giovanna')).toContain('a *Giovanna* vai aí');
  });
  it('nome recusado: "Oi!" sem vírgula solta, em todos os caminhos', () => {
    for (const nome of ['Cliente', 'Dona', '💎', '123', 'não sei', '']) {
      for (const caminho of ['ligacao', 'video', 'vistoria']) {
        const t = textoDeAbertura(caminho, nome, quando, 'Nilce')!;
        expect(t.startsWith('Oi! Sou a Duda')).toBe(true);
        expect(t).not.toMatch(/Oi, !|Oi,\s*!/);
      }
    }
  });
  it('todo texto tem até 160, sem travessão, sem emoji e uma pergunta no máximo', () => {
    for (const nome of ['mauro', 'MAURO SILVA', '💎pedro', 'Maria Clara']) {
      for (const c of ['Nilce', 'Giovanna', 'Thiago', 'Diego']) {
        for (const caminho of ['ligacao', 'video', 'vistoria']) {
          for (const saiu of [false, true]) for (const semHora of [false, true]) {
            const t = textoDeAbertura(caminho, nome, 'quinta, 23/10 às 14h30', c, saiu, semHora)!;
            expect(t.length).toBeLessThanOrEqual(MAX_BOLHA_ABERTURA);
            expect(t).not.toMatch(/[—–]/);
            expect(t).not.toMatch(/\p{Extended_Pictographic}/u);
            expect((t.match(/\?/g) ?? []).length).toBeLessThanOrEqual(1);
            expect(t[0]).toBe(t[0]!.toUpperCase());
          }
        }
      }
    }
  });

  it('horário que já chegou ou chega em menos de 5 min: a bolha não escreve "hoje às X"', () => {
    const agora = '2026-12-17T17:46:00.000Z';                // 14h46 em Brasília
    const horario = '2026-12-17T17:50:00.000Z';              // 14h50
    expect(horaEstaProxima(horario, agora)).toBe(true);
    expect(horaEstaProxima('2026-12-17T17:52:00.000Z', agora)).toBe(false);
    expect(horaEstaProxima('2026-12-17T17:40:00.000Z', agora)).toBe(true);     // já passou
    const t = bolhaDeAbertura('ligacao', 'mauro', horario, 'Nilce', agora)!;
    expect(t).toBe('Oi, Mauro! Sou a Duda, da Irmãos na Obra. A *Nilce* já vai te ligar para entender sua conta.');
    expect(t).not.toMatch(/hoje|14h/);
    // com folga, a hora continua dita
    expect(bolhaDeAbertura('ligacao', 'mauro', '2026-12-17T18:30:00.000Z', 'Nilce', agora)).toContain('*hoje às 15h30*');
    // vídeo e vistoria perto da hora também não citam a hora
    expect(bolhaDeAbertura('video', 'mauro', horario, 'Diego', agora)).not.toMatch(/hoje|14h/);
    expect(bolhaDeAbertura('vistoria', 'mauro', horario, 'Diego', agora)).not.toMatch(/hoje|14h/);
  });

  it('"saiu sem marcar" DENTRO da janela da ligação imediata: pergunta pelo "agora", sem afirmar horário e com uma pergunta só', () => {
    const t = textoDeAbertura('ligacao', 'mauro', 'hoje às 16h', 'Nilce', true)!;
    expect(t).toBe('Oi, Mauro! Sou a Duda, da Irmãos na Obra. Vi que você fez o simulador. Quer que a *Nilce* te ligue agora ou prefere escolher um horário?');
    expect(t).not.toMatch(/diagnóstico|já está marcado|vai te ligar/i);
    expect((t.match(/\?/g) ?? []).length).toBe(1);
    // dentro da janela o "agora" vale qualquer que seja o dia sugerido
    expect(textoDeAbertura('ligacao', 'mauro', 'quinta, 23/10 às 16h', 'Diego', true)).toContain('Quer que o *Diego* te ligue agora ou prefere escolher um horário?');
    expect(textoDeAbertura('ligacao', 'mauro', 'amanhã às 9h', 'Nilce', true, false, true)).toContain('te ligue agora ou prefere');
  });

  it('"saiu sem marcar" FORA da janela: só pede o horário (uma pergunta), sem oferecer ligar agora', () => {
    const t = textoDeAbertura('ligacao', 'mauro', 'amanhã às 9h', 'Nilce', true, false, false)!;
    expect(t).toBe('Oi, Mauro! Sou a Duda, da Irmãos na Obra. Vi que você fez o simulador. Qual horário fica bom para a *Nilce* te ligar amanhã?');
    expect(t).not.toMatch(/agora|já está marcado/i);
    expect((t.match(/\?/g) ?? []).length).toBe(1);
    expect(textoDeAbertura('ligacao', 'mauro', 'quinta, 23/10 às 16h', 'Diego', true, false, false)).toContain('Qual horário fica bom para o *Diego* te ligar?');
  });

  it('"saiu sem marcar" monta a janela pelo relógio do envio (8h00 às 17h30, dia útil)', () => {
    const quando = '2026-12-18T12:00:00.000Z';                       // 9h de sexta
    expect(bolhaDeAbertura('ligacao', 'mauro', quando, 'Nilce', '2026-12-17T17:00:00.000Z', true)).toContain('te ligue agora ou prefere');   // quinta 14h
    expect(bolhaDeAbertura('ligacao', 'mauro', quando, 'Nilce', '2026-12-17T21:00:00.000Z', true)).toContain('Qual horário fica bom');       // quinta 18h
    expect(bolhaDeAbertura('ligacao', 'mauro', quando, 'Nilce', '2026-12-19T15:00:00.000Z', true)).toContain('Qual horário fica bom');       // sábado
  });
});

describe('confirma, remarca, reforço e volta', () => {
  const campos = { dia: 'amanhã', hora: '14h30' };

  it('confirma e remarca com o artigo certo para os quatro', () => {
    expect(montarBolhaAgenda('confirma', { ...campos, consultora: 'Nilce' })).toBe('Ficou marcado para amanhã às 14h30. A Nilce te liga nesse horário.');
    expect(montarBolhaAgenda('confirma', { ...campos, consultora: 'Giovanna' })).toBe('Ficou marcado para amanhã às 14h30. A Giovanna te liga nesse horário.');
    expect(montarBolhaAgenda('confirma', { ...campos, consultora: 'Thiago' })).toBe('Ficou marcado para amanhã às 14h30. O Thiago te liga nesse horário.');
    expect(montarBolhaAgenda('confirma', { ...campos, consultora: 'Diego' })).toBe('Ficou marcado para amanhã às 14h30. O Diego te liga nesse horário.');
    expect(montarBolhaAgenda('remarca', { ...campos, consultora: 'Thiago' })).toBe('Pronto, mudei sua ligação para amanhã às 14h30. Quem liga é o Thiago.');
    expect(montarBolhaAgenda('remarca', { ...campos, consultora: 'Nilce' })).toBe('Pronto, mudei sua ligação para amanhã às 14h30. Quem liga é a Nilce.');
  });

  it('o reforço repete só o que foi combinado, sem "Só reforçando"', () => {
    for (const tipo of ['confirma', 'remarca'] as const) {
      expect(montarBolhaAgenda(tipo, { ...campos, consultora: 'Diego' }, true)).toBe('Fica então amanhã às 14h30, com o Diego.');
      expect(montarBolhaAgenda(tipo, { ...campos, consultora: 'Nilce' }, true)).toBe('Fica então amanhã às 14h30, com a Nilce.');
    }
  });

  it('a volta é condicional (ligação por telefone não deixa sinal), não afirma falha, cita o nome limpo e faz uma pergunta só', () => {
    const v = { consultora: 'Nilce', opcao1: 'amanhã às 9h', opcao2: 'amanhã às 14h' };
    expect(montarBolhaAgenda('volta', { ...v, nome: 'mauro' })).toBe('Mauro, se não deu pra falar com a Nilce, prefere amanhã às 9h ou às 14h?');
    expect(montarBolhaAgenda('volta', { ...v, nome: 'Cliente' })).toBe('Se não deu pra falar com a Nilce, prefere amanhã às 9h ou às 14h?');
    expect(montarBolhaAgenda('volta', v)).not.toMatch(/não consegui|ainda não conseguiu|culpa/);
    expect(montarBolhaAgenda('volta', { ...v, consultora: 'Thiago' })).toBe('Se não deu pra falar com o Thiago, prefere amanhã às 9h ou às 14h?');
    expect((montarBolhaAgenda('volta', v)!.match(/\?/g) ?? []).length).toBe(1);
  });

  it('o "ligar agora" cita quem atende com o artigo', () => {
    expect(bolhaLigarAgoraOk('Nilce')).toBe('A Nilce já recebeu seu pedido e vai ligar em instantes.');
    expect(bolhaLigarAgoraOk('Thiago')).toBe('O Thiago já recebeu seu pedido e vai ligar em instantes.');
    expect(bolhaLigarAgoraOk('Diego')).toBe('O Diego já recebeu seu pedido e vai ligar em instantes.');
    expect(bolhaLigarAgoraOk('')).toBeNull();
  });
});
