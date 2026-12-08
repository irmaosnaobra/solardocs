'use client';

// Visão geral do Fichas na Mão: os números do período (site + Hotmart), as vendas por
// etapa na ordem do funil, por dia, por forma de pagamento e os links de trabalho.
import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import admin from '../../admin.module.css';
import s from './FichasPanel.module.css';
import { Barra, GraficoDias, Numero, Titulo, Topo, Vazio } from './fichasComum';
import {
  ETAPAS_ATIVAS, ETAPA_DESC, LINKS, fmtBrl, fmtEur, fmtFracao, fmtInt, fmtPct, lerFunil, lerResumo, nomeCriativo,
} from './fichasDados';
import { useJaLidoFichas, useLeituraFichas } from './FichasContexto';
import type { ResumoFichas } from './hubFichas.types';

type Medida = 'eur' | 'pedidos' | 'visitas';
const MEDIDAS: { k: Medida; label: string }[] = [
  { k: 'eur', label: 'Faturamento' }, { k: 'pedidos', label: 'Pedidos' }, { k: 'visitas', label: 'Visitas' },
];

export default function FichasVisaoPanel() {
  const { dados, anterior, carregando, erro } = useLeituraFichas('resumo', lerResumo);
  const d = anterior;
  // Vazio de verdade: nem visita, nem venda, nem Multibanco, nem reembolso.
  const vazio = !!dados && dados.visitas === 0 && dados.pedidos === 0 && dados.aguardandoPagamento === 0 && dados.itensAprovados === 0
    && dados.reembolsos === 0 && dados.pedidosReembolso === 0;

  return (
    <div>
      <Topo cab={d} carregando={carregando} erro={erro} oque="o resumo" />
      {vazio && <Vazio titulo="Nenhuma visita e nenhuma venda neste período.">Escolha um período maior ou toque em Atualizar daqui a pouco.</Vazio>}
      {d && !vazio && (
        <div className={carregando ? s.velho : undefined} aria-busy={carregando}>
          <Numeros d={d} />
          <MelhorCriativo />
          <div className={s.duas}>
            <Etapas d={d} />
            <Pagamentos d={d} />
          </div>
          <PorDia d={d} />
        </div>
      )}
      <Links />
    </div>
  );
}

function Numeros({ d }: { d: ResumoFichas }) {
  // Dinheiro primeiro: no celular o faturamento ocupa a linha inteira, logo abaixo do período.
  return (
    <div className={s.numeros}>
      <Numero rotulo="Faturamento" valor={fmtEur(d.faturamento.eur)} tom="marca" largo
        sub={<>
          <span className={s.subLinha}>Pago pelos clientes, com IVA</span>
          <span className={`${s.subLinha} ${s.subForte}`}>{fmtBrl(d.faturamento.brl)} líquido para você</span>
        </>} />
      <Numero rotulo="Pedidos" valor={fmtInt(d.pedidos)} tom="compra" sub={d.pedidos === 1 ? 'Venda paga do produto principal' : 'Vendas pagas do produto principal'} />
      <Numero rotulo="Aguardando pagamento" valor={fmtInt(d.aguardandoPagamento)} tom={d.aguardandoPagamento ? 'atencao' : undefined}
        sub={d.aguardandoPagamento ? 'Multibanco, paga depois' : 'Nenhum Multibanco em aberto'} />
      <Numero rotulo="Reembolsos" valor={fmtInt(d.reembolsos)} tom={d.reembolsos ? 'ruim' : d.pedidosReembolso ? 'atencao' : undefined}
        sub={d.pedidosReembolso
          ? `${fmtInt(d.pedidosReembolso)} ${d.pedidosReembolso === 1 ? 'pedido de reembolso' : 'pedidos de reembolso'} em aberto`
          : d.reembolsos ? 'Já devolvidos, fora do faturamento' : 'Nenhum no período'} />
      <Numero rotulo="Visitas" valor={fmtInt(d.visitas)} sub="Na página de venda" />
      <Numero rotulo="Cliques no checkout" valor={fmtInt(d.cliquesCheckout)} sub={`${fmtPct(d.cliquesCheckout, d.visitas)} das visitas`} />
      <Numero rotulo="Conversão" valor={d.visitas ? fmtFracao(d.conversao) : '—'} sub="De visita para pedido" />
      <Numero rotulo="Ticket médio" valor={d.pedidos ? fmtEur(d.ticketMedioEur) : '—'} sub="Por pedido, com bumps e upsells" />
    </div>
  );
}

/** Só aparece se o Funil já foi lido neste período (não pede nada a mais). */
function MelhorCriativo() {
  const f = useJaLidoFichas('funil', lerFunil);
  const top = f?.porCriativo.filter((c) => c.pedidos > 0 && c.sck !== '(sem origem)')
    .sort((a, b) => b.pedidos - a.pedidos || b.eur - a.eur)[0];
  if (!top) return null;
  return (
    <p className={s.destaque}>
      Melhor criativo: <b>{nomeCriativo(top.sck)}</b> · {fmtInt(top.pedidos)} {top.pedidos === 1 ? 'pedido' : 'pedidos'} · {fmtEur(top.eur)}
    </p>
  );
}

function Etapas({ d }: { d: ResumoFichas }) {
  const linhas = d.porEtapa.filter((e) => ETAPAS_ATIVAS.includes(e.rotulo) || e.aprovadas > 0);
  return (
    <section className={s.bloco} aria-labelledby="fi-etapas">
      <div className={s.blocoTopo}>
        <Titulo id="fi-etapas" dica="Itens pagos e não devolvidos de cada etapa, na ordem do funil. O valor em euro é o que o cliente pagou, com IVA; o em reais é o líquido para você. A taxa é sobre os pedidos do produto principal: de cada 100 pedidos, quantos levaram aquela etapa também.">
          Vendas por etapa
        </Titulo>
      </div>
      <div className={`${s.etapaLinha} ${s.etapaCab}`} aria-hidden="true">
        <span>Etapa</span><span>Vendas</span><span>Dos pedidos</span><span>Pago e líquido</span>
      </div>
      <ul className={s.lista}>
        {linhas.map((e, i) => {
          const taxa = d.pedidos ? e.aprovadas / d.pedidos : 0;
          const front = i === 0 && e.rotulo === 'Produto Front';
          return (
            <li key={e.rotulo} className={`${s.etapaLinha} ${e.aprovadas ? '' : s.apagada}`}>
              <span className={s.etapaNome}>
                <b>{e.rotulo}</b>
                <small>{ETAPA_DESC[e.rotulo] ?? ''}</small>
              </span>
              <span className={s.etapaN}>{fmtInt(e.aprovadas)}</span>
              <span className={s.etapaTaxa}>
                <span>{d.pedidos ? fmtFracao(taxa) : '—'}<small className={s.soCelular}> dos pedidos</small></span>
                <Barra f={front ? 1 : taxa} tom={front ? 'compra' : undefined} />
              </span>
              <span className={s.etapaValor}>
                {fmtEur(e.eur)}
                <small>{fmtBrl(e.brl)} líquido</small>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Pagamentos({ d }: { d: ResumoFichas }) {
  const total = d.porPagamento.reduce((t, p) => t + p.aprovadas + p.aguardando, 0);
  return (
    <section className={s.bloco} aria-labelledby="fi-pag">
      <div className={s.blocoTopo}>
        <Titulo id="fi-pag" dica="Pedidos do produto principal por forma de pagamento. Multibanco gera uma referência e o cliente paga depois, no banco ou na app.">
          Forma de pagamento
        </Titulo>
      </div>
      {d.porPagamento.length === 0 ? (
        <p className={s.nota}>Nenhum pedido neste período.</p>
      ) : (
        <ul className={s.pagamentos}>
          {d.porPagamento.map((p) => (
            <li key={p.pagamento}>
              <div className={s.pagLinha}>
                <span className={s.pagNome}>{p.pagamento || 'Não informado'}</span>
                <span className={s.pagNum}>{fmtInt(p.aprovadas)} {p.aprovadas === 1 ? 'pago' : 'pagos'}</span>
              </div>
              <Barra f={total ? (p.aprovadas + p.aguardando) / total : 0} />
              {p.aguardando > 0 && <div className={`${s.pagSub} ${s.pagSubAtencao}`}>{fmtInt(p.aguardando)} aguardando pagamento</div>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PorDia({ d }: { d: ResumoFichas }) {
  const [medida, setMedida] = useState<Medida>('eur');
  const nome = MEDIDAS.find((m) => m.k === medida)?.label ?? '';
  return (
    <section className={s.bloco} aria-labelledby="fi-dia">
      <div className={s.blocoTopo}>
        <Titulo id="fi-dia" dica="Dia contado no horário de Brasília. Faturamento é o que o cliente pagou, com IVA.">Por dia</Titulo>
        <div className={s.periodos} role="group" aria-label="Medida do gráfico">
          {MEDIDAS.map((m) => (
            <button key={m.k} type="button" aria-pressed={medida === m.k}
              className={medida === m.k ? admin.periodActive : admin.periodBtn} onClick={() => setMedida(m.k)}>
              {m.label}
            </button>
          ))}
        </div>
      </div>
      {d.porDia.length > 1 ? (
        <GraficoDias nome={nome} fmt={medida === 'eur' ? fmtEur : fmtInt}
          pontos={d.porDia.map((x) => ({ dia: x.dia, valor: medida === 'eur' ? x.eur : medida === 'pedidos' ? x.pedidos : x.visitas }))} />
      ) : (
        <p className={s.nota}>O período tem um dia só. Os números de cima já são o dia.</p>
      )}
    </section>
  );
}

function Links() {
  return (
    <section className={s.bloco} aria-labelledby="fi-links">
      <div className={s.blocoTopo}><Titulo id="fi-links">Links</Titulo></div>
      <ul className={s.links}>
        {LINKS.map((l) => (
          <li key={l.href}>
            <a href={l.href} target="_blank" rel="noopener noreferrer" className={s.link}>
              <span>
                <b>{l.label}</b>
                <small>{l.dica}</small>
              </span>
              <ArrowUpRight size={16} aria-hidden="true" />
              <span className={s.leitor}>(abre em outra aba)</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
