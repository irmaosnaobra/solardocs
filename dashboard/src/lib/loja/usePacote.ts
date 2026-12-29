'use client';

/**
 * PACOTE DE FERRAMENTAS: as chamadas e o estado, um só para o app inteiro (card, cadeado, loja, página de venda,
 * Off-grid). A janela da oferta é pedida daqui (`abrirPacote`) e desenhada por `PacoteEntrada`, que mora no layout: quando
 * o Pix cai, a tela que pediu pode desmontar e a janela continua de pé.
 *
 * Contrato da api:
 *   GET  /produtos/pacote            estado; a oferta é sempre o `up`
 *   POST /produtos/pacote/visto      { grau: 'up', origem }   { abrir, oferta }
 *   POST /produtos/pacote/recusar    { grau, origem }         { proxima }
 *   POST /produtos/pacote/pix        { grau, cpf } ou { grau, usarCpfSalvo: true }
 * O pagamento é consultado pela rota de sempre, `GET /produtos/pix/:id`.
 */

import { useEffect, useSyncExternalStore } from 'react';
import Cookies from 'js-cookie';
import api from '@/services/api';
import { idDoToken } from '@/lib/acessosCache';
import type { CobrancaPix } from './pix';
import { useOfertaAdicionais } from './adicionais';
import {
  PACOTE_DESLIGADO, ehGrau, estadoAposErro, lerErro, lerEstado, lerOferta,
  type ErroPacote, type EstadoPacote, type Grau, type OfertaPacote, type OrigemPacote,
} from './pacote';

const ROTA = '/produtos/pacote';
/** Nada do pacote pode segurar a entrada no app. */
const TEMPO_MAX_MS = 8000;

export interface PedidoPacote {
  /** Muda a cada abertura: zera a janela. */
  n: number;
  origem: OrigemPacote;
  /** `oferta` mostra a lista e o preço; `pix` vai direto ao pagamento (a prateleira já mostrou tudo). */
  etapa: 'oferta' | 'pix';
  oferta: OfertaPacote;
}

interface Foto { dono: string | null; estado: EstadoPacote | null; pedido: PedidoPacote | null }

const INICIAL: Foto = { dono: null, estado: null, pedido: null };
let foto: Foto = INICIAL;
const ouvintes = new Set<() => void>();
let vez = 0;
let pedidos = 0;
let cardEmCurso = false;
/** Onde a oferta já foi avisada ao servidor nesta carga da página. */
const vistos = new Set<string>();

function mudar(parte: Partial<Foto>): void {
  foto = { ...foto, ...parte };
  ouvintes.forEach((fn) => fn());
}
const assinar = (fn: () => void) => { ouvintes.add(fn); return () => { ouvintes.delete(fn); }; };
const donoAtual = () => idDoToken(Cookies.get('solardoc_token'));

/** null = não deu para saber (rede, 5xx). */
async function buscar(): Promise<EstadoPacote | null> {
  if (!Cookies.get('solardoc_token')) return PACOTE_DESLIGADO;
  try {
    const { data } = await api.get(ROTA, { timeout: TEMPO_MAX_MS });
    return lerEstado(data);
  } catch (err) {
    return lerErro(err).codigo === 'pacote_desligado' ? PACOTE_DESLIGADO : null;
  }
}

/** Pergunta de novo. Se falhar, fica o que já se sabia (e, sem nada, vale desligado até a próxima entrada). */
export async function recarregarPacote(): Promise<void> {
  const minha = ++vez;
  const novo = await buscar();
  if (minha !== vez) return;
  mudar({ estado: novo ?? foto.estado ?? PACOTE_DESLIGADO });
}

function garantir(): void {
  const dono = donoAtual();
  if (foto.dono === dono && (foto.estado || vez > 0)) return;
  // Outra conta neste aparelho: nada da anterior serve.
  vistos.clear();
  mudar({ dono, estado: null, pedido: null });
  void recarregarPacote();
}

function aprender(e: ErroPacote): void {
  if (!foto.estado) return;
  const novo = estadoAposErro(foto.estado, e);
  if (novo !== foto.estado) mudar({ estado: novo });
}

export const estadoAtualDoPacote = (): EstadoPacote => foto.estado ?? PACOTE_DESLIGADO;

/** O pacote para esta conta. `carregando` só até a primeira resposta. Com `ativo` falso, não pergunta nada. */
export function usePacote(ativo = true): EstadoPacote & { carregando: boolean } {
  const f = useSyncExternalStore(assinar, () => foto, () => INICIAL);
  useEffect(() => { if (ativo) garantir(); }, [ativo]);
  return { ...(f.estado ?? PACOTE_DESLIGADO), carregando: ativo && !f.estado };
}

export function usePedidoPacote(): PedidoPacote | null {
  return useSyncExternalStore(assinar, () => foto, () => INICIAL).pedido;
}

/**
 * O que a loja vende para esta conta: por mês, só enquanto a venda mensal existe e o pacote não vale para ela. `regra`
 * segue verdadeira depois do fim da venda mensal: o Fecha Vendas não vem de brinde, e quem paga por mês vê e cancela.
 */
export function useVendaDaLoja() {
  const adicionais = useOfertaAdicionais();
  const pacote = usePacote();
  return {
    pacote,
    precos: adicionais.precos,
    mensal: adicionais.ligado && !pacote.ligado,
    regra: adicionais.ligado || adicionais.regraMensal,
    carregando: adicionais.carregando || pacote.carregando,
  };
}

/* ── Mostrar ── */

/** Avisa o servidor que a oferta apareceu (sem isso ele não aceita a recusa). Uma vez por lugar e por carga. */
export async function marcarVisto(origem: Exclude<OrigemPacote, 'card'>): Promise<void> {
  if (vistos.has(origem)) return;
  vistos.add(origem);
  try {
    const { data } = await api.post(`${ROTA}/visto`, { grau: 'up', origem }, { timeout: TEMPO_MAX_MS });
    const oferta = lerOferta(data?.oferta);
    if (oferta && foto.estado?.ligado) mudar({ estado: { ...foto.estado, oferta } });
  } catch (err) {
    vistos.delete(origem);
    aprender(lerErro(err));
  }
}

function pedir(origem: OrigemPacote, etapa: PedidoPacote['etapa'], oferta: OfertaPacote): void {
  mudar({ pedido: { n: ++pedidos, origem, etapa, oferta } });
}

/** O card da entrada. O servidor decide se é esta aba que abre; falha de rede deixa para a próxima navegação. */
export async function abrirCard(): Promise<void> {
  if (cardEmCurso || foto.pedido) return;
  cardEmCurso = true;
  try {
    const { data } = await api.post(`${ROTA}/visto`, { grau: 'up', origem: 'card' }, { timeout: TEMPO_MAX_MS });
    const oferta = lerOferta(data?.oferta);
    if (foto.estado) mudar({ estado: { ...foto.estado, mostrarCard: false, oferta: oferta ?? foto.estado.oferta } });
    if (oferta && data?.abrir === true && !foto.pedido) pedir('card', 'oferta', oferta);
  } catch (err) {
    aprender(lerErro(err));
  } finally { cardEmCurso = false; }
}

/** Os botões da prateleira, do cartão e da página de venda. */
export function abrirPacote(origem: Exclude<OrigemPacote, 'card'>, etapa: PedidoPacote['etapa']): void {
  const oferta = foto.estado?.oferta;
  if (!oferta) return;
  void marcarVisto(origem);
  pedir(origem, etapa, oferta);
}

export function fecharPacote(): void {
  mudar({ pedido: null });
}

/* ── Recusar e pagar ── */

/** Grava o "não" e devolve o próximo degrau. `null` = acabou. Falha também encerra: ninguém fica preso na oferta. */
export async function recusarPacote(grau: Grau, origem: OrigemPacote): Promise<OfertaPacote | null> {
  const enviar = async () => {
    const { data } = await api.post(`${ROTA}/recusar`, { grau, origem }, { timeout: TEMPO_MAX_MS });
    return lerOferta(data?.proxima);
  };
  try {
    return await enviar();
  } catch (err) {
    const e = lerErro(err);
    // O aviso de "visto" não chegou (rede): avisa agora e tenta uma vez.
    if (e.codigo === 'degrau_nao_mostrado' && grau === 'up') {
      try {
        await api.post(`${ROTA}/visto`, { grau: 'up', origem }, { timeout: TEMPO_MAX_MS });
        return await enviar();
      } catch { return null; }
    }
    aprender(e);
    return null;
  }
}

/** Gera o Pix. O valor e o degrau que valem são os da RESPOSTA: um código mais barato ainda vivo volta no lugar. */
export async function criarPixDoPacote(grau: Grau, cpfDigitos: string | null): Promise<CobrancaPix & { grau: Grau }> {
  const corpo = cpfDigitos ? { grau, cpf: cpfDigitos } : { grau, usarCpfSalvo: true };
  try {
    const { data } = await api.post(`${ROTA}/pix`, corpo);
    return { ...(data as CobrancaPix), grau: ehGrau(data?.grau) ? data.grau : grau };
  } catch (err) {
    aprender(lerErro(err));
    throw err;
  }
}

/* ── Avisar as telas com portão próprio (Off-grid) que o acesso abriu ── */

const EVENTO_LIBERADO = 'sd-pacote-liberado';
export const avisarPacoteLiberado = (): void => { window.dispatchEvent(new Event(EVENTO_LIBERADO)); };

export function useAoLiberarPacote(fn: () => void): void {
  useEffect(() => {
    window.addEventListener(EVENTO_LIBERADO, fn);
    return () => window.removeEventListener(EVENTO_LIBERADO, fn);
  }, [fn]);
}
