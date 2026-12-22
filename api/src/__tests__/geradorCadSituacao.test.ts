import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// COLUNA ATENDIMENTO e LISTA "NA AGENDA" dos cadastros do eletroposto (/gerador).
// Lê o JavaScript REAL do index.html (como eletropostoDestino.test.ts) e roda
// cadChave, cadSituacao, cadAtendimentoDe, o resumo, o período e o desenho das cinco
// listas (cadRender) contra sessões da Helena e cards de agenda de exemplo.

const GERADOR_DIR = join(__dirname, '../../../dashboard/public/gerador');
// GERADOR_HTML só existe para provar os testes contra uma cópia quebrada de propósito (fora do repositório).
const GERADOR = process.env.GERADOR_HTML || join(GERADOR_DIR, 'index.html');

type Etq = { texto: string; tipo: 'negocio' | 'origem'; cor: string };
type Sit = { cod: string; rotulo: string; detalhe: string; consultor: string; quando: string };
type At = Sit & {
  etiquetas: Etq[]; chaves: string[]; quandoBRT: string;
  card: Record<string, unknown> | null; origem: { texto: string; cor: string } | null;
};
type Resumo = {
  situacoes: { rotulo: string; cod: string; n: number }[];
  etiquetas: { texto: string; n: number }[];
  semEtiqueta: number; consultores: string[];
};
type Tela = {
  cadChave: (t: unknown) => string;
  cadQuandoBRT: (iso: string) => string;
  cadSituacao: (r: Record<string, unknown>, lado?: string) => Sit;
  cadAtendimentoDe: (r: Record<string, unknown>, lado?: string, op?: Record<string, boolean>) => At;
  cadAtendimentoCel: (a: At) => string;
  cadResumoDe: (a: At[]) => Resumo;
  cadLinhasAgenda: () => Record<string, unknown>[];
  cadPeriodoFiltra: (l: Record<string, unknown>[], p: string, agora?: number) => Record<string, unknown>[];
  cadListasPorChave: (d: Record<string, unknown[]>) => Map<string, string[]>;
  cadNorm: (t: unknown) => string;
  cadEstudoLink: (h: unknown, o: unknown) => string;
  cadEstudoNum: (v: unknown) => number | null;
  cadEstudoEndereco: (o: unknown) => string;
  cadEstudoEscolher: (notas: unknown[], cards: Map<number, unknown>, textos: Map<number, unknown>) => { id: number; nota: number; pre_nota: number | null; chave: string; endereco: string }[];
  cadEstudoRanking: (a: Record<string, any>, b: Record<string, any>) => number;
  cadEstudoPontos: (pre: unknown, indice: unknown) => number | null;
  cadEstudoCandidatas: (notas: unknown[], cards: Map<number, unknown>) => { id: number }[];
  cadEstudoEndNorm: (e: unknown) => string;
  cadEstudoSort: (l: { nota: number }[], o: string) => { nota: number }[];
  cadEstudoTop10: <L extends { nota: number; id: number }>(l: L[]) => L[];
  cadEstudoMontar: (e: unknown[], t: Map<number, unknown>) => { linhas: Record<string, any>[]; semLink: number };
  __set: (atend: Map<string, unknown>, agendas: Map<string, unknown>, etiquetas?: Record<string, string>, tipos?: Record<string, string>) => void;
};

const lerHtml = () => readFileSync(GERADOR, 'utf8').split('\r\n').join('\n');
const fatia = (html: string, de: string, ate: string) => {
  const i = html.indexOf(de), j = html.indexOf(ate, i);
  // Marcador que sumiu = tela refatorada. Melhor um teste quebrado do que um que
  // passa sem comparar nada.
  if (i < 0 || j < 0 || j <= i) throw new Error(`marcador sumiu do /gerador: "${de}" … "${ate}"`);
  return html.slice(i, j);
};
/** escapeHtml, a etiqueta de origem (etiqueta.js real) e etqDeLead: o que a fatia lê de fora. */
function externos(html: string): string {
  const e0 = html.indexOf('function escapeHtml(s) {');
  const e1 = html.indexOf('\n}\n', e0);
  if (e0 < 0 || e1 < 0) throw new Error('escapeHtml sumiu do /gerador');
  return html.slice(e0, e1 + 2) + '\n'
    + readFileSync(join(GERADOR_DIR, 'etiqueta.js'), 'utf8') + '\n'
    + fatia(html, 'function etqDeLead(createdBy, src) {', '\n}\n') + '\n}\n';
}

function telaReal(): Tela {
  const html = lerHtml();
  return new Function(
    'let cadLado = "capital";\n'
    + externos(html)
    + fatia(html, 'const CAD_AG_STATUS = {', '/** Lê a situação da agente')
    + '\nreturn { cadChave, cadQuandoBRT, cadSituacao, cadAtendimentoDe, cadAtendimentoCel, cadResumoDe,'
    + ' cadLinhasAgenda, cadPeriodoFiltra, cadListasPorChave, cadNorm,'
    + ' cadEstudoLink, cadEstudoNum, cadEstudoEndereco, cadEstudoEscolher, cadEstudoSort, cadEstudoTop10, cadEstudoMontar, cadEstudoCandidatas, cadEstudoEndNorm, cadEstudoRanking, cadEstudoPontos,'
    + ' __set: (a, g, e, t) => { cadAtend = a; cadAgendasChave = g; cadEtiquetas = e || {}; cadTipos = t || {}; } };',
  )() as Tela;
}

const T = telaReal();
const AGORA = '2026-10-12T15:00:00Z';   // 12:00 em Brasília

const sessao = (estagio: string, extra: Record<string, unknown> = {}) => ({
  chave: '3499111222', estagio, consultor: 'Diego', motivo: null, aberto_em: '2026-10-12T10:00:00Z',
  movimento_em: '2026-10-12T11:15:00Z', agendamento_id: null, resumo: '', erro_envio: false, ...extra,
});
const poe = (s?: Record<string, unknown>, card?: Record<string, unknown>, etiquetas: Record<string, string> = {}, tipos: Record<string, string> = {}) => {
  T.__set(s ? new Map([[String(s.chave), s]]) : new Map(), card ? new Map([['3491112222', card]]) : new Map(), etiquetas, tipos);
};
const pessoa = (extra: Record<string, unknown> = {}) => ({ telefone: '34991112222', status: 'novo', ...extra });
const card = (extra: Record<string, unknown> = {}) => ({
  id: 501, quando: '2026-10-14T13:00:00Z', status: 'agendado', vendedor_nome: 'Diego',
  created_by: 'lp_eletroposto', src: null, cliente_telefone: '34991112222', cliente_nome: 'Ana', cidade: 'Uberlândia', ...extra,
});

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(AGORA)); poe(); });
afterEach(() => { vi.useRealTimers(); });

describe('cadChave: a mesma chave que a api grava (DDD + 8 últimos)', () => {
  it('telefone com 55, com nono dígito e mascarado dão a mesma chave', () => {
    expect(T.cadChave('34991112222')).toBe('3491112222');
    expect(T.cadChave('5534991112222')).toBe('3491112222');
    expect(T.cadChave('+55 (34) 99111-2222')).toBe('3491112222');
    expect(T.cadChave('553491112222')).toBe('3491112222');      // sem o nono dígito
    expect(T.cadChave('3491112222')).toBe('3491112222');
  });
  it('curto, vazio, nulo e número de grupo não têm chave', () => {
    for (const t of ['', null, undefined, '991112222', 'abc', '120363025246125000']) expect(T.cadChave(t), String(t)).toBe('');
  });
  it('o 55 só sai quando sobram 10 dígitos ou mais', () => {
    // DDD 55 (Rio Grande do Sul) com 11 dígitos: o 55 é DDD, não país
    expect(T.cadChave('55991112222')).toBe('5591112222');
  });
});

describe('cadSituacao: a sessão da Helena é a mais nova', () => {
  it('chamado', () => {
    poe(sessao('chamado', { chave: '3491112222' }));
    expect(T.cadSituacao(pessoa())).toMatchObject({ cod: 'chamado', rotulo: 'Chamado', detalhe: 'Primeiro toque', consultor: 'Helena' });
  });
  it('chamado com retomadas: "Toque N de 5" a partir do 2; 1 ou ausente segue "Primeiro toque"', () => {
    for (const [toques, detalhe] of [[2, 'Toque 2 de 5'], [3, 'Toque 3 de 5'], [5, 'Toque 5 de 5'], [1, 'Primeiro toque'], [null, 'Primeiro toque'], [undefined, 'Primeiro toque']] as const) {
      poe(sessao('chamado', { chave: '3491112222', toques }));
      expect(T.cadSituacao(pessoa()), String(toques)).toMatchObject({ cod: 'chamado', rotulo: 'Chamado', detalhe });
    }
  });
  it('conversando e horários enviados', () => {
    poe(sessao('conversando', { chave: '3491112222' }));
    expect(T.cadSituacao(pessoa())).toMatchObject({ cod: 'conversando', rotulo: 'Conversando', consultor: 'Helena' });
    poe(sessao('ofertou', { chave: '3491112222' }));
    expect(T.cadSituacao(pessoa())).toMatchObject({ cod: 'ofertou', rotulo: 'Horários enviados', consultor: 'Helena' });
  });
  it('adiado leva o resumo cortado em 80', () => {
    poe(sessao('adiado', { chave: '3491112222', resumo: 'a'.repeat(200) }));
    const x = T.cadSituacao(pessoa());
    expect(x).toMatchObject({ cod: 'adiado', rotulo: 'Adiado', consultor: 'Helena' });
    expect(x.detalhe).toHaveLength(80);
  });
  it('humano vira Com consultor, com o nome do consultor', () => {
    poe(sessao('humano', { chave: '3491112222', consultor: 'Thiago' }));
    expect(T.cadSituacao(pessoa())).toMatchObject({ cod: 'consultor', rotulo: 'Com consultor', consultor: 'Thiago' });
  });
  it('sem interesse: "Disse não" ou "Sem resposta"', () => {
    poe(sessao('sem_interesse', { chave: '3491112222', motivo: 'disse_nao' }));
    expect(T.cadSituacao(pessoa())).toMatchObject({ rotulo: 'Sem interesse', detalhe: 'Disse não', consultor: 'Helena' });
    poe(sessao('sem_interesse', { chave: '3491112222', motivo: 'sem_resposta' }));
    expect(T.cadSituacao(pessoa())).toMatchObject({ rotulo: 'Sem interesse', detalhe: 'Sem resposta' });
  });
  it('pediu para parar: os três motivos de "não procure" viram alerta, com a Helena', () => {
    // Os motivos que a agente grava em sem_interesse (investidorAgente.ts): disse_nao,
    // pediu_parar, opt_out_por_outra_trilha e fora_do_padrao.
    for (const motivo of ['pediu_parar', 'opt_out_por_outra_trilha', 'fora_do_padrao']) {
      poe(sessao('sem_interesse', { chave: '3491112222', motivo }));
      expect(T.cadSituacao(pessoa()), motivo).toMatchObject({ cod: 'parou', rotulo: 'Pediu para parar', consultor: 'Helena' });
    }
    poe(sessao('sem_interesse', { chave: '3491112222', motivo: null }));
    expect(T.cadSituacao(pessoa())).toMatchObject({ rotulo: 'Sem interesse', detalhe: 'Sem resposta' });
  });
  it('agendado sem card mostra o consultor da sessão', () => {
    poe(sessao('agendado', { chave: '3491112222', consultor: 'Diego' }));
    expect(T.cadSituacao(pessoa())).toMatchObject({ cod: 'agendado', rotulo: 'Agendado', consultor: 'Diego' });
  });
  it('erro de envio da abertura vira Envio falhou', () => {
    poe(sessao('chamado', { chave: '3491112222', erro_envio: true }));
    expect(T.cadSituacao(pessoa())).toMatchObject({ cod: 'erro', rotulo: 'Envio falhou', consultor: 'Helena' });
  });
  it('o telefone com 55 casa com a sessão pela chave', () => {
    poe(sessao('conversando', { chave: '3491112222' }));
    expect(T.cadSituacao(pessoa({ telefone: '+55 34 99111-2222' })).rotulo).toBe('Conversando');
  });
  it('a data do movimento é a da sessão, em Brasília', () => {
    poe(sessao('conversando', { chave: '3491112222' }));
    expect(T.cadSituacao(pessoa()).quando).toBe('2026-10-12T11:15:00Z');
    expect(T.cadQuandoBRT('2026-10-12T11:15:00Z')).toBe('12/10 08:15');
    expect(T.cadQuandoBRT('2026-10-13T02:30:00Z')).toBe('12/10 23:30');
    expect(T.cadQuandoBRT('lixo')).toBe('');
  });
});

describe('cadSituacao: o card da agenda', () => {
  it('card mais novo que a sessão manda, com o vendedor do card', () => {
    poe(sessao('conversando', { chave: '3491112222', movimento_em: '2026-10-10T10:00:00Z' }),
      { quando: '2026-10-11T12:00:00Z', status: 'fez_orcamento', vendedor_nome: 'Giovanna' });
    expect(T.cadSituacao(pessoa())).toMatchObject({ cod: 'card', rotulo: 'Fez orçamento', consultor: 'Giovanna', quando: '2026-10-11T12:00:00Z' });
  });
  it('sessão mais nova que o card manda', () => {
    poe(sessao('chamado', { chave: '3491112222', movimento_em: '2026-10-12T11:00:00Z' }),
      { quando: '2026-09-01T12:00:00Z', status: 'nao_atendeu', vendedor_nome: 'Diego' });
    expect(T.cadSituacao(pessoa())).toMatchObject({ rotulo: 'Chamado', consultor: 'Helena' });
  });
  it('card agendado no futuro vira Agendado com a data do card', () => {
    poe(sessao('ofertou', { chave: '3491112222', movimento_em: '2026-10-12T11:00:00Z' }),
      { quando: '2026-10-14T13:00:00Z', status: 'agendado', vendedor_nome: 'Diego' });
    expect(T.cadSituacao(pessoa())).toMatchObject({ cod: 'agendado', rotulo: 'Agendado', consultor: 'Diego', quando: '2026-10-14T13:00:00Z' });
  });
  it('card de outro DDD com o mesmo final não é da pessoa', () => {
    T.__set(new Map(), new Map([['3191112222', { quando: '2026-10-01T12:00:00Z', status: 'fechou', vendedor_nome: 'Diego' }]]));
    expect(T.cadSituacao(pessoa())).toMatchObject({ rotulo: 'Na fila', consultor: '' });
  });
  it('sem sessão, o status do card usa o rótulo da agenda', () => {
    poe(undefined, { quando: '2026-10-01T12:00:00Z', status: 'em_atendimento', vendedor_nome: 'Diego' });
    expect(T.cadSituacao(pessoa())).toMatchObject({ rotulo: 'Negociando', consultor: 'Diego' });
    poe(undefined, { quando: '2026-10-01T12:00:00Z', status: 'fechou', vendedor_nome: 'Diego' });
    expect(T.cadSituacao(pessoa()).rotulo).toBe('Vendido');
  });
});

describe('cadSituacao: sem sessão e sem card', () => {
  it('novo é Na fila em Investidores e Sem atendimento nas outras abas', () => {
    expect(T.cadSituacao(pessoa(), 'capital')).toMatchObject({ cod: 'fila', rotulo: 'Na fila', consultor: '' });
    expect(T.cadSituacao(pessoa(), 'ponto')).toMatchObject({ cod: 'sem_atend', rotulo: 'Sem atendimento', consultor: '' });
    expect(T.cadSituacao(pessoa(), 'curioso').rotulo).toBe('Sem atendimento');
  });
  it('o status do cadastro vale: sem interesse, falando, conectado', () => {
    expect(T.cadSituacao(pessoa({ status: 'sem_interesse' }))).toMatchObject({ rotulo: 'Sem interesse', detalhe: 'Marcado no cadastro' });
    expect(T.cadSituacao(pessoa({ status: 'falando' })).rotulo).toBe('Falando');
    expect(T.cadSituacao(pessoa({ status: 'conectado' })).rotulo).toBe('Conectado');
  });
  it('sem telefone não casa com ninguém e não quebra', () => {
    poe(sessao('conversando', { chave: '' }));
    expect(T.cadSituacao({ telefone: null, status: null }).rotulo).toBe('Na fila');
  });
});

describe('cadAtendimentoDe: situação, etiquetas sem repetir, quem atende e a data', () => {
  it('card agendado com etiqueta guardada: situação, etiqueta de negócio e etiqueta de origem', () => {
    poe(undefined, card(), { '501': 'arrendamento' });
    const a = T.cadAtendimentoDe(pessoa(), 'ponto');
    expect(a).toMatchObject({ cod: 'agendado', rotulo: 'Agendado', consultor: 'Diego', quandoBRT: '14/10 10:00' });
    expect(a.etiquetas).toEqual([
      { texto: 'ARRENDAMENTO', tipo: 'negocio', cor: '' },
      { texto: 'EP Tráfego', tipo: 'origem', cor: 'ep-trafego' },
    ]);
    expect(a.chaves).toEqual(['ARRENDAMENTO', 'EP Tráfego']);
    expect(a.card).toMatchObject({ id: 501 });
  });

  it('status de negócio no card vale como a etiqueta, e a etiqueta guardada não passa na frente', () => {
    poe(undefined, card({ status: 'fez_orcamento' }), { '501': 'arrendamento' });
    const a = T.cadAtendimentoDe(pessoa(), 'ponto');
    // situação "Fez orçamento" e etiqueta FEZ ORÇAMENTO são o mesmo texto: uma pílula só
    expect(a.rotulo).toBe('Fez orçamento');
    expect(a.etiquetas.map(e => e.texto)).toEqual(['EP Tráfego']);
    expect(a.chaves).toEqual(['FEZ ORÇAMENTO', 'EP Tráfego']);   // o filtro de etiqueta ainda acha a pessoa
  });

  it('situação "Cotista" e etiqueta COTISTA viram uma pílula só; a origem do card da Helena é EP Helena', () => {
    poe(undefined, card({ status: 'cotista', created_by: 'agente_eletroposto' }));
    const a = T.cadAtendimentoDe(pessoa(), 'capital');
    expect(a.rotulo).toBe('Cotista');
    expect(a.etiquetas).toEqual([{ texto: 'EP Helena', tipo: 'origem', cor: 'ep' }]);
    expect(a.chaves).toEqual(['COTISTA', 'EP Helena']);
    const cel = T.cadAtendimentoCel(a);
    expect((cel.match(/otista/gi) || []).length).toBe(1);
  });

  it('Negociando (em_atendimento) não repete como NEGOCIANDO', () => {
    poe(undefined, card({ status: 'em_atendimento' }));
    const a = T.cadAtendimentoDe(pessoa());
    expect(a.rotulo).toBe('Negociando');
    expect(a.etiquetas.map(e => e.texto)).toEqual(['EP Tráfego']);
  });

  it('card da Helena com etiqueta guardada: a de negócio e a origem EP Helena, cada uma uma vez', () => {
    poe(undefined, card({ created_by: 'agente_eletroposto' }), { '501': 'cotista' });
    const a = T.cadAtendimentoDe(pessoa());
    expect(a.etiquetas).toEqual([
      { texto: 'COTISTA', tipo: 'negocio', cor: '' },
      { texto: 'EP Helena', tipo: 'origem', cor: 'ep' },
    ]);
  });

  // A etiqueta de chegada é só uma PRÉ-SELEÇÃO (13/10/2026): o status de negócio que o
  // consultor escolhe manda; sem ele vale a guardada; sem ela, o tipo com que o card chegou.
  describe('a etiqueta de negócio da pessoa: status do card, depois a guardada, depois o tipo', () => {
    it('card da Helena que chegou COTISTA e virou CHAVE NA MÃO: só a nova, em pílula e em filtro', () => {
      poe(undefined, card({ status: 'chave_na_mao', created_by: 'agente_eletroposto' }), { '501': 'cotista' }, { '501': 'cotista' });
      const a = T.cadAtendimentoDe(pessoa(), 'capital');
      expect(a.chaves).toEqual(['CHAVE NA MÃO', 'EP Helena']);
      expect(JSON.stringify(a.etiquetas)).not.toContain('COTISTA');
    });

    it('sem status de negócio, a etiqueta guardada ganha do tipo', () => {
      poe(undefined, card(), { '501': 'arrendamento' }, { '501': 'cotista' });
      expect(T.cadAtendimentoDe(pessoa()).chaves).toEqual(['ARRENDAMENTO', 'EP Tráfego']);
    });

    it('sem status de negócio nem etiqueta guardada, vale o tipo (o filtro COTISTA acha a pessoa)', () => {
      poe(undefined, card({ created_by: 'agente_eletroposto' }), {}, { '501': 'cotista' });
      const a = T.cadAtendimentoDe(pessoa());
      expect(a.chaves).toEqual(['COTISTA', 'EP Helena']);
      expect(a.etiquetas.map(e => e.texto)).toEqual(['COTISTA', 'EP Helena']);
    });

    it('sem nada disso, sem etiqueta de negócio', () => {
      poe(undefined, card());
      expect(T.cadAtendimentoDe(pessoa()).chaves).toEqual(['EP Tráfego']);
    });
  });

  it('sem card e com sessão da Helena: Conversando, Helena, sem etiqueta', () => {
    poe(sessao('conversando', { chave: '3491112222' }));
    const a = T.cadAtendimentoDe(pessoa(), 'curioso');
    expect(a).toMatchObject({ rotulo: 'Conversando', consultor: 'Helena', quandoBRT: '12/10 08:15', card: null, origem: null });
    expect(a.etiquetas).toEqual([]);
    expect(a.chaves).toEqual([]);
    expect(T.cadAtendimentoCel(a)).not.toContain('/gerador/agenda');   // sem card, sem link
  });

  it('sem nada: Sem atendimento, sem etiqueta e sem segunda linha', () => {
    const a = T.cadAtendimentoDe(pessoa(), 'integrador');
    expect(a).toMatchObject({ rotulo: 'Sem atendimento', consultor: '', quandoBRT: '', card: null });
    expect(a.etiquetas).toEqual([]);
    expect(T.cadAtendimentoCel(a)).not.toContain('cad-sub');
  });

  it('card de outro DDD com o mesmo final não casa (nem etiqueta, nem consultor)', () => {
    T.__set(new Map(), new Map([['3191112222', card({ id: 777, vendedor_nome: 'Giovanna' })]]), { '777': 'arrendamento' });
    const a = T.cadAtendimentoDe(pessoa(), 'ponto');
    expect(a).toMatchObject({ rotulo: 'Sem atendimento', consultor: '', card: null });
    expect(a.etiquetas).toEqual([]);
  });

  it('na lista Na agenda a origem e a data do card saem da célula (têm coluna própria)', () => {
    poe(undefined, card(), { '501': 'arrendamento' });
    const a = T.cadAtendimentoDe(pessoa(), 'agenda', { semOrigem: true, semQuandoDoCard: true });
    expect(a.etiquetas.map(e => e.texto)).toEqual(['ARRENDAMENTO']);
    expect(a.origem).toEqual({ texto: 'EP Tráfego', cor: 'ep-trafego' });
    expect(a.chaves).toContain('EP Tráfego');
    expect(a.quandoBRT).toBe('');
    // sessão mais nova que o card: a data dela não é a da reunião e fica
    poe(sessao('conversando', { chave: '3491112222', movimento_em: '2026-10-12T14:00:00Z' }), card({ quando: '2026-10-01T13:00:00Z' }));
    expect(T.cadAtendimentoDe(pessoa(), 'agenda', { semOrigem: true, semQuandoDoCard: true }).quandoBRT).toBe('12/10 11:00');
  });

  it('a célula: pílulas na linha 1, consultor e data na linha 2, link para o card, HTML escapado', () => {
    poe(undefined, card({ vendedor_nome: '<b>x</b>' }), { '501': 'arrendamento' });
    const cel = T.cadAtendimentoCel(T.cadAtendimentoDe(pessoa(), 'ponto'));
    expect(cel).toContain('<span class="cad-sit agendado">Agendado</span>');
    expect(cel).toContain('<span class="cad-ag-st">ARRENDAMENTO</span>');
    expect(cel).toContain('<span class="crm-card-tag tag-ep-trafego">EP Tráfego</span>');
    expect(cel).toContain('href="/gerador/agenda?ag=501&ver=1"');
    expect(cel).toContain('&lt;b&gt;x&lt;/b&gt; · 14/10 10:00');
    expect(cel).not.toContain('<b>x');
    poe(sessao('adiado', { chave: '3491112222', resumo: '<img src=x onerror=alert(1)>' }));
    const adiado = T.cadAtendimentoCel(T.cadAtendimentoDe(pessoa(), 'capital'));
    expect(adiado).not.toContain('<img');
    expect(adiado).toContain('&lt;img');
    expect(adiado).toContain('12/10 08:15');
  });
});

describe('cadResumoDe: contagens dos filtros', () => {
  it('conta situação, etiqueta, sem etiqueta e consultores (com a Helena)', () => {
    T.__set(new Map([['3499111222', sessao('conversando')]]), new Map([
      ['3491112222', card()],
      ['3433334444', card({ id: 502, status: 'cotista', created_by: 'agente_eletroposto', vendedor_nome: 'Giovanna' })],
    ]), { '501': 'arrendamento' });
    const lista = ['34991112222', '34933334444', '34999111222', '34988887777'].map(telefone => pessoa({ telefone }));
    const r = T.cadResumoDe(lista.map(p => T.cadAtendimentoDe(p, 'capital')));
    expect(r.situacoes.map(c => `${c.rotulo} ${c.n}`)).toEqual(['Agendado 1', 'Conversando 1', 'Cotista 1', 'Na fila 1']);
    expect(r.etiquetas.map(e => `${e.texto} ${e.n}`)).toEqual(['ARRENDAMENTO 1', 'COTISTA 1', 'EP Helena 1', 'EP Tráfego 1']);
    expect(r.semEtiqueta).toBe(2);
    expect(r.consultores).toEqual(['Diego', 'Giovanna', 'Helena']);
  });
});

describe('lista Na agenda: período, uma linha por pessoa e "Também em"', () => {
  const linha = (id: number, quando: string) => ({ id, quando });

  it('cadLinhasAgenda: uma linha por chave, com nome, telefone e cidade do card', () => {
    T.__set(new Map(), new Map([['3491112222', card()], ['3433334444', card({ id: 502, cliente_nome: 'Bia', cliente_telefone: '34933334444' })]]));
    const l = T.cadLinhasAgenda();
    expect(l).toHaveLength(2);
    expect(l[0]).toMatchObject({ id: 501, nome: 'Ana', telefone: '34991112222', cidade: 'Uberlândia', deAgenda: true, status: null });
  });

  it('períodos: hoje em diante (próximas primeiro), 7 e 30 dias (mais recentes primeiro), tudo', () => {
    const l = [
      linha(1, '2026-10-11T20:00:00Z'),   // ontem
      linha(2, '2026-10-12T14:00:00Z'),   // hoje 11:00 BRT
      linha(3, '2026-10-14T13:00:00Z'),   // depois de amanhã
      linha(4, '2026-09-01T13:00:00Z'),   // mais de 30 dias
      linha(5, '2026-10-12T02:59:00Z'),   // 23:59 de ontem em Brasília: ainda é ontem
      { id: 6, quando: null },
    ];
    const ids = (p: string) => T.cadPeriodoFiltra(l, p, Date.parse(AGORA)).map(x => x.id);
    expect(ids('hoje')).toEqual([2, 3]);
    expect(ids('7')).toEqual([2, 5, 1]);
    expect(ids('30')).toEqual([2, 5, 1]);
    expect(ids('tudo')).toEqual([3, 2, 5, 1, 4]);
  });

  it('Também em: a pessoa em Investidores e Arrendamento, com o 55 na frente; só na agenda fica vazio', () => {
    const m = T.cadListasPorChave({
      ponto: [{ telefone: '5534991112222' }], capital: [{ telefone: '34991112222' }, { telefone: '34911112222' }],
      curioso: [], integrador: [{ telefone: '(31) 99111-2222' }],
    });
    expect(m.get('3491112222')).toEqual(['Arrendamento', 'Investidores']);
    expect(m.get('3191112222')).toEqual(['Parceiros']);          // outro DDD, outra pessoa
    expect(m.get('3499999999')).toBeUndefined();
  });

  it('cadNorm: sem acento, sem espaço, sem caixa', () => {
    expect(T.cadNorm('Fez orçamento')).toBe(T.cadNorm('FEZ ORÇAMENTO'));
    expect(T.cadNorm(null)).toBe('');
  });
});

// ── O DESENHO DAS CINCO LISTAS ────────────────────────────────────────────────
// Roda cadRender de verdade, com um document de mentira e os desenhos das células que não
// são desta tela (pares, padrão de entrada, valor) trocados por uma célula simples, e
// confere: o número de células de cada linha bate com o número de cabeçalhos.
function telaDeDesenho() {
  const html = lerHtml();
  const els: Record<string, any> = {};
  const el = (id: string) => (els[id] = els[id] || { id, value: '', style: {}, hidden: false, innerHTML: '', textContent: '', dataset: {} });
  const tb = { innerHTML: '' };
  const documento = { getElementById: el, querySelector: () => tb };
  const corpo = externos(html)
    + fatia(html, 'const CAD_AG_STATUS = {', '/** Lê a situação da agente')
    + `
const CAD_STATUS = { novo: 'Novo', falando: 'Falando', conectado: 'Conectado', sem_interesse: 'Sem interesse' };
const CAD_PISO_MIL = 50;
let cadDados = null, cadMatches = [], cadParesAberto = null;
const cadVendedores = () => ['Diego'];
const cadRenderChamadaCurioso = () => {}, cadRenderMatch = () => { document.getElementById('cad-tabela').feito = 'match'; };
const cadPainelPares = () => {};
const cadParesCel = () => '<td>perto</td>', cadPadraoCel = () => '<td>padrao</td>', cadValorSelect = () => '<span>valor</span>';
const cadRelacaoBadge = r => '<span class="cad-rel">' + escapeHtml(r.ponto_relacao || '') + '</span>';
const cadPosseDe = r => /dono|propriet/i.test(r.ponto_relacao || '') ? 'pro' : null;
const cadValorOk = () => false, cadRelacaoDaFicha = () => '', cadParesHTML = () => 'pares';
const cadRef = r => 'x:' + r.id;
` + fatia(html, 'const CAD_COLUNAS = {', '// TERMO A PARTIR DO CADASTRO')
    + `
return { cadRender, CAD_COLUNAS, cadMontaSelect, cadEstudoOrdemTroca, cadEstudoTopTroca, estudoOrdem: () => cadEstudoOrdem, estudoTop: () => cadEstudoTop,
  set: (k, v) => { ({ cadLado: x => { cadLado = x; }, cadDados: x => { cadDados = x; }, cadParesAberto: x => { cadParesAberto = x; },
    cadAtendPronto: x => { cadAtendPronto = x; }, cadAgendaCheia: x => { cadAgendaCheia = x; },
    agendas: x => { cadAgendasChave = x; }, atend: x => { cadAtend = x; }, etiquetas: x => { cadEtiquetas = x; },
    agendaFalhou: x => { cadAgendaFalhou = x; },
    estudo: x => { cadEstudo = x; }, estudoTop: x => { cadEstudoTop = x; }, estudoOrdem: x => { cadEstudoOrdem = x; } })[k](v); } };`;
  const f = new Function('document', 'let cadLado = "ponto";\n' + corpo) as (d: unknown) => any;
  return { ...f(documento), el, tb };
}

const D = telaDeDesenho();
const LISTAS = ['ponto', 'capital', 'curioso', 'integrador', 'agenda'] as const;
const linhasDe = (html: string) => html.split('<tr').slice(1);
const nCelulas = (tr: string) => (tr.match(/<td\b/g) || []).length;
const nCabecalhos = (tr: string) => (tr.match(/<th\b/g) || []).length;

function dadosDeTeste() {
  const base = (i: number, extra: Record<string, unknown> = {}) => ({
    id: i, tab: 'eletroposto_parceria', nome: 'Pessoa ' + i, cidade: 'Uberlândia', created_at: '2026-10-10T12:00:00Z',
    telefone: '349911122' + String(10 + i), status: 'novo', ...extra,
  });
  return {
    ponto: [base(1, { ponto_tipo: 'Posto', ponto_relacao: 'Sou o proprietário' }),
      base(2, { tab: 'agendamentos', deAgenda: true, ponto_fluxo: 'Marcado ARRENDAMENTO na agenda' }),
      base(3, { tab: 'eletroposto_nota1', deFicha: true, ponto_fluxo: 'Tenho um local definido' })],
    capital: [base(4, { valor_investir: 'R$ 100 mil', ponto_relacao: 'Sou inquilino' }), base(5, { valor_investir: 'R$ 80 mil' })],
    curioso: [base(6, { valor_investir: null }), base(7, { tab: 'eletroposto_nota1', deFicha: true })],
    integrador: [base(8, { integrador_atuacao: 'Instala' }), base(9)],
  };
}

describe('cadRender: as cinco listas desenham tantas células quantos cabeçalhos', () => {
  beforeEach(() => {
    D.set('cadDados', dadosDeTeste());
    D.set('cadAtendPronto', true);
    D.set('cadAgendaCheia', false);
    D.set('cadParesAberto', null);
    D.set('agendas', new Map([
      ['3491112211', card({ id: 601, cliente_telefone: '34991112211', cliente_nome: 'Pessoa 1', quando: '2026-10-14T13:00:00Z' })],
      ['3491112214', card({ id: 604, cliente_telefone: '34991112214', cliente_nome: 'Pessoa 4', quando: '2026-10-13T13:00:00Z', created_by: 'agente_eletroposto', status: 'cotista' })],
    ]));
    D.set('atend', new Map());
    D.set('etiquetas', {});
    for (const id of ['cad-busca', 'cad-filtro', 'cad-sit', 'cad-etq', 'cad-vend']) D.el(id).value = '';
    D.el('cad-per').value = 'tudo';
  });

  for (const lado of LISTAS) {
    it(`${lado}: cabeçalhos e linhas com o mesmo número de colunas`, () => {
      D.set('cadLado', lado);
      D.cadRender();
      const trs = linhasDe(D.tb.innerHTML);
      const cab = trs.find(t => t.includes('<th'))!;
      expect(cab).toBeTruthy();
      const n = nCabecalhos(cab);
      expect(n).toBe(D.CAD_COLUNAS[lado].length);
      const dados = trs.filter(t => !t.includes('<th'));
      expect(dados.length).toBeGreaterThan(0);
      for (const tr of dados) expect(nCelulas(tr), tr.slice(0, 120)).toBe(n);
    });
  }

  it('o Atendimento é a segunda coluna de todas as listas, o Status a última (menos Na agenda)', () => {
    for (const lado of LISTAS) {
      expect(D.CAD_COLUNAS[lado].slice(0, 2)).toEqual(['Quem', 'Atendimento']);
      expect(D.CAD_COLUNAS[lado].includes('Agenda')).toBe(false);
      expect(D.CAD_COLUNAS[lado].includes('Consultor')).toBe(false);
      expect(D.CAD_COLUNAS[lado].includes('Situação')).toBe(false);
      if (lado !== 'agenda') expect(D.CAD_COLUNAS[lado].at(-1)).toBe('Status');
    }
    expect(D.CAD_COLUNAS.agenda).toEqual(['Quem', 'Atendimento', 'Reunião', 'Cidade', 'Origem', 'Também em']);
  });

  for (const lado of LISTAS) {
    it(`${lado}: a mensagem de "nada encontrado" ocupa todas as colunas, vazia ou filtrada`, () => {
      D.set('cadLado', lado);
      // lista vazia
      D.set('cadDados', { ponto: [], capital: [], curioso: [], integrador: [] });
      D.set('agendas', new Map());
      D.cadRender();
      expect(D.tb.innerHTML).toContain(`colspan="${D.CAD_COLUNAS[lado].length}"`);
      // busca que não acha
      D.set('cadDados', dadosDeTeste());
      D.set('agendas', new Map([['3491112211', card({ cliente_telefone: '34991112211' })]]));
      D.el('cad-busca').value = 'zzzz-ninguem';
      D.cadRender();
      expect(D.tb.innerHTML).toContain(`colspan="${D.CAD_COLUNAS[lado].length}"`);
      expect(D.tb.innerHTML).toContain('Nada com esse filtro');
    });
  }

  it('a linha do painel "quem está perto" ocupa todas as colunas de Arrendamento e Investidores', () => {
    for (const [lado, ref] of [['ponto', 'x:1'], ['capital', 'x:4']] as const) {
      D.set('cadLado', lado);
      D.set('cadParesAberto', ref);
      D.cadRender();
      const par = linhasDe(D.tb.innerHTML).find(t => t.includes('cad-par-tr'))!;
      expect(par, lado).toBeTruthy();
      expect(par).toContain(`colspan="${D.CAD_COLUNAS[lado].length}"`);
    }
  });

  it('Arrendamento: a origem aparece uma vez só na coluna Local, e não há coluna Situação', () => {
    D.set('cadLado', 'ponto');
    D.cadRender();
    const trs = linhasDe(D.tb.innerHTML).filter(t => !t.includes('<th'));
    const daAgenda = trs.find(t => t.includes('Pessoa 2'))!;
    expect(daAgenda).toContain('Marcado ARRENDAMENTO na agenda');
    expect(daAgenda).not.toContain('da agenda');
    const daFicha = trs.find(t => t.includes('Pessoa 3'))!;
    expect(daFicha).toContain('da ficha');
    expect(daFicha).toContain('Tenho um local definido');
    expect(D.tb.innerHTML).not.toContain('<th>Situação</th>');
  });

  it('a posse do local aparece uma vez por linha (selo no Arrendamento; selo ou texto nas outras)', () => {
    D.set('cadLado', 'ponto'); D.cadRender();
    const p1 = linhasDe(D.tb.innerHTML).find(t => t.includes('Pessoa 1'))!;
    expect((p1.match(/Sou o propriet/g) || []).length).toBe(1);
    D.set('cadLado', 'capital'); D.cadRender();
    const p4 = linhasDe(D.tb.innerHTML).find(t => t.includes('Pessoa 4'))!;
    expect((p4.match(/Sou inquilino/g) || []).length).toBe(1);
    const p5 = linhasDe(D.tb.innerHTML).find(t => t.includes('Pessoa 5'))!;
    expect(p5).not.toContain('não perguntado');
  });

  it('Investidores: o card vem pela chave inteira, com as pílulas e o select de Status manual', () => {
    D.set('cadLado', 'capital'); D.cadRender();
    const p4 = linhasDe(D.tb.innerHTML).find(t => t.includes('Pessoa 4'))!;
    expect(p4).toContain('<span class="cad-sit card">Cotista</span>');
    expect(p4).toContain('<select class="cad-st"');
    expect(p4).toContain('cadStatus(');
    const p5 = linhasDe(D.tb.innerHTML).find(t => t.includes('Pessoa 5'))!;
    expect(p5).toContain('Na fila');
    expect(D.el('cad-sit').innerHTML).toContain('Na fila (1)');
    expect(D.el('cad-etq').innerHTML).toContain('Sem etiqueta (1)');
    expect(D.el('cad-etq').innerHTML).toContain('COTISTA (1)');
    expect(D.el('cad-sit-resumo').textContent).toContain('Na fila 1');
    expect(D.el('cad-sit-resumo').hidden).toBe(false);
  });

  it('o resumo e os filtros de situação, etiqueta e consultor existem em todas as listas', () => {
    for (const lado of LISTAS) {
      D.set('cadLado', lado); D.cadRender();
      expect(D.el('cad-sit').style.display, lado).toBe('');
      expect(D.el('cad-etq').style.display, lado).toBe('');
      expect(D.el('cad-sit-resumo').hidden, lado).toBe(false);
      expect(D.el('cad-sit-resumo').textContent.length, lado).toBeGreaterThan(0);
      expect(D.el('cad-per').style.display, lado).toBe(lado === 'agenda' ? '' : 'none');
    }
  });

  it('filtra por etiqueta, por "sem etiqueta", por situação e por consultor (Helena incluída)', () => {
    D.set('cadLado', 'capital');
    D.set('atend', new Map([['3491112215', sessao('conversando', { chave: '3491112215' })]]));
    D.cadRender();
    expect(D.el('cad-vend').innerHTML).toContain('Helena');
    expect(D.el('cad-vend').innerHTML).toContain('Diego');
    D.el('cad-etq').value = 'COTISTA'; D.cadRender();
    let trs = linhasDe(D.tb.innerHTML).filter(t => !t.includes('<th'));
    expect(trs).toHaveLength(1); expect(trs[0]).toContain('Pessoa 4');
    D.el('cad-etq').value = '__sem__'; D.cadRender();
    trs = linhasDe(D.tb.innerHTML).filter(t => !t.includes('<th'));
    expect(trs).toHaveLength(1); expect(trs[0]).toContain('Pessoa 5');
    D.el('cad-etq').value = '';
    D.el('cad-vend').value = 'Helena'; D.cadRender();
    trs = linhasDe(D.tb.innerHTML).filter(t => !t.includes('<th'));
    expect(trs).toHaveLength(1); expect(trs[0]).toContain('Pessoa 5');
    D.el('cad-vend').value = '';
    D.el('cad-sit').value = 'Conversando'; D.cadRender();
    trs = linhasDe(D.tb.innerHTML).filter(t => !t.includes('<th'));
    expect(trs).toHaveLength(1);
  });

  it('Na agenda: uma linha por pessoa com Também em, origem e reunião; período e teto', () => {
    D.set('cadLado', 'agenda');
    D.el('cad-per').value = 'tudo';
    D.cadRender();
    const trs = linhasDe(D.tb.innerHTML).filter(t => !t.includes('<th'));
    expect(trs).toHaveLength(2);
    // a pessoa 4 está em Investidores: "Também em" diz; a origem fica na coluna Origem
    const p4 = trs.find(t => t.includes('Pessoa 4'))!;
    expect(p4).toContain('>Investidores<');
    expect(p4).toContain('13/10 10:00');
    expect(p4).toContain('href="/gerador/agenda?ag=604&ver=1"');
    expect(p4).not.toContain('<select');
    D.set('agendas', new Map([['3477778888', card({ id: 700, cliente_telefone: '34977778888', cliente_nome: 'Só na agenda' })]]));
    D.cadRender();
    const solo = linhasDe(D.tb.innerHTML).find(t => t.includes('Só na agenda'))!;
    expect(solo).toContain('EP Tráfego');
    expect(solo.trimEnd().endsWith('<td>—</td></tr>')).toBe(true);   // Também em vazio: só existe na agenda
    // período: hoje em diante (12/10 12:00 em Brasília): a reunião de 14/10 entra
    D.el('cad-per').value = 'hoje'; D.cadRender();
    expect(D.tb.innerHTML).toContain('Só na agenda');
    D.el('cad-per').value = '7'; D.cadRender();
    expect(D.tb.innerHTML).toContain('Nenhuma reunião neste período');
    // teto da leitura
    D.el('cad-per').value = 'tudo'; D.set('cadAgendaCheia', true); D.cadRender();
    expect(D.el('cad-sit-resumo').textContent).toContain('limite de 50.000 reuniões');
  });
});


// ── A LISTA "COM ESTUDO" ──────────────────────────────────────────────────────
// Dados fictícios. Só leitura: as funções puras montam a lista; cadRender a desenha.
const TOKEN = 'ab'.repeat(32);   // 64 hex
const LINK = `https://solardoc.app/_api/io/eletroposto/estudo/${TOKEN}`;
const LINK_CLIENTE = `https://solardoc.app/_api/io/eletroposto/estudo/cliente/${TOKEN}`;
const OBS_END = 'LP ELETROPOSTO · Posto\nEndereço: Rua das Flores, 100 · Centro · Uberlândia · CEP 38400-000 · ref.: perto da praça';

describe('Com estudo: o link do estudo', () => {
  it('acha o link interno no histórico, e na observação quando o histórico não tem', () => {
    expect(T.cadEstudoLink(`12/12 estudo feito\n${LINK}\n`, '')).toBe(LINK);
    expect(T.cadEstudoLink('', `nota\n${LINK}`)).toBe(LINK);
  });
  it('sem link, só com a versão do cliente, ou com token torto: vazio', () => {
    expect(T.cadEstudoLink('', '')).toBe('');
    expect(T.cadEstudoLink(null, undefined)).toBe('');
    expect(T.cadEstudoLink(LINK_CLIENTE, '')).toBe('');                       // o do cliente tem nota e lucro de menos: nunca é o link da tela
    expect(T.cadEstudoLink(`${LINK}ab`, '')).toBe('');                        // 66 hex
    expect(T.cadEstudoLink(LINK.slice(0, -1), '')).toBe('');                  // 63 hex
    expect(T.cadEstudoLink(LINK.replace('solardoc.app', 'outro.site'), '')).toBe('');
  });
  it('com os dois links no histórico, devolve o do consultor', () => {
    expect(T.cadEstudoLink(`${LINK_CLIENTE}\n${LINK}`, '')).toBe(LINK);
  });
});

describe('Com estudo: endereço e nota', () => {
  it('endereço da observação, sem CEP e sem a referência da pessoa', () => {
    expect(T.cadEstudoEndereco(OBS_END)).toBe('Rua das Flores, 100 · Centro · Uberlândia');
    expect(T.cadEstudoEndereco('sem a linha')).toBe('');
    expect(T.cadEstudoEndereco(null)).toBe('');
  });
  it('nota: número, vírgula vira ponto, nulo e lixo ficam sem nota (zero é nota)', () => {
    expect(T.cadEstudoNum('8.4')).toBe(8.4);
    expect(T.cadEstudoNum('8,4')).toBe(8.4);
    expect(T.cadEstudoNum(0)).toBe(0);
    for (const v of [null, undefined, '', 'abc']) expect(T.cadEstudoNum(v), String(v)).toBeNull();
  });
});

describe('Com estudo: quem entra e em qual reunião', () => {
  const rc = (id: number, tel: string, quando: string, extra: Record<string, unknown> = {}) =>
    [id, { id, quando, cliente_nome: 'Pessoa ' + id, cliente_telefone: tel, cidade: 'Uberlândia', ...extra }] as const;
  const obs = (end: string | null) => ({ historico: LINK, observacao: end == null ? 'só a LP' : `LP ELETROPOSTO · Posto\nEndereço: ${end}` });
  const textosDe = (...itens: [number, string | null][]) => new Map(itens.map(([id, end]) => [id, obs(end)] as const));

  it('nota nula fica fora; nota zero entra', () => {
    const cards = new Map([rc(1, '34991110001', '2026-12-01T12:00:00Z'), rc(2, '34991110002', '2026-12-01T12:00:00Z'), rc(3, '34991110003', '2026-12-01T12:00:00Z')]);
    const notas = [{ agendamento_id: 1, indice: null }, { agendamento_id: 2, indice: 0 }, { agendamento_id: 3, indice: 7.2 }];
    expect(T.cadEstudoCandidatas(notas, cards).map(x => x.id).sort()).toEqual([2, 3]);
    const r = T.cadEstudoEscolher(notas, cards, textosDe([1, 'Rua A, 1'], [2, 'Rua B, 2'], [3, 'Rua C, 3']));
    expect(r.map(x => x.id).sort()).toEqual([2, 3]);
  });
  it('reunião sem card conhecido ou sem telefone válido não entra', () => {
    const cards = new Map([rc(1, '', '2026-12-01T12:00:00Z')]);
    expect(T.cadEstudoEscolher([{ agendamento_id: 1, indice: 8 }, { agendamento_id: 99, indice: 9 }], cards, textosDe([1, 'Rua A, 1'], [99, 'Rua A, 1']))).toEqual([]);
  });

  it('REGRA DA LINHA: mesma pessoa e MESMO endereço em duas reuniões vira uma linha, a de MAIORES PONTOS (sem pré-nota, a de maior nota; não a mais recente)', () => {
    const cards = new Map([
      rc(1, '34991110001', '2026-12-01T12:00:00Z'),
      rc(2, '5534991110001', '2026-12-10T12:00:00Z'),    // mesma chave, mais nova, nota menor
    ]);
    const notas = [{ agendamento_id: 1, indice: 9 }, { agendamento_id: 2, indice: 6.5 }];
    // o mesmo endereço escrito de outro jeito (acento, caixa, pontuação, espaços) é o mesmo endereço
    const r = T.cadEstudoEscolher(notas, cards, textosDe([1, 'Rua das Flores, 100 · Centro'], [2, 'RUA DAS FLORES  100 - centro']));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: 1, nota: 9, chave: '3491110001' });
  });
  it('empate de pontos e de nota no mesmo par: fica a reunião mais recente (mesmo com o id menor)', () => {
    const cards = new Map([rc(2, '34991110001', '2026-12-01T12:00:00Z'), rc(1, '34991110001', '2026-12-10T12:00:00Z')]);
    const r = T.cadEstudoEscolher([{ agendamento_id: 2, indice: 8 }, { agendamento_id: 1, indice: 8 }], cards, textosDe([1, 'Rua A, 1'], [2, 'Rua A, 1']));
    expect(r.map(x => x.id)).toEqual([1]);
  });
  it('C: a reunião que vale é a de MAIORES PONTOS, como no servidor: nota 9 com pré-nota 30 (48) perde para nota 7 com pré-nota 90 (84)', () => {
    const cards = new Map([rc(1, '34991110001', '2026-12-10T12:00:00Z'), rc(2, '34991110001', '2026-12-01T12:00:00Z')]);
    const tx = textosDe([1, 'Rua A, 1'], [2, 'Rua A, 1']);
    for (const ordem of [[1, 2], [2, 1]]) {                                   // a ordem de chegada não muda o resultado
      const notas = ordem.map(id => id === 1 ? { agendamento_id: 1, indice: 9, pre_nota: 30 } : { agendamento_id: 2, indice: 7, pre_nota: 90 });
      const r = T.cadEstudoEscolher(notas, cards, tx);
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ id: 2, nota: 7, pre_nota: 90 });
      expect(T.cadEstudoPontos(r[0].pre_nota, r[0].nota)).toBe(84);
      const linha = T.cadEstudoMontar(r, tx).linhas[0];
      expect([linha.nota, linha.pontos]).toEqual([7, 84]);
    }
    // mesmos pontos (80) nas duas reuniões: fica a de maior nota
    const iguais = T.cadEstudoEscolher([{ agendamento_id: 1, indice: 8, pre_nota: 80 }, { agendamento_id: 2, indice: 9, pre_nota: 76 }], cards, tx);
    expect(iguais.map(x => [x.id, T.cadEstudoPontos(x.pre_nota, x.nota)])).toEqual([[2, 80]]);   // 56 + 24 = 80 e 53,2 + 27 = 80: nota 9 vence
  });
  it('mesma pessoa com dois endereços diferentes aparece duas vezes', () => {
    const cards = new Map([rc(1, '34991110001', '2026-12-01T12:00:00Z'), rc(2, '34991110001', '2026-12-10T12:00:00Z')]);
    const r = T.cadEstudoEscolher([{ agendamento_id: 1, indice: 9 }, { agendamento_id: 2, indice: 6.5 }], cards, textosDe([1, 'Rua A, 1'], [2, 'Av. B, 2']));
    expect(r.map(x => x.id).sort()).toEqual([1, 2]);
  });
  it('a CIDADE do card entra na chave: mesma rua e número em cidades diferentes = duas linhas', () => {
    const cards = new Map([
      rc(1, '34991110001', '2026-12-01T12:00:00Z', { cidade: 'Uberlândia' }),
      rc(2, '34991110001', '2026-12-02T12:00:00Z', { cidade: 'Araguari' }),
    ]);
    const notas = [{ agendamento_id: 1, indice: 9 }, { agendamento_id: 2, indice: 6 }];
    const tx = textosDe([1, 'Rua A, 100'], [2, 'Rua A, 100']);
    expect(T.cadEstudoEscolher(notas, cards, tx).map(x => x.id).sort()).toEqual([1, 2]);
  });
  it('mesma cidade (escrita de outro jeito): uma linha, a de maior nota; cidade vazia nos dois: uma linha', () => {
    const notas = [{ agendamento_id: 1, indice: 6 }, { agendamento_id: 2, indice: 9 }];
    const tx = textosDe([1, 'Rua A, 100'], [2, 'Rua A, 100']);
    const mesma = new Map([
      rc(1, '34991110001', '2026-12-01T12:00:00Z', { cidade: 'Uberlândia' }),
      rc(2, '34991110001', '2026-12-02T12:00:00Z', { cidade: 'UBERLANDIA ' }),
    ]);
    expect(T.cadEstudoEscolher(notas, mesma, tx).map(x => x.id)).toEqual([2]);
    for (const vazia of ['', null, undefined]) {
      const vazios = new Map([
        rc(1, '34991110001', '2026-12-01T12:00:00Z', { cidade: vazia }),
        rc(2, '34991110001', '2026-12-02T12:00:00Z', { cidade: vazia }),
      ]);
      expect(T.cadEstudoEscolher(notas, vazios, tx).map(x => x.id), String(vazia)).toEqual([2]);
    }
  });
  it('dois telefones diferentes no mesmo endereço continuam duas linhas', () => {
    const cards = new Map([rc(1, '34991110001', '2026-12-01T12:00:00Z'), rc(2, '34991110002', '2026-12-02T12:00:00Z')]);
    const notas = [{ agendamento_id: 1, indice: 8 }, { agendamento_id: 2, indice: 8 }];
    const tx = textosDe([1, 'Rua A, 1'], [2, 'Rua A, 1']);
    expect(T.cadEstudoMontar(T.cadEstudoEscolher(notas, cards, tx), tx).linhas).toHaveLength(2);
  });
  it('o endereço normalizado ignora acento, caixa, pontuação e espaços', () => {
    expect(T.cadEstudoEndNorm('  Av. São João, 10 — Centro ')).toBe('av sao joao 10 centro');
    expect(T.cadEstudoEndNorm('')).toBe('');
    expect(T.cadEstudoEndNorm(null)).toBe('');
  });

  it('sem a linha "Endereço:" na observação da reunião, ela fica FORA (não há endereço de reserva)', () => {
    const cards = new Map([rc(1, '34991110001', '2026-12-01T12:00:00Z'), rc(2, '34991110002', '2026-12-01T12:00:00Z')]);
    const notas = [{ agendamento_id: 1, indice: 8 }, { agendamento_id: 2, indice: 7 }];
    const tx = textosDe([1, null], [2, 'Rua B, 2']);
    const r = T.cadEstudoMontar(T.cadEstudoEscolher(notas, cards, tx), tx).linhas;
    expect(r.map(l => l.id)).toEqual([2]);
    expect(T.cadEstudoEscolher(notas, cards, new Map())).toEqual([]);           // nem lida a observação: nada entra
  });
  it('com nota e sem link ENTRA, com link vazio, e é contado em semLink', () => {
    const cards = new Map([rc(1, '34991110001', '2026-12-01T12:00:00Z'), rc(2, '34991110002', '2026-12-01T12:00:00Z'), rc(3, '34991110003', '2026-12-01T12:00:00Z')]);
    const notas = [1, 2, 3].map(i => ({ agendamento_id: i, indice: 5 + i }));
    const tx = new Map<number, unknown>([[1, { historico: '', observacao: OBS_END }], [2, { historico: LINK, observacao: OBS_END }], [3, { historico: 'nada', observacao: OBS_END }]]);
    const r = T.cadEstudoMontar(T.cadEstudoEscolher(notas, cards, tx), tx);
    expect(r.linhas).toHaveLength(3);
    expect(r.semLink).toBe(2);
    expect(r.linhas.find(l => l.id === 2)!.link).toBe(LINK);
    expect(r.linhas.find(l => l.id === 1)!.link).toBe('');
  });
  it('a casa do lead vira "a confirmar" e NUNCA tira a pessoa da lista', () => {
    const cards = new Map([rc(1, '34991110001', '2026-12-01T12:00:00Z')]);
    const tx = new Map<number, unknown>([[1, { historico: LINK, observacao: 'Endereço: Rua A, 1 (endereço do lead)' }]]);
    const l = T.cadEstudoMontar(T.cadEstudoEscolher([{ agendamento_id: 1, indice: 8 }], cards, tx), tx).linhas;
    expect(l).toHaveLength(1);
    expect(l[0].aConfirmar).toBe(true);
  });
});

describe('Com estudo: ordem e Top 10', () => {
  const lin = (id: number, nota: number, quando = '2026-12-01T12:00:00Z') => ({ id, nota, quando });
  it('maior nota primeiro por padrão; asc inverte; empate vai para a reunião mais recente', () => {
    const l = [lin(1, 6), lin(2, 9.1), lin(3, 8, '2026-12-01T12:00:00Z'), lin(4, 8, '2026-12-05T12:00:00Z')];
    expect(T.cadEstudoSort(l, 'desc').map(x => (x as any).id)).toEqual([2, 4, 3, 1]);
    expect(T.cadEstudoSort(l, 'asc').map(x => (x as any).id)).toEqual([1, 4, 3, 2]);   // o empate segue com a reunião mais recente na frente
  });
  it('a ordem usa o número: 10 vem antes de 9,5 (nada de ordenar por texto "9,5")', () => {
    expect(T.cadEstudoSort([lin(1, 9.5), lin(2, 10)], 'desc').map(x => (x as any).id)).toEqual([2, 1]);
  });
  it('Top 10 (sem pré-nota os Pontos são a nota x 10): no máximo 10, em ordem decrescente; empate na 10ª posição fica com a reunião mais recente', () => {
    const l = Array.from({ length: 12 }, (_, i) => lin(i + 1, 5 + (i % 4)));
    expect(T.cadEstudoTop10(l)).toHaveLength(10);
    // três notas 7 empatadas na borda, de datas diferentes: só a mais recente passa
    const borda = [...Array.from({ length: 9 }, (_, i) => lin(i + 1, 9)), lin(20, 7, '2026-11-01T12:00:00Z'), lin(21, 7, '2026-12-09T12:00:00Z'), lin(22, 7, '2026-12-03T12:00:00Z')];
    const top = T.cadEstudoTop10(borda);
    expect(top).toHaveLength(10);
    expect(top[9].id).toBe(21);
    expect(top.map(x => x.nota)).toEqual([...top.map(x => x.nota)].sort((a, b) => b - a));
    expect(T.cadEstudoTop10([lin(1, 8), lin(2, 9)]).map(x => x.id)).toEqual([2, 1]);   // menos de 10: devolve todos
  });
});

describe('Com estudo: o desenho da lista', () => {
  const card2 = (id: number, tel: string, extra: Record<string, unknown> = {}) => card({ id, cliente_telefone: tel, cliente_nome: 'Pessoa ' + id, ...extra });
  const linha = (id: number, nota: number, extra: Record<string, unknown> = {}) => {
    const tel = '3499111' + String(1000 + id);
    const c = card2(id, tel, { quando: '2026-12-01T13:00:00Z' });
    return { id, chave: '34' + tel.slice(-8), nome: 'Pessoa ' + id, telefone: tel, cidade: 'Uberlândia', endereco: `Rua ${id}, ${id}`,
      nota, link: LINK, quando: '2026-12-01T13:00:00Z', card: c, aConfirmar: false, ...extra };
  };
  const dados = (linhas: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({ linhas, semLink: 0, falhou: false, ...extra });
  const trs = () => linhasDe(D.tb.innerHTML).filter(t => !t.includes('<th'));

  beforeEach(() => {
    D.set('cadDados', dadosDeTeste());
    D.set('cadAtendPronto', true);
    D.set('cadAgendaCheia', false);
    D.set('cadLado', 'estudo');
    D.set('estudoTop', false);
    D.set('estudoOrdem', 'desc');
    D.set('agendaFalhou', false);
    D.set('agendas', new Map());
    D.set('atend', new Map());
    D.set('etiquetas', {});
    for (const id of ['cad-busca', 'cad-filtro', 'cad-sit', 'cad-etq', 'cad-vend', 'cad-nota']) D.el(id).value = '';
    D.el('cad-per').value = 'tudo';
  });

  it('colunas, em ordem, e uma célula por cabeçalho em cada linha', () => {
    expect(D.CAD_COLUNAS.estudo).toEqual(['#', 'Quem', 'Atendimento', 'Endereço', 'Cidade', 'Nota', 'Pontos', 'Estudo', 'Também em', 'Reunião']);
    D.set('estudo', dados([linha(1, 8.4), linha(2, 6), linha(3, 3, { link: '' })]));
    D.cadRender();
    const todas = linhasDe(D.tb.innerHTML);
    const cab = todas.find(t => t.includes('<th'))!;
    expect(nCabecalhos(cab)).toBe(D.CAD_COLUNAS.estudo.length);
    for (const tr of trs()) expect(nCelulas(tr), tr.slice(0, 100)).toBe(D.CAD_COLUNAS.estudo.length);
    expect(cab).toContain('aria-sort="descending"');
  });
  it('nota com vírgula, cor por faixa, link interno em aba nova e "sem link" em cinza', () => {
    D.set('estudo', dados([linha(1, 8.4), linha(2, 6.2), linha(3, 3, { link: '' })], { semLink: 1 }));
    D.cadRender();
    const [a, b, c] = trs();
    expect(a).toContain('>8,4<');  expect(a).toContain('--c:#7DD117');
    expect(b).toContain('--c:#FBBF24');
    expect(c).toContain('--c:#94A3B8');
    expect(a).toContain(`href="${LINK}" target="_blank" rel="noopener">Abrir estudo`);
    expect(a).not.toContain('/cliente/');
    expect(c).toContain('sem link');
    expect(c).not.toContain('Abrir estudo');
  });
  it('(d) ordena pela nota, maior primeiro; o cabeçalho troca a ordem', () => {
    D.set('estudo', dados([linha(1, 6), linha(2, 9), linha(3, 7.5)]));
    D.cadRender();
    expect(trs().map(t => /Pessoa (\d)/.exec(t)![1])).toEqual(['2', '3', '1']);
    D.set('estudoOrdem', 'asc'); D.cadRender();
    expect(trs().map(t => /Pessoa (\d)/.exec(t)![1])).toEqual(['1', '3', '2']);
    // o "#" é a posição na ordem que está na tela: em ordem crescente a nota 9 é a última (3)
    expect(trs().map(t => /class="cad-pos">(\d+)</.exec(t)![1])).toEqual(['1', '2', '3']);
    expect(trs()[2]).toContain('Pessoa 2');
  });
  it('(e) nota mínima 8 filtra; o resumo conta antes do corte', () => {
    D.set('estudo', dados([linha(1, 9), linha(2, 8), linha(3, 7), linha(4, 6), linha(5, 2)]));
    D.el('cad-nota').value = '8'; D.cadRender();
    expect(trs()).toHaveLength(2);
    expect(D.el('cad-sit-resumo').textContent).toBe('Total 5 · Nota 8+ 2 · 6 a 8 2');
    D.el('cad-nota').value = '6'; D.cadRender();
    expect(trs()).toHaveLength(4);
    D.el('cad-nota').value = ''; D.cadRender();
    expect(trs()).toHaveLength(5);
  });
  it('a busca acha pelo endereço; o resumo avisa quantos estão sem link', () => {
    D.set('estudo', dados([linha(1, 9, { endereco: 'Av. Rondon Pacheco, 4000' }), linha(2, 8, { link: '' })]));
    D.el('cad-busca').value = 'rondon'; D.cadRender();
    expect(trs()).toHaveLength(1);
    D.el('cad-busca').value = ''; D.cadRender();
    expect(D.el('cad-sit-resumo').textContent).toContain('Sem link 1');
  });
  it('(g) todos entram, qualquer etiqueta ou situação (até quem nunca teve card de negócio)', () => {
    const ls = [linha(1, 9), linha(2, 8), linha(3, 7), linha(4, 6)];
    D.set('estudo', dados(ls));
    D.set('agendas', new Map([
      [ls[0].chave, card2(1, ls[0].telefone, { status: 'cotista', quando: '2026-12-01T13:00:00Z' })],
      [ls[1].chave, card2(2, ls[1].telefone, { status: 'arrendamento', quando: '2026-12-01T13:00:00Z' })],
      [ls[2].chave, card2(3, ls[2].telefone, { status: 'nao_atendeu', quando: '2026-12-01T13:00:00Z' })],
    ]));
    D.cadRender();
    expect(trs()).toHaveLength(4);
    expect(trs()[0]).toContain('Cotista');                         // a etiqueta continua aparecendo
    expect(trs()[3]).toContain('Sem atendimento');                 // sem card: a pessoa segue na lista
    expect(D.el('cad-sit').style.display).toBe('');
    expect(D.el('cad-etq').style.display).toBe('');
    expect(D.el('cad-per').style.display).toBe('');
    expect(D.el('cad-filtro').value).toBe('');
  });
  it('(h) escolher uma etiqueta restringe a lista; voltar a "Toda etiqueta" devolve todos', () => {
    const ls = [linha(1, 9), linha(2, 8), linha(3, 7)];
    D.set('estudo', dados(ls));
    D.set('agendas', new Map([
      [ls[0].chave, card2(1, ls[0].telefone, { status: 'cotista', quando: '2026-12-01T13:00:00Z' })],
      [ls[1].chave, card2(2, ls[1].telefone, { status: 'arrendamento', quando: '2026-12-01T13:00:00Z' })],
    ]));
    D.cadRender();
    expect(D.el('cad-etq').innerHTML).toContain('COTISTA (1)');
    D.el('cad-etq').value = 'COTISTA'; D.cadRender();
    expect(trs()).toHaveLength(1); expect(trs()[0]).toContain('Pessoa 1');
    D.el('cad-etq').value = '__sem__'; D.cadRender();
    expect(trs()).toHaveLength(1); expect(trs()[0]).toContain('Pessoa 3');
    D.el('cad-etq').value = ''; D.cadRender();
    expect(trs()).toHaveLength(3);
  });
  it('(i) Top 10 ligado mostra no máximo 10, decrescente, com a posição 1 a 10; desligado volta a lista inteira', () => {
    const ls = Array.from({ length: 13 }, (_, i) => linha(i + 1, 5 + (i % 5)));
    D.set('estudo', dados(ls));
    D.set('estudoTop', true); D.cadRender();
    const t = trs();
    expect(t).toHaveLength(10);
    expect(t.map(x => Number(/class="cad-pos">(\d+)</.exec(x)![1]))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const notas = t.map(x => Number(/--c:#[0-9A-F]+">(\d+),(\d)</i.exec(x)!.slice(1, 3).join('.')));
    expect(notas).toEqual([...notas].sort((a, b) => b - a));
    expect(D.el('cad-sit-resumo').textContent).toContain('Total 13');   // o resumo conta a lista inteira
    D.set('estudoOrdem', 'asc'); D.cadRender();
    expect(trs()[0]).toContain('>9,0<');                                 // Top 10 manda: sempre decrescente
    D.set('estudoTop', false); D.cadRender();
    expect(trs()).toHaveLength(13);
  });
  it('lista ainda carregando, leitura falhada e lista vazia dizem coisas diferentes e ocupam todas as colunas', () => {
    const n = D.CAD_COLUNAS.estudo.length;
    D.set('estudo', null); D.cadRender();
    expect(D.tb.innerHTML).toContain('Carregando as notas'); expect(D.tb.innerHTML).toContain(`colspan="${n}"`);
    D.set('estudo', { linhas: [], semLink: 0, falhou: true }); D.cadRender();
    expect(D.tb.innerHTML).toContain('Não consegui carregar as notas agora. Tente Atualizar.');
    D.set('estudo', dados([])); D.cadRender();
    expect(D.tb.innerHTML).toContain('Ninguém com endereço e estudo pronto');
    D.set('estudo', dados([linha(1, 9)])); D.el('cad-busca').value = 'zzzz'; D.cadRender();
    expect(D.tb.innerHTML).toContain('Nada com esse filtro');
  });
  it('"local a confirmar" aparece ao lado do endereço e a linha continua na lista', () => {
    D.set('estudo', dados([linha(1, 9, { aConfirmar: true }), linha(2, 8)]));
    D.cadRender();
    expect(trs()).toHaveLength(2);
    expect(trs()[0]).toContain('local a confirmar');
    expect(trs()[1]).not.toContain('local a confirmar');
  });
  it('Também em e Reunião usam a chave inteira e o horário de Brasília', () => {
    const l = linha(1, 9, { telefone: '5534991112222', chave: '3491112222', quando: '2026-12-22T11:15:00Z' });
    D.set('estudo', dados([l]));
    D.set('cadDados', { ...dadosDeTeste(), capital: [{ id: 50, telefone: '34991112222', nome: 'x', status: 'novo' }], ponto: [], curioso: [], integrador: [] });
    D.cadRender();
    expect(trs()[0]).toContain('>Investidores<');
    expect(trs()[0]).toContain('22/12 08:15');
  });
  it('não mexe nas outras listas: as cinco seguem com as mesmas colunas e contagens', () => {
    D.set('estudo', dados([linha(1, 9)]));
    for (const lado of LISTAS) {
      D.set('cadLado', lado); D.el('cad-per').value = 'tudo'; D.cadRender();
      expect(D.el('cad-nota').style.display, lado).toBe('none');
      expect(D.el('cad-top10').style.display, lado).toBe('none');
      expect(D.el('cad-per').style.display, lado).toBe(lado === 'agenda' ? '' : 'none');
    }
    expect(String(D.el('cad-cnt-ponto').textContent)).toBe('3');
    expect(String(D.el('cad-cnt-capital').textContent)).toBe('2');
    expect(String(D.el('cad-cnt-estudo').textContent)).toBe('1');
  });

  // ── rodada de correção ──
  it('Top 10 ligado: o clique no cabeçalho Nota é ignorado, o botão fica aria-disabled e a ordem não muda', () => {
    D.set('estudo', dados([linha(1, 6), linha(2, 9), linha(3, 7)]));
    D.cadEstudoTopTroca(null);
    expect(D.estudoTop()).toBe(true);
    D.cadRender();
    const cab = () => linhasDe(D.tb.innerHTML).find(t => t.includes('<th'))!;
    expect(cab()).toContain('aria-disabled="true"');
    // com o Top 10 ligado a ordem é por Pontos: a Nota fica sem ordem e sem seta, a coluna Pontos leva o aria-sort e a seta
    expect(cab()).toMatch(/<th aria-sort="none"><button[^>]*aria-disabled="true"[^>]*title="Desligue o Top 10 para ordenar pela nota">Nota<\/button><\/th>/);
    expect(cab()).not.toContain('Nota ↓');
    expect(cab()).not.toContain('sempre a maior nota');
    expect(cab()).toMatch(/<th aria-sort="descending" title="Pontos:[^>]*>Pontos ↓<\/th>/);
    D.cadEstudoOrdemTroca();                                   // clique ignorado
    expect(D.estudoOrdem()).toBe('desc');
    expect(trs().map(t => /Pessoa (\d)/.exec(t)![1])).toEqual(['2', '3', '1']);
  });
  it('ao desligar o Top 10 a lista volta SEMPRE para nota decrescente, e o cabeçalho mostra isso', () => {
    D.set('estudo', dados([linha(1, 6), linha(2, 9), linha(3, 7)]));
    D.cadRender();
    D.cadEstudoOrdemTroca();                                   // sem Top 10 o clique troca: agora crescente
    expect(D.estudoOrdem()).toBe('asc');
    D.cadEstudoTopTroca(null); D.cadEstudoTopTroca(null);      // liga e desliga
    expect(D.estudoTop()).toBe(false);
    expect(D.estudoOrdem()).toBe('desc');
    D.cadRender();
    const cab = linhasDe(D.tb.innerHTML).find(t => t.includes('<th'))!;
    expect(cab).toContain('<th aria-sort="descending"><button');
    expect(cab).not.toContain('aria-disabled');
    expect(cab).toContain('Nota ↓');
    expect(cab).toMatch(/<th title="Pontos:[^>]*>Pontos<\/th>/);     // desligado: a coluna Pontos volta sem aria-sort nem seta
    expect(trs().map(t => /Pessoa (\d)/.exec(t)![1])).toEqual(['2', '3', '1']);
    D.cadEstudoOrdemTroca();                                   // desligado: volta a trocar
    expect(D.estudoOrdem()).toBe('asc');
  });
  it('o aviso do teto de 50.000 reuniões também aparece no resumo da Com estudo (o mesmo texto da Na agenda)', () => {
    D.set('estudo', dados([linha(1, 9)]));
    D.set('cadAgendaCheia', true);
    D.cadRender();
    const resumo = D.el('cad-sit-resumo').textContent;
    expect(resumo).toContain('A leitura da agenda chegou ao limite de 50.000 reuniões: pode haver reuniões mais antigas fora desta lista');
    expect(resumo).toContain('Total 1');
    D.set('estudo', { linhas: [], semLink: 0, falhou: true });
    D.cadRender();
    expect(D.el('cad-sit-resumo').textContent).toContain('limite de 50.000 reuniões');
    D.set('cadAgendaCheia', false);
    D.set('estudo', dados([linha(1, 9)])); D.cadRender();
    expect(D.el('cad-sit-resumo').textContent).not.toContain('50.000');
  });
  it('(a) nome e endereço vindos do banco saem ESCAPADOS no HTML (nada vira tag nem atributo)', () => {
    D.set('estudo', dados([linha(1, 9, { nome: '<img src=x onerror=alert(1)>', endereco: 'Rua "A" <b>1</b>', cidade: '<script>x</script>' })]));
    D.cadRender();
    const h = D.tb.innerHTML;
    expect(h).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(h).toContain('Rua &quot;A&quot; &lt;b&gt;1&lt;/b&gt;');
    expect(h).not.toContain('<img');
    expect(h).not.toContain('<b>');
    expect(h).not.toContain('<script');
  });
  it('(e) só o endereço interno do estudo vira href: javascript:, token de 63 ou 66 hex e outro site, nunca', () => {
    const ruins = ['javascript:alert(1)', LINK.slice(0, -1), LINK + 'ab', LINK.replace('solardoc.app', 'outro.site'), LINK_CLIENTE];
    for (const ruim of ruins) {
      D.set('estudo', dados([linha(1, 9, { link: ruim })]));
      D.cadRender();
      expect(D.tb.innerHTML, ruim).not.toContain('Abrir estudo');
      expect(D.tb.innerHTML, ruim).not.toMatch(/href="javascript/i);
      expect(D.tb.innerHTML, ruim).toContain('sem link');
    }
    D.set('estudo', dados([linha(1, 9)]));
    D.cadRender();
    expect(D.tb.innerHTML).toContain(`href="${LINK}"`);
  });
  it('(d) agenda falhou: a aba AVISA, não mostra zero, e o resumo não apaga o aviso', () => {
    D.set('agendaFalhou', true);
    D.set('estudo', { linhas: [], semLink: 0, falhou: true });
    D.cadRender();
    expect(D.tb.innerHTML).toContain('Não consegui carregar as notas agora');
    expect(D.el('cad-sit-resumo').textContent).toContain('Não foi possível ler a agenda agora');
    expect(String(D.el('cad-cnt-estudo').textContent)).toBe('—');            // travessão, nunca 0
    D.set('estudo', dados([linha(1, 9)]));
    D.cadRender();
    expect(D.el('cad-sit-resumo').textContent).toMatch(/^Não foi possível ler a agenda agora · Total 1/);
    D.set('estudo', null); D.cadRender();
    expect(D.el('cad-sit-resumo').textContent).toContain('Não foi possível ler a agenda agora');
  });
  it('(4) período Tudo não exige data de reunião: a lista e o contador da aba batem; os outros períodos voltam a exigir', () => {
    D.set('estudo', dados([linha(1, 9), linha(2, 8, { quando: null }), linha(3, 7, { quando: '' })]));
    D.el('cad-per').value = 'tudo'; D.cadRender();
    expect(trs()).toHaveLength(3);
    expect(String(D.el('cad-cnt-estudo').textContent)).toBe('3');
    D.el('cad-per').value = '7'; D.cadRender();
    expect(D.tb.innerHTML).toContain('Nada com esse filtro');   // o relógio do teste é 12/10: 01/12 é futuro e as outras não têm data
  });
});

describe('Com estudo: o ranking do Top 10 mora numa função só', () => {
  it('cadEstudoRanking (sem pré-nota: Pontos = nota x 10): pontos, depois a reunião mais recente, depois o id', () => {
    const l = [{ id: 1, nota: 8, quando: '2026-12-01T12:00:00Z' }, { id: 2, nota: 8, quando: '2026-12-09T12:00:00Z' }, { id: 3, nota: 9, quando: '2026-11-01T12:00:00Z' }];
    expect(l.slice().sort(T.cadEstudoRanking).map(x => x.id)).toEqual([3, 2, 1]);
    expect(T.cadEstudoTop10(l).map(x => x.id)).toEqual([3, 2, 1]);
  });
});

// ── cadEstudoBuscar: a guarda de leitura velha e de conta trocada, e a agenda que falhou ──
function telaDeBusca() {
  const html = lerHtml();
  const corpo = externos(html)
    + fatia(html, 'const CAD_AG_STATUS = {', '/** Lê a situação da agente')
    + `
let _epGer = 1, renders = 0, rpc = async () => [], lote = async () => [], rpcChamadas = 0;
const supaRpc = (...a) => { rpcChamadas++; return rpc(...a); }, supaGet = (...a) => lote(...a);
const cadRender = () => { renders++; };
` + fatia(html, 'let cadEstudoSeq = 0;', '/** Os vendedores que aparecem')
    + `
return { buscar: cadEstudoBuscar, estado: () => cadEstudo, renders: () => renders, rpcChamadas: () => rpcChamadas,
  set: (k, v) => ({ rpc: x => { rpc = x; }, lote: x => { lote = x; }, ger: x => { _epGer = x; }, cards: x => { cadAgendaPorId = x; },
    falhou: x => { cadAgendaFalhou = x; }, estado: x => { cadEstudo = x; } })[k](v) };`;
  return new Function(corpo)() as {
    buscar: () => Promise<void>; estado: () => any; renders: () => number; rpcChamadas: () => number;
    set: (k: string, v: unknown) => void;
  };
}

describe('cadEstudoBuscar: leitura velha, conta trocada e agenda que falhou', () => {
  const cardB = (id: number, tel: string) => [id, { id, quando: '2026-12-01T12:00:00Z', cliente_nome: 'Pessoa ' + id, cliente_telefone: tel, cidade: 'Uberlândia' }] as const;
  const montar = () => {
    const B = telaDeBusca();
    B.set('cards', new Map([cardB(1, '34991110001'), cardB(2, '34991110002')]));
    B.set('lote', async (q: string) => [1, 2].filter(i => q.includes(String(i))).map(id => ({ id, historico: LINK, observacao: `Endereço: Rua ${id}, ${id}` })));
    return B;
  };

  it('leitura normal: uma linha por pessoa e endereço, nota e link, sem falha', async () => {
    const B = montar();
    B.set('rpc', async () => [{ agendamento_id: 1, indice: 8.5 }, { agendamento_id: 2, indice: null }]);
    await B.buscar();
    expect(B.estado()).toMatchObject({ falhou: false, semLink: 0 });
    expect(B.estado().linhas).toHaveLength(1);
    expect(B.estado().linhas[0]).toMatchObject({ id: 1, nota: 8.5, link: LINK, endereco: 'Rua 1, 1' });
  });
  it('(b) uma leitura LENTA e antiga que chega depois da nova é descartada', async () => {
    const B = montar();
    let solta: (v: unknown) => void = () => {};
    B.set('rpc', () => new Promise(ok => { solta = ok; }));
    const velha = B.buscar();                                         // seq 1, presa
    B.set('rpc', async () => [{ agendamento_id: 2, indice: 7 }]);
    await B.buscar();                                                 // seq 2, termina primeiro
    const nova = B.estado();
    expect(nova.linhas.map((l: any) => l.id)).toEqual([2]);
    solta([{ agendamento_id: 1, indice: 9.9 }]);                       // a velha acorda com outra resposta
    await velha;
    expect(B.estado()).toBe(nova);                                     // continua o estado novo, o mesmo objeto
  });
  it('(b) trocar de conta no meio da leitura descarta o resultado', async () => {
    const B = montar();
    let solta: (v: unknown) => void = () => {};
    B.set('rpc', () => new Promise(ok => { solta = ok; }));
    const p = B.buscar();
    B.set('ger', 2);                                                   // authLimpar sobe _epGer
    solta([{ agendamento_id: 1, indice: 9 }]);
    await p;
    expect(B.estado()).toBeNull();
    expect(B.renders()).toBe(0);
  });
  it('(d) agenda que falhou: marca falha sem nem chamar as notas (nunca "zero pessoas")', async () => {
    const B = montar();
    B.set('falhou', true);
    B.set('rpc', async () => [{ agendamento_id: 1, indice: 8 }]);
    await B.buscar();
    expect(B.estado()).toMatchObject({ falhou: true, linhas: [] });
    expect(B.rpcChamadas()).toBe(0);
  });
  it('a função de notas que falha, ou responde sem lista, também vira falha avisada', async () => {
    const B = montar();
    B.set('rpc', async () => { throw new Error('boom'); });
    await B.buscar();
    expect(B.estado().falhou).toBe(true);
    B.set('rpc', async () => ({ erro: 1 }));
    await B.buscar();
    expect(B.estado().falhou).toBe(true);
  });
  it('lê o histórico em lotes de no máximo 200 ids', async () => {
    const B = telaDeBusca();
    const cards = new Map<number, unknown>(), notas: unknown[] = [];
    for (let i = 1; i <= 450; i++) { cards.set(i, cardB(i, '3499' + String(1000000 + i))[1]); notas.push({ agendamento_id: i, indice: 5 }); }
    B.set('cards', cards);
    const consultas: string[] = [];
    B.set('lote', async (q: string) => { consultas.push(q); return []; });
    B.set('rpc', async () => notas);
    await B.buscar();
    expect(consultas).toHaveLength(3);
    for (const q of consultas) expect((q.match(/\d+(?=[,)])/g) || []).length).toBeLessThanOrEqual(200);
  });
});

// ── cadAba: o período de Com estudo e a volta ──
function telaDeAba() {
  const html = lerHtml();
  const els: Record<string, any> = {};
  const el = (id: string) => (els[id] = els[id] || { id, value: '', style: {}, hidden: false, innerHTML: '', textContent: '', dataset: {}, classList: { toggle: () => {} } });
  const corpo = `let cadLado = 'agenda'; const pontosFechar = () => {}; let cadPrecisaRecarregar = false, cadDados = null, cadParesAberto = null;
const cadCarregar = () => {}; const CAD_PISO_MIL = 50; let CAD_MAX_POR_PONTO = 3, CAD_MATCH_KM = 200; let renders = 0; const cadRender = () => { renders++; };
` + fatia(html, 'let cadPerAntesEstudo', 'async function cadCarregar') + `
return { cadAba, lado: () => cadLado };`;
  const f = new Function('document', corpo) as (d: unknown) => { cadAba: (l: string) => void; lado: () => string };
  return { ...f({ getElementById: el }), el };
}
describe('cadAba: o período da Com estudo', () => {
  it('(c) entrar em Com estudo põe o período em Tudo; sair devolve o valor de antes', () => {
    const A = telaDeAba();
    A.el('cad-per').value = '7';
    A.cadAba('estudo');
    expect(A.el('cad-per').value).toBe('tudo');
    A.cadAba('agenda');
    expect(A.el('cad-per').value).toBe('7');
    A.el('cad-per').value = 'hoje';
    A.cadAba('estudo'); A.cadAba('ponto');
    expect(A.el('cad-per').value).toBe('hoje');
  });
  it('(c) clicar de novo na própria aba não perde o valor guardado', () => {
    const A = telaDeAba();
    A.el('cad-per').value = 'hoje';
    A.cadAba('estudo'); A.cadAba('estudo');
    A.cadAba('agenda');
    expect(A.el('cad-per').value).toBe('hoje');
  });
  it('Com estudo esconde o filtro de status e a Na agenda não é afetada', () => {
    const A = telaDeAba();
    A.cadAba('estudo');
    expect(A.el('cad-filtro').style.display).toBe('none');
    A.cadAba('ponto');
    expect(A.el('cad-filtro').style.display).toBe('');
  });
});

// ── cadCarregar EXECUTADO: zera a lista E sobe o seq, e a leitura antiga que chega depois é descartada ──
function telaDeCarga() {
  const html = lerHtml();
  const tb = { innerHTML: '' };
  const documento = { querySelector: () => tb, getElementById: () => ({ style: {}, classList: { toggle: () => {} } }) };
  const corpo = externos(html) + `
let _epGer = 1, renders = 0, pnDados = null, sessaoAtual = null, gate = Promise.resolve([]), rpc = async () => [];
const supaGet = async () => [], supaGetTudo = () => gate, supaRpc = (...a) => rpc(...a);
const authRenovarSePreciso = async () => {}, cadNotasGarantir = () => {}, pontosFechar = () => {}, CTR_IA_API = '/x';
const location = { hostname: 'x' }, fetch = async () => ({ json: async () => null });
const cadRender = () => { renders++; };
` + fatia(html, 'const CAD_AG_STATUS = {', '// Os cabeçalhos de cada lista') + `
return { carregar: cadCarregar, buscar: cadEstudoBuscar, seq: () => cadEstudoSeq, estado: () => cadEstudo,
  set: (k, v) => ({ gate: x => { gate = x; }, rpc: x => { rpc = x; }, dados: x => { cadDados = x; } })[k](v) };`;
  return new Function('document', corpo)(documento) as {
    carregar: (f?: boolean) => Promise<void>; buscar: () => Promise<void>; seq: () => number; estado: () => any;
    set: (k: string, v: unknown) => void;
  };
}
describe('cadCarregar (executado): a lista Com estudo e a leitura antiga em voo', () => {
  it('(b) ↻ Atualizar zera a lista, sobe o seq, e a leitura ANTIGA que chega no meio da carga é descartada', async () => {
    const C = telaDeCarga();
    let solta: (v: unknown) => void = () => {};
    C.set('rpc', () => new Promise(ok => { solta = ok; }));
    const velha = C.buscar();                                          // leitura antiga, presa na função de notas
    const seqAntes = C.seq();
    let abre: (v: unknown[]) => void = () => {};
    C.set('gate', new Promise<unknown[]>(ok => { abre = ok; }));        // a carga nova fica presa na leitura da agenda
    C.set('rpc', async () => [{ agendamento_id: 7, indice: 9 }]);
    const carga = C.carregar(true);                                    // ↻ Atualizar
    expect(C.estado()).toBeNull();                                     // a lista foi zerada…
    expect(C.seq()).toBe(seqAntes + 1);                                // …e o seq subiu
    solta([{ agendamento_id: 1, indice: 9.9 }]);                        // a leitura antiga acorda NO MEIO da carga
    await velha;
    expect(C.estado()).toBeNull();                                     // descartada: não escreve por cima do estado zerado
    abre([]);
    await carga;
    await new Promise(r => setTimeout(r, 0));
    expect(C.estado()).toMatchObject({ falhou: false });               // a carga nova terminou e leu de novo
    expect(C.seq()).toBe(seqAntes + 2);
  });
});

// ── RODADA 4: o Top 10 ranqueia por PONTOS, a conta do Top 20 do meio-dia ──
// api/src/services/io/eletropostoTopPontos.ts:144-145: Math.round(indice == null ? pre*0.7 : pre*0.7 + indice*10*0.3)
describe('Com estudo: Pontos (a conta da casa) e o ranking do Top 10', () => {
  const rl = (id: number, nota: number, pre_nota: number | null, quando = '2026-12-01T12:00:00Z') =>
    ({ id, nota, pre_nota, quando, pontos: T.cadEstudoPontos(pre_nota, nota) });

  it('a fórmula é a do servidor: 70% pré-nota + 30% (índice x 10), arredondada', () => {
    expect(T.cadEstudoPontos(100, 10)).toBe(100);
    expect(T.cadEstudoPontos(66, 7.5)).toBe(69);        // 46,2 + 22,5 = 68,7
    expect(T.cadEstudoPontos(0, 10)).toBe(30);
    expect(T.cadEstudoPontos(80, 0)).toBe(56);           // índice zero é nota, não "sem nota"
    expect(T.cadEstudoPontos('80', '5,5')).toBe(73);     // 56 + 16,5 = 72,5 arredonda para 73 (Math.round, como no servidor)
  });
  it('(b) pré-nota nula ou ausente cai para indice x 10 (os pontos viram a nota x 10); sem nada, sem pontos', () => {
    for (const v of [null, undefined, '']) expect(T.cadEstudoPontos(v, 8.4), String(v)).toBe(84);
    expect(T.cadEstudoPontos(null, null)).toBeNull();
  });
  it('(a) dois estudos com nota 10,0 e pré-nota diferentes: o de maior pré-nota vem antes no Top 10', () => {
    const l = [rl(1, 10, 40), rl(2, 10, 93), rl(3, 10, 66)];
    expect(T.cadEstudoTop10(l).map(x => x.id)).toEqual([2, 3, 1]);
    expect(l.slice().sort(T.cadEstudoRanking).map(x => x.id)).toEqual([2, 3, 1]);
  });
  it('(b) com pré-nota nula, a linha entra na conta por indice x 10 e disputa o lugar de verdade', () => {
    const l = [rl(1, 10, 40), rl(2, 9, null), rl(3, 6, 100)];   // pontos 58, 90, 88
    expect(T.cadEstudoTop10(l).map(x => x.id)).toEqual([2, 3, 1]);
  });
  it('(c) Top 10: no máximo 10, em ordem decrescente de Pontos; empate nos pontos: maior nota, depois a reunião mais recente', () => {
    const l = [
      ...Array.from({ length: 9 }, (_, i) => rl(i + 1, 10, 100 - i * 5)),           // 100, 95 ... 60
      rl(20, 7, 96, '2026-11-01T12:00:00Z'),                                         // 0,7*96 + 21 = 88: fora dos 9 primeiros
      rl(21, 8, 86, '2026-11-01T12:00:00Z'),                                         // 60,2 + 24 = 84
      rl(22, 9, 72, '2026-12-05T12:00:00Z'),                                         // 50,4 + 27 = 77
      rl(23, 9, 72, '2026-12-09T12:00:00Z'),                                         // 77, igual e mais recente
      rl(24, 10, 60),                                                                // 42 + 30 = 72
    ];
    const top = T.cadEstudoTop10(l);
    expect(top).toHaveLength(10);
    const pts = top.map(x => x.pontos as number);
    expect(pts).toEqual([...pts].sort((a, b) => b - a));
    // os pontos 77 e 77 empatam e a nota é igual (9): a mais recente passa na frente; só cabe uma na borda
    // a reunião mais ANTIGA tem o id MAIOR (24): só o desempate por recência faz a de id 23 ficar com a vaga
    const empate = T.cadEstudoTop10([...Array.from({ length: 9 }, (_, i) => rl(i + 1, 10, 100)), rl(24, 9, 72, '2026-12-05T12:00:00Z'), rl(23, 9, 72, '2026-12-09T12:00:00Z')]);
    expect(empate).toHaveLength(10);
    expect(empate[9].id).toBe(23);
    // mesmos pontos (80), notas diferentes: a maior nota vem antes
    const a = rl(31, 8, 80);                                  // 56 + 24 = 80
    const c = { ...rl(33, 9, null), pontos: 80 };             // 80 pontos com nota 9
    expect(a.pontos).toBe(80);
    expect([a, c].sort(T.cadEstudoRanking).map(x => x.id)).toEqual([33, 31]);
  });
});

describe('Com estudo: Pontos no desenho, no cabeçalho e no botão', () => {
  const trs2 = () => linhasDe(D.tb.innerHTML).filter(t => !t.includes('<th'));
  const linhaP = (id: number, nota: number, pre_nota: number | null) => {
    const tel = '3499111' + String(1000 + id);
    return { id, chave: '34' + tel.slice(-8), nome: 'Pessoa ' + id, telefone: tel, cidade: 'Uberlândia', endereco: `Rua ${id}, ${id}`,
      nota, pre_nota, pontos: T.cadEstudoPontos(pre_nota, nota), link: LINK, quando: '2026-12-01T13:00:00Z',
      card: card({ id, cliente_telefone: tel, quando: '2026-12-01T13:00:00Z' }), aConfirmar: false };
  };
  beforeEach(() => {
    D.set('cadDados', dadosDeTeste()); D.set('cadAtendPronto', true); D.set('cadAgendaCheia', false);
    D.set('cadLado', 'estudo'); D.set('estudoTop', false); D.set('estudoOrdem', 'desc'); D.set('agendaFalhou', false);
    D.set('agendas', new Map()); D.set('atend', new Map()); D.set('etiquetas', {});
    for (const id of ['cad-busca', 'cad-filtro', 'cad-sit', 'cad-etq', 'cad-vend', 'cad-nota']) D.el(id).value = '';
    D.el('cad-per').value = 'tudo';
  });

  it('(e) a coluna Pontos vem logo depois da Nota, com o número inteiro e o title explicando a conta', () => {
    D.set('estudo', { linhas: [linhaP(1, 8.4, 70), linhaP(2, 10, 93)], semLink: 0, falhou: false });
    D.cadRender();
    const cab = linhasDe(D.tb.innerHTML).find(t => t.includes('<th'))!;
    expect(cab).toMatch(/Nota[^]*<\/th><th title="Pontos: 70% pré-nota \+ 30% nota \(a conta do Top 20 do meio-dia\)" aria-label="Pontos: 70% pré-nota \+ 30% nota \(a conta do Top 20 do meio-dia\)">Pontos<\/th><th>Estudo/);
    const [primeira, segunda] = trs2();                                   // a ordem padrão é pela nota
    expect(primeira).toContain('Pessoa 2');
    expect(primeira).toContain('<td class="cad-pos">1</td>');
    expect(primeira).toContain('<td class="cad-pts">95</td>');            // 0,7 x 93 + 0,3 x 100 = 95,1
    expect(segunda).toContain('<td class="cad-pts">74</td>');             // 0,7 x 70 + 0,3 x 84 = 74,2
  });
  it('(d) o cabeçalho Nota ordena só por nota; o Top 10 ordena por Pontos', () => {
    // nota maior mas pré-nota baixa x nota menor e pré-nota alta
    const ls = [linhaP(1, 10, 20), linhaP(2, 8, 100), linhaP(3, 9, 60)];   // pontos: 44, 86, 69
    D.set('estudo', { linhas: ls, semLink: 0, falhou: false });
    D.cadRender();
    expect(trs2().map(t => /Pessoa (\d)/.exec(t)![1])).toEqual(['1', '3', '2']);   // por nota
    D.set('estudoTop', true); D.cadRender();
    expect(trs2().map(t => /Pessoa (\d)/.exec(t)![1])).toEqual(['2', '3', '1']);   // por pontos
    expect(trs2().map(t => /class="cad-pos">(\d+)</.exec(t)![1])).toEqual(['1', '2', '3']);
    D.set('estudoTop', false); D.set('estudoOrdem', 'asc'); D.cadRender();
    expect(trs2().map(t => /Pessoa (\d)/.exec(t)![1])).toEqual(['2', '3', '1']);   // crescente por nota
  });
  it('D: no Top 10 o "local a confirmar" fica DEPOIS do local de verdade, mesmo com mais pontos; na lista inteira continua presente', () => {
    const conf = { ...linhaP(1, 10, 100), aConfirmar: true };                 // 100 pontos, mas é a casa do lead
    const real = linhaP(2, 6, 40);                                            // 46 pontos, local de verdade
    const real2 = linhaP(3, 7, 50);                                           // 56 pontos
    D.set('estudo', { linhas: [conf, real, real2], semLink: 0, falhou: false });
    D.cadRender();
    expect(trs2().map(t => /Pessoa (\d)/.exec(t)![1])).toEqual(['1', '3', '2']);   // lista inteira: por nota, ninguém sai
    D.set('estudoTop', true); D.cadRender();
    expect(trs2().map(t => /Pessoa (\d)/.exec(t)![1])).toEqual(['3', '2', '1']);   // Top 10: o local a confirmar vai para o fim
    expect(T.cadEstudoTop10([conf, real, real2]).map(x => x.id)).toEqual([3, 2, 1]);
    // entre dois "a confirmar" vale a ordem de sempre (pontos)
    expect(T.cadEstudoTop10([{ ...real, aConfirmar: true }, { ...conf }]).map(x => x.id)).toEqual([1, 2]);
    expect(D.el('cad-sit-resumo').textContent).toBe('Total 3 · Nota 8+ 1 · 6 a 8 2');
  });
  it('o botão Top 10 diz no title que ranqueia por Pontos e que os locais a confirmar ficam depois', () => {
    const html = lerHtml();
    expect(html).toMatch(/id="cad-top10"[^>]*title="[^"]*por Pontos: 70% pré-nota \+ 30% nota[^"]*"/);
    expect(html).toMatch(/id="cad-top10"[^>]*title="[^"]*Locais a confirmar ficam depois[^"]*"/);
  });
  it('o resumo continua contando a lista inteira, com Top 10 ligado', () => {
    D.set('estudo', { linhas: [linhaP(1, 9, 60), linhaP(2, 8, 90), linhaP(3, 7, 50), linhaP(4, 6, 40)], semLink: 0, falhou: false });
    D.set('estudoTop', true); D.cadRender();
    expect(D.el('cad-sit-resumo').textContent).toBe('Total 4 · Nota 8+ 2 · 6 a 8 2');
  });
});

describe('cadEstudoBuscar: repassa a pré-nota', () => {
  it('(f) a função de notas devolve 4 colunas e a linha leva pre_nota e os pontos da reunião escolhida', async () => {
    const B = telaDeBusca();
    B.set('cards', new Map([[1, { id: 1, quando: '2026-12-01T12:00:00Z', cliente_nome: 'Pessoa 1', cliente_telefone: '34991110001', cidade: 'Uberlândia' }],
      [2, { id: 2, quando: '2026-12-02T12:00:00Z', cliente_nome: 'Pessoa 2', cliente_telefone: '34991110002', cidade: 'Uberlândia' }]]));
    B.set('lote', async (q: string) => [1, 2].filter(i => q.includes(String(i))).map(id => ({ id, historico: LINK, observacao: `Endereço: Rua ${id}, ${id}` })));
    B.set('rpc', async () => [
      { agendamento_id: 1, indice: 10, pre_nota: 40, status: 'parcial' },
      { agendamento_id: 2, indice: 10, pre_nota: 93, status: 'parcial' },
    ]);
    await B.buscar();
    const l = B.estado().linhas;
    expect(l.find((x: any) => x.id === 1)).toMatchObject({ pre_nota: 40, pontos: 58 });    // 28 + 30
    expect(l.find((x: any) => x.id === 2)).toMatchObject({ pre_nota: 93, pontos: 95 });    // 65,1 + 30 = 95,1
  });
  it('pre_nota ausente na resposta: fica null e os pontos caem para indice x 10', async () => {
    const B = telaDeBusca();
    B.set('cards', new Map([[1, { id: 1, quando: '2026-12-01T12:00:00Z', cliente_nome: 'Pessoa 1', cliente_telefone: '34991110001', cidade: 'Uberlândia' }]]));
    B.set('lote', async () => [{ id: 1, historico: LINK, observacao: 'Endereço: Rua 1, 1' }]);
    B.set('rpc', async () => [{ agendamento_id: 1, indice: 8.4 }]);
    await B.buscar();
    expect(B.estado().linhas[0]).toMatchObject({ pre_nota: null, pontos: 84 });
  });
});

// ── RODADA 7: teto de 1.000 linhas da RPC, data ausente no desempate, selo "local a confirmar" no celular ──
describe('Com estudo: teto de 1.000 linhas da leitura das notas', () => {
  const cardB = (id: number, tel: string) => [id, { id, quando: '2026-12-01T12:00:00Z', cliente_nome: 'Pessoa ' + id, cliente_telefone: tel, cidade: 'Uberlândia' }] as const;
  const AVISO = 'Só as 1.000 primeiras notas foram lidas; pode haver mais estudos';
  const lerCom = async (n: number) => {
    const B = telaDeBusca();
    B.set('cards', new Map([cardB(1, '34991110001')]));
    B.set('lote', async () => [{ id: 1, historico: LINK, observacao: 'Endereço: Rua 1, 1' }]);
    B.set('rpc', async () => Array.from({ length: n }, (_, i) => ({ agendamento_id: i + 1, indice: 5 })));
    await B.buscar();
    return B.estado();
  };
  it('999 linhas: sem aviso; 1000 (ou mais): teto marcado', async () => {
    expect((await lerCom(999)).teto).toBe(false);
    expect((await lerCom(1000)).teto).toBe(true);
    expect((await lerCom(1001)).teto).toBe(true);
  });
  it('o aviso aparece no resumo da aba só com o teto, e não some quando a lista tem linhas', () => {
    const l = { id: 1, chave: '3491110001', nome: 'Pessoa 1', telefone: '34991110001', cidade: 'Uberlândia', endereco: 'Rua 1, 1', nota: 8, pre_nota: 70, pontos: 73,
      link: LINK, quando: '2026-12-01T13:00:00Z', card: card({ id: 1, cliente_telefone: '34991110001', quando: '2026-12-01T13:00:00Z' }), aConfirmar: false };
    D.set('cadDados', dadosDeTeste()); D.set('cadAtendPronto', true); D.set('cadAgendaCheia', false); D.set('cadLado', 'estudo');
    D.set('estudoTop', false); D.set('estudoOrdem', 'desc'); D.set('agendaFalhou', false);
    D.set('agendas', new Map()); D.set('atend', new Map()); D.set('etiquetas', {});
    for (const id of ['cad-busca', 'cad-filtro', 'cad-sit', 'cad-etq', 'cad-vend', 'cad-nota']) D.el(id).value = '';
    D.el('cad-per').value = 'tudo';
    D.set('estudo', { linhas: [l], semLink: 0, falhou: false, teto: false }); D.cadRender();
    expect(D.el('cad-sit-resumo').textContent).toBe('Total 1 · Nota 8+ 1 · 6 a 8 0');
    D.set('estudo', { linhas: [l], semLink: 0, falhou: false, teto: true }); D.cadRender();
    expect(D.el('cad-sit-resumo').textContent).toBe(AVISO + ' · Total 1 · Nota 8+ 1 · 6 a 8 0');
    D.set('estudo', { linhas: [], semLink: 0, falhou: false, teto: true }); D.cadRender();
    expect(String(D.el('cad-sit-resumo').textContent)).toContain(AVISO);
  });
});

describe('Com estudo: reunião sem data no desempate', () => {
  const rc = (id: number, quando: string | null) =>
    [id, { id, quando, cliente_nome: 'Pessoa ' + id, cliente_telefone: '34991110001', cidade: 'Uberlândia' }] as const;
  const tx = new Map([1, 2].map(id => [id, { historico: LINK, observacao: 'Endereço: Rua A, 1' }] as const));
  const nota = (id: number) => ({ agendamento_id: id, indice: 8, pre_nota: 70 });
  it('mesmos pontos e nota: a reunião COM data vence a SEM data, nas duas ordens de chegada e com qualquer id', () => {
    for (const [idComData, idSem] of [[1, 2], [2, 1]]) {
      const cards = new Map([rc(idComData, '2026-12-01T12:00:00Z'), rc(idSem, null)]);
      for (const ordem of [[idComData, idSem], [idSem, idComData]]) {
        const r = T.cadEstudoEscolher(ordem.map(nota), cards, tx);
        expect(r.map(x => x.id), `${idComData} com data, ordem ${ordem}`).toEqual([idComData]);
      }
    }
  });
  it('as duas sem data: fica o maior id (nas duas ordens)', () => {
    const cards = new Map([rc(1, null), rc(2, '')]);
    for (const ordem of [[1, 2], [2, 1]]) expect(T.cadEstudoEscolher(ordem.map(nota), cards, tx).map(x => x.id)).toEqual([2]);
  });
});

describe('Com estudo: selo "local a confirmar" no celular', () => {
  it('o corte de 3 linhas vale só para o texto do endereço; o selo fica fora do corte (desktop e celular)', () => {
    const css = readFileSync(process.env.GERADOR_CSS || join(GERADOR_DIR, 'ui', 'io2-acabamento.css'), 'utf8').replace(/\r\n/g, '\n');
    const regras = css.replace(/\/\*[^]*?\*\//g, '').split('}').filter(r => r.includes('cad-end-est'));
    const txt = regras.filter(r => r.includes('.cad-end-txt'));
    const cel = regras.filter(r => !r.includes('.cad-end-txt'));
    expect(txt.length).toBeGreaterThanOrEqual(2);                         // uma para o computador, outra para o celular
    txt.forEach(r => expect(r).toContain('-webkit-line-clamp: 3'));
    cel.forEach(r => { expect(r).toContain('display: block'); expect(r).toContain('overflow: visible'); expect(r).not.toContain('line-clamp: 3'); });
    // nenhum @media abre dentro de outro @media com a MESMA condição (percorre as chaves com uma pilha)
    const limpo = css.replace(/\/\*[^]*?\*\//g, '');
    const pilha: (string | null)[] = []; const repetidos: string[] = [];
    for (const m of limpo.matchAll(/([^{}]*)\{|\}/g)) {
      if (m[0] === '}') { pilha.pop(); continue; }
      const cab = m[1].trim(), media = cab.startsWith('@media') ? cab.replace(/\s+/g, ' ') : null;
      if (media && pilha.includes(media)) repetidos.push(media);
      pilha.push(media);
    }
    expect(repetidos).toEqual([]);
  });
});
