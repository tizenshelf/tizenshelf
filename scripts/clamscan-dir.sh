#!/usr/bin/env bash
# Scans a folder with ClamAV, signatures fresh from freshclam, in a container pinned by digest.
# A file over the size limits counts as a match, never as clean.
# Exits 0 when clean, 1 on a match, 2 when the scan could not run: anything but 0 stops a release.
#   bash scripts/clamscan-dir.sh DIR
set -uo pipefail
dir=$(cd "${1:?a folder to scan}" && pwd)
# The image the catalog's scan uses (tizenshelf-catalog, scripts/scan-pr.sh).
image="clamav/clamav:1.4@sha256:55e069d518bf0306ed598f1b8a3c686ec48dfa58361af2515ecc95df1ae0e9a8"
bash "$(dirname "$0")/retry.sh" docker pull -q "$image" > /dev/null || exit 2
# The signature download often has a bad minute: three tries before it is an error.
# shellcheck disable=SC2016 # for the shell in the container
docker run --rm -v "$dir:/scan:ro" "$image" sh -c '
  for wait in 20 60 0; do
    freshclam --quiet && exec clamscan --recursive --infected --max-filesize=1000M --max-scansize=1000M --alert-exceeds-max=yes /scan
    [ "$wait" -eq 0 ] || sleep "$wait"
  done
  exit 2'
