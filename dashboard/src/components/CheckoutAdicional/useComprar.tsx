'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { useCheckoutPix } from '@/components/CheckoutPix/useCheckoutPix';
import { ehAdicional, type ItemAdicional } from '@/lib/loja/adicionais';
import { recarregarPacote, useVendaDaLoja } from '@/lib/loja/usePacote';
import CheckoutAdicional from './CheckoutAdicional';

/**
 * O botão de compra da loja, nos dois mundos:
 * - venda por mês aberta para a conta: as 4 ferramentas (e o pacote mensal) abrem o checkout do adicional, cartão ou Pix;
 * - fechada, ou produto fora dos 4: o checkout Pix de compra única, como sempre.
 *
 * O pacote de ferramentas (Pix único) não passa por aqui: ver `abrirPacote`, em lib/loja/usePacote.
 *
 *   const { abrir, modal } = useComprar();
 *   <button onClick={() => abrir('inventario')}>...</button>
 *   {modal}
 */
export function useComprar(onConfirmado?: (produto: string) => void): { abrir: (produto: string) => void; modal: ReactNode } {
  const { mensal, pacote } = useVendaDaLoja();
  const comPacote = pacote.ligado;
  const confirmado = useCallback((id: string) => {
    onConfirmado?.(id);
    // Comprou uma avulsa: a lista, a soma e o preço do pacote mudam no servidor.
    if (comPacote) void recarregarPacote();
  }, [onConfirmado, comPacote]);
  const pix = useCheckoutPix(confirmado);
  const abrirPix = pix.abrir;
  const [item, setItem] = useState<ItemAdicional | null>(null);

  const abrir = useCallback((id: string) => {
    if (mensal && (id === 'pacote' || ehAdicional(id))) setItem(id);
    else abrirPix(id);
  }, [mensal, abrirPix]);

  const modal = item
    ? <CheckoutAdicional key={item} item={item} onFechar={() => setItem(null)} onConfirmado={confirmado} />
    : pix.modal;
  return { abrir, modal };
}
