-- Stage 4: competitor research (SPEC §4.9, §9.6.2, §10.6). No new tables: competitors, videos and research_runs
-- exist since stage 0 with RLS; the username format and the cap of 10 are already checked there.

-- 1. Transcribing competitors' reels (§4.9 F-47) is recognition too, but not the blogger's own voice: it must not
--    use up daily_voice_seconds (§10.4). Such usage rows carry units.research = 1 and are left out here.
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
    and e.created_at >= ((now() at time zone p.tz)::date)::timestamp at time zone p.tz
$$;
revoke all on function voice_seconds_today(uuid) from public, anon, authenticated;
grant execute on function voice_seconds_today(uuid) to service_role;

-- 2. jobs-tick advances every unfinished run by one step a minute (§9.6): find them quickly.
create index if not exists research_runs_open_idx on research_runs (state, updated_at)
  where state in ('queued', 'collecting', 'transcribing', 'analyzing');

-- 3. Strong reels are found by the median views of each account (§10.6).
create index if not exists videos_account_idx on videos (platform, username, views);
