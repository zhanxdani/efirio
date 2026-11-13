-- pgTAP: videos: only clips of accounts in own competitors
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into competitors (user_id, username) values ('00000000-0000-0000-0000-00000000000a', 'alice_fit'), ('00000000-0000-0000-0000-00000000000b', 'bob_cook');
insert into videos (platform, external_id, username, url, views) values
  ('instagram', 'v1', 'alice_fit', 'https://example.test/v1', 1000),
  ('instagram', 'v2', 'bob_cook', 'https://example.test/v2', 2000),
  ('instagram', 'v3', 'nobody', 'https://example.test/v3', 3000);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from videos), 1, 'A sees one clip');
select is((select external_id from videos), 'v1', 'the one of A''s competitor');
select throws_ok($$insert into videos (platform, external_id, username, url) values ('instagram', 'v9', 'alice_fit', 'u')$$, '42501', null::text, 'client cannot insert clips');
select throws_ok($$update videos set views = 0$$, '42501', null::text, 'client cannot change clips');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is((select external_id from videos), 'v2', 'B sees only the clip of B''s competitor');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from videos$$, '42501', null::text, 'anon has no access');
reset role;
select * from finish();
rollback;
