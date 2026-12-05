// SPDX-License-Identifier: GPL-3.0-only
// stripTags gives a fragment's text with no tag left, however the tags are nested or broken.
import assert from "node:assert/strict";
import test from "node:test";
import { stripTags } from "./strip-tags.mjs";

test("the text of a heading, entities decoded once", () => {
  assert.equal(stripTags('<code>a &lt; b</code> and <em class="x">c</em>'), "a < b and c");
  assert.equal(stripTags("&amp;lt;  &quot;q&quot;\n&#39;s"), '&lt; "q" \'s');
});

test("a tag the removal joins is removed too, and no bracket survives", () => {
  for (const html of ["<scr<b>ipt>alert(1)", "<<script>script>x", "a <b", "a > b<", "<<>>"]) {
    const text = stripTags(html);
    assert.doesNotMatch(text, /[<>]/, html);
    assert.doesNotMatch(text, /script>/, html);
  }
  assert.equal(stripTags("<scr<b>ipt>alert(1)"), "alert(1)");
});
