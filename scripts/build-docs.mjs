// SPDX-License-Identifier: GPL-3.0-only
// Renders docs/*.md into site/docs/*.html and writes site/sitemap.xml, then checks every link and anchor
// of the site. Exits 1 on a broken link, a page missing from the navigation, or a script or
// inline style in a docs page (the pages must work without scripts and under a strict CSP).
// Usage: node scripts/build-docs.mjs

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";
import { lastCommitDay, sitemap } from "./sitemap.mjs";
import { stripTags } from "./strip-tags.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = join(ROOT, "docs");
const SITE = join(ROOT, "site");
const OUT = join(SITE, "docs");
const REPO = "https://github.com/tizenshelf/tizenshelf";
const SITE_URL = "https://tizenshelf.github.io/tizenshelf/";
const BASE = SITE_URL + "docs/";

// The navigation, in reading order. A listed file that does not exist yet is left out; a file in
// docs/ that is not listed fails the build, so no page goes missing from the navigation.
const NAV = [
  {
    group: "Use TizenShelf",
    files: [
      "index.md",
      "getting-started.md",
      "using-the-store.md",
      "tizenbrew.md",
      "trust.md",
      "security-model.md",
      "troubleshooting.md",
      "glossary.md"
    ]
  },
  {
    group: "Build and contribute",
    files: ["developers.md", "architecture.md", "ci.md", "TRANSLATING.md", "handoff.md"]
  },
  { group: "Security", files: ["threat-model.md"] }
];

// Shorter names for the navigation, where the page's own title is long.
const NAV_LABEL = { "index.md": "Overview", "handoff.md": "Certificate handoff" };

const problems = [];

const escapeHtml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** At most 155 characters, cut at a word: longer descriptions are cut by search engines. */
const clip = (text) =>
  text.length <= 155
    ? text
    : text
        .slice(0, 154)
        .replace(/\s+\S*$/, "")
        .replace(/[,;:]$/, "") + "…";
/** GitHub's heading anchors, so a link works on GitHub and on the site alike. */
const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
const pageName = (file) =>
  file === "index.md" ? "index.html" : basename(file, ".md").toLowerCase() + ".html";
const posix = (path) => path.split(sep).join("/");

/** Where a link in docs/<from> points on the site: another page, a site file, or GitHub. */
function rewrite(href, from) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//") || href.startsWith("#")) {
    return href;
  }
  const at = href.indexOf("#");
  const path = at < 0 ? href : href.slice(0, at);
  const frag = at < 0 ? "" : href.slice(at);
  const target = resolve(DOCS, decodeURIComponent(path));
  if (!existsSync(target)) {
    problems.push(`docs/${from}: ${href} does not exist`);
    return href;
  }
  if (dirname(target) === DOCS && target.endsWith(".md")) return pageName(basename(target)) + frag;
  if (target.startsWith(SITE + sep)) return posix(relative(OUT, target)) + frag;
  const inRepo = posix(relative(ROOT, target));
  if (inRepo.startsWith("..")) {
    problems.push(`docs/${from}: ${href} is outside the repository`);
    return href;
  }
  return `${REPO}/${statSync(target).isDirectory() ? "tree" : "blob"}/main/${inRepo}${frag}`;
}

const NOTE_ICON =
  '<svg class="note-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/></svg>';

/** Renders one Markdown file; returns its title, description, outline and body. */
function render(file, source) {
  let title = "";
  const outline = [];
  const used = new Map();
  const marked = new Marked({
    gfm: true,
    walkTokens(token) {
      if (token.type === "link" || token.type === "image") token.href = rewrite(token.href, file);
    },
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const text = stripTags(inner);
        if (depth === 1) {
          title = title || text;
          return `<h1>${inner}</h1>\n`;
        }
        let id = slug(text);
        const seen = used.get(id) ?? 0;
        used.set(id, seen + 1);
        if (seen) id += "-" + String(seen);
        if (depth === 2) outline.push({ id, text });
        return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
      },
      blockquote({ tokens }) {
        return `<div class="note" role="note">${NOTE_ICON}<div>${this.parser.parse(tokens)}</div></div>\n`;
      },
      image({ href, title: tip, text }) {
        const caption = tip ? ` title="${escapeHtml(tip)}"` : "";
        // The screens are 1600x900 with an 800 px twin: sized, so the page does not jump.
        const screen = /^(.*\/assets\/screens\/[a-z-]+)-1600\.jpg$/.exec(href);
        const size = screen
          ? ` srcset="${escapeHtml(screen[1])}-800.jpg 800w, ${escapeHtml(href)} 1600w" sizes="(max-width: 900px) 100vw, 860px" width="1600" height="900"`
          : "";
        return `<img src="${escapeHtml(href)}"${size} alt="${escapeHtml(text)}"${caption} loading="lazy" decoding="async" />`;
      }
    }
  });
  const body = marked
    .parse(source)
    .replace(/<!-- downloads -->[\s\S]*?<!-- \/downloads -->/g, DOWNLOADS)
    .replace(/<table>([\s\S]*?)<\/table>/g, (whole, inner) => {
      // Each cell carries its column's name, so a phone can show a row as a short list.
      const names = [...inner.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => stripTags(m[1]));
      const rows = inner.replace(/<tr>([\s\S]*?)<\/tr>/g, (row, cells) => {
        let i = 0;
        return (
          "<tr>" +
          cells.replace(/<td/g, () => `<td data-label="${escapeHtml(names[i++] ?? "")}"`) +
          "</tr>"
        );
      });
      return `<div class="table" tabindex="0"><table>${rows}</table></div>`;
    });
  const lead = marked.lexer(source).find((token) => token.type === "paragraph");
  const description = lead ? clip(stripTags(marked.parseInline(lead.text))) : "";
  if (!title) problems.push(`docs/${file}: no "# " title`);
  return { title, description, outline, body };
}

// The download list, one component for the home page and the docs. A docs page marks the place
// with <!-- downloads --> ... <!-- /downloads --> around a Markdown list for GitHub's view; the
// home, Safety and Apps pages carry a copy between the same markers, and the build fails when one
// differs.
const DOWNLOADS = readFileSync(join(ROOT, "scripts", "downloads.html"), "utf8").trim();
{
  const squash = (text) =>
    text
      .replace(/\s*([<>])\s*/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  for (const name of ["index.html", "safety.html", "apps.html"]) {
    const html = readFileSync(join(SITE, name), "utf8");
    const copy = /<!-- downloads -->([\s\S]*?)<!-- \/downloads -->/.exec(html);
    if (!copy || squash(copy[1]) !== squash(DOWNLOADS))
      problems.push(`site/${name}: the download list differs from scripts/downloads.html`);
  }
}

// The mark is the site's own file: an <img> keeps the page free of inline styles and ids.
const MARK = '<img src="../assets/mark.svg" width="32" height="32" alt="" />';

function navList(pages, current) {
  return NAV.map(({ group }) => {
    const items = pages
      .filter((page) => page.group === group)
      .map((page) => {
        const here = page.file === current ? ' aria-current="page"' : "";
        return `<li><a href="${page.out}"${here}>${escapeHtml(NAV_LABEL[page.file] ?? page.title)}</a></li>`;
      });
    return items.length
      ? `<li><span class="group">${escapeHtml(group)}</span><ol>${items.join("")}</ol></li>`
      : "";
  }).join("");
}

function template(page, pages) {
  const at = pages.indexOf(page);
  const prev = pages[at - 1];
  const next = pages[at + 1];
  const isIndex = page.file === "index.md";
  const fullTitle = isIndex ? page.title : `${page.title} · TizenShelf docs`;
  const outline =
    page.outline.length >= 5
      ? `<nav class="outline" aria-labelledby="outline-h"><h2 id="outline-h">On this page</h2><ol>${page.outline
          .map((item) => `<li><a href="#${item.id}">${escapeHtml(item.text)}</a></li>`)
          .join("")}</ol></nav>`
      : "";
  const step = (to, label, cls) =>
    to
      ? `<a class="step ${cls}" href="${to.out}"><span>${label}</span>${escapeHtml(to.title)}</a>`
      : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(fullTitle)}</title>
<meta name="description" content="${escapeHtml(page.description)}" />
<meta name="color-scheme" content="dark light" />
<meta name="theme-color" content="#0d0c0b" media="(prefers-color-scheme: dark)" />
<meta name="theme-color" content="#faf8f6" media="(prefers-color-scheme: light)" />
<link rel="canonical" href="${BASE}${isIndex ? "" : page.out}" />
<meta property="og:type" content="article" />
<meta property="og:url" content="${BASE}${isIndex ? "" : page.out}" />
<meta property="og:title" content="${escapeHtml(fullTitle)}" />
<meta property="og:description" content="${escapeHtml(page.description)}" />
<meta property="og:image" content="${SITE_URL}assets/og.jpg" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="icon" href="../assets/mark.svg" type="image/svg+xml" />
<link rel="preload" href="../assets/fonts/Overpass-latin.woff2" as="font" type="font/woff2" crossorigin />
<link rel="stylesheet" href="../assets/docs.css" />
</head>
<body>
<a class="vn-skip" href="#main">Skip to content</a>
<header class="vn-wrap vn-top">
<a class="vn-brand" href="../" aria-label="TizenShelf home">${MARK}TizenShelf</a>
<nav aria-label="Site"><ul><li><a href="../apps.html">Apps</a></li><li><a href="../safety.html">Safety</a></li><li><a href="../#install">Install</a></li><li><a href="./"${isIndex ? ' aria-current="page"' : ""}>Docs</a></li><li><a href="${REPO}">GitHub</a></li></ul></nav>
</header>
<div class="vn-wrap docs">
<details class="pages-m"><summary>All pages</summary><nav aria-label="Docs pages"><ol class="line">${navList(pages, page.file)}</ol></nav></details>
<nav class="side" aria-label="Docs pages"><ol class="line">${navList(pages, page.file)}</ol></nav>
<main id="main">
<article class="doc">
${page.body.replace(/(<\/h1>\n(?:<p>[\s\S]*?<\/p>\n)?)/, `$1${outline}`)}
</article>
<nav class="steps" aria-label="Previous and next page">${step(prev, "Previous", "prev")}${step(next, "Next", "next")}</nav>
<p class="edit"><a href="${REPO}/blob/main/docs/${page.file}">Edit this page on GitHub</a></p>
</main>
</div>
<footer class="vn-wrap foot">
<div class="row"><a class="vn-brand" href="../" aria-label="TizenShelf home">${MARK}TizenShelf</a>
<ul><li><a href="${REPO}">Source</a></li><li><a href="https://github.com/tizenshelf/tizenshelf-catalog">Catalog</a></li><li><a href="${REPO}/blob/main/SECURITY.md">Security policy</a></li><li><a href="${REPO}/blob/main/CONTRIBUTING.md">Contributing</a></li><li><a href="https://github.com/tizenshelf">TizenShelf on GitHub</a></li></ul></div>
<p>Free software under the <a href="${REPO}/blob/main/LICENSE">GNU General Public License 3.0</a>. Not affiliated with Samsung. No cookies, no tracking. Set in Overpass, under the SIL Open Font License.</p>
</footer>
</body>
</html>
`;
}

/** Every relative link and anchor of the HTML files must resolve inside site/. */
function checkLinks(files) {
  const ids = new Map();
  const idsOf = (file) => {
    if (!ids.has(file)) {
      const html = readFileSync(file, "utf8");
      ids.set(file, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
    }
    return ids.get(file);
  };
  for (const file of files) {
    const html = readFileSync(file, "utf8");
    const name = posix(relative(ROOT, file));
    for (const [, raw] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const href = raw.replace(/&amp;/g, "&");
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("/")) continue;
      const at = href.indexOf("#");
      const path = at < 0 ? href : href.slice(0, at);
      const frag = at < 0 ? "" : decodeURIComponent(href.slice(at + 1));
      let target = path ? resolve(dirname(file), decodeURIComponent(path)) : file;
      if (path.endsWith("/") || (existsSync(target) && statSync(target).isDirectory())) {
        target = join(target, "index.html");
      }
      if (!target.startsWith(SITE + sep) || !existsSync(target)) {
        problems.push(`${name}: ${href} does not exist on the site`);
      } else if (frag && target.endsWith(".html") && !idsOf(target).has(frag)) {
        problems.push(`${name}: ${href} has no anchor #${frag}`);
      }
    }
  }
}

const listed = NAV.flatMap(({ group, files }) => files.map((file) => ({ group, file })));
for (const file of readdirSync(DOCS)) {
  if (file.endsWith(".md") && !listed.some((item) => item.file === file)) {
    problems.push(`docs/${file} is not in the navigation of scripts/build-docs.mjs`);
  }
}
const pages = listed
  .filter(({ file }) => existsSync(join(DOCS, file)))
  .map(({ group, file }) => ({
    group,
    file,
    out: pageName(file),
    ...render(file, readFileSync(join(DOCS, file), "utf8"))
  }));

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const page of pages) {
  const html = template(page, pages);
  if (/<script|\sstyle=/i.test(html)) problems.push(`docs/${page.file}: a script or inline style`);
  writeFileSync(join(OUT, page.out), html);
}
// The sitemap lists every page a search engine should find; the 404 page is not one.
writeFileSync(
  join(SITE, "sitemap.xml"),
  sitemap([
    ...["index.html", "apps.html", "safety.html"].map((name) => ({
      loc: SITE_URL + (name === "index.html" ? "" : name),
      lastmod: lastCommitDay(join("site", name), ROOT)
    })),
    ...pages.map((page) => ({
      loc: BASE + (page.file === "index.md" ? "" : page.out),
      lastmod: lastCommitDay(join("docs", page.file), ROOT)
    }))
  ])
);

checkLinks([
  join(SITE, "index.html"),
  join(SITE, "apps.html"),
  join(SITE, "safety.html"),
  ...pages.map((page) => join(OUT, page.out))
]);

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  console.log(`docs: ${String(pages.length)} pages in site/docs, every link and anchor resolves`);
}
