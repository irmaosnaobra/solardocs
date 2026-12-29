'use client';

import { useState } from 'react';
import { comoInstalarManual, type EstadoPwa } from '@/hooks/usePwaInstall';
import { registrarInstalacao } from '@/hooks/useRegistrarInstalacao';
import { TEXTO_PACOTE } from '@/lib/loja/pacoteTextos';
import Marca from './Marca';
import styles from './PrimeirosPassos.module.css';

/**
 * O passo "Instale o app no celular". Onde o navegador instala por botão, o botão instala; onde não instala (iPhone),
 * ele mostra o caminho escrito para aquele aparelho.
 */
export default function PassoApp({ pwa, feito, atual }: { pwa: EstadoPwa; feito: boolean; atual: boolean }) {
  const [comoAberto, setComoAberto] = useState(false);
  const t = TEXTO_PACOTE.app;

  const aoTocar = async () => {
    if (!pwa.podeInstalarDireto) { setComoAberto(true); return; }
    if (await pwa.instalar()) void registrarInstalacao();
  };

  return (
    <li className={styles.passo}>
      <Marca feito={feito} atual={atual} />
      <div className={styles.corpo}>
        <h3 className={styles.passoTitulo}>{t.titulo}</h3>
        <p className={styles.porque}>{t.apoio}</p>
        {feito && <p className={styles.feito}>{t.feito}</p>}
        {!feito && (
          <>
            <div role="status">
              {comoAberto && !pwa.podeInstalarDireto && <p className={styles.comoApp}>{comoInstalarManual(pwa.plataforma)}</p>}
            </div>
            {(!comoAberto || pwa.podeInstalarDireto) && (
              <button type="button" className={`${atual ? styles.btn : styles.btnSec} ${styles.btnApp}`} onClick={aoTocar}>
                {pwa.podeInstalarDireto ? t.instalar : t.comoInstalar}
              </button>
            )}
          </>
        )}
      </div>
    </li>
  );
}
