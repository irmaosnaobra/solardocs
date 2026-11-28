// "Moderno clássico" (propostaSolar, modelo 5): o Moderno de antes de 18/11/2026, numa página contínua (sem
// folhas A4 e sem capa). Volta como mais uma opção a pedido dos clientes; o Moderno A4 (modelos 2 e 3) fica como está.
//
// O desenho é o do propostaSolarM1 de antes do commit fc3fede7. Os NÚMEROS não: chegam prontos do templateService,
// os mesmos que o Moderno A4 e o resumo do WhatsApp recebem (calcularFinanceiro, prazos e carência do financiamento
// novo, parcela digitada com centavos). A mesma proposta sai com os mesmos valores nos dois desenhos.
//
// Segurança que o A4 ganhou e o antigo não tinha: logo e foto do telhado só entram como data:image válida (ou https,
// na logo), pelas mesmas funções do A4. O link público /p/:id serve este HTML.
//
// O CSS fica em propostaModernoClassicoCss.ts (limite de linhas do lint).
import { pBRL, pBRLParcela, pNum, pKwp, pEsc, pCnpj } from '../propostaSolarBase';
import { MESES_ABREV } from '../propostaSolarData';
import { NUM_ANOS, partesBarrasMensais, partesCurvas25, pBRLshort } from '../propostaSolarCalculos';
import { fotoSegura, logoSegura } from './propostaModernoPaginas';
import type { DadosModerno } from './propostaModernoTipos';
import { cssModernoClassico } from './propostaModernoClassicoCss';

export interface DadosModernoClassico extends DadosModerno {
  /** "Válido por N dias · até ..." (propostaValidade(f).longo), como o antigo imprimia no topo. */
  validadeLongo: string;
}

export function propostaModernoClassicoHtml(d: DadosModernoClassico): string {
  const { palette, contato, fin, energia, sistema, pag, gar } = d;
  const { paybackAnos, paybackTexto, contaHoje, economiaMensal, semSolarAcum, comSolarAcum, economia25, breakdownAnos, breakdownEconomia } = fin;
  const { consumoKwh, mensal, geracaoAnual, mediaMensal: mediaMensalGerada, economiaPercent } = energia;
  const { kwp, qtdModulos, marcaModulo, potenciaModulo, inversores: invLista, bateria } = sistema;
  const investimento = pag.investimento;
  const nomeCliente = d.cliente.nome;
  const cidade = d.cliente.cidade;
  const uf = d.cliente.uf;
  const enderecoCli = d.cliente.endereco;
  const tipoTelhado = sistema.tipoTelhado;
  // Mesma regra do A4: só data:image de foto (png, jpeg, webp). Qualquer outra coisa não entra no HTML.
  const fotoTelhado = fotoSegura(sistema.fotoTelhado);
  const vendedor = contato.vendedor;
  const vendedorWhatsApp = contato.vendWhats;
  const cnpjDoc = contato.cnpjDoc;
  const displayNomeM = contato.displayNome;
  const cip = d.cip;
  const cipTxt = cip > 0 ? cip.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '';

  // SVG comparativo 25 anos: 2 áreas (sem/com solar) com gap destacado em verde.
  const { CW, CH, cYLines, areaEconomia, semPath, comPath, cXLabels } = partesCurvas25(semSolarAcum, comSolarAcum);
  // SVG bar chart 12 meses (puro SVG, sem JS)
  const { W, H, yLines, bars } = partesBarrasMensais(mensal, MESES_ABREV, palette.c1);

  // Logo da empresa (mesma regra do A4: data:image ou https), senão o nome (fantasia se houver). O nome tem cor
  // própria: sem ela, dentro de um bloco de texto branco ele some.
  const logo = logoSegura(contato.logo);
  const logoHtml = logo
    ? `<img src="${logo}" alt="${pEsc(displayNomeM)}" style="max-height: 100px; max-width: 340px; object-fit: contain;"/>`
    : `<div style="font-size: 24px; font-weight: 800; letter-spacing: -1px; color: #1F2937;">${pEsc(displayNomeM)}</div>`;

  // Bloco de pagamento: os cards que o consultor marcou no form (as listas já chegam filtradas e com valor > 0).
  const cards: string[] = [];
  if (pag.vista) {
    const precoAvista = pag.precoAvista;
    const valorVista = precoAvista > 0 ? precoAvista : investimento;
    const economia = precoAvista > 0 ? `<div class="invest-avista-economia">economia de ${pBRL(investimento - precoAvista)}</div>` : '';
    cards.push(`<div class="invest-avista">
        <div class="invest-avista-label">${precoAvista > 0 ? 'Desconto à vista' : 'À vista'}</div>
        <div class="invest-avista-value">${pBRL(valorVista)}</div>
        ${economia}
      </div>`);
  }
  for (const p of pag.cartao) {
    cards.push(`<div class="invest-cartao">
        <div class="invest-cartao-label">Cartão de crédito</div>
        <div class="invest-cartao-value">${p.n}× de ${pBRLParcela(p.valor)}</div>
        <div class="invest-cartao-sub">no cartão sem entrada</div>
      </div>`);
  }
  // Financiamento: prazos, carência e 1ª parcela do financiamento novo; proposta antiga segue "120 dias de carência".
  const finSub = pEsc(pag.finCarencia ?? '120 dias de carência');
  for (const p of pag.fin) {
    cards.push(`<div class="invest-financ">
        <div class="invest-financ-label">Financiamento bancário</div>
        <div class="invest-financ-value">${p.n}× de ${pBRLParcela(p.valor)}</div>
        <div class="invest-financ-sub">${finSub}</div>
      </div>`);
  }
  if (pag.entrada) {
    const e = pag.entrada;
    cards.push(`<div class="invest-cartao">
      <div class="invest-cartao-label">Entrada + saldo</div>
      <div class="invest-cartao-value">${pBRL(e.valor)} + ${pBRL(e.restante)}</div>
      <div class="invest-cartao-sub">${pBRL(e.valor)} hoje · ${pBRL(e.restante)} ${pEsc(e.prazo)}</div>
    </div>`);
  }
  if (pag.custom) {
    cards.push(`<div class="invest-cartao">
      <div class="invest-cartao-label">Condição especial</div>
      <div class="invest-cartao-value">${pEsc(pag.custom)}</div>
      <div class="invest-cartao-sub">a combinar com o vendedor</div>
    </div>`);
  }
  const investCardsCount = cards.length;
  const today = d.hoje;
  const codigoProposta = d.codigo;
  const inflacaoPct = d.inflacaoPct;
  const inflacaoTaxaMinPct = d.inflacaoTaxaMinPct;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Proposta Solar — ${pEsc(nomeCliente)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<style>
${cssModernoClassico(palette)}
</style>
</head>
<body>
<div class="page">
  <div class="topbar">
    ${logoHtml}
    <div class="meta">
      ${codigoProposta ? `Proposta <strong style="font-family: monospace; color: var(--c-text);">${pEsc(codigoProposta)}</strong><br/>` : ''}
      ${today}<br/>
      <span class="validade">${pEsc(d.validadeLongo)}</span>
    </div>
  </div>

  <div class="hero">
    <h1>Olá,&nbsp;${pEsc(nomeCliente)}!</h1>
    <p class="subtitle">Sua proposta de energia solar pra economizar pelos próximos 25 anos</p>
    <div class="economia">
      <div class="economia-label">Economia em 25 anos</div>
      <div class="economia-value">${pBRL(economia25)}</div>
      <div class="economia-period">Tarifa cresce ${inflacaoPct.toFixed(0).replace('.', ',')}% a.a. e taxa mínima ${inflacaoTaxaMinPct.toFixed(0).replace('.', ',')}% a.a. — médias históricas ANEEL</div>
    </div>
  </div>

  <div class="stats">
    <div class="stat">
      <div class="stat-value">${pKwp(kwp)} kWp</div>
      <div class="stat-label">Sistema</div>
    </div>
    <div class="stat">
      <div class="stat-value">${pNum(mediaMensalGerada)}</div>
      <div class="stat-label">kWh/mês</div>
    </div>
    <div class="stat">
      <div class="stat-value">${economiaPercent}%</div>
      <div class="stat-label">Da sua conta</div>
    </div>
    <div class="stat">
      <div class="stat-value">${paybackAnos}</div>
      <div class="stat-label">Anos pra retorno</div>
    </div>
  </div>

  ${consumoKwh > 0 && contaHoje > 0 ? `<div class="section">
    <h2>Sua conta de luz: antes vs depois</h2>
    <div class="compare">
      <div class="compare-card compare-antes">
        <div class="compare-label">Hoje você paga</div>
        <div class="compare-value">${pBRL(d.contaHojeExib)}</div>
        <div class="compare-sub">por mês na sua conta</div>
      </div>
      <div class="compare-arrow">→</div>
      <div class="compare-card compare-depois">
        <div class="compare-label">Com energia solar</div>
        <div class="compare-value">${pBRL(d.contaComSolarExib)}</div>
        <div class="compare-sub">${cip > 0 ? pEsc(`taxa mínima da concessionária + iluminação pública ${cipTxt}`) : 'taxa mínima da concessionária'}</div>
      </div>
    </div>
    <div class="compare-savings">💰 Economia de ${pBRL(economiaMensal)} todo mês — em ${paybackTexto} o sistema se paga sozinho</div>
  </div>` : ''}

  <div class="section">
    <h2>Geração mensal estimada — ${pEsc(cidade)}/${pEsc(uf)}</h2>
    <div class="chart-wrap">
      <svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="g1" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${palette.c1}"/>
            <stop offset="100%" stop-color="${palette.c2}"/>
          </linearGradient>
        </defs>
        ${yLines}
        ${bars}
      </svg>
    </div>
    <div class="chart-caption">
      Geração média anual: <strong>${pNum(geracaoAnual)} kWh</strong> · HSP da região: <strong>${energia.hsp.toFixed(1)} h/dia</strong>
    </div>
  </div>

  <div class="section">
    <h2>Equipamentos e instalação</h2>
    <div class="specs">
      <div class="spec">
        <div class="spec-label">Módulos fotovoltaicos</div>
        <div class="spec-value">${qtdModulos > 0 ? pNum(qtdModulos) : '—'} × ${pEsc(marcaModulo) || '—'}${potenciaModulo > 0 ? ' ' + potenciaModulo + ' W' : ''}</div>
      </div>
      <div class="spec">
        <div class="spec-label">Inversor</div>
        <div class="spec-value">${invLista.map((i) => `${i.qtd}× ${pEsc(i.marcaCrua) || '—'}${i.potenciaKw > 0 ? ' ' + i.potenciaKw.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) + ' kW' : ''}`).join(' + ')}</div>
      </div>
      ${bateria.tem ? `<div class="spec">
        <div class="spec-label">Bateria</div>
        <div class="spec-value">${pEsc(bateria.titulo)}${bateria.specParts.length ? ' — ' + bateria.specParts.map((s) => pEsc(s)).join(' · ') : ''}</div>
      </div>` : ''}
      <div class="spec">
        <div class="spec-label">Localização</div>
        <div class="spec-value">${pEsc(cidade) || '—'}/${pEsc(uf)}</div>
      </div>
      ${enderecoCli ? `<div class="spec spec-endereco">
        <div class="spec-label">Endereço</div>
        <div class="spec-value">${pEsc(enderecoCli)}</div>
      </div>` : ''}
      <div class="spec">
        <div class="spec-label">Consumo médio do cliente</div>
        <div class="spec-value">${consumoKwh > 0 ? pNum(consumoKwh) + ' kWh/mês' : '—'}</div>
      </div>
      ${tipoTelhado ? `<div class="spec">
        <div class="spec-label">Tipo de instalação</div>
        <div class="spec-value">${pEsc(tipoTelhado)}</div>
      </div>` : ''}
    </div>
  </div>

  ${fotoTelhado ? `<div class="section">
    <h2>Local da instalação</h2>
    <div class="foto-wrap">
      <img src="${fotoTelhado}" alt="Local da instalação"/>
    </div>
    <div class="foto-caption">${vendedor ? 'Vistoria realizada por ' + pEsc(vendedor) : 'Foto do local da instalação'}</div>
  </div>` : ''}

  <div class="section">
    <h2>Investimento</h2>
    <div class="invest-box">
      <div class="invest-label">Preço do projeto</div>
      <div class="invest-value">${pBRL(investimento)}</div>
      <div class="invest-grid invest-grid-${Math.max(1, Math.min(3, investCardsCount))}">
        ${cards.join('\n        ')}
      </div>
    </div>
  </div>

  ${investimento > 0 ? `<div class="section">
    <h2>Economia ao longo dos anos</h2>
    <div class="breakdown">
      ${breakdownAnos.map((ano, i) => `<div class="breakdown-card">
        <div class="breakdown-ano">em ${ano} ${ano === 1 ? 'ano' : 'anos'}</div>
        <div class="breakdown-val">${pBRL(breakdownEconomia[i])}</div>
      </div>`).join('')}
    </div>
    <div class="breakdown-nota">Tarifa atual ${energia.tarifa.toFixed(2).replace('.', ',')} R$/kWh · cresce ${inflacaoPct.toFixed(0).replace('.', ',')}% a.a. · taxa mínima cresce ${inflacaoTaxaMinPct.toFixed(0).replace('.', ',')}% a.a.</div>
  </div>` : ''}

  <div class="section">
    <h2>Prazo de instalação</h2>
    <div class="prazo-box">
      <div class="prazo-num">${d.prazoDias}</div>
      <div class="prazo-info">
        <div class="prazo-titulo">dias úteis do contrato à ligação</div>
        <div class="prazo-desc">Inclui projeto, vistoria técnica, instalação, homologação na concessionária e ART. Pode variar conforme aprovação do órgão regulador.</div>
      </div>
    </div>
  </div>

  <div class="section">
    <h2>Garantias inclusas</h2>
    <div class="garantias">
      <div class="garantia"><div class="garantia-num">${gar.paineis}</div><div class="garantia-label">anos<br/>painéis</div></div>
      <div class="garantia"><div class="garantia-num">${gar.inversorUnico}</div><div class="garantia-label">${gar.inversorUnico === 1 ? 'ano' : 'anos'}<br/>inversor</div></div>
      <div class="garantia"><div class="garantia-num">${gar.estrutura}</div><div class="garantia-label">${gar.estrutura === 1 ? 'ano' : 'anos'}<br/>estrutura</div></div>
      <div class="garantia"><div class="garantia-num">${gar.instalacao}</div><div class="garantia-label">${gar.instalacaoUnidade}<br/>instalação</div></div>
      ${bateria.tem && gar.bateria > 0 ? `<div class="garantia"><div class="garantia-num">${gar.bateria}</div><div class="garantia-label">${gar.bateria === 1 ? 'ano' : 'anos'}<br/>bateria</div></div>` : ''}
      ${gar.extras.map((g) => `<div class="garantia"><div class="garantia-num">${g.anos}</div><div class="garantia-label">${g.anos === 1 ? 'ano' : 'anos'}<br/>${pEsc(g.nome)}</div></div>`).join('')}
    </div>
  </div>

  ${consumoKwh > 0 ? `<div class="section">
    <h2>Conta de luz nos próximos 25 anos</h2>
    <div class="chart-wrap">
      <svg viewBox="0 0 ${CW} ${CH}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="gEco" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#10B981" stop-opacity="0.35"/>
            <stop offset="100%" stop-color="#10B981" stop-opacity="0.10"/>
          </linearGradient>
        </defs>
        ${cYLines}
        <path d="${areaEconomia}" fill="url(#gEco)" stroke="none"/>
        <path d="${semPath}" fill="none" stroke="#EF4444" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
        <path d="${comPath}" fill="none" stroke="#10B981" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
        ${cXLabels}
      </svg>
    </div>
    <div class="chart25-legend">
      <div class="chart25-leg-item"><span class="chart25-leg-dot" style="background:#EF4444"></span>Sem energia solar (${pBRLshort(semSolarAcum[NUM_ANOS - 1])} em 25 anos)</div>
      <div class="chart25-leg-item"><span class="chart25-leg-dot" style="background:#10B981"></span>Com energia solar (${pBRLshort(comSolarAcum[NUM_ANOS - 1])} em 25 anos)</div>
    </div>
    <div class="chart25-economia-card">
      <div class="chart25-economia-label">A área verde é sua economia</div>
      <div class="chart25-economia-val">${pBRL(economia25)} a mais no seu bolso</div>
    </div>
  </div>` : ''}

  ${vendedorWhatsApp ? (() => {
    const phoneClean = vendedorWhatsApp.replace(/^55/, '');
    // Formato BR: (XX) XXXXX-XXXX
    const phonePretty = phoneClean.length === 11
      ? `(${phoneClean.slice(0, 2)}) ${phoneClean.slice(2, 7)}-${phoneClean.slice(7)}`
      : phoneClean;
    const waLink = `https://wa.me/55${phoneClean}?text=${encodeURIComponent(`Olá ${vendedor || ''}! Quero fechar a proposta — ${nomeCliente}.`)}`;
    return `<div class="section">
    <div class="cta-box">
      <div class="cta-title">Quer fechar essa proposta?</div>
      <div class="cta-sub">Me chama no WhatsApp que a gente tira do papel agora</div>
      <a href="${waLink}" class="cta-pill" target="_blank" rel="noopener noreferrer">Quero fechar — WhatsApp</a>
      <div class="cta-phone">${pEsc(phonePretty)}</div>
    </div>
  </div>`;
  })() : ''}

  <div class="footer">
    ${cnpjDoc ? `<div class="empresa-info" style="margin-top:0">${pEsc(displayNomeM)} · CNPJ ${pEsc(pCnpj(cnpjDoc))}</div>` : ''}
    <div class="gerado">Proposta gerada por SolarDoc Pro · solardoc.app</div>
  </div>
</div>
</body>
</html>`;
}
