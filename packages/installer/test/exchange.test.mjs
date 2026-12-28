// The second handoff exchange (docs/handoff.md): what the installer gives to a store, to somebody who only listens, and to somebody who only says that he is the TV.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, identityFile, httpCall as call, storeThatAsks, tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { giveCertificate, sayCompared } = require("../build/engine/exchange.js");
const { fromPlain } = require("../build/engine/store.js");
const { initialState } = require("../build/engine/types.js");
const { POINTER_PATH, SDK_TOOLS } = require("../build/engine/handoff.js");

const identity = fromPlain(identityFile);
const has = identityFile.author.chain[0];
/** Another certificate of the same author key: its signature, at its end, is another one. */
const earlier = Buffer.from(identity.author.chain[0]);
earlier[earlier.length - 1] ^= 1;

/**
 * One hand-over to what `tv` does at the TV's address with the descriptor. `person`: what is said of the
 * number that shows; nothing is said without it.
 */
async function give(tv, { made = false, person, patch = {}, secret = {}, year } = {}) {
  const files = {};
  const seen = [];
  let state = {
    ...initialState("phone"),
    step: "handoff",
    tv: { ip: "127.0.0.1", name: "TV", year },
    hostIp: "127.0.0.1",
    duid: "TESTDUID123"
  };
  const forgotten = [];
  let playing = null;
  const ctx = {
    deps: fakeDeps({
      keys: { forget: (duid) => forgotten.push(duid), has: () => true, load: async () => [] },
      handoffAckMs: 300,
      sdbPush: async (data, remote) => {
        files[remote] = data.toString();
      },
      packageCommand: async () => {
        const descriptor = JSON.parse(files[SDK_TOOLS + JSON.parse(files[POINTER_PATH]).file]);
        playing = tv(descriptor);
        return { ok: true, code: null, line: "" };
      },
      ...patch
    }),
    secret: { identity, madeHere: made ? identity : null, duid: "TESTDUID123", ...secret },
    state: () => state,
    set: (change) => {
      const showed = state.compare;
      state = { ...state, ...change };
      seen.push(state);
      if (change.compare && !showed && person !== undefined)
        queueMicrotask(() => sayCompared(ctx, { type: person ? "same" : "not-same" }));
    }
  };
  await giveCertificate(ctx, "127.0.0.1", "127.0.0.1", ctx.secret.identity);
  return { ctx, state, seen, forgotten, files, outcome: await playing };
}

test("a store without a certificate gets a key that was made in this set-up at once", async () => {
  const { state, seen, outcome } = await give(storeThatAsks(), { made: true });
  assert.equal(state.step, "lock");
  assert.ok(seen.every((one) => one.compare === null));
  assert.equal(outcome.given.author.key, identityFile.author.key);
});

test("a kept key goes only after the person compared the number", async () => {
  const { state, seen, outcome } = await give(storeThatAsks(), { person: true });
  assert.equal(state.step, "lock");
  const shown = seen.map((one) => one.compare).filter(Boolean);
  assert.deepEqual([...new Set(shown)], [outcome.number], "the number that the store worked out");
  assert.equal(state.compare, null);
  assert.equal(outcome.given.author.key, identityFile.author.key);
});

test("the person is asked only once the TV shows the number", async () => {
  // The store's page takes seconds to open: without a number on the TV there is nothing to compare.
  const { state, seen, outcome } = await give(storeThatAsks({ shows: false }), {
    person: true,
    patch: { handoffWaitMs: 200 }
  });
  assert.equal(state.problem.code, "HANDOFF_TIMEOUT");
  assert.ok(seen.every((one) => one.compare === null));
  assert.equal(outcome, "gone");
});

test("numbers that differ: nothing is sent, the TV is told, and the key stays", async () => {
  const { state, outcome, forgotten } = await give(storeThatAsks(), { person: false });
  assert.equal(state.problem.code, "HANDOFF_NOT_SAME");
  assert.equal(state.step, "handoff");
  assert.equal(state.busy, null);
  assert.equal(state.compare, null);
  assert.equal(outcome.status, 410);
  assert.equal(outcome.given, null);
  assert.deepEqual(forgotten, []);
});

test("a stand-in that knows the TV's id gets no kept key while nobody says that the number is the same", async () => {
  // He says that the TV shows the number and never goes on; the person sees no such number there.
  const standIn = async (descriptor) => {
    const own = crypto.createECDH("prime256v1");
    const pub = own.generateKeys("hex");
    await call(descriptor.url, { method: "POST", body: JSON.stringify({ pub, has: "" }) });
    await call(descriptor.url + "/shown", { method: "POST" });
    return call(descriptor.url, { method: "GET" });
  };
  const { outcome, state, forgotten } = await give(standIn, { person: false });
  assert.notEqual(outcome.status, 200);
  assert.equal(outcome.body, "");
  assert.equal(state.problem.code, "HANDOFF_NOT_SAME");
  assert.deepEqual(forgotten, []);
});

test("who listens to all of it reads neither the key nor the number", async () => {
  const wire = [];
  const store = storeThatAsks({ wire });
  const { files, outcome } = await give(
    (descriptor) => {
      wire.push(JSON.stringify(descriptor));
      return store(descriptor);
    },
    { person: true }
  );
  wire.push(...Object.values(files));
  const all = wire.join("\n");
  assert.ok(wire.length > 5);
  // The first line of the base64 of the author's private key.
  assert.ok(!all.includes(identityFile.author.key.split("\n")[1]));
  assert.ok(!all.includes(outcome.seal.toString("hex")));
  assert.ok(!all.includes(outcome.number));
  const descriptor = JSON.parse(wire[0]);
  assert.deepEqual(Object.keys(descriptor).sort(), ["commit", "serveId", "url", "v"]);
});

test("what the TV has already is not sent", async () => {
  // The same certificate: nothing.
  const same = await give(storeThatAsks({ has }));
  assert.equal(same.state.step, "lock");
  assert.equal(same.outcome.status, 204);
  // An earlier one on the same key: a renewal, without the key and without a question.
  const renewed = await give(storeThatAsks({ has: earlier.toString("base64") }), { year: 2020 });
  assert.equal(renewed.state.step, "lock");
  assert.equal(renewed.outcome.given.renewal, true);
  assert.equal(renewed.outcome.given.author.key, undefined);
  assert.ok(renewed.seen.every((one) => one.compare === null));
  // Another author, no certificate at all, or Tizen 3.0, which compares the certificate: nothing.
  const others = [
    [identityFile.distributor.chain[0], 2020],
    ["bm90IG9uZQ==", 2020],
    [earlier.toString("base64"), 2017]
  ];
  for (const [theirs, year] of others) {
    const { state, outcome, forgotten } = await give(storeThatAsks({ has: theirs }), { year });
    assert.equal(state.problem.code, "HANDOFF_OTHER_CERT");
    assert.equal(outcome.status, 410);
    assert.equal(outcome.given, null);
    assert.deepEqual(forgotten, []);
  }
});

test("somebody else who asks before the certificate was given costs a try, not the key", async () => {
  const { state, forgotten } = await give(async (descriptor) => {
    const pub = () => crypto.createECDH("prime256v1").generateKeys("hex");
    const ask = () =>
      call(descriptor.url, { method: "POST", body: JSON.stringify({ pub: pub(), has: "" }) });
    await ask();
    return ask();
  });
  assert.equal(state.problem.code, "HANDOFF_FAILED");
  assert.deepEqual(forgotten, []);
});

test("once the certificate went out, every end without the store's answer drops the key", async () => {
  const ends = [
    // It never answers, it answers wrong, or it reads twice.
    storeThatAsks({ ack: null }),
    storeThatAsks({ ack: "0".repeat(64) }),
    storeThatAsks({ twice: true })
  ];
  for (const tv of ends) {
    const { state, ctx, forgotten } = await give(tv, { person: true });
    assert.equal(state.problem.code, "HANDOFF_CONTESTED");
    assert.equal(ctx.secret.identity, null);
    assert.deepEqual(forgotten, ["TESTDUID123"]);
  }
});

test("a store that never asks, and a push that breaks, leave the key", async () => {
  const never = await give(async () => null, { patch: { handoffWaitMs: 20 } });
  assert.equal(never.state.problem.code, "HANDOFF_TIMEOUT");
  assert.equal(never.files[POINTER_PATH], "{}");
  const broken = await give(async () => null, {
    patch: { pushRetryMs: 1, sdbPush: () => Promise.reject(new Error("SDB_CLOSED")) }
  });
  assert.equal(broken.state.problem.code, "HANDOFF_FAILED");
  for (const { forgotten, ctx } of [never, broken]) {
    assert.deepEqual(forgotten, []);
    assert.equal(ctx.secret.identity, identity);
  }
});

test("an installer that is ended while the TV can read the certificate drops the key at its next start", async () => {
  const { createEngine } = require("../build/engine/index.js");
  const { saveIdentity } = require("../build/engine/store.js");
  const { startIdentity } = require("../build/engine/sign-in.js");
  const dir = tempDir();
  saveIdentity(dir, "127.0.0.1", identity);
  let read;
  const reading = new Promise((resolve) => (read = resolve));
  // What the disk has at the moment the store read it is what the next start finds.
  const left = tempDir();
  const giving = give(
    async (descriptor) => {
      const answer = await storeThatAsks({ ack: null })(descriptor);
      fs.cpSync(dir, left, { recursive: true });
      read(answer);
    },
    { person: true, patch: { dir } }
  );
  assert.equal((await reading).status, 200);
  await giving;

  const forgotten = [];
  const keys = { forget: (duid) => forgotten.push(duid), has: () => false, load: async () => [] };
  const deps = fakeDeps({ dir: left, keys });
  createEngine(deps).stop();
  assert.deepEqual(forgotten, ["TESTDUID123"]);
  // The person is told at that TV, also after another start, and once.
  createEngine(deps).stop();
  let state = {
    ...initialState("phone"),
    step: "developer-mode",
    tv: { ip: "192.0.2.7", name: "TV" },
    duid: "TESTDUID123"
  };
  const ctx = {
    deps,
    secret: { identity: null, duid: "TESTDUID123" },
    state: () => state,
    set: (change) => (state = { ...state, ...change })
  };
  await startIdentity(ctx);
  assert.equal(state.step, "sign-in");
  assert.equal(state.problem.code, "HANDOFF_CONTESTED");
  state = { ...state, step: "developer-mode", problem: null };
  await startIdentity(ctx);
  assert.equal(state.problem, null);
});

test("a hand-over that ended leaves no note of itself", async () => {
  const { leftGiven } = require("../build/engine/store.js");
  const plays = [storeThatAsks(), storeThatAsks({ ack: null })];
  for (const tv of plays) {
    const { ctx } = await give(tv, { person: true });
    assert.deepEqual(leftGiven(ctx.deps.dir), []);
  }
});
