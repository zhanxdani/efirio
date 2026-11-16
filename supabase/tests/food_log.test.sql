-- pgTAP: food_log: read own, mark own entry deleted, nothing else
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into food_log (user_id, day, name, kcal, source) values ('00000000-0000-0000-0000-00000000000a', current_date, 'плов', 450, 'voice'), ('00000000-0000-0000-0000-00000000000b', current_date, 'pizza of B', 800, 'voice');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from food_log), 1, 'A sees only own entries');
with c as (update food_log set deleted_at = now() where user_id = '00000000-0000-0000-0000-00000000000b' returning 1) select is((select count(*)::int from c), 0, 'A cannot delete B''s entry');
select throws_ok($$update food_log set kcal = 1 where user_id = '00000000-0000-0000-0000-00000000000a'$$, '42501', null::text, 'kcal is not writable');
select throws_ok($$insert into food_log (user_id, day, name, kcal, source) values ('00000000-0000-0000-0000-00000000000a', current_date, 'x', 1, 'manual')$$, '42501', null::text, 'client cannot create entries (the server does)');
select throws_ok($$delete from food_log$$, '42501', null::text, 'client cannot hard-delete');
with c as (update food_log set deleted_at = now() where user_id = '00000000-0000-0000-0000-00000000000a' returning 1) select is((select count(*)::int from c), 1, 'A marks own entry deleted');
reset role;
select is((select count(*)::int from food_log where user_id = '00000000-0000-0000-0000-00000000000b' and deleted_at is null), 1, 'B''s entry is intact');
select throws_ok($$insert into food_log (user_id, day, name, kcal, source) values ('00000000-0000-0000-0000-00000000000a', current_date, 'x', 5001, 'manual')$$, '23514', null::text, 'kcal is 0-5000');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from food_log$$, '42501', null::text, 'anon has no access');
reset role;
-- migration 0009
select throws_ok($$insert into food_log (user_id, day, name, kcal, source) values ('00000000-0000-0000-0000-00000000000a', current_date, '', 10, 'manual')$$, '23514', null::text, 'name is required');
select throws_ok($$insert into food_log (user_id, day, name, qty, kcal, source) values ('00000000-0000-0000-0000-00000000000a', current_date, 'x', 0, 10, 'manual')$$, '23514', null::text, 'qty is positive');
select throws_ok($$insert into food_log (user_id, day, name, unit, kcal, source) values ('00000000-0000-0000-0000-00000000000a', current_date, 'x', repeat('u', 21), 10, 'manual')$$, '23514', null::text, 'unit is up to 20 characters');
select * from finish();
rollback;
