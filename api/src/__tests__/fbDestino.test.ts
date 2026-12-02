import { describe, it, expect } from 'vitest';

import { automacaoDoDestino } from '../services/instagram/fbComentarios';

// Recorte das automações reais (só o que a regra olha).
const AUTOS = [
  { id: 'eletro', link_url: 'https://solardoc.app/io/eletroposto?src=ig&utm_source=instagram' },
  { id: 'solar', link_url: 'https://solardoc.app/simular?utm_source=instagram&utm_medium=dm' },
  { id: 'kit', link_url: 'https://solardoc.app/kit?utm_source=instagram' },
  { id: 'bike', link_url: 'https://wa.me/5534998165040' },
  { id: 'menu', link_url: null },
];

describe('produto do anúncio manda no Facebook', () => {
  it('anúncio do eletroposto responde com a automação do eletroposto', () => {
    // O link do anúncio vem sem os utm que a automação tem — casa mesmo assim.
    expect(automacaoDoDestino('https://solardoc.app/io/eletroposto', AUTOS)?.id).toBe('eletro');
    expect(automacaoDoDestino('https://solardoc.app/kit', AUTOS)?.id).toBe('kit');
  });

  it('anúncio de produto sem automação aqui (LimpaPro) é PULADO, não vira menu', () => {
    // 9 dos 18 anúncios ativos da Página são LimpaPro. Responder com
    // "SOLAR / ELETROPOSTO / BIKE" seria falar de outro produto com quem
    // perguntou de limpeza de placa.
    expect(automacaoDoDestino('https://limpapro.solardoc.app/', AUTOS)).toBe('pular');
    expect(automacaoDoDestino('https://pay.kiwify.com.br/pEC1YJP', AUTOS)).toBe('pular');
  });

  it('anúncio de clique-pra-Messenger não diz o produto: cai no roteamento por palavra-chave', () => {
    expect(automacaoDoDestino('http://fb.me/', AUTOS)).toBeNull();
    expect(automacaoDoDestino('', AUTOS)).toBeNull();
    expect(automacaoDoDestino('https://m.me/irmaosnaobra', AUTOS)).toBeNull();
  });
});

describe('o destino mais específico ganha, não o primeiro da lista', () => {
  const SIMULACAO = { id: 'simulacao', link_url: 'https://solardoc.app/io/solar' };
  const SOLARDOC = { id: 'solardoc', link_url: 'https://solardoc.app' };

  it('solardoc.app/ vai para a SolarDoc, em qualquer ordem', () => {
    expect(automacaoDoDestino('https://solardoc.app/', [SIMULACAO, SOLARDOC])?.id).toBe('solardoc');
    expect(automacaoDoDestino('https://solardoc.app/', [SOLARDOC, SIMULACAO])?.id).toBe('solardoc');
  });

  it('link igual ganha; entre iguais, a primeira da lista', () => {
    const outra = { id: 'outra', link_url: 'https://solardoc.app/?utm_source=x' };
    expect(automacaoDoDestino('https://solardoc.app/io/solar', [SOLARDOC, SIMULACAO])?.id).toBe('simulacao');
    expect(automacaoDoDestino('https://solardoc.app', [outra, SOLARDOC])?.id).toBe('outra');
  });

  it('automação é prefixo do destino: o prefixo mais longo ganha', () => {
    const longa = { id: 'longa', link_url: 'https://solardoc.app/io' };
    const mais = { id: 'mais', link_url: 'https://solardoc.app/io/solar' };
    const d = 'https://solardoc.app/io/solar/obrigado';
    expect(automacaoDoDestino(d, [SOLARDOC, longa, mais])?.id).toBe('mais');
    expect(automacaoDoDestino(d, [mais, longa, SOLARDOC])?.id).toBe('mais');
  });

  it('destino é prefixo da automação: o link mais curto ganha', () => {
    const curta = { id: 'curta', link_url: 'https://solardoc.app/io/solar' };
    const comprida = { id: 'comprida', link_url: 'https://solardoc.app/io/solar/extra' };
    expect(automacaoDoDestino('https://solardoc.app/io', [comprida, curta])?.id).toBe('curta');
    expect(automacaoDoDestino('https://solardoc.app/io', [curta, comprida])?.id).toBe('curta');
  });

  it('sem automação do produto devolve pular; destino vazio devolve null', () => {
    expect(automacaoDoDestino('https://limpapro.solardoc.app/', [SIMULACAO, SOLARDOC])).toBe('pular');
    expect(automacaoDoDestino('', [SIMULACAO, SOLARDOC])).toBeNull();
  });
});

// ── Facebook com o fluxo novo (linha com quick_reply): manda o card direto, sem pedir toque ────────────
import { payloadPrivadoFacebook } from '../services/instagram/fbComentarios';
import { decidirComentario } from '../services/instagram/igEngine';

describe('Facebook: private reply com a linha nova de comentário', () => {
  const base = { ativo: true, prioridade: 100, midias: [], fallback: false, produto: null, respostas_publicas: [], botoes: null, cartoes: null };
  const TOQUE: any = { ...base, id: 'toque', gatilhos: { dm: true }, match_tipo: 'exato', palavras_chave: ['quero o link'],
    dm_boas_vindas: 'Obrigado pelo comentário! ⚡ Aqui são os Irmãos na Obra\nEscolha solar ou eletroposto e a equipe entra em contato com prioridade.',
    botao_rotulo: 'Quero me cadastrar', link_url: 'https://solardoc.app/io/interesse' };
  const COMENTARIO: any = { ...base, id: 'com', gatilhos: { comment: true }, match_tipo: 'interesse', palavras_chave: ['quero', 'preco'], palavras_excluir: ['nao quero'],
    dm_boas_vindas: 'Obrigado pelo comentário!\nToque no botão abaixo e te mando o link para você se cadastrar.', botao_rotulo: null, link_url: null,
    quick_reply: { rotulo: 'Quero o link', automacao_id: 'toque' } };
  const ANTIGA: any = { ...base, id: 'antiga', gatilhos: { comment: true }, match_tipo: 'contem', palavras_chave: ['quero'],
    dm_boas_vindas: 'Show! Aqui está o link.', botao_rotulo: 'Ver agora', link_url: 'https://solardoc.app/simular' };

  it('"quero" + linha nova: a private reply leva o card com o botão de link (sem "toque no botão")', () => {
    const autos = [TOQUE, COMENTARIO];
    const a = decidirComentario(autos, { texto: 'quero', mediaId: 'p1', ehAnuncio: false });
    expect(a?.id).toBe('com');
    const payload = payloadPrivadoFacebook(a, autos);
    expect(payload.button).toEqual({ url: 'https://solardoc.app/io/interesse', title: 'Quero me cadastrar' });
    expect(payload.quick_replies).toBeUndefined();
    expect(JSON.stringify(payload)).not.toMatch(/Toque no bot/i);
  });

  it('linha antiga, sem quick_reply: igual a hoje', () => {
    const payload = payloadPrivadoFacebook(ANTIGA, [ANTIGA, TOQUE, COMENTARIO]);
    expect(payload).toEqual({ text: 'Show! Aqui está o link.', button: { url: 'https://solardoc.app/simular', title: 'Ver agora' } });
  });

  it('linha apontada sumiu: cai no payload da própria linha (não quebra)', () => {
    expect(payloadPrivadoFacebook(COMENTARIO, [COMENTARIO]).text).toMatch(/^Obrigado pelo comentário/);
  });
});
