// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { entry, sigstore, tempDir } from "../packages/catalog-tools/test/helpers.mjs";
import { dryHandoff } from "./tv-handoff.mjs";
import { LONG_ID, lookEntries } from "./tv-look.mjs";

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

test("tv-store-check --look publishes every entry and the long one, pictures where pinned", async () => {
  const tools = require("@tizenshelf/catalog-tools");
  const dir = tempDir("tizenshelf-look-");
  const pin = (url) => ({ url, sha256: "b".repeat(64), size: 2048 });
  writeFileSync(
    path.join(dir, "one.json"),
    JSON.stringify(
      entry("one", {
        icon: pin("https://tizenshelf.github.io/tizenshelf-catalog/pictures/one.png")
      })
    )
  );
  writeFileSync(
    path.join(dir, "two.json"),
    JSON.stringify(entry("two", { icon: pin("https://example.invalid/two.png") }))
  );
  const entries = lookEntries(dir, core);
  assert.deepEqual(
    entries.map((e) => e.id),
    ["one", "two", LONG_ID]
  );
  assert.equal(
    entries[0].icon.url,
    "https://tizenshelf.github.io/tizenshelf-catalog/pictures/one.png"
  );
  assert.equal(entries[1].icon.url, "https://example.invalid/two.png");
  // long enough to pan on a card and in a row
  assert.ok(entries[2].name.length > 40 && entries[2].summary.length > 120);
  // and the catalog publishes, as the dry run does
  const entriesDir = tempDir("tizenshelf-look-entries-");
  for (const e of entries) writeFileSync(path.join(entriesDir, e.id + ".json"), JSON.stringify(e));
  const siteDir = tempDir("tizenshelf-look-site-");
  await tools.publish({
    entriesDir,
    siteDir,
    now: new Date(),
    signer: sigstore.signer,
    trust: sigstore.trust
  });
  const targets = readdirSync(path.join(siteDir, "targets")).join(" ");
  for (const e of entries) assert.match(targets, new RegExp("\\." + e.id + "\\.json"));
});
