// SPDX-License-Identifier: GPL-3.0-only
// The room behind the screens after any order of what the screens ask for, with pictures that take
// their time: once all is still, the picture asked for last stands there, whole, and nothing else.
// On a clock of its own, so hundreds of orders take a second. A failure prints its seed and steps.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDocument } from "./page-fake.mjs";

const require = createRequire(import.meta.url);
const preact = require("preact");

let now = 0;
let timers = [];
let count = 0;
globalThis.setTimeout = (run, ms = 0) => {
  timers.push({ id: (count += 1), at: now + ms, run });
  return count;
};
globalThis.clearTimeout = (id) => {
  timers = timers.filter((timer) => timer.id !== id);
};
Object.defineProperty(performance, "now", { configurable: true, value: () => now });
/** Lets `ms` pass, with all that is due in it. */
async function pass(ms) {
  const end = now + ms;
  for (;;) {
    await null;
    const [next] = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at);
    if (!next) break;
    timers = timers.filter((timer) => timer !== next);
    now = Math.max(now, next.at);
    next.run();
  }
  now = end;
}

/** The same numbers for the same seed. */
let seed = 0;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
const oneOf = (list) => list[Math.floor(random() * list.length)];

const doc = fakeDocument((el) => {
  Object.defineProperty(el, "className", {
    get: () => el.attributes.class ?? "",
    set: (value) => {
      el.attributes.class = String(value);
    }
  });
  if (el.localName !== "img") return;
  let src = "";
  Object.defineProperty(el, "src", {
    get: () => src,
    set: (value) => {
      src = value;
      setTimeout(
        () => {
          el.complete = true;
          el.naturalWidth = 1;
          el.onload?.();
        },
        oneOf([1, 60, 200, 900])
      );
    }
  });
});
globalThis.document = doc;
globalThis.window ??= {};
// (the service works a code out)
require("../build/page/state.js").sharedStore().view = () => ({
  api: {
    qr: () =>
      new Promise((done) => {
        setTimeout(() => done({ d: "M0 0h1", n: 25 }), oneOf([1, 60, 200, 900]));
      })
  }
});
const { Room, setRoom, scrollRoom } = require("../build/page/room.js");
const { setIconSources } = require("../build/page/kit.js");
const { setMade } = require("../build/page/art.js");

// (more than the room keeps decoded)
const apps = Array.from({ length: 24 }, (_, i) => ({
  id: "app" + i,
  name: "App " + i,
  category: "video",
  source: { type: "npm", package: "app" + i, version: "1.0.0" },
  badge: "reviewed"
}));
const hashOf = (i) => i.toString(16).padStart(64, "0");
setIconSources(Object.fromEntries(apps.map((app, i) => [app.id, "http://x/icon/" + hashOf(i)])));
setMade(apps.map((_, i) => hashOf(i) + ".tile1.png"));

const root = doc.body.appendChild(doc.createElement("div"));
preact.render(preact.h(Room, null), root);
const opacity = (el) => Number(el.style.opacity || 0);
const whatIn = (slot) =>
  (/\bcode\b/.test(slot.className) && slot.firstChild ? "code" : undefined) ??
  /\b(mark|store)\b/.exec(slot.className)?.[1] ??
  /icon\/([0-9a-f]{64})/.exec(slot.firstChild?.src ?? "")?.[1] ??
  "empty";
/** The pictures in sight, topmost last: one under a whole one is not. */
function inSight() {
  const seen = root.querySelectorAll(".room-s").filter((el) => opacity(el) > 0);
  const whole = seen.map(opacity).lastIndexOf(1);
  return seen.slice(Math.max(0, whole)).map((el) => whatIn(el) + " " + el.style.opacity);
}
const nameOf = (picture) =>
  typeof picture === "string" ? picture : hashOf(apps.findIndex((app) => app === picture));

/** What a screen asks for: an app (going, or under a page that is down), the mark, nothing. */
function ask() {
  const kind = random();
  if (kind < 0.1) return { picture: null };
  if (kind < 0.3) return { picture: "mark", dim: random() < 0.7, light: 0 };
  return {
    picture: oneOf(apps),
    light: oneOf([0, 1]),
    away: random() < 0.25,
    out: random() < 0.2,
    back: oneOf([undefined, 160]),
    code: random() < 0.15 ? "code " + Math.floor(random() * 40) : undefined,
    cover: oneOf([null, null, 0.5])
  };
}

test("whatever is asked for in whatever order, the last picture stands there, and it alone", async () => {
  for (let run = 1; run <= 4000; run += 1) {
    seed = run;
    const steps = [];
    let last = { picture: null };
    let down = false;
    for (let step = 0; step < 8; step += 1) {
      const what = random();
      if (what < 0.15) {
        down = !down;
        scrollRoom(down);
        steps.push(down ? "down" : "up");
      } else {
        // (the same app again, no longer going or away, is what a page opened from a list asks for)
        last = what < 0.45 && last.picture ? { ...last, away: false, out: false } : ask();
        setRoom(last);
        steps.push(JSON.stringify({ ...last, picture: last.picture && nameOf(last.picture) }));
      }
      const wait = oneOf([0, 16, 90, 130, 170, 400, 1200]);
      steps.push(wait + " ms");
      await pass(wait);
    }
    await pass(3000);
    const hidden = last.picture === null || last.away === true || down;
    const want =
      hidden || last.out
        ? []
        : [(last.code ? "code" : nameOf(last.picture)) + (last.dim ? " 0.4" : " 1")];
    const why = "seed " + run + ":\n" + steps.join("\n");
    assert.deepEqual(inSight(), want, why);
    const [light] = root.querySelectorAll(".room-l");
    assert.equal(opacity(light), hidden ? 0 : (last.light ?? 0), "the light, " + why);
    const [cover] = root.querySelectorAll(".room-c");
    const covered = !hidden && (last.cover ?? null) !== null;
    assert.equal(opacity(cover), covered ? 1 : 0, "the cover, " + why);
    scrollRoom(false);
  }
});
