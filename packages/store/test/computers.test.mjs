import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { tempDir } from "./helpers.mjs";

const { createComputers } = createRequire(import.meta.url)("../build/service/computers.js");
const START = Date.parse("2026-12-22T00:00:00.000Z");

function computers() {
  const s = { now: START, file: tempDir("os-pc-") + "/computers.json" };
  s.make = () => createComputers({ file: s.file, now: () => new Date(s.now), changed: () => {} });
  s.c = s.make();
  return s;
}

test("a computer asks once, and the TV keeps only the hash of its secret", () => {
  const s = computers();
  assert.throws(() => s.c.ask("pc", "192.0.2.9"), { code: "COMPUTER_CLOSED" });
  s.c.open(true);
  const asked = s.c.ask("desk\u202e\n" + "x".repeat(99), "192.0.2.9");
  assert.throws(() => s.c.ask("other", "192.0.2.8"), { code: "COMPUTER_BUSY" });
  const question = s.c.question();
  assert.deepEqual([question.code, question.name.length], [asked.code, 40]);
  assert.ok(!JSON.stringify(question).includes(asked.ask), "the page does not get its token");
  assert.deepEqual(s.c.answerTo(asked.ask), { state: "waiting" });
  s.c.answer(question.id, true);
  const { secret } = s.c.answerTo(asked.ask);
  assert.match(secret, /^[0-9a-f]{64}$/);
  assert.deepEqual(s.c.answerTo(asked.ask), { state: "gone" }, "given once");
  assert.ok(!readFileSync(s.file, "utf8").includes(secret));
  const later = s.make();
  assert.equal(later.knows(secret), true);
  assert.equal(later.knows("0".repeat(64)), false);
  s.now += 30 * 86400000;
  assert.equal(later.knows(secret), false, "thirty days are over");
});

test("ten wrong or refused tries end the asking until the page opens again", () => {
  const s = computers();
  s.c.open(true);
  for (let i = 0; i < 4; i += 1) {
    assert.throws(() => s.c.withCode("pc", false), { code: "BAD_CODE" });
    const asked = s.c.ask("pc", "192.0.2.9");
    if (i % 2) s.c.answer(s.c.question().id, false);
    else s.now += 2 * 60000;
    assert.equal(s.c.answerTo(asked.ask).state, i % 2 ? "refused" : "gone");
    s.c.open(true); // the page says that it is still open
  }
  for (let i = 0; i < 2; i += 1) assert.throws(() => s.c.withCode("pc", false));
  assert.equal(s.c.ended(), true);
  assert.throws(() => s.c.withCode("pc", true), { code: "TOO_MANY" });
  assert.throws(() => s.c.ask("pc", "192.0.2.9"), { code: "TOO_MANY" });
  s.c.open(true);
  assert.equal(s.c.ended(), true, "not a new start");
  s.c.open(false);
  s.c.open(true);
  assert.match(s.c.withCode("pc", true), /^[0-9a-f]{64}$/);
  s.c.forget();
  assert.deepEqual(s.c.list(), []);
});
