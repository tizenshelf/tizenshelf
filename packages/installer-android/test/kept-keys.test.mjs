// SPDX-License-Identifier: GPL-3.0-only
// The phone's store of the TVs' keys (src/kept-keys.ts): only sealed texts lie in it, and none come
// out unless the person unlocks them. Android's side is replaced here (KeyLockTest.kt tests it).
import assert from "node:assert/strict";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));

async function phone() {
  const { outputFiles } = await build({
    entryPoints: [path.join(here, "..", "src", "kept-keys.ts")],
    bundle: true,
    write: false,
    format: "cjs",
    logLevel: "silent",
    alias: { "@capacitor/core": path.join(here, "fake-capacitor.ts") }
  });
  const storage = new Map();
  const lock = { secure: true, unlocks: true, prompts: 0, code: undefined, keys: new Set() };
  const listeners = [];
  const document = {
    visibilityState: "visible",
    addEventListener: (event, listener) => listeners.push(listener)
  };
  const KeyLock = {
    seal: ({ duid, text }) => {
      if (!lock.secure) return Promise.reject(new Error("no lock"));
      lock.keys.add(duid);
      return Promise.resolve({ sealed: "sealed " + Buffer.from(text).toString("hex") });
    },
    forget: ({ duid }) => Promise.resolve(void lock.keys.delete(duid)),
    open: ({ duid, sealed }) => {
      lock.prompts += 1;
      return lock.unlocks && lock.keys.has(duid)
        ? Promise.resolve({
            texts: sealed.map((one) => Buffer.from(one.slice(7), "hex").toString())
          })
        : Promise.reject(Object.assign(new Error("cancelled"), { code: lock.code }));
    }
  };
  const module = { exports: {} };
  vm.runInNewContext(outputFiles[0].text, {
    module,
    plugins: { KeyLock },
    document,
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key)
    }
  });
  const back = () => {
    document.visibilityState = "visible";
    listeners.splice(0).forEach((listener) => listener());
  };
  const { keptKeys } = module.exports;
  const load = async (duid) => {
    const texts = await keptKeys.load(duid);
    return typeof texts === "string" ? texts : [...texts];
  };
  return { keptKeys, load, storage, lock, document, back };
}

test("a key and its latest renewal come back with one prompt, each TV's own", async () => {
  const { keptKeys, load, storage, lock } = await phone();
  await keptKeys.renew("TV1", "a renewal without a key", "A");
  assert.equal(storage.size, 0);
  await keptKeys.save("TV1", "the key", "A");
  await keptKeys.renew("TV1", "renewal 1", "A");
  await keptKeys.renew("TV1", "renewal 2", "A");
  await keptKeys.renew("TV1", "one for a key that somebody else asked for", "B");
  assert.ok(![...storage.values()].some((value) => value.includes("the key")));
  assert.equal(lock.prompts, 0, "to keep a key asks nothing");
  assert.deepEqual(await load("TV1"), ["the key", "renewal 2"]);
  assert.equal(lock.prompts, 1);
  assert.deepEqual(await load("TV2"), []);
  assert.equal(lock.prompts, 1, "nothing to unlock for another TV");
  await keptKeys.save("TV1", "a new key", "B");
  assert.deepEqual(await load("TV1"), ["a new key"]);
  await keptKeys.save("TV2", "another key", "C");
  keptKeys.forget("TV1");
  assert.equal(storage.size, 1);
  assert.deepEqual([...lock.keys], ["TV2"], "the lock of a TV goes with its key, and no other");
  assert.deepEqual(await load("TV2"), ["another key"]);
});

test("a prompt that is cancelled is not a key that ended, and a phone without a lock keeps nothing", async () => {
  const { keptKeys, load, storage, lock } = await phone();
  await keptKeys.save("TV1", "the key", "A");
  lock.unlocks = false;
  assert.equal(await load("TV1"), "locked");
  lock.code = "ended";
  assert.equal(await load("TV1"), "gone");
  lock.secure = false;
  await assert.rejects(keptKeys.save("TV2", "the key", "A"));
  assert.equal(storage.size, 1);
});

test("the prompt waits for the person to come back to the app", async () => {
  const { keptKeys, load, lock, document, back } = await phone();
  await keptKeys.save("TV1", "the key", "A");
  document.visibilityState = "hidden";
  const loading = load("TV1");
  await new Promise(setImmediate);
  assert.equal(lock.prompts, 0);
  back();
  assert.deepEqual(await loading, ["the key"]);
});
