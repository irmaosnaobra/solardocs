/* Jornada do eletroposto "chave na mao": a lista de Clientes e a página do cliente, na aba Eletroposto > Clientes do /gerador.
 * 15/12/2026: no MESMO padrão da jornada da solar (jornada.js): cabeçalho, "Anexar arquivos" no topo, barra de abas (Resumo + um passo por etapa),
 * Resumo com Cliente, Venda, Andamento e Documentos recebidos, e cada passo com os itens, o "Para concluir, falta:" e UM botão de concluir.
 * Cada informação aparece uma vez. As etapas, os itens e o total vêm da API (nada de número de etapa fixo aqui). Script clássico, um IIFE.
 * Expõe window.JornadaEp = { abrirLista, abrirObra, sair }. A API é /gerador/jornada-ep/* (api/src/routes/geradorJornadaEletroposto*.ts).
 * Funções do index.html buscadas na hora, sempre com typeof: vdcFetch, admOk, vdcDetalhe, vdcFechar, vdcAnexar, vdcTrocarEnviar, vdcRecarregarDocs, vdcRotuloSlot,
 * showToast, epContratoDaJornada. Da solar só se usa o que ela exporta: Jornada.anexador (montar/soltar) e Jornada.h.O (para soltar com segurança).
 * O DOM é montado com createElement e textContent (nada de HTML vindo do servidor).
 * Cor só por var(--n-*) e var(--io-*). Fora do visual novo os tokens não existem: cada um leva uma cor de sistema (Canvas, CanvasText...) de reserva.
 * O CSS da solar só é injetado quando a solar abre, então os blocos daqui espelham os mesmos valores com o prefixo jep-. */
(function () {
  'use strict';

  var L = { dados: null, aba: 'ativas', filtro: 'todas', busca: '', consultor: '', painel: false, carregando: false, erro: '' };
  var O = {
    chave: null, obra: null, erro: '', aba: 'resumo', msg: '', faltam: null, ocupado: false, seq: 0,
    envio: {}, erroSlot: {},                       // envio por item (slot) e o erro do último envio dele
    vdcNo: null, vdcAlvo: null, vdcCard: '',       // o quadro dos documentos, montado e escondido (o anexador e os anexos por linha usam ele)
    anxNo: null, anxCard: '',                      // o bloco "Anexar arquivos" da solar, montado uma vez por cliente
    reler: 0, esperaDocs: 0
  };
  var SEQ_LISTA = 0;
  var TOTAL_VISTO = 0;   // o total de etapas da última obra aberta: a lista usa enquanto a API dela não manda o total

  // ── Rede ───────────────────────────────────────────────────────────────────
  function api(rota, metodo, corpo, ms) {
    if (typeof vdcFetch !== 'function') return Promise.resolve({ status: 0, json: null });
    return vdcFetch(rota, metodo, corpo, ms).then(function (r) { return { status: r.status, json: r.json || {} }; });
  }
  var RECUSAS = {
    portao_incompleto: 'Ainda faltam itens deste passo.', nao_e_a_atual: 'Este já não é o passo da vez. Atualizei a tela.', ja_concluida: 'Todas as etapas já foram concluídas.',
    etapa_concluida: 'Este passo já foi concluído.', cancelada: 'A venda está cancelada.', sem_etapa: 'Não há passo aberto.', nao_esta_cancelada: 'A venda não está cancelada.',
    ja_cancelada: 'A venda já está cancelada.', data_fora_da_etapa: 'Esta data não é deste passo.', nao_existe: 'Cliente não encontrado.'
  };
  function msgDe(r, padrao) {
    if (r.status === 401) return 'Sua sessão terminou. Entre de novo no Gerador.';
    if (r.status === 0) return 'Sem conexão. Tente de novo.';
    if (r.json && typeof r.json.error === 'string' && r.json.error) return r.json.error;
    if (r.json && r.json.recusa && RECUSAS[r.json.recusa]) return RECUSAS[r.json.recusa];
    return padrao;
  }
  function deuCerto(r) { return r.status === 200 && r.json && r.json.ok !== false; }
  function toast(t) { if (typeof showToast === 'function') { try { showToast(t); } catch (e) { /* sem toast */ } } }
  function eAdm() { return typeof admOk === 'function' && admOk(); }

  // ── DOM e formatos ─────────────────────────────────────────────────────────
  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined && txt !== null) e.textContent = String(txt);
    return e;
  }
  function add(pai) { for (var i = 1; i < arguments.length; i++) { if (arguments[i]) pai.appendChild(arguments[i]); } return pai; }
  function btn(txt, cls, fn) {
    var b = el('button', 'jep-btn' + (cls ? ' ' + cls : ''), txt); b.type = 'button';
    if (fn) b.addEventListener('click', fn);
    return b;
  }
  function etq(txt, tipo) { return el('span', 'jep-etq' + (tipo ? ' jep-etq-' + tipo : ''), txt); }
  function srTxt(t) { return el('span', 'jep-vh', t); }
  var SVG = 'http://www.w3.org/2000/svg';
  function iconeOk() {
    var s = document.createElementNS(SVG, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '14'); s.setAttribute('height', '14'); s.setAttribute('aria-hidden', 'true');
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2.6'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    var p = document.createElementNS(SVG, 'path'); p.setAttribute('d', 'M5 12.5l4.5 4.5L19 7.5'); s.appendChild(p); return s;
  }
  function corpo() { return document.getElementById('jep-corpo'); }
  function dataBr(iso) { var s = String(iso || ''); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : s; }
  function ddmm(iso) { var s = String(iso || ''); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(8, 10) + '/' + s.slice(5, 7) : s; }
  /** O dia (AAAA-MM-DD) de Brasília de um instante ISO: o slice(0, 10) erraria o dia à noite. */
  function dia(iso) {
    var d = new Date(iso); if (isNaN(d.getTime())) return String(iso || '').slice(0, 10);
    try { return d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); } catch (e) { return d.toISOString().slice(0, 10); }
  }
  function hoje() {
    try { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); } catch (e) { return new Date().toISOString().slice(0, 10); }
  }
  function reais(c) {
    var n = Math.round(Number(c) || 0); var neg = n < 0; if (neg) n = -n;
    var r = String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '-' : '') + 'R$ ' + r + ',' + ('0' + (n % 100)).slice(-2);
  }
  function numBr(n) { return String(n).replace('.', ','); }
  function nomeBonito(n) { n = String(n || ''); return n ? n.charAt(0).toUpperCase() + n.slice(1) : ''; }
  function plural(n, a, b) { return n + ' ' + (n === 1 ? a : b); }
  function minus(t) { t = String(t || ''); return t ? t.charAt(0).toLowerCase() + t.slice(1) : ''; }
  /** Data ISO vira dd/mm/aaaa; texto como "dia útil 15" passa como está. */
  function dataOuTexto(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? dataBr(s) : String(s || ''); }
  /** Texto de dinheiro em centavos. null = vazio, NaN = não entendi. Aceita 1.234,56 e 1234.56. */
  function centavosDe(txt) {
    var t = String(txt === undefined || txt === null ? '' : txt).replace(/R\$/gi, '').replace(/\s/g, '');
    if (!t) return null;
    if (t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(t)) return NaN;
    return Math.round(Number(t) * 100);
  }
  function centavosParaTexto(c) { return c === null || c === undefined ? '' : (Math.round(c) / 100).toFixed(2).replace('.', ','); }
  /** Número comum (kW, kWp, A, %). null = vazio, NaN = não entendi. */
  function numeroDe(txt) {
    var t = String(txt === undefined || txt === null ? '' : txt).replace(/\s/g, '').replace(',', '.');
    if (!t) return null;
    if (!/^\d+(\.\d+)?$/.test(t)) return NaN;
    return Number(t);
  }

  var GATILHOS = [['assinatura', 'Assinatura do contrato'], ['emissao_nf', 'Emissão das notas'], ['entrega_material', 'Entrega dos materiais'], ['fim_obra', 'Finalização da obra']];
  var ROT_GATILHO = {}; GATILHOS.forEach(function (g) { ROT_GATILHO[g[0]] = g[1]; });
  var MOTIVOS = [['cliente', 'Cliente'], ['cemig', 'Cemig'], ['fornecedor', 'Fornecedor'], ['banco', 'Banco']];
  var ROT_MOTIVO = {}; MOTIVOS.forEach(function (m) { ROT_MOTIVO[m[0]] = m[1]; });
  /** Itens `dado` que não se preenchem no formulário da venda: têm o próprio caminho. */
  var DADO_PROPRIO = { contrato_numero: 'Sai pelo botão Gerar contrato.', dia_zero: 'Você informa ao concluir este passo.', termo_data: 'Você informa ao concluir este passo.' };
  /** Itens que a tela pede na hora de concluir (não entram no "falta"). */
  var NA_CONCLUSAO = { dia_zero: 1, termo_data: 1 };
  var ACEITA = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf';

  // ── CSS (cor só por token; a reserva é uma cor de sistema) ─────────────────
  var RESERVA = {
    '--n-tx': 'CanvasText', '--n-tx2': 'GrayText', '--n-tx3': 'GrayText', '--n-sf': 'Canvas', '--n-sf2': 'Canvas', '--n-sf3': 'Canvas', '--n-bd': 'GrayText', '--n-bd2': 'GrayText', '--n-bg': 'Canvas',
    '--n-inv': 'Canvas', '--io-borda-campo': 'GrayText', '--io-titulo': 'CanvasText', '--io-azul': 'Highlight', '--io-azul-tx': 'LinkText', '--io-azul-sf': 'Canvas',
    '--io-marcado': 'Highlight', '--io-amarelo': 'Mark', '--io-amarelo-forte': 'Mark', '--io-amarelo-sf': 'Mark', '--io-tinta': 'MarkText', '--io-ok': 'green', '--io-ok-tx': 'green', '--io-ok-sf': 'Canvas',
    '--io-ok-fg': 'green', '--io-ok-bd': 'green', '--io-er': 'firebrick', '--io-er-tx': 'firebrick', '--io-er-sf': 'Canvas', '--io-er-bd': 'firebrick', '--io-ambar-tx': 'saddlebrown',
    '--io-ambar-bd': 'saddlebrown', '--io-av-sf': 'Canvas', '--io-av-tx': 'saddlebrown', '--io-fonte': 'inherit', '--sombra': 'none', '--ioc-sel': 'none'
  };
  function comReserva(css) { return css.replace(/var\((--[a-z0-9-]+)\)/g, function (m, k) { return RESERVA[k] ? 'var(' + k + ',' + RESERVA[k] + ')' : m; }); }

  function injetarCss() {
    if (document.getElementById('jep-css')) return;
    var css = [
      '.jep{color:var(--n-tx);font-family:var(--io-fonte);font-size:14px;line-height:1.5;font-variant-numeric:tabular-nums;max-width:1180px;margin:0 auto}',
      '.jep *{box-sizing:border-box}',
      // Visual antigo: o app é escuro e os tokens não existem. A tela vira uma folha clara, para o texto nunca ficar preto sobre preto.
      'html:not(.io2) .jep{background:var(--n-sf,Canvas);color:var(--n-tx,CanvasText);border-radius:12px;padding:16px}',
      '.jep [hidden],.jep-dlg [hidden]{display:none!important}',
      '.jep-vh{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}',
      '.jep button,.jep a,.jep-dlg button,.jep-aba,.jep-segb{touch-action:manipulation;-webkit-tap-highlight-color:transparent}',
      '.jep-dlg,.jep-dlg>div{overscroll-behavior:contain}',
      '.jep h2,.jep h3,.jep h4{margin:0;color:var(--io-titulo)}',
      '.jep-topo{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:0 0 12px}',
      '.jep-topo h2{font-size:20px;font-weight:700;line-height:1.2;margin-right:auto}',
      '.jep-in,.jep-sel,.jep-ta{width:100%;min-height:44px;padding:8px 12px;border:1px solid var(--io-borda-campo);border-radius:10px;background-color:var(--n-sf);color:var(--n-tx);font:inherit;font-size:14px;font-weight:500;max-width:100%}',
      '.jep-in::placeholder,.jep-ta::placeholder{color:var(--n-tx3)}',
      '.jep-in:focus-visible,.jep-sel:focus-visible,.jep-ta:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:1px}',
      '.jep-in:disabled,.jep-sel:disabled{background-color:var(--n-sf3);color:var(--n-tx3);cursor:not-allowed}',
      '.jep-busca{width:280px;margin-left:auto;border-radius:999px}',
      '.jep-sel{width:auto;min-width:150px;-webkit-appearance:none;appearance:none;cursor:pointer;background-image:var(--ioc-sel);background-repeat:no-repeat;background-position:right 12px center;background-size:16px;padding-right:36px}',
      '.jep-ta{min-height:76px;resize:vertical;line-height:1.5}',
      // Caixa de marcar: a área de toque é de 44 px (o !important vence a regra do io2 que a fixa em 24 px com ids).
      '.jep input[type=checkbox]{-webkit-appearance:none;appearance:none;position:relative;flex:0 0 44px;width:44px!important;height:44px!important;margin:0 -10px;border:0;background:transparent;cursor:pointer}',
      '.jep input[type=checkbox]::before{content:"";position:absolute;left:10px;top:10px;width:24px;height:24px;border:2px solid var(--n-tx2);border-radius:6px;background:var(--n-sf)}',
      '.jep input[type=checkbox]:checked::before{background:var(--io-ok);border-color:var(--io-ok)}',
      '.jep input[type=checkbox]:checked::after{content:"";position:absolute;left:19px;top:14px;width:6px;height:12px;border:solid var(--n-inv);border-width:0 2.4px 2.4px 0;transform:rotate(45deg)}',
      '.jep input[type=checkbox]:disabled{cursor:not-allowed;opacity:.6}',
      '.jep input[type=checkbox]:focus-visible::before{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jep-dlg input[type=checkbox]{-webkit-appearance:none;appearance:none;flex:0 0 24px;width:24px;height:24px;margin:0;border:1.5px solid var(--io-borda-campo);border-radius:6px;background:var(--n-sf);display:inline-grid;place-content:center;cursor:pointer}',
      '.jep-dlg input[type=checkbox]:checked{background:var(--io-azul);border-color:var(--io-azul)}',
      '.jep-dlg input[type=checkbox]:checked::after{content:"";width:6px;height:11px;border:solid var(--n-inv);border-width:0 2.2px 2.2px 0;transform:rotate(45deg) translate(-1px,-1px)}',
      '.jep-dlg input[type=checkbox]:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      // Botões (os mesmos valores do .jor-btn da solar)
      '.jep-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:1px solid var(--n-bd2);background:var(--n-sf);color:var(--n-tx);border-radius:10px;padding:8px 16px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;min-height:40px;text-decoration:none;white-space:nowrap}',
      '.jep-btn:hover:not(:disabled){background:var(--n-sf3)}',
      '.jep-btn:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jep-btn:disabled{cursor:not-allowed;background:var(--n-sf3);border-color:var(--n-bd);color:var(--n-tx3)}',
      '.jep-btn-pri{background:var(--io-amarelo);border-color:var(--io-amarelo);color:var(--io-tinta)}',
      '.jep-btn-pri:hover:not(:disabled){background:var(--io-amarelo-forte);border-color:var(--io-amarelo-forte);color:var(--io-tinta)}',
      '.jep-btn-grande{min-height:48px;padding:10px 20px;border-radius:12px;font-size:15px}',
      '.jep-btn-link,.jep-btn-disc{min-height:32px;padding:4px 12px;border-radius:8px;font-size:13px;font-weight:600;background:transparent;border-color:var(--n-bd);color:var(--n-tx2)}',
      '.jep-btn-link:hover:not(:disabled),.jep-btn-disc:hover:not(:disabled){background:var(--n-sf3);color:var(--n-tx)}',
      '.jep-btn-er{color:var(--io-er-tx);border-color:var(--io-er-bd)}',
      '.jep-cartao{min-width:0;background:var(--n-sf);border:1px solid var(--n-bd);border-radius:12px;box-shadow:var(--sombra)}',
      '.jep-nota{color:var(--n-tx2);font-size:13px;margin:8px 0}',
      '.jep-erro{color:var(--io-er-tx);font-weight:600;margin:6px 0}',
      '.jep-faixa{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;border:1px solid var(--io-er-bd);background:var(--io-er-sf);color:var(--io-er-tx);border-radius:12px;padding:12px 14px;margin:0 0 12px;font-weight:600}',
      '.jep-faixa>span{flex:1 1 260px}',
      '.jep-aviso{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;border:1px solid var(--io-ambar-bd);background:var(--io-av-sf);color:var(--io-ambar-tx);border-radius:10px;padding:8px 12px;margin:0 0 12px}',
      '.jep-aviso>span{flex:1 1 260px}',
      '.jep-aviso ul{margin:6px 0 0;padding-left:20px;font-weight:500}',
      '.jep-etq{display:inline-flex;align-items:center;padding:1px 10px;border-radius:999px;background:var(--n-sf3);color:var(--n-tx2);font-size:12px;font-weight:600;line-height:1.6;white-space:nowrap}',
      '.jep-etq-ok{background:var(--io-ok-sf);color:var(--io-ok-fg)}',
      '.jep-etq-av{background:var(--io-av-sf);color:var(--io-ambar-tx)}',
      '.jep-etq-er{background:var(--io-er);color:var(--n-inv)}',
      '.jep-etq-vez{background:var(--io-amarelo-sf);color:var(--io-titulo)}',
      // Lista vazia, erro e esqueleto
      '.jep-vazio-p{padding:32px 16px;text-align:center;color:var(--n-tx2);border:1px dashed var(--n-bd2);border-radius:12px;background:var(--n-sf)}',
      '.jep-vazio-p b{display:block;margin:0 0 4px;font-size:15px;color:var(--io-titulo)}',
      '.jep-vazio-p span{display:block;max-width:440px;margin:0 auto;font-size:13px}',
      '.jep-esq-t{margin:0 0 10px;font-size:13px;font-weight:600;color:var(--n-tx2)}',
      '.jep-esq-c{display:flex;flex-direction:column;gap:10px;padding:14px 16px;margin:0 0 10px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jep-esq-l{display:block;height:12px;border-radius:6px;background:var(--n-sf3);animation:jep-pulso 1.2s ease-in-out infinite alternate}',
      '.jep-esq-l.g{height:16px}.jep-esq-l.b{height:8px;border-radius:4px}.jep-esq-l.p{height:22px;border-radius:999px}',
      '.jep-esq-l.w1{width:34%}.jep-esq-l.w2{width:74%}.jep-esq-l.w3{width:46%}.jep-esq-l.w4{width:100%}.jep-esq-l.w5{width:28%}',
      '.jep-esq-r{display:flex;align-items:center;justify-content:space-between;gap:16px}.jep-esq-r .jep-esq-l{flex:0 0 auto}',
      '@keyframes jep-pulso{from{opacity:.55}to{opacity:1}}',
      // Lista: abas, filtros e a tabela (os mesmos valores da lista de Clientes da solar, .jor-lt-*)
      '.jep-abas{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;margin:0 0 16px;border-bottom:1px solid var(--n-bd)}',
      '.jep-abas::-webkit-scrollbar{display:none}',
      '.jep-aba{flex:0 0 auto;display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 12px;margin-bottom:-1px;border:0;border-bottom:3px solid transparent;background:transparent;color:var(--n-tx2);font:inherit;font-size:14px;font-weight:600;cursor:pointer;white-space:nowrap}',
      '.jep-aba:hover{color:var(--n-tx)}',
      '.jep-aba.on{color:var(--io-titulo);font-weight:700;border-bottom-color:var(--io-amarelo)}',
      '.jep-aba:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:-2px;border-radius:8px 8px 0 0}',
      '.jep-ct{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:20px;padding:0 6px;border-radius:999px;background:var(--n-sf3);color:var(--n-tx2);font-size:12px;font-weight:700}',
      '.jep-aba.on .jep-ct{background:var(--io-amarelo);color:var(--io-tinta)}',
      '.jep-ct.er{background:var(--io-er-sf);color:var(--io-er-tx)}',
      '.jep-fil{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:0 0 12px}',
      '.jep-fil-painel{display:contents}.jep-filtros-bt,.jep-ativos{display:none}',
      '.jep-seg{display:inline-flex;gap:2px;padding:3px;border:1px solid var(--n-bd2);border-radius:12px;background:var(--n-sf)}',
      '.jep-segb{display:inline-flex;align-items:center;gap:6px;min-height:38px;padding:0 12px;border:0;border-radius:9px;background:transparent;color:var(--n-tx2);font:inherit;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}',
      '.jep-segb:hover:not(.on){background:var(--n-sf3);color:var(--n-tx)}',
      '.jep-segb.on{background:var(--io-marcado);color:var(--n-inv)}',
      '.jep-segb.on .jep-ct{background:var(--n-sf);color:var(--io-titulo)}',
      '.jep-segb.on .jep-ct.er{background:var(--io-er-sf);color:var(--io-er-tx)}',
      '.jep-segb:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jep-resumo-l{display:flex;flex-wrap:wrap;gap:8px 28px;margin:0 0 12px;padding:12px 16px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf);color:var(--n-tx2);font-size:13px}',
      '.jep-resumo-l b{display:block;font-size:16px;font-weight:700;color:var(--n-tx)}',
      '.jep-lt-wrap{border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jep-lt-tab{width:100%;border-collapse:separate;border-spacing:0;font-size:14px;color:var(--n-tx);font-variant-numeric:tabular-nums}',
      '.jep-lt-tab th{padding:10px 12px;background:var(--n-sf2);color:var(--n-tx2);font-size:12px;font-weight:600;text-align:left;white-space:nowrap;border-bottom:1px solid var(--n-bd)}',
      '.jep-lt-tab th:first-child{border-top-left-radius:11px}.jep-lt-tab th:last-child{border-top-right-radius:11px}',
      '.jep-lt-tab td{padding:12px;border-bottom:1px solid var(--n-bd);vertical-align:middle;text-align:left;color:var(--n-tx);font-size:14px;font-weight:400;background:transparent}',
      '.jep-lt-tab tbody tr:last-child td{border-bottom:0}',
      '.jep-lt-tab tbody tr:last-child td:first-child{border-bottom-left-radius:11px}.jep-lt-tab tbody tr:last-child td:last-child{border-bottom-right-radius:11px}',
      '.jep-lt-linha{cursor:pointer}.jep-lt-linha:hover td{background:var(--n-sf2)}',
      'td.jep-lt-n,td.jep-lt-dt{white-space:nowrap}td.jep-lt-dt{color:var(--n-tx2)}.jep-lt-and{min-width:180px}',
      'th.jep-lt-ac,td.jep-lt-ac{width:1%;white-space:nowrap}',
      '.jep-lt-meta{display:none}',
      '.jep-cod{display:inline-block;font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-size:13px;font-weight:600;color:var(--io-titulo);background:var(--n-sf3);border-radius:6px;padding:2px 8px;white-space:nowrap}',
      '.jep-cod.vazio{font-family:inherit;font-weight:500;font-size:12px;color:var(--n-tx3);background:transparent;padding:2px 0}',
      '.jep-lt-nome{display:block;font-size:14px;font-weight:600;color:var(--io-titulo);line-height:1.35;overflow-wrap:anywhere}',
      '.jep-lt-sub{display:block;font-size:12px;color:var(--n-tx2);margin-top:2px}',
      '.jep-lt-andt{display:flex;flex-direction:column;gap:6px;min-width:0}',
      '.jep-lt-fase{font-size:13px;font-weight:600;color:var(--n-tx);line-height:1.3;overflow-wrap:anywhere}',
      '.jep-lt-fase.apagada{font-weight:500;color:var(--n-tx3)}',
      '.jep-lt-trena{position:relative;display:block;height:8px;max-width:180px;border-radius:4px;background:var(--n-sf3);overflow:hidden}',
      '.jep-lt-trena i{position:absolute;top:0;bottom:0;left:0;background:var(--io-amarelo)}.jep-lt-trena i.vez{opacity:.4}',
      '.jep-lt-trena::after{content:"";position:absolute;inset:0;pointer-events:none;opacity:.5;background:repeating-linear-gradient(90deg,transparent 0,transparent calc(100% / var(--jep-t,6) - 1px),var(--n-sf) calc(100% / var(--jep-t,6) - 1px),var(--n-sf) calc(100% / var(--jep-t,6)))}',
      '.jep-lt-pzw{display:flex;flex-direction:column;gap:2px;min-width:0}',
      '.jep-lt-pzp{font-size:13px;font-weight:600;color:var(--n-tx);display:inline-flex;align-items:center;gap:6px;white-space:nowrap}',
      '.jep-lt-pzp::before{content:"";flex:0 0 8px;width:8px;height:8px;border-radius:50%;background:var(--n-bd2)}',
      '.jep-lt-pzd{font-size:12px;color:var(--n-tx2);padding-left:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:180px}',
      '.jep-lt-pzw.em_dia .jep-lt-pzp::before{background:var(--io-ok-tx)}',
      '.jep-lt-pzw.atrasada .jep-lt-pzp{color:var(--io-er-tx)}.jep-lt-pzw.atrasada .jep-lt-pzp::before{background:var(--io-er-tx)}',
      '.jep-lt-pzw.esperando .jep-lt-pzp::before{background:var(--io-azul-tx)}',
      '.jep-lt-pzw.pos_venda .jep-lt-pzp::before{background:var(--io-ok-tx)}',
      '.jep-lt-pzw.cancelada .jep-lt-pzp{font-weight:500;color:var(--n-tx2)}',
      '.jep-lt-dinp{display:flex;flex-direction:column;gap:1px;font-size:12px;color:var(--n-tx2);white-space:nowrap}.jep-lt-dinp b{font-size:13px;font-weight:600;color:var(--n-tx)}',
      '.jep-lt-abrir{min-height:40px}',
      '.jep-lt-vazio td{padding:28px 16px;text-align:center;color:var(--n-tx2)}',
      '@media (max-width:1100px){.jep-lt-dt{display:none}}',
      '@media (max-width:860px){',
      '.jep-fil{gap:8px}.jep-busca{flex:1 1 0;min-width:0;width:auto;margin-left:0;order:1;font-size:16px}.jep-filtros-bt{display:inline-flex;order:2;flex:0 0 auto;min-height:44px}',
      '.jep-fil-painel{display:none;order:3;flex:1 0 100%;flex-direction:row;flex-wrap:wrap;align-items:center;gap:8px}.jep-fil-painel.aberto{display:flex}',
      '.jep-fil-painel>.jep-seg{flex:0 0 auto}.jep-sel{flex:1 1 100%;width:100%;min-width:0;max-width:none;font-size:16px}',
      '.jep-segb{position:relative}.jep-segb::before{content:"";position:absolute;inset:-4px 0}',
      '.jep-ativos{display:flex;order:4;flex:1 0 100%;gap:8px;overflow-x:auto;scrollbar-width:none;padding:2px 0}.jep-ativos::-webkit-scrollbar{display:none}',
      '.jep-chip{position:relative;flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:0 10px 0 12px;border:1px solid var(--io-azul-tx);border-radius:999px;background:var(--io-azul-sf);color:var(--io-azul-tx);font:inherit;font-size:13px;font-weight:700;white-space:nowrap;cursor:pointer}',
      '.jep-chip::before{content:"";position:absolute;inset:-5px 0}.jep-chip i{font-style:normal;font-size:18px;line-height:1}',
      '.jep-chip:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jep-resumo-l{flex-direction:column;gap:6px;padding:10px 14px}.jep-resumo-l span{display:flex;justify-content:space-between;align-items:baseline;gap:12px}.jep-resumo-l b{display:inline;font-size:15px}',
      // A tabela vira um cartão por cliente (a mesma adaptação da solar).
      '.jep-lt-wrap{border:0;background:transparent}',
      '.jep-lt-tab thead{display:none}',
      '.jep-lt-tab,.jep-lt-tab tbody{display:block}',
      '.jep-lt-tab tbody{display:flex;flex-direction:column;gap:10px}',
      '.jep-lt-linha{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"cl ac" "and and" "pz pz" "din din";gap:12px;padding:14px 14px 14px 16px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jep-lt-linha:hover td{background:transparent}',
      '.jep-lt-tab td,.jep-lt-tab tbody tr:last-child td{display:block;width:auto;padding:0;border:0;border-radius:0}',
      '.jep-lt-tab td.jep-lt-n,.jep-lt-tab td.jep-lt-dt,.jep-lt-tab tbody tr:last-child td.jep-lt-n,.jep-lt-tab tbody tr:last-child td.jep-lt-dt{display:none}',
      'td.jep-lt-cl{grid-area:cl;align-self:center}',
      'td.jep-lt-ac{grid-area:ac;align-self:start}',
      'td.jep-lt-and{grid-area:and;padding:10px 0 0;border-top:1px solid var(--n-bd)}',
      'td.jep-lt-pz{grid-area:pz}',
      'td.jep-lt-din{grid-area:din;padding-top:8px;border-top:1px solid var(--n-bd)}.jep-lt-dinp{flex-direction:row;flex-wrap:wrap;gap:4px 16px}',
      '.jep-lt-trena{max-width:none}.jep-lt-pzd{max-width:none;white-space:normal}',
      '.jep-lt-abrir{min-height:44px;padding:4px 16px}',
      '.jep-lt-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin:0 0 4px;font-size:12px;color:var(--n-tx2)}.jep-lt-meta>span{white-space:nowrap}',
      '.jep-lt-vazio{display:block;border:1px dashed var(--n-bd2);border-radius:12px}.jep-lt-vazio td{display:block}',
      'html:not(.io2) .jep{padding:10px}',
      '}',
      // A página do cliente: cabeçalho, anexador, abas e o painel (os mesmos valores da obra da solar).
      '.jep-obra-cab{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin:0 0 12px}',
      '.jep-num{font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-weight:600;font-variant-numeric:normal;font-size:15px;color:var(--io-titulo);background:var(--n-sf3);border-radius:8px;padding:2px 10px;white-space:nowrap}',
      '.jep-num.vazio{font-family:inherit;font-size:13px;font-weight:600;color:var(--n-tx2)}',
      '.jep-cab-t{flex:1 1 260px;min-width:0}',
      '.jep-cab-t h2{font-size:22px;font-weight:700;line-height:1.25;overflow-wrap:anywhere}',
      '.jep-cab-l{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin-top:4px;color:var(--n-tx2);font-size:14px}',
      '.jep-cab-ac{display:flex;flex-wrap:wrap;gap:8px}',
      '.jep-msg{margin:0 0 12px}',
      '.jep-anx{margin:0 0 12px}',
      '.jep-anx-dup{margin:0 0 6px;padding:6px 10px;border:1px solid var(--io-ambar-bd);border-radius:8px;background:var(--io-av-sf);color:var(--io-ambar-tx);font-size:13px;font-weight:600;line-height:1.4}',
      '.jep-anx .jor-anx-dep,.jep-anx .jor-anx-nao,.jep-anx .jor-btn-link.jor-anx-outro{color:var(--n-tx)}',
      '.jep-abas-p{position:sticky;top:var(--top-h,0px);z-index:30;margin:0 0 12px;padding:6px 0;background:var(--n-bg);box-shadow:0 -12px 0 var(--n-bg)}',
      'html:not(.io2) .jep-abas-p{background:var(--n-sf,Canvas);box-shadow:none}',
      '.jep-abas-tr{display:flex;gap:2px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;padding:4px 8px 4px 4px;border:1px solid var(--n-bd);border-radius:14px;background:var(--n-sf);box-shadow:var(--sombra)}',
      '.jep-abas-tr::-webkit-scrollbar{display:none}',
      '.jep-abas-tr.rola{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 28px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 28px),transparent)}',
      '.jep-ab{flex:0 0 auto;position:relative;display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:6px 10px 6px 6px;border:0;border-radius:10px;background:transparent;color:var(--n-tx2);font:inherit;font-size:13.5px;font-weight:600;cursor:pointer;white-space:nowrap}',
      '.jep-ab.res{padding:6px 12px}',
      '.jep-ab:hover:not(.sel){background:var(--n-sf2);color:var(--n-tx)}',
      '.jep-ab:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:-2px}',
      '.jep-ab.sel{background:var(--io-marcado);color:var(--n-inv)}',
      '.jep-ab-mk{flex:0 0 24px;width:24px;height:24px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;border:1.5px solid var(--n-bd2);color:var(--n-tx2);background:var(--n-sf)}',
      '.jep-ab-mk svg{width:13px;height:13px}',
      '.jep-ab.feito .jep-ab-mk,.jep-and-l.feito .jep-ab-mk{background:var(--io-ok);border-color:var(--io-ok);color:var(--n-inv)}',
      '.jep-ab.atual .jep-ab-mk,.jep-and-l.atual .jep-ab-mk{background:var(--io-amarelo);border-color:var(--io-amarelo);color:var(--io-tinta)}',
      '.jep-ab.sel .jep-ab-mk{box-shadow:0 0 0 2px var(--n-inv)}',
      '.jep-painel{padding:20px 24px 24px;margin:0 0 32px}',
      '.jep-painel:focus{outline:none}',
      '.jep-painel :focus-visible{scroll-margin-top:96px}',
      // Um passo
      '.jep-passo-cab{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:8px 16px;padding-bottom:14px;border-bottom:1px solid var(--n-bd)}',
      '.jep-passo-de{display:block;font-size:12px;font-weight:600;color:var(--n-tx2)}',
      '.jep-passo-tt h3{font-size:22px;font-weight:700;line-height:1.25}',
      '.jep-passo-ld{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}',
      '.jep-passo-quem{font-size:13px;color:var(--n-tx2)}',
      '.jep-prazo{display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;margin:12px 0 0;padding:8px 12px;border-radius:10px;background:var(--n-sf2);font-size:13px;color:var(--n-tx2)}',
      '.jep-prazo-d{font-weight:600;color:var(--n-tx)}.jep-prazo-d.er{color:var(--io-er-tx)}',
      '.jep-passo-dados{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 12px;margin:16px 0 0;font-size:13px;color:var(--n-tx2)}',
      '.jep-itens{list-style:none;margin:16px 0 0;padding:0;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jep-passo-dados+.jep-itens{margin-top:8px}',
      '.jep-item{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;min-height:56px;padding:6px 8px 6px 14px;border-top:1px solid var(--n-bd)}',
      '.jep-item:first-child{border-top:0}',
      '.jep-item.marca{padding-left:14px}',
      '.jep-ck{flex:0 0 24px;width:24px;height:24px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;border:2px solid var(--n-bd2);background:var(--n-sf);color:var(--n-inv)}',
      '.jep-ck svg{width:13px;height:13px}',
      '.jep-item.ok .jep-ck{background:var(--io-ok);border-color:var(--io-ok)}',
      '.jep-item-t{flex:1 1 200px;min-width:0;display:flex;flex-direction:column;gap:1px;padding:6px 0;overflow-wrap:anywhere}',
      'label.jep-item-t{cursor:pointer}',
      '.jep-item-n{font-weight:600;color:var(--io-titulo)}',
      '.jep-item.ok .jep-item-n{color:var(--n-tx)}',
      '.jep-item-est{font-size:13px;color:var(--n-tx2)}',
      '.jep-item-est.st-ok{color:var(--io-ok-fg);font-weight:600}.jep-item-est.st-falta{color:var(--io-er-tx);font-weight:600}.jep-item-est.st-env{color:var(--io-azul-tx);font-weight:600}',
      '.jep-item-c{display:flex;flex-wrap:wrap;align-items:center;gap:8px;flex:0 0 auto;max-width:100%}',
      '.jep-item-c.larga{flex:1 0 100%;padding:0 0 8px 36px}.jep-item-c.larga .jep-in{width:100%;max-width:360px}',
      '.jep-item-msg{flex:1 0 100%;margin:0 0 6px;font-size:13px}',
      '.jep-arq{display:inline-flex}',
      // O pé do passo: o que falta e o concluir
      '.jep-pe{margin-top:24px}',
      '.jep-portao-barra{display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px;padding:16px;border-radius:10px;background:var(--n-sf2)}',
      '.jep-portao-barra.so-bt{justify-content:flex-end;padding:0;background:transparent}',
      '.jep-portao-frase{flex:1 1 260px;margin:0;font-size:14px;color:var(--n-tx)}',
      '.jep-pe-falta{display:flex;flex-wrap:wrap;gap:6px;list-style:none;margin:8px 0 0;padding:0}',
      '.jep-pe-falta li{padding:3px 10px;border-radius:8px;background:var(--n-sf);color:var(--io-er-tx);box-shadow:inset 0 0 0 1.5px var(--io-er);font-size:13px;font-weight:600;line-height:1.4}',
      '.jep-pe .jep-nota{margin:8px 0 0}',
      // O Resumo
      '.jep-res-g{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:28px 32px}',
      '.jep-res-col{min-width:0;display:flex;flex-direction:column;gap:28px}',
      '.jep-grp{min-width:0}',
      '.jep-grp-t{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:0 0 10px}',
      '.jep-grp-t h3{font-size:15px;font-weight:700;line-height:1.3}',
      '.jep-grp-t .jep-btn-link{margin-left:auto}',
      '.jep-resumo{display:grid;grid-template-columns:minmax(0,1fr);border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf);overflow:hidden}',
      '.jep-rc{min-width:0;display:flex;align-items:baseline;gap:12px;padding:8px 12px;border-top:1px solid var(--n-bd)}',
      '.jep-rc:first-child{border-top:0}',
      '.jep-rc-rot{flex:0 0 92px;font-size:12px;font-weight:600;color:var(--n-tx2)}',
      '.jep-rc-v{flex:1 1 auto;min-width:0;font-size:14px;font-weight:600;line-height:1.4;color:var(--io-titulo);overflow-wrap:anywhere}',
      '.jep-rc-v.vazio{color:var(--n-tx3);font-weight:500}',
      '.jep-rc-v small{display:block;font-size:12px;font-weight:500;color:var(--n-tx2)}',
      '.jep-and,.jep-rdocs,.jep-lista{list-style:none;margin:0;padding:0;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jep-and-l{display:flex;align-items:flex-start;gap:10px;padding:10px 8px 10px 12px;border-top:1px solid var(--n-bd)}',
      '.jep-and-l:first-child,.jep-rdocs li:first-child,.jep-lista li:first-child{border-top:0}',
      '.jep-and-tx{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px;padding-top:2px}',
      '.jep-and-tx b{font-size:14px;font-weight:600;color:var(--io-titulo)}',
      '.jep-and-s{font-size:13px;color:var(--n-tx2)}.jep-and-s.er{color:var(--io-er-tx);font-weight:600}',
      '.jep-and-l .jep-btn-link{flex:0 0 auto}',
      '.jep-rdocs li{display:flex;align-items:center;gap:10px;padding:6px 8px 6px 12px;border-top:1px solid var(--n-bd)}',
      '.jep-rdocs-t{flex:1 1 auto;min-width:0;display:flex;flex-direction:column}',
      '.jep-rdocs-t b{font-size:14px;font-weight:600;color:var(--n-tx)}',
      '.jep-rdocs-t small{font-size:12px;color:var(--n-tx2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      // Dinheiro (no fim do Resumo, uma vez)
      '.jep-res-din{margin-top:28px;padding-top:20px;border-top:1px solid var(--n-bd)}',
      '.jep-din-faixa{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:0 0 12px}',
      '.jep-din-c{display:flex;flex-direction:column-reverse;justify-content:center;gap:2px;min-width:0;border:1px solid var(--n-bd);border-radius:12px;padding:10px 12px;text-align:center;background:var(--n-sf2)}',
      '.jep-din-c span{font-size:12px;font-weight:600;color:var(--n-tx2)}.jep-din-c b{font-size:18px;font-weight:700;color:var(--io-titulo);white-space:nowrap}',
      '.jep-din-c.cobrar b{color:var(--io-ambar-tx)}',
      '.jep-lista li{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 12px;padding:8px 8px 8px 12px;border-top:1px solid var(--n-bd)}',
      '.jep-l-t{display:block;min-width:0;flex:1 1 160px}.jep-l-t b{display:block;font-weight:600;color:var(--io-titulo)}.jep-l-t small{display:block;color:var(--n-tx2);font-size:12px}',
      '.jep-l-ac{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px}',
      '@media (max-width:760px){',
      '.jep-painel{padding:16px;margin-bottom:20px}',
      '.jep-passo-tt h3,.jep-cab-t h2{font-size:20px}',
      '.jep-ab{padding:6px 12px 6px 6px}',
      '.jep-ab.num:not(.sel) .jep-ab-t{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
      '.jep-ab.num:not(.sel){padding:6px 10px}',
      '.jep-res-g{grid-template-columns:minmax(0,1fr)}',
      '.jep-rc-rot{flex-basis:84px}',
      '.jep-cab-ac>.jep-btn{flex:1 1 auto}',
      '.jep-btn-link,.jep-btn-disc,.jep-btn{min-height:44px}',
      '.jep-item{padding:6px 6px 6px 12px}.jep-item.marca{padding-left:12px}.jep-item-t{flex-basis:150px}.jep-item-c{margin-left:auto}.jep-item-c.larga{margin-left:0;padding-left:0}',
      '.jep-portao-barra>.jep-btn{flex:1 1 100%}',
      '.jep-din-faixa{grid-template-columns:minmax(0,1fr);gap:6px}.jep-din-c{flex-direction:row-reverse;justify-content:space-between;align-items:baseline;text-align:left;padding:8px 12px}.jep-din-c b{font-size:16px}',
      '.jep-l-ac{flex:1 0 100%;justify-content:flex-start}',
      '}',
      // Diálogos (o formulário da venda, datas, motivo e recebimento)
      '.jep-dlg{position:fixed;inset:0;z-index:1300;background:rgba(3,10,24,.72);display:flex;align-items:center;justify-content:center;padding:16px;font-family:var(--io-fonte)}',
      '.jep-dlg>div{background:var(--n-sf);color:var(--n-tx);border:1px solid var(--n-bd);border-radius:12px;padding:18px;width:min(460px,100%);display:flex;flex-direction:column;gap:10px;max-height:92vh;overflow:auto;font-size:14px;line-height:1.5}',
      '.jep-dlg.grande>div{width:min(940px,100%)}',
      '.jep-dlg h3{margin:0;color:var(--io-titulo);font-size:17px}',
      '.jep-dlg h4{margin:6px 0 0;color:var(--io-titulo);font-size:14px;font-weight:700}',
      '.jep-dlg *{box-sizing:border-box}',
      '.jep-dlg .jep-erro:empty{display:none}',
      '.jep-dlg>div{scroll-padding-bottom:84px}',
      '.jep-dlg h3.jep-bloco{margin:10px 0 0;padding-top:12px;border-top:1px solid var(--n-bd);font-size:16px}.jep-dlg h3.jep-bloco.um{margin-top:4px;padding-top:0;border-top:0}',
      '.jep-dlg>div>.jep-btn{align-self:flex-start}',
      '.jep-dlg-bt{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;position:sticky;bottom:-18px;background:var(--n-sf);padding:10px 0 0}',
      '.jep-dlg .jep-btn{min-height:44px}',
      '.jep-dlg label{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:500;color:var(--n-tx2)}',
      '.jep-dlg label.ck{flex-direction:row;align-items:center;gap:10px;min-height:44px;color:var(--n-tx);font-size:14px;cursor:pointer}',
      '.jep-sec{border-top:1px solid var(--n-bd)}',
      '.jep-sec>summary{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;cursor:pointer;list-style:none;font-size:14px;font-weight:700;color:var(--io-titulo)}',
      '.jep-sec>summary::-webkit-details-marker{display:none}',
      '.jep-sec>summary::after{content:"";flex:0 0 auto;width:8px;height:8px;margin-right:4px;border:solid var(--n-tx2);border-width:0 2px 2px 0;transform:rotate(45deg)}',
      '.jep-sec[open]>summary::after{transform:rotate(-135deg)}',
      '.jep-sec>summary:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jep-sec-c{display:flex;flex-direction:column;gap:10px;padding:0 0 12px}',
      '.jep-ta.fixo{resize:none}',
      '.jep-campos{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px 12px}',
      '.jep-campos .larga{grid-column:1/-1}.jep-campos .meia{grid-column:span 2}',
      '.jep-pg{display:grid;grid-template-columns:90px minmax(0,1fr) 120px 44px;gap:8px;align-items:center;margin:0 0 8px}',
      '.jep-pg-v{font-weight:600;text-align:right}',
      '.jep-pg-b{padding:0 0 12px;border-bottom:1px solid var(--n-bd)}.jep-pg-b:last-child{padding-bottom:0;border-bottom:0}.jep-pg-b+.jep-pg-b{padding-top:10px}',
      '.jep-pg-prev{margin:-2px 0 0}',
      '@media (min-width:701px){.jep-pg-prev .jep-in{max-width:220px}.jep-pg-b{padding-bottom:8px}}',
      '.jep-soma{font-weight:600;margin:4px 0}',
      '.jep-soma.er{color:var(--io-er-tx)}.jep-soma.ok{color:var(--io-ok-tx)}',
      '@media (max-width:700px){.jep-dlg{padding:0;align-items:flex-end}.jep-dlg>div{width:100%;max-height:92vh;border-radius:16px 16px 0 0}.jep-dlg.grande{align-items:stretch}.jep-dlg.grande>div{width:100%;max-height:100vh;height:100%;border-radius:0}',
      '.jep-campos{grid-template-columns:repeat(2,minmax(0,1fr))}.jep-campos>*{grid-column:1/-1}.jep-campos>.curta{grid-column:auto}.jep-pg{grid-template-columns:70px minmax(0,1fr) 44px}.jep-pg>:nth-child(1){grid-column:1;grid-row:1}.jep-pg>:nth-child(2){grid-column:2;grid-row:1}.jep-pg>.jep-pg-x{grid-column:3;grid-row:1}.jep-pg-v{grid-column:1/-1;grid-row:2;text-align:left}}',
      '@media (prefers-reduced-motion:reduce){.jep *{transition:none!important;animation:none!important}}'
    ].join('\n');
    var st = document.createElement('style'); st.id = 'jep-css'; st.textContent = comReserva(css); document.head.appendChild(st);
  }

  // ── Diálogos ───────────────────────────────────────────────────────────────
  function fecharDlg() {
    var d = document.querySelector('.jep-dlg'); if (!d) return;
    d.remove(); document.removeEventListener('keydown', escDlg);
  }
  function escDlg(e) { if (e.key === 'Escape') fecharDlg(); }
  /** Diálogo com título, corpo e Cancelar/OK. `montar(c)` devolve { foco }. `ok(botaoOk, c)` roda no OK; sem `rotuloOk`, só o botão Fechar. */
  function dialogo(titulo, montar, rotuloOk, ok, grande) {
    fecharDlg();
    var d = el('div', 'jep-dlg' + (grande ? ' grande' : '')); d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', titulo);
    var c = el('div'); c.appendChild(el('h3', '', titulo));
    var ret = montar(c) || {};
    var bt = el('div', 'jep-dlg-bt');
    if (rotuloOk) {
      var salvar = btn(rotuloOk, ret.neutro ? 'jep-btn-er' : 'jep-btn-pri', function () { if (!salvar.disabled) ok(salvar, c); });
      ret.salvar = salvar; add(bt, btn('Cancelar', '', fecharDlg), salvar);
    } else add(bt, btn('Fechar', '', fecharDlg));
    c.appendChild(bt); d.appendChild(c);
    d.addEventListener('mousedown', function (e) { if (e.target === d) fecharDlg(); });
    document.addEventListener('keydown', escDlg);
    document.body.appendChild(d);
    if (ret.foco) ret.foco.focus();
    return ret;
  }
  function dialogoMotivo(titulo, rotuloOk, enviar) {
    dialogo(titulo, function (c) {
      var lb = el('label', '', 'Motivo'); var ta = el('textarea', 'jep-ta'); ta.maxLength = 300; ta.name = 'motivo'; ta.placeholder = 'Pelo menos 3 letras…';
      lb.appendChild(ta);
      var info = el('p', 'jep-erro'); info.setAttribute('role', 'status');
      add(c, lb, info);
      return { foco: ta };
    }, rotuloOk, function (b, c) {
      var ta = c.querySelector('textarea'); var info = c.querySelector('.jep-erro');
      if (ta.value.trim().length < 3) { info.textContent = 'Diga o motivo, com pelo menos 3 letras.'; return; }
      b.disabled = true; info.textContent = '';
      enviar(ta.value.trim()).then(function (r) { if (r.ok) { fecharDlg(); return; } b.disabled = false; info.textContent = r.erro; });
    });
  }

  // ── A lista ────────────────────────────────────────────────────────────────
  function grupoDe(l) { return l.situacao === 'cancelada' ? 'canceladas' : l.situacao === 'pos_venda' ? 'posvenda' : 'ativas'; }
  function ehAtrasada(l) { return grupoDe(l) === 'ativas' && l.situacao === 'atrasada'; }

  /** Esqueleto com a forma do que vem: linhas de cliente (lista) ou cabeçalho, abas e o painel (página do cliente). */
  function esqueleto(tipo) {
    var d = el('div', 'jep'); d.setAttribute('role', 'status'); d.setAttribute('aria-busy', 'true');
    d.appendChild(el('p', 'jep-esq-t', tipo === 'obra' ? 'Carregando cliente…' : 'Carregando clientes…'));
    function linha(cls) { return el('span', 'jep-esq-l ' + cls); }
    function cartao() { var c = el('div', 'jep-esq-c'); for (var i = 0; i < arguments.length; i++) c.appendChild(arguments[i]); return c; }
    function par(a, b) { return add(el('div', 'jep-esq-r'), a, b); }
    if (tipo === 'obra') {
      d.appendChild(cartao(linha('w1'), linha('g w2'), linha('w3')));
      d.appendChild(cartao(par(linha('p w5'), linha('p w5'))));
      d.appendChild(cartao(linha('g w3'), linha('w4'), linha('w4'), linha('w2')));
    } else {
      for (var i = 0; i < 4; i++) d.appendChild(cartao(par(linha('g w2'), linha('p w5')), linha('b w3')));
    }
    return d;
  }

  function abrirLista() {
    injetarCss();
    soltarAnexos();
    O.chave = null; O.obra = null;
    var c = corpo(); if (!c) return;
    var seq = ++SEQ_LISTA;
    L.carregando = true; L.erro = '';
    if (!L.dados) c.replaceChildren(esqueleto());
    api('/gerador/jornada-ep/lista', 'GET').then(function (r) {
      if (seq !== SEQ_LISTA || O.chave) return;
      L.carregando = false;
      if (deuCerto(r) && Array.isArray(r.json.linhas)) { L.dados = r.json; L.erro = ''; } else L.erro = msgDe(r, 'Não consegui abrir a lista agora. Tente de novo.');
      desenharLista();
    });
  }

  function linhasVisiveis() {
    if (!L.dados) return [];
    var busca = L.busca.trim().toLowerCase();
    return L.dados.linhas.filter(function (l) {
      if (grupoDe(l) !== L.aba) return false;
      if (L.aba === 'ativas' && L.filtro === 'atrasadas' && !ehAtrasada(l)) return false;
      if (L.consultor && l.consultor !== L.consultor) return false;
      if (busca) {
        var alvo = [l.cliente, l.cidade, l.numero_contrato, l.chave].join(' ').toLowerCase();
        if (alvo.indexOf(busca) < 0) return false;
      }
      return true;
    });
  }

  function vendaCurta(iso) {
    var d = dia(iso); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
    return d.slice(0, 4) === hoje().slice(0, 4) ? ddmm(d) : ddmm(d) + '/' + d.slice(2, 4);
  }
  function cartaoVazio(titulo, texto) {
    var v = el('div', 'jep-vazio-p'); v.appendChild(el('b', '', titulo)); if (texto) v.appendChild(el('span', '', texto)); return v;
  }
  /** O total de etapas: o que a API da lista mandar; sem ele, o da última obra aberta. */
  function totalEtapas() { var t = L.dados && Number(L.dados.total_etapas); return t > 0 ? t : TOTAL_VISTO; }
  /** A trena da lista: um risco por etapa, o feito cheio e a da vez mais clara. */
  function trena(T, feitas, vez) {
    var t = el('span', 'jep-lt-trena'); t.setAttribute('aria-hidden', 'true'); t.style.setProperty('--jep-t', String(T));
    if (vez) { var v = el('i', 'vez'); v.style.width = Math.min(100, Math.round(100 * vez / T)) + '%'; t.appendChild(v); }
    var f = el('i'); f.style.width = Math.min(100, Math.round(100 * feitas / T)) + '%'; t.appendChild(f);
    return t;
  }
  /** O prazo da linha: a situação forte e o detalhe embaixo. */
  function prazoDaLinha(l) {
    if (l.situacao === 'atrasada') return { t: 'atrasada', p: 'Atrasada ' + plural(l.dias_atraso || 1, 'dia útil', 'dias úteis'), d: l.vence ? 'Venceu ' + ddmm(l.vence) : '' };
    if (l.situacao === 'esperando') return { t: 'esperando', p: 'Esperando', d: l.espera_motivo ? (ROT_MOTIVO[l.espera_motivo] || l.espera_motivo) + ', atraso suspenso' : 'Atraso suspenso' };
    if (l.situacao === 'cancelada') return { t: 'cancelada', p: 'Cancelada', d: '' };
    if (l.situacao === 'pos_venda') return { t: 'pos_venda', p: 'Pós-venda', d: '' };
    return { t: 'em_dia', p: 'Em dia', d: l.vence ? 'Vence ' + ddmm(l.vence) : '' };
  }

  function desenharLista() {
    var c = corpo(); if (!c) return;
    var raiz = el('div', 'jep');
    var topo = el('div', 'jep-topo'); add(topo, el('h2', '', 'Clientes do eletroposto'), btn('Atualizar', 'jep-btn-link', abrirLista));
    raiz.appendChild(topo);
    if (L.erro) {
      var er = el('div', 'jep-vazio-p'); er.setAttribute('role', 'alert');
      add(er, el('b', '', 'A lista não abriu'), el('span', '', L.erro));
      var rt = btn('Tentar de novo', '', abrirLista); rt.style.marginTop = '12px'; er.appendChild(rt);
      raiz.appendChild(er); c.replaceChildren(raiz); return;
    }
    if (!L.dados) { c.replaceChildren(raiz); return; }
    var rs = L.dados.resumo;   // só o ADM recebe (Vendido, Recebido e A receber das obras ativas e em pós-venda)
    if (rs) {
      var rz = el('p', 'jep-resumo-l');
      [['Vendido', rs.vendido_centavos], ['Recebido', rs.recebido_centavos], ['A receber', rs.a_receber_centavos]].forEach(function (x) { var sp = el('span', '', x[0]); sp.appendChild(el('b', '', reais(x[1]))); rz.appendChild(sp); });
      raiz.appendChild(rz);
    }
    var linhas = L.dados.linhas;
    var cont = { ativas: 0, posvenda: 0, canceladas: 0 }, atrasadas = 0;
    linhas.forEach(function (l) { cont[grupoDe(l)]++; if (ehAtrasada(l)) atrasadas++; });

    var abas = el('div', 'jep-abas'); abas.setAttribute('role', 'tablist'); abas.setAttribute('aria-label', 'Grupo da lista');
    [['ativas', 'Ativas'], ['posvenda', 'Pós-venda'], ['canceladas', 'Canceladas']].forEach(function (a) {
      var on = L.aba === a[0];
      var b = el('button', 'jep-aba' + (on ? ' on' : '')); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', on ? 'true' : 'false');
      add(b, el('span', '', a[1]), el('span', 'jep-ct', cont[a[0]]));
      b.addEventListener('click', function () { L.aba = a[0]; if (a[0] !== 'ativas') L.filtro = 'todas'; desenharLista(); });
      abas.appendChild(b);
    });
    raiz.appendChild(abas);

    var filtros = el('div', 'jep-fil');
    var painelF = el('div', 'jep-fil-painel' + (L.painel ? ' aberto' : '')); painelF.id = 'jep-fil-painel';
    if (L.aba === 'ativas') {
      var seg = el('div', 'jep-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Filtro');
      [['todas', 'Todas', null], ['atrasadas', 'Atrasadas', atrasadas]].forEach(function (f) {
        var on = L.filtro === f[0];
        var b = el('button', 'jep-segb' + (on ? ' on' : '')); b.type = 'button'; b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.appendChild(el('span', '', f[1]));
        if (f[2] !== null) b.appendChild(el('span', 'jep-ct' + (f[2] > 0 ? ' er' : ''), f[2]));
        b.addEventListener('click', function () { L.filtro = f[0]; desenharLista(); });
        seg.appendChild(b);
      });
      painelF.appendChild(seg);
    }
    var consultores = []; linhas.forEach(function (l) { if (l.consultor && consultores.indexOf(l.consultor) < 0) consultores.push(l.consultor); });
    consultores.sort();
    if (consultores.length) {
      var sel = el('select', 'jep-sel'); sel.setAttribute('aria-label', 'Consultor');
      var o0 = el('option', '', 'Todos os consultores'); o0.value = ''; sel.appendChild(o0);
      consultores.forEach(function (n) { var o = el('option', '', nomeBonito(n)); o.value = n; if (n === L.consultor) o.selected = true; sel.appendChild(o); });
      sel.addEventListener('change', function () { L.consultor = sel.value; desenharLista(); });
      painelF.appendChild(sel);
    }
    var busca = el('input', 'jep-in jep-busca'); busca.type = 'search'; busca.name = 'busca'; busca.placeholder = 'Buscar cliente…'; busca.setAttribute('aria-label', 'Buscar por nome, cidade ou número'); busca.value = L.busca; busca.autocomplete = 'off'; busca.spellcheck = false;
    busca.addEventListener('input', function () {
      L.busca = busca.value; var pos = busca.selectionStart;
      desenharLista(); var nova = document.querySelector('#jep-corpo .jep-busca'); if (nova) { nova.focus(); try { nova.setSelectionRange(pos, pos); } catch (e) { /* tipo search */ } }
    });
    filtros.appendChild(painelF);
    filtros.appendChild(busca);
    if (painelF.childNodes.length) {
      var nF = (L.aba === 'ativas' && L.filtro === 'atrasadas' ? 1 : 0) + (L.consultor ? 1 : 0);
      var bF = el('button', 'jep-btn jep-filtros-bt'); bF.type = 'button'; bF.setAttribute('aria-expanded', L.painel ? 'true' : 'false'); bF.setAttribute('aria-controls', 'jep-fil-painel');
      bF.appendChild(el('span', '', 'Filtros'));
      if (nF) { var ctF = el('span', 'jep-ct', nF); ctF.setAttribute('aria-label', nF + (nF === 1 ? ' filtro ligado' : ' filtros ligados')); bF.appendChild(ctF); }
      bF.addEventListener('click', function () { L.painel = !L.painel; desenharLista(); });
      filtros.appendChild(bF);
    }
    // No celular, o que está filtrado aparece como chip com ×, numa linha só, esteja o painel aberto ou não.
    var ativos = [];
    if (L.aba === 'ativas' && L.filtro === 'atrasadas') ativos.push(['Atrasadas', function () { L.filtro = 'todas'; desenharLista(); }]);
    if (L.consultor) ativos.push([nomeBonito(L.consultor), function () { L.consultor = ''; desenharLista(); }]);
    if (ativos.length) {
      var lin = el('div', 'jep-ativos'); lin.setAttribute('aria-label', 'Filtros ligados');
      ativos.forEach(function (a) {
        var ch = el('button', 'jep-chip'); ch.type = 'button'; ch.setAttribute('aria-label', 'Limpar o filtro ' + a[0]);
        add(ch, el('span', '', a[0]), el('i', '', '×')); ch.lastChild.setAttribute('aria-hidden', 'true');
        ch.addEventListener('click', a[1]); lin.appendChild(ch);
      });
      filtros.appendChild(lin);
    }
    raiz.appendChild(filtros);

    var vis = linhasVisiveis();
    if (!linhas.length) {
      raiz.appendChild(cartaoVazio('Nenhum cliente ainda', 'A venda de eletroposto chave na mão aparece aqui quando o card é marcado como vendido.'));
      c.replaceChildren(raiz); return;
    }
    // A tabela, como a lista de Clientes da solar: Nº, Cliente, Venda, Andamento, Prazo, Dinheiro (só ADM) e Abrir.
    var adm = linhas.some(function (l) { return !!l.dinheiro; });
    var T = totalEtapas();
    var wrap = el('div', 'jep-lt-wrap' + (adm ? ' com-din' : ''));
    var tab = el('table', 'jep-lt-tab');
    var cab = el('tr');
    [['Nº', 'n'], ['Cliente', 'cl'], ['Venda', 'dt'], ['Andamento', 'and'], ['Prazo', 'pz']].concat(adm ? [['Dinheiro', 'din']] : []).concat([['', 'ac']]).forEach(function (t) {
      var th = el('th', 'jep-lt-' + t[1], t[0]); th.scope = 'col'; if (!t[0]) th.appendChild(srTxt('Ações')); cab.appendChild(th);
    });
    add(tab, add(el('thead'), cab));
    var tb = el('tbody');
    vis.forEach(function (l) {
      var gr = grupoDe(l);
      var abrir = function () { abrirObra(l.chave); };
      var tr = el('tr', 'jep-lt-linha');
      function td(cls) { var t = el('td', 'jep-lt-' + cls); tr.appendChild(t); return t; }
      var vd = vendaCurta(l.vendida_em);
      td('n').appendChild(el('span', l.numero_contrato ? 'jep-cod' : 'jep-cod vazio', l.numero_contrato || 'Sem nº'));
      var tc = td('cl');
      // No celular o número e a data sobem para o cartão, numa linha só.
      var meta = el('span', 'jep-lt-meta'); meta.setAttribute('aria-hidden', 'true');
      if (l.numero_contrato) meta.appendChild(el('span', 'jep-cod', l.numero_contrato));
      if (vd) meta.appendChild(el('span', '', 'Venda ' + vd));
      add(tc, meta, el('span', 'jep-lt-nome', l.cliente || 'Cliente sem nome'));
      if (l.cidade) tc.appendChild(el('span', 'jep-lt-sub', l.cidade));
      var tdt = td('dt'); tdt.textContent = vd || '';
      var ta = td('and'); var at = el('div', 'jep-lt-andt');
      var n = l.etapa && l.etapa.n ? Number(l.etapa.n) : 0;
      if (gr === 'canceladas') at.appendChild(el('span', 'jep-lt-fase apagada', 'Parou em ' + minus(l.etapa && l.etapa.nome)));
      else if (gr === 'posvenda') { at.appendChild(el('span', 'jep-lt-fase', 'Todas as etapas concluídas')); if (T) at.appendChild(trena(T, T, 0)); }
      else {
        at.appendChild(el('span', 'jep-lt-fase', 'Etapa ' + n + (T ? ' de ' + T : '') + ' · ' + (l.etapa ? l.etapa.nome : '')));
        if (T && n) at.appendChild(trena(T, n - 1, n));
      }
      ta.appendChild(at);
      var pz = prazoDaLinha(l); var pw = el('div', 'jep-lt-pzw ' + pz.t);
      pw.appendChild(el('span', 'jep-lt-pzp', pz.p)); if (pz.d) pw.appendChild(el('span', 'jep-lt-pzd', pz.d));
      td('pz').appendChild(pw);
      if (adm) {
        var tdn = td('din');
        if (l.dinheiro) {
          var dd = l.dinheiro; var tot = dd.total_centavos || 0; var rec = dd.recebido_centavos || 0;
          var dp = el('span', 'jep-lt-dinp');
          var r1 = el('span', '', 'Recebido '); r1.appendChild(el('b', '', reais(rec)));
          var r2 = el('span', '', 'A receber '); r2.appendChild(el('b', '', reais(Math.max(0, tot - rec))));
          add(dp, r1, r2); tdn.appendChild(dp);
        }
      }
      var ab = btn('Abrir', 'jep-lt-abrir', abrir); ab.setAttribute('aria-label', 'Abrir ' + (l.cliente || 'cliente sem nome'));
      td('ac').appendChild(ab);
      // A linha inteira abre o cliente. O botão dentro dela faz só o que é dele.
      tr.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('button,a')) return; abrir(); });
      tb.appendChild(tr);
    });
    if (!vis.length) {
      var q = L.busca.trim();
      var vz = el('tr', 'jep-lt-vazio'); var tz = el('td', '', q ? 'Nenhum cliente com “' + q + '”.' : 'Nenhum cliente neste filtro.'); tz.colSpan = 8; vz.appendChild(tz); tb.appendChild(vz);
    }
    tab.appendChild(tb); wrap.appendChild(tab); raiz.appendChild(wrap);
    c.replaceChildren(raiz);
  }

  // ── A página do cliente ────────────────────────────────────────────────────
  function abrirObra(chave) {
    injetarCss();
    var c = corpo(); if (!c) return;
    chave = String(chave);
    if (O.chave !== chave) { soltarAnexos(); O.aba = 'resumo'; O.msg = ''; O.faltam = null; O.obra = null; O.envio = {}; O.erroSlot = {}; }
    O.chave = chave; O.erro = '';
    c.replaceChildren(esqueleto('obra'));
    window.scrollTo({ top: 0 });
    recarregarObra();
  }
  function recarregarObra() {
    var seq = ++O.seq; var chave = O.chave; if (!chave) return Promise.resolve();
    return api('/gerador/jornada-ep/obra/' + encodeURIComponent(chave), 'GET').then(function (r) {
      if (seq !== O.seq || chave !== O.chave) return;
      if (deuCerto(r) && r.json.obra) { O.obra = r.json.obra; O.erro = ''; } else { O.erro = msgDe(r, 'Não consegui abrir este cliente agora.'); }
      desenharObra();
    });
  }
  /** Releitura junta: o quadro avisa a cada gravação e o anexador a cada lote; vários avisos seguidos viram uma leitura só. */
  function agendarReler() {
    if (O.reler) clearTimeout(O.reler);
    O.reler = setTimeout(function () { O.reler = 0; if (O.chave) recarregarObra(); }, 250);
  }
  /** Troca a obra pela que a API devolveu em qualquer ação e redesenha. */
  function aceitar(r) { if (r.json && r.json.obra) { O.obra = r.json.obra; } desenharObra(); }

  function nomeCliente(o) {
    var v = o.venda || {}; var c = v.contratante || {};
    return c.razao_social || ('Cliente sem nome (' + o.chave + ')');
  }
  function etapasDe(o) { return Array.isArray(o.etapas) ? o.etapas : []; }
  function etapaPorN(o, n) { return etapasDe(o).filter(function (e) { return Number(e.n) === Number(n); })[0] || null; }
  function cidadeUF(v) { return v.cidade ? v.cidade + (v.uf ? '-' + v.uf : '') : ''; }
  function mostraContrato(o) {
    var e1 = etapasDe(o)[0];
    return !o.etapa_atual || !!(e1 && e1.concluida);
  }
  function gerarContrato() {
    if (typeof window.epContratoDaJornada !== 'function') { O.msg = 'O gerador de contrato não abriu. Atualize a página.'; desenharObra(); return; }
    O.msg = '';
    try {
      var r = window.epContratoDaJornada(O.obra);
      if (r && typeof r.then === 'function') r.then(function () { recarregarObra(); }, function () { O.msg = 'Não consegui abrir o contrato agora.'; desenharObra(); });
    } catch (e) { O.msg = 'Não consegui abrir o contrato agora.'; desenharObra(); }
  }

  // ── Os documentos: o quadro escondido, o anexador do topo e o envio por item ──
  function quadro() { var st = typeof vdcEst !== 'undefined' ? vdcEst : null; return st && O.vdcCard && String(st.id) === O.vdcCard ? st : null; }
  /** Os arquivos do quadro (de um item, ou todos menos os que esperam conferência). null = o quadro ainda não chegou. */
  function arquivosDe(slot) {
    var st = quadro(); if (!st || st.carregando || !st.docs || !Array.isArray(st.docs.arquivos)) return null;
    return st.docs.arquivos.filter(function (a) { return slot ? a.slot === slot : a.slot !== 'a_conferir'; })
      .sort(function (a, b) { return String(b.em || '').localeCompare(String(a.em || '')); });
  }
  function slotVarios(slot) {
    var st = quadro(); var s = st && st.docs && Array.isArray(st.docs.slots) ? st.docs.slots.filter(function (x) { return x && x.chave === slot; })[0] : null;
    return !!(s && s.varios === true);
  }
  /**
   * Os itens do dossiê que a jornada pede (os `anexo` de todas as etapas): o quadro do card do eletroposto só desenha as chaves das seções dele, então sem isto
   * o "Anexar" de um item da jornada não achava a linha e o item nunca fechava pela tela.
   */
  function secoesDaJornada() {
    var chaves = [];
    etapasDe(O.obra || {}).forEach(function (e) {
      (e.itens || []).forEach(function (it) { if (it.tipo === 'anexo' && it.slot && chaves.indexOf(it.slot) < 0) chaves.push(it.slot); });
    });
    return chaves.length ? [{ t: 'Documentos da obra', chaves: chaves }] : [];
  }
  function codigoDoCard(o) { var n = Number(o.card_id || o.ficha_id); return n > 0 ? String(n) : ''; }
  /** O quadro dos documentos fica montado e escondido (como na solar): o anexador, os anexos por item e os "Documentos recebidos" leem dele. */
  function garantirQuadro(o) {
    var codigo = codigoDoCard(o);
    if (!codigo || typeof vdcDetalhe !== 'function') return null;
    if (O.vdcNo && O.vdcCard === codigo && quadro()) return O.vdcNo;
    // O quadro desfaz o `hidden` do próprio nó: quem some é o pai dele.
    var quadroNo = el('div', 'jep-vdcx');
    var oculto = el('div'); oculto.hidden = true; oculto.appendChild(quadroNo);
    O.vdcNo = oculto; O.vdcAlvo = quadroNo; O.vdcCard = codigo;
    var v = o.venda || {};
    try {
      vdcDetalhe({ id: Number(codigo), status: 'fechou', created_by: 'eletroposto', cliente_nome: nomeCliente(o), cliente_telefone: '', cidade: v.cidade || '', vendedor_nome: '' },
        { alvo: quadroNo, semFechamento: true, semTrello: true, secoesExtra: secoesDaJornada(), aoMudar: agendarReler });
    } catch (e) { O.vdcNo = null; O.vdcAlvo = null; O.vdcCard = ''; return null; }
    esperarDocs();
    return oculto;
  }
  /** Espera a lista de arquivos do quadro chegar e redesenha uma vez (os "Ver" e os "Documentos recebidos" dependem dela). */
  function esperarDocs() {
    if (O.esperaDocs) clearInterval(O.esperaDocs);
    var t0 = Date.now();
    O.esperaDocs = setInterval(function () {
      var st = quadro();
      if ((st && !st.carregando && st.docs) || Date.now() - t0 > 15000 || !O.chave) { clearInterval(O.esperaDocs); O.esperaDocs = 0; if (st && O.chave) desenharObra(); }
    }, 300);
  }
  /** "Anexar arquivos": o bloco da solar (Jornada.anexador), montado uma vez por cliente e reaproveitado a cada desenho. */
  function garantirAnexador() {
    var J = window.Jornada; var codigo = O.vdcCard;
    if (!codigo || !J || !J.anexador || typeof J.anexador.montar !== 'function') return null;
    if (O.anxNo && O.anxCard === codigo) return O.anxNo;
    var w = el('div', 'jep-anx');
    try {
      // Depois de confirmar: a página relê o cliente e os itens refletem os arquivos novos.
      var bloco = J.anexador.montar({ linha: 'eletroposto', card: codigo, aoMover: function () { agendarReler(); } });
      if (!bloco) return null;
      w.appendChild(bloco);
    } catch (e) { return null; }
    avisarRepetidos(w);
    O.anxNo = w; O.anxCard = codigo;
    return w;
  }
  /** Solta o anexador (devolve o estado da solar) e fecha o quadro escondido. Só solta se a solar ainda aponta para este cliente. */
  function soltarAnexos() {
    var J = window.Jornada;
    if (O.anxNo && J && J.anexador && typeof J.anexador.soltar === 'function') {
      try {
        var so = J.h && typeof J.h.O === 'function' ? J.h.O() : null;
        if (!so || (so.anxLinha === 'eletroposto' && String(so.card) === O.anxCard)) J.anexador.soltar();
      } catch (e) { /* já solto */ }
    }
    O.anxNo = null; O.anxCard = '';
    if (O.vdcNo && quadro() && typeof vdcFechar === 'function') { try { vdcFechar(O.vdcAlvo); } catch (e2) { /* já fechado */ } }
    O.vdcNo = null; O.vdcAlvo = null; O.vdcCard = '';
    if (O.reler) { clearTimeout(O.reler); O.reler = 0; }
    if (O.esperaDocs) { clearInterval(O.esperaDocs); O.esperaDocs = 0; }
  }
  /** No anexador: se dois arquivos da lista são sugeridos para o MESMO tipo, o segundo ganha um aviso. Lê a pergunta ("Parece X. É isto?") que o anexador já desenha. */
  function avisarRepetidos(raiz) {
    if (typeof MutationObserver !== 'function') return;
    var fila = 0;
    var obs = new MutationObserver(function () {
      if (fila) return;
      fila = setTimeout(function () {
        fila = 0; obs.disconnect();
        Array.prototype.forEach.call(raiz.querySelectorAll('.jep-anx-dup'), function (x) { x.remove(); });
        var vistos = {};
        Array.prototype.forEach.call(raiz.querySelectorAll('.jor-anx-q'), function (q) {
          var tipo = (q.textContent || '').replace(/^\s*Parece\s+/i, '').replace(/[.\s]*\S+\s+isto\?\s*$/i, '').trim();
          if (!tipo) return;
          if (vistos[tipo]) q.parentNode.insertBefore(el('p', 'jep-anx-dup', 'Já tem um arquivo sugerido como ' + tipo + '. Confira qual é o certo.'), q);
          else vistos[tipo] = 1;
        });
        obs.observe(raiz, { childList: true, subtree: true });
      }, 0);
    });
    obs.observe(raiz, { childList: true, subtree: true });
  }

  /** Anexa direto no item (o mesmo envio do quadro: reduz a foto, sobe e registra). Sem o quadro, o envio de 3 passos daqui. */
  function anexarNoSlot(slot, rot, arqs) {
    if (!slot || !arqs.length || O.envio[slot]) return;
    var st = quadro(); delete O.erroSlot[slot];
    O.envio[slot] = arqs.length > 1 ? 'Enviando ' + arqs.length + ' arquivos…' : 'Enviando…';
    desenharObra();
    var p;
    if (st && typeof window.vdcAnexar === 'function') {
      p = Promise.resolve(window.vdcAnexar(st, { chave: slot }, arqs)).then(function () {
        var erro = st.msgDoc && st.msgDoc[slot]; var res = st.resDoc && st.resDoc[slot];
        if (!erro && res && res.falhas && res.falhas.length) erro = res.falhas[0].msg;
        return erro || '';
      });
    } else p = enviarDireto(slot, arqs);
    p.then(fim, function () { fim('Não consegui anexar agora. Tente de novo.'); });
    function fim(erro) {
      delete O.envio[slot];
      if (erro) O.erroSlot[slot] = rot + ': ' + erro; else toast(arqs.length > 1 ? 'Arquivos anexados.' : 'Arquivo anexado.');
      agendarReler();
    }
  }
  /** O envio de 3 passos (upload-url, PUT no endereço assinado, registro), para quando o quadro não montou. */
  function enviarDireto(slot, arqs) {
    var codigo = O.vdcCard || codigoDoCard(O.obra || {});
    if (!codigo) return Promise.resolve('Esta venda não tem card ligado.');
    var base = '/gerador/clientes/eletroposto/' + encodeURIComponent(codigo) + '/docs';
    var erro = '';
    return arqs.reduce(function (cadeia, f) {
      return cadeia.then(function () {
        var mime = String(f.type || '').toLowerCase() || (/\.pdf$/i.test(String(f.name || '')) ? 'application/pdf' : '');
        if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(mime)) { erro = erro || 'Use uma foto (JPG, PNG) ou um PDF.'; return null; }
        if (f.size > 10 * 1024 * 1024) { erro = erro || 'O arquivo passa de 10 MB.'; return null; }
        return api(base + '/upload-url', 'POST', { slot: slot, mime: mime, bytes: f.size }).then(function (a) {
          var j = a.json || {};
          if (a.status !== 200 || j.ok === false || typeof j.upload_url !== 'string' || typeof j.caminho !== 'string' || !/^https:\/\//.test(j.upload_url)) { erro = erro || msgDe(a, 'Não consegui iniciar o envio agora.'); return null; }
          var h = {}; var cab = j.cabecalhos && typeof j.cabecalhos === 'object' ? j.cabecalhos : {}; var temTipo = false;
          Object.keys(cab).forEach(function (k) { if (/^(content-length|host|authorization|cookie)$/i.test(k)) return; if (/^content-type$/i.test(k)) temTipo = true; h[k] = String(cab[k]); });
          if (!temTipo) h['Content-Type'] = mime;
          return fetch(j.upload_url, { method: String(j.metodo || 'PUT').toUpperCase() === 'POST' ? 'POST' : 'PUT', headers: h, body: f }).then(function (r) {
            if (!r.ok) { erro = erro || 'O envio não terminou. Tente de novo.'; return null; }
            return api(base, 'POST', { slot: slot, caminho: j.caminho }).then(function (b) {
              if (b.status < 200 || b.status >= 300 || (b.json && b.json.ok === false)) erro = erro || msgDe(b, 'O arquivo subiu, mas não consegui registrar. Tente de novo.');
            });
          }, function () { erro = erro || 'Sem conexão. Tente de novo.'; });
        });
      });
    }, Promise.resolve()).then(function () { return erro; });
  }
  /** Troca o arquivo do item (o servidor põe o novo no lugar do antigo). */
  function trocarArquivo(slot, rot, a, f) {
    var st = quadro(); if (!st || typeof window.vdcTrocarEnviar !== 'function' || !f) return;
    delete O.erroSlot[slot]; O.envio[slot] = 'Trocando…'; desenharObra();
    Promise.resolve(window.vdcTrocarEnviar(st, a, f)).then(function (r) {
      delete O.envio[slot]; if (r && r.ok === false) O.erroSlot[slot] = rot + ': ' + (r.erro || 'Não consegui trocar agora.');
      agendarReler();
    }, function () { delete O.envio[slot]; O.erroSlot[slot] = rot + ': não consegui trocar agora.'; agendarReler(); });
  }
  /** Botão que abre o seletor do aparelho (fotos ou PDF). */
  function botaoArquivo(rot, cls, aria, varios, aoEscolher) {
    var w = el('span', 'jep-arq');
    var b = btn(rot, cls, null); b.setAttribute('aria-label', aria);
    var inp = el('input'); inp.type = 'file'; inp.accept = ACEITA; inp.multiple = !!varios; inp.hidden = true; inp.tabIndex = -1; inp.setAttribute('aria-hidden', 'true');
    b.addEventListener('click', function () { inp.click(); });
    inp.addEventListener('change', function () { var arqs = Array.prototype.slice.call(inp.files || []); inp.value = ''; if (arqs.length) aoEscolher(arqs); });
    return add(w, b, inp);
  }
  /** O link "Ver" de um arquivo. O endereço assinado vale 5 min: depois de 4, relê a lista antes de abrir. */
  function linkArquivo(a, rot, aria) {
    if (!a || !/^https:\/\//.test(String(a.url || ''))) return null;
    var l = el('a', 'jep-btn jep-btn-link', rot); l.href = a.url; l.target = '_blank'; l.rel = 'noopener noreferrer'; l.setAttribute('aria-label', aria);
    l.addEventListener('click', function (ev) {
      var st = quadro();
      if (!st || !st.docs || Date.now() - (st.docs.t || 0) < 240000 || typeof vdcRecarregarDocs !== 'function') return;
      ev.preventDefault();
      var w = window.open('', '_blank'); if (w) { try { w.opener = null; } catch (e) { /* sem opener */ } }
      Promise.resolve(vdcRecarregarDocs(st)).then(function () {
        var novo = ((st.docs && st.docs.arquivos) || []).filter(function (x) { return String(x.id) === String(a.id); })[0];
        var u = novo && novo.url;
        if (w && /^https:\/\//.test(String(u || ''))) w.location.href = u; else if (w) w.close();
      });
    });
    return l;
  }
  /** O nome de um item do dossiê: o texto do item da jornada; sem ele, o rótulo do quadro. */
  function rotuloDoSlot(slot) {
    var achou = '';
    etapasDe(O.obra || {}).forEach(function (e) { (e.itens || []).forEach(function (it) { if (!achou && it.tipo === 'anexo' && it.slot === slot) achou = it.texto; }); });
    if (achou) return achou;
    var st = quadro();
    return typeof vdcRotuloSlot === 'function' && st ? vdcRotuloSlot(st, slot) : nomeBonito(String(slot || '').replace(/_/g, ' '));
  }

  // ── O desenho da página ────────────────────────────────────────────────────
  function abaValida(o, aba) { return aba === 'resumo' || !!etapaPorN(o, aba); }
  function desenharObra() {
    var c = corpo(); if (!c || !O.chave) return;
    var foco = document.activeElement;
    var raiz = el('div', 'jep');
    if (O.erro || !O.obra) {
      raiz.appendChild(add(el('div', 'jep-topo'), btn('Clientes', '', abrirLista)));
      var er = el('div', 'jep-vazio-p'); er.setAttribute('role', 'alert');
      add(er, el('b', '', 'O cliente não abriu'), el('span', '', O.erro || 'Cliente não carregado.'));
      var rt = btn('Tentar de novo', '', function () { abrirObra(O.chave); }); rt.style.marginTop = '12px'; er.appendChild(rt);
      raiz.appendChild(er); c.replaceChildren(raiz); return;
    }
    var o = O.obra;
    if (etapasDe(o).length) TOTAL_VISTO = etapasDe(o).length;
    if (!abaValida(o, O.aba)) O.aba = 'resumo';
    raiz.appendChild(cabecalho(o));
    if (O.msg) { var m = el('p', 'jep-erro jep-msg', O.msg); m.setAttribute('role', 'alert'); raiz.appendChild(m); }
    if (o.cancelada) {
      var fx = el('div', 'jep-faixa'); fx.appendChild(el('span', '', 'Venda cancelada em ' + dataBr(dia(o.cancelada.em)) + ' por ' + nomeBonito(o.cancelada.por) + '. Motivo: ' + o.cancelada.motivo));
      if (eAdm() && o.pode && o.pode.descancelar) fx.appendChild(btn('Desfazer o cancelamento', '', descancelarDialogo));
      raiz.appendChild(fx);
    } else if (o.espera) {
      var av = el('div', 'jep-aviso'); av.setAttribute('role', 'status');
      av.appendChild(el('span', '', 'Em espera (' + (ROT_MOTIVO[o.espera.motivo] || o.espera.motivo) + ') desde ' + dataBr(dia(o.espera.desde)) + '. O atraso não conta enquanto espera.'));
      raiz.appendChild(av);
    }
    var qd = garantirQuadro(o);
    // "Anexar arquivos" no topo, em todas as abas (como na solar). Venda cancelada não recebe arquivo.
    if (!o.cancelada) { var anx = garantirAnexador(); if (anx) raiz.appendChild(anx); }
    raiz.appendChild(barraAbas(o));
    var painel = el('section', 'jep-cartao jep-painel'); painel.id = 'jep-aba-corpo'; painel.tabIndex = -1;
    painel.setAttribute('role', 'tabpanel'); painel.setAttribute('aria-labelledby', 'jep-ab-' + O.aba);
    if (O.aba === 'resumo') abaResumo(painel, o); else abaPasso(painel, o, etapaPorN(o, O.aba));
    raiz.appendChild(painel);
    if (qd) raiz.appendChild(qd);
    c.replaceChildren(raiz);
    // Quem estava escrevendo ou escolhendo no anexador continua lá depois do redesenho.
    if (foco && foco !== document.body && O.anxNo && O.anxNo.contains(foco)) { try { foco.focus({ preventScroll: true }); } catch (e) { /* sem foco */ } }
    var sel = raiz.querySelector('.jep-ab.sel'); var trilho = sel && sel.parentNode;
    if (trilho) {
      if (trilho.scrollWidth > trilho.clientWidth && sel.offsetLeft + sel.offsetWidth > trilho.clientWidth) trilho.scrollLeft = sel.offsetLeft + sel.offsetWidth - trilho.clientWidth + 8;
      var fim = function () { trilho.classList.toggle('rola', trilho.scrollWidth - trilho.clientWidth - trilho.scrollLeft > 4); };
      trilho.addEventListener('scroll', fim, { passive: true }); fim();
    }
  }

  /** O selo da situação, no cabeçalho (some quando a faixa de cancelada ou o aviso de espera já dizem). */
  function situacaoObra(o) {
    var s = o.situacao || {};
    if (s.tipo === 'atrasada') return etq('Atrasada ' + plural(s.dias_atraso || 1, 'dia útil', 'dias úteis'), 'er');
    if (s.tipo === 'pos_venda') return etq('Pós-venda', 'ok');
    return etq('Em dia', 'ok');
  }
  function cabecalho(o) {
    var topo = el('header', 'jep-obra-cab');
    topo.appendChild(el('span', o.numero_contrato ? 'jep-num' : 'jep-num vazio', o.numero_contrato || 'Sem nº'));
    var t = el('div', 'jep-cab-t'); t.appendChild(el('h2', '', nomeCliente(o)));
    var l = el('div', 'jep-cab-l');
    var cid = cidadeUF(o.venda || {}); if (cid) l.appendChild(el('span', '', cid));
    if (!o.cancelada && !o.espera) l.appendChild(situacaoObra(o));
    if (l.firstChild) t.appendChild(l);
    topo.appendChild(t);
    var pode = o.pode || {};
    var ac = el('div', 'jep-cab-ac');
    ac.appendChild(btn('Clientes', '', abrirLista));
    if (!o.cancelada && mostraContrato(o)) ac.appendChild(btn('Gerar contrato', '', gerarContrato));
    if (!o.cancelada && o.espera) ac.appendChild(btn('Retomar', '', retomar));
    else if (pode.esperar) ac.appendChild(btn('Esperar', '', esperarDialogo));
    if (eAdm() && pode.cancelar) ac.appendChild(btn('Venda cancelada', 'jep-btn-disc', cancelarDialogo));
    topo.appendChild(ac);
    return topo;
  }

  /** O que falta para concluir a etapa (o que trava). A data pedida na conclusão não entra. */
  function faltaDa(e) { return (e.itens || []).filter(function (i) { return !i.feito && !i.opcional && !NA_CONCLUSAO[i.id]; }); }

  function barraAbas(o) {
    var cx = el('nav', 'jep-abas-p'); cx.setAttribute('aria-label', 'Passos do cliente');
    var trilho = el('div', 'jep-abas-tr'); trilho.setAttribute('role', 'tablist');
    var T = etapasDe(o).length;
    var itens = [{ id: 'resumo', txt: 'Resumo' }].concat(etapasDe(o).map(function (e) { return { id: Number(e.n), txt: e.curto || e.nome, e: e }; }));
    itens.forEach(function (p) {
      var e = p.e; var est = !e ? '' : e.concluida ? 'feito' : e.atual ? 'atual' : '';
      var sel = String(p.id) === String(O.aba);
      var b = el('button', 'jep-ab' + (est ? ' ' + est : '') + (sel ? ' sel' : '') + (e ? ' num' : ' res'));
      b.type = 'button'; b.id = 'jep-ab-' + p.id; b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', sel ? 'true' : 'false'); b.tabIndex = sel ? 0 : -1;
      if (sel) b.setAttribute('aria-controls', 'jep-aba-corpo');
      if (e) {
        var mk = el('span', 'jep-ab-mk'); mk.setAttribute('aria-hidden', 'true');
        if (est === 'feito') mk.appendChild(iconeOk()); else mk.textContent = String(e.n);
        b.appendChild(mk);
      }
      b.appendChild(el('span', 'jep-ab-t', p.txt));
      if (e) b.appendChild(srTxt(', passo ' + e.n + ' de ' + T + ({ feito: ', concluído', atual: ', passo da vez' }[est] || ', em aberto')));
      b.addEventListener('click', function () { irAba(p.id); });
      b.addEventListener('keydown', function (ev) {
        var k = ev.key; if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].indexOf(k) < 0) return;
        ev.preventDefault();
        var abas = Array.prototype.slice.call(trilho.querySelectorAll('.jep-ab'));
        var j = abas.indexOf(b);
        var alvo = k === 'Home' ? abas[0] : k === 'End' ? abas[abas.length - 1] : abas[(j + (k === 'ArrowRight' ? 1 : -1) + abas.length) % abas.length];
        if (alvo) alvo.click();
      });
      trilho.appendChild(b);
    });
    cx.appendChild(trilho);
    return cx;
  }
  /** Troca de aba: desenha, devolve o foco à aba e sobe a página até a barra quando ela já passou do topo. */
  function irAba(id) {
    O.aba = id === 'resumo' ? 'resumo' : Number(id); O.faltam = null; desenharObra();
    var b = document.getElementById('jep-ab-' + O.aba); if (b) { try { b.focus({ preventScroll: true }); } catch (e) { /* sem foco */ } }
    var barra = document.querySelector('#jep-corpo .jep-abas-p');
    if (barra) {
      var topo = barra.getBoundingClientRect().top + window.scrollY - 8;
      if (window.scrollY > topo) {
        var reduz = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        window.scrollTo({ top: topo, behavior: reduz ? 'auto' : 'smooth' });
      }
    }
  }

  // ── Um passo ───────────────────────────────────────────────────────────────
  function abaPasso(c, o, e) {
    var lista = etapasDe(o); var T = lista.length; var i = lista.indexOf(e); var prox = lista[i + 1] || null;
    var cab = el('div', 'jep-passo-cab');
    var tt = el('div', 'jep-passo-tt');
    tt.appendChild(el('span', 'jep-passo-de', 'Passo ' + e.n + ' de ' + T));
    tt.appendChild(el('h3', '', e.nome));
    cab.appendChild(tt);
    var ld = el('div', 'jep-passo-ld');
    if (e.quem_costuma) ld.appendChild(el('span', 'jep-passo-quem', 'Quem costuma fazer: ' + e.quem_costuma));
    if (e.concluida) ld.appendChild(etq('Concluída em ' + ddmm(dia(e.concluida_em)) + (e.concluida_por ? ' por ' + nomeBonito(e.concluida_por) : ''), 'ok'));
    else if (e.atual && o.espera && !o.cancelada) ld.appendChild(etq('Em espera', 'av'));
    else if (e.atual && !o.cancelada) ld.appendChild(etq('Agora', 'vez'));
    else ld.appendChild(etq('Em aberto', 'av'));
    cab.appendChild(ld);
    c.appendChild(cab);
    // O prazo do passo da vez (a situação já está no selo do cabeçalho).
    if (e.atual && !o.cancelada && e.vence && !o.espera) {
      var pz = el('div', 'jep-prazo');
      var atras = (o.situacao || {}).tipo === 'atrasada';
      pz.appendChild(el('span', 'jep-prazo-d' + (atras ? ' er' : ''), (atras ? 'Venceu ' : 'Vence ') + dataBr(e.vence)));
      c.appendChild(pz);
    }
    // Os dados que vêm do formulário da venda: um atalho só, em vez de um botão por item.
    var temForm = (e.itens || []).some(function (it) { return it.tipo === 'dado' && !DADO_PROPRIO[it.id]; });
    if (temForm && !o.cancelada) {
      var dd = el('div', 'jep-passo-dados');
      dd.appendChild(el('span', '', 'Os dados deste passo ficam nos dados da venda.'));
      dd.appendChild(btn('Editar dados da venda', 'jep-btn-link', abrirVenda));
      c.appendChild(dd);
    }
    var ul = el('ul', 'jep-itens');
    var podeMarcar = !!e.atual && !o.cancelada;
    (e.itens || []).forEach(function (it) { ul.appendChild(linhaItem(o, e, it, podeMarcar)); });
    if (ul.firstChild) c.appendChild(ul);
    else c.appendChild(el('p', 'jep-nota', 'Este passo não tem itens.'));
    var pe = rodapePasso(o, e, prox); if (pe) c.appendChild(pe);
  }

  function linhaItem(o, e, it, podeMarcar) {
    var li = el('li', 'jep-item' + (it.feito ? ' ok' : '') + (it.tipo === 'marca' ? ' marca' : ''));
    var t;
    if (it.tipo === 'marca') {
      // A caixa de marcar é o próprio tique do item, e o texto é o rótulo dela (alvo de toque maior).
      var marca = (o.checklist || {})[it.id];
      var idCx = 'jep-ck-' + e.n + '-' + it.id;
      var cx = el('input'); cx.type = 'checkbox'; cx.id = idCx; cx.name = idCx; cx.checked = !!(marca || it.feito); cx.disabled = !podeMarcar || O.ocupado;
      var tx = null;
      if (it.exige_texto) {
        tx = el('input', 'jep-in'); tx.type = 'text'; tx.name = 'ref-' + it.id; tx.maxLength = 200; tx.autocomplete = 'off'; tx.placeholder = 'Referência…'; tx.setAttribute('aria-label', 'Referência: ' + it.texto);
        tx.value = marca && marca.texto ? marca.texto : ''; tx.disabled = !podeMarcar || O.ocupado;
        tx.addEventListener('change', function () { if (cx.checked) marcar(it.id, true, tx.value.trim(), tx); });
      }
      cx.addEventListener('change', function () {
        var texto = tx ? tx.value.trim() : '';
        if (cx.checked && it.exige_texto && !texto) { cx.checked = false; O.msg = 'Escreva a referência antes de marcar.'; desenharObra(); return; }
        marcar(it.id, cx.checked, texto, cx);
      });
      li.appendChild(cx);
      t = el('label', 'jep-item-t'); t.htmlFor = idCx; t.appendChild(el('span', 'jep-item-n', it.texto));
      if (it.opcional) t.appendChild(el('span', 'jep-item-est', 'Opcional'));
      li.appendChild(t);
      if (tx) li.appendChild(add(el('div', 'jep-item-c larga'), tx));
      return li;
    }
    var ck = el('span', 'jep-ck'); ck.setAttribute('aria-hidden', 'true'); if (it.feito) ck.appendChild(iconeOk());
    li.appendChild(ck);
    t = el('div', 'jep-item-t'); t.appendChild(el('span', 'jep-item-n', it.texto));
    li.appendChild(t);
    if (it.tipo === 'anexo') {
      var slot = it.slot; var arqs = slot ? arquivosDe(slot) : null; var envio = slot ? O.envio[slot] : '';
      var est = envio ? ['st-env', envio] : it.feito ? ['st-ok', 'Recebido' + (arqs && arqs.length > 1 ? ' · ' + plural(arqs.length, 'arquivo', 'arquivos') : '')] : it.opcional ? ['', 'Opcional'] : ['st-falta', 'Falta'];
      t.appendChild(el('span', 'jep-item-est ' + est[0], est[1]));
      if (slot && !o.cancelada) {
        var ctl = el('div', 'jep-item-c');
        var ult = arqs && arqs.length ? arqs[0] : null;
        if (it.feito && ult) { var lv = linkArquivo(ult, 'Ver', 'Ver: ' + it.texto); if (lv) ctl.appendChild(lv); }
        var varios = slotVarios(slot);
        if (!it.feito || varios) {
          var ba = botaoArquivo(it.feito ? 'Adicionar' : 'Anexar', '', (it.feito ? 'Adicionar arquivo: ' : 'Anexar: ') + it.texto, varios, function (fs) { anexarNoSlot(slot, it.texto, fs); });
          if (envio) ba.firstChild.disabled = true;
          ctl.appendChild(ba);
        } else if (ult && quadro() && typeof window.vdcTrocarEnviar === 'function') {
          var bt = botaoArquivo('Trocar', 'jep-btn-link', 'Trocar o arquivo: ' + it.texto, false, function (fs) { trocarArquivo(slot, it.texto, ult, fs[0]); });
          if (envio) bt.firstChild.disabled = true;
          ctl.appendChild(bt);
        }
        if (ctl.firstChild) li.appendChild(ctl);
      }
      if (slot && O.erroSlot[slot]) { var ms = el('p', 'jep-erro jep-item-msg', O.erroSlot[slot]); ms.setAttribute('role', 'alert'); li.appendChild(ms); }
      return li;
    }
    // dado
    if (DADO_PROPRIO[it.id] && !it.feito) t.appendChild(el('span', 'jep-item-est', DADO_PROPRIO[it.id]));
    else if (it.opcional && !it.feito) t.appendChild(el('span', 'jep-item-est', 'Opcional'));
    else if (!it.feito) t.appendChild(el('span', 'jep-item-est st-falta', 'Falta'));
    return li;
  }

  /** O pé do passo: o que falta e UM botão que conclui e leva ao próximo. Passo concluído: só o atalho para o próximo. */
  function rodapePasso(o, e, prox) {
    if (o.cancelada) return null;
    var cx = el('div', 'jep-pe'); var barra = el('div', 'jep-portao-barra'); cx.appendChild(barra);
    if (e.concluida) {
      if (!prox) return null;
      barra.className += ' so-bt';
      barra.appendChild(btn('Ir para o passo ' + prox.n, 'jep-btn-grande', function () { irAba(prox.n); }));
      return cx;
    }
    if (!e.atual) {
      var ant = etapasDe(o)[etapasDe(o).indexOf(e) - 1];
      barra.appendChild(el('p', 'jep-portao-frase', ant ? 'Este passo abre para concluir quando o passo ' + ant.n + ' for concluído. Os arquivos já podem ser anexados.' : 'Este passo ainda não abriu.'));
      return cx;
    }
    var pode = !!(o.pode && o.pode.concluir);
    var lista = O.faltam && O.faltam.n === e.n ? O.faltam.lista.map(function (f) { return f.texto; }) : faltaDa(e).map(function (i) { return i.texto; });
    var frase;
    if (lista.length) {
      frase = el('div', 'jep-portao-frase'); frase.appendChild(el('span', '', 'Para concluir, falta:'));
      var ul = el('ul', 'jep-pe-falta'); lista.forEach(function (t) { ul.appendChild(el('li', '', t)); }); frase.appendChild(ul);
    } else frase = el('p', 'jep-portao-frase', pode ? 'Tudo pronto para concluir.' : 'Tudo pronto. Este passo não pode ser concluído agora.');
    frase.id = 'jep-pe-motivo'; barra.appendChild(frase);
    var rot = prox ? 'Concluir e ir para o passo ' + prox.n : 'Concluir a obra';
    var bc = btn(rot, 'jep-btn-pri jep-btn-grande', function () { concluirClique(o, e, bc); });
    bc.disabled = !pode || O.ocupado || lista.length > 0;
    if (bc.disabled) bc.setAttribute('aria-describedby', 'jep-pe-motivo');
    barra.appendChild(bc);
    return cx;
  }

  // ── O Resumo ───────────────────────────────────────────────────────────────
  function abaResumo(c, o) {
    var g = el('div', 'jep-res-g');
    var esq = el('div', 'jep-res-col'); var dir = el('div', 'jep-res-col');
    add(esq, grupoCliente(o), grupoVenda(o));
    add(dir, grupoAndamento(o), grupoDocs(o));
    add(g, esq, dir); c.appendChild(g);
    var din = blocoDinheiro(o); if (din) c.appendChild(din);
  }
  function tituloGrupo(txt, extra) { var t = el('div', 'jep-grp-t'); t.appendChild(el('h3', '', txt)); if (extra) t.appendChild(extra); return t; }
  function linhaRes(rot, valor, sub) {
    var r = el('div', 'jep-rc'); r.appendChild(el('span', 'jep-rc-rot', rot));
    var v = el('div', 'jep-rc-v' + (valor ? '' : ' vazio'), valor || 'A preencher');
    if (sub) v.appendChild(el('small', '', sub));
    r.appendChild(v); return r;
  }
  function grupoCliente(o) {
    var box = el('div', 'jep-grp'); box.appendChild(tituloGrupo('Cliente'));
    var v = o.venda || {}; var c = v.contratante || {};
    var g = el('div', 'jep-resumo');
    g.appendChild(linhaRes('Contratante', c.razao_social || '', c.cnpj ? 'CNPJ ou CPF ' + c.cnpj : ''));
    g.appendChild(linhaRes('Representante', c.representante ? c.representante + (c.cargo ? ', ' + c.cargo : '') : ''));
    g.appendChild(linhaRes('Local', v.local_obra || '', v.local_obra ? '' : cidadeUF(v)));
    g.appendChild(linhaRes('Contato', [c.telefone, c.email].filter(Boolean).join(' · ')));
    if (v.co_contratante && v.co_contratante.nome) g.appendChild(linhaRes('Co-contratante', v.co_contratante.nome, v.co_contratante.cpf ? 'CPF ' + v.co_contratante.cpf : ''));
    box.appendChild(g);
    return box;
  }
  function escopoTexto(e) {
    var p = [];
    if (e.carregador_modelo || e.carregador_kw) {
      var mod = String(e.carregador_modelo || ''); var kwTxt = e.carregador_kw ? numBr(e.carregador_kw) + ' kW' : '';
      p.push([/^carregador/i.test(mod) ? '' : 'Carregador', mod, kwTxt && mod.indexOf(kwTxt) < 0 ? kwTxt : '', e.carregador_qtd ? '× ' + e.carregador_qtd : ''].filter(Boolean).join(' '));
    }
    if (e.fv_kwp) p.push('FV ' + numBr(e.fv_kwp) + ' kWp'); else if (e.fv_kwp === 0) p.push('sem FV');
    if (e.carport_modulos) p.push('carport ' + e.carport_modulos + ' módulos'); else if (e.carport_modulos === 0) p.push('sem carport');
    if (e.padrao_a) p.push('padrão ' + numBr(e.padrao_a) + ' A');
    if (e.trafo) p.push('trafo');
    if (e.nexus && e.nexus.ativo) p.push('NEXUS' + (e.nexus.pct ? ' ' + numBr(e.nexus.pct) + '%' : '') + (e.nexus.repasse ? ', repasse ' + e.nexus.repasse : ''));
    return p.join(' · ');
  }
  /** Os prazos numa linha (o dia zero aparece só aqui). */
  function prazosTexto(o) {
    if (o.prazo_conforme_contrato || !o.cronograma) return 'Conforme contrato';
    var cr = o.cronograma;
    var p = ['Material até ' + dataOuTexto(cr.material_ate), 'montagem ' + dataOuTexto(cr.montagem_de) + ' a ' + dataOuTexto(cr.montagem_ate), 'termo até ' + dataOuTexto(cr.termo_ate)];
    return p.join(' · ');
  }
  function notasTexto(n) {
    if (!n) return '';
    var p = [];
    if (n.nfe_numero || typeof n.nfe_valor_centavos === 'number') p.push('NF-e' + (n.nfe_numero ? ' ' + n.nfe_numero : '') + (typeof n.nfe_valor_centavos === 'number' ? ' (' + reais(n.nfe_valor_centavos) + ')' : ''));
    if (n.nfse_numero || typeof n.nfse_valor_centavos === 'number') p.push('NFS-e' + (n.nfse_numero ? ' ' + n.nfse_numero : '') + (typeof n.nfse_valor_centavos === 'number' ? ' (' + reais(n.nfse_valor_centavos) + ')' : ''));
    return p.join(' · ');
  }
  function grupoVenda(o) {
    var v = o.venda || {}; var vl = v.valores || {}; var adm = eAdm() && !!o.dinheiro;
    var temDados = !!((v.contratante || {}).razao_social);
    var be = btn(temDados ? 'Editar dados da venda' : 'Preencher dados da venda', 'jep-btn-link', abrirVenda);
    var box = el('div', 'jep-grp'); box.appendChild(tituloGrupo('Venda', o.cancelada ? null : be));
    var g = el('div', 'jep-resumo');
    g.appendChild(linhaRes('Escopo', escopoTexto(v.escopo || {})));
    // O total mora aqui para quem não é ADM. O ADM vê o mesmo número como "Vendido", no Dinheiro, logo abaixo.
    if (!adm) g.appendChild(linhaRes('Total', vl.total_centavos ? reais(vl.total_centavos) : ''));
    g.appendChild(linhaRes('Pagamento', v.financiamento ? 'Financiamento: ' + v.financiamento.banco : (v.parcelas && v.parcelas.length ? plural(v.parcelas.length, 'parcela', 'parcelas') + ' direto com a empresa' : '')));
    var cr = o.cronograma; var dz = cr && cr.com_datas && cr.dia_zero ? 'Contado a partir de ' + dataBr(cr.dia_zero) + ' (dia zero)' : '';
    g.appendChild(linhaRes('Prazos', prazosTexto(o), dz));
    var nt = notasTexto(v.notas); if (nt) g.appendChild(linhaRes('Notas', nt, v.notas && v.notas.data ? 'Emitidas em ' + dataBr(v.notas.data) : ''));
    var gar = o.garantia || {};
    g.appendChild(linhaRes('Garantia', (gar.meses || 24) + ' meses', gar.vence_em ? 'Até ' + dataBr(gar.vence_em) : 'Começa no termo de entrega'));
    g.appendChild(linhaRes('Vendida', dataBr(dia(o.vendido_em)) + (o.vendido_por ? ' por ' + nomeBonito(o.vendido_por) : '')));
    box.appendChild(g);
    return box;
  }
  function grupoAndamento(o) {
    var box = el('div', 'jep-grp'); box.appendChild(tituloGrupo('Andamento'));
    var ol = el('ol', 'jep-and');
    etapasDe(o).forEach(function (e) {
      var est = e.concluida ? 'feito' : e.atual ? 'atual' : '';
      var li = el('li', 'jep-and-l' + (est ? ' ' + est : ''));
      var mk = el('span', 'jep-ab-mk'); mk.setAttribute('aria-hidden', 'true');
      if (est === 'feito') mk.appendChild(iconeOk()); else mk.textContent = String(e.n);
      li.appendChild(mk);
      var tx = el('div', 'jep-and-tx'); tx.appendChild(el('b', '', e.nome));
      var s;
      if (e.concluida) s = el('span', 'jep-and-s', 'Concluída em ' + ddmm(dia(e.concluida_em)) + '.');
      else if (e.atual && !o.cancelada) {
        var f = faltaDa(e).length;
        s = el('span', 'jep-and-s' + (f ? ' er' : ''), f ? 'Falta ' + plural(f, 'item', 'itens') + '.' : 'Tudo pronto para concluir.');
      } else s = el('span', 'jep-and-s', o.cancelada && e.atual ? 'Parou aqui.' : 'Em aberto.');
      tx.appendChild(s); li.appendChild(tx);
      var ab = btn('Abrir', 'jep-btn-link', function () { irAba(e.n); }); ab.setAttribute('aria-label', 'Abrir o passo ' + e.n + ', ' + e.nome);
      li.appendChild(ab);
      ol.appendChild(li);
    });
    box.appendChild(ol);
    return box;
  }
  /** Os documentos recebidos, numa lista compacta (os que esperam conferência ficam no "Anexar arquivos", no topo). */
  function grupoDocs(o) {
    var box = el('div', 'jep-grp');
    var arqs = arquivosDe(null);
    box.appendChild(tituloGrupo('Documentos recebidos', arqs && arqs.length ? el('span', 'jep-etq', String(arqs.length)) : null));
    if (!codigoDoCard(o)) { box.appendChild(el('p', 'jep-nota', 'Esta venda não tem card ligado, então não recebe arquivos.')); return box; }
    if (!arqs) { box.appendChild(el('p', 'jep-nota', quadro() && !quadro().carregando ? 'Não consegui ler os documentos agora.' : 'Carregando…')); return box; }
    if (!arqs.length) { box.appendChild(el('p', 'jep-nota', 'Nenhum documento ainda. Use Anexar arquivos, no topo.')); return box; }
    var ul = el('ul', 'jep-rdocs');
    arqs.forEach(function (a) {
      var rot = rotuloDoSlot(a.slot);
      var li = el('li'); var tx = el('div', 'jep-rdocs-t'); tx.appendChild(el('b', '', rot));
      var meta = [a.rotulo && a.rotulo !== rot ? a.rotulo : '', a.em ? dataBr(dia(a.em)) : ''].filter(Boolean).join(' · ');
      if (meta) tx.appendChild(el('small', '', meta));
      li.appendChild(tx);
      var lk = linkArquivo(a, 'Abrir', 'Abrir ' + rot); if (lk) li.appendChild(lk);
      ul.appendChild(li);
    });
    box.appendChild(ul);
    return box;
  }
  /** O dinheiro, no fim do Resumo: o ADM vê Vendido, Recebido e A receber e marca cada parcela; quem não é ADM vê só as parcelas. */
  function blocoDinheiro(o) {
    var ps = o.parcelas || []; var pode = o.pode || {}; var adm = eAdm();
    var dz = el('section', 'jep-res-din'); dz.setAttribute('aria-labelledby', 'jep-din-t');
    var t = tituloGrupo(adm && o.dinheiro ? 'Dinheiro' : 'Parcelas'); t.firstChild.id = 'jep-din-t'; dz.appendChild(t);
    if (adm && o.dinheiro) {
      var d = o.dinheiro; var fx = el('div', 'jep-din-faixa');
      var cs = [['Vendido', d.total_centavos, ''], ['Recebido', d.recebido_centavos, ''], ['A receber', d.a_receber_centavos, '']];
      if (d.a_cobrar_centavos > 0) cs.push(['A cobrar agora', d.a_cobrar_centavos, 'cobrar']);
      cs.forEach(function (x) { var cc = el('div', 'jep-din-c' + (x[2] ? ' ' + x[2] : '')); add(cc, el('b', '', reais(x[1] || 0)), el('span', '', x[0])); fx.appendChild(cc); });
      dz.appendChild(fx);
    }
    if (!ps.length) { dz.appendChild(el('p', 'jep-nota', 'Nenhuma parcela definida. Preencha em Editar dados da venda.')); return dz; }
    var ul = el('ul', 'jep-lista');
    ps.forEach(function (x, i) {
      var rec = x.situacao === 'recebida';
      var sub = [ROT_GATILHO[x.gatilho] || x.gatilho];
      if (x.previsto_em && !rec) sub.push('previsto ' + ddmm(x.previsto_em));
      if (rec && typeof x.valor_recebido_centavos === 'number' && x.valor_recebido_centavos !== x.valor_centavos) sub.push('entrou ' + reais(x.valor_recebido_centavos));
      var li = el('li'); var a = el('span', 'jep-l-t'); add(a, el('b', '', numBr(x.pct) + '% · ' + reais(x.valor_centavos)), el('small', '', sub.join(' · ')));
      var lado = el('span', 'jep-l-ac');
      lado.appendChild(etq(rec ? (x.recebida_em ? 'Recebida em ' + ddmm(dia(x.recebida_em)) : 'Recebida') : x.situacao === 'a_cobrar' ? 'A cobrar' : 'Futura', rec ? 'ok' : x.situacao === 'a_cobrar' ? 'av' : ''));
      if (adm && !rec && pode.receber) { var bm = btn('Marcar como recebida', x.situacao === 'a_cobrar' ? '' : 'jep-btn-link', function () { receberDialogo(i, x); }); bm.setAttribute('aria-label', 'Marcar como recebida, parcela ' + (i + 1)); lado.appendChild(bm); }
      if (adm && rec) { var bd = btn('Desfazer', 'jep-btn-link', function () { desfazerDialogo(i); }); bd.setAttribute('aria-label', 'Desfazer o recebimento da parcela ' + (i + 1)); lado.appendChild(bd); }
      add(li, a, lado);
      ul.appendChild(li);
    });
    dz.appendChild(ul);
    return dz;
  }

  // ── Ações ──────────────────────────────────────────────────────────────────
  function marcar(id, feito, texto, ctl) {
    O.ocupado = true; O.msg = '';
    var corpoPedido = { id: id, feito: feito }; if (texto) corpoPedido.texto = texto;
    api('/gerador/jornada-ep/obra/' + encodeURIComponent(O.chave) + '/checklist', 'POST', corpoPedido).then(function (r) {
      O.ocupado = false;
      if (deuCerto(r)) { O.faltam = null; aceitar(r); return; }
      O.msg = msgDe(r, 'Não consegui marcar agora. Tente de novo.');
      if (r.json && r.json.recusa === 'etapa_concluida') { recarregarObra(); return; }
      if (ctl && ctl.type === 'checkbox') ctl.checked = !feito;
      desenharObra();
    });
  }

  /** Concluir: se o passo pede uma data (dia zero, termo de entrega), pergunta antes. Quem pede é o item da API, não o número da etapa. */
  function concluirClique(o, e, b) {
    var ids = (e.itens || []).map(function (i) { return i.id; });
    var soFaltaCemig = !!(o.checklist && o.checklist.so_falta_cemig);
    if (ids.indexOf('dia_zero') >= 0) return pedirData('Concluir o passo ' + e.n, 'Data do comprovante da 1ª parcela (dia zero)', 'O cronograma da obra conta a partir desta data.', o.dia_zero, 'dia_zero', e);
    if (ids.indexOf('termo_data') >= 0 && !soFaltaCemig) return pedirData('Concluir o passo ' + e.n, 'Data do termo de entrega assinado', 'A garantia de 24 meses começa nesta data.', o.termo_entrega_em, 'termo_entrega_em', e);
    b.disabled = true; enviarEtapa(e, null, null);
  }

  /** Conclui a etapa e vai para a próxima. `chaveData`/`valor` só quando o passo pede a data. Devolve a Promise com { ok, erro }. */
  function enviarEtapa(e, chaveData, valor) {
    O.ocupado = true; O.msg = ''; O.faltam = null;
    var corpoPedido = { n: e.n }; if (chaveData) corpoPedido[chaveData] = valor;
    return api('/gerador/jornada-ep/obra/' + encodeURIComponent(O.chave) + '/etapa', 'POST', corpoPedido, 30000).then(function (r) {
      O.ocupado = false;
      if (deuCerto(r)) {
        var lista = etapasDe(O.obra || {}); var prox = lista[lista.indexOf(etapaPorN(O.obra || {}, e.n)) + 1];
        O.aba = prox ? Number(prox.n) : 'resumo';
        toast('Passo ' + e.n + ' concluído.'); aceitar(r);
        var b = document.getElementById('jep-ab-' + O.aba); if (b) { try { b.focus({ preventScroll: true }); } catch (x) { /* sem foco */ } }
        return { ok: true };
      }
      var faltam = r.json && r.json.recusa === 'portao_incompleto' && Array.isArray(r.json.faltam) ? r.json.faltam : null;
      if (faltam) O.faltam = { n: e.n, lista: faltam };
      else O.msg = msgDe(r, 'Não consegui concluir agora.');
      if (r.json && r.json.recusa === 'nao_e_a_atual') { recarregarObra(); return { ok: false, erro: msgDe(r, '') }; }
      desenharObra();
      return { ok: false, erro: faltam ? 'Ainda falta algo neste passo. Veja a lista no pé do passo.' : msgDe(r, 'Não consegui concluir agora.'), faltam: faltam };
    });
  }

  function pedirData(titulo, rotulo, dica, atual, chaveData, e) {
    dialogo(titulo, function (c) {
      var lb = el('label', '', rotulo); var dt = el('input', 'jep-in'); dt.type = 'date'; dt.name = chaveData; dt.max = hoje(); dt.value = atual || '';
      lb.appendChild(dt);
      add(c, lb, el('p', 'jep-nota', dica));
      var info = el('div'); info.setAttribute('role', 'status'); c.appendChild(info);
      return { foco: dt };
    }, 'Concluir o passo', function (b, c) {
      var dt = c.querySelector('input'); var info = c.querySelector('[role=status]');
      if (!dt.value) { info.replaceChildren(el('p', 'jep-erro', 'Escolha a data.')); return; }
      if (dt.value > hoje()) { info.replaceChildren(el('p', 'jep-erro', 'A data não pode ser depois de hoje.')); return; }
      b.disabled = true; info.replaceChildren();
      enviarEtapa(e, chaveData, dt.value).then(function (r) {
        if (r.ok) { fecharDlg(); return; }
        b.disabled = false;
        if (r.faltam) { var box = el('div', 'jep-aviso'); box.appendChild(el('b', '', 'Ainda falta:')); var ul = el('ul'); r.faltam.forEach(function (f) { ul.appendChild(el('li', '', f.texto)); }); box.appendChild(ul); info.replaceChildren(box); }
        else info.replaceChildren(el('p', 'jep-erro', r.erro));
      });
    });
  }

  function esperarDialogo() {
    dialogo('Esperar', function (c) {
      var lb = el('label', '', 'Esperando quem?'); var m = el('select', 'jep-sel'); m.name = 'motivo'; m.style.width = '100%';
      MOTIVOS.forEach(function (x) { var op = el('option', '', x[1]); op.value = x[0]; m.appendChild(op); });
      lb.appendChild(m);
      add(c, lb, el('p', 'jep-nota', 'Enquanto espera, o passo não conta atraso.'));
      var info = el('p', 'jep-erro'); c.appendChild(info);
      return { foco: m };
    }, 'Salvar', function (b, c) {
      b.disabled = true;
      api('/gerador/jornada-ep/obra/' + encodeURIComponent(O.chave) + '/espera', 'POST', { motivo: c.querySelector('select').value }).then(function (r) {
        if (deuCerto(r)) { fecharDlg(); aceitar(r); return; }
        b.disabled = false; c.querySelector('.jep-erro').textContent = msgDe(r, 'Não consegui agora.');
      });
    });
  }
  function retomar() {
    api('/gerador/jornada-ep/obra/' + encodeURIComponent(O.chave) + '/espera', 'POST', { retomar: true }).then(function (r) {
      if (deuCerto(r)) { aceitar(r); return; }
      O.msg = msgDe(r, 'Não consegui retomar agora.'); desenharObra();
    });
  }
  function cancelarDialogo() {
    dialogoMotivo('Cancelar a venda', 'Cancelar a venda', function (motivo) {
      return api('/gerador/jornada-ep/obra/' + encodeURIComponent(O.chave) + '/cancelar', 'POST', { motivo: motivo }).then(function (r) {
        if (deuCerto(r)) { aceitar(r); return { ok: true }; }
        return { ok: false, erro: msgDe(r, 'Não consegui cancelar agora.') };
      });
    });
  }
  function descancelarDialogo() {
    dialogoMotivo('Desfazer o cancelamento', 'Desfazer', function (motivo) {
      return api('/gerador/jornada-ep/obra/' + encodeURIComponent(O.chave) + '/descancelar', 'POST', { motivo: motivo }).then(function (r) {
        if (deuCerto(r)) { aceitar(r); return { ok: true }; }
        return { ok: false, erro: msgDe(r, 'Não consegui agora.') };
      });
    });
  }
  function urlParcela(i, acao) { return '/gerador/jornada-ep/obra/' + encodeURIComponent(O.chave) + '/parcela/' + i + '/' + acao; }
  /** Só o ADM: marca a parcela como recebida, com a data e o valor (o valor começa igual ao da parcela). */
  function receberDialogo(i, x) {
    dialogo('Marcar parcela como recebida', function (c) {
      var l1 = el('label', '', 'Data do recebimento'); var dt = el('input', 'jep-in'); dt.type = 'date'; dt.max = hoje(); dt.value = hoje(); dt.name = 'rec_data'; l1.appendChild(dt);
      var l2 = el('label', '', 'Valor recebido (em reais)'); var vl = el('input', 'jep-in'); vl.type = 'text'; vl.inputMode = 'decimal'; vl.name = 'rec_valor'; vl.autocomplete = 'off'; vl.value = centavosParaTexto(x.valor_centavos); l2.appendChild(vl);
      var info = el('p', 'jep-erro'); info.setAttribute('role', 'alert');
      add(c, l1, l2, el('p', 'jep-nota', 'Parcela de ' + reais(x.valor_centavos) + '. Mude o valor só se entrou diferente.'), info);
      return { foco: dt };
    }, 'Marcar como recebida', function (b, c) {
      var info = c.querySelector('.jep-erro'); info.textContent = '';
      var data = c.querySelector('[name=rec_data]').value; var v = centavosDe(c.querySelector('[name=rec_valor]').value);
      if (!data || data > hoje()) { info.textContent = 'Escolha a data do recebimento (até hoje).'; return; }
      if (v === null || (typeof v === 'number' && isNaN(v))) { info.textContent = 'Informe o valor recebido. Use 1234,56.'; return; }
      b.disabled = true;
      api(urlParcela(i, 'receber'), 'POST', { data: data, valor_centavos: v }, 30000).then(function (r) {
        if (deuCerto(r)) { fecharDlg(); toast('Recebimento marcado.'); aceitar(r); return; }
        b.disabled = false; info.textContent = msgDe(r, 'Não consegui marcar agora. Tente de novo.');
      });
    });
  }
  function desfazerDialogo(i) {
    dialogo('Desfazer o recebimento', function (c) {
      var info = el('p', 'jep-erro'); info.setAttribute('role', 'alert');
      add(c, el('p', 'jep-nota', 'A parcela volta a aparecer como a cobrar ou futura.'), info);
      return { neutro: true };
    }, 'Desfazer', function (b, c) {
      b.disabled = true;
      api(urlParcela(i, 'desfazer'), 'POST', {}, 30000).then(function (r) {
        if (deuCerto(r)) { fecharDlg(); toast('Recebimento desfeito.'); aceitar(r); return; }
        b.disabled = false; c.querySelector('.jep-erro').textContent = msgDe(r, 'Não consegui desfazer agora. Tente de novo.');
      });
    });
  }

  /** Sai da jornada do eletroposto (a solar chama antes de abrir a dela): devolve o anexador e fecha o quadro escondido. */
  function sair() { fecharDlg(); soltarAnexos(); O.chave = null; O.obra = null; O.seq++; SEQ_LISTA++; }

  // ── O formulário da venda ──────────────────────────────────────────────────
  function abrirVenda() {
    var o = O.obra; if (!o) return;
    var v = o.venda; var c = v.contratante; var es = v.escopo; var nx = es.nexus || {};
    var F = {};   // os campos, por nome
    function inp(nome, valor, opc) {
      opc = opc || {};
      var i = el('input', 'jep-in'); i.type = opc.tipo || 'text'; i.value = valor === null || valor === undefined ? '' : valor; i.setAttribute('data-f', nome); i.name = nome; i.autocomplete = 'off'; i.spellcheck = false;
      if (opc.modo) i.inputMode = opc.modo; if (opc.max) i.maxLength = opc.max; if (opc.ph) i.placeholder = opc.ph;
      F[nome] = i; return i;
    }
    /** No celular os campos curtos dividem a linha de dois em dois. */
    var CURTOS = ['UF', 'Cidade', 'Potência (kW)', 'Quantidade de carregadores', 'Equipamento (NF-e)', 'Mão de obra (NFS-e)', 'Entrega do material (dias úteis)', 'Montagem (dias úteis)', 'FV (kWp)', 'Carport (módulos)', 'Padrão de entrada (A)', 'Série da NF-e', 'Valor da NF-e (em reais)', 'Valor da NFS-e (em reais)', 'Data de emissão das notas'];
    function lab(rot, ctl, cls) { var l = el('label', (cls || '') + (CURTOS.indexOf(rot) >= 0 ? ' curta' : ''), rot); l.appendChild(ctl); return l; }
    /** Seção recolhida do formulário: abre sozinha quando já tem dado (ou quando o erro é dela). */
    function secao(titulo, aberta) {
      var d = el('details', 'jep-sec'); d.open = !!aberta;
      d.appendChild(el('summary', '', titulo));
      var c = el('div', 'jep-sec-c'); d.appendChild(c); d.corpo = c; return d;
    }
    function ck(nome, rot, marcado, aoMudar) {
      var l = el('label', 'ck'); var x = el('input'); x.type = 'checkbox'; x.checked = !!marcado; F[nome] = x;
      if (aoMudar) x.addEventListener('change', aoMudar);
      add(l, x, document.createTextNode(rot)); return l;
    }
    var estado = {
      total0: v.valores && typeof v.valores.total_centavos === 'number' ? v.valores.total_centavos : null,
      parcelas: (v.parcelas && v.parcelas.length ? v.parcelas : [{ pct: 70, gatilho: 'emissao_nf' }, { pct: 15, gatilho: 'entrega_material' }, { pct: 15, gatilho: 'fim_obra' }]).map(function (p) { return { pct: String(p.pct).replace('.', ','), gatilho: p.gatilho, previsto: p.previsto_em || '', pct0: p.pct, valor0: typeof p.valor_centavos === 'number' ? p.valor_centavos : null }; })
    };
    var somaEl, valoresEl, parcelasEl;

    function totalAtual() { var t = centavosDe(F.total.value); return typeof t === 'number' && !isNaN(t) ? t : 0; }
    function atualizarValores() {
      var t = centavosDe(F.total.value), e = centavosDe(F.equip.value), m = centavosDe(F.mao.value);
      if ([t, e, m].some(function (x) { return typeof x === 'number' && isNaN(x); })) { valoresEl.className = 'jep-soma er'; valoresEl.textContent = 'Algum valor não está num formato que eu entenda. Use 1234,56.'; return; }
      if (e === null && m === null) { valoresEl.className = 'jep-soma'; valoresEl.textContent = ''; return; }
      var soma = (e || 0) + (m || 0);
      var ok = t !== null && soma === t;
      valoresEl.className = 'jep-soma ' + (ok ? 'ok' : 'er');
      valoresEl.textContent = 'Equipamento + mão de obra = ' + reais(soma) + (t === null ? '' : ok ? ' (bate com o total)' : ' (total ' + reais(t) + ', diferença ' + reais(soma - t) + ')');
    }
    /** Valor de cada parcela em centavos; a última absorve a sobra do arredondamento quando os % fecham 100. */
    function valoresDasParcelas() {
      var total = totalAtual(); var pcts = estado.parcelas.map(function (p) { var n = numeroDe(p.pct); return typeof n === 'number' && !isNaN(n) ? n : 0; });
      var soma = Math.round(pcts.reduce(function (a, b) { return a + b; }, 0) * 1000) / 1000;
      var vals = pcts.map(function (n) { return Math.round(total * n / 100); });
      if (soma === 100 && vals.length) { var s = 0; for (var i = 0; i < vals.length - 1; i++) s += vals[i]; vals[vals.length - 1] = total - s; }
      return { vals: vals, soma: soma };
    }
    function atualizarParcelas() {
      var r = valoresDasParcelas();
      Array.prototype.forEach.call(parcelasEl.querySelectorAll('.jep-pg-v'), function (s, i) { s.textContent = reais(r.vals[i] || 0); });
      somaEl.className = 'jep-soma ' + (r.soma === 100 ? 'ok' : 'er');
      somaEl.textContent = 'Soma dos percentuais: ' + numBr(r.soma) + '%' + (r.soma === 100 ? '' : ' (precisa fechar 100%)');
    }
    function desenharParcelas() {
      parcelasEl.replaceChildren();
      estado.parcelas.forEach(function (p, i) {
        var bloco = el('div', 'jep-pg-b'); var linha = el('div', 'jep-pg');
        var pct = el('input', 'jep-in'); pct.type = 'text'; pct.inputMode = 'decimal'; pct.value = p.pct; pct.setAttribute('aria-label', 'Percentual da parcela ' + (i + 1));
        pct.addEventListener('input', function () { p.pct = pct.value; atualizarParcelas(); });
        var g = el('select', 'jep-sel'); g.setAttribute('aria-label', 'Gatilho da parcela ' + (i + 1)); g.style.width = '100%';
        GATILHOS.forEach(function (x) { var op = el('option', '', x[1]); op.value = x[0]; if (x[0] === p.gatilho) op.selected = true; g.appendChild(op); });
        g.addEventListener('change', function () { p.gatilho = g.value; });
        var rm = btn('×', 'jep-btn-peq jep-pg-x', function () { estado.parcelas.splice(i, 1); desenharParcelas(); atualizarParcelas(); });
        rm.setAttribute('aria-label', 'Tirar a parcela ' + (i + 1)); rm.disabled = estado.parcelas.length <= 1;
        add(linha, pct, g, el('span', 'jep-pg-v', ''), rm);
        var lp = el('label', 'jep-pg-prev', 'Previsto para receber (opcional)'); var pv = el('input', 'jep-in'); pv.type = 'date'; pv.value = p.previsto || ''; pv.setAttribute('aria-label', 'Data prevista da parcela ' + (i + 1));
        pv.addEventListener('change', function () { p.previsto = pv.value; }); lp.appendChild(pv);
        add(bloco, linha, lp); parcelasEl.appendChild(bloco);
      });
    }

    var secF, secN;
    dialogo('Dados da venda', function (cx) {
      cx.appendChild(el('h3', 'jep-bloco um', 'Dados para contrato'));
      // Contratante
      var g1 = el('div', 'jep-campos');
      add(g1, lab('Razão social', inp('razao', c.razao_social, { max: 200 }), 'meia'), lab('CNPJ ou CPF', inp('cnpj', c.cnpj, { max: 30, modo: 'numeric' })),
        lab('Inscrição estadual (ou "isento")', inp('ie', c.ie, { max: 40 })), lab('Telefone', inp('tel', c.telefone, { max: 30, modo: 'tel' })), lab('E-mail', inp('email', c.email, { max: 120, tipo: 'email' })),
        lab('Sede (endereço)', inp('sede', c.sede, { max: 200 }), 'larga'), lab('Representante', inp('repr', c.representante, { max: 120 }), 'meia'), lab('Cargo', inp('cargo', c.cargo, { max: 80 })),
        lab('CPF do representante', inp('rcpf', c.representante_cpf, { max: 20, modo: 'numeric' })), lab('RG do representante', inp('rrg', c.representante_rg, { max: 40 })));
      cx.appendChild(g1);
      var co = v.co_contratante;
      var gco = el('div', 'jep-campos'); gco.hidden = !co;
      add(gco, lab('Co-contratante: nome', inp('co_nome', co ? co.nome : '', { max: 200 }), 'meia'), lab('CPF', inp('co_cpf', co ? co.cpf : '', { max: 30, modo: 'numeric' })));
      cx.appendChild(ck('co', 'Tem co-contratante', !!co, function () { gco.hidden = !F.co.checked; }));
      cx.appendChild(gco);
      // Local
      cx.appendChild(el('h4', '', 'Local da obra'));
      var g2 = el('div', 'jep-campos');
      add(g2, lab('Endereço do local', inp('local', v.local_obra, { max: 600 }), 'larga'), lab('Cidade', inp('cidade', v.cidade, { max: 80 }), 'meia'), lab('UF', inp('uf', v.uf, { max: 2 })),
        lab('Proposta ligada (número ou código)', inp('proposta', v.proposta_id, { max: 60 }), 'larga'));
      cx.appendChild(g2);
      // Escopo
      cx.appendChild(el('h4', '', 'Escopo'));
      var g3 = el('div', 'jep-campos');
      add(g3, lab('Carregador: modelo', inp('c_modelo', es.carregador_modelo, { max: 200 }), 'meia'), lab('Potência (kW)', inp('c_kw', es.carregador_kw === null ? '' : numBr(es.carregador_kw), { modo: 'decimal' })),
        lab('Quantidade de carregadores', inp('c_qtd', es.carregador_qtd === null ? '' : es.carregador_qtd, { modo: 'numeric' })));
      cx.appendChild(g3);
      var g4 = el('div', 'jep-campos');
      var fvIn = inp('fv', es.fv_kwp ? numBr(es.fv_kwp) : '', { modo: 'decimal' });
      var cpIn = inp('cp', es.carport_modulos ? es.carport_modulos : '', { modo: 'numeric' });
      function ligaSem(chk, campo) { return function () { campo.disabled = chk.checked; if (chk.checked) campo.value = ''; }; }
      var semFv = ck('semfv', 'Sem FV neste projeto', es.fv_kwp === 0, function () { ligaSem(F.semfv, fvIn)(); });
      var semCp = ck('semcp', 'Sem carport neste projeto', es.carport_modulos === 0, function () { ligaSem(F.semcp, cpIn)(); });
      fvIn.disabled = es.fv_kwp === 0; cpIn.disabled = es.carport_modulos === 0;
      add(g4, lab('FV (kWp)', fvIn), semFv, lab('Carport (módulos)', cpIn), semCp,
        lab('Padrão de entrada (A)', inp('padrao', es.padrao_a === null ? '' : numBr(es.padrao_a), { modo: 'decimal' })), ck('trafo', 'Inclui trafo', es.trafo));
      cx.appendChild(g4);
      var g5 = el('div', 'jep-campos'); g5.hidden = !nx.ativo;
      var rep = el('select', 'jep-sel'); rep.style.width = '100%'; F.repasse = rep;
      [['', 'A escolher na entrega'], ['semanal', 'Semanal'], ['quinzenal', 'Quinzenal'], ['mensal', 'Mensal']].forEach(function (x) { var op = el('option', '', x[1]); op.value = x[0]; if ((nx.repasse || '') === x[0]) op.selected = true; rep.appendChild(op); });
      add(g5, lab('NEXUS: % do faturamento bruto', inp('nx_pct', nx.pct === null || nx.pct === undefined ? '' : numBr(nx.pct), { modo: 'decimal' })), lab('Repasse', rep));
      cx.appendChild(ck('nx', 'Plataforma NEXUS contratada', !!nx.ativo, function () { g5.hidden = !F.nx.checked; }));
      cx.appendChild(g5);
      // Prazos
      cx.appendChild(el('h4', '', 'Prazos (dias úteis)'));
      var g7 = el('div', 'jep-campos'); g7.hidden = v.prazos === null;
      var pz = v.prazos || { material_du: 15, montagem_du: 10 };
      add(g7, lab('Entrega do material (dias úteis)', inp('p_mat', pz.material_du, { modo: 'numeric' })), lab('Montagem (dias úteis)', inp('p_mon', pz.montagem_du, { modo: 'numeric' })));
      cx.appendChild(ck('conforme', 'Prazo conforme contrato (contrato antigo, sem cronograma por datas)', v.prazos === null, function () { g7.hidden = F.conforme.checked; }));
      cx.appendChild(g7);
      // Texto livre
      cx.appendChild(el('h4', '', 'Textos do contrato (opcionais)'));
      var ta1 = el('textarea', 'jep-ta'); ta1.maxLength = 2000; ta1.value = v.antecedentes || ''; F.antec = ta1;
      var ta2 = el('input', 'jep-in'); ta2.maxLength = 600; ta2.value = v.substitui || ''; F.subst = ta2;
      add(cx, lab('Antecedentes (cláusula 1.3; vazio = a cláusula some)', ta1), lab('Substitui a minuta anterior (referência)', ta2));
      cx.appendChild(el('h3', 'jep-bloco', 'Valores e notas'));
      // Valores
      var vl = v.valores || {};
      var g6 = el('div', 'jep-campos');
      add(g6, lab('Total (R$)', inp('total', vl.total_centavos ? centavosParaTexto(vl.total_centavos) : '', { modo: 'decimal', ph: '0,00' })),
        lab('Equipamento (NF-e)', inp('equip', centavosParaTexto(vl.equipamento_centavos), { modo: 'decimal', ph: '0,00' })), lab('Mão de obra (NFS-e)', inp('mao', centavosParaTexto(vl.mao_obra_centavos), { modo: 'decimal', ph: '0,00' })));
      cx.appendChild(g6);
      valoresEl = el('p', 'jep-soma'); cx.appendChild(valoresEl);
      [F.total, F.equip, F.mao].forEach(function (i) { i.addEventListener('input', function () { atualizarValores(); atualizarParcelas(); }); });
      // Parcelas
      cx.appendChild(el('h4', '', 'Parcelas'));
      parcelasEl = el('div'); cx.appendChild(parcelasEl);
      somaEl = el('p', 'jep-soma'); somaEl.setAttribute('role', 'status'); cx.appendChild(somaEl);
      var add1 = btn('Adicionar parcela', 'jep-btn-peq', function () { if (estado.parcelas.length >= 6) return; estado.parcelas.push({ pct: '', gatilho: 'fim_obra' }); desenharParcelas(); atualizarParcelas(); });
      cx.appendChild(add1);
      // Financiamento
      secF = secao('Financiamento', !!v.financiamento);
      var gf = el('div', 'jep-campos'); gf.hidden = !v.financiamento;
      // O banco pode vir com uma observação comprida: campo de duas linhas, para o texto não ficar cortado.
      var bco = el('textarea', 'jep-ta fixo'); bco.rows = 2; bco.maxLength = 200; bco.name = 'banco'; bco.autocomplete = 'off'; bco.spellcheck = false; bco.setAttribute('data-f', 'banco');
      bco.value = v.financiamento ? v.financiamento.banco : ''; F.banco = bco;
      bco.addEventListener('keydown', function (e) { if (e.key === 'Enter') e.preventDefault(); });
      bco.addEventListener('input', function () { if (/[\r\n]/.test(bco.value)) bco.value = bco.value.replace(/[\r\n]+/g, ' '); });
      add(gf, lab('Banco', bco, 'larga'));
      add(secF.corpo, ck('fin', 'Será financiado por banco (se não marcar, é pagamento direto)', !!v.financiamento, function () { gf.hidden = !F.fin.checked; }), gf);
      cx.appendChild(secF);
      // Notas fiscais e tipo de estabelecimento (opcionais: o contrato sai sem eles, com a frase ajustada)
      var gnt = el('div', 'jep-campos'); var nt = v.notas || {};
      secN = secao('Notas fiscais e estabelecimento (opcionais)', !!(v.tipo_estabelecimento || Object.keys(nt).some(function (k) { return nt[k] !== null && nt[k] !== undefined && nt[k] !== ''; })));
      add(gnt, lab('NF-e (equipamentos): número', inp('nfe_n', nt.nfe_numero, { max: 30, modo: 'numeric' })),
        lab('Série da NF-e', inp('nfe_s', nt.nfe_serie, { max: 10 })),
        lab('Valor da NF-e (em reais)', inp('nfe_v', typeof nt.nfe_valor_centavos === 'number' ? centavosParaTexto(nt.nfe_valor_centavos) : '', { modo: 'decimal', ph: '0,00' })),
        lab('NFS-e (mão de obra): número', inp('nfse_n', nt.nfse_numero, { max: 30, modo: 'numeric' })),
        lab('Valor da NFS-e (em reais)', inp('nfse_v', typeof nt.nfse_valor_centavos === 'number' ? centavosParaTexto(nt.nfse_valor_centavos) : '', { modo: 'decimal', ph: '0,00' })),
        lab('Data de emissão das notas', inp('nf_data', nt.data, { tipo: 'date' })),
        lab('Tipo de estabelecimento (hotel, posto, loja...)', inp('estab', v.tipo_estabelecimento, { max: 60 }), 'larga'));
      secN.corpo.appendChild(gnt); cx.appendChild(secN);
      var info = el('p', 'jep-erro'); info.setAttribute('role', 'alert'); info.id = 'jep-venda-erro'; cx.appendChild(info);
      desenharParcelas(); atualizarParcelas(); atualizarValores();
      return { foco: F.razao };
    }, 'Salvar dados', function (b, cx) {
      var info = cx.querySelector('#jep-venda-erro'); info.textContent = '';
      var r = montarCorpo(F, estado);
      if (r.erro) { info.textContent = r.erro; if (/NF-?e|NFS-?e/i.test(r.erro)) secN.open = true; if (/banco/i.test(r.erro)) secF.open = true; return; }
      b.disabled = true;
      api('/gerador/jornada-ep/obra/' + encodeURIComponent(O.chave) + '/venda', 'PUT', r.corpo, 30000).then(function (res) {
        if (deuCerto(res)) { fecharDlg(); toast('Dados da venda salvos.'); O.faltam = null; recarregarObra(); return; }
        b.disabled = false; info.textContent = msgDe(res, 'Não consegui salvar agora. Tente de novo.');
      });
    }, true);
  }

  /** Lê o formulário e monta o corpo do PUT (centavos, nulos onde a API pede). Devolve { erro } ou { corpo }. */
  function montarCorpo(F, estado) {
    function txt(n) { return F[n].value.trim(); }
    function num(n, rot) { var x = numeroDe(F[n].value); if (typeof x === 'number' && isNaN(x)) throw new Error('"' + rot + '" não é um número válido.'); return x; }
    function din(n, rot) { var x = centavosDe(F[n].value); if (typeof x === 'number' && isNaN(x)) throw new Error('"' + rot + '" não é um valor válido. Use 1234,56.'); return x; }
    function inteiro(n, rot) { var x = num(n, rot); if (x !== null && Math.floor(x) !== x) throw new Error('"' + rot + '" precisa ser um número inteiro.'); return x; }
    try {
      var uf = txt('uf').toUpperCase(); if (uf && !/^[A-Z]{2}$/.test(uf)) throw new Error('A UF precisa ter duas letras.');
      var total = din('total', 'Total'); var equip = din('equip', 'Equipamento'); var mao = din('mao', 'Mão de obra');
      var parcelas = []; var soma = 0;
      estado.parcelas.forEach(function (p, i) {
        var n = numeroDe(p.pct);
        if (n === null || isNaN(n) || n <= 0 || n > 100) throw new Error('A parcela ' + (i + 1) + ' precisa de um percentual entre 0 e 100.');
        soma += n; parcelas.push({ pct: n, gatilho: p.gatilho, previsto_em: p.previsto || null });
      });
      soma = Math.round(soma * 1000) / 1000;
      var totalC = total === null ? 0 : total;
      parcelas.forEach(function (p) { p.valor_centavos = Math.round(totalC * p.pct / 100); });
      if (soma === 100 && parcelas.length) { var s = 0; for (var i = 0; i < parcelas.length - 1; i++) s += parcelas[i].valor_centavos; parcelas[parcelas.length - 1].valor_centavos = totalC - s; }
      // Parcela que não mudou (mesmo percentual, mesmo total) mantém o valor já gravado: venda antiga, que entrou pela carga com valor diferente da conta, continua editável.
      var total0 = estado.total0;
      parcelas.forEach(function (p, i) { var o = estado.parcelas[i]; if (o && o.valor0 !== null && total0 === totalC && Number(o.pct0) === p.pct) p.valor_centavos = o.valor0; });
      var pct = num('nx_pct', 'Percentual da NEXUS');
      if (pct !== null && pct > 100) throw new Error('O percentual da NEXUS vai de 0 a 100.');
      var corpoPedido = {
        contratante: { razao_social: txt('razao'), cnpj: txt('cnpj'), ie: txt('ie'), sede: txt('sede'), telefone: txt('tel'), email: txt('email'), representante: txt('repr'), cargo: txt('cargo'), representante_cpf: txt('rcpf'), representante_rg: txt('rrg') },
        co_contratante: F.co.checked ? { nome: txt('co_nome'), cpf: txt('co_cpf') } : null,
        local_obra: txt('local'), cidade: txt('cidade'), uf: uf, proposta_id: txt('proposta') || null,
        escopo: {
          carregador_modelo: txt('c_modelo'), carregador_kw: num('c_kw', 'Potência do carregador'), carregador_qtd: inteiro('c_qtd', 'Quantidade de carregadores'),
          fv_kwp: F.semfv.checked ? 0 : num('fv', 'FV'), carport_modulos: F.semcp.checked ? 0 : inteiro('cp', 'Módulos do carport'),
          padrao_a: num('padrao', 'Padrão de entrada'), trafo: F.trafo.checked,
          nexus: { ativo: F.nx.checked, pct: F.nx.checked ? pct : null, repasse: F.nx.checked && F.repasse.value ? F.repasse.value : null }
        },
        valores: { total_centavos: totalC, equipamento_centavos: equip, mao_obra_centavos: mao },
        parcelas: parcelas,
        financiamento: F.fin.checked ? { banco: txt('banco') } : null,
        prazos: F.conforme.checked ? null : { material_du: inteiro('p_mat', 'Prazo do material'), montagem_du: inteiro('p_mon', 'Prazo da montagem') },
        antecedentes: txt('antec') || null, substitui: txt('subst') || null,
        tipo_estabelecimento: txt('estab') || null,
        notas: (txt('nfe_n') || txt('nfe_s') || txt('nfse_n') || txt('nf_data') || txt('nfe_v') || txt('nfse_v'))
          ? { nfe_numero: txt('nfe_n'), nfe_serie: txt('nfe_s'), nfse_numero: txt('nfse_n'), data: txt('nf_data'), nfe_valor_centavos: din('nfe_v', 'Valor da NF-e'), nfse_valor_centavos: din('nfse_v', 'Valor da NFS-e') } : null
      };
      if (!F.conforme.checked && (!corpoPedido.prazos.material_du || !corpoPedido.prazos.montagem_du)) throw new Error('Os prazos em dias úteis precisam ser de 1 a 120.');
      if (F.fin.checked && !corpoPedido.financiamento.banco) throw new Error('Diga o banco do financiamento, ou desmarque.');
      return { corpo: corpoPedido };
    } catch (e) {
      return { erro: e && e.message ? e.message : 'Confira os campos.' };
    }
  }

  window.JornadaEp = { abrirLista: abrirLista, abrirObra: abrirObra, sair: sair };
})();
