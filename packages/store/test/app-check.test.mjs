// An app's look for updates: the service it starts must not stay.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createAppCheck } = require("../build/service/app-check.js");

function world({ store = { look() {}, pageSeen: () => false, busy: () => false } } = {}) {
  const w = { clock: 0, ended: null, timers: [] };
  w.check = createAppCheck({
    store: () => store,
    end: () => (w.ended = w.clock),
    later: (fn, ms) => w.timers.push([w.clock + ms, fn])
  });
  w.run = (until) => {
    while (w.timers.length && w.timers[0][0] <= until) {
      const [at, fn] = w.timers.shift();
      w.clock = at;
      fn();
    }
  };
  return w;
}

test("it ends inside a minute, however many apps asked, also when the store never started", () => {
  for (const options of [{}, { store: null }]) {
    const w = world(options);
    w.check.request("check");
    w.check.request("check");
    assert.equal(w.timers.length, 1);
    w.run(60000);
    assert.equal(w.ended, 30000);
  }
});

test("it stays for the store's page, whether that came first, later or without a request", () => {
  for (const order of [
    ["start", "check"],
    ["check", "start"],
    ["check", undefined]
  ]) {
    const w = world();
    order.forEach((cmd) => w.check.request(cmd));
    w.run(600000);
    assert.equal(w.ended, null, order.join());
  }
  const open = world({ store: { look() {}, pageSeen: () => true, busy: () => false } });
  open.check.request("check");
  open.run(600000);
  assert.equal(open.ended, null);
});

test("a job that runs is let finish", () => {
  let busy = true;
  const w = world({ store: { look() {}, pageSeen: () => false, busy: () => busy } });
  w.check.request("check");
  w.run(40000);
  assert.equal(w.ended, null);
  busy = false;
  w.run(60000);
  assert.equal(w.ended, 45000);
});
