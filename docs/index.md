# TizenShelf documentation

Every page, sorted by what you want to do. To set up a TV, start with
[Getting started](getting-started.md).

## Use the store

| You want to                            | Read                                  |
| -------------------------------------- | ------------------------------------- |
| Set up your TV, step by step           | [Getting started](getting-started.md) |
| Know if your TV works                  | [Which TVs work](compatibility.md)    |
| Find, install, update and remove apps  | [Using the store](using-the-store.md) |
| Solve a problem, or find an answer     | [Troubleshooting](troubleshooting.md) |
| Keep TizenBrew, or move from it        | [TizenBrew modules](tizenbrew.md)     |
| Know what the store contacts and keeps | [Privacy](privacy.md)                 |
| Know which versions get fixes          | [Versions and support](versioning.md) |

## Make apps

| You want to                             | Read                                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------------------------- |
| Check, pack and run your app on your TV | [For developers](developers.md)                                                               |
| Put your app in the catalog             | [`tizenshelf submit`](developers.md#tizenshelf-submit)                                        |
| Know the module format                  | [TizenBrew modules](tizenbrew.md#the-module-format)                                           |
| Know each field of a catalog entry      | [Catalog entries](https://github.com/tizenshelf/tizenshelf-catalog/blob/main/docs/entries.md) |

## Work on the code

| You want to                                 | Read                                                                                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Set up, run the checks, open a pull request | [CONTRIBUTING.md](../CONTRIBUTING.md)                                                                                                 |
| Know which package does what                | [Architecture](architecture.md)                                                                                                       |
| Follow one flow, function by function       | [Install an app](flows/install-an-app.md), [Update the store](flows/update-the-store.md), [The catalog check](flows/catalog-check.md) |
| Change a screen                             | [Design](design.md)                                                                                                                   |
| Translate the store                         | [Translating](TRANSLATING.md)                                                                                                         |
| Read a red check, or follow a release       | [Continuous integration](ci.md)                                                                                                       |
| Change the certificate handoff              | [Certificate handoff](handoff.md)                                                                                                     |
| Use one word for one thing                  | [Glossary](glossary.md)                                                                                                               |

## Security

| You want to                                      | Read                                         |
| ------------------------------------------------ | -------------------------------------------- |
| Know where apps come from and what the TV checks | [Catalog and trust](trust.md)                |
| Find the code of each protection                 | [How it stays safe](security-model.md)       |
| Know the attackers and the known limits          | [Threat model](security/threat-model.md)     |
| Know the way out of a rogue signature            | [Trust recovery](security/trust-recovery.md) |
| Report a vulnerability                           | [SECURITY.md](../SECURITY.md)                |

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

![The TizenTube page in the store on a TV: who made it, the buttons Install and Report a problem, its version and its size.](../site/assets/screens/app-1600.jpg)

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
