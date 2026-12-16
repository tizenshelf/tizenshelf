#!/usr/bin/env bash
# Scans a folder with ClamAV in a container pinned by digest. A file over the size limits counts as
# a match, never as clean.
# The signatures live in CLAMAV_DB (a folder the workflow keeps in its cache) and freshclam brings
# them up to date first. ClamAV's download servers refuse a runner now and then (16 Dec 2026: three
# tries in a row, the v0.10.0 release stopped): then the kept signatures are used if freshclam last
# updated them under 48 hours ago, the same age a TV's own scanner would have at worst. Older or
# none: the scan could not run. Every freshclam and clamscan line goes to the log.
# Exits 0 when clean, 1 on a match, 2 when the scan could not run: anything but 0 stops a release.
#   bash scripts/clamscan-dir.sh DIR      scan DIR
#   bash scripts/clamscan-dir.sh --update  only bring the signatures in CLAMAV_DB up to date
set -uo pipefail
db=${CLAMAV_DB:-${RUNNER_TEMP:-/tmp}/clamav-db}
mkdir -p "$db"
chmod 777 "$db" # the container's clamav user writes there
if [ "${1:-}" = --update ]; then
  scan=""
else
  scan=$(cd "${1:?a folder to scan, or --update}" && pwd)
fi
# The catalog's copy of this script (tizenshelf-catalog, scripts/clamscan-dir.sh) pins the same image.
image="clamav/clamav:1.4@sha256:55e069d518bf0306ed598f1b8a3c686ec48dfa58361af2515ecc95df1ae0e9a8"
# An empty Docker login: a runner's stored Docker Hub login went bad on 16 Dec 2026 ("authentication
# required - incorrect username or password") and refused even this public image.
DOCKER_CONFIG=$(mktemp -d)
export DOCKER_CONFIG
bash "$(dirname "$0")/retry.sh" docker pull -q "$image" || {
  echo "::error::could not pull $image"
  exit 2
}
# (sh as the entry point: the image's own one changes the owner of the signature folder, which a
# rootless container may not; freshclam drops to the clamav user, who may write there)
# shellcheck disable=SC2016 # for the shell in the container
docker run --rm -e SCAN="${scan:+/scan}" -v "$db:/var/lib/clamav:z" ${scan:+-v "$scan:/scan:ro,z"} --entrypoint sh "$image" -c '
  fresh=no
  for wait in 30 90 0; do
    if freshclam --stdout; then fresh=yes; break; fi
    echo "freshclam failed; next try in ${wait}s"
    [ "$wait" -eq 0 ] || sleep "$wait"
  done
  ls -l /var/lib/clamav
  if [ "$fresh" = no ]; then
    recent=$(find /var/lib/clamav -name "daily.c[lv]d" -mmin -2880)
    if [ -z "$recent" ]; then
      echo "::error::ClamAV: freshclam failed three times and no signatures from the last 48 hours are kept"
      exit 2
    fi
    echo "::warning::ClamAV: freshclam failed three times; scanning with the kept signatures: $(sigtool --info "$recent" | grep -E "^(Version|Build time):" | tr "\n" " ")"
  fi
  [ -n "$SCAN" ] || exit 0
  exec clamscan --recursive --infected --max-filesize=1000M --max-scansize=1000M --alert-exceeds-max=yes "$SCAN"'
code=$?
case $code in
  0 | 1) exit $code ;;
  *) echo "::error::ClamAV could not scan (exit $code): the lines above say why"; exit 2 ;;
esac
