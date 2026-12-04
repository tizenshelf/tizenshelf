# How it stays safe

This page explains how an app gets from its author to your TV. It also
explains what stops a bad package on the way. Each step names the code that does it. The
[threat model](security/threat-model.md) has the attackers and the known
limits.

## 1. Hash pinning

Each [entry](glossary.md) in the catalog pins one exact version of an app.
The entry holds the URL, the size in bytes and the SHA-256 hash of the
package. Icons and screenshots are pinned in the same way.

The store downloads the package and compares its size and hash with the
entry. It stops before it unpacks anything if they differ. A changed file on
the author's server cannot reach your TV.

Code: `validateEntry` in `packages/core/src/catalog.ts`, and
`packages/core/src/hash.ts`.

## 2. The scan

Every pull request to the catalog starts the scan. The scan has no secrets
and a read-only token. It:

- downloads the package and checks the pinned size and hash;
- reads every file for risky code: privileges, hosts, `eval`, remote
  scripts, `child_process`, the shared folder, the debug bridge and its
  protocol, connections to the TV itself, obfuscated code and native
  binaries;
- flags any privilege above the public level;
- runs ClamAV, OSV-Scanner and YARA;
- looks up the package on VirusTotal by its hash, when the catalog has a
  VirusTotal key. It never uploads the package;
- runs the app in the TV emulator with the clock at now, +30, +90 and +365
  days. A request to a host that the entry does not declare is a finding;
- rebuilds the app from source, if the entry has a build recipe;
- asks GitHub and npm about the source itself. It never takes these facts
  from the pull request.

Every week, the catalog scans every listed package again with ClamAV and
YARA. After a match, each update of that app needs a reviewer, until a
reviewer closes the issue.

Code: `packages/catalog-tools/src/scan.ts`, `dynamic-run.ts`, `rebuild.ts`
and `resolve.ts`. The catalog's
[review document](https://github.com/tizenshelf/tizenshelf-catalog/blob/main/docs/review.md)
has the full list.

## 3. The review and the badges

Only the apps with the Reviewed badge were read by a person: TizenTube and
Nuvio today. The other apps are scanned and marked Community. The review card
on each pull request shows the result of the scan. The badge on the app page
tells you how far the review went:

| Badge         | What it means                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------- |
| **Verified**  | Rebuilt from source and identical, clean in the TV emulator, confirmed by its author, approved. |
| **Reviewed**  | Scanned, and a reviewer looked at the package and its entry.                                    |
| **Community** | Scanned. Nobody reviewed it. Hidden until you turn on unreviewed apps.                          |

A Community app listed in the catalog gets new versions from the update bot,
and the store installs them as the app's update setting says. A Community app
that the daily search only found is never updated.

An update from the update bot can merge without a reviewer only when every
rule of the merge rule passes. Automatic merging is switched off today.
Code: `packages/catalog-tools/src/merge-rule.ts`.

## 4. Sigstore keyless signing

Nobody holds a key that signs the catalog. The catalog's `publish` and
`timestamp` workflows sign it on `main`:

1. GitHub gives the workflow an identity token.
2. Sigstore's Fulcio service gives the workflow a certificate for ten
   minutes.
3. The workflow signs the catalog metadata.
4. The signature goes into Sigstore's public Rekor log.

Each signature is public. Anyone can look for a signature that no workflow
run explains. Branch protection on `main` is the signing control.

Code: `packages/catalog-tools/src/signer.ts` and `metadata.ts`, and
`.github/workflows/publish.yml` in the catalog.

## 5. The checks on the TV

The store has Sigstore's trusted root built in. It checks each catalog file
offline:

- The certificate chains to a Fulcio CA in the trusted root.
- The certificate names the catalog's `publish` or `timestamp` workflow on
  `refs/heads/main`, and GitHub's token issuer.
- Rekor's signed timestamp and inclusion proof are correct.
- The signature covers the exact bytes.

Then the store applies the rules of TUF (The Update Framework). A version
number never goes down. The timestamp expires after one day. The timestamp
pins the targets file by hash, and the targets file pins every entry. The
store reads two mirrors and keeps the newest copy that verifies. It refuses
an expiry or a version too far ahead, so one rogue signature cannot freeze
the catalog.

Before each install the store also checks that:

- the catalog was verified in the last 48 hours;

- the package has its pinned size and hash;
- the version is not revoked, and its rollout reached this TV;
- `config.xml` lists only the privileges and hosts of the entry, and only
  public-level privileges. An entry that asks for a partner or platform
  privilege is refused.

The store signs the app with your TV's own certificate. A new certificate
stays in the store's private data. A certificate taken from TizenBrew
Installer also has a copy in the TV's shared folder, which every app can read,
until you remove it.

Code: `packages/core/src/sigstore.ts`, `tuf-verify.ts` and `config-xml.ts`,
and `packages/store/src/service/catalog-sync.ts` and `installer.ts`.

## 6. Revocation

A version that proves unsafe is revoked. It goes into the catalog's
`revocations.json` and into the entry's `revoked` list. Both lists are signed
with the catalog. They can only grow.

The store never offers a revoked version again. Not as an install, not as an
update, not as an undo. Code: `isRevoked` in
`packages/core/src/catalog.ts`.

The store does not remove a revoked version that is already installed: people
look at it first. It says so instead. The health check names the app, its
version and the catalog's reason, and asks to update or remove it. Code:
`withdrawn` in `packages/store/src/service/catalog-sync.ts`.

## 7. Undo

If an update breaks an app, **Undo update** in **My apps** installs the
previous version again. The app keeps its data. The store allows an undo only
when all of these are true:

- the update was less than seven days ago;
- the app is closed;
- the catalog on the TV is fresh, so the store knows the newest revocations;
- the previous version is not revoked;
- the kept file still has its hash.

Code: `packages/store/src/service/undo.ts`.

## What this does not stop

- Whoever can change `main` of the catalog can sign.
- A reviewer and the scan can miss bad code.
- Sigstore and GitHub are trusted.
- The service guard of a packed module is a fence, not a security boundary.

The [threat model](security/threat-model.md) has every known limit.
[SECURITY.md](../SECURITY.md) says how to report a vulnerability, and how to
check a catalog signature yourself.
