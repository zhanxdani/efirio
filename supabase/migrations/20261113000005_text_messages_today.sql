-- Daily text-message limit (SPEC §4.12, F-57): user messages since local midnight in the user's timezone.
create function text_messages_today(uid uuid) returns int language sql stable security definer set search_path = public as $$
  with p as (
    select coalesce((select timezone from profiles where id = uid), 'Asia/Bishkek') as tz
  )
  select count(*)::int
  from messages m, p
  where m.user_id = uid
    and m.role = 'user'
    and m.created_at >= ((now() at time zone p.tz)::date)::timestamp at time zone p.tz
$$;

revoke all on function text_messages_today(uuid) from public, anon, authenticated;
grant execute on function text_messages_today(uuid) to service_role;
