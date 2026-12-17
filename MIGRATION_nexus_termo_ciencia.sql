-- Banco: PRINCIPAL do SolarDoc (projeto solardoc-pro).
-- RODAR ANTES do deploy da API (api/src/routes/nexusInteresse.ts): a API passa a gravar estas 4 colunas
-- logo depois do cadastro, e sem elas o UPDATE falha (o lead ainda e salvo, mas sem o termo e o local de uso).
--
-- Lista de interesse NEXUS, termo de ciencia do minicarro (16/12/2026): a pessoa diz onde vai usar o minicarro
-- e confirma que sabe que ele ainda nao tem liberacao para rodar na rua.
--   local_uso         slugs (14): condominio, hotelaria, parque, comercio, eventos, clube, area_rural,
--                     industria, logistica, aeroporto, saude, educacao, religioso, outro
--   local_uso_outro   texto livre (ate 80), so quando local_uso tem 'outro'
--   termo_ciencia_em  hora do SERVIDOR (now()) do aceite; quem se cadastra de novo aceita de novo
--   termo_versao      versao do texto aceito (ex.: 2026-12-16)
--
-- Opcao "Minicarro sem placa para area fechada" (mesmo dia):
--   modalidade        'area_fechada' (null = cadastro do fluxo antigo)
--   quantidade        quantos minicarros, 1 a 9999 (so em USAR, objetivo 'proprio')
--   faixa_unidades    quantos pretende revender (so em REVENDER, objetivo 'revenda')
-- As CHECKs nascem junto com a coluna (ADD COLUMN IF NOT EXISTS: rodar de novo nao duplica). Nulos permitidos.
-- O objetivo ('proprio' ou 'revenda') grava na coluna que ja existe, pela funcao de sempre.
--
-- So aditiva e reexecutavel. A funcao nexus_instagram_gravar_v2 e as CHECKs nao mudam.

ALTER TABLE nexus_instagram_interesse
  ADD COLUMN IF NOT EXISTS local_uso text[],
  ADD COLUMN IF NOT EXISTS local_uso_outro text,
  ADD COLUMN IF NOT EXISTS termo_ciencia_em timestamptz,
  ADD COLUMN IF NOT EXISTS termo_versao text,
  ADD COLUMN IF NOT EXISTS modalidade text,
  ADD COLUMN IF NOT EXISTS quantidade integer CHECK (quantidade BETWEEN 1 AND 9999),
  ADD COLUMN IF NOT EXISTS faixa_unidades text
    CHECK (faixa_unidades IN ('menos_10', '10_19', '20_29', '30_49', '50_99', '100_mais'));
