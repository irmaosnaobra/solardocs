/* Jornada do eletroposto "chave na mao" (13/12/2026): a lista de Clientes e a Obra de 8 etapas, na aba Eletroposto > Clientes do /gerador.
 * Mesmo desenho do jornada.js (solar), sem tocar nele. Script classico, um IIFE. Expoe window.JornadaEp = { abrirLista, abrirObra }.
 * A API e /gerador/jornada-ep/* (api/src/routes/geradorJornadaEletroposto*.ts). Qualquer pessoa concluir qualquer etapa; "quem costuma fazer" e so texto.
 * Funcoes do index.html sao buscadas na hora da chamada, sempre com typeof: vdcFetch, admOk, vdcDetalhe, vdcFechar, showToast, epContratoDaJornada.
 * O DOM e montado com createElement e textContent (nada de HTML vindo do servidor).
 * Cor so por var(--n-*) e var(--io-*). Fora do visual novo os tokens nao existem: cada um leva uma cor de sistema (Canvas, CanvasText...) de reserva. */
(function () {
  'use strict';

  var L = { dados: null, aba: 'ativas', filtro: 'todas', busca: '', consultor: '', painel: false, carregando: false, erro: '' };
  var O = { chave: null, obra: null, erro: '', carregando: false, abertas: {}, pn: {}, msg: '', faltam: null, ocupado: false, seq: 0, mudouDossie: false, focoAchar: 0, anexando: false };
  var SEQ_LISTA = 0;

  // ── Rede ───────────────────────────────────────────────────────────────────
  function api(rota, metodo, corpo, ms) {
    if (typeof vdcFetch !== 'function') return Promise.resolve({ status: 0, json: null });
    return vdcFetch(rota, metodo, corpo, ms).then(function (r) { return { status: r.status, json: r.json || {} }; });
  }
  var RECUSAS = {
    portao_incompleto: 'Ainda faltam itens desta etapa.', nao_e_a_atual: 'Esta já não é a etapa da vez. Atualizei a tela.', ja_concluida: 'As 8 etapas já foram concluídas.',
    etapa_concluida: 'Esta etapa já foi concluída.', cancelada: 'A jornada está cancelada.', sem_etapa: 'Não há etapa aberta.', nao_esta_cancelada: 'A jornada não está cancelada.',
    ja_cancelada: 'A jornada já está cancelada.', data_fora_da_etapa: 'Esta data não é desta etapa.', nao_existe: 'Jornada não encontrada.'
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
  function corpo() { return document.getElementById('jep-corpo'); }
  function dataBr(iso) { var s = String(iso || ''); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : s; }
  function ddmm(iso) { var s = String(iso || ''); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(8, 10) + '/' + s.slice(5, 7) : s; }
  function quando(iso) {
    var d = new Date(iso); if (isNaN(d.getTime())) return '';
    try { return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às'); } catch (e) { return dataBr(String(iso).slice(0, 10)); }
  }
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
  var ROT_ACAO = {
    vendido: 'Venda aberta', carga: 'Venda antiga carregada', concluir: 'Concluiu a etapa', marca: 'Mexeu num item da etapa', espera: 'Pôs em espera',
    retomar: 'Retomou', cancelar: 'Cancelou', descancelar: 'Desfez o cancelamento', numero: 'Gerou o número do contrato',
    recebeu: 'Marcou uma parcela como recebida', desfez_recebimento: 'Desfez o recebimento de uma parcela'
  };
  /** Itens `dado` que não se preenchem no formulário da venda: têm o próprio caminho. */
  var DADO_PROPRIO = { contrato_numero: 'Sai pelo botão Gerar contrato.', dia_zero: 'Você informa ao concluir a etapa.', termo_data: 'Você informa ao concluir a etapa.' };

  // ── CSS (cor só por token; a reserva é uma cor de sistema) ─────────────────
  var RESERVA = {
    '--n-tx': 'CanvasText', '--n-tx2': 'GrayText', '--n-tx3': 'GrayText', '--n-sf': 'Canvas', '--n-sf2': 'Canvas', '--n-sf3': 'Canvas', '--n-bd': 'GrayText', '--n-bd2': 'GrayText',
    '--n-inv': 'Canvas', '--io-borda-campo': 'GrayText', '--io-titulo': 'CanvasText', '--io-azul': 'Highlight', '--io-azul-tx': 'LinkText', '--io-azul-sf': 'Canvas',
    '--io-marcado': 'Highlight', '--io-amarelo': 'Mark', '--io-amarelo-forte': 'Mark', '--io-tinta': 'MarkText', '--io-ok': 'green', '--io-ok-tx': 'green', '--io-ok-sf': 'Canvas',
    '--io-ok-fg': 'green', '--io-ok-bd': 'green', '--io-er': 'firebrick', '--io-er-tx': 'firebrick', '--io-er-sf': 'Canvas', '--io-er-bd': 'firebrick', '--io-ambar-tx': 'saddlebrown',
    '--io-ambar-bd': 'saddlebrown', '--io-av-sf': 'Canvas', '--io-fonte': 'inherit', '--sombra': 'none', '--ioc-sel': 'none'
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
      '.jep button,.jep-dlg button,.jep-aba,.jep-segb{touch-action:manipulation;-webkit-tap-highlight-color:transparent}',
      '.jep-dlg,.jep-dlg>div{overscroll-behavior:contain}',
      '.jep h2,.jep h3,.jep h4{margin:0;color:var(--io-titulo)}',
      '.jep-topo{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:0 0 12px}',
      '.jep-topo h2{font-size:20px;font-weight:700;margin-right:auto}',
      '.jep-barra{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px}',
      '.jep-in,.jep-sel,.jep-ta{width:100%;min-height:44px;padding:8px 12px;border:1px solid var(--io-borda-campo);border-radius:10px;background-color:var(--n-sf);color:var(--n-tx);font:inherit;font-size:14px;font-weight:500;max-width:100%}',
      '.jep-in::placeholder,.jep-ta::placeholder{color:var(--n-tx3)}',
      '.jep-in:focus-visible,.jep-sel:focus-visible,.jep-ta:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:1px}',
      '.jep-in:disabled,.jep-sel:disabled{background-color:var(--n-sf3);color:var(--n-tx3);cursor:not-allowed}',
      '.jep-in[aria-invalid=true],.jep-sel[aria-invalid=true]{border-color:var(--io-er-tx)}',
      '.jep-busca{width:280px;margin-left:auto;border-radius:999px}',
      '.jep-sel{width:auto;min-width:150px;-webkit-appearance:none;appearance:none;cursor:pointer;background-image:var(--ioc-sel);background-repeat:no-repeat;background-position:right 12px center;background-size:16px;padding-right:36px}',
      '.jep-ta{min-height:76px;resize:vertical;line-height:1.5}',
      '.jep input[type=checkbox]{-webkit-appearance:none;appearance:none;position:relative;flex:0 0 44px;width:44px!important;height:44px!important;margin:0 -10px;border:0;background:transparent;cursor:pointer}',
      '.jep input[type=checkbox]::before{content:"";position:absolute;left:10px;top:10px;width:24px;height:24px;border:2px solid var(--n-tx2);border-radius:6px;background:var(--n-sf)}',
      '.jep input[type=checkbox]:checked::before{background:var(--io-azul);border-color:var(--io-azul)}',
      '.jep input[type=checkbox]:checked::after{content:"";position:absolute;left:19px;top:14px;width:6px;height:12px;border:solid var(--n-inv);border-width:0 2.4px 2.4px 0;transform:rotate(45deg)}',
      '.jep-dlg input[type=checkbox]:checked::after{content:"";width:6px;height:11px;border:solid var(--n-inv);border-width:0 2.2px 2.2px 0;transform:rotate(45deg) translate(-1px,-1px)}',
      '.jep input[type=checkbox]:disabled{cursor:not-allowed;opacity:.6}',
      '.jep input[type=checkbox]:focus-visible::before{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jep-dlg input[type=checkbox]:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jep-dlg input[type=checkbox]{-webkit-appearance:none;appearance:none;flex:0 0 24px;width:24px;height:24px;margin:0;border:1.5px solid var(--io-borda-campo);border-radius:6px;background:var(--n-sf);display:inline-grid;place-content:center;cursor:pointer}',
      '.jep-dlg input[type=checkbox]:checked{background:var(--io-azul);border-color:var(--io-azul)}',
      '.jep-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:1px solid var(--n-bd2);background:var(--n-sf);color:var(--n-tx);border-radius:10px;padding:8px 16px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;min-height:44px;text-decoration:none}',
      '.jep-btn:hover:not(:disabled){background:var(--n-sf3)}',
      '.jep-btn:disabled{cursor:not-allowed;background:var(--n-sf3);border-color:var(--n-bd);color:var(--n-tx3)}',
      '.jep-btn-pri{background:var(--io-amarelo);border-color:var(--io-amarelo);color:var(--io-tinta)}',
      '.jep-btn-pri:hover:not(:disabled){background:var(--io-amarelo-forte);border-color:var(--io-amarelo-forte);color:var(--io-tinta)}',
      '.jep-btn-peq{min-height:36px;padding:4px 12px;border-radius:8px;font-size:13px}',
      '.jep-btn-er{color:var(--io-er-tx);border-color:var(--io-er-bd)}',
      '.jep-cartao{min-width:0;background:var(--n-sf);border:1px solid var(--n-bd);border-radius:12px;box-shadow:var(--sombra)}',
      '.jep-nota{color:var(--n-tx2);font-size:13px;margin:8px 0}',
      '.jep-erro{color:var(--io-er-tx);font-weight:600;margin:6px 0}',
      '.jep-faixa{border:1px solid var(--io-er-bd);background:var(--io-er-sf);color:var(--io-er-tx);border-radius:10px;padding:8px 12px;margin:0 0 10px;font-weight:600}',
      '.jep-aviso{border:1px solid var(--io-ambar-bd);background:var(--io-av-sf);color:var(--io-ambar-tx);border-radius:10px;padding:8px 12px;margin:8px 0}',
      '.jep-aviso ul{margin:6px 0 0;padding-left:20px;font-weight:500}',
      '.jep-etq{display:inline-flex;align-items:center;padding:1px 10px;border-radius:999px;background:var(--n-sf3);color:var(--n-tx2);font-size:12px;font-weight:600;line-height:1.6;white-space:nowrap}',
      '.jep-etq-ok{background:var(--io-ok-sf);color:var(--io-ok-fg)}',
      '.jep-etq-av{background:var(--io-av-sf);color:var(--io-ambar-tx)}',
      '.jep-etq-er{background:var(--io-er);color:var(--n-inv)}',
      '.jep-etq-az{background:var(--io-azul-sf);color:var(--io-azul-tx)}',
      // Lista: tabela no computador, cartão no celular (mesma família da lista de Clientes do solar).
      '.jep-vazio-p{padding:32px 16px;text-align:center;color:var(--n-tx2);border:1px dashed var(--n-bd2);border-radius:12px;background:var(--n-sf)}',
      '.jep-vazio-p b{display:block;margin:0 0 4px;font-size:15px;color:var(--io-titulo)}',
      '.jep-vazio-p span{display:block;max-width:440px;margin:0 auto;font-size:13px}',
      // Esqueleto com a forma do cartão (código, nome, cidade, trena e situação) enquanto a API responde.
      '.jep-esq-t{margin:0 0 10px;font-size:13px;font-weight:600;color:var(--n-tx2)}',
      '.jep-esq-c{display:flex;flex-direction:column;gap:10px;padding:14px 16px;margin:0 0 10px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jep-esq-l{display:block;height:12px;border-radius:6px;background:var(--n-sf3);animation:jep-pulso 1.2s ease-in-out infinite alternate}',
      '.jep-esq-l.g{height:16px}.jep-esq-l.b{height:8px;border-radius:4px}.jep-esq-l.p{height:22px;border-radius:999px}',
      '.jep-esq-l.w1{width:34%}.jep-esq-l.w2{width:74%}.jep-esq-l.w3{width:46%}.jep-esq-l.w4{width:100%}.jep-esq-l.w5{width:28%}',
      '.jep-esq-r{display:flex;align-items:center;justify-content:space-between;gap:16px}',
      '.jep-esq-r .jep-esq-l{flex:0 0 auto}',
      '@keyframes jep-pulso{from{opacity:.55}to{opacity:1}}',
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
      '.jep-segb:focus-visible,.jep-btn:focus-visible,.jep-et-cab:focus-visible,.jep-linha-nome:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jep-wrap{border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jep-tab{width:100%;table-layout:fixed;border-collapse:separate;border-spacing:0;font-size:14px}',
      '.jep-tab th{padding:10px 12px;background:var(--n-sf2);color:var(--n-tx2);font-size:12px;font-weight:600;text-align:left;white-space:nowrap;border-bottom:1px solid var(--n-bd)}',
      '.jep-tab th:first-child{border-top-left-radius:11px}.jep-tab th:last-child{border-top-right-radius:11px}',
      '.jep-tab td{padding:12px;border-bottom:1px solid var(--n-bd);vertical-align:middle;text-align:left;background:transparent}',
      '.jep-tab tbody tr:last-child td{border-bottom:0}',
      '.jep-tab tbody tr:last-child td:first-child{border-bottom-left-radius:11px}.jep-tab tbody tr:last-child td:last-child{border-bottom-right-radius:11px}',
      '.jep-linha{cursor:pointer}',
      '.jep-linha:hover td{background:var(--n-sf2)}',
      '.jep-linha.atrasada td:first-child{box-shadow:inset 3px 0 0 var(--io-er-tx)}',
      '.jep-c-n{width:138px}.jep-c-et{width:178px}.jep-c-sit{width:166px}.jep-c-din{width:164px}.jep-nw{white-space:nowrap}.jep-c-cl{min-width:170px}',
      'th.jep-c-ac,td.jep-c-ac{width:84px;white-space:nowrap}',
      '.jep-meta{display:none}',
      '.jep-linha-nome{display:block;border:0;background:none;padding:0;font:inherit;font-size:14px;font-weight:600;line-height:1.35;color:var(--io-titulo);text-align:left;cursor:pointer;min-height:24px}',
      '.jep-cod{display:inline-block;font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-size:13px;font-weight:600;color:var(--io-titulo);background:var(--n-sf3);border-radius:6px;padding:2px 8px;white-space:nowrap}',
      '.jep-cod.vazio{font-family:inherit;font-weight:500;font-size:12px;color:var(--n-tx3);background:transparent;padding:2px 0}',
      '.jep-sub{display:block;font-size:12px;color:var(--n-tx2);margin-top:2px}',
      '.jep-fase{display:block;font-size:13px;font-weight:600;color:var(--n-tx);line-height:1.25;margin:0 0 6px}',
      '.jep-fase.apagada{font-weight:500;color:var(--n-tx3);margin:0}',
      '.jep-trena{display:flex;gap:3px;height:10px;max-width:220px}',
      '.jep-trena i{flex:1 1 0;min-width:0;border-radius:3px;background:var(--n-sf3);box-shadow:inset 0 0 0 1px var(--n-bd2)}',
      '.jep-trena i.f{background:var(--io-amarelo);box-shadow:inset 0 0 0 1px var(--io-amarelo-forte)}',
      '.jep-trena i.v{background:repeating-linear-gradient(135deg,var(--io-amarelo) 0,var(--io-amarelo) 3px,var(--n-sf) 3px,var(--n-sf) 6px);box-shadow:inset 0 0 0 1px var(--io-amarelo-forte)}',
      '.jep-sitw .jep-sub{margin-top:4px}',
      '.jep-din b{display:block;font-size:14px;font-weight:600}',
      '.jep-resumo{display:flex;flex-wrap:wrap;gap:8px 28px;margin:0 0 12px;padding:12px 16px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf);color:var(--n-tx2);font-size:13px}',
      '.jep-resumo b{display:block;font-size:16px;font-weight:700;color:var(--n-tx)}',
      '.jep-l-ac{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.jep-pg-b{padding:0 0 12px;border-bottom:1px solid var(--n-bd)}.jep-pg-b:last-child{padding-bottom:0;border-bottom:0}.jep-pg-b+.jep-pg-b{padding-top:10px}',
      '.jep-pg-prev{margin:-2px 0 0}',
      '@media (min-width:701px){.jep-pg-prev .jep-in{max-width:220px}.jep-pg-b{padding-bottom:8px}}',
      '.jep-abrir{min-height:36px;padding:4px 14px;font-size:13px}',
      '@media (max-width:860px){.jep-c-n{width:104px}.jep-c-et{width:170px}.jep-c-sit{width:124px}.jep-c-din{width:136px}th.jep-c-ac,td.jep-c-ac{width:80px}}',
      '@media (max-width:700px){.jep-resumo{flex-direction:column;gap:6px;padding:10px 14px}.jep-resumo span{display:flex;justify-content:space-between;align-items:baseline;gap:12px}.jep-resumo b{display:inline;font-size:15px}}',
      '@media (max-width:700px){html:not(.io2) .jep{padding:10px}',
      '.jep-fil{gap:8px}.jep-busca{flex:1 1 0;min-width:0;width:auto;margin-left:0;order:1;font-size:16px}.jep-filtros-bt{display:inline-flex;order:2;flex:0 0 auto}',
      // Filtros: uma linha de chips com rolagem para o lado, sem caixa. O que está ligado aparece como chip com ×.
      '.jep-fil-painel{display:none;order:3;flex:1 0 100%;flex-direction:row;flex-wrap:wrap;align-items:center;gap:8px}.jep-fil-painel.aberto{display:flex}',
      '.jep-fil-painel>.jep-seg{flex:0 0 auto}.jep-sel{flex:1 1 100%;width:100%;min-width:0;max-width:none;font-size:16px}',
      '.jep-seg{display:inline-flex;width:auto}.jep-segb{position:relative;padding:0 12px}.jep-segb::before{content:"";position:absolute;inset:-4px 0}',
      '.jep-ativos{display:flex;order:4;flex:1 0 100%;gap:8px;overflow-x:auto;scrollbar-width:none;padding:2px 0}.jep-ativos::-webkit-scrollbar{display:none}',
      '.jep-chip{position:relative;flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:0 10px 0 12px;border:1px solid var(--io-azul-tx);border-radius:999px;background:var(--io-azul-sf);color:var(--io-azul-tx);font:inherit;font-size:13px;font-weight:700;white-space:nowrap;cursor:pointer}',
      '.jep-chip::before{content:"";position:absolute;inset:-5px 0}.jep-chip i{font-style:normal;font-size:18px;line-height:1}',
      '.jep-chip:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jep-wrap{border:0;background:transparent}',
      '.jep-tab thead{display:none}.jep-tab,.jep-tab tbody{display:block}.jep-tab tbody{display:flex;flex-direction:column;gap:10px}',
      // O cartão inteiro é a área de toque do nome (botão esticado). Sem "Abrir" repetido: só a seta.
      '.jep-linha{position:relative;display:grid;grid-template-columns:repeat(8,minmax(0,1fr));grid-template-areas:"cl cl cl cl cl cl cl ac" "et et et et et et et et" "sit sit sit sit sit sit sit sit";gap:10px 12px;padding:14px 14px 14px 16px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf)}',
      '.jep-linha:hover td{background:transparent}',
      '.jep-linha.atrasada{border-color:var(--io-er-bd)}.jep-linha.atrasada td:first-child{box-shadow:none}',
      '.jep-tab td,.jep-tab tbody tr:last-child td{display:block;width:auto;padding:0;border:0;border-radius:0}',
      '.jep-tab td.jep-c-n,.jep-tab tbody tr:last-child td.jep-c-n,.jep-so-pc{display:none}',
      '.jep-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin:0 0 6px;font-size:12px;color:var(--n-tx2)}',
      'td.jep-c-cl{grid-area:cl;align-self:center}td.jep-c-ac{grid-area:ac;align-self:center;justify-self:end;width:auto}td.jep-c-et{grid-area:et;width:auto}td.jep-c-sit{grid-area:sit;width:auto;align-self:center}.jep-tab tbody tr td.jep-c-din{grid-column:1/-1;width:auto;text-align:left;white-space:normal;padding-top:8px;border-top:1px solid var(--n-bd)}',
      'td.jep-c-ac .jep-abrir{display:none}td.jep-c-ac::after{content:"";display:block;width:10px;height:10px;margin-right:4px;border:solid var(--n-tx2);border-width:2px 2px 0 0;transform:rotate(45deg)}',
      '.jep-trena{max-width:none}td.jep-c-cl .jep-sub{margin-top:2px}.jep-linha-nome{display:block;min-height:0;padding:0;overflow-wrap:anywhere}',
      '.jep-linha-nome::after{content:"";position:absolute;inset:0;border-radius:12px}',
      '.jep-linha-nome:focus-visible{outline:none}.jep-linha-nome:focus-visible::after{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jep-vazio-p{padding:24px 12px}',
      '}',
      // (o !important do checkbox vence a regra do io2 que o fixa em 24 px com ids; aqui a área de toque é de 44 px)
      // Obra
      '.jep-voltar{margin:0 0 10px}',
      '.jep-passo-txt{display:none;margin:0 0 12px;font-size:13px;font-weight:600;color:var(--io-titulo)}',
      '.jep-cab{display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px 16px;padding:16px 20px;margin:0 0 12px}',
      '.jep-cab-t{flex:1 1 260px;min-width:0}',
      '.jep-cab-t h2{display:block;font-size:22px;font-weight:700;line-height:1.25;color:var(--io-titulo);overflow-wrap:anywhere}',
      '.jep-cab-t .jep-cod{margin:0 0 6px;font-size:14px}',
      '.jep-cab-t span.jep-meta-l{display:block;margin-top:4px;color:var(--n-tx2);font-size:14px}',
      '.jep-cab-din{flex:1 0 100%;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 16px;margin:0;padding:12px 0 0;border-top:1px solid var(--n-bd);color:var(--n-tx2);font-size:13px}',
      '.jep-cab-din b{display:block;font-size:16px;font-weight:700;color:var(--n-tx)}',
      '@media (min-width:701px){.jep-cab-din{grid-template-columns:repeat(4,max-content);gap:4px 32px}}',
      '.jep-acoes{display:flex;flex-wrap:wrap;gap:8px;flex:1 0 100%}',
      // Menu "Mais ações": o que é raro ou grave fica aqui; o cancelar por último, separado.
      '.jep-mais{position:relative}',
      '.jep-mais-s{list-style:none;user-select:none}.jep-mais-s::-webkit-details-marker{display:none}',
      '.jep-mais-s::after{content:"";width:7px;height:7px;margin:-3px 0 0 2px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(45deg)}',
      '.jep-mais[open]>.jep-mais-s{background:var(--n-sf3)}.jep-mais[open]>.jep-mais-s::after{transform:rotate(-135deg);margin-top:3px}',
      '.jep-mais-l{position:absolute;z-index:30;top:calc(100% + 6px);right:0;min-width:230px;padding:6px;border:1px solid var(--n-bd2);border-radius:12px;background:var(--n-sf);box-shadow:0 8px 24px rgba(3,10,24,.22)}',
      '.jep-mi{display:flex;align-items:center;width:100%;min-height:44px;padding:8px 12px;border:0;border-radius:8px;background:transparent;color:var(--n-tx);font:inherit;font-size:14px;font-weight:600;text-align:left;cursor:pointer}',
      '.jep-mi:hover{background:var(--n-sf3)}.jep-mi:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:-2px}',
      '.jep-mi.perigo{color:var(--io-er-tx);margin-top:6px;border-top:1px solid var(--n-bd);border-radius:0 0 8px 8px;padding-top:10px}',
      '.jep-passos{display:flex;gap:6px;list-style:none;margin:0 0 12px;padding:0 0 4px;overflow-x:auto}',
      '.jep-passo{flex:1 0 74px;display:flex;flex-direction:column;align-items:center;gap:4px;font-size:12px;font-weight:600;color:var(--n-tx3);text-align:center}',
      '.jep-passo i{font-style:normal;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:50%;border:2px solid var(--n-bd2);background:var(--n-sf);font-size:13px;font-weight:700}',
      '.jep-passo.feita{color:var(--io-ok-fg)}.jep-passo.feita i{background:var(--io-ok);border-color:var(--io-ok);color:var(--n-inv)}',
      '.jep-passo.atual{color:var(--io-titulo)}.jep-passo.atual i{background:var(--io-azul);border-color:var(--io-azul);color:var(--n-inv)}',
      // Etapas: a fechada é uma linha (número, nome, situação, data). Só a aberta mostra o checklist.
      '.jep-et{margin:0 0 6px;overflow:hidden}',
      '.jep-et.atual{border-color:var(--io-azul);box-shadow:0 0 0 1px var(--io-azul)}',
      '.jep-et-cab{display:flex;align-items:center;gap:10px;width:100%;min-height:48px;padding:6px 14px;border:0;background:transparent;color:var(--n-tx);font:inherit;text-align:left;cursor:pointer}',
      '.jep-et.aberta .jep-et-cab{min-height:56px;padding:10px 14px}',
      '.jep-et.atual .jep-et-cab{background:var(--io-azul-sf)}',
      '.jep-et-cab:hover{background:var(--n-sf2)}',
      '.jep-et-cab::after{content:"";flex:0 0 auto;width:8px;height:8px;margin:-3px 2px 0 0;border:solid var(--n-tx2);border-width:0 2px 2px 0;transform:rotate(45deg)}',
      '.jep-et.aberta .jep-et-cab::after{transform:rotate(-135deg);margin-top:3px}',
      '.jep-et-n{flex:0 0 26px;width:26px;height:26px;border-radius:50%;background:var(--n-sf3);color:var(--n-tx2);display:inline-flex;align-items:center;justify-content:center;font-size:13px;font-weight:700}',
      '.jep-et.feita .jep-et-n{background:var(--io-ok);color:var(--n-inv)}.jep-et.atual .jep-et-n{background:var(--io-azul);color:var(--n-inv)}',
      '.jep-et-t{flex:1 1 auto;min-width:0}',
      '.jep-et-t b{display:block;font-size:14px;font-weight:600;line-height:1.3;color:var(--io-titulo)}',
      '.jep-et.aberta .jep-et-t b{font-size:15px;font-weight:700}',
      '.jep-et-t small{display:block;font-size:12px;font-weight:400;color:var(--n-tx2)}',
      '.jep-et-cab .jep-etq{flex:0 0 auto}',
      '.jep-et-corpo{padding:0 16px 14px;border-top:1px solid var(--n-bd)}',
      '.jep-itens{list-style:none;margin:0;padding:0}',
      '.jep-item{display:flex;flex-wrap:wrap;align-items:center;gap:0 12px;min-height:48px;padding:2px 0;border-top:1px solid var(--n-bd)}',
      '.jep-item:first-child{border-top:0}',
      '.jep-ck{flex:0 0 24px;width:24px;height:24px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;border:2px solid var(--n-tx2);background:var(--n-sf);color:var(--n-tx3);font-size:12px;font-weight:700}',
      '.jep-item.ok .jep-ck{background:var(--io-ok);border-color:var(--io-ok);color:var(--n-inv)}',
      '.jep-item-t{flex:1 1 150px;min-width:0;padding:8px 0;font-weight:500;overflow-wrap:anywhere}',
      '.jep-item-t small{display:block;font-size:12px;color:var(--n-tx2);font-weight:400}',
      'label.jep-item-t{cursor:pointer}',
      '.jep-item.ok .jep-item-t{color:var(--n-tx2)}',
      '.jep-item-c{display:flex;flex-wrap:wrap;align-items:center;gap:8px;flex:0 0 auto;max-width:100%}',
      '.jep-item-c.larga{flex:1 0 100%;padding:0 0 10px 34px}.jep-item-c.larga .jep-in{width:100%;max-width:360px}',
      '.jep-item-c .jep-btn-peq{min-height:44px;padding:4px 14px;border-color:var(--io-borda-campo)}',
      '.jep-barra-concluir{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin-top:12px;padding:12px;border-radius:10px;background:var(--n-sf2)}',
      '.jep-barra-concluir p{flex:1 1 220px;margin:0;color:var(--n-tx);font-size:13px;font-weight:600}.jep-barra-concluir p small{display:block;font-size:12px;font-weight:400;color:var(--n-tx2)}',
      '.jep-concl{margin:8px 0 0}',
      // Barra fixa no rodapé, só abaixo de 900 px. Fica acima da navegação inferior do app (--io-bot), como a faixa do simulador.
      '.jep-fixa{display:none}',
      '@media (max-width:899px){.jep.tem-fixa{padding-bottom:84px}.jep-fixa{display:flex;align-items:center;gap:12px;position:fixed;left:0;right:0;bottom:var(--io-bot,0px);z-index:905;padding:10px calc(12px + env(safe-area-inset-right,0px)) 10px calc(12px + env(safe-area-inset-left,0px));background:var(--n-sf);border-top:1px solid var(--n-bd2);box-shadow:0 -4px 12px rgba(10,36,80,.12)}',
      '.jep-fixa p{flex:1 1 auto;min-width:0;margin:0;font-size:13px;font-weight:700;color:var(--n-tx);line-height:1.3}.jep-fixa p small{display:block;font-size:12px;font-weight:400;color:var(--n-tx2)}',
      '.jep-fixa .jep-btn{flex:0 0 auto}.jep-barra-concluir .jep-btn-pri{display:none}}',
      '.jep-paineis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:12px;align-items:start}',
      '.jep-paineis .jep-p-larga{grid-column:1/-1}',
      // Painéis: <details>. Fechados no celular, abertos no computador (o JS define o open na hora de desenhar).
      '.jep-painel{padding:0}',
      '.jep-sum{display:flex;align-items:center;gap:12px;min-height:48px;padding:8px 16px;list-style:none;cursor:pointer}.jep-sum::-webkit-details-marker{display:none}',
      '.jep-sum h3{margin:0;font-size:15px;font-weight:700;flex:0 0 auto}',
      '.jep-sum-r{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;font-size:13px;font-weight:500;color:var(--n-tx2)}',
      '.jep-painel[open] .jep-sum-r{visibility:hidden}',
      '.jep-sum::after{content:"";flex:0 0 auto;width:8px;height:8px;margin:-3px 2px 0 0;border:solid var(--n-tx2);border-width:0 2px 2px 0;transform:rotate(45deg)}',
      '.jep-painel[open]>.jep-sum::after{transform:rotate(-135deg);margin-top:3px}',
      '.jep-sum:focus-visible,.jep-mais-s:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.jep-painel-c{padding:0 16px 14px}',
      '.jep-dl{display:grid;grid-template-columns:minmax(110px,max-content) minmax(0,1fr);gap:6px 14px;margin:0}',
      '.jep-dl dt{color:var(--n-tx2);font-size:13px}.jep-dl dd{margin:0;overflow-wrap:anywhere;font-weight:500}',
      '.jep-lista{list-style:none;margin:0;padding:0}',
      '.jep-lista li{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 12px;padding:8px 0;border-top:1px solid var(--n-bd)}',
      '.jep-lista li:first-child{border-top:0;padding-top:0}',
      '.jep-lista li small{color:var(--n-tx2);font-size:12px}',
      '.jep-lista li .jep-l-t{display:block;min-width:0}',
      '.jep-lista li .jep-l-t small{display:block}',
      '.jep-so-lg{display:inline;margin-left:.3em}',
      '@media (max-width:760px){.jep-paineis{grid-template-columns:minmax(0,1fr);gap:4px;margin-top:8px}.jep-cab{padding:14px}.jep-cab-t h2{font-size:20px}.jep-et-corpo{padding:0 12px 12px}',
      '.jep-acoes{gap:6px}.jep-acoes>.jep-btn,.jep-mais-s{flex:1 1 auto;padding-inline:8px;font-size:13.5px;white-space:nowrap}.jep-mais{flex:0 0 auto}',
      '.jep-mais[open]{flex:1 0 100%}.jep-mais[open]>.jep-mais-s{width:100%}.jep-mais-l{position:static;min-width:0;margin-top:6px;box-shadow:none}',
      '.jep-et-cab{min-height:44px;padding:4px 12px}.jep-et{margin-bottom:4px}.jep-sum{min-height:44px;padding:4px 14px}.jep-voltar{margin-bottom:8px}.jep-cab{gap:8px 12px}.jep-cab-din{padding-top:8px}.jep-passos{margin-bottom:8px}.jep-item{min-height:44px}.jep-item-t{padding:6px 0}',
      '.jep-passos{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:6px;overflow:visible;margin-bottom:6px;padding:0 6px 4px}.jep-passo{flex:none;min-width:0}.jep-passo span{display:none}.jep-passo i{width:100%;max-width:38px;height:32px;border-radius:16px}.jep-passo-txt{display:block;margin:0 0 10px;padding:0 6px;text-align:center}',
      '.jep-so-lg{display:none}.jep-btn-peq{min-height:44px}}',
      // Diálogos
      '.jep-dlg{position:fixed;inset:0;z-index:1300;background:rgba(3,10,24,.72);display:flex;align-items:center;justify-content:center;padding:16px;font-family:var(--io-fonte)}',
      '.jep-dlg>div{background:var(--n-sf);color:var(--n-tx);border:1px solid var(--n-bd);border-radius:12px;padding:18px;width:min(460px,100%);display:flex;flex-direction:column;gap:10px;max-height:92vh;overflow:auto;font-size:14px;line-height:1.5}',
      '.jep-dlg.grande>div{width:min(940px,100%)}',
      '.jep-dlg h3{margin:0;color:var(--io-titulo);font-size:17px}',
      '.jep-dlg h4{margin:12px 0 4px;color:var(--io-titulo);font-size:14px;font-weight:700}',
      '.jep-dlg *{box-sizing:border-box}',
      '.jep-dlg>div>.jep-btn{align-self:flex-start}',
      '.jep-dlg-bt{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;position:sticky;bottom:-18px;background:var(--n-sf);padding:10px 0 0}',
      // O anexador do jornada.js cola a barra "Confirmar e mover" no pé do diálogo: aqui ela fica logo acima do Fechar, em vez de cobri-lo (o diálogo já está acima da navegação).
      '@media (max-width:760px){.jep-anx .jor-anx-pe{bottom:36px;border-radius:0}}',
      '.jep-dlg label{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:500;color:var(--n-tx2)}',
      '.jep-dlg label.ck{flex-direction:row;align-items:center;gap:10px;min-height:44px;color:var(--n-tx);font-size:14px;cursor:pointer}',
      '.jep-campos{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px 12px}',
      '.jep-campos .larga{grid-column:1/-1}.jep-campos .meia{grid-column:span 2}',
      '.jep-pg{display:grid;grid-template-columns:90px minmax(0,1fr) 120px 44px;gap:8px;align-items:center;margin:0 0 8px}',
      '.jep-pg-v{font-weight:600;text-align:right}',
      '.jep-soma{font-weight:600;margin:4px 0}',
      '.jep-soma.er{color:var(--io-er-tx)}.jep-soma.ok{color:var(--io-ok-tx)}',
      '.jep-vdcx .vdc{background:transparent;border:0;padding:0;color:var(--n-tx)}',
      '.jep-vdcx .vdc-tit{display:none}',
      '.jep-vdcx [data-vdc-doc].jep-foco{outline:2px solid var(--io-azul-tx);outline-offset:2px;border-radius:8px}',
      '@media (max-width:700px){.jep-dlg{padding:0;align-items:flex-end}.jep-dlg>div{width:100%;max-height:92vh;border-radius:16px 16px 0 0}.jep-dlg.grande{align-items:stretch}.jep-dlg.grande>div{width:100%;max-height:100vh;height:100%;border-radius:0}',
      '.jep-campos{grid-template-columns:repeat(2,minmax(0,1fr))}.jep-campos>*{grid-column:1/-1}.jep-campos>.curta{grid-column:auto}.jep-pg{grid-template-columns:70px minmax(0,1fr) 44px}.jep-pg-v{grid-column:1/3;text-align:left}}',
      '@media (prefers-reduced-motion:reduce){.jep *{transition:none!important;animation:none!important}}'
    ].join('\n');
    var st = document.createElement('style'); st.id = 'jep-css'; st.textContent = comReserva(css); document.head.appendChild(st);
  }

  // ── Diálogos ───────────────────────────────────────────────────────────────
  function fecharDlg() {
    var d = document.querySelector('.jep-dlg'); if (!d) return;
    var vdc = d.querySelector('.jep-vdcx');
    if (vdc && typeof vdcFechar === 'function') { try { vdcFechar(vdc); } catch (e) { /* já fechado */ } }
    // O anexador geral mexe no estado da jornada solar enquanto está aberto: devolve tudo como estava.
    if (O.anexando) { O.anexando = false; try { window.Jornada.anexador.soltar(); } catch (e0) { /* já solto */ } }
    if (O.focoAchar) { clearInterval(O.focoAchar); O.focoAchar = 0; }
    d.remove(); document.removeEventListener('keydown', escDlg);
    if (O.mudouDossie) { O.mudouDossie = false; recarregarObra(); }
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
      var salvar = btn(rotuloOk, 'jep-btn-pri', function () { if (!salvar.disabled) ok(salvar, c); });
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
      var ta = el('textarea', 'jep-ta'); ta.maxLength = 300; ta.setAttribute('aria-label', 'Motivo'); ta.placeholder = 'Diga o motivo (pelo menos 3 letras)';
      var info = el('p', 'jep-erro'); info.setAttribute('role', 'status');
      add(c, ta, info);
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

  /** Esqueleto com a forma do que vem: cartões de cliente (lista) ou cabeçalho e linhas de etapa (obra). */
  function esqueleto(tipo) {
    var d = el('div', 'jep'); d.setAttribute('role', 'status'); d.setAttribute('aria-busy', 'true');
    d.appendChild(el('p', 'jep-esq-t', tipo === 'obra' ? 'Carregando obra…' : 'Carregando clientes…'));
    function linha(cls) { return el('span', 'jep-esq-l ' + cls); }
    function cartao() { var c = el('div', 'jep-esq-c'); for (var i = 0; i < arguments.length; i++) c.appendChild(arguments[i]); return c; }
    function par(a, b) { return add(el('div', 'jep-esq-r'), a, b); }
    if (tipo === 'obra') {
      d.appendChild(cartao(linha('w1'), linha('g w2'), linha('w3'), par(linha('p w5'), linha('p w5'))));
      for (var k = 0; k < 4; k++) d.appendChild(cartao(par(linha('g w3'), linha('p w5'))));
    } else {
      for (var i = 0; i < 3; i++) d.appendChild(cartao(linha('w1'), linha('g w2'), linha('w3'), linha('b w4'), par(linha('p w5'), linha('w5'))));
    }
    return d;
  }

  function abrirLista() {
    injetarCss();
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

  function situacaoDe(l) {
    if (l.situacao === 'atrasada') return el('span', 'jep-etq jep-etq-er', 'Atrasada ' + plural(l.dias_atraso || 1, 'dia útil', 'dias úteis'));
    if (l.situacao === 'esperando') return el('span', 'jep-etq jep-etq-av', 'Esperando' + (l.espera_motivo ? ': ' + (ROT_MOTIVO[l.espera_motivo] || l.espera_motivo) : ''));
    if (l.situacao === 'cancelada') return el('span', 'jep-etq jep-etq-er', 'Cancelada');
    if (l.situacao === 'pos_venda') return el('span', 'jep-etq jep-etq-ok', 'Pós-venda');
    var t = el('span', 'jep-etq jep-etq-ok', 'Em dia'); if (l.vence) t.title = 'Vence em ' + dataBr(l.vence); return t;
  }

  /** A trena: 8 segmentos. O que já passou cheio, a etapa da vez mais clara. `n` é a etapa da vez; `tudo` pinta as 8 (pós-venda). */
  function trena(n, tudo) {
    var t = el('span', 'jep-trena'); t.setAttribute('aria-hidden', 'true');
    for (var i = 1; i <= 8; i++) t.appendChild(el('i', tudo || i < n ? 'f' : i === n ? 'v' : ''));
    return t;
  }
  function vendaCurta(iso) {
    var d = dia(iso); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
    return d.slice(0, 4) === hoje().slice(0, 4) ? ddmm(d) : ddmm(d) + '/' + d.slice(2, 4);
  }
  function cartaoVazio(titulo, texto) {
    var v = el('div', 'jep-vazio-p'); v.appendChild(el('b', '', titulo)); if (texto) v.appendChild(el('span', '', texto)); return v;
  }

  function desenharLista() {
    var c = corpo(); if (!c) return;
    var raiz = el('div', 'jep');
    var topo = el('div', 'jep-topo'); add(topo, el('h2', '', 'Clientes do eletroposto'), btn('Atualizar', 'jep-btn-peq', abrirLista));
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
      var rz = el('p', 'jep-resumo');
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
    var busca = el('input', 'jep-in jep-busca'); busca.type = 'search'; busca.placeholder = 'Buscar cliente ou cidade'; busca.setAttribute('aria-label', 'Buscar cliente, cidade ou contrato'); busca.value = L.busca; busca.autocomplete = 'off'; busca.spellcheck = false;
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
    if (!vis.length) {
      var q = L.busca.trim();
      raiz.appendChild(L.dados.linhas.length
        ? cartaoVazio(q ? 'Nenhum cliente com “' + q + '”' : 'Nenhum cliente neste filtro', q ? 'Confira a grafia ou limpe a busca.' : 'Troque o grupo ou o filtro para ver outros.')
        : cartaoVazio('Nenhum cliente ainda', 'A venda de eletroposto chave na mão aparece aqui quando o card é marcado como vendido.'));
      c.replaceChildren(raiz); return;
    }
    var comDinheiro = vis.some(function (l) { return !!l.dinheiro; });
    var wrap = el('div', 'jep-wrap');
    var tab = el('table', 'jep-tab');
    var cab = el('tr');
    [['Contrato', 'n'], ['Cliente', 'cl'], ['Andamento', 'et'], ['Situação', 'sit']].concat(comDinheiro ? [['Dinheiro', 'din']] : []).concat([['', 'ac']]).forEach(function (h) {
      var th = el('th', 'jep-c-' + h[1], h[0]); th.scope = 'col';
      if (!h[0]) { var sr = el('span', '', 'Ações'); sr.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)'; th.appendChild(sr); }
      cab.appendChild(th);
    });
    tab.appendChild(add(el('thead'), cab));
    var tb = el('tbody');
    vis.forEach(function (l) {
      var tr = el('tr', 'jep-linha' + (ehAtrasada(l) ? ' atrasada' : ''));
      function td(cls, filho) { var t = el('td', 'jep-c-' + cls); if (filho) t.appendChild(filho); tr.appendChild(t); return t; }
      var cod = l.numero_contrato ? el('span', 'jep-cod', l.numero_contrato) : el('span', 'jep-cod vazio', 'Sem número');
      td('n', cod);
      var tc = td('cl');
      var vd = vendaCurta(l.vendida_em);
      var meta = el('span', 'jep-meta'); meta.setAttribute('aria-hidden', 'true');
      meta.appendChild(l.numero_contrato ? el('span', 'jep-cod', l.numero_contrato) : el('span', '', 'Sem número'));
      if (vd) meta.appendChild(el('span', '', 'Venda ' + vd));
      tc.appendChild(meta);
      var nome = btn(l.cliente || ('Cliente sem nome (' + l.chave + ')'), 'jep-linha-nome', function (e) { e.stopPropagation(); abrirObra(l.chave); });
      nome.className = 'jep-linha-nome';
      tc.appendChild(nome);
      var sb = el('span', 'jep-sub', l.cidade || ''); if (vd) sb.appendChild(el('span', 'jep-so-pc', (l.cidade ? ' · ' : '') + 'venda ' + vd)); if (l.cidade || vd) tc.appendChild(sb);
      // Andamento: a fase da vez e a trena das 8 etapas.
      var andam = el('span');
      var gr = grupoDe(l);
      if (gr === 'canceladas') andam.appendChild(el('span', 'jep-fase apagada', 'Parou em ' + String(l.etapa.nome).toLowerCase()));
      else if (gr === 'posvenda') { andam.appendChild(el('span', 'jep-fase', 'Pós-venda')); andam.appendChild(trena(8, true)); }
      else { andam.appendChild(el('span', 'jep-fase', l.etapa.n + '. ' + l.etapa.nome)); andam.appendChild(trena(l.etapa.n, false)); var sr2 = el('span', '', 'Etapa ' + l.etapa.n + ' de 8'); sr2.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)'; andam.appendChild(sr2); }
      td('et', andam);
      var sw = el('span', 'jep-sitw'); sw.appendChild(situacaoDe(l));
      if (gr === 'ativas' && l.situacao === 'esperando') sw.appendChild(el('span', 'jep-sub', 'Atraso suspenso'));
      else if (gr === 'ativas' && l.vence) sw.appendChild(el('span', 'jep-sub', (l.situacao === 'atrasada' ? 'Venceu ' : 'Vence ') + ddmm(l.vence)));
      td('sit', sw);
      if (comDinheiro) {
        var din = el('span', 'jep-din');
        if (l.dinheiro) { var vb = el('b'); add(vb, el('span', 'jep-nw', reais(l.dinheiro.recebido_centavos)), document.createTextNode(' / '), el('span', 'jep-nw', reais(l.dinheiro.total_centavos))); din.appendChild(vb); din.appendChild(el('span', 'jep-sub', 'A cobrar ' + reais(l.dinheiro.a_cobrar_centavos))); } else din.textContent = '—';
        td('din', din);
      }
      var ab = btn('Abrir', 'jep-abrir', function (e) { e.stopPropagation(); abrirObra(l.chave); }); ab.setAttribute('aria-label', 'Abrir ' + (l.cliente || 'cliente'));
      td('ac', ab);
      tr.addEventListener('click', function () { abrirObra(l.chave); });
      tb.appendChild(tr);
    });
    tab.appendChild(tb); wrap.appendChild(tab); raiz.appendChild(wrap);
    c.replaceChildren(raiz);
  }

  // ── A obra ─────────────────────────────────────────────────────────────────
  function abrirObra(chave) {
    injetarCss();
    var c = corpo(); if (!c) return;
    chave = String(chave);
    if (O.chave !== chave) { O.abertas = {}; O.pn = {}; O.msg = ''; O.faltam = null; O.obra = null; }
    O.chave = chave; O.erro = '';
    c.replaceChildren(esqueleto('obra'));
    window.scrollTo({ top: 0 });
    recarregarObra();
  }
  function recarregarObra() {
    var seq = ++O.seq; var chave = O.chave; if (!chave) return Promise.resolve();
    return api('/gerador/jornada-ep/obra/' + encodeURIComponent(chave), 'GET').then(function (r) {
      if (seq !== O.seq || chave !== O.chave) return;
      if (deuCerto(r) && r.json.obra) { O.obra = r.json.obra; O.erro = ''; } else { O.erro = msgDe(r, 'Não consegui abrir esta obra agora.'); }
      desenharObra();
    });
  }
  /** Troca a obra pela que a API devolveu em qualquer ação e redesenha. */
  function aceitar(r) { if (r.json && r.json.obra) { O.obra = r.json.obra; } desenharObra(); }

  function nomeCliente(o) {
    var v = o.venda || {}; var c = v.contratante || {};
    return c.razao_social || ('Cliente sem nome (' + o.chave + ')');
  }
  function etapaAtualN(o) { return o.etapa_atual ? o.etapa_atual.n : null; }
  function mostraContrato(o) {
    var n = etapaAtualN(o); var e1 = (o.etapas || [])[0];
    return n === null || n >= 2 || !!(e1 && e1.concluida);
  }
  function gerarContrato() {
    if (typeof window.epContratoDaJornada !== 'function') { O.msg = 'Gerador de contrato indisponível.'; desenharObra(); return; }
    O.msg = '';
    try {
      var r = window.epContratoDaJornada(O.obra);
      if (r && typeof r.then === 'function') r.then(function () { recarregarObra(); }, function () { O.msg = 'Não consegui abrir o contrato agora.'; desenharObra(); });
    } catch (e) { O.msg = 'Não consegui abrir o contrato agora.'; desenharObra(); }
  }

  function desenharObra() {
    var c = corpo(); if (!c || !O.chave) return;
    var raiz = el('div', 'jep');
    var topo = el('div', 'jep-voltar');
    add(topo, btn('← Clientes', 'jep-btn-peq', abrirLista));
    raiz.appendChild(topo);
    if (O.erro || !O.obra) {
      var er = el('div', 'jep-vazio-p'); er.setAttribute('role', 'alert');
      add(er, el('b', '', 'A obra não abriu'), el('span', '', O.erro || 'Obra não carregada.'));
      var rt = btn('Tentar de novo', '', function () { abrirObra(O.chave); }); rt.style.marginTop = '12px'; er.appendChild(rt);
      raiz.appendChild(er); c.replaceChildren(raiz); return;
    }
    var o = O.obra; var pode = o.pode || {};

    // Cabeçalho: contrato, cliente, onde e quando, a situação, o dinheiro e as ações
    var cab = el('div', 'jep-cartao jep-cab');
    var t = el('div', 'jep-cab-t');
    var sub = [];
    var v = o.venda || {};
    if (v.cidade) sub.push(v.cidade + (v.uf ? '-' + v.uf : ''));
    sub.push('Vendida em ' + dataBr(dia(o.vendido_em)));
    t.appendChild(el('span', o.numero_contrato ? 'jep-cod' : 'jep-cod vazio', o.numero_contrato ? 'Contrato ' + o.numero_contrato : 'Contrato ainda sem número'));
    add(t, el('h2', '', nomeCliente(o)), el('span', 'jep-meta-l', sub.join(' · ')));
    cab.appendChild(t);
    // A faixa (cancelada) ou o aviso (em espera) já dizem a situação: o selo do topo só aparece quando não há faixa.
    if (!o.cancelada && !o.espera) cab.appendChild(situacaoObra(o));
    if (o.dinheiro) {
      var dn = el('p', 'jep-cab-din');
      var d1 = el('span', '', 'Total'); d1.appendChild(el('b', '', reais(o.dinheiro.total_centavos)));
      var d2 = el('span', '', 'A cobrar agora'); d2.appendChild(el('b', '', reais(o.dinheiro.a_cobrar_centavos)));
      var d3 = el('span', '', 'Recebido'); d3.appendChild(el('b', '', reais(o.dinheiro.recebido_centavos)));
      var d4 = el('span', '', 'A receber'); d4.appendChild(el('b', '', reais(o.dinheiro.a_receber_centavos)));
      add(dn, d1, d3, d4, d2); cab.appendChild(dn);
    }
    // Visíveis: Gerar contrato e Editar (secundários). Esperar e Cancelar a venda ficam no menu "Mais ações", com o cancelar por último.
    var ac = el('div', 'jep-acoes');
    var emEspera = !o.cancelada && !!o.espera;
    var rotEditar = ((o.venda || {}).contratante || {}).razao_social ? 'Editar' : 'Preencher';
    var mais = [];
    if (emEspera) {
      // Em espera, o que importa é Retomar. Gerar contrato e Editar ficam no menu.
      ac.appendChild(btn('Retomar', '', retomar));
      if (mostraContrato(o)) mais.push(['Gerar contrato', gerarContrato, false]);
      mais.push([rotEditar, abrirVenda, false]);
      mais.push(['Anexar documento', abrirAnexador, false]);
    } else {
      if (mostraContrato(o)) ac.appendChild(btn('Gerar contrato', '', gerarContrato));
      ac.appendChild(btn(rotEditar, '', abrirVenda));
      if (!o.cancelada) ac.appendChild(btn('Anexar documento', '', abrirAnexador));
    }
    if (eAdm() && pode.descancelar) ac.appendChild(btn('Desfazer o cancelamento', '', descancelarDialogo));
    if (!emEspera && pode.esperar) mais.push(['Esperar', esperarDialogo, false]);
    if (eAdm() && pode.cancelar) mais.push(['Cancelar a venda', cancelarDialogo, true]);
    if (mais.length) ac.appendChild(menuMais(mais));
    cab.appendChild(ac);
    raiz.appendChild(cab);
    if (O.msg) { var m = el('p', 'jep-erro', O.msg); m.setAttribute('role', 'alert'); raiz.appendChild(m); }
    if (o.cancelada) raiz.appendChild(el('div', 'jep-faixa', 'Venda cancelada em ' + dataBr(dia(o.cancelada.em)) + ' por ' + nomeBonito(o.cancelada.por) + '. Motivo: ' + o.cancelada.motivo));
    else if (o.espera) raiz.appendChild(el('div', 'jep-aviso', 'Em espera (' + (ROT_MOTIVO[o.espera.motivo] || o.espera.motivo) + ') desde ' + dataBr(dia(o.espera.desde)) + '. O atraso não conta enquanto espera.'));

    // Passos: no computador, cada um com o nome; no celular, só as bolinhas e uma linha com a etapa da vez.
    var passos = el('ol', 'jep-passos');
    var vez = null;
    (o.etapas || []).forEach(function (e) {
      var li = el('li', 'jep-passo' + (e.concluida ? ' feita' : e.atual ? ' atual' : ''));
      if (e.atual) { li.setAttribute('aria-current', 'step'); vez = e; }
      add(li, el('i', '', e.concluida ? '✓' : e.n), el('span', '', e.curto)); passos.appendChild(li);
    });
    raiz.appendChild(passos);
    if (vez) raiz.appendChild(el('p', 'jep-passo-txt', 'Etapa ' + vez.n + ' de 8 · ' + vez.nome));

    // Etapas
    (o.etapas || []).forEach(function (e) { raiz.appendChild(blocoEtapa(o, e)); });

    // Barra fixa (celular): a mesma ação do botão da etapa da vez, sempre à mão.
    var vezEt = (o.etapas || []).filter(function (x) { return x.atual; })[0];
    if (vezEt && !o.cancelada) {
      var fx = el('div', 'jep-fixa'); fx.setAttribute('role', 'region'); fx.setAttribute('aria-label', 'Concluir a etapa da vez');
      var nf = faltaDa(vezEt);
      var pf = el('p', '', nf ? (nf === 1 ? 'Falta 1' : 'Faltam ' + nf) : 'Tudo certo'); pf.appendChild(el('small', '', 'Etapa ' + vezEt.n + ' de 8'));
      var bf = btn('Concluir etapa ' + vezEt.n, 'jep-btn-pri', function () { concluirClique(o, vezEt, bf); });
      bf.disabled = O.ocupado || !(o.pode && o.pode.concluir);
      add(fx, pf, bf); raiz.appendChild(fx); raiz.className += ' tem-fixa';
    }

    // Painéis: a venda inteira em cima, o resto em pares
    var pn = el('div', 'jep-paineis');
    var pv = painelVenda(o); pv.raiz.className += ' jep-p-larga';
    add(pn, pv.raiz, painelCronograma(o).raiz, painelParcelas(o).raiz, painelGarantia(o).raiz, painelHistorico(o).raiz);
    raiz.appendChild(pn);
    c.replaceChildren(raiz);
  }

  var MENU_LIGADO = false;
  /** Um só par de ouvintes no documento: clique fora ou Esc fecham todo "Mais ações" aberto. */
  function ligarMenuMais() {
    if (MENU_LIGADO) return; MENU_LIGADO = true;
    document.addEventListener('mousedown', function (e) {
      Array.prototype.forEach.call(document.querySelectorAll('.jep-mais[open]'), function (d) { if (!d.contains(e.target)) d.open = false; });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      Array.prototype.forEach.call(document.querySelectorAll('.jep-mais[open]'), function (d) { d.open = false; var sm = d.querySelector('summary'); if (sm) sm.focus(); });
    });
  }
  /** Menu "Mais ações": <details>/<summary>. Fecha ao escolher, ao clicar fora e com Esc. */
  function menuMais(itens) {
    var d = el('details', 'jep-mais'); var sm = el('summary', 'jep-btn jep-mais-s', 'Mais ações');
    var lista = el('div', 'jep-mais-l');
    itens.forEach(function (it) {
      var b = el('button', 'jep-mi' + (it[2] ? ' perigo' : ''), it[0]); b.type = 'button';
      b.addEventListener('click', function () { d.open = false; it[1](); });
      lista.appendChild(b);
    });
    add(d, sm, lista);
    ligarMenuMais();
    return d;
  }

  function situacaoObra(o) {
    var s = o.situacao || {};
    if (s.tipo === 'atrasada') return el('span', 'jep-etq jep-etq-er', 'Atrasada ' + plural(s.dias_atraso || 1, 'dia útil', 'dias úteis'));
    if (s.tipo === 'esperando') return el('span', 'jep-etq jep-etq-av', 'Esperando: ' + (o.espera ? (ROT_MOTIVO[o.espera.motivo] || o.espera.motivo) : ''));
    if (s.tipo === 'cancelada') return el('span', 'jep-etq jep-etq-er', 'Cancelada');
    if (s.tipo === 'pos_venda') return el('span', 'jep-etq jep-etq-ok', 'Pós-venda');
    var t = el('span', 'jep-etq jep-etq-ok', 'Em dia'); if (s.vence) t.title = 'A etapa vence em ' + dataBr(s.vence); return t;
  }

  function faltaDa(e) { return (e.itens || []).filter(function (i) { return !i.feito && !i.opcional && i.id !== 'dia_zero' && i.id !== 'termo_data'; }).length; }

  function blocoEtapa(o, e) {
    var aberta = O.abertas[e.n] !== undefined ? O.abertas[e.n] : !!e.atual;
    var cls = 'jep-cartao jep-et' + (e.concluida ? ' feita' : e.atual ? ' atual' : '') + (aberta ? ' aberta' : '');
    var bloco = el('section', cls);
    var cab = el('button', 'jep-et-cab'); cab.type = 'button'; cab.setAttribute('aria-expanded', aberta ? 'true' : 'false');
    var tt = el('span', 'jep-et-t');
    add(tt, el('b', '', e.nome));
    var st;
    if (e.concluida) {
      st = el('span', 'jep-etq jep-etq-ok', 'Concluída ' + ddmm(dia(e.concluida_em)));
      if (e.concluida_por) st.appendChild(el('span', 'jep-so-lg', ' por ' + nomeBonito(e.concluida_por)));
    }
    else if (e.atual && o.espera && !o.cancelada) st = el('span', 'jep-etq jep-etq-av', 'Em espera');
    else if (e.atual) st = el('span', 'jep-etq jep-etq-az', e.vence ? 'Vence ' + ddmm(e.vence) : 'Em andamento');
    else st = el('span', 'jep-etq', 'A seguir');
    add(cab, el('span', 'jep-et-n', e.n), tt, st);
    cab.addEventListener('click', function () { O.abertas[e.n] = !aberta; desenharObra(); });
    bloco.appendChild(cab);
    if (!aberta) return bloco;

    var corpoEt = el('div', 'jep-et-corpo');
    var ul = el('ul', 'jep-itens');
    var editavel = e.atual && !o.cancelada;
    (e.itens || []).forEach(function (it) { ul.appendChild(linhaItem(o, e, it, editavel)); });
    corpoEt.appendChild(ul);
    if (e.concluida) corpoEt.appendChild(el('p', 'jep-nota jep-concl', 'Concluída em ' + dataBr(dia(e.concluida_em)) + (e.concluida_por ? ' por ' + nomeBonito(e.concluida_por) : '') + '.'));
    if (e.atual && O.faltam && O.faltam.n === e.n) corpoEt.appendChild(caixaFaltam(O.faltam.lista));
    if (e.atual && !o.cancelada) corpoEt.appendChild(barraConcluir(o, e));
    else if (!e.concluida && !e.atual) corpoEt.appendChild(el('p', 'jep-nota', 'Esta etapa abre quando a etapa ' + (e.n - 1) + ' for concluída.'));
    bloco.appendChild(corpoEt);
    return bloco;
  }

  function linhaItem(o, e, it, editavel) {
    var li = el('li', 'jep-item' + (it.feito ? ' ok' : ''));
    var ctl = el('div', 'jep-item-c');
    var t;
    var larga = false;
    if (it.tipo === 'marca') {
      // A caixa de marcar é o próprio tique do item, e o texto é o rótulo dela (alvo de toque maior).
      var marca = (o.checklist || {})[it.id];
      var idCx = 'jep-ck-' + e.n + '-' + it.id;
      var cx = el('input'); cx.type = 'checkbox'; cx.id = idCx; cx.checked = !!marca; cx.disabled = !editavel || O.ocupado;
      var tx = null;
      if (it.exige_texto) {
        tx = el('input', 'jep-in'); tx.type = 'text'; tx.maxLength = 200; tx.placeholder = 'Referência'; tx.setAttribute('aria-label', 'Referência: ' + it.texto);
        tx.value = marca && marca.texto ? marca.texto : ''; tx.disabled = !editavel || O.ocupado;
        tx.addEventListener('change', function () { if (cx.checked) marcar(it.id, true, tx.value.trim(), tx); });
      }
      cx.addEventListener('change', function () {
        var texto = tx ? tx.value.trim() : '';
        if (cx.checked && it.exige_texto && !texto) { cx.checked = false; O.msg = 'Informe a referência antes de marcar.'; desenharObra(); return; }
        marcar(it.id, cx.checked, texto, cx);
      });
      li.appendChild(cx);
      t = el('label', 'jep-item-t', it.texto); t.htmlFor = idCx;
      if (tx) { ctl.appendChild(tx); larga = true; }
    } else {
      li.appendChild(el('span', 'jep-ck', it.feito ? '✓' : ''));
      t = el('span', 'jep-item-t', it.texto);
      if (it.tipo === 'anexo') {
        var rot = it.feito ? 'Ver ou trocar' : 'Anexar';
        var ba = btn(rot, 'jep-btn-peq', function () { abrirDossie(it.slot, it.texto); }); ba.setAttribute('aria-label', rot + ': ' + it.texto);
        ctl.appendChild(ba);
      } else if (it.tipo === 'dado') {
        if (DADO_PROPRIO[it.id]) { if (!it.feito) t.appendChild(el('small', '', DADO_PROPRIO[it.id])); }
        else ctl.appendChild(btn(it.feito ? 'Ver dados da venda' : 'Preencher dados da venda', 'jep-btn-peq', abrirVenda));
      }
    }
    if (it.opcional) t.appendChild(el('small', '', 'Opcional'));
    li.insertBefore(t, null);
    if (larga) ctl.className += ' larga';
    if (ctl.childNodes.length) li.appendChild(ctl);
    return li;
  }

  function caixaFaltam(lista) {
    var box = el('div', 'jep-aviso'); box.setAttribute('role', 'alert');
    box.appendChild(el('b', '', 'Ainda falta:'));
    var ul = el('ul');
    lista.forEach(function (f) { ul.appendChild(el('li', '', f.texto)); });
    box.appendChild(ul); return box;
  }

  function barraConcluir(o, e) {
    var barra = el('div', 'jep-barra-concluir');
    var faltaTxt = faltaDa(e);
    var p = el('p', '', faltaTxt ? (faltaTxt === 1 ? 'Falta 1 item para concluir.' : 'Faltam ' + faltaTxt + ' itens para concluir.') : 'Tudo certo nesta etapa.');
    // Dica leve: quem costuma fazer não é o responsável. Qualquer pessoa conclui.
    p.appendChild(el('small', '', (e.quem_costuma ? 'Geralmente quem faz: ' + e.quem_costuma + '. ' : '') + 'Qualquer pessoa da equipe pode concluir.'));
    barra.appendChild(p);
    var b = btn('Concluir etapa ' + e.n, 'jep-btn-pri', function () { concluirClique(o, e, b); });
    b.disabled = O.ocupado || !(o.pode && o.pode.concluir);
    barra.appendChild(b);
    return barra;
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

  function concluirClique(o, e, b) {
    var soFaltaCemig = !!(o.checklist && o.checklist.so_falta_cemig);
    if (e.n === 2) return pedirData('Concluir a etapa 2', 'Data do comprovante da 1ª parcela (dia zero)', 'O cronograma da obra conta a partir desta data.', o.dia_zero, 'dia_zero', e);
    if (e.n === 7 && !soFaltaCemig) return pedirData('Concluir a etapa 7', 'Data do termo de entrega assinado', 'A garantia de 24 meses começa nesta data.', o.termo_entrega_em, 'termo_entrega_em', e);
    b.disabled = true; enviarEtapa(e, null, null);
  }

  /** Conclui a etapa. `chaveData`/`valor` só nas etapas 2 e 7. Devolve a Promise com { ok, erro }. */
  function enviarEtapa(e, chaveData, valor) {
    O.ocupado = true; O.msg = ''; O.faltam = null;
    var corpoPedido = { n: e.n }; if (chaveData) corpoPedido[chaveData] = valor;
    return api('/gerador/jornada-ep/obra/' + encodeURIComponent(O.chave) + '/etapa', 'POST', corpoPedido, 30000).then(function (r) {
      O.ocupado = false;
      if (deuCerto(r)) {
        O.abertas = {}; toast('Etapa concluída.'); aceitar(r);
        return { ok: true };
      }
      var lista = r.json && r.json.recusa === 'portao_incompleto' && Array.isArray(r.json.faltam) ? r.json.faltam : null;
      if (lista) { O.faltam = { n: e.n, lista: lista }; }
      else O.msg = msgDe(r, 'Não consegui concluir agora.');
      if (r.json && r.json.recusa === 'nao_e_a_atual') { recarregarObra(); return { ok: false, erro: msgDe(r, '') }; }
      desenharObra();
      return { ok: false, erro: lista ? 'Ainda falta algo nesta etapa. Veja a lista na etapa.' : msgDe(r, 'Não consegui concluir agora.'), faltam: lista };
    });
  }

  function pedirData(titulo, rotulo, dica, atual, chaveData, e) {
    dialogo(titulo, function (c) {
      var lb = el('label', '', rotulo); var dt = el('input', 'jep-in'); dt.type = 'date'; dt.max = hoje(); dt.value = atual || '';
      lb.appendChild(dt);
      add(c, lb, el('p', 'jep-nota', dica));
      var info = el('div'); info.setAttribute('role', 'status'); c.appendChild(info);
      return { foco: dt };
    }, 'Concluir etapa', function (b, c) {
      var dt = c.querySelector('input'); var info = c.querySelector('[role=status]');
      if (!dt.value) { info.replaceChildren(el('p', 'jep-erro', 'Escolha a data.')); return; }
      if (dt.value > hoje()) { info.replaceChildren(el('p', 'jep-erro', 'A data não pode ser depois de hoje.')); return; }
      b.disabled = true; info.replaceChildren();
      enviarEtapa(e, chaveData, dt.value).then(function (r) {
        if (r.ok) { fecharDlg(); return; }
        b.disabled = false; info.replaceChildren(r.faltam ? caixaFaltam(r.faltam) : el('p', 'jep-erro', r.erro));
      });
    });
  }

  function esperarDialogo() {
    dialogo('Esperando', function (c) {
      var lb = el('label', '', 'Motivo'); var m = el('select', 'jep-sel');
      MOTIVOS.forEach(function (x) { var op = el('option', '', x[1]); op.value = x[0]; m.appendChild(op); });
      lb.appendChild(m);
      add(c, lb, el('p', 'jep-nota', 'Enquanto espera, a etapa não conta atraso.'));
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

  // ── O dossiê do card, aberto no slot ───────────────────────────────────────
  /**
   * Os itens do dossiê que a jornada pede (os `anexo` de todas as etapas): o quadro do card do eletroposto só desenha as chaves das seções dele, então sem isto
   * o "Anexar" de um item da jornada (contrato assinado, NF-e, comprovante da parcela...) não achava a linha e o item nunca fechava pela tela.
   */
  function secoesDaJornada() {
    var chaves = [];
    ((O.obra && O.obra.etapas) || []).forEach(function (e) {
      (e.itens || []).forEach(function (it) { if (it.tipo === 'anexo' && it.slot && chaves.indexOf(it.slot) < 0) chaves.push(it.slot); });
    });
    return chaves.length ? [{ t: 'Documentos da obra', chaves: chaves }] : [];
  }
  // ── O anexador geral (14/12/2026): anexa, o sistema sugere o tipo, o dono confirma ou digita o que é. Sem Trello. ──
  function abrirAnexador() {
    var o = O.obra; if (!o) return;
    var J = window.Jornada;
    if (typeof vdcDetalhe !== 'function' || !J || !J.anexador || typeof J.anexador.montar !== 'function') { O.msg = 'O anexador não abriu. Atualize a página.'; desenharObra(); return; }
    var codigo = Number(o.card_id || o.ficha_id);
    if (!codigo) { O.msg = 'Esta venda não tem card nem ficha ligados.'; desenharObra(); return; }
    O.mudouDossie = false;
    var corpoAnx = el('div', 'jep-anx');
    // O quadro dos documentos fica escondido: o anexador usa a lista e o envio dele. Fechar o diálogo fecha o quadro (`.jep-vdcx`).
    var quadro = el('div', 'jep-vdcx');
    var oculto = el('div'); oculto.hidden = true; oculto.appendChild(quadro);   // o quadro desfaz o `hidden` do próprio nó: quem some é o pai dele
    dialogo('Anexar documento', function (c) {
      add(c, el('p', 'jep-nota', 'Anexe os arquivos que o cliente mandou. A tela sugere o que é cada um; você confirma ou digita.'), corpoAnx, oculto);
      return {};
    }, null, null, true);
    var v = o.venda || {};
    try {
      vdcDetalhe({ id: codigo, status: 'fechou', created_by: 'eletroposto', cliente_nome: nomeCliente(o), cliente_telefone: '', cidade: v.cidade || '', vendedor_nome: '' },
        { alvo: quadro, semFechamento: true, semTrello: true, secoesExtra: secoesDaJornada(), aoMudar: function () { O.mudouDossie = true; } });
      O.anexando = true;
      var bloco = J.anexador.montar({
        linha: 'eletroposto', card: codigo,
        // Depois de confirmar: a jornada relê a obra e os itens refletem os arquivos novos (ex.: NF-e fecha o item da NF-e). O diálogo continua aberto.
        aoMover: function () { O.mudouDossie = false; recarregarObra(); }
      });
      if (bloco) corpoAnx.appendChild(bloco); else corpoAnx.appendChild(el('p', 'jep-erro', 'Não consegui abrir o anexador agora.'));
    } catch (err) { corpoAnx.appendChild(el('p', 'jep-erro', 'Não consegui abrir o anexador agora.')); }
  }
  function abrirDossie(slot, rotulo) {
    var o = O.obra; if (!o) return;
    if (typeof vdcDetalhe !== 'function') { O.msg = 'Os documentos não abriram. Atualize a página.'; desenharObra(); return; }
    var codigo = Number(o.card_id || o.ficha_id);
    if (!codigo) { O.msg = 'Esta venda não tem card nem ficha ligados.'; desenharObra(); return; }
    O.mudouDossie = false;
    var alvo = el('div', 'jep-vdcx');
    dialogo('Documentos do cliente', function (c) {
      add(c, el('p', 'jep-nota', 'Anexe ou troque o arquivo de: ' + rotulo + '.'), alvo);
      return {};
    }, null, null, true);
    var v = o.venda || {};
    try {
      vdcDetalhe({ id: codigo, status: 'fechou', created_by: 'eletroposto', cliente_nome: nomeCliente(o), cliente_telefone: '', cidade: v.cidade || '', vendedor_nome: '' },
        { alvo: alvo, semFechamento: true, semTrello: true, secoesExtra: secoesDaJornada(), aoMudar: function () { O.mudouDossie = true; } });
    } catch (err) { alvo.appendChild(el('p', 'jep-erro', 'Não consegui abrir os documentos agora.')); }
    // O bloco monta os itens depois que a API responde: procura a linha do slot por alguns segundos e leva a tela até ela.
    var tent = 0;
    if (O.focoAchar) clearInterval(O.focoAchar);
    O.focoAchar = setInterval(function () {
      tent++;
      var linha = slot ? alvo.querySelector('[data-vdc-doc="' + String(slot).replace(/"/g, '') + '"]') : null;
      if (linha) { linha.classList.add('jep-foco'); try { linha.scrollIntoView({ block: 'center' }); } catch (e2) { /* sem rolagem */ } clearInterval(O.focoAchar); O.focoAchar = 0; }
      else if (tent > 24) { clearInterval(O.focoAchar); O.focoAchar = 0; }
    }, 250);
  }

  // ── Painéis ────────────────────────────────────────────────────────────────
  /** Painel recolhível. Devolve o corpo (onde se põe o conteúdo); `.raiz` é o <details>. Aberto no computador (>= 900 px), fechado no celular, a menos que a pessoa já tenha mexido. */
  function painel(id, titulo, resumo) {
    var d = el('details', 'jep-cartao jep-painel');
    var grande = !!(window.matchMedia && window.matchMedia('(min-width: 900px)').matches);
    d.open = O.pn[id] !== undefined ? O.pn[id] : grande;
    var sm = el('summary', 'jep-sum'); sm.appendChild(el('h3', '', titulo));
    if (resumo) sm.appendChild(el('span', 'jep-sum-r', resumo));
    sm.addEventListener('click', function () { setTimeout(function () { O.pn[id] = d.open; }, 0); });
    var corpoP = el('div', 'jep-painel-c');
    add(d, sm, corpoP); corpoP.raiz = d;
    return corpoP;
  }
  function dl(pares) {
    var d = el('dl', 'jep-dl');
    pares.forEach(function (p) { if (p[1] === null || p[1] === undefined || p[1] === '') return; add(d, el('dt', '', p[0]), el('dd', '', p[1])); });
    return d;
  }
  function escopoTexto(e) {
    var p = [];
    if (e.carregador_modelo || e.carregador_kw) {
      var mod = String(e.carregador_modelo || ''); var kwTxt = e.carregador_kw ? numBr(e.carregador_kw) + ' kW' : '';
      p.push([/^carregador/i.test(mod) ? '' : 'Carregador', mod, kwTxt && mod.indexOf(kwTxt) < 0 ? kwTxt : '', e.carregador_qtd ? '× ' + e.carregador_qtd : ''].filter(Boolean).join(' '));
    }
    p.push(e.fv_kwp === null ? 'FV: a informar' : e.fv_kwp === 0 ? 'sem FV' : 'FV ' + numBr(e.fv_kwp) + ' kWp');
    p.push(e.carport_modulos === null ? 'carport: a informar' : e.carport_modulos === 0 ? 'sem carport' : 'carport ' + e.carport_modulos + ' módulos');
    if (e.padrao_a) p.push('padrão ' + numBr(e.padrao_a) + ' A');
    if (e.trafo) p.push('trafo');
    if (e.nexus && e.nexus.ativo) p.push('NEXUS ' + (e.nexus.pct ? numBr(e.nexus.pct) + '%' : '') + (e.nexus.repasse ? ', repasse ' + e.nexus.repasse : ''));
    return p.join(' · ');
  }
  /** NF-e e NFS-e: número, série e valor lado a lado, e a data de emissão. */
  function notasPares(n) {
    if (!n) return [];
    function um(rot, num, serie, valor) {
      var temValor = typeof valor === 'number';
      if (!num && !temValor) return null;
      return [rot, [num ? 'nº ' + num : '', serie ? 'série ' + serie : '', temValor ? reais(valor).replace(' ', '\u00a0') : ''].filter(Boolean).join(' · ')];
    }
    return [um('NF-e', n.nfe_numero, n.nfe_serie, n.nfe_valor_centavos), um('NFS-e', n.nfse_numero, '', n.nfse_valor_centavos), n.data ? ['Notas emitidas em', dataBr(n.data)] : null].filter(Boolean);
  }
  function painelVenda(o) {
    var v = o.venda || {}; var c = v.contratante || {};
    var p = painel('venda', 'Dados da venda', c.razao_social ? (v.cidade ? v.cidade + (v.uf ? '-' + v.uf : '') : '') : 'Nada preenchido');
    p.appendChild(dl([
      ['Contratante', c.razao_social], ['CNPJ ou CPF', c.cnpj], ['Representante', c.representante ? c.representante + (c.cargo ? ', ' + c.cargo : '') : ''],
      ['Local da obra', v.local_obra], ['Escopo', escopoTexto(v.escopo || {})],
      ['Total', v.valores && v.valores.total_centavos ? reais(v.valores.total_centavos) : '']
    ].concat(notasPares(v.notas), [
      ['Pagamento', v.financiamento ? 'Financiamento: ' + v.financiamento.banco : (v.parcelas && v.parcelas.length ? 'Pagamento direto' : '')]
    ])));
    if (!c.razao_social && !(v.local_obra)) p.appendChild(el('p', 'jep-nota', 'Nada preenchido ainda.'));
    return p;
  }
  function painelCronograma(o) {
    var p = painel('cronograma', 'Cronograma', o.prazo_conforme_contrato || !o.cronograma ? 'Conforme contrato' : o.cronograma.com_datas ? 'Termo até ' + dataOuTexto(o.cronograma.termo_ate) : 'Em dias úteis');
    if (o.prazo_conforme_contrato || !o.cronograma) { p.appendChild(el('p', 'jep-nota', 'Prazo conforme contrato. Sem datas calculadas.')); return p; }
    var cr = o.cronograma;
    p.appendChild(dl([
      ['Dia zero', cr.com_datas ? dataBr(cr.dia_zero) : 'Ao concluir a etapa 2 (data do comprovante da 1ª parcela)'],
      ['Material até', dataOuTexto(cr.material_ate)], ['Montagem', dataOuTexto(cr.montagem_de) + ' a ' + dataOuTexto(cr.montagem_ate)], ['Termo de entrega até', dataOuTexto(cr.termo_ate)]
    ]));
    if (!cr.com_datas) p.appendChild(el('p', 'jep-nota', 'Antes do dia zero, os prazos aparecem em dias úteis.'));
    return p;
  }
  function painelParcelas(o) {
    var ps = o.parcelas || []; var pode = o.pode || {}; var adm = eAdm();
    var nRec = ps.filter(function (x) { return x.situacao === 'recebida'; }).length;
    var p = painel('parcelas', 'Parcelas', ps.length ? plural(ps.length, 'parcela', 'parcelas') + (nRec ? ' · ' + plural(nRec, 'recebida', 'recebidas') : '') : 'Nenhuma');
    if (!ps.length) { p.appendChild(el('p', 'jep-nota', 'Nenhuma parcela definida.')); return p; }
    var ul = el('ul', 'jep-lista');
    ps.forEach(function (x, i) {
      var rec = x.situacao === 'recebida';
      var sub = [ROT_GATILHO[x.gatilho] || x.gatilho];
      if (x.previsto_em && !rec) sub.push('previsto ' + ddmm(x.previsto_em));
      if (rec && typeof x.valor_recebido_centavos === 'number' && x.valor_recebido_centavos !== x.valor_centavos) sub.push('recebido ' + reais(x.valor_recebido_centavos));
      var li = el('li'); var a = el('span', 'jep-l-t'); add(a, el('b', '', numBr(x.pct) + '% · ' + reais(x.valor_centavos)), el('small', '', sub.join(' · ')));
      var lado = el('span', 'jep-l-ac');
      lado.appendChild(el('span', 'jep-etq ' + (rec ? 'jep-etq-ok' : x.situacao === 'a_cobrar' ? 'jep-etq-av' : ''), rec ? (x.recebida_em ? 'Recebida em ' + ddmm(x.recebida_em) : 'Recebida') : x.situacao === 'a_cobrar' ? 'A cobrar' : 'Futura'));
      if (adm && !rec && pode.receber) { var bm = btn('Marcar como recebida', 'jep-btn-peq', function () { receberDialogo(i, x); }); bm.setAttribute('aria-label', 'Marcar como recebida, parcela ' + (i + 1)); lado.appendChild(bm); }
      if (adm && rec) { var bd = btn('Desfazer', 'jep-btn-peq', function () { desfazerDialogo(i); }); bd.setAttribute('aria-label', 'Desfazer, parcela ' + (i + 1)); lado.appendChild(bd); }
      add(li, a, lado);
      ul.appendChild(li);
    });
    p.appendChild(ul); return p;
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
      add(c, el('p', 'jep-nota', 'A parcela volta a aparecer como a cobrar ou futura. Fica registrado no histórico.'), info);
      return {};
    }, 'Desfazer', function (b, c) {
      b.disabled = true;
      api(urlParcela(i, 'desfazer'), 'POST', {}, 30000).then(function (r) {
        if (deuCerto(r)) { fecharDlg(); toast('Recebimento desfeito.'); aceitar(r); return; }
        b.disabled = false; c.querySelector('.jep-erro').textContent = msgDe(r, 'Não consegui desfazer agora. Tente de novo.');
      });
    });
  }
  function painelGarantia(o) {
    var g = o.garantia || {};
    var p = painel('garantia', 'Garantia', g.vence_em ? 'Vence em ' + dataBr(g.vence_em) : 'Começa na entrega');
    if (g.vence_em) p.appendChild(dl([['Começou em', dataBr(g.inicio)], ['Vence em', dataBr(g.vence_em)], ['Prazo', (g.meses || 24) + ' meses']]));
    else p.appendChild(el('p', 'jep-nota', 'A garantia de ' + (g.meses || 24) + ' meses começa na data do termo de entrega (etapa 7).'));
    return p;
  }
  function painelHistorico(o) {
    var h = (o.historico || []).slice(-10).reverse();
    var p = painel('historico', 'Histórico', h.length ? plural(h.length, 'registro', 'registros') : 'Sem registros');
    if (!h.length) { p.appendChild(el('p', 'jep-nota', 'Sem registros.')); return p; }
    var ul = el('ul', 'jep-lista');
    h.forEach(function (x) {
      var li = el('li'); var a2 = el('span', 'jep-l-t'); add(a2, el('span', '', (ROT_ACAO[x.acao] || x.acao) + (x.etapa ? ' (etapa ' + x.etapa + ')' : '')), el('small', '', nomeBonito(x.por))); add(li, a2, el('small', '', quando(x.em)));
      ul.appendChild(li);
    });
    p.appendChild(ul); return p;
  }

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
    var CURTOS = ['UF', 'Cidade', 'Potência (kW)', 'Quantidade de carregadores', 'Equipamento (NF-e)', 'Mão de obra (NFS-e)', 'Entrega do material (dias úteis)', 'Montagem (dias úteis)', 'FV (kWp)', 'Carport (módulos)', 'Padrão de entrada (A)', 'Série da NF-e', 'Cargo', 'Telefone'];
    function lab(rot, ctl, cls) { var l = el('label', (cls || '') + (CURTOS.indexOf(rot) >= 0 ? ' curta' : ''), rot); l.appendChild(ctl); return l; }
    function ck(nome, rot, marcado, aoMudar) {
      var l = el('label', 'ck'); var x = el('input'); x.type = 'checkbox'; x.checked = !!marcado; F[nome] = x;
      if (aoMudar) x.addEventListener('change', aoMudar);
      add(l, x, document.createTextNode(rot)); return l;
    }
    var estado = {
      parcelas: (v.parcelas && v.parcelas.length ? v.parcelas : [{ pct: 70, gatilho: 'emissao_nf' }, { pct: 15, gatilho: 'entrega_material' }, { pct: 15, gatilho: 'fim_obra' }]).map(function (p) { return { pct: String(p.pct).replace('.', ','), gatilho: p.gatilho, previsto: p.previsto_em || '' }; })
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
        var rm = btn('×', 'jep-btn-peq', function () { estado.parcelas.splice(i, 1); desenharParcelas(); atualizarParcelas(); });
        rm.setAttribute('aria-label', 'Tirar a parcela ' + (i + 1)); rm.disabled = estado.parcelas.length <= 1;
        add(linha, pct, g, el('span', 'jep-pg-v', ''), rm);
        var lp = el('label', 'jep-pg-prev', 'Previsto para receber (opcional)'); var pv = el('input', 'jep-in'); pv.type = 'date'; pv.value = p.previsto || ''; pv.setAttribute('aria-label', 'Data prevista da parcela ' + (i + 1));
        pv.addEventListener('change', function () { p.previsto = pv.value; }); lp.appendChild(pv);
        add(bloco, linha, lp); parcelasEl.appendChild(bloco);
      });
    }

    dialogo('Dados da venda', function (cx) {
      // Contratante
      cx.appendChild(el('h4', '', 'Contratante'));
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
      // Notas fiscais e tipo de estabelecimento (opcionais: o contrato sai sem eles, com a frase ajustada)
      cx.appendChild(el('h4', '', 'Notas fiscais e estabelecimento (opcionais)'));
      var gnt = el('div', 'jep-campos'); var nt = v.notas || {};
      add(gnt, lab('NF-e (equipamentos): número', inp('nfe_n', nt.nfe_numero, { max: 30, modo: 'numeric' })), lab('Série da NF-e', inp('nfe_s', nt.nfe_serie, { max: 10 })),
        lab('Valor da NF-e (em reais)', inp('nfe_v', typeof nt.nfe_valor_centavos === 'number' ? centavosParaTexto(nt.nfe_valor_centavos) : '', { modo: 'decimal', ph: '0,00' })),
        lab('NFS-e (mão de obra): número', inp('nfse_n', nt.nfse_numero, { max: 30, modo: 'numeric' })),
        lab('Valor da NFS-e (em reais)', inp('nfse_v', typeof nt.nfse_valor_centavos === 'number' ? centavosParaTexto(nt.nfse_valor_centavos) : '', { modo: 'decimal', ph: '0,00' })),
        lab('Data de emissão das notas', inp('nf_data', nt.data, { tipo: 'date' })),
        lab('Tipo de estabelecimento (hotel, posto, loja...)', inp('estab', v.tipo_estabelecimento, { max: 60 }), 'larga'));
      cx.appendChild(gnt);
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
      // Valores
      cx.appendChild(el('h4', '', 'Valores (em reais)'));
      var vl = v.valores || {};
      var g6 = el('div', 'jep-campos');
      add(g6, lab('Total', inp('total', vl.total_centavos ? centavosParaTexto(vl.total_centavos) : '', { modo: 'decimal', ph: '0,00' })),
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
      cx.appendChild(el('h4', '', 'Financiamento'));
      var gf = el('div', 'jep-campos'); gf.hidden = !v.financiamento;
      add(gf, lab('Banco', inp('banco', v.financiamento ? v.financiamento.banco : '', { max: 200 }), 'meia'));
      cx.appendChild(ck('fin', 'Será financiado por banco (se não marcar, é pagamento direto)', !!v.financiamento, function () { gf.hidden = !F.fin.checked; }));
      cx.appendChild(gf);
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
      var info = el('p', 'jep-erro'); info.setAttribute('role', 'alert'); info.id = 'jep-venda-erro'; cx.appendChild(info);
      desenharParcelas(); atualizarParcelas(); atualizarValores();
      return { foco: F.razao };
    }, 'Salvar dados', function (b, cx) {
      var info = cx.querySelector('#jep-venda-erro'); info.textContent = '';
      var r = montarCorpo(F, estado);
      if (r.erro) { info.textContent = r.erro; return; }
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

  window.JornadaEp = { abrirLista: abrirLista, abrirObra: abrirObra };
})();
