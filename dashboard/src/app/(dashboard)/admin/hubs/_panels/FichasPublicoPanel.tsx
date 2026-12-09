'use client';

// Público do Fichas na Mão (08/12/2026): quem viu os anúncios do Meta no período, em
// porcentagem, por gênero, idade, região de Portugal e onde no app. Lê /admin/fichas/publico;
// a api já tira o que tem 0,1% ou menos e conta quantos saíram em `ocultos` (o painel corta de novo).
// A % grande é de quem viu (impressões); cliques e compras vêm embaixo, menores.
import { useState } from 'react';
import InfoHint from '@/components/InfoHint/InfoHint';
import s from './FichasPanel.module.css';
import p from './FichasPublico.module.css';
import { Titulo, Topo, Vazio } from './fichasComum';
import { fmtInt, lerPublico } from './fichasDados';
import { useLeituraFichas } from './FichasContexto';
import type { AberturaPublicoFichas, FichasPublico, ItemPublicoFichas } from './hubFichas.types';

/** A api vai mandar, de forma opcional, o que ficou escondido abaixo do corte. */
type Abertura = AberturaPublicoFichas & { comprasOcultas?: number; cliquesOcultos?: number };
type Chave = 'genero' | 'idade' | 'regiao' | 'posicionamento';

// Ordem de leitura (DOM e celular): gênero, idade, região, onde no app.
const BLOCOS: { k: Chave; titulo: string; dica: string; corte?: number }[] = [
  { k: 'genero', titulo: 'Gênero', dica: 'Como o Meta classifica quem viu o anúncio.' },
  { k: 'idade', titulo: 'Idade', dica: 'Faixa de idade de quem viu o anúncio, segundo o Meta.' },
  { k: 'regiao', titulo: 'Região de Portugal', dica: 'Região de onde a pessoa viu o anúncio, segundo o Meta.', corte: 5 },
  { k: 'posicionamento', titulo: 'Onde no app', dica: 'Em que lugar do Facebook ou do Instagram o anúncio apareceu.' },
];
/** Com menos de 2 compras no melhor item, não dá para dizer quem compra mais. */
const BASE_COMPRAS = 2;

const numero = (x: unknown) => typeof x === 'number' && Number.isFinite(x);

/** A api manda de 0 a 100 com uma casa. */
const pct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const visiveis = (a: Abertura) => a.itens
  .filter((i) => numero(i.pctImpressoes) && i.pctImpressoes > 0.1)
  .sort((x, y) => y.pctImpressoes - x.pctImpressoes);
/** Os que mais compraram (todos os empatados), só com base de 2 compras ou mais. */
function campeoes(a: Abertura): ItemPublicoFichas[] {
  const itens = visiveis(a);
  const max = Math.max(0, ...itens.map((i) => i.compras));
  return max >= BASE_COMPRAS ? itens.filter((i) => i.compras === max) : [];
}
const nomes = (l: ItemPublicoFichas[]) => l.map((i) => i.rotulo).join(' e ');

export default function FichasPublicoPanel() {
  const { dados, anterior, carregando, erro } = useLeituraFichas('publico', lerPublico);
  const d = anterior;
  const vazio = !!dados && dados.total.impressoes === 0;
  const semCompras = !!d && d.total.compras === 0;
  const bloco = (b: (typeof BLOCOS)[number]) => d && (
    <Bloco key={b.k} id={`fi-pub-${b.k}`} titulo={b.titulo} dica={b.dica} a={d[b.k] as Abertura}
      semCompras={semCompras} corte={b.corte} area={p[`area_${b.k}`]} />
  );

  return (
    <div>
      <Topo cab={d} carregando={carregando} erro={erro} oque="o público" erroTitulo="Não deu para ler os anúncios do Meta agora." />
      {d && (
        <p className={p.faixa}>
          <span>Anúncios do Meta no período. Só aparece o que passa de 0,1%.</span>
          <InfoHint>As compras aqui são as que o Meta registrou. O total real de vendas está na Visão geral.</InfoHint>
        </p>
      )}
      {vazio && <Vazio titulo="Sem anúncio rodando no período.">Quando um anúncio do Fichas na Mão rodar, o público aparece aqui.</Vazio>}
      {d && !vazio && (
        <div className={carregando ? s.velho : undefined} aria-busy={carregando}>
          <Sintese d={d} />
          {/* Ordem de leitura no DOM; no computador a grade põe Gênero + Onde à esquerda e Idade + Região à direita. */}
          <div className={p.grade}>{BLOCOS.map(bloco)}</div>
        </div>
      )}
    </div>
  );
}

function Sintese({ d }: { d: FichasPublico }) {
  const viu = BLOCOS.map((b) => visiveis(d[b.k] as Abertura)[0]).filter(Boolean);
  const compra = BLOCOS.map((b) => campeoes(d[b.k] as Abertura)).filter((l) => l.length > 0);
  return (
    <div className={p.sintese}>
      <p>
        <b>{fmtInt(d.total.impressoes)}</b> vezes que o anúncio apareceu · <b>{fmtInt(d.total.cliques)}</b> {d.total.cliques === 1 ? 'clique' : 'cliques'}
        {' · '}<b>{fmtInt(d.total.compras)}</b> {d.total.compras === 1 ? 'compra' : 'compras'} pelo Meta
      </p>
      <dl className={p.sinteseLista}>
        <div>
          <dt>Quem mais viu</dt>
          <dd>{viu.length ? viu.map((i, n) => <span key={n}>{i.rotulo} <b>{pct(i.pctImpressoes)}</b></span>) : '—'}</dd>
        </div>
        <div>
          <dt>Quem mais compra</dt>
          <dd className={compra.length ? p.verde : p.mudo}>
            {d.total.compras === 0 ? 'sem compras no período'
              : compra.length ? compra.map((l, n) => <span key={n}>{nomes(l)} <b>({fmtInt(l[0].compras)})</b></span>)
                : 'poucas compras para comparar'}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function Bloco({ id, titulo, dica, a, semCompras, corte, area }: {
  id: string; titulo: string; dica: string; a: Abertura; semCompras: boolean; corte?: number; area?: string;
}) {
  const [todas, setTodas] = useState(false);
  const itens = visiveis(a);
  const topo = new Set(campeoes(a).map((i) => i.chave));
  const sobra = corte && itens.length > corte ? itens.length - corte : 0;
  const listaId = `${id}-lista`;

  return (
    <section className={`${s.bloco} ${p.bloco} ${area ?? ''}`} aria-labelledby={id}>
      <div className={p.cabeca}>
        <Titulo id={id} dica={`${dica} As compras são as que o Meta registrou.`}>{titulo}</Titulo>
        <span className={p.legenda}>% de quem viu · dos cliques · {semCompras ? 'sem compras no período' : 'das compras'}</span>
      </div>
      {itens.length === 0 ? <p className={s.nota}>Nada passou de 0,1% neste período.</p> : (
        <ul className={p.lista} id={listaId}>
          {itens.map((it, n) => {
            const top = topo.has(it.chave);
            const escondido = !!corte && n >= corte && !todas;
            return (
              <li key={it.chave} className={`${p.item} ${escondido ? p.extra : ''}`}>
                <div className={p.linha}>
                  <span className={p.rotulo}>
                    {it.rotulo}
                    {top && <span className={p.selo}>mais compra</span>}
                  </span>
                  <span className={p.valor}>{pct(it.pctImpressoes)}</span>
                </div>
                <div className={p.trilho} aria-hidden="true">
                  <span style={{ width: `${Math.min(100, it.pctImpressoes)}%` }} />
                </div>
                <Detalhe it={it} semCompras={semCompras} top={top} />
              </li>
            );
          })}
        </ul>
      )}
      {sobra > 0 && (
        <button type="button" className={p.verTodas} aria-expanded={todas} aria-controls={listaId} onClick={() => setTodas((v) => !v)}>
          {todas ? 'Ver menos' : `Ver todas (${fmtInt(itens.length)})`}
        </button>
      )}
      {a.ocultos > 0 && (
        <p className={p.ocultos}>
          +{fmtInt(a.ocultos)} {a.ocultos === 1 ? 'item' : 'itens'} com 0,1% ou menos de quem viu
          {(a.comprasOcultas ?? 0) > 0 && ` (${fmtInt(a.comprasOcultas ?? 0)} ${a.comprasOcultas === 1 ? 'compra' : 'compras'})`}
        </p>
      )}
    </section>
  );
}

/** Cliques e compras do item; o trecho some quando a api manda null. */
function Detalhe({ it, semCompras, top }: { it: ItemPublicoFichas; semCompras: boolean; top: boolean }) {
  const cliques = it.pctCliques !== null && numero(it.pctCliques);
  const compras = !semCompras && it.pctCompras !== null && numero(it.pctCompras);
  if (!cliques && !compras) return null;
  return (
    <div className={p.sub}>
      {cliques && <span>{pct(it.pctCliques as number)} dos cliques</span>}
      {compras && (
        <span className={top ? p.verde : undefined}>
          {pct(it.pctCompras as number)} das compras{it.compras > 0 ? ` (${fmtInt(it.compras)})` : ''}
        </span>
      )}
    </div>
  );
}
