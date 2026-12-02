import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { fakeDeps, fixturesDir, identityFile, TV } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const { createEngine } = require("../build/engine/index.js");
const { readPkcs12 } = require("@tizenshelf/core");

async function atSignIn(overrides) {
  const deps = fakeDeps(overrides);
  const engine = createEngine(deps);
  await engine.act({ type: "scan" });
  await engine.act({ type: "choose", ip: TV.ip });
  await engine.act({ type: "check" });
  return { engine, deps };
}

test("without a saved certificate the Samsung sign-in is asked for, with what a new one costs", async () => {
  const { engine } = await atSignIn();
  assert.equal(engine.state().step, "sign-in");
  assert.match(
    engine.state().signInUrl,
    /^https:\/\/account\.samsung\.com\/.*redirect_uri=http:\/\/localhost:4794\/signin\/callback#[0-9a-f]{32}$/
  );
  assert.equal(engine.state().notices.length, 1);
  assert.match(engine.state().notices[0], /Nuvio, TizenBrew/);
});

test("a sign-in whose answer another app could catch is not offered; trying again starts a new one", async () => {
  const { engine } = await atSignIn();
  const first = engine.state().signInUrl;
  await engine.act({ type: "sign-in-blocked" });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().signInUrl, null);
  assert.equal(engine.state().problem.code, "CALLBACK_PORT_BUSY");
  assert.match(engine.state().problem.message, /another app/i);
  await engine.act({ type: "check" });
  assert.equal(engine.state().problem, null);
  assert.match(engine.state().signInUrl, /callback#[0-9a-f]{32}$/);
  assert.notEqual(engine.state().signInUrl, first);
});

test("Samsung's answer makes a certificate for this TV and keeps it for a resume", async () => {
  const calls = [];
  const { password } = JSON.parse(
    fs.readFileSync(path.join(fixturesDir, "identities.json"), "utf8")
  );
  const key = readPkcs12(fs.readFileSync(path.join(fixturesDir, "author-forge.p12")), password);
  const file = {
    version: 1,
    duid: "TESTDUID123",
    email: "a@example.com",
    author: { key: key.keyPem, chain: key.chain.map((der) => der.toString("base64")) },
    distributor: { key: key.keyPem, chain: key.chain.map((der) => der.toString("base64")) },
    createdAt: "2026-12-01T10:00:00Z"
  };
  const { engine, deps } = await atSignIn({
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
  assert.ok(engine.state().identity.validUntil);
  assert.equal(calls[0].duid, "TESTDUID123");
  assert.equal(calls[0].accessToken, "T0K");
  // The engine started again on the same folder keeps the certificate and goes on at once.
  engine.stop();
  const again = createEngine(deps);
  await again.act({ type: "check" });
  assert.equal(again.state().step, "install");
  assert.ok(again.state().identity);
  const mode =
    fs.statSync(path.join(deps.dir, fs.readdirSync(deps.dir)[0], "identity.json")).mode & 0o777;
  if (process.platform !== "win32") assert.equal(mode, 0o600);
});

test("a refusal from Samsung is shown in its words", async () => {
  const { engine } = await atSignIn({
    requestIdentity: () =>
      Promise.reject(Object.assign(new Error("HTTP 401"), { code: "CERT_REFUSED" }))
  });
  await engine.act({ type: "answer", text: '{"access_token":"x","userId":"u"}' });
  assert.equal(engine.state().step, "sign-in");
  assert.equal(engine.state().problem.code, "CERT_REFUSED");
  assert.match(engine.state().problem.message, /HTTP 401/);
});

test("a new certificate can be asked for instead of the saved one, with the warning", async () => {
  const { engine } = await atSignIn({ requestIdentity: () => Promise.resolve(identityFile) });
  await engine.act({ type: "answer", text: '{"access_token":"t","userId":"u"}' });
  assert.equal(engine.state().step, "install");
  await engine.act({ type: "new-certificate" });
  assert.equal(engine.state().step, "sign-in");
  assert.match(engine.state().notices[0], /Nuvio, TizenBrew/);
  assert.equal(engine.state().identity, null);
});
