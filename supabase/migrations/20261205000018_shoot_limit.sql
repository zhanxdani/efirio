-- Laptop studio: reading the script aloud has its own daily limit (20 minutes), apart from the 6 voice
-- minutes of a conversation. Recognition in the studio writes usage_events stt rows with units.shoot = 1.

-- 1. The limit (owner can change it like the others).
insert into app_settings (key, value) values ('daily_shoot_seconds', '1200'::jsonb) on conflict (key) do nothing;

-- 2. Voice seconds of a conversation: as in 0011, without the studio's reading.
create or replace function voice_seconds_today(uid uuid) returns numeric language sql stable security definer set search_path = public as $$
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
    and not (e.units ? 'research')
    and not (e.units ? 'shoot')
    and e.created_at >= ((now() at time zone p.tz)::date)::timestamp at time zone p.tz
$$;
revoke all on function voice_seconds_today(uuid) from public, anon, authenticated;
grant execute on function voice_seconds_today(uuid) to service_role;

-- 3. Seconds read aloud in the studio today, by the blogger's local day.
create or replace function shoot_seconds_today(uid uuid) returns numeric language sql stable security definer set search_path = public as $$
  with p as (
    select coalesce((select timezone from profiles where id = uid), 'Asia/Bishkek') as tz
  )
  select coalesce(sum(coalesce((e.units ->> 'seconds')::numeric, 0)), 0)
  from usage_events e, p
  where e.user_id = uid
    and e.kind = 'stt'
    and e.units ? 'shoot'
    and e.created_at >= ((now() at time zone p.tz)::date)::timestamp at time zone p.tz
$$;
revoke all on function shoot_seconds_today(uuid) from public, anon, authenticated;
grant execute on function shoot_seconds_today(uuid) to service_role;
