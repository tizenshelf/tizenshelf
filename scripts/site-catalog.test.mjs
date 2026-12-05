// SPDX-License-Identifier: GPL-3.0-only
// The website's catalog script (site/catalog.js) reads versions, TV years and counts as the store
// does.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { TIZEN_TV_YEARS, tvYear, versionLabel } from "../packages/core/dist/labels.js";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const sandbox = {};
sandbox.globalThis = sandbox;
vm.runInNewContext(readFileSync(path.join(repo, "site", "catalog.js"), "utf8"), sandbox);
const site = sandbox.TizenShelfCatalog;

test("the site labels versions and TV years as the store does", () => {
  for (const v of ["v1.0.1", "1.5.5", "2026-12-04-1941", "v2026-12-04", "2026-13-01", "vnext"]) {
    assert.equal(site.versionLabel(v), versionLabel(v), v);
  }
  for (const [tizen] of TIZEN_TV_YEARS.concat([["2.3"], ["5.5"], ["9.5"]])) {
    assert.equal(site.tvYear(tizen), tvYear(tizen), tizen);
  }
});

test("the counts leave out the store's own entry", () => {
  const entry = (id, badge) => ({ id, name: id, badge });
  const { apps, reviewed } = site.summary([
    entry("tizenshelf", "reviewed"),
    entry("b", "community"),
    entry("a", "reviewed"),
    entry("c", "verified"),
    entry("d", "unknown")
  ]);
  assert.deepEqual(
    apps.map((a) => a.id),
    ["c", "a", "b"]
  );
  assert.equal(reviewed, 2);
  assert.equal(site.countLine({ apps, reviewed }), "3 apps, 2 reviewed by a person");
});
