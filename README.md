<h1 align="center"><img src="site/assets/mark.svg" width="56" height="56" alt=""><br>TizenShelf</h1>

<p align="center">Apps for your Samsung TV. Free and open source.</p>

<p align="center">
<a href="https://tizenshelf.github.io/tizenshelf/install.html"><b>Install</b></a> ·
<a href="https://tizenshelf.github.io/tizenshelf/apps.html"><b>Apps</b></a> ·
<a href="docs/index.md"><b>Docs</b></a> ·
<a href="https://tizenshelf.github.io/tizenshelf/"><b>Website</b></a>
</p>

<p align="center"><a href="https://tizenshelf.github.io/tizenshelf/"><img src="site/assets/product/home.webp" alt="The TizenShelf store on a TV: Nuvio in large with Install and Details, and below it a row of apps."></a></p>

<p align="center">
<a href="https://github.com/tizenshelf/tizenshelf/releases/latest"><img src="https://img.shields.io/github/v/release/tizenshelf/tizenshelf?label=release" alt="Latest release"></a>
<a href="https://github.com/tizenshelf/tizenshelf/releases"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2Ftizenshelf.github.io%2Ftizenshelf%2Fdownloads.json" alt="Installer downloads"></a>
<a href="https://github.com/tizenshelf/tizenshelf/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/tizenshelf/tizenshelf/ci.yml?branch=main&label=CI" alt="CI"></a>
</p>

## Install

You need a Samsung TV from 2017 or newer and a free Samsung account. Open the installer on a
computer or an Android phone on the TV's network, and follow it.

| System           | File                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------- |
| **Android**      | [APK][android]                                                                         |
| **Windows**      | [Most PCs][windows-x64] · [Arm][windows-arm64]                                         |
| **Mac**          | [Apple silicon][macos-arm64] · [Intel][macos-x64]                                      |
| **Linux**        | [Ubuntu][linux-x64-deb] · [Fedora][linux-x64-rpm] · [Flatpak][linux-x64-flatpak]       |
| **Linux on Arm** | [Ubuntu][linux-arm64-deb] · [Fedora][linux-arm64-rpm] · [Flatpak][linux-arm64-flatpak] |

[Getting started](docs/getting-started.md) has each step, and what to do when your system warns
about the file.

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

## What it does

- **Each app is a tile on the TV's home screen** and opens without the store.
- **Updates in your quiet hours**, or when you say.
  [Undo one for seven days](docs/using-the-store.md)
- **Every file is pinned, scanned and signed**; the TV checks it again. [How](docs/trust.md)
- **No TizenShelf account, no telemetry.** [Privacy](docs/privacy.md)
- **TizenBrew modules work as they are.** [TizenBrew](docs/tizenbrew.md)

## Docs

**Use it:** [Which TVs work](docs/compatibility.md) · [Using the store](docs/using-the-store.md) ·
[Troubleshooting](docs/troubleshooting.md) · [Support](SUPPORT.md)

**Build on it:** [Add your app](docs/developers.md) · [Contributing](CONTRIBUTING.md) ·
[Architecture](docs/architecture.md) · [All docs](docs/index.md)

Have a Samsung TV? A
[TV test report](https://github.com/tizenshelf/tizenshelf/issues/new?template=tv-test.yml) helps
most, also when everything works.

## Licence

GPL-3.0-only ([LICENSE](LICENSE)). Not affiliated with Samsung. Built on
[TizenBrew](https://github.com/reisxd/TizenBrew) and
[TizenBrew Installer](https://github.com/reisxd/TizenBrewInstaller) by reisxd and
[NuvioTVSmart](https://github.com/NuvioMedia/NuvioTVSmart) by NuvioMedia;
[credits](docs/index.md#credits).

Parts of this project are written with AI tools. A maintainer decides what merges; tests and real
TVs check it.
