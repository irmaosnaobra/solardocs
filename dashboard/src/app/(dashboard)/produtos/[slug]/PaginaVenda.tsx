'use client';

import { useEffect, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Check, ChevronDown } from 'lucide-react';
import { useAcessos } from '@/hooks/useAcessos';
import { brl, estadoLiberado, type ProdutoDaLoja } from '@/lib/loja/catalogo';
import { paginaDaOferta, type PaginaDeVenda } from '@/lib/loja/paginasVenda';
import { ativoQueCobre, avulsasAtivas, ehAdicional, useAdicionais } from '@/lib/loja/adicionais';
import { adicionalNaTela, pacoteParado } from '@/lib/loja/pacote';
import { TEXTO_PACOTE, preencher, textoComprar } from '@/lib/loja/pacoteTextos';
import { abrirPacote, useVendaDaLoja } from '@/lib/loja/usePacote';
import PacotePrateleira from '@/components/Pacote/PacotePrateleira';
import VejaTambem from '@/components/Loja/VejaTambem';
import { CartaoPacote, EstadoAdicional, SeloAtivo } from '@/components/Loja/Adicional';
import { useComprar } from '@/components/CheckoutAdicional/useComprar';
import { logComprar, logProdutoVisto } from '@/utils/logProduto';
import s from './venda.module.css';

/**
 * A página de venda interna de um produto da loja: o que é, para quem, como funciona, o que resolve, o quadro de preço
 * e as perguntas, com o botão de compra por Pix em três pontos. No fim, "Veja também" com os outros produtos que a
 * pessoa ainda não tem. Quem já tem o produto vê o estado ("Você já tem") e o botão "Abrir", nunca o de compra.
 *
 * Com o pacote de ferramentas valendo para a conta, ele é o botão principal e a compra avulsa continua logo embaixo.
 */
export default function PaginaVenda({ produto: p, pagina: base }: { produto: ProdutoDaLoja; pagina: PaginaDeVenda }) {
  const acessos = useAcessos();
  const { tem, origem, plano, assinante, bastidor } = acessos;
  const router = useRouter();
  const { abrir, modal } = useComprar();
  // Com a venda por mês aberta, a ferramenta se vende por mês (cartão ou Pix). Fechada, a página de sempre.
  const { pacote, precos, mensal, regra, carregando: vendaCarregando } = useVendaDaLoja();
  const ad = useAdicionais(regra);
  const carregando = acessos.carregando || vendaCarregando || ad.carregando;
  const c = paginaDaOferta(base, regra, mensal);
  const ativo = regra ? adicionalNaTela(ativoQueCobre(p.id, ad.ativos), pacote.jaTem) : null;
  const pacoteAtivo = ad.ativos.some((x) => x.id === 'pacote' && !x.cancelado);
  const mostraPacote = mensal && !carregando && !pacoteAtivo
    && (ad.podeComprar.length === 0 || ad.podeComprar.includes('pacote'));

  // Lançamento restrito: sem a loja aberta para a conta, a página não existe nem por URL.
  useEffect(() => {
    if (!carregando && !bastidor) router.replace('/dashboard');
  }, [carregando, bastidor, router]);

  const comprar = (id: string) => {
    logComprar(p.slug, id === 'pacote' ? 'pacote' : mensal && ehAdicional(id) ? 'mensal' : 'produto', 'pagina');
    abrir(id);
  };

  const liberado = carregando ? null : estadoLiberado(p.id, { tem, origem, plano, assinante });
  // Quem paga o adicional vê "Ativo, renova em" no lugar do "Você já tem". O cancelado continua com acesso até a data.
  const pagaAdicional = !carregando && !!ativo;

  // Comprou o pacote e está sem a assinatura: o caminho é reativar, nunca uma compra nova.
  const parado = !carregando && !pagaAdicional && pacoteParado(pacote, !!liberado);
  const noPacote = !carregando && !liberado && pacote.oferta?.falta.some((i) => i.id === p.id) ? pacote.oferta : null;

  // Só quem está trancado, uma vez por produto aberto: o `carregando` volta a oscilar e o "Veja também" troca de slug.
  const trancado = !carregando && bastidor && !liberado && !pagaAdicional && !parado;
  const vistoRef = useRef('');
  useEffect(() => {
    if (!trancado || vistoRef.current === p.slug) return;
    vistoRef.current = p.slug;
    logProdutoVisto(p.slug);
  }, [trancado, p.slug]);

  const Selo = c.iconeSelo;
  const btnAbrir = (grande: boolean) => (
    <Link href={p.rotaAbrir} className={`${s.btn} ${grande ? s.btnGrande : ''} ${s.btnPrim}`}>{p.abrirBotao}</Link>
  );

  /**
   * O botão de compra. Para quem já tem, o estado e o botão "Abrir". Enquanto o servidor não responde, nada de compra.
   * `comCancelar`: só o herói traz o Cancelar do adicional; os outros pontos mostram o selo e o "Abrir".
   */
  const acao = (grande = true, comCancelar = false, comPacote = true) => {
    if (carregando) return <span className={s.btnEspera} aria-hidden="true" />;
    if (pagaAdicional && ativo) {
      if (comCancelar) return <EstadoAdicional ativo={ativo} nome={p.nome} abrir={btnAbrir(grande)} />;
      return (
        <div className={s.jaTem}>
          <SeloAtivo ativo={ativo} nome={p.nome} />
          {btnAbrir(grande)}
        </div>
      );
    }
    if (liberado) {
      return (
        <div className={s.jaTem}>
          <span className={s.seloOk}><Check size={14} aria-hidden="true" />{liberado.titulo}</span>
          <Link href={p.rotaAbrir} className={`${s.btn} ${grande ? s.btnGrande : ''} ${s.btnPrim}`}>{p.abrirBotao}</Link>
        </div>
      );
    }
    if (parado) {
      return <Link href="/minha-conta" className={`${s.btn} ${grande ? s.btnGrande : ''} ${s.btnPrim}`}>Ver a assinatura</Link>;
    }
    const avulso = (
      <button type="button" className={`${s.btn} ${grande ? s.btnGrande : ''} ${noPacote ? s.btnSec : s.btnPrim}`} onClick={() => comprar(p.id)}>
        {c.botao}
      </button>
    );
    // No quadro de preço o pacote já está logo acima, na prateleira: ali fica só o avulso.
    if (!noPacote || !comPacote) return avulso;
    return (
      <div className={s.duas}>
        <button type="button" className={`${s.btn} ${grande ? s.btnGrande : ''} ${s.btnPrim}`} onClick={() => abrirPacote('pagina', 'oferta')}>
          {textoComprar(noPacote)}
        </button>
        {avulso}
      </div>
    );
  };

  return (
    <div className={s.pagina}>
      <Link href="/produtos" className={s.volta}><ArrowLeft size={16} aria-hidden="true" />Voltar para a loja</Link>

      {/* ── Herói ── */}
      <header className={s.heroi}>
        <div className={s.heroiTexto}>
          <span className={s.selo}><Selo size={14} aria-hidden="true" />{c.selo}</span>
          <h1>{c.titulo}</h1>
          <p className={s.sub}>{c.subtitulo}</p>
          <div className={s.cta}>{acao(true, true)}</div>
          {parado && <p className={s.linhaPg}>{preencher(TEXTO_PACOTE.jaComprou, { ferramenta: p.nome })}</p>}
          {/* Com o pacote, a linha do pagamento avulso fica no quadro de preço, ao lado do valor de que ela fala. */}
          {!liberado && !pagaAdicional && !carregando && !parado && !noPacote && <p className={s.linhaPg}>{c.linhaPagamento}</p>}
          {liberado && !pagaAdicional && <p className={s.linhaPg}>{liberado.texto}</p>}
        </div>
        <div className={`${s.heroiImg} ${c.hero.length > 1 ? s.heroiDupla : ''}`}>
          {c.hero.map((im) => (
            <Image key={im.src} src={im.src} alt={im.alt} width={im.largura} height={im.altura} priority
              sizes="(max-width: 900px) 100vw, 480px" />
          ))}
        </div>
      </header>

      {/* ── Para quem é ── */}
      <section className={s.secao} aria-labelledby="v-quem">
        <h2 id="v-quem">Para quem é</h2>
        <div className={s.cartoes}>
          {c.paraQuem.map((i) => (
            <div key={i.titulo} className={s.mini}>
              <i.icone size={20} aria-hidden="true" />
              <b>{i.titulo}</b>
              <p>{i.texto}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Como funciona ── */}
      <section className={s.secao} aria-labelledby="v-como">
        <h2 id="v-como">Como funciona</h2>
        <div className={s.como}>
          <ol className={s.passos}>
            {c.como.map((x, i) => (
              <li key={x.titulo}>
                <span className={s.num}>{i + 1}</span>
                <div><b>{x.titulo}</b><p>{x.texto}</p></div>
              </li>
            ))}
          </ol>
          <div className={s.comoImg}>
            <Image src={c.comoImagem.src} alt={c.comoImagem.alt} width={c.comoImagem.largura} height={c.comoImagem.altura}
              sizes="(max-width: 900px) 100vw, 420px" />
          </div>
        </div>
      </section>

      {/* ── O que resolve ── */}
      <section className={s.secao} aria-labelledby="v-resolve">
        <h2 id="v-resolve">O que resolve</h2>
        <div className={s.cartoes}>
          {c.resolve.map((i) => (
            <div key={i.titulo} className={s.mini}>
              <i.icone size={20} aria-hidden="true" />
              <b>{i.titulo}</b>
              <p>{i.texto}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Quadro de preço ── */}
      <section className={s.secao} aria-labelledby="v-preco">
        <h2 id="v-preco" className={s.somenteLeitor}>Preço e o que está incluso</h2>
        {noPacote && <div className={s.pacoteAntes}><PacotePrateleira origem="pagina" ferramenta={p.nome} /></div>}
        <div className={`${s.destaque} ${noPacote ? s.destaqueCalmo : ''}`}>
          <div className={s.destaqueEsq}>
            {parado ? null : mensal ? (
              <p className={s.valor}>
                <small>Cancele quando quiser e use até o fim do mês pago.</small>
                {brl(precos.avulso)}<span className={s.valorPeriodo}> por mês</span>
              </p>
            ) : (
              <p className={s.valor}><small>Um pagamento, sem mensalidade.</small>{brl(p.preco)}</p>
            )}
            <div className={s.cta}>{acao(true, false, false)}</div>
            {noPacote && <p className={s.linhaPg}>{c.linhaPagamento}</p>}
          </div>
          <div>
            <ul className={s.incl}>
              {c.quadro.map((x) => <li key={x}><Check size={16} aria-hidden="true" />{x}</li>)}
            </ul>
            <p className={s.rodapeQuadro}>{c.rodapeQuadro}</p>
          </div>
        </div>
        {/* O pacote logo abaixo do preço: quem chegou até aqui decide entre uma e as quatro. */}
        {mostraPacote && !liberado && !pagaAdicional && (
          <div className={s.pacoteVem}>
            <CartaoPacote
              preco={precos.pacoteApp}
              avulso={precos.avulso}
              jaPagaAvulsas={avulsasAtivas(ad.ativos).length > 0}
              onComprar={() => comprar('pacote')}
            />
          </div>
        )}
      </section>

      {/* ── Perguntas ── */}
      <section className={s.secao} aria-labelledby="v-perguntas">
        <h2 id="v-perguntas">Perguntas</h2>
        <div className={s.faq}>
          {c.perguntas.map((q) => (
            <details key={q.p}>
              <summary>{q.p}<ChevronDown size={18} aria-hidden="true" /></summary>
              <p>{q.r}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ── Fechamento ── */}
      <div className={s.final}>
        <h2>{c.fechamento}</h2>
        <div className={s.cta}>{acao()}</div>
      </div>

      <VejaTambem atual={p.id} onLiberar={abrir} />
      {modal}
    </div>
  );
}
