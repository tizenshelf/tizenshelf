// The home page's catalog line: the number of apps and of reviewed apps, read from the published
// catalog. When the read fails, the sentence already in the page stays. Written for TizenShelf
// (GPL-3.0).
"use strict";

fetch("https://tizenshelf.github.io/tizenshelf-catalog/counts.json", { cache: "no-cache" })
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
  .then((c) => {
    const el = document.getElementById("counts");
    if (!el || !Number.isInteger(c.apps) || !Number.isInteger(c.reviewed) || c.apps < 1) return;
    const apps = c.apps === 1 ? "1 app" : c.apps + " apps";
    el.textContent =
      "The catalog lists " + apps + ", and a person reviewed " + c.reviewed + " of them.";
  })
  .catch(() => {});
