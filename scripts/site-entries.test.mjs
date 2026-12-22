// SPDX-License-Identifier: GPL-3.0-only
// What the website takes from the catalog's entries: bounded text, no link but https, and no entry
// that the store would refuse. Markup is Astro's to escape; build-docs.mjs checks the built pages.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { validateEntry } from "../packages/core/dist/catalog.js";
import { line, readApps } from "../site-docs/src/lib/entries.mjs";

const { entries } = JSON.parse(
  readFileSync(new URL("../docs/screens/showcase.json", import.meta.url), "utf8")
).state.catalog;
const good = entries.find((entry) => entry.id !== "tizenshelf");
const file = (entry, name = entry.id + ".json") => ({ name, text: JSON.stringify(entry) });

test("a wrong entry is left out and named; the others stay", () => {
  const said = [];
  const apps = readApps(
    [
      file(good),
      file({ ...good, id: "no-artifact", artifact: undefined }),
      file({ ...good, id: '"><script>' }, "markup.json"),
      { name: "broken.json", text: "{" },
      file({ ...good, id: "tizenshelf" })
    ],
    validateEntry,
    (message) => said.push(message)
  );
  assert.deepEqual(
    apps.map((app) => app.id),
    [good.id]
  );
  assert.deepEqual(
    said.map((message) => message.split(":")[0]),
    ["no-artifact.json", "markup.json", "broken.json"]
  );
});

test("text is one bounded line, and a link is https or none", () => {
  const [app] = readApps(
    [
      file({
        ...good,
        name: "A\u202eB\n" + "long ".repeat(40),
        links: { source: "javascript:alert(1)", support: "https://example.org/help" }
      })
    ],
    // a link that a later rule of the store lets through is still not shown
    (entry) => entry,
    assert.fail
  );
  assert.match(app.name, /^A B long .*long…$/);
  assert.ok([...app.name].length <= 40);
  assert.equal(app.links.source, undefined);
  assert.equal(app.links.support, "https://example.org/help");
  assert.equal(line("short", 40), "short");
});

test("the apps that a person read come first, then by name", () => {
  const entry = (id, badge) => ({ ...good, id, name: id, badge });
  const files = [
    entry("zed", "community"),
    entry("bee", "reviewed"),
    entry("ant", "community"),
    entry("yak", "reviewed")
  ].map((one) => file(one));
  assert.deepEqual(
    readApps(files, validateEntry, assert.fail).map((app) => app.id),
    ["bee", "yak", "ant", "zed"]
  );
});
