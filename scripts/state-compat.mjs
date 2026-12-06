// SPDX-License-Identifier: GPL-3.0-only
// A store that updates itself keeps the private data its older version wrote: the installed apps
// (apps.json), the saved catalog and its trust (catalog/), and the kept icons and screenshots
// (icons/). This builds the store of each release tag (its own core, runtime and store), lets it
// write that state from a catalog this commit's tools publish, then reads the state with this
// commit's store, as the first start after an update does: every app still listed, the saved
// catalog shown before any download, every kept picture still served.
//
//   node scripts/state-compat.mjs     needs the release tags (a full clone: fetch-depth 0)
import { createHash } from "node:crypto";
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
const ICON = readFileSync(path.join(repo, "packages/runtime/assets/mark.png"));
const ICON_URL = "https://example.invalid/icon.png";
const SHA = createHash("sha256").update(ICON).digest("hex");

/** A signed catalog of two apps with an icon and a screenshot each, served from memory. */
async function catalog(dir) {
  const sigstore = tools.localSigstore();
  const apps = path.join(dir, "apps");
  mkdirSync(apps, { recursive: true });
  const rollout = {};
  for (const id of ["tizenshelf", "demo-app"]) {
    const pin = { url: ICON_URL, sha256: SHA, size: ICON.length };
    writeFileSync(
      path.join(apps, id + ".json"),
      JSON.stringify({
        id,
        name: id,
        summary: "A state fixture.",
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
        author: { name: "Example", confirmed: true },
        badge: "reviewed",
        privileges: [],
        hosts: [],
        minTizen: "3.0",
        debugStart: false,
        rollout: { approvedBy: "human", mergedAt: "2026-11-01T00:00:00Z" },
        icon: pin,
        screenshots: [pin]
      })
    );
    rollout[id] = { approvedBy: "human", mergedAt: "2026-11-01T00:00:00Z" };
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
    if (url === ICON_URL) return Promise.resolve(ICON);
    try {
      return Promise.resolve(readFileSync(path.join(site, url.slice(MIRRORS[0].length))));
    } catch {
      return Promise.resolve(null);
    }
  };
  return { fetch, root: sigstore.trustedRoot };
}

/** The state the store at `service` (a build/service folder) leaves in `data`. */
async function write(service, data, site) {
  const { createAppsStore } = require(path.join(service, "apps.js"));
  const { createCatalogSync } = require(path.join(service, "catalog-sync.js"));
  const { createIconCache } = require(path.join(service, "icons.js"));
  const apps = createAppsStore(data + "/apps.json");
  const record = {
    packageId: "",
    version: "v1.0.0",
    counter: 1,
    status: "installed",
    policy: "ask",
    installedAt: "2026-12-01T00:00:00.000Z"
  };
  apps.put({ ...record, entryId: "tizenshelf", packageId: "TizenShelf", widget: "1.0.0" });
  apps.put({ ...record, entryId: "demo-app", packageId: "DemoApp001" });
  const sync = createCatalogSync({
    mirrors: MIRRORS,
    fetch: site.fetch,
    stateDir: data + "/catalog",
    now: () => NOW,
    earlyGroup: () => false,
    root: site.root
  });
  const view = await sync.refresh();
  await createIconCache({ dir: data + "/icons", fetch: site.fetch }).sync(view.entries);
}

/** What this commit's store makes of `data`, before it downloads anything. */
function read(data, site) {
  const service = path.join(repo, "packages/store/build/service");
  const { createAppsStore } = require(path.join(service, "apps.js"));
  const { createCatalogSync } = require(path.join(service, "catalog-sync.js"));
  const { createIconCache } = require(path.join(service, "icons.js"));
  const problems = [];
  const apps = createAppsStore(data + "/apps.json")
    .list()
    .map((r) => r.entryId + " " + r.packageId + " " + r.version)
    .sort();
  if (apps.join() !== "demo-app DemoApp001 v1.0.0,tizenshelf TizenShelf v1.0.0")
    problems.push("apps.json reads as " + JSON.stringify(apps));
  const view = createCatalogSync({
    mirrors: MIRRORS,
    fetch: () => Promise.reject(new Error("no download before the first look")),
    stateDir: data + "/catalog",
    now: () => NOW,
    earlyGroup: () => false,
    root: site.root
  }).current();
  const ids = view ? view.entries.map((e) => e.id).sort() : [];
  if (ids.join() !== "demo-app,tizenshelf") problems.push("the saved catalog lists " + ids.join());
  const icons = createIconCache({ dir: data + "/icons", fetch: site.fetch });
  if (view) {
    const kept = icons.kept(view.entries);
    const shots = icons.screenshots(view.entries);
    for (const id of ids) {
      if (kept[id] !== SHA) problems.push(id + " has no kept icon");
      if (!shots[id] || shots[id][0] !== SHA) problems.push(id + " has no kept screenshot");
    }
    if (!icons.read(SHA)?.equals(ICON)) problems.push("the kept picture does not read back");
  }
  return problems;
}

async function main() {
  const tags = releaseTags();
  const dir = path.join(tmpdir(), "tizenshelf-state-compat");
  rmSync(dir, { recursive: true, force: true });
  let failed = false;
  try {
    const site = await catalog(path.join(dir, "catalog"));
    const built = builtTags(tags);
    for (const [i, tag] of tags.entries()) {
      const data = path.join(dir, tag, "data");
      mkdirSync(data, { recursive: true });
      let problems;
      try {
        await write(path.join(await built[i], "packages/store/build/service"), data, site);
        problems = read(data, site);
      } catch (error) {
        problems = ["could not run: " + String(error.message).split("\n")[0]];
      }
      failed ||= problems.length > 0;
      console.log(
        (problems.length ? "FAIL " : "ok   ") +
          tag +
          (problems.length ? "\n  " + problems.join("\n  ") : ": its state reads in this store")
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (failed) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
