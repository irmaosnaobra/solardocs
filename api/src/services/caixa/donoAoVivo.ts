import { supabaseGerador } from '../../utils/supabaseGerador';
import { chaveContato } from '../agents/whatsapp/silenciar';
import { ErroBanco, equipeAutorizada } from '../gerador/caixaWhatsapp';
import { DONO_CACHE_MS } from './tipos';

// Dono de uma conversa lido AO VIVO em `agendamentos` (Gerador), por telefone, em lote e com cache curto.
// É a ÚNICA fonte para decidir acesso: o `donos_dica` de `caixa_conversa` nunca autoriza.
//
// Regras:
//  - `donos` = todos os donos DA EQUIPE (CAIXA_EQUIPE) entre os cards não cancelados do número (status nulo conta),
//    normalizados (trim + minúsculas) AQUI, o único ponto de normalização;
//  - 0 donos = sem dono (fila comum); 1 = só ele; 2 ou mais = `conflito`: só esses donos e o sócio (autorizacaoCaixa);
//  - dono que saiu da equipe não conta como dono;
//  - `cardId` é o card mais recente (created_at), para a ficha.
// Erro de banco vira ErroBanco (502 na rota): nunca "sem dono" por engano.

export interface DonoVivo {
  /** Donos da equipe, normalizados, ordenados. */
  donos: string[];
  /** O dono quando há exatamente um; senão null. */
  dono: string | null;
  cardId: string | null;
  /** 2 ou mais donos da equipe. */
  conflito: boolean;
}

const LOTE = 25;
const SEM_DONO: DonoVivo = { donos: [], dono: null, cardId: null, conflito: false };
const cache = new Map<string, { ts: number; v: DonoVivo }>();

/** Para os testes: o cache em módulo faria a ordem dos testes importar. */
export function limparCacheDono(): void { cache.clear(); }

const norm = (s: string | null | undefined): string => String(s ?? '').trim().toLowerCase();

interface CardLinha { id: number | string; vendedor_nome: string | null; cliente_telefone: string | null; status?: string | null; created_at: string | null }

/** Parte pura: dono dos cards de UMA chave. `cards` em qualquer ordem. */
export function donoDosCards(cards: CardLinha[], equipeEnv: string | undefined): DonoVivo {
  if (!cards.length) return SEM_DONO;
  const novos = [...cards].sort((a, b) => (Date.parse(b.created_at ?? '') || 0) - (Date.parse(a.created_at ?? '') || 0)
    || Number(b.id) - Number(a.id));
  const donos = [...new Set(novos.map((c) => norm(c.vendedor_nome)).filter((n) => n && equipeAutorizada(n, equipeEnv)))].sort();
  const cardId = String(novos[0].id);
  return { donos, dono: donos.length === 1 ? donos[0] : null, cardId, conflito: donos.length > 1 };
}

export interface OpcoesDono {
  /** Ignora o cache de 60 s. A Fase 1.3 (envio) usa isto: mandar mensagem nunca decide por dono em cache. */
  semCache?: boolean;
}

/** Dono ao vivo de várias chaves. Chave sem telefone (lid:) não tem card: sem dono, sem consulta. */
export async function donosAoVivo(chaves: string[], opcoes: OpcoesDono = {}): Promise<Map<string, DonoVivo>> {
  const out = new Map<string, DonoVivo>();
  const agora = Date.now();
  const faltam: string[] = [];
  for (const c of new Set(chaves)) {
    if (!/^\d{10}$/.test(c)) { out.set(c, SEM_DONO); continue; }
    const hit = cache.get(c);
    if (!opcoes.semCache && hit && agora - hit.ts < DONO_CACHE_MS) out.set(c, hit.v); else faltam.push(c);
  }
  for (let i = 0; i < faltam.length; i += LOTE) {
    const lote = faltam.slice(i, i + LOTE);
    // `*` é o curinga do `or` do PostgREST. A chave é só dígitos (validada acima).
    const filtro = lote.map((c) => `cliente_telefone.ilike.*${c.slice(2)}`).join(',');
    const { data, error } = await supabaseGerador.from('agendamentos')
      .select('id, vendedor_nome, cliente_telefone, status, created_at')
      .or(filtro)   // UM só `or` (o dos telefones); o status é filtrado abaixo, no código
      .order('created_at', { ascending: false }).limit(1000);
    if (error) throw new ErroBanco(String(error.code ?? 'desconhecido'));
    const porChave = new Map<string, CardLinha[]>();
    for (const r of (data ?? []) as CardLinha[]) {
      if (r.status === 'cancelado') continue;   // só "cancelado" sai; status nulo entra (neq no banco jogaria o nulo fora)
      const k = chaveContato(r.cliente_telefone);
      if (!k || !lote.includes(k)) continue;
      const l = porChave.get(k);
      if (l) l.push(r); else porChave.set(k, [r]);
    }
    for (const c of lote) {
      const v = donoDosCards(porChave.get(c) ?? [], process.env.CAIXA_EQUIPE);
      cache.set(c, { ts: agora, v });
      out.set(c, v);
    }
  }
  return out;
}

export async function donoAoVivo(chave: string, opcoes: OpcoesDono = {}): Promise<DonoVivo> {
  return (await donosAoVivo([chave], opcoes)).get(chave) ?? SEM_DONO;
}
