#!/usr/bin/env bash
# What a run of ci.yml (and codeql.yml) needs, from the changed files. Writes to $GITHUB_OUTPUT:
# code, installer, android, desktop, mac, pictures, site, signing (true or nothing), and the screen sweep:
# args and shards, or skip. A pull request is read as its merge commit against its base, so check
# out with fetch-depth 2. Every other event needs everything, except live signing on a push, and
# except a push whose files a pull request's run has tested: then it writes passed (that run) alone.
# Environment: EVENT (github.event_name), RELEASE (true for the full sweep on a pull request, its
# label `release`), BEFORE (the commit before a push), GITHUB_HEAD_REF (a pull request's branch); to
# look for a run that passed, GH_TOKEN (actions: read) and GITHUB_REPOSITORY.
# To see what it decides for a commit: EVENT=pull_request RELEASE=false GITHUB_OUTPUT=/dev/stdout
# bash scripts/changes.sh
set -euo pipefail
: "${EVENT:?}" "${GITHUB_OUTPUT:?}"

release=""
if [ "$EVENT" = push ]; then release=$(bash "$(dirname "$0")/release.sh" version HEAD); fi
# The two commits to compare. None: a release commit, or a push whose commit before is not there.
case "$EVENT" in
  pull_request) range=(HEAD^1 HEAD) ;;
  push) if [[ "${BEFORE:-0}" =~ ^0+$ ]] || [ -n "$release" ] ||
    ! { git cat-file -e "$BEFORE^{commit}" 2> /dev/null || git fetch -q --depth=1 origin "$BEFORE"; }; then range=(); else range=("$BEFORE" HEAD); fi ;;
  *) range=() ;;
esac

# A pull request's run that passed leaves an artifact named after the tree that it checked out (its
# merge commit's; ci.yml, required). A push of exactly that tree is not tested again. Everything runs
# for a release commit, for a push that changes the workflows or what names a cache (only main fills
# those for every branch), and when any answer is missing or in doubt.
caches='(^|/)(package-lock\.json|Cargo\.(toml|lock)|[^/]*\.gradle|verification-metadata\.xml)$|^docs/screens/showcase\.json$|^scripts/tag-build\.mjs$|^packages/installer-android/scripts/android\.mjs$|^packages/installer-desktop/scripts/mac-tools\.sh$|^\.github/'
passed_run() {
  local id name
  name=passed-$(git rev-parse 'HEAD^{tree}')
  gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?per_page=100&name=$name" |
    jq --arg name "$name" '.artifacts[] | select(.name == $name) | .workflow_run.id' |
    while read -r id; do
      gh api "repos/$GITHUB_REPOSITORY/actions/runs/$id" | jq --arg repo "$GITHUB_REPOSITORY" 'select(
        .path == ".github/workflows/ci.yml" and .event == "pull_request" and .status == "completed" and
        .conclusion == "success" and .head_repository.full_name == $repo) | .id'
    done | sed -n 1p
}
if [ "$EVENT" = push ] && [ -n "${GH_TOKEN:-}" ] && [ ${#range[@]} != 0 ] &&
  pushed=$(git diff --name-only "${range[@]}") && ! grep -Eq "$caches" <<< "$pushed"; then
  passed=$(passed_run) || passed=""
  if [ -n "$passed" ]; then
    echo "passed=$passed" >> "$GITHUB_OUTPUT"
    exit 0
  fi
fi

# (read once, not piped into grep -q: grep ends at its first match, a long list then fails git with
# SIGPIPE, and pipefail turned "changed" into "not changed")
files=""
if [ "$EVENT" = pull_request ]; then files=$(git diff --name-only HEAD^1 HEAD); fi
changed() {
  [ "$EVENT" != pull_request ] || grep -Eq "$1" <<< "$files"
}

# Text alone needs no build, tests or installers: Markdown, pictures under docs/, the site's pages
# (the changes job builds and checks those).
# (not docs/troubleshooting.md: tests hold its headings to the links in the apps' error messages;
# not the release pull request, which may change the changelog alone: its build goes to a real TV)
if [ "$EVENT" != pull_request ] || [ "${GITHUB_HEAD_REF:-}" = release-next ] || changed '^docs/troubleshooting\.md$' ||
  grep -Evq '\.md$|^docs/.*\.(png|jpe?g|svg|webp)$|^site/[^/]*\.txt$|^site-docs/src/.*\.(astro|css)$' <<< "$files"; then
  code=true
  echo "code=true" >> "$GITHUB_OUTPUT"
fi
# Every installer carries the store widget and the licence notices: the store's sources and the
# scripts that build them, but not its other scripts (the screen checks, smoothness).
both='^(packages/(core|runtime|installer)/|packages/store/((src|helper|assets|ca|widget)/|(package|tsconfig[^/]*)\.json$|scripts/build-(widget|page|phone)\.mjs$)|scripts/(retry\.sh|(build|notices)\.mjs)$|LICENSES/|tsconfig\.build\.json$|package(-lock)?\.json$|\.github/workflows/(ci|installer)\.yml$)'
if changed "$both|^(packages/cli/|scripts/build-sea\.mjs$)"; then echo "installer=true" >> "$GITHUB_OUTPUT"; fi
if changed "$both|^packages/installer-android/"; then echo "android=true" >> "$GITHUB_OUTPUT"; fi
# The desktop app bundles the phone app's Node shims, so a change to those builds it too.
if changed "$both|^packages/installer-(desktop|android)/"; then echo "desktop=true" >> "$GITHUB_OUTPUT"; fi
# What the Mac files are made from: the single files (build-sea.mjs), and the desktop app's own
# code and packaging for the .dmg files (mac-dmg).
if changed '^(scripts/build-sea\.mjs$|\.github/workflows/installer\.yml$|packages/installer-desktop/(src-tauri/|scripts/(build\.mjs|mac-tools\.sh)$))'; then
  echo "mac=true" >> "$GITHUB_OUTPUT"
fi
# What the store's page looks like, how smoothly it moves and how fast it starts comes from these:
# its sources, what it is built with, and what judges it.
shown='^(docs/screens/|packages/(core|runtime|store)/src/|packages/runtime/scripts/words\.mjs$|packages/store/((package|tsconfig[^/]*)\.json$|test/fixtures/screens/|scripts/(build-page|verify-screens|smooth|smooth-probe|bench-store)\.mjs$)|scripts/(bench-budgets\.json|calibrate\.mjs)$|package-lock\.json$|packages/installer-android/android-src/screenshots/|site/assets/(screens/|og\.jpg$)|\.github/workflows/ci\.yml$)'
if changed "$shown"; then echo "pictures=true" >> "$GITHUB_OUTPUT"; fi
# The website (site-docs/ builds it, with docs/ and some of the store's sources): built and its links
# checked in the changes job.
site='^(docs/|site/|site-docs/|scripts/(build-docs|sitemap)\.mjs$|packages/core/src/(catalog|labels|sigstore|tuf-verify)\.ts$|packages/store/src/page/(field|privileges)\.ts$|package\.json$)'
if [ "${code:-}" != true ] || changed "$site"; then echo "site=true" >> "$GITHUB_OUTPUT"; fi

# Live signing with Sigstore's public services (floors): only when the signing code, the TV's
# verifier, the trusted root or the cosign pin changed, for a release commit, and on a schedule or
# by hand. Every other run has the tests on recorded bundles. A push is read against BEFORE.
signing='^(packages/catalog-tools/src/(signer|metadata)\.ts|packages/core/src/(sigstore|tuf-verify|x509|der|canonical-json)\.ts|packages/store/src/service/trusted-root\.json|scripts/sigstore-e2e(-verify)?\.(mjs|cjs))$'
if [ ${#range[@]} = 0 ] || grep -Eq "$signing" <<< "$(git diff --name-only "${range[@]}")" ||
  grep -Eq '^[-+].*cosign' <<< "$(git diff "${range[@]}" -- .github/workflows)"; then
  echo "signing=true" >> "$GITHUB_OUTPUT"
fi

# The sweep: every language and size for a release commit on main, which is tagged only once that
# run is green (--full: also what passed before), and for a run that is neither a push nor a pull
# request (nothing); a part (--pr) for any other code change, the release pull request too.
if [ "${RELEASE:-false}" = true ] || [ -n "$release" ]; then
  args=--full
elif [ "$EVENT" != pull_request ] && [ "$EVENT" != push ]; then
  args=
elif [ "${code:-}" = true ]; then
  args=--pr
else
  echo "skip=true" >> "$GITHUB_OUTPUT"
  exit 0
fi
# Eight runners for every sweep. A shard of the part sweep spends about a minute getting ready and
# rendering its first pages, then about 2.5 renders a second: on five runners its 2,672 renders
# made screens the last job of a pull request (6.4 min, p50).
n=8
{
  echo "args=$args"
  echo "shards=$(seq "$n" | jq -sc --arg n "$n" 'map("\(.)/" + $n)')"
} >> "$GITHUB_OUTPUT"
