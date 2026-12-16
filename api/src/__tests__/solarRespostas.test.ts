import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// A resposta do cliente de solar vira recado pro consultor DONO da ficha. O risco
// novo aqui (13/08/2026) é a mídia: o consultor recebia "📎 1 imagem" e o arquivo
// ficava no 5040 — pedir a foto da conta de luz e não entregar a foto da conta de
// luz é o mesmo erro de pedir resposta e não ler a resposta.

const state = new Map<string, any>();
let fichas: any[] = [];
let inbound: any[] = [];
let consultores: any[] = [];
const avisos: Array<{ phone: string; texto: string }> = [];
const midias: Array<{ tipo: string; phone: string; url: string; legenda: string }> = [];
let falharMidia = false;

vi.mock('../utils/supabase', () => ({
  supabase: {
    from: (tabela: string) => {
      const q: any = {
        _f: {} as Record<string, any>,
        select() { return q; },
        eq(c: string, v: any) { q._f[c] = v; return q; },
        gte(c: string, v: any) { q._f[`gte_${c}`] = v; return q; },
        lte(c: string, v: any) { q._f[`lte_${c}`] = v; return q; },
        like() { return q; }, order() { return q; },
        upsert(r: any) { state.set(String(r.key), r); return Promise.resolve({ error: null }); },
        limit() {
          if (tabela === 'system_state') return Promise.resolve({ data: [...state.values()], error: null });
          const de = q._f['gte_momment'], ate = q._f['lte_momment'];
          return Promise.resolve({
            data: inbound.filter(m => (!de || m.momment >= de) && (!ate || m.momment <= ate)), error: null,
          });
        },
      };
      return q;
    },
  },
}));
vi.mock('../utils/supabaseGerador', () => ({
  supabaseGerador: {
    from: (tabela: string) => {
      const q: any = {
        select() { return q; }, in() { return q; }, eq() { return q; },
        not() { return q; }, gte() { return q; },
        // `carregarTelefonesConsultores` espera a consulta sem `.limit()`.
        then(ok: any, er: any) {
          return Promise.resolve({ data: tabela === 'consultores' ? consultores : fichas, error: null }).then(ok, er);
        },
        limit() {
          return Promise.resolve({ data: tabela === 'consultores' ? consultores : fichas, error: null });
        },
      };
      return q;
    },
  },
}));
vi.mock('../utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('../routes/ioSolar', () => ({ EQUIPE: { thiago: '5534991360223' } }));
const cair = () => { if (falharMidia) throw new Error('z-api fora'); };
vi.mock('../services/agents/zapiClient', () => ({
  sendWhatsApp: vi.fn(async (phone: string, texto: string) => { avisos.push({ phone, texto }); }),
  sendImage: vi.fn(async (phone: string, url: string, legenda: string) => { cair(); midias.push({ tipo: 'imagem', phone, url, legenda }); }),
  sendAudio: vi.fn(async (phone: string, url: string) => { cair(); midias.push({ tipo: 'audio', phone, url, legenda: '' }); }),
  sendVideo: vi.fn(async (phone: string, url: string, legenda: string) => { cair(); midias.push({ tipo: 'video', phone, url, legenda }); }),
  sendDocument: vi.fn(async (phone: string, url: string, _f: string, legenda: string) => { cair(); midias.push({ tipo: 'documento', phone, url, legenda }); }),
}));

const AGORA = new Date('2026-08-13T16:00:00.000Z');
const TOQUE = '2026-08-13T15:00:00.000Z';
const antes = (min: number) => new Date(AGORA.getTime() - min * 60_000).toISOString();

const ficha = (over: Partial<any> = {}) => ({
  id: 1, cliente_nome: 'Irineu de Almeida', cliente_telefone: '5569984488158',
  vendedor_nome: 'Nilce', cidade: 'Uberlândia', boas_vindas_at: TOQUE, ...over,
});
// A Z-API entrega o inbound às vezes SEM o 9º dígito.
const msg = (over: Partial<any> = {}) => ({
  telefone: '556984488158', texto: 'meu consumo é 480 kWh', tipo: 'texto',
  media_url: null, momment: antes(5), ...over,
});

const envOriginal = { ...process.env };
beforeEach(() => {
  state.clear(); avisos.length = 0; midias.length = 0; falharMidia = false;
  fichas = [ficha()]; inbound = [msg()];
  consultores = [{ nome: 'Nilce', whatsapp: '5534991516846' }, { nome: 'Giovanna', whatsapp: '5534900000009' }];
  vi.useFakeTimers(); vi.setSystemTime(AGORA);
});
afterEach(() => { vi.useRealTimers(); process.env = { ...envOriginal }; vi.resetModules(); });

async function tick(opts: any = {}) {
  return (await import('../services/io/solarRespostas')).runSolarRespostasTick(opts);
}

describe('pra quem vai o recado', () => {
  // 23/11/2026: UM destino só, o dono do card (a divisão por conta de luz deu o solar aos quatro). Era a Giovanna e a Nilce juntas.
  it('ficha da Nilce: o recado vai só para a Nilce, um envio; a Giovanna e o Thiago não recebem', async () => {
    const r = await tick();
    expect(r.avisados).toBe(1);
    expect(avisos.map(a => a.phone)).toEqual(['5534991516846']);
    expect(avisos.map(a => a.phone)).not.toContain('5534991360223');
    expect(avisos[0]!.texto).toContain('Irineu de Almeida');
    expect(avisos[0]!.texto).toContain('480 kWh');
    expect(avisos[0]!.texto).toContain('Nilce');
  });

  it('ficha do Diego: só ele recebe', async () => {
    consultores.push({ nome: 'Diego', whatsapp: '5534900000002' });
    fichas = [ficha({ vendedor_nome: 'Diego' })];
    await tick();
    expect(avisos.map(a => a.phone)).toEqual(['5534900000002']);
  });

  it('ficha da Giovanna: um recado só, para ela', async () => {
    fichas = [ficha({ vendedor_nome: 'Giovanna' })];
    await tick();
    expect(avisos.map(a => a.phone)).toEqual(['5534900000009']);
  });

  it('dono que não é de solar, ou sem nome: o recado vai para a Giovanna', async () => {
    fichas = [ficha({ vendedor_nome: 'Luma' })];
    await tick();
    expect(avisos.map(a => a.phone)).toEqual(['5534900000009']);
  });

  it('destinoDoRecado(): sempre UM número, e nunca vazio', async () => {
    const { destinoDoRecado } = await import('../services/io/solarRespostas');
    const mapa = new Map<string, string>([['nilce', '5534991516846'], ['giovanna', '5534900000009']]);
    expect(destinoDoRecado('Nilce', mapa)).toHaveLength(1);
    expect(destinoDoRecado('Luma', mapa)).toEqual(['5534900000009']);
    expect(destinoDoRecado(null, mapa)).toEqual(['5534900000009']);
    expect(destinoDoRecado('Nilce', new Map())).toHaveLength(1);   // sem tabela, a reserva de telefoneDoConsultor ou o dono da operação
  });

  it('destinatarios(): só os fixos, sem repetir número', async () => {
    const { destinatarios } = await import('../services/io/solarRespostas');
    expect(destinatarios(['5534900000009', '5534991516846', '34900000009'])).toEqual(['5534900000009', '5534991516846']);
  });

  it('avisa uma vez só', async () => {
    await tick();
    avisos.length = 0;
    expect((await tick()).motivo).toBe('ninguem_respondeu');
  });
});

describe('tudo que o cliente manda chega no consultor', () => {
  const foto = (over: Partial<any> = {}) => msg({
    tipo: 'imagem', texto: '', media_url: 'https://z.api/conta-de-luz.jpg', momment: antes(4), ...over,
  });

  it('a foto da conta de luz é ENCAMINHADA, não só contada', async () => {
    inbound = [foto()];
    const r = await tick();
    expect(r.encaminhadas).toBe(1);                       // só quem recebeu o recado: a Nilce (dona)
    expect(midias.map(m => m.phone)).toEqual(['5534991516846']);
    expect(midias[0]).toMatchObject({ tipo: 'imagem', url: 'https://z.api/conta-de-luz.jpg' });
    // A legenda diz de quem é: o consultor recebe arquivo de vários clientes no
    // mesmo dia, e foto de conta sem nome não serve pra nada.
    expect(midias[0]!.legenda).toContain('Irineu de Almeida');
  });

  it('áudio, vídeo e documento vão cada um pelo seu canal', async () => {
    inbound = [
      foto({ tipo: 'audio', media_url: 'https://z.api/a.ogg', momment: antes(4) }),
      foto({ tipo: 'video', media_url: 'https://z.api/v.mp4', momment: antes(3) }),
      foto({ tipo: 'documento', media_url: 'https://z.api/c.pdf', momment: antes(2) }),
    ];
    await tick();
    expect(midias.filter(m => m.phone === '5534991516846').map(m => m.tipo))
      .toEqual(['audio', 'video', 'documento']);
  });

  // Rede embaixo do encaminhamento: se o reenvio falhar (ou passar do teto), o
  // consultor ainda alcança o arquivo pelo link que vai no texto.
  it('o link do arquivo vai no texto mesmo quando o reenvio falha', async () => {
    inbound = [foto()];
    falharMidia = true;
    const r = await tick();
    expect(r.avisados).toBe(1);                           // o recado não cai junto
    expect(r.encaminhadas).toBe(0);
    expect(avisos[0]!.texto).toContain('https://z.api/conta-de-luz.jpg');
  });

  // Cliente que manda 12 fotos do telhado não pode virar 24 mensagens na linha.
  it('teto de arquivos por rodada, com o resto alcançável pelo link', async () => {
    inbound = Array.from({ length: 9 }, (_, i) =>
      foto({ media_url: `https://z.api/foto-${i}.jpg`, momment: antes(9 - i) }));
    const r = await tick();
    expect(r.encaminhadas).toBe(6);                       // 6 arquivos × 1 destinatário
    expect(avisos[0]!.texto).toContain('https://z.api/foto-8.jpg');
  });

  it('mensagem só de texto não dispara encaminhamento nenhum', async () => {
    const r = await tick();
    expect(r.encaminhadas).toBe(0);
    expect(midias).toHaveLength(0);
  });

  // O arquivo chega DEPOIS do recado e só pra quem recebeu o recado: foto solta,
  // sem o texto dizendo de quem é, é pior que não chegar.
  it('não manda arquivo pra quem o recado não alcançou', async () => {
    inbound = [foto()];
    const { sendWhatsApp } = await import('../services/agents/zapiClient');
    (sendWhatsApp as any).mockImplementationOnce(async () => { throw new Error('fora'); });
    const r = await tick();
    expect(r.erros).toBe(1);                              // o único destino não recebeu: nada de arquivo solto
    expect(midias).toHaveLength(0);
  });
});

describe('travas', () => {
  it('kill-switch desliga', async () => {
    process.env.SOLAR_RESPOSTAS_OFF = '1';
    vi.resetModules();
    expect((await tick()).motivo).toBe('desligado');
    expect(avisos).toHaveLength(0);
  });

  it('dry mostra o recado e não envia nada', async () => {
    inbound = [msg({ tipo: 'imagem', media_url: 'https://z.api/x.jpg' })];
    const r = await tick({ dry: true });
    expect(r.previa?.[0]?.recado).toContain('Irineu');
    expect(avisos).toHaveLength(0);
    expect(midias).toHaveLength(0);
  });
});

// 16/12/2026: a cadência da Duda nos cards solares parados (solarCadenciaParados.ts). O cliente que responde a um toque dela
// precisa chegar na dona do card, mesmo com a ficha velha (sem boas-vindas nem bom dia recentes).
describe('resposta a um toque da cadência dos cards parados', () => {
  const cadencia = (card: number, em: string, n = 0) => state.set(`solar_cadencia_sent:${card}:${n}`, {
    key: `solar_cadencia_sent:${card}:${n}`, value: { card, n, em }, updated_at: em,
  });
  const fichaVelha = (over: Partial<any> = {}) => ficha({ id: 5, vendedor_nome: 'Giovanna', boas_vindas_at: null, bomdia_at: null, ...over });

  it('avisa a dona do card, com o link wa.me, mesmo que a ficha tenha mais de 7 dias', async () => {
    fichas = [fichaVelha()];
    cadencia(5, antes(60));
    inbound = [msg({ texto: 'oi, pode me ligar amanhã?', momment: antes(5) })];
    const r = await tick();
    expect(r.avisados).toBe(1);
    expect(avisos.map(a => a.phone)).toEqual(['5534900000009']);
    expect(avisos[0]!.texto).toContain('wa.me/5569984488158');
    expect(avisos[0]!.texto).toContain('pode me ligar amanhã?');
    expect(avisos[0]!.texto).toContain('Respondeu ao acompanhamento da Duda');
  });

  it('o card da Nilce avisa a Nilce', async () => {
    fichas = [fichaVelha({ vendedor_nome: 'Nilce' })];
    cadencia(5, antes(60));
    await tick();
    expect(avisos.map(a => a.phone)).toEqual(['5534991516846']);
  });

  it('sem toque da cadência a ficha velha continua sem aviso (nada mudou para o resto)', async () => {
    fichas = [fichaVelha()];
    expect((await tick()).motivo).toBe('ninguem_tocado');
    expect(avisos).toEqual([]);
  });

  it('toque da cadência com mais de 7 dias já não vira recado', async () => {
    fichas = [fichaVelha()];
    cadencia(5, new Date(AGORA.getTime() - 8 * 24 * 3_600_000).toISOString());
    expect((await tick()).motivo).toBe('ninguem_tocado');
  });

  it('mensagem do cliente ANTES do toque da cadência é conversa velha, não resposta', async () => {
    fichas = [fichaVelha()];
    cadencia(5, antes(10));
    inbound = [msg({ momment: antes(30) })];
    expect(['sem_inbound', 'ninguem_respondeu']).toContain((await tick()).motivo);
    expect(avisos).toEqual([]);
  });

  it('no dry o recado aparece na prévia com o destino certo, sem enviar', async () => {
    fichas = [fichaVelha()];
    cadencia(5, antes(60));
    const r = await tick({ dry: true });
    expect(r.previa?.[0]?.para).toEqual(['5534900000009']);
  });
});
