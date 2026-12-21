#!/usr/bin/env bash
# Runs a command that talks to an outside service (npm ci, Gradle's downloads, browser and tool
# downloads) and tries it again when it failed the way an outside service fails: refused (429,
# or 403 from Gradle's distribution server, which refuses busy runners so), broken (5xx), unreachable or timed out. Waits about 30 s, 1, 2 and 4 minutes, each with up to
# half again of random jitter so parallel jobs do not come back together, or longer when the
# answer named a Retry-After; about 8 to 12 minutes in all. A failure of any other kind (a
# compile error, a failing test) is not tried again. When the outside service still fails at the
# end, the step says so with an "outside service" error, which rerun.yml reads to run the job
# once more.
#   bash scripts/retry.sh npm ci
# RETRY_WAITS replaces the waits (seconds, space-separated), for the tests.
set -uo pipefail
TRANSIENT='(status code|HTTP|response code|code:?|returned error:) ?(429|5[0-9][0-9])|Too Many Requests|toomanyrequests|Service Unavailable|Bad Gateway|Gateway Time-?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|ENETUNREACH|socket hang up|Connection (reset|refused|timed out)|timed out|Could not (GET|HEAD) |Temporary failure in name resolution|TLS handshake|unexpected EOF|Remote end closed|npm error code E(429|5[0-9][0-9])|Failed to fetch|Temporary failure resolving|Could not connect to|i/o timeout|deadline exceeded|no such host|error sending request|request error while accessing|fetching ambient OIDC credentials: invalid character|response code: 403 for URL: https://services\.gradle\.org/'
log=$(mktemp)
trap 'rm -f "$log"' EXIT
read -r -a waits <<< "${RETRY_WAITS:-30 60 120 240}"
tries=$((${#waits[@]} + 1))
started=$SECONDS
for ((try = 1; ; try++)); do
  "$@" 2>&1 | tee "$log"
  status=${PIPESTATUS[0]}
  [ "$status" -eq 0 ] && exit 0
  if ! grep -Eiq "$TRANSIENT" "$log"; then
    exit "$status"
  fi
  if [ "$try" -ge "$tries" ]; then
    echo "::error title=outside service::'$*' failed $try times over $(((SECONDS - started) / 60)) min, each time as an outside service fails (refused, broken or unreachable). Not a defect of this change: run the job again later."
    exit "$status"
  fi
  wait=${waits[$((try - 1))]}
  wait=$((wait + (wait > 0 ? RANDOM % (wait / 2 + 1) : 0)))
  # A Retry-After in the answer (seconds) asks for at least that long, up to 10 minutes.
  after=$(grep -Eio 'retry-after:? *[0-9]+' "$log" | grep -Eo '[0-9]+' | sort -n | tail -n 1)
  if [ -n "$after" ] && [ "$after" -gt "$wait" ]; then wait=$((after < 600 ? after : 600)); fi
  echo "::warning::'$*' failed with $status as an outside service fails (try $try of $tries); trying again in ${wait}s"
  sleep "$wait"
done
