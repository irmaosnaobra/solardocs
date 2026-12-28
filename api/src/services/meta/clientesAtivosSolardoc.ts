// ── QUEM JÁ É CLIENTE NÃO VÊ ANÚNCIO (ordem do dono, 27/12/2026) ─────────────
// Uma vez por dia a lista de quem tem plano pago no SolarDoc sobe inteira, em
// hash, para um público personalizado usado só como EXCLUSÃO de campanha. O
// usersreplace troca o conteúdo: quem virou free sai e volta a ver anúncio.
// Por isso leitura parcial NUNCA sobe. Nunca lança. PUBLICO_ATIVOS_SOLARDOC_OFF=1
// desliga; ?dry=1 só conta. Log e relatório: só contagens e o id do público.

import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { GRAPH, token, conta, graph, diaBRT } from './clientesQuentes';
import {
  NOME_PUBLICO_ATIVOS, SCHEMA_ATIVOS, MINIMO_ATIVOS, montarLinhas, lotes, type UsuarioAtivo,
} from './clientesAtivosSolardocPuro';

const CHAVE_DIA = 'clientes_ativos_solardoc_dia';
const PAGINA = 1000; // o PostgREST corta em 1000 linhas
const MAX_PAGINAS = 200;
const DESCRICAO = 'Clientes com plano pago no SolarDoc. Atualizado 1x por dia. Só para exclusão.';

export interface RelatorioAtivos {
  pulado?: 'desligado' | 'hoje_ja_rodou' | 'sem_token';
  pessoas?: number;
  comEmail?: number;
  comTelefone?: number;
  audienceId?: string;
  enviadoPor?: 'usersreplace';
  erro?: string;
}

/** Erro de fora pode trazer o token (na URL ou solto na frase) ou um dado do cliente: mascara antes de sair daqui. */
const limpar = (s: unknown): string => {
  const tk = token();
  const texto = tk ? String(s ?? '').split(tk).join('***') : String(s ?? '');
  return texto
    .replace(/access_token=[^&\s"']+/g, 'access_token=***')
    .replace(/EAA[A-Za-z0-9]+/g, '***')
    .replace(/[^\s"'<>]+@[^\s"'<>]+/g, '***')
    .replace(/[a-f0-9]{64}/gi, '***') // antes do telefone, senão sobra pedaço do hash
    .replace(/(?:\+?55[\s.-]?)?(?:\(\d{2}\)|\d{2})[\s.-]?\d{4,5}[\s.-]?\d{4}/g, '***')
    .replace(/\d{10,13}/g, '***')
    .slice(0, 200);
};

async function lerPagantes(): Promise<UsuarioAtivo[]> {
  const todos: UsuarioAtivo[] = [];
  for (let k = 0; k < MAX_PAGINAS; k++) {
    const { data, error } = await supabase.from('users')
      .select('email, whatsapp, plano, is_admin, plano_expira_em, billing_status')
      .neq('plano', 'free')
      .order('id', { ascending: true })
      .range(k * PAGINA, (k + 1) * PAGINA - 1);
    if (error) throw new Error(error.message);
    const lote = (data ?? []) as UsuarioAtivo[];
    todos.push(...lote);
    if (lote.length < PAGINA) return todos;
  }
  throw new Error('passou do teto de páginas');
}

async function acharOuCriar(): Promise<{ id?: string; erro?: string }> {
  const tk = encodeURIComponent(token());
  let url: string | undefined = `${GRAPH}/${conta()}/customaudiences?fields=id,name&limit=200&access_token=${tk}`;
  const achados: string[] = [];
  for (let pg = 0; url && pg < 30; pg++) {
    const r = await graph('GET', url);
    if (!r.ok) return { erro: `listar públicos: ${limpar(r.erro)}` };
    for (const a of r.json?.data ?? []) if (a?.name === NOME_PUBLICO_ATIVOS && a?.id) achados.push(String(a.id));
    url = r.json?.paging?.next || undefined;
  }
  // Lista pela metade pode esconder o público (e o de menor id): não escolhe nem cria.
  if (url) return { erro: 'listar públicos: passou do teto de páginas' };
  // Nome repetido (duas rodadas criaram juntas): o menor id, para todas convergirem no mesmo.
  if (achados.length) return { id: achados.reduce((a, b) => (BigInt(b) < BigInt(a) ? b : a)) };
  const c = await graph('POST', `${GRAPH}/${conta()}/customaudiences?access_token=${tk}`, {
    name: NOME_PUBLICO_ATIVOS, subtype: 'CUSTOM', description: DESCRICAO, customer_file_source: 'USER_PROVIDED_ONLY',
  });
  if (!c.ok || !c.json?.id) return { erro: `criar público: ${limpar(c.erro || 'sem id')}` };
  return { id: String(c.json.id) };
}

async function substituir(audienceId: string, linhas: string[][]): Promise<string | undefined> {
  const tk = encodeURIComponent(token());
  const sessionId = Math.floor(Math.random() * (2 ** 52)) + 1;
  const partes = lotes(linhas);
  for (let k = 0; k < partes.length; k++) {
    const r = await graph('POST', `${GRAPH}/${audienceId}/usersreplace?access_token=${tk}`, {
      payload: { schema: SCHEMA_ATIVOS, data: partes[k] },
      session: { session_id: sessionId, batch_seq: k + 1, last_batch_flag: k === partes.length - 1, estimated_num_total: linhas.length },
    });
    if (!r.ok) return `usersreplace: ${limpar(r.erro)}`;
  }
  return undefined;
}

async function marcarDia(): Promise<void> {
  const { error } = await supabase.from('system_state').upsert(
    { key: CHAVE_DIA, value: { dia: diaBRT() }, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) logger.error('clientes-ativos-solardoc', `gravar portão do dia falhou: ${limpar(error.message)}`);
}

async function rodar(dry: boolean, forcar: boolean): Promise<RelatorioAtivos> {
  if (!dry && (process.env.PUBLICO_ATIVOS_SOLARDOC_OFF || '').trim() === '1') return { pulado: 'desligado' };

  if (!dry && !forcar) {
    const { data } = await supabase.from('system_state').select('value').eq('key', CHAVE_DIA).maybeSingle();
    if ((data?.value as any)?.dia === diaBRT()) return { pulado: 'hoje_ja_rodou' };
  }

  let usuarios: UsuarioAtivo[];
  try {
    usuarios = await lerPagantes();
  } catch (e) {
    return { erro: `leitura: ${limpar((e as Error)?.message || e)}` };
  }

  const { linhas, pessoas, comEmail, comTelefone } = montarLinhas(usuarios, Date.now());
  const contagens = { pessoas, comEmail, comTelefone };
  if (pessoas < MINIMO_ATIVOS) {
    // Marca o dia como o clientesQuentes: senão o master registraria o mesmo erro a cada hora.
    if (!dry) await marcarDia();
    return { pessoas, erro: 'poucos' };
  }
  if (dry) return contagens;
  if (!token()) return { ...contagens, pulado: 'sem_token' };

  const a = await acharOuCriar();
  if (!a.id) return { ...contagens, erro: a.erro };
  const falha = await substituir(a.id, linhas);
  if (falha) return { ...contagens, audienceId: a.id, erro: falha };

  await marcarDia();
  return { ...contagens, audienceId: a.id, enviadoPor: 'usersreplace' };
}

export async function runClientesAtivosSolardoc(opts: { dry?: boolean; forcar?: boolean } = {}): Promise<RelatorioAtivos> {
  let rel: RelatorioAtivos;
  try {
    rel = await rodar(!!opts.dry, !!opts.forcar);
  } catch (e) {
    rel = { erro: limpar((e as Error)?.message || e) };
  }
  logger[rel.erro ? 'error' : 'info']('clientes-ativos-solardoc', `rodada${opts.dry ? ' (dry)' : ''}: ${JSON.stringify(rel)}`);
  return rel;
}
