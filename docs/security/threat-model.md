# Threat model

What TizenShelf protects, from whom, where the trust boundaries are, what each
part does about it, and what it does not stop. How to report a problem is in
[SECURITY.md](../../SECURITY.md).

## What we protect

- **Your TV.** The store installs or changes an app only with the exact
  package that the signed catalog lists. Apps that you install yourself are
  yours to judge.
- **The TV's certificate.** Whoever holds it can sign updates of every app
  the store installed. It lives in the store's private data, and sealed on
  the Android phone that set up the TV.
- **What is on your network.** The phone page and the debug ports must not
  open a way into the TV or into your other devices.
- **The catalog.** Only a reviewed change to the catalog repository can
  change what TVs install, and every change is public.
- **The computers and phones that run the installer or `tizenshelf dev`.**

There is no account, no server of ours and no telemetry. So we hold no user
data that we can lose.

## Who might attack

| Who                                                | What they can do to start with                                         |
| -------------------------------------------------- | ---------------------------------------------------------------------- |
| An app author gone bad, or whose account was taken | Publish a new version of an app that is in the catalog                 |
| Anyone on GitHub                                   | Open pull requests and issues on the catalog and on this repository    |
| A device on your home network                      | Reach the TV's ports and the installer's or `tizenshelf dev`'s server  |
| A website you visit                                | Make your browser send requests to `localhost` or LAN addresses        |
| Another app on the TV                              | Write the TV's shared folders and talk to the TV's debug bridge (sdbd) |
| A mirror or CDN                                    | Serve old, changed or missing catalog files                            |
| GitHub, npm or Sigstore themselves                 | Out of scope beyond what the sections below say                        |

## Trust boundaries

1. **Upstream to catalog.** An app's code comes from its author. It enters
   the catalog only as an exact version, pinned by its hash. The scan checks
   it first. Then the maintainer merges it, unless it is an update from the
   update bot that passed every check. Only apps with the Reviewed badge
   had a person read the package.
2. **Catalog to TV.** The catalog's own GitHub workflow signs the catalog
   metadata with Sigstore keyless signing. The TV checks it with the rules of
   TUF. Mirrors are not trusted.
3. **Store to the apps it installs.** Each app gets only the privileges and
   hosts that its entry declares. The store signs it with the TV's
   certificate.
4. **TV to your network.** The store's API listens on the loopback only.
   The phone page listens on the network only while the store is open.
5. **Installer to TV.** The installer runs on a computer or phone on the same
   network, at the first setup and again when TizenShelf or its certificate has
   to be repaired. It gives the certificate to the store. The TV cannot prove
   that it is the TV.

## Entry points

### Catalog supply chain

- **Pull requests with app entries.** The scan runs on `pull_request`, with
  no secrets and a read-only token. The workflows that can write
  (`report.yml`, `merge.yml`) run from the default branch. They never check
  out or run pull request code. They read the result of the scan only as
  data. They ignore a result for an older head of the branch.
- **Merging.** One maintainer merges every pull request today. The ruleset
  asks for the code owner's approval, and an admin can bypass it, so most
  merges have no second person. Every signature is public in Rekor. The
  only merge without the maintainer is an
  update bot pull request that passes every check, while automatic merging is
  switched on. Such a pull request must:
  - come from the bot's own bump branch;
  - have only the bot's commits;
  - change only app entries;
  - merge at exactly the scanned head, on exactly the scanned `main`.

  The update bot gets its facts from GitHub and npm itself: release file
  digests, tag commits and npm maintainers.

- **The emulator run.** The app's own code runs in a jail: its own pid
  namespace, every mount read-only, a private `/tmp`, an ordinary user with
  no capabilities. Its result leaves only through standard output. The review
  checks the shape of the result, and the entry and file that it names.
- **Rebuilds.** The rebuild fetches the dependencies first, with install
  scripts off. The build steps then run in a container with no network, no
  capabilities and a non-root user. The container image is pinned by digest.
- **Workflows.** Every action is pinned by commit. Jobs start with no
  permissions and ask only for what they use. In the catalog, only the
  signing jobs have `id-token: write`. A separate job without it builds their
  tools, and the signing jobs check the tools by hash. Release jobs use no
  dependency cache. No dependency install script runs (`ignore-scripts`).
- **Signing.** There is no catalog key to steal. The TV accepts a signature
  only from the catalog's `publish` or `timestamp` workflow on `main`. So
  branch protection on `main` is the signing control. Every signature is in
  the public Rekor log.
- **Freeze and rollback.** The timestamp expires after one day. Version
  numbers never go down. The timestamp pins the targets file, and the targets
  file pins every entry. The store keeps the newest copy of the two mirrors
  that verifies. The health check shows a lasting disagreement.
- **Installs need a recent catalog.** The store installs and updates only
  from a timestamp that it verified in the last 48 hours. An older copy is
  still shown, but nothing installs from it. So a network that blocks the
  mirrors cannot keep a TV installing versions that were revoked since.
- **One bad signature cannot freeze the catalog.** The store refuses a
  timestamp that expires more than 7 days ahead, targets that expire more
  than 120 days ahead, and a version more than a million above the last one
  it saw. Otherwise a single rogue signature, for example with an expiry in
  the year 9999, would make every later real catalog look like a rollback.
  A rogue signature within those caps is undone by a trust recovery: a
  document signed by a separate workflow that starts a new epoch (see
  [trust recovery](trust-recovery.md)).

### The store on the TV

- **Local API (127.0.0.1:2790).** Every request needs a 32-byte token. Only
  the store's page can read the token, in the private data folder. The
  `Host` header must be the loopback address. So a website cannot reach the
  API by DNS rebinding. The API refuses a web origin. Bodies are small JSON
  objects with strict fields. The page first asks `/whoami` with a random
  nonce. Only the real service can answer with the HMAC of the nonce under
  the token. So a program that took the port first gets no token.
- **Phone page (port 2792).** It is open while the store is open, and until an
  install from a phone ends. Its path has six random digits, which stay until
  **Forget phones**. Pairing needs the 4-character code on the TV. A code works
  once and changes every ten minutes. Five wrong codes lock that address for
  one minute. Twenty wrong codes from all addresses together lock pairing
  for everyone for one minute, and change the code. A paired phone gets a
  cookie (`HttpOnly`, `SameSite=Strict`) for 30 days after its last use. The TV
  keeps only its hash. The server checks the `Host` and `Origin` headers. It
  sends a strict content security policy. A phone can browse, queue installs,
  stop its own downloads and put words in the TV's Search. It cannot undo,
  remove, change settings or send an app
  ([who can do what](../security-model.md#phones-that-you-let-in)).

  A computer sends apps on the same port, under `/computer`, only while
  Testing is on. A person allows each computer on the TV
  ([the rules](../security-model.md#apps-that-you-try-are-outside-the-catalog)).

  On the same port, `GET /ready` answers anyone on the network, without a path
  or a code: one boolean, whether the store can install apps now. The
  installer's last step needs it (see [Ready](../handoff.md#ready)). It takes no
  input. It makes at most one try of the TV's debug bridge every 2 seconds
  and none while a job runs, so a flood of questions cannot hold up an
  install. It tells less than the TV's own REST port (8001), which gives
  Developer Mode and the Host PC IP to anyone on the network.

- **Packages.** The download must match the pinned size and hash before the
  store unpacks it. The ZIP, tar, gzip and XML readers refuse absolute or
  `..` names, tar links, duplicate names, bombs, DOCTYPEs and other entities.
  Fuzz tests cover these readers. The store reads the new `config.xml` back.
  It must list exactly the declared privileges and hosts.
- **Native apps.** A `.tpk` goes to the TV as its author built it. The store
  refuses an element of `tizen-manifest.xml` that it does not know, so a new way
  to start or to ask for more fails closed. Its machine code is outside what the
  scan can prove: a person approves each version.
- **Staging.** The TV's installer reads packages from a shared folder. So the
  store writes a package under a random name, with exclusive create. It
  checks the package again right before the install, and deletes it after.
  The store also checks the installed versions. It puts back any app that it
  finds at a lower version.
- **Apps that are not reviewed.** The store installs them with the
  update policy "ask", whatever your default is, and never updates them by
  itself.
- **Undo.** One version back, within seven days, from the TV only. Never to a
  version that the catalog revoked.
- **Self-update.** The store updates itself only to the version that the
  signed catalog lists. A small helper app does the update, and the store
  signs the helper itself. The helper installs only a store package whose
  hash matches its plan. The store accepts only the result of the plan that
  it started.

### Packed apps and their runtime

- **Privileges and hosts.** Only what the entry declares, plus what the
  runtime needs to show update notices.
- **Module services.** A TizenBrew module's Node service runs behind a
  guard. The guard allows files only in the module's own folders, and network
  only to the declared hosts. It blocks the debug bridge, the store's API and
  `child_process`. The guard is a fence against mistakes, not a security
  boundary (see below).
- **Site modifications.** A module that changes a website runs inside that
  website: it can read and do what the website can. When the website
  cannot be in a frame, the app starts with DevTools on. The app page in the store
  shows a warning before the install.

### Installers

- **Desktop.** The installer serves its UI on 127.0.0.1, behind a random
  path. It checks the `Host` and `Origin` headers and sends a strict content
  security policy. Samsung's sign-in answer comes back to a loopback port,
  at a fixed path, because Samsung accepts only that address. Thus the path
  is not a secret. The installer takes one answer of Samsung. It
  calls Samsung's certificate service over https. Like the Android app, it
  trusts the system's root store: no CA is pinned, so a pin cannot break when
  Samsung renews its server certificate.
- **The certificate on the TV.** The installer makes a new
  certificate, or uses the one that this phone kept for this TV. It never uses the one that TizenBrew Installer left in the
  TV's shared folder, which any app on the TV can read.
- **Staging.** The installer sends the store to the TV's shared folder under
  a random name. After the install it overwrites the file with nothing, so no
  app can keep a signed store to install again later.
- **Android.** The plugin:
  - opens raw sockets only to the debug port of private addresses;
  - serves the certificate only to the TV's address;
  - reads only the TV's own REST answer and its answer about TizenShelf, and
    can ask it to open TizenShelf and no other app;
  - posts only to Samsung's certificate service.

  Cleartext HTTP is off for the WebView. Backups do not include the app data.
  When another app holds the sign-in port (4794), the app cannot stop
  that app from getting Samsung's answer. It shows a note and keeps the
  sign-in, so that the person can paste the answer.

- **Certificate handoff.** [Certificate handoff](../handoff.md) has the
  details. The installer serves the certificate to the TV's address only.
  - An author key is sealed with a key that both sides work out (ECDH). That
    key never crosses the network, so a listener gets nothing.
  - A store that has its author key never gets it again.
  - A device that takes the TV's place can still ask. For a key from an earlier
    setup the person first compares six digits on the TV with those on the phone.
    A device between the two has at most 14 guesses in these 10 minutes, each one
    in a million: the store waits longer after each exchange that failed.
  - The number does not protect from a device that can put an app on the TV. One that
    takes the phone's address during the setup, while Developer Mode names the phone,
    can install an app of its own, with a Samsung certificate for this TV. That app can
    show any number.
  - At a first setup there is no number: the new key opens nothing yet. A device
    that takes the TV's place in that moment can get it, and could sign updates of
    the apps that this TV installs later. The store on the TV then has no
    certificate and cannot install apps, while the installer says that all went well.
  - The handoff is done only when the store proves that it has the certificate.
    After every other end, once the certificate was sent, the installer deletes
    the key. It writes this down first, so an app that was ended does the same at
    its next start.
  - A renewal has no author key: the store sends a certificate request, which
    holds no secret. The new certificate is sealed with a key that crosses the same
    network in clear. A listener can get the TV's distributor key this way.
    It does not sign as the author, so it cannot update an app of the TV.
  - A device in the TV's place can send a request for a key of its own and gets a
    certificate for it, for the TV's ID. It gets no key of the TV, and the phone does
    not keep that certificate.

- **The kept certificate (Android).** The app keeps the certificate of each TV,
  with its author key, for the next setup of that TV. So the key is in two
  places.
  - A random AES key seals it. An RSA key of the Android Keystore wraps that
    key: it cannot leave the phone, and works only for 30 seconds after the
    phone's screen lock. The app always shows the lock prompt first. A thief
    needs the phone, its screen lock and a way to install on the TV.
  - Without a screen lock the app keeps nothing. If the screen lock is taken
    away, Android ends the key. A computer keeps nothing, because every program
    of the same user could read it.
  - Each TV has its own Keystore key. It is deleted with the certificate.
  - It is kept and found by the TV's duid, never by its address. The duid is
    enough to be taken for the TV, and every device on the network can ask the TV
    for it. So the unlocked key signs the store, and leaves the phone only as
    "Certificate handoff" says.
  - It is used only after the person chose to install. **Renew the certificate**
    never turns into that by itself.
  - The app deletes it when others may have read it, and when the TV installed the
    store with another key, after the person accepted what that costs. One answer of
    the TV does not delete it: a device in its place could give that answer. A
    cancelled lock never leads to a new key by itself.
  - It is in no log, no error and no state of the screens. The working files of a
    setup hold the certificate without a lock only until it is sealed. From then on
    the app has it in memory, until the setup ends or another TV is chosen.
  - The app's page runs only its own script. It can speak to its own files and to
    GitHub's API, nothing else.

- **A TV that moves to a new address.** The installer follows a TV to a new
  address only when it gives the same id and Wi-Fi address. A device on the
  home network can copy these fields, so following a TV gives no more trust
  than the first choice of the TV. The certificate stays bound to the duid.

### Developers: `tizenshelf dev`

The development server answers only the TV named by `--tv` and the computer
itself. It answers only under its own host name. It never serves hidden
files (`.git`, `.env`). It never follows a link out of the module folder.
Development apps get only network and remote-control privileges, and a
`DEV` name.

### Build and release

The lock file pins every dependency with its integrity hash. No install
script runs. The store widget builds byte for byte the same from its tag.
`SHA256SUMS` lists every release file, and build provenance from the release
workflow covers it. The signing keys are in a GitHub environment. Only
release tags can use it, and only after the owner approves. Without the
Android keystore the release fails, so the debug APK never ships. The
Android build runs with no secret in reach. A separate job signs its APK
with zipalign and apksigner from Google's build-tools archive, checked by
hash. Gradle itself is checked by its published checksum, and every Gradle
dependency by the hashes in `verification-metadata.xml`.

The release stops before any build unless the tagged commit is on `main`,
and a release commit must carry exactly the tag's version. But that step
runs from the tag's own copy of the workflow, and the release signatures
prove only that `release.yml` ran for a `v` tag: whoever can push a tag can
also run their own copy. So a careful check also confirms from outside that
the signed commit is on `main`. SECURITY.md shows how.

### Websites

The project site is static files on GitHub Pages, with no analytics. Its
pages run no script, except the apps page. That page loads one script of
the site's own, which reads the catalog from its two mirrors and checks each
entry's hash. Its content security policy allows connections only to those
mirrors, and pictures only from the site and from
`raw.githubusercontent.com`. The other pages allow only the site's own
files. The catalog site holds only signed metadata. The TV trusts it only
after it checks the signature.

## Known limits

- **Any app on the TV can talk to the debug bridge (sdbd).** With a
  certificate of its own, it can install apps. It cannot replace an app that
  the store installed, because the author certificate differs. But it can
  install again an older package that the store once signed. The store then
  finds the older version and puts its own version back.
- **One bad app can take over the store.** This is the worst case, and only
  part of it can be closed. A malicious app that the store installed (for
  example a listed app whose author turned bad, a community app, or a
  TizenBrew module) can:
  1. use the debug bridge to restart the store with its debugger open, since
     the store is signed with the same certificate;
  2. read the store's private files from inside the store's page, including
     the TV's certificate;
  3. sign a newer "store" with that certificate and install it over the real
     one.

  From then on the fake store ignores the catalog, so a revocation no longer
  helps. Recovery means removing every app the store installed and making a
  new certificate. A renewal, or a setup with the certificate that the phone
  kept, uses the stolen key again. So the installer offers **New certificate**
  wherever it uses a kept one. The old one is forgotten once the person accepted the loss, at the latest when the TV has the new one. What reduces the risk today: every app is reviewed or
  scanned before it is listed, an unreviewed app installs only after a full warning, and
  community apps are never updated by themselves.

- **TizenBrew Installer's certificate is readable by every app.** TizenBrew
  Installer keeps its certificate and password in the TV's shared folder
  (`tizenbrewInstallerConfig.json`). Any app can read them and sign updates
  of the apps that TizenBrew Installer installed. The store never uses that
  certificate, so the apps it installed are not exposed this way. The health
  check warns about the file. Remove it with **Remove the copy** once you no
  longer install with TizenBrew Installer.
- **The module service guard is not a sandbox.** Node's `vm` is not a
  security boundary. Code that tries to escape can reach the real `Function`
  through objects that the guard gives it. The scan flags the usual ways to
  do that. The review and the emulator run are the real defence.
- **A listed app can use the TV's debug bridge.** The store needs Developer
  Mode on for 127.0.0.1, and `sdbd` then answers any app on the TV. A native app
  with only the `internet` privilege can remove another app that way, with no
  question and no notice (seen on the Tizen 10 emulator). The same holds for a
  `.wgt` with a service. The TV has no check of its own here: the review is what
  stands between, and an app can hide such code from the scan.
- **DevTools on the network.** A site modification whose website cannot be in
  a frame, or an app with "DevTools per app", runs with its debugger open. Anyone on your network can then act
  as that app. Use these only on networks that you trust.
- **Malware already on the TV** can read the files of the certificate
  handoff before the store deletes them, and can answer in the store's place.
  See [Certificate handoff](../handoff.md).
- **Your network.** Pairing codes, the certificate handoff and the phone page
  cross your home network without TLS. Someone who records that traffic at
  the right moment can see what a paired phone sees, and can act as that
  phone until it is forgotten. He does not get the key that signs your apps. He
  can get the distributor key of a renewal. A device that takes the TV's place can
  do more (see "Certificate handoff" above).
- **A device on your network can keep pairing locked** by sending wrong
  codes. That costs you the phone page for a while, not your TV.
- **The emulator run can be fooled.** An app can see that it is not on a
  real TV, and behave well there. The emulator run is one check of several,
  never the only one.
- **Rebuilds prove only what the source holds.** A rebuild matches if the
  source repository already contains the built files.
- **GitHub, npm and Sigstore are trusted** as described in SECURITY.md.

### Samsung's certificate service

The TV installs only apps signed with a certificate from Samsung. The
installers get it from Samsung's sign-in (`account.samsung.com`) and
Samsung's certificate service (`svdca.samsungqbe.com`), as Tizen Studio and
TizenBrew Installer do. The code is `packages/core/src/samsung-cert.ts`.
Samsung does not document this service for other tools, and can change it,
limit it or close it at any time.

What a change at Samsung stops:

- A new setup, a new certificate after a TV reset, and the renewal of a
  certificate that ends. These need the service.
- Not the store on a TV that is set up. The store signs apps with the
  certificate that it has, and installs and updates apps without Samsung
  until that certificate ends. **Settings** > **Certificate** shows the last
  day.

What we do:

- The installer names Samsung as the cause when the service refuses or does
  not answer, and keeps the progress of the setup.
- A change in the service's addresses or answers is fixed in
  `samsung-cert.ts`, with a test of the new answer, in a patch release.
- If Samsung closes the service, the website and the README say that new
  setups do not work, on the same day. A TV that is set up keeps its store.
