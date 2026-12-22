// SPDX-License-Identifier: GPL-3.0-only
// Runs after Starlight built site-docs/dist (npm run docs). It moves the pages to site/docs, gives
// each one the site's strict content security policy, writes site/sitemap.xml, and checks that
// every link and anchor of the site resolves.
// Usage: npm run docs

import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { lastCommitDay, sitemap } from "./sitemap.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = join(ROOT, "site");
const SITE_URL = "https://tizenshelf.github.io/tizenshelf/";
const HOME = ["index.html", "apps.html", "safety.html"];
const problems = [];
const posix = (path) => path.split(sep).join("/");
const sha256 = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

// Pages cannot send headers, so the policy is a <meta>. Starlight writes a few small inline
// scripts (theme, sidebar) and style attributes (sidebar depth, icon size): each one is allowed
// by its hash, nothing else inline runs. Search runs Pagefind's WebAssembly.
const FIXED =
  "default-src 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; upgrade-insecure-requests";
const hashes = (values) => [...new Set(values)].map(sha256).join(" ");

rmSync(join(SITE, "docs"), { recursive: true, force: true });
cpSync(join(ROOT, "site-docs", "dist"), join(SITE, "docs"), { recursive: true });
const docs = readdirSync(join(SITE, "docs"), { recursive: true })
  .filter((file) => file.endsWith(".html"))
  .map((file) => join(SITE, "docs", file));
for (const file of docs) {
  const html = readFileSync(file, "utf8").replace(/<meta http-equiv="Content-Security[^>]*>/, "");
  const scripts = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)];
  const styles = [...html.matchAll(/\sstyle="([^"]*)"/g)];
  const policy = `${FIXED}; script-src 'self' 'wasm-unsafe-eval' ${hashes(scripts.map((m) => m[1]))}; style-src-attr 'unsafe-hashes' ${hashes(styles.map((m) => m[1]))}`;
  writeFileSync(
    file,
    html.replace(
      /<meta charset="utf-8"\s*\/?>/,
      (m) => `${m}<meta http-equiv="Content-Security-Policy" content="${policy}">`
    )
  );
}

// Every link and anchor inside the site must resolve; /tizenshelf/ is the site's root.
const idsOf = (file) =>
  new Set([...readFileSync(file, "utf8").matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
// (tv/ is only for the code on a TV: checked, but not in the sitemap)
for (const file of [...HOME, "tv/index.html"].map((name) => join(SITE, name)).concat(docs)) {
  for (const [, raw] of readFileSync(file, "utf8").matchAll(/\s(?:href|src)="([^"]*)"/g)) {
    const href = raw.replace(/&amp;/g, "&");
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) continue;
    const [path, frag = ""] = href.split(/#(.*)/s);
    let target = !path
      ? file
      : path.startsWith("/tizenshelf/")
        ? join(SITE, decodeURIComponent(path.slice(12)))
        : resolve(dirname(file), decodeURIComponent(path));
    if (existsSync(target) && statSync(target).isDirectory()) target = join(target, "index.html");
    if (!target.startsWith(SITE + sep) || !existsSync(target))
      problems.push(`${relative(ROOT, file)}: ${href} does not exist on the site`);
    else if (frag && target.endsWith(".html") && !idsOf(target).has(decodeURIComponent(frag)))
      problems.push(`${relative(ROOT, file)}: ${href} has no anchor`);
  }
}

// The sitemap lists every page a search engine should find, dated by the last commit to its source.
writeFileSync(
  join(SITE, "sitemap.xml"),
  sitemap([
    ...HOME.map((name) => ({
      loc: SITE_URL + (name === "index.html" ? "" : name),
      lastmod: lastCommitDay(join("site", name), ROOT)
    })),
    ...docs.map((file) => ({
      loc: SITE_URL + posix(relative(SITE, file)).replace(/(^|\/)index\.html$/, "$1"),
      lastmod: lastCommitDay(
        `:(icase)docs/${posix(relative(join(SITE, "docs"), file)).replace(/html$/, "md")}`,
        ROOT
      )
    }))
  ])
);

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  console.log(`docs: ${String(docs.length)} pages in site/docs, every link and anchor resolves`);
}
