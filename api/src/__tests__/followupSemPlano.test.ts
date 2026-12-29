import { describe, it, expect, vi, beforeEach } from 'vitest';

// Conta free com limite 0 (nasceu sem pagamento) fica fora das cadências para quem não paga; a free antiga (limite > 0) segue.
// O banco falso só devolve as colunas pedidas no select: sem `limite_documentos` na consulta, o filtro não teria efeito.

const H = vi.hoisted(() => ({ tabelas: {} as Record<string, any[]>, enviados: [] as string[], comPassosLidos: [] as string[] }));
vi.mock('../utils/supabase', () => ({
  supabase: {
    from: (t: string) => {
      const q: any = {};
      let colunas: string[] | null = null;
      for (const m of ['in', 'order', 'eq', 'update', 'not', 'gte', 'lte', 'is', 'or', 'limit', 'range']) q[m] = () => q;
      q.select = (c?: string) => { colunas = c ? c.split(',').map((x) => x.trim()) : null; return q; };
      q.then = (res: (v: unknown) => void) => res({
        data: (H.tabelas[t] ?? []).map((r) => (colunas ? Object.fromEntries(colunas.map((k) => [k, r[k]])) : r)),
        error: null,
      });
      return q;
    },
  },
}));
vi.mock('stripe', () => ({ default: class { subscriptions = { list: vi.fn(async () => ({ data: [], has_more: false })) }; } }));
vi.mock('../utils/mailer', () => ({
  sendFollowupEmail: vi.fn(async (email: string) => { H.enviados.push(email); }), sendCnpjOngoingEmail: vi.fn(),
  sendNoContractsReminderEmail: vi.fn(async (email: string) => { H.enviados.push(email); }),
  sendCheckoutRecoveryEmail: vi.fn(async (email: string) => { H.enviados.push(email); }),
}));
vi.mock('../services/agents/whatsapp/pixRecoveryAgentService', () => ({ enviarOpenerRecuperacao: vi.fn() }));
vi.mock('../services/agentes5040/posse', () => ({ cedeAAgente: vi.fn(), lerPosse: vi.fn() }));
vi.mock('../services/agents/zapiClient', () => ({ sendFrio: vi.fn(), solardocViaIo: () => false }));
vi.mock('../services/solardoc/primeirosPassos', () => ({
  carregarPassos: vi.fn(),
  carregarPassosEmLote: vi.fn(async (ids: string[]) => { H.comPassosLidos.push(...ids); return new Map(); }),
}));

import { runFollowupCnpj, runNoContractsEmailReminder, blastFollowupDay1, runCheckoutAbandonRecovery } from '../services/followupService';
import { enviarRecepcaoEmail } from '../services/solardoc/recepcaoNovoUsuario';
import { montarFilaEmail } from '../services/solardoc/emailRetomada';
import { depsReaisEmail } from '../services/solardoc/emailRetomadaDados';

const conta = (id: string, limite: number | null, diasDeConta: number, plano = 'free') => ({
  id, email: `${id}@exemplo.com`, nome: 'Ana', plano, limite_documentos: limite,
  created_at: new Date(Date.now() - diasDeConta * 86_400_000).toISOString().replace('Z', ''), // coluna sem fuso, como no banco
});
const CONTAS = (dias: number) => [conta('travada', 0, dias), conta('antiga', 10, dias), conta('semLimite', null, dias)];
const ESPERADO = ['antiga@exemplo.com', 'semLimite@exemplo.com'];

beforeEach(() => { H.enviados.length = 0; H.comPassosLidos.length = 0; H.tabelas = {}; });

describe('réguas de e-mail e a conta free sem documento nenhum', () => {
  it('régua do CNPJ (dia 1) pula a conta free com limite 0', async () => {
    H.tabelas.users = CONTAS(0);
    const r = await runFollowupCnpj();
    expect(H.enviados.sort()).toEqual(ESPERADO);
    expect(r).toEqual({ sent: 2, skipped: 1 });
  });

  it('régua sem documento pula a conta free com limite 0', async () => {
    H.tabelas.users = CONTAS(40);
    H.tabelas.company = H.tabelas.users.map((u) => ({ user_id: u.id }));
    const r = await runNoContractsEmailReminder();
    expect(H.enviados.sort()).toEqual(ESPERADO);
    expect(r).toEqual({ sent: 2, skipped: 1 });
  });

  it('disparo manual do dia 1 pula a conta free com limite 0', async () => {
    H.tabelas.users = CONTAS(0);
    const r = await blastFollowupDay1();
    expect(H.enviados.sort()).toEqual(ESPERADO);
    expect(r).toEqual({ sent: 2 });
  });
});

describe('recepção e retomada por e-mail e a conta free sem documento nenhum', () => {
  it('recepção de usuários novos nem lê os passos da conta free com limite 0', async () => {
    H.tabelas.users = CONTAS(2);
    await enviarRecepcaoEmail(new Date());
    expect(H.comPassosLidos.sort()).toEqual(['antiga', 'semLimite']);
  });

  it('retomada por e-mail deixa a conta free com limite 0 fora da fila', async () => {
    H.tabelas.users = CONTAS(40);
    const f = await montarFilaEmail(new Date(), depsReaisEmail());
    expect(f.aptos.map((a) => a.u.id).sort()).toEqual(['antiga', 'semLimite']);
    expect(f.porMotivo).toEqual({ sem_plano: 1 });
  });
});

describe('recuperação de checkout e o parceiro NEXUS', () => {
  it('não manda para conta de origem nexus', async () => {
    H.tabelas.users = [{ ...conta('parceiro', 0, 0), origem_aquisicao: 'nexus' }, { ...conta('comum', 0, 0), origem_aquisicao: null }];
    const r = await runCheckoutAbandonRecovery();
    expect(H.enviados).toEqual(['comum@exemplo.com']);
    expect(r).toEqual({ sent: 1, skipped: 1 });
  });
});
