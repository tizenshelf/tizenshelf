// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { lastCommitDay, sitemap } from "./sitemap.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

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
  assert.match(lastCommitDay("docs/index.md", repo), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(lastCommitDay("docs/no-such-page.md", repo), "");
});
