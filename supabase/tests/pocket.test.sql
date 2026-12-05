-- pgTAP: «Эфи в кармане» (миграция 0019): ideas, stories, topics.idea_id, ограничения profiles, touch_seen()
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);

-- ideas
insert into ideas (user_id, text) values
  ('00000000-0000-0000-0000-00000000000a', 'снять утро с малышом'),
  ('00000000-0000-0000-0000-00000000000a', 'рецепт овсянки в банке'),
  ('00000000-0000-0000-0000-00000000000b', 'idea of B');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from ideas), 2, 'A sees only own ideas');
select throws_ok($$insert into ideas (user_id, text) values ('00000000-0000-0000-0000-00000000000a', 'новая идея')$$, '42501', null::text, 'client cannot add ideas (the server does)');
select throws_ok($$update ideas set text = 'x'$$, '42501', null::text, 'client cannot edit ideas');
with c as (delete from ideas where user_id = '00000000-0000-0000-0000-00000000000b' returning 1) select is((select count(*)::int from c), 0, 'A cannot delete B''s idea');
with c as (delete from ideas where text = 'рецепт овсянки в банке' returning 1) select is((select count(*)::int from c), 1, 'A deletes own idea');
reset role;
select is((select count(*)::int from ideas where user_id = '00000000-0000-0000-0000-00000000000b'), 1, 'B''s idea survived');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from ideas$$, '42501', null::text, 'anon has no access to ideas');
reset role;
select throws_ok($$insert into ideas (user_id, text) values ('00000000-0000-0000-0000-00000000000a', '  СНЯТЬ утро с малышом ')$$, '23505', null::text, 'the same idea (case and edge spaces aside) is stored once');
select throws_ok($$insert into ideas (user_id, text) values ('00000000-0000-0000-0000-00000000000a', 'аб')$$, '23514', null::text, 'an idea has at least 3 chars');
select throws_ok($$insert into ideas (user_id, text) values ('00000000-0000-0000-0000-00000000000a', repeat('я', 301))$$, '23514', null::text, 'an idea is capped at 300 chars');
select lives_ok($$insert into ideas (user_id, text) select '00000000-0000-0000-0000-00000000000b', 'idea ' || g from generate_series(1, 99) g$$, '100 ideas fit');
select throws_ok($$insert into ideas (user_id, text) values ('00000000-0000-0000-0000-00000000000b', 'one too many')$$, '23514', null::text, 'the 101st idea is refused');

-- topics.idea_id
insert into topics (user_id, day, title, why, color, source, idea_id)
  select '00000000-0000-0000-0000-00000000000a', '2026-12-05', 'Утро с малышом', 'почему', 'a', 'niche', id from ideas where text = 'снять утро с малышом';
update ideas set used_topic_id = (select id from topics where title = 'Утро с малышом') where text = 'снять утро с малышом';
select is((select used_topic_id is not null from ideas where text = 'снять утро с малышом'), true, 'an idea points at the topic it became');
delete from ideas where text = 'снять утро с малышом';
select is((select idea_id from topics where title = 'Утро с малышом'), null::bigint, 'deleting the idea keeps the topic, idea_id goes null');

-- stories
insert into stories (user_id, day, n, show, text) values
  ('00000000-0000-0000-0000-00000000000a', '2026-12-05', 1, 'Кофе на подоконнике', 'Доброе утро, это мой первый кофе за день.'),
  ('00000000-0000-0000-0000-00000000000b', '2026-12-05', 1, 'B show', 'B text');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from stories), 1, 'A sees only own stories');
select throws_ok($$insert into stories (user_id, day, n, show, text) values ('00000000-0000-0000-0000-00000000000a', '2026-12-05', 2, 's', 't')$$, '42501', null::text, 'client cannot add stories (the server does)');
select throws_ok($$update stories set text = 'x'$$, '42501', null::text, 'client cannot edit story text');
with c as (update stories set status = 'shot' where user_id = '00000000-0000-0000-0000-00000000000a' returning 1) select is((select count(*)::int from c), 1, 'A marks own story shot');
with c as (update stories set status = 'shot' where user_id = '00000000-0000-0000-0000-00000000000b' returning 1) select is((select count(*)::int from c), 0, 'A cannot mark B''s story');
select throws_ok($$update stories set status = 'done'$$, '23514', null::text, 'status is ready or shot');
reset role;
select is((select status from stories where user_id = '00000000-0000-0000-0000-00000000000b'), 'ready', 'B''s story untouched');
select throws_ok($$insert into stories (user_id, day, n, show, text) values ('00000000-0000-0000-0000-00000000000a', '2026-12-05', 4, 's', 't')$$, '23514', null::text, 'three stories a day: n is 1..3');
select throws_ok($$insert into stories (user_id, day, n, show, text) values ('00000000-0000-0000-0000-00000000000a', '2026-12-05', 1, 's', 't')$$, '23505', null::text, 'one story per (day, n)');
select throws_ok($$insert into stories (user_id, day, n, show, text) values ('00000000-0000-0000-0000-00000000000a', '2026-12-05', 2, repeat('я', 81), 't')$$, '23514', null::text, 'show is capped at 80 chars');
select throws_ok($$insert into stories (user_id, day, n, show, text) values ('00000000-0000-0000-0000-00000000000a', '2026-12-05', 2, 's', repeat('я', 161))$$, '23514', null::text, 'text is capped at 160 chars');
select throws_ok($$insert into stories (user_id, day, n, show, text) values ('00000000-0000-0000-0000-00000000000a', '2026-12-05', 2, 's', '')$$, '23514', null::text, 'text is not empty');

-- profiles checks
select throws_ok($$update profiles set assistant_name = repeat('я', 41) where id = '00000000-0000-0000-0000-00000000000a'$$, '23514', null::text, 'assistant_name is at most 40 chars');
select throws_ok($$update profiles set assistant_name = '' where id = '00000000-0000-0000-0000-00000000000a'$$, '23514', null::text, 'assistant_name is not empty');
select throws_ok($$update profiles set voice_key = 'v9' where id = '00000000-0000-0000-0000-00000000000a'$$, '23514', null::text, 'voice_key is one of v1..v3');
select lives_ok($$update profiles set display_name = repeat('я', 40) where id = '00000000-0000-0000-0000-00000000000a'$$, 'display_name of 40 chars fits');
select throws_ok($$update profiles set display_name = repeat('я', 41) where id = '00000000-0000-0000-0000-00000000000a'$$, '23514', null::text, 'display_name is at most 40 chars');

-- touch_seen()
update profiles set last_seen_at = null;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select lives_ok($$select touch_seen()$$, 'A calls touch_seen');
reset role;
select is((select last_seen_at is not null from profiles where id = '00000000-0000-0000-0000-00000000000a'), true, 'touch_seen sets A''s last_seen_at');
select is((select last_seen_at from profiles where id = '00000000-0000-0000-0000-00000000000b'), null::timestamptz, 'B is not touched');
update profiles set last_seen_at = now() - interval '5 minutes' where id = '00000000-0000-0000-0000-00000000000a';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select touch_seen();
reset role;
select is((select last_seen_at < now() - interval '4 minutes' from profiles where id = '00000000-0000-0000-0000-00000000000a'), true, 'within 10 minutes the second call changes nothing');
update profiles set last_seen_at = now() - interval '11 minutes' where id = '00000000-0000-0000-0000-00000000000a';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select touch_seen();
reset role;
select is((select last_seen_at > now() - interval '1 minute' from profiles where id = '00000000-0000-0000-0000-00000000000a'), true, 'after 10 minutes it moves again');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select touch_seen()$$, '42501', null::text, 'anon cannot call touch_seen');
reset role;

-- cascade
delete from profiles where id = '00000000-0000-0000-0000-00000000000b';
select is((select count(*)::int from ideas where user_id = '00000000-0000-0000-0000-00000000000b'), 0, 'deleting the account removes ideas');
select is((select count(*)::int from stories where user_id = '00000000-0000-0000-0000-00000000000b'), 0, 'deleting the account removes stories');
select * from finish();
rollback;
