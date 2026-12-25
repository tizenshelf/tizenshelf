// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { comesFrom } from "../build/page/row-moves.js";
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

test("the tiles that both lists begin with stay in sight", () => {
  const list = (ids) => Array.from(ids, (id) => ({ id }));
  assert.equal(sameStart(list("abc"), list("abcdef")), 3);
  assert.equal(sameStart(list("abc"), list("bc")), 0);
});
