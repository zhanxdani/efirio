-- pgTAP: nutrition_profiles: read own rows, no writes from the client
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into nutrition_profiles (user_id, daily_kcal, weight_kg) values ('00000000-0000-0000-0000-00000000000a', 1800, 62.5);
insert into nutrition_profiles (user_id, daily_kcal, weight_kg) values ('00000000-0000-0000-0000-00000000000b', 2100, 80.0);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from nutrition_profiles), 1, 'A sees only own nutrition_profiles rows');
select throws_ok($$insert into nutrition_profiles (user_id, daily_kcal) values ('00000000-0000-0000-0000-00000000000a', 99999)$$, '42501', null::text, 'client cannot insert');
select throws_ok($$update nutrition_profiles set daily_kcal = 99999, coaching = true$$, '42501', null::text, 'client cannot update');
select throws_ok($$delete from nutrition_profiles$$, '42501', null::text, 'client cannot delete');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is((select count(*)::int from nutrition_profiles), 1, 'B sees only own nutrition_profiles rows');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from nutrition_profiles$$, '42501', null::text, 'anon has no access');
reset role;
select is((select daily_kcal from nutrition_profiles where user_id = '00000000-0000-0000-0000-00000000000a'), 1800, 'the server-computed norm cannot be rewritten by the client');
select * from finish();
rollback;
