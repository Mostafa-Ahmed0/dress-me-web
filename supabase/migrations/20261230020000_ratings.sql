-- Thumbs up and down on outfits, which teach the order of suggestions. Same shape and rules as the other synced
-- tables (see 20261215000000_sync.sql): newest edit wins, tombstones, every row visible only to its owner.
create table public.ratings (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null,
  data jsonb check (pg_column_size(data) <= 65536),
  deleted boolean not null default false,
  modified_at timestamptz not null,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, id),
  check (deleted or data is not null)
);

create index ratings_pull on public.ratings (user_id, server_updated_at);

create trigger ratings_stamp before insert or update on public.ratings for each row execute function public.sync_stamp();

alter table public.ratings enable row level security;
create policy "own ratings" on public.ratings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.ratings from anon, authenticated;
grant select, insert, update, delete on public.ratings to authenticated;
