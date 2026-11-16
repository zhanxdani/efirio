-- pgTAP: app_settings: server only
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
select 1;
-- migration 0008: three voices, each with an ElevenLabs id (SPEC §17.2)
select is((select count(*)::int from app_settings s, jsonb_each(s.value) v where s.key = 'voices' and v.value ->> 'voice_id' is not null), 3, 'three voices have an ElevenLabs id');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select * from app_settings$$, '42501', null::text, 'user cannot read');
select throws_ok($$insert into app_settings (key, value) values ('monthly_cap_usd', '1000') on conflict (key) do update set value = excluded.value$$, '42501', null::text, 'user cannot insert');
select throws_ok($$delete from app_settings$$, '42501', null::text, 'user cannot delete');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from app_settings$$, '42501', null::text, 'anon cannot read');
reset role;
select * from finish();
rollback;
