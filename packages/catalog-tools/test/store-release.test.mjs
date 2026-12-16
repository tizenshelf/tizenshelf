import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { entry } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { decideMerge, isSignedStoreRelease } = require("../dist/index.js");

// The v0.9.0 release's own SHA256SUMS and its signature by the release workflow.
const fixtures = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "store-v0.9.0"
);
const get = async (url) => readFileSync(path.join(fixtures, url.split("/").pop()));
const store = (tag, sha256) =>
  entry("tizenshelf", {
    privileges: ["http://tizen.org/privilege/internet"],
    source: {
      type: "github-release",
      repo: "tizenshelf/tizenshelf",
      ownerId: 363950801,
      tag,
      asset: "tizenshelf-store-unsigned.wgt"
    },
    artifact: {
      url: `https://github.com/tizenshelf/tizenshelf/releases/download/${tag}/tizenshelf-store-unsigned.wgt`,
      sha256,
      size: 1
    }
  });
const WGT = "92f9907f1ef3fc39542bd27916249154e8bc94bd8a06bc59ddf4db8d9d0499a7";

test("the store's release is its own when the release workflow signed the list that holds it", async () => {
  assert.equal(await isSignedStoreRelease(store("v0.9.0", WGT), get), true);
  assert.equal(await isSignedStoreRelease(store("v0.9.0", "0".repeat(64)), get), false);
  // The signature names the tag it was made for.
  assert.equal(await isSignedStoreRelease(store("v0.9.1", WGT), get), false);
});

test("for the store's signed release, YARA, findings and hosts are notes; privileges wait", () => {
  const INTERNET = "http://tizen.org/privilege/internet";
  const previous = store("v0.8.0", "a".repeat(64));
  const bumped = store("v0.9.0", WGT);
  // v0.8.0 to v0.9.0: the store's updater installs through sdbd, as before.
  const sdbd = (excerpt) => ({
    rule: "sdbd",
    file: "helper/service.js",
    fileHash: "1",
    line: 816,
    excerpt
  });
  const before = {
    privileges: [INTERNET],
    hosts: [],
    linkHosts: [],
    homeNetwork: [],
    effects: [],
    findings: []
  };
  const scan = {
    ...before,
    hosts: ["raw.githubusercontent.com"],
    findings: [sdbd('command("0 vd_appinstall " + exports.STORE_PACKAGE_ID + " " + from')]
  };
  const decide = (changes) =>
    decideMerge({
      entry: bumped,
      previous,
      scan,
      previousScan: before,
      external: { clamav: "clean", osv: "clean" },
      resolved: { ownerId: 363950801, assetUrl: bumped.artifact.url, assetSha256: WGT },
      prAuthor: "bot",
      botLogin: "bot",
      dynamic: {
        entryId: bumped.id,
        artifactSha256: WGT,
        clean: true,
        findings: [],
        perClock: [0, 30, 90, 365].map((offsetDays) => ({
          offsetDays,
          hosts: [],
          cpuMs: 1,
          loaded: true
        }))
      },
      yara: { hits: ["sdbd_protocol\thelper/service.js\t0123456789abcdef"], previousHits: [] },
      revocations: { revoked: [] },
      scannedSha: "a".repeat(40),
      ...changes
    });
  const waits = decide({}).reasons.join(" | ");
  assert.match(waits, /YARA matched 1 new/);
  assert.match(waits, /new domains: `raw\.githubusercontent\.com`/);
  assert.match(waits, /new finding\(s\): `sdbd`/);
  const signed = decide({ storeRelease: true });
  assert.deepEqual(signed.reasons, []);
  assert.equal(signed.notes.length, 3);
  const asks = decide({
    storeRelease: true,
    scan: { ...scan, privileges: [INTERNET, "http://tizen.org/privilege/filesystem.read"] }
  });
  assert.match(asks.reasons.join(" | "), /new privileges/);
});
