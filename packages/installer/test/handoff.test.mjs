import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, LISTED, tempDir } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { ackMac } = require("../build/engine/handoff-server.js");
const { createIdentityStore } = require("../../store/build/service/identity-store.js");
const { readPkcs12 } = require("@tizenshelf/core");

// The "TV" is this computer's loopback address, so requests come from the address the installer expects.
const TV = {
  ip: "127.0.0.1",
  name: "TV",
  model: "QE55QN90C",
  developerMode: true,
  developerIp: null
};
const SDK = "/home/owner/share/tmp/sdk_tools/";
const POINTER = SDK + "tizenshelf-handoff.json";
const fixtures = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
  "..",
  "core",
  "test",
  "fixtures"
);
const { password } = JSON.parse(fs.readFileSync(path.join(fixtures, "identities.json"), "utf8"));
const read = (name) => readPkcs12(fs.readFileSync(path.join(fixtures, name)), password);
const plainKey = (key) => ({
  key: key.keyPem,
  chain: key.chain.map((der) => der.toString("base64"))
});
const IDENTITY_FILE = {
  version: 1,
  duid: "TESTDUID123",
  email: "a@example.com",
  author: plainKey(read("author-forge.p12")),
  distributor: plainKey(read("distributor-forge.p12")),
  createdAt: "2026-12-01T10:00:00Z"
};

function call(url, { method = "GET", body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers, agent: false }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () =>
        resolve({ status: response.statusCode, body: Buffer.concat(chunks) })
      );
    });
    req.on("error", reject);
    req.end(body);
  });
}

// Walks a new certificate to the handoff step. `log` records, in order, what the installer asks of the TV.
async function atHandoff(overrides = {}, tv = TV, listed = "") {
  const log = [];
  const files = {};
  const deps = fakeDeps({
    discover: () => Promise.resolve([TV]),
    probeTv: () => Promise.resolve(TV),
    hostIpFor: () => "127.0.0.1",
    requestIdentity: () => Promise.resolve(IDENTITY_FILE),
    sdbShell: (command) => Promise.resolve(command === "0 vd_applist" ? listed : "TESTDUID123\n"),
    // The test "TV" is this computer's loopback: the address rule is tested on its own below.
    allowHost: () => true,
    pushRetryMs: 5,
    // Long enough for a loaded machine; the tests about running out pass their own.
    handoffWaitMs: 10000,
    handoffAckMs: 10000,
    sdbPush: (data, remote, options) => {
      log.push(["push", remote, options.mode]);
      files[remote] = data.toString();
      return Promise.resolve();
    },
    packageCommand: (command) => {
      log.push(["command", command]);
      return Promise.resolve({ ok: true, code: null, line: "" });
    },
    ...overrides
  });
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: tv.ip });
  if (listed) {
    // The renewal, asked of a TizenShelf that does not answer: the warning, and a new certificate.
    assert.equal(engine.state().step, "repair");
    await engine.act({ type: "renew" });
    assert.equal(engine.state().step, "warning");
    await engine.act({ type: "set-up-again" });
  }
  assert.equal(engine.state().step, "sign-in");
  await engine.act({
    type: "answer",
    text: '{"access_token":"t","userId":"u","inputEmailID":"a@example.com"}'
  });
  // What asking a store for its certificate request left on the "TV" is kept apart from what the
  // handoff does.
  const asked = { ...files };
  for (const remote of Object.keys(files)) delete files[remote];
  log.length = 0;
  return { engine, deps, log, files, asked };
}

// Starts the install and, once the pointer is on the "TV", plays the store with `playStore(descriptor)`.
async function run(setup, playStore) {
  const { engine, files } = setup;
  const installing = engine.act({ type: "install" });
  const deadline = Date.now() + 3000;
  while (!files[POINTER] && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 5));
  const pointer = JSON.parse(files[POINTER]);
  const descriptor = JSON.parse(files[SDK + pointer.file]);
  const outcome = playStore ? await playStore(descriptor, pointer) : null;
  await installing;
  return { descriptor, pointer, outcome };
}

const goodAck = (d) => ({
  method: "POST",
  body: JSON.stringify({
    mac: crypto
      .createHmac("sha256", Buffer.from(d.key, "hex"))
      .update("ack" + d.serveId)
      .digest("hex")
  })
});

test("the real store takes what the installer leaves, with the real parser and acknowledgement", async () => {
  const { takeHandoff } = require("../../store/build/service/handoff.js");
  const setup = await atHandoff();
  const stage = tempDir("store stage ");
  const own = tempDir("store own ");
  const store = createIdentityStore({
    dir: own,
    sharedFile: path.join(own, "none.json"),
    ownAuthorCert: () => Buffer.from(IDENTITY_FILE.author.chain[0], "base64")
  });
  const installing = setup.engine.act({ type: "install" });
  const deadline = Date.now() + 3000;
  while (!setup.files[POINTER] && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 5));
  // What sdbd would have put there.
  for (const [remote, data] of Object.entries(setup.files))
    fs.writeFileSync(path.join(stage, path.basename(remote)), data);
  const result = await takeHandoff({
    dir: stage,
    identity: store,
    privateHost: () => true,
    windowMs: 0
  });
  await installing;
  assert.deepEqual(result, { state: "ok" });
  assert.equal(store.loadIdentity().author.keyPem, IDENTITY_FILE.author.key);
  assert.equal(setup.engine.state().step, "lock");
});

test("a renewal the person chose takes the store's request for its key: nothing is installed, and the store keeps its key", async () => {
  const { takeHandoff } = require("../../store/build/service/handoff.js");
  const { parseCsr } = require("@tizenshelf/core/dist/x509");
  const own = tempDir("store own ");
  const stage = path.join(own, "stage");
  fs.mkdirSync(stage);
  const store = createIdentityStore({ dir: own, sharedFile: path.join(own, "none.json") });
  const first = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", first, iv);
  const data = Buffer.concat([
    cipher.update(
      JSON.stringify({ author: IDENTITY_FILE.author, distributor: IDENTITY_FILE.distributor })
    ),
    cipher.final()
  ]);
  const b64 = (buffer) => buffer.toString("base64");
  store.importFromHandoff(
    Buffer.from(
      JSON.stringify({ v: 1, iv: b64(iv), tag: b64(cipher.getAuthTag()), data: b64(data) })
    ),
    first
  );
  // A TizenShelf on the TV that does not answer (an older one): a new key, with the warning.
  const silent = await atHandoff({ csrWaitMs: 30 }, TV, LISTED);
  assert.equal(silent.engine.state().step, "install");
  assert.equal(silent.asked[POINTER], "{}");
  silent.engine.stop();
  // A TV without TizenShelf is not asked: nothing is written there and nothing waited for.
  const without = await atHandoff({ csrWaitMs: 60_000 });
  assert.deepEqual(without.asked, {});
  assert.deepEqual(without.engine.state().notices, []);
  without.engine.stop();

  const asked = [];
  const taken = [];
  const renewed = {
    ...IDENTITY_FILE,
    author: { key: "", chain: IDENTITY_FILE.author.chain },
    distributor: IDENTITY_FILE.author
  };
  const deps = fakeDeps({
    hostIpFor: () => "127.0.0.1",
    discover: () => Promise.resolve([TV]),
    probeTv: () => Promise.resolve(TV),
    allowHost: () => true,
    handoffWaitMs: 10000,
    handoffAckMs: 10000,
    sdbShell: (command) => Promise.resolve(command === "0 vd_applist" ? LISTED : "TESTDUID123\n"),
    // the engine goes on when the request comes; 20 ms (the helpers') was too short on a slow runner
    csrWaitMs: 10000,
    signWidget: () => Promise.reject(new Error("a renewal signs nothing")),
    requestIdentity: (options) => (asked.push(options.keys.author), Promise.resolve(renewed)),
    // The store on the TV looks when the pointer is written.
    sdbPush: async (data, remote) => {
      fs.writeFileSync(path.join(stage, path.basename(remote)), data);
      if (remote !== POINTER) return;
      const look = takeHandoff({
        dir: stage,
        identity: store,
        platformVersion: () => "6.0",
        privateHost: () => true
      });
      void look.then((result) => taken.push(result.state));
    }
  });
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  await engine.act({ type: "renew" });
  assert.equal(engine.state().step, "sign-in");
  assert.deepEqual(engine.state().notices, []);
  await engine.act({
    type: "answer",
    text: '{"access_token":"t","userId":"u","inputEmailID":"a@example.com"}'
  });
  // The store's second look ends a moment after its acknowledgement.
  const deadline = Date.now() + 3000;
  while (taken.length < 2 && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(taken, ["asked", "ok"]);
  assert.equal(engine.state().identity.renewal, true);
  assert.equal(engine.state().step, "lock");
  // Samsung was asked with the store's own request, and the store has the new chain on its old key.
  assert.deepEqual(
    parseCsr(asked[0]).publicKey,
    crypto.createPublicKey(IDENTITY_FILE.author.key).export({ type: "spki", format: "der" })
  );
  assert.equal(store.loadIdentity().author.keyPem, IDENTITY_FILE.author.key);
  assert.equal(store.loadIdentity().distributor.keyPem, IDENTITY_FILE.author.key);
});

test("work shows from the install's first line to the handoff's end, or a phone stops keeping the app alive", async () => {
  const setup = await atHandoff({
    // Emptying the staged store takes a while on a TV.
    sdbPush: async (data, remote) => {
      setup.files[remote] = data.toString();
      if (!data.length) await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });
  const busy = [];
  setup.engine.subscribe((state) => busy.push(state.busy !== null));
  await run(setup, async (d) => {
    await call(d.url);
    return call(d.ack, goodAck(d));
  });
  assert.equal(setup.engine.state().step, "lock");
  assert.equal(busy.indexOf(false), busy.length - 1, busy.join());
});

test("a phone whose address changes as the install ends does not stay at work", async () => {
  let address = "127.0.0.1";
  const setup = await atHandoff({
    hostIpFor: () => address,
    sdbPush: (data) => {
      if (!data.length) address = "192.0.2.44";
      return Promise.resolve();
    }
  });
  await setup.engine.act({ type: "install" });
  assert.equal(setup.engine.state().step, "developer-mode");
  assert.equal(setup.engine.state().busy, null);
});

test("a store that already had a certificate says so, and only Developer Mode is left", async () => {
  const setup = await atHandoff();
  await run(setup, (d) =>
    call(d.url).then(() =>
      call(d.ack, {
        method: "POST",
        body: JSON.stringify({ mac: ackMac(Buffer.from(d.key, "hex"), d.serveId, "notneeded") })
      })
    )
  );
  assert.equal(setup.engine.state().step, "lock");
});

test("an address outside the home-network ranges is refused before anything is served", async () => {
  for (const ip of ["100.64.0.9", "169.254.3.4", "8.8.8.8", "172.32.0.1"]) {
    const setup = await atHandoff({ allowHost: undefined, hostIpFor: () => ip });
    await setup.engine.act({ type: "install" });
    assert.equal(setup.engine.state().problem.code, "HANDOFF_ADDRESS", ip);
    assert.equal(setup.log.filter((e) => e[0] === "push" && !e[1].endsWith(".wgt")).length, 0);
  }
});

test("a push that fails while sdbd is busy is tried again", async () => {
  let failures = 2;
  const setup = await atHandoff({
    sdbPush: (data, remote) => {
      if (!remote.endsWith(".wgt") && failures-- > 0)
        return Promise.reject(new Error("SDB_CLOSED"));
      setup.files[remote] = data.toString();
      return Promise.resolve();
    }
  });
  await run(setup, async (d) => {
    await call(d.url);
    return call(d.ack, goodAck(d));
  });
  assert.equal(setup.engine.state().step, "lock");
});

test("a fetch finished just before the wait ends still gets its acknowledgement", async () => {
  const setup = await atHandoff({ handoffWaitMs: 150, handoffAckMs: 1000 });
  await run(setup, async (d) => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await call(d.url);
    await new Promise((resolve) => setTimeout(resolve, 150));
    return call(d.ack, goodAck(d));
  });
  assert.equal(setup.engine.state().step, "lock");
});

test("the store takes the certificate, proves it, and only then is Developer Mode next", async () => {
  const setup = await atHandoff();
  const { descriptor, pointer, outcome } = await run(setup, async (d) => {
    const fetched = await call(d.url);
    const dir = tempDir("store ");
    const store = createIdentityStore({ dir, sharedFile: path.join(dir, "none.json") });
    // What the store's first start does with the descriptor.
    const identity = store.importFromHandoff(fetched.body, Buffer.from(d.key, "hex"));
    const ack = await call(d.ack, goodAck(d));
    return { fetched, identity, ack };
  });
  assert.equal(outcome.ack.status, 204);
  assert.equal(outcome.identity.author.keyPem, IDENTITY_FILE.author.key);
  assert.equal(setup.engine.state().step, "lock");
  // The format the store side is told: hex names and key, pointer and descriptor.
  assert.match(pointer.file, /^[0-9a-f]{32}\.json$/);
  assert.equal(pointer.v, 1);
  assert.match(descriptor.serveId, /^[0-9a-f]{32}$/);
  assert.match(descriptor.key, /^[0-9a-f]{64}$/);
  assert.equal(
    descriptor.url.replace(/:\d+/, ":PORT"),
    "http://127.0.0.1:PORT/handoff/" + descriptor.serveId
  );
  assert.equal(descriptor.ack, descriptor.url + "/ack");
  assert.deepEqual(Object.keys(descriptor).sort(), ["ack", "key", "serveId", "url", "v"]);
  // The files are on the TV before the store is started or reopened, and both are owner-only.
  const at = (test) => setup.log.findIndex((entry) => test(entry[1] ?? ""));
  assert.ok(at((n) => n === POINTER) < at((n) => n.includes("was_execute")));
  assert.ok(at((n) => n.includes("vd_appinstall")) < at((n) => n.includes("was_execute")));
  assert.ok(
    setup.log.filter((e) => e[0] === "push" && !e[1].endsWith(".wgt")).every((e) => e[2] === 0o600)
  );
  assert.ok(
    setup.log.findIndex((e) => e[1] === SDK + pointer.file) <
      setup.log.findIndex((e) => e[1] === POINTER)
  );
  // The certificate no longer sits in the temp folder.
  const kept = fs
    .readdirSync(setup.deps.dir)
    .flatMap((name) => fs.readdirSync(path.join(setup.deps.dir, name)));
  assert.ok(!kept.includes("identity.json") && !kept.includes("identity.key"));
});

test("a fetch that is never acknowledged means someone else may have the certificate", async () => {
  const setup = await atHandoff({ handoffAckMs: 80 });
  const seen = [];
  setup.engine.subscribe((state) => seen.push(state));
  await run(setup, (d) => call(d.url));
  const state = setup.engine.state();
  assert.equal(state.problem.code, "HANDOFF_CONTESTED");
  assert.equal(state.step, "sign-in");
  assert.equal(state.identity, null);
  // The way to a new certificate is open, and no state between says that all is well.
  assert.match(state.signInUrl, /^https:\/\/account\.samsung\.com\//);
  assert.ok(seen.every((one) => one.step !== "sign-in" || one.problem));
  // The descriptor and the pointer were overwritten, so the key is gone from the TV.
  const pushes = setup.log.filter((e) => e[0] === "push");
  assert.equal(setup.files[POINTER], "{}");
  assert.ok(pushes.length >= 4);
});

test("a renewal refused after a restart of the installer asks the store for its key again", async () => {
  const { fromPlain, save, saveIdentity } = require("../build/engine/store.js");
  const files = {};
  const deps = fakeDeps({
    probeTv: () => Promise.resolve(TV),
    hostIpFor: () => "127.0.0.1",
    allowHost: () => true,
    handoffAckMs: 50,
    sdbShell: (command) => Promise.resolve(command === "0 vd_applist" ? LISTED : "TESTDUID123\n"),
    sdbPush: (data, remote) => {
      files[remote] = JSON.parse(data.toString());
      return Promise.resolve();
    }
  });
  save(deps.dir, { step: "handoff", tv: TV, hostIp: "127.0.0.1", repair: "renew" });
  const renewed = { ...IDENTITY_FILE, author: { ...IDENTITY_FILE.author, key: "" } };
  saveIdentity(deps.dir, TV.ip, fromPlain(renewed));
  const engine = createEngine(deps);
  const checking = engine.act({ type: "check" });
  while (!files[POINTER]) await new Promise((resolve) => setTimeout(resolve, 5));
  await call(files[SDK + files[POINTER].file].url);
  await checking;
  assert.equal(engine.state().problem.code, "RENEWAL_REFUSED");
  // A sign-in now would make a new key, and the store on the TV would have to go.
  assert.equal(engine.state().signInUrl, null);
  await engine.act({ type: "check" });
  assert.equal(engine.state().step, "warning", "asked for its key, this store does not answer");
});

test("a second finished fetch, a wrong MAC and an acknowledgement before any fetch are all refused", async () => {
  const second = await atHandoff();
  await run(second, async (d) => {
    await call(d.url);
    return (await call(d.url)).status;
  });
  assert.equal(second.engine.state().problem.code, "HANDOFF_CONTESTED");

  const wrong = await atHandoff();
  const outcome = await run(wrong, async (d) => {
    await call(d.url);
    return call(d.ack, { method: "POST", body: JSON.stringify({ mac: "0".repeat(64) }) });
  });
  assert.equal(outcome.outcome.status, 403);
  assert.equal(wrong.engine.state().problem.code, "HANDOFF_CONTESTED");

  const early = await atHandoff();
  const eager = await run(early, (d) => call(d.ack, goodAck(d)));
  assert.equal(eager.outcome.status, 403);
  assert.equal(early.engine.state().problem.code, "HANDOFF_CONTESTED");
});

test("another computer asking is refused and contests the handoff", async () => {
  // The installer expects the TV at another address than the one the request comes from.
  const elsewhere = { ...TV, ip: "192.0.2.9" };
  const setup = await atHandoff(
    { discover: () => Promise.resolve([elsewhere]), probeTv: () => Promise.resolve(elsewhere) },
    elsewhere
  );
  const { outcome } = await run(setup, (d) => call(d.url));
  assert.equal(outcome.status, 403);
  assert.equal(setup.engine.state().problem.code, "HANDOFF_CONTESTED");
});

test("a store that never connects is told apart, with the files neutralised", async () => {
  const setup = await atHandoff({ handoffWaitMs: 80 });
  await run(setup, null);
  const state = setup.engine.state();
  assert.equal(state.step, "handoff");
  assert.equal(state.problem.code, "HANDOFF_TIMEOUT");
  assert.equal(setup.files[POINTER], "{}");
  assert.equal(state.busy, null);
});

test("only the two routes exist, only with the right method, and a silent client does not hold the server", async () => {
  const setup = await atHandoff({ handoffAckMs: 100 });
  const { outcome } = await run(setup, async (d) => {
    const origin = new URL(d.url).origin;
    const net = await import("node:net");
    const idle = net.connect(new URL(d.url).port, "127.0.0.1");
    idle.on("error", () => {});
    const results = {
      miss: (await call(origin + "/handoff/" + "0".repeat(32))).status,
      root: (await call(origin + "/")).status,
      query: (await call(d.url + "?x=1")).status,
      post: (await call(d.url, { method: "POST", body: "{}" })).status,
      put: (await call(d.ack, { method: "PUT" })).status,
      get: (await call(d.ack)).status
    };
    // The real fetch still works while the idle connection hangs about.
    results.real = (await call(d.url)).status;
    idle.destroy();
    return results;
  });
  assert.deepEqual(outcome, {
    miss: 404,
    root: 404,
    query: 404,
    post: 404,
    put: 404,
    get: 404,
    real: 200
  });
});

test("the MAC is HMAC-SHA256 over 'ack' and the serve id", () => {
  const key = Buffer.alloc(32, 7);
  assert.equal(ackMac(key, "abc"), crypto.createHmac("sha256", key).update("ackabc").digest("hex"));
});
