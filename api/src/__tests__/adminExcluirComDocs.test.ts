import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { banco } from './_bancoFalso';

// Excluir conta: o `nexus_parceiros` cai em cascata com o usuário. Se a empresa tem documentos, a exclusão é recusada para os
// arquivos não ficarem órfãos no bucket. Dados inventados.

vi.mock('../middleware/auth', () => ({ authMiddleware: (_q: unknown, _r: unknown, n: () => void) => n() }));
vi.mock('../middleware/adminAuth', () => ({ adminMiddleware: (_q: unknown, _r: unknown, n: () => void) => n() }));
vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('../utils/supabaseGerador', async () => ({ supabaseGerador: { from: (await import('./_bancoFalso')).supabase.from } }));

import adminRouter from '../routes/admin';

const app = express();
app.use(express.json());
app.use('/admin', adminRouter);

const USUARIO = '00000000-0000-4000-8000-0000000000a1';
const EMPRESA = '00000000-0000-4000-8000-0000000000b1';
const EMAIL = 'conta@exemplo.com';
const doc = (id: string) => ({ id, slot: 'outros', caminho: `parceiro/${EMPRESA}/${id}.pdf`, mime: 'application/pdf', bytes: 10, em: '2026-12-01T00:00:00Z', por: 'x' });
const comDocumentos = () => banco.poe('system_state', {
  key: `docs_cliente:parceiro:${EMPRESA}`, updated_at: '2026-12-01T00:00:00Z',
  value: { arquivos: [doc('00000000-0000-4000-8000-0000000000c1'), doc('00000000-0000-4000-8000-0000000000c2')] },
});
const ehParceiro = () => banco.poe('nexus_parceiros', { id: EMPRESA, user_id: USUARIO, empresa: 'Empresa Ficticia' });
const apagou = () => banco.escritas.filter((e) => e.op === 'delete').map((e) => e.tabela);

beforeEach(() => {
  banco.reset();
  process.env.BOOTSTRAP_KEY = 'chave-de-teste';
  banco.poe('users', { id: USUARIO, email: EMAIL });
  banco.poe('company', { user_id: USUARIO, nome: 'Empresa Ficticia' });
});

describe.each([
  ['/admin/users/delete'],
  ['/admin/users/delete-bootstrap?key=chave-de-teste'],
])('POST %s', (rota) => {
  const excluir = () => request(app).post(rota).send({ email: EMAIL });

  it('empresa parceira com documentos: 409 e nada é apagado', async () => {
    ehParceiro();
    comDocumentos();
    const r = await excluir();
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ erro: 'parceiro_tem_documentos', total: 2 });
    expect(apagou()).toEqual([]);
    expect(banco.linhas('users')).toHaveLength(1);
    expect(banco.linhas('company')).toHaveLength(1);
  });

  it('falha ao conferir (parceiro ou documentos): 503 e nada é apagado', async () => {
    ehParceiro();
    comDocumentos();
    for (const chave of ['nexus_parceiros.select', 'system_state.select']) {
      banco.falhas[chave] = { erro: { code: '57014', message: 'x' }, uma: true };
      const r = await excluir();
      expect(r.status, chave).toBe(503);
      expect(r.body, chave).toEqual({ erro: 'nao_consegui_conferir_documentos' });
    }
    expect(apagou()).toEqual([]);
    expect(banco.linhas('users')).toHaveLength(1);
  });

  it('quem não é parceiro, e parceiro sem documento, são excluídos como antes', async () => {
    const r = await excluir();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, user_id: USUARIO, deleted: { company: expect.any(Number), users: expect.any(Number) } });
    expect(banco.linhas('users')).toHaveLength(0);

    banco.poe('users', { id: USUARIO, email: EMAIL });
    ehParceiro();
    expect((await excluir()).status).toBe(200);
    expect(banco.linhas('users')).toHaveLength(0);
  });
});
