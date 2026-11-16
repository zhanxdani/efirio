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
-- migration 0009: values the server would never write are refused by the table too
select throws_ok($$update nutrition_profiles set height_cm = 3 where user_id = '00000000-0000-0000-0000-00000000000a'$$, '23514', null::text, 'height is 100..250');
select throws_ok($$update nutrition_profiles set daily_kcal = 800 where user_id = '00000000-0000-0000-0000-00000000000a'$$, '23514', null::text, 'the norm is never below the 1200 kcal floor');
select throws_ok($$update nutrition_profiles set weight_kg = 12 where user_id = '00000000-0000-0000-0000-00000000000a'$$, '23514', null::text, 'weight is 30..300');
select throws_ok($$update nutrition_profiles set goal_weight_kg = 400 where user_id = '00000000-0000-0000-0000-00000000000a'$$, '23514', null::text, 'goal weight is 30..300');
select lives_ok($$update nutrition_profiles set daily_kcal = null, goal_weight_kg = null where user_id = '00000000-0000-0000-0000-00000000000a'$$, 'an incomplete profile has no norm');
select * from finish();
rollback;
