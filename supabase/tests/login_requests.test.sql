-- pgTAP: login_requests: server only
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into login_requests (kind, public_id, secret_hash, expires_at, telegram_id)
values ('device', 'pub1', 'hash', now() + interval '5 minutes', 1001);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select * from login_requests$$, '42501', null::text, 'user cannot read login requests');
select throws_ok($$update login_requests set status = 'approved'$$, '42501', null::text, 'user cannot approve a login');
select throws_ok($$insert into login_requests (kind, secret_hash, expires_at) values ('link', 'x', now())$$, '42501', null::text, 'user cannot create one');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from login_requests$$, '42501', null::text, 'anon cannot read login requests');
select throws_ok($$update login_requests set status = 'approved'$$, '42501', null::text, 'anon cannot approve a login');
reset role;
select throws_ok($$insert into login_requests (kind, secret_hash, expires_at) values ('qr', 'x', now())$$, '23514', null::text, 'kind is checked');
select * from finish();
rollback;
