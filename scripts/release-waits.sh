#!/usr/bin/env bash
# usage: release-waits.sh VERSION RANGE   (GH_TOKEN with actions: read, GITHUB_REPOSITORY, GITHUB_SHA)
# Prints the commit of main in RANGE that releases VERSION and waits for ci before it is tagged, or
# nothing when there is none. Fails when that commit's ci is over and not green, or never ran: it
# will not be tagged, and waiting longer changes nothing.
set -euo pipefail
version=$1
here=$(dirname "$0")
release=""
for sha in $(git rev-list --first-parent "$2"); do
  if [ "$(bash "$here/release-version.sh" "$sha")" = "$version" ]; then
    release=$sha
    break
  fi
done
[ -n "$release" ] || exit 0
runs=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?head_sha=$release&event=push&branch=main&per_page=100" |
  jq --arg sha "$release" '[.workflow_runs[] | select(.head_sha == $sha and .event == "push" and
    .head_branch == "main" and (.status != "completed" or .conclusion == "success"))] | length')
# (the commit just pushed: its run may not be listed yet)
if [ "$runs" -gt 0 ] || [ "$release" = "$GITHUB_SHA" ]; then
  echo "$release"
  exit 0
fi
echo "::error::$version is merged as $release but cannot be tagged: ci on that commit is not green and not running. Re-run its ci if it failed for no fault of the code. Otherwise fix main and, once ci is green, run this workflow by hand with $version to tag main instead." >&2
exit 1
