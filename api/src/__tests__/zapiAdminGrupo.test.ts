import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// /zapi-admin/io/send-text: grupo interno so passa se estiver na lista fixa
// (ou em ZAPI_IO_GRUPOS_PERMITIDOS) e sai como "<digitos>-group". Antes, o id do
// grupo virava so digitos e a Z-API respondia "Phone number does not exist".

vi.mock('../utils/supabase', () => ({ supabase: { from: () => ({}) } }));

import zapiAdminRouter from '../routes/zapiAdmin';

const app = express();
app.use(express.json());
app.use('/zapi-admin', zapiAdminRouter);

const KEY = 'ZAPI_IO_2026_BOOTSTRAP';
const VENDAS = '120363420421710389';
const AGENDAMENTO = '120363424419098566';

const fetchMock = vi.fn();
const original = { ...process.env };

beforeEach(() => {
  process.env.ZAPI_INSTANCE_ID_IO = 'inst';
  process.env.ZAPI_TOKEN_IO = 'tok';
  process.env.ZAPI_CLIENT_TOKEN_IO = 'cli';
  delete process.env.ZAPI_IO_GRUPOS_PERMITIDOS;
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ status: 200, text: async () => '{"zaapId":"1"}' });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  process.env = { ...original };
});

const enviar = (phone: string) =>
  request(app).post('/zapi-admin/io/send-text').query({ key: KEY, phone }).send({ message: 'oi' });

const corpoEnviado = () => JSON.parse(fetchMock.mock.calls[0][1].body);

describe('/zapi-admin/io/send-text com grupo', () => {
  it('grupo permitido (-group) sai como <digitos>-group', async () => {
    const r = await enviar(`${VENDAS}-group`);
    expect(r.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(corpoEnviado()).toEqual({ phone: `${VENDAS}-group`, message: 'oi' });
  });

  it('grupo permitido no formato @g.us tambem sai como <digitos>-group', async () => {
    await enviar(`${AGENDAMENTO}@g.us`);
    expect(corpoEnviado().phone).toBe(`${AGENDAMENTO}-group`);
  });

  it('grupo fora da lista da 400 e nao chama a Z-API', async () => {
    const r = await enviar('120363999999999999-group');
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('grupo nao permitido');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ZAPI_IO_GRUPOS_PERMITIDOS soma grupos a lista fixa', async () => {
    process.env.ZAPI_IO_GRUPOS_PERMITIDOS = '120363111111111111, 120363222222222222';
    await enviar('120363222222222222-group');
    expect(corpoEnviado().phone).toBe('120363222222222222-group');
    fetchMock.mockClear();
    await enviar(`${VENDAS}-group`);
    expect(corpoEnviado().phone).toBe(`${VENDAS}-group`);
  });

  it('telefone comum segue so com digitos', async () => {
    await enviar('+55 (34) 99816-5040');
    expect(corpoEnviado()).toEqual({ phone: '5534998165040', message: 'oi' });
  });

  it('sem a chave volta 403 e nao chama a Z-API', async () => {
    const r = await request(app).post('/zapi-admin/io/send-text').query({ key: 'x', phone: `${VENDAS}-group` }).send({ message: 'oi' });
    expect(r.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
