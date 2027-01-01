-- A piece's shop-style picture is kept beside its photo, as <user id>/<item id>.shop, so that other devices of the
-- account show it too. It has a transparent background, hence WebP (or PNG, where a browser cannot write WebP).
-- It counts towards the same 5000 files per account.
create or replace function private.photo_allowed(object_name text) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select object_name ~ ('^' || auth.uid()::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|shop)$')
    and (select count(*) from storage.objects o where o.bucket_id = 'photos' and o.name like auth.uid()::text || '/%') < 5000
$$;

update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/webp', 'image/png'] where id = 'photos';
