// As leituras REAIS do backup da pasta #CONTRATO (02/12/2026). Só leitura: cada função aqui chama uma leitura que o /gerador já usa
// (registro do alocador, ligações, planilha de gestão, cadastro e rótulos no Storage, documentos, dossiê, URLs assinadas) ou um SELECT.
// Nenhuma escrita, nenhum DELETE, nem `garantirBucketDocs` (ele pode criar ou ajustar o bucket). Nome e cidade vêm do mesmo banco que as
// outras rotas leem (`supabaseGerador`: `agendamentos` e `propostas`). Nada vai para log.
import { supabaseGerador } from '../../utils/supabaseGerador';
import { lerRegistrosDeCodigos } from './vendaSolarRegistro';
import { lerCardsPorIds, lerTodasLigacoes } from './vendaSolarHub';
import { lerRegistros, lerRegistrosDoGerador } from './gestaoClientesBanco';
import { lerCadastro } from './cadastroVenda';
import { lerRotulos } from './docsRotulos';
import { lerObraPrivada } from './jornadaObraBanco';
import { equipamentoFinal } from './equipamentoFinal';
import { lerDocsComVersao, assinarVarios } from './docsClienteBanco';
import { lerProposta, assinar, ARQUIVOS_SOLAR } from './dossieVenda';
import { equipamentoDaProposta } from './trelloVendaSolar';
import { COLUNAS_PROPOSTA as COLUNAS_DA_LINHA, type PropostaDaLinha } from './linhasGerador';
import { trelloReal } from './backupContratoTrelloDeps';
import { etiquetaDeLead } from '../agenda/origemEtiqueta';
import type { DepsBackup, PropostaBackup, ArquivoDossieBackup } from './backupContrato';

const LOTE = 150;
const COLUNAS_PROPOSTA = 'codigo, vendido, kwp, valor_vendido, forma_pagamento, cliente_cidade, cliente_uf, consultor_nome, qtd_placas, inversor, qtd_inversor, '
  + 'tab:dados->tab, item:dados->item, qtdInvDados:dados->>qtdInv';

const numero = (x: unknown): number | null => { const n = Number(x); return x !== null && x !== '' && Number.isFinite(n) ? n : null; };
const textoOuNull = (x: unknown): string | null => { const t = String(x ?? '').trim(); return t || null; };

export const depsReais: DepsBackup = {
  async registros() {
    // Só registro com assinatura válida: o `card` de um registro injetado não é confiável (a chave pública do banco escreve ali).
    return [...(await lerRegistrosDeCodigos()).validos.values()];
  },
  cards: (ids) => lerCardsPorIds(ids),
  ligacoes: () => lerTodasLigacoes(),
  gestaoCliente: (codigos) => lerRegistros(codigos),
  gestaoGerador: (cards) => lerRegistrosDoGerador(cards),

  async propostas(codigos) {
    const mapa = new Map<string, PropostaBackup>();
    for (let i = 0; i < codigos.length; i += LOTE) {
      const { data, error } = await supabaseGerador.from('propostas').select(COLUNAS_PROPOSTA).in('codigo', codigos.slice(i, i + LOTE));
      if (error) throw new Error(`propostas:${String((error as { code?: unknown }).code ?? 'desconhecido')}`);
      for (const r of (data ?? []) as unknown as Array<Record<string, unknown>>) {
        const codigo = String(r.codigo ?? '');
        if (!codigo) continue;
        const eq = equipamentoDaProposta({
          qtd_placas: numero(r.qtd_placas), inversor: textoOuNull(r.inversor), qtd_inversor: numero(r.qtd_inversor),
          dados: { tab: r.tab, item: r.item, qtdInv: r.qtdInvDados },
        });
        mapa.set(codigo, {
          codigo, vendido: !!r.vendido, kwp: numero(r.kwp), valor_vendido: numero(r.valor_vendido), forma_pagamento: textoOuNull(r.forma_pagamento),
          cliente_cidade: textoOuNull(r.cliente_cidade), cliente_uf: textoOuNull(r.cliente_uf), consultor_nome: textoOuNull(r.consultor_nome),
          qtd_placas: eq?.qtdPlacas ?? null, modelo_placa: textoOuNull(eq?.modeloPlaca), pot_placa_w: eq?.potPlaca ?? null,
          qtd_inversor: eq?.qtdInversor ?? null, inversor: textoOuNull(eq?.inversor),
        });
      }
    }
    return mapa;
  },

  async propostasLinha(codigos) {
    // O formato que `montarDerivada` lê (a mesma lista de colunas da linha do /gerador).
    const mapa = new Map<string, PropostaDaLinha>();
    for (let i = 0; i < codigos.length; i += LOTE) {
      const { data, error } = await supabaseGerador.from('propostas').select(COLUNAS_DA_LINHA).in('codigo', codigos.slice(i, i + LOTE));
      if (error) throw new Error(`propostas:${String((error as { code?: unknown }).code ?? 'desconhecido')}`);
      for (const p of (data ?? []) as unknown as PropostaDaLinha[]) if (p && p.codigo) mapa.set(p.codigo, p);
    }
    return mapa;
  },
  trello: trelloReal,
  async origens(ids) {
    // `created_by` e `src` do card, pela MESMA regra da etiqueta de origem do dashboard. Sem lista de consultores: um nome de consultor sai como
    // etiqueta própria (nunca "Solar Tráfego"), então não vira texto na coluna E.
    const mapa = new Map<number, string>();
    const unicos = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
    for (let i = 0; i < unicos.length; i += LOTE) {
      const { data, error } = await supabaseGerador.from('agendamentos').select('id, created_by, src').in('id', unicos.slice(i, i + LOTE));
      if (error) throw new Error('origens');
      for (const r of (data ?? []) as unknown as Array<{ id: number; created_by: unknown; src: unknown }>) mapa.set(r.id, etiquetaDeLead(r.created_by, r.src, new Set()));
    }
    return mapa;
  },

  cadastro: (card) => lerCadastro(card, 'vendasolar'),
  docs: async (card) => (await lerDocsComVersao('vendasolar', String(card))).reg,
  rotulos: (card) => lerRotulos('vendasolar', String(card)),
  /** O equipamento COMPRADO (só as linhas que vieram da Compra): UMA leitura do JSON da obra por cliente, nada é gravado. */
  async compra(card) {
    const p = await lerObraPrivada(card);
    if (!p || !p.compra.itens.length) return null;
    const ef = equipamentoFinal(p.compra.itens, null, p.compra.documentos, '', p.compra.compras);
    const modulos = ef.modulos.filter((l) => l.origem === 'compra');
    const inversores = ef.inversores.filter((l) => l.origem === 'compra');
    return modulos.length || inversores.length ? { modulos, inversores } : null;
  },

  async dossie(proposta) {
    const p = await lerProposta(proposta);
    if (!p) return [];
    const saida: ArquivoDossieBackup[] = [];
    for (const s of ARQUIVOS_SOLAR) {
      for (const a of p.dossie.arquivos[s.key] ?? []) {
        // `dados` da proposta é editável: só vale o caminho que começa pelo código DESTA proposta (mesma trava da ficha).
        if (typeof a.path !== 'string' || !a.path.startsWith(`${proposta}/`) || a.path.includes('..')) continue;
        saida.push({ slot: s.key, path: a.path, nome: textoOuNull(a.nome), tipo: String(a.tipo ?? ''), bytes: Number.isFinite(Number(a.bytes)) && Number(a.bytes) > 0 ? Number(a.bytes) : null, em: textoOuNull(a.em) });
      }
    }
    return saida;
  },

  assinarFichas: (caminhos, segundos) => assinarVarios(caminhos, segundos),
  assinarDossie: (path, segundos) => assinar(path, segundos),
};
