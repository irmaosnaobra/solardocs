'use client';

import Link from 'next/link';
import { Check, Layers, Lock } from 'lucide-react';
import type { OfertaPacote } from '@/lib/loja/pacote';
import { PEDACOS_DO_PRECO, TEXTO_PACOTE, preencher, reais, textoPeDaLista } from '@/lib/loja/pacoteTextos';
import s from './Pacote.module.css';

/** As peças que o card, a prateleira e o pagamento dividem. Texto só de `pacoteTextos`; número só da oferta recebida. */

export function SeloPacote() {
  return <span className={s.selo}><Layers size={14} aria-hidden="true" />{TEXTO_PACOTE.selo}</span>;
}

/** "De X por Y." com a condição de acesso sempre colada ao preço. `preco` troca o valor pelo que a cobrança devolveu. */
export function LinhaPreco({ oferta, preco, pequena = false }: { oferta: OfertaPacote; preco?: number; pequena?: boolean }) {
  const t = PEDACOS_DO_PRECO;
  return (
    <p className={`${s.linhaPreco} ${pequena ? s.linhaPrecoPequena : ''}`}>
      <span className={s.valores}>
        {t.antes}<s>{reais(oferta.soma)}</s>{t.meio}<strong>{reais(preco ?? oferta.preco)}</strong>{t.ponto}
      </span>{' '}
      <span className={s.condicao}>{t.condicao}</span>
    </p>
  );
}

export function ListaDoPacote({ oferta }: { oferta: OfertaPacote }) {
  const l = TEXTO_PACOTE.lista;
  return (
    <div className={s.lista}>
      <h3>{l.cabecalho}</h3>
      <ul>
        {oferta.falta.map((i) => (
          <li key={i.id}>
            <span className={s.item}>
              <Check size={16} aria-hidden="true" />
              <span className={s.itemNome}>{i.nome}</span>
              <span className={s.itemPreco}>{preencher(l.avulso, { preco_avulso: i.preco })}</span>
            </span>
            {i.porMes && <span className={s.itemAviso}>{l.porMes}</span>}
          </li>
        ))}
      </ul>
      <p className={s.listaPe}>{textoPeDaLista(oferta)}</p>
    </div>
  );
}

/** Quem comprou o pacote e está sem a assinatura: convite para reativar no lugar de qualquer botão de compra. */
export function AvisoPacoteParado({ ferramenta, titulo }: { ferramenta: string; /** O nome da ferramenta como título da tela (cadeado). */ titulo?: boolean }) {
  return (
    <div className={s.parado}>
      <span className={s.paradoIcone}><Lock size={20} aria-hidden="true" /></span>
      {titulo && <h1>{ferramenta}</h1>}
      <p>{preencher(TEXTO_PACOTE.jaComprou, { ferramenta })}</p>
      <Link href="/minha-conta" className={`${s.btn} ${s.btnComprar}`}>Ver a assinatura</Link>
    </div>
  );
}
