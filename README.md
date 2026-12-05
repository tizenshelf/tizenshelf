# TizenShelf

![The TizenShelf store on a Samsung TV, showing its apps as a grid. A phone beside it shows the installer's last step.](https://raw.githubusercontent.com/tizenshelf/tizenshelf/main/site/assets/screens/lockup-1600.jpg)

[![Latest release](https://img.shields.io/github/v/release/tizenshelf/tizenshelf?label=release)](https://github.com/tizenshelf/tizenshelf/releases/latest)
[![Licence](https://img.shields.io/github/license/tizenshelf/tizenshelf?label=licence)](LICENSE)

TizenShelf is a free app store for Samsung TVs. You install it once, from an
Android phone or a computer, and from then on you choose apps with the
remote. Each app gets its own tile on the TV's home screen, and you decide
per app whether updates install by themselves at night or wait for you. The
TV checks every app against the signed
[catalog](https://github.com/tizenshelf/tizenshelf-catalog) before it
installs it. There is no TizenShelf account and no telemetry.

## Install

You need a Samsung TV with Tizen 3.0 or newer, your Samsung account, and a
phone or computer on the same network as the TV. Download the installer for
the device you will use:

- **Android phone**: [Download](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-android.apk)
- **Windows**: [Most PCs](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-windows-x64.exe) or
  [Arm](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-windows-arm64.exe)
- **Mac**: [Apple silicon](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-macos-arm64.tar.gz) or
  [Intel](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-macos-x64.tar.gz)
- **Linux**: [Most PCs](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-x64.tar.gz) or
  [Arm](https://github.com/tizenshelf/tizenshelf/releases/latest/download/tizenshelf-installer-linux-arm64.tar.gz)

On a Mac or Linux, unpack the file and run the program inside it. The
installer then takes you through Developer Mode on the TV and a Samsung
sign-in, and installs the store in about a minute.
[Getting started](docs/getting-started.md) shows each step, and what to do
when Windows or macOS warns about the download.

Already using TizenBrew? Keep it. Your TizenBrew apps go on working, and
[TizenBrew modules](docs/tizenbrew.md) explains how to bring them over.

TizenShelf is tested on a Tizen 9 TV. If you have an older one, a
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

## Licence

GPL-3.0-only. TizenShelf builds on
[TizenBrew](https://github.com/reisxd/TizenBrew) and
[TizenBrew Installer](https://github.com/reisxd/TizenBrewInstaller) by
reisxd and on [NuvioTVSmart](https://github.com/NuvioMedia/NuvioTVSmart) by
NuvioMedia; [the documentation](docs/index.md#credits) lists every credit.
Not affiliated with Samsung.
