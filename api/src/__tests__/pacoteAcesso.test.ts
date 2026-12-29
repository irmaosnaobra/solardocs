import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Quem comprou o pacote usa as 5 ferramentas ENQUANTO a assinatura está paga, inclusive nos dois cursos que têm portão
// próprio fora de acessos() (Fecha Vendas e LimpaPro). A posse é a cobrança liberada: nada é copiado para outra tabela.

vi.mock('../utils/supabase', async () => ({ supabase: (await import('./helpers/dbFalso')).supabaseFalso }));
vi.mock('../utils/mailer', () => ({ sendOpsAlert: vi.fn(async () => {}), sendKitAcessoEmail: vi.fn(), sendMesPixAcessoEmail: vi.fn(), sendFerramentaAcessoEmail: vi.fn() }));
vi.mock('../services/agentes5040/planilhaBonus', () => ({ tentarBonusPosPagamento: vi.fn(async () => true) }));

import { db, falhas } from './helpers/dbFalso';
import { DIA, assinante, iso, ligar, ligarMensais, mensal, pacotePago, posse, zerar } from './_pacoteBase';
import { acessos, comprouAlgumProduto } from '../services/produtos/acessos';
import { PRODUTOS } from '../services/produtos/catalogo';
import { meuAcesso } from '../controllers/kitController';
import { contextoDoCurso } from '../services/limpapro/curso';
import { acessoOffGrid } from '../services/offgrid/acesso';

const TODOS = PRODUTOS.map((p) => p.id).sort();
const ids = async (userId: string) => [...(await acessos(userId)).produtos].sort();

async function fechaVendas(userId: string): Promise<any> {
  let corpo: any = null;
  const res: any = { status: () => res, json: (b: any) => { corpo = b; return res; } };
  await meuAcesso({ userId } as any, res);
  return corpo;
}
const limpaPro = async (userId: string) => (await contextoDoCurso(userId))!;

beforeEach(() => { zerar(); ligarMensais(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('assinatura paga e pacote comprado', () => {
  it('abre as 5 ferramentas, com a chave de venda DESLIGADA, e marca a origem', async () => {
    const u = assinante();
    expect(await ids(u.id)).toEqual([]);
    pacotePago(u.id);
    expect(await ids(u.id)).toEqual(TODOS);
    expect(Object.values((await acessos(u.id)).origem)).toEqual(TODOS.map(() => 'pacote'));
  });

  it('abre o Fecha Vendas no portão do próprio curso, como coisa da assinatura', async () => {
    const u = assinante();
    expect(await fechaVendas(u.id)).toMatchObject({ liberado: false, motivoAcesso: null });
    pacotePago(u.id);
    expect(await fechaVendas(u.id)).toMatchObject({ liberado: true, motivoAcesso: 'assinatura' });
  });

  it('abre o LimpaPro no portão do próprio curso, sem bônus, com os 7 dias contados da liberação', async () => {
    const u = assinante();
    expect((await limpaPro(u.id)).acesso).toBe(false);
    const c = pacotePago(u.id);
    const ctx = await limpaPro(u.id);
    expect(ctx).toMatchObject({ acesso: true, premium: false, somentePorAdicional: true });
    expect(ctx.membro?.criado_em).toBe(c.liberado_em);
  });

  it('não grava nada em entitlements, kit_pedidos nem limpapro_*, não vira comprador de avulso e não ganha crédito de kit', async () => {
    const u = assinante();
    pacotePago(u.id);
    await acessos(u.id); await fechaVendas(u.id); await limpaPro(u.id);
    for (const t of ['entitlements', 'kit_pedidos', 'limpapro_membros', 'limpapro_entitlements']) expect(db[t]).toHaveLength(0);
    expect(await comprouAlgumProduto(u.id)).toBe(false);
    expect(await acessoOffGrid(u.id)).toMatchObject({ liberado: true, creditoPedido: 0 });
  });

  it.each([
    ['cobrança falhou, dunning de 7 dias', { billing_status: 'past_due' }, true],
    ['anual', { plano_expira_em: iso(Date.now() + 300 * DIA) }, true],
    ['trial', { billing_status: 'trialing' }, false],
    ['suspensa ou cancelada', { billing_status: 'suspended' }, false],
    ['Pix vencido', { plano_expira_em: iso(Date.now() - DIA) }, false],
    ['plano free', { plano: 'free' }, false],
  ])('%s: %j abre = %s nos três portões', async (_nome, conta, abre) => {
    const u = assinante(conta);
    pacotePago(u.id);
    expect((await ids(u.id)).includes('offgrid')).toBe(abre);
    expect((await fechaVendas(u.id)).liberado).toBe(abre);
    expect((await limpaPro(u.id)).acesso).toBe(abre);
  });

  it('reassinou: volta sozinho, sem pagar de novo', async () => {
    const u = assinante({ billing_status: 'suspended' });
    pacotePago(u.id);
    expect(await ids(u.id)).not.toContain('offgrid');
    u.billing_status = 'active';
    expect(await ids(u.id)).toEqual(TODOS);
  });

  it('sem a assinatura, o avulso continua; só o resto trava', async () => {
    const u = assinante({ billing_status: 'suspended' });
    posse(u.id, 'offgrid');
    pacotePago(u.id);
    const a = await acessos(u.id);
    expect(a.produtos.has('offgrid')).toBe(true);
    expect(a.origem.offgrid).toBe('compra');
    expect(a.produtos.has('precificacao')).toBe(false);
  });

  it('mensal que venceu depois do pacote: o LimpaPro segue aberto', async () => {
    const u = assinante();
    const m = mensal(u.id, 'curso-limpapro', { desde: iso(Date.now() - 20 * DIA) });
    pacotePago(u.id);
    expect((await limpaPro(u.id)).acesso).toBe(true);
    m.expira_em = iso(Date.now() - 1000);
    expect((await limpaPro(u.id)).acesso).toBe(true);
  });
});

describe('os 7 dias do LimpaPro', () => {
  it.each([['vencido', -DIA], ['ainda valendo', 5 * DIA]])('quem já usava pelo mensal (%s) conta desde o mensal', async (_n, falta) => {
    const u = assinante();
    const desde = iso(Date.now() - 20 * DIA);
    mensal(u.id, 'curso-limpapro', { desde, expira_em: iso(Date.now() + falta) });
    pacotePago(u.id);
    expect((await limpaPro(u.id)).membro?.criado_em).toBe(desde);
  });

  it('mensal comprado depois do pacote não atrasa: vale a data mais antiga', async () => {
    const u = assinante();
    const c = pacotePago(u.id, { liberado_em: iso(Date.now() - 10 * DIA) });
    mensal(u.id, 'curso-limpapro', { desde: iso(Date.now() - 2 * DIA), expira_em: iso(Date.now() - DIA) });
    expect((await limpaPro(u.id)).membro?.criado_em).toBe(c.liberado_em);
  });
});

describe('o que não é posse', () => {
  it('cobrança pendente, paga sem liberar, de outro produto ou de outra conta', async () => {
    const u = assinante();
    const outro = assinante();
    pacotePago(u.id, { status: 'pendente', liberado_em: null });
    pacotePago(u.id, { liberado_em: null });
    pacotePago(u.id, { produto: 'offgrid' });
    pacotePago(outro.id);
    expect(await ids(u.id)).toEqual([]);
    expect((await fechaVendas(u.id)).liberado).toBe(false);
    expect((await limpaPro(u.id)).acesso).toBe(false);
  });

  it('erro ao ler a posse não derruba acessos() nem os cursos: só o pacote fica de fora', async () => {
    const u = assinante();
    posse(u.id, 'offgrid');
    pacotePago(u.id);
    falhas.tabelaInstavel.add('produto_cobrancas');
    expect(await ids(u.id)).toEqual(['offgrid']);
    expect((await fechaVendas(u.id)).liberado).toBe(false);
    expect((await limpaPro(u.id)).acesso).toBe(false);
  });

  it('ligar a venda não dá acesso a ninguém', async () => {
    ligar();
    expect(await ids(assinante().id)).toEqual([]);
  });
});
