# Continuous integration

Each workflow in `.github/workflows/`, what starts it, what it guards, and
whether the `main` ruleset requires it. The ruleset requires four checks:
`required`, `analyze`, `commitlint` and `tv-pass`.

| Workflow            | Starts on                                             | Guards                                                                                                                                 | Required              |
| ------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `ci`                | pull request, push to `main`, weekly through `canary` | format, lint, types, tests and coverage, bench budgets, smoothness budgets, screens, pictures, installers, reproducible build, secrets | yes: job `required`   |
| `screens`           | called by `ci`; the `release` label                   | every store screen state renders without layout faults                                                                                 | through `ci`          |
| `installer`         | called by `ci` and `release`; by hand                 | the desktop and Android installers build and start                                                                                     | through `ci`          |
| `codeql`            | pull request, push to `main`, weekly                  | code scanning of the JavaScript and the workflows                                                                                      | yes: job `analyze`    |
| `commits`           | pull request, push to `main`                          | commit subjects and commit identities                                                                                                  | yes: job `commitlint` |
| `release-pr`        | push to `main`, pull request, after `ci`              | the release pull request; a release merges only after the TV pass                                                                      | yes: job `tv-pass`    |
| `release`           | a `v*` tag                                            | the published release, its sums, SBOM and provenance                                                                                   | no                    |
| `pages`             | push to `main` that changes the site, daily           | the site builds and agrees with the signed catalog                                                                                     | no                    |
| `canary`            | weekly                                                | the whole of `ci` with nothing changed                                                                                                 | no                    |
| `audit`             | weekly                                                | advisories in every dependency                                                                                                         | no                    |
| `alarm`             | hourly                                                | one "Automation status" issue for any failed unattended run                                                                            | no                    |
| `rerun`             | after a failed `ci`, `commits` or `screens`           | runs a job again once when an outside service failed it                                                                                | no                    |
| `dependabot`        | Dependabot's pull requests                            | turns on auto-merge; the ruleset still decides                                                                                         | no                    |
| `scorecard`         | push to `main`, weekly                                | the OpenSSF Scorecard                                                                                                                  | no                    |
| `sigstore-fixtures` | by hand                                               | the signed test bundles the tests read                                                                                                 | no                    |

## What a pull request runs

The `changes` job of `ci` reads the changed files first.

- Text alone (Markdown, pictures under `docs/`, the site's pages; the list
  is `scripts/text-only.txt`): `changes` checks the formatting and the
  site's links itself. `codeql` passes without an analysis. Scripts under
  `docs/` are code.
- Code: everything in the table, but only the installers whose sources
  changed, and only the screen renders whose inputs changed since they last
  passed.

When `required` fails, the run's summary names the jobs that failed. Open
that job for its first error.
