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
  present: true
};
const goodView = {
  entries: [],
  fetchedAt: "2026-12-01T10:00:00.000Z",
  expires: "2027-01-01T00:00:00Z",
  stale: false
};

const LIST = "app_tizen_id = TizenShelf.App\n";
const tvSays = (command) => (command === "0 vd_applist" ? LIST : "0 getduid\n" + DUID + "\n");

function deps(overrides = {}) {
  return {
    sdbShell: async (command) => tvSays(command),
    hasOwnAddress: async () => false,
    freeSpace: async () => MIN_FREE_BYTES * 3,
    identity: () => goodIdentity,
    catalog: { current: () => goodView, clockWrong: () => false },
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
  // the page words each row from its code: the service carries no sentences
  assert.ok(rows.every((row) => row.detail === undefined));
  assert.deepEqual(
    rows.map((row) => row.code),
    ["dev-on", "service-ok", "space-ok", "cert-valid", "catalog-ok", "shared-none"]
  );
});

test("developer mode and the install service come from what an install needs", async () => {
  const seen = [];
  await checkHealth(
    deps({
      sdbShell: async (command, options) => (
        seen.push([command, options.timeoutMs]),
        tvSays(command)
      )
    })
  );
  assert.deepEqual(seen, [
    ["0 getduid", 3000],
    ["0 vd_applist", 15000]
  ]);
  const off = byId(
    await checkHealth(
      deps({
        sdbShell: async () =>
          Promise.reject(Object.assign(new Error("no"), { code: "SDB_UNREACHABLE" }))
      })
    )
  );
  assert.equal(off["developer-mode"].ok, false);
  assert.equal(off["developer-mode"].code, "dev-off");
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
        sdbShell: async (command, options) => {
          timeouts.push(options.timeoutMs);
          if (timeouts.length === 1)
            throw Object.assign(new Error("slow"), { code: "SDB_TIMEOUT" });
          return tvSays(command);
        }
      })
    )
  );
  assert.equal(busy["install-service"].ok, true);
  assert.deepEqual(timeouts, [3000, 15000, 15000]);
  const odd = byId(await checkHealth(deps({ sdbShell: async () => "error: no such command\n" })));
  assert.equal(odd["developer-mode"].ok, true);
  assert.equal(odd["install-service"].ok, false);
});

test("a TV that gives its id and refuses its list of apps lets nothing install", async () => {
  // the owner's Tizen 9 TV, switched off and on after its Host PC IP changed
  const sdbShell = async (command) => {
    if (command === "0 getduid") return tvSays(command);
    throw Object.assign(new Error("closed"), { code: "SDB_CLOSED" });
  };
  const rows = byId(await checkHealth(deps({ sdbShell, hasOwnAddress: async () => true })));
  assert.equal(rows["install-service"].code, "needs-restart");
});

test("a TV with its own address that still refuses needs only the restart", async () => {
  const rows = async (code, own) =>
    byId(
      await checkHealth(
        deps({
          sdbShell: async () => Promise.reject(Object.assign(new Error("no"), { code })),
          hasOwnAddress: async () => own
        })
      )
    );
  for (const code of ["SDB_CLOSED", "SDB_UNREACHABLE"]) {
    const right = await rows(code, true);
    assert.equal(right["developer-mode"].ok, true);
    assert.equal(right["install-service"].ok, false);
    assert.equal(right["install-service"].code, "needs-restart");
    assert.notEqual((await rows(code, false))["install-service"].code, "needs-restart");
  }
  // Too slow is not refused.
  assert.equal((await rows("SDB_TIMEOUT", true))["install-service"].code, "no-answer");
});

test("the TV's own address and its name are read from its REST port", async (t) => {
  const http = await import("node:http");
  const { hasOwnAddress, tvName } = require("../build/service/tv-rest.js");
  let body = "";
  const server = http.createServer((_request, response) => response.end(body));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const says = (text) => {
    body = text;
    return hasOwnAddress("http://127.0.0.1:" + server.address().port);
  };
  const device = (developerMode, developerIP) =>
    JSON.stringify({ device: { developerMode, developerIP } });
  assert.equal(await says(device("1", "127.0.0.1")), true);
  assert.equal(await says(device("1", "1.0.0.127")), true);
  for (const text of [device("0", "127.0.0.1"), device("1", "192.0.2.18"), "{}", "null", "no"])
    assert.equal(await says(text), false, text);
  assert.equal(await hasOwnAddress("http://127.0.0.1:1"), false);
  body = JSON.stringify({ device: { name: "[TV] Samsung\u202e QN90C " + "x".repeat(99) } });
  const name = await tvName("http://127.0.0.1:" + server.address().port);
  assert.deepEqual([name.slice(0, 14), name.length], ["Samsung QN90C ", 40]);
  body = "{}";
  assert.equal(await tvName("http://127.0.0.1:" + server.address().port), "");
  assert.equal(await tvName("http://127.0.0.1:1"), "");
});

test("free space is a row of its own", async () => {
  const low = byId(await checkHealth(deps({ freeSpace: async () => 20 * 1024 * 1024 })));
  assert.equal(low["free-space"].ok, false);
  assert.deepEqual(low["free-space"].args, { mb: "20" });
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
  assert.deepEqual((await row({})).args, { date: "2028-01-01" });
  const none = await row({ present: false, validUntil: null, signsApps: false });
  assert.deepEqual([none.ok, none.fix], [false, "renew-certificate"]);
  const expired = await row({ validUntil: "2026-11-30T00:00:00.000Z" });
  assert.deepEqual([expired.ok, expired.fix], [false, "renew-certificate"]);
  const soon = await row({ validUntil: "2026-12-10T00:00:00.000Z" });
  assert.deepEqual([soon.ok, soon.fix], [false, "renew-certificate"]);
  assert.deepEqual([soon.code, soon.args], ["cert-ends", { date: "2026-12-10" }]);
  const other = await row({ deviceIds: ["SOMEOTHERTV"] });
  assert.deepEqual([other.ok, other.fix], [false, "renew-certificate"]);
  assert.equal(other.code, "cert-other");
  // A certificate that names no device (or a TV that gave no id) is not judged on it.
  assert.equal((await row({ deviceIds: [] })).ok, true);
});

test("the catalog row follows the last good copy", async () => {
  const row = async (view, clockWrong = false) =>
    byId(
      await checkHealth(deps({ catalog: { current: () => view, clockWrong: () => clockWrong } }))
    ).catalog;
  assert.equal((await row(goodView)).ok, true);
  const none = await row(null);
  assert.deepEqual([none.ok, none.fix], [false, "refresh-catalog"]);
  const stale = await row({ ...goodView, stale: true });
  assert.deepEqual([stale.ok, stale.fix], [false, "refresh-catalog"]);
  assert.deepEqual(stale.args, { date: "2026-12-01" });
  // the clock is the cause, whether there is a copy or not
  assert.equal((await row(null, true)).code, "clock-wrong");
  assert.equal((await row({ ...goodView, stale: true }, true)).code, "clock-wrong");
  // a clock two days back still reads the catalog, and is wrong all the same
  assert.equal((await row(goodView, true)).code, "clock-wrong");
});

test("a shared copy of the certificate is said, and is no problem", async () => {
  const row = async (change) =>
    byId(await checkHealth(deps({ identity: () => ({ ...goodIdentity, ...change }) })))[
      "shared-copy"
    ];
  for (const [sharedCopyPresent, code] of [
    [false, "shared-none"],
    [true, "shared"]
  ])
    assert.deepEqual(await row({ sharedCopyPresent }), { id: "shared-copy", ok: true, code });
});

test("rows the service saw itself are added after the six", async () => {
  const extra = [
    { id: "tampered", ok: false, code: "tampered", args: { apps: "Demo" } },
    { id: "port", ok: false, code: "port" },
    { id: "handoff", ok: false, code: "handoff", args: { why: "IDENTITY_NOT_OURS" } }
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
});
