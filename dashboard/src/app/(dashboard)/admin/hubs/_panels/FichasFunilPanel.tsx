'use client';

// Funil do Fichas na Mão: os passos da página de venda até a compra (site + Hotmart),
// por criativo (o sck do link do anúncio), por aparelho, por plano e o pós-compra.
import s from './FichasPanel.module.css';
import { Barra, Titulo, Topo, Vazio } from './fichasComum';
import {
  PASSO_NOME, fmtEur, fmtFracao, fmtInt, fmtPct, lerFunil, nomeCriativo, nomeDispositivo, nomePlano,
} from './fichasDados';
import { useLeituraFichas } from './FichasContexto';
import FichasFunilDesenho from './FichasFunilDesenho';
import type { FunilFichas } from './hubFichas.types';

export default function FichasFunilPanel() {
  const { dados, anterior, carregando, erro } = useLeituraFichas('funil', lerFunil);
  const d = anterior;
  const visitas = d?.passos.find((p) => p.chave === 'visita')?.n ?? 0;
  const vazio = !!dados && dados.passos.every((p) => p.n === 0);

  return (
    <div>
      <Topo cab={d} carregando={carregando} erro={erro} oque="o funil" />
      {d && !vazio && (
        <div className={carregando ? s.velho : undefined}>
          <FichasFunilDesenho d={d} />
        </div>
      )}
      {vazio && <Vazio titulo="Ninguém passou pela página neste período.">Escolha um período maior para ver o funil.</Vazio>}
      {d && !vazio && (
        <div className={carregando ? s.velho : undefined} aria-busy={carregando}>
          <Passos d={d} visitas={visitas} />
          <Criativos d={d} />
          <div className={s.duas}>
            <Dispositivos d={d} />
            <Planos d={d} />
          </div>
          <div className={s.duas}>
            <PosCompra d={d} />
            <Extras d={d} />
          </div>
        </div>
      )}
    </div>
  );
}

function Passos({ d, visitas }: { d: FunilFichas; visitas: number }) {
  // "Saiu do checkout" é uma saída, não um passo: a compra se mede sobre quem clicou.
  const ehSaida = (chave: string) => chave === 'abandono_checkout';
  const linhas = d.passos.map((p, i) => {
    const antes = d.passos.slice(0, i).filter((x) => !ehSaida(x.chave));
    const base = antes.length ? antes[antes.length - 1].n : 0;
    return { ...p, saida: ehSaida(p.chave), base, compra: p.chave === 'compra_front' };
  });
  return (
    <section className={s.bloco} aria-labelledby="fi-passos">
      <div className={s.blocoTopo}>
        <Titulo id="fi-passos" dica="Pessoas únicas na página de venda. Saíram do checkout e Compraram vêm da Hotmart. A primeira porcentagem é sobre o passo de cima; a segunda, sobre as visitas.">
          Passos até a compra
        </Titulo>
      </div>
      <div className={`${s.passo} ${s.passoCab}`} aria-hidden="true">
        <span>Passo</span><span>Pessoas</span><span>Do anterior</span><span>Das visitas</span>
      </div>
      <ol className={s.lista}>
        {linhas.map((p, i) => (
          <li key={p.chave} className={`${s.passo} ${p.saida ? s.passoSaida : ''} ${p.compra ? s.passoCompra : ''}`}>
            <span className={s.passoNome}>{PASSO_NOME[p.chave] ?? p.rotulo}</span>
            <span className={s.passoN}>{fmtInt(p.n)}</span>
            <span className={s.passoTaxa}>
              {i === 0 ? <span className={s.mudo}>Início</span> : <span>{fmtPct(p.n, p.base)}<small className={s.soCelular}> do anterior</small></span>}
            </span>
            <span className={s.passoTotal}>
              <span>{fmtPct(p.n, visitas)}<small className={s.soCelular}> das visitas</small></span>
              <Barra f={visitas ? p.n / visitas : 0} tom={p.saida ? 'saida' : p.compra ? 'compra' : undefined} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Criativos({ d }: { d: FunilFichas }) {
  const linhas = [...d.porCriativo].sort((a, b) => b.pedidos - a.pedidos || b.visitas - a.visitas);
  return (
    <section className={s.bloco} aria-labelledby="fi-criativo">
      <div className={s.blocoTopo}>
        <Titulo id="fi-criativo" dica="O criativo é o código sck no link do anúncio (ex.: v-f1). Sem origem junta quem chegou sem esse código: orgânico, link direto ou anúncio sem sck.">
          Por criativo
        </Titulo>
      </div>
      {linhas.length === 0 ? <p className={s.nota}>Nenhuma visita com origem neste período.</p> : (
        <div className={s.rolagem}>
          <table className={`${s.tabela} ${s.cartoes}`}>
            <thead>
              <tr>
                <th scope="col">Criativo</th><th scope="col" className={s.direita}>Visitas</th>
                <th scope="col" className={s.direita}>Cliques</th><th scope="col" className={s.direita}>Pedidos</th>
                <th scope="col" className={s.direita}>Conversão</th><th scope="col" className={s.direita}>Faturamento</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((c) => (
                <tr key={c.sck}>
                  <th scope="row" data-rotulo="Criativo" className={s.chave}>{nomeCriativo(c.sck)}</th>
                  <td data-rotulo="Visitas" className={s.direita}>{fmtInt(c.visitas)}</td>
                  <td data-rotulo="Cliques" className={s.direita}>{fmtInt(c.cliquesCheckout)}</td>
                  <td data-rotulo="Pedidos" className={`${s.direita} ${c.pedidos ? s.verde : ''}`}>{fmtInt(c.pedidos)}</td>
                  <td data-rotulo="Conversão" className={s.direita}>{fmtPct(c.pedidos, c.visitas)}</td>
                  <td data-rotulo="Faturamento" className={`${s.direita} ${s.forte}`}>{fmtEur(c.eur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Dispositivos({ d }: { d: FunilFichas }) {
  const total = d.porDispositivo.reduce((t, x) => t + x.visitas, 0);
  return (
    <section className={s.bloco} aria-labelledby="fi-disp">
      <div className={s.blocoTopo}><Titulo id="fi-disp" dica="Aparelho de quem visitou a página de venda.">Por aparelho</Titulo></div>
      {d.porDispositivo.length === 0 ? <p className={s.nota}>Sem visitas neste período.</p> : (
        <ul className={s.pagamentos}>
          {[...d.porDispositivo].sort((a, b) => b.visitas - a.visitas).map((x) => (
            <li key={x.dispositivo}>
              <div className={s.pagLinha}>
                <span className={s.pagNome}>{nomeDispositivo(x.dispositivo)}</span>
                <span className={s.pagNum}>{fmtInt(x.visitas)} {x.visitas === 1 ? 'visita' : 'visitas'}</span>
              </div>
              <Barra f={total ? x.visitas / total : 0} />
              <div className={s.pagSub}>{fmtPct(x.visitas, total)} das visitas · {fmtInt(x.cliquesCheckout)} no checkout ({fmtPct(x.cliquesCheckout, x.visitas)})</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Planos({ d }: { d: FunilFichas }) {
  const total = d.porPlano.reduce((t, x) => t + x.cliques, 0);
  return (
    <section className={s.bloco} aria-labelledby="fi-plano">
      <div className={s.blocoTopo}><Titulo id="fi-plano" dica="Em qual botão de plano a pessoa clicou para ir ao checkout.">Cliques por plano</Titulo></div>
      {d.porPlano.length === 0 ? <p className={s.nota}>Ninguém clicou num plano neste período.</p> : (
        <ul className={s.pagamentos}>
          {[...d.porPlano].sort((a, b) => b.cliques - a.cliques).map((x) => (
            <li key={x.plano}>
              <div className={s.pagLinha}>
                <span className={s.pagNome}>{nomePlano(x.plano)}</span>
                <span className={s.pagNum}>{fmtInt(x.cliques)} {x.cliques === 1 ? 'clique' : 'cliques'}</span>
              </div>
              <Barra f={total ? x.cliques / total : 0} />
              <div className={s.pagSub}>{fmtPct(x.cliques, total)} dos cliques</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PosCompra({ d }: { d: FunilFichas }) {
  return (
    <section className={s.bloco} aria-labelledby="fi-pos">
      <div className={s.blocoTopo}>
        <Titulo id="fi-pos" dica="Depois de pagar, o cliente vê a oferta de upsell e, se recusar, a de downsell. Viram = abriram a página; compraram = itens pagos e não devolvidos.">
          Depois da compra
        </Titulo>
      </div>
      {d.posCompra.length === 0 ? <p className={s.nota}>Ninguém chegou às ofertas depois da compra.</p> : (
        <ul className={s.lista}>
          {d.posCompra.map((p) => (
            <li key={p.chave} className={s.pos}>
              <span className={s.etapaNome}><b>{p.rotulo}</b><small>{p.etapa}</small></span>
              <span className={s.posNums}>
                <span><b>{fmtInt(p.viram)}</b> viram</span>
                <span className={p.compraram ? s.verde : ''}><b>{fmtInt(p.compraram)}</b> compraram</span>
                <span className={s.posTaxa}>{p.viram ? fmtFracao(p.conversao) : '—'}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Extras({ d }: { d: FunilFichas }) {
  const par = (v: number, r: string) => <div className={s.par}><b>{fmtInt(v)}</b><span>{r}</span></div>;
  return (
    <section className={s.bloco} aria-labelledby="fi-extras">
      <div className={s.blocoTopo}>
        <Titulo id="fi-extras" dica="O pop-up aparece quando a pessoa vai sair da página e oferece o Premium mais barato.">Pop-up de saída e cookies</Titulo>
      </div>
      <div className={s.pares}>
        {par(d.popup.abriram, 'viram o pop-up')}
        {par(d.popup.simReserva, 'clicaram em Sim')}
        {par(d.popup.nao, 'clicaram em Não')}
      </div>
      <div className={`${s.pares} ${s.paresBaixo}`}>
        {par(d.cookies.aceitaram, 'aceitaram cookies')}
        {par(d.cookies.recusaram, 'recusaram cookies')}
      </div>
    </section>
  );
}
