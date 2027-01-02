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
Nuvio today. The other apps are scanned and marked Not reviewed. The review card
on each pull request shows the result of the scan. The badge on the app page
tells you how far the review went. [Badges](trust.md#badges) says what each
badge means.

An app that is not reviewed gets new versions from the update bot, and the store
installs them as the app's update setting says.

An update from the update bot can merge without a reviewer only when every
rule of the merge rule passes. Automatic merging is switched off today.
Code: `packages/catalog-tools/src/merge-rule.ts`.

### Apps that you try are outside the catalog

While **Testing** is on, a person can try an app that waits for a review, or
one from a computer. The catalog did not sign it, and nobody approved it. The
store signs every app on the TV with one certificate. So a stranger's app with
the package name of an installed app would replace it and get its data. These
rules stop that:

- A tried app gets the name that it will have in the catalog only when nothing
  else has it: no app on the TV, no app or withdrawn app of the catalog, no
  other tried app. The TV's own list of apps decides, not only the store's
  records. In every other case, and when the TV does not answer, the app gets
  a name of its own.
- The download must come from the entry's own source. If not, the app gets a
  name of its own.
- An app from a computer always gets a name of its own.
- The store decides again right before the install, and reads the name from the
  finished package, not from the entry.
- A tried app belongs to its pull request, its author and its source. Another
  one with the same name is refused.
  The packer writes a hash of these into the app (`tizenshelf.trial` in its
  `config.xml`). A store that was removed and set up again knows the app by it.
- A tried app becomes the store's app only when the signed catalog lists the
  same package name and the same source. If the source is another, the catalog's
  app cannot install before the person removes the tried app.

The store does not let a person try an app that ClamAV or VirusTotal found
something in, an app without a scan result, or a withdrawn version.

A computer may send apps only after a person allowed it on the TV, while
**From a computer** is open there. The TV asks about one computer at a time.
Ten wrong or refused tries end this until the person opens the page again. The
TV keeps the hash of the computer's secret, for 30 days. It takes requests
from home networks only, and none from a web page.

Code: `trials.ts`, `testing.ts` and `computers.ts` in
`packages/store/src/service/`.

### Phones that you let in

A phone opens the store's page on the TV with the code that the TV shows. The
TV remembers it for 30 days after its last use, as it does with a computer.
It keeps only a hash. **Forget phones** ends all of them and changes the
address. The page is open while the store is open, and until an install from a
phone ends.

| Who                                               | What they can do                                                                                                                | What stops the rest                                                                                                                                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A stranger in your Wi-Fi                          | Ask whether the store can install apps. Guess the six digits of the address and the code                                        | Five wrong tries in a minute lock their address. Twenty wrong codes in a minute lock everyone out and change the code. The address stays the same between starts, so somebody who knows it can try codes on many evenings |
| A stranger who records your Wi-Fi                 | Take over a phone that is in: the page has no `https`. They can do what that phone can, for up to 30 days after its last use    | **Forget phones**                                                                                                                                                                                                         |
| A phone that was forgotten                        | Nothing. Its page ends at once, and its address leads to no app                                                                 | The TV looks for the hash at each request                                                                                                                                                                                 |
| A website that you open on a device in your Wi-Fi | Nothing                                                                                                                         | The TV refuses a request from another origin or for another host name. The cookie does not go with a request from another site, and no site can show the page in a frame                                                  |
| A phone that you let in                           | Install apps from the catalog, stop its own downloads, put words in the TV's Search, and see which page and app the store shows | It cannot remove, undo or update an app, change settings, send an app, stop another phone's download or let a phone in. It does not see an app that you only try, or what other apps show                                 |

An app that nobody reviewed, or that opens a port to your network, asks on the
phone before the install. The TV refuses the install if the page does not say
that you agreed. This protects a person from a wrong touch. It does not stop a
program on a phone that is in: a program can say yes.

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
  privilege is refused;
- what else `config.xml` says is on the store's list of known parts
  (`KNOWN_PARTS` in `config-xml.ts`). The store takes out the rest, and the
  catalog's scan reports it as `unknown-config`;
- a widget's name is the one of its entry. An update with another icon waits
  for a person in the catalog;
- `config.xml` is the widget's only manifest. A widget that also has a
  `tizen-manifest.xml`, a `res/wgt/config.xml` or a `delta_info.xml` is
  refused. The catalog's scan reports it as a finding.

The store signs the app with your TV's own certificate. The certificate
stays in the store's private data. The Android phone that set up the TV keeps
a copy, sealed with a key of the Android Keystore that needs the phone's screen
lock. With it, a new setup of the same TV signs with the same key, and the apps
keep their data. Before that copy goes to a TV that lost its certificate, you
compare a number on the TV with the one on the phone. A computer keeps none.

The store asks the TV which certificate signed an app before it updates it.
This needs `appmanager.certificate`, the one partner-level privilege of the
store.

Code: `packages/core/src/sigstore.ts`, `tuf-verify.ts` and `config-xml.ts`,
`packages/store/src/service/catalog-sync.ts` and `installer.ts`, and for the
phone `packages/installer-android/android-src/KeyLockPlugin.kt`.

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
