'use client';

// O funil no formato do UTMify (pedido do dono, 08/12/2026): faixas centralizadas, cada uma
// mais estreita que a anterior, com o número grande dentro e a taxa de passagem entre elas.
// Cliques no anúncio vêm do Meta (/admin/fichas/publico). O desenho espera o Meta responder
// (esqueleto do mesmo tamanho, sem pulo); se o Meta falhar ou vier com 0, começa em Visitas.
// O resto vem do /admin/fichas/funil (site + Hotmart).
import f from './FichasFunilDesenho.module.css';
import { fmtInt, fmtPct, lerPublico } from './fichasDados';
import { useLeituraFichas } from './FichasContexto';
import type { FunilFichas } from './hubFichas.types';

type Etapa = { chave: string; rotulo: string; n: number; venda?: boolean };

// Degradê da tinta do produto, do escuro para o claro (texto branco passa AA em todos).
const TONS = ['#1E3A5F', '#2A4A73', '#365A86', '#426A98'];
const VERDE = '#2C7350';
/** Largura mínima da faixa, para o número e o nome caberem no celular. */
const PISO = 50;
/** Cada faixa fica pelo menos isto mais estreita que a de cima, para o desenho ler como funil. */
const PASSO = 5;
const ACIMA = 'Mais que a etapa de cima (tráfego orgânico ou pagamento atrasado).';

function larguras(ns: number[]): number[] {
  const max = Math.max(1, ...ns);
  const out: number[] = [];
  ns.forEach((n, i) => {
    const prop = PISO + (100 - PISO) * (n / max);
    const teto = i === 0 ? 100 : out[i - 1] - PASSO;
    out.push(Math.max(PISO - PASSO * 2, Math.min(prop, teto)));
  });
  return out;
}

/** Trapézio: em cima a largura desta faixa, embaixo a da próxima (a última é reta). */
function forma(w: number[], i: number) {
  const prox = w[i + 1] ?? w[i];
  const recuo = i < w.length - 1 ? ((1 - prox / w[i]) / 2) * 100 : 0;
  return { width: `${w[i]}%`, clipPath: `polygon(0 0, 100% 0, ${100 - recuo}% 100%, ${recuo}% 100%)` };
}

export default function FichasFunilDesenho({ d }: { d: FunilFichas }) {
  const pub = useLeituraFichas('publico', lerPublico);
  // Espera o Meta para não desenhar 4 faixas e pular para 5.
  if (pub.carregando) return <Esqueleto />;

  const n = (chave: string) => d.passos.find((p) => p.chave === chave)?.n ?? 0;
  const metaFalhou = !!pub.erro || !pub.dados;
  const cliquesAnuncio = !metaFalhou && pub.dados && pub.dados.total.cliques > 0 ? pub.dados.total.cliques : null;

  const etapas: Etapa[] = [
    ...(cliquesAnuncio !== null ? [{ chave: 'anuncio', rotulo: 'Cliques no anúncio', n: cliquesAnuncio }] : []),
    { chave: 'visita', rotulo: 'Visitas na página', n: n('visita') },
    { chave: 'viu_planos', rotulo: 'Viu os planos', n: n('viu_planos') },
    { chave: 'clique_checkout', rotulo: 'Checkout iniciado', n: n('clique_checkout') },
    { chave: 'compra_front', rotulo: 'Vendas aprovadas', n: n('compra_front'), venda: true },
  ];
  const w = larguras(etapas.map((e) => e.n));
  const primeira = etapas[0];
  const vendas = etapas[etapas.length - 1].n;
  const saiu = n('abandono_checkout');
  const checkout = n('clique_checkout');
  // A maior perda em número de pessoas vai em âmbar.
  const perdas = etapas.map((e, i) => (i === 0 ? 0 : etapas[i - 1].n - e.n));
  const maiorPerda = Math.max(0, ...perdas);

  return (
    <section className={f.caixa} aria-labelledby="fi-funil-desenho">
      <h3 id="fi-funil-desenho" className={f.titulo}>Funil do período</h3>
      <ol className={f.funil}>
        {etapas.map((e, i) => (
          <li key={e.chave} className={f.passo}>
            {i > 0 && <Taxa n={e.n} base={etapas[i - 1].n} pior={maiorPerda > 0 && perdas[i] === maiorPerda} />}
            <div className={f.faixa} style={{ ...forma(w, i), background: e.venda ? VERDE : TONS[Math.min(i, TONS.length - 1)] }}>
              <b>{fmtInt(e.n)}</b>
              <span>{e.rotulo}</span>
            </div>
          </li>
        ))}
      </ol>
      <div className={f.total}>
        <p>Conversão total <b>{vendas > primeira.n ? '100%+' : fmtPct(vendas, primeira.n)}</b>
          <span>vendas ÷ {cliquesAnuncio !== null ? 'cliques no anúncio' : 'visitas'}</span></p>
        {cliquesAnuncio !== null && <small>A Visão geral usa vendas ÷ visitas.</small>}
      </div>
      <p className={f.saida}>
        Saíram do checkout sem pagar: <b>{fmtInt(saiu)}</b>
        {checkout > 0 && <> ({fmtPct(Math.min(saiu, checkout), checkout)} de quem iniciou)</>}
      </p>
      {metaFalhou && <p className={f.nota}>Não consegui ler os cliques do Meta. O funil começa nas visitas.</p>}
      {!metaFalhou && cliquesAnuncio === null && <p className={f.nota}>Sem cliques do Meta neste período. O funil começa nas visitas.</p>}
    </section>
  );
}

/** Taxa entre duas faixas, com a perda em número. Acima de 100% vira "100%+". */
function Taxa({ n, base, pior }: { n: number; base: number; pior: boolean }) {
  if (base <= 0) return <p className={f.taxa} aria-label="Sem base para a taxa">—</p>;
  const cls = `${f.taxa} ${pior ? f.pior : ''}`;
  if (n > base) {
    return (
      <p className={cls} title={ACIMA}>
        100%+ <span className={f.dica}>mais que a etapa de cima</span>
      </p>
    );
  }
  const perda = base - n;
  return (
    <p className={cls} aria-label={`${fmtPct(n, base)} passaram, ${fmtInt(perda)} ficaram`}>
      {fmtPct(n, base)} <span aria-hidden="true">↓</span>
      {perda > 0 && <span className={f.perda} aria-hidden="true"> · −{fmtInt(perda)}</span>}
    </p>
  );
}

/** Mesmo tamanho do funil de 5 faixas, enquanto o Meta não responde. */
function Esqueleto() {
  const w = larguras([5, 4, 3, 2, 1]);
  return (
    <section className={f.caixa} aria-busy="true" aria-label="Carregando o funil">
      <h3 className={f.titulo}>Funil do período</h3>
      <ol className={f.funil} aria-hidden="true">
        {w.map((_, i) => (
          <li key={i} className={f.passo}>
            {i > 0 && <p className={f.taxa}>&nbsp;</p>}
            <div className={`${f.faixa} ${f.osso}`} style={forma(w, i)} />
          </li>
        ))}
      </ol>
      <div className={`${f.total} ${f.osso}`}><p>&nbsp;</p></div>
      <p className={f.saida}>&nbsp;</p>
    </section>
  );
}
