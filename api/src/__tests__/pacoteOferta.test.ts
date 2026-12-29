import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// O que falta, a soma e a faixa. A soma é a âncora mostrada: erro de banco nunca pode fazer a conta parecer sem ferramenta.

vi.mock('../utils/supabase', async () => ({ supabase: (await import('./helpers/dbFalso')).supabaseFalso }));
vi.mock('../utils/mailer', () => ({ sendOpsAlert: vi.fn(async () => {}) }));

import { db, falhas, semear } from './helpers/dbFalso';
import { DIA, assinante, iso, ligar, ligarMensais, mensal, pacotePago, posse, zerar } from './_pacoteBase';
import { lerContaDoPacote, situacaoDaConta } from '../services/produtos/pacoteOferta';
import { estadoDoPacote, recusarOferta, verOferta } from '../services/produtos/pacoteFluxo';

const sit = async (id: string) => situacaoDaConta((await lerContaDoPacote(id))!);
const falta = (s: { falta: Array<{ id: string }> }) => s.falta.map((f) => f.id);
const antiga = () => assinante({ created_at: '2026-10-01T12:00:00Z' });

beforeEach(() => {
  zerar(); ligar(); ligarMensais();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T15:00:00Z') });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const nova = () => assinante({ created_at: '2026-12-01T12:00:00Z' });

describe('faixa padrão', () => {
  it('assinou depois do corte: falta tudo, R$ 305', async () => {
    const s = await sit(nova().id);
    expect(s).toMatchObject({ soma: 305, faixa: 'padrao', proprias: [], adicionalAtivo: false, motivo: null });
    expect(s.falta).toHaveLength(5);
  });

  it('assinou antes do corte: o Fecha Vendas vem na assinatura, R$ 278', async () => {
    const s = await sit(antiga().id);
    expect(s).toMatchObject({ soma: 278, faixa: 'padrao', proprias: [] });
    expect(falta(s)).not.toContain('curso-fechamento');
  });

  it('adicional mensal ativo falta, não é próprio e sai marcado', async () => {
    const u = nova();
    mensal(u.id, 'offgrid');
    const s = await sit(u.id);
    expect(s).toMatchObject({ soma: 305, faixa: 'padrao', adicionalAtivo: true });
    expect(s.falta.filter((f) => f.porMes).map((f) => f.id)).toEqual(['offgrid']);
  });

  it('posse vencida não conta', async () => {
    const u = nova();
    posse(u.id, 'offgrid', { origem: 'cortesia', expira_em: iso(Date.now() - DIA) });
    expect(await sit(u.id)).toMatchObject({ soma: 305, faixa: 'padrao' });
  });
});

describe('faixa super especial', () => {
  it.each(['compra', 'cortesia', 'admin'])('origem %s é ferramenta própria', async (origem) => {
    const u = nova();
    posse(u.id, 'offgrid', { origem });
    expect(await sit(u.id)).toMatchObject({ soma: 208, faixa: 'especial', proprias: ['offgrid'] });
  });

  it('anual (Precificação e Estoque)', async () => {
    const u = nova();
    posse(u.id, 'precificacao'); posse(u.id, 'inventario');
    expect(await sit(u.id)).toMatchObject({ soma: 171, faixa: 'especial' });
  });

  it('avulso comprado depois de o mensal vencer guarda o carimbo antigo, e ainda assim é próprio', async () => {
    const u = nova();
    posse(u.id, 'inventario', { obs: 'adicional:cartao:inventario' });
    expect(await sit(u.id)).toMatchObject({ soma: 238, faixa: 'especial', proprias: ['inventario'] });
  });

  it('Fecha Vendas próprio: por pedido pago ou por curso_vitalicio', async () => {
    const a = nova();
    semear('kit_pedidos', { order_id: 'k1', user_id: a.id, email: a.email, status: 'paid', itens: ['kit'], criado_em: iso(0) });
    const b = nova();
    b.curso_vitalicio = true;
    for (const u of [a, b]) expect(await sit(u.id)).toMatchObject({ soma: 278, faixa: 'especial', proprias: ['curso-fechamento'] });
  });

  it('LimpaPro próprio: compra no funil dele', async () => {
    const u = nova();
    semear('limpapro_membros', { email: u.email, ativo: true });
    expect(await sit(u.id)).toMatchObject({ soma: 258, faixa: 'especial', proprias: ['curso-limpapro'] });
  });
});

describe('sem oferta', () => {
  it.each([
    ['trial', { billing_status: 'trialing' }, 'nao_assinante'],
    ['suspenso', { billing_status: 'suspended' }, 'nao_assinante'],
    ['Pix vencido', { plano_expira_em: '2026-12-01T00:00:00Z' }, 'nao_assinante'],
    ['free', { plano: 'free' }, 'nao_assinante'],
    ['admin', { is_admin: true }, 'tem_todas'],
  ])('%s', async (_n, over, motivo) => {
    expect(await estadoDoPacote(assinante(over).id)).toEqual({ ligado: true, jaTem: false, oferta: null, motivo, card: { mostrar: false } });
  });

  it('já comprou: ja_tem_pacote, com ou sem a assinatura', async () => {
    const u = nova();
    pacotePago(u.id);
    expect(await estadoDoPacote(u.id)).toMatchObject({ jaTem: true, oferta: null, motivo: 'ja_tem_pacote' });
    u.billing_status = 'suspended';
    expect(await estadoDoPacote(u.id)).toMatchObject({ jaTem: true, motivo: 'ja_tem_pacote' });
  });

  it('tem todas, e falta pouco (abaixo de R$ 90)', async () => {
    const u = nova();
    for (const p of ['offgrid', 'precificacao', 'inventario']) posse(u.id, p);
    expect((await sit(u.id)).motivo).toBe('falta_pouco');
    for (const p of ['curso-fechamento', 'curso-limpapro']) posse(u.id, p);
    expect((await sit(u.id)).motivo).toBe('tem_todas');
  });

  it('adicional embutido no Pix do plano não recebe oferta; com contrato próprio, recebe', async () => {
    const a = nova();
    mensal(a.id, 'offgrid', { obs: 'adicional:pix:offgrid', order_id: 'SDPLANO-1' });
    expect((await sit(a.id)).motivo).toBe('adicional_no_pix_do_plano');
    const b = nova();
    mensal(b.id, 'offgrid', { obs: 'adicional:pix:offgrid', order_id: 'SDAD-1' });
    expect((await sit(b.id)).motivo).toBeNull();
  });
});

describe('erro de leitura nunca vira "conta sem ferramenta"', () => {
  it.each(['entitlements', 'kit_pedidos', 'limpapro_membros', 'limpapro_entitlements', 'sales', 'asaas_pix_assinaturas', 'produto_cobrancas'])(
    '%s fora do ar: indisponivel, sem oferta e nada gravado', async (tabela) => {
      const u = nova();
      posse(u.id, 'offgrid');
      falhas.tabelaInstavel.add(tabela);
      expect(await estadoDoPacote(u.id)).toEqual({ ligado: true, jaTem: false, oferta: null, motivo: 'indisponivel', card: { mostrar: false } });
      await expect(verOferta(u.id, 'card')).rejects.toMatchObject({ statusCode: 503, motivo: 'indisponivel' });
      expect(db.system_state).toHaveLength(0);
    });

  it('users ou system_state fora do ar também não lançam no estado', async () => {
    const u = nova();
    falhas.tabelaInstavel.add('users');
    expect(await estadoDoPacote(u.id)).toMatchObject({ motivo: 'indisponivel' });
    falhas.tabelaInstavel.clear();
    falhas.tabelaInstavel.add('system_state');
    expect(await estadoDoPacote(u.id)).toMatchObject({ motivo: 'indisponivel' });
  });

  it('coluna curso_vitalicio que ainda não existe não é erro', async () => {
    const u = nova();
    falhas.colunaAusente.add('curso_vitalicio');
    expect(await sit(u.id)).toMatchObject({ soma: 305, motivo: null });
  });

  it('recusa com a situação ilegível fica gravada, e nenhum down é gasto', async () => {
    const u = nova();
    await verOferta(u.id, 'cadeado');
    falhas.tabelaInstavel.add('entitlements');
    expect(await recusarOferta(u.id, 'up', 'cadeado')).toEqual({ proxima: null });
    falhas.tabelaInstavel.clear();
    expect((await recusarOferta(u.id, 'up', 'cadeado')).proxima).toMatchObject({ grau: 'down1' });
  });
});

describe('lista de lançamento', () => {
  it('só vale para quem está nela; com erro, quem não dá para conferir fica desligado', async () => {
    const dentro = nova();
    const fora = nova();
    ligar(dentro.email.toUpperCase());
    expect((await estadoDoPacote(dentro.id)).ligado).toBe(true);
    expect(await estadoDoPacote(fora.id)).toEqual({ ligado: false });
    await expect(verOferta(fora.id, 'card')).rejects.toMatchObject({ statusCode: 404 });
    falhas.tabelaInstavel.add('users');
    expect(await estadoDoPacote(dentro.id)).toEqual({ ligado: false });
  });
});
