-- ============================================================================
-- CAIXA DE WHATSAPP DA EQUIPE, FASE 1.1: tabelas da sincronizacao e da leitura.
-- Projeto Supabase: SolarDoc principal (solardoc-pro), o mesmo de wa_mensagens.
--
-- So ADITIVA: CREATE TABLE IF NOT EXISTS e CREATE INDEX IF NOT EXISTS. Nao mexe em
-- nenhuma tabela existente (nada de ALTER, DROP ou TRUNCATE) e nao cria trigger.
-- Idempotente: pode rodar mais de uma vez.
--
-- RLS ligada e NENHUMA politica: so a chave de servico da api enxerga estas
-- tabelas (a anon key nao le nada). Conversa de cliente nunca nasce exposta.
--
-- A sincronizacao (api/src/services/caixa/) so LE wa_mensagens, atendimento_pausa e
-- wa_lid_telefone e so ESCREVE aqui. Sem CAIXA_SYNC_ON=1 nada escreve.
--
-- ORDEM: aplicar esta migration ANTES de ligar CAIXA_SYNC_ON.
-- ============================================================================

-- ── uma linha por contato com card (lista branca) ───────────────────────────
create table if not exists public.caixa_conversa (
  chave                 text primary key,                 -- chaveContato: DDD + 8 ultimos digitos
  instancia             text not null,
  telefone              text,                             -- so digitos
  nome                  text,
  ultima_msg_id         bigint,
  ultima_msg_em         timestamptz,
  ultima_msg_autor      text check (ultima_msg_autor in ('cliente', 'robo', 'humano', 'sistema')),
  ultima_msg_trecho     text,                             -- 80 caracteres
  ultima_do_cliente_em  timestamptz,
  sem_resposta_desde    timestamptz,                      -- o cliente escreveu e ninguem respondeu depois
  janela_ate            timestamptz,                      -- ultima do cliente + 24 h
  vertical              text check (vertical in ('solar', 'eletroposto', 'outro')),
  card_id               text,                             -- id do card mais recente
  donos_dica            text[] not null default '{}',     -- nomes (minusculos) dos vendedores dos cards NAO cancelados: DICA so para filtrar a lista; nunca autoriza nada
  dono_dica_em          timestamptz,                      -- quando donos_dica mudou pela ultima vez
  temperatura_pontos    int,
  temperatura_faixa     text,
  resumo                text,
  proxima_acao          text,
  adiada_ate            timestamptz,
  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now()
);

create index if not exists caixa_conversa_inst_ultima
  on public.caixa_conversa (instancia, ultima_msg_em desc);
create index if not exists caixa_conversa_donos_dica
  on public.caixa_conversa using gin (donos_dica);
create index if not exists caixa_conversa_sem_resposta
  on public.caixa_conversa (sem_resposta_desde);

-- ── cursor e arrendamento da sincronizacao (uma linha por instancia) ───────
create table if not exists public.caixa_cursor (
  instancia          text primary key,
  ultimo_id          bigint not null default 0,           -- ultimo id de wa_mensagens ja assentado
  cards_visto_ate    timestamptz,                         -- cards criados depois disto ainda nao foram reidratados
  cards_visto_id     bigint,                              -- desempate: id do ultimo card tratado NESSE horario (cards em lote tem o mesmo created_at); null = o horario inteiro foi lido
  arrendado_ate      timestamptz,                         -- arrendamento (UPDATE atomico), validade 60 s
  arrendado_por      text,
  sem_card_contagem  bigint not null default 0,           -- mensagens de numero SEM card: so conta, nao grava texto
  atualizado_em      timestamptz not null default now()
);

-- ── leitura por consultor ───────────────────────────────────────────────────
create table if not exists public.caixa_leitura (
  consultor      text not null,
  chave          text not null,
  lida_ate_id    bigint,
  atualizado_em  timestamptz not null default now(),
  primary key (consultor, chave)
);

-- ── notas internas e trilha de eventos ──────────────────────────────────────
create table if not exists public.caixa_nota (
  id         bigserial primary key,
  chave      text not null,
  autor      text not null,
  texto      text not null,
  criado_em  timestamptz not null default now()
);

create table if not exists public.caixa_evento (
  id         bigserial primary key,
  chave      text not null,
  tipo       text not null,
  ator       text,
  dados      jsonb,
  criado_em  timestamptz not null default now()
);

-- ── lista de cobertura e chaves de comportamento (semente vazia) ────────────
create table if not exists public.caixa_config (
  chave          text primary key,
  valor          jsonb,
  atualizado_em  timestamptz not null default now()
);

-- Seguro rodar de novo: se uma versao antiga de caixa_cursor ja existir, acrescenta a coluna que faltar.
alter table public.caixa_cursor add column if not exists cards_visto_id bigint;

alter table public.caixa_conversa enable row level security;
alter table public.caixa_cursor   enable row level security;
alter table public.caixa_leitura  enable row level security;
alter table public.caixa_nota     enable row level security;
alter table public.caixa_evento   enable row level security;
alter table public.caixa_config   enable row level security;

comment on table public.caixa_conversa is
  'Caixa de WhatsApp da equipe: uma linha por contato COM card. donos_dica e so dica de filtro (um numero pode ter mais de um dono); o dono vale ao vivo, lido em agendamentos.';
comment on table public.caixa_cursor is
  'Cursor e arrendamento da sincronizacao wa_mensagens -> caixa_conversa. Sem advisory lock de sessao.';
