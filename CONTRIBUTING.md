# Contributing to TizenShelf

You do not need to write code to help. Translations, app proposals and
reports from your TV model are as welcome as pull requests.

By taking part, you agree to the [code of conduct](CODE_OF_CONDUCT.md).
Questions go where [SUPPORT.md](SUPPORT.md) says. Report vulnerabilities
privately, as [SECURITY.md](SECURITY.md) says.

## Ways to help without code

- **Translate the store.** Fix a string or review a language:
  [docs/TRANSLATING.md](docs/TRANSLATING.md).
- **Propose an app.** See
  [For developers](docs/developers.md#tizenshelf-submit). To see your entry on
  a TV before the review, see
  [Try an app before the catalog has it](docs/developers.md#try-an-app-before-the-catalog-has-it).
- **Report a bug.** Use the
  [bug form](https://github.com/tizenshelf/tizenshelf/issues/new/choose).
- **Test on your TV model.** Install the store, try an install and an update,
  and tell us the result in an issue. Tizen 3.0 to 6.5 are not tested on real
  TVs yet.
- **Improve the documents.** Each page in [docs/](docs) is Markdown. To see
  a page as on the website while you write, run `npm run docs:dev`.

## Find something to work on

- [`good first issue`](https://github.com/tizenshelf/tizenshelf/labels/good%20first%20issue):
  small, clear tasks. Each one says which files to change.
- [`help wanted`](https://github.com/tizenshelf/tizenshelf/labels/help%20wanted):
  tasks where we want help.

Write a comment on the issue before you start, so that two people do not do
the same work.

## Set up

You need Node.js 22 or newer and git. Nothing else for most changes. The
Android installer needs Node.js 24, because Capacitor's command line asks for
it.

```sh
git clone https://github.com/<you>/tizenshelf.git
cd tizenshelf
npm ci
```

To make an installer from your copy:

```sh
npm run build
npm run build:installer           # one installer file for this system
npm run build:installer-android   # the Android installer (needs an Android SDK)
```

`npm run build:installer` writes
`packages/installer/out/tizenshelf-installer-<os>-<arch>` (with `.exe` on
Windows).

## The three commands

```sh
npm ci          # install the dependencies
npm test        # build, then run every test
npm run lint    # Prettier and ESLint
```

To run one test file, build first, then give the file to Node:

```sh
npm run build:test
node --test packages/store/test/page-i18n.test.mjs
```

A Prettier error names the file. Fix it with `npx prettier --write <file>`.

## Test without a TV

You do not need a Samsung TV for most changes.

- **Unit tests** run in Node: `npm test`.
- **The emulator tests** run a Tizen app in Chromium. Without Chromium they
  skip and say so. To run them, do `npx playwright-core install chromium`.
- **The screen check** renders each store screen and checks the layout, cut
  text and the focus. Do it when you change a screen. It needs
  [tv-harness](https://github.com/tizenshelf/tv-harness) next to this folder:

  ```sh
  cd ..
  git clone https://github.com/tizenshelf/tv-harness.git
  cd tv-harness && npm ci && npx playwright-core install chromium
  cd ../tizenshelf
  npm run verify:screens -- --screens home --locales en,ar --sizes 1920
  ```

  A render whose inputs passed before is skipped.

- **The start** of the store, against another checkout of this repository
  with its packages installed (`npm ci`). It prints when each step came in both
  builds:

  ```sh
  npm run verify:screens -- --starts 20 --against ../tizenshelf-main
  ```

  CI holds the start of each screen to a limit, beside release v0.10.1. To do
  the same here:

  ```sh
  git fetch origin tag v0.10.1
  git worktree add ../tizenshelf-pinned v0.10.1
  (cd ../tizenshelf-pinned && npm ci)
  npm run verify:screens -- --starts 3 --against ../tizenshelf-pinned --judge
  ```

The desktop installer is a native app with a small Rust part. To change it,
you need Rust and, on Linux, the WebKitGTK 4.1 development files:
[packages/installer-desktop/README.md](packages/installer-desktop/README.md)
tells how to build and test it.

A change to the install, the certificate or the debug bridge needs a real TV.
Say so in the pull request. A maintainer tests it on a TV.

CI also runs checks that you do not need to run: the TV's Node 4.4.3 and
18.18.2, the installers, Sigstore signing, the bench, CodeQL and the secret
scan. When one is red, its log prints the command that reproduces it.
[docs/ci.md](docs/ci.md) tells what each check does.

## Make a pull request

1. Make a branch from `main`.
2. Make your change, with a test that fails without it.
3. Run `npm test` and `npm run lint`.
4. Commit as [Commits](#commits) says.
5. Open the pull request and fill in the template.

A good first pull request does one thing, for example one fixed bug. Its
description says what was wrong and how you checked the fix.

### Commits

- Use Conventional Commits with a scope: `fix(store): keep the label inside its
row`. The scope is the package or the area: `core`, `store`, `docs`, `ci`.
- The first line is at most 60 characters, lower case and imperative.
- The body is plain prose. It says what was wrong and what the change does.
- One concern per commit. Each commit passes the checks alone.
- A change that people will notice gets a line under "Unreleased" in
  [CHANGELOG.md](CHANGELOG.md), in `### New`, `### Fixed` or
  `### Known problems`. Start with what a person sees: "Home scrolls smoothly
  on older TVs". These lines are the release notes.
- A change to a parser of untrusted input (zip, tar, XML, catalog JSON): also
  run `npm run fuzz`.

### Tests and comments

- A test name says one thing in at most 60 characters.
- A comment gives a reason that the code cannot show. It does not tell what
  the code does.

### Code on the TV

The code that runs on the TV compiles to ES5. Its services must run on
Node 4.4.3. Compiled code must not use:

- `Buffer.from` or `Buffer.alloc` (use the helpers in `buffers.ts`);
- the WHATWG `URL` class;
- `crypto.generateKeyPairSync`;
- `Object.entries`, `Array.prototype.includes` or
  `String.prototype.padStart` at run time;
- a runtime dependency: `packages/core/package.json` has no `dependencies`.

TypeScript is pinned to 5.9.x, because later versions drop `target: ES5`. CI
checks the Node 4.4.3 floor.

In tests, LAN addresses use `192.0.2.x`. Fixtures are never named `*.wgt` or
`*.zip`.

### Licences of other people's code

Each shipped file carries `THIRD-PARTY-NOTICES.txt`: the licences of the
packages, crates and Maven modules in it. The builds make it from the lock
files (`scripts/notices.mjs`, and `android-src/notices.gradle` of the Android
installer). When a build stops with "no licence text", read the licence of the
new dependency and add its text to `LICENSES/<SPDX name>.txt`.

### Documents

The pages in `docs/` are also the website's pages. To see them as on the
website while you write, run `npm run docs:dev` and open the address that it
shows. The page reloads when you save a file.

`npm run docs` builds the whole website into `site-docs/dist/` with
[Astro](https://astro.build) and checks every link and anchor. It fails on a
broken link. CI runs it too. Add a new document to [docs/index.md](docs/index.md),
or the build fails.

| Part of the website                         | Where                           |
| ------------------------------------------- | ------------------------------- |
| Home, Install, Apps, Safety, Page not found | `site-docs/src/pages/`          |
| The frame of the documents (Starlight)      | `site-docs/src/docs/`           |
| The apps, read from the signed catalog      | `site-docs/src/lib/catalog.mjs` |
| The two scenes of the home page             | `site-docs/src/lib/film.mjs`    |
| Files that go on the site as they are       | `site/`                         |
| Pictures of the store and the installer     | `node docs/screens/product.mjs` |

The site reads the catalog and the apps' pictures from the network when it is
built. An entry that it cannot use is left out, and the log names it.

The site has its own packages in `site-docs/`, so the store does not need
them. Both commands install them the first time. After a change to
`site-docs/package-lock.json`, run `npm ci --prefix site-docs` again.

### Words

Text for people, on a screen or in a document, follows these rules:

- Write short sentences: one fact in each, in the active voice and the
  present tense. Address the reader as "you".
- Use one word for one thing. [docs/glossary.md](docs/glossary.md) lists the
  words, and the words not to use.
- Say what the person does before you say why. Number the steps, and start
  each with the verb.
- Write a name on the TV in **bold**, as the store's `en.json` spells it.
- Leave out a sentence that nobody acts on, and a claim without its proof
  on the page or one link away.
- A page says in its first two lines who it is for and what it does. Keep it
  under about 1,500 words.

## Where the rest is

| You want to know                                       | Read                                         |
| ------------------------------------------------------ | -------------------------------------------- |
| Which package does what                                | [docs/architecture.md](docs/architecture.md) |
| What happens in an install or an update                | [docs/flows/](docs/flows/install-an-app.md)  |
| How a screen looks, moves and shows the focus          | [docs/design.md](docs/design.md)             |
| What each CI check does, and how a release goes out    | [docs/ci.md](docs/ci.md)                     |
| How the `tizenshelf` command checks and submits an app | [docs/developers.md](docs/developers.md)     |
| Every other page                                       | [docs/index.md](docs/index.md)               |
