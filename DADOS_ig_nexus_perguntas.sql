-- ─────────────────────────────────────────────────────────────────────────────
-- DADOS: NEXUS — pergunta na DM do comentário + respostas por assunto (rua, quando chega, técnica).
-- Projeto GERADOR (ancecdfqfwlaujknizof). Textos aprovados pelo dono em 05/12/2026
-- (estudio-video\projetos\instagram-mensagens\textos-nexus-perguntas-2026-12-05.md, versão 2 do fiscal).
-- Depende do código do PR #202 (coluna ignora_trava_card). Listas de palavras testadas nos 1.365 comentários
-- reais da NEXUS: rua 24, quando 20, técnica 15 (só formato de pergunta; afirmação de crítico fica de fora).
-- ─────────────────────────────────────────────────────────────────────────────
begin;

-- 1a e 1b: a DM do comentário termina com a pergunta (quem responde abre a janela e libera a sequência).
update ig_automations set dm_boas_vindas = 'Obrigado pelo comentário! Aqui é a NEXUS Importações' || chr(10) || 'É para você ou para revenda? Responda por aqui, é rapidinho.'
 where id = '390710c3-bb31-4269-8de8-756477c6040a';
update ig_automations set dm_boas_vindas = 'O preço depende da liberação 100% no Brasil.' || chr(10) || 'Hoje ele roda só em área particular fechada ao público. Para você ou revenda?'
 where id = '58fb1cfb-b13f-4b34-879b-97b8b6935ab0';

-- 1c e 1d: resposta à pergunta (mensagem inteira), só texto, sem card.
insert into ig_automations (criado_por, nome, ativo, conta_ig_id, gatilhos, match_tipo, palavras_chave, palavras_excluir, prioridade,
  respostas_publicas, dm_boas_vindas, intervalo_dm_horas, gate_off, lembrete_1h_off)
values
 ('nexus-perguntas-20261205', 'NEXUS | resposta "para mim" (texto)', true, '17841421838204105', '{"comment":false,"story":false,"dm":true}'::jsonb, 'palavra',
  array['=pra mim','=para mim','=pra mim mesmo','=para mim mesmo','=e pra mim','=e para mim','=uso proprio','=pra uso proprio','=para uso proprio','=uso pessoal','=pessoal','=particular','=uso particular','=pra minha familia','=para minha familia','=pra mim e minha familia','=para mim e minha familia','=pra mim usar','=pra usar'],
  array[]::text[], 21, array[]::text[],
  'Que bom! Toque no botão "Quero me cadastrar" da mensagem anterior e preencha o cadastro. Obrigado!', 24, true, true),
 ('nexus-perguntas-20261205', 'NEXUS | resposta "revenda" (texto)', true, '17841421838204105', '{"comment":false,"story":false,"dm":true}'::jsonb, 'palavra',
  array['=revenda','=pra revenda','=para revenda','=e pra revenda','=e para revenda','=revender','=pra revender','=para revender','=revendedor','=sou revendedor','=loja','=tenho loja','=lojista','=sou lojista','=frota','=pra frota','=para frota','=empresa','=pra empresa','=para empresa','=pra minha empresa','=para minha empresa','=distribuidor','=representante','=representacao'],
  array[]::text[], 22, array[]::text[],
  'Combinado, obrigado! Toque no botão "Quero me cadastrar" da mensagem anterior e preencha o cadastro.', 24, true, true);

-- 2a, 2b, 2c: comentário (resposta pública + card, prioridade 16-18) e DM (card, prioridade 26-28). Furam a trava de 72 h.
create temp table _k as select
 array['pode andar na rua','pode rodar na rua','pode andar em via publica','pode andar nas ruas','pode rodar nas ruas','vai poder andar','vai poder rodar','vai poder circular','pode circular','precisa de carteira','precisa de cnh','precisa cnh','precisa de habilitacao','precisa habilitacao','tem que ter cnh','tem que ter habilitacao','precisa emplacar','precisa de placa','vai ser emplacado','vai ter placa','tem placa','da pra emplacar','pode emplacar','e homologado','ja e homologado','esta homologado','ta homologado','ja foi homologado','e a homologacao','ja esta liberado','ja ta liberado','ja foi liberado','ja liberou','ta liberado','esta liberado','e legalizado','posso andar','posso rodar','da pra andar na rua','da pra rodar na rua','pode andar na cidade','pode rodar na cidade',
       'rua?','ruas?','via publica?','cnh?','habilitacao?','carteira?','placa?','emplacado?','emplacar?','emplacamento?','homologado?','homologacao?','documentado?','documentacao?','documento?','legalizado?','liberado?','detran?','transito?'] as rua,
 array['nao pode andar','nao pode rodar','nao pode circular','nao vai poder','nao vai rodar','nao vai andar'] as rua_excl,
 array['quando chega','quando vai chegar','quando chegam','quando lanca','quando vai lancar','quando comeca','quando vai comecar','quando vai vender','quando comeca a vender','quando vai estar disponivel','quando estara disponivel','quando fica disponivel','tem data','qual a data','alguma data','previsao','que dia','ja chegou','ja chegaram','ja esta vendendo','ja ta vendendo','ja vende','ja estao vendendo','ja esta a venda','ja ta a venda','pronta entrega','tem estoque','=quando'] as quando,
 array['qual a autonomia','qual autonomia','quantos km','quantos quilometros','quanto tempo carrega','quanto tempo pra carregar','quanto tempo para carregar','quanto tempo de carga','quanto tempo de recarga','qual a velocidade','qual velocidade','velocidade maxima','quanto corre','corre quanto','anda quanto','quantos lugares','quantas pessoas','cabe quantas','cabem quantas','quantas portas','tem garantia','qual a garantia','quantos anos de garantia','garantia de quanto','tem ar condicionado','sobe morro','sobe ladeira','qual a potencia','quanto dura a bateria','bateria dura quanto','a bateria dura','trocar a bateria','troca a bateria','troca de bateria','onde carrega','como carrega','carrega na tomada','carrega em tomada','tomada comum','tem manutencao','tem pecas','tem peca','tem assistencia',
       'autonomia?','bateria?','baterias?','velocidade?','garantia?','lugares?','portas?','potencia?','recarga?','carregador?','tomada?','manutencao?','pecas?','km/h?','kmh?','motor?'] as tec,
 array['nao quero','nao tenho interesse','sem interesse','nao me interessa','para de mandar','pare de mandar','nao mande','nao envie','descadastrar','cancelar','sorteio'] as excl;
-- "rua ?" com espaço antes da interrogação (comum no celular): cada termo com "?" ganha a variante com espaço.
update _k set rua = rua || array(select replace(x, '?', ' ?') from unnest(rua) x where x like '%?'),
              tec = tec || array(select replace(x, '?', ' ?') from unnest(tec) x where x like '%?');

insert into ig_automations (criado_por, nome, ativo, conta_ig_id, gatilhos, match_tipo, palavras_chave, palavras_excluir, prioridade,
  respostas_publicas, dm_boas_vindas, botao_rotulo, link_url, intervalo_dm_horas, ignora_trava_card, gate_off, lembrete_1h_off)
select v.* from _k, lateral (values
 ('nexus-perguntas-20261205', 'NEXUS | pergunta: rua (comentário)', true, '17841421838204105', '{"comment":true,"story":false,"dm":false}'::jsonb, 'palavra', _k.rua, _k.excl || _k.rua_excl, 16,
  array['Hoje ele roda só em área particular fechada ao público. Mandamos uma mensagem na sua DM.',
        'Aguardamos a liberação para rodar na rua. Hoje ele roda só em área particular fechada ao público. Mandamos uma DM.',
        'Hoje ele roda só em área particular fechada ao público. Mandamos uma mensagem na DM com o cadastro.',
        'Mandamos uma mensagem na sua DM sobre isso. Hoje ele roda só em área particular fechada ao público.'],
  'Estamos aguardando a liberação para rodar na rua.' || chr(10) || 'Hoje ele roda só em área particular fechada ao público. Para você ou revenda?',
  'Quero me cadastrar', 'https://solardoc.app/nexus/interesse', null::numeric, true, true, true),
 ('nexus-perguntas-20261205', 'NEXUS | pergunta: quando chega (comentário)', true, '17841421838204105', '{"comment":true,"story":false,"dm":false}'::jsonb, 'palavra', _k.quando, _k.excl, 17,
  array['Aguardamos a liberação para rodar na rua. Hoje ele roda só em área particular fechada ao público. Mandamos uma DM.',
        'Hoje ele roda só em área particular fechada ao público. Mandamos uma mensagem na DM com o cadastro.',
        'Mandamos uma mensagem na DM com o cadastro. Hoje ele roda só em área particular fechada ao público.'],
  'Estamos aguardando a liberação para rodar na rua. Cadastre pelo botão.' || chr(10) || 'Hoje ele roda só em área particular fechada ao público. Para você ou revenda?',
  'Quero me cadastrar', 'https://solardoc.app/nexus/interesse', null::numeric, true, true, true),
 ('nexus-perguntas-20261205', 'NEXUS | pergunta: técnica (comentário)', true, '17841421838204105', '{"comment":true,"story":false,"dm":false}'::jsonb, 'palavra', _k.tec, _k.excl, 18,
  array['Autonomia, bateria e lugares dependem do modelo. Mandamos uma mensagem na DM.',
        'Isso muda de acordo com o modelo e a versão. Mandamos uma mensagem na DM.',
        'Autonomia, bateria e lugares mudam conforme o modelo. Mandamos uma mensagem na DM.'],
  'Autonomia e lugares dependem do modelo e da versão.' || chr(10) || 'É para você ou para revenda? Responda por aqui.',
  'Quero me cadastrar', 'https://solardoc.app/nexus/interesse', null::numeric, true, true, true),
 ('nexus-perguntas-20261205', 'NEXUS | pergunta: rua (DM)', true, '17841421838204105', '{"comment":false,"story":false,"dm":true}'::jsonb, 'palavra', _k.rua, _k.excl || _k.rua_excl, 26,
  array[]::text[],
  'Boa pergunta! Estamos aguardando a liberação para rodar na rua.' || chr(10) || 'Hoje ele roda só em área particular fechada ao público. Cadastre pelo botão.',
  'Quero me cadastrar', 'https://solardoc.app/nexus/interesse', 24::numeric, true, true, true),
 ('nexus-perguntas-20261205', 'NEXUS | pergunta: quando chega (DM)', true, '17841421838204105', '{"comment":false,"story":false,"dm":true}'::jsonb, 'palavra', _k.quando, _k.excl, 27,
  array[]::text[],
  'Estamos aguardando a liberação para rodar na rua.' || chr(10) || 'Hoje ele roda só em área particular fechada ao público. Cadastre pelo botão.',
  'Quero me cadastrar', 'https://solardoc.app/nexus/interesse', 24::numeric, true, true, true),
 ('nexus-perguntas-20261205', 'NEXUS | pergunta: técnica (DM)', true, '17841421838204105', '{"comment":false,"story":false,"dm":true}'::jsonb, 'palavra', _k.tec, _k.excl, 28,
  array[]::text[],
  'Autonomia, bateria e lugares dependem do modelo e da versão.' || chr(10) || 'Bateria com garantia de 7 anos, segundo o fornecedor.',
  'Quero me cadastrar', 'https://solardoc.app/nexus/interesse', 24::numeric, true, true, true)
) as v(criado_por, nome, ativo, conta_ig_id, gatilhos, match_tipo, palavras_chave, palavras_excluir, prioridade,
       respostas_publicas, dm_boas_vindas, botao_rotulo, link_url, intervalo_dm_horas, ignora_trava_card, gate_off, lembrete_1h_off);

commit;

-- Conferência: select nome, match_tipo, prioridade, ignora_trava_card from ig_automations where conta_ig_id='17841421838204105' and ativo order by prioridade;

-- ═════════════════════════════════════════════════════════════════════════════
-- REVERTER:
-- delete from ig_automations where criado_por = 'nexus-perguntas-20261205';
-- update ig_automations set dm_boas_vindas = 'Obrigado pelo comentário! 👋 Aqui é a NEXUS Importações' || chr(10) || 'Cadastre pelo botão e a equipe entra em contato com prioridade.' where id = '390710c3-bb31-4269-8de8-756477c6040a';
-- update ig_automations set dm_boas_vindas = 'O preço depende da liberação 100% no Brasil.' || chr(10) || 'Cadastre-se e a equipe te liga quando tudo estiver liberado.' where id = '58fb1cfb-b13f-4b34-879b-97b8b6935ab0';
--   (atenção: o texto antigo do preço promete ligar "quando tudo estiver liberado", o que a regra da NEXUS proíbe)
-- ═════════════════════════════════════════════════════════════════════════════

-- 05/12/2026, logo depois: as 2 linhas de preço (nexus-preco-20261204) também furam a trava (pergunta de preço
-- depois do card genérico ficava muda). REVERTER: update ig_automations set ignora_trava_card = false where criado_por = 'nexus-preco-20261204';
-- update ig_automations set ignora_trava_card = true where criado_por = 'nexus-preco-20261204';
