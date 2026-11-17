-- pgTAP: jobs: read own rows, no writes from the client
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into jobs (user_id, kind, payload) values ('00000000-0000-0000-0000-00000000000a', 'script', '{}');
insert into jobs (user_id, kind, payload) values ('00000000-0000-0000-0000-00000000000b', 'script', '{}');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from jobs), 1, 'A sees only own jobs rows');
select throws_ok($$insert into jobs (user_id, kind, payload) values ('00000000-0000-0000-0000-00000000000a', 'script', '{}')$$, '42501', null::text, 'client cannot insert');
select throws_ok($$update jobs set state = 'done'$$, '42501', null::text, 'client cannot update');
select throws_ok($$delete from jobs$$, '42501', null::text, 'client cannot delete');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is((select count(*)::int from jobs), 1, 'B sees only own jobs rows');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from jobs$$, '42501', null::text, 'anon has no access');
reset role;

-- migration 0010: a topics job, and only the known kinds
select lives_ok($$insert into jobs (user_id, kind, payload) values ('00000000-0000-0000-0000-00000000000a', 'topics', '{}')$$, 'topics is a job kind');
select throws_ok($$insert into jobs (user_id, kind, payload) values ('00000000-0000-0000-0000-00000000000a', 'mine', '{}')$$, '23514', null::text, 'unknown kinds are refused');
-- digest_sent_on is server-only
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select throws_ok($$update profiles set digest_sent_on = current_date$$, '42501', null::text, 'client cannot set digest_sent_on');
select throws_ok($$select jobs_tick_call()$$, '42501', null::text, 'client cannot call jobs_tick_call');
reset role;
select lives_ok($$select jobs_tick_call()$$, 'jobs_tick_call is a no-op without Vault and pg_net');
-- content bounds
insert into topics (user_id, day, title, why, color, source) values ('00000000-0000-0000-0000-00000000000a', current_date, 'Тема', 'Почему', 'a', 'niche');
select throws_ok($$insert into topics (user_id, day, title, why, color, source) values ('00000000-0000-0000-0000-00000000000a', current_date, '', 'x', 'a', 'niche')$$, '23514', null::text, 'empty topic title is refused');
select throws_ok($$insert into scripts (user_id, title, beats) values ('00000000-0000-0000-0000-00000000000a', 'T', '{}'::jsonb)$$, '23514', null::text, 'beats must be an array');
select throws_ok($$insert into scripts (user_id, title, duration_sec) values ('00000000-0000-0000-0000-00000000000a', 'T', 999)$$, '23514', null::text, 'duration is bounded');

select * from finish();
rollback;
