// SPDX-License-Identifier: GPL-3.0-only
// The home page's two extras; the page works without them. The apps of the signed catalog
// (catalog.js) fill the row of icons and the count, and the visitor's own system leads the downloads.
/* global TizenShelfCatalog */
"use strict";

TizenShelfCatalog.load()
  .then((catalog) => {
    const counts = document.getElementById("counts");
    const shelf = document.getElementById("shelf");
    if (!counts || !shelf || catalog.apps.length === 0) return;
    TizenShelfCatalog.mark(counts, catalog);
    const n = catalog.apps.length;
    counts.textContent = (n === 1 ? "1 app" : n + " apps") + ", each checked";
    const tiles = catalog.apps.map((app) => {
      const a = document.createElement("a");
      a.href = "apps.html#" + encodeURIComponent(app.id);
      a.dataset.version = TizenShelfCatalog.versionOf(app);
      const tile = document.createElement("span");
      tile.className = "app-icon";
      tile.textContent = app.name.charAt(0);
      if (app.icon && /^https:\/\/raw\.githubusercontent\.com\//.test(app.icon.url)) {
        const img = new Image(72, 72);
        img.alt = "";
        img.src = app.icon.url;
        img.addEventListener("error", () => img.remove());
        tile.append(img);
      }
      const name = document.createElement("span");
      name.className = "vh";
      name.textContent = app.name;
      a.append(tile, name);
      const li = document.createElement("li");
      li.append(a);
      return li;
    });
    shelf.prepend(...tiles);
  })
  .catch(() => {});

// The visitor's system: its row moves to the top of the download list, and when one file fits
// every such device the main button downloads it.
(function () {
  const ua = navigator.userAgent;
  const name = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iPhone"
      : /Windows/.test(ua)
        ? "Windows"
        : /Macintosh|Mac OS X/.test(ua)
          ? "Mac"
          : /Linux|X11/.test(ua)
            ? "Linux"
            : "";
  const list = document.querySelector(".dl > ul");
  if (!name || !list) return;
  for (const row of list.children) {
    if (row.querySelector(".dl-name")?.textContent === name) {
      list.prepend(row);
      row.classList.add("yours");
    }
  }
  const button = document.getElementById("get");
  const note = document.getElementById("get-note");
  if (name === "iPhone") {
    // No installer runs on an iPhone or iPad; the button stays on the install steps.
    note.textContent =
      "There is no installer for iPhone or iPad. Use a computer or an Android phone.";
    return;
  }
  button.textContent = "Download for " + name;
  // A Mac's browser does not tell Apple silicon from Intel, nor a Linux one Debian from Fedora:
  // the button leads to the choice.
  if (name === "Mac" || name === "Linux") return;
  // Windows browsers on Arm still say x64, so Most PCs is the guess, said as one.
  button.href = list.firstElementChild.querySelector(".dl-get a").href;
  note.textContent =
    name === "Android"
      ? "For a computer, see the list under Install."
      : "For an Arm processor or another system, see the list under Install.";
})();
