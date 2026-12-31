'use client';

// ───────────────────────────────────────────────────────────────────────────
// Fichas na Mão no hub "Produtos" (08/12/2026), no lugar da Domina IA.
// Fichas escolares vendidas em Portugal, em euro, pela Hotmart. Cinco sub-abas com o
// mesmo período: Visão geral (/admin/fichas/resumo), Público (/publico, dados do Meta), Funil (/funil), Vendas (/vendas)
// e Acessos (/acessos, quem já entrou no app).
// Acima delas, uma linha discreta: é Portugal, é euro, e a hora de Lisboa ao lado da de Brasília.
// ───────────────────────────────────────────────────────────────────────────
import { useSyncExternalStore } from 'react';
import PT from 'country-flag-icons/react/3x2/PT';
import s from './FichasPanel.module.css';
import SubAbas, { type SubAba } from './SubAbas';
import { FichasProvider } from './FichasContexto';
import FichasVisaoPanel from './FichasVisaoPanel';
import FichasPublicoPanel from './FichasPublicoPanel';
import FichasFunilPanel from './FichasFunilPanel';
import FichasVendasPanel from './FichasVendasPanel';
import FichasAcessosPanel from './FichasAcessosPanel';
import { fmtHora } from './fichasDados';

const ABAS: SubAba[] = [
  { key: 'visao',  label: 'Visão geral', Comp: FichasVisaoPanel },
  { key: 'publico', label: 'Público',    Comp: FichasPublicoPanel },
  { key: 'funil',  label: 'Funil',       Comp: FichasFunilPanel },
  { key: 'vendas', label: 'Vendas',      Comp: FichasVendasPanel },
  { key: 'acessos', label: 'Acessos',    Comp: FichasAcessosPanel },
];

// Relógio: muda a cada 30 s. No servidor não há hora (evita diferença na hidratação).
const PASSO = 30_000;
const assinar = (avisar: () => void) => { const id = window.setInterval(avisar, PASSO); return () => window.clearInterval(id); };
const useAgora = () => useSyncExternalStore(assinar, () => Math.floor(Date.now() / PASSO) * PASSO, () => 0);

function Portugal() {
  const agora = useAgora();
  const iso = agora ? new Date(agora).toISOString() : '';
  return (
    <div className={s.pais}>
      <span className={s.paisNome}>
        <PT className={s.bandeira} aria-hidden="true" />
        Portugal <span className={s.paisSep} aria-hidden="true">·</span> vendas em euro na Hotmart
      </span>
      {iso && (
        <span className={s.relogios}>
          <span>Lisboa <b>{fmtHora(iso, 'lx')}</b></span>
          <span>Brasília <b>{fmtHora(iso)}</b></span>
        </span>
      )}
    </div>
  );
}

export default function FichasProdutoPanel() {
  return (
    <FichasProvider>
      <div className={s.raiz}>
        <Portugal />
        <SubAbas abas={ABAS} />
      </div>
    </FichasProvider>
  );
}
