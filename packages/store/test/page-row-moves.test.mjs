// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { comesFrom, glides, pairs } from "../build/page/row-moves.js";
import { sameStart } from "../build/page/testing-focus.js";

const at = (x, w, off = 0) => ({ x, w, off });

test("a part comes from its old place by the edge that lines begin at", () => {
  assert.equal(comesFrom(at(0, 440), at(472, 220), false), -472);
  assert.equal(comesFrom(at(472, 220), at(0, 440), false), 472);
  // only its width changed: that edge stays
  assert.equal(comesFrom(at(0, 220), at(0, 300), false), 0);
  // turned round on the way: from where it stands
  assert.equal(comesFrom(at(472, 220, -100), at(472, 220), false), -100);
});

test("right to left, that edge is the right one", () => {
  assert.equal(comesFrom(at(860, 440), at(608, 220), true), 472);
  assert.equal(comesFrom(at(1080, 220), at(1000, 300), true), 0);
});

test("nothing glides over another part: the one that changed fades, or the heading", () => {
  const way = (from, to, h, changed = false) => ({ from, to, h, changed });
  const heading = way(277, 460, 40);
  const row = way(326, 326, 144, true);
  const below = way(470, 510, 144);
  assert.deepEqual(glides([heading, row, below]), [row, below]);
  // a row that goes from the first group to the last: the headings and rows it passes only make room
  const goes = way(326, 785, 144, true);
  const next = way(510, 277, 40);
  const other = way(550, 326, 144);
  assert.deepEqual(glides([goes, next, other]), [next, other]);
});

test("a button that moves up a place stays itself; the new one before it comes on its own", () => {
  const button = (name, words) => ({ name, words, button: true });
  const line = { name: "line", words: "Removing", button: false };
  const next = button("b-1", "Next: App 7");
  const ends = [button("b-1", "Try"), button("b-2", "Next: App 7")];
  assert.deepEqual(pairs([line, next], ends), [undefined, next]);
  // one whose words change in its place is still that button
  const cancel = button("b-1", "Cancel");
  assert.deepEqual(pairs([line, cancel], [line, next]), [line, cancel]);
});

test("the tiles that both lists begin with stay in sight", () => {
  const list = (ids) => Array.from(ids, (id) => ({ id }));
  assert.equal(sameStart(list("abc"), list("abcdef")), 3);
  assert.equal(sameStart(list("abc"), list("bc")), 0);
});
