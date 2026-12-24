import { describe, it, expect } from 'vitest';
import {
  limparRespostas, montarVitrine, decidirEMontar, cabe, montarObservacao, camposDoLead, blocoDaFicha, msDe,
  avisoDaEquipe, emojiDaNota, palavraDaNota,
  type Ocupacao,
} from '../services/io/solarQuiz';
import { confereAvisoCurto } from './_regraAvisoNilce';
import { decidirCaminho, caminhoDaFicha, ocupacaoDaFichaSolar, vaiParaTreino } from '../services/agenda/solarRota';

// Segunda-feira, 12/10/2026, 07:00 de Brasília. (12/10 é feriado nacional:
// Nossa Senhora Aparecida, então o primeiro dia útil é a terça 13/10.)
const AGORA = msDe('2026-10-12', '07:00');

const resp = (o: Record<string, unknown>) => limparRespostas({ tipo: 'empresa', urgencia: 'ja', ...o });

describe('limpar o que a página manda', () => {
  it('descarta valor que não está na lista e corta a cidade', () => {
    const r = limparRespostas({ conta: 'x', tipo: 'castelo', cidade: '  Catalão   GO  ', urgencia: 'ja' });
    expect(r.conta).toBeNull();
    expect(r.tipo).toBeNull();
    expect(r.cidade).toBe('Catalão GO');
    expect(r.urgencia).toBe('ja');
  });
});

// Respostas de quem está fechando (100 pontos) e de quem está no meio (77, pesos de 23/11/2026).
const QUENTE = { urgencia: 'ja', decisor: 'eu', pagamento: 'vista', imovel: 'proprio', concorrente: 'sim' };
const MORNO = { urgencia: '3meses', decisor: 'junto', pagamento: 'financiamento', imovel: 'proprio', concorrente: 'nao' };

describe('a vitrine', () => {
  it('pula o feriado e mostra dois dias úteis', () => {
    const dec = decidirCaminho({ conta: '400_800', cidade: 'Uberaba', ...MORNO });
    const dias = montarVitrine(dec, [], AGORA);
    expect(dias.map(d => d.ymd)).toEqual(['2026-10-13', '2026-10-14']);
    expect(dias[0].horas.every(x => x.dono === 'Nilce')).toBe(true);
    expect(dias[0].horas).toHaveLength(18);   // 08:00 a 16:30 em :00 e :30 (09/10)
  });
  it('lead novo de 2.000 kWh em Catalão: ligação do grupo 1200_2000 (Thiago, Nilce e Diego, desde 24/12/2026), a visita do Diego só como informação', () => {
    const dec = decidirCaminho({ conta: '1200_mais', cidade: 'Catalão', ...QUENTE });
    expect(dec).toMatchObject({ caminho: 'ligacao', candidatos: ['Thiago', 'Nilce', 'Diego'], qualifica: 'vistoria' });
    expect(montarVitrine(dec, [], AGORA)[0].horas.every(x => ['Thiago', 'Nilce', 'Diego'].includes(x.dono))).toBe(true);
  });
  it('visita em Catalão (cliente que já é do Diego): uma chegada por manhã, com o Diego saindo de Uberlândia', () => {
    const dec = decidirCaminho({ conta: '1200_mais', cidade: 'Catalão', ...QUENTE }, 'Diego');
    const dias = montarVitrine(dec, [], AGORA);
    expect(dias[0]).toEqual({ ymd: '2026-10-13', horas: [{ h: '09:30', dono: 'Diego' }] });   // sai 08:00, 80 min
  });
  it('a visita longa não cabe se a volta bate numa reunião do eletroposto', () => {
    const dec = decidirCaminho({ conta: '1200_mais', cidade: 'Patrocínio', ...QUENTE });
    // Patrocínio: 121 min de Uberlândia. Sai 07:30, chega 10:00, volta 13:01.
    const ep: Ocupacao = { dono: 'Diego', ini: msDe('2026-10-13', '12:00'), fim: msDe('2026-10-13', '12:30') };
    expect(cabe('vistoria', '2026-10-13', '10:00', 'Diego', dec, [], AGORA)).toBe(true);
    expect(cabe('vistoria', '2026-10-13', '10:00', 'Diego', dec, [ep], AGORA)).toBe(false);
  });
  it('não vende o que já passou nem visita sem antecedência', () => {
    const dec = decidirCaminho({ conta: '1200_mais', cidade: 'Uberlândia', ...QUENTE });
    const agora = msDe('2026-10-13', '08:10');
    expect(cabe('vistoria', '2026-10-13', '10:30', 'Diego', dec, [], agora)).toBe(false);   // menos de 3h
    expect(cabe('vistoria', '2026-10-13', '13:30', 'Diego', dec, [], agora)).toBe(true);
  });
  it('sem horário de visita, o Thiago atende; sem o Thiago, a Nilce liga (cliente que já é do Diego)', () => {
    const r = resp({ conta: '1200_mais', cidade: 'Catalão', ...QUENTE });
    const diegoCheio: Ocupacao[] = [{ dono: 'Diego', ini: AGORA, fim: AGORA + 20 * 86_400_000 }];
    const a = decidirEMontar(r, 'Diego', diegoCheio, AGORA);
    expect(a).toMatchObject({ semHorario: true, dec: { caminho: 'video', candidatos: ['Thiago'], qualifica: 'vistoria' } });
    const sociosCheios: Ocupacao[] = ['Thiago', 'Diego'].map(dono => ({ dono, ini: AGORA, fim: AGORA + 20 * 86_400_000 }));
    const b = decidirEMontar(r, 'Diego', sociosCheios, AGORA);
    expect(b.dec).toMatchObject({ caminho: 'ligacao', candidatos: ['Nilce'], qualifica: 'vistoria' });
    expect(b.dias[0].horas[0].dono).toBe('Nilce');
    expect(montarObservacao(r, b.dec, null, true)).toContain('SEM HORÁRIO DE VISITA DO DIEGO: marcar no atendimento');
  });
  it('lead novo: os sócios cheios, a vitrine fica com o próximo da lista que tem horário (a Nilce), nunca com quem está fora da tabela', () => {
    const r = resp({ conta: '1200_mais', cidade: 'Catalão', ...QUENTE });
    const sociosCheios: Ocupacao[] = ['Thiago', 'Diego'].map(dono => ({ dono, ini: AGORA, fim: AGORA + 20 * 86_400_000 }));
    const a = decidirEMontar(r, null, sociosCheios, AGORA);
    // O Thiago e o Diego sem horário: a vitrine cai na Nilce, a que sobra da tabela do 1200_2000.
    expect(a).toMatchObject({ semHorario: false, dono: 'Nilce', dec: { caminho: 'ligacao', candidatos: ['Thiago', 'Nilce', 'Diego'], qualifica: 'vistoria' } });
    // A visita que ele faria vai escrita na ficha, só como informação para quem atende.
    expect(montarObservacao(r, a.dec, null)).toContain('QUALIFICA PARA VISITA DO DIEGO');
  });
  it('curioso não ganha vitrine', () => {
    const r = resp({ conta: '1200_mais', cidade: 'Uberlândia', urgencia: 'pesquisando', decisor: 'outro', pagamento: 'naosei', imovel: 'alugado' });
    expect(decidirEMontar(r, null, [], AGORA)).toMatchObject({ dec: { caminho: 'curioso' }, dias: [] });
  });
});

describe('a ficha', () => {
  it('a primeira linha diz o caminho, leva a pontuação, e a agenda lê de volta o bloco certo (cliente do Diego)', () => {
    const r = resp({ conta: '1200_mais', cidade: 'Catalão-GO', ...QUENTE, decisor: 'junto' });
    const dec = decidirCaminho(r, 'Diego');
    const obs = montarObservacao(r, dec, { cep: '75701-000', rua: 'Rua A', numero: '55', bairro: 'Centro' });
    expect(obs.split('\n')[0]).toBe('LP SOLAR QUIZ · Comércio ou empresa · VISTORIA PRESENCIAL');
    expect(obs).toContain('Pontuação: 94/100 (prazo 35/35, decisor 14/20, pagamento 20/20, imóvel 15/15, orçamento 10/10)');
    expect(obs).toContain('Cidade: Catalão-GO · 108 km de Uberlândia pela estrada');
    expect(obs).toContain('Decisor: Decide com mais alguém (pedimos os dois na visita)');
    expect(obs).toContain('Endereço: Rua A, 55 · Centro · Catalão · CEP 75701-000');
    expect(obs).not.toMatch(/[—–]/);   // nada de travessão em texto que gente lê
    expect(caminhoDaFicha(obs)).toBe('vistoria');
    const q = '2026-10-13T09:30:00-03:00';
    const b = ocupacaoDaFichaSolar({ quando: q, vendedor_nome: 'Diego', created_by: 'lp_solar', cidade: 'Catalão-GO', observacao: obs })!;
    expect((b.fim - b.ini) / 60000).toBe(80 + 60 + 80);
    expect(blocoDaFicha({ quando: q, vendedor_nome: 'Diego', created_by: 'lp_solar', cidade: 'Catalão-GO', observacao: obs })).toEqual(b);
  });
  it('fora do raio fica escrito e o atendimento é do Thiago (cliente do Thiago)', () => {
    const r = resp({ conta: '1200_mais', cidade: 'Patos de Minas', ...QUENTE });
    const obs = montarObservacao(r, decidirCaminho(r, 'Thiago'), null);
    expect(obs.split('\n')[0]).toContain('ATENDIMENTO ONLINE');
    expect(obs).toContain('Cidade: Patos de Minas · sem visita presencial (fora do raio de 150 km), atende por ligação');
    expect(obs).not.toMatch(/FORA DO RAIO/);
  });
  it('os campos do lead têm os nomes que a tela Leads do Gerador procura, e os pontos', () => {
    const r = resp({ conta: '400_800', cidade: 'Uberlândia', ...MORNO });
    const campos = camposDoLead(r, decidirCaminho(r));
    const nomes = campos.map(f => f.name.toLowerCase());
    expect(nomes.some(n => n.includes('consum'))).toBe(true);
    expect(nomes.some(n => n.includes('urg'))).toBe(true);
    expect(nomes.some(n => n.includes('pagamento'))).toBe(true);
    expect(nomes.some(n => n.includes('decide'))).toBe(true);
    expect(nomes).toContain('caminho');
    expect(campos.find(f => f.name === 'Pontos')?.values[0]).toBe('77');
    // A composição da nota vai junto, no fim, e soma a nota.
    const partes = campos.filter(f => f.name.startsWith('Pontos do '));
    expect(partes.map(f => f.name)).toEqual(['Pontos do prazo', 'Pontos do decisor', 'Pontos do pagamento', 'Pontos do imóvel', 'Pontos do orçamento']);
    expect(partes.find(f => f.name === 'Pontos do prazo')?.values[0]).toBe('18/35');
    expect(partes.reduce((s, f) => s + Number(f.values[0].split('/')[0]), 0)).toBe(77);
    expect(campos.slice(-5)).toEqual(partes);
  });
  it('a distância do lead é de Uberlândia, a mesma da ficha (Catalão 108 km, não os 78 de Araguari)', () => {
    const r = resp({ conta: '1200_mais', cidade: 'Catalão', ...QUENTE });
    expect(camposDoLead(r, decidirCaminho(r)).find(f => f.name === 'Raio')?.values[0]).toBe('108 km');
  });
});

describe('outras fichas na agenda', () => {
  it('eletroposto vale 30 min, 15 na faixa de remarcação; o resto 15', () => {
    const t = (h: string) => `2026-10-13T${h}:00-03:00`;
    const dur = (a: Record<string, unknown>) => { const b = blocoDaFicha(a as never)!; return (b.fim - b.ini) / 60000; };
    expect(dur({ quando: t('14:00'), created_by: 'lp_eletroposto' })).toBe(30);
    expect(dur({ quando: t('14:15'), created_by: 'lp_eletroposto' })).toBe(15);
    expect(dur({ quando: t('14:15'), created_by: 'lead-meta' })).toBe(15);
  });
});

describe('o aviso no celular de quem atende', () => {
  const Q = '2026-10-13T09:30:00-03:00';
  const ficha = (r: ReturnType<typeof resp>, extra: Record<string, unknown> = {}, dono: string | null = null) => {
    const dec = decidirCaminho(r, dono);
    const obs = montarObservacao(r, dec, { cep: '75701-000', rua: 'Rua A', numero: '55', bairro: 'Centro' });
    return { observacao: obs, quando: Q, vendedor_nome: dec.candidatos[0], cliente_nome: 'Roberto Lima', cliente_telefone: '5534999990000', ...extra };
  };
  const RODAPE_EQUIPE = '_A Duda já chamou o cliente com o seu nome. O que for com você, ela passa aqui._';
  const RODAPE_THIAGO = '_A Duda não fala com este cliente. A primeira mensagem sai do seu WhatsApp (Thiago IA)._';
  const CABECALHO = /^☀️📞 \*SOLAR · LIGUE AGORA · NOTA \d+ · (MUITO QUENTE|QUENTE|BOM|MORNO|FRIO)\*$/;

  it('aviso do Thiago: o mesmo formato curto, e o rodapé diz que a Duda não fala com o cliente', () => {
    const f = ficha(resp({ conta: '1200_mais', cidade: 'Uberlândia', ...QUENTE }), {}, null);
    expect(f.vendedor_nome).toBe('Thiago');
    const t = avisoDaEquipe(f);
    const l = t.split('\n');
    expect(l[0]).toMatch(CABECALHO);
    expect(l.slice(-2)).toEqual([RODAPE_THIAGO, '_CRM: solardoc.app/gerador_']);
    expect(t).not.toContain('Logo em seguida a Duda manda');
    expect(t).not.toContain('Veja no CRM');
    confereAvisoCurto(t);
    // Sem nota (ficha antiga): o tipo do caminho, em maiúsculas, no lugar da nota.
    const antiga = avisoDaEquipe({ observacao: 'LP SOLAR QUIZ · Casa · LIGAÇÃO\nConta de luz: R$ 2.000 a R$ 5.000', quando: Q, vendedor_nome: 'Thiago', cliente_nome: 'Ana', cliente_telefone: '5534999990000' });
    expect(antiga.split('\n')[0]).toBe('☀️📞 *SOLAR · LIGUE AGORA · LIGAÇÃO*');
  });

  it('aviso da Nilce e da Giovanna: o mesmo "LIGUE AGORA" do Thiago, só o rodapé da Duda muda', () => {
    for (const conta of ['400_800', 'ate400']) {
      const f = ficha(resp({ conta, cidade: 'Uberlândia', ...QUENTE }), {}, null);
      expect(['Nilce', 'Giovanna']).toContain(f.vendedor_nome);
      const t = avisoDaEquipe(f);
      expect(t.split('\n')[0]).toMatch(CABECALHO);
      expect(t.split('\n').slice(-2)).toEqual([RODAPE_EQUIPE, '_CRM: solardoc.app/gerador_']);
      expect(t).not.toContain('NOVA LIGAÇÃO');
      confereAvisoCurto(t);
    }
  });

  it('o Thiago só difere da equipe na linha do rodapé da Duda', () => {
    const f = ficha(resp({ conta: '1200_mais', cidade: 'Uberlândia', ...QUENTE }), {}, 'Diego');
    const equipe = avisoDaEquipe({ ...f, vendedor_nome: 'Nilce' }).split('\n');
    const thiago = avisoDaEquipe({ ...f, vendedor_nome: 'Thiago' }).split('\n');
    expect(thiago).toHaveLength(equipe.length);
    const diferentes = equipe.map((l, i) => i).filter(i => equipe[i] !== thiago[i]);
    expect(diferentes).toEqual([equipe.length - 2]);
    expect(equipe[equipe.length - 2]).toBe(RODAPE_EQUIPE);
    expect(thiago[thiago.length - 2]).toBe(RODAPE_THIAGO);
  });

  it('a faixa da nota no emoji: 90 a 100 fogo duplo, 80 a 89 fogo, 70 a 79 verde, 60 a 69 amarelo, abaixo de 60 vermelho', () => {
    expect([100, 90, 89, 80, 79, 70, 69, 60, 59, 0].map(emojiDaNota)).toEqual(['🔥🔥', '🔥🔥', '🔥', '🔥', '🟢', '🟢', '🟡', '🟡', '🔴', '🔴']);
    expect([100, 90, 89, 80, 79, 70, 69, 60, 59, 0].map(palavraDaNota)).toEqual([
      'MUITO QUENTE', 'MUITO QUENTE', 'QUENTE', 'QUENTE', 'BOM', 'BOM', 'MORNO', 'MORNO', 'FRIO', 'FRIO',
    ]);
  });

  it('visita (cliente do Diego): nota e palavra no cabeçalho, quando e tipo, endereço, conta, imóvel e prazo, link para chamar, rodapé', () => {
    const t = avisoDaEquipe(ficha(resp({ conta: '1200_mais', cidade: 'Catalão', ...QUENTE, decisor: 'junto' }), { utm_source: 'ig', utm_campaign: 'Solar - Quiz - Agenda' }, 'Diego'));
    const l = t.split('\n');
    expect(l[0]).toBe('☀️📞 *SOLAR · LIGUE AGORA · NOTA 94 · MUITO QUENTE*');
    expect(l[1]).toBe('👤 *Roberto Lima* · Catalão-GO');
    expect(l[2]).toBe('📅 Marcou ter, 13/10, 09:30 · Visita');
    expect(l[3]).toBe('📍 Endereço: Rua A, 55, Centro, Catalão, CEP 75701-000');
    expect(l[4]).toMatch(/^⚡ Conta de luz: .+/);
    expect(l[5]).toBe('🏠 Imóvel: Próprio · Prazo: O quanto antes, este mês');
    expect(l).toContain('📲 Toque para chamar: https://wa.me/5534999990000');
    expect(l.slice(-2)).toEqual([RODAPE_EQUIPE, '_CRM: solardoc.app/gerador_']);
    // Saíram: a moldura, os blocos com título, telhado, sombra, mapa, origem, "com quem", pagamento, decisor e orçamento.
    for (const fora of ['Veio do quiz', 'O ATENDIMENTO', 'COMO CHEGOU NA NOTA', 'PERFIL', 'ORIGEM', 'Mapa:', 'Por que este caminho', 'Com: ', 'Pagamento', 'Decisor', 'Já tem orçamento', 'Instagram']) {
      expect(t, fora).not.toContain(fora);
    }
    confereAvisoCurto(t);
  });

  it('ligação: sem a linha de endereço; "Marcou" e o tipo na mesma linha', () => {
    const t = avisoDaEquipe(ficha(resp({ conta: '400_800', cidade: 'Uberaba', ...MORNO, imovel: 'alugado' })));
    const l = t.split('\n');
    expect(l[0]).toMatch(CABECALHO);
    expect(l[2]).toBe('📅 Marcou ter, 13/10, 09:30 · Ligação');
    expect(t).not.toContain('Endereço');
    confereAvisoCurto(t);
  });

  it('abaixo de 60 é FRIO no cabeçalho', () => {
    // pesquisando 0 + junto 14 + pagamento 20 + construção 8 + orçamento 10 = 52
    const r = resp({ conta: '400_800', cidade: 'Uberaba', urgencia: 'pesquisando', decisor: 'junto', pagamento: 'naosei', imovel: 'construcao', concorrente: 'nao' });
    expect(avisoDaEquipe(ficha(r)).split('\n')[0]).toMatch(/^☀️📞 \*SOLAR · LIGUE AGORA · NOTA \d+ · FRIO\*$/);
  });

  it('o tipo do caminho: Visita, Atendimento online, Ligação e Curioso; sem nota ele vai em maiúsculas no cabeçalho', () => {
    const base = (primeira: string) => avisoDaEquipe({ observacao: `${primeira}\nConta de luz: Até R$ 300`, quando: Q, vendedor_nome: 'Giovanna', cliente_nome: 'Ana', cliente_telefone: '5534999990000' }).split('\n');
    const casos: Array<[string, string, string]> = [
      ['LP SOLAR QUIZ · Casa · VISTORIA PRESENCIAL', 'Visita', 'VISITA'],
      ['LP SOLAR QUIZ · Casa · ATENDIMENTO ONLINE', 'Atendimento online', 'ATENDIMENTO ONLINE'],
      ['LP SOLAR QUIZ · Casa · LIGAÇÃO', 'Ligação', 'LIGAÇÃO'],
      ['LP SOLAR QUIZ · Casa · CURIOSO', 'Curioso', 'CURIOSO'],
    ];
    for (const [primeira, tipo, maiusculo] of casos) {
      const l = base(primeira);
      expect(l[0]).toBe(`☀️📞 *SOLAR · LIGUE AGORA · ${maiusculo}*`);
      expect(l[2]).toBe(`📅 Marcou ter, 13/10, 09:30 · ${tipo}`);
    }
  });

  it('cidade digitada como CEP: a linha do cliente mostra "CEP 77455000"; cidade normal fica igual', () => {
    const av = (cidade: string) => avisoDaEquipe({ observacao: `LP SOLAR QUIZ · Casa · LIGAÇÃO\nCidade: ${cidade}\nConta de luz: Até R$ 300`, quando: Q, vendedor_nome: 'Nilce', cliente_nome: 'Flavio', cliente_telefone: '5534999990000' });
    expect(av('77455000').split('\n')).toContain('👤 *Flavio* · CEP 77455000');
    expect(av('77455-000').split('\n')).toContain('👤 *Flavio* · CEP 77455-000');
    expect(av('Catalão-GO · 12 km de Uberlândia').split('\n')).toContain('👤 *Flavio* · Catalão-GO');
    expect(av('77455000').split('\n').length).toBeLessThanOrEqual(10);
    confereAvisoCurto(av('77455000'));
  });

  it('campo sem resposta: conta, imóvel e prazo viram "Não respondeu"; dor, desejo e travou somem, e a linha some se ficar vazia', () => {
    const t = avisoDaEquipe({ observacao: 'LP SOLAR QUIZ · Casa · LIGAÇÃO\nPontuação: 80/100 (prazo 35/35)', quando: Q, vendedor_nome: 'Nilce', cliente_nome: 'ana', cliente_telefone: '34999990000' });
    const l = t.split('\n');
    expect(l).toContain('⚡ Conta de luz: Não respondeu');
    expect(l).toContain('🏠 Imóvel: Não respondeu · Prazo: Não respondeu');
    expect(l).toContain('👤 *Ana*');                                     // sem cidade: só o nome
    expect(l).toContain('📲 Toque para chamar: https://wa.me/5534999990000');   // telefone sem o 55 ganha o 55
    expect(t).not.toContain('💡');
    expect(t).not.toContain('Dor:');
    const so = avisoDaEquipe({ observacao: 'LP SOLAR QUIZ · Casa · LIGAÇÃO\nDor: Conta alta\nTravou: Achou caro', quando: Q, vendedor_nome: 'Nilce', cliente_nome: 'Ana', cliente_telefone: '5534999990000' });
    expect(so).toContain('💡 Dor: Conta alta · Travou: Achou caro');
    expect(so).not.toContain('Quer:');
    confereAvisoCurto(t);
  });

  it('a demanda contratada entra na linha da conta só quando a resposta foi Sim (Grupo A); o kWh do card não vai no aviso', () => {
    const aviso = (demanda: string) => avisoDaEquipe({
      observacao: `LP SOLAR QUIZ · Casa · LIGAÇÃO\nConta de luz: R$ 2.000 a R$ 5.000 (~2.100 kWh/mês)\nDemanda contratada: ${demanda}`, quando: Q, vendedor_nome: 'Nilce', cliente_nome: 'Ana', cliente_telefone: '5534999990000',
    });
    expect(aviso('Sim · GRUPO A')).toContain('⚡ Conta de luz: R$ 2.000 a R$ 5.000 · Demanda: Sim · GRUPO A');
    for (const nao of ['Não', 'Não sabe']) {
      expect(aviso(nao)).toContain('\n⚡ Conta de luz: R$ 2.000 a R$ 5.000\n');
      expect(aviso(nao)).not.toContain('Demanda');
    }
    expect(aviso('Não')).not.toContain('kWh');
  });
});

describe('o treino da Giovanna (09/10) ACABOU em 24/10/2026; desde 23/11/2026 o lead é dividido por conta de luz, sem sorteio por telefone', () => {
  const chaves = Array.from({ length: 4000 }, (_, i) => `34${String(90000000 + i * 7919).slice(-8)}`);
  const treino = chaves.find(k => vaiParaTreino(k))!;
  const normal = chaves.find(k => !vaiParaTreino(k))!;
  const media = resp({ conta: '400_800', cidade: 'Uberaba', ...MORNO });

  it('o sorteio é fixo pelo telefone e fica perto de 25%', () => {
    expect(vaiParaTreino(treino)).toBe(true);
    expect(vaiParaTreino(treino)).toBe(true);
    const parte = chaves.filter(k => vaiParaTreino(k)).length / chaves.length;
    expect(parte).toBeGreaterThan(0.22);
    expect(parte).toBeLessThan(0.28);
    expect(vaiParaTreino(null)).toBe(false);
  });

  it('a vez que era de treino não muda nada: o sorteio por telefone não manda mais ninguém', () => {
    const t = decidirCaminho(media, null, treino);
    expect(t).toMatchObject({ caminho: 'ligacao', candidatos: ['Nilce', 'Giovanna'] });
    expect(t.treino).toBeFalsy();
    expect(t.motivo).not.toContain('treino');
    expect(decidirCaminho(media, null, normal).candidatos).toEqual(['Nilce', 'Giovanna']);
    expect(decidirCaminho(media).candidatos).toEqual(['Nilce', 'Giovanna']);
  });

  it('cliente que já é da Nilce fica com ela, mesmo na vez de treino', () => {
    const d = decidirCaminho(media, 'Nilce', treino);
    expect(d.candidatos).toEqual(['Nilce']);
    expect(d.treino).toBeFalsy();
    expect(d.motivo).not.toContain('treino');
  });

  it('ate400 é da Giovanna (reserva Nilce), 400_800 da Nilce e Giovanna, 800_1200 e 1200_2000 de Thiago, Nilce e Diego, alto de Thiago e Diego (reserva Nilce), com ou sem a vez de treino', () => {
    const pequena = resp({ conta: 'ate400', cidade: 'Uberaba', ...MORNO });
    expect(decidirCaminho(pequena, null, normal).candidatos).toEqual(['Giovanna', 'Nilce']);
    expect(decidirCaminho(pequena, null, treino).candidatos).toEqual(['Giovanna', 'Nilce']);
    expect(decidirCaminho(media, null, treino).candidatos).toEqual(['Nilce', 'Giovanna']);
    for (const c of ['800_1200', '1200_2000', '1200_mais']) expect(decidirCaminho(resp({ conta: c, cidade: 'Uberaba', ...MORNO }), null, treino).candidatos, c).toEqual(['Thiago', 'Nilce', 'Diego']);
    expect(decidirCaminho(resp({ conta: '2000_mais', cidade: 'Uberaba', ...MORNO }), null, treino).candidatos).toEqual(['Thiago', 'Diego', 'Nilce']);
  });

  it('com horário logo, a vitrine é do 1º da lista (a Nilce)', () => {
    const r = decidirEMontar(media, null, [], AGORA, treino);
    expect(r.dec.candidatos).toEqual(['Nilce', 'Giovanna']);
    expect(r.dias[0].horas.every(x => x.dono === 'Nilce')).toBe(true);
    expect(r.semHorario).toBe(false);
  });

  it('a agenda cheia da Giovanna não muda a vitrine da Nilce (ela é a 1ª da lista)', () => {
    const giovannaCheia: Ocupacao[] = [{ dono: 'Giovanna', ini: AGORA, fim: AGORA + 10 * 86_400_000 }];
    const r = decidirEMontar(media, null, giovannaCheia, AGORA, treino);
    expect(r.dec.candidatos).toEqual(['Nilce', 'Giovanna']);
    expect(r.dias[0].horas.every(x => x.dono === 'Nilce')).toBe(true);
    expect(r.semHorario).toBe(false);
  });
});
