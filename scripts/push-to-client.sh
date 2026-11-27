#!/usr/bin/env bash
# One client's part of the "send-to-clients" button: shows how far the
# client's copy is behind the template (preview), installs the template in an
# empty repository, or brings an existing copy up to date.
#
# It runs with that client's own token only (made in the client's GitHub
# account, for their one repository), so it cannot touch anyone else's.
#
#   CLIENT_NAME=sharma CLIENT=acme/social-media SECRET_NAME=CLIENT_TOKEN_SHARMA \
#   GH_TOKEN=… PREVIEW=true|false [SKIP_DB=true] SOURCE_DIR=<main checkout> \
#   RESULT=<result.json> bash scripts/push-to-client.sh <template folder>
#
# An update is staged on the branch "app-update"; the client's own
# database-update workflow runs on it first (their database password never
# leaves their repository), and only when it succeeds does their main branch
# move forward, so their app never runs new code against an old database.
set -euo pipefail

T="${1:?Usage: push-to-client.sh <template folder>}"
NAME="${CLIENT_NAME:?}"
CLIENT="${CLIENT:?}"
SECRET="${SECRET_NAME:-CLIENT_TOKEN_?}"
SOURCE_DIR="${SOURCE_DIR:-$PWD}"
RESULT="${RESULT:-/dev/null}"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"
PREVIEW="${PREVIEW:-true}"
# The main commit the template was made from (its version file).
TEMPLATE_MAIN_FULL="$(sed -n 's/.*"main": "\([0-9a-f]\{7,40\}\)".*/\1/p' "$T/.template-version" 2>/dev/null | head -1)"
TEMPLATE_MAIN_FULL="${TEMPLATE_MAIN_FULL:-$(git -C "$SOURCE_DIR" rev-parse HEAD)}"
TEMPLATE_MAIN="${TEMPLATE_MAIN_FULL:0:7}"

# The client's line in the run's summary table (read by the report job).
result() { # state changes files message
  jq -n --arg name "$NAME" --arg repo "$CLIENT" --arg state "$1" --arg changes "$2" --arg files "$3" --arg message "$4" \
    '{name: $name, repo: $repo, state: $state, changes: $changes, files: $files, message: $message}' > "$RESULT"
  echo "**$NAME** ($CLIENT): $4" >> "$SUMMARY"
}
fail() { # state message
  echo "::error::$NAME: $2"
  result "$1" "" "" "$2"
  exit 1
}

if [ -z "${GH_TOKEN:-}" ]; then
  fail "no token" "No token. In $NAME's GitHub account, make a fine-grained token for $CLIENT only, and add it in your repository as the secret $SECRET."
fi

# Can this token reach the client's repository?
code=$(curl -s -o "$RUNNER_TEMP/repo.json" -w "%{http_code}" -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/vnd.github+json" "https://api.github.com/repos/$CLIENT" || echo 000)
case "$code" in
  200) ;;
  401) fail "token expired" "The token in $SECRET has expired or is wrong. Make a new one in $NAME's GitHub account (access to $CLIENT only) and replace the secret." ;;
  403|404) fail "no access" "The token in $SECRET cannot open $CLIENT: check the repository name in the CLIENTS variable, and that the token was given access to this repository." ;;
  *) fail "github error" "GitHub did not answer as expected (HTTP $code). Try again later." ;;
esac
BRANCH=$(jq -r '.default_branch // "main"' "$RUNNER_TEMP/repo.json")

WORK="$(mktemp -d)/client"
if ! git clone -q "https://x-access-token:${GH_TOKEN}@github.com/${CLIENT}.git" "$WORK" 2>/dev/null; then
  fail "no access" "Could not download $CLIENT with the token in $SECRET (it needs Contents: Read and write)."
fi
cd "$WORK"
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

# ------------------------------------------------------------------ empty repository
if ! git rev-parse -q --verify HEAD >/dev/null; then
  if [ "$PREVIEW" = "true" ]; then
    result "empty" "" "" "Empty repository: sending (Preview unticked) installs the app in it."
    exit 0
  fi
  cp -a "$T/." ./
  git add -A
  git commit -q -m "Install the Social Media app (template from main $TEMPLATE_MAIN)"
  git push -q origin "HEAD:refs/heads/${BRANCH}" 2>/dev/null \
    || fail "push refused" "GitHub refused the first copy: the token in $SECRET needs Contents and Workflows: Read and write."
  result "installed" "" "all" "Installed (template from main $TEMPLATE_MAIN). Next: the Guide → Deploy the app to a new client, steps 3 to 8 (Vercel, database-update, sign-in settings, workers)."
  exit 0
fi

# ------------------------------------------------------------------ how far behind
THEIRS=$(sed -n 's/.*"main": "\([0-9a-f]\{7,40\}\)".*/\1/p' .template-version 2>/dev/null | head -1 || true)
CHANGES="?"
LIST=""
if [ -n "$THEIRS" ] && git -C "$SOURCE_DIR" cat-file -e "${THEIRS}^{commit}" 2>/dev/null && git -C "$SOURCE_DIR" cat-file -e "${TEMPLATE_MAIN_FULL}^{commit}" 2>/dev/null; then
  CHANGES=$(git -C "$SOURCE_DIR" rev-list --count "${THEIRS}..${TEMPLATE_MAIN_FULL}")
  LIST=$(git -C "$SOURCE_DIR" log --format='- %s' -n 25 "${THEIRS}..${TEMPLATE_MAIN_FULL}")
fi
find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -a "$T/." ./
git add -A
FILES=$(git diff --cached --name-only -- . ':(exclude).template-version' | wc -l | tr -d ' ')

if [ "$FILES" = "0" ]; then
  result "up to date" "0" "0" "Up to date (template from main $TEMPLATE_MAIN)."
  exit 0
fi
BEHIND_TEXT="$([ "$CHANGES" = "?" ] && echo "version unknown (made before version tracking)" || echo "$CHANGES change(s) on main")"
{
  echo "<details><summary>$NAME: $FILES file(s) differ</summary>"
  echo
  [ -n "$LIST" ] && { echo "Changes it would bring:"; echo "$LIST"; echo; }
  echo '```'
  git diff --cached --name-status -- . ':(exclude).template-version' | head -200
  echo '```'
  echo "</details>"
} >> "$SUMMARY"

if [ "$PREVIEW" = "true" ]; then
  result "behind" "$CHANGES" "$FILES" "Behind: $BEHIND_TEXT, $FILES file(s) differ. Nothing was sent (preview)."
  exit 0
fi

# ------------------------------------------------------------------ send: database first
MIGRATIONS=$(git diff --cached --name-only -- supabase/migrations | wc -l | tr -d ' ')
git commit -q -m "Update to the latest version (template from main $TEMPLATE_MAIN)"
NEW_SHA=$(git rev-parse HEAD)
git push -q -f origin HEAD:refs/heads/app-update 2>/dev/null \
  || fail "push refused" "GitHub refused the update: the token in $SECRET needs Contents and Workflows: Read and write."
cleanup_branch() { git push -q origin --delete app-update 2>/dev/null || true; }

if [ "${SKIP_DB:-false}" != "true" ]; then
  if ! gh api "repos/$CLIENT/contents/.github/workflows/database-update.yml?ref=$BRANCH" >/dev/null 2>&1; then
    cleanup_branch
    fail "no database workflow" "$CLIENT has no database-update workflow yet (made before the template). Send once with 'Skip the database update' ticked; then, in their repository, run database-update with mark_all_applied if their database is complete."
  fi
  STARTED=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  gh workflow run database-update.yml --repo "$CLIENT" --ref app-update >/dev/null 2>&1 \
    || { cleanup_branch; fail "database not started" "Could not start database-update in $CLIENT: the token in $SECRET needs Actions: Read and write, and Actions must be enabled in their repository. Nothing changed."; }
  RUN=""
  for _ in $(seq 1 30); do
    sleep 4
    RUN=$(gh run list --repo "$CLIENT" --workflow database-update.yml --branch app-update --event workflow_dispatch --limit 5 --json databaseId,createdAt \
      --jq "[.[] | select(.createdAt >= \"$STARTED\")][0].databaseId // empty" 2>/dev/null || true)
    [ -n "$RUN" ] && break
  done
  [ -n "$RUN" ] || { cleanup_branch; fail "database not started" "The database update in $CLIENT did not start. Nothing changed."; }
  if ! gh run watch "$RUN" --repo "$CLIENT" --exit-status --interval 10 >/dev/null 2>&1; then
    cleanup_branch
    fail "database failed" "Their database update failed (https://github.com/$CLIENT/actions/runs/$RUN). Nothing changed. Usual cause: no SUPABASE_DB_URL secret in their repository, or a wrong password in it."
  fi
fi

# ------------------------------------------------------------------ then the code
git push -q origin "${NEW_SHA}:refs/heads/${BRANCH}" 2>/dev/null \
  || { cleanup_branch; fail "push refused" "Could not move $CLIENT's $BRANCH branch (changed meanwhile?). Their app was not changed."; }
cleanup_branch
result "updated" "$CHANGES" "$FILES" "Updated to the template from main $TEMPLATE_MAIN: $FILES file(s)$([ "$MIGRATIONS" != "0" ] && echo ", $MIGRATIONS database update(s) applied first"). Vercel deploys it in a few minutes."
