'use client';

import { useEffect, useRef } from 'react';
import Image from 'next/image';
import { Lock, Check } from 'lucide-react';
import { produtoDaLoja } from '@/lib/loja/catalogo';
import { logComprar, logProdutoVisto, type ItemCompra } from '@/utils/logProduto';
import { brl } from './util';
import VejaTambem from '@/components/Loja/VejaTambem';
import { CartaoPacote } from '@/components/Loja/Adicional';
import { avulsasAtivas, useAdicionais } from '@/lib/loja/adicionais';
import { pacoteParado } from '@/lib/loja/pacote';
import { useVendaDaLoja } from '@/lib/loja/usePacote';
import { AvisoPacoteParado } from '@/components/Pacote/PacotePecas';
import PacotePrateleira from '@/components/Pacote/PacotePrateleira';

/**
 * Página de venda curta do Off-grid. Aparece no passo 3 para quem ainda não tem o acesso (no lugar do antigo cartão
 * de cadeado) e quando o servidor responde 402 ao gerar a proposta. O texto só promete o que a ferramenta faz.
 */

const FOLHAS = [
  { src: '/off-grid/folha-1.webp', alt: 'Folha 1 da proposta: projeto com placas, inversor, baterias e autonomia', legenda: 'Projeto e autonomia' },
  { src: '/off-grid/folha-3.webp', alt: 'Folha 3 da proposta: investimento e formas de pagamento', legenda: 'Investimento e pagamento' },
  { src: '/off-grid/folha-4.webp', alt: 'Folha 4 da proposta: obras realizadas', legenda: 'Obras realizadas' },
  { src: '/off-grid/folha-proprio-3.webp', alt: 'Folha 3 da proposta com o equipamento do integrador: investimento e formas de pagamento', legenda: 'Com o seu equipamento' },
];

const LOJA = produtoDaLoja('offgrid');
const SLUG = LOJA?.slug ?? 'dimensionamento-off-grid';
const NOME = LOJA?.nome ?? 'Venda Off-Grid';

export default function OfertaAddon({
  preco, motivo, abrir,
}: {
  preco: number;
  /** Frase do servidor quando veio de um 402 ao gerar. */
  motivo?: string;
  /** Abre o checkout Pix (CPF, QR e liberação sozinha). O modal mora na página, que não desmonta quando o acesso libera. */
  abrir: (produto: string) => void;
}) {
  // Com a venda por mês aberta, o Off-grid se vende por mês e sem o "os R$ 97 voltam" (decisão de 13/11/2026).
  const { pacote, precos, mensal } = useVendaDaLoja();
  const ad = useAdicionais(mensal);
  const pacoteAtivo = ad.ativos.some((x) => x.id === 'pacote' && !x.cancelado);
  const avulso = precos.avulso;
  // O pacote de ferramentas (Pix único) vem na frente; a compra avulsa continua embaixo, com o botão discreto.
  const noPacote = !!pacote.oferta?.falta.some((i) => i.id === 'offgrid');
  const parado = pacoteParado(pacote, false);
  // Uma vez por montagem da oferta.
  const vistoRef = useRef(false);
  useEffect(() => {
    if (vistoRef.current) return;
    vistoRef.current = true;
    logProdutoVisto(SLUG);
  }, []);
  // O "Veja também" recebe o `abrir` puro: o cartão dele conta o próprio clique.
  const comprar = (id: string, item: ItemCompra) => {
    logComprar(SLUG, item, 'oferta');
    abrir(id);
  };
  return (
    <>
    <section className="og-card og-trancado og2-venda" aria-labelledby="og2-venda-t">
      <div className="og-trancado-selo"><Lock size={13} /> Acesso ao Off-grid</div>
      <h3 id="og2-venda-t">Libere o preço do kit e a proposta pronta</h3>
      {motivo && <p className="og2-venda-motivo" role="alert">{motivo}</p>}
      <p>
        Você já vê o kit e a autonomia de graça. Com o acesso, a ferramenta calcula o preço do kit com frete até o
        CEP da obra e entrega a proposta Off-grid Completa com a sua marca, pronta para mandar ao cliente.
      </p>

      <ul className="og-trancado-lista">
        <li>Preço do kit da casa com frete estimado até o CEP da obra.</li>
        <li>Opção de usar o seu próprio equipamento, com o seu custo, a sua margem e o seu preço final.</li>
        <li>Formas de pagamento da proposta: à vista, cartão, financiamento, entrada e saldo.</li>
        <li>Proposta completa, com a sua logo, a sua cor e as fotos das suas obras, em PDF e em link.</li>
        <li>Comparativo de 10 anos contra puxar rede e contra gerador a diesel.</li>
        <li>Pedido do kit direto pela ferramenta.</li>
      </ul>

      <div className="og2-folhas" aria-label="Folhas da proposta">
        {FOLHAS.map((f) => (
          <figure key={f.src}>
            <Image src={f.src} alt={f.alt} width={800} height={1130} sizes="(max-width: 620px) 45vw, 200px" />
            <figcaption>{f.legenda}</figcaption>
          </figure>
        ))}
      </div>
      <p className="og-hint">Exemplo com dados fictícios.</p>

      {noPacote && <div className="og2-pacote og2-pacoteAntes"><PacotePrateleira origem="offgrid" ferramenta={NOME} /></div>}

      {parado ? (
        <AvisoPacoteParado ferramenta={NOME} />
      ) : mensal ? (
        <>
          <div className="og-trancado-preco">
            <strong>{brl(avulso)}</strong>
            <span>por mês · acesso enquanto você paga</span>
          </div>
          <ul className="og-trancado-lista">
            <li>Cancele quando quiser e use até o fim do mês pago.</li>
            <li>7 dias de garantia.</li>
          </ul>
          <button type="button" className="og-btn og-btn-primary" onClick={() => comprar('offgrid', 'mensal')}>
            <Check size={16} /> Liberar por {brl(avulso)} por mês
          </button>
          {!ad.carregando && !pacoteAtivo && (ad.podeComprar.length === 0 || ad.podeComprar.includes('pacote')) && (
            <div className="og2-pacote">
              <CartaoPacote
                preco={precos.pacoteApp}
                avulso={avulso}
                jaPagaAvulsas={avulsasAtivas(ad.ativos).length > 0}
                onComprar={() => comprar('pacote', 'pacote')}
              />
            </div>
          )}
        </>
      ) : (
        <>
          <div className="og-trancado-preco">
            <strong>{brl(preco)}</strong>
            <span>um pagamento, sem mensalidade</span>
          </div>
          <ul className="og-trancado-lista">
            <li>{noPacote ? 'Acesso liberado quando o pagamento é confirmado' : 'Acesso liberado na hora'}, enquanto sua conta existir.</li>
            <li>{noPacote ? <>Comprando só o Off-Grid, <strong>os {brl(preco)} voltam</strong></> : <strong>Os {brl(preco)} voltam</strong>} como desconto no primeiro kit da casa.</li>
            <li>7 dias de garantia.</li>
          </ul>
          <button type="button" className={`og-btn ${noPacote ? 'og-btn-ghost' : 'og-btn-primary'}`} onClick={() => comprar('offgrid', 'produto')}>
            <Check size={16} /> Liberar o Off-grid por {brl(preco)}
          </button>
          <p className="og-hint og2-centro">Pague por Pix sem sair desta tela: o acesso libera sozinho.</p>
        </>
      )}
    </section>
    <VejaTambem atual="offgrid" onLiberar={abrir} />
    </>
  );
}
