import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { NOW } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { checkHealth, MIN_FREE_BYTES } = require("../build/service/health.js");

const DUID = "ABCDEF123456XYZ";
const goodIdentity = {
  validUntil: "2028-01-01T00:00:00.000Z",
  deviceIds: [DUID],
  signsApps: true,
  sharedCopyPresent: false,
  present: true,
  locked: false
};
const goodView = {
  entries: [],
  fetchedAt: "2026-12-01T10:00:00.000Z",
  expires: "2027-01-01T00:00:00Z",
  stale: false
};

function deps(overrides = {}) {
  return {
    sdbShell: async () => "0 getduid\n" + DUID + "\n",
    freeSpace: async () => MIN_FREE_BYTES * 3,
    identity: () => goodIdentity,
    catalog: { current: () => goodView },
    now: () => NOW,
    ...overrides
  };
}

const byId = (rows) => Object.fromEntries(rows.map((row) => [row.id, row]));

test("everything fine: six rows, all ok, in a fixed order", async () => {
  const rows = await checkHealth(deps());
  assert.deepEqual(
    rows.map((row) => row.id),
    ["developer-mode", "install-service", "free-space", "certificate", "catalog", "shared-copy"]
  );
  assert.ok(
    rows.every((row) => row.ok),
    JSON.stringify(rows)
  );
  assert.ok(rows.every((row) => row.fix === undefined));
  // the page words each row from its code; the English detail stays for the log
  assert.deepEqual(
    rows.map((row) => row.code),
    ["dev-on", "service-ok", "space-ok", "cert-valid", "catalog-ok", "shared-none"]
  );
});

test("developer mode and the install service come from one probe of the TV", async () => {
  const seen = [];
  await checkHealth(
    deps({
      sdbShell: async (command, options) => (seen.push([command, options.timeoutMs]), "x\n" + DUID)
    })
  );
  assert.deepEqual(seen, [["0 getduid", 3000]]);
  const off = byId(
    await checkHealth(
      deps({
        sdbShell: async () =>
          Promise.reject(Object.assign(new Error("no"), { code: "SDB_UNREACHABLE" }))
      })
    )
  );
  assert.equal(off["developer-mode"].ok, false);
  assert.match(off["developer-mode"].detail, /127\.0\.0\.1/);
  assert.equal(off["install-service"].ok, false);
  const slow = byId(
    await checkHealth(
      deps({
        sdbShell: async () =>
          Promise.reject(Object.assign(new Error("slow"), { code: "SDB_TIMEOUT" }))
      })
    )
  );
  assert.equal(slow["developer-mode"].ok, true);
  assert.equal(slow["install-service"].ok, false);
  // A TV that is only slow (it just started) answers the second, longer try: no false alarm,
  // which made the page tell the person to point Developer Mode back at the TV.
  const timeouts = [];
  const busy = byId(
    await checkHealth(
      deps({
        sdbShell: async (_command, options) => {
          timeouts.push(options.timeoutMs);
          if (timeouts.length === 1)
            throw Object.assign(new Error("slow"), { code: "SDB_TIMEOUT" });
          return "0 getduid\nABCDEF123456XYZ\n";
        }
      })
    )
  );
  assert.equal(busy["install-service"].ok, true);
  assert.deepEqual(timeouts, [3000, 15000]);
  const odd = byId(await checkHealth(deps({ sdbShell: async () => "error: no such command\n" })));
  assert.equal(odd["developer-mode"].ok, true);
  assert.equal(odd["install-service"].ok, false);
});

test("free space is a row of its own", async () => {
  const low = byId(await checkHealth(deps({ freeSpace: async () => 20 * 1024 * 1024 })));
  assert.equal(low["free-space"].ok, false);
  assert.match(low["free-space"].detail, /20 MB/);
  const exact = byId(await checkHealth(deps({ freeSpace: async () => MIN_FREE_BYTES })));
  assert.equal(exact["free-space"].ok, true);
  const unknown = byId(
    await checkHealth(deps({ freeSpace: async () => Promise.reject(new Error("x")) }))
  );
  assert.equal(unknown["free-space"].ok, false);
});

test("the certificate row says what is wrong and offers renewal", async () => {
  const row = async (change) =>
    byId(await checkHealth(deps({ identity: () => ({ ...goodIdentity, ...change }) }))).certificate;
  assert.equal((await row({})).ok, true);
  assert.match((await row({})).detail, /2028-01-01/);
  const none = await row({ present: false, validUntil: null, signsApps: false });
  assert.deepEqual([none.ok, none.fix], [false, "renew-certificate"]);
  const locked = await row({ locked: true, signsApps: false, validUntil: null });
  assert.deepEqual([locked.ok, locked.fix], [false, undefined]);
  assert.match(locked.detail, /PIN/);
  const expired = await row({ validUntil: "2026-11-30T00:00:00.000Z" });
  assert.deepEqual([expired.ok, expired.fix], [false, "renew-certificate"]);
  const soon = await row({ validUntil: "2026-12-10T00:00:00.000Z" });
  assert.deepEqual([soon.ok, soon.fix], [false, "renew-certificate"]);
  assert.match(soon.detail, /2026-12-10/);
  assert.deepEqual([soon.code, soon.args], ["cert-ends", { date: "2026-12-10" }]);
  const other = await row({ deviceIds: ["SOMEOTHERTV"] });
  assert.deepEqual([other.ok, other.fix], [false, "renew-certificate"]);
  assert.match(other.detail, /another TV/);
  // A certificate that names no device (or a TV that gave no id) is not judged on it.
  assert.equal((await row({ deviceIds: [] })).ok, true);
});

test("the catalog row follows the last good copy", async () => {
  const row = async (view) =>
    byId(await checkHealth(deps({ catalog: { current: () => view } }))).catalog;
  assert.equal((await row(goodView)).ok, true);
  const none = await row(null);
  assert.deepEqual([none.ok, none.fix], [false, "refresh-catalog"]);
  const stale = await row({ ...goodView, stale: true });
  assert.deepEqual([stale.ok, stale.fix], [false, "refresh-catalog"]);
  assert.match(stale.detail, /2026-12-01/);
});

test("a shared copy of the certificate is a warning, removable once the store has its own", async () => {
  const row = async (change) =>
    byId(await checkHealth(deps({ identity: () => ({ ...goodIdentity, ...change }) })))[
      "shared-copy"
    ];
  assert.equal((await row({ sharedCopyPresent: false })).ok, true);
  // Every app on the TV can read it and sign with it.
  const present = await row({ sharedCopyPresent: true });
  assert.deepEqual([present.ok, present.fix], [false, "remove-shared-copy"]);
  assert.match(present.detail, /Any app on this TV/);
  assert.match(present.detail, /TizenBrew Installer/);
  // Before the store took it, removing it would leave the store without a certificate.
  const untaken = await row({ sharedCopyPresent: true, present: false });
  assert.deepEqual([untaken.ok, untaken.fix], [false, undefined]);
});

test("rows the service saw itself are added after the six", async () => {
  const extra = [
    { id: "tampered", ok: false, detail: "Demo was reinstalled outside the store", fix: undefined },
    { id: "port", ok: false, detail: "Another app holds the store's port" },
    { id: "handoff", ok: false, detail: "The certificate handoff failed" }
  ];
  const rows = await checkHealth(deps({ extra: () => extra }));
  assert.deepEqual(
    rows.map((row) => row.id),
    [
      "developer-mode",
      "install-service",
      "free-space",
      "certificate",
      "catalog",
      "shared-copy",
      "tampered",
      "port",
      "handoff"
    ]
  );
  const shared = await checkHealth(
    deps({ identity: () => ({ ...goodIdentity, sharedCopyPresent: true }) })
  );
  assert.match(shared[5].detail, /TizenBrew Installer/);
});
