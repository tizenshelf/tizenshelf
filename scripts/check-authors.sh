#!/usr/bin/env bash
# Fails when a commit in the range has an author or committer other than the maintainer, GitHub
# itself or a bot. A wrong local git identity then never reaches main.
#   bash scripts/check-authors.sh <base> <head>
set -euo pipefail
allowed='^(voidnpe <362398322\+voidnpe@users\.noreply\.github\.com>|GitHub <noreply@github\.com>|[^<]*\[bot\] <[0-9]+\+[^@]*\[bot\]@users\.noreply\.github\.com>)$'
bad=$(git log --format='%h author: %an <%ae>%n%h committer: %cn <%ce>' "$1..$2" |
  sed -E 's/^([^ ]+ [a-z]+: )(.*)$/\2\t\1\2/' | grep -Ev "^${allowed%\$}"$'\t' | cut -f2 || true)
if [ -n "$bad" ]; then
  echo "Commits with an identity that is not allowed:"
  echo "$bad"
  exit 1
fi
