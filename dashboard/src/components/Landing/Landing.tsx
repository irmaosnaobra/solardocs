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

// HOME v3 (30/12/2026): 11 blocos, na ordem e com o texto do dono, palavra por
// palavra. Texto visível aqui é TRAVADO: não corrigir, não encurtar, não somar
// frase. Em texto, alt e aria-label a palavra é "marca", nunca a outra.

// Plano único: R$ 67/mês com COBRANÇA IMEDIATA (PLAN_MAP.ilimitado.trialDias = 0 na
// API). O anual (R$ 564) está fora da vitrine, mas o checkout dele continua vivo.
// Os dois números são o `value` que a Meta otimiza no InitiateCheckout.
const PRICE = 67;
const PRICE_ANUAL = 564;

// O modal do Pix monta o próprio texto em cima deste link.
const WHATSAPP = 'https://wa.me/5534998165040';
// E-mail do link de recuperação (?email=): só passa com formato de e-mail e sem sinal de HTML.
const EMAIL_URL_RE = /^[^@\s<>"'`]+@[^@\s<>"'`]+\.[^@\s<>"'`]{2,}$/;

/** O texto do botão, um só na página inteira. */
const CTA = 'Quero acesso agora →';

// Os números da prova. Recontados no banco solardoc-pro em 08/12/2026, SEM a
// conta dos sócios (aiorosgroup@gmail.com, uso próprio). Para atualizar:
//   propostas: documents com tipo = 'propostaSolar', user_id <> sócio
//   empresas: company com cnpj preenchido E com pelo menos uma propostaSolar
//   mês: propostaSolar com created_at entre 01 e 30/11/2026, horário de Brasília
// Os rótulos são do dono (30/12/2026).
const NUMEROS = [
  { n: '4.795', rotulo: 'propostas geradas' },
  { n: '141',   rotulo: 'empresas com CNPJ usando' },
  { n: '1.002', rotulo: 'propostas em novembro/2026' },
];

// Bloco 4: a proposta simulada (dados fictícios, como o rodapé do card avisa).
const EXEMPLO = [
  { rotulo: 'Investimento',            valor: 'R$ 38.900,00' },
  { rotulo: 'Conta de luz hoje',       valor: 'R$ 764,40' },
  { rotulo: 'Conta de luz depois',     valor: 'R$ 100,00' },
  { rotulo: 'Retorno do investimento', valor: '4 anos e 5 meses' },
];

const PASSOS = [
  { titulo: 'Configure a sua marca',
    texto: 'Marca, cor e CNPJ da sua empresa, uma vez só. Todo documento já sai com a sua identidade.' },
  { titulo: 'Escaneie a conta de luz',
    texto: 'A plataforma puxa os dados do cliente pra você. Sem digitar tudo à mão.' },
  { titulo: 'Gere e envie',
    texto: 'Proposta, contrato e procuração em PDF, direto no WhatsApp do cliente. Na hora.' },
];

const INCLUSO = [
  'Documentos ilimitados, sem teto no mês',
  '8 tipos de documento com a sua marca e a sua cor',
  'Proposta completa pronta pro WhatsApp',
  'Contrato, procuração e recibo inclusos',
  'Escaneia a conta de luz e preenche o cliente',
  'Histórico salvo pra sempre',
  'Suporte no WhatsApp',
];

/* DEPOIMENTOS — prova social de cliente.

   HOME v3 (30/12/2026, por ordem do dono): 4 na tela (DEPOIMENTOS_NA_TELA) e os
   outros 7 no botao "Ver mais feedbacks". Um teste da API tambem le os
   `nome: '...'` deste arquivo (api/src/__tests__/agentes5040Conhecimento.test.ts).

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
}[] = [
  {
    nome: 'Juliano Grilo', empresa: 'Grilo Energia Solar', cidade: 'Artur Nogueira/SP',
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

// Os 4 da tela, por ordem do dono. Os 3 primeiros saem no texto curto dele; o
// quarto (sem `curto`) sai com o `texto` da lista acima, inteiro. Empresa, cidade
// e imagem da marca vêm da lista, pelo nome.
const DEPOIMENTOS_NA_TELA: { nome: string; curto?: string }[] = [
  { nome: 'Juliano Grilo',
    curto: 'Pra mim foi um divisor de águas. Primeiro, o preço. E eu só trabalho com a proposta, com os números em cima — gráfico dificulta a mente do cliente.' },
  { nome: 'Vanderlei',
    curto: 'Usei três anos outra plataforma. Entre todas que já usei e testei, essa é a que gera propostas mais rapidamente.' },
  { nome: 'Alessandro Goulart',
    curto: 'Criava meus orçamentos em planilha. Aqui, com quatro, cinco cliques, monto uma proposta. Recomendo.' },
  { nome: 'Lucas Paulino' },
];

// Os outros 7, na ordem da lista: só entram na tela pelo botão "Ver mais feedbacks".
const DEPOIMENTOS_DO_BOTAO = DEPOIMENTOS.filter(
  (d) => d.liberado && !DEPOIMENTOS_NA_TELA.some((x) => x.nome === d.nome),
);

function CartaoDepoimento({ d, fala }: { d: (typeof DEPOIMENTOS)[number]; fala: string }) {
  return (
    <figure className={`${styles.card} ${styles.depo}`}>
      <blockquote>{fala}</blockquote>
      <figcaption>
        <span className={styles.depoMarca}>
          <img src={d.logo} alt={d.empresa || d.nome} width={d.logoW} height={60} loading="lazy" decoding="async" />
        </span>
        <span>
          <b>{d.nome}</b>{d.empresa && ` · ${d.empresa}`} · {d.cidade}
        </span>
      </figcaption>
    </figure>
  );
}

// Card de preço, cartão de crédito. O texto não muda enquanto abre (pedido do
// dono): o estado aparece no giro, no apagado e no aria-busy.
function BotaoCartao({ abrindo, onAbrir }: { abrindo: boolean; onAbrir: () => void }) {
  return (
    <button type="button" className={`${styles.cta} ${styles.ctaPagar}`} onClick={onAbrir} disabled={abrindo} aria-busy={abrindo}>
      {abrindo && <span className={styles.giro} aria-hidden />}
      Quero no cartão de crédito
    </button>
  );
}

// Topo, hero e fecho: âncora de verdade, funciona antes do JavaScript carregar. Depois da
// hidratação o clique rola suave e registra o evento.
function BotaoPreco({ onIr, compacto = false }: { onIr: () => void; compacto?: boolean }) {
  return (
    <a
      href="#preco"
      className={compacto ? `${styles.cta} ${styles.ctaTopo}` : styles.cta}
      onClick={(e) => { e.preventDefault(); onIr(); }}
    >
      {CTA}
    </a>
  );
}

export default function Landing() {
  const router = useRouter();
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

  // Rola até o título do preço. A folga para o topo fixo é o scroll-margin-top da
  // seção (Landing.module.css), a mesma que vale para quem chega por /#preco.
  function irParaOferta() {
    const calmo = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('preco')?.scrollIntoView({ behavior: calmo ? 'auto' : 'smooth', block: 'start' });
  }

  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [maisFeedbacks, setMaisFeedbacks] = useState(false);

  // Pix automático (modal, sem sair da LP). `pixOrigem` é o botão que abriu
  // (oferta, url ou retomada); null = fechado.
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

  // Um evento por marco (play / metade / fim). Sem a trava, o 'timeupdate'
  // dispararia 'metade' umas 4× por segundo até o vídeo acabar.
  const vslMarcos = useRef(new Set<string>());
  function vslMarco(acao: string) {
    if (vslMarcos.current.has(acao)) return;
    vslMarcos.current.add(acao);
    trackEvent('vsl', { acao });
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
      // Foco de volta no botão que abriu.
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

      {/* 1. TOPO */}
      <header className={styles.topo}>
        <div className={styles.topoLinha}>
          <span className={styles.nome}>Solar<span>Doc</span></span>
          <a href="/auth" className={styles.entrar}>Entrar</a>
          <BotaoPreco compacto onIr={() => scrollToPlans('topo')} />
        </div>
      </header>

      <main>
        {/* 2. PRIMEIRA TELA */}
        <section className={styles.hero}>
          <div className={styles.largura}>
            <p className={styles.selo}>Pra integrador solar com CNPJ</p>
            <h1 className={styles.h1}>
              Você paga o CRM inteiro. <span>E só usa a proposta.</span>
            </h1>
            {/* Maior imagem da primeira tela: sem lazy. width/height reservam o espaço. */}
            <picture className={styles.mockup}>
              <source media="(max-width: 640px)" srcSet="/tela/mockup-plataforma-720.webp" />
              <img
                src="/tela/mockup-plataforma-1200.webp"
                alt="Plataforma SolarDoc no notebook, no tablet e no celular, com a proposta de energia solar com a sua marca."
                width={1200}
                height={750}
                fetchPriority="high"
                decoding="async"
              />
            </picture>
            <p className={styles.sub}>
              {"Proposta clara, com a sua marca, pronta na hora pelo celular — com o retorno escrito em número no topo, direto no WhatsApp do cliente. Você promete 'mando ainda hoje' e manda hoje."}
            </p>
            <p className={styles.ancora}>
              <s className={styles.riscado}>R$ 150 a R$ 300/mês</s>{' '}
              <span className={styles.ancoraNova}>
                <span className={styles.seta}>→</span> <b>R$ 67/mês aqui</b>
              </span>
            </p>
            <BotaoPreco onIr={() => scrollToPlans('hero')} />
            <p className={styles.micro}>
              Acesso liberado na hora · Garantia de 7 dias · Cancele quando quiser · Documentos ilimitados
            </p>
            <ul className={styles.numeros}>
              {NUMEROS.map((x) => (
                <li key={x.n}>
                  <b>{x.n}</b> <span>{x.rotulo}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* 3. VÍDEO: controles nativos, sem tocar sozinho. Antes do play o navegador
            baixa a capa e o cabeçalho do arquivo, não o vídeo. */}
        <section className={styles.bloco}>
          <div className={styles.largura}>
            <h2 className={styles.h2} id="video-titulo">
              Veja funcionando: da conta de luz à proposta em menos de 1 minuto
            </h2>
            <video
              className={styles.video}
              src={VSL.src}
              poster={VSL.poster}
              width={720}
              height={1280}
              controls
              playsInline
              preload="metadata"
              aria-labelledby="video-titulo"
              onPlay={() => vslMarco('play')}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (v.duration && v.currentTime / v.duration >= 0.5) vslMarco('metade');
              }}
              onEnded={() => vslMarco('fim')}
            />
            <p className={styles.nota}>
              Escaneia a conta, gera com a sua marca, manda no WhatsApp. Sem Word, sem planilha.
            </p>
          </div>
        </section>

        {/* 4. EXEMPLO DA PROPOSTA */}
        <section className={styles.bloco}>
          <div className={styles.largura}>
            <h2 className={styles.h2}>É isso que chega pro seu cliente</h2>
            <div className={styles.folha}>
              <p className={styles.folhaTopo}>SUA EMPRESA SOLAR · Análise financeira</p>
              <table className={styles.folhaTabela}>
                <tbody>
                  {EXEMPLO.map((x) => (
                    <tr key={x.rotulo}>
                      <th scope="row">{x.rotulo}</th>
                      <td>{x.valor}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className={styles.folhaPe}>
                Exemplo com dados fictícios. Número escrito no topo — seu cliente lê, não interpreta gráfico.
              </p>
            </div>
          </div>
        </section>

        {/* 5. COMPARAÇÃO */}
        <section className={styles.bloco}>
          <div className={styles.largura}>
            <h2 className={styles.h2}>O que você paga hoje, e o que você usa</h2>
            <div className={styles.comparar}>
              <div className={`${styles.card} ${styles.compararHoje}`}>
                <h3 className={styles.h3}>Na plataforma atual</h3>
                <ul>
                  <li>R$ 150 a R$ 300 por mês*</li>
                  <li>Retorno escondido em gráfico</li>
                  <li>Contrato e procuração à parte ou no plano caro</li>
                  <li>Medo de trocar no meio da venda</li>
                </ul>
              </div>
              <div className={`${styles.card} ${styles.compararAqui}`}>
                <h3 className={styles.h3}>No SolarDoc</h3>
                <ul>
                  <li><b>R$ 67 por mês</b></li>
                  <li>Número escrito em cima: hoje, depois e retorno</li>
                  <li>Contrato, procuração e recibo inclusos</li>
                  <li>Testa nas duas, com 7 dias de garantia</li>
                </ul>
              </div>
            </div>
            <p className={styles.nota}>
              *Faixa estimada pela SolarDoc. Os fornecedores não publicam preço; consulte o de cada um.
            </p>
          </div>
        </section>

        {/* 6. TRÊS PASSOS */}
        <section className={styles.bloco}>
          <div className={styles.largura}>
            <h2 className={styles.h2}>Em 3 passos, com o cliente na sua frente</h2>
            <ol className={styles.trio}>
              {PASSOS.map((p, i) => (
                <li key={p.titulo} className={styles.card}>
                  <span className={styles.passoNumero} aria-hidden>{i + 1}</span>
                  <h3 className={styles.h3}>{p.titulo}</h3>
                  <p>{p.texto}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* 7. DEPOIMENTOS: 4 na tela e os outros 7 no botão (ordem do dono, 30/12/2026) */}
        <section className={styles.bloco}>
          <div className={styles.largura}>
            <h2 className={styles.h2}>Quem já pagava caro em outra plataforma explica melhor</h2>
            <div className={styles.depoGrade}>
              {DEPOIMENTOS_NA_TELA.map(({ nome, curto }) => {
                const d = DEPOIMENTOS.find((x) => x.liberado && x.nome === nome);
                return d ? <CartaoDepoimento key={nome} d={d} fala={curto ?? d.texto} /> : null;
              })}
            </div>
            <div id="mais-feedbacks" className={styles.depoGrade} tabIndex={-1}>
              {maisFeedbacks && DEPOIMENTOS_DO_BOTAO.map((d) => <CartaoDepoimento key={d.nome} d={d} fala={d.texto} />)}
            </div>
            {!maisFeedbacks && (
              <button type="button" className={styles.verMais} aria-expanded={false} aria-controls="mais-feedbacks"
                onClick={() => {
                  setMaisFeedbacks(true);
                  // O botão some: o foco segue para os depoimentos que abriram.
                  requestAnimationFrame(() => document.getElementById('mais-feedbacks')?.focus({ preventScroll: true }));
                }}>
                Ver mais feedbacks
              </button>
            )}
          </div>
        </section>

        {/* 8. FUNDADORES */}
        <section className={styles.bloco}>
          <div className={styles.largura}>
            <h2 className={styles.h2}>Feito por dois integradores, pra proposta que eles mesmos mandam</h2>
            <p className={styles.texto}>
              A gente é o <b>Thiago e o Diego</b>, irmãos, do Triângulo Mineiro. O SolarDoc nasceu de um
              problema nosso: <b>a venda esfriava esperando papel</b>. Montamos pra usar nas nossas
              vendas — depois abrimos pros outros integradores.
            </p>
          </div>
        </section>

        {/* 9. PREÇO. Dois ids de propósito: #preco é o destino dos botões; #planos é
            usado por login, cadastro, cobrança e pela medição 'section' { precos }. */}
        <section id="preco" className={`${styles.bloco} ${styles.preco}`}>
          <div className={styles.largura}>
            <h2 className={styles.h2}>Um plano. Sem pegadinha.</h2>
            <div id="planos" className={styles.oferta}>
              <p className={styles.ofertaMercado}>
                Software de proposta solar no mercado: <s className={styles.riscado}>R$ 150 a R$ 300/mês*</s>
              </p>
              <p className={styles.ofertaPreco}>R$ 67<small>/mês</small></p>
              <p className={styles.ofertaDia}>
                R$ 2,23 por dia — menos que o combustível de uma visita. Cartão ou Pix · sem fidelidade
              </p>
              <ul className={styles.ofertaLista}>
                {INCLUSO.map((x) => (
                  <li key={x}><span aria-hidden>✓</span>{x}</li>
                ))}
              </ul>
              <BotaoCartao abrindo={checkoutLoading} onAbrir={() => goToCheckout('oferta')} />
              <button type="button" className={`${styles.cta} ${styles.ctaPagar}`} onClick={() => abrirPix('oferta')}>
                Quero no Pix
              </button>
              <p className={styles.micro}>
                Garantia de 7 dias: não serviu, devolvemos o valor integral, sem perguntas.
              </p>
            </div>
            <p className={styles.texto}>
              <b>Não precisa cancelar a sua.</b> Assina, pega a próxima proposta que cair na sua mão e faz
              nas duas. Se a nossa não ficar mais fácil do seu cliente entender, o dinheiro volta.
            </p>
          </div>
        </section>

        {/* 10. FAQ: as perguntas moram em ./faq.ts, que também gera o FAQPage dos
            dados estruturados (app/page.tsx). */}
        <section className={styles.bloco}>
          <div className={styles.largura}>
            <h2 className={styles.h2}>Tira a dúvida. Depois assina.</h2>
            <div className={styles.faq}>
              {FAQ.map((f) => (
                <details key={f.pergunta}>
                  <summary>{f.pergunta}</summary>
                  <p>{f.resposta}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* 11. FECHO */}
        <section className={`${styles.bloco} ${styles.fecho}`}>
          <div className={styles.largura}>
            <h2 className={styles.h2}>
              Faz a próxima proposta aqui. Se não ficar melhor em 7 dias, o dinheiro volta.
            </h2>
            <BotaoPreco onIr={() => scrollToPlans('final')} />
            <p className={styles.micro}>
              R$ 67/mês · acesso na hora · garantia de 7 dias · cancele quando quiser
            </p>
          </div>
        </section>
      </main>

      {/* O HTML sai do build com o ano do build; na virada do ano o navegador calcula outro. */}
      <footer className={styles.rodape} suppressHydrationWarning>
        <strong>SolarDoc Pro</strong> · Gerador de proposta solar · {new Date().getFullYear()}
      </footer>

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
