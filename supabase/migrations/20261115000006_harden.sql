-- Fixes from the Supabase security advisor on the first hosted run (15.11.2026).
-- 1. pg_net landed in schema public; it is not relocatable, so drop and recreate it in schema extensions.
--    Nothing uses it yet (scheduled jobs come in later stages). A local Postgres lacks pg_net: skip there.
do $$
begin
  if exists (select 1 from pg_extension e join pg_namespace n on n.oid = e.extnamespace
             where e.extname = 'pg_net' and n.nspname = 'public') then
    drop extension pg_net;
    create schema if not exists extensions;
    create extension pg_net with schema extensions;
  end if;
end $$;

-- 2. Pin search_path on the functions that did not set it.
alter function set_updated_at() set search_path = public;
alter function user_day(uuid) set search_path = public;
alter function ration_today() set search_path = public;
