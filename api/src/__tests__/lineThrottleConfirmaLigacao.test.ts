import { describe, it, expect, vi, beforeEach } from 'vitest';

// A pergunta "pode confirmar a ligação?" (17/12/2026) carimba `solar_giovanna_sent:<card>:confirma`, o prefixo que já conta nos 18/h e
// 200/dia da linha. Aqui, com o lineThrottle de verdade, prova-se que o carimbo da pergunta fecha o teto como o "oi" de sempre.
type Row = { key: string; value?: unknown; updated_at: string };
const db: { rows: Row[] } = { rows: [] };
vi.mock('../utils/supabase', () => ({
  supabase: {
    from: () => {
      const filtros: Array<(r: Row) => boolean> = [];
      const q: any = {
        select() { return q; },
        or(expr: string) { const ps = expr.split(',').map(p => p.replace(/^key\.like\./, '').replace(/%$/, '')); filtros.push(r => ps.some(p => r.key.startsWith(p))); return q; },
        like(_c: string, p: string) { const pre = p.replace(/%$/, ''); filtros.push(r => r.key.startsWith(pre)); return q; },
        gte(_c: string, v: string) { filtros.push(r => r.updated_at >= v); return q; },
        eq(_c: string, v: string) { filtros.push(r => r.key === v); return q; },
        maybeSingle() { const r = db.rows.find(x => filtros.every(f => f(x))); return Promise.resolve({ data: r ? { value: r.value } : null, error: null }); },
        limit(n: number) { return Promise.resolve({ data: db.rows.filter(r => filtros.every(f => f(r))).slice(0, n).map(r => ({ key: r.key })), error: null }); },
      };
      return q;
    },
  },
}));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const haMin = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const carregar = () => import('../services/agents/whatsapp/lineThrottle');
beforeEach(() => { db.rows = []; vi.resetModules(); });

describe('o carimbo da pergunta de confirmação conta no teto da linha', () => {
  it('18 carimbos solar_giovanna_sent:<card>:confirma na hora fecham o transacional de piso 18 (como o "oi" de sempre)', async () => {
    const { dentroDoTetoHorarioLinha } = await carregar();
    for (let i = 0; i < 17; i++) db.rows.push({ key: `solar_giovanna_sent:${i}:confirma`, updated_at: haMin(5 + i * 3) });
    expect(await dentroDoTetoHorarioLinha({ transacional: true, pisoHora: 18 })).toBe(true);    // 17 ainda cabem
    db.rows.push({ key: 'solar_giovanna_sent:99:confirma', updated_at: haMin(2) });
    expect(await dentroDoTetoHorarioLinha({ transacional: true, pisoHora: 18 })).toBe(false);   // o 18º fecha
  });

  it('o carimbo está nas duas listas: conta na linha e é "agenda" (o frio não o soma)', async () => {
    const { prefixosDaLinha, PREFIXOS_AGENDA } = await carregar();
    expect(prefixosDaLinha()).toContain('solar_giovanna_sent:');
    expect([...PREFIXOS_AGENDA]).toContain('solar_giovanna_sent:');
    expect('solar_giovanna_sent:7:confirma'.startsWith('solar_giovanna_sent:')).toBe(true);
  });

  it('pergunta e "oi" carimbados somam juntos na mesma conta de 24 h (200/dia)', async () => {
    const { dentroDoTetoHorarioLinha } = await carregar();
    for (let i = 0; i < 100; i++) db.rows.push({ key: `solar_giovanna_sent:${i}:confirma`, updated_at: haMin(120 + i) });
    for (let i = 0; i < 99; i++) db.rows.push({ key: `solar_giovanna_sent:${1000 + i}:5min`, updated_at: haMin(120 + i) });
    expect(await dentroDoTetoHorarioLinha({ transacional: true, pisoDia: 200 })).toBe(true);
    db.rows.push({ key: 'solar_giovanna_sent:5000:confirma', updated_at: haMin(130) });
    expect(await dentroDoTetoHorarioLinha({ transacional: true, pisoDia: 200 })).toBe(false);
  });
});
