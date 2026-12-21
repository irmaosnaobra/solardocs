// Tipos compartilhados da caixa de WhatsApp da equipe (Fase 1.1).
// Fonte: CONTRATO-FASE-1.1.md. Este arquivo é só tipo e constante: nenhum acesso a banco.

export type AutorMensagem = 'cliente' | 'robo' | 'humano' | 'sistema';
export type VerticalCaixa = 'solar' | 'eletroposto' | 'outro';
export type VisaoCaixa = 'meus' | 'sem_dono' | 'todos';

/** Linha de `caixa_conversa` (banco solardoc-pro). `donos_dica` só filtra a lista; nunca autoriza. */
export interface LinhaCaixaConversa {
  chave: string;
  instancia: string;
  telefone: string | null;
  nome: string | null;
  ultima_msg_id: number | null;
  ultima_msg_em: string | null;
  ultima_msg_autor: AutorMensagem | null;
  ultima_msg_trecho: string | null;
  ultima_do_cliente_em: string | null;
  sem_resposta_desde: string | null;
  janela_ate: string | null;
  vertical: VerticalCaixa | null;
  card_id: string | null;
  /** Donos (login minúsculo, sem espaço, ordenado, sem repetição) dos cards não cancelados do número. Vazio = sem dono. */
  donos_dica: string[];
  /** Quando `donos_dica` mudou pela última vez. */
  dono_dica_em: string | null;
  temperatura_pontos: number | null;
  temperatura_faixa: string | null;
  resumo: string | null;
  proxima_acao: string | null;
  adiada_ate: string | null;
  criado_em: string;
  atualizado_em: string;
}

/** Item devolvido pela lista (`GET /gerador/caixa/v2/conversas`). */
export interface ItemListaCaixa {
  chave: string;
  nome: string;
  telefone_fmt: string | null;
  vertical: VerticalCaixa;
  trecho: string;
  autor: AutorMensagem | null;
  em: string | null;
  sem_resposta_desde: string | null;
  janela_ate: string | null;
  dono: string | null;
  nao_lidas: number;
}

export interface CursorCaixa {
  instancia: string;
  ultimo_id: number;
  cards_visto_ate: string | null;
  /** Id do último card tratado no horário `cards_visto_ate` (cursor por par horário+id; null = a janela inteira até o horário foi lida). */
  cards_visto_id: number | null;
  arrendado_ate: string | null;
  arrendado_por: string | null;
  sem_card_contagem: number;
}

// Constantes de comportamento (configuráveis por ambiente nos módulos que as usam).
export const LOTE_SYNC = 500;
export const ARRENDAMENTO_MS = 60_000;
export const ATRASO_MINIMO_MS = 30_000;
export const JANELA_RESPOSTA_H = 24;
export const DONO_CACHE_MS = 60_000;
export const PAGINA_LISTA = 50;
export const PAGINA_LISTA_MAX = 100;
