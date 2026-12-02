import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, fixturesDir, testCas, tizenBrewConfig, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { unusableReason } = require("../build/engine/sign-in.js");
const { readPkcs12 } = require("@tizenshelf/core");

const missing = () =>
  Promise.reject(Object.assign(new Error("No such file"), { code: "SDB_PULL_FAILED" }));

async function atSignIn(overrides) {
  const deps = fakeDeps(overrides);
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  await engine.act({ type: "check" });
  return { engine, deps };
}

test("a good certificate on the TV is offered, but a new one is the default", async () => {
  const asked = [];
  const { engine } = await atSignIn({
    sdbPull: (file, options) => {
      asked.push([file, options.host]);
      return Promise.resolve(tizenBrewConfig());
    }
  });
  // Its file sits where every app can read it: the person is told, and has to choose it.
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().adoptable, true);
  assert.equal(engine.state().identity, null);
  assert.match(engine.state().notices[0], /every app on the TV can read/);
  assert.match(engine.state().notices[1], /Nuvio, TizenBrew/);
  await engine.act({ type: "adopt" });
  const state = engine.state();
  assert.equal(state.adoptable, false);
  assert.equal(state.step, "install");
  assert.equal(state.identity.source, "adopted");
  assert.match(state.identity.validUntil, /^20(4|5)\d-/);
  assert.deepEqual(asked, [["/home/owner/share/tizenbrewInstallerConfig.json", TV.ip]]);
  assert.equal(state.rows.find((row) => row.id === "certificate").ok, true);
});

test("without a certificate on the TV the Samsung sign-in is asked for", async () => {
  const { engine } = await atSignIn({ sdbPull: missing });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().adoptable, false);
  // Nothing to adopt: the action does nothing.
  await engine.act({ type: "adopt" });
  assert.equal(engine.state().step, "sign-in");
  assert.match(
    engine.state().signInUrl,
    /^https:\/\/account\.samsung\.com\/.*redirect_uri=http:\/\/localhost:4794\/signin\/callback\/[0-9a-f]{32}$/
  );
  assert.deepEqual(engine.state().notices, []);
});

test("a sign-in whose answer another app could catch is not offered; trying again starts a new one", async () => {
  const { engine } = await atSignIn({ sdbPull: missing });
  const first = engine.state().signInUrl;
  await engine.act({ type: "sign-in-blocked" });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().signInUrl, null);
  assert.equal(engine.state().problem.code, "CALLBACK_PORT_BUSY");
  assert.match(engine.state().problem.message, /another app/i);
  await engine.act({ type: "check" });
  assert.equal(engine.state().problem, null);
  assert.match(engine.state().signInUrl, /callback\/[0-9a-f]{32}$/);
  assert.notEqual(engine.state().signInUrl, first);
});

test("an expired certificate is not adopted, and the person is told what a new one costs", async () => {
  const { engine } = await atSignIn({
    sdbPull: () => Promise.resolve(tizenBrewConfig()),
    now: () => new Date("2100-01-01T00:00:00Z")
  });
  assert.equal(engine.state().step, "sign-in");
  assert.match(engine.state().notices[0], /ran out on 20/);
  assert.match(engine.state().notices[1], /Nuvio, TizenBrew/);
});

test("a file that is not a certificate is not adopted", async () => {
  const { engine } = await atSignIn({ sdbPull: () => Promise.resolve(Buffer.from("{}")) });
  assert.equal(engine.state().step, "sign-in");
  assert.match(engine.state().notices[0], /incomplete/);
});

function adopted() {
  const config = JSON.parse(tizenBrewConfig().toString());
  const read = (name) => readPkcs12(Buffer.from(config[name], "base64"), config.password);
  return { author: read("authorCert"), distributor: read("distributorCert") };
}

test("the leaf is found by its key, whatever the order of the bundle", () => {
  const { ordered } = require("../build/engine/certs.js");
  const identity = adopted();
  const reversed = {
    author: { ...identity.author, chain: [...identity.author.chain].reverse() },
    distributor: { ...identity.distributor, chain: [...identity.distributor.chain].reverse() }
  };
  for (const candidate of [identity, reversed]) {
    const fixed = ordered(candidate);
    assert.equal(unusableReason(fixed, "TESTDUID123", new Date("2026-12-01"), testCas), null);
  }
  // A key that is not in any of the certificates.
  const stranger = {
    ...identity,
    author: { ...identity.author, keyPem: identity.distributor.keyPem }
  };
  assert.equal(ordered(stranger), null);
});

test("a certificate for another TV, without a TV, or from another CA is refused", () => {
  const { ordered } = require("../build/engine/certs.js");
  const fixed = ordered(adopted());
  const now = new Date("2026-12-01");
  assert.equal(unusableReason(fixed, "OTHERDUID", now, testCas), "it was made for another TV");
  assert.equal(
    unusableReason(fixed, "TESTDUID123", new Date("2100-01-01"), testCas).slice(0, 10),
    "it ran out"
  );
  assert.equal(
    unusableReason(fixed, "TESTDUID123", now, {
      author: testCas.distributor,
      distributor: testCas.distributor
    }),
    "it was not issued by Samsung's developer CA"
  );
  // An author leaf alone names no TV, so a distributor key without a DUID cannot pass.
  const noIds = { author: fixed.author, distributor: fixed.author };
  assert.equal(unusableReason(noIds, "TESTDUID123", now, null), "it does not name a TV");
});

test("a refusal to read the file is a problem, not a missing file", async () => {
  const { engine } = await atSignIn({
    sdbPull: () =>
      Promise.reject(Object.assign(new Error("Permission denied"), { code: "SDB_PULL_FAILED" }))
  });
  assert.equal(engine.state().problem.code, "FAILED");
  assert.equal(engine.state().step, "developer-mode");
});

test("a TV that refuses every read from the share folder goes on with a new certificate", async () => {
  const { engine } = await atSignIn({
    sdbPull: () =>
      Promise.reject(
        Object.assign(new Error("You cannot pull files from this path."), {
          code: "SDB_PULL_FAILED"
        })
      )
  });
  assert.equal(engine.state().problem, null);
  assert.equal(engine.state().step, "sign-in");
});

test("a TV that fails to answer for the file is a problem, not a missing file", async () => {
  const { engine } = await atSignIn({
    sdbPull: () => Promise.reject(Object.assign(new Error("slow"), { code: "SDB_TIMEOUT" }))
  });
  assert.equal(engine.state().problem.code, "FAILED");
  assert.equal(engine.state().step, "developer-mode");
});

test("Samsung's answer makes a certificate for this TV and keeps it for a resume", async () => {
  const calls = [];
  const { password } = JSON.parse(
    fs.readFileSync(path.join(fixturesDir, "identities.json"), "utf8")
  );
  const adopted = readPkcs12(fs.readFileSync(path.join(fixturesDir, "author-forge.p12")), password);
  const file = {
    version: 1,
    duid: "TESTDUID123",
    email: "a@example.com",
    author: { key: adopted.keyPem, chain: adopted.chain.map((der) => der.toString("base64")) },
    distributor: { key: adopted.keyPem, chain: adopted.chain.map((der) => der.toString("base64")) },
    createdAt: "2026-12-01T10:00:00Z"
  };
  const { engine, deps } = await atSignIn({
    sdbPull: missing,
    requestIdentity: (options) => {
      calls.push(options);
      return Promise.resolve(file);
    }
  });
  await engine.act({ type: "answer", text: "not an answer" });
  assert.equal(engine.state().problem.code, "BAD_ANSWER");
  await engine.act({
    type: "answer",
    text: "http://localhost:4794/signin/callback?access_token=T0K&userId=u1&inputEmailID=a%40example.com"
  });
  assert.equal(engine.state().step, "install");
  assert.equal(engine.state().identity.source, "new");
  assert.equal(calls[0].duid, "TESTDUID123");
  assert.equal(calls[0].accessToken, "T0K");
  // The engine started again on the same folder keeps the certificate and goes on at once.
  engine.stop();
  const again = createEngine(deps);
  await again.act({ type: "check" });
  assert.equal(again.state().step, "install");
  assert.equal(again.state().identity.source, "new");
  const mode =
    fs.statSync(path.join(deps.dir, fs.readdirSync(deps.dir)[0], "identity.json")).mode & 0o777;
  if (process.platform !== "win32") assert.equal(mode, 0o600);
});

test("a refusal from Samsung is shown in its words", async () => {
  const { engine } = await atSignIn({
    sdbPull: missing,
    requestIdentity: () =>
      Promise.reject(Object.assign(new Error("HTTP 401"), { code: "CERT_REFUSED" }))
  });
  await engine.act({ type: "answer", text: '{"access_token":"x","userId":"u"}' });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().problem.code, "CERT_REFUSED");
  assert.match(engine.state().problem.message, /HTTP 401/);
});

test("a new certificate can be chosen over the adopted one, with the warning", async () => {
  const { engine } = await atSignIn({ sdbPull: () => Promise.resolve(tizenBrewConfig()) });
  await engine.act({ type: "adopt" });
  await engine.act({ type: "new-certificate" });
  assert.equal(engine.state().step, "sign-in");
  assert.match(engine.state().notices[0], /Nuvio, TizenBrew/);
  assert.equal(engine.state().identity, null);
});

test("without X.509 support (the phone) a bundle with the CA first still has its leaf first", () => {
  const crypto = require("node:crypto");
  const { leafFirst } = require("../build/engine/certs.js");
  const config = JSON.parse(tizenBrewConfig().toString());
  const key = readPkcs12(Buffer.from(config.authorCert, "base64"), config.password);
  const withX509 = leafFirst(key).chain[0];
  const saved = crypto.X509Certificate;
  crypto.X509Certificate = undefined;
  try {
    assert.ok(leafFirst(key).chain[0].equals(withX509));
  } finally {
    crypto.X509Certificate = saved;
  }
});
