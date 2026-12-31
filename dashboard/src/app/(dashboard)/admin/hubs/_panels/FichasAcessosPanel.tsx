'use client';

// Acessos do Fichas na Mão: uma linha por comprador do período, se já entrou no app (fichas.aioros.app),
// quando usou pela última vez, se respondeu à oferta e se comprou upsell. Sem a resposta do app, nada diz que não entrou.
import { useState } from 'react';
import admin from '../../admin.module.css';
import s from './FichasPanel.module.css';
import { Numero, Titulo, Topo, Vazio } from './fichasComum';
import { fmtEur, fmtFracao, fmtInt, fmtQuando, lerAcessos } from './fichasDados';
import { useLeituraFichas } from './FichasContexto';
import type { AcessosFichas, EstadoAcessoFichas, LinhaAcessoFichas } from './hubFichas.types';

const FILTROS: { k: 'todas' | EstadoAcessoFichas; label: string }[] = [
  { k: 'todas', label: 'Todas' }, { k: 'entrou', label: 'Entraram' },
  { k: 'nao_entrou', label: 'Não entraram' }, { k: 'sem_registro', label: 'Sem registro' },
];
const ESTADOS: Record<EstadoAcessoFichas, { label: string; selo: string }> = {
  entrou: { label: 'Entrou', selo: 'selo_bom' },
  nao_entrou: { label: 'Não entrou', selo: 'selo_atencao' },
  sem_registro: { label: 'Sem registro', selo: 'selo_neutro' },
};
const OFERTAS: Record<string, string> = { testes: 'Testes sem Stress', 'testes-ano': 'Testes por ano', 'leitura-ingles': 'Leitura e Inglês' };
const PAGINA = 50;

function tempo(minutos: number): string {
  if (minutos < 1) return 'menos de 1 min';
  if (minutos < 60) return `${fmtInt(minutos)} min`;
  if (minutos < 48 * 60) return minutos % 60 ? `${Math.floor(minutos / 60)} h ${minutos % 60} min` : `${minutos / 60} h`;
  return `${fmtInt(Math.floor(minutos / 1440))} dias`;
}

export default function FichasAcessosPanel() {
  const { anterior: d, carregando, erro } = useLeituraFichas('acessos', lerAcessos);
  const semCompra = !!d && d.disponivel && d.totais.compradores === 0;

  return (
    <div>
      <Topo cab={d} carregando={carregando} erro={erro} oque="os acessos" />
      {d && (
        <div className={carregando ? s.velho : undefined} aria-busy={carregando}>
          {!d.disponivel && (
            <div className={`${s.aviso} ${s.avisoRuim}`} role="alert">
              <strong>Não dá para saber quem entrou agora.</strong>
              <span>
                {d.totais.compradores === 1 ? '1 pessoa comprou' : `${fmtInt(d.totais.compradores)} pessoas compraram`} no período,
                mas o app não respondeu. Atualize daqui a pouco.
              </span>
            </div>
          )}
          {semCompra && (
            <Vazio titulo="Nenhuma compra paga neste período.">Escolha um período maior ou atualize daqui a pouco.</Vazio>
          )}
          {d.disponivel && !semCompra && (
            <>
              <Numeros d={d} />
              <Lista linhas={d.linhas} />
            </>
          )}
          {d.primeirosAcessosHotmart > 0 && (
            <p className={s.nota}>
              Na área de membros da Hotmart houve <b>{fmtInt(d.primeirosAcessosHotmart)}</b>{' '}
              {d.primeirosAcessosHotmart === 1 ? 'primeiro acesso' : 'primeiros acessos'} no período. A Hotmart não diz quem foi.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Numeros({ d }: { d: AcessosFichas }) {
  const t = d.totais;
  const n = (v: number | null) => (v === null ? 'Sem dado' : fmtInt(v));
  return (
    <div className={`${s.numeros} ${s.numerosCinco}`}>
      <Numero rotulo="Compradores" valor={fmtInt(t.compradores)} tom="marca" largo sub="Pessoas com compra paga" />
      <Numero rotulo="Entraram" valor={n(t.entraram)} tom={t.entraram === null ? undefined : 'compra'}
        sub={t.pctEntraram === null ? 'Criaram a conta no app' : `${fmtFracao(t.pctEntraram)} de quem tem registro`} />
      <Numero rotulo="Não entraram" valor={n(t.naoEntraram)} tom={t.naoEntraram ? 'atencao' : undefined}
        sub={t.semRegistro ? `Mais ${fmtInt(t.semRegistro)} sem registro` : 'Compraram e não criaram a conta'} />
      <Numero rotulo="Responderam à oferta" valor={n(t.viramOferta)} sub="Quem fechou sem responder não conta" />
      <Numero rotulo="Compraram upsell" valor={n(t.compraramUpsell)} sub="Compra extra, já com conta" />
    </div>
  );
}

function Lista({ linhas }: { linhas: LinhaAcessoFichas[] }) {
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number]['k']>('todas');
  const [mostrar, setMostrar] = useState(PAGINA);
  if (!linhas.length) return null;
  const visiveis = filtro === 'todas' ? linhas : linhas.filter((l) => l.estado === filtro);
  const conta = (k: (typeof FILTROS)[number]['k']) => (k === 'todas' ? linhas.length : linhas.filter((l) => l.estado === k).length);

  return (
    <section className={s.bloco} aria-labelledby="fi-acessos">
      <div className={s.blocoTopo}>
        <Titulo id="fi-acessos" dica="Uma linha por pessoa que pagou no período. O código embaixo da data é o da compra na Hotmart: com ele você acha a pessoa lá. Quem viu a oferta e fechou o app sem responder não aparece como resposta. As horas são de Brasília.">
          Quem comprou e quem entrou
        </Titulo>
        <span className={s.resumoLinha} aria-live="polite">{fmtInt(visiveis.length)} {visiveis.length === 1 ? 'pessoa' : 'pessoas'}</span>
      </div>
      <div className={`${s.periodos} ${s.filtros} ${s.filtrosAcesso}`} role="group" aria-label="Filtrar por acesso">
        {FILTROS.map((f) => (
          <button key={f.k} type="button" aria-pressed={filtro === f.k}
            className={filtro === f.k ? admin.periodActive : admin.periodBtn}
            onClick={() => { setFiltro(f.k); setMostrar(PAGINA); }}>
            {f.label} <span className={s.contagem}>{fmtInt(conta(f.k))}</span>
          </button>
        ))}
      </div>
      {conta('sem_registro') > 0 && (
        <p className={s.legendaFiltro}>Sem registro: o app não conhece essa compra. A pessoa pode ou não ter entrado.</p>
      )}

      <div className={s.rolagem}>
        <table className={`${s.tabela} ${s.cartoes} ${s.acessos}`}>
          <thead>
            <tr>
              <th scope="col">Quando comprou</th><th scope="col">O que comprou</th><th scope="col" className={s.direita}>Pago (€)</th>
              <th scope="col">Entrou?</th><th scope="col">Demorou para entrar</th><th scope="col">Último uso</th>
              <th scope="col">Respondeu à oferta</th><th scope="col">Comprou upsell</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.length === 0 && (
              <tr><td colSpan={8} className={s.vazioCelula}>Ninguém com esse filtro.</td></tr>
            )}
            {visiveis.slice(0, mostrar).map((l) => <Linha key={l.id} l={l} />)}
          </tbody>
        </table>
      </div>
      {visiveis.length > mostrar && (
        <button type="button" className={`${admin.periodBtn} ${s.mais}`} onClick={() => setMostrar((n) => n + PAGINA)}>
          Mostrar mais {fmtInt(Math.min(PAGINA, visiveis.length - mostrar))} (faltam {fmtInt(visiveis.length - mostrar)})
        </button>
      )}
    </section>
  );
}

function Linha({ l }: { l: LinhaAcessoFichas }) {
  const estado = ESTADOS[l.estado] ?? ESTADOS.sem_registro;
  const entrou = l.estado === 'entrou';
  const vazio = (texto: string) => <span className={s.mudo}>{texto}</span>;
  // Sem conta (ou sem registro) não há o que contar: a célula diz por quê, e no celular ela some do cartão.
  const semNada = l.estado === 'nao_entrou' ? 'Sem conta' : 'Sem dado';
  const some = (temDado: boolean) => (entrou || temDado ? '' : s.aSome);
  // Sem transação, a api manda a data no lugar: isso não é código para mostrar.
  const codigo = /^\d{4}-/.test(l.id) ? '' : l.id;
  return (
    <tr>
      <td data-rotulo="Quando comprou" className={`${s.nowrap} ${s.aQuando}`}>
        {fmtQuando(l.quando)}
        {codigo && <span className={s.detalhe} translate="no">{codigo}</span>}
      </td>
      <td data-rotulo="O que comprou" className={s.aCompras}>
        {l.compras.map((c, i) => <span key={i} className={s.item}>{c.produto}</span>)}
      </td>
      <td data-rotulo="Pago (€)" className={`${s.direita} ${s.forte} ${s.nowrap} ${s.aPago}`}>{l.eur === null ? vazio('Sem valor') : fmtEur(l.eur)}</td>
      <td data-rotulo="Entrou?" className={s.aAcesso}>
        <span className={`${s.selo} ${s[estado.selo]}`}>{estado.label}</span>
        {l.contaCriadaEm && <span className={s.detalhe}>Conta em {fmtQuando(l.contaCriadaEm)}</span>}
      </td>
      <td data-rotulo="Demorou para entrar" className={`${s.nowrap} ${s.aTempo} ${some(l.minutosAteConta !== null)}`}>
        {l.minutosAteConta === null ? vazio(entrou ? 'Já tinha conta' : semNada) : tempo(l.minutosAteConta)}
      </td>
      <td data-rotulo="Último uso" className={`${s.nowrap} ${s.aUso} ${some(!!l.ultimoUsoEm)}`}>
        {l.ultimoUsoEm ? fmtQuando(l.ultimoUsoEm) : vazio(semNada)}
      </td>
      <td data-rotulo="Respondeu à oferta" className={`${s.aOfertas} ${some(l.ofertasVistas.length > 0)}`}>
        {l.ofertasVistas.length
          ? l.ofertasVistas.map((o) => <span key={o.oferta} className={s.item}>{OFERTAS[o.oferta] ?? o.oferta}</span>)
          : vazio(entrou ? 'Nenhuma resposta' : semNada)}
      </td>
      <td data-rotulo="Comprou upsell" className={`${s.aUpsell} ${some(l.upsells.length > 0)}`}>
        {l.upsells.length
          ? l.upsells.map((u, i) => (
            <span key={i} className={s.item}>{u.produto}{u.eur === null ? '' : ` (${fmtEur(u.eur)})`}<span className={s.detalhe}>{fmtQuando(u.quando)}</span></span>
          ))
          : vazio(entrou ? 'Não' : semNada)}
      </td>
    </tr>
  );
}
