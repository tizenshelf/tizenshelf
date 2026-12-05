# Contributing to TizenShelf

You do not need to write code to help. Translations, app proposals and
reports from your TV model are as welcome as pull requests.

By taking part, you agree to the [code of conduct](CODE_OF_CONDUCT.md).
Questions go where [SUPPORT.md](SUPPORT.md) says, and vulnerabilities are
reported privately, as [SECURITY.md](SECURITY.md) says.

## Ways to help without code

- **Translate the store.** Each language except English needs a review by a
  native speaker. Fix a string or review a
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
5. Run the checks of your change: `npm run gate`.

`npm ci` sets up a pre-push hook that runs the gate before every push.
[docs/architecture.md](docs/architecture.md) shows which package does what.

## Test without a TV

You do not need a Samsung TV for most changes.

- **Unit tests** run in Node: `npm test`.
- **The TV emulator** (`packages/tizen-emulator`) runs a Tizen app in
  Chromium at a TV's speed. The tests use it.
- **The screen check** renders each store screen with a fake store service,
  on tv-harness's Chromium: `npm run verify:screens`. It checks the layout,
  cut-off text and the D-pad focus, in every language, size and text size, and
  skips the renders that passed before on the same inputs. Pick screens with
  `-- --screens home`.
- **[tv-harness](https://github.com/tizenshelf/tv-harness)** runs a TV app on
  your laptop with the TV's APIs, remote keys and speed. Use it to try a
  change by hand.

A change to the install, the certificate or the debug bridge needs a real TV.
Say so in the pull request. A maintainer can test it on a TV.

## Make a pull request

1. Make a branch from `main`.
2. Make your change, with a test that fails without it.
3. Run `npm run gate` (see [The gate](#the-gate)).
4. Commit with [Conventional Commits](#commits).
5. Open the pull request and fill in the template.

CI then runs the full check:

- every test, with coverage floors of 90 % of lines and functions and 85 % of branches (a
  drop that size is lost tests, not a missed corner);
- the links of the documents;
- the Node 4.4.3 and Node 18 floors;
- the installers.

The `commits` check runs commitlint on each commit. A pull
request that changes only text skips the build, the tests and the
installers. A maintainer reviews each pull request.

To run the full check yourself, use `FULL=1 npm run check`.

### The gate

`npm run gate` runs, for the files your branch changed since `origin/main`,
each check that CI's `required` job and the `commits` check run on them:
Prettier, the documents, gitleaks on your commits, commitlint, the workflow
linters, the build and types, ESLint, the tests with coverage, the affected
screens, the fuzzers, the Node 18.18.2 and 4.4.3 floors, the Android
screenshots and the bench. `npm run gate -- --list` shows what it would run.

It is the one command to run after each change: the build only recompiles what changed, ESLint
and the tests cover only the touched packages, and screens render only for a page change. It
prints what it skipped (the bench's Chromium parts wait for `--bench`); CI runs the rest.

The screens it renders are those your change can reach, at both widths and
all three text sizes. On your machine they render in six languages: English,
the long pseudo-language, Arabic (right to left), Greek, Finnish and Catalan.
Those six break a layout first: they have the longest strings and words. A
language whose strings you changed renders too. CI renders every
language, so a pull request is never judged on fewer. To run CI's set
locally, use `npm run gate -- --all-languages`. A render whose inputs passed
before (the page and its style, the fixture, the language, the size and the
checker) is skipped. The verdicts live in `node_modules/.cache/tizenshelf`.
CI keeps its own in the Actions cache.

A few CI steps cannot run on your machine: the second reproducible build, the
Sigstore signing, the installers for other systems and CodeQL.
`scripts/gate.test.mjs` fails when a workflow gains a step the gate does not
know.

### What a good first pull request looks like

- It does one thing, for example one fixed string or one fixed bug.
- It has a test, or a screenshot for a screen change.
- Its description says what was wrong and how you checked the fix.
- It passes `npm run gate`.

### Commits

- Conventional Commits with a scope: `feat(core): ...`, `fix(store): ...`,
  `docs(repo): ...`, `ci(repo): ...`.
- The subject is lower case and imperative, at most 50 characters after the
  scope, with no comma: `fix(store): keep the label inside its row`. The
  why goes in the body. commitlint fails a header longer than 60.
- The body is plain prose, about 72 columns. It says what was missing, why,
  and what the change does not touch.
- One concern per commit. Each commit passes the checks alone.
- A change that people will notice gets a line under "Unreleased" in
  [CHANGELOG.md](CHANGELOG.md), in one of three lists: `### New`, `### Fixed`
  or `### Known problems`. The line starts with what a person sees, not with
  the code: "Home scrolls smoothly on older TVs". These lists are the release
  notes.
- A change to a parser of untrusted input (zip, tar, XML, catalog JSON) also
  runs `npm run fuzz`.

### Tests and comments

- A test name says one thing in at most 60 characters:
  `describe("update all")` with `it("queues the store last")`. Rename a
  longer name when you touch its file; there is no sweep.
- A comment states a reason the code cannot show. It does not retell what
  the code does. Delete a header that retells its file when you touch it.
- No notes that point at private plans or tracking: the `markers` check
  fails on them, and on the project's old name.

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

The catalog then scans the package and posts the result on the pull request.
A reviewer reads the result and the package, and approves the app.
[How an app gets into the catalog](docs/trust.md#how-an-app-gets-into-the-catalog)
lists what the scan checks. [For developers](docs/developers.md#tizenshelf-submit)
explains each command.

## Releases

Nobody tags by hand. A bot keeps one pull request open, "chore(release):
vX.Y.Z", while `main` has changes that no release carries. It takes the
version from the commit types. It moves the "Unreleased" lines of the
changelog under that version.

A release goes out in this order:

1. The owner installs the build of the release pull request on a real TV,
   checks it there, and sets the label `tv-pass` on the pull request. The
   pull request cannot merge without it. When new commits arrive on the
   pull request, the label comes off, and the owner checks the new build.
2. A maintainer approves the pull request, and it merges once every check
   passes.
3. The checks run again on the merged commit on `main`. Only when they
   finish green does the bot tag that commit. If they fail, nothing is
   tagged until a new run of the checks on that commit passes.
4. The tag starts the release workflow. It checks once more that the
   tagged commit is on `main` and passed the checks, then builds
   everything. It waits for a maintainer to approve the `release`
   environment before it signs and publishes.

"Run workflow" on the release-pr workflow tags `main` without the pull
request, but only when the checks passed on that exact commit. A tag
that someone pushes by hand stops at the same check. No tag is ever
moved or deleted.
