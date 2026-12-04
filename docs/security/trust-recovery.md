# Trust recovery

The store never accepts catalog metadata older than what it has seen. That
stops replays, but it also means one rogue signature can lock TVs out. A
timestamp signed with version 999,999 (within the caps the store applies)
makes every later real timestamp look like a rollback. Trust recovery is the
way out that does not need a new store build.

## Epochs

Each timestamp may carry an `epoch`, a whole number. A timestamp without one
is epoch 0. The store keeps the highest epoch it accepted with its versions.

- A timestamp of a **lower** epoch than the store has seen is a rollback.
- A timestamp of the **same** epoch follows the usual rules: its version and
  the targets version must not go down.
- A timestamp of a **higher** epoch starts the versions over, but only when
  the mirrors also serve `recovery/<epoch>.json` for that epoch.

## The recovery document

```json
{ "signed": { "_type": "recovery", "epoch": 1 }, "bundle": { ... } }
```

The bundle is a Sigstore signature over the canonical JSON of `signed`. The
store takes it only from the catalog's `recovery.yml` workflow on `main`
(`CATALOG_RECOVERY_SIGNERS`). `publish.yml` and `timestamp.yml` cannot sign
one, and `recovery.yml` cannot sign a timestamp or targets. So:

- a stolen or misused publish or timestamp workflow cannot reset what TVs
  have seen;
- a misused recovery workflow alone cannot publish a catalog: it can only
  let the real workflows start over.

The document has no expiry. It stays on the mirrors for good, so a TV that
was offline during the recovery, or whose trust state was reset by a store
update, still moves to the new epoch.

## What happens in an incident

1. Unset `CATALOG_LIVE` in the catalog repository, so nothing more is
   signed. Find out how the rogue signature was made (the Rekor monitor
   issue names the entry and the run).
2. Close the hole: rotate the App and its keys, remove the access that was
   used, and review recent commits to `main`.
3. Run `recovery.yml` with the next epoch. A reviewer must approve it in the
   `recovery` environment. It signs `recovery/<epoch>.json` and publishes it.
4. Set the epoch in the catalog and turn `CATALOG_LIVE` back on. The next
   timestamp is signed with the new epoch and starts at version 1.
5. TVs pick it up at their next refresh. A rogue timestamp of the old epoch
   is now a rollback everywhere.

## Status

- **Done (store):** the store and the catalog tools read epochs and verify
  recovery documents (`packages/core/src/tuf-verify.ts`, with tests).
- **Not done yet:** the catalog repository has no `recovery.yml` and no
  `recovery` environment. The environment needs a required reviewer and no
  branch other than `main`; the repository owner creates it. The workflow, and the
  catalog tools' support for writing an epoch into timestamps, follow once
  the environment exists.
- **Not covered:** a store update path that does not depend on the catalog.
  A store that cannot read any catalog still needs the installer.
