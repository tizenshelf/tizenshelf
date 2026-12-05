// SPDX-License-Identifier: GPL-3.0-only
// The text of a rendered HTML fragment, for a page's title, outline and description (escaped again
// where they are written). Tags are removed until none is left, so a tag that the removal itself
// joins (<scr<b>ipt>) goes too, and a bracket left alone goes with them; the entities are decoded
// last, &amp; at the very end, so "&amp;lt;" stays the text "&lt;".

/** @param {string} html */
export function stripTags(html) {
  let text = html;
  for (let before = ""; before !== text;) {
    before = text;
    text = text.replace(/<[^<>]*>/g, "");
  }
  return text
    .replace(/[<>]/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}
