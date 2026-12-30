// Linhas de EMPRESA dos documentos: `parceiro` (portal NEXUS, código = id de `nexus_parceiros`) e `integrador` (quem só respondeu
// o quiz, código = id de `eletroposto_parceria` com lado `integrador`, no banco do Gerador).
//
// Acesso: documento de empresa e de responsável é dado sensível, então é só SÓCIO: `exigeEquipeNexus` e depois o `exigeSocio`
// (no Gerador: SOLAR_SOCIOS; no SolarDoc: users.is_admin ou papel 'socio' em nexus_equipe). Os atalhos das linhas de venda
// (vendedor do card, jornada aberta) não valem aqui. As outras linhas seguem só com o `exigeConsultor`, como sempre.

import type { Request, Response, NextFunction } from 'express';
import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { exigeConsultor } from '../../routes/geradorDossie';
import { exigeEquipeNexus } from '../nexus/equipeAuth';
import { exigeSocio } from '../../routes/geradorNexusConvite';
import { logger } from '../../utils/logger';
import { ehLinhaDeEmpresa } from './docsCliente';
import { ErroDocs, contarDocsDasEmpresas } from './docsClienteBanco';

/** O porteiro das rotas de documentos: a linha do pedido decide qual login vale. */
export function porteiroDosDocs(req: Request, res: Response, next: NextFunction): Promise<void> {
  return ehLinhaDeEmpresa(req.params.linha)
    ? exigeEquipeNexus(req, res, () => exigeSocio(req, res, next))
    : exigeConsultor(req, res, next);
}

/** A empresa daquele código na linha, ou null se não existe (ou, no quiz, se a linha é de outro lado). Falha do banco lança (nunca libera). */
export async function lerEmpresaDosDocs(linha: 'parceiro' | 'integrador', codigo: string): Promise<{ empresa: string } | null> {
  const { data, error } = linha === 'parceiro'
    ? await supabase.from('nexus_parceiros').select('id, empresa').eq('id', codigo).limit(1)
    : await supabaseGerador.from('eletroposto_parceria').select('id, empresa, nome').eq('id', Number(codigo)).eq('lado', 'integrador').limit(1);
  if (error) throw new ErroDocs(String((error as { code?: unknown }).code ?? 'ler_empresa'));
  const p = ((data as Array<{ empresa?: unknown; nome?: unknown }> | null) ?? [])[0];
  return p ? { empresa: String(p.empresa || p.nome || '') } : null;
}

/** Documentos na linha `parceiro` da conta (0 se ela não é de um parceiro). Falha do banco lança. */
async function documentosDaContaParceira(userId: string): Promise<number> {
  const { data, error } = await supabase.from('nexus_parceiros').select('id').eq('user_id', userId);
  if (error) throw new ErroDocs(String((error as { code?: unknown }).code ?? 'ler_parceiro'));
  const ids = ((data as Array<{ id: unknown }> | null) ?? []).map((p) => String(p.id));
  return [...(await contarDocsDasEmpresas('parceiro', ids)).values()].reduce((s, n) => s + n, 0);
}

const naoConferiu = (e: unknown): void => logger.error('nexus-equipe', 'não consegui conferir os documentos antes de excluir a conta', e);

/**
 * Antes de excluir uma conta: o `nexus_parceiros` cai em cascata com o usuário e os arquivos da linha `parceiro` ficariam órfãos
 * no bucket. Com documento, responde 409; se não der para conferir, 503 (nunca apaga às cegas). true = já respondeu, não apague.
 */
export async function recusaExclusaoComDocumentos(userId: string, res: Response): Promise<boolean> {
  try {
    const total = await documentosDaContaParceira(userId);
    if (total === 0) return false;
    res.status(409).json({ erro: 'parceiro_tem_documentos', total });
  } catch (e) {
    naoConferiu(e);
    res.status(503).json({ erro: 'nao_consegui_conferir_documentos' });
  }
  return true;
}

/** A mesma regra para quem apaga conta sem responder HTTP (robô): true = não apague (tem documento, ou não deu para conferir). */
export async function contaPresaPorDocumentos(userId: string): Promise<boolean> {
  try {
    return (await documentosDaContaParceira(userId)) > 0;
  } catch (e) {
    naoConferiu(e);
    return true;
  }
}
