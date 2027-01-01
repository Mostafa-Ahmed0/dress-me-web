-- Isolation and sync-rule tests. Each check raises an exception on failure; the run stops at the first.
\set ON_ERROR_STOP on
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');

create function pg_temp.as_user(u text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(u, ''), false);
  execute 'set role ' || case when u is null then 'anon' else 'authenticated' end;
end $$;
create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as $$
begin
  if not ok then raise exception 'FAILED: %', what; end if;
  raise notice 'ok - %', what;
end $$;

-- A writes an item, an outfit, a wear and a profile.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.items (user_id, id, data, photo_path, modified_at)
  values ('00000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', '{"name":"navy tee"}', '00000000-0000-0000-0000-00000000000a/11111111-1111-1111-1111-111111111111.jpg', '2026-12-01 10:00+00');
insert into public.outfits (user_id, id, data, modified_at) values ('00000000-0000-0000-0000-00000000000a', gen_random_uuid(), '{}', now());
insert into public.wears (user_id, id, data, modified_at) values ('00000000-0000-0000-0000-00000000000a', gen_random_uuid(), '{}', now());
insert into public.ratings (user_id, id, data, modified_at) values ('00000000-0000-0000-0000-00000000000a', gen_random_uuid(), '{}', now());
insert into public.profiles (user_id, data, modified_at) values ('00000000-0000-0000-0000-00000000000a', '{}', now());
insert into storage.objects (bucket_id, name) values ('photos', '00000000-0000-0000-0000-00000000000a/11111111-1111-1111-1111-111111111111.jpg');
select pg_temp.expect((select count(*) from public.items) = 1, 'owner sees own item');
reset role;

-- B sees and changes nothing of A's.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect((select count(*) from public.items) = 0, 'other user sees no items');
select pg_temp.expect((select count(*) from public.outfits) + (select count(*) from public.wears) + (select count(*) from public.ratings) + (select count(*) from public.profiles) = 0, 'other user sees no outfits, wears, thumbs or profile');
select pg_temp.expect((select count(*) from storage.objects) = 0, 'other user sees no photos');
update public.items set data = '{"name":"hacked"}', modified_at = now() + interval '1 minute';
delete from public.items;
delete from storage.objects;
do $$ begin
  insert into public.items (user_id, id, data, modified_at) values ('00000000-0000-0000-0000-00000000000a', gen_random_uuid(), '{}', now());
  raise exception 'FAILED: insert as another user was allowed';
exception when insufficient_privilege then raise notice 'ok - cannot insert rows for another user';
end $$;
do $$ begin
  insert into storage.objects (bucket_id, name) values ('photos', '00000000-0000-0000-0000-00000000000a/x.jpg');
  raise exception 'FAILED: upload into another user''s folder was allowed';
exception when insufficient_privilege then raise notice 'ok - cannot upload into another user''s folder';
end $$;
insert into storage.objects (bucket_id, name) values ('photos', '00000000-0000-0000-0000-00000000000b/22222222-2222-2222-2222-222222222222.jpg');
insert into storage.objects (bucket_id, name) values ('photos', '00000000-0000-0000-0000-00000000000b/22222222-2222-2222-2222-222222222222.shop');
do $$ begin
  insert into storage.objects (bucket_id, name) values ('photos', '00000000-0000-0000-0000-00000000000a/22222222-2222-2222-2222-222222222222.shop');
  raise exception 'FAILED: a shop picture in another user''s folder was allowed';
exception when insufficient_privilege then raise notice 'ok - no shop picture in another user''s folder';
end $$;
do $$ begin
  insert into storage.objects (bucket_id, name) values ('photos', '00000000-0000-0000-0000-00000000000b/anything.jpg');
  raise exception 'FAILED: a name that is no item photo was allowed';
exception when insufficient_privilege then raise notice 'ok - only item photos can be uploaded';
end $$;
select pg_temp.expect(true, 'can upload into own folder');
reset role;
select pg_temp.expect((select data->>'name' from public.items) = 'navy tee', 'other user could not update or delete');
select pg_temp.expect((select count(*) from storage.objects where name like '00000000-0000-0000-0000-00000000000a/%') = 1, 'other user could not delete photos');

-- TRUNCATE is not limited by row level security, so nobody but the owner of the tables may have it.
select pg_temp.expect(not bool_or(has_table_privilege(r, 'public.' || t, p)), 'no truncate, references or trigger privileges')
  from unnest(array['anon', 'authenticated']) r, unnest(array['items', 'outfits', 'wears', 'ratings', 'profiles']) t, unnest(array['TRUNCATE', 'REFERENCES', 'TRIGGER']) p;

-- Anonymous: nothing.
select pg_temp.as_user(null);
do $$ begin
  perform count(*) from public.items;
  raise exception 'FAILED: anon could read items';
exception when insufficient_privilege then raise notice 'ok - anon cannot read';
end $$;
do $$ begin
  perform public.delete_account();
  raise exception 'FAILED: anon could call delete_account';
exception when insufficient_privilege then raise notice 'ok - anon cannot delete accounts';
end $$;
reset role;

-- Newest edit wins.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
update public.items set data = '{"name":"older edit"}', modified_at = '2026-12-01 09:00+00';
select pg_temp.expect((select data->>'name' from public.items) = 'navy tee', 'older edit is ignored');
insert into public.items (user_id, id, data, modified_at) values ('00000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', '{"name":"older upsert"}', '2026-12-01 08:00+00')
  on conflict (user_id, id) do update set data = excluded.data, modified_at = excluded.modified_at;
select pg_temp.expect((select data->>'name' from public.items) = 'navy tee', 'older upsert is ignored');
update public.items set data = '{"name":"newer edit"}', modified_at = '2026-12-01 11:00+00';
select pg_temp.expect((select data->>'name' from public.items) = 'newer edit', 'newer edit is applied');
update public.items set data = null, deleted = true, modified_at = '2026-12-01 12:00+00';
select pg_temp.expect((select deleted from public.items), 'tombstone is stored');
update public.items set data = '{"name":"stale resurrect"}', deleted = false, modified_at = '2026-12-01 11:30+00';
select pg_temp.expect((select deleted from public.items), 'an older edit cannot undo a deletion');
update public.items set modified_at = now() + interval '1 day';
select pg_temp.expect((select modified_at from public.items) <= now() + interval '10 minutes', 'future client clocks are clamped');
do $$ begin
  update public.items set user_id = '00000000-0000-0000-0000-00000000000b';
  raise exception 'FAILED: user_id could change';
exception when others then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - user_id cannot change';
end $$;
select pg_temp.expect((select server_updated_at from public.items) > now() - interval '1 minute', 'server_updated_at is set by the server');
reset role;

-- Nobody can fill the storage that all accounts share.
insert into storage.objects (bucket_id, name) select 'photos', '00000000-0000-0000-0000-00000000000b/' || gen_random_uuid() || '.jpg' from generate_series(1, 4998);
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  insert into storage.objects (bucket_id, name) values ('photos', '00000000-0000-0000-0000-00000000000b/33333333-3333-3333-3333-333333333333.jpg');
  raise exception 'FAILED: more than 5000 photos were allowed';
exception when insufficient_privilege then raise notice 'ok - at most 5000 photos';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into storage.objects (bucket_id, name) values ('photos', '00000000-0000-0000-0000-00000000000a/44444444-4444-4444-4444-444444444444.jpg');
reset role;
select pg_temp.expect(true, 'another account is not affected by that limit');

-- Shop-style pictures: counted for each account on its own, with an end to each day.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect((select bool_and(public.take_shop_photo()) from generate_series(1, 60)), 'an account gets its pictures of the day');
select pg_temp.expect(not public.take_shop_photo(), 'and no more than that');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect(public.take_shop_photo(), 'which takes nothing from another account');
do $$ begin
  perform count(*) from private.shop_photo_uses;
  raise exception 'FAILED: the counts can be read';
exception when insufficient_privilege then raise notice 'ok - the counts cannot be read or changed directly';
end $$;
reset role;
update private.shop_photo_uses set day = day - 1;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect(public.take_shop_photo(), 'the next day starts anew');
reset role;
select pg_temp.expect((select count(*) from private.shop_photo_uses where user_id = '00000000-0000-0000-0000-00000000000a') = 1, 'and the day before is forgotten');
select pg_temp.as_user(null);
do $$ begin
  perform public.take_shop_photo();
  raise exception 'FAILED: a picture without an account';
exception when insufficient_privilege then raise notice 'ok - no pictures without an account';
end $$;
reset role;

-- Delete account removes everything of A's and nothing of B's.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select public.delete_account();
reset role;
select pg_temp.expect((select count(*) from auth.users where id = '00000000-0000-0000-0000-00000000000a') = 0, 'account deleted');
select pg_temp.expect((select count(*) from public.ratings) + (select count(*) from public.items) + (select count(*) from public.outfits) + (select count(*) from public.wears) + (select count(*) from public.profiles) = 0, 'all of the user''s rows deleted');
select pg_temp.expect((select count(*) from auth.users) = 1, 'other accounts untouched');
-- server_time: the server clock, for signed-in users only.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect(abs(extract(epoch from (public.server_time() - clock_timestamp()))) < 5, 'server_time is the server clock');
reset role;
set role anon;
do $$ begin
  perform public.server_time();
  raise exception 'FAIL: anon can call server_time';
exception when insufficient_privilege then null;
end $$;
reset role;
\echo ALL SUPABASE TESTS PASSED
