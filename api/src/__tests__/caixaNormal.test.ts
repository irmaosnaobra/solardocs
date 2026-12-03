import { describe, it, expect } from 'vitest';
import { caixaNormal, nomeNoTitulo, melhorGrafia, melhorGrafiaDaCidade, PALAVRAS_DO_TITULAR_NO_TITULO } from '../services/gerador/caixaNormal';
import { CIDADES_COM_ACENTO, CIDADES_POR_CHAVE, grafiaDaCidade } from '../services/gerador/cidadesComAcento';
import { nomeComparavel } from '../services/gerador/nomesComparaveis';

// Caixa normal só na SAÍDA (03/12/2026): dado todo em maiúsculas vem da CNH e da conta de luz. Nomes inventados.
describe('caixaNormal', () => {
  it('texto todo em maiúsculas vira caixa normal', () => {
    expect(caixaNormal('CHARLEY RODRIGUES INACIO')).toBe('Charley Rodrigues Inacio');
    expect(caixaNormal('MARIA DA SILVA')).toBe('Maria da Silva');
    expect(caixaNormal('RUA BRISTOL, 115 CS 1', { siglasCurtas: true })).toBe('Rua Bristol, 115 CS 1');
    expect(caixaNormal("D'AVILA")).toBe("D'Avila");
    expect(caixaNormal('SAO-PAULO')).toBe('Sao-Paulo');
    expect(caixaNormal('UBERLANDIA')).toBe('Uberlandia');
    expect(caixaNormal('UBERLÂNDIA')).toBe('Uberlândia');   // acento que já veio se mantém
    expect(caixaNormal('AV. BRASIL (CENTRO)', { siglasCurtas: true })).toBe('AV. Brasil (Centro)');
    expect(caixaNormal('DA SILVA')).toBe('Da Silva');   // preposição na primeira palavra é capitalizada
  });
  it('nome de pessoa e cidade: palavra curta é Capitalizada (sem a opção siglasCurtas)', () => {
    expect(caixaNormal('JOSE DE SA')).toBe('Jose de Sa');
    expect(caixaNormal('LU ALVES')).toBe('Lu Alves');
    expect(caixaNormal('DE LA CRUZ')).toBe('De La Cruz');
    expect(caixaNormal('RUA BRISTOL, 115 CS 1')).toBe('Rua Bristol, 115 Cs 1');
    expect(caixaNormal('JOSE DE SA', { siglasCurtas: true })).toBe('Jose de SA');
    expect(caixaNormal('S/N', { siglasCurtas: true })).toBe('S/N');
  });
  it('o que já tem alguma minúscula, só dígitos ou sem letra fica igual', () => {
    expect(caixaNormal('Daiana rodrigues')).toBe('Daiana rodrigues');
    expect(caixaNormal('RUA das Flores')).toBe('RUA das Flores');
    expect(caixaNormal('115')).toBe('115');
    expect(caixaNormal('')).toBe('');
    expect(caixaNormal('--- 12')).toBe('--- 12');
  });
  it('equipamento: só as siglas conhecidas ficam em maiúsculas', () => {
    const eq = { equipamento: true };
    expect(caixaNormal('MI - SOLAX 1,875K', eq)).toBe('MI - Solax 1,875K');
    expect(caixaNormal('DMEGC 625W', eq)).toBe('Dmegc 625W');
    expect(caixaNormal('TCL 600W', eq)).toBe('TCL 600W');
    expect(caixaNormal('SAJ 6K', eq)).toBe('SAJ 6K');
    expect(caixaNormal('Era 620W', eq)).toBe('Era 620W');
    expect(caixaNormal('TSUN 600W', eq)).toBe('Tsun 600W');
  });
});

describe('nomeNoTitulo', () => {
  it('primeira palavra e a próxima que não é preposição', () => {
    expect(PALAVRAS_DO_TITULAR_NO_TITULO).toBe(2);
    expect(nomeNoTitulo('Daiana Rodrigues Inacio')).toBe('Daiana Rodrigues');
    expect(nomeNoTitulo('Maria da Silva Santos')).toBe('Maria da Silva');
    expect(nomeNoTitulo('José Carlos')).toBe('José Carlos');
    expect(nomeNoTitulo('Ana')).toBe('Ana');
    expect(nomeNoTitulo('Maria da Silva')).toBe('Maria da Silva');
    expect(nomeNoTitulo('')).toBe('');
  });
});

describe('melhorGrafia', () => {
  it('entre grafias do mesmo texto, a com acento; senão a com minúscula; senão a principal', () => {
    expect(melhorGrafia('UBERLANDIA', 'Uberlândia')).toBe('Uberlândia');
    expect(melhorGrafia('UBERLANDIA', 'Uberlandia')).toBe('Uberlandia');
    expect(melhorGrafia('UBERLANDIA', 'UBERABA', null, undefined)).toBe('UBERLANDIA');
    expect(melhorGrafia('Uberlândia', 'UBERLANDIA')).toBe('Uberlândia');
    expect(melhorGrafia('UBERLANDIA', 'UBERLANDIA')).toBe('UBERLANDIA');
    // pontuação do card nas pontas não vaza; o miolo fica
    expect(melhorGrafia('UBERLANDIA', 'Uberlândia -')).toBe('Uberlândia');
    expect(melhorGrafia('UBERLANDIA', 'Uberlândia,')).toBe('Uberlândia');
    expect(melhorGrafia("D'AVILA", "d'Avila.")).toBe("d'Avila");
    expect(melhorGrafia('SAO-PAULO')).toBe('SAO-PAULO');
  });
});

describe('melhorGrafiaDaCidade (dicionário de cidades que levam acento)', () => {
  it('recupera o acento quando nenhuma fonte o traz e a grafia ainda está toda em maiúsculas', () => {
    expect(melhorGrafiaDaCidade('UBERLANDIA')).toBe('Uberlândia');
    expect(melhorGrafiaDaCidade('SAO PAULO')).toBe('São Paulo');
    expect(melhorGrafiaDaCidade('GOIANIA')).toBe('Goiânia');
    expect(melhorGrafiaDaCidade('BRASILIA')).toBe('Brasília');
    expect(melhorGrafiaDaCidade('UBERLANDIA', 'UBERLANDIA', null)).toBe('Uberlândia');
    expect(melhorGrafiaDaCidade('SAO-PAULO')).toBe('São Paulo');
  });
  it('cidade fora do dicionário, ou que já veio com acento ou minúsculas, não muda', () => {
    expect(melhorGrafiaDaCidade('UBERABA')).toBe('UBERABA');
    expect(melhorGrafiaDaCidade('CURITIBA')).toBe('CURITIBA');
    expect(melhorGrafiaDaCidade('Uberlândia')).toBe('Uberlândia');
    expect(melhorGrafiaDaCidade('UBERLANDIA', 'Uberlândia')).toBe('Uberlândia');
    expect(melhorGrafiaDaCidade('Uberlandia')).toBe('Uberlandia');   // minúscula digitada: não inventa
    expect(melhorGrafiaDaCidade('UBERLANDIA', 'Uberlandia')).toBe('Uberlandia');
    expect(melhorGrafiaDaCidade('UBERLANDIA', 'Uberlândia -')).toBe('Uberlândia');
  });
});

describe('cidadesComAcento', () => {
  it('grafiaDaCidade acha pelo nome sem acento e caixa; fora do dicionário dá null', () => {
    expect(grafiaDaCidade('uberlandia')).toBe('Uberlândia');
    expect(grafiaDaCidade('Santa Barbara d Oeste')).toBe("Santa Bárbara d'Oeste");
    expect(grafiaDaCidade('Uberaba')).toBeNull();
    expect(grafiaDaCidade('Goias')).toBeNull();
    expect(grafiaDaCidade('Parana')).toBeNull();
    expect(grafiaDaCidade('')).toBeNull();
  });
  it('toda chave é a grafia sem acento e em minúsculas; nenhuma grafia repetida; toda grafia leva acento', () => {
    for (const [chave, grafia] of CIDADES_POR_CHAVE) {
      expect(nomeComparavel(grafia)).toBe(chave);
      expect(grafia.normalize('NFD')).toMatch(/[̀-ͯ]/);   // só entra cidade que de fato leva acento
    }
    expect(new Set(CIDADES_COM_ACENTO).size).toBe(CIDADES_COM_ACENTO.length);
    expect(CIDADES_POR_CHAVE.size).toBe(CIDADES_COM_ACENTO.length);   // nenhuma chave repetida
  });
});
