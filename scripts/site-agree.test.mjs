// SPDX-License-Identifier: GPL-3.0-only
// The page agreement check (site-agree.mjs) finds what differs.
import assert from "node:assert/strict";
import test from "node:test";
import { compare } from "./site-agree.mjs";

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
