-- How many shop-style pictures each account asked for per day. The pictures are drawn by a service with a daily free
-- allowance that all accounts share (supabase/functions/shop-photo), so no single account may use it up.
-- The table lives in the schema that the API does not expose, and is reached only through the function.
create table private.shop_photo_uses (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  count int not null,
  primary key (user_id, day)
);
alter table private.shop_photo_uses enable row level security;

-- Counts one picture for the signed-in user. False when today's are used up.
create function public.take_shop_photo() returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  today date := (now() at time zone 'utc')::date; -- as the service counts
  n int;
begin
  if uid is null then
    raise exception 'not signed in';
  end if;
  delete from private.shop_photo_uses where user_id = uid and day < today;
  insert into private.shop_photo_uses as u (user_id, day, count) values (uid, today, 1)
    on conflict (user_id, day) do update set count = u.count + 1 where u.count < 60
    returning count into n;
  return n is not null;
end $$;

revoke execute on function public.take_shop_photo() from public, anon;
grant execute on function public.take_shop_photo() to authenticated;
