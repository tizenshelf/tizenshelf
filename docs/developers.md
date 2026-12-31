# For developers

The `tizenshelf` command checks your app or TizenBrew module, runs it on your
TV and proposes it to the catalog. To work on TizenShelf itself, read
[CONTRIBUTING.md](../CONTRIBUTING.md).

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
tizenshelf dev .                                       # run your module on the TV
tizenshelf dev your-app.wgt                            # run your widget on the TV
tizenshelf preview apps/your-app.json                  # see your entry on the TV
tizenshelf submit npm/your-module --category video \
  --summary "What it does, in one line"                # a pull request to the catalog
```

Each command takes one target:

- a folder,
- a `.wgt` widget file, a `.tpk` native app or a `.tgz` npm tarball,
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
shows them as errors. The emulator run is not part of this command yet. For a
`.tpk`, the command says at once what the store would refuse. Only the catalog's
own checks read the machine code in it.

### `tizenshelf pack`

```text
tizenshelf pack <target> --out FILE [--id ID] [--sign tizenbrewInstallerConfig.json]
```

Makes a TV app file from a module or a widget, as the store does on the TV.
The file is unsigned. To sign it with your certificate, pass `--sign` with the
`tizenbrewInstallerConfig.json` file that TizenBrew Installer made.

### `tizenshelf dev`

```text
tizenshelf dev <folder or .wgt> [--tv ADDRESS] [--code CODE] [--id ID] [--port N] [--host IP]
```

Runs your app on your TV while you work on it, and prints what it logs.

1. On the TV, open TizenShelf. Turn on **Testing** in **Settings** >
   **For developers**, then open **Testing** > **From a computer**.
2. On your computer, run `tizenshelf dev .` in the module's folder. The
   command finds the TV in your network.
3. The TV asks if this computer may send apps. Compare the four characters on
   the TV with those in the command, then allow it. The TV remembers the
   computer for 30 days.
4. The app opens on the TV. Its name starts with "DEV".
5. Save a file. A module reloads. A `.wgt` file is installed again.

The command prints the lines of the app's console, its errors, and the keys
that you press. The TV shows the same lines. The command adds a small script
to the app for this: a Samsung TV gives the log of an app to nobody. An app
whose start page is on the internet runs, but its lines do not show.

The TV can fail to ask for the first file within 30 seconds. The command then
tells you which TCP port to open in your computer's firewall.

| Option         | Use it when                                                     |
| -------------- | --------------------------------------------------------------- |
| `--tv ADDRESS` | The command does not find the TV, or finds more than one        |
| `--code CODE`  | You want to type the TV's code and not answer its question      |
| `--id ID`      | The package gives no id                                         |
| `--port N`     | Your firewall lets only one port through                        |
| `--host IP`    | The TV sees your computer at another address than it has itself |

Limits:

- A folder must hold an app module (`packageType: app`).
- Development apps have their own package ids (`TsDev` and five more
  characters). The store never updates them.
- A development app can reach any host, and gets only privileges that are
  open to everybody.
- The TV and the computer must be in the same home network.

**DevTools.** The store can start a development app or a tried app with
Chrome's DevTools. Open the app's page in **Testing** and choose **DevTools**.
The page shows an address. In Chrome, open `chrome://inspect`, choose
**Configure** and add the address. Everyone in your network can use it, so the
store ends the app after one hour. A TV with Tizen 3.0 does
not end an app: there, close it with the remote or remove it.

### Try an app before the catalog has it

**An app that waits for a review.** On the TV, open **Testing**. It shows the
[list of waiting apps](https://github.com/tizenshelf/tizenshelf-catalog/blob/main/docs/waiting-list.md)
that the catalog publishes. Select an app, then **Try**.

**An entry file on your computer.** Use `tizenshelf preview`:

```text
tizenshelf preview <entry.json> [--tv ADDRESS] [--code CODE]
```

The command checks the entry as the catalog does, then sends it to the TV. The
TV opens its app page. The TV finds and asks as for `tizenshelf dev`. The entry
goes away when the TV restarts. An app that you tried stays.

Nobody approved these apps, and the catalog did not sign them. So:

- An app cannot be tried when ClamAV or VirusTotal found something in it, or
  when no scan has a result.
- The store never updates a tried app by itself.
- A tried app never replaces an app that you have.
  [The security model](security-model.md#apps-that-you-try-are-outside-the-catalog)
  has the rules.
- When the catalog approves the app, the tried app becomes the store's app and
  keeps its data. This happens only when the entry has the same source.

#### Try it without a TV

The [tv-harness](https://github.com/tizenshelf/tv-harness) runs the store on
your computer. Build the store (`npm run build`), then:

```sh
cd ../tv-harness
node bin/tv-harness.mjs run --app ../tizenshelf/packages/store/out/widget
```

1. Turn on **Testing** in **Settings** > **For developers**.
2. Open **Testing** and select an app.
3. Select **Try**. In the harness, the install stops at the certificate step,
   because the harness has no TV certificate.

### `tizenshelf submit`

```text
tizenshelf submit <npm/name|gh/owner/repo> [--asset FILE.wgt|FILE.tpk] [--id ID] [--summary TEXT]
  [--category NAME] [--description TEXT] [--icon URL] [--host NAME]... [--author NAME]
  [--min-tizen X.Y] [--catalog OWNER/REPO] [--dry-run]
```

Proposes your app to the catalog:

1. It finds the newest version on npm or GitHub. It makes the catalog entry,
   with the size and the hash of the package. The lowest Tizen version comes
   from `--min-tizen`, else from `required_version` in the package's
   `config.xml` or `api-version` in its `tizen-manifest.xml`, else it is 3.0. The output says which one it used.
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

## Native apps

A native app is a `.tpk` file: .NET, C, C++ or Flutter, with or without ARM
libraries. The store installs it as you built it, signed with the certificate
of the TV. The file must be in a GitHub release. Test it on a TV first: neither
`tizenshelf dev` nor the emulator runs a `.tpk`.

The catalog lists a native app only when GitHub shows that a workflow of the
app's own public repository built the file. The reason is that nobody can read
machine code in full, and the TV does not stop a native app from removing other
apps. Let the workflow that builds the app also upload the `.tpk` to the
release: [Native apps](https://github.com/tizenshelf/tizenshelf-catalog/blob/main/docs/review.md#native-apps).

The store refuses a `.tpk` that:

- asks for a privilege above the public level, or for one that the store has no
  words for,
- starts by itself (`on-boot`, `auto-restart`, prelaunch or preview metadata),
- has an `<app-control>`, which opens it in place of another app: the store
  takes these out of a `.wgt`, and it changes nothing in a `.tpk`,
- has a service, a watch app or a widget app, or more than one application,
- has code only for another processor than a TV's 32-bit ARM,
- uses a package id of Samsung or of the store,
- has another package, a link, or a path that leaves the package.

TVs from 2018 (Tizen 4.0) take a `.tpk`. Those of 2017 refuse every one, also
when its `api-version` is 3.0.

An app with a `<background-category>` keeps running after the person leaves it.
The store says so on its page.

The package id must stay the same in every version. Give each version a new
number in `tizen-manifest.xml`: the TV tells versions apart by it.

When one file does not run on every TV, put one file for each range of Tizen
versions in the same release. The entry's `artifact` is one of them, with
`minTizen` and `maxTizen`. The others stand in `files`:

```json
"minTizen": "6.0",
"maxTizen": "9.0",
"files": [
  {
    "asset": "quiz-tizen10.tpk",
    "artifact": { "url": "https://…", "sha256": "…", "size": 1234 },
    "minTizen": "10.0",
    "privileges": ["http://tizen.org/privilege/internet"],
    "effects": ["machine-code"]
  }
]
```

A TV installs the file for its Tizen version, and shows the privileges and the
effects of that file. Two files for one Tizen version are refused. The file
of the entry's own `artifact` is the one for the oldest TVs. All files have the
same package id. Without `maxTizen`, a file is also for every newer
Tizen version. A list has at most eight `files`.

`readTpkManifest` and `openTpk` in [tpk.ts](../packages/core/src/tpk.ts) are
the rules in full.

## Build from source

The `tizenshelf` command is not on npm yet. To build it, use Node 22 or
newer:

```sh
git clone https://github.com/tizenshelf/tizenshelf.git
cd tizenshelf
npm ci
npm run build
node packages/cli/dist/cli.js help
```

To build an installer, to run the tests or to see these pages as on the
website, read [CONTRIBUTING.md](../CONTRIBUTING.md#set-up).
[Architecture](architecture.md#packages) lists the packages.

## Contributing

[CONTRIBUTING.md](../CONTRIBUTING.md) has the set-up, the checks and the
rules for commits. To translate the store, read
[Translating](TRANSLATING.md).

## Security

Report a vulnerability privately, in a
[security advisory](https://github.com/tizenshelf/tizenshelf/security/advisories/new).
Never report it in a public issue. [SECURITY.md](../SECURITY.md) has the
policy, and [Catalog and trust](trust.md#check-a-release-yourself) shows how
to check a release.
