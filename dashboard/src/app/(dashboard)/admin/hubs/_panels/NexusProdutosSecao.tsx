'use client';

// ─────────────────────────────────────────────────────────────────────────────
// NEXUS PRODUTOS (14/12/2026): pedidos de preço da porta "Produtos" do link da bio
// (solardoc.app/nexus/interesse?p=<produto>). Fase 1: sem preço; a equipe manda o preço
// à mão pelo WhatsApp. Mostra, por produto, quantas pessoas pediram e quantas unidades de
// cada peça, e a lista para chamar cada uma.
// Lê GET /io/eletroposto/nexus-produtos/admin?teste=0|1 (authMiddleware + admin).
// Rótulos em PRODUTOS_ROTULOS: produto novo na página ganha nome aqui (sem rótulo, aparece o slug).
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react';
import api from '@/services/api';
import { fmtData, fmtTel, waLink } from './nexusInstagramDados';
import styles from './NexusInstagramPanel.module.css';

const PRODUTOS_ROTULOS: Record<string, { nome: string; pecas: Record<string, string> }> = {
  mergulho: {
    nome: 'Kit de mergulho',
    pecas: { scooter: 'Scooter subaquático', compressor: 'Compressor flutuante', mascara: 'Máscara de snorkel' },
  },
};
const STATUS: Record<string, string> = {
  novo: 'Falta mandar o preço', preco_enviado: 'Preço enviado', fechou: 'Fechou', desistiu: 'Desistiu',
};

interface Pedido {
  id: number; criado_em: string; atualizado_em: string; produto: string; itens: Record<string, number> | null;
  unidades: number; nome: string; telefone: string; whatsapp_ok: boolean | null; nota: string | null;
  teste: boolean; vezes: number; status: string;
}
type Somas = Record<string, { pedidos: number; unidades: number; pecas: Record<string, number> }>;
interface Resposta { chave: string; itens: Pedido[] | null; somas: Somas; erro: string }

const nomeProduto = (k: string) => PRODUTOS_ROTULOS[k]?.nome || k;
const nomePeca = (p: string, k: string) => PRODUTOS_ROTULOS[p]?.pecas[k] || k;

export default function NexusProdutosSecao({ mostrarTeste, tick }: { mostrarTeste: boolean; tick: number }) {
  const chave = `${mostrarTeste ? 1 : 0}-${tick}`;
  const [res, setRes] = useState<Resposta>({ chave: '', itens: null, somas: {}, erro: '' });

  useEffect(() => {
    let vivo = true;
    api.get('/io/eletroposto/nexus-produtos/admin', { params: { teste: mostrarTeste ? 1 : 0 } })
      .then(({ data }) => {
        if (!vivo) return;
        if (data?.ok === false) setRes({ chave, itens: null, somas: {}, erro: data.erro || 'Não deu para carregar os pedidos agora.' });
        else setRes({ chave, itens: Array.isArray(data?.itens) ? data.itens : [], somas: data?.somas || {}, erro: '' });
      })
      .catch(() => { if (vivo) setRes({ chave, itens: null, somas: {}, erro: 'Não deu para carregar os pedidos agora.' }); });
    return () => { vivo = false; };
  }, [chave, mostrarTeste]);

  const carregando = res.chave !== chave;
  const itens = res.itens ?? [];
  const produtos = Object.entries(res.somas);

  return (
    <section className={styles.produtos} aria-labelledby="nx-prod-tit">
      <h3 id="nx-prod-tit" className={styles.produtosTit}>Produtos: pedidos de preço</h3>
      {res.erro && <div className={styles.erro} role="alert">{res.erro}</div>}

      <div className={styles.numeros}>
        {produtos.length === 0 && (
          <div className={styles.numero}>
            <span className={styles.numRot}>Pedidos</span>
            <span className={styles.numVal}>{carregando ? '–' : 0}</span>
          </div>
        )}
        {produtos.map(([k, s]) => (
          <div key={k} className={`${styles.numero} ${styles.numeroEp}`}>
            <span className={styles.numRot}>{nomeProduto(k)}</span>
            <span className={styles.numVal}>{s.pedidos.toLocaleString('pt-BR')}</span>
            <span className={styles.sob}>
              {s.pedidos === 1 ? 'pessoa pediu' : 'pessoas pediram'} · {s.unidades.toLocaleString('pt-BR')} {s.unidades === 1 ? 'unidade' : 'unidades'}
            </span>
            <ul className={styles.respCurta}>
              {Object.entries(s.pecas).sort((a, b) => b[1] - a[1]).map(([peca, n]) => (
                <li key={peca}><span>{nomePeca(k, peca)}:</span> {n.toLocaleString('pt-BR')}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className={styles.tabelaWrap}>
        <table className={styles.tabela}>
          <thead>
            <tr>
              <th scope="col">Data</th>
              <th scope="col">Nome</th>
              <th scope="col">WhatsApp</th>
              <th scope="col">Produto e quantidades</th>
              <th scope="col">Dúvida</th>
              <th scope="col">Situação</th>
            </tr>
          </thead>
          <tbody>
            {carregando && !itens.length ? (
              <tr><td colSpan={6} className={styles.vazio}>Carregando os pedidos…</td></tr>
            ) : itens.length === 0 ? (
              <tr><td colSpan={6} className={styles.vazio}>Ninguém pediu preço ainda.</td></tr>
            ) : itens.map((p) => (
              <tr key={p.id}>
                <td className={styles.data}>
                  {fmtData(p.atualizado_em || p.criado_em)}
                  {p.teste && <span className={styles.tagTeste}>teste</span>}
                  {p.vezes > 1 && <span className={styles.sob}>{p.vezes} envios</span>}
                </td>
                <td className={styles.nome}><strong>{p.nome}</strong></td>
                <td className={styles.contato}>
                  <a className={styles.wa} href={waLink(p.telefone)} target="_blank" rel="noopener noreferrer">{fmtTel(p.telefone)}</a>
                  {p.whatsapp_ok === false && <span className={`${styles.selo} ${styles.seloSem}`}>sem WhatsApp</span>}
                </td>
                <td>
                  <strong>{nomeProduto(p.produto)}</strong>
                  <div className={styles.chips}>
                    {Object.entries(p.itens || {}).map(([peca, n]) => (
                      <span key={peca} className={styles.chip}>{n} × {nomePeca(p.produto, peca)}</span>
                    ))}
                  </div>
                </td>
                <td>{p.nota ? <span className={styles.sob}>{p.nota}</span> : <span className={styles.mudo}>–</span>}</td>
                <td>{STATUS[p.status] || p.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
