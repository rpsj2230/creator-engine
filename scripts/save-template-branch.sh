#!/usr/bin/env bash
# Saves a built client template (scripts/build-template.sh) on this
# repository's client-template branch, as a new commit when anything changed.
# The branch has its own history, separate from main's.
#
#   HAS_TOKEN=true|false bash scripts/save-template-branch.sh <template folder>
#
# GitHub does not let the built-in workflow token write workflow files: with
# HAS_TOKEN=false, changed files in .github/workflows keep their current
# version on the branch, and the run summary says so.
set -euo pipefail

T="${1:?Usage: save-template-branch.sh <template folder>}"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"
SHA="$(git rev-parse --short HEAD)"

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
BRANCH_DIR="$(mktemp -d)/branch"
if git fetch -q --depth=1 origin client-template 2>/dev/null; then
  git worktree add -q --detach "$BRANCH_DIR" FETCH_HEAD
  NEW=false
else
  git worktree add -q --detach "$BRANCH_DIR"
  (cd "$BRANCH_DIR" && git checkout -q --orphan client-template && git rm -rfq .)
  NEW=true
fi
cd "$BRANCH_DIR"
# Replace everything but .git with the new template.
find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -a "$T/." ./
if [ "${HAS_TOKEN:-false}" != "true" ] && [ "$NEW" = "false" ]; then
  changed=$( (git diff --name-only HEAD -- .github/workflows; git ls-files --others --exclude-standard .github/workflows) | sort -u)
  if [ -n "$changed" ]; then
    rm -rf .github/workflows
    git checkout HEAD -- .github/workflows
    {
      echo "### Workflow files not copied to the template"
      echo "These changed on main, but GitHub does not let the built-in token write workflow files."
      echo "Add the TEMPLATE_SYNC_TOKEN secret (the app's Guide → Send changes to clients) to copy them automatically:"
      echo "$changed" | sed 's/^/- /'
    } >> "$SUMMARY"
    echo "::warning::Workflow files changed on main and were not copied to client-template; see the run summary."
  fi
fi
git add -A
if git diff --cached --quiet; then
  echo "The client template is already up to date (main $SHA)." | tee -a "$SUMMARY"
  exit 0
fi
git commit -q -m "Client template from main $SHA"
git push -q origin HEAD:refs/heads/client-template
echo "client-template updated from main $SHA." | tee -a "$SUMMARY"
