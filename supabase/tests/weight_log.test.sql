-- pgTAP: weight_log: read own rows, no writes from the client
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into weight_log (user_id, day, kg) values ('00000000-0000-0000-0000-00000000000a', current_date, 62.5);
insert into weight_log (user_id, day, kg) values ('00000000-0000-0000-0000-00000000000b', current_date, 80.0);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from weight_log), 1, 'A sees only own weight_log rows');
select throws_ok($$insert into weight_log (user_id, day, kg) values ('00000000-0000-0000-0000-00000000000a', current_date, 60)$$, '42501', null::text, 'client cannot insert');
select throws_ok($$update weight_log set kg = 1$$, '42501', null::text, 'client cannot update');
select throws_ok($$delete from weight_log$$, '42501', null::text, 'client cannot delete');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is((select count(*)::int from weight_log), 1, 'B sees only own weight_log rows');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from weight_log$$, '42501', null::text, 'anon has no access');
reset role;
select throws_ok($$insert into weight_log (user_id, day, kg) values ('00000000-0000-0000-0000-00000000000a', current_date - 1, 10)$$, '23514', null::text, 'weight range is 30-300');
select * from finish();
rollback;
