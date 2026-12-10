#!/usr/bin/env bash
# What a run of ci.yml (and codeql.yml) needs, from the changed files. Writes to $GITHUB_OUTPUT:
# code, installer, android, pictures (true or nothing), and the screen sweep: args and shards, or
# skip. A pull request is read as its merge commit against its base, so check out with
# fetch-depth 2. Every other event needs everything.
# Environment: EVENT (github.event_name), RELEASE (true for a release pull request).
# To see what it decides for a commit: EVENT=pull_request RELEASE=false GITHUB_OUTPUT=/dev/stdout
# bash scripts/changes.sh
set -euo pipefail
: "${EVENT:?}" "${GITHUB_OUTPUT:?}"

changed() {
  [ "$EVENT" != pull_request ] || git diff --name-only HEAD^1 HEAD | grep -Eq "$1"
}

# Text alone needs no build, tests or installers: Markdown, pictures under docs/, the site's pages.
if [ "$EVENT" != pull_request ] || git diff --name-only HEAD^1 HEAD |
  grep -Evq '\.md$|^docs/.*\.(png|jpe?g|svg|webp)$|^site/[^/]*\.(html|txt)$'; then
  code=true
  echo "code=true" >> "$GITHUB_OUTPUT"
fi
both='^(packages/(core|runtime|installer|store/scripts)/|scripts/retry\.sh$|package(-lock)?\.json$|\.github/workflows/(ci|installer)\.yml$)'
if changed "$both|^(packages/cli/|scripts/build-sea\.mjs$)"; then echo "installer=true" >> "$GITHUB_OUTPUT"; fi
if changed "$both|^packages/installer-android/"; then echo "android=true" >> "$GITHUB_OUTPUT"; fi
shown='^(docs/screens/|packages/store/src/|packages/store/scripts/(verify-screens|smooth|smooth-probe|bench-store)\.mjs$|scripts/bench-budgets\.json$|packages/installer-android/android-src/screenshots/|site/assets/(screens/|og\.jpg$)|\.github/workflows/ci\.yml$)'
if changed "$shown"; then echo "pictures=true" >> "$GITHUB_OUTPUT"; fi

# The sweep: every language and size for a release pull request (--full) or a run that is neither
# a push nor a pull request (nothing), a part (--pr) for any other code change.
if [ "${RELEASE:-false}" = true ]; then
  args=--full
elif [ "$EVENT" != pull_request ] && { [ "$EVENT" != push ] || git log -1 --format=%s | grep -q '^chore(release): '; }; then
  args=
elif [ "${code:-}" = true ]; then
  args=--pr
else
  echo "skip=true" >> "$GITHUB_OUTPUT"
  exit 0
fi
# (a part sweep on seven runners, at most two of the throttled measurements on each)
if [ "$args" = --pr ]; then n=7; else n=8; fi
{
  echo "args=$args"
  echo "shards=$(seq "$n" | jq -sc --arg n "$n" 'map("\(.)/" + $n)')"
} >> "$GITHUB_OUTPUT"
