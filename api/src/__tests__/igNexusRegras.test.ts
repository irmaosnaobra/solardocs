import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Ajustes do motor para a NEXUS (04/12/2026): tipos de match `palavra` e `palavra_pergunta`, letra repetida, confirmação
// na DM sem card, hostil da outra conta (escrita com número, crítica, spam) e IA só no que sobra. A conta padrão (IO)
// segue como sempre: os controles de IO ficam junto de cada ajuste.

const IO = '17841475845665007';
const NX = '17841400099999999';

const h = vi.hoisted(() => {
  process.env.META_SYSTEM_USER_TOKEN = 'tk';
  process.env.IG_AUTOMACAO_ENABLED = 'true';
  return { automacoes: [] as any[] };
});

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabase', async () => ({ supabase: (await import('./redesBancoFalso')).supabaseFalso }));
vi.mock('../utils/supabaseGerador', () => ({
  supabaseGerador: { from: () => ({ select: () => ({ eq: async () => ({ data: h.automacoes }) }) }) },
  geradorComServiceKey: false,
}));
vi.mock('../services/agenda/manychatLeadService', () => ({ ingestManychatLead: vi.fn(async () => ({ ok: true })) }));
vi.mock('../services/agents/zapiClient', () => ({ sendWhatsApp: vi.fn(), solardocViaIo: () => false }));
vi.mock('../services/io/prospeccaoConversaIg', () => ({ tratarRespostaProspeccao: vi.fn(async () => false) }));
vi.mock('../services/instagram/igIa', () => ({ responderComIa: vi.fn(async () => false), conversaAtiva: vi.fn(async () => false) }));
vi.mock('../services/instagram/igInteresse', () => ({ classificarInteresse: vi.fn(async () => false) }));
vi.mock('../services/instagram/igClient', async () => {
  const real = await vi.importActual<any>('../services/instagram/igClient');
  return {
    ...real,
    igEnv: () => ({ enabled: true, appId: 'a', appSecret: 's', redirectUri: '', verifyToken: '' }),
    getIgConfig: vi.fn(async () => ({ id: 1, access_token: 'tk-io', ig_user_id: '17841475845665007' })),
    sendPrivateReply: vi.fn(async () => ({ message_id: 'm-1' })),
    sendDM: vi.fn(async () => ({ message_id: 'm-1' })),
    replyToComment: vi.fn(async () => ({ id: 'r1' })),
    pessoaSegue: vi.fn(async () => null),
  };
});

import { banco } from './redesBancoFalso';
import { handleMessage, handleComment, decidirComentario, tratarHostil } from '../services/instagram/igEngine';
import { classificarHostil } from '../services/instagram/igHostil';
import { classificarInteresse } from '../services/instagram/igInteresse';
import { sendWhatsApp } from '../services/agents/zapiClient';
import type { IgConta } from '../services/instagram/igClient';

const contaIO: IgConta = { id: 1, ig_user_id: IO, token: 'tk-io', padrao: true, pausa_humano_horas: null };
const contaNX: IgConta = { id: 2, ig_user_id: NX, token: 'tk-nx', padrao: false, pausa_humano_horas: null, marca: 'nexus' };

const base = {
  nome: 'x', ativo: true, gatilhos: { comment: true, dm: true }, palavras_chave: [] as string[], match_tipo: 'qualquer', post_id: null,
  respostas_publicas: [], dm_boas_vindas: 'Valeu! Aqui está.', botao_rotulo: 'Ver agora', link_url: 'https://nexus.example/carros',
  lembrete_texto: null, lembrete_horas: 24, prioridade: 100, midias: [], fallback: false, produto: null, gate_off: true,
};
const linha = (id: string, extra: Record<string, any> = {}) => ({ ...base, id, ...extra });
const casa = (a: any, texto: string): boolean => decidirComentario([a], { texto, semRede: true }) !== null;

const fila = () => banco.tabelas.ig_queue ?? [];
const eventos = (tipo: string) => (banco.tabelas.ig_events ?? []).filter(e => e.tipo === tipo);

beforeEach(() => {
  banco.reiniciar();
  h.automacoes = [];
  vi.mocked(classificarInteresse).mockReset(); vi.mocked(classificarInteresse).mockResolvedValue(false);
  vi.mocked(sendWhatsApp).mockClear();
  process.env.IG_SPACING_MIN_MS = '0';
  process.env.IG_SPACING_MAX_MS = '0';
  delete process.env.IG_OCULTAR_HOSTIL;
  banco.tabelas.ig_config = [
    { id: 1, ig_user_id: IO, access_token: 'tk-io', ativo: true },
    { id: 2, ig_user_id: NX, access_token: 'tk-nx', ativo: true },
  ];
});
afterEach(() => { delete process.env.IG_OCULTAR_HOSTIL; });

// ── 1) palavra e palavra_pergunta ─────────────────────────────────────────────────────────────────────
describe('match_tipo palavra / palavra_pergunta', () => {
  const pergunta = linha('p', { conta_ig_id: NX, match_tipo: 'palavra_pergunta', palavras_chave: ['valor', 'preço', '=quanto', 'r$'] });
  const palavra = linha('w', { conta_ig_id: NX, match_tipo: 'palavra', palavras_chave: ['valor', '=quanto'] });

  it('"Qual o valor?" casa; "Quanto?" casa com =quanto; "quanto tempo demora" não casa =quanto', () => {
    expect(casa(pergunta, 'Qual o valor?')).toBe(true);
    expect(casa(pergunta, 'Quanto?')).toBe(true);
    expect(casa(pergunta, 'quanto ??')).toBe(true);
    expect(casa(pergunta, 'Quanto')).toBe(true);
    expect(casa(palavra, 'quanto tempo demora')).toBe(false);
  });

  it('palavra inteira: "valorizar" não casa "valor"', () => {
    expect(casa(pergunta, 'vai valorizar muito')).toBe(false);
    expect(casa(palavra, 'vai valorizar muito')).toBe(false);
    expect(casa(palavra, 'qual o valor')).toBe(true);
  });

  it('"r$" casa "quanto em R$?" e "r$50" (borda só do lado que é letra/número)', () => {
    expect(casa(pergunta, 'quanto em R$?')).toBe(true);
    expect(casa(linha('r', { conta_ig_id: NX, match_tipo: 'palavra', palavras_chave: ['r$'] }), 'sai por r$50')).toBe(true);
    expect(casa(linha('r2', { conta_ig_id: NX, match_tipo: 'palavra', palavras_chave: ['r$'] }), 'sai por R$ 50')).toBe(true);
  });

  it('palpite: número de valor sem "?" não casa; com "?" casa', () => {
    expect(casa(pergunta, 'R$ 80 mil fácil')).toBe(false);
    expect(casa(pergunta, 'uns 80 mil reais, valor justo')).toBe(false);
    expect(casa(pergunta, 'valor 2026')).toBe(false);
    expect(casa(pergunta, 'valor 1.500')).toBe(false);
    expect(casa(pergunta, 'uns 80 mil, o valor?')).toBe(true);
    expect(casa(pergunta, 'qual o valor em r$?')).toBe(true);
    expect(casa(pergunta, 'valor em r$')).toBe(true);                 // "R$" sem número não é palpite
  });

  it('palpite: telefone não conta como valor, e palavra de pergunta (qual, quanto, qto, qnt) tira o texto de palpite', () => {
    expect(casa(pergunta, 'qual o valor me chama 34999123456')).toBe(true);
    expect(casa(pergunta, 'tenho 50 mil de entrada, qual o valor')).toBe(true);
    expect(casa(pergunta, 'valor? uns 80 mil')).toBe(true);
    expect(casa(pergunta, 'qto sai, tenho 80 mil')).toBe(false);          // sem termo da linha: continua não casando
    expect(casa(linha('s', { conta_ig_id: NX, match_tipo: 'palavra_pergunta', palavras_chave: ['sair'] }), 'acho que vai sair uns 80 mil')).toBe(false);
    expect(casa(linha('s2', { conta_ig_id: NX, match_tipo: 'palavra_pergunta', palavras_chave: ['sair'] }), 'quanto vai sair, tenho 80 mil')).toBe(true);
    expect(casa(pergunta, 'R$ 80 mil fácil')).toBe(false);
  });

  it('palavra (sem _pergunta) não tem a trava de palpite', () => {
    expect(casa(palavra, 'valor 2026 sem pergunta')).toBe(true);
  });

  it('texto com mais de 140 caracteres não casa em palavra_pergunta (e casa em palavra)', () => {
    const t150 = 'Eu estava vendo o canal de vocês faz tempo e achei muito legal tudo isso que vocês fazem, sempre com carro bonito, só queria saber o preço agora';
    expect(t150.length).toBeGreaterThan(140);
    expect(casa(linha('w1', { conta_ig_id: NX, match_tipo: 'palavra_pergunta', palavras_chave: ['preço'] }), t150)).toBe(false);
    expect(casa(linha('w2', { conta_ig_id: NX, match_tipo: 'palavra', palavras_chave: ['preço'] }), t150)).toBe(true);
  });

  it('palavras_excluir continua valendo antes de tudo', () => {
    expect(casa({ ...pergunta, palavras_excluir: ['nao quero'] }, 'nao quero saber o valor?')).toBe(false);
  });
});

// ── 2) letras repetidas ───────────────────────────────────────────────────────────────────────────────
describe('letras repetidas só em linha com conta_ig_id', () => {
  it('"Queroooo" casa interesse com "quero" na linha da NEXUS', () => {
    expect(casa(linha('i', { conta_ig_id: NX, match_tipo: 'interesse', palavras_chave: ['quero'] }), 'Queroooo')).toBe(true);
    expect(casa(linha('k', { conta_ig_id: NX, match_tipo: 'palavra', palavras_chave: ['k'] }), 'kkkk')).toBe(true);
  });
  it('linha sem conta_ig_id (IO) segue como hoje: "Queroooo" não casa "quero" em interesse', () => {
    expect(casa(linha('i', { match_tipo: 'interesse', palavras_chave: ['quero'] }), 'Queroooo')).toBe(false);
    expect(casa(linha('c', { match_tipo: 'contem', palavras_chave: ['quero'] }), 'Queroooo')).toBe(true);   // contem: por trecho, igual a hoje
  });
  it('"qualquer" não muda', () => {
    expect(casa(linha('q', { conta_ig_id: NX }), 'aaaaa')).toBe(true);
  });
});

// ── 3) confirmação na DM da outra conta ───────────────────────────────────────────────────────────────
describe('DM da NEXUS: só confirmação não ganha card', () => {
  const dm = (texto: string, de: string) => ({ sender: { id: de }, recipient: { id: NX }, message: { mid: 'm-' + de, text: texto } });
  const ligar = () => { h.automacoes = [linha('qualquer', { conta_ig_id: NX, gatilhos: { dm: true } })]; };

  it.each(['Já fiz', 'Sim!', 'ja sim', 'acredito que já fiz', 'ok obrigado', 'Já me cadastrei 👍', 'Obrigadooo', 'Já fiz, valeu!'])(
    '"%s" é confirmação: grava dm_confirmacao e não enfileira', async (texto) => {
      ligar();
      await handleMessage(dm(texto, 'PC'), contaNX);
      expect(fila().filter(r => r.tipo === 'dm')).toHaveLength(0);
      const ev = eventos('dm_confirmacao');
      expect(ev).toHaveLength(1);
      expect(ev[0].raw).toMatchObject({ conta: NX, pessoa: 'PC' });
    });

  it.each(['não', 'ainda não', 'sim, quero', 'sim mas qual o valor?', 'quero o link', '👍'])(
    '"%s" NÃO é confirmação: segue o fluxo e recebe o card', async (texto) => {
      ligar();
      await handleMessage(dm(texto, 'PN'), contaNX);
      expect(eventos('dm_confirmacao')).toHaveLength(0);
      expect(fila().filter(r => r.tipo === 'dm')).toHaveLength(1);
    });

  it('com o card já travado (1 a cada 72 h), "Já fiz" também só vira dm_confirmacao e a fila não cresce', async () => {
    ligar();
    await handleMessage(dm('oi', 'PT'), contaNX);
    expect(fila().filter(r => r.tipo === 'dm')).toHaveLength(1);
    const antes = fila().length;
    await handleMessage({ sender: { id: 'PT' }, recipient: { id: NX }, message: { mid: 'm-PT-2', text: 'Já fiz' } }, contaNX);
    expect(fila()).toHaveLength(antes);
    expect(eventos('dm_confirmacao')).toHaveLength(1);
    expect(eventos('dedup_card')).toHaveLength(0);
  });

  it('toque de botão (quick_reply com payload) com texto "Sim" NÃO é descartado como confirmação', async () => {
    ligar();
    await handleMessage({ sender: { id: 'PQ' }, recipient: { id: NX }, message: { mid: 'm-PQ', text: 'Sim', quick_reply: { payload: 'IG_AUTO:qualquer' } } }, contaNX);
    expect(eventos('dm_confirmacao')).toHaveLength(0);
    expect(fila().filter(r => r.tipo === 'dm')).toHaveLength(1);
  });

  it('conta padrão (IO): "Já fiz" continua indo pelo fluxo de sempre, sem dm_confirmacao', async () => {
    h.automacoes = [linha('qualquer', { gatilhos: { dm: true } })];
    await handleMessage({ sender: { id: 'PI' }, recipient: { id: IO }, message: { mid: 'm-io', text: 'Já fiz' } }, contaIO);
    expect(eventos('dm_confirmacao')).toHaveLength(0);
    expect(fila().filter(r => r.tipo === 'dm')).toHaveLength(1);
  });
});

// ── 4) hostil na outra conta ──────────────────────────────────────────────────────────────────────────
describe('classificarHostil com outraConta', () => {
  const nx = { outraConta: true };

  it('sem opts o comportamento é o de hoje (IO e Facebook)', () => {
    expect(classificarHostil('0t4r10').hostil).toBe(false);
    expect(classificarHostil('m3rd4').hostil).toBe(false);
    expect(classificarHostil('esses carros são vendidos a preço lixo lá fora')).toMatchObject({ hostil: true, tipo: 'xingamento', termo: 'lixo' });
    expect(classificarHostil('Veja 🔥🔥').hostil).toBe(false);
    expect(classificarHostil('Información al +58 412 1234567').hostil).toBe(false);
    expect(classificarHostil('gangue do PT').hostil).toBe(false);
    expect(classificarHostil('Luladrão').hostil).toBe(false);
    expect(classificarHostil('0t4r10', { outraConta: false }).hostil).toBe(false);
  });

  it('escrita com número: "0t4r10" e "m3rd4" são xingamento só com outraConta; "171" e anos não mudam', () => {
    expect(classificarHostil('0t4r10', nx)).toMatchObject({ hostil: true, tipo: 'xingamento', termo: 'otario' });
    expect(classificarHostil('que m3rd4', nx)).toMatchObject({ hostil: true, tipo: 'xingamento', termo: 'merda' });
    expect(classificarHostil('171', nx)).toMatchObject({ hostil: true, tipo: 'acusacao' });
    expect(classificarHostil('carro 2026 por 4 mil?', nx).hostil).toBe(false);
  });

  it('xingamentos a mais: trouxa, trouxas, Luladrão, gangue do PT', () => {
    expect(classificarHostil('Quem compra é trouxa', nx)).toMatchObject({ hostil: true, tipo: 'xingamento', termo: 'trouxa' });
    expect(classificarHostil('uns trouxas', nx).tipo).toBe('xingamento');
    expect(classificarHostil('Luladrão', nx)).toMatchObject({ hostil: true, tipo: 'xingamento', termo: 'luladrao' });
    expect(classificarHostil('gangue do PT', nx)).toMatchObject({ hostil: true, tipo: 'xingamento', termo: 'gangue' });
  });

  it('"lixo" vira crítica; outro xingamento tem prioridade sobre ela', () => {
    expect(classificarHostil('esses carros são vendidos a preço lixo lá fora', nx)).toEqual({ hostil: true, tipo: 'critica', termo: 'lixo' });
    expect(classificarHostil('esse lixo é uma merda', nx)).toMatchObject({ tipo: 'xingamento', termo: 'merda' });
  });

  it('spam: alfabeto não latino, telefone de outro país e só "veja"', () => {
    expect(classificarHostil('سلام عزیزم چطوری', nx)).toMatchObject({ hostil: true, tipo: 'spam' });
    expect(classificarHostil('Привет, как дела', nx)).toMatchObject({ hostil: true, tipo: 'spam' });
    expect(classificarHostil('Información al +58 412 1234567', nx)).toMatchObject({ hostil: true, tipo: 'spam' });
    expect(classificarHostil('Veja 🔥🔥', nx)).toMatchObject({ hostil: true, tipo: 'spam', termo: 'veja' });
  });

  it('telefone brasileiro digitado com "+" no lugar do DDI, e números soltos com "+", NÃO são spam', () => {
    for (const t of ['+34 99123-4567', 'meu zap +34999123456', '+1 000 000 de views', 'nota 10 +10 (2026)', '+55 34 99999-9999', '+34 3234-5678']) {
      expect(classificarHostil(t, nx).hostil, t).toBe(false);
    }
  });

  it('telefone de outro país é spam', () => {
    for (const t of ['Información al +58 412 1234567', '+1 305 555 1234', '+44 20 7946 0958']) {
      expect(classificarHostil(t, nx), t).toMatchObject({ hostil: true, tipo: 'spam', termo: 'telefone estrangeiro' });
    }
  });

  it('não é spam: telefone +55, "veja" numa frase, acento ou emoji, e "É golpe?" continua dúvida', () => {
    expect(classificarHostil('+55 34 99999-9999', nx).hostil).toBe(false);
    expect(classificarHostil('veja o vídeo de novo', nx).hostil).toBe(false);
    expect(classificarHostil('Qual o valor do carro? 🔥', nx).hostil).toBe(false);
    expect(classificarHostil('É golpe?', nx).hostil).toBe(false);
  });
});

describe('tratarHostil: crítica e spam', () => {
  const p = (tipo: string) => ({ canal: 'Instagram (nexus)', commentId: 'c1', quem: '@x', texto: 'texto', h: { tipo, termo: 't' }, ocultar: vi.fn(async () => {}) });

  it('crítica NÃO oculta (mesmo com IG_OCULTAR_HOSTIL=true) e o aviso diz que ficou visível', async () => {
    process.env.IG_OCULTAR_HOSTIL = 'true';
    const arg = p('critica');
    await tratarHostil(arg);
    expect(arg.ocultar).not.toHaveBeenCalled();
    expect(sendWhatsApp).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(sendWhatsApp).mock.calls[0][1])).toMatch(/Crítica ao produto.*visível/);
    expect(eventos('hostil')).toHaveLength(1);
  });

  it('spam registra o evento, oculta (com a variável ligada) e NÃO manda WhatsApp', async () => {
    process.env.IG_OCULTAR_HOSTIL = 'true';
    const arg = p('spam');
    await tratarHostil(arg);
    expect(arg.ocultar).toHaveBeenCalledWith('c1');
    expect(sendWhatsApp).not.toHaveBeenCalled();
    expect(eventos('hostil')).toHaveLength(1);
  });

  it('spam sem a variável: só registra, não oculta e não avisa', async () => {
    const arg = p('spam');
    await tratarHostil(arg);
    expect(arg.ocultar).not.toHaveBeenCalled();
    expect(sendWhatsApp).not.toHaveBeenCalled();
  });

  it('xingamento: como hoje (oculta com a variável e manda WhatsApp)', async () => {
    process.env.IG_OCULTAR_HOSTIL = 'true';
    const arg = p('xingamento');
    await tratarHostil(arg);
    expect(arg.ocultar).toHaveBeenCalledTimes(1);
    expect(sendWhatsApp).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(sendWhatsApp).mock.calls[0][1])).toMatch(/ocultado/);
  });
});

describe('ocultar automático só na NEXUS (sem IG_OCULTAR_HOSTIL)', () => {
  const com = (texto: string, id = 'c1') => ({ id, text: texto, from: { id: 'P9', username: 'ana' }, media: { id: 'M1' } });
  const rodar = async (texto: string, conta: IgConta) => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await handleComment(com(texto), conta);
    const usadas = f.mock.calls.map(c => String(c[0]));
    f.mockRestore();
    return usadas.filter(u => u.includes('hide=true'));
  };

  it('NEXUS: xingamento oculta com o token da NEXUS', async () => {
    const o = await rodar('Quem compra é trouxa', contaNX);
    expect(o).toHaveLength(1);
    expect(o[0]).toContain('tk-nx');
    expect(o[0]).not.toContain('tk-io');
  });

  it('NEXUS: spam oculta com o token da NEXUS e não manda WhatsApp', async () => {
    const o = await rodar('Привет, как дела', contaNX);
    expect(o).toHaveLength(1);
    expect(o[0]).toContain('tk-nx');
    expect(sendWhatsApp).not.toHaveBeenCalled();
  });

  it('NEXUS: crítica NÃO oculta', async () => {
    const o = await rodar('esses carros são vendidos a preço lixo lá fora', contaNX);
    expect(o).toHaveLength(0);
  });

  it('NEXUS sem token: não oculta (e não usa o token da IO)', async () => {
    const o = await rodar('Quem compra é trouxa', { ...contaNX, token: undefined as any });
    expect(o).toHaveLength(0);
  });

  it('IO: xingamento NÃO oculta (como hoje)', async () => {
    const o = await rodar('seus ladrões, golpe, otário', contaIO);
    expect(o).toHaveLength(0);
  });

  it('IO com IG_OCULTAR_HOSTIL=true: oculta (como hoje)', async () => {
    process.env.IG_OCULTAR_HOSTIL = 'true';
    const o = await rodar('seus ladrões, golpe, otário', contaIO);
    expect(o).toHaveLength(1);
  });

  it('tratarHostil direto: sempreOcultar oculta xingamento, mas não crítica', async () => {
    const ocultar = vi.fn(async () => {});
    await tratarHostil({ canal: 'x', commentId: 'c1', quem: '@x', texto: 't', h: { tipo: 'xingamento' }, ocultar, sempreOcultar: true });
    expect(ocultar).toHaveBeenCalledTimes(1);
    await tratarHostil({ canal: 'x', commentId: 'c2', quem: '@x', texto: 't', h: { tipo: 'critica' }, ocultar, sempreOcultar: true });
    expect(ocultar).toHaveBeenCalledTimes(1);
  });
});

// ── 5) IA só no que sobra ─────────────────────────────────────────────────────────────────────────────
describe('IA de interesse só no que sobra (outra conta)', () => {
  const interesse = (conta: string | null) => linha('i', { ...(conta ? { conta_ig_id: conta } : {}), match_tipo: 'interesse', palavras_chave: ['preco'], ia_contexto: 'Minicarros.' });
  const dm = (texto: string, id = 'P1') => ({ sender: { id }, message: { mid: 'm-' + id + texto.length, text: texto } });
  const com = (texto: string, id = 'c1') => ({ id, text: texto, from: { id: 'P9', username: 'ana' }, media: { id: 'M1' } });

  it('NEXUS: "top demais" e só menções não chamam a IA (DM e comentário)', async () => {
    h.automacoes = [interesse(NX)];
    await handleMessage(dm('top demais'), contaNX);
    await handleMessage(dm('@fulano @ciclano', 'P2'), contaNX);
    await handleComment(com('@fulano @ciclano olha isso aqui'), contaNX);
    await handleComment(com('top demais', 'c2'), contaNX);
    expect(classificarInteresse).not.toHaveBeenCalled();
  });

  it('NEXUS: pergunta curta ("tem em Uberlândia?", 2 palavras com "?") chama a IA; sem "?" não', async () => {
    h.automacoes = [interesse(NX)];
    await handleMessage(dm('tem em Uberlândia?', 'P6'), contaNX);
    expect(classificarInteresse).toHaveBeenCalledTimes(1);
    await handleMessage(dm('tem Uberlândia', 'P7'), contaNX);
    await handleMessage(dm('@fulano @ciclano?', 'P8'), contaNX);
    expect(classificarInteresse).toHaveBeenCalledTimes(1);
  });

  it('NEXUS: link e texto de 400+ caracteres não chamam a IA', async () => {
    h.automacoes = [interesse(NX)];
    await handleMessage(dm('olha https://exemplo.com/um/link/bem/grande', 'P3'), contaNX);
    await handleMessage(dm('carro lindo demais '.repeat(25), 'P4'), contaNX);
    expect(classificarInteresse).not.toHaveBeenCalled();
  });

  it('NEXUS: "achei muito interessante esse carrinho elétrico" chama a IA', async () => {
    h.automacoes = [interesse(NX)];
    await handleMessage(dm('achei muito interessante esse carrinho elétrico'), contaNX);
    expect(classificarInteresse).toHaveBeenCalledTimes(1);
  });

  it('conta padrão (IO): "top demais" chama a IA como hoje', async () => {
    h.automacoes = [interesse(null)];
    await handleMessage({ sender: { id: 'P5' }, message: { mid: 'm-io-ia', text: 'top demais' } }, contaIO);
    expect(classificarInteresse).toHaveBeenCalledTimes(1);
  });
});
