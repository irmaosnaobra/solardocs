'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLpTracking, getCheckoutAttribution, novoIcEventId, urlSemEmail } from '@/hooks/useLpTracking';
import api from '@/services/api';
import { marcarSaidaProCheckout } from '@/lib/saidaCheckout';
import { VSL } from './vsl';
import { FAQ } from './faq';
import PixAutomaticoModal, { temPixGuardadoLp } from './PixAutomaticoModal';
import styles from './Landing.module.css';

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
  }
}

function useReveal() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const els = document.querySelectorAll<HTMLElement>('[data-reveal]');
    if (!els.length) return;

    if (!('IntersectionObserver' in window)) {
      els.forEach(el => el.setAttribute('data-visible', 'true'));
      return;
    }

    const obs = new IntersectionObserver(
      entries => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            (entry.target as HTMLElement).setAttribute('data-visible', 'true');
            obs.unobserve(entry.target);
          }
        });
      },
      { rootMargin: '0px 0px -10% 0px', threshold: 0.1 }
    );
    els.forEach(el => obs.observe(el));
    return () => obs.disconnect();
  }, []);
}

// PLANO ÚNICO (06/08/2026). A LP vendia Pro R$27 + VIP R$67 com 7 dias grátis e
// ainda um downsell de R$49 no popup — três preços na mesma página. Agora é um
// só: R$ 67/mês com COBRANÇA IMEDIATA (PLAN_MAP.ilimitado.trialDias = 0 na API).
// Os planos antigos continuam existindo no backend (planByPrice resolve quem já
// assinou por 27/49) — só sumiram da vitrine.
const PRICE = 67;
const PRICE_DIA = (PRICE / 30).toFixed(2).replace('.', ','); // "por dia" da oferta

// PLANO ANUAL (14/08/2026). R$ 564 de uma vez, o que dá R$ 47/mês.
//
// A ordem dos dois números importa e foi corrigida em 15/08: nasceu com o
// "R$ 47/mês" em destaque e o total em letra miúda, dentro do card do mensal.
// Gente clicava achando que ia pagar 47, batia num checkout de R$ 564 e desistia
// — abandono causado pela própria vitrine. Agora o preço em destaque é o COBRADO
// (564) e o equivalente por mês é a legenda embaixo; ele continua fazendo o
// mensal ser lido como caro, sem prometer um valor que a Stripe não vai cobrar.
// Os R$ 240 são conta fechada e conferível na própria página: 67×12 = 804.
// O anual saiu da VITRINE em 19/08/2026 (teste de oferta única), mas a oferta
// continua existindo: link direto de checkout, PLAN_MAP e webhook intactos. Por
// isso PRICE_ANUAL fica — é o `value` que a Meta otimiza quando alguém compra o
// anual por fora. As outras duas eram só do card e saíram com ele.
const PRICE_ANUAL = 564;

// PRECO_FERRAMENTA saiu em 19/08/2026 com as duas ferramentas: a página não
// cita mais produto que a assinatura não entrega. O preço delas vive no
// catálogo (api/src/services/produtos/catalogo.ts) e na loja de dentro do app.
// FERRAMENTAS_VALOR (R$ 134) saiu com o card anual: era a soma que fechava a
// seção com "inclusas no plano anual". Sem anual na vitrine, somar as duas não
// diz nada — cada uma se vende pelo próprio preço.
const WHATSAPP = 'https://wa.me/5534998165040';
// Link geral (rodapé): o texto pronto leva "saber sobre o SolarDoc", que é o que
// manda a conversa para a Carla. O modal do Pix monta o próprio texto em cima do WHATSAPP.
const WHATSAPP_GERAL = `${WHATSAPP}?text=${encodeURIComponent('Quero saber sobre o SolarDoc.')}`;
// E-mail do link de recuperação (?email=): só passa com formato de e-mail e sem sinal de HTML.
const EMAIL_URL_RE = /^[^@\s<>"'`]+@[^@\s<>"'`]+\.[^@\s<>"'`]{2,}$/;

// Concessionárias com procuração JÁ GERADA para cliente de integrador (conferido
// no banco em 08/12/2026). A frase da faixa diz exatamente isso, e nada além:
// não é "aceita", não é parceria. Enel e Light saíram (não estão na prova).
// Copel, Neoenergia e EDP não têm logo no projeto: vão como nome em texto. Não
// baixar logo de fora sem decisão.
const CONCESSIONARIAS: { nome: string; img?: string; altura?: number }[] = [
  { nome: 'CEMIG',      img: '/conc/cemig.svg',      altura: 24 },
  { nome: 'Equatorial', img: '/conc/equatorial.png', altura: 19 },
  { nome: 'Copel' },
  { nome: 'Energisa',   img: '/conc/energisa.png',   altura: 25 },
  { nome: 'CPFL',       img: '/conc/cpfl.png',       altura: 32 },
  { nome: 'Neoenergia' },
  { nome: 'EDP' },
];

// Os números da prova. Recontados no banco solardoc-pro em 08/12/2026, SEM a
// conta dos sócios (aiorosgroup@gmail.com, uso próprio). Para atualizar:
//   propostas e clientes: documents com tipo = 'propostaSolar', user_id <> sócio;
//     clientes distintos por (user_id, coalesce(cliente_id, nome do cliente))
//   empresas: company com cnpj preenchido E com pelo menos uma propostaSolar
//   mês: propostaSolar com created_at entre 01 e 30/11/2026, horário de Brasília
//     (created_at at time zone 'America/Sao_Paulo')
// Número que passa do mês fechado vira número sem fonte: troca junto o mês do rótulo.
const NUMEROS = [
  { n: '4.795', rotulo: 'propostas para 3.403 clientes' },
  { n: '141',   rotulo: 'empresas com CNPJ já geraram proposta' },
  { n: '1.002', rotulo: 'propostas em novembro de 2026' },
];

// Bloco de números do hero: recorte da proposta de exemplo (a mesma do carrossel,
// gerada pelo sistema com dados fictícios em api/scripts/lp-docs.ts). Investimento,
// conta depois e retorno vêm impressos nela; a conta de hoje é 780 kWh × R$ 0,98,
// que também está nela (consumo médio e tarifa). Desenhado em HTML para ficar
// nítido em qualquer tela e não pesar imagem na dobra.
const HERO_NUMEROS = {
  selo: 'Exemplo',
  empresa: 'Sol Mineira Energia',
  faixa: 'Análise financeira',
  itens: [
    // Destaque no retorno, não no custo: o amarelo no investimento brigava com
    // o botão e puxava o olho para o preço do sistema (avaliador, 08/12/2026).
    { rotulo: 'Investimento',           valor: 'R$ 38.900,00' },
    { rotulo: 'Retorno do investimento', valor: '4 anos e 5 meses', destaque: true },
    { rotulo: 'Conta de luz hoje',       valor: 'R$ 764,40' },
    { rotulo: 'Conta de luz depois',     valor: 'R$ 100,00' },
  ],
  legenda: 'Exemplo com dados fictícios. É assim que o número chega pro seu cliente.',
};

// Rodapé de toda aparição da faixa de preço de mercado (regra da casa: é
// estimativa nossa, nenhum fornecedor publica preço).
const NOTA_FAIXA = '*Faixa estimada pela SolarDoc. Os fornecedores não publicam preço; consulte o de cada um.';

// Antes e depois, em pares: cada linha compara a mesma coisa nos dois lados.
const PARES: { hoje: string; aqui: string }[] = [
  { hoje: 'R$ 150 a R$ 300 por mês*', aqui: 'R$ 67 por mês' },
  { hoje: 'O cliente lê o número ou interpreta gráfico? Confira a sua', aqui: 'Número escrito em cima: conta hoje, conta depois e retorno' },
  { hoje: 'Contrato e procuração: no seu plano ou à parte?', aqui: 'Contrato, procuração e recibo inclusos' },
  { hoje: 'E se trocar der errado no meio da venda?', aqui: 'Você testa nas duas, com 7 dias de garantia' },
];

// Carrossel: o RESULTADO, não o formulário — é o documento pronto que o
// integrador quer ver antes de assinar.
//
// De onde vem cada imagem (nenhuma é maquete):
//  - as propostas saem de generateFromTemplate (api/scripts/lp-docs.ts), a MESMA
//    função que o app chama quando o cliente clica em Gerar. Os números são
//    calculados pelo próprio sistema com os dados de exemplo;
//  - o contrato é a tela de preview do app renderizando esse mesmo conteúdo;
//  - precificação e inventário são as telas de verdade, com os cálculos feitos.
/* DEPOIMENTOS — prova social de cliente.

   ESTE ARQUIVO E' BUNDLE DE CLIENTE. Tudo que estiver neste array VAI PRO
   JAVASCRIPT que o navegador baixa, mesmo o que a pagina nao desenha. Depoimento
   sem autorizacao guardado aqui "esperando o sim" ja' esta' publicado pra quem
   abrir o codigo-fonte — aconteceu em 19/08/2026 e o conserto foi este comentario.
   Regra dura: SO' ENTRA AQUI QUEM JA' DISSE SIM. Quem ainda nao disse fica em
   COPY-SOLARDOC-DOR-MENSALIDADE.md, que nao vai pro ar.

   AUTORIZACAO DESTES SEIS: a GSI respondeu "Pode postar" no WhatsApp em 19/08/2026;
   os outros cinco o Thiago confirmou pessoalmente, fora do WhatsApp. Nao ha' registro
   na linha pra esses cinco — se um dia alguem reclamar, a palavra e' dele, nao da'
   pra provar por `conversa_wa`. Registrado aqui pra ninguem procurar prova que
   nao existe.

   O SETIMO (Vicente, VFF Energia Solar) autorizou na propria linha em 20/08/2026 e
   esse TEM prova: perguntado se podia publicar, respondeu "Pode sim", mandou o nome
   da empresa e depois corrigiu o proprio nome ("Meu nome e' Vicente"). Fica em
   `conversa_wa('19988288802')`.

   O OITAVO E O NONO (Antonio Henrique/Exxel Solar e Eduardo Boso/Eclipse Solar) entraram
   em 21/08/2026 POR ORDEM DO THIAGO, com as respostas curtas da 2a rodada da pesquisa.
   Nenhum dos dois escreveu "sim": responderam as 3 perguntas e o Antonio mandou nome e
   empresa quando a mensagem pediu. Mesmo caso dos cinco la' de cima — a palavra e' do
   Thiago, e esta' registrada aqui pra ninguem procurar prova que nao existe. As falas sao
   LITERAIS, so' com a cola que espelha a pergunta ("Antes eu usava..."), igual ja' se fez
   com o Ronailson. Foi pedido pra "incrementar em cima do que disseram" e isso NAO foi
   feito: frase que o cliente nao disse e' depoimento inventado, que e' exatamente o ponto
   fraco da concorrencia descrito acima. Curto e verdadeiro passa; longo e escrito por nos
   nao. O material bruto esta' em conversa_wa('74999508439') e conversa_wa('44998086082').

   O DECIMO E O DECIMO-PRIMEIRO (VS Solar e Gedalih) entraram em 24/08/2026, mesma
   regra: elogio espontaneo na pesquisa, sem "sim" escrito, palavra do Thiago. O do
   Gedalih veio de AUDIO — transcrito, e a fala do card e' recorte literal dele, com
   as repeticoes de fala falada tiradas ("esse, esse, esse aplicativo"). O da VS Solar
   tinha "ágio" onde ele quis dizer "ágil"; erro de digitacao arrumado, resto intacto.

   `liberado` continua no tipo de proposito: obriga quem for colar um depoimento
   novo a afirmar a autorizacao numa palavra, em vez de colar no automatico.
   Cliente elogiar nao e' cliente autorizar — "Tamo junto" e emoji de aperto de mao
   NAO sao autorizacao. Depoimento inventado e' publicidade enganosa e e' o ponto
   fraco da concorrencia (as 3 conversas da maletapainelsolar.netlify.app sao todas
   assinadas "Instalador Solar", sem nome e sem foto — da' pra ver que e' montado).

   AS FRASES sao palavra da pessoa, mas passaram por corte e costura (juntar duas
   passagens do mesmo audio, arrumar concordancia de fala falada). Nada acrescentado.

   NOME DA EMPRESA: o nome de fachada, nunca `company.nome` — metade da base guarda
   razao social de CPF ("67.010.604 RONAILSON KLESLEY..."). Quando o cadastro nao
   tinha nome de fachada, o nome veio da propria logo que a pessoa subiu: e' por isso
   que o Ronailson aparece como Alves Cardoso Solar.

   LOGOS: sao as que cada um subiu pra marcar os proprios documentos (company.logo_base64),
   exportadas e reduzidas pra webp de altura 120 em public/logos/. As 6 somam 56 KB;
   em base64 no banco somavam 745 KB. Lander pesada e' imagem, nunca HTML — se entrar
   logo nova, passar pelo mesmo aperto. Todas tem fundo claro proprio, entao o card
   desenha elas sobre uma pastilha branca; logo clara em cima do card escuro sumiria.

   CONCORRENTE: as falas que citam outra plataforma pelo nome entram aqui como
   "outra plataforma". Dito pelo cliente e' relato da vida dele; estampado na nossa
   pagina de vendas vira anuncio comparativo nosso, que precisaria de comparacao
   objetiva e comprovavel. O argumento sobrevive sem a marca. Nao repor o nome sem
   decisao consciente. */
const DEPOIMENTOS: {
  nome: string; empresa: string; cidade: string; logo: string; logoW: number;
  texto: string; liberado: boolean;
  /* `destaque` puxa o card pra largura inteira da grade, com a fala em corpo
     maior. E' pra UM so': dois destaques nao destacam nada. Hoje e' o Juliano,
     porque a fala dele e' a unica que junta as tres coisas que a pagina precisa
     provar — o preco, o "so' uso a proposta" e o motivo tecnico de a nossa
     ganhar. Se um depoimento melhor aparecer, move a marca, nao acumula. */
  destaque?: boolean;
}[] = [
  {
    nome: 'Juliano Grilo', empresa: 'Grilo Energia Solar', cidade: 'Artur Nogueira/SP',
    // DESTAQUE DESLIGADO em 19/08/2026 (ordem do Thiago). Com ele ligado este
    // card virava outra coisa — largura inteira, logo e fala maiores — e ficava
    // fora do padrao dos outros cinco. E como ele comia uma fileira sozinho,
    // sobravam 5 e a ultima fileira ficava com 2 centralizados e buraco dos dois
    // lados. Desligado, sao 6 cards iguais em 3 + 3, sem sobra.
    // O mecanismo continua no codigo: basta `destaque: true` pra reativar.
    logo: '/logos/grilo-energia.webp', logoW: 129, liberado: true,
    // Fala literal (transcrição em COPY-SOLARDOC-DOR-MENSALIDADE.md), conferida pelo
    // fiscal-verdade em 08/12/2026. "[na outra plataforma]" é a troca do nome da marca.
    texto: 'Pra mim foi um divisor de águas. Primeiro, o preço. E eu, exclusivamente, só trabalho com a proposta. A média do ano, com os números em cima. Eu tenho [na outra plataforma], mas é por gráfico. Aí dificulta a mente do cliente, porque gráfico cê tem que bater uma régua pro cê enxergar.',
  },
  {
    nome: 'Vanderlei', empresa: 'American Energy Solar', cidade: 'Rondonópolis/MT',
    logo: '/logos/american-energy-solar.webp', logoW: 65, liberado: true,
    texto: 'Usei três anos outra plataforma, passei um ano no e-mail. Entre todas que já usei e outras que apenas testei, essa é a que conseguimos gerar propostas mais rapidamente.',
  },
  {
    nome: 'Lucas Paulino', empresa: 'RSC Solar', cidade: 'Londrina/PR',
    logo: '/logos/rsc-solar.webp', logoW: 89, liberado: true,
    texto: 'Rapidez. Eu coloquei ele no meu celular, então eu consigo responder de qualquer lugar que eu estiver. Rápido demais.',
  },
  {
    nome: 'Alessandro Goulart', empresa: 'Força Solar', cidade: 'Feliz/RS',
    logo: '/logos/forca-solar.webp', logoW: 123, liberado: true,
    texto: 'Criava os meus orçamentos tudo através de planilha. Aqui, com quatro, cinco cliques eu consigo montar uma proposta. Recomendo.',
  },
  {
    nome: 'GSI Energia Solar', empresa: '', cidade: 'Unaí/MG',
    logo: '/logos/gsi-solucoes.webp', logoW: 67, liberado: true,
    texto: 'Tenho me surpreendido positivamente com o nível de detalhes das propostas. No geral, gostei muito do aplicativo e recomendo bastante!',
  },
  {
    nome: 'Ronailson Klesley', empresa: 'Alves Cardoso Solar', cidade: 'Abreulândia/TO',
    logo: '/logos/alves-cardoso-solar.webp', logoW: 57, liberado: true,
    texto: 'Praticidade e agilidade. Antes eu não fazia. Era só venda formal, sem nenhum documento apresentando dados reais.',
  },
  {
    // Autorizado por escrito na linha em 20/08/2026 (ver cabecalho). A fala e' dele,
    // reordenada: a praticidade primeiro, o custo da outra plataforma no fim, que e'
    // o argumento da pagina. "Isales" virou "outra plataforma" pela regra do
    // cabecalho — quem nomeia marca e' o cliente na conversa, nao a nossa vitrine.
    nome: 'Vicente', empresa: 'VFF Energia Solar', cidade: 'Campinas/SP',
    logo: '/logos/vff-energia-solar.webp', logoW: 60, liberado: true,
    texto: 'A praticidade do sistema: fazendo o download da fatura, ele calcula o consumo médio. E a agilidade de editar contrato, recibo, procuração. Uso outra plataforma, muito boa também, mas o custo é alto pelo que oferecem.',
  },
  {
    // A fala mais curta da pagina e a que mais serve: ele NOMEOU o que trocou.
    // "CRM" e' palavra dele, nao nossa — e e' a tese da secao inteira dita por um
    // cliente que nao foi perguntado sobre preco.
    nome: 'Antônio Henrique', empresa: 'Exxel Solar', cidade: 'Xique-Xique/BA',
    logo: '/logos/exxel-solar.webp', logoW: 60, liberado: true,
    texto: 'Praticidade na confecção das propostas. Tinha outro CRM. O custo benefício dessa proposta me fez optar.',
  },
  {
    // Duas frases, e as duas dele. A logo tem fundo escuro, ao contrario das
    // outras oito: na pastilha branca vira um quadrado escuro legivel, nao some.
    nome: 'Eduardo Boso', empresa: 'Eclipse Solar', cidade: 'Sarandi/PR',
    logo: '/logos/eclipse-solar.webp', logoW: 60, liberado: true,
    texto: 'Agilidade. Antes eu usava outra plataforma.',
  },
  {
    // "Antes eu fazia por escrito" — o unico da pagina que nao vinha nem de
    // planilha nem de concorrente. E' o piso do mercado, e vale ter um na vitrine.
    nome: 'Carlos Vinícius', empresa: 'VS Solar Energia Solar', cidade: 'Piripiri/PI',
    logo: '/logos/vs-solar.webp', logoW: 70, liberado: true,
    texto: 'A SolarDoc me ajuda a ser ágil e preciso no orçamento que passo pro meu cliente, com todas as informações que ele precisa, de formas de pagamento. Antes eu fazia por escrito, nada profissional.',
  },
  {
    // Sem nome de pessoa de proposito: ele mandou audio e nao se apresentou. Mesmo
    // caso da GSI — nome da empresa no lugar do nome, campo empresa vazio.
    nome: 'Gedalih Energia Solar', empresa: '', cidade: 'Varginha/MG',
    logo: '/logos/gedalih-energia-solar.webp', logoW: 66, liberado: true,
    texto: 'Eu usava planilha, tinha que ficar salvando no computador. Facilitou muito: salvar a foto, deixar tudo bonitinho, tudo certinho, conseguir ter acesso. Muito top, gostei bastante.',
  },
];

/* O que a pagina pode mostrar hoje. Se ninguem liberou, a secao some sozinha —
   e' o mesmo comportamento de quando o array estava vazio. */
/* ORDEM DE EXIBICAO (home v2, 08/12/2026): os tres visiveis sao os que falam de
   quem ja' paga plataforma (preco, "outro CRM", custo alto). Nome fora desta
   lista vai pro fim, na ordem do array. */
const ORDEM_DEPO = [
  'Juliano Grilo', 'Antônio Henrique', 'Vicente',
  'Vanderlei', 'Eduardo Boso', 'Lucas Paulino', 'Alessandro Goulart',
  'Gedalih Energia Solar', 'Carlos Vinícius', 'Ronailson Klesley', 'GSI Energia Solar',
];
const posDepo = (nome: string) => {
  const i = ORDEM_DEPO.indexOf(nome);
  return i === -1 ? ORDEM_DEPO.length : i;
};
const DEPOIMENTOS_NO_AR = DEPOIMENTOS
  .filter((d) => d.liberado)
  .sort((a, b) => posDepo(a.nome) - posDepo(b.nome));

/* Quantos aparecem antes do "Ver mais" (05/12/2026, funil v2). Onze falas
   seguidas empurravam o resto da pagina ~7 mil px pra baixo no celular; tres
   provam, e quem quer mais abre na mesma pagina, sem sair dali. */
const DEPOIMENTOS_VISIVEIS = 3;

const TELAS = [
  { img: '/tela/doc-proposta-a4.webp',   imgMobile: '/tela/doc-proposta-a4-mobile.webp',
    titulo: 'Orçamento de 1 página',
    texto: 'Investimento, economia mensal e tempo de retorno numa folha só, pronta pro WhatsApp.' },

  { img: '/tela/doc-proposta.webp',      imgMobile: '/tela/doc-proposta-mobile.webp',
    titulo: 'Proposta comercial',
    texto: 'Economia em 25 anos, conta antes e depois e geração mês a mês, na marca da empresa.' },

  { img: '/tela/doc-contrato.webp',      imgMobile: '/tela/doc-contrato-mobile.webp',
    titulo: 'Contrato de compra e venda',
    texto: 'Partes, equipamentos, prazos e garantias já escritos. Você só confere e envia.' },

  { img: '/tela/doc-procuracao.webp',    imgMobile: '/tela/doc-procuracao-mobile.webp',
    titulo: 'Procuração pra concessionária',
    texto: 'Com UC, concessionária e os poderes já no lugar.' },

  { img: '/tela/doc-recibo.webp',        imgMobile: '/tela/doc-recibo-mobile.webp',
    titulo: 'Recibo de pagamento',
    texto: 'Lança as parcelas e ele calcula sozinho o que o cliente já pagou e o que falta.' },

  { img: '/tela/doc-banco.webp',         imgMobile: '/tela/doc-banco-mobile.webp',
    titulo: 'Proposta pro banco financiar',
    texto: 'No formato que a financeira pede: equipamento, mão de obra e valor total separados.' },

  { img: '/tela/doc-servico.webp',       imgMobile: '/tela/doc-servico-mobile.webp',
    titulo: 'Prestação de serviço',
    texto: 'O contrato com o instalador terceirizado: escopo, prazo, valor e forma de pagamento.' },

  { img: '/tela/doc-vendedor.webp',      imgMobile: '/tela/doc-vendedor-mobile.webp',
    titulo: 'Contrato de vendedor',
    texto: 'Representação comercial autônoma: comissão, meta e adiantamento, sem vínculo.' },

  { img: '/tela/doc-vistoria.webp',      imgMobile: '/tela/doc-vistoria-mobile.webp',
    titulo: 'Checklist de vistoria',
    texto: 'A folha que vai pra obra: consumo, padrão, telhado, fotos e conclusão da visita.' },

  // O carrossel tinha mais duas folhas — "Fechamento de preço" e "Inventário da
  // empresa". Saíram em 19/08/2026: são a saída das duas ferramentas que a
  // assinatura não entrega, e mostrar a folha delas aqui promete no carrossel o
  // que a oferta não cobre. Os .webp continuam em public/tela para quando voltarem.
];

/** `**trecho**` vira negrito (texto que vem de faq.ts). */
function comNegrito(t: string) {
  return t.split('**').map((parte, i) => (i % 2 ? <b key={i}>{parte}</b> : parte));
}

export default function Landing() {
  const router = useRouter();
  useReveal();
  const { trackEvent } = useLpTracking();

  // Tracking de seção: dispara 'section' { section: 'precos' } quando o bloco da oferta
  // entra na viewport. Usado pelo /admin (LP SolarDoc) pra calcular "Viu Seção Preços".
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const el = document.getElementById('planos');
    if (!el || !('IntersectionObserver' in window)) return;
    let sent = false;
    const obs = new IntersectionObserver(
      (entries) => {
        if (sent) return;
        if (entries.some(e => e.isIntersecting)) {
          sent = true;
          trackEvent('section', { section: 'precos' });
          obs.disconnect();
        }
      },
      // ATENÇÃO ao threshold: #planos é MAIS ALTA que a tela do celular
      // (2.877px contra os 844px do iPhone). Com `threshold: 0.3` o observer
      // exigia 863px visíveis de uma vez — mais do que a tela inteira tem — e
      // no celular NUNCA disparava. A seção cresceu duas vezes (card anual em
      // 14/08, selos "só no plano anual" em 17/08) e o evento morreu em
      // silêncio: 24 sessões/dia em 13/08 viraram 2 em 18/08 sem ninguém ter
      // parado de rolar a página (a rolagem até 100% não mudou no mesmo
      // período). Agora basta a seção encostar na metade de cima da tela —
      // regra que vale pra qualquer altura que ela venha a ter.
      { threshold: 0, rootMargin: '0px 0px -45% 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [trackEvent]);

  function scrollToPlans(label: string) {
    trackEvent('cta_click', { label });
    if (typeof window !== 'undefined' && window.fbq) {
      window.fbq('track', 'ViewContent', { content_name: 'plans_section' });
    }
    irParaOferta();
  }

  // Rola até a oferta e confere no fim. As seções antes dela têm
  // content-visibility: a altura real só aparece quando são desenhadas no
  // caminho, e a posição calculada no início pode errar. Se a pessoa tocar ou
  // rolar no meio, ela manda: a conferência para.
  // Onde a rolagem do hero para: o topo da oferta (#planos), descendo só o
  // necessário para o preço e o "Assinar" caberem inteiros na tela (em 390×664
  // e 320×640 o botão ficava cortado), sem passar do topo do cartão.
  function destinoDaOferta(): number | null {
    const sec = document.getElementById('planos');
    if (!sec) return null;
    const y = window.scrollY;
    const margem = parseFloat(getComputedStyle(sec).scrollMarginTop) || 0;
    const topoSecao = sec.getBoundingClientRect().top + y - margem;
    const cartao = sec.querySelector<HTMLElement>('[data-oferta-cartao]');
    const assinar = sec.querySelector<HTMLElement>('[data-oferta-assinar]');
    if (!cartao || !assinar) return topoSecao;
    const topoCartao = cartao.getBoundingClientRect().top + y - margem - 16;
    const fundoAssinar = assinar.getBoundingClientRect().bottom + y;
    return Math.max(0, Math.min(Math.max(topoSecao, fundoAssinar - window.innerHeight + 20), topoCartao));
  }

  // Rola até a oferta e confere no fim. As seções antes dela têm
  // content-visibility: a altura real só aparece quando são desenhadas no
  // caminho, e a posição calculada no início pode errar. Se a pessoa tocar,
  // rolar ou usar o teclado no meio, ela manda: a conferência para.
  function irParaOferta() {
    const destino = destinoDaOferta();
    if (destino === null) return;
    window.scrollTo({ top: destino, behavior: 'smooth' });
    let mexeu = false;
    const parar = () => { mexeu = true; };
    const eventos = ['touchstart', 'wheel', 'keydown', 'pointerdown', 'mousedown'] as const;
    eventos.forEach((e) => window.addEventListener(e, parar, { once: true, passive: true }));
    let tentativas = 0;
    const conferir = () => {
      if (mexeu || ++tentativas > 4) {
        eventos.forEach((e) => window.removeEventListener(e, parar));
        return;
      }
      const certo = destinoDaOferta();
      if (certo !== null && Math.abs(window.scrollY - certo) > 4) {
        window.scrollTo({ top: certo, behavior: 'smooth' });
      }
      window.setTimeout(conferir, 500);
    };
    window.setTimeout(conferir, 700);
  }

  const [checkoutLoading, setCheckoutLoading] = useState(false);

  // Pix automático (modal, sem sair da LP). `pixOrigem` é o botão que abriu
  // (modulos, oferta, final ou url); null = fechado.
  const [pixOrigem, setPixOrigem] = useState<string | null>(null);
  const [pixEmail, setPixEmail] = useState(''); // vem do link de recuperação (?email=)
  const pixAutoAbriu = useRef(false);
  // Quem abriu o modal: ao fechar (Esc ou X), o foco volta para ele.
  const pixAbridor = useRef<HTMLElement | null>(null);
  const abrirPix = useCallback((origem: string) => {
    // O InitiateCheckout (vip_pix_auto) sai dentro do modal, depois que o código chega.
    const ativo = typeof document !== 'undefined' ? document.activeElement : null;
    pixAbridor.current = ativo instanceof HTMLElement && ativo !== document.body ? ativo : null;
    trackEvent('cta_click', { label: `pix_${origem}` });
    setPixOrigem(origem);
  }, [trackEvent]);
  const fecharPix = useCallback(() => setPixOrigem(null), []);

  // Link de recuperação: /?pagar=pix abre o modal ao carregar. As UTMs da URL
  // entram na atribuição porque o useLpTracking já as guarda na sessão.
  // Pix gerado nas últimas 24 h (aba fechada, volta do app do banco com a página
  // recarregada): reabre o modal sozinho, com o mesmo código ou já com o Pix pago.
  // `&email=` preenche o campo do modal (só se tiver formato de e-mail; o React
  // põe como valor do campo, nunca como HTML) e sai da barra de endereço na hora,
  // para não ir ao pixel nem ao landing_url. As UTMs ficam na URL.
  useEffect(() => {
    if (pixAutoAbriu.current || typeof window === 'undefined') return;
    const qs = new URLSearchParams(window.location.search);
    const pelaUrl = qs.get('pagar') === 'pix';
    if (qs.has('email')) {
      const em = (qs.get('email') || '').trim().toLowerCase();
      // A URL só existe no cliente: ler no useState inicial quebraria a hidratação.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (em.length <= 120 && EMAIL_URL_RE.test(em)) setPixEmail(em);
      try { window.history.replaceState(window.history.state, '', urlSemEmail(window.location.href)); } catch { /* segue com a URL como veio */ }
    }
    if (!pelaUrl && !temPixGuardadoLp()) return;
    pixAutoAbriu.current = true;
    // A URL e o localStorage só existem no cliente: ler no useState inicial quebraria a hidratação.
    if (pelaUrl) abrirPix('url'); else setPixOrigem('retomada');
  }, [abrirPix]);

  // VSL: `preload="none"` no player garante que quem rola a LP inteira sem
  // clicar não baixa um byte de vídeo — só a capa. Vídeo é o item mais caro da
  // página, e a maior parte do tráfego aqui é celular no 4G.
  const [vslTocando, setVslTocando] = useState(false);
  const [, setVslMarcos] = useState<Record<string, boolean>>({});
  const vslRef = useRef<HTMLVideoElement>(null);

  // Um evento por marco (play / metade / fim). Sem a trava, o 'timeupdate'
  // dispararia 'metade' umas 4× por segundo até o vídeo acabar.
  function vslMarco(acao: string) {
    setVslMarcos(prev => {
      if (prev[acao]) return prev;
      trackEvent('vsl', { acao });
      return { ...prev, [acao]: true };
    });
  }

  // Fluxo LP → Stripe → Cadastro: clica e vai DIRETO pro checkout público do
  // Stripe (email + cartão, cobrado na hora). Só depois de aprovar o cartão a
  // pessoa cria a conta. Sem free, sem trial.
  async function goToCheckout(label: string, plano: 'vip' | 'vip_anual' = 'vip') {
    const ehAnual = plano === 'vip_anual';
    trackEvent('cta_click', { label });
    // Mesmo id no pixel (eventID) e no servidor (ic_event_id): o Meta conta um InitiateCheckout só.
    const icEventId = novoIcEventId();
    if (typeof window !== 'undefined' && window.fbq) {
      // `value` é o que a Meta vai otimizar. No anual tem que ser 564 (o que
      // entra), não os 47 da vitrine — senão o algoritmo trata a melhor venda
      // da página como a mais barata dela.
      window.fbq('track', 'InitiateCheckout', {
        content_name: ehAnual ? 'vip_anual' : 'vip',
        value: ehAnual ? PRICE_ANUAL : PRICE,
        currency: 'BRL',
      }, { eventID: icEventId });
    }
    setCheckoutLoading(true);
    try {
      // Atribuição: manda o session_id da LP + UTMs (de sessionStorage) junto.
      // O backend grava no metadata do Stripe → receita atribuída à campanha.
      const { data } = await api.post('/payments/public-checkout', {
        plan: plano,
        ic_event_id: icEventId,
        ...getCheckoutAttribution(),
      });
      if (data?.url) {
        // Guarda a saída ANTES de sair: quem volta pelo botão do navegador não
        // passa pelo cancel_url da Stripe e cairia de novo nesta LP.
        marcarSaidaProCheckout(data.cancelUrl);
        window.location.href = data.url;
        return;
      }
      console.error('[LP→Checkout] resposta sem URL:', data);
    } catch (err) {
      console.error('[LP→Checkout] falha:', err);
    }
    // Fallback: se o checkout falhar, cai no cadastro com o plano (fluxo antigo).
    // Preserva os UTMs na URL pra atribuição não evaporar se o público falhar.
    setCheckoutLoading(false);
    const attr = getCheckoutAttribution();
    const qs = new URLSearchParams({ mode: 'register', plano: 'vip' });
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
      if (attr[k]) qs.set(k, attr[k]);
    }
    router.push(`/auth?${qs.toString()}`);
  }

  const ctaLabel = checkoutLoading ? 'Abrindo checkout...' : `Assinar por R$ ${PRICE}/mês`;

  // ---- Carrossel das folhas (home v2, 08/12/2026). SEM troca automática: a
  // folha é uma A4 e ninguém lê uma A4 em 1,5 s (era o giro antigo, e ainda
  // feria a regra de acessibilidade de conteúdo que se mexe sozinho). Abre na
  // proposta, arrasta com o dedo (scroll-snap nativo, sem biblioteca) e os
  // pontos e as setas levam direto a cada folha.
  const [slide, setSlide] = useState(0);
  const trilhaRef = useRef<HTMLDivElement>(null);
  const aoRolarTrilha = useCallback(() => {
    const el = trilhaRef.current;
    if (!el || !el.clientWidth) return;
    // Passo = distância entre duas folhas (no celular a folha tem 86% da trilha,
    // com a próxima espiando na borda; no desktop, 100%).
    const folhas = el.children;
    const passo = folhas.length > 1
      ? (folhas[1] as HTMLElement).offsetLeft - (folhas[0] as HTMLElement).offsetLeft
      : el.clientWidth;
    const i = Math.round(el.scrollLeft / (passo || el.clientWidth));
    setSlide(Math.max(0, Math.min(TELAS.length - 1, i)));
  }, []);
  function irParaFolha(i: number) {
    const el = trilhaRef.current;
    const alvo = Math.max(0, Math.min(TELAS.length - 1, i));
    const folha = el?.children[alvo] as HTMLElement | undefined;
    if (el && folha) {
      const esquerda = folha.offsetLeft - (el.clientWidth - folha.offsetWidth) / 2;
      el.scrollTo({ left: Math.max(0, esquerda), behavior: 'smooth' });
    }
    setSlide(alvo);
    trackEvent('cta_click', { label: `tela_${alvo}` });
  }

  const [depoTodos, setDepoTodos] = useState(false);
  const depoPrimeiroExtra = useRef<HTMLElement>(null);
  function abrirDepoimentos() {
    trackEvent('cta_click', { label: 'depoimentos_ver_mais' });
    setDepoTodos(true);
  }
  // O botão some ao abrir: o foco vai pro primeiro card novo, senão quem navega
  // por teclado cai no topo da página.
  useEffect(() => {
    if (depoTodos) depoPrimeiroExtra.current?.focus({ preventScroll: true });
  }, [depoTodos]);

  // ---- Barra fixa de compra (celular). Aparece quando o botão do hero sai da
  // tela e some onde a página já tem os próprios botões (a oferta e o fim), e
  // com o modal do Pix aberto. Os botões chamam os MESMOS goToCheckout/abrirPix
  // dos outros, com o rótulo 'barra': cta_click, InitiateCheckout e atribuição
  // saem iguais.
  const heroCtaRef = useRef<HTMLAnchorElement>(null);
  const finalRef = useRef<HTMLElement>(null);
  const [heroCtaNaTela, setHeroCtaNaTela] = useState(true);
  const [planosNaTela, setPlanosNaTela] = useState(false);
  const [finalNaTela, setFinalNaTela] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !('IntersectionObserver' in window)) return;
    const alvos: [Element | null, (v: boolean) => void][] = [
      [heroCtaRef.current, setHeroCtaNaTela],
      [document.getElementById('planos'), setPlanosNaTela],
      [finalRef.current, setFinalNaTela],
    ];
    // O botão do hero só conta como "na tela" com 60% dele à vista: quase todo
    // fora (ou abaixo da dobra num celular baixo, 390×664), a barra já entra.
    // Oferta e CTA final escondem a barra com qualquer pedaço na tela.
    const obs = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        const par = alvos.find(([el]) => el === e.target);
        if (!par) return;
        par[1](e.target === heroCtaRef.current ? e.intersectionRatio >= 0.6 : e.isIntersecting);
      });
    }, { threshold: [0, 0.3, 0.6, 1] });
    alvos.forEach(([el]) => { if (el) obs.observe(el); });
    return () => obs.disconnect();
  }, []);
  const barraLigada = !heroCtaNaTela && !planosNaTela && !finalNaTela && !pixOrigem;

  // Trava do fundo com o modal Pix aberto, só na home. `overflow:hidden` no html
  // ou no body não segura o Safari do iPhone: o fundo rola por baixo do modal.
  // O jeito que segura em todos é prender o body na posição atual (fixed com top
  // negativo) e, ao fechar, devolver a rolagem exata, sem pulo.
  const modalAberto = !!pixOrigem;
  useEffect(() => {
    if (!modalAberto) return;
    const body = document.body;
    const y = window.scrollY;
    const antes = body.getAttribute('style') ?? '';
    body.style.position = 'fixed';
    body.style.top = `-${y}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    return () => {
      body.setAttribute('style', antes);
      window.scrollTo({ top: y, left: 0, behavior: 'instant' });
      // Foco de volta no botão que abriu. No quadro seguinte, porque o botão da
      // barra fixa fica `inert` enquanto o modal está aberto e só destrava agora.
      const abridor = pixAbridor.current;
      pixAbridor.current = null;
      if (abridor) {
        requestAnimationFrame(() => {
          if (document.contains(abridor)) abridor.focus({ preventScroll: true });
        });
      }
    };
  }, [modalAberto]);

  return (
    <div className={styles.page}>
      {/* ROLAGEM NA JANELA, só na home. O CSS global do app (html, body com
          height:100% e overflow-x:hidden) faz o <body> virar a caixa que rola:
          window.scrollY fica em 0, a profundidade de rolagem do useLpTracking
          nunca dispara e a barra do iPhone não recolhe. Aqui o body volta ao
          normal sem mexer no app; quem corta o vazamento lateral continua sendo
          o overflow-x:clip do .page e o overflow-x do <html>. */}
      <style dangerouslySetInnerHTML={{ __html: 'body{height:auto;overflow-x:visible}@media (max-width:860px){html{scroll-padding-bottom:96px}}' }} />

      {/* NAV */}
      <nav className={styles.nav}>
        <div className={styles.navInner}>
          <div className={styles.brand}>
            <span>SolarDoc<span className={styles.brandAccent}>.App</span></span>
          </div>
          <div className={styles.navRight}>
            <a href="/auth" className={styles.navLink}>Entrar</a>
          </div>
        </div>
      </nav>

      {/* 1. HERO */}
      <section className={styles.hero}>
        <div className={styles.aurora} aria-hidden>
          <div className={`${styles.auroraBlob} ${styles.auroraBlob1}`} />
          <div className={`${styles.auroraBlob} ${styles.auroraBlob2}`} />
          <div className={`${styles.auroraBlob} ${styles.auroraBlob3}`} />
        </div>
        <div className={styles.gridPattern} aria-hidden />

        <div className={styles.heroInner}>
          <div className={styles.heroTop} style={{ textAlign: 'center' }}>
            <span className={styles.eyebrow}>
              <span className={styles.eyebrowDot} />
              Pra integrador solar com CNPJ
            </span>
            {/* VARIANTES (script do <head> no layout carimba html[data-pub]).
                Home v2, 08/12/2026: a frase do "crm" virou o PADRÃO, porque é a
                dor que a pesquisa com clientes provou. A antiga ("Proposta clara,
                pronta na hora") continua alcançável em ?p=antigo, para comparar
                por período. ?p=crm mostra o mesmo que o padrão. */}
            <h1 className={styles.h1}>
              <span className={styles.varPadrao}>
                Você paga o CRM inteiro. <strong>E só usa a proposta.</strong>
              </span>
              <span className={styles.varAntigo}>
                Proposta clara, pronta na hora. <strong>Você fecha mais.</strong>
              </span>
              <span className={styles.varMarca}>
                Gerador de proposta solar, <strong>com a sua marca</strong>.
              </span>
              <span className={styles.varPlanilha}>
                Você promete &ldquo;mando ainda hoje&rdquo;. <strong>E manda depois de amanhã.</strong>
              </span>
            </h1>
            <p className={`${styles.lead} ${styles.v2Lead}`}>
              <span className={styles.varPadrao}>
                Paga R$ 150 a R$ 300 por mês* pela tela de proposta? Aqui ela custa R$ 67, com o
                retorno escrito em número no topo.
              </span>
              <span className={styles.varAntigo}>
                Proposta e contrato com a sua logo, no celular, direto no WhatsApp do cliente. Sem
                pagar R$ 150 a R$ 300 por mês*.
              </span>
              <span className={styles.varMarca}>
                A proposta sai com o número escrito: quanto ele paga hoje, quanto vai pagar e em
                quanto tempo se paga, numa folha só, do celular, com o cliente ainda na sua frente.
              </span>
              <span className={styles.varPlanilha}>
                Aqui ela sai na hora, do celular: quanto ele paga hoje, quanto vai pagar e em quanto
                tempo se paga, numa folha só. R$ 67 por mês, sem planilha, sem Word, sem template
                quebrando.
              </span>
            </p>

            {/* O PRODUTO NA DOBRA: o recorte dos números da proposta, legível no
                celular. Antes era a A4 inteira num notebook de 354 px, e o que o
                cliente elogia (o número escrito no lugar do gráfico) não dava
                pra ler. HTML puro: nítido, sem imagem pesando na dobra. */}
            <figure className={styles.v2Numeros}>
              <div className={styles.v2NumerosFolha}>
                <div className={styles.v2NumerosTopo}>
                  <span className={styles.v2NumerosEmpresa}>{HERO_NUMEROS.empresa}</span>
                  <span className={styles.v2NumerosSelo}>{HERO_NUMEROS.selo}</span>
                </div>
                <div className={styles.v2NumerosFaixa}>{HERO_NUMEROS.faixa}</div>
                <dl className={styles.v2NumerosGrade}>
                  {HERO_NUMEROS.itens.map((it) => (
                    <div
                      key={it.rotulo}
                      className={`${styles.v2NumerosItem} ${it.destaque ? styles.v2NumerosItemDestaque : ''}`}
                    >
                      <dt>{it.rotulo}</dt>
                      <dd>{it.valor}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <figcaption className={styles.v2NumerosLegenda}>{HERO_NUMEROS.legenda}</figcaption>
            </figure>

            {/* Botão das 26 vendas (19/08/2026): rola para a oferta, onde a pessoa
                escolhe cartão ou Pix. Não trocar sem medir. */}
            {/* Link de âncora, não <button>: funciona desde o primeiro quadro, antes
                do JavaScript carregar (no 4G a hidratação leva segundos). Depois
                dela o clique rola suave e registra o evento, como antes. */}
            <a
              ref={heroCtaRef}
              href="#planos"
              className={`${styles.finalCtaBtn} ${styles.v2CtaLink}`}
              onClick={(e) => { e.preventDefault(); scrollToPlans('hero'); }}
            >
              Quero acesso agora →
            </a>

            <div className={styles.pricePill}>
              <b>R$ {PRICE}/mês</b>
              <span className={styles.pricePillSep} aria-hidden />
              acesso liberado na hora
            </div>

            <p className={`${styles.v2NotaFaixa} ${styles.v2NotaFaixaHero}`}>{NOTA_FAIXA}</p>

            {VSL.src ? (
              <div className={styles.vslHero} id="vsl">
                <p className={styles.vslHeroLinha}>
                  Prefere trabalhar no <b>computador</b>? Veja rodando na tela grande.
                </p>

                <div
                  className={styles.vslPalco}
                  style={{ aspectRatio: VSL.proporcao, maxWidth: VSL.proporcao === '9 / 16' ? 340 : undefined }}
                >
                  {/* O <video> fica SEMPRE montado, com a capa por cima. Trocar o
                      botão pelo player no clique parece equivalente, mas o iOS só
                      deixa tocar vídeo com som quando o play() sai do próprio gesto
                      do dedo — num elemento que acabou de nascer, não sai, e o
                      visitante ficaria olhando um player parado. Com `preload="none"`
                      nada é baixado até o play, então montar cedo não custa banda. */}
                  <video
                    ref={vslRef}
                    className={styles.vslVideo}
                    src={VSL.src}
                    poster={VSL.poster || undefined}
                    controls={vslTocando}
                    playsInline
                    preload="none"
                    onPlay={() => { setVslTocando(true); vslMarco('play'); }}
                    onTimeUpdate={(e) => {
                      const v = e.currentTarget;
                      if (v.duration && v.currentTime / v.duration >= 0.5) vslMarco('metade');
                    }}
                    onEnded={() => vslMarco('fim')}
                  />
                  {!vslTocando ? (
                    <button
                      type="button"
                      className={styles.vslCapa}
                      onClick={() => {
                        setVslTocando(true);
                        vslMarco('play');
                        vslRef.current?.play().catch(() => {
                          // autoplay barrado: os controles nativos já apareceram,
                          // a pessoa dá play neles. Melhor que capa travada.
                        });
                      }}
                      aria-label="Assistir o vídeo: o orçamento pelo computador"
                    >
                      {VSL.poster ? (
                        <img src={VSL.poster} alt="" width={720} height={1280} loading="lazy" />
                      ) : null}
                      <span className={styles.vslPlay} aria-hidden>
                        <svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" /></svg>
                      </span>
                      {VSL.duracao ? <span className={styles.vslDur}>{VSL.duracao}</span> : null}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <p className={styles.v2Fundadores}>
              {/* Mesmas fotos do "Quem fez" (a segunda vez sai do cache). */}
              <span className={styles.v2FundadoresFotos} aria-hidden>
                <img src="/founder-thiago.webp" width={30} height={30} alt="" loading="lazy" decoding="async" />
                <img src="/founder-diego.webp" width={30} height={30} alt="" loading="lazy" decoding="async" />
              </span>
              <span>
                Feito por <b>Thiago e Diego</b>, integradores solares, pra usar nas vendas deles.
              </span>
            </p>
          </div>
        </div>
      </section>

      {/* 3. FICHA TÉCNICA: "e no MEU aparelho?" + as três garantias. */}
      <section className={styles.fichaTecnica}>
        <div className={styles.fichaTecnicaInner}>
          <div className={styles.rodaEmSozinha}>
            <div className={styles.rodaEm}>
              <span className={styles.rodaEmTitulo}>Funciona em</span>
              <ul className={styles.rodaEmLista}>
                <li>
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                    <path d="M6.4 10.2h11.2v6.6a1.6 1.6 0 0 1-1.6 1.6H8a1.6 1.6 0 0 1-1.6-1.6v-6.6Z" />
                    <rect x="3.1" y="10.2" width="2.4" height="6" rx="1.2" />
                    <rect x="18.5" y="10.2" width="2.4" height="6" rx="1.2" />
                    <rect x="8.9" y="18.4" width="2.3" height="4.2" rx="1.15" />
                    <rect x="12.8" y="18.4" width="2.3" height="4.2" rx="1.15" />
                    <path d="M6.6 9.2a5.4 5.4 0 0 1 10.8 0H6.6Z" />
                    <path d="M8.2 4.1 7.1 2.3M15.8 4.1l1.1-1.8" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" fill="none" />
                  </svg>
                  Android
                </li>
                <li>
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                    <path d="M16.9 12.6c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.15-2.9.88-3.65.88-.76 0-1.92-.86-3.16-.84-1.63.03-3.13.95-3.96 2.4-1.69 2.93-.43 7.27 1.21 9.65.8 1.16 1.76 2.47 3.02 2.42 1.21-.05 1.67-.78 3.14-.78 1.46 0 1.88.78 3.16.76 1.31-.02 2.14-1.19 2.94-2.36.92-1.35 1.3-2.65 1.32-2.72-.03-.01-2.54-.98-2.57-3.86Z" />
                    <path d="M14.5 5.6c.67-.81 1.12-1.94.99-3.06-.96.04-2.12.64-2.81 1.45-.62.72-1.16 1.87-1.02 2.97 1.07.08 2.17-.55 2.84-1.36Z" />
                  </svg>
                  iPhone e iPad
                </li>
                <li>
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                    <path d="M3 5.6l7.6-1.05v7.1H3V5.6Z" />
                    <path d="M11.6 4.4 21 3.1v8.55h-9.4V4.4Z" />
                    <path d="M3 12.65h7.6v7.1L3 18.7v-6.05Z" />
                    <path d="M11.6 12.65H21v8.55l-9.4-1.3v-7.25Z" />
                  </svg>
                  Windows
                </li>
                <li>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden>
                    <circle cx="12" cy="12" r="9.1" strokeWidth="1.7" />
                    <ellipse cx="12" cy="12" rx="4" ry="9.1" strokeWidth="1.5" />
                    <path d="M3.3 9.2h17.4M3.3 14.8h17.4" strokeWidth="1.5" />
                  </svg>
                  Qualquer navegador
                </li>
              </ul>
              <p className={styles.rodaEmNota}>
                Abre no navegador, <b>nada pra instalar</b>. Se quiser, dá pra fixar na tela
                inicial do celular e usar como aplicativo.
              </p>
            </div>
          </div>

          <div className={styles.trustRow} style={{ justifyContent: 'center', marginTop: 20 }}>
            <span className={styles.trustItem}>
              <span className={styles.trustCheck}>✓</span> <b>Documentos ilimitados no mês</b>
            </span>
            <span className={styles.trustItem}>
              <span className={styles.trustCheck}>✓</span> Garantia de 7 dias
            </span>
            <span className={styles.trustItem}>
              <span className={styles.trustCheck}>✓</span> Cancele quando quiser
            </span>
          </div>
        </div>
      </section>

      {/* 4. PROVA: 3 falas visíveis (as de quem já paga plataforma), o resto no
          "ver mais", e os números numa linha só. */}
      <section className={styles.social}>
        <div className={styles.socialInner}>
          <h2 className={styles.sectionTitle} data-reveal>
            Quem já pagava caro em outra plataforma
            {' '}<strong>explica melhor do que a gente</strong>.
          </h2>

          {DEPOIMENTOS_NO_AR.length > 0 && (
            <div
              id="depoimentos"
              className={`${styles.depoGrid} ${DEPOIMENTOS_NO_AR.length < 3 ? styles.depoGridPoucos : ''}`}
            >
              {/* Os escondidos JA' nascem no HTML (display:none): o useReveal so'
                  observa o que existe na montagem, e card criado depois ficaria
                  invisivel pra sempre. Abrir e' tirar a classe. */}
              {DEPOIMENTOS_NO_AR.map((d, i) => (
                <article
                  key={d.nome}
                  ref={i === DEPOIMENTOS_VISIVEIS ? depoPrimeiroExtra : undefined}
                  tabIndex={i === DEPOIMENTOS_VISIVEIS ? -1 : undefined}
                  className={`${styles.depoCard} ${d.destaque ? styles.depoDestaque : ''} ${!depoTodos && i >= DEPOIMENTOS_VISIVEIS ? styles.depoOculto : ''}`}
                  data-reveal
                  style={{ transitionDelay: `${0.05 * (i % DEPOIMENTOS_VISIVEIS)}s` }}
                >
                  <div className={styles.depoLogo}>
                    <img
                      src={d.logo}
                      alt={`Logo da ${d.empresa || d.nome}`}
                      width={d.logoW}
                      height={60}
                      loading="lazy"
                    />
                  </div>
                  <p className={styles.depoTexto}>{d.texto}</p>
                  <div className={styles.depoQuem}>
                    <div className={styles.depoNome}>{d.nome}</div>
                    <div className={styles.depoEmpresa}>
                      {[d.empresa, d.cidade].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}

          {!depoTodos && DEPOIMENTOS_NO_AR.length > DEPOIMENTOS_VISIVEIS && (
            <div className={styles.depoMaisWrap}>
              <button
                type="button"
                className={styles.depoMais}
                onClick={abrirDepoimentos}
                aria-expanded={depoTodos}
                aria-controls="depoimentos"
              >
                Ver mais {DEPOIMENTOS_NO_AR.length - DEPOIMENTOS_VISIVEIS} depoimentos
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
              </button>
            </div>
          )}

          {/* Os números fecham a seção numa linha compacta (ver NUMEROS). */}
          <ul className={styles.v2Numeros3} data-reveal>
            {NUMEROS.map((x) => (
              <li key={x.rotulo}>
                <b>{x.n}</b>
                <span>{x.rotulo}</span>
              </li>
            ))}
          </ul>

          <div className={styles.provaCta} data-reveal>
            <button type="button" className={styles.finalCtaBtn} onClick={() => scrollToPlans('provas')}>
              Quero começar por R$ {PRICE}/mês →
            </button>
          </div>
        </div>
      </section>

      {/* 5. ANTES E DEPOIS, em pares: cada linha compara a mesma coisa. Os itens
          falam do gasto e do uso DELE, nunca do produto alheio (comparação de
          terceiro exige prova objetiva). */}
      <section className={`${styles.compare} ${styles.v2Compare}`}>
        <div className={styles.compareInner}>
          <h2 className={styles.sectionTitle} data-reveal>
            O que você paga hoje, <strong>e o que você usa</strong>.
          </h2>

          <div className={styles.v2Pares} role="table" aria-label="Comparação: plataforma que você já paga e SolarDoc" data-reveal>
            <div className={styles.v2ParesLinha} role="row">
              <div className={styles.v2ParesCab} role="columnheader">Na plataforma que você já paga</div>
              <div className={`${styles.v2ParesCab} ${styles.v2ParesCabAqui}`} role="columnheader">No SolarDoc</div>
            </div>
            {PARES.map((p) => (
              <div className={styles.v2ParesLinha} role="row" key={p.aqui}>
                <div className={styles.v2ParesHoje} role="cell">{p.hoje}</div>
                <div className={styles.v2ParesAqui} role="cell">
                  <span className={styles.v2ParesOk} aria-hidden>✓</span>
                  {p.aqui}
                </div>
              </div>
            ))}
          </div>

          <p className={styles.compareNota} data-reveal>{NOTA_FAIXA}</p>
        </div>
      </section>

      {/* 6. O QUE VEM NA ASSINATURA: diferenciais e módulos fundidos em 4 blocos
          (eram 6 cards + 4 módulos dizendo a mesma coisa). Só o que o MENSAL
          libera: Precificação e Inventário são do anual e não entram aqui. */}
      <section className={`${styles.docs} ${styles.v2Docs}`}>
        <div className={styles.docsInner}>
          <h2 className={styles.sectionTitle} data-reveal>
            O que entra nos <strong>R$ 67 por mês</strong>.
          </h2>

          {/* Bloco 1 é o PRINCIPAL (direção de 08/12/2026): é o que o cliente elogia
              nos depoimentos. Grande, com o topo da proposta desenhado como lista
              (variação do recorte do hero, mesmos números). Os outros três são
              compactos, numa linha só no desktop. */}
          <article className={styles.v2Principal} data-reveal>
            <div className={styles.v2PrincipalTexto}>
              <div className={styles.diffIcon}><svg viewBox="0 0 24 24"><path d="M4 19h16"/><path d="M7 15V9M12 15V5M17 15v-3"/></svg></div>
              <h3 className={styles.v2PrincipalH}>O número escrito em cima</h3>
              <p className={styles.v2PrincipalP}>
                O cliente lê o retorno em número, no topo da proposta, sem precisar tirar de um
                gráfico. Na proposta completa entram também a economia em 25 anos e a geração mês a
                mês.
              </p>
            </div>
            <figure className={styles.v2PrincipalFolha} aria-label="Exemplo do topo da proposta, com dados fictícios">
              <div className={styles.v2NumerosTopo}>
                <span className={styles.v2NumerosEmpresa}>{HERO_NUMEROS.empresa}</span>
                <span className={styles.v2NumerosSelo}>{HERO_NUMEROS.selo}</span>
              </div>
              <div className={styles.v2NumerosFaixa}>{HERO_NUMEROS.faixa}</div>
              <dl className={styles.v2PrincipalLista}>
                {HERO_NUMEROS.itens.map((it) => (
                  <div key={it.rotulo} className={it.destaque ? styles.v2PrincipalLinhaDestaque : undefined}>
                    <dt>{it.rotulo}</dt>
                    <dd>{it.valor}</dd>
                  </div>
                ))}
              </dl>
            </figure>
          </article>

          <div className={styles.v2Secundarios}>
            <article className={styles.v2Sec} data-reveal>
              <div className={styles.diffIcon}><svg viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/></svg></div>
              <div>
                <h3 className={styles.v2SecH}>Com a sua marca, do celular</h3>
                <p className={styles.v2SecP}>Logo, cor e CNPJ da sua empresa, e o PDF sai direto pro WhatsApp.</p>
              </div>
            </article>
            <article className={styles.v2Sec} data-reveal style={{ transitionDelay: '0.05s' }}>
              <div className={styles.diffIcon}><svg viewBox="0 0 24 24"><path d="M8 4h7l4 4v10a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M15 4v4h4"/><path d="M5 8v11a1 1 0 0 0 1 1h9"/></svg></div>
              <div>
                <h3 className={styles.v2SecH}>Contrato, procuração e recibo vêm junto</h3>
                <p className={styles.v2SecP}>Mais proposta pro banco e vistoria, puxando os dados do cadastro.</p>
              </div>
            </article>
            <article className={styles.v2Sec} data-reveal style={{ transitionDelay: '0.1s' }}>
              <div className={styles.diffIcon}><svg viewBox="0 0 24 24"><path d="M4 9h16"/><path d="M12 3 4 7v2h16V7z"/><path d="M6 9v8M10 9v8M14 9v8M18 9v8"/><path d="M3 21h18"/></svg></div>
              <div>
                <h3 className={styles.v2SecH}>Procuração pra concessionária</h3>
                <p className={styles.v2SecP}>Com UC, concessionária e os poderes já no lugar.</p>
              </div>
              <div className={`${styles.v2Conc} ${styles.v2SecConc}`}>
                <div className={styles.v2ConcTitulo}>Procurações já geradas para clientes de:</div>
                {/* Logo em monocromático (filtro do CSS) indica só onde a
                    procuração já foi usada, não parceria. Quem não tem logo no
                    projeto vai pelo nome. */}
                <ul className={styles.v2ConcLista}>
                  {CONCESSIONARIAS.map((c) => (
                    <li key={c.nome}>
                      {c.img ? (
                        <img
                          src={c.img}
                          alt={c.nome}
                          className={styles.logoConc}
                          style={{ '--h': `${c.altura}px` } as React.CSSProperties}
                          height={c.altura}
                          loading="lazy"
                        />
                      ) : (
                        <span className={styles.v2ConcNome}>{c.nome}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          </div>

          <div className={styles.modsCta} data-reveal>
            <button onClick={() => goToCheckout('modulos')} className={styles.offerBtn} disabled={checkoutLoading}>
              {checkoutLoading ? 'Abrindo checkout...' : `Assinar por R$ ${PRICE}/mês`}
            </button>
            <button type="button" onClick={() => abrirPix('modulos')} className={styles.pixSecBtn}>
              Pagar no Pix
            </button>
            <div className={styles.modsCtaFoot}>
              Acesso na hora · garantia de 7 dias · cancele quando quiser
            </div>
          </div>
        </div>
      </section>

      {/* 7. COMO FUNCIONA */}
      <section className={`${styles.how} ${styles.v2How}`}>
        <div className={styles.howInner}>
          <h2 className={styles.sectionTitle} data-reveal>
            Da conta de luz à proposta no WhatsApp <strong>em 3 passos</strong>.
          </h2>

          <div className={styles.howGrid}>
            <div className={styles.howStep} data-reveal>
              <div className={styles.howNum}>1</div>
              <h3 className={styles.howH}>Configure a sua marca</h3>
              <p className={styles.howP}>
                Sobe a logo, escolhe a cor da empresa e pronto, <b>uma vez só</b>. Todo documento
                que você gerar já sai com a sua identidade.
              </p>
            </div>
            <div className={styles.howStep} data-reveal style={{ transitionDelay: '0.1s' }}>
              <div className={styles.howNum}>2</div>
              <h3 className={styles.howH}>Cadastre o cliente</h3>
              <p className={styles.howP}>
                Preenche os dados da venda, ou <b>escaneia a conta de luz</b> e a plataforma puxa o
                cliente pra você. Sem digitar tudo à mão.
              </p>
            </div>
            <div className={styles.howStep} data-reveal style={{ transitionDelay: '0.2s' }}>
              <div className={styles.howNum}>3</div>
              <h3 className={styles.howH}>Gere e envie</h3>
              <p className={styles.howP}>
                Escolhe o documento, clica em gerar e <b>manda pro WhatsApp do cliente</b> em PDF.
                Formatado, com a sua cara, na hora.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 8. O RESULTADO: as folhas de verdade, sem troca automática. */}
      <section className={styles.telas}>
        <div className={styles.telasInner}>
          <h2 className={styles.sectionTitle} data-reveal>
            É <strong>isso que sai</strong> quando você clica em gerar.
          </h2>
          <p className={styles.sectionSub} data-reveal>
            As duas primeiras são a proposta. Repare na cor: sai com a marca <b>da sua empresa</b>.
          </p>

          <div className={styles.v2Car} data-reveal>
            <div className={styles.v2CarPalco}>
              <div
                ref={trilhaRef}
                className={styles.v2CarTrilha}
                onScroll={aoRolarTrilha}
                tabIndex={0}
                role="region"
                aria-roledescription="carrossel"
                aria-label="Documentos gerados pelo SolarDoc. Arraste para o lado para ver o próximo."
              >
                {TELAS.map((t, i) => (
                  <figure
                    key={t.img}
                    className={styles.v2CarFolha}
                    aria-roledescription="slide"
                    aria-label={`${i + 1} de ${TELAS.length}: ${t.titulo}`}
                  >
                    <picture>
                      <source media="(max-width: 760px)" srcSet={t.imgMobile} />
                      <img
                        src={t.img}
                        alt={`${t.titulo} gerado no SolarDoc, com a marca de uma empresa de exemplo`}
                        width={1400}
                        height={880}
                        loading="lazy"
                        decoding="async"
                      />
                    </picture>
                  </figure>
                ))}
              </div>
              <button
                type="button"
                className={`${styles.v2CarSeta} ${styles.v2CarSetaEsq}`}
                onClick={() => irParaFolha(slide - 1)}
                disabled={slide === 0}
                aria-label="Folha anterior"
              >
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m15 6-6 6 6 6" /></svg>
              </button>
              <button
                type="button"
                className={`${styles.v2CarSeta} ${styles.v2CarSetaDir}`}
                onClick={() => irParaFolha(slide + 1)}
                disabled={slide === TELAS.length - 1}
                aria-label="Próxima folha"
              >
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
              </button>
            </div>

            <div className={styles.slideLegenda} aria-live="polite">
              <b>{TELAS[slide].titulo}</b>
              <span>{TELAS[slide].texto}</span>
            </div>

            <div className={styles.v2CarPontos}>
              {TELAS.map((t, i) => (
                <button
                  key={t.img}
                  type="button"
                  aria-label={`Ver ${t.titulo}`}
                  aria-current={i === slide ? 'true' : undefined}
                  className={`${styles.v2CarPonto} ${i === slide ? styles.v2CarPontoOn : ''}`}
                  onClick={() => irParaFolha(i)}
                >
                  <span aria-hidden />
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 9. QUEM FEZ */}
      <section className={`${styles.founders} ${styles.v2Founders}`}>
        <div className={styles.foundersInner}>
          <h2 className={styles.sectionTitle} data-reveal>
            Feito por dois integradores, <strong>pra proposta que eles mesmos mandam</strong>.
          </h2>

          <div className={styles.foundersCard} data-reveal>
            <div className={styles.foundersPeople}>
              <figure className={styles.founder}>
                <img src="/founder-thiago.webp" width={128} height={128} alt="Thiago, sócio-fundador do SolarDoc" loading="lazy" />
                <figcaption>
                  <span className={styles.founderName}>Thiago</span>
                  <span className={styles.founderRole}>Sócio-fundador</span>
                </figcaption>
              </figure>
              <figure className={styles.founder}>
                <img src="/founder-diego.webp" width={128} height={128} alt="Diego, sócio-fundador do SolarDoc" loading="lazy" />
                <figcaption>
                  <span className={styles.founderName}>Diego</span>
                  <span className={styles.founderRole}>Sócio-fundador</span>
                </figcaption>
              </figure>
            </div>

            <div className={styles.foundersText}>
              <p>
                A gente é o <b>Thiago e o Diego</b>, irmãos, do Triângulo Mineiro. Trabalhamos com
                energia solar, e o SolarDoc nasceu de um problema nosso: <b>a venda esfriava
                esperando papel</b>. Montamos a ferramenta pra usar nas nossas vendas, e depois abrimos
                pros outros integradores.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 10. OFERTA, plano único (o anual saiu da vitrine em 19/08/2026; o código
          dele continua vivo para link direto). O mockup que repetia o do hero saiu. */}
      <section id="planos" className={styles.plans} style={{ scrollMarginTop: 80 }}>
        <div className={styles.plansInner}>
          <h2 className={styles.sectionTitle} data-reveal>
            Um plano. <strong>R$ 67 por mês.</strong>
          </h2>
          <p className={styles.sectionSub} data-reveal>
            Você paga pela proposta, e contrato, procuração e recibo vêm junto. Documentos
            ilimitados e sem fidelidade.
          </p>

          <div className={styles.offerGrid} data-reveal>
            <div className={styles.offer} data-oferta-cartao>
              <div className={styles.offerTag}>Mensal</div>

              <div className={styles.offerName}>SolarDoc Pro: mês a mês</div>
              <div className={styles.offerAnchor}>
                Software de proposta solar no mercado: <b>R$ 150 a R$ 300/mês*</b>
              </div>
              <div className={styles.offerPrice}>
                <span>R$</span>{PRICE}<small>/mês</small>
              </div>
              <div className={styles.offerCobranca}>
                Cobrado <b>todo mês</b>, R$ {PRICE} por vez. Cartão ou Pix.
              </div>
              <div className={styles.offerPerDay}>
                dá <b>R$ {PRICE_DIA} por dia</b>, menos que o combustível de uma visita
              </div>

              <button
                onClick={() => goToCheckout('oferta')}
                className={styles.offerBtn}
                data-oferta-assinar
                disabled={checkoutLoading}
              >
                {ctaLabel}
              </button>
              <button type="button" onClick={() => abrirPix('oferta')} className={styles.pixSecBtn}>
                Pagar no Pix
              </button>
              <p className={styles.offerGarantia}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
                Garantia de 7 dias: não serviu, devolvemos o valor integral.
              </p>

              <div className={styles.offerFoot}>
                Sem fidelidade: no cartão, cancela sozinho em <b>Minha conta → Gerenciar assinatura</b>.
                No Pix, cancela no app do seu banco.
              </div>

              <ul className={styles.offerList}>
                <li><b>Documentos ilimitados</b>, sem teto no mês</li>
                <li>Os <b>8 tipos de documento</b> com a sua logo e a sua cor</li>
                <li>Proposta solar completa pronta pra enviar no WhatsApp</li>
                <li>Procuração com UC, concessionária e os poderes já no lugar</li>
                <li>Cadastro de clientes e de prestadores parceiros</li>
                <li>Escaneia a conta de luz e preenche o cliente sozinho</li>
                <li><b>Histórico salvo pra sempre</b>: acha qualquer contrato depois</li>
                <li>Suporte no WhatsApp</li>
              </ul>

              <p className={styles.v2NotaFaixa}>{NOTA_FAIXA}</p>
            </div>
          </div>

          {/* Uma caixa só (08/12/2026): a garantia aparecia 4 vezes na seção. Fica
              junto ao botão e aqui, onde responde o medo da MIGRAÇÃO (rodar as duas
              em paralelo, como o próprio cliente fez). As etiquetas entram no pé
              dela; "cancela quando quiser" já está no subtítulo e no pé do card, e o
              suporte no WhatsApp, na lista do card. */}
          <div className={`${styles.guarantee} ${styles.v2Garantia}`} data-reveal>
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M3 12h13"/><polyline points="12 8 16 12 12 16"/><path d="M20 5v14"/></svg>
            <div>
              <b>Não precisa cancelar a sua.</b> Assina, pega a próxima proposta que cair na sua mão e
              faz nas duas. Se a nossa não ficar mais fácil do seu cliente entender, chama no WhatsApp
              dentro de 7 dias e a gente devolve o valor integral, sem perguntas.
              <ul className={styles.v2GarantiaSelos}>
                <li>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                  Cartão pela Stripe, Pix pelo seu banco
                </li>
              </ul>
            </div>
          </div>

          {/* Os 3 passos são o fluxo real: Stripe → /auth?session= (senha) → empresa → documento. */}
          <div className={styles.after} data-reveal>
            <div className={styles.afterTitle}>Depois que você assina</div>
            <ol className={styles.afterSteps}>
              <li>
                <span className={styles.afterNum}>1</span>
                <div>
                  <b>Paga</b>: no cartão, pelo checkout da Stripe, ou no Pix, na própria página. Cobrança na hora.
                </div>
              </li>
              <li>
                <span className={styles.afterNum}>2</span>
                <div>
                  <b>Cria sua senha</b>: depois do pagamento, a tela leva você pra isso. Se fechar a
                  aba, o link chega no seu e-mail (e no WhatsApp, se você informou o número): a conta
                  é criada paga do mesmo jeito.
                </div>
              </li>
              <li>
                <span className={styles.afterNum}>3</span>
                <div>
                  <b>Sobe a logo e gera</b>: cadastra a empresa uma vez e o primeiro documento
                  sai com a sua marca.
                </div>
              </li>
            </ol>
          </div>
        </div>
      </section>

      {/* 11. FAQ: as perguntas moram em ./faq.ts, que também gera o FAQPage dos
          dados estruturados (app/page.tsx). */}
      <section className={`${styles.faq} ${styles.v2Faq}`}>
        <div className={styles.faqInner}>
          <div className={styles.v2FaqCabeca}>
            <h2 className={styles.sectionTitle} data-reveal>
              Tira a dúvida. Depois assina.
            </h2>
          </div>

          <div className={styles.faqList}>
            {FAQ.map((f) => (
              <details className={styles.faqItem} data-reveal key={f.pergunta}>
                <summary>{f.pergunta}</summary>
                <div className={styles.faqAnswer}>{comNegrito(f.resposta)}</div>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* 12. CTA FINAL */}
      <section ref={finalRef} className={styles.finalCta}>
        <div className={styles.finalCtaInner}>
          <h2 className={styles.finalCtaTitle} data-reveal>
            Faz a próxima proposta aqui.{' '}
            <strong>Se não ficar melhor em 7 dias, o dinheiro volta.</strong>
          </h2>
          <p className={styles.finalCtaSub} data-reveal>
            Você continua com a sua plataforma enquanto compara, e depois decide qual fica.
          </p>
          <div data-reveal>
            <button className={styles.finalCtaBtn} onClick={() => goToCheckout('final')} disabled={checkoutLoading}>
              {checkoutLoading ? 'Abrindo checkout...' : `Assinar por R$ ${PRICE}/mês`}
            </button>
            <button type="button" onClick={() => abrirPix('final')} className={styles.pixSecBtn}>
              Pagar no Pix
            </button>
            <div className={styles.finalCtaFoot}>
              R$ {PRICE}/mês · acesso na hora · garantia de 7 dias · cancele quando quiser.
            </div>
          </div>
        </div>
      </section>

      {/* 13. RODAPÉ */}
      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div>
            <strong>SolarDoc Pro</strong> · Gerador de proposta solar · {new Date().getFullYear()}
          </div>
          <div className={styles.footerLinks}>
            <a href={WHATSAPP_GERAL} target="_blank" rel="noopener noreferrer">Suporte WhatsApp</a>
          </div>
        </div>
      </footer>

      {/* 2. BARRA FIXA DE COMPRA (celular). Fica no fim do HTML para não entrar na
          ordem de leitura antes do conteúdo; `inert` tira os botões do teclado
          enquanto ela está escondida. */}
      <div
        className={`${styles.buyBar} ${styles.v2Barra} ${barraLigada ? styles.buyBarOn : ''}`}
        inert={!barraLigada}
        aria-hidden={!barraLigada}
      >
        <div className={styles.buyBarInfo}>
          <b>R$ {PRICE}/mês</b>
          <span>garantia 7 dias</span>
        </div>
        <button
          type="button"
          className={styles.buyBarBtn}
          onClick={() => goToCheckout('barra')}
          disabled={checkoutLoading}
        >
          {checkoutLoading ? 'Abrindo…' : 'Assinar'}
        </button>
        <button type="button" className={styles.v2BarraPix} onClick={() => abrirPix('barra')}>
          Pix
        </button>
      </div>

      {pixOrigem && (
        <PixAutomaticoModal
          origem={pixOrigem}
          whatsappUrl={WHATSAPP}
          emailInicial={pixEmail}
          onFechar={fecharPix}
          onCartao={() => { setPixOrigem(null); void goToCheckout('pix_cartao'); }}
        />
      )}
    </div>
  );
}
