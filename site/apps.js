// SPDX-License-Identifier: GPL-3.0-only
// The Apps page: the signed catalog (catalog.js), one row per app, the facts under each row.
/* global TizenShelfCatalog */
"use strict";

const { versionLabel, tvYear, versionOf } = TizenShelfCatalog;

const BADGES = {
  verified: { label: "Verified", icon: "i-shield" },
  reviewed: { label: "Reviewed", icon: "i-shield-o" },
  community: { label: "Community", icon: "i-eye" }
};

const KINDS = {
  wgt: "TV app",
  "tizenbrew-app": "TizenBrew app",
  "tizenbrew-mods": "Site modification",
  "tizenbrew-service": "TizenBrew service"
};

const NEEDS = {
  "own-server": "Your own media server",
  "gaming-pc": "A computer to stream games from",
  account: "An account with the service",
  subscription: "A paid subscription",
  gamepad: "A gamepad",
  keyboard: "A keyboard"
};

// The store's plain words for the common privileges; anything else shows by name.
const PRIVILEGES = {
  internet: "The internet",
  "network.get": "Network status",
  "network.public": "Network details",
  "tv.inputdevice": "Media keys on the remote",
  "application.launch": "Start other apps",
  "application.info": "See which apps are installed",
  "filesystem.read": "Read files on the TV",
  "filesystem.write": "Save files on the TV",
  mediastorage: "Photos, music and videos on the TV",
  unlimitedstorage: "Keep a lot of data",
  fullscreen: "Full screen",
  "tv.audio": "TV volume",
  "tv.window": "Live TV in a window",
  "tv.channel": "TV channels",
  system: "TV model and system details",
  productinfo: "TV model and firmware details",
  systemsettings: "TV settings",
  power: "Keep the TV awake",
  ime: "The on-screen keyboard",
  avplay: "Samsung's video player",
  drmplay: "Protected (DRM) video"
};

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC"
});
const languageNames = new Intl.DisplayNames(["en"], { type: "language" });

const $ = (id) => document.getElementById(id);

/** An element with attributes and children; text goes in as text, never as markup. */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

function icon(id) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", "#" + id);
  svg.append(use);
  return svg;
}

/** Only https links from the catalog become links. */
function safeUrl(url) {
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function sourceUrl(src) {
  if (src.type === "npm") {
    return "https://www.npmjs.com/package/" + src.package + "/v/" + encodeURIComponent(src.version);
  }
  const path = src.type === "github-release" ? "/releases/tag/" : "/tree/";
  return "https://github.com/" + src.repo + path + encodeURIComponent(src.tag);
}

const day = (iso) => dateFmt.format(new Date(iso));
const size = (bytes) =>
  bytes >= 1e6 ? (bytes / 1e6).toFixed(1) + " MB" : Math.ceil(bytes / 1e3) + " kB";
const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);
const list = (items) =>
  h(
    "ul",
    { class: "plain" },
    items.map((item) => h("li", null, item))
  );

function language(tag) {
  try {
    return languageNames.of(tag) || tag;
  } catch {
    return tag;
  }
}

function copyButton(text) {
  const btn = h("button", { type: "button", class: "copy" }, "Copy");
  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = "Copied";
    } catch {
      btn.textContent = "Select it to copy";
    }
    setTimeout(() => (btn.textContent = "Copy"), 2000);
  });
  return btn;
}

function fact(term, ...value) {
  return h("div", null, h("dt", null, term), h("dd", null, ...value));
}

/** Who the row credits: the author, and TizenShelf as the lister until the author confirms. */
function byline(author) {
  const home = safeUrl(author.url) || (author.github && "https://github.com/" + author.github);
  const name = home ? h("a", { href: home }, author.name) : author.name;
  return author.confirmed ? ["By ", name] : ["By ", name, ", listed by TizenShelf"];
}

/** How the app was checked, in words that cannot be read as more than happened. */
function checked(app) {
  if (app.badge === "community") return "Scanned automatically. Nobody has read its code.";
  return "Read by a person on " + day(app.rollout.mergedAt);
}

function appRow(app) {
  const badge = BADGES[app.badge];
  const version = versionLabel(versionOf(app));
  const iconUrl = app.icon && safeUrl(app.icon.url);
  const tile = h("span", { class: "app-icon", "aria-hidden": "true" }, app.name.charAt(0));
  if (iconUrl) {
    const img = h("img", { src: iconUrl, alt: "", width: 64, height: 64, loading: "lazy" });
    img.addEventListener("error", () => img.remove());
    tile.append(img);
  }

  const links = app.links || {};
  const named = [
    ["Website", links.homepage],
    ["Source code", links.source || sourceUrl(app.source)],
    ["Support", links.support],
    ["Privacy policy", links.privacy]
  ].filter(([, url]) => safeUrl(url));
  const year = tvYear(app.minTizen);
  const sha = app.artifact.sha256;
  const privileges = app.privileges.map((uri) => {
    const name = uri.replace(/^.*\/privilege\//, "");
    return PRIVILEGES[name] || name;
  });

  return h(
    "li",
    { class: "app " + app.badge, id: app.id },
    h(
      "details",
      null,
      h(
        "summary",
        null,
        tile,
        h(
          "span",
          { class: "app-main" },
          h("span", { class: "app-name" }, h("strong", null, app.name)),
          h("span", { class: "app-by" }, byline(app.author)),
          h("span", { class: "app-summary" }, app.summary),
          h(
            "span",
            { class: "app-meta" },
            h("span", null, capital(app.category)),
            h("span", null, KINDS[app.kind] || app.kind),
            h("span", { "data-version": versionOf(app) }, version)
          )
        ),
        h(
          "span",
          { class: "app-check" },
          h("span", { class: "badge " + app.badge }, icon(badge.icon), badge.label),
          h("span", { class: "app-checked" }, checked(app))
        )
      ),
      h(
        "div",
        { class: "app-more" },
        app.description
          ? h(
              "div",
              { class: "app-desc" },
              app.description.split(/\n\n+/).map((p) => h("p", null, p))
            )
          : null,
        h(
          "dl",
          { class: "app-facts" },
          fact(
            "Version",
            version,
            app.released ? h("span", { class: "quiet" }, ", released " + day(app.released)) : null
          ),
          fact("Runs on", year ? year + " TVs and newer" : "Tizen " + app.minTizen + " and newer"),
          app.changes ? fact("What is new", app.changes) : null,
          app.requires && app.requires.length
            ? fact("You also need", list(app.requires.map((r) => NEEDS[r] || r)))
            : null,
          fact(
            "It can use",
            privileges.length ? list(privileges) : "Nothing beyond its own screen"
          ),
          fact("Sites it talks to", app.hosts.includes("*") ? "Any site" : list(app.hosts)),
          app.languages && app.languages.length
            ? fact("Languages", app.languages.map(language).join(", "))
            : null,
          fact("Licence", app.license || "Not stated"),
          fact("Download", size(app.artifact.size)),
          fact(
            "SHA-256",
            h("code", { title: sha }, sha.slice(0, 12) + "…" + sha.slice(-4)),
            copyButton(sha)
          ),
          fact(
            "Links",
            h(
              "ul",
              { class: "links" },
              named.map(([label, url]) => h("li", null, h("a", { href: url }, label)))
            )
          )
        )
      )
    )
  );
}

let catalog = null;

function render() {
  const showAll = $("unreviewed").checked;
  const shown = catalog.apps.filter((app) => showAll || app.badge !== "community");
  const hidden = catalog.apps.length - shown.length;
  $("apps").replaceChildren(...shown.map(appRow));
  $("apps").removeAttribute("aria-busy");

  const count = $("count");
  TizenShelfCatalog.mark(count, catalog);
  count.textContent =
    catalog.apps.length === 0
      ? "The catalog has no apps yet."
      : TizenShelfCatalog.countLine(catalog) +
        ". Catalog version " +
        catalog.version +
        "." +
        (catalog.dropped
          ? " " +
            (catalog.dropped === 1 ? "1 entry" : catalog.dropped + " entries") +
            " did not match the catalog's SHA-256 and " +
            (catalog.dropped === 1 ? "is" : "are") +
            " not shown."
          : "");

  const empty = $("empty");
  empty.hidden = shown.length > 0;
  empty.textContent =
    catalog.apps.length === 0
      ? "No apps in the catalog yet."
      : "No reviewed apps yet. Turn on Show unreviewed apps to see " +
        (hidden === 1 ? "1 app." : hidden + " apps.");
  $("filters").hidden = catalog.apps.length === catalog.reviewed;
}

/** An address ending in #<app id> opens that app's row, with unreviewed apps shown if needed. */
function openFromAddress() {
  // The address is the visitor's text: it only picks one of the catalog's own ids.
  const wanted = location.hash.slice(1);
  const app = wanted && catalog.apps.find((a) => encodeURIComponent(a.id) === wanted);
  if (!app) return;
  if (app.badge === "community" && !$("unreviewed").checked) {
    $("unreviewed").checked = true;
    render();
  }
  const row = document.getElementById(app.id);
  row.querySelector("details").open = true;
  row.scrollIntoView();
}

async function load() {
  $("error").hidden = true;
  $("apps").setAttribute("aria-busy", "true");
  $("apps").replaceChildren(
    ...[0, 1, 2].map(() => h("li", { class: "app skeleton", "aria-hidden": "true" }))
  );
  $("count").textContent = "Reading the catalog…";
  try {
    catalog = await TizenShelfCatalog.load();
  } catch {
    $("apps").replaceChildren();
    $("apps").removeAttribute("aria-busy");
    $("count").textContent = "";
    $("filters").hidden = true;
    $("error").hidden = false;
    return;
  }
  render();
  openFromAddress();
}

$("unreviewed").addEventListener("change", () => catalog && render());
$("retry").addEventListener("click", load);
addEventListener("hashchange", () => catalog && openFromAddress());
load();
