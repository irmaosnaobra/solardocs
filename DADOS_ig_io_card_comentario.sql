-- 03/12/2026 (Gerador). Ordem do dono: "a msg tem que sair com o botão ... botão mesmo".
-- A resposta rápida "Quero o link" não aparece como botão no Instagram. A DM do comentário passa a ser
-- o card com botão de link (web_url) direto para /io/interesse, e a sequência 5/30 min fica na linha
-- (só sai se a pessoa abrir a janela de 24h respondendo; senão é pulada com janela_24h_fechada).
-- JÁ RODADO em 03/12/2026.
update ig_automations c set
  nome = 'IO | comentário (resposta pública + card)', quick_reply = null,
  botao_rotulo = 'Quero me cadastrar', link_url = 'https://solardoc.app/io/interesse',
  dm_boas_vindas = 'Obrigado pelo comentário! ⚡ Aqui são os Irmãos na Obra' || chr(10) || 'Escolha solar ou eletroposto e a equipe entra em contato com prioridade.',
  sequencia = t.sequencia
from ig_automations t
where c.id = '8bdb2fe6-e654-4818-9047-e7d469801431' and t.id = '6519a3ee-43b9-43be-945e-7bc78ab5f4ac';
-- REVERTER:
--   update ig_automations set nome = 'IO | comentário (resposta pública + toque)',
--     quick_reply = '{"rotulo":"Quero o link","automacao_id":"6519a3ee-43b9-43be-945e-7bc78ab5f4ac","texto_sem_botao":"Responda QUERO aqui que eu te mando o link."}'::jsonb,
--     botao_rotulo = null, link_url = null, sequencia = null,
--     dm_boas_vindas = 'Obrigado pelo comentário! ⚡ Aqui são os Irmãos na Obra' || chr(10) || 'Toque no botão abaixo e te mando o link para você se cadastrar.'
--   where id = '8bdb2fe6-e654-4818-9047-e7d469801431';
