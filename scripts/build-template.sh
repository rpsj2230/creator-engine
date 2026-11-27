#!/usr/bin/env bash
# Builds the client template: the app's code and an empty database, without
# anything of the owner's own installation. The "client-template" workflow
# runs it after every change to main and saves the result on the
# client-template branch, which new installations are deployed from.
#
#   bash scripts/build-template.sh <output folder>
#
# What it does, from the committed files of this repository:
#   1. leaves out what template/exclude.txt lists (the owner's setup notes, tests…);
#   2. puts in the template's own files from template/overlay (a neutral app
#      icon in place of the owner's, no brand templates of the owner's brand);
#   3. adds the workflows only a client's copy needs (template/workflows);
#   4. writes the documents: README.md, DEPLOY.md and docs/CONNECT_SERVICES.md,
#      with the owner's web addresses replaced by placeholders;
#   5. makes supabase/new-database.sql: every table of an empty database in one file;
#   6. checks that none of the owner's addresses or names is left.
set -euo pipefail

OUT="${1:?Usage: build-template.sh <output folder>}"
ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

# The owner's own addresses and names, never copied.
OWNER_HOST="social.rupash.indevs.in"
OWNER_BACKUP_HOST="creator-engine-beta.vercel.app"
FORBIDDEN='rupash|indevs\.in|creator-engine-beta|ragini|thenritechie|nri techie'

rm -rf "$OUT"
mkdir -p "$OUT"
git archive --format=tar HEAD | tar -x -C "$OUT"

# 1. Leave out the owner's own files.
grep -v '^[[:space:]]*#' template/exclude.txt | sed '/^[[:space:]]*$/d' | while IFS= read -r path; do
  case "$path" in
    /*|*..*) echo "error: bad path in template/exclude.txt: $path" >&2; exit 1 ;;
  esac
  rm -rf "${OUT:?}/$path"
done

# 2. The template's own files.
cp -R template/overlay/. "$OUT/"

# 3. Workflows only a client's copy needs.
cp template/workflows/*.yml "$OUT/.github/workflows/"

# 4. Documents.
cp template/README.md "$OUT/README.md"
cp docs/DEPLOY_FOR_A_CLIENT.md "$OUT/DEPLOY.md"
{
  echo "# Connecting services"
  echo
  echo "Step-by-step setup of each optional service: YouTube, Facebook and Instagram, LinkedIn, voices, AI pictures and"
  echo "storage. Wherever an address is asked for, use the app's own address in place of \`YOUR-APP-ADDRESS\` (and the"
  echo "Vercel address, \`YOUR-PROJECT.vercel.app\`, as the second address). Start with [DEPLOY.md](../DEPLOY.md)."
  echo
  echo "A note on the outside services below: the steps are correct in substance, but those companies rename their menus"
  echo "often, so a button may be worded slightly differently from what is written here."
  echo
  awk '/^## Part B/{f=1} /^## Not yet proven/{f=0} f' SETUP_CHECKLIST.md \
    | sed -e 's/^## Part B — Optional extras: where to get them, where they go/## Optional extras: where to get them, where they go/' \
          -e 's/^## Part C — Check the system yourself/## Checking the system yourself/'
} > "$OUT/docs/CONNECT_SERVICES.md"

# The owner's addresses become placeholders: in documents a placeholder to
# fill in, elsewhere an example address.
{ grep -rlI -e "$OWNER_HOST" -e "$OWNER_BACKUP_HOST" "$OUT" --include='*.md' || true; } | while IFS= read -r f; do
  sed -i -e "s#$OWNER_HOST#YOUR-APP-ADDRESS#g" -e "s#$OWNER_BACKUP_HOST#YOUR-PROJECT.vercel.app#g" "$f"
done
{ grep -rlI -e "$OWNER_HOST" -e "$OWNER_BACKUP_HOST" "$OUT" || true; } | while IFS= read -r f; do
  sed -i -e "s#$OWNER_HOST#app.example.com#g" -e "s#$OWNER_BACKUP_HOST#example-project.vercel.app#g" "$f"
done

# vercel.json: the source repository's own Vercel project builds no preview
# of the client-template branch (a client's copy deploys its own main branch).
python3 - "$OUT/vercel.json" <<'PY'
import json, sys
path = sys.argv[1]
with open(path) as f:
    config = json.load(f)
config.setdefault("git", {}).setdefault("deploymentEnabled", {})["client-template"] = False
with open(path, "w") as f:
    json.dump(config, f, indent=2)
    f.write("\n")
PY

# 5. The empty database in one file, for Supabase's SQL editor.
{
  echo "-- A new, empty database for the Social Media app: every table, rule and"
  echo "-- starting value, with no one's data. Paste it all into Supabase → SQL"
  echo "-- Editor → Run, once, on a new project (or use the database-update"
  echo "-- workflow, which does the same; see DEPLOY.md, step 4)."
  echo "--"
  echo "-- Made from the files in supabase/migrations; each is recorded in"
  echo "-- private.schema_migrations, so later updates apply only what is new."
  echo
  for f in $(ls supabase/migrations/*.sql | sort); do
    echo
    echo "-- ============================================================"
    echo "-- $(basename "$f")"
    echo "-- ============================================================"
    cat "$f"
    echo
  done
  echo
  echo "-- Which updates this database has (read by the database-update workflow)."
  echo "create table if not exists private.schema_migrations (name text primary key, applied_at timestamptz not null default now());"
  echo "revoke all on private.schema_migrations from public;"
  echo "insert into private.schema_migrations (name) values"
  ls supabase/migrations/*.sql | sort | sed -e 's#.*/##' -e 's#\.sql$##' -e "s#.*#  ('&')#" | paste -sd, - | sed 's/,/,\n/g'
  echo "on conflict do nothing;"
} > "$OUT/supabase/new-database.sql"

# 6. Nothing of the owner's may be left.
if left=$(grep -rIil -E "$FORBIDDEN" "$OUT"); then
  echo "error: the owner's address or name is still in:" >&2
  echo "$left" >&2
  exit 1
fi
for f in src/app/icon.png src/app/apple-icon.png public/logo-mask.png public/icons/icon-192.png; do
  if cmp -s "$f" "$OUT/$f"; then
    echo "error: $f is still the owner's icon" >&2
    exit 1
  fi
done

echo "Client template built in $OUT ($(find "$OUT" -type f | wc -l) files)."
