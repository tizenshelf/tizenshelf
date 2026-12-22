#!/usr/bin/env bash
# The release decisions of release-pr.yml and release.yml. If one fails in a workflow, its
# ::error:: line says why; reproduce with the same arguments in a checkout with the history.
#
#   release.sh green SHA            passes only when ci.yml finished green for a push to main on
#                                   exactly SHA, and swept every screen there: a push does that for
#                                   a release commit only (changes.sh), any other commit needs a
#                                   nightly run or one by hand as well (needs GH_TOKEN with
#                                   actions: read, GITHUB_REPOSITORY)
#   release.sh version SHA          prints the version a commit of main releases, or nothing
#   release.sh waits VERSION RANGE  prints the commit in RANGE that releases VERSION and still
#                                   waits for ci before it is tagged, or nothing (also GITHUB_SHA)
set -euo pipefail

# ci.yml's runs on main for a commit and an event, as JSON lines. The query narrows the list; the filter
# checks every field again, so a query parameter the API ignores never passes another commit's run.
runs() {
  gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?head_sha=$1&event=$2&branch=main&per_page=100" |
    jq -c --arg sha "$1" --arg event "$2" '.workflow_runs[] | select(.head_sha == $sha and .event == $event and .head_branch == "main")'
}
passed() {
  runs "$1" "$2" | jq -e 'select(.status == "completed" and .conclusion == "success")' > /dev/null
}

# A release commit's subject is exactly the release pull request's title (squash adds the number),
# so text in a commit body cannot cut a release. A merge commit releases what it merged.
version() {
  git log --format=%s "$1^1..$1" |
    sed -nE 's/^chore\(release\): (v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?)( \(#[0-9]+\))?$/\1/p' |
    sed -n 1p
}

case "${1:-}" in
  green)
    sha=${2:-}
    if ! [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then
      echo "::error::'$sha' is not a commit id"
      exit 2
    fi
    if ! passed "$sha" push; then
      echo "::error::ci has not finished green on main for $sha, so it is not released. Wait for its run, or re-run it if it failed for no fault of the code."
      exit 1
    fi
    if [ -z "$(version "$sha")" ] && ! passed "$sha" workflow_dispatch && ! passed "$sha" schedule; then
      echo "::error::ci has not swept every screen on $sha: a push does that for a release commit only. Run ci by hand on main (Actions, ci, Run workflow), and try again once it is green."
      exit 1
    fi
    echo "ci finished green on main for $sha."
    ;;
  version)
    version "$2"
    ;;
  waits)
    release=""
    for sha in $(git rev-list --first-parent "$3"); do
      if [ "$(version "$sha")" = "$2" ]; then
        release=$sha
        break
      fi
    done
    [ -n "$release" ] || exit 0
    # (the commit just pushed: its run may not be listed yet)
    if runs "$release" push | jq -e 'select(.status != "completed" or .conclusion == "success")' > /dev/null ||
      [ "$release" = "$GITHUB_SHA" ]; then
      echo "$release"
      exit 0
    fi
    echo "::error::$2 is merged as $release but cannot be tagged: ci on that commit is not green and not running. Re-run its ci if it failed for no fault of the code. Otherwise fix main, run ci by hand on it and, once that is green too, run this workflow by hand with $2 to tag main instead." >&2
    exit 1
    ;;
  *)
    echo "usage: release.sh green SHA | version SHA | waits VERSION RANGE" >&2
    exit 2
    ;;
esac
