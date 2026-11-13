-- Efirio, stage 0: schema from SPEC §8. Later changes go into NEW migrations only (SPEC §0.3).
-- pg_cron and pg_net exist on Supabase; a plain local Postgres (scripts/local-db) lacks them, so they are optional here.
do $$
declare ext text;
begin
  foreach ext in array array['pgcrypto', 'pg_cron', 'pg_net'] loop
    if exists (select 1 from pg_available_extensions where name = ext) then
      execute format('create extension if not exists %I', ext);
    else
      raise notice 'extension % is not available here, skipped', ext;
    end if;
  end loop;
end $$;

create type user_status as enum ('active', 'blocked');

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  telegram_id bigint unique not null,
  tg_username text,
  first_name text,
  display_name text,
  assistant_name text not null default 'Эфи',
  voice_key text not null default 'v1',
  tone text not null default 'friendly' check (tone in ('strict', 'friendly', 'sarcastic')),
  accent text not null default 'lime'
    check (accent in ('lime', 'cobalt', 'violet', 'emerald', 'fuchsia', 'powder')),
  niche text,
  blog_tone text,
  ig_username text,
  locale text not null default 'ru',
  timezone text not null default 'Asia/Bishkek',
  digest_time time not null default '09:00',
  notifications boolean not null default true,
  walkie_mode boolean not null default false,
  is_owner boolean not null default false,
  status user_status not null default 'active',
  consent_at timestamptz,
  onboarded_at timestamptz,
  invited_by uuid references profiles(id),
  invite_code text,
  invites_left int not null default 3,
  bot_blocked boolean not null default false,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

create table invites (
  code text primary key check (code ~ '^[A-Z2-9]{8}$'),
  created_by uuid references profiles(id) on delete set null,
  max_uses int not null default 1 check (max_uses > 0),
  used_count int not null default 0,
  expires_at timestamptz,
  note text,
  created_at timestamptz not null default now()
);

create table login_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('device', 'link')),
  public_id text unique,
  secret_hash text not null,
  match_code text,
  user_agent text,
  telegram_id bigint,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'denied', 'used', 'expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index on login_requests (secret_hash);

create table messages (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  text text not null,
  via text not null default 'voice' check (via in ('voice', 'text', 'event')),
  scene text,
  tools jsonb,
  timings jsonb,
  created_at timestamptz not null default now()
);
create index on messages (user_id, created_at desc);

create table memory_facts (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  text text not null check (char_length(text) <= 200),
  created_at timestamptz not null default now()
);
create index on memory_facts (user_id);

create table day_status (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  day date not null,
  text text not null check (char_length(text) <= 40),
  created_at timestamptz not null default now()
);
create index on day_status (user_id, day);

create table nutrition_profiles (
  user_id uuid primary key references profiles(id) on delete cascade,
  sex text check (sex in ('female', 'male')),
  birth_year int,
  height_cm int,
  weight_kg numeric(5,1),
  activity text check (activity in ('low', 'light', 'medium', 'high')),
  goal_weight_kg numeric(5,1),
  goal_date date,
  daily_kcal int,
  coaching boolean not null default true,
  updated_at timestamptz not null default now()
);

create table food_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  day date not null,
  name text not null,
  qty numeric,
  unit text,
  kcal int not null check (kcal between 0 and 5000),
  source text not null check (source in ('voice', 'camera', 'manual')),
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index on food_log (user_id, day);

create table weight_log (
  user_id uuid not null references profiles(id) on delete cascade,
  day date not null,
  kg numeric(5,1) not null check (kg between 30 and 300),
  primary key (user_id, day)
);

create table competitors (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  platform text not null default 'instagram',
  username text not null check (username ~ '^[a-z0-9._]{1,30}$'),
  status text not null default 'active' check (status in ('active', 'not_found', 'private', 'paused')),
  last_collected_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, platform, username)
);

create table videos (
  id bigint generated always as identity primary key,
  platform text not null,
  external_id text not null,
  username text not null,
  url text not null,
  caption text,
  posted_at timestamptz,
  duration_sec int,
  views bigint,
  likes bigint,
  comments bigint,
  transcript text,
  transcript_lang text,
  transcribed_at timestamptz,
  collected_at timestamptz not null default now(),
  unique (platform, external_id)
);
create index on videos (platform, username, posted_at desc);

create table research_runs (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null check (kind in ('first', 'nightly', 'manual')),
  state text not null default 'queued'
    check (state in ('queued', 'collecting', 'transcribing', 'analyzing', 'done', 'failed')),
  apify_run_id text,
  batch_id text,
  video_ids bigint[] not null default '{}',
  stats jsonb,
  error text,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index on research_runs (user_id, started_at desc);

create table topics (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  run_id bigint references research_runs(id) on delete set null,
  day date not null,
  title text not null,
  why text not null,
  pattern text,
  color text not null check (color in ('a', 'b', 'c')),
  evidence_video_ids bigint[] not null default '{}',
  source text not null check (source in ('research', 'niche')),
  created_at timestamptz not null default now()
);
create index on topics (user_id, day desc);

create table scripts (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  topic_id bigint references topics(id) on delete set null,
  day date,
  title text not null,
  hook text not null default '',
  beats jsonb not null default '[]',
  cta text,
  duration_sec int,
  revision int not null default 1,
  history jsonb not null default '[]',
  status text not null default 'ready'
    check (status in ('writing', 'ready', 'sent', 'shot', 'archived', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on scripts (user_id, created_at desc);

create table locations (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  name text not null,
  note text,
  photo_path text,
  created_at timestamptz not null default now()
);
create index on locations (user_id);

create table jobs (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null check (kind in ('script', 'revise')),
  payload jsonb not null,
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'failed')),
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on jobs (user_id, created_at desc);

create table usage_events (
  id bigint generated always as identity primary key,
  user_id uuid references profiles(id) on delete set null,
  kind text not null check (kind in ('stt', 'llm_live', 'llm_scripts', 'llm_research', 'tts', 'apify')),
  units jsonb not null,
  cost_usd numeric(10,6) not null,
  created_at timestamptz not null default now()
);
create index on usage_events (created_at);
create index on usage_events (user_id, created_at);

create table app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table tts_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  text text not null,
  voice_key text not null,
  expires_at timestamptz not null default now() + interval '2 minutes',
  created_at timestamptz not null default now()
);
create index on tts_queue (user_id);

-- Not in SPEC §8: counters for the 10 requests/minute/IP limit on auth-* (SPEC §9.2). TODO(spec): confirm.
create table rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (key, window_start)
);
