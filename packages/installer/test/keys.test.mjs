// The key kept for a TV: the next set-up of the same TV uses it, so TizenShelf and its apps keep their data.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import {
  DONE,
  fakeDeps,
  fakeSdbd,
  httpCall as call,
  identityFile as fixture,
  LISTED,
  OTHERS,
  REFUSED,
  storeThatAsks
} from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { POINTER_PATH, SDK_TOOLS } = require("../build/engine/handoff.js");
const { authorCsrPem, buildAuthorCsr } = require("@tizenshelf/core/dist/samsung-cert");
const { certificateNotAfter } = require("@tizenshelf/core/dist/device");

// The TV fetches the certificate from this computer's own address.
const TV = { ip: "127.0.0.1", name: "TV", model: "QE55QN90C", developerMode: true };
const DUID = "TESTDUID123";
// Samsung's certificate names its TV; the fixture does not.
const uri = Buffer.from("URN:tizen:deviceid=" + DUID);
const leaf = Buffer.concat([
  Buffer.from(fixture.distributor.chain[0], "base64"),
  Buffer.from([0x86, uri.length]),
  uri
]).toString("base64");
const identityFile = {
  ...fixture,
  distributor: { ...fixture.distributor, chain: [leaf, ...fixture.distributor.chain.slice(1)] }
};
const ANSWER = { type: "answer", text: '{"access_token":"t","userId":"u"}' };
const AFTER = new Date(
  1000 + Number(certificateNotAfter(Buffer.from(identityFile.distributor.chain[0], "base64")))
);

const spkiOf = (pem) => crypto.createPublicKey(pem).export({ type: "spki", format: "der" });

/** What a phone has: texts by the TV's id, given out while `unlocks`. */
function fakeKeys() {
  const kept = new Map();
  return {
    kept,
    asked: 0,
    unlocks: true,
    has: (duid) => kept.has(duid),
    save(duid, text, author) {
      kept.set(duid, [text]);
      this.author = author;
      return Promise.resolve();
    },
    renew(duid, text, author) {
      if (kept.has(duid) && author === this.author) kept.set(duid, [kept.get(duid)[0], text]);
      return Promise.resolve();
    },
    load(duid) {
      if (!kept.has(duid)) return Promise.resolve([]);
      this.asked += 1;
      return Promise.resolve(this.gone ? "gone" : this.unlocks ? kept.get(duid) : "locked");
    },
    forget: (duid) => kept.delete(duid)
  };
}

/**
 * A set-up on a TV, up to what follows Developer Mode. Nothing of an earlier one is in its folder.
 * `tv.store`: how the store takes it (helpers.mjs, storeThatAsks). The person finds the same number on
 * both screens; `compared` counts how often they were asked.
 */
async function setUp(keys, tv = {}, overrides = {}) {
  const before = keys.asked;
  const sdbd = await fakeSdbd((command) => {
    if (command === "0 getduid") return (tv.duid ?? DUID) + "\n";
    if (command === "0 vd_applist") return OTHERS + (tv.has ? LISTED : "");
    if (command.startsWith("0 vd_appuninstall")) tv.has = false;
    if (command.startsWith("0 vd_appinstall"))
      return (tv.has ? tv.over : null) ?? tv.install ?? DONE;
    return DONE;
  });
  const files = {};
  const signedWith = [];
  const requests = [];
  const given = [];
  const taking = [];
  const deps = fakeDeps({
    ...sdbd.deps,
    keys,
    discover: () => Promise.resolve([{ ...TV, year: tv.year }]),
    probeTv: () => Promise.resolve(TV),
    hostIpFor: () => "127.0.0.1",
    allowHost: () => true,
    handoffWaitMs: 10000,
    handoffAckMs: 10000,
    signWidget: (widget, identity) => {
      signedWith.push(identity.author.keyPem);
      return Promise.resolve(widget);
    },
    requestIdentity: (options) => {
      requests.push(options.keys.author);
      const key = Buffer.isBuffer(options.keys.author) ? "" : options.keys.author.privateKeyPem;
      return Promise.resolve({ ...identityFile, author: { ...identityFile.author, key } });
    },
    sdbPush: (data, remote) => {
      files[remote] = data.toString();
      return Promise.resolve();
    },
    packageCommand: async (command, options) => {
      if (!command.startsWith("0 was_execute")) return sdbd.deps.packageCommand(command, options);
      const d = JSON.parse(files[SDK_TOOLS + JSON.parse(files[POINTER_PATH]).file]);
      if (d.want) {
        // A store without a request says so with an empty body; one that is silent sends none.
        if (tv.csr === undefined) return { ok: false, code: null, line: "" };
        const word = "csr" + d.serveId + tv.csr;
        const mac = crypto
          .createHmac("sha256", Buffer.from(d.key, "hex"))
          .update(word)
          .digest("hex");
        await call(d.url + "/csr/" + mac, { method: "POST", body: tv.csr });
        return { ok: true, code: null, line: "" };
      }
      if (d.v === 2) {
        // In the background, as on a TV: the person has to answer meanwhile.
        taking.push(storeThatAsks(tv.store)(d).then((result) => given.push(result.given)));
        return { ok: true, code: null, line: "" };
      }
      const sealed = JSON.parse((await call(d.url)).body);
      const key = Buffer.from(d.key, "hex");
      const open = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
      open.setAuthTag(Buffer.from(sealed.tag, "base64"));
      given.push(JSON.parse(open.update(sealed.data, "base64", "utf8") + open.final("utf8")));
      const body = JSON.stringify({
        mac: crypto
          .createHmac("sha256", key)
          .update("ack" + d.serveId)
          .digest("hex")
      });
      await call(d.ack, { method: "POST", body });
      return { ok: true, code: null, line: "" };
    },
    ...overrides
  });
  const engine = createEngine(deps);
  const person = { compared: 0 };
  engine.subscribe((state) => {
    if (!state.compare) return;
    person.compared += 1;
    void engine.act({ type: "same" });
  });
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  const { locked } = engine.state();
  if (locked) {
    assert.equal(locked, "first");
    assert.equal(keys.asked, before, "the page that explains comes before the lock");
    await engine.act({ type: "check" });
  }
  const taken = () => Promise.all(taking);
  return { engine, deps, sdbd, signedWith, requests, given, taken, person };
}

/** A phone that set this TV up once, with Samsung's sign-in. */
async function afterFirst() {
  const keys = fakeKeys();
  const first = await setUp(keys, {}, { requestIdentity: () => Promise.resolve(identityFile) });
  assert.equal(first.engine.state().step, "sign-in");
  assert.equal(first.engine.state().keeps, false);
  await first.engine.act(ANSWER);
  assert.equal(keys.kept.size, 0, "nothing is kept before the TV took it");
  await first.engine.act({ type: "install" });
  assert.equal(first.engine.state().step, "lock");
  first.sdbd.close();
  assert.deepEqual([...keys.kept.keys()], [DUID]);
  return keys;
}

test("the same TV again: no sign-in, the same author key, and nothing is removed", async () => {
  for (const has of [false, true]) {
    const keys = await afterFirst();
    const { engine, sdbd, signedWith, person } = await setUp(keys, { has });
    assert.equal(engine.state().step, "install");
    assert.ok(engine.state().identity.validUntil, "the page says that it has a certificate");
    await engine.act({ type: "install" });
    sdbd.close();
    assert.equal(engine.state().step, "lock");
    assert.equal(keys.asked, 1);
    assert.equal(person.compared, 1, "the kept key goes only after the number");
    assert.ok(signedWith.length === 1 && signedWith[0] === identityFile.author.key);
    assert.ok(!sdbd.seen.some((command) => command.includes("uninstall")));
  }
});

test("another TV at the address does not get the key", async () => {
  const keys = await afterFirst();
  const { engine, sdbd } = await setUp(keys, { duid: "OTHERDUID99" });
  sdbd.close();
  assert.equal(engine.state().step, "sign-in");
  assert.equal(keys.asked, 0);
  // Nor when what is kept under its id names another TV.
  keys.kept.set("OTHERDUID99", keys.kept.get(DUID));
  const mixed = await setUp(keys, { duid: "OTHERDUID99" });
  mixed.sdbd.close();
  assert.equal(mixed.engine.state().step, "sign-in");
  assert.equal(mixed.engine.state().keeps, false);
});

test("a key that stays locked stops the set-up: nothing goes on without a word", async () => {
  const keys = await afterFirst();
  keys.unlocks = false;
  const { engine, sdbd, requests } = await setUp(keys, { has: true });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().locked, "again");
  assert.equal(engine.state().signInUrl, null);
  // An answer of an earlier sign-in would make a new key.
  await engine.act(ANSWER);
  assert.equal(requests.length, 0);
  await engine.act({ type: "check" });
  assert.equal(engine.state().locked, "again");
  assert.equal(keys.asked, 2, "asked again");
  keys.unlocks = true;
  await engine.act({ type: "check" });
  sdbd.close();
  assert.equal(engine.state().step, "install");
  assert.equal(engine.state().locked, null);
});

test("a kept key gives way to one of another author only after the loss was said", async () => {
  // Locked, valid, and run out; with TizenShelf on the TV and without.
  const cases = [
    [{ unlocks: false }, new Date("2026-12-01T10:00:00Z")],
    [{}, new Date("2026-12-01T10:00:00Z")],
    [{}, AFTER]
  ];
  for (const [patch, now] of cases) {
    for (const has of [true, false]) {
      const keys = Object.assign(await afterFirst(), patch);
      const old = keys.kept.get(DUID);
      const { engine, sdbd, requests } = await setUp(keys, { has }, { now: () => now });
      await engine.act({ type: "new-certificate" });
      assert.equal(engine.state().step, has ? "warning" : "sign-in");
      assert.equal(engine.state().forKept, false);
      assert.equal(keys.kept.get(DUID), old, "said, not yet done");
      if (has) {
        await engine.act({ type: "set-up-again" });
      } else assert.equal(engine.state().notices[0]?.key, "sign_in_reinstall");
      await engine.act(ANSWER);
      assert.equal(requests[0].privateKeyPem, "KEY");
      assert.equal(keys.kept.get(DUID), old, "until the TV took the new one");
      await engine.act({ type: "install" });
      // The TizenShelf of the old key goes only after its own yes.
      if (has) await engine.act({ type: "replace" });
      sdbd.close();
      assert.equal(engine.state().step, "lock");
      assert.notEqual(keys.kept.get(DUID), old);
    }
  }
});

test("a key that Android ended is dropped, and the loss is said on the way", async () => {
  for (const has of [true, false]) {
    const keys = Object.assign(await afterFirst(), { gone: true });
    const { engine, sdbd } = await setUp(keys, { has });
    sdbd.close();
    assert.equal(keys.kept.size, 0);
    assert.equal(engine.state().step, has ? "repair" : "sign-in");
    assert.equal(engine.state().locked, null);
    if (!has) assert.equal(engine.state().notices[0]?.key, "sign_in_reinstall");
  }
});

test("a certificate that ran out is made again for the kept key, and the store there takes it", async () => {
  const keys = await afterFirst();
  // The store on the TV has a certificate: it takes a renewal for its key, and needs nothing else.
  const old = Buffer.from(identityFile.author.chain[0], "base64");
  old[old.length - 1] ^= 1;
  const tv = { has: true, store: { has: old.toString("base64") } };
  const now = () => AFTER;
  const { engine, sdbd, requests, given, taken, signedWith, person } = await setUp(keys, tv, {
    now
  });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().keeps, true, "the page says so and offers a new one");
  await engine.act(ANSWER);
  assert.ok(requests[0].privateKeyPem === identityFile.author.key);
  assert.ok(requests[0].publicKeyDer.equals(spkiOf(identityFile.author.key)));
  await engine.act({ type: "install" });
  sdbd.close();
  assert.equal(engine.state().step, "lock");
  assert.ok(signedWith[0] === identityFile.author.key);
  await taken();
  assert.deepEqual(
    given.map((one) => [!!one.renewal, !!one.author.key]),
    [[true, false]],
    "the key is on the TV: it does not go there again"
  );
  assert.equal(person.compared, 0);
  assert.ok(!sdbd.seen.some((command) => command.includes("uninstall")));
});

test("one answer of a TV does not cost the kept key; a hand-over that others may have read does", async () => {
  const contested = await afterFirst();
  const read = await setUp(contested, { store: { ack: "0".repeat(64) } });
  await read.engine.act({ type: "install" });
  read.sdbd.close();
  assert.equal(read.engine.state().problem.code, "HANDOFF_CONTESTED");
  assert.equal(contested.kept.size, 0);

  // "Another author", and any other failure: the TV can say what it likes.
  for (const [install, code] of [
    [REFUSED, "INSTALL_REFUSED_AUTHOR"],
    ["download failed[16]\n", "INSTALL_STAGING_FAILED"]
  ]) {
    const keys = await afterFirst();
    const { engine, sdbd } = await setUp(keys, { has: true, over: install });
    await engine.act({ type: "install" });
    sdbd.close();
    assert.equal(engine.state().problem.code, code);
    assert.equal(keys.kept.size, 1, code);
  }
});

test("a key that the TV refused is not taken out again in this set-up, and goes when the TV took a new one", async () => {
  const keys = await afterFirst();
  const old = keys.kept.get(DUID);
  const { engine, sdbd, requests } = await setUp(keys, { has: true, over: REFUSED });
  await engine.act({ type: "install" });
  const { asked } = keys;
  await engine.act({ type: "new-certificate" });
  if (engine.state().step === "warning") await engine.act({ type: "set-up-again" });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(keys.asked, asked);
  await engine.act(ANSWER);
  assert.equal(requests[0].privateKeyPem, "KEY");
  await engine.act({ type: "install" });
  assert.equal(keys.kept.get(DUID), old);
  await engine.act({ type: "replace" });
  sdbd.close();
  assert.equal(engine.state().step, "lock");
  assert.notEqual(keys.kept.get(DUID), old);
});

test("a TV that says it has version 99 cannot stop the removal that the person agreed to", async () => {
  let version = "0.11.0";
  const askForStore = async () => JSON.stringify({ id: "TizenShelf.App", version });
  const tv = { has: true, over: REFUSED };
  const { engine, sdbd } = await setUp(fakeKeys(), tv, { askForStore });
  await engine.act({ type: "set-up-again" });
  if (engine.state().step === "repair") await engine.act({ type: "set-up-again" });
  await engine.act(ANSWER);
  await engine.act({ type: "install" });
  assert.equal(engine.state().problem.code, "INSTALL_REFUSED_AUTHOR");
  version = "99.0.0";
  await engine.act({ type: "replace" });
  sdbd.close();
  assert.equal(engine.state().problem, null);
  assert.equal(engine.state().step, "lock");
});

/** The TV's word for a certificate that it does not take, whatever is on it. */
const BAD_CERT = "install failed[118, -12], reason: Check certificate error\n";

test("a TV that refuses a certificate of another key does not cost the kept one", async () => {
  // Tizen 3.0 and a kept certificate that ran out: the new one is on a new key.
  const keys = await afterFirst();
  const tv = { has: true, over: REFUSED, year: 2017 };
  const { engine, sdbd } = await setUp(keys, tv, { now: () => AFTER });
  await engine.act({ type: "set-up-again" });
  await engine.act(ANSWER);
  await engine.act({ type: "install" });
  sdbd.close();
  assert.equal(engine.state().problem.code, "INSTALL_REFUSED_AUTHOR");
  assert.equal(keys.kept.size, 1);
});

test("a refused certificate is made again for the kept key; a new key comes after the warning", async () => {
  const keys = await afterFirst();
  const tv = { has: true, over: BAD_CERT };
  const { engine, sdbd, requests } = await setUp(keys, tv);
  await engine.act({ type: "install" });
  assert.equal(engine.state().problem.code, "INSTALL_REFUSED_CERT");
  assert.equal(keys.kept.size, 1);
  await engine.act({ type: "new-certificate" });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().keeps, true);
  await engine.act(ANSWER);
  assert.ok(requests[0].privateKeyPem === identityFile.author.key);
  await engine.act({ type: "install" });
  assert.equal(engine.state().problem.code, "INSTALL_REFUSED_CERT");
  await engine.act({ type: "new-certificate" });
  assert.equal(engine.state().step, "warning");
  assert.equal(keys.kept.size, 1, "nothing is lost before the yes");
  await engine.act({ type: "set-up-again" });
  await engine.act(ANSWER);
  sdbd.close();
  assert.equal(requests[1].privateKeyPem, "KEY");
  assert.equal(keys.kept.size, 1, "until the TV took the new one");
});

test("refused twice on a TV without TizenShelf: a new key, and the kept one goes when the TV takes it", async () => {
  const keys = await afterFirst();
  const tv = { install: BAD_CERT };
  const { engine, sdbd, requests } = await setUp(keys, tv);
  for (const kept of [true, false]) {
    await engine.act({ type: "install" });
    await engine.act({ type: "new-certificate" });
    assert.equal(engine.state().step, "sign-in");
    assert.equal(engine.state().forKept, kept);
    await engine.act(ANSWER);
  }
  sdbd.close();
  assert.equal(engine.state().notices[0]?.key, "sign_in_reinstall");
  assert.equal(requests[1].privateKeyPem, "KEY");
  assert.equal(keys.kept.size, 1);
});

test("Tizen 3.0 takes no new certificate for the kept key: the loss is said before the sign-in", async () => {
  const keys = await afterFirst();
  const now = () => AFTER;
  const there = await setUp(keys, { has: true, year: 2017 }, { now });
  there.sdbd.close();
  assert.equal(there.engine.state().step, "repair");
  assert.equal(there.engine.state().keeps, false);
  const gone = await setUp(keys, { year: 2017 }, { now });
  gone.sdbd.close();
  assert.equal(gone.engine.state().step, "sign-in");
  assert.equal(gone.engine.state().notices[0]?.key, "sign_in_reinstall");
  // Refused before it ran out: a new one for the key would be refused too.
  const { engine, sdbd } = await setUp(keys, { has: true, year: 2017, over: BAD_CERT });
  await engine.act({ type: "install" });
  await engine.act({ type: "new-certificate" });
  sdbd.close();
  assert.equal(engine.state().step, "warning");
  assert.equal(keys.kept.size, 1);
});

test("settings and apps are said to stay only where TizenShelf is on the TV", async () => {
  for (const has of [true, false]) {
    const { engine, sdbd } = await setUp(await afterFirst(), { has }, { now: () => AFTER });
    sdbd.close();
    assert.equal(engine.state().step, "sign-in");
    assert.equal(engine.state().keeps, has);
    assert.equal(engine.state().forKept, true, "a new key stays a choice");
  }
});

test("a renewal is kept beside its key, and the next set-up uses both", async () => {
  const keys = await afterFirst();
  const { fromPlain, keepKey, keptKey } = require("../build/engine/store.js");
  const ctx = { deps: fakeDeps({ keys }), secret: { duid: DUID }, state: () => ({ tv: TV }) };
  const renewal = (author) =>
    fromPlain({
      author: { key: "", chain: author.chain },
      distributor: { ...identityFile.distributor, key: "NEW" }
    });
  await keepKey(ctx, renewal(identityFile.author));
  const both = await keptKey(ctx);
  assert.ok(both.author.keyPem === identityFile.author.key);
  assert.equal(both.distributor.keyPem, "NEW");
  // One for another key, which anybody on the TV can ask for, does not take its place.
  await keepKey(ctx, renewal(fixture.distributor));
  assert.equal((await keptKey(ctx)).distributor.keyPem, "NEW");
  // Without a key, a renewal is not kept.
  keys.kept.clear();
  await keepKey(ctx, renewal(identityFile.author));
  assert.equal(keys.kept.size, 0);
});

test("a device that cannot keep the key finishes the set-up", async () => {
  const keys = { ...fakeKeys(), save: () => Promise.reject(new Error("no screen lock")) };
  const { engine, sdbd } = await setUp(keys);
  await engine.act(ANSWER);
  await engine.act({ type: "install" });
  sdbd.close();
  assert.equal(engine.state().step, "lock");
});

test("no background check opens the lock: the person goes on to it, or takes a new key", async () => {
  const keys = await afterFirst();
  const deps = fakeDeps({ keys, pollMs: 2, discover: () => Promise.resolve([TV]) });
  let trusts = false;
  const refused = Object.assign(new Error("no"), { code: "SDB_CLOSED" });
  deps.sdbShell = () => (trusts ? Promise.resolve(DUID) : Promise.reject(refused));
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  assert.equal(engine.state().step, "developer-mode");
  trusts = true;
  while (!engine.state().locked) await new Promise((done) => setTimeout(done, 2));
  assert.equal(engine.state().step, "sign-in");
  assert.equal(keys.asked, 0);
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "developer-mode");
  await engine.act({ type: "check" });
  assert.equal(engine.state().locked, "first");
  await engine.act({ type: "new-certificate" });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().locked, null);
  assert.equal(engine.state().notices[0]?.key, "sign_in_reinstall");
  assert.equal(keys.asked, 0);
  // Pressed by mistake: the kept key is offered again.
  await engine.act({ type: "back" });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().locked, "first");
  engine.stop();
});

/** What the store on the TV gives when it is asked for a certificate request on its own key. */
const CSR = authorCsrPem(
  buildAuthorCsr({
    privateKeyPem: identityFile.author.key,
    publicKeyDer: spkiOf(identityFile.author.key)
  })
);

test("a store of another device is renewed on its own key before its removal is offered", async () => {
  const tv = { has: true, csr: CSR };
  const { engine, sdbd, requests, signedWith, given } = await setUp(fakeKeys(), tv);
  assert.equal(engine.state().step, "repair");
  assert.equal(engine.state().renews, true);
  // "Install again" gets as far as the TV's old copy: the renewal is the first way out there too.
  await engine.act({ type: "set-up-again" });
  await engine.act(ANSWER);
  await engine.act({ type: "install" });
  assert.equal(engine.state().problem.code, "INSTALL_REFUSED_AUTHOR");
  assert.equal(engine.state().renews, true);
  await engine.act({ type: "renew" });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().problem, null);
  await engine.act(ANSWER);
  sdbd.close();
  assert.equal(engine.state().step, "lock");
  assert.ok(Buffer.isBuffer(requests.at(-1)), "Samsung got the store's own request");
  assert.ok(given.length === 1 && given[0].renewal && !given[0].author.key);
  assert.equal(signedWith.length, 0, "nothing was installed");
  assert.ok(!sdbd.seen.some((command) => command.includes("uninstall")));
});

test("a store that gives no request costs its data: said before the sign-in, and not offered again", async () => {
  // It does not answer, or it is on Tizen 3.0 and answers with nothing.
  for (const csr of [undefined, ""]) {
    const { engine, sdbd } = await setUp(fakeKeys(), { has: true, csr });
    await engine.act({ type: "renew" });
    assert.equal(engine.state().step, "warning");
    await engine.act({ type: "set-up-again" });
    assert.equal(engine.state().step, "sign-in");
    await engine.act(ANSWER);
    await engine.act({ type: "install" });
    sdbd.close();
    assert.equal(engine.state().problem.code, "INSTALL_REFUSED_AUTHOR");
    assert.equal(engine.state().renews, false);
  }
});

test("a TV older than Tizen 4.0 is not offered a renewal", async () => {
  const { engine, sdbd } = await setUp(fakeKeys(), { has: true, year: 2017 });
  sdbd.close();
  assert.equal(engine.state().step, "repair");
  assert.equal(engine.state().renews, false);
});

test("a store that does not answer to a renewal gets the kept key only after the person chose that", async () => {
  // Someone on the network kept the store from answering, or answers in its place.
  const keys = await afterFirst();
  const askForStore = async () => JSON.stringify({ id: "TizenShelf.App", version: "0.11.0" });
  const { engine, sdbd, given, taken, person } = await setUp(keys, { has: true }, { askForStore });
  assert.equal(engine.state().step, "there");
  await engine.act({ type: "set-up-again" });
  await engine.act({ type: "renew" });
  assert.equal(engine.state().step, "repair");
  assert.equal(engine.state().problem.code, "RENEWAL_NO_ANSWER");
  assert.equal(engine.state().renews, false);
  assert.equal(engine.state().keeps, true);
  await engine.act({ type: "set-up-again" });
  assert.equal(engine.state().locked, "first");
  assert.equal(keys.asked, 0, "the lock was not even asked");
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "install");
  await engine.act({ type: "install" });
  await taken();
  sdbd.close();
  assert.equal(engine.state().step, "lock");
  assert.equal(person.compared, 1);
  assert.equal(given.length, 1);
  assert.ok(!sdbd.seen.some((command) => command.includes("uninstall")));
});

test("the key shows in no state of the page, no saved progress, no error and no log", async (t) => {
  const seen = [];
  for (const name of ["log", "info", "warn", "error", "debug"])
    t.mock.method(console, name, (...args) => seen.push(args.map(String).join(" ")));
  // The first line of the base64 of each private key: none of it may leave the engine.
  const secrets = [identityFile.author.key, identityFile.distributor.key].map(
    (pem) => pem.split("\n")[1]
  );
  const files = (dir) =>
    fs
      .readdirSync(dir, { recursive: true })
      .map((name) => path.join(dir, name))
      .filter((file) => fs.statSync(file).isFile());
  const shows = (text) => secrets.some((secret) => text.includes(secret));
  assert.ok(shows(JSON.stringify(identityFile)), "the test looks for the right thing");

  const keys = await afterFirst();
  const good = keys.kept.get(DUID);
  // Each end: taken, a certificate that ran out, a signature that fails, and a kept text that does not parse.
  const broken = () => Promise.reject(new Error("cannot sign"));
  const cases = [
    [good, {}],
    [good, { now: () => AFTER }],
    [good, { signWidget: broken }],
    [[good[0].slice(0, -20)], {}]
  ];
  for (const [kept, overrides] of cases) {
    keys.kept.set(DUID, kept);
    const { engine, sdbd, deps } = await setUp(keys, {}, overrides);
    engine.subscribe((state) => seen.push(JSON.stringify(state)));
    seen.push(JSON.stringify(engine.state()));
    if (engine.state().step === "sign-in") await engine.act(ANSWER);
    await engine.act({ type: "install" });
    sdbd.close();
    const names = files(deps.dir);
    assert.ok(names.some((name) => name.endsWith("state.json")));
    seen.push(...names.map((name) => fs.readFileSync(name, "utf8")));
    // Nor sealed beside its own key: the working files have no certificate at the end.
    if (engine.state().step === "lock")
      assert.ok(!names.some((name) => /identity\.(json|key)$/.test(name)));
  }
  assert.ok(seen.length > 20);
  assert.ok(!seen.some(shows));
});

test("once the key is kept under the lock, no copy without it stays on the disk or in memory", async () => {
  const { keepKey } = require("../build/engine/store.js");
  const { finish } = require("../build/engine/handoff.js");
  const { choose } = require("../build/engine/find.js");
  const { initialState } = require("../build/engine/types.js");
  const keys = fakeKeys();
  const { engine, sdbd, deps } = await setUp(keys, { store: { ack: null } }, { handoffAckMs: 50 });
  await engine.act(ANSWER);
  const copies = () =>
    fs
      .readdirSync(deps.dir, { recursive: true })
      .filter((name) => /identity\.(json|key)$/.test(name));
  assert.equal(copies().length, 2, "until the TV took it, a set-up cut short goes on with it");
  let atHandoff = null;
  engine.subscribe((state) => {
    if (state.step === "handoff") atHandoff ??= copies();
  });
  await engine.act({ type: "install" });
  sdbd.close();
  assert.deepEqual(atHandoff, []);

  for (const end of [(ctx) => finish(ctx), (ctx) => choose(ctx, TV.ip)]) {
    let state = { ...initialState("phone"), step: "handoff", tv: TV, tvs: [TV], duid: DUID };
    const ctx = {
      deps: fakeDeps({ keys }),
      secret: { duid: DUID, authorCsr: Buffer.from("csr"), keptKey: { privateKeyPem: "KEY" } },
      state: () => state,
      set: (patch) => (state = { ...state, ...patch })
    };
    const { fromPlain } = require("../build/engine/store.js");
    ctx.secret.identity = ctx.secret.madeHere = fromPlain(identityFile);
    await keepKey(ctx, ctx.secret.identity);
    assert.ok(ctx.secret.onKept);
    await end(ctx);
    for (const name of ["identity", "madeHere", "onKept", "keptKey", "authorCsr"])
      assert.equal(ctx.secret[name], null, name);
  }
});

test("a TV that has another author's TizenShelf gets the question before the kept key replaces it, on every Tizen", async (t) => {
  // Nobody looks at the TV before this install: the kept key is taken for the one that is there. Tizen 3.0
  // and 4.0 refuse it without a reason, 5.0 and 5.5 name it.
  for (const answer of [
    "install failed[118]\n",
    "install failed[118012]\n",
    "install failed[118, -12], reason: same id and different certificate\n",
    REFUSED
  ]) {
    const keys = await afterFirst();
    const { engine, sdbd } = await setUp(keys, { has: true, over: answer });
    t.after(() => sdbd.close());
    await engine.act({ type: "install" });
    assert.equal(engine.state().problem?.code, "INSTALL_REFUSED_AUTHOR", answer);
    const removed = () => sdbd.seen.some((command) => command.includes("uninstall"));
    assert.equal(removed(), false, answer);
    assert.equal(keys.kept.size, 1);
    await engine.act({ type: "replace" });
    assert.equal(removed(), true, answer);
  }
});
