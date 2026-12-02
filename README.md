<p align="center">
  <img src="site/assets/mark.svg" width="96" height="96" alt="" />
</p>

<h1 align="center">TizenShelf</h1>

<p align="center">
  <b>Open-source apps on your Samsung TV, installed from the remote.</b>
</p>

<p align="center">
  <a href="https://github.com/tizenshelf/tizenshelf/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/tizenshelf/tizenshelf/ci.yml?branch=main&label=CI" alt="CI status" /></a>
  <a href="https://github.com/tizenshelf/tizenshelf/actions/workflows/codeql.yml"><img src="https://img.shields.io/github/actions/workflow/status/tizenshelf/tizenshelf/codeql.yml?branch=main&label=CodeQL" alt="CodeQL status" /></a>
  <a href="https://securityscorecards.dev/viewer/?uri=github.com/tizenshelf/tizenshelf"><img src="https://img.shields.io/ossf-scorecard/github.com/tizenshelf/tizenshelf?label=OpenSSF%20Scorecard" alt="OpenSSF Scorecard" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/tizenshelf/tizenshelf?label=licence" alt="Licence: GPL-3.0" /></a>
  <a href="https://github.com/tizenshelf/tizenshelf/releases/latest"><img src="https://img.shields.io/github/v/release/tizenshelf/tizenshelf?label=release" alt="Latest release" /></a>
</p>

<p align="center">
  <a href="https://tizenshelf.github.io/tizenshelf/">Website</a> ·
  <a href="docs/index.md">Docs</a> ·
  <a href="docs/security-model.md">How it stays safe</a> ·
  <a href="docs/troubleshooting.md#questions">FAQ</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="SECURITY.md">Security</a>
</p>

<p align="center">
  <img src="site/assets/visuals/hero-1600.webp" width="800" alt="The TizenShelf mark and name, the icons of the nine apps in its catalog, and My apps on a TV with five of them installed." />
</p>

A free, open-source app store for Samsung TVs with Tizen. No account, no
telemetry.

- **Every app gets its own tile** on the TV's home screen: TizenTube, Nuvio
  and more.
- **A computer once.** After setup, the TV installs and updates apps itself.
- **Updates at night**, and Undo takes one back for seven days.
- **Checked before it reaches you:** pinned by hash, scanned and signed in
  public. Reviewed apps were also read by a person.

<img src="site/assets/visuals/feature-updates-1600.webp" width="800" alt="My apps with three parts lit: the quiet hours line, 02:00 to 06:00; the Undo update button on Twellie, possible until 8 December; and the update setting of each app." />

## Get started

1. Turn on Developer Mode on the TV and point it at the installer.
2. The installer signs TizenShelf with your TV's certificate and installs it.
   It makes a new certificate from your Samsung account, or, if you choose
   it and the TV lets the installer read it, uses TizenBrew Installer's.
3. Point Developer Mode back at the TV.

The installer runs once, on Windows, macOS, Linux or Android. Download it
from the [latest release](https://github.com/tizenshelf/tizenshelf/releases/latest).
Every step is in
[Getting started](docs/getting-started.md).

## What is in the catalog

Two reviewed apps today: TizenTube and Nuvio. Seven more are scanned but not
reviewed: Jellyfin, Moonlight, Twellie, StremioK, Free My TV, OpenIPTV and
FAKE-08. They carry the Community badge and stay hidden until you turn on
**Show unreviewed apps**. The catalog is live at
[tizenshelf.github.io/tizenshelf-catalog](https://tizenshelf.github.io/tizenshelf-catalog/).
[Browse the apps](https://tizenshelf.github.io/tizenshelf/apps.html), or
[propose your own](CONTRIBUTING.md#propose-an-app-to-the-catalog).

## How it stays safe

Each app version is pinned by its hash and scanned. Only apps with the
Reviewed badge were read by a person; the others are marked Community. Sigstore signs the catalog, in a public log. Before each install,
the TV checks the signature, the hash and the revocations.
[How it stays safe](docs/security-model.md) explains each step.

## Help and contributing

- Questions: the [FAQ](docs/troubleshooting.md#questions), then
  [SUPPORT.md](SUPPORT.md).
- Bugs and ideas: the [issues](https://github.com/tizenshelf/tizenshelf/issues).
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
