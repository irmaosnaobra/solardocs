// GET /gerador/nexus/equipe/integradores: todos os integradores de eletroposto (portal NEXUS + quiz), para a tela do /gerador.
// Só SÓCIO (`exigeEquipeNexus` + `exigeSocio`): mais fechada que a lista de parceiros. As duas fontes são lidas AQUI, no servidor; a junção é pura
// (services/nexus/integradores.ts). Montada por mountNexusEquipe.
//
//   GET /nexus/equipe/integradores                          { itens, resumo }
//   GET /nexus/equipe/integradores?arquivos=<parceiro_id>   { arquivos: [{ tipo, nome, url }] } daquela empresa
//
// O portal só guarda um arquivo por empresa, o logo, e ele mora numa coluna (`company.logo_base64`, até 600 KB): não vai na
// lista (65 logos passariam do limite de resposta); a `url` (data URL) sai por empresa. Nada é copiado nem movido.

import { Router } from 'express';
import { supabase } from '../utils/supabase';
import { supabaseGerador } from '../utils/supabaseGerador';
import { logger } from '../utils/logger';
import { exigeEquipeNexus } from '../services/nexus/equipeAuth';
import { exigeSocio } from './geradorNexusConvite';
import { juntarIntegradores, type ParceiroPortal } from '../services/nexus/integradores';
import { contarDocsDasEmpresas } from '../services/gerador/docsClienteBanco';
import type { Linha } from '../services/nexus/repositorio';
import { UUID, exigePortalLigado, lerTudo, lotes, ok, rota } from './geradorNexusBase';

async function lerLeads(): Promise<Linha[]> {
  try {
    return await lerTudo('integradores do quiz', (de, ate) =>
      supabaseGerador.from('eletroposto_parceria').select('*').eq('lado', 'integrador')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).range(de, ate));
  } catch (e) {
    // Erro comum (500), não o do banco do portal: "tabela ausente" no Gerador não pode desligar o portal.
    throw new Error(`banco do Gerador: ${e instanceof Error ? e.message : 'falha'}`);
  }
}

async function lerParceiros(): Promise<ParceiroPortal[]> {
  const linhas = await lerTudo('integradores do portal', (de, ate) =>
    supabase.from('nexus_parceiros').select('*')
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(de, ate));
  const empresas = new Map<string, Linha>();
  const usuarios = new Map<string, Linha>();
  const temLogo = new Set<string>();
  for (const lote of lotes(linhas.map((p) => String(p.user_id)), 150)) {
    const c = ok(await supabase.from('company').select('user_id, nome, nome_fantasia, whatsapp').in('user_id', lote), 'empresas dos integradores');
    for (const x of (c.data as Linha[] | null) ?? []) if (!empresas.has(String(x.user_id))) empresas.set(String(x.user_id), x);
    const l = ok(await supabase.from('company').select('user_id').in('user_id', lote).not('logo_base64', 'is', null), 'logos dos integradores');
    for (const x of (l.data as Linha[] | null) ?? []) temLogo.add(String(x.user_id));
    const u = ok(await supabase.from('users').select('id, nome, email, whatsapp').in('id', lote), 'contas dos integradores');
    for (const x of (u.data as Linha[] | null) ?? []) usuarios.set(String(x.id), x);
  }
  return linhas.map((p) => ({
    linha: p,
    empresaConta: empresas.get(String(p.user_id)) ?? null,
    usuario: usuarios.get(String(p.user_id)) ?? null,
    temLogo: temLogo.has(String(p.user_id)),
  }));
}

/** Os arquivos que o portal guarda de uma empresa (hoje só o logo). null = a empresa não existe. */
async function arquivosDoPortal(parceiroId: string): Promise<Array<{ tipo: 'logo'; nome: string; url: string }> | null> {
  if (!UUID.test(parceiroId)) return null;
  const p = ok(await supabase.from('nexus_parceiros').select('user_id').eq('id', parceiroId).limit(1), 'leitura do integrador');
  const dono = ((p.data as Linha[] | null) ?? [])[0];
  if (!dono) return null;
  const c = ok(await supabase.from('company').select('logo_base64').eq('user_id', dono.user_id).not('logo_base64', 'is', null).limit(1), 'logo do integrador');
  const logo = String(((c.data as Linha[] | null) ?? [])[0]?.logo_base64 ?? '');
  return logo.startsWith('data:image/') ? [{ tipo: 'logo', nome: 'Logo', url: logo }] : [];
}

export function mountNexusIntegradores(router: Router): void {
  router.get('/nexus/equipe/integradores', exigeEquipeNexus, exigeSocio, exigePortalLigado, rota('GET /nexus/equipe/integradores', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.query.arquivos !== undefined) {
      const arquivos = await arquivosDoPortal(String(req.query.arquivos));
      if (!arquivos) { res.status(404).json({ erro: 'nao_encontrado' }); return; }
      res.json({ arquivos });
      return;
    }
    const [parceiros, leads] = await Promise.all([lerParceiros(), lerLeads()]);
    // Falha ao contar não derruba a lista: docs_total e com_documentos vêm null.
    const contar = (linha: 'parceiro' | 'integrador', ids: string[]) => contarDocsDasEmpresas(linha, ids)
      .catch((e) => { logger.error('nexus-equipe', 'não consegui contar os documentos das empresas', e); return null; });
    const [docsParceiro, docsIntegrador] = await Promise.all([
      contar('parceiro', parceiros.map((p) => String(p.linha.id))),
      contar('integrador', leads.map((l) => String(l.id))),
    ]);
    res.json(juntarIntegradores({ parceiros, leads, docsParceiro, docsIntegrador, agora: Date.now() }));
  }));
}
