# TizenShelf documentation

TizenShelf is an open-source app store for Samsung TVs with Tizen. You set it
up once from a computer or a phone. After that, you install apps with the
remote, and each app gets its own tile on the home screen. To set it up, start
with [Getting started](getting-started.md).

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

![The TizenTube page in the store on a TV: its version, size and review, what it can access, and the line from its source to your TV.](../site/assets/screens/app-1600.jpg)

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
