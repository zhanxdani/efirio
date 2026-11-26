-- Доступ к демо (SPEC F-1, F-7a, F-7b, F-7c): коды из 6 символов, привязка кода к аккаунту,
-- заявки с лендинга, которые основатель решает кнопками в боте.

-- Новые коды: 6 символов без похожих букв (нет I и O). Старые 8-символьные коды остаются в силе.
alter table invites drop constraint invites_code_check;
alter table invites add constraint invites_code_check check (code ~ '^([A-Z2-9]{8}|[A-HJ-NP-Z2-9]{6})$');

-- Кто вошёл по коду: код от основателя рассчитан на одного человека.
alter table invites
  add column used_by uuid references profiles(id) on delete set null,
  add column used_at timestamptz;

create table access_requests (
  id uuid primary key default gen_random_uuid(),
  telegram_id bigint not null,
  tg_username text,
  first_name text,
  about text check (char_length(about) <= 500),
  status text not null default 'asked' check (status in ('asked', 'pending', 'approved', 'rejected')),
  invite_code text references invites(code) on delete set null,
  decided_by bigint,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
-- У человека одна открытая заявка.
create unique index access_requests_one_open on access_requests (telegram_id) where status in ('asked', 'pending');
create index access_requests_pending on access_requests (created_at) where status = 'pending';

-- RLS on, no policies, no grants: только Edge Functions (service_role).
alter table access_requests enable row level security;
