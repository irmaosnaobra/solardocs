import { expect } from 'vitest';

// A regra de escrita dos avisos da Nilce (T1, T2, T3, T4 e T7), de 27/10/2026: emoji só na 1ª linha e nos títulos de seção
// (`<um emoji> *TÍTULO EM MAIÚSCULAS*`, sozinho na linha); linha de dado nunca leva emoji; sem travessão; toda linha começa
// com maiúscula (linha em branco vale; `*`, `_` e dígito passam). `lista` = o T3, onde o cabeçalho de cada cliente também leva
// o emoji da nota (`<emoji> *Nome · NOTA 80*`).
const EMOJI = /\p{Extended_Pictographic}/u;
export const TITULO_DE_SECAO = /^\S+ \*[A-ZÁÉÍÓÚÂÊÔÃÕÇ ]+\*$/;
const CABECALHO_DE_CLIENTE = /^\S+ \*.+ · NOTA \d+\*$/;

export function confereRegraDoAviso(texto: string, opcoes: { lista?: boolean } = {}): void {
  const linhas = texto.split('\n');
  linhas.forEach((l, i) => {
    if (EMOJI.test(l) && i !== 0) {
      const ok = TITULO_DE_SECAO.test(l) || (opcoes.lista === true && CABECALHO_DE_CLIENTE.test(l));
      expect(ok, `emoji fora do lugar na linha ${i + 1}: ${l}`).toBe(true);
    }
    if (l) expect(l[0], `linha ${i + 1} não começa com maiúscula: ${l}`).toBe(l[0].toUpperCase());
  });
  expect(texto).not.toMatch(/[—–]/);
}

// A regra dos avisos CURTOS de 17/12/2026 (aviso do quiz que marcou horário, "agora", "saiu sem marcar", a lista das 07:00 e a ficha da
// entrega da Duda): uma bolha só, no máximo 10 linhas (a lista das 07:00 cresce com os clientes), cada linha de dado com um emoji, sem
// travessão, só *negrito* e _itálico_, o link wa.me com o 55 e nenhuma linha em branco (a lista tem uma, depois da frase de abertura).
const COMECA_COM_EMOJI = /^\p{Extended_Pictographic}/u;
export function confereAvisoCurto(texto: string, opcoes: { lista?: boolean } = {}): void {
  const linhas = texto.split('\n');
  if (!opcoes.lista) expect(linhas.length, `mais de 10 linhas:\n${texto}`).toBeLessThanOrEqual(10);
  expect(texto).not.toMatch(/[—–]/);
  expect(texto).toMatch(/https:\/\/wa\.me\/55\d{10,11}\b/);
  expect(texto).not.toMatch(/\*\*|__|^#|^- /m);
  linhas.forEach((l, i) => {
    if (!l) { expect(opcoes.lista === true && i === 2, `linha em branco fora do lugar (${i + 1})`).toBe(true); return; }
    const ok = COMECA_COM_EMOJI.test(l) || l.startsWith('_') || (opcoes.lista === true && i === 1);
    expect(ok, `linha ${i + 1} sem emoji na frente: ${l}`).toBe(true);
  });
}
