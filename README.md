# TizenShelf

A free, open-source app store for Samsung TVs. You set it up once from a
phone or a computer. After that, you install and update apps with the remote.

<img src="https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/site/assets/screens/home-1600.jpg" alt="Home of the TizenShelf store on a Samsung TV: TizenTube with the buttons Install and Details, and below it a row of app icons.">

[![Latest release](https://img.shields.io/github/v/release/tizenshelf/tizenshelf?label=release)](https://github.com/tizenshelf/tizenshelf/releases/latest)
[![Installer downloads](https://img.shields.io/endpoint?url=https%3A%2F%2Ftizenshelf.github.io%2Ftizenshelf%2Fdownloads.json)](https://github.com/tizenshelf/tizenshelf/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/tizenshelf/tizenshelf/ci.yml?branch=main&label=CI)](https://github.com/tizenshelf/tizenshelf/actions/workflows/ci.yml)

**[See the apps](https://tizenshelf.github.io/tizenshelf/apps.html)** ·
**[Install](#install)** ·
**[Documents](docs/index.md)**

## Install

You need:

- a Samsung TV from 2017 or newer (Tizen 3.0 or newer),
- a phone or a computer on the same network as the TV,
- a Samsung account.

1. Download the installer for the device that you will use.

   | System                                                                           | Download                                                                                       |
   | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
   | <img src="docs/assets/platform/android.svg" width="20" alt=""> **Android phone** | [Download][android]                                                                            |
   | <img src="docs/assets/platform/windows.svg" width="20" alt=""> **Windows**       | [Most PCs][windows-x64] · [Arm][windows-arm64]                                                 |
   | <img src="docs/assets/platform/macos.svg" width="20" alt=""> **Mac**             | [Apple silicon][macos-arm64] · [Intel][macos-x64]                                              |
   | <img src="docs/assets/platform/linux.svg" width="20" alt=""> **Linux**           | [Debian, Ubuntu][linux-x64-deb] · [Fedora][linux-x64-rpm] · [Flatpak][linux-x64-flatpak]       |
   | <img src="docs/assets/platform/linux.svg" width="20" alt=""> **Linux on Arm**    | [Debian, Ubuntu][linux-arm64-deb] · [Fedora][linux-arm64-rpm] · [Flatpak][linux-arm64-flatpak] |

2. Install the package and open **TizenShelf Installer**.
3. Do what the installer shows. It finds your TV, turns on Developer Mode
   with you and asks you to sign in to Samsung. Then it installs the store in
   about one minute.
4. On the TV, open **TizenShelf** from the home screen.

[Getting started](docs/getting-started.md) shows each step with pictures. It
also tells what to do
[when Windows, macOS or Android warns about the download](docs/getting-started.md#when-the-system-warns-you).

[android]: https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-android.apk
[windows-x64]: https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-windows-x64.msi
[windows-arm64]: https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-windows-arm64.msi
[macos-arm64]: https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-macos-arm64.dmg
[macos-x64]: https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-macos-x64.dmg
[linux-x64-deb]: https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-x64.deb
[linux-x64-rpm]: https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-x64.rpm
[linux-x64-flatpak]: https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-x64.flatpak
[linux-arm64-deb]: https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-arm64.deb
[linux-arm64-rpm]: https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-arm64.rpm
[linux-arm64-flatpak]: https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-arm64.flatpak

## What you get

- **A tile for each app.** Each app is on the TV's home screen and opens
  without the store.
- **Updates when you want them.** Each app has its own setting: automatic in
  your quiet hours, ask me, or manual.
  [Update settings](docs/using-the-store.md#update-settings)
- **A way back.** You can undo an update for seven days.
  [Undo an update](docs/using-the-store.md#undo-an-update)
- **Apps that are checked.** The TV installs a file only when it is the file
  that the signed [catalog](https://github.com/tizenshelf/tizenshelf-catalog)
  names. [Catalog and trust](docs/trust.md)
- **No TizenShelf account and no telemetry.** [Privacy](docs/privacy.md)
  lists each address that the store contacts.
- **TizenBrew stays.** Both run on the same TV, and a TizenBrew module works
  in TizenShelf as it is. [TizenBrew modules](docs/tizenbrew.md)

## Where to go next

| You want to                                    | Read                                                      |
| ---------------------------------------------- | --------------------------------------------------------- |
| Know if your TV works                          | [Which TVs work](docs/compatibility.md)                   |
| Find, update, undo and remove apps             | [Using the store](docs/using-the-store.md)                |
| Solve a problem                                | [Troubleshooting](docs/troubleshooting.md)                |
| Know how an app is checked before it is listed | [Catalog and trust](docs/trust.md)                        |
| Put your app in the catalog                    | [For developers](docs/developers.md)                      |
| Build TizenShelf from source                   | [Build from source](docs/developers.md#build-from-source) |
| Change the code, or translate the store        | [Contributing](CONTRIBUTING.md)                           |
| Work on it with an AI agent                    | [For agents](AGENTS.md)                                   |
| See every document                             | [All documents](docs/index.md)                            |

## Help

- **Something does not work, or you have a question?** [Support](SUPPORT.md)
  tells where to look and where to ask.
- **You have a Samsung TV?** A
  [TV test report](https://github.com/tizenshelf/tizenshelf/issues/new?template=tv-test.yml)
  helps the project most, also when everything works. So far, only Tizen
  9 is tested on a real TV.

## Licence

GPL-3.0-only ([LICENSE](LICENSE)). Not affiliated with Samsung.

TizenShelf builds on [TizenBrew](https://github.com/reisxd/TizenBrew) and
[TizenBrew Installer](https://github.com/reisxd/TizenBrewInstaller) by reisxd
and on [NuvioTVSmart](https://github.com/NuvioMedia/NuvioTVSmart) by
NuvioMedia. [Credits](docs/index.md#credits) lists every one.

Parts of this project are written with AI tools. A maintainer decides what
merges; tests and real TVs check it.
