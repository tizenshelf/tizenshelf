#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
# Fails on notes that point at private plans or tracking in the source, site and documents, and on
# the project's old name anywhere in the tracked files. The patterns are split so this file does
# not match itself.
#   scripts/check-markers.sh [repository, default this one]
set -uo pipefail
cd "${1:-$(dirname "$0")/..}" || exit 2
status=0
found() {
  git grep -nI "$@"
  case $? in 0) status=1 ;; 1) ;; *) exit 2 ;; esac
}
found -E '\bpony''tail:|\b(Plan|Task|round) [0-9]' -- packages site docs
found -iE 'open''shelf|opn''shlf'
exit "$status"
