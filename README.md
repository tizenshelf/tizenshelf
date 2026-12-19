# TizenShelf

<img src="https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/site/assets/screens/lockup-1600.jpg" width="640" alt="The TizenShelf store on a Samsung TV, showing its apps as a grid. A phone beside it shows the installer's last step.">

A free, open-source app store for Samsung Tizen TVs: install it once from a
phone or a computer, then choose apps with the remote.

[![CI](https://img.shields.io/github/actions/workflow/status/tizenshelf/tizenshelf/ci.yml?branch=main&label=CI)](https://github.com/tizenshelf/tizenshelf/actions/workflows/ci.yml)
[![CodeQL](https://img.shields.io/github/actions/workflow/status/tizenshelf/tizenshelf/codeql.yml?branch=main&label=CodeQL)](https://github.com/tizenshelf/tizenshelf/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://img.shields.io/ossf-scorecard/github.com/tizenshelf/tizenshelf?label=OpenSSF%20Scorecard)](https://scorecard.dev/viewer/?uri=github.com/tizenshelf/tizenshelf)
[![Latest release](https://img.shields.io/github/v/release/tizenshelf/tizenshelf?label=release)](https://github.com/tizenshelf/tizenshelf/releases/latest)
[![Installer downloads](https://img.shields.io/endpoint?url=https%3A%2F%2Ftizenshelf.github.io%2Ftizenshelf%2Fdownloads.json)](https://github.com/tizenshelf/tizenshelf/releases)
[![Licence: GPL-3.0](https://img.shields.io/github/license/tizenshelf/tizenshelf?label=licence)](LICENSE)
[![Signed with Sigstore](https://img.shields.io/badge/signed-Sigstore-informational)](docs/trust.md)
[![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-informational)](https://www.conventionalcommits.org/en/v1.0.0/)

## Install

You need a Samsung TV with Tizen 3.0 or newer (see
[which TVs work](docs/compatibility.md)), your Samsung account, and a phone or
computer on the same network as the TV. Download the installer for
the device you will use:

| System                                                                                        | Download                                                                                       |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| <img src="docs/assets/platform/android.svg" width="20" alt="Android phone"> **Android phone** | [Download][android]                                                                            |
| <img src="docs/assets/platform/windows.svg" width="20" alt="Windows"> **Windows**             | [Most PCs][windows-x64] · [Arm][windows-arm64]                                                 |
| <img src="docs/assets/platform/macos.svg" width="20" alt="Mac"> **Mac**                       | [Apple silicon][macos-arm64] · [Intel][macos-x64]                                              |
| <img src="docs/assets/platform/linux.svg" width="20" alt="Linux"> **Linux**                   | [Debian, Ubuntu][linux-x64-deb] · [Fedora][linux-x64-rpm] · [Flatpak][linux-x64-flatpak]       |
| <img src="docs/assets/platform/linux.svg" width="20" alt="Linux"> **Linux on Arm**            | [Debian, Ubuntu][linux-arm64-deb] · [Fedora][linux-arm64-rpm] · [Flatpak][linux-arm64-flatpak] |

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

Install the package and open TizenShelf Installer. It takes you through
Developer Mode on the TV and a Samsung sign-in, and installs the store in
about a minute.
[Getting started](docs/getting-started.md) shows each step, and what to do
when Windows or macOS warns about the download.

## What it does

Each app gets its own tile on the TV's home screen, and you decide per app
whether updates install by themselves at night or wait for you. The TV
checks every app against the signed
[catalog](https://github.com/tizenshelf/tizenshelf-catalog) before it
installs it. There is no TizenShelf account and no telemetry.

Already using TizenBrew? Keep it. Your TizenBrew apps go on working, and
[TizenBrew modules](docs/tizenbrew.md) explains how to bring them over.

TizenShelf is tested on a Tizen 9 TV and in Samsung's TV emulator, see
[which TVs work](docs/compatibility.md). A
[TV test report](https://github.com/tizenshelf/tizenshelf/issues/new?template=tv-test.yml)
helps more than anything else, even when everything works.

## Build from source

With Node.js 22 or newer:

```sh
git clone https://github.com/tizenshelf/tizenshelf.git
cd tizenshelf
npm ci
npm run build
npm run build:installer
```

The last command writes an installer for your own system to
`packages/installer/out/`. [For developers](docs/developers.md) covers the
`tizenshelf` command for app authors and the layout of the packages;
[CONTRIBUTING.md](CONTRIBUTING.md) has the checks to run before a pull
request.

Parts of this project are written with AI tools. A maintainer decides what
merges; tests and real TVs check it. To work on it with an agent of your own,
see [AGENTS.md](AGENTS.md).

## Licence

GPL-3.0-only. TizenShelf builds on
[TizenBrew](https://github.com/reisxd/TizenBrew) and
[TizenBrew Installer](https://github.com/reisxd/TizenBrewInstaller) by
reisxd and on [NuvioTVSmart](https://github.com/NuvioMedia/NuvioTVSmart) by
NuvioMedia; [the documentation](docs/index.md#credits) lists every credit.
Not affiliated with Samsung.
