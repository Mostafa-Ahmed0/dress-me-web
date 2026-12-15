#!/usr/bin/env bash
# Tests supabase/migrations on a throwaway local Postgres cluster (trust auth, port 54329), using a stub
# of Supabase's auth and storage schemas. Needs the PostgreSQL binaries (initdb, pg_ctl, psql) on PATH.
#   bash scripts/test-supabase.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DIR="$(mktemp -d)"
PORT=54329
trap 'pg_ctl -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
initdb -D "$DIR/data" -U postgres -A trust -E UTF8 >/dev/null
printf "port = %s
listen_addresses = 'localhost'
unix_socket_directories = ''
" "$PORT" >> "$DIR/data/postgresql.conf"
pg_ctl -D "$DIR/data" -l "$DIR/log" -w start >/dev/null || { cat "$DIR/log"; exit 1; }
run() { psql -X -q -v ON_ERROR_STOP=1 -h localhost -p "$PORT" -U postgres -d postgres "$@"; }
run -f supabase/tests/00_supabase_stub.sql
for f in supabase/migrations/*.sql; do run -f "$f"; done
run -f supabase/tests/10_isolation_test.sql 2>&1 | sed 's/^psql:[^:]*:[0-9]*: //'
