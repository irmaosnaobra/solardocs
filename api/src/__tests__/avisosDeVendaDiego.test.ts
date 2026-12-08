import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─────────────────────────────────────────────────────────────────────────────
// Avisos de venda e renovação da SolarDoc: Thiago de sempre e, desde 08/11/2026, o Diego também.
// Aqui rodam o `avisarVendaAoDono`/`avisarRenovacaoAoDono` reais com o aviso curto de 09/12/2026 (avisoVendaCurto.ts): o dono
// e o Diego vêm da lista padrão (VENDA_AVISO_PHONES). O WhatsApp e o banco são falsos. (O auxiliar antigo que lia a tabela
// `consultores`, avisoVendaDiego.ts, saiu: ninguém mais o chamava.)
// Regra do dono: se não der para falar com o Diego, o aviso ao Thiago NUNCA deixa de sair.
// ─────────────────────────────────────────────────────────────────────────────

const h = vi.hoisted(() => {
  return {
  envios: [] as Array<{ tel: string; texto: string; linha: string }>,
  envioAoDiegoFalha: false,
  state: new Set<string>(),
  TEL_DIEGO: '5534991360172',     // o padrão do aviso curto (e o que a fake de `consultores` devolve)
  TEL_THIAGO: '5534991360223',
  };
});

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/mailer', () => ({ sendOpsAlert: vi.fn(async () => undefined) }));
vi.mock('../services/agents/zapiClient', () => ({
  sendWhatsApp: vi.fn(async (tel: string, texto: string, linha: string) => {
    if (h.envioAoDiegoFalha && tel === h.TEL_DIEGO) throw new Error('z-api fora');
    h.envios.push({ tel, texto, linha });
  }),
}));
vi.mock('../utils/supabase', () => ({
  supabase: {
    from: (t: string) => {
      const q: any = {
        update: () => q, eq: () => q, is: () => q, select: () => q,
        insert: async (l: { key: string }) => {
          if (t === 'system_state') {
            if (h.state.has(l.key)) return { error: { code: '23505' } };
            h.state.add(l.key);
          }
          return { error: null };
        },
        then: (ok: any, er: any) => Promise.resolve({ data: [], error: null }).then(ok, er),
        maybeSingle: async () => ({ data: { id: 'venda-1' }, error: null }),
      };
      return q;
    },
  },
}));

import { avisarVendaAoDono, avisarRenovacaoAoDono } from '../services/vendaAviso';
import { logger } from '../utils/logger';

const venda = () => ({
  produto: 'VIP', valor: 67, cobrouAgora: true, email: 'novo@integrador.com', nome: 'Fulano', phone: '34999990000',
});
const renov = () => ({ produto: 'VIP', valor: 67, email: 'novo@integrador.com', nome: 'Fulano', phone: '34999990000' } as never);

beforeEach(() => {
  h.envios.length = 0; h.envioAoDiegoFalha = false; h.state.clear();
  vi.mocked(logger.warn).mockClear(); vi.mocked(logger.error).mockClear();
});

describe('venda e renovação: Thiago e Diego', () => {
  it('venda: um envio para cada, com o mesmo texto, e a reentrega não repete', async () => {
    await avisarVendaAoDono('venda-1', venda());
    expect(h.envios.map(e => e.tel)).toEqual([h.TEL_THIAGO, h.TEL_DIEGO]);
    expect(h.envios[0].texto).toBe(h.envios[1].texto);
  });

  it('renovação: um envio para cada, e a reentrega da mesma fatura não repete', async () => {
    expect(await avisarRenovacaoAoDono('in_1', renov())).toBe('enviado');
    expect(await avisarRenovacaoAoDono('in_1', renov())).toBe('duplicado');
    expect(h.envios.map(e => e.tel)).toEqual([h.TEL_THIAGO, h.TEL_DIEGO]);
  });

  it('envio ao Diego estoura: o resultado do Thiago não muda', async () => {
    h.envioAoDiegoFalha = true;
    expect(await avisarVendaAoDono('venda-1', venda())).toBe('enviado');
    expect(await avisarRenovacaoAoDono('in_3', renov())).toBe('enviado');
    expect(h.envios.map(e => e.tel)).toEqual([h.TEL_THIAGO, h.TEL_THIAGO]);
  });
});
