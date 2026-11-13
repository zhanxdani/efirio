-- pgTAP: memory_facts: read and delete own, no writes, 50 per user
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into memory_facts (user_id, text) values ('00000000-0000-0000-0000-00000000000a', 'не ест глютен'), ('00000000-0000-0000-0000-00000000000b', 'fact of B');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from memory_facts), 1, 'A sees only own facts');
select throws_ok($$insert into memory_facts (user_id, text) values ('00000000-0000-0000-0000-00000000000a', 'x')$$, '42501', null::text, 'client cannot add facts (the model does)');
select throws_ok($$update memory_facts set text = 'x'$$, '42501', null::text, 'client cannot edit facts');
with c as (delete from memory_facts where user_id = '00000000-0000-0000-0000-00000000000b' returning 1) select is((select count(*)::int from c), 0, 'A cannot delete B''s fact');
with c as (delete from memory_facts where user_id = '00000000-0000-0000-0000-00000000000a' returning 1) select is((select count(*)::int from c), 1, 'A deletes own fact');
reset role;
select is((select count(*)::int from memory_facts where user_id = '00000000-0000-0000-0000-00000000000b'), 1, 'B''s fact survived');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from memory_facts$$, '42501', null::text, 'anon has no access');
reset role;
insert into memory_facts (user_id, text) select '00000000-0000-0000-0000-00000000000a', 'f' || g from generate_series(1, 50) g;
select throws_ok($$insert into memory_facts (user_id, text) values ('00000000-0000-0000-0000-00000000000a', 'one too many')$$, '23514', null::text, 'the 51st fact is rejected');
select throws_ok($$insert into memory_facts (user_id, text) values ('00000000-0000-0000-0000-00000000000b', repeat('я', 201))$$, '23514', null::text, 'a fact is capped at 200 chars');
select * from finish();
rollback;
