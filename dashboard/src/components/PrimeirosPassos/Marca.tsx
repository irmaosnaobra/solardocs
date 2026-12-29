import styles from './PrimeirosPassos.module.css';

/** A bolinha do passo: verde com o certo, laranja no passo da vez, vazia nos outros. */
export default function Marca({ feito, atual }: { feito: boolean; atual: boolean }) {
  if (feito) {
    return (
      <svg className={styles.marca} width="26" height="26" viewBox="0 0 26 26" aria-hidden="true" focusable="false">
        <circle cx="13" cy="13" r="13" fill="var(--ink-green)" />
        <path d="M7.5 13.5l3.7 3.7 7.3-7.6" fill="none" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg className={styles.marca} width="26" height="26" viewBox="0 0 26 26" aria-hidden="true" focusable="false">
      <circle cx="13" cy="13" r="11.5" fill="none" stroke={atual ? 'var(--color-primary)' : 'var(--color-border-strong)'} strokeWidth="2.5" />
      {atual && <circle cx="13" cy="13" r="4.5" fill="var(--color-primary)" />}
    </svg>
  );
}
