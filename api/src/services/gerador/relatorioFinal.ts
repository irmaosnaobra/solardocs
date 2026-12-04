// ─────────────────────────────────────────────────────────────────────
// RELATÓRIO FINAL da venda solar (Jornada, 18/11/2026): o PDF que resume a venda para a homologação, gerado no servidor como o Book da obra
// (mesmo Chromium, `abrirNavegador`, JavaScript desligado, teto de 8 MB).
//
// `relatorioFinalHtml` é PURA: monta o HTML de uma entrada já pronta e escapa todo texto. A entrada NUNCA leva dinheiro (valor, pagamento,
// entrada, parcela), contrato assinado nem recibo; quem monta a entrada (`routes/geradorJornadaRelatorioFinal.ts`) escolhe só o que cabe aqui.
// O fim do arquivo lê o registro do PDF e assina a URL (bucket privado `cadastros-venda`), como o Book.
// ─────────────────────────────────────────────────────────────────────
import { assinarArquivoBruto, lerJsonBruto } from './cadastroVendaBanco';
import type { EquipamentoProposta } from './trelloVendaSolar';
import { kitEfetivo, type KitEditado } from './kitEditado';
import type { VistoriaObra } from './jornadaObra';
import type { EquipamentoFinal, EquipLinha } from './equipamentoFinal';

export const TETO_RELATORIO_BYTES = 8 * 1024 * 1024;
export const caminhoRelatorioPdf = (card: number): string => `vendasolar/${card}.relatorio.pdf`;
export const caminhoRelatorioJson = (card: number): string => `vendasolar/${card}.relatorio.json`;
/** A chave do anexo do relatório no registro do envio ao Trello (`anexados`): própria, para nunca repetir o anexo. */
export const CHAVE_ANEXO_RELATORIO = 'relatorio_final';

const esc = (v: unknown): string =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export interface KitVendido {
  placas: string; inversor: string; kwp: number | null; faltando: Array<'placas' | 'inversor'>;
  /** Os itens que vieram do texto escrito à mão (`kit_texto`): a tela mostra o texto com Editar. */
  manual: Array<'placas' | 'inversor'>;
  /** Os itens que vieram do kit EDITADO da venda (`venda.kit`, a venda real): valem mais que a proposta e que o texto. */
  editado: Array<'placas' | 'inversor'>;
}

/**
 * O kit em texto ("14 × Canadian CS7N 590 W", "1 × Growatt 10K"); '' no item que o equipamento não traz. A potência só entra se o nome do modelo ainda não a traz
 * ("Canadian 550 W" + 550 W vira "550 W 550 W"): a mesma guarda de `docsCliente`.
 */
export function textoDoKit(e: EquipamentoProposta | null): { placas: string; inversor: string } {
  const q = (n: number | null): string => (n ? `${n} × ` : '');
  return {
    placas: e ? `${q(e.qtdPlacas)}${[e.modeloPlaca, e.potPlaca && !/\d\s*w/i.test(e.modeloPlaca) ? `${e.potPlaca} W` : ''].filter(Boolean).join(' ')}`.trim().replace(/\s*×$/, '') : '',
    inversor: e ? `${q(e.qtdInversor)}${e.inversor}`.trim().replace(/\s*×$/, '') : '',
  };
}

/**
 * O kit vendido, item a item: o kit editado da venda (`kitEditado`) > a proposta ligada completa > o texto escrito à mão (`kitTexto`) > a proposta incompleta.
 * `faltando` lista o que não tem dado completo nem texto. `kwpDados` é o kWp gravado na proposta, se houver. Sem proposta, só o texto ou o kit editado.
 * Com as placas editadas o kWp é quantidade x potência da edição (ou da proposta, se o modelo é o mesmo); sem potência conhecida fica null, nunca o kWp velho da proposta.
 */
export function kitVendido(
  proposta: EquipamentoProposta | null, kwpDados: unknown, kitTexto?: { placas?: string; inversor?: string } | null, kitEditado?: KitEditado | null,
): KitVendido {
  const e = kitEfetivo(proposta, kitEditado);
  const daProposta = textoDoKit(e);
  const completo = { placas: !!(e?.qtdPlacas && e.modeloPlaca), inversor: !!(e?.qtdInversor && e.inversor) };
  const texto = (k: 'placas' | 'inversor'): string => (kitTexto?.[k] ?? '').trim();
  const faltando: Array<'placas' | 'inversor'> = [];
  const manual: Array<'placas' | 'inversor'> = [];
  const editado: Array<'placas' | 'inversor'> = [];
  const escolhe = (k: 'placas' | 'inversor'): string => {
    if (kitEditado?.[k]) { editado.push(k); return daProposta[k]; }
    if (completo[k]) return daProposta[k];
    if (texto(k)) { manual.push(k); return texto(k); }
    faltando.push(k);
    return daProposta[k];   // o que a proposta tem, mesmo incompleto, só para mostrar
  };
  const placas = escolhe('placas');
  const inversor = escolhe('inversor');
  const dados = Number(kwpDados);
  const calculado = e?.qtdPlacas && e.potPlaca ? Math.round(e.qtdPlacas * e.potPlaca) / 1000 : null;
  const kwp = kitEditado?.placas ? calculado : (Number.isFinite(dados) && dados > 0 ? dados : calculado);
  return { placas, inversor, kwp, faltando, manual, editado };
}

/** O kit COMPRADO (o equipamento final): uma linha por item com fornecedor e documento, e o que mudou em relação ao contrato. Sem dinheiro. */
export interface KitComprado { linhas: Array<[string, string]>; diferencas: string[] }

/**
 * `null` quando não há compra (o relatório sai como antes). Só entram as linhas que vieram da Compra (a categoria que ainda é da proposta já está em "Kit vendido").
 * `diferencas` são as de `equipamentoFinal` ("placa: X no lugar de Y"): o comprado primeiro, o contrato depois.
 */
export function kitComprado(ef: EquipamentoFinal | null | undefined): KitComprado | null {
  if (!ef || ef.origem !== 'compra') return null;
  const linha = (rotulo: string, l: EquipLinha): [string, string] => {
    const desc = (l.descricao || [l.marca, l.modelo].filter(Boolean).join(' ')).trim();
    const pot = l.potencia_w ? `${l.potencia_w} W` : l.potencia_kw ? `${String(l.potencia_kw).replace('.', ',')} kW` : '';
    // Duas linhas na célula: o item e a potência; depois o fornecedor e o documento ("NF 123" com espaço sem quebra, para não partir).
    const l1 = [`${l.quantidade ? `${String(l.quantidade).replace('.', ',')} × ` : ''}${desc}`.trim(), pot && !/\d\s*k?w/i.test(desc) ? pot : ''].filter(Boolean).join(' · ');
    const l2 = [l.fornecedor ? `Fornecedor: ${l.fornecedor}` : '', l.documento ? `Documento: ${l.documento.replace(/^NF /, `NF${NBSP}`)}` : ''].filter(Boolean).join(' · ');
    return [rotulo, [l1, l2].filter(Boolean).join('\n')];
  };
  const linhas: Array<[string, string]> = [
    ...ef.modulos.filter((l) => l.origem === 'compra').map((l) => linha('Placas', l)),
    ...ef.inversores.filter((l) => l.origem === 'compra').map((l) => linha('Inversor', l)),
    ...ef.estruturas.map((l) => linha('Estrutura', l)),
  ];
  return linhas.length ? { linhas, diferencas: ef.diferencas } : null;
}

const NBSP = String.fromCharCode(0xa0);
const CONCLUSAO: Record<string, string> = { ok: 'Apto para instalação', adeq: 'Apto com adequações', nao: 'Não apto no momento' };
const ROTULOS_VISTORIA = {
  raiz: [['data', 'Data'], ['quem', 'Quem fez'], ['acomp', 'Quem acompanhou'], ['obs', 'Observações']],
  telhado: [['tipo', 'Tipo'], ['estado', 'Estado'], ['orient', 'Orientação da água'], ['incl', 'Inclinação'], ['area', 'Área útil livre'], ['sombra', 'Sombreamento'], ['estr', 'Estrutura'], ['acesso', 'Acesso ao telhado']],
  entrada: [['padrao', 'Padrão'], ['tensao', 'Tensão'], ['disj', 'Disjuntor geral'], ['apto', 'Padrão apto a receber'], ['aterr', 'Aterramento'], ['quadro', 'Espaço no quadro']],
  inversor: [['local', 'Local do inversor'], ['dist', 'Distância ao quadro'], ['abrig', 'Abrigado de sol e chuva'], ['wifi', 'Sinal de Wi-Fi']],
} as const;

/** O resumo da vistoria: só os campos PREENCHIDOS, por grupo (fotos ficam de fora; as miniaturas saem em outra seção). */
export function resumoDaVistoria(v: VistoriaObra | null): Array<{ grupo: string; campos: Array<[string, string]> }> {
  if (!v) return [];
  const cheio = (x: unknown): string => (typeof x === 'string' ? x.trim() : '');
  const raiz: Array<[string, string]> = [];
  for (const [k, r] of ROTULOS_VISTORIA.raiz) if (cheio(v[k])) raiz.push([r, cheio(v[k])]);
  if (cheio(v.concl)) raiz.push(['Conclusão', CONCLUSAO[v.concl] ?? v.concl]);
  if (v.adeq?.length) raiz.push(['Adequações', v.adeq.filter(Boolean).join('; ')]);
  const grupos: Array<{ grupo: string; campos: Array<[string, string]> }> = [{ grupo: 'Vistoria', campos: raiz }];
  for (const [g, rotulo] of [['telhado', 'Telhado'], ['entrada', 'Padrão de entrada'], ['inversor', 'Local do inversor']] as const) {
    const campos: Array<[string, string]> = [];
    for (const [k, r] of ROTULOS_VISTORIA[g]) { const x = cheio((v[g] as Record<string, unknown> | undefined)?.[k]); if (x) campos.push([r, x]); }
    grupos.push({ grupo: rotulo, campos });
  }
  return grupos.filter((x) => x.campos.length);
}

export interface EntradaRelatorio {
  cliente: string; codigo: string | null; emitidoEm: string;
  secoes: Array<{ numero: number; titulo: string; campos: Array<{ rotulo: string; valor: string }> }>;
  kit: KitVendido | null;
  /** O kit comprado (a Compra da obra), ao lado do vendido; ausente ou null = sem compra. */
  kitComprado?: KitComprado | null;
  excedente: { tem: boolean | null; linhas: Array<{ papel: string; uc: string; titular: string; pct: number | null }> };
  vistoria: Array<{ grupo: string; campos: Array<[string, string]> }>;
  /** `link`: a linha traz uma URL (o link do local no lugar do KMZ): só a célula dela quebra em qualquer ponto, para não vazar da página. */
  documentos: Array<{ rotulo: string; data: string; link?: boolean }>;
  fotos: Array<{ legenda: string; url: string }>;
  larguraFoto: '31%' | '15%';
}

const tabela = (linhas: Array<[string, string]>, quebra: ReadonlySet<number> = new Set(), multilinha = false): string =>
  linhas.length ? `<table>${linhas.map((x, i) => `<tr><td${quebra.has(i) ? ' style="overflow-wrap:anywhere;word-break:break-all"' : ''}>${esc(x[0])}</td><td${multilinha ? ' style="white-space:pre-line"' : ''}>${esc(x[1])}</td></tr>`).join('')}</table>` : '<p class="v">Nada preenchido.</p>';

export function relatorioFinalHtml(e: EntradaRelatorio): string {
  const estilo = '<style>@page{size:A4;margin:14mm}body{font:12px/1.45 Georgia,serif;color:#111}h1{font-size:21px;margin:0 0 2px}h2{font-size:14px;margin:16px 0 5px;border-bottom:1px solid #111}'
    + 'h3{font-size:12px;margin:8px 0 2px}table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #ddd;padding:2px 4px;vertical-align:top}td:first-child{width:34%;color:#444}'
    + `.v{color:#666}.g{display:flex;flex-wrap:wrap;gap:6px}.g figure{margin:0;width:${e.larguraFoto}}.g img{width:100%;height:auto;max-height:150px;object-fit:cover}.g figcaption{font-size:10px;color:#444}</style>`;
  const fotos = e.fotos.filter((f) => typeof f.url === 'string' && f.url.startsWith('https://'));
  const data = e.emitidoEm ? `${e.emitidoEm.slice(8, 10)}/${e.emitidoEm.slice(5, 7)}/${e.emitidoEm.slice(0, 4)}` : '';
  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' + estilo + '</head><body>'
    + `<h1>Relatório final${e.codigo ? ` · ${esc(e.codigo)}` : ''}</h1><p>${esc(e.cliente)}${data ? ` · emitido em ${esc(data)}` : ''}</p>`
    + e.secoes.filter((s) => s.campos.length).map((s) => `<h2>${esc(s.titulo)}</h2>${tabela(s.campos.map((c) => [c.rotulo, c.valor] as [string, string]))}`).join('')
    + '<h2>Kit vendido</h2>'
    + tabela(e.kit ? ([['Placas', e.kit.placas], ['Inversor', e.kit.inversor], ['Potência', e.kit.kwp ? `${String(e.kit.kwp).replace('.', ',')} kWp` : '']] as Array<[string, string]>).filter((x) => x[1]) : [])
    + (e.kitComprado ? `<h2>Kit comprado</h2>${tabela([...e.kitComprado.linhas, ...e.kitComprado.diferencas.map((d) => ['Diferente do contrato', d] as [string, string])], new Set(), true)}` : '')
    + '<h2>Excedente e rateio</h2>'
    + (e.excedente.tem === null ? '<p class="v">Não informado.</p>' : e.excedente.tem === false ? '<p>Sem excedente para outras contas.</p>'
      : tabela(e.excedente.linhas.map((l) => [`${l.papel === 'geradora' ? 'Geradora' : 'Beneficiária'} · UC ${l.uc}`, `${l.titular}${l.pct !== null ? ` · ${String(l.pct).replace('.', ',')}%` : ''}`] as [string, string])))
    + '<h2>Vistoria</h2>'
    + (e.vistoria.length ? e.vistoria.map((g) => `<h3>${esc(g.grupo)}</h3>${tabela(g.campos)}`).join('') : '<p class="v">Relatório de vistoria não preenchido.</p>')
    + (fotos.length ? `<h2>Fotos da vistoria</h2><div class="g">${fotos.map((f) => `<figure><img src="${esc(f.url)}" alt=""><figcaption>${esc(f.legenda)}</figcaption></figure>`).join('')}</div>` : '')
    + '<h2>Documentos e arquivos</h2>'
    + (e.documentos.length ? tabela(e.documentos.map((d) => [d.rotulo, d.data] as [string, string]), new Set(e.documentos.flatMap((d, i) => (d.link ? [i] : [])))) : '<p class="v">Nenhum arquivo anexado.</p>')
    + '</body></html>';
}

// ── Daqui para baixo NÃO é puro: o registro e a URL do PDF no bucket privado ───────────────────────────────────────────────────────

export interface MetaRelatorio { v: 1; gerado_em: string; por: string; tamanho: number; sha256: string }

/** O PDF e o registro dele, se existirem: `{ url, gerado_em }`. Erro de leitura sobe (quem chama decide). */
export async function lerRelatorioFinal(card: number, segundos = 600): Promise<{ url: string; gerado_em: string } | null> {
  const v = await lerJsonBruto(caminhoRelatorioJson(card));
  const o = v && typeof v === 'object' ? v as Record<string, unknown> : null;
  if (!o || o.v !== 1 || typeof o.gerado_em !== 'string') return null;
  const url = await assinarArquivoBruto(caminhoRelatorioPdf(card), segundos);
  return url ? { url, gerado_em: o.gerado_em } : null;
}
