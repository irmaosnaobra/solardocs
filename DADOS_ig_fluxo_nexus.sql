-- ─────────────────────────────────────────────────────────────────────────────
-- JÁ RODADO em 04/12/2026 com o ig_user_id 17841421838204105 (@nexusimportacoes_), e ig_config id 2 ligado (ativo, marca nexus, pausa 24 h).
-- DADOS: fluxo novo do Instagram da NEXUS (@nexusimportacoes_). Projeto GERADOR (ancecdfqfwlaujknizof).
-- NÃO RODADO por quem escreveu. SÓ DEPOIS de a NEXUS conectar pelo OAuth e o @ ser conferido (a linha nasce
-- desligada em ig_config). Rode o bloco do ig_config (principal) ao fim deste arquivo SÓ DEPOIS destas linhas.
--
-- >>> TROQUE O PLACEHOLDER ABAIXO pelo ig_user_id da NEXUS (select ig_user_id, username from ig_config no principal). <<<
-- O script aborta se o placeholder continuar no lugar.
--
-- Mesmas 3 linhas da IO, com conta_ig_id = o ig_user_id da NEXUS:
--   toque (10): DM exata "quero o link" → card com link + sequência 5 min e 30 min;
--   comentário (20): interesse (lista + IA) → resposta pública sorteada + DM com card (botão de link direto) + sequência (03/12: quick reply não aparece como botão);
--   DM direta (30): match 'qualquer' (toda DM recebe o card), no máximo 1 vez a cada 72 h por pessoa.
-- Prioridade: MENOR número ganha. Lista de palavras da NEXUS sem "modelos" e "detalhes" (a IA decide).
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create temp table _p as select 'COLE_AQUI_O_IG_USER_ID_DA_NEXUS'::text as ig;
do $$
begin
  if (select ig from _p) !~ '^[0-9]{10,}$' then
    raise exception 'Troque o placeholder pelo ig_user_id da NEXUS (só dígitos) antes de rodar.';
  end if;
  if exists (select 1 from ig_automations where criado_por = 'fluxo-novo-nexus-20261202') then
    raise exception 'Este arquivo já foi rodado: já existem linhas com criado_por = fluxo-novo-nexus-20261202. Para rodar de novo, rode antes o REVERTER do rodapé.';
  end if;
end $$;

with
  seq as (
    select jsonb_build_array(
      jsonb_build_object('apos_min', 5, 'texto', 'Conseguiu fazer seu cadastro? 👋' || chr(10) || 'Se já fez, obrigado! Se ainda não, é só tocar no botão abaixo.', 'botao_rotulo', 'Quero me cadastrar', 'link_url', 'https://solardoc.app/nexus/interesse', 'pular_se_segue', false),
      jsonb_build_object('apos_min', 30, 'texto', 'Já está seguindo a NEXUS? 🚗' || chr(10) || 'Siga para ver os modelos e as novidades dos minicarros elétricos.', 'botao_rotulo', 'Ir ao perfil', 'link_url', 'https://instagram.com/nexusimportacoes_', 'pular_se_segue', true)) as j
  ),
  r2 as (
    insert into ig_automations
      (criado_por, nome, ativo, conta_ig_id, gatilhos, match_tipo, palavras_chave, palavras_excluir, prioridade,
       dm_boas_vindas, botao_rotulo, link_url, intervalo_dm_horas, sequencia, gate_off, lembrete_1h_off)
    values
      ('fluxo-novo-nexus-20261202', 'NEXUS | toque do comentário (card + sequência)', true, (select ig from _p),
       '{"comment":false,"story":false,"dm":true}'::jsonb, 'exato', array['quero o link'], array['nao quero', 'nao quero um', 'nao queria', 'nao tenho interesse', 'nao tenho interesse nenhum', 'sem interesse', 'nao me interessa', 'para de mandar', 'pare de mandar', 'nao mande', 'nao envie', 'descadastrar', 'cancelar', 'sorteio'], 10,
       'Obrigado pelo comentário! 🚗 Aqui é a NEXUS Importações' || chr(10) || 'Cadastre pelo botão e a equipe entra em contato com prioridade.', 'Quero me cadastrar', 'https://solardoc.app/nexus/interesse', 72, (select j from seq), true, true)
    returning id
  ),
  r1 as (
    insert into ig_automations
      (criado_por, nome, ativo, conta_ig_id, gatilhos, match_tipo, palavras_chave, palavras_excluir, prioridade, ia_contexto,
       dm_boas_vindas, botao_rotulo, link_url, intervalo_dm_horas, sequencia, gate_off, lembrete_1h_off)
    values
      ('fluxo-novo-nexus-20261202', 'NEXUS | DM direta (card + sequência)', true, (select ig from _p),
       '{"comment":false,"story":true,"dm":true}'::jsonb, 'qualquer', array['quero', 'eu quero', 'quero sim', 'kero', 'kero um', 'quero saber', 'quero um', 'queria um', 'preciso de um', 'tenho interesse', 'interesse', 'interessado', 'interessada', 'meu sonho', 'sonho', 'preco', 'valor', 'valores', 'qual o valor', 'quanto custa', 'qto custa', 'qnt custa', 'quanto fica', 'quanto sai', 'quanto e', 'como compro', 'como comprar', 'onde compra', 'onde comprar', 'onde vende', 'vende?', 'revenda', 'revender', 'revendedor', 'frota', 'catalogo', 'catalago', 'informacao', 'informacoes', 'imformacao', 'mais informacoes', 'info', 'infos', 'me chama', 'manda no direct', 'pode mandar', 'como funciona'], array['nao quero', 'nao quero um', 'nao queria', 'nao tenho interesse', 'nao tenho interesse nenhum', 'sem interesse', 'nao me interessa', 'para de mandar', 'pare de mandar', 'nao mande', 'nao envie', 'descadastrar', 'cancelar', 'sorteio'], 30, 'NEXUS Importações: minicarros elétricos (5 modelos) e triciclo GTS, para uso próprio, frota ou revenda',
       'Obrigado pelo contato! 👋 Aqui é a NEXUS Importações' || chr(10) || 'Cadastre pelo botão e a equipe entra em contato com prioridade.', 'Quero me cadastrar', 'https://solardoc.app/nexus/interesse', 72, (select j from seq), true, true)
    returning id
  )
insert into ig_automations
  (criado_por, nome, ativo, conta_ig_id, gatilhos, match_tipo, palavras_chave, palavras_excluir, prioridade, ia_contexto,
   respostas_publicas, dm_boas_vindas, botao_rotulo, link_url, sequencia, gate_off, lembrete_1h_off)
select
  'fluxo-novo-nexus-20261202', 'NEXUS | comentário (resposta pública + card)', true, (select ig from _p),
  '{"comment":true,"story":false,"dm":false}'::jsonb, 'interesse', array['quero', 'eu quero', 'quero sim', 'kero', 'kero um', 'quero saber', 'quero um', 'queria um', 'preciso de um', 'tenho interesse', 'interesse', 'interessado', 'interessada', 'meu sonho', 'sonho', 'preco', 'valor', 'valores', 'qual o valor', 'quanto custa', 'qto custa', 'qnt custa', 'quanto fica', 'quanto sai', 'quanto e', 'como compro', 'como comprar', 'onde compra', 'onde comprar', 'onde vende', 'vende?', 'revenda', 'revender', 'revendedor', 'frota', 'catalogo', 'catalago', 'informacao', 'informacoes', 'imformacao', 'mais informacoes', 'info', 'infos', 'me chama', 'manda no direct', 'pode mandar', 'como funciona'], array['nao quero', 'nao quero um', 'nao queria', 'nao tenho interesse', 'nao tenho interesse nenhum', 'sem interesse', 'nao me interessa', 'para de mandar', 'pare de mandar', 'nao mande', 'nao envie', 'descadastrar', 'cancelar', 'sorteio'], 20, 'NEXUS Importações: minicarros elétricos (5 modelos) e triciclo GTS, para uso próprio, frota ou revenda',
  array['Você acabou de receber uma mensagem nossa na sua DM, obrigado!', 'Obrigado pelo comentário! Já te enviamos uma mensagem na DM.', 'Confira sua DM, acabamos de te mandar uma mensagem. Valeu!', 'Sua DM tem uma mensagem nossa esperando por você, obrigado!', 'Obrigado pelo interesse! Olha lá na sua DM, te enviamos uma mensagem.', 'Mandamos uma mensagem na sua DM agora mesmo, é só conferir. Obrigado!'],
  'Obrigado pelo comentário! 👋 Aqui é a NEXUS Importações' || chr(10) || 'Cadastre pelo botão e a equipe entra em contato com prioridade.',
  'Quero me cadastrar', 'https://solardoc.app/nexus/interesse', (select j from seq),
  true, true
from r2;

commit;

-- Conferência: select nome, ativo, match_tipo, prioridade, conta_ig_id from ig_automations where criado_por = 'fluxo-novo-nexus-20261202' order by prioridade;

-- ═════════════════════════════════════════════════════════════════════════════
-- BLOCO SEPARADO — projeto PRINCIPAL (solardoc-pro): liga a conta. Rodar à mão, só depois de conferir o @ e as linhas acima.
--   update ig_config set ativo = true, marca = 'nexus', pausa_humano_horas = 24
--    where ig_user_id = 'COLE_AQUI_O_IG_USER_ID_DA_NEXUS';
-- ═════════════════════════════════════════════════════════════════════════════

-- ═════════════════════════════════════════════════════════════════════════════
-- REVERTER (Gerador): delete from ig_automations where criado_por = 'fluxo-novo-nexus-20261202';
-- REVERTER (principal): update ig_config set ativo = false where ig_user_id = 'COLE_AQUI_O_IG_USER_ID_DA_NEXUS';
-- ═════════════════════════════════════════════════════════════════════════════
