'use client';

import { useEffect } from 'react';
import Cookies from 'js-cookie';
import api from '@/services/api';
import { idDoToken } from '@/lib/acessosCache';
import { recarregarPacote } from '@/lib/loja/usePacote';

/**
 * Conta ao servidor que esta conta usa o app instalado. É o que marca o passo "Instale o app" como feito e libera o card
 * do pacote. A marca no aparelho é por conta e só é gravada DEPOIS que o servidor confirma: se a rede falhar, tenta de
 * novo na próxima abertura.
 */

const CHAVE = 'sd_install_registrado:';
let voando: Promise<boolean> | null = null;

const emModoApp = () => window.matchMedia('(display-mode: standalone)').matches
  || (navigator as unknown as { standalone?: boolean }).standalone === true;

/** Devolve true quando o servidor acabou de saber. */
export function registrarInstalacao(): Promise<boolean> {
  const dono = idDoToken(Cookies.get('solardoc_token'));
  if (!dono) return Promise.resolve(false);
  try {
    if (localStorage.getItem(CHAVE + dono)) return Promise.resolve(false);
  } catch { /* armazenamento bloqueado: registra de novo, o servidor aceita repetido */ }
  voando = voando || api.post('/kit/app-instalado')
    .then(() => {
      try { localStorage.setItem(CHAVE + dono, '1'); } catch { /* segue */ }
      return true;
    })
    .catch(() => false)
    .then((novo) => { voando = null; return novo; });
  return voando;
}

/** `instalado` vem de `usePwaInstall`. `jaRegistrado`: o servidor já sabe (ou a conta ainda não respondeu). */
export function useRegistrarInstalacao(instalado: boolean, jaRegistrado = false): void {
  useEffect(() => {
    if (!instalado || jaRegistrado) return;
    void registrarInstalacao().then((novo) => {
      // Abriu pelo ícone pela primeira vez: o guia acabou, e o servidor pode liberar o card já nesta entrada. Quem
      // acabou de tocar em Instalar segue no navegador e não é interrompido.
      if (novo && emModoApp()) void recarregarPacote();
    });
  }, [instalado, jaRegistrado]);
}
