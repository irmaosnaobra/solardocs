// CSS do "Moderno clássico" (propostaSolar, modelo 5), separado de propostaModernoClassico.ts só pelo limite de
// linhas do lint. É o CSS do Moderno de antes de 18/11/2026, sem a parte da capa. Mexeu aqui, o HTML do modelo 5 muda.
//
// ATENÇÃO: este CSS mora dentro de um template literal. Crase em comentário de CSS fecha a string e quebra o arquivo.
import type { Palette } from '../propostaSolarBase';

/** Conteúdo do <style> do modelo 5 (sem as tags), com as cores da marca. */
export function cssModernoClassico(p: Palette): string {
  return `:root { --c1: ${p.c1}; --c2: ${p.c2}; --c3: ${p.c3}; --c-text: #1F2937; --c-muted: #6B7280; }
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
html, body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; color: var(--c-text); background: #F9FAFB; line-height: 1.5; -webkit-font-smoothing: antialiased; }
.page { max-width: 794px; margin: 0 auto; background: white; box-shadow: 0 4px 24px rgba(0,0,0,0.06); }
/* Topo com logo */
.topbar { display: flex; justify-content: space-between; align-items: center; padding: 16px 32px; border-bottom: 1px solid #F3F4F6; }
.topbar .meta { font-size: 12px; color: var(--c-muted); text-align: right; }
.topbar .meta .validade { font-weight: 700; color: var(--c1); white-space: nowrap; }
/* Hero */
.hero { background: linear-gradient(135deg, var(--c1) 0%, var(--c2) 100%); color: white; padding: 56px 40px; text-align: center; position: relative; overflow: hidden; }
.hero::before { content: ''; position: absolute; top: -50%; right: -10%; width: 400px; height: 400px; background: radial-gradient(circle, rgba(255,255,255,0.15) 0%, transparent 70%); pointer-events: none; }
.hero h1 { font-size: 30px; font-weight: 800; margin-bottom: 6px; letter-spacing: -0.5px; position: relative; }
.hero .subtitle { font-size: 15px; opacity: 0.95; margin-bottom: 32px; position: relative; }
.hero .economia { background: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.25); border-radius: 16px; padding: 22px 32px; display: inline-block; backdrop-filter: blur(10px); position: relative; }
.hero .economia-label { font-size: 11px; text-transform: uppercase; letter-spacing: 2.5px; opacity: 0.9; margin-bottom: 6px; font-weight: 600; }
.hero .economia-value { font-size: 44px; font-weight: 900; line-height: 1; letter-spacing: -1px; }
.hero .economia-period { font-size: 12px; opacity: 0.85; margin-top: 6px; }
/* Stats grid */
.stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; padding: 32px 40px; background: var(--c3); }
.stat { background: white; border-radius: 12px; padding: 18px 12px; text-align: center; border-bottom: 3px solid var(--c1); }
.stat-icon { font-size: 22px; margin-bottom: 6px; }
.stat-value { font-size: 22px; font-weight: 800; color: var(--c1); line-height: 1.1; letter-spacing: -0.5px; }
.stat-label { font-size: 10px; color: var(--c-muted); text-transform: uppercase; letter-spacing: 1px; margin-top: 4px; font-weight: 600; }
/* Section */
.section { padding: 28px 40px; }
.section + .section { border-top: 1px solid #F3F4F6; }
.section h2 { font-size: 18px; font-weight: 700; margin-bottom: 14px; color: var(--c1); display: flex; align-items: center; gap: 8px; }
/* Chart */
.chart-wrap { background: white; padding: 4px 0; border-radius: 8px; overflow: hidden; }
.chart-wrap svg { width: 100%; height: auto; display: block; }
.chart-caption { text-align: center; color: var(--c-muted); font-size: 12px; margin-top: 6px; }
.chart-caption strong { color: var(--c-text); }
/* Specs */
.specs { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
.spec { padding: 14px 16px; background: #F9FAFB; border-radius: 8px; border-left: 3px solid var(--c1); }
.spec-label { font-size: 10px; color: var(--c-muted); text-transform: uppercase; letter-spacing: 1px; font-weight: 600; }
.spec-value { font-size: 14px; font-weight: 700; margin-top: 4px; color: var(--c-text); }
.spec-endereco { grid-column: 1 / -1; }
.spec-endereco .spec-value { font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
/* Investment */
.invest-box { background: linear-gradient(135deg, var(--c3) 0%, white 100%); padding: 28px 24px; border-radius: 16px; border: 2px solid var(--c1); text-align: center; }
.invest-label { color: var(--c-muted); font-size: 12px; text-transform: uppercase; letter-spacing: 2px; font-weight: 600; }
.invest-value { font-size: 38px; font-weight: 900; color: var(--c1); margin: 6px 0; line-height: 1; letter-spacing: -1px; }
.invest-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-top: 18px; }
.invest-avista { background: linear-gradient(135deg, rgba(16,185,129,0.08), rgba(16,185,129,0.02)); border: 2px solid #10B981; border-radius: 12px; padding: 16px; text-align: center; }
.invest-avista-label { font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #059669; font-weight: 700; }
.invest-avista-value { font-size: 26px; font-weight: 900; color: #10B981; margin: 6px 0 2px; line-height: 1; letter-spacing: -0.5px; }
.invest-avista-economia { font-size: 11px; color: #059669; font-weight: 600; }
.invest-cartao { background: linear-gradient(135deg, var(--c1), var(--c2)); color: white; border-radius: 12px; padding: 16px; text-align: center; box-shadow: 0 4px 16px rgba(0,0,0,0.1); }
.invest-cartao-label { font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; opacity: 0.9; font-weight: 700; }
.invest-cartao-value { font-size: 24px; font-weight: 900; margin-top: 4px; line-height: 1; letter-spacing: -0.5px; }
.invest-cartao-sub { font-size: 10px; opacity: 0.85; margin-top: 4px; font-weight: 500; }
.invest-financ { background: linear-gradient(135deg, rgba(99,102,241,0.08), rgba(99,102,241,0.02)); border: 2px solid #6366F1; border-radius: 12px; padding: 16px; text-align: center; }
.invest-financ-label { font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #4F46E5; font-weight: 700; }
.invest-financ-value { font-size: 24px; font-weight: 900; color: #4F46E5; margin: 4px 0 2px; line-height: 1; letter-spacing: -0.5px; }
.invest-financ-sub { font-size: 10px; color: #4F46E5; font-weight: 600; opacity: 0.85; }
.invest-grid-1 { grid-template-columns: 1fr; }
.invest-grid-2 { grid-template-columns: 1fr 1fr; }
.invest-grid-3 { grid-template-columns: 1fr 1fr 1fr; }
/* Antes vs depois */
.compare { display: grid; grid-template-columns: 1fr auto 1fr; gap: 14px; align-items: center; }
.compare-card { padding: 18px 16px; border-radius: 12px; text-align: center; }
.compare-antes { background: linear-gradient(135deg, #FEF2F2, #FEE2E2); border: 2px solid #FCA5A5; }
.compare-depois { background: linear-gradient(135deg, #ECFDF5, #D1FAE5); border: 2px solid #6EE7B7; }
.compare-label { font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; font-weight: 700; }
.compare-antes .compare-label { color: #DC2626; }
.compare-depois .compare-label { color: #059669; }
.compare-value { font-size: 26px; font-weight: 900; margin: 6px 0 2px; line-height: 1; letter-spacing: -0.5px; }
.compare-antes .compare-value { color: #DC2626; }
.compare-depois .compare-value { color: #059669; }
.compare-sub { font-size: 11px; color: var(--c-muted); }
.compare-arrow { font-size: 28px; color: var(--c1); font-weight: 900; }
.compare-savings { text-align: center; margin-top: 12px; padding: 10px 14px; background: var(--c3); border-radius: 10px; font-size: 13px; color: var(--c1); font-weight: 700; }
/* Prazo */
.prazo-box { display: flex; align-items: center; gap: 16px; background: linear-gradient(135deg, var(--c3) 0%, white 100%); border-radius: 12px; padding: 18px 20px; border-left: 4px solid var(--c1); }
.prazo-num { font-size: 36px; font-weight: 900; color: var(--c1); line-height: 1; letter-spacing: -1px; }
.prazo-info { flex: 1; }
.prazo-titulo { font-size: 14px; font-weight: 700; color: var(--c-text); margin-bottom: 2px; }
.prazo-desc { font-size: 12px; color: var(--c-muted); line-height: 1.4; }
/* Breakdown 25 anos */
.breakdown { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
.breakdown-card { background: #F9FAFB; padding: 14px 10px; border-radius: 10px; text-align: center; border-bottom: 3px solid var(--c1); }
.breakdown-ano { font-size: 11px; color: var(--c-muted); text-transform: uppercase; letter-spacing: 1px; font-weight: 700; margin-bottom: 4px; }
.breakdown-val { font-size: 17px; font-weight: 800; color: var(--c1); line-height: 1.1; letter-spacing: -0.3px; }
.breakdown-nota { text-align: center; color: var(--c-muted); font-size: 11px; margin-top: 10px; font-style: italic; }
/* Gráfico 25 anos */
.chart25-legend { display: flex; justify-content: center; gap: 20px; margin-top: 4px; flex-wrap: wrap; }
.chart25-leg-item { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--c-text); font-weight: 600; }
.chart25-leg-dot { width: 14px; height: 14px; border-radius: 3px; }
.chart25-economia-card { background: linear-gradient(135deg, rgba(16,185,129,0.08), rgba(16,185,129,0.02)); border: 2px solid #10B981; border-radius: 12px; padding: 14px 18px; text-align: center; margin-top: 12px; }
.chart25-economia-label { font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #059669; font-weight: 700; }
.chart25-economia-val { font-size: 24px; font-weight: 900; color: #10B981; margin-top: 4px; line-height: 1; letter-spacing: -0.5px; }
/* Foto do telhado */
.foto-wrap {
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 6px 20px rgba(0,0,0,0.10);
  background: linear-gradient(135deg, var(--c1) 0%, var(--c2) 50%, #87CEEB 100%);
  min-height: 280px;
  position: relative;
}
.foto-wrap img { width: 100%; height: auto; display: block; max-height: 420px; object-fit: cover; }
.foto-caption { text-align: center; color: var(--c-muted); font-size: 12px; margin-top: 8px; font-style: italic; }
/* CTA - Quero fechar */
.cta-box { background: linear-gradient(135deg, var(--c1) 0%, var(--c2) 100%); color: white; padding: 28px 24px; text-align: center; border-radius: 16px; margin: 8px 0; box-shadow: 0 8px 24px rgba(0,0,0,0.12); }
.cta-title { font-size: 20px; font-weight: 800; margin-bottom: 4px; letter-spacing: -0.3px; }
.cta-sub { font-size: 13px; opacity: 0.95; margin-bottom: 16px; }
.cta-pill { display: inline-block; background: white; color: var(--c1); padding: 12px 28px; border-radius: 100px; font-weight: 800; font-size: 15px; text-decoration: none; box-shadow: 0 4px 12px rgba(0,0,0,0.15); }
.cta-phone { display: block; margin-top: 10px; font-size: 16px; font-weight: 700; opacity: 0.95; letter-spacing: 0.3px; font-family: 'Inter', monospace; }
/* Garantias destacadas */
.garantias { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
.garantia { background: var(--c3); padding: 16px 12px; border-radius: 10px; text-align: center; }
.garantia-num { font-size: 24px; font-weight: 900; color: var(--c1); line-height: 1; }
.garantia-label { font-size: 11px; color: var(--c-muted); margin-top: 4px; line-height: 1.3; }
/* Footer */
.footer { padding: 32px 40px 40px; text-align: center; border-top: 1px solid #F3F4F6; background: #FAFAFA; }
.footer .vendedor-label { color: var(--c-muted); font-size: 12px; text-transform: uppercase; letter-spacing: 2px; margin-bottom: 4px; font-weight: 600; }
.footer .vendedor-nome { font-weight: 700; font-size: 16px; color: var(--c-text); }
.footer .empresa-info { color: var(--c-muted); font-size: 12px; margin-top: 20px; }
.footer .gerado { color: #9CA3AF; font-size: 10px; margin-top: 12px; }
/* Print */
@page { size: A4; margin: 8mm; }
@media print {
  html, body { background: white !important; font-size: 10pt; }
  body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; }
  .page { box-shadow: none !important; max-width: 100% !important; margin: 0 !important; }
  .topbar { padding: 6px 0 8px !important; }
  .hero { padding: 22px 20px !important; }
  .hero h1 { font-size: 20px !important; margin-bottom: 4px !important; }
  .hero .subtitle { font-size: 12px !important; margin-bottom: 18px !important; }
  .hero .economia-value { font-size: 28px !important; }
  .hero .economia { padding: 14px 22px !important; }
  .stats { padding: 12px 0 !important; gap: 6px !important; }
  .stat { padding: 10px 6px !important; }
  .stat-value { font-size: 18px !important; }
  .stat-label { font-size: 9px !important; }
  .section { padding: 12px 0 !important; page-break-inside: avoid; break-inside: avoid; }
  .section h2 { font-size: 15px !important; margin-bottom: 8px !important; }
  .invest-box { padding: 16px 16px !important; }
  .invest-value { font-size: 28px !important; margin: 2px 0 !important; }
  .invest-grid { margin-top: 12px !important; gap: 8px !important; }
  .invest-avista, .invest-cartao, .invest-financ { padding: 12px !important; }
  .invest-avista-value, .invest-cartao-value, .invest-financ-value { font-size: 18px !important; }
  .invest-cartao { border: 2px solid var(--c1) !important; }
  .compare-card { padding: 12px !important; }
  .compare-value { font-size: 20px !important; }
  .compare-arrow { font-size: 22px !important; }
  .prazo-box { padding: 12px 14px !important; }
  .prazo-num { font-size: 28px !important; }
  .breakdown-card { padding: 10px 6px !important; }
  .breakdown-val { font-size: 14px !important; }
  .chart25-economia-val { font-size: 18px !important; }
  .chart25-leg-item { font-size: 10px !important; }
  .cta-box { padding: 18px 16px !important; }
  .cta-title { font-size: 17px !important; }
  .cta-sub { font-size: 12px !important; margin-bottom: 10px !important; }
  .cta-phone { font-size: 14px !important; margin-top: 6px !important; }
  .garantia { padding: 12px 8px !important; }
  .garantia-num { font-size: 20px !important; }
  .garantia-label { font-size: 9px !important; }
  .footer { padding: 12px 0 16px !important; }
  .footer .empresa-info { margin-top: 12px !important; font-size: 10px !important; }
  .footer .gerado { font-size: 9px !important; margin-top: 6px !important; }
  .invest-box, .cta-box, .chart-wrap, .foto-wrap { page-break-inside: avoid; break-inside: avoid; }
  .no-print { display: none !important; }
}
/* Mobile */
@media (max-width: 640px) {
  .topbar { padding: 12px 20px; flex-direction: column; gap: 8px; align-items: flex-start; }
  .topbar .meta { text-align: left; }
  /* Em tela estreita a linha da validade pode quebrar, melhor que estourar a lateral. */
  .topbar .meta .validade { white-space: normal; }
  .hero { padding: 40px 20px; }
  .hero h1 { font-size: 22px; }
  .hero .subtitle { font-size: 13px; margin-bottom: 24px; }
  .hero .economia { padding: 18px 20px; display: block; }
  .hero .economia-value { font-size: 32px; }
  .stats { grid-template-columns: repeat(2, 1fr); padding: 20px; gap: 10px; }
  .section { padding: 24px 20px; }
  .specs, .garantias { grid-template-columns: 1fr 1fr; }
  .invest-value { font-size: 28px; }
  .invest-grid, .invest-grid-2, .invest-grid-3 { grid-template-columns: 1fr; }
  .invest-avista-value, .invest-cartao-value, .invest-financ-value { font-size: 22px; }
  .compare { grid-template-columns: 1fr; gap: 8px; }
  .compare-arrow { transform: rotate(90deg); }
  .breakdown { grid-template-columns: 1fr 1fr; }
  .footer { padding: 24px 20px 32px; }
}
@media (max-width: 400px) {
  .stats { grid-template-columns: 1fr 1fr; }
  .garantias { grid-template-columns: 1fr 1fr; }
}`;
}
