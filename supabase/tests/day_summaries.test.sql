-- pgTAP: day_summaries: read and delete own, no client writes, one per day, 600 chars
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into day_summaries (user_id, day, text) values
  ('00000000-0000-0000-0000-00000000000a', '2026-12-04', 'Говорили о ролике про утро.'),
  ('00000000-0000-0000-0000-00000000000b', '2026-12-04', 'summary of B');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from day_summaries), 1, 'A sees only own summaries');
select throws_ok($$insert into day_summaries (user_id, day, text) values ('00000000-0000-0000-0000-00000000000a', '2026-12-03', 'x')$$, '42501', null::text, 'client cannot add summaries (the server does)');
select throws_ok($$update day_summaries set text = 'x'$$, '42501', null::text, 'client cannot edit summaries');
with c as (delete from day_summaries where user_id = '00000000-0000-0000-0000-00000000000b' returning 1) select is((select count(*)::int from c), 0, 'A cannot delete B''s summary');
with c as (delete from day_summaries where user_id = '00000000-0000-0000-0000-00000000000a' returning 1) select is((select count(*)::int from c), 1, 'A deletes own summary');
reset role;
select is((select count(*)::int from day_summaries where user_id = '00000000-0000-0000-0000-00000000000b'), 1, 'B''s summary survived');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from day_summaries$$, '42501', null::text, 'anon has no access');
reset role;
select throws_ok($$insert into day_summaries (user_id, day, text) values ('00000000-0000-0000-0000-00000000000b', '2026-12-04', 'again')$$, '23505', null::text, 'one summary per day');
select throws_ok($$insert into day_summaries (user_id, day, text) values ('00000000-0000-0000-0000-00000000000b', '2026-12-05', repeat('я', 601))$$, '23514', null::text, 'a summary is capped at 600 chars');
select lives_ok($$insert into day_summaries (user_id, day, text) values ('00000000-0000-0000-0000-00000000000b', '2026-12-05', repeat('я', 600))$$, '600 chars fit');
delete from profiles where id = '00000000-0000-0000-0000-00000000000b';
select is((select count(*)::int from day_summaries where user_id = '00000000-0000-0000-0000-00000000000b'), 0, 'deleting the account removes the summaries');
select * from finish();
rollback;
