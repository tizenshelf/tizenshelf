#!/usr/bin/env bash
# usage: release-notes.sh vX.Y.Z
# Prints the notes of a GitHub release: how to install, which file to take, how to check it, then
# the version's own section of CHANGELOG.md. Fails when CHANGELOG.md has no section for it.
set -euo pipefail
tag=$1
version=${tag#v}
section=$(awk -v v="$version" '
  index($0, "## [" v "]") == 1 { on = 1; next }
  on && /^## \[/ { exit }
  on { print }' CHANGELOG.md)
if [ -z "${section//[[:space:]]/}" ]; then
  echo "CHANGELOG.md has no section for $version" >&2
  exit 1
fi
cat <<NOTES
## Install

You need a Samsung TV with Tizen and a phone or computer on the same network, once.
The [getting started guide](https://tizenshelf.github.io/tizenshelf/docs/getting-started.html)
walks you through it.

| Your device | File |
| --- | --- |
| Android phone | \`tizenshelf-installer-android.apk\` |
| Windows (most PCs) | \`tizenshelf-installer-windows-x64.exe\` |
| Windows on Arm | \`tizenshelf-installer-windows-arm64.exe\` |
| Mac with Apple silicon | \`tizenshelf-installer-macos-arm64.tar.gz\` |
| Mac with Intel | \`tizenshelf-installer-macos-x64.tar.gz\` |
| Linux (x64) | \`tizenshelf-installer-linux-x64.tar.gz\` |
| Linux (Arm) | \`tizenshelf-installer-linux-arm64.tar.gz\` |

On a Mac or Linux, unpack the \`.tar.gz\` and run the file inside. The installer finds the TV, helps you turn on Developer Mode and installs the store. After that,
the store on the TV installs and updates apps on its own.

## Check what you downloaded

Every file was scanned with ClamAV before publishing. \`SHA256SUMS\` lists their hashes, signed
with Sigstore by this repository's release workflow; GitHub keeps the build provenance.

\`\`\`sh
sha256sum --check --ignore-missing SHA256SUMS
gh attestation verify <file> --repo tizenshelf/tizenshelf
\`\`\`

[How your TV stays safe](https://tizenshelf.github.io/tizenshelf/safety.html)

## What's new
$section
NOTES
