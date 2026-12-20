# TizenBrew modules

For a person who uses TizenBrew, and for a person who makes modules: how the
two differ, how to move, and how TizenShelf runs a module. TizenShelf reads
the same module format as TizenBrew. It packs each module into an app of its
own, with its own tile on the home screen.

## TizenBrew and TizenShelf

[TizenBrew](https://github.com/reisxd/TizenBrew) by reisxd runs modules such
as [TizenTube](https://github.com/reisxd/TizenTube) inside one app.
TizenShelf installs each one as an app of its own:

|                     | TizenBrew                                  | TizenShelf                                                                |
| ------------------- | ------------------------------------------ | ------------------------------------------------------------------------- |
| Where apps live     | Inside TizenBrew: open it, choose one      | Each app is its own tile on the home screen                               |
| What it installs    | Modules that you add by npm or GitHub name | Catalog apps: TizenBrew modules packed as apps, and TV apps               |
| How apps are vetted | You choose what to trust                   | Pinned by hash, scanned, signed in public; Reviewed apps read by a person |
| Status              | Released and in wide use                   | Released in December 2026                                                 |

## Move from TizenBrew

You do not have to choose. TizenShelf and TizenBrew can stay on the same TV.

- **The certificate.** The installer always makes a new certificate for
  TizenShelf. It does not use the one that TizenBrew Installer made.
  TizenBrew and the apps it installed keep working, and TizenBrew stays
  installed until you remove it. To have the store update one of those
  apps, install it again through TizenShelf.
- **To move a module**, open its app in the store (for example TizenTube) and
  choose **Install**. The packed app is a separate app from the module in
  TizenBrew, with its own data. Open it from its tile.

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
- **Site modification** (`mods`): the app opens the website in its own window
  and adds the module's script to each page of it. See
  [How a site modification starts](#how-a-site-modification-starts).
- **Service module** (`service`): the module's service runs inside the app's
  own service, behind a guard.

### How a site modification starts

1. The app's page shows the app's icon. It asks the website where its address
   ends: `https://youtube.com/tv` ends on `www.youtube.com`. It keeps the
   answer for the next start.
2. It loads a small page of that origin (`robots.txt`) in a hidden frame. In
   that origin it makes the host document, and goes there. The window stays
   the same, and so does the icon on it.
3. The host document has the website in a frame that fills the window. It adds
   the module's script to each page that the website loads. The icon goes when
   the website shows its first text, or when it has loaded.

Some websites cannot be in a frame: their headers refuse every frame
(`X-Frame-Options: DENY`, or `frame-ancestors 'none'`), or the app cannot read
the small page of step 2. Then the app restarts itself with DevTools on, and
DevTools adds the script. Anyone on your network can then inspect the app, so
use such a module only on a network that you trust.

When the website does not open in 15 seconds, the app says so. **OK** tries
again and **Back** leaves the app.

The code is in `packages/runtime/src/page`: `open-site.ts` for steps 1 and 2,
`host.ts` for step 3.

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

## Make a module for TizenShelf

A module that works in TizenBrew works in TizenShelf without changes. To
test it on your TV, and to propose it to the catalog, see
[For developers](developers.md).
