# Architecture

TizenShelf is one strict TypeScript codebase in npm workspaces, one package
for each folder in `packages/`. The code that runs on the TV compiles to ES5.
Its pages run on Chromium 47 and newer. Its services run on Node 4.4.3 and
newer. The tools for a computer or for CI need Node 22.

## Where each part runs

| From                           | To                  | Over                            |
| ------------------------------ | ------------------- | ------------------------------- |
| Store page, on the TV          | Store service       | HTTP and events, port 2790      |
| Phone page, on a phone         | Store service       | the network, port 2792          |
| Store service                  | the TV's sdb daemon | sdb, to install and remove apps |
| Store service                  | Updater helper      | a plan, to update the store     |
| Installer or `cli`             | the TV's sdb daemon | sdb, for the first install      |
| `catalog-tools`, in catalog CI | Store service       | the signed catalog              |

## Packages

| Package             | Runs on               | Job                                                                                        |
| ------------------- | --------------------- | ------------------------------------------------------------------------------------------ |
| `core`              | everywhere            | Zip, tar, `config.xml`, signing, certificates, sdb, TV discovery, the catalog, the packer. |
| `runtime`           | inside every app      | The start page, the page shim and the guarded service runtime of a packed app.             |
| `store`             | TV                    | The store: its service, its page, the phone page and the updater helper app.               |
| `installer`         | Windows, macOS, Linux | The engine and the page of the first install. As one file, it opens the page in a browser. |
| `installer-desktop` | Windows, macOS, Linux | The installer that people download: the same engine and page in one native window.         |
| `installer-android` | Android               | The same engine behind native Android screens.                                             |
| `cli`               | developer computers   | The `tizenshelf` command: `check`, `pack`, `dev`, `preview`, `submit`.                     |
| `catalog-tools`     | catalog CI            | The `tizenshelf-catalog` command: scan, rebuild, run, merge rule, report, sign.            |
| `tizen-emulator`    | CI, laptops           | Runs a Tizen TV app in Chromium with stand-ins for the TV's web APIs.                      |

`core` has no runtime dependencies. Every package except `tizen-emulator`
builds on it. No package depends on `store` or `cli`.

## Follow one flow

Each page names the functions in order, with their files:

- [Install an app](flows/install-an-app.md)
- [Update the store](flows/update-the-store.md)
- [The catalog check](flows/catalog-check.md)

## The store's ports

| Port | Listens on               | What                                                                                                                        |
| ---- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| 2790 | `127.0.0.1` only         | The store's API, for the store's page.                                                                                      |
| 2792 | the TV's network address | The phone page, with a pairing code, and `/ready` for the installer ([handoff](handoff.md#ready)), while the store is open. |

## Package ids on the TV

Tizen package ids are exactly ten letters and digits.

| Package                              | Package id                                    | App id           |
| ------------------------------------ | --------------------------------------------- | ---------------- |
| The store                            | `TizenShelf`                                  | `TizenShelf.App` |
| The store's updater helper           | `TizenShlfU`                                  | `TizenShlfU.App` |
| Test builds of the store (reserved)  | `TizenShTst`                                  | `TizenShTst.App` |
| A catalog app                        | `Ts` and 8 base32 characters of its id's hash | `<id>.App`       |
| A developer's app (`tizenshelf dev`) | `TsDev` and 5 base32 characters               | `<id>.App`       |

The services of the store and the helper end in `.Svc`.

## The first install

The TV accepts its first app only from a computer that it trusts. So the
installer runs one time, on a computer or a phone on the same network.
[Certificate handoff](handoff.md) tells how the installer gives the
certificate to the store. [Catalog and trust](trust.md) tells how the catalog
is reviewed and signed.
