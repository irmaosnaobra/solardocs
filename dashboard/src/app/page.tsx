import type { Metadata, Viewport } from 'next';
import Landing from '@/components/Landing/Landing';
import { FAQ, semMarcas } from '@/components/Landing/faq';

// Textos da chefe-copy (home v2, 08/12/2026).
const TITULO = 'SolarDoc: proposta solar com a sua marca, R$ 67 por mês';
const DESCRICAO =
  'Gerador de proposta solar com a sua logo, feito no celular. Mostra conta hoje, conta depois e retorno em número. R$ 67 por mês, garantia de 7 dias.';
const OG_TITULO = 'Você paga o CRM inteiro e só usa a proposta?';
const OG_DESCRICAO =
  'No SolarDoc, a proposta solar custa R$ 67 por mês, com a sua marca, feita do celular e com o número escrito em cima. Garantia de 7 dias.';
// 1200×630, desenhada a partir do bloco de números do hero (public/og/home-v2.jpg).
// Arquivo com nome novo a cada troca: WhatsApp e Facebook guardam a prévia pela URL.
const OG_IMAGEM = 'https://solardoc.app/og/home-v2.jpg';

export const metadata: Metadata = {
  title: TITULO,
  description: DESCRICAO,
  // Só na home, nunca no layout: canonical no layout vale para toda rota do app
  // e mandaria o Google tratar cada página como cópia desta.
  alternates: { canonical: 'https://solardoc.app' },
  openGraph: {
    title: OG_TITULO,
    description: OG_DESCRICAO,
    type: 'website',
    url: 'https://solardoc.app',
    siteName: 'SolarDoc',
    locale: 'pt_BR',
    images: [{ url: OG_IMAGEM, width: 1200, height: 630, alt: 'Proposta solar com o número escrito em cima: investimento, conta hoje, conta depois e retorno' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: OG_TITULO,
    description: OG_DESCRICAO,
    images: [OG_IMAGEM],
  },
};

// Zoom liberado SO' na home (funil v2, 05/12/2026). O layout trava em maximumScale 1
// pro app inteiro; aqui a LP publica deixa a pessoa ampliar o texto.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Precisa estar escrito: o viewport do page mescla com o do layout, e sem esta
  // chave o maximum-scale=1 do layout continua valendo (conferido no HTML).
  maximumScale: 5,
};

// Dados estruturados: o produto com a oferta (R$ 67 por mês) e o FAQ, este gerado
// da MESMA lista que a página mostra (components/Landing/faq.ts). Só o que está
// escrito na página entra aqui: nada de nota, avaliação ou número que ela não mostra.
const DADOS_ESTRUTURADOS = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'SoftwareApplication',
      name: 'SolarDoc',
      url: 'https://solardoc.app',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      description: DESCRICAO,
      inLanguage: 'pt-BR',
      offers: {
        '@type': 'Offer',
        price: '67.00',
        priceCurrency: 'BRL',
        url: 'https://solardoc.app/#planos',
        availability: 'https://schema.org/InStock',
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          price: '67.00',
          priceCurrency: 'BRL',
          unitCode: 'MON',
          referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'MON' },
        },
      },
    },
    {
      '@type': 'FAQPage',
      mainEntity: FAQ.map((f) => ({
        '@type': 'Question',
        name: f.pergunta,
        acceptedAnswer: { '@type': 'Answer', text: semMarcas(f.resposta) },
      })),
    },
  ],
};

export default function Home() {
  return (
    <>
      <script
        type="application/ld+json"
        // JSON montado aqui no servidor, sem nada que venha do visitante.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(DADOS_ESTRUTURADOS).replace(/</g, '\\u003c') }}
      />
      <Landing />
    </>
  );
}
