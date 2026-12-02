# TizenShelf documentation

TizenShelf is an open-source app store for Samsung TVs with Tizen. You set it
up once from a computer or a phone. After that, the TV installs and updates
apps by itself. Each app gets its own tile on the home screen.

> The installer is in the [latest release](https://github.com/tizenshelf/tizenshelf/releases/latest). The
> catalog is live, with nine apps. These pages mark the parts that are not
> connected yet.

## Pages

For people who use TizenShelf:

- [Getting started](getting-started.md): what you need, the first install and
  the first run.
- [Using the store](using-the-store.md): install, update, undo and remove apps.
  Update settings, quiet hours, phone search, the certificate and the health
  check.
- [TizenBrew modules](tizenbrew.md): how TizenShelf reads TizenBrew modules,
  and how to move from TizenBrew.
- [Catalog and trust](trust.md): badges, the review, the catalog's signature
  and what the TV checks.
- [How it stays safe](security-model.md): the seven protections, from the
  hash pin to Undo, with the code that does each one.
- [Troubleshooting and questions](troubleshooting.md): what to do when
  something does not work, and short answers.
- [Glossary](glossary.md): the terms that these pages use.

For people who make apps or work on TizenShelf:

- [For developers](developers.md): the `tizenshelf` command (check, pack,
  submit, dev), building from source and contributing.
- [Architecture](architecture.md): the packages, the install flow and the
  package ids on the TV.
- [Translating](TRANSLATING.md): how to add or fix a language of the store.
- [Certificate handoff](handoff.md): the exact exchange between the installer
  and the store.

## How it works, in short

1. The installer runs once, on a computer or an Android phone. It signs the
   store with your TV's certificate and installs it.
2. The store reads a signed catalog of apps. Each catalog entry pins one
   version of an app and the SHA-256 hash of its file.
3. You choose an app with the remote. The store downloads the file and checks
   the hash. Then it signs the app with your TV's certificate and installs it.
4. The app gets its own tile on the home screen. It runs without the store.
5. Updates follow the update setting of each app. You can undo an update for
   seven days.

![The TizenTube page in the store: the author and source, the pinned version, the line from source to your TV, and the sites the app may reach.](../site/assets/visuals/feature-trust-1600.webp)

## Who it is for

- You own a Samsung TV and want open-source apps from the catalog.
- You use TizenBrew and want your modules on the home screen as apps.
- You make a TV app and want a review that people can read.

TizenShelf is free software under the GPL-3.0. It has no account and no
telemetry.

## Credits

- [TizenBrew](https://github.com/reisxd/TizenBrew) and
  [TizenBrew Installer](https://github.com/reisxd/TizenBrewInstaller) by reisxd
  (GPL-3.0). The module format comes from TizenBrew, and the store uses its
  list of languages.
- [TizenTube](https://github.com/reisxd/TizenTube) by reisxd (GPL-3.0).
- [NuvioTVSmart](https://github.com/NuvioMedia/NuvioTVSmart) by NuvioMedia
  (GPL-3.0). The signing and install code of the core package builds on it.
- [Overpass](https://github.com/RedHatOfficial/Overpass), the typeface, under
  the SIL Open Font License.
- The app icons in the screenshots belong to the authors of the apps. The
  list is in [PROVENANCE.md](../site/assets/screens/PROVENANCE.md).
