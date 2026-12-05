// SPDX-License-Identifier: GPL-3.0-only
// The Apps page: reads the live catalog in the browser and lists its apps. Every entry file is
// checked against the sha256 the catalog's targets list gives it; one that differs is left out.
// The Sigstore signatures are checked by the TV, not here.
"use strict";

const MIRRORS = [
  "https://tizenshelf.github.io/tizenshelf-catalog/",
  "https://cdn.jsdelivr.net/gh/tizenshelf/tizenshelf-catalog@gh-pages/"
];

const BADGES = {
  verified: { label: "Verified", icon: "i-shield", rank: 0 },
  reviewed: { label: "Reviewed", icon: "i-shield-o", rank: 1 },
  community: { label: "Not reviewed", icon: "i-eye", rank: 2 }
};

const KINDS = {
  wgt: "TV app",
  "tizenbrew-app": "TizenBrew app",
  "tizenbrew-mods": "Site modification",
  "tizenbrew-service": "TizenBrew service"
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

/** The catalog's apps whose files match their sha256, and how many did not. */
async function loadCatalog() {
  const timestamp = json(await fetchBytes("timestamp.json")).signed;
  const meta = timestamp.meta["targets.json"];
  const targetsBuf = await fetchBytes(meta.version + ".targets.json");
  if ((await sha256(targetsBuf)) !== meta.hashes.sha256) {
    throw new Error("the targets file does not match the timestamp");
  }
  const targets = json(targetsBuf).signed.targets;
  const names = Object.keys(targets).filter((name) => name !== "revocations.json");
  const results = await Promise.all(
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
  const apps = results.filter((app) => app && BADGES[app.badge]);
  apps.sort(
    (a, b) => BADGES[a.badge].rank - BADGES[b.badge].rank || a.name.localeCompare(b.name, "en")
  );
  return { apps, dropped: names.length - apps.length, version: meta.version };
}

function sourceOf(src) {
  if (src.type === "npm") {
    return {
      version: src.version,
      label: src.package + "@" + src.version,
      url: "https://www.npmjs.com/package/" + src.package + "/v/" + encodeURIComponent(src.version)
    };
  }
  const path = src.type === "github-release" ? "/releases/tag/" : "/tree/";
  return {
    version: src.tag,
    label: src.repo + " at " + src.tag,
    url: "https://github.com/" + src.repo + path + encodeURIComponent(src.tag)
  };
}

function size(bytes) {
  return bytes >= 1e6 ? (bytes / 1e6).toFixed(1) + " MB" : Math.ceil(bytes / 1e3) + " kB";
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

function appCard(app) {
  const badge = BADGES[app.badge];
  const src = sourceOf(app.source);
  const approved =
    app.rollout.approvedBy === "human"
      ? "Listing approved by a person on " + dateFmt.format(new Date(app.rollout.mergedAt))
      : "Listing checked automatically";
  const iconUrl = app.icon && safeUrl(app.icon.url);
  const tile = h("span", { class: "app-icon" }, app.name.charAt(0));
  if (iconUrl) {
    const img = h("img", { src: iconUrl, alt: "", width: 64, height: 64, loading: "lazy" });
    img.addEventListener("error", () => img.remove());
    tile.append(img);
  }

  const author = app.author.github
    ? h("a", { href: "https://github.com/" + app.author.github }, app.author.name)
    : app.author.name;
  const hosts = app.hosts.includes("*")
    ? "Any site"
    : h(
        "ul",
        { class: "plain" },
        app.hosts.map((host) => h("li", null, host))
      );
  const privileges = app.privileges.length
    ? h(
        "ul",
        { class: "plain" },
        app.privileges.map((uri) => {
          const name = uri.replace(/^.*\/privilege\//, "");
          return h("li", { title: uri }, PRIVILEGES[name] || name);
        })
      )
    : "Nothing beyond its own screen";
  const links = Object.entries(app.links || {})
    .filter(([key, url]) => key !== "source" && safeUrl(url))
    .map(([, url]) => h("a", { href: url }, new URL(url).host));
  const sha = app.artifact.sha256;

  return h(
    "li",
    { class: "app " + app.badge },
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
          h(
            "span",
            { class: "app-name" },
            h("strong", null, app.name),
            h("span", { class: "app-version" }, src.version)
          ),
          h("span", { class: "app-summary" }, app.summary),
          h(
            "span",
            { class: "app-meta" },
            [app.category.charAt(0).toUpperCase() + app.category.slice(1), KINDS[app.kind]]
              .filter(Boolean)
              .join(" · ")
          ),
          h("span", { class: "app-meta" }, approved)
        ),
        h("span", { class: "badge " + app.badge }, icon(badge.icon), badge.label)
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
          fact("Source", h("a", { href: src.url }, src.label)),
          fact("Package", size(app.artifact.size)),
          fact(
            "sha256",
            h("code", { title: sha }, sha.slice(0, 12) + "…" + sha.slice(-4)),
            " ",
            copyButton(sha)
          ),
          fact("It can use", privileges),
          fact("Sites it talks to", hosts),
          fact("Licence", app.license || "Not stated"),
          fact("Author", author),
          links.length ? fact("Links", ...links.flatMap((a, i) => (i ? [", ", a] : [a]))) : null
        )
      )
    )
  );
}

let catalog = null;

function render() {
  const showAll = $("unreviewed").checked;
  const list = $("apps");
  const shown = catalog.apps.filter((app) => showAll || app.badge !== "community");
  const hidden = catalog.apps.length - shown.length;
  list.replaceChildren(...shown.map(appCard));
  list.removeAttribute("aria-busy");

  const reviewed = catalog.apps.length - catalog.apps.filter((a) => a.badge === "community").length;
  $("count").textContent =
    catalog.apps.length === 0
      ? "The catalog has no apps yet."
      : reviewed +
        (reviewed === 1 ? " reviewed app, " : " reviewed apps, ") +
        (catalog.apps.length - reviewed) +
        " not reviewed. Catalog version " +
        catalog.version +
        "." +
        (catalog.dropped
          ? " " +
            catalog.dropped +
            (catalog.dropped === 1 ? " entry" : " entries") +
            " did not match the catalog's sha256 and " +
            (catalog.dropped === 1 ? "is" : "are") +
            " not shown."
          : "");

  const empty = $("empty");
  empty.hidden = shown.length > 0;
  empty.textContent =
    catalog.apps.length === 0
      ? "No apps in the catalog yet. Propose the first one."
      : "No reviewed apps yet. Turn on Show unreviewed apps to see " +
        hidden +
        (hidden === 1 ? " app." : " apps.");
  $("filters").hidden = catalog.apps.length === reviewed;
}

async function load() {
  $("error").hidden = true;
  $("apps").setAttribute("aria-busy", "true");
  $("apps").replaceChildren(
    ...[0, 1, 2].map(() => h("li", { class: "app skeleton", "aria-hidden": "true" }))
  );
  $("count").textContent = "Reading the catalog…";
  try {
    catalog = await loadCatalog();
    render();
  } catch {
    $("apps").replaceChildren();
    $("apps").removeAttribute("aria-busy");
    $("count").textContent = "";
    $("filters").hidden = true;
    $("error").hidden = false;
  }
}

$("unreviewed").addEventListener("change", () => catalog && render());
$("retry").addEventListener("click", load);
load();
