// SPDX-License-Identifier: GPL-3.0-only
// The documentation site: Starlight renders docs/**/*.md into site/docs/, with search.
// Build: npm run docs. Preview with reload while you write: npm run docs:dev.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import { satteri } from "@astrojs/markdown-satteri";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = join(ROOT, "docs");
const SITE = join(ROOT, "site");
const REPO = "https://github.com/tizenshelf/tizenshelf";
const BASE = "/tizenshelf/docs";

// The sidebar, in reading order. Every document in docs/ must be listed here.
const NAV = {
  "Use TizenShelf": [
    "index",
    "getting-started",
    "compatibility",
    "using-the-store",
    "troubleshooting",
    "tizenbrew",
    "privacy",
    "versioning"
  ],
  "Make apps": ["developers"],
  "Work on the code": [
    "architecture",
    "flows/install-an-app",
    "flows/update-the-store",
    "flows/catalog-check",
    "design",
    "translating",
    "ci",
    "handoff",
    "glossary"
  ],
  Security: ["trust", "security-model", "security/threat-model", "security/trust-recovery"]
};
const LABEL = { index: "All documents", handoff: "Certificate handoff" };

const slugOf = (file) =>
  relative(DOCS, file).split(sep).join("/").replace(/\.md$/, "").toLowerCase();
const listed = Object.values(NAV).flat();
const unlisted = readdirSync(DOCS, { recursive: true })
  .filter((file) => file.endsWith(".md"))
  .map((file) => slugOf(join(DOCS, file)))
  .filter((slug) => !listed.includes(slug));
if (unlisted.length)
  throw new Error(`docs not in the sidebar of site-docs/astro.config.mjs: ${unlisted.join(", ")}`);

// The download list of the home page, in place of the Markdown list between the same markers.
const DOWNLOADS = readFileSync(join(ROOT, "scripts", "downloads.html"), "utf8");

// The home, Safety and Apps pages carry a copy between the same markers; it must not differ.
const squash = (text) =>
  text
    .replace(/\s*([<>])\s*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
for (const name of ["index.html", "apps.html", "safety.html"]) {
  const copy = /<!-- downloads -->([\s\S]*?)<!-- \/downloads -->/.exec(
    readFileSync(join(SITE, name), "utf8")
  );
  if (squash(copy?.[1] ?? "") !== squash(DOWNLOADS))
    throw new Error(`site/${name}: the download list differs from scripts/downloads.html`);
}

/** Links in docs/ work on GitHub; this points them at the same thing on the site. */
function siteLink(url, file) {
  const [path, frag = ""] = url.split(/(?=#)/);
  const target = resolve(dirname(file), decodeURIComponent(path));
  const inRepo = relative(ROOT, target).split(sep).join("/");
  if (!existsSync(target) || inRepo.startsWith("..")) {
    throw new Error(`${relative(ROOT, file)}: ${url} is not a file of the repository`);
  }
  if (target.startsWith(DOCS + sep) && target.endsWith(".md")) {
    const slug = slugOf(target);
    return `${BASE}/${slug === "index" ? "" : slug + ".html"}${frag}`;
  }
  if (target.startsWith(SITE + sep))
    return `/tizenshelf/${relative(SITE, target).split(sep).join("/")}${frag}`;
  return `${REPO}/${statSync(target).isDirectory() ? "tree" : "blob"}/main/${inRepo}${frag}`;
}

/** The documents stay plain GitHub Markdown; this fits them to the site. */
const fitDocs = ({ fileURL }) => {
  if (!fileURL?.pathname.startsWith(DOCS.split(sep).join("/") + "/")) return null;
  const file = fileURLToPath(fileURL);
  let inDownloads = false;
  return {
    name: "fit-docs",
    // Starlight shows the title; the "# " line is for GitHub.
    heading(node, ctx) {
      if (node.depth === 1) ctx.removeNode(node);
    },
    link(node, ctx) {
      if (!/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(node.url))
        ctx.setProperty(node, "url", siteLink(node.url, file));
    },
    html(node, ctx) {
      // scripts/build-docs.mjs allows every inline script and style of a page by its hash.
      if (/<script|\sstyle=/i.test(node.value))
        throw new Error(`${relative(ROOT, file)}: a script or inline style`);
      if (node.value.trim() === "<!-- downloads -->") {
        inDownloads = true;
        ctx.replaceNode(node, {
          type: "html",
          value: `<div class="not-content">${DOWNLOADS}</div>`
        });
      } else if (node.value.trim() === "<!-- /downloads -->") {
        inDownloads = false;
        ctx.removeNode(node);
      }
    },
    list(node, ctx) {
      if (inDownloads) ctx.removeNode(node);
    },
    // The site has no diagram renderer: a diagram's source would show as text.
    code(node) {
      if (node.lang === "mermaid") throw new Error(`${relative(ROOT, file)}: a Mermaid diagram`);
    }
  };
};

export default defineConfig({
  site: "https://tizenshelf.github.io",
  base: BASE,
  // Built inside this folder, where its packages resolve; scripts/build-docs.mjs moves it to site/docs.
  outDir: "./dist",
  // using-the-store.html, as before Starlight, so old addresses keep working.
  build: { format: "file", inlineStylesheets: "never" },
  trailingSlash: "ignore",
  // Prism marks code with classes for the theme to colour; other highlighters write inline styles.
  markdown: { processor: satteri({ mdastPlugins: [fitDocs] }), syntaxHighlight: "prism" },
  integrations: [
    starlight({
      title: "TizenShelf docs",
      description: "How to set up TizenShelf, use the store, and build and check it.",
      favicon: "../assets/mark.svg",
      logo: { src: "../site/assets/mark.svg", alt: "" },
      social: [{ icon: "github", label: "GitHub", href: REPO }],
      editLink: { baseUrl: `${REPO}/edit/main/docs/` },
      customCss: ["./src/evening.css"],
      // The site's own font, loaded early so the text does not move when it arrives.
      head: [
        {
          tag: "link",
          attrs: {
            rel: "preload",
            href: "/tizenshelf/assets/fonts/Overpass-latin.woff2",
            as: "font",
            type: "font/woff2",
            crossorigin: ""
          }
        }
      ],
      markdown: { processedDirs: ["../docs"] },
      expressiveCode: false,
      disable404Route: true,
      sidebar: [
        { label: "TizenShelf home", link: "https://tizenshelf.github.io/tizenshelf/" },
        ...Object.entries(NAV).map(([label, slugs]) => ({
          label,
          items: slugs.map((slug) => (LABEL[slug] ? { slug, label: LABEL[slug] } : slug))
        }))
      ]
    })
  ]
});
