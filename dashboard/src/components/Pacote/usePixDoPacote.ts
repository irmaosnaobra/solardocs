'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { recarregarAcessos, useAcessos } from '@/hooks/useAcessos';
import { recarregarAdicionais } from '@/lib/loja/adicionais';
import { consultarPix, MSG, statusHttp, type CobrancaPix, type ConsultaPix } from '@/lib/loja/pix';
import { falhaDoPix, fimComAssinatura, fimDoPagamento, lerErro, type OfertaPacote } from '@/lib/loja/pacote';
import { avisarPacoteLiberado, criarPixDoPacote, recarregarPacote, usePacote } from '@/lib/loja/usePacote';
import { TEXTO_PACOTE } from '@/lib/loja/pacoteTextos';

/**
 * O andamento do Pix do pacote: gerar, consultar a cada 3 s, reconhecer o pagamento e esperar o acesso abrir.
 *
 * Mesmo ritmo do CheckoutPix (para com a aba escondida, volta ao aparecer, desiste em 10 minutos), com o que é só do
 * pacote: o degrau pode ter se encerrado, o dinheiro pode ter caído sem liberar ainda, e quem pagou com a assinatura
 * vencida tem a compra guardada em vez do acesso aberto.
 */

const INTERVALO_MS = 3000;
const TETO_CONSULTA_MS = 10 * 60 * 1000;
/** Esperando a liberação, relê por até 3 minutos; depois, o foco da aba ainda relê. */
const TETO_LIBERACAO_MS = 3 * 60 * 1000;
/** Com o Pix pendente, confere também a posse: cobre um código anterior que a pessoa pagou. */
const RELEITURA_POSSE_MS = 15_000;

/** `aguardando`: o dinheiro caiu e o acesso ainda não abriu. `encerrado`: este valor não gera mais cobrança. */
type Fase = 'cpf' | 'pix' | 'aguardando' | 'pago' | 'encerrado';

export function usePixDoPacote(oferta: OfertaPacote, vivaRef: RefObject<boolean>) {
  const acessos = useAcessos();
  const pacote = usePacote();
  const [fase, setFase] = useState<Fase>('cpf');
  const [gerando, setGerando] = useState(false);
  const [aviso, setAviso] = useState('');
  const [cpfErro, setCpfErro] = useState(false);
  const [cobranca, setCobranca] = useState<CobrancaPix | null>(null);
  const [vencido, setVencido] = useState(false);
  const [naoVimos, setNaoVimos] = useState(false);
  const [naoAchou, setNaoAchou] = useState(false);
  const [parou, setParou] = useState(false);
  /** Liberado pela api, e os acessos não abriram até o teto. Separado de `parou`, que pode vir ligado do código. */
  const [acessoParou, setAcessoParou] = useState(false);
  const [conferindo, setConferindo] = useState(false);
  const inicioRef = useRef(0);
  const posseRef = useRef(0);
  const avisouRef = useRef(false);

  // A posse pode aparecer antes da consulta (webhook, outra aba): vale como pago.
  const faseEf: Fase = pacote.jaTem && (fase === 'pix' || fase === 'aguardando') ? 'pago' : fase;
  const fim = fimComAssinatura(fimDoPagamento({
    falta: oferta.falta, tem: acessos.tem, assinante: acessos.assinante,
    respondeu: !acessos.carregando && acessos.email !== null,
  }), pacote.assinaturaAtiva);

  const gerar = useCallback(async (digitos: string | null) => {
    setAviso('');
    setCpfErro(false);
    setGerando(true);
    try {
      const c = await criarPixDoPacote(oferta.grau, digitos);
      vivaRef.current = true;
      inicioRef.current = Date.now();
      posseRef.current = Date.now();
      setCobranca(c);
      setFase('pix');
    } catch (err) {
      const e = lerErro(err);
      switch (falhaDoPix(e)) {
        case 'pago': setFase('pago'); break;
        // A pessoa já pagou: a frase é a da api, nunca "nada foi cobrado".
        case 'aguardando': vivaRef.current = true; setAviso(e.frase ?? ''); setFase('aguardando'); break;
        case 'cpf': setCpfErro(true); break;
        case 'valorEncerrado': setAviso(TEXTO_PACOTE.pix.valorEncerrado); setFase('encerrado'); break;
        case 'semOferta': setAviso(TEXTO_PACOTE.pix.semOferta); setFase('encerrado'); break;
        case 'conta': setAviso(e.frase ?? TEXTO_PACOTE.pix.erro); break;
        default: setAviso(TEXTO_PACOTE.pix.erro);
      }
    } finally { setGerando(false); }
  }, [oferta.grau, vivaRef]);

  const aplicar = useCallback((r: ConsultaPix, manual: boolean) => {
    if (r.status === 'pago') {
      // Pago e ainda não liberado: some o código (ninguém paga duas vezes) e segue consultando.
      setFase(r.liberado ? 'pago' : 'aguardando');
      return;
    }
    if (r.status === 'expirado' || r.status === 'cancelado') { vivaRef.current = false; setVencido(true); void recarregarPacote(); return; }
    if (manual) setNaoVimos(true);
    if (Date.now() - posseRef.current >= RELEITURA_POSSE_MS) {
      posseRef.current = Date.now();
      void recarregarPacote();
    }
  }, [vivaRef]);

  const falhou = useCallback((err: unknown) => {
    if (statusHttp(err) !== 404) return false;
    setNaoAchou(true);
    return true;
  }, []);

  const cobrancaId = cobranca?.cobrancaId ?? null;
  const consultando = !!cobrancaId && !vencido && !naoAchou && !parou && (faseEf === 'pix' || faseEf === 'aguardando');
  useEffect(() => {
    if (!consultando || !cobrancaId) return;
    let ativo = true;
    let voando = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const parar = () => { if (timer) { clearInterval(timer); timer = null; } };
    const consultar = async () => {
      if (voando || !ativo) return;
      if (Date.now() - inicioRef.current > TETO_CONSULTA_MS) { parar(); setNaoVimos(true); setParou(true); return; }
      voando = true;
      try {
        const r = await consultarPix(cobrancaId);
        if (ativo) aplicar(r, false);
      } catch (err) {
        if (ativo && falhou(err)) parar();
        /* outro erro: o próximo ciclo tenta de novo */
      } finally { voando = false; }
    };
    const iniciar = () => { if (!timer) timer = setInterval(consultar, INTERVALO_MS); };
    const visibilidade = () => {
      if (document.visibilityState === 'hidden') parar();
      else { void consultar(); iniciar(); }
    };
    if (document.visibilityState !== 'hidden') iniciar();
    document.addEventListener('visibilitychange', visibilidade);
    return () => { ativo = false; parar(); document.removeEventListener('visibilitychange', visibilidade); };
  }, [consultando, cobrancaId, aplicar, falhou]);

  // Pago sem ter a cobrança nesta tela (409 `pagoAguardando`): pergunta pela posse até ela aparecer.
  const esperandoPosse = faseEf === 'aguardando' && !cobrancaId;
  useEffect(() => {
    if (!esperandoPosse) return;
    const inicio = Date.now();
    const t = window.setInterval(() => {
      if (Date.now() - inicio > TETO_LIBERACAO_MS) { window.clearInterval(t); setParou(true); return; }
      void recarregarPacote();
    }, INTERVALO_MS);
    return () => window.clearInterval(t);
  }, [esperandoPosse]);

  // Confirmado: a prateleira some, o menu destrava e quem pagava por mês vê a renovação encerrada.
  const pago = faseEf === 'pago';
  const pagavaPorMes = oferta.falta.some((i) => i.porMes);
  useEffect(() => {
    if (!pago) return;
    vivaRef.current = false;
    recarregarAcessos(true);
    void recarregarPacote();
    if (pagavaPorMes) void recarregarAdicionais();
  }, [pago, pagavaPorMes, vivaRef]);

  const abrindo = pago && fim === 'abrindo';
  useEffect(() => {
    if (!abrindo) return;
    const inicio = Date.now();
    const t = window.setInterval(() => {
      if (Date.now() - inicio > TETO_LIBERACAO_MS) { window.clearInterval(t); setAcessoParou(true); return; }
      recarregarAcessos(true);
    }, INTERVALO_MS);
    return () => { window.clearInterval(t); setAcessoParou(false); };
  }, [abrindo]);

  const completa = pago && fim === 'completa';
  useEffect(() => {
    if (!completa || avisouRef.current) return;
    avisouRef.current = true;
    avisarPacoteLiberado();
  }, [completa]);

  const jaPaguei = async () => {
    if (!cobrancaId || conferindo) return;
    setConferindo(true);
    setNaoVimos(false);
    try {
      aplicar(await consultarPix(cobrancaId), true);
    } catch (err) {
      if (!falhou(err)) setNaoVimos(true);
    } finally { setConferindo(false); }
  };

  return {
    fase: faseEf, fim, gerando, aviso, cpfErro, cobranca, conferindo,
    /** Só para o código na tela, com o pagamento ainda não confirmado. */
    recado: !naoVimos ? '' : parou ? TEXTO_PACOTE.pix.parou : MSG.naoVimos,
    /** A consulta automática chegou ao teto: a tela já não confere sozinha. */
    parou,
    /** Pago e liberado, mas as ferramentas não abriram a tempo. Se abrirem depois, `fim` muda e a tela segue. */
    acessoParou,
    /** O que encerra a cobrança na tela: venceu, ou a consulta não a acha. O QR sai e fica o caminho de volta. */
    fimDaLinha: naoAchou ? TEXTO_PACOTE.pix.naoAchou : vencido ? TEXTO_PACOTE.pix.venceu : '',
    gerar, jaPaguei,
    acusarCpf: setCpfErro,
  };
}
