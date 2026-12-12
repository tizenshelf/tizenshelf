# Follow one flow: update the store

The store cannot replace its own package while it runs. A small helper app
(`TizenShlfU`) installs the update, then opens the new store.
Each step names one function and its file.

## What starts it

The signed catalog lists a newer version of the store (the entry
`tizenshelf`). The store shows a card that asks about the update (`createAsker`
in [ask.ts](../../packages/store/src/updater/ask.ts)). The person selects
**Update now**.

## The steps

1. **The update screen comes up.** `updateSelf` in
   [updater/index.ts](../../packages/store/src/updater/index.ts) shows the
   screen. `begin` asks the service for the update: a POST to `/update`.
2. **The service queues the job.** `appRoute` in
   [service/api.ts](../../packages/store/src/service/api.ts) calls `update` in
   [actions.ts](../../packages/store/src/service/actions.ts). The queue gives a
   job for the store itself to `createSelfUpdate` in
   [self-update.ts](../../packages/store/src/service/self-update.ts).
3. **Download, verify, sign.** `updateStore` in self-update.ts downloads the
   pinned file and checks its hash. `storeVersionIn` makes sure that it is
   the package of the store. The certificate of the TV signs it.
4. **Hand over to the helper.** `handOver` in self-update.ts stages the
   package and writes the plan (`newPlan`), signed with the author key.
   `packInstalled` packs and signs the store as it is installed now, the way
   back if the new version does not start. `createHelper` installs the helper
   app when it is missing. `launchHelper` starts the helper, and the TV stops
   the store.
5. **The page waits.** `follow` and `awaitHelper` in updater/index.ts show
   each step until the helper comes to the front.
6. **The helper installs.** `createUpdater` in
   [helper/service.ts](../../packages/store/src/helper/service.ts) reads the
   plan. `acceptPlan` checks the signature, the time and that the version is
   newer. The helper installs the package, writes its result and opens the
   store.
7. **The helper waits for the new store.** `awaitStart` in helper/service.ts
   waits until the new store's service deletes the result. If the result is
   still there after two minutes (`START_WAIT_MS`), the helper installs the
   previous store again and opens it, with the result `UPDATE_ROLLED_BACK`.
8. **The new store reads the result.** `collectResult` in self-update.ts
   accepts the result only for the plan that this store wrote
   (`ofPendingPlan`). `settleOwnVersion` in
   [own-version.ts](../../packages/store/src/service/own-version.ts) records
   the new version.
9. **The screen ends.** `resume` and `landWhenReady` in updater/index.ts say
   that the update is done, then the screen goes.

## Where it can fail

`failed` in updater/index.ts shows the failure with the words from
`failWords` in
[fail-words.ts](../../packages/store/src/updater/fail-words.ts). It offers
**Try again** and a way back to the store.

| Code                  | Step | Cause                                       |
| --------------------- | ---- | ------------------------------------------- |
| `CATALOG_EXPIRED`     | 3    | The catalog is out of date.                 |
| `CATALOG_LATE`        | 3    | The catalog site serves a late list.        |
| `HASH_MISMATCH`       | 3    | The download is not the pinned file.        |
| `SELF_UPDATE_INVALID` | 3    | The file is not a package of the store.     |
| `NO_IDENTITY`         | 3    | The TV has no certificate yet.              |
| `LAUNCH_FAILED`       | 4    | The TV did not start the helper.            |
| `LOST`                | 5    | The helper did not come up in 40 seconds.   |
| `PLAN_INVALID`        | 6    | The plan has a bad signature or it expired. |
| `UPDATE_ROLLED_BACK`  | 7    | The new store did not start in 2 minutes.   |
