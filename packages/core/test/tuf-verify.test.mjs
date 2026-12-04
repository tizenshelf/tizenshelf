import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const core = require("../dist/index.js");
const { localSigstore } = require("../../catalog-tools/dist/index.js");
const { canonicalJson, refreshCatalog, fetchTarget, CATALOG_SIGNERS } = core;

const NOW = new Date("2026-12-01T12:00:00Z");
const A = "https://a.example/catalog";
const B = "https://b.example/catalog";
const sigstore = localSigstore();
const TRUST = sigstore.trust;
const TIMESTAMP_WORKFLOW = CATALOG_SIGNERS.identities[1];

const days = (n) => new Date(NOW.getTime() + n * 86400000).toISOString().replace(/\.\d+Z$/, "Z");
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

function sign(signed, options = {}) {
  const bundle = (options.sigstore ?? sigstore).sign(
    Buffer.from(canonicalJson(options.signOver ?? signed)),
    options.identity ? { identity: options.identity } : {}
  );
  return Buffer.from(JSON.stringify({ signed, bundle }));
}

// A whole site in memory: targets, timestamp and one target file. Options bend one piece at a time.
function makeSite(options = {}) {
  const file = options.file ?? Buffer.from('{"id":"demo"}');
  const files = {};
  const targetsVersion = options.targetsVersion ?? 3;
  const targetsSigned = {
    _type: "targets",
    version: options.targetsInnerVersion ?? targetsVersion,
    expires: options.targetsExpires ?? days(60),
    targets: options.targets ?? {
      "demo.json": { length: options.listedLength ?? file.length, hashes: { sha256: sha256(file) } }
    }
  };
  const targets = sign(targetsSigned, options.targetsSign);
  files[`${targetsVersion}.targets.json`] = targets;
  files["timestamp.json"] = sign(
    {
      _type: "timestamp",
      ...(options.timestampEpoch === undefined ? {} : { epoch: options.timestampEpoch }),
      version: options.timestampVersion ?? 7,
      expires: options.timestampExpires ?? days(1),
      meta: {
        "targets.json": {
          version: targetsVersion,
          length: targets.length,
          hashes: { sha256: sha256(options.targetsHashOf ?? targets) }
        }
      }
    },
    options.timestampSign
  );
  files[`targets/${sha256(file)}.demo.json`] = options.served ?? file;
  return { files, file };
}

function fetchFrom(sitesByMirror) {
  const calls = [];
  const fetch = async (url, maxBytes) => {
    calls.push([url, maxBytes]);
    const mirror = url.startsWith(A) ? A : B;
    const site = sitesByMirror[mirror];
    if (site instanceof Error) throw site;
    return site[url.slice(mirror.length + 1)] ?? null;
  };
  fetch.calls = calls;
  return fetch;
}

const initial = () => ({ timestampVersion: 0, targetsVersion: 0 });

const refresh = (site, state = initial(), files = site.files, other = files) =>
  refreshCatalog({
    mirrors: [A, B],
    fetch: fetchFrom({ [A]: files, [B]: other }),
    trust: TRUST,
    state,
    now: NOW
  });

test("a catalog is refreshed and its target downloaded", async () => {
  const site = makeSite();
  const catalog = await refresh(site);
  assert.deepEqual(Object.keys(catalog.targets), ["demo.json"]);
  assert.deepEqual(catalog.state, { timestampVersion: 7, targetsVersion: 3 });
  assert.equal(catalog.expires, days(60));
  assert.equal(catalog.timestampExpires, days(1));
  const data = await fetchTarget({
    mirrors: [A, B],
    fetch: fetchFrom({ [A]: site.files, [B]: site.files }),
    catalog,
    path: "demo.json"
  });
  assert.ok(data.equals(site.file));
});

test("the timestamp workflow may sign too; any other workflow may not", async () => {
  const both = makeSite({
    timestampSign: { identity: TIMESTAMP_WORKFLOW },
    targetsSign: { identity: TIMESTAMP_WORKFLOW }
  });
  assert.equal((await refresh(both)).state.timestampVersion, 7);
  const scan =
    "https://github.com/tizenshelf/tizenshelf-catalog/.github/workflows/scan.yml@refs/heads/main";
  await assert.rejects(refresh(makeSite({ timestampSign: { identity: scan } })), {
    code: "WRONG_SIGNER"
  });
  await assert.rejects(refresh(makeSite({ targetsSign: { identity: scan } })), {
    code: "WRONG_SIGNER"
  });
});

test("metadata signed under another Sigstore, or over other bytes, is refused", async () => {
  const other = { sigstore: localSigstore() };
  await assert.rejects(refresh(makeSite({ timestampSign: other })), { code: "BAD_SIGNATURE" });
  await assert.rejects(refresh(makeSite({ targetsSign: other })), { code: "BAD_SIGNATURE" });
  // A signature over a timestamp with another version, put on this one.
  const moved = makeSite({ timestampSign: { signOver: { _type: "timestamp", version: 99 } } });
  await assert.rejects(refresh(moved), { code: "BAD_SIGNATURE" });
});

test("an older timestamp or targets version than one already seen is a rollback", async () => {
  const site = makeSite({ timestampVersion: 3 });
  await assert.rejects(refresh(site, { ...initial(), timestampVersion: 4 }), { code: "ROLLBACK" });
  await refresh(site, { ...initial(), timestampVersion: 3 });
  await assert.rejects(refresh(site, { ...initial(), targetsVersion: 4 }), { code: "ROLLBACK" });
});

test("a frozen catalog runs out: an expired timestamp or targets is refused", async () => {
  await assert.rejects(refresh(makeSite({ timestampExpires: days(-1) })), { code: "EXPIRED" });
  await assert.rejects(refresh(makeSite({ targetsExpires: days(-1) })), { code: "EXPIRED" });
  // The same metadata a day and a half later, when nobody re-signed it.
  const site = makeSite();
  await assert.rejects(
    refreshCatalog({
      mirrors: [A, B],
      fetch: fetchFrom({ [A]: site.files, [B]: site.files }),
      trust: TRUST,
      state: initial(),
      now: new Date(NOW.getTime() + 1.5 * 86400000)
    }),
    { code: "EXPIRED" }
  );
});

test("an expiry or version too far ahead is refused, so one rogue signature cannot freeze the catalog", async () => {
  // A timestamp may run a week ahead, targets 120 days; anything further is not trusted.
  await refresh(makeSite({ timestampExpires: days(7), targetsExpires: days(120) }));
  await assert.rejects(refresh(makeSite({ timestampExpires: "9999-12-31T00:00:00Z" })), {
    code: "IMPLAUSIBLE"
  });
  await assert.rejects(refresh(makeSite({ targetsExpires: days(121) })), { code: "IMPLAUSIBLE" });
  // A version a million above the last one seen would turn every later real one into a rollback.
  await refresh(makeSite({ timestampVersion: 1000007 }), { ...initial(), timestampVersion: 7 });
  await assert.rejects(
    refresh(makeSite({ timestampVersion: 2 ** 53 - 1 }), { ...initial(), timestampVersion: 7 }),
    { code: "IMPLAUSIBLE" }
  );
  await assert.rejects(refresh(makeSite({ targetsVersion: 1000004 })), { code: "IMPLAUSIBLE" });
});

test("targets that are not the file the timestamp pins, or with another version inside, are refused", async () => {
  await assert.rejects(refresh(makeSite({ targetsHashOf: Buffer.from("other") })), {
    code: "HASH_MISMATCH"
  });
  await assert.rejects(refresh(makeSite({ targetsInnerVersion: 9 })), { code: "ROLLBACK" });
});

test("mirrors that disagree: the newest timestamp that verifies is used, and the mismatch is reported", async () => {
  const site = makeSite();
  const newer = makeSite({ timestampVersion: 8 });
  const state = initial();
  const before = JSON.stringify(state);
  const catalog = await refresh(site, state, site.files, newer.files);
  assert.equal(catalog.state.timestampVersion, 8);
  assert.equal(catalog.mirrorMismatch, true);
  assert.equal(JSON.stringify(state), before);
  const flipped = await refresh(site, initial(), newer.files, site.files);
  assert.equal(flipped.state.timestampVersion, 8);
  const same = await refresh(site);
  assert.equal(same.mirrorMismatch, false);
});

test("a mirror whose timestamp does not verify cannot block or win", async () => {
  const site = makeSite();
  const forged = makeSite({ timestampVersion: 9, timestampSign: { sigstore: localSigstore() } });
  const catalog = await refresh(site, initial(), forged.files, site.files);
  assert.equal(catalog.state.timestampVersion, 7);
  const stale = makeSite({ timestampVersion: 1 });
  const alsoOk = await refresh(
    site,
    { ...initial(), timestampVersion: 5 },
    stale.files,
    site.files
  );
  assert.equal(alsoOk.state.timestampVersion, 7);
  await assert.rejects(refresh(site, initial(), forged.files, forged.files), {
    code: "BAD_SIGNATURE"
  });
});

test("a timestamp that one mirror lacks is served by the other; missing from both is not found", async () => {
  const site = makeSite();
  const rest = { ...site.files };
  delete rest["timestamp.json"];
  assert.equal((await refresh(site, initial(), site.files, rest)).state.timestampVersion, 7);
  assert.equal((await refresh(site, initial(), rest, site.files)).state.timestampVersion, 7);
  await assert.rejects(refresh(site, initial(), rest, rest), { code: "NOT_FOUND" });
});

test("bad bytes from one mirror fall through to the other for targets and files", async () => {
  const site = makeSite();
  const broken = { ...site.files, "3.targets.json": Buffer.from("{}") };
  const targetPath = Object.keys(site.files).find((name) => name.startsWith("targets/"));
  broken[targetPath] = Buffer.from("x".repeat(site.file.length));
  const catalog = await refresh(site, initial(), broken, site.files);
  assert.equal(catalog.state.targetsVersion, 3);
  const fetch = fetchFrom({ [A]: broken, [B]: site.files });
  const data = await fetchTarget({ mirrors: [A, B], fetch, catalog, path: "demo.json" });
  assert.ok(data.equals(site.file));
  await assert.rejects(refresh(site, initial(), broken, broken), { code: "LENGTH_MISMATCH" });
});

test("a target called __proto__ or constructor is just a name", async () => {
  const site = makeSite({
    targets: JSON.parse(
      `{"__proto__":{"length":1,"hashes":{"sha256":"${"a".repeat(64)}"}},` +
        `"demo.json":{"length":13,"hashes":{"sha256":"${sha256(Buffer.from('{"id":"demo"}'))}"}}}`
    )
  });
  const catalog = await refresh(site);
  assert.ok(Object.keys(catalog.targets).includes("__proto__"));
  assert.equal(Object.getPrototypeOf(catalog.targets), null);
  assert.ok("demo.json" in catalog.targets);
});

test("each verified part of the trust state is handed out as it verifies, and a later failure keeps the earlier catalog usable", async () => {
  const site = makeSite();
  const seen = [];
  const catalog = await refreshCatalog({
    mirrors: [A, B],
    fetch: fetchFrom({ [A]: site.files, [B]: site.files }),
    trust: TRUST,
    state: initial(),
    now: NOW,
    onTrusted: (partial) => seen.push(Object.keys(partial).sort().join("+"))
  });
  assert.deepEqual(seen, ["timestampVersion", "targetsVersion"]);
  const broken = makeSite({ targetsInnerVersion: 9, timestampVersion: 8 });
  const partial = [];
  await assert.rejects(
    refreshCatalog({
      mirrors: [A, B],
      fetch: fetchFrom({ [A]: broken.files, [B]: broken.files }),
      trust: TRUST,
      state: catalog.state,
      now: NOW,
      onTrusted: (value) => partial.push(Object.keys(value).sort().join("+"))
    }),
    { code: "ROLLBACK" }
  );
  assert.deepEqual(partial, ["timestampVersion"]);
  const data = await fetchTarget({
    mirrors: [A, B],
    fetch: fetchFrom({ [A]: site.files, [B]: site.files }),
    catalog,
    path: "demo.json"
  });
  assert.ok(data.equals(site.file));
});

test("a file longer than listed is refused before it is hashed", async (t) => {
  const file = Buffer.from('{"id":"demo","padding":"' + "x".repeat(40) + '"}');
  const site = makeSite({ file, listedLength: 20 });
  const catalog = await refresh(site);
  const hash = require("../dist/hash.js");
  const verify = t.mock.method(hash, "verifySha256");
  const fetch = fetchFrom({ [A]: site.files, [B]: site.files });
  await assert.rejects(fetchTarget({ mirrors: [A, B], fetch, catalog, path: "demo.json" }), {
    code: "LENGTH_MISMATCH"
  });
  assert.equal(verify.mock.callCount(), 0);
  // The download was asked to stop one byte past the listed length.
  assert.equal(fetch.calls.at(-1)[1], 21);
});

test("a file with the right length and the wrong bytes fails its hash", async () => {
  const site = makeSite({ served: Buffer.from('{"id":"evil"}') });
  const catalog = await refresh(site);
  await assert.rejects(
    fetchTarget({
      mirrors: [A, B],
      fetch: fetchFrom({ [A]: site.files, [B]: site.files }),
      catalog,
      path: "demo.json"
    }),
    { code: "HASH_MISMATCH" }
  );
});

test("a target the catalog does not list, or the mirrors lack, is not found", async () => {
  const site = makeSite();
  const catalog = await refresh(site);
  const fetch = fetchFrom({ [A]: site.files, [B]: site.files });
  for (const path of ["other.json", "__proto__", "constructor"]) {
    await assert.rejects(fetchTarget({ mirrors: [A, B], fetch, catalog, path }), {
      code: "NOT_FOUND"
    });
  }
  const empty = fetchFrom({ [A]: {}, [B]: {} });
  await assert.rejects(fetchTarget({ mirrors: [A, B], fetch: empty, catalog, path: "demo.json" }), {
    code: "NOT_FOUND"
  });
});

test("an oversize timestamp is refused", async () => {
  const site = makeSite();
  const big = { ...site.files, "timestamp.json": Buffer.alloc(65 * 1024, 0x20) };
  await assert.rejects(refresh(site, initial(), big), { code: "TOO_LARGE" });
});

test("metadata that is not catalog metadata is refused", async () => {
  const site = makeSite();
  for (const bytes of [
    Buffer.from("not json"),
    site.files["3.targets.json"],
    Buffer.from(JSON.stringify({ signed: JSON.parse(site.files["timestamp.json"]).signed })),
    Buffer.from(JSON.stringify({ ...JSON.parse(site.files["timestamp.json"]), bundle: {} }))
  ]) {
    await assert.rejects(refresh(site, initial(), { ...site.files, "timestamp.json": bytes }), {
      code: "BAD_METADATA"
    });
  }
});

test("the second mirror serves files the first mirror fails to", async () => {
  const site = makeSite();
  const fetch = async (url, maxBytes) => {
    if (url.startsWith(A) && !url.endsWith("timestamp.json")) throw new Error("down");
    return fetchFrom({ [A]: site.files, [B]: site.files })(url, maxBytes);
  };
  const catalog = await refreshCatalog({
    mirrors: [A, B],
    fetch,
    trust: TRUST,
    state: initial(),
    now: NOW
  });
  assert.equal(catalog.state.targetsVersion, 3);
  const failing = async () => {
    throw new Error("both down");
  };
  await assert.rejects(
    fetchTarget({ mirrors: [A, B], fetch: failing, catalog, path: "demo.json" }),
    /down/
  );
});

test("a timestamp with an odd expiry or version is refused; the first mirror's reason is kept", async () => {
  const site = makeSite();
  for (const options of [
    { timestampExpires: 1767268800 },
    { timestampExpires: "next week" },
    { timestampVersion: "7" },
    { timestampVersion: -1 }
  ]) {
    const odd = makeSite(options);
    await assert.rejects(refresh(site, initial(), odd.files), { code: "BAD_METADATA" });
  }
  // Two mirrors, two different faults: the first mirror's is the one reported.
  const noExpiry = makeSite({ timestampExpires: "never" });
  const badVersion = makeSite({ timestampVersion: "8" });
  await assert.rejects(refresh(site, initial(), noExpiry.files, badVersion.files), {
    code: "BAD_METADATA",
    message: /timestamp expiry/
  });
});

test("a fetch that fails with something other than an Error still reports a reason", async () => {
  const fetch = async () => {
    throw "offline";
  };
  await assert.rejects(
    refreshCatalog({ mirrors: [A, B], fetch, trust: TRUST, state: initial(), now: NOW }),
    { message: "offline" }
  );
});

test("a target's custom fields are handed out as they are, and must be an object", async () => {
  const file = Buffer.from('{"id":"demo"}');
  const listed = (custom) => ({
    "demo.json": { length: file.length, hashes: { sha256: sha256(file) }, custom }
  });
  const site = makeSite({ file, targets: listed({ kind: "app", order: 2 }) });
  const catalog = await refresh(site);
  assert.deepEqual(catalog.targets["demo.json"].custom, { kind: "app", order: 2 });
  const bad = makeSite({ file, targets: listed("app") });
  await assert.rejects(refresh(bad), { code: "BAD_METADATA", message: /custom of demo\.json/ });
});

// Trust recovery: after a rogue timestamp froze the TVs at a huge version, the owner signs
// recovery/<epoch>.json with the recovery workflow, and timestamps of that epoch start over.
const RECOVERY = core.CATALOG_RECOVERY_SIGNERS;
const RECOVERY_TRUST = { ...TRUST, recovery: RECOVERY };
const frozen = () => ({ timestampVersion: 999999, targetsVersion: 999999 });

function epochSite(
  epoch,
  recovery = { epoch },
  recoverySign = { identity: RECOVERY.identities[0] }
) {
  const site = makeSite({ timestampEpoch: epoch });
  if (recovery)
    site.files[`recovery/${epoch}.json`] = sign({ _type: "recovery", ...recovery }, recoverySign);
  return site;
}

const refreshWith = (site, state, trust = RECOVERY_TRUST) =>
  refreshCatalog({
    mirrors: [A, B],
    fetch: fetchFrom({ [A]: site.files, [B]: site.files }),
    trust,
    state,
    now: NOW
  });

test("a timestamp of a new epoch with its recovery document starts the versions over", async () => {
  const seen = [];
  const catalog = await refreshCatalog({
    mirrors: [A, B],
    fetch: fetchFrom({ [A]: epochSite(1).files, [B]: epochSite(1).files }),
    trust: RECOVERY_TRUST,
    state: frozen(),
    now: NOW,
    onTrusted: (partial) => seen.push(partial)
  });
  assert.deepEqual(catalog.state, { epoch: 1, timestampVersion: 7, targetsVersion: 3 });
  assert.deepEqual(seen[0], { epoch: 1, timestampVersion: 7, targetsVersion: 0 });
  // The same epoch afterwards: the usual rules, no recovery document needed.
  const later = makeSite({ timestampEpoch: 1, timestampVersion: 8 });
  assert.equal((await refreshWith(later, catalog.state)).state.timestampVersion, 8);
});

test("a new epoch needs a recovery document signed by the recovery workflow for that epoch", async () => {
  await assert.rejects(refreshWith(epochSite(1, null), frozen()), { code: "NOT_FOUND" });
  await assert.rejects(refreshWith(epochSite(1, { epoch: 2 }), frozen()), { code: "BAD_METADATA" });
  const byPublish = epochSite(1, { epoch: 1 }, {});
  await assert.rejects(refreshWith(byPublish, frozen()), { code: "WRONG_SIGNER" });
  // A store built without a recovery identity takes no recovery at all.
  await assert.rejects(refreshWith(epochSite(1), frozen(), TRUST), { code: "WRONG_SIGNER" });
  // And the recovery workflow cannot sign a timestamp.
  const site = makeSite({ timestampSign: { identity: RECOVERY.identities[0] } });
  await assert.rejects(refreshWith(site, initial()), { code: "WRONG_SIGNER" });
});

test("a timestamp of an older epoch is a rollback, whatever its version", async () => {
  const old = makeSite({ timestampVersion: 99 });
  await assert.rejects(refreshWith(old, { epoch: 1, timestampVersion: 1, targetsVersion: 1 }), {
    code: "ROLLBACK"
  });
});

test("between mirrors, a newer epoch wins over a higher version of an older one", async () => {
  const renewed = epochSite(1);
  const old = makeSite({ timestampVersion: 9 });
  for (const [a, b] of [
    [renewed.files, old.files],
    [old.files, renewed.files]
  ]) {
    const catalog = await refreshCatalog({
      mirrors: [A, B],
      fetch: fetchFrom({ [A]: a, [B]: b }),
      trust: RECOVERY_TRUST,
      state: initial(),
      now: NOW
    });
    assert.equal(catalog.state.epoch, 1);
  }
});
