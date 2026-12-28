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

| Port | Listens on               | What                                                                                                                                                                                                                                             |
| ---- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2790 | `127.0.0.1` only         | The store's API, for the store's page.                                                                                                                                                                                                           |
| 2792 | the TV's network address | The phone page, with a pairing code; `/ready` for the installer ([handoff](handoff.md#ready)); `/computer` for the `tizenshelf` command ([below](#a-computer-that-sends-apps)). While the store is open, and until an install from a phone ends. |

## Package ids on the TV

Tizen package ids are exactly ten letters and digits.

| Package                              | Package id                                    | App id           |
| ------------------------------------ | --------------------------------------------- | ---------------- |
| The store                            | `TizenShelf`                                  | `TizenShelf.App` |
| The store's updater helper           | `TizenShlfU`                                  | `TizenShlfU.App` |
| Test builds of the store (reserved)  | `TizenShTst`                                  | `TizenShTst.App` |
| A catalog app                        | `Ts` and 8 base32 characters of its id's hash | `<id>.App`       |
| A developer's app (`tizenshelf dev`) | `TsDev` and 5 base32 characters               | `<id>.App`       |
| An app that waits for a review       | That of a catalog app, or `TsTry` and 5 more  | `<id>.App`       |

The services of the store and the helper end in `.Svc`. From Tizen 6.0 on, all
web services run in one process of the TV, which ends a service by its id, and
late: an id that is started some two seconds after its service ended is ended
once more. On 6.0 an id that is started between half a second and a second after
that end stays blocked until the TV restarts. So the pages have a second id to
start the same file by: `.SvcA` and `.SvcB` in the store (one for each install
in turn, from 6.0 on), `.Svc2` in the helper and in the apps, `.TsNotice2` in a
repacked widget (on 6.0). From Tizen 7 on, an app that looks for its update
starts the store by `.Svc`; older TVs refuse that. When the store runs already,
that instance finds the port taken and passes the look on.

On 6.0 that process ends itself after 31 seconds without a service. A service
that is started in the last half second of that still gets it, and then the TV
starts no other one until it restarts. So the store ends the process when the
helper's service does not come, and the next service gets a new one
(`endStuckHost` in
[self-update.ts](../packages/store/src/service/self-update.ts)).

That version only counts the installs. The packer writes the catalog's version
into the app's `config.xml`, as the metadata `tizenshelf.version`: a store that
was removed and set up again reads it there. A tried app also has
`tizenshelf.trial`, a hash of where it is from.

A tried app has the version `0.a.b`, a catalog app `1.a.b`. So the approved
app is always an update of the tried one.

## Where waiting apps come from

All of this runs only while Testing is on (`packages/store/src/service/testing.ts`).
The store uses the first source that answers:

1. The [list](https://github.com/tizenshelf/tizenshelf-catalog/blob/main/docs/waiting-list.md)
   on the catalog's `waiting` branch. One request brings all apps. The store
   asks when its page opens, at most every 5 minutes, and gets the file only
   when it changed.
2. The last list from the TV's disk, with its age. A list is old when nobody
   made a new one for 12 hours, or when the fetch failed.
3. GitHub's API, when the TV never had a list: the names of the pull requests
   with one request, and one app with five. GitHub allows 60 requests in an
   hour from one home.
4. Nothing. A computer can still send apps, and the apps on the TV work.

The list is not signed. The store checks each entry again, cuts its text, and
takes downloads only from GitHub and npm.

## A computer that sends apps

The `tizenshelf` command asks port 2792 of every address in its network for
`GET /computer`. The TV cannot announce itself: a web app on a TV has no UDP,
and Samsung's own discovery (port 8001) names every TV, also one without the
store. The store closes the port one minute after its page closed and the last
computer worked.

| Request                  | Answer                                              |
| ------------------------ | --------------------------------------------------- |
| `GET /computer`          | If Testing is on, and if a computer may ask now     |
| `POST /computer`         | A question on the TV, or a secret for the TV's code |
| `GET /computer/ask`      | What the person answered, and the secret, one time  |
| `POST /computer/dev`     | Installs a module that the computer serves          |
| `POST /computer/widget`  | Installs a `.wgt`                                   |
| `POST /computer/preview` | Shows a catalog entry                               |
| `POST /computer/log`     | Lines of the app, for the TV's screen               |
| `GET /computer/job?id=`  | The step of the install, or why it failed           |

`packages/store/src/service/computer-routes.ts` has the fields.

The log lines come from the app's own page, through the script that the
command adds. The system log of a TV is not available: sdbd answers nothing to
`dlog`. The port for DevTools comes from the answer of sdbd to `debug`.

## The first install

The TV accepts its first app only from a computer that it trusts. So the
installer runs one time, on a computer or a phone on the same network.
[Certificate handoff](handoff.md) tells how the installer gives the
certificate to the store. [Catalog and trust](trust.md) tells how the catalog
is reviewed and signed.
