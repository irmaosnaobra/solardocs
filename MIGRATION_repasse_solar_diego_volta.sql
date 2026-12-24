-- 24/12/2026, ordem do dono: o Diego volta para a divisao do solar (leads acima de R$ 800). O card de SOLAR dele NAO circula
-- mais no repasse de 12h: antes de 24/12 ia para o Thiago (fila Thiago <-> Diego), e agora o Diego e' dono de verdade desses leads.
--
-- O QUE MUDA: 'Diego' entra em dono_fixo (era array['Giovanna','Nilce','Thiago']). Efeitos:
--   * card do Diego (solar, ou qualquer outro que nao seja eletroposto): so' para o relogio (repassar_em = null);
--   * eletroposto: SEM MUDANCA. O ramo `eh_ep` (22/09/2026) ja' faz o eletroposto de todo mundo so' parar o relogio, entao
--     o card de eletroposto do Diego se comporta igual antes e depois (a fila Thiago/Diego so' valia para o que nao e' eletroposto);
--   * Giovanna, Nilce e Thiago: sem mudanca.
-- Base: a ultima versao, MIGRATION_repasse_solar_thiago_nao_circula.sql (16/12/2026; as outras MIGRATION_repasse_* sao de 14/08, 17/08 e 03/10).
-- A unica diferenca no corpo da funcao e' 'Diego' em dono_fixo (mais comentarios).
-- COMO DESFAZER: reaplicar MIGRATION_repasse_solar_thiago_nao_circula.sql (dono_fixo volta a ['Giovanna','Nilce','Thiago']).
-- NAO APLICADA: o dono aplica no Supabase do Gerador. Antes, conferir o prosrc vivo (a versao de 16/12 tinha md5 8df2baa33dc855b80e77f52ed4424195):
--   select md5(prosrc) from pg_proc where proname='processar_repasses';
-- Conferir depois: select position('''Diego''' in prosrc) > 0 from pg_proc where proname='processar_repasses';

CREATE OR REPLACE FUNCTION public.processar_repasses()
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
declare
  fila        text[];
  dono_fixo   text[] := array['Giovanna','Nilce','Thiago','Diego'];
  eh_ep       boolean;
  r           record;
  idx         int;
  proximo     text;
  hora_orig   time;
  hoje_sp     date := (now() at time zone 'America/Sao_Paulo')::date;
  dia_alvo    date;
  novo_quando timestamptz;
  carimbo     text;
  n           int := 0;
begin
  for r in
    select * from public.agendamentos
    where status='agendado' and repassar_em is not null and repassar_em <= now()
    for update skip locked
  loop
    -- CARTEIRA QUE NAO CIRCULA (ordem do Thiago: Giovanna em 11/09/2026, Nilce em
    -- 15/09/2026, Thiago em 16/12/2026, Diego em 24/12/2026). Vem ANTES da fila de proposito: quem esta
    -- com eles sai por VENDA ou por PERDIDO, nunca por robo.
    if r.vendedor_nome = any(dono_fixo) then
      update public.agendamentos set repassar_em = null where id = r.id;
      continue;
    end if;

    eh_ep := coalesce(r.created_by,'') like '%eletroposto%';

    -- ELETROPOSTO NAO CIRCULA MAIS (22/09/2026). So' para o relogio e sai. O
    -- trigger `set_repassar_em` continua armando a coluna em cada mudanca de
    -- status/quando, e e' aqui que ela morre: um lugar so', em vez de cada robo
    -- ter que lembrar de zerar depois de mexer na ficha.
    if eh_ep then
      update public.agendamentos set repassar_em = null where id = r.id;
      continue;
    end if;

    fila  := array['Thiago','Diego'];

    idx := array_position(fila, r.vendedor_nome);
    if idx is not null then
      -- Fila Thiago <-> Diego: SEM USO desde 24/12/2026 (os dois sao dono fixo); fica so' como rede de seguranca.
      proximo := fila[ (idx % array_length(fila,1)) + 1 ];
    else
      -- Quem nao faz solar: nao circula, so para o relogio.
      update public.agendamentos set repassar_em = null where id = r.id;
      continue;
    end if;

    hora_orig := (r.quando at time zone 'America/Sao_Paulo')::time;
    dia_alvo := public.proximo_dia_util(hoje_sp);
    novo_quando := public.slot_dia_util(proximo, dia_alvo, hora_orig);

    if novo_quando is null then
      update public.agendamentos set repassar_em = now() + interval '1 hour' where id = r.id;
      continue;
    end if;

    carimbo := to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM HH24"h"MI');

    begin
      update public.agendamentos
      set vendedor_nome    = proximo,
          quando           = novo_quando,
          status           = 'agendado',
          repassar_em      = public.proximo_horario_comercial(novo_quando + interval '12 hour'),
          lembrete_3h_at   = null, lembrete_1h_at = null,
          lembrete_5min_at = null, confirmacao_at = null,
          historico = ('[' || carimbo || ' · Sistema] 🔁 Repasse automático: '
                       || r.vendedor_nome || ' → ' || proximo
                       || ' (sem ação em 12h).')
                      || case when r.historico is not null and r.historico <> ''
                              then E'\n\n' || r.historico else '' end
      where id = r.id;
      n := n + 1;
    exception when unique_violation then
      update public.agendamentos set repassar_em = now() + interval '15 minute' where id = r.id;
    end;
  end loop;

  return n;
end;
$function$;
