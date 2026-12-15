/* Jornada da obra, fase 1 (05/11/2026): a aba Clientes do Solar e as etapas 1 a 3 da obra.
 * Fase 2 (06/11/2026): a faixa do dinheiro, as etapas 4 a 8 e os papéis do Fechamento nas etapas moram em jornada-dinheiro.js e jornada-obra.js, que se registram em window.Jornada.
 * Script clássico, um IIFE. Expõe window.Jornada = { abrirLista, abrirObra, vendido, h, etapas, extras, dinheiro }.
 * Funções do index.html são buscadas na hora da chamada, sempre com typeof: vdcFetch, admOk, vdcDetalhe, vdcFechar, vdcAnexar,
 * epEmitGet, showToast, navObrasSolar, navPainelSolar. A variável vdcEst é um `let` global do index: lida pelo nome, com typeof.
 * O DOM é montado com createElement e textContent (nada de HTML vindo do servidor, salvo o papel dentro do iframe sem scripts).
 * Cor só por var(--n-*) e var(--io-*), com a reserva escura que o .vdc e o .dc-* já usam. Sem emoji, sem exclamação, sem travessão. */
(function () {
  'use strict';

  var L = { dados: null, aba: 'ativas', filtro: 'todas', busca: '', consultor: '', carregando: false, erro: '', menu: null, ajuda: false };
  var O = { card: null, dados: null, fase2: null, fase3: null, dinheiro: null, ficha: null, fase2Erro: false, dinErro: false, ocupado: '', msg: '', painel: null, vdcChave: '', vdcNo: null, vdcDet: null, vdcPainel: 0, obraNo: null, debounce: 0, seq: 0, erroSlot: {}, ocupSlot: {},
    lendo: null, lendoFalhou: '', lendoT: 0, leit: null, novos: null, novosT: 0, edita: {}, rascunho: {}, confirmando: {}, erroSec: {}, vendaEdita: false, aba: null, abaVista: '', organizar: false, outroTipo: '', ratEdita: false, linkEd: {}, linkReg: {}, linkFoco: null };

  // ── Rede ───────────────────────────────────────────────────────────────────
  function api(rota, metodo, corpo, ms) {
    if (typeof vdcFetch !== 'function') return Promise.resolve({ status: 0, json: null });
    return vdcFetch(rota, metodo, corpo, ms).then(function (r) { return { status: r.status, json: r.json || {} }; });
  }
  function msgDe(r, padrao) {
    if (r.status === 401) return 'Sua sessão terminou. Entre de novo no Gerador.';
    if (r.status === 0) return 'Sem conexão. Tente de novo.';
    return (r.json && typeof r.json.error === 'string' && r.json.error) || padrao;
  }
  function toast(t) { if (typeof showToast === 'function') showToast(t); }

  // ── DOM ────────────────────────────────────────────────────────────────────
  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined && txt !== null) e.textContent = String(txt);
    return e;
  }
  function add(pai) { for (var i = 1; i < arguments.length; i++) { if (arguments[i]) pai.appendChild(arguments[i]); } return pai; }
  function btn(txt, cls, fn) {
    var b = el('button', 'jor-btn' + (cls ? ' ' + cls : ''), txt); b.type = 'button';
    if (fn) b.addEventListener('click', fn);
    return b;
  }
  var SVG = 'http://www.w3.org/2000/svg';
  function icone(tipo) {
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '14'); s.setAttribute('height', '14'); s.setAttribute('aria-hidden', 'true');
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2.4'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    var p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', tipo === 'ok' ? 'M5 12.5l4.5 4.5L19 7.5' : tipo === 'doc' ? 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5' : tipo === 'baixo' ? 'M12 5v13M6.5 12.5L12 18l5.5-5.5' : tipo === 'mais' ? 'M12 5v14M5 12h14' : tipo === 'pin' ? 'M12 21s-6.5-5.7-6.5-11a6.5 6.5 0 0113 0c0 5.3-6.5 11-6.5 11zM12 12.5a2.3 2.3 0 100-4.6 2.3 2.3 0 000 4.6' : 'M7 11V8a5 5 0 0110 0v3M6 11h12v9H6z');
    s.appendChild(p);
    return s;
  }
  function corpo() { return document.getElementById('jor-corpo'); }
  function ddmm(ymd) { var s = String(ymd || ''); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(8, 10) + '/' + s.slice(5, 7) : ''; }
  function reais(c) { var n = Math.round(Number(c) || 0); var r = String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); return 'R$ ' + r + ',' + ('0' + (n % 100)).slice(-2); }
  function nomeBonito(n) { n = String(n || ''); return n ? n.charAt(0).toUpperCase() + n.slice(1) : ''; }
  function plural(n, a, b) { return n + ' ' + (n === 1 ? a : b); }
  /** Dinheiro com sinal: o negativo sai "-R$ 61,50" (o reais() acima é só para valor positivo). */
  function rs(c) { var n = Math.round(Number(c) || 0); return n < 0 ? '-' + reais(-n) : reais(n); }
  /** Texto de dinheiro em centavos inteiros. null = vazio, NaN = não entendi. */
  function cents(txt) {
    if (typeof Financeiro === 'undefined' || typeof Financeiro.centavosDeTexto !== 'function') { var t = String(txt).trim(); if (!t) return null; var n = Number(t.replace(/\./g, '').replace(',', '.')); return isFinite(n) ? Math.round(n * 100) : NaN; }
    return Financeiro.centavosDeTexto(txt);
  }

  /** Reserva escura para o visual antigo (onde os tokens do io2 nao existem): os mesmos valores do bloco escuro do io2.css. */
  var RESERVA = {
    '--n-bg': '#0F172A', '--n-tx': '#E5E7EB', '--n-tx2': '#B4C0D1', '--n-tx3': '#94A3B8', '--n-sf': '#1E293B', '--n-sf2': '#182338', '--n-sf3': '#2A384F', '--n-bd': '#334155', '--n-bd2': '#475569',
    '--n-inv': '#FFFFFF', '--io-borda-campo': '#7384A0', '--io-titulo': '#F1F5F9', '--io-azul': '#2E6CEA', '--io-azul-tx': '#93C5FD', '--io-azul-sf': 'rgba(96,165,250,.16)',
    '--io-amarelo': '#FFC220', '--io-amarelo-forte': '#E5A900', '--io-amarelo-sf': 'rgba(255,194,32,.16)', '--io-tinta': '#0B2447', '--io-marcado': '#2E6CEA',
    '--io-ok': '#15803D', '--io-ok-tx': '#4ADE80', '--io-ok-sf': 'rgba(74,222,128,.14)', '--io-ok-fg': '#4ADE80', '--io-ok-bd': 'rgba(74,222,128,.4)',
    '--io-er': '#DC2626', '--io-er-tx': '#FCA5A5', '--io-er-sf': 'rgba(248,113,113,.14)', '--io-er-bd': 'rgba(248,113,113,.4)',
    '--io-av-tx': '#FBBF24', '--io-av-sf': 'rgba(251,191,36,.14)', '--io-ambar-tx': '#FBBF24', '--io-ambar-bd': 'rgba(251,191,36,.45)',
    '--io-zap-fundo': '#EFE8DD', '--io-zap-bolha': '#DDF4D4', '--io-zap-bd': '#B9DDAC',
    '--sombra': '0 1px 2px rgba(0,0,0,.4),0 4px 12px rgba(0,0,0,.35)', '--ioc-sel': 'none',
  };
  /** Escreve var(--token) e o injetarCss poe a reserva escura de cada um. */
  function comReserva(css) { return css.replace(/var\((--[a-z0-9-]+)\)/g, function (m, k) { return RESERVA[k] ? 'var(' + k + ',' + RESERVA[k] + ')' : m; }); }

  function injetarCss() {
    if (document.getElementById('jor-css')) return;
    var css = [
      // Visual novo: a seção de Clientes Solar e os diálogos dela ficam na fonte do app (o io2 só liga a fonte nas seções da lista dele).
      'html.io2[data-mode="app"] :is(#clientesSolarSection,.jor-dlg){font-family:var(--io-fonte)}',
      '.jor{color:var(--n-tx);font-size:14px;line-height:1.5;font-variant-numeric:tabular-nums}',
      '.jor *{box-sizing:border-box}',
      '.jor h2,.jor h3{margin:0;color:var(--io-titulo)}',
      '.jor-topo{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:0 0 12px}',
      '.jor-topo h2{font-size:20px;font-weight:700;margin-right:auto}',
      '.jor-abas,.jor-filtros{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 10px;align-items:center}',
      '.jor-aba,.jor-chip{border:1px solid var(--n-bd2);background:var(--n-sf);color:var(--n-tx2);border-radius:999px;padding:6px 14px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;min-height:36px}',
      '.jor-aba:hover,.jor-chip:hover:not(:disabled){background:var(--n-sf3)}',
      '.jor-aba.on,.jor-chip.on{background:var(--io-marcado);border-color:var(--io-marcado);color:var(--n-inv)}',
      '.jor-chip:disabled{cursor:not-allowed;background:var(--n-sf3);color:var(--n-tx3)}',
      '.jor-chip.on:disabled{background:var(--io-marcado);color:var(--n-inv);opacity:.75}',
      '.jor-chip-grande{min-height:48px;padding:10px 28px;border-radius:12px;font-size:15px}',
      '.jor-chip-grande.jor-chip-3{padding:10px 16px}',
      // Campos do sistema: o mesmo desenho dos campos do io2 (contorno --io-borda-campo, raio 10, seta do select vinda do io2).
      '.jor-busca,.jor-sel,.jor-in,.jor-ta{width:100%;min-height:40px;padding:8px 12px;border:1px solid var(--io-borda-campo);border-radius:10px;background-color:var(--n-sf);color:var(--n-tx);font:inherit;font-size:14px;font-weight:500;max-width:100%}',
      '.jor-busca{width:300px;border-radius:999px;background-color:var(--n-sf2)}',
      '.jor-busca::placeholder,.jor-in::placeholder,.jor-ta::placeholder{color:var(--n-tx3)}',
      '.jor-in:focus-visible,.jor-sel:focus-visible,.jor-ta:focus-visible,.jor-busca:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:1px}',
      '.jor-sel{width:auto;min-width:150px;-webkit-appearance:none;appearance:none;cursor:pointer;background-image:var(--ioc-sel);background-repeat:no-repeat;background-position:right 12px center;background-size:16px;padding-right:36px}',
      '.jor-in[type=date]{width:auto}',
      '.jor-ta{min-height:76px;resize:vertical;line-height:1.5}',
      '.jor input[type=checkbox]{-webkit-appearance:none;appearance:none;flex:0 0 22px;width:22px;height:22px;margin:0;border:1.5px solid var(--io-borda-campo);border-radius:6px;background:var(--n-sf);display:inline-grid;place-content:center;cursor:pointer}',
      '.jor input[type=checkbox]:checked{background:var(--io-azul);border-color:var(--io-azul)}',
      '.jor input[type=checkbox]:checked::after{content:"";width:6px;height:11px;border:solid var(--n-inv);border-width:0 2.2px 2.2px 0;transform:rotate(45deg) translate(-1px,-1px)}',
      '.jor input[type=checkbox]:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jor-linha-atrasadas{border:1px solid var(--io-er-bd);background:var(--io-er-sf);color:var(--io-er-tx);border-radius:10px;padding:8px 12px;margin:0 0 10px;font-weight:600}',
      '.jor-nota{color:var(--n-tx2);font-size:13px;margin:8px 0}',
      '.jor-num{font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-weight:600;font-variant-numeric:normal}',
      '.jor-tab tr.jor-atrasada td{color:var(--io-er-tx)}',
      '.jor-tab tr.jor-atrasada td:first-child{box-shadow:inset 3px 0 0 var(--io-er-tx)}',
      '.jor-tab tbody tr{cursor:default}',
      '.jor-tab td{font-weight:400}',
      '.jor-tab td b{font-weight:700}',
      '.jor-tag{display:inline-block;border-radius:999px;padding:1px 9px;font-size:12px;font-weight:600;margin-left:6px;background:var(--io-av-sf);color:var(--io-ambar-tx)}',
      '.jor-tag-travada{background:var(--io-er);color:var(--n-inv)}',
      // Etiquetas (jr-etq do desenho): Automatico, ok, falta.
      '.jor-etq,.jor-auto{display:inline-flex;align-items:center;padding:1px 8px;border-radius:999px;background:var(--n-sf3);color:var(--n-tx2);font-size:12px;font-weight:600;line-height:1.5;white-space:nowrap;margin-left:0;border:0}',
      '.jor-etq-auto,.jor-auto{background:var(--io-azul-sf);color:var(--io-azul-tx);margin-left:8px}',
      '.jor-etq-ok{background:var(--io-ok-sf);color:var(--io-ok-fg)}',
      '.jor-etq-av{background:var(--io-av-sf);color:var(--io-ambar-tx)}',
      '.jor-etq-er{background:var(--io-er);color:var(--n-inv)}',
      '.jor-etq-vez{background:var(--io-amarelo-sf);color:var(--io-titulo)}',
      // Botoes: o primario e amarelo com texto escuro; os outros sao secundarios discretos.
      '.jor-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:1px solid var(--n-bd2);background:var(--n-sf);color:var(--n-tx);border-radius:10px;padding:8px 16px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;min-height:40px;text-decoration:none}',
      '.jor-btn:hover:not(:disabled){background:var(--n-sf3)}',
      '.jor-btn:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jor-btn:disabled{cursor:not-allowed;background:var(--n-sf3);border-color:var(--n-bd);color:var(--n-tx3)}',
      '.jor-btn-pri{background:var(--io-amarelo);border-color:var(--io-amarelo);color:var(--io-tinta)}',
      '.jor-btn-pri:hover:not(:disabled){background:var(--io-amarelo-forte);border-color:var(--io-amarelo-forte);color:var(--io-tinta)}',
      '.jor-btn-grande{min-height:48px;padding:10px 20px;border-radius:12px;font-size:15px}',
      '.jor-btn-link,.jor-btn-disc{min-height:32px;padding:4px 12px;border-radius:8px;font-size:13px;font-weight:600;background:transparent;border-color:var(--n-bd);color:var(--n-tx2);text-decoration:none}',
      '.jor-btn-link:hover:not(:disabled),.jor-btn-disc:hover:not(:disabled){background:var(--n-sf3);color:var(--n-tx)}',
      '.jor-cartao{min-width:0;background:var(--n-sf);border:1px solid var(--n-bd);border-radius:12px;box-shadow:var(--sombra)}',
      '.jor-cab{display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px;padding:16px 24px;margin:0 0 16px}',
      '.jor-cab .jor-num{font-size:16px;color:var(--io-titulo);background:var(--n-sf3);border-radius:8px;padding:2px 10px}',
      '.jor-cab-t{flex:1 1 260px;min-width:0}',
      '.jor-cab-t b{display:block;font-size:18px;font-weight:700;line-height:22px;color:var(--io-titulo);overflow-wrap:anywhere}',
      '.jor-cab-t span{display:block;margin-top:4px;color:var(--n-tx2);font-size:14px}',
      '.jor-pilula{display:inline-flex;align-items:center;min-height:28px;border-radius:999px;padding:2px 12px;font-weight:600;font-size:13px;background:var(--io-azul-sf);color:var(--io-azul-tx)}',
      '.jor-faixa{border:1px solid var(--io-er-bd);background:var(--io-er-sf);color:var(--io-er-tx);border-radius:12px;padding:12px 14px;margin:0 0 12px;font-weight:600}',
      '.jor-avatar{width:40px;height:40px;flex:0 0 40px;border-radius:50%;background:var(--io-azul-sf);color:var(--io-titulo);display:inline-flex;align-items:center;justify-content:center;font-size:14px;font-weight:700}',
      // Secoes dentro do mesmo cartao.
      '.jor-bloco{min-width:0}',
      // Cada seção da etapa: divisória grossa em cima, título maior e a situação (Completo ou Falta N) logo ao lado.
      '.jor-email-cmp{display:flex;flex:1 1 220px;min-width:0}',
      '.jor-ped-lista{display:flex;flex-direction:column}',
      '.jor-ped{display:flex;align-items:center;gap:10px;min-height:44px;padding:6px 0;border-top:1px solid var(--n-bd);cursor:pointer}',
      '.jor-ped:first-child{border-top:0}',
      '.jor-ped-t{flex:1 1 auto;min-width:0;font-weight:500}',
      '.jor-ped-msg{margin:10px 0 0;padding:10px 12px;border:1px dashed var(--io-borda-campo);border-radius:10px;background:var(--n-sf2);color:var(--n-tx2);font:inherit;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}',
      '.jor-prog{height:10px;border-radius:999px;background:var(--n-sf3);overflow:hidden;margin:6px 0 4px}',
      '.jor-prog>i{display:block;height:100%;border-radius:999px;background:var(--io-azul)}',
      '.jor-prog.ok>i{background:var(--io-ok)}',
      '.jor-opcoes{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}',
      '.jor-opcoes .jor-chip{min-height:36px;padding:4px 12px}',
      '.jor-bloco-t{display:flex;align-items:center;gap:8px 12px;font-size:16px;font-weight:600;line-height:1.35;color:var(--io-titulo);margin:0 0 12px;flex-wrap:wrap}',
      '.jor-bloco-t em{font-style:normal;margin-left:auto}',
      '.jor-bloco-t .jor-btn{margin-left:auto}',
      '.jor-bloco-t em+.jor-btn{margin-left:0}',
      '.jor-sub-t{margin:16px 0 8px;font-size:14px;font-weight:600;color:var(--io-titulo);display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}',
      '.jor-campos{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}',
      '.jor-campo{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.jor-campo-larga{grid-column:1/-1}',
      '.jor-campo-rot{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-size:13px;font-weight:500;color:var(--n-tx2)}',
      '.jor-campo-lei{box-sizing:border-box;min-height:40px;padding:8px 12px;border:1px dashed var(--io-borda-campo);border-radius:10px;background:var(--n-sf2);color:var(--n-tx);font-size:14px;font-weight:500;overflow-wrap:anywhere}',
      '.jor-in.falta,.jor-campo-lei.falta{border-color:var(--io-ambar-tx)}',
      '.jor-kit{display:flex;align-items:center;gap:10px;min-height:40px;padding:8px 12px;border:1px solid var(--io-borda-campo);border-radius:10px;background:var(--n-sf);font-weight:500;cursor:pointer}',
      '.jor-kit.falta{border-color:var(--io-ambar-tx)}',
      '.jor-comis{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding:16px;border-radius:10px;background:var(--n-sf2);border:1px solid var(--n-bd)}',
      '.jor-comis-num{font-size:20px;font-weight:700;line-height:1.3;color:var(--io-titulo)}',
      '.jor-zap{padding:16px;border-radius:10px;background:var(--io-zap-fundo);border:1px solid var(--n-bd)}',
      '.jor-zap-bolha{max-width:440px;padding:10px 14px;border-radius:2px 12px 12px 12px;background:var(--io-zap-bolha);border:1px solid var(--io-zap-bd);font-size:14px;line-height:1.55;color:var(--io-tinta)}',
      '.jor-zap-lin{margin:0}',
      '.jor-itens{list-style:none;margin:0;padding:0}',
      '.jor-itens li{display:flex;gap:12px;align-items:center;padding:10px 0;border-top:1px solid var(--n-bd);color:var(--n-tx)}',
      '.jor-ck{flex:0 0 24px;width:24px;height:24px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;border:2px solid var(--io-borda-campo);background:var(--n-sf);color:var(--n-tx3)}',
      '.jor-itens li.ok .jor-ck{background:var(--io-ok);border-color:var(--io-ok);color:var(--n-inv)}',
      '.jor-fotos{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}',
      '.jor-foto{min-width:0;border:1px solid var(--n-bd);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:8px}',
      '.jor-foto-topo{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px;font-weight:600}',
      // Anexo: caixa tracejada com Foto, Arquivo e Print; preenchido vira bloco verde com miniatura, data e Trocar.
      '.jor-anexo{display:flex;flex-direction:column;gap:6px;padding:8px 0;border-top:1px solid var(--n-bd)}',
      '.jor-anexo:first-of-type{border-top:0}',
      '.jor-foto .jor-anexo{border-top:0;padding:0}',
      '.jor-anexo-topo{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 12px}',
      '.jor-anexo .jor-rot{font-weight:600;font-size:14px}',
      '.jor-anexo-bts{display:flex;gap:6px;padding:6px;border:1px dashed var(--n-bd2);border-radius:10px;background:var(--n-sf2)}',
      '.jor-anexo-bt{flex:1 1 0;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:6px 8px;border:1px solid var(--n-bd2);border-radius:8px;background:var(--n-sf);color:var(--n-tx);font-size:13px;font-weight:600;cursor:pointer}',
      '.jor-anexo-bt:hover,.jor-anexo-bt:focus-visible{background:var(--n-sf3)}',
      '.jor-anexo-ok{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:6px 8px 6px 6px;border:1px solid var(--io-ok-bd);border-radius:10px;background:var(--io-ok-sf)}',
      '.jor-anexo-mini{flex:0 0 44px;width:44px;height:44px;border-radius:8px;background:var(--n-sf3);color:var(--io-ok-tx);display:flex;align-items:center;justify-content:center;overflow:hidden}',
      '.jor-anexo-mini img{width:100%;height:100%;object-fit:cover}',
      '.jor-anexo-leg{flex:1 1 90px;min-width:0;display:flex;flex-direction:column;line-height:1.35}',
      '.jor-anexo-leg b{font-size:13px;font-weight:600;color:var(--n-tx);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.jor-anexo-leg small{font-size:12px;color:var(--n-tx2)}',
      '.jor-anexo-trocar{display:inline-flex;flex-direction:row;align-items:center;justify-content:center;min-height:44px;padding:0 10px;border-radius:8px;background:transparent;color:var(--io-azul-tx);font-size:13px;font-weight:600;cursor:pointer}',
      '.jor-anexo-trocar:hover,.jor-anexo-trocar:focus-visible{background:var(--n-sf)}',
      '.jor-anexo-trocar:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:1px}',
      'button.jor-anexo-trocar{border:0;font-family:inherit}',
      '.jor-anexo-acoes{display:flex;align-items:center;gap:2px;margin-left:auto}',
      '.jor-anexo-apagar{color:var(--io-er-tx)}',
      '.jor-anexo-msg{margin:0;font-size:13px}',
      // Link do endereço no lugar do arquivo (KMZ do local): o campo abre na própria caixa tracejada.
      'button.jor-anexo-bt{font-family:inherit}',
      'a.jor-anexo-trocar{text-decoration:none}',
      '.jor-anexo-bt:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:1px}',
      '.jor-lk-ed{display:flex;flex-direction:column;gap:8px;padding:10px;border:1px dashed var(--n-bd2);border-radius:10px;background:var(--n-sf2)}',
      '.jor-lk-rot{font-size:13px;font-weight:600;color:var(--n-tx2)}',
      '.jor-lk-ed .jor-in{min-height:44px}',
      '.jor-lk-ed .jor-in[aria-invalid=true]{border-color:var(--io-er-tx)}',
      '.jor-lk-ed .jor-in:read-only{color:var(--n-tx2)}',
      '.jor-lk-bts{display:flex;flex-wrap:wrap;gap:8px}',
      '.jor-lk-bts .jor-btn{flex:1 1 0;min-height:44px}',
      '.jor-lk-gira{flex:0 0 14px;width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:jor-gira .8s linear infinite}',
      '@media (prefers-reduced-motion:reduce){.jor-lk-gira{animation:none}}',
      '.jor-anexo-leg small.jor-lk-url{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.jor-email-lin{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.jor-email-lin .jor-in,.jor-email-lin .jor-campo-lei{flex:1 1 220px;width:auto}',
      // Portao: lista, barra com a frase e o botao.
      '.jor-portao-barra{margin-top:12px;display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px;padding:16px;border-radius:10px;background:var(--n-sf2)}',
      '.jor-portao-frase{flex:1 1 260px;font-size:14px;color:var(--n-tx);margin:0}',
      '.jor-portao-feito{display:inline-flex;align-items:center;gap:8px;min-height:48px;padding:0 16px;border-radius:12px;background:var(--io-ok-sf);color:var(--io-ok-fg);font-size:15px;font-weight:600}',
      '.jor-portao p{margin:8px 0 0;color:var(--n-tx2)}',
      '.jor-portao p.jor-portao-frase{color:var(--n-tx);margin:0}',
      '.jor-aviso{border:1px solid var(--io-ambar-bd);background:var(--io-av-sf);color:var(--io-ambar-tx);border-radius:10px;padding:8px 12px}',
      '.jor-erro{color:var(--io-er-tx);font-weight:600}',
      '.jor-ok{color:var(--io-ok-tx);font-weight:600}',
      '.jor-conta{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:10px 12px;margin:8px 0 0;border:1px solid var(--n-bd);border-radius:10px}',
      '.jor-grade{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:8px 0}',
      '.jor-grade label,.jor-campo label{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:500;color:var(--n-tx2)}',
      '.jor-pg{display:grid;grid-template-columns:150px minmax(0,1fr) minmax(0,1fr);gap:8px;margin:8px 0 0}',
      '.jor-dlg{position:fixed;inset:0;z-index:1300;background:rgba(3,10,24,.72);display:flex;align-items:center;justify-content:center;padding:16px}',
      '.jor-dlg>div{background:var(--n-sf);color:var(--n-tx);border:1px solid var(--n-bd);border-radius:12px;padding:18px;width:min(460px,100%);display:flex;flex-direction:column;gap:10px;max-height:90vh;overflow:auto}',
      '.jor-dlg-bt{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}',
      '.jor-tbl{width:100%;border-collapse:collapse;font-size:13px}',
      '.jor-tbl th,.jor-tbl td{padding:8px;border-bottom:1px solid var(--n-bd);text-align:left;color:var(--n-tx)}',
      '.jor-tbl th{color:var(--n-tx2);background:var(--n-sf2);font-weight:600}',
      '.jor-vdc-sum{cursor:pointer;font-weight:600;font-size:15px;color:var(--io-titulo);padding:8px 0}',
      '.jor-vdcx .vdc{background:transparent;border:0;padding:0;color:var(--n-tx)}',
      '.jor-vdcx .vdc-tit{display:none}',
      '.jor-vdcx .vdc-sec-t,.jor-vdcx .vdc-pn-gr{text-transform:none;letter-spacing:0;font-size:14px;font-weight:600;color:var(--io-titulo)}',
      '.jor-vdcx .vdc-btn{min-height:40px;border-radius:10px;border:1px solid var(--n-bd2);background:var(--n-sf);color:var(--n-tx);font-weight:600}',
      '.jor-vdcx .vdc-btn:hover:not(:disabled){background:var(--n-sf3)}',
      '.jor-vdcx .vdc-btn:disabled{opacity:1;background:var(--n-sf3);border-color:var(--n-bd);color:var(--n-tx3)}',
      '.jor-vdcx .vdc-btn-pri{background:var(--io-amarelo);border-color:var(--io-amarelo);color:var(--io-tinta)}',
      '.jor-vdcx .vdc-btn-pri:hover:not(:disabled){background:var(--io-amarelo-forte);border-color:var(--io-amarelo-forte)}',
      '.jor-vdcx .vdc-doc,.jor-vdcx .vdc-pn{background:var(--n-sf2);border-color:var(--n-bd)}',
      '.jor-vdcx .vdc-in{background:var(--n-sf);border-radius:10px;font-weight:500}',
      '.jor-fin-tag{display:inline-block;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:600;background:var(--n-sf3);color:var(--n-tx2)}',
      '.jor-dl{display:grid;grid-template-columns:minmax(130px,max-content) minmax(0,1fr);gap:6px 16px;margin:0}',
      '.jor-dl dt{color:var(--n-tx3);font-size:13px}',
      '.jor-dl dd{margin:0;overflow-wrap:anywhere}',
      '.jor-docs{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}',
      '.jor-docs a{color:var(--io-azul-tx)}',
      // A lista de Clientes: codigo em pilula, bolinha da etapa, pilula do dono e o menu da linha.
      '.jor-cl-cod{display:inline-block;font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-size:13px;font-weight:600;color:var(--io-titulo);background:var(--n-sf3);border-radius:8px;padding:1px 8px}',
      '.jor-cl-nome{display:block;font-size:14px;font-weight:700;color:var(--io-titulo)}',
      '.jor-cl-sub{display:block;font-size:13px;color:var(--n-tx2)}',
      '.jor-cl-bola{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:var(--io-azul-sf);color:var(--io-azul-tx);font-size:12px;font-weight:700;margin-right:8px}',
      '.jor-cl-dono{display:inline-block;padding:1px 10px;border-radius:999px;background:var(--io-azul-sf);color:var(--io-azul-tx);font-size:12px;font-weight:600}',
      '.jor-cl-kv{display:flex;justify-content:space-between;gap:12px;font-size:13px;color:var(--n-tx2)}',
      '.jor-cl-kv b{font-weight:600;color:var(--n-tx)}',
      '.jor-cl-kv.neg b{color:var(--io-er-tx)}',
      '.jor-cl-ac{display:flex;gap:6px;align-items:center;position:relative;white-space:nowrap}',
      '.jor-cl-menu{position:absolute;right:0;top:100%;z-index:20;margin-top:4px;min-width:180px;padding:4px;border:1px solid var(--n-bd);border-radius:10px;background:var(--n-sf);box-shadow:var(--sombra)}',
      '.jor-cl-menu button{display:block;width:100%;text-align:left;border:0;background:transparent;color:var(--io-er-tx);font:inherit;font-size:13px;font-weight:600;padding:8px 10px;border-radius:8px;cursor:pointer}',
      '.jor-cl-menu button:hover{background:var(--io-er-sf)}',
      // A página do cliente (18/11/2026): o resumo no topo e a linha do tempo. Cor só por token.
      '.jor-q-w{position:relative;display:inline-flex;vertical-align:middle;flex:0 0 auto;margin-left:-4px}',
      '.jor-q{display:inline-grid;place-items:center;width:44px;height:44px;margin:-11px -10px -11px -4px;padding:0;border:0;background:none;color:var(--n-tx2);cursor:pointer;font:inherit;-webkit-tap-highlight-color:transparent;touch-action:manipulation}',
      '.jor-q-c{display:grid;place-items:center;width:22px;height:22px;border-radius:50%;border:1px solid var(--n-bd2);font-size:12px;font-weight:700;line-height:1;transition:background-color .15s,border-color .15s,color .15s}',
      '.jor-q:hover .jor-q-c,.jor-q[aria-expanded="true"] .jor-q-c{border-color:var(--io-azul-tx);color:var(--io-azul-tx)}',
      '.jor-q:focus-visible{outline:none}.jor-q:focus-visible .jor-q-c{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jor-q-pop{position:absolute;z-index:20;top:calc(100% + 4px);left:-120px;width:min(280px,calc(100vw - 32px));padding:10px 12px;border-radius:10px;background:var(--n-sf);color:var(--n-tx);border:1px solid var(--n-bd2);box-shadow:0 8px 24px rgba(10,36,80,.14);font-size:13px;font-weight:400;line-height:1.45;text-transform:none;letter-spacing:0;white-space:normal;text-align:left}',
      '.jor-q-pop[hidden]{display:none}',
      // Resumo
      '.jor-res-g{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:20px 24px;margin-top:18px}',
      '.jor-grp{min-width:0;scroll-margin-top:16px}',
      '.jor-grp:focus{outline:none}',
      '.jor-grp-t{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:0 0 10px}',
      '.jor-grp-t h3{font-size:15px;font-weight:700;line-height:1.3}',
      '.jor-ficha-g{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}',
      '.jor-fc{min-width:0;padding:8px 12px;border:1px solid var(--n-bd);border-radius:10px;background:var(--n-sf);display:flex;flex-direction:column;gap:2px}',
      '.jor-fc.vazio{border-style:dashed;border-color:var(--n-bd2);background:var(--n-sf2)}',
      '.jor-fc.edita{grid-column:1/-1;border-color:var(--io-borda-campo);padding:12px}',
      '.jor-fc-rot{display:flex;align-items:center;gap:6px;min-height:20px;font-size:12px;font-weight:600;color:var(--n-tx2)}',
      '.jor-fc-rot svg,.jor-rc-rot svg{flex:0 0 14px;color:var(--io-ok-fg)}',
      '.jor-fc-org{margin-left:auto;font-size:12px;font-weight:500;color:var(--n-tx3);white-space:nowrap}',
      '.jor-fc-org.ia{color:var(--io-azul-tx);font-weight:600}',
      '.jor-fc-v{display:flex;align-items:center;gap:8px;min-height:32px}',
      '.jor-fc-v>span{flex:1 1 auto;min-width:0;font-size:14px;font-weight:600;line-height:1.35;color:var(--io-titulo);overflow-wrap:anywhere}',
      '.jor-fc.nome .jor-fc-v>span{font-size:16px;font-weight:700}',
      '.jor-fc.cpf .jor-fc-v>span{font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-variant-numeric:normal}',
      '.jor-fc.vazio .jor-fc-v>span{font-size:14px;font-weight:500;color:var(--n-tx3);font-family:inherit}',
      '.jor-fc-ed{flex:0 0 auto;min-height:32px;padding:4px 10px;border:0;border-radius:8px;background:transparent;color:var(--io-azul-tx);font:inherit;font-size:13px;font-weight:600;cursor:pointer}',
      '.jor-fc-ed:hover:not(:disabled){background:var(--n-sf3)}',
      '.jor-fc-ed:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:1px}',
      '.jor-fc-ed:disabled{color:var(--n-tx3);cursor:not-allowed}',
      '.jor-resumo{display:grid;grid-template-columns:minmax(0,1fr);border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf);overflow:hidden}',
      '.jor-rc{min-width:0;display:flex;align-items:baseline;gap:12px;padding:8px 12px;border-top:1px solid var(--n-bd)}',
      '.jor-rc:first-child{border-top:0}',
      '.jor-rc-rot{flex:0 0 92px;display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--n-tx2)}',
      '.jor-rc-v{flex:1 1 auto;min-width:0;font-size:14px;font-weight:600;line-height:1.4;color:var(--io-titulo);overflow-wrap:anywhere}',
      '.jor-rc-v.vazio{color:var(--n-tx3);font-weight:500}',
      '.jor-rc-v small{display:block;font-size:12px;font-weight:500;color:var(--n-tx2)}',
      '.jor-rc-lin{display:block}',
      '.jor-res-din{margin-top:20px;padding-top:18px;border-top:1px solid var(--n-bd)}',
      '.jor-res-din .jor-din-painel{border:0;box-shadow:none;padding:0;margin:0;background:transparent}',
      '.jor-res-din .jor-din-tit{font-size:15px;font-weight:700;margin:0 0 10px}',
      '.jor-res-din .jor-din-faixa{border:0;box-shadow:none;padding:0;background:transparent;gap:8px}',
      '.jor-res-din .jor-din-c{background:var(--n-sf2)}',
      '.jor-res-din .jor-bloco-t{font-size:15px;font-weight:700}',
      '.jor-res-din>.jor-bloco{margin-top:18px;padding-top:16px;border-top:1px solid var(--n-bd)}',
      '.jor-lendo{display:flex;align-items:center;gap:10px;padding:8px 12px;margin:0 0 10px;border-radius:10px;background:var(--io-azul-sf);color:var(--io-azul-tx);font-weight:600}',
      '.jor-lendo i{flex:0 0 10px;width:10px;height:10px;border-radius:50%;background:currentColor;animation:jor-pulso 1.2s ease-in-out infinite}',
      '.jor-doc .jor-lendo{grid-column:1/-1;margin:0;padding:6px 10px;font-size:13px}',
      '.jor-lendo.jor-lendo-auto{padding:0;background:none;border-radius:0;font-size:13px;font-weight:500;color:var(--n-tx2)}',
      '.jor-lendo-auto i{flex:0 0 14px;width:14px;height:14px;background:none;border:2px solid currentColor;border-right-color:transparent;animation:jor-gira .8s linear infinite}',
      '.jor-vdcx .vdc-lendo{display:flex;align-items:center;gap:10px;margin:0;font-size:13px;font-weight:500;color:var(--n-tx2)}',
      '.jor-vdcx .vdc-lendo i{flex:0 0 14px;width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:jor-gira .8s linear infinite}',
      '@media (prefers-reduced-motion:reduce){.jor-vdcx .vdc-lendo i{animation:none}}',
      '@keyframes jor-gira{to{transform:rotate(360deg)}}',
      '@media (prefers-reduced-motion:reduce){.jor-lendo-auto i{animation:none}}',
      '@keyframes jor-pulso{0%,100%{opacity:.35;transform:scale(.75)}50%{opacity:1;transform:scale(1)}}',
      '@media (prefers-reduced-motion:reduce){.jor-lendo i{animation:none}}',
      '.jor-perg{display:flex;align-items:center;flex-wrap:wrap;margin:14px 0 8px;font-size:14px;font-weight:600;color:var(--io-titulo)}',
      '.jor-sep{height:1px;background:var(--n-bd);margin:16px 0}',
      '.jor-vai{display:flex;flex-wrap:wrap;gap:6px;list-style:none;margin:0 0 12px;padding:0}',
      // O que vai na mensagem: tom neutro (o vermelho do que falta já está na etiqueta e em cada linha abaixo).
      '.jor-vai li{padding:3px 10px;border-radius:8px;background:var(--n-sf2);color:var(--n-tx);box-shadow:inset 0 0 0 1px var(--n-bd2);font-size:13px;font-weight:600}',
      '.jor-conf{padding:12px 0;border-top:1px solid var(--n-bd)}',
      '.jor-conf-t{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;font-size:14px}',
      '.jor-conf-t b{color:var(--io-titulo)}',
      '.jor-conf .jor-nota{margin:4px 0 0}',
      '.jor-conf .jor-din-acoes{margin-top:8px}',
      '.jor-conf .jor-erro:empty{display:none}',
      '.jor-pe-ok{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:var(--io-ok-fg)}',
      // Documentos: uma lista só, pedido e anexo na mesma linha.
      '.jor-docs-ac{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:0 0 12px}',
      '.jor-docs-ac .jor-nota{margin:0}',
      '.jor-docs-l{border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jor-doc{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,320px);gap:8px 16px;align-items:center;padding:10px 14px;border-top:1px solid var(--n-bd)}',
      '.jor-doc:first-child{border-top:0}',
      '.jor-doc-nome{display:block;font-weight:600;color:var(--io-titulo)}',
      '.jor-doc-est{display:flex;flex-wrap:wrap;align-items:center;gap:2px 10px;font-size:13px;color:var(--n-tx2)}',
      '.jor-doc-est .st{font-weight:600}',
      '.jor-doc-est .st-falta{color:var(--io-er-tx)}',
      '.jor-doc-est .st-ped{color:var(--io-azul-tx)}',
      '.jor-doc-est .st-ok{color:var(--io-ok-fg)}',
      '.jor-doc .jor-anexo{padding:0;border:0}',
      '.jor-anexos{display:flex;flex-direction:column;gap:8px;min-width:0}',
      '.jor-anexo-mais{min-height:44px;width:100%}',
      '.jor-papel{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 16px;align-items:center;padding:12px 14px;border-top:1px solid var(--n-bd)}',
      '.jor-papel:first-child{border-top:0}',
      '.jor-papel-ac{display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:flex-end}',
      '.jor-venda-form{margin-top:12px;padding:16px;border:1px solid var(--io-borda-campo);border-radius:12px;background:var(--n-sf2)}',
      '.jor-venda-form>.jor-sub-t:first-child{margin-top:0}',
      '.jor-rolar{overflow-x:auto;-webkit-overflow-scrolling:touch}',
      '.jor-grade-bt{display:flex;flex-wrap:wrap;align-items:flex-end}',
      '.jor-grade-bt:has(.jor-motivo){grid-column:1/-1}',
      '.jor-motivo{min-width:0;overflow-wrap:anywhere}',
      '#jor-s-vistoria .jor-bloco>label{display:flex;flex-direction:column;gap:4px;margin:10px 0 0;font-size:13px;font-weight:500;color:var(--n-tx2)}',
      '#jor-s-vistoria .jor-ob-par{grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}',
      '#jor-s-vistoria .jor-bloco>label .jor-sel{align-self:flex-start}',
      '#jor-s-vistoria .jor-ob-grupo{margin-top:18px;font-size:14px;color:var(--io-titulo)}',
      // Passo 1 (04/12/2026): a Venda fechada, o editor do kit, as duas portas do contrato e o resumo do passo 2. Cor só por token.
      '.jor-vf-sub{margin:-4px 0 12px;font-size:13px;line-height:1.45;color:var(--n-tx2)}',
      '.jor-vf{border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf);padding:0 16px 14px}',
      '.jor-vf-prop{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;margin:0;padding:12px 0;font-size:13px;color:var(--n-tx2)}',
      '.jor-vf-prop b{font-size:15px;font-weight:700;color:var(--io-titulo)}',
      '.jor-vf-kit,.jor-vf-din{margin:0}',
      '.jor-vf-l{display:grid;grid-template-columns:112px minmax(0,1fr);gap:4px 16px;align-items:baseline;padding:10px 0;border-top:1px solid var(--n-bd)}',
      '.jor-vf-l:is(.jor-fx-ob,.jor-fx-op){margin:4px -8px;padding:10px 8px;border-radius:10px;border-top-color:transparent}',
      '.jor-vf-l dt{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:var(--n-tx2)}',
      '.jor-vf-l dt svg{flex:0 0 14px;width:14px;height:14px;color:var(--io-ok-fg)}',
      '.jor-vf-l dd{margin:0;min-width:0;display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}',
      '.jor-vf-l dd .jor-etq{margin-left:0}',
      '.jor-vf-v{font-size:15px;font-weight:600;line-height:1.4;color:var(--io-titulo);overflow-wrap:anywhere}',
      '.jor-vf-v.vazio{font-size:14px;font-weight:500;color:var(--n-tx3)}',
      '.jor-vf-l:is(.jor-fx-ob,.jor-fx-op) .jor-vf-v.vazio{color:var(--fx-tx);font-weight:600}',
      '.jor-vf-valor{font-size:20px;font-weight:700;font-variant-numeric:tabular-nums}',
      '.jor-vf-pg{display:flex;flex-direction:column}',
      '.jor-vf-dif{font-size:12.5px;line-height:1.4;font-weight:500;color:var(--n-tx2)}',
      '.jor-vf-l .jor-vf-dif{flex:1 0 100%}',
      '.jor-vf-in{display:flex;flex-direction:column;align-items:flex-start;gap:4px;width:100%}',
      '.jor-vf-in small{font-size:12.5px;color:var(--n-tx2)}',
      '.jor-vf>.jor-conf{padding:12px 0 0;border-top:1px solid var(--n-bd)}',
      '.jor-vf-form{margin-top:0}',
      '.jor-vf-acoes{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:16px}',
      '.jor-kit-ed{display:flex;flex-direction:column;gap:12px}',
      '.jor-kit-it{padding:12px 14px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jor-kit-t{display:flex;align-items:center;gap:8px;margin:0 0 8px;font-size:14px;font-weight:700;color:var(--io-titulo)}',
      '.jor-kit-t .jor-etq{margin-left:0}',
      '.jor-kit-cps{display:grid;grid-template-columns:96px minmax(0,1fr);gap:8px 12px}',
      '.jor-kit-cps.tres{grid-template-columns:96px minmax(0,1fr) 128px}',
      '.jor-kit-msg{margin:6px 0 0;font-size:12.5px;line-height:1.4;font-weight:600;color:var(--io-av-tx)}',
      '.jor-kit-msg:empty{display:none}',
      '.jor-kit-msg.jor-erro{color:var(--io-er-tx)}',
      '.jor-kit-volta{display:flex;flex-wrap:wrap;align-items:center;gap:2px 12px;margin:10px 0 0;padding-top:8px;border-top:1px dashed var(--n-bd2);font-size:13px;color:var(--n-tx2)}',
      '.jor-portas{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start;margin-top:16px}',
      '.jor-porta{min-width:0;display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jor-porta h4{margin:0;font-size:15px;font-weight:700;line-height:1.35;color:var(--io-titulo)}',
      '.jor-porta-d{margin:0;font-size:13px;line-height:1.45;color:var(--n-tx2)}',
      '.jor-porta-mot{margin:0;padding:8px 10px;border-radius:8px;background:var(--io-av-sf);color:var(--io-ambar-tx);font-weight:600}',
      '.jor-pp-l{border:1px solid var(--n-bd);border-radius:10px;background:var(--n-sf)}',
      '.jor-pp{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;padding:10px 12px;border-top:1px solid var(--n-bd)}',
      '.jor-pp:first-child{border-top:0}',
      '.jor-pp:is(.jor-fx-ob,.jor-fx-op){margin:4px;border-radius:8px;border-top-color:transparent}',
      '.jor-pp:is(.jor-fx-ob,.jor-fx-op)+.jor-pp{border-top-color:transparent}',
      '.jor-pp-info{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;min-width:0}',
      '.jor-pp-info .jor-etq{margin-left:0}',
      '.jor-pp-ac{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.jor-pp-ac .jor-sel{width:auto;flex:1 1 170px;min-width:0}',
      '.jor-porta .jor-pp-info{flex:1 0 100%}',
      '.jor-porta .jor-pp-ac .jor-sel{flex:1 0 100%}',
      '.jor-porta-ou{display:flex;flex-direction:column;align-items:flex-start;gap:6px}',
      '.jor-pp-av{flex:1 0 100%;margin:0;font-size:12.5px;line-height:1.4;font-weight:600;color:var(--io-ambar-tx)}',
      '.jor-fotos.uma{grid-template-columns:minmax(0,1fr)}',
      '.jor-pronto{margin:0 0 16px;padding:14px 16px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jor-pronto-cab{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin:0 0 10px}',
      '.jor-pronto-cab h4{margin:0;font-size:16px;font-weight:700;color:var(--io-titulo)}',
      '.jor-pronto-cab .jor-etq{margin-left:0}',
      '.jor-pronto-vt{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 12px;margin:14px 0 6px;font-size:13px;font-weight:700;color:var(--n-tx2)}',
      '.jor-pronto-venda{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px 16px;margin:0;padding:10px 12px;border-radius:10px;background:var(--n-sf2)}',
      '.jor-pronto-venda dt{font-size:12px;font-weight:600;color:var(--n-tx2)}',
      '.jor-pronto-venda dd{margin:0;font-size:14px;font-weight:600;line-height:1.4;color:var(--io-titulo);overflow-wrap:anywhere}',
      // Rodada 2 (04/12/2026): bloco completo recolhido, recusa do servidor no bloco, envio dos dois juntos.
      '.jor-rec>.jor-rec-bt{display:flex;align-items:center;gap:12px;width:100%;min-height:56px;padding:10px 14px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf);color:var(--n-tx);font:inherit;text-align:left;cursor:pointer}',
      '.jor-rec>.jor-rec-bt:hover{background:var(--n-sf2)}',
      '.jor-rec>.jor-rec-bt:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jor-rec-ok{flex:0 0 24px;width:24px;height:24px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;background:var(--io-ok);color:var(--n-inv)}',
      '.jor-rec-ok svg{width:13px;height:13px}',
      '.jor-rec-tx{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.jor-rec-tx b{font-size:15px;font-weight:700;line-height:1.3;color:var(--io-titulo)}',
      '.jor-rec-res{font-size:13px;line-height:1.4;color:var(--n-tx2);overflow-wrap:anywhere}',
      '.jor-rec-ab{flex:0 0 auto;font-size:13px;font-weight:600;color:var(--io-azul-tx)}',
      '.jor-bloco-t .jor-rec-fecha{margin-left:0}',
      '.jor-porta-er{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--io-er-bd);border-radius:8px;background:var(--io-er-sf);color:var(--io-er-tx);font-weight:600;font-size:13px;line-height:1.45}',
      '.jor-porta-er p{margin:0}',
      '.jor-porta-er-ac{display:flex;flex-wrap:wrap;gap:4px 8px}',
      '.jor-pp-dois,.jor-pronto-ac{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.jor-pronto-ac{margin:12px 0 0}',
      '.jor-pp.velho .jor-pp-av{color:var(--io-ambar-tx)}',
      '.jor-pp .jor-erro.jor-pp-av{color:var(--io-er-tx)}',
      '.jor-pp-av.jor-pp-nota{font-weight:500;color:var(--n-tx2)}',
      '.jor-passo-corpo>.jor-bloco:is(.jor-fx-ob,.jor-fx-op){padding:16px;border-radius:12px;border-top-color:transparent}',
      '.ep-prev-tit .jor-prev-sub{display:block;margin-top:2px;font-size:12.5px;font-weight:600;opacity:.85}',
      '@media (max-width:760px){',
      '.jor-res-g,.jor-ficha-g{grid-template-columns:minmax(0,1fr)}',
      '.jor-portas{grid-template-columns:minmax(0,1fr)}',
      '.jor-vf{padding:0 12px 12px}',
      '.jor-vf-l{grid-template-columns:88px minmax(0,1fr);gap:4px 12px}',
      '.jor-kit-cps.tres{grid-template-columns:96px minmax(0,1fr)}',
      '.jor-kit-cps .m{order:1;grid-column:1/-1}',
      '.jor-pp-dois .jor-btn,.jor-pronto-ac .jor-btn{flex:1 1 auto;min-height:44px}',
      '.jor-pagina :is(.jor-btn,.jor-sel){min-height:44px}',
      '.jor-porta .jor-pp-ac>:is(.jor-btn,.jor-sel){flex:1 1 100%}',
      '.jor-bloco-t:has(.jor-rec-fecha)>em{order:1}',
      '.jor-bloco-t:has(.jor-rec-fecha)::after{content:"";flex-basis:100%;order:2}',
      '.jor-bloco-t:has(.jor-rec-fecha)>.jor-btn{order:3;margin-left:0}',
      '.jor-pp-ac{width:100%}',
      '.jor-pp-ac .jor-btn{flex:1 1 auto;min-height:44px}',
      '.jor-porta .jor-btn,.jor-vf-acoes .jor-btn,.jor-vf .jor-btn{min-height:44px}',
      '.jor-pronto{padding:12px}',
      '.jor-doc,.jor-papel{grid-template-columns:minmax(0,1fr)}',
      '.jor-papel-ac{justify-content:flex-start}',
      '.jor-fc-ed{min-height:44px}',
      '.jor-rc-rot{flex-basis:84px}',
      '.jor-rc{flex-wrap:wrap}',
      '.jor-rc-rot+.jor-rc-v{flex:1 1 calc(100% - 96px)}',
      '.jor-res-din .jor-din-c b{font-size:17px}',
      '.jor-dl{grid-template-columns:minmax(0,1fr)}',
      '.jor-campos,.jor-fotos{grid-template-columns:minmax(0,1fr)}',
      '.jor-hom-campos.jor-campos{grid-template-columns:minmax(0,1fr)}',
      '.jor-busca{width:100%}',
      '.jor-pg{grid-template-columns:minmax(0,1fr)}',
      '}',
    
      // A página do cliente (19/11/2026): cabeçalho, barra de abas fixa, o painel do passo e o Resumo. Cor só por token.
      '.jor-obra-cab{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin:0 0 12px}',
      '.jor-obra-cab .jor-num{font-size:15px;color:var(--io-titulo);background:var(--n-sf3);border-radius:8px;padding:2px 10px}',
      '.jor-obra-cab h2{font-size:22px;font-weight:700;line-height:1.25;overflow-wrap:anywhere}',
      '.jor-cab-ac{display:flex;flex-wrap:wrap;gap:8px}',
      '.jor-cab-av{flex:1 0 100%;margin:0;font-size:13px;font-weight:600;line-height:1.4;color:var(--io-ambar-tx,#FDE68A)}',
      '.jor-abas-p{position:sticky;top:var(--top-h,0px);z-index:30;margin:0 0 12px;padding:6px 0;background:var(--n-bg);box-shadow:0 -12px 0 var(--n-bg)}',
      '.jor-abas-tr{display:flex;gap:2px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;padding:4px 8px 4px 4px;border:1px solid var(--n-bd);border-radius:14px;background:var(--n-sf);box-shadow:var(--sombra)}',
      '.jor-abas-tr::-webkit-scrollbar{display:none}',
      '.jor-abas-tr.rola{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 28px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 28px),transparent)}',
      '.jor-ab{flex:0 0 auto;position:relative;display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:6px 10px 6px 6px;border:0;border-radius:10px;background:transparent;color:var(--n-tx2);font:inherit;font-size:13.5px;font-weight:600;cursor:pointer;white-space:nowrap;touch-action:manipulation}',
      '.jor-ab.res{padding:6px 12px}',
      '.jor-ab:hover:not(.travado):not(.sel){background:var(--n-sf2);color:var(--n-tx)}',
      '.jor-ab:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:-2px}',
      '.jor-ab.sel{background:var(--io-marcado);color:var(--n-inv)}',
      '.jor-ab.travado{color:var(--n-tx3);cursor:not-allowed}',
      '.jor-ab-mk{flex:0 0 24px;width:24px;height:24px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;border:1.5px solid var(--n-bd2);color:var(--n-tx2);background:var(--n-sf)}',
      '.jor-ab-mk svg{width:13px;height:13px}',
      '.jor-ab-mk i{width:8px;height:8px;border-radius:50%;background:currentColor}',
      '.jor-ab.feito .jor-ab-mk,.jor-and-l.feito .jor-ab-mk{background:var(--io-ok);border-color:var(--io-ok);color:var(--n-inv)}',
      '.jor-ab.atual .jor-ab-mk,.jor-and-l.atual .jor-ab-mk{background:var(--io-amarelo);border-color:var(--io-amarelo);color:var(--io-tinta)}',
      '.jor-ab.feito.av .jor-ab-mk,.jor-and-l.feito.av .jor-ab-mk{background:var(--io-av-sf);border-color:var(--io-ambar-tx);color:var(--io-ambar-tx)}',
      '.jor-ab.travado .jor-ab-mk,.jor-and-l.travado .jor-ab-mk{border-style:dashed;color:var(--n-tx3);background:transparent}',
      '.jor-ab.sel .jor-ab-mk{box-shadow:0 0 0 2px var(--n-inv)}',
      '.jor-ab.compacta:not(.sel) .jor-ab-t{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
      '.jor-ab.compacta:not(.sel){padding:6px 10px}',
      '.jor-ab-sep{flex:0 0 1px;align-self:stretch;margin:6px 4px 6px 2px;background:var(--n-bd)}',
      // O motivo escrito de um botão desligado (20/11/2026): nunca cinza sem dizer por quê.
      '.jor-motivo{display:block;flex:1 0 100%;margin:4px 0 0;font-size:12.5px;line-height:1.4;font-weight:500;color:var(--n-tx2)}',
      '.jor-motivo-topo{margin:0 0 12px}',
      // A dica da aba (19/11/2026): o que falta no passo, ao passar o mouse ou focar com o teclado. Fixa na tela para a barra rolável não cortar.
      '.jor-dica{position:fixed;left:0;top:0;z-index:60;width:max-content;max-width:min(320px,calc(100vw - 16px));padding:10px 12px;border:1px solid var(--n-bd2);border-radius:10px;background:var(--n-sf);color:var(--n-tx);box-shadow:var(--sombra);font-size:13px;font-weight:500;line-height:1.45;white-space:normal;visibility:hidden;opacity:0;pointer-events:none;transition:opacity .12s ease,visibility .12s}',
      '.jor-dica.on{visibility:visible;opacity:1;pointer-events:auto}',
      '.jor-dica::before{content:"";position:absolute;top:-6px;left:var(--seta,16px);width:10px;height:10px;background:var(--n-sf);border-left:1px solid var(--n-bd2);border-top:1px solid var(--n-bd2);transform:rotate(45deg)}',
      '.jor-dica p{margin:0}',
      '.jor-dica-n{font-weight:700;color:var(--io-titulo);margin:0 0 6px}',
      '.jor-dica-t{color:var(--n-tx)}',
      '.jor-dica-t.ok{color:var(--io-ok-tx);font-weight:600}',
      '.jor-dica-h{font-size:12px;font-weight:700;letter-spacing:.02em;margin:8px 0 2px}',
      '.jor-dica-t+.jor-dica-h{margin-top:8px}',
      '.jor-dica-n+.jor-dica-h,.jor-dica>.jor-dica-h:first-child{margin-top:0}',
      '.jor-dica-h.ob{color:var(--io-er-tx)}',
      '.jor-dica-h.op{color:var(--io-av-tx)}',
      '.jor-dica ul{list-style:none;margin:0;padding:0}',
      '.jor-dica li{position:relative;padding:1px 0 1px 14px}',
      '.jor-dica li::before{content:"";position:absolute;left:2px;top:.62em;width:6px;height:6px;border-radius:50%}',
      '.jor-dica ul.ob li::before{background:var(--io-er)}',
      '.jor-dica ul.op li::before{background:var(--io-amarelo-forte)}',
      '.jor-dica-mais{color:var(--n-tx3);margin-top:4px}',
      '@media (prefers-reduced-motion:reduce){.jor-dica{transition:none}}',
      '.jor-painel{padding:20px 24px 24px;margin:0 0 32px}',
      '.jor-painel:focus{outline:none}',
      '.jor-pagina .jor-grp,.jor-pagina [id^=jor-s-],.jor-painel{scroll-margin-top:calc(var(--top-h,0px) + 76px)}',
      '.jor-passo-cab{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:8px 16px;padding-bottom:14px;border-bottom:1px solid var(--n-bd)}',
      '.jor-passo-de{display:block;font-size:12px;font-weight:600;color:var(--n-tx2)}',
      '.jor-passo-tt h3{font-size:22px;font-weight:700;line-height:1.25}',
      '.jor-passo-ld{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.jor-passo-ld .jor-avatar{width:32px;height:32px;flex:0 0 32px;font-size:12px}',
      '.jor-prazo{display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;margin:12px 0 0;padding:8px 12px;border-radius:10px;background:var(--n-sf2);font-size:13px;color:var(--n-tx2)}',
      '.jor-prazo-d{font-weight:600;color:var(--n-tx)}',
      '.jor-prazo-ac{margin-left:auto}',
      '.jor-prazo-av{flex:1 1 100%;display:flex;flex-wrap:wrap;gap:4px 12px}',
      '.jor-prazo-av .jor-nota{margin:0}',
      '.jor-passo-corpo>.jor-bloco{margin-top:20px;padding-top:16px;border-top:1px solid var(--n-bd)}',
      '.jor-passo-corpo>.jor-bloco.jor-rec{margin-top:12px;padding-top:0;border-top:0}',
      '.jor-passo-corpo>.jor-bloco:first-child{margin-top:16px;padding-top:0;border-top:0}',
      '.jor-passo-corpo>.jor-aviso:first-child{margin-top:16px}',
      '.jor-pe{margin-top:24px}',
      '.jor-pe .jor-portao-barra{margin-top:0}',
      '.jor-pe .jor-nota{margin:8px 0 0}',
      '.jor-pe>.jor-erro{margin:0 0 8px}',
      '.jor-pergs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:16px}',
      '.jor-perg-c{padding:12px 16px 16px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf2)}',
      '.jor-perg-c .jor-perg{margin:0 0 10px}',
      '.jor-perg-c .jor-filtros{margin:0}',
      '.jor-mandar{margin-top:12px;padding:14px 16px;border:1px solid var(--n-bd);border-radius:12px}',
      '.jor-mandar-t{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}',
      '.jor-mandar-t b{font-size:15px;color:var(--io-titulo)}',
      '.jor-mandar .jor-vai{margin:10px 0 12px}',
      '.jor-mandar .jor-docs-ac{margin:0}',
      '.jor-aviso-ac{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;margin:12px 0 0}',
      '.jor-doc-add{grid-template-columns:minmax(0,1fr) auto}',
      '.jor-doc-add .jor-sel{width:100%}',
      // Rodada 3 (04/12/2026): documento numa linha (nome, situação e Anexar), fotos em grade, lista ao cliente e contrato recolhidos.
      '.jor-doc.jor-dl{grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;padding:8px 8px 8px 14px;min-height:60px}',
      '.jor-doc.jor-dl.tem{grid-template-columns:minmax(0,1fr) minmax(0,320px)}',
      '.jor-dl-info{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 10px;min-width:0}',
      '.jor-dl-info .jor-doc-est{display:inline-flex}',
      '.jor-anexo-bts.um{padding:0;border:0;background:none}',
      '.jor-anexo-um{flex:0 0 auto;min-width:104px;padding:6px 18px;color:var(--io-azul-tx);border-color:var(--io-azul-tx)}',
      '.jor-fotos-g{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}',
      '.jor-doc.jor-ft{display:flex;flex-direction:column;align-items:stretch;justify-content:space-between;gap:8px;min-height:0;padding:10px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jor-doc.jor-ft:is(.jor-fx-ob,.jor-fx-op){border-color:transparent}',
      '.jor-ft .jor-anexo-um{width:100%;min-width:0;padding:6px 8px}',
      '.jor-ft .jor-anexo-leg{display:none}',
      '.jor-ft .jor-anexo-ok{padding:4px;gap:4px}',
      '.jor-ft .jor-anexo-acoes{margin-left:0;flex-wrap:wrap}',
      '.jor-ft .jor-anexo-trocar{padding:0 8px}',
      '.jor-mandar-rec{padding:0;overflow:hidden}',
      '.jor-mandar-bt{display:flex;align-items:center;gap:10px;width:100%;min-height:56px;padding:8px 14px;border:0;background:none;color:var(--n-tx);font:inherit;text-align:left;cursor:pointer;touch-action:manipulation}',
      '.jor-mandar-bt:hover{background:var(--n-sf2)}',
      '.jor-mandar-bt:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:-2px}',
      '.jor-mandar-tx{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.jor-mandar-tx b{font-size:14px;font-weight:700;line-height:1.3;color:var(--io-titulo)}',
      '.jor-mandar-res{font-size:13px;color:var(--n-tx2)}',
      '.jor-mandar-ab{flex:0 0 10px;width:10px;height:10px;margin:0 4px -2px 0;border-right:2px solid var(--io-azul-tx);border-bottom:2px solid var(--io-azul-tx);transform:translateY(-3px) rotate(45deg);transition:transform .15s}',
      '.jor-mandar-bt[aria-expanded="true"] .jor-mandar-ab{transform:translateY(2px) rotate(-135deg)}',
      '@media (prefers-reduced-motion:reduce){.jor-mandar-ab{transition:none}}',
      '.jor-mandar-c{padding:0 16px 14px;border-top:1px solid var(--n-bd)}',
      '.jor-mandar-q{margin:12px 0 0;font-size:13px;line-height:1.45;color:var(--n-tx2)}',
      // Os dados do cliente no bloco do contrato: recolhidos, com o nome e o endereço na linha (05/12/2026).
      '.jor-cad{margin:0 0 12px;border:1px solid var(--n-bd);border-radius:12px;overflow:hidden;background:var(--n-sf)}',
      '.jor-cad.falta{border-color:var(--io-er-bd)}',
      '.jor-cad-bt{display:flex;align-items:center;gap:10px;width:100%;min-height:56px;padding:10px 14px;border:0;background:none;color:var(--n-tx);font:inherit;text-align:left;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}',
      '.jor-cad-bt:hover{background:var(--n-sf2)}',
      '.jor-cad-bt:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:-2px}',
      '.jor-cad-tx{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.jor-cad-l{display:flex;flex-wrap:wrap;align-items:center;gap:2px 10px}',
      '.jor-cad-l b{font-size:14px;font-weight:700;line-height:1.3;color:var(--io-titulo)}',
      '.jor-cad-st{font-size:13px;font-weight:600;color:var(--io-er-tx)}',
      '.jor-cad-val{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:13px;line-height:1.4;color:var(--n-tx2);overflow-wrap:anywhere}',
      '.jor-cad-bt[aria-expanded="true"] .jor-mandar-ab{transform:translateY(2px) rotate(-135deg)}',
      '.jor-cad-c{padding:0 14px 14px;border-top:1px solid var(--n-bd)}',
      '.jor-cad-c[hidden]{display:none}',
      '.jor-cad-q{margin:12px 0 4px;font-size:13px;line-height:1.45;color:var(--n-tx2)}',
      '.jor-pap-esp{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 12px;margin-top:12px;padding:10px 14px;border:1px dashed var(--n-bd2);border-radius:12px;background:var(--n-sf2)}',
      '.jor-pap-esp-t{margin:0;font-size:14px;font-weight:600;line-height:1.4;color:var(--n-tx2)}',
      '.jor-pap-esp-ac{display:flex;flex-wrap:wrap;align-items:center;gap:0 4px;margin:-6px -8px -8px}',
      '.jor-doc-add{grid-template-columns:minmax(0,1fr) auto}',
      '.jor-conf-g{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start}',
      '.jor-conf-c{min-width:0;display:flex;flex-direction:column;gap:10px}',
      '.jor-conf-ct{font-size:13px;font-weight:700;color:var(--n-tx2)}',
      '.jor-conf.compacto{padding:0;border:0}',
      '.jor-conf.compacto .jor-din-acoes{margin-top:0;display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.jor-conf.compacto>.jor-nota{margin:8px 0 0}',
      '.jor-rc-v .jor-in{margin:0}',
      '.jor-rc-v .jor-btn-link{margin-top:6px}',
      '.jor-vdcx{color:var(--n-tx)}',
      '.jor-vdcx *{box-sizing:border-box}',
      '.jor-vdcx .vdc-lst-bt{display:none}',
      '.jor-vdcx .vdc-acoes{display:flex;flex-wrap:wrap;gap:8px}',
      '.jor-vdcx .vdc-tre>.vdc-sec-t{display:none}',
      '.jor-vdcx .vdc-tre .vdc-btn{width:auto}',
      '.jor-vdcx .vdc-acoes .vdc-btn{width:auto;flex:0 0 auto}',
      '.jor-vdcx .vdc-acoes .vdc-btn-pri{background:var(--n-sf);border-color:var(--n-bd2);color:var(--n-tx)}',
      '.jor-vdcx .vdc-acoes .vdc-btn-pri:hover:not(:disabled){background:var(--n-sf3);border-color:var(--n-bd2)}',
      '.jor-res-g{margin-top:0;gap:28px 32px}',
      '.jor-res-col{min-width:0;display:flex;flex-direction:column;gap:28px}',
      '.jor-and{list-style:none;margin:0;padding:0;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jor-and-l{display:flex;align-items:flex-start;gap:10px;padding:10px 8px 10px 12px;border-top:1px solid var(--n-bd)}',
      '.jor-and-l:first-child{border-top:0}',
      '.jor-and-tx{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px;padding-top:2px}',
      '.jor-and-tx b{font-size:14px;font-weight:600;color:var(--io-titulo)}',
      '.jor-and-l.travado .jor-and-tx b{color:var(--n-tx3)}',
      '.jor-and-s{font-size:13px;color:var(--n-tx2)}',
      '.jor-and-s.av{color:var(--io-ambar-tx)}',
      '.jor-and-s a,a.jor-rdocs-ab{color:var(--io-azul-tx);font-weight:600;text-underline-offset:2px}',
      '.jor-and-l .jor-btn-link{flex:0 0 auto}',
      '.jor-rdocs{list-style:none;margin:0;padding:0;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jor-rdocs li{display:flex;align-items:center;gap:10px;padding:6px 8px 6px 12px;border-top:1px solid var(--n-bd)}',
      '.jor-rdocs li:first-child{border-top:0}',
      '.jor-rdocs-t{flex:1 1 auto;min-width:0;display:flex;flex-direction:column}',
      '.jor-rdocs-t b{font-size:14px;font-weight:600;color:var(--n-tx)}',
      '.jor-rdocs-t small{font-size:12px;color:var(--n-tx2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      'a.jor-rdocs-ab{flex:0 0 auto;display:inline-flex;align-items:center;min-height:40px;padding:0 8px;font-size:13px;border-radius:8px}',
      'a.jor-rdocs-ab:hover{background:var(--n-sf3)}',
      '.jor-grp-t .jor-btn-link{margin-left:auto}',
      '#jor-s-ligacoes{margin-top:16px}',
      '.jor-libera-forcar{justify-content:flex-start;text-align:left}',
      '@media (max-width:760px){',
      '.jor-doc.jor-dl:not(.tem){grid-template-columns:minmax(0,1fr) auto}',
      '.jor-doc.jor-dl.tem{grid-template-columns:minmax(0,1fr);padding:8px 8px 8px 12px}',
      '.jor-fotos-g{grid-template-columns:repeat(2,minmax(0,1fr))}',
      '.jor-pe-falta .jor-pe-at{min-height:44px}',
      '.jor-pap-esp-ac .jor-btn{min-height:44px}',
      '.jor-pergs{gap:0;margin-top:12px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf2);overflow:hidden}',
      '.jor-perg-c{padding:12px 14px;border:0;border-radius:0;background:none}',
      '.jor-perg-c+.jor-perg-c{border-top:1px solid var(--n-bd)}',
      '.jor-vf-l{padding:8px 0}',
      '.jor-doc.jor-dl{min-height:56px;padding:6px 6px 6px 12px}',
      '.jor-doc.jor-ft{padding:8px}',
      '.jor-painel{padding:16px}',
      '.jor-pergs,.jor-conf-g{grid-template-columns:minmax(0,1fr)}',
      '.jor-passo-tt h3,.jor-obra-cab h2{font-size:20px}',
      '.jor-ab{padding:6px 12px 6px 6px}',
      '.jor-ab.num:not(.sel):not(.ob) .jor-ab-t{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
      '.jor-ab.num:not(.sel):not(.ob){padding:6px 10px}',
      '.jor-prazo-ac{margin-left:0}',
      '.jor-and-l .jor-btn-link,a.jor-rdocs-ab,.jor-grp-t .jor-btn-link{min-height:44px}',
      '.jor-pagina .jor-btn-link,.jor-pagina .jor-btn-disc,.jor-pagina .jor-chip,.jor-pagina .jor-fc-ed,.jor-dlg .jor-btn-link{min-height:44px}',
      '}',
      // A lista de clientes (19/11/2026): título com "?", abas, uma barra de filtros, tabela no computador e cartão no celular. Cor só por token.
      '.jor-lt-topo{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 16px;margin:0 0 8px}',
      '.jor-lt-tit{display:flex;align-items:center;gap:8px}',
      '.jor-lt-tit h2{font-size:20px;font-weight:700;line-height:1.2}',
      '.jor-lt-q{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border-radius:50%;border:1px solid var(--n-bd2);background:var(--n-sf);color:var(--n-tx2);font:inherit;font-size:13px;font-weight:700;cursor:pointer;position:relative}',
      '.jor-lt-q::after{content:"";position:absolute;inset:-8px}',
      '.jor-lt-q:hover,.jor-lt-q[aria-expanded=true]{background:var(--n-sf3);color:var(--n-tx)}',
      '.jor-lt-nav{display:flex;flex-wrap:wrap;gap:8px}',
      '.jor-lt-navb{min-height:40px;padding:6px 14px 6px 12px;font-size:14px;color:var(--n-tx)}',
      '.jor-lt-navb svg{color:var(--n-tx2);flex:0 0 auto}',
      '.jor-lt-ajuda{max-width:640px;margin:0 0 12px;padding:10px 14px;border:1px solid var(--n-bd);border-radius:10px;background:var(--n-sf2);color:var(--n-tx2);font-size:13px}',
      '.jor-lt-ajuda p{margin:0}',
      '.jor-lt-ajuda p+p{margin-top:6px}',
      '.jor-lt-abas{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;margin:0 0 16px;border-bottom:1px solid var(--n-bd)}',
      '.jor-lt-abas::-webkit-scrollbar{display:none}',
      '.jor-lt-aba{flex:0 0 auto;display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 12px;margin-bottom:-1px;border:0;border-bottom:3px solid transparent;background:transparent;color:var(--n-tx2);font:inherit;font-size:14px;font-weight:600;cursor:pointer;white-space:nowrap}',
      '.jor-lt-aba:hover{color:var(--n-tx)}',
      '.jor-lt-aba.on{color:var(--io-titulo);font-weight:700;border-bottom-color:var(--io-amarelo)}',
      '.jor-lt-ct{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:20px;padding:0 6px;border-radius:999px;background:var(--n-sf3);color:var(--n-tx2);font-size:12px;font-weight:700}',
      '.jor-lt-aba.on .jor-lt-ct{background:var(--io-amarelo);color:var(--io-tinta)}',
      '.jor-lt-ct.er{background:var(--io-er-sf);color:var(--io-er-tx)}',
      '.jor-lt-fil{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:0 0 12px}',
      '.jor-lt-seg{display:inline-flex;gap:2px;padding:3px;border:1px solid var(--n-bd2);border-radius:12px;background:var(--n-sf)}',
      '.jor-lt-segb{display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:0 12px;border:0;border-radius:9px;background:transparent;color:var(--n-tx2);font:inherit;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}',
      '.jor-lt-segb:hover:not(.on){background:var(--n-sf3);color:var(--n-tx)}',
      '.jor-lt-segb.on{background:var(--io-marcado);color:var(--n-inv)}',
      '.jor-lt-segb.on .jor-lt-ct{background:var(--n-sf);color:var(--io-titulo)}',
      '.jor-lt-segb.on .jor-lt-ct.er{background:var(--io-er-sf);color:var(--io-er-tx)}',
      '.jor-lt-sel{min-height:40px}',
      '.jor-lt-busca{width:280px;margin-left:auto}',
      '.jor-lt-aba:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:-2px;border-radius:8px 8px 0 0}',
      '.jor-lt-segb:focus-visible,.jor-lt-q:focus-visible,.jor-lt-din:focus-visible,.jor-lt-mais:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jor-lt-wrap{border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jor-lt-tab{width:100%;border-collapse:separate;border-spacing:0;font-size:14px;color:var(--n-tx);font-variant-numeric:tabular-nums}',
      '.jor-lt-tab th{padding:10px 12px;background:var(--n-sf2);color:var(--n-tx2);font-size:12px;font-weight:600;text-align:left;white-space:nowrap;border-bottom:1px solid var(--n-bd)}',
      '.jor-lt-tab th:first-child{border-top-left-radius:11px}',
      '.jor-lt-tab th:last-child{border-top-right-radius:11px}',
      '.jor-lt-tab td{padding:12px;border-bottom:1px solid var(--n-bd);vertical-align:middle;text-align:left;color:var(--n-tx);font-size:14px;font-weight:400;background:transparent}',
      '.jor-lt-tab tbody tr:last-child td{border-bottom:0}',
      '.jor-lt-tab tbody tr:last-child td:first-child{border-bottom-left-radius:11px}',
      '.jor-lt-tab tbody tr:last-child td:last-child{border-bottom-right-radius:11px}',
      '.jor-lt-linha.abre{cursor:pointer}',
      '.jor-lt button{touch-action:manipulation;-webkit-tap-highlight-color:transparent}',
      '.jor-lt-linha:hover td{background:var(--n-sf2)}',
      '.jor-lt-n{width:84px}',
      '.jor-lt-dt{width:76px;white-space:nowrap;color:var(--n-tx2)}',
      'td.jor-lt-dt{color:var(--n-tx2)}',
      '.jor-lt-and{width:250px}',
      '.jor-lt-pz{width:200px}',
      '.jor-lt-din{width:190px}',
      'th.jor-lt-ac,td.jor-lt-ac{width:1%;white-space:nowrap}',
      '.jor-lt-meta{display:none}',
      '.jor-lt-cod{display:inline-block;font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-size:13px;font-weight:600;color:var(--io-titulo);background:var(--n-sf3);border-radius:6px;padding:2px 8px;white-space:nowrap}',
      '.jor-lt-cod.vazio{font-family:inherit;font-weight:500;font-size:12px;color:var(--n-tx3);background:transparent;padding:2px 0}',
      '.jor-lt-cod.pend{font-family:inherit;font-size:12px;background:var(--io-av-sf);color:var(--io-ambar-tx)}',
      '.jor-lt-nome{display:block;font-size:14px;font-weight:600;color:var(--io-titulo);line-height:1.35}',
      '.jor-lt-sub{display:block;font-size:12px;color:var(--n-tx2);margin-top:2px}',
      '.jor-lt-andw{display:flex;align-items:center;gap:10px}',
      '.jor-lt-av{flex:0 0 28px;width:28px;height:28px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;background:var(--io-azul-sf);color:var(--io-titulo);font-size:11px;font-weight:700}',
      '.jor-lt-av.vazio{background:transparent}',
      '.jor-lt-andt{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:6px}',
      '.jor-lt-fase{font-size:13px;font-weight:600;color:var(--n-tx);line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.jor-lt-fase.apagada{font-weight:500;color:var(--n-tx3)}',
      '.jor-lt-trena{position:relative;display:block;height:8px;max-width:180px;border-radius:4px;background:var(--n-sf3);overflow:hidden}',
      '.jor-lt-trena i{position:absolute;top:0;bottom:0;left:0;background:var(--io-amarelo)}',
      '.jor-lt-trena i.jor-lt-vez{opacity:.4}',
      '.jor-lt-trena::after{content:"";position:absolute;inset:0;pointer-events:none;opacity:var(--io-trena-marca,.5);background:repeating-linear-gradient(90deg,transparent 0,transparent calc(100% / 9 - 1px),var(--io-tinta) calc(100% / 9 - 1px),var(--io-tinta) calc(100% / 9))}',
      '.jor-lt-pzw{display:flex;flex-direction:column;gap:2px;min-width:0}',
      '.jor-lt-pzp{font-size:13px;font-weight:600;color:var(--n-tx);display:inline-flex;align-items:center;gap:6px}',
      '.jor-lt-pzp::before{content:"";flex:0 0 8px;width:8px;height:8px;border-radius:50%;background:var(--n-bd2)}',
      '.jor-lt-pzd{font-size:12px;color:var(--n-tx2);padding-left:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:220px}',
      '.jor-lt-pzw.no_prazo .jor-lt-pzp::before{background:var(--io-ok-tx)}',
      '.jor-lt-pzw.vence_hoje .jor-lt-pzp{color:var(--io-ambar-tx)}',
      '.jor-lt-pzw.vence_hoje .jor-lt-pzp::before{background:var(--io-av-tx)}',
      '.jor-lt-pzw.atrasada .jor-lt-pzp,.jor-lt-pzw.travada .jor-lt-pzp,.jor-lt-pzw.travada .jor-lt-pzd{color:var(--io-er-tx)}',
      '.jor-lt-pzw.atrasada .jor-lt-pzp::before,.jor-lt-pzw.travada .jor-lt-pzp::before{background:var(--io-er-tx)}',
      '.jor-lt-pzw.esperando .jor-lt-pzp::before{background:var(--io-azul-tx)}',
      '.jor-lt-pzw.sem_prazo .jor-lt-pzp,.jor-lt-pzw.cancelada .jor-lt-pzp{font-weight:500;color:var(--n-tx2)}',
      'button.jor-lt-din{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:auto;min-height:40px;margin:-4px -8px;padding:4px 8px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:help}',
      'button.jor-lt-din:hover{background:var(--n-sf3)}',
      '.jor-lt-dinp{display:inline-flex;align-items:baseline;gap:6px;white-space:nowrap}',
      '.jor-lt-dink{font-size:12px;color:var(--n-tx2)}',
      '.jor-lt-dinp b{font-size:14px;font-weight:600;color:var(--n-tx)}',
      '.jor-lt-dinp b.neg,.jor-lt-popl b.neg{color:var(--io-er-tx)}',
      '.jor-lt-dind{font-size:12px;color:var(--n-tx2);white-space:nowrap}',
      '.jor-lt-dinx{font-size:13px;color:var(--n-tx2)}',
      '.jor-lt-pop{display:none;position:absolute;z-index:25;top:calc(100% + 6px);right:0;min-width:220px;padding:8px 12px;border:1px solid var(--io-borda-campo);border-radius:10px;background:var(--n-sf);box-shadow:var(--sombra);cursor:default}',
      'button.jor-lt-din:hover .jor-lt-pop,button.jor-lt-din:focus .jor-lt-pop{display:block}',
      '.jor-lt-popl{display:flex;justify-content:space-between;gap:16px;padding:3px 0;font-size:13px;color:var(--n-tx2);white-space:nowrap}',
      '.jor-lt-popl b{font-weight:600;color:var(--n-tx)}',
      '.jor-lt-popl.tot{margin-top:4px;padding-top:7px;border-top:1px solid var(--n-bd)}',
      '.jor-lt-abrir{min-height:36px;padding:4px 14px;font-size:13px}',
      '.jor-lt-mais{width:36px;min-height:36px;padding:0;border-color:transparent;background:transparent;color:var(--n-tx2)}',
      '.jor-lt-mais:hover:not(:disabled),.jor-lt-mais[aria-expanded=true]{background:var(--n-sf3);color:var(--n-tx)}',
      '.jor-lt-vazio td{padding:32px 12px;text-align:center;color:var(--n-tx2)}',
      '@media (max-width:1100px){.jor-lt-dt{display:none}.jor-lt-and{width:210px}}',
      '@media (max-width:860px){',
      '.jor-lt-busca{width:100%;margin-left:0;order:-1;font-size:16px;min-height:44px}',
      '.jor-lt-sel{flex:1 1 auto;min-height:44px;font-size:16px}',
      '.jor-lt-segb{min-height:38px}',
      '.jor-lt-topo{gap:12px}',
      '.jor-lt-nav{display:grid;grid-template-columns:repeat(auto-fit,minmax(0,1fr));gap:8px;width:100%}',
      '.jor-lt-navb{flex-direction:column;gap:4px;min-height:56px;padding:6px 4px;font-size:12px}',
      '.jor-lt-seg{display:flex;width:100%}',
      '.jor-lt-segb{flex:1 1 0;justify-content:center;padding:0 8px}',
      '.jor-lt-aba{padding:0 10px}',
      '.jor-lt-wrap{border:0;background:transparent}',
      '.jor-lt-tab thead{display:none}',
      '.jor-lt-tab,.jor-lt-tab tbody{display:block}',
      '.jor-lt-tab tbody{display:flex;flex-direction:column;gap:10px}',
      '.jor-lt-linha{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"cl ac" "and and" "pz din";gap:12px 12px;padding:14px 14px 14px 16px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jor-lt-linha:hover td{background:transparent}',
      '.jor-lt-tab td,.jor-lt-tab tbody tr:last-child td{display:block;width:auto;padding:0;border:0;border-radius:0}',
      '.jor-lt-tab td.jor-lt-n,.jor-lt-tab td.jor-lt-dt,.jor-lt-tab tbody tr:last-child td.jor-lt-n,.jor-lt-tab tbody tr:last-child td.jor-lt-dt{display:none}',
      'td.jor-lt-cl{grid-area:cl;align-self:center}',
      'td.jor-lt-ac{grid-area:ac;align-self:start}',
      'td.jor-lt-and{grid-area:and;padding:10px 0 0;border-top:1px solid var(--n-bd)}',
      'td.jor-lt-pz{grid-area:pz;grid-column:1 / -1}',
      '.com-din td.jor-lt-pz{grid-column:auto}',
      'td.jor-lt-din{grid-area:din;justify-self:end;text-align:right}',
      'button.jor-lt-din{align-items:flex-end;text-align:right;margin:-4px -8px -4px 0;min-height:44px}',
      '.jor-lt-pop{right:0}',
      '.jor-lt-trena{max-width:none}',
      '.jor-lt-pzd{max-width:none;white-space:normal}',
      '.jor-lt-abrir{min-height:44px;padding:4px 16px}',
      '.jor-lt-meta{display:flex;align-items:center;gap:8px;margin:0 0 4px;font-size:12px;color:var(--n-tx2)}',
      '.jor-lt-mais{width:44px;min-height:44px}',
      '.jor-lt-vazio{display:block;border:1px dashed var(--n-bd2);border-radius:12px}',
      '.jor-lt-vazio td{display:block}',
      '}',
      // Leitura por IA ampliada (19/11/2026): ficha com identidade e conta de luz, origem por documento, "Ler todos os documentos" e o destaque do que entrou.
      '.jor-fc.largo{grid-column:1/-1}',
      '.jor-fc.vazio .jor-fc-v>span{font-size:13px;font-weight:500;color:var(--n-tx2)}',
      '.jor-fc{transition:background-color .9s ease,border-color .9s ease}',
      '.jor-fc.jor-novo{background:var(--io-azul-sf);border-color:var(--io-azul-tx)}',
      '.jor-rc{transition:background-color .9s ease}',
      '.jor-rc.jor-novo{background:var(--io-azul-sf)}',
      '.jor-rc-org{flex:0 0 auto;margin-left:auto;align-self:center;font-size:12px;font-weight:600;color:var(--io-azul-tx);white-space:nowrap}',
      '.jor-rc-org.mao{font-weight:500;color:var(--n-tx3)}',
      '.jor-sel.jor-in{width:100%}',
      '.jor-fc>.jor-email-cmp{flex:0 0 auto}',
      '.jor-grp-org{font-size:12px;font-weight:600;color:var(--io-azul-tx)}',
      '.jor-doc-est .st-opc{color:var(--io-av-tx)}',
      '@media (prefers-reduced-motion:reduce){.jor-fc,.jor-rc{transition:none}}',
      // O que falta (19/11/2026): vermelho = a api exige para concluir (itensDaEtapa); amarelo = falta, mas não trava. Feito não pinta.
      // O contorno é um outline por dentro (não mexe no tamanho); campo de digitar usa a borda, porque o outline dele é o do foco.
      '.jor-fx-ob{--fx-bd:var(--io-er);--fx-sf:var(--io-er-sf);--fx-tx:var(--io-er-tx)}',
      // O fundo do amarelo vai pela metade: o opcional não pode pesar mais que o obrigatório.
      '.jor-fx-op{--fx-bd:var(--io-amarelo-forte);--fx-sf:color-mix(in srgb,var(--io-amarelo-sf) 50%,var(--n-sf));--fx-tx:var(--io-av-tx)}',
      ':is(.jor-fx-ob,.jor-fx-op):is(.jor-fx-ob,.jor-fx-op):not(input,select,textarea){outline:2px solid var(--fx-bd);outline-offset:-2px;background-color:var(--fx-sf)}',
      ':is(input,select,textarea):is(.jor-fx-ob,.jor-fx-op):is(.jor-fx-ob,.jor-fx-op){border-color:var(--fx-bd);box-shadow:inset 0 0 0 1px var(--fx-bd);background-color:var(--fx-sf)}',
      ':is(.jor-docs-l,.jor-resumo)>:is(.jor-fx-ob,.jor-fx-op){margin:4px;border-radius:10px;border-top-color:transparent}',
      ':is(.jor-docs-l,.jor-resumo)>:is(.jor-fx-ob,.jor-fx-op)+*{border-top-color:transparent}',
      '.jor-anexo:is(.jor-fx-ob,.jor-fx-op),.jor-ob-linha:is(.jor-fx-ob,.jor-fx-op){margin:4px 0;padding:8px 12px;border-radius:10px;border-top-color:transparent}',
      '.jor-fc:is(.jor-fx-ob,.jor-fx-op) .jor-fc-v>span,.jor-rc:is(.jor-fx-ob,.jor-fx-op) .jor-rc-v.vazio{color:var(--fx-tx);font-weight:600}',
      '.jor-rc-v.vazio.fo{color:var(--io-er-tx);font-weight:600}',
      '.jor-rc-v.vazio.fp{color:var(--io-av-tx);font-weight:600}',
      '.jor-etq-fo{background:var(--n-sf);color:var(--io-er-tx);box-shadow:inset 0 0 0 1px var(--io-er-bd)}',
      '.jor-etq-fp{background:var(--n-sf);color:var(--io-av-tx);box-shadow:inset 0 0 0 1px var(--io-ambar-bd)}',
      // Homologação lida do Trello (20/11/2026): espelho só de leitura. Tokens só (--n-*, --io-*).
      '.jor-hom-fonte{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 16px;padding:12px 16px;border-radius:10px;background:var(--n-sf2);border:1px solid var(--n-bd)}',
      '.jor-hom-fonte-tx{flex:1 1 220px;min-width:0}',
      '.jor-hom-fonte p{margin:0}',
      '.jor-hom-fonte .jor-nota{margin-top:2px}',
      '.jor-hom-quando{font-size:14px;font-weight:600;color:var(--n-tx);overflow-wrap:anywhere}',
      '.jor-hom-quando.jor-hom-falha{color:var(--io-av-tx)}',
      '.jor-hom-fonte .jor-btn{min-height:44px}',
      '.jor-hom-it{position:relative}',
      '.jor-hom-it-tx{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}',
      '.jor-hom-it .jor-etq{margin-left:auto;flex:0 0 auto}',
      '.jor-hom-it:is(.jor-fx-ob,.jor-fx-op){margin:4px 0;padding:8px 12px;border-radius:10px;border-top-color:transparent}',
      '.jor-hom-sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
      '.jor-hom-docs{display:flex;flex-direction:column;gap:8px}',
      '.jor-hom-mao{align-self:flex-start;min-height:44px}',
      '.jor-hom-doc{min-width:0;border:1px solid var(--n-bd);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}',
      '.jor-hom-doc-topo{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px;font-weight:600;color:var(--n-tx)}',
      '.jor-hom-doc .jor-nota{margin:0}',
      '.jor-hom-campos{grid-template-columns:repeat(2,minmax(0,1fr))}',
      '.jor-hom-doc .jor-anexo-leg b{white-space:normal;overflow-wrap:anywhere}',
      '.jor-hom-doc .jor-auto{align-self:flex-start;margin:2px 0 0;padding:0 8px}',
      '.jor-hom-docs+.jor-din-acoes{margin-top:16px}',
      '.jor-est.fo{color:var(--io-er-tx);font-weight:600}',
      '.jor-est.fp{color:var(--io-av-tx);font-weight:600}',
      // O ponto da pendência no número do passo (na barra e no Andamento).
      '.jor-ab-mk{position:relative}',
      // O ponto fica -3px dentro do número e a barra (overflow-x:auto corta o que passa) tem folga de 8px à direita: nada é cortado no celular.
      // O amarelo leva um aro âmbar por dentro: sem ele, some em cima do número amarelo do passo da vez.
      '.jor-ab-pd{--pd-aro:var(--n-sf);position:absolute;top:-3px;right:-3px;width:11px;height:11px;border-radius:50%;box-shadow:0 0 0 2px var(--pd-aro)}',
      '.jor-ab.sel .jor-ab-pd{--pd-aro:var(--io-marcado)}',
      '.jor-ab-pd.ob{background:var(--io-er)}',
      '.jor-ab-pd.op{background:var(--io-amarelo);box-shadow:inset 0 0 0 2px var(--io-av-tx),0 0 0 2px var(--pd-aro)}',
      // O que falta para concluir, no pé do passo: uma etiqueta por item.
      '.jor-pe-falta{display:flex;flex-wrap:wrap;gap:6px;list-style:none;margin:8px 0 0;padding:0}',
      '.jor-pe-falta li{padding:3px 10px;border-radius:8px;background:var(--n-sf);color:var(--io-er-tx);box-shadow:inset 0 0 0 1.5px var(--io-er);font-size:13px;font-weight:600;line-height:1.4}',
      '.jor-pe-falta li.op{color:var(--io-av-tx);box-shadow:inset 0 0 0 1.5px var(--io-amarelo-forte)}',
      '.jor-pe-falta li.tx{padding:0;background:none;box-shadow:none;font-weight:600}',
      '.jor-pe-falta li.tx:not(:last-child)::after{content:";"}',
      '.jor-pe-falta li.at{padding:0;background:none;box-shadow:none}',
      '.jor-pe-at{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:6px 12px;border-radius:8px;border:0;background:var(--n-sf);color:var(--io-er-tx);box-shadow:inset 0 0 0 1.5px var(--io-er);font:inherit;font-size:13px;font-weight:600;line-height:1.3;cursor:pointer;text-align:left;text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:1px;transition:background-color .15s;touch-action:manipulation}',
      '.jor-pe-at:hover{background:var(--n-sf2)}',
      '.jor-pe-at:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jor-pe-seta{display:inline-block;font-size:17px;line-height:1;text-decoration:none}',
      // O que libera a próxima aba da obra (6, 7 e 8 não têm Concluir): uma linha, o que falta embaixo, e o Ir para quando liberou.
      '.jor-libera{display:flex;align-items:flex-start;gap:12px;margin:0 0 16px;padding:12px 14px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf2)}',
      '.jor-libera-ic{flex:0 0 28px;width:28px;height:28px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;background:var(--n-sf);color:var(--n-tx2);box-shadow:inset 0 0 0 1.5px var(--n-bd2)}',
      '.jor-libera.ok .jor-libera-ic{background:var(--io-ok);color:var(--n-inv);box-shadow:none}',
      '.jor-libera-tx{flex:1 1 auto;min-width:0}',
      '.jor-libera-f{margin:3px 0 0;font-size:14px;font-weight:600;line-height:1.45;color:var(--n-tx)}',
      '.jor-libera>.jor-btn{flex:0 0 auto;align-self:center}',
      '.jor-libera-forcar{margin-top:8px;padding:4px 0;border:0;min-height:32px;color:var(--n-tx3);text-decoration:underline;text-underline-offset:3px}',
      '.jor-libera-mot{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:600;color:var(--n-tx2)}',
      '.jor-termo-chk{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;color:var(--n-tx);cursor:pointer}',
      '.jor-libera-tx{overflow-wrap:anywhere}',
      '.jor-libera-tx .jor-libera-mo{font-weight:400}',
      '.jor-dlg-termo>div{max-height:90vh;max-height:90dvh}',
      '.jor-dlg-termo .jor-dlg-bt{position:sticky;bottom:0;margin-top:auto;padding-top:10px;background:var(--n-sf)}',
      '.jor-dlg-termo .jor-termo-chk{min-height:44px}',
      '.jor-dlg-termo .jor-termo-chk input{width:20px;height:20px;flex:0 0 auto;accent-color:var(--io-marcado)}',
      '@media (max-width:760px){.jor-dlg-termo .jor-btn{min-height:44px}}',
      // Anexador (05/12/2026): o bloco "Anexar arquivos", no topo da página do cliente.
      '.jor-anx{margin-top:12px;padding:14px 16px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jor-anx-topo{margin:12px 0}',
      '.jor-anx-cab{display:flex;flex-wrap:nowrap;align-items:center;gap:8px 12px;min-height:44px}',
      '.jor-anx-tx{flex:1 1 auto;min-width:0}',
      '.jor-anx-vh{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}',
      '.jor-anx-esc{flex:0 0 auto;min-height:44px}',
      '.jor-anx-esc svg{width:16px;height:16px;flex:0 0 auto}',
      '.jor-anx-selo{flex:0 0 auto}',
      '@media (min-width:761px){.jor-anx-tx{flex:0 1 auto}.jor-anx-topo .jor-anx-solta{flex:1 1 160px}}',
      '.jor-anx-pe.calmo{position:static;box-shadow:none;border-top:0;background:transparent}',
      '.jor-anx-sim.on{background:var(--io-marcado);border-color:var(--io-marcado);color:var(--n-inv)}',
      '.jor-anx-sim.on:hover:not(:disabled){background:var(--io-marcado-h,var(--io-marcado))}',
      '.jor-anx-sim.andando i{flex:0 0 14px;width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:jor-gira .8s linear infinite}',
      '.jor-anx-cxr{display:none}',
      '.jor-anx-cxr.sempre{display:flex;align-items:center;gap:12px;margin-top:12px;padding:10px 12px;border:1px solid var(--n-bd);border-radius:10px;background:var(--n-sf)}',
      '.jor-anx-cxg.fora{display:none}',
      '.jor-anx-topo .jor-anx-t{white-space:nowrap}',
      '@media (max-width:440px){.jor-anx-t2{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}}',
      '.jor-anx-cxr-t{flex:1 1 auto;min-width:0;margin:0;line-height:1.45}',
      '.jor-anx-cxr-t b{display:block;font-size:15px;font-weight:600;color:var(--io-titulo);font-variant-numeric:tabular-nums}',
      '.jor-anx-cxr-t span{display:block;font-size:13px;color:var(--n-tx2);font-variant-numeric:tabular-nums}',
      '.jor-anx-cxr .jor-anx-cxed{flex:0 0 auto;min-height:44px;padding:4px 14px}',
      '.jor-anx-dc{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:8px}',
      '.jor-anx-dc li{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 12px;padding:10px 12px;border:1px solid var(--io-ambar-bd);border-radius:10px;background:var(--n-sf)}',
      '.jor-anx-dc li>div{min-width:0}',
      '.jor-anx-dc b{display:block;font-size:14px;font-weight:600;line-height:1.4;color:var(--io-titulo)}',
      '.jor-anx-dc span{display:block;font-size:13px;line-height:1.4;color:var(--n-tx2);font-variant-numeric:tabular-nums}',
      '.jor-anx-dc .jor-btn{min-height:44px}',
      '.jor-anx-dc .jor-anx-dcm{margin-top:4px;color:var(--io-ambar-tx);font-weight:500}',
      '.jor-anx-selo{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:6px 14px;border:1px solid var(--io-ambar-bd);border-radius:999px;background:var(--io-av-sf);color:var(--io-ambar-tx);font:inherit;font-size:14px;font-weight:600;cursor:pointer;font-variant-numeric:tabular-nums;touch-action:manipulation}',
      '.jor-anx-selo svg{width:16px;height:16px;flex:0 0 auto;transition:transform .15s ease-out}',
      '.jor-anx-selo[aria-expanded="true"] svg{transform:rotate(180deg)}',
      '.jor-anx-selo:hover{border-color:var(--io-ambar-tx)}',
      '.jor-anx-selo:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '@media (prefers-reduced-motion:reduce){.jor-anx-selo svg{transition:none}}',
      '@media (max-width:760px){.jor-anx-topo{padding:6px 12px}.jor-anx-topo.tem-lista{padding-bottom:10px}.jor-anx-topo .jor-anx-t{line-height:1.2}.jor-anx-topo .jor-anx-cab{gap:8px}.jor-anx-topo .jor-anx-cab .jor-anx-aj{display:none}.jor-anx-selo{padding:6px 10px;gap:6px;font-size:13px}.jor-anx-topo .jor-anx-esc{padding:8px 12px;gap:6px}.jor-anx-topo .jor-anx-pe{margin:12px -12px -10px;padding:10px 12px}.jor-anx-topo .jor-anx-pe.calmo{margin:12px 0 0;padding:0}.jor-anx-cx.resumido .jor-anx-cxg{display:none}.jor-anx-cx.resumido .jor-anx-cxr{display:flex;align-items:center;gap:12px;margin-top:12px;padding:10px 12px;border:1px solid var(--n-bd);border-radius:10px;background:var(--n-sf)}.jor-anx-dc li .jor-btn{flex:1 1 100%}}',
      '.jor-anx-q{margin:0;font-size:14px;font-weight:600;line-height:1.45;color:var(--n-tx)}',
      '.jor-anx-qb{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:6px}',
      '.jor-anx-qb .jor-btn{min-height:44px}',
      '.jor-anx-sim{touch-action:manipulation;border:2px solid var(--io-marcado);color:var(--io-titulo);padding:8px 16px 8px 12px}',
      '.jor-anx-sim svg{width:18px;height:18px;flex:0 0 auto}',
      '.jor-anx-sim:hover:not(:disabled){background:var(--n-sf3)}',
      '.jor-anx-qb .jor-btn-link.jor-anx-outro{min-height:44px;padding:4px 16px}',
      '.jor-anx-vai{display:flex;align-items:flex-start;gap:8px;margin:0;font-size:14px;font-weight:600;line-height:1.45;color:var(--io-ok-fg)}',
      '.jor-anx-vai svg{flex:0 0 18px;width:18px;height:18px;margin-top:1px}',
      '.jor-anx-tp .jor-btn-link.jor-anx-outro{align-self:flex-start;min-height:44px;padding:4px 16px;font-weight:500}',
      '.jor-anx-ir{align-self:flex-start;min-height:44px;margin-top:4px}',
      '.jor-anx-and{display:flex;align-items:center;gap:10px;margin:0;min-height:44px;font-size:14px;font-weight:600;color:var(--io-azul-tx)}',
      '.jor-anx-and i,.jor-anx-cxb .andando i{flex:0 0 14px;width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:jor-gira .8s linear infinite}',
      '@media (prefers-reduced-motion:reduce){.jor-anx-and i,.jor-anx-cxb .andando i{animation:none}}',
      '.jor-anx-cx{grid-column:1/-1;margin-top:2px;padding:14px;border:1px solid var(--n-bd);border-radius:10px;background:var(--n-sf2)}',
      '.jor-anx-cxt{margin:0;font-size:15px;font-weight:600;line-height:1.35;color:var(--io-titulo)}',
      '.jor-anx-cxa{margin:2px 0 0;font-size:13px;line-height:1.45;color:var(--n-tx2)}',
      '.jor-anx-cxm{display:grid;gap:2px;margin-top:10px}',
      '.jor-anx-cxs{display:grid;gap:2px;margin-top:8px;padding:4px 10px;border:1px solid var(--n-bd);border-radius:10px;background:var(--n-sf)}',
      '.jor-anx-cxs.falta{border:2px solid var(--io-ambar-tx)}',
      '.jor-anx-op{display:flex;align-items:flex-start;gap:10px;min-height:44px;padding:8px 0;cursor:pointer;font-size:14px;line-height:1.4;color:var(--n-tx)}',
      '.jor-anx-op input{width:20px;height:20px;flex:0 0 auto;margin:0;accent-color:var(--io-marcado)}',
      '.jor-anx-op input:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jor-anx-op b{display:block;font-weight:600}',
      '.jor-anx-op small{display:block;margin-top:2px;font-size:12px;color:var(--n-tx2)}',
      '.jor-anx-cxg{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin-top:12px}',
      '.jor-anx-cxw{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.jor-anx-cxc{font-size:12px;font-weight:600;color:var(--n-tx2)}',
      '.jor-anx-cxw .jor-sel,.jor-anx-cxw .jor-in{width:100%;min-width:0;min-height:44px}',
      '.jor-anx-cxc.falta+.jor-sel,.jor-anx-cxc.falta+.jor-in{border:2px solid var(--io-ambar-tx)}',
      '.jor-anx-cxc.falta{color:var(--io-ambar-tx)}',
      '.jor-anx-cxn{margin:0;font-size:12px;line-height:1.4;color:var(--n-tx2)}',
      '.jor-anx-nome{margin-top:6px}',
      '.jor-anx-nome.falta .jor-in{border:2px solid var(--io-ambar-tx)}',
      '.jor-anx-nome.falta .jor-anx-cxc{color:var(--io-ambar-tx)}',
      '.jor-anx-cxe{margin:12px 0 0;padding:8px 10px;border-radius:8px;font-size:13px;font-weight:600;line-height:1.45;background:var(--io-er-sf);color:var(--io-er-tx)}',
      '.jor-anx-cxe.av{background:var(--io-av-sf);color:var(--io-ambar-tx);border:1px solid var(--io-ambar-bd)}',
      '.jor-anx-cxd{margin:6px 0 0;padding-left:20px;font-size:13px;line-height:1.5;color:var(--n-tx2);font-variant-numeric:tabular-nums}',
      '.jor-anx-cxb{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin-top:14px}',
      '.jor-anx-cxb .jor-btn-pri{min-height:44px;gap:10px}',
      '.jor-anx-nao{min-height:44px;padding:0 4px;border-color:transparent;font-weight:400;color:var(--n-tx2);text-decoration:underline;text-decoration-color:var(--n-bd2);text-underline-offset:3px}',
      '.jor-anx-nao:hover:not(:disabled){background:transparent;color:var(--n-tx)}',
      '@media (max-width:760px){.jor-anx-cxb .jor-btn:not(.jor-anx-nao){flex:1 1 100%}.jor-anx-cxw .jor-sel,.jor-anx-cxw .jor-in{font-size:16px}}',
      '@media (min-width:761px){.jor-anx-cxg{grid-template-columns:repeat(3,minmax(0,1fr))}.jor-anx-qb .jor-btn,.jor-anx-cxb .jor-btn:not(.jor-anx-nao){min-height:40px}}',
      '.jor-anx.sobre{border-color:var(--io-azul);box-shadow:inset 0 0 0 1px var(--io-azul)}',
      '.jor-anx-t{margin:0;font-size:15px;font-weight:600;line-height:1.35;color:var(--io-titulo)}',
      '.jor-anx-aj{margin:4px 0 0;font-size:13px;line-height:1.45;color:var(--n-tx2)}',
      '.jor-anx-ac{display:flex;flex-wrap:wrap;align-items:stretch;gap:8px 12px;margin-top:12px}',
      '.jor-anx-ac .jor-btn{min-height:44px}',
      '.jor-anx-solta{display:none}',
      '@media (hover:hover) and (pointer:fine) and (min-width:761px){.jor-anx-solta{display:flex;align-items:center;justify-content:center;flex:1 1 220px;min-height:44px;padding:8px 14px;border:1.5px dashed var(--n-bd2);border-radius:10px;color:var(--n-tx2);font-size:13px;font-weight:500}.jor-anx.sobre .jor-anx-solta{border-color:var(--io-azul);background:var(--io-azul-sf);color:var(--io-azul-tx)}}',
      '.jor-anx-st{display:flex;flex-direction:column;gap:8px;margin-top:12px;font-size:14px;font-weight:600;color:var(--io-azul-tx)}',
      '.jor-anx-st>span:first-child{display:flex;align-items:center;gap:10px}',
      '.jor-anx-st i{flex:0 0 14px;width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:jor-gira .8s linear infinite}',
      '@media (prefers-reduced-motion:reduce){.jor-anx-st i{animation:none}}',
      '.jor-anx-barra{display:block;height:4px;border-radius:2px;background:var(--n-sf3);overflow:hidden}',
      '.jor-anx-barra b{display:block;height:100%;background:var(--io-azul);transition:width .2s ease-out}',
      '.jor-anx-fal{margin-top:12px;font-size:13px}',
      '.jor-anx-fal p{margin:0;font-weight:600}',
      '.jor-anx-fal ul{margin:4px 0 0;padding-left:18px;overflow-wrap:anywhere}',
      '.jor-anx-av{margin:12px 0 0;padding:10px 12px;border-radius:10px;font-size:14px;font-weight:600;line-height:1.45}',
      '.jor-anx-av.ok{background:var(--io-ok-sf);color:var(--io-ok-fg)}',
      '.jor-anx-av.parcial{background:var(--io-av-sf);color:var(--io-ambar-tx);border:1px solid var(--io-ambar-bd)}',
      '.jor-anx-av.falha{background:var(--io-er-sf);color:var(--io-er-tx);border:1px solid var(--io-er-bd)}',
      '.jor-anx-lh{margin-top:16px;padding-top:14px;border-top:1px solid var(--n-bd)}',
      '.jor-anx-lt{margin:0;font-size:14px;font-weight:600;color:var(--io-titulo);font-variant-numeric:tabular-nums}',
      '.jor-anx-l{list-style:none;margin:10px 0 0;padding:0;border:1px solid var(--n-bd);border-radius:12px}',
      '.jor-anx-i{display:grid;grid-template-columns:48px minmax(0,1fr);gap:8px 12px;align-items:center;padding:12px;border-top:1px solid var(--n-bd)}',
      '.jor-anx-i:first-child{border-top:0}',
      '.jor-anx-min{position:relative;width:48px;height:48px;border-radius:8px;background:var(--n-sf3);color:var(--n-tx2);display:flex;align-items:center;justify-content:center;overflow:hidden;text-decoration:none}',
      'a.jor-anx-min{box-shadow:inset 0 0 0 1px var(--n-bd)}',
      'a.jor-anx-min:hover{box-shadow:inset 0 0 0 2px var(--io-azul)}',
      'a.jor-anx-min:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jor-anx-min img{width:100%;height:100%;object-fit:cover}',
      '.jor-anx-pdf{position:absolute;left:0;right:0;bottom:0;padding:1px 0;font-size:10px;font-weight:700;letter-spacing:.04em;text-align:center;background:var(--io-er);color:var(--n-inv)}',
      '.jor-anx-nm{min-width:0}',
      '.jor-anx-nm b{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;font-weight:600;color:var(--io-titulo);overflow:hidden;overflow-wrap:anywhere;line-height:1.35}',
      '.jor-anx-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin-top:4px;font-size:12px;color:var(--n-tx2)}',
      '.jor-anx-tp{grid-column:1/-1;display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.jor-anx-tp label{font-size:12px;font-weight:600;color:var(--n-tx2)}',
      '.jor-anx-tp .jor-sel{width:100%;min-width:0;min-height:44px}',
      '.jor-anx-i.sem .jor-sel{border:2px solid var(--io-ambar-tx);box-shadow:none}',
      '.jor-anx-sw{position:relative;min-width:0}',
      '.jor-anx-sv{display:none}',
      '@media (max-width:760px){.jor-anx-sv{display:block;min-height:44px;padding:11px 40px 11px 12px;border:1px solid var(--io-borda-campo);border-radius:10px;background:var(--n-sf) var(--ioc-sel) no-repeat right 12px center/16px;color:var(--n-tx);font-size:16px;font-weight:500;line-height:1.35;overflow-wrap:anywhere}.jor-anx-sw .jor-sel{position:absolute;inset:0;width:100%;height:100%;min-height:0;opacity:0;font-size:16px}.jor-anx-sw:focus-within .jor-anx-sv{outline:2px solid var(--io-azul-tx);outline-offset:1px}.jor-anx-i.sem .jor-anx-sv{border:2px solid var(--io-ambar-tx);padding:10px 39px 10px 11px}.jor-anx-sw.off .jor-anx-sv{opacity:.6}}',
      '.jor-anx-fila{font-weight:500;color:var(--n-tx2)}',
      '.jor-anx-mot{margin:0;font-size:12px;line-height:1.4;color:var(--io-ambar-tx)}',
      '.jor-anx-rec{grid-column:1/-1;padding:8px 10px;border-radius:8px;background:var(--io-er-sf);color:var(--io-er-tx);font-size:13px;line-height:1.45}',
      '.jor-anx-rec>p{margin:0;font-weight:600}',
      '.jor-anx-tr{display:flex;align-items:center;gap:10px;min-height:44px;margin-top:4px;font-weight:600;color:var(--n-tx);cursor:pointer}',
      '.jor-anx-tr input{width:20px;height:20px;flex:0 0 auto;margin:0;accent-color:var(--io-marcado)}',
      '.jor-anx-tr input:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jor-anx-traj{margin:0 0 2px 30px;font-size:12px;color:var(--n-tx2)}',
      '.jor-anx-dep{grid-column:1/-1;justify-self:end;min-height:44px;margin:-4px -8px -8px 0;padding:4px 8px;border-color:transparent;font-weight:400;color:var(--n-tx2);text-decoration:underline;text-decoration-color:var(--n-bd2);text-underline-offset:3px}',
      '.jor-anx-pe{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:12px}',
      '.jor-anx-ok{min-height:44px;width:100%;font-variant-numeric:tabular-nums}',
      '.jor-anx-ok.andamento,.jor-anx-ok.andamento:disabled{gap:10px;cursor:default;background:transparent;border-color:transparent;box-shadow:none;color:var(--io-azul-tx);opacity:1}',
      '.jor-anx-ok.andamento i{flex:0 0 14px;width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:jor-gira .8s linear infinite}',
      '@media (prefers-reduced-motion:reduce){.jor-anx-ok.andamento i{animation:none}}',
      '.jor-anx-dep:disabled{background:transparent;border-color:transparent;opacity:.55}',
      '.jor-anx-ok.off{cursor:pointer;background:var(--n-sf3);border-color:var(--n-bd);color:var(--n-tx2)}',
      '.jor-anx-ok.off:hover:not(:disabled){background:var(--n-sf3);border-color:var(--n-bd2);color:var(--n-tx)}',
      '@media (max-width:760px){.jor-anx-pe{position:sticky;bottom:var(--io-bot,0px);z-index:2;margin:12px -16px -14px;padding:10px 16px;background:var(--n-sf);border-top:1px solid var(--n-bd);border-radius:0 0 12px 12px;box-shadow:0 -4px 16px rgba(10,36,80,.10)}.jor-anx.tem-lista .jor-anx-cab .jor-anx-aj{display:none}}',
      '.jor-anx-volta{margin-top:10px;min-height:44px}',
      '@media (min-width:761px){.jor-anx-i{grid-template-columns:48px minmax(0,1fr) minmax(260px,360px) auto;row-gap:6px}.jor-anx-tp{grid-column:auto}.jor-anx-dep{grid-row:1;grid-column:4;justify-self:end;margin:0;min-height:40px;white-space:nowrap}.jor-anx-rec{grid-column:2/-1}.jor-anx-ok{width:auto}.jor-anx-pe{justify-content:flex-end}}',
      '.jor-termo-pend{margin:0;padding-left:20px;font-size:13px;line-height:1.5;color:var(--n-tx2)}',
      '@media (max-width:600px){.jor-libera{flex-wrap:wrap}.jor-libera-tx{flex:1 1 200px}.jor-libera>.jor-btn{width:100%}}',
    ].join('\n');
    var st = document.createElement('style'); st.id = 'jor-css'; st.textContent = comReserva(css); document.head.appendChild(st);
  }

  // ── Diálogos ───────────────────────────────────────────────────────────────
  function fecharDlg() { var d = document.querySelector('.jor-dlg'); if (d) d.remove(); document.removeEventListener('keydown', escDlg); }
  function escDlg(e) { if (e.key === 'Escape') fecharDlg(); }
  /** Diálogo fixo com título, corpo e Cancelar/Salvar. `ok(salvarBtn)` roda no Salvar. */
  function dialogo(titulo, montar, rotuloOk, ok) {
    fecharDlg();
    var d = el('div', 'jor-dlg'); d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', titulo);
    var c = el('div'); c.appendChild(el('h3', '', titulo));
    var api2 = montar(c) || {};
    var bt = el('div', 'jor-dlg-bt');
    var salvar = btn(rotuloOk || 'Salvar', 'jor-btn-pri', function () { if (!salvar.disabled) ok(salvar, c); });
    api2.salvar = salvar;
    add(bt, btn('Cancelar', '', fecharDlg), salvar);
    c.appendChild(bt); d.appendChild(c);
    d.addEventListener('click', function (e) { if (e.target === d) fecharDlg(); });
    document.addEventListener('keydown', escDlg);
    document.body.appendChild(d);
    if (api2.foco) api2.foco.focus();
    return api2;
  }
  function dialogoMotivo(titulo, rotuloOk, enviar) {
    dialogo(titulo, function (c) {
      var ta = el('textarea', 'jor-ta'); ta.maxLength = 300; ta.setAttribute('aria-label', 'Motivo'); ta.placeholder = 'Diga o motivo';
      c.appendChild(ta);
      var info = el('p', 'jor-erro'); info.setAttribute('role', 'status'); c.appendChild(info);
      var ret = { foco: ta, info: info, ta: ta };
      setTimeout(function () { ret.salvar.disabled = true; }, 0);
      ta.addEventListener('input', function () { ret.salvar.disabled = ta.value.trim().length < 3; });
      return ret;
    }, rotuloOk, function (b, c) {
      var ta = c.querySelector('textarea'); var info = c.querySelector('.jor-erro');
      b.disabled = true;
      enviar(ta.value.trim()).then(function (r) {
        if (r.ok) { fecharDlg(); return; }
        b.disabled = false; info.textContent = r.erro || 'Não consegui agora. Tente de novo.';
      });
    });
  }

  // ── A lista ─────────────────────────────────────────────────────────────────
  function abrirLista() {
    injetarCss();
    sairDaObra();
    O.card = null;
    var c = corpo(); if (!c) return;
    // Link de entrada: /gerador/?obra=<id> (a Agenda manda para cá depois do VENDIDO).
    try {
      var q = new URLSearchParams(location.search).get('obra');
      if (q && /^\d{1,12}$/.test(q)) {
        history.replaceState(null, '', location.pathname + location.hash);
        if (typeof navClientesSolar === 'function') { navClientesSolar(q); return; }
      }
    } catch (e) { /* sem parâmetro */ }
    L.carregando = true; L.erro = '';
    c.replaceChildren(el('p', 'jor-nota', 'Carregando…'));
    api('/gerador/jornada-solar/lista', 'GET').then(function (r) {
      L.carregando = false;
      if (r.status === 200 && r.json && r.json.ok !== false) { L.dados = r.json; L.erro = ''; } else { L.erro = msgDe(r, 'Não consegui abrir a lista agora. Tente de novo.'); }
      desenharLista();
    });
  }

  function linhasVisiveis() {
    var d = L.dados; if (!d) return [];
    var busca = L.busca.trim().toLowerCase();
    return d.linhas.filter(function (l) {
      if (l.grupo !== L.aba) return false;
      if (L.aba === 'ativas') {
        if (L.filtro === 'minha' && !l.minha) return false;
        if (L.filtro === 'atrasadas' && !(l.trilho === 'jornada' && (l.situacao.tipo === 'atrasada' || l.situacao.tipo === 'travada'))) return false;
      }
      if (L.consultor && l.consultor !== L.consultor) return false;
      if (busca && (String(l.cliente).toLowerCase().indexOf(busca) < 0 && String(l.codigo || '').toLowerCase().indexOf(busca) < 0)) return false;
      return true;
    });
  }

  // A lista fala a língua da página do cliente: os passos 1 a 4 e as etapas da obra. A api manda a etapa de 1 a 9
  // (a 1 é o passo 1, a 2 os passos 2 e 3, a 3 o passo 4). A trena tem 9 marcas: 4 passos e 5 etapas da obra; o Pós-venda enche a fita.
  var TRENA_MARCAS = 9;
  var FASES = [null,
    { nome: 'Documentos e venda', onde: 'Passo 1 de 4', feito: 0, vez: 1 },
    { nome: 'Contrato e vistoria', onde: 'Passos 2 e 3 de 4', feito: 1, vez: 2 },
    { nome: 'Homologação', onde: 'Passo 4 de 4', feito: 3, vez: 1 },
    { nome: 'Compra', onde: 'Obra, etapa 1 de 5', feito: 4, vez: 1 },
    { nome: 'Logística', onde: 'Obra, etapa 2 de 5', feito: 5, vez: 1 },
    { nome: 'Obra', onde: 'Obra, etapa 3 de 5', feito: 6, vez: 1 },
    { nome: 'Entrega', onde: 'Obra, etapa 4 de 5', feito: 7, vez: 1 },
    { nome: 'Liberação', onde: 'Obra, etapa 5 de 5', feito: 8, vez: 1 },
    { nome: 'Pós-venda', onde: 'Obra entregue', feito: 9, vez: 0 },
  ];
  var ICONES = {
    mapa: 'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0113 0c0 5.4-6.5 11-6.5 11zM12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
    indica: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20a6.5 6.5 0 0113 0M16 4.5a3.5 3.5 0 010 6.5M18.5 14.5a6.5 6.5 0 013 5.5',
    painel: 'M4 20V10M10 20V4M16 20v-7M21.5 20h-19',
    ajustes: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 4.5v5M10 14.5v5',
    mais: 'M5 12h.01M12 12h.01M19 12h.01',
  };
  function iconeL(nome, tam) {
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', String(tam || 18)); s.setAttribute('height', String(tam || 18)); s.setAttribute('aria-hidden', 'true');
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', nome === 'mais' ? '3.2' : '1.9'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    var p = document.createElementNS(SVG, 'path'); p.setAttribute('d', ICONES[nome]); s.appendChild(p);
    return s;
  }
  /** A trena da linha: o que já foi feito em amarelo cheio, a fase da vez em amarelo claro. */
  function trena(feito, vez) {
    var t = el('span', 'jor-lt-trena'); t.setAttribute('aria-hidden', 'true');
    var u = 100 / TRENA_MARCAS;
    var f = el('i', 'jor-lt-feito'); f.style.width = (feito * u) + '%'; t.appendChild(f);
    if (vez) { var v = el('i', 'jor-lt-vez'); v.style.left = (feito * u) + '%'; v.style.width = (vez * u) + '%'; t.appendChild(v); }
    return t;
  }
  /** "Recebido R$ 1,00 · A receber ... · Saldo R$ -2,00" em pares. Texto que não segue o molde volta vazio. */
  function partesDinheiro(txt) {
    var out = {}; var achou = 0;
    String(txt || '').split(' · ').forEach(function (p) {
      var m = /^(Recebido|A receber|Gasto|Saldo) (.+)$/.exec(p); if (!m) return;
      achou++; var neg = /-/.test(m[2]); out[m[1]] = { txt: (neg ? '-' : '') + m[2].replace('-', ''), neg: neg };
    });
    return achou ? out : null;
  }
  /** O prazo em duas partes: o principal e o detalhe (o que vem depois do " · " ou do ": "). */
  function prazoPartes(l) {
    if (l.finalizada) return { tipo: 'sem_prazo', p: 'Fora da cobrança', d: '' };
    if (l.grupo === 'canceladas' && l.cancelada) return { tipo: 'cancelada', p: 'Cancelada em ' + ddmm(l.cancelada.em), d: ['Por ' + nomeBonito(l.cancelada.por), l.cancelada.motivo].filter(Boolean).join(' · ') };
    var t = String((l.situacao && l.situacao.texto) || ''); var tipo = (l.situacao && l.situacao.tipo) || 'sem_prazo';
    var i = t.indexOf(' · '); var j = t.indexOf(': ');
    var corte = i >= 0 ? i : j; var tam = i >= 0 ? 3 : 2;
    var p = corte >= 0 ? t.slice(0, corte) : t; var d = corte >= 0 ? t.slice(corte + tam) : '';
    if (tipo === 'no_prazo' && /^vence /.test(d)) { p = 'Vence ' + d.slice(6); d = 'No prazo'; }
    return { tipo: tipo, p: p || 'Sem prazo', d: d ? d.charAt(0).toUpperCase() + d.slice(1) : '' };
  }
  function ehAtrasada(l) { return l.grupo === 'ativas' && l.trilho === 'jornada' && (l.situacao.tipo === 'atrasada' || l.situacao.tipo === 'travada'); }
  var AJUDA_LISTA = {
    base: 'A lista segue a data da venda, da mais nova para a mais antiga. O número nasce com o contrato e a procuração assinados, por isso pode sair fora de ordem.',
    canceladas: 'Venda cancelada nunca gasta número.',
    finalizadas: 'Vendas de antes da jornada. Abrem só para leitura, com os dados da planilha. Ficam fora da cobrança e das mensagens.',
  };

  function desenharLista() {
    var c = corpo(); if (!c) return;
    var d = L.dados;
    var raiz = el('div', 'jor-lt');
    var topo = el('div', 'jor-lt-topo');
    var tit = el('div', 'jor-lt-tit'); tit.appendChild(el('h2', '', 'Clientes'));
    // O "?" abre a explicação da ordem e do número. Texto longo não fica solto na tela.
    var q = el('button', 'jor-lt-q', '?'); q.type = 'button'; q.setAttribute('aria-label', 'Como a lista funciona'); q.setAttribute('aria-expanded', L.ajuda ? 'true' : 'false'); q.setAttribute('aria-controls', 'jor-lt-ajuda');
    q.addEventListener('click', function () { L.ajuda = !L.ajuda; var a = document.getElementById('jor-lt-ajuda'); if (a) a.hidden = !L.ajuda; q.setAttribute('aria-expanded', L.ajuda ? 'true' : 'false'); });
    tit.appendChild(q); topo.appendChild(tit);
    var nav = el('div', 'jor-lt-nav');
    function navBtn(rot, ic, fn) { var b = btn('', 'jor-lt-navb', fn); b.appendChild(iconeL(ic, 18)); b.appendChild(el('span', '', rot)); return b; }
    add(nav, navBtn('Mapa', 'mapa', function () {
      if (typeof obEstado !== 'undefined' && obEstado) obEstado.aba = 'mapa';
      if (typeof navObrasSolar === 'function') navObrasSolar();
    }));
    add(nav, navBtn('Indicações', 'indica', function () {
      if (typeof obEstado !== 'undefined' && obEstado) obEstado.aba = 'indicacoes';
      if (typeof navObrasSolar === 'function') navObrasSolar();
    }));
    if (typeof admOk === 'function' && admOk()) add(nav, navBtn('Painel', 'painel', function () { if (typeof navPainelSolar === 'function') navPainelSolar(); }));
    if (typeof admOk === 'function' && admOk() && window.Jornada.dinheiro && window.Jornada.dinheiro.abrirAjustes) add(nav, navBtn('Ajustes', 'ajustes', function () { window.Jornada.dinheiro.abrirAjustes(); }));
    topo.appendChild(nav);
    raiz.appendChild(topo);
    var ajuda = el('div', 'jor-lt-ajuda'); ajuda.id = 'jor-lt-ajuda'; ajuda.hidden = !L.ajuda;
    ajuda.appendChild(el('p', '', AJUDA_LISTA.base));
    if (AJUDA_LISTA[L.aba]) ajuda.appendChild(el('p', '', AJUDA_LISTA[L.aba]));
    raiz.appendChild(ajuda);
    if (L.erro || !d) {
      raiz.appendChild(el('p', 'jor-erro', L.erro || 'Sem dados.'));
      add(raiz, btn('Tentar de novo', '', abrirLista));
      c.replaceChildren(raiz); return;
    }
    var ct = d.contagem;
    // Quais vendas: as abas. Dentro delas, os filtros numa barra só.
    var abas = el('div', 'jor-lt-abas'); abas.setAttribute('role', 'tablist'); abas.setAttribute('aria-label', 'Vendas');
    [['ativas', 'Ativas', ct.ativas], ['posvenda', 'Pós-venda', ct.posvenda], ['canceladas', 'Canceladas', ct.canceladas], ['finalizadas', 'Finalizadas', ct.finalizadas || 0]].forEach(function (a) {
      var on = L.aba === a[0];
      var b = el('button', 'jor-lt-aba' + (on ? ' on' : '')); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', on ? 'true' : 'false'); b.setAttribute('data-aba', a[0]);
      b.appendChild(el('span', '', a[1])); b.appendChild(el('span', 'jor-lt-ct', a[2]));
      b.addEventListener('click', function () { L.aba = a[0]; L.menu = null; desenharLista(); });
      abas.appendChild(b);
    });
    raiz.appendChild(abas);
    var fil = el('div', 'jor-lt-fil');
    if (L.aba === 'ativas') {
      var seg = el('div', 'jor-lt-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Filtro');
      [['todas', 'Todas', null], ['minha', 'Minha fila', ct.minha], ['atrasadas', 'Atrasadas', ct.atrasadas]].forEach(function (f) {
        var on = L.filtro === f[0];
        var b = el('button', 'jor-lt-segb' + (on ? ' on' : '')); b.type = 'button'; b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.appendChild(el('span', '', f[1]));
        if (f[2] !== null) b.appendChild(el('span', 'jor-lt-ct' + (f[0] === 'atrasadas' && f[2] > 0 ? ' er' : ''), f[2]));
        b.addEventListener('click', function () { L.filtro = f[0]; desenharLista(); });
        seg.appendChild(b);
      });
      fil.appendChild(seg);
    }
    if (d.eu && d.eu.vePorConsultor) {
      var sel = el('select', 'jor-sel jor-lt-sel'); sel.setAttribute('aria-label', 'Consultor');
      var o0 = el('option', '', 'Todos os consultores'); o0.value = ''; sel.appendChild(o0);
      var vistos = {};
      d.linhas.forEach(function (l) { if (l.consultor && !vistos[l.consultor]) { vistos[l.consultor] = 1; } });
      Object.keys(vistos).sort().forEach(function (n) { var o = el('option', '', nomeBonito(n)); o.value = n; sel.appendChild(o); });
      sel.value = L.consultor;
      sel.addEventListener('change', function () { L.consultor = sel.value; desenharLista(); });
      fil.appendChild(sel);
    }
    var bu = el('input', 'jor-busca jor-lt-busca'); bu.type = 'search'; bu.placeholder = 'Buscar por nome ou número…'; bu.setAttribute('aria-label', 'Buscar por nome ou número'); bu.value = L.busca; bu.autocomplete = 'off'; bu.spellcheck = false;
    bu.addEventListener('input', function () { L.busca = bu.value; var pos = bu.selectionStart; desenharLista(); var nb = corpo().querySelector('.jor-lt-busca'); if (nb) { nb.focus(); try { nb.setSelectionRange(pos, pos); } catch (e) { /* tipo search */ } } });
    fil.appendChild(bu);
    raiz.appendChild(fil);

    var adm = !!(d.eu && d.eu.adm);
    var wrap = el('div', 'jor-lt-wrap' + (adm ? ' com-din' : ''));
    var tab = el('table', 'jor-lt-tab');
    var cab = el('tr');
    [['Nº', 'n'], ['Cliente', 'cl'], ['Venda', 'dt'], ['Andamento', 'and'], ['Prazo', 'pz']].concat(adm ? [['Dinheiro', 'din']] : []).concat([['', 'ac']]).forEach(function (t) {
      var th = el('th', 'jor-lt-' + t[1], t[0]); th.scope = 'col'; if (!t[0]) th.appendChild(srTxt('Ações')); cab.appendChild(th);
    });
    add(tab, add(el('thead'), cab));
    var tb = el('tbody');
    var linhas = linhasVisiveis();
    var anoAtual = String(new Date().getFullYear());
    linhas.forEach(function (l) {
      var abrir = l.card ? function () { abrirObra(l.card); } : l.codigo ? function () { abrirPlanilha(l.codigo); } : null;
      var tr = el('tr', 'jor-lt-linha' + (ehAtrasada(l) ? ' atrasada' : '') + (abrir ? ' abre' : ''));
      function td(cls) { var t = el('td', 'jor-lt-' + cls); tr.appendChild(t); return t; }
      // Nº: sem número, o adm vê se ele já pode nascer.
      var tn = td('n');
      if (l.codigo) tn.appendChild(el('span', 'jor-lt-cod', l.codigo));
      else if (l.numero_pendente) { var np = el('span', 'jor-lt-cod pend', 'Sem nº'); np.title = 'Número pendente'; tn.appendChild(np); }
      else tn.appendChild(el('span', 'jor-lt-cod vazio', 'Sem nº'));
      var tc = td('cl');
      var vd = l.vendida_em ? (l.vendida_em.slice(0, 4) === anoAtual ? ddmm(l.vendida_em) : ddmm(l.vendida_em) + '/' + l.vendida_em.slice(2, 4)) : '';
      // No celular o número e a data sobem para o cartão, numa linha só.
      var meta = el('span', 'jor-lt-meta'); meta.setAttribute('aria-hidden', 'true');
      if (l.codigo) meta.appendChild(el('span', 'jor-lt-cod', l.codigo)); else if (l.numero_pendente) meta.appendChild(el('span', 'jor-lt-cod pend', 'Sem nº'));
      if (vd) meta.appendChild(el('span', '', 'Venda ' + vd));
      tc.appendChild(meta);
      tc.appendChild(el('span', 'jor-lt-nome', l.cliente || 'Cliente sem nome'));
      var sub = [l.kwp ? String(l.kwp).replace('.', ',') + ' kWp' : '', cidadeUF(l.cidade)].filter(Boolean).join(' · '); if (sub) tc.appendChild(el('span', 'jor-lt-sub', sub));
      var tdt = td('dt'); if (vd) tdt.textContent = vd; else tdt.appendChild(el('span', 'jor-lt-sub', 'Sem data'));
      // Andamento: quem está com a venda, a fase da vez e a trena.
      var ta = td('and'); var and = el('div', 'jor-lt-andw');
      var fase = l.etapa ? FASES[l.etapa.n] : null;
      if (l.dono) { var av = el('span', 'jor-lt-av', l.dono.iniciais); av.title = 'Com ' + nomeBonito(l.dono.nome); av.setAttribute('aria-label', 'Com ' + nomeBonito(l.dono.nome)); av.setAttribute('role', 'img'); and.appendChild(av); }
      else if (!l.finalizada && l.grupo !== 'canceladas') and.appendChild(el('span', 'jor-lt-av vazio'));
      var at = el('div', 'jor-lt-andt');
      if (l.finalizada) { at.appendChild(el('span', 'jor-lt-fase', 'Finalizada')); at.appendChild(trena(TRENA_MARCAS, 0)); }
      else if (l.grupo === 'canceladas') { at.appendChild(el('span', 'jor-lt-fase apagada', fase ? 'Parou em ' + minus(fase.nome) : 'Cancelada')); }
      else if (fase) {
        var fn = el('span', 'jor-lt-fase', fase.nome); fn.title = fase.onde; at.appendChild(fn);
        at.appendChild(trena(fase.feito, fase.vez)); at.appendChild(srTxt(', ' + fase.onde));
      } else at.appendChild(el('span', 'jor-lt-fase apagada', 'Sem trilho'));
      and.appendChild(at); ta.appendChild(and);
      // Prazo: a situação em uma linha forte e o detalhe embaixo.
      var pz = prazoPartes(l);
      var tp = td('pz'); var pw = el('div', 'jor-lt-pzw ' + pz.tipo);
      pw.appendChild(el('span', 'jor-lt-pzp', pz.p)); if (pz.d) pw.appendChild(el('span', 'jor-lt-pzd', pz.d));
      tp.appendChild(pw);
      // Dinheiro (só quem já via): o saldo à vista; recebido, a receber e gasto no detalhe.
      if (adm) {
        var tdn = td('din'); var pd = partesDinheiro(l.dinheiro);
        if (pd && pd.Saldo) {
          var db = el('button', 'jor-lt-din'); db.type = 'button';
          var linha1 = el('span', 'jor-lt-dinp'); linha1.appendChild(el('span', 'jor-lt-dink', 'Saldo')); linha1.appendChild(el('b', pd.Saldo.neg ? 'neg' : '', pd.Saldo.txt)); db.appendChild(linha1);
          if (pd['A receber']) db.appendChild(el('span', 'jor-lt-dind', 'A receber ' + pd['A receber'].txt));
          else if (pd.Recebido) db.appendChild(el('span', 'jor-lt-dind', 'Recebido ' + pd.Recebido.txt));
          db.setAttribute('aria-label', 'Dinheiro de ' + (l.cliente || 'cliente') + ': ' + ['Recebido', 'A receber', 'Gasto', 'Saldo'].filter(function (k) { return pd[k]; }).map(function (k) { return k + ' ' + pd[k].txt; }).join(', '));
          var pop = el('span', 'jor-lt-pop'); pop.setAttribute('aria-hidden', 'true');
          ['Recebido', 'A receber', 'Gasto', 'Saldo'].forEach(function (k) {
            if (!pd[k]) return; var r = el('span', 'jor-lt-popl' + (k === 'Saldo' ? ' tot' : '')); r.appendChild(el('span', '', k)); r.appendChild(el('b', pd[k].neg ? 'neg' : '', pd[k].txt)); pop.appendChild(r);
          });
          db.appendChild(pop); tdn.appendChild(db);
        } else if (pd) {
          var so = Object.keys(pd)[0]; var s1 = el('span', 'jor-lt-dinp'); s1.appendChild(el('span', 'jor-lt-dink', so)); s1.appendChild(el('b', '', pd[so].txt)); tdn.appendChild(s1);
        } else if (l.dinheiro) tdn.appendChild(el('span', 'jor-lt-dinx', l.dinheiro));
      }
      // Ações: Abrir leva à página do cliente; o menu guarda a venda cancelada (só ADM, em venda que corre).
      var ac = td('ac'); var acd = el('div', 'jor-cl-ac');
      if (abrir) { var ab = btn('Abrir', 'jor-lt-abrir', abrir); ab.setAttribute('aria-label', 'Abrir ' + (l.cliente || 'cliente')); acd.appendChild(ab); }
      if (l.card && adm && l.grupo !== 'canceladas' && !l.finalizada) {
        var mn = btn('', 'jor-lt-mais jor-cl-mais', function () { L.menu = L.menu === l.chave ? null : l.chave; desenharLista(); var x = corpo().querySelector('.jor-cl-menu button'); if (x) x.focus(); });
        mn.appendChild(iconeL('mais', 20));
        mn.setAttribute('aria-label', 'Mais ações: ' + l.cliente); mn.setAttribute('aria-haspopup', 'menu'); mn.setAttribute('aria-expanded', L.menu === l.chave ? 'true' : 'false');
        acd.appendChild(mn);
        if (L.menu === l.chave) {
          var mm = el('div', 'jor-cl-menu'); mm.setAttribute('role', 'menu');
          var mi = el('button', '', 'Venda cancelada'); mi.type = 'button'; mi.setAttribute('role', 'menuitem'); mi.setAttribute('aria-label', 'Venda cancelada: ' + l.cliente);
          mi.addEventListener('click', function () { L.menu = null; cancelarDialogo(l.card, function () { abrirLista(); }); });
          mi.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { L.menu = null; desenharLista(); var m2 = corpo().querySelectorAll('.jor-cl-mais'); Array.prototype.forEach.call(m2, function (b) { if (b.getAttribute('aria-label') === 'Mais ações: ' + l.cliente) b.focus(); }); } });
          mm.appendChild(mi); acd.appendChild(mm);
        }
      }
      ac.appendChild(acd);
      // A linha inteira abre o cliente com o mouse ou o toque. Botão, menu e dinheiro dentro dela fazem só o que é deles.
      if (abrir) tr.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('button,a,select,input,.jor-cl-menu')) return; abrir(); });
      tb.appendChild(tr);
    });
    if (!linhas.length) {
      var vz = el('tr', 'jor-lt-vazio'); var tz = el('td', '', L.busca.trim() ? 'Nenhum cliente com “' + L.busca.trim() + '”.' : 'Nenhuma venda aqui.'); tz.colSpan = 8; vz.appendChild(tz); tb.appendChild(vz);
    }
    tab.appendChild(tb); wrap.appendChild(tab); raiz.appendChild(wrap);
    c.replaceChildren(raiz);
  }
  // O menu da linha fecha com um clique fora dele.
  document.addEventListener('click', function (e) {
    if (!L.menu || !corpo() || (e.target && e.target.closest && e.target.closest('.jor-cl-ac'))) return;
    L.menu = null; if (L.dados && corpo().querySelector('.jor-lt-tab')) desenharLista();
  });

  // ── A obra ──────────────────────────────────────────────────────────────────
  function sairDaObra() {
    if (O.vdcNo && typeof vdcFechar === 'function') { try { vdcFechar(O.vdcNo); } catch (e) { /* já fechado */ } }
    O.vdcChave = ''; O.vdcNo = null; O.vdcDet = null; O.obraNo = null; O.fase2 = null; O.dinheiro = null; O.ficha = null; O.erroSlot = {}; O.ocupSlot = {}; O.linkEd = {}; O.linkReg = {}; O.linkFoco = null;
    O.lendo = null; O.lendoFalhou = ''; if (O.lendoT) { clearTimeout(O.lendoT); O.lendoT = 0; } if (O.leit) { if (O.leit.t) clearTimeout(O.leit.t); O.leit = null; } O.novos = null; if (O.novosT) { clearTimeout(O.novosT); O.novosT = 0; } O.edita = {}; O.rascunho = {}; O.confirmando = {}; O.erroSec = {}; O.vendaEdita = false; O.modeloProc = ''; O.foraAberto = false; O.abertos = {}; O.papelMsg = null; O.faltaGerar = null; O.cadAb = {}; O.aba = null; O.abaVista = ''; O.organizar = false; O.outroTipo = ''; O.ratEdita = false;
    if (O.debounce) { clearTimeout(O.debounce); O.debounce = 0; }
  }

  function abrirObra(card) {
    injetarCss();
    var c = corpo(); if (!c) return;
    card = String(card);
    if (O.card !== card) { sairDaObra(); O.painel = null; O.msg = ''; }
    O.card = card;
    if (!O.obraNo) { O.obraNo = el('div'); O.obraNo.id = 'jor-obra'; }
    if (!O.vdcNo) { O.vdcNo = el('div'); O.vdcNo.id = 'jor-vdc'; }
    // O quadro de documentos (index.html) fica montado e escondido no fim da página: os anexos, a leitura e o Trello falam com a api por ele.
    // Os pedaços que só existiam nele (cadastro completo, ligações, rateio, lista para renomear) a página pega emprestados no lugar certo.
    if (!O.vdcDet) { O.vdcDet = el('div', 'jor-vdc-det'); O.vdcDet.hidden = true; O.vdcDet.appendChild(O.vdcNo); }
    if (!c.contains(O.obraNo)) c.replaceChildren(O.obraNo);
    O.obraNo.replaceChildren(el('p', 'jor-nota', 'Carregando…'));
    carregarObra();
  }

  function carregarObra() {
    var seq = ++O.seq; var card = O.card;
    var base = '/gerador/jornada-solar/obra/' + encodeURIComponent(card);
    return Promise.all([api(base, 'GET'), api(base + '/fase2', 'GET'), api(base + '/dinheiro', 'GET'), api(base + '/fase3', 'GET'), api(base + '/ficha', 'GET', undefined, 6000)]).then(function (rs3) {
      var r = rs3[0], rf = rs3[1], rd = rs3[2], r3 = rs3[3];
      // Preencher (06/11/2026): a ficha consolidada. Sem ela (rota fora, 404, 503) os formulários abrem como sempre.
      var rfi = rs3[4]; O.ficha = (rfi && rfi.status === 200 && rfi.json && rfi.json.ok !== false && rfi.json.ficha && rfi.json.ficha.v === 1) ? rfi.json.ficha : null;
      if (seq !== O.seq || card !== O.card || !O.obraNo) return;
      // Falha só do fase2 ou do dinheiro não derruba a obra: o bloco diz que não leu e oferece Tentar de novo.
      var f2ok = rf.status === 200 && rf.json && rf.json.ok !== false && Array.isArray(rf.json.etapas);
      var dnok = rd.status === 200 && rd.json && rd.json.ok !== false && (rd.json.visivel === false || !!rd.json.livro);
      O.fase2 = f2ok ? rf.json : null; O.fase2Erro = !f2ok;
      O.dinheiro = dnok ? rd.json : null; O.dinErro = !dnok;
      // Fase 3: o pós-venda. Falha, ou resposta sem a lista de toques, vira null e a obra continua.
      O.fase3 = (r3 && r3.status === 200 && r3.json && r3.json.ok !== false && Array.isArray(r3.json.toques)) ? r3.json : null;
      if (r.status === 200 && r.json && r.json.ok !== false && r.json.finalizada) { O.dados = r.json; sairDoQuadro(); desenharFinalizada(r.json, O.obraNo, O.card); return; }
      if (r.status === 200 && r.json && r.json.ok !== false) {
        O.dados = r.json; acompanharLeitura();
        // Outra pessoa confirmou em outro aparelho: se a venda e o cliente que o servidor apontou já fecharam, a trava do Gerar sai.
        if (O.faltaGerar && O.faltaGerar.card === String(card) && O.faltaGerar.falta.every(function (f) { return f === 'venda' ? vendaConfirmada(r.json) : f === 'cliente' ? clienteConfirmado(r.json) : false; })) O.faltaGerar = null;
        // Depois do Trazer (ou de qualquer volta de finalizada), o desenharObra põe o quadro de documentos de volta na etapa.
        montarQuadro(); desenharObra();
      } else {
        O.obraNo.replaceChildren(el('p', 'jor-erro', msgDe(r, 'Não consegui abrir esta venda agora.')), btn('Voltar para Clientes', '', abrirLista));
      }
    });
  }
  /** Venda finalizada: o quadro de documentos editável não monta. */
  function sairDoQuadro() {
    if (O.vdcNo && typeof vdcFechar === 'function') { try { vdcFechar(O.vdcNo); } catch (e) { /* já fechado */ } }
    O.vdcChave = '';
    if (O.vdcDet && O.vdcDet.parentNode) O.vdcDet.parentNode.removeChild(O.vdcDet);
  }

  function trazerDialogo(card) {
    dialogoMotivo('Trazer para a jornada', 'Trazer', function (motivo) {
      return api('/gerador/jornada-solar/obra/' + encodeURIComponent(card) + '/trazer', 'POST', { motivo: motivo }).then(function (r) {
        if (r.status === 200 && r.json.ok !== false) { toast('A venda voltou para a jornada.'); carregarObra(); return { ok: true }; }
        return { ok: false, erro: msgDe(r, 'Não consegui trazer agora. Tente de novo.') };
      });
    });
  }

  function dataBr(iso) { var s2 = String(iso || ''); return /^\d{4}-\d{2}-\d{2}/.test(s2) ? s2.slice(8, 10) + '/' + s2.slice(5, 7) + '/' + s2.slice(0, 4) : ''; }

  /** A obra FINALIZADA, só para leitura: cabeçalho, "Dados da planilha" e os documentos que a venda já tem. Nada aqui grava, exceto o Trazer do ADM. */
  function desenharFinalizada(d, alvo, card) {
    var raiz = el('div');
    var cab = el('div', 'jor-cab');
    cab.appendChild(el('span', 'jor-num', d.codigo || '*'));
    var info = d.card || d.cabecalho || {};
    var t = el('div', 'jor-cab-t'); t.appendChild(el('b', '', info.cliente || ''));
    t.appendChild(el('span', '', [info.cidade, info.vendedor ? 'Vendido por ' + nomeBonito(info.vendedor) : ''].filter(Boolean).join(' · ')));
    cab.appendChild(t);
    cab.appendChild(el('span', 'jor-fin-tag', 'Finalizada'));
    add(cab, btn('Clientes', '', function () { L.aba = 'finalizadas'; abrirLista(); }));
    if (d.pode && d.pode.trazer && card) add(cab, btn('Trazer para a jornada', '', function () { trazerDialogo(card); }));
    raiz.appendChild(cab);
    raiz.appendChild(el('p', 'jor-nota', 'Venda de antes da jornada. Abre só para leitura: sem cobrança, sem mensagem e sem edição.'));

    var bl = el('div', 'jor-bloco'); bl.appendChild(el('div', 'jor-bloco-t', 'Dados da planilha'));
    if (d.planilha && d.planilha.campos && d.planilha.campos.length) {
      var dl = el('dl', 'jor-dl');
      d.planilha.campos.forEach(function (c) { dl.appendChild(el('dt', '', c.rotulo)); dl.appendChild(el('dd', '', c.valor)); });
      bl.appendChild(dl);
    } else if (d.planilha) bl.appendChild(el('p', 'jor-nota', 'A planilha não tem dados preenchidos para esta venda.'));
    else bl.appendChild(el('p', 'jor-nota', d.planilha_aviso || 'Sem dados da planilha para esta venda.'));
    raiz.appendChild(bl);

    if (card) {
      var bd = el('div', 'jor-bloco'); bd.appendChild(el('div', 'jor-bloco-t', 'Documentos e anexos'));
      var lista = el('p', 'jor-nota', 'Carregando…'); bd.appendChild(lista);
      raiz.appendChild(bd);
      api('/gerador/clientes/vendasolar/' + encodeURIComponent(card) + '/docs', 'GET').then(function (r) {
        if (String(O.card) !== String(card) || !lista.isConnected) return;
        if (!(r.status === 200 && r.json && r.json.ok !== false && Array.isArray(r.json.arquivos))) { lista.textContent = msgDe(r, 'Não consegui abrir os documentos agora.'); return; }
        var rot = {};
        (r.json.slots || []).forEach(function (sl) { rot[sl.key || sl.chave] = sl.label || sl.rotulo || sl.key; });
        if (!r.json.arquivos.length) { lista.textContent = 'Esta venda não tem documentos anexados.'; return; }
        var ul = el('ul', 'jor-docs');
        r.json.arquivos.forEach(function (a) {
          var li = el('li');
          var nomeArq = a.rotulo || rot[a.slot] || a.slot;
          if (a.url) { var ln = el('a', '', nomeArq); ln.href = a.url; ln.target = '_blank'; ln.rel = 'noopener noreferrer'; li.appendChild(ln); } else li.appendChild(document.createTextNode(nomeArq));
          if (a.em) li.appendChild(el('span', 'jor-nota', ' · ' + dataBr(a.em)));
          ul.appendChild(li);
        });
        lista.replaceWith(ul);
      });
    }
    alvo.replaceChildren(raiz);
  }

  /** Linha só da planilha (sem card): abre por código, só para leitura. */
  function abrirPlanilha(codigo) {
    injetarCss();
    var c = corpo(); if (!c) return;
    sairDaObra(); O.card = null;
    var no = el('div'); no.id = 'jor-obra'; no.appendChild(el('p', 'jor-nota', 'Carregando…'));
    c.replaceChildren(no);
    api('/gerador/jornada-solar/planilha/' + encodeURIComponent(codigo), 'GET').then(function (r) {
      if (!no.isConnected) return;
      if (r.status === 200 && r.json && r.json.abrir_card) { abrirObra(r.json.abrir_card); return; }
      if (r.status === 200 && r.json && r.json.ok !== false && r.json.finalizada) { desenharFinalizada(r.json, no, null); return; }
      no.replaceChildren(el('p', 'jor-erro', msgDe(r, 'Não consegui abrir esta venda agora.')), btn('Voltar para Clientes', '', abrirLista));
    });
  }

  function releia() {
    if (O.debounce) clearTimeout(O.debounce);
    O.debounce = setTimeout(function () { O.debounce = 0; if (O.card) carregarObra(); }, 400);
  }

  function montarQuadro() {
    var d = O.dados; if (!d || !O.vdcNo || typeof vdcDetalhe !== 'function') return;
    var semTrello = atualEtapa() !== 3;
    var chave = O.card + ':' + (semTrello ? 'sem' : 'com');
    if (O.vdcChave === chave) return;
    if (O.vdcChave && typeof vdcFechar === 'function') vdcFechar(O.vdcNo);
    O.vdcChave = chave;
    vdcDetalhe({ id: d.card.id, status: 'fechou', created_by: d.card.created_by, cliente_nome: d.card.cliente, cliente_telefone: '', cidade: d.card.cidade, vendedor_nome: d.card.vendedor },
      { alvo: O.vdcNo, semFechamento: true, semTrello: semTrello, lerSozinho: true, aoMudar: releia });
    O.vdcNo.hidden = false;
  }

  /** Etiqueta do desenho: tipo auto, ok, av (falta) ou er. */
  function etq(txt, tipo) { return el('span', 'jor-etq' + (tipo ? ' jor-etq-' + tipo : ''), txt); }
  /** "dd/mm às hh:mm" no horário de Brasília. */
  function quando(iso) {
    var dt = new Date(iso); if (isNaN(dt.getTime())) return '';
    try {
      var g = {}; new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(dt).forEach(function (x) { g[x.type] = x.value; });
      return g.day + '/' + g.month + ' às ' + g.hour + ':' + g.minute;
    } catch (e) { return ''; }
  }
  /**
   * O arquivo deste item. Quem diz de onde ele veio é o servidor (origem_slots da obra): dossiê da proposta ou Planilha (#NNNN) são só
   * leitura, com o link quando ele já chegou (o do dossiê vem do quadro; o da Planilha, da ficha). O resto é do card.
   */
  function arquivoDoSlot(chave, id) {
    var org = id != null ? '' : ((O.dados && O.dados.origem_slots && O.dados.origem_slots[chave]) || '');
    var st = (typeof vdcEst !== 'undefined') ? vdcEst : null;
    var temSt = !!(st && String(st.id) === String(O.card) && st.docs);
    // Item com vários arquivos (as contas do excedente): `id` escolhe UM arquivo do item.
    if (id != null) {
      if (!temSt || !Array.isArray(st.docs.arquivos)) return null;
      return st.docs.arquivos.filter(function (a) { return a && a.slot === chave && String(a.id) === String(id); })[0] || null;
    }
    if (org === 'dossie') {
      var dd = (temSt && st.docs.dossie && Array.isArray(st.docs.dossie.arquivos)) ? st.docs.dossie.arquivos.filter(function (a) { return a && a.slot === chave; }) : [];
      return { url: dd.length ? (dd[dd.length - 1].url || '') : '', em: '', fora: 'dossiê da proposta' };
    }
    if (org === 'planilha') {
      var fo = (O.ficha && Array.isArray(O.ficha.documentos_fora)) ? O.ficha.documentos_fora.filter(function (a) { return a && a.slot === chave; }) : [];
      var y = fo.length ? fo[fo.length - 1] : null;
      return { url: (y && y.url) || '', em: (y && y.em) || '', fora: 'planilha' };
    }
    if (!temSt || !Array.isArray(st.docs.arquivos)) return null;
    var l = st.docs.arquivos.filter(function (a) { return a && a.slot === chave; });
    return l.length ? l[l.length - 1] : null;
  }

  // ── Anexos: trocar, apagar e o erro do item ─────────────────────────────────
  // O quadro de documentos (vdcEst) mora no <details> fechado e é quem fala com a API. Aqui a Jornada espera ele carregar, usa as funções dele
  // e mostra o resultado na própria tela. O erro e o "enviando" de cada item moram em O (a obra se redesenha depois de cada gravação).
  function quadroDoCard() { var st = (typeof vdcEst !== 'undefined') ? vdcEst : null; return (st && String(st.id) === String(O.card)) ? st : null; }
  /** Espera o quadro deste card terminar de carregar. Devolve o st, ou null se não carregou ou se `no` saiu da tela. */
  function quadroPronto(no, ms) {
    return new Promise(function (ok) {
      var t0 = Date.now();
      // A 1ª checagem espera um tick: o nó de quem chama ainda está sendo montado, fora da tela.
      setTimeout(function volta() {
        if (no && !no.isConnected) { ok(null); return; }
        var st = quadroDoCard();
        if (st && !st.carregando) { ok(st.docs ? st : null); return; }
        if (Date.now() - t0 > (ms || 25000)) { ok(null); return; }
        setTimeout(volta, 150);
      }, 0);
    });
  }
  /** Monta o quadro se ainda não estiver montado (ele nasce junto da obra) e espera ele carregar. */
  function garantirQuadro() {
    if (!quadroDoCard() && O.anxLinha !== 'eletroposto') { O.vdcChave = ''; montarQuadro(); }   // no eletroposto o quadro é o do diálogo dele: nunca monta o do solar
    return quadroPronto(null, 25000);
  }
  /** Quem pode trocar e apagar é decidido pelo servidor (pode_remover). null enquanto o quadro não carregou. */
  function podeMexer() { var st = quadroDoCard(); return (st && !st.carregando && st.docs) ? !!st.docs.pode : null; }

  /** Manda o arquivo: Trocar (troca=true, o antigo sai na mesma gravação) ou anexar o primeiro. Erro vira linha do item e aviso. */
  function enviarArquivo(chave, arqs, troca, refazer, opc) {
    opc = opc || {}; var ck = opc.ck || chave;   // ck: a chave do estado na tela (item com vários arquivos tem uma por arquivo)
    if (O.ocupSlot[ck]) return;
    var card = String(O.card); var falha = ''; var idsAntes = null;
    delete O.erroSlot[ck];
    O.ocupSlot[ck] = troca ? 'Trocando o arquivo…' : 'Enviando…';
    refazer();
    garantirQuadro().then(function (st) {
      if (!st) { falha = 'Não consegui abrir os documentos agora. Tente de novo.'; return null; }
      idsAntes = idsDoSlot(chave);
      if (troca) {
        var a = arquivoDoSlot(chave, opc.id);
        if (!a || a.fora || a.id == null) { falha = 'Não achei o arquivo atual deste item. Atualize a tela e tente de novo.'; return null; }
        if (typeof window.vdcTrocarEnviar !== 'function') { falha = 'Não consegui trocar agora. Atualize a página.'; return null; }
        return window.vdcTrocarEnviar(st, a, arqs[0]).then(function (r) { if (!r || !r.ok) falha = (r && r.erro) || 'Não consegui trocar o arquivo agora. O arquivo atual continua no lugar.'; });
      }
      if (typeof window.vdcAnexar !== 'function') { falha = 'Não consegui anexar agora. Atualize a página.'; return null; }
      return window.vdcAnexar(st, { chave: chave }, arqs).then(function () {
        var m = st.msgDoc && st.msgDoc[chave]; var rs = st.resDoc && st.resDoc[chave];
        if (!m && rs && rs.falhas && rs.falhas.length) m = rs.falhas[0].msg;
        if (m) falha = m;
      });
    }).catch(function () { falha = 'Não consegui enviar agora. Tente de novo.'; }).then(function () {
      delete O.ocupSlot[ck];
      if (falha) { if (String(O.card) === card) O.erroSlot[ck] = falha; toast(falha); }
      // CNH e conta de luz: o servidor lê o documento sozinho depois do upload. A tela espera a ficha do cliente mudar,
      // mas só quando há campo vazio para preencher e o arquivo é novo (arquivo repetido não cria linha nova no item: nada novo para ler).
      if (!falha && String(O.card) === card && leSlot(chave)) {
        var idsDepois = idsDoSlot(chave);
        var repetido = !troca && !!idsAntes && !!idsDepois && idsDepois.every(function (i) { return idsAntes.indexOf(i) >= 0; });
        depoisDoUpload(chave, repetido);
      }
      if (String(O.card) === card) releia();
    });
  }

  /** Apagar: confirma na própria tela (diálogo da Jornada) e só então chama o quadro. */
  function pedirApagar(chave, rotulo, id, ck) {
    ck = ck || chave;
    var card = String(O.card);
    var a0 = arquivoDoSlot(chave, id);
    var nome = (a0 && !a0.fora && (id != null ? (a0.nome || a0.rotulo) : (a0.rotulo || a0.nome))) || rotulo;   // item com vários arquivos: o nome do arquivo, que é o que a pessoa vê na linha
    var dlgEl = null;
    var id0 = (a0 && !a0.fora && a0.id != null) ? String(a0.id) : '';   // o arquivo que a pessoa viu no diálogo: é ele que sai, nenhum outro
    dialogo('Apagar arquivo', function (c) {
      c.appendChild(el('p', 'jor-nota', 'Apagar "' + nome + '"? O arquivo é apagado e não dá para desfazer.'));
      var info = el('p', 'jor-erro'); info.setAttribute('role', 'alert'); c.appendChild(info);
      return {};
    }, 'Apagar', function (b, c) {
      var info = c.querySelector('.jor-erro'); info.textContent = '';
      b.disabled = true; b.textContent = 'Apagando…';
      garantirQuadro().then(function (st) {
        if (!st) return { ok: false, erro: 'Não consegui abrir os documentos agora. Tente de novo.' };
        var a = arquivoDoSlot(chave, id);
        if (!id0 || !a || a.fora || a.id == null) return { ok: false, erro: 'Não achei este arquivo. Atualize a tela.' };
        if (String(a.id) !== id0) return { ok: false, erro: 'Este item mudou desde que você abriu o aviso. Feche, confira o arquivo e tente de novo.' };
        if (typeof window.vdcExcluirJa !== 'function') return { ok: false, erro: 'Não consegui apagar agora. Atualize a página.' };
        return window.vdcExcluirJa(st, a);
      }).catch(function () { return { ok: false, erro: 'Não consegui apagar agora. Tente de novo.' }; }).then(function (r) {
        if (r && r.ok) { delete O.erroSlot[ck]; if (dlgEl && dlgEl.isConnected) fecharDlg(); if (String(O.card) === card) releia(); return; }
        if (!b.isConnected) return;
        b.disabled = false; b.textContent = 'Apagar'; info.textContent = (r && r.erro) || 'Não consegui apagar agora. Tente de novo.';
      });
    });
    dlgEl = document.querySelector('.jor-dlg');   // o diálogo é este: se a pessoa o fechar e abrir outro, o sucesso daqui não fecha o novo
  }

  /** O seletor de arquivo: um rótulo que abre o seletor do aparelho. `aoEscolher(arquivos)` roda quando a pessoa escolhe. */
  function seletor(rot, aceita, camera, cls, ariaRot, aoEscolher) {
    var lab = el('label', cls, rot);
    var inp = el('input'); inp.type = 'file'; inp.accept = aceita; inp.style.display = 'none'; if (camera) inp.setAttribute('capture', 'environment');
    inp.setAttribute('aria-label', rot + ': ' + ariaRot);
    inp.addEventListener('change', function () {
      var arqs = Array.prototype.slice.call(inp.files || []); inp.value = '';
      if (arqs.length) aoEscolher(arqs);
    });
    lab.appendChild(inp); lab.tabIndex = 0;
    lab.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } });
    return lab;
  }
  var ACEITA_PADRAO = 'image/*,application/pdf';
  var ACEITA_KMZ = '.kmz,.kml,application/vnd.google-earth.kmz,application/vnd.google-earth.kml+xml';

  /** Anexo: o mesmo componente em todo lugar. Usa o quadro de documentos montado. Vazio: caixa tracejada com Foto, Arquivo e Print. Preenchido: bloco verde com miniatura, data, Trocar e Apagar.
   *  opts: compacto; id (um arquivo de um item com vários); ck (chave do estado); aceita (só o botão Arquivo, com este filtro: o KMZ).
   *  link (01/12/2026): o item também aceita o link do endereço (Google Maps) no lugar do arquivo; lk = { url, em } salvo; aoMudar redesenha o cartão em volta. */
  function anexo(chave, rotulo, tem, opts) {
    opts = opts || {};
    // nivel: 'ob' (padrão: a api exige) ou 'op' (não trava: diz "Opcional"). semContorno: quem contorna é o cartão em volta.
    var nivel = opts.nivel === 'op' ? 'op' : 'ob';
    var ck = opts.ck || (opts.id != null ? chave + '#' + opts.id : chave);
    var aceitaTudo = opts.aceita || ACEITA_PADRAO;
    var linha = el('div', 'jor-anexo');
    function entrada(rot, aceita, camera, cls, troca) {
      return seletor(rot, aceita, camera, cls, rotulo, function (arqs) { enviarArquivo(chave, arqs, !!troca, montar, { id: opts.id, ck: ck }); });
    }
    var esperouQuadro = false;
    if (opts.link) O.linkReg[ck] = { montar: montar, aoMudar: opts.aoMudar || null };
    function montar() {
      linha.replaceChildren();
      if (!opts.compacto) {
        var tp = el('div', 'jor-anexo-topo'); tp.appendChild(el('span', 'jor-rot', rotulo));
        tp.appendChild(tem ? etq('Anexado', 'ok') : etqFalta(opts.rotFalta || (nivel === 'op' ? 'Opcional' : 'Falta'), nivel)); linha.appendChild(tp);
        if (!opts.semContorno) marcaFalta(linha, tem ? '' : nivel);
      }
      if (O.ocupSlot[ck]) { var oc = el('p', 'jor-nota', O.ocupSlot[ck]); oc.setAttribute('role', 'status'); linha.appendChild(oc); return; }
      var lk = opts.link && opts.lk && opts.lk.url ? opts.lk : null;
      var ed = opts.link ? (O.linkEd[ck] || null) : null;
      // Com link salvo, o "tem" pode ser só o link: o arquivo é quem o quadro de documentos conhece. Antes de ele carregar, mostra só o link e redesenha quando chegar.
      var temArq = tem;
      if (tem && lk) {
        temArq = !!arquivoDoSlot(chave, opts.id);
        if (!temArq && podeMexer() === null && !esperouQuadro) { esperouQuadro = true; quadroPronto(linha).then(function (st2) { if (st2 && linha.isConnected) montar(); }); }
      }
      if (temArq) {
        var fora = arquivoDoSlot(chave, opts.id);
        if (fora && fora.fora) {
          // Já existe em outro depósito: mostra, só leitura. Ninguém sobe de novo nem apaga.
          var ok2 = el('div', 'jor-anexo-ok'); var mini2 = el('span', 'jor-anexo-mini');
          if (fora.url && /\.(jpe?g|png|webp|gif)(\?|$)/i.test(String(fora.url))) { var im2 = el('img'); im2.src = fora.url; im2.alt = ''; im2.loading = 'lazy'; im2.width = 44; im2.height = 44; mini2.appendChild(im2); } else mini2.appendChild(icone('ok'));
          ok2.appendChild(mini2);
          var leg2 = el('span', 'jor-anexo-leg'); leg2.appendChild(el('b', '', 'Anexado')); var dt2 = fora.em ? dataBr(fora.em) : ''; if (dt2) leg2.appendChild(el('small', '', dt2));
          leg2.appendChild(veio({ rotulo: fora.fora })); ok2.appendChild(leg2);
          if (fora.url && /^https:\/\//.test(fora.url)) { var ab2 = el('a', 'jor-anexo-trocar', 'Abrir'); ab2.href = fora.url; ab2.target = '_blank'; ab2.rel = 'noopener noreferrer'; ok2.appendChild(ab2); }
          linha.appendChild(ok2);
        } else {
          var ok = el('div', 'jor-anexo-ok');
          var mini = el('span', 'jor-anexo-mini'); var arq = fora;
          if (arq && arq.url && /\.(jpe?g|png|webp|gif)(\?|$)/i.test(String(arq.nome || arq.url))) { var im = el('img'); im.src = arq.url; im.alt = ''; im.loading = 'lazy'; im.width = 44; im.height = 44; mini.appendChild(im); } else mini.appendChild(icone('ok'));
          ok.appendChild(mini);
          var leg = el('span', 'jor-anexo-leg'); leg.appendChild(el('b', '', (arq && (arq.nome || arq.rotulo)) || 'Anexado'));
          var dt = arq && arq.em ? dataBr(arq.em) : ''; if (dt) leg.appendChild(el('small', '', dt));
          ok.appendChild(leg);
          // Trocar e Apagar: quem pode é o servidor (pode_remover). Antes do quadro carregar, o Trocar já aparece e o Apagar chega junto com a resposta.
          var acoes = el('span', 'jor-anexo-acoes'); var pode = podeMexer();
          var troc = pode === false ? null : entrada('Trocar', aceitaTudo, false, 'jor-anexo-trocar', true);
          if (troc) acoes.appendChild(troc);
          var apagar = function () {
            var b = el('button', 'jor-anexo-trocar jor-anexo-apagar', 'Apagar'); b.type = 'button'; b.setAttribute('aria-label', 'Apagar arquivo: ' + rotulo);
            b.addEventListener('click', function () { pedirApagar(chave, rotulo, opts.id, ck); });
            return b;
          };
          if (pode === true) acoes.appendChild(apagar());
          else if (pode === null) {
            quadroPronto(acoes).then(function (st2) {
              if (!st2 || !acoes.isConnected) return;
              if (!st2.docs.pode) { if (troc && troc.parentNode) troc.parentNode.removeChild(troc); return; }
              var a2 = arquivoDoSlot(chave, opts.id);
              if (a2 && !a2.fora && a2.id != null) acoes.appendChild(apagar());
            });
          }
          if (acoes.firstChild || pode === null) ok.appendChild(acoes);
          linha.appendChild(ok);
        }
      }
      if (ed) linha.appendChild(editorLink(chave, ck, ed));
      else if (lk) linha.appendChild(blocoLink(chave, ck, rotulo, lk));
      else if (!temArq) {
        var bts = el('div', 'jor-anexo-bts' + (opts.umBotao ? ' um' : ''));
        if (opts.umBotao) {
          // Linha compacta (04/12/2026): um Anexar só. O seletor do aparelho já oferece câmera, galeria e arquivos.
          var um = entrada('Anexar', aceitaTudo, false, 'jor-anexo-bt jor-anexo-um'); um.setAttribute('role', 'button'); um.setAttribute('aria-label', 'Anexar: ' + rotulo);
          bts.appendChild(um);
        } else if (opts.aceita) add(bts, entrada('Arquivo', aceitaTudo, false, 'jor-anexo-bt'));
        else add(bts, entrada('Foto', 'image/*', true, 'jor-anexo-bt'), entrada('Arquivo', aceitaTudo, false, 'jor-anexo-bt'), entrada('Print', 'image/*', false, 'jor-anexo-bt'));
        if (opts.link) {   // colar o link = a mesma permissão do botão Arquivo (o link substitui o envio)
          var cl = el('button', 'jor-anexo-bt', 'Colar link'); cl.type = 'button'; cl.setAttribute('data-lk', 'colar'); cl.setAttribute('aria-label', 'Colar o link do Google Maps: ' + rotulo);
          cl.addEventListener('click', function () { abrirEditorLink(ck, '', 'colar'); });
          bts.appendChild(cl);
        }
        linha.appendChild(bts);
      }
      if (O.erroSlot[ck]) { var er = el('p', 'jor-erro jor-anexo-msg', O.erroSlot[ck]); er.setAttribute('role', 'alert'); linha.appendChild(er); }
      // Depois de salvar, apagar ou cancelar, o foco volta para o botão certo (o redesenho troca os nós).
      // Vale por uns segundos: o recarregar da obra logo depois redesenha tudo de novo, e o foco perdido volta para o mesmo botão.
      if (O.linkFoco && O.linkFoco.ck === ck) {
        if (Date.now() > O.linkFoco.ate) O.linkFoco = null;
        else {
          var alvo = O.linkFoco.alvo;
          setTimeout(function () {
            var ae = document.activeElement; if (ae && ae !== document.body && ae.isConnected) return;   // a pessoa já foi para outro lugar
            var x = linha.querySelector('[data-lk="' + alvo + '"]') || linha.querySelector('[data-lk]'); if (x && x.isConnected) x.focus();
          }, 0);
        }
      }
    }
    montar();
    return linha;
  }

  // ── Link do endereço no lugar do arquivo (KMZ do local, 01/12/2026) ─────────────
  /** O item aceita link? A api marca `link: true` no item (da etapa ou do catálogo do quadro). Sem a marca, só o KMZ. */
  function aceitaLink(chave, et) {
    var it = et && Array.isArray(et.itens) ? et.itens.filter(function (i) { return i && i.chave === chave; })[0] : null;
    if (it && it.link === true) return true;
    var st = quadroDoCard(); var s = st && st.docs && Array.isArray(st.docs.slots) ? st.docs.slots.filter(function (x) { return x && x.chave === chave; })[0] : null;
    if (s && s.link === true) return true;
    return chave === 'kmz';
  }
  /** "maps.app.goo.gl/AbC12" ou "google.com/maps/place/Rua Goiás, 845…": host e começo do caminho, curto. */
  function urlCurta(u) {
    var s0 = String(u || '').trim(); var t = s0; var q = '';
    try {
      var x = new URL(s0); var cam = x.pathname || '';
      try { cam = decodeURIComponent(cam); } catch (e) {}
      t = x.host.replace(/^www\./, '') + (cam && cam !== '/' ? cam.replace(/\+/g, ' ') : '');
      q = (x.searchParams.get('q') || '').trim();
    } catch (e) {}
    t = t.length > 38 ? t.slice(0, 37).replace(/\s+$/, '') + '…' : t;
    // Link de coordenadas (google.com/maps?q=-18.9186,-48.2772): o valor de q diz onde é.
    return q ? t + ' · ' + (q.length > 24 ? q.slice(0, 23).replace(/\s+$/, '') + '…' : q) : t;
  }
  /** Redesenha o anexo do item (o último desenhado). `cartao`: redesenha o cartão inteiro (selo e contorno mudam junto). */
  function repintaLink(ck, cartao) {
    var r = O.linkReg[ck]; if (!r) return;
    if (cartao && r.aoMudar) r.aoMudar(); else r.montar();
  }
  function abrirEditorLink(ck, valor, volta) {
    O.linkFoco = null; O.linkEd[ck] = { valor: valor || '', erro: '', enviando: false, foco: true, volta: volta };
    repintaLink(ck);
  }
  function fecharEditorLink(ck) {
    var ed = O.linkEd[ck]; if (!ed || ed.enviando) return;
    delete O.linkEd[ck]; O.linkFoco = { ck: ck, ate: Date.now() + 6000, alvo: ed.volta || 'colar' };
    repintaLink(ck);
  }
  /** O campo do link, dentro da própria caixa: Enter salva, Esc cancela, erro da api embaixo. */
  function editorLink(chave, ck, ed) {
    var f = el('form', 'jor-lk-ed'); f.noValidate = true;
    var idIn = 'jor-lk-' + String(ck).replace(/[^a-z0-9_-]/gi, '_'); var idEr = idIn + '-er';
    var lb = el('label', 'jor-lk-rot', 'Link do Google Maps'); lb.htmlFor = idIn;
    var inp = el('input', 'jor-in'); inp.id = idIn; inp.type = 'url'; inp.name = 'link'; inp.inputMode = 'url'; inp.autocomplete = 'off'; inp.spellcheck = false;
    inp.setAttribute('autocapitalize', 'off'); inp.setAttribute('enterkeyhint', 'done');
    inp.placeholder = 'Cole o link do Google Maps…'; inp.value = ed.valor || ''; inp.readOnly = !!ed.enviando;
    var er = el('p', 'jor-erro jor-anexo-msg', ed.erro || ''); er.id = idEr; er.setAttribute('role', 'alert'); if (!ed.erro) er.hidden = true;
    if (ed.erro) { inp.setAttribute('aria-invalid', 'true'); inp.setAttribute('aria-describedby', idEr); }
    inp.addEventListener('input', function () {
      ed.valor = inp.value;
      if (ed.erro) { ed.erro = ''; er.textContent = ''; er.hidden = true; inp.removeAttribute('aria-invalid'); inp.removeAttribute('aria-describedby'); }
    });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecharEditorLink(ck); } });
    inp.addEventListener('focus', function () { ed.foco = true; });
    // Se o redesenho tirou o campo da tela, o foco continua "nele": o campo novo pega o foco de volta.
    inp.addEventListener('blur', function () { setTimeout(function () { if (inp.isConnected) ed.foco = document.activeElement === inp; }, 0); });
    var bts = el('div', 'jor-lk-bts');
    var sv = el('button', 'jor-btn jor-btn-pri'); sv.type = 'submit';
    if (ed.enviando) { sv.disabled = true; sv.setAttribute('aria-busy', 'true'); sv.appendChild(el('i', 'jor-lk-gira')); sv.appendChild(document.createTextNode('Salvando…')); }
    else sv.textContent = 'Salvar';
    var cc = btn('Cancelar', '', function () { fecharEditorLink(ck); }); cc.disabled = !!ed.enviando;
    add(bts, sv, cc);
    f.addEventListener('submit', function (e) { e.preventDefault(); salvarLink(chave, ck, inp.value); });
    add(f, lb, inp, bts, er);
    if (ed.foco) setTimeout(function () { if (inp.isConnected && document.activeElement !== inp) inp.focus(); }, 0);
    return f;
  }
  /** O link salvo: o mesmo bloco verde do arquivo anexado, com Abrir, Trocar e Apagar. */
  function blocoLink(chave, ck, rotulo, lk) {
    var ok = el('div', 'jor-anexo-ok jor-lk-ok');
    var mini = el('span', 'jor-anexo-mini'); mini.appendChild(icone('pin')); ok.appendChild(mini);
    var leg = el('span', 'jor-anexo-leg'); leg.appendChild(el('b', '', 'Link do local'));
    var sm = el('small', 'jor-lk-url', urlCurta(lk.url)); sm.title = lk.url; leg.appendChild(sm); ok.appendChild(leg);
    var acoes = el('span', 'jor-anexo-acoes');
    if (/^https?:\/\//i.test(lk.url)) {
      var ab = el('a', 'jor-anexo-trocar', 'Abrir'); ab.href = lk.url; ab.target = '_blank'; ab.rel = 'noopener noreferrer'; ab.setAttribute('aria-label', 'Abrir o link do local em nova aba');
      acoes.appendChild(ab);
    }
    // Trocar o link = a permissão de anexar (sempre aparece, como o Arquivo). Apagar = a de apagar arquivo (pode_remover), na mesma regra do Apagar do arquivo.
    var pode = podeMexer();
    var tr = el('button', 'jor-anexo-trocar', 'Trocar'); tr.type = 'button'; tr.setAttribute('data-lk', 'trocar'); tr.setAttribute('aria-label', 'Trocar o link: ' + rotulo);
    tr.addEventListener('click', function () { abrirEditorLink(ck, lk.url, 'trocar'); });
    acoes.appendChild(tr);
    var apagar = function () {
      var ap = el('button', 'jor-anexo-trocar jor-anexo-apagar', 'Apagar'); ap.type = 'button'; ap.setAttribute('data-lk', 'apagar'); ap.setAttribute('aria-label', 'Apagar o link: ' + rotulo);
      ap.addEventListener('click', function () { pedirApagarLink(chave, ck); });
      return ap;
    };
    if (pode === true) acoes.appendChild(apagar());
    else if (pode === null) quadroPronto(acoes).then(function (st2) { if (st2 && acoes.isConnected && st2.docs && st2.docs.pode) acoes.appendChild(apagar()); });
    ok.appendChild(acoes);
    return ok;
  }
  /** Marca o item na obra que está na tela (a api confirma no recarregar logo depois). */
  function itemLocal(chave, feito) {
    var d = O.dados; if (!d || !Array.isArray(d.etapas)) return;
    d.etapas.forEach(function (e) { (e.itens || []).forEach(function (i) { if (i && i.chave === chave) i.feito = feito; }); });
  }
  function salvarLink(chave, ck, valor) {
    var ed = O.linkEd[ck]; if (!ed || ed.enviando) return;
    var v = String(valor || '').trim(); ed.valor = v; ed.foco = true;
    if (!v) { ed.erro = 'Cole o link do Google Maps antes de salvar.'; repintaLink(ck); return; }
    var card = String(O.card);
    ed.enviando = true; ed.erro = ''; repintaLink(ck);
    garantirQuadro().then(function (st) {
      if (!st) return { ok: false, erro: 'Não consegui abrir os documentos agora. Tente de novo.' };
      if (typeof window.vdcLinkSalvar !== 'function') return { ok: false, erro: 'Não consegui salvar agora. Atualize a página.' };
      return window.vdcLinkSalvar(st, chave, v);
    }).catch(function () { return { ok: false, erro: 'Não consegui salvar o link agora. Tente de novo.' }; }).then(function (r) {
      if (String(O.card) !== card || O.linkEd[ck] !== ed) return;
      if (r && r.ok) {
        delete O.linkEd[ck];
        var d = O.dados;
        if (d) { d.links = d.links || {}; d.links[chave] = (r.link && r.link.url) ? r.link : { url: v }; d.slots = d.slots || {}; d.slots[chave] = true; itemLocal(chave, true); }
        O.linkFoco = { ck: ck, ate: Date.now() + 6000, alvo: 'trocar' };
        repintaLink(ck, true);
        return;
      }
      ed.enviando = false; ed.erro = (r && r.erro) || 'Não consegui salvar o link agora. Tente de novo.';
      repintaLink(ck);
    });
  }
  /** Apagar o link: confirma no diálogo da Jornada, como o arquivo. O arquivo do item (se houver) fica. */
  function pedirApagarLink(chave, ck) {
    var card = String(O.card); var dlgEl = null;
    dialogo('Apagar link', function (c) {
      c.appendChild(el('p', 'jor-nota', 'Apagar o link do local? Dá para colar outro depois.'));
      var info = el('p', 'jor-erro'); info.setAttribute('role', 'alert'); c.appendChild(info);
      return {};
    }, 'Apagar', function (b, c) {
      var info = c.querySelector('.jor-erro'); info.textContent = '';
      b.disabled = true; b.textContent = 'Apagando…';
      garantirQuadro().then(function (st) {
        if (!st) return { ok: false, erro: 'Não consegui abrir os documentos agora. Tente de novo.' };
        if (typeof window.vdcLinkApagar !== 'function') return { ok: false, erro: 'Não consegui apagar agora. Atualize a página.' };
        return window.vdcLinkApagar(st, chave);
      }).catch(function () { return { ok: false, erro: 'Não consegui apagar o link agora. Tente de novo.' }; }).then(function (r) {
        if (r && r.ok) {
          if (dlgEl && dlgEl.isConnected) fecharDlg();
          if (String(O.card) !== card) return;
          var d = O.dados; var temArq = !!arquivoDoSlot(chave);
          if (d) { if (d.links) delete d.links[chave]; if (d.slots && !temArq) d.slots[chave] = false; if (!temArq) itemLocal(chave, false); }
          O.linkFoco = { ck: ck, ate: Date.now() + 6000, alvo: temArq ? 'trocar' : 'colar' };
          repintaLink(ck, true);
          return;
        }
        if (!b.isConnected) return;
        b.disabled = false; b.textContent = 'Apagar'; info.textContent = (r && r.erro) || 'Não consegui apagar o link agora. Tente de novo.';
      });
    });
    dlgEl = document.querySelector('.jor-dlg');
  }

  function blocoTitulo(t, itens) {
    var falta = itens ? itens.filter(function (i) { return !i.feito && !opc(i); }).length : 0;
    var faltaOp = itens ? itens.filter(function (i) { return !i.feito && opc(i); }).length : 0;
    var h = el('div', 'jor-bloco-t'); h.appendChild(el('span', '', t));
    if (itens) { var em = el('em', 'jor-etq jor-etq-' + (falta ? 'fo' : faltaOp ? 'fp' : 'ok'), falta ? 'Falta ' + falta : faltaOp ? 'Opcional' : 'Completo'); h.appendChild(em); }
    return h;
  }

  /** A etapa da vez: a do fase2 (que conhece as etapas 4 a 8) quando ele respondeu; senão a da Fase 1. */
  function atualEtapa() {
    if (O.fase2 && Array.isArray(O.fase2.etapas) && typeof O.fase2.etapa_atual === 'number') return O.fase2.etapa_atual;
    return (O.dados && O.dados.etapa_atual) || 0;
  }
  /** As 9 etapas: 1 a 3 e a 9 da Fase 1; 4 a 8 do fase2 (por n), quando ele respondeu. */
  function etapasMescladas() {
    var d = O.dados; var f2 = O.fase2;
    return d.etapas.map(function (e) {
      if (e.n < 4 || e.n > 8 || !f2) return e;
      var x = f2.etapas.filter(function (y) { return y.n === e.n; })[0];
      return x ? Object.assign({}, e, x) : e;
    });
  }

  function concluir(etapa, botao) {
    botao.disabled = true; O.msg = '';
    api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + (etapa >= 4 ? '/etapa-obra' : '/etapa'), 'POST', { etapa: etapa }, 200000).then(function (r) {
      if (r.status === 200 && r.json.ok !== false) {
        O.painel = null; O.aba = null;   // a página abre no passo que o concluir liberou
        var num = r.json.numero;
        if (etapa === 2 && num && num.ok === false) toast('Etapa concluída. O número da obra ainda não saiu: use Tentar o número de novo.');
        else toast(etapa === 8 ? 'Obra finalizada.' : 'Etapa concluída.');
        if (etapa === 8 && window.Jornada.extras.bookPdf) window.Jornada.extras.bookPdf(O.card, null, { silencioso: true });
        carregarObra();
      } else { O.msg = msgDe(r, 'Não consegui concluir agora.'); botao.disabled = false; desenharObra(); }
    });
  }
  function esperar(corpoPedido, etapa) {
    api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + (etapa >= 4 ? '/esperar-obra' : '/esperar'), 'POST', corpoPedido).then(function (r) {
      if (r.status === 200 && r.json.ok !== false) { carregarObra(); return; }
      toast(msgDe(r, 'Não consegui agora. Tente de novo.'));
    });
  }
  function esperarDialogo(etapa) {
    dialogo('Esperando', function (c) {
      var m = el('select', 'jor-sel'); m.setAttribute('aria-label', 'Motivo');
      [['cliente', 'Cliente'], ['cemig', 'Cemig'], ['fornecedor', 'Fornecedor'], ['banco', 'Banco']].forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; m.appendChild(op); });
      var dt = el('input', 'jor-in'); dt.type = 'date'; dt.setAttribute('aria-label', 'Até quando');
      var hoje = O.dados && O.dados.hoje; if (hoje) dt.min = hoje;
      add(c, el('label', 'jor-nota', 'Motivo'), m, el('label', 'jor-nota', 'Até quando'), dt);
      var info = el('p', 'jor-erro'); c.appendChild(info);
      return { foco: m };
    }, 'Salvar', function (b, c) {
      var m = c.querySelector('select').value; var dt = c.querySelector('input').value; var info = c.querySelector('.jor-erro');
      if (!dt) { info.textContent = 'Escolha a data.'; return; }
      b.disabled = true;
      api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + (etapa >= 4 ? '/esperar-obra' : '/esperar'), 'POST', { motivo: m, ate: dt }).then(function (r) {
        if (r.status === 200 && r.json.ok !== false) { fecharDlg(); carregarObra(); return; }
        b.disabled = false; info.textContent = msgDe(r, 'Não consegui agora.');
      });
    });
  }
  function cancelarDialogo(card, depois) {
    dialogoMotivo('Venda cancelada', 'Salvar', function (motivo) {
      return api('/gerador/jornada-solar/obra/' + encodeURIComponent(card) + '/cancelar', 'POST', { motivo: motivo }).then(function (r) {
        if (r.status === 200 && r.json.ok !== false) { if (depois) depois(); return { ok: true }; }
        return { ok: false, erro: msgDe(r, 'Não consegui cancelar agora.') };
      });
    });
  }
  function desfazerDialogo() {
    dialogoMotivo('Desfazer o cancelamento', 'Salvar', function (motivo) {
      return api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + '/descancelar', 'POST', { motivo: motivo }).then(function (r) {
        if (r.status === 200 && r.json.ok !== false) { carregarObra(); return { ok: true }; }
        return { ok: false, erro: msgDe(r, 'Não consegui agora.') };
      });
    });
  }

  // ── Etapa 1 ─────────────────────────────────────────────────────────────────
  function itemFeito(et, chave) { var x = et.itens.filter(function (i) { return i.chave === chave; })[0]; return !!(x && x.feito); }
  function cidadeUF(c) { return String(c || '').replace(/\s+-\s+/, '-').trim(); }
  /** Campo rotulado do desenho: rótulo (com etiqueta opcional) em cima, o controle embaixo. */
  function campoRot(rot, ctl, etiq, larga) {
    var c = el('div', 'jor-campo' + (larga ? ' jor-campo-larga' : ''));
    var r = el('div', 'jor-campo-rot'); r.appendChild(document.createTextNode(rot)); if (etiq) r.appendChild(etiq);
    c.appendChild(r); c.appendChild(ctl); return c;
  }
  function subTitulo(txt, etiq) { var t = el('div', 'jor-sub-t'); t.appendChild(el('span', '', txt)); if (etiq) t.appendChild(etiq); return t; }

  /** A recusa do PUT /venda em palavras. 403 com o kit no pedido: a recusa é de editar a venda, então a frase não fala só do valor. */
  function erroDaVenda(r, pedido) {
    if (r && r.status === 403 && pedido && pedido.kit !== undefined) return 'Você não pode alterar a venda deste cliente.';
    return msgDe(r, 'Não consegui salvar agora.');
  }
  /** O formulário do bloco "Você confirma". O formato do PUT /venda é o mesmo de sempre: valor, kit, prazo, nota, desconto e de 1 a 6 formas de pagamento. */
  /** Preencher: as sugestões da ficha para um formulário (sempre um objeto). */
  function sugs(form) { var f = O.ficha && O.ficha.sugestoes; return (f && f[form]) || {}; }
  /** A marca discreta "Veio de: <fonte>". Sai no primeiro toque da pessoa no campo. */
  function veio(s, inp) {
    var m = el('span', 'jor-auto', 'Veio de: ' + String((s && s.rotulo) || ''));
    if (inp) inp.addEventListener('input', function () { if (m.parentNode) m.parentNode.removeChild(m); }, { once: true });
    return m;
  }
  /** opc (04/12/2026, a venda fechada do passo 1): kit (o formulário do kit vendido vem primeiro e vai no mesmo PUT) e cancelar (o botão Cancelar ao lado do Salvar). */
  function formVenda(pai, d, onSalvo, et, opc) {
    opc = opc || {};
    var kitEd = opc.kit ? editorKit(d) : null;
    var v = d.venda || { valor_centavos: 0, pagamento: [], desconto_centavos: null, prazo_prometido: '', nota: '', kit_confirmado: false };
    var f = el('div'); var info = el('p', 'jor-erro'); info.setAttribute('role', 'status');
    var valor = el('input', 'jor-in'); valor.type = 'text'; valor.inputMode = 'decimal'; valor.setAttribute('aria-label', 'Valor vendido'); valor.value = v.valor_centavos ? (v.valor_centavos / 100).toFixed(2).replace('.', ',') : '';
    var desc = el('input', 'jor-in'); desc.type = 'text'; desc.inputMode = 'decimal'; desc.setAttribute('aria-label', 'Desconto dado'); desc.value = v.desconto_centavos ? (v.desconto_centavos / 100).toFixed(2).replace('.', ',') : '';
    var prazo = el('input', 'jor-in'); prazo.type = 'text'; prazo.maxLength = 200; prazo.setAttribute('aria-label', 'Prazo prometido ao cliente'); prazo.value = v.prazo_prometido || '';
    var nota = el('textarea', 'jor-ta'); nota.maxLength = 500; nota.setAttribute('aria-label', 'Nota da negociação'); nota.value = v.nota || '';
    var etPrazo = etq('Falta', 'av'); var trava = el('span', 'jor-nota', 'Trava a etapa.'); trava.style.margin = '0';
    var etValor = etq('Falta', 'av');
    // Preencher: sem venda gravada, o que já existe (proposta, ou planilha para quem a vê) abre no campo vazio, com a marca.
    var sv = d.venda ? {} : sugs('venda');
    function pre(inp, s, txt) { if (!s || inp.value) return null; inp.value = txt; return veio(s, inp); }
    var mValor = pre(valor, sv.valor_centavos, sv.valor_centavos ? (Number(sv.valor_centavos.valor) / 100).toFixed(2).replace('.', ',') : '');
    var mPrazo = pre(prazo, sv.prazo_prometido, sv.prazo_prometido ? String(sv.prazo_prometido.valor).slice(0, 200) : '');
    var mNota = pre(nota, sv.nota, sv.nota ? String(sv.nota.valor).slice(0, 500) : '');
    var rotValor = el('span'); rotValor.appendChild(etValor); if (mValor) rotValor.appendChild(mValor);
    function marcaFaltas() {
      // A etiqueta tem display próprio (inline-flex) que vence o atributo hidden: some pelo style.display também.
      function mostra(x, on) { x.hidden = !on; x.style.display = on ? '' : 'none'; }
      // Prazo e valor travam a etapa 1 na api (itensDaEtapa): vermelho.
      var pv = !prazo.value.trim(); marcaFalta(prazo, pv ? 'ob' : ''); mostra(etPrazo, pv); mostra(trava, pv);
      var vv = !(cents(valor.value) > 0); marcaFalta(valor, vv ? 'ob' : ''); mostra(etValor, vv);
    }
    var grade = el('div', 'jor-campos');
    add(grade, campoRot('Valor vendido', valor, rotValor), campoRot('Desconto dado', desc),
      campoRot('Prazo prometido ao cliente', prazo, (function () { var s = el('span'); s.appendChild(etPrazo); s.appendChild(document.createTextNode(' ')); s.appendChild(trava); if (mPrazo) s.appendChild(mPrazo); return s; })(), true));
    var pgBox = el('div'); var linhas = [];
    function addLinha(p) {
      var row = el('div', 'jor-pg');
      var fs = el('select', 'jor-sel'); fs.setAttribute('aria-label', 'Forma de pagamento');
      [['pix', 'Pix'], ['ted', 'TED'], ['boleto', 'Boleto'], ['cartao', 'Cartão'], ['financiamento', 'Financiamento'], ['dinheiro', 'Dinheiro']].forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; fs.appendChild(op); });
      fs.value = p ? p.forma : 'pix';
      var vl = el('input', 'jor-in'); vl.type = 'text'; vl.inputMode = 'decimal'; vl.setAttribute('aria-label', 'Valor desta forma'); vl.placeholder = 'Valor'; vl.value = p ? (p.valor_centavos / 100).toFixed(2).replace('.', ',') : '';
      var ob = el('input', 'jor-in'); ob.type = 'text'; ob.maxLength = 60; ob.setAttribute('aria-label', 'Observação'); ob.placeholder = 'Observação curta'; ob.value = p ? p.obs : '';
      add(row, fs, vl, ob); pgBox.appendChild(row);
      var ref = { fs: fs, vl: vl, ob: ob }; linhas.push(ref);
      [fs, vl, ob].forEach(function (x) { x.addEventListener('input', recalc); });
    }
    var FORMAS_OK = ['pix', 'ted', 'boleto', 'cartao', 'financiamento', 'dinheiro'];
    var pgSug = !v.pagamento.length && sv.forma && sv.valor_centavos && FORMAS_OK.indexOf(String(sv.forma.valor)) >= 0 ? [{ forma: String(sv.forma.valor), valor_centavos: Number(sv.valor_centavos.valor), obs: '' }] : null;
    (v.pagamento.length ? v.pagamento : (pgSug || [null])).forEach(addLinha);
    var mais = btn('Mais uma forma', '', function () { if (linhas.length < 6) { addLinha(null); recalc(); } });
    var salvar = btn(opc.kit ? 'Salvar a venda' : 'Salvar', 'jor-btn-pri', function () {
      info.textContent = '';
      var kp = kitEd ? kitEd.patch() : null;
      if (kp && kp.erro) { info.textContent = kp.erro; if (kp.foco) kp.foco.focus(); return; }
      salvar.disabled = true;
      var pedido = {
        valor_centavos: cents(valor.value), kit_confirmado: !!v.kit_confirmado, prazo_prometido: prazo.value.trim(), nota: nota.value.trim(),
        desconto_centavos: desc.value.trim() ? cents(desc.value) : null,
        pagamento: linhas.map(function (l) { return { forma: l.fs.value, valor_centavos: cents(l.vl.value), obs: l.ob.value.trim() }; }),
      };
      if (kp && kp.patch) pedido.kit = kp.patch;   // só o item que mudou; null volta ao da proposta
      api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + '/venda', 'PUT', pedido).then(function (r) {
        if (r.status === 200 && r.json.ok !== false) {
          // Contrato gerado antes da mudança: o aviso da api fica no papel até gerar de novo.
          // Contrato gerado antes da mudança: a api avisa, e a obra relida traz o papel como desatualizado.
          toast(r.json.aviso ? 'Venda salva. ' + r.json.aviso : (opc.kit ? 'Venda salva.' : 'Valor salvo.')); onSalvo();
          return;
        }
        salvar.disabled = false;
        var m = erroDaVenda(r, pedido);
        // O 400 com `campo` (potencia, qtd, modelo): o recado vai para o campo do kit.
        if (kitEd && r.status === 400 && r.json && r.json.campo && kitEd.erroCampo(r.json.campo, m)) { info.textContent = ''; return; }
        info.textContent = m;
      });
    });
    function recalc() {
      var tot = cents(valor.value); var soma = 0; var ok = tot > 0;
      linhas.forEach(function (l) { var c = cents(l.vl.value); if (!(c > 0)) ok = false; else soma += c; });
      salvar.disabled = !(ok && soma === tot);
      info.textContent = tot > 0 && soma !== tot && soma > 0 ? 'As formas somam ' + reais(soma) + '. O valor vendido é ' + reais(tot) + '.' : '';
      marcaFaltas();
    }
    valor.addEventListener('input', recalc); prazo.addEventListener('input', marcaFaltas);
    recalc();
    void et;
    // Duas fontes que discordam: a de baixo aparece como nota (só quem vê as duas recebe a "alt").
    var cv = O.ficha && O.ficha.campos && O.ficha.campos['venda.valor_centavos'];
    var difere = (cv && cv.alt && typeof cv.alt.valor === 'number') ? el('p', 'jor-nota', 'A ' + cv.alt.rotulo + ' diz ' + reais(cv.alt.valor) + '.') : null;
    var acoes = el('div', 'jor-vf-acoes'); acoes.appendChild(salvar);
    if (opc.cancelar) acoes.appendChild(btn('Cancelar', '', opc.cancelar));
    if (kitEd) add(f, subTitulo('Equipamento vendido', ajudaQ('Vale o que foi vendido de verdade. Item diferente da proposta ganha o selo Editado e entra no contrato. Placa de outro modelo pede a potência de cada placa.')), kitEd.no, subTitulo('Valor, pagamento e prazo'));
    add(f, grade, difere, subTitulo('Forma de pagamento', pgSug ? veio(sv.forma) : null), pgBox, mais, subTitulo('Nota da negociação', mNota), nota, info, acoes);
    pai.appendChild(f);
  }

  // ── A página do cliente (19/11/2026): o Resumo e os passos em abas ───────────────────────────────────────────
  // No topo, a barra fixa: Resumo, 1 Documentos, 2 Contrato, 3 Vistoria, 4 Homologação e as etapas da obra (5 a 8).
  // Concluir um passo libera o próximo. Passo travado não abre. Passo feito reabre para editar. A página abre no passo da vez.
  // O Resumo junta o que já está ok: cliente, venda, andamento, documentos recebidos e o caixa. Cada dado aparece num lugar só.
  // A api tem as etapas 1 a 9: a etapa 1 é o passo 1 (desde 04/12/2026 o antigo passo 2 "Contrato e procuração" mora nele), a etapa 2 os passos 2 e 3,
  // a etapa 3 o passo 4. O passo 2 fecha pela tela. Os ids não mudaram (p1, p3, p4, p5): o número sai da posição. Um 'p2' guardado vai para o p1.

  /** O "?" com a explicação longa no title (e no leitor de tela). */
  /**
   * O "?" de ajuda (04/12/2026): um botão que abre um balão curto ao toque (o title não abre no celular).
   * Fecha ao tocar de novo, ao tocar fora ou com Esc (o foco volta para o "?"). Um balão aberto por vez. Alvo de 44 px.
   */
  var Q_ABERTO = null; var Q_SEQ = 0;
  function fecharAjuda(focar) {
    var a = Q_ABERTO; if (!a) return; Q_ABERTO = null;
    a.pop.hidden = true; a.b.setAttribute('aria-expanded', 'false');
    if (focar && a.b.isConnected) a.b.focus();
  }
  function ouvirAjuda() {
    if (O.qOuvindo) return; O.qOuvindo = true;
    document.addEventListener('click', function (e) { if (Q_ABERTO && !Q_ABERTO.w.contains(e.target)) fecharAjuda(false); });
    document.addEventListener('keydown', function (e) { if (Q_ABERTO && e.key === 'Escape') { e.preventDefault(); fecharAjuda(true); } });
  }
  function ajudaQ(txt) {
    var w = el('span', 'jor-q-w');
    var q = el('button', 'jor-q'); q.type = 'button';
    q.appendChild(el('span', 'jor-q-c', '?'));
    var id = 'jor-qp-' + (++Q_SEQ);
    var pop = el('span', 'jor-q-pop', txt); pop.id = id; pop.hidden = true; pop.setAttribute('role', 'note');
    q.setAttribute('aria-label', 'Ajuda'); q.setAttribute('aria-expanded', 'false'); q.setAttribute('aria-controls', id); q.setAttribute('aria-describedby', id);
    q.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (Q_ABERTO && Q_ABERTO.b === q) { fecharAjuda(false); return; }
      fecharAjuda(false); ouvirAjuda();
      pop.hidden = false; q.setAttribute('aria-expanded', 'true'); Q_ABERTO = { b: q, pop: pop, w: w };
      // O balão nunca sai da tela: mede e encosta na borda que sobrar.
      pop.style.left = '';
      try {
        var r = pop.getBoundingClientRect(); var vw = window.innerWidth || document.documentElement.clientWidth || 0;
        if (vw && r.right > vw - 8) pop.style.left = (parseFloat(getComputedStyle(pop).left) - (r.right - (vw - 8))) + 'px';
        else if (r.left < 8) pop.style.left = (parseFloat(getComputedStyle(pop).left) + (8 - r.left)) + 'px';
      } catch (er) { /* sem medida */ }
    });
    w.appendChild(q); w.appendChild(pop);
    return w;
  }
  /** Texto só para o leitor de tela. */
  function srTxt(t) { var s = el('span', '', t); s.style.cssText = 'position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap'; return s; }
  function juntar(l) { return l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1]; }
  /** Primeira letra minúscula para entrar no meio da frase (sigla fica como está). */
  function minus(s) { s = String(s || ''); return /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1); }
  /** Os itens do servidor das etapas 1 a 3 por chave (o passo não depende de em qual etapa a api pôs o item). */
  function itensDe(d, chaves) {
    var out = []; (d.etapas || []).slice(0, 3).forEach(function (e) { (e.itens || []).forEach(function (i) { if (chaves.indexOf(i.chave) >= 0) out.push(i); }); });
    return out;
  }
  function todosFeitos(l) { return l.every(function (i) { return i.feito; }); }
  // ── O que falta (19/11/2026): vermelho quando a api exige (o item vem em itensDaEtapa), amarelo quando falta mas não trava ──
  /** A api manda este item em alguma etapa (1 a 9)? Se manda, ele trava o Concluir. */
  function exigido(chave) { return !!(O.dados && etapasMescladas().some(function (e) { return (e.itens || []).some(function (i) { return i.chave === chave && !opc(i); }); })); }
  /** Contorna o nó: 'ob' (obrigatório, vermelho), 'op' (opcional, amarelo) ou '' (pronto: tira o contorno). */
  function marcaFalta(no, nivel) {
    if (!no) return no;
    no.classList.remove('jor-fx-ob', 'jor-fx-op');
    if (nivel === 'ob' || nivel === 'op') no.classList.add('jor-fx-' + nivel);
    return no;
  }
  /** A etiqueta do que falta: vermelha no obrigatório, âmbar no opcional. */
  function etqFalta(txt, nivel) { return etq(txt, nivel === 'op' ? 'fp' : 'fo'); }
  function irPara(id) {
    var a = document.getElementById(id); if (!a) return;
    var reduz = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    a.scrollIntoView({ behavior: reduz ? 'auto' : 'smooth', block: 'start' });
    try { a.focus({ preventScroll: true }); } catch (e) { /* sem foco */ }
  }
  function quem(c) { var q = c && c.em ? quando(c.em) : ''; return (c && c.por ? ' por ' + nomeBonito(c.por) : '') + (q ? ' em ' + q : ''); }
  function ultimaMarca(d, chaves) { return chaves.map(function (k) { return conf(d, k); }).filter(Boolean).sort(function (a, b) { return String(b.em || '').localeCompare(String(a.em || '')); })[0] || null; }
  function etapaFeita(e, atual) { return !!(e && (e.concluida_em || atual > e.n)); }
  function dataCurta(iso) { return ddmm(String(iso || '').slice(0, 10)); }

  /** O tipo de financiamento: 'nao', 'proprio' ou 'financeira'. O legado 'sim' vale Próprio. Sem resposta, ''. */
  function tipoFin(d) { var f = d && d.financiamento; return f === 'sim' ? 'proprio' : (f === 'proprio' || f === 'financeira' || f === 'nao') ? f : ''; }
  // Os documentos que o banco ou a financeira podem pedir a mais: opcionais, nunca travam o passo. Depois, os que entram só se precisar (avalista, imóvel, titular da homologação).
  var FIN_DOCS = [
    { slot: 'documento_financiamento', rot: 'Documento do titular do financiamento', msg: 'CNH ou documento do titular do financiamento' },
    { slot: 'comprovante_endereco_financiamento', rot: 'Comprovante de endereço do titular do financiamento', msg: 'Comprovante de endereço do titular do financiamento' },
  ];
  // Opcionais do passo 1 que a IA lê: o orçamento, o contrato e a procuração (os dois últimos também no passo 2, o mesmo arquivo).
  var DOCS_LIDOS_OPC = [
    { slot: 'orcamento', rot: 'Orçamento ou proposta' },
  ];
  var OUTROS_DOCS = [
    { slot: 'documento_titular_uc', rot: 'Documento do titular da conta de luz' },
    { slot: 'comprovante_endereco_comprador', rot: 'Comprovante de endereço do cliente' },
    { slot: 'documento_avalista', rot: 'Documento do avalista' },
    { slot: 'comprovante_endereco_avalista', rot: 'Comprovante de endereço do avalista' },
    { slot: 'documento_imovel', rot: 'Documento do imóvel' },
    { slot: 'documento_outra_pessoa', rot: 'Documento de outra pessoa' },
  ];
  /** O item tem arquivo: pelo resumo da api ou pela lista do quadro de documentos. */
  function temSlot(d, s) {
    if (d.slots && d.slots[s]) return true;
    var st = quadroDoCard();
    return !!(st && st.docs && Array.isArray(st.docs.arquivos) && st.docs.arquivos.some(function (a) { return a && a.slot === s; }));
  }
  function itemOk(d, chave) { var x = itensDe(d, [chave])[0]; return !!(x && x.feito); }

  /** O que falta no passo 1, em palavras. Vazio = o passo está pronto. */
  function faltaDoP1(d) {
    var out = [];
    if (!tipoFin(d)) out.push('responder se tem financiamento');
    if (d.excedente !== 'sim' && d.excedente !== 'nao') out.push('responder se tem excedente');
    PEDIDOS.forEach(function (p) { if (!docRecebido(d, p)) out.push(minus(p.rot)); });
    if (d.excedente === 'sim') {
      var ie = itensDe(d, ['excedente'])[0]; var cpf = d.excedente_cpf || {};
      if (!temSlot(d, 'conta_luz_beneficiaria')) out.push('conta do excedente');
      else if ((ie && !ie.feito) || (!ie && cpf.ok === false)) out.push('a conta do excedente no CPF do titular');
    }
    return out;
  }
  function faltaDoP3(d) {
    var out = [];
    if (!(temSlot(d, 'contrato_assinado') || itemOk(d, 'contrato_assinado'))) out.push('contrato assinado');
    if (!(temSlot(d, 'procuracao') || itemOk(d, 'procuracao'))) out.push('procuração assinada');
    return out;
  }

  /** Os passos e o estado de cada um: feito, livre (abre) e qual é o da vez. */
  function modelo(d) {
    var ets = etapasMescladas(); var atual = atualEtapa();
    var f1 = etapaFeita(ets[0], atual), f2 = etapaFeita(ets[1], atual), f3 = etapaFeita(ets[2], atual);
    // 04/12/2026: 4 passos. O passo 1 junta documentos, a venda fechada, o cliente e os papéis, e fecha a etapa 1 da api (Concluir). O número é a posição.
    var P = [
      { id: 'p1', titulo: 'Documentos', curto: 'Documentos', etapa: 1, feito: f1, aviso: f1 && pendentesDe(d).length > 0, corpo: corpoP1, api: true },
      { id: 'p3', titulo: 'Contrato e assinaturas', curto: 'Contrato', etapa: 2, feito: f2 || !faltaDoP3(d).length, corpo: corpoP3 },
      { id: 'p4', titulo: 'Vistoria', curto: 'Vistoria', etapa: 2, feito: f2, corpo: corpoP4, api: true },
      { id: 'p5', titulo: 'Homologação', curto: 'Homologação', etapa: 3, feito: f3, corpo: corpoP5, api: true },
    ];
    P.forEach(function (p, i) { p.num = i + 1; });
    // A obra (19/11/2026): 5 Compra, 6 Logística, 7 Obra e 8 Comissionamento, a partir de `abas[]` do fase2 (lá numeradas de 6 a 9). O pós-venda não é aba: aparece no fim da 8.
    // As 4 abas existem sempre, mesmo antes de a api mandar as etapas 4 a 8 (20/11/2026): sem dado, ficam travadas até o passo anterior concluir.
    var abasF2 = (O.fase2 && Array.isArray(O.fase2.abas)) ? O.fase2.abas : null;
    ABAS_OBRA.forEach(function (a) {
      var es = a.etapas.map(function (n) { return ets[n - 1]; }).filter(Boolean);
      var x = abasF2 ? abasF2.filter(function (y) { return y.aba === a.abaApi || y.numero === a.nApi; })[0] || null : null;
      var nE = a.etapas.length > 1 && atual >= a.etapas[1] ? a.etapas[1] : a.etapas[0];
      P.push({ id: a.id, num: a.num, titulo: a.titulo, curto: a.titulo, etapa: nE, etapas: a.etapas, obra: true, aba: x, api: true,
        feito: x ? !!x.concluida : es.length > 0 && es.every(function (e) { return etapaFeita(e, atual); }), aberta: x ? !!x.aberta : es.some(function (e) { return !!e.aberta_em; }),
        corpo: function (c) { corpoAbaObra(c, O.dados, a); } });
    });
    P.forEach(function (p, i) { p.livre = i === 0 || P[i - 1].feito || p.feito || !!p.aberta; });
    var vez = P.filter(function (p) { return p.livre && !p.feito; })[0] || P[P.length - 1];
    return { lista: P, atual: vez.id, ets: ets };
  }
  function passoPorId(m, id) { return m.lista.filter(function (p) { return p.id === id; })[0] || null; }
  /** Id de aba vindo de antes de 04/12/2026: o passo 2 "Contrato e procuração" (p2) virou parte do passo 1. */
  function abaAtual(id) { return id === 'p2' ? 'p1' : id; }
  /** O nome da etapa da api para o dinheiro e os avisos: diz quais passos ela junta. */
  function rotEtapa(n) {
    n = Number(n);
    if (n === 1) return 'Passo 1 · Documentos e venda';
    if (n === 2) return 'Passos 2 e 3 · Contrato e vistoria';
    if (n === 3) return 'Passo 4 · Homologação';
    var ab = ABAS_OBRA.filter(function (a) { return a.etapas.indexOf(n) >= 0; })[0];
    if (ab) return 'Passo ' + ab.num + ' · ' + ab.titulo;
    if (n === 9) return 'Pós-venda';
    var e = O.dados && O.dados.etapas ? O.dados.etapas[n - 1] : null;
    return e ? e.nome : 'Etapa ' + n;
  }
  /** As abas da obra e as etapas da api que cada uma junta. A 8 (Comissionamento, id e7) é a entrega (7) e a liberação (8). `abaApi` e `nApi`: como o fase2 chama a aba (lá de 6 a 9). */
  var ABAS_OBRA = [
    { id: 'e4', num: 5, nApi: 6, abaApi: 'compra', titulo: 'Compra', etapas: [4], art: 'a', libera: 'quando as placas e o inversor estiverem comprados' },
    { id: 'e5', num: 6, nApi: 7, abaApi: 'logistica', titulo: 'Logística', etapas: [5], art: 'a', libera: 'quando a carga do kit estiver completa' },
    { id: 'e6', num: 7, nApi: 8, abaApi: 'obra', titulo: 'Obra', etapas: [6], art: 'a', libera: 'com o checklist completo e 1 dia no diário com foto' },
    { id: 'e7', num: 8, nApi: 9, abaApi: 'comissionamento', titulo: 'Comissionamento', etapas: [7, 8], art: 'o', libera: '' },
  ];
  /** A última aba da obra (Comissionamento): o pós-venda aparece no fim dela. */
  function ehComissionamento(p) { return !!p && p.id === 'e7'; }

  // ── Os nós do quadro de documentos (index.html) que esta página usa no lugar certo ───────────────────────────────
  // O quadro continua montado e escondido: é ele que fala com a api de documentos e cadastro. A página pega emprestados os pedaços
  // que só existiam nele (cadastro completo, ligações, rateio, Trello, lista para renomear) e devolve antes de cada redesenho.
  var NOS_EMPRESTADOS = ['topo', 'vinc', 'rat', 'tre', 'pes', 'acoes', 'msg', 'pn', 'lista', 'org'];
  function devolverNos() {
    var st = quadroDoCard(); if (!st || !st.no || !st.no.sec) return;
    NOS_EMPRESTADOS.forEach(function (k) { var n = st.no[k]; if (n && n.parentNode !== st.no.sec) st.no.sec.appendChild(n); });
  }
  function emprestar(pai, chaves) {
    var box = el('div', 'jor-vdcx');
    function encher() { var s = quadroDoCard(); if (!s || !s.no) return false; box.replaceChildren(); chaves.forEach(function (k) { if (s.no[k]) box.appendChild(s.no[k]); }); return true; }
    if (!encher()) { box.appendChild(el('p', 'jor-nota', 'Carregando…')); quadroPronto(box).then(function () { if (box.isConnected) encher(); }); }
    pai.appendChild(box); return box;
  }

  // ── A página ───────────────────────────────────────────────────────────────────────────────────────────────
  // ── Campos mexidos e ainda não salvos (20/11/2026) ──────────────────────────────────────────────────────────────────
  // Uma gravação automática (checklist da Obra, pílulas "Comprado") relê a obra e redesenha a página. O que a pessoa digitou e ainda não salvou
  // (diário, observação, qualquer campo) é guardado antes do desenho e devolvido depois, com o foco e o cursor. Quem salva esse texto continua
  // sendo o Salvar da seção dele. `O.manter` liga só enquanto há gravação automática na fila (quem liga e desliga é jornada-obra.js).
  document.addEventListener('input', function (e) { var t = e.target; if (t && t.dataset && t.closest && t.closest('.jor-pagina')) t.dataset.jorSujo = '1'; }, true);
  function camposDe(no) { return Array.prototype.slice.call(no.querySelectorAll('input,textarea,select')).filter(function (f) { return !/^(file|checkbox|radio|button|submit)$/.test(f.type); }); }
  function chavesDe(lista) {
    var vistos = {};
    return lista.map(function (f) {
      var base = f.getAttribute('aria-label') || f.name || f.id || (f.closest('label') && f.closest('label').textContent.trim()) || f.tagName + f.type;
      vistos[base] = (vistos[base] || 0) + 1; return base + '#' + vistos[base];
    });
  }
  function guardarCampos(no) {
    var lista = camposDe(no); var ch = chavesDe(lista); var snap = [];
    lista.forEach(function (f, i) {
      if (f.dataset.jorSujo !== '1') return;
      var ativo = f === document.activeElement; var ini = null, fim = null;
      if (ativo) { try { ini = f.selectionStart; fim = f.selectionEnd; } catch (e) { /* tipo sem cursor */ } }
      snap.push({ chave: ch[i], valor: f.value, ativo: ativo, ini: ini, fim: fim });
    });
    return snap;
  }
  function devolverCampos(no, snap) {
    if (!snap || !snap.length) return;
    var lista = camposDe(no); var ch = chavesDe(lista);
    snap.forEach(function (s) {
      var i = ch.indexOf(s.chave); if (i < 0) return; var f = lista[i];
      if (f.disabled) return;
      f.value = s.valor; f.dataset.jorSujo = '1';
      f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));   // o modelo da seção ouve o campo
      if (s.ativo) { try { f.focus({ preventScroll: true }); if (s.ini !== null && f.setSelectionRange) f.setSelectionRange(s.ini, s.fim); } catch (e) { /* sem foco */ } }
    });
  }
  function desenharObra() {
    var d = O.dados; var n = O.obraNo; if (!d || !n) return;
    var guardados = O.manter ? guardarCampos(n) : null;
    devolverNos();
    var m = modelo(d);
    var aba = abaAtual(O.aba);
    if (aba !== 'resumo') { var pa = passoPorId(m, aba); if (!pa || !pa.livre) aba = m.atual; }
    O.abaVista = aba;
    var raiz = el('div', 'jor-pagina');
    raiz.appendChild(cabecalho(d));
    if (d.cancelada) {
      var fx = el('div', 'jor-faixa', 'Venda cancelada em ' + ddmm(d.cancelada.em) + ' por ' + nomeBonito(d.cancelada.por) + '. Motivo: ' + (d.cancelada.motivo || ''));
      if (d.pode.descancelar) fx.appendChild(btn('Desfazer o cancelamento', '', function () { desfazerDialogo(); }));
      raiz.appendChild(fx);
    }
    if (d.aviso) raiz.appendChild(el('p', 'jor-aviso', d.aviso));
    // Anexador (05/12/2026): no topo, em todas as abas. O estado mora em O.anx; o bloco é refeito a cada desenho.
    raiz.appendChild(blocoAnexador());
    raiz.appendChild(barraAbas(m, aba));
    var painel = el('section', 'jor-painel jor-cartao'); painel.id = 'jor-aba-corpo'; painel.tabIndex = -1;
    painel.setAttribute('role', 'tabpanel'); painel.setAttribute('aria-labelledby', 'jor-ab-' + aba);
    if (aba === 'resumo') abaResumo(painel, d, m); else abaPasso(painel, d, m, passoPorId(m, aba));
    raiz.appendChild(painel);
    // O quadro de documentos fica montado e escondido no fim (os anexos, a leitura e o Trello dependem dele).
    if (O.vdcDet) { O.vdcDet.hidden = true; raiz.appendChild(O.vdcDet); }
    n.replaceChildren(raiz);
    motivosVisiveis(painel);
    if (guardados) devolverCampos(raiz, guardados);
    var sel = raiz.querySelector('.jor-ab.sel'); var trilho = sel && sel.parentNode;
    // Só rola a barra quando a aba escolhida ficou fora da vista (o Resumo continua à mostra sempre que couber).
    if (trilho && trilho.scrollWidth > trilho.clientWidth && sel.offsetLeft + sel.offsetWidth > trilho.clientWidth) trilho.scrollLeft = sel.offsetLeft + sel.offsetWidth - trilho.clientWidth + 8;
  }
  /**
   * Botão desligado na tela desenhada ganha o motivo escrito (antes só aparecia no `title`, ao passar o mouse, e no toque nunca).
   * Os pequenos "Editar" e "Preencher" do Resumo e os chips viram uma frase só por grupo; botão de ação ganha a frase logo depois dele.
   * O passo que está ocupado (Gerando, Salvando) desliga depois do desenho e não passa por aqui.
   */
  function motivosVisiveis(painel) {
    if (!painel) return;
    var n = 0; var topo = ''; var paisChips = [];
    Array.prototype.slice.call(painel.querySelectorAll('button:disabled')).forEach(function (b) {
      if (b.getAttribute('aria-describedby') || b.classList.contains('jor-ob-pill')) return;
      var t = b.title || '';
      if (b.classList.contains('jor-fc-ed')) { if (t && !topo) topo = t; return; }
      if (b.classList.contains('jor-chip')) {
        var pai = b.parentNode; if (t && pai && paisChips.indexOf(pai) < 0) { paisChips.push(pai); var sc = el('p', 'jor-motivo', t); pai.insertAdjacentElement('afterend', sc); }
        return;
      }
      // Só o motivo dado pelo próprio botão (`title`): botão cinza por falta de dado já tem a frase "Falta…" ao lado, e um texto genérico mentiria.
      if (!t) return;
      var s = el('span', 'jor-motivo', t); s.id = 'jor-mot-' + (++n); b.insertAdjacentElement('afterend', s); b.setAttribute('aria-describedby', s.id);
    });
    if (topo) { var p0 = el('p', 'jor-nota jor-motivo-topo', topo.replace(/confirmar\.$/, 'editar estes dados.')); painel.insertBefore(p0, painel.firstChild); }
  }
  /** Troca de aba: desenha, devolve o foco à aba e sobe a página até a barra quando ela já passou do topo. */
  function irAba(id, foco) {
    id = abaAtual(id); O.aba = id; desenharObra();
    var b = document.getElementById('jor-ab-' + id);
    // O foco volta à aba (leitor de tela e setas), sem abrir a dica: ela é para o mouse e para quem navega pelo teclado.
    if (b && foco !== false) { O.focoAba = true; try { b.focus({ preventScroll: true }); } catch (e) { /* sem foco */ } O.focoAba = false; }
    var barra = document.querySelector('#jor-obra .jor-abas-p');
    if (barra) {
      var topo = barra.getBoundingClientRect().top + window.scrollY - 8;
      if (window.scrollY > topo) {
        var reduz = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        window.scrollTo({ top: topo, behavior: reduz ? 'auto' : 'smooth' });
      }
    }
  }
  /** Vai ao Resumo e rola até um bloco dele. */
  function irResumo(alvo) { irAba('resumo', false); if (alvo) setTimeout(function () { irPara(alvo); }, 0); }

  function cabecalho(d) {
    var topo = el('header', 'jor-obra-cab');
    topo.appendChild(el('span', 'jor-num jor-res-cod', d.codigo || '*'));
    var t = el('div', 'jor-cab-t'); var h = el('h2', '', d.card.cliente || 'Cliente sem nome'); h.id = 'jor-res-tit'; t.appendChild(h);
    var kwpV = (d.kit_vendido && d.kit_vendido.kwp) || (d.proposta && d.proposta.kwp);   // o vendido de verdade; sem ele, a proposta
    var kwpTxt = kwpV ? String(kwpV).replace('.', ',') + ' kWp' : '';
    t.appendChild(el('span', '', [kwpTxt, cidadeUF(d.card.cidade)].filter(Boolean).join(' · ')));
    topo.appendChild(t);
    var cac = el('div', 'jor-cab-ac');
    var xt = window.Jornada.extras; var avBook = null;
    // Liberado: a api diz `fase3.pode.book` (ela manda false quando há trava). Travado: quem pode gerar o Book (`fase2.pode.book_gerar`) vê o botão
    // desligado com o motivo, a partir do Comissionamento (etapa 7 aberta, a mesma janela em que a fase 3 pede o Book). A trava é a da Conclusão geral.
    var bLivre = !!(O.fase3 && O.fase3.pode && O.fase3.pode.book);
    var tvB = (!bLivre && xt.travaDoBook && O.fase2 && O.fase2.pode && O.fase2.pode.book_gerar && atualEtapa() >= 7) ? xt.travaDoBook(O.fase2) : [];
    if (xt.bookPdf && (bLivre || tvB.length)) {
      var bdoc = btn('Book da obra', '', function () { xt.bookPdf(O.card, bdoc); }); cac.appendChild(bdoc);
      if (tvB.length) {
        bdoc.disabled = true; bdoc.setAttribute('aria-describedby', 'jor-cab-book-av');
        avBook = el('p', 'jor-cab-av', xt.fraseBookTravado ? xt.fraseBookTravado(tvB.length) : 'O Book está travado por pendências.'); avBook.id = 'jor-cab-book-av';
      }
    }
    add(cac, btn('Clientes', '', abrirLista));
    if (d.pode.cancelar) add(cac, btn('Venda cancelada', 'jor-btn-disc', function () { cancelarDialogo(O.card, carregarObra); }));
    topo.appendChild(cac);
    if (avBook) topo.appendChild(avBook);
    return topo;
  }

  var BLOCOS_PASSO = { p4: ['vistoria'] };
  /** O item da etapa 1 a 3 é deste passo? (a mesma conta do ponto da aba e da dica) */
  /** Item que a api manda como `opcional` (ART, protocolo, cartão do Trello): informativo, nunca entra na falta vermelha nem trava. */
  function opc(i) { return !!(i && (i.opcional === true || i.nivel === 'opcional')); }
  function itemDoPasso(p, i) { return i.bloco !== 'pendentes' && (!BLOCOS_PASSO[p.id] || BLOCOS_PASSO[p.id].indexOf(i.bloco) >= 0); }
  /**
   * A pendência do passo, para o ponto no número: 'ob' (falta o que a api exige), 'op' (só falta o que não trava) ou ''.
   * Só marca passo liberado: travado não abre e feito sem pendência fica limpo.
   */
  function pendencia(d, p, m) {
    if (!d || !p || p.resumo || !p.livre) return '';
    // Abas da obra: o `falta` (vermelho) e o `falta_opcional` (amarelo) que a api manda. Depois de concluída, a 9 fica com o pós-venda.
    if (p.obra) {
      if (p.feito) return ehComissionamento(p) && window.Jornada.extras.pendenciaPos ? window.Jornada.extras.pendenciaPos(O.fase2) : '';
      var x = p.aba;
      if (x) return x.falta > 0 ? 'ob' : x.falta_opcional > 0 ? 'op' : '';
      var its = []; (p.etapas || []).forEach(function (n) { var e0 = m.ets[n - 1]; (e0 && e0.itens || []).forEach(function (i) { if (!i.feito) its.push(i); }); });
      return its.some(function (i) { return !opc(i); }) ? 'ob' : its.length ? 'op' : '';
    }
    if (p.aviso) return 'ob';
    if (p.feito) return '';
    if (p.id === 'p3') return faltaDoP3(d).length ? 'ob' : '';
    var e = m.ets[p.etapa - 1]; if (!e) return '';
    if (e.n === 9) return window.Jornada.extras.pendenciaPos ? window.Jornada.extras.pendenciaPos(O.fase2) : '';
    // Etapas 1 a 3 da api: conta só os itens deste passo. O bloco 'pendentes' é herança do passo 1; a etapa 1 inteira é do passo 1;
    // na etapa 2 o contrato e a procuração assinados são do passo 2 (o p3 da tela) e o p4 só responde pela vistoria.
    var n = e.n <= 3 && e.itens
      ? e.itens.filter(function (i) { return !i.feito && !opc(i) && itemDoPasso(p, i); }).length
      : typeof e.falta === 'number' ? e.falta : (e.itens || []).filter(function (i) { return !i.feito; }).length;
    if (n > 0) return 'ob';
    if (e.n <= 3 && e.itens && e.itens.some(function (i) { return !i.feito && opc(i) && itemDoPasso(p, i); })) return 'op';
    if (p.id === 'p5' && !temSlot(d, 'projeto_comprovante')) return 'op';
    return '';
  }

  // ── A dica da aba (19/11/2026): o que falta no passo, com as mesmas contas do ponto e do "Para concluir, falta:" ──
  /** O que libera cada passo 1 a 4, para a dica da aba seguinte quando ela está travada. */
  var FIM_PASSO = { p1: 'o passo 1 for concluído', p3: 'o contrato e a procuração assinados estiverem anexados', p4: 'a Vistoria for concluída', p5: 'a Homologação for concluída' };
  /** Quando uma aba travada abre: o que o passo anterior precisa ter feito (nas abas da obra, o `libera` da aba anterior). Sem o ponto final. */
  function textoAbre(lista, i) {
    var antes = lista[i - 1]; var abA = antes && antes.obra ? ABAS_OBRA.filter(function (a) { return a.num === antes.num; })[0] : null;
    return abA && abA.libera ? 'Abre ' + abA.libera : 'Abre quando ' + (antes && FIM_PASSO[antes.id] || 'o passo anterior concluir');
  }
  /** O que falta no passo, em duas listas: ob (a api exige, vermelho) e op (não trava, âmbar). */
  function faltasDoPasso(d, p, m) {
    var ob = [], op = [];
    function pe(l, t) { t = String(t || ''); t = t.charAt(0).toUpperCase() + t.slice(1); if (t && l.indexOf(t) < 0) l.push(t); }
    if (p.feito) {
      if (p.aviso) pendentesDe(d).forEach(function (i) { var q = PEDIDOS.filter(function (x) { return x.item === i.chave; })[0]; pe(ob, q ? q.rot : i.texto); });
      else if (ehComissionamento(p) && pendencia(d, p, m) === 'op') pe(op, 'Pedido do pós-venda esperando o cliente');
      return { ob: ob, op: op };
    }
    if (p.obra) {
      // Como a api conta o `falta` e o `falta_opcional` da aba: só as etapas ainda não concluídas.
      (p.etapas || []).forEach(function (n) {
        var e0 = m.ets[n - 1]; if (!e0 || e0.concluida_em) return;
        (e0.itens || []).forEach(function (i) { if (!i.feito) pe(opc(i) ? op : ob, i.texto); });
      });
    } else if (p.id === 'p3') faltaDoP3(d).forEach(function (t) { pe(ob, t); });
    else {
      var e = m.ets[p.etapa - 1];
      if (e && e.n <= 3) {
        faltaDaEtapa(e, function (i) { return itemDoPasso(p, i); }).forEach(function (t) { pe(ob, t); });
        (e.itens || []).forEach(function (i) { if (!i.feito && opc(i) && itemDoPasso(p, i)) pe(op, i.texto); });
      }
      if (p.id === 'p5' && !temSlot(d, 'projeto_comprovante')) pe(op, 'Comprovante do engenheiro');
    }
    return { ob: ob, op: op };
  }
  /** A dica de uma aba de passo. `abre` (só travada) diz o que libera. Fica escondida; ligarDica mostra. */
  function dicaDoPasso(d, p, m, est, compacta, abre) {
    var no = el('div', 'jor-dica'); no.id = 'jor-dica-' + p.id; no.setAttribute('role', 'tooltip');
    if (compacta) no.appendChild(el('p', 'jor-dica-n', p.num + ' ' + p.titulo));
    if (est === 'travado') { no.appendChild(el('p', 'jor-dica-t', abre)); return no; }
    var f = faltasDoPasso(d, p, m); var tot = f.ob.length + f.op.length;
    if (est === 'feito') {
      var ns = p.obra ? p.etapas : [p.etapa]; var dt = '';
      ns.slice().reverse().forEach(function (n) { var e0 = m.ets[n - 1]; if (!dt && e0 && e0.concluida_em) dt = dataCurta(e0.concluida_em); });
      no.appendChild(el('p', 'jor-dica-t ok', 'Concluído' + (dt ? ' em ' + dt : '')));
    } else if (!tot) no.appendChild(el('p', 'jor-dica-t', 'Tudo pronto neste passo.'));
    var resta = 6;
    [['ob', 'Falta'], ['op', 'Opcional']].forEach(function (g) {
      var l = f[g[0]].slice(0, resta); if (!l.length) return;
      resta -= l.length;
      no.appendChild(el('p', 'jor-dica-h ' + g[0], g[1]));
      var ul = el('ul', g[0]); l.forEach(function (t) { ul.appendChild(el('li', '', t)); }); no.appendChild(ul);
    });
    if (tot > 6) no.appendChild(el('p', 'jor-dica-mais', 'e mais ' + (tot - 6)));
    return no;
  }
  /** Liga a dica à aba: mouse (não o toque, que abre a aba) e foco de teclado. Esc fecha. A dica aceita o mouse em cima, sem sumir. */
  function ligarDica(b, dica, cx) {
    var S = cx._dica || (cx._dica = { t: 0, ativa: null });
    function fechar() { clearTimeout(S.t); if (S.ativa) S.ativa.classList.remove('on'); S.ativa = null; }
    function mostrar() {
      if (O.dicaCalada === b.id) return;   // a aba acabou de ser clicada: a dica volta quando o mouse sair e entrar de novo
      clearTimeout(S.t); if (S.ativa && S.ativa !== dica) S.ativa.classList.remove('on');
      S.ativa = dica;
      var r = b.getBoundingClientRect(); var w = dica.offsetWidth; var vw = document.documentElement.clientWidth;
      var x = Math.max(8, Math.min(r.left, vw - w - 8));
      dica.style.left = Math.round(x) + 'px'; dica.style.top = Math.round(r.bottom + 8) + 'px';
      dica.style.setProperty('--seta', Math.round(Math.max(10, Math.min(r.left + r.width / 2 - x - 5, w - 22))) + 'px');
      dica.classList.add('on');
      window.addEventListener('scroll', fechar, { passive: true, once: true, capture: true });
    }
    function esconder() { clearTimeout(S.t); S.t = setTimeout(function () { dica.classList.remove('on'); if (S.ativa === dica) S.ativa = null; }, 120); }
    b.setAttribute('aria-describedby', dica.id);
    b.addEventListener('pointerenter', function (ev) { if (ev.pointerType === 'mouse') mostrar(); });
    b.addEventListener('pointerleave', function (ev) { if (O.dicaCalada === b.id) O.dicaCalada = null; if (ev.pointerType === 'mouse') esconder(); });
    dica.addEventListener('pointerenter', function () { clearTimeout(S.t); });
    dica.addEventListener('pointerleave', esconder);
    b.addEventListener('focus', function () { if (O.focoAba) return; var fv = true; try { fv = b.matches(':focus-visible'); } catch (e) { /* navegador sem :focus-visible */ } if (fv) mostrar(); });
    b.addEventListener('blur', function () { fechar(); if (O.dicaCalada === b.id && b.isConnected) O.dicaCalada = null; });   // clique por teclado: sai do foco, a dica volta
    b.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') fechar(); });
  }

  // ── A barra de abas ──────────────────────────────────────────────────────────────────────────────────────────
  function barraAbas(m, aba) {
    var cx = el('nav', 'jor-abas-p'); cx.setAttribute('aria-label', 'Passos da obra');
    var trilho = el('div', 'jor-abas-tr'); trilho.setAttribute('role', 'tablist');
    // Resumo, 1 a 4 e 5 a 8 (a obra). As 4 abas da obra aparecem sempre, com o nome; antes da hora ficam travadas. Depois que a obra abre, os passos 1 a 4 encolhem para o número.
    var obraLivre = obraAberta(m);
    var itens = [{ id: 'resumo', curto: 'Resumo', livre: true, resumo: true }].concat(m.lista);
    var anteriorNum = 0;
    itens.forEach(function (p, i) {
      if (p.obra && !anteriorNum) { var sp = el('span', 'jor-ab-sep'); sp.setAttribute('aria-hidden', 'true'); trilho.appendChild(sp); anteriorNum = 1; }
      var est = p.resumo ? '' : p.feito ? 'feito' : p.id === m.atual ? 'atual' : p.livre ? 'aberto' : 'travado';
      var compacta = p.num && !p.obra && obraLivre;
      var b = el('button', 'jor-ab' + (est ? ' ' + est : '') + (p.id === aba ? ' sel' : '') + (p.resumo ? ' res' : '') + (p.num ? ' num' : '') + (p.obra ? ' ob' : '') + (compacta ? ' compacta' : '') + (p.aviso ? ' av' : ''));
      b.type = 'button'; b.id = 'jor-ab-' + p.id; b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', p.id === aba ? 'true' : 'false'); b.tabIndex = p.id === aba ? 0 : -1;
      if (p.id === aba) b.setAttribute('aria-controls', 'jor-aba-corpo');
      if (!p.resumo) {
        var mk = el('span', 'jor-ab-mk'); mk.setAttribute('aria-hidden', 'true');
        // Travado com número mostra o número (tracejado); sem número, o cadeado.
        if (est === 'feito') mk.appendChild(icone('ok')); else if (p.num) mk.textContent = String(p.num); else if (est === 'travado') mk.appendChild(icone('cadeado')); else mk.appendChild(el('i'));
        var pd = pendencia(O.dados, p, m); if (pd) mk.appendChild(el('b', 'jor-ab-pd ' + pd));
        b.appendChild(mk);
      }
      b.appendChild(el('span', 'jor-ab-t', p.curto));
      if (!p.resumo) b.appendChild(srTxt(', ' + ({ feito: p.aviso ? 'feito, com pendência' : 'feito', atual: 'passo da vez', aberto: 'em aberto', travado: 'travado' })[est] + ({ ob: ', falta item obrigatório', op: ', falta item opcional' }[pendencia(O.dados, p, m)] || '')));
      var abre = '';
      if (est === 'travado') { b.setAttribute('aria-disabled', 'true'); abre = textoAbre(itens, i); }
      // A dica (o que falta, o que libera ou quando concluiu) no lugar do title: o nativo é lento e some em foco de teclado.
      if (!p.resumo) { var dica = dicaDoPasso(O.dados, p, m, est, compacta, abre); cx.appendChild(dica); ligarDica(b, dica, cx); }
      b.addEventListener('click', function () {
        if (est === 'travado') { toast(p.titulo + ': ' + minus(abre) + '.'); return; }
        O.dicaCalada = b.id; irAba(p.id);
      });
      b.addEventListener('keydown', function (ev) {
        var k = ev.key; if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].indexOf(k) < 0) return;
        ev.preventDefault();
        var abas = Array.prototype.slice.call(trilho.querySelectorAll('.jor-ab:not(.travado)'));
        var j = abas.indexOf(b);
        var alvo = k === 'Home' ? abas[0] : k === 'End' ? abas[abas.length - 1] : abas[(j + (k === 'ArrowRight' ? 1 : -1) + abas.length) % abas.length];
        if (alvo) alvo.click();
      });
      trilho.appendChild(b);
    });
    cx.appendChild(trilho);
    // Barra que rola: esmaece a borda direita enquanto ainda há abas fora da vista, para ninguém achar que a última é a que cortou.
    function fimDaBarra() { trilho.classList.toggle('rola', trilho.scrollWidth - trilho.clientWidth - trilho.scrollLeft > 4); }
    trilho.addEventListener('scroll', fimDaBarra, { passive: true });
    setTimeout(fimDaBarra, 0);
    return cx;
  }

  /** A obra (abas 5 a 8) abre depois do passo 4. Fechada, as 4 abas aparecem travadas, cada uma com o que a abre. */
  function obraAberta(m) { return m.lista.some(function (p) { return p.obra && p.livre; }); }

  // ── Um passo ─────────────────────────────────────────────────────────────────────────────────────────────────
  function abaPasso(c, d, m, p) {
    var e = m.ets[p.etapa - 1];
    var cab = el('div', 'jor-passo-cab');
    var tt = el('div', 'jor-passo-tt');
    tt.appendChild(el('span', 'jor-passo-de', p.num ? 'Passo ' + p.num + ' de ' + m.lista.length : 'Obra'));
    var h = el('h3', '', p.titulo); tt.appendChild(h);
    cab.appendChild(tt);
    var ld = el('div', 'jor-passo-ld');
    if (p.aviso) ld.appendChild(etq('Feito, com pendência', 'av'));
    else if (p.feito) ld.appendChild(etq(p.api && e && e.concluida_em ? 'Concluído' + (dataCurta(e.concluida_em) ? ' em ' + dataCurta(e.concluida_em) : '') : 'Feito', 'ok'));
    else if (p.id === m.atual) ld.appendChild(etq('Agora', 'vez'));
    else ld.appendChild(etq('Em aberto', 'av'));
    ((e && e.dono) || []).forEach(function (x) { var a = el('span', 'jor-avatar', x.iniciais); a.title = 'Responsável: ' + nomeBonito(x.nome); a.setAttribute('role', 'img'); a.setAttribute('aria-label', 'Responsável: ' + nomeBonito(x.nome)); ld.appendChild(a); });
    cab.appendChild(ld);
    c.appendChild(cab);
    if (p.obra) { var fl = faixaLibera(p, m); if (fl) c.appendChild(fl); }
    if (ehComissionamento(p)) { var fe = forcarEntrega(p); if (fe) c.appendChild(fe); }
    var fq = faixaLiberada(p, m); if (fq) c.appendChild(fq);
    if (p.id === m.atual && e && !etapaFeita(e, atualEtapa())) { var pz = faixaPrazo(d, e); if (pz) c.appendChild(pz); }
    var corpoP = el('div', 'jor-passo-corpo'); corpoP.id = 'jor-s-' + p.id;
    p.corpo(corpoP, p);
    c.appendChild(corpoP);
    var pe = rodapePasso(d, p, m); if (pe) c.appendChild(pe);
  }
  /**
   * As abas 5, 6 e 7 não têm Concluir: abrem a seguinte sozinhas. Uma linha diz o que libera a próxima e o que falta
   * (vermelho o que trava, amarelo o que não trava). Feita, diz quando liberou e leva à próxima.
   */
  function faixaLibera(p, m) {
    var ab = ABAS_OBRA.filter(function (a) { return a.num === p.num; })[0]; if (!ab || !ab.libera) return null;
    var prox = m.lista[m.lista.indexOf(p) + 1] || null; if (!prox) return null;
    var nomeProx = (ehComissionamento(prox) ? 'o ' : 'a ') + prox.num + ' ' + prox.titulo;
    var f = el('div', 'jor-libera' + (p.feito ? ' ok' : '')); f.setAttribute('role', 'status');
    var ic = el('span', 'jor-libera-ic'); ic.appendChild(icone(p.feito ? 'ok' : 'cadeado')); f.appendChild(ic);
    var tx = el('div', 'jor-libera-tx');
    var e0 = m.ets[ab.etapas[ab.etapas.length - 1] - 1];
    tx.appendChild(el('p', 'jor-libera-f', p.feito ? 'Liberou ' + nomeProx + (e0 && e0.concluida_em ? ' em ' + dataCurta(e0.concluida_em) : '') + '.' : 'Libera ' + nomeProx + ' ' + ab.libera + '.'));
    // Obra antiga presa num portão: o ADM abre a próxima mesmo assim, com motivo opcional (19/11/2026).
    if (!p.feito) { var fz = botaoLiberarObra(ab.etapas[0], nomeProx, 'Abrir a próxima etapa mesmo assim (ADM)'); if (fz) tx.appendChild(fz); }
    f.appendChild(tx);
    if (p.feito && prox.livre) f.appendChild(btn('Ir para ' + prox.num + ' ' + prox.titulo, 'jor-btn', function () { irAba(prox.id); }));
    return f;
  }
  /**
   * O Comissionamento junta a Entrega (7) e a Liberação (8) e não tem faixa de "libera". Obra antiga presa na Entrega (ex.: sem a senha no cofre):
   * o ADM abre a Liberação mesmo assim, igual às abas 5 a 7. A etapa 8 não se força: só conclui pelo botão final.
   */
  function forcarEntrega(p) {
    if (p.feito || atualEtapa() !== 7) return null;
    var bt = botaoLiberarObra(7, 'a liberação', 'Abrir a liberação mesmo assim (ADM)'); if (!bt) return null;
    var cx = el('p', 'jor-nota');
    cx.appendChild(bt);
    return cx;
  }
  /**
   * O botão de abrir a próxima etapa da obra (4 a 7) quando ela está presa. ADM: o diálogo de sempre (`pode.forcar`, motivo opcional). Quem é dono da etapa e
   * não é ADM: o mesmo caminho, com o TERMO (`pode.liberar`). Sem nenhuma das duas permissões, nada.
   */
  function botaoLiberarObra(etapa, nomeProx, rotuloAdm) {
    var pd = O.fase2 && O.fase2.pode; if (!pd) return null;
    if (pd.forcar) return btn(rotuloAdm, 'jor-btn-link jor-libera-forcar', function () { forcarDialogo(etapa, nomeProx); });
    if (Array.isArray(pd.liberar) && pd.liberar.indexOf(etapa) >= 0) return btn('Liberar a próxima etapa por minha conta', 'jor-btn-link jor-libera-forcar', function () { termoObra(etapa); });
    return null;
  }
  /** A liberação por termo da etapa que este passo conclui (4 a 7 pela obra, 1 a 3 pelo passo da api), ou null. */
  function liberacaoDoPasso(p, m) {
    if (!p.api) return null;
    var out = null;
    (p.obra ? p.etapas : [p.etapa]).forEach(function (n) { var x = m.ets[n - 1]; if (!out && n <= 7 && x && x.liberacao) out = x.liberacao; });
    return out;
  }
  /** A faixa de uma etapa liberada por termo: quem, quando, o motivo e o que ficou pendente (tudo em textContent). As pendências seguem aparecendo, sem segurar nada. */
  function faixaLiberada(p, m) {
    var lb = liberacaoDoPasso(p, m); if (!lb) return null;
    var f = el('div', 'jor-libera'); f.setAttribute('role', 'status');
    var tx = el('div', 'jor-libera-tx');
    var dt = dataCurta(lb.em);
    var linha = el('p', 'jor-libera-f', 'Liberada por ' + nomeBonito(lb.por) + (dt ? ' em ' + dt : ''));
    if (lb.motivo) { linha.appendChild(document.createTextNode(': ')); linha.appendChild(el('span', 'jor-libera-mo', lb.motivo)); }
    tx.appendChild(linha);
    if (Array.isArray(lb.pendentes) && lb.pendentes.length) tx.appendChild(el('p', 'jor-nota', 'Pendente: ' + lb.pendentes.join(', ')));
    f.appendChild(tx);
    return f;
  }
  /**
   * O termo de "Liberar a próxima etapa por minha conta" (03/12/2026): o texto fixo, as pendências, o motivo (10 a 300 caracteres) e o aceite. O "Liberar" só
   * habilita com os dois. `enviar({ aceite, motivo })` devolve a resposta da api; no sucesso, `aoLiberar(r)`.
   */
  var TERMO_TEXTO = 'Estou avançando sem concluir o que está pendente nesta etapa. Assumo a responsabilidade por esta decisão e sei que as pendências continuam aparecendo neste cliente.';
  function termoDialogo(pendentes, enviar, aoLiberar) {
    var ta = null; var ck = null; var info = null; var cont = null;
    var abriuNo = document.activeElement;   // quem abriu o termo: o foco volta para lá ao fechar (só este diálogo; o dialogo() dos outros não muda)
    function valido() { var t = ta.value.trim(); return t.length >= 10 && t.length <= 300 && ck.checked === true; }
    var dg = dialogo('Liberar por minha conta', function (box) {
      box.appendChild(el('p', 'jor-nota', TERMO_TEXTO));
      if (pendentes && pendentes.length) {
        box.appendChild(el('p', 'jor-nota', 'Pendente agora:'));
        var ul = el('ul', 'jor-termo-pend'); pendentes.forEach(function (t) { ul.appendChild(el('li', '', t.charAt(0).toUpperCase() + t.slice(1))); }); box.appendChild(ul);
      }
      ta = el('textarea', 'jor-ta'); ta.maxLength = 300; ta.setAttribute('aria-label', 'Motivo (10 a 300 caracteres)'); ta.setAttribute('aria-required', 'true'); ta.placeholder = 'Ex.: o cliente tem urgência e a Cemig já aprovou…';
      var lb = el('label', 'jor-libera-mot', 'Motivo'); lb.appendChild(ta); box.appendChild(lb);
      cont = el('p', 'jor-nota', '0/300 · mínimo 10'); cont.setAttribute('aria-live', 'polite'); box.appendChild(cont);
      ck = el('input'); ck.type = 'checkbox'; ck.id = 'jor-termo-ck';
      var lc = el('label', 'jor-termo-chk'); lc.appendChild(ck); lc.appendChild(el('span', '', 'Li e assumo a responsabilidade')); box.appendChild(lc);
      info = el('p', 'jor-erro'); info.setAttribute('role', 'status'); box.appendChild(info);
      return { foco: ta };
    }, 'Liberar', function (b) {
      if (!valido()) return;
      b.disabled = true; b.setAttribute('aria-disabled', 'true'); info.textContent = '';
      enviar({ aceite: true, motivo: ta.value.trim() }).then(function (r) {
        if (r.status === 200 && r.json && r.json.ok !== false) { fecharDlg(); devolverFoco(); aoLiberar(r); return; }
        b.disabled = !valido(); b.setAttribute('aria-disabled', b.disabled ? 'true' : 'false'); info.textContent = msgDe(r, 'Não consegui liberar agora. Tente de novo.');
      }).catch(function () {
        // A chamada rejeitou (rede caiu, tempo esgotado): o botão volta e a mensagem fica no próprio diálogo.
        b.disabled = !valido(); b.setAttribute('aria-disabled', b.disabled ? 'true' : 'false'); info.textContent = 'Não consegui liberar agora. Tente de novo.';
      });
    });
    var dl = document.querySelector('.jor-dlg');
    if (dl) { dl.setAttribute('aria-modal', 'true'); dl.classList.add('jor-dlg-termo'); }
    // O foco fica preso no diálogo (textarea, caixa, Cancelar, Liberar e volta) e, ao fechar por qualquer caminho, volta para quem abriu.
    function devolverFoco() {
      document.removeEventListener('keydown', prender);
      var no = abriuNo; abriuNo = null;
      if (no && typeof no.focus === 'function') no.focus();
    }
    function prender(ev) {
      if (!document.querySelector('.jor-dlg-termo')) { devolverFoco(); return; }   // Esc (ou outro caminho) já fechou
      if (ev.key !== 'Tab') return;
      var lista = Array.prototype.slice.call(dl.querySelectorAll('textarea,input,button')).filter(function (x) { return !x.disabled; });
      if (!lista.length) return;
      var i = lista.indexOf(document.activeElement);
      if (ev.shiftKey ? i <= 0 : (i < 0 || i === lista.length - 1)) { ev.preventDefault(); lista[ev.shiftKey ? lista.length - 1 : 0].focus(); }
    }
    if (dl) {
      document.addEventListener('keydown', prender);
      Array.prototype.slice.call(dl.querySelectorAll('button')).forEach(function (x) { if (x.textContent === 'Cancelar') x.addEventListener('click', devolverFoco); });
      dl.addEventListener('click', function (ev) { if (ev.target === dl) devolverFoco(); });
    }
    function atualiza() {
      var n = ta.value.trim().length;
      cont.textContent = ta.value.length + '/300 · ' + (n < 10 ? 'mínimo 10' : 'ok');
      dg.salvar.disabled = !valido(); dg.salvar.setAttribute('aria-disabled', dg.salvar.disabled ? 'true' : 'false');
    }
    ta.addEventListener('input', atualiza); ck.addEventListener('change', atualiza);
    atualiza();
    return dg;
  }
  /** Etapas 1 a 3: POST .../liberar. A etapa da vez conclui com as pendências e a próxima abre. */
  function termoEtapa(e) {
    termoDialogo(faltaDaEtapa(e), function (extra) {
      return api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + '/liberar', 'POST', { etapa: e.n, aceite: extra.aceite, motivo: extra.motivo }, 200000);
    }, function (r) {
      O.painel = null; O.aba = null; O.msg = '';
      var num = r.json.numero;
      toast(r.json.aviso || (e.n === 2 && num && num.ok === false ? 'Etapa liberada. O número da obra ainda não saiu: use Tentar o número de novo.' : 'Etapa liberada por sua conta. As pendências continuam aparecendo.'));
      carregarObra();
    });
  }
  /** Etapas 4 a 7: o mesmo POST da abertura forçada (etapa-obra com forcar), agora com aceite e motivo de quem é dono da etapa. */
  function termoObra(etapa) {
    var e = etapasMescladas()[etapa - 1];
    termoDialogo(e ? faltaDaEtapa(e) : [], function (extra) {
      return api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + '/etapa-obra', 'POST', { etapa: etapa, forcar: true, aceite: extra.aceite, motivo: extra.motivo }, 60000);
    }, function (r) { toast(r.json.aviso || 'Etapa liberada por sua conta. As pendências continuam aparecendo.'); carregarObra(); });
  }
  /** Forçar a abertura: o motivo é opcional e a confirmação mora no próprio diálogo (o botão diz o que acontece). */
  function forcarDialogo(etapa, nomeProx) {
    var ta = null; var info = null;
    dialogo('Abrir ' + nomeProx + ' mesmo assim', function (box) {
      box.appendChild(el('p', 'jor-nota', 'O que falta nesta etapa continua aparecendo, mas não segura mais a próxima. Fica registrado quem abriu e quando.'));
      ta = el('textarea', 'jor-ta'); ta.maxLength = 300; ta.setAttribute('aria-label', 'Motivo (opcional)'); ta.placeholder = 'Ex.: obra antiga, a carga já foi entregue…';
      var lb = el('label', 'jor-libera-mot', 'Motivo (opcional)'); lb.appendChild(ta); box.appendChild(lb);
      info = el('p', 'jor-erro'); info.setAttribute('role', 'status'); box.appendChild(info);
      return { foco: ta };
    }, 'Sim, abrir ' + nomeProx, function (b) {
      b.disabled = true; info.textContent = '';
      api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + '/etapa-obra', 'POST', { etapa: etapa, forcar: true, motivo: ta.value.trim() }, 60000).then(function (r) {
        if (r.status === 200 && r.json && r.json.ok !== false) { fecharDlg(); toast('Etapa aberta.'); carregarObra(); return; }
        b.disabled = false; info.textContent = msgDe(r, 'Não consegui abrir agora. Tente de novo.');
      });
    });
  }
  /** Prazo e cobrança da etapa da vez: uma faixa fina no topo do passo, com o Esperando. */
  function faixaPrazo(d, e) {
    var f2 = O.fase2; var pz = el('div', 'jor-prazo');
    var sit = e.situacao || { tipo: 'sem_prazo', texto: '' };
    var dv = e.prazo && e.prazo.vence ? ddmm(e.prazo.vence) : '';
    var rotP = e.prazo && e.prazo.rotulo && e.prazo.rotulo !== 'Prazo' ? e.prazo.rotulo : '';
    // A data aparece uma vez só: quando a situação já diz "vence dd/mm", fica só ela (e o nome do prazo, se for outro).
    if (dv) { if (!(sit.texto && sit.texto.indexOf(dv) >= 0)) pz.appendChild(el('span', 'jor-prazo-d', (rotP || 'Prazo') + ' ' + dv)); else if (rotP) pz.appendChild(el('span', 'jor-prazo-d', rotP)); }
    if (sit.texto) pz.appendChild(el('span', sit.tipo === 'atrasada' || sit.tipo === 'travada' ? 'jor-erro' : sit.tipo === 'no_prazo' || sit.tipo === 'vence_hoje' ? 'jor-ok' : '', sit.texto));
    var esp = e.n <= 3 ? d.esperando : (f2 ? f2.esperando : null);
    var podeEsp = e.n <= 3 ? d.pode.esperar : !!(f2 && f2.pode && f2.pode.esperar);
    var ac = el('span', 'jor-prazo-ac');
    if (esp && esp.etapa === e.n) {
      pz.appendChild(el('span', '', 'Esperando até ' + ddmm(esp.ate) + ' · ' + nomeBonito(esp.motivo)));
      if (podeEsp) ac.appendChild(btn('Voltar a cobrar', 'jor-btn-link', function () { esperar({ voltar: true }, e.n); }));
    } else if (podeEsp && e.n <= 8 && !e.concluida_em) {
      var be = btn('Esperando', 'jor-btn-link', function () { esperarDialogo(e.n); }); be.title = 'Pausa a cobrança até uma data, com o motivo.'; ac.appendChild(be);
    }
    if (ac.firstChild) pz.appendChild(ac);
    if (window.Jornada.extras.avisos) { var av = el('div', 'jor-prazo-av'); window.Jornada.extras.avisos(av, O.fase3, e.n); if (av.firstChild) pz.appendChild(av); }
    return pz.firstChild ? pz : null;
  }

  /** O nome do que falta, pelo passo onde se resolve (nunca a lista crua de chaves). */
  var FALTA_ROT = {
    nome: 'confirmar os dados do cliente', telefone: 'confirmar os dados do cliente', endereco: 'confirmar os dados do cliente', endereco_usina: 'confirmar os dados do cliente', email: 'confirmar os dados do cliente',
    placas: 'confirmar a venda', inversor: 'confirmar a venda', valor: 'confirmar a venda', pagamento: 'confirmar a venda', prazo: 'o prazo prometido', proposta: 'ligar a proposta aceita',
    financiamento: 'responder se tem financiamento', proposta_banco: 'a proposta de banco', papel_contrato: 'gerar o contrato ou anexar o feito fora', papel_procuracao: 'gerar a procuração',
    documento: 'documentos e fotos do cliente', conta_luz: 'documentos e fotos do cliente', fachada: 'documentos e fotos do cliente', padrao: 'documentos e fotos do cliente', disjuntor: 'documentos e fotos do cliente', medidor: 'documentos e fotos do cliente',
    documento_financiamento: 'documentos e fotos do cliente', comprovante_endereco_financiamento: 'documentos e fotos do cliente', excedente: 'o excedente', conta_excedente: 'o excedente',
    contrato_assinado: 'assinaturas do passo 2', procuracao: 'assinaturas do passo 2', vistoria: 'vistoria com 80% preenchido',
  };
  /** A ordem dos itens da etapa 1 como a tela mostra (venda, documentos, cliente, papéis): o rodapé segue a mesma. */
  function ordemDaTela(itens) {
    var ordem = BLOCOS_P1.reduce(function (a, k) { return a.concat(CHAVES_P1[k]); }, []);
    var pos = function (i) { var x = ordem.indexOf(i.chave); return x < 0 ? ordem.length : x; };
    return itens.map(function (i, n) { return { i: i, n: n }; }).sort(function (a, b) { return pos(a.i) - pos(b.i) || a.n - b.n; }).map(function (x) { return x.i; });
  }
  function faltaDaEtapa(e, ok) {
    var out = []; var pend = [];
    (e.n === 1 ? ordemDaTela(e.itens || []) : (e.itens || [])).forEach(function (i) {
      if (i.feito || opc(i) || (ok && !ok(i))) return;
      if (i.bloco === 'pendentes') { var q = PEDIDOS.filter(function (p) { return p.item === i.chave; })[0]; pend.push(minus(q ? q.rot : i.texto)); return; }
      var t = e.n <= 3 && FALTA_ROT[i.chave] ? FALTA_ROT[i.chave] : minus(i.texto);
      // Papel gerado mas desatualizado: a api manda o item como não feito; o recado é gerar de novo.
      if (i.chave === 'papel_contrato' && papelVelho(O.dados, 'contrato')) t = 'gerar o contrato de novo (os dados mudaram)';
      if (i.chave === 'papel_procuracao' && papelVelho(O.dados, 'procuracao')) t = 'gerar a procuração de novo (os dados mudaram)';
      if (out.indexOf(t) < 0) out.push(t);
    });
    if (pend.length) out.push('o pendente do passo 1 (' + juntar(pend) + ')');
    return out;
  }
  /** O bloco do passo 1 onde se resolve cada frase do rodapé (o atalho leva até ele). */
  var FALTA_BLOCO = {
    'confirmar a venda': 'venda', 'o prazo prometido': 'venda', 'ligar a proposta aceita': 'venda',
    'responder se tem financiamento': 'documentos', 'a proposta de banco': 'documentos', 'documentos e fotos do cliente': 'documentos', 'o excedente': 'documentos',
    'confirmar os dados do cliente': 'cliente',
    'gerar o contrato ou anexar o feito fora': 'papeis', 'gerar a procuração': 'papeis', 'gerar o contrato de novo (os dados mudaram)': 'papeis', 'gerar a procuração de novo (os dados mudaram)': 'papeis',
  };
  function blocoDaFalta(t) { return FALTA_BLOCO[t] || (/^o pendente do passo 1/.test(t) ? 'documentos' : null); }
  /**
   * "Para concluir, falta:" e um item por pendência (o que a api exige). Com `alvo(t)` devolvendo uma função, o item é um atalho:
   * tocar abre o bloco e rola até ele. Sem atalho, é só texto (sem cara de botão).
   */
  function fraseFalta(txt, itens, alvo) {
    var f = el('div', 'jor-portao-frase'); f.appendChild(el('span', '', txt));
    var ul = el('ul', 'jor-pe-falta');
    itens.forEach(function (t) {
      var rot = t.charAt(0).toUpperCase() + t.slice(1); var ir = alvo ? alvo(t) : null;
      var li = el('li', ir ? 'at' : 'tx');
      if (ir) {
        var b = el('button', 'jor-pe-at'); b.type = 'button'; b.appendChild(el('span', '', rot)); b.appendChild(el('span', 'jor-pe-seta', '›'));
        b.setAttribute('aria-label', rot + ': ir até lá'); b.addEventListener('click', ir); li.appendChild(b);
      } else li.textContent = rot;
      ul.appendChild(li);
    });
    f.appendChild(ul); return f;
  }
  /** Quem pode concluir a etapa: `conclui_por` (nomes, que a api manda) ou, sem ele, os donos da etapa. */
  function quemConclui(e) {
    var l = Array.isArray(e.conclui_por) && e.conclui_por.length ? e.conclui_por : (e.dono || []);
    var out = [];
    l.forEach(function (x) { var n = nomeBonito(x && typeof x === 'object' ? x.nome : x); if (n && out.indexOf(n) < 0) out.push(n); });
    return out;
  }
  /** O pé do passo: o que falta, em etiquetas, e o Concluir que libera o próximo. */
  function rodapePasso(d, p, m) {
    var i = m.lista.indexOf(p); var prox = m.lista[i + 1] || null;
    var e = m.ets[p.etapa - 1]; var atual = atualEtapa();
    var cx = el('div', 'jor-pe'); var barra = el('div', 'jor-portao-barra'); cx.appendChild(barra);
    var irProx = prox ? (prox.num ? 'o passo ' + prox.num : prox.titulo) : '';
    if (O.msg) { var mm = el('p', 'jor-erro', O.msg); mm.setAttribute('role', 'status'); cx.insertBefore(mm, barra); }
    // A obra não tem Concluir: as abas 5 a 7 abrem a seguinte sozinhas e a 8 tem o botão final dentro dela.
    if (p.obra) return null;
    if (!p.api) {
      // Passo 2 (o p3): fecha pelos itens, aqui na tela. O passo 1 fecha a etapa 1 da api, como os outros.
      var falta = faltaDoP3(d);
      var ja = etapaFeita(e, atual);
      barra.appendChild(falta.length && !ja ? fraseFalta('Para seguir, falta:', falta, function () { return function () { irPara('jor-s-assinados'); }; }) : el('p', 'jor-portao-frase', ja ? 'Passo concluído.' : 'Tudo pronto neste passo.'));
      if (prox) {
        var b1 = btn(prox.feito || ja ? 'Ir para ' + irProx : 'Concluir e ir para ' + irProx, prox.feito || ja ? 'jor-btn-grande' : 'jor-btn-pri jor-btn-grande', function () { irAba(prox.id); });
        b1.disabled = !!falta.length && !ja; barra.appendChild(b1);
      }
      return cx;
    }
    if (etapaFeita(e, atual)) {
      barra.appendChild(el('p', 'jor-portao-frase', (p.obra ? 'Etapa concluída' : 'Passo concluído') + (e.concluida_em && dataCurta(e.concluida_em) ? ' em ' + dataCurta(e.concluida_em) : '') + porTrello(e) + '.'));
      if (prox && prox.livre) barra.appendChild(btn('Ir para ' + irProx, 'jor-btn-grande', function () { irAba(prox.id); }));
      return cx;
    }
    var faltaE = faltaDaEtapa(e);
    var f2 = O.fase2;
    var podeLista = e.n <= 3 ? (d.pode.concluir || []) : ((f2 && f2.pode && f2.pode.concluir) || []);
    var pode = podeLista.indexOf(e.n) >= 0 && e.falta === 0;
    // Botão cinza sempre com o motivo escrito ao lado: o que falta, ou (tudo pronto, sem permissão) quem conclui este passo.
    var frase = null;
    var atalho = p.id === 'p1' ? function (t) { var k = blocoDaFalta(t); return k ? function () { abrirBloco(k); } : null; } : null;
    if (e.falta > 0) frase = fraseFalta('Para concluir, falta:', faltaE.length ? faltaE : [plural(e.falta, 'item', 'itens')], atalho);
    else if (pode) frase = el('p', 'jor-portao-frase', 'Tudo pronto para concluir.');
    else { var qc = quemConclui(e); frase = el('p', 'jor-portao-frase', qc.length ? 'Tudo pronto. Quem conclui este passo: ' + juntar(qc) + '.' : 'Tudo pronto. Você não tem permissão para concluir este passo.'); }
    frase.id = 'jor-pe-motivo'; barra.appendChild(frase);
    var rot = e.n === 8 ? 'Finalizar a obra' : e.n === 3 ? 'Concluir a homologação' : p.obra ? 'Concluir ' + minus(e.nome) : 'Concluir e ir para ' + irProx;
    var bc = btn(rot, 'jor-btn-pri jor-btn-grande', function () { concluir(e.n, bc); });
    bc.disabled = !pode;
    if (!pode) bc.setAttribute('aria-describedby', 'jor-pe-motivo');
    barra.appendChild(bc);
    // A exceção, visível e com responsável: libera a próxima etapa sem concluir as pendências, depois de assinar o termo. A sequência segue travada por padrão.
    if (e.n <= 3 && ((d.pode && d.pode.liberar) || []).indexOf(e.n) >= 0) barra.appendChild(btn('Liberar a próxima etapa por minha conta', 'jor-btn-link', function () { termoEtapa(e); }));
    if ((e.itens || []).some(function (x) { return x.bloco === 'pendentes' && !x.feito; })) {
      var lk = el('p', 'jor-nota'); lk.appendChild(btn('Ir para o passo 1', 'jor-btn-link', function () { irAba('p1'); })); cx.appendChild(lk);
    }
    var nx = m.ets[e.n];
    if (nx && e.n !== 3 && e.n !== 8 && (nx.dono || []).length) cx.appendChild(el('p', 'jor-nota', 'Ao concluir: abre ' + (prox && prox.num ? 'o passo ' + prox.num : nx.nome) + ' e ' + (nx.dono || []).map(function (x) { return nomeBonito(x.nome); }).join(' e ') + ' recebe o aviso.'));
    if (e.n === 2) cx.appendChild(el('p', 'jor-nota', 'Entrada, financiamento e comissões não travam este passo.'));
    if (e.n === 3) cx.appendChild(el('p', 'jor-nota', 'Ao concluir: abre a Compra (Thiago e Diego).'));
    if (e.n === 8) cx.appendChild(el('p', 'jor-nota', 'Fechada, a conta trava. Só o Thiago reabre, com motivo.'));
    return cx;
  }
  /** Abas 5 a 8: o que jornada-obra.js desenha. A 8 junta a entrega e a liberação, e o pós-venda (jornada-posvenda.js) no fim. */
  function corpoAbaObra(c, d, a) {
    var J = window.Jornada.etapas;
    if (O.fase2 && ehComissionamento(a) && J.comissionamento) { J.comissionamento(c, d, O.fase2, O.fase3); return; }
    var e = etapasMescladas()[a.etapas[0] - 1];
    if (O.fase2 && e && J[a.etapas[0]]) { J[a.etapas[0]](c, d, e, O.fase2); return; }
    c.appendChild(el('p', 'jor-erro', 'Não consegui ler esta parte agora.')); c.appendChild(btn('Tentar de novo', '', carregarObra));
  }

  // ── O Resumo ────────────────────────────────────────────────────────────────────────────────────────────────
  /** O bloco de Comissões do Resumo aparece a partir da etapa 2, com o dinheiro visível. Fora disso, "Sua comissão" fica na venda. */
  function comissoesNaTela() { return atualEtapa() >= 2 && !!O.dinheiro && O.dinheiro.visivel !== false && !!(window.Jornada.dinheiro && window.Jornada.dinheiro.blocoComissoes); }
  /** "Sua comissão" é só de quem vendeu: o servidor manda `sou_vendedor`. Quem apenas edita a venda (a Giovanna, o ADM) não vê a comissão da vendedora como se fosse dela. */
  function mostraSuaComissao(d, com, e1) {
    return !!(com && e1 && e1.dono && e1.dono[0] && com.nome === e1.dono[0].nome && d.sou_vendedor === true && d.pode && d.pode.editar_venda);
  }
  function abaResumo(c, d, m) {
    var ll = linhaLendo(d); if (ll) c.appendChild(ll);
    var g = el('div', 'jor-res-g');
    var esq = el('div', 'jor-res-col'); var dir = el('div', 'jor-res-col');
    esq.appendChild(grupoCliente(d)); esq.appendChild(grupoConta(d)); esq.appendChild(grupoVenda(d));
    dir.appendChild(grupoAndamento(d, m)); dir.appendChild(grupoDocs(d));
    add(g, esq, dir); c.appendChild(g);
    // O caixa: entradas, saídas e saldo (só com o Livro liberado pela api), as comissões e o prêmio de quem indicou.
    var dz = el('div', 'jor-res-din'); dz.id = 'jor-s-caixa';
    if (window.Jornada.dinheiro && window.Jornada.dinheiro.faixa) window.Jornada.dinheiro.faixa(dz, O.dinheiro);
    if (comissoesNaTela()) window.Jornada.dinheiro.blocoComissoes(dz, d, O.dinheiro);
    if (window.Jornada.extras.indicacao) window.Jornada.extras.indicacao(dz, d, O.fase3);
    if (dz.firstChild) c.appendChild(dz);
  }
  function tituloGrupo(txt, etiq) { var t = el('div', 'jor-grp-t'); t.appendChild(el('h3', '', txt)); if (etiq) t.appendChild(etiq); return t; }
  function grupoCliente(d) {
    var box = el('div', 'jor-grp'); box.id = 'jor-s-cliente'; box.tabIndex = -1;
    var its = itensDe(d, CAMPOS_CLIENTE.map(function (c) { return c.chave; }).filter(function (k) { return k !== 'endereco_usina'; }));
    var falta = its.filter(function (i) { return !i.feito; }).length;
    var tg = tituloGrupo('Cliente', its.length ? etq(falta ? 'Falta confirmar ' + falta : 'Confirmado', falta ? 'fo' : 'ok') : null);
    tg.appendChild(ajudaQ('A IA lê a CNH, a conta de luz, o contrato, a procuração, o orçamento e o comprovante, e preenche o que estiver vazio. Ela nunca troca um dado já preenchido. Ao lado de cada dado aparece de onde ele veio. Nome, CPF, telefone, e-mail e endereços editados voltam a pedir confirmação no passo 1.'));
    box.appendChild(tg);
    var g = el('div', 'jor-ficha-g'); var et1 = d.etapas[0];
    fichaCliente().forEach(function (x) { g.appendChild(campoFicha(d, et1, x[0], !!x[1])); });
    box.appendChild(g);
    return box;
  }
  /** Quando todo dado lido pela IA no grupo veio do mesmo documento (2 ou mais), a origem sobe para o título e sai de cada célula. */
  function origemComum(d, lista) {
    var txts = lista.map(function (x) { var o = origemInfo(d, x[0]); var v = lerCampos(d, x[0]); return o && o.ia && v && cheio(x[0], v) ? o.txt : null; }).filter(Boolean);
    return txts.length >= 2 && txts.every(function (t) { return t === txts[0]; }) ? txts[0] : '';
  }
  /** A conta de luz da usina: unidade consumidora, concessionária, titular, classe, consumo e o endereço da usina. */
  function grupoConta(d) {
    var box = el('div', 'jor-grp'); box.id = 'jor-s-conta'; box.tabIndex = -1;
    var it = itensDe(d, ['endereco_usina']).filter(function (i) { return !i.feito; });
    var tg = tituloGrupo('Conta de luz', it.length ? etq('Falta confirmar 1', 'fo') : null);
    var og = origemComum(d, fichaConta()); if (og) tg.insertBefore(el('span', 'jor-grp-org', 'Lido ' + og), tg.children[1] || null);
    box.appendChild(tg);
    var g = el('div', 'jor-ficha-g'); var et1 = d.etapas[0];
    fichaConta().forEach(function (x) { g.appendChild(campoFicha(d, et1, x[0], !!x[1], og)); });
    box.appendChild(g);
    return box;
  }
  /** Uma linha de leitura do resumo: vazio vira "Falta", em tom apagado. `cel` liga a linha ao destaque da leitura; `org` é a origem (venda_origem). */
  function linhaRes(rot, valor, ok, cls, cel, org, chave) {
    var v = valor ? (typeof valor === 'string' ? el('div', 'jor-rc-v' + (cls ? ' ' + cls : ''), valor) : valor) : el('div', 'jor-rc-v vazio', VAZIO_TXT);
    var r = celula(rot, v, ok && !!valor);
    // Vazio: vermelho quando a api exige o item (proposta, kit, valor, pagamento, prazo); amarelo quando não.
    if (!valor && chave) marcaFalta(r, exigido(chave) ? 'ob' : 'op');
    if (cel) { r.dataset.cel = cel; if (novoAgora(cel)) r.classList.add('jor-novo'); }
    if (valor && org && org.fonte === 'ia') r.appendChild(el('span', 'jor-rc-org', ROT_DOC[org.doc] || 'lido pela IA'));
    return r;
  }
  /** O valor e o pagamento só aparecem quando a api mandou o valor (ela decide quem vê: o vendedor vê, mesmo sem o Livro). */
  function vendaDe(d) {
    var vv = d.venda; var dc = d.dados_cliente || {};
    var vede = !!(vv && vv.valor_centavos !== undefined) || dc.valor_centavos !== undefined;
    var valorC = vv && vv.valor_centavos > 0 ? vv.valor_centavos : (typeof dc.valor_centavos === 'number' && dc.valor_centavos > 0 ? dc.valor_centavos : 0);
    var pgs = vv && vv.pagamento && vv.pagamento.length ? vv.pagamento : (Array.isArray(dc.pagamento) ? dc.pagamento : []);
    return { vv: vv, vede: vede, valorC: valorC, pgs: pgs };
  }
  function txtPagamento(pgs) { return pgs.map(function (x) { return (FORMAS_ROT[x.forma] || x.forma) + ' ' + reais(x.valor_centavos) + (x.obs ? ' · ' + x.obs : ''); }); }
  function grupoVenda(d) {
    var box = el('div', 'jor-grp'); box.id = 'jor-s-venda'; box.tabIndex = -1;
    var V = vendaDe(d); var vv = V.vv; var kv = d.kit_vendido || {};
    var tg = tituloGrupo('Venda');
    // A venda se edita num lugar só (04/12/2026): a "Venda fechada" do passo 1, com o kit, o valor, o pagamento e o prazo no mesmo formulário.
    if (d.pode.editar_venda) { var be = btn(vv ? 'Editar' : 'Preencher', 'jor-btn-link', function () { abrirVendaFechada(true); }); be.setAttribute('aria-label', (vv ? 'Editar' : 'Preencher') + ' a venda no passo 1'); tg.appendChild(be); }
    box.appendChild(tg);
    var g = el('div', 'jor-resumo uma');
    var kw = kv.kwp || (d.proposta && d.proposta.kwp);
    g.appendChild(linhaRes('Proposta', d.proposta ? d.proposta.codigo + (kw ? ' · ' + String(kw).replace('.', ',') + ' kWp' : '') : '', false, '', '', null, 'proposta'));
    var vo = (d.dados_cliente && d.dados_cliente.venda_origem) || {};
    // O equipamento FINAL é o comprado (19/11/2026). Antes da compra, a proposta, com a etiqueta "da proposta".
    var ef = d.equipamento_final && d.equipamento_final.origem === 'compra' ? d.equipamento_final : null;
    // Onde foi comprado: "· Fornecedor" por item; se todos os itens vierem do mesmo fornecedor, uma vez só no fim.
    function txtEq(ls) {
      ls = ls || []; var forns = ls.map(function (x) { return x.fornecedor || ''; }); var igual = forns.length > 1 && forns[0] && forns.every(function (f) { return f === forns[0]; });
      var t = ls.map(function (x, i) { return (x.quantidade ? String(x.quantidade).replace('.', ',') + ' x ' : '') + (x.descricao || [x.marca, x.modelo].filter(Boolean).join(' ')) + (!igual && forns[i] ? ' · ' + forns[i] : ''); }).join('; ');
      return t && igual ? t + ' · todos: ' + forns[0] : t;
    }
    var orgP = d.equipamento_final && d.equipamento_final.origem === 'proposta' ? 'da proposta' : '';
    [['Placas', ef ? txtEq(ef.modulos) : txtKit(kv.placas), 'placas'], ['Inversor', ef ? txtEq(ef.inversores) : txtKit(kv.inversor), 'inversor']].forEach(function (x) {
      var r = linhaRes(x[0], x[1], !!conf(d, x[2]), '', 'v-' + x[2], null, x[2]);
      var o = ef ? 'comprado' : orgP; if (x[1] && o) r.appendChild(el('span', 'jor-rc-org', o));
      // O equipamento muda em qualquer etapa: o comprado se corrige na Compra; o da venda, no passo 2.
      if (!semEquip(d) && d.kit_vendido) {
        var ch = x[2]; var bc = btn(ef ? 'Editar na Compra' : 'Editar', 'jor-fc-ed', function () { if (ef) { irAba('e4'); return; } if (!d.pode.editar_venda) O.edita['kit.' + ch] = true; abrirVendaFechada(!!d.pode.editar_venda); });
        bc.setAttribute('aria-label', (ef ? 'Editar na Compra: ' : 'Editar ') + x[0].toLowerCase()); r.appendChild(bc);
      }
      g.appendChild(r);
    });
    if (V.vede) {
      var vc = null; if (V.valorC) { vc = el('div', 'jor-rc-v', reais(V.valorC)); if (vv && vv.desconto_centavos > 0) vc.appendChild(el('small', '', 'Desconto de ' + reais(vv.desconto_centavos))); }
      g.appendChild(linhaRes('Valor', vc, !!conf(d, 'valor'), '', 'v-valor', vo.valor, 'valor'));
      var pv = null; if (V.pgs.length) { pv = el('div', 'jor-rc-v'); txtPagamento(V.pgs).forEach(function (t) { pv.appendChild(el('span', 'jor-rc-lin', t)); }); }
      g.appendChild(linhaRes('Pagamento', pv, !!conf(d, 'pagamento'), '', 'v-pagamento', vo.pagamento, 'pagamento'));
    }
    g.appendChild(linhaRes('Prazo', vv && vv.prazo_prometido ? vv.prazo_prometido : '', false, '', 'v-prazo', vo.prazo, 'prazo'));
    var e1 = d.etapas[0]; var vEm = e1 && e1.aberta_em ? quando(e1.aberta_em).split(' ')[0] : '';
    g.appendChild(linhaRes('Vendedor', nomeBonito(d.card.vendedor) + (vEm ? ' · ' + vEm : '')));
    if (vv && vv.nota) g.appendChild(linhaRes('Nota', vv.nota));
    box.appendChild(g);
    var com = (d.comissoes || []).filter(function (x) { return x.papel === 'venda'; })[0];
    if (mostraSuaComissao(d, com, e1) && !comissoesNaTela()) {
      box.appendChild(el('p', 'jor-nota', 'Sua comissão: ' + reais(com.valor_centavos) + ' (' + (com.pb / 100) + '% do vendido). Paga depois que a entrada entrar.'));
    }
    // A proposta e a venda da planilha ligadas a este card (ligar, desligar).
    var lig = emprestar(box, ['vinc']); lig.id = 'jor-s-ligacoes'; lig.tabIndex = -1;
    return box;
  }
  /** O andamento: uma linha por passo, com o resultado ou o que falta. */
  function grupoAndamento(d, m) {
    var box = el('div', 'jor-grp'); box.appendChild(tituloGrupo('Andamento'));
    var ol = el('ol', 'jor-and');
    var atual = atualEtapa();
    m.lista.forEach(function (p, i) {
      var est = p.feito ? 'feito' : p.id === m.atual ? 'atual' : p.livre ? 'aberto' : 'travado';
      var li = el('li', 'jor-and-l ' + est + (p.aviso ? ' av' : ''));
      var mk = el('span', 'jor-ab-mk'); mk.setAttribute('aria-hidden', 'true');
      if (est === 'feito') mk.appendChild(icone('ok')); else if (p.num) mk.textContent = String(p.num); else if (est === 'travado') mk.appendChild(icone('cadeado')); else mk.appendChild(el('i'));
      var pd = pendencia(d, p, m); if (pd) mk.appendChild(el('b', 'jor-ab-pd ' + pd));
      li.appendChild(mk);
      var tx = el('div', 'jor-and-tx');
      var t = el('b', '', p.titulo); tx.appendChild(t);
      var linha = linhaAndamento(d, p, est, atual, est === 'travado' && p.obra ? textoAbre(m.lista, i) : '');
      if (linha) tx.appendChild(linha);
      li.appendChild(tx);
      if (est !== 'travado') { var ab = btn('Abrir', 'jor-btn-link', function () { irAba(p.id); }); ab.setAttribute('aria-label', 'Abrir ' + (p.num ? 'o passo ' + p.num + ', ' : '') + p.titulo); li.appendChild(ab); }
      ol.appendChild(li);
    });
    box.appendChild(ol);
    return box;
  }
  function linkFora(url, rot, aria) { if (!/^https:\/\//.test(String(url || ''))) return null; var a = el('a', '', rot); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.setAttribute('aria-label', aria); return a; }
  function linhaAndamento(d, p, est, atual, abre) {
    var s = el('span', 'jor-and-s');
    function txt(t) { s.appendChild(document.createTextNode(t)); return s; }
    if (est === 'travado') return txt(abre ? abre + '.' : 'Abre depois ' + (p.num > 1 ? 'do passo ' + (p.num - 1) : 'da etapa anterior') + '.');
    if (p.obra) {
      var eo = etapasMescladas(); var eu = eo[p.etapas[p.etapas.length - 1] - 1];
      if (p.feito) return txt('Concluído' + (eu && eu.concluida_em ? ' em ' + dataCurta(eu.concluida_em) : '') + (ehComissionamento(p) ? '. Pós-venda em andamento.' : '.'));
      var fz = []; p.etapas.forEach(function (n) { ((eo[n - 1] || {}).itens || []).forEach(function (i) { if (!i.feito && !opc(i)) fz.push(i.texto); }); });
      return txt(fz.length ? fz[0] + (fz.length > 1 ? ' (e mais ' + (fz.length - 1) + ')' : '') + '.' : 'Em andamento.');
    }
    var e = (etapasMescladas())[p.etapa - 1];
    // Passo feito nunca diz "Falta" ao lado do tique: diz quando concluiu (o p1 com pendência tem a linha própria, logo abaixo).
    var fezEm = p.feito && e && e.concluida_em && dataCurta(e.concluida_em) ? 'Concluído em ' + dataCurta(e.concluida_em) : 'Concluído';
    if (p.id === 'p1') {
      var pend = pendentesDe(d);
      if (p.aviso) { s.className += ' av'; return txt('Concluído com pendência: ' + juntar(pend.map(function (i) { var q = PEDIDOS.filter(function (x) { return x.item === i.chave; })[0]; return minus(q ? q.rot : i.texto); })) + '.'); }
      if (p.feito) return txt(fezEm + '.');
      // O passo 1 fecha a etapa 1 da api: o que falta é o que ela conta (documentos, venda, cliente e papéis).
      var nf = e && typeof e.falta === 'number' ? e.falta : faltaDoP1(d).length;
      var pp = d.papeis || {};
      var ctr = pp.contrato ? 'contrato gerado em ' + dataCurta(pp.contrato.gerado_em) : temSlot(d, 'contrato_externo') ? 'contrato feito fora anexado' : '';
      return txt((nf ? 'Falta ' + plural(nf, 'item', 'itens') : 'Tudo pronto para concluir') + (ctr ? ', ' + ctr : '') + '.');
    }
    if (p.id === 'p3') {
      var f3 = faltaDoP3(d);
      txt(f3.length && !p.feito ? 'Falta: ' + juntar(f3) + '.' : f3.length ? fezEm + '.' : 'Contrato e procuração assinados.');
      if (d.numero && d.numero.estado === 'tem') txt(' Número ' + d.numero.codigo + '.');
      return s;
    }
    if (p.id === 'p4') { var pc = Math.round(Number(d.vistoria_pct) || 0); return txt(p.feito ? fezEm + '.' : 'Relatório ' + pc + '% preenchido' + (pc >= 80 ? '.' : ', precisa de 80%.')); }
    if (p.id === 'p5') {
      var tr = d.trello || {}; var temCartao = (tr.url && tr.fonte !== 'dossie') || tr.tem_cartao;
      var rf = d.relatorio_final; var temRel = !!(rf && rf.url && /^https:\/\//.test(rf.url));
      if (!temCartao && !temRel) return txt(p.feito ? fezEm + '.' : e && e.falta ? 'Falta ' + plural(e.falta, 'item', 'itens') + '. O Trello nasce com tudo pronto.' : 'Tudo pronto.');
      if (temCartao) { txt('Trello criado'); var a1 = linkFora(tr.url, 'Abrir', 'Abrir o cartão no Trello'); if (a1) { txt(' '); s.appendChild(a1); } txt('. '); }
      if (temRel) { txt('Relatório final'); var a2 = linkFora(rf.url, 'Abrir', 'Abrir o relatório final'); if (a2) { txt(' '); s.appendChild(a2); } txt('.'); }
      return s;
    }
    if (p.feito && e && e.concluida_em) return txt('Concluída' + (dataCurta(e.concluida_em) ? ' em ' + dataCurta(e.concluida_em) : '') + '.');
    return txt(est === 'atual' ? 'Em andamento.' : 'Em aberto.');
  }
  var ROT_SLOT = { documento_titular: 'CNH ou identidade', conta_luz: 'Conta de luz', conta_luz_beneficiaria: 'Conta do excedente', fachada: 'Foto da fachada', padrao: 'Foto do padrão',
    disjuntor: 'Foto do disjuntor', medidor: 'Foto do medidor', contrato_assinado: 'Contrato assinado', procuracao: 'Procuração assinada', datasheet_modulo: 'Datasheet da placa',
    datasheet_inversor: 'Datasheet do inversor', kmz: 'KMZ do local', art: 'ART', art_comprovante: 'Comprovante da ART', projeto_comprovante: 'Comprovante do engenheiro',
    protocolo: 'Print do protocolo', parecer_acesso: 'Parecer de acesso', orcamento: 'Orçamento ou proposta', outros: 'Outro anexo' };
  FIN_DOCS.concat(OUTROS_DOCS).forEach(function (x) { ROT_SLOT[x.slot] = x.rot; });
  /** Os documentos recebidos, numa lista compacta. "Renomear ou mover" troca para a lista do quadro, que faz isso. */
  function grupoDocs(d) {
    var box = el('div', 'jor-grp'); box.id = 'jor-s-docs'; box.tabIndex = -1;
    var tg = tituloGrupo('Documentos recebidos'); box.appendChild(tg);
    var corpoD = el('div'); box.appendChild(corpoD);
    var esperou = false;
    function pinta() {
      corpoD.replaceChildren(); while (tg.childNodes.length > 1) tg.removeChild(tg.lastChild);
      var st = quadroDoCard();
      // Os que esperam em `a_conferir` (Anexador) não são documento recebido: ficam no bloco Anexar arquivos, no topo da página.
      var arqs = st && !st.carregando && st.docs && Array.isArray(st.docs.arquivos) ? st.docs.arquivos.filter(function (a) { return a && a.slot !== 'a_conferir'; }) : null;
      if (!arqs) {
        corpoD.appendChild(el('p', 'jor-nota', st && !st.carregando ? 'Não consegui ler os documentos agora.' : 'Carregando…'));
        if (!esperou) { esperou = true; quadroPronto(box).then(function () { if (box.isConnected) pinta(); }); }
        return;
      }
      tg.appendChild(el('span', 'jor-etq', String(arqs.length)));
      if (O.organizar) {
        var fecha = btn('Voltar à lista', 'jor-btn-link', function () { O.organizar = false; pinta(); }); tg.appendChild(fecha);
        emprestar(corpoD, ['lista', 'org']);
        return;
      }
      if (arqs.length && st.docs.pode) { var org = btn('Renomear ou mover', 'jor-btn-link', function () { O.organizar = true; pinta(); }); tg.appendChild(org); }
      if (!arqs.length) { corpoD.appendChild(el('p', 'jor-nota', 'Nenhum documento ainda. Eles entram no passo 1.')); return; }
      var ul = el('ul', 'jor-rdocs');
      arqs.slice().sort(function (a, b) { return String(b.em || '').localeCompare(String(a.em || '')); }).forEach(function (a) {
        var li = el('li');
        var rot = ROT_SLOT[a.slot] || (typeof vdcRotuloSlot === 'function' ? vdcRotuloSlot(st, a.slot) : '') || a.slot;
        var tx = el('div', 'jor-rdocs-t'); tx.appendChild(el('b', '', rot));
        var meta = [a.rotulo && a.rotulo !== rot ? a.rotulo : '', a.em ? dataBr(a.em) : ''].filter(Boolean).join(' · ');
        if (meta) tx.appendChild(el('small', '', meta));
        li.appendChild(tx);
        var lk = linkFora(a.url, 'Abrir', 'Abrir ' + rot); if (lk) { lk.className = 'jor-rdocs-ab'; li.appendChild(lk); }
        ul.appendChild(li);
      });
      corpoD.appendChild(ul);
    }
    pinta();
    return box;
  }

  // ── A leitura dos documentos: depois do upload, o servidor lê o arquivo sozinho e preenche o que está vazio ─────────────────
  // Lê sozinho: CNH, conta de luz, comprovante de endereço, contrato, procuração e orçamento. A CNH do titular da homologação (documento_titular_uc)
  // é lida pelo servidor mas não é esperada aqui: ela não preenche a ficha do contratante.
  var SLOTS_LIDOS = { documento_titular: 'a CNH', conta_luz: 'a conta de luz', comprovante_endereco_comprador: 'o comprovante', contrato_assinado: 'o contrato', procuracao: 'a procuração', orcamento: 'o orçamento' };
  // O que cada leitura pode preencher (chaves de dados_cliente; '#' = parte da venda). Só espera quando um deles está vazio.
  // Estado civil e profissão saíram da ficha (06/12/2026, pedido do dono): o contrato e a procuração não usam, então a tela não espera por eles.
  var PESSOA_LIDA = ['nome', 'cpf', 'rg', 'endereco'];
  var CAMPOS_LIDOS = {
    documento_titular: ['nome', 'cpf', 'rg', 'nascimento'],
    conta_luz: ['endereco', 'endereco_ponto', 'unidade_consumidora', 'concessionaria', 'titular_conta', 'uc_classe', 'consumo_medio_kwh'],
    comprovante_endereco_comprador: ['endereco'],
    contrato_assinado: PESSOA_LIDA.concat(['#valor', '#pagamento', '#prazo']),
    procuracao: PESSOA_LIDA,
    orcamento: ['#valor', '#pagamento', '#prazo'],
  };
  // Contrato, procuração e orçamento têm várias páginas: a leitura demora mais.
  var ESPERA_LEITURA_MS = { contrato_assinado: 50000, procuracao: 50000, orcamento: 50000 };
  var MSG_NADA_NOVO = 'Recebido. Nada novo para preencher na ficha.';
  /** O valor de cada dado do Resumo (a chave é a da célula). Serve para saber se a leitura mudou algo e o que destacar. */
  function valoresCelulas(d) {
    var c = (d && d.dados_cliente) || {}; var out = {};
    fichaCliente().concat(fichaConta()).forEach(function (x) { var cfg = x[0]; out[cfg.chave] = cfg.campos.map(function (k) { var v = c[k.dc || k.k]; return String(v == null ? '' : v); }).join('|').replace(/^\|+$/, ''); });
    var V = d ? vendaDe(d) : { valorC: 0, pgs: [], vv: null }; var kv = (d && d.kit_vendido) || {};
    out['v-valor'] = String(V.valorC || ''); out['v-pagamento'] = V.pgs && V.pgs.length ? JSON.stringify(V.pgs) : ''; out['v-prazo'] = (V.vv && V.vv.prazo_prometido) || '';
    out['v-placas'] = txtKit(kv.placas); out['v-inversor'] = txtKit(kv.inversor);
    return out;
  }
  function mudaram(antes, depois) { return Object.keys(depois).filter(function (k) { return depois[k] && depois[k] !== (antes || {})[k]; }); }
  /** Os campos que a leitura deste item preencheria e que estão vazios agora. Lista vazia = não há o que preencher. */
  function vaziosDaLeitura(d, slot) {
    var c = (d && d.dados_cliente) || {}; var V = d ? vendaDe(d) : null;
    return (CAMPOS_LIDOS[slot] || []).filter(function (k) {
      if (k === '#valor') return !!(V && V.vede) && !V.valorC;
      if (k === '#pagamento') return !!(V && V.vede) && !V.pgs.length;
      if (k === '#prazo') return !(V && V.vv && V.vv.prazo_prometido);
      return !String(c[k] == null ? '' : c[k]).trim();
    });
  }
  /** Os ids dos arquivos do item no quadro. null enquanto o quadro não carregou. */
  function idsDoSlot(chave) {
    var st = quadroDoCard(); if (!st || !st.docs || !Array.isArray(st.docs.arquivos)) return null;
    return st.docs.arquivos.filter(function (a) { return a && a.slot === chave; }).map(function (a) { return String(a.id); });
  }
  /** Depois do upload: recarrega a obra a cada 3 s até um dado do Resumo mudar. Só espera quando havia dado vazio para a leitura preencher. */
  function iniciarLeitura(slot) {
    if (O.lendoT) clearTimeout(O.lendoT);
    O.lendo = { slot: slot, qual: SLOTS_LIDOS[slot] || 'o documento', t0: Date.now(), antes: valoresCelulas(O.dados), card: String(O.card), ate: ESPERA_LEITURA_MS[slot] || 20000 }; O.lendoFalhou = '';
    O.lendoT = setTimeout(passoLeitura, 3000);
  }
  function passoLeitura() {
    O.lendoT = 0; var l = O.lendo; if (!l || l.card !== String(O.card)) return;
    Promise.resolve(carregarObra()).then(function () {
      if (O.lendo !== l || l.card !== String(O.card)) return;
      var novos = O.dados ? mudaram(l.antes, valoresCelulas(O.dados)) : [];
      if (novos.length) { O.lendo = null; toast('Li ' + l.qual + '. Preenchi ' + plural(novos.length, 'dado', 'dados') + ' no Resumo.'); O.novos = null; marcarNovos(novos); desenharObra(); return; }
      if (Date.now() - l.t0 > l.ate) {
        O.lendo = null;
        // Falha de verdade só quando o campo vazio continuou vazio. Se ele foi preenchido por outra via, não há falha para mostrar.
        if (vaziosDaLeitura(O.dados, l.slot).length) O.lendoFalhou = l.qual; else toast(MSG_NADA_NOVO);
        desenharObra(); return;
      }
      O.lendoT = setTimeout(passoLeitura, 3000);
    });
  }
  /** Fotos, datasheets e KMZ a IA não lê: a tela não espera. Todo o resto que se anexa é lido pelo servidor. */
  var SLOTS_SEM_LEITURA = { fachada: 1, padrao: 1, disjuntor: 1, medidor: 1, obra_foto: 1, ent_extra: 1, datasheet_modulo: 1, datasheet_inversor: 1, kmz: 1, art: 1, art_comprovante: 1, projeto_comprovante: 1, protocolo: 1, parecer_acesso: 1 };
  /** O servidor lê este item? Vale a lista que o GET manda (`leitura.slots`); sem ela, o espelho da lista do servidor (SLOTS_NAO_LIDOS_SOLAR). */
  function leSlot(chave) {
    var ls = O.dados && O.dados.leitura && O.dados.leitura.slots;
    if (Array.isArray(ls) && ls.length) return ls.indexOf(chave) >= 0;
    return !SLOTS_SEM_LEITURA[chave] && !/^(ent_|log_|pos_|cert_|lib_)/.test(chave);
  }
  /** Fim do upload de um documento lido: espera a leitura. Nos seis documentos que a ficha conhece, só se há o que ela preencher e o arquivo é novo. */
  function depoisDoUpload(chave, repetido) {
    if (!leSlot(chave)) return;
    if (repetido || (CAMPOS_LIDOS[chave] && !vaziosDaLeitura(O.dados, chave).length)) { toast(MSG_NADA_NOVO); return; }
    iniciarLeitura(chave);
  }

  // ── Destaque do que a leitura preencheu: a célula fica azul por alguns segundos e volta ao normal ─────────────────────
  function novoAgora(k) { return !!(O.novos && O.novos[k]); }
  /** Acende as células já na tela e as que forem desenhadas nos próximos 6 s. */
  function marcarNovos(chaves) {
    if (!chaves || !chaves.length) return;
    O.novos = O.novos || {}; chaves.forEach(function (k) { O.novos[k] = true; });
    var raiz = O.obraNo || document;
    chaves.forEach(function (k) { Array.prototype.forEach.call(raiz.querySelectorAll('[data-cel="' + k + '"]'), function (n) { if (!n.classList.contains('edita')) n.classList.add('jor-novo'); }); });
    if (O.novosT) clearTimeout(O.novosT);
    O.novosT = setTimeout(function () {
      O.novosT = 0; O.novos = null;
      Array.prototype.forEach.call(document.querySelectorAll('.jor-novo'), function (n) { n.classList.remove('jor-novo'); });
    }, 6000);
  }

  // ── Leitura automática: o servidor lê todo documento novo sozinho; a tela só mostra e acompanha ─────────────────────────
  // GET da obra traz `leitura: { rodando, pendentes, ultima_em }`. Enquanto lê, a tela recarrega a cada 15 s (no máximo 8 vezes).
  var LEIT_MS = 15000, LEIT_MAX = 8;
  function leituraAtiva(d) { var l = d && d.leitura; return !!(l && l.rodando); }   // só `rodando`: pendente que o servidor não começou (espera, cota) não prende a tela
  /** Chamada a cada carga da obra. Começa a acompanhar quando há leitura, e ao terminar acende o que mudou. */
  function acompanharLeitura() {
    var d = O.dados; var card = String(O.card); var s = O.leit;
    if (s && s.card !== card) { if (s.t) clearTimeout(s.t); s = O.leit = null; }
    if (O.lendo && O.lendo.card === card) return;   // a espera do upload (3 s) já cuida da tela
    if (leituraAtiva(d)) {
      if (!s) s = O.leit = { card: card, n: 0, antes: valoresCelulas(d), t: 0 };
      if (!s.t && s.n < LEIT_MAX) s.t = setTimeout(function () { s.t = 0; s.n++; if (O.leit === s && String(O.card) === card) carregarObra(); }, LEIT_MS);
      return;
    }
    if (!s) return;
    if (s.t) clearTimeout(s.t); O.leit = null;
    var novos = mudaram(s.antes, valoresCelulas(d));
    if (novos.length) { toast('Preenchi ' + plural(novos.length, 'dado', 'dados') + '.'); marcarNovos(novos); }
  }
  /** A linha discreta do topo do Resumo e do passo 1 enquanto o servidor lê. */
  function linhaLendo(d) {
    if (!leituraAtiva(d)) return null;
    var p = el('p', 'jor-lendo jor-lendo-auto'); p.setAttribute('role', 'status'); p.appendChild(el('i')); p.appendChild(document.createTextNode('Lendo os documentos novos.'));
    return p;
  }

  // ── Confirmar em lote: um botão confirma todas as chaves de um grupo, uma depois da outra ──────────────────────────
  function confirmarLote(d, sec, lista) {
    if (!lista.length || O.confirmando[sec]) return;
    var card = String(O.card); var falhou = '';
    O.confirmando[sec] = true; delete O.erroSec[sec]; desenharObra();
    var seq = Promise.resolve();
    lista.forEach(function (x) {
      seq = seq.then(function () {
        if (falhou) return null;
        return confirmarChave(d, x.chave, true, x.texto, true).then(function (r) { if (!r.ok) falhou = r.erro; else if (x.depois) x.depois(); });
      });
    });
    seq.catch(function () { falhou = 'Não consegui confirmar agora. Tente de novo.'; }).then(function () {
      delete O.confirmando[sec];
      if (String(O.card) !== card) return;
      if (falhou) O.erroSec[sec] = falhou; else toast('Confirmado.');
      desenharObra(); releia();
    });
  }
  /**
   * Uma linha de confirmação: Confirmar (as chaves com valor e ainda sem marca), quem confirmou por último e o que falta preencher.
   * cfg: sec, titulo, chaves, rotulo, aria, temValor(k), rotDe(k), coletar (opcional: campos abertos que entram junto, como o kit escrito à mão).
   */
  function linhaConfirmar(d, et, cfg) {
    var box = el('div', 'jor-conf' + (cfg.compacto ? ' compacto' : ''));
    var abertos = cfg.coletar ? cfg.coletar.chaves() : [];
    var pend = cfg.chaves.filter(function (k) { return abertos.indexOf(k) < 0 && !conf(d, k) && cfg.temValor(k); });
    var vazios = cfg.chaves.filter(function (k) { return abertos.indexOf(k) < 0 && !cfg.temValor(k); });
    var marca = ultimaMarca(d, cfg.chaves);
    // compacto (passo 1): sem o título, porque o cartão já mostra cada dado; o "Confirmado" vai na linha dos botões.
    var cab = el('div', 'jor-conf-t'); if (!cfg.compacto) cab.appendChild(el('b', '', cfg.titulo));
    if (!pend.length && !abertos.length && !vazios.length) {
      var ok = el('span', 'jor-pe-ok'); ok.appendChild(icone('ok')); ok.appendChild(document.createTextNode('Confirmado' + quem(marca)));
      if (cfg.compacto) { var ac0 = el('div', 'jor-din-acoes'); ac0.appendChild(ok); box.appendChild(ac0); return box; }
      cab.appendChild(ok); box.appendChild(cab); return box;
    }
    if (cab.firstChild) box.appendChild(cab);
    var info = [];
    if (pend.length) info.push('Falta confirmar: ' + juntar(pend.map(cfg.rotDe)) + '.');
    if (vazios.length) info.push('Falta preencher: ' + juntar(vazios.map(cfg.rotDe)) + '.');
    if (info.length) box.appendChild(el('p', 'jor-nota', info.join(' ')));
    var ac = el('div', 'jor-din-acoes');
    var erro = el('p', 'jor-erro', O.erroSec[cfg.sec] || ''); erro.setAttribute('role', 'alert');
    if (pend.length || abertos.length) {
      var ocup = !!O.confirmando[cfg.sec];
      var b = btn(ocup ? 'Confirmando…' : cfg.rotulo, 'jor-btn-pri', function () {
        var lista = [];
        if (cfg.coletar) { var r = cfg.coletar.lista(); if (r.erro) { O.erroSec[cfg.sec] = r.erro; erro.textContent = r.erro; return; } lista = r.itens; }
        confirmarLote(d, cfg.sec, lista.concat(pend.map(function (k) { return { chave: k }; })));
      });
      // Quem só corrige o equipamento (sem permissão de confirmar) ainda grava o kit por este botão.
      var soKit = !!(cfg.coletar && cfg.coletar.chaves().length && !semEquip(d));
      b.setAttribute('aria-label', cfg.aria); negar(b, soKit ? '' : semConfirmar(d, et)); if (ocup) b.disabled = true;
      ac.appendChild(b);
    }
    box.appendChild(ac);
    box.appendChild(erro);
    return box;
  }

  // ── Seções da etapa: título com a situação ao lado (Completo ou Falta N) e divisória grossa ──────────────────────────
  function secao(titulo, itens) {
    var b = el('div', 'jor-bloco');
    b.appendChild(blocoTitulo(titulo, itens && itens.length ? itens : null));
    return b;
  }
  function itensPorChave(et, chaves) { return (et.itens || []).filter(function (i) { return chaves.indexOf(i.chave) >= 0; }); }
  function situacao(ok) { return [{ feito: !!ok }]; }
  function conf(d, chave) { return (d.confirmados && d.confirmados[chave]) || null; }
  /** Por que a pessoa não pode confirmar agora ('' = pode): quem manda é `pode.confirmar` da api (com a etapa 1 concluída, Giovanna e ADM ainda completam). */
  function semConfirmar(d, et) {
    if (!d.pode || !d.pode.confirmar) return 'Você não tem permissão para confirmar.';
    return '';
  }
  /** O equipamento (placas e inversor da venda) muda em qualquer etapa, mesmo depois da homologação e com a conta fechada (19/11/2026). */
  function semEquip(d) { return d.pode && (d.pode.confirmar || d.pode.editar_venda || d.pode.editar_kit) ? '' : 'Você não tem permissão para mudar o equipamento.'; }
  /** Desabilita o botão com um title curto explicando. */
  function negar(b, motivo) { if (motivo) { b.disabled = true; b.title = motivo; } return b; }
  function enc(x) { return encodeURIComponent(String(x)); }
  function confirmarChave(d, chave, on, texto, semReler) {
    var corpo = { chave: chave, confirmar: !!on }; if (texto) corpo.texto = texto;
    return api('/gerador/jornada-solar/obra/' + enc(O.card) + '/confirmar', 'POST', corpo).then(function (r) {
      if (r.status === 200 && r.json.ok !== false) {
        d.confirmados = d.confirmados || {};
        if (on) d.confirmados[chave] = { em: new Date().toISOString(), por: '' }; else delete d.confirmados[chave];
        // A venda ou o cliente mudou de confirmação: a recusa antiga do servidor (409) sai e Gerar volta a valer.
        if (O.faltaGerar && O.faltaGerar.card === String(O.card)) O.faltaGerar = null;
        if (!semReler) releia(); return { ok: true };
      }
      return { ok: false, erro: msgDe(r, 'Não consegui confirmar agora. Tente de novo.') };
    });
  }

  // ── Etapa 1: dados do cliente, cada um com Confirmar ────────────────────────────
  var EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  function soDig(t) { return String(t || '').replace(/\D/g, ''); }
  function fmtTel(v) {
    var x = soDig(v);
    if (x.length === 11) return '(' + x.slice(0, 2) + ') ' + x.slice(2, 7) + '-' + x.slice(7);
    if (x.length === 10) return '(' + x.slice(0, 2) + ') ' + x.slice(2, 6) + '-' + x.slice(6);
    return String(v || '');
  }
  function fmtCep(v) { var x = soDig(v); return x.length === 8 ? x.slice(0, 5) + '-' + x.slice(5) : String(v || ''); }
  function enderecoTxt(v) {
    var cu = [v.cidade, v.uf].filter(Boolean).join(' - ');
    return [v.endereco, v.bairro, cu, v.cep ? fmtCep(v.cep) : ''].filter(Boolean).join(', ');
  }
  /**
   * Os campos do bloco "Dados do cliente". `chave` é a chave de confirmação no servidor; cada `campos[].k` é um campo do cadastro (PUT /cadastro).
   * `completo(v)`: o valor tem o mínimo para confirmar. `txt(v)`: como o valor aparece.
   */
  var CAMPOS_CLIENTE = [
    { chave: 'nome', rot: 'Nome completo', campos: [{ k: 'nome', rot: 'Nome completo', tipo: 'text', ex: 'Nome e sobrenome' }],
      valida: function (v) { return v.nome.length < 3 ? 'Digite o nome completo do cliente.' : ''; },
      sug: function (d) { return d.card && d.card.cliente ? { nome: d.card.cliente } : null; } },
    { chave: 'telefone', rot: 'Telefone de contato', campos: [{ k: 'telefone', rot: 'Telefone', tipo: 'tel', ex: '(34) 99999-0000', fmt: fmtTel, norm: soDig }],
      valida: function (v) { var n = soDig(v.telefone).length; return n >= 10 && n <= 13 ? '' : 'Telefone com DDD, de 10 a 13 dígitos.'; },
      sug: function (d) { return d.card && soDig(d.card.telefone).length >= 10 ? { telefone: d.card.telefone } : null; } },
    { chave: 'endereco', rot: 'Endereço completo', campos: [{ k: 'endereco', rot: 'Rua e número', tipo: 'text', ex: 'Rua, número' }, { k: 'bairro', rot: 'Bairro', tipo: 'text', ex: 'Bairro' },
      { k: 'cidade', rot: 'Cidade', tipo: 'text', ex: 'Cidade' }, { k: 'uf', rot: 'UF', tipo: 'text', ex: 'MG', max: 2, up: true }, { k: 'cep', rot: 'CEP', tipo: 'text', ex: '00000-000', fmt: fmtCep, norm: soDig }],
      txt: enderecoTxt,
      valida: function (v) {
        if (v.endereco.length < 5) return 'Digite a rua e o número.';
        if (v.cidade.length < 2) return 'Digite a cidade.';
        if (!/^[A-Za-z]{2}$/.test(v.uf)) return 'Digite a UF com 2 letras.';
        if (v.cep && soDig(v.cep).length !== 8) return 'CEP com 8 dígitos.';
        return '';
      } },
    { chave: 'endereco_usina', rot: 'Endereço da usina', campos: [{ k: 'endereco_ponto', rot: 'Endereço da usina', tipo: 'text', ex: 'Rua, número, bairro, cidade e UF' }],
      atalho: 'Mesmo endereço do cliente',
      valida: function (v) { return v.endereco_ponto.length < 8 ? 'Digite o endereço completo da usina, com rua, número, bairro e cidade.' : ''; } },
    { chave: 'email', rot: 'E-mail do cliente', campos: [{ k: 'email', rot: 'E-mail', tipo: 'email', ex: 'nome@exemplo.com' }],
      valida: function (v) { return EMAIL_OK.test(v.email) ? '' : 'Esse e-mail não parece certo. Confira e tente de novo.'; },
      sug: function (d, st) { return st && st.sugEmail ? { email: st.sugEmail } : null; } },
  ];
  function valorDoCadastro(st, campo) { var c = st && st.cad && st.cad.campos && st.cad.campos[campo]; return String((c && c.valor) == null ? '' : c.valor).trim(); }
  /** Os valores de um campo composto. De onde vêm: dados_cliente do servidor > cadastro do quadro (quando carregar). null = ainda não sei. */
  function lerCampos(d, cfg) {
    var out = {}; var st = quadroDoCard(); var pronto = !!(st && !st.carregando && st.cad); var dc = d.dados_cliente || {};
    for (var i = 0; i < cfg.campos.length; i++) {
      var k = cfg.campos[i].k; var dk = cfg.campos[i].dc || k; var x = dc[dk];
      if (typeof x === 'string') out[k] = x.trim();
      else if (x === null && Object.prototype.hasOwnProperty.call(dc, dk)) out[k] = '';
      else if (k === 'email' && d.documentos && typeof d.documentos.email === 'string') out[k] = d.documentos.email.trim();
      else if (pronto) out[k] = valorDoCadastro(st, k);
      else return null;
    }
    return out;
  }
  function cheio(cfg, v) { return !!v && cfg.campos.some(function (c) { return v[c.k]; }); }
  function mostra(cfg, v) {
    if (cfg.txt) return cfg.txt(v);
    var c = cfg.campos[0]; return c.fmt ? c.fmt(v[c.k]) : v[c.k];
  }

  // ── A ficha do cliente (no resumo): cada dado com a origem e Editar na própria célula ─────────────────────────────
  function fmtDoc(v) {
    var x = soDig(v);
    if (x.length === 11) return x.slice(0, 3) + '.' + x.slice(3, 6) + '.' + x.slice(6, 9) + '-' + x.slice(9);
    if (x.length === 14) return x.slice(0, 2) + '.' + x.slice(2, 5) + '.' + x.slice(5, 8) + '/' + x.slice(8, 12) + '-' + x.slice(12);
    return String(v || '');
  }
  /** O CPF entra na ficha e no cadastro (cpf_cnpj), mas não tem chave de confirmação no servidor. */
  var CPF_CFG = { chave: 'cpf', semConfirmar: true, rot: 'CPF', campos: [{ k: 'cpf_cnpj', dc: 'cpf', rot: 'CPF', tipo: 'text', ex: '000.000.000-00', fmt: fmtDoc, norm: soDig }],
    valida: function (v) { var n = soDig(v.cpf_cnpj).length; return n === 11 || n === 14 ? '' : 'CPF com 11 dígitos (ou CNPJ com 14).'; } };
  function cfgCliente(chave) { return CAMPOS_CLIENTE.filter(function (c) { return c.chave === chave; })[0]; }
  /** Os dados que o passo 1 confere (com Confirmar). O Resumo mostra mais: veja fichaCliente e fichaConta. */
  function ficha() { return [cfgCliente('nome'), CPF_CFG, cfgCliente('telefone'), cfgCliente('email'), cfgCliente('endereco'), cfgCliente('endereco_usina')]; }

  // Os dados que a IA lê dos documentos além da ficha do passo 1 (19/11/2026). Gravam pelo mesmo PUT /cadastro, sem confirmação no passo 1.
  // `k` é o campo do cadastro; `dc`, a chave em dados_cliente quando ela é outra (o RG). `txt` mostra o valor; `fmt` só prepara o campo de edição.
  function dataBrDe(v) { var x = soDig(v); return x.length === 8 ? x.slice(0, 2) + '/' + x.slice(2, 4) + '/' + x.slice(4) : String(v || '').trim(); }
  var CLASSES_UC = [['residencial', 'Residencial'], ['comercial', 'Comercial'], ['rural', 'Rural'], ['industrial', 'Industrial'], ['poder_publico', 'Poder público']];
  function rotClasse(v) { var x = CLASSES_UC.filter(function (c) { return c[0] === v; })[0]; return x ? x[1] : nomeBonito(String(v || '').replace(/_/g, ' ')); }
  function kwhTxt(v) { var n = Number(String(v || '').replace(',', '.')); return isFinite(n) && n > 0 ? String(n).replace('.', ',') + ' kWh por mês' : String(v || ''); }
  var EXTRAS_CFG = {
    rg: { chave: 'rg', semConfirmar: true, rot: 'RG', campos: [{ k: 'rg_ie', dc: 'rg', rot: 'RG', tipo: 'text', ex: 'MG-12.345.678' }],
      valida: function (v) { return soDig(v.rg_ie).length < 4 ? 'Digite o número do RG.' : ''; } },
    nascimento: { chave: 'nascimento', semConfirmar: true, rot: 'Nascimento', campos: [{ k: 'nascimento', rot: 'Nascimento', tipo: 'text', ex: 'dd/mm/aaaa', norm: dataBrDe, num: true, max: 10 }],
      valida: function (v) { return /^\d{2}\/\d{2}\/\d{4}$/.test(dataBrDe(v.nascimento)) ? '' : 'Data no formato dd/mm/aaaa.'; } },
    estado_civil: { chave: 'estado_civil', semConfirmar: true, rot: 'Estado civil', campos: [{ k: 'estado_civil', rot: 'Estado civil', tipo: 'text', ex: 'Casado', lista: ['Solteiro', 'Casado', 'Divorciado', 'Viúvo', 'União estável'] }],
      valida: function (v) { return v.estado_civil.length < 4 ? 'Digite o estado civil.' : ''; } },
    profissao: { chave: 'profissao', semConfirmar: true, rot: 'Profissão', campos: [{ k: 'profissao', rot: 'Profissão', tipo: 'text', ex: 'Comerciante' }],
      valida: function (v) { return v.profissao.length < 3 ? 'Digite a profissão.' : ''; } },
    uc: { chave: 'unidade_consumidora', semConfirmar: true, rot: 'Unidade consumidora', campos: [{ k: 'unidade_consumidora', rot: 'Unidade consumidora', tipo: 'text', ex: 'Número da instalação', num: true }],
      valida: function (v) { return v.unidade_consumidora.length < 3 ? 'Digite o número da unidade consumidora.' : ''; } },
    concessionaria: { chave: 'concessionaria', semConfirmar: true, rot: 'Concessionária', campos: [{ k: 'concessionaria', rot: 'Concessionária', tipo: 'text', ex: 'Cemig' }],
      valida: function (v) { return v.concessionaria.length < 2 ? 'Digite a concessionária.' : ''; } },
    titular: { chave: 'titular_conta', semConfirmar: true, rot: 'Titular da conta', campos: [{ k: 'titular_conta', rot: 'Titular da conta', tipo: 'text', ex: 'Nome como está na conta' }],
      valida: function (v) { return v.titular_conta.length < 3 ? 'Digite o nome do titular da conta.' : ''; } },
    classe: { chave: 'uc_classe', semConfirmar: true, rot: 'Classe', campos: [{ k: 'uc_classe', rot: 'Classe', opcoes: CLASSES_UC }],
      txt: function (v) { return rotClasse(v.uc_classe); },
      valida: function (v) { return v.uc_classe ? '' : 'Escolha a classe.'; } },
    consumo: { chave: 'consumo_medio_kwh', semConfirmar: true, rot: 'Consumo médio', campos: [{ k: 'consumo_medio_kwh', rot: 'Consumo médio em kWh', tipo: 'text', ex: '350', num: true, fmt: function (v) { return String(v || '').replace('.', ','); } }],
      txt: function (v) { return kwhTxt(v.consumo_medio_kwh); },
      valida: function (v) { var n = Number(v.consumo_medio_kwh.replace(/\./g, '').replace(',', '.')); return isFinite(n) && n > 0 ? '' : 'Consumo médio em kWh, maior que zero.'; } },
  };
  /** O Resumo: o cliente (identidade e contato) e a conta de luz (a unidade geradora). `largo` ocupa a linha toda. */
  function fichaCliente() { return [[cfgCliente('nome'), 1], [CPF_CFG], [EXTRAS_CFG.rg], [EXTRAS_CFG.nascimento], [cfgCliente('telefone')], [cfgCliente('email'), 1], [cfgCliente('endereco'), 1]]; }
  function fichaConta() { return [[EXTRAS_CFG.uc], [EXTRAS_CFG.concessionaria], [EXTRAS_CFG.titular, 1], [EXTRAS_CFG.classe], [EXTRAS_CFG.consumo], [cfgCliente('endereco_usina'), 1]]; }
  var VAZIO_TXT = 'Falta';
  // De qual documento a IA leu (dados_cliente.origem_doc e venda_origem.*.doc): o item vira o rótulo curto.
  var ROT_DOC = { documento_titular: 'da CNH', documento_titular_uc: 'da CNH', documento: 'da CNH', conta_luz: 'da conta de luz', contrato_assinado: 'do contrato',
    procuracao: 'da procuração', orcamento: 'do orçamento', comprovante_endereco_comprador: 'do comprovante' };
  // Sem o item (leitura de antes de 19/11), o dado diz de onde costuma vir.
  var DOC_PADRAO = { nome: 'da CNH', cpf: 'da CNH', rg: 'da CNH', nascimento: 'da CNH', endereco: 'da conta de luz', endereco_usina: 'da conta de luz', endereco_ponto: 'da conta de luz',
    unidade_consumidora: 'da conta de luz', concessionaria: 'da conta de luz', titular_conta: 'da conta de luz', uc_classe: 'da conta de luz', consumo_medio_kwh: 'da conta de luz' };
  /** De onde veio o dado (dados_cliente.origem do servidor). 'ia' diz qual documento (origem_doc). Devolve { txt, ia }. */
  function origemInfo(d, cfg) {
    var dc = d.dados_cliente || {}; var o = dc.origem; if (!o || typeof o !== 'object') return null;
    var ch = cfg.chave === 'endereco_usina' ? 'endereco_ponto' : cfg.chave;
    var v = o[ch]; if (v == null && ch === 'endereco_ponto') v = o.endereco_usina;
    if (v === 'ia') { var od = dc.origem_doc && dc.origem_doc[ch]; return { txt: ROT_DOC[od] || DOC_PADRAO[ch] || 'lido pela IA', ia: true }; }
    var t = { manual: 'digitado', card: 'do card', proposta: 'da proposta' }[v];
    return t ? { txt: t, ia: false } : null;
  }


  /**
   * Um dado da ficha. Leitura: valor, origem e Editar (vazio: "Aguardando a CNH" e Preencher). Edição: os campos, Salvar e Cancelar, na mesma
   * célula, que ocupa a largura toda. Salvar grava pelo PUT /cadastro do quadro (vdcCamposGravar) e tira a confirmação do dado, se tinha.
   * O que está em edição e o que foi digitado moram em O (a obra se redesenha a cada gravação e a cada leitura de documento).
   */
  function campoFicha(d, et, cfg, largo, orgDoGrupo) {
    var card = String(O.card);
    var base = 'jor-fc ' + cfg.chave + (largo ? ' largo' : '');
    var no = el('div', base); no.dataset.cel = cfg.chave;
    var vals = lerCampos(d, cfg);
    if (vals === null) quadroPronto(no).then(function () { if (!no.isConnected) return; vals = lerCampos(d, cfg) || vazioDe(); montar(); });
    function vazioDe() { var o = {}; cfg.campos.forEach(function (c) { o[c.k] = ''; }); return o; }
    function rasc(k) { return O.rascunho[cfg.chave + '.' + k]; }
    function limparRasc() { cfg.campos.forEach(function (c) { delete O.rascunho[cfg.chave + '.' + c.k]; }); }
    function montar(foco) {
      var edita = !!O.edita[cfg.chave] && vals !== null;
      var temValor = vals !== null && cheio(cfg, vals);
      no.className = base + (edita ? ' edita' : (vals !== null && !temValor ? ' vazio' : '')) + (!edita && novoAgora(cfg.chave) ? ' jor-novo' : '');
      // Vazio: vermelho quando o dado é item da api (nome, telefone, e-mail, endereços); amarelo nos que não travam (CPF, RG, nascimento, a conta de luz).
      if (!edita && vals !== null && !temValor) marcaFalta(no, exigido(cfg.chave) ? 'ob' : 'op');
      no.replaceChildren();
      var ok = !cfg.semConfirmar && temValor && !!conf(d, cfg.chave);
      var rot = el('div', 'jor-fc-rot'); rot.appendChild(document.createTextNode(cfg.rot));
      if (ok) { rot.appendChild(icone('ok')); rot.appendChild(srTxt('confirmado')); }
      var org = temValor && !edita ? origemInfo(d, cfg) : null; if (org && org.ia && org.txt === orgDoGrupo) org = null; if (org) rot.appendChild(el('span', 'jor-fc-org' + (org.ia ? ' ia' : ''), org.txt));
      no.appendChild(rot);
      if (vals === null) { var lv = el('div', 'jor-fc-v'); lv.appendChild(el('span', '', 'Carregando…')); no.appendChild(lv); return; }
      if (!edita) {
        var v = el('div', 'jor-fc-v'); v.appendChild(el('span', '', temValor ? mostra(cfg, vals) : VAZIO_TXT));
        var bE = el('button', 'jor-fc-ed', temValor ? 'Editar' : 'Preencher'); bE.type = 'button'; bE.setAttribute('aria-label', (temValor ? 'Editar: ' : 'Preencher: ') + cfg.rot);
        bE.addEventListener('click', function () { O.edita[cfg.chave] = true; montar(true); });
        negar(bE, semConfirmar(d, et)); v.appendChild(bE); no.appendChild(v);
        return;
      }
      var inps = {}; var grade = el('div', cfg.campos.length > 1 ? 'jor-campos' : 'jor-email-cmp');
      var erro = el('p', 'jor-erro jor-anexo-msg'); erro.setAttribute('role', 'alert');
      var nota = el('p', 'jor-nota'); nota.hidden = true;
      cfg.campos.forEach(function (c) {
        var inp;
        if (c.opcoes) {
          // Lista fechada (a classe da conta): o servidor guarda a chave.
          inp = el('select', 'jor-sel jor-in' + (temValor ? '' : ' falta')); inp.name = 'cliente-' + c.k;
          var o0 = el('option', '', 'Escolha'); o0.value = ''; inp.appendChild(o0);
          c.opcoes.forEach(function (op) { var oo = el('option', '', op[1]); oo.value = op[0]; inp.appendChild(oo); });
        } else {
          inp = el('input', 'jor-in' + (temValor ? '' : ' falta')); inp.type = c.tipo; inp.inputMode = c.tipo === 'tel' ? 'tel' : c.tipo === 'email' ? 'email' : (c.norm || c.num ? 'numeric' : 'text');
          inp.autocomplete = 'off'; inp.name = 'cliente-' + c.k; inp.maxLength = c.max || 160; if (c.tipo !== 'text' || c.norm || c.num) inp.spellcheck = false;
          inp.placeholder = c.ex || '';
          if (c.lista) { var dl = el('datalist'); dl.id = 'jor-dl-' + c.k; c.lista.forEach(function (x) { var oo = el('option'); oo.value = x; dl.appendChild(oo); }); grade.appendChild(dl); inp.setAttribute('list', dl.id); }
        }
        inp.setAttribute('aria-label', cfg.campos.length > 1 ? cfg.rot + ': ' + c.rot : cfg.rot);
        inp.value = rasc(c.k) != null ? rasc(c.k) : (temValor ? (c.fmt ? c.fmt(vals[c.k]) : vals[c.k]) : '');
        inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); salvar(); } if (e.key === 'Escape') { e.preventDefault(); cancelar(); } });
        inp.addEventListener('input', function () { O.rascunho[cfg.chave + '.' + c.k] = inp.value; nota.hidden = true; erro.textContent = ''; });
        inps[c.k] = inp;
        if (cfg.campos.length > 1) { var lb = el('label', '', c.rot); lb.appendChild(inp); grade.appendChild(lb); } else grade.appendChild(inp);
      });
      var ac = el('div', 'jor-email-lin'); ac.style.marginTop = '8px';
      var sv = btn('Salvar', 'jor-btn-pri', salvar); sv.setAttribute('aria-label', 'Salvar: ' + cfg.rot);
      var cn = btn('Cancelar', '', cancelar); cn.setAttribute('aria-label', 'Cancelar: ' + cfg.rot);
      add(ac, sv, cn);
      if (cfg.atalho) {
        var va = lerCampos(d, cfgCliente('endereco'));
        if (va && cheio(cfgCliente('endereco'), va)) ac.appendChild(btn(cfg.atalho, 'jor-btn-link', function () { var i0 = inps[cfg.campos[0].k]; i0.value = enderecoTxt(va); O.rascunho[cfg.chave + '.' + cfg.campos[0].k] = i0.value; nota.hidden = true; }));
      }
      add(no, grade, ac, nota, erro);
      if (foco) setTimeout(function () { var p0 = inps[cfg.campos[0].k]; if (p0) p0.focus(); }, 0);
      // O que já existe em outro lugar (card, proposta) é só sugestão: preenche o campo vazio, nunca grava sozinho nem confirma.
      if (!temValor && cfg.sug) {
        var sugerir = function () {
          var sg = cfg.sug(d, quadroDoCard()); if (!sg) return;
          if (cfg.campos.some(function (c) { return inps[c.k].value; })) return;
          cfg.campos.forEach(function (c) { if (sg[c.k]) inps[c.k].value = c.fmt ? c.fmt(sg[c.k]) : sg[c.k]; });
          nota.textContent = 'Veio ' + (cfg.chave === 'email' ? 'da proposta' : 'do card') + '. Confira e salve.'; nota.hidden = false;
        };
        sugerir(); quadroPronto(no).then(function () { if (no.isConnected) sugerir(); });
      }
      function cancelar() { delete O.edita[cfg.chave]; limparRasc(); montar(); }
      function salvar() {
        if (sv.disabled) return;
        var val = {}; var env = {}; erro.textContent = '';
        cfg.campos.forEach(function (c) { var t = inps[c.k].value.trim(); if (c.up) t = t.toUpperCase(); val[c.k] = t; });
        if (cfg.campos.every(function (c) { return !val[c.k]; })) { erro.textContent = 'Preencha este dado.'; inps[cfg.campos[0].k].focus(); return; }
        var msg = cfg.valida(val); if (msg) { erro.textContent = msg; inps[cfg.campos[0].k].focus(); return; }
        cfg.campos.forEach(function (c) { env[c.k] = c.norm ? c.norm(val[c.k]) : val[c.k]; });
        var igual = temValor && cfg.campos.every(function (c) { var a = c.norm ? c.norm(vals[c.k]) : vals[c.k]; return a === env[c.k]; });
        if (igual) { cancelar(); return; }
        sv.disabled = true; sv.textContent = 'Salvando…';
        garantirQuadro().then(function (st) {
          if (!st) return { ok: false, erro: 'Não consegui abrir o cadastro agora. Tente de novo.' };
          if (typeof window.vdcCamposGravar !== 'function') return { ok: false, erro: 'Não consegui salvar agora. Atualize a página.' };
          return window.vdcCamposGravar(st, env);
        }).catch(function () { return { ok: false, erro: 'Não consegui salvar agora. Tente de novo.' }; }).then(function (r) {
          if (r && r.ok) {
            toast(cfg.semConfirmar ? 'Salvo.' : 'Salvo. Confirme no passo 1.');
            if (String(O.card) !== card) return;
            vals = env; delete O.edita[cfg.chave]; limparRasc(); O.lendoFalhou = '';
            // A tela mostra o novo valor já, sem esperar a releitura: o dado foi digitado.
            var dc = d.dados_cliente = d.dados_cliente || {};
            cfg.campos.forEach(function (c) { dc[c.dc || c.k] = env[c.k]; });
            var chO = cfg.chave === 'endereco_usina' ? 'endereco_ponto' : cfg.chave;
            if (dc.origem && typeof dc.origem === 'object') { dc.origem[chO] = 'manual'; if (chO !== cfg.chave) delete dc.origem[cfg.chave]; }
            if (dc.origem_doc && typeof dc.origem_doc === 'object') dc.origem_doc[chO] = null;
            // Dado alterado volta a pedir a confirmação.
            var desf = !cfg.semConfirmar && conf(d, cfg.chave) ? confirmarChave(d, cfg.chave, false, null, true) : Promise.resolve({ ok: true });
            desf.then(function () { desenharObra(); releia(); });
            return;
          }
          var m2 = (r && r.erro) || 'Não consegui salvar agora. Tente de novo.';
          if (!sv.isConnected) { toast(m2); return; }
          sv.disabled = false; sv.textContent = 'Salvar'; erro.textContent = m2;
        });
      }
    }
    montar();
    return no;
  }

  // ── Documentos do cliente: o pedido e o anexo na mesma linha ───────────────────────────────────────────────
  var PEDIDOS = [
    { chave: 'pedido_cnh', item: 'documento', rot: 'CNH ou identidade', curto: 'CNH ou identidade', msg: 'CNH ou identidade', slots: ['documento', 'documento_titular', 'documento_titular_uc'] },
    { chave: 'pedido_conta_luz', item: 'conta_luz', rot: 'Conta de luz', curto: 'Conta de luz', msg: 'Conta de luz', slots: ['conta_luz'] },
    { chave: 'pedido_fachada', item: 'fachada', rot: 'Foto da fachada', curto: 'Fachada', foto: true, msg: 'Foto da fachada da casa', slots: ['fachada'] },
    { chave: 'pedido_padrao', item: 'padrao', rot: 'Foto do padrão de entrada', curto: 'Padrão', foto: true, msg: 'Foto do padrão de entrada', slots: ['padrao'] },
    { chave: 'pedido_disjuntor', item: 'disjuntor', rot: 'Foto do disjuntor do padrão', curto: 'Disjuntor', foto: true, msg: 'Foto do disjuntor do padrão', slots: ['disjuntor'] },
    { chave: 'pedido_medidor', item: 'medidor', rot: 'Foto do medidor (relógio de luz)', curto: 'Medidor', foto: true, msg: 'Foto do medidor (relógio de luz)', slots: ['medidor'] },
  ];
  function recebido(d, p) { return p.slots.some(function (s) { return !!(d.slots && d.slots[s]); }); }
  function docRecebido(d, p) { if (pendentesDe(d).some(function (i) { return i.chave === p.item; })) return false; var x = itensDe(d, [p.item]).filter(function (i) { return i.bloco === 'documentos' || i.bloco === 'fotos'; })[0]; return (x && !!x.feito) || recebido(d, p); }
  /** O slot do documento: o do contratante, ou o do titular da homologação quando só ele existe. */
  function slotDoc(d, p) { if (p.item !== 'documento') return p.item; return d.slots.documento ? 'documento_titular' : (d.slots.documento_titular_uc ? 'documento_titular_uc' : 'documento_titular'); }
  function primeiroNome(d) {
    var n = String((d.dados_cliente && d.dados_cliente.nome) || (d.card && d.card.cliente) || '').trim().split(/\s+/)[0] || '';
    return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : '';
  }
  function mensagemPedido(d, faltam, excedente) {
    var nome = primeiroNome(d);
    var linhas = faltam.map(function (p) { return '- ' + p.msg; });
    if (excedente) linhas.push('- Conta de luz de cada imóvel que vai receber o excedente');
    return (nome ? 'Olá, ' + nome + '.' : 'Olá.') + ' Para seguir com o seu projeto de energia solar, preciso destes documentos e fotos:\n'
      + linhas.join('\n') + '\nPode mandar por aqui mesmo. Obrigado!';
  }
  function copiarTexto(t) {
    function plano() {
      try {
        var ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); var ok = document.execCommand('copy'); document.body.removeChild(ta); return ok;
      } catch (e) { return false; }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t).then(function () { return true; }, function () { return plano(); });
    return Promise.resolve(plano());
  }
  function telefoneWa(d) {
    var x = soDig((d.dados_cliente && d.dados_cliente.telefone) || (d.card && d.card.telefone) || '');
    if (x.length === 10 || x.length === 11) return '55' + x;
    if ((x.length === 12 || x.length === 13) && x.indexOf('55') === 0) return x;
    return '';
  }
  function abrirWa(tel, txt) { try { window.open('https://wa.me/' + tel + '?text=' + encodeURIComponent(txt), '_blank', 'noopener'); } catch (e) { toast('Não consegui abrir o WhatsApp.'); } }
  /** A UC (ou, sem UC, o endereço) da conta do excedente em outro CPF. Vazio quando o cadastro não tem nenhum dos dois. */
  function contaDoExcedente(d) {
    var bens = ((d.documentos && d.documentos.beneficiarias) || []).filter(function (b) { return b && b.uc; });
    var b = bens.filter(function (x) { return !x.mesmo_titular; })[0] || bens[0];
    if (b) return 'UC ' + b.uc;
    var st = quadroDoCard();
    for (var i = 1; i <= 5; i++) {
      var uc = valorDoCadastro(st, 'benef_' + i + '_uc'); if (uc) return 'UC ' + uc;
      var end = valorDoCadastro(st, 'benef_' + i + '_endereco'); if (end) return end;
    }
    return '';
  }
  /** O pedido de troca de titularidade do excedente: versão 1 quando dá para dizer qual conta (UC ou endereço), versão 2 quando não. */
  function mensagemTitularidade(d) {
    var nome = primeiroNome(d); var conta = contaDoExcedente(d);
    var linhas = [nome ? 'Olá, ' + nome + '.' : 'Olá.'];
    linhas.push(conta ? 'A conta ' + conta + ' está em outro CPF, diferente do seu.' : 'A conta que vai receber a sobra de energia das placas está em outro CPF, diferente do seu.');
    linhas.push(conta ? 'A concessionária só divide a energia que sobra das placas entre contas do mesmo CPF.' : 'A concessionária só divide essa energia entre contas do mesmo CPF.');
    linhas.push('Por isso, peça na concessionária a troca de titularidade dessa conta para o seu CPF.');
    linhas.push('Se preferir, nos mande a conta de outra unidade que já esteja no seu nome.');
    linhas.push('Qualquer dúvida, é só chamar.');
    return linhas.join('\n');
  }
  /** Marca como pedido o que foi listado na mensagem (PATCH dos pedidos). Quem envia é a pessoa: nada sai pelo sistema. */
  function marcarPedidos(d, itens) {
    d.pedidos = d.pedidos || {};
    var fila = itens.filter(function (p) { return !d.pedidos[p.chave]; });
    var seq = Promise.resolve();
    fila.forEach(function (p) {
      seq = seq.then(function () {
        return api('/gerador/jornada-solar/obra/' + enc(O.card), 'PATCH', { pedido: p.chave, feito: true }).then(function (r) {
          if (r.status === 200 && r.json.ok !== false) d.pedidos[p.chave] = { em: new Date().toISOString(), por: '' };
        });
      });
    });
    return seq.then(function () { if (fila.length) releia(); });
  }
  /**
   * Uma linha do passo 1 (04/12/2026, compacta): o nome curto, a situação em uma palavra (Falta, Pedido em dd/mm, Recebido) e um Anexar.
   * Anexado: a miniatura com Trocar e Apagar. As 4 fotos usam o mesmo, em grade 2 x 2 (classe jor-ft).
   */
  function linhaDoc(d, p) {
    var rec = docRecebido(d, p); var ped = (d.pedidos && d.pedidos[p.chave]) || null; var slot = slotDoc(d, p);
    var row = el('div', 'jor-doc jor-dl' + (p.foto ? ' jor-ft' : '') + (rec ? ' tem' : ''));
    row.setAttribute('data-doc', p.item);
    if (!rec) marcaFalta(row, 'ob');   // os 6 do cliente travam o passo 1 (faltaDoP1)
    var info = el('div', 'jor-dl-info'); var nm = el('span', 'jor-doc-nome', p.curto || p.rot); if (p.curto && p.curto !== p.rot) nm.title = p.rot; info.appendChild(nm);
    var est = el('div', 'jor-doc-est');
    est.appendChild(el('span', 'st ' + (rec ? 'st-ok' : ped ? 'st-ped' : 'st-falta'), rec ? 'Recebido' : ped ? 'Pedido' + (ped.em ? ' em ' + dataCurta(ped.em) : '') : 'Falta'));
    info.appendChild(est); row.appendChild(info);
    row.appendChild(anexoDoSlot(slot, p.rot, rec, { umBotao: true }));
    if (O.lendo && O.lendo.slot === slot && O.lendo.card === String(O.card)) {
      var ld = el('p', 'jor-lendo'); ld.setAttribute('role', 'status'); ld.appendChild(el('i')); ld.appendChild(document.createTextNode('Lendo o documento…')); row.appendChild(ld);
    }
    return row;
  }

  // ── Passo 1: documentos (as duas perguntas, a lista para o cliente e os anexos) ───────────────────────────────
  /** Escolha única em chips que grava na hora. `opcoes`: [valor, texto]; sem ela, Sim e Não. */
  function simNao(d, campo, valorAtual, pode, rotulo, opcoes) {
    var qs = el('div', 'jor-filtros'); qs.setAttribute('role', 'group'); if (rotulo) qs.setAttribute('aria-label', rotulo);
    var ops = opcoes || [['sim', 'Sim'], ['nao', 'Não']];
    ops.forEach(function (o) {
      var b = el('button', 'jor-chip jor-chip-grande' + (ops.length > 2 ? ' jor-chip-3' : '') + (valorAtual === o[0] ? ' on' : ''), o[1]); b.type = 'button'; b.disabled = !pode; b.setAttribute('aria-pressed', valorAtual === o[0] ? 'true' : 'false');
      if (!pode) b.title = 'Você não tem permissão para mudar.';
      b.addEventListener('click', function () {
        if (valorAtual === o[0]) return;
        var corpo = {}; corpo[campo] = o[0]; b.disabled = true;
        api('/gerador/jornada-solar/obra/' + enc(O.card), 'PATCH', corpo).then(function (r) {
          if (r.status === 200 && r.json.ok !== false) carregarObra(); else { b.disabled = false; toast(msgDe(r, 'Não consegui agora.')); }
        });
      });
      qs.appendChild(b);
    });
    return qs;
  }
  function pergunta(txt, q) { var t = el('p', 'jor-perg', txt); if (q) t.appendChild(ajudaQ(q)); return t; }
  /** Obra que concluiu a etapa 1 pela regra antiga: a api manda na etapa 2 o bloco 'pendentes' (só enquanto faltam), um item por documento ou foto. */
  function pendentesDe(d) {
    var e2 = (d.etapas || [])[1];
    return ((e2 && e2.itens) || []).filter(function (i) { return i && i.bloco === 'pendentes' && !i.feito; });
  }
  function corpoP1(c) {
    var d = O.dados; var et = d.etapas[0];
    var ll = linhaLendo(d); if (ll) c.appendChild(ll);
    var pend = pendentesDe(d);
    if (pend.length && etapaFeita(et, atualEtapa())) {
      var nomes = pend.map(function (i) { var q = PEDIDOS.filter(function (p) { return p.item === i.chave; })[0]; return minus(q ? q.rot : i.texto); });
      var avp = el('p', 'jor-aviso', 'Esta obra passou do passo 1 sem ' + (nomes.length === 1 ? nomes[0] : plural(nomes.length, 'documento', 'documentos')) + '. Anexe abaixo. A obra segue normal.'); avp.setAttribute('role', 'status'); c.appendChild(avp);
    }
    if (O.lendoFalhou) {
      var lf = el('div', 'jor-aviso jor-aviso-ac'); lf.setAttribute('role', 'alert');
      lf.appendChild(el('span', '', 'Não consegui ler ' + O.lendoFalhou + '. Preencha à mão.'));
      lf.appendChild(btn('Preencher no Resumo', 'jor-btn-link', function () { irResumo('jor-s-cliente'); }));
      c.appendChild(lf);
    }
    // A, B, C e D (04/12/2026): a venda fechada, os documentos, o cliente e o contrato. O Concluir do pé fecha a etapa 1 da api.
    // Bloco completo recolhe numa linha-resumo (a pessoa vê só o que falta). Abre se ela pedir, se está sendo editado ou se a api apontou falta nele.
    var MONTA = { venda: blocoVendaFechada, documentos: blocoDocumentos, cliente: blocoCliente, papeis: blocoContrato };
    var ab = O.abertos || (O.abertos = {});
    var fg = O.faltaGerar && O.faltaGerar.card === String(O.card) ? O.faltaGerar.falta : [];
    BLOCOS_P1.forEach(function (k) {
      var completo = blocoCompleto(et, k);
      var alvo = fg.indexOf(k) >= 0 || (k === 'papeis' && !!O.faltaGerar) || (k === 'venda' && O.vendaEdita) || (k === 'papeis' && !!O.papelMsg) || (k === 'papeis' && O.foraAberto);
      if (completo && !ab[k] && !alvo) { c.appendChild(blocoRecolhido(k, d)); return; }
      MONTA[k](c, d, et);
      var bl = c.lastChild;
      if (bl && fg.indexOf(k) >= 0) marcaFalta(bl, 'ob');
      if (completo && bl && bl.firstChild) {
        var rc = btn('Recolher', 'jor-btn-link jor-rec-fecha', function () { ab[k] = false; if (k === 'venda') O.vendaEdita = false; desenharObra(); });
        rc.setAttribute('aria-expanded', 'true'); rc.setAttribute('aria-label', 'Recolher: ' + TIT_P1[k]);
        bl.firstChild.appendChild(rc);
      }
    });
  }
  /** Bloco B: as duas perguntas, a lista ao cliente, os anexos e, com financiamento próprio, a proposta de banco. */
  function blocoDocumentos(c, d, et) {
    var b = secao('Documentos do cliente', itensPorChave(et, CHAVES_P1.documentos));
    b.id = 'jor-s-documentos'; b.tabIndex = -1;
    // As duas perguntas que mudam a lista.
    var pq = el('div', 'jor-pergs');
    var q1 = el('div', 'jor-perg-c'); q1.appendChild(pergunta('Tem financiamento?', 'Próprio: este passo pede os dados da proposta de banco. Financeira: só se ela pedir algum documento a mais, em Documentos extras.'));
    q1.appendChild(simNao(d, 'financiamento', tipoFin(d) || null, !!d.pode.marcar_excedente, 'Tem financiamento?', [['nao', 'Não'], ['proprio', 'Próprio'], ['financeira', 'Financeira']]));
    var q2 = el('div', 'jor-perg-c'); q2.appendChild(pergunta('Tem excedente?', 'Excedente é a energia das placas que vai para outra conta de luz. Com excedente, a lista pede a conta de cada imóvel que recebe.'));
    q2.appendChild(simNao(d, 'excedente', d.excedente, !!d.pode.marcar_excedente, 'Tem excedente?'));
    // Sem resposta, a pergunta trava o passo 1 (faltaDoP1).
    marcaFalta(q1, tipoFin(d) ? '' : 'ob'); marcaFalta(q2, d.excedente === 'sim' || d.excedente === 'nao' ? '' : 'ob');
    add(pq, q1, q2); b.appendChild(pq);
    b.appendChild(blocoMandarLista(d));
    // Os documentos: sempre os 6 do cliente; o excedente só com Sim; os do financiamento são extras, opcionais.
    var stc = subTitulo('Do cliente', ajudaQ('A IA lê cada documento assim que ele chega e preenche o Resumo.'));
    b.appendChild(stc);
    var lista = el('div', 'jor-docs-l'); PEDIDOS.filter(function (p) { return !p.foto; }).forEach(function (p) { lista.appendChild(linhaDoc(d, p)); }); b.appendChild(lista);
    b.appendChild(subTitulo('Fotos do local'));
    var gf = el('div', 'jor-fotos-g'); PEDIDOS.filter(function (p) { return p.foto; }).forEach(function (p) { gf.appendChild(linhaDoc(d, p)); }); b.appendChild(gf);
    // O que o cliente já tem assinado ou orçado: opcional aqui, e a IA tira dele a ficha e a venda.
    var opcLidos = DOCS_LIDOS_OPC.filter(function (o) { return !(o.slot === 'orcamento' && !vendaDe(d).vede); });   // o orçamento tem preço: só quem vê o valor
    // O contrato e a procuração assinados moram só no passo 2 (04/12/2026).
    if (opcLidos.length) {
      b.appendChild(subTitulo('Orçamento', etqGrupoOpc('Se tiver', opcLidos, d)));
      var lco = el('div', 'jor-docs-l'); opcLidos.forEach(function (o) { lco.appendChild(linhaSlot(d, o.slot, o.rot, true)); }); b.appendChild(lco);
    }
    if (d.excedente === 'sim') blocoExcedente(b, d, et);
    // Com Próprio ou Financeira entram os dois, opcionais. Com Não (ou sem resposta) só os que já têm arquivo: documento anexado nunca some.
    var finExtras = FIN_DOCS.filter(function (f) { return tipoFin(d) === 'proprio' || tipoFin(d) === 'financeira' || temSlot(d, f.slot); });
    if (finExtras.length) {
      b.appendChild(subTitulo('Documentos extras', etqGrupoOpc('Se pedirem', finExtras, d)));
      var lf2 = el('div', 'jor-docs-l'); finExtras.forEach(function (f) { lf2.appendChild(linhaSlot(d, f.slot, f.rot, true)); }); b.appendChild(lf2);
    }
    blocoOutrosDocs(b, d);
    // Financiamento próprio: a proposta de banco (antes no passo 2).
    if (tipoFin(d) === 'proprio') {
      b.appendChild(el('div', 'jor-sep'));
      if (window.Jornada.extras.banco) window.Jornada.extras.banco(b, d);
      else b.appendChild(el('p', 'jor-nota', 'A proposta de banco não carregou. Atualize a página.'));
    }
    c.appendChild(b);
  }
  /** A etiqueta de um grupo opcional: âmbar enquanto falta algum, cinza quando todos chegaram. */
  function etqGrupoOpc(txt, lista, d) { return lista.some(function (o) { return !temSlot(d, o.slot); }) ? etqFalta(txt, 'op') : etq(txt); }
  /** Mandar a lista: o que falta vira mensagem pronta (WhatsApp ou Copiar). O que foi na lista fica marcado como pedido. */
  function blocoMandarLista(d) {
    var box = el('div', 'jor-mandar');
    var faltam = PEDIDOS.filter(function (p) { return !docRecebido(d, p); });
    var excFalta = d.excedente === 'sim' && !temSlot(d, 'conta_luz_beneficiaria');
    var nomes = faltam.map(function (p) { return p.rot; }); if (excFalta) nomes.push('Conta do excedente');
    var TIT = 'Mandar a lista de documentos ao cliente';
    if (!nomes.length) { var t0 = el('div', 'jor-mandar-t'); t0.appendChild(el('b', '', TIT)); t0.appendChild(el('span', 'jor-pe-ok', 'Tudo recebido')); box.appendChild(t0); return box; }
    // Recolhido por padrão (04/12/2026): uma linha que abre a lista e a mensagem pronta.
    var aberta = O.listaAberta === String(O.card);
    box.className = 'jor-mandar jor-mandar-rec' + (aberta ? ' aberta' : '');
    var bt = el('button', 'jor-mandar-bt'); bt.type = 'button'; bt.setAttribute('aria-expanded', aberta ? 'true' : 'false'); bt.setAttribute('aria-controls', 'jor-mandar-c');
    var tx = el('span', 'jor-mandar-tx'); tx.appendChild(el('b', '', TIT)); tx.appendChild(el('span', 'jor-mandar-res', plural(nomes.length, 'item', 'itens') + ' para pedir'));
    add(bt, tx, el('span', 'jor-mandar-ab'));
    bt.addEventListener('click', function () { O.listaAberta = aberta ? null : String(O.card); var y = bt.getBoundingClientRect().top; desenharObra(); var nb = document.querySelector('.jor-mandar-bt'); if (nb) { nb.focus({ preventScroll: true }); var dy = nb.getBoundingClientRect().top - y; if (dy) window.scrollBy(0, dy); } });
    box.appendChild(bt);
    if (!aberta) return box;
    var corpo = el('div', 'jor-mandar-c'); corpo.id = 'jor-mandar-c'; box.appendChild(corpo);
    var t = el('p', 'jor-mandar-q'); t.appendChild(document.createTextNode('Quem envia é você, pela sua conversa com o cliente. O que for na lista fica marcado como pedido.')); corpo.appendChild(t);
    var fora = box; box = corpo;
    var ul = el('ul', 'jor-vai'); nomes.forEach(function (x) { ul.appendChild(el('li', '', x)); }); box.appendChild(ul);
    var txt = mensagemPedido(d, faltam, excFalta); var tel = telefoneWa(d);
    var pre = el('pre', 'jor-ped-msg', txt); pre.hidden = true;
    var ac = el('div', 'jor-docs-ac');
    if (tel) ac.appendChild(btn('WhatsApp', 'jor-btn-pri', function () { abrirWa(tel, txt); marcarPedidos(d, faltam); }));
    ac.appendChild(btn('Copiar', '', function () {
      copiarTexto(txt).then(function (ok) { if (!ok) pre.hidden = false; toast(ok ? 'Lista copiada. Cole na conversa com o cliente.' : 'Não consegui copiar. Selecione e copie a mensagem abaixo.'); });
      marcarPedidos(d, faltam);
    }));
    if (!tel) ac.appendChild(el('p', 'jor-nota', 'Sem telefone do cliente: só dá para copiar.'));
    if ((d.excedente !== 'sim' && d.excedente !== 'nao') || !tipoFin(d)) ac.appendChild(el('p', 'jor-nota', 'Responda as duas perguntas antes, para a lista sair completa.'));
    box.appendChild(ac); box.appendChild(pre);
    return fora;
  }
  /** As contas do excedente, a conferência do CPF e o pedido de troca de titularidade. */
  function blocoExcedente(c, d, et) {
    c.appendChild(subTitulo('Contas que recebem o excedente'));
    c.appendChild(listaVarios(d, et, { slot: 'conta_luz_beneficiaria', rotBase: 'Conta excedente', add: 'Adicionar conta excedente', item: 'conta_excedente', titulo: '', cartaoVazio: true }));
    // A api sempre manda o objeto: ok false = aviso com o texto dela; ok true = mesmo CPF; ok nulo = ainda não deu para conferir (a lista UC por UC).
    var cpf = d.excedente_cpf || { ok: null };
    if (cpf.ok === false) {
      var av = el('p', 'jor-aviso', cpf.texto || 'O CPF da conta do excedente não confere com o da conta principal.'); av.style.marginTop = '10px'; c.appendChild(av);
      // Pedido de troca de titularidade (texto final do redator). Quem envia é a pessoa: nada sai pelo sistema.
      var tel = telefoneWa(d);
      var txt = mensagemTitularidade(d);
      var pre = el('pre', 'jor-ped-msg', txt); pre.hidden = true;
      var ac = el('div', 'jor-docs-ac'); ac.style.marginTop = '10px';
      ac.appendChild(el('span', 'jor-nota', 'Pedir a troca de titularidade:'));
      if (tel) ac.appendChild(btn('WhatsApp', '', function () { abrirWa(tel, txt); }));
      ac.appendChild(btn('Copiar', '', function () { copiarTexto(txt).then(function (ok) { if (!ok) pre.hidden = false; toast(ok ? 'Pedido copiado. Cole na conversa com o cliente.' : 'Não consegui copiar. Selecione e copie a mensagem abaixo.'); }); }));
      c.appendChild(ac); c.appendChild(pre);
    } else if (cpf.ok === true) c.appendChild(el('p', 'jor-ok', 'Mesmo CPF da conta principal.'));
    else {
      ((d.documentos && d.documentos.beneficiarias) || []).forEach(function (bn) {
        var li = el('div', 'jor-conta');
        li.appendChild(etq(bn.mesmo_titular ? 'ok' : 'Titular diferente', bn.mesmo_titular ? 'ok' : 'er'));
        li.appendChild(el('span', bn.mesmo_titular ? 'jor-ok' : 'jor-erro', 'UC ' + bn.uc + ' · ' + (bn.titular || 'sem titular') + ' · ' + (bn.mesmo_titular ? 'Mesmo titular' : 'Titular diferente. Todas as contas precisam estar no nome de ' + d.documentos.titular_geradora + '.')));
        c.appendChild(li);
      });
    }
  }
  /** Os documentos que entram só se precisar: os que já têm arquivo aparecem; o resto se anexa escolhendo o tipo. */
  function blocoOutrosDocs(c, d) {
    // Quando a linha "CNH ou identidade" já usa o documento do titular da UC, ele não repete aqui.
    var naCnh = slotDoc(d, { item: 'documento' });
    var tem = OUTROS_DOCS.filter(function (o) { return o.slot !== naCnh && temSlot(d, o.slot); });
    var livres = OUTROS_DOCS.filter(function (o) { return o.slot !== naCnh && !temSlot(d, o.slot); });
    c.appendChild(subTitulo('Outros documentos', etq('Se precisar')));
    var lista = el('div', 'jor-docs-l');
    tem.forEach(function (o) { lista.appendChild(linhaSlot(d, o.slot, o.rot)); });
    if (livres.length) {
      var ck = 'outro#novo';
      var row = el('div', 'jor-doc jor-doc-add');
      var sel = el('select', 'jor-sel'); sel.setAttribute('aria-label', 'Tipo do documento'); sel.name = 'outro-tipo';
      livres.forEach(function (o) { var op = el('option', '', o.rot); op.value = o.slot; sel.appendChild(op); });
      if (O.outroTipo && livres.some(function (o) { return o.slot === O.outroTipo; })) sel.value = O.outroTipo;
      sel.addEventListener('change', function () { O.outroTipo = sel.value; });
      row.appendChild(sel);
      if (O.ocupSlot[ck]) { var oc = el('p', 'jor-nota', O.ocupSlot[ck]); oc.setAttribute('role', 'status'); row.appendChild(oc); }
      else row.appendChild(seletor('Anexar', ACEITA_PADRAO, false, 'jor-btn', 'outro documento', function (arqs) { enviarArquivo(sel.value, arqs, false, desenharObra, { ck: ck }); }));
      if (O.erroSlot[ck]) { var er = el('p', 'jor-erro jor-anexo-msg', O.erroSlot[ck]); er.setAttribute('role', 'alert'); row.appendChild(er); }
      lista.appendChild(row);
    }
    c.appendChild(lista);
  }
  // ── Item que aceita vários arquivos na linha de um documento (ex.: identidade, frente e verso) ──
  // Quem diz se o item aceita vários é o servidor (docs.slots[].varios, do catálogo docsCliente). Antes do quadro carregar, vale esta lista.
  var SLOTS_VARIOS = ['documento_titular', 'documento_titular_uc', 'documento_financiamento', 'documento_avalista', 'documento_outra_pessoa', 'documento_imovel'];
  function slotVarios(chave) {
    var st = quadroDoCard();
    var s = (st && st.docs && Array.isArray(st.docs.slots)) ? st.docs.slots.filter(function (x) { return x && x.chave === chave; })[0] : null;
    return s ? s.varios === true : SLOTS_VARIOS.indexOf(chave) >= 0;
  }
  /** O botão de somar outro arquivo ao item (um <button>, alvo de 44 px). Abre o seletor do aparelho, com escolha de vários arquivos. */
  function botaoAdicionar(rot, ariaRot, aoEscolher) {
    var raiz = el('span', 'jor-anexo-mais-w');
    var b = el('button', 'jor-btn jor-anexo-mais', rot); b.type = 'button'; b.setAttribute('aria-label', rot + ': ' + ariaRot);
    var inp = el('input'); inp.type = 'file'; inp.accept = ACEITA_PADRAO; inp.multiple = true; inp.hidden = true; inp.tabIndex = -1; inp.setAttribute('aria-hidden', 'true');
    b.addEventListener('click', function () { inp.click(); });
    inp.addEventListener('change', function () {
      var arqs = Array.prototype.slice.call(inp.files || []); inp.value = '';
      if (arqs.length) aoEscolher(arqs);
    });
    raiz.appendChild(b); raiz.appendChild(inp);
    return raiz;
  }
  /** O anexo de um item da linha de documentos: um arquivo (o anexo comum) ou, nos itens com vários, um bloco por arquivo e o botão de somar outro. */
  function anexoDoSlot(slot, rot, tem, extra) {
    var um = !!(extra && extra.umBotao);
    if (!slotVarios(slot)) return anexo(slot, rot, tem, { compacto: true, umBotao: um });
    var CK_NOVO = slot + '#novo';
    var raiz = el('div', 'jor-anexos');
    var esperou = false;
    function pinta() {
      raiz.replaceChildren();
      // O quadro pode chegar dizendo que o item não aceita vários (api antiga): volta ao anexo comum, sem o botão de somar.
      if (!slotVarios(slot)) { raiz.appendChild(anexo(slot, rot, tem, { compacto: true, umBotao: um })); return; }
      var st = quadroDoCard();
      var lista = (st && !st.carregando && st.docs && Array.isArray(st.docs.arquivos)) ? st.docs.arquivos.filter(function (a) { return a && a.slot === slot; }) : null;
      if (lista === null && tem && !esperou) { esperou = true; quadroPronto(raiz).then(function () { if (raiz.isConnected) pinta(); }); }
      if (lista === null && tem) { raiz.appendChild(el('p', 'jor-nota', 'Carregando…')); return; }
      // Sem arquivo do card: o anexo comum, com Foto, Arquivo e Print.
      if (!lista || !lista.length) {
        raiz.appendChild(anexo(slot, rot, tem, { compacto: true, umBotao: um }));
        // Frente que veio do dossiê da proposta (só leitura): o verso se soma pelo card, então o botão aparece logo abaixo.
        var fora = tem ? arquivoDoSlot(slot) : null;
        if (fora && fora.fora) maisArquivo();
        return;
      }
      lista.forEach(function (a, i) { raiz.appendChild(anexo(slot, lista.length > 1 ? rot + ', arquivo ' + (i + 1) : rot, true, { compacto: true, id: a.id })); });
      maisArquivo();
    }
    /** O botão de somar outro arquivo (ou o aviso de que já está enviando) e o erro do último envio. */
    function maisArquivo() {
      if (O.ocupSlot[CK_NOVO]) { var oc = el('p', 'jor-nota', O.ocupSlot[CK_NOVO]); oc.setAttribute('role', 'status'); raiz.appendChild(oc); return; }
      raiz.appendChild(botaoAdicionar('Adicionar outro arquivo (ex.: verso)', rot, function (arqs) { enviarArquivo(slot, arqs, false, pinta, { ck: CK_NOVO }); }));
      if (O.erroSlot[CK_NOVO]) { var er = el('p', 'jor-erro jor-anexo-msg', O.erroSlot[CK_NOVO]); er.setAttribute('role', 'alert'); raiz.appendChild(er); }
    }
    pinta();
    return raiz;
  }
  // ── Anexador (05/12/2026): vários arquivos de uma vez. Sobem para `a_conferir`, o servidor sugere o tipo, a pessoa confere e só então movem em lote ──
  // Nenhuma leitura toca o arquivo antes da confirmação. O nome do arquivo vive só na memória da tela (O.anx.nomes): o servidor não guarda nome.
  // Nenhum texto do servidor aparece aqui: todo aviso sai do ANX_TX, escolhido pelo status ou pelo código.
  var ANX_SLOT = 'a_conferir';
  var ANX_ACEITA = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf,.xml,text/xml,application/xml';
  // Eletroposto (14/12/2026): o XML de nota só entra na Compra (da venda solar); nenhum item do eletroposto o aceita, então a tela nem o oferece.
  var ANX_ACEITA_EP = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf';
  // Os itens da jornada do eletroposto, no seletor do tipo: o que o dono pediu ao cliente e a obra.
  var ANX_EP_OBRA = ['contrato_assinado', 'nfe', 'nfse', 'comprovante_parcela1', 'parecer_acesso', 'pedido_compra', 'instalacao', 'fotos_material', 'teste_recarga', 'termo_entrega'];
  var ANX_XML_MAX = 1000000;    // o XML de nota entra até 1 MB (o mesmo teto da Compra)
  var ANX_DESTINOS = ['caixa', 'compra'];   // destinos que moram fora dos documentos: cada um tem rota própria e vai um por vez
  var ANX_COM_VALOR = ['orcamento', 'contrato_externo'];   // itens com preço: o catálogo só os manda a quem vê valor
  // O passo da página onde cada documento aparece (o resto dos itens sem `etapa` fica no passo 1; os de `etapa` 4 a 9 seguem ABAS_OBRA).
  var ANX_PASSO_SLOT = { contrato_assinado: 'p3', procuracao: 'p3', datasheet_modulo: 'p5', datasheet_inversor: 'p5', kmz: 'p5', art: 'p5', art_comprovante: 'p5', projeto_comprovante: 'p5', protocolo: 'p5', parecer_acesso: 'p5' };
  var ANX_POR_SUGESTAO = 3;     // a função de sugestão tem teto de 300 s: no máximo 3 ids por chamada, em sequência
  var ANX_POR_MOVER = 50;       // o mover-lote aceita até 50 por chamada
  var ANX_URL_VALE = 240000;    // a URL assinada da lista vale 5 min: depois de 4, o toque na miniatura lê a lista de novo
  var ANX_SLOTS_LENTOS = ['contrato_assinado', 'procuracao'];   // podem dar o número da obra: o servidor lê o Trello (o mesmo prazo do upload simples)
  var ANX_TX = {
    bloco_titulo: 'Anexar documentos',
    bloco_ajuda: 'Escolha vários arquivos de uma vez. A tela sugere o tipo de cada um e você confere.',
    botao_escolher: 'Escolher arquivos',
    arrastar: 'Arraste os arquivos para cá',
    enviando: 'Enviando {n} de {total}',
    sugerindo: 'Sugerindo o tipo de cada arquivo',
    movendo: 'Movendo os arquivos',
    lista_titulo: 'Arquivos para conferir: {n}',
    lista_ajuda: 'Confira o tipo de cada arquivo antes de confirmar.',
    rotulo_tipo: 'Tipo do arquivo',
    escolha_tipo: 'Escolha o tipo',
    conf_alta: 'Certeza alta', conf_media: 'Certeza média', conf_baixa: 'Certeza baixa',
    motivo_nao_sei: 'Não deu para sugerir o tipo deste arquivo. Escolha o tipo.',
    motivo_grande: 'O arquivo é grande demais para a sugestão. Escolha o tipo.',
    motivo_cota: 'O limite de sugestões desta hora acabou. Escolha o tipo.',
    motivo_ia_fora: 'A sugestão está fora do ar agora. Escolha o tipo.',
    ocupado: '{rotulo} já tem um arquivo, então este não vai para lá.',
    ocupado_escolha: '{rotulo} já tem arquivo. Escolha outro tipo ou marque "Substituir o que está lá".',
    substituir: 'Substituir o que está lá',
    substituir_ajuda: 'O arquivo que está lá volta para "Para conferir". Nada é apagado.',
    sem_permissao_substituir: 'Para substituir, peça à Giovanna ou ao ADM.',
    botao_confirmar: 'Confirmar e mover ({n})',
    botao_falta_tipo_1: 'Falta {n} tipo para escolher',
    botao_falta_tipo_n: 'Faltam {n} tipos para escolher',
    botao_recusado: 'Escolha outro tipo ou marque Substituir',
    etiqueta_falta_tipo: 'Falta o tipo',
    sucesso_1: 'Pronto. Foi movido {n} arquivo.',
    sucesso_n: 'Pronto. Foram movidos {n} arquivos.',
    parcial_ok_1: 'Foi movido {ok} arquivo.',
    parcial_ok_n: 'Foram movidos {ok} arquivos.',
    parcial_resta_1: 'Ficou {resta} em "Para conferir". Confira o que ficou na lista.',
    parcial_resta_n: 'Ficaram {resta} em "Para conferir". Confira os que ficaram na lista.',
    erro_rede: 'Não deu para conectar. Confira a internet e tente de novo.',
    erro_mover: 'Não deu para mover agora. Tente de novo.',
    esperando_titulo: 'Ainda para conferir: {n}',
    esperando_ajuda: 'Estes arquivos ficaram de uma visita anterior. Confira o tipo de cada um e confirme para mover.',
    remover_lista: 'Deixar para depois',
    vazio: 'Nada para conferir por enquanto.',
    // Frases criadas aqui (05/12/2026), na mesma voz: os outros motivos de recusa e as linhas de apoio.
    rec_sem_valor: 'Só quem vê o valor da venda pode pôr arquivo neste tipo.',
    rec_formato: 'Este tipo não aceita este formato de arquivo. Escolha outro tipo.',
    rec_invalido: 'Este tipo não está disponível. Escolha outro tipo.',
    rec_cheio: '{rotulo} já está cheio. Escolha outro tipo.',
    rec_venda_cheia: 'A venda chegou ao limite de arquivos. Nada foi movido.',
    rec_duplicado: 'Outro arquivo que você subiu agora já vai para {rotulo}, que aceita um só. Escolha outro tipo.',
    rec_fora: 'Este arquivo já saiu de "Para conferir".',
    rec_sem_permissao: 'Você não tem permissão para mover para este tipo.',
    falha_envio: 'Não subiram: {n}. Tente de novo com estes.',
    falha_subir: 'Não deu para enviar este arquivo agora. Tente de novo.',
    sem_espaco: 'Sem espaço em "Para conferir".',
    erro_sugerir: 'Não deu para sugerir agora. Escolha o tipo de cada arquivo.',
    sessao: 'Sua sessão terminou. Entre de novo no Gerador.',
    na_fila: 'Mais {n} na fila. Eles sobem logo depois.',
    abrir: 'Abrir o arquivo {nome}',
    aba_bloqueada: 'O navegador bloqueou a nova aba. Permita abrir abas para este site e toque de novo.',
    voltou_de: 'Voltou de {rotulo}',
    arquivo_n: 'Arquivo {n}',
    deixados: 'Voltar os que ficaram para depois ({n})',
    grupo_docs: 'Documentos',
    grupo_obra: 'Obra e pós-venda',
    // No topo da página do cliente (05/12/2026, aprovados).
    topo_titulo: 'Anexar arquivos',
    topo_ajuda: 'Mande print, foto, PDF ou nota. Você confere para onde cada um vai.',
    topo_contagem_1: '1 arquivo para conferir',
    topo_contagem: '{n} arquivos para conferir',
    pergunta_com_etapa: 'Parece {tipo} ({etapa}). É\u00a0isto?',
    pergunta_sem_etapa: 'Parece {tipo}. É\u00a0isto?',
    dup_entrada: 'É uma entrada, não dá para ligar.',
    dup_com_comprovante: 'Já tem comprovante, não dá para ligar.',
    botao_sim: 'Sim, é isto',
    botao_outro: 'Escolher outro lugar',
    grupo_caixa: 'Caixa da obra',
    ajuda_caixa: 'Comprovante de pagamento ou de recebimento.',
    grupo_compra: 'Compra',
    ajuda_compra: 'Orçamento, pedido ou nota fiscal de fornecedor.',
    formato_recusado: '{nome} não entra. Mande em PDF ou foto.',
    caixa_titulo: 'Confira o comprovante',
    caixa_ajuda: 'Veja se o que a tela leu está certo. Corrija o que precisar.',
    rot_tipo: 'Entrada ou saída', rot_valor: 'Valor', rot_data: 'Data', rot_forma: 'Forma de pagamento', rot_categoria: 'Categoria', rot_etapa: 'Etapa',
    op_entrada: 'Entrada', op_saida: 'Saída',
    caixa_ligar: 'Ligar a uma saída já lançada',
    caixa_ligar_ajuda: 'Use quando a saída ficou sem comprovante. O arquivo fica junto dela.',
    caixa_novo: 'Lançar como novo',
    caixa_novo_op: 'Novo lançamento',
    caixa_lendo: 'Lendo o comprovante',
    caixa_entrada_sem_permissao: 'Só a Giovanna ou o ADM lançam recebimento.',
    caixa_grande: 'Este arquivo passa de 3 MB e não entra no caixa. Mande uma versão menor.',
    caixa_repetido: 'Este comprovante já foi lançado.',
    caixa_possivel_duplicado: 'Parece um lançamento que já existe. Confira antes de lançar.',
    caixa_lancar_mesmo_assim: 'Lançar mesmo assim',
    caixa_feito: 'Comprovante lançado no caixa.',
    caixa_obra_fechada: 'A obra foi fechada e o caixa não aceita mais lançamentos.',
    compra_lendo: 'Lendo o documento',
    compra_feito: 'Entrou na Compra como {tipo_doc}.',
    compra_sem_permissao: 'Você não pode lançar compra nesta obra.',
    sem_valor_destino: 'Você não vê valores, então não pode mandar para o caixa nem para a compra.',
    // Frases criadas aqui (05/12/2026, topo), na mesma voz.
    compra_grande: 'Este arquivo passa de 3 MB e não entra na compra. Mande uma versão menor.',
    compra_ja_no_caixa: 'Este arquivo já foi para o caixa. Tire do caixa para mandar à compra.',
    compra_em_andamento: 'Este arquivo já está indo para a compra. Espere um instante.',
    compra_nao_e_documento: 'A compra não reconheceu este arquivo como orçamento, pedido ou nota. Escolha outro lugar.',
    compra_cota: 'O limite de leituras desta hora acabou. Tente de novo mais tarde.',
    compra_repetida: 'Esta nota já está na compra.',
    compra_ficou: 'O arquivo continua para conferir. Tente de novo.',
    compra_obra_fechada: 'A obra foi fechada e a compra não aceita mais arquivos.',
    compra_formato: 'A compra aceita foto, PDF ou XML de nota. Escolha outro lugar.',
    caixa_formato: 'O caixa aceita foto ou PDF. Escolha outro lugar.',
    erro_caixa: 'Não deu para levar ao caixa agora. Tente de novo.',
    erro_compra: 'Não deu para mandar à compra agora. Tente de novo.',
    erro_lancar: 'Não deu para lançar agora. Tente de novo.',
    erro_desfazer: 'Não deu para desfazer agora. Tente de novo.',
    caixa_etapa: 'Esta etapa ainda não abriu. Escolha outra.',
    caixa_falta: 'Falta preencher: {campos}.',
    caixa_escolha_saida: 'Escolha a saída.',
    caixa_ligar_falhou: 'Esta saída não aceita mais comprovante. Escolha outra.',
    caixa_ligar_sem_permissao: 'Você não pode ligar o comprovante a esta saída.',
    caixa_nao_lancado: 'O caixa ainda não registrou o lançamento. Tente de novo em instantes.',
    caixa_nao_e: 'Não é comprovante',
    tirar_do_caixa: 'Tirar do caixa',
    tentar_de_novo: 'Tentar de novo',
    ir_caixa: 'Conferir o comprovante',
    ir_compra: 'Mandar à compra',
    vai_para_com_etapa: 'Vai para {tipo} ({etapa}).',
    vai_para_sem_etapa: 'Vai para {tipo}.',
    heic_nao_abriu: '{nome}: não deu para abrir esta foto. Tire um print ou mande em JPG.',
    xml_grande: '{nome} passa de 1 MB. Mande uma versão menor.',
    selo_um: 'arquivo',
    selo_varios: 'arquivos',
    selo_fim: 'para conferir',
    escolher_curto: 'Escolher',
    caixa_ja_no_caixa: 'Este comprovante já está no caixa da obra.',
    voltar_lista: 'Voltar para a lista',
    ligar_esta: 'Ligar a esta saída',
    lancamento_parecido: 'Lançamento parecido',
    editar: 'Editar',
    resumo_etapa: 'Etapa {n}',
    grupo_etapa: 'Etapa {num} · {titulo}',
    escolha: 'Escolha',
    // Eletroposto (14/12/2026): "Outros documentos" pede o nome digitado.
    nome_rotulo: 'O que é este documento?',
    nome_dica: 'Escreva o nome do documento',
    botao_falta_nome_1: 'Falta {n} nome para digitar',
    botao_falta_nome_n: 'Faltam {n} nomes para digitar',
    nomes_falhou: 'Os arquivos foram movidos, mas o nome de algum não ficou salvo. Renomeie na lista de documentos.',
    grupo_ep_obra: 'Da obra',
    grupo_ep_cliente: 'Documentos do cliente',
  };
  /** O texto com as chaves trocadas: anxTx('enviando', { n: 2, total: 5 }). */
  function anxTx(chave, vars) {
    var t = ANX_TX[chave] || '';
    return vars ? t.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] == null ? m : String(vars[k]); }) : t;
  }
  /** Singular ou plural pelo número: anxTxN('sucesso', 1, { n: 1 }) usa `sucesso_1`. */
  function anxTxN(base, n, vars) { return anxTx(base + (n === 1 ? '_1' : '_n'), vars); }
  /** A lista em fatias de `n` (as sugestões vão de 3 em 3; o mover, de 50 em 50). */
  function anxFatias(lista, n) {
    var out = []; var k = Math.max(1, n | 0);
    for (var i = 0; i < lista.length; i += k) out.push(lista.slice(i, i + k));
    return out;
  }
  /** O texto de quando não há sugestão. Só código fixo vem do servidor e nenhum texto dele aparece: `resposta_invalida`, `obra_fechada` e código desconhecido valem o `nao_sei`. */
  function anxMotivoSug(m) {
    if (m === 'grande') return anxTx('motivo_grande');
    if (m === 'cota') return anxTx('motivo_cota');
    if (m === 'falha') return anxTx('motivo_ia_fora');
    return anxTx('motivo_nao_sei');
  }
  function anxConfTxt(c) { return c === 'alta' ? anxTx('conf_alta') : c === 'media' ? anxTx('conf_media') : anxTx('conf_baixa'); }
  /** O aviso de uma chamada que falhou, só pelo status (nunca o `error` do servidor). `de4xx`: a frase dos 4xx desta chamada. */
  function anxErroDe(status, de4xx) {
    if (status === 401) return anxTx('sessao');
    if (!status || status >= 500) return anxTx('erro_rede');
    return de4xx;
  }
  /** Os tipos que este arquivo pode ganhar: o catálogo do servidor (já sem o que tem preço para quem não vê valor), sem `a_conferir`, sem o KMZ e sem tipo que não aceita o formato. */
  function anxOpcoes(slots, mime) {
    var m = String(mime || ''); var pdf = /pdf/i.test(m); var xml = /xml/i.test(m);
    var docs = xml ? [] : (Array.isArray(slots) ? slots : []).filter(function (s) {
      if (!s || typeof s.chave !== 'string' || !s.chave || s.chave === ANX_SLOT || s.aceita === 'kmz') return false;
      return pdf ? s.aceita !== 'imagem' : s.aceita !== 'pdf';
    }).map(function (s) { return { chave: s.chave, rotulo: (typeof s.rotulo === 'string' && s.rotulo) || s.chave, obra: s.etapa != null, etapa: typeof s.etapa === 'number' ? s.etapa : null, destino: false }; });
    // O caixa e a compra: só para quem vê valor (o catálogo do servidor já tira os itens com preço de quem não vê). O caixa não lê XML.
    if (anxVeValor(slots)) {
      if (!xml) docs.push({ chave: 'caixa', rotulo: anxTx('grupo_caixa'), obra: false, etapa: null, destino: true });
      docs.push({ chave: 'compra', rotulo: anxTx('grupo_compra'), obra: false, etapa: null, destino: true });
    }
    return docs;
  }
  /** Quem vê valor: o catálogo do servidor traz os itens com preço (orçamento, contrato feito fora) só para essa pessoa. */
  function anxVeValor(slots) { return (Array.isArray(slots) ? slots : []).some(function (s) { return s && ANX_COM_VALOR.indexOf(s.chave) >= 0; }); }
  function anxEhDestino(slot) { return ANX_DESTINOS.indexOf(slot) >= 0; }
  /** O formato pelo tipo e pelo nome: `imagem`, `heic` (vira JPEG antes de subir), `pdf`, `xml` ou vazio (não entra). */
  function anxFormato(nome, tipo) {
    var t = String(tipo || '').toLowerCase(); var n = String(nome || '').toLowerCase();
    if (/hei[cf]/.test(t) || /\.(heic|heif)$/.test(n)) return 'heic';
    if (t === 'application/pdf' || (!t && /\.pdf$/.test(n))) return 'pdf';
    if (t === 'text/xml' || t === 'application/xml' || /\.xml$/.test(n)) return 'xml';
    if (t === 'image/jpeg' || t === 'image/png' || t === 'image/webp' || (!t && /\.(jpe?g|png|webp)$/.test(n))) return 'imagem';
    return '';
  }
  /** O passo da página onde o documento aparece: a etapa do catálogo (4 a 9) segue as abas da obra; sem ela, a tabela; o resto é o passo 1. */
  function anxPassoDe(slot, etapa) {
    if (anxEhDestino(slot)) return '';
    if (typeof etapa === 'number' && etapa >= 4) {
      var ab = ABAS_OBRA.filter(function (x) { return x.etapas.indexOf(etapa) >= 0; })[0];
      return ab ? ab.id : ABAS_OBRA[ABAS_OBRA.length - 1].id;   // a etapa 9 (pós-venda) aparece no fim do Comissionamento
    }
    return ANX_PASSO_SLOT[slot] || 'p1';
  }
  /** O seletor agrupado por etapa da página (na ordem dos passos), e no fim o caixa e a compra. `passos`: [{ id, num, titulo }]. */
  function anxGrupos(ops, passos) {
    var out = [];
    if (O.anxLinha === 'eletroposto') {
      var daObra = ops.filter(function (o) { return ANX_EP_OBRA.indexOf(o.chave) >= 0; });
      var doCli = ops.filter(function (o) { return ANX_EP_OBRA.indexOf(o.chave) < 0 && o.chave !== 'outros'; });
      var out2 = [];
      if (daObra.length) out2.push({ rotulo: anxTx('grupo_ep_obra'), opcoes: daObra.map(function (o) { return { chave: o.chave, rotulo: o.rotulo }; }) });
      if (doCli.length) out2.push({ rotulo: anxTx('grupo_ep_cliente'), opcoes: doCli.map(function (o) { return { chave: o.chave, rotulo: o.rotulo }; }) });
      ops.filter(function (o) { return o.chave === 'outros'; }).forEach(function (o) { out2.push({ rotulo: o.rotulo, opcoes: [{ chave: o.chave, rotulo: o.rotulo }] }); });
      return out2;
    }
    (passos || []).forEach(function (p) {
      var dg = ops.filter(function (o) { return !o.destino && anxPassoDe(o.chave, o.etapa) === p.id; });
      if (dg.length) out.push({ rotulo: anxTx('grupo_etapa', { num: p.num, titulo: p.titulo }), opcoes: dg.map(function (o) { return { chave: o.chave, rotulo: o.rotulo }; }) });
    });
    var soltos = ops.filter(function (o) { return !o.destino && !(passos || []).some(function (p) { return anxPassoDe(o.chave, o.etapa) === p.id; }); });
    if (soltos.length) out.push({ rotulo: anxTx('grupo_docs'), opcoes: soltos.map(function (o) { return { chave: o.chave, rotulo: o.rotulo }; }) });
    if (ops.some(function (o) { return o.chave === 'caixa'; })) out.push({ rotulo: anxTx('grupo_caixa'), opcoes: [{ chave: 'caixa', rotulo: anxTx('ajuda_caixa') }] });
    if (ops.some(function (o) { return o.chave === 'compra'; })) out.push({ rotulo: anxTx('grupo_compra'), opcoes: [{ chave: 'compra', rotulo: anxTx('ajuda_compra') }] });
    return out;
  }
  /** O nome do lugar numa frase: o rótulo em minúscula (siglas ficam) e, no caixa e na compra, o que eles recebem. */
  function anxTipoNaFrase(slot, ops) {
    if (slot === 'caixa') return minus(anxTx('ajuda_caixa').replace(/\.$/, ''));
    if (slot === 'compra') return minus(anxTx('ajuda_compra').replace(/\.$/, ''));
    var o = ops.filter(function (x) { return x.chave === slot; })[0];
    return o ? minus(o.rotulo) : '';
  }
  /** "Parece X da etapa Y. É isto?" (sem etapa: "Parece X. É isto?"). Com `vai`, a frase de quem já confirmou. */
  function anxPergunta(slot, ops, passos, vai) {
    var tipo = anxTipoNaFrase(slot, ops); if (!tipo) return '';
    var o = ops.filter(function (x) { return x.chave === slot; })[0];
    var pid = o ? anxPassoDe(slot, o.etapa) : '';
    var p = (passos || []).filter(function (x) { return x.id === pid; })[0];
    if (p) return anxTx(vai ? 'vai_para_com_etapa' : 'pergunta_com_etapa', { tipo: tipo, etapa: p.titulo });
    return anxTx(vai ? 'vai_para_sem_etapa' : 'pergunta_sem_etapa', { tipo: tipo });
  }
  /** A linha mostra a pergunta (Sim ou Escolher outro lugar): há sugestão no lugar escolhido e a pessoa ainda não respondeu nem mexeu. */
  function anxPerguntaAberta(item) {
    return !!(item.slot && item.sug && item.sug.slot === item.slot && !item.mexeu && !item.escolher && !item.recusa && !item.dest);
  }
  /** A sugestão de caixa ou compra que chegou a quem não vê valor (o servidor já filtra; se vier assim mesmo, a linha diz o porquê). */
  function anxSemValorDestino(item, slots) { return !!(item.sug && anxEhDestino(item.sug.slot) && !anxVeValor(slots)); }
  /** As etapas abertas para o lançamento: 1 até a da vez (no máximo 8), sem repetir o mesmo nome (7 e 8 têm o mesmo). */
  function anxEtapasAbertas(max, rot) {
    var out = []; var ant = '';
    for (var x = 1; x <= Math.min(8, Math.max(1, max | 0)); x++) { var r = rot(x); if (r === ant) continue; ant = r; out.push({ n: x, rot: r }); }
    return out;
  }
  /** O quadro do caixa preenchido com a leitura. `tipo` e `etapa` podem vir vazios e são obrigatórios. Quem não lança entrada nunca começa em Entrada. */
  function anxCaixaForm(sug, o) {
    sug = sug || {}; o = o || {};
    var tipo = sug.tipo === 'entrada' || sug.tipo === 'saida' ? sug.tipo : '';
    if (tipo === 'entrada' && o.podeEntrada === false) tipo = '';
    else if (!tipo && o.podeEntrada === false && sug.tipo !== 'entrada') tipo = 'saida';   // só há Saída para escolher
    var formas = o.formas || [];
    var forma = formas.some(function (f) { return f[0] === sug.forma; }) ? sug.forma : (formas[0] ? formas[0][0] : '');
    var etapas = o.etapas || [];
    var etapa = etapas.some(function (e) { return e.n === sug.etapa; }) ? sug.etapa : null;
    return { tipo: tipo, valor: typeof sug.valor_centavos === 'number' && sug.valor_centavos > 0 ? sug.valor_centavos : 0, data: typeof sug.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sug.data) ? sug.data : (o.hoje || ''), forma: forma, categoria: typeof sug.categoria === 'string' ? sug.categoria : '', etapa: etapa };
  }
  /** O que falta no quadro, na ordem dos campos (os rótulos em minúscula). `cats`: as categorias do tipo escolhido. */
  function anxCaixaFalta(f, cats) {
    var out = [];
    if (f.tipo !== 'entrada' && f.tipo !== 'saida') out.push('tipo');
    if (!(f.valor > 0)) out.push('valor');
    if (!f.data) out.push('data');
    if (!f.forma) out.push('forma');
    if (!f.categoria || !(cats || []).some(function (c) { return c[1] === f.categoria; })) out.push('categoria');
    if (!f.etapa) out.push('etapa');
    return out;
  }
  function anxCaixaFaltaTxt(falta) { return anxTx('caixa_falta', { campos: falta.map(function (k) { return minus(anxTx('rot_' + k)); }).join(', ') }); }
  /** O corpo do lançamento novo (a rota de sempre do dinheiro da obra), com o arquivo que o caixa já guardou. */
  function anxCorpoLancamento(f, id, path, confirmar) {
    var c = { id: id, tipo: f.tipo, categoria: f.categoria, etapa: f.etapa, valor_centavos: f.valor, data: f.data, forma: f.forma, descricao: '', contraparte: '', arquivo_path: path };
    if (confirmar) c.confirmar_duplicado = true;
    return c;
  }
  function anxCod(r) { var j = (r && r.json) || {}; return typeof j.error === 'string' && !/\s/.test(j.error) ? j.error : (typeof j.motivo === 'string' ? j.motivo : ''); }
  /** O aviso do `anexar-caixa` que não deu certo, pelo status e pelo código. `sair`: o arquivo já saiu da espera. */
  function anxErroCaixa(r) {
    var st = r ? r.status : 0; var c = anxCod(r);
    if (st === 404) return { txt: anxTx('rec_fora'), sair: true };
    if (st === 413 || c === 'grande_para_caixa') return { txt: anxTx('caixa_grande') };
    if (c === 'cancelada' || c === 'conta_fechada') return { txt: anxTx('caixa_obra_fechada') };
    if (st === 403) return { txt: anxTx('sem_valor_destino') };
    if (c === 'formato_nao_aceito') return { txt: anxTx('caixa_formato') };
    return { txt: anxErroDe(st, anxTx('erro_caixa')) };
  }
  /** O aviso do lançamento (novo ou ligado a uma saída). `dup`: pede o "Lançar mesmo assim"; `trava`: o comprovante não entra mais. */
  function anxErroLancar(r, ligar) {
    var st = r ? r.status : 0; var c = anxCod(r);
    if (c === 'comprovante_repetido') return { txt: anxTx('caixa_repetido'), trava: true };
    if (c === 'possivel_duplicado') return { txt: anxTx('caixa_possivel_duplicado'), dup: true };
    if (c === 'cancelada' || c === 'conta_fechada') return { txt: anxTx('caixa_obra_fechada'), trava: true };
    if (c === 'so_giovanna') return { txt: anxTx('caixa_entrada_sem_permissao') };
    if (c === 'sem_acesso') return { txt: anxTx('sem_valor_destino'), trava: true };
    if (c === 'etapa_invalida') return { txt: anxTx('caixa_etapa') };
    if (ligar && (c === 'nada_a_anexar' || c === 'ja_tem_comprovante' || c === 'nao_encontrado')) return { txt: anxTx('caixa_ligar_falhou') };
    if (ligar && c === 'sem_permissao') return { txt: anxTx('caixa_ligar_sem_permissao') };
    return { txt: anxErroDe(st, anxTx('erro_lancar')) };
  }
  /** O tipo do documento que entrou na Compra, em minúscula. Sem leitura de tipo, "documento". */
  function anxTipoDoc(j) {
    var t = j && j.leitura_compra && j.leitura_compra.tipo;
    return t === 'orcamento' ? 'orçamento' : t === 'pedido' ? 'pedido' : t === 'nota' ? 'nota' : 'documento';
  }
  /** A resposta do `anexar-compra`: feito (saiu da espera) ou o aviso do item que fica. `desfazer`: o arquivo está no caixa e pode sair de lá. */
  function anxRespCompra(r) {
    var st = r ? r.status : 0; var j = (r && r.json) || {}; var c = anxCod(r);
    if (st === 200 && j.saiu_da_espera === true) return { feito: true, txt: anxTx('compra_feito', { tipo_doc: anxTipoDoc(j) }) };
    if (st === 404) return { txt: anxTx('rec_fora'), sair: true };
    if (st === 413 || c === 'grande_para_compra') return { txt: anxTx('compra_grande') };
    if (c === 'ja_no_caixa') return { txt: anxTx('compra_ja_no_caixa'), desfazer: true };
    if (c === 'em_andamento') return { txt: anxTx('compra_em_andamento') };
    if (c === 'nota_repetida') return { txt: anxTx('compra_repetida') };
    if (c === 'formato_nao_aceito') return { txt: anxTx('compra_formato') };
    if (st === 403) return { txt: anxTx('compra_sem_permissao') };
    if (st === 409) return { txt: anxTx('compra_obra_fechada') };
    var lc = j.leitura_compra && j.leitura_compra.resultado;
    if (lc === 'nao_e_documento') return { txt: anxTx('compra_nao_e_documento') };
    if (lc === 'cota' || st === 429) return { txt: anxTx('compra_cota') };
    if (st === 200) return { txt: anxTx('compra_ficou') };
    return { txt: anxErroDe(st, anxTx('erro_compra')) };
  }
  function anxValido(slots, mime, slot) { return !!slot && anxOpcoes(slots, mime).some(function (o) { return o.chave === slot; }); }
  /** O tipo que não está mais entre as opções do arquivo volta a vazio (o seletor e o botão nunca discordam). Sem catálogo, nada muda. */
  function anxNormaliza(itens, slots) {
    if (!Array.isArray(slots) || !slots.length) return itens;
    return itens.map(function (i) { return (i.slot && !anxValido(slots, i.mime, i.slot)) ? Object.assign({}, i, { slot: '' }) : i; });
  }
  /** Recusado por lugar ocupado e sem "Substituir" marcado, no mesmo tipo: fica fora do lote até a pessoa decidir (senão volta recusado de novo). */
  function anxParado(i) { return !!(i.recusa && i.recusa.motivo === 'slot_ocupado' && !i.trocar && (!i.recusa.slot || i.recusa.slot === i.slot)); }
  /** A sugestão de certeza média ou baixa ainda sem resposta: fica fora do lote até a pessoa tocar em "Sim, é isto" ou escolher outro lugar. */
  function anxAguarda(i) { return !!(i && i.sug && i.sug.slot && i.slot === i.sug.slot && i.sug.confianca !== 'alta' && !i.ok && !i.mexeu && !anxEhDestino(i.slot)); }
  function anxLote(itens) { return itens.filter(function (i) { return !anxParado(i) && !anxEhDestino(i.slot) && !anxAguarda(i); }); }
  /** O botão de confirmar: o número do lote e se está desligado. `falta`: quantos do lote estão sem tipo (o toque leva ao primeiro). */
  function anxBotao(itens, fase, vars) {
    if (fase) return { txt: anxTx(fase === 'movendo' ? 'movendo' : fase === 'sugerindo' ? 'sugerindo' : 'enviando', vars), off: true, falta: 0, andamento: true, ir: '' };
    var lote = anxLote(itens); var falta = lote.filter(function (i) { return !i.slot; }).length;
    if (falta) return { txt: anxTxN('botao_falta_tipo', falta, { n: falta }), off: true, falta: falta, ir: '.jor-anx-i.sem select' };
    // Eletroposto: quem vai para "Outros documentos" precisa dizer o que é.
    var semNome = O.anxLinha === 'eletroposto' ? lote.filter(function (i) { return i.slot === 'outros' && !String(i.rotuloLivre || '').trim(); }).length : 0;
    if (semNome) return { txt: anxTxN('botao_falta_nome', semNome, { n: semNome }), off: true, falta: semNome, ir: '.jor-anx-nome.falta input' };
    if (!lote.length && itens.some(anxParado)) return { txt: anxTx('botao_recusado'), off: true, falta: 0, ir: '.jor-anx-i.rec select' };
    // Só caixa e compra na lista: cada um tem o próprio botão na linha, e a barra do lote some.
    if (!lote.length) return { txt: '', off: true, falta: 0, ir: '', oculto: true };
    return { txt: anxTx('botao_confirmar', { n: lote.length }), off: false, falta: 0, ir: '' };
  }
  /** A linha pede o tipo (borda âmbar e "Falta o tipo"): só fora de uma fase. Sugerindo ou movendo, a linha fica neutra. */
  function anxSemTipo(item, fase) { return !fase && !item.slot && !anxParado(item); }
  /** O corpo do mover-lote: um por arquivo do lote, com `trocar` só de quem marcou "Substituir". */
  function anxCorpoMover(itens) {
    return anxLote(itens).filter(function (i) { return !!i.slot; }).map(function (i) {
      var o = { id: String(i.id), slot: i.slot }; if (i.trocar) o.trocar = true;
      var nome = O.anxLinha === 'eletroposto' && i.slot === 'outros' ? String(i.rotuloLivre || '').trim().slice(0, 60) : '';
      if (nome) o.rotulo = nome;
      return o;
    });
  }
  /** O prazo de uma chamada do mover: o contrato e a procuração esperam o número da obra como no upload simples. */
  function anxPrazoMover(fatia) { return fatia.some(function (i) { return ANX_SLOTS_LENTOS.indexOf(i.slot) >= 0; }) ? 200000 : 120000; }
  /** O porquê de uma recusa. `substituir`: mostra a opção de trocar (só no `slot_ocupado` de quem ainda não teve a troca recusada e pode trocar). */
  function anxRecusa(r, item, podeTrocar, rotulos) {
    var m = r && r.motivo; var rot = (r && r.rotulo) || (r && r.slot && rotulos && rotulos[r.slot]) || 'Este tipo';
    if (m === 'slot_ocupado') {
      if (r && r.comTroca) return { txt: anxTx('ocupado', { rotulo: rot }), substituir: false };   // a troca foi pedida e o servidor não deixou (item com preço)
      return podeTrocar ? { txt: anxTx('ocupado_escolha', { rotulo: rot }), substituir: true } : { txt: anxTx('ocupado', { rotulo: rot }) + ' ' + anxTx('sem_permissao_substituir'), substituir: false };
    }
    if (m === 'sem_permissao') return { txt: (r && r.comTroca) ? anxTx('sem_permissao_substituir') : anxTx('rec_sem_permissao'), substituir: false };
    if (m === 'sem_valor') return { txt: anxTx('rec_sem_valor'), substituir: false };
    if (m === 'formato_nao_aceito') return { txt: anxTx('rec_formato'), substituir: false };
    if (m === 'muitos_no_item') return { txt: anxTx('rec_cheio', { rotulo: rot }), substituir: false };
    if (m === 'muitos_na_venda') return { txt: anxTx('rec_venda_cheia'), substituir: false };
    if (m === 'duplicado') return { txt: anxTx('rec_duplicado', { rotulo: rot }), substituir: false };
    if (m === 'fora_de_conferir') return { txt: anxTx('rec_fora'), substituir: false };
    return { txt: anxTx('rec_invalido'), substituir: false };
  }
  /** O aviso do fim do lote: sucesso (tudo foi), parcial (algum ficou) ou nada. */
  function anxAvisoLote(ok, resta) {
    if (resta) return { tipo: 'parcial', txt: anxTxN('parcial_ok', ok, { ok: ok }) + ' ' + anxTxN('parcial_resta', resta, { resta: resta }) };
    return ok ? { tipo: 'ok', txt: anxTxN('sucesso', ok, { n: ok }) } : null;
  }
  /**
   * A resposta do mover-lote aplicada à lista. Sai quem foi movido e quem já tinha saído da fila; o recusado fica com o porquê; o devolvido (o arquivo
   * que estava no lugar de um "Substituir") entra na lista com o tipo de onde saiu (`de`, a chave). `rotulos`: chave -> rótulo do catálogo.
   */
  function anxAplicar(itens, resp, rotulos) {
    resp = resp || {}; rotulos = rotulos || {};
    var movidos = Array.isArray(resp.movidos) ? resp.movidos : [];
    var devolvidos = Array.isArray(resp.devolvidos) ? resp.devolvidos : [];
    var recusados = Array.isArray(resp.recusados) ? resp.recusados : [];
    var foi = {}; movidos.forEach(function (m) { if (m && m.id != null) foi[String(m.id)] = m.slot; });
    var rec = {}; recusados.forEach(function (r) { if (r && r.id != null) rec[String(r.id)] = r; });
    var sobra = [];
    itens.forEach(function (i) {
      var id = String(i.id);
      if (foi[id] !== undefined) return;
      var r = rec[id];
      if (r && r.motivo === 'fora_de_conferir') return;
      sobra.push(r ? Object.assign({}, i, { recusa: { motivo: r.motivo, rotulo: r.rotulo || '', slot: r.slot || i.slot, comTroca: !!i.trocar }, trocar: false }) : i);
    });
    var ja = {}; sobra.forEach(function (i) { ja[String(i.id)] = 1; });
    devolvidos.forEach(function (dv) {
      if (!dv || dv.id == null || ja[String(dv.id)]) return;
      var de = typeof dv.de === 'string' ? dv.de : '';
      ja[String(dv.id)] = 1;
      sobra.push({ id: String(dv.id), mime: '', url: '', slot: '', sug: null, recusa: null, trocar: false, de: de ? (rotulos[de] || de) : '', devolvido: true });
    });
    var ok = movidos.length;
    var resta = recusados.filter(function (r) { return r && r.motivo !== 'fora_de_conferir'; }).length;
    return { itens: sobra, ok: ok, resta: resta, devolvidos: devolvidos.length, aviso: anxAvisoLote(ok, resta) };
  }
  /**
   * A lista junto com o que o servidor tem em `a_conferir`: fica quem ainda espera (com a escolha da pessoa), entra quem chegou (com a sugestão gravada)
   * e sai quem não está mais lá. `deixados`: os que a pessoa tirou do lote nesta visita.
   */
  function anxMesclar(itens, arquivos, deixados, slots) {
    deixados = deixados || {};
    var fila = (Array.isArray(arquivos) ? arquivos : []).filter(function (a) { return a && a.slot === ANX_SLOT && a.id != null && !deixados[String(a.id)]; });
    var porId = {}; fila.forEach(function (a) { porId[String(a.id)] = a; });
    var out = []; var visto = {};
    itens.forEach(function (i) {
      var a = porId[String(i.id)]; if (!a) return;
      visto[String(i.id)] = 1;
      var sug = i.sug || (a.sugestao && typeof a.sugestao === 'object' ? a.sugestao : null);
      var slot = i.slot || (!i.mexeu && sug && anxValido(slots, a.mime, sug.slot) ? sug.slot : '');
      if (!i.dest && !i.mexeu && a.encaminhado) { var rt = anxRetoma(Object.assign({}, i, { slot: slot }), a.encaminhado, slots); if (rt.dest) { out.push(Object.assign(rt, { mime: a.mime || i.mime, url: a.url || i.url, em: a.em || i.em || '', rotulo: a.rotulo || i.rotulo || '', sug: sug })); return; } }
      out.push(Object.assign({}, i, { mime: a.mime || i.mime, url: a.url || i.url, em: a.em || i.em || '', rotulo: a.rotulo || i.rotulo || '', sug: sug, slot: slot }));
    });
    fila.forEach(function (a) {
      var id = String(a.id); if (visto[id]) return;
      var sug = a.sugestao && typeof a.sugestao === 'object' ? a.sugestao : null;
      var it = { id: id, mime: a.mime || '', url: a.url || '', em: a.em || '', rotulo: a.rotulo || '', slot: sug && anxValido(slots, a.mime, sug.slot) ? sug.slot : '', sug: sug, recusa: null, trocar: false, de: '' };
      out.push(anxRetoma(it, a.encaminhado, slots));
    });
    // O que pede ação (sem tipo ou recusado) vem primeiro, na mesma ordem entre si.
    var pede = function (i) { return !i.slot || !!i.recusa || !!i.dest; };
    return out.filter(pede).concat(out.filter(function (i) { return !pede(i); }));
  }
  /** O arquivo que já foi levado ao caixa (`encaminhado`) volta direto ao quadro, sem subir de novo; o que está indo à compra mostra que está indo. */
  function anxRetoma(it, enc, slots) {
    if (!enc || typeof enc !== 'object' || it.dest || !anxVeValor(slots)) return it;
    if (enc.destino === 'caixa' && typeof enc.arquivo_path === 'string' && enc.arquivo_path) return Object.assign({}, it, { slot: 'caixa', ok: true, dest: { tipo: 'caixa', fase: '', retomar: true, path: enc.arquivo_path } });
    if (enc.destino === 'compra') return Object.assign({}, it, { slot: 'compra', ok: true, dest: { tipo: 'compra', fase: '', erro: anxTx('compra_em_andamento') } });
    return it;
  }
  /** O número do nome de reserva ("Arquivo 2"): pela ordem de chegada (`em`, e no empate o id), não pela posição, que muda com a ordem da lista. */
  function anxNumeros(itens) {
    var ord = itens.map(function (i) { return { id: String(i.id), em: String(i.em || '\uffff') }; });
    ord.sort(function (x, y) { return x.em < y.em ? -1 : x.em > y.em ? 1 : x.id < y.id ? -1 : x.id > y.id ? 1 : 0; });
    var n = {}; ord.forEach(function (o, k) { n[o.id] = k + 1; });
    return n;
  }
  /** A sugestão que chegou do servidor aplicada ao item: preenche o tipo só se a pessoa ainda não escolheu (e nunca depois que ela mexeu, nem para vazio). */
  function anxComSugestao(item, s, slots) {
    var sug = { slot: typeof s.slot === 'string' && s.slot ? s.slot : null, confianca: s.confianca === 'alta' || s.confianca === 'media' ? s.confianca : 'baixa', motivo: typeof s.motivo === 'string' ? s.motivo : '' };
    var slot = item.slot || (!item.mexeu && anxValido(slots, item.mime, sug.slot) ? sug.slot : '');
    return Object.assign({}, item, { sug: sug, slot: slot });
  }

  /** O estado do anexador deste card (zera ao trocar de card, e solta as miniaturas locais do card anterior). */
  function anxEst() {
    var c = String(O.card);
    if (!O.anx || O.anx.card !== c) {
      if (O.anx) anxSoltarUrls(O.anx, true);
      O.anx = { card: c, itens: [], deixados: {}, nomes: {}, pedidas: {}, novos: {}, fila: [], fase: '', i: 0, n: 0, aviso: null, falhas: [], recusas: [], usou: false, docsT: 0, aberto: false, retomados: {} };
    }
    return O.anx;
  }
  /** A miniatura local (URL.createObjectURL) de quem saiu da lista é liberada. `tudo`: libera todas (troca de card). */
  function anxSoltarUrls(a, tudo) {
    if (!tudo && a.fase === 'enviando') return;   // quem acabou de subir ainda não entrou na lista: a miniatura dele fica
    var ficam = {}; if (!tudo) a.itens.forEach(function (i) { ficam[String(i.id)] = 1; });
    Object.keys(a.nomes).forEach(function (id) {
      var n = a.nomes[id]; if (!n || !n.url || ficam[id]) return;
      try { if (typeof URL !== 'undefined' && URL.revokeObjectURL) URL.revokeObjectURL(n.url); } catch (e) { /* já solta */ }
      n.url = '';
    });
  }
  function anxSlots() { var st = typeof quadroDoCard === 'function' ? quadroDoCard() : null; return (st && st.docs && Array.isArray(st.docs.slots)) ? st.docs.slots : []; }
  function anxRotulos() { var r = {}; anxSlots().forEach(function (s) { if (s && s.chave) r[s.chave] = s.rotulo || s.chave; }); return r; }
  function anxRota(fim) { return '/gerador/clientes/' + (O.anxLinha === 'eletroposto' ? 'eletroposto' : 'vendasolar') + '/' + encodeURIComponent(String(O.card)) + '/docs/' + fim; }
  function anxRedesenha() { if (O.anxPinta) O.anxPinta(); }
  /** A lista junto com o quadro de documentos. Só com uma lista NOVA do quadro: a velha (de antes do mover) tiraria da tela o devolvido que ela não conhece. */
  function anxSincroniza(forca) {
    var a = anxEst(); var st = quadroDoCard();
    if (!st || !st.docs) return;
    if (!forca && a.docsT && st.docs.t === a.docsT) return;
    a.docsT = st.docs.t;
    a.itens = anxMesclar(a.itens, st.docs.arquivos, a.deixados, st.docs.slots);
  }
  function anxRecarregar() {
    var st = quadroDoCard();
    var p = (st && typeof vdcRecarregarDocs === 'function') ? Promise.resolve(vdcRecarregarDocs(st)).catch(function () {}) : Promise.resolve();
    return p.then(function () { anxSincroniza(); });
  }
  /** Fim de uma fase: o que entrou na fila enquanto ela rodava sobe agora. Devolve true se começou outro envio. */
  function anxLivre(a) {
    a.fase = '';
    if (O.anx !== a || !a.fila.length) return false;
    var f = a.fila; a.fila = [];
    anxEnviar(f);
    return true;
  }

  /** O arquivo pronto para subir: o XML vai como veio; a foto do iPhone (HEIC) vira JPEG pelo mesmo caminho do dinheiro da obra; o resto, pelo quadro. */
  function anxPreparar(f, fmt, info, nomeTx) {
    if (fmt === 'xml') return Promise.resolve({ blob: f, mime: 'application/xml' });
    var din = anxDin();
    if (fmt === 'heic' && din && typeof din.reduzirImagem === 'function') {
      return Promise.resolve(din.reduzirImagem(f)).then(function (j) { return vdcPreparar(j, info); }, function () {
        var e = new Error('heic'); e.completo = true; e.msg = anxTx('heic_nao_abriu', { nome: nomeTx }); throw e;
      });
    }
    return vdcPreparar(f, info);
  }
  /** Escolheu (ou soltou) os arquivos: sobe um por um para `a_conferir`, pede as sugestões e abre a lista. Com outra fase rodando, entram na fila. */
  function anxEnviar(arqs) {
    var a = anxEst();
    var lista = Array.prototype.slice.call(arqs || []);
    if (!lista.length) return;
    a.usou = true; a.aberto = true;
    if (a.fase) { a.fila = a.fila.concat(lista); anxRedesenha(); return; }
    var card = a.card;
    a.aviso = null; a.falhas = []; a.recusas = []; a.fase = 'enviando'; a.i = 0; a.n = lista.length;
    anxRedesenha();
    var novos = [];
    garantirQuadro().then(function (st) {
      if (!st || typeof vdcPreparar !== 'function' || typeof vdcEnviar !== 'function' || typeof vdcSlotInfo !== 'function') {
        lista.forEach(function (f) { a.falhas.push({ nome: String(f.name || ''), msg: anxTx('falha_subir') }); });
        return;
      }
      var info = vdcSlotInfo(st, { chave: ANX_SLOT });
      var cheio = false;
      var seq = Promise.resolve();
      lista.forEach(function (f, k) {
        seq = seq.then(function () {
          if (O.anx !== a) return;
          var nome = String(f.name || '');
          var nomeTx = nome || anxTx('arquivo_n', { n: k + 1 });
          // Formato que não entra (nem foto, nem PDF, nem XML) para aqui, antes de subir. O XML de nota entra até 1 MB.
          var fmt = anxFormato(nome, f.type);
          if (!fmt || (fmt === 'xml' && O.anxLinha === 'eletroposto')) { a.recusas.push(anxTx('formato_recusado', { nome: nomeTx })); return; }
          if (fmt === 'xml' && f.size > ANX_XML_MAX) { a.recusas.push(anxTx('xml_grande', { nome: nomeTx })); return; }
          if (cheio) { a.falhas.push({ nome: nome, msg: anxTx('sem_espaco') }); return; }
          a.i = k + 1; anxRedesenha();
          // Preparar é só da tela (tipo, tamanho): a frase é nossa. O envio fala com o servidor: a frase sai do ANX_TX, nunca do `error` dele.
          return Promise.resolve().then(function () { return anxPreparar(f, fmt, info, nomeTx); }).then(function (p) {
            return Promise.resolve(vdcEnviar(st, info, p)).then(function (arq) {
              if (!arq || arq.id == null) return;
              var id = String(arq.id); var url = '';
              try { if (String(p.mime || '').indexOf('image/') === 0 && typeof URL !== 'undefined' && URL.createObjectURL) url = URL.createObjectURL(p.blob); } catch (e) { url = ''; }
              a.nomes[id] = { nome: nome, url: url }; a.novos[id] = 1;
              novos.push({ id: id, mime: arq.mime || p.mime, url: arq.url || '', rotulo: '', slot: '', sug: null, recusa: null, trocar: false, de: '' });
            }, function (e) {
              if (e && e.semEspaco) { cheio = true; a.falhas.push({ nome: nome, msg: anxTx('sem_espaco') }); return; }
              // O registro recusou o formato (XML que não é NF-e): a frase do formato, e o arquivo não entra na lista.
              if (e && e.motivo === 'formato_nao_aceito') { a.recusas.push(anxTx('formato_recusado', { nome: nomeTx })); return; }
              a.falhas.push({ nome: nome, msg: anxTx('falha_subir') });
            });
          }, function (e) {
            if (e && e.completo) { a.recusas.push(e.msg); return; }
            a.falhas.push({ nome: nome, msg: (e && typeof e.msg === 'string' && e.msg) || anxTx('falha_subir') });
          });
        });
      });
      return seq;
    }).catch(function () { a.aviso = { tipo: 'erro', txt: anxTx('erro_rede') }; }).then(function () {
      if (O.anx !== a) return;
      // O que subiu entra na lista na hora; a recarga do quadro confirma e traz quem subiu sem devolver o id (api antiga).
      var ids = {}; a.itens.forEach(function (i) { ids[String(i.id)] = 1; });
      novos.forEach(function (n) { if (!ids[n.id]) a.itens.push(n); });
      return anxRecarregar();
    }).then(function () {
      if (O.anx !== a || a.card !== card) return;
      if (!anxLivre(a)) anxPedirSugestoes();
      anxRedesenha();
    });
  }

  /** Pede a sugestão de quem ainda não tem, de 3 em 3, em sequência. Falha: aviso pelo status e a lista fica (o tipo se escolhe à mão). */
  function anxPedirSugestoes() {
    var a = anxEst(); if (a.fase) return Promise.resolve();
    var faltam = a.itens.filter(function (i) { return !i.sug && !i.devolvido && !a.pedidas[String(i.id)]; }).map(function (i) { return String(i.id); });
    if (!faltam.length) return Promise.resolve();
    faltam.forEach(function (id) { a.pedidas[id] = 1; });
    a.fase = 'sugerindo'; anxRedesenha();
    var caiu = ''; var seq = Promise.resolve();
    anxFatias(faltam, ANX_POR_SUGESTAO).forEach(function (ids) {
      seq = seq.then(function () {
        if (O.anx !== a || caiu) return;
        return api(anxRota('classificar'), 'POST', { ids: ids }, 310000).then(function (r) {
          if (O.anx !== a) return;
          var itens = (r.status === 200 && r.json && r.json.ok !== false && Array.isArray(r.json.itens)) ? r.json.itens : null;
          if (!itens) {
            caiu = r.status === 429 ? 'cota' : 'falha';
            a.aviso = { tipo: 'erro', txt: r.status === 429 ? anxTx('motivo_cota') : anxErroDe(r.status, anxTx('erro_sugerir')) };
            return;
          }
          var slots = anxSlots(); var porId = {};
          itens.forEach(function (s) { if (s && s.id != null) porId[String(s.id)] = s; });
          a.itens = a.itens.map(function (i) { var s = porId[String(i.id)]; return s ? anxComSugestao(i, s, slots) : i; });
          anxRedesenha();
        });
      });
    });
    return seq.catch(function () { caiu = 'falha'; a.aviso = { tipo: 'erro', txt: anxTx('erro_rede') }; }).then(function () {
      if (O.anx !== a) return;
      // Quem ficou sem resposta mostra que a sugestão não veio; na próxima visita ela é pedida de novo.
      if (caiu) a.itens = a.itens.map(function (i) { return (!i.sug && faltam.indexOf(String(i.id)) >= 0) ? Object.assign({}, i, { sug: { slot: null, confianca: 'baixa', motivo: caiu, local: true } }) : i; });
      anxLivre(a); anxRedesenha();
    });
  }

  /** O botão de confirmar acompanha o que se digita (o nome de "Outros"), sem redesenhar a lista. O toque no botão lê o estado de novo. */
  function anxSincBotao() {
    var a = anxEst(); var b = document.querySelector('.jor-anx-ok'); if (!b) return;
    var bt = anxBotao(a.itens, a.fase, { n: a.i || 1, total: a.n });
    if (bt.andamento) return;
    b.textContent = bt.txt; b.classList.toggle('off', !!bt.off);
    if (bt.off) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
  }
  /** Confirmar e mover: o lote, de 50 em 50. Depois recarrega a obra e acompanha a leitura do que foi para um item lido. */
  function anxConfirmar() {
    var a = anxEst(); if (a.fase) return Promise.resolve();
    var bt = anxBotao(a.itens); if (bt.off) return Promise.resolve();
    var corpoTodo = anxCorpoMover(a.itens);
    a.fase = 'movendo'; a.aviso = null; anxRedesenha();
    var junto = { movidos: [], devolvidos: [], recusados: [] }; var caiu = null;
    var seq = Promise.resolve();
    anxFatias(corpoTodo, ANX_POR_MOVER).forEach(function (fatia) {
      seq = seq.then(function () {
        if (O.anx !== a || caiu) return;
        return api(anxRota('mover-lote'), 'POST', { itens: fatia }, anxPrazoMover(fatia)).then(function (r) {
          if (r.status === 200 && r.json && r.json.ok !== false) {
            ['movidos', 'devolvidos', 'recusados'].forEach(function (k) { if (Array.isArray(r.json[k])) junto[k] = junto[k].concat(r.json[k]); });
            if (r.json.nomes_indisponivel === true) junto.nomesFalhou = true;
          } else caiu = r;
        });
      });
    });
    return seq.catch(function () { caiu = { status: 0 }; }).then(function () {
      if (O.anx !== a) return;
      var res = anxAplicar(a.itens, junto, anxRotulos());
      a.itens = res.itens;
      var stv = quadroDoCard(); if (stv && stv.docs) a.docsT = stv.docs.t;   // a lista do quadro é de antes do mover: não vale mais
      // Quem voltou de um "Substituir" já tem tipo conhecido: não gasta sugestão com ele.
      a.itens.forEach(function (i) { if (i.devolvido) { a.pedidas[String(i.id)] = 1; a.novos[String(i.id)] = 1; } });
      a.aviso = caiu ? { tipo: 'erro', txt: anxErroDe(caiu.status, anxTx('erro_mover')) } : res.aviso;
      if (!caiu && junto.nomesFalhou) a.aviso = { tipo: 'parcial', txt: (a.aviso ? a.aviso.txt + ' ' : '') + anxTx('nomes_falhou') };
      if (a.aviso && a.aviso.tipo === 'ok' && !a.itens.length) toast(a.aviso.txt);
      var outro = anxLivre(a); anxRedesenha();
      if (!res.ok) return;
      // Eletroposto: nenhuma leitura de cadastro e nenhuma obra solar para reler. O quadro dos documentos recarrega e quem abriu o anexador (a jornada) recarrega a obra.
      if (O.anxLinha === 'eletroposto') {
        var aoMover = O.anxAoMover;
        return (outro ? Promise.resolve() : anxRecarregar()).then(function () { if (O.anx !== a) return; anxRedesenha(); if (typeof aoMover === 'function') aoMover(junto); });
      }
      // A leitura dos itens lidos: a mesma sondagem do upload, no primeiro item que a ficha conhece.
      var lidos = junto.movidos.map(function (m) { return m.slot; }).filter(function (s) { return leSlot(s); });
      var alvo = lidos.filter(function (s) { return !!CAMPOS_LIDOS[s]; })[0] || lidos[0];
      var pr = outro ? Promise.resolve() : anxRecarregar();
      return pr.then(function () { if (O.anx !== a) return; anxRedesenha(); if (alvo) depoisDoUpload(alvo, false); carregarObra(); });
    });
  }

  // ── Caixa e compra: o arquivo vai por rota própria, um por vez. Nenhum texto do servidor aparece: as frases saem do ANX_TX pelo código. ──
  function anxDin() { return (typeof window !== 'undefined' && window.Jornada && window.Jornada.dinheiro) || null; }
  function anxNovoId() {
    var d = anxDin(); if (d && typeof d.novoId === 'function') return d.novoId();
    try { if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID(); } catch (e) { /* segue */ }
    return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, function () { return (Math.random() * 16 | 0).toString(16); });
  }
  function anxFormas() { var d = anxDin(); return (d && Array.isArray(d.formas)) ? d.formas : []; }
  function anxCats(tipo) { var d = anxDin(); return (tipo && d && typeof d.categoriasDe === 'function') ? d.categoriasDe(O.dinheiro, tipo) : []; }
  /** Quem lança entrada: os poderes do dinheiro da obra. null = a tela não sabe (o servidor decide e a frase vem do 403). */
  function anxPodeEntrada() { return !!(O.dinheiro && O.dinheiro.pode && O.dinheiro.pode.lancar_entrada === true); }
  function anxEtapasDoCaixa() { return anxEtapasAbertas(atualEtapa() || 1, function (n) { return String(rotEtapa(n) || '').replace(/^Passos? /, ''); }); }
  function anxRotaDin(fim) { return '/gerador/jornada-solar/obra/' + encodeURIComponent(String(O.card)) + '/dinheiro/' + fim; }
  function anxTxtCents(c) { return (Math.round(Number(c) || 0) / 100).toFixed(2).replace('.', ','); }
  function anxItem(id) { return anxEst().itens.filter(function (i) { return String(i.id) === String(id); })[0] || null; }
  function anxMuda(id, f) { var a = anxEst(); a.itens = a.itens.map(function (i) { return String(i.id) === String(id) ? Object.assign({}, i, f(i)) : i; }); }
  function anxMudaDest(id, patch) { anxMuda(id, function (i) { return { dest: Object.assign({}, i.dest || {}, patch) }; }); }
  function anxTira(id) { var a = anxEst(); a.itens = a.itens.filter(function (i) { return String(i.id) !== String(id); }); }
  function anxChamar(rota, corpo, ms) { return Promise.resolve().then(function () { return api(rota, 'POST', corpo, ms); }).then(function (r) { return r || { status: 0, json: {} }; }, function () { return { status: 0, json: {} }; }); }
  /** Saiu da espera (lançado no caixa ou guardado na compra): sai da lista, o aviso fica e a obra é lida de novo. */
  function anxFeito(id, txt) {
    var a = anxEst(); anxTira(id); a.aviso = { tipo: 'ok', txt: txt }; anxRedesenha();
    return anxRecarregar().then(function () { if (O.anx === a) anxRedesenha(); if (O.anxLinha !== 'eletroposto' && typeof carregarObra === 'function') carregarObra(); });
  }
  /** O caixa: sobe o comprovante ao livro da obra (o servidor lê) e abre o quadro já preenchido. Repetir é seguro: com o `encaminhado`, só relê. */
  function anxIrCaixa(id) {
    var a = anxEst(); var it = anxItem(id); if (!it) return Promise.resolve();
    if (it.dest && (it.dest.fase === 'lendo' || it.dest.fase === 'enviando')) return Promise.resolve();
    var idLanc = (it.dest && it.dest.idLanc) || anxNovoId();
    anxMuda(id, function () { return { slot: 'caixa', ok: true, escolher: false, erroLinha: '', dest: { tipo: 'caixa', fase: 'lendo', idLanc: idLanc } }; });
    a.aberto = true; anxRedesenha();
    return anxChamar(anxRota('anexar-caixa'), { id: String(id) }, 150000).then(function (r) {
      if (O.anx !== a) return;
      var j = r.json || {};
      if (r.status === 200 && j.ok !== false && typeof j.arquivo_path === 'string' && j.arquivo_path) {
        var form = anxCaixaForm(j.sugestao, { podeEntrada: anxPodeEntrada(), formas: anxFormas(), etapas: anxEtapasDoCaixa(), hoje: (O.dados && O.dados.hoje) || '' });
        if (form.categoria && !anxCats(form.tipo).some(function (c) { return c[1] === form.categoria; })) form.categoria = '';
        var saidas = Array.isArray(j.saidas_sem_comprovante) ? j.saidas_sem_comprovante.filter(function (x) { return x && typeof x.id === 'string'; }) : [];
        anxMudaDest(id, { tipo: 'caixa', fase: 'quadro', retomar: false, editar: false, sugEntrada: !!(j.sugestao && j.sugestao.tipo === 'entrada'), path: j.arquivo_path, form: form, saidas: saidas, modo: 'novo', saida: '', erro: j.repetido ? anxTx('caixa_repetido') : '', trava: !!j.repetido, dup: null, falta: [] });
      } else {
        var e = anxErroCaixa(r);
        if (e.sair) { anxTira(id); a.aviso = { tipo: 'erro', txt: e.txt }; }
        else anxMuda(id, function () { return { dest: null, escolher: true, mexeu: true, erroLinha: e.txt }; });
      }
      anxRedesenha();
    });
  }
  /** Lança: novo (a rota de sempre do dinheiro) ou ligado a uma saída sem comprovante. Deu certo, conclui (tira da espera). */
  function anxLancarCaixa(id, confirmar) {
    var a = anxEst(); var it = anxItem(id); var d = it && it.dest;
    if (!d || d.fase !== 'quadro' || d.trava) return Promise.resolve();
    var ligar = d.modo === 'ligar';
    if (ligar && !d.saida) { anxMudaDest(id, { erro: anxTx('caixa_escolha_saida'), falta: ['saida'] }); anxRedesenha(); return Promise.resolve(); }
    if (!ligar) {
      var falta = anxCaixaFalta(d.form || {}, anxCats((d.form || {}).tipo));
      if (falta.length) {
        anxMudaDest(id, { erro: anxCaixaFaltaTxt(falta), falta: falta }); anxRedesenha();
        var pr = document.getElementById('jor-anx-cx-' + falta[0] + '-' + String(id).replace(/[^\w-]/g, '')); if (pr) pr.focus();
        return Promise.resolve();
      }
    }
    anxMudaDest(id, { fase: 'enviando', erro: '', falta: [] }); anxRedesenha();
    var corpo = ligar ? { id: d.saida, arquivo_path: d.path } : anxCorpoLancamento(d.form, d.idLanc, d.path, confirmar);
    if (ligar && confirmar) corpo.confirmar_duplicado = true;
    return anxChamar(anxRotaDin(ligar ? 'anexar' : 'lancamento'), corpo, 90000).then(function (r) {
      if (O.anx !== a) return;
      if (r.status === 200 && r.json && r.json.ok !== false) { anxMudaDest(id, { fase: 'concluir', dup: null }); anxRedesenha(); return anxConcluirCaixa(id); }
      if (anxCod(r) === 'comprovante_repetido') return anxRepetido(id);
      var e = anxErroLancar(r, ligar);
      anxMudaDest(id, { fase: 'quadro', erro: e.txt, dup: e.dup ? (Array.isArray(r.json && r.json.duplicados) ? r.json.duplicados : []) : null, trava: !!e.trava, idLanc: anxCod(r) === 'mudou' ? anxNovoId() : d.idLanc });
      anxRedesenha();
    });
  }
  /** Tira da espera o que o caixa já lançou. 404 (já saiu) também é feito; 409 `nao_lancado` mantém o item com o aviso. */
  function anxConcluirCaixa(id, repetido) {
    var a = anxEst(); anxMudaDest(id, { fase: 'concluir', erro: '' }); anxRedesenha();
    return anxChamar(anxRota('concluir-encaminhado'), { id: String(id) }, 60000).then(function (r) {
      if (O.anx !== a) return;
      if ((r.status === 200 && r.json && r.json.ok !== false) || (r.status === 404 && anxCod(r) === 'fora_de_conferir')) return anxFeito(id, anxTx('caixa_feito'));
      // O caixa recusou o comprovante como repetido e não há lançamento deste arquivo: o mesmo comprovante entrou por outro arquivo.
      if (repetido && anxCod(r) === 'nao_lancado') { anxMudaDest(id, { fase: 'ja_no_caixa', erro: '' }); anxRedesenha(); return; }
      anxMudaDest(id, { fase: 'concluir', erro: anxCod(r) === 'nao_lancado' ? anxTx('caixa_nao_lancado') : anxErroDe(r.status, anxTx('erro_caixa')) });
      anxRedesenha();
    });
  }
  /** "Não é comprovante": desfaz o caixa e devolve o item à lista com o seletor aberto. Já lançado (409 `ja_lancado`): conclui. */
  function anxDesfazer(id) {
    var a = anxEst(); var it = anxItem(id); if (!it) return Promise.resolve();
    var antes = (it.dest && it.dest.fase) || '';
    anxMudaDest(id, { fase: 'desfazendo', erro: '', volta: antes }); anxRedesenha();
    return anxChamar(anxRota('desfazer-encaminhado'), { id: String(id) }, 60000).then(function (r) {
      if (O.anx !== a) return;
      var c = anxCod(r);
      if (r.status === 200 && r.json && r.json.ok !== false) {
        a.retomados[String(id)] = 1;
        anxMuda(id, function () { return { dest: null, slot: '', ok: false, escolher: true, mexeu: true, erroLinha: '' }; });
        anxRedesenha();
        var sl = document.getElementById('jor-anx-s-' + String(id).replace(/[^\w-]/g, '')); if (sl) sl.focus();
        return;
      }
      if (c === 'ja_lancado') return anxConcluirCaixa(id);
      if (r.status === 404) { anxTira(id); a.aviso = { tipo: 'erro', txt: anxTx('rec_fora') }; anxRedesenha(); return; }
      anxMudaDest(id, { fase: antes === 'desfazendo' ? '' : antes, erro: anxErroDe(r.status, anxTx('erro_desfazer')) });
      anxRedesenha();
    });
  }
  /** A compra: o servidor lê e guarda. Saiu da espera: feito ("Entrou na Compra como ..."). Não saiu: fica na lista com o aviso. */
  function anxIrCompra(id) {
    var a = anxEst(); var it = anxItem(id); if (!it || (it.dest && it.dest.fase === 'lendo')) return Promise.resolve();
    anxMuda(id, function () { return { slot: 'compra', ok: true, escolher: false, erroLinha: '', dest: { tipo: 'compra', fase: 'lendo' } }; });
    a.aberto = true; anxRedesenha();
    return anxChamar(anxRota('anexar-compra'), { id: String(id) }, 150000).then(function (r) {
      if (O.anx !== a) return;
      var e = anxRespCompra(r);
      if (e.feito) return anxFeito(id, e.txt);
      if (e.sair) { anxTira(id); a.aviso = { tipo: 'erro', txt: e.txt }; }
      else anxMuda(id, function () { return { dest: { tipo: 'compra', fase: '', erro: e.txt, desfazer: !!e.desfazer } }; });
      anxRedesenha();
    });
  }

  /** A URL do servidor só com https (a mesma regra do painel). O blob: local é outro caminho. */
  function anxHttps(u) { return (u && typeof vdcUrlHttps === 'function') ? vdcUrlHttps(u) : ''; }
  /**
   * A lista tem mais de 4 min: a aba abre em branco já no toque (o navegador não bloqueia), a lista é lida de novo e a aba vai para a URL nova.
   * Sem URL nova, a aba fecha e o aviso de rede aparece.
   */
  function anxAbrirNovo(id) {
    var a = anxEst(); var w = null;
    try { w = window.open('about:blank', '_blank'); } catch (e) { w = null; }
    if (w) { try { w.opener = null; } catch (e) { /* segue */ } }
    var st = quadroDoCard(); var t0 = st && st.docs ? st.docs.t : 0;
    return Promise.resolve().then(function () {
      if (!st || typeof vdcRecarregarDocs !== 'function') return '';
      return Promise.resolve(vdcRecarregarDocs(st)).then(function () {
        var s2 = quadroDoCard();
        if (!s2 || !s2.docs || s2.docs.t === t0 || !Array.isArray(s2.docs.arquivos)) return '';
        var arq = s2.docs.arquivos.filter(function (x) { return x && String(x.id) === id; })[0];
        return arq ? anxHttps(arq.url) : '';
      });
    }).catch(function () { return ''; }).then(function (u) {
      if (O.anx === a && !a.fase) anxSincroniza();
      if (w && u) { try { w.location.replace(u); anxRedesenha(); return true; } catch (e) { /* cai no aviso */ } }
      try { if (w) w.close(); } catch (e) { /* já fechada */ }
      if (O.anx === a) { a.aviso = { tipo: 'erro', txt: anxTx(w ? 'erro_rede' : 'aba_bloqueada') }; anxRedesenha(); }
      return false;
    });
  }

  /** Muda um campo do quadro do caixa. Toda edição zera o aviso de duplicado: o próximo lançamento passa pela checagem de novo. Devolve true se havia aviso (a tela redesenha). */
  function anxMudaCampo(id, k, v) {
    var it = anxItem(id); if (!it || !it.dest) return false;
    var tinha = !!it.dest.dup;
    anxMuda(id, function (i) {
      var nf = Object.assign({}, i.dest.form); nf[k] = v;
      if (k === 'tipo' && nf.categoria && !anxCats(v).some(function (c) { return c[1] === nf.categoria; })) nf.categoria = '';
      return { dest: Object.assign({}, i.dest, { form: nf, dup: null, erro: tinha ? '' : i.dest.erro, falta: (i.dest.falta || []).filter(function (x) { return x !== k; }) }) };
    });
    return tinha;
  }
  /** Trocar entre lançar como novo e ligar a uma saída também zera o aviso de duplicado. */
  function anxMudaModo(id, modo) { anxMudaDest(id, { modo: modo, erro: '', falta: [], dup: null }); }
  function anxMudaSaida(id, saida) {
    var it = anxItem(id); var tinha = !!(it && it.dest && it.dest.dup);
    anxMudaDest(id, { saida: saida, erro: '', falta: [], dup: null });
    return tinha;
  }
  /** O botão do quadro lê o estado na hora do toque: só manda `confirmar_duplicado` se o aviso ainda está na tela (nada mudou depois dele). */
  function anxLancarAtual(id) { var it = anxItem(id); return anxLancarCaixa(id, !!(it && it.dest && it.dest.dup)); }
  /** O caixa recusou o comprovante como repetido: o lançamento deste arquivo pode já existir (concluir caiu antes). Conclui; se não houver, avisa. */
  function anxRepetido(id) { anxMudaDest(id, { fase: 'concluir', erro: '', dup: null }); anxRedesenha(); return anxConcluirCaixa(id, true); }
  /** "Ligar a esta saída": o comprovante vai para o lançamento parecido que o caixa achou, sem criar outro. */
  function anxLigarDup(id, saida) {
    var a = anxEst(); var it = anxItem(id); var d = it && it.dest;
    if (!d || d.fase !== 'quadro' || d.trava) return Promise.resolve();
    anxMudaDest(id, { fase: 'enviando', erro: '', falta: [] }); anxRedesenha();
    return anxChamar(anxRotaDin('anexar'), { id: String(saida), arquivo_path: d.path }, 90000).then(function (r) {
      if (O.anx !== a) return;
      if (r.status === 200 && r.json && r.json.ok !== false) { anxMudaDest(id, { fase: 'concluir', dup: null }); anxRedesenha(); return anxConcluirCaixa(id); }
      if (anxCod(r) === 'comprovante_repetido') return anxRepetido(id);
      var e = anxErroLancar(r, true);
      anxMudaDest(id, { fase: 'quadro', erro: e.txt, trava: !!e.trava });   // a lista de parecidos fica: a pessoa ainda pode lançar como novo
      anxRedesenha();
    });
  }
  /** O resumo do quadro já preenchido (no celular): "Saída R$ 485,00" e "04/12 · Pix · ART · Etapa 1". */
  function anxResumoCaixa(f, formas, cats, etapas) {
    var rot = function (lista, v) { var x = (lista || []).filter(function (o) { return o[0] === v; })[0]; return x ? x[1] : ''; };
    var et = (etapas || []).filter(function (e) { return e.n === f.etapa; })[0];
    var num = et ? String(et.rot).split(' · ')[0] : '';
    return {
      l1: anxTx(f.tipo === 'entrada' ? 'op_entrada' : 'op_saida') + ' ' + reais(f.valor),
      l2: [ddmm(f.data), rot(formas, f.forma), rot((cats || []).map(function (c) { return [c[1], c[2]]; }), f.categoria), num ? anxTx('resumo_etapa', { n: num }) : ''].filter(Boolean).join(' · '),
    };
  }
  /** O quadro "Confira o comprovante": os campos já preenchidos pela leitura (no celular, um resumo com Editar), lançar como novo ou ligar a uma saída sem comprovante, e o "Não é comprovante". */
  function anxQuadroCaixa(item, ctx, nome) {
    var d = item.dest; var id = item.id; var sid = String(id).replace(/[^\w-]/g, '');
    var f = d.form || {}; var ocupado = d.fase !== 'quadro'; var falta = d.falta || [];
    var saidas = d.saidas || [];
    var ligar = d.modo === 'ligar' && saidas.length > 0;
    var cats = anxCats(f.tipo); var formas = anxFormas(); var etapas = anxEtapasDoCaixa();
    var resumido = !ligar && !d.editar && !falta.length && !anxCaixaFalta(f, cats).length;
    // O possível duplicado: só ele decide (o rádio de modo some). "Ligar a esta saída" só para saída sem comprovante desta obra.
    var dups = (d.dup || []).filter(function (x) { return x && x.valor_centavos; }).slice(0, 3);
    var comDup = dups.length > 0;
    var candidato = function (x) { return !ligar && x.tipo === 'saida' && !!x.id && saidas.some(function (y) { return y && y.id === x.id; }); };
    var bx = el('div', 'jor-anx-cx' + (resumido ? ' resumido' : '') + (comDup ? ' com-dup' : '')); bx.setAttribute('role', 'group'); bx.setAttribute('aria-labelledby', 'jor-anx-cxt-' + sid);
    var h = el('p', 'jor-anx-cxt', anxTx('caixa_titulo')); h.id = 'jor-anx-cxt-' + sid; bx.appendChild(h);
    bx.appendChild(el('p', 'jor-anx-cxa', anxTx('caixa_ajuda')));
    function foco(k) {
      var x = document.getElementById('jor-anx-cx-' + k + '-' + sid); if (!x) return;
      x.focus({ preventScroll: true });
      try { if (x.type === 'text') { var n = String(x.value).length; x.setSelectionRange(n, n); } } catch (e) { /* sem cursor */ }
    }
    function mudaForm(k, v, redesenha) { var tinha = anxMudaCampo(id, k, v); if (redesenha || tinha) { anxRedesenha(); foco(k); } }
    // Com saída sem comprovante: escolher entre lançar como novo e ligar a ela (fora do aviso de duplicado).
    if (saidas.length && !comDup) {
      var md = el('div', 'jor-anx-cxm'); md.setAttribute('role', 'radiogroup'); md.setAttribute('aria-labelledby', 'jor-anx-cxt-' + sid);
      [['novo', anxTx('caixa_novo_op'), ''], ['ligar', anxTx('caixa_ligar'), anxTx('caixa_ligar_ajuda')]].forEach(function (o) {
        var lab = el('label', 'jor-anx-op'); var rid = 'jor-anx-cxm-' + o[0] + '-' + sid;
        var r = el('input'); r.type = 'radio'; r.name = 'anx-cxm-' + sid; r.id = rid; r.value = o[0]; r.checked = (o[0] === 'ligar') === ligar; r.disabled = ocupado;
        r.addEventListener('change', function () { anxMudaModo(id, o[0]); anxRedesenha(); var x = document.getElementById(rid); if (x) x.focus({ preventScroll: true }); });
        var tx = el('span'); tx.appendChild(el('b', '', o[1])); if (o[2]) tx.appendChild(el('small', '', o[2]));
        lab.appendChild(r); lab.appendChild(tx); md.appendChild(lab);
      });
      bx.appendChild(md);
    }
    if (ligar) {
      var ls = el('div', 'jor-anx-cxs' + (falta.indexOf('saida') >= 0 ? ' falta' : '')); ls.setAttribute('role', 'radiogroup'); ls.setAttribute('aria-label', anxTx('caixa_ligar'));
      saidas.forEach(function (x, k) {
        var lab = el('label', 'jor-anx-op'); var rid = (k === 0 ? 'jor-anx-cx-saida-' : 'jor-anx-cxs-' + k + '-') + sid;
        var r = el('input'); r.type = 'radio'; r.name = 'anx-cxs-' + sid; r.id = rid; r.value = x.id; r.checked = d.saida === x.id; r.disabled = ocupado;
        r.addEventListener('change', function () { if (anxMudaSaida(id, x.id)) { anxRedesenha(); var y = document.getElementById(rid); if (y) y.focus({ preventScroll: true }); } });
        var tx = el('span'); tx.appendChild(el('b', '', reais(x.valor_centavos) + ' · ' + ddmm(x.data)));
        if (x.descricao) tx.appendChild(el('small', '', String(x.descricao)));
        lab.appendChild(r); lab.appendChild(tx); ls.appendChild(lab);
      });
      bx.appendChild(ls);
    } else {
      // No celular, o que a leitura já preencheu vira um resumo de duas linhas; Editar abre os campos.
      if (resumido || comDup) {
        var rs = anxResumoCaixa(f, formas, cats, etapas);
        var rz = el('div', 'jor-anx-cxr' + (comDup ? ' sempre' : '')); var rt = el('p', 'jor-anx-cxr-t'); rt.appendChild(el('b', '', rs.l1)); rt.appendChild(el('span', '', rs.l2)); rz.appendChild(rt);
        // Editar volta ao formulário; com o aviso na tela, zera o duplicado (o próximo lançamento passa pela checagem de novo).
        if (!comDup) {   // com o aviso, o Editar vai para a fila de ações, do tamanho dos outros botões
          var ed = btn(anxTx('editar'), 'jor-btn-link jor-anx-cxed', function () { anxMudaDest(id, { editar: true }); anxRedesenha(); foco('tipo'); });
          ed.setAttribute('aria-label', anxTx('editar') + ': ' + anxTx('caixa_titulo')); ed.disabled = ocupado;
          rz.appendChild(ed);
        }
        bx.appendChild(rz);
      }
      var gr = el('div', 'jor-anx-cxg' + (comDup ? ' fora' : ''));
      function campo(k, ctrl, extra) {
        var lab = el('label', 'jor-anx-cxc' + (falta.indexOf(k) >= 0 ? ' falta' : '')); lab.setAttribute('for', 'jor-anx-cx-' + k + '-' + sid);
        lab.appendChild(el('span', '', anxTx('rot_' + k)));
        ctrl.id = 'jor-anx-cx-' + k + '-' + sid; ctrl.disabled = ocupado;
        if (falta.indexOf(k) >= 0) ctrl.setAttribute('aria-invalid', 'true');
        var w = el('div', 'jor-anx-cxw'); w.appendChild(lab); w.appendChild(ctrl); if (extra) w.appendChild(extra);
        gr.appendChild(w);
      }
      function selecao(k, opcoes, valor) {
        var sl = el('select', 'jor-sel'); sl.name = 'anx-cx-' + k; sl.setAttribute('autocomplete', 'off');
        var v0 = el('option', '', anxTx('escolha')); v0.value = ''; sl.appendChild(v0);
        opcoes.forEach(function (o) { var op = el('option', '', o[1]); op.value = String(o[0]); sl.appendChild(op); });
        sl.value = valor == null ? '' : String(valor);
        return sl;
      }
      // Entrada só para quem a tela sabe que lança recebimento (Giovanna e ADM). Sem o dinheiro da obra, fica escondida.
      var pe = anxPodeEntrada();
      var tipos = pe ? [['entrada', anxTx('op_entrada')], ['saida', anxTx('op_saida')]] : [['saida', anxTx('op_saida')]];
      var tipoSel = selecao('tipo', tipos, f.tipo);
      tipoSel.addEventListener('change', function () { mudaForm('tipo', tipoSel.value, true); });
      campo('tipo', tipoSel, (!pe && d.sugEntrada) ? el('p', 'jor-anx-cxn', anxTx('caixa_entrada_sem_permissao')) : null);
      var vin = el('input', 'jor-in'); vin.type = 'text'; vin.inputMode = 'decimal'; vin.autocomplete = 'off'; vin.name = 'anx-cx-valor'; vin.placeholder = '0,00';
      vin.value = f.valor ? anxTxtCents(f.valor) : '';
      vin.addEventListener('input', function () { var c = cents(vin.value); mudaForm('valor', typeof c === 'number' && isFinite(c) && c > 0 ? c : 0, false); });
      campo('valor', vin);
      var din = el('input', 'jor-in'); din.type = 'date'; din.name = 'anx-cx-data'; din.autocomplete = 'off'; din.value = f.data || '';
      din.addEventListener('input', function () { mudaForm('data', din.value, false); });
      campo('data', din);
      var fsel = selecao('forma', formas, f.forma);
      fsel.addEventListener('change', function () { mudaForm('forma', fsel.value, false); });
      campo('forma', fsel);
      var csel = selecao('categoria', cats.map(function (c) { return [c[1], c[2]]; }), f.categoria);
      csel.addEventListener('change', function () { mudaForm('categoria', csel.value, false); });
      campo('categoria', csel);
      if (!f.tipo) csel.disabled = true;
      var esel = selecao('etapa', etapas.map(function (e) { return [e.n, e.rot]; }), f.etapa);
      esel.addEventListener('change', function () { mudaForm('etapa', Number(esel.value) || null, false); });
      campo('etapa', esel);
      bx.appendChild(gr);
    }
    if (d.erro) { var er = el('p', 'jor-anx-cxe' + (d.dup ? ' av' : ''), d.erro); er.setAttribute('role', 'alert'); bx.appendChild(er); }
    // O lançamento parecido num cartão. Com candidato (saída sem comprovante), "Ligar a esta saída" é a ação principal.
    var cands = dups.filter(candidato);
    var ligaDup = cands.length > 0;
    if (comDup) {
      var dl = el('ul', 'jor-anx-dc');
      dups.forEach(function (x, k) {
        var li = el('li'); var t = el('div');
        t.appendChild(el('b', '', x.descricao ? String(x.descricao) : anxTx('lancamento_parecido')));
        t.appendChild(el('span', '', reais(x.valor_centavos) + (x.data ? ' · ' + ddmm(x.data) : '')));
        li.appendChild(t);
        if (!ligar && !candidato(x)) {
          var mt = x.tipo === 'entrada' ? anxTx('dup_entrada') : x.tipo === 'saida' ? anxTx('dup_com_comprovante') : '';
          if (mt) t.appendChild(el('span', 'jor-anx-dcm', mt));
        }
        if (candidato(x)) {
          var lb = btn(anxTx('ligar_esta'), x === cands[0] ? 'jor-btn-pri' : '', function () { anxLigarDup(id, x.id); });
          lb.setAttribute('aria-label', anxTx('ligar_esta') + ': ' + (x.descricao ? String(x.descricao) + ', ' : '') + reais(x.valor_centavos));
          lb.disabled = ocupado;
          li.appendChild(lb);
        }
        dl.appendChild(li);
      });
      bx.appendChild(dl);
    }
    var ac = el('div', 'jor-anx-cxb');
    var andando = d.fase === 'enviando' || d.fase === 'desfazendo' || (d.fase === 'concluir' && !d.erro);
    var pri;
    if (d.fase === 'concluir' && d.erro) pri = btn(anxTx('tentar_de_novo'), 'jor-btn-pri', function () { anxConcluirCaixa(id); });
    else pri = btn(anxTx(d.dup ? 'caixa_lancar_mesmo_assim' : ligar ? 'caixa_ligar' : 'caixa_novo'), comDup ? '' : 'jor-btn-pri', function () { anxLancarAtual(id); });   // contra o aviso, nunca amarelo
    if (andando) { pri.insertBefore(el('i'), pri.firstChild); pri.classList.add('andando'); }
    pri.disabled = andando || (d.fase === 'quadro' && !!d.trava);
    ac.appendChild(pri);
    if (comDup && !ligar) {
      var ed2 = btn(anxTx('editar'), 'jor-anx-cxed2', function () { anxMudaDest(id, { editar: true, dup: null, erro: '' }); anxRedesenha(); foco('tipo'); });
      ed2.setAttribute('aria-label', anxTx('editar') + ': ' + anxTx('caixa_titulo')); ed2.disabled = andando;
      ac.appendChild(ed2);
    }
    var nao = btn(anxTx('caixa_nao_e'), 'jor-btn-link jor-anx-nao', function () { anxDesfazer(id); });
    nao.setAttribute('aria-label', anxTx('caixa_nao_e') + ': ' + nome);
    nao.disabled = andando;
    ac.appendChild(nao);
    bx.appendChild(ac);
    return bx;
  }
  /** Uma linha da lista: miniatura que abre o arquivo, nome, o tipo (select nativo) com o selo de certeza ou o motivo, a recusa e o "Deixar para depois". */
  function anxLinha(item, pos, ctx) {
    var a = ctx.a;
    var semTipo = anxSemTipo(item, a.fase);
    var li = el('li', 'jor-anx-i' + (item.recusa ? ' rec' : '') + (semTipo ? ' sem' : ''));
    li.setAttribute('data-anx', String(item.id));
    var local = a.nomes[String(item.id)] || null;
    var num = (ctx.num && ctx.num[String(item.id)]) || pos + 1;
    var nome = (local && local.nome) || (item.rotulo ? item.rotulo + ' ' + num : anxTx('arquivo_n', { n: num }));
    // A miniatura abre o arquivo numa aba nova (a URL assinada do servidor; antes da recarga, a cópia local): é o que identifica o "Arquivo N".
    var srv = anxHttps(item.url);
    var href = srv || (local && local.url) || '';
    var mini = el(href ? 'a' : 'span', 'jor-anx-min');
    if (href) { mini.href = href; mini.target = '_blank'; mini.rel = 'noopener noreferrer'; mini.setAttribute('aria-label', anxTx('abrir', { nome: nome })); }
    if (srv && href === srv) {
      mini.addEventListener('click', function (ev) {
        var st = quadroDoCard();
        if (st && st.docs && Date.now() - (st.docs.t || 0) > ANX_URL_VALE) { ev.preventDefault(); anxAbrirNovo(String(item.id)); }
      });
    }
    var src = (local && local.url) || (String(item.mime || '').indexOf('image/') === 0 ? srv : '');
    if (src) { var im = el('img'); im.src = src; im.alt = ''; im.width = 48; im.height = 48; im.loading = 'lazy'; im.decoding = 'async'; mini.appendChild(im); }
    else { var ic = icone('doc'); ic.setAttribute('width', '22'); ic.setAttribute('height', '22'); ic.setAttribute('stroke-width', '1.8'); mini.appendChild(ic); }
    if (/pdf/i.test(item.mime || '')) mini.appendChild(el('span', 'jor-anx-pdf', 'PDF'));
    li.appendChild(mini);
    var nm = el('div', 'jor-anx-nm'); var b = el('b', '', nome); b.title = nome; nm.appendChild(b);
    var meta = el('span', 'jor-anx-meta');
    if (semTipo) meta.appendChild(etqFalta(anxTx('etiqueta_falta_tipo'), 'op'));
    if (item.de) meta.appendChild(el('span', '', anxTx('voltou_de', { rotulo: item.de })));
    else if (item.sug && item.sug.slot && item.slot === item.sug.slot) meta.appendChild(etq(anxConfTxt(item.sug.confianca), item.sug.confianca === 'alta' ? 'ok' : item.sug.confianca === 'media' ? 'av' : ''));
    else if (a.fase === 'sugerindo' && !item.sug && !item.devolvido) meta.appendChild(el('span', '', 'Sugerindo…'));
    if (meta.firstChild) nm.appendChild(meta);
    li.appendChild(nm);
    // O lugar: a pergunta ("Parece X da etapa Y. É isto?"), o que já foi confirmado, o caixa ou a compra em andamento, ou o seletor por etapa.
    var ops = anxOpcoes(ctx.slots, item.mime); var d = item.dest || null; var sid = String(item.id).replace(/[^\w-]/g, '');
    var movendo = a.fase === 'movendo';
    var tp = el('div', 'jor-anx-tp');
    var idSel = 'jor-anx-s-' + sid;
    function escolherOutro() {
      anxMuda(item.id, function () { return { escolher: true, ok: false, dest: null, erroLinha: '' }; }); anxRedesenha();
      var ns = document.getElementById(idSel); if (ns) ns.focus();
    }
    function andamento(txt) { var x = el('p', 'jor-anx-and'); x.setAttribute('role', 'status'); x.appendChild(el('i')); x.appendChild(document.createTextNode(txt)); return x; }
    var quadro = d && d.tipo === 'caixa' && (['quadro', 'enviando', 'concluir'].indexOf(d.fase) >= 0 || (d.fase === 'desfazendo' && d.volta !== 'ja_no_caixa'));
    if (quadro) {
      tp = null;
    } else if (d && d.tipo === 'caixa' && (d.fase === 'ja_no_caixa' || d.fase === 'desfazendo')) {
      // O mesmo comprovante já entrou no caixa por outro arquivo: este volta para a lista, de onde a pessoa o tira.
      var jn = el('p', 'jor-anx-mot', d.erro || anxTx('caixa_ja_no_caixa')); jn.setAttribute('role', 'alert'); tp.appendChild(jn);
      var vb = btn(anxTx('voltar_lista'), 'jor-anx-sim', function () { anxDesfazer(item.id); });
      if (d.fase === 'desfazendo') { vb.disabled = true; vb.insertBefore(el('i'), vb.firstChild); vb.classList.add('andando'); }
      vb.setAttribute('aria-label', anxTx('voltar_lista') + ': ' + nome);
      var jq = el('div', 'jor-anx-qb'); jq.appendChild(vb); tp.appendChild(jq);
    } else if (d && (d.fase === 'lendo' || (d.retomar && !d.fase))) {
      tp.appendChild(andamento(anxTx(d.tipo === 'compra' ? 'compra_lendo' : 'caixa_lendo')));
    } else if (d && d.tipo === 'compra' && d.fase === 'desfazendo') {
      tp.appendChild(andamento(anxTx('compra_lendo')));
    } else if (d && d.tipo === 'compra') {
      var ce = el('p', 'jor-anx-mot', d.erro || ''); ce.setAttribute('role', 'alert'); tp.appendChild(ce);
      var cb2 = el('div', 'jor-anx-qb');
      cb2.appendChild(btn(anxTx(d.desfazer ? 'tirar_do_caixa' : 'tentar_de_novo'), '', function () { if (d.desfazer) anxDesfazer(item.id); else anxIrCompra(item.id); }));
      cb2.appendChild(btn(anxTx('botao_outro'), 'jor-btn-link jor-anx-outro', escolherOutro));
      Array.prototype.forEach.call(cb2.children, function (x) { x.disabled = movendo; });
      tp.appendChild(cb2);
    } else if (anxPerguntaAberta(item)) {
      tp.appendChild(el('p', 'jor-anx-q', anxPergunta(item.slot, ops, ctx.passos)));
      var qb = el('div', 'jor-anx-qb');
      var sim = btn(anxTx('botao_sim'), 'jor-anx-sim', function () {
        if (item.slot === 'caixa') { anxIrCaixa(item.id); return; }
        if (item.slot === 'compra') { anxIrCompra(item.id); return; }
        anxMuda(item.id, function () { return { ok: true }; }); anxRedesenha();
        var lv = document.querySelector('[data-anx="' + String(item.id) + '"] .jor-anx-sim'); if (lv) lv.focus({ preventScroll: true });
      });
      sim.setAttribute('aria-label', anxTx('botao_sim') + ': ' + nome);
      // Documento: o Sim já vem marcado (é o que conta no lote), com o check. Caixa e compra: o Sim é a ação, sem check.
      if (!anxEhDestino(item.slot)) {
        var marcado = !anxAguarda(item);   // só a certeza alta vem marcada; média e baixa esperam o toque
        sim.setAttribute('aria-pressed', marcado ? 'true' : 'false');
        if (marcado) { sim.insertBefore(icone('ok'), sim.firstChild); sim.classList.add('on'); }
      }
      var outro = btn(anxTx('botao_outro'), 'jor-btn-link jor-anx-outro', escolherOutro);
      outro.setAttribute('aria-label', anxTx('botao_outro') + ': ' + nome);
      sim.disabled = movendo; outro.disabled = movendo;
      add(qb, sim, outro); tp.appendChild(qb);
    } else if (item.ok && item.slot && !anxEhDestino(item.slot) && !item.escolher) {
      var vai = el('p', 'jor-anx-vai'); vai.appendChild(icone('ok')); vai.appendChild(document.createTextNode(anxPergunta(item.slot, ops, ctx.passos, true)));
      tp.appendChild(vai);
      var tr = btn(anxTx('botao_outro'), 'jor-btn-link jor-anx-outro', escolherOutro); tr.disabled = movendo; tr.setAttribute('aria-label', anxTx('botao_outro') + ': ' + nome);
      tp.appendChild(tr);
    } else {
      var lb = el('label', '', anxTx('rotulo_tipo')); lb.setAttribute('for', idSel); tp.appendChild(lb);
      var sel = el('select', 'jor-sel'); sel.id = idSel; sel.name = 'anx-tipo'; sel.setAttribute('autocomplete', 'off');
      sel.setAttribute('aria-label', anxTx('rotulo_tipo') + ': ' + nome);
      var vazio = el('option', '', anxTx('escolha_tipo')); vazio.value = ''; sel.appendChild(vazio);
      anxGrupos(ops, ctx.passos).forEach(function (g) {
        var og = el('optgroup'); og.label = g.rotulo;
        g.opcoes.forEach(function (o) { var op = el('option', '', o.rotulo); op.value = o.chave; og.appendChild(op); });
        sel.appendChild(og);
      });
      sel.value = item.slot || '';
      sel.disabled = movendo;
      // No celular o rótulo longo do servidor não cabe numa linha: a caixa visível quebra a altura e o select nativo, por cima, recebe o toque.
      var sw = el('div', 'jor-anx-sw' + (sel.disabled ? ' off' : ''));
      var opSel = sel.options[sel.selectedIndex];
      var opTxt = opSel && opSel.value ? (anxEhDestino(opSel.value) ? anxTx(opSel.value === 'caixa' ? 'grupo_caixa' : 'grupo_compra') + ': ' + minus(opSel.textContent) : opSel.textContent) : anxTx('escolha_tipo');
      var sv = el('span', 'jor-anx-sv', opTxt); sv.setAttribute('aria-hidden', 'true');
      sel.addEventListener('change', function () {
        anxMuda(item.id, function (i) { return { slot: sel.value, mexeu: true, ok: !!sel.value && !anxEhDestino(sel.value), erroLinha: '', recusa: sel.value === i.slot ? i.recusa : null, trocar: sel.value === i.slot ? i.trocar : false }; });
        if (a.aviso && a.aviso.tipo === 'ok') a.aviso = null;
        anxRedesenha();
        var ns = document.getElementById(idSel); if (ns) ns.focus({ preventScroll: true });
      });
      sw.appendChild(sel); sw.appendChild(sv); tp.appendChild(sw);
      if (anxSemValorDestino(item, ctx.slots)) tp.appendChild(el('p', 'jor-anx-mot', anxTx('sem_valor_destino')));
      else if (!item.slot && item.sug && !item.sug.slot) tp.appendChild(el('p', 'jor-anx-mot', anxMotivoSug(item.sug.motivo)));
      if (item.erroLinha) { var el2 = el('p', 'jor-anx-mot', item.erroLinha); el2.setAttribute('role', 'alert'); tp.appendChild(el2); }
      // Caixa ou compra escolhidos à mão: o próprio botão, porque não vão no lote.
      if (anxEhDestino(item.slot)) {
        var ir = btn(anxTx(item.slot === 'caixa' ? 'ir_caixa' : 'ir_compra'), 'jor-anx-sim jor-anx-ir', function () { if (item.slot === 'caixa') anxIrCaixa(item.id); else anxIrCompra(item.id); });
        ir.disabled = movendo; tp.appendChild(ir);
      }
    }
    // Eletroposto: "Outros documentos" pede o nome. O texto vive no item (`rotuloLivre`) e muda o botão de confirmar no lugar, sem redesenhar (o foco fica no campo).
    if (tp && O.anxLinha === 'eletroposto' && item.slot === 'outros' && !item.dest) {
      var idNm = 'jor-anx-n-' + sid;
      var wn = el('div', 'jor-anx-cxw jor-anx-nome' + (String(item.rotuloLivre || '').trim() ? '' : ' falta'));
      var lbn = el('label', 'jor-anx-cxc', anxTx('nome_rotulo')); lbn.setAttribute('for', idNm);
      var inn = el('input', 'jor-in'); inn.type = 'text'; inn.id = idNm; inn.name = 'anx-nome'; inn.maxLength = 60; inn.autocomplete = 'off';
      inn.placeholder = anxTx('nome_dica'); inn.value = item.rotuloLivre || ''; inn.disabled = movendo;
      inn.setAttribute('aria-label', anxTx('nome_rotulo') + ' ' + nome);
      inn.addEventListener('input', function () {
        var cur = anxItem(item.id); if (cur) cur.rotuloLivre = inn.value;
        wn.classList.toggle('falta', !inn.value.trim());
        anxSincBotao();
      });
      add(wn, lbn, inn); tp.appendChild(wn);
    }
    if (tp) li.appendChild(tp);
    if (quadro) li.appendChild(anxQuadroCaixa(item, ctx, nome));
    // A recusa do último envio, com a opção de substituir quando o lugar já está ocupado.
    if (item.recusa) {
      var rz = anxRecusa(item.recusa, item, ctx.podeTrocar, ctx.rotulos);
      var rb = el('div', 'jor-anx-rec');
      var rt = el('p', '', rz.txt); rt.setAttribute('role', 'alert'); rb.appendChild(rt);
      if (rz.substituir) {
        var idCk = 'jor-anx-t-' + String(item.id).replace(/[^\w-]/g, '');
        var ck = el('label', 'jor-anx-tr'); ck.setAttribute('for', idCk);
        var cb = el('input'); cb.type = 'checkbox'; cb.id = idCk; cb.checked = !!item.trocar; cb.disabled = a.fase === 'movendo';
        cb.setAttribute('aria-describedby', idCk + '-a');
        cb.addEventListener('change', function () {
          a.itens = a.itens.map(function (i) { return String(i.id) === String(item.id) ? Object.assign({}, i, { trocar: cb.checked }) : i; });
          anxRedesenha();
          var nc = document.getElementById(idCk); if (nc) nc.focus({ preventScroll: true });
        });
        ck.appendChild(cb); ck.appendChild(el('span', '', anxTx('substituir')));
        rb.appendChild(ck);
        var aj = el('p', 'jor-anx-traj', anxTx('substituir_ajuda')); aj.id = idCk + '-a'; rb.appendChild(aj);
      }
      li.appendChild(rb);
    }
    var dep = btn(anxTx('remover_lista'), 'jor-btn-link jor-anx-dep', function () {
      a.deixados[String(item.id)] = 1;
      a.itens = a.itens.filter(function (i) { return String(i.id) !== String(item.id); });
      if (a.aviso && a.aviso.tipo === 'ok') a.aviso = null;
      anxRedesenha();
      var prox = document.querySelector('.jor-anx-i select, .jor-anx-esc'); if (prox) prox.focus({ preventScroll: true });
    });
    dep.setAttribute('aria-label', anxTx('remover_lista') + ': ' + nome);
    dep.disabled = a.fase === 'movendo';
    li.appendChild(dep);
    return li;
  }

  /** Os passos da página (para agrupar o seletor e dizer a etapa na pergunta). */
  function anxPassos() { if (O.anxLinha === 'eletroposto') return []; try { return O.dados ? modelo(O.dados).lista.map(function (p) { return { id: p.id, num: p.num, titulo: p.titulo }; }) : []; } catch (e) { return []; } }
  /** O bloco "Anexar arquivos" no topo da página do cliente, em todas as abas: fechado é compacto (título, botão, arrastar e o selo); aberto mostra a lista. */
  function blocoAnexador() {
    var a = anxEst();
    var box = el('section', 'jor-anx jor-anx-topo'); box.setAttribute('aria-labelledby', 'jor-anx-t');
    var esperou = false;
    function pinta() {
      var st = quadroDoCard();
      if (st && st.docs && !st.carregando && !a.fase) anxSincroniza();
      if ((!st || st.carregando || !st.docs) && !esperou) { esperou = true; quadroPronto(box).then(function (s) { if (s && box.isConnected) { anxSincroniza(); pinta(); anxPedirSugestoes(); } }); }
      a.itens = anxNormaliza(a.itens, anxSlots());
      anxSoltarUrls(a, false);
      var nLista = a.itens.length;
      var temLista = nLista > 0 && (!!a.aberto || !!a.fase);
      box.className = 'jor-anx jor-anx-topo' + (temLista ? ' tem-lista' : '') + (box.classList.contains('sobre') ? ' sobre' : '');
      box.replaceChildren();
      // Fechado é uma linha: título, a pílula do que espera e o Escolher. A ajuda só aparece sem nada pendente (no computador).
      var cab = el('div', 'jor-anx-cab');
      var tx = el('div', 'jor-anx-tx');
      // No celular estreito o título fica "Anexar" (o resto só para o leitor de tela), para a linha caber em 44 px.
      var tt = el('h2', 'jor-anx-t'); tt.id = 'jor-anx-t';
      var tp1 = anxTx('topo_titulo').split(' '); tt.appendChild(document.createTextNode(tp1[0]));
      if (tp1.length > 1) tt.appendChild(el('span', 'jor-anx-t2', ' ' + tp1.slice(1).join(' ')));
      tx.appendChild(tt);
      if (!nLista) tx.appendChild(el('p', 'jor-anx-aj', anxTx('topo_ajuda')));
      cab.appendChild(tx);
      var solta = el('div', 'jor-anx-solta'); solta.setAttribute('aria-hidden', 'true'); solta.appendChild(el('span', '', anxTx('arrastar')));
      cab.appendChild(solta);
      // A pílula: "3 para conferir" na tela, "3 arquivos para conferir" para o leitor de tela. Abre e fecha a lista logo abaixo.
      if (nLista) {
        var selo = btn('', 'jor-anx-selo', function () { a.aberto = !temLista; anxRedesenha(); var s2 = box.querySelector('.jor-anx-selo'); if (s2) s2.focus({ preventScroll: true }); });
        selo.appendChild(document.createTextNode(String(nLista)));
        selo.appendChild(el('span', 'jor-anx-vh', ' ' + anxTx(nLista === 1 ? 'selo_um' : 'selo_varios')));
        selo.appendChild(document.createTextNode(' ' + anxTx('selo_fim')));
        selo.setAttribute('aria-expanded', temLista ? 'true' : 'false'); selo.setAttribute('aria-controls', 'jor-anx-lista');
        selo.appendChild(icone('baixo'));
        cab.appendChild(selo);
      }
      // Escolher: um <button> que abre o seletor do aparelho, com vários arquivos. Com outra fase rodando, o que for escolhido entra na fila.
      var inp = el('input'); inp.type = 'file'; inp.accept = O.anxLinha === 'eletroposto' ? ANX_ACEITA_EP : ANX_ACEITA; inp.multiple = true; inp.hidden = true; inp.tabIndex = -1; inp.setAttribute('aria-hidden', 'true');
      inp.addEventListener('change', function () { var arqs = Array.prototype.slice.call(inp.files || []); inp.value = ''; if (arqs.length) anxEnviar(arqs); });
      var esc = btn(anxTx('escolher_curto'), 'jor-anx-esc', function () { inp.click(); });
      esc.insertBefore(icone('mais'), esc.firstChild);
      esc.appendChild(el('span', 'jor-anx-vh', ' ' + anxTx('selo_varios')));
      add(cab, esc, inp);
      box.appendChild(cab);
      // Andamento (e a fila, para nada sumir em silêncio).
      if (a.fase) {
        var stx = el('div', 'jor-anx-st'); stx.setAttribute('role', 'status'); stx.setAttribute('aria-live', 'polite');
        var ln = el('span'); ln.appendChild(el('i'));
        ln.appendChild(document.createTextNode(a.fase === 'enviando' ? anxTx('enviando', { n: a.i || 1, total: a.n }) : a.fase === 'sugerindo' ? anxTx('sugerindo') : anxTx('movendo')));
        stx.appendChild(ln);
        if (a.fase === 'enviando' && a.n > 1) { var br = el('span', 'jor-anx-barra'); var bb = el('b'); bb.style.width = Math.round(100 * Math.max(0, (a.i || 1) - 1) / a.n) + '%'; br.appendChild(bb); stx.appendChild(br); }
        if (a.fila.length) stx.appendChild(el('span', 'jor-anx-fila', anxTx('na_fila', { n: a.fila.length })));
        box.appendChild(stx);
      }
      // O formato que não entra: uma frase por arquivo.
      if (a.recusas.length && a.fase !== 'enviando') {
        var rcz = el('div', 'jor-aviso jor-anx-fal'); rcz.setAttribute('role', 'alert');
        a.recusas.slice(0, 8).forEach(function (t) { rcz.appendChild(el('p', '', t)); });
        box.appendChild(rcz);
      }
      // O que não subiu: o nome (só na memória da tela) e o porquê.
      if (a.falhas.length && a.fase !== 'enviando') {
        var fl = el('div', 'jor-aviso jor-anx-fal'); fl.setAttribute('role', 'alert');
        fl.appendChild(el('p', '', anxTx('falha_envio', { n: a.falhas.length })));
        var ul = el('ul'); a.falhas.slice(0, 8).forEach(function (f) { ul.appendChild(el('li', '', (f.nome ? f.nome + ': ' : '') + f.msg)); }); fl.appendChild(ul);
        box.appendChild(fl);
      }
      // O resultado do último lote.
      if (a.aviso) {
        var av = el('p', 'jor-anx-av ' + (a.aviso.tipo === 'ok' ? 'ok' : a.aviso.tipo === 'parcial' ? 'parcial' : 'falha'), a.aviso.txt);
        av.setAttribute('role', a.aviso.tipo === 'ok' ? 'status' : 'alert'); box.appendChild(av);
      }
      // A lista de conferência.
      if (temLista) {
        var algumNovo = a.itens.some(function (i) { return !!a.novos[String(i.id)]; });
        var lh = el('div', 'jor-anx-lh');
        lh.appendChild(el('p', 'jor-anx-aj', algumNovo ? anxTx('lista_ajuda') : anxTx('esperando_ajuda')));
        box.appendChild(lh);
        var ol = el('ul', 'jor-anx-l'); ol.id = 'jor-anx-lista'; ol.setAttribute('aria-label', nLista === 1 ? anxTx('topo_contagem_1') : anxTx('topo_contagem', { n: nLista }));
        var ctx = { a: a, slots: anxSlots(), rotulos: anxRotulos(), podeTrocar: !st || !st.docs || st.docs.pode !== false, num: anxNumeros(a.itens), passos: anxPassos() };
        a.itens.forEach(function (it, k) { ol.appendChild(anxLinha(it, k, ctx)); });
        box.appendChild(ol);
        // A barra do confirmar: no celular fica presa embaixo, sempre à vista. Faltando tipo, o toque leva ao primeiro campo vazio.
        var pe = el('div', 'jor-anx-pe');
        var bt = anxBotao(a.itens, a.fase, { n: a.i || 1, total: a.n });
        if (bt.oculto) pe.hidden = true;
        var calmo = a.itens.some(function (x) { return x.dest && x.dest.tipo === 'caixa' && ['quadro', 'enviando', 'concluir', 'ja_no_caixa'].indexOf(x.dest.fase) >= 0; });
        if (calmo) pe.classList.add('calmo');
        var conf = btn(bt.txt, (calmo ? '' : 'jor-btn-pri ') + 'jor-anx-ok' + (bt.andamento ? ' andamento' : bt.off ? ' off' : ''), function () {
          // O estado do botão é lido de novo no toque: o nome digitado em "Outros" muda o botão sem redesenhar a lista.
          var ag = anxBotao(anxEst().itens, anxEst().fase, { n: anxEst().i || 1, total: anxEst().n });
          if (ag.ir) {
            var vz = box.querySelector(ag.ir);
            if (vz) { vz.scrollIntoView({ block: 'center', behavior: 'smooth' }); vz.focus({ preventScroll: true }); }
            return;
          }
          if (!ag.off) anxConfirmar();
        });
        if (bt.andamento) conf.insertBefore(el('i'), conf.firstChild);
        if (bt.off) conf.setAttribute('aria-disabled', 'true');
        if (bt.andamento || (bt.off && !bt.ir)) conf.disabled = true;
        pe.appendChild(conf);
        box.appendChild(pe);
      } else if (a.usou && !nLista && !a.fase && !a.aviso) box.appendChild(el('p', 'jor-nota', anxTx('vazio')));
      var nDeix = Object.keys(a.deixados).length;
      if (nDeix && a.fase !== 'movendo' && (temLista || !nLista)) {
        box.appendChild(btn(anxTx('deixados', { n: nDeix }), 'jor-btn-link jor-anx-volta', function () { a.deixados = {}; a.aberto = true; anxSincroniza(true); anxRedesenha(); }));
      }
      // O caixa que ficou pela metade numa visita anterior volta direto ao quadro (uma vez por visita, um por vez).
      if (temLista && !a.fase) {
        var rt = a.itens.filter(function (x) { return x.dest && x.dest.retomar && !x.dest.fase && !a.retomados[String(x.id)]; })[0];
        if (rt) { a.retomados[String(rt.id)] = 1; setTimeout(function () { anxIrCaixa(rt.id); }, 0); }
      }
    }
    // Arrastar e soltar (computador): o bloco inteiro recebe. Com outra fase rodando, os arquivos entram na fila.
    var dentro = 0;
    function temArquivo(e) { return !!(e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0); }
    box.addEventListener('dragenter', function (e) { if (!temArquivo(e)) return; e.preventDefault(); dentro++; box.classList.add('sobre'); });
    box.addEventListener('dragover', function (e) { if (!temArquivo(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    box.addEventListener('dragleave', function () { dentro = Math.max(0, dentro - 1); if (!dentro) box.classList.remove('sobre'); });
    box.addEventListener('drop', function (e) {
      if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
      e.preventDefault(); dentro = 0; box.classList.remove('sobre');
      anxEnviar(Array.prototype.slice.call(e.dataTransfer.files));
    });
    O.anxPinta = function () { if (box.isConnected) pinta(); };
    pinta();
    if (!a.fase) setTimeout(function () { if (box.isConnected) anxPedirSugestoes(); }, 0);
    return box;
  }
  /** Uma linha de documento sem pedido: nome, situação e o anexo. `opcional`: sem arquivo diz "Opcional" em vez de "Falta". */
  function linhaSlot(d, slot, rot, opcional) {
    var tem = temSlot(d, slot);
    var row = el('div', 'jor-doc jor-dl' + (tem ? ' tem' : ''));
    if (!tem) marcaFalta(row, opcional ? 'op' : 'ob');
    var info = el('div', 'jor-dl-info'); info.appendChild(el('span', 'jor-doc-nome', rot));
    var est = el('div', 'jor-doc-est'); est.appendChild(el('span', 'st ' + (tem ? 'st-ok' : opcional ? 'st-opc' : 'st-falta'), tem ? 'Recebido' : opcional ? 'Opcional' : 'Falta')); info.appendChild(est);
    row.appendChild(info);
    row.appendChild(anexoDoSlot(slot, rot, tem, { umBotao: true }));
    if (O.lendo && O.lendo.slot === slot && O.lendo.card === String(O.card)) {
      var ld = el('p', 'jor-lendo'); ld.setAttribute('role', 'status'); ld.appendChild(el('i')); ld.appendChild(document.createTextNode('Lendo o documento…')); row.appendChild(ld);
    }
    return row;
  }

  // ── Kit, formas de pagamento e a célula de leitura (Resumo e passo 2) ───────────────────────────────
  function txtKit(x) {
    if (x === null || x === undefined || x === '') return '';
    if (typeof x === 'object') { var q = x.quantidade || x.qtd || ''; var m = [x.marca, x.modelo, x.potencia_w ? x.potencia_w + ' W' : ''].filter(Boolean).join(' '); return [q ? q + ' x' : '', m].filter(Boolean).join(' '); }
    return String(x);
  }
  var FORMAS_ROT = { pix: 'Pix', ted: 'TED', boleto: 'Boleto', cartao: 'Cartão', financiamento: 'Financiamento', dinheiro: 'Dinheiro' };
  var KITS = [['placas', 'Placas', 'Ex.: 14 x Canadian 590 W'], ['inversor', 'Inversor', 'Ex.: 1 x Growatt 10K']];
  /** Uma célula de leitura: rótulo (com o tique quando confirmado) e o valor. */
  function celula(rot, v, ok, larga) {
    var c = el('div', 'jor-rc' + (larga ? ' larga' : ''));
    var r = el('div', 'jor-rc-rot', rot); if (ok) { r.appendChild(icone('ok')); r.appendChild(srTxt('confirmado')); } c.appendChild(r);
    c.appendChild(typeof v === 'string' ? el('div', 'jor-rc-v', v) : v);
    return c;
  }
  // ── Passo 1: a proposta ligada e o cartão de conferir o cliente (antes no passo 2 "Contrato e procuração") ───────────────
  function abrirLigacoes() { irResumo('jor-s-ligacoes'); }
  function ligarProposta(d, et, c) {
    if (d.proposta) return;
    c.appendChild(el('p', 'jor-aviso', 'Esta venda ainda não tem a proposta aceita ligada.'));
    if (d.pode.ligar_proposta && d.propostas_candidatas && d.propostas_candidatas.length) {
      d.propostas_candidatas.forEach(function (p) {
        var l = el('div', 'jor-email-lin'); l.style.marginTop = '8px';
        l.appendChild(el('span', '', p.codigo + ' · ' + p.cliente + (p.kwp ? ' · ' + String(p.kwp).replace('.', ',') + ' kWp' : '') + (p.data ? ' · ' + ddmm(p.data) : '')));
        var bl = btn('Ligar', '', function () {
          bl.disabled = true;
          api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + '/proposta', 'POST', { codigo: p.codigo }).then(function (r) {
            if (r.status === 200 && r.json.ok !== false) carregarObra(); else { bl.disabled = false; toast(msgDe(r, 'Não consegui ligar agora.')); }
          });
        });
        bl.setAttribute('aria-label', 'Ligar a proposta ' + p.codigo); l.appendChild(bl); c.appendChild(l);
      });
    } else if (!et.concluida_em) c.appendChild(btn('Ligar a proposta no Resumo', '', abrirLigacoes));
  }
  /** Uma linha de conferência: rótulo, valor (ou "Falta") e o tique de confirmado. */
  function linhaConf(rot, valor, ok, falta, nivel) {
    var r = el('div', 'jor-rc');
    var rr = el('div', 'jor-rc-rot', rot); if (ok) { rr.appendChild(icone('ok')); rr.appendChild(srTxt('confirmado')); } r.appendChild(rr);
    if (valor && typeof valor !== 'string') r.appendChild(valor);
    else r.appendChild(el('div', 'jor-rc-v' + (valor ? '' : ' vazio' + (nivel === 'ob' ? ' fo' : nivel === 'op' ? ' fp' : '')), valor || falta || 'Falta preencher'));
    return r;
  }
  /** O cartão de conferir fica contornado enquanto tem dado a confirmar ou a preencher que a api exige; amarelo quando só falta o que não trava. */
  function marcaConf(g, d, chaves, temValor) {
    var ob = false, op = false;
    chaves.forEach(function (k) {
      var ex = exigido(k);
      if (!temValor(k)) { if (ex) ob = true; else op = true; }
      else if (ex && !conf(d, k) && !itemOk(d, k)) ob = true;
    });
    marcaFalta(g, ob ? 'ob' : op ? 'op' : '');
  }
  var ROT_CURTO = { nome: 'Nome', cpf: 'CPF', telefone: 'Telefone', email: 'E-mail', endereco: 'Endereço', endereco_usina: 'Usina' };
  function cartaoConfCliente(d, et, semTitulo) {
    var box = el('div', 'jor-conf-c');
    if (!semTitulo) box.appendChild(el('div', 'jor-conf-ct', 'Cliente'));
    var g = el('div', 'jor-resumo uma'); var carregando = false;
    ficha().forEach(function (cfg) {
      var v = lerCampos(d, cfg); if (v === null) carregando = true;
      var tem = v !== null && cheio(cfg, v);
      g.appendChild(linhaConf(ROT_CURTO[cfg.chave] || cfg.rot, tem ? mostra(cfg, v) : (v === null ? 'Carregando…' : ''), !cfg.semConfirmar && tem && !!conf(d, cfg.chave), '', exigido(cfg.chave) ? 'ob' : 'op'));
    });
    if (!carregando) marcaConf(g, d, ficha().map(function (x) { return x.chave; }), function (k) { var x = k === 'cpf' ? CPF_CFG : cfgCliente(k); var v = lerCampos(d, x); return !!(v && cheio(x, v)); });
    if (carregando) quadroPronto(box).then(function (st) { if (st && st.cad && box.isConnected) desenharObra(); });
    box.appendChild(g);
    var lc = linhaConfirmar(d, et, {
      sec: 'cliente', titulo: 'Dados do cliente', compacto: true, chaves: CAMPOS_CLIENTE.map(function (x) { return x.chave; }), rotulo: 'Confirmar dados do cliente', aria: 'Confirmar dados do cliente',
      temValor: function (k) { var x = cfgCliente(k); var v = lerCampos(d, x); return !!(v && cheio(x, v)); },
      rotDe: function (k) { return cfgCliente(k).rot.replace(' do cliente', '').toLowerCase(); },
    });
    lc.querySelector('.jor-din-acoes').appendChild(btn('Editar no Resumo', 'jor-btn-link', function () { irResumo('jor-s-cliente'); }));
    box.appendChild(lc);
    return box;
  }
  // ── Passo 1, bloco A: a venda fechada (04/12/2026) ─────────────────────────────────────────────────────────
  // O que foi vendido de verdade: o kit (placas e inversor), o valor, o pagamento e o prazo. A proposta é o ponto de partida; o que a conversa mudou
  // se edita aqui (PUT /venda com `kit`) e vale no contrato. Item editado ganha o selo e a linha discreta "Na proposta: ...".
  /** O kit da proposta, pelos campos da ficha que vieram dela (`fonte` ou `alt` = proposta). Cada item null quando a ficha não diz. */
  function kitDaProposta(d) {
    if (d && d.kit_proposta) return { placas: lerKitTxt(d.kit_proposta.placas, 'placas'), inversor: lerKitTxt(d.kit_proposta.inversor, 'inversor') };
    var c = (O.ficha && O.ficha.campos) || {};
    function prop(k) { var x = c[k]; if (!x) return null; if (x.fonte === 'proposta') return x.valor; if (x.alt && x.alt.fonte === 'proposta') return x.alt.valor; return null; }
    var mp = prop('sistema.modulo_modelo'); var mi = prop('sistema.inversor_modelo');
    return {
      placas: mp ? { qtd: Number(prop('sistema.modulos_qtd')) || null, modelo: String(mp), potencia_w: Number(prop('sistema.modulo_w')) || null } : null,
      inversor: mi ? { qtd: Number(prop('sistema.inversores_qtd')) || null, modelo: String(mi) } : null,
    };
  }
  /** "10 × Jinko Tiger 550 W" a partir do item estruturado (a potência só entra se o modelo ainda não a traz, como no servidor). */
  function txtItemKit(x, ch) {
    if (!x || !x.modelo) return '';
    return (x.qtd ? x.qtd + ' × ' : '') + x.modelo + (ch === 'placas' && x.potencia_w && !/\d\s*w/i.test(x.modelo) ? ' ' + x.potencia_w + ' W' : '');
  }
  /** O texto do kit (como a api manda em `kit_vendido`) de volta em quantidade, modelo e potência. */
  function lerKitTxt(t, ch) {
    t = String(t || '').trim(); if (!t) return null;
    var m = /^(\d+)\s*[×x]\s*(.+)$/i.exec(t); var r = m ? { qtd: Number(m[1]), modelo: m[2].trim() } : { qtd: null, modelo: t };
    if (ch === 'placas') { var w = /^(.*\S)\s+(\d{2,4})\s*W$/i.exec(r.modelo); if (w) { r.modelo = w[1]; r.potencia_w = Number(w[2]); } }
    return r;
  }
  /** O item como está valendo agora, para abrir o formulário: o editado, senão o da proposta, senão o texto. */
  function kitAtual(d, ch) {
    var vk = d.venda && d.venda.kit && d.venda.kit[ch]; if (vk) return vk;
    var kv = d.kit_vendido || {};
    if ((kv.faltando || []).indexOf(ch) >= 0) return null;
    if ((kv.manual || []).indexOf(ch) < 0) { var kp = kitDaProposta(d)[ch]; if (kp && kp.qtd) return kp; }
    return lerKitTxt(kv[ch], ch);
  }
  var KIT_ROT = { placas: 'Placas', inversor: 'Inversor' };
  /** As chaves da venda que a api pede confirmação (o kit só quando a api manda `kit_vendido`; valor e pagamento só para quem vê o valor). */
  function chavesDaVenda(d) { return (d.kit_vendido ? ['placas', 'inversor'] : []).concat(vendaDe(d).vede ? ['valor', 'pagamento'] : []); }
  /** Abre a venda fechada no passo 1 (o Resumo manda para cá: a venda se edita num lugar só). */
  function abrirVendaFechada(edita) {
    O.vendaEdita = !!edita && !!(O.dados && O.dados.pode && O.dados.pode.editar_venda);
    (O.abertos || (O.abertos = {})).venda = true;
    irAba('p1', false); setTimeout(function () { irPara('jor-s-vendafechada'); }, 0);
  }

  /** O formulário do kit vendido (dentro do formulário da venda). `patch()` monta o `kit` do PUT só com o que mudou; `erroPot(msg)` marca a potência. */
  function editorKit(d) {
    var kv = d.kit_vendido || {}; var ed = kv.editado || []; var prop = kitDaProposta(d);
    var box = el('div', 'jor-kit-ed'); var ctl = {};
    ['placas', 'inversor'].forEach(function (ch) {
      var rot = KIT_ROT[ch]; var base = kitAtual(d, ch) || {};
      var it = el('div', 'jor-kit-it');
      var t = el('div', 'jor-kit-t'); t.appendChild(el('span', '', rot)); if (ed.indexOf(ch) >= 0) t.appendChild(etq('Editado', 'auto')); it.appendChild(t);
      var g = el('div', 'jor-kit-cps' + (ch === 'placas' ? ' tres' : ''));
      function campo(nome, rotulo, max, num, val, ex) {
        var i = el('input', 'jor-in'); i.type = 'text'; i.name = 'kit-' + ch + '-' + nome; i.autocomplete = 'off'; i.maxLength = max;
        if (num) { i.inputMode = 'numeric'; i.setAttribute('pattern', '[0-9]*'); }
        i.value = val ? String(val) : ''; if (ex) i.placeholder = ex; i.setAttribute('aria-label', rot + ': ' + rotulo.toLowerCase());
        return i;
      }
      var q = campo('qtd', 'Quantidade', 4, true, base.qtd, '');
      var mo = campo('modelo', 'Modelo', 120, false, base.modelo, ch === 'placas' ? 'Ex.: Jinko Tiger Neo' : 'Ex.: Growatt MIN 10000TL-X');
      var cq = campoRot('Quantidade', q); cq.classList.add('q'); var cm = campoRot('Modelo', mo); cm.classList.add('m');
      add(g, cq, cm);
      var pot = null; var potMsg = null;
      if (ch === 'placas') {
        pot = campo('potencia', 'Potência de cada placa em watts', 4, true, base.potencia_w, 'Ex.: 550');
        var cp = campoRot('Potência (W)', pot); cp.classList.add('p'); g.appendChild(cp);
        potMsg = el('p', 'jor-kit-msg'); potMsg.id = 'jor-kit-pot-msg'; potMsg.setAttribute('role', 'status'); pot.setAttribute('aria-describedby', potMsg.id);
        // Trocou o modelo: a potência de antes não vale para o modelo novo. O campo esvazia e pede a nova.
        mo.addEventListener('input', function () {
          var novo = mo.value.trim() !== String(base.modelo || '').trim();
          if (novo && base.potencia_w && pot.value === String(base.potencia_w)) pot.value = '';
          potMsg.className = 'jor-kit-msg';
          potMsg.textContent = novo && !pot.value.trim() ? 'Modelo novo: informe a potência de cada placa.' : '';
          marcaFalta(pot, novo && !pot.value.trim() ? 'op' : '');
        });
        pot.addEventListener('input', function () { if (pot.value.trim()) { potMsg.textContent = ''; marcaFalta(pot, ''); } });
      }
      it.appendChild(g); if (potMsg) it.appendChild(potMsg);
      var msg = potMsg; if (!msg) { msg = el('p', 'jor-kit-msg'); msg.id = 'jor-kit-' + ch + '-msg'; msg.setAttribute('role', 'status'); it.appendChild(msg); }
      var c = { q: q, mo: mo, pot: pot, potMsg: potMsg, msg: msg, base: base, voltar: false, ed: ed.indexOf(ch) >= 0 };
      // Editado: a proposta aparece embaixo e dá para voltar a ela (o PUT manda `null` neste item).
      var pt = txtItemKit(prop[ch], ch);
      if (ed.indexOf(ch) >= 0) {
        var vl = el('div', 'jor-kit-volta');
        var nt = el('span', '', pt ? 'Na proposta: ' + pt : 'O item da proposta volta a valer.'); vl.appendChild(nt);
        var bv = btn('Voltar ao da proposta', 'jor-btn-link', function () {
          c.voltar = !c.voltar;
          [q, mo, pot].forEach(function (x) { if (x) x.disabled = c.voltar; });
          bv.textContent = c.voltar ? 'Manter o editado' : 'Voltar ao da proposta';
          nt.textContent = c.voltar ? 'Ao salvar, volta a valer o da proposta' + (pt ? ': ' + pt : '') + '.' : (pt ? 'Na proposta: ' + pt : 'O item da proposta volta a valer.');
        });
        bv.setAttribute('aria-label', 'Voltar ' + (ch === 'placas' ? 'as placas' : 'o inversor') + ' ao da proposta');
        vl.appendChild(bv); it.appendChild(vl);
      }
      ctl[ch] = c; box.appendChild(it);
    });
    var ultimo = null;
    function patch() {
      var out = {}; var tem = false; ultimo = null;
      for (var i = 0; i < 2; i++) {
        var ch = i ? 'inversor' : 'placas'; var c = ctl[ch]; var b = c.base;
        if (c.voltar) { out[ch] = null; tem = true; continue; }
        var qv = c.q.value.trim(); var mv = c.mo.value.trim(); var pv = c.pot ? c.pot.value.trim() : '';
        var igual = qv === String(b.qtd || '') && mv === String(b.modelo || '').trim() && (!c.pot || pv === String(b.potencia_w || ''));
        if (igual) continue;
        // Os três campos apagados: não vira "sem kit" calado. Editado volta à proposta pelo botão; o da proposta pede o que falta.
        if (!qv && !mv && !pv) {
          if (!b.qtd && !b.modelo) continue;
          marcaFalta(c.q, 'ob'); marcaFalta(c.mo, 'ob');
          return { erro: KIT_ROT[ch] + (c.ed ? ': para voltar ao da proposta, use Voltar ao da proposta.' : ': preencha a quantidade e o modelo.'), foco: c.q };
        }
        var qn = Number(qv);
        if (!/^\d+$/.test(qv) || qn < 1 || qn > 9999) { marcaFalta(c.q, 'ob'); return { erro: 'Quantidade ' + (ch === 'placas' ? 'de placas' : 'de inversores') + ': de 1 a 9999.', foco: c.q }; }
        if (!mv) { marcaFalta(c.mo, 'ob'); return { erro: 'Diga o modelo ' + (ch === 'placas' ? 'das placas.' : 'do inversor.'), foco: c.mo }; }
        var item = { qtd: qn, modelo: mv.slice(0, 120) };
        if (c.pot && pv) {
          var pn = Number(pv);
          if (!/^\d+$/.test(pv) || pn < 1 || pn > 2000) { marcaFalta(c.pot, 'ob'); return { erro: 'Potência de cada placa: de 1 a 2000 W.', foco: c.pot }; }
          item.potencia_w = pn;
        }
        out[ch] = item; tem = true;
      }
      ultimo = tem ? out : null;
      return { patch: ultimo };
    }
    function erroPot(msg) { var c = ctl.placas; if (!c || !c.pot) return false; c.potMsg.className = 'jor-kit-msg jor-erro'; c.potMsg.setAttribute('role', 'alert'); c.potMsg.textContent = msg; marcaFalta(c.pot, 'ob'); c.pot.focus(); return true; }
    /** O 400 da api com `campo` (potencia, qtd ou modelo): o recado vai para o campo certo. Sem `campo`, fica no pé do formulário. */
    function erroCampo(campo, msg) {
      if (campo === 'potencia') return erroPot(msg);
      if (campo !== 'qtd' && campo !== 'modelo') return false;
      var ch = ultimo && ultimo.inversor && !ultimo.placas ? 'inversor' : 'placas'; var c = ctl[ch];
      var f = campo === 'qtd' ? c.q : c.mo; marcaFalta(f, 'ob');
      c.msg.className = 'jor-kit-msg jor-erro'; c.msg.setAttribute('role', 'alert'); c.msg.textContent = msg; f.setAttribute('aria-describedby', c.msg.id); f.focus();
      return true;
    }
    return { no: box, patch: patch, erroPot: erroPot, erroCampo: erroCampo };
  }

  /** Uma linha da lista da venda fechada: rótulo (com o tique de confirmado), o valor e, embaixo, a diferença da proposta. */
  function linhaVf(rot, valor, ok, extra, falta) {
    var r = el('div', 'jor-vf-l');
    var dt = el('dt', '', rot); if (ok) { dt.appendChild(icone('ok')); dt.appendChild(srTxt('confirmado')); } r.appendChild(dt);
    var dd = el('dd');
    if (valor && typeof valor !== 'string') dd.appendChild(valor);
    else dd.appendChild(el('span', 'jor-vf-v' + (valor ? '' : ' vazio'), valor || falta || 'Falta'));
    (extra || []).forEach(function (x) { if (x) dd.appendChild(x); });
    r.appendChild(dd);
    return r;
  }
  function blocoVendaFechada(c, d, et) {
    var b = secao('Venda fechada', itensPorChave(et, CHAVES_P1.venda));
    b.id = 'jor-s-vendafechada'; b.tabIndex = -1;
    var V = vendaDe(d); var vv = V.vv; var kv = d.kit_vendido || null;
    var edita = !!d.pode.editar_venda && O.vendaEdita;
    if (d.pode.editar_venda && !edita) {
      var be = btn(vv ? 'Editar' : 'Preencher', 'jor-btn', function () { O.vendaEdita = true; desenharObra(); setTimeout(function () { var x = document.querySelector('#jor-s-vendafechada input'); if (x) x.focus(); }, 0); });
      be.setAttribute('aria-label', (vv ? 'Editar' : 'Preencher') + ' a venda: kit, valor, pagamento e prazo'); b.firstChild.appendChild(be);
    }
    b.appendChild(el('p', 'jor-vf-sub', 'O que foi vendido de verdade. É isto que vai no contrato.'));
    ligarProposta(d, et, b);
    if (edita) {
      var fx = el('div', 'jor-venda-form jor-vf-form');
      formVenda(fx, d, function () { O.vendaEdita = false; carregarObra(); }, et, { kit: !!kv, cancelar: function () { O.vendaEdita = false; desenharObra(); } });
      b.appendChild(fx); c.appendChild(b); return;
    }
    var card = el('div', 'jor-vf');
    if (d.proposta) {
      var kwp = kv && kv.kwp ? String(kv.kwp).replace('.', ',') + ' kWp' : '';
      var pkw = d.proposta.kwp ? String(d.proposta.kwp).replace('.', ',') + ' kWp' : '';
      var top = el('p', 'jor-vf-prop'); top.appendChild(el('span', '', 'Proposta ' + d.proposta.codigo));
      if (kwp) { top.appendChild(el('b', '', 'Sistema de ' + kwp)); if (pkw && pkw !== kwp) top.appendChild(el('span', 'jor-vf-dif', 'na proposta, ' + pkw)); }
      card.appendChild(top);
    }
    // O kit: placas e inversor, o vendido de verdade. Item editado: o selo e a proposta embaixo.
    var dl = el('dl', 'jor-vf-kit'); var prop = kitDaProposta(d); var kitIn = {};
    ['placas', 'inversor'].forEach(function (ch) {
      var falta = !!(kv && Array.isArray(kv.faltando) && kv.faltando.indexOf(ch) >= 0);
      var editado = !!(kv && (kv.editado || []).indexOf(ch) >= 0);
      if (kv && !d.pode.editar_venda && !semEquip(d) && (falta || O.edita['kit.' + ch])) {
        // Quem confirma mas não edita a venda: o campo de texto de antes (vai junto com o Confirmar, como `texto`).
        var lin = el('div', 'jor-vf-in');
        var inp = el('input', 'jor-in' + (falta ? ' jor-fx-ob' : '')); inp.type = 'text'; inp.maxLength = 120; inp.autocomplete = 'off'; inp.name = 'kit-' + ch; inp.placeholder = ch === 'placas' ? 'Ex.: 14 x Canadian 590 W' : 'Ex.: 1 x Growatt 10K'; inp.setAttribute('aria-label', KIT_ROT[ch] + ' (quantidade e marca)');
        inp.value = O.rascunho['kit.' + ch] != null ? O.rascunho['kit.' + ch] : (falta ? '' : txtKit(kv[ch]));
        inp.addEventListener('input', function () { O.rascunho['kit.' + ch] = inp.value; }); lin.appendChild(inp);
        if (falta) lin.appendChild(el('small', '', 'A proposta não diz. Digite a quantidade e a marca.'));
        else { var cn = btn('Cancelar', 'jor-btn-link', function () { delete O.edita['kit.' + ch]; delete O.rascunho['kit.' + ch]; desenharObra(); }); cn.setAttribute('aria-label', 'Cancelar a edição: ' + KIT_ROT[ch]); lin.appendChild(cn); }
        kitIn[ch] = inp; dl.appendChild(linhaVf(KIT_ROT[ch], lin, false)); return;
      }
      var vt = kv && !falta ? txtKit(kv[ch]) : '';
      var ex = [];
      if (vt && editado) { var se = etq('Editado', 'auto'); se.title = 'Diferente da proposta: vale o que foi vendido.'; ex.push(se); }
      var pt = (d.kit_proposta && d.kit_proposta[ch]) || txtItemKit(prop[ch], ch);
      if (vt && editado && pt && pt !== vt) ex.push(el('span', 'jor-vf-dif', 'Na proposta: ' + pt));
      var l = linhaVf(KIT_ROT[ch], vt, !!conf(d, ch), ex, falta ? (d.pode.editar_venda ? 'Falta. A proposta não diz: use Editar.' : 'Falta') : 'Falta');
      if (!vt) marcaFalta(l, exigido(ch) ? 'ob' : 'op');
      dl.appendChild(l);
    });
    card.appendChild(dl);
    // O dinheiro e o prazo: o valor em destaque, as formas de pagamento uma por linha.
    var dn = el('dl', 'jor-vf-din');
    if (V.vede) {
      var vc = null; if (V.valorC) { vc = el('span', 'jor-vf-v jor-vf-valor', reais(V.valorC)); }
      var lv = linhaVf('Valor', vc, !!conf(d, 'valor'), vv && vv.desconto_centavos > 0 ? [el('small', 'jor-vf-dif', 'Desconto de ' + reais(vv.desconto_centavos))] : []);
      if (!V.valorC) marcaFalta(lv, exigido('valor') ? 'ob' : 'op'); dn.appendChild(lv);
      var pv = null; if (V.pgs.length) { pv = el('span', 'jor-vf-v jor-vf-pg'); txtPagamento(V.pgs).forEach(function (t) { pv.appendChild(el('span', 'jor-rc-lin', t)); }); }
      var lp = linhaVf('Pagamento', pv, !!conf(d, 'pagamento')); if (!V.pgs.length) marcaFalta(lp, exigido('pagamento') ? 'ob' : 'op'); dn.appendChild(lp);
    }
    var temPrazo = !!(vv && vv.prazo_prometido);
    var lz = linhaVf('Prazo', temPrazo ? vv.prazo_prometido : '', false); if (!temPrazo) marcaFalta(lz, exigido('prazo') ? 'ob' : 'op'); dn.appendChild(lz);
    card.appendChild(dn);
    // Confirmar: o mesmo fluxo de sempre (POST /confirmar por chave). O kit escrito à mão vai junto.
    var chaves = chavesDaVenda(d);
    var lc = linhaConfirmar(d, et, {
      sec: 'venda', titulo: 'Venda', compacto: true, chaves: chaves, rotulo: 'Confirmar a venda', aria: 'Confirmar a venda: kit, valor e pagamento',
      temValor: function (k) { if (k === 'valor') return V.valorC > 0; if (k === 'pagamento') return V.pgs.length > 0; return !!txtKit(kv && kv[k]) && !((kv.faltando || []).indexOf(k) >= 0); },
      rotDe: function (k) { return { placas: 'placas', inversor: 'inversor', valor: 'valor', pagamento: 'forma de pagamento' }[k]; },
      coletar: {
        chaves: function () { return Object.keys(kitIn); },
        lista: function () {
          var erro = ''; var itens = [];
          Object.keys(kitIn).forEach(function (ch) {
            var t = kitIn[ch].value.trim();
            if (t.length < 3 && !erro) { erro = 'Digite a quantidade e a marca ' + (ch === 'placas' ? 'das placas.' : 'do inversor.'); kitIn[ch].focus(); }
            itens.push({ chave: ch, texto: t, depois: function () {
              var k2 = d.kit_vendido; if (k2) { k2[ch] = t; if (Array.isArray(k2.faltando)) k2.faltando = k2.faltando.filter(function (x) { return x !== ch; }); var mn = Array.isArray(k2.manual) ? k2.manual : (k2.manual = []); if (mn.indexOf(ch) < 0) mn.push(ch); }
              delete O.edita['kit.' + ch]; delete O.rascunho['kit.' + ch];
            } });
          });
          return { erro: erro, itens: itens };
        },
      },
    });
    var acs = lc.querySelector('.jor-din-acoes');
    if (!temPrazo && d.pode.editar_venda) acs.appendChild(btn('Preencher o prazo', 'jor-btn-link', function () { O.vendaEdita = true; desenharObra(); }));
    // Quem não edita a venda e pode mexer no equipamento corrige o kit em texto, como antes.
    if (kv && !d.pode.editar_venda && !semEquip(d)) ['placas', 'inversor'].forEach(function (ch) {
      if (O.edita['kit.' + ch] || (kv.faltando || []).indexOf(ch) >= 0) return;
      acs.appendChild(btn('Corrigir ' + (ch === 'placas' ? 'as placas' : 'o inversor'), 'jor-btn-link', function () { O.edita['kit.' + ch] = true; desenharObra(); }));
    });
    if (!et.concluida_em && !vendaConfirmada(d)) lc.appendChild(el('p', 'jor-nota', 'Com a venda confirmada, a equipe toda recebe o aviso de venda no WhatsApp.'));
    card.appendChild(lc);
    b.appendChild(card);
    c.appendChild(b);
  }

  // ── Passo 1, bloco D: contrato e procuração. Duas portas: gerar na plataforma ou anexar o contrato feito fora ──────────────
  var ROT_PAPEL = { contrato: 'Contrato', procuracao: 'Procuração', recibo: 'Recibo' };
  var OQ_PAPEL = { contrato: 'o contrato', procuracao: 'a procuração', ambos: 'o contrato e a procuração' };
  var TXT_DESAT = 'Desatualizado: a venda ou os dados mudaram depois de gerar';
  /** O que a api exige para gerar contrato e procuração (a mesma trava do POST .../papel): venda e cliente confirmados. */
  var GERAR_VENDA = ['placas', 'inversor', 'valor', 'pagamento'];
  var GERAR_CLIENTE = ['nome', 'endereco'];
  function vendaConfirmada(d) { return GERAR_VENDA.every(function (k) { return itemOk(d, k); }); }
  function clienteConfirmado(d) { return GERAR_CLIENTE.every(function (k) { return itemOk(d, k); }); }
  /** A api diz que a trava de confirmação NÃO vale para esta obra (`pode.trava_confirmacao === false`: obra antiga sem linha da jornada, onde ninguém confirma). Comparação estrita: resposta antiga, sem o campo, continua travando. */
  function semTravaDeConfirmacao(d) { return !!d.pode && d.pode.trava_confirmacao === false; }
  /** O que o Gerar exige de confirmação: a venda e o cliente, salvo quando a api tirou a trava. */
  function faltaConfirmarVenda(d) { return !semTravaDeConfirmacao(d) && !vendaConfirmada(d); }
  function faltaConfirmarCliente(d) { return !semTravaDeConfirmacao(d) && !clienteConfirmado(d); }
  /** Por que ainda não dá para gerar o contrato e a procuração ('' = pode). Mesma regra da api, para o botão nunca prometer o que o servidor recusa. */
  function motivoGerar(d) {
    if (!d.pode || !d.pode.gerar_papeis) return 'Você não tem permissão para gerar os papéis.';
    var f = [];
    if (faltaConfirmarVenda(d)) f.push('a venda fechada');
    if (faltaConfirmarCliente(d)) f.push('o nome e o endereço do cliente');
    return f.length ? 'Para gerar, confirme antes ' + juntar(f) + '.' : '';
  }
  /** O papel guardado ficou para trás: a venda ou os dados mudaram depois de gerar (`papeis.<tipo>.desatualizado`, a api compara a base). */
  function papelVelho(d, tipo) { var p = d && d.papeis && d.papeis[tipo]; return !!(p && p.desatualizado); }
  function extraDe(tipo) { return tipo === 'procuracao' ? { modelo: Number(O.modeloProc || '1') } : {}; }
  /** A mensagem ao cliente que acompanha o papel (texto do redator, 04/12/2026). `oq` só no lembrete: o contrato, a procuração ou os dois. */
  function mensagemPapel(d, tipo, oq) {
    var n = primeiroNome(d);
    if (tipo === 'lembrete') {
      return (n ? 'Olá, ' + n + ', tudo bem?' : 'Olá, tudo bem?') + '\nSó um lembrete sobre ' + oq + ' que te enviei.\nQuando puder, assine e devolva por aqui, em foto nítida ou PDF.\nQualquer dúvida, é só me chamar.';
    }
    var oi = n ? 'Olá, ' + n + '.' : 'Olá, tudo bem?';
    if (tipo === 'ambos') return oi + '\nSeguem o contrato e a procuração do seu projeto de energia solar.\nConfira os dados do contrato com calma.\nA procuração autoriza a nossa empresa a cuidar da papelada de ligação junto à distribuidora de energia, em seu nome.\nEstando tudo certo, é só assinar os dois e me devolver por aqui, em foto nítida ou PDF.';
    if (tipo === 'procuracao') return oi + '\nSegue a procuração do seu projeto de energia solar.\nEla autoriza a nossa empresa a cuidar da papelada de ligação junto à distribuidora de energia, em seu nome.\nÉ só assinar e me devolver por aqui, em foto nítida ou PDF.\nQualquer dúvida, estou à disposição.';
    return oi + '\nSegue o contrato do seu projeto de energia solar.\nConfira com calma se os seus dados estão corretos.\nEstando tudo certo, é só assinar e me devolver por aqui, em foto nítida ou PDF.\nQualquer dúvida, estou à disposição.';
  }
  /** Enviar ao cliente: abre o WhatsApp dele com a mensagem pronta (o PDF a pessoa anexa na conversa). Sem telefone, copia o texto. */
  function enviarPapel(d, tipo, oq) {
    var txt = mensagemPapel(d, tipo, oq); var tel = telefoneWa(d);
    var pdf = tipo === 'lembrete' ? '' : tipo === 'ambos' ? ' Anexe os PDFs do contrato e da procuração na conversa.' : ' Anexe o PDF ' + (tipo === 'procuracao' ? 'da procuração' : 'do contrato') + ' na conversa.';
    if (tel) { abrirWa(tel, txt); toast('WhatsApp aberto.' + pdf); return; }
    copiarTexto(txt).then(function (ok) { toast(ok ? 'Mensagem copiada. Cole na conversa com o cliente.' + pdf : 'Não consegui copiar. Sem telefone do cliente no cadastro.'); });
  }
  /** Ver e imprimir: abre a cópia GUARDADA (GET), a mesma que foi gerada e enviada. Não gera nem grava nada. */
  function verPapel(tipo, botao) {
    botao.disabled = true;
    return api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + '/papel/' + tipo, 'GET', undefined, 20000).then(function (r) {
      botao.disabled = false;
      if (r.status === 200 && r.json.ok !== false && r.json.conteudo) {
        O.papelMsg = null;
        var sub = (tipo === 'procuracao' ? 'Gerada' : 'Gerado') + ' em ' + dataCurta(r.json.gerado_em) + (r.json.por ? ' por ' + nomeBonito(r.json.por) : '') + '.' + (r.json.desatualizado ? ' ' + TXT_DESAT + '.' : '');
        imprimir(r.json.conteudo, r.json.formato, r.json.titulo || ROT_PAPEL[tipo], sub);
        return { ok: true };
      }
      var m = r.status === 404 ? 'Esta obra não tem cópia guardada ' + (tipo === 'procuracao' ? 'da procuração' : 'do contrato') + '. Gere de novo.' : msgDe(r, 'Não consegui abrir o papel agora.');
      O.papelMsg = { card: String(O.card), tipo: tipo, texto: m }; desenharObra();
      return { ok: false, erro: m };
    });
  }
  /** Quem pode abrir a cópia guardada: `pode.ver_papel[tipo]` da api. Sem o campo (servidor antigo), pode, como antes. */
  function podeVerPapel(d, tipo) { var vp = d && d.pode && d.pode.ver_papel; return !(vp && typeof vp === 'object' && vp[tipo] === false); }
  /** Gerar de novo: substitui a cópia guardada. Sempre com confirmação, porque o cliente pode já ter a anterior. */
  function gerarDeNovo(tipo, botao) {
    var oq = OQ_PAPEL[tipo]; var fem = tipo === 'procuracao';
    dialogo('Gerar ' + oq + ' de novo?', function (c) {
      c.appendChild(el('p', '', 'Isto substitui ' + oq + ' guardad' + (fem ? 'a' : 'o') + ' por um' + (fem ? 'a' : '') + ' nov' + (fem ? 'a' : 'o') + ', com os dados de agora.'));
      c.appendChild(el('p', 'jor-nota', 'Se o cliente já recebeu a versão anterior, mande a nova e peça para assinar esta.'));
    }, 'Gerar de novo', function () { fecharDlg(); gerarPapel(tipo, extraDe(tipo), botao); });
  }
  /**
   * Uma linha de papel (contrato, procuração): o nome, a situação e as ações. Sem gerar: Gerar (desligado com o motivo escrito no topo da porta).
   * Gerado: Ver e imprimir (a cópia guardada), Gerar de novo (com confirmação) e Enviar ao cliente (desligado se desatualizado). `resumo`: passo 2, sem gerar.
   */
  function linhaPapel(d, tipo, o) {
    o = o || {};
    var rot = ROT_PAPEL[tipo]; var fem = tipo === 'procuracao'; var gp = d.papeis && d.papeis[tipo];
    var fora = tipo === 'contrato' && temSlot(d, 'contrato_externo') && !gp;
    var velho = papelVelho(d, tipo);
    var chave = 'papel_' + tipo; var avId = 'jor-pp-av-' + tipo + (o.resumo ? '-r' : '');
    var l = el('div', 'jor-pp' + (velho ? ' velho' : ''));
    var info = el('div', 'jor-pp-info'); info.appendChild(el('span', 'jor-doc-nome', rot));
    var st = gp ? (velho ? etq((fem ? 'Gerada' : 'Gerado') + ' em ' + dataCurta(gp.gerado_em) + ', desatualizad' + (fem ? 'a' : 'o'), 'av') : etq((fem ? 'Gerada' : 'Gerado') + ' em ' + dataCurta(gp.gerado_em), 'ok'))
      : fora ? etq('Feito fora, anexado', 'ok') : etqFalta('Falta gerar', exigido(chave) ? 'ob' : 'op');
    info.appendChild(st); l.appendChild(info);
    var ac = el('div', 'jor-pp-ac');
    if (tipo === 'procuracao' && !o.resumo) {
      var mod = el('select', 'jor-sel'); mod.setAttribute('aria-label', 'Modelo da procuração'); mod.name = 'modelo-procuracao';
      [['1', 'Modelo padrão'], ['2', 'Modelo jurídico'], ['3', 'Concessionária e ANEEL']].forEach(function (x) { var op = el('option', '', x[1]); op.value = x[0]; mod.appendChild(op); });
      mod.value = O.modeloProc || '1'; mod.addEventListener('change', function () { O.modeloProc = mod.value; });
      ac.appendChild(mod);
    }
    if (!gp) {
      if (o.resumo) { if (!fora) ac.appendChild(btn('Gerar no passo 1', 'jor-btn-link', function () { abrirBloco('papeis'); })); }
      else {
        var g = btn(fora ? 'Gerar mesmo assim' : 'Gerar ' + OQ_PAPEL[tipo], fora ? '' : 'jor-btn-pri', function () { gerarPapel(tipo, extraDe(tipo), g); });
        g.setAttribute('aria-label', 'Gerar: ' + rot);
        if (o.motivo) { g.disabled = true; g.setAttribute('aria-disabled', 'true'); g.title = o.motivo; g.setAttribute('aria-describedby', o.motivoId); }
        ac.appendChild(g);
      }
    } else {
      // Papel de antes da cópia guardada (`guardado: false`): não há o que ver; o caminho é gerar de novo.
      var semCopia = gp.guardado === false;
      var v = semCopia || !podeVerPapel(d, tipo) ? null : btn('Ver e imprimir', '', function () { verPapel(tipo, v); }); if (v) v.setAttribute('aria-label', 'Ver e imprimir ' + OQ_PAPEL[tipo] + ' guardad' + (fem ? 'a' : 'o'));
      var en = btn('Enviar ao cliente', '', function () { enviarPapel(d, tipo); }); en.setAttribute('aria-label', 'Enviar ao cliente: ' + rot);
      if (velho) { en.disabled = true; en.title = 'Gere de novo antes de enviar: ' + minus(TXT_DESAT) + '.'; en.setAttribute('aria-describedby', avId); }
      if (!o.resumo) {
        var gn = btn('Gerar de novo', velho ? 'jor-btn-pri' : 'jor-btn-link', function () { gerarDeNovo(tipo, gn); });
        gn.setAttribute('aria-label', 'Gerar de novo: ' + rot);
        if (o.motivo) { gn.disabled = true; gn.setAttribute('aria-disabled', 'true'); gn.title = o.motivo; gn.setAttribute('aria-describedby', o.motivoId); }
        else if (!d.pode.gerar_papeis) negar(gn, 'Você não tem permissão para gerar os papéis.');
        if (velho) add(ac, gn, v, en); else add(ac, v, en, gn);
      } else add(ac, v, en);
    }
    l.appendChild(ac);
    if (gp && gp.guardado === false && !velho) l.appendChild(el('p', 'jor-pp-av jor-pp-nota', 'Sem cópia guardada: ' + (fem ? 'esta procuração' : 'este contrato') + ' saiu antes de a plataforma guardar os papéis. ' + (o.resumo ? 'Gere de novo no passo 1 para ver e imprimir.' : 'Gere de novo para ver e imprimir.')));
    if (velho) { var pv = el('p', 'jor-pp-av', TXT_DESAT + '. ' + (o.resumo ? 'Gere de novo no passo 1 antes de enviar.' : 'Gere de novo antes de enviar.')); pv.id = avId; l.appendChild(pv); }
    var pm = O.papelMsg; if (pm && pm.card === String(O.card) && pm.tipo === tipo) { var em = el('p', 'jor-erro jor-pp-av', pm.texto); em.setAttribute('role', 'alert'); l.appendChild(em); }
    return l;
  }
  /** "Enviar os dois juntos": um clique, um texto com o contrato e a procuração. Só quando os dois foram gerados e nenhum ficou desatualizado. */
  function botaoDoisJuntos(d) {
    var p = d.papeis || {}; if (!p.contrato || !p.procuracao) return null;
    var b = btn('Enviar os dois juntos', '', function () { enviarPapel(d, 'ambos'); });
    b.setAttribute('aria-label', 'Enviar ao cliente o contrato e a procuração juntos');
    if (papelVelho(d, 'contrato') || papelVelho(d, 'procuracao')) negar(b, 'Gere de novo o papel desatualizado antes de enviar.');
    return b;
  }
  /**
   * Ainda não dá para gerar e nada saiu (04/12/2026): o bloco vira uma linha com o motivo e os atalhos.
   * Ele abre sozinho quando a venda e o cliente forem confirmados (a tela é redesenhada a cada mudança).
   */
  function contratoEspera(d) {
    var gp = d.papeis || {};
    if (gp.contrato || gp.procuracao || temSlot(d, 'contrato_externo')) return false;
    if (O.foraAberto || (O.faltaGerar && O.faltaGerar.card === String(O.card)) || (O.papelMsg && O.papelMsg.card === String(O.card))) return false;
    return !!motivoGerar(d);
  }
  function linhaContratoEspera(b, d) {
    var semPerm = !d.pode || !d.pode.gerar_papeis;
    var fv = faltaConfirmarVenda(d), fc = faltaConfirmarCliente(d);
    var txt = semPerm ? 'Você não tem permissão para gerar o contrato e a procuração.'
      : 'Confirme ' + (fv && fc ? 'a venda e o cliente' : fv ? 'a venda fechada' : 'o nome e o endereço do cliente') + ' para gerar.';
    var w = el('div', 'jor-pap-esp');
    var mo = el('p', 'jor-pap-esp-t', txt); mo.id = 'jor-mot-gerar'; w.appendChild(mo);
    var ac = el('div', 'jor-pap-esp-ac');
    // O contrato feito fora não depende da venda confirmada: a porta continua a um toque. Ele tem preço: só quem vê o valor.
    if (vendaDe(d).vede) ac.appendChild(btn('Tenho um contrato feito fora', 'jor-btn-link', function () { O.foraAberto = true; desenharObra(); setTimeout(function () { irPara('jor-s-papeis'); }, 0); }));
    if (ac.firstChild) w.appendChild(ac);
    b.appendChild(w);
  }
  /**
   * Os dados do cliente no bloco do contrato (05/12/2026): uma linha com o que o contrato usa (nome e endereço) e o cadastro inteiro do quadro
   * recolhido embaixo. Abre sozinho quando falta confirmar o nome ou o endereço (a trava do servidor, 409 `falta: ['cliente']`); o toque manda depois.
   */
  function dadosClienteContrato(b, d) {
    var card = String(O.card);
    var fg = O.faltaGerar && O.faltaGerar.card === card ? O.faltaGerar : null;
    var fgCli = !!(fg && fg.falta.indexOf('cliente') >= 0);
    var nOk = itemOk(d, 'nome'), eOk = itemOk(d, 'endereco');
    var falta = fgCli || !nOk || !eOk;
    var ab = O.cadAb || (O.cadAb = {});
    var aberto = Object.prototype.hasOwnProperty.call(ab, card) ? !!ab[card] : falta;
    var box = el('div', 'jor-cad' + (falta ? ' falta' : ''));
    var bt = el('button', 'jor-cad-bt'); bt.type = 'button'; bt.setAttribute('aria-expanded', aberto ? 'true' : 'false'); bt.setAttribute('aria-controls', 'jor-cad-c');
    var tx = el('span', 'jor-cad-tx'); var lin = el('span', 'jor-cad-l'); lin.appendChild(el('b', '', 'Dados do cliente'));
    var stTxt = fgCli ? 'Confira o nome e o endereço' : !nOk && !eOk ? 'Falta confirmar o nome e o endereço' : !nOk ? 'Falta confirmar o nome' : !eOk ? 'Falta confirmar o endereço' : 'Nome e endereço ok';
    if (falta) lin.appendChild(el('span', 'jor-cad-st', stTxt));
    else { var ok = el('span', 'jor-pe-ok'); ok.appendChild(icone('ok')); ok.appendChild(document.createTextNode(stTxt)); lin.appendChild(ok); }
    tx.appendChild(lin);
    var vn = lerCampos(d, cfgCliente('nome')), ve = lerCampos(d, cfgCliente('endereco'));
    var val = [vn && vn.nome, ve && enderecoTxt(ve)].filter(Boolean).join(' · ');
    if (val) tx.appendChild(el('span', 'jor-cad-val', val));
    add(bt, tx, el('span', 'jor-mandar-ab'));
    var corpo = el('div', 'jor-cad-c'); corpo.id = 'jor-cad-c'; corpo.hidden = !aberto;
    corpo.appendChild(el('p', 'jor-cad-q', 'A IA lê os documentos anexados e preenche este cadastro. O contrato e a procuração usam o nome, o CPF ou CNPJ, o endereço e a conta de luz (UC e concessionária).'));
    // Abre e fecha no lugar, sem redesenhar: o que a pessoa digitou no cadastro continua no campo.
    bt.addEventListener('click', function () { var a = bt.getAttribute('aria-expanded') !== 'true'; ab[card] = a; bt.setAttribute('aria-expanded', a ? 'true' : 'false'); corpo.hidden = !a; });
    add(box, bt, corpo);
    b.appendChild(box);
    emprestar(corpo, ['topo', 'acoes', 'msg', 'pn', 'pes']);
  }
  /** O que a tela diz com o Gerar desligado depois da recusa 409. Quem não pode confirmar (o vendedor depois da etapa 1) vê a frase do servidor, que manda procurar a Giovanna ou o ADM. */
  function textoTrava(d, fg) {
    if (!fg) return '';
    return d.pode && !d.pode.confirmar && fg.texto ? fg.texto : 'Confirme os dados acima primeiro.';
  }
  function blocoContrato(c, d, et) {
    var b = secao('Contrato e procuração', itensPorChave(et, CHAVES_P1.papeis));
    b.id = 'jor-s-papeis'; b.tabIndex = -1;
    if (contratoEspera(d)) { linhaContratoEspera(b, d); c.appendChild(b); return; }
    var ll = linhaLendo(d); if (ll) b.appendChild(ll);
    // O cadastro do quadro (RG, nascimento...) vem recolhido (05/12/2026): o contrato só usa o nome e o endereço, e o resumo diz isso.
    dadosClienteContrato(b, d);
    var motivo = motivoGerar(d); var mid = 'jor-mot-gerar';
    var portas = el('div', 'jor-portas');
    // Porta 1: gerar aqui.
    var p1 = el('section', 'jor-porta'); p1.setAttribute('aria-labelledby', 'jor-porta1-t');
    var h1 = el('h4', '', 'Gerar na plataforma'); h1.id = 'jor-porta1-t'; p1.appendChild(h1);
    p1.appendChild(el('p', 'jor-porta-d', 'Sai com o nome, o CPF ou CNPJ e o endereço do cliente, e com o valor, o pagamento, o kit e o prazo da venda fechada.'));
    // O servidor recusou (409, 413 ou outro): a frase dele, com o caminho para o que falta.
    var fg = O.faltaGerar && O.faltaGerar.card === String(O.card) ? O.faltaGerar : null;
    if (fg) {
      var ax = el('div', 'jor-porta-er'); ax.setAttribute('role', 'alert');
      ax.appendChild(el('p', '', fg.texto));
      var irs = el('div', 'jor-porta-er-ac');
      if (fg.falta.indexOf('venda') >= 0) irs.appendChild(btn('Ir para a venda fechada', 'jor-btn-link', function () { irPara('jor-s-vendafechada'); }));
      if (fg.falta.indexOf('cliente') >= 0) irs.appendChild(btn('Ir para o cliente', 'jor-btn-link', function () { irPara('jor-s-confcliente'); }));
      if (irs.firstChild) ax.appendChild(irs);
      p1.appendChild(ax);
    } else if (motivo) { var mo = el('p', 'jor-motivo jor-porta-mot', motivo); mo.id = mid; p1.appendChild(mo); }
    // Com a recusa do servidor na tela, Gerar fica desligado até a pessoa confirmar a venda ou o cliente (confirmarChave zera O.faltaGerar).
    var trava = textoTrava(d, fg);
    if (fg) { var mo2 = el('p', 'jor-motivo jor-porta-mot', trava); mo2.id = mid; p1.appendChild(mo2); }
    var lp = el('div', 'jor-pp-l');
    lp.appendChild(linhaPapel(d, 'contrato', { motivo: motivo || trava, motivoId: mid }));
    lp.appendChild(linhaPapel(d, 'procuracao', { motivo: motivo || trava, motivoId: mid }));
    // O recibo mostra o valor: aparece quando a api mandou o valor (mesma regra do Resumo), não pela regra do Livro.
    if (d.pode.gerar_papeis && vendaDe(d).vede) {
      var lr = el('div', 'jor-pp'); var ir2 = el('div', 'jor-pp-info'); ir2.appendChild(el('span', 'jor-doc-nome', 'Recibo')); ir2.appendChild(etq('Opcional')); lr.appendChild(ir2);
      var ar = el('div', 'jor-pp-ac'); var br = btn('Gerar recibo', '', function () { reciboDialogo(d, br); }); ar.appendChild(br); lr.appendChild(ar); lp.appendChild(lr);
    }
    p1.appendChild(lp);
    var dj = botaoDoisJuntos(d); if (dj) { var lj = el('div', 'jor-pp-dois'); lj.appendChild(dj); p1.appendChild(lj); }
    if (d.papeis && (d.papeis.contrato || d.papeis.procuracao)) {
      var vePdf = podeVerPapel(d, 'contrato') || podeVerPapel(d, 'procuracao');
      p1.appendChild(el('p', 'jor-porta-d', (telefoneWa(d) ? 'Enviar ao cliente abre o WhatsApp com a mensagem.' : 'Sem telefone do cliente: Enviar ao cliente copia a mensagem.') + (vePdf ? ' Salve o PDF em Ver e imprimir e anexe na conversa.' : ' Peça o PDF a quem pode ver os papéis e anexe na conversa.')));
    }
    portas.appendChild(p1);
    // Porta 2: o contrato que já foi feito fora (vários arquivos). Ele tem preço: só quem vê o valor anexa.
    var p2 = el('section', 'jor-porta'); p2.setAttribute('aria-labelledby', 'jor-porta2-t');
    var h2 = el('h4', '', 'Já tenho um contrato feito fora'); h2.id = 'jor-porta2-t'; p2.appendChild(h2);
    var jaGerado = !!(d.papeis && d.papeis.contrato) && !temSlot(d, 'contrato_externo');
    if (vendaDe(d).vede && jaGerado && !O.foraAberto) {
      // O contrato já saiu pela plataforma: esta porta fica quieta, com a saída para o caso raro de o cliente ter assinado outro.
      var ou = el('div', 'jor-porta-ou');
      ou.appendChild(el('p', 'jor-porta-d', 'O contrato já foi gerado aqui. Anexe outro só se o cliente assinou um contrato feito fora.'));
      ou.appendChild(btn('Anexar um contrato feito fora', 'jor-btn-link', function () { O.foraAberto = true; desenharObra(); }));
      p2.appendChild(ou);
    } else if (vendaDe(d).vede) {
      p2.appendChild(el('p', 'jor-porta-d', 'Anexe o contrato que já foi feito. Pode ter várias páginas ou fotos.'));
      p2.appendChild(listaVarios(d, et, { slot: 'contrato_externo', rotBase: 'Arquivo', add: 'Adicionar outro arquivo', item: null, titulo: '', cartaoVazio: true, neutro: true, uma: true }));
      p2.appendChild(el('p', 'jor-porta-d', 'A procuração continua saindo pela plataforma.'));
    } else p2.appendChild(el('p', 'jor-porta-d', 'Só quem vê o valor da venda anexa o contrato feito fora.'));
    portas.appendChild(p2);
    b.appendChild(portas);
    c.appendChild(b);
  }

  // ── Passo 1: a ordem dos blocos (04/12/2026): A venda fechada, B documentos, C cliente, D contrato e procuração ─────────────
  var BLOCOS_P1 = ['venda', 'documentos', 'cliente', 'papeis'];
  /** Os itens da etapa 1 de cada bloco, na ordem da tela (o rodapé lista o que falta nesta mesma ordem). */
  var CHAVES_P1 = {
    venda: ['proposta', 'placas', 'inversor', 'valor', 'pagamento', 'prazo'],
    documentos: ['financiamento', 'proposta_banco', 'documento', 'conta_luz', 'fachada', 'padrao', 'disjuntor', 'medidor', 'excedente', 'conta_excedente'],
    cliente: ['nome', 'telefone', 'endereco', 'endereco_usina', 'email'],
    papeis: ['papel_contrato', 'papel_procuracao'],
  };
  var TIT_P1 = { venda: 'Venda fechada', documentos: 'Documentos do cliente', cliente: 'Cliente', papeis: 'Contrato e procuração' };
  var ID_P1 = { venda: 'jor-s-vendafechada', documentos: 'jor-s-documentos', cliente: 'jor-s-confcliente', papeis: 'jor-s-papeis' };
  /** Bloco completo: todos os itens dele feitos (ou opcionais). Bloco sem item nenhum nunca conta como completo. */
  function blocoCompleto(et, k) {
    var its = itensPorChave(et, CHAVES_P1[k]);
    return its.length > 0 && its.every(function (i) { return i.feito || opc(i); });
  }
  /** Abre um bloco do passo 1 (recolhido ou não) e leva a tela até ele. */
  function abrirBloco(k) {
    (O.abertos || (O.abertos = {}))[k] = true;
    if (O.aba !== 'p1') irAba('p1', false); else desenharObra();
    setTimeout(function () { irPara(ID_P1[k]); }, 0);
  }
  /** A linha-resumo de um bloco completo: o que foi decidido, numa frase. */
  function resumoBloco(k, d) {
    var V = vendaDe(d); var kv = d.kit_vendido || {}; var dc = d.dados_cliente || {}; var p = d.papeis || {};
    if (k === 'venda') return [V.vede && V.valorC ? reais(V.valorC) : '', txtKit(kv.placas), 'confirmada'].filter(Boolean).join(' · ');
    if (k === 'documentos') {
      var fin = { nao: 'Sem financiamento', proprio: 'Financiamento próprio', financeira: 'Pela financeira' }[tipoFin(d)] || '';
      return [fin, 'documentos e fotos recebidos'].filter(Boolean).join(' · ');
    }
    if (k === 'cliente') return [dc.nome || (d.card && d.card.cliente) || '', dc.telefone || ''].filter(Boolean).join(' · ');
    var ct = p.contrato ? 'Contrato gerado em ' + dataCurta(p.contrato.gerado_em) : temSlot(d, 'contrato_externo') ? 'Contrato feito fora' : '';
    var pr = p.procuracao ? 'procuração gerada em ' + dataCurta(p.procuracao.gerado_em) : '';
    return [ct, pr].filter(Boolean).join(' · ');
  }
  function blocoRecolhido(k, d) {
    var b = el('div', 'jor-bloco jor-rec'); b.id = ID_P1[k]; b.tabIndex = -1;
    var bt = el('button', 'jor-rec-bt'); bt.type = 'button'; bt.setAttribute('aria-expanded', 'false');
    var mk = el('span', 'jor-rec-ok'); mk.appendChild(icone('ok'));
    var tx = el('span', 'jor-rec-tx'); tx.appendChild(el('b', '', TIT_P1[k])); tx.appendChild(el('span', 'jor-rec-res', resumoBloco(k, d)));
    var ab = el('span', 'jor-rec-ab', 'Abrir');
    add(bt, mk, tx, ab);
    bt.setAttribute('aria-label', TIT_P1[k] + ', completo. ' + resumoBloco(k, d) + '. Abrir.');
    bt.addEventListener('click', function () { (O.abertos || (O.abertos = {}))[k] = true; desenharObra(); setTimeout(function () { var x = document.getElementById(ID_P1[k]); if (x) x.focus({ preventScroll: true }); }, 0); });
    b.appendChild(bt);
    return b;
  }
  function blocoCliente(c, d, et) {
    var b = secao('Cliente', itensPorChave(et, CHAVES_P1.cliente));
    b.id = 'jor-s-confcliente'; b.tabIndex = -1;
    b.appendChild(cartaoConfCliente(d, et, true));
    c.appendChild(b);
  }

  // ── Passo 2: o que foi gerado ou anexado, pronto para assinar, e a venda fechada só para ler ─────────────
  /** O que já foi entregue ao cliente e ainda não voltou assinado: o lembrete fala disso. */
  function faltaAssinado(d) {
    var p = d.papeis || {}; var s = d.slots || {}; var out = [];
    if ((p.contrato || temSlot(d, 'contrato_externo')) && !s.contrato_assinado) out.push('contrato');
    if (p.procuracao && !s.procuracao) out.push('procuracao');
    return out;
  }
  function resumoParaAssinar(c, d) {
    var box = el('section', 'jor-pronto'); box.setAttribute('aria-labelledby', 'jor-pronto-t');
    var cab = el('div', 'jor-pronto-cab'); var h = el('h4', '', 'Para assinar'); h.id = 'jor-pronto-t'; cab.appendChild(h);
    var gp = d.papeis || {}; var fora = temSlot(d, 'contrato_externo');
    var velho = papelVelho(d, 'contrato') || papelVelho(d, 'procuracao');
    cab.appendChild(velho ? etq('Desatualizado', 'av') : (gp.contrato || fora) && gp.procuracao ? etq('Pronto', 'ok') : etqFalta('Falta papel', 'ob'));
    box.appendChild(cab);
    var lp = el('div', 'jor-pp-l');
    lp.appendChild(linhaPapel(d, 'contrato', { resumo: true }));
    if (fora) {
      var st = quadroDoCard(); var arqs = (st && st.docs && Array.isArray(st.docs.arquivos)) ? st.docs.arquivos.filter(function (a) { return a && a.slot === 'contrato_externo'; }) : [];
      var lf = el('div', 'jor-pp'); var inf = el('div', 'jor-pp-info'); inf.appendChild(el('span', 'jor-doc-nome', 'Contrato feito fora'));
      inf.appendChild(etq(arqs.length ? plural(arqs.length, 'arquivo', 'arquivos') : 'Anexado', 'ok')); lf.appendChild(inf);
      var al = el('div', 'jor-pp-ac');
      arqs.forEach(function (a, i) { var lk = linkFora(a.url, arqs.length > 1 ? 'Abrir o ' + (i + 1) : 'Abrir', 'Abrir o contrato feito fora, arquivo ' + (i + 1)); if (lk) { lk.className = 'jor-btn'; al.appendChild(lk); } });
      if (al.firstChild) lf.appendChild(al);
      lp.appendChild(lf);
    }
    lp.appendChild(linhaPapel(d, 'procuracao', { resumo: true }));
    box.appendChild(lp);
    // Os dois juntos e o lembrete: o que se manda ao cliente depois de gerar.
    var ac = el('div', 'jor-pronto-ac');
    var dj = botaoDoisJuntos(d); if (dj) ac.appendChild(dj);
    var fa = faltaAssinado(d);
    if (fa.length) {
      var oq = fa.length === 2 ? OQ_PAPEL.ambos : OQ_PAPEL[fa[0]];
      var lb = btn('Lembrar o cliente', 'jor-btn-link', function () { enviarPapel(d, 'lembrete', oq); });
      lb.setAttribute('aria-label', 'Lembrar o cliente de devolver ' + oq + ' assinad' + (fa.length === 1 && fa[0] === 'procuracao' ? 'a' : 'o') + (fa.length === 2 ? 's' : ''));
      if (velho) negar(lb, 'Gere de novo o papel desatualizado antes de lembrar o cliente.');
      ac.appendChild(lb);
    }
    if (ac.firstChild) box.appendChild(ac);
    // A venda fechada, só para ler: o que vai no contrato.
    var V = vendaDe(d); var kv = d.kit_vendido || {}; var vv = V.vv;
    var dl = el('dl', 'jor-pronto-venda');
    function par(rot, v) { if (!v) return; var r = el('div'); r.appendChild(el('dt', '', rot)); var dd = el('dd'); if (typeof v === 'string') dd.textContent = v; else dd.appendChild(v); r.appendChild(dd); dl.appendChild(r); }
    par('Placas', txtKit(kv.placas)); par('Inversor', txtKit(kv.inversor));
    if (V.vede && V.valorC) par('Valor', reais(V.valorC));
    if (V.vede && V.pgs.length) { var pg = el('span'); txtPagamento(V.pgs).forEach(function (t) { pg.appendChild(el('span', 'jor-rc-lin', t)); }); par('Pagamento', pg); }
    if (vv && vv.prazo_prometido) par('Prazo', vv.prazo_prometido);
    var vt = el('div', 'jor-pronto-vt'); vt.appendChild(el('span', '', 'Venda fechada'));
    vt.appendChild(btn('Corrigir no passo 1', 'jor-btn-link', function () { abrirVendaFechada(false); }));
    box.appendChild(vt); box.appendChild(dl);
    c.appendChild(box);
  }

  // ── Itens com vários arquivos num slot só (contas do excedente e outros anexos) ──
  /** cfg: slot, rotBase, add, item (chave do item no servidor, p/ dica), titulo, cartaoVazio (sem arquivo: um cartão vazio com Foto, Arquivo e Print). */
  function listaVarios(d, et, cfg) {
    var CK_NOVA = cfg.slot + '#novo';
    var raiz = el('div');
    if (cfg.titulo) raiz.appendChild(subTitulo(cfg.titulo));
    var grade = el('div', 'jor-fotos' + (cfg.uma ? ' uma' : '')); raiz.appendChild(grade);
    var rodape = el('div'); raiz.appendChild(rodape);
    var esperou = false;
    var dica = (cfg.item && itemFeito(et, cfg.item)) || !!d.slots[cfg.slot];
    function pinta() {
      grade.replaceChildren(); rodape.replaceChildren();
      var st = quadroDoCard();
      var lista = (st && !st.carregando && st.docs && Array.isArray(st.docs.arquivos)) ? st.docs.arquivos.filter(function (a) { return a && a.slot === cfg.slot; }) : null;
      if (lista === null && !esperou) { esperou = true; quadroPronto(raiz).then(pinta); }
      if (lista === null && dica) { grade.appendChild(el('p', 'jor-nota', 'Carregando…')); return; }
      lista = lista || [];
      if (!lista.length && cfg.cartaoVazio) {
        var nv0 = cfg.item && exigido(cfg.item) ? 'ob' : 'op';
        var c0 = el('div', 'jor-foto'); var t0 = el('div', 'jor-foto-topo'); t0.appendChild(el('span', '', cfg.rotBase + ' 1')); if (!cfg.neutro) t0.appendChild(etqFalta(nv0 === 'op' ? 'Opcional' : 'Falta', nv0)); c0.appendChild(t0);
        if (!cfg.neutro) marcaFalta(c0, nv0);
        c0.appendChild(anexo(cfg.slot, cfg.rotBase + ' 1', false, { compacto: true, ck: CK_NOVA })); grade.appendChild(c0);
        return;
      }
      if (!lista.length) grade.appendChild(el('p', 'jor-nota', 'Nenhum anexo ainda.'));
      lista.forEach(function (a, i) {
        var rot = cfg.rotBase + ' ' + (i + 1);
        var c = el('div', 'jor-foto'); var t = el('div', 'jor-foto-topo'); t.appendChild(el('span', '', rot)); t.appendChild(etq('Anexado', 'ok')); c.appendChild(t);
        c.appendChild(anexo(cfg.slot, rot, true, { compacto: true, id: a.id })); grade.appendChild(c);
      });
      if (O.ocupSlot[CK_NOVA]) { var oc = el('p', 'jor-nota', O.ocupSlot[CK_NOVA]); oc.setAttribute('role', 'status'); rodape.appendChild(oc); return; }
      rodape.appendChild(seletor(cfg.add, ACEITA_PADRAO, false, 'jor-btn', cfg.titulo || cfg.rotBase, function (arqs) { enviarArquivo(cfg.slot, arqs, false, pinta, { ck: CK_NOVA }); }));
      if (O.erroSlot[CK_NOVA]) { var er = el('p', 'jor-erro jor-anexo-msg', O.erroSlot[CK_NOVA]); er.setAttribute('role', 'alert'); rodape.appendChild(er); }
    }
    pinta();
    return raiz;
  }

  // ── Etapa 2: um cartão de anexo (com Trocar e Apagar) ───────────────────────────
  function cartaoAnexo(d, et, slot, rot, item, aceita) {
    var cf = el('div', 'jor-foto');
    var link = aceitaLink(slot, et);
    // Desenha o cartão com o estado de agora. O link salvo ou apagado redesenha só este cartão (o selo e o contorno mudam junto).
    function pinta() {
      var lk = link && d.links && d.links[slot] && d.links[slot].url ? d.links[slot] : null;
      var tem = (item && itemFeito(et, item)) || !!d.slots[slot] || !!lk;
      var nv = item && exigido(item) ? 'ob' : 'op';
      cf.replaceChildren();
      var tp = el('div', 'jor-foto-topo'); tp.appendChild(el('span', '', rot)); tp.appendChild(tem ? etq('Anexado', 'ok') : etqFalta(nv === 'op' ? 'Opcional' : 'Falta', nv)); cf.appendChild(tp);
      marcaFalta(cf, tem ? '' : nv);
      var o = { compacto: true }; if (aceita) o.aceita = aceita;
      if (link) { o.link = true; o.lk = lk; o.aoMudar = pinta; }
      cf.appendChild(anexo(slot, rot, tem, o));
    }
    pinta();
    return cf;
  }

  // ── Trello e relatório final ─────────────────────────────────────────────────
  function relatorioFinalDe(r) { var j = r.json || {}; return (j.relatorio_final && j.relatorio_final.url) || j.url || (j.relatorio && j.relatorio.url) || ''; }
  function blocoTrelloRelatorio(d, et) {
    var b = secao('Trello e relatório final', itensPorChave(et, ['trello']));
    var tr = d.trello || {}; var cartao = !!((tr.url && tr.fonte !== 'dossie') || tr.tem_cartao);
    var ta = d.trello_auto || null;
    // O cartão nasce sozinho com o passo em 100% (trello_auto.pronto), com o relatório final dentro.
    if (cartao) {
      var okp = el('p', 'jor-ok', 'Cartão criado' + (tr.criado_em ? ' em ' + dataCurta(tr.criado_em) : '') + (tr.por ? ' por ' + nomeBonito(tr.por) : '') + '.');
      var lk = linkFora(tr.url, 'Abrir no Trello', 'Abrir o cartão no Trello'); if (lk) { okp.appendChild(document.createTextNode(' ')); okp.appendChild(lk); }
      b.appendChild(okp);
    } else if (ta && ta.pronto) b.appendChild(el('p', 'jor-ok', 'Tudo pronto. O cartão nasce sozinho em instantes, com o relatório final.'));
    else if (et && et.concluida_em) b.appendChild(el('p', 'jor-nota', 'Homologação concluída sem cartão no Trello.'));
    else {
      var faltaT = ta && Array.isArray(ta.falta) ? ta.falta : [];
      b.appendChild(el('p', 'jor-nota', 'Com tudo acima pronto, o cartão do Trello nasce sozinho com o relatório final.' + (faltaT.length ? ' Falta: ' + juntar(faltaT.map(minus)) + '.' : '')));
    }
    relatorioFinalAcoes(b, d);
    // Se o cartão não nascer sozinho: o Trello do quadro de documentos (criar o cartão, ou abrir o antigo do dossiê).
    if (!cartao && quadroDoCard() && quadroDoCard().no && quadroDoCard().no.tre) { b.appendChild(subTitulo('Se o cartão não nascer sozinho')); emprestar(b, ['tre']); }
    return b;
  }
  /** Gerar, abrir e a data do relatório final. Usado no bloco do Trello (com cartão) e no bloco antigo (sem cartão). */
  function relatorioFinalAcoes(b, d) {
    var rf = d.relatorio_final;
    var info = el('p', 'jor-erro jor-anexo-msg'); info.setAttribute('role', 'alert');
    var temRel = !!(rf && rf.url && /^https:\/\//.test(rf.url));
    var semPerm = d.pode && d.pode.relatorio_final ? '' : 'Você não tem permissão para gerar o relatório final.';
    var rotGerar = temRel ? 'Gerar de novo' : 'Relatório final';
    function gerarRel() {
      var w = null; try { w = window.open('about:blank', '_blank'); } catch (e) { w = null; }
      bt.disabled = true; bt.textContent = 'Gerando…'; info.textContent = '';
      api('/gerador/jornada-solar/obra/' + enc(O.card) + '/relatorio-final', 'POST', {}, 120000).then(function (r) {
        bt.disabled = false; bt.textContent = rotGerar;
        var url = relatorioFinalDe(r);
        if (r.status === 200 && r.json.ok !== false && /^https:\/\//.test(url)) { if (w) w.location.href = url; else window.open(url, '_blank', 'noopener'); toast('Relatório final gerado.'); releia(); return; }
        if (w) { try { w.close(); } catch (e) { /* já fechada */ } }
        info.textContent = msgDe(r, 'Não consegui gerar o relatório final agora. Tente de novo.');
      });
    }
    var bt = btn(rotGerar, temRel ? '' : 'jor-btn-pri', gerarRel); negar(bt, semPerm);
    var ac = el('div', 'jor-din-acoes');
    if (temRel) { var ab = btn('Abrir', 'jor-btn-pri', function () { window.open(rf.url, '_blank', 'noopener'); }); negar(ab, semPerm); ac.appendChild(ab); }
    ac.appendChild(bt); b.appendChild(ac);
    if (rf && rf.gerado_em) b.appendChild(el('p', 'jor-nota', 'Gerado em ' + ddmm(String(rf.gerado_em).slice(0, 10)) + '.'));
    b.appendChild(info);
  }

  // ── Etapa 2 ─────────────────────────────────────────────────────────────────
  function empresaDoAparelho() {
    var e = (typeof epEmitGet === 'function') ? (epEmitGet('aioros') || {}) : {};
    return {
      endereco: e.end, telefone: e.tel, socio_adm: e.socio,
      engenheiro_nome: e.engNome, engenheiro_cpf: e.engCpf, engenheiro_crea: e.engCrea, engenheiro_rg: e.engRg, engenheiro_nacionalidade: e.engNac,
      engenheiro_estado_civil: e.engEc, engenheiro_profissao: e.engProf, engenheiro_endereco: e.engEnd,
      tecnico_nome: e.tecNome, tecnico_cpf: e.tecCpf, tecnico_rg: e.tecRg, tecnico_crt_cft: e.tecCrt, tecnico_nacionalidade: e.tecNac,
      tecnico_estado_civil: e.tecEc, tecnico_endereco: e.tecEnd, pix: e.pix, conta: e.conta,
    };
  }
  function limparEmpresa(o) { var r = {}; Object.keys(o).forEach(function (k) { if (typeof o[k] === 'string' && o[k].trim()) r[k] = o[k].trim().slice(0, 160); }); return r; }

  function gerarPapel(tipo, extra, botao) {
    var pedido = { tipo: tipo, empresa: limparEmpresa(empresaDoAparelho()) };
    Object.keys(extra || {}).forEach(function (k) { pedido[k] = extra[k]; });
    botao.disabled = true; O.msg = '';
    return api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + '/papel', 'POST', pedido, 30000).then(function (r) {
      botao.disabled = false;
      if (r.status === 200 && r.json.ok !== false) {
        O.faltaGerar = null; O.papelMsg = null;
        imprimir(r.json.conteudo, r.json.formato, r.json.titulo, (tipo === 'procuracao' ? 'Gerada' : 'Gerado') + ' agora. Esta é a cópia guardada.');
        carregarObra(); return { ok: true };
      }
      var m = msgDe(r, 'Não consegui gerar agora.');
      // Contrato e procuração: a frase da api fica no bloco, com o caminho para o que falta (409 traz `falta`: venda e/ou cliente). O recibo segue no aviso.
      // Só a recusa 409 com `falta` trava o Gerar (até a venda ou o cliente fechar). Queda de rede, 500, 403 e 413 só avisam, e o botão segue valendo.
      var falta = r.status === 409 && r.json && Array.isArray(r.json.falta) ? r.json.falta : [];
      if (tipo !== 'recibo' && falta.length > 0) { O.faltaGerar = { card: String(O.card), tipo: tipo, texto: m, falta: falta }; if (O.cadAb) delete O.cadAb[String(O.card)]; desenharObra(); setTimeout(function () { irPara('jor-s-papeis'); }, 0); return { ok: false, erro: m }; }
      toast(m); return { ok: false, erro: m };
    });
  }

  function reciboDialogo(d, botao) {
    var pg0 = d.venda && d.venda.pagamento && d.venda.pagamento[0];
    var hoje = d.hoje;
    dialogo('Recibo', function (c) {
      var num = el('input', 'jor-in'); num.type = 'text'; num.maxLength = 40; num.setAttribute('aria-label', 'Número do recibo');
      num.value = (d.codigo ? d.codigo.replace('#', '') : 'S/N') + '/' + String(hoje).slice(0, 4);
      var forma = el('select', 'jor-sel'); forma.setAttribute('aria-label', 'Forma');
      [['pix', 'Pix'], ['ted', 'TED'], ['boleto', 'Boleto'], ['cartao', 'Cartão'], ['financiamento', 'Financiamento'], ['dinheiro', 'Dinheiro']].forEach(function (o) { var op = el('option', '', o[1]); op.value = o[0]; forma.appendChild(op); });
      forma.value = pg0 ? pg0.forma : 'pix';
      var data = el('input', 'jor-in'); data.type = 'date'; data.value = hoje; data.setAttribute('aria-label', 'Data do pagamento');
      var val = el('input', 'jor-in'); val.type = 'text'; val.inputMode = 'decimal'; val.setAttribute('aria-label', 'Valor pago'); val.value = pg0 ? (pg0.valor_centavos / 100).toFixed(2).replace('.', ',') : '';
      var info = el('p', 'jor-erro'); info.setAttribute('role', 'status');
      add(c, el('label', 'jor-nota', 'Número do recibo'), num, el('label', 'jor-nota', 'Pagamento'), forma, data, val, info);
      return { foco: val };
    }, 'Gerar', function (b, c) {
      var ins = c.querySelectorAll('input'); var sel = c.querySelector('select'); var info = c.querySelector('.jor-erro');
      var txt = ins[2].value; var cent = (typeof Financeiro !== 'undefined' && Financeiro.centavosDeTexto) ? Financeiro.centavosDeTexto(txt) : Math.round(Number(String(txt).replace(/\./g, '').replace(',', '.')) * 100);
      if (!(cent > 0)) { info.textContent = 'Diga o valor pago.'; return; }
      b.disabled = true;
      gerarPapel('recibo', { recibo: { numero: ins[0].value.trim(), pagamentos: [{ forma: sel.value, data: ins[1].value, valor_centavos: cent }] } }, botao).then(function (r) {
        if (r.ok) fecharDlg(); else { b.disabled = false; info.textContent = r.erro; }
      });
    });
  }

  function tentarNumero(novo, botao) {
    botao.disabled = true;
    api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card) + '/numero', 'POST', novo ? { novo: true } : {}, 200000).then(function (r) {
      botao.disabled = false;
      if (r.status === 200 && r.json.ok !== false) toast('Número ' + r.json.codigo + '.'); else toast(msgDe(r, 'Não consegui dar o número agora.'));
      carregarObra();
    });
  }

  // ── Impressão dos papéis ────────────────────────────────────────────────────
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  /** O recibo é texto: título em maiúscula, CLÁUSULA, régua de assinatura de _, itens a) e -, linha em branco, separador ═. Tudo ESCAPADO. */
  function textoParaHtml(texto) {
    var blocos = [];
    String(texto).split(/\r?\n/).forEach(function (linha, i) {
      var t = linha.trim();
      if (!t) return;
      if (/^[═=\-_]{4,}$/.test(t) && t.indexOf('_') < 0) { blocos.push('<hr>'); return; }
      if (/^_{5,}/.test(t)) { blocos.push('<div class="rg"></div>'); return; }
      if (i === 0 || (t === t.toUpperCase() && t.length < 70 && /[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/.test(t))) { blocos.push((i === 0 ? '<h1>' : '<h2>') + esc(t) + (i === 0 ? '</h1>' : '</h2>')); return; }
      if (/^CL[ÁA]USULA/i.test(t)) { blocos.push('<h2>' + esc(t) + '</h2>'); return; }
      blocos.push('<p>' + esc(t) + '</p>');
    });
    return blocos.join('');
  }
  function imprimir(conteudo, formato, titulo, sub) {
    var antigo = document.getElementById('jor-papel'); if (antigo) antigo.remove();
    var logo = location.origin + '/gerador/logo.png';
    var html;
    if (formato === 'html') {
      var txt = String(conteudo); var estilo = ''; var m = /<style[\s\S]*?<\/style>/i.exec(txt);
      if (m) { estilo = m[0]; txt = txt.replace(m[0], ''); }
      html = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>' + esc(titulo) + '</title>' + estilo.split('{{LOGO}}').join(logo)
        + '<style>@page{size:A4 portrait;margin:1.5cm}html,body{margin:0;background:#fff}</style></head><body>' + txt.split('{{LOGO}}').join(logo) + '</body></html>';
    } else {
      html = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>' + esc(titulo) + '</title><style>@page{size:A4 portrait;margin:1.5cm}html,body{margin:0;background:#fff}'
        + 'body{font:13px/1.55 Georgia,serif;color:#111;padding:8px}h1{font-size:18px;text-align:center;margin:0 0 14px}h2{font-size:14px;margin:14px 0 6px}p{margin:0 0 8px;text-align:justify}hr{border:0;border-top:1px solid #111;margin:12px 0}.rg{border-bottom:1px solid #111;width:60%;margin:28px auto 4px}</style></head><body>'
        + textoParaHtml(conteudo) + '</body></html>';
    }
    var ov = el('div', 'ep-prev-bg'); ov.id = 'jor-papel'; ov.style.display = 'flex'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', titulo);
    var bar = el('div', 'ep-prev-bar'); var tt = el('div', 'ep-prev-tit', titulo); if (sub) tt.appendChild(el('span', 'jor-prev-sub', sub)); bar.appendChild(tt);
    var ac = el('div', 'ep-prev-acoes');
    var fr = document.createElement('iframe'); fr.title = titulo; fr.setAttribute('sandbox', 'allow-same-origin allow-modals');
    fr.style.cssText = 'width:100%;height:297mm;border:0;background:#fff'; fr.srcdoc = html;
    add(ac, btn('Imprimir / PDF', 'jor-btn-pri', function () { if (fr.contentWindow) { fr.contentWindow.focus(); fr.contentWindow.print(); } }), btn('Fechar', '', function () { ov.remove(); }));
    bar.appendChild(ac); ov.appendChild(bar);
    var sc = el('div', 'ep-prev-scroll'); var pal = el('div', 'ep-prev-palco'); var fo = el('div', 'ep-prev-folha'); fo.appendChild(fr);
    pal.appendChild(fo); sc.appendChild(pal); ov.appendChild(sc);
    ov.addEventListener('click', function (e) { if (e.target === ov) ov.remove(); });
    document.body.appendChild(ov);
  }

  // ── Etapa 3 ─────────────────────────────────────────────────────────────────
  function patch(corpoPedido, aviso) {
    return api('/gerador/jornada-solar/obra/' + encodeURIComponent(O.card), 'PATCH', corpoPedido).then(function (r) {
      if (r.status === 200 && r.json.ok !== false) { carregarObra(); return true; }
      toast(msgDe(r, aviso || 'Não consegui agora.')); return false;
    });
  }
  // ── O número da obra (passo 2) ─────────────────────────
  function blocoNumero(d) {
    var b4 = el('div');
    var ne = d.numero.estado;
    if (ne === 'tem') b4.appendChild(el('p', 'jor-ok', 'Nasceu ' + d.numero.codigo + ', com o contrato e a procuração assinados.'));
    else if (ne === 'cancelada') b4.appendChild(el('p', 'jor-nota', 'Venda cancelada não ganha número.'));
    else if (ne === 'falta_papeis') b4.appendChild(el('p', 'jor-nota', 'Nasce sozinho quando o contrato e a procuração assinados estiverem anexados.'));
    else if (ne === 'pronto' || ne === 'falhou') {
      var motivos = { trello: 'o Trello não respondeu', trello_grande: 'o quadro do Trello é grande demais', lento: 'o Trello está lento', ocupado: 'outra pessoa estava gravando', sem_credencial: 'falta a chave do Trello', sem_segredo: 'falta a chave de assinatura', banco: 'o banco não respondeu', sequencia: 'a sequência acabou' };
      b4.appendChild(el('p', 'jor-erro', ne === 'falhou' ? 'Não consegui dar o número agora (' + (motivos[d.numero.motivo] || 'tente de novo') + ').' : 'Os dois papéis assinados estão anexados. O número ainda não saiu.'));
      if (d.pode.numero) { var bn = btn('Tentar o número de novo', '', function () { tentarNumero(false, bn); }); b4.appendChild(bn); }
    } else if (ne === 'confirmar') {
      if (d.pode.numero_novo) {
        b4.appendChild(el('p', 'jor-aviso', 'Pode já estar na planilha.'));
        (d.numero.candidatos || []).forEach(function (cd) { b4.appendChild(el('p', 'jor-nota', cd.codigo + ' · ' + cd.cliente)); });
        var ac = el('div', 'jor-din-acoes');
        var bnn = btn('Criar o número novo', '', function () { tentarNumero(true, bnn); }); ac.appendChild(bnn);
        ac.appendChild(btn('Ligar a venda antiga', '', function () { abrirLigacoes(); }));
        b4.appendChild(ac);
      } else b4.appendChild(el('p', 'jor-nota', 'O Thiago confere a planilha antes de dar o número.'));
    }
    return b4;
  }
  // ── Passo 2 (id p3): contrato e assinaturas (o que foi gerado, os assinados, outros anexos e o número da obra) ───────────────────────
  function corpoP3(c) {
    var d = O.dados; var et = d.etapas[1];
    // Chega pronto (04/12/2026): o que foi gerado ou anexado no passo 1, com Ver e imprimir e Enviar ao cliente, e a venda fechada para ler.
    resumoParaAssinar(c, d);
    var sa = subTitulo('Devolvidos assinados'); sa.id = 'jor-s-assinados'; sa.tabIndex = -1; c.appendChild(sa);
    var gs = el('div', 'jor-fotos');
    gs.appendChild(cartaoAnexo(d, et, 'contrato_assinado', 'Contrato assinado', 'contrato_assinado'));
    gs.appendChild(cartaoAnexo(d, et, 'procuracao', 'Procuração assinada', 'procuracao'));
    c.appendChild(gs);
    c.appendChild(el('p', 'jor-nota', 'O contrato assinado fica arquivado aqui. Só a procuração segue para a homologação.' + (temSlot(d, 'contrato_externo') ? ' O contrato feito fora, depois de assinado, também entra aqui.' : '')));
    if (d.numero && d.numero.estado !== 'tem') { c.appendChild(subTitulo('Número da obra', etq('Automático', 'auto'))); c.appendChild(blocoNumero(d)); }
    c.appendChild(subTitulo('Outros anexos', etq('Opcional')));
    c.appendChild(listaVarios(d, et, { slot: 'outros', rotBase: 'Anexo', add: 'Adicionar anexo', item: null, titulo: '', cartaoVazio: false }));
  }

  // ── Passo 3 (id p4): vistoria (o formulário de jornada-obra.js, com os chips; o passo já diz o título) ───────────────────
  function corpoP4(c) {
    var d = O.dados;
    var w = el('div'); w.id = 'jor-s-vistoria'; c.appendChild(w);
    if (!window.Jornada.extras.vistoria) { w.appendChild(el('p', 'jor-erro', 'O relatório de vistoria não carregou. Atualize a página.')); return; }
    window.Jornada.extras.vistoria(w, d);
  }

  // ── Passo 4 (id p5): homologação ──────────────────────────────────────────────────────────────────────────────────────
  function corpoP5(c) {
    var d = O.dados; var et = d.etapas[2];
    // Com cartão no Trello a api manda `trello_homolog`; sem cartão ele é null (ou nem vem) e a tela pede os anexos à mão.
    var th = et && et.trello_homolog && typeof et.trello_homolog === 'object' ? et.trello_homolog : null;
    if (th) c.appendChild(blocoHomologTrello(d, et, th));
    var b1 = secao('Equipamento', itensPorChave(et, ['datasheet_modulo', 'datasheet_inversor', 'kmz']));
    var g = el('div', 'jor-fotos');
    g.appendChild(cartaoAnexo(d, et, 'datasheet_modulo', 'Datasheet da placa', 'datasheet_modulo'));
    g.appendChild(cartaoAnexo(d, et, 'datasheet_inversor', 'Datasheet do inversor', 'datasheet_inversor'));
    g.appendChild(cartaoAnexo(d, et, 'kmz', 'KMZ do local', 'kmz', ACEITA_KMZ));
    b1.appendChild(g); c.appendChild(b1);
    if (d.excedente === 'sim' && d.rateio) { var br = secao('Rateio do excedente', itensPorChave(et, ['rateio'])); corpoRateio(br); c.appendChild(br); }
    if (th) {
      // Com cartão: o engenheiro faz tudo no Trello e esta tela só espelha. Só o pagamento dele continua aqui.
      var be = secao('Pagamento do engenheiro'); corpoEngenheiro(be); c.appendChild(be);
      return;
    }
    // Sem cartão no Trello: anexar à mão. ART e protocolo ficam amarelos (não travam); o parecer é o que trava.
    var ba = secao('ART e engenheiro'); notaSituacao(ba, !!(d.slots.art && d.slots.art_comprovante), 'op'); corpoArt(ba); c.appendChild(ba);
    var bp = secao('Protocolo'); notaSituacao(bp, !!(d.protocolo && d.protocolo.numero && d.slots.protocolo), 'op'); corpoProtocolo(bp); c.appendChild(bp);
    var bq = secao('Parecer de acesso', itensPorChave(et, ['parecer'])); corpoParecer(bq); c.appendChild(bq);
    c.appendChild(blocoTrelloRelatorio(d, et));
  }
  /** Coloca no título da seção a situação do item: Completo, ou "Falta" em vermelho (ob) ou amarelo (op). */
  function notaSituacao(b, feito, nivel) {
    var t = b.firstChild; if (!t) return;
    t.appendChild(feito ? el('em', 'jor-etq jor-etq-ok', 'Completo') : el('em', 'jor-etq ' + (nivel === 'op' ? 'jor-etq-fp' : 'jor-etq-fo'), 'Falta'));
  }

  // ── Homologação lida do Trello (20/11/2026): o engenheiro marca a checklist e anexa no cartão; a api lê e a tela só mostra ──────────
  function semAcento(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  /** "às 14:32" no mesmo dia, "em 19/11 às 14:32" nos outros (horário de Brasília). */
  function atualizadoEm(iso) {
    var q = quando(iso); if (!q) return '';
    var hoje = quando(new Date().toISOString());
    return q.slice(0, 5) === hoje.slice(0, 5) ? q.slice(6) : 'em ' + q;
  }
  /** Quem concluiu a etapa, para a frase "por X". Só o Trello é citado (as outras frases da tela não mostram autor). */
  function porTrello(e) { return e && /^trello/i.test(String(e.concluida_por || '')) ? ' por Trello (engenharia)' : ''; }
  function linhaChecklist(it) {
    var feito = !!it.feito;
    var ob = !feito && /parecer.*aprovad/.test(semAcento(it.nome));
    var li = el('li', 'jor-hom-it' + (feito ? ' ok' : ''));
    var ck = el('span', 'jor-ck'); if (feito) ck.appendChild(icone('ok')); ck.setAttribute('aria-hidden', 'true'); li.appendChild(ck);
    li.appendChild(el('span', 'jor-hom-it-tx', it.nome));
    li.appendChild(el('span', 'jor-hom-sr', feito ? ', feito' : ', pendente'));
    if (ob) { li.appendChild(etqFalta('Falta', 'ob')); marcaFalta(li, 'ob'); }
    return li;
  }
  /** Um documento que vem do Trello: recebido (nome, data, Abrir) ou "Aguardando o engenheiro no Trello". `nivel`: 'ob' (vermelho) ou 'op' (amarelo). */
  function cartaoDocTrello(d, th, slot, rot, nivel, extra) {
    var imp = (Array.isArray(th.importados) ? th.importados : []).filter(function (x) { return x && x.slot === slot; }).pop() || null;
    var tem = !!imp || !!d.slots[slot];
    // Parecer anexado à mão (link no Trello ou arquivo de mais de 10 MB): vira o anexo comum, com Trocar e Apagar.
    if (slot === 'parecer_acesso' && !imp && d.slots[slot]) { var cm = el('div', 'jor-hom-doc'); var tm = el('div', 'jor-hom-doc-topo'); tm.appendChild(el('span', '', rot)); tm.appendChild(etq('Anexado à mão', 'ok')); cm.appendChild(tm); cm.appendChild(anexo(slot, rot, true, { compacto: true })); return cm; }
    var cf = el('div', 'jor-hom-doc');
    var tp = el('div', 'jor-hom-doc-topo'); tp.appendChild(el('span', '', rot));
    tp.appendChild(tem ? etq('Recebido', 'ok') : etqFalta(nivel === 'op' ? 'Opcional' : 'Falta', nivel)); cf.appendChild(tp);
    marcaFalta(cf, tem ? '' : nivel);
    if (tem) {
      var arq = arquivoDoSlot(slot);
      var ok = el('div', 'jor-anexo-ok'); var mini = el('span', 'jor-anexo-mini'); mini.appendChild(icone('doc')); ok.appendChild(mini);
      var leg = el('span', 'jor-anexo-leg'); leg.appendChild(el('b', '', (imp && imp.nome) || (arq && (arq.nome || arq.rotulo)) || 'Anexado'));
      var em = imp && imp.em ? quando(imp.em) : (arq && arq.em ? dataBr(arq.em) : ''); if (em) leg.appendChild(el('small', '', em));
      if (imp) leg.appendChild(veio({ rotulo: 'Trello' }));
      ok.appendChild(leg);
      var url = arq && arq.url; if (url && /^https:\/\//.test(String(url))) { var ab = el('a', 'jor-anexo-trocar', 'Abrir'); ab.href = url; ab.target = '_blank'; ab.rel = 'noopener noreferrer'; ab.setAttribute('aria-label', 'Abrir ' + rot); ok.appendChild(ab); }
      cf.appendChild(ok);
    } else if (!extra) {
      cf.appendChild(el('p', 'jor-nota jor-hom-espera', 'Aguardando o engenheiro no Trello.'));
      if (slot === 'parecer_acesso') {
        // Caminho pequeno: só o parecer. Sem formulário de protocolo.
        if (O.parecerMao === O.card) { cf.appendChild(el('p', 'jor-nota', 'Anexe aqui o parecer se ele estiver como link no Trello ou passar de 10 MB.')); cf.appendChild(anexo(slot, rot, false, { compacto: true })); }
        else { var lm = btn('Anexar o parecer à mão', 'jor-btn-link jor-hom-mao', function () { O.parecerMao = O.card; desenharObra(); }); cf.appendChild(lm); }
      }
    }
    if (extra) cf.appendChild(extra);
    return cf;
  }
  /** Número e data do protocolo: só leitura, preenchidos pela leitura do documento. Vazio: "Aguardando o engenheiro no Trello". */
  function camposProtocolo(d) {
    var p = d.protocolo || {}; var g = el('div', 'jor-campos jor-hom-campos');
    function lei(rot, val) { var v = el('div', 'jor-campo-lei' + (val ? '' : ' falta'), val || 'Aguardando o engenheiro no Trello'); return campoRot(rot, v); }
    g.appendChild(lei('Número do protocolo', p.numero ? String(p.numero) : ''));
    g.appendChild(lei('Data do protocolo', p.em ? dataBr(p.em) : ''));
    return g;
  }
  function blocoHomologTrello(d, et, th) {
    var b = el('div', 'jor-bloco');
    var lista = (Array.isArray(th.checklist) ? th.checklist : []).filter(function (x) { return x && x.nome; });
    var feitos = lista.filter(function (x) { return x.feito; }).length;
    var h = el('div', 'jor-bloco-t'); h.appendChild(el('span', '', 'Homologação no Trello'));
    if (lista.length) h.appendChild(el('em', 'jor-etq' + (feitos === lista.length ? ' jor-etq-ok' : ''), feitos === lista.length ? 'Completo' : feitos + ' de ' + lista.length));
    b.appendChild(h);
    // Fonte: de quando é a leitura (ou por que falhou) e o caminho para o cartão.
    var fonte = el('div', 'jor-hom-fonte'); var txt = el('div', 'jor-hom-fonte-tx');
    var q = el('p', 'jor-hom-quando' + (th.erro ? ' jor-hom-falha' : ''));
    q.setAttribute('role', 'status');
    if (th.erro) { var er = String(th.erro).replace(/\s+/g, ' ').trim(); q.textContent = er.length > 110 ? er.slice(0, 107) + '…' : er; q.title = er; }
    else q.textContent = th.sincronizado_em && atualizadoEm(th.sincronizado_em) ? 'Atualizado ' + atualizadoEm(th.sincronizado_em) : 'Ainda não li o cartão.';
    txt.appendChild(q);
    txt.appendChild(el('p', 'jor-nota', et && et.concluida_em ? 'Concluída' + (dataCurta(et.concluida_em) ? ' em ' + dataCurta(et.concluida_em) : '') + porTrello(et) + '.' : 'O engenheiro marca e anexa no Trello. Aqui só aparece.'));
    fonte.appendChild(txt);
    var lk = linkFora(th.cartao_url || (d.trello && d.trello.url), 'Abrir no Trello', 'Abrir o cartão no Trello');
    if (lk) { lk.className = 'jor-btn'; fonte.appendChild(lk); }
    b.appendChild(fonte);
    // Checklist ENGENHARIA, só leitura.
    b.appendChild(subTitulo('Checklist da engenharia'));
    if (lista.length) { var ul = el('ul', 'jor-itens'); lista.forEach(function (it) { ul.appendChild(linhaChecklist(it)); }); b.appendChild(ul); }
    else b.appendChild(el('p', 'jor-nota', th.erro ? 'Sem leitura da checklist por enquanto.' : 'O cartão ainda não tem a checklist da engenharia.'));
    // Documentos que vieram do cartão: ART e protocolo em amarelo, o parecer em vermelho.
    b.appendChild(subTitulo('Documentos do Trello'));
    var docs = el('div', 'jor-hom-docs');
    docs.appendChild(cartaoDocTrello(d, th, 'art', 'ART', 'op'));
    docs.appendChild(cartaoDocTrello(d, th, 'protocolo', 'Protocolo da concessionária', 'op', camposProtocolo(d)));
    docs.appendChild(cartaoDocTrello(d, th, 'parecer_acesso', 'Parecer de acesso aprovado', 'ob'));
    b.appendChild(docs);
    // O relatório final mora aqui: com cartão existe um bloco só do Trello.
    relatorioFinalAcoes(b, d);
    return b;
  }
  function corpoRateio(c) {
    var d = O.dados;
    var bens = d.rateio.linhas.filter(function (l) { return l.papel === 'beneficiaria'; });
    c.appendChild(el('p', '', 'Esta usina manda excedente para ' + plural(bens.length, 'conta', 'contas') + ', além da geradora.'));
    var tb = el('table', 'jor-tbl');
    d.rateio.linhas.forEach(function (l) {
      var tr = el('tr'); [l.papel === 'geradora' ? 'Geradora' : 'Beneficiária', 'UC ' + l.uc, l.titular, l.endereco, l.pct === null ? '' : String(l.pct).replace('.', ',') + '%'].forEach(function (x) { tr.appendChild(el('td', '', x)); }); tb.appendChild(tr);
    });
    var rol = el('div', 'jor-rolar'); rol.appendChild(tb); c.appendChild(rol);
    c.appendChild(el('p', '', 'Total ' + String(d.rateio.total).replace('.', ',') + '%'));
    var cf = d.rateio_conferido && d.rateio_conferido.marca === d.rateio.marca;
    if (cf) c.appendChild(el('p', 'jor-ok', 'Conferido por ' + nomeBonito(d.rateio_conferido.por) + ' em ' + ddmm(String(d.rateio_conferido.conferido_em).slice(0, 10)) + '.'));
    else {
      var bc = btn('Conferi o rateio', 'jor-btn-pri', function () { bc.disabled = true; patch({ rateio_conferido: true }); });
      bc.disabled = !(d.rateio.total === 100 && d.pode.etapa3);
      if (!d.pode.etapa3) bc.title = 'Você não tem permissão para conferir o rateio.'; else if (d.rateio.total !== 100) bc.title = 'O rateio não soma 100%. Corrija os percentuais antes de conferir.';
      c.appendChild(bc);
    }
    c.appendChild(el('p', 'jor-nota', 'Confira no protocolo da Cemig antes de concluir.'));
    // O percentual de cada conta se muda no editor do quadro de documentos, que abre aqui mesmo.
    if (O.ratEdita) { emprestar(c, ['rat']); c.appendChild(btn('Fechar o editor', 'jor-btn-link', function () { O.ratEdita = false; desenharObra(); })); }
    else if (d.pode.etapa3) c.appendChild(btn('Mudar os percentuais', 'jor-btn-link', function () { O.ratEdita = true; desenharObra(); }));
  }
  function corpoArt(c) {
    var d = O.dados;
    c.appendChild(anexo('art', 'ART (documento)', !!d.slots.art, { nivel: 'op' })); c.appendChild(anexo('art_comprovante', 'Comprovante de pagamento da ART', !!d.slots.art_comprovante, { nivel: 'op' }));
    c.appendChild(subTitulo('Engenheiro, projeto elétrico'));
    corpoEngenheiro(c);
  }
  /** Pagamento do engenheiro (Pago, A pagar e o comprovante). Não trava a etapa. */
  function corpoEngenheiro(c) {
    var d = O.dados;
    var fe = el('div', 'jor-filtros'); fe.setAttribute('role', 'group'); fe.setAttribute('aria-label', 'Pagamento do engenheiro');
    [['pago', 'Pago'], ['a_pagar', 'A pagar']].forEach(function (o) {
      var b = el('button', 'jor-chip' + (d.engenheiro === o[0] ? ' on' : ''), o[1]); b.type = 'button'; b.disabled = !d.pode.etapa3; b.setAttribute('aria-pressed', d.engenheiro === o[0] ? 'true' : 'false');
      b.addEventListener('click', function () { patch({ engenheiro: o[0] }); }); fe.appendChild(b);
    });
    c.appendChild(fe); c.appendChild(anexo('projeto_comprovante', 'Comprovante do engenheiro', !!d.slots.projeto_comprovante, { nivel: 'op' }));
    c.appendChild(el('p', 'jor-nota', 'Pendente, o pagamento do engenheiro não trava a etapa. O comprovante entra aqui quando pagar.'));
  }
  function corpoProtocolo(c) {
    var d = O.dados;
    var num = el('input', 'jor-in'); num.type = 'text'; num.maxLength = 40; num.name = 'protocolo-numero'; num.autocomplete = 'off'; num.setAttribute('aria-label', 'Número do protocolo'); num.value = d.protocolo ? d.protocolo.numero : '';
    var dt = el('input', 'jor-in'); dt.type = 'date'; dt.name = 'protocolo-data'; dt.setAttribute('aria-label', 'Data do protocolo'); dt.value = d.protocolo ? d.protocolo.em : '';
    var sv = btn('Salvar', '', function () { sv.disabled = true; patch({ protocolo: { numero: num.value.trim(), em: dt.value } }).then(function () { sv.disabled = false; }); });
    sv.disabled = !d.pode.etapa3; if (!d.pode.etapa3) sv.title = 'Você não tem permissão para salvar o protocolo.'; num.disabled = !d.pode.etapa3; dt.disabled = !d.pode.etapa3;
    // O protocolo é informativo (amarelo): não trava a etapa.
    marcaFalta(num, d.protocolo && d.protocolo.numero ? '' : 'op');
    var g = el('div', 'jor-grade'); var lp = el('label', '', 'Protocolo'); lp.appendChild(num); var ld = el('label', '', 'Data do protocolo'); ld.appendChild(dt); var ls = el('div', 'jor-grade-bt'); ls.appendChild(sv); add(g, lp, ld, ls); c.appendChild(g);
    c.appendChild(anexo('protocolo', 'Print do protocolo', !!d.slots.protocolo, { nivel: 'op' }));
  }
  function corpoParecer(c) { c.appendChild(anexo('parecer_acesso', 'Parecer de acesso aprovado', !!O.dados.slots.parecer_acesso)); }

  // ── O Vendido pelo servidor (commit 3) ──────────────────────────────────────
  function vendido(card, linha) {
    return api('/gerador/vendas-solares/' + encodeURIComponent(String(card)) + '/vendido', 'POST', linha ? { linha: linha } : {}, 20000).then(function (r) {
      if (r.status === 200 && r.json && r.json.ok !== false) {
        // 200 com jornada:false e um aviso: o servidor gravou o VENDIDO mas não abriu a etapa 1. Quem clicou precisa ler o motivo.
        var aviso = (r.json.jornada === false && typeof r.json.aviso === 'string') ? r.json.aviso.trim() : '';
        if (aviso && typeof showToast === 'function') showToast(aviso, 9000);
        return { ok: true, historico: r.json.historico, jornada: r.json.jornada, aviso: aviso };
      }
      throw new Error(msgDe(r, 'Não consegui marcar a venda agora. Tente de novo.'));
    });
  }

  // Fase 2: os ajudantes que jornada-dinheiro.js e jornada-obra.js usam. Eles se registram em etapas, extras e dinheiro.
  var H = {
    api: api, el: el, add: add, btn: btn, icone: icone, ddmm: ddmm, reais: reais, rs: rs, cents: cents, nomeBonito: nomeBonito, plural: plural, esc: esc,
    anexo: anexo, blocoTitulo: blocoTitulo, comReserva: comReserva, etq: etq, marcaFalta: marcaFalta, etqFalta: etqFalta, exigido: exigido, quando: quando, cidadeUF: cidadeUF, campoRot: campoRot, subTitulo: subTitulo, dialogo: dialogo, dialogoMotivo: dialogoMotivo, fecharDlg: fecharDlg, toast: toast, releia: releia, imprimir: imprimir,
    empresaDoAparelho: empresaDoAparelho, msgDe: msgDe, corpo: corpo, abrirLista: abrirLista, desenhar: desenharObra, recarregar: function () { return carregarObra(); },
    ficha: function () { return O.ficha; }, sugs: sugs, veio: veio,
    atual: atualEtapa, O: function () { return O; }, gerarPapel: gerarPapel, rotEtapa: rotEtapa, irAba: irAba,
  };
  // ── O Anexador fora da jornada solar (14/12/2026): o eletroposto monta o MESMO bloco no diálogo dele ──
  // O bloco mora no estado `O` da jornada solar (card, lista, desenho). `montar` guarda o que estava lá, aponta `O` para o card do eletroposto (linha `eletroposto`: rota,
  // tipos e textos próprios, sem caixa, compra nem Trello) e `soltar` devolve tudo como estava. O quadro dos documentos (`vdcDetalhe`) é montado por quem chama, no mesmo card.
  var ANEXADOR_SALVO = null;
  function anexadorSoltar() {
    var ant = ANEXADOR_SALVO; if (!ant) return;
    ANEXADOR_SALVO = null;
    if (O.anx) anxSoltarUrls(O.anx, true);
    O.card = ant.card; O.anx = ant.anx; O.anxPinta = ant.anxPinta; O.anxLinha = ant.anxLinha; O.anxAoMover = ant.anxAoMover;
  }
  /** `{ linha: 'eletroposto', card, aoMover(resposta) }`. Devolve o bloco pronto (ou null se o pedido não é do eletroposto). */
  function anexadorMontar(opc) {
    if (!opc || opc.linha !== 'eletroposto' || !/^\d{1,12}$/.test(String(opc.card))) return null;
    injetarCss();
    anexadorSoltar();
    ANEXADOR_SALVO = { card: O.card, anx: O.anx, anxPinta: O.anxPinta, anxLinha: O.anxLinha, anxAoMover: O.anxAoMover };
    O.card = String(opc.card); O.anx = null; O.anxPinta = null; O.anxLinha = 'eletroposto'; O.anxAoMover = typeof opc.aoMover === 'function' ? opc.aoMover : null;
    var raiz = el('div', 'jor'); var bloco = blocoAnexador(); raiz.appendChild(bloco);
    return raiz;
  }
  window.Jornada = { abrirLista: abrirLista, abrirObra: abrirObra, vendido: vendido, h: H, etapas: {}, extras: {}, dinheiro: null, anexador: { montar: anexadorMontar, soltar: anexadorSoltar } };

  // Link de entrada: /gerador/?obra=<id>. Depois do Início, com o modo app ligado.
  document.addEventListener('DOMContentLoaded', function () {
    setTimeout(function () {
      try {
        var q = new URLSearchParams(location.search).get('obra');
        if (!q || !/^\d{1,12}$/.test(q) || document.documentElement.dataset.mode !== 'app') return;
        history.replaceState(null, '', location.pathname + location.hash);
        if (typeof navClientesSolar === 'function') navClientesSolar(q);
      } catch (e) { /* sem parâmetro */ }
    }, 0);
  });
})();
