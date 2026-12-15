-- ─────────────────────────────────────────────────────────────────────────────
-- DADOS: Instagram da NEXUS (@nexusimportacoes_, conta 17841421838204105), Reels do KIT DE MERGULHO.
-- Projeto GERADOR (ancecdfqfwlaujknizof), tabela ig_automations. NÃO RODADO por quem escreveu.
--
-- QUANDO RODAR: só depois de (1) o Reels do mergulho estar publicado, (2) o deploy da API com o igEngine novo
-- (soLinhasDaMidia + produtosDaConversa, 14/12/2026) e (3) a página /nexus/interesse com a porta Produtos no ar.
-- Sem o código novo, um "quero ver" no Reels ainda casa a linha geral dos carros, e a DM de quem veio do
-- mergulho recebe o card dos carros.
--
-- >>> TROQUE O PLACEHOLDER pelo id de mídia do Reels (Graph: GET /{ig_user_id}/media, campo id). <<<
-- O script aborta se o placeholder continuar no lugar.
--
-- 2 linhas criado_por = 'nexus-mergulho-20261214', as duas FIXADAS na mídia do Reels (vencem as linhas gerais) e com
-- produto = 'nexus_mergulho' (a DM de quem veio daqui fica 7 dias sem as linhas de carro):
--   prioridade 5, (a) "EU QUERO": texto do dono, palavra por palavra, com o link no lugar de {LINK};
--   prioridade 6, (b) preço e interesse: texto aprovado em 14/12/2026.
-- As duas: resposta pública neutra (as 6 que a NEXUS já usa), ignora_trava_card (quem recebeu o card dos carros nas
-- últimas 72 h recebe esta), match 'contem' (sem IA) e 1 toque de sequência aos 30 min.
-- O texto passa de 160 caracteres: sai como texto com o link clicável dentro (sem botão), que é o formato do dono.
-- Comentário no Reels que não casa nenhuma das duas fica sem resposta (o código novo não deixa a linha dos carros responder).
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create temp table _m as select
  'COLE_AQUI_O_MEDIA_ID_DO_REELS'::text as midia,
  '17841421838204105'::text as conta,
  'https://solardoc.app/nexus/interesse?p=mergulho&utm_source=instagram&utm_medium=dm&utm_campaign=mergulho'::text as link;

do $$
begin
  if (select midia from _m) !~ '^[0-9]{10,}$' then
    raise exception 'Troque o placeholder pelo id de mídia do Reels do mergulho (só dígitos) antes de rodar.';
  end if;
  if exists (select 1 from ig_automations where criado_por = 'nexus-mergulho-20261214') then
    raise exception 'Este arquivo já foi rodado (criado_por = nexus-mergulho-20261214). Para rodar de novo, rode antes o REVERTER do rodapé.';
  end if;
end $$;

with
  excluir as (
    select array['nao quero', 'nao quero um', 'nao queria', 'nao tenho interesse', 'nao tenho interesse nenhum', 'sem interesse',
                 'nao me interessa', 'para de mandar', 'pare de mandar', 'nao mande', 'nao envie', 'descadastrar', 'cancelar', 'sorteio'] as l
  ),
  publicas as (
    select array['Você acabou de receber uma mensagem nossa na sua DM, obrigado!', 'Obrigado pelo comentário! Já te enviamos uma mensagem na DM.',
                 'Confira sua DM, acabamos de te mandar uma mensagem. Valeu!', 'Sua DM tem uma mensagem nossa esperando por você, obrigado!',
                 'Obrigado pelo interesse! Olha lá na sua DM, te enviamos uma mensagem.', 'Mandamos uma mensagem na sua DM agora mesmo, é só conferir. Obrigado!'] as l
  ),
  seq as (
    select jsonb_build_array(jsonb_build_object(
      'apos_min', 30,
      'texto', 'Ainda quer saber o preço do kit de mergulho? É só escolher as peças e a quantidade neste link, e a nossa equipe te envia o preço pelo WhatsApp: ' || (select link from _m),
      'pular_se_segue', false)) as j
  )
insert into ig_automations
  (criado_por, nome, ativo, conta_ig_id, gatilhos, match_tipo, palavras_chave, palavras_excluir, prioridade, midias, produto,
   ignora_trava_card, respostas_publicas, dm_boas_vindas, botao_rotulo, link_url, sequencia, gate_off, lembrete_1h_off)
values
  ('nexus-mergulho-20261214', 'NEXUS | Reels mergulho (a) EU QUERO', true, (select conta from _m),
   '{"comment":true,"story":false,"dm":false}'::jsonb, 'contem',
   array['eu quero', 'quero', 'quero sim', 'quero um', 'quero 1', 'kero', 'queru', 'qro', 'eu qro'],
   (select l from excluir), 5, array[(select midia from _m)], 'nexus_mergulho', true, (select l from publicas),
   'Oi! Vi seu EU QUERO no vídeo do mergulho. Para receber o preço, faz o cadastro neste link e coloca quantas unidades você quer. A nossa equipe te envia o preço pelo WhatsApp: ' || (select link from _m),
   null, null, (select j from seq), true, true),
  ('nexus-mergulho-20261214', 'NEXUS | Reels mergulho (b) preço e interesse', true, (select conta from _m),
   '{"comment":true,"story":false,"dm":false}'::jsonb, 'contem',
   array['preco', 'valor', 'valores', 'quanto custa', 'qto custa', 'qnt custa', 'quanto fica', 'quanto sai', 'quanto e', 'quanto ta',
         'custa', 'custo', 'orcamento', 'parcela', 'r$', 'como compro', 'como comprar', 'onde compra', 'onde comprar', 'onde vende',
         'tenho interesse', 'interesse', 'interessado', 'interessada', 'informacao', 'informacoes', 'info', 'me chama', 'manda no direct', 'link'],
   (select l from excluir), 6, array[(select midia from _m)], 'nexus_mergulho', true, (select l from publicas),
   'Oi! Para receber o preço do kit de mergulho, faz o cadastro neste link e coloca quantas unidades você quer de cada peça. A nossa equipe te envia o preço pelo WhatsApp: ' || (select link from _m),
   null, null, (select j from seq), true, true);

commit;

-- Conferência:
--   select nome, ativo, prioridade, match_tipo, midias, produto, ignora_trava_card from ig_automations
--    where criado_por = 'nexus-mergulho-20261214' order by prioridade;
-- REVERTER: delete from ig_automations where criado_por = 'nexus-mergulho-20261214';
