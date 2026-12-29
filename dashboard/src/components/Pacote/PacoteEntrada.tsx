'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { podeAbrirCard } from '@/lib/loja/pacote';
import { abrirCard, estadoAtualDoPacote, fecharPacote, usePacote, usePedidoPacote } from '@/lib/loja/usePacote';
import PacoteOferta from './PacoteOferta';

/** Deixa a tela pintar e o redirecionamento da entrada (cadastro da empresa) acontecer antes de decidir. */
const ESPERA_MS = 700;

/**
 * A casa da janela do pacote: montada uma vez no layout do app e uma vez no /inicio (que fica fora dele). Abre o card da
 * entrada quando o servidor libera e a tela permite, e desenha a janela pedida pelo cadeado, pela loja e pelas páginas.
 */
export default function PacoteEntrada({ temEmpresa, upgradeAberto = false }: { temEmpresa: boolean; upgradeAberto?: boolean }) {
  const caminho = usePathname();
  const { mostrarCard } = usePacote();
  const pedido = usePedidoPacote();
  const tela = useRef({ temEmpresa, upgradeAberto, tocado: false });

  useEffect(() => {
    tela.current.temEmpresa = temEmpresa;
    tela.current.upgradeAberto = upgradeAberto;
  }, [temEmpresa, upgradeAberto]);

  // A cada tela nova, "já mexeu num campo" volta a zero.
  useEffect(() => {
    const t = tela.current;
    t.tocado = false;
    const tocou = () => { t.tocado = true; };
    document.addEventListener('input', tocou, true);
    return () => document.removeEventListener('input', tocou, true);
  }, [caminho]);

  useEffect(() => {
    if (!mostrarCard) return;
    const espera = window.setTimeout(() => {
      const { tocado, ...resto } = tela.current;
      const pode = podeAbrirCard(estadoAtualDoPacote(), {
        ...resto,
        caminho,
        busca: window.location.search,
        formularioTocado: tocado,
        outraJanela: !!document.querySelector('[aria-modal="true"]'),
      });
      if (pode) void abrirCard();
    }, ESPERA_MS);
    return () => window.clearTimeout(espera);
  }, [caminho, mostrarCard]);

  if (!pedido) return null;
  return <PacoteOferta key={pedido.n} pedido={pedido} onFechar={fecharPacote} />;
}
