-- Local dev data only (supabase db reset). Production defaults live in migrations, not here.
-- A dev invite for trying /start inv_DEVINV22 against a local bot.
insert into invites (code, max_uses, note) values ('DEVINV22', 5, 'local dev') on conflict do nothing;
