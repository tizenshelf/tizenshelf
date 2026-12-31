# Glossary

One term for one thing. The names in **bold** are the names on the TV
screen.

| Term                | Meaning                                                                                                        | Do not write                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| TizenShelf          | The project: the store, the installer, the catalog tools and the `tizenshelf` command.                         | Tizen Shelf, Tizenshelf            |
| store               | The TizenShelf app on the TV.                                                                                  | client, launcher                   |
| installer           | The program that does the first install, on a computer or an Android phone.                                    | setup tool                         |
| catalog             | The signed list of apps in [tizenshelf/tizenshelf-catalog](https://github.com/tizenshelf/tizenshelf-catalog).  | catalogue, index, registry         |
| entry               | The JSON file of one app in the catalog's `apps/` folder.                                                      | manifest, listing                  |
| package             | The file of one app version: a `.wgt` widget, a `.tpk` native app or an npm tarball.                           | asset, artifact, bundle (for apps) |
| native app          | An app in a `.tpk` file: .NET, C, C++ or Flutter.                                                              | tpk app, TPK                       |
| module              | A TizenBrew module: an app module, a site modification or a service module.                                    | plugin, add-on                     |
| packed app          | A TV app that the store made from a module.                                                                    | wrapped app                        |
| hash                | The SHA-256 hash of a file.                                                                                    | sha256, checksum, digest           |
| pin                 | To name one exact version, size and hash in an entry.                                                          | lock                               |
| scan                | The automatic checks on every proposed version: static scan, ClamAV, OSV-Scanner, YARA, emulator run, rebuild. | audit, test run                    |
| emulator run        | The run of an app in the TV emulator at four clock settings. The scan's `dynamic` job.                         | dynamic run, test run              |
| TV emulator         | `packages/tizen-emulator`: a Tizen TV app in Chromium at a TV's speed.                                         | Tizen emulator, simulator          |
| reviewer            | The person who reviews a catalog change and approves it.                                                       | human, a person (alone)            |
| maintainer          | A person with write access to the TizenShelf repositories. Maintainers review code pull requests.              | —                                  |
| review card         | The bot comment on a catalog pull request that shows the result of the scan.                                   | report comment                     |
| update bot          | The `tizenshelf-update` GitHub App. It opens pull requests for new versions.                                   | bump bot                           |
| badge               | **Verified**, **Reviewed** or **Not reviewed**. See [Badges](trust.md#badges).                                 | label, tier                        |
| host                | A server name that an app may reach. The store's screens call hosts **sites**.                                 | domain, origin                     |
| privilege           | A Tizen permission in `config.xml`. The store's screens call privileges **access**.                            | permission                         |
| certificate         | The author and distributor certificates that Samsung made for one TV. The store signs every app with them.     | key, cert                          |
| certificate handoff | The way the installer gives a new certificate to the store. See [Certificate handoff](handoff.md).             | transfer                           |
| Developer Mode      | The TV setting that lets one computer install apps. The TV screen says **Developer mode**.                     | dev mode                           |
| debug bridge        | `sdbd`, the TV's install and debug service, on port 26101.                                                     | debug port, sdb port               |
| quiet hours         | The hours in which automatic updates run.                                                                      | night window                       |
| update setting      | **Automatic**, **Ask me** or **Manual**, per app.                                                              | update policy                      |
| undo                | To go back to the previous version of an app. The button is **Undo update**.                                   | rollback, downgrade                |
| revoke              | To withdraw a version from the catalog for good. The store's screens say **withdrawn**.                        | ban, block                         |
| rollout             | When a version reaches a TV: at once, or 24 or 72 hours after the merge.                                       | staged release                     |
| mirror              | A web address that serves a copy of the signed catalog.                                                        | CDN, server                        |
| phone page          | The page that the TV serves to a paired phone.                                                                 | remote page, companion             |
| health check        | **Settings** > **Health check**: each thing that can stop an install.                                          | diagnostics                        |
| tv-harness          | [tizenshelf/tv-harness](https://github.com/tizenshelf/tv-harness): runs a TV app on a laptop at a TV's speed.  | harness (alone, in user pages)     |
