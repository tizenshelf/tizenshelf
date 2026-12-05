<div align="center">

<img src="https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/site/assets/readme/mark.png" width="88" height="88" alt="TizenShelf logo" />

# TizenShelf

Open-source apps for Samsung TVs, installed and updated by the TV itself.

[![Latest release](https://img.shields.io/github/v/release/tizenshelf/tizenshelf?label=release)](https://github.com/tizenshelf/tizenshelf/releases/latest)
[![Release date](https://img.shields.io/github/release-date/tizenshelf/tizenshelf?label=released)](https://github.com/tizenshelf/tizenshelf/releases/latest)
[![Installer downloads](https://img.shields.io/endpoint?url=https%3A%2F%2Ftizenshelf.github.io%2Ftizenshelf%2Fdownloads.json)](https://github.com/tizenshelf/tizenshelf/releases)
[![CI on main](https://img.shields.io/github/actions/workflow/status/tizenshelf/tizenshelf/ci.yml?branch=main&label=CI)](https://github.com/tizenshelf/tizenshelf/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://img.shields.io/ossf-scorecard/github.com/tizenshelf/tizenshelf?label=OpenSSF)](https://securityscorecards.dev/viewer/?uri=github.com/tizenshelf/tizenshelf)
[![Licence](https://img.shields.io/github/license/tizenshelf/tizenshelf?label=licence)](LICENSE)

</div>

![The TizenShelf store on a TV, showing TizenTube on its home screen, next to a phone whose installer says TizenShelf is on your TV.](https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/site/assets/screens/hero-1600.jpg)

TizenShelf is a free app store for Samsung TVs with Tizen. You set it up once
from a computer or an Android phone. After that you browse, install and update
apps with the remote. There is no account and no telemetry.

- Every app is a real TV app. It gets its own tile on the home screen and
  opens without the store.
- Updates wait for your quiet hours. Each app has its own update setting,
  and **Undo update** brings back the previous version for seven days.
- Every version is checked in public. The catalog pins each version by its
  hash, scans it and signs the list; your TV checks all of it before an
  install.

## Install

You need a Samsung TV with Tizen 3.0 or newer, a Samsung account, and a
computer or Android phone on the same network as the TV. TizenShelf is tested
on a Tizen 9 TV; Tizen 3.0 to 6.5 are not tested on real TVs yet.

1. Download the installer for the phone or computer you will use:
   - **Android phone**: [Download](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-android.apk)
   - **Windows**: [Most PCs](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-windows-x64.exe) or
     [Arm](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-windows-arm64.exe)
   - **Mac**: [Apple silicon](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-macos-arm64.tar.gz) or
     [Intel](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-macos-x64.tar.gz)
   - **Linux**: [Most PCs](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-x64.tar.gz) or
     [Arm](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-arm64.tar.gz)

   On a Mac or Linux, unpack the file and run the program inside it.

2. Open the installer and choose your TV. On the TV, turn on Developer Mode,
   enter the address the installer shows as the Host PC IP, and restart the
   TV.
3. Sign in to your Samsung account. The installer makes a certificate for
   your TV, signs TizenShelf with it and installs it.
4. In Developer Mode, set the Host PC IP back to `127.0.0.1` and restart the
   TV. The installer sees the change and finishes. From now on, only the TV
   itself can install apps.

![Three steps of the Android installer: turn on Developer Mode, installing TizenShelf, and pointing Developer Mode back at the TV.](https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/site/assets/screens/install-1600.jpg)

[Getting started](docs/getting-started.md) has every step, what to do when
your system warns about an unsigned installer, and how to check the download
against `SHA256SUMS`. The installer always makes a new certificate: apps that
TizenBrew installed keep working, and the store updates them once you install
them again through TizenShelf.

## Use

Open TizenShelf from the TV's home screen, choose an app and press
**Install**. **My apps** lists what the store installed, with each app's
update setting. Automatic updates run only inside your quiet hours, and never
while an app from the store is running.

![My apps on a TV: Nuvio with an update ready, and Twellie, updated at night, with Undo update, Update setting, Open and Remove.](https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/site/assets/screens/updates-1600.jpg)

[Using the store](docs/using-the-store.md) explains each screen and setting.

## How it stays safe

Each app page shows who made the app, where its source is, the one version the
catalog pins, and every site the app may reach. Before it installs anything,
the TV checks the catalog's Sigstore signature, the file's SHA-256 hash and
the list of revoked versions. A person read every app with the Reviewed badge;
the others are marked Community and stay hidden until you turn on
**Show unreviewed apps**.

![The TizenTube page in the store: its version, size and review, what it can access, and the line from its source to your TV.](https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/site/assets/screens/app-1600.jpg)

[How it stays safe](docs/security-model.md) explains each check, and
[SECURITY.md](SECURITY.md) how to report a vulnerability.

## The catalog

[![Apps in the catalog](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Ftizenshelf.github.io%2Ftizenshelf-catalog%2Fcounts.json&query=%24.apps&label=apps)](https://tizenshelf.github.io/tizenshelf/apps.html)
[![Reviewed apps](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Ftizenshelf.github.io%2Ftizenshelf-catalog%2Fcounts.json&query=%24.reviewed&label=reviewed)](https://tizenshelf.github.io/tizenshelf/apps.html)

The apps live in their own repository,
[tizenshelf-catalog](https://github.com/tizenshelf/tizenshelf-catalog): one
file per app, pinned to one version. TizenTube and Nuvio are reviewed today.
[Browse the apps](https://tizenshelf.github.io/tizenshelf/apps.html), or
[propose yours](CONTRIBUTING.md#propose-an-app-to-the-catalog) with
`tizenshelf submit`.

## Contribute

You can help without writing code: translate the store, test it on your TV
model, or propose an app. [CONTRIBUTING.md](CONTRIBUTING.md) explains how,
and [For developers](docs/developers.md) covers the `tizenshelf` command and
building from source. Questions go to [SUPPORT.md](SUPPORT.md), bugs and ideas
to the [issues](https://github.com/tizenshelf/tizenshelf/issues).

## Licence and credits

GPL-3.0-only ([LICENSE](LICENSE)). Not affiliated with Samsung.

Built on [TizenBrew](https://github.com/reisxd/TizenBrew),
[TizenBrew Installer](https://github.com/reisxd/TizenBrewInstaller) and
[TizenTube](https://github.com/reisxd/TizenTube) by reisxd, and
[NuvioTVSmart](https://github.com/NuvioMedia/NuvioTVSmart) by NuvioMedia.
[All credits](docs/index.md#credits).
