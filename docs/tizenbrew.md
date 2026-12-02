# TizenBrew modules

TizenShelf reads the same module format as TizenBrew. It packs each module
into an app of its own, with its own tile on the home screen. This page
explains how that works and how to move from TizenBrew.

## TizenBrew and TizenShelf

[TizenBrew](https://github.com/reisxd/TizenBrew) by reisxd opened Samsung TVs
to homebrew. [TizenTube](https://github.com/reisxd/TizenTube) showed what a
module can do. TizenShelf takes a different shape:

|                     | TizenBrew                                  | TizenShelf                                                                |
| ------------------- | ------------------------------------------ | ------------------------------------------------------------------------- |
| Where apps live     | Inside TizenBrew: open it, choose one      | Each app is its own tile on the home screen                               |
| What it installs    | Modules that you add by npm or GitHub name | Catalog apps: TizenBrew modules packed as apps, and TV apps               |
| How apps are vetted | You choose what to trust                   | Pinned by hash, scanned, signed in public; Reviewed apps read by a person |
| Status              | Released and in wide use                   | Released in December 2026                                                 |

![Diagram. Opening an app: with TizenBrew, Home, then TizenBrew, then TizenTube; with TizenShelf, Home, then TizenTube.](../site/assets/visuals/compare-1600.webp)

## The module format

A module is an npm package or a GitHub repository. TizenShelf reads these
fields of its `package.json`, as TizenBrew does:

| Field                           | Used for                                                       |
| ------------------------------- | -------------------------------------------------------------- |
| `packageType`                   | `app`, `mods` or `service`. Any other value is refused.        |
| `appName`                       | The name on the tile.                                          |
| `appPath`                       | For `app`: the page to open, inside the module.                |
| `websiteURL`                    | For `mods`: the website to open. It must be `http` or `https`. |
| `main`                          | For `mods`: the script to inject into the website.             |
| `evaluateScriptOnDocumentStart` | For `mods`: inject the script before the website's own code.   |
| `serviceFile`                   | The module's Node service, if it has one.                      |
| `keys`                          | The remote keys that the module wants to receive.              |

Sources use TizenBrew's names: `npm/<package>` and `gh/<owner>/<repo>`.

## How a module becomes an app

The store packs a module into a TV app. The app holds a start page, a small
runtime from TizenShelf and the module's own files. The store signs the app
with your TV's certificate and installs it. Each kind of module runs in its
own way:

- **App module** (`app`): the app opens the module's page.
- **Site modification** (`mods`): the app opens the website and injects the
  module's script. To do this, the app restarts itself with DevTools on. The
  app page in the store warns you: **Starts with the debugger open, so anyone
  on your network can inspect it.** Use site modifications only on a network
  that you trust.
- **Service module** (`service`): the module's service runs inside the app's
  own service, behind a guard.

### The service guard

The guard limits what a module's service can do:

- It can read files only in its own data folder and in its own module folder.
  It can write files only in its data folder.
- It can reach only the hosts that its catalog entry declares, and the TV
  itself.
- It can never reach the TV's debug bridge (port 26101) or the store's own
  service (port 2790).
- It can load only the Node core modules that a module needs.

The guard is a fence, not a security boundary. It stops honest mistakes and
the escapes that reviews found. Code that is written to escape can still find
a way. This is why the catalog review also reads the module's code.

## Move from TizenBrew

You do not have to choose. TizenShelf and TizenBrew can stay on the same TV.

- **The certificate.** If TizenBrew Installer made a certificate for your TV,
  the installer and the store use that certificate. TizenBrew and its apps
  keep working. TizenBrew stays installed until you remove it.
- **A new certificate.** The installer can make a new certificate instead.
  Then apps that are signed with the old one, such as TizenBrew, can update
  only after you install them again.
- **Your modules.** The store reads TizenBrew's list of modules from the TV's
  shared folder. The first run shows the list (**Bring your TizenBrew
  modules**). Packing them as apps from that screen is not connected yet.
- **Today**, open each module's app in the store (for example TizenTube) and
  choose **Install**. The packed app is a separate app from the module in
  TizenBrew, with its own data. Open it from its tile.

## Make a module for TizenShelf

A module that works in TizenBrew works in TizenShelf without changes. To
test it on your TV, and to propose it to the catalog, see
[For developers](developers.md).
