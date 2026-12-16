# Continuous integration

Each workflow in `.github/workflows/`: what it checks, when it runs, the local
command that does the same, and what to do when it is red. The `main` ruleset
requires four checks: `required` (from `ci`), `analyze` (from `codeql`),
`commitlint` (from `commits`) and `tv-pass` (from `release-pr`).

| Workflow            | What it checks                                                                                                                                                              | When                                               | Locally                                                                           | When it is red                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `ci`                | format, lint, types, tests and coverage, TV Node floors, bench, smoothness, pictures, secrets                                                                               | pull request, push to `main`, nightly              | `npm test`, `npm run lint`, `npm run typecheck`                                   | The `required` summary names the job. The job's last step prints its command.                               |
| `screens`           | every store screen state renders without layout faults (called by `ci`)                                                                                                     | with `ci`                                          | `npm run verify:screens -- --screens <name>` (needs tv-harness, see CONTRIBUTING) | The shard's log names the screen and the fault; its `screens-N` artifact has the pictures.                  |
| `installer`         | the desktop and Android installers build and start; the desktop app's packages for each system start with `--self-check`, and its Rust tests (called by `ci` and `release`) | installer sources changed; a tag; by hand          | `npm run build && npm run build:installer`; for the desktop app, its README       | Build on the same system. Android needs JDK 21 and the Android SDK; the desktop app Rust and WebKitGTK 4.1. |
| `codeql`            | code scanning of the JavaScript and the workflows                                                                                                                           | pull request, push to `main`, weekly               | none                                                                              | Security tab, Code scanning: fix the finding in the code.                                                   |
| `commits`           | commit subjects and commit identities                                                                                                                                       | pull request, push to `main`                       | `npx commitlint --from origin/main`                                               | Reword the commit to `type(scope): lower case subject`, at most 60 characters.                              |
| `release-pr`        | the release pull request; a release merges only after the TV pass                                                                                                           | push to `main`, pull request, after `ci`           | `node --test scripts/release.test.mjs`                                            | `tv-pass` stays in progress until the owner sets the label. Other jobs print the reason.                    |
| `release`           | the published release, its sums, SBOM, provenance and virus scan                                                                                                            | a `v*` tag                                         | none                                                                              | The log names the step. Fix the cause on `main` and release a new version.                                  |
| `pages`             | the site builds and agrees with the signed catalog                                                                                                                          | push to `main` that changes the site, daily        | `npm run docs`                                                                    | The log names the broken link or the file that differs.                                                     |
| `alarm`             | one "Automation status" issue for any failed unattended run                                                                                                                 | hourly                                             | `node --test scripts/alarm.test.mjs`                                              | The next hour's run reports it.                                                                             |
| `rerun`             | runs a job again when an outside service or no runner failed it                                                                                                             | after a failed `ci` or `commits`; every 30 minutes | none                                                                              | Re-run the failed jobs of the original run by hand.                                                         |
| `dependabot`        | turns on auto-merge for Dependabot; the ruleset still decides                                                                                                               | Dependabot's pull requests                         | none                                                                              | Merge by hand once the checks pass.                                                                         |
| `scorecard`         | the OpenSSF Scorecard                                                                                                                                                       | push to `main`, weekly                             | none                                                                              | The log names the step. A low score is in Code scanning, not a red run.                                     |
| `sigstore-fixtures` | makes the signed test bundles the tests read                                                                                                                                | by hand                                            | none                                                                              | Sigstore or cosign failed. Run it again later.                                                              |

## What a pull request runs

`scripts/changes.sh` reads the changed files first.

- Text alone (Markdown, pictures under `docs/`, the site's pages): the
  `changes` job checks the formatting, builds the documents with
  `npm run docs` and checks the site's links. `codeql` passes
  without an analysis. Scripts under `docs/` are code.
- Code: every job, but only the installers whose sources changed, the
  smoothness parts only for a page change, and only the screen renders whose
  inputs changed since they last passed.
- The desktop app's Rust is checked (`cargo fmt`, `clippy`, `cargo test`) in
  `desktop rust` in `installer.yml`, beside the jobs that make its packages.
  The desktop jobs keep the compiled Rust dependencies of `main` in the
  Actions cache. Only a push to `main` saves them; a tag builds from nothing.
- One job needs a Mac: `mac` in `installer.yml`. It makes the desktop
  app's two `.dmg` files and starts the app from each. It also starts the
  Mac single files once with `--self-check`. It runs for a pull request that
  changes what it builds (`scripts/build-sea.mjs`, `installer.yml`, or the
  desktop app's `src-tauri/`, `scripts/build.mjs` and `scripts/mac-tools.sh`),
  every night and for every release. It does not run for a push to `main`.
- `mac-dmg` in `installer.yml` makes the same two `.dmg` files on Linux,
  where `mac` runs but not for a tag. Zig links the program against Apple's
  macOS SDK, `rcodesign` signs it, and libdmg-hfsplus writes the `.dmg`.
  `packages/installer-desktop/scripts/mac-tools.sh` fetches the tools and
  checks each by its hash. A release still takes the `.dmg` files of `mac`
  until a Mac has started the ones from Linux. To run it locally: "The `.dmg`
  on Linux" in `packages/installer-desktop/README.md`.
- Linux builds the two Mac single files, on every run that builds
  installers. `scripts/build-sea.mjs` puts the program into the official
  Node for the Mac, and `rcodesign` signs the file. Which check runs where:

  | Check                                            | Linux job (every run) | `mac` job              |
  | ------------------------------------------------ | --------------------- | ---------------------- |
  | the file is a Mach-O file for its processor      | yes                   | no                     |
  | the file has an ad hoc signature                 | yes                   | no                     |
  | the Intel file starts (`--self-check`)           | no                    | yes (Rosetta 2 on Arm) |
  | the Apple silicon file starts (`--self-check`)   | no                    | only on `macos-15`     |
  | the `.dmg` files build, the app starts from them | no                    | yes                    |

  An Intel Mac cannot start a file for Apple silicon. Thus the Apple silicon
  files start only when the `mac` job runs on `macos-15`.

  Each job checks the `.dmg` files it made:

  | Check                                                        | `mac-dmg` (Linux) | `mac` (a Mac) |
  | ------------------------------------------------------------ | ----------------- | ------------- |
  | the `.dmg` builds and holds the app, `Applications`, notices | yes               | yes           |
  | the program is Mach-O for its processor, lowest macOS        | yes               | no            |
  | the app has an ad hoc signature, its `Info.plist` reads      | yes               | no            |
  | the app starts from the `.dmg` (`--self-check`), picture     | no                | yes           |

- GitHub has two pools of Mac runners, Intel (`macos-15-intel`) and Apple
  silicon (`macos-15`). At times a pool gives no runner for hours. The `mac`
  job runs on the Intel pool. When it gets no runner, `other-mac` runs it on
  the Apple silicon pool, and `required` passes when that job passed. To run
  it on one pool by hand:
  `gh workflow run installer.yml --ref <branch> -f mac-runner=macos-15`.
- When no pool gives a runner, `rerun.yml` runs the job again once. If it
  gets no runner again, `required` lists it under "Not run" with the reason
  and a warning, and does not fail the pull request: a missing runner is no
  defect of the change. In the nightly run the same job fails `required`,
  and the "Automation status" issue reports it. For the nightly run and for
  a release, `rerun.yml` then runs the job again every 30 minutes, for 12
  hours after the run started. A release does not wait for its `mac` job:
  when no Mac came, it goes out without the `.dmg` files, and its Mac single
  files have not been started on a Mac. When the `mac` job passes later,
  `publish` runs again and adds the `.dmg` files to the release.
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

The nightly run of `ci` changes nothing. It builds every installer and
audits the development dependencies too, so a broken registry, runner or
download shows before a release needs it.

## How a maintainer merges

A pull request merges when the four required checks pass. `required` fails
when any job of `ci` failed or was cancelled, also a job inside `installers`
or `screens`. The exceptions are the `mac` job when it got no runner and
passed on the other Mac pool, and a job that got no runner on its re-run,
outside the nightly run: it is "not run", see above. To wait for the checks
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

1. The owner installs the build of the release pull request on a real TV,
   checks it there, and sets the label `tv-pass`. The pull request cannot
   merge without it. A new commit on the pull request takes the label off.
2. A maintainer approves the pull request. It merges once every check passes.
3. `ci` runs again on the merged commit on `main`. Only when it finishes
   green does the bot tag that commit.
4. The tag starts `release`. It checks again that the tagged commit is on
   `main` and passed `ci`, then builds everything. It waits for a maintainer
   to approve the `release` environment before it signs and publishes.

"Run workflow" on `release-pr` tags `main` without the pull request, but only
when `ci` passed on that exact commit. A tag pushed by hand stops at the same
check. No tag is ever moved or deleted.
