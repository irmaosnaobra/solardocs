'use client';

// ───────────────────────────────────────────────────────────────────────────
// O período do Fichas na Mão, um só para as três sub-abas: escolheu 30 dias na
// Visão geral, o Funil e as Vendas já abrem em 30 dias. Cada sub-aba lê a própria
// rota (/admin/fichas/resumo, /funil, /vendas) e a leitura fica guardada aqui, então
// trocar de sub-aba e voltar não pede de novo. Enquanto o período novo chega, a
// leitura anterior continua na tela, apagada.
// ───────────────────────────────────────────────────────────────────────────
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import api from '@/services/api';
import type { PeriodoFichas } from './hubFichas.types';

type Rota = 'resumo' | 'funil' | 'vendas' | 'publico' | 'acessos';
type Leitura = { dados: unknown; erro: string; em: number };

type Ctx = {
  periodo: PeriodoFichas;
  trocarPeriodo: (p: PeriodoFichas) => void;
  atualizar: () => void;
  versao: number;
  cache: Record<string, Leitura>;
  pedir: (chave: string, url: string) => void;
};
const Contexto = createContext<Ctx | null>(null);

function useCtx(): Ctx {
  const c = useContext(Contexto);
  if (!c) throw new Error('Leitura do Fichas na Mão fora do FichasProvider');
  return c;
}

export function FichasProvider({ children }: { children: ReactNode }) {
  // Abre em Hoje (pedido do dono, 08/12/2026: o funil do dia, como no UTMify).
  const [periodo, setPeriodo] = useState<PeriodoFichas>('hoje');
  const [versao, setVersao] = useState(0);
  const [cache, setCache] = useState<Record<string, Leitura>>({});
  const emVoo = useRef(new Set<string>());

  // O estado só muda na volta da leitura (nada de setState dentro do efeito).
  const pedir = useCallback((chave: string, url: string) => {
    if (emVoo.current.has(chave)) return;
    emVoo.current.add(chave);
    api.get(url)
      .then((res) => setCache((c) => ({ ...c, [chave]: { dados: res.data, erro: '', em: Date.now() } })))
      .catch((e) => setCache((c) => ({ ...c, [chave]: { dados: null, erro: motivoDoErro(e), em: Date.now() } })))
      .finally(() => { emVoo.current.delete(chave); });
  }, []);

  // Leitura que falhou não fica guardada: voltar ao período pede de novo.
  const trocarPeriodo = useCallback((p: PeriodoFichas) => {
    setCache((c) => Object.fromEntries(Object.entries(c).filter(([, v]) => !v.erro)));
    setPeriodo(p);
  }, []);
  const atualizar = useCallback(() => setVersao((v) => v + 1), []);

  return (
    <Contexto.Provider value={{ periodo, trocarPeriodo, atualizar, versao, cache, pedir }}>
      {children}
    </Contexto.Provider>
  );
}

/** Frase para o dono, nunca o texto cru do servidor. */
function motivoDoErro(e: unknown): string {
  const st = (e as { response?: { status?: number } })?.response?.status;
  if (st === 401 || st === 403) return 'Sua sessão expirou. Entre de novo.';
  if (!st || st >= 500) return 'Sem resposta do servidor. Tente de novo em instantes.';
  return `O servidor recusou o pedido (código ${st}). Tente de novo em instantes.`;
}

export function usePeriodoFichas() {
  const { periodo, trocarPeriodo, atualizar } = useCtx();
  return { periodo, trocarPeriodo, atualizar };
}

/**
 * Lê uma rota no período escolhido. `dados` é a leitura deste período; enquanto ela não
 * chega, `anterior` traz a última que deu certo nesta rota (para a tela não piscar).
 */
export function useLeituraFichas<T>(rota: Rota, ler: (x: unknown) => T | null, extra = '') {
  const { periodo, versao, cache, pedir } = useCtx();
  const chave = `${rota}|${periodo}|${versao}|${extra}`;
  const url = `/admin/fichas/${rota}?period=${encodeURIComponent(periodo)}${extra}`;
  const atual = cache[chave];

  useEffect(() => { if (!cache[chave]) pedir(chave, url); }, [cache, chave, url, pedir]);

  const lido = atual && !atual.erro ? ler(atual.dados) : null;
  const recusou = !!atual && !atual.erro && !lido && typeof (atual.dados as { error?: unknown } | null)?.error === 'string';
  const erro = atual ? (atual.erro || (lido ? '' : recusou
    ? 'Sem resposta do servidor. Tente de novo em instantes.'
    : 'A resposta do servidor veio num formato que o painel não conhece.')) : '';
  // Enquanto o período novo não chega: a leitura boa mais recente desta rota.
  let anterior: T | null = null;
  if (!atual) {
    let em = 0;
    for (const [k, v] of Object.entries(cache)) {
      if (v.erro || v.em <= em || !k.startsWith(`${rota}|`) || !k.endsWith(`|${extra}`)) continue;
      const x = ler(v.dados);
      if (x) { anterior = x; em = v.em; }
    }
  }

  return {
    dados: lido,
    anterior: lido ?? anterior,
    carregando: !atual,
    erro,
  };
}

/** O que outra sub-aba já leu neste período, sem pedir nada (ex.: o Funil, visto da Visão geral). */
export function useJaLidoFichas<T>(rota: Rota, ler: (x: unknown) => T | null, extra = ''): T | null {
  const { periodo, versao, cache } = useCtx();
  const atual = cache[`${rota}|${periodo}|${versao}|${extra}`];
  return atual && !atual.erro ? ler(atual.dados) : null;
}
