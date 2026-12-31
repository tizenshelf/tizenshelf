# Catalog and trust

[How it stays safe](security-model.md) names the code behind each check on
this page.

The catalog is live at
[tizenshelf.github.io/tizenshelf-catalog](https://tizenshelf.github.io/tizenshelf-catalog/).
Automatic merging is built but switched off, so the maintainer merges every
change. Only apps with the Reviewed badge (TizenTube and Nuvio today) had a
person read the package. The rules below are the rules in the code.

## The line from the source to your TV

An app from the catalog reaches your TV only along one line:

1. **Source.** The author's GitHub release or npm package. The catalog entry
   names the author's account by its numeric id, or the npm maintainers.
2. **Pinned.** The catalog entry names one exact version, the size of its file
   and its SHA-256 hash.
3. **Scanned.** Malware scanners, a static scan and a run in a TV emulator
   check every version.
4. **Merged.** The maintainer merges every new app, and every update that the
   rules do not allow to merge alone. An app gets the Reviewed badge only
   after a person read its package and entry.
5. **Signed.** The catalog's own workflow signs the catalog with Sigstore. The
   signature is in a public log.
6. **Your TV.** The store checks the signature, the hash and the access list
   before it installs the app.

The catalog lives in its own repository,
[tizenshelf/tizenshelf-catalog](https://github.com/tizenshelf/tizenshelf-catalog).
Each app is one JSON file in its `apps/` folder.

## Badges

Every app shows its badge, its author and what it can access before you
install it.

| Badge            | What it means                                                                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Verified**     | Rebuilt from its source and identical to the published file, clean in the TV emulator, confirmed by its author, and approved by a reviewer once.                 |
| **Reviewed**     | Scanned, and a reviewer looked at the package and its entry.                                                                                                     |
| **Not reviewed** | Scanned as every app is: the static scan, the malware scanners and the run in the TV emulator. The owner approved the listing. Nobody read the package in depth. |

No app has the **Verified** badge yet. The catalog tools refuse the badge
without a matching rebuild and the author's confirmation file.

The store shows apps that are **Not reviewed** with the others while **Show unreviewed
apps** is on, as it is at first, and installs one only after a full warning.
Such an app gets new versions from the update bot, and the store
installs them as the app's update setting says.

Every day, the catalog searches GitHub and npm for apps and proposes each
one that it finds as an entry, in a pull request that the owner approves.
The catalog tools can also publish such apps as a second list, without an
entry in `apps/`. The store would never update the apps of that list. The
catalog does not publish it, so every app in the catalog today has an entry.

## What the app page shows

- **Sites it may reach**: the hosts that the catalog entry declares. The
  app's own rules block every other site.
- **Reached in TizenShelf's test run**: the hosts that the app reached in the
  TV emulator.
- **The website's own servers**: for a site modification, the hosts of the
  website itself.
- The access that the app asks for, in plain words. For example
  **Media keys on the remote** or **Save files on the TV**.
- **What it does on your TV**: what the catalog's scan found that the access
  list does not say. For example, the app is open to your home network, or
  it starts when the TV turns on. An app that any device on your Wi-Fi can
  reach asks before it installs, also when a person reviewed it.
- **From source to your TV**: the source, the pinned version and the badge.

The store writes each app's `config.xml` with only the access and the sites
that its catalog entry lists. A native app (`.tpk`) stays as its author built it:
the store refuses it when it asks for other access than its entry lists. Nothing
limits the sites that it reaches.

Some native apps contain machine code. We can check only a part of what it does,
and the page of the app says so.

## How an app gets into the catalog

1. Someone opens a pull request that adds `apps/<id>.json`. The
   [`tizenshelf submit`](developers.md#tizenshelf-submit) command does this for
   you.
2. The scan runs without any secret. It downloads the file and checks the
   pinned size and hash. Then it:
   - reads every file of the package for risky code, and flags any privilege
     above the public level,
   - runs ClamAV, OSV-Scanner and YARA, and looks up the package on
     VirusTotal when the catalog has a key,
   - runs the app in the TV emulator with the clock set to now, +30, +90 and
     +365 days. Every request to a host that the entry does not declare is a
     finding. A native app does not run there,
   - for a native app, lists what its code asks of the TV: starting other
     programs, loading code, opening a port, folders outside its own. A .NET
     file under another name is a finding,
   - rebuilds the app from source, if the entry has a build recipe,
   - compares the version with the earlier one,
   - asks GitHub and npm directly about the source. It never takes these facts
     from the pull request.

   The catalog's
   [review document](https://github.com/tizenshelf/tizenshelf-catalog/blob/main/docs/review.md#the-scan)
   has each check in full.

3. A bot comment shows the result as a review card.
4. A reviewer reviews a new app and approves it.

### When an update merges alone

An update from the catalog's update bot can merge without a reviewer only
when all of these are true:

- A reviewer approved the app before.
- Only the version pins changed, and the facts from GitHub and npm match the
  entry.
- The app asks for nothing new and talks to no new domain, and the scan has
  no finding of a new kind.
- The emulator run and the malware scanners are clean.
- It is not a native app.
- No `upstream-changed` issue is open for the app.

If one rule fails, a reviewer decides, and the comment says which rule failed.
A version that merged alone reaches TVs later. The early group gets it 24
hours after the merge, and everyone else 72 hours after. The rules in full,
with the exception for the store's own release, are in the catalog's
[merge document](https://github.com/tizenshelf/tizenshelf-catalog/blob/main/docs/merging.md).

Every day, the catalog asks GitHub and npm again about every app. If an owner,
a tag, a release file or an npm maintainer changed, it opens an
`upstream-changed` issue. Until a reviewer closes it, updates of that app need a
reviewer.

### Reports and revocations

To report an app, use the "Report an app" form in the catalog's issues. On
the TV, the app page has **Report a problem** with a QR code. A report never
removes an app by itself: people look at it first.

A version that proves unsafe is revoked. The list of revoked versions is a
signed part of the catalog and can only grow. The store never offers a revoked
version again, as an update or as an undo.

## The catalog's signature

Nobody holds a key that signs the catalog. The catalog repository's own
`publish` and `timestamp` workflows sign it with Sigstore keyless signing:

1. The workflow runs on `main`. GitHub gives it an identity token.
2. Sigstore's Fulcio service gives the workflow a certificate for ten minutes,
   for exactly that workflow.
3. The workflow signs the catalog metadata. The signature goes into Sigstore's
   public Rekor log.

The store has Sigstore's trusted root built in. It checks each signature on
the TV, with no network access:

- The certificate chains to a Fulcio CA in the trusted root.
- The certificate names the `publish` or `timestamp` workflow, on
  `refs/heads/main` of `tizenshelf/tizenshelf-catalog`, and GitHub's token
  issuer.
- The certificate was valid when Rekor recorded the signature.
- Rekor's signed timestamp and inclusion proof are correct.
- The signature covers the exact bytes.

Then the store applies the rules of TUF (The Update Framework):

- A version number never goes down. The TV refuses an older catalog than the
  newest one it saw.
- The timestamp expires after one day. The workflow signs it again twice a
  day. A catalog that is too old is stale.
- The timestamp pins the targets file by hash. The targets file pins every
  entry.
- The store reads two mirrors and keeps the newest copy that verifies.
- An expiry or a version too far ahead is refused, so one rogue signature
  cannot freeze the catalog.
- Installs and updates need a catalog verified in the last 48 hours.

To check a catalog file as the TV does, take the canonical JSON of its
`signed` part (`jq -cjS` writes it) and verify it against its bundle:

```sh
curl -sO https://tizenshelf.github.io/tizenshelf-catalog/timestamp.json
jq -cjS .signed timestamp.json > signed.json
jq .bundle timestamp.json > bundle.sigstore.json
cosign verify-blob --bundle bundle.sigstore.json \
  --certificate-identity-regexp '^https://github.com/tizenshelf/tizenshelf-catalog/\.github/workflows/(publish|timestamp)\.yml@refs/heads/main$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com signed.json
```

## What your TV checks

| When                     | Check                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------- |
| Every catalog refresh    | Signature, identity, Rekor proof, version, expiry and hashes, as above.                 |
| Every install and update | The file's size and SHA-256 hash, before the store unpacks it.                          |
| Every install and update | The version is offered to this TV (rollout) and is not revoked.                         |
| Every install and update | `config.xml` gets only the access and the sites that the entry declares.                |
| Every install and update | A native app asks for what the entry says and for nothing that the store refuses.       |
| Every undo               | The catalog is fresh, the old version is not revoked, the kept file still has its hash. |
| Icons and screenshots    | Each picture is pinned by size and hash like the app file.                              |

The store refreshes the catalog every six hours while its service runs. If a
refresh fails, the store shows the last good copy and the health check says
so.

## What these checks cannot stop

- **Whoever can change `main` of the catalog can sign.** Branch protection on
  `main` is the signing control. One maintainer merges today, and an admin
  can bypass the approval, so most changes have no second reviewer.
- **Sigstore and GitHub are trusted.** A compromised Fulcio, or GitHub, could
  sign. That signature would be public in Rekor. The store does not check
  Fulcio's certificate transparency timestamps.
- **Sigstore's keys change.** A new Fulcio CA or Rekor key reaches the TV in a
  store update. A store that did not update stops refreshing the catalog.
- **Rekor v1 only.** The store does not accept bundles from the newer Rekor
  v2 log yet. The workflows pin a cosign that writes Rekor v1 entries.
- **Machine code can hide what it does.** The scan of a native app lists the
  functions that its code asks for. Code can also load other code while it runs,
  or ask the TV without a function that has a name.
- **The TV does not stop a native app from removing other apps.** On the Tizen 10
  emulator, with Developer Mode on for 127.0.0.1, a native app with only the
  `internet` privilege connected to the TV's debug bridge and removed another app.
  The TV asked nothing and showed nothing. A `.wgt` with a service can do the same.
  What stands between is the review.
- **A review is not a proof.** A reviewer and the scan can miss bad code. The
  service guard of a packed module is a fence, not a boundary.

## Check a release yourself

`SHA256SUMS` lists every download of a release except the signature and
provenance files. The release workflow signs it with Sigstore, and GitHub
keeps the build provenance: `tizenshelf.intoto.jsonl` covers every file. In
releases up to 0.7.0 the Apple silicon installer has its own file,
`tizenshelf-installer-macos-arm64.intoto.jsonl`. ClamAV scans every file
before the upload.

In the folder of the downloads:

```sh
sha256sum --check --ignore-missing SHA256SUMS
gh attestation verify tizenshelf-store-unsigned.wgt --repo tizenshelf/tizenshelf
```

These checks prove that the release workflow ran for a `v` tag. A tag can
carry its own copy of the workflow, so also check that the signature was made
for the tag's commit and that the commit is on `main`:

```sh
git fetch origin main --tags
sha=$(git rev-parse 'vX.Y.Z^{commit}')
cosign verify-blob SHA256SUMS --bundle SHA256SUMS.sigstore.json --new-bundle-format \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github\.com/tizenshelf/tizenshelf/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-github-workflow-sha "$sha"
git merge-base --is-ancestor "$sha" origin/main && echo "the release commit is on main"
```

The store builds byte for byte the same from the tag, so you can also rebuild
it and compare its hash with the line for `tizenshelf-store-unsigned.wgt` in
`SHA256SUMS`:

```sh
git checkout vX.Y.Z && npm ci
TIZENSHELF_VERSION=vX.Y.Z TIZENSHELF_RELEASE=1 npm run build
sha256sum packages/store/out/tizenshelf-unsigned.bin
```

The [threat model](security/threat-model.md) lists every known limit, and
[SECURITY.md](../SECURITY.md) says how to report a vulnerability.
