// ─────────────────────────────────────────────────────────────────────
// KIT EDITADO da venda real (Jornada, etapa 1): o que a pessoa corrigiu em placas e inversor quando a negociação mudou o que a proposta aceita traz.
// Mora em `privado.venda.kit` e VALE MAIS que a proposta e que o texto escrito à mão (`kit_texto`). Sem dinheiro. PURO: nada de banco nem de rota.
//   - `lerPatchKit`: valida o corpo do PUT /venda (formato fechado; chave desconhecida = recusa).
//   - `aplicarPatchKit`: junta o pedido ao que já está gravado (`null` remove só aquele item; item ausente não mexe).
//   - `normalizarKit`: lê o que está gravado, descartando o que não for válido, com as chaves sempre na mesma ordem.
//   - `kitEfetivo`: a proposta com o kit editado por cima (o que o contrato e o relatório devem usar).
// ─────────────────────────────────────────────────────────────────────
import type { EquipamentoProposta } from './trelloVendaSolar';

export interface KitEditado {
  placas?: { qtd: number; modelo: string; potencia_w?: number };
  inversor?: { qtd: number; modelo: string };
}
/** O pedido do PUT: item ausente = não mexe; `null` = remove só aquele item. */
export interface PatchKit { placas?: KitEditado['placas'] | null; inversor?: KitEditado['inversor'] | null }

export const KIT_QTD_MAX = 9999;
export const KIT_MODELO_MAX = 120;
export const KIT_POTENCIA_MAX = 2000;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const inteiro = (v: unknown, min: number, max: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null);
/** Texto aparado de 1 a 120 caracteres, sem caractere de controle; fora disso, null (recusa, não corta). */
const modeloDe = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return t.length >= 1 && t.length <= KIT_MODELO_MAX ? t : null;
};
const soChaves = (o: Record<string, unknown>, ok: readonly string[]): boolean => Object.keys(o).every((k) => ok.includes(k));

function placasDe(v: unknown): NonNullable<KitEditado['placas']> | null {
  const o = obj(v);
  if (!o || !soChaves(o, ['qtd', 'modelo', 'potencia_w'])) return null;
  const qtd = inteiro(o.qtd, 1, KIT_QTD_MAX);
  const modelo = modeloDe(o.modelo);
  const semPot = o.potencia_w === undefined || o.potencia_w === null;
  const pot = semPot ? null : inteiro(o.potencia_w, 1, KIT_POTENCIA_MAX);
  if (qtd === null || modelo === null || (!semPot && pot === null)) return null;
  return pot === null ? { qtd, modelo } : { qtd, modelo, potencia_w: pot };
}
function inversorDe(v: unknown): NonNullable<KitEditado['inversor']> | null {
  const o = obj(v);
  if (!o || !soChaves(o, ['qtd', 'modelo'])) return null;
  const qtd = inteiro(o.qtd, 1, KIT_QTD_MAX);
  const modelo = modeloDe(o.modelo);
  return qtd === null || modelo === null ? null : { qtd, modelo };
}

/**
 * Qual campo do kit está errado, para a tela marcar o certo: 'qtd', 'modelo' ou 'potencia' (o primeiro, em placas e depois inversor).
 * Formato fora do esperado (chave desconhecida, item que não é objeto) = undefined: o erro é do pedido, não de um campo.
 */
export function campoInvalidoDoKit(raw: unknown): 'qtd' | 'modelo' | 'potencia' | undefined {
  const o = obj(raw);
  if (!o || !soChaves(o, ['placas', 'inversor'])) return undefined;
  for (const [item, chaves] of [['placas', ['qtd', 'modelo', 'potencia_w']], ['inversor', ['qtd', 'modelo']]] as const) {
    const it = obj(o[item]);
    if (!it || !soChaves(it, chaves)) continue;
    if (inteiro(it.qtd, 1, KIT_QTD_MAX) === null) return 'qtd';
    if (modeloDe(it.modelo) === null) return 'modelo';
    if (it.potencia_w !== undefined && it.potencia_w !== null && inteiro(it.potencia_w, 1, KIT_POTENCIA_MAX) === null) return 'potencia';
  }
  return undefined;
}

/** Valida o `kit` do corpo do PUT. Devolve o pedido, ou null quando algo está fora do formato (a rota responde 400). `{}` é um pedido vazio. */
export function lerPatchKit(raw: unknown): PatchKit | null {
  const o = obj(raw);
  if (!o || !soChaves(o, ['placas', 'inversor'])) return null;
  const patch: PatchKit = {};
  if (o.placas !== undefined) {
    if (o.placas === null) patch.placas = null;
    else { const p = placasDe(o.placas); if (!p) return null; patch.placas = p; }
  }
  if (o.inversor !== undefined) {
    if (o.inversor === null) patch.inversor = null;
    else { const i = inversorDe(o.inversor); if (!i) return null; patch.inversor = i; }
  }
  return patch;
}

/** O kit gravado depois do pedido: `null` apaga o item, item ausente fica como está; sem nenhum item, `undefined` (a chave `kit` some da venda). */
export function aplicarPatchKit(atual: KitEditado | undefined, patch: PatchKit | undefined): KitEditado | undefined {
  const placas = patch?.placas === undefined ? atual?.placas : patch.placas ?? undefined;
  const inversor = patch?.inversor === undefined ? atual?.inversor : patch.inversor ?? undefined;
  return placas || inversor ? { ...(placas ? { placas } : {}), ...(inversor ? { inversor } : {}) } : undefined;
}

/** Lê o `kit` gravado: só itens válidos, chaves na ordem do contrato. `undefined` quando não sobra nada. */
export function normalizarKit(v: unknown): KitEditado | undefined {
  const o = obj(v);
  if (!o) return undefined;
  const placas = placasDe(o.placas);
  const inversor = inversorDe(o.inversor);
  return placas || inversor ? { ...(placas ? { placas } : {}), ...(inversor ? { inversor } : {}) } : undefined;
}

export const kitIgual = (a: KitEditado | undefined, b: KitEditado | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * O equipamento VENDIDO: o da proposta com o kit editado por cima, item a item. Sem kit editado devolve `e` (o mesmo objeto). A potência do módulo editado
 * vem da edição; sem ela, só vale a da proposta se o modelo é o mesmo (outro modelo = outra potência = desconhecida).
 */
export function kitEfetivo(e: EquipamentoProposta | null, kit?: KitEditado | null): EquipamentoProposta | null {
  if (!kit || (!kit.placas && !kit.inversor)) return e;
  const base: EquipamentoProposta = e ?? { qtdPlacas: null, modeloPlaca: '', potPlaca: null, qtdInversor: null, inversor: '' };
  return {
    ...base,
    ...(kit.placas ? { qtdPlacas: kit.placas.qtd, modeloPlaca: kit.placas.modelo, potPlaca: kit.placas.potencia_w ?? (base.modeloPlaca === kit.placas.modelo ? base.potPlaca : null) } : {}),
    ...(kit.inversor ? { qtdInversor: kit.inversor.qtd, inversor: kit.inversor.modelo } : {}),
  };
}

export const MSG_POTENCIA_PLACAS = 'Informe a potência de cada placa, em watts.';
/**
 * As placas editadas pedem a potência? Sim, quando o modelo enviado não é o da proposta (ou a proposta não traz modelo e potência): sem ela o kWp do contrato
 * ficaria em branco. Com o mesmo modelo da proposta (a mesma regra de `kitEfetivo`) vale a potência dela e o campo é opcional.
 */
export const faltaPotencia = (placas: KitEditado['placas'] | null | undefined, proposta: EquipamentoProposta | null): boolean =>
  !!placas && placas.potencia_w === undefined && !(proposta?.potPlaca && proposta.modeloPlaca === placas.modelo);
