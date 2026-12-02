-- ─────────────────────────────────────────────────────────────────────────────
-- DADOS: conta padrão (@irmaosnaobra__) com pausa humana de 24 h. Projeto PRINCIPAL (solardoc-pro).
-- NÃO RODADO por quem escreveu. Depois de MIGRATION_ig_multiconta_main.sql e do deploy.
-- Com isto, quando a equipe responde uma pessoa à mão no Instagram, o robô se cala com ela por 24 h
-- (vale para a Luma, o menu frio e as linhas; comentário continua respondendo).
-- ─────────────────────────────────────────────────────────────────────────────

update ig_config set marca = 'io', pausa_humano_horas = 24 where id = 1;

-- Conferência: select id, ig_user_id, username, marca, ativo, pausa_humano_horas from ig_config order by id;

-- ═════════════════════════════════════════════════════════════════════════════
-- REVERTER (a migration já deixa marca = 'io'; o que volta é só a pausa, que nasce nula):
--   update ig_config set pausa_humano_horas = null where id = 1;
-- ═════════════════════════════════════════════════════════════════════════════
