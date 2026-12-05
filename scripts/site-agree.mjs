// SPDX-License-Identifier: GPL-3.0-only
// Do the public pages tell the truth about the catalog? The site's home and Apps pages, and the
// catalog's own page, each mark the catalog version they show, with the number of apps and the
// number a person reviewed, on an element with data-catalog-version, data-apps and data-reviewed.
// This opens the three pages in Chromium and checks each against the signed files of the version
// it names, counted by the site's own site/catalog.js; the home and Apps pages also by the
// version of each app they show. Pages that name different versions are not wrong: a catalog
// published between two deploys does that. A page fails only when it does not match the version
// it names, or when it still names an older version than the one signed now.
//
// It reads them again each minute for --wait minutes (GitHub Pages serves a page up to ten
// minutes old after a deploy) and exits 1 only when a problem is still there at the end.
//
//   node scripts/site-agree.mjs [--site <url>] [--catalog <url>] [--wait <minutes>]
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const SITE = "https://tizenshelf.github.io/tizenshelf/";
const CATALOG = "https://tizenshelf.github.io/tizenshelf-catalog/";
const MARK = "[data-catalog-version]";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const sandbox = {};
sandbox.globalThis = sandbox;
vm.runInNewContext(readFileSync(path.join(repo, "site", "catalog.js"), "utf8"), sandbox);
const { summary, versionOf } = sandbox.TizenShelfCatalog;

/** What one page shows: the three numbers, and the version of each app it lists. */
async function read(context, url, { showAll = false } = {}) {
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector(MARK, { state: "attached", timeout: 30000 });
    if (showAll && (await page.isVisible("#unreviewed"))) await page.check("#unreviewed");
    // Runs in the page.
    return await page.evaluate((mark) => {
      const { document } = globalThis;
      const el = document.querySelector(mark);
      const apps = {};
      for (const v of document.querySelectorAll("[data-version]")) {
        const id = v.closest("li[id]")?.id ?? decodeURIComponent(v.hash?.slice(1) ?? "");
        if (id) apps[id] = v.dataset.version;
      }
      return {
        version: el.dataset.catalogVersion,
        apps: el.dataset.apps,
        reviewed: el.dataset.reviewed,
        versions: apps
      };
    }, MARK);
  } catch (err) {
    throw new Error(url + ": " + (err.message.split("\n")[0] || err), { cause: err });
  } finally {
    await page.close();
  }
}

/** Reads the three pages in one browser context (a test can route its requests first). */
export async function readPages(context, site = SITE, catalog = CATALOG) {
  return {
    home: await read(context, site),
    apps: await read(context, new URL("apps.html", site).href, { showAll: true }),
    catalog: await read(context, catalog)
  };
}

async function fetchBytes(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(url + ": HTTP " + res.status);
  return Buffer.from(await res.arrayBuffer());
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/** The version signed now, from the catalog's timestamp. */
export async function currentVersion(catalog = CATALOG) {
  const ts = JSON.parse(await fetchBytes(new URL("timestamp.json", catalog)));
  return String(ts.signed.meta["targets.json"].version);
}

/** What the signed files of one version hold: counts and each app's version. */
export async function signedVersion(version, catalog = CATALOG) {
  const targets = JSON.parse(await fetchBytes(new URL(version + ".targets.json", catalog))).signed
    .targets;
  const entries = [];
  for (const [name, target] of Object.entries(targets)) {
    if (name === "revocations.json") continue;
    const hash = target.hashes.sha256;
    const buf = await fetchBytes(new URL("targets/" + hash + "." + name, catalog));
    if (sha256(buf) !== hash) throw new Error(name + " of version " + version + " differs");
    entries.push(JSON.parse(buf));
  }
  const { apps, reviewed } = summary(entries);
  return {
    apps: String(apps.length),
    reviewed: String(reviewed),
    versions: Object.fromEntries(apps.map((app) => [app.id, versionOf(app)]))
  };
}

/**
 * What is wrong with the pages, as sentences; none means every page is true to the version it
 * names and none names an older one than `current`. `signed` holds each named version's truth.
 */
export function compare(pages, signed, current) {
  const problems = [];
  for (const [name, page] of Object.entries(pages)) {
    const truth = signed[page.version];
    if (!truth) {
      problems.push(name + " names catalog " + page.version + ", which is not signed");
      continue;
    }
    if (Number(page.version) < Number(current)) {
      problems.push(name + " still shows catalog " + page.version + "; " + current + " is signed");
    }
    for (const key of ["apps", "reviewed"]) {
      if (page[key] !== truth[key]) {
        problems.push(
          name +
            " shows " +
            page[key] +
            " " +
            key +
            " for catalog " +
            page.version +
            ", which has " +
            truth[key]
        );
      }
    }
    if (name === "catalog") continue; // its page lists no apps
    for (const id of new Set([...Object.keys(page.versions), ...Object.keys(truth.versions)])) {
      if (page.versions[id] !== truth.versions[id]) {
        problems.push(
          name +
            " shows " +
            id +
            " " +
            page.versions[id] +
            ", catalog " +
            page.version +
            " has " +
            truth.versions[id]
        );
      }
    }
  }
  return problems;
}

/** One look at the pages: what each shows, and the problems found. */
async function look(browser, site, catalog) {
  const context = await browser.newContext();
  try {
    const pages = await readPages(context, site, catalog);
    const current = await currentVersion(catalog);
    const signed = {};
    for (const version of new Set(Object.values(pages).map((p) => p.version))) {
      if (/^\d+$/.test(version)) signed[version] = await signedVersion(version, catalog);
    }
    for (const [name, p] of Object.entries(pages)) {
      console.log(
        name + ": catalog " + p.version + ", " + p.apps + " apps, " + p.reviewed + " reviewed"
      );
    }
    return compare(pages, signed, current);
  } catch (err) {
    return [err.message];
  } finally {
    await context.close();
  }
}

async function main(args) {
  const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const site = arg("--site", SITE);
  const catalog = arg("--catalog", CATALOG);
  const until = Date.now() + Number(arg("--wait", "0")) * 60000;
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch();
  try {
    for (;;) {
      const problems = await look(browser, site, catalog);
      if (!problems.length) return console.log("Every page is true to the catalog it shows.");
      console.error("Not yet:\n  " + problems.join("\n  "));
      if (Date.now() >= until) {
        console.error("The pages still disagree with the signed catalog.");
        process.exitCode = 1;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 60000));
    }
  } finally {
    await browser.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
