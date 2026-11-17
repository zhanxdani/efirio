-- Stage 3: topics, scripts, shooting, Telegram (SPEC §4.7, §4.8, §7.5, §9.6). No new tables: topics, scripts,
-- locations and jobs exist since stage 0 with RLS.

-- 1. A `topics` job: three topics of the day with a script each, by niche (F-34, «без разбора»). Not in §8.
--    TODO(spec): §8 lists only script and revise; topics by niche take 10–40 s, so they run as a job too.
alter table jobs drop constraint if exists jobs_kind_check;
alter table jobs add constraint jobs_kind_check check (kind in ('script', 'revise', 'topics'));
create index if not exists jobs_state_idx on jobs (state, updated_at) where state in ('queued', 'running');

-- 2. The morning digest is sent once a day (F-50, §9.6.3): the day it was last sent, in the blogger's timezone.
--    Server-only: the client's column grant on profiles (stage 0) does not include it.
alter table profiles add column if not exists digest_sent_on date;

-- 3. Server-side bounds as a second line behind the Edge Functions.
alter table topics add constraint topics_title_len check (char_length(title) between 1 and 120);
alter table topics add constraint topics_why_len check (char_length(why) between 1 and 400);
alter table scripts add constraint scripts_title_len check (char_length(title) between 1 and 120);
alter table scripts add constraint scripts_beats_array check (jsonb_typeof(beats) = 'array' and jsonb_array_length(beats) <= 8);
alter table scripts add constraint scripts_history_array check (jsonb_typeof(history) = 'array' and jsonb_array_length(history) <= 5);
alter table scripts add constraint scripts_duration check (duration_sec is null or duration_sec between 5 and 180);
alter table locations add constraint locations_name_len check (char_length(name) between 1 and 60);

-- 4. Jobs by Realtime (§7.5): the client hears its own rows change (RLS still applies). Hosted projects only.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'jobs') then
    alter publication supabase_realtime add table jobs;
  end if;
end $$;

-- 5. jobs-tick once a minute (§9.6). The project URL and CRON_SECRET live in Vault (names `project_url` and
--    `cron_secret`), set on deploy, never in a migration. Without them the call is skipped. Hosted projects only:
--    a local Postgres has neither pg_cron, pg_net nor Vault.
create or replace function jobs_tick_call() returns void language plpgsql security definer set search_path = public as $$
declare
  base text;
  secret text;
begin
  if to_regclass('vault.decrypted_secrets') is null or to_regproc('net.http_post') is null then
    return;
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1' into base using 'project_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1' into secret using 'cron_secret';
  if base is null or secret is null then
    return;
  end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 55000)'
    using base || '/functions/v1/jobs-tick',
          jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', secret),
          '{}'::jsonb;
end $$;
revoke all on function jobs_tick_call() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'efirio-jobs-tick';
    perform cron.schedule('efirio-jobs-tick', '* * * * *', 'select public.jobs_tick_call()');
  end if;
end $$;

-- 6. Scripts are written by claude-opus-5-5 with server-side fallbacks (§12.2): a declined request may be served
--    by Claude Opus 5 or Opus 4.8, so their prices are needed for usage_events (claude-api skill, 17.11.2026).
update app_settings
   set value = value
     || jsonb_build_object('claude-opus-5', jsonb_build_object('in', 5.00, 'out', 25.00, 'cache_read', 0.50, 'cache_write', 6.25, 'batch_factor', 0.5))
     || jsonb_build_object('claude-opus-4-8', jsonb_build_object('in', 5.00, 'out', 25.00, 'cache_read', 0.50, 'cache_write', 6.25, 'batch_factor', 0.5)),
       updated_at = now()
 where key = 'prices';
