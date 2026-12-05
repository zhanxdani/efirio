-- pgTAP: profiles: own row only, service fields locked
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
select col_default_is('profiles', 'accent', 'fuchsia'::text, 'a new profile gets the landing pink (05.12.2026)');
select is((select accent from profiles where id = '00000000-0000-0000-0000-00000000000b'), 'fuchsia', 'and a fresh row has it');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from profiles), 1, 'A sees only the own profile');
select is((select id from profiles), '00000000-0000-0000-0000-00000000000a'::uuid, 'and it is A''s');
with c as (update profiles set accent = 'fuchsia' where id = '00000000-0000-0000-0000-00000000000a' returning 1) select is((select count(*)::int from c), 1, 'A changes own accent');
with c as (update profiles set display_name = 'Aida' where id = '00000000-0000-0000-0000-00000000000b' returning 1) select is((select count(*)::int from c), 0, 'A cannot change B''s row');
select throws_ok($$update profiles set accent = 'red' where id = '00000000-0000-0000-0000-00000000000a'$$, '23514', null::text, 'accent is limited to the six colors');
select throws_ok($$update profiles set is_owner = true where id = '00000000-0000-0000-0000-00000000000a'$$, '42501', null::text, 'is_owner is not writable');
select throws_ok($$update profiles set telegram_id = 5 where id = '00000000-0000-0000-0000-00000000000a'$$, '42501', null::text, 'telegram_id is not writable');
select throws_ok($$update profiles set status = 'blocked' where id = '00000000-0000-0000-0000-00000000000a'$$, '42501', null::text, 'status is not writable');
select throws_ok($$update profiles set invites_left = 99 where id = '00000000-0000-0000-0000-00000000000a'$$, '42501', null::text, 'invites_left is not writable');
select throws_ok($$update profiles set bot_blocked = true where id = '00000000-0000-0000-0000-00000000000a'$$, '42501', null::text, 'bot_blocked is not writable');
select throws_ok($$insert into profiles (id, telegram_id) values (gen_random_uuid(), 7)$$, '42501', null::text, 'no insert');
select throws_ok($$delete from profiles where id = '00000000-0000-0000-0000-00000000000a'$$, '42501', null::text, 'no delete');
reset role;
select is((select accent from profiles where id = '00000000-0000-0000-0000-00000000000a'), 'fuchsia', 'the accent change was saved');
select is((select display_name from profiles where id = '00000000-0000-0000-0000-00000000000b'), null::text, 'B''s row is untouched');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from profiles$$, '42501', null::text, 'anon has no access');
reset role;
select * from finish();
rollback;
