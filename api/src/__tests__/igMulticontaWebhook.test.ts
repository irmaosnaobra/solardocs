import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';

// Várias contas no webhook e no OAuth (02/12/2026). Sem rede: o banco é o falso em memória, e o motor
// (handleComment/handleMessage) é espião. Aqui se prova:
//   1) o `entry.id` do webhook escolhe a conta; conta desconhecida ou desligada é ignorada e fica em ig_events;
//   2) o callback do OAuth grava por ig_user_id: reconectar a IO atualiza a linha 1; conta nova entra numa linha
//      NOVA e DESLIGADA, e a linha 1 não é tocada.

const IO = '17841475845665007';
const NX = '17841400099999999';

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./redesBancoFalso')).supabaseFalso }));
vi.mock('../services/instagram/igClient', async () => {
  const real = await vi.importActual<any>('../services/instagram/igClient');
  return {
    ...real,
    verifyHmac: () => true,
    exchangeCode: vi.fn(async () => ({ token: 'curto', userId: '' })),
    exchangeLongToken: vi.fn(async () => ({ token: 'longo-novo', expiresIn: 5184000 })),
    getMe: vi.fn(async () => ({ user_id: IO, username: 'irmaosnaobra__' })),
    subscribeApps: vi.fn(async () => {}),
  };
});
vi.mock('../services/instagram/igEngine', () => ({
  handleComment: vi.fn(async () => {}),
  handleMessage: vi.fn(async () => {}),
  drainIgQueue: vi.fn(async () => ({})),
}));

import request from 'supertest';
import { banco } from './redesBancoFalso';
import router from '../routes/instagram';
import { handleComment, handleMessage } from '../services/instagram/igEngine';
import { getMe, subscribeApps, sendDM } from '../services/instagram/igClient';

const app = express();
app.use('/instagram/webhook', express.raw({ type: '*/*' }));
app.use('/instagram', router);

const envia = (body: any) =>
  request(app).post('/instagram/webhook').set('Content-Type', 'application/json').send(JSON.stringify(body));
const comentario = (entryId: string) => ({
  object: 'instagram',
  entry: [{ id: entryId, changes: [{ field: 'comments', value: { id: 'c1', text: 'quero', from: { id: 'P1' } } }] }],
});
const eventos = () => (banco.tabelas.ig_events ?? []).filter(e => e.tipo === 'conta_desconhecida');

beforeEach(() => {
  banco.reiniciar();
  vi.clearAllMocks();
  banco.tabelas.ig_config = [
    { id: 1, ig_user_id: IO, username: 'irmaosnaobra__', access_token: 'tk-io', token_expires_at: '2026-12-31T00:00:00.000Z', ativo: true, marca: 'io' },
    { id: 2, ig_user_id: NX, username: 'nexusimportacoes_', access_token: 'tk-nx', ativo: true, marca: 'nexus', pausa_humano_horas: 12 },
    { id: 3, ig_user_id: '17841400011111111', username: 'parada', access_token: 'tk-off', ativo: false },
    { id: 4, ig_user_id: '17841400055555555', username: 'sem_pausa', access_token: 'tk-sp', ativo: true },
  ];
});

describe('webhook: a conta vem do entry.id', () => {
  it('entry.id da IO segue o fluxo de sempre, com a conta padrão', async () => {
    const r = await envia(comentario(IO));
    expect(r.status).toBe(200);
    expect(handleComment).toHaveBeenCalledTimes(1);
    expect(vi.mocked(handleComment).mock.calls[0][1]).toMatchObject({ ig_user_id: IO, padrao: true, pausa_humano_horas: null });
    expect(eventos()).toHaveLength(0);
  });

  it('entry.id da NEXUS chega ao motor como conta NÃO padrão, com o token e a pausa dela', async () => {
    await envia({ object: 'instagram', entry: [{ id: NX, messaging: [{ sender: { id: 'P1' }, message: { mid: 'm1', text: 'oi' } }] }] });
    expect(handleMessage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(handleMessage).mock.calls[0][1]).toMatchObject({ ig_user_id: NX, padrao: false, token: 'tk-nx', pausa_humano_horas: 12 });
  });

  it('C5: conta de fora sem pausa_humano_horas na linha chega com pausa de 24 h', async () => {
    await envia({ object: 'instagram', entry: [{ id: '17841400055555555', messaging: [{ sender: { id: 'P1' }, message: { mid: 'm3', text: 'oi' } }] }] });
    expect(vi.mocked(handleMessage).mock.calls[0][1]).toMatchObject({ padrao: false, pausa_humano_horas: 24 });
  });

  it('C2: entry.id que não é de nenhuma conta conhecida vai pra IA padrão (a IO nunca fica muda) e registra o id', async () => {
    const r = await envia(comentario('999000111'));
    expect(r.status).toBe(200);
    expect(handleComment).toHaveBeenCalledTimes(1);
    expect(vi.mocked(handleComment).mock.calls[0][1]).toMatchObject({ ig_user_id: IO, padrao: true });
    const ev = (banco.tabelas.ig_events ?? []).filter(e => e.tipo === 'entry_id_desconhecido');
    expect(ev).toHaveLength(1);
    expect(ev[0].raw).toMatchObject({ id: '999000111' });
    expect(eventos()).toHaveLength(0);
  });

  it('C2: o mesmo id desconhecido é registrado no máximo uma vez por hora', async () => {
    await envia(comentario('999000111'));
    await envia(comentario('999000111'));
    expect((banco.tabelas.ig_events ?? []).filter(e => e.tipo === 'entry_id_desconhecido')).toHaveLength(1);
    expect(handleComment).toHaveBeenCalledTimes(2);                  // e as duas viraram atendimento da IO
  });

  it('C2: NEXUS INATIVA é ignorada e registrada; NÃO cai na IO', async () => {
    await envia(comentario('17841400011111111'));
    await envia({ object: 'instagram', entry: [{ id: '17841400011111111', messaging: [{ sender: { id: 'P1' }, recipient: { id: '17841400011111111' }, message: { mid: 'm5', text: 'oi' } }] }] });
    expect(handleComment).not.toHaveBeenCalled();
    expect(handleMessage).not.toHaveBeenCalled();
    expect(eventos()).toHaveLength(2);
    expect(eventos()[0].raw).toMatchObject({ motivo: 'desligada' });
  });

  it('C2: DM com entry.id desconhecido mas recipient.id da NEXUS conectada vai pra NEXUS', async () => {
    await envia({ object: 'instagram', entry: [{ id: '555', messaging: [{ sender: { id: 'P1' }, recipient: { id: NX }, message: { mid: 'm6', text: 'oi' } }] }] });
    expect(vi.mocked(handleMessage).mock.calls[0][1]).toMatchObject({ ig_user_id: NX, padrao: false });
  });

  it('C2: DM com entry.id desconhecido e recipient.id da IO (o dado real) vai pra IO', async () => {
    await envia({ object: 'instagram', entry: [{ id: '555', messaging: [{ sender: { id: 'P1' }, recipient: { id: IO }, message: { mid: 'm7', text: 'oi' } }] }] });
    expect(vi.mocked(handleMessage).mock.calls[0][1]).toMatchObject({ ig_user_id: IO, padrao: true });
  });

  it('C2: eco usa o sender.id (a nossa conta): eco da NEXUS vai pra NEXUS', async () => {
    await envia({ object: 'instagram', entry: [{ id: '555', messaging: [{ sender: { id: NX }, recipient: { id: 'P1' }, message: { mid: 'm8', text: 'x', is_echo: true } }] }] });
    expect(vi.mocked(handleMessage).mock.calls[0][1]).toMatchObject({ ig_user_id: NX, padrao: false });
  });

  it('C2: DM de conta inativa pelo recipient.id (entry.id desconhecido) também é ignorada', async () => {
    await envia({ object: 'instagram', entry: [{ id: '555', messaging: [{ sender: { id: 'P1' }, recipient: { id: '17841400011111111' }, message: { mid: 'm9', text: 'oi' } }] }] });
    expect(handleMessage).not.toHaveBeenCalled();
    expect(eventos()).toHaveLength(1);
  });

  it('entry sem id cai na conta padrão (compatibilidade)', async () => {
    await envia({ entry: [{ messaging: [{ sender: { id: 'P1' }, message: { mid: 'm2', text: 'oi' } }] }] });
    expect(handleMessage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(handleMessage).mock.calls[0][1]).toMatchObject({ padrao: true });
  });

  it('um entry de conta desligada não derruba o entry bom que vem junto', async () => {
    await envia({ object: 'instagram', entry: [
      { id: '17841400011111111', changes: [{ field: 'comments', value: { id: 'c9', text: 'x', from: { id: 'P9' } } }] },
      { id: IO, changes: [{ field: 'comments', value: { id: 'c10', text: 'quero', from: { id: 'P1' } } }] },
    ] });
    expect(handleComment).toHaveBeenCalledTimes(1);
    expect(eventos()).toHaveLength(1);
  });
});

describe('OAuth: upsert por ig_user_id', () => {
  const linha = (id: number) => banco.tabelas.ig_config!.find(r => r.id === id)!;

  it('reconectar a IO atualiza a linha 1 (token novo) e não cria linha', async () => {
    vi.mocked(getMe).mockResolvedValueOnce({ user_id: IO, username: 'irmaosnaobra__' });
    const r = await request(app).get('/instagram/oauth/callback?code=abc');
    expect(r.status).toBe(302);
    expect(r.headers.location).toContain('ig=conectado');
    expect(linha(1).access_token).toBe('longo-novo');
    expect(banco.tabelas.ig_config).toHaveLength(4);
    expect(subscribeApps).toHaveBeenCalledWith(IO, 'longo-novo');
  });

  it('conta NOVA entra numa linha nova, DESLIGADA, e a linha 1 fica como estava', async () => {
    vi.mocked(getMe).mockResolvedValueOnce({ user_id: '17841400077777777', username: 'outra_loja' });
    const r = await request(app).get('/instagram/oauth/callback?code=abc');
    expect(r.status).toBe(302);
    expect(r.headers.location).toContain('ig=conta-nova');
    expect(banco.tabelas.ig_config).toHaveLength(5);
    const nova = banco.tabelas.ig_config!.find(x => x.ig_user_id === '17841400077777777')!;
    expect(nova).toMatchObject({ ativo: false, username: 'outra_loja', access_token: 'longo-novo' });
    expect(nova.id).not.toBe(1);
    expect(linha(1)).toMatchObject({ ig_user_id: IO, access_token: 'tk-io', username: 'irmaosnaobra__' });   // intacta
    expect(subscribeApps).toHaveBeenCalledWith('17841400077777777', 'longo-novo');
  });

  it('reconectar a NEXUS atualiza a linha dela e NÃO muda o ativo', async () => {
    vi.mocked(getMe).mockResolvedValueOnce({ user_id: NX, username: 'nexusimportacoes_' });
    await request(app).get('/instagram/oauth/callback?code=abc');
    expect(linha(2)).toMatchObject({ access_token: 'longo-novo', ativo: true, pausa_humano_horas: 12 });
    expect(linha(1).access_token).toBe('tk-io');
  });

  it('primeira conexão da vida (linha 1 sem ig_user_id) continua virando a conta padrão', async () => {
    banco.tabelas.ig_config = [{ id: 1, ig_user_id: null, access_token: null }];
    vi.mocked(getMe).mockResolvedValueOnce({ user_id: IO, username: 'irmaosnaobra__' });
    await request(app).get('/instagram/oauth/callback?code=abc');
    expect(banco.tabelas.ig_config).toHaveLength(1);
    expect(banco.tabelas.ig_config![0]).toMatchObject({ id: 1, ig_user_id: IO, access_token: 'longo-novo' });
  });
});

describe('C6: todo envio grava o message_id no livro curto do robô', () => {
  it('conta COM pausa humana (NEXUS): sendDM real registra ig_bot_mid:<message_id> (o eco dele não vira "humano respondeu")', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ message_id: 'mid-9', recipient_id: 'P1' }), { status: 200 }));
    const r = await sendDM(NX, 'P1', { text: 'oi' }, 'tk-nx');
    f.mockRestore();
    expect(r.message_id).toBe('mid-9');
    expect(banco.tabelas.system_state!.some(x => x.key === 'ig_bot_mid:mid-9')).toBe(true);
  });

  it('conta SEM pausa humana efetiva (a IO de hoje): nada é gravado', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ message_id: 'mid-10', recipient_id: 'P1' }), { status: 200 }));
    await sendDM(IO, 'P1', { text: 'oi' }, 'tk-io');
    f.mockRestore();
    expect((banco.tabelas.system_state ?? []).some(x => String(x.key).startsWith('ig_bot_mid:'))).toBe(false);
  });
});
