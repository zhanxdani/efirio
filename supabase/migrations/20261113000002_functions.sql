-- Functions and triggers (SPEC §8.1). Client-callable ones run as the invoker, so RLS applies.
-- Server-only ones are security definer and executable by service_role only.

create function set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger nutrition_profiles_touch before update on nutrition_profiles
  for each row execute function set_updated_at();
create trigger scripts_touch before update on scripts
  for each row execute function set_updated_at();
create trigger jobs_touch before update on jobs
  for each row execute function set_updated_at();
create trigger research_runs_touch before update on research_runs
  for each row execute function set_updated_at();

-- Per-user caps: competitors <= 10 (F-44), locations <= 10 (F-40), memory facts <= 50 (F-54).
create function enforce_row_cap() returns trigger language plpgsql security definer set search_path = public as $$
declare
  cap int := tg_argv[0]::int;
  n int;
begin
  execute format('select count(*) from %I.%I where user_id = $1', tg_table_schema, tg_table_name)
    into n using new.user_id;
  if n >= cap then
    raise exception 'limit reached: % allows at most % rows per user', tg_table_name, cap
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger competitors_cap before insert on competitors
  for each row execute function enforce_row_cap(10);
create trigger locations_cap before insert on locations
  for each row execute function enforce_row_cap(10);
create trigger memory_facts_cap before insert on memory_facts
  for each row execute function enforce_row_cap(50);

create function is_owner() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.is_owner from profiles p where p.id = auth.uid()), false)
$$;

-- Invoker: the caller sees only what RLS lets them see (own profile), service_role sees all.
create function user_day(uid uuid) returns date language sql stable as $$
  select (now() at time zone coalesce((select p.timezone from profiles p where p.id = uid), 'Asia/Bishkek'))::date
$$;

create function ration_today() returns jsonb language sql stable as $$
  with np as (
    select daily_kcal, coaching from nutrition_profiles where user_id = auth.uid()
  ), fl as (
    select id, name, qty, unit, kcal, source, created_at
    from food_log
    where user_id = auth.uid() and day = user_day(auth.uid()) and deleted_at is null
    order by created_at
  ), tot as (
    select coalesce(sum(kcal), 0)::int as eaten from fl
  )
  select jsonb_build_object(
    'daily_kcal', (select case when coaching then daily_kcal end from np),
    'coaching', coalesce((select coaching from np), true),
    'eaten', (select eaten from tot),
    'remaining', (select case when coaching and daily_kcal is not null then daily_kcal - (select eaten from tot) end from np),
    'entries', coalesce((select jsonb_agg(to_jsonb(fl)) from fl), '[]'::jsonb)
  )
$$;

-- Server-only helpers for limits (SPEC §10.4) and the monthly cap (§4.12).
create function voice_seconds_today(uid uuid) returns numeric language sql stable security definer set search_path = public as $$
  with p as (
    select coalesce((select timezone from profiles where id = uid), 'Asia/Bishkek') as tz
  )
  select coalesce(sum(
    case e.kind
      when 'stt' then coalesce((e.units ->> 'seconds')::numeric, 0)
      when 'tts' then coalesce((e.units ->> 'chars')::numeric, 0) / 15
      else 0
    end), 0)
  from usage_events e, p
  where e.user_id = uid
    and e.created_at >= ((now() at time zone p.tz)::date)::timestamp at time zone p.tz
$$;

-- TODO(spec): the month is counted in UTC (the cap is shared by everyone, so no single user timezone applies).
create function month_spend_usd() returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(cost_usd), 0)
  from usage_events
  where created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'
$$;

-- Atomic invite redemption: increments used_count only if the code is valid.
create function redeem_invite(p_code text) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  inv invites;
begin
  update invites
     set used_count = used_count + 1
   where code = p_code
     and (expires_at is null or expires_at > now())
     and used_count < max_uses
  returning * into inv;
  if found then
    return jsonb_build_object('result', 'ok', 'created_by', inv.created_by);
  end if;
  select * into inv from invites where code = p_code;
  if not found then
    return jsonb_build_object('result', 'not_found');
  elsif inv.expires_at is not null and inv.expires_at <= now() then
    return jsonb_build_object('result', 'expired');
  end if;
  return jsonb_build_object('result', 'used_up');
end $$;

-- Fixed-window counter: true while the caller is within p_max hits per window.
create function rate_limit_hit(p_key text, p_max int, p_window_sec int default 60) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_sec) * p_window_sec);
  n int;
begin
  insert into rate_limits as r (key, window_start, hits) values (p_key, w, 1)
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning hits into n;
  if n = 1 then
    delete from rate_limits where window_start < now() - interval '1 hour';
  end if;
  return n <= p_max;
end $$;

revoke all on function voice_seconds_today(uuid), month_spend_usd(), redeem_invite(text),
  rate_limit_hit(text, int, int), enforce_row_cap() from public, anon, authenticated;
grant execute on function voice_seconds_today(uuid), month_spend_usd(), redeem_invite(text),
  rate_limit_hit(text, int, int) to service_role;
revoke all on function is_owner(), user_day(uuid), ration_today() from public, anon;
grant execute on function is_owner(), user_day(uuid), ration_today() to authenticated, service_role;
