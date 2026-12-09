'use client';

// Peças comuns das sub-abas do Fichas na Mão: o topo (período, Atualizar, avisos),
// o cartão de número, o título com (?), o selo do status e o gráfico por dia.
import { useSyncExternalStore, type ReactNode } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts';
import InfoHint from '@/components/InfoHint/InfoHint';
import admin from '../../admin.module.css';
import s from './FichasPanel.module.css';
import { PERIODOS, STATUS, diaCurto, fmtHora, intervalo } from './fichasDados';
import { usePeriodoFichas } from './FichasContexto';
import type { CabecalhoFichas, StatusItemFichas } from './hubFichas.types';

// Barras dos gráficos: a tinta azul do Fichas na Mão (11,6:1 no branco).
export const COR_BARRA = '#1E3A5F';

/** Período, Atualizar, de quando a quando e os avisos (carregando, erro, conta cortada). */
type Cab = Omit<CabecalhoFichas, 'truncado'> & { truncado?: boolean };
/** `erroTitulo` troca o "Não consegui ler…" por uma frase própria da sub-aba. */
export function Topo({ cab, carregando, erro, oque, erroTitulo }: { cab: Cab | null; carregando: boolean; erro: string; oque: string; erroTitulo?: string }) {
  const { periodo, trocarPeriodo, atualizar } = usePeriodoFichas();
  return (
    <>
      <div className={s.topo}>
        <div className={s.periodos} role="group" aria-label="Período">
          {PERIODOS.map((x) => (
            <button key={x.k} type="button" aria-pressed={periodo === x.k}
              className={periodo === x.k ? admin.periodActive : admin.periodBtn} onClick={() => trocarPeriodo(x.k)}>
              {x.label}
            </button>
          ))}
        </div>
        <button type="button" className={`${admin.periodBtn} ${s.atualizar}`} disabled={carregando} onClick={atualizar}>
          {carregando ? 'Atualizando…' : 'Atualizar'}
        </button>
      </div>
      <p className={s.linhaTempo} aria-live="polite">
        {cab && <span>{intervalo(cab)}</span>}
        {cab?.atualizadoEm && <span>Atualizado às {fmtHora(cab.atualizadoEm)} de Brasília</span>}
      </p>

      {erro && (
        <div className={`${s.aviso} ${s.avisoRuim}`} role="alert">
          <strong>{erroTitulo ?? `Não consegui ler ${oque}.`}</strong>
          <span>{erro}</span>
        </div>
      )}
      {!cab && !erro && carregando && <div className={`${s.bloco} ${s.carregando}`} aria-busy="true">Carregando {oque}…</div>}
      {cab?.truncado && (
        <div className={s.aviso} role="status">
          <strong>Este período tem mais vendas do que o painel lê de uma vez.</strong>
          <span>Os números podem estar incompletos. Escolha um período menor.</span>
        </div>
      )}
    </>
  );
}

export function Titulo({ children, dica, id }: { children: ReactNode; dica?: ReactNode; id?: string }) {
  return (
    <h3 className={s.blocoTitulo} id={id}>
      {children}
      {dica && <InfoHint>{dica}</InfoHint>}
    </h3>
  );
}

type Tom = 'compra' | 'atencao' | 'ruim' | 'marca';
export function Numero({ rotulo, valor, sub, tom, largo }: { rotulo: string; valor: string; sub?: ReactNode; tom?: Tom; largo?: boolean }) {
  return (
    <div className={`${s.numero} ${tom ? s[`tom_${tom}`] : ''} ${largo ? s.numeroLargo : ''}`}>
      <div className={s.numeroRotulo}>{rotulo}</div>
      <div className={s.numeroValor}>{valor}</div>
      {sub && <div className={s.numeroSub}>{sub}</div>}
    </div>
  );
}

export function Selo({ status }: { status: StatusItemFichas }) {
  const x = STATUS[status] ?? { label: status, tom: 'neutro' as const };
  return <span className={`${s.selo} ${s[`selo_${x.tom}`]}`}>{x.label}</span>;
}

/** Frase curta no lugar do bloco quando não há o que mostrar. */
export function Vazio({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className={`${s.bloco} ${s.vazio}`}>
      <strong>{titulo}</strong>
      {children && <span>{children}</span>}
    </div>
  );
}

// Celular: o gráfico encolhe o eixo. Lido sem pintar diferente do servidor.
const ESTREITO = '(max-width: 760px)';
function useEstreito(): boolean {
  return useSyncExternalStore(
    (avisar) => { const m = window.matchMedia(ESTREITO); m.addEventListener('change', avisar); return () => m.removeEventListener('change', avisar); },
    () => window.matchMedia(ESTREITO).matches,
    () => false,
  );
}

type Ponto = { dia: string; valor: number };
export function GraficoDias({ pontos, fmt, nome }: { pontos: Ponto[]; fmt: (n: number) => string; nome: string }) {
  const estreito = useEstreito();
  const dados = pontos.map((p) => ({ ...p, rotulo: diaCurto(p.dia) }));
  const total = pontos.reduce((t, p) => t + p.valor, 0);
  const inteiro = (v: number) => fmt(v).replace(/,00(?=\D|$)/, '');
  return (
    <figure className={s.figura}>
      <ResponsiveContainer width="100%" height={estreito ? 180 : 220}>
        <BarChart data={dados} margin={{ top: 12, right: 4, left: estreito ? -10 : 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--color-border)" vertical={false} />
          <XAxis dataKey="rotulo" tick={{ fontSize: 11, fill: 'var(--color-text-muted)' }} tickLine={false}
            axisLine={{ stroke: 'var(--color-border-strong)' }} interval={estreito && dados.length > 8 ? 'preserveStartEnd' : 0} minTickGap={4} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--color-text-muted)' }} tickLine={false} axisLine={false}
            width={56} tickFormatter={inteiro} />
          <Tooltip cursor={{ fill: 'var(--color-surface-2)' }} content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const p = payload[0].payload as Ponto & { rotulo: string };
            return <div className={s.dica}><b>{p.rotulo}</b><span>{nome}: {fmt(p.valor)}</span></div>;
          }} />
          <Bar dataKey="valor" fill={COR_BARRA} radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
      <figcaption className={s.legenda}>{nome} por dia. Total no período: {fmt(total)}.</figcaption>
    </figure>
  );
}

/** Trilho com a barra proporcional (0 a 1). */
export function Barra({ f, tom }: { f: number; tom?: 'compra' | 'saida' }) {
  const w = Math.max(0, Math.min(1, Number.isFinite(f) ? f : 0));
  return (
    <div className={s.trilho} aria-hidden="true">
      <span className={tom ? s[`barra_${tom}`] : ''} style={{ width: `${w > 0 ? Math.max(1.5, w * 100) : 0}%` }} />
    </div>
  );
}
