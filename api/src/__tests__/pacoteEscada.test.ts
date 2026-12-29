import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// A escada congelada, os degraus que aparecem uma vez só e o card que abre uma vez só.

vi.mock('../utils/supabase', async () => ({ supabase: (await import('./helpers/dbFalso')).supabaseFalso }));
vi.mock('../utils/mailer', () => ({ sendOpsAlert: vi.fn(async () => {}) }));

import { db, falhas, semear } from './helpers/dbFalso';
import { DIA, assinante, estadoGravado, eventos, iso, ligar, ligarMensais, posse, zerar } from './_pacoteBase';
import { estadoDoPacote, recusarOferta, verOferta } from '../services/produtos/pacoteFluxo';

const AGORA = new Date('2026-12-28T15:00:00Z').getTime();
const passar = (minutos: number) => vi.setSystemTime(Date.now() + minutos * 60_000);
const nova = (over: Record<string, any> = {}) => assinante({ created_at: '2026-12-01T12:00:00Z', ...over });
const preco = async (id: string) => { const e = await estadoDoPacote(id); return e.ligado ? e.oferta?.preco ?? e.motivo : 'desligado'; };
const recusar = async (id: string, grau: any) => (await recusarOferta(id, grau, 'card')).proxima;

beforeEach(() => {
  zerar(); ligar(); ligarMensais();
  vi.useFakeTimers({ toFake: ['Date'], now: AGORA });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('os três degraus', () => {
  it('97, depois 77, depois 57 (o único marcado como último), depois acabou; a prateleira segue em 97', async () => {
    const u = nova();
    const v = await verOferta(u.id, 'cadeado');
    expect(v).toMatchObject({ abrir: true, oferta: { grau: 'up', preco: 97, soma: 305, faixa: 'padrao', ultima: false } });
    expect(await recusar(u.id, 'up')).toMatchObject({ grau: 'down1', preco: 77, soma: 305, ultima: false });
    expect(await recusar(u.id, 'down1')).toMatchObject({ grau: 'down2', preco: 57, ultima: true });
    expect(await recusar(u.id, 'down2')).toBeNull();
    expect(await recusar(u.id, 'up')).toBeNull();
    expect(await estadoDoPacote(u.id)).toMatchObject({ oferta: { grau: 'up', preco: 97 }, card: { mostrar: false } });
    expect(eventos('visto').map((e) => e.event_data.grau)).toEqual(['up', 'down1', 'down2']);
    expect(eventos('recusado').map((e) => e.event_data.preco)).toEqual([97, 77, 57]);
  });

  it('degrau pulado (soma 114): do up vai direto ao último', async () => {
    const u = nova();
    for (const p of ['offgrid', 'precificacao', 'curso-fechamento']) posse(u.id, p);
    expect((await verOferta(u.id, 'loja')).oferta.preco).toBe(27);
    expect(await recusar(u.id, 'up')).toMatchObject({ grau: 'down2', preco: 17, ultima: true });
  });

  it('soma 97: a escada acaba no down1, e ele não é chamado de último', async () => {
    const u = nova();
    for (const p of ['precificacao', 'inventario', 'curso-fechamento', 'curso-limpapro']) posse(u.id, p);
    await verOferta(u.id, 'loja');
    expect(await recusar(u.id, 'up')).toMatchObject({ grau: 'down1', preco: 17, ultima: false });
    expect(await recusar(u.id, 'down1')).toBeNull();
  });

  it('não se recusa degrau que não foi mostrado', async () => {
    const u = nova();
    await expect(recusar(u.id, 'up')).rejects.toMatchObject({ statusCode: 409, message: 'degrau_nao_mostrado' });
    await verOferta(u.id, 'card');
    await expect(recusar(u.id, 'down2')).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('uma vez cada', () => {
  it('duas recusas simultâneas devolvem o MESMO degrau, e só um é gasto', async () => {
    const u = nova();
    await verOferta(u.id, 'card');
    const [a, b] = await Promise.all([recusar(u.id, 'up'), recusar(u.id, 'up')]);
    expect([a!.grau, b!.grau]).toEqual(['down1', 'down1']);
    expect(estadoGravado(`pacote_degrau:${u.id}:down2`)).toBeUndefined();
    const [c, d] = await Promise.all([recusar(u.id, 'down1'), recusar(u.id, 'down1')]);
    expect([c!.grau, d!.grau]).toEqual(['down2', 'down2']);
    expect(db.system_state.filter((l) => l.key.includes('pacote_degrau'))).toHaveLength(3);
  });

  it('down recusado não volta; segunda aba que recusa o up pula para o próximo', async () => {
    const u = nova();
    await verOferta(u.id, 'card');
    await recusar(u.id, 'up');
    await recusar(u.id, 'down1');
    expect(await recusar(u.id, 'up')).toMatchObject({ grau: 'down2' });
    await recusar(u.id, 'down2');
    expect(await recusar(u.id, 'up')).toBeNull();
    expect(await recusar(u.id, 'down1')).toBeNull();
  });

  it('down sem resposta volta por 30 minutos e depois está gasto', async () => {
    const u = nova();
    await verOferta(u.id, 'card');
    await recusar(u.id, 'up');
    passar(29);
    expect(await recusar(u.id, 'up')).toMatchObject({ grau: 'down1' });
    passar(1);
    expect(await recusar(u.id, 'up')).toMatchObject({ grau: 'down2' });
    passar(30);
    expect(await recusar(u.id, 'up')).toBeNull();
  });

  it('se a recusa não grava, o próximo degrau não aparece', async () => {
    const u = nova();
    await verOferta(u.id, 'card');
    falhas.tabelaInstavel.add('system_state');
    await expect(recusar(u.id, 'up')).rejects.toThrow();
    falhas.tabelaInstavel.clear();
    expect(estadoGravado(`pacote_degrau:${u.id}:down1`)).toBeUndefined();
  });
});

describe('preço congelado', () => {
  it('ver o estado não grava nada; a primeira exibição congela, e duas abas congelam a mesma', async () => {
    const u = nova();
    await estadoDoPacote(u.id);
    expect(db.system_state).toHaveLength(0);
    await Promise.all([verOferta(u.id, 'card'), verOferta(u.id, 'cadeado')]);
    expect(estadoGravado(`pacote_escada:${u.id}`)).toMatchObject({ v: 1, faixa: 'padrao', soma: 305, up: 97, down1: 77, down2: 57 });
    expect(db.system_state.filter((l) => l.key.startsWith('pacote_escada'))).toHaveLength(1);
  });

  it('a conta ganha uma ferramenta: o preço fica, a soma e a lista são as de agora', async () => {
    const u = nova();
    await verOferta(u.id, 'card');
    posse(u.id, 'offgrid');
    const e = await estadoDoPacote(u.id);
    expect(e).toMatchObject({ oferta: { preco: 97, soma: 208 } });
    expect((e as any).oferta.falta).toHaveLength(4);
    expect(await recusar(u.id, 'up')).toMatchObject({ preco: 77, soma: 208 });
  });

  it('o up passou de 60% da soma e nada foi recusado: recalcula, e grava só na próxima exibição', async () => {
    const u = nova();
    await verOferta(u.id, 'cadeado');
    posse(u.id, 'offgrid'); posse(u.id, 'curso-limpapro'); posse(u.id, 'curso-fechamento');   // falta PE: 134, teto 80,40
    expect(await preco(u.id)).toBe(37);
    expect(estadoGravado(`pacote_escada:${u.id}`).up).toBe(97);
    expect((await verOferta(u.id, 'cadeado')).oferta).toMatchObject({ preco: 37, soma: 134, faixa: 'especial' });
    expect(estadoGravado(`pacote_escada:${u.id}`)).toMatchObject({ up: 37, down1: 27, down2: 17 });
  });

  it('depois da primeira recusa NUNCA recalcula: não compensa, e nenhum down aparece', async () => {
    const u = nova();
    await verOferta(u.id, 'card');
    await recusar(u.id, 'up');
    posse(u.id, 'offgrid'); posse(u.id, 'curso-limpapro'); posse(u.id, 'curso-fechamento');
    expect(await preco(u.id)).toBe('preco_nao_compensa');
    expect(await recusar(u.id, 'down1')).toBeNull();
    await expect(verOferta(u.id, 'cadeado')).rejects.toMatchObject({ statusCode: 409, motivo: 'preco_nao_compensa' });
    expect(estadoGravado(`pacote_escada:${u.id}`).up).toBe(97);
  });

  it('desligar e religar mantém a escada e as recusas', async () => {
    const u = nova();
    await verOferta(u.id, 'card');
    await recusar(u.id, 'up');
    await recusar(u.id, 'down1');
    process.env.PACOTE_FERRAMENTAS_LIGADO = '0';
    expect(await preco(u.id)).toBe('desligado');
    ligar();
    expect(await preco(u.id)).toBe(97);
    expect(await recusar(u.id, 'up')).toMatchObject({ grau: 'down2' });
  });
});

describe('card na entrada', () => {
  const mostra = async (id: string) => { const e = await estadoDoPacote(id); return e.ligado && e.card.mostrar; };
  const diasAtras = (d: number) => iso(AGORA - d * DIA);
  const empresa = (userId: string, cnpj: string | null = '11222333000181') => semear('company', { user_id: userId, cnpj });

  it('uma vez só, com duas abas ao mesmo tempo', async () => {
    const u = nova();
    expect(await mostra(u.id)).toBe(true);
    const abas = await Promise.all([verOferta(u.id, 'card'), verOferta(u.id, 'card')]);
    expect(abas.filter((a) => a.abrir)).toHaveLength(1);
    expect(await mostra(u.id)).toBe(false);
    expect((await verOferta(u.id, 'card')).abrir).toBe(false);
  });

  it('quem só viu o preço pelo cadeado ainda recebe; quem recusou o up, não', async () => {
    const u = nova();
    expect((await verOferta(u.id, 'cadeado')).abrir).toBe(true);
    expect(await mostra(u.id)).toBe(true);
    await recusar(u.id, 'up');
    expect(await mostra(u.id)).toBe(false);
    expect((await verOferta(u.id, 'card')).abrir).toBe(false);
  });

  it('6 dias sem o guia não; com empresa e app, sim; 7 dias, sim', async () => {
    const seis = nova({ created_at: diasAtras(6) });
    expect(await mostra(seis.id)).toBe(false);
    expect((await verOferta(seis.id, 'card')).abrir).toBe(false);
    empresa(seis.id);
    expect(await mostra(seis.id)).toBe(false);
    seis.app_instalado_em = iso(AGORA);
    expect(await mostra(seis.id)).toBe(true);
    expect(await mostra(nova({ created_at: diasAtras(7) }).id)).toBe(true);
  });

  it('empresa sem CNPJ não conta como guia feito', async () => {
    const u = nova({ created_at: diasAtras(6), app_instalado_em: iso(AGORA) });
    empresa(u.id, null);
    expect(await mostra(u.id)).toBe(false);
  });

  it('a data vem do cartão ou do Pix antes da criação da conta; QR expirado não envelhece ninguém', async () => {
    const cartao = nova({ created_at: diasAtras(400) });
    semear('sales', { email: cartao.email, card_passed_at: diasAtras(2) });
    expect(await mostra(cartao.id)).toBe(false);
    const pix = nova({ created_at: diasAtras(400) });
    semear('asaas_pix_assinaturas', { email: pix.email, created_at: diasAtras(9), status: 'ativo' });
    expect(await mostra(pix.id)).toBe(true);
    const qr = nova({ created_at: diasAtras(400) });
    semear('asaas_pix_assinaturas', { email: qr.email, created_at: diasAtras(30), status: 'expirado' });
    semear('asaas_pix_assinaturas', { email: qr.email, created_at: diasAtras(1), status: 'ativo' });
    expect(await mostra(qr.id)).toBe(false);
  });

  it('sem data nenhuma, mostra; leitura do guia que falha não gasta o card', async () => {
    expect(await mostra(nova({ created_at: null }).id)).toBe(true);
    const u = nova({ app_instalado_em: iso(AGORA) });
    falhas.tabelaInstavel.add('company');
    expect((await verOferta(u.id, 'card')).abrir).toBe(false);
    falhas.tabelaInstavel.clear();
    expect((await verOferta(u.id, 'card')).abrir).toBe(true);
  });
});
