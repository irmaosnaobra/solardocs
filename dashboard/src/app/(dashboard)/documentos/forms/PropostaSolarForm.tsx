'use client';

import { useState, useEffect, useRef, useId, useMemo, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { MessageCircle, Link as LinkIcon, Download, RotateCcw, ScanLine, Pencil, AlertTriangle } from 'lucide-react';
import api from '@/services/api';
import { useDashboard } from '@/contexts/DashboardContext';
import { RESPIRO_EDICAO } from './BannerEdicao';
import { documentoSumiu, MSG_ARQUIVO_EXCLUIDO } from './useEdicaoDocumento';
import { prewarmPdf, sharePrewarmedPdf, type PdfAsset } from '@/services/downloadPdf';
import InfoHint from '@/components/InfoHint/InfoHint';
import AvisoNoCelular from '@/components/AvisoNoCelular/AvisoNoCelular';
import EtiquetaRastreado from '@/components/EtiquetaRastreado/EtiquetaRastreado';
import { fmtExpira } from '@/utils/aberturas';
import { Escolha, Escolhas } from '@/components/Escolha/Escolha';
import { useViaCep, type ViaCepAchado } from '@/hooks/useViaCep';
import { comporEndereco, enderecoLegado, maskCep, temPartesDoEndereco } from '@/utils/enderecoCliente';
import { chaveCliente } from '@/utils/chaveCliente';
import { cpfValido, cnpjValido, maskCpf, maskCnpj as maskCnpjDoc } from '@/utils/documento';
import { Home, Building2, Factory, Layers, Mountain, Car, Grid3x3, FileText, LineChart, BookOpen, Images, History } from 'lucide-react';
import styles from '../documentos.module.css';
import FinanciamentoCampos from '@/components/FinanciamentoCampos/FinanciamentoCampos';
import {
  baseFinanciamento, camposFinanciamentoEnvio, chavesFinanciamentoParaLimpar, carenciaDias, comCarenciaPadrao,
  dataSaoPauloIso, financiamentoNovo, normalizarFinanciamento, validadeDiasFin, type DadosFin,
} from '@/lib/propostaFinanciamento';

/** Hoje não muda sozinho enquanto a tela está aberta: não há o que assinar. */
const semAssinatura = () => () => {};
/** A parcela digitada é de um preço só: trocar de cliente ou começar outra proposta zera todas. */
function semParcelaManual<T extends Record<string, unknown>>(f: T): T {
  return Object.fromEntries(Object.entries(f).filter(([k]) => !k.startsWith('fin_parcela_manual_'))) as T;
}
import InversoresCampo, { type InversorLinha } from './InversoresCampo';
import GaleriaPortfolio, { type ImagemObra, type ImagemEmpresa, type BancoParceiro } from './GaleriaPortfolio';

interface GeneratedDoc { content: string; modelo_usado: string; cliente_nome: string; doc_id: string | null; codigo?: string | null; codigo_curto?: string | null; empresa_slug?: string | null; resumo_whatsapp?: string | null; link_expira_em?: string | null }

// Comprime imagem pra max 1200px largura, JPEG 0.82.
// Foto de celular típica (3-5MB) cai pra ~120-180kb.
async function compressImage(file: File, maxW = 1200, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const ratio = img.width > maxW ? maxW / img.width : 1;
        const w = Math.round(img.width * ratio);
        const h = Math.round(img.height * ratio);
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) { reject(new Error('canvas')); return; }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('img load'));
      img.src = String(e.target?.result || '');
    };
    reader.onerror = () => reject(new Error('reader'));
    reader.readAsDataURL(file);
  });
}

/** Ícone por tipo de telhado — a escolha entra pelos olhos antes da palavra. */
const ICONE_TELHADO: Record<string, React.ComponentType<{ size?: number; className?: string }>> = {
  'Cerâmico': Home,
  'Fibrocimento': Building2,
  'Metálico': Factory,
  'Cimento': Layers,
  'Laje': Grid3x3,
  'Solo': Mountain,
  'Carport': Car,
};

const TIPOS_TELHADO = ['Cerâmico', 'Fibrocimento', 'Metálico', 'Cimento', 'Laje', 'Solo', 'Carport'] as const;

// ── Proposta Completa + Banco (modelo 4) ──
// Ordem fixa: o servidor imprime os bancos nesta ordem.
const BANCOS_LOGOS = [
  { id: 'sicredi', nome: 'Sicredi' },
  { id: 'santander', nome: 'Santander' },
  { id: 'bv', nome: 'BV' },
  { id: 'bb', nome: 'Banco do Brasil' },
  { id: 'caixa', nome: 'Caixa' },
  { id: 'sicoob', nome: 'Sicoob' },
  { id: 'bradesco', nome: 'Bradesco' },
  { id: 'itau', nome: 'Itaú' },
  { id: 'solfacil', nome: 'Solfácil' },
  { id: 'solagora', nome: 'SolAgora' },
  { id: '77sol', nome: '77Sol' },
  { id: 'btg', nome: 'BTG Pactual' },
] as const;
type BancoId = (typeof BANCOS_LOGOS)[number]['id'];
const TODOS_BANCOS: BancoId[] = BANCOS_LOGOS.map(b => b.id);
const CARGO_PADRAO = 'Sócio administrador';

type TipoCliente = 'PF' | 'PJ';
type AssinaturaForm = {
  empresa: { razao_social: string; cnpj: string; representante: string; cargo: string };
  cliente: { tipo: TipoCliente; nome: string; documento: string; representante: string };
  local: string;
};
function assinaturaVazia(): AssinaturaForm {
  return {
    empresa: { razao_social: '', cnpj: '', representante: '', cargo: CARGO_PADRAO },
    cliente: { tipo: 'PF', nome: '', documento: '', representante: '' },
    local: '',
  };
}
const maskDocCliente = (tipo: TipoCliente, v: string) => (tipo === 'PJ' ? maskCnpjDoc(v) : maskCpf(v));

/** `bancos_logos` de fora (proposta salva, rascunho, cliente). Ausente (ou algo que não é lista)
 *  vale `quandoAusente`; `[]` explícito continua `[]`. Ids desconhecidos saem e a ordem é a fixa. */
function normalizarBancosLogos(v: unknown, quandoAusente: BancoId[]): BancoId[] {
  if (!Array.isArray(v)) return [...quandoAusente];
  return TODOS_BANCOS.filter(id => v.includes(id));
}

/** `assinatura` de fora. Subchave que falta vem de `base`; nada de objeto parcial na tela. */
function normalizarAssinatura(v: unknown, base: AssinaturaForm): AssinaturaForm {
  const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
  const o = obj(v), e = obj(o.empresa), c = obj(o.cliente);
  const s = (x: unknown, padrao: string) => (typeof x === 'string' ? x : padrao);
  const tipo: TipoCliente = c.tipo === 'PJ' ? 'PJ' : c.tipo === 'PF' ? 'PF' : base.cliente.tipo;
  return {
    empresa: {
      razao_social: s(e.razao_social, base.empresa.razao_social),
      cnpj: maskCnpjDoc(s(e.cnpj, base.empresa.cnpj)),
      representante: s(e.representante, base.empresa.representante),
      cargo: s(e.cargo, base.empresa.cargo),
    },
    cliente: {
      tipo,
      nome: s(c.nome, base.cliente.nome),
      documento: maskDocCliente(tipo, s(c.documento, base.cliente.documento)),
      representante: s(c.representante, base.cliente.representante),
    },
    local: s(o.local, base.local),
  };
}

/** PF ou PJ a partir do cadastro do cliente (`tipo`) ou, na falta, do tamanho do documento. */
function tipoDoCadastro(tipo: unknown, doc: unknown): TipoCliente | null {
  const t = String(tipo ?? '').trim().toUpperCase();
  if (t === 'PJ' || t.startsWith('JUR')) return 'PJ';
  if (t === 'PF' || t.startsWith('FIS') || t.startsWith('FÍS')) return 'PF';
  const n = String(doc ?? '').replace(/[^0-9A-Za-z]/g, '').length;
  return n === 14 ? 'PJ' : n === 11 ? 'PF' : null;
}

/** Chaves do cadastro do cliente (e da assinatura salva) que só alimentam a assinatura: nunca entram
 *  em `fields`, senão `cpf_cnpj` iria para o kit do vendedor e para a próxima proposta. */
const CHAVES_SO_DA_ASSINATURA = new Set<string>(['tipo', 'cpf_cnpj', 'assinatura', 'bancos_logos']);
/** Ao carregar um cliente, o Fio B (da concessionária) que está na tela não é trocado pelo da proposta antiga dele. */
const CHAVES_FIO_B = new Set<string>(['fio_b_mostrar', 'fio_b_tarifa', 'fio_b_simultaneidade_pct', 'fio_b_injetada_pct']);

/** Texto decimal digitado (com vírgula ou ponto) para número. "0,28" e "0.28" viram 0.28; "1.234,5"
 *  vira 1234.5. Nunca passa por <input type=number>: a vírgula do teclado zerava o campo. */
function decimalBR(v: unknown): number {
  const t = String(v ?? '').trim();
  if (!t) return 0;
  const norm = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  const n = Number(norm);
  return Number.isFinite(n) ? n : 0;
}
/** Fio B de fora (proposta salva traz número; rascunho traz texto). Vira o texto do campo, com vírgula. */
function fioBTexto(v: unknown, padrao: string): string {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v).replace('.', ',');
  if (typeof v === 'string') return v;
  return padrao;
}
/** Simultaneidade (% da geração usada na hora) de uma fonte de fora. Proposta, rascunho ou kit antigo só
 *  tem `fio_b_injetada_pct` (o que vai para a rede): a simultaneidade é 100 menos isso. 0 e 100 valem. */
function simultaneidadeDe(obj: Record<string, unknown> | null | undefined, padrao: string): string {
  const o = obj ?? {};
  const limita = (n: number) => String(Math.min(100, Math.max(0, Math.round(n))));
  const num = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? decimalBR(v) : null);
  const sim = num(o.fio_b_simultaneidade_pct);
  if (sim !== null) return limita(sim);
  const inj = num(o.fio_b_injetada_pct);
  if (inj !== null) return limita(100 - inj);
  return padrao;
}
/** Só dígitos, vírgula e ponto. */
const soDecimal = (v: string) => v.replace(/[^\d.,]/g, '').slice(0, 8);

/** `mostrar_dados_bancarios`: só booleano de verdade vale; ausente cai no padrão dado (desligado). */
const boolOu = (v: unknown, padrao: boolean) => (typeof v === 'boolean' ? v : padrao);

const initialFields = {
  paleta: 'solar' as string, // 'solar'|'oceano'|... | 'custom' | 'empresa'
  paleta_c1: '', // cor escolhida no color picker (hex) quando paleta==='custom'
  // Rodapé da proposta. Os três vêm FIXOS do cadastro da empresa (preenchidos
  // ao abrir o form) e o consultor pode editar por proposta ou desmarcar pra a
  // linha não sair no documento. Não entram em CLIENTE_ONLY no backend, então
  // seguem no kit do vendedor: o que ele ajustou volta na próxima proposta.
  mostrar_vendedor_nome: true,
  mostrar_vendedor_contato: true,
  mostrar_cnpj: true,
  vendedor_nome: '',
  vendedor_whatsapp: '',
  empresa_cnpj: '',
  cidade: '',
  uf: '',
  // Endereço completo do cliente (opcional). As partes ficam aqui; `endereco` é o
  // texto composto que a proposta imprime (ou o texto antigo do cadastro/da conta).
  cep: '',
  logradouro: '',
  numero: '',
  complemento: '',
  bairro: '',
  endereco: '',
  consumo_kwh: '',
  qtd_modulos: '',
  area_m2: '',
  marca_modulo: '',
  potencia_modulo: '',
  // Os 4 campos soltos abaixo seguem existindo só por compatibilidade: no envio
  // eles saem preenchidos com a PRIMEIRA linha de `inversores`. A tela edita a lista.
  qtd_inversores: '1',
  marca_inversor: '',
  potencia_inversor: '',
  // Um inversor por linha (marcas/potências diferentes). Strings como digitadas.
  inversores: [{ qtd: '1', marca: '', potencia: '', garantia: '5' }] as InversorLinha[],
  // Conteúdo do modelo 4 (Completo). Não entram em CLIENTE_ONLY no backend: voltam
  // sozinhos nas próximas propostas pelo kit. `path` é o que o servidor guarda; a
  // `url` é só a miniatura (o servidor assina de novo na geração).
  fotos_obras: [] as ImagemObra[],
  empresas_atendidas: [] as ImagemEmpresa[],
  bancos_parceiros: [] as BancoParceiro[],
  // Proposta Completa + Banco (modelo 4). Bancos que financiam (ids fixos, os 8
  // marcados), dados bancários da empresa e bloco de assinaturas.
  bancos_logos: [...TODOS_BANCOS] as BancoId[],
  mostrar_dados_bancarios: false, // opção: só liga quando a proposta assinada vai ao banco do cliente
  // Fio B (só Completa + Banco), desligado por padrão. Texto como digitado; vira número no envio.
  fio_b_mostrar: false,
  fio_b_tarifa: '',
  fio_b_simultaneidade_pct: '30',
  assinatura: assinaturaVazia() as AssinaturaForm,
  // Bateria (opcional) — só aparece na proposta se a marca estiver preenchida.
  // Padrão render-if-filled, mesmo idioma das garantias extras (nada é persistido
  // como "tem bateria": deriva de marca preenchida → propostas antigas intactas).
  bateria_marca: '',
  // Quantidade de baterias. Pedido da GSI em 19/08/2026 — o campo NAO existia, nem
  // aqui nem no template, entao "a quantidade nao aparece no PDF" nunca foi bug de
  // renderizacao. Vazio ou 1 sai igual ao que ja' saia; de 2 pra cima vira "2× BYD".
  bateria_qtd: '',
  bateria_capacidade_kwh: '',
  bateria_potencia_kw: '',
  bateria_ciclos: '',
  bateria_garantia_anos: '',
  tipo_telhado: '' as '' | typeof TIPOS_TELHADO[number],
  // Geração média mensal (kWh). Pré-preenchida com estimativa (kWp × HSP × 365 × 0.80 / 12)
  // quando o consultor preenche kWp + UF. Editável — o que vier daqui vale, e o
  // gráfico aplica a sazonalidade da região por cima preservando essa média.
  geracao_media_kwh: '',
  // HSP (horas de sol pleno): vazio = usa o padrão da região; preenchido = override.
  hsp: '',
  investimento: '',
  preco_avista: '',
  foto_telhado_b64: '', // dataURL JPEG comprimido
  // Campos editáveis (defaults aplicados no servidor se vierem vazios).
  // tarifa_kwh: deixar vazio = usa default do estado. Preencher = override por proposta.
  tarifa_kwh: '',
  taxa_minima: '90',
  // Iluminação pública (CIP/COSIP) em R$/mês: taxa da prefeitura na conta de luz.
  // Do cliente, não do kit. Vazio = não aparece na proposta.
  iluminacao_publica: '',
  prazo_instalacao_dias: '45',
  // Validade da proposta em dias corridos. Vazio = 7 (default do servidor).
  // Vai no kit do vendedor, então a escolha se repete nas próximas propostas.
  validade_dias: '7',
  garantia_paineis: '25',
  garantia_inversor: '5',
  garantia_estrutura: '10',
  garantia_instalacao: '1',
  garantia_instalacao_unidade: 'anos', // 'anos' | 'meses' — mão de obra às vezes é 6 meses
  inflacao_aa: '6',
  taxa_minima_inflacao_aa: '6',
  // Formas de pagamento — consultor escolhe o que aparece para o cliente.
  // Padrão 2026-05-21: vista + cartão 10x + fin 48x/60x fixos. 36x opcional.
  // Entrada livre (valor + modo de quitação do restante) é off por padrão.
  pag_vista: true,
  pag_cartao: true,
  // Cartão de crédito: 1x a 21x. Defaults marcados: 6x, 12x, 18x, 21x.
  // Taxas padrão: My Gateway, Elo, repassando ao cliente (11/11/2026); editáveis pelo consultor por proposta.
  pag_cartao_1: false,
  pag_cartao_2: false,
  pag_cartao_3: false,
  pag_cartao_4: false,
  pag_cartao_5: false,
  pag_cartao_6: true,
  pag_cartao_7: false,
  pag_cartao_8: false,
  pag_cartao_9: false,
  pag_cartao_10: false,
  pag_cartao_11: false,
  pag_cartao_12: true,
  pag_cartao_13: false,
  pag_cartao_14: false,
  pag_cartao_15: false,
  pag_cartao_16: false,
  pag_cartao_17: false,
  pag_cartao_18: true,
  pag_cartao_19: false,
  pag_cartao_20: false,
  pag_cartao_21: true,
  // Vírgula, não ponto: quem lê a tela é brasileiro, e "10.13" numa linha de
  // taxa se lê como dez mil. Os dois leitores da API (templateService) já
  // normalizam vírgula antes do parseFloat, e o parseTaxa daqui também.
  taxa_cartao_1: '3,99',
  taxa_cartao_2: '6,57',
  taxa_cartao_3: '7,24',
  taxa_cartao_4: '7,86',
  taxa_cartao_5: '8,50',
  taxa_cartao_6: '9,13',
  taxa_cartao_7: '10,25',
  taxa_cartao_8: '11,01',
  taxa_cartao_9: '11,72',
  taxa_cartao_10: '12,44',
  taxa_cartao_11: '13,23',
  taxa_cartao_12: '13,65',
  taxa_cartao_13: '14,80',
  taxa_cartao_14: '15,43',
  taxa_cartao_15: '16,39',
  taxa_cartao_16: '17,24',
  taxa_cartao_17: '18,05',
  taxa_cartao_18: '18,98',
  taxa_cartao_19: '20,31',
  taxa_cartao_20: '21,81',
  taxa_cartao_21: '23,17',
  pag_fin: true,
  // Financiamento: botões de 12x a 96x mais "Outro prazo" até 120x. Default marcados: 36x e 48x.
  // Taxa mensal editável (default 2,2% a.m. — Price com carência em dias, padrão 90).
  // Campos novos: fin_carencia_dias, fin_primeira_parcela (aaaa-mm-dd; vazio = base + carência), fin_prazo_livre,
  // fin_parcela_manual_N (parcela digitada) e taxa_fin_livre. Proposta salva sem `fin_carencia_dias` é do jeito antigo.
  fin_carencia_dias: '90',
  fin_primeira_parcela: '',
  fin_prazo_livre: '',
  taxa_fin_livre: '2,20',
  pag_fin_12: false,
  pag_fin_24: false,
  pag_fin_96: false,
  taxa_fin_12: '2,20',
  taxa_fin_24: '2,20',
  taxa_fin_96: '2,20',
  pag_fin_36: true,
  pag_fin_48: true,
  pag_fin_60: false,
  pag_fin_72: false,
  pag_fin_84: false,
  taxa_fin_36: '2,20',
  taxa_fin_48: '2,20',
  taxa_fin_60: '2,20',
  taxa_fin_72: '2,20',
  taxa_fin_84: '2,20',
  pag_entrada: false,
  entrada_valor: '',
  entrada_modo: 'dias' as 'contrato' | 'dias' | 'entrega' | 'montagem' | 'liberacao',
  entrada_dias: '30',
  pag_custom: '',
};

/** Lista de inversores a partir de dados de fora (proposta salva, cliente, kit, rascunho).
 *  Tem `inversores` (array não vazio de objetos): usa. Senão, UMA linha dos 4 campos
 *  soltos (proposta antiga), com os padrões do formulário quando faltar. */
function normalizarInversores(obj: Record<string, unknown> | null | undefined): InversorLinha[] {
  const o = obj ?? {};
  const padrao = initialFields.inversores[0];
  const txt = (v: unknown, def: string) => (v === undefined || v === null ? def : String(v));
  if (Array.isArray(o.inversores)) {
    const objs = o.inversores.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
    if (objs.length > 0) {
      return objs.map(v => ({
        qtd: String(v.qtd ?? ''),
        marca: String(v.marca ?? ''),
        potencia: String(v.potencia ?? ''),
        garantia: String(v.garantia ?? ''),
      }));
    }
  }
  return [{
    qtd: txt(o.qtd_inversores, padrao.qtd),
    marca: txt(o.marca_inversor, padrao.marca),
    potencia: txt(o.potencia_inversor, padrao.potencia),
    garantia: txt(o.garantia_inversor, padrao.garantia),
  }];
}

const LIMITE_FOTOS_OBRAS = 12;
// A etiqueta "Novo" do cartão Completa + Banco vale até esta data (inclusive, horário de Brasília).
const SELO_NOVO_ATE = '2026-12-05T23:59:59-03:00';
const seloNovoAtivo = () => Date.now() <= new Date(SELO_NOVO_ATE).getTime();
// A etiqueta "Novo" dos cartões Moderno e Moderno com capa (refeitos em A4 em 18/11/2026) vale até esta data, 30 dias depois.
const SELO_NOVO_MODERNO_ATE = '2026-12-18T23:59:59-03:00';
const seloNovoModernoAtivo = () => Date.now() <= new Date(SELO_NOVO_MODERNO_ATE).getTime();
const LIMITE_EMPRESAS = 12;
const LIMITE_BANCOS = 8;
const CHAVES_PORTFOLIO = ['fotos_obras', 'empresas_atendidas', 'bancos_parceiros'] as const;

/** Imagens do modelo Completo a partir de dados de fora (proposta salva, cliente, kit, rascunho).
 *  Aceita só objetos com strings, corta nos limites e descarta o que não serve: obra/empresa sem
 *  `path` (a `url` é opcional); banco sem `nome` e sem `path`. Sempre devolve os 3 arrays, nunca `undefined`.
 *  Quando a fonte não traz um dos arrays, vale o de `atual` (se houver), senão vazio. */
function normalizarPortfolio(
  obj: Record<string, unknown> | null | undefined,
  atual?: { fotos_obras?: ImagemObra[]; empresas_atendidas?: ImagemEmpresa[]; bancos_parceiros?: BancoParceiro[] },
): { fotos_obras: ImagemObra[]; empresas_atendidas: ImagemEmpresa[]; bancos_parceiros: BancoParceiro[] } {
  const o = obj ?? {};
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
  const objetos = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)) : [];

  const comImagem = (chave: 'legenda' | 'nome', limite: number) => (v: unknown) => {
    const out: Array<{ path: string; url?: string; legenda?: string; nome?: string }> = [];
    for (const x of objetos(v)) {
      // Só o `path` é obrigatório: o servidor guarda item sem `url` quando a assinatura falha.
      // A miniatura mostra "Indisponível" e o item segue no envio.
      const path = str(x.path), url = str(x.url);
      if (!path) continue;
      const texto = typeof x[chave] === 'string' ? (x[chave] as string) : undefined;
      out.push({ path, ...(url ? { url } : {}), ...(texto !== undefined ? { [chave]: texto } : {}) });
      if (out.length >= limite) break;
    }
    return out;
  };

  const fotos = Array.isArray(o.fotos_obras)
    ? (comImagem('legenda', LIMITE_FOTOS_OBRAS)(o.fotos_obras) as ImagemObra[])
    : [...(atual?.fotos_obras ?? [])];
  const empresas = Array.isArray(o.empresas_atendidas)
    ? (comImagem('nome', LIMITE_EMPRESAS)(o.empresas_atendidas) as ImagemEmpresa[])
    : [...(atual?.empresas_atendidas ?? [])];
  let bancos: BancoParceiro[];
  if (Array.isArray(o.bancos_parceiros)) {
    bancos = [];
    for (const x of objetos(o.bancos_parceiros)) {
      const nome = str(x.nome), path = str(x.path), url = str(x.url);
      if (!nome && !path) continue;
      bancos.push({ nome: nome ?? '', ...(path ? { path } : {}), ...(url ? { url } : {}) });
      if (bancos.length >= LIMITE_BANCOS) break;
    }
  } else {
    bancos = [...(atual?.bancos_parceiros ?? [])];
  }
  return { fotos_obras: fotos, empresas_atendidas: empresas, bancos_parceiros: bancos };
}

/** A fonte traz algum dado de inversor? Sem isso, não se mexe no que já está na tela. */
function temDadoInversor(obj: Record<string, unknown> | null | undefined): boolean {
  if (!obj) return false;
  if (Array.isArray(obj.inversores) && obj.inversores.some(x => !!x && typeof x === 'object')) return true;
  return ['qtd_inversores', 'marca_inversor', 'potencia_inversor', 'garantia_inversor'].some(k => obj[k] !== undefined && obj[k] !== null);
}

/** Garantia do inversor que vai no envio: campo apagado, 0 ou sem número sai 5 anos.
 *  Fica no formulário, e não no fallback da api, para não mudar proposta antiga. */
const GARANTIA_INVERSOR_PADRAO = '5';
function garantiaInversorEnvio(v: unknown): string {
  const g = String(v ?? '').trim();
  return parseInt(g, 10) > 0 ? g : GARANTIA_INVERSOR_PADRAO;
}

/** Lista pronta pro envio: strings aparadas, sem linha com marca E potência vazias,
 *  mas sempre com pelo menos uma. */
function limparInversores(linhas: InversorLinha[]): InversorLinha[] {
  const aparadas = (linhas ?? []).map(l => ({
    qtd: String(l?.qtd ?? '').trim(),
    marca: String(l?.marca ?? '').trim(),
    potencia: String(l?.potencia ?? '').trim(),
    garantia: garantiaInversorEnvio(l?.garantia),
  }));
  const uteis = aparadas.filter(l => l.marca !== '' || l.potencia !== '');
  if (uteis.length > 0) return uteis;
  return [aparadas[0] ?? { ...initialFields.inversores[0] }];
}

// Rótulo do marco que o integrador escolhe pra quitação do saldo.
const ENTRADA_MODO_LABEL: Record<'contrato' | 'dias' | 'entrega' | 'montagem' | 'liberacao', string> = {
  contrato:  'No ato do contrato',
  dias:      'Em X dias',
  entrega:   'Na entrega do material',
  montagem:  'Na montagem do sistema',
  liberacao: 'Na liberação do sistema',
};

// "Uberlândia/MG" / "Uberlândia, MG" / "Uberlandia - MG" → { cidade, uf }.
// Aceita também só cidade (sem UF) — backend cai pro default SP.
function parseCidadeUf(input: string): { cidade: string; uf: string } {
  const raw = input.trim();
  if (!raw) return { cidade: '', uf: '' };
  const m = raw.match(/^(.+?)[\s,/\-]+([A-Za-z]{2})$/);
  if (m) return { cidade: m[1].trim(), uf: m[2].toUpperCase() };
  return { cidade: raw, uf: '' };
}

// ── Máscaras de número (pontuação automática pt-BR) ──────────────────
const soDigitos = (s: string) => String(s ?? '').replace(/\D/g, '');
// Moeda estilo centavos: digita 1025050 → "10.250,50"; 100 → "1,00".
function maskMoeda(raw: string): string {
  const d = soDigitos(raw);
  if (!d) return '';
  const n = parseInt(d, 10);
  return `${Math.floor(n / 100).toLocaleString('pt-BR')},${String(n % 100).padStart(2, '0')}`;
}
// Inteiro com separador de milhar: 20000 → "20.000"; 1000 → "1.000".
function maskMilhar(raw: string): string {
  const d = soDigitos(raw);
  if (!d) return '';
  return parseInt(d, 10).toLocaleString('pt-BR');
}
// Parser robusto: "10.250,50" → 10250.5; "20.000" → 20000. Tira R$/espaço/milhar.
function parseBRL(v: string): number {
  return parseFloat(String(v ?? '').replace(/[R$\s.]/g, '').replace(',', '.')) || 0;
}
// Telefone BR enquanto digita: 17996243536 → "(17) 99624-3536". O DDI só cai
// fora quando o número já está completo (senão apagaria o "55" de quem digita
// devagar). O backend limpa pra dígitos de novo — isso aqui é só leitura.
function maskTel(raw: string): string {
  const d = soDigitos(raw).replace(/^55(?=\d{10,11}$)/, '').slice(0, 11);
  if (!d) return '';
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}
// CNPJ: 12345678000190 → "12.345.678/0001-90". Aceita o CNPJ novo, com letras nas 12 primeiras posições.
function maskCnpj(raw: string): string {
  return maskCnpjDoc(raw);
}

export default function PropostaSolarPage() {
  const [clienteNome, setClienteNome] = useState('');
  const [cidadeUf, setCidadeUf] = useState('');
  const [fields, setFields] = useState(initialFields);
  // Dia em que a proposta salva foi criada (só editando um ?doc=). Entra na data base do financiamento.
  const [criadoEm, setCriadoEm] = useState<string | null>(null);
  // Modelo da proposta: 4 = "Completa + Banco" (padrão de toda proposta nova) · 1 = "1 Página"
  // · 2 = "Moderno" (completo)
  // · 3 = o MESMO Moderno com uma folha de rosto na frente (pedido do Eduardo
  // Boso, 21/08/2026: "falta uma capa na proposta"). O 3 nao muda o 2 — quem
  // ja' manda o Moderno continua mandando exatamente o mesmo PDF.
  // · 5 = "Moderno clássico": o Moderno de antes de 18/11/2026 (página contínua, sem capa), que
  // clientes pediram de volta. Mesmas contas do 2; não herda nenhuma regra do 4.
  // Proposta nova abre sempre no 4. Só o rascunho (que guarda o modelo) e a edição de proposta
  // antiga (que traz o modelo dela) mudam isso.
  const [modelo, setModelo] = useState<1 | 2 | 3 | 4 | 5>(4);
  const [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState<GeneratedDoc | null>(null);
  // Corrigindo uma proposta JÁ emitida: volta pro form com tudo preenchido e o
  // submit reemite o mesmo documento (mesmo link, mesmo número) em vez de criar outro.
  const [editando, setEditando] = useState(false);
  // Editar não gasta cota, então em plano com limite o nome do cliente fica travado
  // durante a edição (o servidor também recusa, com 409). Ilimitado e admin trocam.
  const { user: usuarioLogado } = useDashboard();
  const podeTrocarCliente = !!usuarioLogado && (usuarioLogado.is_admin === true || usuarioLogado.plano === 'ilimitado');
  const travaNome = editando && !podeTrocarCliente;
  const [error, setError] = useState('');
  // Recusa do servidor ligada ao Fio B (ex.: custo do Fio B zera a economia), mostrada junto do campo.
  const [erroFioB, setErroFioB] = useState('');
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [copyMsg, setCopyMsg] = useState('');
  // Validação inline: quais campos obrigatórios estão faltando (pra marcar de vermelho).
  const [faltando, setFaltando] = useState<Set<string>>(new Set());
  // PDF pré-aquecido pro compartilhamento nativo do iOS (ver downloadPdf.ts).
  const [pdfAsset, setPdfAsset] = useState<PdfAsset | null>(null);
  const [pdfWarming, setPdfWarming] = useState(false);
  // Reemitir mantém o doc_id, então o pré-aquecimento não reagiria sozinho e o botão
  // mandaria o PDF de antes da correção. Esse contador força buscar o PDF novo.
  const [pdfVersion, setPdfVersion] = useState(0);

  // ?doc=<id> — veio do botão "Editar" do /histórico: abre a proposta salva já em
  // modo edição, em vez de um formulário em branco.
  const router = useRouter();
  const searchParams = useSearchParams();
  const docParam = searchParams.get('doc');
  // Data base do financiamento (aaaa-mm-dd): UMA só, a mesma função do servidor. Proposta nova = hoje; reedição = o dia
  // em que foi criada, se a validade não venceu. Vazia até a tela montar (o dia depende do fuso do aparelho).
  const hojeFin = useSyncExternalStore(semAssinatura, () => dataSaoPauloIso(new Date()), () => '');
  const baseFin = hojeFin
    ? baseFinanciamento(docParam ? criadoEm : null, validadeDiasFin(fields as unknown as DadosFin), new Date())
    : '';
  const docCarregado = useRef(false);
  const [carregandoDoc, setCarregandoDoc] = useState(false);

  // Cor de marca da empresa (cadastrada em Empresa) — habilita a paleta
  // "Cores da empresa". Só o swatch/enable usa isso no front; a geração lê
  // company.cor_marca direto no backend.
  const [, setCorEmpresa] = useState('');   // cor principal (cor_marca)
  const [, setCorSec] = useState('');           // cor de destaque (cor_secundaria)
  // O que o cadastro diz — vira o valor fixo dos três campos do rodapé e fica
  // guardado pro botão "usar o do cadastro" de cada um.
  const [padraoEmpresa, setPadraoEmpresa] = useState({ vendedor: '', whatsapp: '', cnpj: '' });
  // Cadastro da empresa para a Completa + Banco: padrões da assinatura, fotos de obras
  // e se há dados bancários cadastrados. `null` até a empresa chegar.
  const [empresaDef, setEmpresaDef] = useState<{
    razao: string; cnpj: string; representante: string; cidade: string; fotos: ImagemObra[]; temBanco: boolean;
  } | null>(null);
  useEffect(() => {
    api.get('/company').then(({ data }) => {
      const c = (data?.company || {}) as Record<string, string>;
      const bruto = (data?.company || {}) as Record<string, unknown>;
      const bancario = bruto.dados_bancarios && typeof bruto.dados_bancarios === 'object' ? (bruto.dados_bancarios as Record<string, unknown>) : null;
      setEmpresaDef({
        razao: String(c.nome || '').trim(),
        cnpj: maskCnpj(String(c.cnpj || '')),
        representante: String(c.socio_adm || '').trim(),
        cidade: String(c.cidade || '').trim(),
        fotos: normalizarPortfolio({ fotos_obras: bruto.fotos_obras }).fotos_obras,
        temBanco: !!bancario && ['banco', 'agencia', 'conta', 'titular', 'pix'].some(k => typeof bancario[k] === 'string' && (bancario[k] as string).trim() !== ''),
      });
      setCorEmpresa(String(c.cor_marca || ''));
      setCorSec(String(c.cor_secundaria || ''));
      const pad = {
        vendedor: String(c.socio_adm || c.nome_fantasia || c.nome || '').trim(),
        whatsapp: maskTel(String(c.whatsapp || '')),
        cnpj: maskCnpj(String(c.cnpj || '')),
      };
      setPadraoEmpresa(pad);
      // Só preenche o que está VAZIO. Vale nas duas ordens de chegada: se a
      // proposta salva (?doc=) carregar depois, o spread dela sobrescreve; se
      // carregar antes, o `||` respeita o que ela gravou. Proposta antiga não
      // tem esses campos — aí o form mostra o mesmo que o PDF já imprime, em
      // vez de três caixas vazias.
      setFields(f => ({
        ...f,
        vendedor_nome:     f.vendedor_nome     || pad.vendedor,
        vendedor_whatsapp: f.vendedor_whatsapp || pad.whatsapp,
        empresa_cnpj:      f.empresa_cnpj      || pad.cnpj,
      }));
    }).catch(() => {});
  }, []);
  // ── Autosave (item 1): rascunho em localStorage, debounce 600ms. Um erro de
  // rede/timeout não apaga mais os ~40 campos. Restaura ao montar, limpa no sucesso.
  const DRAFT_KEY = 'proposta-solar-draft-v1';
  const draftLoaded = useRef(false);
  const temRascunho = useRef(false);           // havia rascunho neste aparelho?
  // A quantidade de módulos foi escrita por uma PESSOA (digitada, restaurada de
  // rascunho, do histórico do cliente ou de um doc em edição)? Só então a sugestão
  // automática cala a boca. Sem esta distinção, o "já tem valor" incluía o valor
  // que a própria sugestão acabou de escrever — ver o useEffect lá embaixo.
  const qtdModulosManual = useRef(false);
  // Mesma ideia pra metragem do telhado: 2,5 m² por módulo é chute de catálogo,
  // e quem subiu no telhado tem o número de verdade. Escreveu, é dele.
  const areaManual = useRef(false);
  // Campos que a PESSOA mexeu nesta sessão do formulário. Preenchimento
  // automático que chega depois (kit do vendedor, que vem por rede) não escreve
  // por cima deles. Regra da casa: o que o cliente coloca, fica.
  const camposTocados = useRef(new Set<string>());
  // O nome do cliente na assinatura foi mexido à mão (ou veio de uma proposta salva com
  // outro nome)? Só então ele deixa de acompanhar o "Nome do cliente".
  const nomeAssManual = useRef(false);
  // Espelho do "Nome do cliente" para funções que não podem depender do estado (carregarCliente).
  const clienteNomeRef = useRef('');
  // Editando uma proposta modelo 4 antiga, emitida SEM assinatura: o bloco fica opcional
  // (só valida e só envia se a pessoa preencher algo). Proposta nova sempre exige.
  const assinaturaOpcional = useRef(false);
  const [clientesHist, setClientesHist] = useState<string[]>([]); // clientes com histórico

  // Restaura rascunho ao montar (1x). Abrindo pra editar um doc salvo (?doc=), o
  // rascunho de outra proposta não pode entrar por cima — nem ser sobrescrito por
  // esta edição (o autosave abaixo só liga quando draftLoaded vira true).
  useEffect(() => {
    if (docParam || draftLoaded.current) return;
    draftLoaded.current = true;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      temRascunho.current = true;
      const d = JSON.parse(raw);
      if (d.clienteNome) setClienteNome(d.clienteNome);
      // O modelo que a pessoa escolheu no rascunho continua.
      if (d.modelo === 1 || d.modelo === 2 || d.modelo === 3 || d.modelo === 4 || d.modelo === 5) setModelo(d.modelo);
      if (d.cidadeUf) setCidadeUf(d.cidadeUf);
      if (d.fields) {
        // Rascunho antigo não tem os campos da Completa + Banco: valem os padrões de agora.
        const ass = normalizarAssinatura(d.fields.assinatura, assinaturaVazia());
        nomeAssManual.current = !!ass.cliente.nome && chaveCliente(ass.cliente.nome) !== chaveCliente(d.clienteNome);
        setFields(f => ({
          ...f, ...d.fields,
          inversores: temDadoInversor(d.fields) ? normalizarInversores(d.fields) : f.inversores,
          ...normalizarPortfolio(d.fields, f),
          bancos_logos: normalizarBancosLogos(d.fields.bancos_logos, f.bancos_logos),
          mostrar_dados_bancarios: boolOu(d.fields.mostrar_dados_bancarios, f.mostrar_dados_bancarios),
          fio_b_mostrar: boolOu(d.fields.fio_b_mostrar, f.fio_b_mostrar),
          fio_b_tarifa: fioBTexto(d.fields.fio_b_tarifa, f.fio_b_tarifa),
          fio_b_simultaneidade_pct: simultaneidadeDe(d.fields, f.fio_b_simultaneidade_pct),
          assinatura: normalizarAssinatura(d.fields.assinatura, f.assinatura),
          // A data do rascunho é de outro dia: descarta e recalcula da carência e da base de hoje.
          fin_primeira_parcela: '',
        }));
      }
      // Rascunho já tinha quantidade: era escolha da pessoa, a sugestão não mexe.
      if (d.fields?.qtd_modulos) qtdModulosManual.current = true;
      if (d.fields?.area_m2) areaManual.current = true;
    } catch { /* rascunho corrompido — ignora */ }
    // Roda de novo quando o ?doc= sai da URL ("Nova proposta" depois de uma edição):
    // é o que religa o autosave, que fica desligado durante a edição.
  }, [docParam]);

  // Salva o rascunho (debounce). Só depois do load inicial pra não sobrescrever.
  useEffect(() => {
    if (!draftLoaded.current) return;
    const t = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ clienteNome, cidadeUf, fields, modelo }));
      } catch { /* quota/privado — ignora */ }
    }, 600);
    return () => clearTimeout(t);
  }, [clienteNome, cidadeUf, fields, modelo]);

  function limparRascunho() {
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignora */ }
  }

  // ── Marcas recentes (item 2): lembra as últimas marcas de módulo/inversor
  // digitadas, pra autocompletar via <datalist> (não redigitar toda proposta).
  const MARCAS_MOD_KEY = 'proposta-marcas-modulo';
  const MARCAS_INV_KEY = 'proposta-marcas-inversor';
  const MARCAS_BAT_KEY = 'proposta-marcas-bateria';
  function lerMarcas(key: string): string[] {
    try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; }
  }
  function salvarMarca(key: string, valor: string) {
    const v = valor.trim();
    if (!v) return;
    try {
      const atuais = lerMarcas(key).filter(m => m.toLowerCase() !== v.toLowerCase());
      localStorage.setItem(key, JSON.stringify([v, ...atuais].slice(0, 8)));
    } catch { /* ignora */ }
  }
  const [marcasMod, setMarcasMod] = useState<string[]>([]);
  // Marcas de inversor vêm de três lugares: as das propostas do usuário (prefill, pode
  // não existir ainda na api), as lembradas neste aparelho e as adicionadas agora.
  const [marcasInvSalvas, setMarcasInv] = useState<string[]>([]);
  const [marcasInvPrefill, setMarcasInvPrefill] = useState<string[]>([]);
  const [marcasInvSessao, setMarcasInvSessao] = useState<string[]>([]);
  const marcasInv = useMemo(() => {
    const vistos = new Set<string>();
    const out: string[] = [];
    for (const m of [...marcasInvSessao, ...marcasInvSalvas, ...marcasInvPrefill]) {
      const nome = String(m ?? '').trim();
      const k = nome.toLowerCase();
      if (!nome || vistos.has(k)) continue;
      vistos.add(k);
      out.push(nome);
    }
    return out;
  }, [marcasInvSalvas, marcasInvPrefill, marcasInvSessao]);
  function adicionarMarcaInversor(nome: string) {
    const v = nome.trim();
    if (!v) return;
    salvarMarca(MARCAS_INV_KEY, v);
    setMarcasInv(lerMarcas(MARCAS_INV_KEY));
    setMarcasInvSessao(p => (p.some(m => m.toLowerCase() === v.toLowerCase()) ? p : [v, ...p]));
  }
  const [marcasBat, setMarcasBat] = useState<string[]>([]);
  useEffect(() => { setMarcasMod(lerMarcas(MARCAS_MOD_KEY)); setMarcasInv(lerMarcas(MARCAS_INV_KEY)); setMarcasBat(lerMarcas(MARCAS_BAT_KEY)); }, []);

  // ── Auto-preenchimento (servidor) ──
  // Kit do vendedor (marcas/garantias/taxas/paleta da última proposta) pré-preenche
  // todo doc novo — só quando NÃO há rascunho local (o rascunho já traz o kit).
  // Também carrega a lista de clientes com histórico pro seletor.
  useEffect(() => {
    api.get('/documents/proposta-prefill').then(({ data }) => {
      setClientesHist(Array.isArray(data?.clientes) ? data.clientes : []);
      // Campo novo da api: enquanto ela não devolve, fica vazio sem quebrar.
      setMarcasInvPrefill(Array.isArray(data?.marcas_inversor) ? data.marcas_inversor.filter((m: unknown) => typeof m === 'string') : []);
      // Editando um doc salvo, o kit não entra: os dois chegam por rede e o kit
      // poderia aterrissar depois, trocando as marcas/taxas daquela proposta.
      if (!docParam && !temRascunho.current && data?.kit && Object.keys(data.kit).length) {
        // O kit chega pela REDE, então corre contra os dedos de quem já começou a
        // preencher. Campo que a pessoa tocou não é sobrescrito — ela veria o
        // próprio texto sumir sozinho meio segundo depois de escrever.
        setFields(f => {
          const merged: Record<string, unknown> = { ...f };
          for (const [k, v] of Object.entries(data.kit as Record<string, unknown>)) {
            if (k === 'inversores' || (CHAVES_PORTFOLIO as readonly string[]).includes(k)) continue; // vêm normalizados logo abaixo
            // A assinatura traz nome e CPF do cliente da última proposta: nunca entra numa proposta
            // nova (os padrões vêm da empresa). Os bancos que financiam começam sempre com os 8.
            if (CHAVES_SO_DA_ASSINATURA.has(k)) continue;
            // Cada proposta decide se leva os dados bancários: o kit nunca carrega esse campo.
            if (k === 'mostrar_dados_bancarios') continue;
            // Fio B é da empresa/concessionária, não do cliente: o kit pode levar.
            if (k === 'fio_b_mostrar') { if (typeof v === 'boolean' && !camposTocados.current.has(k)) merged[k] = v; continue; }
            if (k === 'fio_b_tarifa') {
              if ((typeof v === 'number' || typeof v === 'string') && !camposTocados.current.has(k)) merged[k] = fioBTexto(v, '');
              continue;
            }
            // Kit antigo só tem `fio_b_injetada_pct`: vira simultaneidade logo depois do laço.
            if (k === 'fio_b_simultaneidade_pct' || k === 'fio_b_injetada_pct') continue;
            if (!camposTocados.current.has(k)) merged[k] = v;
          }
          const kitFio = data.kit as Record<string, unknown>;
          if (!camposTocados.current.has('fio_b_simultaneidade_pct') && (kitFio.fio_b_simultaneidade_pct !== undefined || kitFio.fio_b_injetada_pct !== undefined)) {
            merged.fio_b_simultaneidade_pct = simultaneidadeDe(kitFio, f.fio_b_simultaneidade_pct);
          }
          if (!camposTocados.current.has('inversores') && temDadoInversor(data.kit as Record<string, unknown>)) {
            merged.inversores = normalizarInversores(data.kit as Record<string, unknown>);
          }
          // Imagens do modelo Completo: só as chaves que o kit trouxe como lista, e só se a pessoa
          // não mexeu naquela galeria enquanto a rede respondia.
          const portfolioKit = normalizarPortfolio(data.kit as Record<string, unknown>, f);
          for (const k of CHAVES_PORTFOLIO) {
            // As fotos extras são desta proposta (as da empresa entram pelo servidor): o kit não as leva.
            if (k === 'fotos_obras') continue;
            if (Array.isArray((data.kit as Record<string, unknown>)[k]) && !camposTocados.current.has(k)) merged[k] = portfolioKit[k];
          }
          return merged as typeof f;
        });
      }
    }).catch(() => { /* sem histórico ainda — ignora */ });
  }, [docParam]);

  // Abre a proposta salva já no modo edição (veio do /histórico).
  useEffect(() => {
    if (!docParam || docCarregado.current) return;
    docCarregado.current = true;
    setCarregandoDoc(true);
    api.get(`/documents/${docParam}/edit`).then(({ data }) => {
      const d = data?.document;
      if (!d) throw new Error('sem documento');
      const dados = (d.dados_json ?? {}) as Record<string, string>;
      // Proposta sem os dados do formulário salvos (doc antigo/importado): reemitir
      // por cima escreveria um formulário em branco em cima de uma proposta boa.
      if (!Object.keys(dados).length) throw new Error('sem dados do formulário');
      // Completa + Banco: `bancos_logos` ausente é "os 8 marcados" (é o que o servidor imprime),
      // `[]` é "nenhum". A assinatura volta como foi salva; o que faltar a empresa completa.
      const dadosBrutos = dados as unknown as Record<string, unknown>;
      assinaturaOpcional.current = !(dadosBrutos.assinatura && typeof dadosBrutos.assinatura === 'object');
      const ass = normalizarAssinatura(dadosBrutos.assinatura, assinaturaVazia());
      nomeAssManual.current = !!ass.cliente.nome && chaveCliente(ass.cliente.nome) !== chaveCliente(String(d.cliente_nome || ''));
      setFields(f => ({
        ...f, ...dados,
        inversores: normalizarInversores(dados),
        ...normalizarPortfolio(dados),
        bancos_logos: normalizarBancosLogos(dadosBrutos.bancos_logos, TODOS_BANCOS),
        mostrar_dados_bancarios: boolOu(dadosBrutos.mostrar_dados_bancarios, false),
        fio_b_mostrar: boolOu(dadosBrutos.fio_b_mostrar, false),
        fio_b_tarifa: fioBTexto(dadosBrutos.fio_b_tarifa, ''),
        fio_b_simultaneidade_pct: simultaneidadeDe(dadosBrutos, '30'),
        assinatura: ass,
        // Financiamento: carência = data da 1ª parcela - base (a do servidor). Proposta de antes da carência em dias
        // continua em 120 dias, como foi enviada. Nunca mostra data no passado.
        ...(() => {
          const comCampos = financiamentoNovo(dadosBrutos) ? dadosBrutos : { ...dadosBrutos, fin_carencia_dias: '120', fin_primeira_parcela: '' };
          const n = normalizarFinanciamento(comCampos, baseFinanciamento(d.created_at, validadeDiasFin(dadosBrutos), new Date()));
          return { fin_carencia_dias: String(n.fin_carencia_dias), fin_primeira_parcela: String(n.fin_primeira_parcela) };
        })(),
      }));
      setCriadoEm(d.created_at ? String(d.created_at) : null);
      // Proposta já emitida: a quantidade dela é decisão tomada, não palpite.
      if (dados.qtd_modulos) qtdModulosManual.current = true;
      if (dados.area_m2) areaManual.current = true;
      setClienteNome(String(d.cliente_nome || ''));
      const cid = String(dados.cidade || '').trim(), uf = String(dados.uf || '').trim();
      if (cid || uf) setCidadeUf([cid, uf].filter(Boolean).join(' - '));
      setModelo(d.modelo_numero === 2 ? 2 : d.modelo_numero === 3 ? 3 : d.modelo_numero === 4 ? 4 : d.modelo_numero === 5 ? 5 : 1);
      setGenerated({
        content: String(d.content || ''),
        modelo_usado: `modelo-${d.modelo_numero}`,
        cliente_nome: String(d.cliente_nome || ''),
        doc_id: d.doc_id,
        codigo: d.codigo ?? null,
        codigo_curto: d.codigo_curto ?? null,
        empresa_slug: d.empresa_slug ?? null,
        // O resumo de WhatsApp é calculado na emissão e não fica salvo — depois de
        // atualizar ele volta; até lá o botão usa o texto curto de fallback.
        resumo_whatsapp: null,
      });
      setEditando(true);
    }).catch((err) => {
      if (documentoSumiu(err)) {
        // Excluída em outra aba ou aparelho: o formulário segue em branco, como proposta nova.
        setError(MSG_ARQUIVO_EXCLUIDO);
        router.replace('/documentos?tipo=proposta');
        return;
      }
      if ((err as { response?: { status?: number } }).response?.status === 503) {
        setError((err as { response?: { data?: { error?: string } } }).response?.data?.error || 'Não consegui abrir agora. Tente de novo.');
        return;
      }
      setError('Não consegui abrir essa proposta pra edição. Ela pode ter sido removida, ou é antiga demais e não guardou os dados do formulário.');
    }).finally(() => setCarregandoDoc(false));
  }, [docParam, router]);

  // ── Completa + Banco: padrões que vêm da empresa e do nome do cliente ──
  // O nome/razão social do cliente na assinatura acompanha o nome do cliente digitado
  // até a pessoa mexer no campo (ou até uma proposta salva trazer outro nome).
  useEffect(() => {
    clienteNomeRef.current = clienteNome;
    if (nomeAssManual.current) return;
    setFields(f => (f.assinatura.cliente.nome === clienteNome ? f : { ...f, assinatura: { ...f.assinatura, cliente: { ...f.assinatura.cliente, nome: clienteNome } } }));
  }, [clienteNome]);

  // Empresa e cidade da assinatura: só preenche o que está VAZIO. Roda quando a empresa chega
  // e quando uma proposta salva termina de abrir (a que não tinha `assinatura` volta em branco).
  useEffect(() => {
    if (!empresaDef) return;
    setFields(f => {
      const e = f.assinatura.empresa;
      const prox = {
        razao_social: e.razao_social || empresaDef.razao,
        cnpj: e.cnpj || empresaDef.cnpj,
        representante: e.representante || empresaDef.representante,
        cargo: e.cargo || CARGO_PADRAO,
      };
      const local = f.assinatura.local || empresaDef.cidade;
      if (prox.razao_social === e.razao_social && prox.cnpj === e.cnpj && prox.representante === e.representante && prox.cargo === e.cargo && local === f.assinatura.local) return f;
      return { ...f, assinatura: { ...f.assinatura, empresa: prox, local } };
    });
  }, [empresaDef, carregandoDoc]);

  // Fotos extras desta proposta: propostas geradas antes gravaram junto as fotos da tela Empresa. Quem já
  // está na empresa sai dos extras (editando, carregando a última proposta de um cliente ou vindo de rascunho).
  useEffect(() => {
    if (!empresaDef || empresaDef.fotos.length === 0) return;
    const daEmpresa = new Set(empresaDef.fotos.map(foto => foto.path));
    setFields(f => (f.fotos_obras.some(foto => daEmpresa.has(foto.path)) ? { ...f, fotos_obras: f.fotos_obras.filter(foto => !daEmpresa.has(foto.path)) } : f));
  }, [empresaDef, fields.fotos_obras]);

  // Carrega um cliente e preenche o que houver: tudo da última proposta dele ou, se ele
  // ainda não tem proposta, os dados do cadastro de Clientes (cidade, UF, endereço,
  // telhado). Antes só a primeira fonte existia, e cliente recém-cadastrado não
  // carregava nada, em silêncio.
  const [carregandoCliente, setCarregandoCliente] = useState(false);
  async function carregarCliente(nome: string) {
    if (!nome.trim()) return;
    setCarregandoCliente(true);
    try {
      const { data } = await api.get('/documents/proposta-prefill', { params: { cliente_nome: nome } });
      const c = data?.cliente;
      if (c) {
        // O endereço é do cliente: o de quem estava na tela não pode sobrar no próximo.
        // Limpa SEMPRE que a resposta chega, também quando o cadastro só tem o nome
        // ({}): aí não há nada para aplicar por cima e o de antes ficaria.
        // Completa + Banco. `tipo` e `cpf_cnpj` do cadastro alimentam a assinatura (não vão para
        // `fields`). A assinatura do cliente que estava na tela é limpa quando o cliente é outro:
        // nome e CPF de uma pessoa não podem sobrar na proposta da próxima. Se for o mesmo
        // cliente, o que a pessoa já digitou fica e o prefill só completa o que está vazio.
        const bruto = c as Record<string, unknown>;
        const mesmoCliente = chaveCliente(nome) === chaveCliente(clienteNomeRef.current);
        const tipoCad = tipoDoCadastro(bruto.tipo, bruto.cpf_cnpj);
        const docCad = String(bruto.cpf_cnpj ?? '');
        const salvaAss = bruto.assinatura && typeof bruto.assinatura === 'object' ? normalizarAssinatura(bruto.assinatura, assinaturaVazia()) : null;
        const cResto = Object.fromEntries(Object.entries(bruto).filter(([k]) => !CHAVES_SO_DA_ASSINATURA.has(k) && !CHAVES_FIO_B.has(k)));
        setFields(f => {
          const base = mesmoCliente ? f.assinatura.cliente : assinaturaVazia().cliente;
          const cli = { ...base };
          if (!cli.nome && !cli.documento) cli.tipo = salvaAss ? salvaAss.cliente.tipo : (tipoCad ?? cli.tipo);
          if (!cli.nome && salvaAss) cli.nome = salvaAss.cliente.nome;
          if (!cli.representante && salvaAss) cli.representante = salvaAss.cliente.representante;
          if (!cli.documento) cli.documento = maskDocCliente(cli.tipo, (salvaAss?.cliente.documento || docCad));
          cli.documento = maskDocCliente(cli.tipo, cli.documento);
          nomeAssManual.current = !!cli.nome && chaveCliente(cli.nome) !== chaveCliente(nome);
          return {
            // Parcela digitada é de um preço só e a data da 1ª parcela é de outro dia: nenhuma das duas atravessa o prefill.
            ...semParcelaManual(f), fin_primeira_parcela: '',
            cep: '', logradouro: '', numero: '', complemento: '', bairro: '', endereco: '',
            ...cResto,
            inversores: temDadoInversor(c) ? normalizarInversores(c) : f.inversores,
            ...normalizarPortfolio(c, f),
            bancos_logos: normalizarBancosLogos(bruto.bancos_logos, f.bancos_logos),
            mostrar_dados_bancarios: f.mostrar_dados_bancarios, // cada proposta decide: não vem da última do cliente
            assinatura: { ...f.assinatura, cliente: cli },
          } as typeof f;
        });
        setCepBusca('');
        ultimoCep.current = null;
        ruaAntigaRef.current = false;
        setRuaAntigaEstado(false);
        // Veio a quantidade da última proposta dele: é dado real, não sugestão.
        if (c.qtd_modulos) qtdModulosManual.current = true;
        // A metragem do telhado dele não muda de uma proposta pra outra.
        if (c.area_m2) areaManual.current = true;
        // O nome entra mesmo quando o cadastro não tem mais nada além dele.
        setClienteNome(nome);
        const cid = String(c.cidade || '').trim(), uf = String(c.uf || '').trim();
        if (cid || uf) setCidadeUf([cid, uf].filter(Boolean).join(' - '));
      } else {
        setError('Não achei os dados desse cliente. Confira o nome na tela de Clientes.');
      }
    } catch {
      setError('Não consegui carregar os dados do cliente agora. Tenta de novo em instantes.');
    } finally { setCarregandoCliente(false); }
  }

  // Veio da tela de Clientes (?cliente=Nome): carrega sozinho, uma vez só.
  const clienteParam = searchParams.get('cliente');
  const clienteCarregado = useRef(false);
  useEffect(() => {
    if (!clienteParam || docParam) return;
    // Fora do corpo síncrono do efeito (carregarCliente mexe em estado na hora). A
    // trava fica dentro do timeout: no StrictMode o efeito roda duas vezes e a
    // limpeza cancela a primeira.
    const t = setTimeout(() => {
      if (clienteCarregado.current) return;
      clienteCarregado.current = true;
      void carregarCliente(clienteParam);
    }, 0);
    return () => clearTimeout(t);
  }, [clienteParam, docParam]);

  // Fotos de obra que a proposta terá: as extras daqui primeiro, depois as da tela Empresa, sem repetir, até 12.
  const totalFotosProposta = (() => {
    const vistos = new Set<string>();
    for (const foto of [...fields.fotos_obras, ...(empresaDef?.fotos ?? [])]) {
      if (foto.path) vistos.add(foto.path);
      if (vistos.size >= LIMITE_FOTOS_OBRAS) break;
    }
    return vistos.size;
  })();

  // kWp deriva de qtd_modulos × potencia_modulo (verdade técnica: 10×620W = 6,2 kWp)
  const kwpCalc = (() => {
    const qtd = parseInt(fields.qtd_modulos, 10);
    const pot = parseInt(fields.potencia_modulo, 10);
    if (qtd > 0 && pot > 0) return ((qtd * pot) / 1000);
    return 0;
  })();

  // Consumo alto demais pra ser mensal. 10.000 kWh/mês é ~R$ 10 mil de conta:
  // existe, mas é raro, e ali em cima quase sempre é o consumo do ANO ou o valor
  // da conta em reais digitado no campo errado. Encontrados 6 casos na base
  // (49.801, 84.000, 150.000 kWh/mês) — o formulário aceitava calado e a
  // proposta saía dimensionada em cima do número errado.
  const consumoForaDaEscala = parseBRL(fields.consumo_kwh) > 10000;

  // Estimativa de geração média mensal (kWh) — só pra placeholder do input.
  // Usa HSP médio do Brasil (5.2) com eficiência 80%. O backend tem a tabela
  // completa por UF/cidade, então o valor real do PDF pode diferir um pouco.
  const geracaoMediaSugerida = kwpCalc > 0 ? Math.round((kwpCalc * 5.2 * 365 * 0.80) / 12) : 0;

  // Sugere qtd_modulos baseado no consumo (estimativa: kWh/mês ÷ 115 = kWp).
  // Divisor 115 gera ~10% de oversize pra cobrir degradação dos painéis (~0,5% a.a.)
  // — sem isso, no ano 2-3 o sistema já fica deficitário.
  //
  // A sugestão ACOMPANHA o que está sendo digitado, e para de vez assim que a
  // pessoa escreve a quantidade na mão. A versão anterior travava no primeiro
  // dígito do consumo: o kit do vendedor já traz `potencia_modulo` da proposta
  // anterior, então o "1" de 1.250 virava 1 kWh → 1 módulo, e a guarda
  // `!fields.qtd_modulos` (que não separava valor da pessoa de valor da própria
  // sugestão) impedia qualquer recálculo. O integrador pedia 1.250 kWh e levava
  // 0,63 kWp pro cliente. Relatado em 13/08/2026.
  useEffect(() => {
    if (qtdModulosManual.current) return;
    const kwh = parseBRL(fields.consumo_kwh);
    const potMod = parseInt(fields.potencia_modulo, 10);
    if (!kwh || !potMod) return;
    const qtd = String(Math.ceil((kwh / 115 * 1000) / potMod));
    setFields(f => (f.qtd_modulos === qtd ? f : { ...f, qtd_modulos: qtd }));
  }, [fields.consumo_kwh, fields.potencia_modulo]);

  // Área que os módulos ocupam: 2,5 m² cada (módulo de 60/72 células com a folga
  // de fixação). É o mesmo número que o PDF calculava sozinho — a diferença é que
  // agora ele aparece na tela e dá pra trocar pela metragem medida no telhado.
  const areaSugerida = (() => {
    const qtd = parseInt(fields.qtd_modulos, 10);
    return qtd > 0 ? Math.round(qtd * 2.5 * 10) / 10 : 0;
  })();

  // Acompanha a quantidade de módulos até alguém escrever a metragem na mão.
  useEffect(() => {
    if (areaManual.current) return;
    const valor = areaSugerida > 0 ? String(areaSugerida).replace('.', ',') : '';
    setFields(f => (f.area_m2 === valor ? f : { ...f, area_m2: valor }));
  }, [areaSugerida]);

  // Parcelas no cartão — taxa total My Gateway Elo, 11/11/2026 (editável por proposta).
  // Fórmula: valor parcela = (investimento × (1 + taxa%)) / N
  const invNum = (() => {
    const v = parseBRL(fields.investimento);
    return v > 0 ? v : 0;
  })();
  function parseTaxa(s: string): number {
    const v = parseFloat(String(s || '').replace(',', '.'));
    return v > 0 ? v : 0;
  }
  function valorParcela(n: number, taxaPct: number): number {
    if (invNum <= 0 || n <= 0) return 0;
    return Math.ceil((invNum * (1 + taxaPct / 100)) / n);
  }
  // Financiamento Price com carência em dias: as contas moram em lib/propostaFinanciamento.ts, a mesma do PDF.
  function mudarFin(patch: Record<string, unknown>) {
    for (const k of Object.keys(patch)) camposTocados.current.add(k);
    setFields((f) => ({ ...f, ...patch } as typeof f));
  }
  // Entrada + saldo: integrador define a entrada (R$) e como/quando quitar o restante
  const entradaValor = (() => {
    const v = parseBRL(fields.entrada_valor);
    return v > 0 ? v : 0;
  })();
  const entradaRestante = invNum > 0 && entradaValor > 0 ? Math.max(0, invNum - entradaValor) : 0;

  // Validade: mostra o texto exato que vai sair no cabeçalho da proposta.
  // Calculado só depois de montar (a data depende do fuso do aparelho — no SSR
  // daria hidratação divergente na virada do dia).
  const [validadeLabel, setValidadeLabel] = useState('');
  useEffect(() => {
    // String(...) porque o valor pode voltar do kit (dados_json) como número.
    const n = parseInt(String(fields.validade_dias ?? '').replace(/\D/g, ''), 10);
    const dias = n > 0 ? n : 7;
    const ate = new Date(Date.now() + dias * 86400000).toLocaleDateString('pt-BR');
    setValidadeLabel(`Válido por ${dias} ${dias === 1 ? 'dia' : 'dias'} · até ${ate}`);
  }, [fields.validade_dias]);

  function setField<K extends keyof typeof fields>(k: K, v: (typeof fields)[K]) {
    // O que a pessoa digita é sagrado: fica marcado aqui pra nenhum
    // preenchimento automático escrever por cima depois (ver o kit do vendedor).
    camposTocados.current.add(String(k));
    setFields(f => ({ ...f, [k]: v }));
  }

  // ── Endereço completo do cliente (opcional) ──
  // Texto antigo (cadastro, conta de luz, proposta velha) aparece no campo Rua e fica
  // como está até a pessoa mexer em alguma parte; aí ele vira a Rua e o texto composto
  // passa a ser calculado no envio, com a Cidade/UF do momento.
  const [enderecoAberto, setEnderecoAberto] = useState(false);
  const [enderecoJaTeve, setEnderecoJaTeve] = useState(false);
  const temEndereco = temPartesDoEndereco(fields) || fields.endereco.trim() !== '';
  // Ajuste de estado durante o render (padrão do React): abre o grupo sozinho quando o
  // rascunho, o ?doc= ou o cadastro trazem endereço, e não fecha mais se a pessoa apagar.
  if (temEndereco && !enderecoJaTeve) setEnderecoJaTeve(true);
  const enderecoVisivel = enderecoAberto || enderecoJaTeve;
  const legado = enderecoLegado(fields);
  const ruaExibida = legado ? fields.endereco : fields.logradouro;
  // CEP digitado nesta sessão: só ele dispara a busca (rascunho e ?doc= não).
  const [cepBusca, setCepBusca] = useState('');
  // O que o último CEP escreveu: só isso pode ser trocado quando o CEP mudar.
  const ultimoCep = useRef<ViaCepAchado | null>(null);

  // A Rua veio de um texto antigo (cadastro ou conta de luz), que traz rua, número,
  // complemento e bairro juntos. Enquanto ela não for editada, o CEP não mexe em Rua nem
  // Bairro (duplicaria partes) e a tela pede conferência.
  const [ruaAntiga, setRuaAntigaEstado] = useState(false);
  const ruaAntigaRef = useRef(false);
  function marcaRuaAntiga(v: boolean) { ruaAntigaRef.current = v; setRuaAntigaEstado(v); }
  const avisoRuaAntiga = legado || ruaAntiga;

  function setEnderecoParte(patch: Partial<Record<'cep' | 'logradouro' | 'numero' | 'complemento' | 'bairro', string>>) {
    // Primeiro toque num texto antigo: ele vira a Rua e não se perde. Editar a Rua
    // dispensa o aviso; mexer em outra parte mantém.
    if (patch.logradouro !== undefined) marcaRuaAntiga(false);
    else if (legado) marcaRuaAntiga(true);
    setFields(f => {
      const base = enderecoLegado(f) ? { ...f, logradouro: f.endereco } : f;
      return { ...base, ...patch, endereco: '' };
    });
  }
  function aoAcharCep(r: ViaCepAchado) {
    const ant = ultimoCep.current;
    setFields(f => {
      const antiga = enderecoLegado(f) || ruaAntigaRef.current;
      const base = enderecoLegado(f) ? { ...f, logradouro: f.endereco } : f;
      // Vazio ou escrito pelo CEP anterior: troca pelo novo (mesmo que o novo venha sem
      // rua ou bairro, aí limpa). O que a pessoa digitou fica.
      const troca = (atual: string, anterior: string | undefined, novo: string) =>
        !atual.trim() || (!!anterior && atual.trim() === anterior) ? novo : atual;
      return {
        ...base,
        logradouro: antiga ? base.logradouro : troca(base.logradouro, ant?.logradouro, r.logradouro),
        bairro: antiga ? base.bairro : troca(base.bairro, ant?.bairro, r.bairro),
        endereco: '',
      };
    });
    if (enderecoLegado(fields)) marcaRuaAntiga(true);
    const novaCidadeUf = [r.cidade, r.uf].filter(Boolean).join(' - ');
    const antCidadeUf = ant ? [ant.cidade, ant.uf].filter(Boolean).join(' - ') : '';
    setCidadeUf(atual => (!atual.trim() || (antCidadeUf && atual.trim() === antCidadeUf)) && novaCidadeUf ? novaCidadeUf : atual);
    ultimoCep.current = r;
  }
  const estadoCep = useViaCep(cepBusca, aoAcharCep);

  // Marca visual de campo faltante (item 3): borda vermelha + data-invalid pro
  // scrollIntoView achar o primeiro. Ao digitar, tira a marca daquele campo.
  function invalidProps(campo: string) {
    const invalido = faltando.has(campo);
    return {
      'data-invalid': invalido ? 'true' : undefined,
      style: invalido ? { borderColor: 'var(--ink-red, #DC2626)', boxShadow: '0 0 0 2px rgba(220,38,38,0.15)' } : undefined,
    };
  }
  function clearFaltando(campo: string) {
    if (!faltando.has(campo)) return;
    setFaltando(prev => { const n = new Set(prev); n.delete(campo); return n; });
  }

  // ── Completa + Banco: edição dos bancos e da assinatura ──
  function alternarBanco(id: BancoId, marcado: boolean) {
    camposTocados.current.add('bancos_logos');
    setFields(f => ({ ...f, bancos_logos: TODOS_BANCOS.filter(b => (b === id ? marcado : f.bancos_logos.includes(b))) }));
  }
  function setAssEmpresa(k: keyof AssinaturaForm['empresa'], v: string, campoInvalido: string) {
    camposTocados.current.add('assinatura');
    clearFaltando(campoInvalido);
    setFields(f => ({ ...f, assinatura: { ...f.assinatura, empresa: { ...f.assinatura.empresa, [k]: v } } }));
  }
  function setAssCliente<K extends keyof AssinaturaForm['cliente']>(k: K, v: AssinaturaForm['cliente'][K], campoInvalido?: string) {
    camposTocados.current.add('assinatura');
    if (campoInvalido) clearFaltando(campoInvalido);
    if (k === 'nome') nomeAssManual.current = chaveCliente(String(v)) !== chaveCliente(clienteNome);
    setFields(f => ({ ...f, assinatura: { ...f.assinatura, cliente: { ...f.assinatura.cliente, [k]: v } } }));
  }
  function trocarTipoCliente(tipo: TipoCliente) {
    camposTocados.current.add('assinatura');
    clearFaltando('ass_cli_doc'); clearFaltando('ass_cli_nome');
    // O documento digitado vira a máscara do tipo novo (CPF corta em 11 dígitos, CNPJ em 14).
    setFields(f => ({ ...f, assinatura: { ...f.assinatura, cliente: { ...f.assinatura.cliente, tipo, documento: maskDocCliente(tipo, f.assinatura.cliente.documento) } } }));
  }
  function setAssLocal(v: string) {
    camposTocados.current.add('assinatura');
    setFields(f => ({ ...f, assinatura: { ...f.assinatura, local: v } }));
  }

  // "Nova proposta" (item 4): zera os dados DO CLIENTE e do sistema desta venda,
  // pra não mandar proposta com nome/valor do cliente anterior. Mantém o que é
  // template reutilizável (garantias, taxas, formas de pagamento, paleta).
  function novaProposta() {
    setGenerated(null);
    setEditando(false);
    setCriadoEm(null); // a data base do financiamento volta a ser hoje
    setModelo(4); // proposta nova abre sempre na Completa + Banco
    setError('');
    setFaltando(new Set());
    setClienteNome('');
    setCidadeUf('');
    setCepBusca('');
    ultimoCep.current = null;
    marcaRuaAntiga(false);
    setEnderecoAberto(false);
    setEnderecoJaTeve(false);
    // Documento novo: a sugestão de módulos volta a valer e nada está "tocado".
    qtdModulosManual.current = false;
    areaManual.current = false;
    camposTocados.current.clear();
    nomeAssManual.current = false;
    assinaturaOpcional.current = false;
    setFields(f => ({
      ...semParcelaManual(f),
      fin_primeira_parcela: '',
      // Completa + Banco: o cliente da assinatura é desta venda; os 8 bancos voltam marcados.
      // A empresa e a cidade da assinatura ficam (template do integrador).
      assinatura: { ...f.assinatura, cliente: assinaturaVazia().cliente },
      bancos_logos: [...TODOS_BANCOS],
      fotos_obras: [],
      // específicos do cliente/venda — zerados:
      consumo_kwh: '', qtd_modulos: '', area_m2: '', potencia_modulo: '',
      qtd_inversores: initialFields.qtd_inversores, potencia_inversor: '',
      // Inversores: uma linha só, com a marca e a garantia da 1ª linha atual (template).
      inversores: [{
        qtd: initialFields.qtd_inversores,
        marca: f.inversores?.[0]?.marca ?? '',
        potencia: '',
        garantia: f.inversores?.[0]?.garantia ?? initialFields.inversores[0].garantia,
      }],
      // bateria: capacidade/potência/ciclos são específicos da venda; marca e
      // garantia ficam (template do integrador, igual marca_inversor).
      bateria_qtd: '', bateria_capacidade_kwh: '', bateria_potencia_kw: '', bateria_ciclos: '',
      geracao_media_kwh: '', hsp: '', investimento: '', preco_avista: '',
      foto_telhado_b64: '', tipo_telhado: '', iluminacao_publica: '',
      cep: '', logradouro: '', numero: '', complemento: '', bairro: '', endereco: '',
      // marca/garantias/pagamento ficam como estão (template do integrador).
    }));
    limparRascunho();
    // Veio do /histórico (?doc=): tira o parâmetro pra proposta nova não ficar
    // amarrada ao doc antigo (e o efeito do rascunho religa o autosave).
    if (docParam) router.replace('/documentos?tipo=proposta');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // "Editar proposta": volta pro formulário com tudo que gerou esta proposta ainda
  // preenchido (nada limpa os fields na emissão). O PDF antigo é descartado aqui pra
  // ninguém compartilhar a versão errada no meio da correção.
  function editarProposta() {
    setEditando(true);
    setError('');
    setCopyMsg('');
    setPdfAsset(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Desistiu da correção: volta pra proposta como estava (nada foi reemitido).
  function cancelarEdicao() {
    setEditando(false);
    setError('');
    setFaltando(new Set());
    setPdfVersion(v => v + 1); // re-aquece o PDF que foi descartado ao entrar na edição
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();

    // Validação inline (item 3): junta TODOS os faltantes, marca os campos de
    // vermelho e rola até o primeiro — em vez de 1 erro de texto no rodapé.
    const faltam = new Set<string>();
    if (!clienteNome.trim()) faltam.add('clienteNome');
    if (!cidadeUf.trim()) faltam.add('cidadeUf');
    if (!fields.qtd_modulos || !fields.potencia_modulo) {
      if (!fields.qtd_modulos) faltam.add('qtd_modulos');
      if (!fields.potencia_modulo) faltam.add('potencia_modulo');
    }
    if (!fields.investimento) faltam.add('investimento');
    const nGenericos = faltam.size;

    // Completa + Banco: o bloco de assinaturas sai impresso, então segue a regra do servidor.
    const msgsAssinatura: string[] = [];
    // Proposta antiga sem assinatura: só conta se a pessoa preencheu algo do cliente.
    const assinaturaEmUso = !assinaturaOpcional.current
      || !!fields.assinatura.cliente.documento.trim() || !!fields.assinatura.cliente.representante.trim() || nomeAssManual.current;
    if (modelo === 4 && assinaturaEmUso) {
      const { empresa: emp, cliente: cli } = fields.assinatura;
      const falha = (campo: string, msg: string) => { faltam.add(campo); msgsAssinatura.push(msg); };
      // Documento do cliente é opcional (em branco sai sem a linha); preenchido, tem que ser válido. Mesma regra do servidor.
      if (cli.tipo === 'PF') {
        if (cli.nome.trim().split(/\s+/).filter(Boolean).length < 2) falha('ass_cli_nome', 'Escreva o nome completo do cliente.');
        if (/\d/.test(cli.documento) && !cpfValido(cli.documento)) falha('ass_cli_doc', 'CPF do cliente inválido. Confira os números.');
      } else {
        if (cli.nome.trim().length < 3) falha('ass_cli_nome', 'Escreva a razão social do cliente.');
        if (/[0-9A-Za-z]/.test(cli.documento) && !cnpjValido(cli.documento)) falha('ass_cli_doc', 'CNPJ do cliente inválido. Confira os números.');
      }
      if (emp.razao_social.trim().length < 3) falha('ass_emp_razao', 'Escreva a razão social da sua empresa.');
      if (!cnpjValido(emp.cnpj)) falha('ass_emp_cnpj', 'CNPJ da sua empresa inválido. Confira na tela Empresa.');
      if (emp.representante.trim().length < 2) falha('ass_emp_rep', 'Escreva quem assina pela sua empresa.');
    }

    // Fio B (só Completa + Banco, quando ligado): tarifa de 0,01 a 2 R$/kWh e a simultaneidade (0% a 100%) vem da barra e sempre vale.
    if (modelo === 4 && fields.fio_b_mostrar) {
      const tarifa = decimalBR(fields.fio_b_tarifa);
      const tarifaEnergia = decimalBR(fields.tarifa_kwh);
      if (!(tarifa >= 0.01 && tarifa <= 2)) { faltam.add('fio_b_tarifa'); msgsAssinatura.push('Escreva o valor do Fio B da sua concessionária, em R$ por kWh.'); }
      else if (tarifaEnergia > 0 && tarifa >= tarifaEnergia) { faltam.add('fio_b_tarifa'); msgsAssinatura.push('O Fio B não pode ser maior que a tarifa de energia. Confira o valor.'); }
    }

    if (faltam.size > 0) {
      setErroFioB('');
      setFaltando(faltam);
      setError([
        ...(nGenericos > 0 ? [`Preencha os campos destacados (${nGenericos} pendente${nGenericos > 1 ? 's' : ''}).`] : []),
        ...msgsAssinatura,
      ].join(' '));
      // Rola até o primeiro campo faltante.
      const primeiro = document.querySelector('[data-invalid="true"]');
      primeiro?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setFaltando(new Set());
    setError('');
    setErroFioB(''); setGenerating(true);
    try {
      const { cidade, uf } = parseCidadeUf(cidadeUf);
      // Endereço composto na hora, com a Cidade/UF que está na tela. Sem nada
      // preenchido vai vazio, e a proposta não imprime a linha.
      const endereco = comporEndereco(fields, cidade, uf);
      // Lista limpa; os 4 campos soltos saem da 1ª linha (compatibilidade com quem lê o antigo).
      const invLimpos = limparInversores(fields.inversores);
      const primeiroInv = invLimpos[0];
      const camposEnvio: Record<string, unknown> = {
        ...fields, cidade, uf, endereco,
        inversores: invLimpos,
        qtd_inversores: primeiroInv.qtd,
        marca_inversor: primeiroInv.marca,
        potencia_inversor: primeiroInv.potencia,
        garantia_inversor: primeiroInv.garantia,
      };
      // Financiamento: limpo e com tipo certo. Carência de 0 a 120, data entre a base e a base + 120 dias (o limite
      // vale aqui também: no Safari o clique em Gerar não tira o foco do campo) e só a parcela digitada dos prazos que saem.
      if (baseFin) {
        for (const k of chavesFinanciamentoParaLimpar(camposEnvio)) delete camposEnvio[k];
        Object.assign(camposEnvio, camposFinanciamentoEnvio(fields as unknown as DadosFin, baseFin));
      }
      if (modelo === 4) {
        camposEnvio.mostrar_dados_bancarios = fields.mostrar_dados_bancarios === true;
        // Número de verdade no envio. Desligado: só `fio_b_mostrar: false`, sem os outros.
        if (fields.fio_b_mostrar) {
          camposEnvio.fio_b_mostrar = true;
          camposEnvio.fio_b_tarifa = decimalBR(fields.fio_b_tarifa);
          camposEnvio.fio_b_simultaneidade_pct = Number(simultaneidadeDe(fields, '30'));
        } else {
          camposEnvio.fio_b_mostrar = false;
          delete camposEnvio.fio_b_tarifa;
          delete camposEnvio.fio_b_simultaneidade_pct;
        }
        // O campo antigo nunca mais vai: rascunho e proposta velhos ainda podem tê-lo em `fields`.
        delete camposEnvio.fio_b_injetada_pct;
      }
      // Completa + Banco: só os 8 bancos da grade. O "Outro banco" saiu, então nada de `bancos_parceiros` velho.
      if (modelo === 4) camposEnvio.bancos_parceiros = [];
      if (modelo === 4 && !assinaturaEmUso) {
        delete camposEnvio.assinatura;
      } else if (modelo === 4) {
        const { empresa: emp, cliente: cli, local } = fields.assinatura;
        const t = (s: string) => s.trim();
        camposEnvio.assinatura = {
          empresa: { razao_social: t(emp.razao_social), cnpj: t(emp.cnpj), representante: t(emp.representante), cargo: t(emp.cargo) || CARGO_PADRAO },
          cliente: {
            tipo: cli.tipo, nome: t(cli.nome), documento: t(cli.documento),
            ...(cli.tipo === 'PJ' && t(cli.representante) ? { representante: t(cli.representante) } : {}),
          },
          ...(t(local) ? { local: t(local) } : {}),
        };
      } else {
        // Os campos da Completa + Banco só existem nesse modelo.
        delete camposEnvio.assinatura;
        delete camposEnvio.bancos_logos;
        delete camposEnvio.mostrar_dados_bancarios;
        delete camposEnvio.fio_b_mostrar;
        delete camposEnvio.fio_b_tarifa;
        delete camposEnvio.fio_b_simultaneidade_pct;
        delete camposEnvio.fio_b_injetada_pct;
      }
      const payload: Record<string, unknown> = {
        tipo: 'propostaSolar',
        fields: camposEnvio,
        useTemplate: true,
        modeloNumero: modelo,
        cliente_nome_avulso: clienteNome.trim(),
      };
      // Editando: reemite o MESMO documento (mesmo link /p/:id, mesmo número, sem
      // consumir cota) em vez de criar uma proposta nova ao lado da errada.
      const editandoId = editando ? generated?.doc_id : null;
      const { data } = editandoId
        ? await api.post(`/documents/${editandoId}/regenerate`, payload)
        : await api.post('/documents/generate', payload);
      setGenerated(data);
      setEditando(false);
      if (editandoId) {
        // Link e PDF apontam pro mesmo doc: força buscar o PDF corrigido.
        setPdfAsset(null);
        setPdfVersion(v => v + 1);
        setCopyMsg('Proposta atualizada — mesmo link e mesmo número.');
        setTimeout(() => setCopyMsg(''), 4000);
      }
      // Sucesso: limpa o rascunho e lembra as marcas usadas (itens 1 e 2).
      limparRascunho();
      salvarMarca(MARCAS_MOD_KEY, fields.marca_modulo);
      // De trás pra frente: a marca da 1ª linha termina como a mais recente.
      [...invLimpos].reverse().forEach(l => salvarMarca(MARCAS_INV_KEY, l.marca));
      salvarMarca(MARCAS_BAT_KEY, fields.bateria_marca);
      setMarcasMod(lerMarcas(MARCAS_MOD_KEY));
      setMarcasInv(lerMarcas(MARCAS_INV_KEY));
      setMarcasBat(lerMarcas(MARCAS_BAT_KEY));
    } catch (err: unknown) {
      if (editando && documentoSumiu(err)) {
        // Excluída enquanto estava aberta: sai da edição, o próximo gerar é proposta nova (com cota).
        setGenerated(null);
        setEditando(false);
        setPdfAsset(null);
        setError(MSG_ARQUIVO_EXCLUIDO);
        if (docParam) router.replace('/documentos?tipo=proposta');
        return;
      }
      const error = err as { response?: { status?: number; data?: { error?: string; message?: string } } };
      // 400 é recusa de validação do servidor (ex.: assinatura): a frase dele é a que a pessoa precisa ler.
      const msg400 = error.response?.status === 400 ? error.response?.data?.error : undefined;
      // Recusa do servidor sobre o Fio B: aparece também junto do campo, que fica marcado.
      if (msg400 && /fio b/i.test(msg400)) {
        setErroFioB(msg400);
        setFaltando(new Set(['fio_b_tarifa']));
        document.getElementById('fio-b-tarifa')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      setError(msg400 || error.response?.data?.message || error.response?.data?.error || (editando ? 'Erro ao atualizar a proposta' : 'Erro ao gerar proposta'));
    } finally {
      setGenerating(false);
    }
  }

  // Pré-aquece o PDF quando a proposta fica pronta, pro navigator.share disparar
  // no clique sem await (transient activation do iOS). Ver downloadPdf.ts.
  useEffect(() => {
    const id = generated?.doc_id;
    if (!id) { setPdfAsset(null); return; }
    setPdfWarming(true);
    let cancelled = false;
    prewarmPdf(id)
      .then(asset => { if (!cancelled) { setPdfAsset(asset); } })
      .catch(() => { if (!cancelled) setPdfAsset(null); })
      .finally(() => { if (!cancelled) setPdfWarming(false); });
    return () => { cancelled = true; };
  }, [generated?.doc_id, pdfVersion]);

  async function handleDownloadPdf() {
    if (!generated?.doc_id) return;
    // Caminho feliz: PDF pré-aquecido → folha de compartilhamento nativa do iOS
    // no gesto (não prende o PWA). Ver downloadPdf.ts.
    if (pdfAsset) {
      await sharePrewarmedPdf(pdfAsset);
      return;
    }
    // Ainda aquecendo/falhou: busca agora (fallback baixa se o share não rolar).
    setCopyMsg('Preparando PDF...');
    try {
      const asset = await prewarmPdf(generated.doc_id);
      setPdfAsset(asset);
      await sharePrewarmedPdf(asset);
      setCopyMsg('');
    } catch (err) {
      const e = err as { response?: { status?: number } };
      setCopyMsg(e?.response?.status === 401 ? 'Sessão expirou. Faça login novamente.' : 'Não foi possível gerar o PDF. Tente de novo.');
      setTimeout(() => setCopyMsg(''), 5000);
    }
  }

  // Identificador público preferencial:
  //  1. slug.codigo_curto (irmaosnaobra.20260001), o padrão
  //  2. UUID, quando a proposta saiu sem número
  // O código de 12 dígitos (YYYYUUUUNNNN) não abre nada: /p/<12 dígitos> dava 404.
  const publicId = (generated?.empresa_slug && generated?.codigo_curto)
    ? `${generated.empresa_slug}.${generated.codigo_curto}`
    : generated?.doc_id;

  function handleCopyLink() {
    if (!publicId) return;
    const url = `${window.location.origin}/p/${publicId}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopyMsg('Link copiado!');
      setTimeout(() => setCopyMsg(''), 2200);
    });
  }

  // Mensagem curta de hand-off pro WhatsApp. Os números calculados (economia,
  // payback) vivem no HTML do backend, então NÃO recalculamos aqui — o link
  // abre a proposta completa com os valores corretos. Só usamos o que está
  // garantido em escopo (nome, sistema, investimento) + o link.
  function handleCopyWhatsApp() {
    if (!publicId) return;
    const url = `${window.location.origin}/p/${publicId}`;
    // Texto rico (sistema, geração, economia, garantias, cartão, financiamento)
    // vem PRONTO do backend — mesmos números do PDF. Aqui só anexa o link.
    let txt: string;
    if (generated?.resumo_whatsapp) {
      txt = `${generated.resumo_whatsapp}\n\n${url}`;
    } else {
      // Fallback: proposta gerada antes deste recurso → texto curto de antes.
      const nome = (generated?.cliente_nome || clienteNome || '').trim();
      const sistemaLinhas: string[] = [];
      if (kwpCalc > 0) {
        const mod = [fields.qtd_modulos && `${fields.qtd_modulos}x`, fields.marca_modulo]
          .filter(Boolean).join(' ');
        sistemaLinhas.push(`🔋 ${kwpCalc.toFixed(2).replace('.', ',')} kWp${mod ? ` · ${mod}` : ''}`);
      }
      if (invNum > 0) {
        sistemaLinhas.push(`💰 Investimento: R$ ${invNum.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
      }
      txt = [
        '☀️ *Proposta de Energia Solar*',
        '',
        nome ? `Olá ${nome}! Segue sua proposta:` : 'Segue sua proposta:',
        ...(sistemaLinhas.length ? ['', ...sistemaLinhas] : []),
        '',
        'Proposta completa (link):',
        url,
      ].join('\n');
    }
    navigator.clipboard.writeText(txt).then(() => {
      setCopyMsg('Mensagem copiada! Cole no WhatsApp');
      setTimeout(() => setCopyMsg(''), 2800);
    });
  }

  // Abrindo do /histórico: segura a tela até os dados chegarem, senão o consultor
  // veria um formulário em branco e começaria a digitar por cima.
  if (carregandoDoc) {
    return (
      <div className={styles.page}>
        <p style={{ padding: '48px 0', textAlign: 'center', color: 'var(--color-text-muted)' }}>
          Abrindo a proposta pra edição...
        </p>
      </div>
    );
  }

  // Quando preview ativo, fica fullscreen com iframe + ações
  if (generated && !editando) {
    return (
      <div className={styles.page}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
          {/* Achou erro na proposta pronta? Corrige e reemite a MESMA (mesmo link).
              Fica antes do "Nova proposta" porque esse zera os dados do cliente. */}
          <button type="button" onClick={editarProposta} style={{ ...btn('outline'), display: 'inline-flex', alignItems: 'center', gap: 6 }}><Pencil size={15} /> Editar esta proposta</button>
          <button type="button" onClick={novaProposta} style={{ ...btn('ghost'), display: 'inline-flex', alignItems: 'center', gap: 6 }}><RotateCcw size={15} /> Nova proposta</button>
          {publicId && (
            <span style={{
              padding: '6px 12px',
              borderRadius: 6,
              background: 'rgba(245,158,11,0.1)',
              border: '1px solid rgba(245,158,11,0.35)',
              color: 'var(--color-primary)',
              fontFamily: 'monospace',
              fontSize: 13,
              fontWeight: 700,
            }}>
              {publicId}
            </span>
          )}
          <div style={{ flex: 1 }} />
          <button type="button" onClick={handleCopyWhatsApp} style={{ ...btn('whatsapp'), display: 'inline-flex', alignItems: 'center', gap: 6 }}><MessageCircle size={15} /> Copiar WhatsApp</button>
          <button type="button" onClick={handleCopyLink} style={{ ...btn('primary'), display: 'inline-flex', alignItems: 'center', gap: 6 }}><LinkIcon size={15} /> Copiar link <EtiquetaRastreado sobrePrimaria /></button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={!generated.doc_id || pdfWarming}
            style={{ ...btn('outline'), opacity: (!generated.doc_id || pdfWarming) ? 0.6 : 1, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Download size={15} /> {pdfWarming ? 'Preparando...' : 'Baixar / Enviar PDF'}
          </button>
          {/* Cor do toast: vermelho só no erro de sessão; sucesso (copiado) fica verde. */}
          {copyMsg && <span style={{ color: copyMsg.startsWith('Sessão') ? 'var(--ink-red)' : 'var(--ink-green)', fontSize: 13, fontWeight: 600 }}>{copyMsg}</span>}
        </div>
        {generated.link_expira_em && !!fmtExpira(generated.link_expira_em) && (
          <p style={{ margin: '-8px 0 12px', fontSize: 13, color: 'var(--color-text-muted)', textAlign: 'right' }}>
            Expira em {fmtExpira(generated.link_expira_em)}
          </p>
        )}
        {publicId && <AvisoNoCelular compacto ajuda="Você recebe um aviso cada vez que o cliente abrir o link." />}
        <div style={{
          background: '#F3F4F6',
          borderRadius: 12,
          overflow: 'hidden',
          border: '1px solid var(--color-border)',
          height: 'calc(100vh - 200px)',
          minHeight: 600,
        }}>
          <iframe
            ref={iframeRef}
            srcDoc={generated.content}
            title="Preview da Proposta"
            style={{ width: '100%', height: '100%', border: 0, background: 'white' }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={`${styles.page} ${editando ? RESPIRO_EDICAO : ''}`}>
      <div className={styles.header}>
        <h1 className={styles.title}>{editando ? 'Editar proposta' : 'Proposta Solar'}</h1>
        <p className={styles.subtitle}>
          {editando
            ? 'Corrija o que estiver errado e atualize. A proposta é reemitida no mesmo link, com o mesmo número.'
            : 'Gera proposta comercial bonita pra cliente final — copia link, manda WhatsApp ou imprime'}
        </p>
      </div>

      {/* Modo edição: deixa explícito que NÃO nasce proposta nova e dá a saída sem alterar. */}
      {editando && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
          marginBottom: 16, padding: '12px 16px', borderRadius: 12,
          background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.35)',
        }}>
          <Pencil size={16} style={{ color: 'var(--color-primary)', flexShrink: 0 }} />
          <span style={{ fontSize: 13, color: 'var(--color-text)', flex: 1, minWidth: 200 }}>
            Editando proposta{clienteNome.trim() ? <> de <strong>{clienteNome.trim()}</strong></> : ''}. O link e o número continuam os mesmos.
          </span>
          <button type="button" onClick={cancelarEdicao} style={{ ...btn('ghost'), whiteSpace: 'nowrap' }}>
            Cancelar edição
          </button>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <Link
          href="/escanear-conta"
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 7,
            padding: '10px 16px', borderRadius: 10, fontSize: '0.92rem', fontWeight: 700,
            textDecoration: 'none', color: '#0f172a',
            background: 'linear-gradient(135deg, #f59e0b, #fbbf24)',
            boxShadow: '0 4px 14px rgba(245,158,11,0.3)', whiteSpace: 'nowrap',
          }}
        >
          <ScanLine size={17} /> Escanear Conta
        </Link>
        <span style={{ fontSize: 12.5, color: 'var(--color-text-muted)' }}>
          Tem a conta de luz? Escaneie pra puxar os dados do cliente automaticamente.
        </span>
      </div>

      <form onSubmit={handleGenerate} className={styles.form}>
        {/* PALETA */}
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>Visual</h2>

          {/* Modelo da proposta. Os botoes eram feitos a mao, com "●/○" no texto
              e style inline; agora usam o card padrao da plataforma, o mesmo do
              Kit Off-Grid e da Precificacao. */}
          <label className={styles.label}>Modelo da proposta</label>
          <div style={{ marginTop: 6 }}>
            <Escolhas colunas={2}>
              <Escolha
                on={modelo === 4}
                icone={Images}
                onClick={() => setModelo(4)}
                titulo="Completa + Banco"
                desc="Para mandar ao banco"
                selo={seloNovoAtivo() ? 'Novo' : undefined}
              />
              <Escolha
                on={modelo === 1}
                icone={FileText}
                onClick={() => setModelo(1)}
                titulo="1 Página"
                desc="A4 compacto"
              />
              <Escolha
                on={modelo === 2}
                icone={LineChart}
                onClick={() => setModelo(2)}
                titulo="Moderno"
                desc="completo, com gráfico de 25 anos"
                selo={seloNovoModernoAtivo() ? 'Novo' : undefined}
              />
              <Escolha
                on={modelo === 3}
                icone={BookOpen}
                onClick={() => setModelo(3)}
                titulo="Moderno com capa"
                desc="o mesmo, com folha de rosto na frente"
                selo={seloNovoModernoAtivo() ? 'Novo' : undefined}
              />
              <Escolha
                on={modelo === 5}
                icone={History}
                onClick={() => setModelo(5)}
                titulo="Moderno clássico"
                desc="o Moderno de antes de novembro"
              />
            </Escolhas>
          </div>

          {/* Completa + Banco: fotos salvas na tela Empresa, logo abaixo dos cartões de modelo. */}
          {modelo === 4 && (
            <div className={styles.faixaEmpresa}>
              <h3 className={styles.subtituloBloco}>Fotos dos seus trabalhos</h3>
              {!empresaDef ? (
                <ul className={styles.faixaMiniaturas} aria-hidden="true">
                  {Array.from({ length: 6 }, (_, k) => <li key={k} className={styles.faixaMini}><div className={styles.faixaMiniQuadro} /></li>)}
                </ul>
              ) : empresaDef.fotos.length > 0 ? (
                <>
                  <ul className={styles.faixaMiniaturas}>
                    {empresaDef.fotos.slice(0, LIMITE_FOTOS_OBRAS).map((foto, i) => (
                      <FotoEmpresa key={`${foto.path}-${i}`} url={foto.url} legenda={foto.legenda} />
                    ))}
                  </ul>
                  <p className={styles.enderecoDica}>
                    {empresaDef.fotos.length === 1 ? 'Esta 1 foto já entra sozinha em toda proposta.' : `Estas ${empresaDef.fotos.length} fotos já entram sozinhas em toda proposta.`}{' '}
                    <Link href="/empresa" style={{ color: 'var(--ink-orange)', fontWeight: 700, textDecoration: 'underline' }}>Trocar na tela Empresa</Link>
                  </p>
                </>
              ) : (
                <>
                  <p className={styles.enderecoDica}>
                    Cadastre as fotos dos seus trabalhos na tela Empresa. Elas ficam salvas e entram sozinhas em toda proposta.{' '}
                    <Link href="/empresa" style={{ color: 'var(--ink-orange)', fontWeight: 700, textDecoration: 'underline' }}>Ir para a tela Empresa</Link>
                  </p>
                  {!docParam && !editando && <p className={styles.orientacaoPequena}>O que você já preencheu aqui fica salvo.</p>}
                </>
              )}
            </div>
          )}

          {/* A COR MORA NA EMPRESA, e num lugar só. Editar a mesma coisa em duas
              telas faz a pessoa não saber qual vale — e aqui era pior: o campo
              dizia "sua proposta" mas salvava no cadastro da empresa, mudando
              todos os documentos futuros sem avisar. */}
          <p style={{ fontSize: 12.5, color: 'var(--color-text-dim)', margin: '14px 0 0', lineHeight: 1.5 }}>
            As cores da proposta vêm do cadastro da sua empresa.{' '}
            <Link href="/empresa" style={{ color: 'var(--color-primary)', fontWeight: 700, textDecoration: 'underline' }}>
              Trocar as cores
            </Link>
          </p>
        </div>

        {/* CONTEÚDO DO MODELO COMPLETA + BANCO: imagens que só esse modelo imprime. */}
        {modelo === 4 && (
          <div className={styles.section}>
            <h2 className={styles.sectionTitle}>Conteúdo da proposta Completa + Banco</h2>
            <p style={{ fontSize: 13, color: 'var(--color-text-muted)', margin: 0 }}>
              Envie uma vez: as imagens voltam sozinhas nas próximas propostas.
            </p>
            <p className={styles.ajudaSecao}>Entram antes das fotos da tela Empresa. A proposta mostra até 12, sempre em fileiras de 3.</p>
            <GaleriaPortfolio tipo="obra" titulo="Fotos extras desta proposta (opcional)" max={LIMITE_FOTOS_OBRAS} itens={fields.fotos_obras} totalProposta={totalFotosProposta} onChange={v => setField('fotos_obras', v)} />
            <GaleriaPortfolio tipo="empresa" titulo="Empresas atendidas" max={LIMITE_EMPRESAS} itens={fields.empresas_atendidas} onChange={v => setField('empresas_atendidas', v)} />
          </div>
        )}

        {/* BANCOS QUE FINANCIAM + DADOS BANCÁRIOS DA EMPRESA (só a Completa + Banco). */}
        {modelo === 4 && (
          <div className={styles.section}>
            <h2 className={styles.sectionTitle}>Bancos que financiam</h2>
            <p className={styles.ajudaSecao}>Todos vêm marcados. Desmarque o banco que você não quer mostrar.</p>
            <ul className={styles.bancoGrade}>
              {BANCOS_LOGOS.map(b => {
                const on = fields.bancos_logos.includes(b.id);
                return (
                  <li key={b.id}>
                    <label className={`${styles.opcaoCaixa} ${on ? styles.opcaoCaixaOn : ''}`}>
                      <input type="checkbox" checked={on} onChange={e => alternarBanco(b.id, e.target.checked)} />
                      <span className={styles.bancoLogoQuadro}>
                        <span className={styles.bancoLogoFundo}>
                          <img src={`/img/bancos/${b.id}.png`} alt="" className={styles.bancoLogoImg} onError={e => { e.currentTarget.style.visibility = 'hidden'; }} />
                        </span>
                        <span className={styles.bancoNome}>{b.nome}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>

            <h3 className={styles.subtituloBloco}>Dados bancários</h3>
            <label className={`${styles.opcaoCaixa} ${fields.mostrar_dados_bancarios ? styles.opcaoCaixaOn : ''}`}>
              <input type="checkbox" checked={fields.mostrar_dados_bancarios} onChange={e => setField('mostrar_dados_bancarios', e.target.checked)} />
              <span className={styles.opcaoTexto}>Incluir os dados bancários da empresa</span>
            </label>
            <p style={{ fontSize: 13.5, color: 'var(--color-text-muted)', margin: '8px 0 0', lineHeight: 1.5 }}>
              Ligue quando for mandar esta proposta assinada ao banco do cliente. Ela já vai com a conta da sua empresa, sem precisar de outro documento.
            </p>
            {fields.mostrar_dados_bancarios && empresaDef && !empresaDef.temBanco && (
              <p style={{ fontSize: 13.5, color: 'var(--color-text-muted)', margin: '8px 0 0', lineHeight: 1.5 }}>
                Cadastre os dados bancários na tela Empresa.{' '}
                <Link href="/empresa" style={{ color: 'var(--color-primary)', fontWeight: 700, textDecoration: 'underline' }}>
                  Abrir a tela Empresa
                </Link>
              </p>
            )}
          </div>
        )}

        {/* CLIENTE */}
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>Cliente</h2>

          {/* Clientes com proposta (recarrega tudo da última) e clientes só do cadastro
              (traz cidade, UF, endereço e telhado). */}
          {clientesHist.length > 0 && (
            <div style={{ marginBottom: 14 }}>
              <label className={styles.label}>Cliente cadastrado<InfoHint>Cliente que já teve proposta volta com tudo da última: consumo, kWp, tarifa e marcas. Cliente só do cadastro traz cidade, UF, endereço e telhado.</InfoHint></label>
              <select
                className="input-field"
                value=""
                disabled={carregandoCliente}
                onChange={e => { if (e.target.value) carregarCliente(e.target.value); }}
              >
                <option value="">{carregandoCliente ? 'Carregando…' : '↺ Carregar dados de um cliente…'}</option>
                {clientesHist.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
          )}

          <div className={styles.grid2}>
            <div className={styles.fieldFull}>
              <label className={styles.label}>Nome do cliente *</label>
              <input
                type="text"
                value={clienteNome}
                onChange={e => { setClienteNome(e.target.value); clearFaltando('clienteNome'); }}
                placeholder="Ex: João da Silva"
                className="input-field"
                required
                readOnly={travaNome}
                {...invalidProps('clienteNome')}
              />
              {travaNome && (
                <span style={{ display: 'block', marginTop: 6, fontSize: 13, color: 'var(--color-text-muted)' }}>
                  Para outro cliente, gere um documento novo.
                </span>
              )}
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Cidade/UF *</label>
              <input
                type="text"
                value={cidadeUf}
                onChange={e => { setCidadeUf(e.target.value); clearFaltando('cidadeUf'); }}
                placeholder="Ex: São Paulo/SP"
                className="input-field"
                required
                {...invalidProps('cidadeUf')}
              />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Consumo médio (kWh/mês) *</label>
              <input type="text" inputMode="numeric" value={fields.consumo_kwh} onChange={e => setField('consumo_kwh', maskMilhar(e.target.value))} placeholder="Ex: 450" className="input-field" required />
              {/* Só cutuca — não corrige, não bloqueia, não some com o que foi digitado. */}
              {consumoForaDaEscala && (
                <p className={styles.avisoCampo}>
                  <AlertTriangle size={14} aria-hidden />
                  <span>
                    {parseBRL(fields.consumo_kwh).toLocaleString('pt-BR')} kWh <strong>por mês</strong> é consumo de indústria.
                    Confere se não é o consumo do ano, ou o valor da conta em reais — o sistema é dimensionado em cima desse número.
                  </span>
                </p>
              )}
            </div>
          </div>

          {/* Endereço completo do cliente: opcional, fechado até alguém pedir. Sem
              nada preenchido, a proposta não imprime linha de endereço. */}
          {!enderecoVisivel ? (
            <button type="button" className={styles.linkDiscreto} onClick={() => setEnderecoAberto(true)}>
              Adicionar endereço completo
            </button>
          ) : (
            <div className={styles.enderecoGrupo}>
              <h3 className={styles.enderecoTitulo}>Endereço do cliente (opcional)</h3>
              <div className={styles.grid2}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="end-cep">CEP</label>
                  <input
                    id="end-cep"
                    type="text"
                    inputMode="numeric"
                    autoComplete="postal-code"
                    value={fields.cep}
                    onChange={e => {
                      const v = maskCep(e.target.value);
                      setEnderecoParte({ cep: v });
                      setCepBusca(v.replace(/\D/g, '').length === 8 ? v : '');
                    }}
                    placeholder="00000-000"
                    className="input-field"
                  />
                  {estadoCep === 'buscando' && <span className={styles.enderecoDica}>Buscando o CEP…</span>}
                  {estadoCep === 'nao-achou' && <span className={styles.enderecoDica}>Não achei esse CEP. Preencha à mão.</span>}
                  {(estadoCep === 'ocioso' || estadoCep === 'achou') && <span className={styles.enderecoDica}>Digite o CEP para preencher rua, bairro e cidade.</span>}
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="end-numero">Número</label>
                  <input
                    id="end-numero"
                    type="text"
                    value={fields.numero}
                    onChange={e => setEnderecoParte({ numero: e.target.value })}
                    placeholder="Ex: 1200"
                    className="input-field"
                  />
                </div>
                <div className={styles.fieldFull}>
                  <label className={styles.label} htmlFor="end-rua">Rua</label>
                  <input
                    id="end-rua"
                    type="text"
                    autoComplete="street-address"
                    value={ruaExibida}
                    onChange={e => setEnderecoParte({ logradouro: e.target.value })}
                    placeholder="Ex: Rua das Palmeiras"
                    className="input-field"
                  />
                  {avisoRuaAntiga && ruaExibida.trim() !== '' && (
                    <span className={styles.enderecoDica}>Confira a rua: ela veio do cadastro ou da conta de luz.</span>
                  )}
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="end-compl">Complemento</label>
                  <input
                    id="end-compl"
                    type="text"
                    value={fields.complemento}
                    onChange={e => setEnderecoParte({ complemento: e.target.value })}
                    placeholder="Ex: Apto 31"
                    className="input-field"
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="end-bairro">Bairro</label>
                  <input
                    id="end-bairro"
                    type="text"
                    value={fields.bairro}
                    onChange={e => setEnderecoParte({ bairro: e.target.value })}
                    placeholder="Ex: Jardim América"
                    className="input-field"
                  />
                </div>
              </div>
              <span className={styles.enderecoDica}>A cidade e o estado saem do campo Cidade/UF acima.</span>
            </div>
          )}
        </div>

        {/* RODAPÉ — vendedor e CNPJ que saem no documento */}
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>Contato no rodapé da proposta</h2>
          <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: -4, marginBottom: 12 }}>
            Já vem preenchido com o cadastro da sua empresa. Edite pra esta proposta — ou desmarque pra a linha não sair no documento.
          </p>
          <RodapeCampo
            checked={fields.mostrar_vendedor_nome}
            onToggle={v => setField('mostrar_vendedor_nome', v)}
            titulo="Nome do vendedor"
            value={fields.vendedor_nome}
            onChange={v => setField('vendedor_nome', v)}
            placeholder={padraoEmpresa.vendedor || 'Ex: Jair'}
            padrao={padraoEmpresa.vendedor}
          />
          <RodapeCampo
            checked={fields.mostrar_vendedor_contato}
            onToggle={v => setField('mostrar_vendedor_contato', v)}
            titulo="Telefone / WhatsApp"
            subtitulo="é ele que vai no QR Code"
            value={fields.vendedor_whatsapp}
            onChange={v => setField('vendedor_whatsapp', maskTel(v))}
            placeholder="(17) 99624-3536"
            padrao={padraoEmpresa.whatsapp}
            inputMode="tel"
          />
          <RodapeCampo
            checked={fields.mostrar_cnpj}
            onToggle={v => setField('mostrar_cnpj', v)}
            titulo="CNPJ da empresa"
            value={fields.empresa_cnpj}
            onChange={v => setField('empresa_cnpj', maskCnpj(v))}
            placeholder="00.000.000/0001-00"
            padrao={padraoEmpresa.cnpj}
            inputMode="text"
          />
        </div>

        {/* ASSINATURAS (só a Completa + Banco) */}
        {modelo === 4 && (
          <div className={styles.section}>
            <h2 className={styles.sectionTitle}>Assinaturas</h2>
            <p className={styles.ajudaSecao}>Sai pronto no fim da proposta, com os dois lados para assinar.</p>

            <h3 className={styles.subtituloBloco}>Pela empresa</h3>
            <div className={styles.grid2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="ass-emp-razao">Razão social</label>
                <input id="ass-emp-razao" type="text" className="input-field" autoComplete="off"
                  value={fields.assinatura.empresa.razao_social}
                  onChange={e => setAssEmpresa('razao_social', e.target.value, 'ass_emp_razao')}
                  {...invalidProps('ass_emp_razao')} />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="ass-emp-cnpj">CNPJ</label>
                <input id="ass-emp-cnpj" type="text" inputMode="text" className="input-field" autoComplete="off" placeholder="00.000.000/0000-00" maxLength={18}
                  value={fields.assinatura.empresa.cnpj}
                  onChange={e => setAssEmpresa('cnpj', maskCnpjDoc(e.target.value), 'ass_emp_cnpj')}
                  {...invalidProps('ass_emp_cnpj')} />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="ass-emp-rep">Quem assina</label>
                <input id="ass-emp-rep" type="text" className="input-field" autoComplete="off"
                  value={fields.assinatura.empresa.representante}
                  onChange={e => setAssEmpresa('representante', e.target.value, 'ass_emp_rep')}
                  {...invalidProps('ass_emp_rep')} />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="ass-emp-cargo">Cargo</label>
                <input id="ass-emp-cargo" type="text" className="input-field" autoComplete="off"
                  value={fields.assinatura.empresa.cargo}
                  onChange={e => setAssEmpresa('cargo', e.target.value, 'ass_emp_cargo')} />
              </div>
            </div>

            <h3 className={styles.subtituloBloco}>Pelo cliente</h3>
            <div className={styles.opcoesLinha} role="radiogroup" aria-label="Tipo de cliente">
              {([['PF', 'Pessoa física'], ['PJ', 'Empresa']] as const).map(([valor, rotulo]) => (
                <label key={valor} className={`${styles.opcaoCaixa} ${fields.assinatura.cliente.tipo === valor ? styles.opcaoCaixaOn : ''}`}>
                  <input type="radio" name="ass-cli-tipo" checked={fields.assinatura.cliente.tipo === valor} onChange={() => trocarTipoCliente(valor)} />
                  <span className={styles.opcaoTexto}>{rotulo}</span>
                </label>
              ))}
            </div>
            <div className={styles.grid2}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="ass-cli-nome">{fields.assinatura.cliente.tipo === 'PJ' ? 'Razão social' : 'Nome completo'}</label>
                <input id="ass-cli-nome" type="text" className="input-field" autoComplete="off"
                  value={fields.assinatura.cliente.nome}
                  onChange={e => setAssCliente('nome', e.target.value, 'ass_cli_nome')}
                  {...invalidProps('ass_cli_nome')} />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="ass-cli-doc">{fields.assinatura.cliente.tipo === 'PJ' ? 'CNPJ (opcional)' : 'CPF (opcional)'}</label>
                <input id="ass-cli-doc" type="text" inputMode={fields.assinatura.cliente.tipo === 'PJ' ? 'text' : 'numeric'} className="input-field" autoComplete="off"
                  placeholder={fields.assinatura.cliente.tipo === 'PJ' ? '00.000.000/0000-00' : '000.000.000-00'}
                  maxLength={fields.assinatura.cliente.tipo === 'PJ' ? 18 : 14}
                  value={fields.assinatura.cliente.documento}
                  onChange={e => setAssCliente('documento', maskDocCliente(fields.assinatura.cliente.tipo, e.target.value), 'ass_cli_doc')}
                  {...invalidProps('ass_cli_doc')} />
              </div>
              {fields.assinatura.cliente.tipo === 'PJ' && (
                <div className={styles.fieldFull}>
                  <label className={styles.label} htmlFor="ass-cli-rep">Quem assina pela empresa (opcional)</label>
                  <input id="ass-cli-rep" type="text" className="input-field" autoComplete="off"
                    value={fields.assinatura.cliente.representante}
                    onChange={e => setAssCliente('representante', e.target.value)} />
                </div>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="ass-local">Cidade da assinatura</label>
              <input id="ass-local" type="text" className="input-field" autoComplete="off" placeholder="Ex: São Paulo/SP"
                value={fields.assinatura.local}
                onChange={e => setAssLocal(e.target.value)} />
            </div>
          </div>
        )}

        {/* SISTEMA */}
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>Sistema fotovoltaico</h2>
          <div className={styles.grid2}>
            <div className={styles.field}>
              <label className={styles.label}>Quantidade de módulos *</label>
              {/* Digitou aqui? a sugestão automática se cala. Apagou o campo? ela volta. */}
              <input type="text" inputMode="numeric" value={fields.qtd_modulos} onChange={e => { qtdModulosManual.current = e.target.value.trim() !== ''; setField('qtd_modulos', e.target.value); clearFaltando('qtd_modulos'); }} placeholder="Ex: 10" className="input-field" required {...invalidProps('qtd_modulos')} />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Potência por módulo (W) *</label>
              <input type="text" inputMode="numeric" value={fields.potencia_modulo} onChange={e => { setField('potencia_modulo', e.target.value); clearFaltando('potencia_modulo'); }} placeholder="Ex: 620" className="input-field" required {...invalidProps('potencia_modulo')} />
            </div>
            <div className={styles.fieldFull}>
              <div style={{
                background: 'rgba(245,158,11,0.08)',
                border: '1px dashed rgba(245,158,11,0.4)',
                borderRadius: 10,
                padding: '12px 16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}>
                <span style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>
                  Potência calculada (qtd × W ÷ 1000)
                </span>
                <strong style={{ fontSize: 18, color: 'var(--color-primary)' }}>
                  {kwpCalc > 0 ? kwpCalc.toFixed(2).replace('.', ',') + ' kWp' : '—'}
                </strong>
              </div>
            </div>
            <div className={styles.fieldFull}>
              <label className={styles.label}>Geração média mensal (kWh)<InfoHint>Vira a média anual da proposta. Vazio = o sistema calcula pelo HSP da cidade. O gráfico aplica a sazonalidade da região em cima desse valor.</InfoHint></label>
              <input
                type="text"
                inputMode="numeric"
                value={fields.geracao_media_kwh}
                onChange={e => setField('geracao_media_kwh', maskMilhar(e.target.value))}
                placeholder={geracaoMediaSugerida > 0 ? `Estimado: ${geracaoMediaSugerida.toLocaleString('pt-BR')} kWh/mês (deixe vazio pra usar)` : 'Preencha kWp e cidade pra ver estimativa'}
                className="input-field"
              />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Área do telhado (m²)<InfoHint>Sai na proposta como a área que o sistema ocupa. Vem preenchida por 2,5 m² por módulo — se você foi no telhado e mediu, escreve a sua metragem que ela manda.</InfoHint></label>
              {/* Preenchida sozinha enquanto ninguém mexeu; escreveu, é dele. */}
              <input
                type="text"
                inputMode="decimal"
                value={fields.area_m2}
                onChange={e => { areaManual.current = e.target.value.trim() !== ''; setField('area_m2', e.target.value); }}
                placeholder={areaSugerida > 0 ? `Ex: ${areaSugerida.toLocaleString('pt-BR')}` : 'Preencha a quantidade de módulos'}
                className="input-field"
              />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Marca dos módulos *</label>
              <input type="text" list="marcas-modulo" value={fields.marca_modulo} onChange={e => setField('marca_modulo', e.target.value)} placeholder="Ex: Canadian Solar" className="input-field" required />
              <datalist id="marcas-modulo">{marcasMod.map(m => <option key={m} value={m} />)}</datalist>
            </div>
            <div className={styles.fieldFull}>
              <InversoresCampo
                linhas={fields.inversores}
                onChange={l => setField('inversores', l)}
                marcas={marcasInv}
                onNovaMarca={adicionarMarcaInversor}
                kwpModulos={kwpCalc}
              />
            </div>
            {/* GARANTIAS fixas — junto das marcas/potências (mesma grade). */}
            <div className={styles.field}>
              <label className={styles.label}>Garantia dos painéis (anos)</label>
              <input type="text" inputMode="numeric" value={fields.garantia_paineis} onChange={e => setField('garantia_paineis', e.target.value)} placeholder="25" className="input-field" />
            </div>
            {fields.inversores.map((l, i) => {
              const marca = l.marca.trim();
              const rotulo = fields.inversores.length > 1
                ? `Garantia do inversor ${i + 1}${marca ? `, ${marca}` : ''} (anos)`
                : 'Garantia do inversor (anos)';
              return (
                <div key={i} className={styles.field}>
                  <label className={styles.label}>{rotulo}</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={l.garantia}
                    onChange={e => setField('inversores', fields.inversores.map((x, j) => (j === i ? { ...x, garantia: e.target.value } : x)))}
                    placeholder="5"
                    className="input-field"
                  />
                </div>
              );
            })}
            <div className={styles.field}>
              <label className={styles.label}>Garantia da estrutura (anos)</label>
              <input type="text" inputMode="numeric" value={fields.garantia_estrutura} onChange={e => setField('garantia_estrutura', e.target.value)} placeholder="10" className="input-field" />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Garantia da instalação (mão de obra)</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input type="text" inputMode="numeric" value={fields.garantia_instalacao} onChange={e => setField('garantia_instalacao', e.target.value)} placeholder="1" className="input-field" style={{ flex: 1, minWidth: 0 }} />
                <select
                  value={fields.garantia_instalacao_unidade}
                  onChange={e => setField('garantia_instalacao_unidade', e.target.value)}
                  className="input-field"
                  style={{ flex: '0 0 auto', width: 'auto' }}
                  aria-label="Unidade da garantia de instalação"
                >
                  <option value="anos">anos</option>
                  <option value="meses">meses</option>
                </select>
              </div>
            </div>
          </div>

          {/* BATERIA (opcional) — render-if-filled: só aparece na proposta se a marca
              estiver preenchida. Nada é persistido como "tem bateria". */}
          <p style={{ fontSize: 11.5, color: 'var(--color-text-muted)', margin: '18px 0 6px' }}>
            Bateria (opcional) — só aparece na proposta se preencher a marca. Sistemas sem bateria ficam intactos.
          </p>
          <div className={styles.grid2}>
            <div className={styles.field}>
              <label className={styles.label}>Marca da bateria</label>
              <input type="text" list="marcas-bateria" value={fields.bateria_marca} onChange={e => setField('bateria_marca', e.target.value)} placeholder="Ex: BYD, Pylontech, Foxess" className="input-field" />
              <datalist id="marcas-bateria">{marcasBat.map(m => <option key={m} value={m} />)}</datalist>
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Quantidade</label>
              <input type="text" inputMode="numeric" value={fields.bateria_qtd} onChange={e => setField('bateria_qtd', e.target.value)} placeholder="Ex: 2" className="input-field" />
            </div>
            <div className={styles.field}>
              {/* "cada" entra sozinho na proposta quando a quantidade passa de 1 —
                  senao um banco lendo "10,24 kWh" entende como o banco inteiro. */}
              <label className={styles.label}>Capacidade (kWh, por bateria)</label>
              <input type="text" inputMode="decimal" value={fields.bateria_capacidade_kwh} onChange={e => setField('bateria_capacidade_kwh', e.target.value)} placeholder="Ex: 5 ou 10,24" className="input-field" />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Potência (kW)</label>
              <input type="text" inputMode="decimal" value={fields.bateria_potencia_kw} onChange={e => setField('bateria_potencia_kw', e.target.value)} placeholder="Ex: 5" className="input-field" />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Ciclos de vida</label>
              <input type="text" inputMode="numeric" value={fields.bateria_ciclos} onChange={e => setField('bateria_ciclos', e.target.value)} placeholder="Ex: 6000" className="input-field" />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Garantia da bateria (anos)</label>
              <input type="text" inputMode="numeric" value={fields.bateria_garantia_anos} onChange={e => setField('bateria_garantia_anos', e.target.value)} placeholder="Ex: 10" className="input-field" />
            </div>
          </div>

          <div style={{ marginTop: 16 }}>
            <label className={styles.label}>Tipo de instalação</label>
            {/* Cada telhado tem um icone porque a escolha e' visual na cabeca de
                quem instala — ele "ve" o telhado antes de ler a palavra. */}
            <div style={{ marginTop: 6 }}>
              <Escolhas colunas={4}>
                {TIPOS_TELHADO.map((t) => {
                  const Ic = ICONE_TELHADO[t] ?? Home;
                  const selected = fields.tipo_telhado === t;
                  return (
                    <Escolha key={t} on={selected} icone={Ic}
                      onClick={() => setField('tipo_telhado', selected ? '' : t)}
                      titulo={t} />
                  );
                })}
              </Escolhas>
            </div>
          </div>
        </div>

        {/* FOTO DO TELHADO */}
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>Foto do telhado (opcional)</h2>
          <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 10 }}>
            Se enviar foto real do telhado, ganha autoridade — cliente vê que você esteve lá. Sem foto, a proposta sai limpa sem essa seção.
          </p>
          {fields.foto_telhado_b64 ? (
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <img
                src={fields.foto_telhado_b64}
                alt="Foto do telhado"
                style={{ width: 180, height: 120, objectFit: 'cover', borderRadius: 10, border: '1px solid var(--color-border)' }}
              />
              <button
                type="button"
                onClick={() => setField('foto_telhado_b64', '')}
                style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #EF4444', background: 'transparent', color: 'var(--ink-red)', cursor: 'pointer', fontSize: 13 }}
              >
                Remover foto
              </button>
            </div>
          ) : (
            <label style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              padding: '32px 20px',
              border: '2px dashed var(--color-border)',
              borderRadius: 12,
              cursor: 'pointer',
              color: 'var(--color-text-muted)',
              fontSize: 14,
            }}>
              Selecionar arquivo do dispositivo
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.webp,.heic,.heif"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const b64 = await compressImage(file);
                    setField('foto_telhado_b64', b64);
                  } catch {
                    alert('Erro ao processar imagem. Tente outra.');
                  }
                }}
              />
            </label>
          )}
        </div>

        {/* INVESTIMENTO */}
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>Investimento</h2>
          <div className={styles.grid2}>
            <div className={styles.field}>
              <label className={styles.label}>Preço do projeto (R$) *</label>
              <input type="text" inputMode="numeric" value={fields.investimento} onChange={e => { setField('investimento', maskMoeda(e.target.value)); clearFaltando('investimento'); }} placeholder="Ex: 22.000,00" className="input-field" required {...invalidProps('investimento')} />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Desconto especial à vista (R$)</label>
              <input type="text" inputMode="numeric" value={fields.preco_avista} onChange={e => setField('preco_avista', maskMoeda(e.target.value))} placeholder="Ex: 21.300,00 (opcional)" className="input-field" />
            </div>
          </div>
          <div style={{
            marginTop: 16,
            padding: '14px 16px',
            borderRadius: 12,
            background: 'rgba(245,158,11,0.06)',
            border: '1px solid rgba(245,158,11,0.25)',
          }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text)', marginBottom: 4 }}>
              Formas de pagamento que aparecem na proposta
            </div>
            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginBottom: 12 }}>
              {invNum > 0
                ? 'Marque o que o cliente vai ver. Desmarcar esconde da proposta gerada.'
                : 'Preencha o preço do projeto acima pra ver os valores das parcelas.'}
            </div>

            {/* À VISTA */}
            <PagGrupo
              checked={fields.pag_vista}
              onToggle={(v) => setField('pag_vista', v)}
              titulo="À vista"
              valor={invNum > 0
                ? `R$ ${(parseBRL(fields.preco_avista) > 0 && parseBRL(fields.preco_avista) < invNum ? parseBRL(fields.preco_avista) : invNum).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : '—'}
            />

            {/* CARTÃO DE CRÉDITO — 1x a 21x, cada uma com taxa editável ao lado */}
            <PagGrupo
              checked={fields.pag_cartao}
              onToggle={(v) => setField('pag_cartao', v)}
              titulo="Cartão de crédito"
            >
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)', padding: '2px 6px 8px', lineHeight: 1.4 }}>
                <strong>Obs:</strong> taxa padronizada — adeque a sua realidade no campo de taxa ao lado de cada parcela.
              </div>
              {Array.from({ length: 21 }, (_, i) => i + 1).map((n) => {
                const ativoKey = `pag_cartao_${n}` as keyof typeof fields;
                const taxaKey = `taxa_cartao_${n}` as keyof typeof fields;
                const taxaPct = parseTaxa(String(fields[taxaKey] || ''));
                const valor = valorParcela(n, taxaPct);
                return (
                  <PagSubItemTaxa
                    key={n}
                    checked={Boolean(fields[ativoKey])}
                    onToggle={(v) => setField(ativoKey, v as never)}
                    label={`${n}x`}
                    taxa={String(fields[taxaKey] || '')}
                    onTaxaChange={(v) => setField(taxaKey, v as never)}
                    valor={invNum > 0 ? `R$ ${valor.toLocaleString('pt-BR')}/mês` : '—'}
                  />
                );
              })}
            </PagGrupo>

            {/* FINANCIAMENTO — botões de 12x a 96x, outro prazo até 120x, carência em dias, data da 1ª parcela e parcela digitada */}
            <PagGrupo
              checked={fields.pag_fin}
              onToggle={(v) => setField('pag_fin', v)}
              titulo="Financiamento"
              subtitulo={`${carenciaDias(comCarenciaPadrao(fields as unknown as DadosFin))} dias de carência`}
            >
              <div style={{ fontSize: 11, color: 'var(--color-text-muted)', padding: '2px 6px 8px', lineHeight: 1.4 }}>
                <strong>Obs:</strong> taxa mensal padrão 2,2% a.m. — adeque a sua realidade no campo de taxa de cada prazo.
              </div>
              {baseFin && (
                <FinanciamentoCampos
                  dados={fields as unknown as DadosFin}
                  onPatch={mudarFin}
                  investimento={invNum}
                  baseIso={baseFin}
                  taxaPorPrazo
                />
              )}
            </PagGrupo>

            {/* ENTRADA + SALDO — integrador define entrada e modo de quitação do restante */}
            <PagGrupo
              checked={fields.pag_entrada}
              onToggle={(v) => setField('pag_entrada', v)}
              titulo="Entrada + saldo"
              subtitulo="integrador define o valor"
            >
              <div style={{ display: 'grid', gap: 10, padding: '4px 0 2px' }}>
                <div className={styles.field}>
                  <label className={styles.label} style={{ fontSize: 12 }}>Entrada (R$)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={fields.entrada_valor}
                    onChange={(e) => setField('entrada_valor', maskMoeda(e.target.value))}
                    placeholder="Ex: 5.000,00"
                    className="input-field"
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label} style={{ fontSize: 12 }}>
                    Restante {invNum > 0 && entradaValor > 0 ? `(R$ ${entradaRestante.toLocaleString('pt-BR')})` : ''}
                  </label>
                  <select
                    value={fields.entrada_modo}
                    onChange={(e) => setField('entrada_modo', e.target.value as typeof fields.entrada_modo)}
                    className="input-field"
                  >
                    {/* Ordem de tempo: o ato do contrato e' o marco mais cedo. */}
                    {(['contrato', 'dias', 'entrega', 'montagem', 'liberacao'] as const).map((m) => (
                      <option key={m} value={m}>{ENTRADA_MODO_LABEL[m]}</option>
                    ))}
                  </select>
                  {fields.entrada_modo === 'dias' && (
                    <input
                      type="text"
                      inputMode="numeric"
                      value={fields.entrada_dias}
                      onChange={(e) => setField('entrada_dias', e.target.value)}
                      placeholder="30"
                      className="input-field"
                      style={{ marginTop: 6 }}
                    />
                  )}
                </div>
              </div>
            </PagGrupo>

            {/* PAGAMENTO CUSTOMIZADO — texto livre */}
            <div style={{
              background: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              borderRadius: 8,
              padding: '10px 12px',
              marginBottom: 8,
            }}>
              <label style={{ display: 'block', fontWeight: 700, fontSize: 13, color: 'var(--color-text)', marginBottom: 6 }}>
                Outro tipo de pagamento
              </label>
              <input
                type="text"
                value={fields.pag_custom}
                onChange={(e) => setField('pag_custom', e.target.value)}
                placeholder='Ex: "Boleto em 5x sem juros" ou "Permuta + saldo em 90 dias"'
                className="input-field"
                style={{ width: '100%' }}
              />
              <span style={{ display: 'block', fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                Se preenchido, vai aparecer como um card extra na proposta. Deixe vazio pra esconder.
              </span>
            </div>
          </div>
          <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 8 }}>
            Payback calculado automaticamente baseado no kWp, UF e inflação configurada abaixo. Geração mensal usa o valor que você preencheu na seção Sistema (vazio = calcula via HSP da cidade).
          </p>
        </div>

        {/* FIO B (só a Completa + Banco): opcional, desligado por padrão. */}
        {modelo === 4 && (
          <div className={styles.section}>
            <h2 className={styles.sectionTitle}>Fio B</h2>
            <label className={`${styles.opcaoCaixa} ${fields.fio_b_mostrar ? styles.opcaoCaixaOn : ''}`}>
              <input type="checkbox" checked={fields.fio_b_mostrar} onChange={e => { setField('fio_b_mostrar', e.target.checked); clearFaltando('fio_b_tarifa'); }} />
              <span className={styles.opcaoTexto}>Mostrar o Fio B na proposta</span>
            </label>
            {fields.fio_b_mostrar && (
              <div className={styles.grid2}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="fio-b-tarifa">Fio B da concessionária (R$/kWh)</label>
                  <input id="fio-b-tarifa" type="text" inputMode="decimal" className="input-field" autoComplete="off" placeholder="Ex: 0,28"
                    value={fields.fio_b_tarifa}
                    onChange={e => { setField('fio_b_tarifa', soDecimal(e.target.value)); clearFaltando('fio_b_tarifa'); setErroFioB(''); }}
                    {...invalidProps('fio_b_tarifa')} />
                  <span className={styles.enderecoDica}>Está na tabela de tarifas da sua concessionária, na TUSD Fio B. Exemplo: 0,28.</span>
                  {erroFioB && <p className="error-message" role="alert" style={{ margin: 0 }}>{erroFioB}</p>}
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="fio-b-simultaneidade">Simultaneidade</label>
                  <div className={styles.faixaLinha}>
                    <input id="fio-b-simultaneidade" type="range" min={0} max={100} step={5} className={styles.faixa}
                      value={Number(simultaneidadeDe(fields, '30'))}
                      aria-describedby="fio-b-simultaneidade-ajuda fio-b-simultaneidade-efeito"
                      onChange={e => setField('fio_b_simultaneidade_pct', e.target.value)} />
                    <output htmlFor="fio-b-simultaneidade" className={styles.faixaValor}>{simultaneidadeDe(fields, '30')}%</output>
                  </div>
                  <span id="fio-b-simultaneidade-ajuda" className={styles.enderecoDica}>Parte da geração usada na hora, que não vai para a rede e não paga Fio B. Em casa costuma ficar entre 20% e 40%.</span>
                  <span id="fio-b-simultaneidade-efeito" className={styles.orientacaoPequena}>{100 - Number(simultaneidadeDe(fields, '30'))}% da geração vai para a rede.</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* DETALHES EDITÁVEIS (abertos por padrão — afetam payback/economia) */}
        <details className={styles.section} style={{ cursor: 'pointer' }} open>
          <summary style={{
            listStyle: 'none',
            fontSize: 15,
            fontWeight: 700,
            color: 'var(--color-text)',
            padding: '4px 0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}>
            <span>Tarifa, taxa mínima, iluminação pública, prazo e validade</span>
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)', fontWeight: 500 }}>
              ajuste por região se preciso
            </span>
          </summary>
          <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '10px 0 14px' }}>
            Tarifa muda por região e concessionária. Os outros valores funcionam pra maioria dos casos.
          </p>
          <div className={styles.grid2}>
            <div className={styles.field}>
              <label className={styles.label}>Tarifa de energia (R$/kWh)</label>
              <input type="text" inputMode="decimal" value={fields.tarifa_kwh} onChange={e => setField('tarifa_kwh', e.target.value)} placeholder="vazio = default do estado" className="input-field" />
              <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                Ex: MG ≈ 1,20 · SP ≈ 0,92 · BA ≈ 0,99. Olha a conta de luz do cliente pra ser exato.
              </span>
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Taxa mínima da concessionária (R$/mês)</label>
              <input type="text" inputMode="decimal" value={fields.taxa_minima} onChange={e => setField('taxa_minima', e.target.value)} placeholder="90" className="input-field" />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Iluminação pública (R$/mês)</label>
              <input type="text" inputMode="decimal" value={fields.iluminacao_publica} onChange={e => setField('iluminacao_publica', e.target.value)} placeholder="Ex: 25,90" className="input-field" />
              <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                Taxa da prefeitura que vem na conta. Continua depois do solar.
              </span>
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Prazo de instalação (dias úteis)</label>
              <input type="text" inputMode="numeric" value={fields.prazo_instalacao_dias} onChange={e => setField('prazo_instalacao_dias', e.target.value)} placeholder="45" className="input-field" />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Validade da proposta (dias)<InfoHint>Dias corridos que a proposta vale, contados da emissão. Aparece no cabeçalho com a data limite e congela ali — proposta antiga não se renova sozinha. Vazio = 7 dias.</InfoHint></label>
              <input type="text" inputMode="numeric" maxLength={4} value={fields.validade_dias} onChange={e => setField('validade_dias', e.target.value.replace(/\D/g, ''))} placeholder="7" className="input-field" />
              <span style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                {validadeLabel ? `Sai na proposta: "${validadeLabel}"` : 'Vazio = 7 dias.'}
              </span>
            </div>
          </div>
        </details>

        {error && <p className="error-message">{error}</p>}
        <button type="submit" className={`btn-primary ${styles.generateBtn}`} disabled={generating || !clienteNome.trim()}>
          {editando
            ? (generating ? 'Atualizando...' : 'Atualizar Proposta')
            : (generating ? 'Gerando...' : 'Gerar Proposta')}
        </button>
      </form>
    </div>
  );
}

// Linha do rodapé: checkbox (sai ou não sai no documento) + o texto editável.
// Desmarcado não apaga o que está escrito — remarcar devolve o valor de antes.
function RodapeCampo({
  checked, onToggle, titulo, subtitulo, value, onChange, placeholder, padrao, inputMode,
}: {
  checked: boolean;
  onToggle: (v: boolean) => void;
  titulo: string;
  subtitulo?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  padrao?: string;
  inputMode?: 'text' | 'tel' | 'numeric';
}) {
  // Telefone e CNPJ comparam por dígito: pontuação diferente não é edição.
  const norm = (s: string) => (inputMode === 'text' || !inputMode ? s.trim() : s.replace(/\D/g, ''));
  const alterado = Boolean(padrao) && norm(value) !== norm(padrao as string);
  return (
    <div style={{
      background: 'var(--color-surface)',
      border: '1px solid var(--color-border)',
      borderRadius: 8,
      padding: '10px 12px',
      marginBottom: 8,
      opacity: checked ? 1 : 0.55,
    }}>
      {/* 21px de altura era menor que o dedo. O texto nao muda de lugar: o
          minHeight so' abre respiro em volta. */}
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, cursor: 'pointer', userSelect: 'none' }}>
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onToggle(e.target.checked)}
          style={{ width: 17, height: 17, accentColor: 'var(--color-primary)', cursor: 'pointer', margin: 0 }}
        />
        <span style={{ flex: 1, fontWeight: 700, fontSize: 13, color: 'var(--color-text)' }}>
          {titulo}{subtitulo && <span style={{ fontWeight: 500, color: 'var(--color-text-muted)', fontSize: 11 }}> · {subtitulo}</span>}
        </span>
        {!checked && <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>não sai na proposta</span>}
      </label>
      <div style={{ marginTop: 8, paddingLeft: 27 }}>
        <input
          type="text"
          inputMode={inputMode || 'text'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          disabled={!checked}
          className="input-field"
          style={{ width: '100%' }}
        />
        {alterado && checked && (
          <button
            type="button"
            onClick={() => onChange(padrao as string)}
            style={{ ...btn('ghost'), padding: '4px 0', fontSize: 11, marginTop: 4 }}
          >
            ↺ voltar pro cadastro ({padrao})
          </button>
        )}
      </div>
    </div>
  );
}

function PagGrupo({
  checked, onToggle, titulo, subtitulo, valor, children,
}: {
  checked: boolean;
  onToggle: (v: boolean) => void;
  titulo: string;
  subtitulo?: string;
  valor?: string;
  children?: React.ReactNode;
}) {
  return (
    <div style={{
      background: 'var(--color-surface)',
      border: '1px solid var(--color-border)',
      borderRadius: 8,
      padding: '10px 12px',
      marginBottom: 8,
      opacity: checked ? 1 : 0.55,
    }}>
      {/* 21px de altura era menor que o dedo. O texto nao muda de lugar: o
          minHeight so' abre respiro em volta. */}
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, cursor: 'pointer', userSelect: 'none' }}>
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onToggle(e.target.checked)}
          style={{ width: 17, height: 17, accentColor: 'var(--color-primary)', cursor: 'pointer', margin: 0 }}
        />
        <span style={{ flex: 1, fontWeight: 700, fontSize: 13, color: 'var(--color-text)' }}>
          {titulo}{subtitulo && <span style={{ fontWeight: 500, color: 'var(--color-text-muted)', fontSize: 11 }}> · {subtitulo}</span>}
        </span>
        {valor && <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--color-text)' }}>{valor}</span>}
      </label>
      {children && (
        <div style={{ marginTop: 8, paddingLeft: 27, display: 'grid', gap: 4, pointerEvents: checked ? 'auto' : 'none' }}>
          {children}
        </div>
      )}
    </div>
  );
}

function PagSubItemTaxa({
  checked, onToggle, label, taxa, onTaxaChange, valor,
}: {
  checked: boolean;
  onToggle: (v: boolean) => void;
  label: string;
  taxa: string;
  onTaxaChange: (v: string) => void;
  valor: string;
}) {
  const idCx = useId();
  return (
    <div style={{
      display: 'grid',
      gridTemplateColumns: '92px 110px 1fr',
      alignItems: 'center',
      gap: 10,
      padding: '4px 6px',
      borderRadius: 6,
      opacity: checked ? 1 : 0.6,
    }}>
      {/* Esta linha e' um DIV, nao um label — entao a caixinha de 15px era o
          unico ponto clicavel de uma linha de 54px. A linha nao pode virar
          label inteira porque tem o campo da taxa dentro (clicar pra digitar
          desmarcaria a parcela). A saida e' um rotulo cobrindo a caixa E o
          "1x" numa coluna so': 92x40 de alvo, e o campo da taxa fica de fora. */}
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, cursor: 'pointer', userSelect: 'none' }}>
        <input
          id={idCx}
          type="checkbox"
          checked={checked}
          onChange={(e) => onToggle(e.target.checked)}
          style={{ width: 18, height: 18, accentColor: 'var(--color-primary)', cursor: 'pointer', margin: 0 }}
        />
        <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--color-text)' }}>{label}</span>
      </label>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <input
          type="text"
          inputMode="decimal"
          value={taxa}
          onChange={(e) => onTaxaChange(e.target.value)}
          className="input-field"
          style={{ width: 76, minHeight: 40, padding: '8px 8px', fontSize: 13, textAlign: 'right' }}
          placeholder="0,00"
        />
        <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>%</span>
      </div>
      <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-text)', textAlign: 'right' }}>{valor}</span>
    </div>
  );
}

function btn(variant: 'primary' | 'outline' | 'ghost' | 'whatsapp'): React.CSSProperties {
  const base: React.CSSProperties = {
    padding: '8px 14px',
    borderRadius: 8,
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
    border: '1px solid transparent',
    transition: 'all 0.15s',
  };
  if (variant === 'primary') return { ...base, background: 'var(--color-primary, #F59E0B)', color: '#0F172A' };
  if (variant === 'whatsapp') return { ...base, background: '#25D366', color: '#fff' };
  if (variant === 'outline') return { ...base, background: 'transparent', color: 'var(--color-text)', border: '1px solid var(--color-border)' };
  return { ...base, background: 'transparent', color: 'var(--color-text-muted)' };
}

/** Miniatura de uma foto salva na tela Empresa. Se a URL assinada falhar, o espaço continua e a imagem some. */
function FotoEmpresa({ url, legenda }: { url?: string; legenda?: string }) {
  const [quebrada, setQuebrada] = useState(false);
  return (
    <li className={styles.faixaMini}>
      <div className={styles.faixaMiniQuadro}>
        {url && !quebrada && (
          <img src={url} alt={legenda || 'Foto de obra'} className={styles.faixaMiniImg} onError={() => setQuebrada(true)} />
        )}
      </div>
      {legenda && <span className={styles.faixaMiniLegenda}>{legenda}</span>}
    </li>
  );
}
