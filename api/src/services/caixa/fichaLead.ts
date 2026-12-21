import { supabaseGerador } from '../../utils/supabaseGerador';
import { ErroBanco, formatarTelefone } from '../gerador/caixaWhatsapp';
import type { DonoVivo } from './donoAoVivo';
import type { LinhaCaixaConversa } from './tipos';

// Ficha do lead para o painel lateral da caixa: nome, vertical, status do card, dono (ao vivo), horário, origem (utm)
// e as respostas do quiz de `leads_meta.field_data`, SÓ de apresentação. Só LEITURA, nas colunas listadas abaixo
// (nunca `observacao`, que pode ter dado solto). O chamador já provou que o usuário pode ver a conversa.

export interface RespostaQuiz { campo: string; valor: string }

export interface FichaLead {
  chave: string;
  nome: string;
  telefone_fmt: string | null;
  vertical: string;
  card_id: string | null;
  status: string | null;
  dono: string | null;
  /** Só para o sócio: o número tem 2 ou mais donos da equipe. */
  conflito?: true;
  donos?: string[];
  quando: string | null;
  utm: { source: string | null; campanha: string | null };
  respostas: RespostaQuiz[];
}

const MAX_RESPOSTAS = 20;
const MAX_VALOR = 120;
/** Campos que NUNCA saem: identidade, contato, endereço, documento e conta de luz. */
const CAMPO_PROIBIDO = /cpf|cnpj|\brg\b|identidade|nascimento|e-?mail|telefone|whats|celular|fone|phone|endere|logradouro|\brua\b|avenida|bairro|\bcep\b|n[uú]mero da casa|complemento|conta de luz|fatura|boleto|documento|c[oó]digo do cliente|instala[cç][aã]o|medidor|token|senha/i;

/** Parte pura: `field_data` (`[{ name, values: [..] }]`, às vezes como texto) → respostas seguras para mostrar. */
export function respostasDoQuiz(fieldData: unknown): RespostaQuiz[] {
  let fd = fieldData;
  if (typeof fd === 'string') { try { fd = JSON.parse(fd); } catch { return []; } }
  if (!Array.isArray(fd)) return [];
  const out: RespostaQuiz[] = [];
  for (const c of fd) {
    if (!c || typeof c !== 'object') continue;
    const campo = String((c as { name?: unknown }).name ?? '').trim();
    const v = (c as { values?: unknown }).values;
    const valor = (Array.isArray(v) ? String(v[0] ?? '') : '').replace(/\s+/g, ' ').trim();
    if (!campo || !valor || campo.length > 60) continue;
    if (CAMPO_PROIBIDO.test(campo)) continue;
    if (valor.length > MAX_VALOR) continue;            // texto longo: conta de luz inteira, endereço, observação
    if (/https?:\/\//i.test(valor)) continue;          // link de arquivo (foto da conta)
    if (/\d{9,}/.test(valor.replace(/[\s.\-/]/g, ''))) continue;   // sequência longa de dígitos: CPF, telefone, instalação
    out.push({ campo, valor });
    if (out.length >= MAX_RESPOSTAS) break;
  }
  return out;
}

type CardFicha = { id: number | string; cliente_nome: string | null; status: string | null; quando: string | null; utm_source: string | null; utm_campaign: string | null };

export async function montarFicha(linha: LinhaCaixaConversa, vivo: DonoVivo, socio = false): Promise<FichaLead> {
  let card: CardFicha | null = null;
  let respostas: RespostaQuiz[] = [];
  const cardId = vivo.cardId ?? linha.card_id;
  const idNum = Number(cardId);
  if (cardId && Number.isInteger(idNum) && idNum > 0) {
    const { data, error } = await supabaseGerador.from('agendamentos')
      .select('id, cliente_nome, status, quando, utm_source, utm_campaign').eq('id', idNum).maybeSingle();
    if (error) throw new ErroBanco(String(error.code ?? 'desconhecido'));
    card = (data as CardFicha | null) ?? null;
    if (card) {
      const q = await supabaseGerador.from('leads_meta').select('field_data').eq('agendado_id', idNum).limit(1);
      if (q.error) throw new ErroBanco(String(q.error.code ?? 'desconhecido'));
      respostas = respostasDoQuiz(((q.data ?? []) as Array<{ field_data: unknown }>)[0]?.field_data);
    }
  }
  return {
    chave: linha.chave,
    nome: (card?.cliente_nome ?? linha.nome ?? '') || '',
    telefone_fmt: formatarTelefone(linha.telefone),
    vertical: linha.vertical ?? 'outro',
    card_id: card ? String(card.id) : null,
    status: card?.status ?? null,
    dono: vivo.dono,
    ...(socio && vivo.conflito ? { conflito: true as const, donos: vivo.donos } : {}),
    quando: card?.quando ?? null,
    utm: { source: card?.utm_source ?? null, campanha: card?.utm_campaign ?? null },
    respostas,
  };
}
