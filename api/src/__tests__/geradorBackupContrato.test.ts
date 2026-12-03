import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';
import crypto from 'crypto';

// Backup da pasta #CONTRATO: GET /gerador/backup-contrato/manifesto. Só leitura, token próprio. Bancos e Storage simulados pelas
// dependências injetadas (nada sai para a rede). Dados inventados. Não depende do parser de URL (as URLs são texto de teste).

vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../utils/supabaseGerador', () => ({ geradorComServiceKey: false, supabaseGerador: {} }));
vi.mock('../utils/supabase', () => ({ supabase: {} }));

import { mountBackupContrato, tokenConfere } from '../routes/geradorBackupContrato';
import { montarManifesto, jsonCanonico, hashDosDados, nomeDoArquivo, higienizarPasta, type DepsBackup, type PropostaBackup } from '../services/gerador/backupContrato';

const TOKEN = 'tok-de-teste-com-mais-de-trinta-e-dois-caracteres-ok';
const UUID_A = '11111111-2222-3333-4444-555555555555';
const UUID_B = '66666666-7777-8888-9999-aaaaaaaaaaaa';
const UUID_APAGADO = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';
const CAM_A = `vendasolar/1814/${UUID_A}.pdf`;
const CAM_B = `vendasolar/1814/${UUID_B}.jpg`;
const CAM_APAGADO = `vendasolar/1814/${UUID_APAGADO}.pdf`;
const CAM_ALHEIO = `vendasolar/9999/${UUID_A}.pdf`;

const PROPOSTA: PropostaBackup = {
  codigo: 'P123', vendido: true, kwp: 3.1, valor_vendido: 14500, forma_pagamento: 'Pix', cliente_cidade: 'Uberlândia', cliente_uf: 'MG',
  consultor_nome: 'Cristiano', qtd_placas: 6, modelo_placa: 'Tsun', pot_placa_w: 550, qtd_inversor: 1, inversor: 'SAJ 3K',
};

function deps(sobre: Partial<DepsBackup> = {}): DepsBackup {
  const reg67 = { codigo: '#0067', card: 1814, por: 'Thiago', em: '2026-11-30T15:00:00.000Z', origem: 'novo', sig: 'ASSINATURA-SECRETA-NAO-PODE-SAIR' };
  const reg68 = { codigo: '#0068', card: 1900, por: 'Thiago', em: '2026-12-01T15:00:00.000Z', origem: 'novo', sig: 'OUTRA-ASSINATURA' };
  return {
    registros: async () => [reg68, reg67] as never,
    cards: async () => new Map([[1814, { id: 1814, cliente_nome: 'Charley Souza', cliente_telefone: '34999990000', cidade: 'Araguari mg', vendedor_nome: 'Cristiano', created_by: 'x', status: 'fechou', created_at: '2026-11-20T10:00:00Z' }]]),
    ligacoes: async () => new Map([[1814, { proposta: 'P123', venda: '#0067', por: 'gerador', em: '2026-11-30T15:00:01.000Z', trello_card: 'a'.repeat(24) }]]),
    gestaoCliente: async () => new Map([['#0067', { campos: { homologacao: { valor: 'Charley S. Souza', por: 'x', em: 'y' }, vazio: { valor: '', por: 'x', em: 'y' } }, alteracoes: [], em: '2026-12-01T09:00:00.000Z' }]]),
    gestaoGerador: async () => new Map([[1814, { campos: { kwp: { valor: 3.1, por: 'x', em: 'y' } }, alteracoes: [], em: null }]]),
    propostas: async () => new Map([['P123', PROPOSTA]]),
    cadastro: async (card) => ({
      v: 1, alteracoes: [], em: '2026-12-01T10:00:00.000Z',
      campos: card === 1814 ? { nome: { valor: 'Charley Souza', por: '', em: '', fonte: 'manual' }, endereco_ponto: { valor: 'Rua das Flores 10, Uberlândia/MG', por: '', em: '', fonte: 'manual' }, cpf_cnpj: { valor: '123.456.789-09', por: '', em: '', fonte: 'manual' } } : {},
    }) as never,
    docs: async (card) => (card === 1814
      ? {
        arquivos: [
          { id: 'a', slot: 'contrato_assinado', caminho: CAM_A, mime: 'application/pdf', bytes: 12345, em: '2026-11-30T16:00:00.000Z', por: 'Thiago' },
          { id: 'b', slot: 'fachada', caminho: CAM_B, mime: 'image/jpeg', bytes: 999, em: '', por: 'Thiago' },
          { id: 'c', slot: 'conta_luz', caminho: CAM_APAGADO, mime: 'application/pdf', bytes: 1, em: '2026-11-30T16:00:00.000Z', por: 'Thiago' },
          { id: 'd', slot: 'conta_luz', caminho: CAM_ALHEIO, mime: 'application/pdf', bytes: 1, em: '2026-11-30T16:00:00.000Z', por: 'Thiago' },
        ],
        alteracoes: [], apagados: [CAM_APAGADO], links: { kmz: { url: 'https://exemplo.test/kmz-do-charley', em: '2026-12-01T11:00:00.000Z' } },
      }
      : { arquivos: [], alteracoes: [], apagados: [] }),
    rotulos: async () => ({ v: 1, rotulos: { a: { rotulo: 'Contrato Charley', fonte: 'manual', por: 'x', em: 'y' } }, tipos: {}, em: '' }),
    dossie: async () => [{ slot: 'documento', path: 'P123/doc.pdf', nome: 'cnh.pdf', tipo: '', bytes: 50, em: '2026-11-25T10:00:00Z' }],
    assinarFichas: async (cams) => new Map(cams.map((c) => [c, `https://assinada.test/fichas/${c}?t=segredo-da-url`])),
    assinarDossie: async (p) => `https://assinada.test/dossie/${p}?t=segredo-da-url`,
    propostasLinha: async () => new Map(),
    origens: async () => new Map(),
    trello: {
      ativo: () => false, cartaoDoRegistro: async () => null, quadro: async () => { throw new Error('trello'); },
      cartao: async () => { throw new Error('trello'); }, acoes: async () => [], anexos: async () => [],
    },
    ...sobre,
  };
}

function app(d: DepsBackup) {
  const a = express();
  const r = Router();
  mountBackupContrato(r, d);
  a.use('/gerador', r);
  return a;
}
const ROTA = '/gerador/backup-contrato/manifesto';
const com = (t: string) => ({ Authorization: `Bearer ${t}` });

let logs: string[];
beforeEach(() => {
  process.env.BACKUP_CONTRATO_TOKEN = TOKEN;
  logs = [];
  for (const m of ['log', 'error', 'warn', 'info'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')); });
});
afterEach(() => { delete process.env.BACKUP_CONTRATO_TOKEN; vi.restoreAllMocks(); });

describe('auth', () => {
  it('sem a env: 503 desligado, mesmo com cabeçalho', async () => {
    delete process.env.BACKUP_CONTRATO_TOKEN;
    const r = await request(app(deps())).get(ROTA).set(com(TOKEN));
    expect(r.status).toBe(503);
    expect(r.body).toEqual({ erro: 'desligado' });
  });
  it('env com menos de 32 caracteres: 503 desligado', async () => {
    process.env.BACKUP_CONTRATO_TOKEN = 'x'.repeat(31);
    const r = await request(app(deps())).get(ROTA).set(com('x'.repeat(31)));
    expect(r.status).toBe(503);
    expect(r.body).toEqual({ erro: 'desligado' });
  });
  it('token ausente, errado, de outro tamanho ou sem "Bearer": 401 sempre igual', async () => {
    const a = app(deps());
    const respostas = await Promise.all([
      request(a).get(ROTA),
      request(a).get(ROTA).set(com(TOKEN.replace(/.$/, 'X'))),
      request(a).get(ROTA).set(com('curto')),
      request(a).get(ROTA).set(com(`${TOKEN}${TOKEN}`)),
      request(a).get(ROTA).set('Authorization', TOKEN),
      request(a).get(ROTA).set('Authorization', 'Bearer '),
    ]);
    for (const r of respostas) { expect(r.status).toBe(401); expect(r.body).toEqual({ erro: 'não autorizado' }); }
  });
  it('tokenConfere: só o token exato passa', () => {
    expect(tokenConfere(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(tokenConfere(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(tokenConfere(TOKEN, TOKEN)).toBe(false);
    expect(tokenConfere(undefined, TOKEN)).toBe(false);
  });
});

describe('manifesto', () => {
  it('formato do contrato, sem `sig`, sem escrita, ordenado por código', async () => {
    const r = await request(app(deps())).get(ROTA).set(com(TOKEN));
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(Number.isFinite(Date.parse(r.body.gerado_em))).toBe(true);
    expect(r.body.clientes.map((c: { codigo: string }) => c.codigo)).toEqual(['0067', '0068']);
    const c = r.body.clientes[0];
    expect(Object.keys(c).sort()).toEqual(['arquivos', 'atualizado_em', 'card', 'cidade', 'codigo', 'dados', 'dados_hash', 'linha_planilha', 'links', 'nome', 'pasta', 'trello', 'uf']);
    expect(c.pasta).toBe('#0067 - Charley Souza - Uberlândia MG');   // mesma pessoa (card e contratante): o padrão do título do Trello
    expect(c).toMatchObject({ codigo: '0067', card: '1814', nome: 'Charley', cidade: 'Uberlândia', uf: 'MG', atualizado_em: '2026-12-01T11:00:00.000Z' });
    expect(c.erro_parcial).toBeUndefined();
    expect(c.dados_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(c.dados.cadastro.nome).toBe('Charley Souza');
    expect(c.dados.gestao).toEqual({ cliente: { homologacao: 'Charley S. Souza' }, gerador: { kwp: 3.1 } });
    expect(c.dados.proposta).toMatchObject({ codigo: 'P123', kwp: 3.1, valor_vendido: 14500, forma_pagamento: 'Pix', qtd_placas: 6 });
    expect(c.dados.trello).toEqual({ card_id: 'a'.repeat(24) });
    expect(c.dados.nomes_dos_documentos).toEqual({ [CAM_A]: 'Contrato Charley' });
    expect(c.links).toEqual([{ rotulo: 'KMZ do local', url: 'https://exemplo.test/kmz-do-charley' }]);
    expect(JSON.stringify(r.body)).not.toMatch(/"sig"|ASSINATURA|SECRETA/);
    expect(JSON.stringify(c.dados)).not.toContain('34999990000');   // o telefone do card não entra em `dados` (a CONTATO da planilha é a letra L de `linha_planilha`)
  });

  it('pasta: contratante e titular diferentes = o título literal do dono (03/12/2026)', async () => {
    const campos = (nome: string) => ({
      nome: { valor: nome, por: '', em: '', fonte: 'manual' }, homologacao_mesmo: { valor: 'outra_pessoa', por: '', em: '', fonte: 'manual' },
      tuc_nome: { valor: 'DAIANA RODRIGUES INACIO', por: '', em: '', fonte: 'manual' }, endereco_ponto: { valor: 'Rua Bristol, 115, Uberlândia - MG', por: '', em: '', fonte: 'manual' },
    });
    const d = deps({
      cards: async () => new Map([[1814, { id: 1814, cliente_nome: 'Charley', cliente_telefone: '', cidade: '', vendedor_nome: 'Cristiano', created_by: 'x', status: 'fechou', created_at: '2026-11-20T10:00:00Z' }]]),
      cadastro: async () => ({ v: 1, alteracoes: [], em: null, campos: campos('CHARLEY RODRIGUES INACIO') }) as never,
    });
    const r = await request(app(d)).get(ROTA).set(com(TOKEN));
    expect(r.body.clientes[0].pasta).toBe('#0067 - (Charley) Daiana Rodrigues - Uberlândia MG');
  });
  it('pasta recupera o acento: conta de luz "UBERLANDIA", card "Uberlândia mg" e proposta "Uberlândia"', async () => {
    const campos = {
      nome: { valor: 'CHARLEY RODRIGUES INACIO', por: '', em: '', fonte: 'manual' }, homologacao_mesmo: { valor: 'outra_pessoa', por: '', em: '', fonte: 'manual' },
      tuc_nome: { valor: 'DAIANA RODRIGUES INACIO', por: '', em: '', fonte: 'manual' }, endereco_ponto: { valor: 'RUA BRISTOL, 115, UBERLANDIA - MG', por: '', em: '', fonte: 'manual' },
    };
    const d = deps({
      cards: async () => new Map([[1814, { id: 1814, cliente_nome: 'Charley', cliente_telefone: '', cidade: 'Uberlândia mg', vendedor_nome: 'Cristiano', created_by: 'x', status: 'fechou', created_at: '2026-11-20T10:00:00Z' }]]),
      cadastro: async () => ({ v: 1, alteracoes: [], em: null, campos }) as never,
    });
    const r = await request(app(d)).get(ROTA).set(com(TOKEN));
    expect(r.body.clientes[0].pasta).toBe('#0067 - (Charley) Daiana Rodrigues - Uberlândia MG');
    // sem nenhuma grafia com acento (card e proposta sem acento), não inventa
    const sem = deps({
      cards: async () => new Map([[1814, { id: 1814, cliente_nome: 'Charley', cliente_telefone: '', cidade: 'Uberlandia mg', vendedor_nome: 'Cristiano', created_by: 'x', status: 'fechou', created_at: '2026-11-20T10:00:00Z' }]]),
      propostas: async () => new Map([['P123', { ...PROPOSTA, cliente_cidade: 'UBERLANDIA' }]]),
      cadastro: async () => ({ v: 1, alteracoes: [], em: null, campos: { ...campos, endereco_ponto: { valor: 'RUA BRISTOL, 115, UBERLANDIA - MG', por: '', em: '', fonte: 'manual' } } }) as never,
    });
    const r2 = await request(app(sem)).get(ROTA).set(com(TOKEN));
    expect(r2.body.clientes[0].pasta).toBe('#0067 - (Charley) Daiana Rodrigues - Uberlandia MG');
  });
  it('pasta do #0066: conta de luz "UBERLANDIA" sem acento em nenhuma fonte (card e proposta) recupera o acento pelo dicionário', async () => {
    const reg66 = { codigo: '#0066', card: 1814, por: 'Thiago', em: '2026-11-30T15:00:00.000Z', origem: 'novo', sig: 'X' };
    const campos = {
      nome: { valor: 'RODRIGO GOUVEA', por: '', em: '', fonte: 'manual' }, homologacao_mesmo: { valor: 'contratante', por: '', em: '', fonte: 'manual' },
      endereco_ponto: { valor: 'RUA BRISTOL, 115, UBERLANDIA - MG', por: '', em: '', fonte: 'manual' },
    };
    const d = deps({
      registros: async () => [reg66] as never,
      cards: async () => new Map([[1814, { id: 1814, cliente_nome: 'Rodrigo Gouvea', cliente_telefone: '', cidade: 'UBERLANDIA MG', vendedor_nome: 'Cristiano', created_by: 'x', status: 'fechou', created_at: '2026-11-20T10:00:00Z' }]]),
      ligacoes: async () => new Map([[1814, { proposta: 'P123', venda: '#0066', por: 'gerador', em: '2026-11-30T15:00:01.000Z', trello_card: 'a'.repeat(24) }]]),
      propostas: async () => new Map([['P123', { ...PROPOSTA, cliente_cidade: 'UBERLANDIA' }]]),
      cadastro: async () => ({ v: 1, alteracoes: [], em: null, campos }) as never,
    });
    const r = await request(app(d)).get(ROTA).set(com(TOKEN));
    expect(r.status).toBe(200);
    expect(r.body.clientes[0].pasta).toBe('#0066 - Rodrigo Gouvea - Uberlândia MG');
    expect(r.body.clientes[0].linha_planilha.N).toBe('Uberlândia');
  });
  it('pasta sem pontuação sobrando quando o card traz "Uberlândia - MG" ou "Uberlândia, MG"', async () => {
    for (const cidadeCard of ['Uberlândia - MG', 'Uberlândia, MG']) {
      const d = deps({
        cards: async () => new Map([[1814, { id: 1814, cliente_nome: 'Charley', cliente_telefone: '', cidade: cidadeCard, vendedor_nome: 'Cristiano', created_by: 'x', status: 'fechou', created_at: '2026-11-20T10:00:00Z' }]]),
        propostas: async () => new Map([['P123', { ...PROPOSTA, cliente_cidade: 'UBERLANDIA' }]]),
        cadastro: async () => ({ v: 1, alteracoes: [], em: null, campos: {
          nome: { valor: 'CHARLEY RODRIGUES INACIO', por: '', em: '', fonte: 'manual' }, homologacao_mesmo: { valor: 'outra_pessoa', por: '', em: '', fonte: 'manual' },
          tuc_nome: { valor: 'DAIANA RODRIGUES INACIO', por: '', em: '', fonte: 'manual' }, endereco_ponto: { valor: 'RUA BRISTOL, 115, UBERLANDIA - MG', por: '', em: '', fonte: 'manual' },
        } }) as never,
      });
      const r = await request(app(d)).get(ROTA).set(com(TOKEN));
      expect(r.body.clientes[0].pasta).toBe('#0067 - (Charley) Daiana Rodrigues - Uberlândia MG');
    }
  });
  it('higienizarPasta: sem U+202E nem largura zero, NFD vira NFC, corte por pontos de código', () => {
    expect(higienizarPasta('Ana' + String.fromCharCode(0x202e) + 'Lu' + String.fromCharCode(0x200b) + 'cia')).toBe('AnaLucia');
    expect(higienizarPasta('Jose' + String.fromCharCode(0x301)) ).toBe('Jos' + String.fromCharCode(0xe9));   // "e" + U+0301 vira "é" (NFC)
    const cortado = higienizarPasta('x'.repeat(119) + '\u{1F600}\u{1F600}');
    expect(Array.from(cortado)).toHaveLength(120);
    expect(cortado.endsWith('\u{1F600}')).toBe(true);
    expect(cortado).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);   // nenhum surrogate solto
  });
  it('pasta sem dados: #NNNN - Nome; e higienizarPasta tira o que o Windows não aceita', async () => {
    const d = deps({
      cards: async () => new Map(), ligacoes: async () => new Map(), propostas: async () => new Map(),
      cadastro: async () => ({ v: 1, alteracoes: [], em: null, campos: {} }) as never,
    });
    const r = await request(app(d)).get(ROTA).set(com(TOKEN));
    expect(r.body.clientes[0].pasta).toBe('#0067 - Cliente 0067');
    expect(higienizarPasta('#0067 - (Ana: Lu/Ma) Rod?rigues*  - "Uber"<l>a|ndia MG. ')).toBe('#0067 - (Ana Lu Ma) Rod rigues - Uber l a ndia MG');
    expect(higienizarPasta('a' + String.fromCharCode(92) + 'b')).toBe('a b');
    expect(higienizarPasta('x'.repeat(200))).toHaveLength(120);
    expect(higienizarPasta('x'.repeat(119) + '. ')).toBe('x'.repeat(119));
  });
  it('arquivos: fichas-docs e dossiê, sem apagado nem caminho alheio, com URL assinada', async () => {
    const r = await request(app(deps())).get(ROTA).set(com(TOKEN));
    const arqs = r.body.clientes[0].arquivos;
    expect(arqs.map((a: { id: string }) => a.id)).toEqual([CAM_A, CAM_B, 'P123/doc.pdf']);
    expect(arqs[0]).toEqual({
      id: CAM_A, bucket: 'fichas-docs', slot: 'contrato_assinado', slot_rotulo: 'Contrato assinado', nome_original: 'Contrato Charley.pdf',
      mime: 'application/pdf', bytes: 12345, criado_em: '2026-11-30T16:00:00.000Z', url: `https://assinada.test/fichas/${CAM_A}?t=segredo-da-url`,
    });
    expect(arqs[1].nome_original).toBeNull();   // sem rótulo da pessoa
    expect(arqs[1].criado_em).toBeNull();
    expect(arqs[2]).toMatchObject({ bucket: 'dossie-vendas', slot: 'documento_titular_uc', nome_original: 'cnh.pdf', mime: 'application/pdf' });
  });

  it('dados_hash é estável para o mesmo dado e muda quando o dado muda', async () => {
    const a = await montarManifesto(deps(), new Date('2026-12-02T10:00:00Z'));
    const b = await montarManifesto(deps(), new Date('2026-12-02T11:00:00Z'));
    expect(a.clientes[0].dados_hash).toBe(b.clientes[0].dados_hash);
    expect(a.clientes[0].dados_hash).toBe(crypto.createHash('sha256').update(jsonCanonico(a.clientes[0].dados), 'utf8').digest('hex'));
    expect(hashDosDados({ b: 1, a: { d: 2, c: 3 } })).toBe(hashDosDados({ a: { c: 3, d: 2 }, b: 1 }));
    const c = await montarManifesto(deps({ propostas: async () => new Map([['P123', { ...PROPOSTA, valor_vendido: 15000 }]]) }));
    expect(c.clientes[0].dados_hash).not.toBe(a.clientes[0].dados_hash);
  });

  it('sem card nem cadastro: "Cliente <código>"', async () => {
    const r = await request(app(deps())).get(ROTA).set(com(TOKEN));
    expect(r.body.clientes[1]).toMatchObject({ codigo: '0068', card: '1900', nome: 'Cliente 0068', cidade: '', uf: '' });
  });

  it('nome pelo cadastro quando o card da agenda não vem', async () => {
    const m = await montarManifesto(deps({ cards: async () => new Map() }));
    expect(m.clientes[0]).toMatchObject({ nome: 'Charley', cidade: 'Uberlândia', uf: 'MG' });
  });

  it('falha em um cliente não derruba os outros: erro_parcial só nele, sem detalhe', async () => {
    const r = await request(app(deps({
      docs: async (card) => { if (card === 1900) throw new Error('storage caiu com detalhe interno'); return (await deps().docs(card)); },
    }))).get(ROTA).set(com(TOKEN));
    expect(r.status).toBe(200);
    const [c67, c68] = r.body.clientes;
    expect(c67.erro_parcial).toBeUndefined();
    expect(c67.arquivos).toHaveLength(3);
    expect(c68.erro_parcial).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain('detalhe interno');
  });

  it('arquivo que não assina fica de fora e conta em arquivos_com_erro; o resto do cliente segue', async () => {
    const limpo = await montarManifesto(deps());
    const m = await montarManifesto(deps({ assinarDossie: async () => null }));
    const c = m.clientes[0];
    expect(c.arquivos.map((a) => a.bucket)).toEqual(['fichas-docs', 'fichas-docs']);
    expect(c.erro_parcial).toBe(true);
    expect(c.arquivos_com_erro).toBe(1);
    expect(c.dados).toEqual(limpo.clientes[0].dados);
    expect(c.links).toHaveLength(1);
    expect(m.clientes[1].erro_parcial).toBeUndefined();
    expect(m.clientes[1].arquivos_com_erro).toBeUndefined();
  });

  it('caminho que não assina em fichas-docs (a assinatura em lote cai): só ele sai, os outros ficam', async () => {
    const base = deps();
    const m = await montarManifesto(deps({
      assinarFichas: async (cams, s) => { if (cams.includes(CAM_B)) throw new Error('objeto não existe: detalhe interno'); return base.assinarFichas(cams, s); },
      assinarDossie: async () => { throw new Error('storage caiu'); },
    }));
    const c = m.clientes[0];
    expect(c.arquivos.map((a) => a.id)).toEqual([CAM_A]);
    expect(c.arquivos_com_erro).toBe(2);
    expect(c.erro_parcial).toBe(true);
    expect(c.dados.cadastro).toMatchObject({ nome: 'Charley Souza' });
    expect(JSON.stringify(m)).not.toContain('detalhe interno');
  });

  it('leitura em lote que cai: todos parciais, mas código, dados e arquivos de fichas-docs continuam saindo', async () => {
    for (const lote of ['cards', 'ligacoes', 'propostas'] as const) {
      const m = await montarManifesto(deps({ [lote]: async () => { throw new Error('x'); } }));
      expect(m.clientes.map((c) => c.codigo)).toEqual(['0067', '0068']);
      expect(m.clientes.every((c) => c.erro_parcial === true)).toBe(true);
      expect(m.clientes[0].arquivos.filter((a) => a.bucket === 'fichas-docs')).toHaveLength(2);
      expect(m.clientes[0].links).toHaveLength(1);
      expect(m.clientes[0].dados.cadastro).toMatchObject({ nome: 'Charley Souza' });
    }
  });

  it('nome_original: rótulo da pessoa + extensão do tipo (lista fechada); sem rótulo, null', () => {
    expect(nomeDoArquivo('Contrato Charley', 'application/pdf')).toBe('Contrato Charley.pdf');
    expect(nomeDoArquivo('Fachada', 'image/jpeg')).toBe('Fachada.jpg');
    expect(nomeDoArquivo('Print', 'image/png')).toBe('Print.png');
    expect(nomeDoArquivo('Foto', 'image/webp')).toBe('Foto.webp');
    expect(nomeDoArquivo('contrato.PDF', 'application/pdf')).toBe('contrato.PDF');
    expect(nomeDoArquivo('foto.exe', 'image/jpeg')).toBe('foto.exe.jpg');          // extensão digitada nunca vale
    expect(nomeDoArquivo('Mapa', 'application/octet-stream')).toBe('Mapa');        // tipo fora da lista: sem extensão
    expect(nomeDoArquivo('a/b:c', 'application/pdf')).toBe('a-b-c.pdf');           // nada de caminho
    expect(nomeDoArquivo('', 'application/pdf')).toBeNull();
    expect(nomeDoArquivo(undefined, 'application/pdf')).toBeNull();
  });

  it('bytes sem tamanho conhecido saem null (não 0), no dossiê e nas fichas', async () => {
    const base = deps();
    const m = await montarManifesto(deps({
      dossie: async () => [{ slot: 'documento', path: 'P123/doc.pdf', nome: 'cnh.pdf', tipo: 'application/pdf', bytes: null, em: null }],
      docs: async (card) => { const d = await base.docs(card); return { ...d, arquivos: d.arquivos.map((a) => (a.caminho === CAM_B ? { ...a, bytes: 0 } : a)) }; },
    }));
    const arqs = m.clientes[0].arquivos;
    expect(arqs.find((a) => a.id === 'P123/doc.pdf')?.bytes).toBeNull();
    expect(arqs.find((a) => a.id === CAM_B)?.bytes).toBeNull();
    expect(arqs.find((a) => a.id === CAM_A)?.bytes).toBe(12345);
  });

  it('log de acesso: uma linha por chamada autenticada, só hora, IP e contagens', async () => {
    const a = app(deps());
    await request(a).get(ROTA);
    await request(a).get(ROTA).set(com('errado'));
    expect(logs.filter((l) => l.includes('[backup-contrato]'))).toEqual([]);   // sem autenticação: nenhuma linha
    await request(a).get(ROTA).set(com(TOKEN));
    const linhas = logs.filter((l) => l.includes('[backup-contrato]'));
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatch(/^\[backup-contrato\] acesso em=\d{4}-\d{2}-\d{2}T[\d:.]+Z ip=[0-9a-f:.]+ clientes=2 arquivos=3 trello_erro=1$/);
    const tudo = logs.join('\n');
    for (const proibido of ['Charley', 'Souza', '123.456.789-09', 'assinada.test', 'segredo-da-url', TOKEN, 'Bearer', 'Rua das Flores']) expect(tudo).not.toContain(proibido);
  });

  it('Cache-Control: no-store em todas as respostas (200, 401 e 503)', async () => {
    const a = app(deps());
    expect((await request(a).get(ROTA).set(com(TOKEN))).headers['cache-control']).toBe('no-store');
    expect((await request(a).get(ROTA)).headers['cache-control']).toBe('no-store');
    expect((await request(app(deps({ registros: async () => { throw new Error('x'); } }))).get(ROTA).set(com(TOKEN))).headers['cache-control']).toBe('no-store');
    delete process.env.BACKUP_CONTRATO_TOKEN;
    expect((await request(a).get(ROTA)).headers['cache-control']).toBe('no-store');
  });

  it('proposta ligada mas não vendida: sem proposta nem dossiê', async () => {
    const m = await montarManifesto(deps({ propostas: async () => new Map([['P123', { ...PROPOSTA, vendido: false }]]) }));
    expect(m.clientes[0].dados.proposta).toBeNull();
    expect(m.clientes[0].arquivos.every((a) => a.bucket === 'fichas-docs')).toBe(true);
  });

  it('não consegue listar os códigos: 503 indisponível', async () => {
    const r = await request(app(deps({ registros: async () => { throw new Error('banco'); } }))).get(ROTA).set(com(TOKEN));
    expect(r.status).toBe(503);
    expect(r.body).toEqual({ erro: 'indisponível' });
  });

  it('o token, o cabeçalho e as URLs assinadas nunca vão para o log', async () => {
    const a = app(deps({ registros: async () => { throw Object.assign(new Error('falha'), { codigo: 'X1' }); } }));
    await request(a).get(ROTA).set(com(TOKEN));
    await request(a).get(ROTA).set(com('errado'));
    await request(app(deps())).get(ROTA).set(com(TOKEN));
    const tudo = logs.join('\n');
    expect(tudo).not.toContain(TOKEN);
    expect(tudo).not.toContain('Bearer');
    expect(tudo).not.toContain('segredo-da-url');
  });
});
