-- «Умная Эфи» (05.12.2026, F-54a): короткая сводка каждого дня разговора, чтобы Эфи помнила вчерашнее.
-- Пишет только сервер (jobs-tick ночью), хранится 7 дней (уборку делает jobs-tick), блогер видит и удаляет свои.
create table day_summaries (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  day date not null,
  text text not null check (char_length(text) <= 600),
  created_at timestamptz not null default now(),
  unique (user_id, day)
);
create index on day_summaries (user_id, day desc);

alter table day_summaries enable row level security;
grant select, delete on day_summaries to authenticated;
create policy day_summaries_select on day_summaries for select to authenticated using (user_id = auth.uid());
create policy day_summaries_delete on day_summaries for delete to authenticated using (user_id = auth.uid());
