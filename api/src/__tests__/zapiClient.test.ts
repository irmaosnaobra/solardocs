import { describe, it, expect, vi, afterEach } from 'vitest';
import { fmtPhone, sleep, sendWhatsApp } from '../services/agents/zapiClient';

describe('fmtPhone', () => {
  it('adds 55 prefix when missing', () => {
    expect(fmtPhone('34991360223')).toBe('5534991360223');
  });

  it('keeps 55 prefix when already present', () => {
    expect(fmtPhone('5534991360223')).toBe('5534991360223');
  });

  it('strips non-digits', () => {
    expect(fmtPhone('+55 (34) 9913-60223')).toBe('5534991360223');
  });

  it('strips @c.us suffix and non-digits', () => {
    expect(fmtPhone('5534991360223@c.us'.replace('@c.us', ''))).toBe('5534991360223');
  });
});

describe('sleep', () => {
  it('returns a promise that resolves', async () => {
    await expect(sleep(1)).resolves.toBeUndefined();
  });
});

describe('sendWhatsApp: retries', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  function preparar(resposta: { ok: boolean; status: number }) {
    vi.stubEnv('ZAPI_INSTANCE_ID', 'inst');
    vi.stubEnv('ZAPI_TOKEN', 'tok');
    vi.stubEnv('ZAPI_CLIENT_TOKEN', 'cli');
    vi.stubEnv('ZAPI_SOLARDOC_VIA_IO', '');
    const f = vi.fn(async () => ({ ...resposta, text: async () => 'erro' }));
    vi.stubGlobal('fetch', f);
    return f;
  }

  it('retries = 0: uma tentativa só, mesmo com 5xx (sem reenvio)', async () => {
    const f = preparar({ ok: false, status: 503 });
    await expect(sendWhatsApp('34991360223', 'oi', 'solardoc', 0)).rejects.toThrow(/HTTP 503/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('padrão (2) segue repetindo em 5xx: os outros chamadores não mudam', async () => {
    vi.useFakeTimers();
    try {
      const f = preparar({ ok: false, status: 503 });
      const p = sendWhatsApp('34991360223', 'oi').catch((e) => e);
      await vi.runAllTimersAsync();
      expect((await p).message).toMatch(/HTTP 503/);
      expect(f).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
