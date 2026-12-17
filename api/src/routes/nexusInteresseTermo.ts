// Termo de ciência e opção "área fechada" do cadastro NEXUS (extraído de nexusInteresse.ts para respeitar max-lines).
// Validação, o UPDATE do aceite e o disparo do alerta de revendedor.
import { supabase } from '../utils/supabase';
import { emSegundoPlano } from '../utils/waitUntil';
import { FAIXA_UNIDADES_VALIDAS, alertarRevendedor, outroLimpo, type AlertaRevenda } from '../services/nexus/revendaAviso';

// Só string passa: objeto, número ou array no corpo viram vazio e caem na validação (400), nunca em 500.
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

// Termo de ciência do minicarro (16/12/2026): onde vai usar e "sei que ainda não roda na rua".
// Gravado num UPDATE depois da função de gravação (a função não mudou). Colunas em MIGRATION_nexus_termo_ciencia.sql.
export const LOCAL_USO_VALIDOS = [
  'condominio', 'hotelaria', 'parque', 'comercio', 'eventos', 'clube', 'area_rural',
  'industria', 'logistica', 'aeroporto', 'saude', 'educacao', 'religioso', 'outro',
] as const;
// Rótulos em português (o alerta de revendedor usa; o admin tem os mesmos em nexusInstagramRotulos.ts).
export const LOCAL_USO_ROTULOS: Record<string, string> = {
  condominio: 'Condomínio ou loteamento fechado', hotelaria: 'Hotel, resort ou pousada',
  parque: 'Parque ou atração', comercio: 'Shopping ou centro comercial', eventos: 'Eventos, arena ou pista',
  clube: 'Clube, marina ou hípica', area_rural: 'Fazenda, sítio ou chácara',
  industria: 'Indústria, usina ou mineração', logistica: 'Galpão ou centro logístico',
  aeroporto: 'Hangar ou aeródromo privado', saude: 'Hospital ou residencial sênior',
  educacao: 'Campus ou centro de treinamento', religioso: 'Cemitério parque, santuário ou retiro', outro: 'Outro',
};
export const TERMO_VERSAO_PADRAO = '2026-12-16';
export interface Termo {
  localUso: string[] | null;
  localUsoOutro: string | null;
  versao: string;
  /** Página antiga em cache (sem `modalidade` nem `termo_versao`) dentro do prazo: sem termo e sem local; o UPDATE não escreve esses campos. */
  semTermo?: boolean;
}

/** Fim de 19/12/2026 em Brasília: até aqui a página antiga em cache (sem caixa do termo) ainda cadastra, como o legado v1 de `lerPortaV1`. */
export const FIM_PAGINA_EM_CACHE_MS = Date.parse('2026-12-20T03:00:00Z');
const FRASE_LOCAL = 'Escolha onde pretende usar o minicarro.';

// Termo de ciência: `termo_ciencia` tem de ser exatamente true; `local_uso` é array com ao menos 1 slug,
// todos válidos (slug fora da lista é 400; repetido vira um só); `local_uso_outro` (1 a 80 letras) é obrigatório
// com `outro` e ignorado sem ele; `termo_versao` vazia vira a versão padrão.
// `localObrigatorio` falso (área fechada, revenda): local_uso ausente ou [] vira null, mas se vier é validado.
// PÁGINA ANTIGA EM CACHE (sem `modalidade` nem `termo_versao`, `termo_ciencia` diferente de true): até FIM_PAGINA_EM_CACHE_MS
// aceita sem termo e sem local (`semTermo`), para o lead não se perder; depois disso, 400 como sempre. Com `termo_versao`
// presente, termo diferente de true segue 400. `agora` existe para o teste não depender do relógio real.
export function lerTermo(b: Record<string, unknown>, localObrigatorio = true, agora: number = Date.now()): Termo | { frase: string } {
  const paginaAntiga = b.termo_ciencia !== true && str(b.modalidade).trim() === '' && str(b.termo_versao).trim() === '';
  if (paginaAntiga && agora < FIM_PAGINA_EM_CACHE_MS) return { localUso: null, localUsoOutro: null, versao: '', semTermo: true };
  if (b.termo_ciencia !== true) return { frase: 'Confirme que você leu e está ciente do termo.' };
  const ausente = b.local_uso === undefined || b.local_uso === null || (Array.isArray(b.local_uso) && b.local_uso.length === 0);
  let localUso: string[] | null = null;
  let localUsoOutro: string | null = null;
  if (ausente && localObrigatorio) return { frase: FRASE_LOCAL };
  if (!ausente) {
    const bruto = Array.isArray(b.local_uso) ? b.local_uso : null;
    if (!bruto || bruto.length > 20) return { frase: FRASE_LOCAL };
    const itens = bruto.map((i) => str(i));
    if (itens.some((i) => !(LOCAL_USO_VALIDOS as readonly string[]).includes(i))) return { frase: FRASE_LOCAL };
    localUso = [...new Set(itens)];
    if (localUso.includes('outro')) {
      localUsoOutro = str(b.local_uso_outro).trim() || null;
      if (!localUsoOutro || localUsoOutro.length > 80) return { frase: 'Conte em até 80 letras onde vai usar.' };
    }
  }
  const versao = str(b.termo_versao).trim();
  if (versao.length > 20) return { frase: 'Versão do termo inválida.' };
  return { localUso, localUsoOutro, versao: versao || TERMO_VERSAO_PADRAO };
}

// Opção "Minicarro sem placa para área fechada" (`modalidade: "area_fechada"`, 16/12/2026). Não usa as portas:
// USAR = objetivo `proprio` + `quantidade` (inteiro de 1 a 9999) + `local_uso`; REVENDER = objetivo `revenda` +
// `faixa_unidades` (uma de FAIXA_UNIDADES_VALIDAS) + `local_uso` opcional. O que não é do caso fica null.
// Investimento e recurso não existem nessa opção (gravam null, `recurso` ausente é aceito).
export interface AreaFechada { objetivo: 'proprio' | 'revenda'; quantidade: number | null; faixa: string | null }
export function lerAreaFechada(b: Record<string, unknown>): AreaFechada | { frase: string } {
  const objetivo = str(b.objetivo).trim();
  if (objetivo === 'proprio') {
    const q = typeof b.quantidade === 'number' ? b.quantidade : /^\d{1,4}$/.test(str(b.quantidade).trim()) ? Number(str(b.quantidade).trim()) : NaN;
    if (!Number.isInteger(q) || q < 1 || q > 9999) return { frase: 'Informe quantos minicarros, de 1 a 9999.' };
    return { objetivo, quantidade: q, faixa: null };
  }
  if (objetivo === 'revenda') {
    const faixa = str(b.faixa_unidades).trim();
    if (!(FAIXA_UNIDADES_VALIDAS as readonly string[]).includes(faixa)) return { frase: 'Escolha quantos minicarros pretende revender.' };
    return { objetivo, quantidade: null, faixa };
  }
  return { frase: 'Diga se é para usar ou para revender.' };
}


/**
 * UPDATE pós-gravação na mesma linha (telefone já normalizado). Falhou? Só registra (sem telefone).
 * Termo e local de uso: hora do servidor, sempre sobrescreve (recadastro aceita de novo); página antiga sem termo não escreve esses campos.
 * Área fechada: grava também `objetivo` (a função faz coalesce e o antigo ficaria num recadastro), modalidade e unidades.
 * Fluxo antigo: NÃO leva modalidade, quantidade nem faixa_unidades (não apaga o dado de um cadastro anterior de área fechada).
 */
export async function gravarTermo(tabela: string, telefone: string, termo: Termo, area: AreaFechada | null): Promise<void> {
  const campos: Record<string, unknown> = {};
  if (!termo.semTermo) {
    campos.local_uso = termo.localUso;
    campos.local_uso_outro = termo.localUsoOutro;
    campos.termo_versao = termo.versao;
    campos.termo_ciencia_em = new Date().toISOString();
  }
  if (area) {
    campos.objetivo = area.objetivo;
    campos.modalidade = 'area_fechada';
    campos.quantidade = area.quantidade;
    campos.faixa_unidades = area.faixa;
  }
  if (Object.keys(campos).length === 0) return;
  try {
    const { error } = await supabase.from(tabela).update(campos).eq('telefone', telefone);
    if (error) throw error;
  } catch (e: any) {
    console.error('[nexus-interesse] termo', e?.code, e?.message);
  }
}

/** Alerta do revendedor depois da resposta HTTP: Vercel waitUntil; sem contexto (local, testes) aguarda aqui, a resposta já saiu. */
export async function avisarRevendedor(dados: Omit<AlertaRevenda, 'paraQuem'>, termo: Termo): Promise<void> {
  try {
    const paraQuem = (termo.localUso ?? [])
      .map((k) => (k === 'outro' && termo.localUsoOutro ? `Outro: ${outroLimpo(termo.localUsoOutro)}` : (LOCAL_USO_ROTULOS[k] ?? k)))
      .join(', ');
    const alerta = alertarRevendedor({ ...dados, paraQuem });
    if (!emSegundoPlano(alerta, 'nexus-revenda-aviso')) await alerta.catch(() => undefined);
  } catch (err) {
    console.error('[nexus-interesse] alerta', (err as { message?: string })?.message); // nunca derruba a resposta já enviada
  }
}
