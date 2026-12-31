// SPDX-License-Identifier: GPL-3.0-only
// Every released store must keep reading the catalog the tools write today: a store that cannot
// read it cannot fetch the update that would fix it. This publishes a catalog with this commit's
// catalog tools (every category, kind, source type and optional field, and an update staged over
// an earlier version), then runs the catalog reader of each release tag (its own packages/core,
// built from the tag by tag-build.mjs) over it: the signed metadata, every
// entry, the revoked versions, and which apps it lists.
//
//   node scripts/catalog-compat.mjs     needs the release tags (a full clone: fetch-depth 0)
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { builtTags, releaseTags } from "./tag-build.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const tools = require(path.join(repo, "packages/catalog-tools/dist/index.js"));
const NOW = new Date("2026-12-05T12:00:00Z");
const MIRRORS = ["https://m.example/", "https://m.example/"];
const NATIVE = "native-app";
const HUMAN = { approvedBy: "human", mergedAt: "2026-11-01T00:00:00Z" };

function entry(id, extra = {}) {
  return {
    id,
    name: id,
    summary: "A compatibility fixture.",
    category: "tools",
    kind: "wgt",
    source: {
      type: "github-release",
      repo: "example/" + id,
      ownerId: 1,
      tag: "v1.0.0",
      asset: "a.wgt"
    },
    artifact: { url: `https://example.invalid/${id}.wgt`, sha256: "a".repeat(64), size: 1024 },
    author: { name: "Example", confirmed: true, github: "example" },
    badge: "reviewed",
    privileges: ["http://tizen.org/privilege/internet"],
    hosts: ["*"],
    minTizen: "3.0",
    debugStart: false,
    rollout: HUMAN,
    ...extra
  };
}

/** The entries, by id, with the rollout stamp publish gives each. */
export function fixture() {
  const out = {};
  const add = (e, stamp = HUMAN) => (out[e.id] = { entry: e, stamp });
  for (const category of ["video", "audio", "photos", "tools", "games", "developers"])
    add(entry("cat-" + category, { category }));
  add(
    entry("npm-app", {
      kind: "tizenbrew-app",
      source: { type: "npm", package: "@example/app", version: "1.0.0", maintainers: ["ann"] }
    })
  );
  for (const kind of ["tizenbrew-mods", "tizenbrew-service"])
    add(
      entry("kind-" + kind, {
        kind,
        source: { type: "npm", package: "example-" + kind, version: "2.1.0", maintainers: ["ann"] }
      })
    );
  add(
    entry("tag-app", {
      source: {
        type: "github-tag",
        repo: "example/tag-app",
        ownerId: 1,
        tag: "1.2",
        commit: "b".repeat(40)
      }
    })
  );
  add(
    entry("full-app", {
      badge: "community",
      minTizen: "5.5",
      icon: { url: "https://example.invalid/icon.png", sha256: "c".repeat(64), size: 40960 },
      screenshots: [{ url: "https://example.invalid/1.jpg", sha256: "d".repeat(64), size: 90000 }],
      description: "A longer text.\n\nIn two paragraphs.",
      localized: { it: { summary: "Una voce." }, "pt-BR": { description: "Texto." } },
      license: "GPL-3.0-only",
      links: {
        homepage: "https://example.invalid/",
        source: "https://example.invalid/src",
        support: "https://example.invalid/help",
        privacy: "https://example.invalid/privacy"
      },
      author: { name: "Example", confirmed: false, url: "https://example.invalid/me" },
      art: {
        hero: { url: "https://example.invalid/hero.jpg", sha256: "e".repeat(64), size: 300000 },
        card: { url: "https://example.invalid/card.jpg", sha256: "f".repeat(64), size: 90000 }
      },
      tags: ["iptv", "live-tv"],
      released: "2026-11-30",
      listed: "2026-11-01",
      changes: "Fixes the guide.",
      requires: ["own-server", "account", "subscription", "gaming-pc", "gamepad", "keyboard"],
      languages: ["en", "pt-BR"],
      observedHosts: ["api.example.invalid"],
      background: ["app-control", "preview", "prelaunch", "service-start"],
      revoked: { versions: ["v0.9.0"], reason: "broken" }
    })
  );
  // A store from before native apps leaves this one out and reads the rest.
  add(
    entry(NATIVE, {
      kind: "tpk",
      package: "org.example.native",
      source: { ...entry(NATIVE).source, asset: "a.tpk" },
      effects: ["machine-code"],
      minTizen: "4.0",
      maxTizen: "9.0",
      files: [
        {
          asset: "b.tpk",
          artifact: {
            url: "https://example.invalid/b.tpk",
            sha256: "b".repeat(64),
            size: 1024
          },
          minTizen: "10.0",
          privileges: []
        }
      ]
    })
  );
  // An auto-merged update a day old, over the version every TV has: listed by every store.
  const settled = entry("staged-app");
  add(entry("staged-app", { source: { ...settled.source, tag: "v2.0.0" } }), {
    approvedBy: "auto",
    mergedAt: "2026-12-04T12:00:00Z",
    settled: { entry: settled, rollout: HUMAN }
  });
  return out;
}

async function publishFixture(dir) {
  const sigstore = tools.localSigstore();
  const apps = path.join(dir, "apps");
  mkdirSync(apps, { recursive: true });
  const rollout = {};
  for (const [id, { entry: e, stamp }] of Object.entries(fixture())) {
    writeFileSync(path.join(apps, id + ".json"), JSON.stringify(e));
    rollout[id] = stamp;
  }
  const site = path.join(dir, "site");
  await tools.publish({
    entriesDir: apps,
    siteDir: site,
    now: NOW,
    signer: sigstore.signer,
    trust: sigstore.trust,
    rollout
  });
  const fetch = (url) => {
    try {
      return Promise.resolve(readFileSync(path.join(site, url.slice(MIRRORS[0].length))));
    } catch {
      return Promise.resolve(null);
    }
  };
  return { fetch, trust: sigstore.trust };
}

/** What the store of `dist` lists from the site: ids, or the reason it reads nothing. */
async function listed(dist, site) {
  const tuf = require(path.join(dist, "tuf-verify.js"));
  const cat = require(path.join(dist, "catalog.js"));
  const catalog = await tuf.refreshCatalog({
    mirrors: MIRRORS,
    fetch: site.fetch,
    trust: site.trust,
    state: { timestampVersion: 0, targetsVersion: 0 },
    now: NOW
  });
  const ids = [];
  const problems = [];
  if (!catalog.targets["revocations.json"]) problems.push("revocations.json is missing");
  for (const name of Object.keys(catalog.targets).filter((n) => n.endsWith(".json"))) {
    const data = await tuf.fetchTarget({
      mirrors: MIRRORS,
      fetch: site.fetch,
      catalog,
      path: name
    });
    if (name === NATIVE + ".json" && !cat.isNativePrivilege) {
      try {
        cat.validateEntry(JSON.parse(data.toString("utf8")));
        problems.push(name + " is offered by a store that cannot install it");
      } catch (error) {
        if (error.code === "ENTRY_INVALID") ids.push(NATIVE);
        else problems.push(name + ": " + error.message);
      }
      continue;
    }
    try {
      // The list of revoked versions: a store that cannot read it refuses the whole catalog.
      if (name === "revocations.json") {
        const { revoked } = cat.readRevocations(data);
        if (!revoked.some((r) => r.id === "full-app" && r.versions.includes("v0.9.0")))
          problems.push(name + " does not name full-app v0.9.0");
        continue;
      }
      const e = cat.validateEntry(JSON.parse(data.toString("utf8")));
      if (cat.isRolledOut(e, NOW, false)) ids.push(e.id);
      else problems.push(name + " is not offered to every TV");
    } catch (error) {
      problems.push(name + ": " + error.message);
    }
  }
  return { ids, problems };
}

async function main() {
  const tags = releaseTags();
  const dir = path.join(tmpdir(), "tizenshelf-catalog-compat");
  rmSync(dir, { recursive: true, force: true });
  let failed = false;
  try {
    const site = await publishFixture(path.join(dir, "catalog"));
    const all = Object.keys(fixture()).sort();
    const built = builtTags(tags);
    for (const [i, tag] of tags.entries()) {
      let result;
      try {
        result = await listed(path.join(await built[i], "packages/core/dist"), site);
      } catch (error) {
        result = { ids: [], problems: ["reads no catalog: " + error.message] };
      }
      const missing = all.filter((id) => !result.ids.includes(id));
      const ok = !missing.length && !result.problems.length;
      failed ||= !ok;
      console.log(
        (ok ? "ok   " : "FAIL ") +
          tag +
          ": lists " +
          String(result.ids.length) +
          " of " +
          String(all.length) +
          (ok
            ? ""
            : "\n  " + result.problems.concat(missing.map((m) => m + " missing")).join("\n  "))
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (failed) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
