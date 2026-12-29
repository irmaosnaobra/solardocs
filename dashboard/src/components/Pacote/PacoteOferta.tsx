'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Caixa } from '@/components/CheckoutPix/CheckoutPix';
import { recarregarAcessos } from '@/hooks/useAcessos';
import { recarregarPacote, recusarPacote, type PedidoPacote } from '@/lib/loja/usePacote';
import { TEXTO_PACOTE, textoComprar, textoDoDegrau } from '@/lib/loja/pacoteTextos';
import { LinhaPreco, ListaDoPacote, SeloPacote } from './PacotePecas';
import PacoteCheckout from './PacoteCheckout';
import s from './Pacote.module.css';

/** Enquanto a janela está aberta, o aviso de instalar e o chat somem (regra no globals.css). */
const CLASSE_BODY = 'sd-pacote-aberto';

/**
 * A janela do pacote: a oferta (os três degraus têm a mesma estrutura) e o pagamento.
 *
 * Só "Não quero" conta como recusa e traz o degrau seguinte. Esc e toque fora apenas fecham, sem gastar o degrau. Por isso
 * a oferta não tem X: ele teria que ser uma coisa ou outra, e o "não" já está escrito embaixo do botão principal.
 */
export default function PacoteOferta({ pedido, onFechar }: { pedido: PedidoPacote; onFechar: () => void }) {
  const [oferta, setOferta] = useState(pedido.oferta);
  const [etapa, setEtapa] = useState(pedido.etapa);
  const [recusando, setRecusando] = useState(false);
  const caixaRef = useRef<HTMLDivElement>(null);
  /** Há um Pix gerado e ainda não confirmado. */
  const vivaRef = useRef(false);
  const abertaRef = useRef(true);

  useEffect(() => {
    abertaRef.current = true;
    document.body.classList.add(CLASSE_BODY);
    return () => { abertaRef.current = false; document.body.classList.remove(CLASSE_BODY); };
  }, []);

  // Degrau novo ou outra etapa: volta ao topo e o foco vai para a janela, que o leitor de tela anuncia pelo título.
  useEffect(() => {
    caixaRef.current?.scrollTo({ top: 0 });
    caixaRef.current?.focus({ preventScroll: true });
  }, [oferta.grau, etapa]);

  const fechar = useCallback(() => {
    if (vivaRef.current) {
      // Pode ter pago e fechado: confere mais algumas vezes, para o cadeado abrir sozinho.
      [0, 4000, 12_000].forEach((ms) => window.setTimeout(() => { recarregarAcessos(true); void recarregarPacote(); }, ms));
    }
    onFechar();
  }, [onFechar]);

  const recusar = async () => {
    if (recusando) return;
    setRecusando(true);
    const proxima = await recusarPacote(oferta.grau, pedido.origem);
    // Fechou com Esc enquanto o servidor respondia: nada a mostrar.
    if (!abertaRef.current) return;
    if (!proxima) { onFechar(); return; }
    setOferta(proxima);
    setEtapa('oferta');
    setRecusando(false);
  };

  const botaoRecusar = (
    <button type="button" className={`${s.btn} ${s.btnRecusar}`} onClick={recusar} disabled={recusando} aria-busy={recusando || undefined}>
      {TEXTO_PACOTE.recusar}
    </button>
  );

  const { titulo, apoio } = textoDoDegrau(oferta);
  return (
    <Caixa onFechar={fechar} caixaRef={caixaRef} fundoFecha={() => !vivaRef.current}>
      {etapa === 'pix' ? (
        <PacoteCheckout oferta={oferta} vivaRef={vivaRef} caixaRef={caixaRef} onFechar={fechar} recusar={botaoRecusar} />
      ) : (
        <div key={oferta.grau} className={s.card}>
          <div className={s.cabeca}>
            <SeloPacote />
            <h2 id="co-titulo" className={s.titulo}>{titulo}</h2>
            <p className={s.apoio}>{apoio}</p>
          </div>
          <ListaDoPacote oferta={oferta} />
          {/* Preso embaixo: o preço, a condição e os dois botões ficam à vista mesmo com a lista rolando. */}
          <div className={s.rodape}>
            <LinhaPreco oferta={oferta} />
            {oferta.ultima && <p className={s.ultima}>{TEXTO_PACOTE.ultima}</p>}
            <button type="button" className={`${s.btn} ${s.btnComprar}`} onClick={() => setEtapa('pix')} disabled={recusando}>
              {textoComprar(oferta)}
            </button>
            {botaoRecusar}
          </div>
        </div>
      )}
    </Caixa>
  );
}
