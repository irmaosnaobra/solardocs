import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// R4-4 (04/12/2026): o hater do Facebook passa `pessoa` e `contaId` ao tratarHostil, para ter as mesmas travas do
// Instagram (1 aviso por pessoa por dia, 12/h, teto de ocultar). Aqui só se confere o que a varredura entrega ao motor.

const h = vi.hoisted(() => {
  process.env.META_SYSTEM_USER_TOKEN = 'su-token';
  process.env.META_LEADS_PAGE_ID = '704395102766155';
  return { tratarHostil: undefined as any };
});

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./redesBancoFalso')).supabaseFalso }));
vi.mock('../services/instagram/igEngine', () => {
  h.tratarHostil = vi.fn(async () => true);
  return {
    loadAutomations: vi.fn(async () => []), decidirComentario: vi.fn(() => null), depositarOuAvisar: vi.fn(),
    tratarHostil: h.tratarHostil, welcomePayload: vi.fn(),
  };
});
vi.mock('../services/instagram/igClient', () => ({ buildMessage: vi.fn(() => ({})) }));

import { banco } from './redesBancoFalso';
import { varrerComentariosFacebook } from '../services/instagram/fbComentarios';

let fetchSpy: ReturnType<typeof vi.spyOn>;
const resposta = (corpo: unknown) => new Response(JSON.stringify(corpo), { status: 200 });
const comentarios = (lista: any[]) => {
  fetchSpy.mockImplementation(async (url: any) => {
    const u = String(url);
    if (u.includes('me/accounts')) return resposta({ data: [{ id: '704395102766155', access_token: 'page-token' }] });
    if (u.includes('published_posts')) return resposta({ data: [{ id: '704395102766155_1' }] });
    if (u.includes('me/adaccounts')) return resposta({ data: [] });
    if (u.includes('/comments?')) return resposta({ data: lista });
    return resposta({});
  });
};
const agora = () => new Date().toISOString();

beforeEach(() => {
  banco.reiniciar();
  h.tratarHostil.mockClear();
  fetchSpy = vi.spyOn(globalThis, 'fetch');
});
afterEach(() => { fetchSpy.mockRestore(); });

describe('R4-4: hater do Facebook', () => {
  it('passa pessoa (quem comentou) e contaId (a Página) ao tratarHostil', async () => {
    comentarios([{ id: 'fc1', message: 'vocês são picaretas, golpe', created_time: agora(), from: { id: '555', name: 'Fulano' } }]);
    await varrerComentariosFacebook();
    expect(h.tratarHostil).toHaveBeenCalledTimes(1);
    const arg = h.tratarHostil.mock.calls[0][0];
    expect(arg).toMatchObject({ canal: 'Facebook', commentId: 'fc1', pessoa: '555', contaId: 'fb:704395102766155' });
    expect(typeof arg.ocultar).toBe('function');
  });

  it('sem id de quem comentou, a pessoa é o próprio comentário (a trava de aviso nunca fica aberta)', async () => {
    comentarios([{ id: 'fc2', message: 'vocês são picaretas, golpe', created_time: agora() }]);
    await varrerComentariosFacebook();
    expect(h.tratarHostil.mock.calls[0][0]).toMatchObject({ pessoa: 'fc2', contaId: 'fb:704395102766155' });
  });
});
