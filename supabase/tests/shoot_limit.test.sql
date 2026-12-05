-- pgTAP: the daily shoot limit (laptop studio, migration 0018): reading in the studio has its own 20 minutes
-- and does not use up the voice minutes of a conversation.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select shoot_seconds_today('00000000-0000-0000-0000-00000000000a')$$, '42501', null::text, 'shoot_seconds_today is server-only');
reset role;

insert into usage_events (user_id, kind, units, cost_usd) values
  ('00000000-0000-0000-0000-00000000000a', 'stt', '{"seconds": 40}', 0.002),
  ('00000000-0000-0000-0000-00000000000a', 'stt', '{"seconds": 90, "shoot": 1}', 0.005),
  ('00000000-0000-0000-0000-00000000000a', 'tts', '{"chars": 300}', 0.03);
-- yesterday's shoot, by the blogger's local day (Asia/Bishkek by default)
insert into usage_events (user_id, kind, units, cost_usd, created_at) values
  ('00000000-0000-0000-0000-00000000000a', 'stt', '{"seconds": 500, "shoot": 1}', 0.03,
   ((now() at time zone 'Asia/Bishkek')::date)::timestamp at time zone 'Asia/Bishkek' - interval '1 minute');

set local role service_role;
select is(voice_seconds_today('00000000-0000-0000-0000-00000000000a'), 60::numeric, 'voice seconds: 40 s of speech + 300 chars / 15, the shoot is not counted');
select is(shoot_seconds_today('00000000-0000-0000-0000-00000000000a'), 90::numeric, 'shoot seconds: only today''s reading in the studio');
reset role;

select is((select value from app_settings where key = 'daily_shoot_seconds'), '1200'::jsonb, 'the shoot limit is 20 minutes a day');

select * from finish();
rollback;
