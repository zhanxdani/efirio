-- Stage 1 (voice). SPEC §4.12, §10.4, §10.5.
-- 1. Spoken turns count toward daily_voice_seconds, not toward daily_text_messages: count only typed messages.
create or replace function text_messages_today(uid uuid) returns int language sql stable security definer set search_path = public as $$
  with p as (
    select coalesce((select timezone from profiles where id = uid), 'Asia/Bishkek') as tz
  )
  select count(*)::int
  from messages m, p
  where m.user_id = uid
    and m.role = 'user'
    and m.via = 'text'
    and m.created_at >= ((now() at time zone p.tz)::date)::timestamp at time zone p.tz
$$;
revoke all on function text_messages_today(uuid) from public, anon, authenticated;
grant execute on function text_messages_today(uuid) to service_role;

-- 2. Recognition price checked 16.11.2026: ElevenLabs Scribe v3 (batch) is $0.20 per audio hour = $0.00333 per minute
--    (SPEC §10.5 had an estimate of 0.004–0.007). Rounded up. Flash v2.5 stays $0.04 per 1000 characters.
update app_settings
   set value = jsonb_set(value, '{stt_per_min}', '0.0034'::jsonb), updated_at = now()
 where key = 'prices';
