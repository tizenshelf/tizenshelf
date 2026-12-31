# Follow one flow: the catalog check

Each app version goes through this check before a TV can install it. The
check runs in the CI of the
[catalog repository](https://github.com/tizenshelf/tizenshelf-catalog), with
the `tizenshelf-catalog` command of this repository (`main` in
[cli.ts](../../packages/catalog-tools/src/cli.ts)).

## What starts it

A pull request to the catalog adds or changes an entry: a file that pins one
version of an app. A person opens it, or the update bot opens it (`bumpEntry`
in [bump.ts](../../packages/catalog-tools/src/bump.ts)).

## The steps

1. **Fetch.** `fetchArtifactCommand` in cli.ts reads the entry with
   `validateEntry` in [catalog.ts](../../packages/core/src/catalog.ts). Then
   `downloadArtifact` and `unpackArtifact` in
   [artifact.ts](../../packages/catalog-tools/src/artifact.ts) download the
   pinned file, check its size and hash, and unpack it. For a native app,
   `openTpk` and `checkTpkEntry` in [tpk.ts](../../packages/core/src/tpk.ts)
   refuse what the store would refuse. An entry can list several files of such
   an app; each step from here on reads all of them.
2. **Pictures.** `checkMedia` in artifact.ts checks the icon, the
   screenshots and the art: size, hash, format and pixels.
3. **Rebuild.** `rebuild` in
   [rebuild.ts](../../packages/catalog-tools/src/rebuild.ts) builds the
   version again from its source tag, in a container without network. The
   result is `equal`, `different`, `none` or `error`.
4. **Run.** `dynamicRun` in
   [dynamic-run.ts](../../packages/catalog-tools/src/dynamic-run.ts) runs the
   package in the Tizen emulator (`launchTv` in
   [index.ts](../../packages/tizen-emulator/src/index.ts)) at four clock
   settings. It records each request to the network. A native app does not run
   there, and the report says so.
5. **Scan and ask.** `reviewCommand` in cli.ts scans the files
   (`scanPackage` in [scan.ts](../../packages/catalog-tools/src/scan.ts)). It
   asks GitHub and npm about the source (`liveResolver` in
   [resolve.ts](../../packages/catalog-tools/src/resolve.ts)). It reads the
   ClamAV, OSV and YARA results of the workflow. For a native app,
   `readMachineCode` in
   [machine-code.ts](../../packages/catalog-tools/src/machine-code.ts) lists what
   the compiled code asks of the TV, with `readelf`, `strings` and PowerShell. It
   also reads `--origin`, the workflow that the app comes from.
6. **Decide.** `decideMerge` in
   [merge-rule.ts](../../packages/catalog-tools/src/merge-rule.ts) applies
   each rule in order. Each rule that does not pass gives a reason. With no
   reason, the change can merge without a person.
7. **Report.** `renderCard` in
   [report.ts](../../packages/catalog-tools/src/report.ts) writes the report
   for the pull request: the decision and its reasons on top, and
   `renderReport`'s full text under "Details". The label is `auto-merge` or
   `needs-review`.
8. **Publish.** After the merge, `publish` in
   [metadata.ts](../../packages/catalog-tools/src/metadata.ts) writes new
   catalog metadata and signs it with Sigstore (`cosignSigner` in
   [signer.ts](../../packages/catalog-tools/src/signer.ts)). The store on
   each TV reads it with `createCatalogSync` in
   [catalog-sync.ts](../../packages/store/src/service/catalog-sync.ts).

## Where it can fail

When the fetch or the pictures fail, the check of that entry stops there.
The results of the other steps go into the review. In each case, the report
says what failed, and the change does not merge by itself. A maintainer reads
the report and decides.

| Step | What fails                         |
| ---- | ---------------------------------- |
| 1    | The download, its size or its hash |
| 3    | The rebuild is not equal           |
| 4    | The app does not load at a clock   |
| 5    | A scanner finds something          |
| 6    | A rule does not pass: its reason   |

[Catalog and trust](../trust.md) tells what the badges mean for a person.
