// SPDX-License-Identifier: GPL-3.0-only
// The site's sitemap.xml: one <url> per page, with the date of the last commit to its source.
import { execFileSync } from "node:child_process";

const escapeXml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The day of the last commit that touched a file, or "" when git cannot say. */
export function lastCommitDay(file, cwd) {
  try {
    // ponytail: a shallow clone dates every file at its one commit; a full clone dates each.
    const day = execFileSync("git", ["log", "-1", "--format=%cs", "--", file], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : "";
  } catch {
    return "";
  }
}

/** @param {{ loc: string, lastmod?: string }[]} pages */
export function sitemap(pages) {
  const urls = pages.map(({ loc, lastmod }) => {
    const mod = lastmod ? `<lastmod>${escapeXml(lastmod)}</lastmod>` : "";
    return `  <url><loc>${escapeXml(loc)}</loc>${mod}</url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`;
}
