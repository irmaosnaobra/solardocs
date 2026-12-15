-- Banco: PRINCIPAL do SolarDoc (projeto solardoc-pro). NÃO RODADO por quem escreveu.
-- Pedido de preço de PRODUTO da NEXUS Importações: porta "Produtos" do link da bio (/nexus/interesse).
-- Fase 1 (dono, 14/12/2026): sem preço. A pessoa escolhe a quantidade de cada peça e deixa nome e WhatsApp;
-- a equipe manda o preço à mão. Lido no /admin (hub NEXUS Instagram, aba Produtos).
-- Escrita só pela função nexus_produto_gravar (service role), chamada por api/src/routes/nexusProduto.ts.
--
-- Uma linha por telefone + produto (fora os testes): quem reenvia ATUALIZA as quantidades, e a contagem de
-- demanda não infla. `vezes` conta os envios. Preço e forma de pagamento estão previstos e vazios:
-- `pagamento` (pix, debito, credito) e `preco_visto` só são preenchidos quando a fase 2 ligar.
--
-- Rode a API nova (rota /io/eletroposto/nexus-produto) só DEPOIS deste arquivo: sem a função, o cadastro
-- devolve 500 com "Não deu para salvar agora".

begin;

create table if not exists public.nexus_produto_interesse (
  id             bigint generated always as identity primary key,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  produto        text not null check (produto ~ '^[a-z0-9_]{2,30}$'),
  itens          jsonb not null default '{}'::jsonb,
  unidades       integer not null check (unidades between 1 and 1188),
  nome           text not null check (char_length(nome) between 2 and 80),
  telefone       text not null check (telefone ~ '^55[0-9]{10,11}$'),
  whatsapp_ok    boolean,
  nota           text check (nota is null or char_length(nota) <= 250),
  origem         text,
  utm            jsonb,
  teste          boolean not null default false,
  vezes          integer not null default 1,
  status         text not null default 'novo'
                 check (status in ('novo', 'preco_enviado', 'fechou', 'desistiu')),
  preco_enviado_em timestamptz,
  pagamento      text check (pagamento is null or pagamento in ('pix', 'debito', 'credito')),
  preco_visto    jsonb
);

-- Um pedido vivo por telefone + produto. Linhas de teste ficam fora (podem repetir).
create unique index if not exists nexus_produto_interesse_tel_prod_uq
  on public.nexus_produto_interesse (telefone, produto) where teste = false;
create index if not exists nexus_produto_interesse_atualizado_idx
  on public.nexus_produto_interesse (atualizado_em desc);

alter table public.nexus_produto_interesse enable row level security;
-- Sem policy: anon e authenticated não leem nem escrevem. A API usa a service role.

create or replace function public.nexus_produto_gravar(
  p_produto text, p_itens jsonb, p_unidades integer, p_nome text, p_telefone text, p_nota text,
  p_pagamento text, p_origem text, p_utm jsonb, p_teste boolean, p_whatsapp_ok boolean
) returns jsonb
language plpgsql security invoker set search_path = public
as $$
declare v_id bigint;
begin
  if p_teste then
    insert into nexus_produto_interesse
      (produto, itens, unidades, nome, telefone, nota, pagamento, origem, utm, teste, whatsapp_ok)
    values (p_produto, p_itens, p_unidades, p_nome, p_telefone, p_nota, p_pagamento, p_origem, p_utm, true, p_whatsapp_ok)
    returning id into v_id;
    return jsonb_build_object('id', v_id, 'novo', true);
  end if;

  insert into nexus_produto_interesse as t
    (produto, itens, unidades, nome, telefone, nota, pagamento, origem, utm, teste, whatsapp_ok)
  values (p_produto, p_itens, p_unidades, p_nome, p_telefone, p_nota, p_pagamento, p_origem, p_utm, false, p_whatsapp_ok)
  on conflict (telefone, produto) where teste = false do update set
    itens         = excluded.itens,
    unidades      = excluded.unidades,
    nome          = excluded.nome,
    nota          = coalesce(excluded.nota, t.nota),
    pagamento     = coalesce(excluded.pagamento, t.pagamento),
    origem        = coalesce(t.origem, excluded.origem),
    utm           = coalesce(t.utm, excluded.utm),
    whatsapp_ok   = coalesce(excluded.whatsapp_ok, t.whatsapp_ok),
    vezes         = t.vezes + 1,
    atualizado_em = now()
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

revoke all on function public.nexus_produto_gravar(text,jsonb,integer,text,text,text,text,text,jsonb,boolean,boolean) from public, anon, authenticated;
grant execute on function public.nexus_produto_gravar(text,jsonb,integer,text,text,text,text,text,jsonb,boolean,boolean) to service_role;

commit;

-- Conferência:
--   select produto, count(*) pedidos, sum(unidades) unidades from nexus_produto_interesse where not teste group by 1;
-- REVERTER (só se nenhuma linha real entrou):
--   drop function if exists public.nexus_produto_gravar(text,jsonb,integer,text,text,text,text,text,jsonb,boolean,boolean);
--   drop table if exists public.nexus_produto_interesse;
