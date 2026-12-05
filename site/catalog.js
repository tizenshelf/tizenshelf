// SPDX-License-Identifier: GPL-3.0-only
// The signed catalog as the website reads it, for the home page and the Apps page alike, so both
// show the same apps, versions and counts as the TV. Every entry file is checked against the
// sha256 the catalog's targets list gives it; one that differs is left out. The Sigstore
// signatures are checked by the TV, not here.
"use strict";

globalThis.TizenShelfCatalog = (function () {
  const MIRRORS = [
    "https://tizenshelf.github.io/tizenshelf-catalog/",
    "https://cdn.jsdelivr.net/gh/tizenshelf/tizenshelf-catalog@gh-pages/"
  ];
  // The store's own entry updates the store; it is not one of the apps.
  const STORE_ENTRY_ID = "tizenshelf";
  const RANK = { verified: 0, reviewed: 1, community: 2 };
  const MONTHS = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec"
  ];
  // A copy of TIZEN_TV_YEARS in packages/core/src/labels.ts; scripts/site-catalog.test.mjs
  // fails when the two differ.
  const TV_YEARS = [
    ["3.0", 2017],
    ["4.0", 2018],
    ["5.0", 2019],
    ["5.5", 2020],
    ["6.0", 2021],
    ["6.5", 2022],
    ["7.0", 2023],
    ["8.0", 2024],
    ["9.0", 2025]
  ];

  /** versionLabel of packages/core/src/labels.ts: "v1.0.1" is "1.0.1", a dated build a date. */
  function versionLabel(version) {
    const stamp = /^v?(\d{4})-(\d{2})-(\d{2})(?:[-T._]\w*)?$/.exec(version);
    const month = stamp ? Number(stamp[2]) : 0;
    if (stamp && month >= 1 && month <= 12) {
      return "Build of " + String(Number(stamp[3])) + " " + MONTHS[month - 1] + " " + stamp[1];
    }
    return version.replace(/^v(?=\d)/, "");
  }

  const tizenNumber = (v) => Number(v.split(".")[0]) * 100 + Number(v.split(".")[1] || 0);

  /** tvYear of packages/core/src/labels.ts: the oldest TV model year a minTizen runs on. */
  function tvYear(minTizen) {
    const wanted = tizenNumber(minTizen);
    const hit = TV_YEARS.find((row) => tizenNumber(row[0]) >= wanted);
    return hit ? hit[1] : null;
  }

  /** The version an entry pins, as its source names it. */
  const versionOf = (app) => (app.source.type === "npm" ? app.source.version : app.source.tag);

  /** The catalog's apps (the store's own entry left out) and how many a person reviewed. */
  function summary(entries) {
    const apps = entries.filter((app) => app.id !== STORE_ENTRY_ID && app.badge in RANK);
    apps.sort((a, b) => RANK[a.badge] - RANK[b.badge] || a.name.localeCompare(b.name, "en"));
    return { apps, reviewed: apps.filter((app) => app.badge !== "community").length };
  }

  async function fetchBytes(path) {
    let last;
    for (const base of MIRRORS) {
      try {
        const res = await fetch(base + path, { cache: "no-cache" });
        if (res.ok) return await res.arrayBuffer();
        last = new Error(path + ": HTTP " + res.status);
      } catch (err) {
        last = err;
      }
    }
    throw last;
  }

  async function sha256(buf) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
    return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  const json = (buf) => JSON.parse(new TextDecoder().decode(buf));

  let loading = null;

  /** The signed catalog: its version, its apps, the reviewed count, and entries left out. */
  function load() {
    if (loading) return loading;
    loading = (async () => {
      const meta = json(await fetchBytes("timestamp.json")).signed.meta["targets.json"];
      const targetsBuf = await fetchBytes(meta.version + ".targets.json");
      if ((await sha256(targetsBuf)) !== meta.hashes.sha256) {
        throw new Error("the targets file does not match the timestamp");
      }
      const targets = json(targetsBuf).signed.targets;
      const names = Object.keys(targets).filter((name) => name !== "revocations.json");
      const entries = await Promise.all(
        names.map(async (name) => {
          const hash = targets[name].hashes.sha256;
          try {
            const buf = await fetchBytes("targets/" + hash + "." + name);
            return (await sha256(buf)) === hash ? json(buf) : null;
          } catch {
            return null;
          }
        })
      );
      const read = entries.filter(Boolean);
      return { version: meta.version, dropped: names.length - read.length, ...summary(read) };
    })();
    // A failed read is not kept, so Try again reads anew.
    loading.catch(() => (loading = null));
    return loading;
  }

  /** Marks an element with what the page shows, for the check that the pages agree. */
  function mark(el, catalog) {
    el.dataset.catalogVersion = String(catalog.version);
    el.dataset.apps = String(catalog.apps.length);
    el.dataset.reviewed = String(catalog.reviewed);
  }

  /** "10 apps, 3 reviewed by a person" */
  function countLine(catalog) {
    const n = catalog.apps.length;
    return (n === 1 ? "1 app, " : n + " apps, ") + catalog.reviewed + " reviewed by a person";
  }

  return { load, summary, versionLabel, tvYear, versionOf, mark, countLine };
})();
