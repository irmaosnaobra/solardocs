/* Integradores Eletroposto (NEXUS): o painel, as duas listas (cadastro completo e incompleto) e o quadro de cada empresa. Só leitura, menos os documentos.
 * 29/12/2026. Item próprio no menu lateral, só para sócio (data-so-socio no index e SO_SOCIO na casca; o servidor responde 403 so_socio aos outros). Quem abre a tela é navIntegradores(), no index.html.
 * Dados: GET /gerador/nexus/equipe/integradores (a lista única portal + quiz, com o resumo) e ?arquivos=<parceiro_id> (o logo). Nenhuma tabela é lida daqui.
 * Documentos: /gerador/clientes/<parceiro|integrador>/<código>/docs. O "Anexar arquivos" da jornada (Jornada.anexador) depende da fila a_conferir, do classificar e do
 * mover-lote, que o servidor não abre para empresa; por isso cada tipo tem o próprio botão, com o MESMO envio do quadro dos documentos (vdcPreparar e vdcEnviar).
 * Do index.html, buscadas na hora com typeof: vdcFetch, vdcPreparar, vdcEnviar. Nada aqui envia mensagem: o WhatsApp é um link que a pessoa abre.
 * O DOM é montado com createElement e textContent (nada de HTML vindo do servidor). Cor só por token; a reserva é a paleta escura do visual antigo.
 * Expõe window.Integradores = { abrir }. */
(function () {
  'use strict';

  var ROTA = '/gerador/nexus/equipe/integradores';
  var POR_VEZ = 50;            // linhas desenhadas por vez: a lista pode ter 2.000
  var URL_VALE = 240000;       // o link assinado do arquivo dura 5 min: depois de 4 a lista é lida de novo antes de abrir
  var NOME_MAX = 60;

  var S = { itens: null, resumo: null, erro: null, carregando: false, aba: 'completo', busca: '', uf: '', origem: '', todos: { uf: false, origem: false }, mostra: POR_VEZ, seq: 0, mudou: false };
  var N = null;                // os nós fixos da tela
  var Q = null;                // o quadro aberto: { item, no, volta }

  // ── Textos ─────────────────────────────────────────────────────────────────
  var FONTES = { 'portal': 'Portal', 'quiz': 'Quiz', 'portal+quiz': 'Portal e quiz' };
  var SITUACAO_CNPJ = { ativa: ['CNPJ ativo', 'ok'], nao_verificado: ['Não verificado', ''] };
  var STATUS = { novo: 'Novo', em_contato: 'Em contato', parceiro_ativo: 'Parceiro ativo', descartado: 'Descartado' };
  var ORIGENS = {
    ig: 'Instagram', instagram: 'Instagram', fb: 'Facebook', facebook: 'Facebook', google: 'Google', tiktok: 'TikTok', whatsapp: 'WhatsApp', link_direto: 'Link direto', bio: 'Link da bio',
    portal: 'Direto no portal', solardoc: 'Menu do SolarDoc', solardoc_banner: 'Banner do SolarDoc', link_cadastro: 'Link de cadastro', partner_lp: 'Página do parceiro', convite_email: 'Convite por e-mail',
    convite_wpp: 'Convite por WhatsApp', anuncio: 'Anúncio', quiz_eletroposto: 'Quiz do eletroposto', sem_origem: 'Sem origem', sem_uf: 'Sem estado'
  };
  var PERGUNTAS = [['atuacao', 'O que faz hoje'], ['experiencia', 'Carregadores que já instalou'], ['interesse', 'Como quer trabalhar'], ['equipe', 'Equipe'], ['obs', 'Observação']];
  var CAPACIDADES = [['cap_eletrica_bt', 'Elétrica de baixa tensão'], ['cap_eletrica_mt', 'Elétrica de média tensão'], ['cap_engenharia_art', 'Engenharia com ART'], ['cap_obra_civil', 'Obra civil'], ['cap_homologacao', 'Homologação na distribuidora']];
  /** O que vem nas respostas do quiz e já tem lugar próprio na tela (ou só aparece quando é diferente da empresa). */
  var DO_FORMULARIO = { nome: 1, telefone: 1, empresa: 1, cnpj: 1, cidade: 1, criado_em: 1, cadastrado_em: 1 };

  // ── Rede ───────────────────────────────────────────────────────────────────
  function api(rota, metodo, corpo, ms) {
    if (typeof vdcFetch !== 'function') return Promise.resolve({ status: 0, json: null });
    return vdcFetch(rota, metodo || 'GET', corpo, ms || 30000).then(function (r) { return { status: r.status, json: r.json || {} }; }, function () { return { status: 0, json: {} }; });
  }
  function deuCerto(r) { return r.status >= 200 && r.status < 300 && r.json && r.json.ok !== false; }
  /** O aviso da tela inteira: título, o que fazer e se vale tentar de novo. */
  function erroDaTela(r) {
    if (r.status === 401) return { t: 'Sua sessão venceu', d: 'Entre de novo no Gerador para ver os integradores.' };
    if (r.status === 403) return { t: 'Sem acesso', d: 'Só os sócios abrem esta tela.' };
    if (r.status === 503) return { t: 'Portal desligado', d: 'O portal dos integradores está desligado agora. A lista volta quando ele for ligado.', de_novo: true };
    if (r.status === 0) return { t: 'Sem conexão', d: 'Confira a internet e tente de novo.', de_novo: true };
    return { t: 'Não consegui abrir a lista', d: 'Espere um pouco e tente de novo.', de_novo: true };
  }
  function erroDoArquivo(r, padrao) {
    if (r.status === 401) return 'Sua sessão venceu. Entre de novo.';
    if (r.status === 403) return 'Só os sócios abrem estes documentos.';
    if (r.status === 0) return 'Sem conexão. Tente de novo.';
    if (r.status < 500 && r.json && typeof r.json.error === 'string' && r.json.error) return r.json.error;
    return padrao;
  }

  // ── DOM e formatos ─────────────────────────────────────────────────────────
  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined && txt !== null) e.textContent = String(txt);
    return e;
  }
  function add(pai) { for (var i = 1; i < arguments.length; i++) { if (arguments[i]) pai.appendChild(arguments[i]); } return pai; }
  function btn(txt, cls, fn) { var b = el('button', 'int-btn' + (cls ? ' ' + cls : ''), txt); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }
  function link(txt, href, cls) { var a = el('a', cls || 'int-btn', txt); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; }
  function etq(txt, tipo) { return el('span', 'int-etq' + (tipo ? ' ' + tipo : ''), txt); }
  var SVG = 'http://www.w3.org/2000/svg';
  function icone(d) {
    var s = document.createElementNS(SVG, 'svg');
    [['viewBox', '0 0 24 24'], ['aria-hidden', 'true'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '1.75'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']].forEach(function (a) { s.setAttribute(a[0], a[1]); });
    d.forEach(function (x) { var p = document.createElementNS(SVG, 'path'); p.setAttribute('d', x); s.appendChild(p); });
    return s;
  }
  var IC = { fechar: ['M6 6l12 12', 'M18 6L6 18'], seta: ['M6 9l6 6 6-6'], abre: ['M9 6l6 6-6 6'], pdf: ['M14 3H6v18h12V7z', 'M14 3v4h4', 'M9 12h6', 'M9 16h6'] };
  var FORMATO = null;
  function data(iso) {
    var d = new Date(iso); if (!iso || isNaN(d.getTime())) return '';
    try { FORMATO = FORMATO || new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' }); return FORMATO.format(d); }
    catch (e) { return d.toISOString().slice(0, 10).split('-').reverse().join('/'); }
  }
  function num(n) { return Number(n || 0).toLocaleString('pt-BR'); }
  function texto(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function digitos(v) { return texto(v).replace(/\D/g, ''); }
  function norm(v) { return texto(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function soLetras(v) { return norm(v).replace(/[^a-z0-9]/g, ''); }
  function frase(v) { var t = texto(v).replace(/_/g, ' '); return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''; }
  function cnpj(v) { var d = digitos(v); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d; }
  /** O telefone sem o 55 do país (DDD + número). O DDD 55 existe: só corta com 12 dígitos ou mais. */
  function semPais(v) { var d = digitos(v); return d.length >= 12 && d.slice(0, 2) === '55' ? d.slice(2) : d; }
  function fone(v) { var d = semPais(v); return d.length === 11 ? d.replace(/^(\d{2})(\d{5})(\d{4})$/, '($1) $2-$3') : d.length === 10 ? d.replace(/^(\d{2})(\d{4})(\d{4})$/, '($1) $2-$3') : texto(v); }
  function lugar(i) { return [texto(i.cidade), texto(i.uf)].filter(Boolean).join(', '); }
  function nomeDe(i) { return texto(i.empresa) || 'Empresa sem nome'; }
  /** Lê a tabela só pelas chaves dela: a origem vem de fora, e "constructor" acharia o que é do próprio objeto. */
  function da(tabela, k) { return Object.prototype.hasOwnProperty.call(tabela, k) ? tabela[k] : undefined; }
  function rotOrigem(k) { return da(ORIGENS, norm(k)) || frase(k); }
  /** A mesma chave que o servidor usa para montar por_origem e por_uf no resumo. */
  function chaveOrigem(i) { var o = i.origem || {}; return o.utm_source || o.canal || 'sem_origem'; }
  function veioDe(i) { var k = chaveOrigem(i); return k === 'sem_origem' ? '' : rotOrigem(k); }
  /** Espelha `faltasDoPerfil` (api/src/services/nexus/niveis.ts), mesmos campos e mesma ordem: mudou lá, muda aqui. */
  function faltasDoPortal(p) {
    return [['logo', p.tem_logo], ['cidade', texto(p.cidade)], ['UF', texto(p.uf)], ['raio de atendimento', Number(p.raio_km) > 0], ['como quer trabalhar', p.papel_revenda === true || p.papel_montagem === true]]
      .filter(function (c) { return !c[1]; }).map(function (c) { return c[0]; });
  }
  /** O que falta no cadastro incompleto. Vazio quando está completo. */
  function falta(i) {
    if (i.completo) return '';
    if (!i.parceiro_id) return 'Cadastro no Portal do Parceiro';
    var v = i.portal ? faltasDoPortal(i.portal) : []; var fim = v.pop();
    return fim ? 'Falta no portal: ' + (v.length ? v.join(', ') + ' e ' : '') + fim : 'Perfil do portal incompleto';
  }
  /** Fora da coluna "Falta", o texto do só quiz precisa do rótulo: sozinho, pareceria que a empresa já está no portal. */
  function rotFalta(i, cls) { return i.completo || i.parceiro_id ? null : el('span', cls, 'Falta: '); }
  function rotArquivos(n) { return n === null || n === undefined ? '' : num(n) + (n === 1 ? ' arquivo' : ' arquivos'); }
  /** O carregador que a pessoa escolheu no site: `integradores_dc120_3un` vira "DC120, 3 unidades". Fora desse formato, nada. */
  function interesseDoSite(i) {
    var m = /^integradores_(dc\d+)_(\d+)un$/.exec(texto(i.origem && i.origem.utm_content)); if (!m) return '';
    var n = Number(m[2]); return m[1].toUpperCase() + ', ' + num(n) + (n === 1 ? ' unidade' : ' unidades');
  }
  function chaveUf(i) { return i.uf || 'sem_uf'; }

  // ── CSS (cor só por token; a reserva é a paleta escura que o visual antigo já usa) ──
  var RESERVA = {
    '--n-bg': '#0F172A', '--n-sf': '#1E293B', '--n-sf2': '#182338', '--n-sf3': '#2A384F', '--n-bd': '#334155', '--n-bd2': '#475569', '--n-tx': '#E5E7EB', '--n-tx2': '#B4C0D1', '--n-tx3': '#94A3B8', '--n-inv': '#FFFFFF',
    '--io-titulo': '#F1F5F9', '--io-tinta': '#0B2447', '--io-azul': '#2E6CEA', '--io-azul-tx': '#93C5FD', '--io-azul-sf': 'rgba(96,165,250,.16)', '--io-amarelo': '#FFC220', '--io-amarelo-forte': '#E5A900',
    '--io-borda-campo': '#7384A0', '--io-ok-sf': 'rgba(74,222,128,.14)', '--io-ok-fg': '#4ADE80', '--io-av-sf': 'rgba(251,191,36,.14)', '--io-ambar-tx': '#FBBF24', '--io-er': '#DC2626', '--io-er-h': '#B91C1C',
    '--io-er-tx': '#FCA5A5', '--io-er-sf': 'rgba(248,113,113,.14)', '--io-er-bd': 'rgba(248,113,113,.4)', '--io-wa-tx': '#4ADE80', '--io-fonte': 'inherit', '--sombra': 'none', '--ioc-sel': 'none'
  };
  function comReserva(css) { return css.replace(/var\((--[a-z0-9-]+)\)/g, function (m, k) { return RESERVA[k] ? 'var(' + k + ',' + RESERVA[k] + ')' : m; }); }
  function injetarCss() {
    if (document.getElementById('int-css')) return;
    var R = ':is(.int,.int-dlg)';
    var css = [
      '.int,.int-dlg{color:var(--n-tx);font-family:var(--io-fonte);font-size:14px;line-height:1.5;font-variant-numeric:tabular-nums}',
      R + ' *{box-sizing:border-box}',
      R + ' [hidden]{display:none!important}',
      R + ' :is(h2,h3,h4,p,dl,dd,ul){margin:0;padding:0}',
      R + ' :is(button,a,select,tr){touch-action:manipulation;-webkit-tap-highlight-color:transparent}',
      '.int-vh{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}',
      // No visual novo o nome da tela já está na barra superior.
      '.int-tit{margin:0 0 16px!important;font-size:20px;font-weight:700;line-height:1.2;color:var(--io-titulo)}html.io2 .int-tit{position:absolute;width:1px;height:1px;margin:-1px!important;overflow:hidden;clip-path:inset(50%)}',
      '.int-cartao{background:var(--n-sf);border:1px solid var(--n-bd);border-radius:12px;box-shadow:var(--sombra)}',
      // Botões
      '.int-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:8px 16px;border:1px solid var(--n-bd2);border-radius:10px;background:var(--n-sf);color:var(--n-tx);font:inherit;font-size:14px;font-weight:600;line-height:1.3;text-decoration:none;white-space:nowrap;cursor:pointer}',
      '.int-btn:hover:not(:disabled){background:var(--n-sf3)}.int-btn:disabled{cursor:not-allowed;border-style:dashed;color:var(--n-tx2)}',
      '.int-btn.mi{min-height:32px;padding:4px 12px;border-radius:8px;font-size:13px}',
      '.int-btn.lk{min-height:32px;padding:4px 8px;border-color:transparent;background:transparent;border-radius:8px;font-size:13px;color:var(--io-azul-tx)}',
      '.int-btn.lk.wa{color:var(--io-wa-tx)}.int-btn.lk.di{color:var(--n-tx2);font-weight:500}.int-btn.lk.di:hover{color:var(--n-tx)}',
      '.int-btn.pe{border-color:var(--io-er);background:var(--io-er);color:var(--n-inv)}.int-btn.pe:hover:not(:disabled){background:var(--io-er-h)}',
      R + ' :is(.int-btn,.int-fechar,.int-nome,.int-lb,.int-maisres,.int-atalho):focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:2px}',
      '.int-etq{display:inline-flex;align-items:center;padding:1px 10px;border-radius:999px;background:var(--n-sf3);color:var(--n-tx2);font-size:12px;font-weight:600;line-height:1.6;white-space:nowrap}',
      '.int-etq.ok{background:var(--io-ok-sf);color:var(--io-ok-fg)}.int-etq.av{background:var(--io-av-sf);color:var(--io-ambar-tx)}',
      // Painel: uma faixa baixa. Em cima os números, embaixo os estados e as origens que filtram a lista
      '.int-painel{margin:0 0 16px}',
      '.int-nums{display:grid;grid-template-columns:repeat(4,auto);justify-content:space-between;gap:8px 16px}.int-painel>.int-nums{padding:10px 20px}',
      '.int-nums>div{display:flex;flex-direction:row-reverse;justify-content:flex-end;align-items:baseline;gap:8px}',
      '.int-nums dt{font-size:13px;font-weight:500;color:var(--n-tx2);line-height:1.3}.int-nums dd{font-size:20px;font-weight:700;line-height:1.3;color:var(--io-titulo)}',
      '.int-ress{display:grid;grid-template-columns:fit-content(46%) minmax(0,1fr);border-top:1px solid var(--n-bd)}.int-res{display:flex;flex-wrap:wrap;align-items:center;align-content:flex-start;gap:4px 6px;min-width:0;padding:7px 20px}.int-res+.int-res{border-left:1px solid var(--n-bd)}',
      '.int-res h3{margin:0 6px 0 0;font-size:13px;font-weight:600;color:var(--n-tx2)}',
      '.int-lb{display:inline-flex;align-items:baseline;gap:6px;min-height:30px;max-width:100%;padding:5px 10px;border:1px solid transparent;border-radius:999px;background:var(--n-sf2);color:var(--n-tx);font:inherit;font-size:13px;line-height:1.4;text-align:left;cursor:pointer}',
      '.int-lb:hover{background:var(--n-sf3)}.int-lb[aria-pressed=true]{background:var(--io-azul-sf);border-color:var(--io-azul-tx);color:var(--io-azul-tx)}.int-lb span{overflow-wrap:anywhere}.int-lb b{font-weight:700}',
      '.int-maisres{display:none}',
      // Abas e filtros
      '.int-legenda{margin:0 0 12px!important;font-size:13px;color:var(--n-tx2)}',
      '.int-abas{display:flex;gap:4px;margin:0 0 10px;border-bottom:1px solid var(--n-bd)}',
      '.int-aba{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 12px;margin:0 0 -1px;border:0;border-bottom:3px solid transparent;background:transparent;color:var(--n-tx2);font:inherit;font-size:14px;font-weight:600;white-space:nowrap;cursor:pointer}',
      '.int-aba:hover{color:var(--n-tx)}.int-aba[aria-selected=true]{color:var(--io-titulo);font-weight:700;border-bottom-color:var(--io-amarelo)}',
      '.int-aba:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:-2px;border-radius:8px 8px 0 0}',
      '.int-ct{min-width:22px;padding:0 6px;border-radius:999px;background:var(--n-sf3);color:var(--n-tx2);font-size:12px;font-weight:700;line-height:20px;text-align:center}.int-aba[aria-selected=true] .int-ct{background:var(--io-amarelo);color:var(--io-tinta)}',
      '.int-fil{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 12px}',
      '.int-in{min-height:40px;padding:8px 12px;border:1px solid var(--io-borda-campo);border-radius:10px;background-color:var(--n-sf);color:var(--n-tx);font:inherit;font-size:14px;font-weight:500;min-width:0}',
      '.int-in::placeholder{color:var(--n-tx3);opacity:1}.int-in:focus-visible{outline:2px solid var(--io-azul-tx);outline-offset:1px}',
      '.int-busca{flex:0 1 400px}.int-sel{flex:0 1 210px;text-overflow:ellipsis;cursor:pointer}',
      'html.io2 .int-sel{-webkit-appearance:none;appearance:none;padding-right:36px;background-image:var(--ioc-sel);background-repeat:no-repeat;background-position:right 12px center;background-size:16px}',
      '.int-achou{margin-left:auto!important;font-size:13px;color:var(--n-tx2)}.int-achou:empty{position:absolute}',
      // Lista
      '.int-tab{width:100%;border-collapse:separate;border-spacing:0;font-size:14px}',
      '.int-tab th{padding:10px 12px;border-bottom:1px solid var(--n-bd);background:var(--n-sf2);color:var(--n-tx2);font-size:12px;font-weight:600;text-align:left;white-space:nowrap}',
      '.int-tab th:first-child{padding-left:16px;border-top-left-radius:11px}.int-tab th:last-child{padding-right:16px;border-top-right-radius:11px}',
      '.int-tab td{padding:10px 12px;border-bottom:1px solid var(--n-bd);vertical-align:middle;color:var(--n-tx);font-size:14px;overflow-wrap:anywhere}',
      '.int-tab td:first-child{padding-left:16px;width:22%}.int-tab td:last-child{padding-right:16px}.int-tab tbody tr:last-child td{border-bottom:0}',
      '.int-tab tbody tr{cursor:pointer}.int-tab tbody tr:hover td{background:var(--n-sf2)}.int-tab tbody tr:last-child td:first-child{border-bottom-left-radius:11px}.int-tab tbody tr:last-child td:last-child{border-bottom-right-radius:11px}',
      '.int-nome{display:block;width:100%;padding:0;border:0;background:transparent;color:var(--io-titulo);font:inherit;font-size:14px;font-weight:600;line-height:1.35;text-align:left;overflow-wrap:anywhere;cursor:pointer;border-radius:4px}',
      '.int-tab .c-resp{min-width:136px}.int-tab .c-cad{min-width:148px}.int-tab .c-veio{min-width:112px}.int-tab .c-cad .int-tp{white-space:nowrap}.int-tab .c-falta{min-width:200px;width:22%}.int-tab tbody tr:hover .int-nome{color:var(--io-azul-tx)}.int-tab .c-seta{width:36px;padding-left:0;text-align:right;color:var(--n-tx3)}.int-tab .c-seta svg{display:inline-block;width:18px;height:18px;vertical-align:middle}.int-tab tbody tr:hover .c-seta{color:var(--io-azul-tx)}',
      // Teclado: a linha toda acende, não só o nome
      '.int-tab tbody tr:has(.int-nome:focus-visible){outline:2px solid var(--io-azul-tx);outline-offset:-2px;border-radius:8px}.int-tab tbody tr:has(.int-nome:focus-visible) td{background:var(--n-sf2)}.int-tab tbody tr .int-nome:focus-visible{outline:0}@supports not selector(:has(a)){.int-tab tbody tr .int-nome:focus-visible{outline:2px solid var(--io-azul-tx)}}.int-mob{display:none}',
      '.int-cn2{display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px;margin-top:2px}.int-cn2 .int-sub{margin:0}.int-cn2 .int-etq{padding:1px 8px;font-size:12px;line-height:17px}',
      '.int-sub{display:block;margin-top:2px;font-size:12px;color:var(--n-tx2)}.int-sub.ok{color:var(--io-ok-fg)}.int-nada,.int-tab td.int-nada{color:var(--n-tx3)}',
      '.int-tab :is(.c-cnpj,.c-data,.c-docs){white-space:nowrap}.int-tab .c-docs{text-align:right}.int-tab .c-data{color:var(--n-tx2)}',
      '.int-mais{display:flex;justify-content:center;padding:16px 0 0}',
      '.int-vazio{padding:32px 16px;border:1px dashed var(--n-bd2);border-radius:12px;background:var(--n-sf);text-align:center;color:var(--n-tx2)}',
      '.int-vazio b{display:block;margin:0 0 4px;font-size:15px;font-weight:600;color:var(--io-titulo)}.int-vazio span{display:block;text-wrap:balance;max-width:440px;margin:0 auto;font-size:13px}.int-vazio .int-btn{margin-top:16px}',
      '.int-esq{display:block;height:12px;border-radius:6px;background:var(--n-sf3);animation:int-pulso 1.2s ease-in-out infinite alternate}@keyframes int-pulso{from{opacity:.5}to{opacity:1}}',
      '.int-painel.esq{min-height:92px;padding:16px 20px}.int-painel.esq>div+div{margin-top:20px}.int-esqs>div{display:flex;justify-content:space-between;gap:24px;padding:18px 16px;border-bottom:1px solid var(--n-bd)}.int-esqs>div:last-child{border-bottom:0}',
      // Quadro
      '.int-fundo{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(6,26,56,.55)}',
      '.int-dlg{display:flex;flex-direction:column;width:min(1080px,100%);max-height:100%;border-radius:16px;background:var(--n-sf);box-shadow:0 16px 48px rgba(10,36,80,.28);overflow:hidden;outline:0}',
      '.int-cab{flex:0 0 auto;display:flex;align-items:center;gap:16px;padding:16px 20px;border-bottom:1px solid var(--n-bd)}',
      '.int-logo{flex:0 0 64px;width:64px;height:64px;border:1px solid var(--n-bd);border-radius:10px;background:#fff;object-fit:contain;padding:4px}',
      '.int-cab-t{flex:1 1 auto;min-width:0}.int-cab h2{font-size:18px;font-weight:700;line-height:1.25;color:var(--io-titulo);overflow-wrap:anywhere}',
      '.int-cab-l{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;margin-top:6px;font-size:13px;color:var(--n-tx2)}.int-cab-l span{overflow-wrap:anywhere}.int-cab-l .int-mo{color:var(--n-tx);font-weight:600}.int-atalho{display:none}',
      '.int-fechar{flex:0 0 40px;display:grid;place-items:center;width:40px;height:40px;padding:0;border:0;border-radius:10px;background:transparent;color:var(--n-tx2);cursor:pointer}.int-fechar:hover{background:var(--n-sf3);color:var(--n-tx)}.int-fechar svg{width:20px;height:20px}',
      '.int-corpo-q{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain}',
      // A grade fica dentro de quem rola: na mesma caixa, a coluna de documentos parava na altura visível
      '.int-grade{display:grid;grid-template-columns:minmax(0,1.16fr) minmax(0,1fr);grid-template-rows:auto auto 1fr;align-items:stretch}',
      // Empresa e perfil à esquerda, documentos à direita. No celular a ordem é a do DOM: empresa, documentos, perfil.
      '.int-topo{grid-column:1/-1;grid-row:1;display:flex;flex-wrap:wrap;gap:10px 40px;padding:12px 20px!important;border-bottom:1px solid var(--n-bd);background:var(--n-sf2)}.int-topo>div:last-child{flex:0 1 auto;min-width:0}.int-topo dt{font-size:12px;font-weight:500;color:var(--n-tx2)}.int-topo dd{max-width:760px;font-size:14px;font-weight:600;line-height:20px;white-space:pre-line;overflow-wrap:anywhere}.int-topo .int-nt dd{font-weight:500}',
      '.int-lado{min-width:0;padding:20px}.int-lado.int-l-emp{grid-column:1;grid-row:2}.int-lado.int-l-doc{grid-column:2;grid-row:2/4;border-left:1px solid var(--n-bd);background:var(--n-sf2)}.int-lado.int-l-per{grid-column:1;grid-row:3;padding-top:4px}',
      '.int-sec>h3{outline:0}.int-sec>h3 small{font-size:13px;font-weight:500;color:var(--n-tx2)}',
      '.int-sec+.int-sec{margin-top:24px}.int-sec>h3{margin:0 0 6px;font-size:16px;font-weight:600;line-height:1.35;color:var(--io-titulo)}',
      '.int-fi>div{display:grid;grid-template-columns:172px minmax(0,1fr);gap:12px;padding:8px 0;border-bottom:1px solid var(--n-bd)}.int-fi>div:last-child{border-bottom:0}',
      '.int-fi dt{font-size:13px;font-weight:500;line-height:20px;color:var(--n-tx2)}.int-fi dd{font-size:14px;font-weight:500;line-height:20px;overflow-wrap:anywhere;white-space:pre-line}',
      '.int-fi dd.ac{display:flex;flex-wrap:wrap;align-items:center;gap:0 8px}.int-ac{display:flex;flex-wrap:wrap;gap:0 4px;margin:-6px 0}.int-fi dd small{display:block;flex:1 0 100%;font-size:12px;font-weight:400;line-height:18px;color:var(--n-tx2)}.int-datas{margin:10px 0 0!important;font-size:13px;color:var(--n-tx2);text-wrap:pretty}',
      // Documentos
      '.int-doc{padding:10px 0;border-bottom:1px solid var(--n-bd)}.int-docs>.int-doc:last-child{border-bottom:0}',
      '.int-doc-l{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:32px}.int-doc-l>span{min-width:0;font-size:14px;font-weight:500}',
      '.int-arq{display:grid;grid-template-columns:40px minmax(0,1fr) auto;align-items:center;gap:4px 10px;margin-top:8px}',
      '.int-mini{display:grid;place-items:center;width:40px;height:40px;border:1px solid var(--n-bd);border-radius:8px;background:var(--n-sf);color:var(--n-tx3);object-fit:cover}.int-mini svg{width:20px;height:20px}',
      '.int-arq-t{min-width:0;font-size:13px;font-weight:600;line-height:1.35;overflow-wrap:anywhere}.int-arq-t small{display:block;font-size:12px;font-weight:400;color:var(--n-tx2)}.int-arq-t .int-etq{margin-top:3px;font-weight:500;line-height:1.5}',
      '.int-arq-ac{display:flex;gap:0}.int-pergunta{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:13px}.int-pergunta>span{flex:1 1 160px}.int-pergunta .int-in{flex:1 1 180px}',
      '.int-aviso{margin:0 0 12px!important;padding:8px 12px!important;border-radius:8px;background:var(--io-av-sf);color:var(--n-tx);font-size:13px;line-height:1.45}.int-sec>.int-aviso{margin:4px 0 4px!important}.int-aviso .int-btn{margin:8px 8px 0 0;max-width:100%;white-space:normal;overflow-wrap:anywhere;text-align:left}',
      '.int-msg{margin:6px 0 0!important;font-size:13px;color:var(--n-tx2)}.int-msg.er{color:var(--io-er-tx);font-weight:600}',
      '@media (prefers-reduced-motion:no-preference){.int-dlg{animation:int-entra .18s cubic-bezier(.2,.8,.2,1)}@keyframes int-entra{from{opacity:0;transform:translateY(8px)}}}',
      '@media (prefers-reduced-motion:reduce){.int-esq{animation:none}}',
      '@media (max-width:1180px){.int-ress{grid-template-columns:minmax(0,1fr)}.int-res+.int-res{border-left:0;border-top:1px solid var(--n-bd)}.int-tab .c-resp{display:none}}',
      // Quadro estreito: rótulo em cima, valor embaixo. O Copiar fica sempre colado no valor.
      '@media (max-width:1100px){.int-fi>div{display:block;padding:7px 0}.int-fi dt{font-size:12px;line-height:17px}}',
      '@media (max-width:1000px){.int-nums>div{flex-direction:column-reverse;align-items:flex-start;gap:0}}',
      '@media (max-width:860px){',
      '.int-btn,.int-btn.mi,.int-btn.lk{min-height:44px}.int-in{min-height:44px;font-size:16px}html.io2 .int-sel{padding-left:10px;padding-right:30px;background-position:right 9px center}.int-fechar{flex-basis:44px;width:44px;height:44px}',
      // Painel: os cinco números numa linha; estados e origens ficam atrás de um botão
      '.int-painel{margin:0 0 12px}.int-painel>.int-nums{grid-template-columns:.8fr 1.2fr 1fr 1fr;padding:10px 14px;gap:8px}.int-painel>.int-nums dt{font-size:12px;max-width:74px;text-wrap:balance}.int-painel>.int-nums dd{font-size:18px}',
      '.int-ress{display:none}.int-painel.aberto>.int-ress{display:block}.int-res{padding:10px 14px}.int-res h3{flex:1 0 100%}.int-lb{min-height:44px;align-items:center;padding:8px 14px;font-size:14px}',
      '.int-painel>.int-maisres{display:flex;align-items:center;justify-content:space-between;width:100%;min-height:44px;padding:0 14px;border:0;border-top:1px solid var(--n-bd);background:transparent;color:var(--n-tx);font:inherit;font-size:13px;font-weight:600;cursor:pointer;border-radius:0 0 12px 12px}.int-maisres svg{width:18px;height:18px;transition:transform .15s}.int-painel.aberto .int-maisres svg{transform:rotate(180deg)}',
      // No visual antigo o botão do menu flutua no canto: o título começa depois dele.
      'html:not(.io2) .int-tit{padding:6px 0 6px 44px}.int-aba{flex:1 1 0;justify-content:center;padding:0 4px;gap:6px}',
      '.int-busca{flex:1 0 100%}.int-sel{flex:1 1 0}.int-achou{margin:0!important}',
      // A tabela vira um cartão por empresa
      '.int-lista .int-cartao{border:0;background:transparent;box-shadow:none}.int-tab thead{display:none}.int-tab,.int-tab tbody{display:block}',
      '.int-tab tbody tr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;margin:0 0 10px;padding:12px 14px;border:1px solid var(--n-bd);border-radius:12px;background:var(--n-sf);content-visibility:auto;contain-intrinsic-size:auto 128px}',
      '.int-tab tbody tr td{display:block;width:auto!important;padding:0!important;border:0!important;background:transparent!important;font-size:13px}',
      '.int-tab .c-emp{grid-column:1/-1}.int-nome{min-height:24px;font-size:15px}.int-tab .c-resp{display:block;grid-column:1/-1;color:var(--n-tx2)}.int-tab .c-cnpj{grid-column:1/-1;display:flex!important;flex-wrap:wrap;gap:0 8px;align-items:baseline;color:var(--n-tx2)}.int-tab .int-cn2{margin:0}',
      // Sem as colunas, a origem vem junto do cadastro; no incompleto, em linha própria
      '.int-tab .c-emp{padding-right:28px!important}.int-tab .c-seta{position:absolute;top:12px;right:10px}.int-tab tbody tr{position:relative}.int-tab .c-veio{display:none!important}.int-mob{display:inline}.int-tab .c-cad{margin-top:6px;grid-column:1}.int-tab .c-falta{width:auto}.int-tab .int-de{display:block;font-size:13px;color:var(--n-tx2)}.int-tab .c-docs{margin-top:6px;grid-column:2}.int-tab .c-docs::after{content:attr(data-un)}.int-tab .c-data{grid-column:1/-1;font-size:12px!important}.int-tab .c-data::before{content:"Entrou em "}',
      '.int-mais .int-btn{width:100%}',
      // O quadro ocupa a tela
      '.int-fundo{padding:0;align-items:stretch}.int-dlg{width:100%;border-radius:0;padding-bottom:env(safe-area-inset-bottom)}.int-cab{align-items:flex-start;gap:12px;padding:calc(12px + env(safe-area-inset-top)) 8px 12px 14px}.int-logo{flex-basis:48px;width:48px;height:48px}',
      '.int-grade{display:block}.int-topo{padding:10px 14px!important;gap:8px 24px}.int-lado{padding:16px 14px}.int-lado.int-l-doc{border-left:0;border-top:1px solid var(--n-bd)}.int-lado.int-l-per{padding-top:16px;border-top:1px solid var(--n-bd)}',
      '.int-atalho{display:inline-flex;align-items:center;gap:4px;min-height:44px;margin:-10px -8px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--io-azul-tx);font:inherit;font-size:13px;font-weight:600;cursor:pointer}.int-atalho svg{width:16px;height:16px}',
      '.int-ac{margin:-12px 0}',
      '.int-arq{grid-template-columns:40px minmax(0,1fr)}.int-arq-ac{grid-column:2;margin:-4px 0 0 -8px}',
      '}'
    ];
    var s = el('style'); s.id = 'int-css'; s.textContent = comReserva(css.join('\n')); document.head.appendChild(s);
  }

  // ── A tela ─────────────────────────────────────────────────────────────────
  function abrir() {
    var raiz = document.getElementById('int-corpo'); if (!raiz) return;
    injetarCss();
    fecharQuadro(true);
    if (!N || !raiz.contains(N.painel)) montar(raiz);
    carregar();
  }
  function montar(raiz) {
    raiz.className = 'int';
    raiz.replaceChildren();
    N = { painel: el('section', 'int-cartao int-painel'), abas: el('div', 'int-abas'), legenda: el('p', 'int-legenda'), fil: el('div', 'int-fil'), aviso: el('p', 'int-aviso'), lista: el('div', 'int-lista'), geral: el('div') };
    N.painel.setAttribute('aria-label', 'Números dos integradores');
    N.abas.setAttribute('role', 'tablist'); N.abas.setAttribute('aria-label', 'Listas de integradores');
    N.lista.id = 'int-lista'; N.lista.setAttribute('role', 'tabpanel');
    N.aba = {};
    [['completo', 'Cadastro completo'], ['incompleto', 'Cadastro incompleto']].forEach(function (a) {
      var b = el('button', 'int-aba'); b.type = 'button'; b.id = 'int-aba-' + a[0]; b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', 'int-lista');
      var ct = el('span', 'int-ct'); add(b, el('span', null, a[1]), ct);
      b.addEventListener('click', function () { trocarAba(a[0]); });
      b.addEventListener('keydown', function (ev) {
        if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
        ev.preventDefault(); var o = a[0] === 'completo' ? 'incompleto' : 'completo'; trocarAba(o); N.aba[o].b.focus();
      });
      N.aba[a[0]] = { b: b, ct: ct }; N.abas.appendChild(b);
    });
    var busca = el('input', 'int-in int-busca'); busca.type = 'search'; busca.name = 'busca-integrador'; busca.autocomplete = 'off'; busca.spellcheck = false;
    busca.placeholder = 'Empresa, CNPJ, cidade ou responsável'; busca.setAttribute('aria-label', 'Buscar integrador');
    var espera = 0;
    busca.addEventListener('input', function () { clearTimeout(espera); espera = setTimeout(function () { S.busca = busca.value; S.mostra = POR_VEZ; pintarLista(); }, 120); });
    N.busca = busca;
    N.uf = seletor('Filtrar por estado', 'uf'); N.origem = seletor('Filtrar por origem', 'origem');
    N.achou = el('p', 'int-achou'); N.achou.setAttribute('role', 'status');
    add(N.fil, busca, N.uf, N.origem, N.achou);
    N.aviso.hidden = true;
    N.tudo = add(el('div'), N.painel, N.abas, N.legenda, N.fil, N.aviso, N.lista);
    add(raiz, el('h2', 'int-tit', 'Integradores Eletroposto'), N.geral, N.tudo);
  }
  function seletor(rotulo, campo) {
    var s = el('select', 'int-in int-sel'); s.setAttribute('aria-label', rotulo); s.name = 'int-' + campo;
    s.addEventListener('change', function () { filtrar(campo, s.value); });
    return s;
  }
  function filtrar(campo, valor) { S[campo] = valor; S.mostra = POR_VEZ; N[campo].value = valor; pintarPainel(); pintarLista(); }
  function trocarAba(a) { if (S.aba === a) return; S.aba = a; S.mostra = POR_VEZ; pintarLista(); }

  function carregar() {
    var seq = ++S.seq; S.carregando = true;
    if (!S.itens) { S.erro = null; pintar(); }
    return api(ROTA, 'GET', undefined, 45000).then(function (r) {
      if (seq !== S.seq) return;
      S.carregando = false;
      if (deuCerto(r) && Array.isArray(r.json.itens)) {
        S.itens = r.json.itens.slice().sort(function (a, b) { return (Date.parse(b.criado_em) || 0) - (Date.parse(a.criado_em) || 0); });
        S.resumo = r.json.resumo || {}; S.erro = null;
      } else if (S.itens && r.status !== 401 && r.status !== 403) {
        return;   // a releitura falhou: fica o que já estava na tela
      } else { fecharQuadro(true); S.itens = null; S.resumo = null; S.erro = erroDaTela(r); }
      pintar();
    });
  }
  function pintar() {
    if (!N) return;
    N.geral.replaceChildren(); N.tudo.hidden = false;
    if (S.erro) { N.tudo.hidden = true; N.painel.replaceChildren(); N.lista.replaceChildren(); N.geral.appendChild(vazio(S.erro.t, S.erro.d, S.erro.de_novo ? btn('Tentar de novo', '', carregar) : null, true)); return; }
    if (!S.itens) { esqueleto(); return; }
    // Nenhum integrador ainda: sem painel de zeros, sem filtro vazio.
    if (!S.itens.length) { N.tudo.hidden = true; N.geral.appendChild(vazio('Nenhum integrador ainda', 'Quem responder o quiz como integrador ou criar conta no portal aparece aqui.')); return; }
    N.abas.hidden = false; N.legenda.hidden = false; N.fil.hidden = false;
    opcoes('uf', 'Todos os estados', S.resumo.por_uf); opcoes('origem', 'Todas as origens', S.resumo.por_origem);
    var fora = Number(S.resumo.fora_da_lista) || 0; N.aviso.hidden = fora <= 0;
    N.aviso.textContent = fora > 0 ? 'A lista mostra os 2.000 cadastros mais recentes. Ficaram fora: ' + num(fora) + '.' : '';
    pintarPainel(); pintarLista();
  }
  function vazio(t, d, acao, alerta) { var v = add(el('div', 'int-vazio'), el('b', null, t), el('span', null, d), acao); if (alerta) v.setAttribute('role', 'alert'); return v; }
  function risco(l) { var e = el('span', 'int-esq'); e.style.width = l; return e; }
  function esqueleto() {
    N.abas.hidden = true; N.legenda.hidden = true; N.fil.hidden = true; N.aviso.hidden = true;
    N.painel.classList.remove('aberto'); N.painel.classList.add('esq');
    N.painel.replaceChildren(add(el('div'), risco('80%')), add(el('div'), risco('60%')));
    var c = el('div', 'int-cartao int-esqs');
    for (var i = 0; i < 6; i++) c.appendChild(add(el('div'), risco('32%'), risco('18%'), risco('10%')));
    var av = el('p', 'int-vh', 'Carregando os integradores…'); av.setAttribute('role', 'status');
    N.lista.replaceChildren(av, c);
  }
  function rotChave(campo, k) { return campo === 'uf' && k !== 'sem_uf' ? k : rotOrigem(k); }
  function opcoes(campo, todos, lista) {
    var s = N[campo]; var chaves = (lista || []).map(function (x) { return x.chave; });
    if (campo === 'uf') chaves.sort(function (a, b) { return (a === 'sem_uf') - (b === 'sem_uf') || a.localeCompare(b); });
    if (S[campo] && chaves.indexOf(S[campo]) < 0) S[campo] = '';
    s.replaceChildren(new Option(todos, ''));
    chaves.forEach(function (k) { s.appendChild(new Option(rotChave(campo, k), k)); });
    s.value = S[campo];
  }

  // ── Painel ─────────────────────────────────────────────────────────────────
  function numeros(lista) {
    var dl = el('dl', 'int-nums');
    lista.forEach(function (x) { dl.appendChild(add(el('div'), el('dt', null, x[0]), el('dd', null, x[1] === null || x[1] === undefined ? 'Sem contagem' : num(x[1])))); });
    return dl;
  }
  /** Os 3 maiores, cada um filtrando a lista; o resto abre no "ver todas". O filtro ligado fica sempre à vista. */
  function resumoLista(titulo, campo, lista, todas) {
    var c = add(el('div', 'int-res'), el('h3', null, titulo)); lista = lista || [];
    var focar = function (sel) { var v = N.painel.querySelector(sel); if (v) v.focus({ preventScroll: true }); };
    lista.filter(function (x, k) { return k < 3 || S.todos[campo] || S[campo] === x.chave; }).forEach(function (x) {
      var b = el('button', 'int-lb'); b.type = 'button'; var ligado = S[campo] === x.chave; b.setAttribute('aria-pressed', ligado ? 'true' : 'false'); b.dataset.chave = x.chave;
      add(b, el('span', null, rotChave(campo, x.chave)), el('b', null, num(x.total)));
      b.addEventListener('click', function () { filtrar(campo, ligado ? '' : x.chave); focar('.int-lb[data-chave="' + CSS.escape(x.chave) + '"]'); });
      c.appendChild(b);
    });
    if (lista.length > 3) {
      var t = btn(S.todos[campo] ? 'Ver menos' : 'Ver ' + todas + ' (' + num(lista.length) + ')', 'lk', function () { S.todos[campo] = !S.todos[campo]; pintarPainel(); focar('[data-todos="' + campo + '"]'); });
      t.dataset.todos = campo; t.setAttribute('aria-expanded', S.todos[campo] ? 'true' : 'false'); c.appendChild(t);
    }
    return c;
  }
  function pintarPainel() {
    var r = S.resumo || {}; N.painel.classList.remove('esq');
    var mais = el('button', 'int-maisres', 'Por estado e por origem'); mais.type = 'button'; mais.setAttribute('aria-expanded', N.painel.classList.contains('aberto') ? 'true' : 'false'); mais.appendChild(icone(IC.seta));
    mais.addEventListener('click', function () { mais.setAttribute('aria-expanded', N.painel.classList.toggle('aberto') ? 'true' : 'false'); });
    N.painel.replaceChildren(numeros([['Total', r.total], ['Com documentos', r.com_documentos], ['Novos em 7 dias', r.novos_7d], ['Novos em 30 dias', r.novos_30d]]),
      add(el('div', 'int-ress'), resumoLista('Por estado', 'uf', r.por_uf, 'todos'), resumoLista('Por origem', 'origem', r.por_origem, 'todas')), mais);
  }

  // ── Lista ──────────────────────────────────────────────────────────────────
  function passa(i) {
    if (S.uf && chaveUf(i) !== S.uf) return false;
    if (S.origem && chaveOrigem(i) !== S.origem) return false;
    var b = norm(S.busca); if (!b) return true;
    if (norm([i.empresa, i.cidade, i.uf, i.responsavel].join(' ')).indexOf(b) >= 0) return true;
    // CNPJ: com ou sem pontuação, mas só quando a busca é só número e pontuação.
    var d = b.replace(/[.\-/\s]/g, ''); return /^\d{3,}$/.test(d) && digitos(i.cnpj).indexOf(d) >= 0;
  }
  function pintarLista() {
    if (!S.itens) return;
    var filtrados = S.itens.filter(passa);
    var por = { completo: filtrados.filter(function (i) { return i.completo; }), incompleto: filtrados.filter(function (i) { return !i.completo; }) };
    Object.keys(N.aba).forEach(function (k) {
      var on = S.aba === k; N.aba[k].ct.textContent = num(por[k].length); N.aba[k].b.setAttribute('aria-selected', on ? 'true' : 'false'); N.aba[k].b.tabIndex = on ? 0 : -1;
    });
    N.lista.setAttribute('aria-labelledby', 'int-aba-' + S.aba);
    N.legenda.textContent = S.aba === 'completo' ? 'Completo: perfil preenchido no Portal do Parceiro. Os documentos contam à parte.' : 'Incompleto: só respondeu o quiz ou não terminou o perfil no Portal do Parceiro.';
    var lista = por[S.aba]; var filtrando = !!(S.busca.trim() || S.uf || S.origem);
    N.achou.textContent = filtrando && lista.length ? (lista.length === 1 ? '1 encontrado' : num(lista.length) + ' encontrados') : '';
    if (!lista.length) {
      var outra = S.aba === 'completo' ? 'incompleto' : 'completo';
      N.lista.replaceChildren(filtrando
        ? vazio('Nada encontrado nesta lista', por[outra].length ? 'Há ' + num(por[outra].length) + ' em Cadastro ' + outra + ' com este filtro.' : 'Nenhum integrador combina com a busca e os filtros.', btn('Limpar filtros', '', limpar))
        : vazio(S.aba === 'completo' ? 'Nenhum cadastro completo ainda' : 'Nenhum cadastro incompleto', S.aba === 'completo' ? 'A empresa entra aqui quando termina o perfil no portal.' : 'Todas as empresas já terminaram o perfil no portal.'));
      return;
    }
    var t = el('table', 'int-tab'); var tr = el('tr');
    [['Empresa'], ['Responsável', 'c-resp'], ['CNPJ', 'c-cnpj'], S.aba === 'completo' ? ['Cadastro', 'c-cad'] : ['Falta', 'c-cad c-falta'], ['Veio de', 'c-veio'], ['Documentos', 'c-docs'], ['Entrou em', 'c-data']].forEach(function (c) { var th = el('th', c[1], c[0]); th.scope = 'col'; tr.appendChild(th); });
    tr.appendChild(add(el('th', 'c-seta'), el('span', 'int-vh', 'Abrir')));
    var tb = el('tbody'); add(t, add(el('thead'), tr), tb);
    lista.slice(0, S.mostra).forEach(function (i) { tb.appendChild(linha(i)); });
    N.lista.replaceChildren(add(el('div', 'int-cartao'), t));
    var faltam = lista.length - S.mostra;
    if (faltam > 0) {
      var b = btn('Mostrar mais ' + Math.min(faltam, POR_VEZ) + ' de ' + num(faltam), '', function () {
        var de = S.mostra; S.mostra += POR_VEZ; lista.slice(de, S.mostra).forEach(function (i) { tb.appendChild(linha(i)); });
        var resta = lista.length - S.mostra;
        if (resta > 0) b.textContent = 'Mostrar mais ' + Math.min(resta, POR_VEZ) + ' de ' + num(resta); else b.parentNode.remove();
        var foco = tb.rows[de] && tb.rows[de].querySelector('.int-nome'); if (foco) foco.focus({ preventScroll: true });
      });
      N.lista.appendChild(add(el('div', 'int-mais'), b));
    }
  }
  function limpar() { S.busca = ''; S.uf = ''; S.origem = ''; N.busca.value = ''; N.uf.value = ''; N.origem.value = ''; S.mostra = POR_VEZ; pintarPainel(); pintarLista(); N.busca.focus(); }
  function linha(i) {
    var tr = el('tr');
    var nome = el('button', 'int-nome', nomeDe(i)); nome.type = 'button'; nome.setAttribute('aria-haspopup', 'dialog');
    // A linha inteira abre o quadro; quem está selecionando um texto não abre sem querer.
    tr.addEventListener('click', function () { if (String(window.getSelection && window.getSelection()).trim()) return; abrirQuadro(i, nome); });
    var emp = add(el('td', 'c-emp'), nome, lugar(i) ? el('span', 'int-sub', lugar(i)) : null);
    var cn = el('td', 'c-cnpj'); var sit = da(SITUACAO_CNPJ, i.cnpj_situacao);
    var rep = (i.mesmo_cnpj_ids || []).length > 0;
    if (i.cnpj) add(cn, document.createTextNode(cnpj(i.cnpj)), sit || rep ? add(el('span', 'int-cn2'), sit ? el('span', 'int-sub' + (sit[1] ? ' ' + sit[1] : ''), sit[0] === 'CNPJ ativo' ? 'Ativo' : sit[0]) : null, rep ? etq('CNPJ repetido', 'av') : null) : null); else cn.appendChild(el('span', 'int-nada', 'Sem CNPJ'));
    var de = veioDe(i);
    var cad = i.completo ? add(el('td', 'c-cad'), el('span', 'int-tp', da(FONTES, i.fonte) || ''), de ? el('span', 'int-mob', ' · ' + de) : null)
      : add(el('td', 'c-cad c-falta'), rotFalta(i, 'int-mob'), el('span', null, falta(i)), de ? el('span', 'int-mob int-de', 'Veio de: ' + de) : null);
    var veio = add(el('td', 'c-veio'), de ? document.createTextNode(de) : el('span', 'int-nada', 'Sem origem'));
    var seta = add(el('td', 'c-seta'), icone(IC.abre));
    var docs = el('td', 'c-docs'); docs.dataset.un = i.docs_total === 1 ? ' documento' : ' documentos'; if (!i.docs_total) docs.classList.add('int-nada');
    if (i.docs_total === null || i.docs_total === undefined) { docs.dataset.un = ''; docs.appendChild(el('span', null, 'Sem contagem')); } else docs.appendChild(el('span', null, num(i.docs_total)));
    return add(tr, emp, el('td', 'c-resp', texto(i.responsavel)), cn, cad, veio, docs, el('td', 'c-data', data(i.criado_em)), seta);
  }

  // ── O quadro de uma empresa ────────────────────────────────────────────────
  function focaveis(no) { return Array.prototype.filter.call(no.querySelectorAll('a[href],button:not(:disabled),input:not([type=file]),select'), function (x) { return x.getClientRects().length > 0; }); }
  function abrirQuadro(i, volta) {
    fecharQuadro(true);
    var fundo = el('div', 'int-fundo'); var dlg = el('div', 'int-dlg');
    dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); dlg.setAttribute('aria-labelledby', 'int-q-nome'); dlg.tabIndex = -1;
    var corpo = el('div', 'int-corpo-q');
    var atalho = el('button', 'int-atalho'); atalho.type = 'button';
    var docs = secDocumentos(i, function (n) { atalho.replaceChildren(el('span', null, 'Ver documentos' + (n === null ? '' : ' (' + num(n) + ')')), icone(IC.seta)); });
    atalho.addEventListener('click', function () { var t = docs.querySelector('h3'); docs.parentNode.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); t.tabIndex = -1; t.focus({ preventScroll: true }); });
    var lado = function (cls) { var d = el('div', 'int-lado ' + cls); for (var k = 1; k < arguments.length; k++) add(d, arguments[k]); return d.firstChild ? d : null; };
    add(dlg, cabecalho(i, docs ? atalho : null), add(corpo, add(el('div', 'int-grade'), topo(i), lado('int-l-emp', secEmpresa(i)), lado('int-l-doc', docs), lado('int-l-per', secPerfil(i), secQuizCnpj(i)))));
    fundo.appendChild(dlg);
    var apertou = null;
    fundo.addEventListener('mousedown', function (ev) { apertou = ev.target; });
    fundo.addEventListener('click', function (ev) { if (ev.target === fundo && apertou === fundo) fecharQuadro(); });
    Q = { item: i, no: fundo, volta: volta, rolagem: document.documentElement.style.overflow };
    document.documentElement.style.overflow = 'hidden';
    document.addEventListener('keydown', teclas, true);
    document.body.appendChild(fundo);
    dlg.focus({ preventScroll: true });
  }
  function teclas(ev) {
    if (!Q) return;
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); var ab = Q.no.querySelector('[data-cancelar]'); if (ab) ab.click(); else fecharQuadro(); return; }
    if (ev.key !== 'Tab') return;
    var f = focaveis(Q.no); if (!f.length) return;
    var a = document.activeElement; var fora = !Q.no.contains(a) || a === Q.no.firstChild;
    if (ev.shiftKey ? (fora || a === f[0]) : (!Q.no.contains(a) || a === f[f.length - 1])) { ev.preventDefault(); (ev.shiftKey ? f[f.length - 1] : f[0]).focus(); }
  }
  function fecharQuadro(calado) {
    if (!Q) return;
    var q = Q; Q = null;
    document.removeEventListener('keydown', teclas, true);
    document.documentElement.style.overflow = q.rolagem || '';
    q.no.remove();
    if (calado) return;
    if (q.volta && q.volta.isConnected) q.volta.focus({ preventScroll: true });
    if (S.mudou) { S.mudou = false; carregar(); }   // anexou ou apagou: a contagem da lista e do painel é relida
  }
  /** O que a equipe olha primeiro: em que pé está a conversa e o que já foi anotado. */
  function topo(i) {
    var campos = [['Situação', da(STATUS, i.status) || frase(i.status), ''], ['Notas da equipe', texto(i.portal && i.portal.notas_equipe), 'int-nt']].filter(function (c) { return c[1]; });
    if (!campos.length) return null;
    var dl = el('dl', 'int-topo'); campos.forEach(function (c) { dl.appendChild(add(el('div', c[2]), el('dt', null, c[0]), el('dd', null, c[1]))); });
    return dl;
  }
  function cabecalho(i, atalho) {
    var c = el('div', 'int-cab'); var h = el('h2', null, nomeDe(i)); h.id = 'int-q-nome';
    var l1 = add(el('div', 'int-cab-l'), i.completo ? etq('Cadastro completo', 'ok') : etq('Cadastro incompleto', 'av'), i.completo ? null : add(el('span', 'int-mo'), rotFalta(i), document.createTextNode(falta(i))), lugar(i) ? el('span', null, lugar(i)) : null);
    if (i.parceiro_id) l1.appendChild(el('span', null, 'Cadastro: ' + (da(FONTES, i.fonte) || '')));   // no só quiz, o que falta já diz
    var de = [veioDe(i), interesseDoSite(i) ? '' : texto(i.origem && i.origem.utm_content)].filter(Boolean).join(' · '); if (de) l1.appendChild(el('span', null, 'Veio de: ' + de));
    add(l1, atalho);
    var x = el('button', 'int-fechar'); x.type = 'button'; x.setAttribute('aria-label', 'Fechar'); x.appendChild(icone(IC.fechar)); x.addEventListener('click', function () { fecharQuadro(); });
    add(c, add(el('div', 'int-cab-t'), h, l1), x);
    // O logo (até 600 KB) só é pedido aqui, e só para quem tem.
    if (i.parceiro_id && i.portal && i.portal.tem_logo) {
      api(ROTA + '?arquivos=' + encodeURIComponent(i.parceiro_id)).then(function (r) {
        var a = deuCerto(r) && Array.isArray(r.json.arquivos) ? r.json.arquivos.filter(function (y) { return y && y.tipo === 'logo' && /^data:image\//.test(String(y.url)); })[0] : null;
        if (!a || !Q || Q.item !== i) return;
        var im = el('img', 'int-logo'); im.alt = 'Logo de ' + nomeDe(i); im.width = 64; im.height = 64; im.onerror = function () { im.remove(); }; im.src = a.url; c.insertBefore(im, c.firstChild);
      });
    }
    return c;
  }
  /** Uma seção com os campos que têm dado: [rótulo, valor, ação, o que o quiz disse de diferente]. Sem nenhum, a seção não existe. */
  function secao(titulo, campos) {
    campos = campos.filter(function (c) { return c && (c[1] || c[3]); });
    if (!campos.length) return null;
    var dl = el('dl', 'int-fi');
    campos.forEach(function (c) {
      var dd = el('dd', c[2] ? 'ac' : null, c[1]); if (c[2]) dd.appendChild(c[2]); if (c[3]) dd.appendChild(el('small', null, 'No quiz: ' + c[3]));
      dl.appendChild(add(el('div'), el('dt', null, c[0]), dd));
    });
    return add(el('section', 'int-sec'), el('h3', null, titulo), dl);
  }
  function copiar(valor, oque) {
    var b = btn('Copiar', 'lk', function () {
      var certo = function (t) { b.textContent = t; clearTimeout(b._t); b._t = setTimeout(function () { b.textContent = 'Copiar'; }, 1800); };
      try { navigator.clipboard.writeText(valor).then(function () { certo('Copiado'); }, function () { certo('Não copiou'); }); } catch (e) { certo('Não copiou'); }
    });
    b.setAttribute('aria-live', 'polite'); b.title = 'Copiar ' + oque; return b;
  }
  /** Copiar e o link do WhatsApp (que a pessoa abre) de um telefone. */
  function acoesFone(valor, oque) {
    var tel = semPais(valor); if (!tel) return null;
    var w = tel.length >= 10 && tel.length <= 11 ? link('Abrir no WhatsApp', 'https://wa.me/55' + tel, 'int-btn lk wa') : null;
    if (w && oque !== 'telefone') w.setAttribute('aria-label', 'Abrir no WhatsApp o ' + oque);
    return add(el('div', 'int-ac'), copiar(fone(valor), oque), w);
  }
  /** Só quiz, com o mesmo CNPJ em outro cadastro: não são juntados (o documento é de cada um), só um leva ao outro. */
  function avisoMesmoCnpj(i) {
    var ids = Array.isArray(i.mesmo_cnpj_ids) ? i.mesmo_cnpj_ids.map(String) : []; if (!ids.length) return null;
    var p = el('div', 'int-aviso', 'Há outro cadastro do quiz com este CNPJ.'); var bs = el('div');
    ids.forEach(function (id) {
      var o = (S.itens || []).filter(function (x) { return !x.parceiro_id && String(x.lead_id) === id; })[0]; if (!o) return;   // passou do limite da lista
      bs.appendChild(btn('Abrir ' + [texto(o.responsavel) || nomeDe(o), data(o.criado_em)].filter(Boolean).join(', '), 'mi', function () { abrirQuadro(o, Q && Q.volta); }));
    });
    return add(p, bs);
  }
  /** O quiz que é da mesma pessoa. Ligado só pelo CNPJ não prova quem digitou: fica no grupo à parte (secQuizCnpj). */
  function quizDaEmpresa(i) { return i.juncao === 'cnpj' ? null : i.quiz; }
  /** As datas que existem, da mais antiga para a mais nova, numa linha só. */
  function linhaDatas(i) {
    var p = i.portal || {};
    return [['Entrou em ', i.criado_em], ['Perfil completo em ', i.perfil_completo_em], ['Termo aceito em ', p.termo_aceito_em], ['Primeira proposta em ', p.primeira_proposta_em], ['Pediu conversa em ', p.conversa_pedida_em],
      ['Conversa feita em ', p.conversa_feita_em], ['Virou Partner em ', p.partner_em], ['Montagem aprovada em ', p.montagem_aprovada_em]]
      .filter(function (d) { return data(d[1]); }).sort(function (a, b) { return Date.parse(a[1]) - Date.parse(b[1]); }).map(function (d) { return (d[0] + data(d[1])).replace(/ /g, '\u00a0'); }).join(' · ');   // a quebra de linha cai entre as datas, nunca dentro de uma
  }
  function secEmpresa(i) {
    var q = quizDaEmpresa(i) || {}; var sit = da(SITUACAO_CNPJ, i.cnpj_situacao); var acC = null; var acE = null;
    // O valor do quiz só entra quando é diferente do que está em cima.
    var outro = function (valor, igual, mostra) { return texto(valor) && !igual ? mostra || texto(valor) : ''; };
    if (i.cnpj) acC = add(document.createDocumentFragment(), add(el('div', 'int-ac'), copiar(cnpj(i.cnpj), 'CNPJ')), sit ? etq(sit[0] === 'CNPJ ativo' ? 'Ativo' : sit[0], sit[1]) : null);
    var email = i.portal ? texto(i.portal.email) : ''; if (email) acE = add(el('div', 'int-ac'), copiar(email, 'e-mail'));
    var s = secao('Empresa', [
      ['Nome da empresa', '', null, i.empresa ? outro(q.empresa, soLetras(q.empresa) === soLetras(i.empresa)) : ''],
      ['CNPJ', cnpj(i.cnpj), acC, outro(digitos(q.cnpj), digitos(q.cnpj) === digitos(i.cnpj), cnpj(q.cnpj))],
      ['Responsável', texto(i.responsavel), null, outro(q.nome, soLetras(q.nome) === soLetras(i.responsavel))],
      ['Telefone', fone(i.telefone), acoesFone(i.telefone, 'telefone'), outro(q.telefone, semPais(q.telefone) === semPais(i.telefone), fone(q.telefone))],
      ['E-mail', email, acE],
      ['Cidade', '', null, outro(q.cidade, soLetras(q.cidade) === soLetras(i.cidade) || soLetras(q.cidade) === soLetras(texto(i.cidade) + texto(i.uf)))],
      ['Interesse informado no site', interesseDoSite(i)]
    ]) || add(el('section', 'int-sec'), el('h3', null, 'Empresa'), el('div'));
    var rep = avisoMesmoCnpj(i); if (rep) s.insertBefore(rep, s.lastChild);
    var datas = linhaDatas(i); if (datas) s.appendChild(el('p', 'int-datas', datas));
    var busca = [texto(i.empresa) || texto(i.responsavel), texto(i.cidade), texto(i.uf)].filter(Boolean).join(' ');
    if (texto(i.empresa) || texto(i.responsavel)) { var g = link('Pesquisar no Google', 'https://www.google.com/search?q=' + encodeURIComponent(busca)); g.style.marginTop = '12px'; s.appendChild(g); }
    return s;
  }
  /** O que o quiz responde além das perguntas que a tela conhece. */
  function respostasExtras(q) {
    var conhecidas = PERGUNTAS.reduce(function (m, p) { m[p[0]] = 1; return m; }, {});
    return Object.keys(q).filter(function (k) { return !da(conhecidas, k) && !da(DO_FORMULARIO, k) && (typeof q[k] === 'string' || typeof q[k] === 'number'); }).map(function (k) { return [frase(k), texto(q[k])]; });
  }
  /** Quantos são (portal) e como é a equipe (quiz), na mesma linha. Só vira "No quiz" a resposta que não combina com o número. */
  function campoEquipe(n, doQuiz) {
    doQuiz = texto(doQuiz); if (!(n > 0)) return ['Equipe', doQuiz];
    var eq = norm(doQuiz); var como = /sozinho/.test(eq) ? (n === 1 ? 'trabalha sozinho' : '') : /propria/.test(eq) ? (n > 1 ? 'equipe própria' : '') : /^terceiriz/.test(eq) ? 'terceiriza a instalação' : /^so vend/.test(eq) ? 'só vende, não instala' : '';
    return ['Equipe', num(n) + (n === 1 ? ' pessoa' : ' pessoas') + (como ? ', ' + como : ''), null, como ? '' : doQuiz];
  }
  /** Um perfil só. O portal vale; o quiz completa o que o portal não tem e só aparece ao lado dele quando diz outra coisa. */
  function secPerfil(i) {
    var p = i.portal || {}; var q = quizDaEmpresa(i) || {};
    var campo = function (rot, doPortal, doQuiz, combina) { doQuiz = texto(doQuiz); return doPortal ? [rot, doPortal, null, combina ? '' : doQuiz] : [rot, doQuiz]; };
    var papel = [p.papel_revenda ? 'Revenda' : '', p.papel_montagem ? 'Montagem e engenharia' : ''].filter(Boolean).join('\n');
    var quer = norm(q.interesse); var vende = /^(vender|as duas)/.test(quer); var executa = /^(executar|as duas)/.test(quer);
    var caps = CAPACIDADES.filter(function (c) { return p[c[0]] === true; }).map(function (c) { return c[1]; }).join('\n');
    var nunca = /^nunca/.test(norm(q.experiencia)); var canal = texto(p.origem);
    return secao('Perfil', [
      ['O que faz hoje', texto(q.atuacao)],
      campo('Como quer trabalhar', papel, q.interesse, vende === !!p.papel_revenda && executa === !!p.papel_montagem),
      ['O que executa', caps],
      campo('Carregadores que já instalou', p.cap_ja_instala === true && (nunca || !texto(q.experiencia)) ? 'Já instala' : '', q.experiencia),
      campoEquipe(Number(p.equipe_tamanho) || 0, q.equipe),
      ['Raio de atendimento', Number(p.raio_km) > 0 ? num(p.raio_km) + ' km' : ''],
      ['Carregadores comprados', Number(p.carregadores_comprados) > 0 ? num(p.carregadores_comprados) : ''],
      ['Entrou no portal por', canal && canal !== 'portal' && canal !== chaveOrigem(i) ? rotOrigem(canal) : ''],
      ['Observação', texto(q.obs)]
    ].concat(respostasExtras(q)));
  }
  /** Ligado só pelo CNPJ: tudo que o quiz disse, à parte e com o aviso. Nada some por ser igual ao de cima. */
  function secQuizCnpj(i) {
    var q = i.quiz; if (!q || i.juncao !== 'cnpj') return null;
    var s = secao('Informado no quiz (ligado pelo CNPJ)', [['Nome', texto(q.nome)], ['Telefone', fone(q.telefone), acoesFone(q.telefone, 'telefone do quiz')], ['Empresa', texto(q.empresa)], ['Cidade', texto(q.cidade)]]
      .concat(PERGUNTAS.map(function (p) { return [p[1], texto(q[p[0]])]; }), respostasExtras(q), [['Respondeu em', data(q.criado_em)]]));
    if (s) s.insertBefore(el('p', 'int-aviso', 'Confirme com a empresa antes de usar estes dados.'), s.lastChild);
    return s;
  }

  // ── Documentos ─────────────────────────────────────────────────────────────
  // No portal, os documentos moram na linha `parceiro` (código = parceiro_id). Só no quiz, na linha `integrador` (código = lead_id).
  // Quem está nos dois anexa sempre na do portal. O que já estava na linha do quiz (docs_lead) entra no mesmo tipo, com etiqueta.
  function enderecosDocs(i) {
    if (!i.parceiro_id) return { principal: i.lead_id ? { linha: 'integrador', codigo: String(i.lead_id) } : null, doQuiz: [] };
    // Sem contagem (docs_total null) não se sabe quem tem documento: procura em todos os cadastros ligados.
    var semConta = i.docs_total === null || i.docs_total === undefined;
    var leads = semConta ? [i.lead_id].concat(i.outros_lead_ids || []).filter(Boolean) : (i.docs_lead || []).filter(function (d) { return d && d.lead_id && d.total > 0; }).map(function (d) { return d.lead_id; });
    return { principal: { linha: 'parceiro', codigo: String(i.parceiro_id) }, doQuiz: leads.map(function (c) { return { linha: 'integrador', codigo: String(c) }; }) };
  }
  /** `aoContar` recebe quantos arquivos há (null = não se sabe): primeiro o da lista, depois o que foi lido. */
  function secDocumentos(i, aoContar) {
    var e = enderecosDocs(i); if (!e.principal) return null;
    var h = el('h3', null, 'Documentos'); var w = el('div');
    var conta = function (n) { h.replaceChildren(document.createTextNode('Documentos'), el('small', null, n === null ? '' : ' · ' + rotArquivos(n))); if (aoContar) aoContar(n); };
    conta(typeof i.docs_total === 'number' ? i.docs_total : null);
    var s = add(el('section', 'int-sec'), h, w); blocoDocs(w, e, conta);
    return s;
  }
  /** Uma lista por tipo, juntando os endereços da empresa. Cada arquivo guarda o seu (`f`): abrir e excluir vão por ele; anexar, sempre pelo principal. */
  function blocoDocs(alvo, e, aoContar) {
    // `id` e `cfg.linha` são o que vdcEnviar usa para montar a rota do envio.
    var st = { id: e.principal.codigo, cfg: { linha: e.principal.linha }, sub: {}, slots: [], arquivos: [], t: 0, ocupado: {}, aviso: {}, pede: null, foco: null };
    var fontes = [e.principal].concat(e.doQuiz).map(function (d, k) { return { rota: '/gerador/clientes/' + d.linha + '/' + encodeURIComponent(d.codigo) + '/docs', antes: k > 0, slots: null, arquivos: [], pode: false, nomesFora: false, erro: '', negado: false }; });
    var casa = fontes[0];
    function lerUma(f) {
      return api(f.rota).then(function (r) {
        if (deuCerto(r) && Array.isArray(r.json.slots)) {
          f.slots = r.json.slots; f.pode = r.json.pode_remover === true; f.nomesFora = r.json.rotulos_indisponivel === true; f.erro = ''; f.negado = false;
          f.arquivos = (r.json.arquivos || []).filter(function (a) { return a && a.id != null && typeof a.slot === 'string'; }).map(function (a) { return { id: a.id, slot: a.slot, mime: a.mime, rotulo: a.rotulo, em: a.em, url: a.url, f: f }; });
        } else { f.erro = erroDoArquivo(r, 'Não consegui abrir os documentos agora.'); f.negado = r.status === 401 || r.status === 403; }
      });
    }
    function ler() {
      return Promise.all(fontes.map(lerUma)).then(function () {
        st.t = Date.now(); st.arquivos = fontes.reduce(function (l, f) { return l.concat(f.arquivos); }, []);
        // Os tipos são os do quadro; um tipo que só o endereço antigo conhece entra se tiver arquivo.
        st.slots = (casa.slots || []).slice();
        fontes.slice(1).forEach(function (f) { (f.slots || []).forEach(function (s) { if (!st.slots.some(function (x) { return x.chave === s.chave; }) && f.arquivos.some(function (a) { return a.slot === s.chave; })) st.slots.push(s); }); });
        if (casa.slots && !fontes.some(function (f) { return f.erro; })) aoContar(st.arquivos.length);
      });
    }
    function falhou(txt, negado) {
      var p = el('p', 'int-msg er', txt); p.setAttribute('role', 'alert'); if (negado) return [p];   // sem acesso: tentar de novo não muda nada
      var b = btn('Tentar de novo', 'mi', function () { alvo.replaceChildren(el('p', 'int-msg', 'Carregando…')); ler().then(pinta); }); b.style.marginTop = '8px'; return [p, b];
    }
    function pinta() {
      // Quem está na pergunta (renomeando ou confirmando) continua nela depois de redesenhar, com o cursor no lugar.
      var antes = st.foco; var nela = !!antes && document.activeElement === antes; var cursor = nela ? antes.selectionStart : null; st.foco = null;
      if (!casa.slots) { alvo.className = ''; alvo.replaceChildren.apply(alvo, falhou(casa.erro, casa.negado)); return; }
      alvo.className = 'int-docs';
      var ruim = fontes.filter(function (f) { return f.erro; })[0];
      alvo.replaceChildren.apply(alvo, st.slots.map(tipo).concat(!ruim ? [] : falhou(ruim.slots ? 'Não consegui atualizar a lista de documentos.' : 'Não consegui abrir os arquivos anexados antes do portal.', ruim.negado)));
      if (nela && st.foco) { st.foco.focus({ preventScroll: true }); if (typeof cursor === 'number') st.foco.setSelectionRange(cursor, cursor); }
    }
    function tipo(s) {
      var meus = st.arquivos.filter(function (a) { return a.slot === s.chave; }).sort(function (a, b) { return texto(b.em).localeCompare(texto(a.em)); });
      if (s.chave === 'fotos_obras') meus.reverse();
      var bloco = el('div', 'int-doc'); bloco.dataset.slot = s.chave; var topo = add(el('div', 'int-doc-l'), el('span', null, s.rotulo || frase(s.chave)));
      // Só dá para trocar o arquivo que está no endereço do quadro.
      var trocar = s.varios ? null : meus.filter(function (a) { return !a.f.antes; })[0] || null; var b = btn(trocar ? 'Trocar' : 'Anexar', 'mi', function () { escolher(s, trocar); });
      b.setAttribute('aria-label', (trocar ? 'Trocar: ' : 'Anexar: ') + (s.rotulo || s.chave)); b.disabled = !!st.ocupado[s.chave]; topo.appendChild(b);
      bloco.appendChild(topo);
      // Fotos de obras: da mais antiga para a mais nova, para a Foto 1 continuar a mesma quando entra outra.
      var foto = 0;
      meus.forEach(function (a) { bloco.appendChild(arquivo(s, a, s.chave === 'fotos_obras' && !texto(a.rotulo) && /^image\//.test(texto(a.mime)) ? 'Foto ' + (++foto) : '')); });
      var av = st.ocupado[s.chave] || st.aviso[s.chave];
      if (av) { var m = el('p', 'int-msg' + (st.ocupado[s.chave] ? '' : ' er'), av); m.setAttribute('role', st.ocupado[s.chave] ? 'status' : 'alert'); bloco.appendChild(m); }
      return bloco;
    }
    function arquivo(s, a, semNome) {
      var img = /^image\//.test(texto(a.mime)); var url = /^https:\/\//.test(texto(a.url)) ? a.url : ''; var r = el('div', 'int-arq');
      var mini; if (img && url) { mini = el('img', 'int-mini'); mini.alt = ''; mini.width = 40; mini.height = 40; mini.loading = 'lazy'; mini.decoding = 'async'; mini.src = url; } else { mini = el('span', 'int-mini'); mini.appendChild(icone(IC.pdf)); }
      var tipoTx = img ? 'Imagem' : 'PDF'; var nome = texto(a.rotulo);
      var quando = [semNome || tipoTx, data(a.em)].filter(Boolean).join(' · '); var t = add(el('div', 'int-arq-t', nome || quando), nome ? el('small', null, quando) : null, a.f.antes ? etq('anexado antes do portal') : null);
      var ac = el('div', 'int-arq-ac'); var alvoTx = (nome || quando) + ', de ' + (s.rotulo || s.chave);
      if (url) { var ab = link('Abrir', url, 'int-btn lk'); ab.setAttribute('aria-label', 'Abrir ' + alvoTx); ab.addEventListener('click', function (ev) { if (Date.now() - st.t > URL_VALE) { ev.preventDefault(); abrirDeNovo(a, s); } }); ac.appendChild(ab); }
      if (a.f.pode && s.varios && !a.f.nomesFora && !a.f.antes) { var rn = btn('Renomear', 'lk di', function () { pedir({ id: a.id, f: a.f, tipo: 'nome' }); }); rn.setAttribute('aria-label', 'Renomear ' + alvoTx); ac.appendChild(rn); }
      if (a.f.pode) { var ex = btn('Excluir', 'lk di', function () { pedir({ id: a.id, f: a.f, tipo: 'excluir' }); }); ex.setAttribute('aria-label', 'Excluir ' + alvoTx); ac.appendChild(ex); }
      add(r, mini, t, ac);
      if (st.pede && st.pede.id === a.id && st.pede.f === a.f) r.appendChild(pergunta(s, a));
      return r;
    }
    // Na confirmação de excluir o foco nasce no Cancelar; Enter segurado não aciona nada (keydown do `alvo`, no fim).
    function pedir(p) { st.pede = p; pinta(); if (st.foco) st.foco.focus(); }
    function desiste(s) { st.pede = null; pinta(); focar(s); }
    function focar(s) { if (st.pede) return; var b = alvo.querySelector('[data-slot="' + CSS.escape(s.chave) + '"] :is(button,a)'); if (b && Q) b.focus({ preventScroll: true }); }
    function pergunta(s, a) {
      var pede = st.pede; var nomear = pede.tipo === 'nome'; var f = el('form', 'int-pergunta'); f.noValidate = true; var campo = null;
      if (nomear) { campo = el('input', 'int-in'); campo.type = 'text'; campo.name = 'nome-arquivo'; campo.maxLength = NOME_MAX; campo.autocomplete = 'off'; campo.value = pede.valor === undefined ? texto(a.rotulo) : pede.valor; campo.addEventListener('input', function () { pede.valor = campo.value; }); campo.setAttribute('aria-label', 'Nome do arquivo'); f.appendChild(campo); }
      else f.appendChild(el('span', null, 'Excluir este arquivo? Não dá para desfazer.'));
      var ok = btn(nomear ? 'Salvar nome' : 'Excluir', 'mi' + (nomear ? '' : ' pe')); ok.type = 'submit'; var nao = btn('Cancelar', 'mi', function () { desiste(s); }); nao.dataset.cancelar = '1'; st.foco = campo || nao;
      add(f, ok, nao);
      f.addEventListener('submit', function (ev) {
        ev.preventDefault(); if (ok.disabled) return; ok.disabled = true; nao.disabled = true; ok.textContent = nomear ? 'Salvando…' : 'Excluindo…'; delete st.aviso[s.chave];
        api(a.f.rota + '/' + encodeURIComponent(String(a.id)), nomear ? 'PATCH' : 'DELETE', nomear ? { rotulo: campo.value.trim() } : undefined).then(function (r) {
          if (st.pede === pede) st.pede = null;
          if (!deuCerto(r)) { st.aviso[s.chave] = erroDoArquivo(r, nomear ? 'Não consegui salvar o nome. Tente de novo.' : 'Não consegui excluir. Tente de novo.'); pinta(); focar(s); return; }
          if (!nomear) S.mudou = true;
          ler().then(function () { pinta(); focar(s); });
        });
      });
      return f;
    }
    /** O link assinado venceu: lê a lista de novo e abre o novo. A aba nasce no clique, senão o navegador bloqueia. */
    function abrirDeNovo(velho, s) {
      var w = window.open('about:blank', '_blank'); if (w) { try { w.opener = null; } catch (e) { /* segue */ } }
      ler().then(function () {
        var a = st.arquivos.filter(function (x) { return x.id === velho.id && x.f === velho.f; })[0]; pinta();
        if (w && a && /^https:\/\//.test(texto(a.url))) { w.location.replace(a.url); return; }
        if (w) w.close(); st.aviso[s.chave] = 'Não consegui abrir o arquivo. Tente de novo.'; pinta();
      });
    }
    function escolher(s, trocar) {
      var inp = el('input'); inp.type = 'file'; inp.hidden = true; inp.multiple = !!s.varios && !trocar; inp.accept = s.aceita === 'imagem' ? 'image/*' : s.aceita === 'pdf' ? 'application/pdf' : 'image/*,application/pdf';
      inp.addEventListener('change', function () { var l = Array.prototype.slice.call(inp.files || []); inp.remove(); if (l.length) enviar(s, l, trocar); });
      inp.addEventListener('cancel', function () { inp.remove(); });
      alvo.parentNode.appendChild(inp); inp.click();
    }
    /** Um arquivo por vez, pelo mesmo caminho do quadro dos documentos (foto reduzida e sem localização, PDF como veio). */
    function enviar(s, lista, trocar) {
      if (typeof vdcPreparar !== 'function' || typeof vdcEnviar !== 'function') { st.aviso[s.chave] = 'Atualize a página para anexar.'; pinta(); return; }
      var falhas = []; var cheio = false; var info = { chave: s.chave, rot: s.rotulo, aceita: s.aceita === 'imagem' || s.aceita === 'pdf' ? s.aceita : 'ambos', varios: !!s.varios }; delete st.aviso[s.chave];
      var fila = lista.reduce(function (antes, f, k) {
        return antes.then(function () {
          if (cheio) { falhas.push(f.name + ': sem espaço neste item.'); return; }
          st.ocupado[s.chave] = lista.length > 1 ? 'Enviando ' + (k + 1) + ' de ' + lista.length + '…' : 'Enviando…'; pinta();
          return Promise.resolve().then(function () { return vdcPreparar(f, info); }).then(function (p) { return vdcEnviar(st, info, p, trocar ? trocar.id : undefined); }).then(function () { S.mudou = true; }, function (e) {
            if (e && e.semEspaco) cheio = true;
            falhas.push((lista.length > 1 ? f.name + ': ' : '') + ((e && e.msg) || 'Não consegui anexar. Tente de novo.'));
          });
        });
      }, Promise.resolve());
      fila.then(ler).then(function () {
        delete st.ocupado[s.chave]; if (falhas.length) st.aviso[s.chave] = falhas.join(' '); pinta(); focar(s);
        if (!Q && S.mudou) { S.mudou = false; carregar(); }   // o quadro foi fechado no meio do envio
      });
    }
    alvo.addEventListener('keydown', function (ev) { if (ev.repeat && ev.key === 'Enter') ev.preventDefault(); });
    alvo.appendChild(el('p', 'int-msg', 'Carregando…'));
    ler().then(pinta);
  }

  window.Integradores = { abrir: abrir };
})();
