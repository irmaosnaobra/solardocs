// ─────────────────────────────────────────────────────────────────────────────
// RESUMO DO DIA — reuniões separadas por ORIGEM. Só funções puras (sem banco),
// para o teste não precisar de Supabase. A leitura fica em resumoDoDia.ts.
//
// A classificação é a do próprio painel de leads por origem: `etiquetaDeLead`.
// Organic = veio pela DM do Instagram; Bio = link fixo da bio (src=bio).
// ─────────────────────────────────────────────────────────────────────────────
import { etiquetaDeLead } from '../agenda/origemEtiqueta';

export interface LinhaAgendamento { created_by: unknown; src: unknown; observacao?: unknown }
export interface LinhaNota1 { origem: unknown }

export interface Canais { trafego: number; bio: number; dm: number }
export interface ReunioesPorOrigem {
  total: number;
  eletroposto: Canais;
  solar: Canais;
  /** Qualquer etiqueta fora das 6 (prospecção, manual, import, indicado, lote...). */
  outros: number;
  /** Quem saiu sem marcar (viraram ligação): NÃO é reunião marcada, fica fora do total e dos canais. */
  saiu: { eletroposto: number; solar: number };
}
export interface Nota1PorOrigem { total: number; dm: number; demais: number }

/** Valor de `eletroposto_nota1.origem` gravado pelo robô da DM do Instagram (ORIGEM_IG). */
const NOTA1_ORIGEM_DM = 'instagram_dm';

const num = (n: number) => n.toLocaleString('pt-BR');
const canaisVazios = (): Canais => ({ trafego: 0, bio: 0, dm: 0 });

/** Origem do card de EP que saiu sem marcar (criada em outro PR; aqui só a string). */
const ORIGEM_SAIU_EP = 'saiu_eletroposto';
/** Solar: o card é `lp_solar` e a 1ª linha da observação traz a marca (ver MARCA_SAIU em agenda/solarRota.ts). */
const MARCA_SAIU_SOLAR = 'SAIU SEM MARCAR';
const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
function saiuSemMarcar(l: LinhaAgendamento): 'eletroposto' | 'solar' | null {
  const cb = norm(l.created_by);
  if (cb === ORIGEM_SAIU_EP) return 'eletroposto';
  if (cb === 'lp_solar' && String(l.observacao ?? '').split('\n')[0].toUpperCase().includes(MARCA_SAIU_SOLAR)) return 'solar';
  return null;
}

export function classificarReunioes(linhas: LinhaAgendamento[]): ReunioesPorOrigem {
  const r: ReunioesPorOrigem = { total: 0, eletroposto: canaisVazios(), solar: canaisVazios(), outros: 0, saiu: { eletroposto: 0, solar: 0 } };
  const nenhum = new Set<string>();
  for (const l of linhas) {
    const saiu = saiuSemMarcar(l);
    if (saiu) { r.saiu[saiu] += 1; continue; }
    r.total += 1;
    switch (etiquetaDeLead(l.created_by, l.src, nenhum)) {
      case 'EP Tráfego':    r.eletroposto.trafego += 1; break;
      case 'EP Bio':        r.eletroposto.bio += 1; break;
      case 'EP Organic':    r.eletroposto.dm += 1; break;
      case 'Solar Tráfego': r.solar.trafego += 1; break;
      case 'Solar Bio':     r.solar.bio += 1; break;
      case 'Solar Organic': r.solar.dm += 1; break;
      default:              r.outros += 1;
    }
  }
  return r;
}

/**
 * NOTA 1 por origem. `eletroposto_nota1` só guarda `origem` (lp_eletroposto,
 * instagram_dm, agenda_sem_resposta...) e a rota /nota1 não grava o `src` da
 * página. Então só a DM se separa; tráfego e bio ficam juntos em "demais".
 */
export function classificarNota1(linhas: LinhaNota1[]): Nota1PorOrigem {
  let dm = 0;
  for (const l of linhas) {
    if (String(l.origem ?? '').trim().toLowerCase() === NOTA1_ORIGEM_DM) dm += 1;
  }
  return { total: linhas.length, dm, demais: linhas.length - dm };
}

const linhaCanais = (nome: string, c: Canais) =>
  `${nome}: tráfego ${num(c.trafego)} · bio ${num(c.bio)} · DM ${num(c.dm)}`;

export function formatarReunioes(r: ReunioesPorOrigem): string[] {
  const L = [
    `*REUNIÕES MARCADAS HOJE:* ${num(r.total)}`,
    linhaCanais('Eletroposto', r.eletroposto),
    linhaCanais('Solar', r.solar),
  ];
  if (r.outros > 0) L.push(`Outros: ${num(r.outros)}`);
  if (r.saiu.eletroposto + r.saiu.solar > 0) {
    L.push(`Saíram sem marcar (viraram ligação): Eletroposto ${num(r.saiu.eletroposto)} · Solar ${num(r.saiu.solar)}`);
  }
  return L;
}

export function formatarNota1(n: Nota1PorOrigem): string {
  return `Eletroposto nota 1 (sem local): ${num(n.total)} · DM ${num(n.dm)} · tráfego e bio ${num(n.demais)}`;
}
