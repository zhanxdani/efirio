-- Этап 5 «Пилот» (SPEC §15): удаление аккаунта (/delete, F-52, N-8) и сводки для основателя (/users, /stats, F-60).

-- 1. Удаление профиля не должно упираться в тех, кого он пригласил: ссылка обнуляется.
alter table profiles drop constraint profiles_invited_by_fkey;
alter table profiles add constraint profiles_invited_by_fkey
  foreign key (invited_by) references profiles(id) on delete set null;

-- 2. /users: имя, последний вход, минуты голоса за 7 дней (без расшифровок разбора, как в voice_seconds_today)
--    и расход за месяц (месяц в UTC, как month_spend_usd).
create function owner_users() returns table (
  id uuid,
  telegram_id bigint,
  tg_username text,
  first_name text,
  display_name text,
  status user_status,
  is_owner boolean,
  last_seen_at timestamptz,
  created_at timestamptz,
  voice_seconds_7d numeric,
  spend_month_usd numeric
) language sql stable security definer set search_path = public as $$
  select p.id, p.telegram_id, p.tg_username, p.first_name, p.display_name, p.status, p.is_owner, p.last_seen_at, p.created_at,
    coalesce((
      select sum(case e.kind
                   when 'stt' then coalesce((e.units ->> 'seconds')::numeric, 0)
                   when 'tts' then coalesce((e.units ->> 'chars')::numeric, 0) / 15
                   else 0
                 end)
      from usage_events e
      where e.user_id = p.id and not (e.units ? 'research') and e.created_at >= now() - interval '7 days'
    ), 0),
    coalesce((
      select sum(e.cost_usd)
      from usage_events e
      where e.user_id = p.id and e.created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'
    ), 0)
  from profiles p
  order by p.created_at
$$;

-- 3. /stats: расход за месяц по статьям.
create function month_spend_by_kind() returns table (kind text, usd numeric)
language sql stable security definer set search_path = public as $$
  select e.kind::text, sum(e.cost_usd)
  from usage_events e
  where e.created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'
  group by e.kind
  order by 2 desc
$$;

-- Только сервер (service_role), как остальные служебные функции (миграция 0002).
revoke all on function owner_users(), month_spend_by_kind() from public, anon, authenticated;
grant execute on function owner_users(), month_spend_by_kind() to service_role;
