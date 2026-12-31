import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { entry } from "../../catalog-tools/test/helpers.mjs";
import { catalogSite, MIRRORS, moduleArtifact, NOW, tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const {
  createCatalogSync,
  createFetch,
  fetchLimits,
  outOfDate,
  entryVersion
} = require("../build/service/catalog-sync.js");
const { readCommunity } = require("../build/service/community.js");
const coreCatalog = require("@tizenshelf/core/dist/catalog");

const STAMPS = {
  everyone: { approvedBy: "auto", mergedAt: "2026-11-27T00:00:00Z" },
  early: { approvedBy: "auto", mergedAt: "2026-11-30T06:00:00Z" },
  fresh: { approvedBy: "auto", mergedAt: "2026-11-30T20:00:00Z" }
};

function sync(site, stateDir, extra = {}) {
  return createCatalogSync({
    mirrors: MIRRORS,
    fetch: site.fetch,
    stateDir,
    now: () => NOW,
    earlyGroup: () => false,
    root: site.root,
    ...extra
  });
}

test("a refresh keeps the signed entries that are rolled out to this tv", async () => {
  const site = await catalogSite({
    "alpha-app": {},
    "everyone-app": { stamp: STAMPS.everyone },
    "early-app": { stamp: STAMPS.early },
    "fresh-app": { stamp: STAMPS.fresh }
  });
  const stateDir = path.join(tempDir(), "catalog");
  const plain = await sync(site, stateDir).refresh();
  assert.deepEqual(
    plain.entries.map((entry) => entry.id),
    ["alpha-app", "everyone-app"]
  );
  assert.equal(plain.stale, false);
  assert.equal(plain.fetchedAt, NOW.toISOString());
  // the signed targets version, for About
  assert.equal(typeof plain.version, "number");
  const early = await sync(site, path.join(tempDir(), "catalog"), {
    earlyGroup: () => true
  }).refresh();
  assert.deepEqual(
    early.entries.map((entry) => entry.id),
    ["alpha-app", "early-app", "everyone-app"]
  );
});

test("the trusted state is saved, and a restart shows the saved catalog before any refresh", async () => {
  const site = await catalogSite({ "alpha-app": {} });
  const stateDir = path.join(tempDir(), "catalog");
  await sync(site, stateDir).refresh();
  const trust = JSON.parse(readFileSync(path.join(stateDir, "trust.json"), "utf8"));
  assert.equal(trust.timestampVersion, 1);
  assert.equal(trust.targetsVersion, 1);
  const again = sync({ ...site, fetch: () => Promise.reject(new Error("no network")) }, stateDir);
  assert.equal(again.current().entries[0].id, "alpha-app");
  assert.equal(again.entry("alpha-app").id, "alpha-app");
  assert.equal(again.entry("nothing"), null);
});

test("a failed refresh keeps the last good catalog, marked stale, and changes no saved state", async () => {
  const site = await catalogSite({ "alpha-app": {} });
  const stateDir = path.join(tempDir(), "catalog");
  await sync(site, stateDir).refresh();
  const before = readFileSync(path.join(stateDir, "trust.json"), "utf8");
  const viewBefore = readFileSync(path.join(stateDir, "view.json"), "utf8");
  const offline = sync({ ...site, fetch: () => Promise.reject(new Error("offline")) }, stateDir);
  assert.equal(offline.current().stale, false);
  const view = await offline.refresh();
  assert.equal(view.stale, true);
  assert.equal(view.entries[0].id, "alpha-app");
  assert.equal(offline.current().stale, true);
  assert.equal(readFileSync(path.join(stateDir, "trust.json"), "utf8"), before);
  assert.equal(readFileSync(path.join(stateDir, "view.json"), "utf8"), viewBefore);
});

test("a refresh with nothing saved rejects, and a broken mirror answer is not trusted", async () => {
  const site = await catalogSite({ "alpha-app": {} });
  const stateDir = path.join(tempDir(), "catalog");
  const nothing = sync({ ...site, fetch: () => Promise.reject(new Error("offline")) }, stateDir);
  assert.equal(nothing.current(), null);
  await assert.rejects(nothing.refresh(), /offline/);
  const tampered = sync(
    {
      ...site,
      fetch: async (url, max) => {
        const data = await site.fetch(url, max);
        return /targets\/.*alpha-app/.test(url) ? Buffer.from("{}") : data;
      }
    },
    stateDir
  );
  await assert.rejects(tampered.refresh(), (error) =>
    ["LENGTH_MISMATCH", "HASH_MISMATCH"].includes(error.code)
  );
});

test("revoked versions are hidden, whether the entry or the signed list says so", async () => {
  const site = await catalogSite(
    { "alpha-app": {}, "beta-app": {} },
    {
      revocations: {
        revoked: [
          { id: "alpha-app", versions: ["v0.9.0"], reason: "broken" },
          { id: "pulled-app", versions: ["v2.0.0"], reason: "malware" }
        ]
      }
    }
  );
  const stateDir = path.join(tempDir(), "catalog");
  const catalog = sync(site, stateDir);
  await catalog.refresh();
  const alpha = catalog.knownEntry("alpha-app");
  assert.equal(entryVersion(alpha), "v1.0.0");
  assert.equal(catalog.revoked(alpha, "v0.9.0"), true);
  assert.equal(catalog.revoked(alpha, "v1.0.0"), false);
  // An installed copy of a withdrawn version is named with its reason, so the person is told.
  assert.equal(catalog.withdrawn("alpha-app", "v0.9.0"), "broken");
  assert.equal(catalog.withdrawn("alpha-app", "v1.0.0"), null);
  assert.equal(catalog.withdrawn("gone-app", "v0.9.0"), null);
  // An app pulled from the catalog and revoked in the same signing is still named.
  assert.equal(catalog.withdrawn("pulled-app", "v2.0.0"), "malware");
  // The saved catalog gains a revocation of the offered version: the entry disappears.
  const view = JSON.parse(readFileSync(path.join(stateDir, "view.json"), "utf8"));
  view.revocations.revoked.push({ id: "beta-app", versions: ["v1.0.0"], reason: "worse" });
  writeFileSync(path.join(stateDir, "view.json"), JSON.stringify(view));
  const later = sync(site, stateDir);
  assert.deepEqual(
    later.current().entries.map((entry) => entry.id),
    ["alpha-app"]
  );
  assert.equal(later.entry("beta-app"), null);
  assert.equal(later.knownEntry("beta-app").id, "beta-app");
  // An entry that names its own revoked versions is hidden too.
  view.entries[0].revoked = { versions: ["v1.0.0"], reason: "pulled" };
  writeFileSync(path.join(stateDir, "view.json"), JSON.stringify(view));
  assert.deepEqual(sync(site, stateDir).current().entries, []);
  assert.equal(sync(site, stateDir).withdrawn("alpha-app", "v1.0.0"), "pulled");
});

test("two refreshes at once share one download", async () => {
  const site = await catalogSite({ "alpha-app": {} });
  const catalog = sync(site, path.join(tempDir(), "catalog"));
  const first = catalog.refresh();
  const second = catalog.refresh();
  assert.equal(first, second);
  await first;
  const counted = site.requests.filter((url) => url.endsWith("timestamp.json")).length;
  assert.equal(counted, 2); // one per mirror, not four
});

test("an artifact is checked against the entry's size and sha256", async () => {
  const data = Buffer.from("widget bytes");
  const listed = {
    id: "alpha-app",
    artifact: {
      url: "https://a.example/x.bin",
      sha256: core.hash.sha256Hex(data),
      size: data.length
    }
  };
  const give = (bytes) => ({
    mirrors: MIRRORS,
    fetch: async () => bytes,
    stateDir: path.join(tempDir(), "c"),
    now: () => NOW,
    earlyGroup: () => false
  });
  assert.deepEqual(await createCatalogSync(give(data)).artifact(listed), data);
  await assert.rejects(createCatalogSync(give(null)).artifact(listed), { code: "NOT_FOUND" });
  await assert.rejects(createCatalogSync(give(Buffer.concat([data, data]))).artifact(listed), {
    code: "LENGTH_MISMATCH"
  });
  const flipped = Buffer.from(data);
  flipped[0] ^= 1;
  await assert.rejects(createCatalogSync(give(flipped)).artifact(listed), {
    code: "HASH_MISMATCH"
  });
});

test("a refresh that reaches a late catalog says so; one that reaches nothing does not", async () => {
  const site = await catalogSite({ "alpha-app": {} });
  const stateDir = path.join(tempDir(), "catalog");
  await sync(site, stateDir).refresh();
  // Two days on, the catalog site still serves the same timestamp: it ran out a day ago.
  const later = { now: () => new Date(NOW.getTime() + 2.1 * 86400000) };
  const late = sync(site, stateDir, later);
  await late.refresh();
  assert.deepEqual([late.usable(), late.late()], [false, true]);
  const offline = sync(
    { ...site, fetch: () => Promise.reject(new Error("offline")) },
    stateDir,
    later
  );
  await offline.refresh();
  assert.deepEqual([offline.usable(), offline.late()], [false, false]);
});

test("a TV clock more than an hour off is named as the reason, from the site's own time", async () => {
  const site = await catalogSite({ "alpha-app": {} });
  const HOUR = 3600000;
  const code = (catalog) => outOfDate(catalog, "").code;
  /** The TV `off` hours from the site, whose answers say `headers`. */
  const tv = (off, headers = { date: NOW.toUTCString() }, stateDir) =>
    sync(
      {
        ...site,
        fetch: (url, max, onBytes, cancel, head) => (head?.told?.(headers), site.fetch(url))
      },
      stateDir ?? path.join(tempDir(), "catalog"),
      { now: () => new Date(NOW.getTime() + off * HOUR) }
    );
  // Ahead, the signed list has run out; far behind, it runs out too late to be true.
  for (const off of [72, -24 * 9]) {
    const wrong = tv(off);
    await assert.rejects(wrong.refresh(), { code: "CLOCK_WRONG" });
    assert.equal(code(wrong), "CLOCK_WRONG");
  }
  // With a saved list to show, a job still hears the reason.
  const stateDir = path.join(tempDir(), "catalog");
  await tv(0, undefined, stateDir).refresh();
  const later = tv(72, undefined, stateDir);
  await later.refresh();
  assert.deepEqual([later.usable(), code(later)], [false, "CLOCK_WRONG"]);
  // The clock is right: a list kept on the way tells its age, and an hour is no fault.
  const sent = (hoursAgo) => new Date(NOW.getTime() - hoursAgo * HOUR).toUTCString();
  for (const headers of [{ date: sent(0.9) }, { date: sent(5), age: "18000" }, {}]) {
    const right = tv(0, headers);
    await right.refresh();
    assert.equal(right.clockWrong(), false);
  }
  // Set back after that answer, and put right again: known at once, without another download.
  let off = 0;
  const moved = sync(
    {
      ...site,
      fetch: (url, max, onBytes, cancel, head) => (
        head?.told?.({ date: NOW.toUTCString() }),
        site.fetch(url)
      )
    },
    path.join(tempDir(), "catalog"),
    { now: () => new Date(NOW.getTime() + off * HOUR) }
  );
  await moved.refresh();
  const said = [-48, 0].map((hours) => ((off = hours), moved.clockWrong()));
  assert.deepEqual(said, [true, false]);
  // A clock off by months: no certificate is valid, so no answer comes to compare with.
  for (const message of ["certificate is not yet valid", "certificate has expired"]) {
    const years = sync(
      { ...site, fetch: () => Promise.reject(new Error(message)) },
      path.join(tempDir(), "catalog")
    );
    await assert.rejects(years.refresh(), { code: "CLOCK_WRONG" });
  }
});

test("an old catalog is browsable but not usable: installs need a refresh within two days, undo within one", async () => {
  const site = await catalogSite({ "alpha-app": {} });
  const stateDir = path.join(tempDir(), "catalog");
  const catalog = sync(site, stateDir);
  assert.equal(catalog.usable(), false);
  assert.equal(catalog.fresh(), false);
  await catalog.refresh();
  assert.equal(catalog.usable(), true);
  assert.equal(catalog.fresh(), true);
  const later = (days) =>
    sync(site, stateDir, { now: () => new Date(NOW.getTime() + days * 86400000) });
  assert.equal(later(0.5).fresh(), true);
  assert.equal(later(1.9).usable(), true);
  assert.equal(later(1.9).fresh(), false);
  // A blocked network must not keep a TV installing from a catalog that may have revoked since.
  const blocked = later(2.1);
  assert.equal(blocked.usable(), false);
  assert.equal(blocked.current().entries.length, 1);
  const expired = later(100);
  assert.equal(expired.usable(), false);
  assert.equal(expired.current().stale, true);
  assert.equal(expired.current().entries.length, 1);
  // A failed refresh is not fresh either.
  const offline = sync({ ...site, fetch: () => Promise.reject(new Error("offline")) }, stateDir);
  await offline.refresh();
  assert.equal(offline.fresh(), false);
});

test("trust saved under another bundled root is not carried into a build with a new one", async () => {
  const stateDir = path.join(tempDir(), "catalog");
  const first = await catalogSite({ "alpha-app": {} });
  await sync(first, stateDir).refresh();
  const second = await catalogSite({ "beta-app": {} });
  const view = await sync(second, stateDir).refresh();
  assert.deepEqual(
    view.entries.map((entry) => entry.id),
    ["beta-app"]
  );
  assert.equal(view.stale, false);
});

test("the saved state's digest covers only the Sigstore root and the signers, as before recovery", async () => {
  const site = await catalogSite({ "alpha-app": {} });
  const stateDir = path.join(tempDir(), "catalog");
  await sync(site, stateDir).refresh();
  const { CATALOG_SIGNERS } = require("@tizenshelf/core");
  const { createHash } = require("node:crypto");
  // What a store before trust recovery wrote: adding the recovery signers must not reset TVs.
  const digest = createHash("sha256")
    .update(JSON.stringify({ sigstore: site.root, signers: CATALOG_SIGNERS }))
    .digest("hex");
  assert.equal(
    JSON.parse(readFileSync(path.join(stateDir, "trust.json"), "utf8")).rootDigest,
    digest
  );
  assert.equal(
    JSON.parse(readFileSync(path.join(stateDir, "view.json"), "utf8")).rootDigest,
    digest
  );
});

test("a view saved under another root is dropped, not used until it expires", async () => {
  const stateDir = path.join(tempDir(), "catalog");
  const first = await catalogSite({ "alpha-app": {} });
  await sync(first, stateDir).refresh();
  const second = await catalogSite({ "beta-app": {} });
  const other = sync(second, stateDir);
  assert.equal(other.current(), null);
  assert.equal(other.usable(), false);
});

test("one target neither mirror serves keeps the last copy while its hash holds; a tampered one fails the refresh", async () => {
  const stateDir = path.join(tempDir(), "catalog");
  const site = await catalogSite({ "alpha-app": {}, "beta-app": {} });
  await sync(site, stateDir).refresh();
  const missing = sync(
    {
      ...site,
      fetch: async (url, max) => {
        if (/targets\/.*beta-app/.test(url))
          throw Object.assign(new Error("gone"), { code: "NOT_FOUND" });
        return site.fetch(url, max);
      }
    },
    stateDir
  );
  const view = await missing.refresh();
  assert.deepEqual(view.entries.map((entry) => entry.id).sort(), ["alpha-app", "beta-app"]);
  assert.equal(view.stale, false);
  // When the signed list names other bytes than the copy kept, the old copy is not mixed in:
  // that entry is left out, and the refresh goes on with the others.
  const viewFile = path.join(stateDir, "view.json");
  const kept = JSON.parse(readFileSync(viewFile, "utf8"));
  kept.hashes["beta-app.json"] = "0".repeat(64);
  writeFileSync(viewFile, JSON.stringify(kept));
  const gone = {
    ...site,
    fetch: async (url, max) => {
      if (/targets\/.*beta-app/.test(url))
        throw Object.assign(new Error("gone"), { code: "NOT_FOUND" });
      return site.fetch(url, max);
    }
  };
  const ids = (view) => view.entries.map((entry) => entry.id);
  const after = await sync(gone, stateDir).refresh();
  assert.deepEqual([ids(after), after.stale], [["alpha-app"], false]);
  // A view kept by a store that did not record hashes, or none at all: nothing to fall back to.
  delete kept.hashes;
  writeFileSync(viewFile, JSON.stringify(kept));
  assert.deepEqual(ids(await sync(gone, stateDir).refresh()), ["alpha-app"]);
  assert.deepEqual(ids(await sync(gone, path.join(tempDir(), "catalog")).refresh()), ["alpha-app"]);
});

test("a changed entry whose download failed fails the refresh: the app is not shown as gone", async () => {
  const stateDir = path.join(tempDir(), "catalog");
  const site = await catalogSite({ "alpha-app": {}, "beta-app": {} });
  const first = sync(site, stateDir);
  await first.refresh();
  // beta-app changes in the catalog, and the link drops while it downloads.
  const viewFile = path.join(stateDir, "view.json");
  const kept = JSON.parse(readFileSync(viewFile, "utf8"));
  kept.hashes["beta-app.json"] = "0".repeat(64);
  writeFileSync(viewFile, JSON.stringify(kept));
  const slow = sync(
    {
      ...site,
      fetch: async (url, max) => {
        if (/targets\/.*beta-app/.test(url))
          throw Object.assign(new Error("slow"), { code: "FETCH_TIMEOUT" });
        return site.fetch(url, max);
      }
    },
    stateDir
  );
  const view = await slow.refresh();
  // Before, beta-app left the saved catalog: "No longer in the catalog" for six hours.
  assert.deepEqual(view.entries.map((entry) => entry.id).sort(), ["alpha-app", "beta-app"]);
  assert.equal(view.stale, true);
  assert.equal(slow.knownEntry("beta-app").id, "beta-app");
});

test("a refresh fetches only the entries whose signed hash changed, at most three at a time", async () => {
  const ids = ["a-app", "b-app", "c-app", "d-app", "e-app"];
  const site = await catalogSite(Object.fromEntries(ids.map((id) => [id, {}])));
  const stateDir = path.join(tempDir(), "catalog");
  let open = 0;
  let most = 0;
  const slow = {
    ...site,
    fetch: async (url, max) => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, 5));
      open -= 1;
      return site.fetch(url, max);
    }
  };
  const targets = () => site.requests.filter((url) => /\/targets\//.test(url));
  await sync(slow, stateDir).refresh();
  assert.equal(targets().length, ids.length);
  assert.ok(most <= 3, "at most three at once, saw " + most);
  // nothing changed: the signed metadata only
  site.requests.length = 0;
  const same = await sync(site, stateDir).refresh();
  assert.deepEqual(targets(), []);
  assert.deepEqual(
    same.entries.map((entry) => entry.id),
    ids
  );
  // one entry changed: only that one is fetched
  const viewFile = path.join(stateDir, "view.json");
  const kept = JSON.parse(readFileSync(viewFile, "utf8"));
  kept.hashes["c-app.json"] = "0".repeat(64);
  writeFileSync(viewFile, JSON.stringify(kept));
  site.requests.length = 0;
  const one = await sync(site, stateDir).refresh();
  assert.equal(targets().length, 1);
  assert.match(targets()[0], /c-app\.json$/);
  assert.deepEqual(
    one.entries.map((entry) => entry.id),
    ids
  );
});

test("entries saved by another store version are read again once, then kept", async () => {
  const site = await catalogSite({ "a-app": {}, "b-app": {} });
  const stateDir = path.join(tempDir(), "catalog");
  const targets = () => site.requests.filter((url) => /\/targets\//.test(url));
  await sync(site, stateDir, { version: "0.6.0" }).refresh();
  site.requests.length = 0;
  await sync(site, stateDir, { version: "0.7.0" }).refresh();
  assert.equal(targets().length, 2, "an update may read fields the old store dropped");
  site.requests.length = 0;
  await sync(site, stateDir, { version: "0.7.0" }).refresh();
  assert.deepEqual(targets(), []);
});

test("an entry this store cannot read, or one signed under another app's name, hides only itself", async () => {
  const site = await catalogSite({ "alpha-app": {}, "beta-app": {}, "gamma-app": {} });
  const real = coreCatalog.validateEntry;
  // A newer catalog may carry fields this store does not know: its own check refuses them.
  coreCatalog.validateEntry = (value) => {
    if (value.id === "beta-app") throw new Error("unknown field");
    if (value.id === "gamma-app") return { ...real(value), id: "alpha-app" };
    return real(value);
  };
  let view;
  try {
    view = await sync(site, path.join(tempDir(), "catalog")).refresh();
  } finally {
    coreCatalog.validateEntry = real;
  }
  assert.deepEqual(
    view.entries.map((entry) => entry.id),
    ["alpha-app"]
  );
});

test("a community list neither mirror serves is an empty list, not a failed refresh", async () => {
  const { entry } = moduleArtifact("comm-app", "1.0.0");
  const row = {
    id: "comm-app",
    name: "Comm",
    summary: "From the community.",
    source: entry.source,
    artifact: entry.artifact,
    scan: { privileges: [], hosts: [], findings: 0, rules: [] },
    scannedAt: "2026-12-01T03:00:00Z"
  };
  const site = await catalogSite(
    { "alpha-app": {} },
    { community: { version: 1, generatedAt: "2026-12-01T03:00:00Z", entries: [row] } }
  );
  const fetch = async (url, max) => (/community\.json$/.test(url) ? null : site.fetch(url, max));
  const view = await sync({ ...site, fetch }, path.join(tempDir(), "catalog")).refresh();
  assert.deepEqual(view.community, []);
  assert.equal(view.stale, false);
});

test("a revoked community version is neither listed nor installable", async () => {
  const { entry } = moduleArtifact("comm-app", "1.0.0");
  const row = {
    id: "comm-app",
    name: "Comm",
    summary: "From the community.",
    source: entry.source,
    artifact: entry.artifact,
    scan: { privileges: [], hosts: [], findings: 0, rules: [] },
    scannedAt: "2026-12-01T03:00:00Z"
  };
  const community = { version: 1, generatedAt: "2026-12-01T03:00:00Z", entries: [row] };
  const listed = sync(
    await catalogSite({ "alpha-app": {} }, { community }),
    path.join(tempDir(), "c")
  );
  assert.equal((await listed.refresh()).community.length, 1);
  assert.equal(listed.installable("comm-app", true).id, "comm-app");
  const version = entryVersion(row);
  const revocations = { revoked: [{ id: "comm-app", versions: [version], reason: "bad" }] };
  const site = await catalogSite({ "alpha-app": {} }, { community, revocations });
  const catalog = sync(site, path.join(tempDir(), "catalog"));
  assert.deepEqual((await catalog.refresh()).community, []);
  assert.equal(catalog.installable("comm-app", true), null);
  assert.equal(catalog.withdrawn("comm-app", version), "bad");
});

test("a view saved by a store without community rows shows none, and nothing is revoked before any catalog", async () => {
  const site = await catalogSite({ "alpha-app": {}, "fresh-app": { stamp: STAMPS.fresh } });
  const stateDir = path.join(tempDir(), "catalog");
  const empty = sync(site, stateDir);
  assert.equal(empty.revoked({ id: "alpha-app" }, "1.0.0"), false);
  assert.equal(empty.withdrawn("alpha-app", "1.0.0"), null);
  assert.equal(empty.installable("alpha-app", true), null);
  await empty.refresh();
  const file = path.join(stateDir, "view.json");
  const { community, ...older } = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(community, []);
  writeFileSync(file, JSON.stringify(older));
  const again = sync(site, stateDir);
  assert.deepEqual(again.current().community, []);
  assert.equal(again.installable("comm-app", true), null);
  assert.equal(again.withdrawn("comm-app", "1.0.0"), null);
  assert.equal(again.installable("alpha-app", false).id, "alpha-app");
  // Listed but not rolled out to this TV yet: not installable.
  assert.equal(again.installable("fresh-app", false), null);
});

test("the store's fetch reads a mirror over the network up to the limit it is given", async () => {
  const server = http.createServer((request, response) =>
    response.end(request.url === "/big" ? "x".repeat(100) : "hello")
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const fetch = createFetch();
    const seen = [];
    assert.equal((await fetch(base + "/small", 50, (n) => seen.push(n))).toString(), "hello");
    assert.deepEqual(seen, [5]);
    const told = (headers) => seen.push(Date.parse(headers.date));
    await fetch(base + "/small", 50, undefined, undefined, { told });
    assert.ok(Math.abs(seen[1] - Date.now()) < 60000, "the server's time is told");
    await assert.rejects(fetch(base + "/big", 50));
  } finally {
    server.close();
  }
});

test("a large package has time to arrive over a slow link; a silent server is still cut off", () => {
  // 50 MB at 1 MB/s takes 50 s: a single 20 s deadline failed it every time.
  const big = fetchLimits(50 * 1024 * 1024);
  assert.ok(big.timeoutMs >= 50 * 1000 * 4, "time for 50 MB at a quarter of 1 MB/s");
  assert.equal(big.idleMs, 20000);
  // Small metadata keeps a short ceiling.
  assert.ok(fetchLimits(64 * 1024).timeoutMs <= 65000);
  // A trickle is cut off within a minute; a 1 Mbit/s link (128 KB/s) is far above the least speed.
  assert.deepEqual([big.minBytesPerSecond, big.rateWindowMs], [8 * 1024, 60000]);
  assert.ok(big.minBytesPerSecond * 8 <= 128 * 1024);
});

test("community rows: only version 1 lists, damaged rows dropped, the scan's odd fields read as nothing", () => {
  const { entry } = moduleArtifact("comm-app", "1.0.0");
  const row = {
    id: "comm-app",
    name: "Comm",
    summary: "From the community.",
    source: entry.source,
    artifact: entry.artifact,
    scannedAt: "2026-12-01T03:00:00Z"
  };
  const list = (entries, version = 1) => Buffer.from(JSON.stringify({ version, entries }));
  assert.deepEqual(readCommunity(list([row], 2)), []);
  assert.deepEqual(readCommunity(Buffer.from(JSON.stringify({ version: 1, entries: {} }))), []);
  const rows = readCommunity(
    list([
      row,
      {
        ...row,
        id: "odd-app",
        scan: { privileges: "all", hosts: [7, "a.example"], findings: "3" }
      },
      { ...row, id: "bad-app", source: { type: "nope" } }
    ])
  );
  assert.deepEqual(
    rows.map((item) => [item.id, item.badge, item.scan]),
    [
      ["comm-app", "community", { privileges: [], hosts: [], findings: 0, rules: [] }],
      ["odd-app", "community", { privileges: [], hosts: ["a.example"], findings: 0, rules: [] }]
    ]
  );
});

test("a real clock set back does not keep an old catalog fresh for installs and undo", async () => {
  const site = await catalogSite({ "alpha-app": {} });
  const stateDir = path.join(tempDir(), "catalog");
  const real = NOW.getTime();
  let store = NOW.getTime();
  const catalog = sync(site, stateDir, {
    now: () => new Date(real),
    storeNow: () => new Date(store)
  });
  await catalog.refresh();
  assert.deepEqual([catalog.usable(), catalog.fresh()], [true, true]);
  // Three days on, with the real clock set back to the time of that refresh: the revocations
  // of those three days are missing, and the store's time knows it.
  store += 3 * 24 * 3600 * 1000;
  assert.deepEqual([catalog.usable(), catalog.fresh()], [false, false]);
  // A copy stamped ahead of the store's time (a time since healed) is not taken as fresh either.
  store = NOW.getTime() - 2 * 3600 * 1000;
  assert.deepEqual([catalog.usable(), catalog.fresh()], [false, false]);
});

test("a real clock set back hides no app that this tv already had", async () => {
  const site = await catalogSite({ "alpha-app": {}, "everyone-app": { stamp: STAMPS.everyone } });
  let real = NOW;
  const catalog = sync(site, path.join(tempDir(), "catalog"), {
    now: () => real,
    storeNow: () => NOW
  });
  await catalog.refresh();
  real = new Date("2026-11-29T00:00:00Z");
  assert.deepEqual(
    catalog.current().entries.map((entry) => entry.id),
    ["alpha-app", "everyone-app"]
  );
  assert.ok(catalog.entry("everyone-app"));
});

test("the store remembers an app that left the catalog while it is on the tv", async () => {
  const site = await catalogSite({ "alpha-app": {} });
  const stateDir = path.join(tempDir(), "catalog");
  await sync(site, stateDir).refresh();
  // as an earlier refresh saved it, when the catalog still had two more
  const file = path.join(stateDir, "view.json");
  const view = JSON.parse(readFileSync(file, "utf8"));
  view.entries.push(entry("gone-app", { name: "Gone" }), entry("other-app", { name: "Other" }));
  writeFileSync(file, JSON.stringify(view));
  let onTv = ["gone-app"];
  const catalog = sync(site, stateDir, { onTv: (id) => onTv.includes(id) });
  await catalog.refresh();
  assert.equal(catalog.listed("gone-app"), null);
  assert.equal(catalog.remembered("gone-app").name, "Gone");
  assert.equal(catalog.remembered("other-app"), null);
  assert.equal(catalog.remembered("alpha-app").id, "alpha-app");
  // over a second refresh and a restart too, until the app is removed
  await catalog.refresh();
  const restarted = sync(site, stateDir, { onTv: (id) => onTv.includes(id) });
  assert.equal(restarted.remembered("gone-app").name, "Gone");
  onTv = [];
  await restarted.refresh();
  assert.equal(restarted.remembered("gone-app"), null);
});

test("an auto-merged update stays staged: the app keeps its listed version until the new one reaches this tv", async () => {
  const source = (tag) => ({
    type: "github-release",
    repo: "example/staged-app",
    ownerId: 1234,
    tag: tag,
    asset: "staged-app.wgt"
  });
  const site = await catalogSite({
    "staged-app": {
      source: source("v2.0.0"),
      stamp: {
        ...STAMPS.early,
        settled: {
          entry: entry("staged-app", { source: source("v1.0.0") }),
          rollout: { approvedBy: "human", mergedAt: "2026-11-01T00:00:00Z" }
        }
      }
    }
  });
  const versions = (view) => view.entries.map((e) => e.id + " " + entryVersion(e));
  const plain = sync(site, path.join(tempDir(), "catalog"));
  // the listed version, not the app hidden for three days
  assert.deepEqual(versions(await plain.refresh()), ["staged-app v1.0.0"]);
  assert.equal(entryVersion(plain.entry("staged-app")), "v1.0.0");
  assert.equal(plain.entry("staged-app").staged, undefined);
  // the early group has the update a day after its merge, everyone three days after
  const early = sync(site, path.join(tempDir(), "catalog"), { earlyGroup: () => true });
  assert.deepEqual(versions(await early.refresh()), ["staged-app v2.0.0"]);
  assert.equal(entryVersion(early.knownEntry("staged-app")), "v2.0.0");
  let clock = NOW;
  const laterDir = path.join(tempDir(), "catalog");
  const later = sync(site, laterDir, { now: () => clock });
  await later.refresh();
  // a second refresh keeps the saved entry as signed, its staged version with it
  await sync(site, laterDir, { now: () => clock }).refresh();
  clock = new Date("2026-12-03T06:00:00Z");
  assert.deepEqual(versions(later.current()), ["staged-app v2.0.0"]);
  assert.deepEqual(versions(sync(site, laterDir, { now: () => clock }).current()), [
    "staged-app v2.0.0"
  ]);
});

test("a native app with several files is the one for this tv, also after its software update", async () => {
  const file = (n) => ({
    url: `https://example.invalid/${n}.tpk`,
    sha256: String(n).repeat(64),
    size: n
  });
  const site = await catalogSite({
    "quiz-app": {
      kind: "tpk",
      package: "org.example.quiz",
      source: { ...entry("quiz-app").source, asset: "1.tpk" },
      artifact: file(1),
      privileges: ["http://tizen.org/privilege/internet"],
      hosts: ["*"],
      minTizen: "6.0",
      maxTizen: "9.0",
      files: [
        {
          asset: "2.tpk",
          artifact: file(2),
          minTizen: "10.0",
          maxTizen: "10.0",
          privileges: [],
          effects: ["machine-code"]
        }
      ]
    }
  });
  let tizen = "9.0";
  const catalog = sync(site, path.join(tempDir(), "catalog"), { platformVersion: () => tizen });
  await catalog.refresh();
  const seen = () => {
    const one = catalog.installable("quiz-app");
    assert.deepEqual(catalog.current().entries, [one]);
    return [one.source.asset, one.artifact.size, one.hosts, one.effects, catalog.refuses(one)];
  };
  assert.deepEqual(seen(), ["1.tpk", 1, ["*"], undefined, null]);
  tizen = "10.0";
  assert.deepEqual(seen(), ["2.tpk", 2, [], ["machine-code"], null]);
  tizen = "11.0";
  assert.deepEqual(seen()[4], { tizen: null });
  tizen = "5.5";
  assert.deepEqual(seen()[4], { tizen: "6.0" });
  tizen = null;
  assert.deepEqual(seen(), ["1.tpk", 1, ["*"], undefined, null]);
});
