-- pgTAP: access_requests (заявки в демо) и привязка кода к аккаунту: только сервер
begin;
select no_plan();

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@t.local');
insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-00000000000a', 1001);
insert into access_requests (telegram_id, about, status) values (5001, 'ig @blog, мама', 'pending');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select throws_ok($$select * from access_requests$$, '42501', null::text, 'user cannot read requests');
select throws_ok($$insert into access_requests (telegram_id) values (1001)$$, '42501', null::text, 'user cannot create requests');
select throws_ok($$update access_requests set status = 'approved'$$, '42501', null::text, 'user cannot decide requests');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from access_requests$$, '42501', null::text, 'anon cannot read requests');
select throws_ok($$insert into access_requests (telegram_id) values (7)$$, '42501', null::text, 'anon cannot create requests');
reset role;

-- одна открытая заявка на человека; после решения можно подать новую
select throws_ok($$insert into access_requests (telegram_id) values (5001)$$, '23505', null::text, 'one open request per person');
update access_requests set status = 'rejected' where telegram_id = 5001;
select lives_ok($$insert into access_requests (telegram_id) values (5001)$$, 'a new request after a decision');
select throws_ok($$insert into access_requests (telegram_id, status) values (5002, 'maybe')$$, '23514', null::text, 'status is checked');

-- коды: 6 символов без I и O, старые 8 символов, привязка к аккаунту
select lives_ok($$insert into invites (code) values ('K7MP3Q')$$, '6-char code is accepted');
select lives_ok($$insert into invites (code) values ('ABCDEFGH')$$, 'old 8-char code is accepted');
select throws_ok($$insert into invites (code) values ('KIMP3Q')$$, '23514', null::text, 'no I in new codes');
select throws_ok($$insert into invites (code) values ('k7mp3q')$$, '23514', null::text, 'lowercase is rejected');
update invites set used_by = '00000000-0000-0000-0000-00000000000a', used_at = now() where code = 'K7MP3Q';
select is((select used_by from invites where code = 'K7MP3Q'), '00000000-0000-0000-0000-00000000000a'::uuid, 'code is bound to the account');
select * from finish();
rollback;
