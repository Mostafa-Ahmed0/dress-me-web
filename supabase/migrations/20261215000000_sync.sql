-- Wardrobe Match: accounts and sync (shared by the web and Android apps).
--
-- Every synced record is one row: (user_id, id) where id is a client-generated UUID, the record itself
-- as JSON in `data`, a tombstone flag, and two clocks:
--   modified_at        when the user changed it, set by the client. Newest edit wins: an update carrying
--                      an older modified_at than the stored row is ignored (trigger below).
--   server_updated_at  when the server stored it, set here. Clients pull rows with
--                      server_updated_at > their last cursor (minus a small overlap).
-- Rows are only ever visible to their owner (row level security). Photos live in the private
-- `photos` bucket under <user_id>/<item id>.jpg.

-- ---------------------------------------------------------------- tables

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null check (pg_column_size(data) <= 65536),
  modified_at timestamptz not null,
  server_updated_at timestamptz not null default now()
);

create table public.items (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null,
  data jsonb check (pg_column_size(data) <= 65536),
  photo_path text,
  deleted boolean not null default false,
  modified_at timestamptz not null,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, id),
  check (deleted or data is not null)
);

create table public.outfits (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null,
  data jsonb check (pg_column_size(data) <= 65536),
  deleted boolean not null default false,
  modified_at timestamptz not null,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, id),
  check (deleted or data is not null)
);

create table public.wears (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null,
  data jsonb check (pg_column_size(data) <= 65536),
  deleted boolean not null default false,
  modified_at timestamptz not null,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, id),
  check (deleted or data is not null)
);

create index items_pull on public.items (user_id, server_updated_at);
create index outfits_pull on public.outfits (user_id, server_updated_at);
create index wears_pull on public.wears (user_id, server_updated_at);

-- ---------------------------------------------------------------- newest edit wins

create function public.sync_stamp() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- A client clock far in the future would make a row impossible to edit from other devices.
  if new.modified_at > now() + interval '10 minutes' then
    new.modified_at := now();
  end if;
  if tg_op = 'UPDATE' then
    if new.user_id <> old.user_id then
      raise exception 'user_id cannot change';
    end if;
    if new.modified_at < old.modified_at then
      return null; -- an older edit: keep the stored row
    end if;
  end if;
  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

create trigger profiles_stamp before insert or update on public.profiles for each row execute function public.sync_stamp();
create trigger items_stamp before insert or update on public.items for each row execute function public.sync_stamp();
create trigger outfits_stamp before insert or update on public.outfits for each row execute function public.sync_stamp();
create trigger wears_stamp before insert or update on public.wears for each row execute function public.sync_stamp();

-- ---------------------------------------------------------------- row level security

alter table public.profiles enable row level security;
alter table public.items enable row level security;
alter table public.outfits enable row level security;
alter table public.wears enable row level security;

create policy "own profile" on public.profiles for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own items" on public.items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own outfits" on public.outfits for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own wears" on public.wears for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.profiles, public.items, public.outfits, public.wears from anon;
-- New projects no longer grant API access to new tables automatically, so grant it here.
-- Row level security above still limits every row to its owner.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.profiles, public.items, public.outfits, public.wears to authenticated;

-- ---------------------------------------------------------------- photos bucket

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 3145728, array['image/jpeg'])
on conflict (id) do nothing;

create policy "own photos: read" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own photos: add" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own photos: replace" on storage.objects for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own photos: delete" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------- delete account

-- Deletes the signed-in user; their rows go with it (on delete cascade). Clients remove the user's
-- photos through the Storage API first (Supabase does not allow deleting storage objects from SQL).
create function public.delete_account() returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not signed in';
  end if;
  delete from auth.users where id = uid;
end;
$$;

revoke execute on function public.delete_account() from public, anon;
grant execute on function public.delete_account() to authenticated;
