# For developers

For people who make TV apps or TizenBrew modules, and for people who work on
TizenShelf itself: the `tizenshelf` command, building from source and
contributing.

## The `tizenshelf` command

The `tizenshelf` command runs the catalog's own checks on your computer. You
know what the review will say before you ask for one. It needs Node 22 or
newer. It runs on your computer, never on the TV.

> **Not on npm.** The command is not on npm yet. Build it from source (see
> [Build from source](#build-from-source)), then run
> `node packages/cli/dist/cli.js`. The examples below write `tizenshelf` for
> short.

```sh
tizenshelf check gh/you/your-app                       # the catalog's scan and merge rule
tizenshelf pack npm/your-module --out your-module.wgt  # a TV app file from a module
tizenshelf dev . --tv 192.0.2.7:2792/381504 --code ABCD  # run your module on the TV
tizenshelf preview apps/your-app.json --tv 192.0.2.7:2792/381504 --code ABCD
                                                       # see your entry on the TV
tizenshelf submit npm/your-module --category video \
  --summary "What it does, in one line"                # a pull request to the catalog
```

Each command takes one target:

- a folder,
- a `.wgt` widget file or a `.tgz` npm tarball,
- `npm/<package>`: the latest version on npm, or `npm/<package>@<version>`,
- `gh/<owner>/<repo>`: the default branch on GitHub.

### `tizenshelf check`

```text
tizenshelf check <target> [--entry ENTRY.json] [--previous ENTRY.json] [--json]
```

Scans the package as the catalog does and prints the report. With `--entry`,
it also asks GitHub and npm about the entry's source. With `--previous`, it
applies the merge rule against the earlier entry, so you see if an update
would merge alone. `--json` prints the result as JSON.

The command exits with 1 when the scan has findings, and with 0 when it has
none. ClamAV and OSV-Scanner run only in the catalog's checks, so the report
shows them as errors. The emulator run is not part of this command yet.

### `tizenshelf pack`

```text
tizenshelf pack <target> --out FILE [--id ID] [--sign tizenbrewInstallerConfig.json]
```

Makes a TV app file from a module or a widget, as the store does on the TV.
The file is unsigned. To sign it with your certificate, pass `--sign` with the
`tizenbrewInstallerConfig.json` file that TizenBrew Installer made.

### `tizenshelf dev`

```text
tizenshelf dev <folder> --tv ADDRESS --code CODE [--id ID] [--port N] [--host IP]
```

Runs your app module on your TV while you work on it. You do not need to
install it again after each change.

1. On the TV, open TizenShelf, then **Settings** > **For developers**. The
   pane shows the full command, with the address and the code.
2. On your computer, in the module's folder, run that command. The TV takes
   a development app only while **For developers** is open there, or was in
   the last 10 minutes.
3. The command serves the folder on your network. It pairs with the store and
   asks it to install a development app named "DEV" and the module's name.
4. Open the development app on the TV. It loads the module's page from your
   computer.
5. Save a file. The page on the TV reloads. Changes within 300 ms cause one
   reload.

The TV can fail to ask for the first file within 30 seconds. The command then
tells you which TCP port to open in your computer's firewall. Give `--port` to use a
fixed port. Give `--host` if the command picks the wrong network address.

Limits:

- `tizenshelf dev` runs app modules (`packageType: app`) only.
- Development apps have their own package ids (`TsDev` and five more
  characters). The store never updates them.
- A development app can reach any host. The store does not know the address
  of your computer when it makes the app.
- **Remove all development apps** in **Settings** > **For developers** removes
  them all.

### See an entry before the catalog has it

You can see a catalog entry on your TV as the store will show it, before a
person approves it. There are two ways.

**A pull request to the catalog.** On the TV, open TizenShelf, then
**Settings** > **For developers**. The pane lists the open pull requests to
the catalog that wait for a review. Select one. The store shows the app on
Home and on its own app page.

**An entry file on your computer.** Use `tizenshelf preview`:

```text
tizenshelf preview <entry.json> --tv ADDRESS [--code CODE]
```

1. On the TV, open **Settings** > **For developers**. The pane shows the
   address and the code.
2. Run the command with that address and code. The command checks the entry
   as the catalog does, then sends it to the TV. The TV opens its app page.
3. Change the file and run the command again. You do not need the code again
   while the store stays open: the command keeps the pairing in
   `~/.cache/tizenshelf/tv-sessions.json`.

What the store checks before it shows a preview:

- From a pull request: the pull request is open and has the `needs-review`
  label, it changes exactly one `apps/<id>.json` file, and its `review-card`
  check passed. The store reads the file at the pull request's last commit.
- From both ways: the entry passes the catalog's own validation.

What nobody checked: a person did not read the app, and the catalog did not
sign the entry. So:

- The app page says "Not in the catalog". The store asks before it installs
  the app.
- The store installs it as a development app. The store never updates it.
  Remove it, or use **Remove all development apps**.
- A preview can never replace an app that you installed from the catalog:
  it has its own id and its own package id.
- The store keeps at most 3 previews. They go away when the TV restarts, or
  when you select **Remove previews**.

#### Try it without a TV

The [tv-harness](https://github.com/tizenshelf/tv-harness) runs the store on
your computer. Build the store (`npm run build`), then:

```sh
cd ../tv-harness
node bin/tv-harness.mjs run --app ../tizenshelf/packages/store/out/widget
```

1. Open **Settings** > **For developers**. The list shows the catalog's open
   pull requests.
2. Select one that adds an app. Its app page opens and says "Not in the
   catalog".
3. Select **Install**. The store asks first. In the harness, the install
   stops at the certificate step, because the harness has no TV
   certificate.
4. Go back to **For developers**. The pull request says "shown on Home
   until the TV restarts". Select **Remove previews**. The app goes from
   Home.

### `tizenshelf submit`

```text
tizenshelf submit <npm/name|gh/owner/repo> [--asset FILE.wgt] [--id ID] [--summary TEXT]
  [--category NAME] [--description TEXT] [--icon URL] [--host NAME]... [--author NAME]
  [--min-tizen X.Y] [--catalog OWNER/REPO] [--dry-run]
```

Proposes your app to the catalog:

1. It finds the newest version on npm or GitHub. It makes the catalog entry,
   with the size and the hash of the package. The lowest Tizen version comes
   from `--min-tizen`, else from `required_version` in the package's
   `config.xml`, else it is 3.0. The output says which one it used.
2. It runs the same check as `tizenshelf check`.
3. It forks the catalog, adds `apps/<id>.json` on a branch and opens a pull
   request with the check report.

Start with `--dry-run`. It prints the entry and the report, changes nothing on
GitHub and needs no token. If GitHub does not answer a read without a token,
the dry run says what it could not check. To open the pull request, set
`GITHUB_TOKEN` (or `GH_TOKEN`) to a classic GitHub token with the
`public_repo` scope.

The package cannot tell the catalog everything. Give these yourself:

- `--summary`: one sentence about the app.
- `--category`: `video`, `audio`, `photos`, `tools`, `games` or
  `developers`.
- `--description`: a few paragraphs, at most 4,000 characters.
- `--icon`: the https address of a PNG icon, 512 to 2048 pixels a side and at
  most 256 KB. The command downloads it and pins its hash.
- `--host`: a host that your app's service talks to, such as
  `api.example.com`. Give it once for each host. The TV blocks every other
  host.

If the id already belongs to another app, the command stops: pass `--id` with
another id. If the catalog already lists your app, the command proposes the
new version and keeps everything else in the entry as it is. Options that you
give replace those fields.

The catalog's
[entries document](https://github.com/tizenshelf/tizenshelf-catalog/blob/main/docs/entries.md)
lists every field of an entry. [Catalog and trust](trust.md) explains the
review.

## Your TizenBrew module works as it is

TizenShelf reads modules as TizenBrew does. [TizenBrew modules](tizenbrew.md)
lists the fields and explains how the store packs each kind. A module's
service runs behind a guard. The guard keeps its files to its own folders and
its network to the hosts that its catalog entry declares.

## Build from source

Use Node 22 or newer. The code that runs on the TV compiles to ES5. It must
also run on Node 4.4.3, the runtime of Tizen 5.5 services. CI checks that.

```sh
npm ci
npm test                          # build, then every test
npm run lint                      # formatting and ESLint
npm run build:installer           # one installer file for this system
npm run build:installer-android   # the Android installer (needs an Android SDK)
node packages/cli/dist/cli.js help
```

`npm run build:installer` writes `packages/installer/out/tizenshelf-installer-<os>-<arch>`
(with `.exe` on Windows). Run `npm run build` first.

TypeScript is pinned to 5.9.x, because later versions drop `target: ES5`.

### The packages

| Package                                                       | What it is                                                                  |
| ------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [`packages/core`](../packages/core)                           | Zip, signing, certificates, sdb, catalog verification, the module packer.   |
| [`packages/runtime`](../packages/runtime)                     | The start page and service runtime inside every packed app.                 |
| [`packages/store`](../packages/store)                         | The store app on the TV: service, page, phone page, updater helper.         |
| [`packages/installer`](../packages/installer)                 | The installer for the first install, on a computer.                         |
| [`packages/installer-android`](../packages/installer-android) | The same installer as an Android app.                                       |
| [`packages/cli`](../packages/cli)                             | The `tizenshelf` command: `check`, `pack`, `dev`, `submit`.                 |
| [`packages/catalog-tools`](../packages/catalog-tools)         | Signs and checks the catalog: Sigstore, scans, rebuilds, the merge rule.    |
| [`packages/tizen-emulator`](../packages/tizen-emulator)       | Runs a Tizen TV app in Chromium at a TV's speed, for tests and the catalog. |

[Architecture](architecture.md) explains how the packages work together.

### The documentation

These pages are the Markdown files in `docs/`. To see them as on the
website while you write, run `npm run docs:dev` and open the address that it
shows. The page reloads when you save a file.

`npm run docs` builds the website's pages into `site/docs/` with
[Starlight](https://starlight.astro.build) and checks every link and anchor.
It fails on a broken link. CI runs it too. The sidebar is in
`site-docs/astro.config.mjs`: add a new page there, or the build fails.

The site has its own packages in `site-docs/`, so the store does not need
them. Both commands install them the first time. After a change to
`site-docs/package-lock.json`, run `npm ci --prefix site-docs` again.

## Contributing

Read [CONTRIBUTING.md](../CONTRIBUTING.md) for the
commit rules and the Node 4.4.3 rules, and the
[code of conduct](../CODE_OF_CONDUCT.md). Add a line to
[CHANGELOG.md](../CHANGELOG.md) for a change that people will notice. To
translate the store, read [Translating](TRANSLATING.md).

## Security

Report a vulnerability privately, in a
[security advisory](https://github.com/tizenshelf/tizenshelf/security/advisories/new).
Never report it in a public issue. [SECURITY.md](../SECURITY.md) has the
policy, and [Catalog and trust](trust.md#check-a-release-yourself) shows how
to check a release.
