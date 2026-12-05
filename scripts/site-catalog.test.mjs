// SPDX-License-Identifier: GPL-3.0-only
// The website's catalog script (site/catalog.js) reads versions, TV years and counts as the store
// does, and the page agreement check (site-agree.mjs) finds what differs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { TIZEN_TV_YEARS, tvYear, versionLabel } from "../packages/core/dist/labels.js";
import { compare } from "./site-agree.mjs";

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

test("each page is checked against the version it names", () => {
  const page = (version, apps, reviewed, versions = {}) => ({ version, apps, reviewed, versions });
  const v17 = { apps: "2", reviewed: "1", versions: { a: "1.0", b: "2.0" } };
  const v18 = { apps: "3", reviewed: "1", versions: { a: "1.0", b: "2.1", c: "0.1" } };
  // A catalog published between two deploys: each page is true to its own version.
  assert.deepEqual(
    compare(
      {
        home: page("18", "3", "1", v18.versions),
        apps: page("18", "3", "1", v18.versions),
        catalog: page("17", "2", "1")
      },
      { 17: v17, 18: v18 },
      "17"
    ),
    []
  );
  assert.deepEqual(
    compare(
      {
        home: page("18", "3", "1", v18.versions),
        apps: page("18", "3", "1", { ...v18.versions, b: "2.0" }),
        catalog: page("17", "3", "1")
      },
      { 17: v17, 18: v18 },
      "18"
    ),
    [
      "apps shows b 2.0, catalog 18 has 2.1",
      "catalog still shows catalog 17; 18 is signed",
      "catalog shows 3 apps for catalog 17, which has 2"
    ]
  );
});
