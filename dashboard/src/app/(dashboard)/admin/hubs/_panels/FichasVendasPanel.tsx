'use client';

// Vendas do Fichas na Mão: cada item da Hotmart no período, mais novo primeiro (front,
// bumps, upsell e downsell), com filtro por status. A api devolve no máximo 300.
import { useState } from 'react';
import admin from '../../admin.module.css';
import s from './FichasPanel.module.css';
import { Selo, Titulo, Topo, Vazio } from './fichasComum';
import { fmtBrl, fmtEur, fmtInt, fmtQuando, lerVendas, nomeCriativo, nomePais } from './fichasDados';
import { useLeituraFichas } from './FichasContexto';
import type { StatusItemFichas, VendaFichas } from './hubFichas.types';

const LIMITE = 300;
const FILTROS: { k: string; label: string; ok: (v: VendaFichas) => boolean }[] = [
  { k: 'todas', label: 'Todas', ok: () => true },
  { k: 'pagas', label: 'Pagas', ok: (v) => v.status === 'aprovado' },
  { k: 'aguardando', label: 'Aguardando', ok: (v) => v.status === 'aguardando' },
  { k: 'reembolso', label: 'Reembolso', ok: (v) => v.status === 'reembolsado' || v.status === 'reembolso_pedido' },
  { k: 'canceladas', label: 'Canceladas', ok: (v) => v.status === 'cancelado' },
];
const PAGINA = 50;

export default function FichasVendasPanel() {
  const { dados, anterior, carregando, erro } = useLeituraFichas('vendas', lerVendas, `&limite=${LIMITE}`);
  const d = anterior;
  const [filtro, setFiltro] = useState('todas');
  const [mostrar, setMostrar] = useState(PAGINA);
  const itens = d?.itens ?? [];
  const ok = FILTROS.find((f) => f.k === filtro)?.ok ?? (() => true);
  const linhas = itens.filter(ok);
  const conta = (k: string) => itens.filter(FILTROS.find((f) => f.k === k)?.ok ?? (() => true)).length;
  const somaEur = linhas.reduce((t, x) => t + (x.status === 'aprovado' ? x.eur ?? 0 : 0), 0);

  return (
    <div>
      <Topo cab={d} carregando={carregando} erro={erro} oque="as vendas" />
      {dados && dados.total === 0 && (
        <Vazio titulo="Nenhuma venda neste período.">Quando alguém comprar na Hotmart, a venda aparece aqui com a etapa e o criativo.</Vazio>
      )}
      {d && itens.length > 0 && (
        <section className={`${s.bloco} ${carregando ? s.velho : ''}`} aria-labelledby="fi-vendas" aria-busy={carregando}>
          <div className={s.blocoTopo}>
            <Titulo id="fi-vendas" dica="Cada linha é um item da Hotmart: o produto principal, um bump, o upsell ou o downsell. Pago (€) é o que o cliente pagou, com IVA; R$ líquido é o que fica para você. Reembolsado e cancelado aparecem riscados e não entram na soma.">
              Vendas mais recentes
            </Titulo>
            <span className={s.resumoLinha}>
              {fmtInt(linhas.length)} {linhas.length === 1 ? 'item' : 'itens'} · {fmtEur(somaEur)} pagos pelos clientes
            </span>
          </div>
          <div className={`${s.periodos} ${s.filtros}`} role="group" aria-label="Filtrar por status">
            {FILTROS.map((f) => (
              <button key={f.k} type="button" aria-pressed={filtro === f.k}
                className={filtro === f.k ? admin.periodActive : admin.periodBtn}
                onClick={() => { setFiltro(f.k); setMostrar(PAGINA); }}>
                {f.label} <span className={s.contagem}>{fmtInt(conta(f.k))}</span>
              </button>
            ))}
          </div>

          <div className={s.rolagem}>
            <table className={`${s.tabela} ${s.cartoes} ${s.vendas}`}>
              <thead>
                <tr>
                  <th scope="col" className={s.quebra}>Quando (Brasília)</th><th scope="col">Etapa</th><th scope="col">Produto</th><th scope="col">Status</th>
                  <th scope="col">Pagamento</th><th scope="col" className={s.direita}>Pago (€)</th><th scope="col" className={`${s.direita} ${s.quebra}`}>R$ líquido</th>
                  <th scope="col">País</th><th scope="col">Criativo</th>
                </tr>
              </thead>
              <tbody>
                {linhas.length === 0 && (
                  <tr><td colSpan={9} className={s.vazioCelula}>Nenhuma venda com esse filtro.</td></tr>
                )}
                {linhas.slice(0, mostrar).map((x, i) => (
                  <tr key={`${x.transacao ?? x.quando}-${x.rotulo}-${i}`} className={riscada(x.status) ? s.riscada : foraDaSoma(x.status) ? s.fora : undefined}>
                    <td data-rotulo="Quando (Brasília)" className={s.nowrap}>{fmtQuando(x.quando)}</td>
                    <td data-rotulo="Etapa" className={s.nowrap}><span className={s.etapaSelo}>{x.rotulo}</span></td>
                    <td data-rotulo="Produto" className={s.produto} title={x.produto}>{x.produto || '—'}</td>
                    <td data-rotulo="Status"><Selo status={x.status} /></td>
                    <td data-rotulo="Pagamento">{x.pagamento || '—'}</td>
                    <td data-rotulo="Pago (€)" className={`${s.direita} ${s.forte} ${s.nowrap}`}>{x.eur === null ? '—' : <span className={s.valor}>{fmtEur(x.eur)}</span>}</td>
                    <td data-rotulo="R$ líquido" className={`${s.direita} ${s.nowrap}`}>{x.brl === null ? '—' : <span className={s.valor}>{fmtBrl(x.brl)}</span>}</td>
                    <td data-rotulo="País" className={s.nowrap}>{nomePais(x.pais)}</td>
                    <td data-rotulo="Criativo" className={s.nowrap}>{x.sck ? nomeCriativo(x.sck) : <span className={s.mudo}>Sem origem</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {linhas.length > mostrar && (
            <button type="button" className={`${admin.periodBtn} ${s.mais}`} onClick={() => setMostrar((n) => n + PAGINA)}>
              Mostrar mais {fmtInt(Math.min(PAGINA, linhas.length - mostrar))} (faltam {fmtInt(linhas.length - mostrar)})
            </button>
          )}
          {d.total > itens.length && (
            <p className={s.nota}>Mostrando os {fmtInt(itens.length)} itens mais recentes de {fmtInt(d.total)} no período.</p>
          )}
        </section>
      )}
    </div>
  );
}

const riscada = (st: StatusItemFichas) => st === 'cancelado' || st === 'reembolsado';
// Ainda não é dinheiro: Multibanco sem pagar e pedido de reembolso ficam fora da soma, em cinza.
const foraDaSoma = (st: StatusItemFichas) => st === 'aguardando' || st === 'reembolso_pedido';
