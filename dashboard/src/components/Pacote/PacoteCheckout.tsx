'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Clock, Copy, Lock } from 'lucide-react';
import { Topo, copiarTexto } from '@/components/CheckoutPix/CheckoutPix';
import c from '@/components/CheckoutPix/CheckoutPix.module.css';
import { cpfValido, maskCpf, soDigitos } from '@/utils/documento';
import { cpfSalvo } from '@/lib/loja/adicionais';
import { produtoDaLoja } from '@/lib/loja/catalogo';
import { MSG, srcDoQr } from '@/lib/loja/pix';
import { produtoPorId } from '@/lib/produtos';
import { fimComAssinatura, type OfertaPacote } from '@/lib/loja/pacote';
import { TEXTO_PACOTE, textoDoFim } from '@/lib/loja/pacoteTextos';
import { usePacote } from '@/lib/loja/usePacote';
import { LinhaPreco } from './PacotePecas';
import { usePixDoPacote } from './usePixDoPacote';
import s from './Pacote.module.css';

/** Onde cada ferramenta abre dentro do app. */
const rotaDe = (id: string) => produtoDaLoja(id)?.rotaAbrir ?? produtoPorId(id)?.rota ?? '/inicio';

/** O pagamento do pacote, na mesma janela da oferta. O valor na tela é o da cobrança assim que ela existe. */
export default function PacoteCheckout({ oferta, vivaRef, caixaRef, onFechar, recusar }: {
  oferta: OfertaPacote;
  vivaRef: RefObject<boolean>;
  caixaRef: RefObject<HTMLDivElement | null>;
  onFechar: () => void;
  /** O "Não quero", que continua à mão até o Pix existir. */
  recusar: ReactNode;
}) {
  const pix = usePixDoPacote(oferta, vivaRef);
  const [cpf, setCpf] = useState('');
  const [salvo, setSalvo] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const campoRef = useRef<HTMLInputElement>(null);
  const { fase } = pix;
  const fim = fimComAssinatura(pix.fim, usePacote().assinaturaAtiva);

  useEffect(() => { void cpfSalvo().then(setSalvo); }, []);
  // Trocou a etapa: o botão em foco sumiu, então o foco volta para a janela.
  useEffect(() => { caixaRef.current?.focus({ preventScroll: true }); }, [fase, fim, pix.fimDaLinha, caixaRef]);
  useEffect(() => { if (pix.cpfErro) campoRef.current?.focus(); }, [pix.cpfErro]);

  const submeter = () => {
    if (!cpfValido(cpf)) { pix.acusarCpf(true); campoRef.current?.focus(); return; }
    void pix.gerar(soDigitos(cpf));
  };
  const copiar = async () => {
    if (pix.cobranca && await copiarTexto(pix.cobranca.qrPayload)) setCopiado(true);
  };

  const prim = `${s.btn} ${s.btnComprar}`;
  const voltarParaLoja = <Link href="/produtos" className={prim} onClick={onFechar}>Voltar para a loja</Link>;
  const abrindo = (
    <div className={c.gerando} role="status"><span className={c.giro} aria-hidden="true" />Aguardando a liberação do acesso.</div>
  );
  const resumo = (
    <div className={s.resumo}>
      <h3>{TEXTO_PACOTE.selo}</h3>
      <LinhaPreco oferta={oferta} preco={pix.cobranca?.valor} pequena />
    </div>
  );

  /* ── Pago ── */
  if (fase === 'pago') {
    if (fim === 'abrindo') return <><Topo titulo="Pagamento confirmado" onFechar={onFechar} />{abrindo}</>;
    const { titulo, apoio } = textoDoFim(oferta, fim);
    return (
      <>
        <Topo titulo={titulo} onFechar={onFechar} />
        <div className={s.fim} role="status" aria-live="polite">
          <span className={`${s.fimIcone} ${fim === 'vencida' ? s.fimEspera : ''}`}>
            {fim === 'vencida' ? <Clock size={26} aria-hidden="true" /> : <Check size={26} aria-hidden="true" />}
          </span>
          <p>{apoio}</p>
        </div>
        {fim === 'vencida' ? (
          <Link href="/minha-conta" className={prim} onClick={onFechar}>Ver a assinatura</Link>
        ) : (
          <ul className={s.abertas}>
            {oferta.falta.map((i) => (
              <li key={i.id}>
                <Link href={rotaDe(i.id)} onClick={onFechar}>
                  <span>{i.nome}</span>
                  <b>Abrir <ArrowRight size={15} aria-hidden="true" /></b>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  /* ── O dinheiro caiu, a liberação está em andamento ── */
  if (fase === 'aguardando') {
    return (
      <>
        <Topo titulo={TEXTO_PACOTE.selo} onFechar={onFechar} />
        {pix.aviso && !pix.parou && <div className={c.aviso} role="status">{pix.aviso}</div>}
        {/* A consulta parou: sem giro, só o aviso de atualizar a tela. */}
        {pix.parou ? <p className={`${c.dica} ${c.dicaErro}`} role="alert">{TEXTO_PACOTE.pix.pagoParou}</p> : abrindo}
      </>
    );
  }

  /* ── Este valor não gera mais cobrança, o código venceu ou a consulta não o acha ── */
  if (fase === 'encerrado' || (fase === 'pix' && pix.fimDaLinha)) {
    return (
      <>
        <Topo titulo={TEXTO_PACOTE.selo} onFechar={onFechar} />
        <p className={s.recado} role="alert">{pix.fimDaLinha || pix.aviso}</p>
        {voltarParaLoja}
      </>
    );
  }

  /* ── O código ── */
  if (fase === 'pix' && pix.cobranca) {
    return (
      <>
        <Topo titulo="Finalize a sua compra" onFechar={onFechar} />
        {resumo}
        <p className={s.instrucao}>{TEXTO_PACOTE.pix.instrucao}</p>
        <div className={s.codigo}>
          <div className={c.cod}>
            <span className={c.rotulo}>Pix copia e cola</span>
            <p className={c.codTexto} data-testid="codigo-pix" translate="no">{pix.cobranca.qrPayload}</p>
            <button type="button" className={prim} onClick={copiar}>
              <Copy size={18} aria-hidden="true" />Copiar código Pix
            </button>
            {copiado && <p className={c.copiado} role="status">Código copiado. Cole no app do seu banco.</p>}
          </div>
          <div className={c.qr}>
            <img src={srcDoQr(pix.cobranca.qrImagemBase64)} alt="QR do Pix para pagar no app do banco" width={192} height={192} />
          </div>
        </div>
        {!pix.parou && (
          <div className={c.aguardando} role="status">
            <span className={c.ponto} aria-hidden="true" />
            <span>{TEXTO_PACOTE.pix.aguardando}</span>
          </div>
        )}
        {pix.recado && <p className={`${c.dica} ${c.dicaErro}`} role="alert">{pix.recado}</p>}
        <button type="button" className={`${s.btn} ${s.btnSec}`} onClick={pix.jaPaguei} disabled={pix.conferindo}>
          {pix.conferindo ? 'Conferindo' : pix.parou ? TEXTO_PACOTE.pix.conferirDeNovo : 'Já paguei'}
        </button>
        {pix.parou && <p className={c.dica}>{TEXTO_PACOTE.pix.naoPagueDeNovo}</p>}
        <p className={c.confianca}><Lock size={13} aria-hidden="true" />Cobrança emitida pelo Asaas.</p>
      </>
    );
  }

  /* ── CPF ── */
  return (
    <>
      <Topo titulo="Finalize a sua compra" onFechar={onFechar} />
      {resumo}
      {pix.aviso && <div className={c.banner} role="alert">{pix.aviso}</div>}
      <form className={s.form} onSubmit={(e) => { e.preventDefault(); submeter(); }} noValidate>
        <p className={c.aviso}>A cobrança sai no seu CPF. Confira o número antes de pagar.</p>
        <label className={c.rotulo} htmlFor="pct-cpf">CPF</label>
        <input
          ref={campoRef}
          id="pct-cpf"
          name="cpf"
          className={`${c.campo} ${pix.cpfErro ? c.campoErro : ''}`}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          maxLength={14}
          placeholder="000.000.000-00"
          value={cpf}
          onChange={(e) => { setCpf(maskCpf(e.target.value)); if (pix.cpfErro) pix.acusarCpf(false); }}
          aria-invalid={pix.cpfErro || undefined}
          aria-describedby={pix.cpfErro ? 'pct-cpf-erro' : undefined}
        />
        {pix.cpfErro && <p className={`${c.dica} ${c.dicaErro}`} id="pct-cpf-erro" role="alert">{MSG.cpf}</p>}
        <button type="submit" className={prim} disabled={pix.gerando}>
          {pix.gerando ? <><span className={s.giro} aria-hidden="true" />Gerando o Pix</> : 'Gerar Pix'}
        </button>
        {salvo && (
          <button type="button" className={`${s.btn} ${s.btnSec}`} disabled={pix.gerando} onClick={() => void pix.gerar(null)}>
            Usar o mesmo CPF ({salvo})
          </button>
        )}
      </form>
      <div inert={pix.gerando}>{recusar}</div>
      <p className={c.confianca}><Lock size={13} aria-hidden="true" />Cobrança emitida pelo Asaas.</p>
    </>
  );
}
