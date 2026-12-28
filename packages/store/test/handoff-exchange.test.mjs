// The second handoff exchange (docs/handoff.md) on the store's side: no secret crosses the network, and
// the store tells the person a number that somebody in the middle cannot make fit.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tempDir, testIdentity } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createIdentityStore } = require("../build/service/identity-store.js");
const { createHandoffWatch, HANDOFF_POINTER, takeHandoff } = require("../build/service/handoff.js");
const { exchangeSecrets } = require("@tizenshelf/core/dist/handoff-exchange.js");
const recorded = JSON.parse(
  readFileSync(new URL("../../core/test/fixtures/handoff-exchange.json", import.meta.url), "utf8")
);

const SERVE_ID = "ab".repeat(16);
const URL_ = "http://10.0.0.20:4000/handoff/" + SERVE_ID;
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const macOf = (key, text) => crypto.createHmac("sha256", key).update(text).digest("hex");
const keyPair = () => {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return ecdh;
};
const part = (p) => ({ key: p.keyPem, chain: p.chain.map((der) => der.toString("base64")) });
const full = () => ({
  author: part(testIdentity().author),
  distributor: part(testIdentity().distributor)
});

function sealed(plain, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(plain)), cipher.final()]);
  const b64 = (buffer) => buffer.toString("base64");
  return Buffer.from(
    JSON.stringify({ v: 1, iv: b64(iv), tag: b64(cipher.getAuthTag()), data: b64(data) })
  );
}

/**
 * A store with the descriptor of an installer that answers each GET with the next of `replies`: a
 * status, or what is sealed for the store. `draws`: how often the page is asked before it shows the number.
 */
function setup({ replies = [], pub, has = false, change = (d) => d, draws = 0 } = {}) {
  const dir = tempDir("os-exchange-");
  const own = tempDir("os-exchange-own-");
  const ecdh = keyPair();
  const file = "cd".repeat(16) + ".json";
  const descriptor = change({
    v: 2,
    serveId: SERVE_ID,
    url: URL_,
    commit: sha256(ecdh.getPublicKey())
  });
  const leave = () => {
    writeFileSync(path.join(dir, file), JSON.stringify(descriptor));
    writeFileSync(path.join(dir, HANDOFF_POINTER), JSON.stringify({ v: 1, file }));
  };
  leave();
  const identity = createIdentityStore({ dir: own, sharedFile: path.join(own, "none.json") });
  const before = crypto.randomBytes(32);
  if (has) identity.importFromHandoff(sealed(full(), before), before);
  const s = { dir, identity, leave, sent: [], shown: [], slept: 0, now: 0 };
  s.deps = {
    dir,
    identity,
    platformVersion: () => "6.0",
    clock: () => s.now,
    sleep: async (ms) => {
      s.slept += 1;
      s.now += ms;
    },
    compare: (number) => s.shown.push(number) > draws,
    request: async (method, url, body) => {
      s.sent.push([method, url, body]);
      if (method === "POST" && url === URL_) {
        const theirs = Buffer.from(JSON.parse(body).pub, "hex");
        s.secrets = exchangeSecrets(
          SERVE_ID,
          ecdh.computeSecret(theirs),
          ecdh.getPublicKey(),
          theirs
        );
        const answer = JSON.stringify({ pub: pub ?? ecdh.getPublicKey("hex") });
        return { status: 200, body: Buffer.from(answer) };
      }
      if (method === "POST") return { status: 204, body: Buffer.alloc(0) };
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return typeof reply === "number"
        ? { status: reply, body: Buffer.alloc(0) }
        : { status: 200, body: sealed(reply, s.secrets.seal) };
    }
  };
  return s;
}

test("the store works out the recorded key and number", () => {
  const { serveId, installer, store } = recorded;
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(store.private, "hex");
  const theirs = Buffer.from(installer.public, "hex");
  const shared = ecdh.computeSecret(theirs);
  assert.equal(shared.toString("hex"), recorded.shared);
  const secrets = exchangeSecrets(serveId, shared, theirs, ecdh.getPublicKey());
  assert.equal(secrets.seal.toString("hex"), recorded.seal);
  assert.equal(secrets.number, recorded.number);
  assert.equal(macOf(secrets.seal, "ack" + serveId), recorded.ack);
  assert.equal(sha256(theirs), installer.commit);
});

test("the number shows while the person compares, then the certificate comes under the agreed key", async () => {
  const s = setup({ replies: [202, 202, 202, 202, full()], draws: 2 });
  assert.deepEqual(await takeHandoff(s.deps), { state: "ok" });
  assert.deepEqual(s.shown.slice(0, 2), [s.secrets.number, s.secrets.number]);
  // The installer hears once that the page shows it, and not before.
  const asked = s.sent.map(([method, url]) => method + url.slice(URL_.length));
  assert.deepEqual(asked, ["POST", "GET", "GET", "GET", "POST/shown", "GET", "GET", "POST/ack"]);
  assert.match(s.shown[0], /^\d{6}$/);
  assert.equal(s.shown.at(-1), null);
  assert.equal(s.identity.loadIdentity().author.keyPem, testIdentity().author.keyPem);
  assert.deepEqual(s.sent.at(-1), [
    "POST",
    URL_ + "/ack",
    JSON.stringify({ mac: macOf(s.secrets.seal, "ack" + SERVE_ID) })
  ]);
  assert.equal(JSON.parse(s.sent[0][2]).has, "", "a store without a certificate says so");
  assert.deepEqual(readdirSync(s.dir), []);
});

test("a first set-up shows no number and waits for nothing", async () => {
  const s = setup({ replies: [full()] });
  assert.deepEqual(await takeHandoff(s.deps), { state: "ok" });
  assert.ok(s.shown.every((number) => number === null));
  assert.equal(s.slept, 0);
});

test("a store says which certificate it has, and takes nothing or a renewal without a key", async () => {
  const chain = part(testIdentity().author).chain;
  const nothing = setup({ replies: [204], has: true });
  assert.deepEqual(await takeHandoff(nothing.deps), { state: "ok" });
  assert.equal(JSON.parse(nothing.sent[0][2]).has, chain[0]);
  assert.equal(nothing.sent.length, 2, "there is nothing to acknowledge");
  const renewal = { renewal: true, author: { chain }, distributor: part(testIdentity().author) };
  const renewed = setup({ replies: [renewal], has: true });
  assert.deepEqual(await takeHandoff(renewed.deps), { state: "ok" });
  assert.equal(renewed.identity.loadIdentity().author.keyPem, testIdentity().author.keyPem);
  assert.equal(renewed.identity.loadIdentity().distributor.keyPem, testIdentity().author.keyPem);
  assert.equal(renewed.sent.at(-1)[1], URL_ + "/ack");
});

test("a key other than the announced one ends the exchange before anything is taken", async () => {
  for (const pub of [keyPair().getPublicKey("hex"), "04", "zz".repeat(65), 7]) {
    const s = setup({ pub, replies: [full()] });
    assert.equal((await takeHandoff(s.deps)).code, "HANDOFF_OTHER_KEY");
    assert.equal(s.sent.length, 1);
    assert.equal(s.identity.status().present, false);
  }
});

test("a refusal, an installer that is gone and a number that nobody compares end it, and the number goes", async () => {
  const lost = () => new Error("no route");
  const cases = [
    [[202, 410], "HANDOFF_REFUSED"],
    [[202, 404], "HANDOFF_FETCH_FAILED"],
    [[202, 204], "HANDOFF_FETCH_FAILED"],
    [[202, ...Array.from({ length: 40 }, lost)], "HANDOFF_FAILED"],
    [Array(700).fill(202), "HANDOFF_NOT_COMPARED"]
  ];
  for (const [replies, code] of cases) {
    const s = setup({ replies });
    const result = await takeHandoff(s.deps);
    assert.deepEqual([result.state, result.code], ["failed", code]);
    assert.equal(s.shown[0], s.secrets.number);
    assert.equal(s.shown.at(-1), null, code);
    assert.equal(s.identity.status().present, false);
  }
  // A gap in the network ends nothing.
  const gap = setup({ replies: [202, lost(), lost(), full()] });
  assert.deepEqual(await takeHandoff(gap.deps), { state: "ok" });
});

test("a descriptor that is not what the installer writes is refused", async () => {
  for (const patch of [
    { commit: "00" },
    { commit: undefined },
    { serveId: "xyz" },
    { url: "http://8.8.8.8:4000/handoff/" + SERVE_ID },
    { url: URL_ + "/ack" },
    { v: 3 }
  ]) {
    const s = setup({ change: (d) => ({ ...d, ...patch }) });
    assert.equal((await takeHandoff(s.deps)).code, "HANDOFF_BAD_DESCRIPTOR");
    assert.equal(s.sent.length, 0);
    assert.deepEqual(readdirSync(s.dir), []);
  }
});

test("somebody in the middle, with keys of his own to both sides, gives them two numbers", () => {
  // Keys worked out from a counter: the same thousand in each run.
  const keyFor = (name) => {
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.setPrivateKey(crypto.createHash("sha256").update(name).digest());
    return ecdh;
  };
  const numberOf = (own, theirs, installer, store) =>
    exchangeSecrets(SERVE_ID, own.computeSecret(theirs.getPublicKey()), installer, store).number;
  let different = 0;
  for (let i = 0; i < 1000; i += 1) {
    const [phone, tv, toPhone, toTv] = ["phone", "tv", "to phone", "to tv"].map((name) =>
      keyFor(name + String(i))
    );
    const onPhone = numberOf(phone, toPhone, phone.getPublicKey(), toPhone.getPublicKey());
    const onTv = numberOf(tv, toTv, toTv.getPublicKey(), tv.getPublicKey());
    // What he works out himself is what each side shows: he has both secrets, and still no match.
    assert.equal(numberOf(toPhone, phone, phone.getPublicKey(), toPhone.getPublicKey()), onPhone);
    if (onPhone !== onTv) different += 1;
  }
  assert.equal(different, 1000);
});

/** Runs the watch until `ends` exchanges ended, with a new descriptor there after each; when each ended. */
function watchEnds(s, ends) {
  return new Promise((resolve) => {
    const at = [];
    const look = createHandoffWatch({
      take: { ...s.deps, windowMs: 0 },
      tizen: { platformVersion: () => "6.0" },
      stopped: () => false,
      compare: () => undefined,
      log: (event, { state }) => {
        at.push({ state, now: s.now });
        if (at.length === ends) return resolve(at);
        s.leave();
        setImmediate(look);
      },
      mirror: () => undefined,
      notes: {}
    });
    look();
  });
}

test("exchanges that fail one after another come ever slower, so nobody tries number after number", async () => {
  const at = await watchEnds(setup({ replies: Array(12).fill(410) }), 12);
  assert.ok(at.every(({ state }) => state === "failed"));
  assert.ok(at[1].now - at[0].now <= 2000, "a person's first retry");
  assert.ok(at[11].now - at[0].now > 5 * 60 * 1000);
  const waits = at.slice(1).map(({ now }, i) => now - at[i].now);
  assert.equal(Math.max(...waits), 60000);
});

test("an exchange that worked sets the wait back", async () => {
  const at = await watchEnds(setup({ replies: [410, 410, 410, full(), 410, 204] }), 6);
  assert.deepEqual(
    at.map(({ state }) => state),
    ["failed", "failed", "failed", "ok", "failed", "ok"]
  );
  assert.deepEqual(
    at.slice(1).map(({ now }, i) => now - at[i].now),
    [2000, 4000, 8000, 0, 2000]
  );
});

test("an installer that starts over while the last exchange still runs is heard", async () => {
  const s = setup({ replies: [410] });
  const logs = [];
  let look;
  const ended = new Promise((resolve) => {
    look = createHandoffWatch({
      take: { ...s.deps, windowMs: 0 },
      tizen: { platformVersion: () => "6.0" },
      stopped: () => false,
      compare: () => undefined,
      log: (event, detail) => {
        logs.push(detail.state);
        if (logs.length === 2) resolve();
      },
      mirror: () => undefined,
      notes: {}
    });
  });
  look();
  look();
  await ended;
  assert.deepEqual(logs, ["failed", "none"]);
});
