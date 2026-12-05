// SPDX-License-Identifier: GPL-3.0-only
// The home page's two small extras. The page works without them.
"use strict";

// The catalog line: the number of apps and of reviewed apps, read from the published catalog.
// When the read fails, the sentence already in the page stays.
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

// The download list: the visitor's own system moves to the top. Only the order changes.
(function () {
  const ua = navigator.userAgent;
  const name = /Android/.test(ua)
    ? "Android phone"
    : /Windows/.test(ua)
      ? "Windows"
      : /Macintosh|Mac OS X/.test(ua) && !/iPhone|iPad/.test(ua)
        ? "Mac"
        : /Linux|X11/.test(ua)
          ? "Linux"
          : "";
  const list = document.querySelector(".dl > ul");
  if (!name || !list) return;
  for (const row of list.children) {
    if (row.querySelector(".dl-name")?.textContent === name) list.prepend(row);
  }
})();
