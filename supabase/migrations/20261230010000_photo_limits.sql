-- Uploads are limited to item photos (<user id>/<item id>.jpg) and to 5000 per account: the project's storage is
-- shared, so one account must not be able to fill it. Files are at most 3 MB already (bucket setting).
-- The count needs to see storage.objects outside the policies it is used in, hence security definer. It lives in
-- a schema that the API does not expose.
create schema if not exists private;
grant usage on schema private to authenticated;

create function private.photo_allowed(object_name text) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select object_name ~ ('^' || auth.uid()::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$')
    and (select count(*) from storage.objects o where o.bucket_id = 'photos' and o.name like auth.uid()::text || '/%') < 5000
$$;

revoke execute on function private.photo_allowed(text) from public, anon;
grant execute on function private.photo_allowed(text) to authenticated;

alter policy "own photos: add" on storage.objects
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text and private.photo_allowed(name));
