'use client';

import { useEffect, type ReactNode } from 'react';
import type { OrigemPacote } from '@/lib/loja/pacote';
import { abrirPacote, marcarVisto, usePacote } from '@/lib/loja/usePacote';
import { textoComprar, textoDaPrateleira } from '@/lib/loja/pacoteTextos';
import { LinhaPreco, ListaDoPacote, SeloPacote } from './PacotePecas';
import s from './Pacote.module.css';

/** "Off-Grid" não quebra no hífen. */
const semQuebra = (t: string) => t.split(/(\S+-\S+)/).map((p, i) => (i % 2 ? <span key={i} className={s.junto}>{p}</span> : p));

/**
 * O pacote dentro da página: cadeado, loja, página de venda e Off-grid. Mostra sempre o `up`. Sem oferta, não ocupa lugar.
 * O botão vai direto ao pagamento, porque a lista, o preço e a condição já estão aqui.
 */
export default function PacotePrateleira({ origem, ferramenta, principal = false, children }: {
  origem: Exclude<OrigemPacote, 'card'>;
  /** Nome de tela da ferramenta de que a página trata. Vazio na loja. */
  ferramenta?: string;
  /** É o título da tela (cadeado). */
  principal?: boolean;
  /** Links de apoio embaixo do botão. */
  children?: ReactNode;
}) {
  const { oferta } = usePacote();
  const temOferta = !!oferta;
  useEffect(() => { if (temOferta) void marcarVisto(origem); }, [temOferta, origem]);

  if (!oferta) return null;
  const { titulo, apoio } = textoDaPrateleira(oferta, ferramenta);
  const Titulo = principal ? 'h1' : 'h2';
  const id = `pacote-${origem}`;
  return (
    <section className={s.prateleiraCaixa} aria-labelledby={id}>
      <div className={s.prateleira}>
        <div className={s.prateleiraVenda}>
          <SeloPacote />
          <Titulo id={id} className={s.titulo}>{semQuebra(titulo)}</Titulo>
          <p className={s.apoio}>{apoio}</p>
          <LinhaPreco oferta={oferta} />
          <div className={s.acoes}>
            <button type="button" className={`${s.btn} ${s.btnComprar}`} onClick={() => abrirPacote(origem, 'pix')}>
              {textoComprar(oferta)}
            </button>
            {children}
          </div>
        </div>
        <ListaDoPacote oferta={oferta} />
      </div>
    </section>
  );
}
