-- ─────────────────────────────────────────────────────────────────────────────
-- DADOS: liga o fluxo novo do Instagram na conta PADRÃO (@irmaosnaobra__). Projeto GERADOR (ancecdfqfwlaujknizof).
-- NÃO RODADO por quem escreveu. Ordem: migrations (principal + Gerador) → deploy do código → ESTE arquivo
-- → DADOS_ig_config_io.sql (principal).
--
-- O que faz, em ordem:
--   1) backup completo de ig_automations em ig_automations_bkp_20261202 (com RLS ligada e sem policy: o anon não lê);
--   2) DESLIGA (ativo=false, sem apagar) toda linha atual da IO (conta_ig_id nulo), inclusive a rede de segurança;
--   3) cria 3 linhas novas (conta_ig_id nulo = conta padrão), ligadas entre si pelo id (CTE + returning):
--        toque   (prioridade 10) DM exata "quero o link": card "veio do comentário" + sequência 5 min e 30 min;
--        comentário (prioridade 20) interesse: 6 respostas públicas + DM de toque com quick reply "Quero o link";
--        DM direta  (prioridade 30) story+dm, interesse: card "mandou DM direto" + a mesma sequência.
--      Prioridade: MENOR número ganha (score = (1000 - prioridade) * 1000 + tamanho da palavra que casou).
--   4) a lista de palavras da IO é a do arquivo de textos MENOS as de assunto (solar, placa, carregador, conta de luz…:
--      a IA decide essas) MAIS as palavras do DIGITE da série (publicar-energia/palavras-dm.json).
--      As exclusões (palavras_excluir) são a lista "não disparam".
-- Limites conferidos pelo gerador deste arquivo: título e subtítulo do card ≤ 80, botão ≤ 20.
-- gate_off e lembrete_1h_off ficam true: sem porteiro "me segue" e sem o lembrete de 1h antigo (a sequência o substitui).
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create table ig_automations_bkp_20261202 as select * from ig_automations;
alter table ig_automations_bkp_20261202 enable row level security;       -- sem policy: só o service role enxerga

update ig_automations set ativo = false where conta_ig_id is null;

with
  seq as (
    select jsonb_build_array(
      jsonb_build_object('apos_min', 5, 'texto', 'Conseguiu fazer seu cadastro? ⚡' || chr(10) || 'Se já fez, obrigado! Se ainda não, é só tocar no botão abaixo.', 'botao_rotulo', 'Quero me cadastrar', 'link_url', 'https://solardoc.app/io/interesse', 'pular_se_segue', false),
      jsonb_build_object('apos_min', 30, 'texto', 'Já segue os Irmãos na Obra? ⚡' || chr(10) || 'Siga para acompanhar as novidades de energia solar e eletroposto.', 'botao_rotulo', 'Ir ao perfil', 'link_url', 'https://instagram.com/irmaosnaobra__', 'pular_se_segue', true)) as j
  ),
  r2 as (
    insert into ig_automations
      (criado_por, nome, ativo, conta_ig_id, gatilhos, match_tipo, palavras_chave, palavras_excluir, prioridade,
       dm_boas_vindas, botao_rotulo, link_url, intervalo_dm_horas, sequencia, gate_off, lembrete_1h_off)
    values
      ('fluxo-novo-io-20261202', 'IO | toque do comentário (card + sequência)', true, null,
       '{"comment":false,"story":false,"dm":true}'::jsonb, 'exato', array['quero o link'], array['nao quero', 'nao quero um', 'nao queria', 'nao tenho interesse', 'sem interesse', 'nao me interessa', 'para de mandar', 'pare de mandar', 'nao mande', 'nao envie', 'descadastrar', 'cancelar', 'sorteio', 'placa do carro', 'placa de carro', 'carregador de celular', 'carregador do celular', 'vendo'], 10,
       'Obrigado pelo comentário! ⚡ Aqui são os Irmãos na Obra' || chr(10) || 'Escolha solar ou eletroposto e a equipe entra em contato com prioridade.', 'Quero me cadastrar', 'https://solardoc.app/io/interesse', 72, (select j from seq), true, true)
    returning id
  ),
  r1 as (
    insert into ig_automations
      (criado_por, nome, ativo, conta_ig_id, gatilhos, match_tipo, palavras_chave, palavras_excluir, prioridade, ia_contexto,
       dm_boas_vindas, botao_rotulo, link_url, intervalo_dm_horas, sequencia, gate_off, lembrete_1h_off)
    values
      ('fluxo-novo-io-20261202', 'IO | DM direta (card + sequência)', true, null,
       '{"comment":false,"story":true,"dm":true}'::jsonb, 'interesse', array['quero', 'eu quero', 'quero sim', 'kero', 'quero saber', 'quero um', 'queria um', 'preciso de um', 'tenho interesse', 'interesse', 'interessado', 'interessada', 'orcamento', 'orcamneto', 'orsamento', 'simulacao', 'simular', 'quero instalar', 'preco', 'valor', 'valores', 'qual o valor', 'quanto custa', 'qto custa', 'quanto fica', 'como funciona', 'como compro', 'onde vende', 'vende?', 'me chama', 'pode mandar', 'informacao', 'informacoes', 'info', 'mais informacoes', 'detalhes', 'solar', 'tomada', 'passarinho', 'chuveiro', 'apagao', 'itaipu', 'tarifa', 'relampago', 'voltagem', 'eletroposto'], array['nao quero', 'nao quero um', 'nao queria', 'nao tenho interesse', 'sem interesse', 'nao me interessa', 'para de mandar', 'pare de mandar', 'nao mande', 'nao envie', 'descadastrar', 'cancelar', 'sorteio', 'placa do carro', 'placa de carro', 'carregador de celular', 'carregador do celular', 'vendo'], 30, 'Irmãos na Obra: energia solar e eletroposto (carregador de carro elétrico) em Uberlândia e região',
       'Obrigado pelo contato! ⚡ Aqui são os Irmãos na Obra' || chr(10) || 'Escolha solar ou eletroposto e a equipe entra em contato com prioridade.', 'Quero me cadastrar', 'https://solardoc.app/io/interesse', 72, (select j from seq), true, true)
    returning id
  )
insert into ig_automations
  (criado_por, nome, ativo, conta_ig_id, gatilhos, match_tipo, palavras_chave, palavras_excluir, prioridade, ia_contexto,
   respostas_publicas, dm_boas_vindas, quick_reply, gate_off, lembrete_1h_off)
select
  'fluxo-novo-io-20261202', 'IO | comentário (resposta pública + toque)', true, null,
  '{"comment":true,"story":false,"dm":false}'::jsonb, 'interesse', array['quero', 'eu quero', 'quero sim', 'kero', 'quero saber', 'quero um', 'queria um', 'preciso de um', 'tenho interesse', 'interesse', 'interessado', 'interessada', 'orcamento', 'orcamneto', 'orsamento', 'simulacao', 'simular', 'quero instalar', 'preco', 'valor', 'valores', 'qual o valor', 'quanto custa', 'qto custa', 'quanto fica', 'como funciona', 'como compro', 'onde vende', 'vende?', 'me chama', 'pode mandar', 'informacao', 'informacoes', 'info', 'mais informacoes', 'detalhes', 'solar', 'tomada', 'passarinho', 'chuveiro', 'apagao', 'itaipu', 'tarifa', 'relampago', 'voltagem', 'eletroposto'], array['nao quero', 'nao quero um', 'nao queria', 'nao tenho interesse', 'sem interesse', 'nao me interessa', 'para de mandar', 'pare de mandar', 'nao mande', 'nao envie', 'descadastrar', 'cancelar', 'sorteio', 'placa do carro', 'placa de carro', 'carregador de celular', 'carregador do celular', 'vendo'], 20, 'Irmãos na Obra: energia solar e eletroposto (carregador de carro elétrico) em Uberlândia e região',
  array['Você acabou de receber uma mensagem nossa na sua DM, obrigado!', 'Obrigado pelo comentário! Já te enviamos uma mensagem na DM.', 'Confira sua DM, acabamos de te mandar uma mensagem. Valeu!', 'Sua DM tem uma mensagem nossa esperando por você, obrigado!', 'Obrigado pelo interesse! Olha lá na sua DM, te enviamos uma mensagem.', 'Mandamos uma mensagem na sua DM agora mesmo, é só conferir. Obrigado!'],
  'Obrigado pelo comentário! ⚡ Aqui são os Irmãos na Obra' || chr(10) || 'Toque no botão abaixo e te mando o link para você se cadastrar.',
  jsonb_build_object('rotulo', 'Quero o link', 'automacao_id', r2.id::text, 'texto_sem_botao', 'Responda QUERO aqui que eu te mando o link.'),
  true, true
from r2;

commit;

-- Conferência (rodar depois):
--   select nome, ativo, match_tipo, prioridade, intervalo_dm_horas, jsonb_array_length(sequencia) as passos
--     from ig_automations where criado_por = 'fluxo-novo-io-20261202' order by prioridade;

-- ═════════════════════════════════════════════════════════════════════════════
-- REVERTER (volta o estado de antes):
--   begin;
--   delete from ig_automations where criado_por = 'fluxo-novo-io-20261202';
--   update ig_automations a set ativo = b.ativo from ig_automations_bkp_20261202 b where a.id = b.id;
--   commit;
--   -- depois de confirmar que está tudo certo, pode apagar o backup:
--   -- drop table ig_automations_bkp_20261202;
-- ═════════════════════════════════════════════════════════════════════════════
