#!/usr/bin/env bash
# usage: release-notes.sh vX.Y.Z
# Prints the notes of a GitHub release in a fixed outline: New, Fixed and Known problems, taken
# from the version's section of CHANGELOG.md, then Install, with a direct link to this release's
# installer for each system, and last, folded away, how to check the files. Fails when
# CHANGELOG.md has no section for the version, an empty one, text before the section's first
# list, or a list other than New, Fixed and Known problems.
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
section=$(printf '%s\n' "$section" | sed '/./,$!d')
if ! printf '%s\n' "$section" | awk '
  /^### / { if ($0 != "### New" && $0 != "### Fixed" && $0 != "### Known problems") exit 1; seen = 1; next }
  !seen && /[^[:space:]]/ { exit 1 }'; then
  echo "CHANGELOG.md: the section for $version must hold only the lists New, Fixed and Known problems" >&2
  exit 1
fi
# The changelog's lists are the top level of the notes.
new=$(printf '%s\n' "$section" | sed 's/^### /## /')
dl="https://github.com/tizenshelf/tizenshelf/releases/download/$tag"
cat <<NOTES
$new

## Install

- **Android phone**: [Download]($dl/tizenshelf-installer-android.apk)
- **Windows**: [Most PCs]($dl/tizenshelf-installer-windows-x64.exe) or [Arm]($dl/tizenshelf-installer-windows-arm64.exe)
- **Mac**: [Apple silicon]($dl/tizenshelf-installer-macos-arm64.tar.gz) or [Intel]($dl/tizenshelf-installer-macos-x64.tar.gz)
- **Linux**: [Most PCs]($dl/tizenshelf-installer-linux-x64.tar.gz) or [Arm]($dl/tizenshelf-installer-linux-arm64.tar.gz)

On a Mac or Linux, unpack the file and run the program inside it. The installer guides you through
each step; [Getting started](https://tizenshelf.github.io/tizenshelf/docs/getting-started.html)
explains them, and what to do when your system warns about the download.

Already have TizenShelf? It updates itself on the TV.

<details>
<summary>Check the files: hashes, signatures and build provenance</summary>

ClamAV scanned every file before the upload. \`SHA256SUMS\` lists the hash of every download
except the signature and provenance files. The release workflow signed it with Sigstore, and
GitHub keeps the build provenance: \`tizenshelf.intoto.jsonl\` covers every file, except the Apple
silicon installer, which is built later and has \`tizenshelf-installer-macos-arm64.intoto.jsonl\`.

Check a download, in the folder of both files:

\`\`\`sh
sha256sum --check --ignore-missing SHA256SUMS
gh attestation verify <file> --repo tizenshelf/tizenshelf
\`\`\`

On macOS, use \`shasum -a 256 --check --ignore-missing SHA256SUMS\`. On Windows, run
\`certutil -hashfile <file> SHA256\` and compare the result with the line in \`SHA256SUMS\`.

Check the signature of \`SHA256SUMS\` with cosign alone, and that it was made for this tag's
commit on \`main\`:

\`\`\`sh
git fetch origin main --tags
sha=\$(git rev-parse '$tag^{commit}')
cosign verify-blob SHA256SUMS --bundle SHA256SUMS.sigstore.json --new-bundle-format \\
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \\
  --certificate-identity-regexp '^https://github\\.com/tizenshelf/tizenshelf/\\.github/workflows/release\\.yml@refs/tags/v' \\
  --certificate-github-workflow-sha "\$sha"
git merge-base --is-ancestor "\$sha" origin/main && echo "the release commit is on main"
\`\`\`

Also in this release: \`tizenshelf-store-unsigned.wgt\`, the store as the installer signs it for
your TV, which builds byte for byte the same from the tag, and \`tizenshelf.cdx.json\`, the list
of everything it is built from.
[Check a release yourself](https://tizenshelf.github.io/tizenshelf/docs/trust.html#check-a-release-yourself)
has the details, and
[How your TV stays safe](https://tizenshelf.github.io/tizenshelf/safety.html) the whole chain.

</details>
NOTES
