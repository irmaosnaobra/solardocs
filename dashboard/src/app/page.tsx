import type { Metadata, Viewport } from 'next';
import Landing from '@/components/Landing/Landing';

export const metadata: Metadata = {
  title: 'SolarDoc Pro: Contratos solares na palma da mão',
  description:
    'O app que fecha sua venda solar: contrato, proposta e procuração em minutos. Pra integrador com CNPJ. Garantia de 7 dias.',
  // Só na home, nunca no layout: canonical no layout vale para toda rota do app
  // e mandaria o Google tratar cada página como cópia desta.
  alternates: { canonical: 'https://solardoc.app' },
  openGraph: {
    title: 'SolarDoc Pro: O documento que fecha sua venda solar',
    description:
      'Contrato, proposta e procuração na palma da mão. Sem advogado. Sem Word. Garantia de 7 dias.',
    type: 'website',
    url: 'https://solardoc.app',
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

export default function Home() {
  return <Landing />;
}
