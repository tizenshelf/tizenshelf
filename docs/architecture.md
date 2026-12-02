# Architecture

This page explains the packages of TizenShelf and how an install flows. It
also lists the package ids that the store uses on the TV.

TizenShelf is one strict TypeScript codebase in npm workspaces. The code that
runs on the TV compiles to ES5. Its pages run on Chromium 47 and newer. Its
services run on Node 4.4.3 and newer, the runtime of the oldest supported
TVs. The tools that run on a computer or in CI need Node 22.

## Packages

| Package                      | Runs on               | Job                                                                                                                                                                                                                            |
| ---------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/core`              | everywhere            | Widget zip, `config.xml`, Samsung-style signing, PKCS#12 and certificates, the Samsung certificate request, the sdb client, TV discovery, pinned-hash downloads, catalog entries and Sigstore verification, the module packer. |
| `packages/runtime`           | inside every app      | The start page, the page shim and the service runtime that the packer puts into every packed app: the update notice, the guarded sandbox for module services, the DevTools relaunch for site modifications.                    |
| `packages/store`             | TV                    | The store app: its service (catalog sync, install queue, updates, undo, quiet hours, certificate, health check, phone page server), its page (Preact) and the updater helper app.                                              |
| `packages/installer`         | Windows, macOS, Linux | The first install: finds the TV, guides Developer Mode, makes the certificate, signs and installs the store, hands the certificate over. One file per system, with its UI in a local browser page.                             |
| `packages/installer-android` | Android               | The same installer in a WebView, with a small plugin for raw TCP to the TV.                                                                                                                                                    |
| `packages/cli`               | developer computers   | The `tizenshelf` command: `check`, `pack`, `dev`, `submit`.                                                                                                                                                                    |
| `packages/catalog-tools`     | catalog CI            | The `tizenshelf-catalog` command: writes and signs the catalog metadata, scans packages, rebuilds them from source, runs them in the emulator, applies the merge rule, finds community apps and sorts reports.                 |
| `packages/tizen-emulator`    | CI, laptops           | Runs a Tizen TV app in Chromium with a Tizen 9 TV's user agent, stand-ins for the web APIs and the TV's speed, and records what it does on the network.                                                                        |

`core` has no runtime dependencies. Every package except `tizen-emulator`
builds on it. No package depends on `store` or `cli`.

## How an install flows

1. The store's service keeps the signed catalog in sync from two mirrors. It
   verifies the catalog as TUF clients do (`core/tuf-verify`). The catalog's
   own GitHub workflow signs each file with Sigstore (`core/sigstore`).
2. A catalog entry pins the source, the exact version and its SHA-256 hash.
   The store checks the download against that hash before it unpacks
   anything.
3. The store packs a TizenBrew module into a widget (`core/packer`), with the
   runtime from `packages/runtime`. It unpacks a widget. In both cases it
   writes `config.xml` with only the declared privileges and hosts.
4. The store signs the widget with the TV's own certificate and installs it
   through the TV's sdb daemon. The certificate lives only in the store's
   private data. The same package id and the same certificate make an update
   that keeps the app's data.
5. The store keeps the replaced package for one **Undo update**, for seven
   days at most.

The store updates itself through a small helper app (`TizenShlfU`). The
store cannot run while the TV replaces its own package. The helper installs
the new store, opens it and removes itself.

## The store's ports

| Port | Listens on               | What                                                                       |
| ---- | ------------------------ | -------------------------------------------------------------------------- |
| 2790 | `127.0.0.1` only         | The store's API, for the store's page.                                     |
| 2792 | the TV's network address | The phone page, while the store is open. A random path and a pairing code. |

## Package ids on the TV

Tizen package ids are exactly ten letters and digits.

| Package                              | Package id                                                       | App id, service id                  |
| ------------------------------------ | ---------------------------------------------------------------- | ----------------------------------- |
| The store                            | `TizenShelf`                                                     | `TizenShelf.App`, `TizenShelf.Svc`  |
| The store's updater helper           | `TizenShlfU`                                                     | `TizenShlfU.App`, `TizenShlfU.Svc`  |
| Test builds of the store (reserved)  | `TizenShTst`; scripts/tv-store-check.mjs still uses `TizenShelf` | `TizenShTst.App`, `TizenShTst.Svc`  |
| A catalog app                        | `Ts` and 8 base32 characters of its id's hash                    | `<id>.App`, notices `<id>.TsNotice` |
| A developer's app (`tizenshelf dev`) | `TsDev` and 5 base32 characters                                  | `<id>.App`                          |

## The catalog

The catalog lives in its own repository,
[tizenshelf/tizenshelf-catalog](https://github.com/tizenshelf/tizenshelf-catalog).
Its CI uses `catalog-tools` to scan every proposed version and report on the
pull request. After a merge, it signs new metadata.
[Catalog and trust](trust.md) explains the badges, the review and the
signature.

## The first install

The TV accepts its first app only from a computer that it trusts. So the
installer runs one time, on a computer or a phone on the same network.
[Certificate handoff](handoff.md) specifies how the installer gives a new
certificate to the store. [SECURITY.md](../SECURITY.md) lists its limits.
