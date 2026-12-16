-- The server's clock, so that clients can correct their own. Edits are ordered by the time the user made
-- them (modified_at, set by the client), and newest edit wins: a device whose clock runs behind would
-- otherwise lose its edits to older ones made elsewhere. Clients call this at the start of each sync and
-- stamp later edits with their clock plus the measured offset.
create function public.server_time() returns timestamptz
language sql
volatile
set search_path = ''
as $$ select clock_timestamp() $$;

revoke execute on function public.server_time() from public, anon;
grant execute on function public.server_time() to authenticated;
