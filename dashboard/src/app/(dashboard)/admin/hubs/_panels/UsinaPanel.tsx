'use client';

// ─────────────────────────────────────────────────────────────────────────────
// Usina (hub "Produtos"): cartão de atalho para a fábrica de ofertas.
// A Usina é um app separado, no subdomínio usina.solardoc.app, com login próprio.
// De propósito ela NÃO roda dentro de solardoc.app: o cookie solardoc_token (sem
// HttpOnly) ficaria visível ao JS do app. Aqui só há o link: /usina redireciona
// (vercel.json) para o subdomínio, e nenhum dado do app entra no painel.
// ─────────────────────────────────────────────────────────────────────────────
import { Factory } from 'lucide-react';
import styles from '../../admin.module.css';
import n from '../navegacao.module.css';
import u from './UsinaPanel.module.css';

export default function UsinaPanel() {
  return (
    <div className={`${styles.card} ${n.vazio}`}>
      <span className={n.vazioIcone} aria-hidden="true"><Factory size={22} strokeWidth={1.75} /></span>
      <h2 className={n.vazioTitulo}>Usina</h2>
      <p className={n.vazioTexto}>Fábrica de ofertas.</p>
      <p style={{ marginTop: 16 }}>
        <a className={u.abrir} href="/usina">Abrir a Usina</a>
      </p>
    </div>
  );
}
