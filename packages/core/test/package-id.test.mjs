import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  counterOf,
  packageIdFor,
  trialPackageIdFor,
  widgetVersionFor
} = require("../dist/index.js");

test("the id of tizentube is fixed for good", () => {
  assert.equal(packageIdFor("tizentube"), "TsVGTH5PWI");
  assert.equal(packageIdFor("tizentube"), packageIdFor("tizentube"));
});

test("an id is Ts and 8 characters of the base32 hash, ten letters and digits in all", () => {
  const ids = ["tizentube", "nuvio", "jellyfin", "a", "x".repeat(40)].map(packageIdFor);
  for (const id of ids) assert.match(id, /^Ts[A-Z2-7]{8}$/);
  assert.equal(new Set(ids).size, ids.length);
  // Independent reference: the first 40 bits of the digest in RFC 4648 base32.
  const digest = createHash("sha256").update("nuvio").digest();
  let bits = BigInt("0x" + digest.subarray(0, 5).toString("hex"));
  let expected = "";
  for (let shift = 35n; shift >= 0n; shift -= 5n) {
    expected += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[Number((bits >> shift) & 31n)];
  }
  assert.equal(packageIdFor("nuvio"), "Ts" + expected);
});

test("widget versions rise with the counter and stay inside Tizen's 0 to 255 parts", () => {
  assert.equal(widgetVersionFor(1), "1.0.1");
  assert.equal(widgetVersionFor(255), "1.0.255");
  assert.equal(widgetVersionFor(256), "1.1.0");
  assert.equal(widgetVersionFor(65535), "1.255.255");
  const parts = (n) => widgetVersionFor(n).split(".").map(Number);
  for (const n of [1, 2, 254, 255, 256, 257, 511, 512, 65534]) {
    const [a, b, c] = parts(n);
    const [x, y, z] = parts(n + 1);
    assert.ok(x * 65536 + y * 256 + z > a * 65536 + b * 256 + c, String(n));
    assert.ok(b <= 255 && c <= 255);
  }
});

test("counters that are not valid, or that ran out, are refused", () => {
  assert.throws(() => widgetVersionFor(65536), { code: "VERSION_EXHAUSTED" });
  for (const bad of [0, -1, 1.5, NaN]) {
    assert.throws(() => widgetVersionFor(bad), { code: "VERSION_INVALID" });
  }
});

test("a widget version gives its counter back; one the store never gives has none", () => {
  for (const n of [1, 255, 256, 65535]) assert.equal(counterOf(widgetVersionFor(n)), n);
  for (const other of ["", "1.0.0", "2.0.1", "1.0.256", "1.256.0", "1.0.01", "1.0", "1.0.1.1"]) {
    assert.equal(counterOf(other), null, other);
  }
});

test("an app that is only tried stays apart from the catalog's", () => {
  // the lower-case letters are in no name that packageIdFor gives
  assert.match(trialPackageIdFor("275 someone"), /^TsTry[A-Z2-7]{5}$/);
  assert.equal(widgetVersionFor(257, true), "0.1.1");
  assert.equal(counterOf("0.1.1", true), 257);
  assert.equal(counterOf("0.1.1"), null);
  assert.equal(counterOf("1.1.1", true), null);
});
