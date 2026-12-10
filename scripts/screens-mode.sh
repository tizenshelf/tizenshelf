#!/usr/bin/env bash
# Which screen sweep a run needs (screens.yml; ci.yml's changes job passes it on): none for a
# text-only pull request, the full one for a release or any run that is not a push or pull request,
# the part sweep (--pr) otherwise. Writes args, shards and skip to $GITHUB_OUTPUT.
# Environment: RELEASE (true for a release pull request), EVENT (github.event_name). Run at a
# checkout of the merge commit with its first parent (fetch-depth 2).
set -euo pipefail
: "${RELEASE:?}" "${EVENT:?}" "${GITHUB_OUTPUT:?}"
text='\.md$|^docs/|^site/[^/]*\.(html|txt)$'
if [ "$RELEASE" = true ]; then
  args=--full
elif [ "$EVENT" != pull_request ] && { [ "$EVENT" != push ] || git log -1 --format=%s | grep -q '^chore(release): '; }; then
  args=
elif [ "$EVENT" = push ] || git diff --name-only HEAD^1 HEAD | grep -Evq "$text"; then
  args=--pr
else
  echo "skip=true" >> "$GITHUB_OUTPUT"
  exit 0
fi
# (a part sweep on seven, at most two of the throttled measurements on each)
if [ "$args" = --pr ]; then n=7; else n=8; fi
{
  echo "args=$args"
  echo "shards=$(seq "$n" | jq -sc --arg n "$n" 'map("\(.)/" + $n)')"
} >> "$GITHUB_OUTPUT"
