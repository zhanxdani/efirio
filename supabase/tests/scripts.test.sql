-- pgTAP: scripts: read own, change only the status
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into scripts (user_id, title) values ('00000000-0000-0000-0000-00000000000a', 'Сценарий A'), ('00000000-0000-0000-0000-00000000000b', 'Сценарий B');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from scripts), 1, 'A sees only own scripts');
with c as (update scripts set status = 'shot' where user_id = '00000000-0000-0000-0000-00000000000a' returning 1) select is((select count(*)::int from c), 1, 'A marks own script shot');
with c as (update scripts set status = 'archived' where user_id = '00000000-0000-0000-0000-00000000000b' returning 1) select is((select count(*)::int from c), 0, 'A cannot change B''s script');
select throws_ok($$update scripts set status = 'writing' where user_id = '00000000-0000-0000-0000-00000000000a'$$, '42501', null::text, 'status writing is server-side');
select throws_ok($$update scripts set title = 'x' where user_id = '00000000-0000-0000-0000-00000000000a'$$, '42501', null::text, 'content is not writable');
select throws_ok($$insert into scripts (user_id, title) values ('00000000-0000-0000-0000-00000000000a', 'x')$$, '42501', null::text, 'client cannot insert');
select throws_ok($$delete from scripts$$, '42501', null::text, 'client cannot delete');
reset role;
select is((select status from scripts where user_id = '00000000-0000-0000-0000-00000000000b'), 'ready', 'B''s script is intact');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from scripts$$, '42501', null::text, 'anon has no access');
reset role;
select * from finish();
rollback;
