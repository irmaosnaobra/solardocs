import { describe, it, expect } from 'vitest';
import { juntarIntegradores, TETO_INTEGRADORES, type ParceiroPortal } from '../services/nexus/integradores';

// A junção portal + quiz dos integradores (função pura, sem banco). Empresas, CNPJ e pessoas inventados.

const AGORA = Date.parse('2026-12-29T12:00:00Z');
const dias = (n: number) => new Date(AGORA - n * 86_400_000).toISOString();
const CNPJ = '11222333000181';
const PONTUADO = '11.222.333/0001-81';

const parceiro = (id: string, extra: Record<string, unknown> = {}, conta: Partial<ParceiroPortal> = {}): ParceiroPortal => ({
  linha: {
    id, user_id: `u-${id}`, empresa: `Empresa ${id}`, cnpj: null, cnpj_situacao: 'ativa', cidade: 'Uberlândia', uf: 'MG', status: 'novo',
    perfil_completo_em: null, lead_gerador_id: null, raio_km: 150, papel_montagem: true, origem: 'portal', utm: null, created_at: dias(10), ...extra,
  },
  empresaConta: null, usuario: null, temLogo: false, ...conta,
});
const lead = (id: number, extra: Record<string, unknown> = {}) => ({
  id, lado: 'integrador', nome: `Pessoa ${id}`, telefone: '5534900000000', cidade: 'Araguari-MG', empresa: `Quiz ${id}`, cnpj: null,
  integrador_atuacao: 'Instalo solar', integrador_interesse: 'Executar', integrador_experiencia: 'Nunca', integrador_equipe: '3',
  origem: 'link_direto', utm_source: null, utm_content: null, created_at: dias(40), ...extra,
});
const juntar = (parceiros: ParceiroPortal[], leads: Array<Record<string, unknown>>, docsParceiro: Record<string, number> | null = {}, docsIntegrador: Record<string, number> | null = {}) =>
  juntarIntegradores({
    parceiros, leads, agora: AGORA,
    docsParceiro: docsParceiro && new Map(Object.entries(docsParceiro)),
    docsIntegrador: docsIntegrador && new Map(Object.entries(docsIntegrador)),
  });

describe('juntarIntegradores: quando portal e quiz são a mesma empresa', () => {
  it('junta pelo lead_gerador_id, mesmo sem CNPJ', () => {
    const { itens } = juntar([parceiro('p1', { lead_gerador_id: '7' })], [lead(7), lead(8)]);
    expect(itens).toHaveLength(2);
    expect(itens.find((i) => i.parceiro_id === 'p1')).toMatchObject({ fonte: 'portal+quiz', lead_id: '7', outros_lead_ids: [], empresa: 'Empresa p1' });
    expect(itens.find((i) => i.lead_id === '8')).toMatchObject({ fonte: 'quiz', parceiro_id: null });
  });

  it('sem o vínculo, junta por CNPJ com e sem pontuação', () => {
    for (const [noPortal, noQuiz] of [[CNPJ, PONTUADO], [PONTUADO, CNPJ], [CNPJ, CNPJ]]) {
      const { itens } = juntar([parceiro('p1', { cnpj: noPortal })], [lead(7, { cnpj: noQuiz })]);
      expect(itens).toHaveLength(1);
      expect(itens[0]).toMatchObject({ fonte: 'portal+quiz', lead_id: '7', cnpj: CNPJ });
    }
  });

  it('o vínculo vale antes do CNPJ, mesmo que outra empresa do portal venha primeiro', () => {
    const { itens } = juntar([parceiro('p1', { cnpj: CNPJ }), parceiro('p2', { lead_gerador_id: '7' })], [lead(7, { cnpj: CNPJ })]);
    expect(itens.find((i) => i.parceiro_id === 'p2')!.lead_id).toBe('7');
    expect(itens.find((i) => i.parceiro_id === 'p1')).toMatchObject({ fonte: 'portal', lead_id: null });
  });

  it('CNPJ curto, vazio ou só de um lado não junta; nome e telefone iguais também não', () => {
    const casos: Array<[unknown, unknown]> = [['1122233300018', '1122233300018'], ['123', '123'], [null, null], ['', ''], [CNPJ, null], [null, CNPJ], [CNPJ, '11444777000161']];
    for (const [a, b] of casos) {
      const { itens } = juntar(
        [parceiro('p1', { cnpj: a, empresa: 'Mesmo Nome' }, { empresaConta: { whatsapp: '5534900000000' } })],
        [lead(7, { cnpj: b, empresa: 'Mesmo Nome' })],
      );
      expect(itens.map((i) => i.fonte).sort(), `${a} x ${b}`).toEqual(['portal', 'quiz']);
    }
  });

  it('dois cadastros do quiz da mesma empresa do portal viram um item só, com os dois ids', () => {
    const { itens } = juntar([parceiro('p1', { cnpj: CNPJ, lead_gerador_id: '7' })], [lead(7), lead(8, { cnpj: CNPJ })], { p1: 1 }, { 7: 2, 8: 4 });
    expect(itens).toHaveLength(1);
    expect(itens[0]).toMatchObject({ lead_id: '7', outros_lead_ids: ['8'], docs_total: 7 });
  });
});

describe('juntarIntegradores: o que cada item traz', () => {
  it('quiz sozinho é sempre incompleto, com as respostas da porta de integrador', () => {
    const [i] = juntar([], [lead(7, { integrador_extra: 'x', obs: 'ligar à tarde', utm_source: 'ig', utm_content: 'reel1' })]).itens;
    expect(i).toMatchObject({
      fonte: 'quiz', completo: false, parceiro_id: null, lead_id: '7', empresa: 'Quiz 7', responsavel: 'Pessoa 7', telefone: '5534900000000',
      cidade: 'Araguari', uf: 'MG', status: null, cnpj: null, cnpj_situacao: null, perfil_completo_em: null, portal: null,
      origem: { utm_source: 'instagram', utm_content: 'reel1', canal: 'link_direto' }, criado_em: dias(40),
    });
    expect(i.quiz).toMatchObject({ atuacao: 'Instalo solar', experiencia: 'Nunca', interesse: 'Executar', equipe: '3', extra: 'x', obs: 'ligar à tarde' });
  });

  it('portal sem perfil completo é incompleto; com perfil completo é completo', () => {
    const { itens } = juntar([parceiro('p1'), parceiro('p2', { perfil_completo_em: dias(1) })], []);
    expect(itens.find((i) => i.parceiro_id === 'p1')).toMatchObject({ fonte: 'portal', completo: false, quiz: null, lead_id: null });
    expect(itens.find((i) => i.parceiro_id === 'p2')).toMatchObject({ completo: true, perfil_completo_em: dias(1) });
  });

  it('portal traz o perfil, o logo só como item sob demanda e a data do primeiro contato', () => {
    const [i] = juntar(
      [parceiro('p1', { lead_gerador_id: '7', utm: { utm_source: 'google' } }, {
        temLogo: true, usuario: { nome: 'Dona Ficticia', email: 'dona@exemplo.com', whatsapp: '34911111111' }, empresaConta: { whatsapp: '34922222222' },
      })],
      [lead(7)],
    ).itens;
    expect(i).toMatchObject({ responsavel: 'Dona Ficticia', telefone: '34922222222', criado_em: dias(40), cidade: 'Uberlândia', uf: 'MG', status: 'novo' });
    expect(i.portal).toMatchObject({ raio_km: 150, papel_montagem: true, tem_logo: true, email: 'dona@exemplo.com', arquivos: [{ tipo: 'logo', nome: 'Logo', url: null }] });
    expect(i.origem).toEqual({ utm_source: 'google', utm_content: null, canal: 'link_direto' });
  });

  it('docs_total soma as linhas parceiro e integrador; contagem que falhou vira null', () => {
    const p = [parceiro('p1', { lead_gerador_id: '7' })];
    expect(juntar(p, [lead(7)], { p1: 2 }, { 7: 3 }).itens[0]!.docs_total).toBe(5);
    expect(juntar(p, [lead(7)], {}, {}).itens[0]!.docs_total).toBe(0);
    const falhou = juntar(p, [lead(7)], null, {});
    expect(falhou.itens[0]!.docs_total).toBeNull();
    expect(falhou.resumo.com_documentos).toBeNull();
  });
});

describe('juntarIntegradores: resumo e teto', () => {
  it('o resumo bate com os itens', () => {
    const { itens, resumo } = juntar(
      [parceiro('p1', { perfil_completo_em: dias(1), created_at: dias(2) }), parceiro('p2', { uf: 'SP', cidade: 'Franca', created_at: dias(20) })],
      [lead(7, { utm_source: 'ig', created_at: dias(3) }), lead(8, { cidade: 'Sem estado', origem: null, created_at: dias(90) })],
      { p1: 1 }, { 7: 2 },
    );
    expect(itens.map((i) => i.criado_em)).toEqual([dias(2), dias(3), dias(20), dias(90)]);   // mais novo primeiro
    expect(resumo).toEqual({
      total: 4, completos: 1, incompletos: 3, so_quiz: 2, com_documentos: 2, novos_7d: 2, novos_30d: 3, fora_da_lista: 0,
      por_uf: [{ chave: 'MG', total: 2 }, { chave: 'SP', total: 1 }, { chave: 'sem_uf', total: 1 }],
      por_origem: [{ chave: 'portal', total: 2 }, { chave: 'instagram', total: 1 }, { chave: 'sem_origem', total: 1 }],
    });
  });

  it('os itens param em 2.000, o resumo conta todos e fora_da_lista diz quantos saíram', () => {
    const { itens, resumo } = juntar([], Array.from({ length: TETO_INTEGRADORES + 5 }, (_, n) => lead(n + 1)));
    expect(TETO_INTEGRADORES).toBe(2000);
    expect(itens).toHaveLength(2000);
    expect(resumo).toMatchObject({ total: 2005, so_quiz: 2005, incompletos: 2005, fora_da_lista: 5 });
    expect(resumo.por_uf).toEqual([{ chave: 'MG', total: 2005 }]);
  });
});

describe('juntarIntegradores: junção só por CNPJ (o quiz é público e não prova de quem é o CNPJ)', () => {
  it('o telefone e a origem do lead não viram os da empresa; o telefone fica em quiz.telefone', () => {
    const [i] = juntar(
      [parceiro('p1', { cnpj: CNPJ, origem: 'solardoc', utm: { utm_source: 'google', utm_content: 'banner' } })],
      [lead(7, { cnpj: PONTUADO, telefone: '5534988887777', utm_source: 'tiktok', utm_content: 'do_quiz' })],
    ).itens;
    expect(i).toMatchObject({ juncao: 'cnpj', fonte: 'portal+quiz', lead_id: '7', telefone: null });
    expect(i!.quiz!.telefone).toBe('5534988887777');
    expect(i!.origem).toEqual({ utm_source: 'google', utm_content: 'banner', canal: 'solardoc' });
  });

  it('responsável, empresa, cidade, uf e data também são só do portal (null quando ele não tem); o do quiz fica em quiz', () => {
    const vazio = parceiro('p1', { cnpj: CNPJ, empresa: null, cidade: null, uf: null, created_at: dias(10) });
    const doQuiz = lead(7, { cnpj: CNPJ, nome: 'Fulano do Quiz', empresa: 'Nome do Quiz', cidade: 'Araguari-MG', created_at: dias(40) });
    const [i] = juntar([vazio], [doQuiz]).itens;
    expect(i).toMatchObject({ juncao: 'cnpj', responsavel: null, empresa: null, cidade: null, uf: null, criado_em: dias(10) });
    expect(i!.quiz).toMatchObject({ nome: 'Fulano do Quiz', empresa: 'Nome do Quiz', cidade: 'Araguari-MG', criado_em: dias(40) });
  });

  it("com lead_gerador_id é 'lead', mesmo havendo outro lead com o mesmo CNPJ", () => {
    const [i] = juntar(
      [parceiro('p1', { cnpj: CNPJ, lead_gerador_id: '7' })],
      [lead(7, { cnpj: CNPJ, telefone: '34911110000' }), lead(8, { cnpj: CNPJ, telefone: '34922220000' })],
    ).itens;
    expect(i).toMatchObject({ juncao: 'lead', lead_id: '7', outros_lead_ids: ['8'], telefone: '34911110000' });
  });

  it('lead_gerador_id que não é de integrador (fora da lista) cai no CNPJ; sem CNPJ, não há junção', () => {
    expect(juntar([parceiro('p1', { cnpj: CNPJ, lead_gerador_id: '999' })], [lead(7, { cnpj: CNPJ })]).itens[0])
      .toMatchObject({ juncao: 'cnpj', lead_id: '7', telefone: null });
    const { itens } = juntar([parceiro('p1', { lead_gerador_id: '999' })], [lead(7)]);
    expect(itens.find((i) => i.parceiro_id === 'p1')).toMatchObject({ juncao: null, lead_id: null });
    expect(itens.find((i) => i.lead_id === '7')).toMatchObject({ juncao: null, fonte: 'quiz' });
  });
});

describe('juntarIntegradores: documentos das linhas dos leads vinculados', () => {
  const p = [parceiro('p1', { cnpj: CNPJ, lead_gerador_id: '7' })];
  const leads = [lead(7, { cnpj: CNPJ }), lead(8, { cnpj: CNPJ }), lead(9, { cnpj: CNPJ })];

  it('docs_total soma as duas linhas e docs_lead traz só os leads com documento', () => {
    const [i] = juntar(p, leads, { p1: 2 }, { 7: 3, 9: 1 }).itens;
    expect(i!.docs_total).toBe(6);
    expect(i!.docs_lead).toEqual([{ lead_id: '7', total: 3 }, { lead_id: '9', total: 1 }]);
  });

  it('sem documento: 0 e []; só do quiz: [] (o lead_id é o próprio item)', () => {
    expect(juntar(p, leads).itens[0]).toMatchObject({ docs_total: 0, docs_lead: [] });
    expect(juntar([], [lead(7)], {}, { 7: 2 }).itens[0]).toMatchObject({ docs_total: 2, docs_lead: [] });
    expect(juntar(p, leads, null, {}).itens[0]).toMatchObject({ docs_total: null, docs_lead: [] });
  });
});

describe('juntarIntegradores: origem normalizada', () => {
  it('apelidos caem na mesma chave; desconhecido em minúsculas e cortado em 40', () => {
    const longo = `Canal ${'X'.repeat(60)}`;
    const { itens, resumo } = juntar([], [
      lead(1, { utm_source: ' IG ' }), lead(2, { utm_source: 'instagram' }), lead(3, { origem: ' Link_Direto ' }),
      lead(4, { utm_source: 'FB' }), lead(5, { utm_source: longo, origem: 'ig' }),
    ]);
    const de = (id: string) => itens.find((i) => i.lead_id === id)!.origem;
    expect(de('1')).toMatchObject({ utm_source: 'instagram', canal: 'link_direto' });
    expect(de('3')).toMatchObject({ utm_source: null, canal: 'link_direto' });
    expect(de('5')).toMatchObject({ utm_source: longo.toLowerCase().slice(0, 40), canal: 'instagram' });
    expect(resumo.por_origem).toEqual([
      { chave: 'instagram', total: 2 }, { chave: longo.toLowerCase().slice(0, 40), total: 1 },
      { chave: 'facebook', total: 1 }, { chave: 'link_direto', total: 1 },
    ]);
  });
});

describe('juntarIntegradores: CNPJ repetido só no quiz', () => {
  it('cada cadastro aponta os outros em mesmo_cnpj_ids, sem agrupar', () => {
    const { itens, resumo } = juntar([], [
      lead(1, { cnpj: CNPJ }), lead(2, { cnpj: PONTUADO }), lead(3, { cnpj: '123' }), lead(4, { cnpj: '123' }), lead(5), lead(6),
    ]);
    const de = (id: string) => itens.find((i) => i.lead_id === id)!.mesmo_cnpj_ids;
    expect(de('1')).toEqual(['2']);
    expect(de('2')).toEqual(['1']);
    for (const id of ['3', '4', '5', '6']) expect(de(id), id).toEqual([]);
    expect(resumo).toMatchObject({ total: 6, so_quiz: 6 });
  });

  it('item do portal não leva ids', () => {
    expect(juntar([parceiro('p1', { cnpj: CNPJ })], [lead(1, { cnpj: CNPJ }), lead(2, { cnpj: CNPJ })]).itens[0]!.mesmo_cnpj_ids).toEqual([]);
  });
});

describe('juntarIntegradores: origem e UF vindas de fora com nome de propriedade de objeto', () => {
  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])('utm_source "%s", empatada com outra, não derruba o resumo', (ruim) => {
    const { itens, resumo } = juntar([], [lead(1, { utm_source: ruim }), lead(2, { utm_source: 'google' })]);
    expect(itens.find((i) => i.lead_id === '1')!.origem.utm_source).toBe(ruim.toLowerCase());
    expect(resumo.por_origem.map((c) => typeof c.chave)).toEqual(['string', 'string']);
    expect(resumo.por_origem.map((c) => c.chave).sort()).toEqual([ruim.toLowerCase(), 'google'].sort());
  });

  it('uf "constructor" empatada com outra também não', () => {
    const { resumo } = juntar([parceiro('p1', { uf: 'constructor' }), parceiro('p2', { uf: '__proto__' }), parceiro('p3')], []);
    expect(resumo.por_uf.map((c) => c.chave).sort()).toEqual(['MG', '__proto__', 'constructor']);
  });
});
