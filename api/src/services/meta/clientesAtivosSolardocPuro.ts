// Parte pura do público "clientes ativos" do SolarDoc: quem entra e o que sobe (só hash). Sem rede nem banco.
import { normFone, sha256 } from '../../utils/metaCapi';
import { CLIENTE_VENCIDO_TOLERANCIA_MS } from '../../utils/clientePagante';

export const NOME_PUBLICO_ATIVOS = 'SolarDoc — Clientes ativos (banco)';
export const SCHEMA_ATIVOS = ['EMAIL', 'PHONE'];
export const MINIMO_ATIVOS = 20;
/** Assinatura em andamento. `active` fica de fora: é o padrão da coluna e o que o Pix grava, não prova assinatura (ver pesquisa/regras.ts). */
const ASSINATURA_VIVA = ['trialing', 'past_due', 'unpaid'];

export interface UsuarioAtivo {
  email?: string | null;
  whatsapp?: string | null;
  plano?: string | null;
  is_admin?: boolean | null;
  plano_expira_em?: string | null;
  billing_status?: string | null;
}

/**
 * Plano pago e não é admin. Sai quem venceu há mais de 30 dias sem assinatura viva: quem pagou por Pix e saiu pode nunca ser
 * rebaixado para free, e o anúncio tem de voltar a alcançá-lo. Sem data legível, continua cliente.
 */
export function ehClienteAtivo(u: UsuarioAtivo, agoraMs: number): boolean {
  const plano = String(u.plano ?? '').trim().toLowerCase();
  if (plano === '' || plano === 'free' || u.is_admin === true) return false;
  if (ASSINATURA_VIVA.includes(String(u.billing_status ?? ''))) return true;
  const expira = Date.parse(String(u.plano_expira_em ?? ''));
  return !Number.isFinite(expira) || expira >= agoraMs - CLIENTE_VENCIDO_TOLERANCIA_MS;
}

export function montarLinhas(usuarios: UsuarioAtivo[], agoraMs: number): { linhas: string[][]; pessoas: number; comEmail: number; comTelefone: number } {
  const vistos = new Set<string>();
  const linhas: string[][] = [];
  let comEmail = 0;
  let comTelefone = 0;
  for (const u of usuarios) {
    if (!ehClienteAtivo(u, agoraMs)) continue;
    const bruto = String(u.email ?? '').trim().toLowerCase();
    const email = bruto.includes('@') ? bruto : '';
    const fone = normFone(u.whatsapp) ?? '';
    if (!email && !fone) continue;
    const chave = email ? `e:${email}` : `t:${fone}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    if (email) comEmail++;
    if (fone) comTelefone++;
    linhas.push([email ? sha256(email) : '', fone ? sha256(fone) : '']);
  }
  return { linhas, pessoas: linhas.length, comEmail, comTelefone };
}

export function lotes<T>(linhas: T[], tamanho = 5000): T[][] {
  const out: T[][] = [];
  for (let k = 0; k < linhas.length; k += tamanho) out.push(linhas.slice(k, k + tamanho));
  return out;
}
