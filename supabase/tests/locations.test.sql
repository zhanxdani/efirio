-- pgTAP: locations: own rows, add/delete by the client, cap of 10
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into locations (user_id, name) values ('00000000-0000-0000-0000-00000000000b', 'кухня B');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select lives_ok($$insert into locations (user_id, name) values ('00000000-0000-0000-0000-00000000000a', 'кухня у окна')$$, 'A adds a place');
select is((select count(*)::int from locations), 1, 'A sees only own places');
select throws_ok($$insert into locations (user_id, name) values ('00000000-0000-0000-0000-00000000000b', 'x')$$, '42501', null::text, 'A cannot add a place for B');
select throws_ok($$insert into locations (user_id, name, photo_path) values ('00000000-0000-0000-0000-00000000000a', 'x', 'p.jpg')$$, '42501', null::text, 'photo_path is server-side');
select throws_ok($$update locations set name = 'x'$$, '42501', null::text, 'no update');
with c as (delete from locations where user_id = '00000000-0000-0000-0000-00000000000b' returning 1) select is((select count(*)::int from c), 0, 'A cannot delete B''s place');
with c as (delete from locations where user_id = '00000000-0000-0000-0000-00000000000a' returning 1) select is((select count(*)::int from c), 1, 'A deletes own place');
reset role;
select is((select count(*)::int from locations where user_id = '00000000-0000-0000-0000-00000000000b'), 1, 'B''s place survived');
insert into locations (user_id, name) select '00000000-0000-0000-0000-00000000000a', 'p' || g from generate_series(1, 10) g;
select throws_ok($$insert into locations (user_id, name) values ('00000000-0000-0000-0000-00000000000a', 'eleventh')$$, '23514', null::text, 'the 11th place is rejected');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from locations$$, '42501', null::text, 'anon has no access');
reset role;
select * from finish();
rollback;
