# Follow one flow: install an app

One install, from the **Install** button to the app on the TV. Each step
names one function and its file.

## What starts it

The person opens the page of an app in the store and selects **Install**. A
paired phone can also start an install. Then the flow starts at step 3.

## The steps

1. **The page asks.** `pressPrimary` in
   [app-view.tsx](../../packages/store/src/page/app-view.tsx) calls `install`
   in [page/api.ts](../../packages/store/src/page/api.ts): a POST to
   `/install` on `127.0.0.1:2790`, with the token and the catalog id.
2. **The service takes the request.** The request handler in `startApi` in
   [service/api.ts](../../packages/store/src/service/api.ts) checks the origin,
   the host and the token (`carriesToken`). `appRoute` reads the catalog id.
   A request without the token gets 403.
3. **The service queues the job.** `install` in `createActions` in
   [actions.ts](../../packages/store/src/service/actions.ts) checks that the
   catalog knows the app and that the app is not installed. `submit` in
   [jobs.ts](../../packages/store/src/service/jobs.ts) puts an install job in
   the queue. The queue gives the job to `install` in
   [installer.ts](../../packages/store/src/service/installer.ts).
4. **The checks before the download.** `checkInstall` in installer.ts needs a
   catalog that is not out of date. `signingIdentity` needs the certificate of
   the TV. `roomFor` needs free space on the TV. `signedByOther` asks the TV
   which key signed the copy that is there, if any.
5. **Download, verify, pack, sign.** `build` in installer.ts downloads the
   file that the catalog pins. `verifySha256` in
   [hash.ts](../../packages/core/src/hash.ts) compares it with the pinned
   hash. `packModule` in [packer.ts](../../packages/core/src/packer.ts) makes
   a widget with the runtime. Then `build` signs the widget with the
   certificate of the TV. For a native app, `buildNative` compares its manifest
   with the entry and signs it without a change. When the entry has several
   files, `forTv` in [catalog.ts](../../packages/core/src/catalog.ts) already
   chose the one for the Tizen version of this TV.
6. **Install on the TV.** `installSigned` in installer.ts stages the signed
   package, checks its hash again and sends `vd_appinstall` to the sdb daemon
   of the TV. `commit` writes the record of the app.
7. **The page shows the progress.** `jobChanged` in
   [controller.ts](../../packages/store/src/service/controller.ts) sends each
   step as a `queue` event on `/events`. `onEvent` in
   [state.ts](../../packages/store/src/page/state.ts) keeps the step, or the
   failure. The app page shows the step on its button (`stepWords` in
   [app-progress.tsx](../../packages/store/src/page/app-progress.tsx)).

## Where it can fail

The app page shows the failure under the buttons (`appWarning` in
app-view.tsx, words from `failText` in
[install-problem.tsx](../../packages/store/src/page/install-problem.tsx)).
The main button then tries again. The report button then reads **Report this
failure**: its QR code opens a new issue with the
[tv.yml](../../.github/ISSUE_TEMPLATE/tv.yml) form, filled in with the TV
model and software, the store version, the code, the step and the app
(`failureReportUrl` in
[report-failure.tsx](../../packages/store/src/page/report-failure.tsx)).

| Code                     | Step | Cause                                                                            |
| ------------------------ | ---- | -------------------------------------------------------------------------------- |
| `UNKNOWN_ENTRY`          | 3    | The catalog does not have the app.                                               |
| `CATALOG_EXPIRED`        | 4    | The catalog is out of date.                                                      |
| `CATALOG_LATE`           | 4    | The catalog site serves a late list.                                             |
| `NO_IDENTITY`            | 4    | The TV has no certificate yet.                                                   |
| `INSTALL_STAGING_FAILED` | 4, 6 | The TV has too little free space.                                                |
| `HASH_MISMATCH`          | 5    | The download is not the pinned file.                                             |
| `INSTALL_REFUSED_AUTHOR` | 4    | The app was installed with another key. The app page asks before it replaces it. |
| `SDB_UNREACHABLE`        | 6    | The TV refuses the store's connection.                                           |
