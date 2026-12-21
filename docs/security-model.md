# How it stays safe

The seven protections that an app passes on its way from its author to your
TV, each with the files that do it.
[Catalog and trust](trust.md) explains them for everyone, and the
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
and a read-only token. It checks the pinned size and hash, reads every file
for risky code, runs malware scanners and runs the app in the TV emulator.
It also rebuilds the app from source when the entry has a build recipe, and
asks GitHub and npm about the source itself.
[How an app gets into the catalog](trust.md#how-an-app-gets-into-the-catalog)
lists each check.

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
tells you how far the review went. [Badges](trust.md#badges) says what each
badge means.

A Community app gets new versions from the update bot, and the store
installs them as the app's update setting says.

An update from the update bot can merge without a reviewer only when every
rule of the merge rule passes. Automatic merging is switched off today.
Code: `packages/catalog-tools/src/merge-rule.ts`.

### Previews are outside the catalog

**Settings** > **For developers** can show a catalog entry before a person
approves it: from an open pull request to the catalog, or from an entry file
that `tizenshelf preview` sends from a paired computer. The catalog did not
sign a preview, and nobody reviewed the app. The store:

- shows it only while **For developers** was open in the last 10 minutes
  (for an entry file), or when the person selects the pull request;
- checks it with the catalog's own validation, and for a pull request also
  the `needs-review` label and a passed `review-card` check;
- marks it "Not in the catalog" on Home and on the app page, and asks before
  the install;
- installs it as a development app, with its own package id, so it never
  replaces or updates an app from the catalog;
- keeps it in memory only, at most 3, until the TV restarts.

Code: `packages/store/src/service/previews.ts`.

## 4. Sigstore keyless signing

Nobody holds a key that signs the catalog. The catalog's `publish` and
`timestamp` workflows sign it on `main`, and each signature goes into
Sigstore's public Rekor log. So anyone can look for a signature that no
workflow run explains. Branch protection on `main` is the signing control.
[The catalog's signature](trust.md#the-catalogs-signature) has the steps.

Code: `packages/catalog-tools/src/signer.ts` and `metadata.ts`, and
`.github/workflows/publish.yml` in the catalog.

## 5. The checks on the TV

The store has Sigstore's trusted root built in. It checks each catalog file
offline: the certificate, the workflow that it names, Rekor's proof and the
signature. Then it applies the rules of TUF (The Update Framework), so an
older catalog or one rogue signature cannot take the place of the real one.
[The catalog's signature](trust.md#the-catalogs-signature) lists each check
and each rule.

Before each install the store also checks that:

- the catalog was verified in the last 48 hours;
- the package has its pinned size and hash;
- the version is not revoked, and its rollout reached this TV;
- `config.xml` lists only the privileges and hosts of the entry, and only
  public-level privileges. An entry that asks for a partner or platform
  privilege is refused.

The store signs the app with your TV's own certificate. The certificate
stays in the store's private data.

The store asks the TV which certificate signed an app before it updates it.
This needs `appmanager.certificate`, the one partner-level privilege of the
store.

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

If an update breaks an app, **Undo update** installs the previous version
again, and the app keeps its data. The store allows it only for seven days,
with a fresh catalog, and never to a revoked version or a changed file.
[Undo an update](using-the-store.md#undo-an-update) lists the rules.

Code: `packages/store/src/service/undo.ts`.

## What this does not stop

- Whoever can change `main` of the catalog can sign.
- A reviewer and the scan can miss bad code.
- Sigstore and GitHub are trusted.
- The service guard of a packed module is a fence, not a security boundary.

The [threat model](security/threat-model.md) has every known limit.
[SECURITY.md](../SECURITY.md) says how to report a vulnerability, and how to
check a catalog signature yourself.
