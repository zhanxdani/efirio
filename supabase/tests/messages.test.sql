-- pgTAP: messages: read own rows, no writes from the client
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
insert into messages (user_id, role, text, via) values ('00000000-0000-0000-0000-00000000000a', 'user', 'привет', 'text');
insert into messages (user_id, role, text, via) values ('00000000-0000-0000-0000-00000000000b', 'user', 'secret of B', 'text');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from messages), 1, 'A sees only own messages rows');
select throws_ok($$insert into messages (user_id, role, text) values ('00000000-0000-0000-0000-00000000000a', 'user', 'x')$$, '42501', null::text, 'client cannot insert');
select throws_ok($$update messages set text = 'hacked'$$, '42501', null::text, 'client cannot update');
select throws_ok($$delete from messages$$, '42501', null::text, 'client cannot delete');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
select is((select count(*)::int from messages), 1, 'B sees only own messages rows');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from messages$$, '42501', null::text, 'anon has no access');
reset role;
select is((select text from messages where user_id = '00000000-0000-0000-0000-00000000000b'), 'secret of B', 'B''s message is untouched');
select * from finish();
rollback;
