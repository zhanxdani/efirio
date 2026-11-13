-- pgTAP: topics: read own rows, no writes from the client
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into topics (user_id, day, title, why, color, source) values ('00000000-0000-0000-0000-00000000000a', current_date, 'Утро блогера', 'потому что', 'a', 'niche');
insert into topics (user_id, day, title, why, color, source) values ('00000000-0000-0000-0000-00000000000b', current_date, 'Topic of B', 'why', 'b', 'niche');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from topics), 1, 'A sees only own topics rows');
select throws_ok($$insert into topics (user_id, day, title, why, color, source) values ('00000000-0000-0000-0000-00000000000a', current_date, 't', 'w', 'a', 'niche')$$, '42501', null::text, 'client cannot insert');
select throws_ok($$update topics set title = 'x'$$, '42501', null::text, 'client cannot update');
select throws_ok($$delete from topics$$, '42501', null::text, 'client cannot delete');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is((select count(*)::int from topics), 1, 'B sees only own topics rows');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from topics$$, '42501', null::text, 'anon has no access');
reset role;
select throws_ok($$insert into topics (user_id, day, title, why, color, source) values ('00000000-0000-0000-0000-00000000000a', current_date, 't', 'w', 'z', 'niche')$$, '23514', null::text, 'color is a, b or c');
select * from finish();
rollback;
