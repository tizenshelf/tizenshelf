<img src="https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/site/assets/readme/mark.png" width="96" height="96" alt="TizenShelf logo" />

# TizenShelf

Open-source apps on your Samsung TV, installed from the remote.

[![CI status](https://img.shields.io/github/actions/workflow/status/tizenshelf/tizenshelf/ci.yml?branch=main&label=CI)](https://github.com/tizenshelf/tizenshelf/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/tizenshelf/tizenshelf?label=release)](https://github.com/tizenshelf/tizenshelf/releases/latest)
[![Licence: GPL-3.0](https://img.shields.io/github/license/tizenshelf/tizenshelf?label=licence)](LICENSE)

![The TizenShelf mark and name, the icons of the nine apps in its catalog, and My apps on a TV with five of them installed.](https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/site/assets/readme/hero.jpg)

TizenShelf is a free, open-source app store for Samsung TVs with Tizen. It
installs apps from a public catalog. Each app gets its own tile on the TV's
home screen and opens without the store. You set TizenShelf up once from a
computer or an Android phone. After that, the TV installs and updates apps by
itself. There is no account and no telemetry.

## Who it is for

- Owners of a Samsung TV with Tizen 3.0 or newer who want open-source apps
  such as TizenTube and Nuvio. TizenShelf runs on a Tizen 9 TV. Tizen 3.0 to
  6.5 are not tested on real TVs yet.
- TizenBrew users who want their modules as separate apps on the home screen.
- People who make a TV app and want it listed with a review that anyone can
  read.

## Install

1. Download the installer for your system from the
   [latest release](https://github.com/tizenshelf/tizenshelf/releases/latest).
   It runs on Windows, macOS, Linux and Android.
2. On the TV, turn on Developer Mode, enter the address that the installer
   shows as the Host PC IP, and restart the TV.
3. Sign in to your Samsung account. The installer makes a certificate for
   your TV, then signs TizenShelf with it and installs it.
4. In Developer Mode, set the Host PC IP back to `127.0.0.1` and restart the
   TV.

The installer always makes a new certificate. Apps that TizenBrew installed
keep working, but the store updates them only after you install them again
through TizenShelf. [Getting started](docs/getting-started.md) has every
step, the file to download for each system and what to do when the system
warns about it.

## Use

Open TizenShelf from the home screen, choose an app and choose **Install**.
Each app has an update setting: automatic updates run only in your quiet
hours. **Undo update** brings back the previous version for seven days.
[Using the store](docs/using-the-store.md) explains each screen.

![My apps with three parts lit: the quiet hours line, 02:00 to 06:00; the Undo update button on Twellie, possible until 8 December; and the update setting of each app.](https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/site/assets/readme/updates.jpg)

## The catalog

Two apps are reviewed today: TizenTube and Nuvio. Seven more are scanned but
not reviewed: Jellyfin, Moonlight, Twellie, StremioK, Free My TV, OpenIPTV
and FAKE-08. They carry the Community badge and stay hidden until you turn on
**Show unreviewed apps**. The catalog is published at
[tizenshelf.github.io/tizenshelf-catalog](https://tizenshelf.github.io/tizenshelf-catalog/).
You can [browse the apps](https://tizenshelf.github.io/tizenshelf/apps.html)
or [propose your own](CONTRIBUTING.md#propose-an-app-to-the-catalog).

Each app version is pinned by its hash and scanned before it is listed. A
person read the apps with the Reviewed badge. Sigstore signs the catalog,
and each signature goes into a public log. Before each install, the TV checks
the signature, the hash and the list of revoked versions.
[How it stays safe](docs/security-model.md) explains each step.

## Where to go next

- [Website](https://tizenshelf.github.io/tizenshelf/),
  [documentation](docs/index.md) and the
  [questions and answers](docs/troubleshooting.md#questions).
- Help: [SUPPORT.md](SUPPORT.md). Bugs and ideas: the
  [issues](https://github.com/tizenshelf/tizenshelf/issues).
- Translations, app proposals, tests on your TV and code:
  [CONTRIBUTING.md](CONTRIBUTING.md).
- Vulnerabilities: report them privately, as [SECURITY.md](SECURITY.md) says.

## Licence and credits

GPL-3.0-only ([LICENSE](LICENSE)). Not affiliated with Samsung.

Built on [TizenBrew](https://github.com/reisxd/TizenBrew),
[TizenBrew Installer](https://github.com/reisxd/TizenBrewInstaller) and
[TizenTube](https://github.com/reisxd/TizenTube) by reisxd, and
[NuvioTVSmart](https://github.com/NuvioMedia/NuvioTVSmart) by NuvioMedia.
[All credits](docs/index.md#credits).
