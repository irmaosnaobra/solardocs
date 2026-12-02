-- Banco: PRINCIPAL do SolarDoc (projeto solardoc-pro). RODADA em 02/12/2026 com ok do dono (via MCP, conferida em pg_constraint).
-- RODAR ANTES do deploy da API e da pagina solardoc.app/nexus/interesse: sem ela, a funcao
-- nexus_instagram_gravar_v2 recusa os slugs novos na CHECK e o cadastro devolve erro.
--
-- Lista de interesse NEXUS, faixas v3 (ordem do dono, 02/12/2026), porta mobilidade:
--   proprio: sem faixa (investimento null; a CHECK ja aceita null e a coluna e nullable);
--   frota:   100_200, 200_400, 400_mais, naosei;
--   revenda: 500_1000, 1000_2000, 2000_mais, naosei;
--   investir saiu da pagina (a API segue aceitando as faixas antigas).
-- Mantem todos os valores atuais (ate_10, 10_50, 50_100, 100_250, 250_500, 500_mais, naosei),
-- porque ha cadastro antigo com eles e pagina antiga em cache ainda pode mandar.
-- A funcao nexus_instagram_gravar_v2 nao muda: grava p_investimento como vier (null incluso) e, no
-- conflito por telefone, faz investimento = coalesce(t.investimento, excluded.investimento), entao
-- um null novo nunca apaga a faixa ja gravada.

begin;

alter table public.nexus_instagram_interesse
  drop constraint if exists nexus_instagram_interesse_investimento_check;

-- Trava: se a CHECK antiga tiver outro nome, o drop acima nao pega e a nova somaria a ela
-- (a antiga seguiria recusando os slugs novos). Aborta em vez de deixar duas regras.
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.nexus_instagram_interesse'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%investimento%'
  ) then
    raise exception 'Ainda ha CHECK de investimento em nexus_instagram_interesse com outro nome; confira pg_constraint antes de seguir.';
  end if;
end $$;

alter table public.nexus_instagram_interesse
  add constraint nexus_instagram_interesse_investimento_check
  check (investimento in (
    'ate_10','10_50','50_100','100_250','250_500','500_mais','naosei',
    '100_200','200_400','400_mais','500_1000','1000_2000','2000_mais'
  ));

commit;
