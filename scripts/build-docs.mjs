// SPDX-License-Identifier: GPL-3.0-only
// Runs after Astro built the site into site-docs/dist (npm run docs). It gives each page the
// site's strict content security policy, writes sitemap.xml, and checks what search engines read
// and that every link and anchor resolves. When it fails, each line names the page and the fault.
// Usage: npm run docs

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { lastCommitDay, sitemap } from "./sitemap.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = join(ROOT, "site-docs", "dist");
const BASE = "/tizenshelf/";
const SITE_URL = "https://tizenshelf.github.io" + BASE;
const problems = [];
const posix = (path) => path.split(sep).join("/");
const sha256 = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

// Starlight's own sitemap has the addresses before the next line; the one written below has all.
for (const file of ["sitemap-index.xml", "sitemap-0.xml"])
  rmSync(join(SITE, file), { force: true });
// Astro writes the list of documents as docs.html; its address is docs/. So is tv/, which is in the
// code on the TV.
for (const name of ["docs", "tv"]) {
  mkdirSync(join(SITE, name), { recursive: true });
  if (existsSync(join(SITE, `${name}.html`)))
    renameSync(join(SITE, `${name}.html`), join(SITE, name, "index.html"));
}

// Pages cannot send headers, so the policy is a <meta>. The few small inline scripts and style
// attributes are allowed by their hash, nothing else inline runs. The documents' search runs
// Pagefind's WebAssembly.
const FIXED =
  "default-src 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; upgrade-insecure-requests";
const hashes = (values) => [...new Set(values)].map(sha256).join(" ");
const withPolicy = (html, search) => {
  const scripts = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)];
  const styles = [...html.matchAll(/\sstyle="([^"]*)"/g)];
  const policy = [
    FIXED,
    `script-src 'self' ${search ? "'wasm-unsafe-eval' " : ""}${hashes(scripts.map((m) => m[1]))}`,
    ...(styles.length ? [`style-src-attr 'unsafe-hashes' ${hashes(styles.map((m) => m[1]))}`] : [])
  ].join("; ");
  return html.replace(
    /<meta charset="utf-8"\s*\/?>/,
    (m) => `${m}<meta http-equiv="Content-Security-Policy" content="${policy}">`
  );
};

const files = readdirSync(SITE, { recursive: true })
  .filter((file) => file.endsWith(".html"))
  .map(posix);
const pages = new Map();
for (const file of files) {
  const html = readFileSync(join(SITE, file), "utf8")
    .replaceAll(`${BASE}docs.html`, `${BASE}docs/`)
    .replaceAll("sitemap-index.xml", "sitemap.xml");
  if (html.includes("Content-Security-Policy")) throw new Error(`${file}: built twice`);
  pages.set(file, withPolicy(html, file.startsWith("docs/")));
  writeFileSync(join(SITE, file), pages.get(file));
}

// What search engines and link previews read.
const meta = (html, key) =>
  new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`).exec(html)?.[1];
const seen = new Map();
for (const [file, html] of pages) {
  const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "";
  const description = meta(html, "description") ?? "";
  if (html.match(/<h1[\s>]/g)?.length !== 1) problems.push(`${file}: not one h1`);
  for (const [what, text, most] of [
    ["title", title, 60],
    ["description", description, 155]
  ]) {
    if (!text || text.length > most)
      problems.push(
        `${file}: a ${what} of ${String(text.length)} characters, not 1 to ${String(most)}`
      );
    if (seen.has(text)) problems.push(`${file}: the ${what} of ${seen.get(text)}`);
    seen.set(text, file);
  }
  if (file.startsWith("docs/")) continue; // Starlight writes theirs, without a picture
  for (const key of ["og:title", "og:description", "og:image", "og:url", "twitter:card"])
    if (!meta(html, key)) problems.push(`${file}: no ${key}`);
}

// The sitemap lists every page a search engine should find, dated by the last commit to its
// source. An app's page changes with the catalog, so it has no date.
const sourceOf = (file) => {
  if (file.startsWith("docs/")) return `:(icase)${file.replace(/html$/, "md")}`;
  if (file.startsWith("apps/")) return "";
  return `site-docs/src/pages/${file.replace(/html$/, "astro")}`;
};
writeFileSync(
  join(SITE, "sitemap.xml"),
  sitemap(
    files
      .filter((file) => !["404.html", "tv/index.html"].includes(file))
      .sort()
      .map((file) => ({
        loc: SITE_URL + file.replace(/(^|\/)index\.html$/, "$1"),
        lastmod: sourceOf(file) && lastCommitDay(sourceOf(file), ROOT)
      }))
  )
);

// Every link, picture and anchor inside the site must resolve.
const idsOf = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const ids = new Map([...pages].map(([file, html]) => [file, idsOf(html)]));
for (const [file, html] of pages) {
  for (const [, raw] of html.matchAll(/\s(?:href|src|srcset)="([^"]*)"/g)) {
    const href = raw.replace(/&amp;/g, "&");
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) continue;
    const [path, frag = ""] = href.split(/#(.*)/s);
    let target = !path
      ? join(SITE, file)
      : path.startsWith(BASE)
        ? join(SITE, decodeURIComponent(path.slice(BASE.length)))
        : resolve(dirname(join(SITE, file)), decodeURIComponent(path));
    if (existsSync(target) && statSync(target).isDirectory()) target = join(target, "index.html");
    const name = posix(relative(SITE, target));
    if (name.startsWith("..") || !existsSync(target))
      problems.push(`${file}: ${href} does not exist on the site`);
    else if (frag && pages.has(name) && !ids.get(name).has(decodeURIComponent(frag)))
      problems.push(`${file}: ${href} has no anchor`);
  }
}

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  console.log(
    `site: ${String(files.length)} pages in site-docs/dist, every link and anchor resolves`
  );
}
