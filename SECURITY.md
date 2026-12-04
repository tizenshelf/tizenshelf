# Security

## Report a vulnerability

Report a vulnerability privately, in a GitHub security advisory:
<https://github.com/tizenshelf/tizenshelf/security/advisories/new>. Never open a
public issue for a vulnerability.

- We answer within 7 days.
- We send a fix or a plan within 30 days of the report.
- We publish the advisory when the fix is released. We publish it 90 days
  after the report at the latest, unless we agree on another date with you.
- We credit you, unless you ask us not to.

Test only against your own TV, computers, forks and accounts. Never open a
pull request that runs code against the catalog's workflows to prove a
point. Describe the attack in the advisory instead.

## What we protect

[How it stays safe](docs/security-model.md) explains the protection in seven
steps.
The [threat model](docs/security/threat-model.md) lists the details:

- what TizenShelf protects, and from whom;
- each place where an attacker can start;
- what each part does about it;
- the known limits.

A way past a control that it describes is a vulnerability. A known limit that
it names is not a vulnerability, unless you found a way to make it worse.

## Supported versions

Only the latest release gets security fixes. The store updates itself from
the catalog, and the desktop installer says when a newer one is out. The
Android installer does not check: download the latest release.

## Verify a release

`SHA256SUMS` lists every download of a release, except the signature files
`SHA256SUMS.sigstore.json` and the two provenance files,
`tizenshelf.intoto.jsonl` and `tizenshelf-installer-macos-arm64.intoto.jsonl`.
The Apple silicon installer is built in a later job, so it has its own
provenance file. Together, the two cover every file that `SHA256SUMS`
lists. Both are signed by the release workflow:

```sh
sha256sum -c SHA256SUMS
gh attestation verify tizenshelf-store-unsigned.wgt --repo tizenshelf/tizenshelf
```

The release workflow also signs `SHA256SUMS` with cosign. So cosign alone can
check it:

```sh
cosign verify-blob SHA256SUMS --bundle SHA256SUMS.sigstore.json --new-bundle-format \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github\.com/tizenshelf/tizenshelf/\.github/workflows/release\.yml@refs/tags/v'
```

These checks prove that the release workflow ran for a `v` tag. The workflow
refuses a tag whose commit is not on `main`, but a tag can carry its own copy
of the workflow, so this is not proof that the tag is on reviewed `main`. Also check that the
signed commit is the tag's and that it is on `main`:

```sh
git fetch origin main --tags
sha=$(git rev-parse 'vX.Y.Z^{commit}')
cosign verify-blob SHA256SUMS --bundle SHA256SUMS.sigstore.json --new-bundle-format \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github\.com/tizenshelf/tizenshelf/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-github-workflow-sha "$sha"
git merge-base --is-ancestor "$sha" origin/main && echo "the release commit is on main"
```

ClamAV scans every file before the upload, with signatures fetched during the
release.

The store widget builds byte for byte the same from the tag. So you can also
rebuild it and compare:

```sh
git checkout vX.Y.Z && npm ci
TIZENSHELF_VERSION=vX.Y.Z TIZENSHELF_RELEASE=1 npm run build
sha256sum packages/store/out/tizenshelf-unsigned.bin
```

## The catalog's signature

Nobody holds a key that signs the catalog. The catalog repository's own
`publish` and `timestamp` workflows sign its metadata on `main`, with
Sigstore keyless signing. The metadata files are `timestamp.json` and
`N.targets.json` on the catalog site. Each file holds its Sigstore bundle
next to the signed part.

1. The workflow gets a GitHub OIDC token.
2. Fulcio gives the workflow a certificate for ten minutes, for exactly that
   workflow.
3. The workflow signs the metadata.
4. The signature goes into the public Rekor log.

The store checks every file offline. Sigstore's trusted root ships inside
the store. The store checks that:

- the certificate chains to a Fulcio CA in the trusted root;
- the certificate names the `publish` or `timestamp` workflow on
  `refs/heads/main` of `tizenshelf/tizenshelf-catalog`;
- the certificate names GitHub's OIDC issuer;
- the certificate names that repository and ref as the source, so the
  workflow fails when another repository calls it;
- the certificate was valid when Rekor recorded the signature;
- Rekor's signed entry timestamp and inclusion proof match the Rekor key in
  the trusted root;
- the signature covers the exact bytes.

Then the store applies the rules of TUF:

- A version number never goes down.
- The timestamp expires after one day. The workflow signs it again twice a
  day.
- The timestamp pins the targets file by hash. The targets file pins every
  entry.
- The store reads two mirrors. It keeps the newest copy that verifies.
- The store refuses a timestamp that expires more than 7 days ahead, targets
  that expire more than 120 days ahead, and a version that jumps more than a
  million. One rogue signature then cannot freeze the catalog.
- Installs and updates need a timestamp verified in the last 48 hours. An
  older catalog is only shown.

### What this trusts

- **Whoever can change `main` of the catalog can sign.** The workflows sign
  what `main` holds. Every change to `main` goes through a pull request, and
  no one can force-push. One maintainer merges today, and the ruleset lets an
  admin bypass the approval, so most changes have no second reviewer. The
  signing job is the only job with `id-token: write`, and every signature it
  makes is public in Rekor.
- **Every signature is public.** Rekor shows each signature under the
  catalog's identity. Anyone can look for a signature that no workflow run
  explains.
- **Sigstore and GitHub are trusted.** A compromised Fulcio could sign. So
  could GitHub, if it made OIDC tokens for the workflow. Such a signature is
  public in Rekor. The store does not check Fulcio's certificate transparency
  timestamps (SCTs).
- **Sigstore's keys change.** A new Fulcio CA or Rekor key reaches the TV in
  a store update. The update ships Sigstore's new `trusted_root.json`
  (`packages/store/src/service/trusted-root.json`). Sigstore announces such
  changes well ahead. A store without that update stops refreshing the
  catalog.
- **Rekor v1 only.** The store does not accept bundles from the newer Rekor
  v2 log yet. The workflows pin a cosign that writes Rekor v1 entries.

### Check a catalog file yourself

The signed bytes are the canonical JSON of `signed`. `jq -cjS` writes it for
this metadata. To check a file as the TV does:

```sh
curl -sO https://tizenshelf.github.io/tizenshelf-catalog/timestamp.json
jq -cjS .signed timestamp.json > signed.json
jq .bundle timestamp.json > bundle.sigstore.json
cosign verify-blob --bundle bundle.sigstore.json \
  --certificate-identity-regexp '^https://github.com/tizenshelf/tizenshelf-catalog/\.github/workflows/(publish|timestamp)\.yml@refs/heads/main$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com signed.json
```

## First install

The installer makes a new certificate for the TV. It then gives the
certificate to the store over the local network.
[Certificate handoff](docs/handoff.md) has the details. In short, the
installer:

1. installs and starts the store;
2. serves the sealed certificate on the computer, to the TV's address only;
3. writes a pointer and a descriptor with the key into the TV's shared
   folder, with owner-only mode.

The store fetches both files and deletes them. The store then sends an
acknowledgement, an HMAC under the key. Only then does the installer count
the install as done. The installer throws the certificate away and reports a
possible leak after:

- a fetch from another address;
- a second fetch;
- a bad acknowledgement or no acknowledgement.

### Residual risk

- **Malware already on the TV** can read the descriptor before the store
  deletes it. Apps of the same user can read the folder, whatever the file
  mode. The malware can then fetch the certificate before the store does.
- **The thief also holds the key.** So it can send a valid acknowledgement,
  and the installer can report success. The store's health check then shows
  the stolen handoff, because the store's own fetch fails.
- **A planted pointer does not work.** The store keeps only a certificate
  whose author certificate signed the store.
- **The local network sees the handoff.** The key and the ciphertext cross
  the local network without encryption. Someone who records the traffic
  during the install holds both.

The installer never uses the certificate that TizenBrew Installer made.
TizenBrew Installer keeps it, with its password, in the TV's shared folder,
where every app on the TV can read it. The store's health check warns about
that file and can remove it once you no longer need TizenBrew Installer. The
[threat model](docs/security/threat-model.md#known-limits) also explains how
one malicious app on the TV could take over the store.
