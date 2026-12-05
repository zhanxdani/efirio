-- pgTAP: functions: ration_today, user_day, is_owner, limits, invites, rate limit
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);

update profiles set is_owner = true where id = '00000000-0000-0000-0000-00000000000b';
insert into nutrition_profiles (user_id, daily_kcal) values ('00000000-0000-0000-0000-00000000000a', 1800), ('00000000-0000-0000-0000-00000000000b', 2400);
insert into food_log (user_id, day, name, kcal, source) values
  ('00000000-0000-0000-0000-00000000000a', (now() at time zone 'Asia/Bishkek')::date, 'плов', 600, 'voice'),
  ('00000000-0000-0000-0000-00000000000a', (now() at time zone 'Asia/Bishkek')::date, 'чай', 20, 'voice'),
  ('00000000-0000-0000-0000-00000000000a', (now() at time zone 'Asia/Bishkek')::date, 'убрано', 999, 'voice'),
  ('00000000-0000-0000-0000-00000000000b', (now() at time zone 'Asia/Bishkek')::date, 'steak of B', 900, 'voice');
update food_log set deleted_at = now() where name = 'убрано';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is(ration_today() ->> 'eaten', '620', 'ration_today: eaten sums only own, not-deleted entries');
select is(ration_today() ->> 'remaining', '1180', 'ration_today: remaining = norm - eaten');
select is(jsonb_array_length(ration_today() -> 'entries'), 2, 'ration_today: two entries');
select is(is_owner(), false, 'A is not an owner');
select is(user_day('00000000-0000-0000-0000-00000000000a'), (now() at time zone 'Asia/Bishkek')::date, 'user_day follows the profile timezone');
select throws_ok($$select voice_seconds_today('00000000-0000-0000-0000-00000000000a')$$, '42501', null::text, 'voice_seconds_today is server-only');
select throws_ok($$select text_messages_today('00000000-0000-0000-0000-00000000000a')$$, '42501', null::text, 'text_messages_today is server-only');
select throws_ok($$select month_spend_usd()$$, '42501', null::text, 'month_spend_usd is server-only');
select throws_ok($$select redeem_invite('ABCDEFGH')$$, '42501', null::text, 'redeem_invite is server-only');
select throws_ok($$select rate_limit_hit('k', 1, 60)$$, '42501', null::text, 'rate_limit_hit is server-only');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is(is_owner(), true, 'B is an owner');
select is(ration_today() ->> 'eaten', '900', 'ration_today for B counts only B');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select ration_today()$$, '42501', null::text, 'anon cannot call ration_today');
reset role;

-- coaching off: no norm, no remaining (SPEC 10.3)
update nutrition_profiles set coaching = false where user_id = '00000000-0000-0000-0000-00000000000a';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is(ration_today() -> 'remaining', 'null'::jsonb, 'coaching off: no remaining');
select is(ration_today() ->> 'eaten', '620', 'coaching off: neutral logging still counts');
reset role;

-- limits (service side)
insert into usage_events (user_id, kind, units, cost_usd) values
  ('00000000-0000-0000-0000-00000000000a', 'stt', '{"seconds": 40}', 0.004),
  ('00000000-0000-0000-0000-00000000000a', 'tts', '{"chars": 300}', 0.012),
  ('00000000-0000-0000-0000-00000000000a', 'llm_live', '{"in": 100, "out": 50}', 0.001),
  ('00000000-0000-0000-0000-00000000000b', 'stt', '{"seconds": 500}', 0.05);
insert into messages (user_id, role, text, via) values
  ('00000000-0000-0000-0000-00000000000a', 'user', 'раз', 'text'), ('00000000-0000-0000-0000-00000000000a', 'user', 'два', 'text'), ('00000000-0000-0000-0000-00000000000a', 'assistant', 'ответ', 'text');
insert into messages (user_id, role, text, via, created_at) values ('00000000-0000-0000-0000-00000000000a', 'user', 'вчера', 'text', now() - interval '2 days');
-- spoken turns are counted in voice seconds, not in text messages (migration 0007)
insert into messages (user_id, role, text, via) values ('00000000-0000-0000-0000-00000000000a', 'user', 'сказано голосом', 'voice');
set local role service_role;
select is(voice_seconds_today('00000000-0000-0000-0000-00000000000a'), 60::numeric, 'voice_seconds_today: 40 s of speech + 300 chars / 15 = 60');
select is(voice_seconds_today('00000000-0000-0000-0000-00000000000b'), 500::numeric, 'voice_seconds_today is per user');
-- migration 0011: transcribing competitors' reels does not use up the blogger's voice limit
reset role;
insert into usage_events (user_id, kind, units, cost_usd) values ('00000000-0000-0000-0000-00000000000a', 'stt', '{"seconds": 90, "research": 1}', 0);
set local role service_role;
select is(voice_seconds_today('00000000-0000-0000-0000-00000000000a'), 60::numeric, 'research transcripts are not voice seconds');
select is(text_messages_today('00000000-0000-0000-0000-00000000000a'), 2, 'text_messages_today counts only today''s typed user messages of A');
select is((select (value ->> 'stt_per_min')::numeric from app_settings where key = 'prices'), 0.0034, 'STT price is the Scribe v3 one');
select is(text_messages_today('00000000-0000-0000-0000-00000000000b'), 0, 'text_messages_today is per user');
select is(month_spend_usd(), 0.067::numeric, 'month_spend_usd sums the month');
reset role;
insert into usage_events (user_id, kind, units, cost_usd, created_at)
  values ('00000000-0000-0000-0000-00000000000a', 'stt', '{"seconds": 999}', 99, now() - interval '70 days');
set local role service_role;
select is(month_spend_usd(), 0.067::numeric, 'old events are outside the month');
select is(voice_seconds_today('00000000-0000-0000-0000-00000000000a'), 60::numeric, 'old events are outside the day');
reset role;

-- invites
insert into invites (code, created_by, max_uses, expires_at) values
  ('GOODCODE', '00000000-0000-0000-0000-00000000000a', 2, null),
  ('OLDCODE2', '00000000-0000-0000-0000-00000000000a', 5, now() - interval '1 hour');
set local role service_role;
select is(redeem_invite('GOODCODE') ->> 'result', 'ok', 'invite: first use');
select is(redeem_invite('GOODCODE') ->> 'created_by', '00000000-0000-0000-0000-00000000000a', 'invite: returns the creator');
select is(redeem_invite('GOODCODE') ->> 'result', 'used_up', 'invite: used up after max_uses');
select is(redeem_invite('OLDCODE2') ->> 'result', 'expired', 'invite: expired');
select is(redeem_invite('NOSUCH22') ->> 'result', 'not_found', 'invite: unknown code');
reset role;
select is((select used_count from invites where code = 'GOODCODE'), 2, 'invite: counter stopped at max_uses');
select is((select used_count from invites where code = 'OLDCODE2'), 0, 'invite: expired code was not counted');

-- rate limit: 10 per minute per key
set local role service_role;
select is((select count(*)::int from generate_series(1, 12) g where rate_limit_hit('auth-start:9.9.9.9', 10, 60)), 10, 'rate limit: 10 hits pass, the rest do not');
select is(rate_limit_hit('auth-start:8.8.8.8', 10, 60), true, 'rate limit: another key has its own window');
-- windows longer than the hour of cleanup (night summaries: a day; cap notes: 40 days; /announce: 30 days)
select is((select count(*)::int from generate_series(1, 5) g where rate_limit_hit('summary:u:2026-12-04', 3, 86400)), 3, 'a day window holds: 3 pass, the rest do not');
select is((select count(*)::int from generate_series(1, 3) g where rate_limit_hit('cap:2026-12:50', 1, 3456000)), 1, 'a 40-day window holds: once');
select is(rate_limit_hit('auth-start:7.7.7.7', 10, 60), true, 'a new key cleans up');
select is((select hits from rate_limits where key = 'summary:u:2026-12-04'), 5, 'the day row survives the cleanup of another key');
reset role;
insert into rate_limits (key, window_start, hits, expires_at) values ('old', now() - interval '2 hours', 1, now() - interval '1 hour');
set local role service_role;
select is(rate_limit_hit('auth-start:6.6.6.6', 10, 60), true, 'another new key');
reset role;
select is((select count(*)::int from rate_limits where key = 'old'), 0, 'an expired row is cleaned up');

select * from finish();
rollback;
