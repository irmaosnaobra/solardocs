-- ─────────────────────────────────────────────────────────────────────────────
-- Instagram com várias contas (02/12/2026). BLOCO ÚNICO: projeto MAIN
-- (SUPABASE_URL / SUPABASE_SERVICE_KEY). As colunas das automações ficam no outro
-- arquivo: MIGRATION_ig_multiconta_gerador.sql (projeto do Gerador).
--
-- POR QUE: a @irmaosnaobra__ é a "conta padrão" (ig_config id 1) e continua
-- exatamente como está. A NEXUS entra como segunda conta, numa linha nova do
-- ig_config, com o próprio token. Tudo que é novo nasce nulo/true: com esta
-- migration aplicada e nenhuma linha nova, nada muda para a IO.
--
-- NÃO APLICADA por quem escreveu. Aplicar à mão, depois do deploy do código ou
-- antes (o código novo não grava coluna nova para a conta padrão).
-- ═════════════════════════════════════════════════════════════════════════════

-- 1) ig_config deixa de ser singleton. id continua PK; linha nova pega o próximo
--    número da sequência (começa em 2, a IO é a 1).
alter table ig_config drop constraint if exists ig_config_singleton;
create sequence if not exists ig_config_id_seq start 2;
alter table ig_config alter column id set default nextval('ig_config_id_seq');

-- 2) Uma linha por conta do Instagram.
create unique index if not exists ig_config_ig_user_id_key on ig_config (ig_user_id);

-- 3) Colunas novas.
--    marca:             rótulo livre ('io', 'nexus').
--    ativo:             conta nova entra FALSE pelo OAuth; alguém liga à mão depois de conferir o @.
--    pausa_humano_horas: nulo = o robô nunca se cala por resposta da equipe (como hoje, na IO).
alter table ig_config add column if not exists marca text;
alter table ig_config add column if not exists ativo boolean not null default true;
alter table ig_config add column if not exists pausa_humano_horas int;

update ig_config set ativo = true, marca = 'io' where id = 1;

-- 4) A fila sabe de que conta é cada item. Nulo = conta padrão (IO).
alter table ig_queue add column if not exists conta_ig_id text;
create index if not exists idx_ig_queue_conta on ig_queue (conta_ig_id) where conta_ig_id is not null;

-- ═════════════════════════════════════════════════════════════════════════════
-- REVERTER (rodar só se precisar voltar; apague antes as linhas de ig_config e de
-- ig_queue das contas novas, senão o check e o drop da coluna perdem dado):
--
--   delete from ig_queue  where conta_ig_id is not null;
--   delete from ig_config where id <> 1;
--   drop index  if exists idx_ig_queue_conta;
--   alter table ig_queue  drop column if exists conta_ig_id;
--   alter table ig_config drop column if exists pausa_humano_horas;
--   alter table ig_config drop column if exists ativo;
--   alter table ig_config drop column if exists marca;
--   drop index  if exists ig_config_ig_user_id_key;
--   alter table ig_config alter column id set default 1;
--   drop sequence if exists ig_config_id_seq;
--   alter table ig_config add constraint ig_config_singleton check (id = 1);
-- ═════════════════════════════════════════════════════════════════════════════
