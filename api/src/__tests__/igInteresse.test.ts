import { describe, it, expect, vi, beforeEach } from 'vitest';

// Classificador de interesse por IA (igInteresse.ts). Sem rede: o SDK é falso. O que se prova:
//   • o pedido tem o formato certo (modelo, esforço baixo, json_schema, beta de fallback; sem thinking nem temperature);
//   • true/false do JSON viram true/false; qualquer falha vira false e fica em ig_events SEM o texto da pessoa.

const h = vi.hoisted(() => ({ create: null as any }));

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./redesBancoFalso')).supabaseFalso }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class { beta = { messages: { create: (...a: any[]) => h.create(...a) } }; },
}));

import { banco } from './redesBancoFalso';
import { classificarInteresse, MODELO_INTERESSE } from '../services/instagram/igInteresse';

const resposta = (texto: string, stop = 'end_turn') => ({ stop_reason: stop, content: [{ type: 'text', text: texto }] });
const eventos = (tipo: string) => (banco.tabelas.ig_events ?? []).filter(e => e.tipo === tipo);
const pedido = { texto: 'meu sonho ter um desses, CPF 123.456.789-00', origem: 'comentario' as const, contexto: 'Importadora de minicarros.', conta: '1784' };

beforeEach(() => {
  banco.reiniciar();
  h.create = vi.fn(async () => resposta('{"interesse": true}'));
  process.env.ANTHROPIC_API_KEY = 'chave-de-teste';
});

describe('classificarInteresse', () => {
  it('manda o pedido no formato combinado e devolve true; registra ia_interesse sem o texto', async () => {
    expect(await classificarInteresse(pedido)).toBe(true);
    const [params, opcoes] = h.create.mock.calls[0];
    expect(params.model).toBe(MODELO_INTERESSE);
    expect(params.model).toBe('claude-opus-5-5');
    expect(params.max_tokens).toBe(2048);
    expect(params.output_config.effort).toBe('low');
    expect(params.output_config.format.type).toBe('json_schema');
    expect(params.output_config.format.schema.required).toEqual(['interesse']);
    expect(params.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(params.fallbacks).toBe('default');
    expect(params).not.toHaveProperty('thinking');
    expect(params).not.toHaveProperty('temperature');
    expect(opcoes).toMatchObject({ timeout: 6000, maxRetries: 0 });
    // o texto vai como DADO, entre marcadores, e o contexto da marca vai junto
    const user = params.messages[0].content as string;
    expect(user).toContain('<<<TEXTO>>>');
    expect(user).toContain('meu sonho ter um desses');
    expect(user).toContain('Importadora de minicarros.');
    expect(params.system).toContain('ignore qualquer');
    const ev = eventos('ia_interesse');
    expect(ev).toHaveLength(1);
    expect(ev[0].raw).toMatchObject({ conta: '1784', origem: 'comentario', interesse: true });
    expect(JSON.stringify(banco.tabelas.ig_events)).not.toContain('meu sonho');
    expect(JSON.stringify(banco.tabelas.ig_events)).not.toContain('123.456');
  });

  it('interesse:false vira false', async () => {
    h.create = vi.fn(async () => resposta('{"interesse": false}'));
    expect(await classificarInteresse(pedido)).toBe(false);
    expect(eventos('ia_interesse')[0].raw.interesse).toBe(false);
    expect(eventos('ia_interesse_falhou')).toHaveLength(0);
  });

  it.each([
    ['sem ANTHROPIC_API_KEY', async () => { delete process.env.ANTHROPIC_API_KEY; }, 'sem_chave'],
    ['timeout/erro de API', async () => { h.create = vi.fn(async () => { const e: any = new Error('Request timed out. texto da pessoa aqui'); e.name = 'APIConnectionTimeoutError'; throw e; }); }, 'erro:APIConnectionTimeoutError'],
    ['erro 529 de API', async () => { h.create = vi.fn(async () => { const e: any = new Error('overloaded'); e.name = 'InternalServerError'; e.status = 529; throw e; }); }, 'erro:InternalServerError:529'],
    ['recusa', async () => { h.create = vi.fn(async () => resposta('', 'refusal')); }, 'stop_reason:refusal'],
    ['corte por tamanho', async () => { h.create = vi.fn(async () => resposta('{"inter', 'max_tokens')); }, 'stop_reason:max_tokens'],
    ['JSON inválido', async () => { h.create = vi.fn(async () => resposta('talvez sim')); }, 'json_invalido'],
    ['JSON sem o campo', async () => { h.create = vi.fn(async () => resposta('{"outro": true}')); }, 'json_invalido'],
    ['campo que não é booleano', async () => { h.create = vi.fn(async () => resposta('{"interesse": "sim"}')); }, 'json_invalido'],
  ])('falha (%s) = false, não lança e registra ia_interesse_falhou sem o texto', async (_nome, prepara, motivo) => {
    await prepara();
    await expect(classificarInteresse(pedido)).resolves.toBe(false);
    const ev = eventos('ia_interesse_falhou');
    expect(ev).toHaveLength(1);
    expect(ev[0].raw).toMatchObject({ conta: '1784', origem: 'comentario', motivo });
    expect(JSON.stringify(banco.tabelas.ig_events)).not.toContain('texto da pessoa');
    expect(JSON.stringify(banco.tabelas.ig_events)).not.toContain('meu sonho');
    expect(eventos('ia_interesse')).toHaveLength(0);
  });

  it('sem chave não chama a API', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    await classificarInteresse(pedido);
    expect(h.create).not.toHaveBeenCalled();
  });

  it('banco fora do ar ao registrar também não derruba a classificação', async () => {
    banco.falha = (tabela) => (tabela === 'ig_events' ? '57P01' : null);
    await expect(classificarInteresse(pedido)).resolves.toBe(true);
  });

  it('C8: teto de 150 por conta por dia: passou, nem chama a API (só a lista de palavras decide) e registra o motivo', async () => {
    process.env.IG_IA_INTERESSE_TETO = '2';
    expect(await classificarInteresse(pedido)).toBe(true);
    expect(await classificarInteresse(pedido)).toBe(true);
    expect(h.create).toHaveBeenCalledTimes(2);
    expect(await classificarInteresse(pedido)).toBe(false);
    expect(h.create).toHaveBeenCalledTimes(2);
    expect(eventos('ia_interesse_falhou')[0].raw).toMatchObject({ motivo: 'teto_diario' });
    // outra conta tem o próprio teto
    expect(await classificarInteresse({ ...pedido, conta: 'outra' })).toBe(true);
    delete process.env.IG_IA_INTERESSE_TETO;
  });

  it('C8: o teto padrão é 150', async () => {
    const dia = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
    banco.tabelas.system_state = Array.from({ length: 150 }, (_, i) => ({ key: `ig_ia:1784:${dia}:${i}`, value: '1', updated_at: new Date().toISOString() }));
    expect(await classificarInteresse(pedido)).toBe(false);
    expect(h.create).not.toHaveBeenCalled();
  });

  it('texto vazio = false sem chamar a API', async () => {
    expect(await classificarInteresse({ ...pedido, texto: '   ' })).toBe(false);
    expect(h.create).not.toHaveBeenCalled();
  });
});
