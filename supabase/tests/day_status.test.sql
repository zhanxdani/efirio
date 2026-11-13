-- pgTAP: day_status: read own rows, no writes from the client
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into day_status (user_id, day, text) values ('00000000-0000-0000-0000-00000000000a', current_date, 'снимаю утром');
insert into day_status (user_id, day, text) values ('00000000-0000-0000-0000-00000000000b', current_date, 'status of B');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from day_status), 1, 'A sees only own day_status rows');
select throws_ok($$insert into day_status (user_id, day, text) values ('00000000-0000-0000-0000-00000000000a', current_date, 'x')$$, '42501', null::text, 'client cannot insert');
select throws_ok($$update day_status set text = 'x'$$, '42501', null::text, 'client cannot update');
select throws_ok($$delete from day_status$$, '42501', null::text, 'client cannot delete');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is((select count(*)::int from day_status), 1, 'B sees only own day_status rows');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from day_status$$, '42501', null::text, 'anon has no access');
reset role;
select throws_ok($$insert into day_status (user_id, day, text) values ('00000000-0000-0000-0000-00000000000a', current_date, repeat('я', 41))$$, '23514', null::text, 'status is capped at 40 chars');
select * from finish();
rollback;
