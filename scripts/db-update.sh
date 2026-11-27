#!/usr/bin/env bash
# Sets up a new, empty Supabase database for this app, or brings one up to
# date. Each file in supabase/migrations runs once, in order, each in its own
# transaction, and is recorded in private.schema_migrations, so running this
# again only applies what is new. Used by the "database-update" workflow of a
# client's copy (and safe to run by hand).
#
#   SUPABASE_DB_URL=postgresql://… bash scripts/db-update.sh [migrations folder]
#
# A database that already has the app's tables but no record of what ran (set
# up by hand) is never touched, unless MARK_ALL_APPLIED=true, which only
# records every current file as done without running it.
set -euo pipefail

DB="${SUPABASE_DB_URL:-}"
DIR="${1:-supabase/migrations}"
MARK_ALL="${MARK_ALL_APPLIED:-false}"

if [ -z "$DB" ]; then
  echo "::error::Set SUPABASE_DB_URL: Supabase → Connect → Session pooler connection string, with the database password in it."
  exit 1
fi
case "$DB" in
  postgres://*|postgresql://*) ;;
  *) echo "::error::SUPABASE_DB_URL must start with postgresql://"; exit 1 ;;
esac
if [ ! -d "$DIR" ]; then
  echo "::error::No migrations folder at $DIR."
  exit 1
fi

q() { psql "$DB" -X -q -v ON_ERROR_STOP=1 -tA "$@"; }

tracked=$(q -c "select to_regclass('private.schema_migrations') is not null")
has_app=$(q -c "select to_regclass('public.brands') is not null")

if [ "$tracked" != "t" ] && [ "$has_app" = "t" ]; then
  if [ "$MARK_ALL" = "true" ]; then
    {
      echo "create table if not exists private.schema_migrations (name text primary key, applied_at timestamptz not null default now());"
      for f in $(ls "$DIR"/*.sql | sort); do echo "insert into private.schema_migrations (name) values ('$(basename "$f" .sql)') on conflict do nothing;"; done
    } | psql "$DB" -X -q -v ON_ERROR_STOP=1 --single-transaction
    echo "Recorded every current update as done (nothing was run)."
    exit 0
  fi
  echo "::error::This database already has the app's tables but no record of which updates ran (it was set up by hand). Nothing was changed. If it is up to date with this copy, run the workflow once with 'mark_all_applied' ticked; later updates then apply by themselves."
  exit 1
fi

if [ "$has_app" != "t" ]; then
  echo "A new, empty database: creating every table."
fi
q -c "create schema if not exists private; create table if not exists private.schema_migrations (name text primary key, applied_at timestamptz not null default now()); revoke all on private.schema_migrations from public;"
applied=$(q -c "select name from private.schema_migrations")

count=0
for f in $(ls "$DIR"/*.sql | sort); do
  name=$(basename "$f" .sql)
  if grep -qxF "$name" <<<"$applied"; then continue; fi
  if ! [[ "$name" =~ ^[0-9A-Za-z_.-]+$ ]]; then
    echo "::error::Unexpected file name: $name"
    exit 1
  fi
  echo "Applying $name"
  # The file and its record go in one transaction: all or nothing.
  psql "$DB" -X -q -v ON_ERROR_STOP=1 --single-transaction -f "$f" -c "insert into private.schema_migrations (name) values ('$name')"
  count=$((count + 1))
done

if [ "$count" -eq 0 ]; then
  echo "The database is up to date."
else
  echo "Applied $count update(s). The database is up to date."
fi
