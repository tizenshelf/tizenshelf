// SPDX-License-Identifier: GPL-3.0-only
// A TV that has TizenShelf already: found and opened over its REST port, updated by itself there.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { authorCsr, fakeDeps, identityFile, LISTED, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const {
  fromPlain,
  loadIdentity,
  markInstalled,
  save,
  saveIdentity
} = require("../build/engine/store.js");

/** A TV whose REST answer about TizenShelf is `tv.app`; a press that works makes it `tv.opens`. */
function storeTv(app) {
  const tv = { app, opens: { running: true, visible: true }, asked: [], clock: Date.now() };
  tv.askForStore = (ip, open) => {
    assert.equal(ip, TV.ip);
    tv.asked.push(open ? "open" : "ask");
    // Each question takes the TV 3 s on the engine's clock.
    tv.clock += 3000;
    if (tv.app && open && tv.opens) tv.app = { ...tv.app, ...tv.opens };
    // A TV that refuses the request answers it with an error.
    if (open && !tv.opens) return Promise.resolve(null);
    return Promise.resolve(tv.app ? JSON.stringify({ id: "TizenShelf.App", ...tv.app }) : null);
  };
  return tv;
}

// The owner's TV, Tizen 9, with TizenShelf closed.
const CLOSED = { name: "TizenShelf", running: false, version: "0.10.1", visible: false };

async function chosen(tv, overrides = {}) {
  const deps = fakeDeps({
    askForStore: tv.askForStore,
    now: () => new Date(tv.clock),
    ...overrides
  });
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  return { engine, deps };
}

async function until(reached) {
  for (let tries = 0; !reached(); tries += 1) {
    if (tries > 500) throw new Error("the engine never got there");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test("a TV with an older TizenShelf is opened with one press more, and ends when it says a new version", async () => {
  const tv = storeTv(CLOSED);
  const { engine, deps } = await chosen(tv, {
    pollMs: 5,
    sdbShell: () => assert.fail("no Developer Mode"),
    requestIdentity: () => assert.fail("no sign-in")
  });
  assert.equal(engine.state().step, "there");
  assert.deepEqual(engine.state().store, { version: "0.10.1", before: "0.10.1", old: true });
  const pressed = engine.act({ type: "open-store" });
  assert.equal(engine.state().opening, "opening", "said before the TV is asked");
  void engine.act({ type: "open-store" });
  await pressed;
  assert.equal(engine.state().opening, "open");
  assert.equal(tv.asked.filter((one) => one === "open").length, 1, "a second press does nothing");
  // The TV is busy with the update, then back.
  tv.app = null;
  const asked = tv.asked.length;
  await until(() => tv.asked.length > asked + 1);
  assert.equal(engine.state().step, "there");
  tv.app = { ...CLOSED, version: "0.11.0" };
  saveIdentity(deps.dir, TV.ip, fromPlain(identityFile));
  await until(() => engine.state().step === "done");
  assert.ok(loadIdentity(deps.dir, TV.ip) === null, "no key stays behind");
  assert.deepEqual(engine.state().store, { version: "0.11.0", before: "0.10.1", old: true });
  engine.stop();
});

test("the same or a newer TizenShelf has nothing to install", async () => {
  for (const version of ["0.11.0", "0.12.0"]) {
    const { engine } = await chosen(storeTv({ ...CLOSED, version }));
    assert.equal(engine.state().step, "there");
    assert.equal(engine.state().store.old, false);
    engine.stop();
  }
});

test("a TV that does not say it has TizenShelf goes on to Developer Mode, without a message", async () => {
  for (const app of [null, { version: "newest" }, { version: 11 }]) {
    // A TV that does not trust this device yet: one that does goes on past Developer Mode.
    const refuses = () => Promise.reject(Object.assign(new Error("no"), { code: "SDB_CLOSED" }));
    const { engine } = await chosen(storeTv(app), { sdbShell: refuses });
    const { step, problem, busy, store } = engine.state();
    assert.deepEqual(
      { step, problem, busy, store },
      {
        step: "developer-mode",
        problem: null,
        busy: null,
        store: null
      }
    );
    engine.stop();
  }
});

test("opened is what the TV answers to the press, whatever it says after it", async () => {
  const cases = [
    [{ running: true, visible: true }, "open"],
    // The owner's TV: it took the request and showed TizenShelf, and still said it was not in front.
    [{ running: false, visible: false }, "open"],
    [null, "failed"]
  ];
  for (const [opens, outcome] of cases) {
    const tv = storeTv(CLOSED);
    tv.opens = opens;
    const { engine } = await chosen(tv);
    await engine.act({ type: "open-store" });
    assert.equal(engine.state().opening, outcome, JSON.stringify(opens));
    engine.stop();
  }
});

test("a TV that went off is said at once, and the next press opens it", async () => {
  const tv = storeTv(CLOSED);
  const { engine } = await chosen(tv);
  tv.app = null;
  await engine.act({ type: "open-store" });
  assert.equal(engine.state().opening, "failed");
  assert.deepEqual(tv.asked.slice(1), ["open"]);
  tv.app = CLOSED;
  await engine.act({ type: "open-store" });
  assert.equal(engine.state().opening, "open");
  engine.stop();
});

test("a renewal that cannot be goes to the warning, and back leads to the page before", async () => {
  const tv = storeTv(CLOSED);
  let trusts = false;
  const { engine } = await chosen(tv, {
    sdbShell: (command) =>
      trusts
        ? Promise.resolve(command === "0 vd_applist" ? LISTED : "TESTDUID123\n")
        : Promise.reject(Object.assign(new Error("no"), { code: "SDB_CLOSED" }))
  });
  await engine.act({ type: "set-up-again" });
  assert.equal(engine.state().step, "repair");
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "there");
  await engine.act({ type: "set-up-again" });
  await engine.act({ type: "renew" });
  assert.equal(engine.state().step, "developer-mode");
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "repair");
  trusts = true;
  await engine.act({ type: "renew" });
  assert.equal(engine.state().step, "warning");
  assert.equal(engine.state().signInUrl, null, "no sign-in before the person chose");
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "there");
  await engine.act({ type: "set-up-again" });
  await engine.act({ type: "renew" });
  await engine.act({ type: "set-up-again" });
  assert.equal(engine.state().step, "sign-in");
  assert.ok(engine.state().signInUrl);
  engine.stop();
});

/** A TizenShelf that answers the ask for its certificate request: what a renewal would take. */
function answering(tv) {
  const never = new Promise(() => {});
  tv.installs = [];
  return {
    askForStore: tv.askForStore,
    now: () => new Date(tv.clock),
    allowHost: () => true,
    sdbShell: (command) => Promise.resolve(command === "0 vd_applist" ? LISTED : "TESTDUID123\n"),
    serveHandoff: () =>
      Promise.resolve({
        port: 1,
        acked: Promise.resolve(),
        contested: never,
        notNeeded: never,
        csr: Promise.resolve(authorCsr()),
        fetched: () => true,
        close: () => Promise.resolve()
      }),
    serveExchange: () =>
      Promise.resolve({
        port: 1,
        asked: Promise.resolve({
          pub: crypto.createECDH("prime256v1").generateKeys("hex"),
          has: ""
        }),
        answer: () => Promise.resolve(),
        acked: Promise.resolve(),
        contested: never,
        told: never,
        close: () => Promise.resolve(true)
      }),
    packageCommand: (command) => {
      if (/vd_app(un)?install/.test(command)) tv.installs.push(command.split(" ")[1]);
      if (command.includes("vd_appuninstall")) tv.gone = true;
      return Promise.resolve({ ok: true, code: null, line: "" });
    }
  };
}

test("install again installs, though TizenShelf on the TV would take a renewed certificate", async () => {
  const tv = storeTv(CLOSED);
  const { sdbShell, packageCommand, ...deps } = answering(tv);
  let keys = null;
  const { engine } = await chosen(tv, {
    ...deps,
    packageCommand: async (command) => {
      const done = await packageCommand(command);
      const refused = command.includes("vd_appinstall") && !tv.gone;
      return refused ? { ok: false, code: "INSTALL_REFUSED_AUTHOR", line: "" } : done;
    },
    sdbShell: (command) => (tv.gone ? Promise.resolve("TESTDUID123\n") : sdbShell(command)),
    requestIdentity: (options) => ((keys = options.keys), Promise.resolve(identityFile))
  });
  await engine.act({ type: "set-up-again" });
  assert.equal(engine.state().step, "repair");
  assert.equal(engine.state().keeps, false);
  await engine.act({ type: "set-up-again" });
  assert.equal(engine.state().step, "sign-in", "a TV that trusts this device is not set up again");
  await engine.act({ type: "answer", text: '{"access_token":"t","userId":"u"}' });
  assert.equal(keys.author.privateKeyPem, "KEY", "a new key, not the one on the TV");
  await engine.act({ type: "install" });
  assert.equal(engine.state().problem.code, "INSTALL_REFUSED_AUTHOR");
  assert.deepEqual(tv.installs, [], "nothing is removed before the person agreed");
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "there", "a no leads to what the TV has");
  assert.equal(
    engine.state().refused,
    true,
    "which cannot install while the TV trusts this device"
  );
  await engine.act({ type: "set-up-again" });
  await engine.act({ type: "set-up-again" });
  await engine.act({ type: "install" });
  await engine.act({ type: "replace" });
  assert.deepEqual(tv.installs, ["vd_appinstall", "vd_appuninstall", "vd_appinstall"]);
  assert.equal(engine.state().step, "lock");
  engine.stop();
});

test("with the certificate that installed it, install again installs over it", async () => {
  const tv = storeTv(CLOSED);
  const { engine, deps } = await chosen(tv, answering(tv));
  saveIdentity(deps.dir, TV.ip, fromPlain(identityFile));
  markInstalled(deps.dir, TV.ip);
  await engine.act({ type: "set-up-again" });
  assert.equal(engine.state().keeps, true);
  await engine.act({ type: "set-up-again" });
  assert.equal(engine.state().step, "install");
  await engine.act({ type: "install" });
  assert.deepEqual(tv.installs, ["vd_appinstall"]);
  assert.equal(engine.state().step, "lock");
  engine.stop();
});

test("an installer closed during a repair still installs when it is opened again", async () => {
  const tv = storeTv(CLOSED);
  const { engine, deps } = await chosen(tv, answering(tv));
  await engine.act({ type: "set-up-again" });
  await engine.act({ type: "set-up-again" });
  engine.stop();
  const again = createEngine(deps);
  await again.act({ type: "check" });
  assert.equal(again.state().step, "sign-in");
  assert.equal(again.state().repair, "install");
  again.stop();
});

test("an installer closed on the page of a TV with TizenShelf opens on the search", async () => {
  const { engine, deps } = await chosen(storeTv(CLOSED));
  engine.stop();
  assert.equal(createEngine(deps).state().step, "find");
});

test("a TizenShelf the TV does not let install leads to the last step, and back", async () => {
  const tv = storeTv(CLOSED);
  let ready = null;
  const refuses = () => Promise.reject(Object.assign(new Error("no"), { code: "SDB_CLOSED" }));
  const { engine } = await chosen(tv, {
    askReady: () => Promise.resolve(ready),
    sdbShell: refuses,
    probeTv: () => Promise.resolve({ ...TV, developerIp: "127.0.0.1" }),
    pollMs: 5
  });
  assert.equal(engine.state().refused, false, "closed, it says nothing");
  // Open on the TV, it says that the TV refuses it.
  ready = '{"v":1,"tv":false}';
  await engine.act({ type: "open-store" });
  await until(() => engine.state().refused);
  await engine.act({ type: "point-back" });
  assert.equal(engine.state().step, "lock");
  await until(() => engine.state().problem?.code === "LOCK_ASKING");
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "there");
  await engine.act({ type: "open-store" });
  await until(() => engine.state().refused);
  ready = '{"v":1,"tv":true}';
  await until(() => !engine.state().refused);
  assert.equal(engine.state().step, "there");
  engine.stop();
});

/** The last step after a renewal, opened again, on a TV that then restarts with its own address. */
async function restarted(tv, ready = '{"v":1,"tv":true}') {
  let silent = 0;
  const own = { ...TV, developerIp: "127.0.0.1" };
  const deps = fakeDeps({
    askForStore: tv.askForStore,
    askReady: () => Promise.resolve(ready),
    now: () => new Date(tv.clock),
    probeTv: () => {
      tv.clock += 5000;
      return Promise.resolve(silent-- > 0 ? null : own);
    },
    sdbShell: () => Promise.reject(Object.assign(new Error("off"), { code: "SDB_UNREACHABLE" }))
  });
  const identity = { validUntil: null, renewal: true };
  save(deps.dir, { step: "lock", tv: TV, hostIp: "192.0.2.18", duid: "TESTDUID123", identity });
  const engine = createEngine(deps);
  await engine.act({ type: "check" });
  silent = 5;
  for (let check = 0; check < 7; check += 1) await engine.act({ type: "check" });
  return engine;
}

test("a renewal opens the older store after the restart, and never says that it is ready", async () => {
  const tv = storeTv(CLOSED);
  const engine = await restarted(tv);
  assert.equal(engine.state().step, "there");
  await until(() => engine.state().opening === "open");
  assert.ok(tv.asked.includes("open"));
  engine.stop();
});

test("the last step says the version the TV has, when it says one", async () => {
  const same = await restarted(storeTv({ ...CLOSED, version: "0.11.0" }));
  assert.equal(same.state().step, "done");
  assert.equal(same.state().store.version, "0.11.0");
  const unsaid = await restarted(storeTv(null));
  assert.equal(unsaid.state().step, "done");
  assert.equal(unsaid.state().store, null);
  assert.equal(unsaid.state().identity.renewal, true, "known again after the installer was closed");
});

test("an installer older than the TizenShelf on the TV does not put its own over it", async () => {
  const tv = storeTv({ ...CLOSED, version: "0.12.0" });
  const sent = [];
  const deps = fakeDeps({
    askForStore: tv.askForStore,
    now: () => new Date(tv.clock),
    allowHost: () => false,
    version: "0.11.0",
    sdbShell: (command) =>
      Promise.resolve(command !== "0 vd_applist" ? "TESTDUID123\n" : tv.app ? LISTED : ""),
    packageCommand: (command) => {
      sent.push(command.split(" ")[1]);
      return Promise.resolve({ ok: true, code: null, line: "" });
    }
  });
  saveIdentity(deps.dir, TV.ip, fromPlain(identityFile));
  markInstalled(deps.dir, TV.ip);
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  await engine.act({ type: "set-up-again" });
  await engine.act({ type: "set-up-again" });
  await engine.act({ type: "install" });
  assert.deepEqual(sent, [], "0.11.0 went over 0.12.0 with no word");
  assert.equal(engine.state().problem.code, "STORE_NEWER");
  assert.deepEqual(engine.state().problem.words.values, ["0.12.0"]);
  // It went from the TV: the next check goes on.
  tv.app = null;
  await engine.act({ type: "back" });
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "install");
  assert.equal(engine.state().problem, null);
  // A newer one came while the person was on the page before the install.
  tv.app = { ...CLOSED, version: "0.12.0" };
  await engine.act({ type: "install" });
  engine.stop();
  assert.equal(engine.state().problem.code, "STORE_NEWER");
  assert.deepEqual(sent, []);
});
