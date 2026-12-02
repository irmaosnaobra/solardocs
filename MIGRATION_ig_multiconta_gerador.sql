-- ─────────────────────────────────────────────────────────────────────────────
-- Instagram com várias contas (02/12/2026). BLOCO ÚNICO: projeto GERADOR
-- (ancecdfqfwlaujknizof). Par do MIGRATION_ig_multiconta_main.sql (projeto MAIN).
--
-- Todas as colunas são NULAS: linha antiga (IO) fica como está.
--   conta_ig_id:        ig_user_id da conta dona da automação. Nulo = conta padrão (IO).
--   intervalo_dm_horas: DM só 1 vez a cada N horas por pessoa nesta automação. Nulo = sem intervalo (como hoje).
--   palavras_excluir:   se o texto tiver alguma destas, a automação NÃO casa. Nulo = como hoje.
--   sequencia:          lista de passos que saem DEPOIS da 1ª mensagem. Nulo = nenhum passo extra (como hoje).
--                       Cada passo: {"apos_min": 5, "texto": "Título (1ª linha, até 80) + subtítulo (resto, até 80)",
--                                    "botao_rotulo": "até 20", "link_url": "https://...", "pular_se_segue": false}
--                       (para separar título e subtítulo, o texto usa o caractere de quebra de linha dentro do JSON: \n)
--                       Só sai com a janela de 24h aberta, sem pausa humana, sem opt-out e (se pular_se_segue) se a pessoa não segue.
--   ia_contexto:        uma frase sobre o que a marca vende; entra no prompt da IA quando match_tipo = 'interesse'
--                       (match_tipo é texto livre: 'interesse' = palavras da lista casam direto, a IA decide o resto).
--   quick_reply:        resposta ao comentário com botão de resposta rápida. Nulo = card/texto de sempre.
--                       {"rotulo": "Quero o link", "automacao_id": "<id da automação de DM que o toque dispara>",
--                        "texto_sem_botao": "Responda QUERO aqui que eu te mando o link"}
--                       texto_sem_botao: o que sai se a Meta recusar o botão (nunca "toque no botão" sem botão).
--
-- NÃO APLICADA por quem escreveu. Aplicar à mão.
-- ═════════════════════════════════════════════════════════════════════════════

alter table ig_automations add column if not exists conta_ig_id        text;
alter table ig_automations add column if not exists intervalo_dm_horas int;
alter table ig_automations add column if not exists palavras_excluir   text[];
alter table ig_automations add column if not exists sequencia          jsonb;
alter table ig_automations add column if not exists quick_reply        jsonb;
alter table ig_automations add column if not exists ia_contexto        text;

create index if not exists idx_ig_automations_conta on ig_automations (conta_ig_id) where conta_ig_id is not null;

-- ═════════════════════════════════════════════════════════════════════════════
-- REVERTER (apague antes as automações das contas novas):
--
--   delete from ig_automations where conta_ig_id is not null;
--   drop index if exists idx_ig_automations_conta;
--   alter table ig_automations drop column if exists ia_contexto;
--   alter table ig_automations drop column if exists quick_reply;
--   alter table ig_automations drop column if exists sequencia;
--   alter table ig_automations drop column if exists palavras_excluir;
--   alter table ig_automations drop column if exists intervalo_dm_horas;
--   alter table ig_automations drop column if exists conta_ig_id;
-- ═════════════════════════════════════════════════════════════════════════════
