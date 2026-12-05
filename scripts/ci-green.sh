#!/usr/bin/env bash
# usage: ci-green.sh SHA   (GH_TOKEN with actions: read, GITHUB_REPOSITORY)
# Passes only when ci.yml has a run for a push to main on exactly this commit that finished green.
# A release is never cut from a commit whose checks are red, still running, or never ran.
set -euo pipefail
sha=$1
if ! [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "::error::'$sha' is not a commit id"
  exit 2
fi
# The query narrows the list; the filter checks every field again, so a query parameter the API
# ignores can never pass a run of another commit.
green=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?head_sha=$sha&event=push&branch=main&per_page=100" |
  jq --arg sha "$sha" '[.workflow_runs[] | select(.head_sha == $sha and .event == "push" and
    .head_branch == "main" and .status == "completed" and .conclusion == "success")] | length')
if [ "$green" -gt 0 ]; then
  echo "ci finished green on main for $sha."
  exit 0
fi
echo "::error::ci has not finished green on main for $sha, so it is not released. Wait for its run, or re-run it if it failed for no fault of the code."
exit 1
