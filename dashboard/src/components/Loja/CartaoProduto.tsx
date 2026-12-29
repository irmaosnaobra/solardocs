'use client';

import Image from 'next/image';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { brl, type EstadoLiberado, type ProdutoDaLoja } from '@/lib/loja/catalogo';
import { ativoQueCobre, ehAdicional, useAdicionais } from '@/lib/loja/adicionais';
import { adicionalNaTela, pacoteParado } from '@/lib/loja/pacote';
import { TEXTO_PACOTE, preencher } from '@/lib/loja/pacoteTextos';
import { useVendaDaLoja } from '@/lib/loja/usePacote';
import { logCadeado, logComprar } from '@/utils/logProduto';
import { EstadoAdicional } from './Adicional';
import s from './Loja.module.css';

/**
 * O cartão de um produto da loja. Duas caras:
 * - `liberado` vazio: imagem, nome, preço, promessa, "Liberar por R$ X" (abre o checkout) e "Ver ..." (página de venda).
 * - `liberado` preenchido: a pessoa já tem (posse, assinatura ou plano anual). Sem preço e sem compra: só "Abrir".
 *
 * Com a venda por mês aberta, o preço vira "por mês". Quem paga o adicional vê "Ativo, renova em" com o Cancelar, mesmo
 * depois de a venda por mês acabar. Com o pacote de ferramentas valendo para a conta, o preço avulso continua à vista e o
 * cartão só leva à página do produto: quem vende o pacote é a prateleira, para não haver dois preços no mesmo cartão.
 */
export default function CartaoProduto({ produto: p, liberado, onLiberar }: {
  produto: ProdutoDaLoja;
  liberado?: EstadoLiberado | null;
  onLiberar?: (id: string) => void;
}) {
  const { pacote, precos, mensal, regra } = useVendaDaLoja();
  const ad = useAdicionais(regra);
  const ativo = regra ? adicionalNaTela(ativoQueCobre(p.id, ad.ativos), pacote.jaTem) : null;
  // `liberado` vazio aqui embaixo: a pessoa não tem o acesso agora.
  const parado = pacoteParado(pacote, !!liberado);
  const noPacote = !!pacote.oferta?.falta.some((i) => i.id === p.id);
  const imagem = (
    <span className={s.imagem}>
      <Image src={p.imagem} alt={p.imgAlt} fill sizes="(max-width: 680px) 100vw, (max-width: 1180px) 50vw, 33vw" />
    </span>
  );

  if (liberado && ativo) {
    return (
      <article className={s.cartao} data-produto={p.id}>
        <Link href={p.rotaAbrir} aria-label={`Abrir ${p.nome}`} tabIndex={-1}>{imagem}</Link>
        <div className={s.corpo}>
          <h3>{p.nome}</h3>
          <EstadoAdicional
            ativo={ativo}
            nome={p.nome}
            compacto
            abrir={<Link href={p.rotaAbrir} className={`${s.btn} ${s.btnPrim}`}>Abrir</Link>}
          />
        </div>
      </article>
    );
  }

  if (liberado) {
    return (
      <article className={s.cartao} data-produto={p.id}>
        <Link href={p.rotaAbrir} aria-label={`Abrir ${p.nome}`} tabIndex={-1}>{imagem}</Link>
        <div className={s.corpo}>
          <span className={s.selo}><Check size={13} aria-hidden="true" />{liberado.titulo}</span>
          <h3>{p.nome}</h3>
          <p>{liberado.texto}</p>
          <div className={s.acoes}>
            <Link href={p.rotaAbrir} className={`${s.btn} ${s.btnPrim}`}>Abrir</Link>
          </div>
        </div>
      </article>
    );
  }

  return (
    <article className={s.cartao} data-produto={p.id}>
      <Link href={p.hrefVer} aria-label={p.ver} tabIndex={-1} onClick={() => logCadeado(p.slug, 'card')}>{imagem}</Link>
      <div className={s.corpo}>
        <h3>{p.nome}</h3>
        {parado ? null : mensal ? (
          <div className={s.preco}>
            <strong>{brl(precos.avulso)}<span className={s.porMes}> por mês</span></strong>
            <small>Cancele quando quiser e use até o fim do mês pago.</small>
          </div>
        ) : (
          <div className={s.preco}><strong>{brl(p.preco)}</strong><small>Um pagamento, sem mensalidade.</small></div>
        )}
        <p>{parado ? preencher(TEXTO_PACOTE.jaComprou, { ferramenta: p.nome }) : p.promessa}</p>
        <div className={s.acoes}>
          {parado ? (
            <Link href="/minha-conta" className={`${s.btn} ${s.btnPrim}`}>Ver a assinatura</Link>
          ) : noPacote ? null : (
            <button type="button" className={`${s.btn} ${s.btnPrim}`} onClick={() => { logComprar(p.slug, mensal && ehAdicional(p.id) ? 'mensal' : 'produto', 'cartao'); onLiberar?.(p.id); }}>
              {mensal ? `Liberar por ${brl(precos.avulso)} por mês` : `Liberar por ${brl(p.preco)}`}
            </button>
          )}
          {!parado && <Link href={p.hrefVer} className={`${s.btn} ${s.btnSec}`} onClick={() => logCadeado(p.slug, 'card')}>{p.ver}</Link>}
        </div>
      </div>
    </article>
  );
}
