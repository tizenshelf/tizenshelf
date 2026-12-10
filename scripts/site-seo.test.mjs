// SPDX-License-Identifier: GPL-3.0-only
// What search engines read from the site's pages: one h1, a short unique title and description,
// the preview tags, the home page's structured data, and the sitemap the docs build writes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { lastCommitDay, sitemap } from "./sitemap.mjs";
import { stripTags } from "./strip-tags.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => readFileSync(path.join(repo, "site", name), "utf8");
const PAGES = ["index.html", "apps.html", "safety.html", "404.html"];
const meta = (html, key) =>
  new RegExp(`<meta\\s+(?:name|property)="${key}"\\s+content="([^"]*)"`).exec(html)?.[1];
const text = (html) => stripTags(html).replace(/\s+/g, " ").trim();
const ldOf = (html) =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) =>
    JSON.parse(m[1])
  );

test("each page has one h1, a short unique title and description, and preview tags", () => {
  const seen = new Set();
  for (const name of PAGES) {
    const html = read(name);
    assert.equal(html.match(/<h1[\s>]/g)?.length, 1, `${name}: one h1`);
    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "";
    const description = meta(html, "description") ?? "";
    assert.ok(title && title.length <= 60, `${name}: title of at most 60 characters`);
    assert.ok(description && description.length <= 155, `${name}: description of at most 155`);
    for (const value of [title, description]) {
      assert.ok(!seen.has(value), `${name}: "${value}" is used twice`);
      seen.add(value);
    }
    for (const key of ["og:title", "og:description", "og:image", "og:url", "twitter:card"]) {
      assert.ok(meta(html, key), `${name}: ${key}`);
    }
  }
});

test("the home page describes the store and its questions as they are on the page", () => {
  const html = read("index.html");
  const [data] = ldOf(html);
  const app = data["@graph"].find((item) => item["@type"] === "SoftwareApplication");
  assert.equal(app.name, "TizenShelf");
  assert.equal(app.operatingSystem, "Tizen");
  assert.ok(app.applicationCategory);
  assert.deepEqual(app.offers, { "@type": "Offer", price: "0", priceCurrency: "USD" });
  assert.match(app.license, /^https:\/\//);
  assert.match(app.downloadUrl, /^https:\/\/github\.com\/tizenshelf\/tizenshelf\/releases\//);

  const faq = data["@graph"].find((item) => item["@type"] === "FAQPage");
  const shown = [
    ...html.matchAll(/<details>\s*<summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/g)
  ].map((m) => [text(m[1]), text(m[2])]);
  assert.ok(shown.length > 0);
  assert.deepEqual(
    faq.mainEntity.map((q) => [q["@type"], q.name, q.acceptedAnswer["@type"]]),
    shown.map(([q]) => ["Question", q, "Answer"])
  );
  assert.deepEqual(
    faq.mainEntity.map((q) => q.acceptedAnswer.text),
    shown.map(([, a]) => a)
  );
  for (const name of ["apps.html", "safety.html", "404.html"]) {
    assert.deepEqual(ldOf(read(name)), [], `${name}: no structured data`);
  }
});

test("the sitemap lists each address with its day, escaped", () => {
  const xml = sitemap([
    { loc: "https://example.org/a?b=1&c=2", lastmod: "2026-12-10" },
    { loc: "https://example.org/" }
  ]);
  assert.match(
    xml,
    /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/
  );
  assert.match(
    xml,
    /<url><loc>https:\/\/example\.org\/a\?b=1&amp;c=2<\/loc><lastmod>2026-12-10<\/lastmod><\/url>/
  );
  assert.match(xml, /<url><loc>https:\/\/example\.org\/<\/loc><\/url>/);
  assert.match(lastCommitDay("site/index.html", repo), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(lastCommitDay("site/no-such-page.html", repo), "");
});
