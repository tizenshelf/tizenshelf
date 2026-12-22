// SPDX-License-Identifier: GPL-3.0-only
// The website: the pages of src/pages/ and, with Starlight, docs/**/*.md under docs/, with search.
// Build: npm run docs. Preview with reload while you write: npm run docs:dev.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import { satteri } from "@astrojs/markdown-satteri";
import { filesHtml } from "./src/lib/installers.mjs";
import { BASE, REPO } from "./src/lib/site.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = join(ROOT, "docs");
const SITE = join(ROOT, "site");

// The list beside each document, in reading order. docs/index.md lists every document.
const NAV = {
  "Use it": {
    "getting-started": "Getting started",
    compatibility: "Which TVs work",
    "using-the-store": "Using the store",
    troubleshooting: "Troubleshooting",
    tizenbrew: "TizenBrew modules",
    privacy: "Privacy"
  },
  "Build on it": {
    developers: "Add your app",
    architecture: "Architecture",
    translating: "Translate",
    index: "All documents"
  }
};

const slugOf = (file) =>
  relative(DOCS, file).split(sep).join("/").replace(/\.md$/, "").toLowerCase();
const all = readFileSync(join(DOCS, "index.md"), "utf8");
const unlisted = readdirSync(DOCS, { recursive: true })
  .map((file) => file.split(sep).join("/"))
  .filter((file) => file.endsWith(".md") && file !== "index.md" && !all.includes(`](${file}`));
if (unlisted.length) throw new Error(`docs/index.md does not list ${unlisted.join(", ")}`);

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
    return `${BASE}docs/${slug === "index" ? "" : slug + ".html"}${frag}`;
  }
  if (target.startsWith(SITE + sep))
    return `${BASE}${relative(SITE, target).split(sep).join("/")}${frag}`;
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
          value: filesHtml()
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
  publicDir: "../site",
  // apps.html and docs/using-the-store.html, as before Astro, so old addresses keep working.
  build: { format: "file", inlineStylesheets: "never" },
  trailingSlash: "ignore",
  // Astro's own default also takes a line break between a word and a link away.
  compressHTML: true,
  // Scripts are files too: the pages' policy allows an inline script only by its hash.
  vite: {
    build: { assetsInlineLimit: 0 },
    // the store's sources, which the pages read, name the core package that way
    resolve: { alias: { "@tizenshelf/core/dist": join(ROOT, "packages/core/src") } }
  },
  // Prism marks code with classes for the theme to colour; other highlighters write inline styles.
  markdown: { processor: satteri({ mdastPlugins: [fitDocs] }), syntaxHighlight: "prism" },
  integrations: [
    starlight({
      title: "TizenShelf",
      description: "How to set up TizenShelf, use the store, and build and check it.",
      favicon: "/assets/mark.svg",
      editLink: { baseUrl: `${REPO}/edit/main/docs/` },
      customCss: ["./src/site.css", "./src/docs/docs.css"],
      // The site's bar and foot round one list and one column.
      components: Object.fromEntries(
        [
          "ContentPanel",
          "Footer",
          "Header",
          "PageFrame",
          "PageTitle",
          "Sidebar",
          "ThemeProvider",
          "TwoColumnContent"
        ].map((name) => [name, `./src/docs/${name}.astro`])
      ),
      tableOfContents: false,
      // The site's own font, loaded early so the text does not move when it arrives.
      head: [
        {
          tag: "link",
          attrs: {
            rel: "preload",
            href: `${BASE}assets/fonts/Overpass-latin.woff2`,
            as: "font",
            type: "font/woff2",
            crossorigin: ""
          }
        }
      ],
      markdown: { processedDirs: ["../docs"], headingLinks: false },
      expressiveCode: false,
      disable404Route: true,
      sidebar: Object.entries(NAV).map(([label, pages]) => ({
        label,
        items: Object.entries(pages).map(([slug, name]) => ({
          slug: slug === "index" ? "docs" : `docs/${slug}`,
          label: name
        }))
      }))
    })
  ]
});
