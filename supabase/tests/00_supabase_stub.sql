-- Minimal stand-in for what a Supabase project provides, so the migration can be tested on plain
-- Postgres (scripts/test-supabase.sh). Not part of the deployed schema.
create extension if not exists pgcrypto;
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant all on storage.objects to anon, authenticated;
grant usage on schema public to anon, authenticated;
-- New Supabase projects no longer grant table privileges by default; the migration grants
-- what the app needs explicitly, so the stub grants nothing here.
-- What a real project still grants to the signed-in role on every new table.
alter default privileges in schema public grant truncate, references, trigger on tables to authenticated;
