# Contributing to TizenShelf

Thank you for being here. TizenShelf is built in the open, and it gets better
with each person who helps. You do not need to write code to help. A
translation, a test on your TV or a clear bug report helps as much as a pull
request.

By taking part, you agree to the [code of conduct](CODE_OF_CONDUCT.md).

## Ways to help without code

- **Translate the store.** The store has 28 languages. Each language except
  English needs a review by a native speaker. Fix a string or review a
  language: [docs/TRANSLATING.md](docs/TRANSLATING.md).
- **Propose an app.** Add an app to the catalog. See
  [Propose an app to the catalog](#propose-an-app-to-the-catalog).
- **Report a bug.** Use the
  [bug form](https://github.com/tizenshelf/tizenshelf/issues/new/choose). Give
  the TV model, the Tizen version and the store version.
- **Test on your TV model.** TizenShelf is tested on a Tizen 9 TV. Tizen 3.0
  to 6.5 are not tested on real TVs yet. Install the store, try an install
  and an update, and tell us the result in an issue. A report that says "it
  works on my TV" helps too.
- **Improve the documents.** Each page in [docs/](docs) is Markdown. The
  [glossary](docs/glossary.md) lists the terms that the pages use.

## Find something to work on

We label issues for newcomers:

- [`good first issue`](https://github.com/tizenshelf/tizenshelf/labels/good%20first%20issue):
  small, clear tasks. Each one says which files to change.
- [`help wanted`](https://github.com/tizenshelf/tizenshelf/labels/help%20wanted):
  tasks where we want help, often a TV model or a language that we do not
  have.

Write a comment on the issue before you start, so that two people do not do
the same work.

## Set up for development

1. Install Node.js 22 or newer and [Volta](https://volta.sh). Volta fetches
   Node 4.4.3 for the legacy check.
2. Fork the repository and clone your fork.
3. Clone [tv-harness](https://github.com/tizenshelf/tv-harness) next to it, in
   the same parent folder. The screen check uses its browser.
4. Install the dependencies: `npm ci`.
5. Run the checks of your change: `npm run check:changed`.

To run the checks before every push, also run `npm run hooks:install`.
[docs/architecture.md](docs/architecture.md) shows which package does what.

## Test without a TV

You do not need a Samsung TV for most changes.

- **Unit tests** run in Node: `npm test`.
- **The TV emulator** (`packages/tizen-emulator`) runs a Tizen app in
  Chromium at a TV's speed. The tests use it.
- **The screen check** renders each store screen with a fake store service,
  on tv-harness's Chromium: `npm run verify:screens`. It checks the layout,
  cut-off text and the D-pad focus, in English, Italian and one right-to-left
  language. Pick screens with `-- --screens home`.
- **[tv-harness](https://github.com/tizenshelf/tv-harness)** runs a TV app on
  your laptop with the TV's APIs, remote keys and speed. Use it to try a
  change by hand.

A change to the install, the certificate or the debug bridge needs a real TV.
Say so in the pull request. A maintainer can test it on a TV.

## Make a pull request

1. Make a branch from `main`.
2. Make your change, with a test that fails without it.
3. Run `npm run check:changed`. It runs Prettier, ESLint, the build, the
   tests of each package that you touched, and coverage of the changed files.
4. Commit with [Conventional Commits](#commits).
5. Open the pull request and fill in the template.

CI then runs the full check:

- every test, with 100 % coverage of lines, branches and functions;
- the links of the documents;
- the Node 4.4.3 and Node 18 floors;
- the installers.

The `commits` check runs commitlint on each commit. A pull
request that changes only text skips the build, the tests and the
installers. A maintainer reviews each pull request.

To run the full check yourself, use `FULL=1 npm run check`.

### What a good first pull request looks like

- It does one thing, for example one fixed string or one fixed bug.
- It has a test, or a screenshot for a screen change.
- Its description says what was wrong and how you checked the fix.
- It passes `npm run check:changed`.

Small is good. We review small pull requests fast.

### Commits

- Conventional Commits with a scope: `feat(core): ...`, `fix(store): ...`,
  `docs(repo): ...`, `ci(repo): ...`.
- The subject is lower case and imperative: `fix(store): keep the label
inside its row`.
- The body is plain prose, about 72 columns. It says what was missing, why,
  and what the change does not touch.
- One concern per commit. Each commit passes the checks alone.
- A change that people will notice gets a line under "Unreleased" in
  [CHANGELOG.md](CHANGELOG.md).
- A change to a parser of untrusted input (zip, tar, XML, catalog JSON) also
  runs `npm run fuzz`.

### Code on the TV

The code that runs on the TV compiles to ES5. Its services must run on
Node 4.4.3. Compiled code must not use:

- `Buffer.from` or `Buffer.alloc` (use the helpers in `buffers.ts`);
- the WHATWG `URL` class;
- `crypto.generateKeyPairSync`;
- `Object.entries`, `Array.prototype.includes` or
  `String.prototype.padStart` at run time;
- any runtime dependency: `packages/core/package.json` has no
  `dependencies`.

In tests, LAN addresses use `192.0.2.x`. Fixtures are never named `*.wgt` or
`*.zip`.

## Propose an app to the catalog

The catalog lives in
[tizenshelf/tizenshelf-catalog](https://github.com/tizenshelf/tizenshelf-catalog).
Each app is one JSON file in its `apps/` folder.

1. Build the CLI: `npm run build`.
2. Check your app as the catalog does:
   `node packages/cli/dist/cli.js check gh/you/your-app`.
3. Open the pull request:
   `node packages/cli/dist/cli.js submit gh/you/your-app --category video`.
   Set `GITHUB_TOKEN` first.

The scan then checks each version:

- the pinned size and hash of the package;
- every file, for risky code: privileges, hosts, `eval`, remote scripts,
  `child_process`, the shared folder, the debug bridge, obfuscated code and
  native binaries;
- ClamAV, OSV-Scanner and YARA;
- an emulator run at four clock settings, for hosts that the entry does not
  declare;
- a rebuild from source, if the entry has a build recipe;
- the source on GitHub or npm, asked directly.

A reviewer then reads the review card and the package, and approves the app.
[For developers](docs/developers.md#tizenshelf-submit) explains each command.
[How it stays safe](docs/security-model.md) explains each check.

## Where to ask

- Questions about TizenShelf: the [FAQ](docs/troubleshooting.md#questions),
  then an [issue](https://github.com/tizenshelf/tizenshelf/issues). See
  [SUPPORT.md](SUPPORT.md).
- Questions about a change: ask in its issue or pull request.

## Report a vulnerability

Never report a vulnerability in a public issue. Report it privately in a
[security advisory](https://github.com/tizenshelf/tizenshelf/security/advisories/new).
[SECURITY.md](SECURITY.md) has the policy.

## Releases

Nobody tags by hand. A bot keeps one pull request open, "chore(release):
vX.Y.Z", while `main` has changes that no release carries. It takes the
version from the commit types. It moves the "Unreleased" lines of the
changelog under that version. A maintainer approves it, and the merge tags
the commit. The release workflow then builds everything. It waits for a
maintainer to approve the `release` environment before it signs and
publishes.
