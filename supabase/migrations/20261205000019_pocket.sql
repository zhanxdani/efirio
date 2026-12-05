-- «Эфи в кармане» (05.12.2026): копилка идей, три сторис дня, тема из копилки, ограничения профиля, отметка «заходил».
-- Идеи и сторис пишет только сервер; блогер читает свои, удаляет идеи и отмечает сторис «снята».
-- Идеи хранятся, пока блогер их не удалит (до 100); сторис — 30 дней (уборку делает jobs-tick).

create table ideas (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  text text not null check (char_length(text) between 3 and 300),
  used_topic_id bigint references topics(id) on delete set null,
  created_at timestamptz not null default now()
);
-- ICU, чтобы регистр кириллицы сравнивался одинаково при любой локали базы.
create unique index ideas_user_text_key on ideas (user_id, lower(btrim(text) collate "und-x-icu"));
create index on ideas (user_id, created_at desc);
create trigger ideas_cap before insert on ideas
  for each row execute function enforce_row_cap(100);

alter table ideas enable row level security;
grant select, delete on ideas to authenticated;
create policy ideas_select on ideas for select to authenticated using (user_id = auth.uid());
create policy ideas_delete on ideas for delete to authenticated using (user_id = auth.uid());

alter table topics add column idea_id bigint references ideas(id) on delete set null;

create table stories (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  day date not null,
  n smallint not null check (n between 1 and 3),
  topic_id bigint references topics(id) on delete set null,
  show text not null check (char_length(show) <= 80),
  text text not null check (char_length(text) between 1 and 160),
  status text not null default 'ready' check (status in ('ready', 'shot')),
  created_at timestamptz not null default now(),
  unique (user_id, day, n)
);

alter table stories enable row level security;
grant select on stories to authenticated;
grant update (status) on stories to authenticated;
create policy stories_select on stories for select to authenticated using (user_id = auth.uid());
create policy stories_update on stories for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Те же правила, что у update_profile в голосе: имена до 40 символов, голос — один из трёх ключей.
alter table profiles
  add constraint profiles_assistant_name_len check (char_length(assistant_name) between 1 and 40),
  add constraint profiles_display_name_len check (display_name is null or char_length(display_name) <= 40),
  add constraint profiles_voice_key_known check (voice_key in ('v1', 'v2', 'v3'));

-- Приложение отмечает «заходил» само (мама может открыть и ничего не сказать). Только себе, не чаще раза в 10 минут.
create function touch_seen() returns void language sql security definer set search_path = public as $$
  update profiles set last_seen_at = now()
  where id = auth.uid() and (last_seen_at is null or last_seen_at < now() - interval '10 minutes')
$$;
revoke all on function touch_seen() from public, anon;
grant execute on function touch_seen() to authenticated;
