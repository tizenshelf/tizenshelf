import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { tempDir, testIdentity } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createIdentityStore } = require("../build/service/identity-store.js");
const { HANDOFF_POINTER, renewalKeepsApps, takeHandoff } = require("../build/service/handoff.js");

const SERVE_ID = "ab".repeat(16);
const KEY = crypto.randomBytes(32);

function sealedFile(key = KEY, change = (plain) => plain) {
  const identity = testIdentity();
  const part = (p) => ({ key: p.keyPem, chain: p.chain.map((der) => der.toString("base64")) });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([
    cipher.update(
      JSON.stringify(
        change({ author: part(identity.author), distributor: part(identity.distributor) })
      )
    ),
    cipher.final()
  ]);
  return Buffer.from(
    JSON.stringify({
      v: 1,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64")
    })
  );
}

function descriptor(extra = {}) {
  return {
    v: 1,
    serveId: SERVE_ID,
    url: "http://192.0.2.7:4000/handoff/" + SERVE_ID,
    ack: "http://192.0.2.7:4000/handoff/" + SERVE_ID + "/ack",
    key: KEY.toString("hex"),
    ...extra
  };
}

// 192.0.2.x is the documentation range; the check treats private LAN as 10/8, 172.16/12, 192.168/16.
function setup(value = descriptor(), ownAuthorCert) {
  const dir = tempDir("os-handoff-");
  const own = tempDir("os-handoff-own-");
  const file = "cd".repeat(16) + ".json";
  if (value !== null) {
    writeFileSync(path.join(dir, file), typeof value === "string" ? value : JSON.stringify(value));
    writeFileSync(path.join(dir, HANDOFF_POINTER), JSON.stringify({ v: 1, file }));
  }
  const identity = createIdentityStore({
    dir: own,
    sharedFile: path.join(own, "none.json"),
    ownAuthorCert
  });
  const calls = { get: [], post: [] };
  const deps = {
    dir,
    identity,
    platformVersion: () => "6.0",
    get: async (url, max, timeout) => (calls.get.push([url, max, timeout]), sealedFile()),
    post: async (url, body, timeout) => (
      calls.post.push([url, JSON.parse(body), timeout]),
      undefined
    ),
    sleep: async () => {},
    pollMs: 1
  };
  return { dir, own, identity, calls, deps, file };
}

const lan = (host) =>
  descriptor({
    url: "http://" + host + ":4000/handoff/" + SERVE_ID,
    ack: "http://" + host + ":4000/handoff/" + SERVE_ID + "/ack"
  });

test("the pointer and descriptor are deleted, the certificate fetched once, kept and acknowledged", async () => {
  const s = setup(lan("10.0.0.20"));
  const result = await takeHandoff(s.deps);
  assert.deepEqual(result, { state: "ok" });
  assert.deepEqual(readdirSync(s.dir), []);
  assert.deepEqual(s.calls.get, [["http://10.0.0.20:4000/handoff/" + SERVE_ID, 64 * 1024, 10000]]);
  const expected = crypto
    .createHmac("sha256", KEY)
    .update("ack" + SERVE_ID)
    .digest("hex");
  assert.deepEqual(s.calls.post, [
    ["http://10.0.0.20:4000/handoff/" + SERVE_ID + "/ack", { mac: expected }, 10000]
  ]);
  assert.equal(s.identity.status().present, true);
  assert.equal(s.identity.loadIdentity().author.keyPem, testIdentity().author.keyPem);
});

test("it waits for the pointer, and gives up after the window", async () => {
  const s = setup(null);
  let now = 0;
  const clock = () => now;
  const waited = await takeHandoff({
    ...s.deps,
    clock,
    sleep: async (ms) => (now += ms),
    windowMs: 1000,
    pollMs: 200
  });
  assert.deepEqual(waited, { state: "none" });
  assert.equal(now, 1000);
  // The pointer shows up later.
  const t = setup(lan("10.0.0.5"));
  const file = path.join(t.dir, HANDOFF_POINTER);
  const content = require("node:fs").readFileSync(file);
  require("node:fs").unlinkSync(file);
  let polls = 0;
  const result = await takeHandoff({
    ...t.deps,
    sleep: async () => {
      polls += 1;
      if (polls === 3) writeFileSync(file, content);
    }
  });
  assert.equal(result.state, "ok");
  assert.equal(polls, 3);
});

test("a store that has a certificate looks once without waiting, and takes a renewal on its key", async () => {
  const idle = setup(null);
  idle.identity.importFromHandoff(sealedFile(), KEY);
  let slept = 0;
  assert.deepEqual(await takeHandoff({ ...idle.deps, sleep: async () => (slept += 1) }), {
    state: "none"
  });
  assert.equal(slept, 0);

  const s = setup(lan("10.0.0.5"));
  s.identity.importFromHandoff(sealedFile(), KEY);
  const renewal = (plain) => ({
    renewal: true,
    author: { chain: plain.author.chain },
    distributor: plain.author
  });
  s.deps.get = async () => sealedFile(KEY, renewal);
  assert.deepEqual(await takeHandoff(s.deps), { state: "ok" });
  const ack = crypto
    .createHmac("sha256", KEY)
    .update("ack" + SERVE_ID)
    .digest("hex");
  assert.deepEqual(
    s.calls.post.map((call) => call[1]),
    [{ mac: ack }]
  );
  assert.equal(s.identity.loadIdentity().distributor.keyPem, testIdentity().author.keyPem);
});

test("asked for its certificate request, the store posts it with a MAC, and an empty one without a certificate", async () => {
  const ask = () => setup({ ...lan("10.0.0.5"), want: "csr" });
  const mac = (csr) =>
    crypto
      .createHmac("sha256", KEY)
      .update("csr" + SERVE_ID + csr)
      .digest("hex");
  const sent = async (s) => {
    let call;
    s.deps.post = async (url, body) => void (call = [url, body]);
    assert.deepEqual(await takeHandoff(s.deps), { state: "asked" });
    assert.equal(s.calls.get.length, 0);
    return call;
  };
  const base = "http://10.0.0.5:4000/handoff/" + SERVE_ID + "/csr/";
  assert.deepEqual(await sent(ask()), [base + mac(""), ""]);
  const has = ask();
  has.identity.importFromHandoff(sealedFile(), KEY);
  const [url, csr] = await sent(has);
  assert.match(csr, /^-----BEGIN CERTIFICATE REQUEST-----/);
  assert.equal(url, base + mac(csr));
  // A TV that compares the certificate itself would refuse every update after a renewal: no request.
  const old = ask();
  old.identity.importFromHandoff(sealedFile(), KEY);
  old.deps.platformVersion = () => "3.0";
  assert.deepEqual(await sent(old), [base + mac(""), ""]);
  assert.deepEqual(["2.4", "3.0", "4.0", "5.5", "10.0", null, "new"].map(renewalKeepsApps), [
    false,
    false,
    true,
    true,
    true,
    false,
    false
  ]);
});

test("a descriptor that is not what the installer writes is refused, and its files are still deleted", async () => {
  for (const bad of [
    descriptor({
      url: "http://8.8.8.8:4000/handoff/" + SERVE_ID,
      ack: "http://8.8.8.8:4000/handoff/" + SERVE_ID + "/ack"
    }),
    descriptor({ url: "https://10.0.0.2:4000/handoff/" + SERVE_ID }),
    descriptor({ url: "http://evil.example:4000/handoff/" + SERVE_ID }),
    descriptor({ url: "http://10.0.0.2:4000/other/" + SERVE_ID }),
    descriptor({
      ack: "http://10.0.0.99:4000/handoff/" + SERVE_ID + "/ack",
      url: "http://10.0.0.2:4000/handoff/" + SERVE_ID
    }),
    descriptor({ serveId: "xyz" }),
    descriptor({ key: "00" }),
    descriptor({ v: 2 }),
    "not json",
    "x".repeat(5000)
  ]) {
    const s = setup(bad);
    const result = await takeHandoff(s.deps);
    assert.equal(result.state, "failed", JSON.stringify(bad).slice(0, 80));
    assert.match(result.code, /HANDOFF_BAD_DESCRIPTOR/);
    assert.equal(s.calls.get.length, 0);
    assert.deepEqual(readdirSync(s.dir), []);
    assert.equal(s.identity.status().present, false);
  }
});

test("a pointer or descriptor that is a link, a FIFO or names another file is refused", async () => {
  const s = setup(lan("10.0.0.5"));
  writeFileSync(
    path.join(s.dir, HANDOFF_POINTER),
    JSON.stringify({ v: 1, file: "../../etc/passwd" })
  );
  assert.equal((await takeHandoff(s.deps)).code, "HANDOFF_BAD_DESCRIPTOR");
  const t = setup(null);
  const real = path.join(t.dir, "real");
  writeFileSync(real, JSON.stringify(lan("10.0.0.5")));
  const file = "ef".repeat(16) + ".json";
  symlinkSync(real, path.join(t.dir, file));
  writeFileSync(path.join(t.dir, HANDOFF_POINTER), JSON.stringify({ v: 1, file }));
  assert.equal((await takeHandoff(t.deps)).code, "HANDOFF_BAD_DESCRIPTOR");
  assert.equal(t.calls.get.length, 0);
  const u = setup(null);
  execFileSync("mkfifo", [path.join(u.dir, HANDOFF_POINTER)]);
  let polls = 0;
  const result = await takeHandoff({
    ...u.deps,
    clock: () => polls,
    sleep: async () => (polls += 1),
    windowMs: 3
  });
  assert.equal(result.state, "none", "a FIFO is never opened");
});

test("a wrong key, a missing file or a network failure is a failed result, never a crash", async () => {
  const wrongKey = setup(lan("10.0.0.5"));
  wrongKey.deps.get = async () => sealedFile(crypto.randomBytes(32));
  const a = await takeHandoff(wrongKey.deps);
  assert.deepEqual([a.state, a.code], ["failed", "HANDOFF_INVALID"]);
  assert.equal(wrongKey.identity.status().present, false);
  assert.equal(wrongKey.calls.post.length, 0);

  const gone = setup(lan("10.0.0.5"));
  gone.deps.get = async () => null;
  assert.equal((await takeHandoff(gone.deps)).code, "HANDOFF_FETCH_FAILED");

  const down = setup(lan("10.0.0.5"));
  down.deps.get = async () =>
    Promise.reject(Object.assign(new Error("timeout"), { code: "FETCH_TIMEOUT" }));
  assert.equal((await takeHandoff(down.deps)).code, "FETCH_TIMEOUT");

  const noDir = setup(lan("10.0.0.5"));
  mkdirSync(path.join(noDir.dir, "sub"));
  assert.equal(
    (await takeHandoff({ ...noDir.deps, dir: path.join(noDir.dir, "sub"), windowMs: 0 })).state,
    "none"
  );
});

test("when the acknowledgement cannot be sent the certificate is still kept, and the result says so", async () => {
  const s = setup(lan("172.20.1.9"));
  s.deps.post = async () => Promise.reject(new Error("refused"));
  const result = await takeHandoff(s.deps);
  assert.equal(result.state, "ok");
  assert.equal(result.ackFailed, true);
  assert.equal(s.identity.status().present, true);
  assert.equal(existsSync(path.join(s.dir, HANDOFF_POINTER)), false);
});

test("a certificate that appeared meanwhile is not replaced by the handoff", async () => {
  const s = setup(lan("10.0.0.5"));
  s.deps.get = async () => {
    s.identity.importFromHandoff(sealedFile(), KEY);
    return sealedFile(crypto.randomBytes(32));
  };
  const result = await takeHandoff(s.deps);
  assert.deepEqual([result.state, result.code], ["failed", "HANDOFF_NOT_NEEDED"]);
  // The installer is told it was not needed, with a MAC of its own, not the success one.
  const notNeeded = crypto
    .createHmac("sha256", KEY)
    .update("notneeded" + SERVE_ID)
    .digest("hex");
  assert.deepEqual(
    s.calls.post.map((call) => call[1]),
    [{ mac: notNeeded }]
  );
  assert.equal(s.identity.loadIdentity().author.keyPem, testIdentity().author.keyPem);
});

test("polling ends when the service stops", async () => {
  const s = setup(null);
  let polls = 0;
  const result = await takeHandoff({
    ...s.deps,
    cancelled: () => polls >= 2,
    sleep: async () => (polls += 1)
  });
  assert.equal(result.state, "none");
  assert.equal(polls, 2);
});

test("a handoff whose author certificate did not sign this store is refused and keeps nothing", async () => {
  const foreign = setup(lan("10.0.0.5"), () => Buffer.from("another author"));
  const result = await takeHandoff(foreign.deps);
  assert.deepEqual([result.state, result.code], ["failed", "IDENTITY_NOT_OURS"]);
  assert.equal(foreign.identity.status().present, false);
  assert.equal(foreign.calls.post.length, 0);
  assert.deepEqual(readdirSync(foreign.dir), []);

  const unreadable = setup(lan("10.0.0.5"), () => null);
  assert.equal((await takeHandoff(unreadable.deps)).code, "IDENTITY_NOT_OURS");

  const ours = setup(lan("10.0.0.5"), () => testIdentity().author.chain[0]);
  assert.deepEqual(await takeHandoff(ours.deps), { state: "ok" });
  assert.equal(ours.identity.status().present, true);
});

test("a descriptor on any address but the three private ranges is refused", async () => {
  for (const host of [
    "100.64.0.5",
    "169.254.1.1",
    "172.32.0.1",
    "192.169.0.1",
    "10.0.0.300",
    "8.8.8.8",
    "127.0.0.1"
  ]) {
    const s = setup(lan(host));
    assert.equal((await takeHandoff(s.deps)).code, "HANDOFF_BAD_DESCRIPTOR", host);
  }
});

test("a pointer that is not JSON, or names a descriptor that is not there, is refused", async () => {
  const s = setup(null);
  writeFileSync(path.join(s.dir, HANDOFF_POINTER), "not json");
  assert.equal((await takeHandoff(s.deps)).code, "HANDOFF_BAD_DESCRIPTOR");
  writeFileSync(
    path.join(s.dir, HANDOFF_POINTER),
    JSON.stringify({ v: 1, file: "12".repeat(16) + ".json" })
  );
  const result = await takeHandoff(s.deps);
  assert.equal(result.code, "HANDOFF_BAD_DESCRIPTOR");
  assert.match(result.message, /missing/);
  assert.deepEqual(readdirSync(s.dir), []);
});

test("an odd failure is a failed handoff with the generic code, and a lost not-needed message changes nothing", async () => {
  const odd = setup(lan("10.0.0.5"));
  odd.deps.get = () => Promise.reject("socket closed");
  assert.deepEqual(await takeHandoff(odd.deps), {
    state: "failed",
    code: "HANDOFF_FAILED",
    message: "The handoff failed"
  });
  const s = setup(lan("10.0.0.5"));
  s.deps.get = async () => {
    s.identity.importFromHandoff(sealedFile(), KEY);
    return sealedFile();
  };
  s.deps.post = async () => Promise.reject(new Error("installer gone"));
  assert.equal((await takeHandoff(s.deps)).code, "HANDOFF_NOT_NEEDED");
  assert.equal(s.identity.status().present, true);
});

test("over the network the certificate is fetched and the acknowledgement posted as JSON", async () => {
  const seen = [];
  let ackStatus = 200;
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      seen.push([
        request.method,
        request.url,
        request.headers["content-type"],
        Buffer.concat(chunks).toString()
      ]);
      if (request.url.endsWith("/ack")) {
        if (ackStatus === 0) return; // never answers
        response.statusCode = ackStatus;
        response.end();
      } else response.end(sealedFile());
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const local = descriptor({
    url: "http://127.0.0.1:" + port + "/handoff/" + SERVE_ID,
    ack: "http://127.0.0.1:" + port + "/handoff/" + SERVE_ID + "/ack"
  });
  const over = (value) => {
    const s = setup(value);
    // The loopback stands in for the installer's LAN address; get and post are the real ones.
    return takeHandoff({ dir: s.deps.dir, identity: s.identity, privateHost: () => true });
  };
  const realRequest = http.request;
  try {
    assert.deepEqual(await over(local), { state: "ok" });
    const mac = crypto
      .createHmac("sha256", KEY)
      .update("ack" + SERVE_ID)
      .digest("hex");
    assert.deepEqual(seen, [
      ["GET", "/handoff/" + SERVE_ID, undefined, ""],
      ["POST", "/handoff/" + SERVE_ID + "/ack", "application/json", JSON.stringify({ mac })]
    ]);
    ackStatus = 500;
    const refused = await over(local);
    assert.equal(refused.ackFailed, true);
    // An installer that never answers the acknowledgement: the wait is cut short here.
    ackStatus = 0;
    http.request = (...args) => {
      const request = realRequest(...args);
      const setTimeout = request.setTimeout.bind(request);
      request.setTimeout = (ms, callback) => setTimeout(50, callback);
      return request;
    };
    const silent = await over(local);
    assert.equal(silent.state, "ok");
    assert.equal(silent.ackFailed, true);
  } finally {
    http.request = realRequest;
    server.closeAllConnections();
    server.close();
  }
});
