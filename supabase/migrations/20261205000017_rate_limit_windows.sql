-- rate_limit_hit kept only an hour of rows: every first hit of a key deleted rows whose window started over an hour ago,
-- so windows longer than an hour (a day for night summaries and demo requests, 30 days for /announce, 40 days for the
-- cap notes) never held. Each row now carries its own expiry; the cleanup deletes only expired rows.
alter table rate_limits add column expires_at timestamptz;
update rate_limits set expires_at = window_start + interval '1 hour';
alter table rate_limits alter column expires_at set not null;
create index on rate_limits (expires_at);

create or replace function rate_limit_hit(p_key text, p_max int, p_window_sec int default 60) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_sec) * p_window_sec);
  n int;
begin
  insert into rate_limits as r (key, window_start, hits, expires_at) values (p_key, w, 1, w + make_interval(secs => p_window_sec))
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning hits into n;
  if n = 1 then
    delete from rate_limits where expires_at < now();
  end if;
  return n <= p_max;
end $$;
