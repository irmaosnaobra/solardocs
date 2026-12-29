/**
 * OS TEXTOS DO PACOTE DE FERRAMENTAS (chefe-copy, 28/12/2026). Frases TRAVADAS: copiadas caractere por caractere do
 * `copy.md` do pacote. Não reescrever, não encurtar, não juntar. Os `{campos}` são preenchidos com o que a api mandou;
 * nenhum valor em reais fica escrito aqui.
 * As quatro frases de estado que o copy não cobria são do redator (mesma data).
 */

import type { Grau, OfertaPacote } from './pacote';

export const TEXTO_PACOTE = {
  selo: 'Pacote de ferramentas',
  linhaPreco: 'De {soma} por {preco}. Pagamento único no Pix, com acesso enquanto a assinatura estiver ativa.',
  ultima: 'Última oferta: se você recusar, este valor não volta a aparecer nesta conta.',
  recusar: 'Não quero',

  lista: {
    cabecalho: 'O que entra no pacote',
    avulso: '{preco_avulso} avulso',
    pe: 'Soma dos preços avulsos: {soma}',
    peUma: 'Preço avulso: {soma}',
    porMes: 'Hoje você paga por mês. Com o pacote, essa renovação é encerrada.',
  },

  comprar: 'Liberar tudo por {preco}',
  comprarUma: 'Liberar por {preco}',

  cadeado: {
    titulo: 'Libere {ferramenta} com o pacote',
    apoio: 'O pacote abre esta ferramenta e tudo o que ainda falta na sua conta, com pagamento único no Pix.',
    apoioUma: 'O pacote abre esta ferramenta na sua conta, com pagamento único no Pix.',
  },
  loja: {
    titulo: 'Libere o que falta com um Pix só',
    apoio: 'O pacote abre de uma vez tudo o que está na lista, com pagamento único no Pix.',
  },
  jaComprou: '{ferramenta} está no pacote que você já comprou e abre quando a sua assinatura estiver ativa.',

  pix: {
    instrucao: 'Copie o código e cole no app do seu banco, em Pix copia e cola. Se preferir, leia o QR.',
    aguardando: 'Aguardando o pagamento. Esta tela confere sozinha.',
    erro: 'Não deu para gerar o Pix agora. Nada foi cobrado. Tente de novo em instantes.',
    venceu: 'Este código venceu. Volte à loja do app e gere outro, pelo valor que aparecer lá.',
    // Degrau recusado ou fora do prazo na hora de gerar o Pix (409 `degrau_encerrado`).
    valorEncerrado: 'Este valor não está mais disponível nesta conta.',
    // A conta deixou de ter oferta com a tela aberta (409 `sem_oferta`, 404 `pacote_desligado`).
    semOferta: 'O pacote não está disponível nesta conta agora.',
    // A consulta não achou a cobrança (404).
    naoAchou: 'Não encontramos esta cobrança.',
    // A consulta automática parou (teto de 10 min) e o pagamento ainda não foi confirmado.
    parou: 'A tela parou de conferir sozinha. Use o botão para ver se o pagamento já foi confirmado.',
    conferirDeNovo: 'Conferir de novo',
    naoPagueDeNovo: 'Se você já pagou, não pague de novo. A confirmação do banco pode não ter chegado.',
    // A consulta automática parou com o dinheiro já confirmado e o acesso ainda fechado.
    pagoParou: 'Pagamento confirmado. O acesso ainda não abriu. Atualize esta tela para conferir de novo.',
  },
  pago: {
    titulo: 'Pronto, sua plataforma está completa',
    apoio: 'Pagamento confirmado. As ferramentas do pacote já estão abertas na sua conta.',
    apoioUma: 'Pagamento confirmado. A ferramenta do pacote já está aberta na sua conta.',
  },
  vencida: {
    titulo: 'Pagamento recebido e guardado na sua conta',
    apoio: 'Falta só a assinatura ficar em dia. Assim que ela voltar, as ferramentas do pacote abrem sem você pagar o pacote de novo.',
    apoioUma: 'Falta só a assinatura ficar em dia. Assim que ela voltar, a ferramenta abre sem você pagar o pacote de novo.',
  },

  app: {
    titulo: 'Instale o app no celular',
    apoio: 'O SolarDoc vira um ícone na tela inicial e abre com um toque, sem procurar o link.',
    instalar: 'Instalar o app',
    comoInstalar: 'Ver como instalar',
    // A linha verde do passo concluído.
    feito: 'App instalado',
  },
} as const;

const TITULO_E_APOIO: Record<Grau, { titulo: string; apoio: string }> = {
  up: {
    titulo: 'Sua plataforma completa com um Pix só',
    apoio: 'A assinatura já traz a proposta e os documentos. O pacote abre o que ainda falta na sua conta.',
  },
  down1: {
    titulo: 'O mesmo pacote por {preco}',
    apoio: 'A lista é a mesma, inteira, e o pagamento continua único no Pix. Só o valor ficou menor.',
  },
  down2: {
    titulo: 'Sua plataforma completa por {preco}',
    apoio: 'É o menor valor do pacote na sua conta. Um pagamento no Pix abre tudo o que está na lista.',
  },
};
/** Quem já paga por mês TODAS as ferramentas da lista: nada "falta", então o up muda de título e apoio. */
const UP_TUDO_POR_MES = {
  titulo: 'O pacote inteiro por {preco}',
  apoio: 'A lista continua inteira e o pagamento continua único no Pix.',
};

/** "R$ 67", com espaço que não quebra a linha. */
export const reais = (n: number): string => `R$\u00a0${n.toLocaleString('pt-BR')}`;

type Campos = Partial<Record<'preco' | 'soma' | 'preco_avulso' | 'ferramenta', string | number>>;

export function preencher(frase: string, campos: Campos): string {
  return frase.replace(/\{(\w+)\}/g, (inteiro, nome: keyof Campos) => {
    const v = campos[nome];
    return v === undefined ? inteiro : typeof v === 'number' ? reais(v) : v;
  });
}

const soUma = (o: OfertaPacote) => o.falta.length === 1;
const tudoPorMes = (o: OfertaPacote) => o.falta.every((i) => i.porMes);

/** O card, em qualquer degrau. */
export function textoDoDegrau(o: OfertaPacote): { titulo: string; apoio: string } {
  const t = o.grau === 'up' && tudoPorMes(o) ? UP_TUDO_POR_MES : TITULO_E_APOIO[o.grau];
  return { titulo: preencher(t.titulo, { preco: o.preco }), apoio: t.apoio };
}

/** A prateleira. Com `ferramenta`, fala dela (cadeado, página de venda, Off-grid); sem, é o texto da loja. */
export function textoDaPrateleira(o: OfertaPacote, ferramenta?: string): { titulo: string; apoio: string } {
  if (ferramenta) {
    const t = TEXTO_PACOTE.cadeado;
    return { titulo: preencher(t.titulo, { ferramenta }), apoio: soUma(o) ? t.apoioUma : t.apoio };
  }
  return tudoPorMes(o) ? textoDoDegrau(o) : TEXTO_PACOTE.loja;
}

export const textoComprar = (o: OfertaPacote): string =>
  preencher(soUma(o) ? TEXTO_PACOTE.comprarUma : TEXTO_PACOTE.comprar, { preco: o.preco });

export const textoPeDaLista = (o: OfertaPacote): string =>
  preencher(soUma(o) ? TEXTO_PACOTE.lista.peUma : TEXTO_PACOTE.lista.pe, { soma: o.soma });

export function textoDoFim(o: OfertaPacote, fim: 'completa' | 'vencida'): { titulo: string; apoio: string } {
  const t = fim === 'vencida' ? TEXTO_PACOTE.vencida : TEXTO_PACOTE.pago;
  return { titulo: t.titulo, apoio: soUma(o) ? t.apoioUma : t.apoio };
}

/**
 * A linha do preço em pedaços, para a tela riscar a soma e destacar o preço sem mexer na frase:
 * "De " + soma + " por " + preço + "." e a condição, que anda sempre colada.
 */
export const PEDACOS_DO_PRECO = (() => {
  const [antes, resto] = TEXTO_PACOTE.linhaPreco.split('{soma}');
  const [meio, depois] = resto.split('{preco}');
  return { antes, meio, ponto: depois.slice(0, 1), condicao: depois.slice(1).trim() };
})();
