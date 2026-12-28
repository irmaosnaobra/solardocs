// ─────────────────────────────────────────────────────────────────────────────
// RESUMO DO DIA — reuniões separadas por ORIGEM. Só funções puras (sem banco),
// para o teste não precisar de Supabase. A leitura fica em resumoDoDia.ts.
//
// A classificação é a do próprio painel de leads por origem: `etiquetaDeLead`.
// Organic = veio pela DM do Instagram; Bio = link fixo da bio (src=bio).
// ─────────────────────────────────────────────────────────────────────────────
import { etiquetaDeLead } from '../agenda/origemEtiqueta';

export interface LinhaAgendamento { created_by: unknown; src: unknown; observacao?: unknown }
export interface LinhaNota1 { origem: unknown; utm_source?: unknown; utm_medium?: unknown }

/** `google` e `site` só existem no eletroposto (quiz com src=google ou src=site) e só quando há algum. */
export interface Canais { trafego: number; bio: number; dm: number; google?: number; site?: number }
export interface ReunioesPorOrigem {
  total: number;
  eletroposto: Canais;
  solar: Canais;
  /** Qualquer etiqueta fora das 6, de EP Google e de EP Site (prospecção, manual, import, indicado, lote...). */
  outros: number;
  /** Quem saiu sem marcar (viraram ligação): NÃO é reunião marcada, fica fora do total e dos canais. */
  saiu: { eletroposto: number; solar: number };
}
export interface Nota1PorOrigem { total: number; dm: number; demais: number; google?: number; site?: number }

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
      case 'EP Google':     r.eletroposto.google = (r.eletroposto.google ?? 0) + 1; break;
      case 'EP Site':       r.eletroposto.site = (r.eletroposto.site ?? 0) + 1; break;
      case 'Solar Tráfego': r.solar.trafego += 1; break;
      case 'Solar Bio':     r.solar.bio += 1; break;
      case 'Solar Organic': r.solar.dm += 1; break;
      default:              r.outros += 1;
    }
  }
  return r;
}

/**
 * NOTA 1 por origem. `eletroposto_nota1` guarda `origem` (lp_eletroposto,
 * instagram_dm, agenda_sem_resposta...) e as UTMs; a rota /nota1 não grava o `src`
 * da página. A DM sai da `origem`, Google e Site saem das UTMs; tráfego e bio ficam
 * juntos em "demais".
 */
export function classificarNota1(linhas: LinhaNota1[]): Nota1PorOrigem {
  let dm = 0, google = 0, site = 0;
  for (const l of linhas) {
    const fonte = norm(l.utm_source);
    const midia = norm(l.utm_medium);
    if (norm(l.origem) === NOTA1_ORIGEM_DM) dm += 1;
    else if (fonte === 'google' && ['cpc', 'ppc', 'paid'].includes(midia)) google += 1;
    else if (midia === 'site' || midia === 'organico' || fonte === 'site_nexus') site += 1;
  }
  return { total: linhas.length, dm, demais: linhas.length - dm - google - site, ...(google ? { google } : {}), ...(site ? { site } : {}) };
}

const linhaCanais = (nome: string, c: Canais) =>
  `${nome}: tráfego ${num(c.trafego)} · bio ${num(c.bio)} · DM ${num(c.dm)}`
  + (c.google ? ` · Google ${num(c.google)}` : '')
  + (c.site ? ` · Site ${num(c.site)}` : '');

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
  return `Eletroposto nota 1 (sem local): ${num(n.total)} · DM ${num(n.dm)} · tráfego e bio ${num(n.demais)}`
    + (n.google ? ` · Google ${num(n.google)}` : '')
    + (n.site ? ` · Site ${num(n.site)}` : '');
}
