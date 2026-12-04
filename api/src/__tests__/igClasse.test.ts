import { describe, it, expect, vi, beforeEach } from 'vitest';

// Classificador de 5 classes (igClasse.ts). SDK falso. Prova: formato do pedido, classes e confiança lidas do JSON,
// qualquer falha vira `conversa` (silêncio) sem lançar e sem o texto da pessoa no ig_events, teto diário, e que o
// booleano de interesse deriva da classe só com IG_CLASSES_ON.

const h = vi.hoisted(() => ({ create: null as any }));

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./redesBancoFalso')).supabaseFalso }));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class { beta = { messages: { create: (...a: any[]) => h.create(...a) } }; },
}));

import { banco } from './redesBancoFalso';
import { classificarClasse, MODELO_CLASSE } from '../services/instagram/igClasse';
import { classificarInteresse } from '../services/instagram/igInteresse';

const resposta = (obj: unknown, stop = 'end_turn') => ({ stop_reason: stop, content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] });
const falhas = () => (banco.tabelas.ig_events ?? []).filter(e => e.tipo === 'ia_classe_falhou');
const pedido = { texto: 'sou cliente e deu problema, CPF 123.456.789-00', origem: 'comentario' as const, contexto: 'Importadora de minicarros.', conta: '1784' };

beforeEach(() => {
  banco.reiniciar();
  h.create = vi.fn(async () => resposta({ classe: 'reclamacao', confianca: 0.91, motivo: 'diz ser cliente' }));
  process.env.ANTHROPIC_API_KEY = 'chave-de-teste';
  delete process.env.IG_CLASSES_ON;
  delete process.env.IG_IA_INTERESSE_TETO;
  delete process.env.IG_CLASSE_TETO_DIA;
});

describe('classificarClasse', () => {
  it('manda o pedido no formato combinado (mesmo modelo e timeout) e devolve classe, confiança e motivo', async () => {
    expect(await classificarClasse(pedido)).toEqual({ classe: 'reclamacao', confianca: 0.91, motivo: 'diz ser cliente' });
    const [params, opcoes] = h.create.mock.calls[0];
    expect(params.model).toBe(MODELO_CLASSE);
    expect(params.model).toBe('claude-opus-5-5');
    expect(params.output_config.format.schema.properties.classe.enum).toEqual(['interesse', 'hater', 'reclamacao', 'pergunta', 'conversa']);
    expect(params.output_config.format.schema.required).toEqual(['classe', 'confianca', 'motivo']);
    expect(params.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(params).not.toHaveProperty('thinking');
    expect(params).not.toHaveProperty('temperature');
    expect(opcoes).toMatchObject({ timeout: 6000, maxRetries: 0 });
    expect(params.messages[0].content).toContain('<<<TEXTO>>>');
    expect(params.system).toContain('Preço é sempre interesse');
    expect(params.system).toContain('ignore qualquer');
    expect(falhas()).toHaveLength(0);
  });

  it('confiança fora de 0..1 é cortada; motivo longo é cortado', async () => {
    h.create = vi.fn(async () => resposta({ classe: 'interesse', confianca: 7, motivo: 'm'.repeat(500) }));
    const r = await classificarClasse(pedido);
    expect(r.confianca).toBe(1);
    expect(r.motivo).toHaveLength(120);
  });

  it.each([
    ['sem ANTHROPIC_API_KEY', async () => { delete process.env.ANTHROPIC_API_KEY; }, 'sem_chave'],
    ['timeout', async () => { h.create = vi.fn(async () => { throw Object.assign(new Error('Request timed out. texto da pessoa aqui'), { name: 'APIConnectionTimeoutError' }); }); }, 'erro:APIConnectionTimeoutError'],
    ['recusa', async () => { h.create = vi.fn(async () => resposta('', 'refusal')); }, 'stop_reason:refusal'],
    ['JSON inválido', async () => { h.create = vi.fn(async () => resposta('talvez')); }, 'json_invalido'],
    ['classe fora da lista', async () => { h.create = vi.fn(async () => resposta({ classe: 'spam', confianca: 0.9, motivo: 'x' })); }, 'json_invalido'],
    ['confiança que não é número', async () => { h.create = vi.fn(async () => resposta({ classe: 'hater', confianca: 'alta', motivo: 'x' })); }, 'json_invalido'],
  ])('falha (%s) = conversa em silêncio, não lança e registra sem o texto', async (_n, prepara, motivo) => {
    await prepara();
    const r = await classificarClasse(pedido);
    expect(r).toMatchObject({ classe: 'conversa', confianca: 0, falhou: motivo });
    expect(falhas()).toHaveLength(1);
    expect(falhas()[0].raw).toMatchObject({ conta: '1784', origem: 'comentario', motivo });
    expect(JSON.stringify(banco.tabelas.ig_events)).not.toContain('texto da pessoa');
    expect(JSON.stringify(banco.tabelas.ig_events)).not.toContain('123.456');
  });

  it('teto próprio (IG_CLASSE_TETO_DIA, padrão 400): passou, conversa sem chamar a IA', async () => {
    process.env.IG_CLASSE_TETO_DIA = '2';
    await classificarClasse(pedido); await classificarClasse(pedido);
    h.create.mockClear();
    const r = await classificarClasse(pedido);
    expect(r).toMatchObject({ classe: 'conversa', falhou: 'teto_diario' });
    expect(h.create).not.toHaveBeenCalled();
    expect((banco.tabelas.system_state ?? []).filter(x => x.key.startsWith('ig_classe:1784:'))).toHaveLength(2);
  });

  it('o livro é separado do da IA de interesse: o teto antigo não limita a classe e vice-versa', async () => {
    process.env.IG_IA_INTERESSE_TETO = '1';
    const dia = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
    (banco.tabelas.system_state ??= []).push({ key: `ig_ia:1784:${dia}:x`, value: '1', updated_at: new Date().toISOString() });
    expect((await classificarClasse(pedido)).falhou).toBeUndefined();
    expect((banco.tabelas.system_state ?? []).some(x => x.key.startsWith('ig_ia:1784:') && x.key !== `ig_ia:1784:${dia}:x`)).toBe(false);
  });

  it('o teto padrão é 400', async () => {
    const dia = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
    const livro = (banco.tabelas.system_state ??= []);
    for (let i = 0; i < 399; i++) livro.push({ key: `ig_classe:1784:${dia}:${i}`, value: '1', updated_at: new Date().toISOString() });
    expect((await classificarClasse(pedido)).falhou).toBeUndefined();          // a 400ª passa
    expect((await classificarClasse(pedido)).falhou).toBe('teto_diario');     // a 401ª não
  });
});

describe('classificarInteresse (booleano)', () => {
  it('com IG_CLASSES_ON, o COMENTÁRIO deriva da classe (teto próprio ig_classe:)', async () => {
    process.env.IG_CLASSES_ON = 'true';
    h.create = vi.fn(async () => resposta({ classe: 'interesse', confianca: 0.9, motivo: 'pede preço' }));
    expect(await classificarInteresse({ ...pedido, padrao: true })).toBe(true);
    h.create = vi.fn(async () => resposta({ classe: 'pergunta', confianca: 0.9, motivo: 'dúvida' }));
    expect(await classificarInteresse({ ...pedido, padrao: true })).toBe(false);
    expect((banco.tabelas.system_state ?? []).filter(x => x.key.startsWith('ig_classe:'))).toHaveLength(2);
  });

  it('R6: a NEXUS (padrao false, ou sem o campo) segue o classificador booleano de hoje e não gasta o teto de 400', async () => {
    process.env.IG_CLASSES_ON = 'true';
    for (const extra of [{ padrao: false }, {}]) {
      h.create = vi.fn(async () => resposta({ interesse: true }));
      expect(await classificarInteresse({ ...pedido, ...extra })).toBe(true);
      expect(h.create.mock.calls[0][0].output_config.format.schema.required).toEqual(['interesse']);
    }
    expect((banco.tabelas.system_state ?? []).filter(x => x.key.startsWith('ig_classe:'))).toHaveLength(0);
  });

  it('R2: a DM segue o classificador booleano de hoje (esquema booleano, livro ig_ia:, sem gastar o teto de 400)', async () => {
    process.env.IG_CLASSES_ON = 'true';
    h.create = vi.fn(async () => resposta({ interesse: true }));
    expect(await classificarInteresse({ ...pedido, origem: 'dm' })).toBe(true);
    expect(h.create.mock.calls[0][0].output_config.format.schema.required).toEqual(['interesse']);
    expect((banco.tabelas.system_state ?? []).filter(x => x.key.startsWith('ig_classe:'))).toHaveLength(0);
    expect((banco.tabelas.system_state ?? []).filter(x => x.key.startsWith('ig_ia:'))).toHaveLength(1);
  });

  it('R2: a DM estoura o teto de 150 de sempre sem mexer no livro dos comentários', async () => {
    process.env.IG_CLASSES_ON = 'true';
    process.env.IG_IA_INTERESSE_TETO = '1';
    h.create = vi.fn(async () => resposta({ interesse: true }));
    expect(await classificarInteresse({ ...pedido, origem: 'dm' })).toBe(true);
    expect(await classificarInteresse({ ...pedido, origem: 'dm' })).toBe(false);          // teto antigo
    delete process.env.IG_IA_INTERESSE_TETO;
  });

  it('desligada, é o classificador de sempre (esquema booleano)', async () => {
    h.create = vi.fn(async () => resposta({ interesse: true }));
    expect(await classificarInteresse(pedido)).toBe(true);
    expect(h.create.mock.calls[0][0].output_config.format.schema.required).toEqual(['interesse']);
  });
});
