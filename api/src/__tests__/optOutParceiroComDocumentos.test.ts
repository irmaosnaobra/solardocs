import { describe, it, expect, vi, beforeEach } from 'vitest';

// O PEDIDO DE PARAR pelo WhatsApp apaga a conta grátis. Se a conta é de um integrador com documentos anexados, apagar deixaria os
// arquivos órfãos no bucket: ela é só silenciada, como a do pagante. O que é enviado não muda. Dados inventados.

const h = vi.hoisted(() => ({ sendHuman: vi.fn(), logErro: vi.fn() }));

vi.mock('../utils/supabase', async () => ({ supabase: (await import('./_bancoFalso')).supabase }));
vi.mock('../utils/supabaseGerador', async () => ({ supabaseGerador: { from: (await import('./_bancoFalso')).supabase.from } }));
vi.mock('../utils/logger', () => ({ logger: { error: h.logErro, warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/anthropicClient', () => ({ novoAnthropic: () => ({ messages: { create: vi.fn() } }) }));
vi.mock('../services/agents/zapiClient', () => ({
  fmtPhone: (p: string) => p, sendHuman: h.sendHuman, sendImage: vi.fn(), sendWhatsApp: vi.fn(), linhaEmCooldown: () => false,
}));

import { banco } from './_bancoFalso';
import { handleIncomingWhatsApp } from '../services/agents/whatsapp/whatsappAgentService';

const FONE = '5534991110002';
const EMPRESA = '00000000-0000-4000-8000-0000000000b1';
const ARQ = '00000000-0000-4000-8000-0000000000c1';

const ehParceiro = () => banco.poe('nexus_parceiros', { id: EMPRESA, user_id: 'u1', empresa: 'Empresa Ficticia' });
const comDocumento = () => banco.poe('system_state', {
  key: `docs_cliente:parceiro:${EMPRESA}`, updated_at: '2026-12-01T00:00:00Z',
  value: { arquivos: [{ id: ARQ, slot: 'outros', caminho: `parceiro/${EMPRESA}/${ARQ}.pdf`, mime: 'application/pdf', bytes: 10, em: '2026-12-01T00:00:00Z', por: 'x' }] },
});
const pedeParaSair = () => handleIncomingWhatsApp(FONE, 'não quero mais, para de mandar', 'Ana', undefined, undefined, 'io');
const conta = () => banco.linhas('users').find((u) => u.id === 'u1');

beforeEach(() => {
  banco.reset();
  h.sendHuman.mockReset().mockResolvedValue(undefined);
  h.logErro.mockReset();
  banco.poe('users', { id: 'u1', email: 'ana@exemplo.com', plano: 'free', billing_status: null, whatsapp: FONE, whatsapp_opt_out: false, email_opt_out: false });
});

const silenciadaSemApagar = () => {
  expect(conta()).toMatchObject({ whatsapp_opt_out: true, email_opt_out: true });
  expect(banco.linhas('whatsapp_suppression')).toEqual([expect.objectContaining({ phone: FONE, user_deletado: false })]);
  expect(banco.escritas.filter((e) => e.tabela === 'users' && e.op === 'delete')).toEqual([]);
  expect(h.sendHuman).toHaveBeenCalledTimes(1);   // só a despedida de sempre
};

describe('pedido de parar de uma conta grátis', () => {
  it('parceiro com documento: não apaga, segue o caminho do pagante', async () => {
    ehParceiro();
    comDocumento();
    await pedeParaSair();
    silenciadaSemApagar();
  });

  it('falha ao conferir os documentos: não apaga', async () => {
    ehParceiro();
    banco.falhas['nexus_parceiros.select'] = { erro: { code: '57014', message: 'x' } };
    await pedeParaSair();
    silenciadaSemApagar();
    expect(h.logErro).toHaveBeenCalled();
  });

  it.each([['quem não é parceiro', false], ['parceiro sem documento', true]])('%s: apaga como sempre', async (_nome, parceiroSemDoc) => {
    if (parceiroSemDoc) ehParceiro();
    await pedeParaSair();
    expect(conta()).toBeUndefined();
    expect(banco.linhas('whatsapp_suppression')).toEqual([expect.objectContaining({ phone: FONE, user_deletado: true })]);
    expect(h.sendHuman).toHaveBeenCalledTimes(1);
  });
});
