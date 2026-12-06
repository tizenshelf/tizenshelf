// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { dryHandoff } from "./tv-handoff.mjs";

const require = createRequire(import.meta.url);
const core = require("@tizenshelf/core");
const fixtures = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "packages",
  "core",
  "test",
  "fixtures"
);

test("tv-store-check's handoff gives the built store service its certificate", async () => {
  const { password } = JSON.parse(readFileSync(path.join(fixtures, "identities.json"), "utf8"));
  const identity = {
    author: core.readPkcs12(readFileSync(path.join(fixtures, "author-forge.p12")), password),
    distributor: core.readPkcs12(
      readFileSync(path.join(fixtures, "distributor-forge.p12")),
      password
    )
  };
  assert.deepEqual(await dryHandoff(identity), { state: "ok", installer: "acked" });
});
