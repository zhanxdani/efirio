-- pgTAP: usage_events: server only
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into usage_events (user_id, kind, units, cost_usd) values ('00000000-0000-0000-0000-00000000000a', 'tts', '{"chars": 10}', 0.0004);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select * from usage_events$$, '42501', null::text, 'user cannot read');
select throws_ok($$insert into usage_events (user_id, kind, units, cost_usd) values ('00000000-0000-0000-0000-00000000000a', 'tts', '{}', 0)$$, '42501', null::text, 'user cannot insert');
select throws_ok($$delete from usage_events$$, '42501', null::text, 'user cannot delete');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from usage_events$$, '42501', null::text, 'anon cannot read');
reset role;
select * from finish();
rollback;
