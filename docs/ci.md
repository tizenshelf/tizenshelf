# Continuous integration

The `main` ruleset requires four checks: `required` (from `ci`), `analyze` (from `codeql`),
`commitlint` (from `commits`) and `tv-pass` (from `release-pr`).

| Workflow            | What it checks                                                                                                                                                                | When                                                  | Locally                                                                           | When it is red                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `ci`                | format, lint, types, tests and coverage, TV Node floors, bench, smoothness, pictures, secrets                                                                                 | pull request, push to `main`, nightly                 | `npm test`, `npm run lint`, `npm run typecheck`                                   | The `required` summary names the job. The job's last step prints its command.                                                |
| `screens`           | every store screen state renders without layout faults (called by `ci`)                                                                                                       | with `ci`                                             | `npm run verify:screens -- --screens <name>` (needs tv-harness, see CONTRIBUTING) | The shard's log names the screen and the fault; its `screens-N` artifact has the pictures.                                   |
| `installer`         | the desktop and Android installers build and start; the desktop app's Linux and Windows packages start with `--self-check`, and its Rust tests (called by `ci` and `release`) | installer sources changed; a tag; by hand             | `npm run build && npm run build:installer`; for the desktop app, its README       | Build on the same system. Android needs JDK 21 and the Android SDK; the desktop app Rust and WebKitGTK 4.1.                  |
| `codeql`            | code scanning of the JavaScript and the workflows                                                                                                                             | pull request, push to `main`, weekly                  | none                                                                              | Security tab, Code scanning: fix the finding in the code.                                                                    |
| `commits`           | commit subjects; on a pull request the commit identities too                                                                                                                  | pull request, push to `main`                          | `npx commitlint --from origin/main`                                               | Reword the commit to `type(scope): lower case subject`, at most 60 characters.                                               |
| `release-pr`        | the release pull request; a release merges only after the TV pass                                                                                                             | push to `main`, pull request, after `ci`              | `node --test scripts/release.test.mjs`                                            | `tv-pass` stays in progress until the owner sets the label. Other jobs print the reason.                                     |
| `release`           | the published release, its sums, SBOM, provenance and virus scan                                                                                                              | a `v*` tag                                            | none                                                                              | The log names the step. Fix the cause on `main` and release a new version.                                                   |
| `release-catalog`   | nothing: it tells the catalog that a release was published, so its update bot proposes it at once                                                                             | after a green `release` of a `v*` tag                 | none                                                                              | It warns, never fails; the catalog's hourly run still finds the release.                                                     |
| `pages`             | the site builds and agrees with the signed catalog                                                                                                                            | push to `main` that changes the site, every six hours | `npm run docs`                                                                    | The log names the broken link or the file that differs. "Stand-ins": draw the product pictures (`docs/screens/product.mjs`). |
| `alarm`             | one "Automation status" issue for any failed unattended run, here or in tv-harness, and for a release that waits over a day                                                   | hourly                                                | `node --test scripts/alarm.test.mjs`                                              | The next hour's run reports it.                                                                                              |
| `rerun`             | runs a job again when an outside service or no runner failed it                                                                                                               | after a failed `ci` or `commits`                      | none                                                                              | Re-run the failed jobs of the original run by hand.                                                                          |
| `dependabot`        | turns on auto-merge for Dependabot; the ruleset still decides                                                                                                                 | Dependabot's pull requests                            | none                                                                              | Merge by hand once the checks pass.                                                                                          |
| `scorecard`         | the OpenSSF Scorecard                                                                                                                                                         | push to `main`, weekly                                | none                                                                              | The log names the step. A low score is in Code scanning, not a red run.                                                      |
| `sigstore-fixtures` | makes the signed test bundles the tests read                                                                                                                                  | by hand                                               | none                                                                              | Sigstore or cosign failed. Run it again later.                                                                               |

## What a pull request runs

`scripts/changes.sh` reads the changed files first.

- Text alone (Markdown, pictures under `docs/`, the site's pages): the
  `changes` job checks the formatting, builds the site with
  `npm run docs` and checks its links. `codeql` passes
  without an analysis. Scripts under `docs/` are code.
  So is `docs/troubleshooting.md`, because tests read its headings.
- Code: every job, but only the installers whose sources changed, the
  smoothness parts and the check of the start only for a change to the page or
  to what it is built or judged with, and only the screen renders whose inputs
  changed since they last passed.
- A push to `main` runs everything, unless a pull request's run of `ci` passed on
  exactly the same files. That run leaves an artifact with the name of its git
  tree, `passed-<tree>`, for 7 days, and `changes.sh` looks for the tree that was
  pushed. The summary of `required` then links the run that it relies on. A
  merge after `main` moved is another tree and runs everything. So do a
  release commit, a change to `.github/` or to what names a cache, and any
  answer that GitHub does not give. A pull request runs only the jobs that its
  files need, so the other jobs wait for the nightly run, which also refreshes
  the caches of Prettier and of the released stores.
- `check` fails when a test was skipped. A test without its browser skips and
  passes, so a missing Chromium would hide more than 50 of them.
- The desktop app's Rust is checked (`cargo fmt`, `clippy`, `cargo test`) in
  `desktop rust` in `installer.yml`, beside the jobs that make its packages.
  The desktop jobs keep the compiled Rust dependencies of `main` in the
  Actions cache. Only a push to `main` saves them; a tag builds from nothing.
- A pull request and a push to `main` link the Windows app with thin LTO,
  because the full LTO of `Cargo.toml` takes two minutes. A pull request does
  the same in `mac-dmg`. The nightly run and a release use the full LTO.
- The site's pictures (`site/assets/screens/`, `og.jpg`) are drawn again in
  `smooth starts`. A picture that differs from the screens is a
  notice, not a fault: the artifact `stale-pictures` has it as committed and
  as drawn. A pull request does not commit pictures. The release pull request
  (`release-pr`) draws them again and carries each one that changed, so the
  README and the site show what the release ships. To draw them locally:
  `node docs/screens/pictures.mjs` (it writes only the pictures that changed;
  `--check` writes nothing and exits 2 when one changed).
- `mac-dmg` in `installer.yml` makes the desktop app's two `.dmg` files on
  Linux, and a release publishes them. Zig links the program against Apple's
  macOS SDK, `rcodesign` signs it, and libdmg-hfsplus writes the `.dmg`.
  `packages/installer-desktop/scripts/mac-tools.sh` fetches the tools and
  checks each by its hash. It runs for a pull request that changes what it
  builds (`scripts/build-sea.mjs`, `installer.yml`, or the desktop app's
  `src-tauri/`, `scripts/build.mjs` and `scripts/mac-tools.sh`), every night
  and for every release. To run it locally: "The `.dmg` on Linux" in
  `packages/installer-desktop/README.md`.
- Nothing runs on a Mac. The job `linux-x64` builds the two Mac single files
  too, on every run that builds installers:
  `scripts/build-sea.mjs` puts the program into the official Node for the
  Mac, and `rcodesign` signs the file. Linux checks what it can read:

  | Check                                             | Single files | `mac-dmg` |
  | ------------------------------------------------- | ------------ | --------- |
  | the program is a Mach-O file for its processor    | yes          | yes       |
  | it has an ad hoc signature                        | yes          | yes       |
  | the `.dmg` holds the app, `Applications`, notices | -            | yes       |
  | the lowest macOS, the app's `Info.plist`          | -            | yes       |
  | the program starts (`--self-check`)               | no           | no        |

  No check starts a Mac file. A fault that only a Mac shows comes from users'
  reports.

- The release pull request runs what any other code change runs, also when it
  changes only the changelog. The full screen sweep (every language, text size
  and resolution) runs on the release commit after the merge. The bot tags that
  commit only when the sweep is green. The nightly run sweeps everything too.
- A pull request labelled `release` gets the full screen sweep from its next
  push.
- Live signing with Sigstore's public services (in `floors`) runs only when
  the signing code, the TV's Sigstore verifier, the trusted root or the cosign
  pin changed (`signing` in `scripts/changes.sh`). Every other run checks the
  same code on recorded bundles, so an outage at Sigstore does not make it
  red. The nightly run, a run by hand and the release commit always sign. The
  release signs `SHA256SUMS` for real too.

`bench` fails when a timing is over its budget in `scripts/bench-budgets.json`.
The sizes (page script, stylesheets, services) have no budget. The job prints
each size with its change against the last `bench` of `main`. A size is judged
by what it does to the timings and to smoothness, which keep their budgets.
The start has two numbers: `page.warmMs` ends when the first icons land and a
key works, `page.warmHomeMs` when all of Home stands (`cold` is the same with no
service running). Compare two builds by both.
To see which step of the start became slower, compare your build with another
checkout: `npm run verify:screens -- --starts 20 --against <checkout>`. It has
no limit.
The start of each screen has a limit in `verify-screens.mjs`. `smooth
starts` checks it against the start of release v0.10.1 on the same
machine, because the same page starts up to twice as fast on another one.
A screen over its limit is started six more times, and all nine starts count.

The nightly run of `ci` changes nothing. It builds every installer and
audits the development dependencies too, so a broken registry, runner or
download shows before a release needs it.

Dependabot opens one pull request a week for each of npm, the actions and the
desktop app's Rust crates, for releases that are at least a week old.

## How a maintainer merges

A pull request merges when the four required checks pass. `required` fails
when any job of `ci` failed or was cancelled, also a job inside `installers`
or `screens`. To wait for the checks
from a shell, watch the `ci` run of the pull request's last commit:

```sh
run=$(gh run list --workflow ci --commit <sha> --json databaseId --jq '.[0].databaseId')
gh run watch "$run" --exit-status && gh pr merge <number> --rebase
```

`gh pr checks --watch` is not enough: it ends before `required` exists (that
job starts last), and right after a push it reads the previous commit.

## How a release goes out

Nobody tags by hand. A bot keeps one pull request open, "chore(release):
vX.Y.Z", while `main` has changes that no release carries. It takes the
version from the commit types. It moves the "Unreleased" lines of the
changelog under that version.

1. A maintainer renews the root certificates that the store brings to the TV.
   Run `node packages/store/ca/renew.mjs` with the newest Node. If
   `packages/store/ca/roots.pem` changed, merge that to `main` first.
2. The owner installs the build of the release pull request on a real TV,
   checks it there, and sets the label `tv-pass`. The pull request cannot
   merge without it. A new commit on the pull request takes the label off.
3. A maintainer approves the pull request. It merges once every check passes.
4. `ci` runs again on the merged commit on `main`, with the full screen sweep
   (about 30 minutes). Only when it finishes green does the bot tag that
   commit. If the sweep finds a fault, fix it on `main`, run `ci` there by
   hand, and tag `main` with "Run workflow" on `release-pr`.
5. The tag starts `release`. It checks again that the tagged commit is on
   `main` and passed `ci`, then builds everything. It waits for a maintainer
   to approve the `release` environment before it signs and publishes.
   Before it publishes, ClamAV scans every file (`scripts/clamscan-dir.sh`).
   Its signatures are fetched then, on top of the copy the first run
   of `main` each day keeps (`clamav signatures` in `ci`). ClamAV's servers refuse a runner now
   and then; the kept copy counts only if it is under 48 hours old.

"Run workflow" on `release-pr` tags `main` without the pull request, but only
when `ci` passed on that exact commit. That commit is not a release commit, so
its run did not check every screen: start `ci` by hand on `main` first
("Run workflow"), and wait until it is green. A tag pushed by hand stops at the
same check. No tag is ever moved or deleted.
