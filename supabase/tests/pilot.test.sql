-- pgTAP: этап 5 — owner_users и month_spend_by_kind только для сервера; удаление профиля не упирается в приглашённых
begin;
select no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@t.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id, first_name) values ('00000000-0000-0000-0000-00000000000a', 1001, 'Айгерим');
insert into profiles (id, telegram_id, first_name, invited_by) values ('00000000-0000-0000-0000-00000000000b', 1002, 'Бакыт', '00000000-0000-0000-0000-00000000000a');
insert into usage_events (user_id, kind, units, cost_usd, created_at) values
  ('00000000-0000-0000-0000-00000000000a', 'stt', '{"seconds": 90}', 0.009, now()),
  ('00000000-0000-0000-0000-00000000000a', 'tts', '{"chars": 450}', 0.018, now()),
  ('00000000-0000-0000-0000-00000000000a', 'stt', '{"seconds": 600, "research": 1}', 0.06, now()),
  ('00000000-0000-0000-0000-00000000000a', 'stt', '{"seconds": 1000}', 0.1, now() - interval '8 days'),
  ('00000000-0000-0000-0000-00000000000a', 'apify', '{"results": 30}', 0.078, now()),
  ('00000000-0000-0000-0000-00000000000a', 'llm_live', '{"in": 1000, "out": 100}', 0.0002, now() - interval '40 days');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select * from owner_users()$$, '42501', null::text, 'owner_users is server-only');
select throws_ok($$select * from month_spend_by_kind()$$, '42501', null::text, 'month_spend_by_kind is server-only');
reset role;
set local role anon;
select throws_ok($$select * from owner_users()$$, '42501', null::text, 'anon cannot call owner_users');
reset role;

-- голос за 7 дней: 90 с распознавания + 450 символов озвучки / 15 = 120 с; разбор и старые записи не считаются
select is((select voice_seconds_7d from owner_users() where telegram_id = 1001), 120::numeric, 'voice for 7 days without research');
select is((select spend_month_usd from owner_users() where telegram_id = 1002), 0::numeric, 'no usage: zero spend');
select is((select usd from month_spend_by_kind() where kind = 'apify'), 0.078::numeric, 'spend by kind');
select is((select count(*)::int from month_spend_by_kind() where kind = 'llm_live'), (select count(*)::int from usage_events where kind = 'llm_live' and created_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'), 'old months are left out');

-- /delete: профиль пригласившего удаляется, у приглашённого ссылка обнуляется
delete from auth.users where id = '00000000-0000-0000-0000-00000000000a';
select is((select count(*)::int from profiles where id = '00000000-0000-0000-0000-00000000000a'), 0, 'the profile is deleted with the auth user');
select is((select invited_by from profiles where telegram_id = 1002), null::uuid, 'the invited profile stays, invited_by is null');
select is((select count(*)::int from usage_events where user_id is null), 6, 'usage stays for the spend, without the user');
select * from finish();
rollback;
