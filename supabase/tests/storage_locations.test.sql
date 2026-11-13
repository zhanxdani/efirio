-- pgTAP: storage: bucket locations is private, own folder only
-- Two users: A (...0a) and B (...0b). Checks run as `authenticated` with A's or B's claims; `reset role` returns to the superuser.
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local'), ('00000000-0000-0000-0000-00000000000b', 'b@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001), ('00000000-0000-0000-0000-00000000000b', 1002);
select is((select public from storage.buckets where id = 'locations'), false, 'bucket locations is private');
insert into storage.objects (bucket_id, name) values ('locations', '00000000-0000-0000-0000-00000000000a/1.jpg'), ('locations', '00000000-0000-0000-0000-00000000000b/2.jpg');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select is((select count(*)::int from storage.objects where bucket_id = 'locations'), 1, 'A sees only own files');
select is((select name from storage.objects where bucket_id = 'locations'), '00000000-0000-0000-0000-00000000000a/1.jpg', 'in own folder');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('locations', '00000000-0000-0000-0000-00000000000a/3.jpg')$$, '42501', null::text, 'client cannot upload (server-only)');
reset role;
select * from finish();
rollback;
