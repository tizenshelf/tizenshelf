#!/usr/bin/env bash
# Runs a command up to three times, 15 and then 45 seconds apart, for the CI steps that fail when
# a registry or a download host has a bad minute (npm ci, browser and scanner downloads).
#   bash scripts/retry.sh npm ci
set -uo pipefail
for wait in 15 45 0; do
  "$@" && exit 0
  status=$?
  [ "$wait" -eq 0 ] && break
  echo "::warning::'$*' failed with $status; trying again in ${wait}s"
  sleep "$wait"
done
exit "$status"
