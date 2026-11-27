#!/usr/bin/env bash
# Tells the app how long this GitHub Actions job ran, so the app can show the
# month's GitHub minutes against the budget (System check) and warn before it
# runs out. Never fails the job. Needs APP_URL, CRON_SECRET and START (the time
# the job's first step ran, in seconds).
#
#   bash scripts/report-minutes.sh <workflow name>
set -uo pipefail
WORKFLOW="${1:-workflow}"
if [ -z "${APP_URL:-}" ] || [ -z "${CRON_SECRET:-}" ] || [ -z "${START:-}" ]; then exit 0; fi
# GitHub counts from the job's start, a little before the first step ran.
SECONDS_USED=$(( $(date +%s) - START + 15 ))
curl -fsS -m 20 -X POST \
  -H "Authorization: Bearer ${CRON_SECRET}" \
  -H "Content-Type: application/json" \
  -d "{\"workflow\":\"${WORKFLOW}\",\"seconds\":${SECONDS_USED},\"run\":\"${GITHUB_RUN_ID:-}\",\"attempt\":\"${GITHUB_RUN_ATTEMPT:-1}\"}" \
  "${APP_URL%/}/api/cron/usage" >/dev/null 2>&1 || true
exit 0
