-- pgTAP: invites: server only
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into invites (code, created_by) values ('ABCDEFGH', '00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select * from invites$$, '42501', null::text, 'user cannot read invites');
select throws_ok($$insert into invites (code) values ('ZZZZZZZZ')$$, '42501', null::text, 'user cannot create invites');
select throws_ok($$update invites set max_uses = 99$$, '42501', null::text, 'user cannot change invites');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from invites$$, '42501', null::text, 'anon cannot read invites');
reset role;
select throws_ok($$insert into invites (code) values ('abc')$$, '23514', null::text, 'code format is enforced (8 chars from A-Z2-9)');
select * from finish();
rollback;
