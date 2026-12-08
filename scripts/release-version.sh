#!/usr/bin/env bash
# usage: release-version.sh SHA   (in a checkout with the history)
# Prints the version a commit of main releases, or nothing. A release commit's subject is exactly the
# release pull request's title (squash adds the number), so text in a commit body cannot cut a
# release. A merge commit releases what it merged: its own subject only names the branch.
set -euo pipefail
git log --format=%s "$1^1..$1" |
  sed -nE 's/^chore\(release\): (v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?)( \(#[0-9]+\))?$/\1/p' |
  sed -n 1p
