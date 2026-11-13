-- pgTAP: competitors: own rows, add/delete by the client, cap of 10
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into competitors (user_id, username) values ('00000000-0000-0000-0000-00000000000b', 'bob_cook');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select lives_ok($$insert into competitors (user_id, username) values ('00000000-0000-0000-0000-00000000000a', 'alice_fit')$$, 'A adds a competitor');
select is((select count(*)::int from competitors), 1, 'A sees only own competitors');
select throws_ok($$insert into competitors (user_id, username) values ('00000000-0000-0000-0000-00000000000b', 'someone')$$, '42501', null::text, 'A cannot add a competitor for B');
select throws_ok($$insert into competitors (user_id, username, status) values ('00000000-0000-0000-0000-00000000000a', 'other', 'paused')$$, '42501', null::text, 'status is server-side');
select throws_ok($$insert into competitors (user_id, username) values ('00000000-0000-0000-0000-00000000000a', 'Bad Name')$$, '23514', null::text, 'username format is checked');
select throws_ok($$insert into competitors (user_id, username) values ('00000000-0000-0000-0000-00000000000a', 'alice_fit')$$, '23505', null::text, 'no duplicates');
select throws_ok($$update competitors set username = 'x'$$, '42501', null::text, 'no update');
with c as (delete from competitors where user_id = '00000000-0000-0000-0000-00000000000b' returning 1) select is((select count(*)::int from c), 0, 'A cannot delete B''s competitor');
with c as (delete from competitors where user_id = '00000000-0000-0000-0000-00000000000a' returning 1) select is((select count(*)::int from c), 1, 'A deletes own competitor');
reset role;
select is((select count(*)::int from competitors where user_id = '00000000-0000-0000-0000-00000000000b'), 1, 'B''s competitor survived');
insert into competitors (user_id, username) select '00000000-0000-0000-0000-00000000000a', 'acc' || g from generate_series(1, 10) g;
select throws_ok($$insert into competitors (user_id, username) values ('00000000-0000-0000-0000-00000000000a', 'eleventh')$$, '23514', null::text, 'the 11th competitor is rejected');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from competitors$$, '42501', null::text, 'anon has no access');
reset role;
select * from finish();
rollback;
