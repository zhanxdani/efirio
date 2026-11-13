-- Grants and RLS (SPEC §8.1). Supabase grants everything on public tables to anon/authenticated by default:
-- take it all back, then give the client only what the table in §8.1 allows.
alter table profiles enable row level security;
alter table invites enable row level security;
alter table login_requests enable row level security;
alter table messages enable row level security;
alter table memory_facts enable row level security;
alter table day_status enable row level security;
alter table nutrition_profiles enable row level security;
alter table food_log enable row level security;
alter table weight_log enable row level security;
alter table competitors enable row level security;
alter table videos enable row level security;
alter table research_runs enable row level security;
alter table topics enable row level security;
alter table scripts enable row level security;
alter table locations enable row level security;
alter table jobs enable row level security;
alter table usage_events enable row level security;
alter table app_settings enable row level security;
alter table tts_queue enable row level security;
alter table rate_limits enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
-- Future tables must not be open by default either (a new table needs its own grants and policies).
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- profiles: read and change your own row, except telegram_id, is_owner, status, invites_left and the other service fields.
-- TODO(spec): consent_at, onboarded_at, invited_by, invite_code, bot_blocked, last_seen_at are also server-only here
-- (stricter than §8.1): onboarding saves through app-actions (§9.5).
grant select on profiles to authenticated;
grant update (display_name, assistant_name, voice_key, tone, accent, niche, blog_tone, ig_username,
              locale, timezone, digest_time, notifications, walkie_mode) on profiles to authenticated;
create policy profiles_select on profiles for select to authenticated using (id = auth.uid());
create policy profiles_update on profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- read-only for the client
grant select on messages, day_status, nutrition_profiles, weight_log, research_runs, topics, jobs to authenticated;
create policy messages_select on messages for select to authenticated using (user_id = auth.uid());
create policy day_status_select on day_status for select to authenticated using (user_id = auth.uid());
create policy nutrition_profiles_select on nutrition_profiles for select to authenticated using (user_id = auth.uid());
create policy weight_log_select on weight_log for select to authenticated using (user_id = auth.uid());
create policy research_runs_select on research_runs for select to authenticated using (user_id = auth.uid());
create policy topics_select on topics for select to authenticated using (user_id = auth.uid());
create policy jobs_select on jobs for select to authenticated using (user_id = auth.uid());

-- memory_facts: read and delete your own
grant select, delete on memory_facts to authenticated;
create policy memory_facts_select on memory_facts for select to authenticated using (user_id = auth.uid());
create policy memory_facts_delete on memory_facts for delete to authenticated using (user_id = auth.uid());

-- food_log: read your own, mark your own entry deleted (only deleted_at is writable)
grant select on food_log to authenticated;
grant update (deleted_at) on food_log to authenticated;
create policy food_log_select on food_log for select to authenticated using (user_id = auth.uid());
create policy food_log_update on food_log for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- competitors, locations: read, add, delete your own (caps by trigger; status and photo_path are server-side)
grant select, delete on competitors, locations to authenticated;
grant insert (user_id, platform, username) on competitors to authenticated;
grant insert (user_id, name, note) on locations to authenticated;
create policy competitors_select on competitors for select to authenticated using (user_id = auth.uid());
create policy competitors_insert on competitors for insert to authenticated with check (user_id = auth.uid());
create policy competitors_delete on competitors for delete to authenticated using (user_id = auth.uid());
create policy locations_select on locations for select to authenticated using (user_id = auth.uid());
create policy locations_insert on locations for insert to authenticated with check (user_id = auth.uid());
create policy locations_delete on locations for delete to authenticated using (user_id = auth.uid());
grant usage on sequence competitors_id_seq, locations_id_seq to authenticated;

-- videos: only clips of accounts in your own competitors
grant select on videos to authenticated;
create policy videos_select on videos for select to authenticated using (
  exists (
    select 1 from competitors c
    where c.user_id = auth.uid() and c.platform = videos.platform and c.username = videos.username
  )
);

-- scripts: read your own, change only the status (ready / shot / archived)
grant select on scripts to authenticated;
grant update (status) on scripts to authenticated;
create policy scripts_select on scripts for select to authenticated using (user_id = auth.uid());
create policy scripts_update on scripts for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and status in ('ready', 'shot', 'archived'));

-- invites, login_requests, usage_events, app_settings, tts_queue, rate_limits: RLS on, no policies, no grants.

-- Storage: private bucket for places (SPEC §8.2). The client reads own files; writing is server-only.
insert into storage.buckets (id, name, public) values ('locations', 'locations', false)
on conflict (id) do nothing;
create policy locations_objects_select on storage.objects for select to authenticated
  using (bucket_id = 'locations' and (storage.foldername(name))[1] = auth.uid()::text);
